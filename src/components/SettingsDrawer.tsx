import { useEffect, useState } from 'preact/hooks'
import type { ComponentDescriptor, ComponentId } from '../ai/componentManager'
import type { ContextBudget } from '../ai/context/types'
import type { LlmGenStats } from '../ai/llm'
import { t, type Language } from '../utils/i18n'
import type {
  BackgroundMemoryMode,
  CharacterEngineType,
  LlmDtype,
  PreferredDevice,
  ThemeMode,
  UserPreferences,
  VoiceId,
  VoiceReplyMode,
} from '../utils/preferences'
import type { DeviceCapabilities, StorageEstimateInfo } from '../utils/storage'
import { ComponentsPanel } from './ComponentsPanel'
import { MusicPanel } from './MusicPanel'

interface SettingsDrawerProps {
  open: boolean
  initialTab?: 'base' | 'components' | 'advanced'
  prefs: UserPreferences
  components: ComponentDescriptor[]
  storage: StorageEstimateInfo
  persisted: boolean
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
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  const {
    open,
    initialTab = 'base',
    prefs,
    components,
    storage,
    persisted,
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
  } = props

  const [tab, setTab] = useState<'base' | 'components' | 'advanced'>(initialTab)
  const lang = prefs.language

  useEffect(() => {
    if (open) {
      setTab(initialTab)
    }
  }, [open, initialTab])

  if (!open) return null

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
          <button type="button" class={`tab-btn${tab === 'advanced' ? ' active' : ''}`} onClick={() => setTab('advanced')}>
            {t(lang, 'settings.tab.advanced')}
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

              <div class="field-group">
                <label class="field-label">
                  {t(lang, 'settings.volume')}: {Math.round(prefs.volume * 100)}%
                </label>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={prefs.volume}
                  onInput={(e) => onUpdatePrefs({ volume: Number((e.target as HTMLInputElement).value) })}
                />
              </div>

              <div class="field-group">
                <label class="field-label">
                  {t(lang, 'settings.speed')}: {prefs.speed.toFixed(2)}×
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={prefs.speed}
                  onInput={(e) => onUpdatePrefs({ speed: Number((e.target as HTMLInputElement).value) })}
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

          {tab === 'advanced' && (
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

              <div class="card-item" style={{ fontSize: '0.85em', opacity: 0.9 }}>
                <div>
                  <strong>{t(lang, 'settings.adv.runtimeStatus')}:</strong>{' '}
                  {activeDevice === 'webgpu' ? 'WebGPU' : 'WASM (CPU fallback)'}
                </div>
                {lastGenStats && (
                  <div style={{ marginTop: '4px' }}>
                    <strong>{t(lang, 'settings.adv.lastSpeed')}:</strong>{' '}
                    {lastGenStats.tokensPerSec} tok/s · TTFT {(lastGenStats.ttftMs / 1000).toFixed(2)}s · KV-cache{' '}
                    {lastGenStats.kvCacheHit ? 'hit' : 'miss'}
                  </div>
                )}
                {contextBudget && (
                  <div style={{ marginTop: '4px' }}>
                    <strong>
                      {t(lang, 'chat.contextUsage', {
                        percent: Math.min(100, Math.round(contextBudget.utilization * 100)),
                      })}
                    </strong>{' '}
                    ({contextBudget.totalTokens} / {contextBudget.totalBudget} tok)
                  </div>
                )}
              </div>

              <div>
                <button type="button" class="pill-btn accent" onClick={onReloadModel}>
                  {t(lang, 'settings.adv.applyModel')}
                </button>
              </div>

              <label class="checkbox-row card-item">
                <input
                  type="checkbox"
                  checked={prefs.thinkingEnabled}
                  onChange={(e) =>
                    onUpdatePrefs({ thinkingEnabled: (e.target as HTMLInputElement).checked })
                  }
                />
                <span>{t(lang, 'settings.adv.thinking')}</span>
              </label>

              <div class="row-wrap">
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.temperature')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={prefs.temperature}
                    onChange={(e) =>
                      onUpdatePrefs({
                        temperature: Math.max(0.1, Math.min(1.5, Number((e.target as HTMLInputElement).value) || 1.0)),
                      })
                    }
                  />
                </div>
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.topP')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={0.5}
                    max={1.0}
                    step={0.05}
                    value={prefs.topP}
                    onChange={(e) =>
                      onUpdatePrefs({
                        topP: Math.max(0.5, Math.min(1.0, Number((e.target as HTMLInputElement).value) || 0.95)),
                      })
                    }
                  />
                </div>
              </div>

              <div class="row-wrap">
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.topK')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={1}
                    max={128}
                    step={1}
                    value={prefs.topK}
                    onChange={(e) =>
                      onUpdatePrefs({
                        topK: Math.max(1, Math.min(128, Math.round(Number((e.target as HTMLInputElement).value) || 64))),
                      })
                    }
                  />
                </div>
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.maxTokens')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={128}
                    max={1024}
                    step={64}
                    value={prefs.maxNewTokens}
                    onChange={(e) =>
                      onUpdatePrefs({
                        maxNewTokens: Math.max(128, Math.min(1024, Math.round(Number((e.target as HTMLInputElement).value) || 512))),
                      })
                    }
                  />
                </div>
              </div>

              <div class="row-wrap">
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.budget')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={1024}
                    max={4096}
                    step={256}
                    value={prefs.contextBudgetTokens}
                    onChange={(e) =>
                      onUpdatePrefs({ contextBudgetTokens: Math.max(1024, Math.min(4096, Number((e.target as HTMLInputElement).value))) })
                    }
                  />
                </div>
                <div class="field-group" style={{ flex: 1 }}>
                  <label class="field-label">{t(lang, 'settings.adv.keepRecent')}</label>
                  <input
                    type="number"
                    class="field-input"
                    min={4}
                    max={20}
                    value={prefs.keepRecentMessages}
                    onChange={(e) =>
                      onUpdatePrefs({ keepRecentMessages: Math.max(4, Math.min(20, Number((e.target as HTMLInputElement).value))) })
                    }
                  />
                </div>
              </div>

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

              <div class="card-item" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                <div>
                  WebGPU: {capabilities?.hasWebGPU ? '✓' : '✗'} • WebGL2: {capabilities?.hasWebGL2 ? '✓' : '✗'} •
                  Cores: {capabilities?.cores ?? '?'} • KV Epoch: #{cacheEpoch}
                </div>
                <div class="row-wrap">
                  <button type="button" class="pill-btn" onClick={onDisposeCache}>
                    {t(lang, 'settings.adv.disposeCache')}
                  </button>
                  <button type="button" class="pill-btn" onClick={onRebuildSummary}>
                    {t(lang, 'settings.adv.rebuildSummary')}
                  </button>
                </div>
              </div>

              <div class="row-wrap">
                <button type="button" class="pill-btn accent" onClick={onExportAll}>
                  {t(lang, 'settings.adv.exportAll')}
                </button>
                <label class="pill-btn" style={{ cursor: 'pointer' }}>
                  {t(lang, 'settings.adv.importAll')}
                  <input
                    type="file"
                    accept="application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = (e.target as HTMLInputElement).files?.[0]
                      if (f) onImportAll(f)
                    }}
                  />
                </label>
                <button type="button" class="pill-btn" onClick={onDeleteChat}>
                  {t(lang, 'settings.adv.deleteChat')}
                </button>
                <button
                  type="button"
                  class="pill-btn"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    if (window.confirm(t(lang, 'settings.adv.clearAllConfirm'))) {
                      onClearAll()
                    }
                  }}
                >
                  {t(lang, 'settings.adv.clearAll')}
                </button>
              </div>

              <div class="card-item" style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                <strong>{t(lang, 'settings.disclaimerTitle')}</strong>
                <div>{t(lang, 'settings.disclaimerBody')}</div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
