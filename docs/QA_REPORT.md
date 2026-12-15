# QA Report — Tank2Tank @ `43e35ee`

- **Tested Commit:** `43e35ee3d31c60100ee6cfdf117d7bca02d512b5` (merge of `0b64274` Safari completion-12 ES2026 Uint8Array base64/hex shim + completion-11 TypedArray family, on top of `04822d3`). Branch `t3/0f16001a`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-0f16001a-053d93f9a534786c`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa43-main`/`qa43-p2p2`/`qa43-xcastle`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for the sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (CASTLE_ONLINE).
- **Pinned CID tested:** `bafybeia234v4pu5ooka73lvz3nsqdhxknugck6xn2wcjz77o6e3oy4bvsu` (brief CID). Live `:8451/bootstrap.json` at audit = `commit: 43e35ee`, `latestCid: bafybeia23…bvsu` (matches tested commit — churn from prior audit is closed). Gateway `:8181` HTTP 200 and `:8452` HTTPS 200 for the CID; Kubo `pin/ls` recursive present; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeia23…` → **OK**.
- **Kubo relay state:** `ipfs id` Protocols list **both** `/libp2p/circuit/relay/0.2.0/hop` and `/stop` (probed live, repeatedly) — strict leg PASS (below). PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`. Pubsub/ls shows `tank2tank/v1` + `_peer-discovery._p2p._pubsub` (forwarder running). NOTE: my first probe filtered relay *Addresses* (empty by design — no circuit listen addrs advertised pre-reservation); the hop evidence is in *Protocols* + the strict test's identify trace, not Addresses. Prior-audit `/stop`-only flap did not recur.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `latest.png`/`latest-43e35ee.png` (smoke mid-run on hyrulecastle: blue tank hit by E2E harness, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD), `xhost-castle-43e35ee.png` + `xhost-sky-43e35ee.png` (simultaneous cross-host pair, each listing the other), refreshed `p2p-a.png`/`p2p-b.png` (hyrulecastle p2p run).

## Verdict: **PASS**

`43e35ee` is fully green. On **hyrulecastle RTX 2060**: build+lint clean, unit **488/488**, smoke+combat+fps+mobile **34/34** (incl. the BUG-QA90-1 respawn-heading path and arbitrary-heading mobile #27), same-host P2P PASS, prod-Kubo **9/9** incl. Safari/WebKit/WT-less/RTC-less/Safari<16 `:8453` WSS legs, Bitswap seeding PASS, **strict `TANK2TANK_REQUIRE_HOP=1` PASS on first try (3.2s)**, IPFS fetch from pinned CID with `verify-pin` OK, and cross-host skyloft↔hyrulecastle **PASS bidirectionally** on the pinned CID with zero console/page errors and non-blank frames on **both** legs.

No blocking defects. One P3 infra nit (parallel-slot deps race + solo-smoke webServer timeout, below) — neither reproduced sequentially; neither is app code.

### vs prior audit (`04822d3` PASS)
- All prior PASS legs re-verified green; unit 484→**488** (+4 completion-12 tests), new Safari<16 surface now deleting the six ES2026 `Uint8Array` methods — PASS.
- Solo-smoke durability re-run (sub-probe A run 2) hit a 60s `config.webServer` startup timeout with 0 tests executed while sibling lanes held the runner — infra, not a heading regression (same smoke had PASSed 43.7s minutes earlier in the full chain; re-attempt solo next audit when slots are idle).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa43-main`: `npm ci --prefer-offline` ✓ (729 pkgs, 9s), `tsc -b && vite build` ✓ (1760 modules, 8.75s; >500kB chunk warning only), `eslint .` clean. Runner = nix devShell env on hyrulecastle. |
| Unit tests | ✅ PASS | **488/488** (10 files, 2.46s) hyrulecastle — ipfsSeed 53 (+TypedArray/base64 families), constants 215, netClient 140, combat/pinVerify/bitswapProbe/protocol/maze/remoteWorld/peerId green. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-43e35ee.png` + both `xhost-*-43e35ee.png` vs ref: elevated-iso white grid floor, rounded cream/light-grey maze walls, soft studio shadows, sky-blue rounded tank (stub barrel, low cupola, charcoal treads), circular radar full-disc, pill HUD. Nits carried (P3): walls read cream-white vs ref light-grey (pixel census still owed); road wheels merge at overview zoom; HUD denser than ref (required P2P/IPFS diagnostics — accepted). One probe artifact: the *first* (env-name) cross-host attempt produced duplicate `QASky43` scoreboard rows because both browsers defaulted to the same name — probe bug, fixed by argv names (see Cross-host row); not an app defect. |
| Infinite maze | ✅ PASS | Maze unit tests in the 488; identical spawn geometry in both cross-host frames/scoreboards. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + blips + heading wedge visible/centred in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS (20.4s: hit→kill→respawn vs dummy, zero page errors); smoke shoot-dummy leg PASS. |
| Smoke | ✅ PASS | `smoke.spec.ts` PASS (43.7s) in full chain — boots/play/shoot/death-cycle incl. respawn-heading strict assert + BUG-29 drive-direction pin. Solo re-run inconclusive (webServer timeout, 0 tests — Nit-1). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS ×2: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.7}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | **hyrulecastle** `mobile-touch.spec.ts` **30/30** in batch (incl. twin-stick, floating sticks, landscape rotate, busy-arena, bug34 hint, aim-release, arbitrary-heading #27 yaw~π/2 at 34.6s). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeia23…bvsu/` HTTP 200 (relative `./assets/` refs); `verify-pin` **OK**; Kubo `pin/ls` recursive present; both cross-host legs pill `IPFS seeding · served 0 · fetched 5/1 · bafybeia23…bvsu` (first env-attempt legs showed `served 20/7 · fetched 35/50` + partial-seed counters). `bootstrap.json commit == 43e35ee == tested commit`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (21.1s) hyrulecastle slot `qa43-p2p2`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). Cross-host pills corroborate served/fetched counters on the pinned CID. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (55.2s): both peers online, mesh+roster agreement, cross-fire remote-hit, direct `webrtc` + `hop=yes` late-start asserted exactly-once. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ **PASS strict** | `prod-kubo.spec.ts` **9/9 PASS** (15.3s) incl. Safari-class/WT-less/RTC-less/WebKit/Safari<16 legs via `:8453` WSS. **Strict re-run PASS first try**: `TANK2TANK_REQUIRE_HOP=1 … -g "two browsers mesh through real skyloft Kubo"` **1 passed (3.2s)** slot `qa43-p2p2` (no retry; verdict `upgraded` short-circuit in spec). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (argv-named legs, worktree-root `qa-xhost-probe.mjs`, deleted after): castle `{"name":"QACastle43","seenOther":true,"remote":"1","status":"online:1:webtransport:…:1:1:1:1:0:5","ipfs":"IPFS seeding · served 0 · fetched 5 · bafybeia23…bvsu","errors":[]}`; sky `{"name":"QASky43","seenOther":true,"remote":"1","status":"online:2:webtransport,circuit-relay:…:1:1:1:1:0:1","ipfs":"IPFS seeding · served 0 · fetched 1 · bafybeia23…bvsu","errors":[]}`. Each scoreboard lists the other (+ dummies). Both frames show both tanks in the same maze, **zero errors, non-blank both legs**. (First env-named attempt: both peers defaulted to `QASky43` → duplicate row, `remote=1`, `served 20/7, fetched 35/50`, `errors:[]` — still proves mesh+seeding; re-run with argv names is the committed evidence.) |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across hosts in cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three`); zero TODO/FIXME/@ts-ignore greps in non-test `src/`. Delta `04822d3..43e35ee` is Safari capability shims (TypedArray receivers + ES2026 Uint8Array base64/hex) at the pre-`createLibp2p` choke point, spec-semantics-pinned — correct pattern, not a js-libp2p patch. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned) — tied to exact pin, ideally replaced by upstream public served-counter API. |

## Defects / Nits (exact repro, prioritized — none blocking)

### Nit-1 (P3, test-infra) — parallel-slot deps race + solo-smoke webServer timeout
```bash
# Attempt 1 (parallel slots qa43-main + qa43-p2p racing npm ci on shared deps cache):
TANK2TANK_SLOT=qa43-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/prod-kubo.spec.ts …'
# → TS2318 Cannot find global type 'Array' / lib.es2023.d.ts not found (half-linked deps symlink mid-reify)
# Sequential re-run (slot qa43-p2p2, npm ci first): 12/12 PASS incl. strict hop, no retry.

# Sub-probe A solo smoke re-run (concurrent lanes on runner):
npx playwright test tests/smoke.spec.ts   # → Timed out waiting 60000ms from config.webServer (0 tests)
# Same smoke PASSed 43.7s in the preceding full chain.
```
Builder/ops: runner should hold the per-lockfile deps lock through symlink+build (or document "one npm-ci per lockfile at a time"); QA should schedule solo-smoke durability checks when slots are idle. Verdict unaffected — sequential evidence is complete.

### Nit-2 (P3, evidence hygiene, carried) — smoke failure-path screenshot
`tests/smoke.spec.ts` writes `latest.png` before the heading assert (fixed in `1c87869`) — good; a failure *before* that point still loses the visual. Add screenshot in `finally`/on-failure. Moot this audit (smoke PASS, `latest.png` written).

### Nit-3 (P3 visuals, carried)
Wall grey census vs reference (~240 tops, 200–235 flanks) still owed; road-wheel legibility at overview zoom. Fine-diamond grid readable — no regression.

## Prioritized Fixes for the Builder
1. **Keep (regression-guard):** smoke respawn-heading strict `0.6` assert + BUG-29 drive pin — PASS in-chain this audit; re-run smoke solo ×2 when the runner is idle to close the Nit-1 durability gap.
2. **P3 test-infra:** serialise per-lockfile `npm ci` in the remote runner / document the race (Nit-1); smoke failure-path screenshot (Nit-2).
3. **P3 visuals (carried):** pixel-census wall grey vs reference; road-wheel legibility at overview zoom.
4. **Keep:** strict `TANK2TANK_REQUIRE_HOP=1` in QA rotation; Safari completion-11/12 shims (Safari family incl. real WebKit + Safari<16 PASS); Bitswap seeding proof; 59.9fps RTX profile at both viewports; fine-diamond grid.

## Human Requests
- **No new host requests.** GAP-1 host leg remains cleared (`/hop` in Protocols live; strict PASS first try). Watch item: keep Kubo AutoNAT reachability durably Public across restarts (re-probe `/hop` in Protocols after any Kubo/host restart); if it regresses to `/stop`-only, strict leg will fail loudly by design.
- **Publish alignment (closed):** `:8451/bootstrap.json` = `43e35ee` / `bafybeia23…bvsu` == tested commit/CID this audit. Keep publishing in lockstep; next audit re-confirms.
- **BUG-24 host leg (carried, cosmetic):** `kuboMultiaddrs` in bootstrap payload should be regenerated from live `ipfs id` addrs (includes a `/webrtc-direct/` addr the client filters — harmless).
