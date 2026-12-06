import { IkiMotion, IkiPlayer } from '@ikijs/engine'
import { StandardParameter, loadIkiModel, type IkiModel } from '@ikijs/format'
import type { EmotionId } from '../ai/responseNormalizer'
import type { StagePerformanceMode } from '../utils/gpuGovernor'
import type {
  CharacterActivityState,
  CharacterPerformanceOptions,
  TouchZone,
} from '../character/types'
import {
  computeCappedCanvasSize,
  createIkiCanvasProxy,
  precreateLightweightWebGl2,
  type BackingPixelSize,
} from '../character/webglConfig'

// `@ikijs/engine`'s `renderFrame()` reads `window.devicePixelRatio || 1`.
// Define a minimal shim inside the worker so `dpr === 1` and our proxy returns exact capped pixels.
if (typeof (globalThis as { window?: unknown }).window === 'undefined') {
  ;(globalThis as { window?: { devicePixelRatio: number } }).window = { devicePixelRatio: 1 }
}

export type CharacterWorkerInbound =
  | {
      type: 'init'
      canvas: OffscreenCanvas
      width: number
      height: number
      dpr: number
      isMobile: boolean
    }
  | { type: 'load_model'; requestId: string; modelJson: string }
  | { type: 'resize'; width: number; height: number; dpr: number; isMobile: boolean }
  | { type: 'performance_mode'; mode: StagePerformanceMode; opts?: CharacterPerformanceOptions }
  | { type: 'play_expression'; emotion: EmotionId }
  | { type: 'activity_state'; state: CharacterActivityState }
  | { type: 'typing_cue'; progressX: number }
  | { type: 'interact_at'; zone: TouchZone; emotion: EmotionId }
  | { type: 'mouth_open'; value: number }
  | { type: 'gaze_target'; x: number; y: number }
  | { type: 'clear_gaze' }
  | { type: 'capture_frame'; requestId: string; emotion: EmotionId }
  | { type: 'destroy' }

export type CharacterWorkerOutbound =
  | { type: 'loaded'; requestId: string; failedTextures: number[]; ok: boolean }
  | { type: 'context_lost'; lost: boolean }
  | { type: 'emotion_change'; emotion: EmotionId }
  | { type: 'captured_frame'; requestId: string; bitmap: ImageBitmap | null }
  | { type: 'error'; requestId?: string; message: string }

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

function post(msg: CharacterWorkerOutbound, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    ;(self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
      msg,
      transfer,
    )
  } else {
    self.postMessage(msg)
  }
}

let offscreen: OffscreenCanvas | null = null
let player: IkiPlayer | null = null
let motion: IkiMotion | null = null
let model: IkiModel | null = null
let lastModelJson: string | null = null
let pixelSize: BackingPixelSize = { width: 400, height: 400 }

let rafId = 0
let mouthOpen = 0
let currentEmotion: EmotionId = 'neutral'
let performanceMode: StagePerformanceMode = 'full'
let targetFps = 60
let autonomousIdleEnabled = true
let lastFrameMs = 0
let pendingResize: BackingPixelSize | null = null
let pendingResumeEmotion: EmotionId | null = null
let contextLost = false

let activity: CharacterActivityState = 'idle'
let userPointerActive = false
let lastInteractionMs = performance.now()
let nextSaccadeMs = performance.now() + 2400
let nextIdleGestureMs = performance.now() + 10_500
let nextListenNodMs = performance.now() + 3200
let nextThinkingMotionMs = performance.now() + 3600
let lastTypingCueMs = 0
let typingGazeX = 0
let drowsyActive = false
let preDrowsyEmotion: EmotionId = 'smile'

function stopLoop(): void {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  player?.stop()
}

function applyAnatomicalGuard(): void {
  if (!player) return
  const angleX = clamp(player.getParameter(StandardParameter.AngleX), -22, 22)
  const angleY = clamp(player.getParameter(StandardParameter.AngleY), -18, 18)
  const angleZ = clamp(player.getParameter(StandardParameter.AngleZ), -15, 15)
  player.setParameter(StandardParameter.AngleX, angleX)
  player.setParameter(StandardParameter.AngleY, angleY)
  player.setParameter(StandardParameter.AngleZ, angleZ)

  const curBodyZ = player.getParameter(StandardParameter.BodyAngleZ)
  const coupledBodyZ = clamp(curBodyZ + angleZ * 0.14, -5, 5)
  player.setParameter(StandardParameter.BodyAngleZ, coupledBodyZ)
}

function renderSingleFrame(): void {
  if (!player || contextLost) return
  const internal = player as unknown as IkiPlayerInternal
  if (internal.gl?.isContextLost?.()) return
  internal.renderFrame?.()
}

function wakeUpIfDrowsy(now: number): void {
  lastInteractionMs = now
  if (!drowsyActive) return
  drowsyActive = false
  currentEmotion = preDrowsyEmotion
  post({ type: 'emotion_change', emotion: preDrowsyEmotion })
  if (motion && performanceMode !== 'suspended') {
    motion.playExpression(preDrowsyEmotion)
    motion.playMotion('Nod', 0)
  }
}

function tickAutonomousDirector(now: number): void {
  if (!motion || !player) return

  if (activity === 'typing' && !userPointerActive) {
    if (now - lastTypingCueMs > 2400) {
      motion.setGazeTarget(0, 0.08)
    }
    return
  }

  if (activity === 'recording') {
    if (now >= nextListenNodMs) {
      nextListenNodMs = now + 3200 + Math.random() * 1400
      if (!motion.activeMotion()) {
        motion.playMotion('Nod', 0)
      }
    }
    return
  }

  if (activity === 'thinking') {
    if (now >= nextThinkingMotionMs) {
      nextThinkingMotionMs = now + 4400 + Math.random() * 1600
      if (!motion.activeMotion()) {
        motion.playMotion('Thinking', 0)
      }
    }
    return
  }

  if (activity === 'speaking' || mouthOpen > 0.04) {
    const speakSwayZ = Math.sin(now / 580) * 2.2 + Math.sin(now / 1280) * 1.1
    const speakNodY = Math.sin(now / 380) * 1.8 * Math.min(1, mouthOpen * 1.5 + 0.35)
    const curZ = player.getParameter(StandardParameter.AngleZ)
    const curY = player.getParameter(StandardParameter.AngleY)
    player.setParameter(StandardParameter.AngleZ, curZ + speakSwayZ * 0.4)
    player.setParameter(StandardParameter.AngleY, curY + speakNodY * 0.45)
    return
  }

  if (!autonomousIdleEnabled) return

  if (!userPointerActive && now >= nextSaccadeMs) {
    nextSaccadeMs = now + 2100 + Math.random() * 2900
    const roll = Math.random()
    if (roll < 0.56) {
      motion.setGazeTarget((Math.random() - 0.5) * 0.16, 0.04 + (Math.random() - 0.5) * 0.1)
    } else if (roll < 0.84) {
      const dir = Math.random() < 0.5 ? -1 : 1
      motion.setGazeTarget(dir * (0.28 + Math.random() * 0.25), (Math.random() - 0.35) * 0.22)
    } else {
      motion.setGazeTarget((Math.random() - 0.5) * 0.32, 0.32 + Math.random() * 0.18)
    }
  }

  const idleForMs = now - lastInteractionMs
  if (!drowsyActive && idleForMs > 90_000) {
    drowsyActive = true
    preDrowsyEmotion = currentEmotion
    currentEmotion = 'sleepy'
    motion.playExpression('sleepy')
    motion.playMotion('Sleepy', 0)
    post({ type: 'emotion_change', emotion: 'sleepy' })
  } else if (now >= nextIdleGestureMs && !motion.activeMotion()) {
    nextIdleGestureMs = now + 11_000 + Math.random() * 7500
    if (drowsyActive) {
      motion.playMotion('Sleepy', 0)
    } else {
      motion.playMotion(pickRandom(IDLE_MICRO_MOTIONS), 0)
    }
  }
}

function startActiveLoop(): void {
  stopLoop()
  if (performanceMode === 'suspended' || contextLost || !player || !motion) return

  const tick = (now: number) => {
    if (performanceMode === 'suspended' || contextLost) {
      rafId = 0
      return
    }
    const fps = Math.max(1, targetFps)
    const minInterval = fps >= 60 ? 15.2 : 1000 / fps - 1.5
    if (lastFrameMs > 0 && now - lastFrameMs < minInterval) {
      rafId = requestAnimationFrame(tick)
      return
    }
    lastFrameMs = now

    if (motion && player) {
      motion.update(now)
      tickAutonomousDirector(now)
      applyAnatomicalGuard()
      if (mouthOpen > 0.01) {
        player.setParameter(StandardParameter.MouthOpen, mouthOpen)
      }
      renderSingleFrame()
    }
    rafId = requestAnimationFrame(tick)
  }

  rafId = requestAnimationFrame(tick)
}

function createPlayerOnOffscreen(canvas: OffscreenCanvas): IkiPlayer {
  precreateLightweightWebGl2(canvas)
  const proxy = createIkiCanvasProxy(canvas, () => pixelSize, () => 1)
  return new IkiPlayer(proxy)
}

async function handleLoadModel(requestId: string, modelJson: string): Promise<void> {
  lastModelJson = modelJson
  if (!offscreen || !player) {
    post({ type: 'loaded', requestId, failedTextures: [], ok: false })
    return
  }
  const parsed = loadIkiModel(modelJson)
  model = parsed
  const result = await player.load(parsed)
  if (
    parsed.textures &&
    parsed.textures.length > 0 &&
    result.failedTextures.length >= parsed.textures.length
  ) {
    post({ type: 'loaded', requestId, failedTextures: result.failedTextures, ok: false })
    return
  }

  motion = new IkiMotion(
    parsed,
    (id) => player?.getParameter(id) ?? 0,
    (id, value) => player?.setParameter(id, value),
  )

  const now = performance.now()
  lastInteractionMs = now
  nextSaccadeMs = now + 2200
  nextIdleGestureMs = now + 9000
  drowsyActive = false

  motion.playExpression(currentEmotion)
  if (performanceMode === 'suspended') {
    motion.update(now)
    applyAnatomicalGuard()
    renderSingleFrame()
  } else {
    motion.playMotion('Nod', 0)
    startActiveLoop()
  }
  post({ type: 'loaded', requestId, failedTextures: result.failedTextures, ok: true })
}

function playExpression(emotion: EmotionId): void {
  if (emotion === currentEmotion && pendingResumeEmotion === null) return
  currentEmotion = emotion
  drowsyActive = false
  lastInteractionMs = performance.now()

  if (performanceMode === 'suspended') {
    pendingResumeEmotion = emotion
    return
  }

  if (motion) {
    const ok = motion.playExpression(emotion)
    if (!ok) motion.playExpression('neutral')
    const motionGroup = EMOTION_MOTION_MAP[emotion]
    if (motionGroup) motion.playMotion(motionGroup, 0)
  }
}

async function captureFrame(requestId: string, emotion: EmotionId): Promise<void> {
  if (!offscreen || !player || !model || contextLost) {
    post({ type: 'captured_frame', requestId, bitmap: null })
    return
  }
  if (offscreen.width <= 0 || offscreen.height <= 0) {
    post({ type: 'captured_frame', requestId, bitmap: null })
    return
  }
  const internal = player as unknown as IkiPlayerInternal
  if (internal.gl?.isContextLost?.()) {
    post({ type: 'captured_frame', requestId, bitmap: null })
    return
  }

  const saved = new Map<string, number>()
  for (const p of model.parameters) {
    saved.set(p.id, player.getParameter(p.id))
  }

  let bitmap: ImageBitmap | null = null
  try {
    for (const p of model.parameters) {
      player.setParameter(p.id, p.default)
    }

    const expr =
      model.expressions?.find((e) => e.id === emotion) ??
      model.expressions?.find((e) => e.id === 'neutral')
    if (expr) {
      for (const item of expr.parameters) {
        const cur = player.getParameter(item.parameter)
        if (item.blend === 'add') {
          player.setParameter(item.parameter, cur + item.value)
        } else if (item.blend === 'multiply') {
          player.setParameter(item.parameter, cur * item.value)
        } else {
          player.setParameter(item.parameter, item.value)
        }
      }
    }

    const tiltSign = Math.random() < 0.5 ? -1 : 1
    const curAngleX = player.getParameter(StandardParameter.AngleX)
    const curAngleY = player.getParameter(StandardParameter.AngleY)
    const curAngleZ = player.getParameter(StandardParameter.AngleZ)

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

    player.setParameter(StandardParameter.AngleX, selfieAngleX)
    player.setParameter(StandardParameter.AngleY, selfieAngleY)
    player.setParameter(StandardParameter.AngleZ, selfieAngleZ)
    player.setParameter(StandardParameter.Breath, 0.45)

    if (emotion !== 'thinking' && emotion !== 'puffed') {
      player.setParameter(StandardParameter.EyeballX, clamp(-selfieAngleX * 0.02, -0.25, 0.25))
      player.setParameter(StandardParameter.EyeballY, 0.08)
    }

    applyAnatomicalGuard()
    renderSingleFrame()
    bitmap = await createImageBitmap(offscreen)
  } catch {
    bitmap = null
  } finally {
    for (const [id, val] of saved) {
      player.setParameter(id, val)
    }
    renderSingleFrame()
  }

  if (bitmap) {
    post({ type: 'captured_frame', requestId, bitmap }, [bitmap])
  } else {
    post({ type: 'captured_frame', requestId, bitmap: null })
  }
}

self.onmessage = (event: MessageEvent<CharacterWorkerInbound>) => {
  const msg = event.data
  switch (msg.type) {
    case 'init': {
      offscreen = msg.canvas
      pixelSize = computeCappedCanvasSize(msg.width, msg.height, msg.dpr, msg.isMobile)
      offscreen.width = pixelSize.width
      offscreen.height = pixelSize.height
      contextLost = false

      offscreen.addEventListener('webglcontextlost', (e) => {
        e.preventDefault()
        contextLost = true
        stopLoop()
        post({ type: 'context_lost', lost: true })
      })
      offscreen.addEventListener('webglcontextrestored', () => {
        if (!offscreen) return
        contextLost = false
        if (player) {
          try {
            player.destroy()
          } catch {
            // Ignore cleanup errors
          }
          player = null
        }
        motion = null
        try {
          player = createPlayerOnOffscreen(offscreen)
        } catch {
          player = null
        }
        post({ type: 'context_lost', lost: false })
        if (lastModelJson) {
          void handleLoadModel('restore', lastModelJson)
        }
      })

      try {
        player = createPlayerOnOffscreen(offscreen)
      } catch (err) {
        player = null
        post({
          type: 'error',
          message: err instanceof Error ? err.message : 'Offscreen WebGL2 init failed',
        })
      }
      break
    }
    case 'load_model': {
      void handleLoadModel(msg.requestId, msg.modelJson).catch((err) => {
        post({
          type: 'error',
          requestId: msg.requestId,
          message: err instanceof Error ? err.message : String(err),
        })
      })
      break
    }
    case 'resize': {
      const nextSize = computeCappedCanvasSize(msg.width, msg.height, msg.dpr, msg.isMobile)
      if (performanceMode === 'suspended') {
        pendingResize = nextSize
      } else {
        pixelSize = nextSize
        if (offscreen) {
          offscreen.width = nextSize.width
          offscreen.height = nextSize.height
        }
      }
      break
    }
    case 'performance_mode': {
      const prevMode = performanceMode
      performanceMode = msg.mode
      if (msg.opts?.targetFps !== undefined) {
        targetFps = Math.max(0, msg.opts.targetFps)
      } else {
        targetFps = msg.mode === 'suspended' ? 0 : msg.mode === 'eco' ? 24 : 60
      }
      if (msg.opts?.autonomousIdle !== undefined) {
        autonomousIdleEnabled = msg.opts.autonomousIdle
      } else {
        autonomousIdleEnabled = msg.mode === 'full'
      }

      if (msg.mode === 'suspended') {
        stopLoop()
        return
      }
      if (prevMode === 'suspended' && !contextLost) {
        if (pendingResize) {
          pixelSize = pendingResize
          pendingResize = null
          if (offscreen) {
            offscreen.width = pixelSize.width
            offscreen.height = pixelSize.height
          }
        }
        lastFrameMs = 0
        const pending = pendingResumeEmotion
        pendingResumeEmotion = null
        if (model) startActiveLoop()
        if (pending) playExpression(pending)
      }
      break
    }
    case 'play_expression': {
      playExpression(msg.emotion)
      break
    }
    case 'activity_state': {
      if (activity === msg.state) return
      const prev = activity
      activity = msg.state
      const now = performance.now()
      if (msg.state !== 'idle') wakeUpIfDrowsy(now)
      if (!motion || performanceMode === 'suspended') return

      if (msg.state === 'typing') {
        lastTypingCueMs = now
        motion.setGazeTarget(typingGazeX, -0.45)
      } else if (msg.state === 'recording') {
        motion.setGazeTarget(0, 0.08)
        currentEmotion = 'smile'
        motion.playExpression('smile')
        motion.playMotion('Nod', 0)
        post({ type: 'emotion_change', emotion: 'smile' })
        nextListenNodMs = now + 3400
      } else if (msg.state === 'thinking') {
        currentEmotion = 'thinking'
        motion.playExpression('thinking')
        motion.playMotion('Thinking', 0)
        post({ type: 'emotion_change', emotion: 'thinking' })
        motion.setGazeTarget(0.45, 0.36)
        nextThinkingMotionMs = now + 4400
      } else if (msg.state === 'speaking') {
        motion.setGazeTarget(0, 0.06)
      } else if (msg.state === 'idle') {
        if (prev === 'typing' || prev === 'recording' || prev === 'thinking') {
          motion.playExpression(currentEmotion)
        }
        if (!userPointerActive) motion.setGazeTarget(0, 0.05)
        nextSaccadeMs = now + 2600
        nextIdleGestureMs = now + 11_000
      }
      break
    }
    case 'typing_cue': {
      if (performanceMode === 'suspended') return
      const now = performance.now()
      lastInteractionMs = now
      lastTypingCueMs = now
      typingGazeX = clamp(msg.progressX, -0.32, 0.32)
      wakeUpIfDrowsy(now)
      if (motion && !userPointerActive && activity === 'typing') {
        motion.setGazeTarget(typingGazeX, -0.45)
      }
      break
    }
    case 'interact_at': {
      lastInteractionMs = performance.now()
      drowsyActive = false
      playExpression(msg.emotion)
      break
    }
    case 'mouth_open': {
      mouthOpen = clamp(msg.value, 0, 1)
      if (player && performanceMode !== 'suspended' && mouthOpen > 0.01) {
        player.setParameter(StandardParameter.MouthOpen, mouthOpen)
      }
      break
    }
    case 'gaze_target': {
      if (performanceMode === 'suspended') return
      const now = performance.now()
      userPointerActive = true
      lastInteractionMs = now
      wakeUpIfDrowsy(now)
      motion?.setGazeTarget(clamp(msg.x, -1, 1), clamp(msg.y, -1, 1))
      break
    }
    case 'clear_gaze': {
      userPointerActive = false
      if (performanceMode === 'suspended') return
      if (activity === 'typing') {
        motion?.setGazeTarget(typingGazeX, -0.45)
      } else {
        motion?.clearGazeTarget()
      }
      break
    }
    case 'capture_frame': {
      void captureFrame(msg.requestId, msg.emotion)
      break
    }
    case 'destroy': {
      stopLoop()
      motion = null
      model = null
      pendingResize = null
      pendingResumeEmotion = null
      if (player) {
        try {
          player.destroy()
        } catch {
          // Ignore cleanup errors
        }
        player = null
      }
      offscreen = null
      break
    }
  }
}
