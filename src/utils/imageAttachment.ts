export interface PreparedImageAttachment {
  id: string
  name: string
  rgba: Uint8ClampedArray
  width: number
  height: number
  thumbnailDataUrl: string
}

const MAX_IMAGE_DIM = 896
const THUMB_MAX_DIM = 420

/**
 * Decodes an image File, downscales it to max 896x896 RGBA for Gemma 4 Vision,
 * and creates a compact JPEG thumbnail data URL for UI display and IndexedDB storage.
 */
export async function prepareImageAttachment(file: File): Promise<PreparedImageAttachment> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas 2D context unavailable')
    ctx.drawImage(bitmap, 0, 0, width, height)
    const imageData = ctx.getImageData(0, 0, width, height)

    // Compact thumbnail for chat bubble & DB storage
    const thumbScale = Math.min(1, THUMB_MAX_DIM / Math.max(width, height))
    const thumbW = Math.max(1, Math.round(width * thumbScale))
    const thumbH = Math.max(1, Math.round(height * thumbScale))
    const thumbCanvas = document.createElement('canvas')
    thumbCanvas.width = thumbW
    thumbCanvas.height = thumbH
    const thumbCtx = thumbCanvas.getContext('2d')
    let thumbnailDataUrl: string
    if (thumbCtx) {
      thumbCtx.drawImage(canvas, 0, 0, thumbW, thumbH)
      thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.82)
    } else {
      thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.82)
    }

    return {
      id: crypto.randomUUID(),
      name: file.name || 'image.jpg',
      rgba: imageData.data,
      width,
      height,
      thumbnailDataUrl,
    }
  } finally {
    bitmap.close()
  }
}
