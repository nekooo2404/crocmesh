# CrocMesh M1 MVP — Hướng dẫn Self-Host, Hỗ trợ Trình duyệt & Checklist Bảo mật

Tài liệu này mô tả cách tự triển khai CrocMesh M1 (fan-out `1 → N` qua Croc relay, mỗi người nhận 1 phiên độc lập), giới hạn trình duyệt đã biết và checklist bảo mật trước khi đưa lên mạng.

---

## 1. Yêu cầu môi trường

- **Go:** `1.27.3+` cho `crocmesh/` (`1.27.4` tự động tải khi build `croc/`).
- **Node.js:** `v24.x` (hoặc `^22.22.2 || ^24.15.0 || >=26.0.0`).
- **TLS/HTTPS:** bắt buộc trên môi trường Internet thực tế để trình duyệt mở khóa Web Crypto API, Clipboard API và File System Access API.

---

## 2. Chạy cục bộ / Self-Host trên VPS

### Bước 1 — Build giao diện `crocmesh/web`
```bash
npm --prefix crocmesh/web ci
npm --prefix crocmesh/web run build
```
Artifact tĩnh nằm tại `crocmesh/web/dist`.

### Bước 2 — Chạy máy chủ web `crocmesh-web`
```bash
cd crocmesh
go build -o bin/crocmesh-web ./cmd/crocmesh-web
./bin/crocmesh-web --bind 127.0.0.1:8080 --static-dir ./web/dist
```
Kiểm tra health endpoint:
```bash
curl -s http://127.0.0.1:8080/healthz
# {"status":"ok","version":"0.1.0-m0","protocol":"crocmesh/1-draft"}
```

### Bước 3 — Chạy Croc relay tự host (cấu hình giới hạn admission)
```bash
cd croc
go build -o ../crocmesh/bin/croc .
../crocmesh/bin/croc --pass "<STRONG_RELAY_PASSWORD>" relay \
  --host 0.0.0.0 \
  --ports 9009,9010,9011,9012,9013 \
  --max-rooms-open 128 \
  --source-join-limit 30 \
  --room-join-limit 30
```
- Đặt reverse proxy (Nginx/Caddy) phía trước `crocmesh-web` với HTTPS/TLS 1.3.
- Mở cổng TCP relay đã khai báo (`9009-9013`) trên firewall VPS; **không** mở proxy tới địa chỉ tùy ý.

### Bước 4 — Hoặc chạy trọn gói bằng Docker Compose (`crocmesh-web` + `croc-relay` + `coturn`)
```bash
cp crocmesh/deploy/.env.example crocmesh/deploy/.env
# Chỉnh CROC_RELAY_PASS, TURN_REALM, TURN_SHARED_SECRET, TURN_EXTERNAL_IP trong .env
docker compose -f crocmesh/deploy/docker-compose.yml up -d --build
```
- `crocmesh/deploy/turnserver.conf` mặc định bật `use-auth-secret`, tắt multicast/CLI và chặn toàn bộ dải IP nội bộ RFC1918/loopback/link-local để ngăn SSRF.

---

## 3. Hỗ trợ trình duyệt & giới hạn đã biết (M1)

| Trình duyệt | Ghi file trực tiếp | Dung lượng khuyến nghị (M1) | Ghi chú |
|---|---|---|---|
| Chromium Desktop (Chrome / Edge / Brave) | `File System Access API` hoặc `OPFS` | File nhiều GiB (streaming, không tải toàn bộ vào RAM) | Đã hỗ trợ tốt nhất cho M1 |
| Firefox Desktop | `OPFS` streaming | File lớn qua OPFS; không có `showSaveFilePicker` | Tự chọn `OPFS` trước khi rơi về Blob |
| Safari / trình duyệt hạn chế API | Guarded `Blob` fallback | **Tối đa 128 MiB** | Tự động từ chối (fail closed) nếu vượt `128 MiB` để tránh crash OOM |

### Giới hạn của M1 (chưa có ở M1)
- M1 dùng fan-out `1 → N` qua Croc relay (upload phía người gửi tỷ lệ `N × S`, mặc định giới hạn `3` phiên đồng thời).
- Chưa có WebRTC P2P trực tiếp cross-NAT (thuộc **M2**), chưa có Resume/Multi-Relay failover (thuộc **M3**) và chưa có Chunk-level Swarm (thuộc **M4**).
- Đóng tab trình duyệt hoặc đưa máy vào sleep sẽ ngắt các phiên đang chạy.

---

## 4. Security Checklist trước khi public staging/production

- [ ] **HTTPS bắt buộc** cho `crocmesh-web` (CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` đã bật sẵn tại `crocmesh/internal/server/server.go`).
- [ ] **Không đưa secret vào query string:** link mời chỉ dùng URL fragment (`#code=...`) và bị xóa khỏi thanh địa chỉ ngay khi đọc (`consumeInviteFromLocation`).
- [ ] **Không log bí mật:** kiểm tra log reverse proxy và app server không ghi code phrase, fragment, key hay tên file plaintext.
- [ ] **Đổi mật khẩu relay mặc định** (`--pass`), giới hạn `--max-rooms-open`, `--source-join-limit`, `--room-join-limit`.
- [ ] **Không bật analytics/script bên thứ 3** trên trang cầm secret lời mời.
- [ ] **Chạy đủ kiểm thử trước khi release:**
  ```bash
  cd crocmesh && go test -race ./...
  npm --prefix crocmesh/web run typecheck
  npm --prefix crocmesh/web test
  npm --prefix crocmesh/web run build
  node crocmesh/scripts/e2e-multi-peer.mjs
  ```
