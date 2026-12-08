import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultIntentRegistry,
  type CompanionIntent,
  type IntentDetectContext,
  type IntentExecutionActions,
} from '../index'

const BASE_CTX: IntentDetectContext = {
  language: 'it',
  hasUserImages: false,
  currentScene: 'cafe',
  currentTimeOfDay: 'auto',
  voiceReplyMode: 'on-voice',
  isAnonymousChat: false,
}

function createMockActions(): IntentExecutionActions {
  return {
    setScene: vi.fn(),
    setTimeOfDay: vi.fn(),
    setWeather: vi.fn(),
    setAmbientSound: vi.fn(),
    playMusic: vi.fn(),
    pauseMusic: vi.fn(),
    nextMusicTrack: vi.fn(),
    previousMusicTrack: vi.fn(),
    playMusicTrack: vi.fn(),
    startFocusTimer: vi.fn(),
    stopFocusTimer: vi.fn(),
    openTicTacToe: vi.fn(),
    closeTicTacToe: vi.fn(),
    setVoiceReplyMode: vi.fn(),
    saveMemoryFact: vi.fn(async () => undefined),
    addBondPoints: vi.fn(),
    scheduleSleepAfterReply: vi.fn(),
  }
}

describe('Modular Companion Intent Registry', () => {
  it('detects scene, time-of-day, voice mode, memory, expression, selfie, and goodnight intents', async () => {
    const registry = createDefaultIntentRegistry()

    const sceneMatches = registry.detect('Andiamo sotto i ciliegi!', BASE_CTX)
    expect(sceneMatches.map((m) => m.intent.id)).toContain('change_scene')
    const actions1 = createMockActions()
    await registry.runBeforeReply(sceneMatches, actions1)
    expect(actions1.setScene).toHaveBeenCalledWith('sakura')

    const timeMatches = registry.detect('Metti il tramonto per favore', BASE_CTX)
    expect(timeMatches.map((m) => m.intent.id)).toContain('change_time')
    const actions2 = createMockActions()
    await registry.runBeforeReply(timeMatches, actions2)
    expect(actions2.setTimeOfDay).toHaveBeenCalledWith('sunset')

    const voiceMatches = registry.detect('Rispondimi a voce da ora in poi', BASE_CTX)
    expect(voiceMatches.map((m) => m.intent.id)).toContain('voice_mode')
    const actions3 = createMockActions()
    await registry.runBeforeReply(voiceMatches, actions3)
    expect(actions3.setVoiceReplyMode).toHaveBeenCalledWith('always')

    const memMatches = registry.detect('Ricordati che adoro il caffè espresso.', BASE_CTX)
    expect(memMatches.map((m) => m.intent.id)).toContain('remember_fact')
    const actions4 = createMockActions()
    await registry.runBeforeReply(memMatches, actions4)
    expect(actions4.saveMemoryFact).toHaveBeenCalledWith('preference', 'adoro il caffè espresso')

    const exprMatches = registry.detect("Fammi l'occhiolino!", BASE_CTX)
    expect(exprMatches.map((m) => m.intent.id)).toContain('expression')
    expect(registry.resolveRequestedEmotion(exprMatches)).toBe('wink')

    const gnMatches = registry.detect('Buonanotte Luna, riposati!', BASE_CTX)
    expect(gnMatches.map((m) => m.intent.id)).toContain('goodnight_sleep')
    expect(registry.resolveRequestedEmotion(gnMatches)).toBe('sleepy')
    const actions5 = createMockActions()
    await registry.runAfterReply(gnMatches, actions5)
    expect(actions5.scheduleSleepAfterReply).toHaveBeenCalledTimes(1)

    const timeQueryMatches = registry.detect('Che ora è e che giorno è domani?', BASE_CTX)
    expect(timeQueryMatches.map((m) => m.intent.id)).toContain('date_time_query')
    const dtCue = registry.buildCombinedTurnCue(timeQueryMatches, 'it')
    expect(dtCue).toContain('orologio locale esatto')
    expect(dtCue).toContain('+1 giorni')

    const directTimeMatches = registry.detect('Mi dici che ore sono?', BASE_CTX)
    const directReply = registry.resolveDirectReply(directTimeMatches, 'it', 'Mi dici che ore sono?')
    expect(directReply).not.toBeNull()
    expect(directReply!.text).toMatch(/^Sono le \d{2}:\d{2}!$/)

    // New scenes (beach, library, rooftop), weather, ambient sound, timer, and mini-games
    const beachMatches = registry.detect('Andiamo in spiaggia!', BASE_CTX)
    const actionsBeach = createMockActions()
    await registry.runBeforeReply(beachMatches, actionsBeach)
    expect(actionsBeach.setScene).toHaveBeenCalledWith('beach')

    const pizzaMatches = registry.detect('Andiamo in pizzeria!', BASE_CTX)
    const actionsPizza = createMockActions()
    await registry.runBeforeReply(pizzaMatches, actionsPizza)
    expect(actionsPizza.setScene).toHaveBeenCalledWith('pizzeria')

    const newSceneCases = [
      ['Andiamo alla stazione al tramonto!', 'station'],
      ['Portami al luna park!', 'carnival'],
      ['Andiamo in un giardino zen.', 'zen'],
      ['Andiamo al museo d’arte.', 'museum'],
      ['Andiamo in un jazz club.', 'jazz'],
      ["Let's go to the train station", 'station'],
      ['Changement de décor : 美術館に行こう', 'museum'],
    ] as const
    for (const [text, scene] of newSceneCases) {
      const matches = registry.detect(text, BASE_CTX)
      const actions = createMockActions()
      await registry.runBeforeReply(matches, actions)
      expect(actions.setScene).toHaveBeenCalledWith(scene)
    }

    const trisMatches = registry.detect('Giochiamo a tris!', BASE_CTX)
    expect(trisMatches.map((m) => m.intent.id)).toContain('tic_tac_toe')
    const actionsTris = createMockActions()
    await registry.runBeforeReply(trisMatches, actionsTris)
    expect(actionsTris.openTicTacToe).toHaveBeenCalledTimes(1)
    const trisDirect = registry.resolveDirectReply(trisMatches, 'it', 'Giochiamo a tris!')
    expect(trisDirect?.text).toContain('❌')

    const weatherMatches = registry.detect('Facciamo piovere fuori!', BASE_CTX)
    const actionsWeather = createMockActions()
    await registry.runBeforeReply(weatherMatches, actionsWeather)
    expect(actionsWeather.setWeather).toHaveBeenCalledWith('rain')

    const soundMatches = registry.detect('Metti il suono del mare', BASE_CTX)
    const actionsSound = createMockActions()
    await registry.runBeforeReply(soundMatches, actionsSound)
    expect(actionsSound.setAmbientSound).toHaveBeenCalledWith('ocean')

    const timerMatches = registry.detect('Metti un timer di 25 minuti per studiare', BASE_CTX)
    const actionsTimer = createMockActions()
    await registry.runBeforeReply(timerMatches, actionsTimer)
    expect(actionsTimer.startFocusTimer).toHaveBeenCalledWith(1500, 'studiare')
    const timerDirect = registry.resolveDirectReply(
      timerMatches,
      'it',
      'Metti un timer di 25 minuti per studiare',
    )
    expect(timerDirect?.text).toContain('25 minuti')

    const diceMatches = registry.detect('Tira un d20!', BASE_CTX)
    const diceReply = registry.resolveDirectReply(diceMatches, 'it', 'Tira un d20!')
    expect(diceReply?.text).toMatch(/dado da 20/)

    const pickMatches = registry.detect('Scegli tra pizza o sushi?', BASE_CTX)
    const pickReply = registry.resolveDirectReply(pickMatches, 'it', 'Scegli tra pizza o sushi?')
    expect(pickReply?.text).toMatch(/pizza|sushi/)

    const rpsMatches = registry.detect('Sasso!', BASE_CTX)
    const rpsReply = registry.resolveDirectReply(rpsMatches, 'it', 'Sasso!')
    expect(rpsReply).not.toBeNull()
  })

  it('supports multi-intent turns in priority order (e.g. change_scene before selfie)', async () => {
    const registry = createDefaultIntentRegistry()
    const matches = registry.detect('Andiamo sotto i ciliegi e mandami un selfie!', BASE_CTX)

    expect(matches.map((m) => m.intent.id)).toEqual(['change_scene', 'selfie'])
    const cue = registry.buildCombinedTurnCue(matches, 'it')
    expect(cue).toContain('ciliegi')
    expect(cue).toContain('selfie')

    const actions = createMockActions()
    await registry.runBeforeReply(matches, actions)
    expect(actions.setScene).toHaveBeenCalledWith('sakura')
  })

  it('avoids false positives on normal conversation and respects anonymous chat for memory', () => {
    const registry = createDefaultIntentRegistry()

    expect(registry.detect('Oggi sono un po triste e stanco', BASE_CTX)).toEqual([])
    expect(registry.detect('Che bella giornata al parco ieri', BASE_CTX)).toEqual([])
    expect(
      registry.detect('Ricordati che domani ho una riunione', {
        ...BASE_CTX,
        isAnonymousChat: true,
      }),
    ).toEqual([])
  })

  it('detects music intents and drives the player actions', async () => {
    const registry = createDefaultIntentRegistry()

    const playMatches = registry.detect('Metti della musica di sottofondo', BASE_CTX)
    expect(playMatches.map((m) => m.intent.id)).toContain('music_player')
    const playActions = createMockActions()
    await registry.runBeforeReply(playMatches, playActions)
    expect(playActions.playMusic).toHaveBeenCalled()

    const pauseMatches = registry.detect('Pause the music', BASE_CTX)
    expect(pauseMatches.map((m) => m.intent.id)).toContain('music_player')
    const pauseActions = createMockActions()
    await registry.runBeforeReply(pauseMatches, pauseActions)
    expect(pauseActions.pauseMusic).toHaveBeenCalled()

    const spegniMatches = registry.detect('Spegni la musica', BASE_CTX)
    expect(spegniMatches.map((m) => m.intent.id)).toContain('music_player')
    const spegniActions = createMockActions()
    await registry.runBeforeReply(spegniMatches, spegniActions)
    expect(spegniActions.pauseMusic).toHaveBeenCalled()

    const nextMatches = registry.detect('prossima canzone', BASE_CTX)
    const nextActions = createMockActions()
    await registry.runBeforeReply(nextMatches, nextActions)
    expect(nextActions.nextMusicTrack).toHaveBeenCalled()

    const namedMatches = registry.detect('metti Tears in the Rain', BASE_CTX)
    const namedActions = createMockActions()
    await registry.runBeforeReply(namedMatches, namedActions)
    expect(namedActions.playMusicTrack).toHaveBeenCalledWith('tears-in-the-rain')
  })

  it('allows registering new custom intents modularly without touching core code', () => {
    const registry = createDefaultIntentRegistry()
    const customIntent: CompanionIntent<{ topic: string }> = {
      id: 'custom_quiz',
      priority: 60,
      detect(text) {
        return /fammi un quiz/i.test(text) ? { topic: 'general' } : null
      },
      buildTurnCue(params) {
        return `\n[Quiz: ${params.topic}]`
      },
    }

    registry.register(customIntent)
    expect(registry.listIds()).toContain('custom_quiz')
    const matches = registry.detect('Ehi Luna, fammi un quiz!', BASE_CTX)
    expect(matches.map((m) => m.intent.id)).toEqual(['custom_quiz'])
    expect(registry.buildCombinedTurnCue(matches, 'it')).toContain('[Quiz: general]')

    const catalog = registry.getCatalog()
    expect(catalog.length).toBe(14)
    for (const entry of catalog) {
      expect(entry.meta.icon.length).toBeGreaterThan(0)
      expect(entry.meta.title.it.length).toBeGreaterThan(0)
      expect(entry.meta.example.it.length).toBeGreaterThan(0)
    }
  })
})
