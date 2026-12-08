import { createPortal, memo } from 'preact/compat'
import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { PlaybackState } from '../audio/audioPlayback'
import type { DbMessage } from '../db/database'
import { t, type Language } from '../utils/i18n'
import { AudioBubble } from './AudioBubble'

interface MessageBubbleProps {
  message: DbMessage
  playback: PlaybackState
  showTranscriptDefault: boolean
  language: Language
  onTogglePlay: (messageId: string) => void
  onSeek: (messageId: string, seconds: number) => void
  onDelete: (messageId: string) => void
  onRegenerate?: (messageId: string) => void
  canRegenerate?: boolean
}

interface MenuPosition {
  left: number
  top: number
  placement: 'above' | 'below'
}

const MENU_WIDTH = 168
const LONG_PRESS_MS = 420

const TIME_FORMATTERS: Record<Language, Intl.DateTimeFormat> = {
  it: new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }),
  en: new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' }),
  ja: new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' }),
}

function downloadPhoto(dataUrl: string, filename: string): void {
  const safeName = filename.trim() || 'companion-photo.jpg'
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = safeName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback below for insecure/HTTP LAN contexts or restricted clipboard permissions
  }

  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.top = '-9999px'
    textarea.style.left = '-9999px'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

export const MessageBubble = memo(function MessageBubble({
  message,
  playback,
  showTranscriptDefault,
  language,
  onTogglePlay,
  onSeek,
  onDelete,
  onRegenerate,
  canRegenerate = false,
}: MessageBubbleProps) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [pressing, setPressing] = useState(false)
  const [copied, setCopied] = useState(false)

  const bubbleRef = useRef<HTMLDivElement>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const suppressTimerRef = useRef<number | null>(null)
  const copiedTimerRef = useRef<number | null>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)
  const menuOpenedAtRef = useRef(0)

  const roleClass = message.role === 'user' ? 'user' : 'assistant'
  const timeLabel = TIME_FORMATTERS[language].format(message.createdAt)
  const images = message.imageDataUrls?.length
    ? message.imageDataUrls
    : message.imageDataUrl
      ? [message.imageDataUrl]
      : []

  const getImageName = (idx: number) =>
    message.imageNames?.[idx] || message.imageName || `photo-${idx + 1}.jpg`

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    pointerStartRef.current = null
    setPressing(false)
  }, [])

  useEffect(() => {
    if (previewIdx === null) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewIdx(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [previewIdx])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
      if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    }
  }, [])

  const openMenu = useCallback(() => {
    clearLongPress()
    menuOpenedAtRef.current = Date.now()
    suppressClickRef.current = true
    if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current)
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
      suppressTimerRef.current = null
    }, 650)

    const itemCount = 2 + (canRegenerate && onRegenerate ? 1 : 0)
    const menuHeight = itemCount * 42 + 12
    const rect = bubbleRef.current?.getBoundingClientRect()
    if (rect) {
      const placement: 'above' | 'below' = rect.top > menuHeight + 24 ? 'above' : 'below'
      const rawTop = placement === 'above' ? rect.top - 8 : rect.bottom + 8
      const top =
        placement === 'below'
          ? Math.min(rawTop, Math.max(12, window.innerHeight - menuHeight - 12))
          : Math.max(menuHeight + 12, rawTop)
      const rawLeft = message.role === 'user' ? rect.right - MENU_WIDTH : rect.left
      const maxLeft = Math.max(10, window.innerWidth - MENU_WIDTH - 10)
      const left = Math.max(10, Math.min(rawLeft, maxLeft))
      setMenuPos({ left, top, placement })
    } else {
      setMenuPos({
        left: Math.max(10, (window.innerWidth - MENU_WIDTH) / 2),
        top: window.innerHeight / 2,
        placement: 'above',
      })
    }

    try {
      window.getSelection()?.removeAllRanges()
    } catch {
      // Ignore selection errors
    }
    try {
      navigator.vibrate?.(10)
    } catch {
      // Ignore when Vibration API is unavailable
    }
    setMenuOpen(true)
  }, [canRegenerate, clearLongPress, message.role, onRegenerate])

  const handleImageClick = (idx: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    setPreviewIdx(idx)
  }

  const canManageMessage = !message.isOnboarding && message.role !== 'system'
  const copyableText = (message.content || message.transcript || '').trim()

  const handleCopy = async () => {
    if (!copyableText) return
    const ok = await copyTextToClipboard(copyableText)
    setMenuOpen(false)
    if (!ok) return
    setCopied(true)
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = window.setTimeout(() => {
      setCopied(false)
      copiedTimerRef.current = null
    }, 1600)
  }

  const previewSrc = previewIdx !== null ? images[previewIdx] ?? null : null
  const previewName = previewIdx !== null ? getImageName(previewIdx) : 'photo.jpg'
  const isCompanionPhoto = message.role === 'assistant' && images.length > 0
  const overlayOpen = Boolean(previewSrc || menuOpen || deleteOpen)

  return (
    <div
      class={`msg-row ${roleClass}${canManageMessage ? ' manageable' : ''}${pressing ? ' pressing' : ''}${previewSrc ? ' lightbox-open' : ''}${overlayOpen ? ' overlay-open' : ''}`}
      onContextMenu={(event) => {
        if (!canManageMessage) return
        event.preventDefault()
        openMenu()
      }}
      onPointerDown={(event) => {
        if (!canManageMessage) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        const target = event.target as HTMLElement | null
        if (target?.closest('button, a, input, textarea, [role="menu"]')) return

        clearLongPress()
        pointerStartRef.current = { x: event.clientX, y: event.clientY }
        setPressing(true)
        longPressTimerRef.current = window.setTimeout(() => {
          openMenu()
        }, LONG_PRESS_MS)
      }}
      onPointerMove={(event) => {
        const start = pointerStartRef.current
        if (!start) return
        if (Math.abs(event.clientX - start.x) > 14 || Math.abs(event.clientY - start.y) > 14) {
          clearLongPress()
        }
      }}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onWheel={clearLongPress}
    >
      <div ref={bubbleRef} class={`msg-bubble${isCompanionPhoto ? ' has-photo' : ''}`}>
        {images.length === 1 && (
          <div class="msg-photo-card">
            <img
              src={images[0]}
              alt={getImageName(0)}
              loading="lazy"
              decoding="async"
              class={`msg-image${isCompanionPhoto ? ' msg-selfie-image' : ''}`}
              title={t(language, 'chat.openPhoto')}
              onClick={() => handleImageClick(0)}
            />
            <button
              type="button"
              class="msg-photo-dl-btn"
              title={t(language, 'chat.downloadPhoto')}
              aria-label={t(language, 'chat.downloadPhoto')}
              onClick={(e) => {
                e.stopPropagation()
                downloadPhoto(images[0]!, getImageName(0))
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v12" />
                <path d="m7 10 5 5 5-5" />
                <path d="M5 21h14" />
              </svg>
            </button>
          </div>
        )}

        {images.length > 1 && (
          <div class="msg-image-grid">
            {images.map((src, idx) => (
              <div key={idx} class="msg-photo-card grid-card">
                <img
                  src={src}
                  alt={getImageName(idx)}
                  loading="lazy"
                  decoding="async"
                  class="msg-image-grid-item"
                  title={t(language, 'chat.openPhoto')}
                  onClick={() => handleImageClick(idx)}
                />
                <button
                  type="button"
                  class="msg-photo-dl-btn compact"
                  title={t(language, 'chat.downloadPhoto')}
                  aria-label={t(language, 'chat.downloadPhoto')}
                  onClick={(e) => {
                    e.stopPropagation()
                    downloadPhoto(src, getImageName(idx))
                  }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3v12" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M5 21h14" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        )}

        {message.content && <div>{message.content}</div>}

        {(message.audioBlobId || message.isVoiceMessage) && (
          <AudioBubble
            messageId={message.id}
            waveform={message.waveform}
            duration={message.audioDuration}
            transcript={message.transcript}
            showTranscriptDefault={showTranscriptDefault}
            playback={playback}
            language={language}
            onTogglePlay={onTogglePlay}
            onSeek={onSeek}
          />
        )}
      </div>

      <div class="msg-meta">
        <span>{timeLabel}</span>
        {copied && <span class="msg-copied-badge">{t(language, 'chat.copiedMessage')}</span>}
      </div>

      {typeof document !== 'undefined' &&
        menuOpen &&
        menuPos &&
        createPortal(
          <div
            class="msg-menu-backdrop"
            onPointerDown={(e) => {
              if (e.target !== e.currentTarget) return
              if (Date.now() - menuOpenedAtRef.current < 150) return
              e.preventDefault()
              e.stopPropagation()
              setMenuOpen(false)
            }}
            onClick={(e) => {
              e.stopPropagation()
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
            }}
          >
            <div
              class={`msg-actions-menu${menuPos.placement === 'below' ? ' below' : ''}`}
              role="menu"
              aria-label={t(language, 'chat.messageActions')}
              style={{
                left: `${menuPos.left}px`,
                top: `${menuPos.top}px`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {canRegenerate && onRegenerate && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onRegenerate(message.id)
                  }}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-3-6.7" />
                    <path d="M21 3v6h-6" />
                  </svg>
                  <span>{t(language, 'chat.regenerateMessage')}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                disabled={!copyableText}
                onClick={() => {
                  void handleCopy()
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                <span>{t(language, 'chat.copyMessage')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                class="msg-action-danger"
                onClick={() => {
                  setMenuOpen(false)
                  setDeleteOpen(true)
                }}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18" />
                  <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
                <span>{t(language, 'chat.deleteMessage')}</span>
              </button>
            </div>
          </div>,
          document.body,
        )}

      {typeof document !== 'undefined' &&
        previewSrc &&
        createPortal(
          <div
            class="photo-lightbox-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={previewName}
            onClick={() => setPreviewIdx(null)}
          >
            <div class="photo-lightbox-panel" onClick={(e) => e.stopPropagation()}>
              <img src={previewSrc} alt={previewName} class="photo-lightbox-img" />
              {message.content && <p class="photo-lightbox-caption">{message.content}</p>}
              <div class="photo-lightbox-actions">
                <button
                  type="button"
                  class="pill-btn accent"
                  onClick={() => downloadPhoto(previewSrc, previewName)}
                >
                  ⬇ {t(language, 'chat.downloadPhoto')}
                </button>
                <button
                  type="button"
                  class="pill-btn"
                  onClick={() => setPreviewIdx(null)}
                  aria-label={t(language, 'chat.closePhoto')}
                >
                  ✕
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {typeof document !== 'undefined' &&
        deleteOpen &&
        createPortal(
          <div
            class="modal-backdrop"
            role="alertdialog"
            aria-modal="true"
            aria-label={t(language, 'chat.deleteMessage')}
            onClick={() => setDeleteOpen(false)}
          >
            <div class="modal-panel msg-delete-panel" onClick={(event) => event.stopPropagation()}>
              <div class="modal-header">
                <h2>{t(language, 'chat.deleteMessage')}</h2>
                <button
                  type="button"
                  class="pill-btn"
                  onClick={() => setDeleteOpen(false)}
                  aria-label={t(language, 'chat.close')}
                >
                  ✕
                </button>
              </div>
              <div class="modal-body">
                <div>{t(language, 'chat.deleteMessageConfirm')}</div>
                {message.archived && (
                  <div class="msg-delete-warning">{t(language, 'chat.deleteSummaryWarning')}</div>
                )}
                <div class="row-wrap">
                  <button
                    type="button"
                    class="pill-btn"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      setDeleteOpen(false)
                      onDelete(message.id)
                    }}
                  >
                    {t(language, 'chat.deleteMessage')}
                  </button>
                  <button type="button" class="pill-btn" onClick={() => setDeleteOpen(false)}>
                    {t(language, 'chat.close')}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
})
