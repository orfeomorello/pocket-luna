/**
 * Predictive GPU-memory guard for local ONNX / WebGPU inference.
 *
 * The WebGPU crash that surfaces as:
 *   "failed to call OrtRun() ... mapAsync ... A valid external Instance
 *    reference no longer exists"
 * is a *symptom*: the GPU process/device was already lost when ONNX Runtime
 * tried to read a result buffer back. By the time that error appears it is too
 * late to recover gracefully — the session, the KV-cache and usually the whole
 * worker are gone.
 *
 * This module gives the rest of the app an early-warning signal instead:
 *   1. estimate how much VRAM the preserved KV-cache actually occupies
 *      (`bytes/token = layers * 2(K+V) * kvHeads * headDim * elementSize`)
 *   2. compare it against a conservative budget derived from the device's
 *      real capabilities (`navigator.deviceMemory`, WebGPU `maxBufferSize`)
 *   3. expose `warning` / `critical` levels plus the actions that must be
 *      taken *before* generation: lower the compaction threshold, drop the
 *      KV-cache, and (in the worker) fall back to WASM.
 *
 * Everything here is pure & side-effect free except the cached `getGpuMemoryCapabilities()`,
 * so it can be unit-tested without a browser.
 */

export type GpuMemoryLevel = 'safe' | 'warning' | 'critical'
export type InferenceDevice = 'webgpu' | 'wasm' | 'api'

export interface KvCacheLayout {
  /** Number of transformer decoder layers. */
  layers: number
  /** Number of key/value attention heads (GQA: usually fewer than query heads). */
  keyValueHeads: number
  /** Dimension of a single attention head. */
  headDim: number
  /** Bytes per cached scalar (2 = fp16/bf16, 1 = int8/q8). */
  bytesPerElement: number
}

/**
 * Conservative fallback for Gemma-4-E2B-class models (26 layers, 4 KV heads,
 * 256 head dim, fp16 cache ≈ 104 KB/token) when the loaded model config is not
 * available yet. The worker replaces this with the real `model.config` values.
 */
export const DEFAULT_KV_LAYOUT: KvCacheLayout = {
  layers: 26,
  keyValueHeads: 4,
  headDim: 256,
  bytesPerElement: 2,
}

const MIB = 1024 * 1024

function positiveInt(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0
    ? Math.min(max, Math.round(n))
    : fallback
}

export function bytesPerKvToken(layout: KvCacheLayout = DEFAULT_KV_LAYOUT): number {
  return (
    positiveInt(layout.layers, DEFAULT_KV_LAYOUT.layers, 128) *
    2 * // K and V
    positiveInt(layout.keyValueHeads, DEFAULT_KV_LAYOUT.keyValueHeads, 64) *
    positiveInt(layout.headDim, DEFAULT_KV_LAYOUT.headDim, 1024) *
    (layout.bytesPerElement === 1 ? 1 : 2)
  )
}

export function estimateKvCacheBytes(
  tokens: number,
  layout: KvCacheLayout = DEFAULT_KV_LAYOUT,
): number {
  if (!Number.isFinite(tokens) || tokens <= 0) return 0
  return Math.round(tokens * bytesPerKvToken(layout))
}

/** Extracts the real KV layout from a transformers.js model config when available. */
export function kvLayoutFromModelConfig(
  config: unknown,
  fallback: KvCacheLayout = DEFAULT_KV_LAYOUT,
): KvCacheLayout {
  if (!config || typeof config !== 'object') return { ...fallback }
  const c = config as Record<string, unknown>
  const rawDtype = c.torch_dtype ?? c.dtype ?? c.quantization_config
  const dtype = typeof rawDtype === 'string' ? rawDtype.toLowerCase() : ''
  const qc =
    c.quantization_config && typeof c.quantization_config === 'object'
      ? (c.quantization_config as Record<string, unknown>)
      : null
  const kvDtype = String(qc?.kv_bits ?? qc?.kv_dtype ?? '').toLowerCase()
  const bytesPerElement = /int8|uint8|q8/.test(dtype) || /int8|uint8|q8|^8$/.test(kvDtype) ? 1 : 2
  return {
    layers: positiveInt(c.num_hidden_layers ?? c.num_layers, fallback.layers, 128),
    keyValueHeads: positiveInt(
      c.num_key_value_heads ?? c.num_attention_heads,
      fallback.keyValueHeads,
      64,
    ),
    headDim: positiveInt(
      c.head_dim ??
        (typeof c.hidden_size === 'number' && typeof c.num_attention_heads === 'number'
          ? c.hidden_size / c.num_attention_heads
          : undefined),
      fallback.headDim,
      1024,
    ),
    bytesPerElement,
  }
}

export interface GpuMemoryCapabilities {
  /** Conservative amount of memory we may safely use for KV-cache + activations. */
  budgetBytes: number
  /** `navigator.deviceMemory` in GB when the browser exposes it. */
  deviceMemoryGb: number | null
  /** WebGPU adapter `maxBufferSize` when available. */
  maxBufferBytes: number | null
}

let capabilitiesPromise: Promise<GpuMemoryCapabilities> | null = null

/** Detection is done once and cached; safe to call from both window and worker scopes. */
export function getGpuMemoryCapabilities(): Promise<GpuMemoryCapabilities> {
  if (!capabilitiesPromise) capabilitiesPromise = detectCapabilities()
  return capabilitiesPromise
}

async function detectCapabilities(): Promise<GpuMemoryCapabilities> {
  const nav = navigator as Navigator & {
    deviceMemory?: number
    gpu?: {
      requestAdapter?: () => Promise<{ limits?: Record<string, number> } | null>
    }
  }
  const deviceMemoryGb =
    typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null

  // RAM is the hard ceiling on mobile; leave plenty of room for the ~3 GB of
  // model weights, the WebGL character canvas and the browser itself.
  let estimate: number
  if (deviceMemoryGb === null) estimate = 768 * MIB
  else if (deviceMemoryGb <= 4) estimate = 320 * MIB
  else if (deviceMemoryGb <= 8) estimate = 640 * MIB
  else if (deviceMemoryGb <= 16) estimate = 1024 * MIB
  else estimate = 1536 * MIB

  let maxBufferBytes: number | null = null
  try {
    const adapter = await nav.gpu?.requestAdapter?.()
    const limit = adapter?.limits?.maxBufferSize
    if (typeof limit === 'number' && limit > 0) maxBufferBytes = limit
  } catch {
    // WebGPU may be unavailable (WASM fallback, insecure context, etc.)
  }

  const budgetBytes = Math.max(
    128 * MIB,
    maxBufferBytes === null ? estimate : Math.min(estimate, maxBufferBytes * 2),
  )
  return { budgetBytes, deviceMemoryGb, maxBufferBytes }
}

export interface GpuMemoryPressureInput {
  device: InferenceDevice
  budgetBytes: number
  kvTokens: number
  layout?: KvCacheLayout
  /** Optional, only used to enrich future diagnostics. */
  contextTokens?: number
  contextBudgetTokens?: number
  /** User's configured compaction threshold (0..1). */
  userCompactThreshold?: number
}

export interface GpuMemoryPressure {
  level: GpuMemoryLevel
  /** KV-cache bytes divided by the safe budget. */
  ratio: number
  kvBytes: number
  kvTokens: number
  budgetBytes: number
  /** Hard cap for preserved KV tokens: 70% of the budget, reserve the rest. */
  tokenLimit: number
  /** Compaction threshold the app should use for this session (never higher than user's). */
  recommendedCompactThreshold: number
  /** Drop the preserved KV-cache now to release GPU buffers before a device loss. */
  dropKvCache: boolean
}

export function evaluateGpuMemoryPressure(input: GpuMemoryPressureInput): GpuMemoryPressure {
  const budgetBytes = Math.max(1, input.budgetBytes)
  const perToken = bytesPerKvToken(input.layout)
  const kvBytes = estimateKvCacheBytes(input.kvTokens, input.layout)
  const ratio = kvBytes / budgetBytes
  // Keep 30% of the budget for activations, image embeddings and the WebGL canvas.
  const tokenLimit = Math.max(256, Math.floor((budgetBytes * 0.7) / perToken))
  const configured = Math.min(
    1,
    Math.max(0.3, input.userCompactThreshold ?? 0.75),
  )

  let level: GpuMemoryLevel = 'safe'
  if (input.device === 'api') {
    // External API clients do not own GPU memory or a KV-cache.
    level = 'safe'
  } else if (ratio >= 0.7 || input.kvTokens >= tokenLimit) {
    level = 'critical'
  } else if (ratio >= 0.45) {
    level = 'warning'
  }

  const recommendedCompactThreshold =
    level === 'critical'
      ? Math.min(0.45, configured)
      : level === 'warning'
        ? Math.min(0.6, configured)
        : configured

  return {
    level,
    ratio,
    kvBytes,
    kvTokens: Math.max(0, input.kvTokens),
    budgetBytes,
    tokenLimit,
    recommendedCompactThreshold,
    dropKvCache: level === 'critical' && input.kvTokens >= tokenLimit,
  }
}

/** Caps reply length under pressure: shorter outputs finish sooner and use less KV memory. */
export function getAdaptiveMaxNewTokens(configured: number, level: GpuMemoryLevel): number {
  const safeConfigured = Number.isFinite(configured) && configured > 0 ? configured : 512
  if (level === 'critical') return Math.min(safeConfigured, 256)
  if (level === 'warning') return Math.min(safeConfigured, 384)
  return safeConfigured
}

/**
 * Recognises the *real* WebGPU device-loss / OOM signatures. The previous
 * check only matched "device lost", so the common `mapAsync` failure below
 * slipped through and left the app with a dead session.
 */
export function isGpuMemoryFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase()
  if (!msg) return false
  return (
    (msg.includes('device') && msg.includes('lost')) ||
    msg.includes('a valid external instance reference no longer exists') ||
    msg.includes('instancedropped') ||
    msg.includes('failed to call ortrun') ||
    msg.includes('mapasync') ||
    msg.includes('out of memory') ||
    msg.includes('memory quota') ||
    msg.includes('gpu process') ||
    msg.includes('uncaptured webgpu error')
  )
}
