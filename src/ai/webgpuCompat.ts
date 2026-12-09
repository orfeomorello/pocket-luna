/**
 * WebGPU workaround for mobile GPUs.
 *
 * ONNX Runtime's WebGPU execution provider creates its GPUDevice with every
 * optional feature the adapter exposes, `subgroups` included. Since ORT 1.30
 * the 4-bit `MatMulNBits` wide-tile kernel emits a `subgroupShuffle` loop when
 * that feature is enabled, and several mobile driver shader compilers (Adreno
 * 750, Adreno 660, ...) crash on it. The GPU process dies and the next dispatch
 * fails with:
 *   "No cached or pending pipeline for deferred dispatch: MatMulNBitsWideTile"
 *
 * Building the device ourselves without `subgroups` keeps the GPU path (the
 * kernel falls back to its non-subgroup reduction) and sidesteps the bug.
 * Desktop GPUs are left untouched: the helper returns `null` there and the
 * caller keeps ORT's default session options.
 */

interface GpuFeatureSetLike {
  has(name: string): boolean
  [Symbol.iterator](): Iterator<string>
}

interface GpuAdapterInfoLike {
  vendor?: string
  architecture?: string
}

interface GpuAdapterLike {
  readonly features: GpuFeatureSetLike
  readonly limits: Record<string, number>
  readonly info?: GpuAdapterInfoLike
  requestDevice(descriptor?: {
    requiredFeatures?: string[]
    requiredLimits?: Record<string, number>
  }): Promise<unknown>
}

interface GpuLike {
  requestAdapter(options?: {
    powerPreference?: 'low-power' | 'high-performance'
  }): Promise<GpuAdapterLike | null>
}

export interface OrtWebGpuSessionOptions {
  executionProviders: Array<{ name: 'webgpu'; device: unknown }>
}

/**
 * Proactive device-loss signal. `GPUDevice.lost` resolves when the browser is
 * about to kill the GPU process (driver reset, OOM, tab eviction). Reacting here
 * is much earlier than waiting for the first failed `mapAsync` readback.
 */
const deviceLostListeners = new Set<() => void>()
let webGpuDeviceLost = false

export function onWebGpuDeviceLost(listener: () => void): () => void {
  deviceLostListeners.add(listener)
  return () => {
    deviceLostListeners.delete(listener)
  }
}

export function isWebGpuDeviceLost(): boolean {
  return webGpuDeviceLost
}

function watchDeviceLoss(device: unknown): void {
  webGpuDeviceLost = false
  const withLost = device as { lost?: Promise<unknown> } | null
  if (!withLost || typeof withLost.lost?.then !== 'function') return
  const markLost = () => {
    webGpuDeviceLost = true
    for (const listener of deviceLostListeners) {
      try {
        listener()
      } catch {
        // A broken listener must never prevent the others from running.
      }
    }
  }
  void withLost.lost.then(markLost, markLost)
}

const OPTIONAL_FEATURES = ['timestamp-query', 'shader-f16'] as const

/** Same limits ORT asks for when it creates the device itself. */
const LIMIT_KEYS = [
  'maxComputeWorkgroupStorageSize',
  'maxComputeWorkgroupsPerDimension',
  'maxStorageBufferBindingSize',
  'maxBufferSize',
  'maxComputeInvocationsPerWorkgroup',
  'maxComputeWorkgroupSizeX',
  'maxComputeWorkgroupSizeY',
  'maxComputeWorkgroupSizeZ',
  'maxStorageBuffersPerShaderStage',
  'maxBindingsPerBindGroup',
  'maxUniformBufferBindingSize',
] as const

function shouldDisableSubgroups(adapter: GpuAdapterLike): boolean {
  const vendor = (adapter.info?.vendor ?? '').toLowerCase()
  const architecture = (adapter.info?.architecture ?? '').toLowerCase()
  if (vendor.includes('qualcomm') || architecture.includes('adreno')) return true
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) {
    return true
  }
  return false
}

async function requestDeviceWithoutSubgroups(adapter: GpuAdapterLike): Promise<unknown | null> {
  const requiredFeatures = OPTIONAL_FEATURES.filter((feature) => adapter.features.has(feature))

  const requiredLimits: Record<string, number> = {}
  for (const key of LIMIT_KEYS) {
    const value = adapter.limits[key]
    if (typeof value === 'number' && value > 0) requiredLimits[key] = value
  }

  try {
    return await adapter.requestDevice({ requiredFeatures: [...requiredFeatures], requiredLimits })
  } catch {
    // Some browsers reject the optional features; retry with the limits only.
    try {
      return await adapter.requestDevice({ requiredLimits })
    } catch {
      return null
    }
  }
}

/**
 * Returns session options that force ORT to use a GPUDevice created without
 * the `subgroups` feature, or `null` when the default ORT behavior is fine
 * (desktop GPUs) or WebGPU is unavailable.
 */
export async function createMobileSafeWebGpuSessionOptions(): Promise<OrtWebGpuSessionOptions | null> {
  if (typeof navigator === 'undefined') return null

  // ORT validates the option with `device instanceof GPUDevice`; without the
  // global constructor it would reject the option, so keep the default path.
  const gpuDeviceCtor = (globalThis as { GPUDevice?: unknown }).GPUDevice
  if (typeof gpuDeviceCtor !== 'function') return null

  const gpu = (navigator as Navigator & { gpu?: GpuLike }).gpu
  if (!gpu) return null

  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter || !shouldDisableSubgroups(adapter)) return null

    const device = await requestDeviceWithoutSubgroups(adapter)
    if (!device) return null

    watchDeviceLoss(device)
    return { executionProviders: [{ name: 'webgpu', device }] }
  } catch {
    // Fall back to ORT's own device creation rather than failing the load.
    return null
  }
}
