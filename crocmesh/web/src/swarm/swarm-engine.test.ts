import { describe, expect, it } from 'vitest';
import { bytesToHex, IncrementalSha256 } from '../cache/file-preparation-cache';
import { SwarmIntegrityError, SwarmRoomCoordinator } from './swarm-engine';

function sha256(bytes: Uint8Array): string {
  const h = new IncrementalSha256();
  h.update(bytes);
  return bytesToHex(h.digest());
}

describe('SwarmRoomCoordinator (TASK-402, TASK-403, TASK-404)', () => {
  const chunk0 = new TextEncoder().encode('chunk-zero-authentic-data');
  const chunk1 = new TextEncoder().encode('chunk-one-authentic-data');
  const hashes = [sha256(chunk0), sha256(chunk1)];

  it('offloads sender immediately once Peer 1 verifies a chunk and opts in to share', () => {
    const swarm = new SwarmRoomCoordinator({
      senderId: 'sender_0',
      chunkHashesHex: hashes,
    });

    swarm.registerPeer('peer_1', true); // opted-in
    swarm.registerPeer('peer_2', false); // not opted-in

    // Initially nobody has chunk0 -> Peer 1 gets chunk0 from Sender.
    const a1 = swarm.pickNextAssignment('peer_1');
    expect(a1).toEqual({ chunkIndex: 0, sourcePeerId: 'sender_0', fromSender: true });

    // Peer 1 verifies chunk0 -> Peer 2 immediately gets chunk0 from Peer 1 (NOT Sender!).
    swarm.verifyAndRecordChunk('peer_1', 'sender_0', 0, chunk0);
    const a2 = swarm.pickNextAssignment('peer_2');
    expect(a2).toEqual({ chunkIndex: 0, sourcePeerId: 'peer_1', fromSender: false });

    // If Peer 1 opts out, Peer 2 falls back to Sender cleanly.
    swarm.setPeerOptIn('peer_1', false);
    const a3 = swarm.pickNextAssignment('peer_2');
    expect(a3).toEqual({ chunkIndex: 0, sourcePeerId: 'sender_0', fromSender: true });
  });

  it('rejects forged chunks from a malicious authorized insider and bans the offender', () => {
    const swarm = new SwarmRoomCoordinator({
      senderId: 'sender_0',
      chunkHashesHex: hashes,
    });

    swarm.registerPeer('peer_evil', true);
    swarm.registerPeer('peer_honest', true);

    const forged = new TextEncoder().encode('FORGED-MALICIOUS-PAYLOAD');
    expect(() =>
      swarm.verifyAndRecordChunk('peer_honest', 'peer_evil', 0, forged),
    ).toThrow(SwarmIntegrityError);

    expect(swarm.getPeerSnapshot('peer_evil')?.banned).toBe(true);
    expect(swarm.getPeerSnapshot('peer_evil')?.optInShare).toBe(false);
    expect(swarm.getPeerSnapshot('peer_honest')?.verifiedChunks.has(0)).toBe(false);
  });

  it('stops sharing immediately when a peer is revoked', () => {
    const swarm = new SwarmRoomCoordinator({
      senderId: 'sender_0',
      chunkHashesHex: hashes,
    });

    swarm.registerPeer('peer_1', true);
    swarm.registerPeer('peer_2', false);
    swarm.verifyAndRecordChunk('peer_1', 'sender_0', 0, chunk0);

    swarm.revokePeer('peer_1');
    expect(swarm.pickNextAssignment('peer_2')).toEqual({
      chunkIndex: 0,
      sourcePeerId: 'sender_0',
      fromSender: true,
    });
  });
});
