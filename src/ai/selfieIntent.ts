import type { EmotionId } from './responseNormalizer'
import type { Language } from '../utils/i18n'

export interface SelfieIntentResult {
  triggered: boolean
  /** Optional explicit expression requested by the user (e.g. "selfie con l'occhiolino" -> 'wink'). */
  requestedEmotion: EmotionId | null
}

// Explicit negative / refusal phrases ("non mandarmi foto", "don't send a selfie")
const NEGATIVE_GUARD =
  /\b(?:non\s+(?:mi\s+)?(?:mandar\w*|inviar\w*|far\w*|scattar\w*)|basta|smettila\s+di|senza|don'?t\s+(?:send|take)|no\s+(?:more\s+)?(?:selfies?|photos?|pics?|pictures?))\b/i

// User talking about their OWN photo/selfie or asking the AI to look at an image they sent
const USER_OWN_PHOTO_GUARD =
  /\b(?:ti\s+(?:ho\s+)?mandat[oa]|ti\s+mando|ti\s+invio|ho\s+(?:fatto|scattato|trovato|preso)\s+(?:una\s+|un\s+)?(?:foto|selfie|autoscatto)|guarda\s+(?:questa|questo|la\s+mia|il\s+mio)\s+(?:foto|selfie)|descrivi\s+(?:questa|la)\s+foto|cosa\s+(?:c'?è|vedi)\s+(?:in|nella)\s+(?:questa\s+)?foto|la\s+mia\s+foto|nella\s+mia\s+foto|il\s+mio\s+selfie|un\s+mio\s+selfie|i\s+took\s+a\s+(?:photo|pic|picture|selfie)|here(?:'s|\s+is)\s+(?:a|my)\s+(?:photo|pic|picture|selfie)|look\s+at\s+(?:this|my)\s+(?:photo|pic|picture|selfie)|describe\s+this\s+(?:photo|pic|picture|image))\b/i

// Direct selfie keywords (Italian + English + Japanese)
const SELFIE_WORD = /\b(?:selfie|autoscatto)\b|自撮り|セルフィー/i

// Explicit request cues required alongside the word "selfie" (so discussing selfies never triggers one)
const SELFIE_REQUEST_CUE =
  /\b(?:mandami|mi\s+mandi|mandamene|inviami|mi\s+invii|fammi|fatti|scatta(?:ti|mi)?|fai\s+un\s+(?:selfie|autoscatto)|passami|vorrei\s+un|voglio\s+un|posso\s+avere|un\s+tuo|una\s+tua|send(?:\s+me)?|take|snap|give\s+me|show\s+me|can\s+i\s+(?:get|have|see)|your\s+selfie)\b|撮って|とって|送って|おくって|見せて|みせて|ちょうだい|ください/i

const STANDALONE_SELFIE_CMD =
  /^(?:un\s+|il\s+|a\s+|one\s+)?(?:selfie|autoscatto)(?:\s+(?:sorridente|timido|carino|con\s+l['’]occhiolino|veloce|subito|please|now|smiling|shy|wink\w*))?[!?.…]*$/i

const REQUEST_PHOTO_JA =
  /(?:写真|しゃしん|顔|笑顔).{0,10}(?:撮って|とって|送って|おくって|見せて|みせて|ちょうだい|ください)|(?:撮って|送って|見せて).{0,6}(?:写真|しゃしん)/

// Action + photo/pic patterns directed at the companion (bounded, never crossing punctuation or generic "immagine")
const REQUEST_PHOTO_IT =
  /\b(?:mandami|mi\s+mandi|mandamene|inviami|mi\s+invii|fammi|fatti|scatta(?:ti|mi)?|fai\s+(?:una|un)|passami|vorrei\s+(?:una|un)|voglio\s+(?:una|un)|posso\s+avere|mi\s+fai\s+vedere|fammi\s+vedere)\b[^.,;!?]{0,24}\b(?:foto|fotina|fotografia|scatto|ritratto)\b/i

const YOUR_PHOTO_IT =
  /\b(?:una\s+tua\s+foto|una\s+foto\s+tua|una\s+foto\s+di\s+te|la\s+tua\s+foto|una\s+tua\s+fotina|un\s+tuo\s+ritratto)\b/i

const SEE_YOU_IT =
  /\b(?:posso\s+vederti|voglio\s+vederti|fatti\s+vedere|fammi\s+vedere\s+(?:come\s+sei|come\s+stai|la\s+tua\s+faccia|il\s+tuo\s+viso|un\s+tuo\s+sorriso|il\s+tuo\s+sorriso|una\s+faccia\s+\w+)|mi\s+fai\s+vedere\s+(?:come\s+sei|la\s+tua\s+faccia|il\s+tuo\s+viso))\b/i

const REQUEST_PHOTO_EN =
  /\b(?:send(?:\s+me)?|take|snap|give\s+me|show\s+me|can\s+i\s+(?:get|have|see))\b[^.,;!?]{0,24}\b(?:photo|pic|picture|snapshot|portrait)\b/i

const YOUR_PHOTO_EN =
  /\b(?:(?:a\s+)?(?:photo|pic|picture|portrait|snapshot)\s+of\s+(?:you|yourself)|your\s+(?:photo|pic|picture|face))\b/i

const SEE_YOU_EN =
  /\b(?:let\s+me\s+see\s+you|show\s+me\s+your\s+(?:face|smile)|can\s+i\s+see\s+(?:you|your\s+face)|what\s+do\s+you\s+look\s+like\s+right\s+now)\b/i

// Photo of some OTHER object/place ("una foto di un gatto", "a photo of Rome") — excludes "di te" / "of you"
const THIRD_PARTY_SUBJECT_IT =
  /\b(?:foto|fotografia|immagine|scatto)\s+(?:di\s+(?!te\b|te\s|voi\b)|del\s+|della\s+|dello\s+|dei\s+|degli\s+|delle\s+|su\s+|sul\s+|sulla\s+)/i

const THIRD_PARTY_SUBJECT_EN =
  /\b(?:photo|pic|picture|image|portrait)\s+of\s+(?!(?:you|yourself|your\s+(?:face|smile|eyes|outfit))\b)/i

// Generic non-request selfie/photo talk ("mi piacciono i selfie", "odio fare selfie")
const GENERIC_TALK_GUARD =
  /\b(?:mi\s+piac\w*\s+(?:i\s+selfie|le\s+foto|fare\s+foto)|odio\s+(?:i\s+selfie|le\s+foto|fare\s+foto)|faccio\s+il\s+fotografo|i\s+(?:love|hate|like)\s+(?:taking\s+)?(?:selfies|photos|pictures))\b/i

const REQUESTED_EMOTION_PATTERNS: Array<{ pattern: RegExp; emotion: EmotionId }> = [
  { pattern: /\b(?:occhiolino|ammicc\w*|wink\w*)\b/i, emotion: 'wink' },
  { pattern: /\b(?:rid\w*|risat\w*|laugh\w*)\b/i, emotion: 'laugh' },
  { pattern: /\b(?:sorri\w*|felic\w*|allegr\w*|smil\w*|happy)\b/i, emotion: 'smile' },
  { pattern: /\b(?:timid\w*|arross\w*|shy|blush\w*)\b/i, emotion: 'shy' },
  { pattern: /\b(?:imbarazz\w*|embarrass\w*)\b/i, emotion: 'embarrassed' },
  { pattern: /\b(?:innamorat\w*|cuor\w*|dolc\w*|affettuos\w*|smitten|love|heart)\b/i, emotion: 'smitten' },
  { pattern: /\b(?:broncio|imbronciat\w*|guance\s+gonfie|pout\w*|puffed)\b/i, emotion: 'puffed' },
  { pattern: /\b(?:arrabbiat\w*|arrabb\w*|angry|mad)\b/i, emotion: 'angry' },
  { pattern: /\b(?:trist\w*|sad)\b/i, emotion: 'sad' },
  { pattern: /\b(?:sorpres\w*|stupit\w*|surpris\w*)\b/i, emotion: 'surprised' },
  { pattern: /\b(?:assonn\w*|sonn\w*|stanc\w*|sleepy|tired)\b/i, emotion: 'sleepy' },
  { pattern: /\b(?:pensieros\w*|thinking)\b/i, emotion: 'thinking' },
  { pattern: /\b(?:complic\w*|malizios\w*|smug)\b/i, emotion: 'smug' },
]

export function extractRequestedSelfieEmotion(text: string): EmotionId | null {
  for (const entry of REQUESTED_EMOTION_PATTERNS) {
    if (entry.pattern.test(text)) {
      return entry.emotion
    }
  }
  return null
}

/**
 * Detects whether the user is asking the companion for a selfie or a photo of herself,
 * while filtering out attached-image discussions, third-party image requests, and negations.
 */
export function detectSelfieIntent(
  rawText: string,
  opts?: { hasUserImages?: boolean },
): SelfieIntentResult {
  const text = rawText.trim()
  if (!text || text.length < 4) {
    return { triggered: false, requestedEmotion: null }
  }

  if (NEGATIVE_GUARD.test(text) || GENERIC_TALK_GUARD.test(text)) {
    return { triggered: false, requestedEmotion: null }
  }

  // Direct mention of "selfie" / "autoscatto" — require an explicit request cue (or standalone command)
  // so talking ABOUT selfies ("partono i selfie a caso", "oggi ho fatto un selfie") never triggers one.
  const mentionsSelfie = SELFIE_WORD.test(text)
  if (mentionsSelfie) {
    if (USER_OWN_PHOTO_GUARD.test(text) && !/\b(?:tuo|tua|mandami|mi\s+mandi|fammi|fatti|scattati|send\s+me|take\s+a\s+selfie\s+for\s+me)\b/i.test(text)) {
      return { triggered: false, requestedEmotion: null }
    }
    if (STANDALONE_SELFIE_CMD.test(text) || SELFIE_REQUEST_CUE.test(text)) {
      return { triggered: true, requestedEmotion: extractRequestedSelfieEmotion(text) }
    }
    return { triggered: false, requestedEmotion: null }
  }

  // If user just attached images, only trigger if they explicitly asked for a photo OF HER
  if (opts?.hasUserImages) {
    const explicitOfHer = YOUR_PHOTO_IT.test(text) || YOUR_PHOTO_EN.test(text)
    return explicitOfHer
      ? { triggered: true, requestedEmotion: extractRequestedSelfieEmotion(text) }
      : { triggered: false, requestedEmotion: null }
  }

  if (USER_OWN_PHOTO_GUARD.test(text)) {
    return { triggered: false, requestedEmotion: null }
  }

  if (THIRD_PARTY_SUBJECT_IT.test(text) || THIRD_PARTY_SUBJECT_EN.test(text)) {
    return { triggered: false, requestedEmotion: null }
  }

  const matched =
    YOUR_PHOTO_IT.test(text) ||
    YOUR_PHOTO_EN.test(text) ||
    REQUEST_PHOTO_IT.test(text) ||
    REQUEST_PHOTO_EN.test(text) ||
    REQUEST_PHOTO_JA.test(text) ||
    SEE_YOU_IT.test(text) ||
    SEE_YOU_EN.test(text)

  if (!matched) {
    return { triggered: false, requestedEmotion: null }
  }

  return {
    triggered: true,
    requestedEmotion: extractRequestedSelfieEmotion(text),
  }
}

/**
 * Detects when a small local LLM mistakenly breaks character with an AI boilerplate
 * refusal ("non posso mandare foto / sono un'IA") even though the app IS attaching a selfie.
 */
export function isAiPhotoRefusal(text: string): boolean {
  const low = text.toLowerCase()
  const mentionsCantPhoto =
    /(?:non\s+posso|non\s+riesco\s+a|impossibile|cannot|can'?t|unable\s+to)[\s\S]{0,42}(?:mandar\w*|inviar\w*|scattar\w*|far\w*|generar\w*|fornir\w*|send|take|share|generate|create)[\s\S]{0,28}(?:foto|fotografi\w*|selfie|immagin\w*|photo|pic|picture|image)/i.test(
      low,
    )
  const mentionsAiIdentity =
    /\b(?:intelligenza\s+artificiale|modello\s+(?:linguistico|di\s+linguaggio)|assistente\s+(?:virtuale|testuale|ai)|sono\s+un'?ia\b|non\s+ho\s+(?:un\s+corpo|una\s+fotocamera|una\s+faccia)|language\s+model|artificial\s+intelligence|text-based\s+ai|don'?t\s+have\s+a\s+(?:body|camera|physical))\b/i.test(
      low,
    )
  return mentionsCantPhoto || (mentionsAiIdentity && /\b(?:foto|selfie|photo|pic|picture|camera|fotocamera)\b/i.test(low))
}

/**
 * Natural in-character fallback caption used ONLY if the LLM slipped into an AI refusal
 * on a turn where a real selfie is being attached.
 */
export function buildSelfieFallbackCaption(language: Language, emotion: EmotionId): string {
  if (language === 'ja') {
    switch (emotion) {
      case 'wink':
        return 'はい、ウインク付きで今撮ったよ！どうかな？ 😉'
      case 'shy':
      case 'embarrassed':
        return 'もう、わかったよ…あなたのために撮ったんだから、からかわないでね！'
      case 'laugh':
        return 'あはは、はい撮れたよ！今の私どう？'
      case 'smitten':
        return '今すぐ撮って送るね！気に入ってくれるとうれしいな！'
      case 'puffed':
      case 'angry':
        return 'むぅ、しょうがないな…はい、写真だよ！'
      default:
        return 'はい、今撮ったよ！どうかな？'
    }
  }
  if (language === 'en') {
    switch (emotion) {
      case 'wink':
        return 'There you go, just snapped this one for you! 😉'
      case 'shy':
      case 'embarrassed':
        return 'Okay, okay… I took one just for you, don’t tease me!'
      case 'laugh':
        return 'Haha alright, caught me smiling — here you go!'
      case 'smitten':
        return 'Just snapped this for you right now, hope you like it!'
      case 'puffed':
      case 'angry':
        return 'Hmph, fine! Here is your photo!'
      default:
        return 'Here you go, just snapped this right now! What do you think?'
    }
  }

  switch (emotion) {
    case 'wink':
      return 'Eccola, appena scattata con tanto di occhiolino! Che ne dici?'
    case 'shy':
    case 'embarrassed':
      return 'Va bene, va bene… l’ho scattata apposta per te, non prendermi in giro!'
    case 'laugh':
      return 'Ahaha ok, eccomi qui! Appena scattata!'
    case 'smitten':
      return 'Eccoti una mia foto appena scattata, spero ti piaccia!'
    case 'puffed':
    case 'angry':
      return 'Uffa, va bene… tieni la tua foto!'
    default:
      return 'Eccola qui, appena scattata per te! Che te ne pare?'
  }
}

/**
 * Formats a concise turn-level stage cue appended to the LLM's copy of the user turn
 * (never shown in the UI or stored in IndexedDB) when a selfie request is detected.
 */
export function buildSelfieTurnCue(
  language: Language,
  requestedEmotion: EmotionId | null,
): string {
  if (language === 'ja') {
    const emoHint = requestedEmotion
      ? ` 感情タグは [${requestedEmotion}] を使ってください。`
      : ' 合う感情タグ（例：[smile] や [wink]）を選んでください。'
    return `\n[アプリ注記：ユーザーがあなたの自撮り写真を求めました。アプリが自動的にあなたの写真を撮影してこの返信に添付します。写真を撮って渡すように自然な日本語で返答し、「AIなので写真は送れない」とは絶対に言わないでください。最後に [selfie] と感情タグを付けてください。${emoHint}]`
  }
  if (language === 'en') {
    const emoHint = requestedEmotion
      ? ` Use emotion tag [${requestedEmotion}].`
      : ' Choose the matching emotion tag (e.g. [smile] or [wink]).'
    return `\n[App note: The user asked for a real selfie of you; the app is automatically snapping and attaching your photo to this reply. Reply warmly and naturally as if handing them the photo you just took—NEVER say you are an AI or cannot send photos—and end with [selfie] plus your emotion tag.${emoHint}]`
  }
  const emoHint = requestedEmotion
    ? ` Usa il tag emozione [${requestedEmotion}].`
    : ' Scegli il tag emozione adatto (es. [smile] o [wink]).'
  return `\n[Nota app: L'utente ti ha chiesto un tuo selfie reale; l'app sta scattando e allegando automaticamente la tua foto a questa risposta. Rispondi in modo naturale e complice come se stessi mandando la foto appena fatta — NON dire mai che sei un'IA o che non puoi mandare foto — e chiudi con [selfie] e il tag emozione.${emoHint}]`
}
