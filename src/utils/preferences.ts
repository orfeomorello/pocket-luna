import { detectBrowserLanguage, type Language } from './i18n'
import type {
  AmbientSoundId,
  StageSceneId,
  StageTimeOfDay,
  StageWeatherId,
} from '../character/types'
import { isMobileDevice } from './storage'

export type ThemeMode = 'auto' | 'light' | 'dark'
export type VoiceId = 'chiara' | 'lorenzo'
export type VoiceReplyMode = 'on-voice' | 'always' | 'off'
export type CharacterEngineType = 'iki' | 'livliv'
export type LlmDtype = 'q2f16' | 'q4f16' | 'q4'
export type PreferredDevice = 'auto' | 'webgpu' | 'wasm'
export type LlmProvider = 'browser' | 'api'
export type ApiPreset = 'ollama' | 'lmstudio' | 'openai' | 'custom'
export type BackgroundMemoryMode = 'sleep-immediate' | 'sleep-60s' | 'sleep-3m' | 'keep-alive'
export type MusicRepeatMode = 'off' | 'one' | 'all'

export interface ApiPresetSpec {
  id: ApiPreset
  baseUrl: string
  defaultModel: string
  requiresKey: boolean
  isLocal: boolean
}

export const API_PRESETS: Record<ApiPreset, ApiPresetSpec> = {
  ollama: {
    id: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'gemma3',
    requiresKey: false,
    isLocal: true,
  },
  lmstudio: {
    id: 'lmstudio',
    baseUrl: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    isLocal: true,
  },
  openai: {
    id: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    isLocal: false,
  },
  custom: {
    id: 'custom',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    isLocal: false,
  },
}

export const DEFAULT_MODEL_ID = 'onnx-community/gemma-4-E2B-it-ONNX'
export const MOBILE_LIGHT_MODEL_ID = 'onnx-community/gemma-4-E2B-it-qat-mobile-ONNX'
export const DESKTOP_MODEL_ID = DEFAULT_MODEL_ID

export function getDefaultModelForDevice(mobile = isMobileDevice()): {
  llmModelId: string
  llmDtype: LlmDtype
  contextBudgetTokens: number
  backgroundMemoryMode: BackgroundMemoryMode
} {
  return {
    llmModelId: DEFAULT_MODEL_ID,
    llmDtype: 'q4f16',
    contextBudgetTokens: mobile ? 2048 : 4096,
    backgroundMemoryMode: mobile ? 'sleep-60s' : 'keep-alive',
  }
}

export interface ModelCacheMarker {
  modelId: string
  version: string
  updatedAt: number
  files: string[]
}

export const CURRENT_PREFS_VERSION = 9

export interface UserPreferences {
  prefsVersion: number
  theme: ThemeMode
  language: Language
  activeCharacterId: string
  voice: VoiceId
  volume: number
  speed: number
  pitch: number
  voiceReplyMode: VoiceReplyMode
  autoPlayVoiceReplies: boolean
  memoryEnabled: boolean
  showTranscripts: boolean
  characterEngine: CharacterEngineType
  stageScene: StageSceneId
  stageTimeOfDay: StageTimeOfDay
  stageWeather: StageWeatherId
  ambientSound: AmbientSoundId
  musicEnabled: boolean
  musicVolume: number
  musicRepeat: MusicRepeatMode
  musicShuffle: boolean
  bondPoints: number
  llmProvider: LlmProvider
  apiPreset: ApiPreset
  apiBaseUrl: string
  apiModel: string
  llmModelId: string
  llmDtype: LlmDtype
  preferredDevice: PreferredDevice
  backgroundMemoryMode: BackgroundMemoryMode
  temperature: number
  topP: number
  topK: number
  maxNewTokens: number
  thinkingEnabled: boolean
  contextBudgetTokens: number
  keepRecentMessages: number
  compactThreshold: number
  contextCompressionEnabled: boolean
  customSummaryPrompt: string
  customExtractionPrompt: string
  meteredDownloadAllowed: boolean
  onboardingCompleted: boolean
  modelCacheMarkers: Record<string, ModelCacheMarker>
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  prefsVersion: CURRENT_PREFS_VERSION,
  theme: 'auto',
  language: 'it',
  activeCharacterId: 'luna-default',
  voice: 'chiara',
  volume: 0.9,
  speed: 1.0,
  pitch: 1.0,
  voiceReplyMode: 'on-voice',
  autoPlayVoiceReplies: false,
  memoryEnabled: false,
  showTranscripts: false,
  characterEngine: 'iki',
  stageScene: 'cafe',
  stageTimeOfDay: 'auto',
  stageWeather: 'clear',
  ambientSound: 'off',
  musicEnabled: false,
  musicVolume: 0.45,
  musicRepeat: 'all',
  musicShuffle: false,
  bondPoints: 0,
  llmProvider: 'browser',
  apiPreset: 'ollama',
  apiBaseUrl: API_PRESETS.ollama.baseUrl,
  apiModel: API_PRESETS.ollama.defaultModel,
  llmModelId: DEFAULT_MODEL_ID,
  llmDtype: 'q4f16',
  preferredDevice: 'auto',
  backgroundMemoryMode: 'keep-alive',
  temperature: 1.0,
  topP: 0.95,
  topK: 64,
  maxNewTokens: 512,
  thinkingEnabled: false,
  contextBudgetTokens: 4096,
  keepRecentMessages: 12,
  compactThreshold: 0.75,
  contextCompressionEnabled: true,
  customSummaryPrompt: '',
  customExtractionPrompt: '',
  meteredDownloadAllowed: false,
  onboardingCompleted: false,
  modelCacheMarkers: {},
}

const STORAGE_KEY = 'offline-ai-companion:prefs:v1'
const API_KEY_STORAGE_KEY = 'offline-ai-companion:api-key:v1'

export function loadApiKey(): string {
  try {
    if (typeof localStorage === 'undefined') return ''
    return localStorage.getItem(API_KEY_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveApiKey(apiKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    const trimmed = apiKey.trim()
    if (!trimmed) {
      localStorage.removeItem(API_KEY_STORAGE_KEY)
    } else {
      localStorage.setItem(API_KEY_STORAGE_KEY, trimmed)
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearApiKey(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(API_KEY_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function loadPreferences(): UserPreferences {
  const deviceDefaults = getDefaultModelForDevice()
  const detectedLanguage = detectBrowserLanguage()
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_PREFERENCES, ...deviceDefaults, language: detectedLanguage }
    }
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { ...DEFAULT_PREFERENCES, ...deviceDefaults, language: detectedLanguage }
    }
    const parsed = JSON.parse(raw) as Partial<UserPreferences>
    const merged: UserPreferences = {
      ...DEFAULT_PREFERENCES,
      ...deviceDefaults,
      language: detectedLanguage,
      ...parsed,
      modelCacheMarkers: {
        ...DEFAULT_PREFERENCES.modelCacheMarkers,
        ...(parsed.modelCacheMarkers ?? {}),
      },
    }

    // Migrate users < v9 onto Gemma 4 E2B-IT 4-bit (q4f16) with Google AI Edge Gallery default sampling params
    if (!parsed.prefsVersion || parsed.prefsVersion < CURRENT_PREFS_VERSION) {
      merged.prefsVersion = CURRENT_PREFS_VERSION
      merged.preferredDevice = 'auto'
      merged.llmModelId = DEFAULT_MODEL_ID
      merged.llmDtype = 'q4f16'
      merged.temperature = 1.0
      merged.topP = 0.95
      merged.topK = 64
      merged.maxNewTokens = 512
      merged.thinkingEnabled = false
      merged.contextBudgetTokens = deviceDefaults.contextBudgetTokens
      merged.memoryEnabled = false
      merged.showTranscripts = false
      merged.onboardingCompleted = false
      savePreferences(merged)
    }

    return merged
  } catch {
    return { ...DEFAULT_PREFERENCES, ...deviceDefaults }
  }
}

export function savePreferences(prefs: UserPreferences): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore quota errors on localStorage
  }
}

export function updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
  const next = { ...loadPreferences(), ...patch }
  savePreferences(next)
  return next
}

export function resetPreferences(): UserPreferences {
  const fresh = { ...DEFAULT_PREFERENCES }
  savePreferences(fresh)
  return fresh
}
