import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { PlaybackState } from '../audio/audioPlayback'
import type { DbMessage } from '../db/database'
import { t, type Language } from '../utils/i18n'
import { MessageBubble } from './MessageBubble'

const INITIAL_VISIBLE_MESSAGES = 40
const LOAD_MORE_STEP = 40

/** Shared immutable idle playback object so non-playing bubbles never re-render at 30 FPS. */
const IDLE_PLAYBACK: PlaybackState = {
  activeMessageId: null,
  isPlaying: false,
  currentTime: 0,
  duration: 0,
}

interface ChatProps {
  messages: DbMessage[]
  streamingText: string
  generationPhase: 'idle' | 'thinking' | 'audio'
  playback: PlaybackState
  showTranscriptDefault: boolean
  isAnonymousChat: boolean
  language: Language
  onTogglePlay: (messageId: string) => void
  onSeek: (messageId: string, seconds: number) => void
}

export const Chat = memo(function Chat({
  messages,
  streamingText,
  generationPhase,
  playback,
  showTranscriptDefault,
  isAnonymousChat,
  language,
  onTogglePlay,
  onSeek,
}: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MESSAGES)
  const lastConvIdRef = useRef<string | undefined>(undefined)

  const currentConvId = messages[0]?.conversationId
  useEffect(() => {
    if (currentConvId !== lastConvIdRef.current) {
      lastConvIdRef.current = currentConvId
      setVisibleLimit(INITIAL_VISIBLE_MESSAGES)
    }
  }, [currentConvId])

  const hiddenCount = Math.max(0, messages.length - visibleLimit)
  const visibleMessages = useMemo(
    () => (hiddenCount > 0 ? messages.slice(hiddenCount) : messages),
    [hiddenCount, messages],
  )

  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [lastMessageId, streamingText, generationPhase])

  const handleLoadEarlier = () => {
    const el = scrollRef.current
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    setVisibleLimit((prev) => prev + LOAD_MORE_STEP)
    if (el) {
      requestAnimationFrame(() => {
        const delta = el.scrollHeight - prevHeight
        el.scrollTop = prevTop + delta
      })
    }
  }

  return (
    <div ref={scrollRef} class="chat-scroll" aria-live="polite">
      {isAnonymousChat && (
        <div class="anon-banner" role="status">
          {t(language, 'chat.anonymousBanner')}
        </div>
      )}

      {hiddenCount > 0 && (
        <div class="chat-load-more-wrap">
          <button type="button" class="pill-btn chat-load-more-btn" onClick={handleLoadEarlier}>
            {t(language, 'chat.loadEarlier', { count: hiddenCount })}
          </button>
        </div>
      )}

      {messages.length === 0 && !streamingText && (
        <div class="msg-meta" style={{ textAlign: 'center', marginTop: '16px' }}>
          {t(language, 'chat.empty')}
        </div>
      )}

      {visibleMessages.map((m) => (
        <MessageBubble
          key={m.id}
          message={m}
          playback={playback.activeMessageId === m.id ? playback : IDLE_PLAYBACK}
          showTranscriptDefault={showTranscriptDefault}
          language={language}
          onTogglePlay={onTogglePlay}
          onSeek={onSeek}
        />
      ))}

      {streamingText && (
        <div class="msg-row assistant">
          <div class="msg-bubble">{streamingText} ▍</div>
        </div>
      )}

      {generationPhase === 'thinking' && !streamingText && (
        <div class="msg-row assistant">
          <div class="msg-bubble typing-bubble" aria-label={t(language, 'status.thinking')}>
            <span class="typing-dots">•••</span>
          </div>
        </div>
      )}

      {generationPhase === 'audio' && (
        <div class="msg-row assistant">
          <div class="msg-bubble audio-prep-bubble">
            🎙️ {t(language, 'chat.generatingAudio')}
          </div>
        </div>
      )}
    </div>
  )
})
