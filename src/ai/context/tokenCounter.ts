import { CHARS_PER_TOKEN_FALLBACK, DEFAULT_MESSAGE_OVERHEAD, type Message, type Role } from './types'

export interface TokenizerLike {
  encode(text: string): { dims?: number[] } | number[]
}

/** Bounded LRU-ish cache: long chats count the same strings many times per turn. */
const MAX_CACHED_STRINGS = 1500

export class TokenCounter {
  private tokenizer: TokenizerLike | null = null
  private ready = false
  private readonly cache = new Map<string, number>()

  init(tokenizer: TokenizerLike | null): void {
    this.tokenizer = tokenizer
    this.ready = Boolean(tokenizer)
    this.cache.clear()
  }

  isReady(): boolean {
    return this.ready
  }

  /** Drops memoized counts (e.g. after switching model/tokenizer). */
  clearCache(): void {
    this.cache.clear()
  }

  count(text: string): number {
    if (!text) return 0
    const cached = this.cache.get(text)
    if (cached !== undefined) return cached

    const value = this.countUncached(text)
    if (this.cache.size >= MAX_CACHED_STRINGS) {
      const oldest = this.cache.keys().next()
      if (!oldest.done) this.cache.delete(oldest.value)
    }
    this.cache.set(text, value)
    return value
  }

  private countUncached(text: string): number {
    if (!this.ready || !this.tokenizer) {
      return Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    }
    try {
      const encoded = this.tokenizer.encode(text)
      if (Array.isArray(encoded)) {
        return encoded.length
      }
      const dims = encoded?.dims
      if (Array.isArray(dims) && dims.length > 0) {
        const last = dims[dims.length - 1]
        if (typeof last === 'number' && Number.isFinite(last)) {
          return last
        }
      }
      return Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    } catch {
      return Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK)
    }
  }

  countMessages(messages: ReadonlyArray<Pick<Message, 'content'> | { role: Role; content: string }>): number {
    return messages.reduce((sum, m) => sum + this.count(m.content) + DEFAULT_MESSAGE_OVERHEAD, 0)
  }
}
