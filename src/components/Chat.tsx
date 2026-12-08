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

export type GenerationPhase = 'idle' | 'compressing' | 'thinking' | 'audio'

/**
 * Tiny external store for streamed reply text so 10–15 Hz token chunks NEVER re-render
 * `App`, `Header`, `CharacterCanvas`, `InputBar`, or historical `<MessageBubble>` rows.
 */
export class StreamingTextChannel {
  private text = ''
  private listeners = new Set<(text: string) => void>()

  get(): string {
    return this.text
  }

  set(next: string): void {
    if (next === this.text) return
    this.text = next
    for (const fn of this.listeners) fn(next)
  }

  subscribe(listener: (text: string) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

interface StreamingSlotProps {
  channel: StreamingTextChannel
  generationPhase: GenerationPhase
  language: Language
  onContentGrowth: () => void
}

const StreamingReplySlot = memo(function StreamingReplySlot({
  channel,
  generationPhase,
  language,
  onContentGrowth,
}: StreamingSlotProps) {
  const [text, setText] = useState(() => channel.get())

  useEffect(() => {
    setText(channel.get())
    return channel.subscribe((next) => {
      setText(next)
      onContentGrowth()
    })
  }, [channel, onContentGrowth])

  if (text) {
    return (
      <div class="msg-row assistant">
        <div class="msg-bubble">{text} ▍</div>
      </div>
    )
  }

  if (generationPhase === 'compressing') {
    return (
      <div class="msg-row assistant">
        <div class="msg-bubble audio-prep-bubble" role="status">
          🗜️ {t(language, 'chat.compressingContext')}
        </div>
      </div>
    )
  }

  if (generationPhase === 'thinking') {
    return (
      <div class="msg-row assistant">
        <div class="msg-bubble typing-bubble" aria-label={t(language, 'status.thinking')}>
          <span class="typing-dots">•••</span>
        </div>
      </div>
    )
  }

  if (generationPhase === 'audio') {
    return (
      <div class="msg-row assistant">
        <div class="msg-bubble audio-prep-bubble">
          🎙️ {t(language, 'chat.generatingAudio')}
        </div>
      </div>
    )
  }

  return null
})

interface ChatProps {
  messages: DbMessage[]
  streamingChannel: StreamingTextChannel
  generationPhase: GenerationPhase
  playback: PlaybackState
  showTranscriptDefault: boolean
  isAnonymousChat: boolean
  language: Language
  onTogglePlay: (messageId: string) => void
  onSeek: (messageId: string, seconds: number) => void
  onDeleteMessage: (messageId: string) => void
}

export const Chat = memo(function Chat({
  messages,
  streamingChannel,
  generationPhase,
  playback,
  showTranscriptDefault,
  isAnonymousChat,
  language,
  onTogglePlay,
  onSeek,
  onDeleteMessage,
}: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const scrollSettleRafRef = useRef<number | null>(null)
  const nearBottomRef = useRef(true)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MESSAGES)
  const lastConvIdRef = useRef<string | undefined>(undefined)

  const currentConvId = messages[0]?.conversationId
  useEffect(() => {
    if (currentConvId !== lastConvIdRef.current) {
      lastConvIdRef.current = currentConvId
      setVisibleLimit(INITIAL_VISIBLE_MESSAGES)
      nearBottomRef.current = true
    }
  }, [currentConvId])

  const hiddenCount = Math.max(0, messages.length - visibleLimit)
  const visibleMessages = useMemo(
    () => (hiddenCount > 0 ? messages.slice(hiddenCount) : messages),
    [hiddenCount, messages],
  )

  const scheduleScrollToBottom = useMemo(
    () => () => {
      nearBottomRef.current = true
      if (scrollRafRef.current !== null) return
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null
        const el = scrollRef.current
        if (!el) return
        el.scrollTop = el.scrollHeight
        if (scrollSettleRafRef.current !== null) {
          cancelAnimationFrame(scrollSettleRafRef.current)
        }
        scrollSettleRafRef.current = requestAnimationFrame(() => {
          scrollSettleRafRef.current = null
          const current = scrollRef.current
          if (current) current.scrollTop = current.scrollHeight
        })
      })
    },
    [],
  )

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      nearBottomRef.current = distanceFromBottom <= 72
    }
    el.addEventListener('scroll', onScroll, { passive: true })

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (nearBottomRef.current) {
          el.scrollTop = el.scrollHeight
        }
      })
      ro.observe(el)
    }

    return () => {
      el.removeEventListener('scroll', onScroll)
      ro?.disconnect()
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
      }
      if (scrollSettleRafRef.current !== null) {
        cancelAnimationFrame(scrollSettleRafRef.current)
      }
    }
  }, [])

  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => {
    scheduleScrollToBottom()
  }, [lastMessageId, generationPhase, scheduleScrollToBottom])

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

      {messages.length === 0 && generationPhase === 'idle' && (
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
          onDelete={onDeleteMessage}
        />
      ))}

      <StreamingReplySlot
        channel={streamingChannel}
        generationPhase={generationPhase}
        language={language}
        onContentGrowth={scheduleScrollToBottom}
      />
    </div>
  )
})
