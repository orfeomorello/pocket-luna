import { useState } from 'preact/hooks'
import type { FactCategory, MemoryFact } from '../ai/context/types'
import { t, type Language } from '../utils/i18n'

interface MemoryPanelProps {
  open: boolean
  facts: MemoryFact[]
  language: Language
  onClose: () => void
  onConfirm: (id: string) => void
  onUpdate: (id: string, value: string) => void
  onForget: (id: string) => void
  onAdd: (category: FactCategory, key: string, value: string) => void
  onExport: () => void
  onImport: (file: File) => void
  onClearAll: () => void
}

const CATEGORIES: FactCategory[] = ['identity', 'preference', 'project', 'event', 'boundary']

export function MemoryPanel(props: MemoryPanelProps) {
  const {
    open,
    facts,
    language,
    onClose,
    onConfirm,
    onUpdate,
    onForget,
    onAdd,
    onExport,
    onImport,
    onClearAll,
  } = props

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [newCat, setNewCat] = useState<FactCategory>('preference')
  const [newKey, setNewKey] = useState('')
  const [newValue, setNewValue] = useState('')

  if (!open) return null

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal-panel" role="dialog" aria-modal="true" aria-label={t(language, 'memory.title')} onClick={(e) => e.stopPropagation()}>
        <div class="modal-header">
          <h2>{t(language, 'memory.title')}</h2>
          <button type="button" class="pill-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div class="modal-body">
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            {t(language, 'memory.subtitle')}
          </div>

          <div class="card-item">
            <div class="field-label">{t(language, 'memory.addTitle')}</div>
            <div class="row-wrap">
              <select
                class="field-select"
                style={{ width: 'auto', minWidth: '120px' }}
                value={newCat}
                onChange={(e) => setNewCat((e.target as HTMLSelectElement).value as FactCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(language, `memory.cat.${c}`)}
                  </option>
                ))}
              </select>
              <input
                class="field-input"
                style={{ flex: '1 1 120px' }}
                placeholder={t(language, 'memory.keyPlaceholder')}
                value={newKey}
                onInput={(e) => setNewKey((e.target as HTMLInputElement).value)}
              />
              <input
                class="field-input"
                style={{ flex: '2 1 160px' }}
                placeholder={t(language, 'memory.valuePlaceholder')}
                value={newValue}
                onInput={(e) => setNewValue((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="pill-btn accent"
                onClick={() => {
                  if (!newKey.trim() || !newValue.trim()) return
                  onAdd(newCat, newKey, newValue)
                  setNewKey('')
                  setNewValue('')
                }}
              >
                {t(language, 'memory.add')}
              </button>
            </div>
          </div>

          {facts.length === 0 ? (
            <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', textAlign: 'center', padding: '16px 0' }}>
              {t(language, 'memory.empty')}
            </div>
          ) : (
            facts.map((fact) => (
              <div key={fact.id} class="card-item">
                <div class="row-between">
                  <div class="row-wrap">
                    <span class="badge">{t(language, `memory.cat.${fact.category}`)}</span>
                    <strong>{fact.key}</strong>
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    {fact.pinned ? `★ ${t(language, 'memory.confirmed')}` : `${Math.round(fact.confidence * 100)}%`}
                  </span>
                </div>

                {editingId === fact.id ? (
                  <div class="row-wrap">
                    <input
                      class="field-input"
                      style={{ flex: 1 }}
                      value={editValue}
                      onInput={(e) => setEditValue((e.target as HTMLInputElement).value)}
                    />
                    <button
                      type="button"
                      class="pill-btn accent"
                      onClick={() => {
                        onUpdate(fact.id, editValue)
                        setEditingId(null)
                      }}
                    >
                      {t(language, 'memory.save')}
                    </button>
                    <button type="button" class="pill-btn" onClick={() => setEditingId(null)}>
                      {t(language, 'memory.cancel')}
                    </button>
                  </div>
                ) : (
                  <div>{fact.value}</div>
                )}

                <div class="row-wrap">
                  {!fact.pinned && (
                    <button type="button" class="pill-btn accent" onClick={() => onConfirm(fact.id)}>
                      {t(language, 'memory.confirm')}
                    </button>
                  )}
                  <button
                    type="button"
                    class="pill-btn"
                    onClick={() => {
                      setEditingId(fact.id)
                      setEditValue(fact.value)
                    }}
                  >
                    {t(language, 'memory.edit')}
                  </button>
                  <button type="button" class="pill-btn" onClick={() => onForget(fact.id)}>
                    {t(language, 'memory.forget')}
                  </button>
                </div>
              </div>
            ))
          )}

          <div class="row-wrap" style={{ paddingTop: '8px', borderTop: '1px solid var(--border-soft)' }}>
            <button type="button" class="pill-btn" onClick={onExport}>
              {t(language, 'memory.export')}
            </button>
            <label class="pill-btn" style={{ cursor: 'pointer' }}>
              {t(language, 'memory.import')}
              <input
                type="file"
                accept="application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = (e.target as HTMLInputElement).files?.[0]
                  if (f) onImport(f)
                }}
              />
            </label>
            <button
              type="button"
              class="pill-btn"
              style={{ color: 'var(--danger)' }}
              onClick={() => {
                if (window.confirm(t(language, 'memory.clearConfirm'))) {
                  onClearAll()
                }
              }}
            >
              {t(language, 'memory.clearAll')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
