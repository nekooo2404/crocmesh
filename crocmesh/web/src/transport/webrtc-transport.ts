export interface DataChannelLike {
  readonly readyState: 'connecting' | 'open' | 'closing' | 'closed';
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  binaryType: string;
  send(data: ArrayBuffer | Uint8Array): void;
  close(): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
}

export interface WebRTCTransportOptions {
  /** Negotiated SCTP maxMessageSize from RTCPeerConnection.sctp. Defaults to 16 KiB. */
  maxMessageSize?: number;
  /** High-water mark in bytes before pausing sends for backpressure. Defaults to 1 MiB. */
  highWaterMarkBytes?: number;
  /** Low-water mark in bytes to resume sends. Defaults to 256 KiB. */
  lowWaterMarkBytes?: number;
}

export class TransportError extends Error {
  readonly code: 'CHANNEL_NOT_OPEN' | 'MESSAGE_TOO_LARGE' | 'ABORTED';

  constructor(code: 'CHANNEL_NOT_OPEN' | 'MESSAGE_TOO_LARGE' | 'ABORTED', message: string) {
    super(message);
    this.name = 'TransportError';
    this.code = code;
  }
}

const DEFAULT_MAX_MESSAGE_SIZE = 16 * 1024;
const DEFAULT_HIGH_WATER_MARK = 1024 * 1024;
const DEFAULT_LOW_WATER_MARK = 256 * 1024;

/**
 * Bounded binary WebRTC DataChannel transport with backpressure (`bufferedAmount`),
 * `maxMessageSize` enforcement, and `AbortSignal` cleanup.
 */
export class WebRTCTransportAdapter {
  readonly maxMessageSize: number;
  readonly highWaterMarkBytes: number;
  readonly lowWaterMarkBytes: number;

  private readonly channel: DataChannelLike;
  private readonly messageListeners = new Set<(frame: Uint8Array) => void>();
  private readonly boundOnMessage: (event: unknown) => void;
  private closed = false;

  constructor(channel: DataChannelLike, options: WebRTCTransportOptions = {}) {
    this.channel = channel;
    this.maxMessageSize = Math.max(1024, options.maxMessageSize ?? DEFAULT_MAX_MESSAGE_SIZE);
    this.highWaterMarkBytes = Math.max(
      this.maxMessageSize,
      options.highWaterMarkBytes ?? DEFAULT_HIGH_WATER_MARK,
    );
    this.lowWaterMarkBytes = Math.min(
      this.highWaterMarkBytes,
      Math.max(0, options.lowWaterMarkBytes ?? DEFAULT_LOW_WATER_MARK),
    );

    this.channel.binaryType = 'arraybuffer';
    this.channel.bufferedAmountLowThreshold = this.lowWaterMarkBytes;

    this.boundOnMessage = (event: unknown) => {
      const data = (event as { data?: unknown })?.data;
      if (data instanceof ArrayBuffer) {
        this.emitFrame(new Uint8Array(data));
      } else if (data instanceof Uint8Array) {
        this.emitFrame(data);
      }
    };
    this.channel.addEventListener('message', this.boundOnMessage);
  }

  onMessage(listener: (frame: Uint8Array) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  async sendFrame(frame: Uint8Array, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new TransportError('ABORTED', 'Send aborted');
    }
    if (this.closed || this.channel.readyState !== 'open') {
      throw new TransportError('CHANNEL_NOT_OPEN', `DataChannel state is ${this.channel.readyState}`);
    }
    if (frame.byteLength > this.maxMessageSize) {
      throw new TransportError(
        'MESSAGE_TOO_LARGE',
        `Frame size ${frame.byteLength} exceeds maxMessageSize ${this.maxMessageSize}`,
      );
    }

    if (this.channel.bufferedAmount >= this.highWaterMarkBytes) {
      await this.waitForDrain(signal);
    }

    if (signal?.aborted) {
      throw new TransportError('ABORTED', 'Send aborted after backpressure wait');
    }
    if (this.closed || this.channel.readyState !== 'open') {
      throw new TransportError('CHANNEL_NOT_OPEN', 'DataChannel closed while waiting to drain');
    }

    this.channel.send(frame);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.channel.removeEventListener('message', this.boundOnMessage);
    this.messageListeners.clear();
    this.channel.close();
  }

  private waitForDrain(signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        this.channel.removeEventListener('bufferedamountlow', onLow);
        this.channel.removeEventListener('close', onClose);
        signal?.removeEventListener('abort', onAbort);
      };

      const onLow = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new TransportError('CHANNEL_NOT_OPEN', 'DataChannel closed during backpressure'));
      };
      const onAbort = () => {
        cleanup();
        reject(new TransportError('ABORTED', 'Send aborted during backpressure'));
      };

      this.channel.addEventListener('bufferedamountlow', onLow);
      this.channel.addEventListener('close', onClose);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private emitFrame(frame: Uint8Array): void {
    for (const listener of this.messageListeners) {
      listener(frame);
    }
  }
}
