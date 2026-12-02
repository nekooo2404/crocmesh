import { describe, expect, it } from 'vitest';
import { SchedulerError, SessionScheduler } from './session-scheduler';

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SessionScheduler (TASK-103)', () => {
  it('enforces default maxConcurrent=3 and promotes queued peers in FIFO order', async () => {
    const scheduler = new SessionScheduler();
    const startedOrder: string[] = [];
    const deferreds = new Map<string, ReturnType<typeof createDeferred<string>>>();

    const makeTask = (id: string) => {
      const d = createDeferred<string>();
      deferreds.set(id, d);
      return scheduler.schedule(id, async () => {
        startedOrder.push(id);
        return d.promise;
      });
    };

    const p1 = makeTask('slot_1');
    const p2 = makeTask('slot_2');
    const p3 = makeTask('slot_3');
    const p4 = makeTask('slot_4');
    const p5 = makeTask('slot_5');

    // Allow microtasks to kick off the first 3 tasks.
    await Promise.resolve();
    expect(scheduler.getSnapshot().activeCount).toBe(3);
    expect(scheduler.getSnapshot().queuedCount).toBe(2);
    expect(startedOrder).toEqual(['slot_1', 'slot_2', 'slot_3']);

    // Finish slot_2 -> slot_4 must start immediately.
    deferreds.get('slot_2')!.resolve('ok-2');
    await expect(p2).resolves.toBe('ok-2');
    await Promise.resolve();
    expect(startedOrder).toEqual(['slot_1', 'slot_2', 'slot_3', 'slot_4']);
    expect(scheduler.getSnapshot().activeCount).toBe(3);
    expect(scheduler.getSnapshot().queuedCount).toBe(1);

    // Finish remaining tasks.
    deferreds.get('slot_1')!.resolve('ok-1');
    deferreds.get('slot_3')!.resolve('ok-3');
    deferreds.get('slot_4')!.resolve('ok-4');
    await expect(Promise.all([p1, p3, p4])).resolves.toEqual(['ok-1', 'ok-3', 'ok-4']);
    await Promise.resolve();
    expect(startedOrder).toEqual(['slot_1', 'slot_2', 'slot_3', 'slot_4', 'slot_5']);
    deferreds.get('slot_5')!.resolve('ok-5');

    await expect(p5).resolves.toBe('ok-5');
    expect(scheduler.getSnapshot().activeCount).toBe(0);
    expect(scheduler.getSnapshot().queuedCount).toBe(0);
  });

  it('rejects when queue is saturated without disturbing active peers', async () => {
    const scheduler = new SessionScheduler({ maxConcurrent: 1, maxQueueSize: 1 });
    const d1 = createDeferred<void>();
    const d2 = createDeferred<void>();

    const p1 = scheduler.schedule('slot_1', () => d1.promise);
    const p2 = scheduler.schedule('slot_2', () => d2.promise);

    await expect(scheduler.schedule('slot_3', async () => {})).rejects.toMatchObject({
      name: 'SchedulerError',
      code: 'QUEUE_FULL',
    });

    d1.resolve();
    d2.resolve();
    await expect(Promise.all([p1, p2])).resolves.toEqual([undefined, undefined]);
  });

  it('isolates slow/failing peers and promotes queued peers when an active peer is cancelled', async () => {
    const scheduler = new SessionScheduler({ maxConcurrent: 2, maxQueueSize: 4 });
    const slow = createDeferred<void>();
    const fast = createDeferred<void>();
    const promoted = createDeferred<string>();
    let promotedStarted = false;

    const pSlow = scheduler.schedule('slot_slow', (signal) => {
      return new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        slow.promise.then(resolve, reject);
      });
    });

    const pFail = scheduler.schedule('slot_fail', async () => {
      await fast.promise;
      throw new Error('peer disconnected');
    });

    const pQueued = scheduler.schedule('slot_queued', async () => {
      promotedStarted = true;
      return promoted.promise;
    });

    await Promise.resolve();
    expect(promotedStarted).toBe(false);

    // Peer failure must not block slot_slow or slot_queued.
    fast.resolve();
    await expect(pFail).rejects.toThrow('peer disconnected');
    await Promise.resolve();
    expect(promotedStarted).toBe(true);

    // Cancelling slow peer aborts only slow peer.
    expect(scheduler.cancelPeer('slot_slow')).toBe(true);
    await expect(pSlow).rejects.toBeInstanceOf(SchedulerError);

    promoted.resolve('done');
    await expect(pQueued).resolves.toBe('done');
  });

  it('supports cancelling queued peers and global cancelAll', async () => {
    const scheduler = new SessionScheduler({ maxConcurrent: 1, maxQueueSize: 4 });
    let activeAborted = false;

    const p1 = scheduler.schedule('slot_1', (signal) => {
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            activeAborted = true;
            reject(signal.reason);
          },
          { once: true },
        );
      });
    });
    const p2 = scheduler.schedule('slot_2', async () => {});
    const p3 = scheduler.schedule('slot_3', async () => {});

    // Cancel queued slot_2 specifically.
    expect(scheduler.cancelPeer('slot_2')).toBe(true);
    await expect(p2).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(scheduler.getSnapshot().queuedSlotIds).toEqual(['slot_3']);

    // Global cancelAll aborts active slot_1 and queued slot_3.
    scheduler.cancelAll();
    await expect(p1).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(p3).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(activeAborted).toBe(true);
    expect(scheduler.getSnapshot().activeCount).toBe(0);
    expect(scheduler.getSnapshot().queuedCount).toBe(0);
  });
});
