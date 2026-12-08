import Dexie from 'dexie'
import type { OfflineAICompanionDB } from '../../db/database'
import type { LlmBridge } from './llmBridge'
import { ROLLING_SUMMARY_PROMPT } from './prompts'
import type { TokenCounter } from './tokenCounter'
import {
  ARCHIVE_TRIGGER_MESSAGES,
  ARCHIVE_TRIGGER_TOKENS,
  REBUILD_SUMMARY_EVERY,
  SUMMARY_MAX_TOKENS,
  type Message,
  type SummaryRecord,
} from './types'

const PREAMBLE_PATTERNS = [
  /^(?:certo|ecco|certamente|va bene|ok)[!.,:\s]*(?:ecco\s+)?(?:il\s+)?riassunto[:\s-]*/i,
  /^riassunto[:\s-]*/i,
  /^ecco\s+un\s+riassunto[:\s-]*/i,
]

/** Cap total source tokens sent into background summarization so rebuilds never cause huge WebGPU prefills. */
export const MAX_SUMMARY_SOURCE_TOKENS = 1200

export function selectBoundedSummaryMessages(
  messages: Message[],
  tokenCounter: TokenCounter,
  maxTokens = MAX_SUMMARY_SOURCE_TOKENS,
): Message[] {
  if (messages.length === 0) return []
  const picked: Message[] = []
  let total = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    const cost = tokenCounter.count(m.content) + 6
    if (picked.length > 0 && total + cost > maxTokens) {
      break
    }
    picked.push(m)
    total += cost
  }
  picked.reverse()
  return picked
}

/**
 * Selects older unarchived messages to fold into the L2 rolling summary when
 * context utilization approaches the compact threshold (e.g. 75%), while keeping
 * at least `keepRecentMessages` live turns aligned on a user-turn boundary.
 */
export function selectMessagesToCompress(
  messages: Message[],
  keepRecentMessages = 4,
): Message[] {
  const unarchived = messages.filter((m) => m.role !== 'system' && !m.archived)
  if (unarchived.length <= keepRecentMessages) return []

  let cut = unarchived.length - keepRecentMessages
  // Align the retained tail start onto a user turn so the live window never begins with an orphan assistant reply
  while (cut > 0 && unarchived[cut]?.role !== 'user') {
    cut--
  }
  if (cut < 2) return []
  return unarchived.slice(0, cut)
}

export function shouldSummarize(
  overflowMessages: Message[],
  tokenCounter: TokenCounter,
  triggerMessages = ARCHIVE_TRIGGER_MESSAGES,
  triggerTokens = ARCHIVE_TRIGGER_TOKENS,
): boolean {
  const unarchived = overflowMessages.filter((m) => m.role !== 'system' && !m.archived)
  if (unarchived.length === 0) return false
  if (unarchived.length >= triggerMessages) return true
  const tokens = tokenCounter.countMessages(unarchived)
  return tokens >= triggerTokens
}

export function cleanSummaryOutput(
  raw: string,
  tokenCounter: TokenCounter,
  maxTokens = SUMMARY_MAX_TOKENS,
): string {
  let text = raw.trim()
  for (const pattern of PREAMBLE_PATTERNS) {
    text = text.replace(pattern, '').trim()
  }
  text = text.replace(/^["«“]|["»”]$/g, '').trim()

  if (tokenCounter.count(text) <= maxTokens) {
    return text
  }

  // Trim cleanly by words to stay within SUMMARY_MAX_TOKENS
  const words = text.split(/\s+/)
  let low = 0
  let high = words.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = words.slice(0, mid).join(' ')
    if (tokenCounter.count(candidate) <= maxTokens) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return words.slice(0, low).join(' ').trim()
}

export class RollingSummaryManager {
  private readonly db: OfflineAICompanionDB
  private readonly tokenCounter: TokenCounter
  private readonly rebuildEvery: number
  private readonly maxTokens: number

  constructor(
    db: OfflineAICompanionDB,
    tokenCounter: TokenCounter,
    opts?: { rebuildEvery?: number; maxTokens?: number },
  ) {
    this.db = db
    this.tokenCounter = tokenCounter
    this.rebuildEvery = opts?.rebuildEvery ?? REBUILD_SUMMARY_EVERY
    this.maxTokens = opts?.maxTokens ?? SUMMARY_MAX_TOKENS
  }

  async getLatestSummary(conversationId: string): Promise<SummaryRecord | null> {
    const latest = await this.db.summaries
      .where('[conversationId+createdAt]')
      .between([conversationId, Dexie.minKey], [conversationId, Dexie.maxKey])
      .reverse()
      .first()
    return latest ?? null
  }

  async refreshIfNeeded(params: {
    conversationId: string
    overflowMessages: Message[]
    llmBridge: LlmBridge
    customSummaryPrompt?: string
    forceRebuild?: boolean
    /** Compress the provided `overflowMessages` immediately even if below message/token trigger counts (e.g. 75% budget compaction). */
    forceCompress?: boolean
    onMessagesArchived?: (ids: string[]) => void
    isCurrent?: () => boolean
  }): Promise<SummaryRecord | null> {
    const {
      conversationId,
      overflowMessages,
      llmBridge,
      customSummaryPrompt,
      forceRebuild,
      forceCompress,
      onMessagesArchived,
      isCurrent,
    } = params
    const unarchived = overflowMessages.filter((m) => m.role !== 'system' && !m.archived)

    if (!forceRebuild && !forceCompress && !shouldSummarize(unarchived, this.tokenCounter)) {
      return this.getLatestSummary(conversationId)
    }
    if (forceCompress && !forceRebuild && unarchived.length === 0) {
      return this.getLatestSummary(conversationId)
    }

    const latest = await this.getLatestSummary(conversationId)
    const nextGeneration = (latest?.generation ?? 0) + 1
    const isRebuild = Boolean(forceRebuild) || (this.rebuildEvery > 0 && nextGeneration % this.rebuildEvery === 0)

    let sourceMessages: Message[] = []
    if (isRebuild) {
      // Anti-drift: rebuild from original archived messages stored in IndexedDB (§5)
      const allConvMessages = await this.db.messages
        .where('conversationId')
        .equals(conversationId)
        .sortBy('createdAt')
      const unarchivedIds = new Set(unarchived.map((m) => m.id))
      sourceMessages = allConvMessages
        .filter((m) => m.role !== 'system' && (m.archived || unarchivedIds.has(m.id)))
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt,
          archived: m.archived,
        }))
    } else {
      sourceMessages = unarchived
    }

    if (sourceMessages.length === 0) {
      return latest
    }

    const boundedSources = selectBoundedSummaryMessages(
      sourceMessages,
      this.tokenCounter,
      MAX_SUMMARY_SOURCE_TOKENS,
    )

    const lines: string[] = []
    if (!isRebuild && latest?.content) {
      lines.push(`RIASSUNTO PRECEDENTE:\n${latest.content}\n`)
    }
    lines.push(
      ...boundedSources.map(
        (m) => `${m.role === 'user' ? 'Utente' : 'Companion'}: ${m.content}`,
      ),
    )

    const template = customSummaryPrompt?.trim() || ROLLING_SUMMARY_PROMPT
    const prompt = template.replace('{testo}', lines.join('\n'))
    const rawSummary = await llmBridge.summarize(boundedSources, prompt)
    if (isCurrent && !isCurrent()) return null
    const cleaned = cleanSummaryOutput(rawSummary, this.tokenCounter, this.maxTokens)

    if (!cleaned) {
      return latest
    }

    const record: SummaryRecord = {
      id: crypto.randomUUID(),
      conversationId,
      content: cleaned,
      sourceMessageIds: boundedSources.map((m) => m.id),
      generation: nextGeneration,
      tokenCount: this.tokenCounter.count(cleaned),
      createdAt: Date.now(),
    }

    const idsToArchive = unarchived.map((m) => m.id)
    let persisted = false
    await this.db.transaction('rw', [this.db.summaries, this.db.messages], async () => {
      if (isCurrent && !isCurrent()) return
      await this.db.summaries.put(record)
      if (idsToArchive.length > 0) {
        await this.db.messages.where('id').anyOf(idsToArchive).modify({ archived: true })
      }
      persisted = true
    })
    if (!persisted) return null
    if (idsToArchive.length > 0) {
      onMessagesArchived?.(idsToArchive)
    }

    return record
  }
}
