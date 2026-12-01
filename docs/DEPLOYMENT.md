# Deployment & operations

This is a deployment design and an upstream baseline guide, not a ready-to-run CrocMesh Compose stack. Create executable deployment artifacts only after implementation and validation.

## 1. Local upstream baseline
Follow web/README.md of the pinned Croc commit. In the surveyed code, web client is embedded into the standalone croc-web binary, with same-origin /ws bridging to allowlisted Croc relay TCP ports.
```bash
# From repository root, after checking installed versions and dependencies:
make build-web
# In web/ (alternative local dev stack):
npm ci
npm run dev:stack
```
Use npm install only if the pinned revision lacks a suitable lockfile or upstream explicitly requires it; don't silently regenerate lockfile. Confirm actual web URL and relay config from pinned docs.

For a **local test** using compatible Croc binaries (not internet exposure):
```bash
croc relay --ports 9009,9010,9011,9012,9013
# Separately, if built and supported by pinned version:
croc-web --bind 127.0.0.1:9014 --relays 127.0.0.1 --ports 9009,9010,9011,9012,9013 localhost:9014
```
Check help/startup, default relay password consistency, and actual port mapping before running. Use test-only credentials in local isolated environments. Production must authenticate, firewall and configure TLS. Some upstream binaries/toolchain requirements may differ by revision.

## 2. Recommended production topology
- Web origin behind Caddy/NGINX HTTPS reverse proxy. Static client + same-origin APIs/WebSocket.
- Croc web gateway and Croc TCP relay isolated; relay host/port allowlist, appropriate firewall.
- M2+: signaling service Go (WSS), Coturn STUN/TURN servers with short-lived credentials.
- M3+: multi-region relay pool with stable IDs; optional Redis private network for room TTL state, not file data.
- M4+: swarm via authorized browser connections; no public storage required.
- Optional Croc stored transfer disabled by default; separate persistent private ciphertext volume, quota/lifetime policy.

| Service | Typical port | Exposure |
|---|---:|---|
| HTTPS reverse proxy | 443/TCP | Public |
| HTTP redirect/ACME where needed | 80/TCP | Public |
| croc-web internal | 9014/TCP (upstream default) | Loopback/private |
| Croc relay | 9009–9013/TCP example | Only required for intended external CLI; otherwise private to gateway |
| signaling | config-defined | Private behind WSS reverse proxy |
| STUN/TURN | 3478/UDP and/or TCP | Public as required |
| TURN TLS | 5349/TCP or dedicated 443/TCP | Public as required |
| TURN relay allocations | configurable UDP/TCP range | Public as required, scoped firewall |
| Redis | 6379/TCP default | Private only; auth/TLS as required |

The TURN relay allocation range, NAT public address and protocol exposure must match Coturn config. Do not collide TLS listener with web proxy on same IP/port. Never expose Redis, metrics/admin ports or an arbitrary TCP bridge publicly.

## 3. Environment configuration contract (planned, NOT implemented)
Use a validated server config, explicit secrets manager/env injection. Names below are proposed configuration keys to implement later, not accepted upstream flags.

| Key | Example / rule |
|---|---|
| CROCMESH_PUBLIC_ORIGIN | https://files.example.com |
| CROCMESH_ALLOWED_ORIGINS | exact allowlist |
| CROCMESH_ROOM_TTL | 30m initial configurable |
| CROCMESH_INVITE_TTL | 10m initial configurable |
| CROCMESH_MAX_ACTIVE_PEERS | 3 initially |
| CROCMESH_MAX_ROOM_PEERS | 10 initially |
| CROCMESH_RELAY_REGISTRY | allowlisted config reference, stable ID + type/region/endpoint |
| CROCMESH_TURN_URLS | stun/turn/turns endpoints |
| CROCMESH_TURN_AUTH_SECRET | runtime secret; never embedded in frontend |
| CROCMESH_REDIS_URL | optional secret, private network |
| CROCMESH_MAX_FILE_BYTES | policy based on capability; test before increasing |
| CROCMESH_STORE_ENABLED | false |
| CROCMESH_LOG_LEVEL | info, redact secrets |

Actual Croc upstream flags such as --bind, --relays, --ports, --pass, --store-dir depend on pinned upstream; see its help/README. Browsers receive Croc relay connection settings, so Croc relay password is not an E2EE key. Do not publish privileged TURN secret or Redis URL in frontend config.

## 4. Multi-relay registry
- Each endpoint has stable ID, region, transport type, capacity, health timestamp and allowlisted address. Do not mix Croc index mapping across incompatible ordered pools.
- Sender and receiver select compatible path/session epoch together; registry result is not authentication.
- Probe timeout, health TTL, capped retry + jitter, circuit break unavailable nodes; avoid moving healthy sessions solely for load balance.
- TURN failover uses ICE restart/new peer connection and fresh credentials/auth where required. Croc legacy requires new pairing; file-level resume depends on protocol capability.
- Initial rollout: one region; then two independently monitored relay sites; add others after cost/bandwidth test. VN/SG are possible regions, not existing infrastructure.

## 5. Operator checklist
- [ ] Pin source revisions, images, dependency locks; keep license.
- [ ] Configure TLS certificates, WSS upgrade, reverse proxy timeouts for large/long transfers; avoid buffering and max-request limits on intended streaming paths.
- [ ] Restrict firewall, relay allowlist, quotas, max connection/pending handshake limits, TURN credentials, admin access.
- [ ] Non-root processes, minimal privileges, private config, secret rotation and backup policy without raw content keys.
- [ ] Test proxy source IP accounting using verified trusted proxies only.
- [ ] Health checks for web/signaling/relay/TURN; verify actual handshake/transfer probes.
- [ ] Monitor egress, bandwidth saturation, dropped sessions, error code, RTT, queue depth; no raw file/secret in logs.
- [ ] Run cross-LAN smoke + forced TURN, 1→3 test, integrity, disk-full/cancel scenarios.
- [ ] Staging deploy; documented rollback/disable features; review security gates.

## 6. Incident and rollback
- Relay failure: mark unavailable, avoid new sessions, reconnect affected sessions per protocol; preserve verified checkpoints locally if supported.
- Signaling outage: deny invalid/new joins gracefully, TTL stale state, maintain active data peer connections where safe.
- Abuse: rate-limit/session quota, revoke admission, close offending session; do not inspect/decrypt files to diagnose.
- Key leak or suspected XSS: disable affected routes, rotate affected credentials, notify users that copied files cannot be revoked, follow security incident procedure.
- Roll back to last known-good immutable build; compatibility/version gates during rollout, feature flags off first.

## 7. Cost model
Live P2P direct primarily consumes sender/receiver bandwidth. Relayed transfers incur relay ingress/egress for each copied byte; server bandwidth/egress caps and provider pricing matter. Encrypted store adds disk and read/egress. Benchmark before choosing instance sizes; no provider pricing or SLA promised.

References: upstream https://github.com/schollz/croc/blob/main/web/README.md and https://github.com/coturn/coturn .
