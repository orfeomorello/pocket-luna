import type { Role } from './context/types'
import type { LlmDtype, LlmProvider } from '../utils/preferences'
import {
  OpenAiCompatibleClient,
  type OpenAiApiConfig,
} from './openaiClient'
import type {
  LlmDevice,
  LlmGenStats,
  LlmWorkerInbound,
  LlmWorkerOutbound,
  WorkerImageInput,
} from '../worker/llm.worker'
import type { GpuMemoryPressure } from '../utils/gpuMemoryGuard'

export type { LlmGenStats, OpenAiApiConfig }

export interface LlmDownloadProgress {
  percent: number
  loadedBytes: number
  totalBytes: number
  currentFile: string
  phase: 'downloading' | 'loading_cache' | 'loading_onnx' | 'ready'
}

export class ProgressAggregator {
  private fileTotals = new Map<string, { loaded: number; total: number }>()

  private normalizeKey(file: string): string {
    return file.split('/').pop() || file
  }

  reset(): void {
    this.fileTotals.clear()
  }

  update(
    file: string | undefined,
    status: string,
    loaded?: number,
    total?: number,
  ): { loaded: number; total: number; percent: number } {
    if (file) {
      const key = this.normalizeKey(file)
      const prev = this.fileTotals.get(key) ?? { loaded: 0, total: 0 }
      if (status === 'progress') {
        this.fileTotals.set(key, {
          loaded: loaded ?? prev.loaded,
          total: total ?? prev.total,
        })
      } else if (status === 'done') {
        this.fileTotals.set(key, {
          loaded: prev.total || prev.loaded,
          total: prev.total || prev.loaded,
        })
      }
    }
    return this.getTotals()
  }

  getTotals(): { loaded: number; total: number; percent: number } {
    let loaded = 0
    let total = 0
    for (const entry of this.fileTotals.values()) {
      loaded += entry.loaded
      total += entry.total
    }
    const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0
    return { loaded, total, percent }
  }
}

interface PendingRequest<T> {
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
  onToken?: (partial: string) => void
  onProgress?: (progress: LlmDownloadProgress) => void
  requestedDevice?: LlmDevice
}

export class LlmController {
  private worker: Worker | null = null
  private mode: LlmProvider = 'browser'
  private apiClient = new OpenAiCompatibleClient()
  private ready = false
  private activeDevice: LlmDevice = 'wasm'
  private loadedModelKey = ''
  /** Called when the worker switches device (e.g. WebGPU -> WASM fallback). */
  onDeviceChange: ((device: LlmDevice) => void) | null = null
  /** Early warning from the predictive GPU-memory guard (no request attached). */
  onMemoryPressure: ((pressure: GpuMemoryPressure) => void) | null = null
  private pending = new Map<string, PendingRequest<unknown>>()
  private progressAggregator = new ProgressAggregator()
  private activeGenerateId: string | null = null
  private activeBgRequestId: string | null = null
  private onnxWatchdogTimer: number | null = null

  private clearOnnxWatchdog(): void {
    if (this.onnxWatchdogTimer !== null) {
      clearTimeout(this.onnxWatchdogTimer)
      this.onnxWatchdogTimer = null
    }
  }

  private armOnnxWatchdog(requestId: string): void {
    this.clearOnnxWatchdog()
    this.onnxWatchdogTimer = setTimeout(() => {
      const req = this.pending.get(requestId)
      if (!req) return
      this.pending.delete(requestId)
      this.terminate()
      req.reject(
        new Error(
          'ONNX session initialization timed out (180s) — device memory limit may have been exceeded.',
        ),
      )
    }, 180_000) as unknown as number
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../worker/llm.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker.onmessage = (event: MessageEvent<LlmWorkerOutbound>) => {
        this.handleWorkerMessage(event.data)
      }
      this.worker.onerror = (err) => {
        this.clearOnnxWatchdog()
        const message = err.message || 'LLM worker crashed (possible out-of-memory)'
        for (const [, req] of this.pending) {
          req.reject(new Error(message))
        }
        this.pending.clear()
      }
      this.worker.onmessageerror = () => {
        this.clearOnnxWatchdog()
        for (const [, req] of this.pending) {
          req.reject(new Error('LLM worker message serialization error'))
        }
        this.pending.clear()
      }
    }
    return this.worker
  }

  isReady(): boolean {
    if (this.mode === 'api') {
      return this.apiClient.isConfigured()
    }
    return this.ready
  }

  getMode(): LlmProvider {
    return this.mode
  }

  getApiConfig(): OpenAiApiConfig | null {
    return this.apiClient.getConfig()
  }

  /**
   * Switches this controller to external OpenAI-compatible API mode and immediately
   * terminates any active ONNX worker so local WebGPU/WASM RAM (~3.5 GB) is freed.
   */
  configureApi(config: OpenAiApiConfig): boolean {
    this.terminate()
    this.apiClient.abortAll()
    this.mode = 'api'
    this.apiClient.configure(config)
    this.ready = this.apiClient.isConfigured()
    return this.ready
  }

  switchToBrowser(): void {
    this.apiClient.abortAll()
    this.mode = 'browser'
    this.ready = Boolean(this.worker && this.loadedModelKey)
  }

  getActiveDevice(): LlmDevice {
    return this.activeDevice
  }

  async load(params: {
    modelId: string
    dtype: LlmDtype
    device: LlmDevice
    onProgress?: (progress: LlmDownloadProgress) => void
  }): Promise<void> {
    this.apiClient.abortAll()
    this.mode = 'browser'
    const key = `${params.modelId}:${params.dtype}:${params.device}`
    if (this.ready && this.loadedModelKey === key) {
      params.onProgress?.({
        percent: 100,
        loadedBytes: 1,
        totalBytes: 1,
        currentFile: '',
        phase: 'ready',
      })
      return
    }

    this.progressAggregator.reset()
    this.clearOnnxWatchdog()
    const requestId = crypto.randomUUID()
    const worker = this.ensureWorker()

    const actualDevice = await new Promise<LlmDevice>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (dev) => resolve((dev as LlmDevice) ?? params.device),
        reject,
        onProgress: params.onProgress,
        requestedDevice: params.device,
      })

      const msg: LlmWorkerInbound = {
        type: 'load',
        requestId,
        modelId: params.modelId,
        dtype: params.dtype,
        device: params.device,
      }
      worker.postMessage(msg)
    })

    this.ready = true
    this.activeDevice = actualDevice
    this.loadedModelKey = `${params.modelId}:${params.dtype}:${actualDevice}`
  }

  async generate(
    messages: Array<{ id?: string; role: Role; content: string }>,
    opts?: {
      maxNewTokens?: number
      stream?: boolean
      cacheEpoch?: number
      imageMessageId?: string
      audioPcm16k?: Float32Array
      images?: WorkerImageInput[]
      temperature?: number
      topP?: number
      topK?: number
      enableThinking?: boolean
      onToken?: (partial: string) => void
      onProgress?: (progress: LlmDownloadProgress) => void
    },
  ): Promise<{ text: string; aborted: boolean; requestId: string; stats?: LlmGenStats }> {
    if (this.mode === 'api') {
      return this.apiClient.generate(messages, {
        maxNewTokens: opts?.maxNewTokens,
        stream: opts?.stream,
        temperature: opts?.temperature,
        topP: opts?.topP,
        enableThinking: opts?.enableThinking,
        onToken: opts?.onToken,
      })
    }

    const requestId = crypto.randomUUID()
    const worker = this.ensureWorker()
    this.activeGenerateId = requestId

    try {
      const res = await new Promise<{ text: string; aborted: boolean; stats?: LlmGenStats }>(
        (resolve, reject) => {
          this.pending.set(requestId, {
            resolve: (val) =>
              resolve(val as { text: string; aborted: boolean; stats?: LlmGenStats }),
            reject,
            onToken: opts?.onToken,
            onProgress: opts?.onProgress,
          })

          const msg: LlmWorkerInbound = {
            type: 'generate',
            requestId,
            messages,
            maxNewTokens: opts?.maxNewTokens ?? 512,
            cacheEpoch: opts?.cacheEpoch ?? 1,
            imageMessageId: opts?.imageMessageId,
            stream: opts?.stream ?? true,
            audioPcm16k: opts?.audioPcm16k,
            images: opts?.images,
            temperature: opts?.temperature,
            topP: opts?.topP,
            topK: opts?.topK,
            enableThinking: opts?.enableThinking,
          }
          // Zero-copy transfer of image RGBA buffers (avoids up to ~32 MB structured-clone peak)
          const transferables: Transferable[] = []
          if (opts?.images && opts.images.length > 0) {
            const seen = new Set<ArrayBufferLike>()
            for (const img of opts.images) {
              const buf = img.rgba.buffer
              if (buf instanceof ArrayBuffer && !seen.has(buf)) {
                seen.add(buf)
                transferables.push(buf)
              }
            }
          }
          if (transferables.length > 0) {
            worker.postMessage(msg, transferables)
          } else {
            worker.postMessage(msg)
          }
        },
      )

      return { ...res, requestId }
    } finally {
      if (this.activeGenerateId === requestId) {
        this.activeGenerateId = null
      }
    }
  }

  async transcribe(
    audioPcm16k: Float32Array,
    language: 'it' | 'en' | 'ja',
  ): Promise<{ text: string; aborted: boolean }> {
    if (this.mode === 'api') {
      throw new Error('Voice message transcription is disabled when using an external API model.')
    }
    const requestId = crypto.randomUUID()
    const worker = this.ensureWorker()
    this.activeGenerateId = requestId
    try {
      const res = await new Promise<{ text: string; aborted: boolean }>((resolve, reject) => {
        this.pending.set(requestId, {
          resolve: (val) => resolve(val as { text: string; aborted: boolean }),
          reject,
        })
        const msg: LlmWorkerInbound = {
          type: 'transcribe',
          requestId,
          audioPcm16k,
          language,
        }
        if (audioPcm16k.buffer instanceof ArrayBuffer) {
          worker.postMessage(msg, [audioPcm16k.buffer])
        } else {
          worker.postMessage(msg)
        }
      })
      return res
    } finally {
      if (this.activeGenerateId === requestId) {
        this.activeGenerateId = null
      }
    }
  }

  abortActiveGeneration(): void {
    if (this.mode === 'api') {
      this.apiClient.abortActiveGeneration()
      return
    }
    if (this.activeGenerateId) {
      this.abortRequest(this.activeGenerateId)
    }
  }

  /** Interrupts an in-flight background summarize / extract_facts job so user typing or turns never stall. */
  abortBackgroundTask(): boolean {
    if (this.mode === 'api') {
      return this.apiClient.abortBackgroundTask()
    }
    if (!this.activeBgRequestId) return false
    this.abortRequest(this.activeBgRequestId)
    return true
  }

  abortRequest(requestId: string): void {
    if (!this.worker) return
    const msg: LlmWorkerInbound = { type: 'abort', requestId }
    this.worker.postMessage(msg)
  }

  async summarize(prompt: string, maxNewTokens = 260): Promise<string> {
    if (this.mode === 'api') {
      return this.apiClient.summarize(prompt, maxNewTokens)
    }
    const requestId = crypto.randomUUID()
    const worker = this.ensureWorker()
    this.activeBgRequestId = requestId
    try {
      const res = await new Promise<{ text: string; aborted: boolean }>((resolve, reject) => {
        this.pending.set(requestId, {
          resolve: (val) => resolve(val as { text: string; aborted: boolean }),
          reject,
        })
        worker.postMessage({
          type: 'summarize',
          requestId,
          prompt,
          maxNewTokens,
        } satisfies LlmWorkerInbound)
      })
      return res.aborted ? '' : res.text
    } finally {
      if (this.activeBgRequestId === requestId) {
        this.activeBgRequestId = null
      }
    }
  }

  async extractFacts(prompt: string, maxNewTokens = 180): Promise<string> {
    if (this.mode === 'api') {
      return this.apiClient.extractFacts(prompt, maxNewTokens)
    }
    const requestId = crypto.randomUUID()
    const worker = this.ensureWorker()
    this.activeBgRequestId = requestId
    try {
      const res = await new Promise<{ text: string; aborted: boolean }>((resolve, reject) => {
        this.pending.set(requestId, {
          resolve: (val) => resolve(val as { text: string; aborted: boolean }),
          reject,
        })
        worker.postMessage({
          type: 'extract_facts',
          requestId,
          prompt,
          maxNewTokens,
        } satisfies LlmWorkerInbound)
      })
      return res.aborted ? '' : res.text
    } finally {
      if (this.activeBgRequestId === requestId) {
        this.activeBgRequestId = null
      }
    }
  }

  countTokensSync(text: string): number {
    return Math.ceil(text.length / 3.6)
  }

  async countTokens(text: string): Promise<number> {
    if (this.mode === 'api' || !this.ready || !this.worker) {
      return this.countTokensSync(text)
    }
    const requestId = crypto.randomUUID()
    return new Promise<number>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (val) => resolve(val as number),
        reject,
      })
      this.worker!.postMessage({
        type: 'count_tokens',
        requestId,
        text,
      } satisfies LlmWorkerInbound)
    })
  }

  async disposeCache(): Promise<void> {
    if (this.mode === 'api' || !this.worker) return
    this.worker.postMessage({
      type: 'dispose_cache',
      requestId: crypto.randomUUID(),
    } satisfies LlmWorkerInbound)
  }

  async sleep(opts?: { immediate?: boolean }): Promise<void> {
    if (this.mode === 'api') return
    this.clearOnnxWatchdog()
    this.ready = false
    this.loadedModelKey = ''
    if (!this.worker) return
    if (opts?.immediate) {
      this.terminate()
      return
    }
    const requestId = crypto.randomUUID()
    try {
      await Promise.race([
        new Promise<void>((resolve, reject) => {
          this.pending.set(requestId, {
            resolve: () => resolve(),
            reject,
          })
          this.worker!.postMessage({
            type: 'unload',
            requestId,
          } satisfies LlmWorkerInbound)
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ])
    } catch {
      // Ignore worker unload errors; terminate() below frees all WebGPU & WASM memory
    } finally {
      this.pending.delete(requestId)
      this.terminate()
    }
  }

  terminate(): void {
    this.clearOnnxWatchdog()
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    this.ready = false
    this.loadedModelKey = ''
    this.pending.clear()
  }

  private handleWorkerMessage(msg: LlmWorkerOutbound): void {
    // Unsolicited signal: it must not be swallowed by the pending-request map.
    if (msg.type === 'kv_pressure') {
      this.onMemoryPressure?.(msg.pressure)
      return
    }
    if (msg.type === 'device_changed') {
      if (msg.device !== this.activeDevice) {
        this.activeDevice = msg.device
        this.onDeviceChange?.(msg.device)
      }
      return
    }
    const req = this.pending.get(msg.requestId)
    if (!req) return

    switch (msg.type) {
      case 'progress': {
        if (msg.phase === 'loading_onnx') {
          this.armOnnxWatchdog(msg.requestId)
          const totals = this.progressAggregator.getTotals()
          req.onProgress?.({
            percent: 100,
            loadedBytes: totals.loaded,
            totalBytes: totals.total,
            currentFile: '',
            phase: 'loading_onnx',
          })
          break
        }
        this.clearOnnxWatchdog()
        const { loaded, total, percent } = this.progressAggregator.update(
          msg.file,
          msg.status,
          msg.loaded,
          msg.total,
        )
        req.onProgress?.({
          percent,
          loadedBytes: loaded,
          totalBytes: total,
          currentFile: msg.file ?? '',
          phase: msg.phase === 'loading_cache' ? 'loading_cache' : 'downloading',
        })
        break
      }
      case 'loaded': {
        this.clearOnnxWatchdog()
        this.pending.delete(msg.requestId)
        if (req.requestedDevice && msg.device !== req.requestedDevice) {
          this.onDeviceChange?.(msg.device)
        }
        req.onProgress?.({
          percent: 100,
          loadedBytes: 1,
          totalBytes: 1,
          currentFile: '',
          phase: 'ready',
        })
        req.resolve(msg.device)
        break
      }
      case 'token': {
        req.onToken?.(msg.partial)
        break
      }
      case 'done': {
        this.clearOnnxWatchdog()
        this.pending.delete(msg.requestId)
        req.resolve({
          text: msg.text,
          aborted: msg.aborted,
          stats: msg.stats,
        })
        break
      }
      case 'tokens_count': {
        this.pending.delete(msg.requestId)
        req.resolve(msg.count)
        break
      }
      case 'disposed': {
        this.pending.delete(msg.requestId)
        req.resolve(undefined)
        break
      }
      case 'error': {
        this.clearOnnxWatchdog()
        this.pending.delete(msg.requestId)
        req.reject(new Error(msg.message))
        break
      }
    }
  }
}
