import { describe, expect, it, vi } from 'vitest';
import {
  buildM2InviteUrl,
  computeAuthConfirmTag,
  constantTimeEqual,
  consumeM2InviteFromLocation,
  deriveSessionKeys,
  verifyAuthConfirmTag,
  type HandshakeTranscriptInput,
} from './peer-auth';

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe('M2 Invite Admission & Peer Auth (TASK-203)', () => {
  const baseTranscript: HandshakeTranscriptInput = {
    roomId: 'room_vec01',
    senderId: 'sender_01',
    peerId: 'peer_01',
    epoch: 1,
    senderDtlsFingerprint: 'fp_s',
    peerDtlsFingerprint: 'fp_p',
    senderNonceHex: 'ns_01',
    peerNonceHex: 'np_01',
  };

  const vectorIkm = hexToBytes(
    '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
  );

  it('separates admission token and bootstrap secret in URL fragment and scrubs location', () => {
    const url = buildM2InviteUrl('https://crocmesh.example/?secret=leak', {
      roomId: 'room_1234567890abcdef',
      admissionToken: 'join_1234567890abcdef',
      bootstrapSecret: 'secr_1234567890abcdef',
    });

    const parsedUrl = new URL(url);
    expect(parsedUrl.searchParams.get('secret')).toBeNull();
    expect(parsedUrl.hash).toContain('room=room_1234567890abcdef');
    expect(parsedUrl.hash).toContain('join=join_1234567890abcdef');
    expect(parsedUrl.hash).toContain('secret=secr_1234567890abcdef');

    const replaceState = vi.fn();
    const invite = consumeM2InviteFromLocation({
      location: { pathname: '/', search: '', hash: parsedUrl.hash } as Location,
      history: { replaceState } as unknown as History,
    });
    expect(invite?.roomId).toBe('room_1234567890abcdef');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
  });

  it('derives domain-separated keys and verifies auth-confirm tags cleanly', async () => {
    const keys = await deriveSessionKeys(vectorIkm, baseTranscript);
    expect(constantTimeEqual(keys.authConfirmKey, keys.senderToPeerKey)).toBe(false);
    expect(constantTimeEqual(keys.senderToPeerKey, keys.peerToSenderKey)).toBe(false);
    expect(constantTimeEqual(keys.controlKey, keys.authConfirmKey)).toBe(false);

    const senderTag = await computeAuthConfirmTag(keys.authConfirmKey, 'sender');
    expect(await verifyAuthConfirmTag(keys.authConfirmKey, 'sender', senderTag)).toBe(true);
    // Role confusion must fail.
    expect(await verifyAuthConfirmTag(keys.authConfirmKey, 'peer', senderTag)).toBe(false);
  });

  it('rejects wrong bootstrap secret and MITM DTLS fingerprint tampering', async () => {
    const senderKeys = await deriveSessionKeys(vectorIkm, baseTranscript);
    const senderTag = await computeAuthConfirmTag(senderKeys.authConfirmKey, 'sender');

    // Wrong secret fails verification.
    const wrongIkm = new Uint8Array(vectorIkm);
    wrongIkm[0] ^= 0xff;
    const wrongKeys = await deriveSessionKeys(wrongIkm, baseTranscript);
    expect(await verifyAuthConfirmTag(wrongKeys.authConfirmKey, 'sender', senderTag)).toBe(false);

    // Signaling MITM substituting sender DTLS fingerprint fails verification.
    const mitmKeys = await deriveSessionKeys(vectorIkm, {
      ...baseTranscript,
      senderDtlsFingerprint: 'fp_MITM',
    });
    expect(await verifyAuthConfirmTag(mitmKeys.authConfirmKey, 'sender', senderTag)).toBe(false);
  });
});
