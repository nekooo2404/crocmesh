export type PeerSlotState =
  | 'queued'
  | 'waiting_peer'
  | 'connecting'
  | 'transferring'
  | 'verifying'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'rejected';

export interface ManifestFileEntry {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly lastModified: number;
  readonly sha256Hex?: string;
}

export interface PeerProgressSnapshot {
  readonly bytesTransferred: number;
  readonly totalBytes: number;
  readonly bytesPerSecond: number;
}

export interface PeerSlot {
  readonly slotId: string;
  readonly label: string;
  readonly state: PeerSlotState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly verified: boolean;
  readonly progress: PeerProgressSnapshot;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface TransferGroup {
  readonly groupId: string;
  readonly createdAt: number;
  readonly manifest: readonly ManifestFileEntry[];
  readonly totalBytes: number;
  readonly slots: ReadonlyMap<string, PeerSlot>;
}

const ALLOWED_TRANSITIONS: Readonly<Record<PeerSlotState, readonly PeerSlotState[]>> = {
  queued: ['waiting_peer', 'cancelled', 'failed'],
  waiting_peer: ['connecting', 'cancelled', 'failed', 'rejected'],
  connecting: ['transferring', 'cancelled', 'failed', 'rejected'],
  transferring: ['verifying', 'cancelled', 'failed', 'rejected'],
  verifying: ['completed', 'cancelled', 'failed'],
  completed: [],
  cancelled: ['queued'],
  failed: ['queued'],
  rejected: ['queued'],
};

export function createOpaqueId(prefix: 'grp' | 'slot' | 'file'): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '')}`;
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function isValidSlotTransition(from: PeerSlotState, to: PeerSlotState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface CreateTransferGroupInput {
  files: ReadonlyArray<{
    name: string;
    size: number;
    lastModified: number;
    sha256Hex?: string;
  }>;
  now?: number;
}

export function createTransferGroup(input: CreateTransferGroupInput): TransferGroup {
  if (input.files.length === 0) {
    throw new Error('TransferGroup requires at least one file');
  }

  const now = input.now ?? Date.now();
  const manifest: ManifestFileEntry[] = input.files.map((file) => {
    if (!file.name.trim()) {
      throw new Error('File name must not be empty');
    }
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`Invalid file size for ${file.name}`);
    }
    return Object.freeze({
      id: createOpaqueId('file'),
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      sha256Hex: file.sha256Hex,
    });
  });

  const totalBytes = manifest.reduce((sum, f) => sum + f.size, 0);

  return {
    groupId: createOpaqueId('grp'),
    createdAt: now,
    manifest: Object.freeze(manifest),
    totalBytes,
    slots: new Map(),
  };
}

export function addPeerSlot(
  group: TransferGroup,
  label: string,
  now = Date.now(),
): { group: TransferGroup; slot: PeerSlot } {
  const cleanLabel = label.trim() || `Peer ${group.slots.size + 1}`;
  const slot: PeerSlot = {
    slotId: createOpaqueId('slot'),
    label: cleanLabel,
    state: 'queued',
    createdAt: now,
    updatedAt: now,
    verified: false,
    progress: {
      bytesTransferred: 0,
      totalBytes: group.totalBytes,
      bytesPerSecond: 0,
    },
  };

  const nextSlots = new Map(group.slots);
  nextSlots.set(slot.slotId, slot);

  return {
    group: { ...group, slots: nextSlots },
    slot,
  };
}

export interface TransitionOptions {
  verified?: boolean;
  errorCode?: string;
  errorMessage?: string;
  now?: number;
}

export function transitionPeerSlot(
  group: TransferGroup,
  slotId: string,
  nextState: PeerSlotState,
  options: TransitionOptions = {},
): TransferGroup {
  const current = group.slots.get(slotId);
  if (!current) {
    throw new Error(`Unknown peer slot: ${slotId}`);
  }

  if (!isValidSlotTransition(current.state, nextState)) {
    throw new Error(`Invalid peer slot transition: ${current.state} -> ${nextState}`);
  }

  if (nextState === 'completed' && !options.verified) {
    throw new Error('Cannot transition peer slot to completed without verified=true');
  }

  const now = options.now ?? Date.now();
  const isRetryReset = nextState === 'queued';
  const updated: PeerSlot = {
    ...current,
    state: nextState,
    updatedAt: now,
    verified: nextState === 'completed' ? true : isRetryReset ? false : current.verified,
    progress: isRetryReset
      ? { bytesTransferred: 0, totalBytes: group.totalBytes, bytesPerSecond: 0 }
      : current.progress,
    errorCode: nextState === 'failed' || nextState === 'rejected' ? options.errorCode : undefined,
    errorMessage: nextState === 'failed' || nextState === 'rejected' ? options.errorMessage : undefined,
  };

  const nextSlots = new Map(group.slots);
  nextSlots.set(slotId, updated);
  return { ...group, slots: nextSlots };
}

export function updatePeerProgress(
  group: TransferGroup,
  slotId: string,
  bytesTransferred: number,
  bytesPerSecond: number,
  now = Date.now(),
): TransferGroup {
  const current = group.slots.get(slotId);
  if (!current) {
    throw new Error(`Unknown peer slot: ${slotId}`);
  }
  if (current.state !== 'transferring' && current.state !== 'verifying') {
    throw new Error(`Cannot update progress while slot is in state ${current.state}`);
  }

  const clampedBytes = Math.max(0, Math.min(bytesTransferred, group.totalBytes));
  const clampedRate = Math.max(0, bytesPerSecond);
  const updated: PeerSlot = {
    ...current,
    updatedAt: now,
    progress: {
      bytesTransferred: clampedBytes,
      totalBytes: group.totalBytes,
      bytesPerSecond: clampedRate,
    },
  };

  const nextSlots = new Map(group.slots);
  nextSlots.set(slotId, updated);
  return { ...group, slots: nextSlots };
}
