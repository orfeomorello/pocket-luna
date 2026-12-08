import { useEffect, useRef, useState } from 'preact/hooks'
import { t, type Language } from '../utils/i18n'
import {
  getAppPinLockoutRemainingMs,
  recordAppPinFailure,
  verifyAppPin,
  type AppPinRecord,
} from '../utils/appPin'

interface PinLockScreenProps {
  record: AppPinRecord
  language: Language
  onUnlock: () => void
}

export function PinLockScreen({ record, language, onUnlock }: PinLockScreenProps) {
  const [pin, setPin] = useState('')
  const [checking, setChecking] = useState(false)
  const [wrong, setWrong] = useState(false)
  const [lockoutSec, setLockoutSec] = useState(() =>
    Math.ceil(getAppPinLockoutRemainingMs() / 1000),
  )
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (lockoutSec <= 0) return
    const timer = window.setInterval(() => {
      const remaining = Math.ceil(getAppPinLockoutRemainingMs() / 1000)
      setLockoutSec(remaining)
      if (remaining <= 0) {
        setWrong(false)
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [lockoutSec])

  const submit = async () => {
    if (checking) return
    const remainingMs = getAppPinLockoutRemainingMs()
    if (remainingMs > 0) {
      setLockoutSec(Math.ceil(remainingMs / 1000))
      return
    }
    setChecking(true)
    setWrong(false)
    try {
      if (await verifyAppPin(pin, record)) {
        onUnlock()
        return
      }
      const { lockoutMs } = recordAppPinFailure()
      setLockoutSec(Math.ceil(lockoutMs / 1000))
      setWrong(true)
      setPin('')
      inputRef.current?.focus()
    } catch {
      setWrong(true)
    } finally {
      setChecking(false)
    }
  }

  return (
    <main class="app-pin-screen">
      <form
        class="app-pin-card"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div class="app-pin-mark" aria-hidden="true">L</div>
        <h1>{t(language, 'appPin.title')}</h1>
        <p>{t(language, 'appPin.subtitle')}</p>
        <label class="field-label" for="app-pin">{t(language, 'appPin.label')}</label>
        <input
          ref={inputRef}
          id="app-pin"
          class="field-input app-pin-input"
          type="password"
          inputMode="numeric"
          autocomplete="current-password"
          pattern="[0-9]*"
          maxLength={12}
          value={pin}
          placeholder={t(language, 'appPin.placeholder')}
          onInput={(event) => {
            setPin((event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 12))
            setWrong(false)
          }}
        />
        {lockoutSec > 0 ? (
          <div class="app-pin-error" role="alert">
            {t(language, 'appPin.lockedWait', { seconds: lockoutSec })}
          </div>
        ) : wrong ? (
          <div class="app-pin-error" role="alert">{t(language, 'appPin.wrong')}</div>
        ) : null}
        <button
          type="submit"
          class="pill-btn accent app-pin-submit"
          disabled={checking || pin.length < 6 || lockoutSec > 0}
        >
          {checking ? t(language, 'appPin.unlocking') : t(language, 'appPin.unlock')}
        </button>
        <div class="app-pin-hint">{t(language, 'appPin.forgot')}</div>
      </form>
    </main>
  )
}
