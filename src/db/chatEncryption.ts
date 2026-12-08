import Dexie, {
  type DBCore,
  type DBCoreCursor,
  type DBCoreTable,
  type Middleware,
  type Table,
} from 'dexie'
import type { OfflineAICompanionDB } from './database'

type ChatTableName = 'messages' | 'summaries'
type ChatTextField = 'content' | 'rawContent' | 'transcript'
type ChatTextPayload = Partial<Record<ChatTextField, string>>

const CHAT_KEY_DB_NAME = 'offline-ai-companion-chat-crypto'
const CHAT_KEY_RECORD_ID = 'master-key'
const CHAT_ENCRYPTION_AAD = 'offline-ai-companion:chat-text:v1'
const CHAT_ENCRYPTION_MIGRATION_KEY = 'chat-text-encryption:migrated:v1'
const MAX_PLAINTEXT_CACHE_ENTRIES = 512
const MIGRATION_BATCH_SIZE = 20

const CHAT_TEXT_FIELDS: Record<ChatTableName, readonly ChatTextField[]> = {
  messages: ['content', 'rawContent', 'transcript'],
  summaries: ['content'],
}

const DECRYPTED_REVISION = Symbol('chatEncryptionRevision')
const LEGACY_PLAINTEXT = Symbol('chatEncryptionLegacyPlaintext')

type MarkedChatRecord = Record<string, unknown> & {
  [DECRYPTED_REVISION]?: string
  [LEGACY_PLAINTEXT]?: true
}

interface EncryptedTextEnvelope {
  version: 1
  iv: Uint8Array
  ciphertext: ArrayBuffer
  revision: string
}

interface StoredChatRecord extends Record<string, unknown> {
  _encryptedText?: EncryptedTextEnvelope
}

interface CachedChatText {
  payload: ChatTextPayload
  envelope: EncryptedTextEnvelope
}

interface ChatKeyRecord {
  id: typeof CHAT_KEY_RECORD_ID
  key: CryptoKey
}

class ChatEncryptionKeyDB extends Dexie {
  keys!: Table<ChatKeyRecord, string>

  constructor() {
    super(CHAT_KEY_DB_NAME)
    this.version(1).stores({ keys: 'id' })
  }
}

const chatEncryptionKeyDb = new ChatEncryptionKeyDB()
let chatEncryptionKeyPromise: Promise<CryptoKey> | null = null
const plaintextCache = new Map<string, CachedChatText>()
const revisionsByTable: Record<ChatTableName, Map<string, string>> = {
  messages: new Map(),
  summaries: new Map(),
}
const migrationPromises = new WeakMap<OfflineAICompanionDB, Promise<void>>()

function isChatTable(name: string): name is ChatTableName {
  return name === 'messages' || name === 'summaries'
}

export function isChatEncryptionSupported(): boolean {
  return typeof crypto !== 'undefined' && Boolean(crypto.subtle)
}

function requireWebCrypto(): Crypto {
  if (!isChatEncryptionSupported()) {
    throw new Error('La cifratura locale richiede HTTPS o localhost.')
  }
  return crypto
}

export function clearChatEncryptionCache(): void {
  plaintextCache.clear()
  revisionsByTable.messages.clear()
  revisionsByTable.summaries.clear()
}

export async function clearChatEncryptionKeyAndCache(): Promise<void> {
  clearChatEncryptionCache()
  chatEncryptionKeyPromise = null
  await chatEncryptionKeyDb.keys.delete(CHAT_KEY_RECORD_ID)
}

function getChatEncryptionKey(): Promise<CryptoKey> {
  if (!chatEncryptionKeyPromise) {
    chatEncryptionKeyPromise = (async () => {
      const webCrypto = requireWebCrypto()
      const existing = await chatEncryptionKeyDb.keys.get(CHAT_KEY_RECORD_ID)
      if (existing) return existing.key

      const key = await webCrypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      )
      await chatEncryptionKeyDb.keys.put({ id: CHAT_KEY_RECORD_ID, key })
      return key
    })().catch((error: unknown) => {
      chatEncryptionKeyPromise = null
      throw error
    })
  }
  return chatEncryptionKeyPromise
}

function cacheKey(table: ChatTableName, revision: string): string {
  return `${table}:${revision}`
}

function rememberRevision(table: ChatTableName, id: string, revision: string): void {
  const previous = revisionsByTable[table].get(id)
  if (previous) plaintextCache.delete(cacheKey(table, previous))
  revisionsByTable[table].set(id, revision)
}

function cachePayload(
  table: ChatTableName,
  id: string,
  revision: string,
  payload: ChatTextPayload,
  envelope: EncryptedTextEnvelope,
): void {
  rememberRevision(table, id, revision)
  plaintextCache.set(cacheKey(table, revision), { payload, envelope })
  while (plaintextCache.size > MAX_PLAINTEXT_CACHE_ENTRIES) {
    const oldest = plaintextCache.keys().next().value
    if (!oldest) break
    plaintextCache.delete(oldest)
  }
}

function forgetRecord(table: ChatTableName, id: string): void {
  const revision = revisionsByTable[table].get(id)
  if (revision) plaintextCache.delete(cacheKey(table, revision))
  revisionsByTable[table].delete(id)
}

function forgetTable(table: ChatTableName): void {
  for (const revision of revisionsByTable[table].values()) {
    plaintextCache.delete(cacheKey(table, revision))
  }
  revisionsByTable[table].clear()
}

function extractTextPayload(table: ChatTableName, value: unknown): ChatTextPayload {
  const record = value as Record<string, unknown>
  const payload: ChatTextPayload = {}
  for (const field of CHAT_TEXT_FIELDS[table]) {
    const fieldValue = record[field]
    if (typeof fieldValue === 'string') payload[field] = fieldValue
  }
  return payload
}

function textPayloadsEqual(
  table: ChatTableName,
  left: ChatTextPayload,
  right: ChatTextPayload,
): boolean {
  return CHAT_TEXT_FIELDS[table].every((field) => left[field] === right[field])
}

async function encryptChatRecord(table: ChatTableName, value: unknown): Promise<StoredChatRecord> {
  const record = value as StoredChatRecord
  if (record._encryptedText) return record
  if (!isChatEncryptionSupported()) return record

  const id = String(record.id)
  const payload = extractTextPayload(table, record)
  const previousRevision = revisionsByTable[table].get(id)
  const cached = previousRevision ? plaintextCache.get(cacheKey(table, previousRevision)) : undefined
  if (cached && textPayloadsEqual(table, cached.payload, payload)) {
    const stored: StoredChatRecord = { ...record }
    for (const field of CHAT_TEXT_FIELDS[table]) delete stored[field]
    stored._encryptedText = cached.envelope
    return stored
  }

  const webCrypto = requireWebCrypto()
  const key = await getChatEncryptionKey()
  const iv = webCrypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await webCrypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(CHAT_ENCRYPTION_AAD),
      tagLength: 128,
    },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  )
  const revision = webCrypto.randomUUID()
  const stored: StoredChatRecord = { ...record }
  for (const field of CHAT_TEXT_FIELDS[table]) delete stored[field]
  stored._encryptedText = { version: 1, iv, ciphertext, revision }
  cachePayload(table, String(stored.id), revision, payload, stored._encryptedText)
  return stored
}

function parseTextPayload(table: ChatTableName, plaintext: ArrayBuffer): ChatTextPayload {
  const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as Record<string, unknown>
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Payload testuale cifrato non valido.')
  }
  const payload: ChatTextPayload = {}
  for (const field of CHAT_TEXT_FIELDS[table]) {
    const fieldValue = parsed[field]
    if (typeof fieldValue === 'string') payload[field] = fieldValue
  }
  return payload
}

async function decryptChatRecord(table: ChatTableName, value: unknown): Promise<unknown> {
  const record = value as StoredChatRecord
  const envelope = record._encryptedText
  if (!envelope) {
    Object.defineProperty(record, LEGACY_PLAINTEXT, { value: true, enumerable: false })
    return record
  }
  if (envelope.version !== 1) {
    throw new Error('Versione di cifratura del messaggio non supportata.')
  }

  let cached = plaintextCache.get(cacheKey(table, envelope.revision))
  if (!cached) {
    const webCrypto = requireWebCrypto()
    const key = await getChatEncryptionKey()
    const plaintext = await webCrypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: new Uint8Array(envelope.iv),
        additionalData: new TextEncoder().encode(CHAT_ENCRYPTION_AAD),
        tagLength: 128,
      },
      key,
      envelope.ciphertext,
    )
    cached = {
      payload: parseTextPayload(table, plaintext),
      envelope,
    }
    cachePayload(table, String(record.id), envelope.revision, cached.payload, envelope)
  }

  const decrypted: Record<string, unknown> = { ...record, ...cached.payload }
  delete decrypted._encryptedText
  Object.defineProperty(decrypted, DECRYPTED_REVISION, {
    value: envelope.revision,
    enumerable: false,
  })
  return decrypted
}

function wrapChatTable(table: ChatTableName, downTable: DBCoreTable): DBCoreTable {
  return {
    ...downTable,
    async mutate(req) {
      if (req.type === 'add' || req.type === 'put') {
        const values = await Dexie.waitFor(
          Promise.all(req.values.map((value) => encryptChatRecord(table, value))),
        )
        return downTable.mutate({ ...req, values })
      }
      if (req.type === 'delete') {
        for (const key of req.keys) forgetRecord(table, String(key))
      } else if (req.type === 'deleteRange') {
        forgetTable(table)
      }
      return downTable.mutate(req)
    },
    async get(req) {
      const value = await downTable.get(req)
      return value ? Dexie.waitFor(decryptChatRecord(table, value)) : value
    },
    async getMany(req) {
      const values = await downTable.getMany(req)
      return Dexie.waitFor(
        Promise.all(values.map((value) => (value ? decryptChatRecord(table, value) : value))),
      )
    },
    async query(req) {
      const result = await downTable.query(req)
      if (req.values === false) return result
      result.result = await Dexie.waitFor(
        Promise.all(result.result.map((value) => decryptChatRecord(table, value))),
      )
      return result
    },
    async openCursor(req) {
      const cursor = await downTable.openCursor(req)
      if (!cursor || req.values === false) return cursor

      let currentValue =
        cursor.value !== undefined
          ? await Dexie.waitFor(decryptChatRecord(table, cursor.value))
          : undefined

      const wrappedCursor: DBCoreCursor = {
        get trans() {
          return cursor.trans
        },
        get key() {
          return cursor.key
        },
        get primaryKey() {
          return cursor.primaryKey
        },
        get value() {
          return currentValue
        },
        get done() {
          return cursor.done
        },
        continue(key?: unknown) {
          cursor.continue(key)
        },
        continuePrimaryKey(key: unknown, primaryKey: unknown) {
          cursor.continuePrimaryKey(key, primaryKey)
        },
        advance(count: number) {
          cursor.advance(count)
        },
        stop(value?: unknown) {
          cursor.stop(value)
        },
        fail(error: Error) {
          cursor.fail(error)
        },
        start(onNext: () => void) {
          return cursor.start(() => {
            if (cursor.done || cursor.value === undefined) {
              currentValue = undefined
              onNext()
              return
            }
            void Dexie.waitFor(decryptChatRecord(table, cursor.value))
              .then((decrypted) => {
                currentValue = decrypted
                onNext()
              })
              .catch((err: unknown) => {
                cursor.fail(err instanceof Error ? err : new Error(String(err)))
              })
          })
        },
        async next() {
          await cursor.next()
          currentValue =
            cursor.value !== undefined
              ? await Dexie.waitFor(decryptChatRecord(table, cursor.value))
              : undefined
          return wrappedCursor
        },
      }
      return wrappedCursor
    },
  }
}

export function createChatEncryptionMiddleware(): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    level: 1,
    name: 'ChatTextEncryption',
    create(down) {
      return {
        table(name) {
          const table = down.table(name)
          return isChatTable(name) ? wrapChatTable(name, table) : table
        },
      }
    },
  }
}

export function isLegacyChatTextRecord(value: unknown): boolean {
  return Boolean(value && (value as MarkedChatRecord)[LEGACY_PLAINTEXT])
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export function migrateChatTextAtRest(db: OfflineAICompanionDB): Promise<void> {
  const existing = migrationPromises.get(db)
  if (existing) return existing

  const migration = (async () => {
    if (!isChatEncryptionSupported()) {
      throw new Error('La cifratura locale richiede HTTPS o localhost.')
    }
    const marker = await db.settings.get(CHAT_ENCRYPTION_MIGRATION_KEY)
    if (marker?.value === true) return

    for (const table of ['messages', 'summaries'] as const) {
      let lastId: string | null = null
      while (true) {
        const query =
          lastId === null
            ? db.table(table).orderBy('id')
            : db.table(table).where('id').above(lastId)
        const batch = await query.limit(MIGRATION_BATCH_SIZE).toArray()
        if (batch.length === 0) break
        const legacy = batch.filter(isLegacyChatTextRecord)
        if (legacy.length > 0) await db.table(table).bulkPut(legacy)
        const lastRecord = batch[batch.length - 1] as { id?: unknown } | undefined
        if (!lastRecord || lastRecord.id === undefined || lastRecord.id === null) break
        lastId = String(lastRecord.id)
        await yieldToBrowser()
      }
    }

    await db.settings.put({ key: CHAT_ENCRYPTION_MIGRATION_KEY, value: true })
  })()

  migrationPromises.set(db, migration)
  void migration.catch(() => migrationPromises.delete(db))
  return migration
}
