import { describe, expect, it } from 'vitest'
import { selectBestSystemVoice, type SpeechVoiceLike } from '../tts'

const SAMPLE_VOICES: SpeechVoiceLike[] = [
  { name: 'Microsoft Cosimo - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft Elsa Online (Natural) - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft Diego Online (Natural) - Italian (Italy)', lang: 'it-IT' },
  { name: 'Microsoft David - English (United States)', lang: 'en-US' },
  { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US' },
]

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

  it('returns null gracefully when no voices match the requested language', () => {
    expect(selectBestSystemVoice([], 'chiara', 'it')).toBeNull()
  })
})
