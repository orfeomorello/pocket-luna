import { describe, expect, it } from 'vitest'
import { createMobileSafeWebGpuSessionOptions } from '../webgpuCompat'

describe('createMobileSafeWebGpuSessionOptions', () => {
  it('returns null when WebGPU / GPUDevice is unavailable', async () => {
    const res = await createMobileSafeWebGpuSessionOptions()
    expect(res).toBeNull()
  })
})
