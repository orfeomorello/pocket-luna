import { describe, expect, it } from 'vitest'
import { OnboardingMachine } from '../onboardingMachine'

describe('OnboardingMachine', () => {
  it('enforces the golden rule: Act 3 (voice) only fires when TTS is marked ready, and Act 4 when LLM is ready', () => {
    const machine = new OnboardingMachine()
    const steps = machine.startFresh()
    expect(steps.map((s) => s.act)).toEqual(['awakening', 'consciousness'])
    expect(machine.getState().llmReady).toBe(false)
    expect(machine.getState().ttsReady).toBe(false)

    const act3 = machine.markTtsReady()
    expect(act3?.act).toBe('voice')
    expect(act3?.text).toContain('Ecco la mia voce')

    // Calling markTtsReady twice does not duplicate Act 3
    expect(machine.markTtsReady()).toBeNull()

    const act4 = machine.markLlmReady()
    expect(act4?.act).toBe('first-thought')
    expect(machine.getState().llmReady).toBe(true)
    expect(machine.getState().act).toBe('chat')
  })

  it('supports degraded usable mode when LLM download fails', () => {
    const machine = new OnboardingMachine()
    machine.startFresh()
    machine.setError('network')
    expect(machine.getState().error).toBe('network')
    machine.enableDegradedMode()
    expect(machine.getState().degradedMode).toBe(true)
    expect(machine.getState().act).toBe('chat')
  })

  it('keeps llmReady false and phaseLabel loading_cache on return-visit cached boot until markLlmReady fires without repeating Act 4', () => {
    const machine = new OnboardingMachine()
    machine.resumeAlreadyCached()
    expect(machine.getState().llmReady).toBe(false)
    expect(machine.getState().phaseLabel).toBe('loading_cache')

    const act4 = machine.markLlmReady()
    expect(act4).toBeNull()
    expect(machine.getState().llmReady).toBe(true)
    expect(machine.getState().phaseLabel).toBe('ready')
  })

  it('resets llmReady and phaseLabel when entering background sleep mode', () => {
    const machine = new OnboardingMachine()
    machine.resumeAlreadyCached()
    machine.markLlmReady()
    expect(machine.getState().llmReady).toBe(true)

    machine.markSleeping()
    expect(machine.getState().llmReady).toBe(false)
    expect(machine.getState().phaseLabel).toBe('idle')
    expect(machine.getState().error).toBeNull()
  })
})
