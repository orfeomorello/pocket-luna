import type { AmbientSoundId } from '../character/types'

/**
 * Zero-asset procedural ambient audio engine powered purely by the Web Audio API.
 * Synthesizes soft rain, cozy café murmur, and gentle ocean waves using filtered
 * noise buffers (~0 KB bundle impact, 100% offline, auto-pauses when tab is hidden).
 */
export class AmbientSoundEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private activeNodes: AudioNode[] = []
  private currentMode: AmbientSoundId = 'off'
  private volume = 0.22
  private mutedByVisibility = false

  getMode(): AmbientSoundId {
    return this.currentMode
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(0.6, vol))
    if (this.masterGain && this.ctx && !this.mutedByVisibility && this.currentMode !== 'off') {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.15)
    }
  }

  setTabHidden(hidden: boolean): void {
    this.mutedByVisibility = hidden
    if (!this.ctx || !this.masterGain || this.currentMode === 'off') return
    const target = hidden ? 0.0001 : this.volume
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.2)
    if (hidden) {
      void this.ctx.suspend().catch(() => undefined)
    } else {
      void this.ctx.resume().catch(() => undefined)
    }
  }

  /** Plays a soft, warm two-note bell chime (e.g. when a focus timer finishes). */
  playGentleChime(): void {
    if (typeof AudioContext === 'undefined') return
    try {
      const ctx = this.ensureContext()
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined)
      }
      const now = ctx.currentTime
      const notes = [587.33, 880.0] // D5 -> A5 gentle fifth
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + idx * 0.16)
        gain.gain.setValueAtTime(0.0001, now + idx * 0.16)
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.03)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.85)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + idx * 0.16)
        osc.stop(now + idx * 0.16 + 0.9)
      })
    } catch {
      // Ignore autoplay restriction errors
    }
  }

  setMode(mode: AmbientSoundId): void {
    if (mode === this.currentMode && (mode === 'off' || this.activeNodes.length > 0)) {
      return
    }
    this.stopSources()
    this.currentMode = mode
    if (mode === 'off' || typeof AudioContext === 'undefined') {
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => undefined)
      }
      return
    }

    try {
      const ctx = this.ensureContext()
      if (!this.mutedByVisibility && ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined)
      }

      const master = this.masterGain!
      master.gain.cancelScheduledValues(ctx.currentTime)
      master.gain.setValueAtTime(0.0001, ctx.currentTime)
      master.gain.setTargetAtTime(
        this.mutedByVisibility ? 0.0001 : this.volume,
        ctx.currentTime,
        0.35,
      )

      if (mode === 'rain') {
        this.buildRainGraph(ctx, master)
      } else if (mode === 'cafe') {
        this.buildCafeGraph(ctx, master)
      } else if (mode === 'ocean') {
        this.buildOceanGraph(ctx, master)
      }
    } catch {
      this.currentMode = 'off'
    }
  }

  destroy(): void {
    this.stopSources()
    this.currentMode = 'off'
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined)
      this.ctx = null
      this.masterGain = null
    }
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.masterGain = this.ctx.createGain()
      this.masterGain.gain.value = 0.0001
      this.masterGain.connect(this.ctx.destination)
    }
    return this.ctx
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number, kind: 'pink' | 'brown'): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds))
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    if (kind === 'brown') {
      let last = 0
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1
        last = (last + 0.02 * white) / 1.02
        data[i] = last * 3.2
      }
    } else {
      // Voss-McCartney style 3-pole pink noise approximation
      let b0 = 0
      let b1 = 0
      let b2 = 0
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1
        b0 = 0.997 * b0 + white * 0.029
        b1 = 0.985 * b1 + white * 0.032
        b2 = 0.950 * b2 + white * 0.048
        data[i] = (b0 + b1 + b2 + white * 0.05) * 1.4
      }
    }
    return buffer
  }

  private buildRainGraph(ctx: AudioContext, dest: AudioNode): void {
    const src = ctx.createBufferSource()
    src.buffer = this.createNoiseBuffer(ctx, 4, 'pink')
    src.loop = true

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 1750

    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 220

    src.connect(hp)
    hp.connect(lp)
    lp.connect(dest)
    src.start()
    this.activeNodes.push(src, hp, lp)
  }

  private buildCafeGraph(ctx: AudioContext, dest: AudioNode): void {
    const src = ctx.createBufferSource()
    src.buffer = this.createNoiseBuffer(ctx, 5, 'brown')
    src.loop = true

    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 420
    bp.Q.value = 0.65

    const warmGain = ctx.createGain()
    warmGain.gain.value = 0.85

    src.connect(bp)
    bp.connect(warmGain)
    warmGain.connect(dest)
    src.start()
    this.activeNodes.push(src, bp, warmGain)
  }

  private buildOceanGraph(ctx: AudioContext, dest: AudioNode): void {
    const src = ctx.createBufferSource()
    src.buffer = this.createNoiseBuffer(ctx, 6, 'pink')
    src.loop = true

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 650

    const waveGain = ctx.createGain()
    waveGain.gain.value = 0.6

    // Slow 0.12 Hz ocean wave swell LFO (~8.3s per wave)
    const lfo = ctx.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 0.12
    const lfoDepth = ctx.createGain()
    lfoDepth.gain.value = 0.35

    lfo.connect(lfoDepth)
    lfoDepth.connect(waveGain.gain)

    src.connect(lp)
    lp.connect(waveGain)
    waveGain.connect(dest)
    src.start()
    lfo.start()
    this.activeNodes.push(src, lp, waveGain, lfo, lfoDepth)
  }

  private stopSources(): void {
    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          ;(node as AudioScheduledSourceNode).stop()
        }
        node.disconnect()
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeNodes = []
  }
}
