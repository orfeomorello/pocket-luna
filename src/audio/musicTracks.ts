/**
 * Catalogue of the optional AI music pack ("Pocket Luna — Treblo Pack").
 *
 * One track ships inside the app bundle (`bundled: true`) and is precached by the
 * service worker, so it is always playable offline with zero extra downloads.
 * The remaining tracks are optional: they live under `/music/optional/` on the
 * same host and are fetched on demand into the Cache API the first time the user
 * asks for them.
 *
 * All tracks were generated with Treblo (https://treblo.com) and are redistributed
 * under the Treblo output terms. See the "Music Credits" section of the README.
 */

export interface MusicTrack {
  id: string
  title: string
  /** Same-origin URL the track is fetched from. */
  url: string
  /** True when the file ships inside the app bundle (no download required). */
  bundled: boolean
  /** Exact file size in bytes, used for download progress and UI hints. */
  bytes: number
  /** Duration in seconds (decoded length). */
  durationSec: number
}

export const MUSIC_TRACKS: MusicTrack[] = [
  {
    id: 'tears-in-the-rain',
    title: 'Tears in the Rain',
    url: '/music/tears-in-the-rain.opus',
    bundled: true,
    bytes: 1523018,
    durationSec: 172.8,
  },
  {
    id: 'after-the-storm',
    title: 'After the Storm',
    url: '/music/optional/after-the-storm.opus',
    bundled: false,
    bytes: 1379344,
    durationSec: 159.9,
  },
  {
    id: 'glass-bells-in-the-rain',
    title: 'Glass Bells in the Rain',
    url: '/music/optional/glass-bells-in-the-rain.opus',
    bundled: false,
    bytes: 1149796,
    durationSec: 139.0,
  },
  {
    id: 'tender-echoes',
    title: 'Tender Echoes',
    url: '/music/optional/tender-echoes.opus',
    bundled: false,
    bytes: 1596570,
    durationSec: 183.6,
  },
  {
    id: 'unspoken',
    title: 'Unspoken',
    url: '/music/optional/unspoken.opus',
    bundled: false,
    bytes: 1786422,
    durationSec: 195.1,
  },
]

export const BUNDLED_TRACKS = MUSIC_TRACKS.filter((t) => t.bundled)
export const OPTIONAL_TRACKS = MUSIC_TRACKS.filter((t) => !t.bundled)

export function findTrack(id: string | null | undefined): MusicTrack | null {
  if (!id) return null
  return MUSIC_TRACKS.find((t) => t.id === id) ?? null
}

/**
 * True when the browser can decode Ogg Opus in a media element.
 * Safari only gained Ogg Opus support in 18.4 / iOS 18.4, so the optional pack is
 * hidden there and the app silently falls back to the procedural ambient engine.
 */
export function isOpusSupported(): boolean {
  if (typeof document === 'undefined') return false
  try {
    const audio = document.createElement('audio')
    return audio.canPlayType('audio/ogg; codecs="opus"') !== ''
  } catch {
    return false
  }
}
