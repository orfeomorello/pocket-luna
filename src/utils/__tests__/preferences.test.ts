import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CURRENT_PREFS_VERSION,
  DEFAULT_MODEL_ID,
  DEFAULT_PREFERENCES,
  clearApiKey,
  getDefaultModelForDevice,
  getDeviceDefaults,
  loadApiKey,
  loadPreferences,
  resetPreferences,
  resolveDeviceTier,
  saveApiKey,
  savePreferences,
} from '../preferences'

function mockStorage(initial?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial ?? {}))
  ;(globalThis as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
    clear: () => store.clear(),
    key: () => null,
    length: store.size,
  }
  return store
}

function readSecretStore(): Promise<Array<{
  id: string
  iv?: Uint8Array
  ciphertext?: ArrayBuffer
  key?: CryptoKey
}>> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('offline-ai-companion-secrets')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('secrets', 'readonly')
      const getAll = transaction.objectStore('secrets').getAll()
      getAll.onerror = () => reject(getAll.error)
      getAll.onsuccess = () => {
        db.close()
        resolve(getAll.result)
      }
    }
  })
}

describe('Preferences defaults & migrations', () => {
  const origNav = globalThis.navigator

  beforeEach(async () => {
    await clearApiKey()
  })

  afterEach(async () => {
    await clearApiKey()
    delete (globalThis as { localStorage?: Storage }).localStorage
    Object.defineProperty(globalThis, 'navigator', { value: origNav, configurable: true })
  })

  it('defaults to onnx-community/gemma-4-E2B-it-ONNX q4f16 (4-bit) for mobile and desktop, with 60s background sleep on mobile', () => {
    const mob = getDefaultModelForDevice(true)
    expect(mob.llmModelId).toBe(DEFAULT_MODEL_ID)
    expect(mob.llmDtype).toBe('q4f16')
    expect(mob.contextBudgetTokens).toBe(2048)
    expect(mob.backgroundMemoryMode).toBe('sleep-60s')

    const desk = getDefaultModelForDevice(false)
    expect(desk.llmModelId).toBe(DEFAULT_MODEL_ID)
    expect(desk.llmDtype).toBe('q4f16')
    expect(desk.contextBudgetTokens).toBe(4096)
    expect(desk.backgroundMemoryMode).toBe('keep-alive')
  })

  it('classifies device tiers from RAM, cores and mobile flag', () => {
    const base = { mobile: false, deviceMemoryGb: null, cores: null, hasWebGpu: true }
    expect(resolveDeviceTier({ ...base, mobile: true, deviceMemoryGb: 4 })).toBe('low')
    expect(resolveDeviceTier({ ...base, mobile: true, deviceMemoryGb: 8 })).toBe('mid')
    expect(resolveDeviceTier({ ...base, deviceMemoryGb: 2 })).toBe('low')
    expect(resolveDeviceTier({ ...base, deviceMemoryGb: 8 })).toBe('mid')
    expect(resolveDeviceTier({ ...base, deviceMemoryGb: 16, cores: 8 })).toBe('high')
    expect(resolveDeviceTier({ ...base, deviceMemoryGb: 16, cores: 4 })).toBe('mid')
    expect(resolveDeviceTier(base)).toBe('high')
  })

  it('scales context budget, recent messages and reply length with the device tier', () => {
    const low = getDeviceDefaults({
      mobile: true,
      deviceMemoryGb: 2,
      cores: 4,
      hasWebGpu: false,
    })
    const high = getDeviceDefaults({
      mobile: false,
      deviceMemoryGb: 32,
      cores: 16,
      hasWebGpu: true,
    })
    expect(low.contextBudgetTokens).toBe(2048)
    expect(low.keepRecentMessages).toBe(6)
    expect(low.maxNewTokens).toBe(256)
    expect(low.backgroundMemoryMode).toBe('sleep-60s')
    expect(high.contextBudgetTokens).toBe(4096)
    expect(high.keepRecentMessages).toBe(16)
    expect(high.maxNewTokens).toBe(512)
  })

  it('applies resource-aware defaults on a fresh install', () => {
    mockStorage()
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Mozilla/5.0 (Linux; Android 13)', deviceMemory: 2, hardwareConcurrency: 4 },
      configurable: true,
    })
    const loaded = loadPreferences()
    expect(loaded.contextBudgetTokens).toBe(2048)
    expect(loaded.keepRecentMessages).toBe(6)
    expect(loaded.maxNewTokens).toBe(256)
    expect(loaded.backgroundMemoryMode).toBe('sleep-60s')
  })

  it('resetPreferences applies resource defaults and keeps preserved identity fields', () => {
    mockStorage()
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Mozilla/5.0 (Linux; Android 13)', deviceMemory: 2, hardwareConcurrency: 4 },
      configurable: true,
    })
    const next = resetPreferences({
      onboardingCompleted: true,
      llmModelId: 'custom-model',
    })
    expect(next.contextBudgetTokens).toBe(2048)
    expect(next.keepRecentMessages).toBe(6)
    expect(next.onboardingCompleted).toBe(true)
    expect(next.llmModelId).toBe('custom-model')
    expect(loadPreferences().contextBudgetTokens).toBe(2048)
  })

  it('auto-migrates legacy v1-v8 prefs onto Gemma 4 E2B-IT 4-bit (q4f16) with Gallery defaults', () => {
    mockStorage({
      'offline-ai-companion:prefs:v1': JSON.stringify({
        prefsVersion: 8,
        llmModelId: 'onnx-community/gemma-4-E2B-it-qat-mobile-ONNX',
        llmDtype: 'q2f16',
        voice: 'lorenzo',
      }),
    })

    const loaded = loadPreferences()
    expect(loaded.prefsVersion).toBe(CURRENT_PREFS_VERSION)
    expect(loaded.llmModelId).toBe(DEFAULT_MODEL_ID)
    expect(loaded.llmDtype).toBe('q4f16')
    expect(loaded.temperature).toBe(1.0)
    expect(loaded.topP).toBe(0.95)
    expect(loaded.topK).toBe(64)
    expect(loaded.maxNewTokens).toBe(512)
    expect(loaded.thinkingEnabled).toBe(false)
    expect(loaded.voice).toBe('lorenzo')
  })

  it('resets legacy preferredDevice wasm onto auto + Gemma 4 E2B-IT q4f16 on migration', () => {
    mockStorage({
      'offline-ai-companion:prefs:v1': JSON.stringify({
        prefsVersion: 3,
        preferredDevice: 'wasm',
        llmModelId: 'onnx-community/gemma-3-270m-it-ONNX',
      }),
    })

    const loaded = loadPreferences()
    expect(loaded.prefsVersion).toBe(CURRENT_PREFS_VERSION)
    expect(loaded.preferredDevice).toBe('auto')
    expect(loaded.llmModelId).toBe(DEFAULT_MODEL_ID)
    expect(loaded.llmDtype).toBe('q4f16')
    expect(loaded.memoryEnabled).toBe(false)
    expect(loaded.showTranscripts).toBe(false)
  })

  it('preserves explicit user backgroundMemoryMode across reloads', () => {
    mockStorage({
      'offline-ai-companion:prefs:v1': JSON.stringify({
        prefsVersion: CURRENT_PREFS_VERSION,
        backgroundMemoryMode: 'sleep-immediate',
      }),
    })

    const loaded = loadPreferences()
    expect(loaded.backgroundMemoryMode).toBe('sleep-immediate')
    expect(loaded.contextCompressionEnabled).toBe(true)
  })

  it('persists explicit contextCompressionEnabled toggle for A/B performance testing', () => {
    mockStorage({
      'offline-ai-companion:prefs:v1': JSON.stringify({
        prefsVersion: CURRENT_PREFS_VERSION,
        contextCompressionEnabled: false,
      }),
    })

    const loaded = loadPreferences()
    expect(loaded.contextCompressionEnabled).toBe(false)
  })

  it('keeps the optional internal keyboard disabled by default and for existing preferences', () => {
    mockStorage()
    expect(DEFAULT_PREFERENCES.privacyInternalKeyboard).toBe(false)
    expect(loadPreferences().privacyInternalKeyboard).toBe(false)

    mockStorage({
      'offline-ai-companion:prefs:v1': JSON.stringify({
        prefsVersion: CURRENT_PREFS_VERSION,
        privacyBlurBackground: false,
      }),
    })
    expect(loadPreferences().privacyInternalKeyboard).toBe(false)
  })

  it('persists an explicitly enabled internal keyboard across reloads', () => {
    mockStorage()
    const prefs = { ...loadPreferences(), privacyInternalKeyboard: true }
    savePreferences(prefs)
    expect(loadPreferences().privacyInternalKeyboard).toBe(true)
  })

  it('stores external API key encrypted and separately from UserPreferences, defaulting to browser provider', async () => {
    mockStorage()
    const loaded = loadPreferences()
    expect(loaded.llmProvider).toBe('browser')
    expect(await loadApiKey()).toBe('')

    await saveApiKey('  sk-secret-123  ')
    expect(await loadApiKey()).toBe('sk-secret-123')
    expect(localStorage.getItem('offline-ai-companion:api-key:v1')).toBeNull()
    expect(JSON.stringify(loadPreferences())).not.toContain('sk-secret-123')

    const records = await readSecretStore()
    const masterKey = records.find((record) => record.id === 'master-key')?.key
    const encrypted = records.find((record) => record.id === 'api-key')
    expect(masterKey?.extractable).toBe(false)
    expect(encrypted?.ciphertext).toBeInstanceOf(ArrayBuffer)
    expect(JSON.stringify(Array.from(new Uint8Array(encrypted!.ciphertext!)))).not.toContain('sk-secret-123')

    await clearApiKey()
    expect(await loadApiKey()).toBe('')
  })

  it('migrates a legacy plaintext API key into encrypted storage and removes the plaintext copy', async () => {
    mockStorage({ 'offline-ai-companion:api-key:v1': '  sk-legacy-456  ' })

    expect(await loadApiKey()).toBe('sk-legacy-456')
    expect(localStorage.getItem('offline-ai-companion:api-key:v1')).toBeNull()
    expect(await loadApiKey()).toBe('sk-legacy-456')
  })
})
