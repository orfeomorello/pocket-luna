import { describe, expect, it } from 'vitest'
import {
  DEFAULT_KV_LAYOUT,
  bytesPerKvToken,
  estimateKvCacheBytes,
  evaluateGpuMemoryPressure,
  getAdaptiveMaxNewTokens,
  isGpuMemoryFailure,
  kvLayoutFromModelConfig,
  type GpuMemoryPressureInput,
} from '../gpuMemoryGuard'

const MIB = 1024 * 1024
const BASE: GpuMemoryPressureInput = {
  device: 'webgpu',
  budgetBytes: 640 * MIB,
  kvTokens: 0,
  layout: DEFAULT_KV_LAYOUT,
  userCompactThreshold: 0.75,
}

describe('gpuMemoryGuard', () => {
  it('estimates KV-cache bytes from the real model layout', () => {
    expect(bytesPerKvToken(DEFAULT_KV_LAYOUT)).toBe(26 * 2 * 4 * 256 * 2)
    expect(estimateKvCacheBytes(0)).toBe(0)
    expect(estimateKvCacheBytes(-10)).toBe(0)
    expect(estimateKvCacheBytes(1024, DEFAULT_KV_LAYOUT)).toBe(1024 * 26 * 2 * 4 * 256 * 2)
  })

  it('reads the actual layout from a transformers.js config, including int8 KV caches', () => {
    const layout = kvLayoutFromModelConfig({
      num_hidden_layers: 32,
      num_key_value_heads: 2,
      head_dim: 128,
      torch_dtype: 'float16',
    })
    expect(layout).toEqual({ layers: 32, keyValueHeads: 2, headDim: 128, bytesPerElement: 2 })

    const int8 = kvLayoutFromModelConfig(
      { num_hidden_layers: 12, quantization_config: { kv_bits: 8 } },
      DEFAULT_KV_LAYOUT,
    )
    expect(int8.bytesPerElement).toBe(1)
    expect(int8.layers).toBe(12)
    expect(kvLayoutFromModelConfig(null)).toEqual(DEFAULT_KV_LAYOUT)
  })

  it('stays safe while the preserved cache is small', () => {
    const pressure = evaluateGpuMemoryPressure({ ...BASE, kvTokens: 512 })
    expect(pressure.level).toBe('safe')
    expect(pressure.dropKvCache).toBe(false)
    expect(pressure.recommendedCompactThreshold).toBe(0.75)
    expect(pressure.tokenLimit).toBeGreaterThan(512)
  })

  it('warns and lowers the compaction threshold at ~45% of the budget', () => {
    const tokens = Math.floor((BASE.budgetBytes * 0.5) / bytesPerKvToken())
    const pressure = evaluateGpuMemoryPressure({ ...BASE, kvTokens: tokens })
    expect(pressure.level).toBe('warning')
    expect(pressure.recommendedCompactThreshold).toBeLessThanOrEqual(0.6)
    expect(pressure.recommendedCompactThreshold).toBeLessThan(0.75)
    expect(pressure.dropKvCache).toBe(false)
  })

  it('becomes critical before OOM, drops the cache and compacts early', () => {
    const pressure = evaluateGpuMemoryPressure({ ...BASE, kvTokens: BASE.budgetBytes })
    expect(pressure.level).toBe('critical')
    expect(pressure.kvTokens).toBeGreaterThanOrEqual(pressure.tokenLimit)
    expect(pressure.dropKvCache).toBe(true)
    expect(pressure.recommendedCompactThreshold).toBeLessThanOrEqual(0.45)
  })

  it('never raises the user threshold and ignores API mode', () => {
    const api = evaluateGpuMemoryPressure({
      ...BASE,
      device: 'api',
      kvTokens: BASE.budgetBytes * 2,
      userCompactThreshold: 0.9,
    })
    expect(api.level).toBe('safe')
    expect(api.recommendedCompactThreshold).toBe(0.9)
    expect(
      evaluateGpuMemoryPressure({ ...BASE, userCompactThreshold: 0.3 }).recommendedCompactThreshold,
    ).toBe(0.3)
  })

  it('shortens replies only when memory is under pressure', () => {
    expect(getAdaptiveMaxNewTokens(512, 'safe')).toBe(512)
    expect(getAdaptiveMaxNewTokens(512, 'warning')).toBe(384)
    expect(getAdaptiveMaxNewTokens(512, 'critical')).toBe(256)
    expect(getAdaptiveMaxNewTokens(128, 'critical')).toBe(128)
    expect(getAdaptiveMaxNewTokens(0, 'safe')).toBe(512)
  })

  it('recognises the mapAsync / OrtRun device-loss signatures that used to be missed', () => {
    expect(
      isGpuMemoryFailure(
        new Error(
          "failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE: buffer_manager.cc Download map_async_result.status == Success was false. wgpu::MapAsyncStatus value: 4, message: Failed to execute 'mapAsync' on 'GPUBuffer': A valid external Instance reference no longer exists.",
        ),
      ),
    ).toBe(true)
    expect(isGpuMemoryFailure('GPU device lost')).toBe(true)
    expect(isGpuMemoryFailure('Out of memory allocating 512MB buffer')).toBe(true)
    expect(isGpuMemoryFailure('HTTP 404 model file missing')).toBe(false)
    expect(isGpuMemoryFailure('')).toBe(false)
  })
})
