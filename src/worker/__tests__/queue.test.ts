import { describe, expect, it } from 'vitest'
import { PriorityTaskQueue } from '../queue'

describe('PriorityTaskQueue', () => {
  it('serializes tasks and preempts low-priority background work when high-priority chat arrives', async () => {
    const queue = new PriorityTaskQueue()
    const order: string[] = []
    let lowAborted = false

    const lowTask = queue.enqueue('low', (signal) => {
      return new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => {
          lowAborted = true
          order.push('low-aborted')
          resolve('aborted')
        })
        setTimeout(() => {
          order.push('low-done')
          resolve('done')
        }, 80)
      })
    })

    const highTask = queue.enqueue('high', async () => {
      order.push('high-done')
      return 'chat-reply'
    })

    const [lowRes, highRes] = await Promise.all([lowTask.promise, highTask.promise])
    expect(lowAborted).toBe(true)
    expect(lowRes).toBe('aborted')
    expect(highRes).toBe('chat-reply')
    expect(order).toEqual(['low-aborted', 'high-done'])
  })
})
