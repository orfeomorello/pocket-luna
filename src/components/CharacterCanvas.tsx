import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { IntentMetadata } from '../ai/intents'
import type { EmotionId } from '../ai/responseNormalizer'
import type {
  AmbientSoundId,
  CharacterAdapter,
  StageSceneId,
  StageTimeOfDay,
  StageWeatherId,
  TouchZone,
} from '../character/types'
import { resolveBuiltinPortraitUrl } from '../character/roster'
import { getBondTier } from '../utils/bond'
import type { GpuLoadReason, StagePerformanceMode } from '../utils/gpuGovernor'
import { t, type Language } from '../utils/i18n'
import { isOpusSupported } from '../audio/musicTracks'
import { useMusicPlaying } from '../audio/useMusicPlayer'
import { MusicMiniPlayer } from './MusicMiniPlayer'
import { MusicPanel } from './MusicPanel'

/** Isolated stage audio button showing a crossed-out speaker icon by default when music is off. */
const StageMusicButton = memo(function StageMusicButton({
  language,
  open,
  onClick,
}: {
  language: Language
  open: boolean
  onClick: () => void
}) {
  const playing = useMusicPlaying()
  const label = playing ? t(language, 'music.btn') : t(language, 'music.btnMuted')

  return (
    <button
      type="button"
      class={`scene-picker-btn${open ? ' open' : ''}${playing ? ' music-active' : ' music-muted'}`}
      onClick={onClick}
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={label}
      title={label}
    >
      {playing ? (
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      ) : (
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </svg>
      )}
    </button>
  )
})

export type ResolvedTimeOfDay = 'morning' | 'sunset' | 'night'

export function resolveTimeOfDay(mode: StageTimeOfDay, now = new Date()): ResolvedTimeOfDay {
  if (mode !== 'auto') return mode
  const h = now.getHours()
  if (h >= 6 && h < 13) return 'morning'
  if (h >= 13 && h < 19) return 'sunset'
  return 'night'
}

function classifyTouchZone(u: number, v: number): TouchZone {
  if (v < 0.36 && u > 0.22 && u < 0.78) return 'head'
  if (v >= 0.36 && v < 0.54 && u > 0.24 && u < 0.76) return 'cheek'
  return 'body'
}

function emotionToAura(emotion: EmotionId): string {
  switch (emotion) {
    case 'smitten':
    case 'shy':
    case 'embarrassed':
      return 'rose'
    case 'smile':
    case 'laugh':
    case 'wink':
    case 'smug':
      return 'warm'
    case 'sad':
    case 'wronged':
    case 'speechless':
      return 'cool'
    case 'angry':
    case 'puffed':
      return 'coral'
    case 'thinking':
    case 'sleepy':
      return 'lavender'
    default:
      return 'neutral'
  }
}

function resolveStaticPortraitUrl(characterId: string | undefined, modelJson: string): string | null {
  const builtinUrl = resolveBuiltinPortraitUrl(characterId)
  if (builtinUrl) return builtinUrl
  if (!modelJson) return null
  try {
    const parsed = JSON.parse(modelJson) as { textures?: Array<{ source?: string }> }
    if (parsed.textures && parsed.textures.length === 1 && parsed.textures[0]?.source) {
      return parsed.textures[0].source
    }
  } catch {
    // Ignore malformed custom JSON; canvas will still mount when allowed
  }
  return null
}

const SCENE_OPTIONS = [
  { id: 'cafe' as StageSceneId, icon: '☕', i18nKey: 'stage.scene.cafe' },
  { id: 'room' as StageSceneId, icon: '🪟', i18nKey: 'stage.scene.room' },
  { id: 'sakura' as StageSceneId, icon: '🌸', i18nKey: 'stage.scene.sakura' },
  { id: 'beach' as StageSceneId, icon: '🌊', i18nKey: 'stage.scene.beach' },
  { id: 'library' as StageSceneId, icon: '📚', i18nKey: 'stage.scene.library' },
  { id: 'rooftop' as StageSceneId, icon: '🌃', i18nKey: 'stage.scene.rooftop' },
  { id: 'pizzeria' as StageSceneId, icon: '🍕', i18nKey: 'stage.scene.pizzeria' },
  { id: 'neutral' as StageSceneId, icon: '✨', i18nKey: 'stage.scene.neutral' },
] as const

type SceneCategoryId = 'indoor' | 'outdoor' | 'atmosphere'

const SCENE_CATEGORIES: Array<{
  id: SceneCategoryId
  icon: string
  i18nKey: 'stage.category.indoor' | 'stage.category.outdoor' | 'stage.category.atmosphere'
  sceneIds: StageSceneId[]
}> = [
  { id: 'indoor', icon: '🏠', i18nKey: 'stage.category.indoor', sceneIds: ['cafe', 'room', 'library', 'pizzeria'] },
  { id: 'outdoor', icon: '🌳', i18nKey: 'stage.category.outdoor', sceneIds: ['sakura', 'beach', 'rooftop'] },
  { id: 'atmosphere', icon: '🌙', i18nKey: 'stage.category.atmosphere', sceneIds: ['neutral'] },
]

const TIME_OPTIONS = [
  { id: 'auto' as StageTimeOfDay, icon: '🕒', i18nKey: 'stage.time.auto' },
  { id: 'morning' as StageTimeOfDay, icon: '☀️', i18nKey: 'stage.time.morning' },
  { id: 'sunset' as StageTimeOfDay, icon: '🌇', i18nKey: 'stage.time.sunset' },
  { id: 'night' as StageTimeOfDay, icon: '🌙', i18nKey: 'stage.time.night' },
] as const

const WEATHER_OPTIONS = [
  { id: 'clear' as StageWeatherId, icon: '🌤️', i18nKey: 'stage.weather.clear' },
  { id: 'rain' as StageWeatherId, icon: '🌧️', i18nKey: 'stage.weather.rain' },
  { id: 'snow' as StageWeatherId, icon: '❄️', i18nKey: 'stage.weather.snow' },
] as const

const SOUND_OPTIONS = [
  { id: 'off' as AmbientSoundId, icon: '🔇', i18nKey: 'stage.sound.off' },
  { id: 'rain' as AmbientSoundId, icon: '🌧️', i18nKey: 'stage.sound.rain' },
  { id: 'cafe' as AmbientSoundId, icon: '☕', i18nKey: 'stage.sound.cafe' },
  { id: 'ocean' as AmbientSoundId, icon: '🌊', i18nKey: 'stage.sound.ocean' },
] as const

const RAIN_DROPS = [
  { left: '6%', delay: '-0.1s', dur: '0.85s' },
  { left: '14%', delay: '-0.55s', dur: '0.78s' },
  { left: '22%', delay: '-0.25s', dur: '0.92s' },
  { left: '31%', delay: '-0.7s', dur: '0.8s' },
  { left: '40%', delay: '-0.35s', dur: '0.88s' },
  { left: '49%', delay: '-0.15s', dur: '0.75s' },
  { left: '58%', delay: '-0.6s', dur: '0.9s' },
  { left: '67%', delay: '-0.4s', dur: '0.82s' },
  { left: '76%', delay: '-0.05s', dur: '0.86s' },
  { left: '84%', delay: '-0.5s', dur: '0.79s' },
  { left: '92%', delay: '-0.3s', dur: '0.91s' },
]

const SNOW_FLAKES = [
  { left: '8%', delay: '-1.2s', dur: '7.5s', size: 5 },
  { left: '19%', delay: '-4.5s', dur: '9.2s', size: 7 },
  { left: '30%', delay: '-2.1s', dur: '8.4s', size: 4 },
  { left: '43%', delay: '-5.8s', dur: '10.1s', size: 6 },
  { left: '55%', delay: '-0.7s', dur: '8.0s', size: 5 },
  { left: '67%', delay: '-3.6s', dur: '9.6s', size: 7 },
  { left: '79%', delay: '-6.2s', dur: '7.9s', size: 4 },
  { left: '90%', delay: '-2.8s', dur: '8.8s', size: 6 },
]

function formatTimerClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const PARTICLES = [
  { left: '12%', delay: '0s', dur: '11s', size: 6 },
  { left: '24%', delay: '-3.5s', dur: '14s', size: 8 },
  { left: '37%', delay: '-7s', dur: '12s', size: 5 },
  { left: '51%', delay: '-2s', dur: '15s', size: 7 },
  { left: '66%', delay: '-5.5s', dur: '10.5s', size: 6 },
  { left: '78%', delay: '-8.5s', dur: '13s', size: 9 },
  { left: '89%', delay: '-1.5s', dur: '12.5s', size: 5 },
  { left: '19%', delay: '-6s', dur: '16s', size: 7 },
]

interface FloatingReaction {
  id: number
  text: string
  x: number
  y: number
}

interface CharacterCanvasProps {
  adapter: CharacterAdapter | null
  characterId?: string
  modelJson: string
  emotion: EmotionId
  scene: StageSceneId
  timeOfDay: StageTimeOfDay
  weather?: StageWeatherId
  ambientSound?: AmbientSoundId
  bondPoints?: number
  focusTimer?: { remainingSec: number; label: string } | null
  language: Language
  performanceMode?: StagePerformanceMode
  deferWebGlMount?: boolean
  softenVisualEffects?: boolean
  particlesEnabled?: boolean
  autonomousIdleEnabled?: boolean
  targetFps?: number
  loadReason?: GpuLoadReason
  selfieFlashSeq?: number
  intentCatalog?: Array<{ id: string; meta: IntentMetadata }>
  onSelectIntentExample?: (example: string) => void
  onWebGlContextLostChange?: (lost: boolean) => void
  onSelectScene: (scene: StageSceneId) => void
  onSelectTimeOfDay: (time: StageTimeOfDay) => void
  onSelectWeather?: (weather: StageWeatherId) => void
  onSelectAmbientSound?: (sound: AmbientSoundId) => void
  onStopFocusTimer?: () => void
  onInteractEmotion: (emotion: EmotionId) => void
  onPoke: () => void
}

export const CharacterCanvas = memo(function CharacterCanvas({
  adapter,
  characterId,
  modelJson,
  emotion,
  scene,
  timeOfDay,
  weather = 'clear',
  ambientSound = 'off',
  bondPoints = 0,
  focusTimer = null,
  language,
  performanceMode = 'full',
  deferWebGlMount = false,
  softenVisualEffects = false,
  particlesEnabled = true,
  autonomousIdleEnabled = true,
  targetFps = 60,
  loadReason = 'idle',
  selfieFlashSeq = 0,
  intentCatalog = [],
  onSelectIntentExample,
  onWebGlContextLostChange,
  onSelectScene,
  onSelectTimeOfDay,
  onSelectWeather,
  onSelectAmbientSound,
  onStopFocusTimer,
  onInteractEmotion,
  onPoke,
}: CharacterCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeSceneCategory, setActiveSceneCategory] = useState<SceneCategoryId | null>(null)
  const [intentsOpen, setIntentsOpen] = useState(false)
  const [musicOpen, setMusicOpen] = useState(false)
  const activeCategory = useMemo(
    () => SCENE_CATEGORIES.find((category) => category.id === activeSceneCategory) ?? null,
    [activeSceneCategory],
  )
  const musicSupported = useMemo(() => isOpusSupported(), [])
  const [effectiveTime, setEffectiveTime] = useState<ResolvedTimeOfDay>(() =>
    resolveTimeOfDay(timeOfDay),
  )
  const [reactions, setReactions] = useState<FloatingReaction[]>([])
  const reactionIdRef = useRef(0)

  // Staged WebGL2 boot & context-loss resilience
  const [webglMountAllowed, setWebglMountAllowed] = useState(() => !deferWebGlMount)
  const [webglReady, setWebglReady] = useState(false)
  const [contextLost, setContextLost] = useState(false)
  const [resizedWhileSuspended, setResizedWhileSuspended] = useState(false)
  const [shutterFlashing, setShutterFlashing] = useState(false)
  const performanceModeRef = useRef<StagePerformanceMode>(performanceMode)
  const lastSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 })
  const onContextLostRef = useRef(onWebGlContextLostChange)
  onContextLostRef.current = onWebGlContextLostChange
  const onInteractEmotionRef = useRef(onInteractEmotion)
  onInteractEmotionRef.current = onInteractEmotion

  performanceModeRef.current = performanceMode

  // Pointer drag/headpat tracking
  const pointerDownRef = useRef<{
    x: number
    y: number
    moved: number
    headpatFired: boolean
  } | null>(null)

  const portraitUrl = useMemo(
    () => resolveStaticPortraitUrl(characterId, modelJson),
    [characterId, modelJson],
  )

  // Unlock WebGL2 mount once initial boot deferral clears (sticky until character/adapter changes)
  useEffect(() => {
    if (!deferWebGlMount) {
      setWebglMountAllowed(true)
    }
  }, [deferWebGlMount])

  // Close stage popovers cleanly on Escape
  useEffect(() => {
    if (!menuOpen && !intentsOpen && !musicOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        setIntentsOpen(false)
        setMusicOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [intentsOpen, menuOpen, musicOpen])

  // Clear resize-while-suspended portrait cover when resuming live WebGL2 rendering
  useEffect(() => {
    if (performanceMode !== 'suspended') {
      setResizedWhileSuspended(false)
    }
  }, [performanceMode])

  // Brief soft camera shutter flash when the companion snaps a selfie
  useEffect(() => {
    if (!selfieFlashSeq) return
    setShutterFlashing(true)
    const timer = window.setTimeout(() => setShutterFlashing(false), 320)
    return () => clearTimeout(timer)
  }, [selfieFlashSeq])

  // Keep adapter synchronized with GPU load governor decisions
  useEffect(() => {
    adapter?.setPerformanceMode?.(performanceMode, {
      targetFps,
      autonomousIdle: autonomousIdleEnabled,
    })
  }, [adapter, autonomousIdleEnabled, performanceMode, targetFps])

  // Live clock updates for 'auto' time-of-day lighting
  useEffect(() => {
    setEffectiveTime(resolveTimeOfDay(timeOfDay))
    if (timeOfDay !== 'auto') return
    const timer = window.setInterval(() => {
      setEffectiveTime(resolveTimeOfDay('auto'))
    }, 60_000)
    return () => clearInterval(timer)
  }, [timeOfDay])

  // Mount and load character model into WebGL2 canvas ONLY when WebGPU boot is not blocking it
  useEffect(() => {
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!adapter || !canvas || !stage || !webglMountAllowed || !modelJson) return

    let cancelled = false
    setWebglReady(false)
    setContextLost(false)

    adapter.setContextLostHandler?.((lost) => {
      if (cancelled) return
      setContextLost(lost)
      onContextLostRef.current?.(lost)
    })

    adapter.setEmotionChangeHandler?.((nextEmotion) => {
      if (cancelled) return
      onInteractEmotionRef.current(nextEmotion)
    })

    const setup = async () => {
      const rect = stage.getBoundingClientRect()
      const w = rect.width || 400
      const h = rect.height || 400
      lastSizeRef.current = { w, h }
      adapter.resize(w, h)
      await adapter.mount(canvas)
      if (!cancelled) {
        adapter.setPerformanceMode?.(performanceModeRef.current)
        await adapter.loadModel(modelJson)
        if (!cancelled) {
          setWebglReady(true)
        }
      }
    }
    void setup()

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width
        const h = entry.contentRect.height
        const prev = lastSizeRef.current
        const bigShift = Math.abs(w - prev.w) > 24 || Math.abs(h - prev.h) > 24
        lastSizeRef.current = { w, h }
        if (performanceModeRef.current === 'suspended' && bigShift) {
          setResizedWhileSuspended(true)
        }
        adapter.resize(w, h)
      }
    })
    observer.observe(stage)

    return () => {
      cancelled = true
      observer.disconnect()
      adapter.setContextLostHandler?.(null)
      adapter.setEmotionChangeHandler?.(null)
      adapter.destroy()
      setWebglReady(false)
    }
  }, [adapter, modelJson, webglMountAllowed])

  useEffect(() => {
    adapter?.playExpression(emotion)
  }, [adapter, emotion])

  const spawnReaction = (text: string, x: number, y: number) => {
    if (softenVisualEffects) return
    const id = ++reactionIdRef.current
    setReactions((prev) => [...prev.slice(-4), { id, text, x, y }])
    window.setTimeout(() => {
      setReactions((prev) => prev.filter((item) => item.id !== id))
    }, 950)
  }

  const updateParallax = (nx: number, ny: number) => {
    const stage = stageRef.current
    if (!stage) return
    if (softenVisualEffects || performanceMode === 'suspended') {
      stage.style.setProperty('--px', '0px')
      stage.style.setProperty('--py', '0px')
      return
    }
    stage.style.setProperty('--px', `${(-nx * 10).toFixed(1)}px`)
    stage.style.setProperty('--py', `${(ny * 7).toFixed(1)}px`)
  }

  const handlePointerDown = (e: PointerEvent) => {
    if (menuOpen || intentsOpen || musicOpen) {
      setMenuOpen(false)
      setIntentsOpen(false)
      setMusicOpen(false)
      return
    }
    if (performanceMode === 'suspended') return
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const u = (e.clientX - rect.left) / Math.max(1, rect.width)
    const v = (e.clientY - rect.top) / Math.max(1, rect.height)
    const nx = u * 2 - 1
    const ny = -(v * 2 - 1)
    pointerDownRef.current = { x: e.clientX, y: e.clientY, moved: 0, headpatFired: false }
    adapter?.setGazeTarget(nx, ny)
    updateParallax(nx, ny)
  }

  const handlePointerMove = (e: PointerEvent) => {
    if (performanceMode === 'suspended') return
    const stage = stageRef.current
    if (!stage || !adapter) return
    const rect = stage.getBoundingClientRect()
    const u = (e.clientX - rect.left) / Math.max(1, rect.width)
    const v = (e.clientY - rect.top) / Math.max(1, rect.height)
    const nx = u * 2 - 1
    const ny = -(v * 2 - 1)
    adapter.setGazeTarget(nx, ny)
    updateParallax(nx, ny)

    const down = pointerDownRef.current
    if (down) {
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down.moved = Math.max(down.moved, dist)
      // Gentle caress / rub across the top of her head triggers a joyful headpat!
      if (!down.headpatFired && dist > 26 && classifyTouchZone(u, v) === 'head') {
        down.headpatFired = true
        if (adapter.interactAt) {
          const res = adapter.interactAt('head')
          onInteractEmotion(res.emotion)
          spawnReaction(res.reaction, e.clientX - rect.left, e.clientY - rect.top)
        } else {
          onPoke()
        }
      }
    }
  }

  const handlePointerUp = (e: PointerEvent) => {
    const down = pointerDownRef.current
    pointerDownRef.current = null
    if (performanceMode === 'suspended') return
    const stage = stageRef.current
    if (!down || !stage || !adapter) return

    if (down.moved < 12 && !down.headpatFired) {
      const rect = stage.getBoundingClientRect()
      const u = (e.clientX - rect.left) / Math.max(1, rect.width)
      const v = (e.clientY - rect.top) / Math.max(1, rect.height)
      const zone = classifyTouchZone(u, v)
      if (adapter.interactAt) {
        const res = adapter.interactAt(zone)
        onInteractEmotion(res.emotion)
        spawnReaction(res.reaction, e.clientX - rect.left, e.clientY - rect.top)
      } else {
        onPoke()
      }
    }

    // On touch devices release gaze smoothly back to autonomous idle
    if (e.pointerType === 'touch') {
      window.setTimeout(() => {
        adapter.clearGazeTarget()
        updateParallax(0, 0)
      }, 900)
    }
  }

  const handlePointerLeave = () => {
    pointerDownRef.current = null
    if (performanceMode !== 'suspended') {
      adapter?.clearGazeTarget()
    }
    updateParallax(0, 0)
  }

  const auraKind = useMemo(() => emotionToAura(emotion), [emotion])
  const bondTier = useMemo(() => getBondTier(bondPoints), [bondPoints])
  const bgUrl = scene === 'neutral' ? null : `/scenes/${scene}.webp`
  const showPortraitFallback = Boolean(
    portraitUrl && (!webglReady || contextLost || resizedWhileSuspended),
  )
  const showParticles = particlesEnabled && performanceMode !== 'suspended'
  const showGpuQuietBadge =
    performanceMode === 'suspended' &&
    (loadReason === 'model_boot_cache' ||
      loadReason === 'model_compiling_onnx' ||
      loadReason === 'llm_generating')

  return (
    <div
      ref={stageRef}
      class={`character-stage scene-${scene} time-${effectiveTime} aura-${auraKind} perf-${performanceMode}${softenVisualEffects ? ' effects-softened' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      role="button"
      tabIndex={0}
      aria-label="Character stage"
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && performanceMode !== 'suspended') {
          e.preventDefault()
          onPoke()
        }
      }}
    >
      {/* Layer 0: Parallax anime visual-novel backdrop + dynamic time-of-day grade */}
      <div
        class="stage-backdrop"
        style={bgUrl ? { backgroundImage: `url(${bgUrl})` } : undefined}
        aria-hidden="true"
      />
      <div class="stage-time-tint" aria-hidden="true" />

      {/* Layer 1: Emotion-reactive rim aura + zero-blur static character grounding shadow */}
      <div class="stage-mood-aura" aria-hidden="true" />
      <div class="stage-character-shadow" aria-hidden="true" />

      {/* Layer 2a: Zero-WebGL crisp static portrait shown during cached WebGPU boot, context loss, or suspended resize */}
      {portraitUrl && (
        <img
          src={portraitUrl}
          alt=""
          aria-hidden="true"
          class={`stage-portrait-fallback${showPortraitFallback ? ' visible' : ''}`}
          draggable={false}
        />
      )}

      {/* Layer 2b: WebGL2 2.5D character (keyed by character so OffscreenCanvas transfers cleanly on switch) */}
      <canvas
        key={`${characterId ?? 'default'}-${modelJson.length}`}
        ref={canvasRef}
        class={`stage-character-canvas${showPortraitFallback ? ' obscured' : ''}`}
      />

      {/* Soft brief shutter flash when taking an in-chat selfie */}
      {shutterFlashing && <div class="stage-camera-flash" aria-hidden="true" />}

      {/* Layer 3: Lightweight atmospheric particles & weather (unmounted when GPU governor softens effects) */}
      {showParticles && weather === 'clear' && (
        <div class="stage-particles" aria-hidden="true">
          {PARTICLES.map((p, i) => (
            <span
              key={i}
              class={`stage-particle${scene === 'sakura' ? ' petal' : ''}`}
              style={{
                left: p.left,
                width: `${p.size}px`,
                height: `${scene === 'sakura' ? Math.round(p.size * 1.45) : p.size}px`,
                animationDelay: p.delay,
                animationDuration: p.dur,
              }}
            />
          ))}
        </div>
      )}

      {showParticles && weather === 'rain' && (
        <div class="stage-weather-layer rain" aria-hidden="true">
          {RAIN_DROPS.map((d, i) => (
            <span
              key={i}
              class="stage-rain-drop"
              style={{
                left: d.left,
                animationDelay: d.delay,
                animationDuration: d.dur,
              }}
            />
          ))}
        </div>
      )}

      {showParticles && weather === 'snow' && (
        <div class="stage-weather-layer snow" aria-hidden="true">
          {SNOW_FLAKES.map((f, i) => (
            <span
              key={i}
              class="stage-snow-flake"
              style={{
                left: f.left,
                width: `${f.size}px`,
                height: `${f.size}px`,
                animationDelay: f.delay,
                animationDuration: f.dur,
              }}
            />
          ))}
        </div>
      )}

      {/* Top-left active focus timer pill (shown only while a focus/Pomodoro timer is running) */}
      {focusTimer && (
        <div
          class="stage-hud-top-left"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <span class="focus-timer-pill" role="timer" aria-live="off">
            <span>⏱️ {formatTimerClock(focusTimer.remainingSec)}</span>
            {focusTimer.label && <span class="focus-timer-label">{focusTimer.label}</span>}
            {onStopFocusTimer && (
              <button
                type="button"
                class="focus-timer-stop"
                onClick={onStopFocusTimer}
                aria-label={t(language, 'stage.timerStop')}
                title={t(language, 'stage.timerStop')}
              >
                ✕
              </button>
            )}
          </span>
        </div>
      )}

      {/* Cute floating reaction sparkles on headpat / cheek poke / tap */}
      {reactions.map((r) => (
        <span
          key={r.id}
          class="stage-reaction-float"
          style={{ left: `${r.x}px`, top: `${r.y}px` }}
          aria-hidden="true"
        >
          {r.text}
        </span>
      ))}

      {/* Top-right HUD: music toggle + auto-generated guide of available Companion Intents */}
      {(intentCatalog.length > 0 || musicSupported) && (
        <div
          class="stage-hud-top-right"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {musicSupported && (
            <StageMusicButton
              language={language}
              open={musicOpen}
              onClick={() => {
                setMenuOpen(false)
                setIntentsOpen(false)
                setMusicOpen((v) => !v)
              }}
            />
          )}

          {musicOpen && (
            <div
              class="scene-popover music-popover"
              role="dialog"
              aria-label={t(language, 'music.title')}
            >
              <MusicPanel language={language} />
            </div>
          )}

          {intentCatalog.length > 0 && (
            <>
              <button
                type="button"
                class={`scene-picker-btn${intentsOpen ? ' open' : ''}`}
                onClick={() => {
                  setMenuOpen(false)
                  setMusicOpen(false)
                  setIntentsOpen((v) => !v)
                }}
                aria-expanded={intentsOpen}
                aria-haspopup="dialog"
                aria-label={t(language, 'stage.intentsBtn')}
                title={t(language, 'stage.intentsBtn')}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
                  <path d="M19 3v3" />
                  <path d="M17.5 4.5h3" />
                  <path d="M5 17v3" />
                  <path d="M3.5 18.5h3" />
                </svg>
              </button>

              {intentsOpen && (
                <div
                  class="scene-popover intents-popover"
                  role="dialog"
                  aria-label={t(language, 'stage.intentsTitle')}
                >
                  <div class="scene-popover-title">{t(language, 'stage.intentsTitle')}</div>
                  <div class="intents-popover-hint">{t(language, 'stage.intentsHint')}</div>
                  <div class="intents-list">
                    {intentCatalog.map(({ id, meta }) => {
                      const exampleText = meta.example[language] ?? meta.example.it
                      return (
                        <button
                          key={id}
                          type="button"
                          class="intent-row-btn"
                          onClick={() => {
                            onSelectIntentExample?.(exampleText)
                            setIntentsOpen(false)
                          }}
                        >
                          <span class="intent-row-icon" aria-hidden="true">
                            {meta.icon}
                          </span>
                          <span class="intent-row-body">
                            <span class="intent-row-title">{meta.title[language] ?? meta.title.it}</span>
                            <span class="intent-row-example">“{exampleText}”</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Compact music player floating over the stage */}
      <MusicMiniPlayer language={language} hidden={musicOpen} />

      {/* Bottom-left floating stack: Scene Picker icon right above the emotion pill */}
      <div
        class="stage-hud-left"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {menuOpen && (
          <div
            id="scene-picker-popover"
            class="scene-popover scene-browser"
            role="dialog"
            aria-label={t(language, 'stage.scenePicker')}
          >
            {activeCategory ? (
              <>
                <button
                  type="button"
                  class="scene-browser-back"
                  onClick={() => setActiveSceneCategory(null)}
                  aria-label={t(language, 'stage.category.back')}
                >
                  <span aria-hidden="true">←</span>
                  <span>{t(language, 'stage.category.back')}</span>
                </button>
                <div class="scene-popover-title">{t(language, activeCategory.i18nKey)}</div>
                <div class="scene-grid">
                  {SCENE_OPTIONS.filter((option) => activeCategory.sceneIds.includes(option.id)).map(
                    (option) => (
                      <button
                        key={option.id}
                        type="button"
                        class={`scene-chip${scene === option.id ? ' active' : ''}`}
                        onClick={() => onSelectScene(option.id)}
                      >
                        <span>{option.icon}</span>
                        <span>{t(language, option.i18nKey)}</span>
                      </button>
                    ),
                  )}
                </div>

                {activeCategory.id === 'atmosphere' && (
                  <>
                    <div class="scene-control-section">
                      <div class="scene-popover-title">{t(language, 'stage.timeLabel')}</div>
                      <div class="scene-grid">
                        {TIME_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            class={`scene-chip${timeOfDay === opt.id ? ' active' : ''}`}
                            onClick={() => onSelectTimeOfDay(opt.id)}
                          >
                            <span>{opt.icon}</span>
                            <span>{t(language, opt.i18nKey)}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {onSelectWeather && (
                      <div class="scene-control-section">
                        <div class="scene-popover-title">{t(language, 'stage.weatherLabel')}</div>
                        <div class="scene-grid three-col">
                          {WEATHER_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              class={`scene-chip${weather === opt.id ? ' active' : ''}`}
                              onClick={() => onSelectWeather(opt.id)}
                            >
                              <span>{opt.icon}</span>
                              <span>{t(language, opt.i18nKey)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {onSelectAmbientSound && (
                      <div class="scene-control-section">
                        <div class="scene-popover-title">{t(language, 'stage.soundLabel')}</div>
                        <div class="scene-grid">
                          {SOUND_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              class={`scene-chip${ambientSound === opt.id ? ' active' : ''}`}
                              onClick={() => onSelectAmbientSound(opt.id)}
                            >
                              <span>{opt.icon}</span>
                              <span>{t(language, opt.i18nKey)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <div class="scene-popover-title">{t(language, 'stage.scenePicker')}</div>
                <div class="scene-category-grid">
                  {SCENE_CATEGORIES.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      class="scene-category-card"
                      onClick={() => setActiveSceneCategory(category.id)}
                    >
                      <span class="scene-category-icon" aria-hidden="true">
                        {category.icon}
                      </span>
                      <span class="scene-category-label">{t(language, category.i18nKey)}</span>
                      <span class="scene-category-count" aria-hidden="true">
                        {category.sceneIds.length}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        <button
          type="button"
          class={`scene-picker-btn${menuOpen ? ' open' : ''}`}
          onClick={() => {
            setIntentsOpen(false)
            setActiveSceneCategory(null)
            setMenuOpen((v) => !v)
          }}
          aria-expanded={menuOpen}
          aria-controls="scene-picker-popover"
          aria-haspopup="dialog"
          aria-label={t(language, 'stage.scenePicker')}
          title={t(language, 'stage.scenePicker')}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="8.5" cy="9.5" r="1.7" />
            <path d="M21 16l-5.2-5.2a1.2 1.2 0 0 0-1.7 0L9 16" />
            <path d="M12.5 16l-2.3-2.3a1.2 1.2 0 0 0-1.7 0L5 17.2" />
          </svg>
        </button>

        <div class="stage-hud-chips">
          <span class="emotion-chip">
            {showGpuQuietBadge && loadReason === 'llm_generating' ? 'thinking' : emotion}
          </span>
          <span
            class="bond-chip"
            title={`${bondTier.label[language]} (${bondPoints})`}
          >
            {bondTier.icon} {bondTier.label[language]}
          </span>
        </div>
      </div>
    </div>
  )
})
