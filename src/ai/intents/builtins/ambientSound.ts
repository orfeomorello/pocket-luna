import type { AmbientSoundId } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface AmbientSoundParams {
  sound: AmbientSoundId
}

const SOUND_OFF_RE =
  /\b(?:spegni\s+(?:i\s+)?suon[io]|togli\s+(?:il\s+|i\s+)?suon[io]|disattiva\s+(?:l['’])?(?:audio|suon[io])\s+(?:di\s+sottofondo|ambiente)|silenzio\s+ambiente|turn\s+off\s+(?:ambient\s+)?sound|mute\s+ambient|stop\s+(?:rain|ocean|cafe)\s+sound)\b|環境音.{0,4}(?:止め|消し|オフ)|音.{0,4}(?:止め|消し)て/i

const SOUND_RAIN_RE =
  /\b(?:suon[io]\s+della\s+pioggia|rumore\s+della\s+pioggia|audio\s+pioggia|rain\s+sound|sound\s+of\s+rain)\b|雨音|雨の音/i

const SOUND_CAFE_RE =
  /\b(?:suon[io]\s+del\s+caf[eéè]|rumore\s+del\s+caf[eéè]|sottofondo\s+caf[eéè]|cafe\s+sound|coffee\s+shop\s+sound)\b|カフェの音/i

const SOUND_OCEAN_RE =
  /\b(?:suon[io]\s+del\s+mare|rumore\s+delle?\s+onde|onde\s+del\s+mare|audio\s+mare|ocean\s+sound|wave\s+sounds?|sea\s+sound)\b|波の音|海の音/i

export const ambientSoundIntent: CompanionIntent<AmbientSoundParams> = {
  id: 'ambient_sound',
  priority: 83,
  meta: {
    icon: '🎧',
    title: { it: 'Suoni d’ambiente', en: 'Ambient sounds', ja: '環境音' },
    example: { it: 'Metti il suono della pioggia', en: 'Play rain sound', ja: '雨音を流して' },
  },
  detect(text) {
    if (SOUND_OFF_RE.test(text)) return { sound: 'off' }
    if (SOUND_RAIN_RE.test(text)) return { sound: 'rain' }
    if (SOUND_CAFE_RE.test(text)) return { sound: 'cafe' }
    if (SOUND_OCEAN_RE.test(text)) return { sound: 'ocean' }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.sound === 'off') {
      if (lang === 'ja') {
        return '\n[アプリ注記：環境音をオフにしました。短く自然な日本語で伝えてください。]'
      }
      return lang === 'en'
        ? '\n[App note: background ambient sound has been turned off. Confirm briefly.]'
        : '\n[Nota app: il suono d’ambiente in sottofondo è stato spento. Conferma brevemente.]'
    }
    const labelsIt: Record<Exclude<AmbientSoundId, 'off'>, string> = {
      rain: 'della pioggia leggera',
      cafe: 'del café accogliente',
      ocean: 'delle onde del mare',
    }
    const labelsEn: Record<Exclude<AmbientSoundId, 'off'>, string> = {
      rain: 'gentle rain',
      cafe: 'cozy café',
      ocean: 'ocean waves',
    }
    const labelsJa: Record<Exclude<AmbientSoundId, 'off'>, string> = {
      rain: 'やさしい雨音',
      cafe: '落ち着いたカフェの環境音',
      ocean: '穏やかな波の音',
    }
    if (lang === 'ja') {
      return `\n[アプリ注記：${labelsJa[params.sound]}が静かに流れ始めました。リラックスした雰囲気で返答してください。]`
    }
    if (lang === 'en') {
      return `\n[App note: relaxing ${labelsEn[params.sound]} ambient sound is now playing softly. React warmly.]`
    }
    return `\n[Nota app: è appena partito il suono d’ambiente rilassante ${labelsIt[params.sound]}. Reagisci con tono rilassato.]`
  },
  onBeforeReply(params, actions) {
    actions.setAmbientSound(params.sound)
  },
}
