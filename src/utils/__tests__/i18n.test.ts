import { describe, expect, it } from 'vitest'
import { detectBrowserLanguage, t } from '../i18n'

describe('i18n & browser language detection', () => {
  it('detects Italian, Japanese, and English, defaulting all other locales to English', () => {
    expect(detectBrowserLanguage(['it-IT'])).toBe('it')
    expect(detectBrowserLanguage(['it'])).toBe('it')
    expect(detectBrowserLanguage(['IT-ch'])).toBe('it')
    expect(detectBrowserLanguage(['ja-JP'])).toBe('ja')
    expect(detectBrowserLanguage(['ja'])).toBe('ja')
    expect(detectBrowserLanguage(['en-US'])).toBe('en')
    expect(detectBrowserLanguage(['en-GB'])).toBe('en')
    expect(detectBrowserLanguage(['fr-FR'])).toBe('en')
    expect(detectBrowserLanguage(['de-DE'])).toBe('en')
    expect(detectBrowserLanguage(['es-ES', 'it-IT'])).toBe('en')
    expect(detectBrowserLanguage([])).toBe('en')
  })

  it('translates UI strings across IT, EN, and JA with parameter interpolation', () => {
    expect(t('it', 'status.ready')).toBe('Pronta')
    expect(t('en', 'status.ready')).toBe('Ready')
    expect(t('ja', 'status.ready')).toBe('準備完了')
    expect(t('ja', 'header.memoryBadge', { count: 3 })).toBe('あなたのことを3件記憶')
  })
})
