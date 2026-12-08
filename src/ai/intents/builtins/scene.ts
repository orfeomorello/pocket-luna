import type { StageSceneId } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface ChangeSceneParams {
  scene: StageSceneId
}

const SCENE_ACTION_RE =
  /\b(?:andiamo|portami|spostiamoci|mangiamo|ceniamo|cambiamo?\s+(?:sfondo|scena|posto|ambiente)|cambia\s+(?:sfondo|scena|posto)|metti(?:\s+come)?\s+(?:sfondo|scena)?|torniamo|usciamo|go\s+to|let'?s\s+go|switch\s+(?:scene|background)|change\s+(?:scene|background)|take\s+me\s+to)\b|に行こう|へ行こう|背景を|シーンを/i

const SCENE_MATCHERS: Array<{ scene: StageSceneId; re: RegExp }> = [
  // "jazz bar" must win over the generic "bar" of the café matcher below.
  {
    scene: 'jazz',
    re: /\b(?:jazz(?:\s+(?:club|bar))?|jazzbar)\b|ジャズ/i,
  },
  {
    scene: 'cafe',
    re: /\b(?:caf[eéè]|caff[eè]|bar|caffetteria|coffee\s*shop)\b|カフェ|喫茶店/i,
  },
  // Specific new scenes come before generic matchers ("giardino zen" before "giardino",
  // "luna park" before "parco") so the more precise phrase always wins.
  {
    scene: 'station',
    re: /\b(?:stazione|binari|ferrovia|railway|train\s+station|platform)\b|駅|ホーム|線路/i,
  },
  {
    scene: 'carnival',
    re: /\b(?:luna\s*park|parco\s+divertimenti|giostre|ruota\s+panoramica|amusement\s+park|ferris\s+wheel|carosello)\b|遊園地|観覧車|ジェットコースター/i,
  },
  {
    scene: 'zen',
    re: /\b(?:giardino\s+zen|zen(?:\s+garden)?|tempio|santuario|shrine|temple)\b|禅|庭園|神社|お寺/i,
  },
  {
    scene: 'museum',
    re: /\b(?:museo|galleria(?:\s+d['’]arte)?|art\s+(?:museum|gallery)|museum)\b|美術館|ギャラリー/i,
  },
  {
    scene: 'sakura',
    re: /\b(?:sakura|ciliegi|parco|giardino|fiori\s+di\s+ciliegio|cherry\s+blossom)\b|桜|さくら|公園/i,
  },
  {
    scene: 'beach',
    re: /\b(?:spiaggia|mare|oceano|costa|lungomare|riva|beach|ocean|sea|seaside)\b|ビーチ|海/i,
  },
  {
    scene: 'library',
    re: /\b(?:libreria|biblioteca|sala\s+studio|libri|library|bookshop|bookstore)\b|図書館|本屋/i,
  },
  {
    scene: 'rooftop',
    re: /\b(?:terrazza|tetto|città\s+di\s+notte|skyline|rooftop|terrace)\b|屋上|テラス/i,
  },
  {
    scene: 'pizzeria',
    re: /\b(?:pizzeria|pizza|trattoria|forno\s+a\s+legna|italian\s+restaurant)\b|ピザ屋|ピッツェリア/i,
  },
  {
    scene: 'room',
    re: /\b(?:stanza|camera|casa|cameretta|bedroom|room|home)\b|部屋|おうち/i,
  },
  {
    scene: 'neutral',
    re: /\b(?:neutr[oa]|minimal|semplice|vuot[oa]|sfondo\s+neutr[oa]|neutral\s+background)\b|シンプル/i,
  },
]

const SCENE_LABELS_IT: Record<StageSceneId, string> = {
  cafe: 'un café accogliente',
  sakura: 'un parco sotto i ciliegi in fiore (sakura)',
  beach: 'una spiaggia al mare lungo la passerella',
  library: 'una calda libreria silenziosa',
  rooftop: 'una terrazza panoramica sulla città',
  pizzeria: 'una calda pizzeria italiana tradizionale con forno a legna',
  station: 'una stazione ferroviaria al tramonto',
  carnival: 'un luna park illuminato di notte',
  zen: 'un giardino zen con la neve',
  museum: 'una galleria d’arte silenziosa',
  jazz: 'un jazz club intimo',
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
  station: 'a train station platform at sunset',
  carnival: 'a night-lit amusement park',
  zen: 'a snowy zen temple garden',
  museum: 'a quiet art gallery',
  jazz: 'an intimate jazz club',
  room: 'your cozy room',
  neutral: 'a clean neutral background',
}

export const changeSceneIntent: CompanionIntent<ChangeSceneParams> = {
  id: 'change_scene',
  priority: 90,
  meta: {
    icon: '🌸',
    title: { it: 'Cambia luogo', en: 'Change scene', ja: '場所を変える' },
    example: { it: 'Andiamo sotto i ciliegi!', en: "Let's go to the sakura park!", ja: '桜の下に行こう！' },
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
    if (lang === 'ja') {
      return `\n[アプリ注記：背景が「${SCENE_LABELS_EN[params.scene]}」に切り替わりました。新しい場所に移動したように自然な日本語で反応してください。]`
    }
    if (lang === 'en') {
      return `\n[App note: the visual background has just changed to ${SCENE_LABELS_EN[params.scene]}. React naturally in character to being there now.]`
    }
    return `\n[Nota app: lo sfondo visivo è appena cambiato in ${SCENE_LABELS_IT[params.scene]}. Reagisci in modo naturale e coerente con il nuovo posto.]`
  },
  onBeforeReply(params, actions) {
    actions.setScene(params.scene)
  },
}
