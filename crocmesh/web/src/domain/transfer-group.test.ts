import { describe, expect, it } from 'vitest';
import {
  addPeerSlot,
  createTransferGroup,
  isValidSlotTransition,
  transitionPeerSlot,
  updatePeerProgress,
} from './transfer-group';

describe('TransferGroup domain model (TASK-101)', () => {
  it('creates an immutable manifest with opaque IDs and total byte count', () => {
    const group = createTransferGroup({
      files: [
        { name: 'video.mp4', size: 1024, lastModified: 1700000000000 },
        { name: 'notes.txt', size: 256, lastModified: 1700000001000 },
      ],
      now: 1700000002000,
    });

    expect(group.groupId).toMatch(/^grp_[0-9a-f]{32}$/);
    expect(group.totalBytes).toBe(1280);
    expect(group.manifest).toHaveLength(2);
    expect(group.manifest[0].id).toMatch(/^file_[0-9a-f]{32}$/);
    expect(group.manifest[0].id).not.toBe(group.manifest[1].id);
    expect(Object.isFrozen(group.manifest)).toBe(true);
  });

  it('rejects empty manifest or invalid file size', () => {
    expect(() => createTransferGroup({ files: [] })).toThrow(/at least one file/i);
    expect(() =>
      createTransferGroup({ files: [{ name: 'bad.bin', size: -1, lastModified: 0 }] }),
    ).toThrow(/Invalid file size/);
  });

  it('enforces valid state transitions and requires verified=true before completed', () => {
    let group = createTransferGroup({
      files: [{ name: 'archive.tar', size: 4096, lastModified: 10 }],
    });
    const added = addPeerSlot(group, 'Receiver A');
    group = added.group;
    const slotId = added.slot.slotId;

    expect(slotId).toMatch(/^slot_[0-9a-f]{32}$/);
    expect(isValidSlotTransition('queued', 'completed')).toBe(false);

    group = transitionPeerSlot(group, slotId, 'waiting_peer');
    group = transitionPeerSlot(group, slotId, 'connecting');
    group = transitionPeerSlot(group, slotId, 'transferring');
    group = updatePeerProgress(group, slotId, 2048, 512);
    expect(group.slots.get(slotId)?.progress.bytesTransferred).toBe(2048);

    group = transitionPeerSlot(group, slotId, 'verifying');
    expect(() => transitionPeerSlot(group, slotId, 'completed')).toThrow(/verified=true/);

    group = transitionPeerSlot(group, slotId, 'completed', { verified: true });
    expect(group.slots.get(slotId)?.state).toBe('completed');
    expect(group.slots.get(slotId)?.verified).toBe(true);
    expect(() => transitionPeerSlot(group, slotId, 'cancelled')).toThrow(/Invalid peer slot transition/);
  });

  it('keeps peer slots strictly isolated on cancel/failure and supports clean retry', () => {
    let group = createTransferGroup({
      files: [{ name: 'dataset.bin', size: 8192, lastModified: 10 }],
    });
    const a = addPeerSlot(group, 'Peer A');
    group = a.group;
    const b = addPeerSlot(group, 'Peer B');
    group = b.group;

    group = transitionPeerSlot(group, a.slot.slotId, 'waiting_peer');
    group = transitionPeerSlot(group, a.slot.slotId, 'connecting');
    group = transitionPeerSlot(group, a.slot.slotId, 'transferring');

    group = transitionPeerSlot(group, b.slot.slotId, 'waiting_peer');
    group = transitionPeerSlot(group, b.slot.slotId, 'failed', {
      errorCode: 'RELAY_TIMEOUT',
      errorMessage: 'Relay timed out',
    });

    // Peer A must remain unaffected by Peer B failure.
    expect(group.slots.get(a.slot.slotId)?.state).toBe('transferring');
    expect(group.slots.get(b.slot.slotId)?.state).toBe('failed');
    expect(group.slots.get(b.slot.slotId)?.errorCode).toBe('RELAY_TIMEOUT');

    // Retry resets Peer B cleanly to queued without touching Peer A.
    group = transitionPeerSlot(group, b.slot.slotId, 'queued');
    expect(group.slots.get(b.slot.slotId)?.state).toBe('queued');
    expect(group.slots.get(b.slot.slotId)?.errorCode).toBeUndefined();
    expect(group.slots.get(a.slot.slotId)?.state).toBe('transferring');
  });
});
