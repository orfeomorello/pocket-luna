export const CANONICAL_EMOTIONS = [
  'neutral',
  'smile',
  'laugh',
  'angry',
  'sad',
  'surprised',
  'shy',
  'puffed',
  'wink',
  'sleepy',
  'smug',
  'smitten',
  'thinking',
  'speechless',
  'wronged',
  'embarrassed',
] as const

export type EmotionId = (typeof CANONICAL_EMOTIONS)[number]

const EMOTION_SET = new Set<string>(CANONICAL_EMOTIONS)

const EMOTION_ALIASES: Record<string, EmotionId> = {
  happy: 'smile',
  joy: 'smile',
  gioia: 'smile',
  sorriso: 'smile',
  sorride: 'smile',
  sorridendo: 'smile',
  felice: 'smile',
  allegra: 'smile',
  risata: 'laugh',
  ride: 'laugh',
  ridacchia: 'laugh',
  ridendo: 'laugh',
  rabbia: 'angry',
  arrabbiata: 'angry',
  irritata: 'angry',
  triste: 'sad',
  tristezza: 'sad',
  piange: 'sad',
  sorpresa: 'surprised',
  sorpreso: 'surprised',
  stupita: 'surprised',
  timida: 'shy',
  timido: 'shy',
  arrossisce: 'shy',
  arrossendo: 'shy',
  pensierosa: 'thinking',
  pensa: 'thinking',
  riflette: 'thinking',
  innamorata: 'smitten',
  affettuosa: 'smitten',
  cuore: 'smitten',
  love: 'smitten',
  imbarazzata: 'embarrassed',
  imbarazzo: 'embarrassed',
  sonnolenta: 'sleepy',
  assonnata: 'sleepy',
  stanca: 'sleepy',
  occhiolino: 'wink',
  ammicca: 'wink',
  imbronciata: 'puffed',
  broncio: 'puffed',
  offesa: 'wronged',
  compiaciuta: 'smug',
  maliziosa: 'smug',
  sbalordita: 'speechless',
}

export function normalizeEmotion(raw: string): EmotionId | null {
  const key = raw.trim().toLowerCase()
  if (EMOTION_SET.has(key)) {
    return key as EmotionId
  }
  if (EMOTION_ALIASES[key]) {
    return EMOTION_ALIASES[key]
  }
  // Support multi-word / prefixed emotion tags like "emotion: smile" or "sorriso dolce"
  const tokens = key.split(/[\s:;,/._-]+/).filter(Boolean)
  for (const tok of tokens) {
    if (EMOTION_SET.has(tok)) return tok as EmotionId
    if (EMOTION_ALIASES[tok]) return EMOTION_ALIASES[tok]
  }
  return null
}

const SELFIE_TAG_PATTERN = /\b(?:selfie|foto|photo|snap|snapshot|pic)\b/i

export function parseEmotionMarker(rawText: string): {
  text: string
  emotion: EmotionId
  hadMarker: boolean
  wantsSelfie: boolean
} {
  // Match bracketed tags including multi-word or colon variants like [smile], [selfie], [selfie: wink], [emotion: shy]
  const markerRegex = /\[([a-zA-ZÀ-ÿ0-9_:\s'-]{2,40})\]/g
  let chosenEmotion: EmotionId = 'neutral'
  let foundValid = false
  let wantsSelfie = false
  let match: RegExpExecArray | null

  while ((match = markerRegex.exec(rawText)) !== null) {
    if (match[1]) {
      const inner = match[1].trim()
      if (SELFIE_TAG_PATTERN.test(inner)) {
        wantsSelfie = true
      }
      if (!foundValid) {
        const normalized = normalizeEmotion(inner)
        if (normalized) {
          chosenEmotion = normalized
          foundValid = true
        }
      }
    }
  }

  // Strip ALL bracketed emotion/selfie markers and any trailing unclosed bracket tag (e.g. "[smile")
  let cleanedText = rawText
    .replace(markerRegex, '')
    .replace(/\s*\[[a-zA-ZÀ-ÿ_:\s'-]{2,32}$/, '')

  // Also check single-asterisk/parenthesis stage directions like *sorride*, *arrossisce*, (wink),
  // without touching markdown **bold** spans or list bullets.
  const stageRegex =
    /(?:(?<!\*)\*(?!\s|\*)([^*\n]{2,36})(?<!\s|\*)\*(?!\*)|\(([a-zA-ZÀ-ÿ\s'-]{2,30})\))/g
  cleanedText = cleanedText.replace(stageRegex, (full, starInner?: string, parenInner?: string) => {
    const candidate = (starInner ?? parenInner ?? '').trim()
    if (/\b(?:scatta\s+un\s+selfie|fa\s+un\s+selfie|manda\s+una\s+foto|takes?\s+a\s+selfie|snaps?\s+a\s+photo)\b/i.test(candidate)) {
      wantsSelfie = true
      return ''
    }
    const normalized = normalizeEmotion(candidate)
    if (normalized) {
      if (!foundValid) {
        chosenEmotion = normalized
        foundValid = true
      }
      return ''
    }
    // Strip asterisk stage actions even if not mapped (e.g. *fa l'occhiolino*, *sospira*)
    if (starInner) {
      return ''
    }
    return full
  })

  // Unwrap markdown bold (**word**) cleanly so emphasis words are preserved in chat & TTS
  cleanedText = cleanedText
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()

  return {
    text: cleanedText,
    emotion: chosenEmotion,
    hadMarker: foundValid,
    wantsSelfie,
  }
}

/**
 * Cleans assistant text before sending it to SpeechSynthesis so emotion tags,
 * stage directions, markdown characters, and emojis are NEVER read aloud.
 */
export function sanitizeTextForSpeech(rawText: string): string {
  const { text } = parseEmotionMarker(rawText)
  return text
    // Unwrap any remaining markdown bold/italic without inserting spaces after apostrophes
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    // Strip any leftover bracketed or curly tags
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    // Strip markdown formatting characters
    .replace(/[*_`~#>]/g, ' ')
    // Strip emojis & pictographs so TTS does not read "faccina sorridente"
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0E}\u{FE0F}]/gu, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

const NON_SPEECH_ASR_RE =
  /^(?:[\[\(]\s*(?:silenzio|silence|rumore|noise|musica|music|applausi|inaudibile|inaudible|vuoto|empty|nessun\s+audio|no\s+speech|blank_audio)\s*[\]\)]|[.\s…\-–—_?!]+)$/i

/**
 * Cleans ASR output from Gemma 4 before feeding it as user text into the chat turn:
 * strips occasional preamble labels ("Trascrizione:"), outer quotes, and pure
 * silence/noise placeholders so empty/inaudible clips cleanly trigger fallback.
 */
export function cleanAsrTranscript(raw: string): string {
  let cleaned = raw
    .replace(/^(?:trascrizione|transcript|testo\s+trascritto|audio)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()

  // Strip a single pair of outer quotes if the entire transcript is quoted
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith('«') && cleaned.endsWith('»')) ||
      (cleaned.startsWith('“') && cleaned.endsWith('”')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim()
  }

  if (!cleaned || NON_SPEECH_ASR_RE.test(cleaned)) {
    return ''
  }

  return cleaned
}

export interface NormalizedResponse {
  text: string
  emotion: EmotionId
  wantsSelfie: boolean
  needsRegenerate: boolean
  reason?: 'empty' | 'prompt_leak'
}

function stripLeakedChatMarkers(input: string): string {
  return input
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .replace(/<\|im_start\|>[\s\S]*$/i, '')
    .replace(/<\|im_end\|>[\s\S]*$/i, '')
    .replace(/<start_of_turn>[\s\S]*$/i, '')
    .replace(/<end_of_turn>[\s\S]*$/i, '')
    .replace(/(?:^|\n)(?:user|assistant|system|model)\s*\n[\s\S]*$/i, '')
    .trim()
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .trim()
}

function truncateDegenerateRepetition(input: string): string {
  // Split into sentences while keeping punctuation
  const parts = input.split(/(?<=[.!?])\s+/)
  if (parts.length < 3) return input

  const seenCounts = new Map<string, number>()
  const kept: string[] = []
  for (const part of parts) {
    const key = part.trim().toLowerCase()
    if (!key) continue
    const count = (seenCounts.get(key) ?? 0) + 1
    seenCounts.set(key, count)
    if (count >= 3) {
      break
    }
    kept.push(part)
  }
  return kept.join(' ').trim()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Deterministic repair for a prompt leak: keep everything the model said
 * BEFORE it started regurgitating the system prompt. This avoids paying a
 * second full prefill (+TTFT) just to regenerate a reply we can already fix.
 */
export function repairPromptLeakText(rawText: string, systemPromptL0: string): string | null {
  if (!rawText || systemPromptL0.trim().length < 24) return null
  const candidates: string[] = []
  const sample = systemPromptL0.trim().slice(0, 80)
  if (sample.length >= 24) candidates.push(sample)
  for (const sentence of systemPromptL0.split(/[.!?\n]+/)) {
    const trimmed = sentence.trim()
    if (trimmed.length > 25) candidates.push(trimmed)
  }

  let cutAt = -1
  for (const candidate of candidates) {
    const index = rawText.search(new RegExp(escapeRegExp(candidate), 'i'))
    if (index >= 0 && (cutAt === -1 || index < cutAt)) cutAt = index
  }
  if (cutAt <= 0) return null
  const prefix = rawText.slice(0, cutAt).trim()
  return prefix.length >= 2 ? prefix : null
}

function isPromptLeak(text: string, systemPromptL0: string): boolean {
  const normalizedText = text.toLowerCase().trim()
  const normalizedPrompt = systemPromptL0.toLowerCase().trim()
  if (normalizedText.length < 24 || normalizedPrompt.length < 24) return false

  // Check if a long substring of L0 appears verbatim in output
  const sample = normalizedPrompt.slice(0, Math.min(80, normalizedPrompt.length))
  if (normalizedText.includes(sample)) return true

  const promptSentences = normalizedPrompt
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 25)
  let hits = 0
  for (const s of promptSentences) {
    if (normalizedText.includes(s)) hits++
  }
  return hits >= 2
}

export function normalizeResponse(
  rawText: string,
  systemPromptL0 = '',
): NormalizedResponse {
  const noLeaks = stripLeakedChatMarkers(rawText)
  const noHtml = stripHtmlTags(noLeaks)
  const { text: withoutMarker, emotion, wantsSelfie } = parseEmotionMarker(noHtml)
  const deduped = truncateDegenerateRepetition(withoutMarker)

  if (deduped.length < 2) {
    return {
      text: '',
      emotion: 'neutral',
      wantsSelfie,
      needsRegenerate: true,
      reason: 'empty',
    }
  }

  if (systemPromptL0 && isPromptLeak(deduped, systemPromptL0)) {
    return {
      text: '',
      emotion: 'neutral',
      wantsSelfie: false,
      needsRegenerate: true,
      reason: 'prompt_leak',
    }
  }

  return {
    text: deduped,
    emotion,
    wantsSelfie,
    needsRegenerate: false,
  }
}
