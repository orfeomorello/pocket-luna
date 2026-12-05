import type { StageTimeOfDay } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface ChangeTimeParams {
  timeOfDay: StageTimeOfDay
}

const TIME_ACTION_RE =
  /\b(?:metti|cambia|imposta|passa\s+a|facciamo\s+finta\s+che\s+sia|voglio\s+vedere|switch\s+to|change\s+(?:lighting|time)|set\s+(?:lighting|time)|make\s+it)\b|にして|に変えて/i

const TIME_MATCHERS: Array<{ timeOfDay: StageTimeOfDay; re: RegExp }> = [
  { timeOfDay: 'morning', re: /\b(?:mattin[ao]|alba|giorno|luce\s+del\s+mattino|morning|daytime)\b|朝/i },
  { timeOfDay: 'sunset', re: /\b(?:tramonto|sera|golden\s+hour|crepuscolo|sunset|evening)\b|夕方|夕焼け/i },
  { timeOfDay: 'night', re: /\b(?:notte|notturn[ao]|buio|stelle|stellat[oa]|night|nighttime)\b|夜/i },
  { timeOfDay: 'auto', re: /\b(?:orario\s+automatico|luce\s+automatica|orario\s+reale|auto\s+time|real\s+time)\b|自動/i },
]

const TIME_LABELS_IT: Record<StageTimeOfDay, string> = {
  morning: 'luce del mattino',
  sunset: 'luce calda del tramonto',
  night: 'atmosfera notturna',
  auto: 'luce sincronizzata con l’orario reale',
}

const TIME_LABELS_EN: Record<StageTimeOfDay, string> = {
  morning: 'bright morning light',
  sunset: 'warm sunset light',
  night: 'cozy nighttime lighting',
  auto: 'real local time lighting',
}

export const changeTimeIntent: CompanionIntent<ChangeTimeParams> = {
  id: 'change_time',
  priority: 85,
  meta: {
    icon: '🌇',
    title: { it: 'Cambia luce / orario', en: 'Change lighting', ja: '時間帯・光を変える' },
    example: { it: 'Metti la luce del tramonto', en: 'Switch lighting to sunset', ja: '夕方の光にして' },
  },
  detect(text) {
    if (!TIME_ACTION_RE.test(text)) return null
    for (const { timeOfDay, re } of TIME_MATCHERS) {
      if (re.test(text)) {
        return { timeOfDay }
      }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (lang === 'en') {
      return `\n[App note: the scene lighting has just switched to ${TIME_LABELS_EN[params.timeOfDay]}. Acknowledge the new atmosphere naturally.]`
    }
    return `\n[Nota app: la luce della scena è appena passata a ${TIME_LABELS_IT[params.timeOfDay]}. Commenta naturalmente la nuova atmosfera.]`
  },
  onBeforeReply(params, actions) {
    actions.setTimeOfDay(params.timeOfDay)
  },
}
