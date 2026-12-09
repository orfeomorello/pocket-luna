/**
 * Intelligent GPU & rendering load governor.
 *
 * Coordinates WebGL2 character animation, CSS compositor effects (blur, drop-shadow,
 * particles, backdrop-filter), and WebGPU/ONNX LLM workloads so they never fight
 * over the same GPU process, VRAM, or main thread during heavy transitions:
 *   - Cached model reload / WebGPU shader compilation (defers WebGL2 mount completely)
 *   - Chat reply prefill & token generation (freezes WebGL2 in calm thinking pose at 0 FPS)
 *   - Background AI tasks (ASR, memory extraction, rolling summary — deferred after reply emotion)
 *   - Hidden browser tabs & WebGL context loss recovery
 */

import type { GpuMemoryLevel } from './gpuMemoryGuard'
import type { BackgroundMemoryMode } from './preferences'

export type StagePerformanceMode = 'full' | 'eco' | 'suspended'

export type GpuLoadReason =
  | 'idle'
  | 'tab_hidden'
  | 'webgl_lost'
  | 'model_boot_cache'
  | 'model_compiling_onnx'
  | 'model_downloading'
  | 'llm_generating'
  | 'bg_ai_task'
  | 'gpu_cooldown'
  | 'user_typing'
  | 'low_memory_mobile'

export type LlmLoadPhase = 'idle' | 'downloading' | 'loading_cache' | 'loading_onnx' | 'ready'

export interface GpuGovernorInput {
  tabHidden: boolean
  webglContextLost: boolean
  /** True while startup is checking/booting a cached model or during post-load settle cooldown. */
  initialBootPending: boolean
  llmLoadPhase: LlmLoadPhase
  isGenerating: boolean
  isBgAiBusy: boolean
  activeDevice: 'webgpu' | 'wasm'
  willUseWebGpu: boolean
  inCooldown: boolean
  constrainedDevice: boolean
  /** True while the user is actively typing in the chat input bar. */
  isTyping?: boolean
}

export interface GpuGovernorDecision {
  mode: StagePerformanceMode
  reason: GpuLoadReason
  /** When true, do not even instantiate the WebGL2 context yet; show crisp static portrait instead. */
  deferWebGlMount: boolean
  /** Target frame-rate cap for the character animation loop (0 = stopped). */
  targetFps: number
  /** Disable GPU-expensive CSS effects (blur, backdrop-filter, parallax, drop-shadow). */
  softenVisualEffects: boolean
  /** Whether floating ambient stage particles should run. */
  particlesEnabled: boolean
  /** Whether autonomous idle saccades and spontaneous micro-gestures should run. */
  autonomousIdleEnabled: boolean
}

/** Pause WebGL2 and wait ~2 frames before sending heavy WebGPU load/generate jobs to the worker. */
export const GPU_YIELD_BEFORE_INFERENCE_MS = 60

/** Let WebGPU's compilation queue settle before creating/resuming WebGL2 after model load. */
export const GPU_COOLDOWN_AFTER_LOAD_MS = 380

/** Brief GPU queue drain after token decode finishes before resuming full emotion animation. */
export const GPU_COOLDOWN_AFTER_GEN_MS = 120

/** Wait after a reply so the user sees the full emotion & speech reaction before background AI runs. */
export const BG_AI_POST_EMOTION_DELAY_MS = 3000

/**
 * Adaptive GPU settle delays. The fixed constants are the safe worst case used
 * whenever memory is under pressure. When the predictive guard reports `safe`,
 * we can skip part of the wait (fewer idle frames between turns) without
 * risking a WebGL/WebGPU contention crash.
 */
export function getAdaptiveYieldBeforeInferenceMs(
  level: GpuMemoryLevel,
  constrained: boolean,
): number {
  return level === 'safe' ? (constrained ? 40 : 24) : GPU_YIELD_BEFORE_INFERENCE_MS
}

export function getAdaptiveCooldownAfterGenMs(
  level: GpuMemoryLevel,
  constrained: boolean,
): number {
  return level === 'safe' ? (constrained ? 80 : 60) : GPU_COOLDOWN_AFTER_GEN_MS
}

export function getAdaptiveCooldownAfterLoadMs(
  level: GpuMemoryLevel,
  constrained: boolean,
): number {
  return level === 'safe' ? (constrained ? 260 : 180) : GPU_COOLDOWN_AFTER_LOAD_MS
}

/**
 * Returns how long to wait after the tab goes to background before unloading the
 * model/worker to free pinned WebGPU + WASM RAM, or `null` to keep it loaded.
 */
export function getBackgroundSleepDelayMs(mode: BackgroundMemoryMode): number | null {
  switch (mode) {
    case 'sleep-immediate':
      return 0
    case 'sleep-60s':
      return 60_000
    case 'sleep-3m':
      return 180_000
    case 'keep-alive':
      return null
  }
}

export function evaluateGpuGovernor(input: GpuGovernorInput): GpuGovernorDecision {
  // Rule 1: Backgrounded tab always yields 100% of GPU & animation cycles.
  if (input.tabHidden) {
    return {
      mode: 'suspended',
      reason: 'tab_hidden',
      deferWebGlMount: input.initialBootPending,
      targetFps: 0,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 2: WebGL context loss keeps static portrait visible until restored.
  if (input.webglContextLost) {
    return {
      mode: 'suspended',
      reason: 'webgl_lost',
      deferWebGlMount: false,
      targetFps: 0,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 3: ONNX / WebGPU session compilation is the highest VRAM & shader-compile peak.
  if (input.llmLoadPhase === 'loading_onnx') {
    return {
      mode: 'suspended',
      reason: 'model_compiling_onnx',
      deferWebGlMount: true,
      targetFps: 0,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 4: Loading cached model from OPFS / initial cached startup boot — never race WebGL2 against WebGPU init.
  if (input.llmLoadPhase === 'loading_cache' || input.initialBootPending) {
    return {
      mode: 'suspended',
      reason: 'model_boot_cache',
      deferWebGlMount: true,
      targetFps: 0,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 5: Active reply generation — with non-MSAA / no-depth / DPR-capped OffscreenCanvas WebGL2
  // (< 0.4 ms/frame), Luna stays gently alive (15 FPS mobile, 18 FPS desktop) without ever freezing!
  if (input.isGenerating) {
    return {
      mode: 'eco',
      reason: 'llm_generating',
      deferWebGlMount: false,
      targetFps: input.constrainedDevice ? 15 : 18,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 6: Background AI tasks (memory extraction, context compression) — stay gently alive.
  if (input.isBgAiBusy) {
    return {
      mode: 'eco',
      reason: 'bg_ai_task',
      deferWebGlMount: false,
      targetFps: input.constrainedDevice ? 15 : 18,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 7: Short post-WebGPU settle cooldown before ramping back to full effects.
  if (input.inCooldown) {
    return {
      mode: 'eco',
      reason: 'gpu_cooldown',
      deferWebGlMount: false,
      targetFps: 24,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 7b: Active typing on mobile — lightweight 18 FPS eco mode with particles/blurs off
  // so soft keyboard input stays butter-smooth while Luna keeps tracking the user's typing.
  if (input.isTyping && input.constrainedDevice) {
    return {
      mode: 'eco',
      reason: 'user_typing',
      deferWebGlMount: false,
      targetFps: 18,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 8: First-time network download (mostly I/O, not yet compiling shaders).
  if (input.llmLoadPhase === 'downloading') {
    return {
      mode: 'eco',
      reason: 'model_downloading',
      deferWebGlMount: input.constrainedDevice,
      targetFps: 24,
      softenVisualEffects: true,
      particlesEnabled: false,
      autonomousIdleEnabled: false,
    }
  }

  // Rule 9: Constrained low-RAM mobile device (model idle: keep magical atmosphere & cap FPS to 30).
  if (input.constrainedDevice) {
    return {
      mode: 'eco',
      reason: 'low_memory_mobile',
      deferWebGlMount: false,
      targetFps: 30,
      softenVisualEffects: false,
      particlesEnabled: true,
      autonomousIdleEnabled: true,
    }
  }

  // Rule 10: Normal interactive presence (model ready & idle, full smooth 60 FPS cap).
  return {
    mode: 'full',
    reason: 'idle',
    deferWebGlMount: false,
    targetFps: 60,
    softenVisualEffects: false,
    particlesEnabled: true,
    autonomousIdleEnabled: true,
  }
}

/**
 * Yields briefly so any paused/calm WebGL2 frame commits and the GPU command queue drains
 * before launching a heavy WebGPU worker operation (`load` or `generate`).
 *
 * CRITICAL: Never hangs when the browser window is unfocused, occluded, or backgrounded
 * (where `requestAnimationFrame` is paused indefinitely by the browser). Always races
 * against a strict hard timeout and skips rAF completely when `document.hidden` is true.
 */
export async function yieldFramesForGpu(ms = GPU_YIELD_BEFORE_INFERENCE_MS): Promise<void> {
  if (typeof document !== 'undefined' && document.hidden) {
    return
  }
  const waitMs = Math.max(0, ms)
  const hardCeilingMs = Math.max(24, waitMs + 24)

  await new Promise<void>((resolve) => {
    let settled = false
    let rafId: number | null = null
    let afterRafTimer: ReturnType<typeof setTimeout> | null = null

    const finish = () => {
      if (settled) return
      settled = true
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId)
      }
      clearTimeout(hardTimer)
      if (afterRafTimer !== null) {
        clearTimeout(afterRafTimer)
      }
      resolve()
    }

    // Hard timeout guarantees unfocused/occluded desktop windows NEVER freeze model loading
    const hardTimer = setTimeout(finish, hardCeilingMs)

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null
        if (waitMs > 0) {
          afterRafTimer = setTimeout(finish, waitMs)
        } else {
          finish()
        }
      })
    } else {
      afterRafTimer = setTimeout(finish, waitMs)
    }
  })
}
