import { useEffect, useState } from 'preact/hooks'
import { getMusicPlayer, type MusicRepeat, type MusicState } from './musicPlayer'
import { BUNDLED_TRACKS, MUSIC_TRACKS, findTrack, isOpusSupported } from './musicTracks'
import { downloadTrack, removeTrack, refreshAvailability } from './musicCache'
import { isMobileDevice } from '../utils/storage'

export interface MusicUiSnapshot {
  state: MusicState
  supported: boolean
  /** trackId -> playable right now (bundled or already downloaded) */
  available: Record<string, boolean>
  /** trackId -> download progress 0..1 */
  progress: Record<string, number>
  error: string | null
}

const player = getMusicPlayer()

let snapshot: MusicUiSnapshot = {
  state: player.getState(),
  supported: isOpusSupported(),
  available: {},
  progress: {},
  error: null,
}

const listeners = new Set<() => void>()
let playerWired = false
let initialized = false

function patch(next: Partial<MusicUiSnapshot>): void {
  snapshot = { ...snapshot, ...next }
  for (const listener of listeners) listener()
}

function ensureWired(): void {
  if (!playerWired) {
    playerWired = true
    player.subscribe((state) => {
      patch({ state })
    })
  }
  if (!initialized) {
    initialized = true
    void refresh()
  }
}

function playableIds(available: Record<string, boolean>): string[] {
  const catalog = isMobileDevice() ? BUNDLED_TRACKS : MUSIC_TRACKS
  return catalog.filter((track) => available[track.id]).map((track) => track.id)
}

async function refresh(): Promise<void> {
  // On mobile keep only the single offline bundled track (zero Cache API probes or optional downloads)
  if (isMobileDevice()) {
    const available: Record<string, boolean> = Object.fromEntries(
      BUNDLED_TRACKS.map((t) => [t.id, true] as const),
    )
    patch({ available })
    player.setPlaylist(playableIds(available))
    return
  }
  const available = await refreshAvailability()
  patch({ available })
  player.setPlaylist(playableIds(available))
}

async function play(trackId?: string): Promise<void> {
  try {
    if (trackId) {
      const track = findTrack(trackId)
      if (!track) return
      if (!snapshot.available[trackId]) {
        await download(trackId)
        if (!snapshot.available[trackId]) return
      }
      await player.play(trackId)
    } else {
      if (player.getState().playlist.length === 0) await refresh()
      await player.play()
    }
    patch({ error: null })
  } catch {
    patch({ error: 'playback' })
  }
}

function pause(): void {
  player.pause()
}

async function toggle(): Promise<void> {
  if (player.getState().playing) {
    pause()
  } else {
    await play()
  }
}

async function next(): Promise<void> {
  await player.next()
}

async function previous(): Promise<void> {
  await player.previous()
}

async function select(trackId: string): Promise<void> {
  await play(trackId)
}

function setVolume(volume: number): void {
  player.setVolume(volume)
}

function setShuffle(shuffle: boolean): void {
  player.setShuffle(shuffle)
}

function setRepeat(repeat: MusicRepeat): void {
  player.setRepeat(repeat)
}

async function download(trackId: string): Promise<void> {
  const track = findTrack(trackId)
  if (!track) return
  try {
    patch({ error: null, progress: { ...snapshot.progress, [trackId]: 0 } })
    await downloadTrack(track, (ratio) => {
      patch({ progress: { ...snapshot.progress, [trackId]: ratio } })
    })
    const progress = { ...snapshot.progress }
    delete progress[trackId]
    patch({ progress })
    await refresh()
  } catch {
    const progress = { ...snapshot.progress }
    delete progress[trackId]
    patch({ progress, error: 'download' })
  }
}

async function remove(trackId: string): Promise<void> {
  const track = findTrack(trackId)
  if (!track) return
  await removeTrack(track)
  await refresh()
}

/**
 * Shared React-style hook over the app-wide music player.
 * Every consumer (stage HUD, mini player, settings drawer) observes the same state.
 */
export const musicActions = {
  play,
  pause,
  toggle,
  next,
  previous,
  select,
  setVolume,
  setShuffle,
  setRepeat,
  download,
  remove,
  refresh,
}

export function useMusicPlayer() {
  const [snap, setSnap] = useState<MusicUiSnapshot>(snapshot)

  useEffect(() => {
    ensureWired()
    const update = () => setSnap({ ...snapshot })
    listeners.add(update)
    update()
    return () => {
      listeners.delete(update)
    }
  }, [])

  return {
    ...snap,
    actions: musicActions,
  }
}

/**
 * Lightweight boolean hook that ONLY re-renders when playback starts or pauses
 * (ignoring 1 Hz `timeupdate` ticks), ideal for the muted/active audio button on the stage.
 */
export function useMusicPlaying(): boolean {
  const [playing, setPlaying] = useState(() => player.getState().playing)

  useEffect(() => {
    return player.subscribe((state) => {
      setPlaying((prev) => (prev === state.playing ? prev : state.playing))
    })
  }, [])

  return playing
}

export type MusicActions = typeof musicActions
