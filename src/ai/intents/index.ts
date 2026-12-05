import { ambientSoundIntent } from './builtins/ambientSound'
import { dateTimeIntent } from './builtins/dateTime'
import { expressionIntent } from './builtins/expression'
import { goodnightSleepIntent } from './builtins/goodnight'
import { miniGameIntent } from './builtins/miniGame'
import { musicIntent } from './builtins/music'
import { rememberFactIntent } from './builtins/remember'
import { changeSceneIntent } from './builtins/scene'
import { selfieIntent } from './builtins/selfie'
import { changeTimeIntent } from './builtins/timeOfDay'
import { ticTacToeIntent } from './builtins/ticTacToe'
import { focusTimerIntent } from './builtins/timer'
import { voiceModeIntent } from './builtins/voiceMode'
import { changeWeatherIntent } from './builtins/weather'
import { IntentRegistry } from './registry'

export { IntentRegistry } from './registry'
export type {
  CompanionIntent,
  DetectedIntentMatch,
  DirectIntentReply,
  IntentDetectContext,
  IntentExecutionActions,
  IntentMetadata,
} from './types'

export {
  ambientSoundIntent,
  changeSceneIntent,
  changeTimeIntent,
  changeWeatherIntent,
  dateTimeIntent,
  expressionIntent,
  focusTimerIntent,
  goodnightSleepIntent,
  miniGameIntent,
  musicIntent,
  rememberFactIntent,
  selfieIntent,
  ticTacToeIntent,
  voiceModeIntent,
}

/**
 * Creates the default Companion Intent Registry pre-loaded with all built-in intents.
 * New intents can be added simply by creating a `CompanionIntent` module and calling `.register(...)`.
 */
export function createDefaultIntentRegistry(): IntentRegistry {
  return new IntentRegistry()
    .register(changeSceneIntent)
    .register(changeTimeIntent)
    .register(changeWeatherIntent)
    .register(ambientSoundIntent)
    .register(musicIntent)
    .register(voiceModeIntent)
    .register(rememberFactIntent)
    .register(focusTimerIntent)
    .register(dateTimeIntent)
    .register(ticTacToeIntent)
    .register(miniGameIntent)
    .register(selfieIntent)
    .register(expressionIntent)
    .register(goodnightSleepIntent)
}
