import type { EmotionId } from '../ai/responseNormalizer'
import type { ResolvedTimeOfDay } from '../components/CharacterCanvas'
import type { CharacterAdapter, StageSceneId } from './types'
import { resolveBuiltinPortraitUrl } from './roster'

export interface CompanionSelfieResult {
  dataUrl: string
  filename: string
  width: number
  height: number
}

export interface ComposeSelfieOptions {
  adapter: CharacterAdapter | null
  characterName: string
  characterId?: string
  modelJson?: string
  emotion: EmotionId
  scene: StageSceneId
  timeOfDay: ResolvedTimeOfDay
}

const SELFIE_W = 600
const SELFIE_H = 800
const MODEL_CANVAS_W = 768
const MODEL_CANVAS_H = 960

const imageCache = new Map<string, HTMLImageElement>()

/**
 * `canvas.toDataURL()` encodes synchronously and can block the main thread for 50-150 ms
 * on a 600x800 JPEG on mobile. `toBlob` + FileReader produce the same data URL without
 * stalling the chat while the selfie is composed. Falls back to the sync API when the
 * browser/runtime does not provide the async one.
 */
function canvasToJpegDataUrl(canvas: HTMLCanvasElement, quality: number): Promise<string> {
  return new Promise<string>((resolve) => {
    const fallback = () => resolve(canvas.toDataURL('image/jpeg', quality))
    try {
      if (typeof canvas.toBlob !== 'function' || typeof FileReader === 'undefined') {
        fallback()
        return
      }
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            fallback()
            return
          }
          const reader = new FileReader()
          reader.onload = () => {
            const result = reader.result
            resolve(
              typeof result === 'string' && result.length > 0
                ? result
                : canvas.toDataURL('image/jpeg', quality),
            )
          }
          reader.onerror = fallback
          reader.readAsDataURL(blob)
        },
        'image/jpeg',
        quality,
      )
    } catch {
      fallback()
    }
  })
}

function loadCachedImage(src: string): Promise<HTMLImageElement | null> {
  const cached = imageCache.get(src)
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached)
  }
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      imageCache.set(src, img)
      resolve(img)
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function resolveFallbackPortraitUrl(characterId?: string, modelJson?: string): string | null {
  const builtinUrl = resolveBuiltinPortraitUrl(characterId)
  if (builtinUrl) return builtinUrl
  if (!modelJson) return null
  try {
    const parsed = JSON.parse(modelJson) as { textures?: Array<{ source?: string }> }
    if (parsed.textures && parsed.textures.length === 1 && parsed.textures[0]?.source) {
      return parsed.textures[0].source
    }
  } catch {
    // Ignore malformed JSON
  }
  return null
}

function emotionAuraRgba(emotion: EmotionId): string {
  switch (emotion) {
    case 'smitten':
    case 'shy':
    case 'embarrassed':
      return 'rgba(255, 148, 184, 0.28)'
    case 'smile':
    case 'laugh':
    case 'wink':
    case 'smug':
      return 'rgba(255, 224, 158, 0.24)'
    case 'sad':
    case 'wronged':
    case 'speechless':
      return 'rgba(132, 168, 232, 0.22)'
    case 'angry':
    case 'puffed':
      return 'rgba(255, 124, 118, 0.22)'
    case 'thinking':
    case 'sleepy':
      return 'rgba(186, 154, 246, 0.22)'
    default:
      return 'rgba(255, 238, 224, 0.16)'
  }
}

export function buildSelfieFilename(
  characterName: string,
  emotion: EmotionId,
  now = new Date(),
): string {
  const safeName =
    characterName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'companion'
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${safeName}-selfie-${emotion}-${stamp}.jpg`
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  bgImg: HTMLImageElement | null,
  scene: StageSceneId,
  timeOfDay: ResolvedTimeOfDay,
  cameraRollRad: number,
): void {
  ctx.save()

  if (bgImg && scene !== 'neutral') {
    // Subtle handheld crop + optical depth-of-field blur + time-of-day grade
    const scale = Math.max(SELFIE_W / bgImg.naturalWidth, SELFIE_H / bgImg.naturalHeight) * 1.14
    const drawW = bgImg.naturalWidth * scale
    const drawH = bgImg.naturalHeight * scale
    const panX = (Math.random() - 0.5) * 26
    const panY = (Math.random() - 0.5) * 16

    ctx.translate(SELFIE_W / 2 + panX, SELFIE_H / 2 + panY)
    ctx.rotate(cameraRollRad * 0.7)

    const grade =
      timeOfDay === 'sunset'
        ? 'blur(3px) brightness(0.93) sepia(0.24) saturate(1.25) hue-rotate(-8deg)'
        : timeOfDay === 'night'
          ? 'blur(3.2px) brightness(0.56) contrast(1.06) saturate(0.92) hue-rotate(10deg)'
          : 'blur(2.6px) brightness(1.04) saturate(1.06)'
    ctx.filter = grade
    ctx.drawImage(bgImg, -drawW / 2, -drawH / 2, drawW, drawH)
    ctx.filter = 'none'
  } else {
    // Soft studio pastel portrait backdrop for 'neutral' scene
    const grad = ctx.createLinearGradient(0, 0, SELFIE_W, SELFIE_H)
    if (timeOfDay === 'night') {
      grad.addColorStop(0, '#1e1b36')
      grad.addColorStop(0.55, '#2b2448')
      grad.addColorStop(1, '#1a162b')
    } else if (timeOfDay === 'sunset') {
      grad.addColorStop(0, '#ffe3cf')
      grad.addColorStop(0.5, '#fbc6ce')
      grad.addColorStop(1, '#d8b4dd')
    } else {
      grad.addColorStop(0, '#fff7f2')
      grad.addColorStop(0.5, '#fde9f0')
      grad.addColorStop(1, '#ebe4fb')
    }
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
  }

  ctx.restore()

  // Time-of-day atmospheric light wash
  ctx.save()
  if (timeOfDay === 'morning') {
    const sun = ctx.createRadialGradient(SELFIE_W * 0.22, SELFIE_H * 0.16, 10, SELFIE_W * 0.22, SELFIE_H * 0.16, SELFIE_W * 0.85)
    sun.addColorStop(0, 'rgba(255, 248, 220, 0.34)')
    sun.addColorStop(1, 'rgba(255, 248, 220, 0)')
    ctx.fillStyle = sun
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
  } else if (timeOfDay === 'sunset') {
    const glow = ctx.createRadialGradient(SELFIE_W * 0.78, SELFIE_H * 0.2, 12, SELFIE_W * 0.78, SELFIE_H * 0.2, SELFIE_W * 0.9)
    glow.addColorStop(0, 'rgba(255, 168, 96, 0.38)')
    glow.addColorStop(1, 'rgba(64, 24, 56, 0.22)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
  } else {
    const lamp = ctx.createRadialGradient(SELFIE_W * 0.52, SELFIE_H * 0.34, 15, SELFIE_W * 0.52, SELFIE_H * 0.34, SELFIE_W * 0.85)
    lamp.addColorStop(0, 'rgba(255, 212, 148, 0.2)')
    lamp.addColorStop(1, 'rgba(12, 12, 32, 0.44)')
    ctx.fillStyle = lamp
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
  }
  ctx.restore()
}

function drawBokehOrbs(
  ctx: CanvasRenderingContext2D,
  scene: StageSceneId,
  timeOfDay: ResolvedTimeOfDay,
): void {
  ctx.save()
  const color =
    scene === 'sakura'
      ? 'rgba(255, 206, 224, 0.38)'
      : timeOfDay === 'sunset'
        ? 'rgba(255, 214, 152, 0.28)'
        : timeOfDay === 'night'
          ? 'rgba(255, 226, 166, 0.22)'
          : 'rgba(255, 252, 236, 0.32)'

  const orbs = [
    { x: 0.14, y: 0.14, r: 26 },
    { x: 0.86, y: 0.18, r: 34 },
    { x: 0.79, y: 0.32, r: 16 },
    { x: 0.18, y: 0.36, r: 14 },
  ]
  for (const orb of orbs) {
    const cx = orb.x * SELFIE_W + (Math.random() - 0.5) * 28
    const cy = orb.y * SELFIE_H + (Math.random() - 0.5) * 20
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, orb.r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.arc(cx, cy, orb.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/**
 * Generates an authentic-looking 3:4 smartphone selfie photo of the companion
 * in her current scene, time-of-day lighting, and live emotion.
 */
export async function composeCompanionSelfie(
  opts: ComposeSelfieOptions,
): Promise<CompanionSelfieResult | null> {
  if (typeof document === 'undefined') return null

  const canvas = document.createElement('canvas')
  canvas.width = SELFIE_W
  canvas.height = SELFIE_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // 1. Capture live character frame with exact emotion (supports OffscreenCanvas worker & main-thread WebGL2)
  const capturedFrame =
    (await opts.adapter?.captureCharacterFrameAsync?.(opts.emotion)) ??
    opts.adapter?.captureCharacterFrame?.(opts.emotion) ??
    null
  const capturedBitmap =
    typeof ImageBitmap !== 'undefined' && capturedFrame instanceof ImageBitmap ? capturedFrame : null
  let characterSource: HTMLCanvasElement | ImageBitmap | HTMLImageElement | null = capturedFrame
  let sourceIsWebGlStage = Boolean(capturedFrame)

  try {
    if (!characterSource) {
      const fallbackUrl = resolveFallbackPortraitUrl(opts.characterId, opts.modelJson)
      if (fallbackUrl) {
        characterSource = await loadCachedImage(fallbackUrl)
        sourceIsWebGlStage = false
      }
    }
    if (!characterSource) return null

    // 2. Load current scene background image if applicable
    const bgImg = opts.scene === 'neutral' ? null : await loadCachedImage(`/scenes/${opts.scene}.webp`)

    // Natural slight handheld smartphone angle (±1.4 deg)
    const rollDeg = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 1.1)
    const cameraRollRad = (rollDeg * Math.PI) / 180

    // Layer 0: Bokeh scene backdrop + time-of-day grade
    drawBackdrop(ctx, bgImg, opts.scene, opts.timeOfDay, cameraRollRad)

    // Layer 1: Emotion rim aura behind character
    ctx.save()
    const aura = ctx.createRadialGradient(
      SELFIE_W * 0.5,
      SELFIE_H * 0.46,
      24,
      SELFIE_W * 0.5,
      SELFIE_H * 0.46,
      SELFIE_W * 0.68,
    )
    aura.addColorStop(0, emotionAuraRgba(opts.emotion))
    aura.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = aura
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
    ctx.restore()

    // Layer 2: Character framed as a natural arm's-length close-up selfie
    const srcW =
      characterSource instanceof HTMLImageElement
        ? characterSource.naturalWidth
        : characterSource.width
    const srcH =
      characterSource instanceof HTMLImageElement
        ? characterSource.naturalHeight
        : characterSource.height

    if (srcW > 0 && srcH > 0) {
      // Extract exact fitted 768x960 model box inside the WebGL stage canvas (matching IkiPlayer.projectView)
      let boxX = 0
      let boxY = 0
      let boxW = srcW
      let boxH = srcH
      if (sourceIsWebGlStage) {
        const fit = Math.min(srcW / MODEL_CANVAS_W, srcH / MODEL_CANVAS_H)
        boxW = MODEL_CANVAS_W * fit
        boxH = MODEL_CANVAS_H * fit
        boxX = (srcW - boxW) / 2
        boxY = (srcH - boxH) / 2
      }

      // Zoom gently onto upper portrait (head + shoulders + upper torso, 1.24x selfie close-up)
      const cropTop = boxY + boxH * 0.02
      const cropH = boxH * 0.80
      const cropW = cropH * (SELFIE_W / SELFIE_H)
      const cropX = boxX + (boxW - cropW) / 2

      const offsetX = (Math.random() - 0.5) * 22
      const offsetY = 18 + Math.random() * 14

      ctx.save()
      ctx.translate(SELFIE_W / 2 + offsetX, SELFIE_H / 2 + offsetY)
      ctx.rotate(cameraRollRad)

      // Soft natural lighting & grounding shadow on the character
      ctx.shadowColor = opts.timeOfDay === 'night' ? 'rgba(8, 6, 22, 0.45)' : 'rgba(28, 16, 36, 0.24)'
      ctx.shadowBlur = 26
      ctx.shadowOffsetY = 10

      if (opts.timeOfDay === 'night') {
        ctx.filter = 'brightness(0.93) contrast(1.04)'
      } else if (opts.timeOfDay === 'sunset') {
        ctx.filter = 'brightness(1.02) saturate(1.06)'
      }

      const destW = SELFIE_W * 1.04
      const destH = SELFIE_H * 1.04
      ctx.drawImage(
        characterSource,
        cropX,
        cropTop,
        cropW,
        cropH,
        -destW / 2,
        -destH / 2,
        destW,
        destH,
      )
      ctx.filter = 'none'
      ctx.restore()
    }
  } finally {
    capturedBitmap?.close()
  }

  // Layer 3: Subtle environmental harmonization + lens bokeh + soft camera vignette
  if (opts.timeOfDay === 'sunset') {
    ctx.save()
    const warmWash = ctx.createLinearGradient(SELFIE_W, 0, 0, SELFIE_H)
    warmWash.addColorStop(0, 'rgba(255, 178, 112, 0.14)')
    warmWash.addColorStop(0.6, 'rgba(255, 148, 128, 0.05)')
    warmWash.addColorStop(1, 'rgba(88, 36, 72, 0.12)')
    ctx.fillStyle = warmWash
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
    ctx.restore()
  } else if (opts.timeOfDay === 'night') {
    ctx.save()
    const coolWash = ctx.createLinearGradient(0, 0, 0, SELFIE_H)
    coolWash.addColorStop(0, 'rgba(38, 48, 96, 0.12)')
    coolWash.addColorStop(1, 'rgba(18, 16, 40, 0.22)')
    ctx.fillStyle = coolWash
    ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
    ctx.restore()
  }

  drawBokehOrbs(ctx, opts.scene, opts.timeOfDay)

  // Soft natural smartphone camera lens vignette
  ctx.save()
  const vig = ctx.createRadialGradient(
    SELFIE_W * 0.5,
    SELFIE_H * 0.45,
    SELFIE_W * 0.34,
    SELFIE_W * 0.5,
    SELFIE_H * 0.5,
    SELFIE_W * 0.88,
  )
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
  vig.addColorStop(1, 'rgba(18, 12, 28, 0.26)')
  ctx.fillStyle = vig
  ctx.fillRect(0, 0, SELFIE_W, SELFIE_H)
  ctx.restore()

  const dataUrl = await canvasToJpegDataUrl(canvas, 0.88)
  const filename = buildSelfieFilename(opts.characterName, opts.emotion)
  return { dataUrl, filename, width: SELFIE_W, height: SELFIE_H }
}
