import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'
import { writeOfflineManifest } from './scripts/offlineCache.ts'

const VIRTUAL_ROSTER_ID = 'virtual:character-roster'
const RESOLVED_ROSTER_ID = `\0${VIRTUAL_ROSTER_ID}`

/**
 * Optional tracks of the music pack. Only "Tears in the Rain" ships inside the app
 * bundle (public/music/); the others live in media/music-opus/ and are served from
 * the same host under /music/optional/ so the app can download them on demand
 * without bloating the initial payload.
 */
const OPTIONAL_TRACK_SLUGS = [
  'after-the-storm',
  'glass-bells-in-the-rain',
  'tender-echoes',
  'unspoken',
]

function scanCharacterRoster(rootDir: string): unknown[] {
  const charsDir = path.resolve(rootDir, 'public', 'characters')
  if (!fs.existsSync(charsDir)) return []

  const entries: Array<Record<string, unknown>> = []
  const seenIds = new Set<string>()
  for (const dirent of fs.readdirSync(charsDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const slug = dirent.name
    const folder = path.join(charsDir, slug)
    const manifestPath = path.join(folder, 'character.json')
    if (!fs.existsSync(manifestPath)) {
      console.warn(`[character-roster] Skipped ${slug}/: missing character.json`)
      continue
    }

    let raw: Record<string, unknown>
    try {
      raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>
    } catch {
      console.warn(`[character-roster] Skipped ${slug}/: malformed character.json`)
      continue
    }

    const modelFile =
      typeof raw.modelFile === 'string' && raw.modelFile.trim()
        ? raw.modelFile.trim()
        : `${slug}.iki`
    const portraitFile =
      typeof raw.portraitFile === 'string' && raw.portraitFile.trim()
        ? raw.portraitFile.trim()
        : 'portrait_rgba.webp'

    if (!fs.existsSync(path.join(folder, modelFile))) {
      console.warn(`[character-roster] Skipped ${slug}/: model file ${modelFile} not found`)
      continue
    }

    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${slug}-default`
    if (seenIds.has(id)) {
      console.warn(`[character-roster] Skipped ${slug}/: duplicate character id "${id}"`)
      continue
    }
    seenIds.add(id)

    const hasPortrait = fs.existsSync(path.join(folder, portraitFile))
    entries.push({
      ...raw,
      id,
      slug,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : slug,
      modelUrl: `/characters/${slug}/${modelFile}`,
      portraitUrl: hasPortrait ? `/characters/${slug}/${portraitFile}` : null,
    })
  }

  entries.sort((a, b) => {
    const orderA = typeof a.order === 'number' ? a.order : 100
    const orderB = typeof b.order === 'number' ? b.order : 100
    if (orderA !== orderB) return orderA - orderB
    return String(a.name ?? '').localeCompare(String(b.name ?? ''))
  })

  return entries
}

export function characterRosterPlugin(): Plugin {
  let rootDir = process.cwd()
  return {
    name: 'virtual-character-roster',
    configResolved(config) {
      rootDir = config.root
    },
    resolveId(id) {
      if (id === VIRTUAL_ROSTER_ID) return RESOLVED_ROSTER_ID
      return undefined
    },
    load(id) {
      if (id !== RESOLVED_ROSTER_ID) return undefined
      const roster = scanCharacterRoster(rootDir)
      return `export default ${JSON.stringify(roster)};`
    },
    configureServer(server) {
      const charsDir = path.resolve(rootDir, 'public', 'characters')
      server.watcher.add(charsDir)
      const invalidate = (changedPath: string) => {
        if (!changedPath.includes(`${path.sep}characters${path.sep}`)) return
        const mod = server.moduleGraph.getModuleById(RESOLVED_ROSTER_ID)
        if (mod) {
          server.moduleGraph.invalidateModule(mod)
          server.ws.send({ type: 'full-reload' })
        }
      }
      server.watcher.on('add', invalidate)
      server.watcher.on('change', invalidate)
      server.watcher.on('unlink', invalidate)
    },
  }
}

export function optionalMusicPlugin(): Plugin {
  let rootDir = process.cwd()
  let outDir = 'dist'
  return {
    name: 'optional-music-pack',
    configResolved(config) {
      rootDir = config.root
      outDir = config.build.outDir
    },
    configureServer(server) {
      const sourceDir = path.resolve(rootDir, 'media', 'music-opus')
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        if (!url.startsWith('/music/optional/')) {
          next()
          return
        }
        const name = path.basename(url)
        const slug = name.replace(/\.opus$/, '')
        if (!OPTIONAL_TRACK_SLUGS.includes(slug)) {
          next()
          return
        }
        const file = path.join(sourceDir, name)
        if (!fs.existsSync(file)) {
          res.statusCode = 404
          res.end('Not found')
          return
        }
        res.setHeader('Content-Type', 'audio/ogg')
        res.setHeader('Content-Length', String(fs.statSync(file).size))
        fs.createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      const sourceDir = path.resolve(rootDir, 'media', 'music-opus')
      const targetDir = path.resolve(rootDir, outDir, 'music', 'optional')
      fs.mkdirSync(targetDir, { recursive: true })
      for (const slug of OPTIONAL_TRACK_SLUGS) {
        const source = path.join(sourceDir, `${slug}.opus`)
        if (!fs.existsSync(source)) continue
        fs.copyFileSync(source, path.join(targetDir, `${slug}.opus`))
      }
    },
  }
}

function offlineCachePlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'offline-cache-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      writeOfflineManifest(outDir)
    },
  }
}

export default defineConfig({
  plugins: [preact(), characterRosterPlugin(), optionalMusicPlugin(), offlineCachePlugin()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'dexie',
              test: /node_modules[\\/]dexie[\\/]/,
            },
            {
              name: 'ikijs',
              test: /node_modules[\\/]@ikijs[\\/]/,
            },
            {
              name: 'preact',
              test: /node_modules[\\/]preact[\\/]/,
            },
          ],
        },
      },
    },
  },
})
