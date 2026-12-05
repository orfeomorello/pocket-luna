import { memo } from 'preact/compat'
import { useEffect, useState } from 'preact/hooks'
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
}: MessageBubbleProps) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null)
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

  const previewSrc = previewIdx !== null ? images[previewIdx] ?? null : null
  const previewName = previewIdx !== null ? getImageName(previewIdx) : 'photo.jpg'
  const isCompanionPhoto = message.role === 'assistant' && images.length > 0

  return (
    <div class={`msg-row ${roleClass}${previewSrc ? ' lightbox-open' : ''}`}>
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
              onClick={() => setPreviewIdx(0)}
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
                  onClick={() => setPreviewIdx(idx)}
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

      <div class="msg-meta">{timeLabel}</div>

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
    </div>
  )
})
