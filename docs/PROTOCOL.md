# CrocMesh protocol — draft v1

**Chưa phải wire specification đã khóa hoặc implementation đã audit.** Dùng để review trước TASK-201/206. M1 chỉ bọc giao thức Croc gốc; thông số mới dưới đây dành cho M2+.

## 1. Compatibility
- Croc legacy: nguyên PAKE, relay mapping và message format của upstream pinned. Mỗi người nhận một code/session độc lập.
- Protocol mới sử dụng ID `crocmesh/1`, capability negotiation trước payload; từ chối version không hỗ trợ.
- Không chuyển plaintext, không tự downgrade auth, không chọn cùng session code cho nhiều peer.
- Không giả định Croc reconnect/resume có cùng semantics với CrocMesh; transport switch cần auth mới và protocol-compatible checkpoint.

## 2. Identifiers và admission
| Trường | Nguyên tắc |
|---|---|
| roomId | opaque random ≥128 bit, không phải secret |
| peerId / sessionId | server/peer-assigned opaque ID, uniqueness scoped; bind vào authenticated transcript |
| attempt / epoch | số tăng đơn điệu hoặc unique nonce; reject stale messages |
| transferId | random opaque ID, liên kết với authenticated manifest |
| admission token | expiring bearer quyền join; server có thể hash/store token verifier, không dùng làm E2EE key |
| bootstrap secret | random riêng ≥128 bit cho link; không gửi server; nếu human code thì PAKE reviewed + rate limits |

M1 có thể dùng code Croc random riêng từng slot; dùng entropy mạnh nhất upstream khả thi, không tự đổi code mapping. M2+ per-recipient invite:
```text
https://files.example/#room=<opaque>&join=<admission>&secret=<bootstrap>
```
Chỉ là URL design. Đọc fragment bằng client, giữ key/secret trong memory an toàn, remove fragment khỏi address bar, không gửi full link sang API/analytics; admission token được gửi có chủ đích qua TLS/WSS. Link là secret capability, ai có link có thể yêu cầu join; cần approval, expiry và single-use hoặc giới hạn theo receiver.

## 3. Signaling schema (draft)
JSON, bounded length (khởi điểm 32 KiB, review SDP thực tế); validate schema, roles, room binding và monotonically increasing sequence.

```json
{
  "v": 1,
  "type": "offer",
  "roomId": "opaque-room",
  "from": "opaque-sender",
  "to": "opaque-recipient",
  "epoch": 1,
  "seq": 2,
  "payload": { "sdp": "<bounded SDP>" }
}
```

| Type | Mục đích |
|---|---|
| create / join / approve / reject | Room lifecycle và admission |
| offer / answer / ice | SDP/ICE negotiation |
| auth-init / auth-confirm | Reviewed peer authentication; payload/proof không chứa secret |
| route-update | Negotiate stable relay ID/epoch, không tùy ý thay route giữa phiên |
| leave / close / error | Timeout, cancellation, sanitized codes |

Server không tin from do client tự khai; gán identity từ authenticated connection, kiểm tra membership/destination. Rate-limit join và signaling frames; kiểm tra replay/stale epoch. Có thể dùng protocol library đã review cho peer auth. Bind roomId, identities, roles, version, transport transcript/fingerprints và nonces vào authenticated handshake. Thiết kế phải chống malicious signaling thay SDP/fingerprint; DTLS đơn thuần không giải quyết identity nếu signaling bị chiếm quyền.

## 4. Authenticated manifest

Manifest payload truyền bên trong E2EE session, có canonical serialization/version và sender-authenticated digest. Ví dụ minh họa:
```json
{
  "version": 1,
  "transferId": "<opaque>",
  "chunkSize": 4194304,
  "files": [{
    "id": "<opaque-file-id>",
    "name": "archive.zip",
    "size": 8388608,
    "chunkCount": 2,
    "sha256": "<hex>",
    "chunks": ["<sha256-0>", "<sha256-1>"]
  }]
}
```
- Với số lượng chunk/file lớn, phân trang authenticated manifest hoặc dùng Merkle root proof; không tải metadata không giới hạn.
- SHA-256 bảo đảm digest; digest chỉ đáng tin nếu được xác thực bằng sender-authenticated session/manifest. Không dùng XXH64 một mình làm cryptographic authenticity.
- Dùng safe integers/range checks, reject duplicate IDs, path traversal, absolute paths, symlink escape, size overflow, invalid chunk count; sanitize display.
- Tính file/chunk hash incremental trong worker, không đọc toàn bộ file vào memory.

## 5. Data frames và backpressure
Draft logical chunk 1–4 MiB (mục tiêu 4 MiB); frame DataChannel nhỏ hơn nhiều, mặc định thử 16–32 KiB payload, phải tôn trọng negotiated `pc.sctp.maxMessageSize` và overhead. Croc legacy dùng kích thước upstream, không thay.
- Header: version, type, sessionId/epoch, fileId, chunkIndex, frameOffset, payloadLength.
- Authenticate header as AAD; reject lengths/offsets out of bounds; no uint overflow; 0-byte files handled explicitly.
- Separate small control messages and binary data (bản đầu reliable/ordered, tránh custom reliability nếu không cần).
- `bufferedAmount` high/low watermark; per-peer in-flight + global memory budget; timeout and AbortSignal.
- Receiver streams/assembles chunk within budget; verify AEAD and manifest digest before durable commit/ACK. If missing or mismatch, bounded retry; repeated corruption closes peer.

| Frame | Purpose |
|---|---|
| MANIFEST | authenticated metadata/manifest pages |
| ACCEPT / REJECT | user confirms and chooses sink |
| REQUEST | bounded missing chunk ranges |
| DATA | encrypted fragment of a chunk |
| CHUNK_ACK | verified durable commit for chunk |
| CHUNK_NACK | sanitized error, capped retry |
| COMPLETE | receiver confirms all verified, final digest where applicable |
| CANCEL / ERROR | close or recoverable failure |

All authorization-sensitive messages must be authenticated. UI completion only after receiver COMPLETE/verification as protocol defines.

## 6. Encryption design rules (review REQUIRED)
- Do not invent primitive. Use approved reviewed PAKE/key agreement + HKDF-SHA-256 + AEAD AES-GCM via Web Crypto or upstream tested library as applicable.
- Separate keys for control, content, directions, versions and purpose using domain separation; bind identity/transcript and manifest.
- Unique AES-GCM nonce per key; no reuse on retry. Exact same authenticated ciphertext may be retransmitted unchanged; if re-encrypt, use a fresh key/unique nonce with a reviewed allocation policy.
- M4 optional content key shared only with individually authorized peers via encrypted/authenticated channel. Insiders knowing group key can forge tags, so manifest must be independently authenticated as originating from sender; verify every chunk against that manifest.
- Design key rotation/revocation explicitly; remove peer from future exchanges, rekey if excluding from future content; cannot revoke copied file or already known key/ciphertext.
- Crypto changes require fixed vectors, negative tests, interop/security review. No code implementation claimed in this document.

## 7. Resume
Checkpoint keyed by transferId + manifestDigest + recipient identity, includes verified chunk bitmap/ranges, file sink identity, timestamps, storage version. Persist only after durable write and digest verification. Reconnect uses fresh auth/epoch; verify same manifest and local integrity; request missing chunks; re-verify complete file where possible. Checkpoint corruption or source mutation requires explicit restart. If storage only sequential and no durable checkpoint, show resume unsupported. Do not persist secret plaintext; prompt again or use reviewed protected key persistence.

## 8. Errors
Use stable codes without raw secret/filename: AUTH_FAILED, INVITE_EXPIRED, ROOM_FULL, PEER_REJECTED, UNSUPPORTED_VERSION, UNSUPPORTED_STORAGE, QUOTA_EXCEEDED, RELAY_UNAVAILABLE, ICE_FAILED, INTEGRITY_FAILED, SOURCE_CHANGED, TIMEOUT, CANCELLED, RESUME_UNAVAILABLE. UI differentiates retryable vs terminal. Log redacted code; avoid leaking auth detail that aids brute force.

## 9. Standards references
- Croc: https://github.com/schollz/croc
- WebRTC: https://www.w3.org/TR/webrtc/
- RFC 8831 (Data Channels): https://datatracker.ietf.org/doc/html/rfc8831
- RFC 8827 (WebRTC Security Architecture): https://datatracker.ietf.org/doc/html/rfc8827
- RFC 5869 (HKDF): https://datatracker.ietf.org/doc/html/rfc5869
- RFC 8656 (TURN): https://datatracker.ietf.org/doc/html/rfc8656
