import { describe, expect, it } from 'vitest'
import type { Language } from '../../utils/i18n'
import {
  applyDoubleSpacePeriod,
  cycleKanaCharacter,
  deleteBackwardAtSelection,
  getDefaultLayer,
  getKeyboardRows,
  getQuickBarKeys,
  insertTextAtSelection,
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
