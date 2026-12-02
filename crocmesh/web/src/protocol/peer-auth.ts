export interface M2Invite {
  readonly roomId: string;
  readonly admissionToken: string;
  readonly bootstrapSecret: string;
}

export interface HandshakeTranscriptInput {
  readonly roomId: string;
  readonly senderId: string;
  readonly peerId: string;
  readonly epoch: number;
  readonly senderDtlsFingerprint: string;
  readonly peerDtlsFingerprint: string;
  readonly senderNonceHex: string;
  readonly peerNonceHex: string;
}

export interface DerivedSessionKeys {
  readonly authConfirmKey: Uint8Array;
  readonly senderToPeerKey: Uint8Array;
  readonly peerToSenderKey: Uint8Array;
  readonly controlKey: Uint8Array;
  readonly transcriptSalt: Uint8Array;
}

const OPAQUE_TOKEN_PATTERN = /^[a-zA-Z0-9._-]{16,128}$/;

function validateOpaque(value: string, field: string): string {
  const trimmed = value.trim();
  if (!OPAQUE_TOKEN_PATTERN.test(trimmed)) {
    throw new Error(`Invalid M2 invite ${field}`);
  }
  return trimmed;
}

/**
 * Builds an M2 invitation URL with room, admission token, and bootstrap secret
 * placed strictly in the URL fragment (`#room=...&join=...&secret=...`).
 */
export function buildM2InviteUrl(baseUrl: string, invite: M2Invite): string {
  const room = validateOpaque(invite.roomId, 'roomId');
  const join = validateOpaque(invite.admissionToken, 'admissionToken');
  const secret = validateOpaque(invite.bootstrapSecret, 'bootstrapSecret');

  const url = new URL(baseUrl);
  url.searchParams.delete('room');
  url.searchParams.delete('join');
  url.searchParams.delete('secret');
  url.hash = `room=${encodeURIComponent(room)}&join=${encodeURIComponent(join)}&secret=${encodeURIComponent(secret)}`;
  return url.toString();
}

export function parseM2FragmentInvite(hash: string): M2Invite | null {
  if (!hash || hash === '#') return null;
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const room = params.get('room');
  const join = params.get('join');
  const secret = params.get('secret');
  if (!room && !join && !secret) return null;
  if (!room || !join || !secret) {
    throw new Error('Incomplete M2 invite fragment');
  }
  return {
    roomId: validateOpaque(room, 'roomId'),
    admissionToken: validateOpaque(join, 'admissionToken'),
    bootstrapSecret: validateOpaque(secret, 'bootstrapSecret'),
  };
}

export function consumeM2InviteFromLocation(
  win: Pick<Window, 'location' | 'history'> = window,
): M2Invite | null {
  const parsed = parseM2FragmentInvite(win.location.hash);
  if (parsed && typeof win.history?.replaceState === 'function') {
    win.history.replaceState(null, '', `${win.location.pathname}${win.location.search}`);
  }
  return parsed;
}

export function buildCanonicalTranscript(input: HandshakeTranscriptInput): Uint8Array {
  const canonical = [
    'crocmesh/1',
    input.roomId,
    input.senderId,
    input.peerId,
    String(input.epoch),
    input.senderDtlsFingerprint,
    input.peerDtlsFingerprint,
    input.senderNonceHex,
    input.peerNonceHex,
  ].join('|');
  return new TextEncoder().encode(canonical);
}

async function hkdfExpand(
  ikmBytes: Uint8Array,
  salt: Uint8Array,
  infoLabel: string,
  lengthBytes = 32,
): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const baseKey = await subtle.importKey('raw', ikmBytes.slice(), 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: salt.slice(),
      info: new TextEncoder().encode(infoLabel),
    },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

export async function deriveSessionKeys(
  ikm: Uint8Array,
  transcript: HandshakeTranscriptInput,
): Promise<DerivedSessionKeys> {
  if (ikm.byteLength < 16) {
    throw new Error('IKM must be at least 16 bytes');
  }
  const transcriptBytes = buildCanonicalTranscript(transcript);
  const saltBuf = await globalThis.crypto.subtle.digest('SHA-256', transcriptBytes.slice());
  const transcriptSalt = new Uint8Array(saltBuf);

  const [authConfirmKey, senderToPeerKey, peerToSenderKey, controlKey] = await Promise.all([
    hkdfExpand(ikm, transcriptSalt, 'crocmesh/1/auth-confirm', 32),
    hkdfExpand(ikm, transcriptSalt, 'crocmesh/1/s2p-data', 32),
    hkdfExpand(ikm, transcriptSalt, 'crocmesh/1/p2s-data', 32),
    hkdfExpand(ikm, transcriptSalt, 'crocmesh/1/control', 32),
  ]);

  return {
    authConfirmKey,
    senderToPeerKey,
    peerToSenderKey,
    controlKey,
    transcriptSalt,
  };
}

export async function computeAuthConfirmTag(
  authConfirmKey: Uint8Array,
  role: 'sender' | 'peer',
): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const hmacKey = await subtle.importKey(
    'raw',
    authConfirmKey.slice(),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await subtle.sign(
    'HMAC',
    hmacKey,
    new TextEncoder().encode(`crocmesh/1/confirm/${role}`),
  );
  return new Uint8Array(sig);
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function verifyAuthConfirmTag(
  authConfirmKey: Uint8Array,
  expectedRole: 'sender' | 'peer',
  receivedTag: Uint8Array,
): Promise<boolean> {
  const expected = await computeAuthConfirmTag(authConfirmKey, expectedRole);
  return constantTimeEqual(expected, receivedTag);
}
