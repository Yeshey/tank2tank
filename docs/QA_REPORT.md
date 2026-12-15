# QA Report — Tank2Tank @ `6867ce4`

- **Tested Commit:** `6867ce41901ec0fb64f0b947fe5d8b7ac4769b6e` (merges of Sprint builds on top of prior PASS `64e1d23`; delta = Safari statics completion-14/15 — `Promise.allSettled`/`queueMicrotask`/`Object.fromEntries`/`AbortSignal.*` + spec-faithful `AggregateError` classic inline `index.html` twin installed pre-module-graph, `GRID_MINOR` 0.375→1.5u floor re-measure, tread-trail reach 8s→4s). Branch `t3/dd9a1917`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-dd9a1917-223c1dcd77575a8e`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa686-main`/`qa686-p2p`/`qa686-xcastle`/`qa686-smoke{2,3}`/`qa686-hop2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeiaincu62v6egahyzvtcjrd6zoyfcyvjr7rs5k637mxhqm5vlqx5qe` (brief CID). Live `:8451/bootstrap.json` at audit = `commit: 6867ce4`, `latestCid: bafybeiain…x5qe` (matches tested commit). Gateway `:8452/ipfs/<CID>/` HTTP 200 with relative `./assets/` refs; Kubo `pin/ls` recursive present; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeiain…` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Kubo relay state (flapped during audit):** `/hop`+`/stop` present in 3 consecutive live `ipfs id` probes early, `/stop`-only minutes later (AutoNAT reachability watch — see BUG-QA686-2). The non-strict prod-Kubo suite classifies `host-no-hop` and passes; the strict `TANK2TANK_REQUIRE_HOP=1` leg timed out at 120s with `hop=no` on both peers in the same window, consistent with the flap, not a client regression.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up was never referenced).
- **Screenshots (committed):** `latest.png`/`latest-6867ce4.png` (smoke respawn frame on hyrulecastle: blue tank, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`), `xhost-castle-6867ce4.png` (castle leg: `IPFS seeding · served 0 · fetched 50 · bafybeiain…x5qe`, scoreboard lists `QASky686`) + `xhost-sky-6867ce4.png` (sky leg lists `QACastle686`).

## Verdict: **PARTIAL**

`6867ce4` is green on build/lint/unit/P2P/IPFS/cross-host/visuals, but two items block a clean PASS:
1. **`tests/smoke.spec.ts` fails 3/3 independent runs on hyrulecastle** at the respawn-heading poll (BUG-QA686-1) — a previously-green, product-adjacent gate. The frame shows the tank respawned (HP 100/100, kill-feed `E2E destroyed QA Tank`) but hull yaw never enters the π/2±0.6 band within 10s.
2. **Strict GAP-1 hop leg unproven again** (BUG-QA686-2): `/hop` flapped off mid-audit; strict run timed out with `hop=no`. Non-strict prod-Kubo (9/9 incl. mesh `remote=1`) passed in the same window.

Everything else verified PASS: build+lint, unit **492/492**, combat+fps+mobile **33/33** (smoke is the 34th), same-host P2P (direct `webrtc` upgrade + remote-hit), prod-Kubo non-strict **9/9** incl. Safari/WebKit/WT-less/RTC-less/Safari<16 `:8453` WSS legs, Bitswap seeding PASS, IPFS fetch from pinned CID with `verify-pin` OK, cross-host skyloft↔hyrulecastle **PASS** (both legs `remote=1`, zero errors), FPS 59.9 median at both viewports on RTX 2060.

### vs prior audit (`64e1d23` PASS)
- Unit 489→**492** (+3 Safari-statics pins). Delta is capability classification + the `AggregateError` inline twin + grid/tread constants — no networking-topology change, no js-libp2p patch.
- Smoke was PASS in the 34-batch at `64e1d23`; now fails at the respawn-heading leg (the `#29953707` poll-hardening is in-tree). The heading leg reads `__tank2tankPlayerPose()` — if the pose surface yaw convention or the respawn write changed in the sprint merges, the poll window may be wrong; if the product respawn heading regressed, the game itself is wrong. Either way it must be diagnosed before PASS.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa686-main`/`qa686-p2p`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warnings only: index 504kB, vendor-three 699kB, vendor-libp2p 925kB, vendor-rapier 2.1MB), `eslint .` clean. |
| Unit tests | ✅ PASS | **492/492** (10 files, 2.54s) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-6867ce4.png` + `xhost-*-6867ce4.png` vs ref: elevated-iso white grid floor (now 1.5u diamonds, 4/cell — reads closer to ref's resolved lines, no aliasing veil), rounded cream/light-grey maze walls, soft studio shadows, sky-blue rounded tank with charcoal treads, circular radar, pill HUD. Nit (P3, carried): walls still cream/chunkier than ref's slim grey slabs; HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 492; identical spawn geometry across cross-host legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS in batch (hit→kill→respawn vs dummy, zero page errors). |
| Smoke | ❌ FAIL (BUG-QA686-1) | `smoke.spec.ts` FAIL ×3 independent hyrulecastle runs (see defect). Boots/plays/shoots and mouse-slew (`180deg in 917ms`) pass; death-cycle respawn-heading poll times out. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS ×2: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.8}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | **hyrulecastle** `mobile-touch.spec.ts` **30/30** in batch (twin-stick screen-relative, floating sticks, rotate, busy-arena, bug34 hint, aim-release). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiain…x5qe/` HTTP 200 (relative `./assets/`); `verify-pin` **OK**; Kubo `pin/ls` recursive present; `bootstrap.json commit == 6867ce4 == tested commit`. Cross-host castle pill: `IPFS seeding · served 0 · fetched 50 · bafybeiain…x5qe`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in 11-batch hyrulecastle slot `qa686-p2p`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS: both-peers-online +4.3s, mesh+roster+BUG-28 agreement, generic-fire, remote-hit (`💥 Hit by Alpha!`), direct `webrtc` + `hop=yes` late-start exactly-once (+36.3s). |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (non-strict) / ⚠️ strict blocked (BUG-QA686-2) | `prod-kubo.spec.ts` **9/9 PASS** in 11-batch: mesh through real Kubo + HTTPS leg + BUG-13 zero-console-errors + `:8453` WSS-only + Safari-class/WT-less/RTC-less/WebKit/Safari<16 legs (15). Strict `TANK2TANK_REQUIRE_HOP=1` re-run: `hop=no` on both peers, 120s timeout — `/hop` flapped off (live `ipfs id` flipped `/hop`+`/stop` → `/stop`-only within the audit). Second strict attempt died earlier on roster inflation (remote-count 3–5, see BUG-QA686-2 note). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (argv-named `QACastle686`/`QASky686`, probe deleted after): castle leg `{"best":{"pill":"P2P ONLINE1 player · 1 relay · webtransportIPFS seeding · served 0 · fetched 50 · bafybeiain…x5qe","status":"online:1:webtransport:…:1:1:1:1:0:50","remote":"1"},"errors":[]}` with scoreboard listing `QASky686`; sky leg `{"best":{"pill":"P2P ONLINE1 player · 1 relay · webtransportIPFS idle","status":"online:1:webtransport:…:1:1:1:0:0:0","remote":"1"},"errors":[]}` with scoreboard listing `QACastle686`. Both frames non-blank, same maze. Sky leg `IPFS idle` (fetched via gateway HTTP, Helia walk not engaged on that origin — honest readout). |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`); zero TODO/FIXME/@ts-ignore greps in non-test `src/`. Delta `64e1d23..6867ce4` is capability-classification + constants only — correct pattern, not a js-libp2p patch. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned) — tied to exact pin, ideally replaced by upstream public served-counter API. The duplicated `AggregateError` shim (`index.html` classic twin + `ipfsSeed.ts` choke-point belt) is unit-pinned against drift — acceptable, but prefer a single generated/installer source if the sync burden grows. |

## Defects (exact repro, prioritized)

### BUG-QA686-1 (P1) — `tests/smoke.spec.ts` fails 3/3: respawn heading never settles to π/2±0.6
```bash
# hyrulecastle slot qa686-smoke3 (fresh npm ci + build each time):
TANK2TANK_SLOT=qa686-smoke3 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/smoke.spec.ts'
# run 1 (qa686-main batch, 34 tests): "tank never turned to yaw≈π/2 … (lastErr=0.22, posKey=a)" at smoke.spec.ts:206
# runs 2–3 (qa686-smoke2/3 solo): expect.poll(...).toBeLessThan(0.6) timeout 10000ms at smoke.spec.ts:697
#   Received: 1.5708928503763517 (exactly π/2 — yaw reads ~0 or ~π, i.e. pre-respawn-frame or wrong-axis)
```
Frame captured before the assert (`latest.png`, Nit-2 hardening working): tank respawned, HP 100/100, kill-feed `E2E destroyed QA Tank`. So death→respawn works; the *heading read* never lands in band. Diagnose: (a) is `__tank2tankPlayerPose().hullYaw` the committed Rapier yaw or a stale visual-group yaw after respawn? (b) does the product respawn actually write `spawnClearHeading` (π/2) — or did a sprint merge re-order `Tank.tsx` dead-leg park vs `GameScene.respawn` writes (the #29953704 interleaving class)? (c) is `respawnErr` measuring against the right axis after the grid/camera changes? Fix product or test accordingly — do not loosen the 0.6 band.

### BUG-QA686-2 (P2, host/test-infra) — strict GAP-1 `/hop` leg unprovable while Kubo AutoNAT flaps; roster inflation on retry
```bash
TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo"
# attempt 1: neither peer upgraded (hop=no both, "upgrade waiting for relay reservation") — timed out 120s
# attempt 2: remote-count stuck at 3–5 (expected "1") for 90s — stale peers from concurrent QA slots
#   polluting the prod roster via the shared Kubo pubsub forwarder
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # /hop+/stop early → /stop-only minutes later
```
(a) Keep Kubo AutoNAT durably Public (`/hop` in Protocols) across restarts — host watch, see Human Requests. (b) Roster test should tolerate/identify QA-slot peers (unique callsign prefix filter) or run solo on an idle slot; parallel QA slots sharing one Kubo announce into each other's rosters.

### Nit-3 (P3 visuals, carried, narrowed)
Walls read cream-white/chunkier than the reference's slim light-grey slabs at close zoom; road wheels merge at overview zoom. The 1.5u floor re-measure reads closer to the reference's resolved diamonds (no regression). No cosmetic-only slices per human directive.

## Prioritized Fixes for the Builder
1. **Fix BUG-QA686-1 first:** trace `hullYaw` from Rapier body → `__tank2tankPlayerPose` across the death→respawn commit; assert the π/2 write lands and sticks (both commit orders). Re-prove smoke ×2 solo on hyrulecastle. This is the only thing between PARTIAL and PASS on the app side.
2. **Close BUG-QA686-2 evidence gap:** re-run strict `TANK2TANK_REQUIRE_HOP=1` solo when `/hop` is confirmed present in a fresh `ipfs id` probe and no other QA slots are announcing; record the verdict line.
3. **Keep (regression-guard):** `AggregateError` inline twin + choke-point belt (unit-pinned sync); Safari<16 surface legs; `FaultTolerance.NO_FATAL` listen chain; roster-as-floor pill derivation; 59.9fps RTX profile at both viewports; 1.5u diamond grid; Bitswap seeding proof.

## Human Requests
- **Host watch (no code change):** Kubo AutoNAT reachability flapped `/hop`+`/stop` → `/stop`-only during this audit. Keep it durably Public across restarts; re-probe `ipfs id` Protocols after any Kubo/host restart. If it settles `/stop`-only durably, that's a `skyloft` host request (GAP-1 strict leg will fail loudly by design — client code is not the cause).
- **Runner/roster hygiene:** parallel QA slots on shared Kubo inflate each other's prod rosters (remote-count 3–5). Either namespace QA callsigns per slot in `prod-kubo.spec.ts` or serialise prod-Kubo runs.
- **BUG-24 host leg (carried, cosmetic):** `kuboMultiaddrs` in the bootstrap payload should be regenerated from live `ipfs id` addrs (includes a `/webrtc-direct/` addr the client filters — harmless).
