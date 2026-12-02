import { describe, expect, it } from 'vitest';
import {
  createGuardedBlobSink,
  DEFAULT_MAX_BLOB_FALLBACK_BYTES,
  sanitizeReceiveFileName,
  selectStorageStrategy,
} from './receive-storage';

describe('ReceiveStorage capability & guard (TASK-107)', () => {
  it('prefers File System Access, then OPFS, then guarded Blob fallback, and fails closed above cap', () => {
    const tenGiB = 10 * 1024 * 1024 * 1024;

    expect(
      selectStorageStrategy(tenGiB, { fileSystemAccess: true, opfs: true }).strategy,
    ).toBe('file-system-access');

    expect(
      selectStorageStrategy(tenGiB, { fileSystemAccess: false, opfs: true }).strategy,
    ).toBe('opfs');

    expect(
      selectStorageStrategy(1024 * 1024, { fileSystemAccess: false, opfs: false }).strategy,
    ).toBe('blob-fallback');

    const unsupported = selectStorageStrategy(DEFAULT_MAX_BLOB_FALLBACK_BYTES + 1, {
      fileSystemAccess: false,
      opfs: false,
    });
    expect(unsupported.strategy).toBe('unsupported');
    expect(unsupported.reason).toMatch(/Blob fallback limit/i);
  });

  it('rejects path traversal and unsafe filenames', () => {
    expect(sanitizeReceiveFileName('movie.mkv')).toBe('movie.mkv');
    expect(() => sanitizeReceiveFileName('../evil.sh')).toThrow(/Unsafe filename/);
    expect(() => sanitizeReceiveFileName('a/b.txt')).toThrow(/Unsafe filename/);
    expect(() => sanitizeReceiveFileName('C:\\windows\\system.ini')).toThrow(/Unsafe filename/);
    expect(() => sanitizeReceiveFileName('..')).toThrow(/Unsafe filename/);
  });

  it('prevents accidental overwrite, enforces Blob cap during writes, and cleans up on abort', async () => {
    expect(() =>
      createGuardedBlobSink({
        fileName: 'exists.bin',
        expectedSize: 16,
        existingNames: new Set(['exists.bin']),
      }),
    ).toThrow(/overwrite is disabled/i);

    const sink = createGuardedBlobSink({
      fileName: 'small.bin',
      expectedSize: 8,
      maxBytes: 10,
    });
    await sink.writeChunk(new Uint8Array([1, 2, 3, 4]));
    await sink.writeChunk(new Uint8Array([5, 6, 7, 8]));
    const result = await sink.finalize();
    expect(result.bytesWritten).toBe(8);
    expect(result.blob?.size).toBe(8);

    const cappedSink = createGuardedBlobSink({
      fileName: 'overflow.bin',
      expectedSize: 8,
      maxBytes: 8,
    });
    await cappedSink.writeChunk(new Uint8Array(6));
    await expect(cappedSink.writeChunk(new Uint8Array(4))).rejects.toMatchObject({
      code: 'SIZE_EXCEEDS_BLOB_CAP',
    });

    const cancelSink = createGuardedBlobSink({
      fileName: 'cancel.bin',
      expectedSize: 16,
      maxBytes: 64,
    });
    await cancelSink.writeChunk(new Uint8Array(8));
    await cancelSink.abort();
    expect(cancelSink.bytesWritten).toBe(0);
    await expect(cancelSink.finalize()).rejects.toMatchObject({ code: 'ABORTED' });
  });
});
