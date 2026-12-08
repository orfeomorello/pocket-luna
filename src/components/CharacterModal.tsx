import { useEffect, useState } from 'preact/hooks'
import { renderSystemPrompt } from '../ai/context/prompts'
import { getBuiltinCharacterById, resolveBuiltinPortraitUrl } from '../character/roster'
import type { DbCharacter } from '../db/database'
import { t, type Language } from '../utils/i18n'

function resolveCharacterCardThumb(c: DbCharacter): string | null {
  const builtinThumb = resolveBuiltinPortraitUrl(c.id)
  if (builtinThumb) return builtinThumb
  if (!c.modelJson) return null
  try {
    const parsed = JSON.parse(c.modelJson) as { textures?: Array<{ source?: string }> }
    return parsed.textures?.[0]?.source ?? null
  } catch {
    return null
  }
}

interface CharacterModalProps {
  open: boolean
  characters: DbCharacter[]
  activeCharacter: DbCharacter | null
  language: Language
  onClose: () => void
  onSelectCharacter: (id: string) => void
  onSavePrompt: (name: string, systemPrompt: string) => void
  onResetFromScratch: () => void
  onImportIki: (file: File) => void
  onCreateFromImage: (name: string, file: File) => void
  onExportIki: () => void
}

export function CharacterModal(props: CharacterModalProps) {
  const {
    open,
    characters,
    activeCharacter,
    language,
    onClose,
    onSelectCharacter,
    onSavePrompt,
    onResetFromScratch,
    onImportIki,
    onCreateFromImage,
    onExportIki,
  } = props

  const [name, setName] = useState(activeCharacter?.name ?? 'Luna')
  const [prompt, setPrompt] = useState(activeCharacter?.systemPrompt ?? '')
  const [newRigName, setNewRigName] = useState('')

  useEffect(() => {
    if (activeCharacter) {
      setName(activeCharacter.name)
      setPrompt(activeCharacter.systemPrompt)
    }
  }, [activeCharacter])

  if (!open) return null

  const preview = renderSystemPrompt(prompt, name)

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label={t(language, 'character.title')} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <h2>{t(language, 'character.title')}</h2>
          <button type="button" class="pill-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div class="modal-body">
          {characters.length > 0 && (
            <div class="field-group">
              <label class="field-label">{t(language, 'settings.character')}</label>
              <div class="character-roster-grid" role="listbox" aria-label={t(language, 'settings.character')}>
                {characters.map((c) => {
                  const isActive = activeCharacter?.id === c.id
                  const thumb = resolveCharacterCardThumb(c)
                  const builtinMeta = getBuiltinCharacterById(c.id)
                  const tagline = builtinMeta?.tagline[language] || ''
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      class={`character-card${isActive ? ' active' : ''}`}
                      onClick={() => onSelectCharacter(c.id)}
                    >
                      <div class="character-card-thumb-wrap">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={c.name}
                            class="character-card-thumb"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <span class="character-card-placeholder" aria-hidden="true">
                            ✨
                          </span>
                        )}
                        {isActive && (
                          <span class="character-card-check" aria-hidden="true">
                            ✓
                          </span>
                        )}
                      </div>
                      <div class="character-card-info">
                        <span class="character-card-name">{c.name}</span>
                        {tagline && <span class="character-card-tagline">{tagline}</span>}
                        <span class="character-card-voice">
                          🎙️ {c.voice === 'lorenzo' ? 'Lorenzo' : 'Chiara'}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div class="field-group">
            <label class="field-label">{t(language, 'character.name')}</label>
            <input
              class="field-input"
              value={name}
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
            />
          </div>

          <div class="field-group">
            <label class="field-label">{t(language, 'character.prompt')}</label>
            <textarea
              class="field-textarea"
              value={prompt}
              onInput={(e) => setPrompt((e.target as HTMLTextAreaElement).value)}
            />
          </div>

          <div class="card-item">
            <div class="field-label">{t(language, 'character.preview')}</div>
            <div style={{ fontSize: '0.8rem', whiteSpace: 'pre-wrap', color: 'var(--text-secondary)' }}>
              {preview}
            </div>
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            {t(language, 'character.saveNote')}
          </div>

          <div class="row-wrap">
            <button
              type="button"
              class="pill-btn accent"
              onClick={() => onSavePrompt(name.trim() || 'Luna', prompt)}
            >
              {t(language, 'character.saveApply')}
            </button>
            <button
              type="button"
              class="pill-btn"
              style={{ color: 'var(--danger)' }}
              onClick={() => {
                if (window.confirm(t(language, 'character.resetConfirm'))) {
                  onResetFromScratch()
                }
              }}
            >
              {t(language, 'character.resetAll')}
            </button>
          </div>

          <div class="card-item">
            <div class="field-label">{t(language, 'character.autoRigTitle')}</div>
            <div class="row-wrap">
              <input
                class="field-input"
                style={{ flex: '1 1 140px' }}
                placeholder={t(language, 'character.name')}
                value={newRigName}
                onInput={(e) => setNewRigName((e.target as HTMLInputElement).value)}
              />
              <label class="pill-btn accent" style={{ cursor: 'pointer' }}>
                {t(language, 'character.autoRigUpload')}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = (e.target as HTMLInputElement).files?.[0]
                    if (f) onCreateFromImage(newRigName.trim() || f.name.replace(/\.[^.]+$/, ''), f)
                  }}
                />
              </label>
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '6px' }}>
              {t(language, 'character.autoRigHint')}
            </div>
          </div>

          <div class="row-wrap">
            <label class="pill-btn" style={{ cursor: 'pointer' }}>
              {t(language, 'character.importIki')}
              <input
                type="file"
                accept=".iki,.json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = (e.target as HTMLInputElement).files?.[0]
                  if (f) onImportIki(f)
                }}
              />
            </label>
            <button type="button" class="pill-btn" onClick={onExportIki}>
              {t(language, 'character.exportIki')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
