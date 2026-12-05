import type { CompanionIntent } from '../types'

export interface RememberFactParams {
  key: string
  value: string
}

const REMEMBER_RE =
  /(?:^|\b)(?:ricordati\s+che|ricorda\s+che|segnati\s+che|non\s+dimenticare\s+che|tieni\s+a\s+mente\s+che|remember\s+that|don'?t\s+forget\s+that|note\s+that)\s+(.{3,160})|(.{2,80}?)(?:って|と)?覚えて(?:おいて|て)/i

export const rememberFactIntent: CompanionIntent<RememberFactParams> = {
  id: 'remember_fact',
  priority: 80,
  meta: {
    icon: '🧠',
    title: { it: 'Ricorda qualcosa', en: 'Remember a fact', ja: '覚えてもらう' },
    example: { it: 'Ricordati che adoro il caffè', en: 'Remember that I love coffee', ja: 'コーヒーが大好きって覚えておいて' },
  },
  detect(text, ctx) {
    if (ctx.isAnonymousChat) return null
    const m = REMEMBER_RE.exec(text)
    const rawVal = m?.[1] ?? m?.[2]
    if (!rawVal) return null
    const value = rawVal.replace(/[.!?。！？]+$/, '').trim()
    if (value.length < 3) return null

    // Derive a clean semantic key when recognizable, otherwise a concise note key
    let key = 'nota'
    if (/\b(?:mi\s+chiamo|il\s+mio\s+nome\s+[eè]|my\s+name\s+is)\b/i.test(value)) {
      key = 'name'
    } else if (/\b(?:compleanno|nato|nata|birthday)\b/i.test(value)) {
      key = 'birthday'
    } else if (/\b(?:lavoro|studio|faccio|work|study)\b/i.test(value)) {
      key = 'work'
    } else if (/\b(?:adoro|amo|preferit[oa]|mi\s+piace|love|favorite)\b/i.test(value)) {
      key = 'preference'
    }
    return { key, value }
  },
  buildTurnCue(params, lang) {
    if (lang === 'ja') {
      return `\n[アプリ注記：「${params.value}」をローカルのメモリーバンクに保存しました。しっかり覚えておくことを温かく伝えてください。]`
    }
    if (lang === 'en') {
      return `\n[App note: "${params.value}" has just been saved in your local Memory Bank. Confirm warmly that you will remember it.]`
    }
    return `\n[Nota app: "${params.value}" è stato appena salvato nella tua Memory Bank locale. Conferma con calore che te lo ricorderai.]`
  },
  async onBeforeReply(params, actions) {
    await actions.saveMemoryFact(params.key, params.value)
  },
}
