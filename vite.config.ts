import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'

const VIRTUAL_ROSTER_ID = 'virtual:character-roster'
const RESOLVED_ROSTER_ID = `\0${VIRTUAL_ROSTER_ID}`

function scanCharacterRoster(rootDir: string): unknown[] {
  const charsDir = path.resolve(rootDir, 'public', 'characters')
  if (!fs.existsSync(charsDir)) return []

  const entries: Array<Record<string, unknown>> = []
  for (const dirent of fs.readdirSync(charsDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue
    const slug = dirent.name
    const folder = path.join(charsDir, slug)
    const manifestPath = path.join(folder, 'character.json')
    if (!fs.existsSync(manifestPath)) continue

    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>
      const modelFile =
        typeof raw.modelFile === 'string' && raw.modelFile.trim()
          ? raw.modelFile.trim()
          : `${slug}.iki`
      const portraitFile =
        typeof raw.portraitFile === 'string' && raw.portraitFile.trim()
          ? raw.portraitFile.trim()
          : 'portrait_rgba.webp'

      if (!fs.existsSync(path.join(folder, modelFile))) continue

      const hasPortrait = fs.existsSync(path.join(folder, portraitFile))
      entries.push({
        ...raw,
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${slug}-default`,
        slug,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : slug,
        modelUrl: `/characters/${slug}/${modelFile}`,
        portraitUrl: hasPortrait ? `/characters/${slug}/${portraitFile}` : null,
      })
    } catch {
      // Ignore malformed character manifests
    }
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

export default defineConfig({
  plugins: [preact(), characterRosterPlugin()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'onnxruntime-web'],
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@huggingface/transformers')) {
            return 'transformers'
          }
          return undefined
        },
      },
    },
  },
})
