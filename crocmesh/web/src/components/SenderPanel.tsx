import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { generateSessionCode } from '../adapters/croc-session-adapter';
import {
  addPeerSlot,
  createTransferGroup,
  transitionPeerSlot,
  type TransferGroup,
} from '../domain/transfer-group';
import { formatBytes, type Messages } from '../i18n';
import { buildFragmentInviteUrl } from '../invitation/invite-link';
import {
  startLiveP2PSender,
  type LivePeerProgress,
  type LiveSenderRoom,
} from '../live/p2p-transfer';

const DEFAULT_MAX_CONCURRENT = 3;

export interface SenderPanelProps {
  messages: Messages;
  baseUrl?: string;
}

export function SenderPanel({ messages, baseUrl }: SenderPanelProps) {
  const fileInputId = useId();
  const labelInputId = useId();

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [group, setGroup] = useState<TransferGroup | null>(null);
  const [slotCodes, setSlotCodes] = useState<Record<string, string>>({});
  const [recipientLabel, setRecipientLabel] = useState('');
  const [copiedSlotId, setCopiedSlotId] = useState<string | null>(null);
  const [copyErrorSlotId, setCopyErrorSlotId] = useState<string | null>(null);

  const [liveRoom, setLiveRoom] = useState<LiveSenderRoom | null>(null);
  const [livePeers, setLivePeers] = useState<Record<string, LivePeerProgress>>({});
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveCopied, setLiveCopied] = useState(false);
  const liveRoomRef = useRef<LiveSenderRoom | null>(null);

  useEffect(() => {
    return () => {
      liveRoomRef.current?.stop();
    };
  }, []);

  const slots = useMemo(() => (group ? Array.from(group.slots.values()) : []), [group]);
  const activeCount = useMemo(
    () =>
      slots.filter((s) =>
        ['waiting_peer', 'connecting', 'transferring', 'verifying'].includes(s.state),
      ).length,
    [slots],
  );

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;

    liveRoomRef.current?.stop();
    liveRoomRef.current = null;
    setLiveRoom(null);
    setLivePeers({});
    setLiveError(null);

    const rawFiles = Array.from(fileList);
    setSelectedFiles(rawFiles);
    const files = rawFiles.map((f) => ({
      name: f.name,
      size: f.size,
      lastModified: f.lastModified,
    }));

    setGroup(createTransferGroup({ files }));
    setSlotCodes({});
    setCopiedSlotId(null);
  }

  async function handleStartLiveRoom() {
    if (selectedFiles.length === 0) return;
    setLiveError(null);
    setLiveCopied(false);
    try {
      const origin = baseUrl ?? `${window.location.origin}${window.location.pathname}`;
      const room = await startLiveP2PSender({
        files: selectedFiles,
        baseUrl: origin,
        onPeerUpdate: (peer) => {
          setLivePeers((prev) => ({ ...prev, [peer.peerId]: peer }));
        },
        onError: (msg) => setLiveError(msg),
      });
      liveRoomRef.current = room;
      setLiveRoom(room);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleStopLiveRoom() {
    liveRoomRef.current?.stop();
    liveRoomRef.current = null;
    setLiveRoom(null);
    setLivePeers({});
  }

  async function handleCopyLiveLink() {
    if (!liveRoom) return;
    try {
      await navigator.clipboard.writeText(liveRoom.inviteUrl);
      setLiveCopied(true);
    } catch {
      setLiveError(messages.copyErrorLabel);
    }
  }

  function handleAddRecipient(event: FormEvent) {
    event.preventDefault();
    if (!group) return;

    const added = addPeerSlot(group, recipientLabel);
    let nextGroup = added.group;
    const code = generateSessionCode();

    if (activeCount < DEFAULT_MAX_CONCURRENT) {
      nextGroup = transitionPeerSlot(nextGroup, added.slot.slotId, 'waiting_peer');
    }

    setGroup(nextGroup);
    setSlotCodes((prev) => ({ ...prev, [added.slot.slotId]: code }));
    setRecipientLabel('');
  }

  function handleCancelPeer(slotId: string) {
    if (!group) return;
    let nextGroup = transitionPeerSlot(group, slotId, 'cancelled');

    // Promote first queued slot when an active slot frees up.
    const nextActive = Array.from(nextGroup.slots.values()).filter((s) =>
      ['waiting_peer', 'connecting', 'transferring', 'verifying'].includes(s.state),
    ).length;
    if (nextActive < DEFAULT_MAX_CONCURRENT) {
      const nextQueued = Array.from(nextGroup.slots.values()).find((s) => s.state === 'queued');
      if (nextQueued) {
        nextGroup = transitionPeerSlot(nextGroup, nextQueued.slotId, 'waiting_peer');
      }
    }

    setGroup(nextGroup);
  }

  function handleRetryPeer(slotId: string) {
    if (!group) return;
    let nextGroup = transitionPeerSlot(group, slotId, 'queued');
    if (activeCount < DEFAULT_MAX_CONCURRENT) {
      nextGroup = transitionPeerSlot(nextGroup, slotId, 'waiting_peer');
    }
    const freshCode = generateSessionCode();
    setGroup(nextGroup);
    setSlotCodes((prev) => ({ ...prev, [slotId]: freshCode }));
  }

  function handleCancelAll() {
    if (!group) return;
    let nextGroup = group;
    for (const slot of nextGroup.slots.values()) {
      if (
        slot.state === 'queued' ||
        slot.state === 'waiting_peer' ||
        slot.state === 'connecting' ||
        slot.state === 'transferring' ||
        slot.state === 'verifying'
      ) {
        nextGroup = transitionPeerSlot(nextGroup, slot.slotId, 'cancelled');
      }
    }
    setGroup(nextGroup);
  }

  async function handleCopyInvite(slotId: string) {
    const code = slotCodes[slotId];
    if (!code) return;
    const origin = baseUrl ?? `${window.location.origin}${window.location.pathname}`;
    const inviteUrl = buildFragmentInviteUrl(origin, code);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedSlotId(slotId);
      setCopyErrorSlotId(null);
    } catch {
      // Never log inviteUrl/code; show accessible inline fallback notice.
      setCopiedSlotId(null);
      setCopyErrorSlotId(slotId);
    }
  }

  return (
    <section className="card stack" aria-labelledby="sender-heading">
      <div className="row-between">
        <h2 id="sender-heading">{messages.sendHeading}</h2>
        {slots.length > 0 && (
          <button type="button" className="btn btn-danger" onClick={handleCancelAll}>
            {messages.cancelAllButton}
          </button>
        )}
      </div>

      <div className="field">
        <label htmlFor={fileInputId}>{messages.pickFilesLabel}</label>
        <input id={fileInputId} type="file" multiple onChange={handleFileChange} />
      </div>

      {!group ? (
        <p className="muted">{messages.noFilesSelected}</p>
      ) : (
        <>
          <p className="summary">
            {messages.filesSelectedSummary(group.manifest.length, formatBytes(group.totalBytes))}
          </p>

          <div className="actions">
            {!liveRoom ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleStartLiveRoom()}
              >
                {messages.startLiveRoomButton}
              </button>
            ) : (
              <button type="button" className="btn btn-danger" onClick={handleStopLiveRoom}>
                {messages.stopLiveRoomButton}
              </button>
            )}
          </div>

          {liveError && (
            <p className="notice notice-warn" role="alert">
              {liveError}
            </p>
          )}

          {liveRoom && (
            <div className="peer-item">
              <strong>{messages.liveRoomReadyLabel}</strong>
              <div className="row-between">
                <code className="code-chip" style={{ overflowWrap: 'anywhere' }}>
                  {liveRoom.inviteUrl}
                </code>
                <button type="button" className="btn" onClick={() => void handleCopyLiveLink()}>
                  {liveCopied ? messages.copiedLabel : messages.copyLinkButton}
                </button>
              </div>
              {Object.keys(livePeers).length === 0 ? (
                <p className="muted">{messages.liveWaitingPeers}</p>
              ) : (
                <ul className="peer-list">
                  {Object.values(livePeers).map((p) => (
                    <li key={p.peerId} className="peer-item">
                      <div className="row-between">
                        <strong>{p.label}</strong>
                        <span className="pill">
                          {p.verified
                            ? messages.liveCompletedLabel
                            : `${p.state}${p.bytesPerSecond > 0 ? ` · ${formatBytes(p.bytesPerSecond)}/s` : ''}`}
                        </span>
                      </div>
                      <progress
                        className="progress"
                        value={p.bytesTransferred}
                        max={Math.max(1, p.totalBytes)}
                      />
                      {p.error && (
                        <p className="notice notice-warn" role="alert">
                          {p.error}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <p className="muted">{messages.activeConcurrencyHint(activeCount, DEFAULT_MAX_CONCURRENT)}</p>

          <form className="inline-form" onSubmit={handleAddRecipient}>
            <div className="field grow">
              <label htmlFor={labelInputId}>{messages.addRecipientLabel}</label>
              <input
                id={labelInputId}
                type="text"
                value={recipientLabel}
                onChange={(e) => setRecipientLabel(e.target.value)}
                placeholder={messages.recipientPlaceholder}
                autoComplete="off"
              />
            </div>
            <button type="submit" className="btn btn-primary">
              {messages.addRecipientButton}
            </button>
          </form>

          {slots.length === 0 ? (
            <p className="muted">{messages.noRecipientsYet}</p>
          ) : (
            <ul className="peer-list">
              {slots.map((slot) => {
                const code = slotCodes[slot.slotId] ?? '';
                const pct =
                  slot.progress.totalBytes > 0
                    ? Math.round((slot.progress.bytesTransferred / slot.progress.totalBytes) * 100)
                    : 0;
                const canCancel =
                  slot.state !== 'completed' &&
                  slot.state !== 'cancelled' &&
                  slot.state !== 'failed' &&
                  slot.state !== 'rejected';
                const canRetry =
                  slot.state === 'cancelled' ||
                  slot.state === 'failed' ||
                  slot.state === 'rejected';

                return (
                  <li key={slot.slotId} className="peer-item">
                    <div className="row-between">
                      <strong>{slot.label}</strong>
                      <span className={`pill pill-${slot.state}`}>
                        {messages.slotStateLabels[slot.state] ?? slot.state}
                      </span>
                    </div>

                    <progress
                      className="progress"
                      value={slot.progress.bytesTransferred}
                      max={Math.max(1, slot.progress.totalBytes)}
                      aria-label={`${slot.label} ${pct}%`}
                    />

                    <div className="row-between peer-meta">
                      <code className="code-chip" data-testid={`code-${slot.slotId}`}>
                        {code}
                      </code>
                      <div className="actions">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => void handleCopyInvite(slot.slotId)}
                        >
                          {copiedSlotId === slot.slotId
                            ? messages.copiedLabel
                            : messages.copyLinkButton}
                        </button>
                        {canCancel && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => handleCancelPeer(slot.slotId)}
                          >
                            {messages.cancelPeerButton}
                          </button>
                        )}
                        {canRetry && (
                          <button
                            type="button"
                            className="btn"
                            onClick={() => handleRetryPeer(slot.slotId)}
                          >
                            {messages.retryPeerButton}
                          </button>
                        )}
                      </div>
                    </div>
                    {copyErrorSlotId === slot.slotId && (
                      <p className="notice notice-warn" role="alert">
                        {messages.copyErrorLabel}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
