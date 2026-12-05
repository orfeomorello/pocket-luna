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
    label: { it: 'Conoscenza', en: 'Acquaintance' },
    promptHint: {
      it: 'Vi state appena conoscendo: sei gentile, curiosa e accogliente.',
      en: 'You are just getting to know each other: be warm, curious, and welcoming.',
    },
  },
  {
    level: 2,
    minPoints: 15,
    nextPoints: 45,
    icon: '💛',
    label: { it: 'Amicizia', en: 'Friendship' },
    promptHint: {
      it: 'Siete già buoni amici: parli con naturalezza, complicità e qualche battuta simpatica.',
      en: 'You are already good friends: speak naturally with warmth and playful banter.',
    },
  },
  {
    level: 3,
    minPoints: 45,
    nextPoints: 100,
    icon: '🩷',
    label: { it: 'Complicità', en: 'Close Bond' },
    promptHint: {
      it: 'C’è una bella complicità tra voi: sei affettuosa, attenta e spontanea.',
      en: 'You share a close bond: be affectionate, attentive, and spontaneous.',
    },
  },
  {
    level: 4,
    minPoints: 100,
    nextPoints: null,
    icon: '💖',
    label: { it: 'Sintonia Speciale', en: 'Special Bond' },
    promptHint: {
      it: 'Avete una sintonia profonda e speciale: sei premurosa, giocosa e pienamente a tuo agio con lui.',
      en: 'You share a deep, special bond: be caring, playful, and completely comfortable together.',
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
  if (language === 'en') {
    return `Bond level: ${tier.label.en}. ${tier.promptHint.en}`
  }
  return `Sintonia attuale: ${tier.label.it}. ${tier.promptHint.it}`
}
