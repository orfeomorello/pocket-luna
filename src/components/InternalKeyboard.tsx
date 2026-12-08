import './InternalKeyboard.css'
import type { RefObject } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { t, type Language } from '../utils/i18n'
import {
  applyDoubleSpacePeriod,
  clampSelection,
  cycleKanaCharacter,
  deleteBackwardAtSelection,
  getDefaultLayer,
  resolveSelectionAfterValueChange,
  resolveSelectionForEdit,
  getKeyboardRows,
  getQuickBarKeys,
  insertTextAtSelection,
  shouldAutoCapitalize,
  toggleJapaneseDakuten,
  type KeyboardLayer,
  type KeyDef,
  type SelectionRange,
  type ShiftMode,
} from './internalKeyboardLayout'

export interface InternalKeyboardProps {
  value: string
  language: Language
  textareaRef: RefObject<HTMLTextAreaElement | null>
  onChange: (value: string) => void
  onSend: () => void
  onClose: () => void
}

interface ActivePreview {
  keyId: string
  label: string
  value: string
  isLetter: boolean
  alternates?: string[]
  left: number
  top: number
  showAlternates: boolean
  activeAltIndex: number
}

const LONG_PRESS_MS = 320
const BKSP_INITIAL_DELAY_MS = 380
const BKSP_REPEAT_MS = 65
const DOUBLE_TAP_SHIFT_MS = 400
const DOUBLE_SPACE_MS = 350
const KANA_CYCLE_MS = 700

function vibrateTap() {
  try {
    navigator.vibrate?.(8)
  } catch {
    // Ignore when Vibration API is unavailable or blocked
  }
}

export default function InternalKeyboard({
  value,
  language,
  textareaRef,
  onChange,
  onSend,
  onClose,
}: InternalKeyboardProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const alternatesRef = useRef<HTMLDivElement>(null)

  const valueRef = useRef(value)
  const lastPropValueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const onSendRef = useRef(onSend)
  if (value !== lastPropValueRef.current) {
    lastPropValueRef.current = value
    valueRef.current = value
  }
  onChangeRef.current = onChange
  onSendRef.current = onSend

  const selectionRef = useRef<{ start: number; end: number }>({
    start: textareaRef.current?.selectionStart ?? value.length,
    end: textareaRef.current?.selectionEnd ?? value.length,
  })

  const [layer, setLayer] = useState<KeyboardLayer>(() => getDefaultLayer(language))
  const [shift, setShift] = useState<ShiftMode>(() =>
    language !== 'ja' && shouldAutoCapitalize(value, selectionRef.current.start)
      ? 'once'
      : 'off',
  )
  const [activePreview, setActivePreview] = useState<ActivePreview | null>(null)
  const [pressedSpecialId, setPressedSpecialId] = useState<string | null>(null)

  const layerRef = useRef(layer)
  const shiftRef = useRef(shift)
  layerRef.current = layer
  shiftRef.current = shift

  const activePreviewRef = useRef<ActivePreview | null>(null)
  activePreviewRef.current = activePreview

  const activePointerIdRef = useRef<number | null>(null)
  const bkspPointerIdRef = useRef<number | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const bkspDelayTimerRef = useRef<number | null>(null)
  const bkspRepeatTimerRef = useRef<number | null>(null)
  const pendingSelfEditRef = useRef<{ value: string; caret: number } | null>(null)
  const isApplyingEditRef = useRef(false)
  const lastShiftTapRef = useRef<number>(0)
  const lastSpaceTapRef = useRef<number>(0)
  const lastKanaTapRef = useRef<{ keyId: string; at: number } | null>(null)

  const keyLookupRef = useRef<Map<string, KeyDef>>(new Map())

  const getLiveSelection = useCallback((): SelectionRange => {
    const textarea = textareaRef.current
    const currentVal = valueRef.current
    const domSelection =
      textarea && textarea.selectionStart !== null
        ? { start: textarea.selectionStart, end: textarea.selectionEnd ?? textarea.selectionStart }
        : null
    const domValueMatches = Boolean(textarea && textarea.value === currentVal)
    const resolved = resolveSelectionForEdit(
      selectionRef.current,
      domSelection,
      domValueMatches,
      currentVal.length,
    )
    selectionRef.current = resolved
    return resolved
  }, [textareaRef])

  // Reset layer and auto-cap when language changes
  useEffect(() => {
    const nextLayer = getDefaultLayer(language)
    setLayer(nextLayer)
    const caret = getLiveSelection().start
    setShift(language !== 'ja' && shouldAutoCapitalize(valueRef.current, caret) ? 'once' : 'off')
    lastKanaTapRef.current = null
  }, [getLiveSelection, language])

  // Keep the tracked selection in sync after value prop commits.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const pending = pendingSelfEditRef.current
    if (pending && pending.value === value) {
      pendingSelfEditRef.current = null
      const nextCaret = Math.max(0, Math.min(pending.caret, value.length))
      selectionRef.current = { start: nextCaret, end: nextCaret }
      if (textarea && (textarea.selectionStart !== nextCaret || textarea.selectionEnd !== nextCaret)) {
        isApplyingEditRef.current = true
        try {
          textarea.setSelectionRange(nextCaret, nextCaret)
        } catch {
          // Ignore if element is not focusable/selectable
        } finally {
          isApplyingEditRef.current = false
        }
      }
      return
    }

    if (pending && valueRef.current === pending.value) {
      return
    }

    pendingSelfEditRef.current = null
    const domSelection =
      textarea && textarea.selectionStart !== null
        ? { start: textarea.selectionStart, end: textarea.selectionEnd ?? textarea.selectionStart }
        : null
    selectionRef.current = resolveSelectionAfterValueChange(
      selectionRef.current,
      domSelection,
      false,
      value.length,
    )
  }, [textareaRef, value])

  // Sync selection from textarea user interactions (taps, clicks, drag handles)
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return

    const syncFromTextarea = () => {
      if (isApplyingEditRef.current) return
      if (textarea.value !== valueRef.current) return
      if (textarea.selectionStart === null) return
      const next = clampSelection(
        {
          start: textarea.selectionStart,
          end: textarea.selectionEnd ?? textarea.selectionStart,
        },
        valueRef.current.length,
      )
      if (next.start !== selectionRef.current.start || next.end !== selectionRef.current.end) {
        lastKanaTapRef.current = null
        lastSpaceTapRef.current = 0
      }
      selectionRef.current = next
    }

    const handleDocumentSelectionChange = () => {
      if (document.activeElement === textarea) {
        syncFromTextarea()
      }
    }

    textarea.addEventListener('select', syncFromTextarea)
    textarea.addEventListener('keyup', syncFromTextarea)
    textarea.addEventListener('click', syncFromTextarea)
    textarea.addEventListener('pointerup', syncFromTextarea)
    textarea.addEventListener('focus', syncFromTextarea)
    textarea.addEventListener('selectionchange', syncFromTextarea)
    document.addEventListener('selectionchange', handleDocumentSelectionChange)

    return () => {
      textarea.removeEventListener('select', syncFromTextarea)
      textarea.removeEventListener('keyup', syncFromTextarea)
      textarea.removeEventListener('click', syncFromTextarea)
      textarea.removeEventListener('pointerup', syncFromTextarea)
      textarea.removeEventListener('focus', syncFromTextarea)
      textarea.removeEventListener('selectionchange', syncFromTextarea)
      document.removeEventListener('selectionchange', handleDocumentSelectionChange)
    }
  }, [textareaRef])

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }, [])

  const stopBackspaceRepeat = useCallback(() => {
    bkspPointerIdRef.current = null
    if (bkspDelayTimerRef.current !== null) {
      window.clearTimeout(bkspDelayTimerRef.current)
      bkspDelayTimerRef.current = null
    }
    if (bkspRepeatTimerRef.current !== null) {
      window.clearInterval(bkspRepeatTimerRef.current)
      bkspRepeatTimerRef.current = null
    }
    setPressedSpecialId((prev) => (prev === 'bksp' ? null : prev))
  }, [])

  const applyEdit = useCallback(
    (nextValue: string, nextCaret: number) => {
      const prevValue = valueRef.current
      const clampedCaret = Math.max(0, Math.min(nextCaret, nextValue.length))
      valueRef.current = nextValue
      selectionRef.current = { start: clampedCaret, end: clampedCaret }

      const textarea = textareaRef.current
      if (textarea) {
        isApplyingEditRef.current = true
        try {
          const prevScrollTop = textarea.scrollTop
          if (document.activeElement !== textarea) {
            textarea.focus({ preventScroll: true })
          }
          if (textarea.value !== nextValue) {
            textarea.value = nextValue
          }
          textarea.setSelectionRange(clampedCaret, clampedCaret)
          if (clampedCaret >= nextValue.length) {
            textarea.scrollTop = textarea.scrollHeight
          } else {
            textarea.scrollTop = prevScrollTop
          }
        } catch {
          // Ignore if element is not focusable/selectable
        } finally {
          isApplyingEditRef.current = false
        }
      }

      if (nextValue !== prevValue) {
        pendingSelfEditRef.current = { value: nextValue, caret: clampedCaret }
        onChangeRef.current(nextValue)
      } else {
        pendingSelfEditRef.current = null
      }
    },
    [textareaRef],
  )

  const commitCharacter = useCallback(
    (
      keyId: string,
      charToInsert: string,
      isLetter: boolean,
      alternates?: string[],
      usedAlternate?: boolean,
    ) => {
      const currentVal = valueRef.current
      const { start, end } = getLiveSelection()
      const now = Date.now()

      // Multi-tap cycling in Japanese kana mode when tapping the same kana key quickly
      if (
        !usedAlternate &&
        layerRef.current === 'kana' &&
        alternates &&
        alternates.length > 1 &&
        start === end &&
        lastKanaTapRef.current &&
        lastKanaTapRef.current.keyId === keyId &&
        now - lastKanaTapRef.current.at <= KANA_CYCLE_MS
      ) {
        const cycled = cycleKanaCharacter(currentVal, start, alternates)
        if (cycled) {
          lastKanaTapRef.current = { keyId, at: now }
          applyEdit(cycled.value, cycled.caret)
          vibrateTap()
          return
        }
      }

      const result = insertTextAtSelection(currentVal, start, end, charToInsert)
      applyEdit(result.value, result.caret)
      vibrateTap()

      if (layerRef.current === 'kana' && alternates && alternates.length > 1 && !usedAlternate) {
        lastKanaTapRef.current = { keyId, at: now }
      } else {
        lastKanaTapRef.current = null
      }

      if (language !== 'ja') {
        if (isLetter && shiftRef.current === 'once') {
          setShift('off')
        } else if (
          shiftRef.current === 'off' &&
          shouldAutoCapitalize(result.value, result.caret)
        ) {
          setShift('once')
        }
      }
    },
    [applyEdit, getLiveSelection, language],
  )

  const commitPreview = useCallback(
    (preview: ActivePreview) => {
      const usedAlternate = preview.showAlternates && Boolean(preview.alternates?.length)
      const chosen =
        usedAlternate && preview.alternates
          ? (preview.alternates[preview.activeAltIndex] ?? preview.value)
          : preview.value
      commitCharacter(preview.keyId, chosen, preview.isLetter, preview.alternates, usedAlternate)
    },
    [commitCharacter],
  )

  const computeKeyPosition = useCallback((el: HTMLElement): { left: number; top: number } => {
    const root = rootRef.current
    const rect = el.getBoundingClientRect()
    if (!root) {
      return { left: rect.left + rect.width / 2, top: rect.top }
    }
    const rootRect = root.getBoundingClientRect()
    return {
      left: rect.left - rootRect.left + rect.width / 2,
      top: rect.top - rootRect.top,
    }
  }, [])

  const startPreviewForKey = useCallback(
    (
      keyId: string,
      label: string,
      charValue: string,
      isLetter: boolean,
      alternates: string[] | undefined,
      el: HTMLElement,
    ) => {
      clearLongPressTimer()
      const { left, top } = computeKeyPosition(el)
      setActivePreview({
        keyId,
        label,
        value: charValue,
        isLetter,
        alternates,
        left,
        top,
        showAlternates: false,
        activeAltIndex: 0,
      })

      if (alternates && alternates.length > 0) {
        longPressTimerRef.current = window.setTimeout(() => {
          setActivePreview((prev) => {
            if (!prev || prev.keyId !== keyId || !prev.alternates?.length) return prev
            return {
              ...prev,
              showAlternates: true,
              activeAltIndex: 0,
            }
          })
          vibrateTap()
        }, LONG_PRESS_MS)
      }
    },
    [clearLongPressTimer, computeKeyPosition],
  )

  // Clamp .ik-alternates inside .internal-keyboard horizontally whenever shown
  useEffect(() => {
    if (!activePreview?.showAlternates) return
    const altEl = alternatesRef.current
    const rootEl = rootRef.current
    if (!altEl || !rootEl) return

    const rootWidth = rootEl.clientWidth
    const altWidth = altEl.offsetWidth
    const half = altWidth / 2
    const minCenter = half + 6
    const maxCenter = Math.max(minCenter, rootWidth - half - 6)
    const clampedLeft = Math.max(minCenter, Math.min(activePreview.left, maxCenter))
    altEl.style.left = `${clampedLeft}px`
  }, [activePreview?.showAlternates, activePreview?.left, activePreview?.keyId])

  // Window pointer tracking while a character key is pressed
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (activePointerIdRef.current !== e.pointerId) return
      const current = activePreviewRef.current

      if (current?.showAlternates && alternatesRef.current) {
        const items = alternatesRef.current.querySelectorAll<HTMLElement>('[data-alt-index]')
        if (items.length === 0) return
        let bestIndex = 0
        let bestDist = Infinity
        items.forEach((item, idx) => {
          const r = item.getBoundingClientRect()
          const center = r.left + r.width / 2
          const dist = Math.abs(e.clientX - center)
          if (dist < bestDist) {
            bestDist = dist
            bestIndex = idx
          }
        })
        if (bestIndex !== current.activeAltIndex) {
          setActivePreview((prev) => (prev ? { ...prev, activeAltIndex: bestIndex } : null))
        }
        return
      }

      const hit = document.elementFromPoint(e.clientX, e.clientY)
      const slotEl = hit?.closest<HTMLElement>('[data-char-key-id]')
      if (!slotEl) {
        if (current) {
          clearLongPressTimer()
          setActivePreview(null)
        }
        return
      }

      const hitId = slotEl.dataset.charKeyId
      if (!hitId || current?.keyId === hitId) return

      const def = keyLookupRef.current.get(hitId)
      if (!def || def.value === undefined) return
      startPreviewForKey(
        def.id,
        def.label,
        def.value,
        Boolean(def.isLetter),
        def.alternates,
        slotEl,
      )
    }

    const handlePointerUp = (e: PointerEvent) => {
      if (bkspPointerIdRef.current === e.pointerId) {
        stopBackspaceRepeat()
      }
      if (activePointerIdRef.current !== e.pointerId) return
      activePointerIdRef.current = null
      clearLongPressTimer()
      const current = activePreviewRef.current
      setActivePreview(null)
      if (current) {
        commitPreview(current)
      }
    }

    const handlePointerCancel = (e: PointerEvent) => {
      if (bkspPointerIdRef.current === e.pointerId) {
        stopBackspaceRepeat()
      }
      if (activePointerIdRef.current !== e.pointerId) return
      activePointerIdRef.current = null
      clearLongPressTimer()
      setActivePreview(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [clearLongPressTimer, commitPreview, startPreviewForKey, stopBackspaceRepeat])

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      clearLongPressTimer()
      stopBackspaceRepeat()
    }
  }, [clearLongPressTimer, stopBackspaceRepeat])

  const handleBackspaceOnce = useCallback(() => {
    lastKanaTapRef.current = null
    const { start, end } = getLiveSelection()
    const result = deleteBackwardAtSelection(valueRef.current, start, end)
    applyEdit(result.value, result.caret)
    vibrateTap()

    if (
      language !== 'ja' &&
      shiftRef.current === 'off' &&
      shouldAutoCapitalize(result.value, result.caret)
    ) {
      setShift('once')
    }
  }, [applyEdit, getLiveSelection, language])

  const handleSpecialAction = useCallback(
    (action: NonNullable<KeyDef['action']>) => {
      lastKanaTapRef.current = null

      if (action === 'enter') {
        vibrateTap()
        onSendRef.current()
        return
      }

      if (action === 'shift') {
        const now = Date.now()
        setShift((prev) => {
          if (prev === 'locked') return 'off'
          if (prev === 'once') {
            return now - lastShiftTapRef.current <= DOUBLE_TAP_SHIFT_MS ? 'locked' : 'off'
          }
          return 'once'
        })
        lastShiftTapRef.current = now
        vibrateTap()
        return
      }

      if (action === 'symbols' || action === 'symbols2' || action === 'letters' || action === 'kana') {
        setLayer(action)
        vibrateTap()
        return
      }

      if (action === 'space') {
        const now = Date.now()
        const { start, end } = getLiveSelection()
        if (
          language !== 'ja' &&
          layerRef.current === 'letters' &&
          now - lastSpaceTapRef.current <= DOUBLE_SPACE_MS
        ) {
          const periodResult = applyDoubleSpacePeriod(valueRef.current, start, end)
          if (periodResult) {
            lastSpaceTapRef.current = 0
            applyEdit(periodResult.value, periodResult.caret)
            if (shiftRef.current === 'off') {
              setShift('once')
            }
            vibrateTap()
            return
          }
        }

        lastSpaceTapRef.current = now
        const spaceChar = layerRef.current === 'kana' ? '　' : ' '
        const result = insertTextAtSelection(valueRef.current, start, end, spaceChar)
        applyEdit(result.value, result.caret)
        vibrateTap()

        if (
          language !== 'ja' &&
          shiftRef.current === 'off' &&
          shouldAutoCapitalize(result.value, result.caret)
        ) {
          setShift('once')
        }
        return
      }

      if (action === 'dakuten') {
        const { start, end } = getLiveSelection()
        const result = toggleJapaneseDakuten(valueRef.current, start, end)
        if (result) {
          applyEdit(result.value, result.caret)
          vibrateTap()
        }
      }
    },
    [applyEdit, getLiveSelection, language],
  )

  const quickKeys = useMemo(() => getQuickBarKeys(language, shift), [language, shift])
  const { rows, indentedRowIndices } = useMemo(
    () => getKeyboardRows(language, layer, shift),
    [language, layer, shift],
  )

  // Rebuild lookup map for hit-testing & quick-bar keys
  const lookupMap = new Map<string, KeyDef>()
  for (const qk of quickKeys) {
    const id = `quick-${qk}`
    lookupMap.set(id, { id, label: qk, value: qk, isLetter: false })
  }
  for (const row of rows) {
    for (const k of row) {
      if (k.value !== undefined) {
        lookupMap.set(k.id, k)
      }
    }
  }
  keyLookupRef.current = lookupMap

  const handleCharPointerDown = (e: PointerEvent, def: KeyDef) => {
    e.preventDefault()
    if (def.value === undefined) return

    // Two-thumb fast typing: commit any currently held character key first
    if (activePointerIdRef.current !== null && activePreviewRef.current) {
      commitPreview(activePreviewRef.current)
    }

    activePointerIdRef.current = e.pointerId
    const targetEl = e.currentTarget as HTMLElement
    startPreviewForKey(
      def.id,
      def.label,
      def.value,
      Boolean(def.isLetter),
      def.alternates,
      targetEl,
    )
  }

  const handleSpecialPointerDown = (e: PointerEvent, def: KeyDef) => {
    e.preventDefault()
    if (!def.action) return

    if (def.action === 'bksp') {
      stopBackspaceRepeat()
      bkspPointerIdRef.current = e.pointerId
      setPressedSpecialId('bksp')
      handleBackspaceOnce()
      bkspDelayTimerRef.current = window.setTimeout(() => {
        bkspRepeatTimerRef.current = window.setInterval(() => {
          handleBackspaceOnce()
        }, BKSP_REPEAT_MS)
      }, BKSP_INITIAL_DELAY_MS)
      return
    }

    if (def.action === 'enter') {
      setPressedSpecialId('enter')
      return
    }

    setPressedSpecialId(def.id)
    handleSpecialAction(def.action)
  }

  const getAriaLabel = (def: KeyDef): string => {
    switch (def.action) {
      case 'bksp':
        return t(language, 'input.keyboardBackspace')
      case 'enter':
        return t(language, 'input.keyboardEnter')
      case 'shift':
        return shift === 'locked'
          ? t(language, 'input.keyboardCaps')
          : t(language, 'input.keyboardShift')
      case 'space':
        return t(language, 'input.keyboardSpace')
      case 'symbols':
      case 'symbols2':
        return t(language, 'input.keyboardSymbols')
      case 'letters':
      case 'kana':
        return t(language, 'input.keyboardLetters')
      case 'dakuten':
        return '゛゜'
      default:
        return def.label
    }
  }

  const spaceLabel = t(language, 'input.keyboardSpace')
  const enterLabel = t(language, 'input.keyboardEnter')

  return (
    <div
      ref={rootRef}
      class="internal-keyboard"
      role="group"
      aria-label={t(language, 'input.keyboardTitle')}
      onPointerDown={(e) => {
        e.stopPropagation()
        if (!(e.target as HTMLElement | null)?.closest('.ik-close-btn')) {
          e.preventDefault()
        }
      }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
    >
      <div class="ik-inner">
        <div class="ik-toolbar">
          <div class="ik-quick-bar" role="group" aria-label={t(language, 'input.keyboardTitle')}>
            {quickKeys.map((qk) => {
              const id = `quick-${qk}`
              const def: KeyDef = { id, label: qk, value: qk, isLetter: false }
              const isPressed = activePreview?.keyId === id
              return (
                <button
                  key={id}
                  type="button"
                  data-char-key-id={id}
                  class={`ik-quick-key${isPressed ? ' ik-key--pressed' : ''}`}
                  onPointerDown={(e) => handleCharPointerDown(e, def)}
                >
                  {qk}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            class="ik-close-btn"
            aria-label={t(language, 'input.keyboardClose')}
            title={t(language, 'input.keyboardClose')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div class="ik-rows">
          {rows.map((row, rowIdx) => {
            const isIndented = indentedRowIndices.includes(rowIdx)
            return (
              <div key={rowIdx} class={`ik-row${isIndented ? ' ik-row--indented' : ''}`}>
                {row.map((def, colIdx) => {
                  const isChar = def.value !== undefined && !def.action
                  const isPressed = isChar
                    ? activePreview?.keyId === def.id
                    : pressedSpecialId === def.id

                  const keyClasses = ['ik-key']
                  if (def.action && def.action !== 'space' && def.action !== 'enter') {
                    keyClasses.push('ik-key--fn')
                  }
                  if (def.action === 'enter') {
                    keyClasses.push('ik-key--enter')
                  }
                  if (def.action === 'space') {
                    keyClasses.push('ik-key--space')
                  }
                  if (def.action === 'shift') {
                    if (shift === 'once') keyClasses.push('ik-key--shift-active')
                    if (shift === 'locked') keyClasses.push('ik-key--shift-locked')
                  }
                  if (def.alternates && def.alternates.length > 0) {
                    keyClasses.push('ik-key--has-alt')
                  }
                  if (isPressed) {
                    keyClasses.push('ik-key--pressed')
                  }

                  const displayLabel =
                    def.action === 'space'
                      ? spaceLabel
                      : def.action === 'enter'
                        ? enterLabel
                        : def.label

                  return (
                    <div
                      key={`${rowIdx}-${colIdx}`}
                      class="ik-key-slot"
                      style={{ flex: def.width ?? 1 }}
                      data-char-key-id={isChar ? def.id : undefined}
                      onPointerDown={
                        isChar
                          ? (e) => handleCharPointerDown(e, def)
                          : (e) => handleSpecialPointerDown(e, def)
                      }
                      onPointerUp={
                        !isChar
                          ? () => {
                              if (def.action === 'bksp') stopBackspaceRepeat()
                              if (def.action === 'enter' && pressedSpecialId === 'enter') {
                                setPressedSpecialId(null)
                                handleSpecialAction('enter')
                                return
                              }
                              setPressedSpecialId(null)
                            }
                          : undefined
                      }
                      onPointerCancel={
                        !isChar
                          ? () => {
                              if (def.action === 'bksp') stopBackspaceRepeat()
                              setPressedSpecialId(null)
                            }
                          : undefined
                      }
                      onPointerLeave={
                        def.action === 'bksp' ? () => stopBackspaceRepeat() : undefined
                      }
                    >
                      <button
                        type="button"
                        class={keyClasses.join(' ')}
                        aria-label={getAriaLabel(def)}
                      >
                        {displayLabel}
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      {activePreview && !activePreview.showAlternates && (
        <div
          class="ik-popup"
          aria-hidden="true"
          style={{
            left: `${activePreview.left}px`,
            top: `${activePreview.top}px`,
          }}
        >
          {activePreview.label}
        </div>
      )}

      {activePreview && activePreview.showAlternates && activePreview.alternates && (
        <div
          ref={alternatesRef}
          class="ik-alternates"
          role="listbox"
          style={{
            left: `${activePreview.left}px`,
            top: `${activePreview.top}px`,
          }}
        >
          {activePreview.alternates.map((alt, idx) => (
            <span
              key={alt}
              data-alt-index={idx}
              role="option"
              aria-selected={idx === activePreview.activeAltIndex}
              class={`ik-alt-item${idx === activePreview.activeAltIndex ? ' ik-alt-item--active' : ''}`}
            >
              {alt}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
