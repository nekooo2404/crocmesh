export interface SchedulerOptions {
  /** Maximum number of peer sessions running simultaneously. Defaults to 3. */
  maxConcurrent?: number;
  /** Maximum number of waiting peer sessions allowed in the queue. Defaults to 32. */
  maxQueueSize?: number;
}

export type ScheduledTaskStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface SchedulerSnapshot {
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly maxConcurrent: number;
  readonly maxQueueSize: number;
  readonly activeSlotIds: readonly string[];
  readonly queuedSlotIds: readonly string[];
}

export class SchedulerError extends Error {
  readonly code: 'QUEUE_FULL' | 'DUPLICATE_SLOT' | 'INVALID_CONFIG' | 'CANCELLED';

  constructor(
    code: 'QUEUE_FULL' | 'DUPLICATE_SLOT' | 'INVALID_CONFIG' | 'CANCELLED',
    message: string,
  ) {
    super(message);
    this.name = 'SchedulerError';
    this.code = code;
  }
}

interface InternalEntry<T> {
  readonly slotId: string;
  readonly run: (signal: AbortSignal) => Promise<T>;
  readonly controller: AbortController;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
  status: ScheduledTaskStatus;
}

/**
 * Fair FIFO session scheduler with bounded concurrency and bounded queue capacity.
 * Supports independent per-peer cancellation and global teardown without leaking tasks.
 */
export class SessionScheduler {
  readonly maxConcurrent: number;
  readonly maxQueueSize: number;

  private readonly active = new Map<string, InternalEntry<unknown>>();
  private readonly queue: InternalEntry<unknown>[] = [];
  private readonly listeners = new Set<(snapshot: SchedulerSnapshot) => void>();

  constructor(options: SchedulerOptions = {}) {
    const maxConcurrent = options.maxConcurrent ?? 3;
    const maxQueueSize = options.maxQueueSize ?? 32;

    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new SchedulerError('INVALID_CONFIG', 'maxConcurrent must be an integer >= 1');
    }
    if (!Number.isInteger(maxQueueSize) || maxQueueSize < 0) {
      throw new SchedulerError('INVALID_CONFIG', 'maxQueueSize must be an integer >= 0');
    }

    this.maxConcurrent = maxConcurrent;
    this.maxQueueSize = maxQueueSize;
  }

  getSnapshot(): SchedulerSnapshot {
    return {
      activeCount: this.active.size,
      queuedCount: this.queue.length,
      maxConcurrent: this.maxConcurrent,
      maxQueueSize: this.maxQueueSize,
      activeSlotIds: Array.from(this.active.keys()),
      queuedSlotIds: this.queue.map((entry) => entry.slotId),
    };
  }

  subscribe(listener: (snapshot: SchedulerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  schedule<T>(slotId: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.active.has(slotId) || this.queue.some((entry) => entry.slotId === slotId)) {
      return Promise.reject(
        new SchedulerError('DUPLICATE_SLOT', `Slot ${slotId} is already active or queued`),
      );
    }

    if (this.active.size >= this.maxConcurrent && this.queue.length >= this.maxQueueSize) {
      return Promise.reject(
        new SchedulerError(
          'QUEUE_FULL',
          `Scheduler queue is full (${this.maxQueueSize} waiting, ${this.active.size} active)`,
        ),
      );
    }

    return new Promise<T>((resolve, reject) => {
      const entry: InternalEntry<T> = {
        slotId,
        run,
        controller: new AbortController(),
        resolve,
        reject,
        status: 'queued',
      };

      this.queue.push(entry as InternalEntry<unknown>);
      this.drain();
      this.emit();
    });
  }

  cancelPeer(slotId: string): boolean {
    const activeEntry = this.active.get(slotId);
    if (activeEntry) {
      activeEntry.status = 'cancelled';
      activeEntry.controller.abort(
        new SchedulerError('CANCELLED', `Peer slot ${slotId} cancelled`),
      );
      this.active.delete(slotId);
      this.drain();
      this.emit();
      return true;
    }

    const queuedIndex = this.queue.findIndex((entry) => entry.slotId === slotId);
    if (queuedIndex !== -1) {
      const [removed] = this.queue.splice(queuedIndex, 1);
      removed.status = 'cancelled';
      const err = new SchedulerError('CANCELLED', `Queued peer slot ${slotId} cancelled`);
      removed.controller.abort(err);
      removed.reject(err);
      this.emit();
      return true;
    }

    return false;
  }

  cancelAll(): void {
    const queuedCopy = this.queue.splice(0, this.queue.length);
    for (const entry of queuedCopy) {
      entry.status = 'cancelled';
      const err = new SchedulerError('CANCELLED', 'All scheduled sessions cancelled');
      entry.controller.abort(err);
      entry.reject(err);
    }

    const activeCopy = Array.from(this.active.values());
    this.active.clear();
    for (const entry of activeCopy) {
      entry.status = 'cancelled';
      const err = new SchedulerError('CANCELLED', 'All active sessions cancelled');
      entry.controller.abort(err);
    }

    this.emit();
  }

  private drain(): void {
    while (this.active.size < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (next.status === 'cancelled') continue;

      next.status = 'running';
      this.active.set(next.slotId, next);

      Promise.resolve()
        .then(() => next.run(next.controller.signal))
        .then(
          (result) => {
            if (next.status === 'running') {
              next.status = 'completed';
            }
            next.resolve(result);
          },
          (err: unknown) => {
            if (next.status === 'running') {
              next.status = 'failed';
            }
            next.reject(err);
          },
        )
        .finally(() => {
          if (this.active.get(next.slotId) === next) {
            this.active.delete(next.slotId);
          }
          this.drain();
          this.emit();
        });
    }
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
