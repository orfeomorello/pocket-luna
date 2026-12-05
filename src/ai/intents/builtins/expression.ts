import type { EmotionId } from '../../responseNormalizer'
import type { CompanionIntent } from '../types'

export interface ExpressionIntentParams {
  emotion: EmotionId
}

// Only trigger on explicit requests directed at Luna (never on "oggi sono triste" etc.)
const DIRECT_EXPRESSION_PATTERNS: Array<{ emotion: EmotionId; re: RegExp }> = [
  {
    emotion: 'wink',
    re: /\b(?:fammi\s+(?:un\s+|l['’])?occhiolino|fai\s+l['’]occhiolino|ammicca|wink\s+at\s+me|give\s+me\s+a\s+wink)\b|ウインクして/i,
  },
  {
    emotion: 'smile',
    re: /\b(?:sorridimi|fammi\s+un\s+sorriso|fammi\s+vedere\s+un\s+sorriso|smile\s+for\s+me|give\s+me\s+a\s+smile)\b/i,
  },
  {
    emotion: 'laugh',
    re: /\b(?:fammi\s+una\s+risata|ridi\s+per\s+me|laugh\s+for\s+me)\b/i,
  },
  {
    emotion: 'puffed',
    re: /\b(?:fai\s+il\s+broncio|fammi\s+il\s+broncio|pout\s+for\s+me|give\s+me\s+a\s+pout)\b/i,
  },
  {
    emotion: 'shy',
    re: /\b(?:arrossisci|fai\s+la\s+timida|blush\s+for\s+me)\b/i,
  },
  {
    emotion: 'angry',
    re: /\b(?:fai\s+la\s+faccia\s+arrabbiata|fai\s+l'arrabbiata|look\s+angry\s+for\s+me)\b/i,
  },
  {
    emotion: 'surprised',
    re: /\b(?:fai\s+la\s+faccia\s+sorpresa|look\s+surprised)\b/i,
  },
  {
    emotion: 'smug',
    re: /\b(?:fai\s+la\s+faccia\s+compiaciuta|fai\s+la\s+furbetta|give\s+me\s+a\s+smug\s+look)\b/i,
  },
]

export const expressionIntent: CompanionIntent<ExpressionIntentParams> = {
  id: 'expression',
  priority: 40,
  meta: {
    icon: '😉',
    title: { it: 'Espressioni', en: 'Expressions', ja: '表情リクエスト' },
    example: { it: "Fammi l'occhiolino!", en: 'Give me a wink!', ja: 'ウインクして！' },
  },
  detect(text) {
    for (const { emotion, re } of DIRECT_EXPRESSION_PATTERNS) {
      if (re.test(text)) {
        return { emotion }
      }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (lang === 'ja') {
      return `\n[アプリ注記：アバターが今 [${params.emotion}] の表情を見せています。お茶目に返答し、[${params.emotion}] を含めてください。]`
    }
    if (lang === 'en') {
      return `\n[App note: your avatar is showing the [${params.emotion}] expression right now. Reply playfully and include [${params.emotion}].]`
    }
    return `\n[Nota app: il tuo avatar sta mostrando l'espressione [${params.emotion}] proprio ora. Rispondi in modo giocoso e includi [${params.emotion}].]`
  },
  getRequestedEmotion(params) {
    return params.emotion
  },
}
