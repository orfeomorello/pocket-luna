import { IkiMotion, IkiPlayer } from '@ikijs/engine'
import { StandardParameter, loadIkiModel, type IkiModel } from '@ikijs/format'
import type { EmotionId } from '../ai/responseNormalizer'
import type { StagePerformanceMode } from '../utils/gpuGovernor'
import { isMobileDevice } from '../utils/storage'
import type {
  CharacterWorkerInbound,
  CharacterWorkerOutbound,
} from '../worker/character.worker'
import type {
  CharacterActivityState,
  CharacterAdapter,
  CharacterPerformanceOptions,
  TouchZone,
} from './types'
import {
  computeCappedCanvasSize,
  createIkiCanvasProxy,
  precreateLightweightWebGl2,
  type BackingPixelSize,
} from './webglConfig'

/** Tracks canvases whose control has already been transferred to an OffscreenCanvas worker. */
const transferredCanvases = new WeakSet<HTMLCanvasElement>()

const POKE_EMOTIONS: EmotionId[] = ['shy', 'surprised', 'wink', 'smile', 'puffed', 'laugh']
const HEADPAT_EMOTIONS: EmotionId[] = ['smitten', 'smile', 'laugh']
const CHEEK_EMOTIONS: EmotionId[] = ['shy', 'embarrassed']
const BODY_EMOTIONS: EmotionId[] = ['surprised', 'wink', 'puffed']

const IDLE_MICRO_MOTIONS = ['Nod', 'Happy', 'Thinking'] as const

const EMOTION_MOTION_MAP: Partial<Record<EmotionId, string>> = {
  neutral: 'Nod',
  smile: 'Happy',
  laugh: 'Laugh',
  shy: 'Shy',
  surprised: 'Surprised',
  sad: 'Sad',
  angry: 'Angry',
  smitten: 'Smitten',
  thinking: 'Thinking',
  wink: 'Wink',
  sleepy: 'Sleepy',
  puffed: 'Puffed',
  smug: 'Happy',
  speechless: 'Surprised',
  embarrassed: 'Shy',
  wronged: 'Sad',
}

interface IkiPlayerInternal {
  renderFrame?: () => void
  gl?: WebGL2RenderingContext
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)] ?? list[0]!
}

async function rasterizeSvgDataUri(source: string): Promise<string> {
  if (!source.startsWith('data:image/svg+xml') || typeof Image === 'undefined') {
    return source
  }
  const img = new Image()
  img.src = source
  await img.decode()
  const w = img.naturalWidth || 256
  const h = img.naturalHeight || 256
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.drawImage(img, 0, 0, w, h)
  return canvas.toDataURL('image/png')
}

async function rasterizeSvgTextures(model: IkiModel): Promise<IkiModel> {
  if (!model.textures || model.textures.length === 0) return model
  const textures = await Promise.all(
    model.textures.map(async (tex) => ({
      ...tex,
      source: await rasterizeSvgDataUri(tex.source),
    })),
  )
  return { ...model, textures }
}

export class IkiCharacterAdapter implements CharacterAdapter {
  readonly engine = 'iki' as const
  private canvas: HTMLCanvasElement | null = null
  private worker: Worker | null = null
  private usingWorker = false
  private pendingWorkerLoads = new Map<
    string,
    { resolve: (res: { failedTextures: number[] }) => void; reject: (err: Error) => void }
  >()
  private pendingWorkerCaptures = new Map<string, (bitmap: ImageBitmap | null) => void>()
  private lastCssSize: { width: number; height: number } = { width: 400, height: 400 }
  private pixelSize: BackingPixelSize = { width: 400, height: 400 }
  private player: IkiPlayer | null = null
  private motion: IkiMotion | null = null
  private model: IkiModel | null = null
  private lastModelJson: string | null = null
  private rafId = 0
  private mouthOpen = 0
  private currentEmotion: EmotionId = 'neutral'
  private useFallback2D = false

  // GPU performance & lifecycle governance
  private performanceMode: StagePerformanceMode = 'full'
  private targetFps = 60
  private autonomousIdleEnabled = true
  private lastFrameMs = 0
  private pendingResize: { width: number; height: number } | null = null
  private pendingResumeEmotion: EmotionId | null = null
  private contextLost = false
  private onContextLostChange: ((lost: boolean) => void) | null = null
  private onEmotionChange: ((emotion: EmotionId) => void) | null = null
  private handleContextLostBound: ((e: Event) => void) | null = null
  private handleContextRestoredBound: (() => void) | null = null

  // Autonomous Idle Director & Anticipation state
  private activity: CharacterActivityState = 'idle'
  private userPointerActive = false
  private lastInteractionMs = performance.now()
  private nextSaccadeMs = performance.now() + 2400
  private nextIdleGestureMs = performance.now() + 10_500
  private nextListenNodMs = performance.now() + 3200
  private nextThinkingMotionMs = performance.now() + 3600
  private lastTypingCueMs = 0
  private typingGazeX = 0
  private drowsyActive = false
  private preDrowsyEmotion: EmotionId = 'smile'

  setContextLostHandler(handler: ((lost: boolean) => void) | null): void {
    this.onContextLostChange = handler
  }

  setEmotionChangeHandler(handler: ((emotion: EmotionId) => void) | null): void {
    this.onEmotionChange = handler
  }

  private createMainThreadPlayer(targetCanvas: HTMLCanvasElement): IkiPlayer {
    precreateLightweightWebGl2(targetCanvas)
    const proxy = createIkiCanvasProxy(targetCanvas, () => this.pixelSize)
    return new IkiPlayer(proxy)
  }

  private postToWorker(msg: CharacterWorkerInbound, transfer?: Transferable[]): void {
    if (!this.worker) return
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(msg, transfer)
    } else {
      this.worker.postMessage(msg)
    }
  }

  private teardownWorker(): void {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'destroy' } satisfies CharacterWorkerInbound)
        this.worker.terminate()
      } catch {
        // Ignore worker termination errors
      }
      this.worker = null
    }
    this.usingWorker = false
    for (const [, pending] of this.pendingWorkerLoads) {
      pending.resolve({ failedTextures: [] })
    }
    this.pendingWorkerLoads.clear()
    for (const [, resolve] of this.pendingWorkerCaptures) {
      resolve(null)
    }
    this.pendingWorkerCaptures.clear()
  }

  async mount(canvas: HTMLCanvasElement): Promise<void> {
    this.detachContextListeners()
    this.teardownWorker()
    this.canvas = canvas
    this.contextLost = false

    const rectW = canvas.clientWidth || this.lastCssSize.width || 400
    const rectH = canvas.clientHeight || this.lastCssSize.height || 400
    this.lastCssSize = { width: rectW, height: rectH }
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    const mobile = isMobileDevice()
    this.pixelSize = computeCappedCanvasSize(rectW, rectH, dpr, mobile)

    // Prefer dedicated OffscreenCanvas WebGL2 Worker so Luna's breathing, blinking & expressions
    // run on an independent thread and never drop frames during UI layout, typing, or IndexedDB I/O.
    const canTransferOffscreen =
      typeof Worker !== 'undefined' &&
      typeof canvas.transferControlToOffscreen === 'function' &&
      !transferredCanvases.has(canvas)

    if (canTransferOffscreen) {
      try {
        const offscreen = canvas.transferControlToOffscreen()
        transferredCanvases.add(canvas)
        const worker = new Worker(new URL('../worker/character.worker.ts', import.meta.url), {
          type: 'module',
        })
        worker.onmessage = (event: MessageEvent<CharacterWorkerOutbound>) => {
          const msg = event.data
          if (msg.type === 'loaded') {
            const req = this.pendingWorkerLoads.get(msg.requestId)
            if (req) {
              this.pendingWorkerLoads.delete(msg.requestId)
              req.resolve({ failedTextures: msg.failedTextures })
            }
          } else if (msg.type === 'context_lost') {
            this.contextLost = msg.lost
            this.onContextLostChange?.(msg.lost)
          } else if (msg.type === 'emotion_change') {
            this.currentEmotion = msg.emotion
            this.onEmotionChange?.(msg.emotion)
          } else if (msg.type === 'captured_frame') {
            const resolve = this.pendingWorkerCaptures.get(msg.requestId)
            if (resolve) {
              this.pendingWorkerCaptures.delete(msg.requestId)
              resolve(msg.bitmap)
            } else {
              msg.bitmap?.close()
            }
          } else if (msg.type === 'error' && msg.requestId) {
            const req = this.pendingWorkerLoads.get(msg.requestId)
            if (req) {
              this.pendingWorkerLoads.delete(msg.requestId)
              req.reject(new Error(msg.message))
            }
          }
        }
        worker.onerror = () => {
          for (const [, pending] of this.pendingWorkerLoads) {
            pending.resolve({ failedTextures: [] })
          }
          this.pendingWorkerLoads.clear()
          for (const [, resolve] of this.pendingWorkerCaptures) {
            resolve(null)
          }
          this.pendingWorkerCaptures.clear()
        }
        this.worker = worker
        this.usingWorker = true
        this.useFallback2D = false
        this.postToWorker(
          {
            type: 'init',
            canvas: offscreen,
            width: rectW,
            height: rectH,
            dpr,
            isMobile: mobile,
          },
          [offscreen],
        )
        return
      } catch {
        // Fall through to lightweight main-thread WebGL2 if OffscreenCanvas transfer fails
        this.teardownWorker()
      }
    }

    this.handleContextLostBound = (e: Event) => {
      e.preventDefault()
      this.contextLost = true
      this.stopLoops()
      this.onContextLostChange?.(true)
    }

    this.handleContextRestoredBound = () => {
      if (!this.canvas) return
      const targetCanvas = this.canvas
      const savedJson = this.lastModelJson
      this.contextLost = false
      if (this.player) {
        try {
          this.player.destroy()
        } catch {
          // Ignore errors when cleaning up lost context
        }
        this.player = null
      }
      this.motion = null
      try {
        this.player = this.createMainThreadPlayer(targetCanvas)
        this.useFallback2D = false
      } catch {
        this.player = null
        this.useFallback2D = true
      }
      this.onContextLostChange?.(false)
      if (savedJson) {
        void this.loadModel(savedJson)
      }
    }

    canvas.addEventListener('webglcontextlost', this.handleContextLostBound, false)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestoredBound, false)

    try {
      canvas.width = this.pixelSize.width
      canvas.height = this.pixelSize.height
      this.player = this.createMainThreadPlayer(canvas)
      this.useFallback2D = false
    } catch {
      // Graceful fallback if WebGL2 is unavailable
      this.player = null
      this.useFallback2D = true
    }
  }

  async loadModel(modelJson: string): Promise<{ failedTextures: number[] }> {
    this.lastModelJson = modelJson

    if (this.usingWorker && this.worker) {
      let jsonForWorker = modelJson
      if (modelJson.includes('data:image/svg+xml')) {
        const parsedSvg = loadIkiModel(modelJson)
        const rasterized = await rasterizeSvgTextures(parsedSvg)
        jsonForWorker = JSON.stringify(rasterized)
      }
      const requestId = crypto.randomUUID()
      return new Promise<{ failedTextures: number[] }>((resolve, reject) => {
        this.pendingWorkerLoads.set(requestId, { resolve, reject })
        this.postToWorker({ type: 'load_model', requestId, modelJson: jsonForWorker })
      })
    }

    const parsed = loadIkiModel(modelJson)
    this.model = parsed

    if (this.useFallback2D || !this.player) {
      if (this.performanceMode !== 'suspended') {
        this.startFallbackLoop()
      }
      return { failedTextures: [] }
    }

    const rasterized = await rasterizeSvgTextures(parsed)
    const result = await this.player.load(rasterized)

    if (
      rasterized.textures &&
      rasterized.textures.length > 0 &&
      result.failedTextures.length >= rasterized.textures.length
    ) {
      this.useFallback2D = true
      if (this.performanceMode !== 'suspended') {
        this.startFallbackLoop()
      }
      return { failedTextures: result.failedTextures }
    }

    this.motion = new IkiMotion(
      rasterized,
      (id) => this.player?.getParameter(id) ?? 0,
      (id, value) => this.player?.setParameter(id, value),
    )

    const now = performance.now()
    this.lastInteractionMs = now
    this.nextSaccadeMs = now + 2200
    this.nextIdleGestureMs = now + 9000
    this.drowsyActive = false

    this.motion.playExpression(this.currentEmotion)
    if (this.performanceMode === 'suspended') {
      // Render a single calm initial frame and stay paused (0 FPS) until GPU governor resumes us
      this.motion.update(now)
      this.applyAnatomicalGuard()
      this.renderSingleWebGlFrame()
    } else {
      this.motion.playMotion('Nod', 0)
      this.startActiveLoop()
    }
    return { failedTextures: result.failedTextures }
  }

  setPerformanceMode(mode: StagePerformanceMode, opts?: CharacterPerformanceOptions): void {
    const prevMode = this.performanceMode
    this.performanceMode = mode
    if (opts?.targetFps !== undefined) {
      this.targetFps = Math.max(0, opts.targetFps)
    } else {
      this.targetFps = mode === 'suspended' ? 0 : mode === 'eco' ? 24 : 60
    }
    if (opts?.autonomousIdle !== undefined) {
      this.autonomousIdleEnabled = opts.autonomousIdle
    } else {
      this.autonomousIdleEnabled = mode === 'full'
    }

    if (this.usingWorker) {
      this.postToWorker({ type: 'performance_mode', mode, opts })
      return
    }

    if (mode === 'suspended') {
      this.stopLoops()
      if (opts?.holdExpression && !this.contextLost) {
        this.paintCalmHoldPose(opts.holdExpression)
      }
      return
    }

    // Resuming from suspended (or switching between eco <-> full)
    if (prevMode === 'suspended' && !this.contextLost) {
      if (this.pendingResize) {
        const { width, height } = this.pendingResize
        this.pendingResize = null
        this.applyCanvasSize(width, height)
      }
      this.lastFrameMs = 0
      const pendingEmotion = this.pendingResumeEmotion
      this.pendingResumeEmotion = null
      if (this.model) {
        this.startActiveLoop()
      }
      if (pendingEmotion) {
        this.playExpression(pendingEmotion)
      }
    }
  }

  playExpression(emotion: EmotionId): void {
    // Avoid resetting drowsy state or re-triggering motion when React echoes back an
    // emotion change that the adapter itself just emitted.
    if (emotion === this.currentEmotion && this.pendingResumeEmotion === null) {
      return
    }
    this.currentEmotion = emotion
    this.drowsyActive = false
    this.lastInteractionMs = performance.now()

    if (this.usingWorker) {
      this.postToWorker({ type: 'play_expression', emotion })
      return
    }

    // While WebGPU owns the GPU, defer the animated reaction until resume
    if (this.performanceMode === 'suspended') {
      this.pendingResumeEmotion = emotion
      return
    }

    if (this.motion) {
      const ok = this.motion.playExpression(emotion)
      if (!ok) {
        this.motion.playExpression('neutral')
      }
      const motionGroup = EMOTION_MOTION_MAP[emotion]
      if (motionGroup) {
        this.motion.playMotion(motionGroup, 0)
      }
    }
  }

  setActivityState(state: CharacterActivityState): void {
    if (this.activity === state) return
    const prev = this.activity
    this.activity = state
    const now = performance.now()

    if (this.usingWorker) {
      this.postToWorker({ type: 'activity_state', state })
      return
    }

    if (state !== 'idle') {
      this.wakeUpIfDrowsy(now)
    }

    if (!this.motion || this.performanceMode === 'suspended') return

    if (state === 'typing') {
      this.lastTypingCueMs = now
      this.motion.setGazeTarget(this.typingGazeX, -0.45)
    } else if (state === 'recording') {
      this.motion.setGazeTarget(0, 0.08)
      this.currentEmotion = 'smile'
      this.motion.playExpression('smile')
      this.motion.playMotion('Nod', 0)
      this.onEmotionChange?.('smile')
      this.nextListenNodMs = now + 3400
    } else if (state === 'thinking') {
      this.currentEmotion = 'thinking'
      this.motion.playExpression('thinking')
      if (this.performanceMode === 'full') {
        this.motion.playMotion('Thinking', 0)
      }
      this.onEmotionChange?.('thinking')
      this.motion.setGazeTarget(0.45, 0.36)
      this.nextThinkingMotionMs = now + 4400
    } else if (state === 'speaking') {
      this.motion.setGazeTarget(0, 0.06)
    } else if (state === 'idle') {
      if (prev === 'typing' || prev === 'recording' || prev === 'thinking') {
        this.motion.playExpression(this.currentEmotion)
      }
      if (!this.userPointerActive) {
        this.motion.setGazeTarget(0, 0.05)
      }
      this.nextSaccadeMs = now + 2600
      this.nextIdleGestureMs = now + 11_000
    }
  }

  setTypingCue(progressX: number): void {
    if (this.performanceMode === 'suspended') return
    if (this.usingWorker) {
      this.postToWorker({ type: 'typing_cue', progressX })
      return
    }
    const now = performance.now()
    this.lastInteractionMs = now
    this.lastTypingCueMs = now
    this.typingGazeX = clamp(progressX, -0.32, 0.32)
    this.wakeUpIfDrowsy(now)
    if (this.motion && !this.userPointerActive && this.activity === 'typing') {
      this.motion.setGazeTarget(this.typingGazeX, -0.45)
    }
  }

  interactAt(zone: TouchZone): { emotion: EmotionId; reaction: string } {
    const now = performance.now()
    this.lastInteractionMs = now
    this.drowsyActive = false

    let emotion: EmotionId
    let reaction: string
    if (zone === 'head') {
      emotion = pickRandom(HEADPAT_EMOTIONS)
      reaction = '♥'
    } else if (zone === 'cheek') {
      emotion = pickRandom(CHEEK_EMOTIONS)
      reaction = '///'
    } else {
      emotion = pickRandom(BODY_EMOTIONS)
      reaction = '✦'
    }

    if (this.usingWorker) {
      this.currentEmotion = emotion
      this.postToWorker({ type: 'interact_at', zone, emotion })
      return { emotion, reaction }
    }

    this.playExpression(emotion)
    return { emotion, reaction }
  }

  setMouthOpen(value: number): void {
    this.mouthOpen = clamp(value, 0, 1)
    if (this.usingWorker) {
      this.postToWorker({ type: 'mouth_open', value: this.mouthOpen })
      return
    }
    if (this.player && this.performanceMode !== 'suspended' && this.mouthOpen > 0.01) {
      this.player.setParameter(StandardParameter.MouthOpen, this.mouthOpen)
    }
  }

  setGazeTarget(x: number, y: number): void {
    if (this.performanceMode === 'suspended') return
    if (this.usingWorker) {
      this.postToWorker({ type: 'gaze_target', x, y })
      return
    }
    const now = performance.now()
    this.userPointerActive = true
    this.lastInteractionMs = now
    this.wakeUpIfDrowsy(now)
    this.motion?.setGazeTarget(clamp(x, -1, 1), clamp(y, -1, 1))
  }

  clearGazeTarget(): void {
    this.userPointerActive = false
    if (this.performanceMode === 'suspended') return
    if (this.usingWorker) {
      this.postToWorker({ type: 'clear_gaze' })
      return
    }
    if (this.activity === 'typing') {
      this.motion?.setGazeTarget(this.typingGazeX, -0.45)
    } else {
      this.motion?.clearGazeTarget()
    }
  }

  poke(): EmotionId {
    const next = pickRandom(POKE_EMOTIONS)
    this.playExpression(next)
    return next
  }

  resize(width: number, height: number): void {
    this.lastCssSize = { width, height }
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    const mobile = isMobileDevice()
    if (this.usingWorker) {
      this.pixelSize = computeCappedCanvasSize(width, height, dpr, mobile)
      this.postToWorker({ type: 'resize', width, height, dpr, isMobile: mobile })
      return
    }
    if (!this.canvas) return
    if (this.performanceMode === 'suspended') {
      // Never mutate canvas.width/height while paused (that wipes the unpreserved WebGL front buffer!)
      this.pendingResize = { width, height }
      return
    }
    this.applyCanvasSize(width, height)
  }

  async captureCharacterFrameAsync(
    emotion: EmotionId,
  ): Promise<HTMLCanvasElement | ImageBitmap | null> {
    if (this.usingWorker && this.worker) {
      const requestId = crypto.randomUUID()
      return new Promise<ImageBitmap | null>((resolve) => {
        const timeout = window.setTimeout(() => {
          this.pendingWorkerCaptures.delete(requestId)
          resolve(null)
        }, 2000)
        this.pendingWorkerCaptures.set(requestId, (bitmap) => {
          window.clearTimeout(timeout)
          resolve(bitmap)
        })
        this.postToWorker({ type: 'capture_frame', requestId, emotion })
      })
    }
    return this.captureCharacterFrame(emotion)
  }

  /**
   * Synchronously renders a camera-ready selfie pose with the requested expression at full
   * intensity and copies the WebGL2 framebuffer onto an offscreen 2D canvas before swap,
   * then immediately restores the live pose so the stage never flickers.
   */
  captureCharacterFrame(emotion: EmotionId): HTMLCanvasElement | null {
    if (!this.canvas || !this.player || !this.model || this.useFallback2D || this.contextLost) {
      return null
    }
    if (this.canvas.width <= 0 || this.canvas.height <= 0) return null
    const internal = this.player as unknown as IkiPlayerInternal
    if (internal.gl?.isContextLost?.()) return null

    // 1. Save live parameter values
    const saved = new Map<string, number>()
    for (const p of this.model.parameters) {
      saved.set(p.id, this.player.getParameter(p.id))
    }

    try {
      // 2. Reset all parameters to clean resting defaults (no mid-blink or stray motion)
      for (const p of this.model.parameters) {
        this.player.setParameter(p.id, p.default)
      }

      // 3. Apply the target expression at 100% crisp full intensity
      const expr =
        this.model.expressions?.find((e) => e.id === emotion) ??
        this.model.expressions?.find((e) => e.id === 'neutral')
      if (expr) {
        for (const item of expr.parameters) {
          const cur = this.player.getParameter(item.parameter)
          if (item.blend === 'add') {
            this.player.setParameter(item.parameter, cur + item.value)
          } else if (item.blend === 'multiply') {
            this.player.setParameter(item.parameter, cur * item.value)
          } else {
            this.player.setParameter(item.parameter, item.value)
          }
        }
      }

      // 4. Add a charming natural selfie head pose & direct lens eye contact
      const tiltSign = Math.random() < 0.5 ? -1 : 1
      const curAngleX = this.player.getParameter(StandardParameter.AngleX)
      const curAngleY = this.player.getParameter(StandardParameter.AngleY)
      const curAngleZ = this.player.getParameter(StandardParameter.AngleZ)

      const selfieAngleX =
        Math.abs(curAngleX) > 2 ? curAngleX : tiltSign * (3 + Math.random() * 3.5)
      const selfieAngleZ =
        Math.abs(curAngleZ) > 2
          ? curAngleZ + tiltSign * 1.5
          : tiltSign * (4 + Math.random() * 3)
      const selfieAngleY =
        emotion === 'sad' || emotion === 'sleepy' || emotion === 'wronged'
          ? curAngleY
          : curAngleY + 2

      this.player.setParameter(StandardParameter.AngleX, selfieAngleX)
      this.player.setParameter(StandardParameter.AngleY, selfieAngleY)
      this.player.setParameter(StandardParameter.AngleZ, selfieAngleZ)
      this.player.setParameter(StandardParameter.Breath, 0.45)

      if (emotion !== 'thinking' && emotion !== 'puffed') {
        // Look gently toward the camera lens
        this.player.setParameter(StandardParameter.EyeballX, clamp(-selfieAngleX * 0.02, -0.25, 0.25))
        this.player.setParameter(StandardParameter.EyeballY, 0.08)
      }

      this.applyAnatomicalGuard()

      // 5. Render synchronously and copy WebGL2 canvas in the SAME call stack before buffer swap
      this.renderSingleWebGlFrame()

      const snap = document.createElement('canvas')
      snap.width = this.canvas.width
      snap.height = this.canvas.height
      const ctx = snap.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(this.canvas, 0, 0)
      return snap
    } catch {
      return null
    } finally {
      // 6. Restore live parameters and re-render current frame seamlessly
      for (const [id, val] of saved) {
        this.player.setParameter(id, val)
      }
      this.renderSingleWebGlFrame()
    }
  }

  destroy(): void {
    this.stopLoops()
    this.detachContextListeners()
    this.teardownWorker()
    this.motion = null
    this.model = null
    this.pendingResize = null
    this.pendingResumeEmotion = null
    if (this.player) {
      try {
        this.player.destroy()
      } catch {
        // Ignore cleanup errors on lost WebGL contexts
      }
      this.player = null
    }
    this.canvas = null
  }

  private applyCanvasSize(width: number, height: number): void {
    if (!this.canvas) return
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    this.pixelSize = computeCappedCanvasSize(width, height, dpr, isMobileDevice())
    this.canvas.width = this.pixelSize.width
    this.canvas.height = this.pixelSize.height
  }

  private detachContextListeners(): void {
    if (this.canvas) {
      if (this.handleContextLostBound) {
        this.canvas.removeEventListener('webglcontextlost', this.handleContextLostBound)
      }
      if (this.handleContextRestoredBound) {
        this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestoredBound)
      }
    }
    this.handleContextLostBound = null
    this.handleContextRestoredBound = null
  }

  private hasManualRenderFrame(): boolean {
    return typeof (this.player as IkiPlayerInternal | null)?.renderFrame === 'function'
  }

  private renderSingleWebGlFrame(): void {
    if (!this.player || this.contextLost) return
    const internal = this.player as unknown as IkiPlayerInternal
    if (internal.gl?.isContextLost?.()) return
    if (typeof internal.renderFrame === 'function') {
      internal.renderFrame()
    }
  }

  /**
   * Paints a single calm, centered pose onto the WebGL canvas right before suspending
   * (e.g. a thoughtful upward gaze while WebGPU generates the reply), then leaves
   * WebGL2 at 0 FPS without advancing or skewing IkiMotion's monotonic clock.
   */
  private paintCalmHoldPose(expression: EmotionId): void {
    if (!this.player || this.useFallback2D || this.contextLost) return
    if (expression === 'thinking') {
      this.player.setParameter(StandardParameter.AngleX, 4)
      this.player.setParameter(StandardParameter.AngleY, 2)
      this.player.setParameter(StandardParameter.AngleZ, 2.5)
      this.player.setParameter(StandardParameter.BodyAngleZ, 1)
      this.player.setParameter(StandardParameter.EyeOpenLeft, 0.92)
      this.player.setParameter(StandardParameter.EyeOpenRight, 0.92)
      this.player.setParameter(StandardParameter.EyeballX, 0.45)
      this.player.setParameter(StandardParameter.EyeballY, 0.38)
      this.player.setParameter(StandardParameter.BrowLeftY, 0.35)
      this.player.setParameter(StandardParameter.BrowRightY, -0.1)
      this.player.setParameter(StandardParameter.MouthOpen, 0)
      this.player.setParameter(StandardParameter.MouthForm, -0.1)
    }
    this.applyAnatomicalGuard()
    this.renderSingleWebGlFrame()
  }

  private stopLoops(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId)
      this.rafId = 0
    }
    this.player?.stop()
  }

  private startActiveLoop(): void {
    this.stopLoops()
    if (this.performanceMode === 'suspended' || this.contextLost) return
    if (this.useFallback2D || !this.player) {
      this.startFallbackLoop()
      return
    }
    this.startUnifiedMotionLoop()
    // Only use IkiPlayer's internal loop if the manual renderFrame hook is unavailable
    if (!this.hasManualRenderFrame()) {
      this.player.start()
    }
  }

  private wakeUpIfDrowsy(now: number): void {
    this.lastInteractionMs = now
    if (!this.drowsyActive) return
    this.drowsyActive = false
    this.currentEmotion = this.preDrowsyEmotion
    this.onEmotionChange?.(this.preDrowsyEmotion)
    if (this.motion && this.performanceMode !== 'suspended') {
      this.motion.playExpression(this.preDrowsyEmotion)
      this.motion.playMotion('Nod', 0)
    }
  }

  /**
   * Anatomical head-neck-spine safeguard:
   *  1. Softly bounds combined head angles (idle + gaze + expression + motion) so the head
   *     never drifts far off the body axis.
   *  2. Adds subtle organic shoulder/torso follow along the Z axis so head tilts feel
   *     naturally connected to the spine.
   */
  private applyAnatomicalGuard(): void {
    if (!this.player) return
    const angleX = clamp(this.player.getParameter(StandardParameter.AngleX), -22, 22)
    const angleY = clamp(this.player.getParameter(StandardParameter.AngleY), -18, 18)
    const angleZ = clamp(this.player.getParameter(StandardParameter.AngleZ), -15, 15)
    this.player.setParameter(StandardParameter.AngleX, angleX)
    this.player.setParameter(StandardParameter.AngleY, angleY)
    this.player.setParameter(StandardParameter.AngleZ, angleZ)

    const curBodyZ = this.player.getParameter(StandardParameter.BodyAngleZ)
    const coupledBodyZ = clamp(curBodyZ + angleZ * 0.14, -5, 5)
    this.player.setParameter(StandardParameter.BodyAngleZ, coupledBodyZ)
  }

  private tickAutonomousDirector(now: number): void {
    if (!this.motion || !this.player) return

    // 1. Typing anticipation: look down at keyboard while typing, glance back up expectantly on pause
    if (this.activity === 'typing' && !this.userPointerActive) {
      if (now - this.lastTypingCueMs > 2400) {
        this.motion.setGazeTarget(0, 0.08)
      }
      return
    }

    // 2. Voice recording listening: periodic encouraging head nods
    if (this.activity === 'recording') {
      if (now >= this.nextListenNodMs) {
        this.nextListenNodMs = now + 3200 + Math.random() * 1400
        if (!this.motion.activeMotion()) {
          this.motion.playMotion('Nod', 0)
        }
      }
      return
    }

    // 3. LLM generating — keep gentle Thinking motion alive even in lightweight eco mode
    if (this.activity === 'thinking') {
      if (now >= this.nextThinkingMotionMs) {
        this.nextThinkingMotionMs = now + 4400 + Math.random() * 1600
        if (!this.motion.activeMotion()) {
          this.motion.playMotion('Thinking', 0)
        }
      }
      return
    }

    // 4. Speaking choreography: gentle conversational emphasis synced with voice
    if (this.activity === 'speaking' || this.mouthOpen > 0.04) {
      const speakSwayZ = Math.sin(now / 580) * 2.2 + Math.sin(now / 1280) * 1.1
      const speakNodY = Math.sin(now / 380) * 1.8 * Math.min(1, this.mouthOpen * 1.5 + 0.35)
      const curZ = this.player.getParameter(StandardParameter.AngleZ)
      const curY = this.player.getParameter(StandardParameter.AngleY)
      this.player.setParameter(StandardParameter.AngleZ, curZ + speakSwayZ * 0.4)
      this.player.setParameter(StandardParameter.AngleY, curY + speakNodY * 0.45)
      return
    }

    if (!this.autonomousIdleEnabled) return

    // 5. Autonomous Idle Director (no user action needed!)
    if (!this.userPointerActive && now >= this.nextSaccadeMs) {
      this.nextSaccadeMs = now + 2100 + Math.random() * 2900
      const roll = Math.random()
      if (roll < 0.56) {
        // Warm eye contact with subtle organic variation
        this.motion.setGazeTarget((Math.random() - 0.5) * 0.16, 0.04 + (Math.random() - 0.5) * 0.1)
      } else if (roll < 0.84) {
        // Brief curious side glance (moderated so head stays aligned)
        const dir = Math.random() < 0.5 ? -1 : 1
        this.motion.setGazeTarget(dir * (0.28 + Math.random() * 0.25), (Math.random() - 0.35) * 0.22)
      } else {
        // Brief dreamy upward glance
        this.motion.setGazeTarget((Math.random() - 0.5) * 0.32, 0.32 + Math.random() * 0.18)
      }
    }

    // Spontaneous gentle idle micro-gestures every ~11-18s
    const idleForMs = now - this.lastInteractionMs
    if (!this.drowsyActive && idleForMs > 90_000) {
      this.drowsyActive = true
      this.preDrowsyEmotion = this.currentEmotion
      this.currentEmotion = 'sleepy'
      this.motion.playExpression('sleepy')
      this.motion.playMotion('Sleepy', 0)
      this.onEmotionChange?.('sleepy')
    } else if (now >= this.nextIdleGestureMs && !this.motion.activeMotion()) {
      this.nextIdleGestureMs = now + 11_000 + Math.random() * 7500
      if (this.drowsyActive) {
        this.motion.playMotion('Sleepy', 0)
      } else {
        const gesture = pickRandom(IDLE_MICRO_MOTIONS)
        this.motion.playMotion(gesture, 0)
      }
    }
  }

  private startUnifiedMotionLoop(): void {
    cancelAnimationFrame(this.rafId)
    const manualRender = this.hasManualRenderFrame()

    const tick = (now: number) => {
      if (this.performanceMode === 'suspended' || this.contextLost) {
        this.rafId = 0
        return
      }

      const fps = Math.max(1, this.targetFps)
      const minInterval = fps >= 60 ? 15.2 : 1000 / fps - 1.5
      if (this.lastFrameMs > 0 && now - this.lastFrameMs < minInterval) {
        this.rafId = requestAnimationFrame(tick)
        return
      }
      this.lastFrameMs = now

      if (this.motion && this.player) {
        this.motion.update(now)
        this.tickAutonomousDirector(now)
        this.applyAnatomicalGuard()
        // Host-owned lip-sync overrides MouthOpen while actively speaking,
        // allowing expressive mouth shapes (smile, laugh, surprised) to stay visible at rest.
        if (this.mouthOpen > 0.01) {
          this.player.setParameter(StandardParameter.MouthOpen, this.mouthOpen)
        }
        if (manualRender) {
          this.renderSingleWebGlFrame()
        }
      }
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private startFallbackLoop(): void {
    cancelAnimationFrame(this.rafId)
    const draw = (now: number) => {
      if (this.performanceMode === 'suspended') {
        this.rafId = 0
        return
      }
      const fps = Math.max(1, this.targetFps)
      const minInterval = fps >= 60 ? 15.2 : 1000 / fps - 1.5
      if (this.lastFrameMs > 0 && now - this.lastFrameMs < minInterval) {
        this.rafId = requestAnimationFrame(draw)
        return
      }
      this.lastFrameMs = now

      if (!this.canvas) return
      const ctx = this.canvas.getContext('2d')
      if (!ctx) return
      const w = this.canvas.width
      const h = this.canvas.height
      ctx.clearRect(0, 0, w, h)

      const breath = Math.sin(now / 900) * 4
      const cx = w / 2
      const cy = h * 0.48 + breath
      const r = Math.min(w, h) * 0.24

      ctx.save()
      ctx.fillStyle = '#fff2eb'
      ctx.strokeStyle = '#f08aa8'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#5d4163'
      ctx.beginPath()
      ctx.arc(cx - r * 0.34, cy - r * 0.08, r * 0.1, 0, Math.PI * 2)
      ctx.arc(cx + r * 0.34, cy - r * 0.08, r * 0.1, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#d95c7a'
      ctx.beginPath()
      ctx.ellipse(cx, cy + r * 0.32, r * 0.16, r * (0.04 + this.mouthOpen * 0.14), 0, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#6b4e71'
      ctx.font = '600 14px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(`${this.model?.name ?? 'Luna'} • ${this.currentEmotion}`, cx, h - 24)
      ctx.restore()

      this.rafId = requestAnimationFrame(draw)
    }
    this.rafId = requestAnimationFrame(draw)
  }
}
