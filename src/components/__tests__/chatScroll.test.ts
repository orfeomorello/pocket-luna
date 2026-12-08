import { describe, expect, it } from 'vitest'
import { AUTO_SCROLL_REATTACH_PX, computeNextAutoScroll } from '../chatScroll'

describe('chatScroll', () => {
  it('immediately detaches auto-scroll on any upward scroll', () => {
    expect(
      computeNextAutoScroll({
        currentAutoScroll: true,
        scrollTop: 498,
        prevScrollTop: 500,
        distanceFromBottom: 2,
      }),
    ).toBe(false)
  })

  it('re-attaches auto-scroll when scrolling back within threshold of the bottom', () => {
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
        distanceFromBottom: 60,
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
