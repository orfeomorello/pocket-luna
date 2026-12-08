import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectBestSystemVoice, WebSpeechTtsEngine, type SpeechVoiceLike } from '../tts'

const SAMPLE_VOICES: SpeechVoiceLike[] = [
  { name: 'Microsoft Cosimo - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft Elsa Online (Natural) - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft Diego Online (Natural) - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft David - English (United States)', lang: 'en-US' },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('selectBestSystemVoice', () => {
  it('picks a natural Italian female voice for chiara and male voice for lorenzo', () => {
    const female = selectBestSystemVoice(SAMPLE_VOICES, 'chiara', 'it')
    expect(female?.name).toContain('Elsa')

    const male = selectBestSystemVoice(SAMPLE_VOICES, 'lorenzo', 'it')
    expect(male?.name).toContain('Diego')
  })

  it('picks matching English persona voices when language is en', () => {
    const femaleEn = selectBestSystemVoice(SAMPLE_VOICES, 'chiara', 'en')
    expect(femaleEn?.name).toContain('Aria')

    const maleEn = selectBestSystemVoice(SAMPLE_VOICES, 'lorenzo', 'en')
    expect(maleEn?.name).toContain('David')
  })

  it('prefers an offline system voice over a remote voice', () => {
    const localVoice = selectBestSystemVoice(
      [
        { name: 'Google Italiano Online', lang: 'it-IT', localService: false },
        { name: 'Elsa', lang: 'it-IT', localService: true },
      ],
      'chiara',
      'it',
    )
    expect(localVoice?.name).toBe('Elsa')
  })

  it('returns null when only remote voices are available offline', () => {
    expect(
      selectBestSystemVoice(
        [{ name: 'Google Italiano Online', lang: 'it-IT', localService: false }],
        'chiara',
        'it',
      ),
    ).toBeNull()
  })

  it('returns null gracefully when no voices match the requested language', () => {
    expect(selectBestSystemVoice([], 'chiara', 'it')).toBeNull()
  })
})

describe('WebSpeechTtsEngine offline voices', () => {
  it('does not fall back to the browser default when only remote voices exist', async () => {
    const speak = vi.fn()
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    vi.stubGlobal('window', {
      speechSynthesis: {
        speaking: false,
        pending: false,
        getVoices: () => [{ name: 'Google Italiano Online', lang: 'it-IT', localService: false }],
        cancel: vi.fn(),
        speak,
      },
    })

    const result = await new WebSpeechTtsEngine().speak('Ciao', { voice: 'chiara', speed: 1, pitch: 1 })

    expect(result).toEqual({ spokenLive: false })
    expect(speak).not.toHaveBeenCalled()
  })
})
