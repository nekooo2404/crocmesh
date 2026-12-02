export interface CrocPreparedFile {
  file: File;
  name: string;
  size: number;
  hash: Uint8Array;
  modified: string;
  compressed?: boolean;
}

export interface CrocTransferSettings {
  gatewayURL: string;
  relayAddresses: string[];
  relayPassword: string;
  storeAPI: string;
}

export interface CrocFileProgress {
  fileIndex: number;
  fileCount: number;
  fileName: string;
  fileBytes: number;
  fileSize: number;
  totalBytes: number;
  totalSize: number;
}

export interface CrocTransferCallbacks {
  onConnectionPhase?(phase: 'waiting' | 'connected'): void;
  onStatus?(status: string): void;
  onProgress?(progress: CrocFileProgress): void;
  onFileComplete?(fileName: string): void;
}

export interface CrocProtocolDriver {
  sendFiles(
    code: string,
    files: CrocPreparedFile[],
    settings: CrocTransferSettings,
    callbacks: CrocTransferCallbacks,
    signal: AbortSignal,
  ): Promise<void>;
  receiveFiles(
    code: string,
    settings: CrocTransferSettings,
    callbacks: CrocTransferCallbacks,
    signal: AbortSignal,
  ): Promise<void>;
}

export interface PeerSessionHandle {
  readonly slotId: string;
  readonly inviteCode: string;
  cancel(): void;
  readonly done: Promise<void>;
}

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * Generates a high-entropy CSPRNG code phrase unique to a single peer session.
 * Never log or persist this value.
 */
export function generateSessionCode(segments = 4, segmentLength = 4): string {
  const totalChars = segments * segmentLength;
  const randomBytes = new Uint8Array(totalChars);
  globalThis.crypto.getRandomValues(randomBytes);

  const parts: string[] = [];
  for (let s = 0; s < segments; s += 1) {
    let chunk = '';
    for (let i = 0; i < segmentLength; i += 1) {
      const idx = randomBytes[s * segmentLength + i] % CODE_ALPHABET.length;
      chunk += CODE_ALPHABET[idx];
    }
    parts.push(chunk);
  }
  return parts.join('-');
}

export function redactSecret(text: string, secret: string): string {
  if (!secret || !text) return text;
  return text.split(secret).join('[REDACTED]');
}

function toSafeError(err: unknown, secret: string): Error {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const safe = new Error(redactSecret(rawMessage, secret));
  if (err instanceof Error && err.name) {
    safe.name = err.name;
  }
  return safe;
}

export interface PeerSessionCallbacks {
  onPhase?(slotId: string, phase: 'waiting' | 'connected'): void;
  onStatus?(slotId: string, status: string): void;
  onProgress?(slotId: string, progress: CrocFileProgress): void;
  onFileComplete?(slotId: string, fileName: string): void;
}

/**
 * Manages isolated Croc 1:1 sessions per recipient slot.
 * Cancelling or failing one slot never disrupts any other active slot.
 */
export class CrocSessionAdapter {
  private readonly driver: CrocProtocolDriver;
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly codeGenerator: () => string;

  constructor(driver: CrocProtocolDriver, codeGenerator: () => string = generateSessionCode) {
    this.driver = driver;
    this.codeGenerator = codeGenerator;
  }

  get activeCount(): number {
    return this.activeControllers.size;
  }

  hasActiveSession(slotId: string): boolean {
    return this.activeControllers.has(slotId);
  }

  startSendSession(
    slotId: string,
    files: CrocPreparedFile[],
    settings: CrocTransferSettings,
    callbacks: PeerSessionCallbacks = {},
  ): PeerSessionHandle {
    if (this.activeControllers.has(slotId)) {
      throw new Error(`Session already active for slot ${slotId}`);
    }
    if (files.length === 0) {
      throw new Error('Cannot start send session without prepared files');
    }

    const inviteCode = this.codeGenerator();
    const controller = new AbortController();
    this.activeControllers.set(slotId, controller);

    const isolatedCallbacks: CrocTransferCallbacks = {
      onConnectionPhase: (phase) => callbacks.onPhase?.(slotId, phase),
      onStatus: (status) => callbacks.onStatus?.(slotId, redactSecret(status, inviteCode)),
      onProgress: (progress) => callbacks.onProgress?.(slotId, progress),
      onFileComplete: (fileName) => callbacks.onFileComplete?.(slotId, fileName),
    };

    const done = this.driver
      .sendFiles(inviteCode, files, settings, isolatedCallbacks, controller.signal)
      .catch((err: unknown) => {
        throw toSafeError(err, inviteCode);
      })
      .finally(() => {
        if (this.activeControllers.get(slotId) === controller) {
          this.activeControllers.delete(slotId);
        }
      });

    return {
      slotId,
      inviteCode,
      cancel: () => this.cancelSession(slotId),
      done,
    };
  }

  startReceiveSession(
    slotId: string,
    inviteCode: string,
    settings: CrocTransferSettings,
    callbacks: PeerSessionCallbacks = {},
  ): PeerSessionHandle {
    const trimmedCode = inviteCode.trim();
    if (!trimmedCode) {
      throw new Error('Invite code must not be empty');
    }
    if (this.activeControllers.has(slotId)) {
      throw new Error(`Session already active for slot ${slotId}`);
    }

    const controller = new AbortController();
    this.activeControllers.set(slotId, controller);

    const isolatedCallbacks: CrocTransferCallbacks = {
      onConnectionPhase: (phase) => callbacks.onPhase?.(slotId, phase),
      onStatus: (status) => callbacks.onStatus?.(slotId, redactSecret(status, trimmedCode)),
      onProgress: (progress) => callbacks.onProgress?.(slotId, progress),
      onFileComplete: (fileName) => callbacks.onFileComplete?.(slotId, fileName),
    };

    const done = this.driver
      .receiveFiles(trimmedCode, settings, isolatedCallbacks, controller.signal)
      .catch((err: unknown) => {
        throw toSafeError(err, trimmedCode);
      })
      .finally(() => {
        if (this.activeControllers.get(slotId) === controller) {
          this.activeControllers.delete(slotId);
        }
      });

    return {
      slotId,
      inviteCode: trimmedCode,
      cancel: () => this.cancelSession(slotId),
      done,
    };
  }

  cancelSession(slotId: string): void {
    const controller = this.activeControllers.get(slotId);
    if (controller) {
      controller.abort(new DOMException('Peer session cancelled', 'AbortError'));
      this.activeControllers.delete(slotId);
    }
  }

  cancelAll(): void {
    for (const [slotId, controller] of this.activeControllers.entries()) {
      controller.abort(new DOMException('All peer sessions cancelled', 'AbortError'));
      this.activeControllers.delete(slotId);
    }
  }
}
