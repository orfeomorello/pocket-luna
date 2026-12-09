import Dexie, { type Table } from 'dexie'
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

export type DeviceTier = 'low' | 'mid' | 'high'

export interface DeviceResources {
  mobile: boolean
  /** `navigator.deviceMemory` in GB, when the browser exposes it. */
  deviceMemoryGb: number | null
  /** `navigator.hardwareConcurrency`, when exposed. */
  cores: number | null
  hasWebGpu: boolean
}

export interface DeviceDefaults {
  llmModelId: string
  llmDtype: LlmDtype
  contextBudgetTokens: number
  keepRecentMessages: number
  maxNewTokens: number
  backgroundMemoryMode: BackgroundMemoryMode
  compactThreshold: number
  preferredDevice: PreferredDevice
}

export function readDeviceResources(): DeviceResources {
  if (typeof navigator === 'undefined') {
    return { mobile: false, deviceMemoryGb: null, cores: null, hasWebGpu: false }
  }
  const nav = navigator as Navigator & { deviceMemory?: number }
  return {
    mobile: isMobileDevice(),
    deviceMemoryGb: typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null,
    cores: nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : null,
    hasWebGpu: Boolean((nav as Navigator & { gpu?: unknown }).gpu),
  }
}

/** Pure classification so it can be tested with synthetic hardware profiles. */
export function resolveDeviceTier(resources: DeviceResources): DeviceTier {
  const mem = resources.deviceMemoryGb
  if (resources.mobile) {
    return mem === null || mem <= 6 ? 'low' : 'mid'
  }
  // Unknown RAM on desktop keeps the historical 4096-token default.
  if (mem === null) return 'high'
  if (mem <= 4) return 'low'
  if (mem <= 8 || (resources.cores !== null && resources.cores <= 4)) return 'mid'
  return 'high'
}

const DEVICE_DEFAULTS: Record<DeviceTier, DeviceDefaults> = {
  low: {
    llmModelId: DEFAULT_MODEL_ID,
    llmDtype: 'q4f16',
    contextBudgetTokens: 2048,
    keepRecentMessages: 6,
    maxNewTokens: 256,
    backgroundMemoryMode: 'sleep-60s',
    compactThreshold: 0.75,
    preferredDevice: 'auto',
  },
  mid: {
    llmModelId: DEFAULT_MODEL_ID,
    llmDtype: 'q4f16',
    contextBudgetTokens: 3072,
    keepRecentMessages: 12,
    maxNewTokens: 512,
    backgroundMemoryMode: 'keep-alive',
    compactThreshold: 0.75,
    preferredDevice: 'auto',
  },
  high: {
    llmModelId: DEFAULT_MODEL_ID,
    llmDtype: 'q4f16',
    contextBudgetTokens: 4096,
    keepRecentMessages: 16,
    maxNewTokens: 512,
    backgroundMemoryMode: 'keep-alive',
    compactThreshold: 0.75,
    preferredDevice: 'auto',
  },
}

export function getDeviceDefaults(resources: DeviceResources = readDeviceResources()): DeviceDefaults {
  return { ...DEVICE_DEFAULTS[resolveDeviceTier(resources)] }
}

/**
 * Backwards-compatible helper used by tests and simple callers that only know
 * whether the device is mobile. Full apps should use `getDeviceDefaults()`.
 */
export function getDefaultModelForDevice(mobile = isMobileDevice()): DeviceDefaults {
  return getDeviceDefaults({
    mobile,
    deviceMemoryGb: null,
    cores: null,
    hasWebGpu: true,
  })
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
  privacyBlurBackground: boolean
  privacyInternalKeyboard: boolean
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
  privacyBlurBackground: true,
  privacyInternalKeyboard: false,
  onboardingCompleted: false,
  modelCacheMarkers: {},
}

const STORAGE_KEY = 'offline-ai-companion:prefs:v1'
const API_KEY_STORAGE_KEY = 'offline-ai-companion:api-key:v1'
const API_KEY_DB_NAME = 'offline-ai-companion-secrets'
const API_KEY_DB_VERSION = 1
const API_KEY_RECORD_ID = 'api-key'
const API_KEY_MASTER_KEY_ID = 'master-key'
const API_KEY_AAD = 'offline-ai-companion:api-key:v1'

type ApiKeySecretRecord =
  | {
      id: typeof API_KEY_RECORD_ID
      iv: Uint8Array
      ciphertext: ArrayBuffer
    }
  | {
      id: typeof API_KEY_MASTER_KEY_ID
      key: CryptoKey
    }

class ApiKeySecretDB extends Dexie {
  secrets!: Table<ApiKeySecretRecord, string>

  constructor() {
    super(API_KEY_DB_NAME)
    this.version(API_KEY_DB_VERSION).stores({ secrets: 'id' })
  }
}

const apiKeySecretDb = new ApiKeySecretDB()
let apiKeyCache: string | null = null
let apiKeyOperationQueue: Promise<void> = Promise.resolve()

function runApiKeyOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = apiKeyOperationQueue.then(operation, operation)
  apiKeyOperationQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function requireWebCrypto(): Crypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('La protezione della API key richiede HTTPS o localhost.')
  }
  return crypto
}

function readLegacyApiKey(): string {
  try {
    if (typeof localStorage === 'undefined') return ''
    return localStorage.getItem(API_KEY_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function removeLegacyApiKey(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(API_KEY_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

async function getOrCreateApiKeyMasterKey(): Promise<CryptoKey> {
  const webCrypto = requireWebCrypto()
  const existing = await apiKeySecretDb.secrets.get(API_KEY_MASTER_KEY_ID)
  if (existing?.id === API_KEY_MASTER_KEY_ID) return existing.key

  const key = await webCrypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  await apiKeySecretDb.secrets.put({ id: API_KEY_MASTER_KEY_ID, key })
  return key
}

async function encryptApiKey(apiKey: string, key: CryptoKey): Promise<ApiKeySecretRecord> {
  const webCrypto = requireWebCrypto()
  const iv = webCrypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(API_KEY_AAD),
      tagLength: 128,
    },
    key,
    new TextEncoder().encode(apiKey),
  )
  return { id: API_KEY_RECORD_ID, iv, ciphertext }
}

async function decryptApiKey(record: ApiKeySecretRecord, key: CryptoKey): Promise<string> {
  if (record.id !== API_KEY_RECORD_ID) throw new Error('Record API key non valido.')
  const webCrypto = requireWebCrypto()
  const plaintext = await webCrypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(record.iv),
      additionalData: new TextEncoder().encode(API_KEY_AAD),
      tagLength: 128,
    },
    key,
    record.ciphertext,
  )
  return new TextDecoder().decode(plaintext)
}

export function loadApiKey(): Promise<string> {
  return runApiKeyOperation(async () => {
    if (apiKeyCache !== null) return apiKeyCache

    const record = await apiKeySecretDb.secrets.get(API_KEY_RECORD_ID)
    if (record?.id === API_KEY_RECORD_ID) {
      const masterKeyRecord = await apiKeySecretDb.secrets.get(API_KEY_MASTER_KEY_ID)
      if (masterKeyRecord?.id !== API_KEY_MASTER_KEY_ID) {
        throw new Error('La chiave di protezione della API key non è disponibile.')
      }
      const apiKey = await decryptApiKey(record, masterKeyRecord.key)
      removeLegacyApiKey()
      apiKeyCache = apiKey
      return apiKey
    }

    const legacyApiKey = readLegacyApiKey().trim()
    if (!legacyApiKey) {
      apiKeyCache = ''
      return apiKeyCache
    }

    const masterKey = await getOrCreateApiKeyMasterKey()
    const encrypted = await encryptApiKey(legacyApiKey, masterKey)
    await apiKeySecretDb.secrets.put(encrypted)
    removeLegacyApiKey()
    apiKeyCache = legacyApiKey
    return apiKeyCache
  })
}

export function saveApiKey(apiKey: string): Promise<void> {
  return runApiKeyOperation(async () => {
    const trimmed = apiKey.trim()
    if (!trimmed) {
      await apiKeySecretDb.secrets.delete(API_KEY_RECORD_ID)
      await apiKeySecretDb.secrets.delete(API_KEY_MASTER_KEY_ID)
      removeLegacyApiKey()
      apiKeyCache = null
      return
    }

    const masterKey = await getOrCreateApiKeyMasterKey()
    const encrypted = await encryptApiKey(trimmed, masterKey)
    await apiKeySecretDb.secrets.put(encrypted)
    removeLegacyApiKey()
    apiKeyCache = trimmed
  })
}

export function clearApiKeyMemoryCache(): void {
  apiKeyCache = null
}

export function clearApiKey(): Promise<void> {
  return runApiKeyOperation(async () => {
    await apiKeySecretDb.secrets.delete(API_KEY_RECORD_ID)
    await apiKeySecretDb.secrets.delete(API_KEY_MASTER_KEY_ID)
    removeLegacyApiKey()
    apiKeyCache = null
  })
}

export function loadPreferences(): UserPreferences {
  const deviceDefaults = getDeviceDefaults()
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

export function clearPreferencesStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

/**
 * Factory reset. Uses resource-aware defaults and lets callers preserve the
 * state that must survive a reset (onboarding, chosen model, encrypted API key
 * config, cache markers, active character) so it never triggers a re-download.
 */
export function resetPreferences(preserve: Partial<UserPreferences> = {}): UserPreferences {
  const fresh: UserPreferences = {
    ...DEFAULT_PREFERENCES,
    ...getDeviceDefaults(),
    ...preserve,
  }
  savePreferences(fresh)
  return fresh
}
