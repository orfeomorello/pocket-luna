export interface KvMessageFingerprint {
  id?: string
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface KvCacheEntry {
  epoch: number
  enableThinking: boolean
  /** Full token IDs produced by the previous generation (prompt + generated + EOS). */
  sequenceIds: bigint[]
  /** Number of tokens actually stored inside `pastKeyValues` (`get_seq_length()`). */
  pastLength: number
  /** Stop/EOS token ID at the end of `sequenceIds` (not yet prefilled into `pastKeyValues` when `pastLength === sequenceIds.length - 1`). */
  eosTokenId: bigint | null
  /** Input message list that produced the previous turn (ending with the previous `user` turn). */
  promptMessages: KvMessageFingerprint[]
  /** Decoded & trimmed assistant reply from that generation, used to confirm history matches. */
  generatedReplyTrimmed: string
  /** Opaque transformers.js `DynamicCache` instance. */
  pastKeyValues: unknown
}

const DELTA_MARKERS = [
  '__VC_KV_DELTA_SPLIT_9F3A__',
  '__VC_KV_DELTA_BOUNDARY_7C2E__',
  '__VC_KV_DELTA_MARK_4B8D__',
] as const

/**
 * Checks whether `nextMessages` is a pure 1-turn continuation (`+1 assistant, +1 user`)
 * of the cached turn so we can feed ONLY the new user-turn delta into `past_key_values`
 * instead of re-prefilling the entire system prompt + conversation history from token 0.
 *
 * This specifically fixes Gemma 4's chat template, where `add_generation_prompt: true`
 * with `enable_thinking: false` appends `<|channel>thought\n<channel|>` to the active
 * turn while omitting it from historical assistant turns (which previously caused 100%
 * KV-cache misses on exact full-prompt token comparisons).
 */
export function canContinueKvCache(
  cache: KvCacheEntry | null,
  params: {
    epoch: number
    enableThinking: boolean
    messages: KvMessageFingerprint[]
  },
): boolean {
  if (!cache) return false
  if (cache.epoch !== params.epoch || cache.enableThinking !== params.enableThinking) {
    return false
  }
  if (cache.pastLength <= 0 || cache.sequenceIds.length < cache.pastLength) {
    return false
  }
  if (cache.eosTokenId === null) {
    return false
  }

  const prev = cache.promptMessages
  const next = params.messages
  // Exact 1-turn continuation: all previous prompt messages + the assistant reply we just generated + 1 new user turn
  if (next.length !== prev.length + 2) {
    return false
  }

  // System prompt (if present) must match identically
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i]!
    const b = next[i]!
    if (a.role !== b.role) return false
    if (a.role === 'system') {
      if (a.content !== b.content) return false
      continue
    }
    // For historical user/assistant turns, matching IDs confirms the same turn even if
    // the previous user turn had a transient hidden `[Nota app: ...]` cue appended live.
    if (a.id && b.id) {
      if (a.id !== b.id) return false
    } else if (a.content !== b.content) {
      return false
    }
  }

  const appendedAssistant = next[prev.length]
  const newUser = next[prev.length + 1]
  if (appendedAssistant?.role !== 'assistant' || newUser?.role !== 'user') {
    return false
  }

  // Confirm the historical assistant turn matches what the model actually generated
  // (if it was replaced by a fallback caption or a direct-reply intent, re-prefill cleanly).
  const expectedReply = cache.generatedReplyTrimmed
  const actualReply = appendedAssistant.content.trim()
  if (!expectedReply || actualReply !== expectedReply) {
    return false
  }

  return true
}

/**
 * Extracts the exact chat-template suffix that closes the previous assistant turn
 * and opens the next user + assistant generation prompt, using the model's own
 * `apply_chat_template` so no model-specific special tokens are hardcoded.
 */
export function extractIncrementalDeltaText(
  applyChatTemplate: (
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    opts: { tokenize: false; add_generation_prompt: true; enable_thinking: boolean },
  ) => string,
  newUserContent: string,
  enableThinking: boolean,
): string | null {
  const marker = DELTA_MARKERS.find((m) => !newUserContent.includes(m))
  if (!marker) return null

  const probe = applyChatTemplate(
    [
      { role: 'user', content: 'x' },
      { role: 'assistant', content: marker },
      { role: 'user', content: newUserContent },
    ],
    {
      tokenize: false,
      add_generation_prompt: true,
      enable_thinking: enableThinking,
    },
  )

  const idx = probe.indexOf(marker)
  if (idx === -1) return null
  const delta = probe.slice(idx + marker.length)
  return delta.length > 0 ? delta : null
}

/**
 * Builds the full `input_ids` sequence `[cachedPrefix(0..pastLength), ...deltaTokens]`
 * so transformers.js's `decoder_prepare_inputs_for_generation` slices off `0..pastLength`
 * and runs prefill ONLY on the new delta tokens.
 *
 * Self-verifies that `deltaTokens[0]` matches `cache.eosTokenId` so a tokenizer mismatch
 * can never corrupt attention positions; returns `null` to trigger a safe full-prefill fallback.
 */
export function buildIncrementalInputIds(
  cache: KvCacheEntry,
  deltaTokens: readonly bigint[],
): { fullInputIds: bigint[]; deltaLength: number } | null {
  if (deltaTokens.length < 2 || cache.eosTokenId === null) {
    return null
  }
  if (deltaTokens[0] !== cache.eosTokenId) {
    return null
  }

  const cachedPrefix = cache.sequenceIds.slice(0, cache.pastLength)
  // Standard transformers.js behavior: `past_key_values` has `sequenceIds.length - 1` entries
  // (it stops right before the final EOS token), so `deltaTokens[0]` (the EOS token) feeds at `pastLength`.
  // If a runtime ever caches the EOS token too (`pastLength === sequenceIds.length`), skip the duplicate EOS.
  const eosAlreadyCached =
    cache.pastLength === cache.sequenceIds.length &&
    cachedPrefix[cachedPrefix.length - 1] === cache.eosTokenId

  const effectiveDelta = eosAlreadyCached ? deltaTokens.slice(1) : deltaTokens
  if (effectiveDelta.length === 0) return null

  const fullInputIds = new Array<bigint>(cachedPrefix.length + effectiveDelta.length)
  for (let i = 0; i < cachedPrefix.length; i++) {
    fullInputIds[i] = cachedPrefix[i]!
  }
  for (let i = 0; i < effectiveDelta.length; i++) {
    fullInputIds[cachedPrefix.length + i] = effectiveDelta[i]!
  }

  return {
    fullInputIds,
    deltaLength: effectiveDelta.length,
  }
}

/**
 * Normalizes `eos_token_id` (number | number[] | bigint | undefined) into a Set of bigints
 * and checks whether `lastTokenId` cleanly terminated the turn.
 */
export function resolveEosTokenId(
  lastTokenId: bigint | undefined,
  ...eosSources: Array<unknown>
): bigint | null {
  if (lastTokenId === undefined) return null
  const eosSet = new Set<bigint>()
  for (const src of eosSources) {
    if (typeof src === 'number' && Number.isFinite(src)) {
      eosSet.add(BigInt(src))
    } else if (typeof src === 'bigint') {
      eosSet.add(src)
    } else if (Array.isArray(src)) {
      for (const item of src) {
        if (typeof item === 'number' && Number.isFinite(item)) {
          eosSet.add(BigInt(item))
        } else if (typeof item === 'bigint') {
          eosSet.add(item)
        }
      }
    }
  }
  if (eosSet.size === 0) return null
  return eosSet.has(lastTokenId) ? lastTokenId : null
}

export interface KvTurnEligibility {
  kvCacheDisabledForSession: boolean
  cacheEpoch: number
  /** Images attached to THIS turn need a fresh vision-encoder pass. */
  hasNewImages: boolean
  /** Audio attached to THIS turn needs a fresh audio-encoder pass. */
  hasAudio: boolean
}

/**
 * Decides whether a turn may reuse the previous KV-cache.
 *
 * Only *newly* attached images/audio force a full prefill: their encoder outputs must be
 * merged into the prompt. Images recalled from `cachedImages` on follow-up turns are already
 * embedded inside the cached prefix, so they must NOT trigger a second vision pass (and must
 * not invalidate the cache). This is what makes multi-turn visual memory cheap after the
 * first photo instead of re-prefilling the whole history every turn.
 */
export function canUseKvCacheForTurn(opts: KvTurnEligibility): boolean {
  return (
    !opts.kvCacheDisabledForSession &&
    opts.cacheEpoch > 0 &&
    !opts.hasNewImages &&
    !opts.hasAudio
  )
}
