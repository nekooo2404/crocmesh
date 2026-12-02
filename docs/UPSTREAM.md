# Upstream tracking

## Source

- Repository: https://github.com/schollz/croc
- Default branch observed: main
- License observed: MIT (preserve original LICENSE and copyright notice).
- Survey: README.md, web/README.md, go.mod, web/package.json, web/src/protocol/client.ts, engine-related docs, storage.ts, public-relay.ts, cmd/croc-web/main.go.
- Survey reflects repository content available during architecture discussion. It is not a pinned reproducible checkout or a guarantee of current release behavior.

## Pin record — filled during TASK-001

| Field | Value |
|---|---|
| Fork / Repo URL | https://github.com/nekooo2404/crocmesh |
| Layout | `croc/` (read-only upstream reference, vendored) · `crocmesh/` (new CrocMesh Go + Web code) |
| Repo commit SHA (vendored `croc/`) | `e778613ff6bdaf941c3c49bdffede620d7b31601` (`2026-12-02`) |
| Upstream module / version | `github.com/schollz/croc/v11` (MIT License, Copyright (c) 2017-2025 Zack) |
| Upstream source URL | https://github.com/schollz/croc.git |
| Go toolchain | `croc/go.mod`: `go 1.27.4` · local dev observed: `go1.27.3 windows/amd64` |
| Node/npm toolchain | `croc/web/package.json`: `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` · local dev observed: `Node v24.19.0`, `npm 12.0.2` |
| Web guidance | `GoogleChrome/modern-web-guidance` installed at `.agents/skills/modern-web-guidance` |
| Baseline tests | See `TASKS.md` Evidence log |
| Last upstream review | 2026-12-02 |
| Compatibility policy | legacy 1:1 protocol remains compatible with pinned `croc/` |

Do not confuse blob SHA (individual file) with commit SHA. Avoid assuming the module version or dependency version from prior survey is applicable to a different pin.

## Upstream map

| Reference | Why relevant |
|---|---|
| [README.md](https://github.com/schollz/croc/blob/main/README.md) | Features, CLI, relay, storage |
| [web/README.md](https://github.com/schollz/croc/blob/main/web/README.md) | Dev/build, web bridge, current boundaries |
| [web/src/protocol/client.ts](https://github.com/schollz/croc/blob/main/web/src/protocol/client.ts) | prepareFiles/sendFiles/receiveFiles |
| [web/src/protocol/types.ts](https://github.com/schollz/croc/blob/main/web/src/protocol/types.ts) | callbacks/offer/settings/sinks |
| [web/src/protocol/engine.ts](https://github.com/schollz/croc/blob/main/web/src/protocol/engine.ts) | native worker and cryptographic operations |
| [web/src/protocol/storage.ts](https://github.com/schollz/croc/blob/main/web/src/protocol/storage.ts) | file destinations and large-file fallback |
| [web/src/public-relay.ts](https://github.com/schollz/croc/blob/main/web/src/public-relay.ts) | pool selection, cache, code mapping |
| [cmd/croc-web/main.go](https://github.com/schollz/croc/blob/main/cmd/croc-web/main.go) | web server entrypoint |
| [src/docs/NATIVE_BROWSER_TRANSFERS.md](https://github.com/schollz/croc/blob/main/src/docs/NATIVE_BROWSER_TRANSFERS.md) | native crypto/streaming baselines |
| [src/docs/STORED_TRANSFERS.md](https://github.com/schollz/croc/blob/main/src/docs/STORED_TRANSFERS.md) | opt-in encrypted store |
| [LICENSE](https://github.com/schollz/croc/blob/main/LICENSE) | MIT copyright |

Links intentionally point to upstream main for discovery; replace references with pinned commit permalinks in baseline records.

## Upstream sync procedure
1. Ensure clean working tree or preserve user changes; don't reset/force push.
2. `git fetch upstream --tags`; compare current pin to intended revision; review changelog, crypto, relay, web and dependency changes.
3. Use a dedicated update branch; merge/rebase according to repository policy, not blindly.
4. Resolve conflicts without dropping licensing or changing legacy protocol without ADR.
5. Run baseline/interop/security and affected milestone tests; report actual outcomes.
6. Update pin record and dependency/compatibility matrix after review; document rollback.
7. Merge/push only with repository authorization.

## Known boundaries from surveyed source
- Web clients use native TypeScript/browser APIs for file transfer; one peer/transfer at a time per existing UI.
- Browser relay gateway uses allowlisted TCP destinations; direct browser P2P not implemented by existing Croc live transport.
- Upstream Croc can select a relay from an ordered pool; assignment is code-dependent. Pool selection is not live cross-relay transfer migration.
- Upstream has optional encrypted stored transfer and receiver count/lifetime; this is not live P2P swarm.
- Resume varies by transfer mode and destination/browser capability; browser storage limitations require explicit testing.
- A survey of source files does not establish throughput, security audit status or compatibility of a modified fork.
