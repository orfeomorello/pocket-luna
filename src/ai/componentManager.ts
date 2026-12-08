import { loadPreferences, updatePreferences } from '../utils/preferences'
import { listCachedModelFiles, removeCachedModelFiles } from './modelCache'

export type ComponentId = 'iki-runtime' | 'iki-character' | 'gemma4-e2b'

export type ComponentStatus =
  | 'not-downloaded'
  | 'downloading'
  | 'downloaded'
  | 'update-available'
  | 'error'

export interface ComponentDescriptor {
  id: ComponentId
  labelIt: string
  labelEn: string
  purposeIt: string
  purposeEn: string
  approxBytes: number
  approxSizeLabel: string
  version: string
  status: ComponentStatus
  progress: number
  errorMessage?: string
}

export const BASE_COMPONENTS: Omit<ComponentDescriptor, 'status' | 'progress'>[] = [
  {
    id: 'iki-runtime',
    labelIt: 'Runtime Iki',
    labelEn: 'Iki Runtime',
    purposeIt: 'Motore WebGL2 del personaggio',
    purposeEn: 'WebGL2 character engine',
    approxBytes: 1_400_000,
    approxSizeLabel: '~1.4 MB',
    version: '0.13.1',
  },
  {
    id: 'iki-character',
    labelIt: 'Personaggio .iki (Luna)',
    labelEn: 'Character .iki (Luna)',
    purposeIt: 'Aspetto, espressioni e fisica',
    purposeEn: 'Appearance, expressions & physics',
    approxBytes: 45_000,
    approxSizeLabel: '~45 KB',
    version: '1.0.0',
  },
  {
    id: 'gemma4-e2b',
    labelIt: 'Gemma 4 E2B 4-bit (Testo, Immagini, Audio)',
    labelEn: 'Gemma 4 E2B 4-bit (Text, Vision, Audio)',
    purposeIt: 'Cervello multimodale locale INT4 (qualità Gallery, fino a 10 foto + ascolto audio)',
    purposeEn: 'Local multimodal INT4 brain (Gallery quality, up to 10 photos + audio)',
    approxBytes: 3_380_000_000,
    approxSizeLabel: '~3.38 GB',
    version: 'gemma-4-e2b-q4f16',
  },
]

export async function inspectComponentsStatus(
  activeOverrides?: Partial<Record<ComponentId, { status: ComponentStatus; progress: number; errorMessage?: string }>>,
): Promise<ComponentDescriptor[]> {
  const prefs = loadPreferences()
  const cachedFiles = await listCachedModelFiles()
  const marker = prefs.modelCacheMarkers['gemma4-e2b']
  const currentVersion = `${prefs.llmModelId}:${prefs.llmDtype}`

  const hasFile = (needle: string) =>
    cachedFiles.some((f) => f.key.toLowerCase().includes(needle.toLowerCase()))

  const hasGemma4 =
    marker?.version === currentVersion &&
    ['decoder_model_merged_', 'embed_tokens_', 'vision_encoder_', 'audio_encoder_', 'tokenizer'].every(hasFile)

  return BASE_COMPONENTS.map((base) => {
    const override = activeOverrides?.[base.id]
    if (override) {
      return {
        ...base,
        status: override.status,
        progress: override.progress,
        errorMessage: override.errorMessage,
      }
    }

    if (base.id === 'iki-runtime' || base.id === 'iki-character') {
      return { ...base, status: 'downloaded', progress: 100 }
    }

    if (base.id === 'gemma4-e2b') {
      if (hasGemma4) {
        return { ...base, status: 'downloaded', progress: 100 }
      }
      if (marker && marker.version !== currentVersion) {
        return { ...base, status: 'update-available', progress: 0 }
      }
      return { ...base, status: 'not-downloaded', progress: 0 }
    }

    return { ...base, status: 'not-downloaded', progress: 0 }
  })
}

export async function removeComponentFromCache(id: ComponentId): Promise<void> {
  if (id === 'gemma4-e2b') {
    await removeCachedModelFiles((url) => {
      const low = url.toLowerCase()
      return (
        low.includes('gemma-4') ||
        low.includes('decoder_model_merged') ||
        low.includes('embed_tokens') ||
        low.includes('vision_encoder') ||
        low.includes('audio_encoder') ||
        low.includes('tokenizer')
      )
    })
    const prefs = loadPreferences()
    const nextMarkers = { ...prefs.modelCacheMarkers }
    delete nextMarkers['gemma4-e2b']
    updatePreferences({ modelCacheMarkers: nextMarkers })
  }
}

export function markLlmModelCached(modelId: string, dtype: string): void {
  const prefs = loadPreferences()
  updatePreferences({
    modelCacheMarkers: {
      ...prefs.modelCacheMarkers,
      'gemma4-e2b': {
        modelId,
        version: `${modelId}:${dtype}`,
        updatedAt: Date.now(),
        files: [],
      },
    },
  })
}

/**
 * Automatically purges cached model files (OPFS & Cache API) that do not belong
 * to the active model, freeing gigabytes of stale weights (e.g. LFM3-Omni, Qwen, Gemma 3)
 * without touching IndexedDB chats, characters, or settings.
 */
export async function purgeObsoleteModelCache(
  activeModelId: string,
  activeDtype?: string,
): Promise<void> {
  const needle = activeModelId.trim().toLowerCase()
  if (!needle) return

  const dtype = activeDtype?.trim().toLowerCase()
  await removeCachedModelFiles((url) => {
    const low = url.toLowerCase()
    if (!low.includes(needle)) return true
    if (!dtype) return false
    // Also prune stale quantization weights from the same repo (e.g. q4 vs q4f16)
    const isWeightFile = /\/onnx\/[^/]+\.onnx(?:_data(?:_\d+)?)?$/i.test(low)
    if (!isWeightFile) return false
    if (dtype === 'q4f16') {
      return /_(q4|q2f16|fp16|int8|uint8)\.onnx/i.test(low)
    }
    if (dtype === 'q4') {
      return /_(q4f16|q2f16|fp16|int8|uint8)\.onnx/i.test(low)
    }
    if (dtype === 'q2f16') {
      return /_(q4f16|q4|int8|uint8)\.onnx/i.test(low)
    }
    return false
  })

  const prefs = loadPreferences()
  const legacyKeys = Object.keys(prefs.modelCacheMarkers).filter(
    (k) => k.startsWith('omni-') || prefs.modelCacheMarkers[k]?.modelId.toLowerCase() !== needle,
  )
  if (legacyKeys.length > 0) {
    const nextMarkers = { ...prefs.modelCacheMarkers }
    for (const k of legacyKeys) {
      delete nextMarkers[k]
    }
    updatePreferences({ modelCacheMarkers: nextMarkers })
  }
}
