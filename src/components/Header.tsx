import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t, type Language } from '../utils/i18n'

export type CompanionStatus = 'ready' | 'thinking' | 'speaking' | 'listening' | 'downloading' | 'degraded' | 'sleeping'

interface HeaderProps {
  language: Language
  characterName: string
  status: CompanionStatus
  memoryCount: number
  showMemoryBadge: boolean
  isAnonymousChat: boolean
  hasWebGPU: boolean
  runtimeBadgeTitle?: string
  onOpenCharacter: () => void
  onOpenMemory: () => void
  onNewChat: () => void
  onNewAnonymousChat: () => void
  onOpenSettings: () => void
}

export const Header = memo(function Header(props: HeaderProps) {
  const {
    language,
    characterName,
    status,
    memoryCount,
    showMemoryBadge,
    isAnonymousChat,
    hasWebGPU,
    runtimeBadgeTitle,
    onOpenCharacter,
    onOpenMemory,
    onNewChat,
    onNewAnonymousChat,
    onOpenSettings,
  } = props

  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  const statusLabel = t(language, `status.${status}`)
  const dotClass =
    status === 'thinking' || status === 'speaking' || status === 'downloading'
      ? 'status-dot busy'
      : status === 'degraded' || status === 'sleeping'
        ? 'status-dot degraded'
        : 'status-dot'

  return (
    <header class="app-header">
      <div class="header-identity">
        <button
          type="button"
          class="character-name-btn"
          onClick={onOpenCharacter}
          aria-label={t(language, 'header.character')}
        >
          <span>{characterName}</span>
        </button>
        <span class="status-pill" title={runtimeBadgeTitle ?? (hasWebGPU ? 'WebGPU' : 'WASM')}>
          <span class={dotClass} aria-hidden="true" />
          <span>{statusLabel}</span>
        </span>
      </div>

      <div class="header-actions">
        {showMemoryBadge && (
          <button
            type="button"
            class="pill-btn accent"
            onClick={onOpenMemory}
            aria-label={t(language, 'memory.title')}
          >
            {memoryCount > 0
              ? t(language, 'header.memoryBadge', { count: memoryCount })
              : t(language, 'header.memoryBadgeZero')}
          </button>
        )}

        <div class="new-chat-menu-wrap" ref={menuRef}>
          <button
            type="button"
            class={`pill-btn${isAnonymousChat ? ' accent' : ''}`}
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title={t(language, 'header.newChat')}
          >
            {isAnonymousChat ? '🕵️ ' : '+ '}
            {t(language, 'header.newChat')} ▾
          </button>

          {menuOpen && (
            <div class="new-chat-menu" role="menu">
              <button
                type="button"
                class={`new-chat-menu-item${!isAnonymousChat ? ' active' : ''}`}
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  onNewChat()
                }}
              >
                {t(language, 'header.newChatNormal')}
              </button>
              <button
                type="button"
                class={`new-chat-menu-item${isAnonymousChat ? ' active' : ''}`}
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  onNewAnonymousChat()
                }}
              >
                {t(language, 'header.newChatAnonymous')}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          class="pill-btn"
          onClick={onOpenSettings}
          aria-label={t(language, 'header.settings')}
        >
          ⚙
        </button>
      </div>
    </header>
  )
})
