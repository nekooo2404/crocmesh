import { describe, expect, it, vi } from 'vitest';
import { selectAndConnectTransport, type TransportProbes } from './transport-selector';

function makeProbes(overrides: Partial<TransportProbes> = {}): TransportProbes {
  return {
    connectWebRTCDirect: vi.fn().mockResolvedValue(undefined),
    connectWebRTCTurn: vi.fn().mockResolvedValue(undefined),
    connectCrocLegacy: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('TransportSelector safe fallback (TASK-207)', () => {
  it('prefers direct WebRTC first when ICE succeeds', async () => {
    const probes = makeProbes();
    const res = await selectAndConnectTransport({ mode: 'crocmesh-webrtc' }, probes);
    expect(res).toEqual({ route: 'webrtc-direct', authenticated: true });
    expect(probes.connectWebRTCTurn).not.toHaveBeenCalled();
    expect(probes.connectCrocLegacy).not.toHaveBeenCalled();
  });

  it('falls back to TURN when direct ICE fails and NEVER silently downgrades to Croc legacy', async () => {
    const probes = makeProbes({
      connectWebRTCDirect: vi.fn().mockRejectedValue(new Error('UDP blocked')),
    });
    const res = await selectAndConnectTransport({ mode: 'crocmesh-webrtc' }, probes);
    expect(res).toEqual({ route: 'webrtc-turn', authenticated: true });
    expect(probes.connectCrocLegacy).not.toHaveBeenCalled();

    // If both direct and TURN fail, must throw ICE_FAILED — NEVER call connectCrocLegacy.
    const bothFail = makeProbes({
      connectWebRTCDirect: vi.fn().mockRejectedValue(new Error('UDP blocked')),
      connectWebRTCTurn: vi.fn().mockRejectedValue(new Error('TURN unreachable')),
    });
    await expect(
      selectAndConnectTransport({ mode: 'crocmesh-webrtc' }, bothFail),
    ).rejects.toMatchObject({ code: 'ICE_FAILED' });
    expect(bothFail.connectCrocLegacy).not.toHaveBeenCalled();
  });

  it('supports forced TURN mode and explicit Croc legacy mode separately', async () => {
    const turnProbes = makeProbes();
    const turnRes = await selectAndConnectTransport(
      { mode: 'crocmesh-webrtc', forceTurn: true },
      turnProbes,
    );
    expect(turnRes.route).toBe('webrtc-turn');
    expect(turnProbes.connectWebRTCDirect).not.toHaveBeenCalled();

    const legacyProbes = makeProbes();
    const legacyRes = await selectAndConnectTransport({ mode: 'croc-legacy' }, legacyProbes);
    expect(legacyRes.route).toBe('croc-legacy');
    expect(legacyProbes.connectWebRTCDirect).not.toHaveBeenCalled();
  });
});
