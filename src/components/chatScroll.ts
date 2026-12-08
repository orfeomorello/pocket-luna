export const AUTO_SCROLL_REATTACH_PX = 32
export const UPWARD_SCROLL_EPSILON_PX = 1

export interface AutoScrollInput {
  currentAutoScroll: boolean
  scrollTop: number
  prevScrollTop: number
  distanceFromBottom: number
}

/**
 * Determines whether the chat viewport should keep auto-scrolling to the bottom
 * after a scroll event.
 *
 * Any upward movement immediately detaches auto-scroll so streaming tokens cannot
 * snap the user back down. Auto-scroll only re-attaches once the user scrolls back
 * within `AUTO_SCROLL_REATTACH_PX` of the bottom.
 */
export function computeNextAutoScroll(input: AutoScrollInput): boolean {
  if (input.scrollTop < input.prevScrollTop - UPWARD_SCROLL_EPSILON_PX) {
    return false
  }
  if (input.distanceFromBottom <= AUTO_SCROLL_REATTACH_PX) {
    return true
  }
  if (input.scrollTop > input.prevScrollTop + UPWARD_SCROLL_EPSILON_PX) {
    return false
  }
  return input.currentAutoScroll
}
