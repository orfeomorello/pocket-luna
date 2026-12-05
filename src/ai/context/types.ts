export const CONTEXT_BUDGET_TOKENS = 2048
export const CONTEXT_HARD_CAP_TOKENS = 3072
export const COMPACT_THRESHOLD = 0.75
export const KEEP_RECENT_MESSAGES = 12
export const KEEP_SYSTEM_MESSAGES = true
export const SUMMARY_MAX_TOKENS = 280
export const SUMMARY_TARGET_TOKENS = 200
export const ARCHIVE_TRIGGER_MESSAGES = 12
export const ARCHIVE_TRIGGER_TOKENS = 600
export const MEMORY_FACTS_MAX = 20
export const MEMORY_REFRESH_EVERY = 8
export const REBUILD_SUMMARY_EVERY = 3
export const CHARS_PER_TOKEN_FALLBACK = 3.6
export const DEFAULT_MESSAGE_OVERHEAD = 4

export type ContextLevel = 'L0' | 'L1' | 'L2' | 'L3'

export type Role = 'system' | 'user' | 'assistant'

export interface Message {
  id: string
  role: Role
  content: string
  createdAt: number
  archived?: boolean
}

export type FactCategory = 'identity' | 'preference' | 'project' | 'event' | 'boundary'

export interface MemoryFact {
  id: string
  category: FactCategory
  key: string
  value: string
  confidence: number
  source: 'rule' | 'llm' | 'user'
  createdAt: number
  lastSeenAt: number
  expiresAt?: number
  pinned: boolean
  status: 'active' | 'superseded' | 'archived'
}

export interface SummaryRecord {
  id: string
  conversationId: string
  content: string
  sourceMessageIds: string[]
  generation: number
  tokenCount: number
  createdAt: number
}

export interface ContextBudget {
  totalBudget: number
  l0Tokens: number
  l1Tokens: number
  l2Tokens: number
  l3Tokens: number
  totalTokens: number
  utilization: number
  shouldCompact: boolean
}

export interface ContextConfig {
  budgetTokens: number
  compactThreshold: number
  keepRecentMessages: number
  summaryMaxTokens: number
  archiveTriggerMessages: number
  archiveTriggerTokens: number
  memoryFactsMax: number
  rebuildSummaryEvery: number
}

export const DEFAULT_CONTEXT_CONFIG: ContextConfig = {
  budgetTokens: CONTEXT_BUDGET_TOKENS,
  compactThreshold: COMPACT_THRESHOLD,
  keepRecentMessages: KEEP_RECENT_MESSAGES,
  summaryMaxTokens: SUMMARY_MAX_TOKENS,
  archiveTriggerMessages: ARCHIVE_TRIGGER_MESSAGES,
  archiveTriggerTokens: ARCHIVE_TRIGGER_TOKENS,
  memoryFactsMax: MEMORY_FACTS_MAX,
  rebuildSummaryEvery: REBUILD_SUMMARY_EVERY,
}

export interface KvCacheLike {
  dispose(): Promise<void> | void
}

export interface AssembledContext {
  messages: Array<{ id?: string; role: Role; content: string }>
  recentMessageIds: string[]
  overflowMessages: Message[]
  budget: ContextBudget
  cacheEpoch: number
  prefixHash: string
  cacheInvalidated: boolean
  cache: KvCacheLike | null
}
