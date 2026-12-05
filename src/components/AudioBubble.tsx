import { memo } from 'preact/compat'
import { useRef, useState } from 'preact/hooks'
import type { PlaybackState } from '../audio/audioPlayback'
import { t, type Language } from '../utils/i18n'

const DEFAULT_WAVEFORM: number[] = Array.from({ length: 30 }, () => 0.35)

interface AudioBubbleProps {
  messageId: string
  waveform?: number[]
  duration?: number
  transcript?: string
  showTranscriptDefault: boolean
  playback: PlaybackState
  language: Language
  onTogglePlay: (messageId: string) => void
  onSeek: (messageId: string, seconds: number) => void
}

function formatMmSs(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const AudioBubble = memo(function AudioBubble(props: AudioBubbleProps) {
  const {
    messageId,
    waveform = DEFAULT_WAVEFORM,
    duration = 0,
    transcript,
    showTranscriptDefault,
    playback,
    language,
    onTogglePlay,
    onSeek,
  } = props

  const [expanded, setExpanded] = useState(showTranscriptDefault)
  const [listened, setListened] = useState(false)
  const [scrubRatio, setScrubRatio] = useState<number | null>(null)
  const draggingRef = useRef(false)
  const trackRef = useRef<HTMLDivElement | null>(null)

  const isThisActive = playback.activeMessageId === messageId
  const isPlaying = isThisActive && playback.isPlaying
  const totalDur = isThisActive && playback.duration > 0 ? playback.duration : duration
  const liveCurrent = isThisActive ? playback.currentTime : 0
  const liveRatio = totalDur > 0 ? Math.max(0, Math.min(1, liveCurrent / totalDur)) : 0
  const progressRatio = scrubRatio !== null ? scrubRatio : liveRatio
  const displayedTime =
    scrubRatio !== null
      ? scrubRatio * totalDur
      : isThisActive
        ? liveCurrent
        : totalDur

  const ratioFromClientX = (clientX: number): number => {
    const el = trackRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
  }

  const handlePlayClick = () => {
    setListened(true)
    onTogglePlay(messageId)
  }

  const handlePointerDown = (e: PointerEvent) => {
    if (totalDur <= 0) return
    draggingRef.current = true
    setListened(true)
    const target = e.currentTarget as HTMLDivElement
    try {
      target.setPointerCapture(e.pointerId)
    } catch {
      // Ignore pointer capture errors
    }
    setScrubRatio(ratioFromClientX(e.clientX))
  }

  const handlePointerMove = (e: PointerEvent) => {
    if (!draggingRef.current) return
    setScrubRatio(ratioFromClientX(e.clientX))
  }

  const commitScrub = (clientX: number, pointerId?: number, target?: HTMLDivElement | null) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    if (target && pointerId !== undefined) {
      try {
        target.releasePointerCapture(pointerId)
      } catch {
        // Ignore release errors
      }
    }
    const r = ratioFromClientX(clientX)
    setScrubRatio(null)
    if (totalDur > 0) {
      onSeek(messageId, r * totalDur)
    }
  }

  return (
    <div class={`audio-bubble${isPlaying ? ' playing' : ''}`}>
      <div class="audio-controls">
        <button
          type="button"
          class="audio-play-btn"
          onClick={handlePlayClick}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? '❚❚' : '▶'}
        </button>

        <div
          ref={trackRef}
          class="audio-wave-wrap"
          role="slider"
          aria-label="Audio progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDur)}
          aria-valuenow={Math.round(displayedTime)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => commitScrub(e.clientX, e.pointerId, e.currentTarget as HTMLDivElement)}
          onPointerCancel={() => {
            draggingRef.current = false
            setScrubRatio(null)
          }}
        >
          <div class="audio-bars">
            {waveform.map((amp, idx) => {
              const barPos = (idx + 0.5) / Math.max(1, waveform.length)
              const played = (isThisActive || scrubRatio !== null) && barPos <= progressRatio
              return (
                <span
                  key={idx}
                  class={`audio-bar${played ? ' played' : ''}`}
                  style={{ height: `${Math.round(Math.max(0.18, amp) * 100)}%` }}
                />
              )
            })}
          </div>
          <span
            class={`audio-playhead${isThisActive || scrubRatio !== null ? ' active' : ''}`}
            style={{ left: `${(progressRatio * 100).toFixed(2)}%` }}
          />
        </div>
      </div>

      <div class="audio-footer">
        <span>
          {formatMmSs(displayedTime)}
          {!listened && !isThisActive && <span class="audio-dot" title="Non ascoltato" />}
        </span>

        {transcript && (
          <button
            type="button"
            class="transcript-toggle"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? t(language, 'chat.transcriptHide') : t(language, 'chat.transcriptShow')}
          </button>
        )}
      </div>

      {expanded && transcript && <div style={{ fontSize: '0.8rem', opacity: 0.9 }}>{transcript}</div>}
    </div>
  )
})
