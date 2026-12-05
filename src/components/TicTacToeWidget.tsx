import type { TicTacToeBoard, TicTacToeWinInfo } from '../ai/games/ticTacToe'
import { t, type Language } from '../utils/i18n'

interface TicTacToeWidgetProps {
  board: TicTacToeBoard
  winInfo: TicTacToeWinInfo | null
  lunaThinking: boolean
  score: { user: number; luna: number }
  language: Language
  onSelectCell: (index: number) => void
  onReset: () => void
  onClose: () => void
}

export function TicTacToeWidget({
  board,
  winInfo,
  lunaThinking,
  score,
  language,
  onSelectCell,
  onReset,
  onClose,
}: TicTacToeWidgetProps) {
  const statusText = winInfo
    ? winInfo.winner === 'X'
      ? t(language, 'tris.userWon')
      : winInfo.winner === 'O'
        ? t(language, 'tris.lunaWon')
        : t(language, 'tris.draw')
    : lunaThinking
      ? t(language, 'tris.lunaTurn')
      : t(language, 'tris.yourTurn')

  return (
    <div class="tris-card" role="region" aria-label={t(language, 'tris.title')}>
      <div class="tris-header">
        <div class="tris-title-group">
          <span class="tris-title">❌⭕ {t(language, 'tris.title')}</span>
          <span class="tris-score">
            {t(language, 'tris.score', { user: score.user, luna: score.luna })}
          </span>
        </div>
        <div class="tris-header-actions">
          <button type="button" class="pill-btn" onClick={onReset}>
            ↻ {t(language, 'tris.rematch')}
          </button>
          <button
            type="button"
            class="pill-btn"
            onClick={onClose}
            aria-label={t(language, 'tris.close')}
          >
            ✕
          </button>
        </div>
      </div>

      <div class="tris-body">
        <div class="tris-grid" role="grid" aria-label={t(language, 'tris.title')}>
          {board.map((cell, idx) => {
            const isWinCell = Boolean(winInfo?.line?.includes(idx))
            const disabled = Boolean(cell !== null || winInfo !== null || lunaThinking)
            return (
              <button
                key={idx}
                type="button"
                class={`tris-cell${cell === 'X' ? ' mark-x' : cell === 'O' ? ' mark-o' : ''}${isWinCell ? ' win' : ''}`}
                disabled={disabled}
                onClick={() => onSelectCell(idx)}
                aria-label={`${t(language, 'tris.cell')} ${idx + 1}${cell ? `: ${cell}` : ''}`}
              >
                {cell === 'X' ? '✕' : cell === 'O' ? '◯' : ''}
              </button>
            )
          })}
        </div>
        <div class="tris-status">{statusText}</div>
      </div>
    </div>
  )
}
