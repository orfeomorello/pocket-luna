import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { OfflineAICompanionDB } from '../../../db/database'
import { MemoryBank, consolidate, decay, extractFactsByRules, parseFacts } from '../memoryBank'
import type { MemoryFact } from '../types'

describe('MemoryBank', () => {
  it('extracts Italian identity, preference, project, event, and boundary via deterministic rules', () => {
    const facts = extractFactsByRules(
      'Ciao, mi chiamo Marco. Mi piace ascoltare jazz la sera. Studio informatica a Milano. Ho un esame di statistica il 15 dicembre. Non voglio parlare di politica.',
    )
    expect(facts.some((f) => f.category === 'identity' && f.key === 'name' && f.value === 'Marco')).toBe(true)
    expect(facts.some((f) => f.category === 'preference')).toBe(true)
    expect(facts.some((f) => f.category === 'project' && f.key === 'study')).toBe(true)
    expect(facts.some((f) => f.category === 'event')).toBe(true)
    expect(facts.some((f) => f.category === 'boundary')).toBe(true)
  })

  it('does not misread "sono stanco" as a name', () => {
    const facts = extractFactsByRules('Oggi sono stanco e sono felice di vederti.')
    expect(facts.some((f) => f.key === 'name')).toBe(false)
  })

  it('parses line-based FATTO format defensively and drops malformed lines', () => {
    const raw = `
Ecco i fatti:
FATTO | preferenza | musica | ascolta jazz la sera
RIGA ROTTA SENZA PIPE
FATTO | progetto | tesi | sta scrivendo una tesi in economia
FATTO | categoria_inesistente | x | y
`
    const parsed = parseFacts(raw)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({ category: 'preference', key: 'musica', value: 'ascolta jazz la sera' })
    expect(parsed[1]).toMatchObject({ category: 'project', key: 'tesi' })
  })

  it('deduplicates repeated facts and boosts confidence without creating duplicates', () => {
    const existing: MemoryFact[] = [
      {
        id: '1',
        category: 'identity',
        key: 'name',
        value: 'Marco',
        confidence: 0.7,
        source: 'rule',
        createdAt: 1000,
        lastSeenAt: 1000,
        pinned: false,
        status: 'active',
      },
    ]
    const merged = consolidate(
      [{ category: 'identity', key: 'name', value: 'Marco', source: 'llm' }],
      existing,
      2000,
    )
    const active = merged.filter((f) => f.status === 'active')
    expect(active).toHaveLength(1)
    expect(active[0]?.confidence).toBeCloseTo(0.85, 5)
  })

  it('resolves contradictions while protecting pinned user facts', () => {
    const existing: MemoryFact[] = [
      {
        id: '1',
        category: 'identity',
        key: 'name',
        value: 'Marco',
        confidence: 1,
        source: 'user',
        createdAt: 1000,
        lastSeenAt: 1000,
        pinned: true,
        status: 'active',
      },
    ]
    const merged = consolidate(
      [{ category: 'identity', key: 'name', value: 'Luca', source: 'llm' }],
      existing,
      2000,
    )
    expect(merged.find((f) => f.status === 'active')?.value).toBe('Marco')
  })

  it('decays unpinned facts and archives after 90 days', () => {
    const now = 100 * 86_400_000
    const facts: MemoryFact[] = [
      {
        id: 'a',
        category: 'preference',
        key: 'cibo',
        value: 'pizza',
        confidence: 0.8,
        source: 'llm',
        createdAt: 0,
        lastSeenAt: 0,
        pinned: false,
        status: 'active',
      },
      {
        id: 'b',
        category: 'identity',
        key: 'name',
        value: 'Marco',
        confidence: 1,
        source: 'user',
        createdAt: 0,
        lastSeenAt: 0,
        pinned: true,
        status: 'active',
      },
    ]
    const result = decay(facts, now)
    expect(result.find((f) => f.id === 'a')?.status).toBe('archived')
    expect(result.find((f) => f.id === 'b')?.status).toBe('active')
  })

  it('does not learn facts from a stale chat session', async () => {
    const testDb = new OfflineAICompanionDB(`test-mb-stale-${crypto.randomUUID()}`)
    const bank = new MemoryBank(testDb)
    await bank.learnFromMessages(
      [{ id: 'stale', role: 'user', content: 'Mi chiamo Vecchio Contesto', createdAt: 1 }],
      null,
      undefined,
      () => false,
    )
    expect(await bank.getActive()).toHaveLength(0)
    await testDb.delete()
  })

  it('persists, confirms, exports, imports, and clears facts in IndexedDB', async () => {
    const testDb = new OfflineAICompanionDB(`test-mb-${crypto.randomUUID()}`)
    const bank = new MemoryBank(testDb)
    await bank.learnFromMessages([
      { id: 'm1', role: 'user', content: 'Ciao, mi chiamo Giulia!', createdAt: 1 },
    ])
    let active = await bank.getActive()
    expect(active.some((f) => f.key === 'name' && f.value === 'Giulia')).toBe(true)

    const id = active[0]!.id
    await bank.confirm(id)
    active = await bank.getActive()
    expect(active[0]?.pinned).toBe(true)

    const exported = await bank.exportJson()
    await bank.clearAll()
    expect(await bank.getActive()).toHaveLength(0)

    await bank.importJson(exported)
    expect(await bank.getActive()).toHaveLength(1)
    await testDb.delete()
  })
})
