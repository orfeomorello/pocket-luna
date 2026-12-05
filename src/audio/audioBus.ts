/**
 * Shared Web Audio bus.
 *
 * Every audio producer in the app (procedural ambient, AI music pack, Luna's voice)
 * routes through a single AudioContext so that:
 *  - only ONE AudioContext is alive at any time (mobile-friendly),
 *  - the music can be automatically ducked when Luna speaks,
 *  - hiding the tab suspends the whole graph instead of leaking a running context.
 *
 * Channel layout:
 *   ambient -> ambientGain \
 *   music   -> musicGain    >-- masterGain -> destination
 *   tts     -> ttsGain      /
 */

export type AudioChannel = 'music' | 'ambient' | 'tts'

/** Music is lowered to this fraction of its volume while Luna is talking. */
const DUCK_DEPTH = 0.22
/** Fade constants (seconds) for duck / unduck ramps. */
const DUCK_ATTACK = 0.22
const DUCK_RELEASE = 0.6

class AudioBus {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private channelGains: Record<AudioChannel, GainNode> | null = null

  private musicVolume = 0.45
  private ambientVolume = 0.22
  private ttsVolume = 0.9
  private duckFactor = 1
  private duckSources = new Set<string>()
  private hidden = false

  /** Lazily creates the shared context and the channel graph. */
  get context(): AudioContext {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        typeof AudioContext !== 'undefined'
          ? AudioContext
          : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) throw new Error('Web Audio API unavailable')
      this.ctx = new Ctor()

      const master = this.ctx.createGain()
      master.gain.value = 1
      master.connect(this.ctx.destination)
      this.masterGain = master

      const music = this.ctx.createGain()
      const ambient = this.ctx.createGain()
      const tts = this.ctx.createGain()
      music.gain.value = this.musicVolume
      ambient.gain.value = this.ambientVolume
      tts.gain.value = this.ttsVolume
      music.connect(master)
      ambient.connect(master)
      tts.connect(master)
      this.channelGains = { music, ambient, tts }
    }
    return this.ctx
  }

  /** Returns the gain node for a channel (creating the graph on first use). */
  bus(channel: AudioChannel): GainNode {
    this.context // ensure graph exists
    return this.channelGains![channel]
  }

  get isReady(): boolean {
    return this.ctx !== null && this.channelGains !== null
  }

  /** Resumes the context after a user gesture (browsers keep it suspended until then). */
  resume(): void {
    try {
      const ctx = this.context
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    } catch {
      // Ignore autoplay restriction errors
    }
  }

  setMusicVolume(volume: number): void {
    this.musicVolume = Math.max(0, Math.min(1, volume))
    this.applyMusicGain()
  }

  setAmbientVolume(volume: number): void {
    this.ambientVolume = Math.max(0, Math.min(1, volume))
    if (!this.channelGains || !this.ctx) return
    const target = this.hidden ? 0.0001 : this.ambientVolume
    this.channelGains.ambient.gain.setTargetAtTime(target, this.ctx.currentTime, 0.15)
  }

  setTtsVolume(volume: number): void {
    this.ttsVolume = Math.max(0, Math.min(1, volume))
    if (!this.channelGains || !this.ctx) return
    this.channelGains.tts.gain.setTargetAtTime(this.ttsVolume, this.ctx.currentTime, 0.05)
  }

  get isDucked(): boolean {
    return this.duckSources.size > 0
  }

  /**
   * Lowers the music while Luna speaks (or while the user records), so the voice
   * always stays intelligible. Ref-counted per source so overlapping speech & mic never fight.
   */
  duck(source = 'default'): void {
    this.duckSources.add(source)
    if (this.duckFactor === DUCK_DEPTH) return
    this.duckFactor = DUCK_DEPTH
    this.applyMusicGain(DUCK_ATTACK)
  }

  /** Restores the music to its normal level once no active ducking sources remain. */
  unduck(source = 'default'): void {
    this.duckSources.delete(source)
    if (this.duckSources.size > 0) return
    if (this.duckFactor === 1) return
    this.duckFactor = 1
    this.applyMusicGain(DUCK_RELEASE)
  }

  /** Suspends the whole graph while the tab is hidden; freezes every source in place. */
  setTabHidden(hidden: boolean): void {
    this.hidden = hidden
    if (!this.ctx || !this.channelGains) return
    const now = this.ctx.currentTime
    const musicTarget = hidden ? 0.0001 : this.musicVolume * this.duckFactor
    const ambientTarget = hidden ? 0.0001 : this.ambientVolume
    this.channelGains.music.gain.setTargetAtTime(musicTarget, now, 0.2)
    this.channelGains.ambient.gain.setTargetAtTime(ambientTarget, now, 0.2)
    if (hidden) {
      void this.ctx.suspend().catch(() => undefined)
    } else {
      void this.ctx.resume().catch(() => undefined)
    }
  }

  /** Releases the shared context. Only call when the whole app is torn down. */
  destroy(): void {
    this.duckSources.clear()
    this.duckFactor = 1
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined)
      this.ctx = null
      this.channelGains = null
      this.masterGain = null
    }
  }

  private applyMusicGain(timeConstant = 0.2): void {
    if (!this.channelGains || !this.ctx) return
    const target = this.hidden ? 0.0001 : this.musicVolume * this.duckFactor
    this.channelGains.music.gain.setTargetAtTime(target, this.ctx.currentTime, timeConstant)
  }
}

let bus: AudioBus | null = null

/** Returns the process-wide shared audio bus. */
export function getAudioBus(): AudioBus {
  if (!bus) bus = new AudioBus()
  return bus
}
