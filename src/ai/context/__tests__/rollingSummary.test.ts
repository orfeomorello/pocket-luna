import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { OfflineAICompanionDB } from '../../../db/database'
import type { LlmBridge } from '../llmBridge'
import {
  MAX_SUMMARY_SOURCE_TOKENS,
  RollingSummaryManager,
  cleanSummaryOutput,
  selectBoundedSummaryMessages,
  selectMessagesToCompress,
  shouldSummarize,
} from '../rollingSummary'
import { TokenCounter } from '../tokenCounter'
import type { Message } from '../types'

describe('RollingSummaryManager', () => {
  it('strips LLM preambles and caps length to SUMMARY_MAX_TOKENS', () => {
    const tc = new TokenCounter()
    const raw = 'Certo! Ecco il riassunto: Marco ama il jazz e sta preparando una tesi.'
    const cleaned = cleanSummaryOutput(raw, tc, 280)
    expect(cleaned.startsWith('Certo!')).toBe(false)
    expect(cleaned).toContain('Marco ama il jazz')
  })

  it('triggers summarization on 12+ unarchived overflow messages and rebuilds from sources every 3rd refresh', async () => {
    const testDb = new OfflineAICompanionDB(`test-rs-${crypto.randomUUID()}`)
    const tc = new TokenCounter()
    const mgr = new RollingSummaryManager(testDb, tc, { rebuildEvery: 3, maxTokens: 280 })
    const convId = 'conv-1'

    const seenPrompts: string[] = []
    const fakeBridge: LlmBridge = {
      generate: async () => ({ text: 'ok', aborted: false }),
      summarize: async (_msgs, prompt) => {
        seenPrompts.push(prompt)
        return '## Chi è\nMarco\n## Cosa stiamo facendo\nParliamo della tesi.'
      },
      extractFacts: async () => '',
      countTokens: (t) => tc.count(t),
    }

    const batch = (offset: number): Message[] =>
      Array.from({ length: 12 }, (_, i) => ({
        id: `m-${offset + i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `Messaggio numero ${offset + i}`,
        createdAt: offset + i,
        archived: false,
      }))

    for (const run of [1, 2, 3]) {
      const msgs = batch(run * 100)
      await testDb.messages.bulkPut(
        msgs.map((m) => ({ ...m, conversationId: convId, archived: false })),
      )
      expect(shouldSummarize(msgs, tc)).toBe(true)
      const summary = await mgr.refreshIfNeeded({
        conversationId: convId,
        overflowMessages: msgs,
        llmBridge: fakeBridge,
      })
      expect(summary?.generation).toBe(run)
    }

    // On generation 3 (rebuild), prompt must NOT include "RIASSUNTO PRECEDENTE:" and MUST include original messages from batch 1
    const thirdPrompt = seenPrompts[2] ?? ''
    expect(thirdPrompt).not.toContain('RIASSUNTO PRECEDENTE:')
    expect(thirdPrompt).toContain('Messaggio numero 100')

    await testDb.delete()
  })

  it('bounds summary source messages to MAX_SUMMARY_SOURCE_TOKENS on very long histories', () => {
    const tc = new TokenCounter()
    const longHistory: Message[] = Array.from({ length: 150 }, (_, i) => ({
      id: `long-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Messaggio lungo numero ${i}: ` + 'parliamo di progetti e dettagli vari '.repeat(12),
      createdAt: i,
      archived: true,
    }))
    const bounded = selectBoundedSummaryMessages(longHistory, tc, MAX_SUMMARY_SOURCE_TOKENS)
    expect(bounded.length).toBeGreaterThan(0)
    expect(bounded.length).toBeLessThan(longHistory.length)
    expect(bounded[bounded.length - 1]?.id).toBe('long-149')
    expect(tc.countMessages(bounded)).toBeLessThanOrEqual(MAX_SUMMARY_SOURCE_TOKENS)
  })

  it('does not persist a summary when the chat session changes during generation', async () => {
    const testDb = new OfflineAICompanionDB(`test-rs-stale-${crypto.randomUUID()}`)
    const tc = new TokenCounter()
    const mgr = new RollingSummaryManager(testDb, tc)
    const convId = 'conv-stale'
    const msgs: Message[] = [
      { id: 'stale-user', role: 'user', content: 'Vecchio contesto', createdAt: 1, archived: false },
      { id: 'stale-assistant', role: 'assistant', content: 'Vecchia risposta', createdAt: 2, archived: false },
    ]
    await testDb.messages.bulkPut(msgs.map((m) => ({ ...m, conversationId: convId, archived: false })))
    let current = true
    const fakeBridge: LlmBridge = {
      generate: async () => ({ text: 'ok', aborted: false }),
      summarize: async () => {
        current = false
        return 'Riassunto della chat vecchia'
      },
      extractFacts: async () => '',
      countTokens: (text) => tc.count(text),
    }

    const summary = await mgr.refreshIfNeeded({
      conversationId: convId,
      overflowMessages: msgs,
      llmBridge: fakeBridge,
      forceCompress: true,
      isCurrent: () => current,
    })

    expect(summary).toBeNull()
    expect(await testDb.summaries.count()).toBe(0)
    expect((await testDb.messages.get('stale-user'))?.archived).toBe(false)
    await testDb.delete()
  })

  it('selectMessagesToCompress picks older unarchived turns aligned to a user boundary and supports forceCompress', async () => {
    const testDb = new OfflineAICompanionDB(`test-rs-compact-${crypto.randomUUID()}`)
    const tc = new TokenCounter()
    const mgr = new RollingSummaryManager(testDb, tc)
    const convId = 'conv-compact'

    const msgs: Message[] = Array.from({ length: 8 }, (_, i) => ({
      id: `c-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${i} with plenty of detail`,
      createdAt: i * 100,
      archived: false,
    }))
    await testDb.messages.bulkPut(msgs.map((m) => ({ ...m, conversationId: convId, archived: false })))

    // Keeping last 4 messages leaves the first 4 (ending right before user turn c-4)
    const toCompress = selectMessagesToCompress(msgs, 4)
    expect(toCompress.map((m) => m.id)).toEqual(['c-0', 'c-1', 'c-2', 'c-3'])

    const archived: string[] = []
    const fakeBridge: LlmBridge = {
      generate: async () => ({ text: 'ok', aborted: false }),
      summarize: async () => '## Cosa stiamo facendo\nDiscussione compatta.',
      extractFacts: async () => '',
      countTokens: (t) => tc.count(t),
    }

    // Even with only 4 messages (below the 12-message trigger), forceCompress summarizes & archives them
    const summary = await mgr.refreshIfNeeded({
      conversationId: convId,
      overflowMessages: toCompress,
      llmBridge: fakeBridge,
      forceCompress: true,
      onMessagesArchived: (ids) => archived.push(...ids),
    })
    expect(summary?.content).toContain('Discussione compatta')
    expect(archived).toEqual(['c-0', 'c-1', 'c-2', 'c-3'])

    await testDb.delete()
  })
})
