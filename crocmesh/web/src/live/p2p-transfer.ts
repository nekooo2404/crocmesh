import {
  bytesToHex,
  FilePreparationCache,
  IncrementalSha256,
} from '../cache/file-preparation-cache';
import {
  CROCMESH_PROTOCOL_VERSION,
  FrameType,
  openChunkFrame,
  sealChunkFrame,
} from '../protocol/chunk-protocol';
import {
  buildM2InviteUrl,
  computeAuthConfirmTag,
  deriveSessionKeys,
  parseM2FragmentInvite,
  verifyAuthConfirmTag,
  type M2Invite,
} from '../protocol/peer-auth';
import {
  createGuardedBlobSink,
  sanitizeReceiveFileName,
  type ReceiveStreamSink,
} from '../storage/receive-storage';
import {
  WebRTCTransportAdapter,
  type DataChannelLike,
} from '../transport/webrtc-transport';

const FRAME_SLICE_BYTES = 16 * 1024;
const POLL_INTERVAL_MS = 1000;

export interface LivePeerProgress {
  readonly peerId: string;
  readonly label: string;
  readonly state:
    | 'connecting'
    | 'authenticating'
    | 'transferring'
    | 'verifying'
    | 'completed'
    | 'failed'
    | 'cancelled';
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
  readonly verified: boolean;
  readonly error?: string;
}

export interface LiveReceiveProgress {
  readonly state:
    | 'joining'
    | 'waiting_approval'
    | 'connecting'
    | 'authenticating'
    | 'receiving'
    | 'verifying'
    | 'completed'
    | 'failed'
    | 'cancelled';
  readonly fileName?: string;
  readonly bytesReceived: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
  readonly verified: boolean;
  readonly error?: string;
}

interface WireManifestFile {
  name: string;
  size: number;
  sha256Hex: string;
}

interface WireManifest {
  files: WireManifestFile[];
  totalBytes: number;
}

interface SignalEnvelope {
  v: number;
  type: string;
  roomId?: string;
  from?: string;
  to: string;
  epoch: number;
  seq: number;
  payload: unknown;
}

function randomHex(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function apiJson<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  const resp = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error ?? `HTTP ${resp.status}`);
  }
  return data;
}

async function fetchIceServers(signal?: AbortSignal): Promise<RTCIceServer[]> {
  try {
    const res = await apiJson<{ iceServers: RTCIceServer[] }>('/api/v1/ice-config', { signal });
    if (Array.isArray(res.iceServers) && res.iceServers.length > 0) {
      return res.iceServers;
    }
  } catch {
    // Fallback to standard public STUN if endpoint unavailable.
  }
  return [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
}

export function parseInviteInput(rawInput: string): M2Invite {
  const trimmed = rawInput.trim();
  if (!trimmed) throw new Error('Empty invite');

  let hash = trimmed;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    hash = new URL(trimmed).hash;
  } else if (!trimmed.startsWith('#') && trimmed.includes('room=')) {
    hash = `#${trimmed}`;
  }

  const parsed = parseM2FragmentInvite(hash);
  if (!parsed) throw new Error('Invalid M2 invite link');
  return parsed;
}

export interface LiveSenderRoom {
  readonly roomId: string;
  readonly inviteUrl: string;
  stop(): void;
}

/**
 * Starts a live WebRTC P2P sender room:
 * - Prepares SHA-256 digests via bounded streaming (`FilePreparationCache`).
 * - Creates signaling room, auto-approves joining phones/PCs, runs HKDF-SHA-256 auth-confirm,
 *   and streams AES-256-GCM encrypted slices with `bufferedAmount` backpressure.
 */
export async function startLiveP2PSender(params: {
  files: File[];
  baseUrl: string;
  onPeerUpdate: (peer: LivePeerProgress) => void;
  onError?: (message: string) => void;
}): Promise<LiveSenderRoom> {
  if (params.files.length === 0) {
    throw new Error('Select at least one file');
  }

  const controller = new AbortController();
  const { signal } = controller;
  const cache = new FilePreparationCache();

  const preparedFiles: WireManifestFile[] = [];
  let totalBytes = 0;
  for (const file of params.files) {
    const prep = await cache.prepare(file, signal);
    preparedFiles.push({
      name: sanitizeReceiveFileName(file.name),
      size: file.size,
      sha256Hex: prep.digestHex,
    });
    totalBytes += file.size;
  }

  const admissionToken = randomHex(16);
  const bootstrapSecret = randomHex(16);

  const created = await apiJson<{
    roomId: string;
    senderId: string;
    token: string;
  }>('/api/v1/signaling/rooms', {
    method: 'POST',
    body: { admissionToken, maxPeers: 10, ttlSeconds: 1800 },
    signal,
  });

  const inviteUrl = buildM2InviteUrl(params.baseUrl, {
    roomId: created.roomId,
    admissionToken,
    bootstrapSecret,
  });

  const iceServers = await fetchIceServers(signal);
  const peerConnections = new Map<string, RTCPeerConnection>();
  const peerSeq = new Map<string, number>();
  const startedPeers = new Set<string>();

  const nextSeq = (peerId: string): number => {
    const seq = (peerSeq.get(peerId) ?? 0) + 1;
    peerSeq.set(peerId, seq);
    return seq;
  };

  const sendSignal = async (to: string, type: string, payload: unknown) => {
    await apiJson(`/api/v1/signaling/rooms/${created.roomId}/signal`, {
      method: 'POST',
      token: created.token,
      body: { v: 1, type, to, epoch: 1, seq: nextSeq(to), payload },
      signal,
    });
  };

  const connectToPeer = async (peerId: string, label: string) => {
    const emit = (patch: Partial<LivePeerProgress>) => {
      params.onPeerUpdate({
        peerId,
        label,
        state: 'connecting',
        bytesTransferred: 0,
        totalBytes,
        bytesPerSecond: 0,
        verified: false,
        ...patch,
      });
    };

    emit({ state: 'connecting' });
    const pc = new RTCPeerConnection({ iceServers });
    peerConnections.set(peerId, pc);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        void sendSignal(peerId, 'ice', ev.candidate.toJSON()).catch(() => {});
      }
    };

    const dc = pc.createDataChannel('crocmesh-v1', { ordered: true });
    const transport = new WebRTCTransportAdapter(dc as unknown as DataChannelLike, {
      maxMessageSize: 32 * 1024,
    });

    const authPromise = new Promise<void>((resolveAuth, rejectAuth) => {
      const senderNonce = randomHex(16);
      let resolved = false;
      const timer = setTimeout(() => {
        if (!resolved) rejectAuth(new Error('Peer auth timeout'));
      }, 25000);

      const unsubscribe = transport.onMessage(async (frame) => {
        try {
          const text = new TextDecoder().decode(frame);
          const msg = JSON.parse(text) as {
            kind?: string;
            peerNonce?: string;
            tagHex?: string;
          };
          if (msg.kind === 'auth-confirm' && msg.peerNonce && msg.tagHex) {
            const ikm = new TextEncoder().encode(bootstrapSecret);
            const keys = await deriveSessionKeys(ikm, {
              roomId: created.roomId,
              senderId: created.senderId,
              peerId,
              epoch: 1,
              senderDtlsFingerprint: 'webrtc-dtls',
              peerDtlsFingerprint: 'webrtc-dtls',
              senderNonceHex: senderNonce,
              peerNonceHex: msg.peerNonce,
            });
            const tagBytes = new Uint8Array(
              msg.tagHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)),
            );
            const valid = await verifyAuthConfirmTag(keys.authConfirmKey, 'peer', tagBytes);
            if (!valid) {
              throw new Error('AUTH_FAILED: invalid peer confirmation tag');
            }

            const senderTag = await computeAuthConfirmTag(keys.authConfirmKey, 'sender');
            await transport.sendFrame(
              new TextEncoder().encode(
                JSON.stringify({ kind: 'auth-ok', tagHex: bytesToHex(senderTag) }),
              ),
              signal,
            );

            resolved = true;
            clearTimeout(timer);
            unsubscribe();

            // Stream encrypted manifest + files.
            emit({ state: 'transferring', bytesTransferred: 0 });
            const manifestBytes = new TextEncoder().encode(
              JSON.stringify({ files: preparedFiles, totalBytes } satisfies WireManifest),
            );
            const manifestFrame = await sealChunkFrame(
              keys.controlKey,
              {
                version: CROCMESH_PROTOCOL_VERSION,
                type: FrameType.MANIFEST,
                epoch: 1,
                fileIndex: 0,
                chunkIndex: 0,
                frameOffset: 0,
              },
              manifestBytes,
            );
            await transport.sendFrame(manifestFrame, signal);

            const startTs = performance.now();
            let sentTotal = 0;
            let globalChunkSeq = 1;

            for (let fileIdx = 0; fileIdx < params.files.length; fileIdx += 1) {
              const file = params.files[fileIdx];
              let offset = 0;
              while (offset < file.size) {
                const end = Math.min(offset + FRAME_SLICE_BYTES, file.size);
                const sliceBuf = new Uint8Array(await file.slice(offset, end).arrayBuffer());
                const dataFrame = await sealChunkFrame(
                  keys.senderToPeerKey,
                  {
                    version: CROCMESH_PROTOCOL_VERSION,
                    type: FrameType.DATA,
                    epoch: 1,
                    fileIndex: fileIdx,
                    chunkIndex: globalChunkSeq,
                    frameOffset: offset,
                  },
                  sliceBuf,
                );
                await transport.sendFrame(dataFrame, signal);
                offset = end;
                sentTotal += sliceBuf.byteLength;
                globalChunkSeq += 1;

                const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
                emit({
                  state: 'transferring',
                  bytesTransferred: sentTotal,
                  bytesPerSecond: Math.round(sentTotal / elapsedSec),
                });
              }
            }

            emit({ state: 'verifying', bytesTransferred: totalBytes });
            const completeFrame = await sealChunkFrame(
              keys.controlKey,
              {
                version: CROCMESH_PROTOCOL_VERSION,
                type: FrameType.COMPLETE,
                epoch: 1,
                fileIndex: 0,
                chunkIndex: 999999,
                frameOffset: 0,
              },
              new Uint8Array(0),
            );
            await transport.sendFrame(completeFrame, signal);

            // Wait for receiver SHA-256 verification ACK.
            await new Promise<void>((resolveAck, rejectAck) => {
              const ackTimer = setTimeout(() => rejectAck(new Error('Verification ACK timeout')), 20000);
              const unsubAck = transport.onMessage(async (ackFrame) => {
                try {
                  const opened = await openChunkFrame(keys.controlKey, ackFrame);
                  if (opened.header.type === FrameType.CHUNK_ACK) {
                    clearTimeout(ackTimer);
                    unsubAck();
                    resolveAck();
                  }
                } catch {
                  // Ignore non-control frames.
                }
              });
            });

            emit({
              state: 'completed',
              bytesTransferred: totalBytes,
              verified: true,
            });
            resolveAuth();
          }
        } catch (err) {
          resolved = true;
          clearTimeout(timer);
          unsubscribe();
          rejectAuth(err);
        }
      });

      dc.onopen = () => {
        emit({ state: 'authenticating' });
        void transport
          .sendFrame(
            new TextEncoder().encode(JSON.stringify({ kind: 'auth-init', senderNonce })),
            signal,
          )
          .catch(rejectAuth);
      };
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sendSignal(peerId, 'offer', { type: offer.type, sdp: offer.sdp });

    authPromise.catch((err: unknown) => {
      emit({
        state: 'failed',
        error: err instanceof Error ? err.message : String(err),
      });
      transport.close();
      pc.close();
    });
  };

  // Background poll loop for new peers and incoming answer/ICE signals.
  void (async () => {
    try {
      while (!signal.aborted) {
        const { peers } = await apiJson<{
          peers: Array<{ peerId: string; label: string; status: string }>;
        }>(`/api/v1/signaling/rooms/${created.roomId}/peers`, {
          token: created.token,
          signal,
        });

        for (const p of peers) {
          if (p.status === 'pending') {
            await apiJson(`/api/v1/signaling/rooms/${created.roomId}/approve`, {
              method: 'POST',
              token: created.token,
              body: { peerId: p.peerId },
              signal,
            });
          }
          if (!startedPeers.has(p.peerId) && p.status !== 'rejected') {
            startedPeers.add(p.peerId);
            void connectToPeer(p.peerId, p.label || p.peerId);
          }
        }

        const { signals } = await apiJson<{ signals: SignalEnvelope[] }>(
          `/api/v1/signaling/rooms/${created.roomId}/signals`,
          { token: created.token, signal },
        );

        for (const sig of signals) {
          const pc = sig.from ? peerConnections.get(sig.from) : undefined;
          if (!pc) continue;
          if (sig.type === 'answer') {
            await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
          } else if (sig.type === 'ice') {
            await pc.addIceCandidate(new RTCIceCandidate(sig.payload as RTCIceCandidateInit));
          }
        }

        await sleep(POLL_INTERVAL_MS, signal);
      }
    } catch (err) {
      if (!signal.aborted) {
        params.onError?.(err instanceof Error ? err.message : String(err));
      }
    }
  })();

  return {
    roomId: created.roomId,
    inviteUrl,
    stop() {
      controller.abort();
      for (const pc of peerConnections.values()) {
        pc.close();
      }
      peerConnections.clear();
      void apiJson(`/api/v1/signaling/rooms/${created.roomId}/leave`, {
        method: 'POST',
        token: created.token,
      }).catch(() => {});
    },
  };
}

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

/**
 * Joins a live WebRTC P2P room from an M2 invite, verifies HKDF-SHA-256 auth-confirm,
 * decrypts AES-256-GCM frames, verifies full-file SHA-256, and downloads the verified file(s).
 */
export async function startLiveP2PReceiver(params: {
  invite: M2Invite;
  label?: string;
  onProgress: (progress: LiveReceiveProgress) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { invite, signal } = params;
  const emit = (patch: Partial<LiveReceiveProgress>) => {
    params.onProgress({
      state: 'joining',
      bytesReceived: 0,
      totalBytes: 0,
      bytesPerSecond: 0,
      verified: false,
      ...patch,
    });
  };

  emit({ state: 'joining' });
  const joined = await apiJson<{
    roomId: string;
    peerId: string;
    senderId: string;
    token: string;
    status: string;
  }>(`/api/v1/signaling/rooms/${invite.roomId}/join`, {
    method: 'POST',
    body: {
      admissionToken: invite.admissionToken,
      label: params.label ?? (navigator.userAgent.includes('Mobile') ? 'Phone' : 'Browser'),
    },
    signal,
  });

  emit({ state: 'waiting_approval' });
  const iceServers = await fetchIceServers(signal);
  const pc = new RTCPeerConnection({ iceServers });
  let seq = 0;

  const sendSignal = async (type: string, payload: unknown) => {
    seq += 1;
    await apiJson(`/api/v1/signaling/rooms/${invite.roomId}/signal`, {
      method: 'POST',
      token: joined.token,
      body: { v: 1, type, to: joined.senderId, epoch: 1, seq, payload },
      signal,
    });
  };

  pc.onicecandidate = (ev) => {
    if (ev.candidate) {
      void sendSignal('ice', ev.candidate.toJSON()).catch(() => {});
    }
  };

  const transferDone = new Promise<void>((resolveDone, rejectDone) => {
    pc.ondatachannel = (ev) => {
      emit({ state: 'authenticating' });
      const transport = new WebRTCTransportAdapter(ev.channel as unknown as DataChannelLike, {
        maxMessageSize: 32 * 1024,
      });

      const peerNonce = randomHex(16);
      let keysPromise: ReturnType<typeof deriveSessionKeys> | null = null;
      let authenticated = false;
      let manifest: WireManifest | null = null;
      const sinks: ReceiveStreamSink[] = [];
      const hashers: IncrementalSha256[] = [];
      let receivedTotal = 0;
      const startTs = performance.now();

      transport.onMessage(async (frame) => {
        try {
          if (!authenticated) {
            const msg = JSON.parse(new TextDecoder().decode(frame)) as {
              kind?: string;
              senderNonce?: string;
              tagHex?: string;
            };
            if (msg.kind === 'auth-init' && msg.senderNonce) {
              const ikm = new TextEncoder().encode(invite.bootstrapSecret);
              keysPromise = deriveSessionKeys(ikm, {
                roomId: invite.roomId,
                senderId: joined.senderId,
                peerId: joined.peerId,
                epoch: 1,
                senderDtlsFingerprint: 'webrtc-dtls',
                peerDtlsFingerprint: 'webrtc-dtls',
                senderNonceHex: msg.senderNonce,
                peerNonceHex: peerNonce,
              });
              const keys = await keysPromise;
              const peerTag = await computeAuthConfirmTag(keys.authConfirmKey, 'peer');
              await transport.sendFrame(
                new TextEncoder().encode(
                  JSON.stringify({
                    kind: 'auth-confirm',
                    peerNonce,
                    tagHex: bytesToHex(peerTag),
                  }),
                ),
                signal,
              );
              return;
            }
            if (msg.kind === 'auth-ok' && msg.tagHex && keysPromise) {
              const keys = await keysPromise;
              const tagBytes = new Uint8Array(
                msg.tagHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)),
              );
              const ok = await verifyAuthConfirmTag(keys.authConfirmKey, 'sender', tagBytes);
              if (!ok) {
                throw new Error('AUTH_FAILED: sender tag mismatch');
              }
              authenticated = true;
              emit({ state: 'receiving' });
              return;
            }
            return;
          }

          const keys = await keysPromise!;
          // First byte version check + try controlKey vs senderToPeerKey by frame type (byte 1).
          const frameType = frame[1];
          const isData = frameType === FrameType.DATA;
          const opened = await openChunkFrame(
            isData ? keys.senderToPeerKey : keys.controlKey,
            frame,
          );

          if (opened.header.type === FrameType.MANIFEST) {
            manifest = JSON.parse(new TextDecoder().decode(opened.plaintext)) as WireManifest;
            for (const f of manifest.files) {
              const safeName = sanitizeReceiveFileName(f.name);
              sinks.push(createGuardedBlobSink({ fileName: safeName, expectedSize: f.size }));
              hashers.push(new IncrementalSha256());
            }
            emit({
              state: 'receiving',
              fileName: manifest.files[0]?.name,
              bytesReceived: 0,
              totalBytes: manifest.totalBytes,
            });
            return;
          }

          if (opened.header.type === FrameType.DATA && manifest) {
            const idx = opened.header.fileIndex;
            const sink = sinks[idx];
            const hasher = hashers[idx];
            if (!sink || !hasher) throw new Error('Invalid fileIndex in DATA frame');
            await sink.writeChunk(opened.plaintext);
            hasher.update(opened.plaintext);
            receivedTotal += opened.plaintext.byteLength;
            const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
            emit({
              state: 'receiving',
              fileName: manifest.files[idx]?.name,
              bytesReceived: receivedTotal,
              totalBytes: manifest.totalBytes,
              bytesPerSecond: Math.round(receivedTotal / elapsedSec),
            });
            return;
          }

          if (opened.header.type === FrameType.COMPLETE && manifest) {
            emit({
              state: 'verifying',
              fileName: manifest.files[0]?.name,
              bytesReceived: receivedTotal,
              totalBytes: manifest.totalBytes,
            });

            for (let i = 0; i < manifest.files.length; i += 1) {
              const actualHash = bytesToHex(hashers[i].digest());
              if (actualHash !== manifest.files[i].sha256Hex) {
                throw new Error(`INTEGRITY_FAILED: SHA-256 mismatch for ${manifest.files[i].name}`);
              }
              const finalized = await sinks[i].finalize();
              if (finalized.blob) {
                triggerBrowserDownload(finalized.blob, sinks[i].fileName);
              }
            }

            const ackFrame = await sealChunkFrame(
              keys.controlKey,
              {
                version: CROCMESH_PROTOCOL_VERSION,
                type: FrameType.CHUNK_ACK,
                epoch: 1,
                fileIndex: 0,
                chunkIndex: 999999,
                frameOffset: 0,
              },
              new Uint8Array(0),
            );
            await transport.sendFrame(ackFrame, signal);

            emit({
              state: 'completed',
              fileName: manifest.files[0]?.name,
              bytesReceived: manifest.totalBytes,
              totalBytes: manifest.totalBytes,
              verified: true,
            });
            transport.close();
            pc.close();
            resolveDone();
          }
        } catch (err) {
          for (const s of sinks) {
            void s.abort().catch(() => {});
          }
          transport.close();
          pc.close();
          rejectDone(err);
        }
      });
    };
  });

  // Poll signaling until approved and offer/ICE received.
  const pollLoop = (async () => {
    while (!signal?.aborted && pc.connectionState !== 'connected' && pc.connectionState !== 'closed') {
      try {
        const { signals } = await apiJson<{ signals: SignalEnvelope[] }>(
          `/api/v1/signaling/rooms/${invite.roomId}/signals`,
          { token: joined.token, signal },
        );
        for (const sig of signals) {
          if (sig.type === 'offer') {
            emit({ state: 'connecting' });
            await pc.setRemoteDescription(new RTCSessionDescription(sig.payload as RTCSessionDescriptionInit));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendSignal('answer', { type: answer.type, sdp: answer.sdp });
          } else if (sig.type === 'ice') {
            await pc.addIceCandidate(new RTCIceCandidate(sig.payload as RTCIceCandidateInit));
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg !== 'PEER_NOT_APPROVED') {
          throw err;
        }
      }
      await sleep(POLL_INTERVAL_MS, signal);
    }
  })();

  await Promise.race([
    transferDone,
    pollLoop.then(() => transferDone),
  ]);
}
