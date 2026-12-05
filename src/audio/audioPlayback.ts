import { getAudioBus } from './audioBus'

export interface PlaybackState {
  activeMessageId: string | null
  isPlaying: boolean
  currentTime: number
  duration: number
}

export type PlaybackListener = (state: PlaybackState) => void
export type MouthOpenListener = (value: number) => void

export class AudioPlaybackManager {
  private ctx: AudioContext | null = null
  private source: AudioBufferSourceNode | null = null
  private analyser: AnalyserNode | null = null
  private gainNode: GainNode | null = null
  private currentBuffer: AudioBuffer | null = null
  private activeMessageId: string | null = null
  private isPlaying = false
  private startedAt = 0
  private pauseOffset = 0
  private rafId = 0
  private volume = 0.9
  private ducking = false

  private listeners = new Set<PlaybackListener>()
  private mouthListeners = new Set<MouthOpenListener>()
  private decodedCache = new Map<string, AudioBuffer>()

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const ctx = getAudioBus().context
      this.ctx = ctx
      this.gainNode = ctx.createGain()
      this.gainNode.gain.value = this.volume
      this.analyser = ctx.createAnalyser()
      this.analyser.fftSize = 256
      this.gainNode.connect(this.analyser)
      this.analyser.connect(getAudioBus().bus('tts'))
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    return this.ctx
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol))
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05)
    }
  }

  subscribe(listener: PlaybackListener): () => void {
    this.listeners.add(listener)
    listener(this.getState())
    return () => this.listeners.delete(listener)
  }

  onMouthOpen(listener: MouthOpenListener): () => void {
    this.mouthListeners.add(listener)
    return () => this.mouthListeners.delete(listener)
  }

  getState(): PlaybackState {
    const duration = this.currentBuffer?.duration ?? 0
    const currentTime = this.isPlaying && this.ctx
      ? Math.min(duration, this.pauseOffset + (this.ctx.currentTime - this.startedAt))
      : this.pauseOffset
    return {
      activeMessageId: this.activeMessageId,
      isPlaying: this.isPlaying,
      currentTime,
      duration,
    }
  }

  async playBlob(messageId: string, blob: Blob, seekSeconds?: number): Promise<void> {
    const ctx = this.ensureContext()
    const isSameMessage = this.activeMessageId === messageId && this.currentBuffer !== null

    if (!isSameMessage) {
      this.stop()
      let buffer = this.decodedCache.get(messageId)
      if (!buffer) {
        const arr = await blob.arrayBuffer()
        buffer = await ctx.decodeAudioData(arr)
        this.decodedCache.set(messageId, buffer)
      }
      this.currentBuffer = buffer
      this.activeMessageId = messageId
      this.pauseOffset = seekSeconds ?? 0
    } else if (seekSeconds !== undefined) {
      this.pauseOffset = Math.max(0, Math.min(this.currentBuffer!.duration, seekSeconds))
      this.stopSourceOnly()
    } else if (this.isPlaying) {
      this.pause()
      return
    }

    this.startPlaybackFromOffset()
  }

  async playPcm(messageId: string, pcm: Float32Array, sampleRate: number): Promise<void> {
    const ctx = this.ensureContext()
    this.stop()
    const buffer = ctx.createBuffer(1, pcm.length, sampleRate)
    buffer.getChannelData(0).set(pcm)
    this.decodedCache.set(messageId, buffer)
    this.currentBuffer = buffer
    this.activeMessageId = messageId
    this.pauseOffset = 0
    this.startPlaybackFromOffset()
  }

  seek(messageId: string, seconds: number): void {
    if (this.activeMessageId !== messageId || !this.currentBuffer) return
    const clamped = Math.max(0, Math.min(this.currentBuffer.duration, seconds))
    const wasPlaying = this.isPlaying
    this.stopSourceOnly()
    this.pauseOffset = clamped
    if (wasPlaying) {
      this.startPlaybackFromOffset()
    } else {
      this.emitState()
    }
  }

  pause(): void {
    if (!this.isPlaying || !this.ctx) return
    this.pauseOffset = Math.min(
      this.currentBuffer?.duration ?? 0,
      this.pauseOffset + (this.ctx.currentTime - this.startedAt),
    )
    this.stopSourceOnly()
    this.isPlaying = false
    this.emitMouth(0)
    this.emitState()
  }

  stop(): void {
    this.stopSourceOnly()
    this.isPlaying = false
    this.pauseOffset = 0
    this.activeMessageId = null
    this.currentBuffer = null
    this.emitMouth(0)
    this.emitState()
  }

  private startPlaybackFromOffset(): void {
    if (!this.ctx || !this.currentBuffer || !this.gainNode) return
    this.stopSourceOnly()

    const source = this.ctx.createBufferSource()
    source.buffer = this.currentBuffer
    source.connect(this.gainNode)
    const offset = this.pauseOffset >= this.currentBuffer.duration ? 0 : this.pauseOffset
    this.pauseOffset = offset
    this.startedAt = this.ctx.currentTime
    this.isPlaying = true
    this.setDucking(true)

    source.onended = () => {
      if (this.source === source) {
        this.isPlaying = false
        this.pauseOffset = 0
        this.source = null
        cancelAnimationFrame(this.rafId)
        this.setDucking(false)
        this.emitMouth(0)
        this.emitState()
      }
    }

    this.source = source
    source.start(0, offset)
    this.emitState()
    this.tick()
  }

  /** Lowers the background music while Luna is talking. */
  private setDucking(active: boolean): void {
    if (this.ducking === active) return
    this.ducking = active
    if (active) {
      getAudioBus().duck('blob')
    } else {
      getAudioBus().unduck('blob')
    }
  }

  private stopSourceOnly(): void {
    cancelAnimationFrame(this.rafId)
    if (this.source) {
      const old = this.source
      this.source = null
      old.onended = null
      try {
        old.stop()
      } catch {
        // Already stopped
      }
      old.disconnect()
    }
    this.setDucking(false)
  }

  private tick = (): void => {
    if (!this.isPlaying) return
    if (this.analyser) {
      const data = new Uint8Array(this.analyser.frequencyBinCount)
      this.analyser.getByteTimeDomainData(data)
      let sumSq = 0
      for (let i = 0; i < data.length; i++) {
        const centered = ((data[i] ?? 128) - 128) / 128
        sumSq += centered * centered
      }
      const rms = Math.sqrt(sumSq / data.length)
      const mouth = Math.max(0, Math.min(1, rms * 3.4))
      this.emitMouth(mouth)
    }
    this.emitState()
    this.rafId = requestAnimationFrame(this.tick)
  }

  private emitState(): void {
    const state = this.getState()
    for (const l of this.listeners) l(state)
  }

  private emitMouth(val: number): void {
    for (const l of this.mouthListeners) l(val)
  }
}
