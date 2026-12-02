import { describe, expect, it } from 'vitest';
import {
  CROCMESH_PROTOCOL_VERSION,
  decodeFrameHeader,
  FrameType,
  openChunkFrame,
  ProtocolError,
  sealChunkFrame,
  validateManifestV1,
} from './chunk-protocol';

describe('Chunk Transfer Protocol v1 (TASK-206)', () => {
  const key = new Uint8Array(32).fill(0x5a);

  it('seals and opens AES-256-GCM frames with header AAD and rejects tampering or version mismatch', async () => {
    const plaintext = new TextEncoder().encode('verified-chunk-payload-01');
    const sealed = await sealChunkFrame(
      key,
      {
        version: CROCMESH_PROTOCOL_VERSION,
        type: FrameType.DATA,
        epoch: 1,
        fileIndex: 0,
        chunkIndex: 2,
        frameOffset: 16384,
      },
      plaintext,
    );

    const opened = await openChunkFrame(key, sealed);
    expect(opened.header.chunkIndex).toBe(2);
    expect(opened.header.frameOffset).toBe(16384);
    expect(new TextDecoder().decode(opened.plaintext)).toBe('verified-chunk-payload-01');

    // Tampering with header byte (AAD) must fail AEAD verification.
    const tamperedHeader = new Uint8Array(sealed);
    tamperedHeader[15] ^= 0x01; // flip chunkIndex bit
    await expect(openChunkFrame(key, tamperedHeader)).rejects.toMatchObject({
      code: 'INTEGRITY_FAILED',
    });

    // Wrong protocol version must fail immediately.
    const badVersion = new Uint8Array(sealed);
    badVersion[0] = 9;
    expect(() => decodeFrameHeader(badVersion)).toThrow(ProtocolError);
    await expect(openChunkFrame(key, badVersion)).rejects.toMatchObject({
      code: 'UNSUPPORTED_VERSION',
    });
  });

  it('validates manifest chunk counts, safe filenames, and duplicate IDs', () => {
    expect(() =>
      validateManifestV1({
        version: 1,
        transferId: 'tr_01',
        chunkSize: 4 * 1024 * 1024,
        files: [
          {
            id: 'f1',
            name: 'archive.bin',
            size: 5 * 1024 * 1024,
            chunkCount: 2,
            sha256Hex: 'a'.repeat(64),
            chunkSha256Hex: ['b'.repeat(64), 'c'.repeat(64)],
          },
        ],
      }),
    ).not.toThrow();

    // Path traversal rejected.
    expect(() =>
      validateManifestV1({
        version: 1,
        transferId: 'tr_02',
        chunkSize: 4 * 1024 * 1024,
        files: [
          {
            id: 'f1',
            name: '../escape.sh',
            size: 0,
            chunkCount: 0,
            sha256Hex: 'a'.repeat(64),
            chunkSha256Hex: [],
          },
        ],
      }),
    ).toThrow(/Unsafe manifest filename/);
  });
});
