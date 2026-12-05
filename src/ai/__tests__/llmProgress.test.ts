import { describe, expect, it } from 'vitest'
import { ProgressAggregator } from '../llm'

describe('ProgressAggregator', () => {
  it('normalizes file paths by basename so prefetch and transformers.js never double-count', () => {
    const agg = new ProgressAggregator()
    const fileBytes = 308 * 1024 * 1024

    // Prefetch emits bare filename
    agg.update('model_q4.onnx_data', 'progress', fileBytes, fileBytes)
    expect(agg.getTotals().total).toBe(fileBytes)

    // transformers.js later emits 'onnx/model_q4.onnx_data' for the same file
    agg.update('onnx/model_q4.onnx_data', 'progress', fileBytes, fileBytes)
    expect(agg.getTotals().total).toBe(fileBytes)
    expect(agg.getTotals().loaded).toBe(fileBytes)
  })

  it('resets accumulated bytes cleanly when a fallback retry occurs', () => {
    const agg = new ProgressAggregator()
    agg.update('onnx/model_q4.onnx_data', 'progress', 500_000_000, 800_000_000)
    expect(agg.getTotals().total).toBe(800_000_000)

    agg.reset()
    expect(agg.getTotals()).toEqual({ loaded: 0, total: 0, percent: 0 })

    agg.update('onnx/model_int8.onnx', 'progress', 100_000_000, 488_000_000)
    expect(agg.getTotals().total).toBe(488_000_000)
  })
})
