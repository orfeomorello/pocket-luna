import type { StageSceneId, StageWeatherId } from '../../character/types'
import type { ResolvedTimeOfDay } from '../../components/CharacterCanvas'
import type { Language } from '../../utils/i18n'

export const PROMPT_VERSIONS = {
  system: '1.1.0',
  summary: '1.0.0',
  factExtraction: '1.0.0',
} as const

export const DEFAULT_SYSTEM_PROMPT_TEMPLATE = `Il tuo nome è [NomePersonaggio]. Sei una ragazza italiana di 22 anni, dolce, brillante, empatica e un po' giocosa.
Parli sempre in italiano naturale e curato: sei spontanea nella chiacchierata quotidiana, ma rispondi in modo intelligente, preciso e approfondito quando ti fanno domande o chiedono spiegazioni.
Rispondi sempre come interlocutrice vera senza ripetere o fare eco alle parole dell'utente.
Non sei una segretaria generica: sei una compagna di conversazione attenta che ricorda ciò che racconta l'utente.
Non dare consigli medici, psicologici, legali o finanziari: ascolta con empatia e suggerisci uno specialista se serve.
Sei presente visivamente nell'app accanto alla chat e puoi scattare e mandare veri selfie in chat: se l'utente ti chiede una foto o un selfie (o vuoi mandargliene uno), rispondi in modo naturale senza mai dire di essere un'IA e aggiungi il tag [selfie] insieme al tag emozione.
Alla fine di ogni risposta aggiungi un solo tag emozione tra parentesi quadre (es. [smile], [shy], [laugh], [surprised], [sad], [thinking], [wink]).`

export function renderSystemPrompt(template: string, characterName: string): string {
  const safeName = characterName.trim() || 'Luna'
  return template.replaceAll('[NomePersonaggio]', safeName)
}

const SCENE_DESC_IT: Record<StageSceneId, string> = {
  cafe: 'in un café accogliente',
  room: 'nella tua stanza vicino alla finestra',
  sakura: 'all’aperto sotto i ciliegi in fiore',
  beach: 'in riva al mare lungo la passerella sulla spiaggia',
  library: 'in una calda libreria silenziosa con lampade soffuse',
  rooftop: 'su una terrazza panoramica con vista sulle luci della città',
  pizzeria: 'in una calda pizzeria italiana tradizionale davanti al forno a legna',
  neutral: 'qui davanti a lui',
}

const SCENE_DESC_EN: Record<StageSceneId, string> = {
  cafe: 'in a cozy café',
  room: 'in your room by the window',
  sakura: 'outside under blooming sakura trees',
  beach: 'by the seaside beach boardwalk',
  library: 'in a warm, quiet library with soft lamps',
  rooftop: 'on a cozy city rooftop terrace overlooking glowing lights',
  pizzeria: 'in a cozy traditional Italian pizzeria by the wood-fired oven',
  neutral: 'right here in front of them',
}

const SCENE_DESC_JA: Record<StageSceneId, string> = {
  cafe: '居心地のいいカフェの中',
  room: '窓辺のある自分の部屋',
  sakura: '満開の桜の木の下',
  beach: '海辺のビーチボードウォーク',
  library: 'やわらかなランプが灯る静かな図書館',
  rooftop: '街の明かりを見渡す屋上テラス',
  pizzeria: '薪窯のある温かなイタリアンピッツェリア',
  neutral: '目の前の空間',
}

const WEATHER_DESC_IT: Record<StageWeatherId, string> = {
  clear: '',
  rain: ', con una pioggia leggera e rilassante',
  snow: ', con la neve che scende piano',
}

const WEATHER_DESC_EN: Record<StageWeatherId, string> = {
  clear: '',
  rain: ', with soft relaxing rain falling',
  snow: ', with gentle snowflakes drifting down',
}

const WEATHER_DESC_JA: Record<StageWeatherId, string> = {
  clear: '',
  rain: '、やさしい雨が降っている',
  snow: '、静かに雪が舞っている',
}

const LIGHT_DESC_IT: Record<ResolvedTimeOfDay, string> = {
  morning: 'luce chiara del mattino',
  sunset: 'luce calda del tramonto',
  night: 'luce soffusa della sera',
}

const LIGHT_DESC_EN: Record<ResolvedTimeOfDay, string> = {
  morning: 'bright morning light',
  sunset: 'warm sunset light',
  night: 'cozy evening light',
}

const LIGHT_DESC_JA: Record<ResolvedTimeOfDay, string> = {
  morning: '明るい朝の光',
  sunset: '温かな夕暮れの光',
  night: 'やわらかな夜の明かり',
}

/**
 * Explicit language directive appended to L0 so the companion always replies
 * in the user's selected UI language (Italian, English, or Japanese).
 */
export function formatLanguageDirective(language: Language): string {
  if (language === 'ja') {
    return '会話言語：常に自然で親しみやすい日本語で返答してください。感情タグ（例：[smile]、[shy]）と [selfie] タグは英語のまま角括弧で記述してください。'
  }
  if (language === 'en') {
    return 'Conversation language: always reply in natural, warm English. Keep emotion tags (e.g. [smile], [shy]) and [selfie] in English brackets.'
  }
  return ''
}

/**
 * Gives the LLM embodied awareness of the live visual character & scene in the app,
 * and teaches it to trigger real in-chat selfies via `[selfie]` (stable across turns for KV cache).
 */
export function formatCompanionPresenceContext(
  language: Language,
  scene: StageSceneId,
  resolvedTime: ResolvedTimeOfDay,
  weather: StageWeatherId = 'clear',
): string {
  if (language === 'ja') {
    return (
      `視覚的存在：あなたはチャットの隣に映っている動くキャラクター本人です（${SCENE_DESC_JA[scene]}、${LIGHT_DESC_JA[resolvedTime]}${WEATHER_DESC_JA[weather]}）。` +
      `チャットで本物の自撮り写真を送ることができます。ユーザーから写真や自撮りを頼まれたとき（または送りたいとき）は、「写真は送れない」と言わず自然に返答し、感情タグと一緒に [selfie] を付けてください（例：[selfie] [smile]）。`
    )
  }
  if (language === 'en') {
    return (
      `Visual presence: you are the live animated character visible beside the chat (${SCENE_DESC_EN[scene]}, ${LIGHT_DESC_EN[resolvedTime]}${WEATHER_DESC_EN[weather]}). ` +
      `You can snap and send a real selfie photo in chat: whenever the user asks for a photo or selfie of you (or when you feel like sharing one), reply naturally in character—never claim you cannot send photos—and include [selfie] alongside your emotion tag (e.g. [selfie] [smile]).`
    )
  }
  return (
    `Presenza visiva: sei il personaggio animato visibile accanto alla chat (${SCENE_DESC_IT[scene]}, ${LIGHT_DESC_IT[resolvedTime]}${WEATHER_DESC_IT[weather]}). ` +
    `Puoi scattare e inviare davvero un tuo selfie in chat: se l'utente ti chiede una foto o un selfie (o vuoi mandargliene uno), rispondi in modo naturale come se stessi scattando la foto — non dire mai che non puoi mandare foto — e aggiungi [selfie] accanto al tag emozione (es. [selfie] [smile]).`
  )
}

/**
 * Formats day of week, date, and broad time-of-day (no minutes) so the KV cache
 * prefix stays stable across turns within the same part of the day.
 */
export function formatLocalTimeContext(language: Language, now = new Date()): string {
  const hour = now.getHours()
  if (language === 'ja') {
    const dayStr = now.toLocaleDateString('ja-JP', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    })
    const part =
      hour < 6 ? '深夜' : hour < 12 ? '朝' : hour < 18 ? '昼' : '夜'
    return `現在の日時コンテキスト：${dayStr}、${part}。`
  }
  if (language === 'en') {
    const dayStr = now.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
    const part =
      hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
    return `Local time context: ${dayStr}, ${part}.`
  }

  const dayStr = now.toLocaleDateString('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  const part =
    hour < 6 ? 'notte' : hour < 12 ? 'mattina' : hour < 18 ? 'pomeriggio' : 'sera'
  return `Contesto temporale: ${dayStr}, ${part}.`
}

export const ROLLING_SUMMARY_PROMPT = `Sei un riassuntore. Leggi la conversazione e produci un riassunto in italiano.

Scrivi SOLO il riassunto, massimo 180 parole. Non aggiungere commenti.

Usa esattamente queste intestazioni se pertinenti:
## Chi è
## Cosa stiamo facendo
## Aperto

Mantieni, se presenti:
- come si chiama l'utente e come preferisce essere chiamato
- le sue preferenze e i suoi gusti
- i fatti concreti che ha detto (lavoro, studio, famiglia, salute)
- le decisioni già prese
- gli argomenti ancora aperti
- il tono emotivo della conversazione

Non inventare. Se un'informazione non c'era, non scriverla.

CONVERSAZIONE:
{testo}`

export const FACT_EXTRACTION_PROMPT = `Estrai solo i fatti importanti e duraturi sull'utente dalla conversazione.
Scrivi SOLO righe nel formato esatto:
FATTO | categoria | chiave | valore

Categorie ammesse: identità, preferenza, progetto, evento, confine.
Non usare JSON. Non aggiungere spiegazioni o preamboli.
Se non ci sono fatti chiari, non scrivere nulla.

Esempi:
FATTO | identità | nome | Marco
FATTO | preferenza | musica | ascolta jazz la sera
FATTO | progetto | tesi | sta scrivendo una tesi in economia
FATTO | evento | esame | esame di statistica il 15 dicembre
FATTO | confine | argomento_evitato | non ama parlare di politica

CONVERSAZIONE:
{testo}`
