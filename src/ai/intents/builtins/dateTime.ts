import type { Language } from '../../../utils/i18n'
import type { CompanionIntent } from '../types'

export interface DateTimeQueryParams {
  asksTime: boolean
  asksDate: boolean
  /** Optional day offset (e.g. +1 for tomorrow, -1 for yesterday, +N for "tra N giorni"). */
  dayOffset: number
}

const TIME_QUERY_RE =
  /(?:^|\b)(?:che\s+or[ae]\s+(?:è|sono|fa)|(?:dimmi|mi\s+dici|mi\s+sai\s+dire|sai\s+dirmi)\s+(?:l['’]ora|che\s+or[ae]\s+(?:è|sono))|sai\s+che\s+or[ae]\s+(?:è|sono)|a\s+che\s+ora\s+siamo|what\s+time\s+is\s+it|tell\s+me\s+the\s+time|current\s+time)(?=$|[\s.,!?;:])|今何時|いま何時/i

const DATE_QUERY_RE =
  /(?:^|\b)(?:che\s+giorno\s+(?:è|siamo|era|sarà)|che\s+data\s+(?:è|abbiamo|era|sarà)|quanti\s+ne\s+abbiamo|in\s+che\s+(?:mese|anno)\s+siamo|what\s+day\s+(?:is|was|will)\s+it|what(?:'s|\s+is)\s+(?:the\s+|today'?s\s+)?date|what\s+month\s+is\s+it|what\s+year\s+is\s+it)(?=$|[\s.,!?;:])|今日(?:は)?何日|何曜日/i

const RELATIVE_OFFSET_PATTERNS: Array<{ re: RegExp; resolve: (m: RegExpExecArray) => number }> = [
  { re: /\bdopodomani\b|\bday\s+after\s+tomorrow\b/i, resolve: () => 2 },
  { re: /\bdomani\b|\btomorrow\b/i, resolve: () => 1 },
  { re: /\bl['’]altro\s+ieri\b|\bday\s+before\s+yesterday\b/i, resolve: () => -2 },
  { re: /\bieri\b|\byesterday\b/i, resolve: () => -1 },
  {
    re: /\b(?:tra|fra|in)\s+(\d{1,3})\s+(?:giorni|giorno|days?)\b/i,
    resolve: (m) => Number(m[1] ?? 0),
  },
  {
    re: /\b(\d{1,3})\s+(?:giorni|giorno|days?)\s+(?:fa|ago)\b/i,
    resolve: (m) => -Number(m[1] ?? 0),
  },
]

function formatLocalDateTime(date: Date, lang: Language): { timeStr: string; dateStr: string } {
  const locale = lang === 'ja' ? 'ja-JP' : lang === 'en' ? 'en-US' : 'it-IT'
  const timeStr = date.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  })
  const dateStr = date.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  return { timeStr, dateStr }
}

export const dateTimeIntent: CompanionIntent<DateTimeQueryParams> = {
  id: 'date_time_query',
  priority: 75,
  meta: {
    icon: '🕒',
    title: { it: 'Ora e data esatta', en: 'Exact clock & date', ja: '現在時刻と日付' },
    example: { it: 'Mi dici che ore sono?', en: 'What time is it?', ja: '今何時？' },
  },
  detect(text) {
    const asksTime = TIME_QUERY_RE.test(text)
    const asksDate = DATE_QUERY_RE.test(text)
    if (!asksTime && !asksDate) return null

    let dayOffset = 0
    for (const { re, resolve } of RELATIVE_OFFSET_PATTERNS) {
      const m = re.exec(text)
      if (m) {
        dayOffset = resolve(m)
        break
      }
    }

    return { asksTime, asksDate, dayOffset }
  },
  buildTurnCue(params, lang) {
    const now = new Date()
    const current = formatLocalDateTime(now, lang)

    let targetNote = ''
    if (params.dayOffset !== 0) {
      const target = new Date(now)
      target.setDate(now.getDate() + params.dayOffset)
      const formattedTarget = formatLocalDateTime(target, lang)
      targetNote =
        lang === 'en'
          ? ` Requested target date (offset ${params.dayOffset > 0 ? `+${params.dayOffset}` : params.dayOffset} days): ${formattedTarget.dateStr}.`
          : ` Data richiesta calcolata (${params.dayOffset > 0 ? `+${params.dayOffset}` : params.dayOffset} giorni): ${formattedTarget.dateStr}.`
    }

    if (lang === 'en') {
      return `\n[App note: exact local clock right now is ${current.timeStr}, ${current.dateStr}.${targetNote} Write the time in exact digits (e.g. ${current.timeStr}), never spell it out awkwardly.]`
    }
    return `\n[Nota app: orologio locale esatto adesso: ${current.timeStr}, ${current.dateStr}.${targetNote} Scrivi l'orario in cifre esatte (es. ${current.timeStr}), mai a parole inventate.]`
  },
  buildDirectReply(params, lang, originalText) {
    // Only use instant deterministic reply for short, focused date/time queries
    // (if the user also asked a longer conversational question, let the LLM handle it with buildTurnCue).
    if (originalText.trim().length > 75) return null
    const now = new Date()
    const current = formatLocalDateTime(now, lang)

    if (params.dayOffset !== 0) {
      const target = new Date(now)
      target.setDate(now.getDate() + params.dayOffset)
      const formattedTarget = formatLocalDateTime(target, lang)
      if (lang === 'en') {
        const label =
          params.dayOffset === 1
            ? 'Tomorrow is'
            : params.dayOffset === -1
              ? 'Yesterday was'
              : params.dayOffset > 0
                ? `In ${params.dayOffset} days it will be`
                : `${Math.abs(params.dayOffset)} days ago it was`
        const prefix = params.asksTime ? `Right now it's ${current.timeStr}. ` : ''
        return { text: `${prefix}${label} ${formattedTarget.dateStr}!`, emotion: 'smile' }
      }
      const label =
        params.dayOffset === 1
          ? 'Domani è'
          : params.dayOffset === 2
            ? 'Dopodomani sarà'
            : params.dayOffset === -1
              ? 'Ieri era'
              : params.dayOffset === -2
                ? "L'altro ieri era"
                : params.dayOffset > 0
                  ? `Tra ${params.dayOffset} giorni sarà`
                  : `${Math.abs(params.dayOffset)} giorni fa era`
      const prefix = params.asksTime ? `Adesso sono le ${current.timeStr}. ` : ''
      return { text: `${prefix}${label} ${formattedTarget.dateStr}!`, emotion: 'smile' }
    }

    if (params.asksTime && params.asksDate) {
      return {
        text:
          lang === 'en'
            ? `It's ${current.timeStr}, ${current.dateStr}!`
            : `Sono le ${current.timeStr} di ${current.dateStr}!`,
        emotion: 'smile',
      }
    }
    if (params.asksTime) {
      return {
        text: lang === 'en' ? `It's ${current.timeStr}!` : `Sono le ${current.timeStr}!`,
        emotion: 'smile',
      }
    }
    return {
      text: lang === 'en' ? `Today is ${current.dateStr}!` : `Oggi è ${current.dateStr}!`,
      emotion: 'smile',
    }
  },
}
