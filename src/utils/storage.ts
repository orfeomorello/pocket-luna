export interface StorageEstimateInfo {
  usage: number
  quota: number
  available: number
  supported: boolean
}

export interface NetworkStatusInfo {
  online: boolean
  saveData: boolean
  effectiveType: string
  type: string
  isMetered: boolean
}

export interface DeviceCapabilities {
  hasWebGPU: boolean
  hasWebGL2: boolean
  hasWasmSimd: boolean
  hasSpeechSynthesis: boolean
  hasMediaRecorder: boolean
  isMobile: boolean
  cores: number
  deviceMemoryGb: number | null
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const uaMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  return uaMobile || (typeof mem === 'number' && mem > 0 && mem <= 4)
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist()
    }
  } catch {
    // Ignore permission/security errors in non-secure contexts
  }
  return false
}

export async function isStoragePersisted(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      return await navigator.storage.persisted()
    }
  } catch {
    // Ignore
  }
  return false
}

export async function getStorageEstimate(): Promise<StorageEstimateInfo> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      const usage = est.usage ?? 0
      const quota = est.quota ?? 0
      return {
        usage,
        quota,
        available: Math.max(0, quota - usage),
        supported: true,
      }
    }
  } catch {
    // Ignore
  }
  return { usage: 0, quota: 0, available: 0, supported: false }
}

interface NetworkInformationLike {
  saveData?: boolean
  effectiveType?: string
  type?: string
}

export function getNetworkStatus(): NetworkStatusInfo {
  if (typeof navigator === 'undefined') {
    return {
      online: true,
      saveData: false,
      effectiveType: '4g',
      type: 'wifi',
      isMetered: false,
    }
  }
  const nav = navigator as Navigator & { connection?: NetworkInformationLike }
  const conn = nav.connection
  const saveData = Boolean(conn?.saveData)
  const type = conn?.type ?? 'unknown'
  const effectiveType = conn?.effectiveType ?? 'unknown'
  const isMetered = saveData || type === 'cellular'
  return {
    online: navigator.onLine,
    saveData,
    effectiveType,
    type,
    isMetered,
  }
}

export async function detectDeviceCapabilities(): Promise<DeviceCapabilities> {
  let hasWebGPU = false
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> }
    }
    if (nav.gpu?.requestAdapter) {
      const adapter = await nav.gpu.requestAdapter()
      hasWebGPU = adapter !== null
    }
  } catch {
    hasWebGPU = false
  }

  let hasWebGL2 = false
  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl2')
      hasWebGL2 = Boolean(gl)
      // Immediately release the probe WebGL2 context so it never wastes GPU resources
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  } catch {
    hasWebGL2 = false
  }

  const hasWasmSimd = typeof WebAssembly !== 'undefined'
  const hasSpeechSynthesis = typeof window !== 'undefined' && 'speechSynthesis' in window
  const hasMediaRecorder = typeof window !== 'undefined' && 'MediaRecorder' in window
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  const deviceMemoryGb =
    typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null)
      : null

  return {
    hasWebGPU,
    hasWebGL2,
    hasWasmSimd,
    hasSpeechSynthesis,
    hasMediaRecorder,
    isMobile: isMobileDevice(),
    cores,
    deviceMemoryGb,
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
