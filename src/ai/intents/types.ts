import type { EmotionId } from '../responseNormalizer'
import type {
  AmbientSoundId,
  StageSceneId,
  StageTimeOfDay,
  StageWeatherId,
} from '../../character/types'
import type { Language } from '../../utils/i18n'
import type { VoiceReplyMode } from '../../utils/preferences'

export interface IntentDetectContext {
  language: Language
  hasUserImages: boolean
  currentScene: StageSceneId
  currentTimeOfDay: StageTimeOfDay
  voiceReplyMode: VoiceReplyMode
  isAnonymousChat: boolean
}

export interface IntentExecutionActions {
  setScene: (scene: StageSceneId) => void
  setTimeOfDay: (time: StageTimeOfDay) => void
  setWeather: (weather: StageWeatherId) => void
  setAmbientSound: (sound: AmbientSoundId) => void
  playMusic: () => void
  pauseMusic: () => void
  nextMusicTrack: () => void
  previousMusicTrack: () => void
  playMusicTrack: (trackId: string) => void
  startFocusTimer: (durationSec: number, label: string) => void
  stopFocusTimer: () => void
  openTicTacToe: () => void
  closeTicTacToe: () => void
  setVoiceReplyMode: (mode: VoiceReplyMode) => void
  saveMemoryFact: (key: string, value: string) => Promise<void>
  addBondPoints: (delta: number) => void
  scheduleSleepAfterReply: () => void
}

export interface DirectIntentReply {
  text: string
  emotion: EmotionId
}

export interface IntentMetadata {
  icon: string
  title: Record<Language, string>
  example: Record<Language, string>
}

export interface CompanionIntent<TParams = Record<string, unknown>> {
  /** Unique identifier (e.g. 'selfie', 'change_scene'). */
  readonly id: string
  /** Higher priority runs first (e.g. scene/time changes run before selfie capture). */
  readonly priority: number
  /** Optional user-facing metadata so the UI help popover stays automatically in sync. */
  readonly meta?: IntentMetadata
  /** Fast, zero-GPU detector on the user message (text or ASR transcript). */
  detect(text: string, ctx: IntentDetectContext): TParams | null
  /** Hidden turn cue injected ONLY into the current LLM turn copy to keep Luna in-character. */
  buildTurnCue(params: TParams, lang: Language): string
  /**
   * Optional instant, deterministic reply (0 ms, 0 GPU) for pure factual/utility intents
   * (e.g. exact clock/date query) where an LLM might hallucinate numbers. Return `null` to
   * let the LLM generate the reply normally using `buildTurnCue`.
   */
  buildDirectReply?(params: TParams, lang: Language, originalText: string): DirectIntentReply | null
  /** Optional target facial expression for this intent. */
  getRequestedEmotion?(params: TParams): EmotionId | undefined
  /** Optional action executed before LLM generation (e.g. switch scene/time/voice or save memory). */
  onBeforeReply?(params: TParams, actions: IntentExecutionActions): Promise<void> | void
  /** Optional action executed after Luna's reply is saved (e.g. goodnight auto-sleep). */
  onAfterReply?(params: TParams, actions: IntentExecutionActions): Promise<void> | void
}

export interface DetectedIntentMatch<TParams = unknown> {
  intent: CompanionIntent<TParams>
  params: TParams
}
