import type {
  DbCharacter,
  DbConversation,
  DbMemoryFact,
  DbMessage,
  DbSetting,
  DbSummary,
  OfflineAICompanionDB,
} from './database'
import {
  clearApiKey,
  clearPreferencesStorage,
  loadPreferences,
  savePreferences,
  type UserPreferences,
} from '../utils/preferences'
import { clearAppPinStorage } from '../utils/appPin'
import { clearChatEncryptionKeyAndCache } from './chatEncryption'

export const SCHEMA_VERSION = 1

export interface FullBackupPayload {
  schemaVersion: number
  exportedAt: string
  app: 'offline-ai-companion'
  preferences?: UserPreferences
  conversations: DbConversation[]
  messages: DbMessage[]
  summaries: DbSummary[]
  memory_facts: DbMemoryFact[]
  characters: DbCharacter[]
  settings: DbSetting[]
}

export async function exportAllData(db: OfflineAICompanionDB): Promise<string> {
  const [conversations, messages, summaries, memory_facts, characters, settings] = await Promise.all([
    db.conversations.toArray(),
    db.messages.toArray(),
    db.summaries.toArray(),
    db.memory_facts.toArray(),
    db.characters.toArray(),
    db.settings.toArray(),
  ])

  // API keys live in a separate encrypted store and are never part of preferences or backups.
  const rawPrefs = { ...loadPreferences() } as UserPreferences & { apiKey?: unknown }
  delete rawPrefs.apiKey

  const payload: FullBackupPayload = {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'offline-ai-companion',
    preferences: rawPrefs,
    conversations,
    messages,
    summaries,
    memory_facts,
    characters,
    settings,
  }
  return JSON.stringify(payload, null, 2)
}

export async function exportConversationData(
  db: OfflineAICompanionDB,
  conversationId: string,
): Promise<string> {
  const [conversation, messages, summaries, memory_facts] = await Promise.all([
    db.conversations.get(conversationId),
    db.messages.where('conversationId').equals(conversationId).sortBy('createdAt'),
    db.summaries.where('conversationId').equals(conversationId).sortBy('createdAt'),
    db.memory_facts.where('status').equals('active').toArray(),
  ])

  return JSON.stringify(
    {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      conversation,
      messages,
      summaries,
      memory_facts,
    },
    null,
    2,
  )
}

export async function importAllData(
  db: OfflineAICompanionDB,
  jsonString: string,
  mode: 'replace' | 'merge' = 'replace',
): Promise<{ importedMessages: number; importedFacts: number }> {
  const parsed = JSON.parse(jsonString) as Partial<FullBackupPayload>
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.schemaVersion !== 'number' ||
    parsed.schemaVersion > SCHEMA_VERSION
  ) {
    throw new Error('Invalid or unsupported backup schemaVersion')
  }

  const conversations = Array.isArray(parsed.conversations) ? parsed.conversations : []
  const messages = Array.isArray(parsed.messages) ? parsed.messages : []
  const summaries = Array.isArray(parsed.summaries) ? parsed.summaries : []
  const memoryFacts = Array.isArray(parsed.memory_facts) ? parsed.memory_facts : []
  const characters = Array.isArray(parsed.characters) ? parsed.characters : []
  const settings = Array.isArray(parsed.settings) ? parsed.settings : []

  await db.transaction(
    'rw',
    [db.conversations, db.messages, db.summaries, db.memory_facts, db.characters, db.settings],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          db.conversations.clear(),
          db.messages.clear(),
          db.summaries.clear(),
          db.memory_facts.clear(),
          db.characters.clear(),
          db.settings.clear(),
        ])
      }
      if (conversations.length > 0) await db.conversations.bulkPut(conversations)
      if (messages.length > 0) await db.messages.bulkPut(messages)
      if (summaries.length > 0) await db.summaries.bulkPut(summaries)
      if (memoryFacts.length > 0) await db.memory_facts.bulkPut(memoryFacts)
      if (characters.length > 0) await db.characters.bulkPut(characters)
      if (settings.length > 0) await db.settings.bulkPut(settings)
    },
  )

  if (mode === 'replace' && parsed.preferences) {
    savePreferences(parsed.preferences)
  }

  return {
    importedMessages: messages.length,
    importedFacts: memoryFacts.length,
  }
}

export async function startNewConversation(
  db: OfflineAICompanionDB,
  characterId: string,
  title = 'Nuova conversazione',
): Promise<DbConversation> {
  const now = Date.now()
  const conv: DbConversation = {
    id: crypto.randomUUID(),
    title,
    characterId,
    createdAt: now,
    updatedAt: now,
  }
  // Memory facts are intentionally preserved across new conversations (§8.10)
  await db.conversations.put(conv)
  return conv
}

export async function deleteConversation(
  db: OfflineAICompanionDB,
  conversationId: string,
): Promise<void> {
  const msgs = await db.messages.where('conversationId').equals(conversationId).toArray()
  const audioIds = msgs.map((m) => m.audioBlobId).filter((id): id is string => Boolean(id))

  await db.transaction('rw', [db.conversations, db.messages, db.summaries, db.audioBlobs], async () => {
    await db.messages.where('conversationId').equals(conversationId).delete()
    await db.summaries.where('conversationId').equals(conversationId).delete()
    if (audioIds.length > 0) {
      await db.audioBlobs.bulkDelete(audioIds)
    }
    await db.conversations.delete(conversationId)
  })
}

export async function clearAllConversations(db: OfflineAICompanionDB): Promise<void> {
  await db.transaction(
    'rw',
    [db.conversations, db.messages, db.audioBlobs, db.summaries],
    async () => {
      await Promise.all([
        db.conversations.clear(),
        db.messages.clear(),
        db.audioBlobs.clear(),
        db.summaries.clear(),
      ])
    },
  )
}

export async function clearAllData(db: OfflineAICompanionDB): Promise<void> {
  await db.transaction(
    'rw',
    [db.conversations, db.messages, db.audioBlobs, db.summaries, db.memory_facts, db.characters, db.settings],
    async () => {
      await Promise.all([
        db.conversations.clear(),
        db.messages.clear(),
        db.audioBlobs.clear(),
        db.summaries.clear(),
        db.memory_facts.clear(),
        db.characters.clear(),
        db.settings.clear(),
      ])
    },
  )
  await Promise.all([clearApiKey(), clearChatEncryptionKeyAndCache()])
  clearAppPinStorage()
  clearPreferencesStorage()
}
