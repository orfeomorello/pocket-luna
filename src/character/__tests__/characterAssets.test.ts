import { parseIkiModel } from '@ikijs/format'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const charactersDir = path.resolve(process.cwd(), 'public', 'characters')

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
}

function readString(raw: Record<string, unknown>, key: string, fallback: string): string {
  const value = raw[key]
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

describe('built-in character assets', () => {
  const folders = fs
    .readdirSync(charactersDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())

  it('discovers at least one built-in character folder', () => {
    expect(folders.length).toBeGreaterThan(0)
  })

  for (const entry of folders) {
    it(`${entry.name}: manifest references real assets and the .iki parses`, () => {
      const folder = path.join(charactersDir, entry.name)
      const manifest = readJson(path.join(folder, 'character.json'))
      const modelFile = readString(manifest, 'modelFile', `${entry.name}.iki`)
      const portraitFile = readString(manifest, 'portraitFile', 'portrait_rgba.webp')

      expect(fs.existsSync(path.join(folder, modelFile))).toBe(true)
      expect(fs.existsSync(path.join(folder, portraitFile))).toBe(true)

      const id = readString(manifest, 'id', `${entry.name}-default`)
      expect(id).toMatch(/^[a-z0-9][a-z0-9_-]*$/)

      const rawModel = readJson(path.join(folder, modelFile))
      expect(() =>
        parseIkiModel({ ...rawModel, name: readString(manifest, 'name', entry.name) }),
      ).not.toThrow()
    })
  }
})
