import { createHash, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Controlled Chunk-level Swarm benchmark + fault-injection simulation (TASK-406).
 * Compares Sender upload bytes in M1 Fan-out (N * S) vs M4 Chunk-level Swarm (1 -> 3, 5, 10)
 * while verifying SHA-256 integrity against a malicious insider and a disconnected peer.
 */
function simulateSwarm({ peerCount, chunkCount, chunkBytes, injectFaults = true }) {
  const start = performance.now();
  const chunks = Array.from({ length: chunkCount }, () => randomBytes(chunkBytes));
  const manifestHashes = chunks.map((c) => sha256Hex(c));

  const peers = Array.from({ length: peerCount }, (_, i) => ({
    id: `peer-${i + 1}`,
    optIn: true,
    banned: false,
    disconnected: false,
    verified: new Set(),
    uploadedBytes: 0,
    downloadedBytes: 0,
  }));

  // Optional fault injection: last peer drops temporarily, penultimate peer tries 1 forged chunk.
  let forgedRejections = 0;
  let injectedForgery = false;
  if (injectFaults && peerCount >= 3) {
    peers[peerCount - 1].disconnected = true;
  }

  let senderUploadedBytes = 0;
  const maxPeerDegree = 4;

  // Round-robin delivery simulation: each round, every connected peer pulls 1 missing chunk.
  let progress = true;
  while (progress) {
    progress = false;
    for (const peer of peers) {
      if (peer.disconnected || peer.verified.size >= chunkCount) continue;

      // Find eligible opted-in peer seeders (bounded degree).
      const eligibleSeeders = peers
        .filter((p) => p.id !== peer.id && !p.disconnected && p.optIn && !p.banned)
        .slice(0, maxPeerDegree);

      let chosenChunk = -1;
      let sourcePeer = null;

      // Prefer rarest verified chunk held by an opted-in peer (offloads sender).
      let bestHolderCount = Infinity;
      for (let idx = 0; idx < chunkCount; idx += 1) {
        if (peer.verified.has(idx)) continue;
        const holders = eligibleSeeders.filter((p) => p.verified.has(idx));
        if (holders.length > 0 && holders.length < bestHolderCount) {
          bestHolderCount = holders.length;
          chosenChunk = idx;
          sourcePeer = holders[0];
        }
      }

      if (chosenChunk === -1) {
        // Fallback to Sender for first missing chunk.
        for (let idx = 0; idx < chunkCount; idx += 1) {
          if (!peer.verified.has(idx)) {
            chosenChunk = idx;
            break;
          }
        }
      }

      if (chosenChunk === -1) continue;
      progress = true;

      let incomingBytes = chunks[chosenChunk];

      // Fault injection: malicious insider attempts to forge a chunk once.
      if (injectFaults && !injectedForgery && sourcePeer && sourcePeer.id === 'peer-1') {
        injectedForgery = true;
        incomingBytes = Buffer.from(incomingBytes);
        incomingBytes[0] ^= 0xff; // corrupt 1 byte
      }

      const actualHash = sha256Hex(incomingBytes);
      if (actualHash !== manifestHashes[chosenChunk]) {
        forgedRejections += 1;
        if (sourcePeer) {
          sourcePeer.banned = true;
          sourcePeer.optIn = false;
        }
        // Chunk NOT accepted; will be re-scheduled from honest peer or Sender next round.
        continue;
      }

      peer.verified.add(chosenChunk);
      peer.downloadedBytes += incomingBytes.byteLength;
      if (sourcePeer) {
        sourcePeer.uploadedBytes += incomingBytes.byteLength;
      } else {
        senderUploadedBytes += incomingBytes.byteLength;
      }
    }

    // Reconnect the temporarily disconnected peer halfway through to verify recovery without group crash.
    if (injectFaults && peerCount >= 3 && peers[peerCount - 1].disconnected) {
      if (peers[0].verified.size >= Math.floor(chunkCount / 2)) {
        peers[peerCount - 1].disconnected = false;
      }
    }
  }

  const allCompletedAndVerified = peers.every((p) => p.verified.size === chunkCount);
  const fileSizeBytes = chunkCount * chunkBytes;
  const fanoutSenderBytes = peerCount * fileSizeBytes;
  const senderReductionPct = Number(
    (((fanoutSenderBytes - senderUploadedBytes) / fanoutSenderBytes) * 100).toFixed(2),
  );
  const elapsedMs = Number((performance.now() - start).toFixed(2));

  return {
    peerCount,
    fileSizeMiB: Number((fileSizeBytes / (1024 * 1024)).toFixed(2)),
    fanoutSenderBytes,
    swarmSenderBytes: senderUploadedBytes,
    senderUploadReductionPct: senderReductionPct,
    forgedRejections,
    allCompletedAndVerified,
    elapsedMs,
  };
}

const chunkCount = 16;
const chunkBytes = 256 * 1024; // 16 * 256 KiB = 4 MiB real SHA-256 verified payload

const results = [3, 5, 10].map((peerCount) =>
  simulateSwarm({ peerCount, chunkCount, chunkBytes, injectFaults: true }),
);

console.log(
  JSON.stringify(
    {
      platform: `${process.platform}/${process.arch}`,
      nodeVersion: process.version,
      results,
    },
    null,
    2,
  ),
);

if (results.some((r) => !r.allCompletedAndVerified || r.forgedRejections < 1 || r.senderUploadReductionPct <= 0)) {
  process.exit(1);
}
