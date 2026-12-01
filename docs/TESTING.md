# Testing & performance plan

Mục đích: chứng minh tính đúng, tốc độ thực tế, độ bền file lớn, cross-network, integrity và bảo mật. Không có kết quả CrocMesh thực tế tại ngày tạo file này.

## 1. Layered tests
| Layer | Cases | Tool dự kiến |
|---|---|---|
| Unit TS | state machine, scheduler, manifest validation, limits, abort/backpressure | upstream Vitest |
| Unit Go | room, TTL, permissions, rate limit, relay health/allowlist | go test, race khi hỗ trợ |
| Protocol | upstream Go↔TS vectors; new v1 acceptance/tampering/replay | upstream harness + fixtures mới |
| Integration | real gateway/relay, 1→N, reconnect, forced TURN | isolated processes/Docker |
| Browser E2E | upload/download, peer UI, permissions, cross-tab, integrity | upstream Playwright |
| Network | 2 ISP, NAT/CGNAT, varying RTT/loss, relay kill | controlled lab + real networks |
| Perf | throughput, heap/buffers, concurrent peers, CPU | repeatable benchmark |
| Security | auth, privacy logs, DoS/limits, path traversal | negative tests, review |

## 2. Baseline commands (verify on pinned upstream)
```bash
go version
node --version
npm --version
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
go test ./...
# Browser install if required, use web directory and upstream instructions.
# npm --prefix web run test:e2e
```
Upstream web production build may embed assets and require Go build + SSH WASM; follow web/README.md and Makefile at pinned revision. Do not assume tests can run without dependencies or toolchain. Keep E2E ports, temp config directories and relay isolated.

## 3. Acceptance scenarios
| ID | Milestone | Scenario | Pass condition |
|---|---|---|---|
| T01 | M0 | CLI→browser, browser→CLI, browser↔browser via relay | Same bytes/hash; upstream smoke passes |
| T02 | M1 | Sender → 3 recipients | all verified, per-peer progress; no shared session secret |
| T03 | M1 | One peer accepts, one slow, one rejects | successful peer unaffected; rejected peer receives no payload |
| T04 | M1 | Cancel peer, then cancel group | queues, memory, workers/sockets released |
| T05 | M1 | 10 GiB supported desktop | hash matches, buffer bounded, no whole-file Blob |
| T06 | M1 | No disk API/quota exhausted, unsupported browser | explicit fallback limit/error; no false complete |
| T07 | M2 | Two networks, ICE direct success | candidate pair shows non-relay, transfer verified |
| T08 | M2 | Forced TURN, UDP blocked | relay candidate path, transfer verified or documented network failure |
| T09 | M2 | Relay-only privacy mode | no direct route used; verify configuration, no anonymity promise |
| T10 | M2 | Invalid offer/join/replay/wrong secret/tamper | reject before payload/commit, no leak |
| T11 | M3 | Interrupt mid-file, reconnect | durable verified chunks not re-requested; hash matches |
| T12 | M3 | Relay A killed, relay B available | reconnect with fresh auth, resume; correct checkpoint |
| T13 | M3 | Browser tab closes/reopen or file mutated | resume only if supported and validated; otherwise clear restart |
| T14 | M3 | Registry/room replica unavailable | TTL/retry policy; no cross-room misroute |
| T15 | M4 | 1→3/5/10 swarm | sender upload reduction measured, all receivers verify |
| T16 | M4 | Corrupt/malicious swarm peer | corrupt chunk rejected, healthy peer continues |
| T17 | All | Secret URL, log scan, path/oversized/DoS | no forbidden data; bounds enforced |
| T18 | M4 | 50/100 GiB where storage supports | no linear buffer growth; completed verify; disclose platform constraints |

T01–T18 are proposed test IDs, not tests already implemented. Avoid sharing real personal files. Generate deterministic synthetic, incompressible fixtures with separate known SHA-256.

## 4. Browser / environment matrix
- Chromium desktop, Firefox desktop, WebKit/Safari where supported; mobile viewport and actual mobile device smoke. Report exact versions, OS, API capabilities.
- Native CLI upstream pinned (compatibility mode only); new WebRTC not claimed CLI-compatible.
- Same LAN, separate LANs/ISPs, v4/v6, CGNAT if accessible, enterprise firewall, UDP blocked, TURN UDP/TCP/TLS.
- If external real network test not available, state limitation; emulation/local cross-context is not evidence of Internet NAT traversal.
- Storage: filesystem picker, worker download, limited Blob fallback, permission reject, disk full, refresh/close.

## 5. Benchmark protocol
1. Record commit SHA, OS/browser/toolchain, CPU/RAM, disk, relay region/spec, network RTT/upload/download, transfer mode, compression, number of peers.
2. Use synthetic incompressible fixtures: 1 GiB baseline, 10 GiB M1/M3, 50/100 GiB M4 only on supported environments. Also empty file, many small files, filenames unicode.
3. Start timing after source selection with explicit boundary (prepare vs transfer vs verify durations); measure all separately.
4. At least 3 runs per condition where feasible; median and range/p95 only with sufficient samples. No cherry-picking.
5. Metrics: logical bytes/files, sender network TX (including retransmits), per-peer RX, relay traffic, verified ACK bytes, wall time, throughput MiB/s, CPU, queue high water, worker heap/browser RSS, disk IO, retries.
6. Test slow peer alongside fast peers, wire corruption, relay kill at known progress; document missing/retransmitted chunks.
7. Compare with same hardware/network upstream 1:1 and fan-out; swarm improvement must be measured under controlled conditions.
8. Cleanup fixtures and state; don't commit multi-GB files or logs containing secrets.

Throughput MiB/s = verified plaintext bytes / elapsed seconds / 2^20.
Fan-out lower bound sender upload bytes ≈ N × size, excluding overhead. A good benchmark must expose, not hide, relay and protocol overhead.

## 6. Resource / integrity gates
- Memory budget bounded relative to configured concurrent peers/chunk buffers, not total file size. Instrument queues, allocations, heap and OS RSS separately.
- No full-file in-memory fallback for large files. Detect unsupported destination upfront.
- Sender/receiver status "completed" only after verification as defined by protocol.
- All acceptance cases for milestone run and recorded. Legacy interop cannot regress.
- Crypto/protocol changes require vectors, negative tests, review; inspect security policy.
- Critical/high security issues blocking intended deployment resolved or release withheld.
- Staging smoke, at least one real cross-network scenario, rollback runbook before public release.

## 7. Result note template
```text
Task / test IDs:
Commit, upstream pin:
Date / OS / browser / toolchain:
Mode / relay / network / file fixture:
Command:
Result: PASS | FAIL | NOT RUN
Verified bytes + hash:
Time / throughput / sender TX / peak buffers:
Notes, limitations, reproducibility:
Artifact or CI URL (redacted):
```
