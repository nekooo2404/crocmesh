# Architecture — CrocMesh

Trạng thái: bản thiết kế, các component mới chưa triển khai. Xem PLAN.md và ADR trong DECISIONS.md.

## 1. Topology

```mermaid
flowchart LR
    A[Sender browser]
    B[Receiver A browser]
    C[Receiver B browser]
    D[Receiver C browser]
    S[Signaling service]
    T1[TURN region 1]
    T2[TURN region 2]
    G[Croc web gateway]
    R[Croc TCP relay]
    S -. WSS control .- A
    S -. WSS control .- B
    S -. WSS control .- C
    S -. WSS control .- D
    A <-->|WebRTC direct| B
    A <-->|WebRTC direct| C
    A <-->|ICE fallback| T1
    T1 <-->|Encrypted transport| D
    A -. alternate TURN .- T2
    A <-->|Legacy Croc WSS| G
    G <-->|Opaque bytes| R
    G <-->|Legacy Croc WSS| B
```

Croc mode và WebRTC mode là hai protocol/session khác nhau. TURN không phải Croc relay. Diagram mô tả các lựa chọn, không phải một file luôn đi qua mọi đường.

### Control plane
- M1: group local tại sender, invite/code khác nhau cho từng recipient, Croc relay pairing upstream.
- M2+: room signaling, sender approval, peer directory, exchange SDP/ICE, credential issuance.
- M3+: relay registry, health, route policy, session epoch, optional Redis.
- Không lưu file content, key, raw invite secret hoặc manifest plaintext (metadata control tối thiểu cần thiết vẫn lộ cho operator).
- HTTPS/WSS, authenticated roles, TTL, per-IP/room quotas, bounded messages.
- Signaling server không xác thực thay cho E2EE peer handshake.

### Data plane
- Adapter Croc legacy: `web/src/protocol/client.ts`, `engine.ts`, `storage.ts`; một phiên cho một receiver, một code riêng.
- Adapter WebRTC (planned): RTCPeerConnection + DataChannel SCTP/DTLS/ICE; STUN để tìm đường, TURN nếu phải relay; separate application-layer authenticated encryption.
- Streaming/chunk manager, hash worker, scheduler, file sink, resume journal.
- Swarm (M4): authorized peers chia sẻ chunk đã verify, không public DHT.
- Opt-in store nếu được bật: Croc encrypted stored mode, tách khỏi live P2P.

## 2. Component ownership

| Component (planned) | Responsibilities | Không làm |
|---|---|---|
| TransferGroup | group ID, file references, slots, aggregation | crypto, socket I/O |
| PeerSession | peer state, lifecycle, cancellation, local metrics | global shared mutable crypto |
| CrocAdapter | gọi upstream 1:1 | thay base wire format |
| WebRTCAdapter | ICE/SDP, DataChannel, backpressure, close | tự quyết quyền tham gia |
| FileSource | read slice/stream, stable file fingerprint | đọc toàn bộ file |
| FileSink | write, verify, finalize, abort, capability | overwrite âm thầm |
| ChunkScheduler | bounded in-flight, retry, fair allocation | tự ý downgrade encryption |
| CheckpointStore | verified chunk ranges + manifest/transfer identity | lưu plaintext key |
| RoomService | create/join/approve/leave + TTL | lưu file hoặc key |
| RelayRegistry | allowlisted server id, probe, capacity | proxy arbitrary destinations |
| RelayDecision | route + retry policy, both-end agreement | migrate TCP state magically |

## 3. Cấu trúc mở rộng (minh họa, kiểm tra upstream trước khi tạo)

```text
cmd/
  croc/                    # upstream
  croc-web/                # upstream
  signaling/               # M2+
src/
  room/                    # M2+
  signaling/               # M2+
  relaymanager/            # M3+
web/src/
  protocol/                # upstream, bảo toàn
  mesh/
    domain/group.ts
    domain/peer-session.ts
    transports/croc.ts
    transports/webrtc.ts
    transfer/scheduler.ts
    transfer/file-source.ts
    transfer/file-sink.ts
    transfer/manifest.ts
    transfer/checkpoint.ts
    transfer/swarm.ts
    rooms/signaling-client.ts
    components/
deploy/                    # M2+, templates sau khi code tồn tại
docs/
```

## 4. Interface boundaries (draft TypeScript)

```ts
type PeerId = string;
type RouteKind = "croc-relay" | "webrtc-direct" | "webrtc-turn";
type SessionState =
  | "queued" | "waiting" | "authenticating" | "awaiting-approval"
  | "transferring" | "verifying" | "completed"
  | "reconnecting" | "failed" | "cancelled" | "rejected";

interface PeerSession {
  readonly peerId: PeerId;
  readonly route: RouteKind;
  start(signal: AbortSignal): Promise<void>;
  cancel(reason?: string): void;
}

interface BinaryTransport {
  send(frame: Uint8Array, signal: AbortSignal): Promise<void>;
  receive(signal: AbortSignal): AsyncIterable<Uint8Array>;
  close(reason?: string): Promise<void>;
}
```

Đây là interface định hướng; M1 adapter có thể đóng gói toàn bộ sendFiles(), không cần ép upstream sang BinaryTransport khi chưa có protocol mới. Mỗi session sở hữu state, AbortController, crypto context, metrics. Shared file hash cache không được lưu các session keys.

## 5. State machines

- Group: idle → preparing → active → completed/partial/failed/cancelled. `completed` chỉ khi tất cả intended recipients hoàn tất verified; partial nếu có thành công và lỗi/cancel riêng.
- Peer: queued → waiting → authenticating → awaiting-approval → transferring → verifying → completed.
- Các state hoạt động có thể chuyển failed/cancelled/rejected tùy ngữ cảnh. Chỉ trạng thái recoverable mới đi reconnecting → authenticating → transferring; retry phải bounded.
- Peer terminal không quay lại active cùng lifecycle; retry tạo attempt/session mới, cùng logical recipient nếu phù hợp.
- ACK/chunk checkpoint chỉ sau verify + durable write; tiến độ sender là bytes ACK, không chỉ bytes enqueue. Croc legacy dùng semantics callback upstream, ghi rõ khi progress chưa phải durable.

## 6. Luồng triển khai

M1:
1. Sender chọn file, chuẩn bị hash/file list một lần hoặc cache an toàn.
2. Tạo N slot; sinh ngẫu nhiên code riêng cho mỗi slot, map relay theo upstream nếu cần.
3. Người dùng copy link/mã từng slot; invite secret không vào URL query mới; mỗi slot giữ riêng.
4. Scheduler chạy tối đa 3 sendFiles độc lập; nhận dữ liệu qua Croc adapter, gọi progress.
5. Receiver chấp nhận offer, chọn sink, verify; bất kỳ slot lỗi không chặn slot khác.

M2+:
1. Tạo room opaque ID và per-peer invitation; receiver trình admission token.
2. Sender xem yêu cầu tham gia, approve; xác thực peer với secret/handshake riêng và bind identities/SDP fingerprint.
3. Exchange authenticated signaling, negotiate viable ICE path; DataChannel open.
4. Gửi manifest đã xác thực, receiver chọn sink/refuse, gửi missing ranges hoặc ready.
5. Transfer frames; kiểm soát buffer và limits; verify + ACK; kết thúc full integrity.
6. Nếu disconnect, fresh authentication + checkpoint resume theo M3. Nếu đổi sang Croc legacy, yêu cầu phiên mới, không giả định chuyển checkpoint tương thích.

## 7. Storage và browser capability
- File System Access: dùng picker khi hỗ trợ và user gesture/permission hợp lệ; xử lý file conflict, disk-full, permission revoked.
- OPFS hoặc durable browser storage: chỉ khi quota, quyền và durability thực tế phù hợp; metadata checkpoint không chứa secret; clear/expire.
- Streaming download: chỉ phù hợp sequential nếu không có random access; không hứa resume sau tab đóng.
- Blob fallback: cap bảo thủ; upstream khảo sát dùng mức 256 MiB cho fallback. Không nâng cap mặc định để cố truyền 10 GiB.
- Desktop browser-first; mobile/safari limitations phải được đo. Không quảng cáo unlimited.

## 8. Scalability
- Fan-out sender cost ≈ N×S, relay ingress/egress tương ứng. Lựa chọn server tốt giảm congestion/latency, không nhân băng thông upload người gửi.
- Mỗi peer bounded queue, active cap, global budget. Scheduler lấy dung lượng còn khả dụng và không để peer chậm block peer khác.
- Swarm giới hạn degree, cache/retention, upload opt-in, fairness; sender seed chunks least available. Group membership authenticated.
- Khi nhiều signaling replica, Redis stores TTL membership/epochs and routing metadata only; shard by room, verify owner/epoch, handle replay/reconnect.

## 9. Observability
Metrics không có filename/secret: connections, active groups/peers, bytes sent/ACK, queue depth, RTT, path (direct/TURN/Croc), failure code, retries, relay capacity. Redact room/peer identifiers nếu không cần; hạn chế retention, không dùng tracking bên thứ ba trên trang có secret.
