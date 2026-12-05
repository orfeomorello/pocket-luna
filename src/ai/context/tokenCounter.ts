import { CHARS_PER_TOKEN_FALLBACK, DEFAULT_MESSAGE_OVERHEAD, type Message, type Role } from './types'

export interface TokenizerLike {
  encode(text: string): { dims?: number[] } | number[]
}

export class TokenCounter {
  private tokenizer: TokenizerLike | null = null
  private ready = false

  init(tokenizer: TokenizerLike | null): void {
    this.tokenizer = tokenizer
    this.ready = Boolean(tokenizer)
  }

  isReady(): boolean {
    return this.ready
  }

  count(text: string): number {
    if (!text) return 0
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
