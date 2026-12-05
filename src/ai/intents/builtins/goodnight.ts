import type { CompanionIntent } from '../types'

export interface GoodnightSleepParams {
  sleepAfterReply: true
}

const GOODNIGHT_RE =
  /\b(?:buonanotte|buona\s+notte|vado\s+a\s+dormire|vai\s+a\s+dormire|riposati\s+luna|metti(?:ti)?\s+in\s+pausa|good\s*night|go\s+to\s+sleep|time\s+to\s+sleep)\b|おやすみ|寝るね|休んでね/i

export const goodnightSleepIntent: CompanionIntent<GoodnightSleepParams> = {
  id: 'goodnight_sleep',
  priority: 30,
  meta: {
    icon: '🌙',
    title: { it: 'Buonanotte / Pausa', en: 'Goodnight / Sleep', ja: 'おやすみ・スリープ' },
    example: { it: 'Buonanotte Luna, riposati!', en: 'Goodnight Luna, go to sleep!', ja: 'おやすみルナ、ゆっくり休んでね！' },
  },
  detect(text) {
    if (!GOODNIGHT_RE.test(text)) return null
    return { sleepAfterReply: true }
  },
  buildTurnCue(_params, lang) {
    if (lang === 'ja') {
      return '\n[アプリ注記：この返答のあと、RAM節約のためスリープに入ります。やさしく「おやすみ」を言って [sleepy] を付けてください。]'
    }
    if (lang === 'en') {
      return '\n[App note: after your reply, you will gently go to sleep to save device RAM. Say a warm, sweet goodnight and include [sleepy].]'
    }
    return '\n[Nota app: dopo questa risposta andrai in pausa per risparmiare RAM sul dispositivo. Dai una buonanotte dolce e affettuosa includendo [sleepy].]'
  },
  getRequestedEmotion() {
    return 'sleepy'
  },
  onAfterReply(_params, actions) {
    actions.scheduleSleepAfterReply()
  },
}
