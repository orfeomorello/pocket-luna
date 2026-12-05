import type { ComponentDescriptor, ComponentId } from '../ai/componentManager'
import { t, type Language } from '../utils/i18n'
import { formatBytes, type StorageEstimateInfo } from '../utils/storage'

interface ComponentsPanelProps {
  components: ComponentDescriptor[]
  storage: StorageEstimateInfo
  persisted: boolean
  language: Language
  onDownload: (id: ComponentId) => void
  onDownloadAll: () => void
  onRemove: (id: ComponentId) => void
}

export function ComponentsPanel({
  components,
  storage,
  persisted,
  language,
  onDownload,
  onDownloadAll,
  onRemove,
}: ComponentsPanelProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="row-between">
        <strong>{t(language, 'components.title')}</strong>
        <button type="button" class="pill-btn accent" onClick={onDownloadAll}>
          {t(language, 'components.downloadAll')}
        </button>
      </div>

      {storage.supported && (
        <div class="card-item">
          <div class="row-between" style={{ fontSize: '0.84rem' }}>
            <span>{t(language, 'components.storage')}</span>
            <span>
              {formatBytes(storage.usage)} / {formatBytes(storage.quota)}
            </span>
          </div>
          <div style={{ fontSize: '0.76rem', color: persisted ? 'var(--success)' : 'var(--warning)' }}>
            {persisted ? t(language, 'components.persisted') : t(language, 'components.notPersisted')}
          </div>
        </div>
      )}

      {components.map((comp) => {
        const label = language === 'en' ? comp.labelEn : comp.labelIt
        const purpose = language === 'en' ? comp.purposeEn : comp.purposeIt
        const canManage = comp.id === 'gemma4-e2b'

        return (
          <div key={comp.id} class="card-item">
            <div class="row-between">
              <div>
                <strong>{label}</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  {purpose} • {comp.approxSizeLabel}
                </div>
              </div>
              <span class="badge">
                {t(language, `components.status.${comp.status}`)}
                {comp.status === 'downloading' ? ` ${comp.progress}%` : ''}
              </span>
            </div>

            {comp.status === 'downloading' && (
              <div class="progress-track">
                <div class="progress-fill" style={{ width: `${comp.progress}%` }} />
              </div>
            )}

            {comp.errorMessage && (
              <div style={{ fontSize: '0.76rem', color: 'var(--danger)' }}>{comp.errorMessage}</div>
            )}

            <div class="row-wrap">
              {canManage && (comp.status === 'not-downloaded' || comp.status === 'error') && (
                <button type="button" class="pill-btn accent" onClick={() => onDownload(comp.id)}>
                  {comp.status === 'error'
                    ? t(language, 'components.action.retry')
                    : t(language, 'components.action.download')}
                </button>
              )}
              {canManage && comp.status === 'update-available' && (
                <button type="button" class="pill-btn accent" onClick={() => onDownload(comp.id)}>
                  {t(language, 'components.action.update')}
                </button>
              )}
              {canManage && comp.status === 'downloaded' && (
                <button type="button" class="pill-btn" onClick={() => onRemove(comp.id)}>
                  {t(language, 'components.action.remove')}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
