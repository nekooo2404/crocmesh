import { describe, expect, it } from 'vitest';
import {
  CrocSessionAdapter,
  generateSessionCode,
  redactSecret,
  type CrocPreparedFile,
  type CrocProtocolDriver,
  type CrocTransferCallbacks,
  type CrocTransferSettings,
} from './croc-session-adapter';

const TEST_SETTINGS: CrocTransferSettings = {
  gatewayURL: 'ws://127.0.0.1:9014/ws',
  relayAddresses: ['127.0.0.1:9009'],
  relayPassword: 'local-test-password',
  storeAPI: '',
};

function makePreparedFile(name = 'sample.bin'): CrocPreparedFile {
  return {
    file: new File([new Uint8Array([1, 2, 3, 4])], name),
    name,
    size: 4,
    hash: new Uint8Array([9, 8, 7, 6]),
    modified: '2026-12-02T00:00:00Z',
  };
}

describe('CrocSessionAdapter (TASK-102)', () => {
  it('generates distinct CSPRNG codes per peer session', () => {
    const c1 = generateSessionCode();
    const c2 = generateSessionCode();
    expect(c1).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(c1).not.toBe(c2);
  });

  it('isolates cancellation and callbacks so cancelling Peer A does not affect Peer B', async () => {
    const deferred = new Map<
      string,
      { resolve: () => void; reject: (err: Error) => void; signal: AbortSignal }
    >();
    const progressEvents: Array<{ slotId: string; bytes: number }> = [];

    const driver: CrocProtocolDriver = {
      sendFiles(code, _files, _settings, callbacks: CrocTransferCallbacks, signal: AbortSignal) {
        return new Promise<void>((resolve, reject) => {
          deferred.set(code, { resolve, reject, signal });
          callbacks.onConnectionPhase?.('waiting');
          signal.addEventListener('abort', () => reject(new Error(`Aborted session ${code}`)), {
            once: true,
          });
        });
      },
      async receiveFiles() {},
    };

    const adapter = new CrocSessionAdapter(driver);
    const files = [makePreparedFile()];

    const sessionA = adapter.startSendSession('slot_a', files, TEST_SETTINGS, {
      onProgress: (slotId, p) => progressEvents.push({ slotId, bytes: p.totalBytes }),
    });
    const sessionB = adapter.startSendSession('slot_b', files, TEST_SETTINGS, {
      onProgress: (slotId, p) => progressEvents.push({ slotId, bytes: p.totalBytes }),
    });

    expect(sessionA.inviteCode).not.toBe(sessionB.inviteCode);
    expect(adapter.activeCount).toBe(2);

    // Cancel only Peer A.
    sessionA.cancel();
    await expect(sessionA.done).rejects.toThrow('Aborted session [REDACTED]');

    // Peer B must still be alive and unaffected.
    const stateB = deferred.get(sessionB.inviteCode);
    expect(stateB?.signal.aborted).toBe(false);
    expect(adapter.hasActiveSession('slot_b')).toBe(true);

    stateB?.resolve();
    await expect(sessionB.done).resolves.toBeUndefined();
    expect(adapter.activeCount).toBe(0);
    expect(progressEvents).toEqual([]);
  });

  it('redacts session secrets from both status callbacks and thrown errors', async () => {
    const seenStatuses: string[] = [];
    const driver: CrocProtocolDriver = {
      async sendFiles(code, _files, _settings, callbacks) {
        callbacks.onStatus?.(`Connecting with code ${code}`);
        throw new Error(`Handshake failed for ${code}`);
      },
      async receiveFiles() {},
    };

    const adapter = new CrocSessionAdapter(driver, () => 'secret-1111-2222-3333');
    const handle = adapter.startSendSession('slot_x', [makePreparedFile()], TEST_SETTINGS, {
      onStatus: (_slotId, status) => seenStatuses.push(status),
    });

    await expect(handle.done).rejects.toThrow('Handshake failed for [REDACTED]');
    expect(seenStatuses).toEqual(['Connecting with code [REDACTED]']);
    expect(redactSecret('no leak here', 'secret-1111-2222-3333')).toBe('no leak here');
  });
});
