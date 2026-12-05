import type { EmotionId } from '../../responseNormalizer'
import type { CompanionIntent } from '../types'

type RpsMove = 'rock' | 'paper' | 'scissors'

export type MiniGameParams =
  | { kind: 'coin' }
  | { kind: 'dice'; sides: number }
  | { kind: 'pick'; optionA: string; optionB: string }
  | { kind: 'rps'; userMove: RpsMove }

const COIN_RE =
  /\b(?:testa\s+o\s+croce|lancia\s+(?:una\s+)?moneta|tira\s+(?:una\s+)?moneta|flip\s+a\s+coin|heads\s+or\s+tails)\b/i

const DICE_RE =
  /\b(?:(?:tira|lancia|roll)\s+(?:un\s+|a\s+)?(?:dado(?:\s+da\s+(\d{1,3}))?|d(\d{1,3})|die|dice))\b/i

const PICK_RE =
  /\b(?:scegli\s+tra|cosa\s+scelgo\s+tra|meglio\s+tra|decide\s+between|choose\s+between|pick\s+between)\s+([^?!.\n]{1,40}?)\s+(?:o|oppure|e|or|and)\s+([^?!.\n]{1,40})/i

const RPS_CONTEXT_RE = /\b(?:sasso|carta|forbic[ei]|morra|rock|paper|scissors)\b/i

function parseRpsMove(text: string): RpsMove | null {
  const low = text.toLowerCase().trim()
  // Direct single-word play ("sasso!", "carta", "forbici") or explicit choice ("scelgo forbice", "gioco sasso")
  const explicitMatch =
    /^(?:sasso|pietra|carta|forbic[ei]|rock|paper|scissors)[!.?]*$/i.test(low) ||
    /\b(?:gioco|scelgo|butto|faccio|sfida|giochiamo|play|choose|pick)\b/i.test(low)
  if (!explicitMatch) return null
  if (/\b(?:forbic[ei]|scissors)\b/i.test(low)) return 'scissors'
  if (/\b(?:sasso|pietra|rock)\b/i.test(low)) return 'rock'
  if (/\b(?:carta|paper)\b/i.test(low)) return 'paper'
  return null
}

// Keep a tiny lightweight in-memory session tally for Rock-Paper-Scissors
const rpsScore = { user: 0, luna: 0 }

const RPS_LABELS_IT: Record<RpsMove, string> = {
  rock: 'Sasso ✊',
  paper: 'Carta ✋',
  scissors: 'Forbice ✌️',
}

const RPS_LABELS_EN: Record<RpsMove, string> = {
  rock: 'Rock ✊',
  paper: 'Paper ✋',
  scissors: 'Scissors ✌️',
}

export const miniGameIntent: CompanionIntent<MiniGameParams> = {
  id: 'mini_game',
  priority: 72,
  meta: {
    icon: '🎲',
    title: { it: 'Mini-giochi (dado, moneta, morra)', en: 'Mini-games (dice, coin, RPS)', ja: 'ミニゲーム（サイコロ・コイン・じゃんけん）' },
    example: { it: 'Giochiamo a sasso carta forbice: scelgo forbice!', en: 'Roll a d20!', ja: 'Roll a d20!' },
  },
  detect(text) {
    if (COIN_RE.test(text)) {
      return { kind: 'coin' }
    }
    const dice = DICE_RE.exec(text)
    if (dice) {
      const rawSides = Number(dice[1] || dice[2] || 6)
      const sides = Math.max(2, Math.min(100, Number.isFinite(rawSides) ? rawSides : 6))
      return { kind: 'dice', sides }
    }
    const pick = PICK_RE.exec(text)
    if (pick?.[1] && pick[2]) {
      const optionA = pick[1].trim()
      const optionB = pick[2].replace(/[?!.]+$/, '').trim()
      if (optionA.length > 0 && optionB.length > 0) {
        return { kind: 'pick', optionA, optionB }
      }
    }
    if (RPS_CONTEXT_RE.test(text)) {
      const move = parseRpsMove(text)
      if (move) return { kind: 'rps', userMove: move }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (lang === 'en') {
      return `\n[App note: mini-game (${params.kind}) triggered. React playfully.]`
    }
    return `\n[Nota app: mini-gioco (${params.kind}) avviato. Reagisci in modo giocoso.]`
  },
  onBeforeReply(_params, actions) {
    actions.addBondPoints(2)
  },
  buildDirectReply(params, lang) {
    if (params.kind === 'coin') {
      const heads = Math.random() < 0.5
      if (lang === 'en') {
        return {
          text: heads ? '🪙 Coin flip: Heads!' : '🪙 Coin flip: Tails!',
          emotion: 'wink',
        }
      }
      return {
        text: heads ? '🪙 Lancio la moneta… è uscito Testa!' : '🪙 Lancio la moneta… è uscito Croce!',
        emotion: 'wink',
      }
    }

    if (params.kind === 'dice') {
      const roll = Math.floor(Math.random() * params.sides) + 1
      const isCrit = roll === params.sides
      const isFumble = roll === 1
      const emotion: EmotionId = isCrit ? 'laugh' : isFumble ? 'surprised' : 'smile'
      if (lang === 'en') {
        return {
          text: `🎲 Rolled a d${params.sides}: ${roll}!${isCrit ? ' Natural max!' : ''}`,
          emotion,
        }
      }
      return {
        text: `🎲 Tiro il dado da ${params.sides}… è uscito ${roll}!${isCrit ? ' Colpo perfetto!' : ''}`,
        emotion,
      }
    }

    if (params.kind === 'pick') {
      const chosen = Math.random() < 0.5 ? params.optionA : params.optionB
      if (lang === 'en') {
        return {
          text: `Hmm… I pick ${chosen}! Sounds way more fun right now.`,
          emotion: 'smile',
        }
      }
      return {
        text: `Mmm… io scelgo ${chosen}! Mi ispira molto di più adesso.`,
        emotion: 'smile',
      }
    }

    // Rock-Paper-Scissors
    const moves: RpsMove[] = ['rock', 'paper', 'scissors']
    const lunaMove = moves[Math.floor(Math.random() * moves.length)]!
    const labels = lang === 'en' ? RPS_LABELS_EN : RPS_LABELS_IT

    const userWins =
      (params.userMove === 'rock' && lunaMove === 'scissors') ||
      (params.userMove === 'paper' && lunaMove === 'rock') ||
      (params.userMove === 'scissors' && lunaMove === 'paper')
    const tie = params.userMove === lunaMove

    if (tie) {
      return {
        text:
          lang === 'en'
            ? `I chose ${labels[lunaMove]} too! It's a tie (${rpsScore.user}–${rpsScore.luna}). Again!`
            : `Ho scelto ${labels[lunaMove]} anch'io! Pareggio (${rpsScore.user}–${rpsScore.luna}). Dai, un'altra!`,
        emotion: 'laugh',
      }
    }

    if (userWins) {
      rpsScore.user += 1
      return {
        text:
          lang === 'en'
            ? `I played ${labels[lunaMove]}… ugh, you win this round! (${rpsScore.user}–${rpsScore.luna})`
            : `Io ho buttato ${labels[lunaMove]}… uffa, punto tuo stavolta! (${rpsScore.user}–${rpsScore.luna})`,
        emotion: 'puffed',
      }
    }

    rpsScore.luna += 1
    return {
      text:
        lang === 'en'
          ? `I played ${labels[lunaMove]}! Haha, I win this round! (${rpsScore.user}–${rpsScore.luna})`
          : `Io ho buttato ${labels[lunaMove]}! Ahah, ho vinto io stavolta! (${rpsScore.user}–${rpsScore.luna})`,
      emotion: 'smug',
    }
  },
}
