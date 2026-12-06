import { describe, expect, it, vi } from 'vitest'
import {
  LIGHTWEIGHT_WEBGL2_ATTRS,
  computeCappedCanvasSize,
  createIkiCanvasProxy,
  precreateLightweightWebGl2,
} from '../webglConfig'

describe('webglConfig', () => {
  it('disables 4x MSAA and depth buffer while preserving stencil and premultiplied alpha', () => {
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.antialias).toBe(false)
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.depth).toBe(false)
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.stencil).toBe(true)
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.alpha).toBe(true)
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.premultipliedAlpha).toBe(true)
    expect(LIGHTWEIGHT_WEBGL2_ATTRS.powerPreference).toBe('low-power')
  })

  it('caps mobile DPR to 1.25x and max backing dimension to 1024px (vs 3x DPR over-rendering)', () => {
    const mobile3x = computeCappedCanvasSize(390, 420, 3, true)
    expect(mobile3x).toEqual({ width: 487, height: 525 })

    const largeTablet = computeCappedCanvasSize(1024, 1200, 3, true)
    expect(Math.max(largeTablet.width, largeTablet.height)).toBeLessThanOrEqual(1024)

    const desktop2x = computeCappedCanvasSize(600, 800, 2, false)
    expect(desktop2x).toEqual({ width: 1200, height: 1600 })
  })

  it('precreates lightweight WebGL2 context and prevents IkiPlayer.renderFrame from resetting DPR to 3x', () => {
    const fakeGl = { isFake: true }
    const getContext = vi.fn(() => fakeGl)
    let clientWidthReads = 0
    const fakeCanvas = {
      width: 0,
      height: 0,
      get clientWidth() {
        clientWidthReads++
        return 390
      },
      get clientHeight() {
        return 420
      },
      getContext,
    } as unknown as HTMLCanvasElement

    const gl = precreateLightweightWebGl2(fakeCanvas)
    expect(gl).toBe(fakeGl)
    expect(getContext).toHaveBeenCalledWith('webgl2', LIGHTWEIGHT_WEBGL2_ATTRS)

    const target = computeCappedCanvasSize(390, 420, 3, true)
    const proxy = createIkiCanvasProxy(fakeCanvas, () => target, () => 3)

    // Simulate IkiPlayer.renderFrame()'s exact math: Math.floor(canvas.clientWidth * window.devicePixelRatio)
    const computedW = Math.floor(proxy.clientWidth * 3)
    const computedH = Math.floor(proxy.clientHeight * 3)
    expect(computedW).toBe(target.width)
    expect(computedH).toBe(target.height)
    // Underlying DOM clientWidth getter must NEVER be touched (zero forced layout reads!)
    expect(clientWidthReads).toBe(0)
  })
})
