export const CROCMESH_PROTOCOL_VERSION = 1;
export const DEFAULT_LOGICAL_CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_FRAME_PAYLOAD_BYTES = 64 * 1024;
export const FRAME_HEADER_BYTES = 24;

export const FrameType = {
  MANIFEST: 1,
  ACCEPT: 2,
  REJECT: 3,
  REQUEST: 4,
  DATA: 5,
  CHUNK_ACK: 6,
  CHUNK_NACK: 7,
  COMPLETE: 8,
  CANCEL: 9,
  ERROR: 10,
} as const;

export type FrameTypeCode = (typeof FrameType)[keyof typeof FrameType];

export interface ChunkFrameHeader {
  readonly version: number;
  readonly type: FrameTypeCode;
  readonly epoch: number;
  readonly fileIndex: number;
  readonly chunkIndex: number;
  readonly frameOffset: number;
  readonly payloadLength: number;
}

export interface ManifestFileSpec {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly chunkCount: number;
  readonly sha256Hex: string;
  readonly chunkSha256Hex: readonly string[];
}

export interface TransferManifestV1 {
  readonly version: 1;
  readonly transferId: string;
  readonly chunkSize: number;
  readonly files: readonly ManifestFileSpec[];
}

export class ProtocolError extends Error {
  readonly code:
    | 'UNSUPPORTED_VERSION'
    | 'INVALID_FRAME'
    | 'INVALID_MANIFEST'
    | 'INTEGRITY_FAILED';

  constructor(
    code: 'UNSUPPORTED_VERSION' | 'INVALID_FRAME' | 'INVALID_MANIFEST' | 'INTEGRITY_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'ProtocolError';
    this.code = code;
  }
}

export function encodeFrameHeader(header: ChunkFrameHeader): Uint8Array {
  if (header.version !== CROCMESH_PROTOCOL_VERSION) {
    throw new ProtocolError('UNSUPPORTED_VERSION', `Unsupported version: ${header.version}`);
  }
  if (header.payloadLength < 0 || header.payloadLength > MAX_FRAME_PAYLOAD_BYTES) {
    throw new ProtocolError('INVALID_FRAME', `Payload length out of bounds: ${header.payloadLength}`);
  }

  const out = new Uint8Array(FRAME_HEADER_BYTES);
  const view = new DataView(out.buffer);
  view.setUint8(0, header.version);
  view.setUint8(1, header.type);
  view.setUint16(2, 0, false); // reserved
  view.setUint32(4, header.epoch >>> 0, false);
  view.setUint32(8, header.fileIndex >>> 0, false);
  view.setUint32(12, header.chunkIndex >>> 0, false);
  view.setUint32(16, header.frameOffset >>> 0, false);
  view.setUint32(20, header.payloadLength >>> 0, false);
  return out;
}

export function decodeFrameHeader(bytes: Uint8Array): ChunkFrameHeader {
  if (bytes.byteLength < FRAME_HEADER_BYTES) {
    throw new ProtocolError('INVALID_FRAME', 'Frame shorter than 24-byte header');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, FRAME_HEADER_BYTES);
  const version = view.getUint8(0);
  if (version !== CROCMESH_PROTOCOL_VERSION) {
    throw new ProtocolError('UNSUPPORTED_VERSION', `Unsupported protocol version ${version}`);
  }
  const type = view.getUint8(1) as FrameTypeCode;
  if (type < FrameType.MANIFEST || type > FrameType.ERROR) {
    throw new ProtocolError('INVALID_FRAME', `Unknown frame type ${type}`);
  }
  const payloadLength = view.getUint32(20, false);
  if (payloadLength > MAX_FRAME_PAYLOAD_BYTES) {
    throw new ProtocolError('INVALID_FRAME', `Payload length ${payloadLength} exceeds max`);
  }

  return {
    version,
    type,
    epoch: view.getUint32(4, false),
    fileIndex: view.getUint32(8, false),
    chunkIndex: view.getUint32(12, false),
    frameOffset: view.getUint32(16, false),
    payloadLength,
  };
}

/**
 * Derives a unique deterministic 96-bit AES-GCM nonce per (epoch, chunkIndex, frameOffset)
 * within a single direction-specific session key. Never reuse the same key + tuple.
 */
export function buildFrameNonce(epoch: number, chunkIndex: number, frameOffset: number): Uint8Array {
  const nonce = new Uint8Array(12);
  const view = new DataView(nonce.buffer);
  view.setUint32(0, epoch >>> 0, false);
  view.setUint32(4, chunkIndex >>> 0, false);
  view.setUint32(8, frameOffset >>> 0, false);
  return nonce;
}

export async function sealChunkFrame(
  keyBytes: Uint8Array,
  header: Omit<ChunkFrameHeader, 'payloadLength'>,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  if (plaintext.byteLength > MAX_FRAME_PAYLOAD_BYTES - 16) {
    throw new ProtocolError('INVALID_FRAME', 'Plaintext exceeds bounded frame size');
  }
  const ciphertextLength = plaintext.byteLength + 16; // AES-GCM 128-bit tag
  const fullHeader: ChunkFrameHeader = { ...header, payloadLength: ciphertextLength };
  const headerBytes = encodeFrameHeader(fullHeader);
  const nonce = buildFrameNonce(header.epoch, header.chunkIndex, header.frameOffset);

  const aesKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes.slice(),
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce.slice(), additionalData: headerBytes.slice() },
    aesKey,
    plaintext.slice(),
  );

  const frame = new Uint8Array(FRAME_HEADER_BYTES + encrypted.byteLength);
  frame.set(headerBytes, 0);
  frame.set(new Uint8Array(encrypted), FRAME_HEADER_BYTES);
  return frame;
}

export async function openChunkFrame(
  keyBytes: Uint8Array,
  frameBytes: Uint8Array,
): Promise<{ header: ChunkFrameHeader; plaintext: Uint8Array }> {
  const header = decodeFrameHeader(frameBytes);
  const expectedTotal = FRAME_HEADER_BYTES + header.payloadLength;
  if (frameBytes.byteLength !== expectedTotal) {
    throw new ProtocolError('INVALID_FRAME', 'Frame length does not match header payloadLength');
  }

  const headerBytes = frameBytes.subarray(0, FRAME_HEADER_BYTES);
  const ciphertext = frameBytes.subarray(FRAME_HEADER_BYTES);
  const nonce = buildFrameNonce(header.epoch, header.chunkIndex, header.frameOffset);

  const aesKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes.slice(),
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );

  try {
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce.slice(), additionalData: headerBytes.slice() },
      aesKey,
      ciphertext.slice(),
    );
    return { header, plaintext: new Uint8Array(decrypted) };
  } catch {
    throw new ProtocolError('INTEGRITY_FAILED', 'AEAD authentication failed for chunk frame');
  }
}

export function validateManifestV1(manifest: TransferManifestV1): void {
  if (manifest.version !== 1) {
    throw new ProtocolError('UNSUPPORTED_VERSION', 'Manifest version must be 1');
  }
  if (!manifest.transferId.trim()) {
    throw new ProtocolError('INVALID_MANIFEST', 'Missing transferId');
  }
  if (
    !Number.isSafeInteger(manifest.chunkSize) ||
    manifest.chunkSize < 16 * 1024 ||
    manifest.chunkSize > 16 * 1024 * 1024
  ) {
    throw new ProtocolError('INVALID_MANIFEST', 'chunkSize out of safe bounds');
  }
  if (manifest.files.length === 0) {
    throw new ProtocolError('INVALID_MANIFEST', 'Manifest must include at least one file');
  }

  const seenIds = new Set<string>();
  for (const file of manifest.files) {
    if (!file.id || seenIds.has(file.id)) {
      throw new ProtocolError('INVALID_MANIFEST', `Duplicate or empty file id: ${file.id}`);
    }
    seenIds.add(file.id);

    if (
      !file.name.trim() ||
      file.name.includes('..') ||
      file.name.includes('/') ||
      file.name.includes('\\')
    ) {
      throw new ProtocolError('INVALID_MANIFEST', `Unsafe manifest filename: ${file.name}`);
    }
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new ProtocolError('INVALID_MANIFEST', `Invalid size for ${file.name}`);
    }
    const expectedChunks = file.size === 0 ? 0 : Math.ceil(file.size / manifest.chunkSize);
    if (file.chunkCount !== expectedChunks || file.chunkSha256Hex.length !== expectedChunks) {
      throw new ProtocolError('INVALID_MANIFEST', `Chunk count mismatch for ${file.name}`);
    }
  }
}
