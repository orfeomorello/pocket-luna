import type { VoiceReplyMode } from '../../../utils/preferences'
import type { CompanionIntent } from '../types'

export interface VoiceModeParams {
  mode: VoiceReplyMode
}

const VOICE_ON_RE =
  /\b(?:rispondimi\s+a\s+voce|parlami\s+a\s+voce|attiva\s+la\s+voce|usa\s+la\s+voce|voglio\s+sentire\s+la\s+tua\s+voce|reply\s+with\s+voice|speak\s+to\s+me|turn\s+on\s+voice)\b|声で返事|声で話し/i

const VOICE_OFF_RE =
  /\b(?:scrivimi\s+solo\s+testo|solo\s+testo|disattiva\s+la\s+voce|togli\s+la\s+voce|non\s+parlare\s+a\s+voce|senza\s+voce|text\s+only|turn\s+off\s+voice|mute\s+voice)\b|テキストのみ|声なし/i

export const voiceModeIntent: CompanionIntent<VoiceModeParams> = {
  id: 'voice_mode',
  priority: 82,
  meta: {
    icon: '🎙️',
    title: { it: 'Voce / solo testo', en: 'Voice / text mode', ja: '音声・テキスト切替' },
    example: { it: 'Rispondimi a voce', en: 'Reply with voice', ja: '声で返事して' },
  },
  detect(text) {
    if (VOICE_OFF_RE.test(text)) {
      return { mode: 'off' }
    }
    if (VOICE_ON_RE.test(text)) {
      return { mode: 'always' }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.mode === 'always') {
      return lang === 'en'
        ? '\n[App note: voice replies are now enabled. Reply naturally knowing the user will hear your voice.]'
        : '\n[Nota app: le risposte vocali sono ora attive. Rispondi naturalmente sapendo che l’utente ascolterà la tua voce.]'
    }
    return lang === 'en'
      ? '\n[App note: voice replies are now set to text-only. Confirm briefly.]'
      : '\n[Nota app: le risposte sono ora impostate su solo testo. Conferma brevemente.]'
  },
  onBeforeReply(params, actions) {
    actions.setVoiceReplyMode(params.mode)
  },
}
