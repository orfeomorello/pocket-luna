import { describe, expect, it, vi } from 'vitest'
import {
  OpenAiCompatibleClient,
  isLocalEndpointUrl,
  normalizeApiBaseUrl,
  stripStreamingThinkTags,
  testOpenAiConnection,
} from '../openaiClient'

function createSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    },
  })
}

describe('openaiClient helpers', () => {
  it('normalizes OpenAI/Ollama/LM Studio base URLs cleanly', () => {
    expect(normalizeApiBaseUrl(' http://localhost:11434/v1/ ')).toBe('http://localhost:11434/v1')
    expect(normalizeApiBaseUrl('http://localhost:1234/v1/chat/completions')).toBe(
      'http://localhost:1234/v1',
    )
    expect(normalizeApiBaseUrl('https://api.openai.com/v1/models/')).toBe(
      'https://api.openai.com/v1',
    )
    expect(normalizeApiBaseUrl('   ')).toBe('')
  })

  it('detects localhost endpoints for CORS hints', () => {
    expect(isLocalEndpointUrl('http://localhost:11434/v1')).toBe(true)
    expect(isLocalEndpointUrl('http://127.0.0.1:1234/v1')).toBe(true)
    expect(isLocalEndpointUrl('https://api.openai.com/v1')).toBe(false)
  })

  it('strips completed and in-progress <think> blocks during streaming', () => {
    expect(stripStreamingThinkTags('<think>internal reasoning</think>Ciao! [smile]')).toBe(
      'Ciao! [smile]',
    )
    expect(stripStreamingThinkTags('<think>still thinking...')).toBe('')
    expect(stripStreamingThinkTags('Ciao!<think>hidden')).toBe('Ciao!')
  })
})

describe('testOpenAiConnection', () => {
  it('returns ok, latency, discovered models, and modelFound when endpoint responds', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('http://localhost:11434/v1/models')
      expect((init?.headers as Record<string, string>)?.Authorization).toBeUndefined()
      return new Response(
        JSON.stringify({
          data: [{ id: 'gemma3:latest' }, { id: 'llama3.2:latest' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const res = await testOpenAiConnection(
      { baseUrl: 'http://localhost:11434/v1/', model: 'gemma3' },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    expect(res.ok).toBe(true)
    expect(res.models).toEqual(['gemma3:latest', 'llama3.2:latest'])
    expect(res.modelFound).toBe(true)
    expect(res.isLocalhost).toBe(true)
  })

  it('sends Bearer authorization header and reports HTTP error messages', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-bad')
      return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
        status: 401,
        statusText: 'Unauthorized',
      })
    })

    const res = await testOpenAiConnection(
      { baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-bad', model: 'gpt-4o-mini' },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    expect(res.ok).toBe(false)
    expect(res.status).toBe(401)
    expect(res.error).toContain('Invalid API key')
    expect(res.isLocalhost).toBe(false)
  })

  it('flags localhost network/CORS failures so UI can display CORS hints', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })

    const res = await testOpenAiConnection(
      { baseUrl: 'http://127.0.0.1:1234/v1', model: 'local-model' },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    expect(res.ok).toBe(false)
    expect(res.isCorsOrNetwork).toBe(true)
    expect(res.isLocalhost).toBe(true)
  })
})

describe('OpenAiCompatibleClient', () => {
  it('streams SSE deltas across split chunks, omits top_k, and strips <think> tags', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/chat/completions')
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body.model).toBe('gpt-4o-mini')
      expect(body.stream).toBe(true)
      expect(body.top_k).toBeUndefined()
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')

      const stream = createSseStream([
        'data: {"choices":[{"delta":{"content":"<think>plan"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"</think>Ciao "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"mondo! [smile]"}}]}\n\ndata: [DONE]\n\n',
      ])
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    })

    const client = new OpenAiCompatibleClient(fetchMock as unknown as typeof fetch)
    client.configure({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
    })

    const partials: string[] = []
    const res = await client.generate([{ role: 'user', content: 'Ciao' }], {
      temperature: 0.8,
      topP: 0.9,
      maxNewTokens: 256,
      onToken: (p) => partials.push(p),
    })

    expect(res.aborted).toBe(false)
    expect(res.text).toBe('Ciao mondo! [smile]')
    expect(partials).toEqual(['Ciao ', 'Ciao mondo! [smile]'])
    expect(res.stats?.kvCacheHit).toBe(false)
  })

  it('supports non-streaming summarize and extractFacts calls', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body.stream).toBe(false)
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Riassunto breve.' } }],
          usage: { completion_tokens: 4 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    })

    const client = new OpenAiCompatibleClient(fetchMock as unknown as typeof fetch)
    client.configure({ baseUrl: 'http://localhost:11434/v1', model: 'gemma3' })

    expect(await client.summarize('Riassumi questa chat')).toBe('Riassunto breve.')
    expect(await client.extractFacts('Estrai fatti')).toBe('Riassunto breve.')
  })

  it('handles abortActiveGeneration cleanly without throwing', async () => {
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted')
            err.name = 'AbortError'
            reject(err)
          })
        }),
    )

    const client = new OpenAiCompatibleClient(fetchMock as unknown as typeof fetch)
    client.configure({ baseUrl: 'http://localhost:11434/v1', model: 'gemma3' })

    const promise = client.generate([{ role: 'user', content: 'ciao' }])
    client.abortActiveGeneration()
    const res = await promise
    expect(res.aborted).toBe(true)
    expect(res.text).toBe('')
  })
})
