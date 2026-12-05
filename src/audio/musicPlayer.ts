import { getAudioBus } from './audioBus'
import { findTrack, type MusicTrack } from './musicTracks'
import { resolveTrackSource } from './musicCache'
import { isMobileDevice } from '../utils/storage'

export type MusicRepeat = 'off' | 'one' | 'all'

export interface MusicState {
  playing: boolean
  trackId: string | null
  positionSec: number
  durationSec: number
  volume: number
  shuffle: boolean
  repeat: MusicRepeat
  /** Ids currently playable (bundled + downloaded). */
  playlist: string[]
}

export type MusicListener = (state: MusicState) => void

const CROSSFADE_SEC = 1.1
const DEFAULT_VOLUME = 0.45

interface Slot {
  el: HTMLAudioElement
  gain: GainNode
  objectUrl: string | null
}

/**
 * Streaming music player built on two <audio> elements crossfading through the
 * shared Web Audio bus. Streaming (instead of decoding the whole file into an
 * AudioBuffer) keeps memory flat on mobile: a 3-minute track never costs more
 * than the browser's own buffer.
 */
export class MusicPlayer {
  private readonly singleSlot: boolean
  private slots: [Slot | null, Slot | null] = [null, null]
  private activeSlotIndex: 0 | 1 = 0
  private fadeTimers: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null] = [
    null,
    null,
  ]
  private ctx: AudioContext | null = null
  private sourceNodes: [MediaElementAudioSourceNode | null, MediaElementAudioSourceNode | null] = [
    null,
    null,
  ]

  private playlist: string[] = []
  private currentId: string | null = null
  private playing = false
  private shuffle = false
  private repeat: MusicRepeat = 'all'
  private volume = DEFAULT_VOLUME
  private positionSec = 0
  private durationSec = 0
  private lastEmittedSec = -1
  private listeners = new Set<MusicListener>()
  private switchToken = 0

  constructor(opts?: { singleSlot?: boolean }) {
    this.singleSlot = Boolean(opts?.singleSlot)
  }

  getState(): MusicState {
    return {
      playing: this.playing,
      trackId: this.currentId,
      positionSec: this.positionSec,
      durationSec: this.durationSec,
      volume: this.volume,
      shuffle: this.shuffle,
      repeat: this.repeat,
      playlist: [...this.playlist],
    }
  }

  subscribe(listener: MusicListener): () => void {
    this.listeners.add(listener)
    listener(this.getState())
    return () => this.listeners.delete(listener)
  }

  /** Replaces the playable list (bundled + downloaded tracks). */
  setPlaylist(ids: string[]): void {
    this.playlist = ids.filter((id) => Boolean(findTrack(id)))
    if (this.currentId && !this.playlist.includes(this.currentId)) {
      this.pauseAllSlots(true)
      this.currentId = null
      this.playing = false
      this.positionSec = 0
      this.durationSec = 0
    }
    this.emit()
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume))
    getAudioBus().setMusicVolume(this.volume)
    this.emit()
  }

  setShuffle(shuffle: boolean): void {
    this.shuffle = shuffle
    this.emit()
  }

  setRepeat(repeat: MusicRepeat): void {
    this.repeat = repeat
    this.emit()
  }

  async play(trackId?: string): Promise<void> {
    const target = trackId ?? this.currentId ?? this.playlist[0]
    if (!target) return
    if (target === this.currentId && this.playing) return
    if (target === this.currentId && this.positionSec > 0) {
      await this.resumeCurrent()
      return
    }
    await this.switchTo(target, false)
  }

  pause(): void {
    this.pauseAllSlots(false)
    this.playing = false
    this.emit()
  }

  toggle(): void {
    if (this.playing) {
      this.pause()
    } else {
      void this.play()
    }
  }

  async next(): Promise<void> {
    if (this.playlist.length === 0) return
    const nextId = this.pickAdjacent(1)
    if (!nextId) return
    await this.switchTo(nextId, false)
  }

  async previous(): Promise<void> {
    if (this.playlist.length === 0) return
    // Restart the current track when we are past the first seconds (common player behaviour)
    if (this.positionSec > 3) {
      await this.seek(0)
      return
    }
    const prevId = this.pickAdjacent(-1)
    if (!prevId) return
    await this.switchTo(prevId, false)
  }

  async select(trackId: string): Promise<void> {
    if (!this.playlist.includes(trackId)) return
    await this.switchTo(trackId, false)
  }

  async seek(seconds: number): Promise<void> {
    const slot = this.slots[this.activeSlotIndex]
    if (!slot || !this.currentId) return
    const duration = Number.isFinite(slot.el.duration) ? slot.el.duration : this.durationSec
    const target = Math.max(0, Math.min(duration - 0.1, seconds))
    slot.el.currentTime = target
    this.positionSec = target
    this.emit()
  }

  /** Stops playback and rewinds the current track. */
  stop(): void {
    this.pauseAllSlots(true)
    this.playing = false
    this.positionSec = 0
    this.emit()
  }

  private clearFadeTimer(index: 0 | 1): void {
    const timer = this.fadeTimers[index]
    if (timer !== null) {
      clearTimeout(timer)
      this.fadeTimers[index] = null
    }
  }

  private pauseAllSlots(rewind: boolean): void {
    this.clearFadeTimer(0)
    this.clearFadeTimer(1)
    for (const slot of this.slots) {
      if (!slot) continue
      slot.el.pause()
      if (rewind) {
        slot.el.currentTime = 0
      }
    }
  }

  destroy(): void {
    this.stop()
    for (let i = 0; i < 2; i++) {
      const slot = this.slots[i]
      if (!slot) continue
      slot.el.pause()
      slot.el.removeAttribute('src')
      slot.el.load()
      if (slot.objectUrl) URL.revokeObjectURL(slot.objectUrl)
      try {
        slot.gain.disconnect()
      } catch {
        // Already disconnected
      }
    }
    this.slots = [null, null]
    this.sourceNodes = [null, null]
    this.listeners.clear()
  }

  private pickAdjacent(direction: 1 | -1): string | null {
    const list = this.playlist
    if (list.length === 0) return null
    if (this.shuffle && list.length > 1) {
      const options = list.filter((id) => id !== this.currentId)
      return options[Math.floor(Math.random() * options.length)] ?? list[0] ?? null
    }
    const index = this.currentId ? list.indexOf(this.currentId) : -1
    const nextIndex = (index + direction + list.length) % list.length
    return list[nextIndex] ?? null
  }

  private async resumeCurrent(): Promise<void> {
    const slot = this.slots[this.activeSlotIndex]
    if (!slot) return
    getAudioBus().resume()
    try {
      await slot.el.play()
      this.playing = true
    } catch {
      this.playing = false
    }
    this.emit()
  }

  private ensureSlot(index: 0 | 1): Slot {
    const existing = this.slots[index]
    if (existing) return existing

    const bus = getAudioBus()
    const ctx = bus.context
    this.ctx = ctx

    const el = new Audio()
    el.preload = 'auto'
    el.crossOrigin = 'anonymous'
    const source = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    gain.gain.value = 0.0001
    source.connect(gain)
    gain.connect(bus.bus('music'))
    this.sourceNodes[index] = source

    const slot: Slot = { el, gain, objectUrl: null }
    this.slots[index] = slot
    this.wireEvents(slot, index)
    return slot
  }

  private wireEvents(slot: Slot, index: 0 | 1): void {
    slot.el.addEventListener('timeupdate', () => {
      if (this.activeSlotIndex !== index) return
      const curSec = Math.floor(slot.el.currentTime)
      const nextDuration = Number.isFinite(slot.el.duration) ? slot.el.duration : this.durationSec
      const durationChanged = Math.abs(nextDuration - this.durationSec) > 0.5
      this.positionSec = slot.el.currentTime
      this.durationSec = nextDuration
      // Throttle UI emissions to 1 Hz (once per displayed second) instead of 4–6 Hz
      if (curSec !== this.lastEmittedSec || durationChanged) {
        this.lastEmittedSec = curSec
        this.emit()
      }
    })
    slot.el.addEventListener('loadedmetadata', () => {
      if (this.activeSlotIndex !== index) return
      this.durationSec = Number.isFinite(slot.el.duration) ? slot.el.duration : this.durationSec
      this.emit()
    })
    slot.el.addEventListener('ended', () => {
      if (this.activeSlotIndex !== index) return
      void this.handleEnded()
    })
    slot.el.addEventListener('error', () => {
      if (this.activeSlotIndex !== index) return
      this.playing = false
      this.emit()
    })
  }

  private async handleEnded(): Promise<void> {
    if (this.repeat === 'one') {
      const slot = this.slots[this.activeSlotIndex]
      if (slot) {
        slot.el.currentTime = 0
        try {
          await slot.el.play()
        } catch {
          this.playing = false
        }
        this.emit()
        return
      }
    }
    if (this.repeat === 'off' && this.playlist.length <= 1) {
      this.playing = false
      this.positionSec = 0
      this.emit()
      return
    }
    await this.next()
  }

  private async switchTo(trackId: string, keepPaused: boolean): Promise<void> {
    const track: MusicTrack | null = findTrack(trackId)
    if (!track) return

    const token = ++this.switchToken
    const fromIndex = this.activeSlotIndex
    const toIndex: 0 | 1 = this.singleSlot ? 0 : fromIndex === 0 ? 1 : 0
    const fromSlot = this.singleSlot ? null : this.slots[fromIndex]
    const toSlot = this.ensureSlot(toIndex)
    this.lastEmittedSec = -1

    const source = await resolveTrackSource(track)
    if (token !== this.switchToken) return
    if (!source) {
      this.playing = false
      this.emit()
      return
    }

    if (toSlot.objectUrl) {
      URL.revokeObjectURL(toSlot.objectUrl)
      toSlot.objectUrl = null
    }
    if (source.startsWith('blob:')) {
      toSlot.objectUrl = source
    }

    toSlot.el.src = source
    toSlot.el.currentTime = 0
    this.currentId = trackId
    this.positionSec = 0
    this.durationSec = track.durationSec
    this.activeSlotIndex = toIndex

    const ctx = this.ctx ?? getAudioBus().context
    const now = ctx.currentTime
    this.clearFadeTimer(toIndex)
    this.clearFadeTimer(fromIndex)
    toSlot.gain.gain.cancelScheduledValues(now)
    toSlot.gain.gain.setValueAtTime(0.0001, now)

    // True crossfade: ramp outgoing slot down smoothly, then pause & rewind once silent.
    if (fromSlot && fromSlot !== toSlot && !fromSlot.el.paused) {
      fromSlot.gain.gain.cancelScheduledValues(now)
      fromSlot.gain.gain.setValueAtTime(Math.max(0.0001, fromSlot.gain.gain.value), now)
      fromSlot.gain.gain.linearRampToValueAtTime(0.0001, now + CROSSFADE_SEC)
      this.fadeTimers[fromIndex] = setTimeout(() => {
        this.fadeTimers[fromIndex] = null
        if (this.activeSlotIndex !== fromIndex) {
          fromSlot.el.pause()
          fromSlot.el.currentTime = 0
        }
      }, Math.ceil(CROSSFADE_SEC * 1000) + 60)
    }

    getAudioBus().resume()
    if (!keepPaused) {
      try {
        await toSlot.el.play()
        if (token !== this.switchToken) return
        const fadeStart = ctx.currentTime
        toSlot.gain.gain.cancelScheduledValues(fadeStart)
        toSlot.gain.gain.setValueAtTime(0.0001, fadeStart)
        toSlot.gain.gain.linearRampToValueAtTime(1, fadeStart + CROSSFADE_SEC)
        this.playing = true
      } catch {
        this.playing = false
      }
    }

    this.emit()
  }

  private emit(): void {
    const state = this.getState()
    for (const listener of this.listeners) listener(state)
  }
}

let player: MusicPlayer | null = null

/** Returns the app-wide music player singleton (single-slot lightweight mode on mobile). */
export function getMusicPlayer(): MusicPlayer {
  if (!player) player = new MusicPlayer({ singleSlot: isMobileDevice() })
  return player
}
