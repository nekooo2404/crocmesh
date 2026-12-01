# CrocMesh — tài liệu khởi tạo dự án

> Trạng thái: đề xuất kỹ thuật, chưa có bản CrocMesh chạy thực tế. Tên CrocMesh là tên làm việc.
> Bộ tài liệu ngày 02/12/2026. Giữ nguyên README.md và LICENSE của Croc khi đưa tài liệu vào fork.

CrocMesh là ứng dụng web self-hosted để chia sẻ file lớn theo mô hình **một người gửi, nhiều người nhận**, qua LAN hoặc Internet. Dự án kế thừa [Croc](https://github.com/schollz/croc) (MIT) và bổ sung điều phối phiên truyền, WebRTC, nhiều relay và tùy chọn P2P swarm.

## Mục tiêu
- Người gửi chọn file, tạo các lời mời, chia sẻ link/mã; người nhận chấp nhận file trong trình duyệt.
- Truyền trực tiếp khi khả thi; sử dụng relay khi NAT/firewall cản trở.
- Mã hóa đầu cuối, không gửi nội dung rõ hoặc khóa giải mã tới relay.
- Đọc/ghi theo luồng, điều tiết bộ đệm, theo dõi tiến độ từng peer.
- Tự triển khai relay; về sau hỗ trợ chọn lại relay và khôi phục chunk.

## Cách bắt đầu

1. Tạo fork riêng của repository gốc. Không push vào upstream.
2. Chọn tag hoặc commit upstream đã được kiểm thử; ghi SHA vào `docs/UPSTREAM.md`.
3. Chép các file của bộ tài liệu này vào thư mục gốc fork (xem các quy tắc merge bên dưới).
4. Chạy build và test upstream theo hướng dẫn của phiên bản đã chọn; ghi kết quả baseline.
5. Bắt đầu từ TASK-001 trong [TASKS.md](TASKS.md). Không đánh dấu hoàn tất khi chưa có bằng chứng test.

Ví dụ (thay OWNER bằng tài khoản GitHub của bạn):
```bash
git clone https://github.com/OWNER/crocmesh.git
cd crocmesh
git remote add upstream https://github.com/schollz/croc.git
git fetch upstream --tags
git checkout -b feat/baseline
# Kiểm tra phiên bản Go/Node theo go.mod và web/package.json của commit đã chốt.
# Cập nhật docs/UPSTREAM.md trước khi phát triển feature.
```

Nếu fork có tên `croc`, dùng tên repository đó thay cho `crocmesh`. Nếu remote upstream đã tồn tại, kiểm tra URL thay vì thêm lại.

## Chỉ mục tài liệu

| File | Vai trò |
|---|---|
| [PLAN.md](PLAN.md) | Phạm vi, milestone, tiêu chí hoàn thành, kiến trúc và chiến lược phát hành |
| [TASKS.md](TASKS.md) | Backlog có mã, phụ thuộc và tiêu chí nghiệm thu |
| [AGENTS.md](AGENTS.md) | Quy tắc cho coding agent và developer |
| [CLAUDE.md](CLAUDE.md) | Hướng dẫn bổ sung cho Claude Code, không thay thế AGENTS.md |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Component, data flow, state machine, transport |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | Giao thức mới, manifest, chunk, message, resume |
| [SECURITY.md](SECURITY.md) | Threat model, kiểm soát, cách báo cáo lỗi |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Self-host, topology, cấu hình dự kiến và vận hành |
| [docs/TESTING.md](docs/TESTING.md) | Test matrix, benchmark và release gates |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architectural decision records |
| [docs/UPSTREAM.md](docs/UPSTREAM.md) | Nguồn gốc, mapping file, quy trình cập nhật |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Quy ước phát triển, review, đóng góp |

**Lưu ý khi tích hợp vào fork:** không thay thế LICENSE, README.md, test, workflow hoặc tài liệu upstream. Nếu AGENTS.md, CLAUDE.md, SECURITY.md, CONTRIBUTING.md hoặc tài liệu cùng tên đã có, review và merge nội dung; không ghi đè mù quáng. Tất cả component mới và cấu hình CrocMesh trong tài liệu là kế hoạch, không phải tính năng đã triển khai. Mã nguồn Croc đã được khảo sát, chưa được fork/build/test trong lần tạo tài liệu này.
