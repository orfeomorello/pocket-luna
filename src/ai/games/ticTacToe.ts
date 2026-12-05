export type CellMark = 'X' | 'O' | null
export type TicTacToeBoard = [
  CellMark,
  CellMark,
  CellMark,
  CellMark,
  CellMark,
  CellMark,
  CellMark,
  CellMark,
  CellMark,
]

export interface TicTacToeWinInfo {
  winner: 'X' | 'O' | 'draw'
  line: [number, number, number] | null
}

export const WIN_LINES: ReadonlyArray<[number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
]

export function createEmptyBoard(): TicTacToeBoard {
  return [null, null, null, null, null, null, null, null, null]
}

export function evaluateBoard(board: readonly CellMark[]): TicTacToeWinInfo | null {
  for (const line of WIN_LINES) {
    const [a, b, c] = line
    const mark = board[a]
    if (mark && mark === board[b] && mark === board[c]) {
      return { winner: mark, line }
    }
  }
  if (board.every((cell) => cell !== null)) {
    return { winner: 'draw', line: null }
  }
  return null
}

function findWinningMove(board: readonly CellMark[], mark: 'X' | 'O'): number | null {
  for (const [a, b, c] of WIN_LINES) {
    const cells = [board[a], board[b], board[c]]
    const indices = [a, b, c]
    const markCount = cells.filter((v) => v === mark).length
    const emptyIdx = cells.findIndex((v) => v === null)
    if (markCount === 2 && emptyIdx !== -1) {
      return indices[emptyIdx]!
    }
  }
  return null
}

/**
 * Picks Luna's ('O') move: smart and engaging (always takes an immediate win, usually blocks
 * player threats and favors center/corners, with a small playful chance of a casual move so
 * players can actually beat her cleanly!).
 */
export function chooseLunaMove(board: readonly CellMark[], rng = Math.random): number | null {
  const empty: number[] = []
  for (let i = 0; i < board.length; i++) {
    if (board[i] === null) empty.push(i)
  }
  if (empty.length === 0) return null

  // 1. Always take an immediate winning move
  const winIdx = findWinningMove(board, 'O')
  if (winIdx !== null) return winIdx

  // 2. Usually block player's immediate winning threat (85% smart, 15% playful slip)
  const blockIdx = findWinningMove(board, 'X')
  if (blockIdx !== null && rng() < 0.85) return blockIdx

  // 3. Playful occasional random move (~20%) to keep rounds varied
  if (rng() < 0.2) {
    return empty[Math.floor(rng() * empty.length)]!
  }

  // 4. Prefer center, then corners, then edges
  if (board[4] === null) return 4
  const corners = [0, 2, 6, 8].filter((i) => board[i] === null)
  if (corners.length > 0) {
    return corners[Math.floor(rng() * corners.length)]!
  }
  return empty[Math.floor(rng() * empty.length)]!
}
