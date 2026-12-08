import { describe, expect, it } from 'vitest'
import {
  buildIncrementalInputIds,
  canContinueKvCache,
  canUseKvCacheForTurn,
  extractIncrementalDeltaText,
  resolveEosTokenId,
  type KvCacheEntry,
} from '../kvCache'

function fakeGemma4ChatTemplate(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  opts: { tokenize: false; add_generation_prompt: true; enable_thinking: boolean },
): string {
  let out = '<bos>'
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    out += `<|turn>${role}\n${m.content}<turn|>\n`
  }
  if (opts.add_generation_prompt) {
    out += '<|turn>model\n'
    if (!opts.enable_thinking) {
      out += '<|channel>thought\n<channel|>'
    }
  }
  return out
}

describe('Gemma 4 incremental KV-cache helpers', () => {
  const baseCache: KvCacheEntry = {
    epoch: 1,
    enableThinking: false,
    // [bos, ..., turn_end(106)] -> past_key_values covers indices 0..5 (length 6)
    sequenceIds: [2n, 10n, 20n, 30n, 40n, 50n, 106n],
    pastLength: 6,
    eosTokenId: 106n,
    promptMessages: [
      { role: 'system', content: 'Sei Luna.' },
      { id: 'u1', role: 'user', content: 'Ciao!\n[Nota app: test cue]' },
    ],
    generatedReplyTrimmed: 'Ciao! Come stai? [smile]',
    pastKeyValues: {},
  }

  it('allows incremental KV reuse on exact +1 assistant / +1 user turn even when previous user turn had a transient cue', () => {
    const ok = canContinueKvCache(baseCache, {
      epoch: 1,
      enableThinking: false,
      messages: [
        { role: 'system', content: 'Sei Luna.' },
        { id: 'u1', role: 'user', content: 'Ciao!' },
        { id: 'a1', role: 'assistant', content: 'Ciao! Come stai? [smile]' },
        { id: 'u2', role: 'user', content: 'Tutto bene!' },
      ],
    })
    expect(ok).toBe(true)
  })

  it('rejects KV reuse when epoch changes, thinking toggles, system changes, or assistant reply was replaced', () => {
    const nextMessages = [
      { role: 'system' as const, content: 'Sei Luna.' },
      { id: 'u1', role: 'user' as const, content: 'Ciao!' },
      { id: 'a1', role: 'assistant' as const, content: 'Ciao! Come stai? [smile]' },
      { id: 'u2', role: 'user' as const, content: 'Tutto bene!' },
    ]
    expect(
      canContinueKvCache(baseCache, { epoch: 2, enableThinking: false, messages: nextMessages }),
    ).toBe(false)
    expect(
      canContinueKvCache(baseCache, { epoch: 1, enableThinking: true, messages: nextMessages }),
    ).toBe(false)
    expect(
      canContinueKvCache(baseCache, {
        epoch: 1,
        enableThinking: false,
        messages: [
          { role: 'system', content: 'Sei Luna.' },
          { id: 'u1', role: 'user', content: 'Ciao!' },
          { id: 'a1', role: 'assistant', content: 'Caption sostitutiva diversa' },
          { id: 'u2', role: 'user', content: 'Tutto bene!' },
        ],
      }),
    ).toBe(false)
  })

  it('extracts the exact Gemma 4 delta suffix closing the previous turn and opening the next generation prompt', () => {
    const delta = extractIncrementalDeltaText(fakeGemma4ChatTemplate, 'Come va oggi?', false)
    expect(delta).toBe(
      '<turn|>\n<|turn>user\nCome va oggi?<turn|>\n<|turn>model\n<|channel>thought\n<channel|>',
    )

    const deltaThinking = extractIncrementalDeltaText(fakeGemma4ChatTemplate, 'Spiegamelo', true)
    expect(deltaThinking).toBe('<turn|>\n<|turn>user\nSpiegamelo<turn|>\n<|turn>model\n')
  })

  it('concatenates cached KV prefix with verified delta tokens and handles EOS already cached safely', () => {
    const deltaTokens = [106n, 108n, 105n, 777n, 106n, 108n, 105n]
    const built = buildIncrementalInputIds(baseCache, deltaTokens)
    expect(built).not.toBeNull()
    expect(built!.fullInputIds).toEqual([
      2n, 10n, 20n, 30n, 40n, 50n, // pastLength=6 cached tokens
      106n, 108n, 105n, 777n, 106n, 108n, 105n, // delta starting with un-prefilled EOS (106)
    ])
    expect(built!.deltaLength).toBe(7)

    // Mismatched first delta token must return null (safe fallback to full prefill)
    expect(buildIncrementalInputIds(baseCache, [999n, 108n, 105n])).toBeNull()

    // If runtime already cached the EOS token (pastLength === sequenceIds.length), skip duplicate EOS
    const alreadyCachedEos: KvCacheEntry = { ...baseCache, pastLength: 7 }
    const builtNoDup = buildIncrementalInputIds(alreadyCachedEos, deltaTokens)
    expect(builtNoDup?.fullInputIds).toEqual([
      2n, 10n, 20n, 30n, 40n, 50n, 106n,
      108n, 105n, 777n, 106n, 108n, 105n,
    ])
  })

  it('resolves scalar and array EOS token IDs cleanly', () => {
    expect(resolveEosTokenId(106n, [1, 106])).toBe(106n)
    expect(resolveEosTokenId(55n, [1, 106], 2)).toBeNull()
    expect(resolveEosTokenId(106n, undefined, 106)).toBe(106n)
  })
})

describe('KV-cache eligibility per turn', () => {
  const eligible = {
    kvCacheDisabledForSession: false,
    cacheEpoch: 1,
    hasNewImages: false,
    hasAudio: false,
  }

  it('allows reuse on plain text follow-up turns', () => {
    expect(canUseKvCacheForTurn(eligible)).toBe(true)
  })

  it('allows reuse when images are merely recalled from a previous turn (already in the KV prefix)', () => {
    expect(canUseKvCacheForTurn({ ...eligible, hasNewImages: false })).toBe(true)
  })

  it('forces full prefill for newly attached images, audio, utility calls and disabled sessions', () => {
    expect(canUseKvCacheForTurn({ ...eligible, hasNewImages: true })).toBe(false)
    expect(canUseKvCacheForTurn({ ...eligible, hasAudio: true })).toBe(false)
    expect(canUseKvCacheForTurn({ ...eligible, cacheEpoch: 0 })).toBe(false)
    expect(canUseKvCacheForTurn({ ...eligible, kvCacheDisabledForSession: true })).toBe(false)
  })
})
