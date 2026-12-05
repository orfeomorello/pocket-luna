import type { CompanionIntent } from '../types'

export interface TicTacToeIntentParams {
  action: 'open' | 'close'
}

const TRIS_OPEN_RE =
  /\b(?:giochiamo\s+a\s+tris|partita\s+a\s+tris|apri\s+(?:il\s+)?tris|facciamo\s+(?:un\s+|una\s+partita\s+a\s+)?tris|sfida\s+a\s+tris|play\s+tic[\s-]?tac[\s-]?toe|start\s+tic[\s-]?tac[\s-]?toe)\b|三目並べ(?:しよう|やろう|しよ)/i

const TRIS_CLOSE_RE =
  /\b(?:chiudi\s+(?:il\s+)?tris|basta\s+(?:con\s+il\s+)?tris|esci\s+dal\s+tris|close\s+tic[\s-]?tac[\s-]?toe|stop\s+tic[\s-]?tac[\s-]?toe)\b|三目並べ.{0,4}(?:閉じ|やめ|終わ)/i

export const ticTacToeIntent: CompanionIntent<TicTacToeIntentParams> = {
  id: 'tic_tac_toe',
  priority: 74,
  meta: {
    icon: '❌',
    title: { it: 'Gioca a Tris', en: 'Play Tic-Tac-Toe', ja: '三目並べで遊ぶ' },
    example: { it: 'Giochiamo a tris!', en: 'Play tic-tac-toe!', ja: '三目並べしよう！' },
  },
  detect(text) {
    if (TRIS_CLOSE_RE.test(text)) return { action: 'close' }
    if (TRIS_OPEN_RE.test(text)) return { action: 'open' }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.action === 'close') {
      return lang === 'en'
        ? '\n[App note: the tic-tac-toe board has just been closed. Reply warmly.]'
        : '\n[Nota app: la scacchiera del tris è appena stata chiusa. Rispondi con simpatia.]'
    }
    return lang === 'en'
      ? '\n[App note: an interactive Tic-Tac-Toe board just opened on screen (user is X, you are O). Challenge them playfully!]'
      : '\n[Nota app: si è appena aperta la scacchiera interattiva del Tris (l’utente è X, tu sei O). Sfidalo in modo giocoso!]'
  },
  onBeforeReply(params, actions) {
    if (params.action === 'close') {
      actions.closeTicTacToe()
    } else {
      actions.openTicTacToe()
    }
  },
  buildDirectReply(params, lang, originalText) {
    if (originalText.trim().length > 70) return null
    if (params.action === 'close') {
      return {
        text:
          lang === 'ja'
            ? '盤面をしまったよ！また勝負したくなったら声をかけてね！'
            : lang === 'en'
              ? 'Board put away! Anytime you want a rematch, just ask!'
              : 'Scacchiera chiusa! Quando vuoi la rivincita basta dirlo!',
        emotion: 'smile',
      }
    }
    return {
      text:
        lang === 'ja'
          ? '受けて立つよ！あなたは ❌、私は ⭕ — マスをタップしてスタート！'
          : lang === 'en'
            ? 'Challenge accepted! You are ❌ and I am ⭕ — tap a square to start!'
            : 'Sfida accettata! Tu sei ❌ e io sono ⭕ — tocca una casella per iniziare!',
      emotion: 'wink',
    }
  },
}
