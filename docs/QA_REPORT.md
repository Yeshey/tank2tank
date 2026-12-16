# QA Report — Tank2Tank @ `6158c14`

- **Tested commit:** `6158c14ceca1b0706aef71ff29ebddda9fcd7017` (merge `6158c14` ship-freeze relay daemon; product delta since prior audit `cf72ae1` = `6c60d83` corner-wheel 1.7x + shadow fill trim, `5b5f51a` 120s relay-limit connEvidence + cross-host >150s probe, `b249486` bootstrap ip4-WT scope fix, `3d2ef4b` spawn-near peer-id consensus mover + 19-2 connected-evidence prune deferral `REMOTE_CONNECTED_GRACE_MS` 60s + `__tank2tankRemotePrune` probe, `230060e` one-mover spawn-near + `REMOTE_TIMEOUT 6s->20s`; `870af6c..6158c14` itself = no `src/`/`tests/` diff — docs/relay-daemon/DEPLOY_TONIGHT only).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa615-build`, `qa615-visual`, `qa615-p2p`, `qa615-prod`, `qa615-mobile`, `qa615-spawn`, `qa615-xcast` (all 4 batch-1 slots ran in parallel); **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` + in-worktree `npm ci`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeib6xbqe6jztblj67ou3sblskvqq3fabojyhkkevbshpnxr4hcn65y` — served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, live `:8451/bootstrap.json` reports `commit: 870af6c`, `latestCid` = this CID, `kuboOnline: true`, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`. (Note: `prod-kubo-bitswap` this audit announced a *fresh-slot* build CID `bafybeia263fqf57u2grakzbgqmboyywpkcysrccrnoajteqwtrzumrgat4` to the DHT from the remote slot — see Matrix.)
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-6158c14.png` (= runner-refreshed `latest.png` spawn frame), `fps-probe-6158c14.png`, plus runner-refreshed `joining-*` / `sandbox-*` / `p2p-a/b.png` / `fps-probe-*.png`.

## Verdict: **PASS**

First PASS since the carried-defect streak began. Every defect that held `cf72ae1`/`19ce341`/`9638425` at PARTIAL is fixed in this delta and **live-proven** this audit:

1. **BUG-QA-CF-1 (unit red 800/801) FIXED:** suite is **817/817** green (21 files). The stale `profile.test.ts` literal pin now tracks the `spatialPubDiscFactory` refactor.
2. **BUG-QA-19-1 (spawn-near envelope) FIXED:** `spawn-near-closest` PASS in the full p2p batch **and** isolated retry (**2/2 live**, was 0/6 across the last three audits). Peer-id consensus mover (`shouldPlaceNearAnchor`) + stander terminal works live.
3. **BUG-QA-19-2 (cross-host roster prune) FIXED:** reciprocal rostering + direct `webrtc` held the full **180s** hold on **both legs** — `HOLD>150s ROSTERED`, `lastLost=never`, exit 0/0, errors=0. The connected-evidence prune deferral fired (`reason=connected-deferred`) instead of pruning, and the leg survived the 120s relay cutoff on direct `webrtc` (sky) / relay+webrtc (castle).

Everything else stayed green: build/lint clean, prod-Kubo+Bitswap+publics 13/13, visual/smoke/combat/FPS PASS at 59.9 FPS, mobile-touch **31/31**, same-host P2P core (remote-hit over direct `webrtc`) PASS, IPFS fetch/seed PASS.

### vs prior audit (`cf72ae1` PARTIAL)
- **Fixed:** all three P2s above (unit pin, spawn-near, cross-host prune) — each was the explicit claim of commits `b249486`/`3d2ef4b`/`5b5f51a`; all three verified live, not just unit-green.
- **Improved (visual):** corner-disc step now 1.7x (Δr 0.147u ≥ 0.14 pin) + fill trim (hemisphere 0.20→0.18, ambient 0.12→0.10); spawn screenshot reads closer to reference (continuous charcoal track band, visibly taller corner discs, deeper shadows). Remaining delta is P3 polish only (see BUG-QA-615-1).
- **Unchanged:** S2 stress program (120-gate rotates INVALID generator-bound; 1000-gate UNPROVEN per `95bf3fb`) — builder-tracked in `docs/stress/`, out of QA matrix scope, not re-run. Relay-daemon prod prep (`870af6c`/`8886ce1`) is staged-unapplied by design (`docs/DEPLOY_TONIGHT.md` runbook) — not counted against this verdict.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa615-build`: `tsc -b && vite build` OK (chunk-size warnings only), lint exit 0. (Remote runner uses flake-derived fast devshell; equivalent `nix develop` env — sky leg of cross-host ran under real `nix develop`.) |
| Unit tests | ✅ PASS (817/817) | **hyrulecastle** `qa615-build`: 21 passed files, **817 passed, 0 failed** — BUG-QA-CF-1 cleared. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ P3 residual | `latest-6158c14.png` vs reference: white fine-grid floor ✓, grey slab walls ✓ (sparse/thin post-openness directive vs reference thick tall blocks), blue rounded hull/turret ✓, barrel+mantlet+muzzle ✓, continuous charcoal track band ✓, taller corner discs now read at spawn zoom ✓, tread marks ✓, shadows deeper (fill trim landed). Residual P3: shadow softness/strength still slightly lighter than reference studio shadows; corner step readable but modest at 100% — BUG-QA-615-1. |
| Infinite maze | ✅ PASS | Maze units in 817; BUG-28 maze-agreement phase PASS in p2p core. |
| Minimap / radar | ✅ PASS | Radar visible in spawn/mobile/sandbox screenshots; centre-dot + player blips hold. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 918ms, zero page errors), `combat-loop.spec.ts` PASS (hit→kill→respawn), `smoke-fpsdrive` PASS, p2p remote-hit PASS (`alignErr=0.016`, `Hit by Alpha!`/💥, aimed shells seen on A, direct `webrtc`, `hop=yes` exactly-once +76.4s). |
| Mobile touch | ✅ PASS (31/31) | **hyrulecastle** `qa615-mobile`: all 31 PASS (10.1m) — directions both orientations, floating sticks, busy-arena scoreboard cap, bug34 hint, aim-release, pill-clipping. Second consecutive clean single-slot run. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.8ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9** (n=480); drive probe 59.9, 0 frames >20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8452/ipfs/<CID>/` 200, `:8451/bootstrap.json` = `870af6c`/this CID / `kuboOnline:true`; both cross-host legs loaded from pinned CID on `:8452`, joined online, errors=0 (castle fetched 52 blocks by +6.3s; sky served counter rose 0→53). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut, `blocksServed>0`); cross-host sky leg served 0→53 blocks. Delegated-routing providers query PASS in `public-bootstrap.spec.ts`. |
| Same-host P2P (local relay) | ✅ PASS (11/11) | **hyrulecastle** `qa615-p2p`: joining 5/5, p2p core PASS (both-online +3.1s, remote-hit, direct `webrtc`, `hop=yes` +76.4s), **spawn-near PASS** (BUG-QA-19-1 cleared; isolated `qa615-spawn` re-run also PASS 1/1), join-gate ×2 PASS, join-diag ×2 PASS. |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | **hyrulecastle** `qa615-prod`: Bitswap strict, two-browser + HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, Safari <16 surface, hung-IDB fallback, publics-only mesh, delegated-routing providers — all PASS (54.8s). |
| Joining gate + sandbox | ✅ PASS | In the 11/11 batch: held/happy/mobile, breakout, pen-target aimed kill pre-ready (`sandbox-breakout.png`, `sandbox-target-kill.png` refreshed). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, full 180s hold) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 180s hold, both legs exit 0. Sky leg (`QASky615`, flock+`nix develop`): joined +1.6s, rostered castle **+12.6s**, `webrtc` from +56.4s, held to FINAL +186.8s `rostered=true lastLost=never`, FINAL prune verdict `removed=false reason=connected-deferred silentMs=13397`, served 0→53, errors=0. Castle leg (`QACastle615`, RTX slot): 52 blocks fetched by +6.3s, rostered sky **+11.3s**, `webrtc` +26.4s (relay-backed after), held to FINAL +181.6s `rostered=true lastLost=never`, prune `removed=false reason=connected-deferred silentMs=178`, errors=0. BUG-QA-19-2 cleared — 120s cutoff survived on both legs. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 carried nit) | No `patch-package`/`patches/`/`overrides` in `package.json`; all `@libp2p/*` + Helia pins exact. Upstream `pubsubPeerDiscovery`/gossipsub/circuit-relay used correctly; `spatialPubDiscFactory` wraps upstream factory on the instance (documented, profiler-gated). One in-source prototype shim remains: `AbortController.prototype.abort` defineProperty for Safari in `src/lib/ipfsSeed.ts` (~L134–165) — app-code compat shim with explanatory comment, not a node_modules patch; acceptable, track for removal when upstream Helia/libp2p drops the need (carried P3). |

## Defects (exact repro, prioritized)

### BUG-QA-615-1 (P3, new residual — polish only, does not block PASS)
```text
latest-6158c14.png (1280×720 spawn frame) vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, saturated blue hull,
  black continuous tread band, barrel+mantlet+muzzle, discrete wheel
  discs with visibly taller corners, tread marks, pill HUD + radar,
  deeper shadows than cf72ae1 frame.
- STILL WEAK: directional shadows remain a touch lighter/softer than
  the reference studio shadows; corner-disc step, while now pinned
  Δr≥0.14u and readable, is still modest at 100% spawn zoom.
  (Walls are sparse thin slabs per the 2026-12-15 openness directive —
  reference shows thicker/taller blocks; spacing/density is
  human-directed, noted not counted as defect.)
```
Fix direction (optional polish): marginally stronger shadow opacity or slightly larger corner step within the human 1.4–1.7x band is already maxed — prefer lighting tweak over geometry. Keep colliders/muzzle math + 59.9 FPS gate.

### Nit (P3, carried) — `AbortController` prototype shim
`src/lib/ipfsSeed.ts` monkey-patches `AbortController.prototype.abort` for Safari compat (documented, gated, ~L134–165). Works (Safari<16 specs green); track removal when upstream Helia/libp2p drops the need.

### Resolved this audit (do not re-open without new evidence)
- **BUG-QA-CF-1 (unit 800/801):** CLOSED — 817/817 at `6158c14`.
- **BUG-QA-19-1 (spawn-near envelope, 0/6 over three audits):** CLOSED — 2/2 live PASS this audit (batch + isolated). Peer-id consensus mover is the right fix shape; keep the `__tank2tankSpawnNear` verdict probe.
- **BUG-QA-19-2 (cross-host asymmetric prune ~120–150s):** CLOSED — both legs `HOLD>150s ROSTERED lastLost=never` over a 180s hold; prune deferral verdicts captured (`connected-deferred`). The 120s-relay-limit hypothesis is now instrumented (`connEvidence`/`__tank2tankRemotePrune`); `evidence=none` in this run because both legs upgraded to direct `webrtc` before the cutoff mattered — monitor, don't chase.
- **BUG-QA-19-3 (visual corner step/shadows):** downgraded to BUG-QA-615-1 P3 polish residual.
- **BUG-QA-19-4 (mobile parallel-load flakes):** stays de-escalated — 31/31 single-slot again (two consecutive clean runs).

## Prioritized Fixes for the Builder
1. **No P0/P1/P2 blockers.** Ship-ready on this SHA from QA's matrix (build, unit, visual, maze, minimap, combat, IPFS fetch/seed, same-host P2P, cross-host P2P all PASS).
2. **P3 BUG-QA-615-1 (optional):** deepen studio shadows slightly (lighting, not geometry — corner factor already at human-band max 1.7x); re-verify FPS gate after.
3. **P3 nit:** track upstream removal of the `AbortController.prototype.abort` Safari shim in `src/lib/ipfsSeed.ts`.
4. **Monitor (not defects):** (a) spawn-near — keep an eye on the next audit; the consensus mover fixed 0/6 → 2/2, but one more clean audit closes the watch. (b) Cross-host — if a future hold shows `evidence` with a live `limitSecondsLeft` countdown on a relay-only leg, that revives the 120s-cutoff investigation with data already wired. (c) S2 stress 120/1000 gates remain builder-tracked (`docs/stress/`), UNPROVEN — outside this PASS.
