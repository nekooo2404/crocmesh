import { describe, expect, it, vi } from 'vitest';
import {
  bytesToHex,
  FilePreparationCache,
  FilePreparationError,
  IncrementalSha256,
  type StreamableFileSource,
} from './file-preparation-cache';

function makeMockFile(
  name: string,
  content: Uint8Array,
  lastModified = 1700000000000,
): StreamableFileSource & {
  sliceCalls: number;
  setLastModified: (ts: number) => void;
} {
  let modified = lastModified;
  let sliceCalls = 0;

  return {
    name,
    get size() {
      return content.byteLength;
    },
    get lastModified() {
      return modified;
    },
    get sliceCalls() {
      return sliceCalls;
    },
    setLastModified(ts: number) {
      modified = ts;
    },
    slice(start = 0, end = content.byteLength) {
      sliceCalls += 1;
      const chunk = content.slice(start, end);
      return new Blob([chunk]);
    },
  };
}

describe('FilePreparationCache (TASK-104)', () => {
  it('computes standard SHA-256 incrementally over bounded slices without full-file arrayBuffer()', async () => {
    const encoder = new TextEncoder();
    // Standard SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    const hasher = new IncrementalSha256();
    hasher.update(encoder.encode('a'));
    hasher.update(encoder.encode('bc'));
    expect(bytesToHex(hasher.digest())).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    const payload = new Uint8Array(5000);
    payload.fill(0x42);
    const file = makeMockFile('chunked.bin', payload);
    const cache = new FilePreparationCache({ chunkSizeBytes: 1024 });

    const prepared = await cache.prepare(file);
    expect(file.sliceCalls).toBe(5); // 5 bounded slices of <= 1024 bytes
    expect(prepared.digestHex).toHaveLength(64);
  });

  it('reuses cached digest across multiple peer sessions and deduplicates concurrent hashes', async () => {
    const payload = new Uint8Array(4096).fill(7);
    const file = makeMockFile('shared.bin', payload);
    const hashSpy = vi.fn(async () => new Uint8Array(32).fill(0xab));
    const cache = new FilePreparationCache({ hashStream: hashSpy });

    // Concurrent calls for Peer 1 and Peer 2 share one in-flight hash computation.
    const [p1, p2] = await Promise.all([cache.prepare(file), cache.prepare(file)]);
    // Sequential call for Peer 3 hits cache directly.
    const p3 = await cache.prepare(file);

    expect(hashSpy).toHaveBeenCalledTimes(1);
    expect(p1.digestHex).toBe(p2.digestHex);
    expect(p2.digestHex).toBe(p3.digestHex);
  });

  it('detects modified source files and invalidates stale cache entries', async () => {
    const file = makeMockFile('report.pdf', new Uint8Array(2048).fill(1), 1000);
    const cache = new FilePreparationCache({ chunkSizeBytes: 1024 });

    const first = await cache.prepare(file);
    cache.assertUnchanged(file, first);

    file.setLastModified(2000);
    expect(() => cache.assertUnchanged(file, first)).toThrow(FilePreparationError);

    const second = await cache.prepare(file);
    expect(second.lastModified).toBe(2000);
    expect(cache.size).toBe(2);
  });

  it('bounds cache memory by maxEntries and respects AbortSignal', async () => {
    const cache = new FilePreparationCache({ maxEntries: 2, chunkSizeBytes: 1024 });
    await cache.prepare(makeMockFile('f1.bin', new Uint8Array(100), 1));
    await cache.prepare(makeMockFile('f2.bin', new Uint8Array(100), 2));
    await cache.prepare(makeMockFile('f3.bin', new Uint8Array(100), 3));
    expect(cache.size).toBe(2);

    const controller = new AbortController();
    controller.abort();
    await expect(
      cache.prepare(makeMockFile('f4.bin', new Uint8Array(100), 4), controller.signal),
    ).rejects.toMatchObject({ code: 'ABORTED' });
  });
});
