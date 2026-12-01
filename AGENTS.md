# AGENTS.md — CrocMesh

Áp dụng cho coding agents và developer ở root repository. Các AGENTS.md lồng nhau (nếu có) có thể bổ sung quy tắc cục bộ. Đọc file này, PLAN.md, TASKS.md trước khi thay đổi code.

## 1. Hiểu mục tiêu và thứ tự nguồn
- CrocMesh là fork Croc, web-first, một sender → nhiều receiver, bảo mật đầu cuối, file lớn, cross-LAN, multi-relay về sau.
- PLAN.md là phạm vi; TASKS.md là backlog và trạng thái thực tế.
- docs/ARCHITECTURE.md, docs/PROTOCOL.md, docs/DECISIONS.md quy định thiết kế. SECURITY.md và docs/TESTING.md là release gates.
- Không coi các module mới mô tả trong tài liệu là đã tồn tại. Kiểm tra cây thư mục, commit/git status và test thực tế trước khi code.
- Nếu tài liệu chưa khớp code, ghi lại discrepancy, không tự bịa API/lệnh hoặc thay scope.

## 2. Workflow mỗi task
1. Đọc ID, phụ thuộc và acceptance trong TASKS.md. Chọn task nhỏ có dependencies đã xong.
2. Kiểm tra git status, target branch, upstream commit, README, go.mod, web/package.json; không đảo ngược sửa đổi của người dùng.
3. Đưa ra kế hoạch ngắn; nêu file dự kiến thay và test cụ thể.
4. Viết test cho hành vi mới/bug trước hoặc cùng patch; chạy test hẹp rồi suite liên quan.
5. Kiểm tra diff, race/cancel, memory và secret exposure. Không sửa lặt vặt ngoài task.
6. Cập nhật TASKS.md với trạng thái, evidence (lệnh + kết quả + môi trường), ghi docs/ADR khi quyết định thay đổi.
7. Báo cáo file thay đổi, test pass/fail/skipped, giới hạn và các việc còn mở. Không đánh dấu DONE chỉ vì code đã viết.

## 3. Phân ranh mã nguồn
- Giữ Croc legacy wire format/session nguyên vẹn. Chỉ bổ sung adapter; protocol CrocMesh có version riêng.
- Go: server, signaling, relay registry; context.Context, bounded concurrency, timeout/close.
- TypeScript: UI, transfer coordinator, transports, scheduler, verify/checkpoint; strict types; AbortSignal, cleanup rõ.
- Không sửa hoặc xóa LICENSE, notice, upstream README, workflow gốc. Merge các file tài liệu trùng tên, không ghi đè.
- Không commit node_modules, build artifacts, large fixtures, test output, secrets hoặc binary.
- Không thêm dependency khi chưa chứng minh cần thiết; pin và kiểm tra license, audit.
- Không rewrite toàn bộ framework, tự implement crypto, bật analytics trên trang giữ secret.
- Không deploy, push, merge, đổi public access hoặc sửa upstream remote nếu người dùng chưa yêu cầu/cho phép.

## 4. Bảo mật (bắt buộc)
- Relay/signaling không được nhận plaintext file hay E2EE keys. Admission credential khác data encryption key.
- Không log code phrase, invite URL/fragment, token, key, plaintext metadata hoặc file content. Redact errors và trace.
- Không đưa secret vào query/path, localStorage hoặc telemetry tùy tiện. Secret phải nằm trong fragment hoặc nhập trực tiếp, loại bỏ fragment khỏi URL sau khi đọc; không render bằng HTML không an toàn.
- Dùng primitive đã review, CSPRNG, nonce uniqueness, domain separation, transcript binding, authenticated manifest. Không xây handshake mới mà bỏ qua threat model/test/auth review.
- Reject unknown peer, wrong key/tag, replay, path traversal, malformed/oversized messages; kiểm soát quota, TTL và rate limit.
- Không mở proxy arbitrary destination; relay host/port allowlist + origin validation + short-lived TURN credentials.
- Security-sensitive PR phải có negative tests + review; không hạ auth khi fallback.

## 5. File lớn và performance
- Không gọi arrayBuffer() trên toàn bộ file lớn, không gom toàn file thành Blob hoặc base64.
- Đọc slice/stream giới hạn, ghi sequential hoặc offset vào sink khi supported; cap blob fallback và báo lỗi rõ.
- Backpressure per peer + global memory budget; kiểm tra bufferedAmount, giới hạn queue/requests/worker jobs.
- Peer chậm/đứt kết nối không được block group hoặc leak goroutine/worker/socket.
- Chỉ ACK chunk durable + verified theo protocol. Không giả vờ resume khi checkpoint không đủ hoặc file đã thay.
- Benchmark với dữ liệu không nén được, đo sender bytes, receiver bytes, throughput, memory và elapsed; ghi môi trường.
- Không hứa tốc độ, số peer, dung lượng hoặc độ an toàn đã đạt nếu chưa đo/kiểm thử.

## 6. Kiểm thử
Xác thực các lệnh có thực ở commit pinned (xem docs/UPSTREAM.md). Tham khảo upstream:
```bash
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
go test ./...
# Khi browser tooling/binaries sẵn sàng:
npm --prefix web run test:e2e
```
Nếu build upstream cần toolchain mới hoặc dependency không tải được, ghi blocker, đừng thay version tùy tiện. Không tự tạo fake tests hoặc skip để CI xanh.

## 7. Definition of Done
- Acceptance task đạt, test regression bổ sung, suite liên quan pass.
- No secret leakage, memory bounded theo thiết kế; cancellation/cleanup đúng.
- Không có breaking change legacy ngoài quyết định ADR đã review.
- Tài liệu và TASKS.md cập nhật trung thực.
- Không còn lỗi rõ ràng; nếu test chưa chạy, task không DONE.

## 8. Mẫu phản hồi task
- Task ID + trạng thái.
- Tóm tắt implementation và file đổi.
- Test command & outcome (pass/fail/skipped), môi trường.
- Security/performance considerations.
- Blocker/known limitation và task tiếp theo (không tự mở scope).
