import { parseIkiModel, type IkiModel } from '@ikijs/format'

const DEFAULT_LUNA_IKI_URL = '/characters/luna/luna.iki'
let cachedLunaRaw: Record<string, unknown> | null = null

async function loadRawLunaModel(): Promise<Record<string, unknown>> {
  if (cachedLunaRaw) return cachedLunaRaw

  // In browser runtime, fetch the standalone compact .iki asset (cached offline by sw.js)
  // so the ~200+ KB model payload stays completely out of the initial JS bundle.
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch(DEFAULT_LUNA_IKI_URL)
      if (res.ok) {
        const json = (await res.json()) as Record<string, unknown>
        cachedLunaRaw = json
        return json
      }
    } catch {
      // Fall back to lazy-loaded module chunk below
    }
  }

  // Lazy dynamic import keeps lunaModel.json in its own on-demand chunk (never in index.js)
  const mod = await import('./lunaModel.json')
  const raw = (mod.default ?? mod) as unknown as Record<string, unknown>
  cachedLunaRaw = raw
  return raw
}

/**
 * Loads the built-in 2.5D Japanese anime companion model (Luna) validated
 * against @ikijs/format v1, including:
 * - Neck-pinned matrix + 4×6 anatomical 2D grid warp deformers (2.5D head turn parallax)
 * - Stencil-clipped live-gaze anime irises, extracted eyebrows & 3 mouth shapes
 * - Dual spring physics (hair sway + side braid sway)
 * - Embedded WebP-alpha textures (~5x lighter than PNG)
 * - All 16 canonical expressions + 12 smooth one-shot animated motion clips
 */
export async function createDefaultLunaModel(name = 'Luna'): Promise<IkiModel> {
  const base = await loadRawLunaModel()
  const raw = {
    ...base,
    name: name.trim() || 'Luna',
  }
  return parseIkiModel(raw)
}
