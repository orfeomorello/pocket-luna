/**
 * Auto-scroll rules for the chat viewport.
 *
 * The chat has to follow the bottom of the conversation while a reply is
 * streaming, but it must never fight the user: once they deliberately scroll
 * up, the follow stops until they come back to the bottom.
 *
 * The rules live here (pure, unit-tested) so `Chat.tsx` only wires DOM events.
 */

/**
 * "Sticky bottom" zone: within this distance from the bottom the chat is
 * considered to be following the conversation, so the follow is (re)attached.
 * It has to be comfortably larger than a mouse wheel notch (~100px), otherwise
 * the user cannot get back to the bottom without pixel-perfect scrolling.
 */
export const AUTO_SCROLL_REATTACH_PX = 120

/**
 * Movements smaller than this are treated as jitter (trackpad twitch, finger
 * tremor, rubber-banding) and never detach the follow.
 */
export const UPWARD_SCROLL_EPSILON_PX = 12

/** Vertical finger movement (px) that turns a touch into a drag. */
export const TOUCH_DRAG_THRESHOLD_PX = 8

export type ScrollIntent = 'none' | 'follow' | 'force'

export interface AutoScrollInput {
  currentAutoScroll: boolean
  scrollTop: number
  prevScrollTop: number
  distanceFromBottom: number
}

/**
 * Decides whether the chat viewport should keep following the bottom after a
 * scroll event.
 *
 * - Close enough to the bottom (within `AUTO_SCROLL_REATTACH_PX`) → always
 *   follow: the user is reading the tail of the conversation.
 * - A real upward gesture (bigger than `UPWARD_SCROLL_EPSILON_PX`) that leaves
 *   the bottom zone → stop following, so streaming tokens do not yank the user
 *   back down while they re-read something.
 * - Anything else (content growth, a scroll back down that is still far from
 *   the bottom) → keep the current state.
 */
export function computeNextAutoScroll(input: AutoScrollInput): boolean {
  if (input.distanceFromBottom <= AUTO_SCROLL_REATTACH_PX) return true
  if (input.scrollTop < input.prevScrollTop - UPWARD_SCROLL_EPSILON_PX) return false
  return input.currentAutoScroll
}

/**
 * Merges a freshly requested scroll intent into the pending one.
 *
 * A forced scroll (the user just sent a message) always wins over a pending
 * follow: dropping it is what makes the chat stay where it was instead of
 * jumping to the bottom when the message is sent.
 */
export function mergeScrollIntent(current: ScrollIntent, requested: ScrollIntent): ScrollIntent {
  if (requested === 'force') return 'force'
  if (requested === 'follow') return current === 'force' ? 'force' : 'follow'
  return current
}

/**
 * Tells whether a scheduled scroll may actually run.
 *
 * A forced scroll runs even when the follow is detached or the user is
 * dragging, because it is the direct answer to "the user just sent a message".
 */
export function shouldRunScheduledScroll(
  intent: ScrollIntent,
  autoScrollAttached: boolean,
  userDragging: boolean,
): boolean {
  if (intent === 'none') return false
  if (intent === 'force') return true
  return autoScrollAttached && !userDragging
}

/** True when the finger moved far enough to be a scroll drag, not a tap. */
export function isTouchDrag(startY: number, currentY: number): boolean {
  return Math.abs(currentY - startY) > TOUCH_DRAG_THRESHOLD_PX
}
