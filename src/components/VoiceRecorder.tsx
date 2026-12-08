import { memo } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t, type Language } from '../utils/i18n'

interface VoiceRecorderProps {
  resetKey?: number
  visible: boolean
  disabled: boolean
  language: Language
  onRecorded: (blob: Blob, durationSec: number) => void
  onRecordingChange?: (recording: boolean) => void
  onError?: (message: string) => void
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export const VoiceRecorder = memo(function VoiceRecorder({
  resetKey = 0,
  visible,
  disabled,
  language,
  onRecorded,
  onRecordingChange,
  onError,
}: VoiceRecorderProps) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const startedAtRef = useRef<number>(0)
  const cancelledRef = useRef<boolean>(false)

  useEffect(() => {
    cancelledRef.current = true
    chunksRef.current = []
    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    }
    setRecording(false)
  }, [resetKey])

  useEffect(() => {
    onRecordingChange?.(recording)
    if (!recording) {
      setElapsed(0)
      return
    }
    const id = window.setInterval(() => {
      setElapsed((Date.now() - startedAtRef.current) / 1000)
    }, 250)
    return () => clearInterval(id)
  }, [onRecordingChange, recording])

  if (!visible) return null

  const startRecording = async () => {
    if (disabled || recording) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError?.(
        language === 'ja'
          ? 'このブラウザではマイク録音に対応していません。'
          : language === 'en'
            ? 'Microphone recording is not supported in this browser.'
            : 'La registrazione microfono non è supportata in questo browser.',
      )
      return
    }
    try {
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        })
      } catch (constraintErr) {
        if (
          constraintErr instanceof DOMException &&
          constraintErr.name === 'OverconstrainedError'
        ) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } else {
          throw constraintErr
        }
      }
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      cancelledRef.current = false
      startedAtRef.current = Date.now()

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data)
      }

      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop())
        if (cancelledRef.current) return
        const durationSec = Math.max(0.5, (Date.now() - startedAtRef.current) / 1000)
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        if (blob.size > 0) {
          onRecorded(blob, durationSec)
        }
      }

      recorderRef.current = recorder
      recorder.start()
      setRecording(true)
    } catch {
      setRecording(false)
      onError?.(
        language === 'ja'
          ? 'マイクの権限が拒否されたか、利用できません。'
          : language === 'en'
            ? 'Microphone permission denied or unavailable.'
            : 'Permesso microfono negato o non disponibile.',
      )
    }
  }

  const stopAndSend = () => {
    if (!recording || !recorderRef.current) return
    cancelledRef.current = false
    recorderRef.current.stop()
    recorderRef.current = null
    setRecording(false)
  }

  const cancelRecording = () => {
    if (!recording || !recorderRef.current) return
    cancelledRef.current = true
    recorderRef.current.stop()
    recorderRef.current = null
    setRecording(false)
  }

  if (recording) {
    return (
      <div class="row-wrap" style={{ gap: '6px', flexShrink: 0 }}>
        <span class="status-pill" style={{ color: 'var(--danger)' }}>
          <span class="status-dot busy" style={{ background: 'var(--danger)' }} />
          {formatTimer(elapsed)}
        </span>
        <button
          type="button"
          class="icon-btn secondary"
          onClick={cancelRecording}
          title={t(language, 'input.micCancel')}
          aria-label={t(language, 'input.micCancel')}
        >
          ✕
        </button>
        <button
          type="button"
          class="icon-btn recording"
          onClick={stopAndSend}
          title={t(language, 'input.micSend')}
          aria-label={t(language, 'input.micSend')}
        >
          ➤
        </button>
      </div>
    )
  }

  return (
    <button
      type="button"
      class="icon-btn secondary"
      disabled={disabled}
      onClick={() => void startRecording()}
      title={t(language, 'input.micHold')}
      aria-label={t(language, 'input.micHold')}
    >
      🎤
    </button>
  )
})
