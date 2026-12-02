export interface ChunkCheckpoint {
  readonly version: 1;
  readonly transferId: string;
  readonly manifestDigestHex: string;
  readonly recipientId: string;
  readonly storageFingerprint: string;
  readonly totalChunks: number;
  readonly verifiedChunkIndices: readonly number[];
  readonly updatedAt: number;
}

export interface ResumeRequest {
  readonly transferId: string;
  readonly manifestDigestHex: string;
  readonly recipientId: string;
  readonly storageFingerprint: string;
  readonly durableStorageSupported: boolean;
  readonly authenticatedEpoch: number;
  readonly previousEpoch: number;
}

export interface ResumeDecision {
  readonly canResume: boolean;
  readonly missingChunkIndices: readonly number[];
  readonly verifiedCount: number;
  readonly reason?:
    | 'RESUME_UNAVAILABLE'
    | 'CHECKPOINT_NOT_FOUND'
    | 'STALE_EPOCH'
    | 'MANIFEST_MISMATCH'
    | 'STORAGE_MISMATCH';
}

function makeCheckpointKey(transferId: string, recipientId: string): string {
  return `${transferId}::${recipientId}`;
}

/**
 * Bounded durable checkpoint store for M3 resume.
 * Records chunk indices ONLY after verified durable write; never persists plaintext secrets.
 */
export class CheckpointStore {
  private readonly maxEntries: number;
  private readonly records = new Map<string, ChunkCheckpoint>();

  constructor(maxEntries = 32) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size(): number {
    return this.records.size;
  }

  initCheckpoint(params: {
    transferId: string;
    manifestDigestHex: string;
    recipientId: string;
    storageFingerprint: string;
    totalChunks: number;
    now?: number;
  }): ChunkCheckpoint {
    if (!Number.isInteger(params.totalChunks) || params.totalChunks < 0) {
      throw new Error('Invalid totalChunks');
    }
    const key = makeCheckpointKey(params.transferId, params.recipientId);
    if (this.records.size >= this.maxEntries && !this.records.has(key)) {
      const oldest = this.records.keys().next().value;
      if (oldest !== undefined) this.records.delete(oldest);
    }

    const cp: ChunkCheckpoint = Object.freeze({
      version: 1,
      transferId: params.transferId,
      manifestDigestHex: params.manifestDigestHex,
      recipientId: params.recipientId,
      storageFingerprint: params.storageFingerprint,
      totalChunks: params.totalChunks,
      verifiedChunkIndices: Object.freeze([]),
      updatedAt: params.now ?? Date.now(),
    });
    this.records.set(key, cp);
    return cp;
  }

  markChunkVerified(
    transferId: string,
    recipientId: string,
    chunkIndex: number,
    durableAndVerified: boolean,
    now = Date.now(),
  ): ChunkCheckpoint {
    if (!durableAndVerified) {
      throw new Error('Cannot checkpoint chunk before durable write and digest verification');
    }
    const key = makeCheckpointKey(transferId, recipientId);
    const current = this.records.get(key);
    if (!current) {
      throw new Error(`Checkpoint not found for ${transferId}`);
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= current.totalChunks) {
      throw new Error(`Chunk index out of bounds: ${chunkIndex}`);
    }

    const set = new Set(current.verifiedChunkIndices);
    set.add(chunkIndex);
    const sorted = Array.from(set).sort((a, b) => a - b);

    const updated: ChunkCheckpoint = Object.freeze({
      ...current,
      verifiedChunkIndices: Object.freeze(sorted),
      updatedAt: now,
    });
    this.records.set(key, updated);
    return updated;
  }

  getCheckpoint(transferId: string, recipientId: string): ChunkCheckpoint | undefined {
    return this.records.get(makeCheckpointKey(transferId, recipientId));
  }

  evaluateResumeHandshake(req: ResumeRequest): ResumeDecision {
    if (!req.durableStorageSupported) {
      return {
        canResume: false,
        missingChunkIndices: [],
        verifiedCount: 0,
        reason: 'RESUME_UNAVAILABLE',
      };
    }

    if (req.authenticatedEpoch <= req.previousEpoch) {
      return {
        canResume: false,
        missingChunkIndices: [],
        verifiedCount: 0,
        reason: 'STALE_EPOCH',
      };
    }

    const cp = this.getCheckpoint(req.transferId, req.recipientId);
    if (!cp) {
      return {
        canResume: false,
        missingChunkIndices: [],
        verifiedCount: 0,
        reason: 'CHECKPOINT_NOT_FOUND',
      };
    }

    if (cp.manifestDigestHex !== req.manifestDigestHex) {
      return {
        canResume: false,
        missingChunkIndices: [],
        verifiedCount: 0,
        reason: 'MANIFEST_MISMATCH',
      };
    }

    if (cp.storageFingerprint !== req.storageFingerprint) {
      return {
        canResume: false,
        missingChunkIndices: [],
        verifiedCount: 0,
        reason: 'STORAGE_MISMATCH',
      };
    }

    const verified = new Set(cp.verifiedChunkIndices);
    const missing: number[] = [];
    for (let i = 0; i < cp.totalChunks; i += 1) {
      if (!verified.has(i)) missing.push(i);
    }

    return {
      canResume: true,
      missingChunkIndices: missing,
      verifiedCount: verified.size,
    };
  }
}
