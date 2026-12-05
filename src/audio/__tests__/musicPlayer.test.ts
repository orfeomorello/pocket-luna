import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAudioBus } from '../audioBus'
import { MusicPlayer } from '../musicPlayer'

describe('AudioBus ref-counted ducking', () => {
  afterEach(() => {
    getAudioBus().destroy()
  })

  it('keeps music ducked while any voice/mic source is active and unducks only when all release', () => {
    const bus = getAudioBus()
    expect(bus.isDucked).toBe(false)

    bus.duck('tts')
    expect(bus.isDucked).toBe(true)

    bus.duck('mic')
    expect(bus.isDucked).toBe(true)

    bus.unduck('tts')
    expect(bus.isDucked).toBe(true)

    bus.unduck('mic')
    expect(bus.isDucked).toBe(false)
  })
})

describe('MusicPlayer crossfade & playlist removal', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    getAudioBus().destroy()
  })

  it('fades outgoing slot out before pausing it, and pauses active audio when removed from playlist', async () => {
    vi.useFakeTimers()

    const createdAudios: Array<{
      paused: boolean
      currentTime: number
      src: string
      duration: number
      play: ReturnType<typeof vi.fn>
      pause: ReturnType<typeof vi.fn>
      load: ReturnType<typeof vi.fn>
      removeAttribute: ReturnType<typeof vi.fn>
      addEventListener: ReturnType<typeof vi.fn>
    }> = []

    class FakeAudio {
      preload = ''
      crossOrigin: string | null = null
      paused = true
      currentTime = 0
      src = ''
      duration = 172
      play = vi.fn(async () => {
        this.paused = false
      })
      pause = vi.fn(() => {
        this.paused = true
      })
      load = vi.fn()
      removeAttribute = vi.fn()
      addEventListener = vi.fn()
      constructor() {
        createdAudios.push(this)
      }
    }

    const fakeGain = () => ({
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })

    class FakeAudioContext {
      state = 'running'
      currentTime = 1
      destination = {}
      createGain = vi.fn(() => fakeGain())
      createMediaElementSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
      resume = vi.fn(async () => undefined)
      suspend = vi.fn(async () => undefined)
      close = vi.fn(async () => undefined)
    }

    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal('AudioContext', FakeAudioContext)

    const player = new MusicPlayer()
    player.setPlaylist(['tears-in-the-rain', 'after-the-storm'])

    // Play bundled track (slot 1)
    await player.play('tears-in-the-rain')
    expect(player.getState().playing).toBe(true)
    expect(createdAudios).toHaveLength(1)
    const firstAudio = createdAudios[0]!
    expect(firstAudio.paused).toBe(false)

    // Mock cache so second track can resolve for crossfade
    vi.stubGlobal('caches', {
      open: vi.fn(async () => ({
        match: vi.fn(async () => ({ blob: async () => new Blob(['opus']) })),
      })),
    })
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:track-2'),
      revokeObjectURL: vi.fn(),
    })

    await player.play('after-the-storm')
    expect(createdAudios).toHaveLength(2)
    // Outgoing audio must NOT be hard-cut immediately — it fades out first!
    expect(firstAudio.paused).toBe(false)

    // After CROSSFADE_SEC (~1.1s), outgoing slot is cleanly paused and rewound
    vi.advanceTimersByTime(1250)
    expect(firstAudio.paused).toBe(true)
    expect(firstAudio.currentTime).toBe(0)

    // Removing the currently playing track from the playlist must actually pause its <audio> element
    const secondAudio = createdAudios[1]!
    expect(secondAudio.paused).toBe(false)
    player.setPlaylist(['tears-in-the-rain'])
    expect(secondAudio.paused).toBe(true)
    expect(player.getState().playing).toBe(false)
    expect(player.getState().trackId).toBeNull()

    player.destroy()
  })

  it('reuses a single <audio> element in mobile singleSlot mode and throttles timeupdate to 1 Hz', async () => {
    const createdAudios: FakeAudio[] = []
    class FakeAudio {
      preload = ''
      crossOrigin: string | null = null
      paused = true
      currentTime = 0
      src = ''
      duration = 172
      listeners = new Map<string, Array<() => void>>()
      play = vi.fn(async () => {
        this.paused = false
      })
      pause = vi.fn(() => {
        this.paused = true
      })
      load = vi.fn()
      removeAttribute = vi.fn()
      addEventListener = vi.fn((ev: string, fn: () => void) => {
        const list = this.listeners.get(ev) ?? []
        list.push(fn)
        this.listeners.set(ev, list)
      })
      emit(ev: string) {
        for (const fn of this.listeners.get(ev) ?? []) fn()
      }
      constructor() {
        createdAudios.push(this)
      }
    }

    const fakeGain = () => ({
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })

    class FakeAudioContext {
      state = 'running'
      currentTime = 1
      destination = {}
      createGain = vi.fn(() => fakeGain())
      createMediaElementSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }))
      resume = vi.fn(async () => undefined)
      suspend = vi.fn(async () => undefined)
      close = vi.fn(async () => undefined)
    }

    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal('AudioContext', FakeAudioContext)

    const player = new MusicPlayer({ singleSlot: true })
    player.setPlaylist(['tears-in-the-rain'])
    await player.play('tears-in-the-rain')
    expect(createdAudios).toHaveLength(1)

    const audio = createdAudios[0]!
    const listener = vi.fn()
    player.subscribe(listener)
    listener.mockClear()

    // Multiple sub-second timeupdate ticks within second 1 should emit ONLY once
    audio.currentTime = 1.1
    audio.emit('timeupdate')
    audio.currentTime = 1.4
    audio.emit('timeupdate')
    audio.currentTime = 1.9
    audio.emit('timeupdate')
    expect(listener).toHaveBeenCalledTimes(1)

    // Advancing to second 2 emits once more
    audio.currentTime = 2.05
    audio.emit('timeupdate')
    expect(listener).toHaveBeenCalledTimes(2)

    player.destroy()
  })
})
