import { describe, expect, it } from 'vitest'
import { formatCompanionPresenceContext } from '../../ai/context/prompts'
import { resolveTimeOfDay } from '../../components/CharacterCanvas'
import { IkiCharacterAdapter } from '../ikiPlayer'
import { buildSelfieFilename } from '../selfieComposer'

describe('Stage time-of-day resolver & zone interactions', () => {
  it('resolves auto time-of-day from JS local hour (morning, sunset, night)', () => {
    expect(resolveTimeOfDay('auto', new Date(2026, 5, 1, 9, 0))).toBe('morning')
    expect(resolveTimeOfDay('auto', new Date(2026, 5, 1, 16, 30))).toBe('sunset')
    expect(resolveTimeOfDay('auto', new Date(2026, 5, 1, 22, 15))).toBe('night')
    expect(resolveTimeOfDay('auto', new Date(2026, 5, 1, 3, 0))).toBe('night')
    expect(resolveTimeOfDay('sunset', new Date(2026, 5, 1, 9, 0))).toBe('sunset')
  })

  it('maps headpat, cheek, and body zones to distinct reactions', () => {
    const adapter = new IkiCharacterAdapter()
    const head = adapter.interactAt('head')
    expect(head.reaction).toBe('♥')
    expect(['smitten', 'smile', 'laugh']).toContain(head.emotion)

    const cheek = adapter.interactAt('cheek')
    expect(cheek.reaction).toBe('///')
    expect(['shy', 'embarrassed']).toContain(cheek.emotion)

    const body = adapter.interactAt('body')
    expect(body.reaction).toBe('✦')
    expect(['surprised', 'wink', 'puffed']).toContain(body.emotion)
  })

  it('transitions performance modes cleanly between suspended, eco, and full without throwing', () => {
    const adapter = new IkiCharacterAdapter()
    adapter.setPerformanceMode('suspended', { holdExpression: 'thinking', targetFps: 0 })
    adapter.playExpression('smile')
    adapter.setGazeTarget(0.5, 0.2)
    adapter.setPerformanceMode('eco', { targetFps: 24, autonomousIdle: false })
    adapter.setPerformanceMode('full', { targetFps: 60, autonomousIdle: true })
    adapter.destroy()
  })

  it('formats clean downloadable selfie filenames and embodied presence context', () => {
    const fname = buildSelfieFilename('Luna ♥', 'wink', new Date(2026, 11, 4, 14, 30, 5))
    expect(fname).toBe('luna-selfie-wink-20261204-143005.jpg')

    const ctxIt = formatCompanionPresenceContext('it', 'sakura', 'sunset')
    expect(ctxIt).toContain('[selfie]')
    expect(ctxIt).toContain('ciliegi')
    expect(ctxIt).toContain('tramonto')

    const ctxEn = formatCompanionPresenceContext('en', 'cafe', 'night')
    expect(ctxEn).toContain('[selfie]')
    expect(ctxEn).toContain('café')
  })
})
