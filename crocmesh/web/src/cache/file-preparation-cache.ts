export interface StreamableFileSource {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  slice(start?: number, end?: number): Blob;
  stream?(): ReadableStream<Uint8Array>;
}

export interface PreparedFileEntry {
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  readonly digestHex: string;
  readonly digestBytes: Uint8Array;
  readonly preparedAt: number;
}

export interface FilePreparationCacheOptions {
  /** Maximum entries retained in the metadata/digest cache. Defaults to 64. */
  maxEntries?: number;
  /** Chunk size in bytes for bounded streaming reads. Defaults to 2 MiB. */
  chunkSizeBytes?: number;
  /** Optional incremental hash function override (defaults to streaming SHA-256). */
  hashStream?: (
    source: StreamableFileSource,
    chunkSizeBytes: number,
    signal?: AbortSignal,
  ) => Promise<Uint8Array>;
}

export class FilePreparationError extends Error {
  readonly code: 'SOURCE_CHANGED' | 'ABORTED' | 'INVALID_FILE';

  constructor(code: 'SOURCE_CHANGED' | 'ABORTED' | 'INVALID_FILE', message: string) {
    super(message);
    this.name = 'FilePreparationError';
    this.code = code;
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function makeFingerprintKey(source: StreamableFileSource): string {
  return `${source.name}\0${source.size}\0${source.lastModified}`;
}

/**
 * Pure-JS incremental SHA-256 over bounded slices so large files are NEVER
 * loaded into RAM via file.arrayBuffer().
 */
export class IncrementalSha256 {
  private readonly h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly block = new Uint8Array(64);
  private readonly w = new Uint32Array(64);
  private blockLen = 0;
  private totalBytes = 0;

  private static readonly K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  update(chunk: Uint8Array): void {
    this.totalBytes += chunk.length;
    let offset = 0;

    if (this.blockLen > 0) {
      const needed = 64 - this.blockLen;
      const take = Math.min(needed, chunk.length);
      this.block.set(chunk.subarray(0, take), this.blockLen);
      this.blockLen += take;
      offset += take;
      if (this.blockLen === 64) {
        this.compress(this.block, 0);
        this.blockLen = 0;
      }
    }

    while (offset + 64 <= chunk.length) {
      this.compress(chunk, offset);
      offset += 64;
    }

    if (offset < chunk.length) {
      const rest = chunk.subarray(offset);
      this.block.set(rest, 0);
      this.blockLen = rest.length;
    }
  }

  digest(): Uint8Array {
    const bitLenHi = Math.floor(this.totalBytes / 0x20000000);
    const bitLenLo = (this.totalBytes << 3) >>> 0;

    const padLen = this.blockLen < 56 ? 56 - this.blockLen : 120 - this.blockLen;
    const padding = new Uint8Array(padLen + 8);
    padding[0] = 0x80;

    const view = new DataView(padding.buffer);
    view.setUint32(padLen, bitLenHi, false);
    view.setUint32(padLen + 4, bitLenLo, false);

    this.update(padding);

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i += 1) {
      outView.setUint32(i * 4, this.h[i], false);
    }
    return out;
  }

  private compress(data: Uint8Array, offset: number): void {
    const w = this.w;
    const view = new DataView(data.buffer, data.byteOffset + offset, 64);
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = this.h[0];
    let b = this.h[1];
    let c = this.h[2];
    let d = this.h[3];
    let e = this.h[4];
    let f = this.h[5];
    let g = this.h[6];
    let h = this.h[7];

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + IncrementalSha256.K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    this.h[0] = (this.h[0] + a) >>> 0;
    this.h[1] = (this.h[1] + b) >>> 0;
    this.h[2] = (this.h[2] + c) >>> 0;
    this.h[3] = (this.h[3] + d) >>> 0;
    this.h[4] = (this.h[4] + e) >>> 0;
    this.h[5] = (this.h[5] + f) >>> 0;
    this.h[6] = (this.h[6] + g) >>> 0;
    this.h[7] = (this.h[7] + h) >>> 0;
  }
}

async function defaultHashStream(
  source: StreamableFileSource,
  chunkSizeBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const hasher = new IncrementalSha256();
  let offset = 0;

  while (offset < source.size) {
    if (signal?.aborted) {
      throw new FilePreparationError('ABORTED', 'File hashing cancelled');
    }
    const end = Math.min(offset + chunkSizeBytes, source.size);
    const slice = source.slice(offset, end);
    const buf = new Uint8Array(await slice.arrayBuffer());
    if (buf.byteLength !== end - offset) {
      throw new FilePreparationError(
        'SOURCE_CHANGED',
        `File ${source.name} changed while reading (expected ${end - offset} bytes, got ${buf.byteLength})`,
      );
    }
    hasher.update(buf);
    offset = end;
  }

  return hasher.digest();
}

/**
 * Shares verified file digests across multiple recipient sessions without
 * ever caching file contents, PAKE contexts, or session keys.
 * Memory is strictly bounded by maxEntries (only 32-byte digest + metadata).
 */
export class FilePreparationCache {
  private readonly maxEntries: number;
  private readonly chunkSizeBytes: number;
  private readonly hashStreamFn: (
    source: StreamableFileSource,
    chunkSizeBytes: number,
    signal?: AbortSignal,
  ) => Promise<Uint8Array>;

  private readonly cache = new Map<string, PreparedFileEntry>();
  private readonly inFlight = new Map<string, Promise<PreparedFileEntry>>();

  constructor(options: FilePreparationCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 64);
    this.chunkSizeBytes = Math.max(1024, options.chunkSizeBytes ?? 2 * 1024 * 1024);
    this.hashStreamFn = options.hashStream ?? defaultHashStream;
  }

  get size(): number {
    return this.cache.size;
  }

  async prepare(source: StreamableFileSource, signal?: AbortSignal): Promise<PreparedFileEntry> {
    if (!source.name.trim() || !Number.isSafeInteger(source.size) || source.size < 0) {
      throw new FilePreparationError('INVALID_FILE', 'Invalid file metadata');
    }
    if (signal?.aborted) {
      throw new FilePreparationError('ABORTED', 'File preparation cancelled');
    }

    const key = makeFingerprintKey(source);
    const cached = this.cache.get(key);
    if (cached) {
      // Refresh LRU position.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const task = (async () => {
      const snapSize = source.size;
      const snapModified = source.lastModified;

      const digestBytes = await this.hashStreamFn(source, this.chunkSizeBytes, signal);

      if (source.size !== snapSize || source.lastModified !== snapModified) {
        throw new FilePreparationError(
          'SOURCE_CHANGED',
          `File ${source.name} changed during preparation`,
        );
      }

      const entry: PreparedFileEntry = Object.freeze({
        name: source.name,
        size: snapSize,
        lastModified: snapModified,
        digestBytes: new Uint8Array(digestBytes),
        digestHex: bytesToHex(digestBytes),
        preparedAt: Date.now(),
      });

      this.put(key, entry);
      return entry;
    })();

    this.inFlight.set(key, task);
    try {
      return await task;
    } finally {
      if (this.inFlight.get(key) === task) {
        this.inFlight.delete(key);
      }
    }
  }

  assertUnchanged(source: StreamableFileSource, prepared: PreparedFileEntry): void {
    if (
      source.name !== prepared.name ||
      source.size !== prepared.size ||
      source.lastModified !== prepared.lastModified
    ) {
      throw new FilePreparationError(
        'SOURCE_CHANGED',
        `Source file ${source.name} changed since preparation`,
      );
    }
  }

  clear(): void {
    this.cache.clear();
  }

  private put(key: string, entry: PreparedFileEntry): void {
    if (this.cache.size >= this.maxEntries && !this.cache.has(key)) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, entry);
  }
}
