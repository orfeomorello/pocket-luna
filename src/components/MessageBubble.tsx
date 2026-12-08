import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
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
}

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

export const MessageBubble = memo(function MessageBubble({
  message,
  playback,
  showTranscriptDefault,
  language,
  onTogglePlay,
  onSeek,
  onDelete,
}: MessageBubbleProps) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)
  const roleClass = message.role === 'user' ? 'user' : 'assistant'
  const timeLabel = TIME_FORMATTERS[language].format(message.createdAt)
  const images = message.imageDataUrls?.length
    ? message.imageDataUrls
    : message.imageDataUrl
      ? [message.imageDataUrl]
      : []

  const getImageName = (idx: number) =>
    message.imageNames?.[idx] || message.imageName || `photo-${idx + 1}.jpg`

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
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  useEffect(() => () => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current)
  }, [])

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  const openMenu = () => {
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 800)
    setMenuOpen(true)
  }

  const handleImageClick = (idx: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    setPreviewIdx(idx)
  }

  const imageCount = message.imageDataUrls?.length || (message.imageDataUrl ? 1 : 0)
  const canManageMessage = !message.isOnboarding && message.role !== 'system'
  const contentLength = (message.rawContent || message.content || message.transcript || '').length
  const dateLabel = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(message.createdAt)

  const previewSrc = previewIdx !== null ? images[previewIdx] ?? null : null
  const previewName = previewIdx !== null ? getImageName(previewIdx) : 'photo.jpg'
  const isCompanionPhoto = message.role === 'assistant' && images.length > 0

  return (
    <div
      class={`msg-row ${roleClass}${previewSrc ? ' lightbox-open' : ''}`}
      onContextMenu={(event) => {
        if (!canManageMessage) return
        event.preventDefault()
        openMenu()
      }}
      onPointerDown={(event) => {
        if (!canManageMessage || event.pointerType === 'mouse') return
        pointerStartRef.current = { x: event.clientX, y: event.clientY }
        clearLongPress()
        longPressTimerRef.current = window.setTimeout(openMenu, 550)
      }}
      onPointerMove={(event) => {
        const start = pointerStartRef.current
        if (!start) return
        if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
          clearLongPress()
        }
      }}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
    >
      <div class={`msg-bubble${isCompanionPhoto ? ' has-photo' : ''}`}>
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
        {canManageMessage && (
          <button
            type="button"
            class="msg-action-trigger"
            aria-label={t(language, 'chat.messageActions')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            ⋯
          </button>
        )}
      </div>

      {menuOpen && (
        <div ref={menuRef} class="msg-actions-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false)
              setDeleteOpen(true)
            }}
          >
            {t(language, 'chat.deleteMessage')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false)
              setInfoOpen(true)
            }}
          >
            {t(language, 'chat.messageInfo')}
          </button>
        </div>
      )}

      {previewSrc && (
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
        </div>
      )}
      {infoOpen && (
        <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label={t(language, 'chat.infoTitle')} onClick={() => setInfoOpen(false)}>
          <div class="modal-panel msg-info-panel" onClick={(event) => event.stopPropagation()}>
            <div class="modal-header">
              <h2>{t(language, 'chat.infoTitle')}</h2>
              <button type="button" class="pill-btn" onClick={() => setInfoOpen(false)} aria-label={t(language, 'chat.close')}>✕</button>
            </div>
            <div class="modal-body">
              <div class="row-between"><span>{t(language, 'chat.infoDate')}</span><strong>{dateLabel}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoRole')}</span><strong>{t(language, message.role === 'user' ? 'chat.infoRoleUser' : 'chat.infoRoleAssistant')}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoStatus')}</span><strong>{t(language, message.archived ? 'chat.infoArchived' : 'chat.infoActive')}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoCharacters')}</span><strong>{contentLength}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoImages')}</span><strong>{imageCount}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoAudio')}</span><strong>{message.audioBlobId || message.isVoiceMessage ? t(language, 'settings.privacy.enabled') : '—'}</strong></div>
              <div class="row-between"><span>{t(language, 'chat.infoEncryption')}</span><strong>{t(language, 'settings.privacy.enabled')}</strong></div>
            </div>
          </div>
        </div>
      )}

      {deleteOpen && (
        <div class="modal-backdrop" role="alertdialog" aria-modal="true" aria-label={t(language, 'chat.deleteMessage')} onClick={() => setDeleteOpen(false)}>
          <div class="modal-panel msg-info-panel" onClick={(event) => event.stopPropagation()}>
            <div class="modal-header">
              <h2>{t(language, 'chat.deleteMessage')}</h2>
              <button type="button" class="pill-btn" onClick={() => setDeleteOpen(false)} aria-label={t(language, 'chat.close')}>✕</button>
            </div>
            <div class="modal-body">
              <div>{t(language, 'chat.deleteMessageConfirm')}</div>
              {message.archived && <div class="msg-delete-warning">{t(language, 'chat.deleteSummaryWarning')}</div>}
              <div class="row-wrap">
                <button type="button" class="pill-btn" style={{ color: 'var(--danger)' }} onClick={() => {
                  setDeleteOpen(false)
                  onDelete(message.id)
                }}>
                  {t(language, 'chat.deleteMessage')}
                </button>
                <button type="button" class="pill-btn" onClick={() => setDeleteOpen(false)}>
                  {t(language, 'chat.close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
