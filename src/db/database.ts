import Dexie, { type Table } from 'dexie'
import type { FactCategory } from '../ai/context/types'
import { createChatEncryptionMiddleware } from './chatEncryption'

export interface DbConversation {
  id: string
  title: string
  characterId: string
  createdAt: number
  updatedAt: number
}

export interface DbMessage {
  id: string
  conversationId: string
  role: 'system' | 'user' | 'assistant'
  content: string
  rawContent?: string
  emotion?: string
  audioBlobId?: string
  audioDuration?: number
  waveform?: number[]
  transcript?: string
  isVoiceMessage?: boolean
  imageDataUrl?: string
  imageName?: string
  imageDataUrls?: string[]
  imageNames?: string[]
  archived: boolean
  isOnboarding?: boolean
  createdAt: number
}

export interface DbAudioBlob {
  id: string
  mimeType: string
  sampleRate: number
  blob: Blob
  createdAt: number
}

export interface DbSummary {
  id: string
  conversationId: string
  content: string
  sourceMessageIds: string[]
  generation: number
  tokenCount: number
  createdAt: number
}

export interface DbMemoryFact {
  id: string
  category: FactCategory
  key: string
  value: string
  confidence: number
  source: 'rule' | 'llm' | 'user'
  createdAt: number
  lastSeenAt: number
  expiresAt?: number
  pinned: boolean
  status: 'active' | 'superseded' | 'archived'
}

export interface DbCharacter {
  id: string
  name: string
  age: number
  engine: 'iki' | 'livliv'
  systemPrompt: string
  voice: 'chiara' | 'lorenzo'
  speed: number
  pitch: number
  modelJson: string
  isBuiltin: boolean
  createdAt: number
  updatedAt: number
}

export interface DbSetting {
  key: string
  value: unknown
}

export class OfflineAICompanionDB extends Dexie {
  conversations!: Table<DbConversation, string>
  messages!: Table<DbMessage, string>
  audioBlobs!: Table<DbAudioBlob, string>
  summaries!: Table<DbSummary, string>
  memory_facts!: Table<DbMemoryFact, string>
  characters!: Table<DbCharacter, string>
  settings!: Table<DbSetting, string>

  constructor(name = 'offline-ai-companion-db') {
    super(name)
    this.use(createChatEncryptionMiddleware())
    this.version(1).stores({
      conversations: 'id, characterId, updatedAt, createdAt',
      messages: 'id, conversationId, archived, createdAt, [conversationId+createdAt], [conversationId+archived]',
      audioBlobs: 'id, createdAt',
      summaries: 'id, conversationId, generation, createdAt, [conversationId+createdAt]',
      memory_facts: 'id, category, key, status, pinned, lastSeenAt',
      characters: 'id, engine, isBuiltin, updatedAt',
      settings: 'key',
    })
  }
}

export const db = new OfflineAICompanionDB()
