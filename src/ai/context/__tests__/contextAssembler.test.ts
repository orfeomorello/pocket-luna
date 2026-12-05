import { describe, expect, it, vi } from 'vitest'
import { ContextAssembler, normalizeAlternatingRoles } from '../contextAssembler'
import { TokenCounter } from '../tokenCounter'
import type { Message } from '../types'

describe('ContextAssembler', () => {
  it('never exceeds CONTEXT_BUDGET_TOKENS across 40+ messages and always cuts on a user turn boundary', async () => {
    const tc = new TokenCounter()
    let disposeCount = 0
    const assembler = new ContextAssembler(tc, {
      budgetTokens: 2048,
      keepRecentMessages: 12,
      createCache: () => ({
        dispose: () => {
          disposeCount++
        },
      }),
    })

    const l0 = 'Sei Luna, una compagna AI dolce e giocosa.'
    const l1 = '- [identity] name: Marco'
    const l2 = '## Chi è\nMarco, studente di informatica.'

    const messages: Message[] = Array.from({ length: 40 }, (_, i) => ({
      id: `msg-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Messaggio ${i}: "Mi chiamo Marco e stiamo chiacchierando di cose interessanti oggi."`,
      createdAt: i * 1000,
    }))

    const ctx = await assembler.build({ l0, l1, l2, messages })
    expect(ctx.budget.totalTokens).toBeLessThanOrEqual(2048)
    expect(ctx.messages[0]?.role).toBe('system')
    expect(ctx.messages[0]?.content).toContain(l0)
    expect(ctx.messages[0]?.content).toContain('Marco')
    // First non-system message in recent window MUST be a 'user' turn
    expect(ctx.messages[1]?.role).toBe('user')
    expect(ctx.overflowMessages.length).toBeGreaterThan(0)
    expect(disposeCount).toBe(0)
  })

  it('reuses KV cache as L3 grows, and invalidates via dispose() when L1 or L2 changes', async () => {
    const tc = new TokenCounter()
    const disposeSpy = vi.fn()
    const assembler = new ContextAssembler(tc, {
      budgetTokens: 2048,
      keepRecentMessages: 12,
      createCache: () => ({ dispose: disposeSpy }),
    })

    const l0 = 'System L0'
    const baseMsgs: Message[] = [
      { id: '1', role: 'user', content: 'Ciao', createdAt: 1 },
      { id: '2', role: 'assistant', content: 'Ciao!', createdAt: 2 },
    ]

    const t1 = await assembler.build({ l0, l1: '- name: Marco', l2: '', messages: baseMsgs })
    expect(t1.cacheEpoch).toBe(1)
    expect(t1.cacheInvalidated).toBe(false)

    // L3 grows (new turn added), prefix L0+L1+L2 unchanged -> cache MUST be reused
    const t2 = await assembler.build({
      l0,
      l1: '- name: Marco',
      l2: '',
      messages: [
        ...baseMsgs,
        { id: '3', role: 'user', content: 'Come va?', createdAt: 3 },
        { id: '4', role: 'assistant', content: 'Benissimo!', createdAt: 4 },
      ],
    })
    expect(t2.cacheEpoch).toBe(1)
    expect(t2.cacheInvalidated).toBe(false)
    expect(disposeSpy).toHaveBeenCalledTimes(0)

    // Modify L1 fact -> cache MUST be disposed and epoch incremented
    const t3 = await assembler.build({
      l0,
      l1: '- name: Marco\n- music: jazz',
      l2: '',
      messages: [
        ...baseMsgs,
        { id: '3', role: 'user', content: 'Come va?', createdAt: 3 },
        { id: '4', role: 'assistant', content: 'Benissimo!', createdAt: 4 },
      ],
    })
    expect(t3.cacheInvalidated).toBe(true)
    expect(t3.cacheEpoch).toBe(2)
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    // Refresh L2 rolling summary -> cache MUST be disposed and epoch incremented
    const t4 = await assembler.build({
      l0,
      l1: '- name: Marco\n- music: jazz',
      l2: '## Chi è\nMarco ama il jazz.',
      messages: [
        ...baseMsgs,
        { id: '3', role: 'user', content: 'Come va?', createdAt: 3 },
        { id: '4', role: 'assistant', content: 'Benissimo!', createdAt: 4 },
      ],
    })
    expect(t4.cacheInvalidated).toBe(true)
    expect(t4.cacheEpoch).toBe(3)
    expect(disposeSpy).toHaveBeenCalledTimes(2)
  })

  it('skips leading orphan assistant greetings before the first user turn', async () => {
    const tc = new TokenCounter()
    const assembler = new ContextAssembler(tc, { budgetTokens: 2048, keepRecentMessages: 12 })
    const ctx = await assembler.build({
      l0: 'Sei Luna.',
      l1: '',
      l2: '',
      messages: [
        { id: 'greet', role: 'assistant', content: 'Bentornato!', createdAt: 1 },
        { id: 'u1', role: 'user', content: 'Chi sei?', createdAt: 2 },
      ],
    })
    expect(ctx.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(ctx.messages[1]?.content).toBe('Chi sei?')
  })

  it('merges consecutive same-role turns for strict Gemma 3 chat_template alternation', () => {
    const merged = normalizeAlternatingRoles([
      { role: 'system', content: 'Sys' },
      { role: 'user', content: 'Ciao' },
      { role: 'user', content: 'Come stai?' },
      { role: 'assistant', content: 'Bene!' },
      { role: 'assistant', content: 'Tu?' },
    ])
    expect(merged.map((m) => m.role)).toEqual(['system', 'user', 'assistant'])
    expect(merged[1]?.content).toBe('Ciao\nCome stai?')
    expect(merged[2]?.content).toBe('Bene!\nTu?')
  })

  it('applies live config updates (budgetTokens / keepRecentMessages) without recreation', async () => {
    const tc = new TokenCounter()
    const assembler = new ContextAssembler(tc, { budgetTokens: 4096, keepRecentMessages: 12 })
    const messages: Message[] = Array.from({ length: 12 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${i}`,
      createdAt: i,
    }))

    const before = await assembler.build({ l0: 'Sys', l1: '', l2: '', messages })
    expect(before.budget.totalBudget).toBe(4096)
    expect(before.recentMessageIds).toHaveLength(12)

    assembler.updateConfig({ budgetTokens: 1024, keepRecentMessages: 4, compactThreshold: 0.6 })
    const after = await assembler.build({ l0: 'Sys', l1: '', l2: '', messages })
    expect(after.budget.totalBudget).toBe(1024)
    expect(after.recentMessageIds).toHaveLength(4)
  })

  it('uses KV window hysteresis in long conversations instead of invalidating cache on every turn', async () => {
    const tc = new TokenCounter()
    const disposeSpy = vi.fn()
    const assembler = new ContextAssembler(tc, {
      budgetTokens: 4096,
      keepRecentMessages: 12,
      createCache: () => ({ dispose: disposeSpy }),
    })

    const msgs: Message[] = Array.from({ length: 12 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Short message ${i}`,
      createdAt: i,
    }))

    const first = await assembler.build({ l0: 'Sys', l1: '', l2: '', messages: msgs })
    expect(first.cacheEpoch).toBe(1)

    // Add 4 more user+assistant turns (up to 20 messages total): KV cache MUST stay warm without sliding!
    for (let turn = 0; turn < 4; turn++) {
      const idx = msgs.length
      msgs.push(
        { id: `m-${idx}`, role: 'user', content: `Followup ${idx}`, createdAt: idx },
        { id: `m-${idx + 1}`, role: 'assistant', content: `Reply ${idx + 1}`, createdAt: idx + 1 },
      )
      const res = await assembler.build({ l0: 'Sys', l1: '', l2: '', messages: msgs })
      expect(res.cacheEpoch).toBe(1)
      expect(res.cacheInvalidated).toBe(false)
    }
    expect(disposeSpy).toHaveBeenCalledTimes(0)

    // Pushing past keepRecentMessages + 8 triggers a single clean batch slide back to 12 messages
    const idx = msgs.length
    msgs.push(
      { id: `m-${idx}`, role: 'user', content: `Overflow ${idx}`, createdAt: idx },
      { id: `m-${idx + 1}`, role: 'assistant', content: `Reply ${idx + 1}`, createdAt: idx + 1 },
    )
    const slid = await assembler.build({ l0: 'Sys', l1: '', l2: '', messages: msgs })
    expect(slid.cacheInvalidated).toBe(true)
    expect(slid.cacheEpoch).toBe(2)
    expect(slid.recentMessageIds).toHaveLength(12)
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })
})
