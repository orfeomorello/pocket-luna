import { memo } from 'preact/compat'
import type { ComponentType } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t, type Language } from '../utils/i18n'
import type { InternalKeyboardProps } from './InternalKeyboard'
import { VoiceRecorder } from './VoiceRecorder'

export const MAX_IMAGES_PER_MESSAGE = 10

export interface PendingImagePreview {
  id: string
  name: string
  thumbnailDataUrl: string
}

export interface ExternalDraftValue {
  text: string
  seq: number
}

interface InputBarProps {
  resetKey?: number
  externalDraft?: ExternalDraftValue | null
  pendingImages: PendingImagePreview[]
  onSelectImages: (files: File[]) => void
  onRemoveImage: (id: string) => void
  llmReady: boolean
  degradedMode: boolean
  isSleeping?: boolean
  isGenerating: boolean
  imagesAvailable?: boolean
  micAvailable: boolean
  language: Language
  internalKeyboardEnabled: boolean
  onSend: (text: string) => void
  onTypingChange?: (isTyping: boolean) => void
  onTypingPulse?: (progressX: number) => void
  onStopGeneration: () => void
  onVoiceRecorded: (blob: Blob, durationSec: number) => void
  onRecordingChange?: (recording: boolean) => void
  onVoiceError?: (message: string) => void
}

export const InputBar = memo(function InputBar({
  resetKey = 0,
  externalDraft = null,
  pendingImages,
  onSelectImages,
  onRemoveImage,
  llmReady,
  degradedMode,
  isSleeping = false,
  isGenerating,
  imagesAvailable = true,
  micAvailable,
  language,
  internalKeyboardEnabled,
  onSend,
  onTypingChange,
  onTypingPulse,
  onStopGeneration,
  onVoiceRecorded,
  onRecordingChange,
  onVoiceError,
}: InputBarProps) {
  // Keep typing state local so every keystroke only re-renders InputBar (never App, Chat, or CharacterCanvas)
  const [draft, setDraft] = useState('')
  const [internalKeyboardOpen, setInternalKeyboardOpen] = useState(false)
  const [InternalKeyboardComponent, setInternalKeyboardComponent] =
    useState<ComponentType<InternalKeyboardProps> | null>(null)
  const [internalKeyboardLoadFailed, setInternalKeyboardLoadFailed] = useState(false)
  const wasTypingRef = useRef(false)
  const lastSeqRef = useRef<number>(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const inputBarRef = useRef<HTMLDivElement>(null)
  const pushedHistoryRef = useRef(false)
  const internalKeyboardActive = internalKeyboardEnabled && !internalKeyboardLoadFailed

  useEffect(() => {
    if (internalKeyboardEnabled) return
    setInternalKeyboardOpen(false)
    setInternalKeyboardLoadFailed(false)
  }, [internalKeyboardEnabled])

  useEffect(() => {
    if (!internalKeyboardActive || !internalKeyboardOpen || InternalKeyboardComponent) return
    let cancelled = false
    void import('./InternalKeyboard')
      .then((module) => {
        if (!cancelled) setInternalKeyboardComponent(() => module.default)
      })
      .catch(() => {
        if (!cancelled) {
          setInternalKeyboardLoadFailed(true)
          setInternalKeyboardOpen(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [InternalKeyboardComponent, internalKeyboardActive, internalKeyboardOpen])

  useEffect(() => {
    if (!internalKeyboardOpen) return
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const container = inputBarRef.current
      if (!container) return
      const path = typeof event.composedPath === 'function' ? event.composedPath() : []
      if (path.includes(container) || container.contains(event.target as Node)) return
      setInternalKeyboardOpen(false)
    }
    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [internalKeyboardOpen])

  useEffect(() => {
    if (!internalKeyboardOpen || !internalKeyboardActive || typeof window === 'undefined') return
    if (!pushedHistoryRef.current) {
      try {
        window.history.pushState({ internalKeyboard: true }, '')
        pushedHistoryRef.current = true
      } catch {
        // Ignore history errors in restricted environments
      }
    }

    const handlePopState = () => {
      if (!pushedHistoryRef.current) return
      pushedHistoryRef.current = false
      setInternalKeyboardOpen(false)
      textareaRef.current?.blur()
    }

    window.addEventListener('popstate', handlePopState)
    return () => {
      window.removeEventListener('popstate', handlePopState)
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false
        try {
          window.history.back()
        } catch {
          // Ignore history errors
        }
      }
    }
  }, [internalKeyboardActive, internalKeyboardOpen])

  useEffect(() => {
    setDraft('')
    setInternalKeyboardOpen(false)
    if (wasTypingRef.current) {
      wasTypingRef.current = false
      onTypingChange?.(false)
    }
  }, [resetKey, onTypingChange])

  useEffect(() => {
    if (!externalDraft || externalDraft.seq === lastSeqRef.current) return
    lastSeqRef.current = externalDraft.seq
    const next = externalDraft.text
    setDraft(next)
    const nowTyping = next.trim().length > 0
    if (nowTyping !== wasTypingRef.current) {
      wasTypingRef.current = nowTyping
      onTypingChange?.(nowTyping)
    }
    if (nowTyping) {
      const progressX = ((next.length % 44) / 44) * 0.64 - 0.32
      onTypingPulse?.(progressX)
    }
    textareaRef.current?.focus()
  }, [externalDraft, onTypingChange, onTypingPulse])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`
  }, [draft])

  const handleInput = (value: string) => {
    setDraft(value)
    const nowTyping = value.trim().length > 0
    if (nowTyping !== wasTypingRef.current) {
      wasTypingRef.current = nowTyping
      onTypingChange?.(nowTyping)
    }
    if (nowTyping) {
      const progressX = ((value.length % 44) / 44) * 0.64 - 0.32
      onTypingPulse?.(progressX)
    }
  }

  const canInteract = llmReady || degradedMode || isSleeping
  const canSend =
    canInteract &&
    (draft.trim().length > 0 || (imagesAvailable && pendingImages.length > 0)) &&
    !isGenerating

  const triggerSend = () => {
    if (!canSend) return
    const textToSend = draft
    setDraft('')
    setInternalKeyboardOpen(false)
    textareaRef.current?.blur()
    if (wasTypingRef.current) {
      wasTypingRef.current = false
      onTypingChange?.(false)
    }
    onSend(textToSend)
  }

  const atLimit = pendingImages.length >= MAX_IMAGES_PER_MESSAGE

  return (
    <div
      ref={inputBarRef}
      class={`input-bar-wrap${internalKeyboardOpen && internalKeyboardActive ? ' internal-keyboard-open' : ''}`}
    >
      {imagesAvailable && pendingImages.length > 0 && (
        <div class="input-attachment-strip">
          {pendingImages.map((img) => (
            <div key={img.id} class="input-attachment-chip">
              <img
                src={img.thumbnailDataUrl}
                alt={img.name}
                class="input-attachment-thumb"
              />
              <button
                type="button"
                class="input-attachment-remove"
                aria-label={t(language, 'input.removeImage')}
                onClick={() => onRemoveImage(img.id)}
              >
                ✕
              </button>
            </div>
          ))}
          {pendingImages.length > 1 && (
            <span class="input-attachment-count">
              {pendingImages.length}/{MAX_IMAGES_PER_MESSAGE}
            </span>
          )}
        </div>
      )}

      <div class="input-bar">
        {imagesAvailable && (
          <label
            class="icon-btn"
            title={t(language, 'input.attachImage')}
            aria-label={t(language, 'input.attachImage')}
            style={{
              cursor:
                isGenerating || !canInteract || atLimit ? 'not-allowed' : 'pointer',
              opacity: isGenerating || !canInteract || atLimit ? 0.5 : 1,
            }}
          >
            📷
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={isGenerating || !canInteract || atLimit}
              style={{ display: 'none' }}
              onChange={(e) => {
                const input = e.target as HTMLInputElement
                const files = input.files ? Array.from(input.files) : []
                if (files.length > 0) {
                  onSelectImages(files)
                  input.value = ''
                }
              }}
            />
          </label>
        )}

        <textarea
          ref={textareaRef}
          class="input-field"
          rows={1}
          value={draft}
          inputMode={internalKeyboardActive ? 'none' : undefined}
          spellcheck={!internalKeyboardActive}
          autocomplete={internalKeyboardActive ? 'off' : undefined}
          autocorrect={internalKeyboardActive ? 'off' : undefined}
          autocapitalize={internalKeyboardActive ? 'off' : undefined}
          placeholder={t(language, 'input.placeholder')}
          onClick={() => {
            if (internalKeyboardActive) setInternalKeyboardOpen(true)
          }}
          onFocus={() => {
            if (internalKeyboardActive) setInternalKeyboardOpen(true)
          }}
          onInput={(e) => handleInput((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              triggerSend()
            }
          }}
          aria-label={t(language, 'input.placeholder')}
        />

        <VoiceRecorder
          resetKey={resetKey}
          visible={micAvailable}
          disabled={isGenerating || !canInteract}
          language={language}
          onRecorded={onVoiceRecorded}
          onRecordingChange={onRecordingChange}
          onError={onVoiceError}
        />

        {isGenerating ? (
          <button type="button" class="icon-btn" onClick={onStopGeneration}>
            {t(language, 'input.stop')}
          </button>
        ) : (
          <button
            type="button"
            class="icon-btn"
            disabled={!canSend}
            title={!canInteract ? t(language, 'input.downloadingTooltip') : t(language, 'input.send')}
            onClick={triggerSend}
          >
            ➤
          </button>
        )}
      </div>

      {internalKeyboardActive && internalKeyboardOpen && InternalKeyboardComponent && (
        <InternalKeyboardComponent
          value={draft}
          language={language}
          textareaRef={textareaRef}
          onChange={handleInput}
          onSend={triggerSend}
          onClose={() => {
            setInternalKeyboardOpen(false)
            textareaRef.current?.blur()
          }}
        />
      )}
    </div>
  )
})
