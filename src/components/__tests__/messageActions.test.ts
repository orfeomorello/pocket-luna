import { describe, expect, it } from 'vitest'
import { canRegenerateMessageAt, getResendText } from '../messageActions'

const conversation = [
  { role: 'user' as const, isOnboarding: false },
  { role: 'assistant' as const, isOnboarding: false },
  { role: 'user' as const, isOnboarding: false },
  { role: 'assistant' as const, isOnboarding: false },
]

describe('regenerate action', () => {
  it('allows regenerating only the final assistant reply', () => {
    expect(canRegenerateMessageAt(conversation, 3, false)).toBe(true)
    expect(canRegenerateMessageAt(conversation, 1, false)).toBe(false)
    expect(canRegenerateMessageAt(conversation, 2, false)).toBe(false)
    expect(canRegenerateMessageAt(conversation, 3, true)).toBe(false)
  })

  it('never offers regeneration for onboarding bubbles', () => {
    const withOnboarding = [
      { role: 'user' as const, isOnboarding: true },
      { role: 'assistant' as const, isOnboarding: true },
    ]
    expect(canRegenerateMessageAt(withOnboarding, 1, false)).toBe(false)
  })

  it('does not regenerate image turns (only thumbnails are persisted)', () => {
    const imageTurn = [
      { role: 'user' as const, isOnboarding: false, imageDataUrl: 'data:image/jpeg;base64,x' },
      { role: 'assistant' as const, isOnboarding: false },
    ]
    expect(canRegenerateMessageAt(imageTurn, 1, false)).toBe(false)
  })

  it('falls back to the transcript for voice turns', () => {
    expect(getResendText({ content: '', transcript: 'Ciao Luna' })).toBe('Ciao Luna')
    expect(getResendText({ content: '  Ciao  ', transcript: 'x' })).toBe('Ciao')
    expect(getResendText({ content: '', transcript: undefined })).toBe('')
  })
})
