import { describe, expect, it } from 'vitest'
import {
  buildSelfieFallbackCaption,
  detectSelfieIntent,
  isAiPhotoRefusal,
} from '../selfieIntent'

describe('detectSelfieIntent', () => {
  it('triggers on natural Italian and English selfie/photo requests and extracts requested emotion', () => {
    expect(detectSelfieIntent('Mandami un selfie!')).toEqual({
      triggered: true,
      requestedEmotion: null,
    })
    expect(detectSelfieIntent('Mi mandi una tua foto con l’occhiolino?')).toEqual({
      triggered: true,
      requestedEmotion: 'wink',
    })
    expect(detectSelfieIntent('Fammi una foto mentre sorridi')).toEqual({
      triggered: true,
      requestedEmotion: 'smile',
    })
    expect(detectSelfieIntent('Posso vederti un attimo?')).toEqual({
      triggered: true,
      requestedEmotion: null,
    })
    expect(detectSelfieIntent('Send me a shy selfie please')).toEqual({
      triggered: true,
      requestedEmotion: 'shy',
    })
    expect(detectSelfieIntent('Can I see a photo of you?')).toEqual({
      triggered: true,
      requestedEmotion: null,
    })
    expect(detectSelfieIntent('Fammi vedere il tuo sorriso!')).toEqual({
      triggered: true,
      requestedEmotion: 'smile',
    })
  })

  it('rejects false positives (user photos, third-party subjects, negations, generic photography talk)', () => {
    expect(detectSelfieIntent('Guarda questa foto che ho fatto al mare').triggered).toBe(false)
    expect(detectSelfieIntent('Ti mando una foto del mio gatto').triggered).toBe(false)
    expect(detectSelfieIntent('Mandami una foto di un gatto').triggered).toBe(false)
    expect(detectSelfieIntent('Send me a picture of Rome').triggered).toBe(false)
    expect(detectSelfieIntent('Non mandarmi foto per favore').triggered).toBe(false)
    expect(detectSelfieIntent("Don't send a selfie").triggered).toBe(false)
    expect(detectSelfieIntent('Mi piace fare foto al tramonto').triggered).toBe(false)
    expect(detectSelfieIntent('Ogni tanto partono a caso i selfie durante la discussione').triggered).toBe(false)
    expect(detectSelfieIntent('Oggi ho fatto un selfie con Marco').triggered).toBe(false)
    expect(detectSelfieIntent('Fai bene a curare la tua immagine').triggered).toBe(false)
    expect(detectSelfieIntent('Why do selfies trigger randomly in chat?').triggered).toBe(false)
    expect(
      detectSelfieIntent('Descrivi questa foto', { hasUserImages: true }).triggered,
    ).toBe(false)
  })

  it('still triggers when user attaches a photo AND explicitly asks for a photo of the companion', () => {
    expect(
      detectSelfieIntent('Bella vero? Ora mandami una tua foto!', { hasUserImages: true }).triggered,
    ).toBe(true)
  })

  it('detects accidental AI photo refusals and provides natural in-character fallbacks', () => {
    expect(
      isAiPhotoRefusal("Mi dispiace, sono un'intelligenza artificiale e non posso mandare foto."),
    ).toBe(true)
    expect(
      isAiPhotoRefusal("I'm sorry, I can't send photos because I am a language model."),
    ).toBe(true)
    expect(isAiPhotoRefusal('Eccoti la mia foto appena scattata!')).toBe(false)

    expect(buildSelfieFallbackCaption('it', 'wink')).toContain('occhiolino')
    expect(buildSelfieFallbackCaption('en', 'smile').length).toBeGreaterThan(10)
  })
})
