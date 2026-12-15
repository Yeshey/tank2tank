# QA Report — Tank2Tank @ `243d33e`

- **Tested Commit:** `243d33ec1f08c22d85d1982da346de677889c351` (merge of Sprint builds on top of prior PARTIAL `6867ce4`; delta = Safari-statics completion-16 `Symbol.dispose/asyncDispose` at pre-`createLibp2p` choke point + Safari<16 E2E leg, differential track spin (signed fwd speed ± yawRate×halfTrack), flat wall-end slabs (corner radius 0.55→0.18), continuous dynamic-bootstrap rediscovery (10 min retry, relayPeers==0 only), smoke reverse/pivot juice phases). Branch `t3/29bf2287`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-29bf2287-8b2d6d7b812d81cb`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa243-main`/`qa243-p2p`/`qa243-smoke1`/`qa243-p2p2`/`qa243-hop1`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeiathwriakerurxvmf5luooqk5fk4mamw6olrms3wttr4r74qxvtsq` (brief CID). Live `:8451/bootstrap.json` at audit = `commit: 243d33e`, `latestCid: bafybeiath…vtsq` (matches tested commit). Gateway `:8452/ipfs/<CID>/` HTTP 200 with relative `./assets/` refs; Kubo `pin/ls` recursive present; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeiath…q` → **OK** ("chunk carries BUG-37 fix markers, no banned pre-fix patterns"). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, kubo/0.43.2.
- **Kubo relay state:** `/libp2p/circuit/relay/0.2.0/hop` + `/stop` present in every live `ipfs id` probe this audit (start, mid, after strict run) — no flap observed this time. `:8453` WSS upgrade probe → `101 Switching Protocols` (plain-GET 404 semantics respected; smoke of the WS leg is via the E2E suite below).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up was never referenced).
- **Screenshots (committed):** `latest-243d33e.png` (smoke respawn frame, hyrulecastle: blue tank, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`), `xhost-castle-243d33e.png` (castle leg on pinned CID: `P2P ONLINE … webtransport + circuit-relay + webrtc`, `IPFS seeding · served 0 · fetched 50 · bafybeiath…vtsq`, scoreboard lists `QASky243`, green remote tank visible) + `xhost-sky-243d33e.png` (sky leg lists `QACastle243`). Note: xhost frames were captured at probe exit; castle pixel frame predates the final DOM poll (see matrix for the authoritative DOM transcript).

## Verdict: **PARTIAL**

`243d33e` is green on build/lint/unit (497/497)/prod-Kubo (9/9 incl. strict hop)/Bitswap/IPFS/cross-host/visuals/FPS/mobile/combat, but one gate still blocks a clean PASS:

1. **`tests/smoke.spec.ts` fails 3/3 independent runs on hyrulecastle** at the respawn-heading poll (BUG-QA243-1, carried from `6867ce4` BUG-QA686-1 — same signature, same received value ≈π/2 error). The frame shows the tank respawned (HP 100/100, kill-feed `E2E destroyed QA Tank`) but `__tank2tankPlayerPose().hullYaw` never enters the π/2±0.6 band within 10s. This is now the **only** app-side blocker between PARTIAL and PASS.
2. **`tests/p2p.spec.ts` flaked 1/2** (BUG-QA243-2): first batch run failed at the remote-hit/fire receipt leg (`B never observed a shell from A`); solo retry passed clean (direct `webrtc`, `hop=yes` late-start exactly-once, remote-hit `💥 Hit by Alpha!`). The aim-diag trace shows the retry loop burning shots at `alignErr` 0.06–0.24 (skip thresholds) — a flaky alignment leg, not a transport failure. Worth hardening, not a PASS blocker on its own if it stays at this rate, but it must be tracked.

Everything else verified PASS: build+lint, unit **497/497**, strict GAP-1 hop leg **PASS** this audit (`hop=yes`, 4.2s, `/hop` live throughout), prod-Kubo non-strict **9/9**, Bitswap seeding PASS, IPFS fetch from pinned CID with `verify-pin` OK, cross-host skyloft↔hyrulecastle **PASS** (both legs see each other, castle upgrades to direct `webrtc`, zero errors), FPS 59.9 median at both viewports on RTX 2060, mobile-touch **30/30**, combat-loop PASS.

### vs prior audit (`6867ce4` PARTIAL)
- Unit 492→**497** (+3 Safari-statics pins, +2 differential-track pins). Delta is capability-classification + constants + test legs — no networking-topology change, no js-libp2p patch.
- BUG-QA686-2 (strict hop unprovable) is **closed this audit**: `/hop` stayed live and `TANK2TANK_REQUIRE_HOP=1` passed in 4.2s.
- Smoke respawn-heading failure persists unchanged (BUG-QA243-1 = BUG-QA686-1). The differential-track delta (`3e12225`) touched `Tank.tsx` but not the respawn writes; the failure signature (received ≈1.570) is identical, i.e. hullYaw reads ≈0 (or π) while the product was expected at π/2.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa243-main`/`qa243-p2p`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warnings only: index 506kB, vendor-three 699kB, vendor-libp2p 925kB, vendor-rapier 2.1MB), `eslint .` clean. |
| Unit tests | ✅ PASS | **497/497** (10 files, 2.06s) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-243d33e.png` + `xhost-*-243d33e.png` vs ref: elevated-iso white grid floor, rounded cream/light-grey maze walls with flatter ends (radius 0.18 — reads closer to ref's slabs), soft studio shadows, sky-blue rounded tank with charcoal treads (wheels now differentially spun — visual only), circular radar, pill HUD. Nit (P3, carried): walls still cream/chunkier than ref's slim grey slabs; HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 497; identical spawn geometry across cross-host legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS in batch (hit→kill→respawn vs dummy, zero page errors). |
| Smoke | ❌ FAIL (BUG-QA243-1) | `smoke.spec.ts` FAIL ×3 independent hyrulecastle runs (batch + 2 solo). Boots/plays/shoots and mouse-slew (`180deg in 917ms`) pass; death-cycle respawn-heading poll times out at 1.570 rad error. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.8}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.7,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | **hyrulecastle** `mobile-touch.spec.ts` **30/30** in batch (twin-stick screen-relative both axes/orientations, floating sticks, rotate, busy-arena, bug34 hint, aim-release). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiath…vtsq/` HTTP 200 (relative `./assets/`); `verify-pin` **OK**; Kubo `pin/ls` recursive present; `bootstrap.json commit == 243d33e == tested commit`. Cross-host castle pill: `IPFS seeding · served 0 · fetched 50 · bafybeiath…vtsq`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in hyrulecastle slot `qa243-p2p`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). |
| Same-host P2P (local relay) | ⚠️ FLAKE (BUG-QA243-2) | `p2p.spec.ts`: batch run FAIL at remote-hit receipt (`B never observed a shell from A`, aim-diag `alignErr` 0.06–0.24 skips ×4); solo retry PASS (both-peers-online +4.1s, mesh+roster+BUG-28 agreement, generic-fire, remote-hit `💥 Hit by Alpha!`, direct `webrtc` + `hop=yes` late-start exactly-once +64.4s). Transport/discovery both runs green; failure is in the aimed-shot alignment leg. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (strict + non-strict) | `prod-kubo.spec.ts` **9/9 PASS** in batch: mesh through real Kubo + HTTPS leg + BUG-13 zero-console-errors + `:8453` WSS-only + Safari-class/WT-less/RTC-less/WebKit/Safari<16-Undefined legs. **Strict** `TANK2TANK_REQUIRE_HOP=1` solo: **PASS 4.2s** (`/hop` confirmed live in `ipfs id` before and after). BUG-QA686-2 closed. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID, argv-named `QACastle243`/`QASky243`: sky leg (flock, ARM Chromium) `{"pill":"P2P RELAY ONLY … IPFS idle","status":"online:1:webtransport:…:1:1:1:0:0:0","remote":"1","errors":[]}` with scoreboard listing `QACastle243`; castle leg (RTX 2060) final DOM `P2P ONLINE 6 players · 1 relay · webtransport + circuit-relay + webrtc … IPFS seeding · served 0 · fetched 50`, scoreboard listing `QASky243` (plus stale peers from concurrent QA slots traversing the shared Kubo pubsub — see BUG-QA243-3). Both legs zero page errors. Sky leg `IPFS idle` (gateway-HTTP origin, Helia walk not engaged — honest readout, same as prior audits). |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`); zero TODO/FIXME/@ts-ignore greps in non-test `src/`. Delta `6867ce4..243d33e` is capability-classification + constants + tests only — correct pattern, not a js-libp2p patch. Standing nits: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned); duplicated `AggregateError`/`Symbol.dispose` shims (classic twin + choke-point belt, unit-pinned against drift — acceptable while pinned). |

## Defects (exact repro, prioritized)

### BUG-QA243-1 (P1) — `tests/smoke.spec.ts` DIR fails 3/3: respawn heading never settles to π/2±0.6 *(carried,=BQ686-1)*
```bash
# hyrulecastle (fresh npm ci + build each run):
TANK2TANK_SLOT=qa243-main /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/smoke.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts tests/mobile-touch.spec.ts'
# → 33 passed, smoke FAIL: timeout 10000ms at smoke.spec.ts:735, Received: 1.5707023591191196
TANK2TANK_SLOT=qa243-smoke1 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/smoke.spec.ts'
# → FAIL againsolo: Received: 1.5695830643909 (third run in batch context identical signature)
```
Frame captured before the assert (`latest-243d33e.png`): tank respawned at spawn, HP 100/100, kill-feed `E2E destroyed QA Tank`. So death→respawn works; the *heading read* never lands in band (err ≈ π/2 exactly means hullYaw ≈ 0 while expected π/2). Code read this audit: `Tank.tsx` dead-leg re-asserts the park every frame and the un-park leg is the "single authoritative heading write" (`hullYawQuaternion(spawnClearHeading(...).yaw)`); `GameScene.respawn` writes the same heading. The #29953712 differential-track delta did not touch these writes, but it did add a per-frame physics-quaternion yaw read in the juice leg (`_q.copy(rb.rotation())` → `atan2`) — verify `__tank2tankPlayerPose()` reads the committed Rapier yaw and not a stale visual-group yaw after respawn, and that the un-park write actually fires when `dead` flips in the same tick as the respawn teleport. Diagnose (a) pose-surface yaw source, (b) both-write ordering under the death ticker, (c) whether `spawnClearHeading` at the spawn point actually returns π/2 for this seed. Fix product or test accordingly — do not loosen the 0.6 band.

### BUG-QA243-2 (P2) — `tests/p2p.spec.ts` remote-hit leg flaky (1/2 this audit)
```bash
TANK2TANK_SLOT=qa243-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts'
# → p2p FAIL: "B never observed a shell from A in its own sim (fire-leg receipt)" at p2p.spec.ts:633
#   aim-diag: 4 shots skipped at alignErr 0.261/0.083/0.060/0.070 (desired≈-1.66 vs turretYaw lagging), shellA=0 throughout
TANK2TANK_SLOT=qa243-p2p2 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/p2p.spec.ts'
# → PASS (1.1m): remote-hit proved on shot 3 after same skip pattern, webrtc direct, hop=yes
```
The transport legs (discovery, mesh, generic-fire, roster agreement) passed in both runs; only the aimed-shot alignment loop is race-prone (turret slew 90°/s vs mouse-projected aim point under load). Harden the loop: wait for turret alignment (`alignErr` below threshold sustained) before counting a shot, or widen the skip window — do not weaken the hit receipt assertion itself.

### BUG-QA243-3 (P3, test-infra) — shared-Kubo roster pollution across parallel QA slots
Castle cross-host DOM accumulated stale peers (`Pmxodx…`, `BootAlpha`, `WssAlpha`, `SafariAlpha`, …) from concurrent prod-kubo slots announcing into the same Kubo pubsub topics, inflating `remote-count` to 4–7. Harmless to the verdict (both named peers present, zero errors) but forces care in strict count assertions. Namespace QA callsigns per slot in `prod-kubo.spec.ts` or serialise prod-Kubo runs (carried from prior audit).

### Nit (P3 visuals, carried, narrowed)
Walls read cream-white/chunkier than the reference's slim light-grey slabs at close zoom; road wheels merge at overview zoom. The flat-end (0.18) change reads slightly closer. No cosmetic-only slices per human directive.

## Prioritized Fixes for the Builder
1. **Fix BUG-QA243-1 first:** trace `hullYaw` from Rapier body → `__tank2tankPlayerPose` across the death→respawn commit; assert the π/2 write lands and sticks (both commit orders, incl. the new juice-leg quaternion read). Re-prove smoke ×2 solo on hyrulecastle. This is the only app-side thing between PARTIAL and PASS.
2. **Harden BUG-QA243-2:** make the p2p remote-hit loop wait for sustained turret alignment before firing/counting; keep the receipt assertions strict. Re-prove p2p ×2.
3. **Keep (regression-guard):** strict GAP-1 hop leg (now provable — `/hop` live all audit); `Symbol.dispose`/`AggregateError` choke-point shims (unit-pinned sync); Safari<16 surface legs; `FaultTolerance.NO_FATAL` listen chain; roster-as-floor pill derivation; dynamic-bootstrap rediscovery; 59.9fps RTX profile at both viewports; Bitswap seeding proof; flat wall ends + differential track spin.

## Human Requests
- **Host watch (no code change):** Kubo AutoNAT stayed Public (`/hop` in Protocols) for this entire audit — keep it that way across restarts; re-probe `ipfs id` after any Kubo/host restart. (Prior flap BUG-QA686-2 did not recur.)
- **Runner/roster hygiene:** parallel QA slots on shared Kubo inflate each other's prod rosters (remote-count 4–7 observed cross-host). Namespace QA callsigns per slot in `prod-kubo.spec.ts` or serialise prod-Kubo runs.
- **BUG-24 host leg (carried, cosmetic):** `kuboMultiaddrs` in the bootstrap payload should be regenerated from live `ipfs id` addrs (includes a `/webrtc-direct/` addr the client filters — harmless).
