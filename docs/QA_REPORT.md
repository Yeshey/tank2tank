# QA Report — Tank2Tank @ `19ce341`

- **Tested commit:** `19ce3415a7b913c3e3075fab47e78065f51c2307` (merge `19ce341`; delta since prior audit `9638425` = `d15b423` wheel-pitch 0.60→0.68 + hemisphere 0.30→0.24 shadow deepen, `debad4b` calibrate-turn test finisher, `ed28075`/`9db8fa4`/`b370576` S2 stress attempts #6–#8 (scripts/stress only), QA merges; no `src/lib/spawnNearPeers*` / roster-prune change in range — `git diff 9638425..HEAD -- src/` = `src/constants.ts` + `src/constants.test.ts` only).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa19-build`, `qa19-visual`, `qa19-p2p`, `qa19-prod`, `qa19-mobile`, `qa19-retry`, `qa19-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci, chromium-1248) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeib2abwxxb5ckjq7e2ggalmebwqmqsvfn6bz4o7e2eo3e37ltipb3y` — served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, live `:8451/bootstrap.json` reports `commit: 19ce341`, `latestCid` = this CID, `kuboOnline: true`, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`. (Note: this CID was already pinned/announced in the `qa963-prod`-era `pin.sh` run; `prod-kubo-bitswap` this audit announced a *fresh-slot* build CID `bafybeigpmzz…` to the DHT from the remote slot — see Matrix.)
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-19ce341.png` (= runner-refreshed `latest.png` spawn frame), `fps-probe-19ce341.png`, plus runner-refreshed `joining-*` / `sandbox-*` / `p2p-a/b.png`.
- **Tooling notes (not game defects):** (a) fresh remote slots without `dist/` fail first Playwright run with `Timed out waiting 60000ms from config.webServer` — reproduced again this audit in slot `qa19-retry`; building in-slot first fixes it. (b) First parallel batch initially failed `tsc: command not found`: the lockfile-keyed deps cache dir `9dbd4b1b…` on hyrulecastle was poisoned (empty `node_modules`, 372K) making the runner skip `npm ci`; deleting that cache dir + lockfile and re-running restored a clean build (see P3 tooling nit — runner should validate `.bin/tsc` existence, not just dir presence).

## Verdict: **PARTIAL**

Everything that passed at `9638425` still passes: build/lint clean, **unit 789/789** (was 784; +5 from S2 attempt #8 / constants pins), **prod-Kubo+Bitswap+publics 13/13**, visual/smoke/combat/FPS PASS, same-host P2P core (remote-hit over direct `webrtc`) PASS, cross-host reciprocal rostering + direct `webrtc` occurred. The carried P3 wheel defect is **further improved** by `d15b423` (pitch 0.68, deeper shadows).

Held at PARTIAL by two live-connectivity defects, both carried (code unchanged in delta):

1. **Spawn-near live envelope violated again (BUG-QA-19-1, P2):** `spawn-near-closest` E2E failed **2/2 live attempts** this audit, both on the max bound: run 1 (parallel batch) `dist(A,B)=14.00 > 11`, run 2 (isolated retry, quiet host) `dist=11.74 > 11`. At `9638425` it failed 4.79 (<5) and 15.83 (>11); at `755e6ec` it passed. `src/lib/spawnNearPeers*` is byte-unchanged since `755e6ec`; the assertion compares placement against B's **final** pose, and B settles/moves between placement snapshot and assert — live exposure of the same timing/drift sensitivity, now consistently over, not under.

2. **Cross-host roster asymmetry at hold end — side flipped (BUG-QA-19-2, P2):** reciprocal rostering + direct `webrtc` held ~140s, but this time the **castle leg lost the sky roster entry at +146.5s** (transports `webtransport,wss,circuit-relay` → `webtransport,wss`, remote=0) and stayed unrostered to FINAL (+151.5s, `rostered=false`), while the sky leg held castle to its FINAL (+153.9s, `rostered=true`, direct `webrtc` present). At `9638425` the sky leg was the one that pruned (+128.2s). One-sided prune on *either* leg, ~2–2.5 min in — consistent with a stale-state/roster-prune race rather than host-specific slowness (both legs were idle-static tanks here).

### vs prior audit (`9638425` PARTIAL)
- **Improved:** BUG-QA-963-3 — wheel pitch 0.68 (`d15b423`) separates corner discs from middles (charcoal gap 0.064u→0.145u); hemisphere 0.24 deepens cast shadows vs the flat `9638425` frame. At spawn-frame zoom the strength read is better (see Visuals) — residual P3 only.
- **Unchanged defects:** spawn-near envelope (now 3 audits failing live: `9638425` 2/2, `19ce341` 2/2; passed once at `755e6ec`), cross-host end-of-hold roster prune (now seen on both sides across audits).
- **New in-run:** mobile batch 28/31 under parallel load — all 3 failures re-passed isolated quiet (see Matrix), so classified as load flakes, not defects, but the parallel-load sensitivity is worth a P3 (calibrate-turn overshoot was the known mechanism; `debad4b` finisher helped but the busy-arena + aim-release cases still flaked under 4-slot parallel load).
- **Unchanged:** S2 stress program (120-join INVALID generator-bound, 1000-gate UNPROVEN per `ed28075`) remains builder-tracked in `docs/stress/`; out of QA matrix scope, not re-run.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa19-build`: `tsc -b && vite build` OK (1773 modules, chunk-size warnings only), lint clean. (Remote runner uses flake-derived fast devshell; equivalent `nix develop` env. Initial `tsc: not found` was a poisoned remote deps cache — see tooling nit.) |
| Unit tests | ✅ PASS (789/789) | **hyrulecastle** `qa19-build`: 19 files, 789 passed (`constants`, `netClient` 187, `ipfsSeed` 99, stress suites). |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL (improved, P3 residual) | `latest-19ce341.png` vs reference: white fine-grid floor ✓, grey slab walls ✓, blue rounded hull/turret ✓, barrel+mantlet+muzzle ✓, discrete mid-grey wheel discs (#9aa3ab) with now-visible corner separation ✓, cast shadows visibly deeper than `9638425` frame ✓ (still slightly lighter than reference studio shadows). HUD pills/radar/HP + scoreboard ✓. Residual: corner-disc taller step still subtle at 100% spawn zoom — P3 polish (BUG-QA-19-3). |
| Infinite maze | ✅ PASS | Maze units in 789; BUG-28 maze-agreement phase PASS in p2p core (`mesh+roster+BUG-28 agreement +4.1s`). |
| Minimap / radar | ✅ PASS | Radar visible in spawn/mobile/sandbox screenshots; centre-dot holds. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 917ms, zero page errors), `combat-loop.spec.ts` PASS (hit→kill→respawn), p2p remote-hit PASS (`alignErr=0.004`, `Hit by Alpha!`/💥, direct `webrtc`, `hop=yes` exactly-once +21.6s). |
| Mobile touch | ✅ PASS with load flakes (28/31 batch → 4/4 isolated retry) | **hyrulecastle** `qa19-mobile`: 28 passed, 3 failed under 4-way parallel-slot load (11.2m): stick-down-left calibrate-turn overshoot (`0.331 > 0.25`), busy-arena 390×844 scoreboard-more baseline (`count()=1` expected 0), aim-release CDP `Target page closed` timeout. **Isolated retry `qa19-retry` (quiet): all 4 variants PASS (40.7s)** — classified as parallel-load flakes, P3 tracking (BUG-QA-19-4). |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.7ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9 FPS median 16.7ms p95 16.7ms** (n=480). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8452/ipfs/<CID>/` 200, `:8451/bootstrap.json` = `19ce341`/this CID / `kuboOnline:true`; both cross-host legs loaded from pinned CID on `:8452`, joined online, errors=0 (castle fetched 52 blocks by +6.3s; sky served counter rose 0→52). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut, `blocksServed>0`); cross-host sky leg served 0→52 blocks. Delegated-routing providers query PASS in `public-bootstrap.spec.ts`. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (10/11) | **hyrulecastle** `qa19-p2p`: joining 5/5, p2p core PASS (both-online +4.1s, remote-hit, direct `webrtc`, `hop=yes` +21.6s), join-gate ×2 PASS, join-diag ×2 PASS. **spawn-near FAIL** — BUG-QA-19-1 (failed again isolated: `11.74 > 11`). |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | **hyrulecastle** `qa19-prod`: Bitswap strict, two-browser + HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, Safari <16 surface, hung-IDB fallback, publics-only mesh, delegated-routing providers — all PASS (54.7s). |
| Joining gate + sandbox | ✅ PASS | In the 10/11 batch: held/happy/mobile, breakout, pen-target aimed kill pre-ready (`sandbox-breakout.png`, `sandbox-target-kill.png` refreshed). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ⚠️ PARTIAL (reciprocal, asymmetric end — side flipped vs `9638425`) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold. Sky leg (`QASky19`, flock): joined +2.8s, online +11.7s, rostered castle **+24.4s**, `webrtc` from +36.1s, held rostered to FINAL +153.9s `rostered=true` (transports `webtransport,wss,webrtc`), errors=0. Castle leg (`QACastle19`, RTX slot): joined +1.1s, rostered sky **+6.3s** (52 blocks fetched), `webrtc` +16–21s then circuit-relay, held to ~+141s, then **LOST roster at +146.5s**, FINAL +151.5s `rostered=false` (transports fell to `webtransport,wss`, remote=0), errors=0. Both legs rostered each other + direct `webrtc` existed — connectivity proven; castle-side final prune is BUG-QA-19-2. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/`overrides` in `package.json`; all `@libp2p/*` + Helia pins exact. Upstream `pubsubPeerDiscovery`/gossipsub/circuit-relay used correctly. One in-source prototype shim remains: `AbortController.prototype.abort` defineProperty for Safari in `src/lib/ipfsSeed.ts` (~L134–165) — app-code compat shim with explanatory comment, not a node_modules patch; acceptable but flag for upstream-tracking (carried P3). |

## Defects (exact repro, prioritized)

### BUG-QA-19-1 (P2) — spawn-near live placement escapes the shipped ring max (2/2 live runs; also 2/2 at `9638425`)
```bash
# hyrulecastle qa19-p2p (after in-slot build):
bash -c 'npm run build && npx playwright test tests/p2p.spec.ts tests/joining.spec.ts'
# → 10 passed, spawn-near FAILED:
#   Error: live dist inside shipped ring max 11
#   Expected: <= 11.000000001   Received: 14.002425226710931   (tests/p2p.spec.ts:875)

# isolated retry, fresh slot qa19-retry:
bash -c 'npm run build && npx playwright test tests/p2p.spec.ts -g "spawn-near-closest"'
# → FAILED again, quiet host:
#   Error: live dist inside shipped ring max 11
#   Expected: <= 11.000000001   Received: 11.742246562268232
```
Notes: unit `spawnNearPeers` tests all pass (pure helper honours `[8,9.5,11]` radii + `SPAWN_RING_MAX_LIVE=14` clamp); the live E2E measures A-vs-B using B's **final** pose while placement anchored on an earlier snapshot — B settling/physics drift between measure→place→assert breaks the bound (both audits now fail over; `9638425` also failed under at 4.79). Fix direction (carried): (a) production: re-read anchor pose immediately before teleport and/or store anchor coords in the `__tank2tankSpawnNear` verdict probe; (b) test: assert live dist against the **placement-time anchor snapshot** (with a documented drift allowance), not B's final pose. Gameplay impact today is mild (spawn is still "near", 11.7–14.0u), but the shipped ring law is not actually guaranteed live.

### BUG-QA-19-2 (P2) — cross-host: one leg prunes the roster at hold end while the other still rosters (side flips between audits)
```bash
# sky leg (skyloft, flock + nix develop npm ci):
node scripts/cross-host-probe.mjs --url https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeib2abwxxb5ckjq7e2ggalmebwqmqsvfn6bz4o7e2eo3e37ltipb3y/ \
  --name QASky19 --expect QACastle19 --hold-ms 150000
# castle leg (hyrulecastle slot qa19-xcast), same URL, --name QACastle19 --expect QASky19
# → sky:    ROSTERED +24.4s, webrtc +36.1s, served 0→52, FINAL +153.9s rostered=true, errors=0
# → castle: ROSTERED +6.3s (52 fetched), webrtc +16s then circuit-relay, LOST roster +146.5s, FINAL rostered=false, errors=0
# → @9638425 the mirror image: sky LOST +128.2s / FINAL false, castle FINAL true.
```
Asymmetry to investigate: the losing leg's transports collapse to `webtransport,wss` and the roster entry is pruned, while the other leg retains it (this audit over direct `webrtc`; at `9638425` over circuit-relay). Check stale-peer prune timing vs last-state-message age on the losing leg, and whether a transport close should trigger re-dial via relay/`webrtc` before prune rather than dropping the roster entry while the peer is still connected enough for the reciprocal leg to hold. Needs builder instrumentation (prune reason + last-seen age logged in the probe-visible status).

### BUG-QA-19-3 (P3 residual visual) — wheel corner step still subtle at 100% zoom; shadows still lighter than reference
```text
latest-19ce341.png (1280×720 spawn frame) vs docs/reference/arena-view.jpg:
- HOLDING/IMPROVED: fine white grid, flat-top grey slabs, saturated blue hull,
  black tread band, barrel+mantlet+muzzle, discrete mid-grey discs (#9aa3ab),
  corner-disc charcoal separation now reads (pitch 0.68), cast shadows
  visibly deeper than latest-9638425.png (hemisphere 0.24).
- STILL WEAK: at 100% the taller corner discs still only marginally step
  above the middles; directional shadows remain lighter/flatter than the
  reference studio soft shadows.
```
Fix direction (optional polish): slightly larger corner-disc radius step or disc spacing, marginally stronger shadow opacity. Keep colliders/muzzle math + 59.9 FPS gate.

### BUG-QA-19-4 (P3, test-load robustness) — mobile batch flakes under parallel-slot load (isolated PASS)
```bash
# 4 parallel hyrulecastle slots (qa19-build/visual/p2p/mobile):
TANK2TANK_SLOT=qa19-mobile tank2tank-run-remote.sh bash -c 'npm run build && npx playwright test tests/mobile-touch.spec.ts'
# → 28 passed, 3 failed (11.2m):
#   stick-down-left: calibrateTurnToPlusZ Received 0.3307 (expect <0.25)   (mobile-touch.spec.ts:209)
#   busy-arena 390x844: scoreboard-more baseline count()=1 expected 0     (mobile-touch.spec.ts:1652)
#   aim-release: Test timeout 120000ms, cdpSession.send: Target page…closed (mobile-touch.spec.ts:2234)

# isolated retry, fresh slot qa19-retry, quiet host:
bash -c 'npx playwright test tests/mobile-touch.spec.ts -g "stick-down-left|11-player scoreboard stays capped|aim-release holds"'
# → 4 passed (40.7s)
```
The `debad4b` calibrate-turn tap-creep finisher reduced but did not eliminate parallel-load overshoot; the busy-arena baseline `scoreboard-more` poll (5s) and the CDP aim-release test are also load-sensitive. Fix direction: widen the calibrate poll window / lower tap speed under load, raise the busy-arena baseline poll deadline, and guard the CDP session against page-close races. Not a gameplay defect — all 4 pass isolated.

### Nit (P3, tooling) — fresh remote slot Playwright webServer timeout + poisoned deps cache
```bash
TANK2TANK_SLOT=qa19-retry tank2tank-run-remote.sh bash -c 'npx playwright test -g spawn-near'
# → Error: Timed out waiting 60000ms from config.webServer. (after in-slot build → works)

# first parallel batch this audit:
# → sh: line 1: tsc: command not found   (all 4 slots)
# root cause: hyrulecastle deps cache 9dbd4b1b…/node_modules was an empty dir (372K)
# created by a raced npm ci; runner treats dir-existence as cache-hit and symlinks the stub.
```
Runner should (a) detect missing `dist/` and build-first or fail fast naming it, and (b) validate the deps cache (`node_modules/.bin/tsc` exists) before treating it as warm, rebuilding on a stub. Not a game defect.

### Nit (P3, carried) — `AbortController` prototype shim
`src/lib/ipfsSeed.ts` monkey-patches `AbortController.prototype.abort` for Safari compat (documented, gated, ~L134–165). Works (Safari<16 specs green); track removal when upstream Helia/libp2p drops the need.

## Prioritized Fixes for the Builder
1. **P2 BUG-QA-19-1:** make spawn-near's live envelope true — anchor pose re-read at teleport (production) + verdict probe carrying anchor coords; E2E asserts against placement-time anchor. Re-run `spawn-near-closest` green ≥3× consecutively (currently 0/4 live across the last two audits).
2. **P2 BUG-QA-19-2:** fix one-sided cross-host roster prune at ~2–2.5 min — losing leg must not drop a peer the reciprocal leg still holds; add prune-reason/last-seen-age diagnostics, re-dial before prune. Re-run the probe pair both legs FINAL `rostered=true` (now failed once on each side).
3. **P3 BUG-QA-19-4:** de-flake mobile batch under parallel load (calibrate-turn window, busy-arena baseline deadline, CDP close guard) so the full suite is green in the parallel QA shape, not just isolated.
4. **P3 BUG-QA-19-3:** wheel corner-step legibility at 100% + slightly stronger soft shadows (polish, screenshot-proven, FPS gate held).
5. **P3:** runner fresh-slot `dist/` guard + deps-cache `.bin/tsc` validation; `AbortController` shim removal tracking.
