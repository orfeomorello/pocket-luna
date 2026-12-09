import { describe, expect, it } from 'vitest'
import {
  SessionLoadCoordinator,
  extractOnnxSessionGroup,
  getSessionGcYieldMs,
  getSessionGroupPriority,
  isLargeModelOnnxSession,
} from '../sessionLoadCoordinator'

describe('SessionLoadCoordinator', () => {
  it('groups .onnx and .onnx_data files into canonical session names and ignores non-ONNX assets', () => {
    expect(
      extractOnnxSessionGroup(
        'https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main/onnx/decoder_model_merged_q4f16.onnx',
      ),
    ).toBe('decoder_model_merged')
    expect(
      extractOnnxSessionGroup(
        'https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main/onnx/decoder_model_merged_q4f16.onnx_data',
      ),
    ).toBe('decoder_model_merged')
    expect(
      extractOnnxSessionGroup(
        'https://huggingface.co/onnx-community/gemma-4-E2B-it-qat-mobile-ONNX/resolve/main/onnx/vision_encoder_fp16.onnx_data_1',
      ),
    ).toBe('vision_encoder')
    expect(
      extractOnnxSessionGroup(
        'https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main/tokenizer.json',
      ),
    ).toBeNull()
    expect(
      extractOnnxSessionGroup(
        'https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main/config.json',
      ),
    ).toBeNull()
  })

  it('uses a shorter GC pause between sessions on desktop than on mobile', () => {
    expect(getSessionGcYieldMs(true)).toBe(150)
    expect(getSessionGcYieldMs(false)).toBe(40)
    expect(getSessionGcYieldMs(false)).toBeLessThan(getSessionGcYieldMs(true))
  })

  it('prioritizes largest sessions first to minimize unified RAM peak on mobile', () => {
    expect(getSessionGroupPriority('decoder_model_merged')).toBeLessThan(
      getSessionGroupPriority('embed_tokens'),
    )
    expect(getSessionGroupPriority('embed_tokens')).toBeLessThan(
      getSessionGroupPriority('vision_encoder'),
    )
    expect(getSessionGroupPriority('vision_encoder')).toBeLessThan(
      getSessionGroupPriority('audio_encoder'),
    )
  })

  it('serializes parallel sessions 1 at a time in largest-first order and allows same-group files together', async () => {
    const coord = new SessionLoadCoordinator({ batchWindowMs: 15, gcYieldMs: 5 })
    const started: string[] = []
    let activeCount = 0
    let maxConcurrent = 0

    const runSession = async (group: string) => {
      // Simulate getSession() requesting both .onnx and .onnx_data concurrently for the same group
      await Promise.all([coord.acquire(group), coord.acquire(group)])
      started.push(group)
      activeCount++
      maxConcurrent = Math.max(maxConcurrent, activeCount)
      await new Promise((r) => setTimeout(r, 10))
      activeCount--
      await coord.releaseActiveSession()
    }

    // Even when embed_tokens & audio_encoder arrive before decoder_model_merged,
    // decoder_model_merged MUST run first while GPU VRAM is empty.
    await Promise.all([
      runSession('embed_tokens'),
      runSession('audio_encoder'),
      runSession('vision_encoder'),
      runSession('decoder_model_merged'),
    ])

    expect(maxConcurrent).toBe(1)
    expect(started).toEqual([
      'decoder_model_merged',
      'embed_tokens',
      'vision_encoder',
      'audio_encoder',
    ])
    expect(coord.getActiveGroup()).toBeNull()
    expect(coord.hasPendingWaiters()).toBe(false)
  })

  it('reset() cleanly unblocks stranded waiters so errors never deadlock', async () => {
    const coord = new SessionLoadCoordinator({ batchWindowMs: 5, gcYieldMs: 5 })
    await coord.acquire('decoder_model_merged')
    const waiting = coord.acquire('embed_tokens')
    expect(coord.hasPendingWaiters()).toBe(true)

    coord.reset()
    await waiting
    expect(coord.getActiveGroup()).toBeNull()
    expect(coord.hasPendingWaiters()).toBe(false)
  })

  it('distinguishes real model ONNX sessions from tiny TensorOpRegistry helper ops', () => {
    expect(isLargeModelOnnxSession(new Uint8Array(128))).toBe(false)
    expect(isLargeModelOnnxSession(new Uint8Array(200_000))).toBe(true)
    expect(
      isLargeModelOnnxSession(new Uint8Array(500), {
        externalData: [{ path: 'decoder_model_merged_q4f16.onnx_data', data: new Uint8Array(16) }],
      }),
    ).toBe(true)
  })
})
