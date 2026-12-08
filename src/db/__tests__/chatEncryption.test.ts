import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { OfflineAICompanionDB, type DbMessage, type DbSummary } from '../database'
import {
  clearChatEncryptionKeyAndCache,
  migrateChatTextAtRest,
} from '../chatEncryption'
import { exportAllData, importAllData } from '../exportImport'

interface RawEncryptedRecord {
  id: string
  content?: string
  rawContent?: string
  transcript?: string
  _encryptedText?: {
    version: number
    iv: Uint8Array
    ciphertext: ArrayBuffer
    revision: string
  }
}

function openRawDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function rawGet<T>(dbName: string, storeName: string, key: string): Promise<T> {
  const db = await openRawDatabase(dbName)
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(key)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result as T)
    })
  } finally {
    db.close()
  }
}

async function rawPut(dbName: string, storeName: string, value: unknown): Promise<void> {
  const db = await openRawDatabase(dbName)
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite')
      transaction.objectStore(storeName).put(value)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

function makeMessage(overrides: Partial<DbMessage> = {}): DbMessage {
  return {
    id: 'message-1',
    conversationId: 'conversation-1',
    role: 'user',
    content: 'Messaggio segreto',
    rawContent: 'Risposta segreta',
    transcript: 'Trascrizione segreta',
    archived: false,
    createdAt: 1000,
    ...overrides,
  }
}

function makeSummary(overrides: Partial<DbSummary> = {}): DbSummary {
  return {
    id: 'summary-1',
    conversationId: 'conversation-1',
    content: 'Riassunto segreto',
    sourceMessageIds: ['message-1'],
    generation: 1,
    tokenCount: 12,
    createdAt: 1001,
    ...overrides,
  }
}

function expectEncrypted(record: RawEncryptedRecord, secrets: string[]): void {
  expect(record.content).toBeUndefined()
  expect(record.rawContent).toBeUndefined()
  expect(record.transcript).toBeUndefined()
  expect(record._encryptedText?.version).toBe(1)
  expect(record._encryptedText?.iv).toBeInstanceOf(Uint8Array)
  expect(record._encryptedText?.ciphertext).toBeInstanceOf(ArrayBuffer)
  const ciphertextText = new TextDecoder().decode(new Uint8Array(record._encryptedText!.ciphertext!))
  for (const secret of secrets) expect(ciphertextText).not.toContain(secret)
}

describe('Chat text encryption at rest', () => {
  it('encrypts message text and summary content while returning plaintext through Dexie', async () => {
    const testDb = new OfflineAICompanionDB(`test-chat-enc-${crypto.randomUUID()}`)
    const message = makeMessage()
    const summary = makeSummary()

    await testDb.messages.put(message)
    await testDb.summaries.put(summary)

    const rawMessage = await rawGet<RawEncryptedRecord>(testDb.name, 'messages', message.id)
    const rawSummary = await rawGet<RawEncryptedRecord>(testDb.name, 'summaries', summary.id)
    expectEncrypted(rawMessage, [message.content, message.rawContent!, message.transcript!])
    expectEncrypted(rawSummary, [summary.content])

    expect(await testDb.messages.get(message.id)).toEqual(message)
    expect(await testDb.summaries.get(summary.id)).toEqual(summary)

    const keyDb = await openRawDatabase('offline-ai-companion-chat-crypto')
    try {
      const masterKey = await new Promise<CryptoKey | undefined>((resolve, reject) => {
        const request = keyDb.transaction('keys', 'readonly').objectStore('keys').get('master-key')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result?.key as CryptoKey | undefined)
      })
      expect(masterKey?.extractable).toBe(false)
    } finally {
      keyDb.close()
    }

    await testDb.delete()
  })

  it('keeps updated and modified message text encrypted without losing other fields', async () => {
    const testDb = new OfflineAICompanionDB(`test-chat-update-${crypto.randomUUID()}`)
    const message = makeMessage({ audioBlobId: 'audio-1', audioDuration: 2.5 })
    await testDb.messages.put(message)
    const originalRevision = (await rawGet<RawEncryptedRecord>(testDb.name, 'messages', message.id))
      ._encryptedText?.revision

    await testDb.messages.update(message.id, {
      content: 'Contenuto aggiornato',
      transcript: 'Trascrizione aggiornata',
    })
    const updatedRevision = (await rawGet<RawEncryptedRecord>(testDb.name, 'messages', message.id))
      ._encryptedText?.revision
    await testDb.messages.where('id').equals(message.id).modify({ archived: true })

    const updated = await testDb.messages.get(message.id)
    expect(updated).toMatchObject({
      content: 'Contenuto aggiornato',
      rawContent: message.rawContent,
      transcript: 'Trascrizione aggiornata',
      archived: true,
      audioBlobId: 'audio-1',
      audioDuration: 2.5,
    })

    const raw = await rawGet<RawEncryptedRecord>(testDb.name, 'messages', message.id)
    expectEncrypted(raw, ['Contenuto aggiornato', message.rawContent!, 'Trascrizione aggiornata'])
    expect(raw._encryptedText?.revision).not.toBe(originalRevision)
    expect(raw._encryptedText?.revision).toBe(updatedRevision)

    await testDb.delete()
  })

  it('keeps exports readable, encrypts imports, and leaves Memory Bank facts in plaintext', async () => {
    const sourceDb = new OfflineAICompanionDB(`test-chat-export-${crypto.randomUUID()}`)
    const targetDb = new OfflineAICompanionDB(`test-chat-import-${crypto.randomUUID()}`)
    const message = makeMessage()
    const summary = makeSummary()
    await sourceDb.messages.put(message)
    await sourceDb.summaries.put(summary)
    await sourceDb.memory_facts.put({
      id: 'fact-1',
      category: 'identity',
      key: 'name',
      value: 'Giulia',
      confidence: 1,
      source: 'user',
      createdAt: 1000,
      lastSeenAt: 1000,
      pinned: true,
      status: 'active',
    })

    const json = await exportAllData(sourceDb)
    expect(json).toContain(message.content)
    expect(json).toContain(summary.content)
    expect(json).not.toContain('_encryptedText')

    await importAllData(targetDb, json, 'replace')
    expect(await targetDb.messages.get(message.id)).toEqual(message)
    expect(await targetDb.summaries.get(summary.id)).toEqual(summary)
    expectEncrypted(
      await rawGet<RawEncryptedRecord>(targetDb.name, 'messages', message.id),
      [message.content],
    )
    expectEncrypted(
      await rawGet<RawEncryptedRecord>(targetDb.name, 'summaries', summary.id),
      [summary.content],
    )
    expect(await rawGet(targetDb.name, 'memory_facts', 'fact-1')).toMatchObject({ value: 'Giulia' })

    await sourceDb.delete()
    await targetDb.delete()
  })

  it('migrates mixed legacy and already-encrypted records exactly once', async () => {
    const testDb = new OfflineAICompanionDB(`test-chat-migrate-${crypto.randomUUID()}`)
    await testDb.open()
    const legacyMessage = makeMessage({ id: 'legacy-message' })
    const legacySummary = makeSummary({ id: 'legacy-summary' })
    const encryptedMessage = makeMessage({ id: 'encrypted-message', content: 'Già cifrato' })
    await testDb.messages.put(encryptedMessage)
    await rawPut(testDb.name, 'messages', legacyMessage)
    await rawPut(testDb.name, 'summaries', legacySummary)

    await migrateChatTextAtRest(testDb)

    expectEncrypted(
      await rawGet<RawEncryptedRecord>(testDb.name, 'messages', legacyMessage.id),
      [legacyMessage.content],
    )
    expectEncrypted(
      await rawGet<RawEncryptedRecord>(testDb.name, 'summaries', legacySummary.id),
      [legacySummary.content],
    )
    expect(await testDb.messages.get(legacyMessage.id)).toEqual(legacyMessage)
    expect(await testDb.summaries.get(legacySummary.id)).toEqual(legacySummary)
    expect(await testDb.messages.get(encryptedMessage.id)).toEqual(encryptedMessage)

    await migrateChatTextAtRest(testDb)
    expect(await testDb.messages.get(legacyMessage.id)).toEqual(legacyMessage)

    await testDb.delete()
  })

  it('decrypts every record during cursor .each() iteration and clears key on wipe', async () => {
    const testDb = new OfflineAICompanionDB(`test-chat-cursor-${crypto.randomUUID()}`)
    const m1 = makeMessage({ id: 'm1', content: 'Primo messaggio', createdAt: 100 })
    const m2 = makeMessage({ id: 'm2', content: 'Secondo messaggio', createdAt: 200 })
    const m3 = makeMessage({ id: 'm3', content: 'Terzo messaggio', createdAt: 300 })
    await testDb.messages.bulkPut([m1, m2, m3])

    const seen: string[] = []
    await testDb.messages.orderBy('createdAt').each((msg) => {
      seen.push(msg.content)
    })
    expect(seen).toEqual(['Primo messaggio', 'Secondo messaggio', 'Terzo messaggio'])

    await clearChatEncryptionKeyAndCache()
    const keyDb = await openRawDatabase('offline-ai-companion-chat-crypto')
    try {
      const masterKey = await new Promise<unknown>((resolve, reject) => {
        const request = keyDb.transaction('keys', 'readonly').objectStore('keys').get('master-key')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result)
      })
      expect(masterKey).toBeUndefined()
    } finally {
      keyDb.close()
    }

    await testDb.delete()
  })
})
