import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PRECACHE_PLACEHOLDER, writeOfflineManifest } from '../../../scripts/offlineCache'

const tempDirs: string[] = []

function createDist(files: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-offline-cache-'))
  tempDirs.push(dir)
  for (const file of files) {
    const target = path.join(dir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '')
  }
  fs.writeFileSync(path.join(dir, 'sw.js'), `const APP_SHELL = ${PRECACHE_PLACEHOLDER}`)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('offline cache manifest', () => {
  it('includes every local runtime asset except optional downloads and the service worker', () => {
    const distDir = createDist([
      'index.html',
      'assets/index.js',
      'assets/SettingsDrawer.js',
      'assets/character.worker.js',
      'assets/runtime.wasm',
      'characters/luna/luna.iki',
      'music/tears-in-the-rain.opus',
      'music/optional/extra.opus',
      'assets/index.js.map',
    ])

    writeOfflineManifest(distDir)

    const generated = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8')
    const manifest = JSON.parse(generated.slice(generated.indexOf('['), generated.lastIndexOf(']') + 1))
    expect(manifest).toEqual([
      '/assets/SettingsDrawer.js',
      '/assets/character.worker.js',
      '/assets/index.js',
      '/assets/runtime.wasm',
      '/characters/luna/luna.iki',
      '/index.html',
      '/music/tears-in-the-rain.opus',
    ])
  })

  it('fails the build if the service worker template is missing its placeholder', () => {
    const distDir = createDist(['index.html'])
    fs.writeFileSync(path.join(distDir, 'sw.js'), 'const APP_SHELL = []')

    expect(() => writeOfflineManifest(distDir)).toThrow(PRECACHE_PLACEHOLDER)
  })
})
