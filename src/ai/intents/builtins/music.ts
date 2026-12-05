import type { CompanionIntent } from '../types'
import { MUSIC_TRACKS } from '../../../audio/musicTracks'

export interface MusicParams {
  action: 'play' | 'pause' | 'next' | 'previous'
  /** Optional track selected by name ("metti Tears in the Rain"). */
  trackId?: string
}

const MUSIC_OFF_RE =
  /\b(?:(?:pausa|ferma|blocca|silenzia|spegni|stop)\s+(?:la\s+|l['’])?musica|(?:spegni|ferma|stop)\s+la\s+playlist|pause\s+(?:the\s+)?music|stop\s+(?:the\s+)?music|music\s+off|halt\s+the\s+song)\b|音楽.{0,4}(?:停止|一時停止|オフ)|曲.{0,4}止めて/i

const MUSIC_NEXT_RE =
  /\b(?:prossima\s+(?:canzone|brano|traccia)|cambia\s+(?:canzone|brano)|vai\s+alla\s+prossima|next\s+(?:track|song)|skip\s+(?:this\s+)?(?:track|song)|change\s+(?:the\s+)?song)\b|次の曲/i

const MUSIC_PREV_RE =
  /\b(?:brano\s+precedente|canzone\s+precedente|traccia\s+precedente|riproduci\s+(?:l['’]ultima|la\s+precedente)|previous\s+(?:track|song)|play\s+the\s+previous)\b|前の曲/i

const MUSIC_ON_RE =
  /\b(?:metti\s+(?:la\s+|un[ao]\s+|della\s+)?(?:musica|canzone|brano)|suona\s+(?:la\s+|della\s+|un[ao]\s+)?(?:musica|canzone|brano)|riproduci\s+(?:la\s+|un[ao]\s+|della\s+)?(?:musica|canzone|brano)|mettimi\s+(?:un[ao]\s+)?brano|play\s+(?:some\s+|the\s+|a\s+)?(?:music|song|track)|put\s+on\s+(?:some\s+)?(?:music|song)|start\s+(?:the\s+)?(?:music|playlist))\b|音楽を(?:かけて|流して|再生して)|曲を(?:再生して|流して)/i

function detectTrackId(text: string): string | undefined {
  const lower = text.toLowerCase()
  const hit = MUSIC_TRACKS.find((track) => lower.includes(track.title.toLowerCase()))
  return hit?.id
}

/** "metti Tears in the Rain" / "play Unspoken" — a play verb followed by a track title. */
const MUSIC_BY_TITLE_RE = new RegExp(
  `\\b(?:metti|suona|riproduci|ascolta|play|put\\s+on)\\s+(?:la\\s+|il\\s+|the\\s+|a\\s+)?"?(${
    MUSIC_TRACKS.map((track) => track.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  })"?`,
  'i',
)

export const musicIntent: CompanionIntent<MusicParams> = {
  id: 'music_player',
  priority: 82,
  meta: {
    icon: '🎵',
    title: { it: 'Musica', en: 'Music', ja: '音楽' },
    example: { it: 'Metti della musica di sottofondo', en: 'Play some background music', ja: '背景音楽を流して' },
  },
  detect(text) {
    if (MUSIC_OFF_RE.test(text)) return { action: 'pause' }
    if (MUSIC_NEXT_RE.test(text)) return { action: 'next' }
    if (MUSIC_PREV_RE.test(text)) return { action: 'previous' }

    const byTitle = MUSIC_BY_TITLE_RE.exec(text)
    const named = byTitle?.[1]
      ? MUSIC_TRACKS.find((track) => track.title.toLowerCase() === byTitle[1]!.toLowerCase())
      : undefined
    if (named) return { action: 'play', trackId: named.id }

    if (MUSIC_ON_RE.test(text)) {
      const trackId = detectTrackId(text)
      return trackId ? { action: 'play', trackId } : { action: 'play' }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.action === 'pause') {
      if (lang === 'ja') {
        return '\n[アプリ注記：音楽を一時停止しました。短く自然に伝えてください。]'
      }
      return lang === 'en'
        ? '\n[App note: the music has been paused. Confirm briefly.]'
        : '\n[Nota app: la musica è stata messa in pausa. Conferma brevemente.]'
    }
    if (params.action === 'next') {
      if (lang === 'ja') {
        return '\n[アプリ注記：次の曲に切り替えました。短く自然に伝えてください。]'
      }
      return lang === 'en'
        ? '\n[App note: the next track is now playing. React warmly.]'
        : '\n[Nota app: è partita la traccia successiva. Reagisci con tono rilassato.]'
    }
    if (params.action === 'previous') {
      if (lang === 'ja') {
        return '\n[アプリ注記：前の曲に戻しました。]'
      }
      return lang === 'en'
        ? '\n[App note: the previous track is playing again. React warmly.]'
        : '\n[Nota app: è ripartita la traccia precedente. Reagisci con tono rilassato.]'
    }
    const track = MUSIC_TRACKS.find((t) => t.id === params.trackId)
    if (track) {
      if (lang === 'ja') {
        return `\n[アプリ注記：「${track.title}」を再生し始めました。]`
      }
      return lang === 'en'
        ? `\n[App note: "${track.title}" is now playing softly in the background. React warmly.]`
        : `\n[Nota app: «${track.title}» sta suonando piano in sottofondo. Reagisci con tono rilassato.]`
    }
    if (lang === 'ja') {
      return '\n[アプリ注記：背景音楽が静かに流れ始めました。リラックスした雰囲気で返答してください。]'
    }
    return lang === 'en'
      ? '\n[App note: soft background music is now playing. React warmly.]'
      : '\n[Nota app: è partita della musica d’ambiente in sottofondo. Reagisci con tono rilassato.]'
  },
  onBeforeReply(params, actions) {
    if (params.action === 'pause') {
      actions.pauseMusic()
      return
    }
    if (params.action === 'next') {
      actions.nextMusicTrack()
      return
    }
    if (params.action === 'previous') {
      actions.previousMusicTrack()
      return
    }
    if (params.trackId) {
      actions.playMusicTrack(params.trackId)
    } else {
      actions.playMusic()
    }
  },
}
