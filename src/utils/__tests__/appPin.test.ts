import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  disableAppPin,
  loadAppPin,
  setAppPin,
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
})
