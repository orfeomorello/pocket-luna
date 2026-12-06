import type { Role } from './context/types'
import type { LlmGenStats } from '../worker/llm.worker'

export interface OpenAiApiConfig {
  baseUrl: string
  apiKey?: string
  model: string
}

export interface ApiConnectionTestResult {
  ok: boolean
  latencyMs: number
  models: string[]
  modelFound: boolean
  status?: number
  error?: string
  isCorsOrNetwork?: boolean
  isLocalhost?: boolean
}

export interface OpenAiGenerateOptions {
  maxNewTokens?: number
  stream?: boolean
  temperature?: number
  topP?: number
  enableThinking?: boolean
  onToken?: (partial: string) => void
  isBackground?: boolean
}

/**
 * Normalizes an OpenAI-compatible API base URL so both
 * `http://localhost:11434/v1` and `http://localhost:11434/v1/chat/completions` work cleanly.
 */
export function normalizeApiBaseUrl(raw: string): string {
  let trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  trimmed = trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/+$/, '')
  return trimmed
}

export function isLocalEndpointUrl(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl)
    const host = u.hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.endsWith('.local')
    )
  } catch {
    return false
  }
}

/**
 * Strips `<think>...</think>` reasoning blocks emitted inline by reasoning models
 * (e.g. DeepSeek-R1, Qwen3, Gemma 4 thinking on Ollama/LM Studio) so internal
 * chain-of-thought is never displayed inside Luna's dialogue bubble.
 */
export function stripStreamingThinkTags(raw: string): string {
  // Remove completed <think>...</think> blocks
  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '')
  // If an unclosed <think> block is currently streaming, hide its tail until </think> arrives
  const openIdx = cleaned.search(/<think>/i)
  if (openIdx !== -1) {
    cleaned = cleaned.slice(0, openIdx)
  }
  return cleaned.trimStart()
}

function buildAuthHeaders(apiKey?: string, includeJsonContentType = true): Record<string, string> {
  const headers: Record<string, string> = {}
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json'
  }
  const key = apiKey?.trim()
  if (key) {
    headers['Authorization'] = `Bearer ${key}`
  }
  return headers
}

async function extractHttpErrorMessage(res: Response): Promise<string> {
  const fallback = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`
  try {
    const text = await res.text()
    if (!text.trim()) return fallback
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string } | string
        message?: string
      }
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return `${fallback}: ${parsed.error.trim()}`
      }
      if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
        return `${fallback}: ${parsed.error.message}`
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return `${fallback}: ${parsed.message.trim()}`
      }
    } catch {
      // Plain text error body
    }
    return `${fallback}: ${text.trim().slice(0, 220)}`
  } catch {
    return fallback
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  )
}

function extractModelsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const obj = payload as {
    data?: Array<{ id?: unknown }>
    models?: Array<{ id?: unknown; name?: unknown }>
  }
  const ids: string[] = []
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (item && typeof item.id === 'string' && item.id.trim()) {
        ids.push(item.id.trim())
      }
    }
  } else if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      const candidate =
        typeof item?.id === 'string'
          ? item.id
          : typeof item?.name === 'string'
            ? item.name
            : ''
      if (candidate.trim()) {
        ids.push(candidate.trim())
      }
    }
  }
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b))
}

/**
 * Tests connectivity against an OpenAI-compatible endpoint via `GET {baseUrl}/models`.
 * Returns latency, discovered model IDs, and diagnostic flags for CORS / localhost issues.
 */
export async function testOpenAiConnection(
  config: OpenAiApiConfig,
  opts?: { timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<ApiConnectionTestResult> {
  const baseUrl = normalizeApiBaseUrl(config.baseUrl)
  const isLocalhost = isLocalEndpointUrl(baseUrl)
  const startedAt = performance.now()

  if (!baseUrl) {
    return {
      ok: false,
      latencyMs: 0,
      models: [],
      modelFound: false,
      error: 'Base URL is empty',
      isLocalhost: false,
    }
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(baseUrl)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Unsupported protocol')
    }
  } catch {
    return {
      ok: false,
      latencyMs: 0,
      models: [],
      modelFound: false,
      error: 'Invalid Base URL (must start with http:// or https://)',
      isLocalhost,
    }
  }

  const fetchFn = opts?.fetchImpl ?? fetch
  const timeoutMs = opts?.timeoutMs ?? 10_000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetchFn(`${baseUrl}/models`, {
      method: 'GET',
      headers: buildAuthHeaders(config.apiKey, false),
      signal: controller.signal,
    })
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))

    if (!res.ok) {
      const errMsg = await extractHttpErrorMessage(res)
      return {
        ok: false,
        latencyMs,
        models: [],
        modelFound: false,
        status: res.status,
        error: errMsg,
        isLocalhost,
      }
    }

    let models: string[] = []
    try {
      const json: unknown = await res.json()
      models = extractModelsFromPayload(json)
    } catch {
      // Some proxies return non-JSON 200 on /models; still reachable
    }

    const wanted = config.model.trim()
    const modelFound =
      !wanted ||
      models.length === 0 ||
      models.some(
        (m) =>
          m === wanted ||
          m.toLowerCase() === wanted.toLowerCase() ||
          m.split(':')[0]?.toLowerCase() === wanted.toLowerCase(),
      )

    return {
      ok: true,
      latencyMs,
      models,
      modelFound,
      status: res.status,
      isLocalhost,
    }
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt))
    if (isAbortError(err)) {
      return {
        ok: false,
        latencyMs,
        models: [],
        modelFound: false,
        error: `Connection timed out after ${Math.round(timeoutMs / 1000)}s`,
        isCorsOrNetwork: true,
        isLocalhost,
      }
    }
    const rawMsg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      latencyMs,
      models: [],
      modelFound: false,
      error: rawMsg || 'Network error',
      isCorsOrNetwork: true,
      isLocalhost,
    }
  } finally {
    clearTimeout(timer)
  }
}

export class OpenAiCompatibleClient {
  private config: OpenAiApiConfig | null = null
  private activeGenController: AbortController | null = null
  private activeBgController: AbortController | null = null
  private readonly fetchImpl: typeof fetch

  constructor(fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...args) => fetch(...args))
  }

  configure(config: OpenAiApiConfig): void {
    this.config = {
      baseUrl: normalizeApiBaseUrl(config.baseUrl),
      apiKey: config.apiKey?.trim() ?? '',
      model: config.model.trim(),
    }
  }

  getConfig(): OpenAiApiConfig | null {
    return this.config ? { ...this.config } : null
  }

  isConfigured(): boolean {
    return Boolean(this.config && this.config.baseUrl && this.config.model)
  }

  abortActiveGeneration(): void {
    if (this.activeGenController) {
      this.activeGenController.abort()
      this.activeGenController = null
    }
  }

  abortBackgroundTask(): boolean {
    if (!this.activeBgController) return false
    this.activeBgController.abort()
    this.activeBgController = null
    return true
  }

  abortAll(): void {
    this.abortActiveGeneration()
    this.abortBackgroundTask()
  }

  async generate(
    messages: Array<{ id?: string; role: Role; content: string }>,
    opts?: OpenAiGenerateOptions,
  ): Promise<{ text: string; aborted: boolean; requestId: string; stats?: LlmGenStats }> {
    if (!this.config || !this.config.baseUrl || !this.config.model) {
      throw new Error('External API is not configured (missing Base URL or model name).')
    }

    const requestId = crypto.randomUUID()
    const controller = new AbortController()
    const isBg = Boolean(opts?.isBackground)
    if (isBg) {
      this.activeBgController?.abort()
      this.activeBgController = controller
    } else {
      this.activeGenController?.abort()
      this.activeGenController = controller
    }

    const wantStream = opts?.stream ?? true
    const payload: Record<string, unknown> = {
      model: this.config.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream: wantStream,
      max_tokens: opts?.maxNewTokens ?? 512,
    }
    if (typeof opts?.temperature === 'number' && Number.isFinite(opts.temperature)) {
      payload.temperature = opts.temperature
    }
    if (typeof opts?.topP === 'number' && Number.isFinite(opts.topP)) {
      payload.top_p = opts.topP
    }

    const startedAt = performance.now()
    let firstTokenAt: number | null = null
    let rawAccumulated = ''
    let completionTokens = 0
    let chunkCount = 0

    try {
      const res = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: buildAuthHeaders(this.config.apiKey, true),
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      if (!res.ok) {
        throw new Error(await extractHttpErrorMessage(res))
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
      const isEventStream = wantStream && (contentType.includes('text/event-stream') || !contentType.includes('application/json'))

      if (isEventStream && res.body) {
        const reader = res.body.getReader()
        const decoder = new TextDecoder('utf-8')
        let buffer = ''

        const processLine = (line: string): boolean => {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith(':')) return false
          if (!trimmed.startsWith('data:')) return false
          const dataStr = trimmed.slice(5).trim()
          if (!dataStr) return false
          if (dataStr === '[DONE]') return true

          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{
                delta?: { content?: string | null }
                message?: { content?: string | null }
              }>
              usage?: { completion_tokens?: number }
            }
            if (typeof parsed.usage?.completion_tokens === 'number') {
              completionTokens = parsed.usage.completion_tokens
            }
            const delta =
              parsed.choices?.[0]?.delta?.content ??
              parsed.choices?.[0]?.message?.content ??
              ''
            if (delta) {
              if (firstTokenAt === null) {
                firstTokenAt = performance.now()
              }
              chunkCount += 1
              rawAccumulated += delta
              const visible = stripStreamingThinkTags(rawAccumulated)
              if (visible) {
                opts?.onToken?.(visible)
              }
            }
          } catch {
            // Ignore malformed SSE comment/keepalive frames
          }
          return false
        }

        try {
          let doneFlag = false
          while (!doneFlag) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let nlIdx = buffer.indexOf('\n')
            while (nlIdx !== -1) {
              const line = buffer.slice(0, nlIdx)
              buffer = buffer.slice(nlIdx + 1)
              if (processLine(line)) {
                doneFlag = true
                break
              }
              nlIdx = buffer.indexOf('\n')
            }
          }
          const trailing = buffer + decoder.decode()
          if (trailing.trim()) {
            for (const line of trailing.split('\n')) {
              if (processLine(line)) break
            }
          }
        } finally {
          reader.releaseLock()
        }
      } else {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>
          usage?: { completion_tokens?: number }
        }
        firstTokenAt = performance.now()
        rawAccumulated = json.choices?.[0]?.message?.content ?? ''
        if (typeof json.usage?.completion_tokens === 'number') {
          completionTokens = json.usage.completion_tokens
        }
        const visible = stripStreamingThinkTags(rawAccumulated)
        if (visible) {
          opts?.onToken?.(visible)
        }
      }

      const finalText = stripStreamingThinkTags(rawAccumulated).trim()
      const totalMs = Math.max(1, Math.round(performance.now() - startedAt))
      const ttftMs = Math.max(1, Math.round((firstTokenAt ?? performance.now()) - startedAt))
      const estimatedTokens =
        completionTokens > 0
          ? completionTokens
          : Math.max(chunkCount, Math.round(finalText.length / 3.8))
      const genElapsedSec = Math.max(0.05, (totalMs - (firstTokenAt ? ttftMs : 0)) / 1000)
      const tokensPerSec =
        estimatedTokens > 0
          ? Math.round((estimatedTokens / (chunkCount > 1 ? genElapsedSec : totalMs / 1000)) * 10) / 10
          : 0

      return {
        text: finalText,
        aborted: false,
        requestId,
        stats: {
          generatedTokens: estimatedTokens,
          ttftMs,
          tokensPerSec,
          kvCacheHit: false,
          device: 'api',
        },
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) {
        return {
          text: stripStreamingThinkTags(rawAccumulated).trim(),
          aborted: true,
          requestId,
        }
      }
      throw err
    } finally {
      if (isBg && this.activeBgController === controller) {
        this.activeBgController = null
      }
      if (!isBg && this.activeGenController === controller) {
        this.activeGenController = null
      }
    }
  }

  async summarize(prompt: string, maxNewTokens = 260): Promise<string> {
    const res = await this.generate([{ role: 'user', content: prompt }], {
      maxNewTokens,
      stream: false,
      temperature: 0.3,
      topP: 0.9,
      isBackground: true,
    })
    return res.aborted ? '' : res.text
  }

  async extractFacts(prompt: string, maxNewTokens = 180): Promise<string> {
    const res = await this.generate([{ role: 'user', content: prompt }], {
      maxNewTokens,
      stream: false,
      temperature: 0.1,
      topP: 0.9,
      isBackground: true,
    })
    return res.aborted ? '' : res.text
  }
}
