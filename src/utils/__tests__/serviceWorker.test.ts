import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { PRECACHE_PLACEHOLDER } from '../../../scripts/offlineCache'

const serviceWorkerSource = fs
  .readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8')
  .replace(PRECACHE_PLACEHOLDER, '[]')

function createServiceWorker(cachedResponse?: unknown) {
  const listeners: Record<string, (event: unknown) => void> = {}
  const match = vi.fn(async () => cachedResponse)
  const fetch = vi.fn()
  vm.runInNewContext(serviceWorkerSource, {
    URL,
    fetch,
    caches: { match },
    self: {
      location: { origin: 'https://luna.example' },
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        listeners[type] = handler
      },
    },
  })
  return { listeners, match, fetch }
}

describe('service worker offline asset lookup', () => {
  it('serves same-origin assets even when the response varies by Origin', async () => {
    const cachedResponse = { status: 200 }
    const { listeners, match, fetch } = createServiceWorker(cachedResponse)
    let responsePromise: Promise<unknown> | undefined
    listeners.fetch?.({
      request: {
        method: 'GET',
        mode: 'cors',
        cache: 'default',
        url: 'https://luna.example/assets/index.js',
      },
      respondWith: (promise: Promise<unknown>) => {
        responsePromise = promise
      },
    })

    await expect(responsePromise).resolves.toBe(cachedResponse)
    expect(match).toHaveBeenCalledWith(expect.anything(), { ignoreVary: true })
    expect(fetch).not.toHaveBeenCalled()
  })
})
