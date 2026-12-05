import { parseIkiModel } from '@ikijs/format'
import rawRoster from 'virtual:character-roster'
import { DEFAULT_SYSTEM_PROMPT_TEMPLATE } from '../ai/context/prompts'
import type { Language } from '../utils/i18n'
import type { VoiceId } from '../utils/preferences'
import { createDefaultLunaModel } from './defaultCharacter'

export interface BuiltinCharacterManifest {
  id: string
  slug: string
  name: string
  age?: number
  order?: number
  tagline?: Partial<Record<Language, string>>
  voice?: VoiceId
  speed?: number
  pitch?: number
  rigVersion?: string
  systemPrompt?: string
  modelUrl: string
  portraitUrl: string | null
}

export interface BuiltinCharacterEntry {
  id: string
  slug: string
  name: string
  age: number
  order: number
  tagline: Record<Language, string>
  voice: VoiceId
  speed: number
  pitch: number
  rigVersion: string
  systemPrompt: string
  modelUrl: string
  portraitUrl: string | null
}

const NORMALIZED_ROSTER: BuiltinCharacterEntry[] = (rawRoster ?? []).map((item) => ({
  id: item.id || `${item.slug}-default`,
  slug: item.slug,
  name: item.name || item.slug,
  age: typeof item.age === 'number' && item.age > 0 ? item.age : 22,
  order: typeof item.order === 'number' ? item.order : 100,
  tagline: {
    it: item.tagline?.it ?? item.tagline?.en ?? '',
    en: item.tagline?.en ?? item.tagline?.it ?? '',
    ja: item.tagline?.ja ?? item.tagline?.en ?? item.tagline?.it ?? '',
  },
  voice: item.voice === 'lorenzo' ? 'lorenzo' : 'chiara',
  speed: typeof item.speed === 'number' ? item.speed : 1.0,
  pitch: typeof item.pitch === 'number' ? item.pitch : 1.0,
  rigVersion: item.rigVersion ?? 'python-25d-anime-v5',
  systemPrompt: item.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT_TEMPLATE,
  modelUrl: item.modelUrl,
  portraitUrl: item.portraitUrl ?? null,
}))

const cachedModelJsonById = new Map<string, string>()

export function getBuiltinCharacters(): BuiltinCharacterEntry[] {
  return NORMALIZED_ROSTER
}

export function getBuiltinCharacterById(id?: string): BuiltinCharacterEntry | undefined {
  if (!id) return undefined
  return NORMALIZED_ROSTER.find((c) => c.id === id)
}

export function resolveBuiltinPortraitUrl(characterId?: string): string | null {
  const entry = getBuiltinCharacterById(characterId)
  if (entry?.portraitUrl) return entry.portraitUrl
  if (!characterId || characterId === 'luna-default') {
    return '/characters/luna/portrait_rgba.webp'
  }
  return null
}

/**
 * Lazily fetches and validates a built-in character's `.iki` model from its own
 * `public/characters/<slug>/` folder (never bundled into the initial JS chunk).
 */
export async function loadBuiltinCharacterModelJson(
  entry: BuiltinCharacterEntry,
  overrideName?: string,
): Promise<string> {
  const cached = cachedModelJsonById.get(entry.id)
  if (cached && (!overrideName || overrideName === entry.name)) {
    return cached
  }

  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch(entry.modelUrl)
      if (res.ok) {
        const raw = (await res.json()) as Record<string, unknown>
        const parsed = parseIkiModel({
          ...raw,
          name: (overrideName || entry.name).trim() || entry.name,
        })
        const json = JSON.stringify(parsed)
        if (!overrideName || overrideName === entry.name) {
          cachedModelJsonById.set(entry.id, json)
        }
        return json
      }
    } catch {
      // Fall through to bundled Luna fallback when available
    }
  }

  if (entry.slug === 'luna') {
    const lunaModel = await createDefaultLunaModel(overrideName || entry.name)
    const json = JSON.stringify(lunaModel)
    if (!overrideName || overrideName === entry.name) {
      cachedModelJsonById.set(entry.id, json)
    }
    return json
  }

  throw new Error(`Unable to load character model from ${entry.modelUrl}`)
}
