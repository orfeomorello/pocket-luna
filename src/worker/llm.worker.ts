import { InferenceSession } from 'onnxruntime-web/webgpu'
import * as transformers from '@huggingface/transformers'
import {
  InterruptableStoppingCriteria,
  RawImage,
  StoppingCriteriaList,
  Tensor,
  TextStreamer,
  env,
} from '@huggingface/transformers'
import {
  buildIncrementalInputIds,
  canContinueKvCache,
  canUseKvCacheForTurn,
  extractIncrementalDeltaText,
  resolveEosTokenId,
  type KvCacheEntry,
} from './kvCache'
import { createOpfsModelCache } from '../ai/modelCache'
import {
  SessionLoadCoordinator,
  extractOnnxSessionGroup,
  getSessionGcYieldMs,
  isLargeModelOnnxSession,
} from '../ai/sessionLoadCoordinator'
import {
  createMobileSafeWebGpuSessionOptions,
  isWebGpuDeviceLost,
} from '../ai/webgpuCompat'
import {
  DEFAULT_KV_LAYOUT,
  evaluateGpuMemoryPressure,
  getGpuMemoryCapabilities,
  isGpuMemoryFailure,
  kvLayoutFromModelConfig,
  type GpuMemoryPressure,
  type KvCacheLayout,
} from '../utils/gpuMemoryGuard'
import type { LlmDtype } from '../utils/preferences'
import { isMobileDevice } from '../utils/storage'

export type LlmDevice = 'webgpu' | 'wasm'

/** ~20 Hz streamed text updates (was 85 ms / ~12 Hz). UI re-renders stay isolated. */
const STREAM_POST_INTERVAL_MS = 50

export interface LlmGenStats {
  ttftMs: number
  tokensPerSec: number
  generatedTokens: number
  kvCacheHit: boolean
  device: LlmDevice | 'api'
}

export interface WorkerImageInput {
  rgba: Uint8ClampedArray
  width: number
  height: number
}

export type LlmWorkerInbound =
  | {
      type: 'load'
      requestId: string
      modelId: string
      dtype: LlmDtype
      device: LlmDevice
    }
  | {
      type: 'generate'
      requestId: string
      messages: Array<{ id?: string; role: 'system' | 'user' | 'assistant'; content: string }>
      maxNewTokens?: number
      cacheEpoch?: number
      imageMessageId?: string
      stream?: boolean
      audioPcm16k?: Float32Array
      images?: WorkerImageInput[]
      greedy?: boolean
      temperature?: number
      topP?: number
      topK?: number
      enableThinking?: boolean
    }
  | {
      type: 'transcribe'
      requestId: string
      audioPcm16k: Float32Array
      language?: 'it' | 'en' | 'ja'
    }
  | {
      type: 'summarize'
      requestId: string
      prompt: string
      maxNewTokens?: number
    }
  | {
      type: 'extract_facts'
      requestId: string
      prompt: string
      maxNewTokens?: number
    }
  | {
      type: 'count_tokens'
      requestId: string
      text: string
    }
  | {
      type: 'dispose_cache'
      requestId: string
    }
  | {
      type: 'unload'
      requestId: string
    }
  | {
      type: 'abort'
      requestId?: string
    }

export type LlmWorkerOutbound =
  | {
      type: 'progress'
      requestId: string
      file?: string
      status: string
      loaded?: number
      total?: number
      phase?: 'downloading' | 'loading_cache' | 'loading_onnx'
    }
  | {
      type: 'loaded'
      requestId: string
      device: LlmDevice
    }
  | {
      type: 'token'
      requestId: string
      partial: string
    }
  | {
      type: 'done'
      requestId: string
      text: string
      aborted: boolean
      stats?: LlmGenStats
    }
  | {
      type: 'kv_pressure'
      requestId: string
      pressure: GpuMemoryPressure
    }
  | {
      type: 'device_changed'
      device: LlmDevice
    }
  | {
      type: 'tokens_count'
      requestId: string
      count: number
    }
  | {
      type: 'disposed'
      requestId: string
    }
  | {
      type: 'error'
      requestId: string
      message: string
    }

type ContentPart =
  | { type: 'image' }
  | { type: 'audio' }
  | { type: 'text'; text: string }

interface HfMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | ContentPart[]
}

// Configure @huggingface/transformers to use our OPFS chunked cache
env.allowLocalModels = false
env.useBrowserCache = false
env.useCustomCache = true

let activeLoadRequestId: string | null = null
let lastFetchError: string | null = null
// Per-file cache source tracking so an optional 404 JSON file (e.g. added_tokens.json)
// NEVER mislabels cached 3.4 GB ONNX weight files as "downloading" from the internet.
const activeCachedFiles = new Set<string>()
const activeNetworkFiles = new Set<string>()
// Tracks weight files that have entered actual `getModelFile()` loading (after `status: 'initiate'`),
// so the upfront `get_file_metadata()` header-only pass in transformers.js NEVER acquires the session lock!
const activeInitiatedWeightFiles = new Set<string>()

function normalizeWeightFileName(urlOrPath: string): string {
  const clean = urlOrPath.split('?')[0] ?? urlOrPath
  return (clean.split('/').pop() ?? clean).toLowerCase()
}

// Serialize ONNX session loading (largest-first, 1 session at a time) so mobile devices
// never hold all 4 Gemma 4 sessions (~3.4 GB) in JS Uint8Array RAM simultaneously.
// GC pause is 150 ms on low-RAM/mobile, 40 ms on desktop (~330 ms faster cached boot).
const sessionCoordinator = new SessionLoadCoordinator({
  batchWindowMs: 40,
  gcYieldMs: getSessionGcYieldMs(isMobileDevice()),
})

// Wrap InferenceSession.create once so each model session explicitly frees its multi-GB
// externalData Uint8Array references and lets V8/Android GC sweep before the next session loads.
{
  const sessionCtor = InferenceSession as unknown as {
    create?: (...args: unknown[]) => Promise<unknown>
    __vcSerialized?: boolean
  }
  if (typeof sessionCtor?.create === 'function' && !sessionCtor.__vcSerialized) {
    const origCreate = sessionCtor.create.bind(InferenceSession)
    sessionCtor.__vcSerialized = true
    sessionCtor.create = async (...args: unknown[]) => {
      const opts = args[1] as { externalData?: Array<{ data?: unknown }> } | undefined
      const isModel = isLargeModelOnnxSession(args[0], opts)
      try {
        return await origCreate(...args)
      } finally {
        if (isModel) {
          if (Array.isArray(opts?.externalData)) {
            for (const ext of opts.externalData) {
              if (ext && typeof ext === 'object' && 'data' in ext) {
                ext.data = undefined
              }
            }
          }
          await sessionCoordinator.releaseActiveSession()
        }
      }
    }
  }
}

env.customCache = createOpfsModelCache({
  onCacheHit(key) {
    const fileKey = normalizeWeightFileName(key)
    activeCachedFiles.add(fileKey)
    activeNetworkFiles.delete(fileKey)
  },
  onCacheMiss(key) {
    const fileKey = normalizeWeightFileName(key)
    activeNetworkFiles.add(fileKey)
    activeCachedFiles.delete(fileKey)
  },
  onCachedWeightSize(key, size) {
    if (!activeLoadRequestId) return
    // Only seed total size during the initial metadata pass (before actual loading starts)
    // so loaded doesn't reset back to 0 when loadResourceFile re-reads from cache.
    const weightKey = normalizeWeightFileName(key)
    activeCachedFiles.add(weightKey)
    activeNetworkFiles.delete(weightKey)
    if (activeInitiatedWeightFiles.has(weightKey)) return
    post({
      type: 'progress',
      requestId: activeLoadRequestId,
      file: key.split('/').pop() || key,
      status: 'progress',
      loaded: 0,
      total: size,
      phase: 'loading_cache',
    })
  },
  async beforeReturnWeightResponse(key) {
    const weightKey = normalizeWeightFileName(key)
    // Do NOT gate the header-only `get_file_metadata()` pass before `constructSessions()`.
    if (!activeInitiatedWeightFiles.has(weightKey)) return
    const group = extractOnnxSessionGroup(key)
    if (group) {
      await sessionCoordinator.acquire(group)
    }
  },
  onPrefetchProgress(key, loaded, total) {
    if (!activeLoadRequestId) return
    post({
      type: 'progress',
      requestId: activeLoadRequestId,
      file: key.split('/').pop() || key,
      status: 'progress',
      loaded,
      total,
      phase: 'downloading',
    })
  },
  onPrefetchError(key, message) {
    const fileName = key.split('/').pop() || key
    lastFetchError = `${fileName}: ${message}`
  },
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let processor: any = null
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let model: any = null
let loadedKey = ''
let activeDevice: LlmDevice = 'wasm'

// Keep last attached images in worker RAM so follow-up turns can reference them without re-uploading
let cachedImages: { messageId: string; rawImages: RawImage[]; epoch: number } | null = null

// Keep KV-cache across text-only turns in the same cacheEpoch using incremental delta prefill
let kvCacheState: KvCacheEntry | null = null
let kvCacheDisabledForSession = false
// Predictive memory guard: real layout from model.config + budget from device capabilities.
let kvLayout: KvCacheLayout = { ...DEFAULT_KV_LAYOUT }
let gpuBudgetBytes = 640 * 1024 * 1024
const gpuCapabilitiesPromise = getGpuMemoryCapabilities()

function reportGpuPressure(requestId: string, kvTokens: number): GpuMemoryPressure {
  const pressure = evaluateGpuMemoryPressure({
    device: activeDevice,
    budgetBytes: gpuBudgetBytes,
    kvTokens,
    layout: kvLayout,
  })
  post({ type: 'kv_pressure', requestId, pressure })
  return pressure
}

let lastLoadConfig: {
  modelId: string
  dtype: LlmDtype
  device: LlmDevice
} | null = null

function clearKvCache(): void {
  const pkv = kvCacheState?.pastKeyValues as { dispose?: () => void } | undefined
  kvCacheState = null
  if (pkv && typeof pkv.dispose === 'function') {
    try {
      pkv.dispose()
    } catch {
      // Ignore disposal errors
    }
  }
}

let stoppingCriteria: InterruptableStoppingCriteria | null = null
let aborted = false
let activeRunRequestId: string | null = null
const abortedRequestIds = new Set<string>()
let queue: Promise<void> = Promise.resolve()

function post(msg: LlmWorkerOutbound, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    ;(self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
      msg,
      transfer,
    )
  } else {
    self.postMessage(msg)
  }
}

function stripThinkingBlocks(raw: string): string {
  return raw
    .replace(/<\|channel>thought[\s\S]*?<channel\|>/gi, '')
    .replace(/<\|channel>thought[\s\S]*$/gi, '')
    .trim()
}

function resolveGemma4Dtype(modelId: string, dtype: LlmDtype): LlmDtype | Record<string, string> {
  // qat-mobile-ONNX ships vision_encoder in fp16 and decoder/embed/audio in q2f16.
  // Passing a scalar 'q2f16' would fail on vision_encoder, so use the explicit per-module map.
  if (modelId.includes('qat-mobile') || dtype === 'q2f16') {
    return {
      decoder_model_merged: 'q2f16',
      embed_tokens: 'q2f16',
      audio_encoder: 'q2f16',
      vision_encoder: 'fp16',
    }
  }
  return dtype
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getGemma4Class(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod = transformers as any
  if (mod.Gemma4ForConditionalGeneration) return mod.Gemma4ForConditionalGeneration
  throw new Error('Gemma4ForConditionalGeneration is not available in @huggingface/transformers')
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getGemma4ProcessorClass(): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod = transformers as any
  if (mod.Gemma4Processor) return mod.Gemma4Processor
  throw new Error('Gemma4Processor is not available in @huggingface/transformers')
}

async function disposeModel(): Promise<void> {
  clearKvCache()
  if (model && typeof model.dispose === 'function') {
    try {
      await model.dispose()
    } catch {
      // Ignore disposal errors
    }
  }
  model = null
  processor = null
  loadedKey = ''
}

function isOnnxWeightFile(file?: string): boolean {
  return Boolean(file && /\.onnx(?:_data(?:_\d+)?)?$/i.test(file))
}

async function loadModelOnDevice(
  requestId: string,
  modelId: string,
  dtype: LlmDtype,
  device: LlmDevice,
): Promise<void> {
  activeLoadRequestId = requestId
  activeCachedFiles.clear()
  activeNetworkFiles.clear()
  activeInitiatedWeightFiles.clear()

  const initiatedWeightFiles = new Set<string>()
  const completedWeightFiles = new Set<string>()
  const lastProgressPostByFile = new Map<string, number>()
  const PROGRESS_THROTTLE_MS = 120
  let onnxPhaseSent = false

  const emitOnnxCompilePhase = () => {
    if (onnxPhaseSent) return
    onnxPhaseSent = true
    post({
      type: 'progress',
      requestId,
      status: 'progress',
      phase: 'loading_onnx',
    })
  }

  const progressCallback = (info: {
    file?: string
    status?: string
    loaded?: number
    total?: number
  }) => {
    const status = info.status ?? 'progress'
    // DefaultProgressCallback emits a duplicate 'progress_total' event on every 64 KB chunk;
    // ProgressAggregator already aggregates per-file totals on the main thread.
    if (status === 'progress_total') return

    const fileKey = info.file ? normalizeWeightFileName(info.file) : ''
    if (info.file && isOnnxWeightFile(info.file)) {
      if (status === 'initiate' || status === 'download' || status === 'progress') {
        activeInitiatedWeightFiles.add(fileKey)
        initiatedWeightFiles.add(fileKey)
      } else if (status === 'done') {
        activeInitiatedWeightFiles.add(fileKey)
        initiatedWeightFiles.add(fileKey)
        completedWeightFiles.add(fileKey)
      }
    }

    // Never flash 'downloading' on 'initiate' before cache.match() runs (ProgressAggregator
    // only consumes 'progress' and 'done' events anyway).
    if (status === 'initiate') return

    // Determine source per-file (never let an optional 404 JSON miss pollute cached ONNX weights)
    const phase =
      activeCachedFiles.has(fileKey)
        ? 'loading_cache'
        : activeNetworkFiles.has(fileKey)
          ? 'downloading'
          : 'loading_cache'

    // Throttle high-frequency 64 KB OPFS chunk reads (~55,000 callbacks for 3.4 GB)
    // to at most once every 120 ms per file so the main thread never floods with re-renders.
    if (status === 'progress') {
      const now = performance.now()
      const prev = lastProgressPostByFile.get(fileKey) ?? 0
      const isComplete =
        typeof info.loaded === 'number' &&
        typeof info.total === 'number' &&
        info.total > 0 &&
        info.loaded >= info.total
      if (!isComplete && now - prev < PROGRESS_THROTTLE_MS) {
        return
      }
      lastProgressPostByFile.set(fileKey, now)
    }

    post({
      type: 'progress',
      requestId,
      file: info.file,
      status,
      loaded: info.loaded,
      total: info.total,
      phase,
    })

    // Once the final serialized session finishes reading its weight files from cache,
    // emit the ONNX compilation phase (keeping progress monotonic across all 4 sessions).
    if (
      status === 'done' &&
      info.file &&
      isOnnxWeightFile(info.file) &&
      !sessionCoordinator.hasPendingWaiters() &&
      initiatedWeightFiles.size > 0 &&
      completedWeightFiles.size >= initiatedWeightFiles.size
    ) {
      emitOnnxCompilePhase()
    }
  }

  const Gemma4ProcessorCls = getGemma4ProcessorClass()
  processor = await Gemma4ProcessorCls.from_pretrained(modelId, {
    progress_callback: progressCallback,
  })

  if (activeCachedFiles.size > 0 && activeNetworkFiles.size === 0) {
    post({
      type: 'progress',
      requestId,
      status: 'progress',
      phase: 'loading_cache',
    })
  }

  const Gemma4Cls = getGemma4Class()
  const sessionOptions =
    device === 'webgpu' ? await createMobileSafeWebGpuSessionOptions() : null

  model = await Gemma4Cls.from_pretrained(modelId, {
    dtype: resolveGemma4Dtype(modelId, dtype),
    device,
    progress_callback: progressCallback,
    ...(sessionOptions ? { session_options: sessionOptions } : {}),
  })
  // Use the real KV layout instead of the conservative fallback for the guard.
  kvLayout = kvLayoutFromModelConfig((model as { config?: unknown } | null)?.config)
  gpuBudgetBytes = (await gpuCapabilitiesPromise).budgetBytes
}

function isNetworkError(msg: string): boolean {
  const low = msg.toLowerCase()
  return (
    low.includes('failed to fetch') ||
    low.includes('networkerror') ||
    low.includes('load failed') ||
    low.includes('http ') ||
    low.includes('err_') ||
    low.includes('timeout')
  )
}

async function handleLoad(msg: Extract<LlmWorkerInbound, { type: 'load' }>): Promise<void> {
  const key = `${msg.modelId}:${msg.dtype}:${msg.device}`
  if (model && processor && loadedKey === key) {
    post({ type: 'loaded', requestId: msg.requestId, device: activeDevice })
    return
  }

  lastFetchError = null
  kvCacheDisabledForSession = false
  sessionCoordinator.reset()
  await disposeModel()

  try {
    await loadModelOnDevice(msg.requestId, msg.modelId, msg.dtype, msg.device)
    activeDevice = msg.device
    loadedKey = key
    lastLoadConfig = {
      modelId: msg.modelId,
      dtype: msg.dtype,
      device: msg.device,
    }
    post({ type: 'loaded', requestId: msg.requestId, device: activeDevice })
  } catch (err) {
    sessionCoordinator.reset()
    const webgpuMsg = err instanceof Error ? err.message : String(err)
    if (lastFetchError || isNetworkError(webgpuMsg)) {
      throw new Error(
        `Download interrotto (${lastFetchError ?? webgpuMsg}). Controlla la connessione e premi Riprova — i file già scaricati restano in cache.`,
      )
    }

    if (msg.device === 'webgpu') {
      // Automatic fallback from WebGPU to WASM for genuine WebGPU/ORT errors
      await disposeModel()
      try {
        await loadModelOnDevice(msg.requestId, msg.modelId, msg.dtype, 'wasm')
        activeDevice = 'wasm'
        loadedKey = `${msg.modelId}:${msg.dtype}:wasm`
        lastLoadConfig = {
          modelId: msg.modelId,
          dtype: msg.dtype,
          device: 'wasm',
        }
        post({ type: 'loaded', requestId: msg.requestId, device: 'wasm' })
        return
      } catch (wasmErr) {
        sessionCoordinator.reset()
        const wasmMsg = wasmErr instanceof Error ? wasmErr.message : String(wasmErr)
        if (lastFetchError || isNetworkError(wasmMsg)) {
          throw new Error(
            `Download interrotto (${lastFetchError ?? wasmMsg}). Controlla la connessione e premi Riprova — i file già scaricati restano in cache.`,
          )
        }
        throw new Error(
          `WebGPU: ${webgpuMsg} | WASM: ${wasmMsg}. Prova a passare a Gemma 4 E2B ONNX (q4) nelle Impostazioni.`,
        )
      }
    }
    throw err
  } finally {
    activeCachedFiles.clear()
    activeNetworkFiles.clear()
    activeInitiatedWeightFiles.clear()
    sessionCoordinator.reset()
    activeLoadRequestId = null
  }
}

async function runGeneration(params: {
  requestId: string
  messages: Array<{ id?: string; role: 'system' | 'user' | 'assistant'; content: string }>
  maxNewTokens: number
  cacheEpoch: number
  imageMessageId?: string
  stream: boolean
  audioPcm16k?: Float32Array
  images?: WorkerImageInput[]
  greedy: boolean
  temperature?: number
  topP?: number
  topK?: number
  enableThinking?: boolean
}): Promise<{ text: string; aborted: boolean; stats: LlmGenStats }> {
  if (abortedRequestIds.delete(params.requestId)) {
    return {
      text: '',
      aborted: true,
      stats: {
        ttftMs: 0,
        tokensPerSec: 0,
        generatedTokens: 0,
        kvCacheHit: false,
        device: activeDevice,
      },
    }
  }
  activeRunRequestId = params.requestId
  try {
    return await runGenerationInner(params)
  } finally {
    if (activeRunRequestId === params.requestId) {
      activeRunRequestId = null
    }
  }
}

async function runGenerationInner(params: {
  requestId: string
  messages: Array<{ id?: string; role: 'system' | 'user' | 'assistant'; content: string }>
  maxNewTokens: number
  cacheEpoch: number
  imageMessageId?: string
  stream: boolean
  audioPcm16k?: Float32Array
  images?: WorkerImageInput[]
  greedy: boolean
  temperature?: number
  topP?: number
  topK?: number
  enableThinking?: boolean
}): Promise<{ text: string; aborted: boolean; stats: LlmGenStats }> {
  if (!model || !processor) {
    throw new Error('Model not loaded')
  }

  // Proactive recovery: `GPUDevice.lost` resolves when the browser is about to
  // kill the GPU process, well before ONNX Runtime fails to read a buffer back.
  // Restart on WASM now instead of waiting for the fatal `mapAsync` error.
  if (activeDevice === 'webgpu' && isWebGpuDeviceLost() && lastLoadConfig) {
    clearKvCache()
    kvCacheDisabledForSession = true
    await disposeModel()
    const cfg = lastLoadConfig
    await loadModelOnDevice(params.requestId, cfg.modelId, cfg.dtype, 'wasm')
    activeDevice = 'wasm'
    loadedKey = `${cfg.modelId}:${cfg.dtype}:wasm`
    lastLoadConfig = { ...cfg, device: 'wasm' }
    // Never post `loaded` with a generate requestId: that would resolve the
    // in-flight generate promise with a device string instead of its result.
    post({ type: 'device_changed', device: 'wasm' })
  }

  aborted = false
  stoppingCriteria = new InterruptableStoppingCriteria()
  const criteriaList = new StoppingCriteriaList()
  criteriaList.push(stoppingCriteria)

  // Prepare images (either newly attached or recalled from cachedImages within same epoch)
  let rawImagesForTurn: RawImage[] | null = null
  let targetImageMsgIndex = -1

  if (params.images && params.images.length > 0) {
    rawImagesForTurn = params.images.map(
      (img) => new RawImage(img.rgba, img.width, img.height, 4),
    )
    if (params.imageMessageId) {
      cachedImages = {
        messageId: params.imageMessageId,
        rawImages: rawImagesForTurn,
        epoch: params.cacheEpoch,
      }
      targetImageMsgIndex = params.messages.findIndex((m) => m.id === params.imageMessageId)
    }
    if (targetImageMsgIndex === -1) {
      for (let i = params.messages.length - 1; i >= 0; i--) {
        if (params.messages[i]?.role === 'user') {
          targetImageMsgIndex = i
          break
        }
      }
    }
  } else if (cachedImages && cachedImages.epoch === params.cacheEpoch) {
    const idx = params.messages.findIndex((m) => m.id === cachedImages!.messageId)
    if (idx !== -1) {
      rawImagesForTurn = cachedImages.rawImages
      targetImageMsgIndex = idx
    }
  }

  const hasAudio = Boolean(params.audioPcm16k && params.audioPcm16k.length > 0)
  let lastUserIdx = -1
  for (let i = params.messages.length - 1; i >= 0; i--) {
    if (params.messages[i]?.role === 'user') {
      lastUserIdx = i
      break
    }
  }

  const hfMessages: HfMessage[] = params.messages.map((m, idx) => {
    const attachImages = rawImagesForTurn !== null && idx === targetImageMsgIndex
    const attachAudio = hasAudio && idx === lastUserIdx
    if (!attachImages && !attachAudio) {
      return { role: m.role, content: m.content }
    }
    const parts: ContentPart[] = []
    if (attachImages && rawImagesForTurn) {
      for (let k = 0; k < rawImagesForTurn.length; k++) {
        parts.push({ type: 'image' })
      }
    }
    if (attachAudio) {
      parts.push({ type: 'audio' })
    }
    if (m.content.trim().length > 0) {
      parts.push({ type: 'text', text: m.content })
    }
    return { role: m.role, content: parts }
  })

  const enableThinking = Boolean(params.enableThinking) && !params.greedy
  const isUtilityCall = params.cacheEpoch === 0
  // Only images/audio attached to THIS turn force a full encoder pass. Recalled images
  // (cachedImages) live inside the cached KV prefix already, so follow-up turns can reuse it.
  const hasNewImages = Boolean(params.images && params.images.length > 0)
  const canUseKvCache = canUseKvCacheForTurn({
    kvCacheDisabledForSession,
    cacheEpoch: params.cacheEpoch,
    hasNewImages,
    hasAudio,
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const buildFullInputs = async (): Promise<Record<string, any>> => {
    const prompt: string = processor.apply_chat_template(hfMessages, {
      tokenize: false,
      add_generation_prompt: true,
      enable_thinking: enableThinking,
    })
    return processor(
      prompt,
      rawImagesForTurn && rawImagesForTurn.length > 0
        ? rawImagesForTurn.length === 1
          ? rawImagesForTurn[0]
          : rawImagesForTurn
        : null,
      hasAudio ? params.audioPcm16k! : null,
    )
  }

  // Try incremental KV-cache continuation first (feeds ONLY the new user turn delta tokens
  // into `past_key_values`, avoiding full prompt re-prefill and fixing Gemma 4's empty-thought
  // chat-template divergence between active generation prompts and historical turns).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inputs: Record<string, any> | null = null
  let kvCacheHit = false

  if (
    canUseKvCache &&
    canContinueKvCache(kvCacheState, {
      epoch: params.cacheEpoch,
      enableThinking,
      messages: params.messages,
    })
  ) {
    const newUserMsg = params.messages[params.messages.length - 1]
    if (newUserMsg && kvCacheState) {
      try {
        const deltaText = extractIncrementalDeltaText(
          (probeMsgs, opts) => processor.apply_chat_template(probeMsgs, opts),
          newUserMsg.content,
          enableThinking,
        )
        if (deltaText) {
          const encodedDelta = processor.tokenizer(deltaText, { add_special_tokens: false })
          const rawDelta = encodedDelta?.input_ids?.data as ArrayLike<number | bigint> | undefined
          const deltaTokens = rawDelta ? Array.from(rawDelta, (v) => BigInt(v)) : []
          const built = buildIncrementalInputIds(kvCacheState, deltaTokens)
          if (built) {
            const totalLen = built.fullInputIds.length
            const inputIdsTensor = new Tensor(
              'int64',
              BigInt64Array.from(built.fullInputIds),
              [1, totalLen],
            )
            const attentionMaskTensor = new Tensor(
              'int64',
              new BigInt64Array(totalLen).fill(1n),
              [1, totalLen],
            )
            inputs = {
              input_ids: inputIdsTensor,
              attention_mask: attentionMaskTensor,
            }
            kvCacheHit = true
          }
        }
      } catch {
        // Fall through cleanly to full prompt tokenization
        inputs = null
        kvCacheHit = false
      }
    }
  }

  if (!inputs) {
    if (!isUtilityCall && kvCacheState !== null) {
      // Free stale GPU KV-cache buffers before allocating new ones
      clearKvCache()
    }
    inputs = await buildFullInputs()
  }

  const genStart = performance.now()
  let firstTokenAt: number | null = null
  let lastStreamPostAt = 0
  let streamedText = ''
  const createStreamer = () =>
    params.stream
      ? new TextStreamer(processor.tokenizer, {
          skip_prompt: true,
          skip_special_tokens: true,
          callback_function: (tokenText: string) => {
            if (aborted) return
            const now = performance.now()
            if (firstTokenAt === null) {
              firstTokenAt = now
            }
            streamedText += tokenText
            if (now - lastStreamPostAt >= STREAM_POST_INTERVAL_MS) {
              lastStreamPostAt = now
              const clean = stripThinkingBlocks(streamedText)
              if (clean.length > 0) {
                post({ type: 'token', requestId: params.requestId, partial: clean })
              }
            }
          },
        })
      : undefined

  let streamer = createStreamer()

  const effectiveMaxNewTokens = enableThinking
    ? Math.max(params.maxNewTokens, 1024)
    : params.maxNewTokens

  const buildGenerateOpts = (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    modelInputs: Record<string, any>,
    useCache: boolean,
    withPastKv: boolean,
    activeStreamer: TextStreamer | undefined,
  ): Record<string, unknown> => {
    const opts: Record<string, unknown> = params.greedy
      ? {
          ...modelInputs,
          max_new_tokens: effectiveMaxNewTokens,
          do_sample: false,
          stopping_criteria: criteriaList,
          ...(activeStreamer ? { streamer: activeStreamer } : {}),
        }
      : {
          ...modelInputs,
          max_new_tokens: effectiveMaxNewTokens,
          do_sample: true,
          temperature: Math.max(0.05, Math.min(2.0, params.temperature ?? 1.0)),
          top_k: Math.max(1, Math.min(200, Math.round(params.topK ?? 64))),
          top_p: Math.max(0.1, Math.min(1.0, params.topP ?? 0.95)),
          stopping_criteria: criteriaList,
          ...(activeStreamer ? { streamer: activeStreamer } : {}),
        }
    if (useCache) {
      opts.return_dict_in_generate = true
      if (withPastKv && kvCacheState) {
        opts.past_key_values = kvCacheState.pastKeyValues
      }
    }
    return opts
  }

  let generateOpts = buildGenerateOpts(inputs, canUseKvCache, kvCacheHit, streamer)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let outputs: any
  try {
    outputs = await model.generate(generateOpts)
  } catch (err) {
    if (isGpuMemoryFailure(err) && lastLoadConfig) {
      const wasIncremental = kvCacheHit
      clearKvCache()
      kvCacheDisabledForSession = true
      kvCacheHit = false

      await disposeModel()
      try {
        await loadModelOnDevice(
          params.requestId,
          lastLoadConfig.modelId,
          lastLoadConfig.dtype,
          'webgpu',
        )
        activeDevice = 'webgpu'
        loadedKey = `${lastLoadConfig.modelId}:${lastLoadConfig.dtype}:webgpu`
        lastLoadConfig = { ...lastLoadConfig, device: 'webgpu' }
        if (wasIncremental) {
          inputs = await buildFullInputs()
        }
        streamedText = ''
        firstTokenAt = null
        streamer = createStreamer()
        generateOpts = buildGenerateOpts(inputs, false, false, streamer)
        outputs = await model.generate(generateOpts)
      } catch (retryErr) {
        if (isGpuMemoryFailure(retryErr)) {
          throw new Error(
            'GPU WebGPU persa durante la generazione (memoria GPU insufficiente o driver riavviato). Prova a passare a WASM nelle Impostazioni.',
          )
        }
        throw retryErr
      }
    } else if (kvCacheHit) {
      clearKvCache()
      kvCacheHit = false
      inputs = await buildFullInputs()
      streamedText = ''
      firstTokenAt = null
      streamer = createStreamer()
      generateOpts = buildGenerateOpts(inputs, canUseKvCache, false, streamer)
      outputs = await model.generate(generateOpts)
    } else {
      throw err
    }
  }

  const sequences = outputs?.sequences ?? outputs
  const promptLen = inputs.input_ids?.dims?.at(-1) ?? 0
  const generatedTokensSlice = sequences.slice(null, [promptLen, null])
  // TextStreamer already decoded every visible token while generating. Reusing
  // that text avoids a full second batch_decode pass on long replies.
  const streamedFinal = params.stream && !aborted && streamedText ? stripThinkingBlocks(streamedText) : ''
  const decoded = streamedFinal ? null : processor.batch_decode(generatedTokensSlice, {
    skip_special_tokens: true,
  })
  const finalText = streamedFinal || stripThinkingBlocks(decoded?.[0] ?? '')

  if (canUseKvCache && !aborted && outputs?.past_key_values && sequences?.data) {
    const seqIds = Array.from(sequences.data as ArrayLike<number | bigint>, (v) => BigInt(v))
    const pkv = outputs.past_key_values as { get_seq_length?: () => number; dispose?: () => void }
    const pastLength =
      typeof pkv.get_seq_length === 'function' ? pkv.get_seq_length() : seqIds.length - 1
    const turnEndId = processor?.tokenizer?.convert_tokens_to_ids?.('<turn|>')
    const legacyTurnEndId = processor?.tokenizer?.convert_tokens_to_ids?.('<end_of_turn>')
    const eosTokenId = resolveEosTokenId(
      seqIds[seqIds.length - 1],
      model?.generation_config?.eos_token_id,
      model?.config?.eos_token_id,
      processor?.tokenizer?.eos_token_id,
      typeof turnEndId === 'number' && turnEndId >= 0 ? turnEndId : undefined,
      typeof legacyTurnEndId === 'number' && legacyTurnEndId >= 0 ? legacyTurnEndId : undefined,
    )
    if (eosTokenId !== null && pastLength > 0 && pastLength <= seqIds.length) {
      kvCacheState = {
        epoch: params.cacheEpoch,
        enableThinking,
        sequenceIds: seqIds,
        pastLength,
        eosTokenId,
        promptMessages: params.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
        })),
        generatedReplyTrimmed: finalText.trim(),
        pastKeyValues: outputs.past_key_values,
      }
    } else {
      // Turn stopped on max_new_tokens without closing EOS: dispose cleanly so next turn re-prefills accurately
      kvCacheState = {
        epoch: params.cacheEpoch,
        enableThinking,
        sequenceIds: seqIds,
        pastLength,
        eosTokenId: null,
        promptMessages: [],
        generatedReplyTrimmed: '',
        pastKeyValues: outputs.past_key_values,
      }
      clearKvCache()
    }
  } else if (!isUtilityCall && (!canUseKvCache || aborted)) {
    clearKvCache()
  }

  // Predictive guard: warn the UI while there is still time to compact, and
  // release the preserved KV buffers *before* the GPU device is exhausted.
  const pressure = reportGpuPressure(params.requestId, kvCacheState?.pastLength ?? 0)
  if (pressure.dropKvCache) {
    clearKvCache()
  }

  const generatedTokens = Math.max(0, (sequences.dims?.at(-1) ?? promptLen) - promptLen)
  const endAt = performance.now()
  const ttftMs = Math.round((firstTokenAt ?? endAt) - genStart)
  const decodeSec = Math.max(0.001, (endAt - (firstTokenAt ?? genStart)) / 1000)
  const tokensPerSec =
    generatedTokens > 0 ? Number((generatedTokens / decodeSec).toFixed(1)) : 0

  return {
    text: finalText,
    aborted,
    stats: {
      ttftMs,
      tokensPerSec,
      generatedTokens,
      kvCacheHit,
      device: activeDevice,
    },
  }
}

self.onmessage = (event: MessageEvent<LlmWorkerInbound>) => {
  const msg = event.data

  if (msg.type === 'abort') {
    if (!msg.requestId || msg.requestId === activeRunRequestId) {
      aborted = true
      stoppingCriteria?.interrupt()
    } else {
      abortedRequestIds.add(msg.requestId)
    }
    return
  }

  queue = queue
    .then(async () => {
      try {
        if (msg.type === 'load') {
          await handleLoad(msg)
        } else if (msg.type === 'generate') {
          const res = await runGeneration({
            requestId: msg.requestId,
            messages: msg.messages,
            maxNewTokens: msg.maxNewTokens ?? 512,
            cacheEpoch: msg.cacheEpoch ?? 1,
            imageMessageId: msg.imageMessageId,
            stream: msg.stream ?? true,
            audioPcm16k: msg.audioPcm16k,
            images: msg.images,
            greedy: msg.greedy ?? false,
            temperature: msg.temperature,
            topP: msg.topP,
            topK: msg.topK,
            enableThinking: msg.enableThinking,
          })
          post({
            type: 'done',
            requestId: msg.requestId,
            text: res.text,
            aborted: res.aborted,
            stats: res.stats,
          })
        } else if (msg.type === 'transcribe') {
          const promptText =
            msg.language === 'ja'
              ? 'この音声で話されている内容を、句読点を含めて日本語で正確に文字起こししてください。文字起こし結果のみを出力し、コメントや引用符は付けないでください。'
              : msg.language === 'en'
                ? 'Transcribe everything spoken in this audio verbatim in English with proper punctuation. Output only the transcribed text, with no commentary or quotes.'
                : 'Trascrivi fedelmente in italiano tutto ciò che viene detto in questo audio, con la punteggiatura corretta. Restituisci solo il testo trascritto, senza commenti né virgolette.'
          const res = await runGeneration({
            requestId: msg.requestId,
            messages: [{ role: 'user', content: promptText }],
            maxNewTokens: 256,
            cacheEpoch: 0,
            stream: false,
            audioPcm16k: msg.audioPcm16k,
            greedy: true,
          })
          post({
            type: 'done',
            requestId: msg.requestId,
            text: res.text,
            aborted: res.aborted,
            stats: res.stats,
          })
        } else if (msg.type === 'summarize' || msg.type === 'extract_facts') {
          const res = await runGeneration({
            requestId: msg.requestId,
            messages: [{ role: 'user', content: msg.prompt }],
            maxNewTokens: msg.maxNewTokens ?? 256,
            cacheEpoch: 0,
            stream: false,
            greedy: true,
          })
          post({
            type: 'done',
            requestId: msg.requestId,
            text: res.text,
            aborted: res.aborted,
            stats: res.stats,
          })
        } else if (msg.type === 'count_tokens') {
          if (!processor?.tokenizer) {
            const approx = Math.ceil(msg.text.length / 3.5)
            post({ type: 'tokens_count', requestId: msg.requestId, count: approx })
          } else {
            const encoded = processor.tokenizer(msg.text)
            const count = encoded.input_ids?.dims?.at(-1) ?? Math.ceil(msg.text.length / 3.5)
            post({ type: 'tokens_count', requestId: msg.requestId, count })
          }
        } else if (msg.type === 'dispose_cache') {
          cachedImages = null
          clearKvCache()
          post({ type: 'disposed', requestId: msg.requestId })
        } else if (msg.type === 'unload') {
          cachedImages = null
          await disposeModel()
          post({ type: 'disposed', requestId: msg.requestId })
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        post({ type: 'error', requestId: msg.requestId, message })
      }
    })
    .catch(() => {
      // Keep queue alive across unexpected rejections
    })
}
