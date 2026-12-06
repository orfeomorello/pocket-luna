import type { EmotionId } from '../ai/responseNormalizer'

export type OnboardingAct =
  | 'awakening'      // Act 1: UI + Iki visible immediately
  | 'consciousness'  // Act 2: LLM downloading / loading_onnx
  | 'voice'          // Act 3: TTS ready
  | 'first-thought'  // Act 4: LLM ready, first real turn
  | 'chat'           // Act 5: normal conversation

export type OnboardingErrorKind =
  | 'interrupted'
  | 'space'
  | 'network'
  | 'no-webgpu'
  | 'degraded'

export interface OnboardingStep {
  id: string
  act: OnboardingAct
  text: string
  emotion: EmotionId
  audio: boolean
  requires: 'ui' | 'tts' | 'llm'
  progress?: boolean
}

export interface OnboardingState {
  act: OnboardingAct
  completedActs: OnboardingAct[]
  llmReady: boolean
  ttsReady: boolean
  sttReady: boolean
  downloadPercent: number
  loadedBytes: number
  totalBytes: number
  phaseLabel: 'idle' | 'downloading' | 'loading_cache' | 'loading_onnx' | 'ready'
  stageLabel: string | null
  error: OnboardingErrorKind | null
  errorDetail: string | null
  degradedMode: boolean
  meteredPromptPending: boolean
}

export const ONBOARDING_STEPS: Record<'awakening' | 'consciousness' | 'voice' | 'first-thought', OnboardingStep> = {
  awakening: {
    id: 'onboarding-act-1',
    act: 'awakening',
    text: 'Ehi… tutto nuovo qui. Mi sono appena svegliata.',
    emotion: 'surprised',
    audio: false,
    requires: 'ui',
  },
  consciousness: {
    id: 'onboarding-act-2',
    act: 'consciousness',
    text: "Per parlare con te devo inizializzare la mia coscienza… ci vuole un po', non ti preoccupare.",
    emotion: 'thinking',
    audio: false,
    requires: 'ui',
    progress: true,
  },
  voice: {
    id: 'onboarding-act-3',
    act: 'voice',
    text: 'Ecco la mia voce. Ora ti sento.',
    emotion: 'smile',
    audio: true,
    requires: 'tts',
  },
  'first-thought': {
    id: 'onboarding-act-4',
    act: 'first-thought',
    text: 'Adesso sono qui. Raccontami qualcosa di te?',
    emotion: 'smile',
    audio: true,
    requires: 'llm',
  },
}

export class OnboardingMachine {
  private state: OnboardingState = {
    act: 'awakening',
    completedActs: [],
    llmReady: false,
    ttsReady: false,
    sttReady: false,
    downloadPercent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    phaseLabel: 'idle',
    stageLabel: null,
    error: null,
    errorDetail: null,
    degradedMode: false,
    meteredPromptPending: false,
  }

  private listeners = new Set<(s: OnboardingState) => void>()

  getState(): OnboardingState {
    return { ...this.state, completedActs: [...this.state.completedActs] }
  }

  subscribe(listener: (s: OnboardingState) => void): () => void {
    this.listeners.add(listener)
    listener(this.getState())
    return () => this.listeners.delete(listener)
  }

  startFresh(): OnboardingStep[] {
    this.state = {
      ...this.state,
      act: 'consciousness',
      completedActs: ['awakening', 'consciousness'],
      error: null,
      errorDetail: null,
    }
    this.emit()
    return [ONBOARDING_STEPS.awakening, ONBOARDING_STEPS.consciousness]
  }

  resumeAlreadyCached(): OnboardingStep | null {
    this.state = {
      ...this.state,
      act: 'chat',
      completedActs: ['awakening', 'consciousness', 'voice', 'first-thought'],
      llmReady: false,
      downloadPercent: 0,
      phaseLabel: 'loading_cache',
      error: null,
      errorDetail: null,
    }
    this.emit()
    return null
  }

  setMeteredPromptPending(pending: boolean): void {
    this.state = { ...this.state, meteredPromptPending: pending }
    this.emit()
  }

  updateDownloadProgress(
    percent: number,
    loadedBytes: number,
    totalBytes: number,
    phase: 'downloading' | 'loading_cache' | 'loading_onnx',
    stageLabel?: string | null,
  ): void {
    this.state = {
      ...this.state,
      downloadPercent: percent,
      loadedBytes,
      totalBytes,
      phaseLabel: phase,
      ...(stageLabel !== undefined ? { stageLabel } : {}),
      error: null,
      errorDetail: null,
    }
    this.emit()
  }

  /**
   * Golden rule (§5.5.3): "Ecco la mia voce" only fires when TTS is genuinely ready.
   */
  markTtsReady(): OnboardingStep | null {
    this.state = { ...this.state, ttsReady: true }
    if (!this.state.completedActs.includes('voice')) {
      this.state.completedActs.push('voice')
      if (this.state.act === 'consciousness') {
        this.state.act = 'voice'
      }
      this.emit()
      return ONBOARDING_STEPS.voice
    }
    this.emit()
    return null
  }

  markLlmReady(): OnboardingStep | null {
    this.state = {
      ...this.state,
      llmReady: true,
      downloadPercent: 100,
      phaseLabel: 'ready',
      stageLabel: null,
      error: null,
      errorDetail: null,
      degradedMode: false,
      meteredPromptPending: false,
    }
    if (!this.state.completedActs.includes('first-thought')) {
      this.state.completedActs.push('first-thought')
      this.state.act = 'chat'
      this.emit()
      return ONBOARDING_STEPS['first-thought']
    }
    this.state.act = 'chat'
    this.emit()
    return null
  }

  markSttReady(ready: boolean): void {
    this.state = { ...this.state, sttReady: ready }
    this.emit()
  }

  markSleeping(): void {
    this.state = {
      ...this.state,
      llmReady: false,
      phaseLabel: 'idle',
      stageLabel: null,
      error: null,
      errorDetail: null,
    }
    this.emit()
  }

  setError(kind: OnboardingErrorKind, detail?: string): void {
    this.state = {
      ...this.state,
      error: kind,
      errorDetail: detail ?? null,
      phaseLabel: 'idle',
      stageLabel: null,
    }
    this.emit()
  }

  enableDegradedMode(): void {
    this.state = {
      ...this.state,
      degradedMode: true,
      act: 'chat',
      error: 'degraded',
      errorDetail: null,
      phaseLabel: 'idle',
      stageLabel: null,
    }
    this.emit()
  }

  private emit(): void {
    const snap = this.getState()
    for (const l of this.listeners) l(snap)
  }
}
