const OPFS_DIR_NAME = 'models-cache'
const LEGACY_CACHE_NAME = 'transformers-cache'

/**
 * Model weights are the files transformers.js reads whole into a `Uint8Array`
 * and then hands to the cache a second time (`new Response(buffer)`), which
 * briefly holds two full copies in the page. On mobile that peak kills the tab
 * (iOS WebContent ~2 GB, Android renderers are tight too) right as the download
 * ends, nothing is written to the cache, and the next launch downloads again.
 *
 * For these files we download straight into OPFS in chunks when transformers.js
 * looks them up. The library then gets a cache hit and only ever holds one copy.
 */
const PREFETCH_KEY_PATTERN = /^https?:\/\/.*\.onnx(?:_data(?:_\d+)?)?$/i

export interface ModelCacheMeta {
  key: string
  size: number
  contentType: string
  savedAt: number
}

export interface CustomWebCache {
  match(request: RequestInfo | URL): Promise<Response | undefined>
  put(request: RequestInfo | URL, response: Response): Promise<void>
}

export interface ModelCacheHooks {
  onCacheHit?: (key: string) => void
  onCacheMiss?: (key: string) => void
  /** Reports exact cached size of an ONNX weight file as soon as OPFS metadata is read. */
  onCachedWeightSize?: (key: string, size: number) => void
  /** Optional gate awaited right before returning a weight Response (serializes JS RAM usage). */
  beforeReturnWeightResponse?: (key: string) => Promise<void>
  /** Reports bytes streamed to OPFS while prefetching a cache miss. */
  onPrefetchProgress?: (key: string, loaded: number, total: number) => void
  /** Reports a prefetch failure after retries are exhausted. */
  onPrefetchError?: (key: string, message: string) => void
}

function keyToString(request: RequestInfo | URL): string {
  if (typeof request === 'string') return request
  if (request instanceof URL) return request.toString()
  return request.url
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function toSafeBaseName(key: string): string {
  const cleanPart = key.split('?')[0] ?? key
  const tail = cleanPart.split('/').pop() ?? 'file'
  const safeTail = tail.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-48)
  return `${fnv1aHex(key)}_${safeTail}`
}

async function getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return null
    }
    const root = await navigator.storage.getDirectory()
    return await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true })
  } catch {
    return null
  }
}

async function getLegacyCache(): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null
    return await caches.open(LEGACY_CACHE_NAME)
  } catch {
    return null
  }
}

async function writeMeta(dir: FileSystemDirectoryHandle, base: string, meta: ModelCacheMeta): Promise<void> {
  const metaHandle = await dir.getFileHandle(`${base}.meta.json`, { create: true })
  const metaWriter = await metaHandle.createWritable()
  await metaWriter.write(JSON.stringify(meta))
  await metaWriter.close()
}

async function removeOpfsFile(dir: FileSystemDirectoryHandle | null, name: string): Promise<void> {
  if (!dir) return
  try {
    await dir.removeEntry(name)
  } catch {
    // Ignore: the file may already be gone.
  }
}

interface FileSystemSyncAccessHandleLike {
  read(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number
  write(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number
  truncate(newSize: number): void
  flush(): void
  close(): void
}

type SyncAccessCapableHandle = {
  createSyncAccessHandle?: () => Promise<FileSystemSyncAccessHandleLike>
}

/** 4 MB direct OPFS reads inside the LLM worker (~64× fewer IPC round-trips than 64 KB File.stream()). */
export const OPFS_FAST_READ_CHUNK_BYTES = 4 * 1024 * 1024
const OPFS_FAST_READ_MIN_BYTES = 2 * 1024 * 1024

/**
 * Creates a ReadableStream that lazily opens OPFS `createSyncAccessHandle()` ONLY on the first
 * `pull()` (so header-only metadata probes never acquire an exclusive file lock!), reads 4 MB
 * chunks directly from disk, and always closes the handle on EOF, cancel, or error.
 * Falls back cleanly to `fileHandle.getFile()` if `createSyncAccessHandle()` is unavailable or busy.
 */
export function createFastOpfsReadStream(
  fileHandle: FileSystemFileHandle,
  totalSize: number,
  chunkBytes = OPFS_FAST_READ_CHUNK_BYTES,
): ReadableStream<Uint8Array> {
  let syncHandle: FileSystemSyncAccessHandleLike | null = null
  let fallbackReader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let offset = 0
  let initialized = false

  const closeSyncHandle = () => {
    if (syncHandle) {
      try {
        syncHandle.close()
      } catch {
        // Ignore close errors
      }
      syncHandle = null
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= totalSize) {
        closeSyncHandle()
        controller.close()
        return
      }

      if (!initialized) {
        initialized = true
        const syncCapable = fileHandle as unknown as SyncAccessCapableHandle
        if (typeof syncCapable.createSyncAccessHandle === 'function') {
          try {
            syncHandle = await syncCapable.createSyncAccessHandle()
          } catch {
            syncHandle = null
          }
        }
        if (!syncHandle) {
          const file = await fileHandle.getFile()
          fallbackReader = file.stream().getReader()
        }
      }

      if (syncHandle) {
        try {
          const remaining = totalSize - offset
          const readLen = Math.min(chunkBytes, remaining)
          const buf = new Uint8Array(readLen)
          const bytesRead = syncHandle.read(buf, { at: offset })
          if (bytesRead <= 0) {
            closeSyncHandle()
            controller.close()
            return
          }
          offset += bytesRead
          controller.enqueue(bytesRead === readLen ? buf : buf.subarray(0, bytesRead))
          if (offset >= totalSize) {
            closeSyncHandle()
            controller.close()
          }
        } catch (err) {
          closeSyncHandle()
          controller.error(err)
        }
        return
      }

      if (fallbackReader) {
        try {
          const { done, value } = await fallbackReader.read()
          if (done) {
            fallbackReader = null
            controller.close()
            return
          }
          if (value) {
            offset += value.byteLength
            controller.enqueue(value)
          }
        } catch (err) {
          fallbackReader = null
          controller.error(err)
        }
      }
    },
    cancel() {
      closeSyncHandle()
      if (fallbackReader) {
        void fallbackReader.cancel().catch(() => undefined)
        fallbackReader = null
      }
    },
  })
}

/** OPFS first, then the legacy Cache API. */
async function readCachedFile(
  key: string,
  base: string,
  hooks?: ModelCacheHooks,
): Promise<Response | undefined> {
  const isWeight = PREFETCH_KEY_PATTERN.test(key)
  const dir = await getOpfsDir()
  if (dir) {
    try {
      const metaHandle = await dir.getFileHandle(`${base}.meta.json`)
      const metaFile = await metaHandle.getFile()
      const meta = JSON.parse(await metaFile.text()) as ModelCacheMeta
      if (meta && meta.key === key && meta.size > 0) {
        const dataHandle = await dir.getFileHandle(`${base}.bin`)
        const dataFile = await dataHandle.getFile()
        if (dataFile.size === meta.size) {
          if (isWeight) {
            hooks?.onCachedWeightSize?.(key, dataFile.size)
            await hooks?.beforeReturnWeightResponse?.(key)
          }
          const syncCapable = dataHandle as unknown as SyncAccessCapableHandle
          const useFastSyncRead =
            isWeight &&
            dataFile.size >= OPFS_FAST_READ_MIN_BYTES &&
            typeof syncCapable.createSyncAccessHandle === 'function'
          const body: BodyInit = useFastSyncRead
            ? createFastOpfsReadStream(dataHandle, dataFile.size)
            : dataFile
          return new Response(body, {
            status: 200,
            headers: {
              'content-length': String(dataFile.size),
              'content-type': meta.contentType || 'application/octet-stream',
            },
          })
        }
        // Incomplete pair (interrupted write): drop it so it stops using space.
        await removeOpfsFile(dir, `${base}.meta.json`)
        await removeOpfsFile(dir, `${base}.bin`)
      }
    } catch {
      // Not in OPFS or incomplete write; fall through
    }
  }

  const legacy = await getLegacyCache()
  if (legacy) {
    try {
      const cached = await legacy.match(key)
      if (cached) {
        if (isWeight) {
          const cl = Number(cached.headers.get('content-length') ?? 0)
          if (cl > 0) hooks?.onCachedWeightSize?.(key, cl)
          await hooks?.beforeReturnWeightResponse?.(key)
        }
        return cached
      }
    } catch {
      // Ignore
    }
  }

  return undefined
}

/** Streams a remote model file into OPFS chunk by chunk with automatic retries, never buffering it whole. */
async function prefetchIntoOpfs(
  key: string,
  base: string,
  hooks?: ModelCacheHooks,
): Promise<boolean> {
  const dir = await getOpfsDir()
  if (!dir) return false

  const maxAttempts = 3
  const backoffMs = [1000, 3000]
  let lastError = 'Unknown network error'

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let writable: FileSystemWritableFileStream | null = null
    let syncHandle: FileSystemSyncAccessHandleLike | null = null
    try {
      const response = await fetch(key)
      if (!response.ok || !response.body) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
      }

      const contentLength = Number(response.headers.get('content-length') ?? 0)
      const dataHandle = await dir.getFileHandle(`${base}.bin`, { create: true })
      const syncCapable = dataHandle as unknown as SyncAccessCapableHandle

      // Prefer OPFS SyncAccessHandle inside dedicated Web Workers: writes directly to disk
      // without Chromium's `.crswap` temp file copy on close (~2x faster weight persistence).
      if (typeof syncCapable.createSyncAccessHandle === 'function') {
        try {
          syncHandle = await syncCapable.createSyncAccessHandle()
          syncHandle.truncate(0)
        } catch {
          syncHandle = null
        }
      }
      if (!syncHandle) {
        writable = await dataHandle.createWritable()
      }

      const reader = response.body.getReader()
      let loaded = 0
      let lastReport = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        if (syncHandle) {
          syncHandle.write(value, { at: loaded })
        } else if (writable) {
          await writable.write(value)
        }
        loaded += value.byteLength
        const now = Date.now()
        if (now - lastReport >= 150) {
          lastReport = now
          hooks?.onPrefetchProgress?.(key, loaded, contentLength || loaded)
        }
      }

      if (syncHandle) {
        syncHandle.flush()
        syncHandle.close()
        syncHandle = null
      } else if (writable) {
        await writable.close()
        writable = null
      }

      const saved = await dataHandle.getFile()
      if (saved.size === 0) {
        await removeOpfsFile(dir, `${base}.bin`)
        throw new Error('Downloaded 0 bytes')
      }

      await writeMeta(dir, base, {
        key,
        size: saved.size,
        contentType: response.headers.get('content-type') || 'application/octet-stream',
        savedAt: Date.now(),
      })
      hooks?.onPrefetchProgress?.(key, saved.size, saved.size)
      return true
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      if (syncHandle) {
        try {
          syncHandle.close()
        } catch {
          // Ignore close errors
        }
        syncHandle = null
      }
      if (writable) {
        try {
          await writable.abort()
        } catch {
          // Ignore abort errors
        }
      }
      await removeOpfsFile(dir, `${base}.bin`)
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, backoffMs[attempt - 1] ?? 3000))
      }
    }
  }

  hooks?.onPrefetchError?.(key, lastError)
  return false
}

export function createOpfsModelCache(hooks?: ModelCacheHooks): CustomWebCache {
  const inflightPrefetches = new Map<string, Promise<boolean>>()
  let prefetchQueue: Promise<void> = Promise.resolve()

  const prefetchOnce = (key: string, base: string): Promise<boolean> => {
    const running = inflightPrefetches.get(key)
    if (running) return running
    const task = new Promise<boolean>((resolve) => {
      prefetchQueue = prefetchQueue
        .then(async () => {
          const ok = await prefetchIntoOpfs(key, base, hooks)
          resolve(ok)
        })
        .catch(() => {
          resolve(false)
        })
    })
    inflightPrefetches.set(key, task)
    return task.finally(() => {
      inflightPrefetches.delete(key)
    })
  }

  return {
    async match(request: RequestInfo | URL): Promise<Response | undefined> {
      const key = keyToString(request)
      const base = toSafeBaseName(key)

      const cached = await readCachedFile(key, base, hooks)
      if (cached) {
        hooks?.onCacheHit?.(key)
        return cached
      }

      hooks?.onCacheMiss?.(key)

      if (PREFETCH_KEY_PATTERN.test(key)) {
        await prefetchOnce(key, base)
        const prefetched = await readCachedFile(key, base, hooks)
        if (prefetched) {
          hooks?.onCacheHit?.(key)
          return prefetched
        }
      }

      return undefined
    },

    async put(request: RequestInfo | URL, response: Response): Promise<void> {
      const key = keyToString(request)
      const base = toSafeBaseName(key)
      const contentType = response.headers.get('content-type') || 'application/octet-stream'

      const dir = await getOpfsDir()
      if (dir) {
        try {
          const clone = response.clone()
          const dataHandle = await dir.getFileHandle(`${base}.bin`, { create: true })
          const writable = await dataHandle.createWritable()
          if (clone.body) {
            await clone.body.pipeTo(writable)
          } else {
            const buf = await clone.arrayBuffer()
            await writable.write(buf)
            await writable.close()
          }

          const savedFile = await dataHandle.getFile()
          if (savedFile.size > 0) {
            await writeMeta(dir, base, {
              key,
              size: savedFile.size,
              contentType,
              savedAt: Date.now(),
            })
            return
          }
        } catch {
          // Drop the partial file so it cannot eat the storage quota.
          await removeOpfsFile(dir, `${base}.bin`)
        }
      }

      const legacy = await getLegacyCache()
      if (legacy) {
        try {
          await legacy.put(key, response)
        } catch {
          // Ignore quota errors
        }
      }
    },
  }
}

export async function listCachedModelFiles(): Promise<Array<{ key: string; size: number; source: 'opfs' | 'cache-api' }>> {
  const results: Array<{ key: string; size: number; source: 'opfs' | 'cache-api' }> = []
  const seen = new Set<string>()

  const dir = await getOpfsDir()
  if (dir) {
    try {
      const entries = (dir as unknown as { values: () => AsyncIterable<FileSystemHandle> }).values()
      for await (const handle of entries) {
        if (handle.kind === 'file' && handle.name.endsWith('.meta.json')) {
          try {
            const file = await (handle as FileSystemFileHandle).getFile()
            const meta = JSON.parse(await file.text()) as ModelCacheMeta
            if (meta?.key) {
              seen.add(meta.key)
              results.push({ key: meta.key, size: meta.size, source: 'opfs' })
            }
          } catch {
            // Ignore corrupt meta
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  const legacy = await getLegacyCache()
  if (legacy) {
    try {
      const keys = await legacy.keys()
      for (const req of keys) {
        if (!seen.has(req.url)) {
          results.push({ key: req.url, size: 0, source: 'cache-api' })
        }
      }
    } catch {
      // Ignore
    }
  }

  return results
}

export async function removeCachedModelFiles(predicate: (key: string) => boolean): Promise<void> {
  const dir = await getOpfsDir()
  if (dir) {
    try {
      const toDelete: string[] = []
      const liveMetaBases = new Set<string>()
      const binFiles: string[] = []
      const entries = (dir as unknown as { values: () => AsyncIterable<FileSystemHandle> }).values()
      for await (const handle of entries) {
        if (handle.kind !== 'file') continue
        if (handle.name.endsWith('.meta.json')) {
          const base = handle.name.replace(/\.meta\.json$/, '')
          try {
            const file = await (handle as FileSystemFileHandle).getFile()
            const meta = JSON.parse(await file.text()) as ModelCacheMeta
            if (meta?.key && predicate(meta.key)) {
              toDelete.push(handle.name)
              toDelete.push(`${base}.bin`)
            } else if (meta?.key) {
              liveMetaBases.add(base)
            }
          } catch {
            toDelete.push(handle.name)
            toDelete.push(`${base}.bin`)
          }
        } else if (handle.name.endsWith('.bin')) {
          binFiles.push(handle.name)
        }
      }
      // Clean up orphaned .bin files left behind by interrupted writes/crashes
      for (const binName of binFiles) {
        const base = binName.replace(/\.bin$/, '')
        if (!liveMetaBases.has(base)) {
          toDelete.push(binName)
        }
      }
      for (const name of new Set(toDelete)) {
        await dir.removeEntry(name).catch(() => undefined)
      }
    } catch {
      // Ignore
    }
  }

  const legacy = await getLegacyCache()
  if (legacy) {
    try {
      const keys = await legacy.keys()
      await Promise.all(
        keys.filter((req) => predicate(req.url)).map((req) => legacy.delete(req)),
      )
    } catch {
      // Ignore
    }
  }
}

const inflightOpfsFetches = new Map<string, Promise<{ file: Blob; fromCache: boolean }>>()

async function readOpfsFileOnly(key: string, base: string): Promise<File | null> {
  const dir = await getOpfsDir()
  if (!dir) return null
  try {
    const metaHandle = await dir.getFileHandle(`${base}.meta.json`)
    const metaFile = await metaHandle.getFile()
    const meta = JSON.parse(await metaFile.text()) as ModelCacheMeta
    if (meta && meta.key === key && meta.size > 0) {
      const dataHandle = await dir.getFileHandle(`${base}.bin`)
      const dataFile = await dataHandle.getFile()
      if (dataFile.size === meta.size) {
        return dataFile
      }
      await removeOpfsFile(dir, `${base}.meta.json`)
      await removeOpfsFile(dir, `${base}.bin`)
    }
  } catch {
    // Not in OPFS or incomplete write
  }
  return null
}

/**
 * Fetches a model file into OPFS (zero-copy File/Blob) or returns the cached OPFS File directly.
 * Falls back to `fetch(url).blob()` only when OPFS is unavailable.
 */
export async function fetchCachedOpfsFile(
  url: string,
  hooks?: {
    onProgress?: (loaded: number, total: number, source: 'cache' | 'network') => void
  },
): Promise<{ file: Blob; fromCache: boolean }> {
  const base = toSafeBaseName(url)

  const cached = await readOpfsFileOnly(url, base)
  if (cached) {
    hooks?.onProgress?.(cached.size, cached.size, 'cache')
    return { file: cached, fromCache: true }
  }

  const existing = inflightOpfsFetches.get(url)
  if (existing) return existing

  const task = (async (): Promise<{ file: Blob; fromCache: boolean }> => {
    const ok = await prefetchIntoOpfs(url, base, {
      onPrefetchProgress: (_key, loaded, total) => {
        hooks?.onProgress?.(loaded, total, 'network')
      },
    })
    if (ok) {
      const saved = await readOpfsFileOnly(url, base)
      if (saved) {
        return { file: saved, fromCache: false }
      }
    }

    // Fallback when OPFS is unavailable
    const res = await fetch(url)
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`)
    }
    const blob = await res.blob()
    hooks?.onProgress?.(blob.size, blob.size, 'network')
    return { file: blob, fromCache: false }
  })()

  inflightOpfsFetches.set(url, task)
  return task.finally(() => {
    inflightOpfsFetches.delete(url)
  })
}
