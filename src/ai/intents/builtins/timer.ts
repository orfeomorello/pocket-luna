import type { Language } from '../../../utils/i18n'
import type { CompanionIntent } from '../types'

export interface FocusTimerParams {
  action: 'start' | 'stop'
  durationSec: number
  label: string
}

const TIMER_STOP_RE =
  /\b(?:ferma|annulla|cancella|stoppa|interrompi)\s+(?:il\s+)?(?:timer|pomodoro|conto\s+alla\s+rovescia)|(?:stop|cancel|clear)\s+(?:the\s+)?(?:timer|pomodoro)\b/i

const TIMER_START_RE =
  /(?:^|\b)(?:(?:metti|imposta|avvia|fai\s+partire|set|start)\s+(?:un\s+|a\s+)?(?:timer|pomodoro|sveglia)(?:\s+(?:di|da|per|for))?|avvisami\s+(?:tra|fra)|remind\s+me\s+in)\s+(\d{1,3})\s*(second[io]|sec|s|minut[io]|min|m|or[ae]|hours?|hr?)(?:\s+(?:per|di|for|to)\s+([^.!?\n]{2,40}))?/i

const POMODORO_DEFAULT_RE =
  /\b(?:iniziamo|avvia|metti|facciamo|start)\s+(?:un\s+|a\s+)?pomodoro\b/i

function formatDurationHuman(sec: number, lang: Language): string {
  if (lang === 'ja') {
    if (sec < 60) return `${sec}秒`
    return `${Math.round(sec / 60)}分`
  }
  if (sec < 60) return lang === 'en' ? `${sec} seconds` : `${sec} secondi`
  const mins = Math.round(sec / 60)
  if (mins === 1) return lang === 'en' ? '1 minute' : '1 minuto'
  return lang === 'en' ? `${mins} minutes` : `${mins} minuti`
}

export const focusTimerIntent: CompanionIntent<FocusTimerParams> = {
  id: 'focus_timer',
  priority: 78,
  meta: {
    icon: '⏱️',
    title: { it: 'Timer / Pomodoro', en: 'Focus Timer', ja: 'タイマー・ポモドーロ' },
    example: { it: 'Metti un timer di 25 minuti per studiare', en: 'Set a 25 minute timer for studying', ja: '25分のタイマーをセットして' },
  },
  detect(text) {
    if (TIMER_STOP_RE.test(text)) {
      return { action: 'stop', durationSec: 0, label: '' }
    }
    const m = TIMER_START_RE.exec(text)
    if (m) {
      const amount = Math.max(1, Number(m[1] ?? 1))
      const unit = (m[2] ?? 'min').toLowerCase()
      let sec = amount * 60
      if (unit.startsWith('s')) {
        sec = amount
      } else if (unit.startsWith('o') || unit.startsWith('h')) {
        sec = amount * 3600
      }
      // Clamp safely between 5 seconds and 3 hours
      const clampedSec = Math.max(5, Math.min(3 * 3600, sec))
      const label = (m[3] ?? '').trim()
      return { action: 'start', durationSec: clampedSec, label }
    }
    if (POMODORO_DEFAULT_RE.test(text)) {
      return { action: 'start', durationSec: 25 * 60, label: 'Pomodoro' }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.action === 'stop') {
      return lang === 'en'
        ? '\n[App note: the focus timer has just been stopped. Confirm gently.]'
        : '\n[Nota app: il timer è appena stato fermato. Conferma con gentilezza.]'
    }
    const dur = formatDurationHuman(params.durationSec, lang)
    const lbl = params.label ? ` (${params.label})` : ''
    if (lang === 'en') {
      return `\n[App note: a ${dur} timer${lbl} has just started on screen. Encourage the user warmly!]`
    }
    return `\n[Nota app: è appena partito un timer di ${dur}${lbl} sullo schermo. Incoraggia l’utente con calore!]`
  },
  onBeforeReply(params, actions) {
    if (params.action === 'stop') {
      actions.stopFocusTimer()
    } else {
      actions.startFocusTimer(params.durationSec, params.label)
    }
  },
  buildDirectReply(params, lang, originalText) {
    if (originalText.trim().length > 85) return null
    if (params.action === 'stop') {
      return {
        text:
          lang === 'ja'
            ? 'タイマーを止めたよ！また始めたくなったら言ってね。'
            : lang === 'en'
              ? 'Timer stopped! Whenever you want to start another one, just tell me.'
              : 'Timer fermato! Quando vuoi farne partire un altro dimmelo pure.',
        emotion: 'smile',
      }
    }
    const dur = formatDurationHuman(params.durationSec, lang)
    const lbl = params.label ? ` per ${params.label}` : ''
    const lblEn = params.label ? ` for ${params.label}` : ''
    const lblJa = params.label ? `（${params.label}）` : ''
    return {
      text:
        lang === 'ja'
          ? `${dur}${lblJa}のタイマーをスタートしたよ！時間になったら知らせるね！`
          : lang === 'en'
            ? `Timer set for ${dur}${lblEn}! Focus time — I'll chime when it's done!`
            : `Timer avviato da ${dur}${lbl}! Ti tengo compagnia e ti avviso io appena suona!`,
      emotion: 'wink',
    }
  },
}
