import { describe, expect, it } from 'vitest'
import { chooseLunaMove, createEmptyBoard, evaluateBoard, type TicTacToeBoard } from '../ticTacToe'

describe('Tic-Tac-Toe game engine', () => {
  it('detects row, column, diagonal wins and draws cleanly', () => {
    expect(evaluateBoard(createEmptyBoard())).toBeNull()

    const xRow: TicTacToeBoard = ['X', 'X', 'X', 'O', 'O', null, null, null, null]
    expect(evaluateBoard(xRow)).toEqual({ winner: 'X', line: [0, 1, 2] })

    const oDiag: TicTacToeBoard = ['O', 'X', 'X', null, 'O', null, 'X', null, 'O']
    expect(evaluateBoard(oDiag)).toEqual({ winner: 'O', line: [0, 4, 8] })

    const draw: TicTacToeBoard = ['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']
    expect(evaluateBoard(draw)).toEqual({ winner: 'draw', line: null })
  })

  it('always takes an immediate winning move for Luna (O) and blocks player threats', () => {
    const canWin: TicTacToeBoard = ['O', 'O', null, 'X', 'X', null, null, null, null]
    expect(chooseLunaMove(canWin, () => 0.5)).toBe(2)

    const mustBlock: TicTacToeBoard = ['X', 'X', null, 'O', null, null, null, null, null]
    expect(chooseLunaMove(mustBlock, () => 0.1)).toBe(2)

    const full: TicTacToeBoard = ['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']
    expect(chooseLunaMove(full)).toBeNull()
  })
})
