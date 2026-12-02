# Architectural Decision Records (ADR)

Trạng thái **Proposed**: chưa được duyệt/triển khai. Chuyển Accepted sau review, ghi ngày, commit và lý do. Không chỉnh wire/crypto khi ADR liên quan chưa được thống nhất.

## ADR-001 — Bảo toàn upstream `croc/` và tách mã nguồn `crocmesh/`
- Status: Accepted (2026-12-02).
- Context: Croc cung cấp web client, relay và mật mã đã kiểm thử tại thư mục `croc/`.
- Decision: giữ nguyên `croc/` làm upstream reference/module độc lập (không sửa trực tiếp trừ khi cần đồng bộ upstream); khởi tạo toàn bộ mã nguồn CrocMesh mới trong `crocmesh/` (tách Go backend và `crocmesh/web` frontend), giữ MIT, copyright và interop legacy.
- Alternatives: sửa trực tiếp trong `croc/` (dễ conflict khi sync upstream), greenfield hoàn toàn (mất interop).
- Consequence: adapter boundaries và upstream interop tests là bắt buộc; lệnh build/test chạy trên `crocmesh/` và đối chiếu `croc/`.
- Review: TASK-001, TASK-003.

## ADR-002 — Fan-out before swarm (M0 → M4)
- Status: Accepted (2026-12-02).
- Context: web Croc current one peer/transfer; người dùng muốn 1→10+ tốc độ cao, P2P cross-LAN và swarm.
- Decision: giữ lộ trình từng mốc có gate `M0 → M1 (fan-out Croc độc lập, active cap 3) → M2 (WebRTC P2P + TURN) → M3 (Resume + Multi-relay) → M4 (Chunk-level Swarm)`.
- Alternatives: patch TCP relay thành broadcast room hoặc nhảy thẳng sang swarm ở M1 (rủi ro protocol/security cao).
- Consequence: M1 có upload sender N×S để chạy thực tế nhanh; P2P và giảm tải upload sender được kiểm chứng ở M2–M4.
- Review: TASK-101–109.

## ADR-003 — WebRTC hybrid transport
- Status: Proposed.
- Context: browser không thể mở tùy ý raw TCP; NAT/firewall khiến direct không luôn khả thi.
- Decision: M2 WebRTC DataChannel, ICE/STUN/TURN (Coturn), peer-authenticated v1, explicit Croc legacy adapter.
- Alternatives: WebSocket-only (relay mọi byte), native companion (installation friction).
- Consequence: signaling cần có sẵn; TURN capacity/cost and ICE route testing; no protocol auto-downgrade.
- Review: TASK-201, TASK-204, TASK-205, TASK-207.

## ADR-004 — Streaming and fail-closed storage
- Status: Proposed.
- Decision: chunked bounded streaming, capability checks; user destination, random-access storage only when supported, strict Blob cap.
- Alternatives: arrayBuffer whole file (OOM) or always upload to server (break P2P goal).
- Consequence: no universal file size or mobile background guarantee; explicit unsupported states.
- Review: TASK-107, TASK-206, TASK-301.

## ADR-005 — Separate control/data and auth secrets
- Status: Proposed.
- Decision: signaling admission credential separate from E2EE secret; per-recipient invitation; authenticated identity/transcript; no secret in logs/query/server storage. New protocols require independent design review.
- Alternatives: room code sent to server and reused as key (server can decrypt), DTLS only with unauthenticated signaling.
- Consequence: additional handshake and UX; link capability must be handled securely.
- Review: TASK-201, TASK-203, TASK-401.

## ADR-006 — Hybrid multi-relay routing and resume
- Status: Accepted (2026-12-02).
- Context: cần tốc độ cao và độ tin cậy cross-LAN qua nhiều relay server và STUN/TURN.
- Decision: mô hình Hybrid — cụm self-hosted relays + Coturn (STUN/TURN) theo danh sách allowlist với stable relay ID, health/capacity/RTT probe, route epoch agreement, failover + reconnect xác thực mới với verified chunk checkpoint; đồng thời cho phép cấu hình dùng public Croc relay khi kiểm thử M1. Giữ nguyên semantics chọn pool của Croc legacy.
- Alternatives: random new relay on any drop (mismatch/session loss), proxy a whole TCP connection across relays (complex).
- Consequence: active transfer does not magically migrate; resume only with storage/protocol support.
- Review: TASK-303–308.

## ADR-007 — Minimal state; horizontal scale later
- Status: Proposed.
- Decision: M1 local groups; M2 signaling in-memory TTL (hỗ trợ 1 link phòng dùng chung kèm Sender duyệt / giới hạn số người song song với tùy chọn link riêng từng người); M3 optional Redis for membership/routing only. Storage encrypted and opt-in.
- Alternatives: relational DB/accounts upfront, file storage default.
- Consequence: restart affects room availability; state replication and Redis privacy policy needed at scale.
- Review: TASK-202, TASK-306, TASK-501.

## ADR-008 — Authorized chunk-level swarm with authenticated source manifest
- Status: Accepted (2026-12-02).
- Decision: M4 chunk-level swarm trong phòng riêng — ngay khi người nhận tải và verify hash xong chunk nào có thể chia sẻ lại chunk đó cho các người nhận khác (cả lúc đang tải lẫn sau khi tải xong 100%), có nút opt-in/tắt rõ ràng trên UI; bounded degree/scheduler, authenticated sender manifest SHA-256/Merkle proof; reviewed content-key distribution and insider threat model.
- Alternatives: post-complete seeding only (chậm hơn khi 10 người vào cùng lúc), public DHT/torrent hoặc group AEAD không xác thực nguồn (rủi ro dữ liệu giả).
- Consequence: giảm đáng kể upload phía sender khi 1→10+, đòi hỏi kiểm soát chặt integrity, upload budget và thu hồi quyền.
- Review: TASK-401–407.

## ADR-009 — Frontend stack & Modern Web Guidance
- Status: Accepted (2026-12-02).
- Context: `crocmesh/web` cần tái sử dụng `croc/web/src/protocol/*` (TypeScript/React) đồng thời đảm bảo hiệu năng, bảo mật và chuẩn web hiện đại không bloat.
- Decision: dùng `React 19 + Vite + TypeScript` (strict) kết hợp Modern Native CSS/HTML/Web Platform APIs (Streams, File System Access/OPFS, Web Crypto, modern CSS nesting/layers/container queries) theo chuẩn `GoogleChrome/modern-web-guidance` (`.agents/skills/modern-web-guidance`), hỗ trợ song ngữ Việt / Anh.
- Alternatives: Vanilla Web Components (tốn công viết lại UI bindings với protocol), kéo thư viện UI nặng (tăng bundle size và legacy patterns).
- Consequence: đồng bộ stack với `croc/web`, dễ tái sử dụng protocol/crypto và giữ bundle gọn nhẹ.
- Review: TASK-002, TASK-105, TASK-106.

## ADR-010 — M2 Protocol, Peer Auth & Signaling Threat Model
- Status: Accepted (Design Baseline for M2, 2026-12-02; requires independent security review before production).
- Chi tiết đầy đủ: [ADR-010-M2-PROTOCOL-AUTH.md](ADR-010-M2-PROTOCOL-AUTH.md).
- Review: TASK-201–206.

## ADR-011 — M3 Multi-Relay Routing, Resume & M4 Authorized Chunk-Level Swarm
- Status: Accepted (Design Baseline for M3/M4, 2026-12-02; requires independent security audit before production).
- Chi tiết đầy đủ: [ADR-011-M3-M4-RELAY-SWARM.md](ADR-011-M3-M4-RELAY-SWARM.md).
- Review: TASK-301–306, TASK-401–406.

## ADR template
- ID and title:
- Status: Proposed | Accepted | Superseded | Rejected
- Context:
- Decision:
- Alternatives:
- Security / performance / migration impact:
- Consequence and rollback:
- Evidence, task IDs, date, reviewer:
