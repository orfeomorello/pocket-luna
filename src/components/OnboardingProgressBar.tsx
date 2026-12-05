import { memo } from 'preact/compat'
import type { OnboardingState } from '../onboarding/onboardingMachine'
import { t, type Language } from '../utils/i18n'
import { formatBytes } from '../utils/storage'

interface OnboardingProgressBarProps {
  state: OnboardingState
  language: Language
  estimatedSizeLabel?: string
  isSleeping?: boolean
  onWake?: () => void
  onConfirmMetered: () => void
  onRetry: () => void
  onOpenComponents: () => void
  onContinueDegraded: () => void
}

export const OnboardingProgressBar = memo(function OnboardingProgressBar({
  state,
  language,
  estimatedSizeLabel = '~1.41 GB',
  isSleeping = false,
  onWake,
  onConfirmMetered,
  onRetry,
  onOpenComponents,
  onContinueDegraded,
}: OnboardingProgressBarProps) {
  const showProgress =
    state.phaseLabel === 'downloading' ||
    state.phaseLabel === 'loading_cache' ||
    state.phaseLabel === 'loading_onnx' ||
    state.meteredPromptPending ||
    (state.error !== null && state.error !== 'degraded')

  if (!showProgress && isSleeping) {
    return (
      <div class="onboarding-bar" role="status">
        <div class="onboarding-bar-top">
          <span>{t(language, 'sleep.banner')}</span>
          {onWake && (
            <button type="button" class="pill-btn accent" onClick={onWake}>
              {t(language, 'sleep.wakeBtn')}
            </button>
          )}
        </div>
      </div>
    )
  }

  if (!showProgress) return null

  const isLoadingPhase =
    state.phaseLabel === 'downloading' ||
    state.phaseLabel === 'loading_cache' ||
    state.phaseLabel === 'loading_onnx'

  const narrative =
    isLoadingPhase && state.stageLabel
      ? state.stageLabel
      : state.phaseLabel === 'loading_onnx'
        ? t(language, 'onboarding.loadingOnnx')
        : state.phaseLabel === 'loading_cache'
          ? t(language, 'onboarding.loadingCache')
          : state.error === 'space'
            ? t(language, 'onboarding.error.space')
            : state.error === 'network'
              ? t(language, 'onboarding.error.network')
              : state.error === 'interrupted'
                ? t(language, 'onboarding.error.interrupted')
                : state.meteredPromptPending
                  ? t(language, 'onboarding.meteredWarning', { size: estimatedSizeLabel })
                  : t(language, 'onboarding.act2')

  const isCachePhase =
    state.phaseLabel === 'loading_cache' || state.phaseLabel === 'loading_onnx'
  const isNetworkPhase = state.phaseLabel === 'downloading'

  return (
    <div class="onboarding-bar" role="status">
      <div class="onboarding-bar-top">
        <span class="onboarding-bar-title">
          {isCachePhase && (
            <span
              class="source-pill cache"
              title={t(language, 'onboarding.loadingCache')}
              aria-label={t(language, 'onboarding.badge.cache')}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="2" y1="2" x2="22" y2="22" />
                <path d="M8.5 16.5a5 5 0 0 1 7 0" />
                <path d="M2 8.82a15 15 0 0 1 4.17-2.65" />
                <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76" />
                <path d="M16.85 11.25a10 10 0 0 1 2.22 1.68" />
                <path d="M5 13a10 10 0 0 1 5.24-2.76" />
                <line x1="12" y1="20" x2="12.01" y2="20" />
              </svg>
              <span>{t(language, 'onboarding.badge.cache')}</span>
            </span>
          )}
          {isNetworkPhase && (
            <span class="source-pill network" aria-label={t(language, 'onboarding.badge.network')}>
              🌐 {t(language, 'onboarding.badge.network')}
            </span>
          )}
          <span>{narrative}</span>
        </span>
        {(state.phaseLabel === 'downloading' || state.phaseLabel === 'loading_cache') && (
          <span class="onboarding-bar-tech">
            {state.downloadPercent}%{' '}
            {state.totalBytes > 0
              ? `(${formatBytes(state.loadedBytes)} / ${formatBytes(state.totalBytes)})`
              : ''}
          </span>
        )}
      </div>

      {(state.phaseLabel === 'downloading' || state.phaseLabel === 'loading_cache' || state.phaseLabel === 'loading_onnx') && (
        <div class="progress-track">
          <div
            class="progress-fill"
            style={{ width: `${state.phaseLabel === 'loading_onnx' ? 100 : state.downloadPercent}%` }}
          />
        </div>
      )}

      {state.meteredPromptPending && (
        <div class="onboarding-actions">
          <button type="button" class="pill-btn accent" onClick={onConfirmMetered}>
            {t(language, 'onboarding.downloadAnyway')}
          </button>
          <button type="button" class="pill-btn" onClick={onContinueDegraded}>
            {t(language, 'onboarding.skipDownload')}
          </button>
        </div>
      )}

      {state.error && state.error !== 'degraded' && (
        <>
          {state.errorDetail && (
            <div class="onboarding-bar-tech" style={{ wordBreak: 'break-word' }}>
              {state.errorDetail}
            </div>
          )}
          <div class="onboarding-actions">
            <button type="button" class="pill-btn accent" onClick={onRetry}>
              {t(language, 'onboarding.error.retry')}
            </button>
            <button type="button" class="pill-btn" onClick={onOpenComponents}>
              {t(language, 'onboarding.error.openComponents')}
            </button>
            <button type="button" class="pill-btn" onClick={onContinueDegraded}>
              {t(language, 'onboarding.error.continueDegraded')}
            </button>
          </div>
        </>
      )}
    </div>
  )
})
