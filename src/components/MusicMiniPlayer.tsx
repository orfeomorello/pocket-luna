import { memo } from 'preact/compat'
import { t, type Language } from '../utils/i18n'
import { findTrack } from '../audio/musicTracks'
import { useMusicPlayer } from '../audio/useMusicPlayer'

interface MusicMiniPlayerProps {
  language: Language
  /** Hidden while the full music panel is open, to avoid overlapping it. */
  hidden?: boolean
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

/** Compact floating player shown over the stage while the music pack is playing. */
export const MusicMiniPlayer = memo(function MusicMiniPlayer({ language, hidden = false }: MusicMiniPlayerProps) {
  const { state, actions } = useMusicPlayer()
  const track = findTrack(state.trackId)
  if (!track || hidden) return null

  const ratio = state.durationSec > 0 ? Math.min(1, state.positionSec / state.durationSec) : 0
  const hasMultipleTracks = state.playlist.length > 1

  return (
    <div
      class="music-mini"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        class="music-mini-btn"
        onClick={() => void actions.toggle()}
        aria-label={state.playing ? t(language, 'music.pause') : t(language, 'music.play')}
        title={state.playing ? t(language, 'music.pause') : t(language, 'music.play')}
      >
        {state.playing ? '⏸' : '▶'}
      </button>

      <div class="music-mini-body">
        <span class="music-mini-title">{track.title}</span>
        <span class="music-mini-time">
          {formatTime(state.positionSec)} / {formatTime(state.durationSec)}
        </span>
        <span class="music-mini-progress" aria-hidden="true">
          <span class="music-mini-progress-fill" style={{ width: `${ratio * 100}%` }} />
        </span>
      </div>

      {hasMultipleTracks && (
        <button
          type="button"
          class="music-mini-btn"
          onClick={() => void actions.next()}
          aria-label={t(language, 'music.next')}
          title={t(language, 'music.next')}
        >
          ⏭
        </button>
      )}
    </div>
  )
})
