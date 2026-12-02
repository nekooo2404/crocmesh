export type StorageStrategy = 'file-system-access' | 'opfs' | 'blob-fallback' | 'unsupported';

/** Maximum file size allowed for in-memory Blob fallback (128 MiB). */
export const DEFAULT_MAX_BLOB_FALLBACK_BYTES = 128 * 1024 * 1024;

export interface StorageCapabilities {
  readonly fileSystemAccess: boolean;
  readonly opfs: boolean;
}

export interface StorageSelection {
  readonly strategy: StorageStrategy;
  readonly maxSupportedBytes: number | null; // null = unbounded streaming
  readonly reason?: string;
}

export class StorageGuardError extends Error {
  readonly code:
    | 'SIZE_EXCEEDS_BLOB_CAP'
    | 'UNSAFE_FILENAME'
    | 'OVERWRITE_BLOCKED'
    | 'ABORTED'
    | 'ALREADY_FINALIZED';

  constructor(
    code:
      | 'SIZE_EXCEEDS_BLOB_CAP'
      | 'UNSAFE_FILENAME'
      | 'OVERWRITE_BLOCKED'
      | 'ABORTED'
      | 'ALREADY_FINALIZED',
    message: string,
  ) {
    super(message);
    this.name = 'StorageGuardError';
    this.code = code;
  }
}

export interface ReceiveStreamSink {
  readonly strategy: StorageStrategy;
  readonly fileName: string;
  readonly bytesWritten: number;
  writeChunk(chunk: Uint8Array): Promise<void>;
  finalize(): Promise<{ bytesWritten: number; blob?: Blob }>;
  abort(): Promise<void>;
}

/**
 * Validates that a received filename is a safe single path segment
 * (blocks path traversal such as ../, /, \, null bytes, or Windows drive letters).
 */
export function sanitizeReceiveFileName(rawName: string): string {
  const trimmed = rawName.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new StorageGuardError('UNSAFE_FILENAME', `Unsafe filename rejected: ${rawName}`);
  }
  return trimmed;
}

/**
 * Selects the safest storage strategy for a target file size.
 * Fails closed (`unsupported`) if only Blob fallback is available and size exceeds cap.
 */
export function selectStorageStrategy(
  fileSizeBytes: number,
  capabilities: StorageCapabilities,
  maxBlobFallbackBytes = DEFAULT_MAX_BLOB_FALLBACK_BYTES,
): StorageSelection {
  if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes < 0) {
    return {
      strategy: 'unsupported',
      maxSupportedBytes: 0,
      reason: 'Invalid file size',
    };
  }

  if (capabilities.fileSystemAccess) {
    return { strategy: 'file-system-access', maxSupportedBytes: null };
  }

  if (capabilities.opfs) {
    return { strategy: 'opfs', maxSupportedBytes: null };
  }

  if (fileSizeBytes <= maxBlobFallbackBytes) {
    return { strategy: 'blob-fallback', maxSupportedBytes: maxBlobFallbackBytes };
  }

  return {
    strategy: 'unsupported',
    maxSupportedBytes: maxBlobFallbackBytes,
    reason: `File exceeds guarded Blob fallback limit (${Math.round(maxBlobFallbackBytes / (1024 * 1024))} MiB) and streaming filesystem APIs are unavailable`,
  };
}

export interface GuardedBlobSinkOptions {
  fileName: string;
  expectedSize: number;
  maxBytes?: number;
  existingNames?: ReadonlySet<string>;
}

/**
 * Guarded Blob fallback sink with strict memory cap, overwrite check, and clean abort.
 */
export function createGuardedBlobSink(options: GuardedBlobSinkOptions): ReceiveStreamSink {
  const safeName = sanitizeReceiveFileName(options.fileName);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BLOB_FALLBACK_BYTES;

  if (options.existingNames?.has(safeName)) {
    throw new StorageGuardError(
      'OVERWRITE_BLOCKED',
      `Destination file already exists and overwrite is disabled: ${safeName}`,
    );
  }

  if (options.expectedSize > maxBytes) {
    throw new StorageGuardError(
      'SIZE_EXCEEDS_BLOB_CAP',
      `Expected size (${options.expectedSize} B) exceeds guarded Blob cap (${maxBytes} B)`,
    );
  }

  let chunks: Uint8Array[] = [];
  let bytesWritten = 0;
  let closed = false;
  let aborted = false;

  return {
    strategy: 'blob-fallback',
    fileName: safeName,
    get bytesWritten() {
      return bytesWritten;
    },
    async writeChunk(chunk: Uint8Array) {
      if (aborted) {
        throw new StorageGuardError('ABORTED', 'Sink was aborted');
      }
      if (closed) {
        throw new StorageGuardError('ALREADY_FINALIZED', 'Sink already finalized');
      }
      if (bytesWritten + chunk.byteLength > maxBytes) {
        chunks = [];
        aborted = true;
        throw new StorageGuardError(
          'SIZE_EXCEEDS_BLOB_CAP',
          `Incoming bytes exceed guarded Blob cap (${maxBytes} B)`,
        );
      }
      // Copy slice so caller can reuse its transfer buffer safely.
      chunks.push(new Uint8Array(chunk));
      bytesWritten += chunk.byteLength;
    },
    async finalize() {
      if (aborted) {
        throw new StorageGuardError('ABORTED', 'Cannot finalize an aborted sink');
      }
      if (closed) {
        throw new StorageGuardError('ALREADY_FINALIZED', 'Sink already finalized');
      }
      closed = true;
      const parts = chunks.map((c) => c.slice().buffer);
      const blob = new Blob(parts, { type: 'application/octet-stream' });
      chunks = [];
      return { bytesWritten, blob };
    },
    async abort() {
      aborted = true;
      closed = true;
      chunks = [];
      bytesWritten = 0;
    },
  };
}
