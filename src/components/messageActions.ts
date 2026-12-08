import type { DbMessage } from '../db/database'

type MessageShape = Pick<DbMessage, 'role' | 'isOnboarding'> &
  Partial<Pick<DbMessage, 'imageDataUrl' | 'imageDataUrls'>>

function hasImages(message: MessageShape): boolean {
  return Boolean(message.imageDataUrl || (message.imageDataUrls?.length ?? 0) > 0)
}

/**
 * Regeneration only makes sense on the final reply: with no branching in the chat,
 * regenerating an older assistant turn would silently delete everything after it.
 * Image turns are excluded because only thumbnails are persisted — the full RGBA needed
 * by the vision encoder cannot be recovered after the fact.
 */
export function canRegenerateMessageAt(
  messages: ReadonlyArray<MessageShape>,
  index: number,
  busy: boolean,
): boolean {
  const message = messages[index]
  if (
    busy ||
    !message ||
    message.role !== 'assistant' ||
    message.isOnboarding ||
    index !== messages.length - 1
  ) {
    return false
  }
  for (let i = index - 1; i >= 0; i--) {
    const previous = messages[i]
    if (previous?.role === 'user') return !previous.isOnboarding && !hasImages(previous)
  }
  return false
}

/** Voice turns store their text in `transcript`; text turns use `content`. */
export function getResendText(message: Pick<DbMessage, 'content' | 'transcript'>): string {
  return (message.content || message.transcript || '').trim()
}
