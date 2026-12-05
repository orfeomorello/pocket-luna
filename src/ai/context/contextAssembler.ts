import type { TokenCounter } from './tokenCounter'
import {
  COMPACT_THRESHOLD,
  CONTEXT_BUDGET_TOKENS,
  KEEP_RECENT_MESSAGES,
  type AssembledContext,
  type ContextBudget,
  type KvCacheLike,
  type Message,
  type Role,
} from './types'

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function selectRecentWindow(
  messages: Message[],
  keepLast: number,
  tokenCounter: TokenCounter,
  maxRecentTokens: number,
): { recent: Message[]; overflow: Message[] } {
  const turns = messages.filter((m) => m.role !== 'system')
  if (turns.length === 0) {
    return { recent: [], overflow: [] }
  }

  let start = Math.max(0, turns.length - keepLast)
  // Always align window start to a user turn boundary (§4)
  while (start > 0 && turns[start]?.role !== 'user') {
    start--
  }
  // Never start L3 with orphan assistant greetings before the first user turn
  while (start < turns.length && turns[start]?.role !== 'user') {
    start++
  }

  // Enforce token budget for L3 while keeping at least the most recent user turn if possible
  while (start < turns.length - 1) {
    const candidate = turns.slice(start)
    if (tokenCounter.countMessages(candidate) <= maxRecentTokens) {
      break
    }
    start++
    while (start < turns.length && turns[start]?.role !== 'user') {
      start++
    }
  }

  // Edge case: if single last message still exceeds budget, keep only last user turn (or last turn)
  if (start >= turns.length) {
    start = turns.length - 1
    while (start > 0 && turns[start]?.role !== 'user') {
      start--
    }
  }

  return {
    recent: turns.slice(start),
    overflow: turns.slice(0, start),
  }
}

export function normalizeAlternatingRoles(
  messages: Array<{ id?: string; role: Role; content: string }>,
): Array<{ id?: string; role: Role; content: string }> {
  const out: Array<{ id?: string; role: Role; content: string }> = []
  for (const m of messages) {
    const prev = out[out.length - 1]
    if (prev && prev.role === m.role && m.role !== 'system') {
      prev.content = `${prev.content}\n${m.content}`.trim()
      if (m.id) prev.id = m.id
    } else {
      out.push({ ...(m.id ? { id: m.id } : {}), role: m.role, content: m.content })
    }
  }
  return out
}

export function composeSystemBlock(l0: string, l1: string, l2: string): string {
  const sections: string[] = [l0.trim()]
  if (l1.trim()) {
    sections.push(`## Cosa ricordo di te\n${l1.trim()}`)
  }
  if (l2.trim()) {
    sections.push(`## Dove eravamo rimasti\n${l2.trim()}`)
  }
  return sections.join('\n\n')
}

/**
 * Allow the active KV-cached window to grow by up to this many messages beyond
 * `keepRecentMessages` (while still strictly within `budgetTokens`) before sliding,
 * avoiding full KV-cache invalidation + full WebGPU prefill on every single turn.
 */
const KV_WINDOW_HYSTERESIS_MESSAGES = 8

export interface ContextAssemblerOptions {
  budgetTokens?: number
  compactThreshold?: number
  keepRecentMessages?: number
  createCache?: () => KvCacheLike
}

export class ContextAssembler {
  private readonly tokenCounter: TokenCounter
  private budgetTokens: number
  private compactThreshold: number
  private keepRecentMessages: number
  private readonly createCache?: () => KvCacheLike

  private cache: KvCacheLike | null = null
  private cacheEpoch = 0
  private cachedPrefixHash: string | null = null
  private cachedWindowStartId: string | null = null

  constructor(tokenCounter: TokenCounter, opts?: ContextAssemblerOptions) {
    this.tokenCounter = tokenCounter
    this.budgetTokens = opts?.budgetTokens ?? CONTEXT_BUDGET_TOKENS
    this.compactThreshold = opts?.compactThreshold ?? COMPACT_THRESHOLD
    this.keepRecentMessages = opts?.keepRecentMessages ?? KEEP_RECENT_MESSAGES
    this.createCache = opts?.createCache
  }

  stablePrefixHash(l0: string, l1: string, l2: string): string {
    return fnv1aHash(`${l0.trim()}||${l1.trim()}||${l2.trim()}`)
  }

  getEpoch(): number {
    return this.cacheEpoch
  }

  getCachedPrefixHash(): string | null {
    return this.cachedPrefixHash
  }

  /** Updates context budget parameters live when user adjusts Advanced settings. */
  updateConfig(opts: {
    budgetTokens?: number
    compactThreshold?: number
    keepRecentMessages?: number
  }): void {
    if (typeof opts.budgetTokens === 'number' && opts.budgetTokens >= 512) {
      if (opts.budgetTokens !== this.budgetTokens) {
        this.cachedWindowStartId = null
      }
      this.budgetTokens = opts.budgetTokens
    }
    if (typeof opts.compactThreshold === 'number' && opts.compactThreshold > 0 && opts.compactThreshold <= 1) {
      this.compactThreshold = opts.compactThreshold
    }
    if (typeof opts.keepRecentMessages === 'number' && opts.keepRecentMessages >= 2) {
      if (opts.keepRecentMessages !== this.keepRecentMessages) {
        this.cachedWindowStartId = null
      }
      this.keepRecentMessages = opts.keepRecentMessages
    }
  }

  async build(params: {
    l0: string
    l1: string
    l2: string
    messages: Message[]
  }): Promise<AssembledContext> {
    const { l0, l1, l2, messages } = params

    const l0Tokens = this.tokenCounter.count(l0.trim())
    const l1Tokens = l1.trim() ? this.tokenCounter.count(`## Cosa ricordo di te\n${l1.trim()}`) : 0
    const l2Tokens = l2.trim() ? this.tokenCounter.count(`## Dove eravamo rimasti\n${l2.trim()}`) : 0
    const systemText = composeSystemBlock(l0, l1, l2)
    const systemTotalTokens = this.tokenCounter.count(systemText) + 4

    const remainingForL3 = Math.max(64, this.budgetTokens - systemTotalTokens)
    const prefixHash = this.stablePrefixHash(l0, l1, l2)
    const prefixChanged = this.cachedPrefixHash !== null && prefixHash !== this.cachedPrefixHash

    // Try preserving the current KV-cached window start (hysteresis) so long chats get
    // several consecutive KV-cache hits instead of sliding & re-prefilling every single turn.
    let recent: Message[]
    let overflow: Message[]
    const turns = messages.filter((m) => m.role !== 'system')
    const anchorIdx =
      !prefixChanged && this.cachedWindowStartId !== null
        ? turns.findIndex((m) => m.id === this.cachedWindowStartId)
        : -1

    if (
      anchorIdx !== -1 &&
      turns[anchorIdx]?.role === 'user' &&
      turns.length - anchorIdx <= this.keepRecentMessages + KV_WINDOW_HYSTERESIS_MESSAGES
    ) {
      const anchoredRecent = turns.slice(anchorIdx)
      if (this.tokenCounter.countMessages(anchoredRecent) <= remainingForL3) {
        recent = anchoredRecent
        overflow = turns.slice(0, anchorIdx)
      } else {
        const selected = selectRecentWindow(
          messages,
          this.keepRecentMessages,
          this.tokenCounter,
          remainingForL3,
        )
        recent = selected.recent
        overflow = selected.overflow
      }
    } else {
      const selected = selectRecentWindow(
        messages,
        this.keepRecentMessages,
        this.tokenCounter,
        remainingForL3,
      )
      recent = selected.recent
      overflow = selected.overflow
    }

    const windowStartId = recent[0]?.id ?? null

    // KV cache is positional: invalidate if stable prefix (L0+L1+L2) changed
    // OR if the sliding window dropped older turns (start message changed).
    const windowSlid =
      this.cachedWindowStartId !== null &&
      windowStartId !== null &&
      windowStartId !== this.cachedWindowStartId

    let cacheInvalidated = false
    if (this.cachedPrefixHash === null) {
      this.cache = this.createCache ? this.createCache() : null
      this.cachedPrefixHash = prefixHash
      this.cachedWindowStartId = windowStartId
      this.cacheEpoch = 1
    } else if (prefixChanged || windowSlid) {
      if (this.cache) {
        await this.cache.dispose()
      }
      this.cache = this.createCache ? this.createCache() : null
      this.cachedPrefixHash = prefixHash
      this.cachedWindowStartId = windowStartId
      this.cacheEpoch++
      cacheInvalidated = true
    } else if (this.cachedWindowStartId === null && windowStartId !== null) {
      this.cachedWindowStartId = windowStartId
    }

    const l3Tokens = this.tokenCounter.countMessages(recent)
    const totalTokens = systemTotalTokens + l3Tokens
    const utilization = totalTokens / this.budgetTokens

    const budget: ContextBudget = {
      totalBudget: this.budgetTokens,
      l0Tokens,
      l1Tokens,
      l2Tokens,
      l3Tokens,
      totalTokens,
      utilization,
      shouldCompact: utilization >= this.compactThreshold,
    }

    const assembledMessages = normalizeAlternatingRoles([
      { role: 'system', content: systemText },
      ...recent.map((m) => ({ id: m.id, role: m.role, content: m.content })),
    ])

    return {
      messages: assembledMessages,
      recentMessageIds: recent.map((m) => m.id),
      overflowMessages: overflow,
      budget,
      cacheEpoch: this.cacheEpoch,
      prefixHash,
      cacheInvalidated,
      cache: this.cache,
    }
  }

  async invalidate(): Promise<void> {
    if (this.cache) {
      await this.cache.dispose()
    }
    this.cache = this.createCache ? this.createCache() : null
    this.cachedPrefixHash = null
    this.cachedWindowStartId = null
    this.cacheEpoch++
  }

  async dispose(): Promise<void> {
    if (this.cache) {
      await this.cache.dispose()
      this.cache = null
    }
    this.cachedPrefixHash = null
    this.cachedWindowStartId = null
  }
}
