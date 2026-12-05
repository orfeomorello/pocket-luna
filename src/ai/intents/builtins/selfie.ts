import type { EmotionId } from '../../responseNormalizer'
import { buildSelfieTurnCue, detectSelfieIntent } from '../../selfieIntent'
import type { CompanionIntent } from '../types'

export interface SelfieIntentParams {
  requestedEmotion: EmotionId | null
}

export const selfieIntent: CompanionIntent<SelfieIntentParams> = {
  id: 'selfie',
  priority: 50,
  meta: {
    icon: '📸',
    title: { it: 'Selfie in chat', en: 'In-chat selfie', ja: 'チャットで自撮り' },
    example: { it: 'Mandami un selfie sorridente!', en: 'Send me a smiling selfie!', ja: '笑顔の自撮りを送って！' },
  },
  detect(text, ctx) {
    const res = detectSelfieIntent(text, { hasUserImages: ctx.hasUserImages })
    if (!res.triggered) return null
    return { requestedEmotion: res.requestedEmotion }
  },
  buildTurnCue(params, lang) {
    return buildSelfieTurnCue(lang, params.requestedEmotion)
  },
  getRequestedEmotion(params) {
    return params.requestedEmotion ?? undefined
  },
}
