import { describe, expect, it } from 'vitest'
import { preprocessPcmForAsr } from '../waveform'

describe('preprocessPcmForAsr', () => {
  it('removes DC offset and safely normalizes quiet speech without exceeding 8x gain', () => {
    const sr = 16000
    const samples = new Float32Array(sr) // 1s sine wave at 440 Hz with +0.25 DC offset and 0.05 amplitude
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.25 + 0.05 * Math.sin((2 * Math.PI * 440 * i) / sr)
    }

    const out = preprocessPcmForAsr(samples, sr)
    let sum = 0
    let peak = 0
    for (let i = 0; i < out.length; i++) {
      const v = out[i]!
      sum += v
      if (Math.abs(v) > peak) peak = Math.abs(v)
    }
    const mean = sum / out.length

    expect(Math.abs(mean)).toBeLessThan(0.01)
    // 0.05 amplitude * 8x max gain = 0.40 (capped so quiet recordings don't blow up noise)
    expect(peak).toBeGreaterThan(0.35)
    expect(peak).toBeLessThanOrEqual(0.45)
  })

  it('trims long leading and trailing silence while preserving generous padding', () => {
    const sr = 16000
    // 1.0s silence + 0.6s speech + 1.0s silence = 2.6s total
    const total = Math.round(sr * 2.6)
    const samples = new Float32Array(total)
    const speechStart = sr
    const speechEnd = Math.round(sr * 1.6)
    for (let i = speechStart; i < speechEnd; i++) {
      samples[i] = 0.3 * Math.sin((2 * Math.PI * 300 * i) / sr)
    }

    const out = preprocessPcmForAsr(samples, sr)
    // Expected duration: ~0.6s speech + 2 * 0.18s padding = ~0.96s (well below 2.6s)
    expect(out.length).toBeLessThan(Math.round(sr * 1.3))
    expect(out.length).toBeGreaterThan(Math.round(sr * 0.85))

    let peak = 0
    for (let i = 0; i < out.length; i++) {
      if (Math.abs(out[i]!) > peak) peak = Math.abs(out[i]!)
    }
    expect(peak).toBeCloseTo(0.85, 1)
  })

  it('does not amplify pure digital silence or near-silent mic hiss', () => {
    const sr = 16000
    const samples = new Float32Array(sr)
    for (let i = 0; i < samples.length; i++) {
      samples[i] = (i % 2 === 0 ? 1 : -1) * 0.0005
    }

    const out = preprocessPcmForAsr(samples, sr)
    let peak = 0
    for (let i = 0; i < out.length; i++) {
      if (Math.abs(out[i]!) > peak) peak = Math.abs(out[i]!)
    }
    expect(peak).toBeLessThan(0.002)
  })

  it('handles empty buffers and non-finite values safely', () => {
    expect(preprocessPcmForAsr(new Float32Array(0)).length).toBe(0)

    const dirty = new Float32Array([Number.NaN, Number.POSITIVE_INFINITY, 0.2, -0.2, Number.NEGATIVE_INFINITY])
    const out = preprocessPcmForAsr(dirty, 16000)
    expect(out.length).toBe(5)
    for (let i = 0; i < out.length; i++) {
      expect(Number.isFinite(out[i]!)).toBe(true)
    }
  })
})
