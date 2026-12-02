import { describe, expect, it } from 'vitest';
import { CheckpointStore } from './checkpoint-store';

describe('CheckpointStore & Resume Handshake (TASK-301 & TASK-302)', () => {
  it('persists only verified durable chunks and requests strictly missing chunks on resume', () => {
    const store = new CheckpointStore();
    store.initCheckpoint({
      transferId: 'tr_01',
      manifestDigestHex: 'm'.repeat(64),
      recipientId: 'peer_1',
      storageFingerprint: 'opfs:file-1',
      totalChunks: 5,
    });

    expect(() => store.markChunkVerified('tr_01', 'peer_1', 0, false)).toThrow(
      /before durable write/i,
    );

    store.markChunkVerified('tr_01', 'peer_1', 0, true);
    store.markChunkVerified('tr_01', 'peer_1', 2, true);
    store.markChunkVerified('tr_01', 'peer_1', 4, true);

    const decision = store.evaluateResumeHandshake({
      transferId: 'tr_01',
      manifestDigestHex: 'm'.repeat(64),
      recipientId: 'peer_1',
      storageFingerprint: 'opfs:file-1',
      durableStorageSupported: true,
      authenticatedEpoch: 2,
      previousEpoch: 1,
    });

    expect(decision.canResume).toBe(true);
    expect(decision.verifiedCount).toBe(3);
    expect(decision.missingChunkIndices).toEqual([1, 3]);
  });

  it('rejects resume on non-durable storage, stale epoch, or manifest/storage mismatch', () => {
    const store = new CheckpointStore();
    store.initCheckpoint({
      transferId: 'tr_02',
      manifestDigestHex: 'a'.repeat(64),
      recipientId: 'peer_1',
      storageFingerprint: 'fs:handle-1',
      totalChunks: 4,
    });

    expect(
      store.evaluateResumeHandshake({
        transferId: 'tr_02',
        manifestDigestHex: 'a'.repeat(64),
        recipientId: 'peer_1',
        storageFingerprint: 'fs:handle-1',
        durableStorageSupported: false,
        authenticatedEpoch: 2,
        previousEpoch: 1,
      }).reason,
    ).toBe('RESUME_UNAVAILABLE');

    expect(
      store.evaluateResumeHandshake({
        transferId: 'tr_02',
        manifestDigestHex: 'b'.repeat(64),
        recipientId: 'peer_1',
        storageFingerprint: 'fs:handle-1',
        durableStorageSupported: true,
        authenticatedEpoch: 2,
        previousEpoch: 1,
      }).reason,
    ).toBe('MANIFEST_MISMATCH');

    expect(
      store.evaluateResumeHandshake({
        transferId: 'tr_02',
        manifestDigestHex: 'a'.repeat(64),
        recipientId: 'peer_1',
        storageFingerprint: 'fs:handle-1',
        durableStorageSupported: true,
        authenticatedEpoch: 1,
        previousEpoch: 1,
      }).reason,
    ).toBe('STALE_EPOCH');
  });
});
