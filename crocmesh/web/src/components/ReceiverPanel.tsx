import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { BrowserCapabilities } from '../capabilities';
import { formatBytes, type Messages } from '../i18n';
import { consumeInviteFromLocation, validateInviteCode } from '../invitation/invite-link';
import {
  parseInviteInput,
  startLiveP2PReceiver,
  type LiveReceiveProgress,
} from '../live/p2p-transfer';
import type { M2Invite } from '../protocol/peer-auth';
import {
  DEFAULT_MAX_BLOB_FALLBACK_BYTES,
  selectStorageStrategy,
} from '../storage/receive-storage';

export interface ReceiverPanelProps {
  messages: Messages;
  capabilities: BrowserCapabilities;
  initialFragmentCode?: string | null;
  initialM2Invite?: M2Invite | null;
}

export function ReceiverPanel({
  messages,
  capabilities,
  initialFragmentCode = null,
  initialM2Invite = null,
}: ReceiverPanelProps) {
  const codeInputId = useId();
  const swarmToggleId = useId();
  const [codeInput, setCodeInput] = useState(initialFragmentCode ?? '');
  const [m2Invite, setM2Invite] = useState<M2Invite | null>(initialM2Invite);
  const [scrubbedFromFragment, setScrubbedFromFragment] = useState(
    Boolean(initialFragmentCode || initialM2Invite),
  );
  const [swarmOptIn, setSwarmOptIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offerState, setOfferState] = useState<'idle' | 'preview' | 'accepted' | 'rejected'>('idle');
  const [liveProgress, setLiveProgress] = useState<LiveReceiveProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (initialFragmentCode || initialM2Invite) return;
    const parsed = consumeInviteFromLocation();
    if (parsed) {
      setCodeInput(parsed.code);
      setScrubbedFromFragment(true);
    }
  }, [initialFragmentCode, initialM2Invite]);

  const storageSelection = useMemo(
    () =>
      selectStorageStrategy(
        DEFAULT_MAX_BLOB_FALLBACK_BYTES,
        {
          fileSystemAccess: capabilities.fileSystemAccess,
          opfs: capabilities.opfs,
        },
        DEFAULT_MAX_BLOB_FALLBACK_BYTES,
      ),
    [capabilities],
  );

  const storageSummary = useMemo(() => {
    switch (storageSelection.strategy) {
      case 'file-system-access':
        return messages.storageFileSystem;
      case 'opfs':
        return messages.storageOpfs;
      case 'blob-fallback':
        return messages.storageBlobCap;
      default:
        return messages.storageUnsupported;
    }
  }, [messages, storageSelection.strategy]);

  function handleInspect(event: FormEvent) {
    event.preventDefault();
    if (m2Invite) {
      void handleStartLiveReceive(m2Invite);
      return;
    }
    if (codeInput.includes('room=') && codeInput.includes('join=')) {
      try {
        const parsed = parseInviteInput(codeInput);
        setM2Invite(parsed);
        setError(null);
        void handleStartLiveReceive(parsed);
        return;
      } catch {
        setError(messages.invalidCodeError);
        return;
      }
    }
    try {
      const valid = validateInviteCode(codeInput);
      setCodeInput(valid);
      setError(null);
      setOfferState('preview');
    } catch {
      setError(messages.invalidCodeError);
      setOfferState('idle');
    }
  }

  async function handleStartLiveReceive(invite: M2Invite) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    try {
      await startLiveP2PReceiver({
        invite,
        onProgress: (p) => setLiveProgress(p),
        signal: controller.signal,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  return (
    <section className="card stack" aria-labelledby="receiver-heading">
      <h2 id="receiver-heading">{messages.receiveHeading}</h2>

      {scrubbedFromFragment && (
        <p className="notice notice-ok" role="status">
          {messages.fragmentScrubbedNotice}
        </p>
      )}

      <p className="muted">
        <strong>{messages.storageStrategyLabel}:</strong> {storageSummary}
      </p>

      <label className="swarm-consent" htmlFor={swarmToggleId}>
        <input
          id={swarmToggleId}
          type="checkbox"
          checked={swarmOptIn}
          onChange={(e) => setSwarmOptIn(e.target.checked)}
        />
        <span>
          <strong>{messages.swarmOptInLabel}</strong>
          <small className="muted"> — {messages.swarmOptInHint}</small>
        </span>
      </label>

      <form className="inline-form" onSubmit={handleInspect} noValidate>
        <div className="field grow">
          <label htmlFor={codeInputId}>{messages.inviteCodeLabel}</label>
          <input
            id={codeInputId}
            type="text"
            value={codeInput}
            onChange={(e) => {
              setCodeInput(e.target.value);
              setError(null);
            }}
            placeholder={messages.inviteCodePlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <button type="submit" className="btn btn-primary">
          {m2Invite ? messages.liveReceiveButton : messages.connectButton}
        </button>
      </form>

      {liveProgress && (
        <div className="peer-item">
          <div className="row-between">
            <strong>{liveProgress.fileName ?? messages.liveReceivingLabel}</strong>
            <span className="pill">
              {liveProgress.verified
                ? messages.liveCompletedLabel
                : `${liveProgress.state}${liveProgress.bytesPerSecond > 0 ? ` · ${formatBytes(liveProgress.bytesPerSecond)}/s` : ''}`}
            </span>
          </div>
          <progress
            className="progress"
            value={liveProgress.bytesReceived}
            max={Math.max(1, liveProgress.totalBytes)}
          />
        </div>
      )}

      {error && (
        <p className="notice notice-warn" role="alert">
          {error}
        </p>
      )}

      {offerState === 'preview' && (
        <div className="offer-box">
          <div className="actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setOfferState('accepted')}
            >
              {messages.acceptOfferButton}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setOfferState('rejected')}
            >
              {messages.rejectOfferButton}
            </button>
          </div>
        </div>
      )}

      {offerState === 'accepted' && (
        <p className="notice notice-ok" role="status">
          {messages.offerAcceptedNotice}
        </p>
      )}

      {offerState === 'rejected' && (
        <p className="notice notice-warn" role="status">
          {messages.offerRejectedNotice}
        </p>
      )}
    </section>
  );
}
