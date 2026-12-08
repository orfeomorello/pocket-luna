import fs from 'node:fs'
import path from 'node:path'

export const PRECACHE_PLACEHOLDER = '__APP_PRECACHE_MANIFEST__'

function listFiles(rootDir: string, currentDir = rootDir): string[] {
  return fs.readdirSync(currentDir, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) return listFiles(rootDir, absolutePath)
    if (!entry.isFile()) return []
    const relativePath = path.relative(rootDir, absolutePath).split(path.sep).join('/')
    if (relativePath === 'sw.js' || relativePath.endsWith('.map')) return []
    if (relativePath.startsWith('music/optional/')) return []
    return [`/${relativePath}`]
  })
}

export function writeOfflineManifest(distDir: string): void {
  const swPath = path.join(distDir, 'sw.js')
  const template = fs.readFileSync(swPath, 'utf8')
  if (!template.includes(PRECACHE_PLACEHOLDER)) {
    throw new Error(`Missing ${PRECACHE_PLACEHOLDER} in ${swPath}`)
  }
  const assets = listFiles(distDir).sort()
  fs.writeFileSync(swPath, template.replace(PRECACHE_PLACEHOLDER, JSON.stringify(assets, null, 2)))
}
