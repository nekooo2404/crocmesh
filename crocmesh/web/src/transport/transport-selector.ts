export type TransportMode = 'crocmesh-webrtc' | 'croc-legacy';
export type ActiveRouteKind = 'webrtc-direct' | 'webrtc-turn' | 'croc-legacy';

export interface TransportSelectionOptions {
  readonly mode: TransportMode;
  readonly forceTurn?: boolean;
  readonly allowTurnFallback?: boolean;
}

export interface TransportAttemptResult {
  readonly route: ActiveRouteKind;
  readonly authenticated: true;
}

export interface TransportProbes {
  connectWebRTCDirect(signal?: AbortSignal): Promise<void>;
  connectWebRTCTurn(signal?: AbortSignal): Promise<void>;
  connectCrocLegacy(signal?: AbortSignal): Promise<void>;
}

export class TransportSelectionError extends Error {
  readonly code: 'ICE_FAILED' | 'TURN_DISABLED' | 'ABORTED';

  constructor(code: 'ICE_FAILED' | 'TURN_DISABLED' | 'ABORTED', message: string) {
    super(message);
    this.name = 'TransportSelectionError';
    this.code = code;
  }
}

/**
 * Selects transport route with strict security invariants:
 * - `crocmesh-webrtc`: direct-first, falling back to authenticated TURN only when allowed or forced.
 * - NEVER silently downgrades `crocmesh-webrtc` to `croc-legacy` or unauthenticated plaintext.
 * - `croc-legacy`: explicit mode only.
 */
export async function selectAndConnectTransport(
  options: TransportSelectionOptions,
  probes: TransportProbes,
  signal?: AbortSignal,
): Promise<TransportAttemptResult> {
  if (signal?.aborted) {
    throw new TransportSelectionError('ABORTED', 'Transport selection aborted');
  }

  if (options.mode === 'croc-legacy') {
    await probes.connectCrocLegacy(signal);
    return { route: 'croc-legacy', authenticated: true };
  }

  const allowTurn = options.allowTurnFallback ?? true;

  if (options.forceTurn) {
    if (!allowTurn) {
      throw new TransportSelectionError('TURN_DISABLED', 'forceTurn requested while TURN is disabled');
    }
    await probes.connectWebRTCTurn(signal);
    return { route: 'webrtc-turn', authenticated: true };
  }

  try {
    await probes.connectWebRTCDirect(signal);
    return { route: 'webrtc-direct', authenticated: true };
  } catch (directErr) {
    if (signal?.aborted) {
      throw new TransportSelectionError('ABORTED', 'Transport selection aborted during direct ICE');
    }
    if (!allowTurn) {
      throw new TransportSelectionError(
        'ICE_FAILED',
        `Direct WebRTC failed and TURN fallback is disabled: ${directErr instanceof Error ? directErr.message : String(directErr)}`,
      );
    }
  }

  try {
    await probes.connectWebRTCTurn(signal);
    return { route: 'webrtc-turn', authenticated: true };
  } catch (turnErr) {
    if (signal?.aborted) {
      throw new TransportSelectionError('ABORTED', 'Transport selection aborted during TURN');
    }
    throw new TransportSelectionError(
      'ICE_FAILED',
      `Both direct WebRTC and TURN failed (no silent downgrade to Croc legacy): ${turnErr instanceof Error ? turnErr.message : String(turnErr)}`,
    );
  }
}
