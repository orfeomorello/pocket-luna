export interface AppPinRecord {
  version: 1
  salt: string
  hash: string
  iterations: number
  autoLockMinutes: number
}

const APP_PIN_STORAGE_KEY = 'offline-ai-companion:app-pin:v1'
const APP_PIN_SESSION_KEY = 'offline-ai-companion:app-pin:unlocked'
const PIN_ITERATIONS = 210_000

export function isAppPinUnlockedForSession(): boolean {
  try {
    return sessionStorage.getItem(APP_PIN_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

export function markAppPinUnlockedForSession(): void {
  sessionStorage.setItem(APP_PIN_SESSION_KEY, '1')
}

export function clearAppPinUnlockedSession(): void {
  sessionStorage.removeItem(APP_PIN_SESSION_KEY)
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

export function loadAppPin(): AppPinRecord | null {
  try {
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
}

export async function verifyAppPin(pin: string, record = loadAppPin()): Promise<boolean> {
  if (!record || !/^\d{6,12}$/.test(pin)) return false
  const expected = await derivePinHash(pin, fromBase64(record.salt), record.iterations)
  return expected === record.hash
}

export async function updateAppPinAutoLock(record: AppPinRecord, autoLockMinutes: number): Promise<void> {
  localStorage.setItem(APP_PIN_STORAGE_KEY, JSON.stringify({ ...record, autoLockMinutes }))
}

export async function disableAppPin(pin: string): Promise<boolean> {
  const record = loadAppPin()
  if (!record || !(await verifyAppPin(pin, record))) return false
  localStorage.removeItem(APP_PIN_STORAGE_KEY)
  return true
}
