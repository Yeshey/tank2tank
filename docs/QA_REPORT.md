# QA Report — Tank2Tank @ `e677036`

- **Tested Commit:** `e6770366d4426fae73930268980ed9742bc9efbc` (merge of Lane-0 `46218b8` hung-IndexedDB deadline onto `47262fa`; Lane-1 `df1bb83` canSleep respawn fix is in ancestry). Branch `t3/dc1277be`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-dc1277be-d4777170503dc6ce`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-e677-main`/`qa-e677-p2p`/`qa-e677-single`/`qa-e677-smoke2`/`qa-e677-xhost`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online). Note: hyrulecastle had a concurrent builder slot (`t3-6a151f3c`, load ~3.5) during runs — flagged where load may matter (BUG-QAE677-2).
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `e677036`, CID `bafybeiefhb2h57u3wwtezx6ty65gqck54hhqllpi6sjcwcs2lvhvxcizzq` (matches brief CID). `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeie…vxcizzq` → **OK**; `verify-published.mjs --commit e677036` → **OK** (BUG-QAD0-2 from prior audit is closed). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `/hop` + `/stop` present at audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up never referenced).
- **Screenshots (committed):** `latest-e677036.png` (= `latest.png` from failing smoke run, hyrulecastle: blue tank respawned at spawn, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`, HP 100/100 — tank nose points north-west-ish, NOT the east clear-heading; see BUG-QAE677-1), `fps-e677036.png` (fps-probe 1280×720 frame pulled from hyrulecastle).

## Verdict: **PARTIAL**

Networking/IPFS/cross-host are fully green (the delta in `46218b8` — hung-IndexedDB deadline — is proven by the new `prod-kubo` hung-IDB leg inside the 12/12 batch). But the **smoke respawn-heading leg fails deterministically** at this commit (3/3 attempts, solo and batch, err ≈ π/2 = 1.571 rad vs strict 0.6 band), despite `df1bb83` claiming the canSleep root-cause fix made smoke+mobile+fps 33/33 ×2. The pose surface (`getHullYaw` from juice-group world quaternion) still reads the pre-death yaw ≥10s after respawn. That is the same class as prior BUG-QAD0-1, now hardened into a hard failure rather than a lag-that-polls-through — because the frame in `latest-e677036.png` shows the tank respawned facing its pre-death direction (NW), not the east avenue.

One main-batch mobile leg (aim stick spawn width 0 vs ≥95px) failed in the parallel batch but **passed solo** — classified load flake (BUG-QAE677-2), not a product defect, with repro below.

### vs prior audit (`d0d724a` PASS)
- Unit 521→**528** (+7, hung-IDB deadline pins). Delta `d0d724a..e677036` = `df1bb83` (canSleep/wakeUp, trace-probe deleted) + `46218b8` (IndexedDB deadline + hung leg).
- BUG-QAD0-2 (publish hygiene) **closed**: live bootstrap names `e677036` + brief CID, both verifiers OK.
- BUG-QAD0-1 (pose lags Rapier after respawn) **regressed to hard fail**: was poll-through lag at `d0d724a`; now smoke's 10s poll never enters the 0.6 band (3/3). The canSleep fix did not close it — see BUG-QAE677-1. Prior "fixed-in-effect" (batch 35/35 at `d0d724a`) was timing luck under different load.
- BUG-QAAB-3 (cross-host symmetry) **holds**: symmetric roster again (below).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa-e677-main`/`qa-e677-p2p`: `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warnings only), `eslint .` clean. Local `npm ci` on skyloft also clean (729 pkgs). |
| Unit tests | ✅ PASS | **528/528** (11 files) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nit | `latest-e677036.png` + `fps-e677036.png` vs ref: elevated-iso white diamond-grid floor, rounded cream/light-grey maze walls, soft studio shadows, saturated-blue rounded tank with charcoal treads + pale road wheels, domed turret, circular radar, pill HUD. Nits (P3): walls cream/chunkier than ref slim grey slabs; respawn frame shows tank facing NW (pre-death yaw) instead of east clear-heading — that is BUG-QAE677-1, not a styling nit. |
| Infinite maze | ✅ PASS | Maze unit tests in the 528; identical spawn geometry across cross-host legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in committed frames. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS in main batch (hit→kill→respawn vs dummy). |
| Smoke (respawn heading) | ❌ FAIL (P1) | `tests/smoke.spec.ts` FAIL 3/3 (batch + 2 solo): mouse-slew 918–920ms ✓, then respawn-heading poll timeout 10s, err 1.571/1.569/1.570 rad vs <0.6 (`smoke.spec.ts:735`). See BUG-QAE677-1. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.8}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.7,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ⚠️ PASS solo / flake in batch | Main batch 32/34: one leg failed (`844x390 mid-screen right-half thumb spawns aim stick…`, spawned width 0 vs ≥95, `mobile-touch.spec.ts:2130`). Solo re-run of that exact leg **PASS** (1 passed, 52.1s paired run). Classified load flake BUG-QAE677-2. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeie…vxcizzq/` HTTP 200 (relative assets); `verify-pin` + `verify-published` **OK** for `e677036`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in 12/12 batch (`TANK2TANK_REQUIRE_KUBO=1`): B seeded from A, gateway cut. Cross-host castle pill served 40 blocks (`…:1:40:50`), sky fetched 50 (`…:0:50`). New hung-IDB leg in `prod-kubo.spec.ts` PASS (part of 12/12). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS: both-peers-online +3.5s, mesh+roster+BUG-28 agreement, generic-fire +5.7s, avenue drive, remote-hit asserts, direct `webrtc`, `hop=yes` late-start exactly-once +48.3s. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (strict) | `prod-kubo.spec.ts` (in 12/12 with `TANK2TANK_REQUIRE_HOP=1`): mesh, WSS-only, Safari-class, RTC-less, WebKit, Safari<16 surface, hung-IDB legs all online zero-error. `/hop` live at audit. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (symmetric) | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID, names `QACastleE677`/`QASkyE677`, 200s hold: castle rostered sky +11.2s (lost+re-rostered +26s under shared-relay churn), held `online:2:webtransport,circuit-relay:…:1:40:50` to +201s, `errors=0`, FINAL rostered=true EXIT 0. Sky rostered castle +24.6s, held `online:2:…webrtc:…:0:50` (direct WebRTC upgrade) through +200s overlapping; its FINAL at +206s rostered=false only because castle's 200s window ended first (probe artefact, not asymmetry) `errors=0` EXIT 1. Both dialled same Kubo relay; sky upgraded to direct `webrtc`. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry in both legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`). Delta `46218b8` is a bounded store-open race with in-memory fallback — correct upstream-Helia usage, not a js-libp2p patch. Standing nit: `getHullYaw` reads juice-group world quat instead of Rapier `rb.rotation()` (the useFrame juice step already reads the body correctly) — that split is BUG-QAE677-1's likely fix site. |

## Defects (exact repro, prioritized)

### BUG-QAE677-1 (P1) — respawn heading never reaches pose surface (smoke deterministic FAIL, 3/3)
```bash
TANK2TANK_SLOT=qa-e677-single /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/smoke.spec.ts'
# → [mouse-slew] 180deg swing in 918ms
#   Error: expect(received).toBeLessThan(expected)
#   Expected: < 0.6   Received: 1.5688243575418377  (Timeout 10000ms, smoke.spec.ts:735)
# Solo rerun (qa-e677-smoke2): Received 1.570126177211555 — identical signature.
# Batch (qa-e677-main): Received 1.5712797160008605.
```
`df1bb83`'s theory was `@react-three/rapier` mesh-sync skips sleeping bodies (`if (isSleeping) return`), fixed via `canSleep={false}` (`Tank.tsx:262`) + `wakeUp()` on both respawn legs. At `e677036` the writes are present (`Tank.tsx:170-173` un-park `setRotation(hullYawQuaternion(spawnClearHeading…)` + `wakeUp()`; `GameScene.tsx:498-508` same + `wakeUp()`), and the screenshot taken *before* the assert (`latest-e677036.png`) shows the tank at spawn HP 100 facing NW — its pre-death direction — not east. Code-read: `getHullYaw()` (`Tank.tsx:110-116`) derives yaw from `juiceGroupRef.getWorldQuaternion(_q)`, i.e. the rendered object world transform, **not** `rb.rotation()` — while the useFrame juice step in the same file already reads `rb.rotation()` correctly (`_q.copy(rb.rotation())`). So every consumer of `getHullYaw` (pose surface, camera follow `SceneSetup.tsx:103`, minimap `MiniMap.tsx:110`, fire origin `GameScene.tsx:451`) can lag/diverge from the body even when the body write is correct. The canSleep fix addressed one sync-skip path but the pose surface still depends on r3f parent→child world-quat propagation timing. Fix: make `getHullYaw` read the Rapier body (`rigidBodyRef.current.rotation()` → forward `(sinφ,cosφ)` as the juice step does), or stamp/force the sync; re-prove smoke batch ×2 solo+batch on hyrulecastle. Do **not** loosen the strict 0.6 band or the 10s poll into a pass-through. Note the trace-probe spec that proved body-vs-rendered divergence was deleted in `df1bb83` — restore an equivalent readback (body yaw vs pose yaw) as a regression pin, not ad-hoc debug globals.

### BUG-QAE677-2 (P3) — mobile aim-stick spawn leg flakes under parallel-slot load (solo PASS)
```bash
# Batch (hyrulecastle load ~3.5, concurrent builder slot):
# tests/mobile-touch.spec.ts:2094 › 844x390 mid-screen right-half thumb spawns aim stick clear of the radar
#   expect(spawned!.w).toBeGreaterThanOrEqual(95) — Received: 0  (mobile-touch.spec.ts:2130)
# Solo:
TANK2TANK_SLOT=qa-e677-single /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/mobile-touch.spec.ts -g "mid-screen right-half thumb spawns aim stick clear of the radar"'
# → 1 passed
```
Spawned stick width 0 means the touch-spawn/measurement raced a frame under load. No product change indicated; keep this leg in isolated slots when running parallel sub-agents (per prior runner-hygiene note). If it recurs solo, escalate.

### Nit (P3 visuals, carried)
Walls read cream-white/chunkier than the reference's slim light-grey slabs at close zoom; HUD denser than ref (required P2P/IPFS diagnostics — accepted).

## Prioritized Fixes for the Builder
1. **Close BUG-QAE677-1 (P1, blocks PASS):** `getHullYaw` from Rapier body rotation (mirror the juice step), keep strict 0.6 poll, restore a body-vs-pose readback pin, re-prove `smoke` solo ×2 + full batch (smoke+mobile+fps+combat) ×2 on hyrulecastle RTX 2060 with no concurrent builder slot if possible. The `df1bb83` canSleep change alone is insufficient at `e677036` — do not re-ship it as the fix without the pose-surface change.
2. **Keep (regression-guard):** hung-IDB deadline + in-memory fallback (proven by new prod-kubo leg); flap-proof per-peer-latest hop verdict (strict leg green); namespaced roster-membership asserts; `Symbol.dispose`/`AggregateError`/`crypto.getRandomValues` choke-point shims; Safari<16 surface legs; `FaultTolerance.NO_FATAL` listen chain; dynamic-bootstrap rediscovery; publish gate (`verify-published` now names `e677036` — keep it that way); symmetric cross-host roster method (committed `cross-host-probe.mjs`, 200s polls both legs — note the shorter leg's FINAL=false after the longer leg exits is a probe artefact, judge by overlap window + `errors=0`).
3. **Visual nit (only if a Lane-1 slice is open anyway):** slim/grey the wall slabs toward ref; no cosmetic-only slice per human directive.

## Human Requests
- **Respawn-heading owner:** Lane 1 to fix BUG-QAE677-1 (pose surface vs Rapier body). No host change needed; re-audit will re-run smoke solo+batch.
- **Kubo watcher (no code change):** Kubo AutoNAT stayed Public (`/hop` in Protocols) and strict hop leg passed — keep it that way across restarts; re-probe `ipfs id` after any Kubo/host restart.
- **Runner hygiene:** hyrulecastle had a concurrent builder `vite build` during this audit (load 3.5) — heading/touch legs are load-sensitive; run QA heading legs in isolated slots without concurrent build slots where possible (BUG-QAE677-2).
- **Publish gate:** already satisfied at `e677036` (live bootstrap == tested commit/CID, both verifiers OK) — no action; keep running `verify-published.mjs` after every republish.
