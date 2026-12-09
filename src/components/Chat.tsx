import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { PlaybackState } from '../audio/audioPlayback'
import type { DbMessage } from '../db/database'
import { t, type Language } from '../utils/i18n'
import { MessageBubble } from './MessageBubble'
import {
  computeNextAutoScroll,
  isTouchDrag,
  mergeScrollIntent,
  shouldRunScheduledScroll,
  type ScrollIntent,
} from './chatScroll'
import { canRegenerateMessageAt } from './messageActions'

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
  onRegenerateMessage: (messageId: string) => void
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
  onRegenerateMessage,
}: ChatProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const scrollSettleRafRef = useRef<number | null>(null)
  const nearBottomRef = useRef(true)
  /** True while the finger is actually dragging the conversation (not just resting on it). */
  const userDraggingRef = useRef(false)
  const touchStartYRef = useRef(0)
  /** Pending scroll request: 'force' wins over 'follow' and is never dropped. */
  const pendingIntentRef = useRef<ScrollIntent>('none')
  const lastScrollTopRef = useRef(0)
  const prevLastMessageIdRef = useRef<string | undefined>(undefined)
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MESSAGES)
  const lastConvIdRef = useRef<string | undefined>(undefined)

  const hiddenCount = Math.max(0, messages.length - visibleLimit)
  const visibleMessages = useMemo(
    () => (hiddenCount > 0 ? messages.slice(hiddenCount) : messages),
    [hiddenCount, messages],
  )

  const { followBottom, forceScrollToBottom, cancelScheduledScroll } = useMemo(() => {
    const cancel = () => {
      pendingIntentRef.current = 'none'
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
      if (scrollSettleRafRef.current !== null) {
        cancelAnimationFrame(scrollSettleRafRef.current)
        scrollSettleRafRef.current = null
      }
    }

    const toBottomNow = (el: HTMLDivElement) => {
      el.scrollTop = el.scrollHeight
      lastScrollTopRef.current = el.scrollTop
    }

    const schedule = (intent: ScrollIntent) => {
      if (intent === 'force') {
        // The user just sent a message: the bottom must be shown no matter what,
        // so this re-attaches the follow and upgrades any pending scroll.
        nearBottomRef.current = true
        pendingIntentRef.current = 'force'
      } else {
        if (!nearBottomRef.current || userDraggingRef.current) return
        pendingIntentRef.current = mergeScrollIntent(pendingIntentRef.current, 'follow')
      }
      if (scrollRafRef.current !== null) return
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null
        const runIntent = pendingIntentRef.current
        pendingIntentRef.current = 'none'
        if (!shouldRunScheduledScroll(runIntent, nearBottomRef.current, userDraggingRef.current)) {
          return
        }
        const el = scrollRef.current
        if (!el) return
        toBottomNow(el)
        if (scrollSettleRafRef.current !== null) {
          cancelAnimationFrame(scrollSettleRafRef.current)
        }
        scrollSettleRafRef.current = requestAnimationFrame(() => {
          scrollSettleRafRef.current = null
          if (!nearBottomRef.current || userDraggingRef.current) return
          const current = scrollRef.current
          if (current) toBottomNow(current)
        })
      })
    }

    return {
      followBottom: () => schedule('follow'),
      forceScrollToBottom: () => schedule('force'),
      cancelScheduledScroll: cancel,
    }
  }, [])

  const currentConvId = messages[0]?.conversationId
  useEffect(() => {
    if (currentConvId !== lastConvIdRef.current) {
      lastConvIdRef.current = currentConvId
      setVisibleLimit(INITIAL_VISIBLE_MESSAGES)
      nearBottomRef.current = true
      forceScrollToBottom()
    }
  }, [currentConvId, forceScrollToBottom])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    lastScrollTopRef.current = el.scrollTop

    const onScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      const nextAutoScroll = computeNextAutoScroll({
        currentAutoScroll: nearBottomRef.current,
        scrollTop: el.scrollTop,
        prevScrollTop: lastScrollTopRef.current,
        distanceFromBottom,
      })
      lastScrollTopRef.current = el.scrollTop
      nearBottomRef.current = nextAutoScroll
      if (!nextAutoScroll) {
        cancelScheduledScroll()
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      touchStartYRef.current = e.touches[0]?.clientY ?? 0
      userDraggingRef.current = false
    }

    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY
      if (y === undefined) return
      if (isTouchDrag(touchStartYRef.current, y)) {
        userDraggingRef.current = true
      }
    }

    const onTouchEnd = () => {
      userDraggingRef.current = false
    }

    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: true })
    // Bound on the window: a finger released outside the chat (e.g. on the input
    // bar) must still clear the drag flag, otherwise the follow stays dead.
    window.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    window.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true })

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (nearBottomRef.current && !userDraggingRef.current) {
          followBottom()
        }
      })
      ro.observe(el)
    }

    // Any content growth inside the chat (streamed tokens, a bubble that swaps
    // the streaming placeholder, an expanded transcript) must keep the view on
    // the bottom, not only the token callback.
    let mo: MutationObserver | null = null
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(() => {
        if (nearBottomRef.current && !userDraggingRef.current) {
          followBottom()
        }
      })
      mo.observe(el, { childList: true, subtree: true, characterData: true })
    }

    return () => {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd, { capture: true })
      window.removeEventListener('touchcancel', onTouchEnd, { capture: true })
      ro?.disconnect()
      mo?.disconnect()
      cancelScheduledScroll()
    }
  }, [cancelScheduledScroll, followBottom])

  const lastMessage = messages[messages.length - 1]
  const lastMessageId = lastMessage?.id
  const lastMessageRole = lastMessage?.role
  useEffect(() => {
    const isNewUserMessage =
      lastMessageId !== undefined &&
      lastMessageId !== prevLastMessageIdRef.current &&
      lastMessageRole === 'user'
    prevLastMessageIdRef.current = lastMessageId
    if (isNewUserMessage) {
      forceScrollToBottom()
    } else {
      followBottom()
    }
  }, [lastMessageId, lastMessageRole, generationPhase, followBottom, forceScrollToBottom])

  const handleLoadEarlier = () => {
    const el = scrollRef.current
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    nearBottomRef.current = false
    cancelScheduledScroll()
    setVisibleLimit((prev) => prev + LOAD_MORE_STEP)
    if (el) {
      requestAnimationFrame(() => {
        const delta = el.scrollHeight - prevHeight
        el.scrollTop = prevTop + delta
        lastScrollTopRef.current = el.scrollTop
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

      {visibleMessages.map((m, visibleIdx) => {
        const idx = hiddenCount + visibleIdx
        const busy = generationPhase !== 'idle'
        return (
          <MessageBubble
            key={m.id}
            message={m}
            playback={playback.activeMessageId === m.id ? playback : IDLE_PLAYBACK}
            showTranscriptDefault={showTranscriptDefault}
            language={language}
            onTogglePlay={onTogglePlay}
            onSeek={onSeek}
            onDelete={onDeleteMessage}
            onRegenerate={onRegenerateMessage}
            canRegenerate={canRegenerateMessageAt(messages, idx, busy)}
          />
        )
      })}

      <StreamingReplySlot
        channel={streamingChannel}
        generationPhase={generationPhase}
        language={language}
        onContentGrowth={followBottom}
      />
    </div>
  )
})
