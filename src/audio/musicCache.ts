import { findTrack, MUSIC_TRACKS, type MusicTrack } from './musicTracks'

/**
 * On-demand storage for the optional tracks of the music pack.
 *
 * Downloaded tracks are kept in the Cache API (same origin, same security context
 * as the service worker) so they stay available offline and are never re-downloaded.
 * The bundled track needs no cache at all: it is already part of the app shell.
 */

const MUSIC_CACHE = 'pocket-luna-music-v1'

export type DownloadPhase = 'idle' | 'downloading' | 'done' | 'error'

export interface DownloadState {
  id: string
  phase: DownloadPhase
  /** 0..1 */
  ratio: number
  error?: string
}

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined'
}

function musicCache(): Promise<Cache | null> | null {
  if (!cacheAvailable()) return null
  return caches.open(MUSIC_CACHE).catch(() => null)
}

/** True when the track can be played right now (bundled, or already downloaded). */
export async function isTrackAvailable(track: MusicTrack): Promise<boolean> {
  if (track.bundled) return true
  if (!cacheAvailable()) return false
  try {
    const cache = await caches.open(MUSIC_CACHE)
    const hit = await cache.match(track.url)
    return Boolean(hit)
  } catch {
    return false
  }
}

/** Ids of every optional track already present in the music cache. */
export async function listCachedTrackIds(): Promise<string[]> {
  if (!cacheAvailable()) return []
  try {
    const cache = await caches.open(MUSIC_CACHE)
    const keys = await cache.keys()
    const cachedUrls = new Set(keys.map((req) => req.url))
    return MUSIC_TRACKS.filter((t) => cachedUrls.has(new URL(t.url, location.origin).href)).map(
      (t) => t.id,
    )
  } catch {
    return []
  }
}

/**
 * Downloads a track into the music cache, reporting progress.
 * Resolves when the file is fully stored; rejects on network or storage errors.
 */
export async function downloadTrack(
  track: MusicTrack,
  onProgress?: (ratio: number) => void,
): Promise<void> {
  const cache = await musicCache()
  if (!cache) throw new Error('Cache storage unavailable')

  const res = await fetch(track.url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const contentType = res.headers.get('content-type') ?? 'audio/ogg'
  const total = Number(res.headers.get('content-length')) || track.bytes

  let blob: Blob
  if (res.body) {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        loaded += value.byteLength
        if (total > 0) onProgress?.(Math.min(1, loaded / total))
      }
    }
    blob = new Blob(chunks as BlobPart[], { type: contentType })
  } else {
    blob = await res.blob()
    onProgress?.(1)
  }

  await cache.put(
    track.url,
    new Response(blob, { headers: { 'Content-Type': contentType } }),
  )
  onProgress?.(1)
}

/** Removes a downloaded track from the music cache. */
export async function removeTrack(track: MusicTrack): Promise<void> {
  if (track.bundled) return
  if (!cacheAvailable()) return
  try {
    const cache = await caches.open(MUSIC_CACHE)
    await cache.delete(track.url)
  } catch {
    // Ignore storage errors: the track simply stays cached
  }
}

/** Resolves the playable source for a track (cache first, then the network). */
export async function resolveTrackSource(track: MusicTrack): Promise<string | null> {
  if (track.bundled) return track.url
  if (cacheAvailable()) {
    try {
      const cache = await caches.open(MUSIC_CACHE)
      const hit = await cache.match(track.url)
      if (hit) {
        const blob = await hit.blob()
        return URL.createObjectURL(blob)
      }
    } catch {
      // Fall through to the network
    }
  }
  return null
}

/** Convenience helper used by the UI to refresh the "downloaded" state. */
export async function refreshAvailability(): Promise<Record<string, boolean>> {
  const entries = await Promise.all(
    MUSIC_TRACKS.map(async (track) => [track.id, await isTrackAvailable(track)] as const),
  )
  return Object.fromEntries(entries)
}

/** Looks up a track by id (kept here so the UI only imports from this module). */
export function getTrack(id: string): MusicTrack | null {
  return findTrack(id)
}
