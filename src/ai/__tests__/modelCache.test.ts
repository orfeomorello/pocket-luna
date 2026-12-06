import { describe, expect, it, vi } from 'vitest'
import { createFastOpfsReadStream } from '../modelCache'

describe('createFastOpfsReadStream', () => {
  it('opens SyncAccessHandle lazily only on first pull, streams exact chunks, and closes cleanly at EOF', async () => {
    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const closeSpy = vi.fn()
    const readSpy = vi.fn((buf: Uint8Array, opts?: { at?: number }) => {
      const at = opts?.at ?? 0
      const slice = payload.subarray(at, at + buf.byteLength)
      buf.set(slice)
      return slice.byteLength
    })
    const createSyncSpy = vi.fn(async () => ({
      read: readSpy,
      write: vi.fn(),
      truncate: vi.fn(),
      flush: vi.fn(),
      close: closeSpy,
    }))

    const fakeHandle = {
      createSyncAccessHandle: createSyncSpy,
      getFile: vi.fn(),
    } as unknown as FileSystemFileHandle

    // Creating a Response & inspecting headers must NOT acquire an exclusive SyncAccessHandle lock!
    const stream = createFastOpfsReadStream(fakeHandle, payload.byteLength, 4)
    const response = new Response(stream, {
      headers: { 'content-length': String(payload.byteLength) },
    })
    expect(response.headers.get('content-length')).toBe('10')
    expect(createSyncSpy).not.toHaveBeenCalled()

    // Consuming the body reads in 4-byte chunks (4 + 4 + 2) and closes the handle at EOF
    const out = new Uint8Array(await response.arrayBuffer())
    expect(Array.from(out)).toEqual(Array.from(payload))
    expect(createSyncSpy).toHaveBeenCalledTimes(1)
    expect(readSpy).toHaveBeenCalledTimes(3)
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('closes SyncAccessHandle immediately when the stream is cancelled early', async () => {
    const closeSpy = vi.fn()
    const fakeHandle = {
      createSyncAccessHandle: vi.fn(async () => ({
        read: (buf: Uint8Array) => {
          buf.fill(7)
          return buf.byteLength
        },
        write: vi.fn(),
        truncate: vi.fn(),
        flush: vi.fn(),
        close: closeSpy,
      })),
      getFile: vi.fn(),
    } as unknown as FileSystemFileHandle

    const reader = createFastOpfsReadStream(fakeHandle, 100, 10).getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    expect(first.value?.byteLength).toBe(10)
    await reader.cancel()
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('falls back cleanly to fileHandle.getFile() when SyncAccessHandle is locked or unavailable', async () => {
    const payload = new Uint8Array([42, 43, 44, 45])
    const fakeHandle = {
      createSyncAccessHandle: vi.fn(async () => {
        throw new Error('NoModificationAllowedError')
      }),
      getFile: vi.fn(async () => new Blob([payload])),
    } as unknown as FileSystemFileHandle

    const stream = createFastOpfsReadStream(fakeHandle, payload.byteLength, 2)
    const out = new Uint8Array(await new Response(stream).arrayBuffer())
    expect(Array.from(out)).toEqual(Array.from(payload))
    expect(fakeHandle.getFile).toHaveBeenCalledTimes(1)
  })
})
