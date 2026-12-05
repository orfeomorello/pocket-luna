import type { AmbientSoundId } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface AmbientSoundParams {
  sound: AmbientSoundId
}

const SOUND_OFF_RE =
  /\b(?:spegni\s+(?:i\s+)?suon[io]|togli\s+(?:il\s+|i\s+)?suon[io]|disattiva\s+(?:l['’])?(?:audio|suon[io])\s+(?:di\s+sottofondo|ambiente)|silenzio\s+ambiente|turn\s+off\s+(?:ambient\s+)?sound|mute\s+ambient|stop\s+(?:rain|ocean|cafe)\s+sound)\b/i

const SOUND_RAIN_RE =
  /\b(?:suon[io]\s+della\s+pioggia|rumore\s+della\s+pioggia|audio\s+pioggia|rain\s+sound|sound\s+of\s+rain)\b/i

const SOUND_CAFE_RE =
  /\b(?:suon[io]\s+del\s+caf[eéè]|rumore\s+del\s+caf[eéè]|sottofondo\s+caf[eéè]|cafe\s+sound|coffee\s+shop\s+sound)\b/i

const SOUND_OCEAN_RE =
  /\b(?:suon[io]\s+del\s+mare|rumore\s+delle?\s+onde|onde\s+del\s+mare|audio\s+mare|ocean\s+sound|wave\s+sounds?|sea\s+sound)\b/i

export const ambientSoundIntent: CompanionIntent<AmbientSoundParams> = {
  id: 'ambient_sound',
  priority: 83,
  meta: {
    icon: '🎧',
    title: { it: 'Suoni d’ambiente', en: 'Ambient sounds' },
    example: { it: 'Metti il suono della pioggia', en: 'Play rain sound' },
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
    if (lang === 'en') {
      return `\n[App note: relaxing ${labelsEn[params.sound]} ambient sound is now playing softly. React warmly.]`
    }
    return `\n[Nota app: è appena partito il suono d’ambiente rilassante ${labelsIt[params.sound]}. Reagisci con tono rilassato.]`
  },
  onBeforeReply(params, actions) {
    actions.setAmbientSound(params.sound)
  },
}
