import type { OfflineAICompanionDB } from '../../db/database'
import type { LlmBridge } from './llmBridge'
import { FACT_EXTRACTION_PROMPT } from './prompts'
import type { TokenCounter } from './tokenCounter'
import { MEMORY_FACTS_MAX, type FactCategory, type MemoryFact, type Message } from './types'

const SONO_NON_NAME_WORDS = new Set([
  'stanco', 'stanca', 'felice', 'triste', 'contento', 'contenta', 'qui', 'pronto', 'pronta',
  'arrabbiato', 'arrabbiata', 'nervoso', 'nervosa', 'emozionato', 'emozionata', 'un', 'una',
  'il', 'la', 'lo', 'in', 'a', 'di', 'da', 'molto', 'poco', 'davvero', 'proprio', 'ancora',
  'sempre', 'solo', 'sola', 'bene', 'male', 'online', 'offline', 'italiano', 'italiana',
  'studente', 'studentessa', 'lavoratore', 'lavoratrice', 'tornato', 'tornata', 'appena',
  'a', 'casa', 'fuori', 'dentro', 'sicuro', 'sicura', 'certo', 'certa', 'stato', 'stata',
  'andato', 'andata', 'venuto', 'venuta', 'arrivato', 'arrivata', 'vivo', 'viva', 'nuovo', 'nuova',
])

function capitalizeName(name: string): string {
  const s = name.trim()
  if (!s) return s
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const CATEGORY_ALIASES: Record<string, FactCategory> = {
  identity: 'identity',
  identita: 'identity',
  'identità': 'identity',
  preference: 'preference',
  preferenza: 'preference',
  preferenze: 'preference',
  project: 'project',
  progetto: 'project',
  progetti: 'project',
  event: 'event',
  evento: 'event',
  eventi: 'event',
  boundary: 'boundary',
  confine: 'boundary',
  confini: 'boundary',
}

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_àèéìòù]/g, '')
    .slice(0, 48)
}

export function normalizeCategory(raw: string): FactCategory | null {
  const cleaned = raw.trim().toLowerCase()
  return CATEGORY_ALIASES[cleaned] ?? null
}

export function extractFactsByRules(text: string): Partial<MemoryFact>[] {
  const results: Partial<MemoryFact>[] = []
  const cleaned = text.trim()
  if (!cleaned) return results

  // 1. Name: "mi chiamo Marco/marco", "chiamami Marco", "il mio nome è Marco", "sono Marco/orfeo"
  const explicitNameMatch = /(?:mi chiamo|chiamami|il mio nome\s+[eè])\s+([a-zA-ZÀ-ÿ'’-]{2,24})/i.exec(cleaned)
  if (explicitNameMatch?.[1]) {
    const candidate = explicitNameMatch[1].trim()
    if (!SONO_NON_NAME_WORDS.has(candidate.toLowerCase())) {
      results.push({
        category: 'identity',
        key: 'name',
        value: capitalizeName(candidate),
        source: 'rule',
        confidence: 0.9,
      })
    }
  } else {
    const sonoMatch = /\bsono\s+([a-zA-ZÀ-ÿ'’-]{3,24})\b/i.exec(cleaned)
    if (sonoMatch?.[1]) {
      const candidate = sonoMatch[1].trim()
      if (!SONO_NON_NAME_WORDS.has(candidate.toLowerCase())) {
        results.push({
          category: 'identity',
          key: 'name',
          value: capitalizeName(candidate),
          source: 'rule',
          confidence: 0.8,
        })
      }
    }
  }

  // 2. Preferences: "mi piace ...", "adoro ...", "preferisco ..."
  const prefMatch = /(?:mi piace|adoro|mi piacciono|preferisco)\s+([^.,!?\n]{2,60})/i.exec(cleaned)
  if (prefMatch?.[1]) {
    const val = prefMatch[1].trim()
    const key = `pref_${normalizeKey(val.split(/\s+/).slice(0, 3).join('_'))}`
    if (key.length > 5) {
      results.push({
        category: 'preference',
        key,
        value: val,
        source: 'rule',
        confidence: 0.75,
      })
    }
  }

  // 3. Work / Study / Project: "lavoro come ...", "studio ..."
  const projMatch = /(?:lavoro|studio)\s+(?:a|come|in|per)?\s*([^.,!?\n]{2,60})/i.exec(cleaned)
  if (projMatch?.[1]) {
    const val = projMatch[1].trim()
    const isStudy = /\bstudio\b/i.test(projMatch[0])
    results.push({
      category: 'project',
      key: isStudy ? 'study' : 'work',
      value: val,
      source: 'rule',
      confidence: 0.8,
    })
  }

  // 4. Event: "ho un esame / consegna / scadenza / viaggio ..."
  const eventMatch = /(?:esame|consegna|scadenza|appuntamento|viaggio)\s+(?:di\s+|il\s+|a\s+)?([^.,!?\n]{2,50})/i.exec(cleaned)
  if (eventMatch?.[1]) {
    const val = eventMatch[0].trim()
    results.push({
      category: 'event',
      key: `event_${normalizeKey(eventMatch[1].split(/\s+/).slice(0, 2).join('_'))}`,
      value: val,
      source: 'rule',
      confidence: 0.75,
    })
  }

  // 5. Boundary: "non voglio parlare di ...", "odio quando ...", "non mi piace ..."
  const boundaryMatch = /(?:non voglio parlare di|non parliamo di|evita di parlare di|non mi piace)\s+([^.,!?\n]{2,60})/i.exec(cleaned)
  if (boundaryMatch?.[1]) {
    const val = boundaryMatch[1].trim()
    results.push({
      category: 'boundary',
      key: `boundary_${normalizeKey(val.split(/\s+/).slice(0, 2).join('_'))}`,
      value: val,
      source: 'rule',
      confidence: 0.85,
    })
  }

  return results
}

export function parseFacts(text: string): Partial<MemoryFact>[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.toUpperCase().startsWith('FATTO'))
    .map((line) => {
      const parts = line.split('|').map((s) => s.trim())
      if (parts.length < 4) return null
      const rawCat = parts[1] ?? ''
      const rawKey = parts[2] ?? ''
      const value = parts.slice(3).join(' ').trim()
      const category = normalizeCategory(rawCat)
      const key = normalizeKey(rawKey)
      if (!category || !key || !value) return null
      return {
        category,
        key,
        value,
        source: 'llm' as const,
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
}

export function consolidate(
  incoming: Partial<MemoryFact>[],
  existing: MemoryFact[],
  now = Date.now(),
  maxFacts = MEMORY_FACTS_MAX,
): MemoryFact[] {
  const byKey = new Map<string, MemoryFact>()
  const archivedOrSuperseded: MemoryFact[] = []

  for (const fact of existing) {
    if (fact.status === 'active') {
      byKey.set(normalizeKey(fact.key), fact)
    } else {
      archivedOrSuperseded.push(fact)
    }
  }

  for (const raw of incoming) {
    if (!raw.key || !raw.value || !raw.category) continue
    const k = normalizeKey(raw.key)
    if (!k) continue
    const cleanVal = raw.value.trim()
    if (!cleanVal) continue

    const prev = byKey.get(k)
    if (!prev) {
      byKey.set(k, {
        id: raw.id ?? crypto.randomUUID(),
        category: raw.category,
        key: k,
        value: cleanVal,
        confidence: raw.confidence ?? (raw.source === 'rule' ? 0.8 : raw.source === 'user' ? 1 : 0.6),
        source: raw.source ?? 'llm',
        createdAt: raw.createdAt ?? now,
        lastSeenAt: now,
        expiresAt: raw.expiresAt,
        pinned: raw.pinned ?? raw.source === 'user',
        status: 'active',
      })
    } else {
      // Never silently overwrite a user-pinned fact with an automatic extraction
      if (prev.pinned && raw.source !== 'user' && prev.value.toLowerCase() !== cleanVal.toLowerCase()) {
        continue
      }
      const sameValue = prev.value.toLowerCase() === cleanVal.toLowerCase()
      if (!sameValue && raw.source !== 'user') {
        // Contradiction resolution: mark previous as superseded and replace with newer observation
        archivedOrSuperseded.push({
          ...prev,
          status: 'superseded',
          lastSeenAt: prev.lastSeenAt,
        })
        byKey.set(k, {
          ...prev,
          id: crypto.randomUUID(),
          value: cleanVal,
          confidence: raw.confidence ?? 0.65,
          source: raw.source ?? prev.source,
          createdAt: now,
          lastSeenAt: now,
          status: 'active',
        })
      } else {
        byKey.set(k, {
          ...prev,
          category: raw.category,
          value: cleanVal,
          confidence: Math.min(1, prev.confidence + 0.15),
          source: raw.source === 'user' ? 'user' : prev.source,
          pinned: raw.pinned ?? prev.pinned,
          lastSeenAt: now,
          status: 'active',
        })
      }
    }
  }

  const active = [...byKey.values()]
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.lastSeenAt - a.lastSeenAt)
    .slice(0, maxFacts)

  return [...active, ...archivedOrSuperseded]
}

export function decay(facts: MemoryFact[], now = Date.now()): MemoryFact[] {
  return facts.map((f) => {
    if (f.pinned || f.status !== 'active') return f
    const ageDays = Math.max(0, (now - f.lastSeenAt) / 86_400_000)
    if (ageDays > 90) {
      return { ...f, status: 'archived' as const }
    }
    return {
      ...f,
      confidence: Math.max(0.2, Number((f.confidence - 0.01 * ageDays).toFixed(4))),
    }
  })
}

export function formatMemoryBank(
  facts: MemoryFact[],
  tokenCounter: TokenCounter,
  maxTokens = 250,
): string {
  const active = facts
    .filter((f) => f.status === 'active')
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.confidence - a.confidence || b.lastSeenAt - a.lastSeenAt)

  if (active.length === 0) return ''

  const lines: string[] = []
  for (const f of active) {
    const label = f.key === 'name' ? "Nome dell'utente" : f.key
    const line = `- ${label}: ${f.value}`
    const candidate = [...lines, line].join('\n')
    if (tokenCounter.count(candidate) > maxTokens) break
    lines.push(line)
  }
  return lines.join('\n')
}

export class MemoryBank {
  private readonly db: OfflineAICompanionDB
  private readonly maxFacts: number

  constructor(db: OfflineAICompanionDB, maxFacts = MEMORY_FACTS_MAX) {
    this.db = db
    this.maxFacts = maxFacts
  }

  async list(): Promise<MemoryFact[]> {
    return this.db.memory_facts.toArray()
  }

  async getActive(): Promise<MemoryFact[]> {
    const all = await this.db.memory_facts.where('status').equals('active').toArray()
    return all.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.lastSeenAt - a.lastSeenAt)
  }

  async learnFromMessages(
    messages: Message[],
    llmBridge?: LlmBridge | null,
    customExtractionPrompt?: string,
    isCurrent?: () => boolean,
  ): Promise<MemoryFact[]> {
    const userMessages = messages.filter((m) => m.role === 'user')
    const ruleFacts: Partial<MemoryFact>[] = []
    for (const msg of userMessages) {
      ruleFacts.push(...extractFactsByRules(msg.content))
    }

    let llmFacts: Partial<MemoryFact>[] = []
    if (llmBridge && messages.length > 0) {
      try {
        const transcript = messages
          .filter((m) => m.role !== 'system')
          .map((m) => `${m.role === 'user' ? 'Utente' : 'Companion'}: ${m.content}`)
          .join('\n')
        const template = customExtractionPrompt?.trim() || FACT_EXTRACTION_PROMPT
        const prompt = template.replace('{testo}', transcript)
        const raw = await llmBridge.extractFacts(messages, prompt)
        llmFacts = parseFacts(raw)
      } catch {
        // Graceful degradation: keep deterministic rule facts if LLM extraction fails or is aborted
      }
    }

    const incoming = [...ruleFacts, ...llmFacts]
    if (incoming.length === 0) {
      return this.getActive()
    }

    const existing = await this.list()
    if (isCurrent && !isCurrent()) return this.getActive()
    const merged = consolidate(incoming, existing, Date.now(), this.maxFacts)
    let persisted = false
    await this.db.transaction('rw', this.db.memory_facts, async () => {
      if (isCurrent && !isCurrent()) return
      await this.db.memory_facts.clear()
      if (merged.length > 0) {
        await this.db.memory_facts.bulkPut(merged)
      }
      persisted = true
    })
    return persisted ? merged.filter((f) => f.status === 'active') : this.getActive()
  }

  async addManual(input: { category: FactCategory; key: string; value: string; pinned?: boolean }): Promise<MemoryFact> {
    const now = Date.now()
    const fact: MemoryFact = {
      id: crypto.randomUUID(),
      category: input.category,
      key: normalizeKey(input.key) || 'fatto',
      value: input.value.trim(),
      confidence: 1,
      source: 'user',
      createdAt: now,
      lastSeenAt: now,
      pinned: input.pinned ?? true,
      status: 'active',
    }
    const existing = await this.list()
    const merged = consolidate([fact], existing, now, this.maxFacts)
    await this.db.transaction('rw', this.db.memory_facts, async () => {
      await this.db.memory_facts.clear()
      await this.db.memory_facts.bulkPut(merged)
    })
    return fact
  }

  async confirm(id: string): Promise<void> {
    const fact = await this.db.memory_facts.get(id)
    if (!fact) return
    await this.db.memory_facts.put({
      ...fact,
      source: 'user',
      pinned: true,
      confidence: 1,
      lastSeenAt: Date.now(),
      status: 'active',
    })
  }

  async update(id: string, patch: Partial<Pick<MemoryFact, 'category' | 'key' | 'value' | 'pinned'>>): Promise<void> {
    const fact = await this.db.memory_facts.get(id)
    if (!fact) return
    await this.db.memory_facts.put({
      ...fact,
      ...patch,
      key: patch.key ? normalizeKey(patch.key) || fact.key : fact.key,
      value: patch.value !== undefined ? patch.value.trim() : fact.value,
      lastSeenAt: Date.now(),
    })
  }

  async forget(id: string): Promise<void> {
    await this.db.memory_facts.delete(id)
  }

  async runDecay(now = Date.now()): Promise<void> {
    const all = await this.list()
    const decayed = decay(all, now)
    await this.db.memory_facts.bulkPut(decayed)
  }

  async clearAll(): Promise<void> {
    await this.db.memory_facts.clear()
  }

  async exportJson(): Promise<string> {
    const facts = await this.list()
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        facts,
      },
      null,
      2,
    )
  }

  async importJson(json: string): Promise<number> {
    const parsed = JSON.parse(json) as { facts?: MemoryFact[] }
    const facts = Array.isArray(parsed?.facts) ? parsed.facts : []
    if (facts.length === 0) return 0
    await this.db.memory_facts.bulkPut(facts)
    return facts.length
  }
}
