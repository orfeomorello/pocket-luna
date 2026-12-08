import { sanitizeTextForSpeech } from './responseNormalizer'
import type { Language } from '../utils/i18n'
import type { VoiceId } from '../utils/preferences'

export interface TtsVoiceInfo {
  id: VoiceId
  label: string
  lang: 'it-IT'
}

export interface TtsSpeakOptions {
  voice: VoiceId
  speed: number
  pitch: number
  emotion?: string
  language?: Language
  /** Optional normalized start offset (0..1) for seeking within speech-backed bubbles. */
  startRatio?: number
}

export interface SpeechVoiceLike {
  name: string
  lang: string
  localService?: boolean
}

const FEMALE_VOICE_HINTS = [
  'elsa',
  'isabella',
  'alice',
  'federica',
  'paola',
  'giulia',
  'silvia',
  'sofia',
  'bianca',
  'chiara',
  'aria',
  'jenny',
  'samantha',
  'ava',
  'emma',
  'zira',
  'nanami',
  'haruka',
  'ayumi',
  'kyoko',
  'o-ren',
  'sayaka',
  'female',
]

const MALE_VOICE_HINTS = [
  'diego',
  'cosimo',
  'luca',
  'marco',
  'beniamino',
  'gianni',
  'giorgio',
  'lorenzo',
  'guy',
  'daniel',
  'andrew',
  'david',
  'brian',
  'keita',
  'ichiro',
  'otoya',
  'hattori',
  'male',
]

const HIGH_QUALITY_HINTS = ['natural', 'neural', 'online', 'google', 'enhanced', 'premium']

/**
 * Picks the best available browser system voice matching the chosen language & persona gender.
 */
export function selectBestSystemVoice<T extends SpeechVoiceLike>(
  voices: readonly T[],
  voiceId: VoiceId,
  language: Language = 'it',
): T | null {
  const langPrefix = language === 'en' ? 'en' : language === 'ja' ? 'ja' : 'it'
  const availableVoices = voices.filter((voice) => voice.localService !== false)
  const matching = availableVoices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix))
  if (matching.length === 0) return null

  const targetHints = voiceId === 'lorenzo' ? MALE_VOICE_HINTS : FEMALE_VOICE_HINTS
  const oppositeHints = voiceId === 'lorenzo' ? FEMALE_VOICE_HINTS : MALE_VOICE_HINTS

  let best: T = matching[0]!
  let bestScore = -Infinity

  for (const v of matching) {
    const low = v.name.toLowerCase()
    let score = 0
    if (targetHints.some((h) => low.includes(h))) score += 10
    if (oppositeHints.some((h) => low.includes(h))) score -= 6
    if (HIGH_QUALITY_HINTS.some((h) => low.includes(h))) score += 4
    if (language === 'it' && v.lang.toLowerCase() === 'it-it') score += 2
    if (language === 'ja' && v.lang.toLowerCase() === 'ja-jp') score += 2
    if (language === 'en' && (v.lang.toLowerCase() === 'en-us' || v.lang.toLowerCase() === 'en-gb')) {
      score += 2
    }
    if (score > bestScore) {
      bestScore = score
      best = v
    }
  }
  return best
}

export interface TtsSpeakCallbacks {
  onStart?: () => void
  onProgress?: (ratio: number) => void
  onMouthPulse?: (value: number) => void
}

export interface TtsSpeakResult {
  spokenLive?: boolean
  cancelled?: boolean
}

function sliceTextAtRatio(cleanText: string, ratio: number): { slice: string; actualStartRatio: number } {
  const clamped = Math.max(0, Math.min(0.98, ratio))
  if (clamped <= 0.015 || cleanText.length < 16) {
    return { slice: cleanText, actualStartRatio: 0 }
  }
  const targetIdx = Math.floor(cleanText.length * clamped)
  // Snap cleanly to the nearest word boundary so we never start mid-word
  let idx = cleanText.lastIndexOf(' ', targetIdx)
  if (idx < 0 || targetIdx - idx > 16) {
    const nextSpace = cleanText.indexOf(' ', targetIdx)
    idx = nextSpace > 0 ? nextSpace : targetIdx
  }
  const start = Math.min(cleanText.length - 1, Math.max(0, idx))
  const slice = cleanText.slice(start).trim()
  if (!slice) {
    return { slice: cleanText, actualStartRatio: 0 }
  }
  return { slice, actualStartRatio: start / Math.max(1, cleanText.length) }
}

/**
 * Browser speechSynthesis TTS engine with clean speech sanitization,
 * word-boundary progress tracking, seek support, and Chrome Android anti-stall guards.
 */
export class WebSpeechTtsEngine {
  readonly id = 'webspeech'
  private ready = false
  private pulseTimer: number | null = null
  private keepAliveTimer: number | null = null
  private startDelayTimer: number | null = null
  private speakGen = 0
  private activeResolve: ((res: TtsSpeakResult) => void) | null = null

  isReady(): boolean {
    return this.ready
  }

  voices(): TtsVoiceInfo[] {
    return [
      { id: 'chiara', label: 'Chiara (Sistema)', lang: 'it-IT' },
      { id: 'lorenzo', label: 'Lorenzo (Sistema)', lang: 'it-IT' },
    ]
  }

  async load(): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      throw new Error('speechSynthesis not supported in this browser')
    }
    // Warm up voice list on mobile Chrome
    window.speechSynthesis.getVoices()
    this.ready = true
  }

  async speak(
    rawText: string,
    opts: TtsSpeakOptions,
    callbacks?: TtsSpeakCallbacks,
  ): Promise<TtsSpeakResult> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return { spokenLive: false }
    }

    const cleanText = sanitizeTextForSpeech(rawText)
    if (!cleanText) {
      return { spokenLive: false }
    }

    const { slice, actualStartRatio } = sliceTextAtRatio(cleanText, opts.startRatio ?? 0)
    const wasSpeaking = window.speechSynthesis.speaking || window.speechSynthesis.pending

    // Invalidate any previous utterance cleanly before starting a new one
    this.cancelInternal()
    const myGen = ++this.speakGen

    return new Promise<TtsSpeakResult>((resolve) => {
      this.activeResolve = resolve
      let settled = false
      let started = false
      let boundaryBurst = 0

      const finish = (result: TtsSpeakResult) => {
        if (settled) return
        settled = true
        if (this.speakGen === myGen) {
          this.stopTimers()
          this.activeResolve = null
          callbacks?.onMouthPulse?.(0)
        }
        resolve(result)
      }

      const lang = opts.language ?? 'it'
      const utter = new SpeechSynthesisUtterance(slice)
      utter.lang = lang === 'en' ? 'en-US' : lang === 'ja' ? 'ja-JP' : 'it-IT'
      utter.rate = Math.max(0.6, Math.min(1.6, opts.speed))
      utter.pitch = Math.max(
        0.6,
        Math.min(1.6, opts.pitch + (opts.voice === 'lorenzo' ? -0.15 : 0.05)),
      )

      const voices = window.speechSynthesis.getVoices()
      const chosen = selectBestSystemVoice(voices, opts.voice, lang)
      if (chosen) {
        utter.voice = chosen
      } else if (voices.length > 0) {
        finish({ spokenLive: false })
        return
      }

      let phase = 0
      const startActiveLoops = () => {
        if (started || this.speakGen !== myGen) return
        started = true
        callbacks?.onStart?.()
        this.stopTimers()

        this.pulseTimer = window.setInterval(() => {
          if (this.speakGen !== myGen) return
          phase += 0.52
          boundaryBurst *= 0.65
          const baseWave = 0.22 + 0.42 * Math.abs(Math.sin(phase)) * (0.7 + 0.3 * Math.cos(phase * 0.37))
          const val = Math.min(0.95, baseWave + boundaryBurst)
          callbacks?.onMouthPulse?.(val)
        }, 55)

        // Prevent Chrome from silently pausing utterances longer than ~14s
        this.keepAliveTimer = window.setInterval(() => {
          if (this.speakGen !== myGen) return
          if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
            try {
              window.speechSynthesis.resume()
            } catch {
              // Ignore browser resume errors
            }
          }
        }, 4500)
      }

      utter.onstart = startActiveLoops

      utter.onboundary = (ev: SpeechSynthesisEvent) => {
        if (this.speakGen !== myGen) return
        if (!started) startActiveLoops()
        boundaryBurst = 0.35
        if (typeof ev.charIndex === 'number' && slice.length > 0) {
          const localRatio = Math.max(0, Math.min(1, ev.charIndex / slice.length))
          const totalRatio = actualStartRatio + localRatio * (1 - actualStartRatio)
          callbacks?.onProgress?.(totalRatio)
        }
      }

      utter.onend = () => {
        if (this.speakGen !== myGen) {
          finish({ spokenLive: false, cancelled: true })
          return
        }
        callbacks?.onProgress?.(1)
        finish({ spokenLive: true })
      }

      utter.onerror = () => {
        if (this.speakGen !== myGen) {
          finish({ spokenLive: false, cancelled: true })
          return
        }
        finish({ spokenLive: false })
      }

      const doSpeak = () => {
        if (this.speakGen !== myGen) {
          finish({ spokenLive: false, cancelled: true })
          return
        }
        window.speechSynthesis.speak(utter)
      }

      if (wasSpeaking) {
        // Brief defer avoids Chrome Android dropping onstart/onend immediately after cancel()
        this.startDelayTimer = window.setTimeout(doSpeak, 30)
      } else {
        doSpeak()
      }
    })
  }

  stop(): void {
    this.cancelInternal()
  }

  dispose(): void {
    this.cancelInternal()
    this.ready = false
  }

  private cancelInternal(): void {
    this.speakGen++
    this.stopTimers()
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // Ignore cancel errors
      }
    }
    if (this.activeResolve) {
      const resolve = this.activeResolve
      this.activeResolve = null
      resolve({ spokenLive: false, cancelled: true })
    }
  }

  private stopTimers(): void {
    if (this.startDelayTimer !== null) {
      clearTimeout(this.startDelayTimer)
      this.startDelayTimer = null
    }
    if (this.pulseTimer !== null) {
      clearInterval(this.pulseTimer)
      this.pulseTimer = null
    }
    if (this.keepAliveTimer !== null) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
  }
}

export class TtsManager {
  readonly webSpeech = new WebSpeechTtsEngine()

  async init(): Promise<WebSpeechTtsEngine | null> {
    try {
      await this.webSpeech.load()
      return this.webSpeech
    } catch {
      return null
    }
  }

  stop(): void {
    this.webSpeech.stop()
  }
}
