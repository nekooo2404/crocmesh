import { bytesToHex, IncrementalSha256 } from '../cache/file-preparation-cache';

export interface SwarmPeerRecord {
  readonly peerId: string;
  readonly authorized: boolean;
  optInShare: boolean;
  banned: boolean;
  readonly verifiedChunks: Set<number>;
  activeUploads: number;
}

export interface ChunkAssignment {
  readonly chunkIndex: number;
  readonly sourcePeerId: string; // either an opted-in peerId or senderId
  readonly fromSender: boolean;
}

export class SwarmIntegrityError extends Error {
  readonly code: 'FORGED_CHUNK' | 'UNAUTHORIZED_PEER' | 'INVALID_CHUNK_INDEX';

  constructor(
    code: 'FORGED_CHUNK' | 'UNAUTHORIZED_PEER' | 'INVALID_CHUNK_INDEX',
    message: string,
  ) {
    super(message);
    this.name = 'SwarmIntegrityError';
    this.code = code;
  }
}

export interface SwarmCoordinatorOptions {
  readonly senderId: string;
  readonly chunkHashesHex: readonly string[];
  readonly maxPeerDegree?: number;
  readonly maxUploadsPerPeer?: number;
}

/**
 * Private-room Chunk-level Swarm coordinator (M4: TASK-402, TASK-403, TASK-404).
 * - Authorized room members only (no public DHT).
 * - Explicit opt-in sharing per peer (share verified chunks immediately during/after download).
 * - Rarest-first chunk scheduling with bounded peer degree and upload fairness.
 * - Sender-authenticated SHA-256 verification rejects forged chunks even from malicious insiders.
 */
export class SwarmRoomCoordinator {
  readonly senderId: string;
  readonly totalChunks: number;
  readonly maxPeerDegree: number;
  readonly maxUploadsPerPeer: number;

  private readonly chunkHashesHex: readonly string[];
  private readonly peers = new Map<string, SwarmPeerRecord>();

  constructor(options: SwarmCoordinatorOptions) {
    this.senderId = options.senderId;
    this.chunkHashesHex = Object.freeze([...options.chunkHashesHex]);
    this.totalChunks = this.chunkHashesHex.length;
    this.maxPeerDegree = Math.max(1, options.maxPeerDegree ?? 4);
    this.maxUploadsPerPeer = Math.max(1, options.maxUploadsPerPeer ?? 2);
  }

  registerPeer(peerId: string, optInShare = false): void {
    if (peerId === this.senderId) return;
    this.peers.set(peerId, {
      peerId,
      authorized: true,
      optInShare,
      banned: false,
      verifiedChunks: new Set(),
      activeUploads: 0,
    });
  }

  setPeerOptIn(peerId: string, optInShare: boolean): void {
    const peer = this.peers.get(peerId);
    if (!peer) throw new SwarmIntegrityError('UNAUTHORIZED_PEER', `Unknown peer ${peerId}`);
    peer.optInShare = optInShare;
  }

  revokePeer(peerId: string): void {
    this.peers.delete(peerId);
  }

  /**
   * Verifies a received chunk against the sender-authenticated manifest SHA-256 digest.
   * Rejects forged/corrupt chunks even if sent by an authorized insider, and bans the offender.
   */
  verifyAndRecordChunk(
    receiverPeerId: string,
    sourcePeerId: string,
    chunkIndex: number,
    chunkBytes: Uint8Array,
  ): void {
    const receiver = this.peers.get(receiverPeerId);
    if (!receiver || !receiver.authorized) {
      throw new SwarmIntegrityError('UNAUTHORIZED_PEER', `Unauthorized receiver ${receiverPeerId}`);
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= this.totalChunks) {
      throw new SwarmIntegrityError('INVALID_CHUNK_INDEX', `Invalid chunk index ${chunkIndex}`);
    }

    const hasher = new IncrementalSha256();
    hasher.update(chunkBytes);
    const actualHex = bytesToHex(hasher.digest());
    const expectedHex = this.chunkHashesHex[chunkIndex];

    if (actualHex !== expectedHex) {
      const offender = this.peers.get(sourcePeerId);
      if (offender) {
        offender.banned = true;
        offender.optInShare = false;
      }
      throw new SwarmIntegrityError(
        'FORGED_CHUNK',
        `Chunk ${chunkIndex} from ${sourcePeerId} failed sender-authenticated SHA-256 verification`,
      );
    }

    receiver.verifiedChunks.add(chunkIndex);
  }

  /**
   * Selects the next missing chunk for `requesterPeerId` using rarest-first priority
   * across opted-in authorized peers (bounded by maxPeerDegree & maxUploadsPerPeer),
   * falling back to the Sender when no eligible peer holds the chunk.
   */
  pickNextAssignment(
    requesterPeerId: string,
    inFlightChunks: ReadonlySet<number> = new Set(),
  ): ChunkAssignment | null {
    const requester = this.peers.get(requesterPeerId);
    if (!requester || !requester.authorized || requester.banned) return null;

    // Eligible peer seeders (bounded degree).
    const eligiblePeers: SwarmPeerRecord[] = [];
    for (const peer of this.peers.values()) {
      if (
        peer.peerId !== requesterPeerId &&
        peer.authorized &&
        peer.optInShare &&
        !peer.banned &&
        peer.activeUploads < this.maxUploadsPerPeer
      ) {
        eligiblePeers.push(peer);
      }
    }
    const boundedPeers = eligiblePeers.slice(0, this.maxPeerDegree);

    const missing: Array<{ chunkIndex: number; holders: SwarmPeerRecord[] }> = [];
    for (let idx = 0; idx < this.totalChunks; idx += 1) {
      if (requester.verifiedChunks.has(idx) || inFlightChunks.has(idx)) continue;
      const holders = boundedPeers.filter((p) => p.verifiedChunks.has(idx));
      missing.push({ chunkIndex: idx, holders });
    }

    if (missing.length === 0) return null;

    // Prefer chunks available from peers first (offloading sender!), rarest among peers first.
    const peerBacked = missing.filter((m) => m.holders.length > 0);
    if (peerBacked.length > 0) {
      peerBacked.sort((a, b) => a.holders.length - b.holders.length || a.chunkIndex - b.chunkIndex);
      const chosen = peerBacked[0];
      chosen.holders.sort((a, b) => a.activeUploads - b.activeUploads);
      return {
        chunkIndex: chosen.chunkIndex,
        sourcePeerId: chosen.holders[0].peerId,
        fromSender: false,
      };
    }

    // No opted-in peer has any missing chunk yet -> fetch from Sender.
    return {
      chunkIndex: missing[0].chunkIndex,
      sourcePeerId: this.senderId,
      fromSender: true,
    };
  }

  getPeerSnapshot(peerId: string): SwarmPeerRecord | undefined {
    return this.peers.get(peerId);
  }
}
