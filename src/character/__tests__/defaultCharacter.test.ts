import { checkFolds, checkPhysics, landParts } from '@ikijs/engine'
import { describe, expect, it } from 'vitest'
import { CANONICAL_EMOTIONS } from '../../ai/responseNormalizer'
import { createAutoRiggedIkiModel } from '../autoRig'
import { createDefaultLunaModel } from '../defaultCharacter'

function bbox(pts: Float32Array): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i]!
    const y = pts[i + 1]!
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX, maxX, minY, maxY }
}

describe('Default Luna .iki model & Auto-Rig', () => {
  it('validates 2.5D Luna model against @ikijs/format, includes 16 expressions, motions, warp2d, and clean physics/folds', async () => {
    const model = await createDefaultLunaModel('Luna')
    expect(model.name).toBe('Luna')
    expect(model.parts.length).toBeGreaterThan(10)
    expect(model.deformers?.length).toBeGreaterThanOrEqual(3)
    expect(model.physics?.length).toBeGreaterThanOrEqual(2)
    expect(Object.keys(model.motions ?? {}).length).toBeGreaterThanOrEqual(10)

    const expIds = new Set((model.expressions ?? []).map((e) => e.id))
    for (const emotion of CANONICAL_EMOTIONS) {
      expect(expIds.has(emotion)).toBe(true)
    }

    const folds = checkFolds(model)
    expect(folds.offenders).toHaveLength(0)

    const phys = checkPhysics(model)
    expect(phys.offenders).toHaveLength(0)

    // Verify additive scaleX/scaleY bindings never stretch the character vertically (1:1 aspect ratio)
    const rest = landParts(model, {}, ['body', 'head_base', 'sclera_left', 'mouth_open'])
    const bodyBox = bbox(rest.get('body')!)
    const headBox = bbox(rest.get('head_base')!)
    expect(bodyBox.maxX - bodyBox.minX).toBeCloseTo(768, 1)
    expect(bodyBox.maxY - bodyBox.minY).toBeCloseTo(960, 1)
    expect(headBox.maxX - headBox.minX).toBeCloseTo(768, 1)
    expect(headBox.maxY - headBox.minY).toBeCloseTo(960, 1)
    expect(headBox.maxY).toBeCloseTo(480, 1)

    // Verify mouth and eye open bounds are not 2x stretched and mouth sits cleanly below eyes
    const open = landParts(model, { ParamMouthOpenY: 1, ParamMouthForm: 0.5 }, ['sclera_left', 'mouth_open'])
    const eyeBox = bbox(open.get('sclera_left')!)
    const mouthBox = bbox(open.get('mouth_open')!)
    expect(eyeBox.maxY - eyeBox.minY).toBeCloseTo(44, 1)
    expect(mouthBox.maxY - mouthBox.minY).toBeCloseTo(42, 2)
    const eyeCenterY = (eyeBox.minY + eyeBox.maxY) / 2
    const mouthCenterY = (mouthBox.minY + mouthBox.maxY) / 2
    expect(eyeCenterY - mouthCenterY).toBeGreaterThan(70)

    // Verify neck seam stays pinned to body axis even at extreme head turns/tilts (no neck dislocation)
    const restHeadPts = rest.get('head_base')!
    // 12x16 head mesh: 13 cols x 17 rows -> center col 6, row 7 is y=+60 (right above neck seam)
    const neckVertIdx = (7 * 13 + 6) * 2
    const restNeckX = restHeadPts[neckVertIdx]!
    const restNeckY = restHeadPts[neckVertIdx + 1]!
    const extremePoses: Array<Record<string, number>> = [
      { ParamAngleX: 30, ParamAngleY: 15, ParamAngleZ: 18 },
      { ParamAngleX: -30, ParamAngleY: -15, ParamAngleZ: -18 },
      { ParamAngleX: 20, ParamAngleY: -25, ParamAngleZ: 12 },
    ]
    for (const pose of extremePoses) {
      const posedPts = landParts(model, pose, ['head_base']).get('head_base')!
      expect(Math.abs(posedPts[neckVertIdx]! - restNeckX)).toBeLessThan(3.5)
      expect(Math.abs(posedPts[neckVertIdx + 1]! - restNeckY)).toBeLessThan(3.5)
    }
  })

  it('creates a valid auto-rigged .iki model from a local image data URL with 1:1 rest scale', () => {
    const model = createAutoRiggedIkiModel('Aria', 'data:image/png;base64,iVBORw0KGgo=', 512, 640)
    expect(model.name).toBe('Aria')
    expect(model.parts).toHaveLength(1)

    const rest = landParts(model, {}, ['portrait_body'])
    const box = bbox(rest.get('portrait_body')!)
    expect(box.maxY - box.minY).toBeCloseTo(640 * 0.85, 1)
  })
})
