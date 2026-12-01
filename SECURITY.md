# Security policy — CrocMesh

Trạng thái: policy thiết kế, chưa có sản phẩm hoặc security audit CrocMesh. Giữ các security policy upstream khi merge.

## 1. Security goals
- Nội dung file và metadata nhạy cảm chỉ được đọc bởi sender/receiver được cấp quyền.
- Relay, TURN, signaling và optional storage không giữ E2EE content key hoặc plaintext file.
- Xác thực peer và manifest; chống tamper, replay, wrong secret, downgrade, unauthorized access.
- Giới hạn tài nguyên, giảm rò rỉ và lạm dụng. Không cam kết anonymity hoặc security tuyệt đối.

## 2. Threat model
| Đối tượng | Có thể thấy/làm | Mitigation |
|---|---|---|
| Network observer | IP, traffic timing/size; chặn/sửa gói | TLS/DTLS, E2EE, integrity, retry |
| Relay/TURN operator | IP/session, byte counts, timing; drop packets | ciphertext only, authenticated peer + manifest, failover |
| Malicious signaling | đổi identity, SDP, membership, replay | peer authentication + transcript binding, expiry/epoch, approval |
| Malicious peer | request sai, flood, corrupt/re-share chunk | scoped authorization, strict parsing, quotas, manifest verify |
| Người có invite link | thử tham gia theo quyền bearer | short TTL, one-use/per-peer, explicit approval, revoke |
| Origin web server hoặc JS độc hại | đọc key/plaintext tại client | trusted origin, CSP, dependency audit, TLS, no third-party scripts |
| Thiết bị người dùng bị xâm nhập | đọc file/keys đã giải mã | ngoài bảo đảm giao thức; bảo vệ thiết bị/OS |

Relay có thể suy ra metadata kết nối, kích thước ciphertext, vùng mạng. WebRTC direct có thể tiết lộ IP peer; cung cấp TURN-only option nếu phù hợp và chấp nhận tradeoff hiệu năng, vẫn không bảo đảm ẩn danh. E2EE không chống được origin JS hoặc endpoint bị kiểm soát.

## 3. Key handling / authentication
- Reuse các primitive upstream được review, không tự chế cipher/PAKE.
- Mỗi phiên Croc 1:1 có secret độc lập. Code người nhập phải dùng PAKE khi giao thức cần, random generator theo upstream; chống online guessing bằng rate limits.
- M2+ admission token khác E2EE bootstrap secret; random links >=128 bit entropy, secret fragment, receiver approval; peer transcript binding và mutual auth.
- Transport DTLS/TLS không đủ để chứng minh identity nếu signaling độc hại; review handshake application layer.
- AES-GCM nonce uniqueness; HKDF domain separation; version/transcript bind; reject wrong tag.
- SAS nếu dùng: người dùng phải so sánh qua kênh độc lập khi được yêu cầu.
- Không export raw keys, không persistent plaintext keys. Hủy reference khi kết thúc (JS không đảm bảo zeroization).
- Revocation giới hạn quyền tương lai, không lấy lại file đã nhận; M4 group key cần thiết kế rekey.

## 4. Browser / storage
- HTTPS (localhost dev exception), strict Origin và CORS.
- CSP allowlist: self, connect destinations cần thiết; cấu hình phù hợp worker/service worker và test trước deploy. Không thêm unsafe-inline/eval để workaround.
- Không nhúng third-party JS/analytics trong trang có secret, kể cả route lỗi.
- Referrer-Policy: no-referrer; fragment parse/remove; không ghi secret vào query hoặc logs. Không truyền full invite URL tới bên thứ ba.
- File/path validation: reject traversal, absolute path, invalid segments, reserved name; user quyết định overwrite, no auto-execute/open.
- Verify chunks và final integrity; file incomplete giữ tách hoặc đánh dấu incomplete, xử lý cleanup khi lỗi/disk full.
- OPFS/IDB quota, permission, TTL, no raw key. Không claim durable resume nếu chưa có durable checkpoint.

## 5. Server / relay
- Allowlist relay host và port; không nhận arbitrary TCP target (SSRF/open proxy).
- Authn/authz room membership, message limits, connection/handshake deadlines.
- Per-origin/IP/room and global quotas; trust Forwarded/X-Forwarded-For chỉ từ proxy CIDR đã xác minh, không toàn mạng riêng.
- TURN credentials short lived, scoped, secret giữ ở server; không public static TURN auth.
- Croc relay password có thể được web config cung cấp cho browser; không coi đây là bí mật bảo mật nội dung hoặc thay thế access control. Mã session và E2EE mới bảo vệ file.
- Rate limits theo nguồn nhưng kiểm thử nhiều peer sau shared NAT; không làm quota một IP cản toàn bộ người dùng hợp lệ.
- TLS, firewall, non-root services, minimal permissions; rotate secrets, dependency updates, restrict admin/metrics.
- Optional encrypted store off by default; ciphertext-only, quotas, TTL, downloads, cleanup và persistent volume chính sách rõ.

## 6. Logging / privacy
Cho phép metrics tổng hợp: bytes, RTT, error code, connection count, latency, buffer. Không plaintext filename nếu không cần, không file nội dung, không code/invite, key, token, raw SDP/ICE candidate hoặc IP trong analytics. Redact structured logs; hạn chế quyền đọc và retention. Debug payload capture chỉ với test fixture trong môi trường cô lập.

## 7. Required security tests
- Wrong code/key, altered transcript/fingerprint, malicious signaling, replay/stale epoch.
- AEAD tag/nonce/AAD mismatch, chunk corruption, manifest tamper, swapped file IDs; reject trước commit.
- Abused join, room full, oversized frames, compressed bomb, disk full, invalid paths, unauthorized chunk.
- Cancellation/disconnect/retry/no downgrade; stale TURN credentials; cross-room peer injection.
- Test URL/referrer/log/storage for secret exposure; browser origin XSS/dependency review.
- Swarm insider tampering despite shared content key; remove/revoke peer, clarify existing copy limitation.

## 8. Vulnerability reporting
Báo private cho maintainer của fork (thiết lập GitHub private vulnerability reporting hoặc kênh bảo mật riêng trước production). Không đăng invite/key, PII, secret hoặc file thật trong public issue. Gửi mô tả, phạm vi phiên bản, bước tái hiện bằng fixture an toàn, impact, environment. Nếu lỗi nằm ở Croc upstream, tuân theo chính sách bảo mật upstream và disclosure phối hợp. Chưa có email bảo mật CrocMesh được xác nhận.

## 9. Release gate
Không phát hành tính năng mới có thay đổi crypto/protocol cho production trước review, vectors và negative tests; không tuyên bố audited nếu chưa có audit thực tế. Dừng triển khai khi có known critical vuln hoặc auth/verification regression. Xem docs/TESTING.md.
