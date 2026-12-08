import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listCachedModelFiles } from '../modelCache'
import { inspectComponentsStatus } from '../componentManager'
import { DEFAULT_PREFERENCES, loadPreferences } from '../../utils/preferences'

vi.mock('../modelCache', () => ({
  listCachedModelFiles: vi.fn(),
  removeCachedModelFiles: vi.fn(),
}))

vi.mock('../../utils/preferences', () => ({
  loadPreferences: vi.fn(),
  updatePreferences: vi.fn(),
  DEFAULT_PREFERENCES: {
    llmModelId: 'onnx-community/gemma-4-E2B-it-ONNX',
    llmDtype: 'q4f16',
    modelCacheMarkers: {},
  },
}))

const completeFiles = [
  'decoder_model_merged_q4f16.onnx',
  'embed_tokens_q4f16.onnx',
  'vision_encoder_q4.onnx',
  'audio_encoder_q4.onnx',
  'tokenizer.json',
].map((file) => ({
  key: `https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main/${file}`,
  size: 1,
  source: 'opfs' as const,
}))

function currentMarker() {
  return {
    modelId: 'onnx-community/gemma-4-E2B-it-ONNX',
    version: 'onnx-community/gemma-4-E2B-it-ONNX:q4f16',
    updatedAt: 1,
    files: [],
  }
}

beforeEach(() => {
  vi.mocked(loadPreferences).mockReturnValue({
    ...DEFAULT_PREFERENCES,
    modelCacheMarkers: { 'gemma4-e2b': currentMarker() },
  })
  vi.mocked(listCachedModelFiles).mockResolvedValue(completeFiles)
})

describe('inspectComponentsStatus offline model cache', () => {
  it('reports the local model as downloaded only after a completed load and all runtime groups', async () => {
    const status = await inspectComponentsStatus()
    expect(status.find((component) => component.id === 'gemma4-e2b')?.status).toBe('downloaded')
  })

  it('does not trust weight files from an interrupted download without a completion marker', async () => {
    vi.mocked(loadPreferences).mockReturnValue({
      ...DEFAULT_PREFERENCES,
      modelCacheMarkers: {},
    })

    const status = await inspectComponentsStatus()
    expect(status.find((component) => component.id === 'gemma4-e2b')?.status).toBe('not-downloaded')
  })

  it('does not trust a completion marker when required runtime groups are missing', async () => {
    vi.mocked(listCachedModelFiles).mockResolvedValue(
      completeFiles.filter((file) => !file.key.includes('audio_encoder')),
    )

    const status = await inspectComponentsStatus()
    expect(status.find((component) => component.id === 'gemma4-e2b')?.status).toBe('not-downloaded')
  })

  it('reports a cached model for another configuration as an update', async () => {
    vi.mocked(loadPreferences).mockReturnValue({
      ...DEFAULT_PREFERENCES,
      modelCacheMarkers: {
        'gemma4-e2b': { ...currentMarker(), version: 'onnx-community/gemma-4-E2B-it-ONNX:q4' },
      },
    })

    const status = await inspectComponentsStatus()
    expect(status.find((component) => component.id === 'gemma4-e2b')?.status).toBe('update-available')
  })
})
