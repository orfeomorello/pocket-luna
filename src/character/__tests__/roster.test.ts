import { describe, expect, it } from 'vitest'
import {
  getBuiltinCharacterById,
  getBuiltinCharacters,
  resolveBuiltinPortraitUrl,
} from '../roster'

describe('Automatic per-folder character roster', () => {
  it('auto-discovers Luna from public/characters/luna/character.json', () => {
    const roster = getBuiltinCharacters()
    expect(roster.length).toBeGreaterThanOrEqual(1)

    const luna = getBuiltinCharacterById('luna-default')
    expect(luna).toBeDefined()
    expect(luna!.slug).toBe('luna')
    expect(luna!.name).toBe('Luna')
    expect(luna!.voice).toBe('chiara')
    expect(luna!.modelUrl).toBe('/characters/luna/luna.iki')
    expect(luna!.portraitUrl).toBe('/characters/luna/portrait_rgba.webp')
    expect(luna!.rigVersion).toBe('python-25d-anime-v5')
    expect(luna!.tagline.it.length).toBeGreaterThan(0)
  })

  it('resolves portrait URLs dynamically from discovered character folders', () => {
    expect(resolveBuiltinPortraitUrl('luna-default')).toBe('/characters/luna/portrait_rgba.webp')
    expect(resolveBuiltinPortraitUrl('non-existent-custom-id')).toBeNull()
  })
})
