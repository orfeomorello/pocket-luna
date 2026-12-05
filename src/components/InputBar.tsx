import { t, type Language } from '../utils/i18n'
import { VoiceRecorder } from './VoiceRecorder'

export const MAX_IMAGES_PER_MESSAGE = 10

export interface PendingImagePreview {
  id: string
  name: string
  thumbnailDataUrl: string
}

interface InputBarProps {
  draft: string
  onDraftChange: (value: string) => void
  pendingImages: PendingImagePreview[]
  onSelectImages: (files: File[]) => void
  onRemoveImage: (id: string) => void
  llmReady: boolean
  degradedMode: boolean
  isSleeping?: boolean
  isGenerating: boolean
  micAvailable: boolean
  language: Language
  onSend: () => void
  onStopGeneration: () => void
  onVoiceRecorded: (blob: Blob, durationSec: number) => void
  onRecordingChange?: (recording: boolean) => void
  onVoiceError?: (message: string) => void
}

export function InputBar({
  draft,
  onDraftChange,
  pendingImages,
  onSelectImages,
  onRemoveImage,
  llmReady,
  degradedMode,
  isSleeping = false,
  isGenerating,
  micAvailable,
  language,
  onSend,
  onStopGeneration,
  onVoiceRecorded,
  onRecordingChange,
  onVoiceError,
}: InputBarProps) {
  const canInteract = llmReady || degradedMode || isSleeping
  const canSend =
    canInteract &&
    (draft.trim().length > 0 || pendingImages.length > 0) &&
    !isGenerating

  const atLimit = pendingImages.length >= MAX_IMAGES_PER_MESSAGE

  return (
    <div class="input-bar-wrap">
      {pendingImages.length > 0 && (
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

        <textarea
          class="input-field"
          rows={1}
          value={draft}
          placeholder={t(language, 'input.placeholder')}
          onInput={(e) => onDraftChange((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (canSend) onSend()
            }
          }}
          aria-label={t(language, 'input.placeholder')}
        />

        <VoiceRecorder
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
            onClick={onSend}
          >
            ➤
          </button>
        )}
      </div>
    </div>
  )
}
