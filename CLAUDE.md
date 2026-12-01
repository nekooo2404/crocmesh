# CLAUDE.md — hướng dẫn Claude Code

Áp dụng cho phiên làm việc Claude Code trên CrocMesh. Đọc **AGENTS.md** đầy đủ trước khi thực hiện bất kỳ thay đổi nào; đây là bộ quy tắc chung và không được lặp lại theo cách gây mâu thuẫn.

## Context khởi tạo
- Mục tiêu: fork Croc, thêm one-to-many cho file lớn, WebRTC cross-NAT, multi-relay, swarm về sau.
- Nguồn chính: PLAN.md, TASKS.md, SECURITY.md, docs/ARCHITECTURE.md, docs/PROTOCOL.md, docs/TESTING.md, docs/UPSTREAM.md.
- Không mặc định tính năng planned đã có code. Kiểm tra cây repo và toolchain.
- Start tại task đầu tiên có dependencies hoàn tất; trạng thái ban đầu chưa có task DONE.

## Cách thực hiện
- Khi được yêu cầu triển khai một task, giới hạn thay đổi theo task và giữ các thay đổi hiện tại của người dùng.
- Bảo toàn API/wire format Croc gốc. Chỉ tạo transport/room/chunk module mới theo milestone.
- Tiến hành theo vòng: inspect → plan ngắn → tests → implementation → verify → cập nhật TASKS.md.
- Với security, kiểm tra threat model/negative tests; với file lớn, kiểm tra memory budget + abort/backpressure.
- Không tự thay đổi phụ thuộc hoặc cấu hình toàn repo, không tự push/deploy/merge.
- Tôn trọng mọi repo-local instructions; xác nhận lệnh build/test từ package.json/go.mod và Makefile.
- Nếu một quyết định ảnh hưởng giao thức/crypto, ghi ADR và yêu cầu review trước khi bật production.
- Không đánh dấu DONE nếu không chạy được test cần thiết; ghi lệnh, kết quả/blocker đúng.

## Lệnh gợi ý
Các lệnh chính xác phải khớp commit upstream đã pin:
```bash
git status --short
npm --prefix web run typecheck
npm --prefix web test
go test ./...
```

## Kết quả cần báo
Task ID, patch, acceptance đã chứng minh, test chưa chạy/lỗi, vấn đề bảo mật hoặc hiệu năng, dependencies còn thiếu. Hướng dẫn này không thay thế yêu cầu trực tiếp của người dùng.
