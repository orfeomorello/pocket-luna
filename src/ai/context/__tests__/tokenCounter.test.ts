import { describe, expect, it } from 'vitest'
import { formatLocalTimeContext } from '../prompts'
import { TokenCounter } from '../tokenCounter'
import { CHARS_PER_TOKEN_FALLBACK, DEFAULT_MESSAGE_OVERHEAD } from '../types'

describe('TokenCounter', () => {
  it('uses Italian chars/3.6 fallback when tokenizer is not initialized', () => {
    const tc = new TokenCounter()
    expect(tc.isReady()).toBe(false)
    const text = 'Ciao Luna, come stai oggi?'
    expect(tc.count(text)).toBe(Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK))
    expect(tc.count('')).toBe(0)
  })

  it('uses injected Qwen-style tokenizer when initialized (dims tensor)', () => {
    const tc = new TokenCounter()
    tc.init({
      encode: (text: string) => ({ dims: [1, text.split(/\s+/).length * 2] }),
    })
    expect(tc.isReady()).toBe(true)
    expect(tc.count('Ciao come stai')).toBe(6)
  })

  it('falls back gracefully if tokenizer throws', () => {
    const tc = new TokenCounter()
    tc.init({
      encode: () => {
        throw new Error('tokenizer error')
      },
    })
    const text = 'Prova fallback'
    expect(tc.count(text)).toBe(Math.ceil(text.length / CHARS_PER_TOKEN_FALLBACK))
  })

  it('memoizes repeated strings so long chats never re-tokenize the same history', () => {
    const tc = new TokenCounter()
    let calls = 0
    tc.init({
      encode: (text: string) => {
        calls++
        return Array.from({ length: text.length }, (_, i) => i)
      },
    })
    const history = 'Messaggio lungo ripetuto a ogni turno della conversazione'
    expect(tc.count(history)).toBe(history.length)
    expect(tc.count(history)).toBe(history.length)
    expect(tc.countMessages([{ role: 'user', content: history }])).toBe(
      history.length + DEFAULT_MESSAGE_OVERHEAD,
    )
    expect(calls).toBe(1)

    tc.clearCache()
    tc.count(history)
    expect(calls).toBe(2)
  })

  it('adds DEFAULT_MESSAGE_OVERHEAD (4) per message in countMessages', () => {
    const tc = new TokenCounter()
    tc.init({
      encode: (text: string) => Array.from({ length: text.length }, (_, i) => i),
    })
    const total = tc.countMessages([
      { role: 'user', content: 'abc' },
      { role: 'assistant', content: 'defgh' },
    ])
    expect(total).toBe(3 + DEFAULT_MESSAGE_OVERHEAD + 5 + DEFAULT_MESSAGE_OVERHEAD)
  })

  it('formats stable local time context without minutes', () => {
    const d = new Date(2026, 11, 3, 19, 45)
    const itStr = formatLocalTimeContext('it', d)
    const enStr = formatLocalTimeContext('en', d)
    expect(itStr).toContain('sera')
    expect(itStr).not.toContain('45')
    expect(enStr).toContain('evening')
    expect(enStr).not.toContain('45')
  })
})
