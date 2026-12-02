# ADR-011 — M3 Multi-Relay Routing, Resume & M4 Authorized Chunk-Level Swarm

- **ID:** ADR-011
- **Status:** Accepted (Design Baseline for M3/M4 · requires independent security audit before production)
- **Date:** 2026-12-02
- **Related Tasks:** TASK-301–306, TASK-401–406

---

## 1. M3 Multi-Relay Registry & Failover
- **Allowlist-only:** Relay registry accepts only operator-configured `RelayNode` entries with stable IDs (`relay-sg-1`, `relay-eu-1`, etc.). Arbitrary client-supplied relay URLs are rejected to prevent SSRF / open-proxy abuse.
- **Health & Circuit Breaker:** Active health probes update `RTTMs`, `ActiveSessions`, and `ConsecutiveFailures`. After `maxFailures` (default 3), the circuit opens for a bounded cooldown window (`circuitCooldown`, default 30s).
- **Deterministic Selection & Route Epoch:** Both endpoints agree on a monotonically increasing `epoch`. On relay loss, failover increments `epoch`, selects the next healthy allowlisted relay (lowest RTT + available capacity), performs fresh peer authentication (`TASK-203`), and resumes missing chunks only via verified checkpoints (`TASK-301`/`TASK-302`).
- **Horizontal Signaling (Redis-optional):** `signaling.Store` encapsulates room/membership state behind atomic operations with TTL and monotonic `(epoch, seq)` cursors; multi-replica deployments swap in a Redis-backed implementation storing only hashed admission verifiers and routing state (never plaintext files or E2EE secrets).

## 2. M4 Authorized Chunk-Level Swarm Threat Model
- **Private room only (no public DHT):** Only peers explicitly approved by the Sender in the signaling room may participate in swarm discovery and chunk exchange.
- **Explicit Opt-In Consent:** Peer redistribution (`optInShare`) defaults to `false`; recipients explicitly enable sharing on the UI and may pause/disable or leave at any time, immediately halting outbound chunk uploads.
- **Insider Anti-Forgery Invariant:** Even if an authorized room member is compromised (malicious insider) and sends a forged or corrupted chunk, every receiver verifies `SHA-256(chunk)` against the **sender-authenticated manifest** (`TransferManifestV1.files[].chunkSha256Hex`) before writing, acknowledging, or re-sharing. Any mismatch immediately rejects the chunk (`FORGED_CHUNK`), bans the offending peer from future requests, and re-schedules the chunk from another honest peer or the Sender.
- **Bounded Resources & Fairness:** Bounded peer degree (`maxPeerDegree`, default 4), bounded concurrent upload slots per peer, rarest-first chunk selection for missing verified chunks, and sender fallback when no peer holds a chunk.
- **Revocation Semantics:** Revoking a peer removes it from room membership and future chunk exchanges immediately; per standard cryptographic limits, revocation cannot erase plaintext already downloaded by that peer before revocation.
