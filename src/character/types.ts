import type { EmotionId } from '../ai/responseNormalizer'
import type { StagePerformanceMode } from '../utils/gpuGovernor'

export type CharacterActivityState = 'idle' | 'typing' | 'recording' | 'thinking' | 'speaking'
export type TouchZone = 'head' | 'cheek' | 'body'
export type StageSceneId =
  | 'cafe'
  | 'room'
  | 'sakura'
  | 'beach'
  | 'library'
  | 'rooftop'
  | 'pizzeria'
  | 'station'
  | 'carnival'
  | 'zen'
  | 'museum'
  | 'jazz'
  | 'neutral'
export type StageTimeOfDay = 'auto' | 'morning' | 'sunset' | 'night'
export type StageWeatherId = 'clear' | 'rain' | 'snow'
export type AmbientSoundId = 'off' | 'rain' | 'cafe' | 'ocean'

export interface CharacterPerformanceOptions {
  targetFps?: number
  autonomousIdle?: boolean
  /** Optional calm expression to paint once right before entering suspended (0 FPS). */
  holdExpression?: EmotionId
}

export interface CharacterAdapter {
  readonly engine: 'iki' | 'livliv'
  mount(canvas: HTMLCanvasElement): Promise<void>
  loadModel(modelJson: string): Promise<{ failedTextures: number[] }>
  playExpression(emotion: EmotionId): void
  setMouthOpen(value: number): void
  setGazeTarget(x: number, y: number): void
  clearGazeTarget(): void
  setActivityState?(state: CharacterActivityState): void
  setTypingCue?(progressX: number): void
  setPerformanceMode?(mode: StagePerformanceMode, opts?: CharacterPerformanceOptions): void
  setContextLostHandler?(handler: ((lost: boolean) => void) | null): void
  setEmotionChangeHandler?(handler: ((emotion: EmotionId) => void) | null): void
  captureCharacterFrame?(emotion: EmotionId): HTMLCanvasElement | null
  /** Async capture supporting OffscreenCanvas render workers (returns an ImageBitmap or canvas). */
  captureCharacterFrameAsync?(emotion: EmotionId): Promise<HTMLCanvasElement | ImageBitmap | null>
  interactAt?(zone: TouchZone): { emotion: EmotionId; reaction: string }
  poke(): EmotionId
  resize(width: number, height: number): void
  destroy(): void
}

export interface CharacterProfile {
  id: string
  name: string
  age: number
  engine: 'iki' | 'livliv'
  systemPrompt: string
  voice: 'chiara' | 'lorenzo'
  speed: number
  pitch: number
  modelJson: string
  isBuiltin: boolean
}
