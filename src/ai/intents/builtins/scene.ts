import type { StageSceneId } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface ChangeSceneParams {
  scene: StageSceneId
}

const SCENE_ACTION_RE =
  /\b(?:andiamo|portami|spostiamoci|mangiamo|ceniamo|cambiamo?\s+(?:sfondo|scena|posto|ambiente)|cambia\s+(?:sfondo|scena|posto)|metti(?:\s+come)?\s+(?:sfondo|scena)?|torniamo|usciamo|go\s+to|let'?s\s+go|switch\s+(?:scene|background)|change\s+(?:scene|background)|take\s+me\s+to)\b/i

const SCENE_MATCHERS: Array<{ scene: StageSceneId; re: RegExp }> = [
  {
    scene: 'cafe',
    re: /\b(?:caf[eéè]|caff[eè]|bar|caffetteria|coffee\s*shop)\b/i,
  },
  {
    scene: 'sakura',
    re: /\b(?:sakura|ciliegi|parco|giardino|fiori\s+di\s+ciliegio|cherry\s+blossom|park)\b/i,
  },
  {
    scene: 'beach',
    re: /\b(?:spiaggia|mare|oceano|costa|lungomare|riva|beach|ocean|sea|seaside)\b/i,
  },
  {
    scene: 'library',
    re: /\b(?:libreria|biblioteca|sala\s+studio|libri|library|bookshop|bookstore)\b/i,
  },
  {
    scene: 'rooftop',
    re: /\b(?:terrazza|tetto|città\s+di\s+notte|skyline|rooftop|terrace)\b/i,
  },
  {
    scene: 'pizzeria',
    re: /\b(?:pizzeria|pizza|trattoria|forno\s+a\s+legna|italian\s+restaurant)\b/i,
  },
  {
    scene: 'room',
    re: /\b(?:stanza|camera|casa|cameretta|bedroom|room|home)\b/i,
  },
  {
    scene: 'neutral',
    re: /\b(?:neutr[oa]|minimal|semplice|vuot[oa]|sfondo\s+neutr[oa]|neutral\s+background)\b/i,
  },
]

const SCENE_LABELS_IT: Record<StageSceneId, string> = {
  cafe: 'un café accogliente',
  sakura: 'un parco sotto i ciliegi in fiore (sakura)',
  beach: 'una spiaggia al mare lungo la passerella',
  library: 'una calda libreria silenziosa',
  rooftop: 'una terrazza panoramica sulla città',
  pizzeria: 'una calda pizzeria italiana tradizionale con forno a legna',
  room: 'la tua stanza accogliente',
  neutral: 'uno sfondo neutro e minimal',
}

const SCENE_LABELS_EN: Record<StageSceneId, string> = {
  cafe: 'a cozy café',
  sakura: 'a sakura cherry-blossom park',
  beach: 'a peaceful seaside beach boardwalk',
  library: 'a cozy wooden library',
  rooftop: 'a city rooftop terrace',
  pizzeria: 'a warm traditional Italian pizzeria with a wood-fired oven',
  room: 'your cozy room',
  neutral: 'a clean neutral background',
}

export const changeSceneIntent: CompanionIntent<ChangeSceneParams> = {
  id: 'change_scene',
  priority: 90,
  meta: {
    icon: '🌸',
    title: { it: 'Cambia luogo', en: 'Change scene' },
    example: { it: 'Andiamo sotto i ciliegi!', en: "Let's go to the sakura park!" },
  },
  detect(text) {
    if (!SCENE_ACTION_RE.test(text)) return null
    for (const { scene, re } of SCENE_MATCHERS) {
      if (re.test(text)) {
        return { scene }
      }
    }
    return null
  },
  buildTurnCue(params, lang) {
    if (lang === 'en') {
      return `\n[App note: the visual background has just changed to ${SCENE_LABELS_EN[params.scene]}. React naturally in character to being there now.]`
    }
    return `\n[Nota app: lo sfondo visivo è appena cambiato in ${SCENE_LABELS_IT[params.scene]}. Reagisci in modo naturale e coerente con il nuovo posto.]`
  },
  onBeforeReply(params, actions) {
    actions.setScene(params.scene)
  },
}
