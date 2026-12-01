# TASKS — CrocMesh backlog

Trạng thái khởi tạo: tất cả TODO. Không có task nào được tuyên bố đã triển khai.
**WIP limit:** ưu tiên 1 task/agent. Hoàn thành dependency trước khi bắt đầu task mới.

## Quy ước
- `[ ]` TODO / BLOCKED / IN PROGRESS; `[x]` DONE sau khi acceptance và test đạt.
- P0: critical path; P1: quan trọng; P2: sau baseline.
- ID bất biến; mỗi PR liên kết task ID; không đổi trạng thái bằng suy đoán.
- Bằng chứng ghi ở cuối file hoặc link PR/CI/test log không có secret. Nếu chưa test, ghi `NOT RUN: lý do`.
- Mốc M0–M4 và release gate: PLAN.md; ma trận nghiệm thu: docs/TESTING.md.

## M0 — Baseline

- [ ] **TASK-001** · P0 · Pin upstream và tạo fork/branch
  - Depends: none.
  - Acceptance: fork riêng, upstream remote đúng; SHA/tag và license trong docs/UPSTREAM.md; không thay upstream.
- [ ] **TASK-002** · P0 · Chuẩn hóa môi trường dev
  - Depends: TASK-001.
  - Acceptance: Go/Node/npm được pin theo upstream; build, chạy web + relay cục bộ; ghi lệnh reproducible.
- [ ] **TASK-003** · P0 · Baseline tests và interoperability
  - Depends: TASK-002.
  - Acceptance: typecheck, Go tests, web tests, CLI ↔ web, web ↔ web qua relay; hash đúng; ghi kết quả, không che fail.
- [ ] **TASK-004** · P0 · Baseline benchmark + CI
  - Depends: TASK-003.
  - Acceptance: 1:1 file 1 GiB, throughput, elapsed, memory, CPU, sender bytes; CI chạy tests liên quan; artifacts không chứa secrets/files người dùng.

## M1 — Fan-out Croc (MVP)
Mục tiêu: không thay đổi wire protocol, mỗi peer 1 session riêng.

- [ ] **TASK-101** · P0 · TransferGroup domain model
  - Depends: TASK-004.
  - Acceptance: group/file manifest local; peer slots state machine độc lập; ID opaque; unit test transitions.
- [ ] **TASK-102** · P0 · Croc session adapter
  - Depends: TASK-101.
  - Acceptance: dùng sendFiles/receiveFiles đã có, một random code/session riêng; task độc lập, callbacks tách theo peer, cancel không ảnh hưởng phiên khác; test interop.
- [ ] **TASK-103** · P0 · Session scheduler + bounded concurrency
  - Depends: TASK-102.
  - Acceptance: mặc định tối đa 3 active peers (configurable), queue có cap, fair scheduling, per-peer and global abort, backpressure; test slow/disconnect/queue saturation.
- [ ] **TASK-104** · P0 · File preparation/cache
  - Depends: TASK-102.
  - Acceptance: chia sẻ kết quả hash hợp lệ giữa session, file immutable snapshot hoặc phát hiện source changed; không chia sẻ PAKE context/key giữa peer; memory không tăng theo tổng file.
- [ ] **TASK-105** · P0 · Sender UI
  - Depends: TASK-103, TASK-104.
  - Acceptance: chọn nhiều file; tạo slot và link riêng; copy mã; progress, speed, ETA per peer, queued/waiting/failed, cancel từng peer và group; không hiển thị completed nếu chưa verified.
- [ ] **TASK-106** · P0 · Receiver UI + invitation
  - Depends: TASK-102.
  - Acceptance: code nhập tay hoặc fragment link mới, xóa fragment sau parse; preview, reject/accept, lưu file; không log code; upstream query-link compatibility không tăng rò rỉ; security test.
- [ ] **TASK-107** · P0 · Storage capability, streaming và size guard
  - Depends: TASK-106.
  - Acceptance: ưu tiên filesystem/streaming; guarded Blob fallback; lỗi khi không có đủ khả năng; test giới hạn + cancel cleanup; không tự overwrite.
- [ ] **TASK-108** · P0 · Multi-peer E2E
  - Depends: TASK-105, TASK-106, TASK-107.
  - Acceptance: 1→3 đúng hash; peer chậm, disconnect, reject, cancel riêng; 1 peer retry với mã mới không reset peer còn lại; CLI legacy 1:1 không regression.
- [ ] **TASK-109** · P0 · Relay cross-network + large-file gate
  - Depends: TASK-108.
  - Acceptance: ít nhất 2 mạng Internet, file 10 GiB trên desktop supported, ghi bytes/memory/elapsed; không file giả hoặc pass tự khai.
- [ ] **TASK-110** · P1 · MVP UX hardening / docs
  - Depends: TASK-109.
  - Acceptance: Vietnamese/English strings nếu được chọn, accessible keyboard, copy errors, browser support/known limits, self-host guide, security checklist.

## M2 — WebRTC trực tiếp và TURN

- [ ] **TASK-201** · P0 · Review design protocol/auth
  - Depends: TASK-109.
  - Acceptance: ADR peer identity/auth/key handling, signaling threat model, privacy, transport negotiation; specialist review; có test vectors trước crypto changes.
- [ ] **TASK-202** · P0 · Signaling service (Go)
  - Depends: TASK-201.
  - Acceptance: room create/join/approve/leave/expire; bounded in-memory TTL store, schema validation, Origin allowlist, authenticating sender/peer IDs; không gửi plaintext file.
- [ ] **TASK-203** · P0 · Invitation admission và peer authentication
  - Depends: TASK-202.
  - Acceptance: tách admission token và E2EE bootstrap secret; per-peer invite, expiry, replay/duplicate rejection, rate-limit; PAKE hoặc reviewed authenticated handshake + transcript binding; wrong secret/MITM tests.
- [ ] **TASK-204** · P0 · WebRTC transport adapter
  - Depends: TASK-203.
  - Acceptance: ICE negotiation, DataChannel reliable ordered initial, binary frame, maxMessageSize, backpressure, abort/close; authenticated setup; fake transport unit tests.
- [ ] **TASK-205** · P0 · TURN/Coturn integration
  - Depends: TASK-202, TASK-204.
  - Acceptance: short-lived scoped credentials, UDP + TCP/TLS paths theo test, không public open relay; ICE candidate permission; forced TURN test.
- [ ] **TASK-206** · P0 · Chunk transfer protocol v1
  - Depends: TASK-204.
  - Acceptance: authenticated manifest, verified chunk/ACK, seq, size bounds, no compression bomb; no unbounded buffer; SHA-256 full-file verify khi supported; version mismatch fail.
- [ ] **TASK-207** · P0 · Transport selection và safe fallback
  - Depends: TASK-205, TASK-206.
  - Acceptance: direct-first, TURN when required; Croc legacy là chế độ explicit riêng (không đổi protocol âm thầm); auth giữ nguyên; UI phân biệt direct/relay; fallback cancel/reconnect tests.
- [ ] **TASK-208** · P0 · WebRTC cross-NAT matrix
  - Depends: TASK-207.
  - Acceptance: 1→3 trên mạng thật, direct khi NAT cho phép, forced TURN khi UDP blocked; real browser matrix; signaling tampering fail; ghi route stats.

## M3 — Resume + multi-relay

- [ ] **TASK-301** · P0 · Stable file identity và checkpoint
  - Depends: TASK-206, TASK-208.
  - Acceptance: bitmap/ranges, manifest digest, transfer ID, storage fingerprint; chỉ checkpoint sau verified durable write; quota/retention; không persist secret plaintext.
- [ ] **TASK-302** · P0 · Resume handshake
  - Depends: TASK-301.
  - Acceptance: authenticate fresh connection, sender/manifest match, request missing chunks; reject mismatch, corrupted checkpoint, stale file; explicit restart nếu storage không hỗ trợ.
- [ ] **TASK-303** · P0 · Relay registry + health probe
  - Depends: TASK-208.
  - Acceptance: stable relay id, config allowlist, TTL/health/capacity, probe timeout, circuit breaker; no SSRF; tests stale/failed relay.
- [ ] **TASK-304** · P1 · Relay decision policy
  - Depends: TASK-303.
  - Acceptance: deterministic chosen route/session epoch, prefer RTT/capacity/health, retry budget/jitter; both endpoints agree; preserve upstream index semantics for Croc legacy.
- [ ] **TASK-305** · P0 · Relay reconnect/failover
  - Depends: TASK-302, TASK-304.
  - Acceptance: ICE restart/new connection with fresh auth + resume; no promise of migrating active Croc TCP session; test relay kill/rediscovery; no duplicate writes.
- [ ] **TASK-306** · P1 · Horizontal signaling
  - Depends: TASK-202, TASK-303.
  - Acceptance: Redis optional, atomic room state/TTL, ownership/epoch, pub/sub bounded; stickiness or state recover; no secret/data payload in Redis; multi-instance tests.
- [ ] **TASK-307** · P0 · Multi-relay deployment & observability
  - Depends: TASK-305.
  - Acceptance: at least 2 authenticated relays real, metrics/safe logs, proxy/CDN streaming timeouts, quota, recovery runbook.
- [ ] **TASK-308** · P0 · Resume & large-file release gate
  - Depends: TASK-307.
  - Acceptance: relay kill during 10 GiB transfer, missing-chunk-only resend, verify; browser refresh where storage supports; memory and throughput benchmark, document limitations.

## M4 — P2P swarm and hardening

- [ ] **TASK-401** · P0 · Swarm security protocol review
  - Depends: TASK-308.
  - Acceptance: ADR threat model for insiders, sender-authenticated manifest, content key distribution, nonce uniqueness, membership/revocation semantics, authenticated requests.
- [ ] **TASK-402** · P1 · Peer discovery/availability
  - Depends: TASK-401.
  - Acceptance: authorized room only; bounded peer degree, bitmap/range validation, expiry; no public DHT or unauthorized re-share; opt-in.
- [ ] **TASK-403** · P1 · Chunk scheduler
  - Depends: TASK-402.
  - Acceptance: missing/rarity/availability policy with fairness, bounded requests, dedup, retries, peer timeout, upload budget; simulation test.
- [ ] **TASK-404** · P1 · Peer upload/cache + verify
  - Depends: TASK-403.
  - Acceptance: share only authenticated verified chunk; secure storage/quota; corrupt/forged chunk rejected even from member; stop upload on leave/revoke.
- [ ] **TASK-405** · P1 · Swarm UX & operator controls
  - Depends: TASK-404.
  - Acceptance: explicit consent, per-peer upload/download, pause, privacy/limits; peer drop not group crash.
- [ ] **TASK-406** · P0 · Swarm benchmark + fault injection
  - Depends: TASK-405.
  - Acceptance: compare 1→3/5/10 under controlled network; sender bytes reduction measured vs fan-out, validate hash, memory/CPU, peer malicious/slow/disconnected.
- [ ] **TASK-407** · P0 · Production security gate
  - Depends: TASK-401, TASK-406.
  - Acceptance: dependency and security review, external audit if security claims require, abuse limits, privacy/log tests, 50/100 GiB where supported, staging smoke and rollback.

## Backlog ngoài MVP

- [ ] **TASK-501** · P2 · Stored transfer tùy chọn
  - Depends: TASK-109.
  - Acceptance: quyết định tích hợp chế độ upstream encrypted store; config quota/TTL/download count; hoàn tất upload và verified downloads; không bật tự động.
- [ ] **TASK-502** · P2 · Native desktop companion
  - Depends: TASK-308.
  - Acceptance: ADR cho background/file-system use case; chưa cam kết triển khai.
- [ ] **TASK-503** · P2 · Account/team mode
  - Depends: TASK-308.
  - Acceptance: ADR về identity/authorization/privacy; không thay đổi E2EE hoặc giữ key server.

## Evidence log (mẫu, chưa có kết quả)
| Task | Status | Commit/PR | Command + result | Environment / limitation |
|---|---|---|---|---|
| TASK-001 | TODO | — | NOT RUN | Fork chưa được tạo hoặc cung cấp |

## Current next
TASK-001. Không bắt đầu M1 khi baseline M0 chưa đạt.
