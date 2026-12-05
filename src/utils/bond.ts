import type { Language } from './i18n'

export interface BondTier {
  level: 1 | 2 | 3 | 4
  minPoints: number
  nextPoints: number | null
  icon: string
  label: Record<Language, string>
  promptHint: Record<Language, string>
}

export const BOND_TIERS: readonly BondTier[] = [
  {
    level: 1,
    minPoints: 0,
    nextPoints: 15,
    icon: '🤍',
    label: { it: 'Conoscenza', en: 'Acquaintance', ja: 'はじめまして' },
    promptHint: {
      it: 'Vi state appena conoscendo: sei gentile, curiosa e accogliente.',
      en: 'You are just getting to know each other: be warm, curious, and welcoming.',
      ja: '知り合ったばかりです。やさしく好奇心いっぱいに迎えてください。',
    },
  },
  {
    level: 2,
    minPoints: 15,
    nextPoints: 45,
    icon: '💛',
    label: { it: 'Amicizia', en: 'Friendship', ja: '友だち' },
    promptHint: {
      it: 'Siete già buoni amici: parli con naturalezza, complicità e qualche battuta simpatica.',
      en: 'You are already good friends: speak naturally with warmth and playful banter.',
      ja: 'もう仲の良い友だちです。自然体で温かく、少しお茶目に話してください。',
    },
  },
  {
    level: 3,
    minPoints: 45,
    nextPoints: 100,
    icon: '🩷',
    label: { it: 'Complicità', en: 'Close Bond', ja: '仲良し' },
    promptHint: {
      it: 'C’è una bella complicità tra voi: sei affettuosa, attenta e spontanea.',
      en: 'You share a close bond: be affectionate, attentive, and spontaneous.',
      ja: 'とても仲が良い関係です。思いやりがあり、素直で親しみやすく接してください。',
    },
  },
  {
    level: 4,
    minPoints: 100,
    nextPoints: null,
    icon: '💖',
    label: { it: 'Sintonia Speciale', en: 'Special Bond', ja: '特別な絆' },
    promptHint: {
      it: 'Avete una sintonia profonda e speciale: sei premurosa, giocosa e pienamente a tuo agio con lui.',
      en: 'You share a deep, special bond: be caring, playful, and completely comfortable together.',
      ja: '深く特別な絆で結ばれています。心から安心し、愛情と遊び心をもって話してください。',
    },
  },
] as const

export function getBondTier(points: number): BondTier {
  const safe = Math.max(0, Math.floor(points || 0))
  for (let i = BOND_TIERS.length - 1; i >= 0; i--) {
    if (safe >= BOND_TIERS[i]!.minPoints) {
      return BOND_TIERS[i]!
    }
  }
  return BOND_TIERS[0]!
}

export function formatBondContext(language: Language, points: number): string {
  const tier = getBondTier(points)
  if (language === 'ja') {
    return `絆レベル：${tier.label.ja}。${tier.promptHint.ja}`
  }
  if (language === 'en') {
    return `Bond level: ${tier.label.en}. ${tier.promptHint.en}`
  }
  return `Sintonia attuale: ${tier.label.it}. ${tier.promptHint.it}`
}
