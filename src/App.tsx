import { Suspense, lazy } from 'preact/compat'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  inspectComponentsStatus,
  markLlmModelCached,
  purgeObsoleteModelCache,
  removeComponentFromCache,
  type ComponentDescriptor,
  type ComponentId,
} from './ai/componentManager'
import { ContextAssembler } from './ai/context/contextAssembler'
import { WorkerLlmBridge } from './ai/context/llmBridge'
import { MemoryBank, formatMemoryBank } from './ai/context/memoryBank'
import {
  DEFAULT_SYSTEM_PROMPT_TEMPLATE,
  formatCompanionPresenceContext,
  formatLanguageDirective,
  formatLocalTimeContext,
  renderSystemPrompt,
} from './ai/context/prompts'
import { RollingSummaryManager, selectMessagesToCompress } from './ai/context/rollingSummary'
import { TokenCounter } from './ai/context/tokenCounter'
import {
  MEMORY_REFRESH_EVERY,
  type ContextBudget,
  type FactCategory,
  type MemoryFact,
  type Message,
} from './ai/context/types'
import { LlmController, type LlmGenStats } from './ai/llm'
import {
  cleanAsrTranscript,
  normalizeResponse,
  repairPromptLeakText,
  sanitizeTextForSpeech,
  type EmotionId,
} from './ai/responseNormalizer'
import {
  buildSelfieFallbackCaption,
  isAiPhotoRefusal,
} from './ai/selfieIntent'
import {
  chooseLunaMove,
  createEmptyBoard,
  evaluateBoard,
  type TicTacToeBoard,
  type TicTacToeWinInfo,
} from './ai/games/ticTacToe'
import {
  createDefaultIntentRegistry,
  type IntentExecutionActions,
  type IntentRegistry,
} from './ai/intents'
import { TtsManager } from './ai/tts'
import { AmbientSoundEngine } from './audio/ambientSound'
import { getAudioBus } from './audio/audioBus'
import { AudioPlaybackManager, type PlaybackState } from './audio/audioPlayback'
import { getMusicPlayer } from './audio/musicPlayer'
import { musicActions } from './audio/useMusicPlayer'
import {
  computeWaveformFromAudioBuffer,
  estimateSpeechDuration,
  generateSpeechCadenceWaveform,
  resampleTo16kMono,
} from './audio/waveform'
import { prepareImageAttachment, type PreparedImageAttachment } from './utils/imageAttachment'
import { createAutoRiggedIkiModel, parseExternalIkiFile } from './character/autoRig'
import { createDefaultLunaModel } from './character/defaultCharacter'
import {
  getBuiltinCharacterById,
  getBuiltinCharacters,
  loadBuiltinCharacterModelJson,
} from './character/roster'
import { IkiCharacterAdapter } from './character/ikiPlayer'
import { LivLivCharacterAdapter } from './character/livlivPlayer'
import { composeCompanionSelfie } from './character/selfieComposer'
import type { CharacterAdapter } from './character/types'
import { CharacterCanvas, resolveTimeOfDay } from './components/CharacterCanvas'
import { Chat, StreamingTextChannel, type GenerationPhase } from './components/Chat'
import { Header, type CompanionStatus } from './components/Header'
import { InputBar, MAX_IMAGES_PER_MESSAGE, type ExternalDraftValue } from './components/InputBar'
import { canRegenerateMessageAt, getResendText } from './components/messageActions'
import { OnboardingProgressBar } from './components/OnboardingProgressBar'
import { PinLockScreen } from './components/PinLockScreen'
import { TicTacToeWidget } from './components/TicTacToeWidget'

import type {
  ChatEncryptionStatus,
  PrivacyDataStats,
  SettingsTab,
} from './components/SettingsDrawer'

const CharacterModal = lazy(() =>
  import('./components/CharacterModal').then((m) => ({ default: m.CharacterModal })),
)
const MemoryPanel = lazy(() =>
  import('./components/MemoryPanel').then((m) => ({ default: m.MemoryPanel })),
)
const SettingsDrawer = lazy(() =>
  import('./components/SettingsDrawer').then((m) => ({ default: m.SettingsDrawer })),
)

const BACKGROUND_VRAM_TRIM_MS = 180_000
import { db, type DbCharacter, type DbMessage } from './db/database'
import { clearChatEncryptionCache, migrateChatTextAtRest } from './db/chatEncryption'
import {
  clearAllConversations,
  clearAllData,
  exportAllData,
  importAllData,
  startNewConversation,
} from './db/exportImport'
import { OnboardingMachine, type OnboardingState } from './onboarding/onboardingMachine'
import {
  BG_AI_POST_EMOTION_DELAY_MS,
  evaluateGpuGovernor,
  getAdaptiveCooldownAfterGenMs,
  getAdaptiveCooldownAfterLoadMs,
  getAdaptiveYieldBeforeInferenceMs,
  getBackgroundSleepDelayMs,
  yieldFramesForGpu,
} from './utils/gpuGovernor'
import {
  evaluateGpuMemoryPressure,
  getAdaptiveMaxNewTokens,
  type GpuMemoryPressure,
} from './utils/gpuMemoryGuard'
import { t } from './utils/i18n'
import {
  clearAppPinUnlockedSession,
  isAppPinUnlockedForSession,
  loadAppPin,
  markAppPinUnlockedForSession,
  subscribeAppPinChanges,
  type AppPinRecord,
} from './utils/appPin'
import { formatBondContext } from './utils/bond'
import {
  clearApiKeyMemoryCache,
  loadApiKey,
  loadPreferences,
  resetPreferences,
  updatePreferences,
  type UserPreferences,
} from './utils/preferences'
import {
  detectDeviceCapabilities,
  getNetworkStatus,
  getStorageEstimate,
  isMobileDevice,
  isStoragePersisted,
  requestPersistentStorage,
  type DeviceCapabilities,
  type StorageEstimateInfo,
} from './utils/storage'

function triggerDownload(filename: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function App() {
  const [pinRecord, setPinRecord] = useState<AppPinRecord | null | undefined>(undefined)
  const [sessionUnlocked, setSessionUnlocked] = useState(() => isAppPinUnlockedForSession())
  const hiddenAtRef = useRef<number | null>(null)

  useEffect(() => {
    setPinRecord(loadAppPin())
    return subscribeAppPinChanges(() => {
      setPinRecord(loadAppPin())
    })
  }, [])

  const lockNow = useCallback(() => {
    clearAppPinUnlockedSession()
    clearChatEncryptionCache()
    clearApiKeyMemoryCache()
    setSessionUnlocked(false)
  }, [])

  useEffect(() => {
    if (!pinRecord) return
    hiddenAtRef.current = document.hidden ? Date.now() : null
    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now()
        if (pinRecord.autoLockMinutes === 0) lockNow()
        return
      }
      const hiddenAt = hiddenAtRef.current
      hiddenAtRef.current = null
      if (
        hiddenAt !== null &&
        Date.now() - hiddenAt >= pinRecord.autoLockMinutes * 60_000
      ) {
        lockNow()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [lockNow, pinRecord])

  if (pinRecord === undefined) {
    return <div class="app-pin-screen" aria-busy="true" />
  }

  if (pinRecord && !sessionUnlocked) {
    return (
      <PinLockScreen
        record={pinRecord}
        language={loadPreferences().language}
        onUnlock={() => {
          markAppPinUnlockedForSession()
          setSessionUnlocked(true)
        }}
      />
    )
  }

  return <UnlockedApp onLockNow={lockNow} />
}

function UnlockedApp({ onLockNow }: { onLockNow: () => void }) {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences())
  const prefsRef = useRef<UserPreferences>(prefs)
  prefsRef.current = prefs
  const [characters, setCharacters] = useState<DbCharacter[]>([])
  const [activeCharacter, setActiveCharacter] = useState<DbCharacter | null>(null)
  const [conversationId, setConversationId] = useState<string>('')
  const conversationIdRef = useRef<string>('')
  const chatSessionRef = useRef(0)
  const [chatResetKey, setChatResetKey] = useState(0)
  const [isAnonymousChat, setIsAnonymousChat] = useState(false)
  const [messages, setMessages] = useState<DbMessage[]>([])
  const messagesRef = useRef<DbMessage[]>(messages)
  messagesRef.current = messages
  const [facts, setFacts] = useState<MemoryFact[]>([])
  const [generationPhase, setGenerationPhase] = useState<GenerationPhase>('idle')
  const [contextBudget, setContextBudget] = useState<ContextBudget | null>(null)
  const [isUserTyping, setIsUserTyping] = useState(false)
  const isUserTypingRef = useRef(false)
  const lastTypingAtRef = useRef(0)
  const [externalDraft, setExternalDraft] = useState<ExternalDraftValue | null>(null)
  const [isRecordingVoice, setIsRecordingVoice] = useState(false)
  const [pendingImages, setPendingImages] = useState<PreparedImageAttachment[]>([])
  const [emotion, setEmotion] = useState<EmotionId>('neutral')
  const [status, setStatus] = useState<CompanionStatus>('downloading')
  const [globalError, setGlobalError] = useState<string | null>(null)

  const [capabilities, setCapabilities] = useState<DeviceCapabilities | null>(null)
  const [storage, setStorage] = useState<StorageEstimateInfo>({
    usage: 0,
    quota: 0,
    available: 0,
    supported: false,
  })
  const [persisted, setPersisted] = useState(false)
  const [privacyStats, setPrivacyStats] = useState<PrivacyDataStats>({
    messages: 0,
    summaries: 0,
    audioBlobs: 0,
    memoryFacts: 0,
  })
  const [chatEncryptionStatus, setChatEncryptionStatus] =
    useState<ChatEncryptionStatus>('pending')
  const [components, setComponents] = useState<ComponentDescriptor[]>([])
  const [cacheEpoch, setCacheEpoch] = useState(1)
  const [activeDevice, setActiveDevice] = useState<'webgpu' | 'wasm'>('wasm')
  const [lastGenStats, setLastGenStats] = useState<LlmGenStats | null>(null)
  /** Early GPU-memory warning pushed by the worker before a device loss can happen. */
  const [gpuPressure, setGpuPressure] = useState<GpuMemoryPressure | null>(null)
  const autoCompressedEpochRef = useRef<number | null>(null)
  // Ref so heavy callbacks (model load, generation) can read the latest signal
  // without being recreated on every memory update.
  const memoryPressureLevel = gpuPressure?.level ?? 'safe'
  const memoryPressureLevelRef = useRef(memoryPressureLevel)
  memoryPressureLevelRef.current = memoryPressureLevel
  // Tighten compaction *before* memory pressure becomes critical, while the user
  // can still have a normal reply instead of a dead WebGPU session.
  const effectiveCompactThreshold = Math.min(
    prefs.compactThreshold,
    gpuPressure?.recommendedCompactThreshold ?? 1,
  )
  const effectiveMaxNewTokens = getAdaptiveMaxNewTokens(
    prefs.maxNewTokens || 512,
    memoryPressureLevel,
  )
  const [initialBootPending, setInitialBootPending] = useState(true)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isBgAiBusy, setIsBgAiBusy] = useState(false)
  const [inGpuCooldown, setInGpuCooldown] = useState(false)
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  )
  const [windowBlurred, setWindowBlurred] = useState(() =>
    typeof document !== 'undefined' && typeof document.hasFocus === 'function'
      ? !document.hasFocus()
      : false,
  )
  const [webglContextLost, setWebglContextLost] = useState(false)
  const [selfieFlashSeq, setSelfieFlashSeq] = useState(0)
  const [isModelSleeping, setIsModelSleeping] = useState(false)
  const [focusTimer, setFocusTimer] = useState<{
    endsAt: number
    remainingSec: number
    label: string
  } | null>(null)
  const [trisOpen, setTrisOpen] = useState(false)
  const [trisBoard, setTrisBoard] = useState<TicTacToeBoard>(() => createEmptyBoard())
  const [trisWinInfo, setTrisWinInfo] = useState<TicTacToeWinInfo | null>(null)
  const [trisLunaThinking, setTrisLunaThinking] = useState(false)
  const [trisScore, setTrisScore] = useState({ user: 0, luna: 0 })
  const trisMoveTimerRef = useRef<number | null>(null)

  const [memoryOpen, setMemoryOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('base')
  const [characterModalOpen, setCharacterModalOpen] = useState(false)

  // Core singletons
  const llmRef = useRef<LlmController | null>(null)
  const ttsRef = useRef<TtsManager | null>(null)
  const playbackRef = useRef<AudioPlaybackManager | null>(null)
  const onboardingRef = useRef<OnboardingMachine | null>(null)
  const tokenCounterRef = useRef<TokenCounter | null>(null)
  const memoryBankRef = useRef<MemoryBank | null>(null)
  const summaryMgrRef = useRef<RollingSummaryManager | null>(null)
  const assemblerRef = useRef<ContextAssembler | null>(null)
  const intentRegistryRef = useRef<IntentRegistry | null>(null)
  const ambientSoundRef = useRef<AmbientSoundEngine | null>(null)
  const activeRequestIdRef = useRef<string | null>(null)
  const userTurnCounterRef = useRef(0)
  const speechTimerRef = useRef<number | null>(null)
  const activeSpeechMsgIdRef = useRef<string | null>(null)
  const ephemeralAudioBlobsRef = useRef<Map<string, Blob>>(new Map())
  const gpuCooldownTimerRef = useRef<number | null>(null)
  const bgAiTimerRef = useRef<number | null>(null)
  const bgAiTokenRef = useRef(0)
  const bgAiQueueRef = useRef<Array<() => Promise<void>>>([])
  const bgAiVisibleListenerRef = useRef<(() => void) | null>(null)
  const activeBgTasksRef = useRef(0)
  const isModelSleepingRef = useRef(false)
  isModelSleepingRef.current = isModelSleeping
  const wakePromiseRef = useRef<Promise<boolean> | null>(null)
  const streamingChannelRef = useRef<StreamingTextChannel | null>(null)

  if (!streamingChannelRef.current) streamingChannelRef.current = new StreamingTextChannel()
  if (!llmRef.current) llmRef.current = new LlmController()
  if (!ttsRef.current) ttsRef.current = new TtsManager()
  if (!playbackRef.current) playbackRef.current = new AudioPlaybackManager()
  if (!onboardingRef.current) onboardingRef.current = new OnboardingMachine()
  if (!tokenCounterRef.current) tokenCounterRef.current = new TokenCounter()
  if (!memoryBankRef.current) memoryBankRef.current = new MemoryBank(db)
  if (!summaryMgrRef.current) summaryMgrRef.current = new RollingSummaryManager(db, tokenCounterRef.current)
  if (!intentRegistryRef.current) intentRegistryRef.current = createDefaultIntentRegistry()
  if (!ambientSoundRef.current) ambientSoundRef.current = new AmbientSoundEngine()
  if (!assemblerRef.current) {
    assemblerRef.current = new ContextAssembler(tokenCounterRef.current, {
      budgetTokens: prefs.contextBudgetTokens,
      keepRecentMessages: prefs.keepRecentMessages,
      compactThreshold: prefs.compactThreshold,
      createCache: () => ({
        dispose: async () => {
          await llmRef.current?.disposeCache()
        },
      }),
    })
  }

  const [onboardingState, setOnboardingState] = useState<OnboardingState>(() =>
    onboardingRef.current!.getState(),
  )
  const [playbackState, setPlaybackState] = useState<PlaybackState>(() =>
    playbackRef.current!.getState(),
  )

  const characterAdapter = useMemo<CharacterAdapter>(() => {
    return prefs.characterEngine === 'livliv'
      ? new LivLivCharacterAdapter()
      : new IkiCharacterAdapter()
  }, [prefs.characterEngine])

  const isApiMode = prefs.llmProvider === 'api'

  const willUseWebGpu = useMemo(() => {
    if (isApiMode) return false
    if (prefs.preferredDevice === 'wasm') return false
    if (prefs.preferredDevice === 'webgpu') return true
    return capabilities?.hasWebGPU ?? true
  }, [capabilities?.hasWebGPU, isApiMode, prefs.preferredDevice])

  const constrainedDevice = useMemo(() => {
    if (capabilities?.isMobile) return true
    return isMobileDevice()
  }, [capabilities?.isMobile])
  const constrainedDeviceRef = useRef(constrainedDevice)
  constrainedDeviceRef.current = constrainedDevice

  const gpuDecision = useMemo(
    () =>
      evaluateGpuGovernor({
        tabHidden,
        webglContextLost,
        initialBootPending,
        llmLoadPhase: isApiMode ? 'ready' : onboardingState.phaseLabel,
        isGenerating: isApiMode ? false : isGenerating,
        isBgAiBusy: isApiMode ? false : isBgAiBusy,
        activeDevice: isApiMode ? 'wasm' : activeDevice,
        willUseWebGpu,
        inCooldown: isApiMode ? false : inGpuCooldown,
        constrainedDevice,
        isTyping: isUserTyping,
      }),
    [
      activeDevice,
      constrainedDevice,
      inGpuCooldown,
      initialBootPending,
      isApiMode,
      isBgAiBusy,
      isGenerating,
      isUserTyping,
      onboardingState.phaseLabel,
      tabHidden,
      webglContextLost,
      willUseWebGpu,
    ],
  )

  const triggerGpuCooldown = useCallback((durationMs: number) => {
    if (gpuCooldownTimerRef.current !== null) {
      window.clearTimeout(gpuCooldownTimerRef.current)
    }
    setInGpuCooldown(true)
    gpuCooldownTimerRef.current = window.setTimeout(() => {
      gpuCooldownTimerRef.current = null
      setInGpuCooldown(false)
    }, durationMs)
  }, [])

  const runBackgroundAiTask = useCallback(
    async (task: () => Promise<void>) => {
      activeBgTasksRef.current += 1
      setIsBgAiBusy(true)
      const usingLocalGpu =
        prefsRef.current.llmProvider !== 'api' &&
        (activeDevice === 'webgpu' || willUseWebGpu || constrainedDevice)
      try {
        if (usingLocalGpu) {
          characterAdapter.setPerformanceMode?.('eco', {
            targetFps: constrainedDevice ? 15 : 18,
            autonomousIdle: false,
          })
        }
        await task()
      } finally {
        activeBgTasksRef.current = Math.max(0, activeBgTasksRef.current - 1)
        if (activeBgTasksRef.current === 0) {
          setIsBgAiBusy(false)
          if (usingLocalGpu) {
            triggerGpuCooldown(
              getAdaptiveCooldownAfterGenMs(
                memoryPressureLevelRef.current,
                constrainedDeviceRef.current,
              ),
            )
          }
        }
      }
    },
    [activeDevice, characterAdapter, constrainedDevice, triggerGpuCooldown, willUseWebGpu],
  )

  const cancelDeferredBackgroundAi = useCallback(() => {
    bgAiTokenRef.current += 1
    bgAiQueueRef.current = []
    if (bgAiTimerRef.current !== null) {
      window.clearTimeout(bgAiTimerRef.current)
      bgAiTimerRef.current = null
    }
    if (bgAiVisibleListenerRef.current && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', bgAiVisibleListenerRef.current)
      bgAiVisibleListenerRef.current = null
    }
  }, [])

  const scheduleDeferredBackgroundAi = useCallback(
    (task: () => Promise<void>, delayMs = BG_AI_POST_EMOTION_DELAY_MS) => {
      bgAiQueueRef.current.push(task)
      if (bgAiTimerRef.current !== null) return
      const token = bgAiTokenRef.current
      const attempt = () => {
        if (bgAiTokenRef.current !== token) {
          bgAiTimerRef.current = null
          return
        }
        // Never run background WebGPU tasks while the tab/app is hidden on mobile
        if (typeof document !== 'undefined' && document.hidden) {
          bgAiTimerRef.current = null
          if (!bgAiVisibleListenerRef.current) {
            const onVis = () => {
              if (document.hidden) return
              document.removeEventListener('visibilitychange', onVis)
              bgAiVisibleListenerRef.current = null
              if (bgAiTokenRef.current === token && bgAiTimerRef.current === null) {
                bgAiTimerRef.current = window.setTimeout(attempt, 1500)
              }
            }
            bgAiVisibleListenerRef.current = onVis
            document.addEventListener('visibilitychange', onVis)
          }
          return
        }
        // Do not compete with an active user turn, active typing, or live speech playback
        if (activeRequestIdRef.current !== null) {
          bgAiTimerRef.current = null
          return
        }
        if (isUserTypingRef.current || Date.now() - lastTypingAtRef.current < 4500) {
          bgAiTimerRef.current = window.setTimeout(attempt, 2500)
          return
        }
        if (activeSpeechMsgIdRef.current !== null || playbackRef.current?.getState().isPlaying) {
          bgAiTimerRef.current = window.setTimeout(attempt, 1200)
          return
        }
        bgAiTimerRef.current = null
        const jobs = bgAiQueueRef.current.splice(0, bgAiQueueRef.current.length)
        if (jobs.length === 0) return
        void runBackgroundAiTask(async () => {
          for (const job of jobs) {
            if (
              bgAiTokenRef.current !== token ||
              activeRequestIdRef.current !== null ||
              isUserTypingRef.current
            ) {
              break
            }
            await job().catch(() => undefined)
          }
        }).catch(() => undefined)
      }
      bgAiTimerRef.current = window.setTimeout(attempt, delayMs)
    },
    [runBackgroundAiTask],
  )

  // Pause rendering automatically when browser tab is backgrounded, and blur privacy shield on window blur
  useEffect(() => {
    if (typeof document === 'undefined') return
    setTabHidden(document.hidden)
    const onVisibilityChange = () => setTabHidden(document.hidden)
    const onWindowBlur = () => setWindowBlurred(true)
    const onWindowFocus = () => setWindowBlurred(false)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('focus', onWindowFocus)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('focus', onWindowFocus)
      if (gpuCooldownTimerRef.current !== null) {
        window.clearTimeout(gpuCooldownTimerRef.current)
      }
      cancelDeferredBackgroundAi()
    }
  }, [cancelDeferredBackgroundAi])

  // Keep ContextAssembler aligned live when the user tunes Advanced context settings
  useEffect(() => {
    assemblerRef.current?.updateConfig({
      budgetTokens: prefs.contextBudgetTokens,
      keepRecentMessages: prefs.keepRecentMessages,
      compactThreshold: effectiveCompactThreshold,
    })
  }, [effectiveCompactThreshold, prefs.contextBudgetTokens, prefs.keepRecentMessages])

  // Apply theme to document root
  useEffect(() => {
    if (prefs.theme === 'auto') {
      document.documentElement.removeAttribute('data-theme')
    } else {
      document.documentElement.setAttribute('data-theme', prefs.theme)
    }
  }, [prefs.theme])

  // Global unhandledrejection protection (§15.8)
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      const msg = e.reason instanceof Error ? e.reason.message : String(e.reason ?? 'Errore imprevisto')
      setGlobalError(msg)
    }
    window.addEventListener('unhandledrejection', onRejection)
    return () => window.removeEventListener('unhandledrejection', onRejection)
  }, [])

  // Subscribe to onboarding & audio playback + wire lip-sync
  useEffect(() => {
    const unsubOnboarding = onboardingRef.current!.subscribe(setOnboardingState)
    const unsubPlayback = playbackRef.current!.subscribe(setPlaybackState)
    const unsubMouth = playbackRef.current!.onMouthOpen((val) => {
      characterAdapter.setMouthOpen(val)
    })
    playbackRef.current!.setVolume(prefs.volume)
    return () => {
      unsubOnboarding()
      unsubPlayback()
      unsubMouth()
    }
  }, [characterAdapter, prefs.volume])

  // Drive live character anticipation & autonomous presence from current UI activity
  useEffect(() => {
    const nextActivity = isRecordingVoice
      ? 'recording'
      : status === 'thinking' || generationPhase !== 'idle'
        ? 'thinking'
        : status === 'speaking' || playbackState.isPlaying
          ? 'speaking'
          : isUserTyping
            ? 'typing'
            : 'idle'
    characterAdapter.setActivityState?.(nextActivity)
  }, [characterAdapter, generationPhase, isRecordingVoice, isUserTyping, playbackState.isPlaying, status])

  const handleTypingChange = useCallback((typing: boolean) => {
    isUserTypingRef.current = typing
    setIsUserTyping(typing)
  }, [])

  const handleTypingPulse = useCallback(
    (progressX: number) => {
      lastTypingAtRef.current = Date.now()
      characterAdapter.setTypingCue?.(progressX)
      // Yield WebGPU immediately if a background summarize/extract job is running while the user types
      if (activeBgTasksRef.current > 0) {
        llmRef.current?.abortBackgroundTask()
      }
    },
    [characterAdapter],
  )

  const refreshComponentsAndStorage = useCallback(async () => {
    const [comps, est, isPers] = await Promise.all([
      inspectComponentsStatus(),
      getStorageEstimate(),
      isStoragePersisted(),
    ])
    setComponents(comps)
    setStorage(est)
    setPersisted(isPers)
  }, [])

  const refreshPrivacyStats = useCallback(async () => {
    const [messages, summaries, audioBlobs, memoryFacts] = await Promise.all([
      db.messages.count(),
      db.summaries.count(),
      db.audioBlobs.count(),
      db.memory_facts.count(),
    ])
    setPrivacyStats({ messages, summaries, audioBlobs, memoryFacts })
  }, [])

  const appendMessage = useCallback(
    async (
      convId: string,
      msg: Omit<DbMessage, 'id' | 'conversationId' | 'createdAt' | 'archived'> & { archived?: boolean },
    ): Promise<DbMessage> => {
      const full: DbMessage = {
        id: crypto.randomUUID(),
        conversationId: convId,
        archived: msg.archived ?? false,
        createdAt: Date.now(),
        ...msg,
      }
      // Paint the bubble before the encrypted IndexedDB write finishes: selfies carry a
      // base64 payload, so awaiting the write first makes the reply feel sluggish on mobile.
      if (convId === conversationIdRef.current) {
        setMessages((prev) => {
          const next = [...prev, full]
          messagesRef.current = next
          return next
        })
      }
      if (!isAnonymousChat) {
        try {
          await db.messages.put(full)
          if (convId !== conversationIdRef.current) {
            await db.messages.delete(full.id)
          }
        } catch (err) {
          // Roll the optimistic bubble back if persistence actually failed.
          if (convId === conversationIdRef.current) {
            setMessages((prev) => {
              const next = prev.filter((m) => m.id !== full.id)
              messagesRef.current = next
              return next
            })
          }
          throw err
        }
      }
      return full
    },
    [isAnonymousChat],
  )

  const stopSpeechPlayback = useCallback(() => {
    if (speechTimerRef.current !== null) {
      cancelAnimationFrame(speechTimerRef.current)
      speechTimerRef.current = null
    }
    getAudioBus().unduck('tts')
    if (activeSpeechMsgIdRef.current) {
      activeSpeechMsgIdRef.current = null
      ttsRef.current?.stop()
      characterAdapter.setMouthOpen(0)
      setPlaybackState({ activeMessageId: null, isPlaying: false, currentTime: 0, duration: 0 })
      setStatus(onboardingRef.current?.getState().degradedMode ? 'degraded' : 'ready')
    }
  }, [characterAdapter])

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    const message = messagesRef.current.find((item) => item.id === messageId)
    if (!message) return

    if (!isAnonymousChat) {
      await db.messages.delete(messageId)
      if (message.audioBlobId) await db.audioBlobs.delete(message.audioBlobId)
    }
    if (activeSpeechMsgIdRef.current === messageId) stopSpeechPlayback()
    if (playbackRef.current?.getState().activeMessageId === messageId) playbackRef.current.stop()
    ephemeralAudioBlobsRef.current.delete(messageId)
    setMessages((previous) => {
      const next = previous.filter((item) => item.id !== messageId)
      messagesRef.current = next
      return next
    })
    await assemblerRef.current?.invalidate()
    setCacheEpoch(assemblerRef.current?.getEpoch() ?? 1)
    if (!isAnonymousChat) await refreshPrivacyStats()
  }, [isAnonymousChat, refreshPrivacyStats, stopSpeechPlayback])

  /**
   * Drops a message and everything after it (there is no branching in this chat), then
   * invalidates the positional KV-cache so the next turn cannot reuse a stale prefix.
   */
  const truncateMessagesFrom = useCallback(
    async (index: number): Promise<boolean> => {
      const all = messagesRef.current
      const removed = all.slice(index)
      if (removed.length === 0) return false
      const session = chatSessionRef.current

      if (!isAnonymousChat) {
        const ids = removed.map((m) => m.id)
        await db.messages.bulkDelete(ids)
        for (const m of removed) {
          if (m.audioBlobId) await db.audioBlobs.delete(m.audioBlobId)
        }
      }
      const next = all.slice(0, index)
      setMessages(next)
      messagesRef.current = next
      await assemblerRef.current?.invalidate()
      setCacheEpoch(assemblerRef.current?.getEpoch() ?? 1)
      llmRef.current?.disposeCache()
      if (chatSessionRef.current !== session) return false
      if (!isAnonymousChat) await refreshPrivacyStats()
      return true
    },
    [isAnonymousChat, refreshPrivacyStats],
  )

  const startSpeechPlayback = useCallback(
    async (msg: DbMessage, startRatio = 0) => {
      const rawText = msg.transcript || msg.content
      const cleanSpeechText = sanitizeTextForSpeech(rawText)
      if (!cleanSpeechText) return

      if (speechTimerRef.current !== null) {
        cancelAnimationFrame(speechTimerRef.current)
        speechTimerRef.current = null
      }
      playbackRef.current?.stop()
      if (!ttsRef.current?.webSpeech.isReady()) {
        try {
          await ttsRef.current?.webSpeech.load()
        } catch {
          return
        }
      }

      const duration = Math.max(
        0.8,
        msg.audioDuration ?? estimateSpeechDuration(cleanSpeechText, prefs.speed),
      )
      const clampedStart = Math.max(0, Math.min(0.95, startRatio))
      const baseSeconds = clampedStart * duration
      const myMsgId = msg.id
      activeSpeechMsgIdRef.current = myMsgId
      setStatus('speaking')
      getAudioBus().duck('tts')

      let speechStarted = false
      let speechStartMs = performance.now()
      let lastRatio = clampedStart
      let lastEmitMs = 0

      setPlaybackState({
        activeMessageId: myMsgId,
        isPlaying: true,
        currentTime: baseSeconds,
        duration,
      })

      const tickProgress = (now: number) => {
        if (activeSpeechMsgIdRef.current !== myMsgId) return
        const elapsedSec = speechStarted ? Math.max(0, (now - speechStartMs) / 1000) : 0
        const timeRatio = Math.min(0.985, (baseSeconds + elapsedSec) / duration)
        // Smooth monotonic progression combining wall-clock time and real word boundaries
        if (timeRatio > lastRatio) {
          lastRatio = lastRatio + (timeRatio - lastRatio) * 0.35
        }
        if (now - lastEmitMs >= 33) {
          lastEmitMs = now
          setPlaybackState({
            activeMessageId: myMsgId,
            isPlaying: true,
            currentTime: Math.min(duration, lastRatio * duration),
            duration,
          })
        }
        speechTimerRef.current = requestAnimationFrame(tickProgress)
      }
      speechTimerRef.current = requestAnimationFrame(tickProgress)

      void ttsRef.current!.webSpeech
        .speak(
          cleanSpeechText,
          {
            voice: prefs.voice,
            speed: prefs.speed,
            pitch: prefs.pitch,
            emotion: msg.emotion,
            language: prefs.language,
            startRatio: clampedStart,
          },
          {
            onStart: () => {
              if (activeSpeechMsgIdRef.current !== myMsgId) return
              speechStarted = true
              speechStartMs = performance.now()
            },
            onProgress: (ratio) => {
              if (activeSpeechMsgIdRef.current !== myMsgId) return
              if (!speechStarted) {
                speechStarted = true
                speechStartMs = performance.now()
              }
              if (ratio > lastRatio) {
                lastRatio = Math.min(1, ratio)
              }
            },
            onMouthPulse: (val) => {
              if (activeSpeechMsgIdRef.current === myMsgId) {
                characterAdapter.setMouthOpen(val)
              }
            },
          },
        )
        .then((res) => {
          if (res.cancelled) {
            if (activeSpeechMsgIdRef.current === myMsgId) {
              getAudioBus().unduck('tts')
            }
            return
          }
          if (activeSpeechMsgIdRef.current === myMsgId) {
            stopSpeechPlayback()
          }
        })
        .catch(() => {
          if (activeSpeechMsgIdRef.current === myMsgId) {
            stopSpeechPlayback()
          }
        })
    },
    [characterAdapter, prefs.language, prefs.pitch, prefs.speed, prefs.voice, stopSpeechPlayback],
  )

  const prepareVoiceReplyBubble = useCallback(
    async (msg: DbMessage, textForSpeech: string, autoPlay: boolean) => {
      // Speech-backed WhatsApp/Telegram voice bubble (plays via WebSpeechTtsEngine on ▶ click)
      const cleanForSpeech = sanitizeTextForSpeech(textForSpeech) || textForSpeech
      const durationEst = estimateSpeechDuration(cleanForSpeech, prefs.speed)
      const cadenceWave = generateSpeechCadenceWaveform(cleanForSpeech, 32)
      if (!isAnonymousChat) {
        await db.messages.update(msg.id, {
          content: '',
          transcript: cleanForSpeech,
          isVoiceMessage: true,
          audioDuration: durationEst,
          waveform: cadenceWave,
        })
      }
      const updatedMsg: DbMessage = {
        ...msg,
        content: '',
        transcript: cleanForSpeech,
        isVoiceMessage: true,
        audioDuration: durationEst,
        waveform: cadenceWave,
      }
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? updatedMsg : m)))
      if (autoPlay) {
        void startSpeechPlayback(updatedMsg, 0)
      }
    },
    [isAnonymousChat, prefs.speed, startSpeechPlayback],
  )

  const startLlmDownload = useCallback(
    async (
      convId: string,
      deviceOverride?: 'webgpu' | 'wasm',
      opts?: { isCachedBoot?: boolean; isWakeFromSleep?: boolean },
    ) => {
      const llm = llmRef.current!
      const machine = onboardingRef.current!
      // Always read fresh preferences so model switches / light-model recovery take effect immediately
      const currentPrefs = loadPreferences()
      const caps = capabilities ?? (await detectDeviceCapabilities())
      const chosenDevice: 'webgpu' | 'wasm' =
        deviceOverride ??
        (currentPrefs.preferredDevice === 'auto'
          ? caps.hasWebGPU
            ? 'webgpu'
            : 'wasm'
          : currentPrefs.preferredDevice)

      const isFirstOnboarding = !currentPrefs.onboardingCompleted
      const lang = currentPrefs.language

      setStatus('downloading')
      // Yield WebGL2 cleanly before WebGPU allocates VRAM & compiles ONNX compute shaders.
      // On initial cached boot WebGL2 is not even mounted yet, so start loading immediately without waiting on rAF!
      characterAdapter.setPerformanceMode?.('suspended')
      if (!opts?.isCachedBoot || opts?.isWakeFromSleep) {
        await yieldFramesForGpu(
          getAdaptiveYieldBeforeInferenceMs(
            memoryPressureLevelRef.current,
            constrainedDeviceRef.current,
          ),
        )
      }

      let clearedInitialBootForNetwork = false
      try {
        await llm.load({
          modelId: currentPrefs.llmModelId,
          dtype: currentPrefs.llmDtype,
          device: chosenDevice,
          onProgress: (p) => {
            if (p.phase === 'downloading' || p.phase === 'loading_cache' || p.phase === 'loading_onnx') {
              if (
                p.phase === 'downloading' &&
                !opts?.isCachedBoot &&
                !clearedInitialBootForNetwork
              ) {
                clearedInitialBootForNetwork = true
                setInitialBootPending(false)
              }
              machine.updateDownloadProgress(
                p.percent,
                p.loadedBytes,
                p.totalBytes,
                p.phase,
                isFirstOnboarding ? t(lang, 'onboarding.stage.brain') : null,
              )
            }
          },
        })
        markLlmModelCached(currentPrefs.llmModelId, currentPrefs.llmDtype)
        setActiveDevice(llm.getActiveDevice())
        machine.markSttReady(true)

        const act4 = machine.markLlmReady()
        isModelSleepingRef.current = false
        setIsModelSleeping(false)
        updatePreferences({ onboardingCompleted: true })
        setStatus('ready')

        // Let WebGPU shader compilation & buffer uploads drain before mounting/resuming WebGL2
        await new Promise<void>((resolve) => {
          window.setTimeout(
            resolve,
            getAdaptiveCooldownAfterLoadMs(
              memoryPressureLevelRef.current,
              constrainedDeviceRef.current,
            ),
          )
        })
        setInitialBootPending(false)
        triggerGpuCooldown(
          getAdaptiveCooldownAfterGenMs(
            memoryPressureLevelRef.current,
            constrainedDeviceRef.current,
          ),
        )
        await refreshComponentsAndStorage()

        if (act4) {
          setEmotion('smile')
          await appendMessage(convId, {
            role: 'assistant',
            content: t(lang, 'onboarding.msg.allReady'),
            emotion: 'smile',
            isOnboarding: true,
          })
        }
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err)
        const msg = rawMsg.toLowerCase()
        if (msg.includes('quota') || msg.includes('space')) {
          machine.setError('space', rawMsg)
        } else if (!navigator.onLine || msg.includes('fetch') || msg.includes('network')) {
          machine.setError('network', rawMsg)
        } else {
          machine.setError('interrupted', rawMsg)
        }
        setInitialBootPending(false)
        setStatus('degraded')
      }
    },
    [appendMessage, capabilities, characterAdapter, refreshComponentsAndStorage, triggerGpuCooldown],
  )

  const activateApiBackend = useCallback(
    async (
      convId: string,
      opts?: {
        isInitialBoot?: boolean
        existingMessagesCount?: number
        activeFacts?: MemoryFact[]
      },
    ) => {
      const llm = llmRef.current!
      const machine = onboardingRef.current!
      const currentPrefs = loadPreferences()
      let apiKey: string
      try {
        apiKey = await loadApiKey()
      } catch {
        machine.enableDegradedMode()
        setStatus('degraded')
        setGlobalError(t(currentPrefs.language, 'settings.model.apiKeyStorageError'))
        return
      }

      cancelDeferredBackgroundAi()
      setPendingImages([])
      isModelSleepingRef.current = false
      setIsModelSleeping(false)
      setInitialBootPending(false)

      const configured = llm.configureApi({
        baseUrl: currentPrefs.apiBaseUrl,
        apiKey,
        model: currentPrefs.apiModel,
      })
      machine.markSttReady(false)

      if (!configured) {
        machine.enableDegradedMode()
        setStatus('degraded')
        setGlobalError(t(currentPrefs.language, 'settings.model.apiIncomplete'))
        return
      }

      setGlobalError(null)
      machine.markLlmReady()
      updatePreferences({ onboardingCompleted: true })
      setStatus('ready')
      characterAdapter.setPerformanceMode?.(constrainedDevice ? 'eco' : 'full', {
        targetFps: constrainedDevice ? 30 : 60,
        autonomousIdle: true,
      })

      if (opts?.isInitialBoot && (opts.existingMessagesCount ?? 0) === 0) {
        const nameFact = opts.activeFacts?.find((f) => f.key === 'name')?.value
        const welcomeText = nameFact
          ? t(currentPrefs.language, 'onboarding.welcomeBackWithName', { name: nameFact })
          : t(currentPrefs.language, 'onboarding.act4')
        await appendMessage(convId, {
          role: 'assistant',
          content: welcomeText,
          emotion: 'smile',
          isOnboarding: true,
        })
        setEmotion('smile')
      }
    },
    [appendMessage, cancelDeferredBackgroundAi, characterAdapter, constrainedDevice],
  )

  const sleepModel = useCallback(
    async (opts?: { immediate?: boolean }) => {
      if (prefsRef.current.llmProvider === 'api') return
      if (!llmRef.current?.isReady() || activeRequestIdRef.current !== null) return
      cancelDeferredBackgroundAi()
      stopSpeechPlayback()
      isModelSleepingRef.current = true
      setIsModelSleeping(true)
      setStatus('sleeping')
      setEmotion('sleepy')
      onboardingRef.current?.markSleeping()
      await llmRef.current?.sleep({ immediate: opts?.immediate })
    },
    [cancelDeferredBackgroundAi, stopSpeechPlayback],
  )

  const wakeModel = useCallback(async (): Promise<boolean> => {
    if (prefsRef.current.llmProvider === 'api') {
      return Boolean(llmRef.current?.isReady())
    }
    if (llmRef.current?.isReady()) {
      isModelSleepingRef.current = false
      setIsModelSleeping(false)
      return true
    }
    if (wakePromiseRef.current) return wakePromiseRef.current
    if (!conversationId) return false
    const promise = (async () => {
      try {
        isModelSleepingRef.current = false
        setIsModelSleeping(false)
        onboardingRef.current?.resumeAlreadyCached()
        await startLlmDownload(conversationId, undefined, { isWakeFromSleep: true })
        return Boolean(llmRef.current?.isReady())
      } finally {
        wakePromiseRef.current = null
      }
    })()
    wakePromiseRef.current = promise
    return promise
  }, [conversationId, startLlmDownload])

  // Configurable background memory management: on mobile defaults to 60s auto-sleep
  // (terminating the worker to free ~3.5 GB of pinned WebGPU + WASM RAM), while desktop keeps alive.
  useEffect(() => {
    if (prefs.llmProvider === 'api') return
    if (!tabHidden || !onboardingState.llmReady || isGenerating || isBgAiBusy) return
    const sleepDelayMs = getBackgroundSleepDelayMs(prefs.backgroundMemoryMode)

    if (sleepDelayMs === null) {
      const timer = window.setTimeout(() => {
        if (document.hidden && !activeRequestIdRef.current) {
          void llmRef.current?.disposeCache().catch(() => undefined)
        }
      }, BACKGROUND_VRAM_TRIM_MS)
      return () => window.clearTimeout(timer)
    }

    if (sleepDelayMs === 0) {
      void sleepModel({ immediate: true })
      return
    }

    const timer = window.setTimeout(() => {
      if (document.hidden && !activeRequestIdRef.current) {
        void sleepModel()
      }
    }, sleepDelayMs)

    const onFreeze = () => {
      if (document.hidden && !activeRequestIdRef.current) {
        void sleepModel({ immediate: true })
      }
    }
    document.addEventListener('freeze', onFreeze)

    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('freeze', onFreeze)
    }
  }, [
    isBgAiBusy,
    isGenerating,
    onboardingState.llmReady,
    prefs.backgroundMemoryMode,
    prefs.llmProvider,
    sleepModel,
    tabHidden,
  ])

  // Initial startup sequence (§5.5 & §15.5)
  useEffect(() => {
    let mounted = true
    const init = async () => {
      const [persistedOk, caps] = await Promise.all([
        requestPersistentStorage(),
        detectDeviceCapabilities(),
      ])
      if (!mounted) return
      setPersisted(persistedOk)
      setCapabilities(caps)

      // Automatically discover & sync all built-in character folders from `public/characters/*/`
      // (lazily hydrating `.iki` JSON only for the active character so startup stays lightweight).
      const builtins = getBuiltinCharacters()
      let allChars = await db.characters.toArray()
      const nowMs = Date.now()
      for (const entry of builtins) {
        if (!allChars.some((c) => c.id === entry.id)) {
          const seeded: DbCharacter = {
            id: entry.id,
            name: entry.name,
            age: entry.age,
            engine: 'iki',
            systemPrompt: entry.systemPrompt,
            voice: entry.voice,
            speed: entry.speed,
            pitch: entry.pitch,
            modelJson: '',
            isBuiltin: true,
            createdAt: nowMs,
            updatedAt: nowMs,
          }
          await db.characters.put(seeded)
          allChars.push(seeded)
        }
      }

      if (allChars.length === 0) {
        const lunaModel = await createDefaultLunaModel('Luna')
        const defaultChar: DbCharacter = {
          id: 'luna-default',
          name: 'Luna',
          age: 22,
          engine: 'iki',
          systemPrompt: DEFAULT_SYSTEM_PROMPT_TEMPLATE,
          voice: 'chiara',
          speed: 1.0,
          pitch: 1.0,
          modelJson: JSON.stringify(lunaModel),
          isBuiltin: true,
          createdAt: nowMs,
          updatedAt: nowMs,
        }
        await db.characters.put(defaultChar)
        allChars = [defaultChar]
      }

      let active = allChars.find((c) => c.id === prefs.activeCharacterId) ?? allChars[0] ?? null
      if (active) {
        const builtinEntry = getBuiltinCharacterById(active.id)
        if (
          builtinEntry &&
          (!active.modelJson || !active.modelJson.includes(builtinEntry.rigVersion))
        ) {
          const hydratedJson = await loadBuiltinCharacterModelJson(builtinEntry, active.name)
          const upgraded: DbCharacter = {
            ...active,
            modelJson: hydratedJson,
            updatedAt: Date.now(),
          }
          await db.characters.put(upgraded)
          active = upgraded
          allChars = allChars.map((c) => (c.id === upgraded.id ? upgraded : c))
        }
      }

      setCharacters(allChars)
      setActiveCharacter(active)

      // Load active conversation or create one
      const convs = await db.conversations.orderBy('updatedAt').reverse().toArray()
      let conv = convs[0]
      if (!conv) {
        conv = await startNewConversation(db, active?.id ?? 'luna-default', 'Chat con Luna')
      }
      conversationIdRef.current = conv.id
      setConversationId(conv.id)

      const existingMessages = await db.messages
        .where('conversationId')
        .equals(conv.id)
        .sortBy('createdAt')
      setMessages(existingMessages)

      void migrateChatTextAtRest(db)
        .then(() => {
          if (mounted) setChatEncryptionStatus('active')
        })
        .catch(() => {
          if (mounted) {
            setChatEncryptionStatus('error')
            setGlobalError(t(prefs.language, 'storage.encryptionError'))
          }
        })

      const activeFacts = await memoryBankRef.current!.getActive()
      setFacts(activeFacts)

      // Initialize lightweight WebSpeech fallback for degraded mode
      const ttsEngine = await ttsRef.current!.init()
      if (ttsEngine) {
        onboardingRef.current!.markTtsReady()
      }

      const startupPrefs = loadPreferences()
      if (startupPrefs.llmProvider === 'api') {
        await activateApiBackend(conv.id, {
          isInitialBoot: true,
          existingMessagesCount: existingMessages.length,
          activeFacts,
        })
        await refreshComponentsAndStorage()
        return
      }

      try {
        await purgeObsoleteModelCache(prefs.llmModelId, prefs.llmDtype)
      } catch {
        // Ignore OPFS cleanup errors so startup is never blocked
      }

      const compStatus = await inspectComponentsStatus()
      setComponents(compStatus)
      const llmComp = compStatus.find((c) => c.id === 'gemma4-e2b')
      if (llmComp?.status === 'downloaded') {
        onboardingRef.current!.markSttReady(true)
      }

      const net = getNetworkStatus()
      if (llmComp?.status === 'downloaded') {
        onboardingRef.current!.resumeAlreadyCached()
        if (existingMessages.length === 0) {
          const nameFact = activeFacts.find((f) => f.key === 'name')?.value
          const welcomeText = nameFact
            ? t(prefs.language, 'onboarding.welcomeBackWithName', { name: nameFact })
            : t(prefs.language, 'onboarding.welcomeBack')
          await appendMessage(conv.id, {
            role: 'assistant',
            content: welcomeText,
            emotion: 'smile',
            isOnboarding: true,
          })
          setEmotion('smile')
        }
        await startLlmDownload(conv.id, undefined, { isCachedBoot: true })
      } else if (existingMessages.length === 0) {
        const steps = onboardingRef.current!.startFresh()
        for (const step of steps) {
          await appendMessage(conv.id, {
            role: 'assistant',
            content: step.text,
            emotion: step.emotion,
            isOnboarding: true,
          })
        }
        if (!caps.hasWebGPU) {
          await appendMessage(conv.id, {
            role: 'assistant',
            content: t(prefs.language, 'onboarding.error.noWebGpu'),
            emotion: 'neutral',
            isOnboarding: true,
          })
        }
        setEmotion(steps[0]?.emotion ?? 'surprised')

        if (net.isMetered && !prefs.meteredDownloadAllowed) {
          onboardingRef.current!.setMeteredPromptPending(true)
          setInitialBootPending(false)
          setStatus('downloading')
        } else {
          await startLlmDownload(conv.id, undefined, { isCachedBoot: false })
        }
      } else {
        if (net.isMetered && !prefs.meteredDownloadAllowed) {
          onboardingRef.current!.setMeteredPromptPending(true)
          setInitialBootPending(false)
        } else {
          await startLlmDownload(conv.id, undefined, { isCachedBoot: false })
        }
      }

      await refreshComponentsAndStorage()
    }

    void init()
    return () => {
      mounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleUpdatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    const next = updatePreferences(patch)
    setPrefs(next)
  }, [])

  // Full reset, but keep identity/onboarding/model-cache state so the user is
  // not forced through onboarding or a multi-GB re-download by mistake.
  const handleResetPrefs = useCallback(() => {
    const current = prefsRef.current
    setPrefs(
      resetPreferences({
        onboardingCompleted: current.onboardingCompleted,
        modelCacheMarkers: current.modelCacheMarkers,
        activeCharacterId: current.activeCharacterId,
        llmProvider: current.llmProvider,
        apiPreset: current.apiPreset,
        apiBaseUrl: current.apiBaseUrl,
        apiModel: current.apiModel,
        preferredDevice: current.preferredDevice,
        llmModelId: current.llmModelId,
        llmDtype: current.llmDtype,
      }),
    )
  }, [])

  const addBondPoints = useCallback(
    (delta: number) => {
      if (isAnonymousChat || delta <= 0) return
      setPrefs((prev) => {
        const nextPoints = Math.min(999, (prev.bondPoints ?? 0) + delta)
        return updatePreferences({ bondPoints: nextPoints })
      })
    },
    [isAnonymousChat],
  )

  // Keep procedural ambient sound engine synced with user choice, volume, and tab visibility
  useEffect(() => {
    ambientSoundRef.current?.setVolume(Math.min(0.32, prefs.volume * 0.28))
  }, [prefs.volume])

  useEffect(() => {
    ambientSoundRef.current?.setMode(prefs.ambientSound)
  }, [prefs.ambientSound])

  useEffect(() => {
    ambientSoundRef.current?.setTabHidden(tabHidden)
  }, [tabHidden])

  // Duck background music while the user is recording a voice message
  useEffect(() => {
    const bus = getAudioBus()
    if (isRecordingVoice) {
      bus.duck('mic')
    } else {
      bus.unduck('mic')
    }
    return () => {
      bus.unduck('mic')
    }
  }, [isRecordingVoice])

  // --- Music pack -------------------------------------------------------------
  // Preferences -> player. Declared before the subscription below so the player is
  // primed with the stored values before any state can be written back.
  useEffect(() => {
    const player = getMusicPlayer()
    player.setVolume(prefs.musicVolume)
    player.setShuffle(prefs.musicShuffle)
    player.setRepeat(prefs.musicRepeat)
  }, [prefs.musicVolume, prefs.musicShuffle, prefs.musicRepeat])

  // Player -> preferences: persist volume / shuffle / repeat / playing state without triggering
  // React state updater calls on 1 Hz `timeupdate` position ticks.
  useEffect(() => {
    const player = getMusicPlayer()
    return player.subscribe((state) => {
      const cur = prefsRef.current
      const patch: Partial<UserPreferences> = {}
      if (Math.abs(cur.musicVolume - state.volume) > 0.001) patch.musicVolume = state.volume
      if (cur.musicShuffle !== state.shuffle) patch.musicShuffle = state.shuffle
      if (cur.musicRepeat !== state.repeat) patch.musicRepeat = state.repeat
      if (cur.musicEnabled !== state.playing) patch.musicEnabled = state.playing
      if (Object.keys(patch).length === 0) return
      const next = updatePreferences(patch)
      setPrefs(next)
    })
  }, [])

  useEffect(() => {
    return () => {
      getMusicPlayer().stop()
      ambientSoundRef.current?.destroy()
    }
  }, [])

  const startFocusTimer = useCallback((durationSec: number, label: string) => {
    const safeSec = Math.max(5, Math.min(3 * 3600, Math.round(durationSec)))
    setFocusTimer({
      endsAt: Date.now() + safeSec * 1000,
      remainingSec: safeSec,
      label: label.trim(),
    })
  }, [])

  const stopFocusTimer = useCallback(() => {
    setFocusTimer(null)
  }, [])

  const resetTicTacToe = useCallback(() => {
    if (trisMoveTimerRef.current !== null) {
      window.clearTimeout(trisMoveTimerRef.current)
      trisMoveTimerRef.current = null
    }
    setTrisBoard(createEmptyBoard())
    setTrisWinInfo(null)
    setTrisLunaThinking(false)
  }, [])

  const openTicTacToe = useCallback(() => {
    resetTicTacToe()
    setTrisOpen(true)
  }, [resetTicTacToe])

  const closeTicTacToe = useCallback(() => {
    if (trisMoveTimerRef.current !== null) {
      window.clearTimeout(trisMoveTimerRef.current)
      trisMoveTimerRef.current = null
    }
    setTrisOpen(false)
    setTrisLunaThinking(false)
  }, [])

  useEffect(() => {
    return () => {
      if (trisMoveTimerRef.current !== null) {
        window.clearTimeout(trisMoveTimerRef.current)
      }
    }
  }, [])

  const finishTrisRound = useCallback(
    (result: TicTacToeWinInfo) => {
      setTrisWinInfo(result)
      setTrisLunaThinking(false)
      if (result.winner === 'X') {
        setTrisScore((s) => ({ ...s, user: s.user + 1 }))
      } else if (result.winner === 'O') {
        setTrisScore((s) => ({ ...s, luna: s.luna + 1 }))
      }
      const nextEmotion: EmotionId =
        result.winner === 'X' ? 'puffed' : result.winner === 'O' ? 'smug' : 'laugh'
      setEmotion(nextEmotion)
      characterAdapter.playExpression(nextEmotion)
      addBondPoints(3)
      if (conversationId) {
        const msgKey =
          result.winner === 'X'
            ? 'tris.chatUserWon'
            : result.winner === 'O'
              ? 'tris.chatLunaWon'
              : 'tris.chatDraw'
        const text = t(prefs.language, msgKey)
        const shouldSpeak = prefs.voiceReplyMode === 'always'
        void appendMessage(conversationId, {
          role: 'assistant',
          content: shouldSpeak ? '' : text,
          rawContent: `${text} [${nextEmotion}]`,
          transcript: shouldSpeak ? text : undefined,
          isVoiceMessage: shouldSpeak,
          emotion: nextEmotion,
        }).then((saved) => {
          if (shouldSpeak) {
            void prepareVoiceReplyBubble(saved, text, prefs.autoPlayVoiceReplies)
          }
        })
      }
    },
    [
      addBondPoints,
      appendMessage,
      characterAdapter,
      conversationId,
      prefs.autoPlayVoiceReplies,
      prefs.language,
      prefs.voiceReplyMode,
      prepareVoiceReplyBubble,
    ],
  )

  const handleTrisSelectCell = useCallback(
    (index: number) => {
      if (trisWinInfo || trisLunaThinking || trisBoard[index] !== null) return
      const nextBoard = [...trisBoard] as TicTacToeBoard
      nextBoard[index] = 'X'
      setTrisBoard(nextBoard)

      const afterUser = evaluateBoard(nextBoard)
      if (afterUser) {
        finishTrisRound(afterUser)
        return
      }

      setTrisLunaThinking(true)
      setEmotion('thinking')
      characterAdapter.playExpression('thinking')
      trisMoveTimerRef.current = window.setTimeout(() => {
        trisMoveTimerRef.current = null
        const lunaIdx = chooseLunaMove(nextBoard)
        if (lunaIdx === null) {
          setTrisLunaThinking(false)
          return
        }
        const afterLunaBoard = [...nextBoard] as TicTacToeBoard
        afterLunaBoard[lunaIdx] = 'O'
        setTrisBoard(afterLunaBoard)

        const afterLuna = evaluateBoard(afterLunaBoard)
        if (afterLuna) {
          finishTrisRound(afterLuna)
        } else {
          setTrisLunaThinking(false)
          setEmotion('smile')
          characterAdapter.playExpression('smile')
        }
      }, 420)
    },
    [characterAdapter, finishTrisRound, trisBoard, trisLunaThinking, trisWinInfo],
  )

  // Countdown tick & completion celebration for active Focus / Pomodoro timer
  useEffect(() => {
    if (!focusTimer) return
    const timerId = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((focusTimer.endsAt - Date.now()) / 1000))
      if (remaining > 0) {
        setFocusTimer((prev) => (prev ? { ...prev, remainingSec: remaining } : null))
        return
      }
      window.clearInterval(timerId)
      const finishedLabel = focusTimer.label
      setFocusTimer(null)
      ambientSoundRef.current?.playGentleChime()
      setEmotion('laugh')
      characterAdapter.playExpression('laugh')
      addBondPoints(4)
      if (conversationId) {
        const msgText = finishedLabel
          ? t(prefs.language, 'stage.timerDoneWithLabel', { label: finishedLabel })
          : t(prefs.language, 'stage.timerDone')
        const shouldSpeak = prefs.voiceReplyMode === 'always'
        void appendMessage(conversationId, {
          role: 'assistant',
          content: shouldSpeak ? '' : msgText,
          rawContent: `${msgText} [laugh]`,
          transcript: shouldSpeak ? msgText : undefined,
          isVoiceMessage: shouldSpeak,
          emotion: 'laugh',
        }).then((saved) => {
          if (shouldSpeak) {
            void prepareVoiceReplyBubble(saved, msgText, prefs.autoPlayVoiceReplies)
          }
        })
      }
    }, 1000)
    return () => window.clearInterval(timerId)
  }, [
    addBondPoints,
    appendMessage,
    characterAdapter,
    conversationId,
    focusTimer?.endsAt,
    focusTimer?.label,
    prefs.autoPlayVoiceReplies,
    prefs.language,
    prefs.voiceReplyMode,
    prepareVoiceReplyBubble,
  ])

  // If the worker had to fall back to WASM (broken WebGPU driver), remember it
  // so later reloads start on the working device instead of failing again.
  useEffect(() => {
    const llm = llmRef.current
    if (!llm) return
    llm.onDeviceChange = (device) => {
      setActiveDevice(device)
      updatePreferences({ preferredDevice: device })
      setPrefs((prev) =>
        prev.preferredDevice === device ? prev : { ...prev, preferredDevice: device },
      )
    }
    llm.onMemoryPressure = (pressure) => {
      setGpuPressure(pressure)
      if (pressure.level !== 'critical') autoCompressedEpochRef.current = null
    }
  }, [])

  const sendTextMessage = useCallback(
    async (
      text: string,
      opts?: {
        existingUserMessageId?: string
        audioPcm16k?: Float32Array
        isVoiceInput?: boolean
        images?: PreparedImageAttachment[]
        gpuAlreadyYielded?: boolean
        /** Regenerating the same turn must not farm bond points. */
        skipBondPoints?: boolean
      },
    ) => {
      const currentPrefs = prefsRef.current
      const trimmed = text.trim()
      const images = opts?.images && opts.images.length > 0 ? opts.images : undefined
      const audioPcm16k = opts?.audioPcm16k
      if ((!trimmed && !images && !audioPcm16k) || !conversationId || !activeCharacter) return
      const session = chatSessionRef.current
      const targetConversationId = conversationId
      const isCurrentSession = () =>
        chatSessionRef.current === session && conversationIdRef.current === targetConversationId

      const effectiveText =
        trimmed ||
        (images
          ? images.length > 1
            ? currentPrefs.language === 'ja'
              ? 'これらの画像を説明して。'
              : currentPrefs.language === 'en'
                ? 'Describe these images.'
                : 'Descrivi queste immagini.'
            : currentPrefs.language === 'ja'
              ? 'この画像を説明して。'
              : currentPrefs.language === 'en'
                ? 'Describe this image.'
                : 'Descrivi questa immagine.'
          : '')

      let userMessageId = opts?.existingUserMessageId
      if (!userMessageId) {
        const savedUser = await appendMessage(conversationId, {
          role: 'user',
          content: opts?.isVoiceInput ? '' : effectiveText,
          imageDataUrl: images?.[0]?.thumbnailDataUrl,
          imageName: images?.[0]?.name,
          imageDataUrls: images?.map((i) => i.thumbnailDataUrl),
          imageNames: images?.map((i) => i.name),
          isVoiceMessage: Boolean(opts?.isVoiceInput),
        })
        userMessageId = savedUser.id
      }
      if (!isCurrentSession()) return

      if (!isAnonymousChat) {
        await db.conversations.update(targetConversationId, { updatedAt: Date.now() })
        if (!isCurrentSession()) return
      }

      let effectiveScene = currentPrefs.stageScene
      let effectiveTimeOfDay = currentPrefs.stageTimeOfDay
      let effectiveWeather = currentPrefs.stageWeather
      let effectiveVoiceReplyMode = currentPrefs.voiceReplyMode

      const intentActions: IntentExecutionActions = {
        setScene: (scene) => {
          if (!isCurrentSession()) return
          effectiveScene = scene
          handleUpdatePrefs({ stageScene: scene })
        },
        setTimeOfDay: (timeOfDay) => {
          if (!isCurrentSession()) return
          effectiveTimeOfDay = timeOfDay
          handleUpdatePrefs({ stageTimeOfDay: timeOfDay })
        },
        setWeather: (weather) => {
          if (!isCurrentSession()) return
          effectiveWeather = weather
          handleUpdatePrefs({ stageWeather: weather })
        },
        setAmbientSound: (sound) => {
          if (!isCurrentSession()) return
          handleUpdatePrefs({ ambientSound: sound })
        },
        playMusic: () => {
          if (!isCurrentSession()) return
          void musicActions.play()
        },
        pauseMusic: () => {
          if (!isCurrentSession()) return
          musicActions.pause()
        },
        nextMusicTrack: () => {
          if (!isCurrentSession()) return
          void musicActions.next()
        },
        previousMusicTrack: () => {
          if (!isCurrentSession()) return
          void musicActions.previous()
        },
        playMusicTrack: (trackId) => {
          if (!isCurrentSession()) return
          void musicActions.play(trackId)
        },
        startFocusTimer: (durationSec, label) => {
          if (!isCurrentSession()) return
          startFocusTimer(durationSec, label)
        },
        stopFocusTimer: () => {
          if (!isCurrentSession()) return
          stopFocusTimer()
        },
        openTicTacToe: () => {
          if (!isCurrentSession()) return
          openTicTacToe()
        },
        closeTicTacToe: () => {
          if (!isCurrentSession()) return
          closeTicTacToe()
        },
        setVoiceReplyMode: (mode) => {
          if (!isCurrentSession()) return
          effectiveVoiceReplyMode = mode
          handleUpdatePrefs({ voiceReplyMode: mode })
        },
        saveMemoryFact: async (key, value) => {
          if (!isCurrentSession() || isAnonymousChat) return
          await memoryBankRef.current!.addManual({ category: 'preference', key, value })
          if (!isCurrentSession()) return
          setFacts(await memoryBankRef.current!.getActive())
          if (!isCurrentSession()) return
          await assemblerRef.current!.invalidate()
        },
        addBondPoints: (points) => {
          if (!isCurrentSession()) return
          addBondPoints(points)
        },
        scheduleSleepAfterReply: () => {
          if (!isCurrentSession()) return
          scheduleDeferredBackgroundAi(async () => {
            if (!isCurrentSession()) return
            await sleepModel()
          }, 3500)
        },
      }

      const matchedIntents = intentRegistryRef.current!.detect(effectiveText, {
        language: currentPrefs.language,
        hasUserImages: Boolean(images && images.length > 0),
        currentScene: currentPrefs.stageScene,
        currentTimeOfDay: currentPrefs.stageTimeOfDay,
        voiceReplyMode: currentPrefs.voiceReplyMode,
        isAnonymousChat,
      })

      if (matchedIntents.length > 0) {
        await intentRegistryRef.current!.runBeforeReply(matchedIntents, intentActions)
        if (!isCurrentSession()) return
      }

      const selfieMatch = matchedIntents.find((m) => m.intent.id === 'selfie')
      const intentRequestedEmotion = intentRegistryRef.current!.resolveRequestedEmotion(matchedIntents)
      const combinedIntentCue = intentRegistryRef.current!.buildCombinedTurnCue(
        matchedIntents,
        currentPrefs.language,
      )

      const shouldReplyAsVoice =
        effectiveVoiceReplyMode === 'always' ||
        (effectiveVoiceReplyMode === 'on-voice' && Boolean(opts?.isVoiceInput))

      // Instant, 100% accurate deterministic reply for pure utility intents (e.g. exact clock/date)
      const directReply = !images
        ? intentRegistryRef.current!.resolveDirectReply(matchedIntents, currentPrefs.language, effectiveText)
        : null
      if (directReply) {
        setEmotion(directReply.emotion)
        characterAdapter.playExpression(directReply.emotion)
        const saved = await appendMessage(conversationId, {
          role: 'assistant',
          content: shouldReplyAsVoice ? '' : directReply.text,
          rawContent: `${directReply.text} [${directReply.emotion}]`,
          transcript: shouldReplyAsVoice ? directReply.text : undefined,
          isVoiceMessage: shouldReplyAsVoice,
          emotion: directReply.emotion,
        })
        if (!isCurrentSession()) return
        if (shouldReplyAsVoice) {
          await prepareVoiceReplyBubble(saved, directReply.text, currentPrefs.autoPlayVoiceReplies)
          if (!isCurrentSession()) return
        }
        setStatus('ready')
        if (matchedIntents.length > 0) {
          await intentRegistryRef.current!.runAfterReply(matchedIntents, intentActions)
        }
        return
      }

      // Auto-wake from background sleep before generating a reply
      if (!llmRef.current?.isReady() && isModelSleepingRef.current) {
        const woke = await wakeModel()
        if (!woke || !isCurrentSession()) return
      }

      // Degraded mode fallback if LLM is not loaded (still supports real in-chat selfies!)
      if (!llmRef.current?.isReady()) {
        if (selfieMatch) {
          const selfieEmotion: EmotionId = intentRequestedEmotion ?? 'smile'
          const selfie = await composeCompanionSelfie({
            adapter: characterAdapter,
            characterName: activeCharacter.name,
            characterId: activeCharacter.id,
            modelJson: activeCharacter.modelJson,
            emotion: selfieEmotion,
            scene: effectiveScene,
            timeOfDay: resolveTimeOfDay(effectiveTimeOfDay),
          })
          if (!isCurrentSession()) return
          const caption = buildSelfieFallbackCaption(currentPrefs.language, selfieEmotion)
          if (selfie) {
            setSelfieFlashSeq((n) => n + 1)
          }
          setEmotion(selfieEmotion)
          characterAdapter.playExpression(selfieEmotion)
          const saved = await appendMessage(conversationId, {
            role: 'assistant',
            content: shouldReplyAsVoice ? '' : caption,
            rawContent: `${caption} [${selfieEmotion}]`,
            transcript: shouldReplyAsVoice ? caption : undefined,
            isVoiceMessage: shouldReplyAsVoice,
            imageDataUrl: selfie?.dataUrl,
            imageName: selfie?.filename,
            emotion: selfieEmotion,
          })
          if (!isCurrentSession()) return
          if (shouldReplyAsVoice) {
            await prepareVoiceReplyBubble(saved, caption, currentPrefs.autoPlayVoiceReplies)
          }
          return
        }

        const fallbackText =
          currentPrefs.llmProvider === 'api'
            ? t(currentPrefs.language, 'settings.model.apiIncomplete')
            : currentPrefs.language === 'ja'
              ? '今は簡易モードです（ローカルAIはまだダウンロードされていません）が、ここにいるよ！'
              : currentPrefs.language === 'en'
                ? "I'm in reduced mode right now (local brain not downloaded yet), but I'm still here with you!"
                : 'Sono in modalità ridotta al momento (il cervello locale non è ancora scaricato), ma sono comunque qui con te!'
        const saved = await appendMessage(conversationId, {
          role: 'assistant',
          content: shouldReplyAsVoice ? '' : fallbackText,
          transcript: shouldReplyAsVoice ? fallbackText : undefined,
          isVoiceMessage: shouldReplyAsVoice,
          emotion: 'smile',
        })
        if (!isCurrentSession()) return
        setEmotion('smile')
        if (shouldReplyAsVoice) {
          await prepareVoiceReplyBubble(saved, fallbackText, currentPrefs.autoPlayVoiceReplies)
        }
        return
      }

      // Cancel any pending OR in-flight background AI work so the user's turn starts immediately
      cancelDeferredBackgroundAi()
      llmRef.current?.abortBackgroundTask()

      setStatus('thinking')
      setGenerationPhase('thinking')
      setIsGenerating(true)
      streamingChannelRef.current!.set('')
      activeRequestIdRef.current = 'active'

      // With lightweight non-MSAA DPR-capped WebGL2 (OffscreenCanvas worker), keep Luna smoothly alive
      // at 15–18 FPS with her thinking expression during local inference — never frozen!
      // In external API mode there is zero local GPU contention, so keep full FPS.
      setEmotion('thinking')
      if (
        currentPrefs.llmProvider !== 'api' &&
        (activeDevice === 'webgpu' || willUseWebGpu || constrainedDevice)
      ) {
        characterAdapter.setPerformanceMode?.('eco', {
          targetFps: constrainedDevice ? 15 : 18,
          autonomousIdle: false,
        })
        characterAdapter.playExpression('thinking')
      } else {
        characterAdapter.playExpression('thinking')
      }

      try {
        // Read directly from the synchronized in-memory message list instead of full-scanning IndexedDB
        // (avoids deserializing dozens of base64 photos/selfies from IndexedDB on every single turn).
        const currentMsgs = messagesRef.current
        const hasCurrentUserTurn = currentMsgs.some((m) => m.id === userMessageId)
        const allConvMsgs: DbMessage[] = hasCurrentUserTurn
          ? currentMsgs
          : [
              ...currentMsgs,
              {
                id: userMessageId,
                conversationId,
                role: 'user' as const,
                content: opts?.isVoiceInput ? '' : effectiveText,
                transcript: opts?.isVoiceInput && effectiveText ? effectiveText : undefined,
                imageDataUrl: images?.[0]?.thumbnailDataUrl,
                imageName: images?.[0]?.name,
                imageDataUrls: images?.map((i) => i.thumbnailDataUrl),
                imageNames: images?.map((i) => i.name),
                isVoiceMessage: Boolean(opts?.isVoiceInput),
                archived: false,
                createdAt: Date.now(),
              },
            ]

        const useCompression = currentPrefs.contextCompressionEnabled && !isAnonymousChat
        const voicePlaceholder = t(currentPrefs.language, 'chat.voiceMessage')
        const transcribingPlaceholder = t(currentPrefs.language, 'chat.transcribing')
        const mappedMsgs: Message[] = allConvMsgs
          .filter((m) => m.role !== 'system' && !m.isOnboarding)
          .map((m) => ({
            id: m.id,
            role: m.role,
            content:
              m.rawContent ||
              m.content ||
              (m.transcript &&
              m.transcript !== voicePlaceholder &&
              m.transcript !== transcribingPlaceholder
                ? m.transcript
                : '') ||
              (m.imageDataUrl ? '[Immagine allegata]' : ''),
            createdAt: m.createdAt,
            archived: m.archived,
          }))

        // When compression is enabled, skip already-archived messages (already folded into L2) so L3 actually shrinks
        const activeHistoryMsgs: Message[] = useCompression
          ? mappedMsgs.filter((m) => !m.archived || m.id === userMessageId)
          : mappedMsgs
        let contextMsgs: Message[] =
          activeHistoryMsgs.length > 0 ? activeHistoryMsgs : mappedMsgs.slice(-1)

        // For native audio-in turns, strip the UI placeholder ("Messaggio vocale") so Gemma 4 hears the raw audio cleanly.
        if (contextMsgs.length > 0) {
          const last = contextMsgs[contextMsgs.length - 1]!
          if (last.role === 'user') {
            if (opts?.isVoiceInput && !effectiveText) {
              last.content = ''
            } else if (!last.content && effectiveText) {
              last.content = effectiveText
            }
          }
        }

        const withIntentCue = (msgs: Message[]): Message[] =>
          combinedIntentCue && msgs.length > 0
            ? msgs.map((m, idx) =>
                idx === msgs.length - 1 && m.role === 'user'
                  ? { ...m, content: `${m.content}${combinedIntentCue}` }
                  : m,
              )
            : msgs

        const baseL0 = renderSystemPrompt(activeCharacter.systemPrompt, activeCharacter.name)
        const resolvedTime = resolveTimeOfDay(effectiveTimeOfDay)
        const langDirective = formatLanguageDirective(currentPrefs.language)
        const l0 = `${baseL0}${langDirective ? `\n${langDirective}` : ''}\n${formatLocalTimeContext(currentPrefs.language)}\n${formatCompanionPresenceContext(
          currentPrefs.language,
          effectiveScene,
          resolvedTime,
          effectiveWeather,
        )}\n${formatBondContext(currentPrefs.language, currentPrefs.bondPoints)}`
        const useMemory = currentPrefs.memoryEnabled && !isAnonymousChat
        const currentFacts = useMemory ? await memoryBankRef.current!.getActive() : []
        if (!isCurrentSession()) return
        const l1 = useMemory
          ? formatMemoryBank(currentFacts, tokenCounterRef.current!, 250)
          : ''
        const latestSummary = useCompression
          ? await summaryMgrRef.current!.getLatestSummary(targetConversationId)
          : null
        if (!isCurrentSession()) return
        let l2 = latestSummary?.content ?? ''

        let assembled = await assemblerRef.current!.build({
          l0,
          l1,
          l2,
          messages: withIntentCue(contextMsgs),
        })
        if (!isCurrentSession()) return

        // Google AI Edge Gallery-style threshold compression: ONLY when approaching the token limit (~75%)
        // and compression is enabled — runs cleanly before generation with visible status (never while typing!).
        if (useCompression && assembled.budget.shouldCompact) {
          const priorHistory = contextMsgs.slice(0, -1)
          const toCompress = selectMessagesToCompress(priorHistory, 4)
          if (toCompress.length >= 2) {
            setGenerationPhase('compressing')
            const bridge = new WorkerLlmBridge(llmRef.current!)
            const archivedIds = new Set<string>()
            const summary = await summaryMgrRef.current!
              .refreshIfNeeded({
                conversationId,
                overflowMessages: toCompress,
                llmBridge: bridge,
                customSummaryPrompt: currentPrefs.customSummaryPrompt,
                forceCompress: true,
                onMessagesArchived: (ids) => {
                  if (!isCurrentSession()) return
                  for (const id of ids) archivedIds.add(id)
                  setMessages((prev) => {
                    const next = prev.map((m) => (archivedIds.has(m.id) ? { ...m, archived: true } : m))
                    messagesRef.current = next
                    return next
                  })
                },
                isCurrent: isCurrentSession,
              })
              .catch(() => null)
            if (!isCurrentSession()) return
            if (summary?.content) {
              l2 = summary.content
              if (archivedIds.size > 0) {
                contextMsgs = contextMsgs.filter(
                  (m) => !archivedIds.has(m.id) || m.id === userMessageId,
                )
              }
              assembled = await assemblerRef.current!.build({
                l0,
                l1,
                l2,
                messages: withIntentCue(contextMsgs),
              })
              if (!isCurrentSession()) return
            }
            setGenerationPhase('thinking')
          }
        }

        setContextBudget(assembled.budget)
        setCacheEpoch(assembled.cacheEpoch)

        const runGen = async () =>
          llmRef.current!.generate(assembled.messages, {
            maxNewTokens: getAdaptiveMaxNewTokens(
              currentPrefs.maxNewTokens || 512,
              memoryPressureLevelRef.current,
            ),
            stream: true,
            cacheEpoch: assembled.cacheEpoch,
            imageMessageId: images ? userMessageId : undefined,
            audioPcm16k,
            images: images?.map((i) => ({ rgba: i.rgba, width: i.width, height: i.height })),
            temperature: currentPrefs.temperature,
            topP: currentPrefs.topP,
            topK: currentPrefs.topK,
            enableThinking: currentPrefs.thinkingEnabled,
            onToken: (partial) => {
              if (!isCurrentSession()) return
              activeRequestIdRef.current = 'active'
              const cleanPartial = partial.replace(/\[(?:selfie|foto|photo|snap|pic)[^\]]*\]?/gi, '').trimEnd()
              streamingChannelRef.current!.set(cleanPartial)
            },
            onProgress: (p) => {
              if (p.phase === 'downloading' || p.phase === 'loading_cache' || p.phase === 'loading_onnx') {
                onboardingRef.current?.updateDownloadProgress(p.percent, p.loadedBytes, p.totalBytes, p.phase)
              }
            },
          })

        let gen = await runGen()
        if (!isCurrentSession()) return
        let normalized = normalizeResponse(gen.text, l0)

        // An empty reply already falls back to the local greeting below; regenerating it
        // pays a second full TTFT for no benefit. A prompt leak can often be repaired
        // deterministically by keeping the text before the leak — no second prefill.
        if (normalized.reason === 'prompt_leak' && !gen.aborted) {
          const repaired = repairPromptLeakText(gen.text, l0)
          if (repaired) {
            const fixed = normalizeResponse(repaired, l0)
            if (!fixed.needsRegenerate) {
              normalized = fixed
              streamingChannelRef.current!.set('')
            }
          }
        }
        if (normalized.needsRegenerate && normalized.reason !== 'empty' && !gen.aborted) {
          gen = await runGen()
          if (!isCurrentSession()) return
          normalized = normalizeResponse(gen.text, l0)
        }
        activeRequestIdRef.current = null
        if (gen.stats) {
          setLastGenStats(gen.stats)
        }

        // Only attach a selfie when the user explicitly asked for one (never on spontaneous model hallucinations)
        const shouldAttachSelfie = !gen.aborted && Boolean(selfieMatch)

        const replyEmotion: EmotionId = shouldAttachSelfie
          ? (intentRequestedEmotion ??
            (normalized.emotion !== 'neutral' ? normalized.emotion : 'smile'))
          : (intentRequestedEmotion ?? normalized.emotion)

        let finalText =
          normalized.text ||
          (currentPrefs.language === 'ja'
            ? 'うん、ここにいるよ！話して？'
            : currentPrefs.language === 'en'
              ? "I'm here, tell me!"
              : 'Eccomi, dimmi pure!')

        let replacedWithSelfieFallback = false
        if (shouldAttachSelfie && isAiPhotoRefusal(finalText)) {
          finalText = buildSelfieFallbackCaption(currentPrefs.language, replyEmotion)
          replacedWithSelfieFallback = true
        }

        streamingChannelRef.current!.set('')
        setGenerationPhase('idle')
        setEmotion(replyEmotion)
        setIsGenerating(false)
        // Non-blocking cooldown only defers particles/CSS effects (0 ms delay for reply & expression!)
        triggerGpuCooldown(
          getAdaptiveCooldownAfterGenMs(
            memoryPressureLevelRef.current,
            constrainedDeviceRef.current,
          ),
        )
        characterAdapter.setPerformanceMode?.(constrainedDevice ? 'eco' : 'full', {
          targetFps: constrainedDevice ? 30 : 60,
          autonomousIdle: true,
        })

        let selfieAttachment: { dataUrl: string; filename: string } | null = null
        if (shouldAttachSelfie) {
          selfieAttachment = await composeCompanionSelfie({
            adapter: characterAdapter,
            characterName: activeCharacter.name,
            characterId: activeCharacter.id,
            modelJson: activeCharacter.modelJson,
            emotion: replyEmotion,
            scene: effectiveScene,
            timeOfDay: resolvedTime,
          })
          if (!isCurrentSession()) return
          if (selfieAttachment) {
            setSelfieFlashSeq((n) => n + 1)
          }
        }

        characterAdapter.playExpression(replyEmotion)

        // Never persist `[selfie]` in rawContent (prevents few-shot selfie repetition on future turns);
        // keep exact raw model output on normal turns so incremental KV-cache hits cleanly.
        const rawWithoutSelfie = gen.text
          .replace(/\s*\[(?:selfie|foto|photo|snap|pic)[^\]]*\]/gi, '')
          .trim()
        const savedReply = await appendMessage(conversationId, {
          role: 'assistant',
          content: shouldReplyAsVoice ? '' : finalText,
          rawContent: replacedWithSelfieFallback
            ? `${finalText} [${replyEmotion}]`
            : rawWithoutSelfie || finalText,
          transcript: shouldReplyAsVoice ? finalText : undefined,
          isVoiceMessage: shouldReplyAsVoice,
          imageDataUrl: selfieAttachment?.dataUrl,
          imageName: selfieAttachment?.filename,
          emotion: replyEmotion,
        })
        if (!isCurrentSession()) return

        if (shouldReplyAsVoice && !gen.aborted) {
          await prepareVoiceReplyBubble(
            savedReply,
            finalText,
            currentPrefs.autoPlayVoiceReplies,
          )
          if (!isCurrentSession()) return
        }
        if (!gen.aborted && !opts?.skipBondPoints) {
          addBondPoints(shouldAttachSelfie ? 3 : 1)
        }
        setStatus('ready')

        if (!gen.aborted && matchedIntents.length > 0) {
          await intentRegistryRef.current!.runAfterReply(matchedIntents, intentActions)
          if (!isCurrentSession()) return
        }

        // Optional Memory Bank learning ONLY when user explicitly enabled Memory Bank
        // (context compression now runs cleanly at the 75% threshold instead of colliding with typing!).
        if (!isAnonymousChat && currentPrefs.memoryEnabled) {
          const bridge = new WorkerLlmBridge(llmRef.current!)
          userTurnCounterRef.current += 1
          const shouldLearn = userTurnCounterRef.current % MEMORY_REFRESH_EVERY === 0

          if (!shouldLearn) {
            // Regex-only fast fact extraction uses zero WebGPU — run immediately
            const latestUser = contextMsgs.filter((m) => m.role === 'user').slice(-1)
            void memoryBankRef.current!
              .learnFromMessages(latestUser, null, undefined, isCurrentSession)
              .then((updatedFacts) => {
                if (isCurrentSession()) setFacts(updatedFacts)
              })
              .catch(() => undefined)
          } else {
            const recentSnapshot = contextMsgs.slice(-MEMORY_REFRESH_EVERY)
            const customExtract = currentPrefs.customExtractionPrompt
            scheduleDeferredBackgroundAi(async () => {
              if (!isCurrentSession()) return
              const updatedFacts = await memoryBankRef.current!.learnFromMessages(
                recentSnapshot,
                bridge,
                customExtract,
                isCurrentSession,
              )
              if (isCurrentSession()) setFacts(updatedFacts)
            })
          }
        }
      } catch (err) {
        if (!isCurrentSession()) return
        streamingChannelRef.current!.set('')
        setIsGenerating(false)
        characterAdapter.setPerformanceMode?.(constrainedDevice ? 'eco' : 'full', {
          targetFps: constrainedDevice ? 30 : 60,
          autonomousIdle: true,
        })
        setStatus('ready')
        setGlobalError(err instanceof Error ? err.message : String(err))
      } finally {
        if (isCurrentSession()) {
          if (activeRequestIdRef.current === 'active') {
            activeRequestIdRef.current = null
          }
          setGenerationPhase('idle')
          setIsGenerating(false)
          if (llmRef.current?.isReady()) {
            onboardingRef.current?.markLlmReady()
          }
        }
      }
    },
    [
      activeCharacter,
      activeDevice,
      addBondPoints,
      appendMessage,
      cancelDeferredBackgroundAi,
      characterAdapter,
      closeTicTacToe,
      constrainedDevice,
      conversationId,
      handleUpdatePrefs,
      isAnonymousChat,
      openTicTacToe,
      prepareVoiceReplyBubble,
      scheduleDeferredBackgroundAi,
      sleepModel,
      startFocusTimer,
      stopFocusTimer,
      wakeModel,
      willUseWebGpu,
    ],
  )

  const handleSelectImages = useCallback(async (files: File[]) => {
    if (prefsRef.current.llmProvider === 'api') return
    const session = chatSessionRef.current
    try {
      const remaining = MAX_IMAGES_PER_MESSAGE - pendingImages.length
      if (remaining <= 0) return
      const slice = files.slice(0, remaining)
      const prepared = await Promise.all(slice.map((f) => prepareImageAttachment(f)))
      if (chatSessionRef.current !== session) return
      setPendingImages((prev) => [...prev, ...prepared].slice(0, MAX_IMAGES_PER_MESSAGE))
    } catch (err) {
      if (chatSessionRef.current === session) {
        setGlobalError(err instanceof Error ? err.message : String(err))
      }
    }
  }, [pendingImages.length])

  const handleRemoveImage = useCallback((id: string) => {
    setPendingImages((prev) => prev.filter((img) => img.id !== id))
  }, [])

  const handleRegenerateMessage = useCallback(
    (messageId: string) => {
      const busy = status === 'thinking' || generationPhase !== 'idle'
      if (busy) return
      const all = messagesRef.current
      const idx = all.findIndex((m) => m.id === messageId)
      if (!canRegenerateMessageAt(all, idx, busy)) return

      let userIdx = idx - 1
      while (userIdx >= 0 && all[userIdx]!.role !== 'user') userIdx--
      if (userIdx < 0) return
      const userMessage = all[userIdx]!
      const text = getResendText(userMessage)
      if (!text) return

      void (async () => {
        const ok = await truncateMessagesFrom(idx)
        if (!ok) return
        // Reuse the original user turn instead of appending a duplicate one.
        await sendTextMessage(text, {
          existingUserMessageId: userMessage.id,
          skipBondPoints: true,
        })
      })()
    },
    [generationPhase, sendTextMessage, status, truncateMessagesFrom],
  )

  const handleSend = useCallback(
    (text: string) => {
      const imgs = prefsRef.current.llmProvider === 'api' ? [] : pendingImages
      setPendingImages([])
      void sendTextMessage(text, imgs.length > 0 ? { images: imgs } : undefined)
    },
    [pendingImages, sendTextMessage],
  )

  const handleVoiceRecorded = useCallback(
    async (blob: Blob, durationSec: number) => {
      if (prefsRef.current.llmProvider === 'api') return
      if (!conversationId || !activeCharacter) return
      const session = chatSessionRef.current
      const targetConversationId = conversationId
      const isCurrentSession = () =>
        chatSessionRef.current === session && conversationIdRef.current === targetConversationId
      setStatus('listening')
      let suspendedForAsr = false
      try {
        let waveform: number[] = generateSpeechCadenceWaveform('messaggio vocale', 32)
        let audioPcm16k: Float32Array | undefined
        try {
          const ctx = new AudioContext()
          const arr = await blob.arrayBuffer()
          const decoded = await ctx.decodeAudioData(arr)
          waveform = computeWaveformFromAudioBuffer(decoded, 36)
          audioPcm16k = await resampleTo16kMono(decoded)
          await ctx.close()
        } catch {
          // Keep fallback waveform if browser cannot decode recorder mime
        }
        if (!isCurrentSession()) return

        const blobId = crypto.randomUUID()
        if (isAnonymousChat) {
          ephemeralAudioBlobsRef.current.set(blobId, blob)
        } else {
          await db.audioBlobs.put({
            id: blobId,
            mimeType: blob.type || 'audio/webm',
            sampleRate: 16000,
            blob,
            createdAt: Date.now(),
          })
          if (!isCurrentSession()) {
            await db.audioBlobs.delete(blobId)
            return
          }
        }

        const imgs = pendingImages
        if (imgs.length > 0) setPendingImages([])

        const canTranscribe = Boolean(
          audioPcm16k && (llmRef.current?.isReady() || isModelSleepingRef.current),
        )
        const voicePlaceholder = t(prefs.language, 'chat.voiceMessage')
        const initialTranscript = canTranscribe
          ? t(prefs.language, 'chat.transcribing')
          : voicePlaceholder

        const userVoiceMsg = await appendMessage(conversationId, {
          role: 'user',
          content: '',
          audioBlobId: blobId,
          audioDuration: durationSec,
          waveform,
          transcript: initialTranscript,
          isVoiceMessage: true,
          imageDataUrl: imgs[0]?.thumbnailDataUrl,
          imageName: imgs[0]?.name,
          imageDataUrls: imgs.length > 0 ? imgs.map((i) => i.thumbnailDataUrl) : undefined,
          imageNames: imgs.length > 0 ? imgs.map((i) => i.name) : undefined,
        })
        if (!isCurrentSession()) return

        if (!canTranscribe || !audioPcm16k) {
          setStatus('ready')
          return
        }

        if (!llmRef.current?.isReady() && isModelSleepingRef.current) {
          const woke = await wakeModel()
          if (!isCurrentSession()) return
          if (!woke) {
            if (!isAnonymousChat) {
              await db.messages.update(userVoiceMsg.id, { transcript: voicePlaceholder })
            }
            if (!isCurrentSession()) return
            setMessages((prev) =>
              prev.map((m) =>
                m.id === userVoiceMsg.id ? { ...m, transcript: voicePlaceholder } : m,
              ),
            )
            return
          }
        }

        // Cancel any pending OR in-flight background AI work before running ASR on WebGPU
        cancelDeferredBackgroundAi()
        llmRef.current?.abortBackgroundTask()

        const needsGpuYield = activeDevice === 'webgpu' || willUseWebGpu || constrainedDevice
        setGenerationPhase('thinking')
        setIsGenerating(true)
        streamingChannelRef.current!.set('')
        setEmotion('thinking')
        if (needsGpuYield) {
          characterAdapter.setPerformanceMode?.('eco', {
            targetFps: constrainedDevice ? 15 : 18,
            autonomousIdle: false,
          })
          characterAdapter.playExpression('thinking')
          suspendedForAsr = true
        }

        // Transcribe FIRST (greedy ASR) so the reply is generated from clean text tokens
        // with full reasoning quality, preserved KV-cache, multi-turn memory, and selfie detection.
        let transcribedText = ''
        let asrAborted = false
        activeRequestIdRef.current = 'transcribe'
        try {
          const asr = await llmRef.current!.transcribe(audioPcm16k.slice(), prefs.language)
          asrAborted = asr.aborted
          transcribedText = asr.aborted ? '' : cleanAsrTranscript(asr.text)
        } catch {
          transcribedText = ''
        } finally {
          if (activeRequestIdRef.current === 'transcribe') {
            activeRequestIdRef.current = null
          }
        }
        if (!isCurrentSession()) return

        const savedTranscript = transcribedText || voicePlaceholder
        if (!isAnonymousChat) {
          await db.messages.update(userVoiceMsg.id, { transcript: savedTranscript })
          if (!isCurrentSession()) return
        }
        setMessages((prev) =>
          prev.map((m) => (m.id === userVoiceMsg.id ? { ...m, transcript: savedTranscript } : m)),
        )

        if (asrAborted) {
          setGenerationPhase('idle')
          setIsGenerating(false)
          if (suspendedForAsr) {
            characterAdapter.setPerformanceMode?.(constrainedDevice ? 'eco' : 'full', {
              targetFps: constrainedDevice ? 30 : 60,
              autonomousIdle: true,
            })
          }
          setStatus('ready')
          return
        }

        onboardingRef.current?.markSttReady(true)

        if (transcribedText) {
          await sendTextMessage(transcribedText, {
            existingUserMessageId: userVoiceMsg.id,
            isVoiceInput: true,
            images: imgs.length > 0 ? imgs : undefined,
            gpuAlreadyYielded: suspendedForAsr,
          })
        } else {
          // Graceful fallback to direct multimodal audio-in only when ASR returned empty text
          await sendTextMessage('', {
            existingUserMessageId: userVoiceMsg.id,
            audioPcm16k,
            isVoiceInput: true,
            images: imgs.length > 0 ? imgs : undefined,
            gpuAlreadyYielded: suspendedForAsr,
          })
        }
      } catch (err) {
        if (!isCurrentSession()) return
        setGenerationPhase('idle')
        setIsGenerating(false)
        if (suspendedForAsr) {
          characterAdapter.setPerformanceMode?.(constrainedDevice ? 'eco' : 'full', {
            targetFps: constrainedDevice ? 30 : 60,
            autonomousIdle: true,
          })
        }
        setStatus('ready')
        setGlobalError(err instanceof Error ? err.message : String(err))
      }
    },
    [
      activeCharacter,
      activeDevice,
      appendMessage,
      characterAdapter,
      constrainedDevice,
      conversationId,
      isAnonymousChat,
      pendingImages,
      prefs.language,
      sendTextMessage,
      willUseWebGpu,
    ],
  )

  const handleTogglePlay = useCallback(
    async (messageId: string) => {
      const msg = messagesRef.current.find((m) => m.id === messageId)
      if (!msg) return

      // If this speech-backed message is already playing, pause/stop it
      if (activeSpeechMsgIdRef.current === messageId) {
        stopSpeechPlayback()
        return
      }

      // Stop any active audio or speech playback first (one at a time)
      stopSpeechPlayback()

      if (msg.audioBlobId) {
        const ephBlob = ephemeralAudioBlobsRef.current.get(msg.audioBlobId)
        if (ephBlob) {
          await playbackRef.current?.playBlob(messageId, ephBlob)
          return
        }
        const record = await db.audioBlobs.get(msg.audioBlobId)
        if (record) {
          await playbackRef.current?.playBlob(messageId, record.blob)
          return
        }
      }

      // Speech-backed companion voice bubble
      await startSpeechPlayback(msg, 0)
    },
    [startSpeechPlayback, stopSpeechPlayback],
  )

  const handleTogglePlayClick = useCallback(
    (id: string) => {
      void handleTogglePlay(id)
    },
    [handleTogglePlay],
  )

  const handleSeek = useCallback(
    (messageId: string, seconds: number) => {
      const msg = messagesRef.current.find((m) => m.id === messageId)
      if (msg && !msg.audioBlobId && (msg.transcript || msg.content)) {
        const dur = Math.max(
          0.8,
          msg.audioDuration ?? estimateSpeechDuration(msg.transcript || msg.content, prefs.speed),
        )
        const ratio = Math.max(0, Math.min(0.95, seconds / dur))
        void startSpeechPlayback(msg, ratio)
        return
      }
      playbackRef.current?.seek(messageId, seconds)
    },
    [prefs.speed, startSpeechPlayback],
  )

  const resetChatContext = useCallback(async (): Promise<number | null> => {
    const session = ++chatSessionRef.current
    conversationIdRef.current = ''
    activeRequestIdRef.current = null
    llmRef.current?.abortActiveGeneration()
    llmRef.current?.abortBackgroundTask()
    cancelDeferredBackgroundAi()
    playbackRef.current?.stop()
    stopSpeechPlayback()
    ephemeralAudioBlobsRef.current.clear()
    streamingChannelRef.current!.set('')
    setPendingImages([])
    setExternalDraft(null)
    setChatResetKey((key) => key + 1)
    setIsRecordingVoice(false)
    setIsUserTyping(false)
    isUserTypingRef.current = false
    lastTypingAtRef.current = 0
    setMessages([])
    messagesRef.current = []
    setContextBudget(null)
    setLastGenStats(null)
    setGenerationPhase('idle')
    setIsGenerating(false)
    await assemblerRef.current?.invalidate()
    setCacheEpoch(assemblerRef.current?.getEpoch() ?? 1)
    if (chatSessionRef.current !== session) return null
    await clearAllConversations(db)
    return chatSessionRef.current === session ? session : null
  }, [cancelDeferredBackgroundAi, stopSpeechPlayback])

  const handleNewChat = useCallback(async () => {
    const session = await resetChatContext()
    if (session === null) return
    const conv = await startNewConversation(
      db,
      activeCharacter?.id ?? 'luna-default',
      `Chat ${new Date().toLocaleTimeString()}`,
    )
    if (chatSessionRef.current !== session) {
      await db.conversations.delete(conv.id)
      return
    }
    if (llmRef.current?.isReady()) {
      onboardingRef.current?.markLlmReady()
    }
    setIsAnonymousChat(false)
    conversationIdRef.current = conv.id
    setConversationId(conv.id)
    setEmotion('smile')
  }, [activeCharacter, resetChatContext])

  const handleNewAnonymousChat = useCallback(async () => {
    const session = await resetChatContext()
    if (session === null) return
    if (llmRef.current?.isReady()) {
      onboardingRef.current?.markLlmReady()
    }
    const anonId = `anon-${crypto.randomUUID()}`
    setIsAnonymousChat(true)
    conversationIdRef.current = anonId
    setConversationId(anonId)
    setEmotion('smile')
  }, [resetChatContext])

  const handleManualCompressContext = useCallback(async () => {
    if (
      isAnonymousChat ||
      !conversationId ||
      !llmRef.current?.isReady() ||
      activeRequestIdRef.current !== null
    ) {
      return
    }
    const currentPrefs = prefsRef.current
    const session = chatSessionRef.current
    const targetConversationId = conversationId
    const isCurrentSession = () =>
      chatSessionRef.current === session && conversationIdRef.current === targetConversationId
    const unarchived: Message[] = messagesRef.current
      .filter((m) => m.role !== 'system' && !m.isOnboarding && !m.archived)
      .map((m) => ({
        id: m.id,
        role: m.role,
        content: m.rawContent || m.content || m.transcript || '',
        createdAt: m.createdAt,
        archived: m.archived,
      }))
    const toCompress = selectMessagesToCompress(unarchived, 4)
    if (toCompress.length < 2) return

    cancelDeferredBackgroundAi()
    setStatus('thinking')
    setGenerationPhase('compressing')
    setIsGenerating(true)
    activeRequestIdRef.current = 'compress'
    try {
      const bridge = new WorkerLlmBridge(llmRef.current!)
      const archivedIds = new Set<string>()
      const summary = await summaryMgrRef.current!.refreshIfNeeded({
        conversationId,
        overflowMessages: toCompress,
        llmBridge: bridge,
        customSummaryPrompt: currentPrefs.customSummaryPrompt,
        forceCompress: true,
        onMessagesArchived: (ids) => {
          if (!isCurrentSession()) return
          for (const id of ids) archivedIds.add(id)
          setMessages((prev) => {
            const next = prev.map((m) => (archivedIds.has(m.id) ? { ...m, archived: true } : m))
            messagesRef.current = next
            return next
          })
        },
        isCurrent: isCurrentSession,
      })
      if (!isCurrentSession()) return
      if (summary?.content) {
        await assemblerRef.current!.invalidate()
        if (!isCurrentSession()) return
        setCacheEpoch(assemblerRef.current!.getEpoch())
        setContextBudget((prev) => {
          if (!prev) return null
          const retainedMsgs = unarchived.filter((m) => !archivedIds.has(m.id))
          const newL2 = tokenCounterRef.current!.count(`## Dove eravamo rimasti\n${summary.content}`)
          const newL3 = tokenCounterRef.current!.countMessages(retainedMsgs)
          const totalTokens = prev.l0Tokens + prev.l1Tokens + newL2 + newL3 + 4
          const utilization = totalTokens / prev.totalBudget
          return {
            ...prev,
            l2Tokens: newL2,
            l3Tokens: newL3,
            totalTokens,
            utilization,
            shouldCompact: utilization >= effectiveCompactThreshold,
          }
        })
      }
    } catch (err) {
      if (isCurrentSession()) {
        setGlobalError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (!isCurrentSession()) return
      if (activeRequestIdRef.current === 'compress') {
        activeRequestIdRef.current = null
      }
      setGenerationPhase('idle')
      setIsGenerating(false)
      setStatus('ready')
    }
  }, [cancelDeferredBackgroundAi, conversationId, effectiveCompactThreshold, isAnonymousChat])

  // Countermeasure while there is still time: when the predictive guard reports
  // critical memory, compact the oldest turns once instead of waiting for the
  // GPU device to die mid-generation.
  useEffect(() => {
    if (
      gpuPressure?.level === 'critical' &&
      !isApiMode &&
      !isGenerating &&
      onboardingState.llmReady &&
      prefs.contextCompressionEnabled &&
      conversationId &&
      autoCompressedEpochRef.current === null
    ) {
      autoCompressedEpochRef.current = cacheEpoch
      void handleManualCompressContext()
    }
  }, [
    cacheEpoch,
    conversationId,
    gpuPressure,
    handleManualCompressContext,
    isApiMode,
    isGenerating,
    onboardingState.llmReady,
    prefs.contextCompressionEnabled,
  ])

  const handleDownloadComponent = useCallback(
    async (id: ComponentId) => {
      if (id === 'gemma4-e2b' && conversationId) {
        await startLlmDownload(conversationId)
      }
    },
    [conversationId, startLlmDownload],
  )

  const handleDownloadAllComponents = useCallback(async () => {
    await handleDownloadComponent('gemma4-e2b')
  }, [handleDownloadComponent])

  // Stable memoized props for memo(CharacterCanvas), memo(Chat), and memo(InputBar)
  const intentCatalog = useMemo(() => intentRegistryRef.current!.getCatalog(), [])
  const pendingImagePreviews = useMemo(
    () =>
      pendingImages.map((img) => ({
        id: img.id,
        name: img.name,
        thumbnailDataUrl: img.thumbnailDataUrl,
      })),
    [pendingImages],
  )
  const handleSelectIntentExample = useCallback((example: string) => {
    setExternalDraft((prev) => ({ text: example, seq: (prev?.seq ?? 0) + 1 }))
  }, [])
  const handleSelectScene = useCallback(
    (stageScene: UserPreferences['stageScene']) => handleUpdatePrefs({ stageScene }),
    [handleUpdatePrefs],
  )
  const handleSelectTimeOfDay = useCallback(
    (stageTimeOfDay: UserPreferences['stageTimeOfDay']) => handleUpdatePrefs({ stageTimeOfDay }),
    [handleUpdatePrefs],
  )
  const handleSelectWeather = useCallback(
    (stageWeather: UserPreferences['stageWeather']) => handleUpdatePrefs({ stageWeather }),
    [handleUpdatePrefs],
  )
  const handleSelectAmbientSound = useCallback(
    (ambientSound: UserPreferences['ambientSound']) => handleUpdatePrefs({ ambientSound }),
    [handleUpdatePrefs],
  )
  const handleInteractEmotion = useCallback(
    (next: EmotionId) => {
      setEmotion(next)
      if (next === 'smitten' || next === 'shy' || next === 'laugh') {
        addBondPoints(2)
      }
    },
    [addBondPoints],
  )
  const handlePoke = useCallback(() => {
    const next = characterAdapter.poke()
    setEmotion(next)
    addBondPoints(2)
  }, [addBondPoints, characterAdapter])
  const handleSelectImagesClick = useCallback(
    (files: File[]) => {
      void handleSelectImages(files)
    },
    [handleSelectImages],
  )
  const handleStopGeneration = useCallback(() => {
    llmRef.current?.abortActiveGeneration()
    setStatus('ready')
  }, [])
  const handleVoiceRecordedClick = useCallback(
    (blob: Blob, dur: number) => {
      void handleVoiceRecorded(blob, dur)
    },
    [handleVoiceRecorded],
  )
  const handleVoiceError = useCallback((msg: string) => setGlobalError(msg), [])
  const handleOpenCharacter = useCallback(() => setCharacterModalOpen(true), [])
  const handleOpenMemory = useCallback(() => setMemoryOpen(true), [])
  const handleNewChatClick = useCallback(() => {
    void handleNewChat()
  }, [handleNewChat])
  const handleNewAnonymousChatClick = useCallback(() => {
    void handleNewAnonymousChat()
  }, [handleNewAnonymousChat])
  const handleOpenSettings = useCallback(() => {
    setSettingsTab('base')
    setSettingsOpen(true)
    void refreshComponentsAndStorage()
    void refreshPrivacyStats()
  }, [refreshComponentsAndStorage, refreshPrivacyStats])
  const handleWakeClick = useCallback(() => {
    void wakeModel()
  }, [wakeModel])
  const handleConfirmMetered = useCallback(() => {
    handleUpdatePrefs({ meteredDownloadAllowed: true })
    onboardingRef.current!.setMeteredPromptPending(false)
    if (conversationId) void startLlmDownload(conversationId)
  }, [conversationId, handleUpdatePrefs, startLlmDownload])
  const handleRetryDownload = useCallback(() => {
    if (conversationId) void startLlmDownload(conversationId)
  }, [conversationId, startLlmDownload])
  const handleOpenComponentsTab = useCallback(() => {
    setSettingsTab('components')
    setSettingsOpen(true)
    void refreshComponentsAndStorage()
    void refreshPrivacyStats()
  }, [refreshComponentsAndStorage, refreshPrivacyStats])
  const handleContinueDegraded = useCallback(() => {
    onboardingRef.current!.enableDegradedMode()
    setInitialBootPending(false)
    setStatus('degraded')
  }, [])

  const contextPercent = contextBudget ? Math.min(100, Math.round(contextBudget.utilization * 100)) : 0
  const showContextMeter =
    !isAnonymousChat &&
    contextBudget !== null &&
    (contextBudget.utilization >= 0.55 ||
      memoryPressureLevel !== 'safe' ||
      generationPhase === 'compressing')
  const canManualCompress =
    prefs.contextCompressionEnabled &&
    onboardingState.llmReady &&
    !isGenerating &&
    contextBudget !== null &&
    contextBudget.utilization >= Math.min(0.65, effectiveCompactThreshold)

  return (
    <div
      class={`app-shell${gpuDecision.softenVisualEffects ? ' gpu-busy' : ''}${(tabHidden || windowBlurred) && prefs.privacyBlurBackground ? ' privacy-blurred' : ''}`}
    >
      <Header
        language={prefs.language}
        characterName={activeCharacter?.name ?? 'Luna'}
        status={status}
        memoryCount={facts.length}
        showMemoryBadge={prefs.memoryEnabled && !isAnonymousChat}
        isAnonymousChat={isAnonymousChat}
        hasWebGPU={capabilities?.hasWebGPU ?? false}
        runtimeBadgeTitle={
          isApiMode
            ? `API · ${prefs.apiModel || 'External'}`
            : activeDevice === 'webgpu'
              ? 'WebGPU'
              : 'WASM'
        }
        onOpenCharacter={handleOpenCharacter}
        onOpenMemory={handleOpenMemory}
        onNewChat={handleNewChatClick}
        onNewAnonymousChat={handleNewAnonymousChatClick}
        onOpenSettings={handleOpenSettings}
      />

      {globalError && (
        <div class="error-banner" role="alert">
          <span>{globalError}</span>
          <button type="button" class="pill-btn" onClick={() => setGlobalError(null)}>
            ✕
          </button>
        </div>
      )}

      <main class="main-workspace">
        <CharacterCanvas
          adapter={characterAdapter}
          characterId={activeCharacter?.id}
          modelJson={activeCharacter?.modelJson ?? ''}
          emotion={emotion}
          scene={prefs.stageScene}
          timeOfDay={prefs.stageTimeOfDay}
          weather={prefs.stageWeather}
          ambientSound={prefs.ambientSound}
          bondPoints={prefs.bondPoints}
          focusTimer={focusTimer}
          language={prefs.language}
          performanceMode={gpuDecision.mode}
          deferWebGlMount={gpuDecision.deferWebGlMount}
          softenVisualEffects={gpuDecision.softenVisualEffects}
          particlesEnabled={gpuDecision.particlesEnabled}
          autonomousIdleEnabled={gpuDecision.autonomousIdleEnabled}
          targetFps={gpuDecision.targetFps}
          loadReason={gpuDecision.reason}
          selfieFlashSeq={selfieFlashSeq}
          intentCatalog={intentCatalog}
          onSelectIntentExample={handleSelectIntentExample}
          onWebGlContextLostChange={setWebglContextLost}
          onSelectScene={handleSelectScene}
          onSelectTimeOfDay={handleSelectTimeOfDay}
          onSelectWeather={handleSelectWeather}
          onSelectAmbientSound={handleSelectAmbientSound}
          onStopFocusTimer={stopFocusTimer}
          onInteractEmotion={handleInteractEmotion}
          onPoke={handlePoke}
        />

        <section class="chat-sheet" aria-label="Chat">
          <Chat
            messages={messages}
            streamingChannel={streamingChannelRef.current!}
            generationPhase={generationPhase}
            playback={playbackState}
            showTranscriptDefault={prefs.showTranscripts}
            isAnonymousChat={isAnonymousChat}
            language={prefs.language}
            onTogglePlay={handleTogglePlayClick}
            onSeek={handleSeek}
            onDeleteMessage={(messageId) => {
              void handleDeleteMessage(messageId)
            }}
            onRegenerateMessage={handleRegenerateMessage}
          />

          {trisOpen && (
            <TicTacToeWidget
              board={trisBoard}
              winInfo={trisWinInfo}
              lunaThinking={trisLunaThinking}
              score={trisScore}
              language={prefs.language}
              onSelectCell={handleTrisSelectCell}
              onReset={resetTicTacToe}
              onClose={closeTicTacToe}
            />
          )}

          <OnboardingProgressBar
            state={onboardingState}
            language={prefs.language}
            estimatedSizeLabel={
              prefs.llmModelId.includes('qat-mobile')
                ? '~2.57 GB'
                : prefs.llmDtype === 'q4'
                  ? '~3.93 GB'
                  : '~3.38 GB'
            }
            isSleeping={!isApiMode && isModelSleeping}
            onWake={handleWakeClick}
            onConfirmMetered={handleConfirmMetered}
            onRetry={handleRetryDownload}
            onOpenComponents={handleOpenComponentsTab}
            onContinueDegraded={handleContinueDegraded}
          />

          {showContextMeter && (
            <div
              class="context-meter-bar"
              role="status"
              title={
                gpuPressure
                  ? t(prefs.language, 'chat.gpuMemoryDetails', {
                      kvMb: Math.round(gpuPressure.kvBytes / (1024 * 1024)),
                      budgetMb: Math.round(gpuPressure.budgetBytes / (1024 * 1024)),
                      limit: gpuPressure.tokenLimit,
                    })
                  : undefined
              }
            >
              <span
                class={`context-meter-label${memoryPressureLevel !== 'safe' && generationPhase !== 'compressing' ? ' warn' : ''}`}
              >
                {generationPhase === 'compressing'
                  ? t(prefs.language, 'chat.compressingContext')
                  : memoryPressureLevel === 'critical'
                    ? t(prefs.language, 'chat.gpuMemoryCritical')
                    : memoryPressureLevel === 'warning'
                      ? t(prefs.language, 'chat.gpuMemoryWarning')
                      : t(prefs.language, 'chat.contextUsage', { percent: contextPercent })}
              </span>
              <span class="context-meter-track" aria-hidden="true">
                <span
                  class={`context-meter-fill${contextPercent >= 75 || memoryPressureLevel !== 'safe' ? ' warn' : ''}`}
                  style={{ width: `${contextPercent}%` }}
                />
              </span>
              {canManualCompress && (
                <button
                  type="button"
                  class="context-compress-btn"
                  onClick={() => void handleManualCompressContext()}
                >
                  {t(prefs.language, 'chat.compressContext')}
                </button>
              )}
            </div>
          )}

          <InputBar
            resetKey={chatResetKey}
            externalDraft={externalDraft}
            pendingImages={pendingImagePreviews}
            onSelectImages={handleSelectImagesClick}
            onRemoveImage={handleRemoveImage}
            llmReady={onboardingState.llmReady}
            degradedMode={onboardingState.degradedMode}
            isSleeping={!isApiMode && isModelSleeping}
            isGenerating={status === 'thinking'}
            imagesAvailable={!isApiMode}
            micAvailable={!isApiMode && (capabilities?.hasMediaRecorder ?? true)}
            language={prefs.language}
            internalKeyboardEnabled={prefs.privacyInternalKeyboard}
            onSend={handleSend}
            onTypingChange={handleTypingChange}
            onTypingPulse={handleTypingPulse}
            onStopGeneration={handleStopGeneration}
            onVoiceRecorded={handleVoiceRecordedClick}
            onRecordingChange={setIsRecordingVoice}
            onVoiceError={handleVoiceError}
          />
        </section>
      </main>

      {memoryOpen && (
        <Suspense fallback={null}>
          <MemoryPanel
            open={memoryOpen}
            facts={facts}
            language={prefs.language}
            onClose={() => setMemoryOpen(false)}
            onConfirm={(id) => {
              void memoryBankRef.current!.confirm(id).then(async () => {
                setFacts(await memoryBankRef.current!.getActive())
                await assemblerRef.current!.invalidate()
              })
            }}
            onUpdate={(id, val) => {
              void memoryBankRef.current!.update(id, { value: val }).then(async () => {
                setFacts(await memoryBankRef.current!.getActive())
                await assemblerRef.current!.invalidate()
              })
            }}
            onForget={(id) => {
              void memoryBankRef.current!.forget(id).then(async () => {
                setFacts(await memoryBankRef.current!.getActive())
                await assemblerRef.current!.invalidate()
              })
            }}
            onAdd={(cat: FactCategory, key: string, val: string) => {
              void memoryBankRef.current!.addManual({ category: cat, key, value: val }).then(async () => {
                setFacts(await memoryBankRef.current!.getActive())
                await assemblerRef.current!.invalidate()
              })
            }}
            onExport={() => {
              void memoryBankRef.current!.exportJson().then((json) => {
                triggerDownload(`memory-bank-${new Date().toISOString().slice(0, 10)}.json`, json)
              })
            }}
            onImport={(file) => {
              void file.text().then(async (txt) => {
                await memoryBankRef.current!.importJson(txt)
                setFacts(await memoryBankRef.current!.getActive())
                await assemblerRef.current!.invalidate()
              })
            }}
            onClearAll={() => {
              void memoryBankRef.current!.clearAll().then(async () => {
                setFacts([])
                await assemblerRef.current!.invalidate()
              })
            }}
          />
        </Suspense>
      )}

      {characterModalOpen && (
        <Suspense fallback={null}>
          <CharacterModal
            open={characterModalOpen}
            characters={characters}
            activeCharacter={activeCharacter}
            language={prefs.language}
            onClose={() => setCharacterModalOpen(false)}
            onSelectCharacter={(id) => {
              const found = characters.find((c) => c.id === id)
              if (!found) return
              void (async () => {
                let target = found
                const builtinEntry = getBuiltinCharacterById(found.id)
                if (
                  builtinEntry &&
                  (!found.modelJson || !found.modelJson.includes(builtinEntry.rigVersion))
                ) {
                  try {
                    const hydratedJson = await loadBuiltinCharacterModelJson(builtinEntry, found.name)
                    target = {
                      ...found,
                      modelJson: hydratedJson,
                      updatedAt: Date.now(),
                    }
                    await db.characters.put(target)
                    setCharacters((prev) => prev.map((c) => (c.id === target.id ? target : c)))
                  } catch (err) {
                    setGlobalError(err instanceof Error ? err.message : String(err))
                    return
                  }
                }
                setActiveCharacter(target)
                setEmotion('smile')
                handleUpdatePrefs({
                  activeCharacterId: target.id,
                  voice: target.voice,
                  speed: target.speed,
                  pitch: target.pitch,
                })
                await assemblerRef.current!.invalidate()
                setCacheEpoch(assemblerRef.current!.getEpoch())
              })()
            }}
            onSavePrompt={(name, systemPrompt) => {
              if (!activeCharacter) return
              void (async () => {
                await db.characters.update(activeCharacter.id, {
                  name,
                  systemPrompt,
                  updatedAt: Date.now(),
                })
                const updated = { ...activeCharacter, name, systemPrompt }
                setActiveCharacter(updated)
                setCharacters((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
                await assemblerRef.current!.invalidate()
                setCacheEpoch(assemblerRef.current!.getEpoch())
                setCharacterModalOpen(false)
              })()
            }}
            onResetFromScratch={() => {
              void (async () => {
                await clearAllData(db)
                await assemblerRef.current!.invalidate()
                setFacts([])
                await handleNewChat()
                setCharacterModalOpen(false)
              })()
            }}
            onImportIki={(file) => {
              void file.text().then(async (txt) => {
                const parsed = parseExternalIkiFile(txt)
                const char: DbCharacter = {
                  id: crypto.randomUUID(),
                  name: parsed.name || 'Custom',
                  age: 22,
                  engine: 'iki',
                  systemPrompt: DEFAULT_SYSTEM_PROMPT_TEMPLATE,
                  voice: 'chiara',
                  speed: 1.0,
                  pitch: 1.0,
                  modelJson: JSON.stringify(parsed),
                  isBuiltin: false,
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                }
                await db.characters.put(char)
                setCharacters((prev) => [...prev, char])
                setActiveCharacter(char)
                handleUpdatePrefs({ activeCharacterId: char.id })
              })
            }}
            onCreateFromImage={(name, file) => {
              const reader = new FileReader()
              reader.onload = () => {
                const dataUrl = String(reader.result ?? '')
                if (!dataUrl) return
                const model = createAutoRiggedIkiModel(name, dataUrl)
                const char: DbCharacter = {
                  id: crypto.randomUUID(),
                  name,
                  age: 22,
                  engine: 'iki',
                  systemPrompt: DEFAULT_SYSTEM_PROMPT_TEMPLATE,
                  voice: 'chiara',
                  speed: 1.0,
                  pitch: 1.0,
                  modelJson: JSON.stringify(model),
                  isBuiltin: false,
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                }
                void db.characters.put(char).then(() => {
                  setCharacters((prev) => [...prev, char])
                  setActiveCharacter(char)
                  handleUpdatePrefs({ activeCharacterId: char.id })
                })
              }
              reader.readAsDataURL(file)
            }}
            onExportIki={() => {
              if (!activeCharacter) return
              triggerDownload(`${activeCharacter.name.toLowerCase()}.iki`, activeCharacter.modelJson)
            }}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDrawer
            open={settingsOpen}
            initialTab={settingsTab}
            prefs={prefs}
            components={components}
            storage={storage}
            persisted={persisted}
            privacyStats={privacyStats}
            chatEncryptionStatus={chatEncryptionStatus}
            capabilities={capabilities}
            cacheEpoch={cacheEpoch}
            activeDevice={activeDevice}
            lastGenStats={lastGenStats}
            contextBudget={contextBudget}
            llmReady={onboardingState.llmReady}
            isModelSleeping={isModelSleeping}
            onSleepModel={() => {
              setSettingsOpen(false)
              void sleepModel()
            }}
            onWakeModel={() => {
              setSettingsOpen(false)
              void wakeModel()
            }}
            onClose={() => setSettingsOpen(false)}
            onUpdatePrefs={handleUpdatePrefs}
            effectiveMaxNewTokens={effectiveMaxNewTokens}
            onResetPrefs={handleResetPrefs}
            onOpenCharacter={() => {
              setSettingsOpen(false)
              setCharacterModalOpen(true)
            }}
            onOpenMemory={() => {
              setSettingsOpen(false)
              setMemoryOpen(true)
            }}
            onDownloadComponent={(id) => void handleDownloadComponent(id)}
            onDownloadAllComponents={() => void handleDownloadAllComponents()}
            onRemoveComponent={(id) => {
              void removeComponentFromCache(id).then(refreshComponentsAndStorage)
            }}
            onDisposeCache={() => {
              void assemblerRef.current!.dispose().then(() => {
                setCacheEpoch(assemblerRef.current!.getEpoch())
              })
            }}
            onRebuildSummary={() => {
              if (!conversationId || !llmRef.current?.isReady()) return
              const session = chatSessionRef.current
              const targetConversationId = conversationId
              const bridge = new WorkerLlmBridge(llmRef.current!)
              void runBackgroundAiTask(async () => {
                await summaryMgrRef.current!.refreshIfNeeded({
                  conversationId: targetConversationId,
                  overflowMessages: [],
                  llmBridge: bridge,
                  forceRebuild: true,
                  isCurrent: () =>
                    chatSessionRef.current === session &&
                    conversationIdRef.current === targetConversationId,
                })
              })
            }}
            onReloadModel={() => {
              setSettingsOpen(false)
              if (conversationId) {
                const latest = loadPreferences()
                if (latest.llmProvider === 'api') {
                  void activateApiBackend(conversationId)
                } else {
                  llmRef.current?.switchToBrowser()
                  void purgeObsoleteModelCache(latest.llmModelId, latest.llmDtype)
                    .catch(() => 0)
                    .then(() => startLlmDownload(conversationId))
                }
              }
            }}
            onExportAll={() => {
              void exportAllData(db).then((json) => {
                triggerDownload(`offline-ai-companion-backup-${new Date().toISOString().slice(0, 10)}.json`, json)
              })
            }}
            onImportAll={(file) => {
              void file.text().then(async (txt) => {
                await importAllData(db, txt, 'replace')
                window.location.reload()
              })
            }}
            onDeleteChat={() => {
              void clearAllConversations(db).then(async () => {
                await handleNewChat()
                await Promise.all([refreshPrivacyStats(), refreshComponentsAndStorage()])
              })
            }}
            onClearAll={() => {
              void clearAllData(db).then(async () => {
                await assemblerRef.current!.dispose()
                setFacts([])
                setPrefs(loadPreferences())
                await handleNewChat()
                await Promise.all([refreshPrivacyStats(), refreshComponentsAndStorage()])
                setSettingsOpen(false)
              })
            }}
            onLockNow={onLockNow}
          />
        </Suspense>
      )}
    </div>
  )
}
