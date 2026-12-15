# QA Report — Tank2Tank @ `9e8ec89`

- **Tested commit:** `9e8ec89fb8c4859b42a7c65842393f9427b73e9d` (branch `t3/a3973ae1`; delta since prior audit `7998275`: `d33b1ac` mobile-direction re-derivation + Safari<16 `Object.fromEntries` removal, `5a4046c` pen-target scoreboard gate, `47b54be` S2 gate continuation / discovery re-dial / go-relay repro; stress tooling only in `47b54be`).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa9e8-build`, `qa9e8-visual`, `qa9e8-mobile`, `qa9e8-p2p`, `qa9e8-prod`, `qa9e8-solo`, `qa9e8-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeidgcomef472cokfgu3fy7jqs5csf4ai65yxrenkmyxvi7uiopm7im` served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` throughout. Note: live `:8451/bootstrap.json` advanced to `6498862` / new CID *during* this audit (main moved on) — cross-host legs deliberately used the `9e8ec89` pinned CID above and both joined cleanly from it.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-9e8ec89.png` (= fresh `latest.png` spawn frame from visual batch), runner-refreshed `latest.png`, `fps-probe-*.png`, `ref-pose.png`, `sandbox-*.png`, `tread-trail.png` etc. Mobile frame `fps-probe-390x844.png` eyeballed: 3-row scoreboard (pen targets correctly hidden), radar visible, no HUD overlap.
- **Tooling note:** first parallel batch failed spuriously — hyrulecastle deps cache dir for this lockfile (`850c1462…`) was created empty by a raced `npm ci` (lock dir existed, `node_modules` empty → `tsc: command not found` / `ERR_MODULE_NOT_FOUND @playwright/test`). Cleared the poisoned deps dir and re-ran `npm ci` once serially; all results below are from the repaired cache. Runner hardening suggestion for builder (not a game defect): treat an empty `node_modules` as cache-miss.

## Verdict: **PARTIAL**

Two of three carried defect families are **closed**: BUG-QA-799-1 (mobile yaw — solo directional subset 10/10), BUG-QA-799-2 (scoreboard baseline — mobile suite busy/twin specs pass in batch), BUG-QA-799-3 (Safari <16 — prod batch 13/13 incl. that spec). Build/lint clean, **unit 756/756**, visual batch **9/9**, prod incl. Bitswap **13/13**, p2p core PASS, cross-host reciprocal rostering **PASS** (10th pair), FPS 59.9 both viewports.

Held at PARTIAL by:
1. **Spawn-near ring placement** (BUG-QA-799-4, carried): failed batch (`dist=14.49 > 14`) **and** solo rerun (`dist=14.71 > 14`) — now consistently over the upper bound, 3rd consecutive audit.
2. **Tank silhouette vs reference** (BUG-QA-799-5, carried visual P2): no tank-geometry code changed in this delta.

### vs prior audit (`7998275` PARTIAL)
- **Closed:** BUG-QA-799-1 mobile yaw (was 10 specs; now solo 10/10 on the directional subset), BUG-QA-799-2 scoreboard baseline (was 4 specs; busy/twin pass), BUG-QA-799-3 Safari <16 canvas (was 1 spec; prod 13/13).
- **Held:** BUG-QA-799-4 spawn-near (now over-bound in both batch and solo), BUG-QA-799-5 tank silhouette.
- **New note:** under 4-way parallel GPU load the mobile calibrate-turn helper timed out (15s) in 3 specs that pass solo — load-sensitivity, not a direction regression (see matrix).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa9e8-build`: `tsc -b && vite build` OK (chunk warnings only), lint rc=0. (Remote runner uses the flake-derived fast devshell; equivalent `nix develop` env.) |
| Unit tests | ✅ PASS (756/756) | **hyrulecastle** `qa9e8-build`: 17 files, 756 passed. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-9e8ec89.png`: white fine-grid floor ✓, grey slab walls ✓, soft shadows ✓, blue hull + dark treads visible (3 tanks legible), HUD pills/radar/HP bar ✓. Still failing (carried BUG-QA-799-5): at spawn zoom wheels read as pale side panels / equal discs rather than 5 distinct taller corner wheels; barrel/mantlet/muzzle illegible pointing screen-left; hull silhouette boxy vs chunky toy reference. Mobile `fps-probe-390x844.png`: scoreboard capped at 3 rows, radar unobstructed, sticks clear of HUD. |
| Infinite maze | ✅ PASS | Maze units in 756; BUG-28 maze-agreement phase PASS in p2p core spec (both peers same walls, `mesh+roster+BUG-28 agreement +3.8s`). |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile screenshots; centre-dot holds. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 917ms), `combat-loop.spec.ts` PASS, p2p remote-hit PASS (`alignErr=0.002`, `Hit by Alpha!`, direct `webrtc`, `hop=yes exactly-once +21.5s`). |
| Mobile touch | ✅ PASS (solo) / ⚠️ load note | **hyrulecastle** `qa9e8-mobile` full suite under 4-way parallel load: **28 passed / 3 failed** — all 3 failures were `calibrateTurnToPlusZ` 15s timeouts (844×390 stick-up/right calibrated, arbitrary-heading), no direction assertion reached. **Solo rerun `qa9e8-solo` of the 10 directional specs incl. those titles: 10/10 PASS.** Prior-audit scoreboard specs (busy ×2, twin ×2) PASS in batch. Fix direction: raise calibrate budget or make parallel-slot runs serial for this file; do not reintroduce stale-yaw assertions. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.8ms** (n=472, RTX 2060 ANGLE), 390×844 **59.9 FPS median 16.7ms p95 16.7ms** (n=480). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeid…7im/` 200 throughout; both cross-host legs loaded from pinned CID, joined, errors=0, fetched 52 blocks each. (Live bootstrap.json advanced to `6498862` mid-audit — see header.) |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut; `blocksServed>0`); cross-host legs: castle fetched 52 blocks by +6s, sky reached 52 by +79.6s with served counter rising in castle leg (→43 served). |
| Same-host P2P (local relay) | ⚠️ PARTIAL (5/6) | `p2p.spec.ts`: core PASS (both-online +3.7s, remote-hit, direct `webrtc`, `hop=yes` exactly-once +21.5s); join-gate ×2 PASS; join-diag ×2 PASS. **spawn-near FAILS batch (`dist=14.49 > 14`) and solo (`dist=14.71 > 14`)** — BUG-QA-9E8-1. |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | `prod-kubo.spec.ts` + bitswap + `public-bootstrap.spec.ts`: two-browser mesh, HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class (WT-less) desktop+HTTPS, RTC-less+WT-less, **WebKit mobile-Safari PASS**, **Safari <16 surface PASS (BUG-QA-799-3 closed)**, hung-IDB fallback, Bitswap strict, publics-only mesh, delegated-routing providers — all PASS. |
| Joining gate + sandbox | ✅ PASS | `joining.spec.ts` 5/5 PASS incl. held/happy/mobile, breakout, pen-target aimed kill pre-ready. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 10th pair) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold. Attempt 1 (sky leg missing local `node_modules`) correctly never rostered. Attempt 2: `QACastle9e8b` (hyrulecastle) rostered sky **+36.0s**, held rostered to FINAL +151.1s (`circuit-relay`, 52 fetched / 43 served, errors=0); `QASky9e8b` (skyloft flock) rostered castle **+11.2s**, direct **`webrtc` from +40.4s**, held rostered +11.2s→+135.6s (lost roster only at final instant after castle browser closed; FINAL read rostered=false, errors=0). Both legs rostered each other — PASS. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides; upstream pins held except `@libp2p/ping ^3.1.20` caret (`package.json:27`). No js-libp2p internal hacks found; S2 discovery split uses upstream `pubsubPeerDiscovery` correctly. |

## Defects (exact repro, prioritized)

### BUG-QA-9E8-1 (P1, carried from BUG-QA-799-4, 3rd audit) — spawn-near ring placement consistently over upper bound
```bash
# hyrulecastle qa9e8-p2p batch:
npx playwright test tests/p2p.spec.ts -g "spawn-near"
# → FAIL: dist(A,B)=14.49, expect <= 14 (tests/p2p.spec.ts:866)
# hyrulecastle qa9e8-solo rerun (quiet host, single spec):
# → FAIL (same bound): dist(A,B)=14.71, expect <= 14 (tests/p2p.spec.ts:866)
```
At `7998275`: batch `14.43 > 14` solo `4.66 < 5` (both bounds across runs). At `9e8ec89`: over-bound in both batch and solo — no longer looks like pure load flake; ring radius lands just outside [5,14] on the high side. Fix direction: snapshot RTT+anchor pose atomically at placement, clamp final ring point to the [5,14] envelope after wall-clearance search (wall-avoidance push-out likely adds the excess), and add a unit pin for the clamp. Measure the ring helper output distribution before widening the test bound.

### BUG-QA-9E8-2 (P2 visual, carried BUG-QA-799-5) — tank silhouette at spawn zoom still off-reference
```text
latest-9e8ec89.png vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, soft shadows, blue hull + dark
  continuous track band, HUD/radar pills, HP bar, domed turret reads at distance.
- STILL FAILING: corner wheels not visibly taller than middles at spawn zoom
  (pale side panels / equal discs); barrel+mantlet+muzzle illegible pointing
  screen-left; hull boxy vs reference chunky rounded toy tank.
```
Judge same-pose heading screen-left at 1280×720 vs reference. Visual-only; keep colliders/muzzle math + FPS gate. No tank geometry changed in `7998275..9e8ec89` — expected carried.

### Nit (P3, carried) — `@libp2p/ping ^3.1.20` caret pin
Only non-exact `@libp2p/*` pin (`package.json:27`). Pin exactly like the fleet.

### Note (not a defect) — mobile calibrate-turn under parallel GPU load
Full mobile suite run concurrently with 3 other Playwright slots on hyrulecastle: 3 specs failed at `calibrateTurnToPlusZ` 15s timeout before any direction assertion; the same titles pass solo (10/10 directional subset). Recommend serial mobile file or a load-aware calibrate budget in CI config; no game-code change indicated.

### Note (not a defect) — cross-host probe exit semantics
Sky leg FINAL `rostered=false` is expected: castle browser had already closed at hold expiry (castle leg ended +151.1s, sky read at +152.8s). Ever-rostered duration ~124s with `webrtc` upgrade — scored PASS on reciprocal ever-rostered + held-until-close evidence, consistent with prior audits.

## Prioritized Fixes for the Builder
1. **P1 BUG-QA-9E8-1:** fix spawn-near placement (atomic RTT/pose snapshot + final [5,14] clamp after wall-clearance); unit-pin the clamp; spec must pass batch and solo.
2. **P2 BUG-QA-9E8-2:** tank silhouette pass vs `arena-view.jpg` at spawn zoom (distinct taller corner wheels, legible barrel/mantlet/muzzle, chunkier hull) — screenshot-proven, FPS gate held.
3. **P3:** pin `@libp2p/ping` exactly; consider runner deps-cache empty-dir guard + serial mobile E2E under parallel slots.
