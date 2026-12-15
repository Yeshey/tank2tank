# QA Report — Tank2Tank @ `cf72ae1`

- **Tested commit:** `cf72ae1afc26c04112191cba3027e227eaf74ad7` (merge `cf72ae1`; delta since prior audit `19ce341` = `85fccf2`/`07b05a2`/`05dc188` S2 stress attempt #11 pubdisc throttle (`scripts/stress/*` + `docs/stress/*` only) + QA merges. `git diff 19ce341..cf72ae1 -- src/ tests/ package.json` = **empty** — no product/test change in range, so carried defects below are byte-identical code).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-cf-build`, `qa-cf-build2`, `qa-cf-visual`, `qa-cf-prod`, `qa-cf-p2p`, `qa-cf-spawn`, `qa-cf-mobile`, `qa-cf-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci, chromium-1248 ARM) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeigpmzz4oq5bbkwq25ibit2p5a7jj7deuxybsu7o4cjtep3cysu7ge` — served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, live `:8451/bootstrap.json` reports `commit: cf72ae1`, `latestCid` = this CID, `kuboOnline: true`, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`. (Note: `prod-kubo-bitswap` this audit announced a *fresh-slot* build CID `bafybeigpmzz…` to the DHT from the remote slot — see Matrix.)
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-cf72ae1.png` (= runner-refreshed `latest.png` spawn frame), `fps-probe-cf72ae1.png`, plus runner-refreshed `joining-*` / `sandbox-*` / `p2p-a/b.png` / `fps-probe-*.png`.
- **Tooling notes:** Other lanes' stress/L1 processes were live on hyrulecastle during this audit (not touched). No fresh-slot `dist/` or poisoned-deps-cache failure reproduced this audit (all slots built in-slot first).

## Verdict: **PARTIAL**

Everything that passed at `19ce341` still passes: build/lint clean, prod-Kubo+Bitswap+publics 13/13, visual/smoke/combat/FPS PASS, mobile-touch **31/31** (isolated slot, quieter shape — prior parallel-load flakes did not reproduce), same-host P2P core (remote-hit over direct `webrtc`) PASS, cross-host reciprocal rostering + direct `webrtc` occurred, IPFS fetch/seed PASS.

Held at PARTIAL by three live defects — two carried (code unchanged in delta), one **new** from the attempt-#11 delta:

1. **NEW BUG-QA-CF-1 (P2): unit suite red 800/801** — `scripts/stress/profile.test.ts:39` source-pins the literal `"profile === 'spatial' ? [DISCOVERY_TOPIC]"`, but attempt #11 refactored `worker.ts:384` to `spatialPubDiscFactory`. Stale source-pin from the builder's own delta; `npm run test -- --run` fails at HEAD on a clean hyrulecastle slot (reproduced twice). Product code is fine; the pin must track the refactor (or become behavioural).

2. **Spawn-near live envelope violated again (BUG-QA-19-1, P2, carried):** `spawn-near-closest` E2E failed **2/2 live attempts** this audit (`14.59 > 11`, isolated retry `15.94 > 11`). Third consecutive audit failing live (`9638425` 2/2, `19ce341` 2/2, `cf72ae1` 2/2; passed once at `755e6ec`). `src/lib/spawnNearPeers*` byte-unchanged; assertion uses B's final pose.

3. **Cross-host roster asymmetry at hold end (BUG-QA-19-2, P2, carried):** reciprocal rostering + direct `webrtc` held ~135s, then the **sky leg lost the castle roster at +141.2s** (transports `…webrtc` → `webtransport,wss`, remote=0) and stayed unrostered to FINAL (+156.9s, `rostered=false`), while the castle leg held sky to FINAL (+151.3s, `rostered=true`, over circuit-relay). Side matches `9638425` (sky lost), flips from `19ce341` (castle lost) — one-sided prune on either leg, ~2–2.5 min in, third audit in a row.

### vs prior audit (`19ce341` PARTIAL)
- **Improved:** mobile-touch 31/31 in-slot this audit (prior 28/31 under 4-slot parallel load, 4/4 isolated) — BUG-QA-19-4 de-escalated to monitor-only; isolated shape passes.
- **Regressed:** unit suite 800/801 (was 789/789) — new stale source-pin BUG-QA-CF-1 from the attempt-#11 delta (the only `src/`-adjacent delta in range is `scripts/stress/`).
- **Unchanged defects:** spawn-near envelope (third audit, now 0/6 live across last three audits), cross-host end-of-hold roster prune (now seen on both sides across audits; sky side this run).
- **Unchanged:** S2 stress program rotates around the 120-gate (attempt #11: gate line PASS runs a/b, FAIL-by-1 run c, all INVALID generator-bound; 1000-gate UNPROVEN per `85fccf2`) — builder-tracked in `docs/stress/`, out of QA matrix scope, not re-run.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-cf-build2`: `tsc -b && vite build` OK (1773 modules, chunk-size warnings only), lint exit 0. (Remote runner uses flake-derived fast devshell; equivalent `nix develop` env.) |
| Unit tests | ❌ FAIL (800/801) | **hyrulecastle** `qa-cf-build` + `qa-cf-build2`: 19 passed, 1 failed file; 800 passed, 1 failed test — `scripts/stress/profile.test.ts:39` expects literal `"profile === 'spatial' ? [DISCOVERY_TOPIC]"` in `worker.ts`, absent since `05dc188`/`07b05a2` refactor to `spatialPubDiscFactory` (`worker.ts:384`). **BUG-QA-CF-1.** |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL (P3 residual) | `latest-cf72ae1.png` vs reference: white fine-grid floor ✓, grey slab walls ✓ (now sparse/thin post-openness directive vs reference thick tall blocks), blue rounded hull/turret ✓, barrel+mantlet+muzzle ✓, continuous charcoal track band ✓, discrete wheel discs ✓, tread marks ✓, subtle cast shadows. Radar minimap ✓, pill HUD/HP/scoreboard ✓. Residual: corner-disc taller step still subtle at 100% spawn zoom; shadows lighter than reference studio shadows — carried P3 (BUG-QA-19-3). |
| Infinite maze | ✅ PASS | Maze units in 800; BUG-28 maze-agreement phase PASS in p2p core. |
| Minimap / radar | ✅ PASS | Radar visible in spawn/mobile/sandbox screenshots; centre-dot + player blips hold. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 917ms, zero page errors), `combat-loop.spec.ts` PASS (hit→kill→respawn), `smoke-fpsdrive` PASS, p2p remote-hit PASS (`alignErr=0.006`, `Hit by Alpha!`/💥, aimed shells seen on A, direct `webrtc`, `hop=yes` exactly-once +20.5s). |
| Mobile touch | ✅ PASS (31/31) | **hyrulecastle** `qa-cf-mobile`: all 31 PASS (8.6m) — directions both orientations, floating sticks, busy-arena scoreboard cap, bug34 hint, aim-release, pill-clipping. Prior parallel-load flakes (BUG-QA-19-4) did not reproduce in this single-slot shape. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.7ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9** (n=480); drive probe 59.9, 0 frames >20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8452/ipfs/<CID>/` 200, `:8451/bootstrap.json` = `cf72ae1`/this CID / `kuboOnline:true`; both cross-host legs loaded from pinned CID on `:8452`, joined online, errors=0 (castle fetched 52 blocks by +6.2s; sky served counter rose 0→52). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut, `blocksServed>0`); cross-host sky leg served 0→52 blocks. Delegated-routing providers query PASS in `public-bootstrap.spec.ts`. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (10/11) | **hyrulecastle** `qa-cf-p2p`: joining 5/5, p2p core PASS (both-online +3.0s, remote-hit, direct `webrtc`, `hop=yes` +20.5s), join-gate ×2 PASS, join-diag ×2 PASS. **spawn-near FAIL** — BUG-QA-19-1 (failed again isolated: `15.94 > 11`). |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | **hyrulecastle** `qa-cf-prod`: Bitswap strict, two-browser + HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, Safari <16 surface, hung-IDB fallback, publics-only mesh, delegated-routing providers — all PASS (48.6s). |
| Joining gate + sandbox | ✅ PASS | In the 10/11 batch: held/happy/mobile, breakout, pen-target aimed kill pre-ready (`sandbox-breakout.png`, `sandbox-target-kill.png` refreshed). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ⚠️ PARTIAL (reciprocal, asymmetric end) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold. Sky leg (`QASkyCF`, flock): joined +3.4s, online +13.9s, rostered castle **+13.9s**, `webrtc` from +19.4s, held rostered to +135.9s, then **LOST roster at +141.2s**, FINAL +156.9s `rostered=false` (transports fell to `webtransport,wss`, remote=0), errors=0, served 0→52. Castle leg (`QACastleCF`, RTX slot): joined +0.9s, 52 blocks fetched by +6.2s, rostered sky **+26.2s**, `webrtc` +36.2s then circuit-relay, held to FINAL +151.3s `rostered=true`, errors=0. Both legs rostered each other + direct `webrtc` existed — connectivity proven; sky-side final prune is BUG-QA-19-2. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/`overrides` in `package.json`; all `@libp2p/*` + Helia pins exact. Upstream `pubsubPeerDiscovery`/gossipsub/circuit-relay used correctly; attempt-#11 wraps upstream `_broadcast` on the instance (documented, profiler-gated). One in-source prototype shim remains: `AbortController.prototype.abort` defineProperty for Safari in `src/lib/ipfsSeed.ts` (~L134–165) — app-code compat shim with explanatory comment, not a node_modules patch; acceptable but flag for upstream-tracking (carried P3). New nit: `profile.test.ts` source-pin brittleness (BUG-QA-CF-1) — prefer behavioural assertions over literal-string pins in `worker.ts`. |

## Defects (exact repro, prioritized)

### BUG-QA-CF-1 (P2, NEW) — unit suite red at HEAD: stale source-pin after attempt-#11 refactor
```bash
# hyrulecastle qa-cf-build2 (after in-slot npm ci via runner):
bash -c 'npm run build && npm run lint && npm run test -- --run'
# → Test Files 1 failed | 19 passed (20); Tests 1 failed | 800 passed (801)
#   FAIL scripts/stress/profile.test.ts > phaseCpuPercent (#29953784 profiler)
#     > spatial discovery broadcast stays OFF the game topic (#29953784 source pin)
#   AssertionError: expected '…worker.ts source…' to contain
#     "profile === 'spatial' ? [DISCOVERY_TOPIC]"   (profile.test.ts:39)

# root cause: attempt #11 (05dc188, fixed 07b05a2) replaced the inline
# `profile === 'spatial' ? [DISCOVERY_TOPIC] : pubsubPeerDiscovery(...)`
# literal with `spatialPubDiscFactory` (worker.ts:384:
#   peerDiscovery: hasPubsub ? [profile === 'spatial' ? spatialPubDiscFactory : …] : [])
# and updated discovery.test.ts but not profile.test.ts's pin.
```
Reproduced identically in slots `qa-cf-build` and `qa-cf-build2`. Fix direction: update the pin to assert the new shape (e.g. `spatialPubDiscFactory` scoped to spatial + `GAME_TOPIC !== DISCOVERY_TOPIC`), or better, replace the literal-string pin with a behavioural unit (factory topics = `[DISCOVERY_TOPIC]`). Until fixed, `npm run test` is red at HEAD and the "780+/all-green" builder gate is broken. Note: this is `scripts/stress/` harness code, not shipped product — severity P2 for gate integrity, not gameplay.

### BUG-QA-19-1 (P2, carried) — spawn-near live placement escapes the shipped ring max (2/2 live runs; also 2/2 at `19ce341` and `9638425`)
```bash
# hyrulecastle qa-cf-p2p (after in-slot build):
bash -c 'npm run build && npx playwright test tests/p2p.spec.ts tests/joining.spec.ts'
# → 10 passed, spawn-near FAILED:
#   Error: live dist inside shipped ring max 11
#   Expected: <= 11.000000001   Received: 14.589532749881466   (tests/p2p.spec.ts:875)

# isolated retry, fresh slot qa-cf-spawn:
bash -c 'npm run build && npx playwright test tests/p2p.spec.ts -g spawn-near-closest'
# → FAILED again, quiet host:
#   Error: live dist inside shipped ring max 11
#   Expected: <= 11.000000001   Received: 15.94051476336164
```
Notes: unit `spawnNearPeers` tests all pass (pure helper honours `[8,9.5,11]` radii + `SPAWN_RING_MAX_LIVE=14` clamp); the live E2E measures A-vs-B using B's **final** pose while placement anchored on an earlier snapshot — B settling/physics drift between measure→place→assert breaks the bound (three audits now fail over: `9638425` 14.00/11.74, `19ce341` (same code), `cf72ae1` 14.59/15.94; also failed under at 4.79 once). Fix direction (carried): (a) production: re-read anchor pose immediately before teleport and/or store anchor coords in the `__tank2tankSpawnNear` verdict probe; (b) test: assert live dist against the **placement-time anchor snapshot** (with a documented drift allowance), not B's final pose. Gameplay impact today is mild (spawn is still "near", 14.6–15.9u slightly beyond spec ceiling 14), but the shipped ring law is not actually guaranteed live.

### BUG-QA-19-2 (P2, carried) — cross-host: one leg prunes the roster at hold end while the other still rosters (side flips between audits)
```bash
# sky leg (skyloft, flock + nix develop npm ci):
node scripts/cross-host-probe.mjs --url https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeigpmzz4oq5bbkwq25ibit2p5a7jj7deuxybsu7o4cjtep3cysu7ge/ \
  --name QASkyCF --expect QACastleCF --hold-ms 150000
# castle leg (hyrulecastle slot qa-cf-xcast), same URL, --name QACastleCF --expect QASkyCF
# → sky:    ROSTERED +13.9s, webrtc +19.4s, served 0→52, LOST roster +141.2s, FINAL rostered=false, errors=0
# → castle: 52 fetched by +6.2s, ROSTERED +26.2s, webrtc +36.2s then circuit-relay, FINAL rostered=true, errors=0
# → @19ce341 the mirror image: castle LOST +146.5s / FINAL false, sky FINAL true.
# → @9638425: sky LOST +128.2s / FINAL false, castle FINAL true.
```
Asymmetry to investigate: the losing leg's transports collapse to `webtransport,wss` and the roster entry is pruned, while the other leg retains it (this audit sky lost over direct `webrtc`; at `19ce341` castle lost; at `9638425` sky lost over circuit-relay). Check stale-peer prune timing vs last-state-message age on the losing leg, and whether a transport close should trigger re-dial via relay/`webrtc` before prune rather than dropping the roster entry while the peer is still connected enough for the reciprocal leg to hold. Needs builder instrumentation (prune reason + last-seen age logged in the probe-visible status).

### BUG-QA-19-3 (P3 residual visual) — wheel corner step still subtle at 100% zoom; shadows still lighter than reference
```text
latest-cf72ae1.png (1280×720 spawn frame) vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, saturated blue hull,
  black continuous tread band, barrel+mantlet+muzzle, discrete wheel discs,
  tread marks, pill HUD + radar.
- STILL WEAK: at 100% the taller corner discs still only marginally step
  above the middles; directional shadows remain lighter/flatter than the
  reference studio soft shadows. (Walls now sparse thin slabs per the
  2026-12-15 openness directive — reference shows thicker/taller blocks;
  spacing/density is human-directed, noted not counted as defect.)
```
Fix direction (optional polish): slightly larger corner-disc radius step or disc spacing, marginally stronger shadow opacity. Keep colliders/muzzle math + 59.9 FPS gate.

### Nit (P3, carried) — `AbortController` prototype shim
`src/lib/ipfsSeed.ts` monkey-patches `AbortController.prototype.abort` for Safari compat (documented, gated, ~L134–165). Works (Safari<16 specs green); track removal when upstream Helia/libp2p drops the need.

### Resolved / de-escalated this audit
- **BUG-QA-19-4 (mobile parallel-load flakes):** did not reproduce — `qa-cf-mobile` single slot 31/31 PASS. Keep on monitor; re-escalate only if it recurs in the parallel shape.
- **Runner fresh-slot `dist/` + poisoned deps cache nit:** did not reproduce this audit (all slots built in-slot and deps cache warm/clean).

## Prioritized Fixes for the Builder
1. **P2 BUG-QA-CF-1:** fix the stale `profile.test.ts:39` source-pin (track `spatialPubDiscFactory` refactor or go behavioural) so `npm run test -- --run` is green at HEAD (800/801 → 801/801). Trivial, unblocks the green-gate claim.
2. **P2 BUG-QA-19-1:** make spawn-near's live envelope true — anchor pose re-read at teleport (production) + verdict probe carrying anchor coords; E2E asserts against placement-time anchor. Re-run `spawn-near-closest` green ≥3× consecutively (currently 0/6 live across the last three audits).
3. **P2 BUG-QA-19-2:** fix one-sided cross-host roster prune at ~2–2.5 min — losing leg must not drop a peer the reciprocal leg still holds; add prune-reason/last-seen-age diagnostics, re-dial before prune. Re-run the probe pair both legs FINAL `rostered=true` (now failed once on each side across audits).
4. **P3 BUG-QA-19-3:** wheel corner-step legibility at 100% + slightly stronger soft shadows (polish, screenshot-proven, FPS gate held).
5. **P3:** `AbortController` shim removal tracking; monitor BUG-QA-19-4 mobile load flakes + runner slot hygiene.
