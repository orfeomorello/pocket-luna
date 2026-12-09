const ONNX_WEIGHT_FILE_RE = /\.onnx(?:_data(?:_\d+)?)?(?:\?.*)?$/i
const DTYPE_SUFFIX_RE = /(?:_(?:q4f16|q2f16|fp16|fp32|q4|int8|uint8|quantized|bnb4))+$/i

/** Pause between ONNX sessions so GC can reclaim multi-GB Uint8Arrays before the next one. */
export const SESSION_GC_YIELD_CONSTRAINED_MS = 150
export const SESSION_GC_YIELD_DESKTOP_MS = 40

/** Mobile/low-RAM devices need the full GC window; desktop boots ~330 ms faster. */
export function getSessionGcYieldMs(constrainedDevice: boolean): number {
  return constrainedDevice ? SESSION_GC_YIELD_CONSTRAINED_MS : SESSION_GC_YIELD_DESKTOP_MS
}

/**
 * Maps an ONNX model or external-data URL/path to its canonical session group name
 * (e.g. `.../decoder_model_merged_q4f16.onnx_data` -> `'decoder_model_merged'`).
 * Returns `null` for non-ONNX assets (config.json, tokenizer.json, etc.).
 */
export function extractOnnxSessionGroup(urlOrPath: string): string | null {
  const clean = urlOrPath.split('?')[0] ?? urlOrPath
  if (!ONNX_WEIGHT_FILE_RE.test(clean)) return null
  const basename = (clean.split('/').pop() ?? clean).toLowerCase()
  const withoutExt = basename.replace(/\.onnx(?:_data(?:_\d+)?)?$/i, '')
  const canonical = withoutExt.replace(DTYPE_SUFFIX_RE, '')
  return canonical || withoutExt || null
}

/**
 * Loads the largest Gemma 4 ONNX session FIRST while GPU VRAM is still empty so peak
 * unified RAM on mobile stays near ~3.8 GB instead of spiking to ~7+ GB:
 *   1. decoder_model_merged (~1.7 GB)
 *   2. embed_tokens (~0.8 GB)
 *   3. vision_encoder (~0.5 GB)
 *   4. audio_encoder (~0.4 GB)
 */
export function getSessionGroupPriority(group: string): number {
  const g = group.toLowerCase()
  if (g.includes('decoder_model_merged') || g.includes('decoder')) return 1
  if (g.includes('embed_tokens') || g.includes('embed')) return 2
  if (g.includes('vision_encoder') || g.includes('vision')) return 3
  if (g.includes('audio_encoder') || g.includes('audio')) return 4
  return 5
}

/**
 * Distinguishes real model ONNX sessions (which hold multi-MB/GB weights) from tiny
 * ~100-byte internal TensorOpRegistry helper sessions created by transformers.js.
 */
export function isLargeModelOnnxSession(
  buffer: unknown,
  options?: { externalData?: unknown },
): boolean {
  if (Array.isArray(options?.externalData) && options.externalData.length > 0) {
    return true
  }
  if (buffer instanceof Uint8Array && buffer.byteLength >= 100_000) {
    return true
  }
  if (buffer instanceof ArrayBuffer && buffer.byteLength >= 100_000) {
    return true
  }
  return false
}

export interface SessionLoadCoordinatorOptions {
  /** Short window to let Promise.all sessions enqueue before choosing the largest first. */
  batchWindowMs?: number
  /** Pause after InferenceSession.create() finishes so V8/Android GC reclaims freed Uint8Arrays. */
  gcYieldMs?: number
}

/**
 * Serializes `@huggingface/transformers` parallel `constructSessions()` loading so only
 * ONE ONNX session's `.onnx` + `.onnx_data` buffers are held in JS RAM at a time.
 */
export class SessionLoadCoordinator {
  private readonly batchWindowMs: number
  private readonly gcYieldMs: number
  private activeGroup: string | null = null
  private waiters = new Map<string, Array<() => void>>()
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  private releaseResolve: (() => void) | null = null

  constructor(opts?: SessionLoadCoordinatorOptions) {
    this.batchWindowMs = opts?.batchWindowMs ?? 40
    this.gcYieldMs = opts?.gcYieldMs ?? 150
  }

  getActiveGroup(): string | null {
    return this.activeGroup
  }

  hasPendingWaiters(): boolean {
    return this.waiters.size > 0
  }

  acquire(group: string): Promise<void> {
    if (this.activeGroup === group) {
      return Promise.resolve()
    }

    return new Promise<void>((resolve) => {
      const list = this.waiters.get(group)
      if (list) {
        list.push(resolve)
      } else {
        this.waiters.set(group, [resolve])
      }

      if (this.activeGroup === null && this.batchTimer === null && this.releaseTimer === null) {
        if (this.batchWindowMs <= 0) {
          this.activateNextGroup()
        } else {
          this.batchTimer = setTimeout(() => {
            this.batchTimer = null
            this.activateNextGroup()
          }, this.batchWindowMs)
        }
      }
    })
  }

  private activateNextGroup(): void {
    if (this.batchTimer !== null) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }
    if (this.activeGroup !== null || this.waiters.size === 0) return

    let bestGroup: string | null = null
    let bestPriority = Number.POSITIVE_INFINITY
    for (const group of this.waiters.keys()) {
      const prio = getSessionGroupPriority(group)
      if (prio < bestPriority) {
        bestPriority = prio
        bestGroup = group
      }
    }
    if (!bestGroup) return

    this.activeGroup = bestGroup
    const resolvers = this.waiters.get(bestGroup) ?? []
    this.waiters.delete(bestGroup)
    for (const resolve of resolvers) {
      resolve()
    }
  }

  async releaseActiveSession(): Promise<void> {
    if (this.activeGroup === null) return

    if (this.gcYieldMs > 0) {
      await new Promise<void>((resolve) => {
        this.releaseResolve = resolve
        this.releaseTimer = setTimeout(() => {
          this.releaseTimer = null
          this.releaseResolve = null
          resolve()
        }, this.gcYieldMs)
      })
    }

    this.activeGroup = null
    this.activateNextGroup()
  }

  reset(): void {
    if (this.batchTimer !== null) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }
    if (this.releaseTimer !== null) {
      clearTimeout(this.releaseTimer)
      this.releaseTimer = null
    }
    if (this.releaseResolve) {
      const done = this.releaseResolve
      this.releaseResolve = null
      done()
    }
    this.activeGroup = null
    const stranded = Array.from(this.waiters.values()).flat()
    this.waiters.clear()
    for (const resolve of stranded) {
      resolve()
    }
  }
}
