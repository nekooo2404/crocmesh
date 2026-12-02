import { describe, expect, it } from 'vitest';
import {
  TransportError,
  WebRTCTransportAdapter,
  type DataChannelLike,
} from './webrtc-transport';

class FakeDataChannel implements DataChannelLike {
  readyState: 'connecting' | 'open' | 'closing' | 'closed' = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType = 'blob';
  sent: Uint8Array[] = [];
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  send(data: ArrayBuffer | Uint8Array): void {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.sent.push(new Uint8Array(bytes));
    this.bufferedAmount += bytes.byteLength;
  }

  drain(toBytes = 0): void {
    this.bufferedAmount = toBytes;
    if (this.bufferedAmount <= this.bufferedAmountLowThreshold) {
      this.emit('bufferedamountlow', {});
    }
  }

  receive(bytes: Uint8Array): void {
    this.emit('message', { data: bytes.buffer });
  }

  close(): void {
    this.readyState = 'closed';
    this.emit('close', {});
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

describe('WebRTCTransportAdapter (TASK-204)', () => {
  it('enforces maxMessageSize and relays binary frames cleanly', async () => {
    const dc = new FakeDataChannel();
    const adapter = new WebRTCTransportAdapter(dc, {
      maxMessageSize: 1024,
      highWaterMarkBytes: 2048,
      lowWaterMarkBytes: 512,
    });

    expect(dc.binaryType).toBe('arraybuffer');
    expect(dc.bufferedAmountLowThreshold).toBe(512);

    await expect(adapter.sendFrame(new Uint8Array(1025))).rejects.toMatchObject({
      code: 'MESSAGE_TOO_LARGE',
    });

    const received: Uint8Array[] = [];
    adapter.onMessage((frame) => received.push(frame));
    dc.receive(new Uint8Array([10, 20, 30]));
    expect(received).toHaveLength(1);
    expect(Array.from(received[0])).toEqual([10, 20, 30]);
  });

  it('pauses on bufferedAmount high-water mark and resumes on bufferedamountlow or aborts cleanly', async () => {
    const dc = new FakeDataChannel();
    const adapter = new WebRTCTransportAdapter(dc, {
      maxMessageSize: 1024,
      highWaterMarkBytes: 1024,
      lowWaterMarkBytes: 256,
    });

    // Fill buffer to high-water mark.
    await adapter.sendFrame(new Uint8Array(1024));
    expect(dc.sent).toHaveLength(1);

    // Second send must wait until drain.
    let secondResolved = false;
    const p2 = adapter.sendFrame(new Uint8Array(512)).then(() => {
      secondResolved = true;
    });
    await Promise.resolve();
    expect(secondResolved).toBe(false);

    dc.drain(0);
    await p2;
    expect(secondResolved).toBe(true);
    expect(dc.sent).toHaveLength(2);

    // Abort during backpressure must reject cleanly with ABORTED.
    dc.bufferedAmount = 2048;
    const controller = new AbortController();
    const p3 = adapter.sendFrame(new Uint8Array(256), controller.signal);
    controller.abort();
    await expect(p3).rejects.toBeInstanceOf(TransportError);

    adapter.close();
    expect(dc.readyState).toBe('closed');
  });
});
