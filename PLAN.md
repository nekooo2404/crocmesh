# PLAN — CrocMesh

> Phiên bản 0.1 (đặc tả khởi tạo) · 02/12/2026 · Trạng thái: Planned
> Source of truth cho phạm vi và release gates. Thực thi công việc theo TASKS.md.

## 1. Mục tiêu sản phẩm

Xây dựng web app tự triển khai, browser-first, cho phép một người chia sẻ một bộ file cho nhiều người nhận độc lập qua Internet. Ưu tiên tốc độ thực tế, bảo mật đầu cuối, độ tin cậy khi truyền file lớn và khả năng điều phối nhiều relay.

### Luồng người dùng
- **Sender:** chọn file → tạo batch chia sẻ → tạo lời mời theo từng người nhận → kiểm tra trạng thái từng phiên → tạm dừng/hủy/thử lại → xem kết quả.
- **Receiver:** mở link hoặc nhập mã → xác thực người gửi, chấp nhận danh sách file → chọn nơi ghi phù hợp → theo dõi tốc độ/ETA → xác minh thành công.
- **Operator:** triển khai gateway/relay trên VPS riêng, kiểm tra health, đặt quota/rate limit và theo dõi lỗi/băng thông; không truy cập khóa/nội dung file.

### Không thuộc MVP
Tài khoản, lịch sử cloud, chat/SSH mới, lưu trữ server mặc định, torrent công khai, thanh toán, DHT, mobile native, file 100 GB được bảo đảm trên mọi trình duyệt. Tương thích Croc CLI cho đường truyền Croc legacy; giao thức WebRTC/Swarm mới không tự động tương thích CLI.

## 2. Baseline upstream và giới hạn

Croc có React/Vite/TypeScript, Go, truyền file PAKE/E2EE, native Web Crypto worker, WebSocket-to-TCP gateway, relay pool và chế độ encrypted stored transfer. File source chính:
- `web/src/protocol/client.ts`: prepareFiles, sendFiles, receiveFiles, phiên truyền từng cặp.
- `web/src/protocol/engine.ts`: protocol worker và primitive mật mã.
- `web/src/protocol/storage.ts`: các chiến lược ghi/verify file.
- `web/src/public-relay.ts`: thử relay, cache và sinh code ánh xạ relay.
- `cmd/croc-web/main.go`: entrypoint cho web server.
- `web/README.md`, `src/docs/NATIVE_BROWSER_TRANSFERS.md`: cách chạy và giới hạn được mô tả ở upstream.

Web client hiện tại được tài liệu upstream mô tả là một peer, một transfer tại một thời điểm; browser-to-browser qua relay khác với P2P trực tiếp. Pool Croc chọn relay cho phiên, không cung cấp tự động chuyển một phiên đang chạy sang relay khác.

Giữ LICENSE MIT và copyright. Chọn commit/tag upstream đã kiểm thử trước khi viết patch; không mặc định bản main hiện tại là ổn định.

## 3. Quyết định kiến trúc

- **Cấu trúc mã nguồn:** giữ nguyên `croc/` làm upstream reference độc lập (MIT); toàn bộ mã nguồn mới nằm trong `crocmesh/` (Go backend và `crocmesh/web` frontend dùng React 19 + Vite + TypeScript + Modern Native CSS/HTML APIs theo `GoogleChrome/modern-web-guidance`, song ngữ Việt / Anh).
- Hybrid transport, ưu tiên đường trực tiếp khi được bật/có thể thiết lập: WebRTC DataChannel; TURN dự phòng; Croc relay cho phiên Croc tương thích (mô hình Hybrid: cụm self-hosted allowlist + Coturn, cho phép cấu hình public Croc relay khi test M1).
- MVP fan-out: mỗi người nhận một phiên Croc độc lập, code riêng, trạng thái và giới hạn concurrency riêng. Không sửa relay Croc thành room nhiều người trong milestone đầu.
- Room signaling mới chỉ bắt đầu khi cần WebRTC (M2+): server giữ trạng thái tạm, xác thực quyền tham gia, không nắm khóa nội dung; hỗ trợ 1 link phòng dùng chung (kèm Sender duyệt / giới hạn số người) song song với tùy chọn link riêng từng người.
- Phiên bản giao thức riêng (`crocmesh/1`) cho WebRTC, chunk/resume; giữ wire format Croc legacy nguyên vẹn.
- Trình duyệt đọc file bằng slice/stream, ghi trực tiếp xuống filesystem/OPFS hoặc worker streaming khả dụng; không tải file lớn nguyên khối vào RAM.
- Tái sử dụng primitive upstream đã kiểm thử; mọi key schedule, handshake và protocol mới là đặc tả cần review bảo mật, không phải triển khai đã được audit.
- Bắt đầu single-node, in-memory TTL. Redis tùy chọn khi có nhiều signaling replica; TURN và relay nằm ngoài web process.
- Không gửi file lên server mặc định; chế độ stored transfer upstream là tùy chọn, có quota/lifetime và chỉ lưu ciphertext.
- Swarm (M4) chỉ sau khi fan-out + resume ổn định: chunk-level swarm trong phòng riêng (người nhận tải và verify hash xong chunk nào chia sẻ ngay chunk đó cả trong lúc tải lẫn sau khi xong 100%, có nút opt-in/tắt rõ ràng), manifest xác thực nguồn, không tự tạo mạng public.

Chi tiết: docs/ARCHITECTURE.md, docs/PROTOCOL.md, docs/DECISIONS.md.

## 4. Roadmap và milestone

### M0 — Baseline có thể tái lập
- Pin upstream, giữ license; chuẩn hóa môi trường, xác định feature support.
- Chạy build, unit, integration và interop gốc. Map đường dẫn và thiết lập CI riêng không phá workflow gốc.
- Gate: có SHA/tag, lệnh build, biên bản pass/fail và baseline đo upload/receive 1:1.

### M1 — MVP multi-recipient trên Croc relay
- Tạo transfer group local, mỗi peer một lời mời riêng và một session Croc.
- Tái sử dụng hash/file cache an toàn, quản lý AbortController từng peer, giới hạn số phiên chạy đồng thời (khởi điểm 3, điều chỉnh qua test).
- Sender UI và receiver UI có progress, tốc độ, lỗi và copy link/mã; các link mới không đưa secret vào query string.
- Bất kỳ peer nào rớt hoặc từ chối không làm hỏng peer khác; xác minh dữ liệu.
- Gate: 1 sender → 3 receiver nhận đúng hash trên local test và tối thiểu 2 mạng Internet khác nhau; test cancel/retry; 10 GiB trên trình duyệt được hỗ trợ, memory bounded. MVP vẫn là fan-out qua Croc/relay, chưa gọi là browser P2P trực tiếp.

### M2 — P2P browser và cross-NAT
- Signaling (WSS) có room/peer state, admission, timeout, sender approve.
- WebRTC DataChannel có STUN/TURN, handshake peer authentication, fallback, backpressure.
- Tách transport Croc legacy và protocol mới; không fallback bằng cách gửi plaintext hoặc giảm xác thực.
- Gate: đường trực tiếp WebRTC khi ICE cho phép; test bắt buộc TURN; 1 → 3 peer; không mất integrity khi signaling bị sửa; thất bại giải thích được.

### M3 — Resume và multi-relay
- Manifest/chunk đã xác thực, checkpoint chỉ ghi sau durable write + verify; chỉ tải chunk thiếu.
- Registry relay stable ID, đo RTT/capacity/error; quota/health, lựa chọn và reconnect.
- Đổi relay/TURN bằng ICE restart hay kết nối lại có xác thực; receiver tiếp tục session file logic mới dựa trên checkpoint, không giả định Croc wire hỗ trợ di chuyển.
- Gate: 2 relay thật, mất relay giữa file 10 GiB, reconnect/verify đúng hash với chunk còn thiếu; nếu storage browser không có resume, UI thông báo giới hạn và yêu cầu restart.

### M4 — Swarm và production hardening
- Protocol manifest xác thực, advertise/request chunks, fairness, giới hạn peer degree và upload.
- Người nhận phải opt-in chia sẻ lại; chỉ peer có quyền nhận chunk.
- Quản lý seed/window/cache, phòng nhỏ trước (5–10 peer), fault injection và security review.
- Gate: benchmark cho thấy giảm upload sender so với fan-out trong điều kiện kiểm soát; integrity trước insider độc hại; audit và kiểm thử 50/100 GiB phù hợp môi trường, không quảng cáo tốc độ/dung lượng chưa đo.

## 5. Mục tiêu định lượng (target, không bảo đảm)
| Chỉ số | Target ban đầu | Cách xác minh |
|---|---|---|
| Số người nhận MVP | 3 đồng thời, thêm slot queue | E2E 1→3 |
| Dung lượng desktop | 10 GiB M1; 50/100 GiB M3/M4 | File không nén được, hash cuối |
| Bộ đệm peer | ngân sách 4–16 MiB/peer điều chỉnh; tổng có giới hạn | Instrument queue/heap |
| Bộ nhớ | phần dữ liệu buffer không tăng tuyến tính theo file | Benchmark 1/10/50 GiB |
| Resume | Không tải lại chunk đã checkpoint và verify | Đứt mạng/process, đối chiếu bytes |
| Mạng | LAN; 2 ISP; UDP bị chặn; TURN TCP/TLS | Matrix docs/TESTING.md |
| Bảo mật | không plaintext/secret tại relay, auth sai thì từ chối | Capture, log scan, negative test |
| Tốc độ | đo p50/p95 và overhead so với upstream | Throughput MiB/s, RTT, CPU/RAM |

Băng thông: fan-out N người nhận cần khoảng N × S byte upload từ sender. Swarm lý tưởng có thể giảm phía sender về khoảng S, nhưng tổng dữ liệu nhận vẫn là N × S và phụ thuộc upload của peer. Relay không tự tạo thêm băng thông sender.

## 6. Rủi ro và giảm thiểu
| Rủi ro | Giảm thiểu |
|---|---|
| NAT/CGNAT, firewall hạn chế UDP | STUN/TURN TCP/TLS, relay Croc; không hứa mọi mạng |
| Trình duyệt đóng tab, sleep, thiếu API/quota | Hiện capability, persist chunk bitmap khi được phép, UX restart rõ |
| Hash hoặc buffer quá lớn | Incremental worker, queue bounded, tránh Blob toàn file |
| Relay bão hòa khi nhiều peer | Quota, concurrency, bandwidth accounting, health, failover |
| MITM hoặc malicious signaling | Xác thực peer/handshake, binding transcript, SAS hoặc invite secret, review |
| Secret bị lộ từ URL/log/XSS | Fragment + xóa URL sau parse, CSP, không third-party script, redact |
| Swarm insider gửi chunk giả | Manifest sender-authenticated, digest từng chunk, reject và giới hạn |
| Upstream thay đổi | Pin, adapter, test interop, merge định kỳ, giữ MIT |

## 7. Quy trình release
- Mỗi task có test và docs tương ứng; cập nhật TASKS.md bằng kết quả thực.
- PR nhỏ, độc lập với upstream, qua review functional và security khi thay protocol.
- Chỉ deploy staging sau test smoke; production cần đủ release gates trong docs/TESTING.md.
- Feature flag mặc định tắt cho WebRTC mới, resume mới, swarm cho tới khi đạt milestone.
- Không gọi là audited hoặc production-ready nếu chưa có kết quả đánh giá độc lập.

## 8. Bước triển khai đầu tiên
Thực hiện TASK-001 → TASK-004 trước. Sau baseline, triển khai TASK-101 (transfer group) và TASK-102 (session adapter), rồi test 1→3. Không đổi sang swarm hoặc viết lại core crypto trong milestone đầu.
