import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearAppPinFailures,
  clearAppPinStorage,
  disableAppPin,
  getAppPinLockoutRemainingMs,
  loadAppPin,
  recordAppPinFailure,
  setAppPin,
  subscribeAppPinChanges,
  updateAppPinAutoLock,
  verifyAppPin,
} from '../appPin'

function createMemoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  }
}

describe('appPin', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
  })

  it('stores a salted verifier and accepts only the correct PIN', async () => {
    await setAppPin('123456', 5)
    const record = loadAppPin()
    expect(record).not.toBeNull()
    expect(record?.salt).toBeTruthy()
    expect(record?.hash).not.toBe('123456')
    expect(await verifyAppPin('123456', record!)).toBe(true)
    expect(await verifyAppPin('654321', record!)).toBe(false)
  })

  it('updates auto-lock and disables only with the correct PIN', async () => {
    await setAppPin('123456', 5)
    const record = loadAppPin()!
    await updateAppPinAutoLock(record, 0)
    expect(loadAppPin()?.autoLockMinutes).toBe(0)
    expect(await disableAppPin('000000')).toBe(false)
    expect(loadAppPin()).not.toBeNull()
    expect(await disableAppPin('123456')).toBe(true)
    expect(loadAppPin()).toBeNull()
  })

  it('rejects malformed PINs', async () => {
    await expect(setAppPin('12345', 5)).rejects.toThrow()
    expect(loadAppPin()).toBeNull()
  })

  it('enforces progressive lockout after repeated failures and clears on success', async () => {
    await setAppPin('123456', 5)
    expect(getAppPinLockoutRemainingMs(1000)).toBe(0)
    expect(recordAppPinFailure(1000)).toEqual({ failures: 1, lockoutMs: 0 })
    expect(recordAppPinFailure(2000)).toEqual({ failures: 2, lockoutMs: 0 })
    expect(recordAppPinFailure(3000)).toEqual({ failures: 3, lockoutMs: 5_000 })
    expect(getAppPinLockoutRemainingMs(4000)).toBe(4_000)
    expect(getAppPinLockoutRemainingMs(8000)).toBe(0)
    expect(recordAppPinFailure(9000)).toEqual({ failures: 4, lockoutMs: 15_000 })
    expect(await verifyAppPin('123456')).toBe(true)
    expect(getAppPinLockoutRemainingMs(9000)).toBe(0)
    clearAppPinFailures()
  })

  it('notifies subscribers on PIN updates and clearAppPinStorage', async () => {
    const events: string[] = []
    const listeners = new Map<string, Set<(event: Event) => void>>()
    vi.stubGlobal('window', {
      dispatchEvent: (event: Event) => {
        events.push(event.type)
        for (const fn of listeners.get(event.type) ?? []) fn(event)
        return true
      },
      addEventListener: (type: string, fn: (event: Event) => void) => {
        const set = listeners.get(type) ?? new Set()
        set.add(fn)
        listeners.set(type, set)
      },
      removeEventListener: (type: string, fn: (event: Event) => void) => {
        listeners.get(type)?.delete(fn)
      },
    })

    let notified = 0
    const unsub = subscribeAppPinChanges(() => {
      notified += 1
    })

    await setAppPin('123456', 5)
    const record = loadAppPin()!
    await updateAppPinAutoLock(record, 0)
    await disableAppPin('123456')
    clearAppPinStorage()
    unsub()

    expect(notified).toBeGreaterThanOrEqual(4)
    expect(events.length).toBeGreaterThanOrEqual(4)
  })
})
