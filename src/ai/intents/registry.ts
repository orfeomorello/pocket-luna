import type { EmotionId } from '../responseNormalizer'
import type { Language } from '../../utils/i18n'
import type {
  CompanionIntent,
  DetectedIntentMatch,
  DirectIntentReply,
  IntentDetectContext,
  IntentExecutionActions,
  IntentMetadata,
} from './types'

/**
 * Modular registry for zero-latency Companion Intents.
 * Adding a new capability is as simple as implementing `CompanionIntent` and calling `register()`.
 */
export class IntentRegistry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private intents: Array<CompanionIntent<any>> = []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  register<TParams>(intent: CompanionIntent<TParams>): this {
    this.intents = this.intents.filter((i) => i.id !== intent.id)
    this.intents.push(intent as CompanionIntent<any>)
    this.intents.sort((a, b) => b.priority - a.priority)
    return this
  }

  listIds(): string[] {
    return this.intents.map((i) => i.id)
  }

  getCatalog(): Array<{ id: string; meta: IntentMetadata }> {
    const items: Array<{ id: string; meta: IntentMetadata }> = []
    for (const intent of this.intents) {
      if (intent.meta) {
        items.push({ id: intent.id, meta: intent.meta })
      }
    }
    return items
  }

  detect(text: string, ctx: IntentDetectContext): DetectedIntentMatch[] {
    const trimmed = text.trim()
    if (!trimmed) return []
    const matches: DetectedIntentMatch[] = []
    for (const intent of this.intents) {
      const params = intent.detect(trimmed, ctx)
      if (params !== null) {
        matches.push({ intent, params })
      }
    }
    return matches
  }

  buildCombinedTurnCue(matches: DetectedIntentMatch[], lang: Language): string {
    if (matches.length === 0) return ''
    return matches
      .map((m) => m.intent.buildTurnCue(m.params, lang))
      .filter((cue) => cue.trim().length > 0)
      .join('')
  }

  resolveRequestedEmotion(matches: DetectedIntentMatch[]): EmotionId | undefined {
    for (const m of matches) {
      const em = m.intent.getRequestedEmotion?.(m.params)
      if (em) return em
    }
    return undefined
  }

  resolveDirectReply(
    matches: DetectedIntentMatch[],
    lang: Language,
    originalText: string,
  ): DirectIntentReply | null {
    // Only bypass LLM when a single utility intent matched cleanly
    if (matches.length !== 1) return null
    const single = matches[0]!
    return single.intent.buildDirectReply?.(single.params, lang, originalText) ?? null
  }

  async runBeforeReply(
    matches: DetectedIntentMatch[],
    actions: IntentExecutionActions,
  ): Promise<void> {
    for (const m of matches) {
      if (m.intent.onBeforeReply) {
        await m.intent.onBeforeReply(m.params, actions)
      }
    }
  }

  async runAfterReply(
    matches: DetectedIntentMatch[],
    actions: IntentExecutionActions,
  ): Promise<void> {
    for (const m of matches) {
      if (m.intent.onAfterReply) {
        await m.intent.onAfterReply(m.params, actions)
      }
    }
  }
}
