import { useEffect, useState } from 'preact/hooks'
import type { ComponentDescriptor, ComponentId } from '../ai/componentManager'
import type { ContextBudget } from '../ai/context/types'
import type { LlmGenStats } from '../ai/llm'
import {
  normalizeApiBaseUrl,
  testOpenAiConnection,
  type ApiConnectionTestResult,
} from '../ai/openaiClient'
import { t, type Language } from '../utils/i18n'
import {
  clearAppPinUnlockedSession,
  disableAppPin,
  loadAppPin,
  setAppPin,
  updateAppPinAutoLock,
  type AppPinRecord,
} from '../utils/appPin'
import {
  API_PRESETS,
  getDeviceDefaults,
  loadApiKey,
  readDeviceResources,
  resolveDeviceTier,
  saveApiKey,
  type ApiPreset,
  type DeviceResources,
  type BackgroundMemoryMode,
  type CharacterEngineType,
  type LlmDtype,
  type LlmProvider,
  type PreferredDevice,
  type ThemeMode,
  type UserPreferences,
  type VoiceId,
  type VoiceReplyMode,
} from '../utils/preferences'
import type { DeviceCapabilities, StorageEstimateInfo } from '../utils/storage'
import { formatBytes } from '../utils/storage'
import { ComponentsPanel } from './ComponentsPanel'
import { MusicPanel } from './MusicPanel'

export type SettingsTab = 'base' | 'components' | 'privacy' | 'advanced' | 'model'
export type ChatEncryptionStatus = 'pending' | 'active' | 'error'

export interface PrivacyDataStats {
  messages: number
  summaries: number
  audioBlobs: number
  memoryFacts: number
}

interface SettingsDrawerProps {
  open: boolean
  initialTab?: SettingsTab
  prefs: UserPreferences
  components: ComponentDescriptor[]
  storage: StorageEstimateInfo
  persisted: boolean
  privacyStats: PrivacyDataStats
  chatEncryptionStatus: ChatEncryptionStatus
  capabilities: DeviceCapabilities | null
  cacheEpoch: number
  activeDevice: 'webgpu' | 'wasm'
  lastGenStats: LlmGenStats | null
  contextBudget?: ContextBudget | null
  llmReady?: boolean
  isModelSleeping?: boolean
  onSleepModel?: () => void
  onWakeModel?: () => void
  onClose: () => void
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void
  /** Reply-token cap actually in use after the GPU guard adapts it. */
  effectiveMaxNewTokens: number
  onResetPrefs: () => void
  onOpenCharacter: () => void
  onOpenMemory: () => void
  onDownloadComponent: (id: ComponentId) => void
  onDownloadAllComponents: () => void
  onRemoveComponent: (id: ComponentId) => void
  onDisposeCache: () => void
  onRebuildSummary: () => void
  onReloadModel: () => void
  onExportAll: () => void
  onImportAll: (file: File) => void
  onDeleteChat: () => void
  onClearAll: () => void
  onLockNow?: () => void
}

interface PrivacyProtectionPanelProps {
  language: Language
  blurEnabled: boolean
  internalKeyboardEnabled: boolean
  onBlurChange: (enabled: boolean) => void
  onInternalKeyboardChange: (enabled: boolean) => void
  onLockNow: () => void
}

function PrivacyProtectionPanel({
  language,
  blurEnabled,
  internalKeyboardEnabled,
  onBlurChange,
  onInternalKeyboardChange,
  onLockNow,
}: PrivacyProtectionPanelProps) {
  const [record, setRecord] = useState<AppPinRecord | null>(() => loadAppPin())
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [currentPin, setCurrentPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const activate = async () => {
    setMessage('')
    if (!/^\d{6,12}$/.test(newPin)) {
      setMessage(t(language, 'settings.privacy.pinInvalid'))
      return
    }
    if (newPin !== confirmPin) {
      setMessage(t(language, 'settings.privacy.pinMismatch'))
      return
    }
    setBusy(true)
    try {
      await setAppPin(newPin, record?.autoLockMinutes ?? 5)
      onLockNow()
    } catch {
      setMessage(t(language, 'settings.privacy.pinError'))
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setMessage('')
    setBusy(true)
    try {
      if (await disableAppPin(currentPin)) {
        setRecord(null)
        setCurrentPin('')
      } else {
        setMessage(t(language, 'settings.privacy.pinWrong'))
      }
    } catch {
      setMessage(t(language, 'settings.privacy.pinError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div class="card-item">
        <div class="row-between">
          <strong>{t(language, 'settings.privacy.blurTitle')}</strong>
          <button
            type="button"
            class="pill-btn"
            onClick={() => onBlurChange(!blurEnabled)}
            aria-pressed={blurEnabled}
          >
            {t(language, blurEnabled ? 'settings.privacy.enabled' : 'settings.privacy.disabled')}
          </button>
        </div>
        <div style={{ marginTop: '8px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          {t(language, 'settings.privacy.blurBody')}
        </div>
      </div>

      <div class="card-item">
        <div class="row-between">
          <strong>{t(language, 'settings.privacy.keyboardTitle')}</strong>
          <button
            type="button"
            class="pill-btn"
            onClick={() => onInternalKeyboardChange(!internalKeyboardEnabled)}
            aria-pressed={internalKeyboardEnabled}
          >
            {t(language, internalKeyboardEnabled ? 'settings.privacy.enabled' : 'settings.privacy.disabled')}
          </button>
        </div>
        <div style={{ marginTop: '8px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          {t(language, 'settings.privacy.keyboardBody')}
        </div>
      </div>

      <div class="card-item">
        <div class="row-between">
          <strong>{t(language, 'settings.privacy.pinTitle')}</strong>
          <span style={{ color: record ? 'var(--success)' : 'var(--text-secondary)', fontSize: '0.82rem' }}>
            {t(language, record ? 'settings.privacy.pinOn' : 'settings.privacy.pinOff')}
          </span>
        </div>
        <div style={{ marginTop: '8px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          {t(language, 'settings.privacy.pinBody')}
        </div>

        {record ? (
          <>
            <div class="field-group" style={{ marginTop: '12px' }}>
              <label class="field-label" for="pin-auto-lock">{t(language, 'settings.privacy.pinAutoLock')}</label>
              <select
                id="pin-auto-lock"
                class="field-select"
                value={record.autoLockMinutes}
                onChange={(event) => {
                  const minutes = Number((event.target as HTMLSelectElement).value)
                  const next = { ...record, autoLockMinutes: minutes }
                  setRecord(next)
                  void updateAppPinAutoLock(next, minutes).catch(() => {
                    setRecord(record)
                    setMessage(t(language, 'settings.privacy.pinError'))
                  })
                }}
              >
                <option value={0}>{t(language, 'settings.privacy.pinImmediate')}</option>
                <option value={5}>{t(language, 'settings.privacy.pinMinutes', { count: 5 })}</option>
                <option value={15}>{t(language, 'settings.privacy.pinMinutes', { count: 15 })}</option>
              </select>
            </div>
            <div class="row-wrap" style={{ marginTop: '12px' }}>
              <button type="button" class="pill-btn accent" onClick={onLockNow}>
                {t(language, 'settings.privacy.pinLockNow')}
              </button>
            </div>
            <div class="field-group" style={{ marginTop: '12px' }}>
              <label class="field-label" for="current-pin">{t(language, 'settings.privacy.pinCurrent')}</label>
              <input
                id="current-pin"
                class="field-input"
                type="password"
                inputMode="numeric"
                autocomplete="current-password"
                maxLength={12}
                value={currentPin}
                onInput={(event) => setCurrentPin((event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 12))}
              />
            </div>
            <button type="button" class="pill-btn" style={{ color: 'var(--danger)' }} onClick={() => void disable()} disabled={busy || currentPin.length < 6}>
              {t(language, 'settings.privacy.pinDisable')}
            </button>
          </>
        ) : (
          <>
            <div class="field-group" style={{ marginTop: '12px' }}>
              <label class="field-label" for="new-pin">{t(language, 'settings.privacy.pinNew')}</label>
              <input
                id="new-pin"
                class="field-input"
                type="password"
                inputMode="numeric"
                autocomplete="new-password"
                maxLength={12}
                value={newPin}
                onInput={(event) => setNewPin((event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 12))}
              />
            </div>
            <div class="field-group">
              <label class="field-label" for="confirm-pin">{t(language, 'settings.privacy.pinConfirm')}</label>
              <input
                id="confirm-pin"
                class="field-input"
                type="password"
                inputMode="numeric"
                autocomplete="new-password"
                maxLength={12}
                value={confirmPin}
                onInput={(event) => setConfirmPin((event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 12))}
              />
            </div>
            <button type="button" class="pill-btn accent" onClick={() => void activate()} disabled={busy}>
              {t(language, 'settings.privacy.pinActivate')}
            </button>
          </>
        )}
        {message && <div class="app-pin-error" role="alert" style={{ marginTop: '10px' }}>{message}</div>}
      </div>
    </>
  )
}

/**
 * Range control with a local draft: dragging only updates the visible value,
 * and preferences are written once on release. Avoids a localStorage write
 * (and a full App re-render) on every pointer move.
 */
function CommitSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  onCommit,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display?: (value: number) => string
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    setDraft(value)
  }, [value])

  return (
    <div class="field-group" style={{ flex: 1 }}>
      <label class="field-label">
        {label} <span style={{ color: 'var(--accent-strong)' }}>{display ? display(draft) : draft}</span>
      </label>
      <input
        type="range"
        class="field-range"
        min={min}
        max={max}
        step={step}
        value={draft}
        onInput={(e) => setDraft(Number((e.target as HTMLInputElement).value))}
        onChange={(e) => onCommit(Number((e.target as HTMLInputElement).value))}
      />
    </div>
  )
}

function withCurrentOption(options: number[], current: number): number[] {
  return options.includes(current) ? options : [...options, current].sort((a, b) => a - b)
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  const {
    open,
    initialTab = 'base',
    prefs,
    components,
    storage,
    persisted,
    privacyStats,
    chatEncryptionStatus,
    capabilities,
    cacheEpoch,
    activeDevice,
    lastGenStats,
    contextBudget = null,
    llmReady = false,
    isModelSleeping = false,
    onSleepModel,
    onWakeModel,
    onClose,
    onUpdatePrefs,
    effectiveMaxNewTokens,
    onResetPrefs,
    onOpenCharacter,
    onOpenMemory,
    onDownloadComponent,
    onDownloadAllComponents,
    onRemoveComponent,
    onDisposeCache,
    onRebuildSummary,
    onReloadModel,
    onExportAll,
    onImportAll,
    onDeleteChat,
    onClearAll,
    onLockNow,
  } = props

  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const [draftProvider, setDraftProvider] = useState<LlmProvider>(prefs.llmProvider)
  const [draftPreset, setDraftPreset] = useState<ApiPreset>(prefs.apiPreset)
  const [draftBaseUrl, setDraftBaseUrl] = useState<string>(prefs.apiBaseUrl)
  const [draftApiModel, setDraftApiModel] = useState<string>(prefs.apiModel)
  const [apiKey, setApiKey] = useState('')
  const [apiKeyLoaded, setApiKeyLoaded] = useState(false)
  const [apiKeyStorageError, setApiKeyStorageError] = useState(false)
  const [savingApiKey, setSavingApiKey] = useState(false)
  const [showApiKey, setShowApiKey] = useState(false)
  const [testingApi, setTestingApi] = useState(false)
  const [apiTestResult, setApiTestResult] = useState<ApiConnectionTestResult | null>(null)
  const lang = prefs.language
  const isActiveApiMode = prefs.llmProvider === 'api'
  const isDraftApiMode = draftProvider === 'api'

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setTab(initialTab)
    setDraftProvider(prefs.llmProvider)
    setDraftPreset(prefs.apiPreset)
    setDraftBaseUrl(prefs.apiBaseUrl)
    setDraftApiModel(prefs.apiModel)
    setApiKeyStorageError(false)
    setApiKeyLoaded(false)
    setApiTestResult(null)
    void loadApiKey()
      .then((storedApiKey) => {
        if (!cancelled) {
          setApiKey(storedApiKey)
          setApiKeyLoaded(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setApiKey('')
          setApiKeyStorageError(true)
          setApiKeyLoaded(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, initialTab, prefs.llmProvider, prefs.apiPreset, prefs.apiBaseUrl, prefs.apiModel])

  if (!open) return null

  const handleApiKeyChange = (nextKey: string) => {
    setApiKey(nextKey)
    setApiTestResult(null)
  }

  const handlePresetChange = (preset: ApiPreset) => {
    const spec = API_PRESETS[preset]
    setDraftPreset(preset)
    setApiTestResult(null)
    if (preset !== 'custom') {
      setDraftBaseUrl(spec.baseUrl)
      setDraftApiModel(spec.defaultModel)
    }
  }

  const handleTestApiConnection = async () => {
    setTestingApi(true)
    setApiTestResult(null)
    try {
      const result = await testOpenAiConnection({
        baseUrl: draftBaseUrl,
        apiKey,
        model: draftApiModel,
      })
      setApiTestResult(result)
      // If user left model empty and server returned models, pre-fill the first detected one
      const firstDetected = result.models[0]
      if (result.ok && !draftApiModel.trim() && firstDetected) {
        setDraftApiModel(firstDetected)
      }
    } finally {
      setTestingApi(false)
    }
  }

  const normalizedActiveEndpoint = normalizeApiBaseUrl(prefs.apiBaseUrl)
  const normalizedDraftEndpoint = normalizeApiBaseUrl(draftBaseUrl)
  const canApplyApi = Boolean(normalizedDraftEndpoint && draftApiModel.trim())
  const activeModelDisplay = isActiveApiMode
    ? prefs.apiModel.trim() || '—'
    : prefs.llmModelId.includes('qat-mobile')
      ? `Gemma 4 E2B QAT Mobile (${prefs.llmDtype})`
      : `Gemma 4 E2B IT (${prefs.llmDtype})`
  // Resource-aware defaults: shown in Advanced so the user can apply them to an
  // existing profile without overwriting choices they made themselves.
  const deviceResources: DeviceResources = capabilities
    ? {
        mobile: capabilities.isMobile,
        deviceMemoryGb: capabilities.deviceMemoryGb,
        cores: capabilities.cores,
        hasWebGpu: capabilities.hasWebGPU,
      }
    : readDeviceResources()
  const deviceTier = resolveDeviceTier(deviceResources)
  const recommendedDefaults = getDeviceDefaults(deviceResources)
  const tierLabelKey =
    deviceTier === 'low'
      ? 'settings.adv.tier.low'
      : deviceTier === 'mid'
        ? 'settings.adv.tier.mid'
        : 'settings.adv.tier.high'
  const budgetOptions = withCurrentOption([1024, 2048, 3072, 4096], prefs.contextBudgetTokens)
  const recentOptions = withCurrentOption([4, 8, 12, 16, 20], prefs.keepRecentMessages)
  const maxTokenOptions = withCurrentOption(
    isDraftApiMode ? [128, 256, 512, 1024, 2048, 4096] : [128, 256, 512, 768, 1024],
    prefs.maxNewTokens,
  )

  const chatEncryptionText =
    chatEncryptionStatus === 'active'
      ? t(lang, 'settings.privacy.encryptionActive')
      : chatEncryptionStatus === 'error'
        ? t(lang, 'settings.privacy.encryptionError')
        : t(lang, 'settings.privacy.encryptionPending')
  const apiKeyPrivacyText = !apiKeyLoaded
    ? t(lang, 'settings.privacy.checking')
    : apiKeyStorageError
      ? t(lang, 'settings.privacy.apiKeyError')
      : apiKey
        ? t(lang, 'settings.privacy.apiKeyProtected')
        : t(lang, 'settings.privacy.apiKeyMissing')

  const handleApplyApi = async () => {
    setSavingApiKey(true)
    setApiKeyStorageError(false)
    try {
      await saveApiKey(apiKey)
      onUpdatePrefs({
        llmProvider: 'api',
        apiPreset: draftPreset,
        apiBaseUrl: normalizedDraftEndpoint,
        apiModel: draftApiModel.trim(),
      })
      onReloadModel()
    } catch {
      setApiKeyStorageError(true)
    } finally {
      setSavingApiKey(false)
    }
  }

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label={t(lang, 'settings.title')} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <h2>{t(lang, 'settings.title')}</h2>
          <button type="button" class="pill-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div class="tabs-row">
          <button type="button" class={`tab-btn${tab === 'base' ? ' active' : ''}`} onClick={() => setTab('base')}>
            {t(lang, 'settings.tab.base')}
          </button>
          <button type="button" class={`tab-btn${tab === 'components' ? ' active' : ''}`} onClick={() => setTab('components')}>
            {t(lang, 'settings.tab.components')}
          </button>
          <button type="button" class={`tab-btn${tab === 'privacy' ? ' active' : ''}`} onClick={() => setTab('privacy')}>
            {t(lang, 'settings.tab.privacy')}
          </button>
          <button type="button" class={`tab-btn${tab === 'advanced' ? ' active' : ''}`} onClick={() => setTab('advanced')}>
            {t(lang, 'settings.tab.advanced')}
          </button>
          <button type="button" class={`tab-btn${tab === 'model' ? ' active' : ''}`} onClick={() => setTab('model')}>
            {t(lang, 'settings.tab.model')}
          </button>
        </div>

        <div class="modal-body">
          {tab === 'base' && (
            <>
              <div class="row-between card-item">
                <span>{t(lang, 'settings.character')}</span>
                <button type="button" class="pill-btn accent" onClick={onOpenCharacter}>
                  {t(lang, 'settings.manageCharacter')}
                </button>
              </div>

              <div class="field-group">
                <label class="field-label">{t(lang, 'settings.voice')}</label>
                <select
                  class="field-select"
                  value={prefs.voice}
                  onChange={(e) => onUpdatePrefs({ voice: (e.target as HTMLSelectElement).value as VoiceId })}
                >
                  <option value="chiara">Chiara (Femminile)</option>
                  <option value="lorenzo">Lorenzo (Maschile)</option>
                </select>
              </div>

              <div class="field-group">
                <label class="field-label">{t(lang, 'settings.voiceReplyMode')}</label>
                <select
                  class="field-select"
                  value={prefs.voiceReplyMode}
                  onChange={(e) =>
                    onUpdatePrefs({ voiceReplyMode: (e.target as HTMLSelectElement).value as VoiceReplyMode })
                  }
                >
                  <option value="on-voice">{t(lang, 'settings.voiceReplyMode.on-voice')}</option>
                  <option value="always">{t(lang, 'settings.voiceReplyMode.always')}</option>
                  <option value="off">{t(lang, 'settings.voiceReplyMode.off')}</option>
                </select>
              </div>

              <label class="row-between card-item" style={{ cursor: 'pointer' }}>
                <span>{t(lang, 'settings.autoPlayVoiceReplies')}</span>
                <input
                  type="checkbox"
                  checked={prefs.autoPlayVoiceReplies}
                  onChange={(e) => onUpdatePrefs({ autoPlayVoiceReplies: (e.target as HTMLInputElement).checked })}
                />
              </label>

              <div class="row-wrap">
                <CommitSlider
                  label={t(lang, 'settings.volume')}
                  value={prefs.volume}
                  min={0}
                  max={1}
                  step={0.05}
                  display={(v) => `${Math.round(v * 100)}%`}
                  onCommit={(volume) => onUpdatePrefs({ volume })}
                />
                <CommitSlider
                  label={t(lang, 'settings.speed')}
                  value={prefs.speed}
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  display={(v) => `${v.toFixed(2)}×`}
                  onCommit={(speed) => onUpdatePrefs({ speed })}
                />
              </div>

              <div class="field-group music-settings-group">
                <MusicPanel
                  language={lang}
                  variant="section"
                  onEnabledChange={(musicEnabled) => onUpdatePrefs({ musicEnabled })}
                />
              </div>

              <div class="row-wrap">
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.theme')}</label>
                  <select
                    class="field-select"
                    value={prefs.theme}
                    onChange={(e) => onUpdatePrefs({ theme: (e.target as HTMLSelectElement).value as ThemeMode })}
                  >
                    <option value="auto">{t(lang, 'settings.theme.auto')}</option>
                    <option value="light">{t(lang, 'settings.theme.light')}</option>
                    <option value="dark">{t(lang, 'settings.theme.dark')}</option>
                  </select>
                </div>

                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.language')}</label>
                  <select
                    class="field-select"
                    value={prefs.language}
                    onChange={(e) => onUpdatePrefs({ language: (e.target as HTMLSelectElement).value as Language })}
                  >
                    <option value="it">Italiano</option>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                  </select>
                </div>
              </div>

              {!isActiveApiMode && (
                <div class="card-item">
                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.bgMemory')}</label>
                    <select
                      class="field-select"
                      value={prefs.backgroundMemoryMode}
                      onChange={(e) =>
                        onUpdatePrefs({
                          backgroundMemoryMode: (e.target as HTMLSelectElement)
                            .value as BackgroundMemoryMode,
                        })
                      }
                    >
                      <option value="sleep-immediate">{t(lang, 'settings.bgMemory.sleep-immediate')}</option>
                      <option value="sleep-60s">{t(lang, 'settings.bgMemory.sleep-60s')}</option>
                      <option value="sleep-3m">{t(lang, 'settings.bgMemory.sleep-3m')}</option>
                      <option value="keep-alive">{t(lang, 'settings.bgMemory.keep-alive')}</option>
                    </select>
                  </div>
                  {llmReady && onSleepModel ? (
                    <button type="button" class="pill-btn" onClick={onSleepModel}>
                      {t(lang, 'settings.bgMemory.sleepNow')}
                    </button>
                  ) : isModelSleeping && onWakeModel ? (
                    <button type="button" class="pill-btn accent" onClick={onWakeModel}>
                      {t(lang, 'settings.bgMemory.wakeNow')}
                    </button>
                  ) : null}
                </div>
              )}

              <div class="card-item">
                <label class="row-between" style={{ cursor: 'pointer' }}>
                  <span>{t(lang, 'settings.contextCompression')}</span>
                  <input
                    type="checkbox"
                    checked={prefs.contextCompressionEnabled}
                    onChange={(e) =>
                      onUpdatePrefs({
                        contextCompressionEnabled: (e.target as HTMLInputElement).checked,
                      })
                    }
                  />
                </label>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                  {t(lang, 'settings.contextCompressionHint')}
                </div>
              </div>

              <div class="card-item">
                <label class="row-between" style={{ cursor: 'pointer' }}>
                  <span>{t(lang, 'settings.memoryEnabled')}</span>
                  <input
                    type="checkbox"
                    checked={prefs.memoryEnabled}
                    onChange={(e) => onUpdatePrefs({ memoryEnabled: (e.target as HTMLInputElement).checked })}
                  />
                </label>
                <button type="button" class="pill-btn" onClick={onOpenMemory}>
                  {t(lang, 'settings.openMemory')}
                </button>
              </div>
            </>
          )}

          {tab === 'components' && (
            <ComponentsPanel
              components={components}
              storage={storage}
              persisted={persisted}
              language={lang}
              onDownload={onDownloadComponent}
              onDownloadAll={onDownloadAllComponents}
              onRemove={onRemoveComponent}
            />
          )}

          {tab === 'privacy' && (
            <>
              <div class="card-item">
                <strong>{t(lang, 'settings.privacy.protectionTitle')}</strong>
                <div class="row-between" style={{ marginTop: '8px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.chatEncryption')}</span>
                  <span style={{ color: chatEncryptionStatus === 'active' ? 'var(--success)' : chatEncryptionStatus === 'error' ? 'var(--danger)' : 'var(--warning)' }}>
                    {chatEncryptionText}
                  </span>
                </div>
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.apiKey')}</span>
                  <span style={{ color: apiKeyStorageError ? 'var(--danger)' : apiKey ? 'var(--success)' : 'var(--text-secondary)' }}>
                    {apiKeyPrivacyText}
                  </span>
                </div>
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.persistence')}</span>
                  <span style={{ color: persisted ? 'var(--success)' : 'var(--warning)' }}>
                    {persisted ? t(lang, 'settings.privacy.persisted') : t(lang, 'settings.privacy.notPersisted')}
                  </span>
                </div>
              </div>

              <PrivacyProtectionPanel
                language={lang}
                blurEnabled={prefs.privacyBlurBackground}
                internalKeyboardEnabled={prefs.privacyInternalKeyboard}
                onBlurChange={(enabled) => onUpdatePrefs({ privacyBlurBackground: enabled })}
                onInternalKeyboardChange={(enabled) => onUpdatePrefs({ privacyInternalKeyboard: enabled })}
                onLockNow={() => {
                  if (onLockNow) {
                    onLockNow()
                    return
                  }
                  clearAppPinUnlockedSession()
                  window.location.reload()
                }}
              />

              <div class="card-item">
                <strong>{t(lang, 'settings.privacy.dataTitle')}</strong>
                {storage.supported && (
                  <div class="row-between" style={{ marginTop: '8px', fontSize: '0.84rem' }}>
                    <span>{t(lang, 'settings.privacy.storageUsage')}</span>
                    <span>{formatBytes(storage.usage)} / {formatBytes(storage.quota)}</span>
                  </div>
                )}
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.messages')}</span>
                  <span>{privacyStats.messages}</span>
                </div>
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.summaries')}</span>
                  <span>{privacyStats.summaries}</span>
                </div>
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.audio')}</span>
                  <span>{privacyStats.audioBlobs}</span>
                </div>
                <div class="row-between" style={{ marginTop: '6px', fontSize: '0.84rem' }}>
                  <span>{t(lang, 'settings.privacy.memoryFacts')}</span>
                  <span>{privacyStats.memoryFacts}</span>
                </div>
              </div>

              <div class="card-item">
                <strong>{t(lang, 'settings.privacy.actionsTitle')}</strong>
                <div class="row-wrap" style={{ marginTop: '8px' }}>
                  <button type="button" class="pill-btn accent" onClick={onExportAll}>
                    {t(lang, 'settings.privacy.exportAll')}
                  </button>
                  <label class="pill-btn" style={{ cursor: 'pointer' }}>
                    {t(lang, 'settings.privacy.importAll')}
                    <input
                      type="file"
                      accept="application/json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const input = e.target as HTMLInputElement
                        const file = input.files?.[0]
                        input.value = ''
                        if (file && window.confirm(t(lang, 'settings.privacy.importConfirm'))) {
                          onImportAll(file)
                        }
                      }}
                    />
                  </label>
                  <button type="button" class="pill-btn" onClick={onDeleteChat}>
                    {t(lang, 'settings.privacy.deleteChat')}
                  </button>
                  <button
                    type="button"
                    class="pill-btn"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      if (window.confirm(t(lang, 'settings.privacy.clearAllConfirm'))) {
                        onClearAll()
                      }
                    }}
                  >
                    {t(lang, 'settings.privacy.clearAll')}
                  </button>
                </div>
                <div style={{ marginTop: '8px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  {t(lang, 'settings.privacy.exportHint')}
                </div>
              </div>

              <div class="card-item" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <strong>{t(lang, 'settings.privacy.limitsTitle')}</strong>
                <div>{t(lang, 'settings.privacy.limitsBody')}</div>
              </div>

              <div class="card-item" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <strong>{t(lang, 'settings.disclaimerTitle')}</strong>
                <div>{t(lang, 'settings.disclaimerBody')}</div>
              </div>
            </>
          )}

          {tab === 'advanced' && (
            <>
              <div class="card-item">
                <strong>{t(lang, 'settings.adv.deviceProfile')}</strong>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {t(lang, 'settings.adv.deviceProfileBody', {
                    tier: t(lang, tierLabelKey),
                    ram: deviceResources.deviceMemoryGb ?? '?',
                    cores: deviceResources.cores ?? '?',
                  })}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  {t(lang, 'settings.adv.recommendedBody', {
                    budget: recommendedDefaults.contextBudgetTokens,
                    recent: recommendedDefaults.keepRecentMessages,
                    max: recommendedDefaults.maxNewTokens,
                  })}
                </div>
                <div class="row-wrap">
                  <button
                    type="button"
                    class="pill-btn"
                    onClick={() => onUpdatePrefs({ ...recommendedDefaults })}
                  >
                    {t(lang, 'settings.adv.applyRecommended')}
                  </button>
                  <button
                    type="button"
                    class="pill-btn"
                    title={t(lang, 'settings.adv.resetHint')}
                    onClick={() => {
                      if (window.confirm(t(lang, 'settings.adv.resetConfirm'))) onResetPrefs()
                    }}
                  >
                    {t(lang, 'settings.adv.resetAll')}
                  </button>
                </div>
              </div>

              {!isDraftApiMode && (
                <details class="settings-section" open>
                  <summary>{t(lang, 'settings.adv.section.context')}</summary>
                  <div class="row-wrap">
                    <div class="field-group" style={{ flex: 1 }}>
                      <label class="field-label">{t(lang, 'settings.adv.budget')}</label>
                      <select
                        class="field-select"
                        value={prefs.contextBudgetTokens}
                        onChange={(e) =>
                          onUpdatePrefs({ contextBudgetTokens: Number((e.target as HTMLSelectElement).value) })
                        }
                      >
                        {budgetOptions.map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div class="field-group" style={{ flex: 1 }}>
                      <label class="field-label">{t(lang, 'settings.adv.keepRecent')}</label>
                      <select
                        class="field-select"
                        value={prefs.keepRecentMessages}
                        onChange={(e) =>
                          onUpdatePrefs({ keepRecentMessages: Number((e.target as HTMLSelectElement).value) })
                        }
                      >
                        {recentOptions.map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </details>
              )}

              <details class="settings-section">
                <summary>{t(lang, 'settings.adv.section.character')}</summary>
                <div class="field-group">
                  <label class="field-label">{t(lang, 'settings.adv.characterEngine')}</label>
                  <select
                    class="field-select"
                    value={prefs.characterEngine}
                    onChange={(e) =>
                      onUpdatePrefs({ characterEngine: (e.target as HTMLSelectElement).value as CharacterEngineType })
                    }
                  >
                    <option value="iki">Iki (Default, MIT)</option>
                    <option value="livliv">livliv-dev/player (Secondary)</option>
                  </select>
                  {prefs.characterEngine === 'livliv' && (
                    <div style={{ fontSize: '0.76rem', color: 'var(--warning)' }}>
                      {t(lang, 'settings.adv.livlivWarning')}
                    </div>
                  )}
                </div>
              </details>

              <div class="card-item" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                <div>
                  WebGPU: {capabilities?.hasWebGPU ? '✓' : '✗'} • WebGL2: {capabilities?.hasWebGL2 ? '✓' : '✗'} •
                  Cores: {capabilities?.cores ?? '?'}
                  {!isActiveApiMode ? ` • KV Epoch: #${cacheEpoch}` : ''}
                </div>
                <div class="row-wrap">
                  {!isActiveApiMode && (
                    <button type="button" class="pill-btn" onClick={onDisposeCache}>
                      {t(lang, 'settings.adv.disposeCache')}
                    </button>
                  )}
                  <button type="button" class="pill-btn" onClick={onRebuildSummary}>
                    {t(lang, 'settings.adv.rebuildSummary')}
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'model' && (
            <>
              <div class="card-item" style={{ fontSize: '0.85em', opacity: 0.94 }}>
                <div>
                  <strong>{t(lang, 'settings.model.activeModel')}:</strong> {activeModelDisplay}
                </div>
                <div>
                  <strong>{t(lang, 'settings.adv.runtimeStatus')}:</strong>{' '}
                  {isActiveApiMode
                    ? t(lang, 'settings.model.runtimeApi', { url: normalizedActiveEndpoint || '—' })
                    : activeDevice === 'webgpu'
                      ? 'WebGPU'
                      : 'WASM (CPU fallback)'}
                </div>
                {lastGenStats && (
                  <div>
                    <strong>{t(lang, 'settings.adv.lastSpeed')}:</strong>{' '}
                    {lastGenStats.tokensPerSec} tok/s · TTFT {(lastGenStats.ttftMs / 1000).toFixed(2)}s
                    {!isActiveApiMode ? ` · KV-cache ${lastGenStats.kvCacheHit ? 'hit' : 'miss'}` : ''}
                  </div>
                )}
                {contextBudget && (
                  <div>
                    <strong>
                      {t(lang, 'chat.contextUsage', {
                        percent: Math.min(100, Math.round(contextBudget.utilization * 100)),
                      })}
                    </strong>{' '}
                    ({contextBudget.totalTokens} / {contextBudget.totalBudget} tok)
                  </div>
                )}
              </div>

              <div class="field-group">
                <label class="field-label">{t(lang, 'settings.model.provider')}</label>
                <select
                  class="field-select"
                  value={draftProvider}
                  onChange={(e) => {
                    const next = (e.target as HTMLSelectElement).value as LlmProvider
                    setDraftProvider(next)
                    setApiTestResult(null)
                  }}
                >
                  <option value="browser">{t(lang, 'settings.model.provider.browser')}</option>
                  <option value="api">{t(lang, 'settings.model.provider.api')}</option>
                </select>
              </div>

              {!isDraftApiMode ? (
                <>
                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.adv.model')}</label>
                    <select
                      class="field-select"
                      value={prefs.llmModelId}
                      onChange={(e) => {
                        const nextModel = (e.target as HTMLSelectElement).value
                        const nextDtype: LlmDtype = nextModel.includes('qat-mobile')
                          ? 'q2f16'
                          : prefs.llmDtype === 'q2f16'
                            ? 'q4f16'
                            : prefs.llmDtype
                        onUpdatePrefs({ llmModelId: nextModel, llmDtype: nextDtype })
                      }}
                    >
                      <option value="onnx-community/gemma-4-E2B-it-ONNX">
                        Gemma 4 E2B IT 4-bit (~3.38 GB — Predefinito / Qualità Gallery)
                      </option>
                      <option value="onnx-community/gemma-4-E2B-it-qat-mobile-ONNX">
                        Gemma 4 E2B QAT Mobile 2-bit (~2.57 GB — Leggero / RAM ridotta)
                      </option>
                    </select>
                  </div>

                  <div class="row-wrap">
                    <div class="field-group" style={{ flex: 1 }}>
                      <label class="field-label">{t(lang, 'settings.adv.dtype')}</label>
                      <select
                        class="field-select"
                        value={prefs.llmDtype}
                        onChange={(e) => onUpdatePrefs({ llmDtype: (e.target as HTMLSelectElement).value as LlmDtype })}
                      >
                        {prefs.llmModelId.includes('qat-mobile') ? (
                          <option value="q2f16">q2f16 + fp16 vision (~2.57 GB)</option>
                        ) : (
                          <>
                            <option value="q4f16">q4f16 (WebGPU FP16, ~3.38 GB)</option>
                            <option value="q4">q4 (FP32 / WASM, ~3.93 GB)</option>
                          </>
                        )}
                      </select>
                    </div>

                    <div class="field-group" style={{ flex: 1 }}>
                      <label class="field-label">{t(lang, 'settings.adv.device')}</label>
                      <select
                        class="field-select"
                        value={prefs.preferredDevice}
                        onChange={(e) =>
                          onUpdatePrefs({ preferredDevice: (e.target as HTMLSelectElement).value as PreferredDevice })
                        }
                      >
                        <option value="auto">Auto ({capabilities?.hasWebGPU ? 'WebGPU' : 'WASM'})</option>
                        <option value="webgpu">WebGPU</option>
                        <option value="wasm">WASM</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <button
                      type="button"
                      class="pill-btn accent"
                      onClick={() => {
                        onUpdatePrefs({ llmProvider: 'browser' })
                        onReloadModel()
                      }}
                    >
                      {t(lang, 'settings.adv.applyModel')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div class="card-item" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    {t(lang, 'settings.model.apiInfo')}
                  </div>

                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.model.apiPreset')}</label>
                    <select
                      class="field-select"
                      value={draftPreset}
                      onChange={(e) => handlePresetChange((e.target as HTMLSelectElement).value as ApiPreset)}
                    >
                      <option value="ollama">{t(lang, 'settings.model.preset.ollama')}</option>
                      <option value="lmstudio">{t(lang, 'settings.model.preset.lmstudio')}</option>
                      <option value="openai">{t(lang, 'settings.model.preset.openai')}</option>
                      <option value="custom">{t(lang, 'settings.model.preset.custom')}</option>
                    </select>
                  </div>

                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.model.apiBaseUrl')}</label>
                    <input
                      type="url"
                      class="field-input"
                      placeholder="http://localhost:11434/v1"
                      value={draftBaseUrl}
                      onInput={(e) => {
                        setApiTestResult(null)
                        setDraftBaseUrl((e.target as HTMLInputElement).value)
                      }}
                    />
                  </div>

                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.model.apiKey')}</label>
                    <div class="row-wrap" style={{ flexWrap: 'nowrap' }}>
                      {showApiKey ? (
                        <input
                          type="text"
                          class="field-input"
                          autoComplete="off"
                          spellcheck={false}
                          placeholder={draftPreset === 'openai' ? 'sk-...' : '(opzionale)'}
                          value={apiKey}
                          onInput={(e) => handleApiKeyChange((e.target as HTMLInputElement).value)}
                        />
                      ) : (
                        <input
                          type="password"
                          class="field-input"
                          autoComplete="off"
                          placeholder={draftPreset === 'openai' ? 'sk-...' : '(opzionale)'}
                          value={apiKey}
                          onInput={(e) => handleApiKeyChange((e.target as HTMLInputElement).value)}
                        />
                      )}
                      <button
                        type="button"
                        class="pill-btn"
                        style={{ flexShrink: 0 }}
                        onClick={() => setShowApiKey((v) => !v)}
                      >
                        {showApiKey ? t(lang, 'settings.model.apiKeyHide') : t(lang, 'settings.model.apiKeyShow')}
                      </button>
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', lineHeight: 1.35 }}>
                      {draftPreset === 'openai'
                        ? t(lang, 'settings.model.apiKeyRequired')
                        : t(lang, 'settings.model.apiKeyOptional')}
                    </div>
                  </div>

                  <div class="field-group">
                    <label class="field-label">{t(lang, 'settings.model.apiModel')}</label>
                    <input
                      type="text"
                      class="field-input"
                      placeholder={API_PRESETS[draftPreset].defaultModel || 'gpt-4o-mini'}
                      value={draftApiModel}
                      onInput={(e) => {
                        setApiTestResult(null)
                        setDraftApiModel((e.target as HTMLInputElement).value)
                      }}
                    />
                  </div>

                  {apiTestResult?.ok && apiTestResult.models.length > 0 && (
                    <div class="field-group">
                      <label class="field-label">{t(lang, 'settings.model.apiDiscoveredModels')}</label>
                      <select
                        class="field-select"
                        value={apiTestResult.models.includes(draftApiModel) ? draftApiModel : ''}
                        onChange={(e) => {
                          const picked = (e.target as HTMLSelectElement).value
                          if (picked) {
                            setDraftApiModel(picked)
                            setApiTestResult((prev) => (prev ? { ...prev, modelFound: true } : prev))
                          }
                        }}
                      >
                        <option value="">{t(lang, 'settings.model.apiPickModel')}</option>
                        {apiTestResult.models.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div class="row-wrap">
                    <button
                      type="button"
                      class="pill-btn"
                      disabled={testingApi || !draftBaseUrl.trim()}
                      onClick={() => void handleTestApiConnection()}
                    >
                      {testingApi ? t(lang, 'settings.model.testing') : t(lang, 'settings.model.testBtn')}
                    </button>
                    <button
                      type="button"
                      class="pill-btn accent"
                      disabled={!canApplyApi || savingApiKey}
                      onClick={() => void handleApplyApi()}
                    >
                      {savingApiKey ? t(lang, 'settings.model.savingApi') : t(lang, 'settings.model.applyApi')}
                    </button>
                  </div>

                  {apiKeyStorageError && (
                    <div class="api-test-banner error" role="alert">
                      <span>{t(lang, 'settings.model.apiKeyStorageError')}</span>
                    </div>
                  )}

                  {apiTestResult && (
                    <div
                      class={`api-test-banner ${
                        apiTestResult.ok ? (apiTestResult.modelFound ? 'ok' : 'warn') : 'error'
                      }`}
                      role="status"
                    >
                      {apiTestResult.ok ? (
                        <>
                          <strong>
                            {apiTestResult.models.length > 0
                              ? t(lang, 'settings.model.testOk', {
                                  ms: apiTestResult.latencyMs,
                                  count: apiTestResult.models.length,
                                })
                              : t(lang, 'settings.model.testOkNoList', { ms: apiTestResult.latencyMs })}
                          </strong>
                          {!apiTestResult.modelFound && draftApiModel.trim() && (
                            <span>
                              {t(lang, 'settings.model.testModelMissing', { model: draftApiModel.trim() })}
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <strong>
                            {t(lang, 'settings.model.testFail', {
                              error: apiTestResult.error ?? 'Unknown error',
                            })}
                          </strong>
                          {apiTestResult.isCorsOrNetwork && apiTestResult.isLocalhost && (
                            <span style={{ color: 'var(--text-secondary)' }}>
                              {t(lang, 'settings.model.corsHint')}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              <div class="card-item">
                <strong style={{ fontSize: '0.84rem' }}>{t(lang, 'settings.model.paramsTitle')}</strong>

                {!isDraftApiMode && (
                  <label class="checkbox-row">
                    <input
                      type="checkbox"
                      checked={prefs.thinkingEnabled}
                      onChange={(e) =>
                        onUpdatePrefs({ thinkingEnabled: (e.target as HTMLInputElement).checked })
                      }
                    />
                    <span>{t(lang, 'settings.adv.thinking')}</span>
                  </label>
                )}

                <div class="row-wrap">
                  <CommitSlider
                    label={t(lang, 'settings.adv.temperature')}
                    value={prefs.temperature}
                    min={0.05}
                    max={2}
                    step={0.05}
                    display={(v) => v.toFixed(2)}
                    onCommit={(temperature) => onUpdatePrefs({ temperature })}
                  />
                  <CommitSlider
                    label={t(lang, 'settings.adv.topP')}
                    value={prefs.topP}
                    min={0.1}
                    max={1}
                    step={0.05}
                    display={(v) => v.toFixed(2)}
                    onCommit={(topP) => onUpdatePrefs({ topP })}
                  />
                </div>

                <div class="row-wrap">
                  {!isDraftApiMode && (
                    <CommitSlider
                      label={t(lang, 'settings.adv.topK')}
                      value={prefs.topK}
                      min={1}
                      max={200}
                      step={1}
                      onCommit={(topK) => onUpdatePrefs({ topK })}
                    />
                  )}
                  <div class="field-group" style={{ flex: 1 }}>
                    <label class="field-label">{t(lang, 'settings.adv.maxTokens')}</label>
                    <select
                      class="field-select"
                      value={prefs.maxNewTokens}
                      onChange={(e) =>
                        onUpdatePrefs({ maxNewTokens: Number((e.target as HTMLSelectElement).value) })
                      }
                    >
                      {maxTokenOptions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    {effectiveMaxNewTokens !== prefs.maxNewTokens && (
                      <div style={{ fontSize: '0.74rem', color: 'var(--warning)' }}>
                        {t(lang, 'settings.adv.effectiveMaxTokens', { max: effectiveMaxNewTokens })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
