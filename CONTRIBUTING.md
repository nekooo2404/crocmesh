# Contributing to CrocMesh

Tài liệu cho fork CrocMesh, không thay thế policy upstream. Đọc AGENTS.md, PLAN.md và TASKS.md trước khi đóng góp.

## Workflow
1. Tìm task ID, kiểm tra dependencies và acceptance. Nếu scope khác, thảo luận trước hoặc bổ sung backlog.
2. Tạo branch ngắn gọn: feat/task-101-transfer-group, fix/task-108-peer-cancel...
3. Giữ patch nhỏ, focused, tận dụng upstream abstractions; không thay dependency/version ngoài nhu cầu.
4. Unit tests và regression tests; run lint/typecheck/build/test commands có ở pinned source.
5. Review diff, docs, license; cập nhật TASKS.md và ADR nếu cần.
6. Mở PR khi được phép; ghi rõ limitation và test chưa chạy. Không đưa real secrets/large files vào PR.

## Commit conventions (khuyến nghị)
- feat(mesh): add isolated peer sessions [TASK-102]
- fix(storage): reject oversized fallback [TASK-107]
- test(mesh): cover peer cancellation [TASK-108]
- docs: record upstream baseline [TASK-003]

## PR checklist
- [ ] Task ID, scope, dependencies và acceptance rõ.
- [ ] Legacy protocol/CLI compatibility preserved or reviewed ADR.
- [ ] Tests added; command + result + environment recorded.
- [ ] Cancellation, timeout, memory, resource cleanup reviewed.
- [ ] Secrets not exposed; threat model and negative tests for auth/protocol.
- [ ] No unrelated rewrites, no lockfile churn unless needed.
- [ ] Docs/backlog/ADR maintained, known limitations stated.
- [ ] Original MIT license and copyright preserved.

## Review rules
Crypto, identity, relay authorization, storage/resume, swarm và network exposure là security-sensitive. Không merge hoặc release chỉ dựa vào UI smoke test; cần review chuyên môn và test âm tính. Đo hiệu năng bằng fixture tổng hợp, không quảng cáo con số thiếu bằng chứng.

## Reporting issues
Bug: version/SHA, browser/OS, network mode, symptom, reproducible steps, sanitized logs, expected/actual. Security bug: báo riêng theo SECURITY.md; không post secrets, token/codes, file content hoặc dữ liệu thật.
