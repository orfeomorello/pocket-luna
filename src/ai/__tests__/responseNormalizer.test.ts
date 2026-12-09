import { describe, expect, it } from 'vitest'
import {
  cleanAsrTranscript,
  normalizeResponse,
  parseEmotionMarker,
  repairPromptLeakText,
  sanitizeTextForSpeech,
} from '../responseNormalizer'

describe('responseNormalizer', () => {
  it('extracts valid emotion marker, normalizes case, keeps first, and strips all markers from text', () => {
    const r1 = parseEmotionMarker('Buongiorno! Che ne dici di uscire? [SMILE]')
    expect(r1.emotion).toBe('smile')
    expect(r1.text).toBe('Buongiorno! Che ne dici di uscire?')

    const r2 = parseEmotionMarker('[wink] Ehi! [laugh]')
    expect(r2.emotion).toBe('wink')
    expect(r2.text).toBe('Ehi!')

    const r3 = parseEmotionMarker('Ciao [invalid_tag]!')
    expect(r3.emotion).toBe('neutral')
    expect(r3.text).toBe('Ciao !')
  })

  it('strips HTML/script tags and truncates 3+ repeated sentences', () => {
    const res = normalizeResponse(
      '<b>Ciao!</b> <script>alert(1)</script> Come stai? Come stai? Come stai? [smile]',
    )
    expect(res.needsRegenerate).toBe(false)
    expect(res.emotion).toBe('smile')
    expect(res.text).not.toContain('<script>')
    expect(res.text).not.toContain('<b>')
    expect(res.text.match(/Come stai\?/g)?.length ?? 0).toBeLessThan(3)
  })

  it('flags empty or prompt-leaked output for regeneration', () => {
    expect(normalizeResponse('  [smile] ').needsRegenerate).toBe(true)

    const l0 = 'Sei Luna, una ragazza italiana di 22 anni, dolce, un po teasing, empatica e giocosa.'
    const leak = normalizeResponse(l0, l0)
    expect(leak.needsRegenerate).toBe(true)
    expect(leak.reason).toBe('prompt_leak')
  })

  it('repairs a prompt leak by keeping the reply before the leaked system prompt', () => {
    const l0 = 'Sei Luna, una ragazza italiana di 22 anni, dolce, un po teasing, empatica e giocosa.'
    const leaky = `Certo, tesoro! ${l0} E ora facciamo finta di niente.`
    const repaired = repairPromptLeakText(leaky, l0)
    expect(repaired).toBe('Certo, tesoro!')
    expect(normalizeResponse(repaired ?? '', l0).needsRegenerate).toBe(false)
    expect(repairPromptLeakText(l0, l0)).toBeNull()
  })

  it('strips leaked chat-template turn markers like user\\n... or <|im_start|>', () => {
    const res = normalizeResponse('Ciao! Sono Luna. [smile]\nuser\nlo hai già detto')
    expect(res.needsRegenerate).toBe(false)
    expect(res.text).toBe('Ciao! Sono Luna.')
    expect(res.emotion).toBe('smile')

    const res2 = normalizeResponse('Eccomi!<|im_end|>\n<|im_start|>user\nCiao')
    expect(res2.text).toBe('Eccomi!')

    const res3 = normalizeResponse('Piacere Orfeo!<end_of_turn>\n<start_of_turn>model\nAltro')
    expect(res3.text).toBe('Piacere Orfeo!')
  })

  it('extracts multi-word/stage emotions and strips emotion tags, stage actions, and emojis from speech', () => {
    const r1 = parseEmotionMarker('Che bella idea! [sorriso dolce]')
    expect(r1.emotion).toBe('smile')
    expect(r1.text).toBe('Che bella idea!')

    const r2 = parseEmotionMarker('Oh, davvero? *arrossisce* Grazie!')
    expect(r2.emotion).toBe('shy')
    expect(r2.text).toBe('Oh, davvero? Grazie!')

    const spoken = sanitizeTextForSpeech('Ciao caro! 😊 *sorride* Come va? [emotion: smile]')
    expect(spoken).toBe('Ciao caro! Come va?')
    expect(spoken).not.toContain('smile')
    expect(spoken).not.toContain('sorride')
    expect(spoken).not.toContain('😊')
  })

  it('detects [selfie] / [selfie: emotion] markers, sets wantsSelfie, and strips them from text and speech', () => {
    const r1 = normalizeResponse('Eccola appena scattata! [selfie] [wink]')
    expect(r1.wantsSelfie).toBe(true)
    expect(r1.emotion).toBe('wink')
    expect(r1.text).toBe('Eccola appena scattata!')

    const r2 = normalizeResponse('Solo per te! [selfie: shy]')
    expect(r2.wantsSelfie).toBe(true)
    expect(r2.emotion).toBe('shy')
    expect(r2.text).toBe('Solo per te!')

    const r3 = normalizeResponse('Come stai oggi? [smile]')
    expect(r3.wantsSelfie).toBe(false)
    expect(r3.emotion).toBe('smile')
  })

  it('preserves markdown **bold** words in both chat text and speech instead of deleting them', () => {
    const r = parseEmotionMarker('La capitale della Francia è **Parigi**! *sorride* [smile]')
    expect(r.emotion).toBe('smile')
    expect(r.text).toBe('La capitale della Francia è Parigi!')

    const spoken = sanitizeTextForSpeech("È l'**Italia** la risposta giusta! *arrossisce*")
    expect(spoken).toBe("È l'Italia la risposta giusta!")
  })

  it('cleans ASR transcript wrappers, quotes, and silence placeholders', () => {
    expect(cleanAsrTranscript('Trascrizione: "Ciao Luna, come stai?"')).toBe('Ciao Luna, come stai?')
    expect(cleanAsrTranscript('«Mi racconti una barzelletta?»')).toBe('Mi racconti una barzelletta?')
    expect(cleanAsrTranscript('[silenzio]')).toBe('')
    expect(cleanAsrTranscript('(silence)')).toBe('')
    expect(cleanAsrTranscript('...')).toBe('')
  })
})
