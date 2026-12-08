import type { Language } from '../utils/i18n'

export type KeyboardLayer = 'letters' | 'symbols' | 'symbols2' | 'kana'
export type ShiftMode = 'off' | 'once' | 'locked'
export type SpecialKeyAction =
  | 'shift'
  | 'bksp'
  | 'enter'
  | 'space'
  | 'symbols'
  | 'symbols2'
  | 'letters'
  | 'kana'
  | 'dakuten'

export interface KeyDef {
  id: string
  label: string
  value?: string
  action?: SpecialKeyAction
  width?: number
  alternates?: string[]
  isLetter?: boolean
}

export interface TextEditResult {
  value: string
  caret: number
}

export interface SelectionRange {
  start: number
  end: number
}

/** Clamps a selection to the current text length, keeping `end >= start`. */
export function clampSelection(selection: SelectionRange, length: number): SelectionRange {
  const start = Math.max(0, Math.min(selection.start, length))
  const end = Math.max(start, Math.min(selection.end, length))
  return { start, end }
}

/**
 * Resolves the tracked caret after `textarea.value` was rewritten.
 *
 * For an edit made by our own keyboard, `tracked` is the exact caret we calculated and the
 * DOM caret is transiently wrong (browsers move it to 0 or to the end when `value` is
 * assigned programmatically): reading it back would send the NEXT edit to the start of the
 * line. For external value changes the DOM caret is authoritative instead.
 */
export function resolveSelectionAfterValueChange(
  tracked: SelectionRange,
  domSelection: SelectionRange | null,
  isSelfEdit: boolean,
  length: number,
): SelectionRange {
  return clampSelection(isSelfEdit ? tracked : domSelection ?? tracked, length)
}

/**
 * Resolves the selection to use immediately before applying a keyboard edit.
 *
 * When the textarea's DOM value matches our tracked value, its live `selectionStart` /
 * `selectionEnd` reflects the user's latest tap, drag-handle move, or selection even if
 * `selectionchange` / `click` arrived after `pointerup`. Otherwise fall back to `tracked`.
 */
export function resolveSelectionForEdit(
  tracked: SelectionRange,
  domSelection: SelectionRange | null,
  domValueMatches: boolean,
  length: number,
): SelectionRange {
  return clampSelection(domValueMatches && domSelection ? domSelection : tracked, length)
}

const LETTER_ALTERNATES: Record<string, string[]> = {
  a: ['à', 'á', 'â', 'ä'],
  e: ['è', 'é', 'ê', 'ë'],
  i: ['ì', 'í', 'î', 'ï'],
  o: ['ò', 'ó', 'ô', 'ö'],
  u: ['ù', 'ú', 'û', 'ü'],
  c: ['ç'],
  n: ['ñ'],
}

const IT_QUICK_BAR = ['à', 'è', 'é', 'ì', 'ò', 'ù', "'"]
const EN_QUICK_BAR = ["'", '?', '!', ',', '.', '-', '@']
const JA_QUICK_BAR = ['ー', '、', '。', '？', '！', '「', '」']

const DAKUTEN_RINGS: string[][] = [
  ['か', 'が'],
  ['き', 'ぎ'],
  ['く', 'ぐ'],
  ['け', 'げ'],
  ['こ', 'ご'],
  ['さ', 'ざ'],
  ['し', 'じ'],
  ['す', 'ず'],
  ['せ', 'ぜ'],
  ['そ', 'ぞ'],
  ['た', 'だ'],
  ['ち', 'ぢ'],
  ['つ', 'づ', 'っ'],
  ['て', 'で'],
  ['と', 'ど'],
  ['は', 'ば', 'ぱ'],
  ['ひ', 'び', 'ぴ'],
  ['ふ', 'ぶ', 'ぷ'],
  ['へ', 'べ', 'ぺ'],
  ['ほ', 'ぼ', 'ぽ'],
  ['う', 'ゔ'],
  ['あ', 'ぁ'],
  ['い', 'ぃ'],
  ['え', 'ぇ'],
  ['お', 'ぉ'],
  ['や', 'ゃ'],
  ['ゆ', 'ゅ'],
  ['よ', 'ょ'],
  ['わ', 'ゎ'],
]

const DAKUTEN_NEXT_MAP = new Map<string, string>()
for (const ring of DAKUTEN_RINGS) {
  for (let i = 0; i < ring.length; i++) {
    const current = ring[i]
    const next = ring[(i + 1) % ring.length]
    if (current && next) {
      DAKUTEN_NEXT_MAP.set(current, next)
    }
  }
}

export function getDefaultLayer(language: Language): KeyboardLayer {
  return language === 'ja' ? 'kana' : 'letters'
}

export function getQuickBarKeys(language: Language, shift: ShiftMode): string[] {
  if (language === 'it') {
    const upper = shift !== 'off'
    return IT_QUICK_BAR.map((ch) => (ch === "'" ? ch : upper ? ch.toUpperCase() : ch))
  }
  if (language === 'ja') {
    return [...JA_QUICK_BAR]
  }
  return [...EN_QUICK_BAR]
}

function makeLetterKey(ch: string, shift: ShiftMode): KeyDef {
  const upper = shift !== 'off'
  const label = upper ? ch.toUpperCase() : ch
  const baseAlternates = LETTER_ALTERNATES[ch]
  const alternates = baseAlternates
    ? baseAlternates.map((alt) => (upper ? alt.toUpperCase() : alt))
    : undefined
  return {
    id: `char-${ch}`,
    label,
    value: label,
    alternates,
    isLetter: true,
  }
}

function makeCharKey(
  ch: string,
  options?: { id?: string; width?: number; alternates?: string[] },
): KeyDef {
  return {
    id: options?.id ?? `char-${ch}`,
    label: ch,
    value: ch,
    width: options?.width,
    alternates: options?.alternates,
  }
}

export function getKeyboardRows(
  language: Language,
  layer: KeyboardLayer,
  shift: ShiftMode,
): { rows: KeyDef[][]; indentedRowIndices: number[] } {
  if (layer === 'kana') {
    return {
      rows: [
        [
          { id: 'letters', label: 'ABC', action: 'letters', width: 1.1 },
          makeCharKey('あ', { width: 1.5, alternates: ['あ', 'い', 'う', 'え', 'お'] }),
          makeCharKey('か', { width: 1.5, alternates: ['か', 'き', 'く', 'け', 'こ'] }),
          makeCharKey('さ', { width: 1.5, alternates: ['さ', 'し', 'す', 'せ', 'そ'] }),
          { id: 'bksp', label: '⌫', action: 'bksp', width: 1.2 },
        ],
        [
          { id: 'symbols', label: '123', action: 'symbols', width: 1.1 },
          makeCharKey('た', { width: 1.5, alternates: ['た', 'ち', 'つ', 'て', 'と'] }),
          makeCharKey('な', { width: 1.5, alternates: ['な', 'に', 'ぬ', 'ね', 'の'] }),
          makeCharKey('は', { width: 1.5, alternates: ['は', 'ひ', 'ふ', 'へ', 'ほ'] }),
          { id: 'space', label: '', action: 'space', width: 1.2 },
        ],
        [
          { id: 'dakuten', label: '゛゜', action: 'dakuten', width: 1.1 },
          makeCharKey('ま', { width: 1.5, alternates: ['ま', 'み', 'む', 'め', 'も'] }),
          makeCharKey('や', { width: 1.5, alternates: ['や', 'ゆ', 'よ'] }),
          makeCharKey('ら', { width: 1.5, alternates: ['ら', 'り', 'る', 'れ', 'ろ'] }),
          { id: 'enter', label: '', action: 'enter', width: 1.2 },
        ],
        [
          makeCharKey('、', { width: 1.1 }),
          makeCharKey('わ', { width: 1.5, alternates: ['わ', 'を', 'ん', 'ー'] }),
          makeCharKey('。', { width: 1.5, alternates: ['。', '？', '！', '…'] }),
          makeCharKey('ー', { width: 1.5 }),
          makeCharKey('？', { width: 1.2 }),
        ],
      ],
      indentedRowIndices: [],
    }
  }

  if (layer === 'symbols') {
    const currency = language === 'it' ? '€' : language === 'ja' ? '¥' : '$'
    const backAction: SpecialKeyAction = language === 'ja' ? 'kana' : 'letters'
    const backLabel = language === 'ja' ? 'あ' : 'ABC'
    return {
      rows: [
        ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((ch) => makeCharKey(ch)),
        ['@', '#', currency, '_', '&', '-', '+', '(', ')', '/'].map((ch) => makeCharKey(ch)),
        [
          { id: 'symbols2', label: '=\\<', action: 'symbols2', width: 1.45 },
          ...['*', '"', "'", ':', ';', '!', '?'].map((ch) => makeCharKey(ch)),
          { id: 'bksp', label: '⌫', action: 'bksp', width: 1.45 },
        ],
        [
          { id: 'back-letters', label: backLabel, action: backAction, width: 1.45 },
          makeCharKey(','),
          { id: 'space', label: '', action: 'space', width: 4.5 },
          makeCharKey('.'),
          { id: 'enter', label: '', action: 'enter', width: 1.75 },
        ],
      ],
      indentedRowIndices: [],
    }
  }

  if (layer === 'symbols2') {
    const backAction: SpecialKeyAction = language === 'ja' ? 'kana' : 'letters'
    const backLabel = language === 'ja' ? 'あ' : 'ABC'
    return {
      rows: [
        ['~', '`', '|', '•', '^', '°', '=', '{', '}', '\\'].map((ch) => makeCharKey(ch)),
        ['£', '$', '€', '¥', '%', '©', '®', '™', '[', ']'].map((ch) => makeCharKey(ch)),
        [
          { id: 'symbols-back', label: '123', action: 'symbols', width: 1.45 },
          ...['<', '>', '«', '»', '¿', '¡', '…'].map((ch) => makeCharKey(ch)),
          { id: 'bksp', label: '⌫', action: 'bksp', width: 1.45 },
        ],
        [
          { id: 'back-letters', label: backLabel, action: backAction, width: 1.45 },
          makeCharKey(','),
          { id: 'space', label: '', action: 'space', width: 4.5 },
          makeCharKey('.'),
          { id: 'enter', label: '', action: 'enter', width: 1.75 },
        ],
      ],
      indentedRowIndices: [],
    }
  }

  // Default: 'letters'
  const row1 = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'].map((ch) =>
    makeLetterKey(ch, shift),
  )
  const row2 = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'].map((ch) =>
    makeLetterKey(ch, shift),
  )
  const row3: KeyDef[] = [
    { id: 'shift', label: shift === 'locked' ? '⇪' : '⇧', action: 'shift', width: 1.45 },
    ...['z', 'x', 'c', 'v', 'b', 'n', 'm'].map((ch) => makeLetterKey(ch, shift)),
    { id: 'bksp', label: '⌫', action: 'bksp', width: 1.45 },
  ]
  const row4: KeyDef[] =
    language === 'ja'
      ? [
          { id: 'kana', label: 'あ', action: 'kana', width: 1.25 },
          { id: 'symbols', label: '123', action: 'symbols', width: 1.2 },
          { id: 'space', label: '', action: 'space', width: 4.2 },
          makeCharKey('.', { width: 1, alternates: ['.', '?', '!', ',', "'"] }),
          { id: 'enter', label: '', action: 'enter', width: 1.75 },
        ]
      : [
          { id: 'symbols', label: '?123', action: 'symbols', width: 1.45 },
          makeCharKey(',', { width: 1, alternates: [',', ';', ':', "'", '"'] }),
          { id: 'space', label: '', action: 'space', width: 4.5 },
          makeCharKey('.', { width: 1, alternates: ['.', '?', '!', '…', ','] }),
          { id: 'enter', label: '', action: 'enter', width: 1.75 },
        ]

  return {
    rows: [row1, row2, row3, row4],
    indentedRowIndices: [1],
  }
}

function clampRange(value: string, start: number, end: number): [number, number] {
  const s = Math.max(0, Math.min(start, value.length))
  const e = Math.max(s, Math.min(end, value.length))
  return [s, e]
}

export function insertTextAtSelection(
  value: string,
  start: number,
  end: number,
  text: string,
): TextEditResult {
  const [s, e] = clampRange(value, start, end)
  const next = value.slice(0, s) + text + value.slice(e)
  return {
    value: next,
    caret: s + text.length,
  }
}

export function deleteBackwardAtSelection(
  value: string,
  start: number,
  end: number,
): TextEditResult {
  const [s, e] = clampRange(value, start, end)
  if (e > s) {
    return {
      value: value.slice(0, s) + value.slice(e),
      caret: s,
    }
  }
  if (s === 0) {
    return { value, caret: 0 }
  }
  const before = value.slice(0, s)
  const codePoints = Array.from(before)
  codePoints.pop()
  const nextBefore = codePoints.join('')
  return {
    value: nextBefore + value.slice(s),
    caret: nextBefore.length,
  }
}

export function shouldAutoCapitalize(value: string, caret: number): boolean {
  const clamped = Math.max(0, Math.min(caret, value.length))
  const before = value.slice(0, clamped)
  if (before.trim().length === 0) return true
  if (/\n$/.test(before)) return true
  if (/[.!?]\s+$/.test(before)) return true
  return false
}

export function applyDoubleSpacePeriod(
  value: string,
  start: number,
  end: number,
): TextEditResult | null {
  const [s, e] = clampRange(value, start, end)
  if (s !== e || s < 2) return null
  if (value[s - 1] !== ' ') return null
  const prevChar = value[s - 2]
  if (!prevChar || !/[\p{L}\p{N})"'»]/u.test(prevChar)) return null
  const next = value.slice(0, s - 1) + '. ' + value.slice(s)
  return {
    value: next,
    caret: s + 1,
  }
}

export function toggleJapaneseDakuten(
  value: string,
  start: number,
  end: number,
): TextEditResult | null {
  const [s, e] = clampRange(value, start, end)
  if (s !== e || s < 1) return null
  const prevChar = value[s - 1]
  const replacement = prevChar ? DAKUTEN_NEXT_MAP.get(prevChar) : undefined
  if (!replacement) return null
  const next = value.slice(0, s - 1) + replacement + value.slice(s)
  return {
    value: next,
    caret: s,
  }
}

export function cycleKanaCharacter(
  value: string,
  caret: number,
  group: string[],
): TextEditResult | null {
  if (group.length === 0) return null
  const clamped = Math.max(0, Math.min(caret, value.length))
  if (clamped < 1) return null
  const prevChar = value[clamped - 1]
  if (!prevChar) return null
  const idx = group.indexOf(prevChar)
  if (idx === -1) return null
  const nextChar = group[(idx + 1) % group.length]
  if (!nextChar) return null
  const next = value.slice(0, clamped - 1) + nextChar + value.slice(clamped)
  return {
    value: next,
    caret: clamped,
  }
}
