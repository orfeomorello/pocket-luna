import { describe, expect, it } from 'vitest'
import {
  AUTO_SCROLL_REATTACH_PX,
  TOUCH_DRAG_THRESHOLD_PX,
  UPWARD_SCROLL_EPSILON_PX,
  computeNextAutoScroll,
  isTouchDrag,
  mergeScrollIntent,
  shouldRunScheduledScroll,
} from '../chatScroll'

describe('chatScroll', () => {
  it('keeps following the bottom on a small upward jitter', () => {
    // A trackpad twitch or a finger tremor must not kill the follow: the user
    // would otherwise have to scroll manually while the reply is written.
    expect(
      computeNextAutoScroll({
        currentAutoScroll: true,
        scrollTop: 500 - UPWARD_SCROLL_EPSILON_PX + 1,
        prevScrollTop: 500,
        distanceFromBottom: 10,
      }),
    ).toBe(true)
  })

  it('detaches the follow when the user scrolls up out of the bottom zone', () => {
    expect(
      computeNextAutoScroll({
        currentAutoScroll: true,
        scrollTop: 300,
        prevScrollTop: 500,
        distanceFromBottom: AUTO_SCROLL_REATTACH_PX + 80,
      }),
    ).toBe(false)
  })

  it('re-attaches the follow when scrolling back within threshold of the bottom', () => {
    expect(
      computeNextAutoScroll({
        currentAutoScroll: false,
        scrollTop: 520,
        prevScrollTop: 480,
        distanceFromBottom: AUTO_SCROLL_REATTACH_PX,
      }),
    ).toBe(true)

    expect(
      computeNextAutoScroll({
        currentAutoScroll: false,
        scrollTop: 540,
        prevScrollTop: 520,
        distanceFromBottom: 0,
      }),
    ).toBe(true)
  })

  it('stays detached while scrolling down if still far from the bottom', () => {
    expect(
      computeNextAutoScroll({
        currentAutoScroll: false,
        scrollTop: 300,
        prevScrollTop: 200,
        distanceFromBottom: 150,
      }),
    ).toBe(false)
  })

  it('preserves currentAutoScroll when content grows without user scrolling', () => {
    expect(
      computeNextAutoScroll({
        currentAutoScroll: true,
        scrollTop: 500,
        prevScrollTop: 500,
        distanceFromBottom: 260,
      }),
    ).toBe(true)

    expect(
      computeNextAutoScroll({
        currentAutoScroll: false,
        scrollTop: 200,
        prevScrollTop: 200,
        distanceFromBottom: 400,
      }),
    ).toBe(false)
  })
})

describe('mergeScrollIntent', () => {
  it('never drops a forced scroll requested while a follow is pending', () => {
    expect(mergeScrollIntent('follow', 'force')).toBe('force')
    expect(mergeScrollIntent('none', 'force')).toBe('force')
  })

  it('keeps a pending forced scroll when a follow arrives', () => {
    expect(mergeScrollIntent('force', 'follow')).toBe('force')
  })

  it('starts a follow from an empty intent', () => {
    expect(mergeScrollIntent('none', 'follow')).toBe('follow')
  })
})

describe('shouldRunScheduledScroll', () => {
  it('always runs a forced scroll, even when detached or dragging', () => {
    expect(shouldRunScheduledScroll('force', false, true)).toBe(true)
    expect(shouldRunScheduledScroll('force', true, false)).toBe(true)
  })

  it('runs a follow only when attached and not being dragged', () => {
    expect(shouldRunScheduledScroll('follow', true, false)).toBe(true)
    expect(shouldRunScheduledScroll('follow', false, false)).toBe(false)
    expect(shouldRunScheduledScroll('follow', true, true)).toBe(false)
  })

  it('never runs without an intent', () => {
    expect(shouldRunScheduledScroll('none', true, false)).toBe(false)
  })
})

describe('isTouchDrag', () => {
  it('treats a resting finger as not a drag', () => {
    expect(isTouchDrag(100, 100 + TOUCH_DRAG_THRESHOLD_PX)).toBe(false)
  })

  it('detects a real drag', () => {
    expect(isTouchDrag(100, 100 + TOUCH_DRAG_THRESHOLD_PX + 1)).toBe(true)
  })
})
