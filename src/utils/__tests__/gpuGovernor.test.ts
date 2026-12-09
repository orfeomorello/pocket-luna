import { describe, expect, it } from 'vitest'
import {
  evaluateGpuGovernor,
  getAdaptiveCooldownAfterGenMs,
  getAdaptiveCooldownAfterLoadMs,
  getAdaptiveYieldBeforeInferenceMs,
  getBackgroundSleepDelayMs,
  yieldFramesForGpu,
  type GpuGovernorInput,
} from '../gpuGovernor'

const BASE_IDLE: GpuGovernorInput = {
  tabHidden: false,
  webglContextLost: false,
  initialBootPending: false,
  llmLoadPhase: 'ready',
  isGenerating: false,
  isBgAiBusy: false,
  activeDevice: 'webgpu',
  willUseWebGpu: true,
  inCooldown: false,
  constrainedDevice: false,
}

describe('evaluateGpuGovernor', () => {
  it('runs in full 60 FPS mode when WebGPU is idle and model is ready', () => {
    const decision = evaluateGpuGovernor(BASE_IDLE)
    expect(decision.mode).toBe('full')
    expect(decision.reason).toBe('idle')
    expect(decision.deferWebGlMount).toBe(false)
    expect(decision.targetFps).toBe(60)
    expect(decision.softenVisualEffects).toBe(false)
    expect(decision.particlesEnabled).toBe(true)
    expect(decision.autonomousIdleEnabled).toBe(true)
  })

  it('defers WebGL2 mount and suspends effects during cached model boot & ONNX compilation', () => {
    const cacheDecision = evaluateGpuGovernor({
      ...BASE_IDLE,
      initialBootPending: true,
      llmLoadPhase: 'loading_cache',
    })
    expect(cacheDecision.mode).toBe('suspended')
    expect(cacheDecision.reason).toBe('model_boot_cache')
    expect(cacheDecision.deferWebGlMount).toBe(true)
    expect(cacheDecision.targetFps).toBe(0)
    expect(cacheDecision.softenVisualEffects).toBe(true)
    expect(cacheDecision.particlesEnabled).toBe(false)

    const onnxDecision = evaluateGpuGovernor({
      ...BASE_IDLE,
      initialBootPending: false,
      llmLoadPhase: 'loading_onnx',
    })
    expect(onnxDecision.mode).toBe('suspended')
    expect(onnxDecision.reason).toBe('model_compiling_onnx')
    expect(onnxDecision.deferWebGlMount).toBe(true)
    expect(onnxDecision.targetFps).toBe(0)
  })

  it('uses gentle eco 18 FPS during reply generation so Luna stays alive while softening CSS effects', () => {
    const genDecision = evaluateGpuGovernor({
      ...BASE_IDLE,
      isGenerating: true,
      activeDevice: 'webgpu',
    })
    expect(genDecision.mode).toBe('eco')
    expect(genDecision.reason).toBe('llm_generating')
    expect(genDecision.targetFps).toBe(18)
    expect(genDecision.softenVisualEffects).toBe(true)
    expect(genDecision.autonomousIdleEnabled).toBe(false)

    // WASM generation also uses gentle eco mode
    const wasmGen = evaluateGpuGovernor({
      ...BASE_IDLE,
      isGenerating: true,
      activeDevice: 'wasm',
      willUseWebGpu: false,
    })
    expect(wasmGen.mode).toBe('eco')
    expect(wasmGen.targetFps).toBe(18)
    expect(wasmGen.softenVisualEffects).toBe(true)

    // Brief cooldown ramps cleanly via eco before full
    const cooldown = evaluateGpuGovernor({ ...BASE_IDLE, inCooldown: true })
    expect(cooldown.mode).toBe('eco')
    expect(cooldown.reason).toBe('gpu_cooldown')
    expect(cooldown.targetFps).toBe(24)
  })

  it('uses eco during background AI tasks and suspends on hidden tab or WebGL context loss', () => {
    expect(evaluateGpuGovernor({ ...BASE_IDLE, isBgAiBusy: true }).mode).toBe('eco')
    expect(evaluateGpuGovernor({ ...BASE_IDLE, tabHidden: true }).mode).toBe('suspended')
    expect(evaluateGpuGovernor({ ...BASE_IDLE, webglContextLost: true }).reason).toBe('webgl_lost')
  })

  it('uses eco mode during network download and defers WebGL mount on constrained mobile devices', () => {
    const desktopDl = evaluateGpuGovernor({ ...BASE_IDLE, llmLoadPhase: 'downloading' })
    expect(desktopDl.mode).toBe('eco')
    expect(desktopDl.deferWebGlMount).toBe(false)
    expect(desktopDl.particlesEnabled).toBe(false)

    const mobileDl = evaluateGpuGovernor({
      ...BASE_IDLE,
      llmLoadPhase: 'downloading',
      constrainedDevice: true,
    })
    expect(mobileDl.mode).toBe('eco')
    expect(mobileDl.deferWebGlMount).toBe(true)
  })

  it('keeps ambient floating particles active when idle even on constrained devices', () => {
    const mobileIdle = evaluateGpuGovernor({
      ...BASE_IDLE,
      constrainedDevice: true,
    })
    expect(mobileIdle.mode).toBe('eco')
    expect(mobileIdle.targetFps).toBe(30)
    expect(mobileIdle.particlesEnabled).toBe(true)
    expect(mobileIdle.softenVisualEffects).toBe(false)
  })

  it('keeps Luna smoothly alive at lightweight eco FPS on mobile during WebGPU generation and typing (never frozen)', () => {
    const mobileGen = evaluateGpuGovernor({
      ...BASE_IDLE,
      constrainedDevice: true,
      isGenerating: true,
      activeDevice: 'webgpu',
    })
    expect(mobileGen.mode).toBe('eco')
    expect(mobileGen.targetFps).toBe(15)
    expect(mobileGen.softenVisualEffects).toBe(true)
    expect(mobileGen.particlesEnabled).toBe(false)

    const mobileTyping = evaluateGpuGovernor({
      ...BASE_IDLE,
      constrainedDevice: true,
      isTyping: true,
    })
    expect(mobileTyping.mode).toBe('eco')
    expect(mobileTyping.reason).toBe('user_typing')
    expect(mobileTyping.targetFps).toBe(18)
    expect(mobileTyping.particlesEnabled).toBe(false)
    expect(mobileTyping.softenVisualEffects).toBe(true)
  })

  it('yieldFramesForGpu never hangs when requestAnimationFrame is paused (unfocused/occluded browser)', async () => {
    const origRaf = globalThis.requestAnimationFrame
    const origCancel = globalThis.cancelAnimationFrame
    try {
      // Simulate a backgrounded/occluded browser whose rAF callback never fires
      globalThis.requestAnimationFrame = (() => 42) as typeof requestAnimationFrame
      globalThis.cancelAnimationFrame = (() => undefined) as typeof cancelAnimationFrame

      const start = Date.now()
      await yieldFramesForGpu(20)
      const elapsed = Date.now() - start
      expect(elapsed).toBeLessThan(250)
    } finally {
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancel
    }
  })

  it('shortens GPU settle delays only when memory pressure is safe', () => {
    expect(getAdaptiveYieldBeforeInferenceMs('safe', false)).toBeLessThan(
      getAdaptiveYieldBeforeInferenceMs('warning', false),
    )
    expect(getAdaptiveYieldBeforeInferenceMs('safe', true)).toBe(40)
    expect(getAdaptiveCooldownAfterGenMs('safe', false)).toBe(60)
    expect(getAdaptiveCooldownAfterLoadMs('safe', true)).toBeLessThan(
      getAdaptiveCooldownAfterLoadMs('critical', true),
    )
    expect(getAdaptiveCooldownAfterGenMs('critical', true)).toBe(120)
  })

  it('maps backgroundMemoryMode to expected auto-sleep delays', () => {
    expect(getBackgroundSleepDelayMs('sleep-immediate')).toBe(0)
    expect(getBackgroundSleepDelayMs('sleep-60s')).toBe(60_000)
    expect(getBackgroundSleepDelayMs('sleep-3m')).toBe(180_000)
    expect(getBackgroundSleepDelayMs('keep-alive')).toBeNull()
  })
})
