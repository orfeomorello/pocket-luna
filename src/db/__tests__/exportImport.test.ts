import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { OfflineAICompanionDB } from '../../db/database'
import { clearApiKey, loadApiKey, saveApiKey, savePreferences } from '../../utils/preferences'
import { loadAppPin, setAppPin } from '../../utils/appPin'
import { clearAllData, exportAllData, importAllData, startNewConversation } from '../exportImport'

function createMemoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  }
}

describe('IndexedDB Export / Import & Clear All', () => {
  it('exports schemaVersion=1 JSON, restores state on import, preserves facts on new chat, and wipes on clearAllData', async () => {
    const testDb = new OfflineAICompanionDB(`test-exp-${crypto.randomUUID()}`)
    const conv = await startNewConversation(testDb, 'luna-default', 'Test Chat')
    await testDb.messages.put({
      id: 'm1',
      conversationId: conv.id,
      role: 'user',
      content: 'Ciao Luna!',
      archived: false,
      createdAt: 1000,
    })
    await testDb.memory_facts.put({
      id: 'f1',
      category: 'identity',
      key: 'name',
      value: 'Marco',
      confidence: 1,
      source: 'user',
      createdAt: 1000,
      lastSeenAt: 1000,
      pinned: true,
      status: 'active',
    })

    // Starting a new conversation preserves memory_facts (§8.10)
    await startNewConversation(testDb, 'luna-default', 'Second Chat')
    expect(await testDb.memory_facts.count()).toBe(1)

    vi.stubGlobal('localStorage', createMemoryStorage())
    await saveApiKey('sk-must-never-export')
    await setAppPin('123456', 5)
    savePreferences({ ...JSON.parse('{}'), language: 'en' } as never)
    await testDb.characters.put({
      id: 'char-custom',
      name: 'Custom',
      age: 22,
      engine: 'iki',
      systemPrompt: 'test',
      voice: 'chiara',
      speed: 1,
      pitch: 1,
      modelJson: '{}',
      isBuiltin: false,
      createdAt: 1000,
      updatedAt: 1000,
    })
    const json = await exportAllData(testDb)
    expect(json).not.toContain('sk-must-never-export')
    const parsed = JSON.parse(json) as { schemaVersion: number; messages: unknown[]; memory_facts: unknown[] }
    expect(parsed.schemaVersion).toBe(1)
    expect(parsed.messages).toHaveLength(1)
    expect(parsed.memory_facts).toHaveLength(1)

    await clearAllData(testDb)
    expect(await testDb.conversations.count()).toBe(0)
    expect(await testDb.messages.count()).toBe(0)
    expect(await testDb.memory_facts.count()).toBe(0)
    expect(await testDb.characters.count()).toBe(0)
    expect(await loadApiKey()).toBe('')
    expect(loadAppPin()).toBeNull()

    const imported = await importAllData(testDb, json, 'replace')
    expect(imported.importedMessages).toBe(1)
    expect(imported.importedFacts).toBe(1)
    expect(await testDb.messages.count()).toBe(1)
    expect(await testDb.memory_facts.count()).toBe(1)

    await testDb.delete()
  })
})
