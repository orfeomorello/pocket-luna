import type { StageWeatherId } from '../../../character/types'
import type { CompanionIntent } from '../types'

export interface ChangeWeatherParams {
  weather: StageWeatherId
}

const WEATHER_CLEAR_RE =
  /\b(?:togli\s+(?:la\s+)?(?:pioggia|neve)|smetti\s+di\s+(?:piovere|nevicare)|metti\s+(?:il\s+)?(?:sereno|sole)|cielo\s+sereno|clear\s+(?:weather|sky)|stop\s+(?:rain|snow)|no\s+(?:rain|snow))\b|晴れにして|雨を止め|雪を止め/i

const WEATHER_RAIN_RE =
  /\b(?:facciamo\s+piovere|metti\s+(?:la\s+)?pioggia|voglio\s+(?:la\s+)?pioggia|fa\s+piovere|make\s+it\s+rain|turn\s+on\s+rain|rainy\s+weather)\b|雨を降らせて|雨にして/i

const WEATHER_SNOW_RE =
  /\b(?:facciamo\s+nevicare|metti\s+(?:la\s+)?neve|voglio\s+(?:la\s+)?neve|fa\s+nevicare|make\s+it\s+snow|turn\s+on\s+snow|snowy\s+weather)\b|雪を降らせて|雪にして/i

export const changeWeatherIntent: CompanionIntent<ChangeWeatherParams> = {
  id: 'change_weather',
  priority: 84,
  meta: {
    icon: '🌧️',
    title: { it: 'Meteo (pioggia / neve)', en: 'Weather (rain / snow)', ja: '天気（雨・雪）' },
    example: { it: 'Facciamo piovere fuori!', en: 'Make it rain outside!', ja: '雨を降らせて！' },
  },
  detect(text) {
    if (WEATHER_CLEAR_RE.test(text)) return { weather: 'clear' }
    if (WEATHER_RAIN_RE.test(text)) return { weather: 'rain' }
    if (WEATHER_SNOW_RE.test(text)) return { weather: 'snow' }
    return null
  },
  buildTurnCue(params, lang) {
    if (params.weather === 'rain') {
      return lang === 'en'
        ? '\n[App note: gentle rain just started falling on the visual scene. React cozily to the rain.]'
        : '\n[Nota app: ha appena iniziato a cadere una pioggia leggera sullo sfondo. Commenta con tono accogliente.]'
    }
    if (params.weather === 'snow') {
      return lang === 'en'
        ? '\n[App note: soft snowflakes just started falling on the visual scene. React with wonder.]'
        : '\n[Nota app: ha appena iniziato a scendere la neve morbida sullo sfondo. Reagisci con dolcezza e stupore.]'
    }
    return lang === 'en'
      ? '\n[App note: the sky just cleared up on the visual scene. Mention it naturally.]'
      : '\n[Nota app: il cielo sullo sfondo è appena tornato sereno. Commentalo con naturalezza.]'
  },
  onBeforeReply(params, actions) {
    actions.setWeather(params.weather)
  },
}
