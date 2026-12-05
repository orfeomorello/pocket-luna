import {
  IKI_FORMAT_VERSION,
  IkiFormatError,
  StandardParameter,
  loadIkiModel,
  parseIkiModel,
  type IkiModel,
} from '@ikijs/format'

export function parseExternalIkiFile(jsonText: string): IkiModel {
  try {
    return loadIkiModel(jsonText)
  } catch (err) {
    if (err instanceof IkiFormatError) {
      throw new Error(`File .iki non valido: ${err.message}`)
    }
    throw err
  }
}

export function createAutoRiggedIkiModel(
  name: string,
  imageDataUrl: string,
  width = 640,
  height = 800,
): IkiModel {
  const safeW = Math.max(128, Math.min(2048, width))
  const safeH = Math.max(128, Math.min(2048, height))
  const canvasSize = Math.max(safeW, safeH)

  const model: IkiModel = {
    version: IKI_FORMAT_VERSION,
    name: name.trim() || 'Custom',
    generator: { tool: 'offline-ai-companion', rigger: 'auto-rig-image' },
    canvas: { width: canvasSize, height: canvasSize },
    parameters: [
      { id: StandardParameter.AngleX, min: -25, max: 25, default: 0 },
      { id: StandardParameter.AngleY, min: -25, max: 25, default: 0 },
      { id: StandardParameter.AngleZ, min: -25, max: 25, default: 0 },
      { id: StandardParameter.Breath, min: 0, max: 1, default: 0 },
      { id: StandardParameter.MouthOpen, min: 0, max: 1, default: 0 },
      { id: StandardParameter.AmbientSway, min: -1, max: 1, default: 0 },
    ],
    textures: [{ source: imageDataUrl }],
    parts: [
      {
        id: 'portrait_body',
        color: [1, 1, 1, 1],
        width: safeW * 0.85,
        height: safeH * 0.85,
        transform: { x: 0, y: 0 },
        order: 0,
        texture: { index: 0, uv: { x: 0, y: 0, width: 1, height: 1 } },
        bindings: [
          { parameter: StandardParameter.Breath, channel: 'translateY', from: 0, to: 10 },
          { parameter: StandardParameter.Breath, channel: 'scaleY', from: 0, to: 0.015 },
          { parameter: StandardParameter.AngleX, channel: 'translateX', from: -12, to: 12 },
          { parameter: StandardParameter.AngleZ, channel: 'rotate', from: -6, to: 6 },
          { parameter: StandardParameter.MouthOpen, channel: 'scaleY', from: 0, to: 0.025 },
        ],
      },
    ],
    expressions: [
      {
        id: 'neutral',
        description: 'Posizione base',
        parameters: [{ parameter: StandardParameter.AngleZ, value: 0, blend: 'overwrite' }],
      },
      {
        id: 'smile',
        description: 'Inclinazione allegra',
        parameters: [{ parameter: StandardParameter.AngleZ, value: 5, blend: 'add' }],
      },
      {
        id: 'shy',
        description: 'Inclinazione timida',
        parameters: [{ parameter: StandardParameter.AngleZ, value: -6, blend: 'add' }],
      },
    ],
  }

  return parseIkiModel(model)
}
