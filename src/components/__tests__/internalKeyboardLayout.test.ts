import { describe, expect, it } from 'vitest'
import type { Language } from '../../utils/i18n'
import {
  applyDoubleSpacePeriod,
  clampSelection,
  cycleKanaCharacter,
  deleteBackwardAtSelection,
  getDefaultLayer,
  getKeyboardRows,
  getQuickBarKeys,
  insertTextAtSelection,
  resolveSelectionAfterValueChange,
  resolveSelectionForEdit,
  shouldAutoCapitalize,
  toggleJapaneseDakuten,
  type KeyboardLayer,
} from '../internalKeyboardLayout'

describe('internalKeyboardLayout', () => {
  it('selects kana as default layer for ja and letters for it/en', () => {
    expect(getDefaultLayer('it')).toBe('letters')
    expect(getDefaultLayer('en')).toBe('letters')
    expect(getDefaultLayer('ja')).toBe('kana')
  })

  it('keeps at most 10 keys per row across all languages and layers', () => {
    const languages: Language[] = ['it', 'en', 'ja']
    const layers: KeyboardLayer[] = ['letters', 'symbols', 'symbols2', 'kana']

    for (const lang of languages) {
      for (const layer of layers) {
        if (layer === 'kana' && lang !== 'ja') continue
        const { rows } = getKeyboardRows(lang, layer, 'off')
        expect(rows.length).toBe(4)
        for (const row of rows) {
          expect(row.length).toBeLessThanOrEqual(10)
        }
      }
    }
  })

  it('uppercases letters, quick-bar Italian accents, and alternates when shift is active', () => {
    expect(getQuickBarKeys('it', 'off')).toEqual(['à', 'è', 'é', 'ì', 'ò', 'ù', "'"])
    expect(getQuickBarKeys('it', 'once')).toEqual(['À', 'È', 'É', 'Ì', 'Ò', 'Ù', "'"])
    expect(getQuickBarKeys('it', 'locked')).toEqual(['À', 'È', 'É', 'Ì', 'Ò', 'Ù', "'"])

    const { rows } = getKeyboardRows('it', 'letters', 'once')
    const firstRow = rows[0] ?? []
    const keyQ = firstRow.find((k) => k.id === 'char-q')
    const keyE = firstRow.find((k) => k.id === 'char-e')
    expect(keyQ?.label).toBe('Q')
    expect(keyQ?.value).toBe('Q')
    expect(keyE?.alternates).toEqual(['È', 'É', 'Ê', 'Ë'])
  })

  it('clamps a tracked caret to the current text length without moving it backwards', () => {
    // A backspace in the middle of the text must keep the caret exactly there
    // (the bug was a caret silently reset to 0 after the value was rewritten).
    expect(clampSelection({ start: 5, end: 5 }, 10)).toEqual({ start: 5, end: 5 })
    expect(clampSelection({ start: 4, end: 4 }, 4)).toEqual({ start: 4, end: 4 })
    expect(clampSelection({ start: 9, end: 12 }, 10)).toEqual({ start: 9, end: 10 })
    expect(clampSelection({ start: -3, end: 2 }, 10)).toEqual({ start: 0, end: 2 })
    expect(clampSelection({ start: 8, end: 3 }, 10)).toEqual({ start: 8, end: 8 })
  })

  it('does not let the transient DOM caret overwrite a caret set by our own keyboard edit', () => {
    const trackedAfterBackspace = { start: 4, end: 4 }
    const domAfterValueRewrite = { start: 0, end: 0 }

    // Our own edit: keep the tracked caret (was the reported "jumps to line start" bug).
    expect(
      resolveSelectionAfterValueChange(trackedAfterBackspace, domAfterValueRewrite, true, 10),
    ).toEqual({ start: 4, end: 4 })

    // External draft change: the DOM caret is authoritative.
    expect(
      resolveSelectionAfterValueChange(trackedAfterBackspace, domAfterValueRewrite, false, 10),
    ).toEqual({ start: 0, end: 0 })

    // No DOM selection available: fall back to the tracked caret.
    expect(
      resolveSelectionAfterValueChange(trackedAfterBackspace, null, false, 10),
    ).toEqual({ start: 4, end: 4 })
  })

  it('prefers live DOM caret/selection over stale tracked selection when DOM value matches', () => {
    // User tapped or dragged mobile caret handle to position 6 while tracked was still 0 or end
    expect(
      resolveSelectionForEdit({ start: 0, end: 0 }, { start: 6, end: 6 }, true, 12),
    ).toEqual({ start: 6, end: 6 })

    // User selected a range in the middle of the sentence
    expect(
      resolveSelectionForEdit({ start: 12, end: 12 }, { start: 3, end: 8 }, true, 12),
    ).toEqual({ start: 3, end: 8 })

    // Live DOM selection is clamped to current text length
    expect(
      resolveSelectionForEdit({ start: 2, end: 2 }, { start: 20, end: 25 }, true, 12),
    ).toEqual({ start: 12, end: 12 })

    // When DOM value does not match tracked value or DOM selection is null, fall back to tracked
    expect(
      resolveSelectionForEdit({ start: 4, end: 4 }, { start: 0, end: 0 }, false, 12),
    ).toEqual({ start: 4, end: 4 })
    expect(
      resolveSelectionForEdit({ start: 4, end: 4 }, null, true, 12),
    ).toEqual({ start: 4, end: 4 })
  })

  it('keeps mid-sentence caret consistent across sequential backspace and insert edits', () => {
    const initial = 'ciao mondo'
    const del1 = deleteBackwardAtSelection(initial, 4, 4)
    expect(del1).toEqual({ value: 'cia mondo', caret: 3 })

    const del2 = deleteBackwardAtSelection(del1.value, del1.caret, del1.caret)
    expect(del2).toEqual({ value: 'ci mondo', caret: 2 })

    const ins1 = insertTextAtSelection(del2.value, del2.caret, del2.caret, 'ao')
    expect(ins1).toEqual({ value: 'ciao mondo', caret: 4 })
  })

  it('inserts text at selection and replaces selected range', () => {
    expect(insertTextAtSelection('ciao', 4, 4, '!')).toEqual({
      value: 'ciao!',
      caret: 5,
    })
    expect(insertTextAtSelection('ciao mondo', 5, 10, 'Luna')).toEqual({
      value: 'ciao Luna',
      caret: 9,
    })
    expect(insertTextAtSelection('abc', -5, 99, 'x')).toEqual({
      value: 'x',
      caret: 1,
    })
  })

  it('deletes backward at caret including selections and surrogate pairs', () => {
    expect(deleteBackwardAtSelection('ciao', 4, 4)).toEqual({
      value: 'cia',
      caret: 3,
    })
    expect(deleteBackwardAtSelection('ciao mondo', 5, 10)).toEqual({
      value: 'ciao ',
      caret: 5,
    })
    expect(deleteBackwardAtSelection('ciao', 0, 0)).toEqual({
      value: 'ciao',
      caret: 0,
    })
    // Surrogate pair emoji (length 2 in UTF-16)
    expect(deleteBackwardAtSelection('hi😊!', 4, 4)).toEqual({
      value: 'hi!',
      caret: 2,
    })
  })

  it('detects auto-capitalization at start, newline, and after sentence punctuation', () => {
    expect(shouldAutoCapitalize('', 0)).toBe(true)
    expect(shouldAutoCapitalize('   ', 3)).toBe(true)
    expect(shouldAutoCapitalize('Ciao. ', 6)).toBe(true)
    expect(shouldAutoCapitalize('Come va? ', 9)).toBe(true)
    expect(shouldAutoCapitalize('Evviva! ', 8)).toBe(true)
    expect(shouldAutoCapitalize('Ciao\n', 5)).toBe(true)
    expect(shouldAutoCapitalize('Ciao', 4)).toBe(false)
    expect(shouldAutoCapitalize('Ciao ', 5)).toBe(false)
    expect(shouldAutoCapitalize('Ciao.', 5)).toBe(false)
  })

  it('applies double-space to period only after a word character and single trailing space', () => {
    expect(applyDoubleSpacePeriod('Ciao ', 5, 5)).toEqual({
      value: 'Ciao. ',
      caret: 6,
    })
    expect(applyDoubleSpacePeriod('Ciao  ', 6, 6)).toBeNull()
    expect(applyDoubleSpacePeriod(' ', 1, 1)).toBeNull()
    expect(applyDoubleSpacePeriod('Ciao. ', 6, 6)).toBeNull()
    expect(applyDoubleSpacePeriod('Ciao ', 2, 4)).toBeNull()
  })

  it('toggles Japanese dakuten, handakuten, and small kana rings', () => {
    expect(toggleJapaneseDakuten('か', 1, 1)).toEqual({ value: 'が', caret: 1 })
    expect(toggleJapaneseDakuten('が', 1, 1)).toEqual({ value: 'か', caret: 1 })
    expect(toggleJapaneseDakuten('は', 1, 1)).toEqual({ value: 'ば', caret: 1 })
    expect(toggleJapaneseDakuten('ば', 1, 1)).toEqual({ value: 'ぱ', caret: 1 })
    expect(toggleJapaneseDakuten('ぱ', 1, 1)).toEqual({ value: 'は', caret: 1 })
    expect(toggleJapaneseDakuten('つ', 1, 1)).toEqual({ value: 'づ', caret: 1 })
    expect(toggleJapaneseDakuten('づ', 1, 1)).toEqual({ value: 'っ', caret: 1 })
    expect(toggleJapaneseDakuten('っ', 1, 1)).toEqual({ value: 'つ', caret: 1 })
    expect(toggleJapaneseDakuten('a', 1, 1)).toBeNull()
  })

  it('cycles Japanese kana characters within a key group', () => {
    const group = ['あ', 'い', 'う', 'え', 'お']
    expect(cycleKanaCharacter('あ', 1, group)).toEqual({ value: 'い', caret: 1 })
    expect(cycleKanaCharacter('お', 1, group)).toEqual({ value: 'あ', caret: 1 })
    expect(cycleKanaCharacter('か', 1, group)).toBeNull()
  })
})
