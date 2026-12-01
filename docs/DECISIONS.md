# Architectural Decision Records (ADR)

Trạng thái **Proposed**: chưa được duyệt/triển khai. Chuyển Accepted sau review, ghi ngày, commit và lý do. Không chỉnh wire/crypto khi ADR liên quan chưa được thống nhất.

## ADR-001 — Fork và bảo toàn upstream
- Status: Proposed.
- Context: Croc cung cấp web client, relay và mật mã đã kiểm thử.
- Decision: fork upstream pinned; module CrocMesh tách riêng; giữ MIT, copyright, interop. Không rewrite source hay push upstream.
- Alternatives: greenfield (tốn công và mất interop), direct rewrite (khó cập nhật security).
- Consequence: adapter boundaries và upstream merge tests là bắt buộc.
- Review: TASK-001, TASK-003.

## ADR-002 — Fan-out before swarm
- Status: Proposed.
- Context: web Croc current one peer/transfer; người dùng muốn 1→N.
- Decision: M1 independent Croc session per recipient, distinct invitation; shared file prep only; active cap 3.
- Alternatives: patch TCP relay thành broadcast room hoặc swarm ngay (rủi ro protocol/security).
- Consequence: upload sender N×S; đạt multi-receiver nhanh mà chưa là direct browser P2P.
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

## ADR-006 — Multi-relay routing and resume
- Status: Proposed.
- Decision: stable allowlisted relay ID, health/capacity/RTT, route epoch agreement; reconnect with fresh authentication and verified chunk checkpoint. Preserve legacy Croc ordered pool selection.
- Alternatives: random new relay on any drop (mismatch/session loss), proxy a whole TCP connection across relays (complex).
- Consequence: active transfer does not magically migrate; resume only with storage/protocol support.
- Review: TASK-303–308.

## ADR-007 — Minimal state; horizontal scale later
- Status: Proposed.
- Decision: M1 local groups; M2 signaling in-memory TTL; M3 optional Redis for membership/routing only. Storage encrypted and opt-in.
- Alternatives: relational DB/accounts upfront, file storage default.
- Consequence: restart affects room availability; state replication and Redis privacy policy needed at scale.
- Review: TASK-202, TASK-306, TASK-501.

## ADR-008 — Authorized swarm with authenticated source manifest
- Status: Proposed.
- Decision: M4 opt-in peer redistribute, bounded degree/scheduler, authenticated sender manifest SHA-256/Merkle proof; reviewed content-key distribution and insider threat model.
- Alternatives: public DHT/torrent or group AEAD without source integrity (unauthorized/corrupt data risk).
- Consequence: lower potential sender upload, higher complexity, peer uplink dependency, limits on revocation.
- Review: TASK-401–407.

## ADR template
- ID and title:
- Status: Proposed | Accepted | Superseded | Rejected
- Context:
- Decision:
- Alternatives:
- Security / performance / migration impact:
- Consequence and rollback:
- Evidence, task IDs, date, reviewer:
