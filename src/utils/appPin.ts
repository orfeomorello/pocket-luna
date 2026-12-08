export interface AppPinRecord {
  version: 1
  salt: string
  hash: string
  iterations: number
  autoLockMinutes: number
}

interface AppPinAttempts {
  failures: number
  lockedUntil: number
}

export const APP_PIN_CHANGED_EVENT = 'offline-ai-companion:app-pin-changed'

const APP_PIN_STORAGE_KEY = 'offline-ai-companion:app-pin:v1'
const APP_PIN_SESSION_KEY = 'offline-ai-companion:app-pin:unlocked'
const APP_PIN_ATTEMPTS_KEY = 'offline-ai-companion:app-pin:attempts'
const PIN_ITERATIONS = 210_000

function notifyAppPinChanged(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(APP_PIN_CHANGED_EVENT))
}

export function subscribeAppPinChanges(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === APP_PIN_STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener(APP_PIN_CHANGED_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(APP_PIN_CHANGED_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function isAppPinUnlockedForSession(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return false
    return sessionStorage.getItem(APP_PIN_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

export function markAppPinUnlockedForSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.setItem(APP_PIN_SESSION_KEY, '1')
  } catch {
    // Ignore storage errors
  }
}

export function clearAppPinUnlockedSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(APP_PIN_SESSION_KEY)
  } catch {
    // Ignore storage errors
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  }
  return diff === 0
}

async function derivePinHash(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Il blocco PIN richiede HTTPS o localhost.')
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new Uint8Array(salt), iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return toBase64(new Uint8Array(bits))
}

function loadPinAttempts(): AppPinAttempts {
  try {
    if (typeof localStorage === 'undefined') return { failures: 0, lockedUntil: 0 }
    const raw = localStorage.getItem(APP_PIN_ATTEMPTS_KEY)
    if (!raw) return { failures: 0, lockedUntil: 0 }
    const parsed = JSON.parse(raw) as Partial<AppPinAttempts>
    if (typeof parsed.failures !== 'number' || typeof parsed.lockedUntil !== 'number') {
      return { failures: 0, lockedUntil: 0 }
    }
    return { failures: parsed.failures, lockedUntil: parsed.lockedUntil }
  } catch {
    return { failures: 0, lockedUntil: 0 }
  }
}

export function getAppPinLockoutRemainingMs(now = Date.now()): number {
  const { lockedUntil } = loadPinAttempts()
  return Math.max(0, lockedUntil - now)
}

export function recordAppPinFailure(now = Date.now()): { failures: number; lockoutMs: number } {
  const current = loadPinAttempts()
  const failures = current.failures + 1
  let lockoutMs = 0
  if (failures === 3) lockoutMs = 5_000
  else if (failures === 4) lockoutMs = 15_000
  else if (failures === 5) lockoutMs = 30_000
  else if (failures >= 6) lockoutMs = 60_000

  const next: AppPinAttempts = {
    failures,
    lockedUntil: lockoutMs > 0 ? now + lockoutMs : 0,
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(APP_PIN_ATTEMPTS_KEY, JSON.stringify(next))
    }
  } catch {
    // Ignore storage errors
  }
  return { failures, lockoutMs }
}

export function clearAppPinFailures(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(APP_PIN_ATTEMPTS_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function loadAppPin(): AppPinRecord | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(APP_PIN_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AppPinRecord>
    if (
      parsed.version !== 1 ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.hash !== 'string' ||
      typeof parsed.iterations !== 'number' ||
      typeof parsed.autoLockMinutes !== 'number'
    ) {
      return null
    }
    return parsed as AppPinRecord
  } catch {
    return null
  }
}

export async function setAppPin(pin: string, autoLockMinutes: number): Promise<void> {
  if (!/^\d{6,12}$/.test(pin)) throw new Error('PIN non valido.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derivePinHash(pin, salt, PIN_ITERATIONS)
  const record: AppPinRecord = {
    version: 1,
    salt: toBase64(salt),
    hash,
    iterations: PIN_ITERATIONS,
    autoLockMinutes,
  }
  localStorage.setItem(APP_PIN_STORAGE_KEY, JSON.stringify(record))
  clearAppPinFailures()
  notifyAppPinChanged()
}

export async function verifyAppPin(pin: string, record = loadAppPin()): Promise<boolean> {
  if (!record || !/^\d{6,12}$/.test(pin)) return false
  const expected = await derivePinHash(pin, fromBase64(record.salt), record.iterations)
  const ok = constantTimeEqual(expected, record.hash)
  if (ok) clearAppPinFailures()
  return ok
}

export async function updateAppPinAutoLock(record: AppPinRecord, autoLockMinutes: number): Promise<void> {
  localStorage.setItem(APP_PIN_STORAGE_KEY, JSON.stringify({ ...record, autoLockMinutes }))
  notifyAppPinChanged()
}

export async function disableAppPin(pin: string): Promise<boolean> {
  const record = loadAppPin()
  if (!record || !(await verifyAppPin(pin, record))) return false
  localStorage.removeItem(APP_PIN_STORAGE_KEY)
  clearAppPinFailures()
  notifyAppPinChanged()
  return true
}

export function clearAppPinStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(APP_PIN_STORAGE_KEY)
      localStorage.removeItem(APP_PIN_ATTEMPTS_KEY)
    }
  } catch {
    // Ignore storage errors
  }
  clearAppPinUnlockedSession()
  notifyAppPinChanged()
}
