import { t, type Language } from '../utils/i18n'
import { BUNDLED_TRACKS, MUSIC_TRACKS } from '../audio/musicTracks'
import { useMusicPlayer } from '../audio/useMusicPlayer'
import type { MusicRepeat } from '../audio/musicPlayer'
import { isMobileDevice } from '../utils/storage'

interface MusicPanelProps {
  language: Language
  /** 'popover' inside the stage HUD, 'section' inside the settings drawer. */
  variant?: 'popover' | 'section'
  /** Notified when the user toggles playback, so the app can persist the choice. */
  onEnabledChange?: (enabled: boolean) => void
}

const REPEAT_ORDER: MusicRepeat[] = ['off', 'one', 'all']

export function MusicPanel({ language, variant = 'popover', onEnabledChange }: MusicPanelProps) {
  const music = useMusicPlayer()
  const { state, supported, available, progress, error, actions } = music
  const singleTrackMode = isMobileDevice()
  const visibleTracks = singleTrackMode ? BUNDLED_TRACKS : MUSIC_TRACKS

  const repeatLabel = t(language, `music.repeat.${state.repeat}` as 'music.repeat.off')

  const togglePlayback = () => {
    void actions.toggle()
    onEnabledChange?.(!state.playing)
  }

  const cycleRepeat = () => {
    const index = REPEAT_ORDER.indexOf(state.repeat)
    actions.setRepeat(REPEAT_ORDER[(index + 1) % REPEAT_ORDER.length] ?? 'off')
  }

  return (
    <div class={`music-panel ${variant === 'section' ? 'music-panel-section' : ''}`}>
      <div class="music-panel-head">
        <span class="music-panel-title">{t(language, 'music.title')}</span>
        <button
          type="button"
          class={`music-toggle${state.playing ? ' on' : ''}`}
          onClick={togglePlayback}
          aria-pressed={state.playing}
          title={t(language, 'music.enable')}
        >
          <span class="music-toggle-dot" aria-hidden="true" />
          <span>{state.playing ? t(language, 'music.pause') : t(language, 'music.play')}</span>
        </button>
      </div>

      {!supported && <p class="music-note">{t(language, 'music.opusUnsupported')}</p>}

      {supported && (
        <>
          <div class="music-row">
            <span class="music-row-label">{t(language, 'music.volume')}</span>
            <input
              type="range"
              class="music-slider"
              min={0}
              max={1}
              step={0.05}
              value={state.volume}
              onInput={(e) => actions.setVolume(Number((e.target as HTMLInputElement).value))}
            />
            <span class="music-row-value">{Math.round(state.volume * 100)}%</span>
          </div>

          <div class="music-row music-row-buttons">
            {!singleTrackMode && (
              <button
                type="button"
                class={`music-chip${state.shuffle ? ' active' : ''}`}
                onClick={() => actions.setShuffle(!state.shuffle)}
                aria-pressed={state.shuffle}
              >
                🔀 {t(language, 'music.shuffle')}
              </button>
            )}
            <button
              type="button"
              class={`music-chip${state.repeat !== 'off' ? ' active' : ''}`}
              onClick={cycleRepeat}
            >
              {state.repeat === 'one' ? '🔂' : '🔁'} {repeatLabel}
            </button>
          </div>

          <div class="music-list">
            {visibleTracks.map((track) => {
              const isAvailable = Boolean(available[track.id])
              const isCurrent = state.trackId === track.id
              const ratio = progress[track.id]
              const downloading = typeof ratio === 'number'

              return (
                <div key={track.id} class={`music-track${isCurrent ? ' current' : ''}`}>
                  <button
                    type="button"
                    class="music-track-main"
                    disabled={!isAvailable}
                    onClick={() => void actions.select(track.id)}
                  >
                    <span class="music-track-icon" aria-hidden="true">
                      {isCurrent && state.playing ? '🎵' : '♪'}
                    </span>
                    <span class="music-track-body">
                      <span class="music-track-title">{track.title}</span>
                      <span class="music-track-meta">
                        {track.bundled
                          ? t(language, 'music.bundled')
                          : isAvailable
                            ? t(language, 'music.downloaded')
                            : t(language, 'music.unavailable')}
                      </span>
                    </span>
                  </button>

                  {!track.bundled &&
                    (isAvailable ? (
                      <button
                        type="button"
                        class="music-track-action"
                        onClick={() => void actions.remove(track.id)}
                        title={t(language, 'music.remove')}
                      >
                        ✕
                      </button>
                    ) : (
                      <button
                        type="button"
                        class="music-track-action"
                        disabled={downloading}
                        onClick={() => void actions.download(track.id)}
                        title={t(language, 'music.download')}
                      >
                        {downloading ? `${Math.round(ratio * 100)}%` : '↓'}
                      </button>
                    ))}
                </div>
              )
            })}
          </div>

          {error && (
            <p class="music-note" role="alert">
              {t(
                language,
                error === 'download' ? 'music.error.download' : 'music.error.playback',
              )}
            </p>
          )}
          <p class="music-credit">
            {t(language, 'music.credit')} · <a href="https://treblo.com" target="_blank" rel="noreferrer noopener">treblo.com</a>
          </p>
        </>
      )}
    </div>
  )
}
