export type TaskPriority = 'high' | 'low'

export interface QueuedTask<T> {
  id: string
  priority: TaskPriority
  run: (signal: AbortSignal) => Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
  controller: AbortController
}

export class TaskAbortedError extends Error {
  constructor(message = 'Task aborted by higher-priority work') {
    super(message)
    this.name = 'TaskAbortedError'
  }
}

/**
 * Serializes access to a single LLM pipeline with priority preemption:
 * - Only one task runs at a time (no concurrent pipeline calls).
 * - 'high' priority tasks (user chat) jump ahead of 'low' priority tasks (summary / fact extraction)
 *   and abort any currently running 'low' priority task immediately (§8.9).
 */
export class PriorityTaskQueue {
  private highQueue: Array<QueuedTask<unknown>> = []
  private lowQueue: Array<QueuedTask<unknown>> = []
  private activeTask: QueuedTask<unknown> | null = null

  enqueue<T>(
    priority: TaskPriority,
    run: (signal: AbortSignal) => Promise<T>,
    id: string = crypto.randomUUID(),
  ): { promise: Promise<T>; abort: () => void; id: string } {
    const controller = new AbortController()
    let resolveFn!: (value: T) => void
    let rejectFn!: (reason?: unknown) => void

    const promise = new Promise<T>((resolve, reject) => {
      resolveFn = resolve
      rejectFn = reject
    })

    const task: QueuedTask<T> = {
      id,
      priority,
      run,
      resolve: resolveFn,
      reject: rejectFn,
      controller,
    }

    if (priority === 'high') {
      // Preempt active low-priority background task so user chat never waits
      if (this.activeTask && this.activeTask.priority === 'low') {
        this.activeTask.controller.abort()
      }
      this.highQueue.push(task as QueuedTask<unknown>)
    } else {
      this.lowQueue.push(task as QueuedTask<unknown>)
    }

    void this.pump()

    return {
      id,
      promise,
      abort: () => {
        controller.abort()
        this.removePending(id)
      },
    }
  }

  getPendingCount(): number {
    return this.highQueue.length + this.lowQueue.length + (this.activeTask ? 1 : 0)
  }

  isBusy(): boolean {
    return this.activeTask !== null
  }

  abortById(id: string): void {
    if (this.activeTask?.id === id) {
      this.activeTask.controller.abort()
      return
    }
    this.removePending(id)
  }

  abortLowPriority(): void {
    if (this.activeTask?.priority === 'low') {
      this.activeTask.controller.abort()
    }
    for (const t of this.lowQueue) {
      t.controller.abort()
      t.reject(new TaskAbortedError('Low priority queue cleared'))
    }
    this.lowQueue = []
  }

  private removePending(id: string): void {
    const filterOut = (queue: Array<QueuedTask<unknown>>) => {
      const idx = queue.findIndex((t) => t.id === id)
      if (idx !== -1) {
        const [removed] = queue.splice(idx, 1)
        removed?.reject(new TaskAbortedError('Task cancelled before execution'))
        return true
      }
      return false
    }
    if (!filterOut(this.highQueue)) {
      filterOut(this.lowQueue)
    }
  }

  private async pump(): Promise<void> {
    if (this.activeTask) return

    const next = this.highQueue.shift() ?? this.lowQueue.shift()
    if (!next) return

    if (next.controller.signal.aborted) {
      next.reject(new TaskAbortedError('Task aborted before start'))
      void this.pump()
      return
    }

    this.activeTask = next
    try {
      const result = await next.run(next.controller.signal)
      next.resolve(result)
    } catch (err) {
      next.reject(err)
    } finally {
      this.activeTask = null
      void this.pump()
    }
  }
}
