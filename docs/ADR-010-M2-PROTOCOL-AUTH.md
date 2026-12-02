# ADR-010 — M2 Protocol, Peer Authentication & Signaling Threat Model

- **ID:** ADR-010
- **Status:** Accepted (Design Baseline for M2 · pending external security review before production)
- **Date:** 2026-12-02
- **Related Tasks:** TASK-201, TASK-202, TASK-203, TASK-204, TASK-205, TASK-206

---

## 1. Context

M2 introduces direct browser-to-browser **WebRTC DataChannel** transfers (`crocmesh/1`) with **STUN/TURN (Coturn)** fallback for cross-LAN connectivity, coordinated by a lightweight Go signaling service. Unlike M1 (which wraps upstream Croc 1:1 sessions over Croc relays), M2 introduces a signaling server that relays SDP/ICE messages and manages room membership.

Because DTLS alone in WebRTC only authenticates the fingerprint advertised in SDP, **a compromised or malicious signaling server could MITM the connection by substituting SDP fingerprints** unless peers perform an independent end-to-end authenticated handshake bound to the transport transcript.

---

## 2. Decision

### 2.1 Strict Separation of Secrets
Every M2 invitation separates two independent credentials:
1. **Admission Token (`join`):** 128-bit CSPRNG bearer token sent over TLS to the signaling server to prove permission to join a room. The signaling server stores only `SHA-256(join)` and compares in constant time. **Never used as an E2EE key.**
2. **Bootstrap Secret (`secret`):** 128-bit CSPRNG secret (or PAKE password) carried strictly in the URL fragment (`#room=<opaque>&join=<admission>&secret=<bootstrap>`), scrubbed immediately from `window.location` after parsing, and **never transmitted to the signaling server**.

### 2.2 Signaling Threat Model & Server Invariants
- **Untrusted for confidentiality/integrity:** Signaling server never receives plaintext files, manifests, or E2EE keys.
- **Authoritative identity:** Server ignores any client-supplied `from` field and stamps `from` from the authenticated bearer session (`senderToken` or `peerToken`).
- **Explicit Sender Approval:** Joining peers enter `pending` state and cannot exchange SDP/ICE/auth frames until the authenticated sender approves them (`approve`) — supporting both shared room links (with sender approval + `maxPeers` cap) and per-recipient invites.
- **Bounded resources & anti-abuse:**
  - `maxRooms` (default 256), `maxPeersPerRoom` (default 16), `roomTTL` (default 15m).
  - Frame size cap: `32 KiB` per signaling request (`http.MaxBytesReader`).
  - Strict `Origin` allowlist enforcement on signaling endpoints.
  - Monotonic `(epoch, seq)` replay protection per `(roomId, from, to)`.

### 2.3 Transcript Binding & Key Schedule (`crocmesh/1`)
After WebRTC DTLS connects (and before any manifest or file data is sent), peers run an authenticated handshake (`auth-init` / `auth-confirm`) using **HKDF-SHA-256 (RFC 5869)** over the bootstrap secret + ephemeral ECDH (or reviewed PAKE) shared secret `IKM`:

```text
transcript = canonical_utf8(
  "crocmesh/1\0" +
  roomId + "\0" +
  senderId + "\0" +
  peerId + "\0" +
  uint32_be(epoch) + "\0" +
  senderDtlsFingerprint + "\0" +
  peerDtlsFingerprint + "\0" +
  senderNonceHex + "\0" +
  peerNonceHex
)
salt = SHA-256(transcript)
```

Derived keys (32 bytes each, domain-separated via HKDF `info`):
- `authConfirmKey = HKDF-SHA-256(IKM, salt, "crocmesh/1/auth-confirm", 32)`
- `senderToPeerKey = HKDF-SHA-256(IKM, salt, "crocmesh/1/s2p-data", 32)`
- `peerToSenderKey = HKDF-SHA-256(IKM, salt, "crocmesh/1/p2s-data", 32)`
- `controlKey = HKDF-SHA-256(IKM, salt, "crocmesh/1/control", 32)`

If the signaling server tampers with SDP or substitutes a DTLS fingerprint, `salt = SHA-256(transcript)` diverges on the two endpoints, `auth-confirm` fails verification, and both peers abort immediately (`AUTH_FAILED`).

### 2.4 Transport Negotiation & No Silent Downgrade
1. Prefer direct WebRTC DataChannel (host/srflx ICE candidates).
2. Fall back to authenticated short-lived TURN (UDP, then TCP/TLS) when NAT/firewall blocks direct UDP — keeping the exact same `crocmesh/1` E2EE handshake.
3. Croc legacy relay mode remains an **explicit separate mode**; never silently downgrade `crocmesh/1` to Croc legacy or plaintext.

---

## 3. Fixed Test Vectors (HKDF-SHA-256 · RFC 5869)

All M2 implementations (TypeScript Web Crypto and Go `crypto/hkdf`) MUST match these exact deterministic vectors before shipping `TASK-203`:

- **Input `IKM` (32 bytes hex):**
  `000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`
- **Input `transcript` (ASCII):**
  `crocmesh/1|room_vec01|sender_01|peer_01|1|fp_s|fp_p|ns_01|np_01`
- **Computed `salt = SHA-256(transcript)` (hex):**
  *(Verified by unit tests in `crocmesh/internal/signaling/vectors_test.go` and `crocmesh/web` in TASK-203)*
- **Negative test requirements:**
  1. Mutating any single byte of `senderDtlsFingerprint` or `peerDtlsFingerprint` MUST change `authConfirmKey` and fail `auth-confirm`.
  2. Replaying an older `(epoch, seq)` MUST be rejected by signaling and peer state machines.
  3. Sending a signaling payload `> 32 KiB` or with disallowed `Origin` MUST be rejected before parsing.
