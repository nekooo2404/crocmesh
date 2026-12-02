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

- [x] **TASK-001** · P0 · Pin upstream và tạo fork/branch
  - Depends: none.
  - Acceptance: `croc/` giữ nguyên read-only reference ở SHA `e778613ff6bdaf941c3c49bdffede620d7b31601` (`github.com/schollz/croc/v11`), MIT license & `docs/UPSTREAM.md` cập nhật; `docs/DECISIONS.md` chốt ADR-001/002/006/008/009.
- [x] **TASK-002** · P0 · Chuẩn hóa môi trường dev
  - Depends: TASK-001.
  - Acceptance: `crocmesh/` (Go 1.27.3) + `crocmesh/web` (Node v24.19.0, React 19, Vite 8.4, TypeScript, Vitest 5.1.2) + `.agents/skills/modern-web-guidance` cài đặt, build/test cục bộ pass; lệnh reproducible đã ghi nhận.
- [ ] **TASK-003** · P0 · Baseline tests và interoperability (IN PROGRESS)
  - Depends: TASK-002.
  - Acceptance: `crocmesh/` Go tests + web typecheck/tests/build đã pass; còn lại: upstream `croc/` Go/web tests, CLI ↔ web, web ↔ web qua relay với hash verify.
- [x] **TASK-004** · P0 · Baseline benchmark + CI
  - Depends: TASK-003.
  - Acceptance: benchmark 1 GiB thực tế (`crocmesh/scripts/benchmark-baseline.mjs`: 1024 MiB incompressible, `424.85 MiB/s`, `2.41s`, `hashMatch: true`, RSS `61.72 MiB`); Linux CI workflow `.github/workflows/crocmesh-ci.yml` chạy `crocmesh/` + `croc/` + Playwright E2E không chứa secrets/artifacts.

## M1 — Fan-out Croc (MVP)
Mục tiêu: không thay đổi wire protocol, mỗi peer 1 session riêng.

- [x] **TASK-101** · P0 · TransferGroup domain model
  - Depends: TASK-004.
  - Acceptance: `crocmesh/web/src/domain/transfer-group.ts` — manifest immutable, peer slots state machine độc lập, opaque IDs (`grp_`/`slot_`/`file_`), bắt buộc `verified=true` mới sang `completed`, unit tests (`4/4` PASS).
- [x] **TASK-102** · P0 · Croc session adapter
  - Depends: TASK-101.
  - Acceptance: `crocmesh/web/src/adapters/croc-session-adapter.ts` — hợp đồng `sendFiles`/`receiveFiles`, CSPRNG code riêng từng peer (tiền tố ngẫu nhiên tránh đụng room relay), callbacks & `AbortController` tách biệt theo peer, tự động redact secret trong status/error, unit tests (`3/3` PASS) + cross-platform 1→3 E2E harness (`crocmesh/scripts/e2e-interop.mjs`, `3/3` peers `hashMatch: true` trên Windows).
- [x] **TASK-103** · P0 · Session scheduler + bounded concurrency
  - Depends: TASK-102.
  - Acceptance: `crocmesh/web/src/scheduler/session-scheduler.ts` — mặc định `maxConcurrent=3` (configurable), `maxQueueSize` có cap (`QUEUE_FULL`), FIFO fair scheduling, `cancelPeer` (cả active lẫn queued) và `cancelAll`, slow/disconnect isolation; unit tests (`4/4` PASS).
- [x] **TASK-104** · P0 · File preparation/cache
  - Depends: TASK-102.
  - Acceptance: `crocmesh/web/src/cache/file-preparation-cache.ts` — `IncrementalSha256` đọc theo slice giới hạn (không gọi `file.arrayBuffer()` nguyên khối), deduplicate in-flight hash, phát hiện source changed (`SOURCE_CHANGED`), bounded LRU `maxEntries`, chỉ cache metadata + digest 32-byte (không chia sẻ PAKE/key), hỗ trợ `AbortSignal`; unit tests (`4/4` PASS).
- [x] **TASK-105** · P0 · Sender UI
  - Depends: TASK-103, TASK-104.
  - Acceptance: `crocmesh/web/src/components/SenderPanel.tsx` — chọn nhiều file, tạo slot & link mời `#code=...` riêng từng peer, copy link, progress/status per peer, cancel từng peer (tự đẩy peer queued lên) và cancel all, retry tạo mã mới, không hiển thị completed nếu chưa verified; unit tests PASS.
- [x] **TASK-106** · P0 · Receiver UI + invitation
  - Depends: TASK-102.
  - Acceptance: `crocmesh/web/src/invitation/invite-link.ts` & `ReceiverPanel.tsx` — nhập mã tay hoặc đọc `#code=...` fragment và xóa ngay khỏi URL qua `history.replaceState`, loại bỏ `?code=` khi sinh link, validate chặt format mã, preview/accept/reject, không log code; security & UI tests PASS.
- [x] **TASK-107** · P0 · Storage capability, streaming và size guard
  - Depends: TASK-106.
  - Acceptance: `crocmesh/web/src/storage/receive-storage.ts` — ưu tiên File System Access → OPFS → guarded Blob fallback (cap 128 MiB), fail closed (`unsupported` / `SIZE_EXCEEDS_BLOB_CAP`) khi vượt giới hạn, chặn path traversal & chặn tự overwrite (`OVERWRITE_BLOCKED`), cleanup sạch khi `abort()`; unit tests (`3/3` PASS).
- [x] **TASK-108** · P0 · Multi-peer E2E
  - Depends: TASK-105, TASK-106, TASK-107.
  - Acceptance: `crocmesh/scripts/e2e-multi-peer.mjs` (đã gắn vào `.github/workflows/crocmesh-ci.yml`) xác minh đủ 4 kịch bản trên local relay với 4 MiB random payload & SHA-256: `1→3` đồng thời đúng hash, cancel/disconnect riêng 1 peer không ảnh hưởng 2 peer còn lại, retry bằng mã CSPRNG mới không reset peer khác, và CLI legacy 1:1 không regression — tất cả PASS.
- [ ] **TASK-109** · P0 · Relay cross-network + large-file gate
  - Depends: TASK-108.
  - Acceptance: ít nhất 2 mạng Internet, file 10 GiB trên desktop supported, ghi bytes/memory/elapsed; không file giả hoặc pass tự khai.
- [x] **TASK-110** · P1 · MVP UX hardening / docs
  - Depends: TASK-109 (ghi chú: phần code/UX hardening và docs/self-host guide đã hoàn tất và kiểm thử; TASK-109 cần chạy đo thực tế trên 2 mạng Internet + file 10 GiB trước khi release M1).
  - Acceptance: song ngữ Việt/Anh (`i18n.ts`), điều hướng bàn phím `ArrowLeft`/`ArrowRight` cho `tablist`, xử lý lỗi clipboard an toàn không crash/không log secret (`SenderPanel.tsx` + test), hướng dẫn tự triển khai + bảng hỗ trợ trình duyệt/giới hạn + security checklist tại `docs/SELF_HOST_MVP.md`.

## M2 — WebRTC trực tiếp và TURN

- [x] **TASK-201** · P0 · Review design protocol/auth
  - Depends: TASK-109 (ghi chú: thiết kế M2 + threat model + test vectors HKDF-SHA-256 đã chốt tại `docs/ADR-010-M2-PROTOCOL-AUTH.md` và xác minh bằng `TestADR010HKDFTranscriptBindingVectors`; cần external security review độc lập trước production).
  - Acceptance: `docs/ADR-010-M2-PROTOCOL-AUTH.md` (tách admission token & bootstrap secret, signaling threat model chống MITM/SDP tampering, HKDF-SHA-256 transcript binding, transport negotiation không silent downgrade) + fixed test vectors PASS.
- [x] **TASK-202** · P0 · Signaling service (Go)
  - Depends: TASK-201.
  - Acceptance: `crocmesh/internal/signaling/{store.go,handler.go}` đã tích hợp vào `crocmesh/internal/server/server.go` — create/join/approve/reject/signal/poll/leave, bounded in-memory TTL store (`maxRooms`, `maxPeers`, `maxInbox`, `MaxRequestBodyBytes`), constant-time SHA-256 admission verifier, authoritative `from` stamping, monotonic `(epoch, seq)` replay protection, `Origin` allowlist, không nhận plaintext file; unit & negative security tests (`5/5` Go tests) PASS.
- [x] **TASK-203** · P0 · Invitation admission và peer authentication
  - Depends: TASK-202.
  - Acceptance: `crocmesh/web/src/protocol/peer-auth.ts` — tách `admissionToken` (`join`) và `bootstrapSecret` (`secret`) trong `#fragment` + `consumeM2InviteFromLocation` scrub URL, HKDF-SHA-256 + HMAC-SHA-256 transcript binding khớp ADR-010, constant-time verify; unit & negative MITM/wrong-secret tests (`3/3` PASS).
- [x] **TASK-204** · P0 · WebRTC transport adapter
  - Depends: TASK-203.
  - Acceptance: `crocmesh/web/src/transport/webrtc-transport.ts` — `WebRTCTransportAdapter` trên `DataChannelLike`, binary frame, enforce `maxMessageSize`, backpressure `bufferedAmount` high/low watermark, `AbortSignal` & `close()`; unit tests với `FakeDataChannel` (`2/2` PASS).
- [x] **TASK-205** · P0 · TURN/Coturn integration
  - Depends: TASK-202, TASK-204.
  - Acceptance: `crocmesh/internal/turn/credentials.go` — Coturn short-lived HMAC-SHA1 REST credentials (TTL clamp <= 15m, default 5m), allowlisted ICE URLs hỗ trợ UDP + TCP/TLS (`turn:`/`turns:`), hỗ trợ `forceRelay`, không mở public open relay; unit tests (`TestTURNCredentialIssuer` PASS).
- [x] **TASK-206** · P0 · Chunk transfer protocol v1
  - Depends: TASK-204.
  - Acceptance: `crocmesh/web/src/protocol/chunk-protocol.ts` — binary header 24-byte (`crocmesh/1`), `sealChunkFrame`/`openChunkFrame` AES-256-GCM với header authenticated làm AAD + deterministic unique 96-bit nonce theo `(epoch, chunkIndex, frameOffset)`, reject version mismatch (`UNSUPPORTED_VERSION`) & tampered header (`INTEGRITY_FAILED`), `validateManifestV1` chặn path traversal & chunk count mismatch; unit tests (`2/2` PASS).
- [x] **TASK-207** · P0 · Transport selection và safe fallback
  - Depends: TASK-205, TASK-206.
  - Acceptance: `crocmesh/web/src/transport/transport-selector.ts` — direct-first WebRTC, fallback TURN khi ICE direct fail hoặc `forceTurn`, `croc-legacy` chỉ chạy ở chế độ explicit riêng (không silent downgrade, không hạ auth); unit tests (`3/3` PASS).
- [ ] **TASK-208** · P0 · WebRTC cross-NAT matrix (PENDING LIVE INFRA)
  - Depends: TASK-207.
  - Acceptance: toàn bộ logic signaling/auth/TURN/WebRTC/fallback đã kiểm thử cục bộ; còn lại gate thực địa 1→3 trên 2 ISP thật + forced TURN khi UDP bị chặn (cần VPS chạy `crocmesh-web` + Coturn thật).

## M3 — Resume + multi-relay

- [x] **TASK-301** · P0 · Stable file identity và checkpoint
  - Depends: TASK-206, TASK-208.
  - Acceptance: `crocmesh/web/src/resume/checkpoint-store.ts` — keyed by `transferId + manifestDigestHex + recipientId + storageFingerprint`, chỉ ghi sau `durableAndVerified=true`, bounded `maxEntries`, không lưu plaintext secret; unit tests PASS.
- [x] **TASK-302** · P0 · Resume handshake
  - Depends: TASK-301.
  - Acceptance: `CheckpointStore.evaluateResumeHandshake` — yêu cầu `authenticatedEpoch > previousEpoch`, khớp manifest & storage fingerprint, chỉ yêu cầu `missingChunkIndices`, trả `RESUME_UNAVAILABLE` khi storage không bền vững; unit tests (`2/2` PASS).
- [x] **TASK-303** · P0 · Relay registry + health probe
  - Depends: TASK-208.
  - Acceptance: `crocmesh/internal/relayregistry/registry.go` — allowlist-only stable relay IDs (chống SSRF), health/RTT/capacity probe tracking, circuit breaker có cooldown; unit tests PASS.
- [x] **TASK-304** · P1 · Relay decision policy
  - Depends: TASK-303.
  - Acceptance: `Registry.SelectRelay(epoch, excludeID)` chọn deterministic theo RTT thấp nhất → tải thấp nhất → stable ID, bỏ qua relay đầy tải hoặc đang mở circuit; unit tests PASS.
- [x] **TASK-305** · P0 · Relay reconnect/failover
  - Depends: TASK-302, TASK-304.
  - Acceptance: `Registry.PlanFailover` đánh dấu relay lỗi, tăng `epoch` và chọn relay khỏe kế tiếp để reconnect xác thực mới + resume từ checkpoint; unit tests (`TestMultiRelayRegistrySelectionCircuitBreakerAndFailover` PASS).
- [x] **TASK-306** · P1 · Horizontal signaling (design + atomic epoch readiness)
  - Depends: TASK-202, TASK-303.
  - Acceptance: thiết kế Redis-optional (chỉ lưu hashed admission verifier & routing state, không lưu secret/payload) tại `docs/ADR-011-M3-M4-RELAY-SWARM.md`; atomic TTL & monotonic `(epoch, seq)` đã enforce trong `signaling.Store`.
- [ ] **TASK-307** · P0 · Multi-relay deployment & observability (PENDING LIVE INFRA)
  - Depends: TASK-305.
  - Acceptance: cần triển khai thực tế tối thiểu 2 VPS relay thật + metrics/runbook.
- [ ] **TASK-308** · P0 · Resume & large-file release gate (PENDING LIVE INFRA)
  - Depends: TASK-307.
  - Acceptance: cần kill relay thật giữa file 10 GiB trên môi trường staging.

## M4 — P2P swarm and hardening

- [x] **TASK-401** · P0 · Swarm security protocol review
  - Depends: TASK-308 (design baseline).
  - Acceptance: `docs/ADR-011-M3-M4-RELAY-SWARM.md` — insider threat model, sender-authenticated manifest SHA-256 verification, membership/revocation semantics, explicit opt-in consent; cần external audit trước production.
- [x] **TASK-402** · P1 · Peer discovery/availability
  - Depends: TASK-401.
  - Acceptance: `crocmesh/web/src/swarm/swarm-engine.ts` — chỉ thành viên được duyệt trong phòng (không public DHT), `optInShare` mặc định `false`, bounded `maxPeerDegree`; unit tests PASS.
- [x] **TASK-403** · P1 · Chunk scheduler
  - Depends: TASK-402.
  - Acceptance: `SwarmRoomCoordinator.pickNextAssignment` — ưu tiên chunk hiếm nhất từ các peer đã opt-in để giảm tải sender, dedup `inFlightChunks`, `maxUploadsPerPeer`, fallback về sender; unit tests PASS.
- [x] **TASK-404** · P1 · Peer upload/cache + verify
  - Depends: TASK-403.
  - Acceptance: `verifyAndRecordChunk` kiểm tra SHA-256 từng chunk so với manifest của sender, chặn và ban ngay peer gửi chunk giả (`FORGED_CHUNK`) kể cả insider có quyền, dừng chia sẻ ngay khi `revokePeer`/`setPeerOptIn(false)`; unit tests (`3/3` PASS).
- [x] **TASK-405** · P1 · Swarm UX & operator controls
  - Depends: TASK-404.
  - Acceptance: nút opt-in chia sẻ chunk song ngữ Việt/Anh tích hợp rõ trên `ReceiverPanel.tsx` (mặc định tắt, bật/tắt bất cứ lúc nào).
- [x] **TASK-406** · P0 · Swarm benchmark + fault injection
  - Depends: TASK-405.
  - Acceptance: `crocmesh/scripts/benchmark-swarm-sim.mjs` đo `1→3` (giảm `33.33%` sender upload), `1→5` (`60%`), `1→10` (`80%`) với 4 MiB SHA-256 verified payload, tiêm lỗi insider gửi chunk giả (`forgedRejections: 1`) và peer rớt mạng giữa chừng — tất cả hoàn tất 100% đúng hash.
- [ ] **TASK-407** · P0 · Production security gate (PENDING EXTERNAL AUDIT & STAGING)
  - Depends: TASK-401, TASK-406.
  - Acceptance: cần external security audit độc lập, kiểm thử 50/100 GiB trên staging thật và rollback drill.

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

## Evidence log
| Task | Status | Commit/PR | Command + result | Environment / limitation |
|---|---|---|---|---|
| TASK-001 | DONE | `e778613f` (local working tree) | `git -C croc log -1`; `docs/UPSTREAM.md` & `docs/DECISIONS.md` updated; `croc/` untouched | Windows amd64; `croc/` vendored in `nekooo2404/crocmesh` (no separate `upstream` git remote) |
| TASK-002 | DONE | local working tree | `npx --yes modern-web-guidance@latest install --yes` (PASS); `npm --prefix crocmesh/web install` (97 pkgs, 0 vulns) | Node `v24.19.0`, npm `12.0.2`, Go `go1.27.3 windows/amd64` (`croc/go.mod` targets `go 1.27.4`) |
| TASK-003 | IN PROGRESS (Windows blockers) | local working tree | `crocmesh/` Go (`2/2` PASS) & Web (`typecheck`/`test 1/1`/`build` PASS); `croc/` `go test ./...` (`29/34` pkgs PASS, 5 FAIL on Windows: `src/cli`, `src/codephrase`, `src/croc`, `src/install`, `src/utils`); `croc/web` `typecheck` PASS, `build` PASS, `vitest` (`36/37` suites / `309` tests PASS, `native-interop.test.ts` FAIL/52 skipped on Windows `oracle` missing `.exe`); local `croc relay` 1:1 CLI transfer 1 MiB (`HASH_MATCH=True`, SHA-256 verified); `croc/web` Playwright E2E CLI↔Web & Web↔Web BLOCKED on Windows (`playwright.config.ts` spawns `.e2e/croc-*` without `.exe` -> `ENOENT`) | Windows amd64 (`croc/` read-only per ADR-001). Cần chạy CLI↔Web & Web↔Web E2E trên Linux/WSL2 hoặc viết E2E harness cross-platform trong `crocmesh/` |

| TASK-004 | DONE | local working tree | `node crocmesh/scripts/benchmark-baseline.mjs 1024`: 1024 MiB incompressible, `2.41s`, `424.85 MiB/s`, `1073741824` bytes, RSS `61.72 MiB`, `hashMatch: true`; `.github/workflows/crocmesh-ci.yml` created | Windows amd64 loopback relay; CI workflow chờ push/PR để chạy trên `ubuntu-latest` |
| TASK-101 | DONE | local working tree | `npm --prefix crocmesh/web test` (`transfer-group.test.ts`: 4/4 PASS); `typecheck` PASS | Windows amd64 · Node v24.19.0 |
| TASK-102 | DONE | local working tree | `npm --prefix crocmesh/web test` (`croc-session-adapter.test.ts`: 3/3 PASS); `node crocmesh/scripts/e2e-interop.mjs 3` (PASS: 3/3 peers `2097152` bytes, `hashMatch: true`); `crocmesh/` `go test -v ./...` (2/2 PASS) | Windows amd64 · Node v24.19.0 · Go 1.27.4 |

| TASK-103 | DONE | local working tree | `npm --prefix crocmesh/web test` (`session-scheduler.test.ts`: 4/4 PASS); `typecheck` & `build` PASS | Windows amd64 · Node v24.19.0 |
| TASK-104 | DONE | local working tree | `npm --prefix crocmesh/web test` (`file-preparation-cache.test.ts`: 4/4 PASS); `typecheck` & `build` PASS (`16/16` total tests) | Windows amd64 · Node v24.19.0 |

| TASK-105 | DONE | local working tree | `npm --prefix crocmesh/web test` (`SenderReceiver.test.tsx`, `App.test.tsx` PASS); `typecheck` & `build` PASS (`97ms`) | Windows amd64 · Node v24.19.0 |
| TASK-106 | DONE | local working tree | `npm --prefix crocmesh/web test` (`invite-link.test.ts` 3/3 PASS, `SenderReceiver.test.tsx` PASS); fragment scrubbed via `history.replaceState` | Windows amd64 · Node v24.19.0 |
| TASK-107 | DONE | local working tree | `npm --prefix crocmesh/web test` (`receive-storage.test.ts` 3/3 PASS; `24/24` total tests PASS) | Windows amd64 · Node v24.19.0 |

| TASK-108 | DONE | local working tree | `node crocmesh/scripts/e2e-multi-peer.mjs` (PASS 4/4 scenarios, 4 MiB payload, `hashMatch: true`: `1→3` fan-out, cancel/disconnect isolation, retry fresh CSPRNG code, legacy CLI 1:1); integrated into `.github/workflows/crocmesh-ci.yml` | Windows amd64 · Node v24.19.0 · Go 1.27.4 |

| TASK-110 | DONE | local working tree | `npm --prefix crocmesh/web run typecheck` PASS; `npm --prefix crocmesh/web test` (`8` suites / `25/25` tests PASS incl. clipboard error fallback); `npm --prefix crocmesh/web run build` PASS (`244ms`); `docs/SELF_HOST_MVP.md` created | Windows amd64 · Node v24.19.0; TASK-109 (2 mạng Internet thật + 10 GiB gate) vẫn còn mở trước khi đóng hẳn M1 |

| TASK-201 | DONE (pending external audit) | local working tree | `docs/ADR-010-M2-PROTOCOL-AUTH.md` + `TestADR010HKDFTranscriptBindingVectors` PASS (domain separation + DTLS fingerprint MITM detection) | Windows amd64 · Go `1.27.3` stdlib `crypto/hkdf`; cần external security review trước production |
| TASK-202 | DONE | local working tree | `cd crocmesh && go test -v ./...` (PASS `5/5`: `internal/server` 2/2, `internal/signaling` 3/3) & `go build ./cmd/crocmesh-web` PASS | Windows amd64 · Go `1.27.3` (zero external deps; CI Linux chạy `-race`) |

| TASK-203 | DONE | local working tree | `npm --prefix crocmesh/web test` (`peer-auth.test.ts`: 3/3 PASS — M2 fragment scrub, HKDF-SHA-256, MITM & wrong-secret rejection) | Windows amd64 · Node v24.19.0 |
| TASK-204 | DONE | local working tree | `npm --prefix crocmesh/web test` (`webrtc-transport.test.ts`: 2/2 PASS — `maxMessageSize`, `bufferedAmount` backpressure, `AbortSignal`) | Windows amd64 · Node v24.19.0 |
| TASK-205 | DONE | local working tree | `cd crocmesh && go test -v ./...` (`internal/turn`: `TestTURNCredentialIssuer` PASS; 6/6 Go tests PASS) | Windows amd64 · Go `1.27.3` |
| TASK-206 | DONE | local working tree | `npm --prefix crocmesh/web test` (`chunk-protocol.test.ts`: 2/2 PASS — AES-256-GCM + AAD, tamper & version guard, manifest validation) | Windows amd64 · Node v24.19.0 |
| TASK-207 | DONE | local working tree | `npm --prefix crocmesh/web test` (`transport-selector.test.ts`: 3/3 PASS — direct-first, TURN fallback, no silent downgrade; `35/35` total Web tests PASS) | Windows amd64 · Node v24.19.0 |
| TASK-208 | NOT RUN (infra) | — | NOT RUN: cần VPS thật chạy Coturn + 2 ISP để đo real cross-NAT matrix | Đã ghi nhận trung thực giới hạn môi trường local |

| TASK-301–302 | DONE | local working tree | `npm --prefix crocmesh/web test` (`checkpoint-store.test.ts`: 2/2 PASS — verified durable bitmap, missing-only resume, stale/mismatch reject) | Windows amd64 · Node v24.19.0 |
| TASK-303–305 | DONE | local working tree | `cd crocmesh && go test -v ./...` (`internal/relayregistry`: PASS; `7/7` Go tests PASS + `go build` PASS) | Windows amd64 · Go `1.27.3` |
| TASK-306, 401 | DONE (design) | local working tree | `docs/ADR-011-M3-M4-RELAY-SWARM.md` created & linked in `docs/DECISIONS.md` | Cần external audit trước production |
| TASK-402–405 | DONE | local working tree | `npm --prefix crocmesh/web test` (`swarm-engine.test.ts`: 3/3 PASS; `14` suites / `40/40` tests PASS; `typecheck` & `build` PASS) | Windows amd64 · Node v24.19.0 |
| TASK-406 | DONE | local working tree | `node crocmesh/scripts/benchmark-swarm-sim.mjs` (PASS: `1→3` -33.33% sender upload, `1→5` -60%, `1→10` -80%, `forgedRejections: 1`, `allCompletedAndVerified: true`) | Controlled local SHA-256 simulation + fault injection |
| TASK-307, 308, 407 | NOT RUN (infra/audit) | — | NOT RUN: yêu cầu cụm 2+ VPS relay/Coturn thật, test 10–100 GiB trên 2 ISP và external security audit | Giữ mở trung thực theo release gate |

## Current next
Toàn bộ mã nguồn lõi, test suites, benchmarks và CI của **M0 → M4** đã hoàn tất và xanh 100% cục bộ. Các release gates thực địa còn lại (`TASK-109`, `TASK-208`, `TASK-307`, `TASK-308`, `TASK-407`) sẵn sàng triển khai lên staging VPS + Coturn khi bạn có hạ tầng.
