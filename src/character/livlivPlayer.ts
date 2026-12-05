import type { EmotionId } from '../ai/responseNormalizer'
import type { StagePerformanceMode } from '../utils/gpuGovernor'
import type { CharacterAdapter, CharacterPerformanceOptions } from './types'

/**
 * Secondary optional character adapter inspired by livliv-dev/player (§6).
 * Note: Ready-made livliv characters (e.g. Kujira) are often licensed under CC BY-NC-SA 4.0
 * (non-commercial). The UI displays this notice whenever the livliv engine is selected.
 */
export class LivLivCharacterAdapter implements CharacterAdapter {
  readonly engine = 'livliv' as const
  private canvas: HTMLCanvasElement | null = null
  private rafId = 0
  private mouthOpen = 0
  private emotion: EmotionId = 'neutral'
  private gazeX = 0
  private gazeY = 0
  private modelName = 'LivLiv Companion'
  private performanceMode: StagePerformanceMode = 'full'
  private targetFps = 60
  private lastFrameMs = 0

  async mount(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas
  }

  async loadModel(modelJson: string): Promise<{ failedTextures: number[] }> {
    try {
      const parsed = JSON.parse(modelJson) as { name?: string }
      if (parsed?.name) this.modelName = parsed.name
    } catch {
      // Keep default name
    }
    if (this.performanceMode !== 'suspended') {
      this.startLoop()
    }
    return { failedTextures: [] }
  }

  setPerformanceMode(mode: StagePerformanceMode, opts?: CharacterPerformanceOptions): void {
    const prev = this.performanceMode
    this.performanceMode = mode
    this.targetFps = opts?.targetFps ?? (mode === 'suspended' ? 0 : mode === 'eco' ? 24 : 60)

    if (mode === 'suspended') {
      cancelAnimationFrame(this.rafId)
      this.rafId = 0
      return
    }
    if (prev === 'suspended' && this.canvas) {
      this.lastFrameMs = 0
      this.startLoop()
    }
  }

  playExpression(emotion: EmotionId): void {
    this.emotion = emotion
  }

  setMouthOpen(value: number): void {
    this.mouthOpen = Math.max(0, Math.min(1, value))
  }

  setGazeTarget(x: number, y: number): void {
    if (this.performanceMode === 'suspended') return
    this.gazeX = Math.max(-1, Math.min(1, x))
    this.gazeY = Math.max(-1, Math.min(1, y))
  }

  clearGazeTarget(): void {
    this.gazeX = 0
    this.gazeY = 0
  }

  poke(): EmotionId {
    this.emotion = 'wink'
    return 'wink'
  }

  resize(width: number, height: number): void {
    if (!this.canvas || this.performanceMode === 'suspended') return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    this.canvas.width = Math.max(1, Math.floor(width * dpr))
    this.canvas.height = Math.max(1, Math.floor(height * dpr))
  }

  captureCharacterFrame(_emotion: EmotionId): HTMLCanvasElement | null {
    if (!this.canvas || this.canvas.width <= 0 || this.canvas.height <= 0) return null
    const snap = document.createElement('canvas')
    snap.width = this.canvas.width
    snap.height = this.canvas.height
    const ctx = snap.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(this.canvas, 0, 0)
    return snap
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId)
    this.rafId = 0
    this.canvas = null
  }

  private startLoop(): void {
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

      const sway = Math.sin(now / 1200) * 6
      const cx = w / 2 + sway + this.gazeX * 8
      const cy = h * 0.46 - this.gazeY * 6
      const r = Math.min(w, h) * 0.22

      ctx.save()
      ctx.fillStyle = '#f3e8ff'
      ctx.strokeStyle = '#9c6ade'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = '#4a2e6b'
      ctx.beginPath()
      ctx.arc(cx - r * 0.32 + this.gazeX * 4, cy - r * 0.08 - this.gazeY * 4, r * 0.1, 0, Math.PI * 2)
      ctx.arc(cx + r * 0.32 + this.gazeX * 4, cy - r * 0.08 - this.gazeY * 4, r * 0.1, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#d95c7a'
      ctx.beginPath()
      ctx.ellipse(cx, cy + r * 0.3, r * 0.14, r * (0.04 + this.mouthOpen * 0.13), 0, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#4a2e6b'
      ctx.font = '600 13px system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(`${this.modelName} (livliv mode) • ${this.emotion}`, cx, h - 22)
      ctx.restore()

      this.rafId = requestAnimationFrame(draw)
    }
    this.rafId = requestAnimationFrame(draw)
  }
}
