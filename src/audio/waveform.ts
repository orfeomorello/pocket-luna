export function computeWaveformFromPcm(pcm: Float32Array, bars = 36): number[] {
  if (pcm.length === 0 || bars <= 0) {
    return Array.from({ length: Math.max(0, bars) }, () => 0.15)
  }

  const blockSize = Math.max(1, Math.floor(pcm.length / bars))
  const peaks: number[] = []
  let maxPeak = 0

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize
    const end = Math.min(pcm.length, start + blockSize)
    let peak = 0
    for (let j = start; j < end; j++) {
      const sample = Math.abs(pcm[j] ?? 0)
      if (sample > peak) peak = sample
    }
    if (peak > maxPeak) maxPeak = peak
    peaks.push(peak)
  }

  const scale = maxPeak > 0.001 ? 1 / maxPeak : 1
  return peaks.map((p) => Math.max(0.12, Math.min(1, Number((p * scale).toFixed(3)))))
}

export function computeWaveformFromAudioBuffer(buffer: AudioBuffer, bars = 36): number[] {
  if (buffer.numberOfChannels === 0) {
    return Array.from({ length: bars }, () => 0.15)
  }
  const channel = buffer.getChannelData(0)
  return computeWaveformFromPcm(channel, bars)
}

export function encodeWav(pcm: Float32Array, sampleRate: number): Blob {
  const numSamples = pcm.length
  const buffer = new ArrayBuffer(44 + numSamples * 2)
  const view = new DataView(buffer)

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + numSamples * 2, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeString(36, 'data')
  view.setUint32(40, numSamples * 2, true)

  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i] ?? 0))
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
    offset += 2
  }

  return new Blob([buffer], { type: 'audio/wav' })
}

/**
 * Cleans 16 kHz mono PCM before feeding it into Gemma 4's audio encoder:
 * 1. Removes DC offset & sanitizes non-finite samples.
 * 2. Trims leading/trailing silence (keeping generous 180 ms speech padding).
 * 3. Safely peak-normalizes quiet recordings to ~0.85 peak (max +18 dB gain,
 *    never amplifying pure background silence).
 */
export function preprocessPcmForAsr(input: Float32Array, sampleRate = 16000): Float32Array {
  const len = input.length
  if (len === 0) return new Float32Array(0)

  // 1. Remove DC offset & clamp non-finite samples
  let sum = 0
  for (let i = 0; i < len; i++) {
    const v = input[i]!
    if (Number.isFinite(v)) sum += v
  }
  const mean = sum / len

  const centered = new Float32Array(len)
  let peak = 0
  for (let i = 0; i < len; i++) {
    const raw = input[i]!
    const v = Number.isFinite(raw) ? raw - mean : 0
    centered[i] = v
    const abs = Math.abs(v)
    if (abs > peak) peak = abs
  }

  // Pure silence / muted mic: return zero-centered buffer without boosting noise floor
  if (peak < 0.002) {
    return centered
  }

  // 2. Trim leading/trailing silence using 20 ms RMS frames with 180 ms edge padding
  const winSize = Math.max(1, Math.round(sampleRate * 0.02))
  const padSamples = Math.round(sampleRate * 0.18)
  const minSpeechSamples = Math.round(sampleRate * 0.25)
  const rmsThreshold = Math.max(0.003, Math.min(peak * 0.05, 0.02))

  let firstActive = -1
  let lastActive = -1
  for (let start = 0; start < len; start += winSize) {
    const end = Math.min(len, start + winSize)
    let sq = 0
    for (let i = start; i < end; i++) {
      const s = centered[i]!
      sq += s * s
    }
    const rms = Math.sqrt(sq / (end - start))
    if (rms >= rmsThreshold) {
      if (firstActive === -1) firstActive = start
      lastActive = end
    }
  }

  let sliceStart = 0
  let sliceEnd = len
  if (firstActive !== -1 && lastActive !== -1) {
    const candidateStart = Math.max(0, firstActive - padSamples)
    const candidateEnd = Math.min(len, lastActive + padSamples)
    if (candidateEnd - candidateStart >= minSpeechSamples) {
      sliceStart = candidateStart
      sliceEnd = candidateEnd
    }
  }

  const outLen = sliceEnd - sliceStart
  const out = new Float32Array(outLen)
  let trimmedPeak = 0
  for (let i = 0; i < outLen; i++) {
    const v = centered[sliceStart + i]!
    out[i] = v
    const abs = Math.abs(v)
    if (abs > trimmedPeak) trimmedPeak = abs
  }

  // 3. Safe peak normalization (target 0.85, capped at 8x / +18 dB)
  if (trimmedPeak >= 0.005) {
    const targetPeak = 0.85
    const gain = Math.min(8.0, targetPeak / trimmedPeak)
    if (Math.abs(gain - 1) > 0.05) {
      for (let i = 0; i < outLen; i++) {
        const scaled = out[i]! * gain
        out[i] = scaled > 1 ? 1 : scaled < -1 ? -1 : scaled
      }
    }
  }

  return out
}

export async function resampleTo16kMono(audioBuffer: AudioBuffer): Promise<Float32Array> {
  const targetRate = 16000
  const length = Math.max(1, Math.ceil(audioBuffer.duration * targetRate))
  const offline = new OfflineAudioContext(1, length, targetRate)
  const source = offline.createBufferSource()
  source.buffer = audioBuffer
  source.connect(offline.destination)
  source.start(0)
  const rendered = await offline.startRendering()
  return preprocessPcmForAsr(rendered.getChannelData(0), targetRate)
}

export function estimateSpeechDuration(text: string, speed = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length
  const safeSpeed = Math.max(0.5, Math.min(2, speed))
  // Average ~2.4 words/sec in natural Italian speech
  return Math.max(1.0, Number(((words / 2.4 + 0.4) / safeSpeed).toFixed(1)))
}

export function generateSpeechCadenceWaveform(text: string, bars = 32): number[] {
  if (bars <= 0) return []
  const cleaned = text.trim() || 'ciao'
  const out: number[] = []
  for (let i = 0; i < bars; i++) {
    const ch = cleaned.charCodeAt((i * 3) % cleaned.length)
    const env = Math.sin(((i + 0.5) / bars) * Math.PI)
    const syllable = 0.35 + ((ch % 11) / 15) * 0.65
    out.push(Math.max(0.16, Math.min(1, Number((syllable * (0.45 + 0.55 * env)).toFixed(3)))))
  }
  return out
}
