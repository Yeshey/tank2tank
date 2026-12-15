# QA Report — Tank2Tank @ `70ff76c`

- **Tested Commit:** `70ff76cb101070c3cbe3d35fb0638dbc28fd5660` (`70ff76c` TOP Safari residual — non-transport stack safe-wrapped). Branch `t3/28f86471`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-28f86471-9554301f6ae3ee1d` (protected via `/tmp/tank2tank-qa-wt.txt`, first command). Delta since prior audit `96672e0`: Lane-0 `safeLibp2pStack` (#29953739) + Lane-1 mobile pill truncation (#29953723) + Helia import-leg deadlines (#29953737) + merges. **No Lane-1 respawn code changed since `96672e0`.**
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa70-build`, `qa70-visual`, `qa70-p2p`, `qa70-xhost`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` + `npm ci`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** at audit start live `:8451/bootstrap.json` = **`70ff76c`**, CID `bafybeiekceuym5p6ximthutqkv3l3ijnatcga42elkaacr4w635ew73vgi` (200 OK, `verify-pin` OK). **Mid-audit the publisher advanced live to `6943aee` / `bafybeieotz7kstmiycqylwiixmptmroyxlcfqvc3davbcqo2e6uztq2rvm`** — cross-host legs below ran on that newer CID (superset tree); `verify-published --commit 70ff76c` then correctly refuses (published != 70ff76c). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, **`/hop` absent** (only `/stop`) — 5th consecutive audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `latest-70ff76c.png` (smoke final frame — tank visible, respawn recovered this run), `fps-70ff76c.png` + `fps-70ff76c-mobile.png` (hyrulecastle fps-probe frames).

## Verdict: **PARTIAL**

Core is strong: build/lint/unit 570/570 clean, smoke **PASS** this run (respawn recovered — BUG-QA966-1 not reproduced 1/1, single run only), mobile 31/31, combat PASS, FPS 59.9 p95 16.7ms desktop+mobile, Bitswap seeding strict PASS, Safari family (WT-less/RTC-less/real WebKit/Safari<16) all online via `:8453` WSS, cross-host PASS both ways on live CID, pin OK. Two defects keep it PARTIAL: **(1) `p2p.spec.ts` remote-hit leg FAILS deterministically 0/2 this run — turret stalls at alignErr 0.071–0.078 rad (>0.06 gate) on all 10 attempts in both runs (batch + solo), so no aimed shot ever fires; mesh/roster/generic-fire all pass, combat itself is proven by combat-loop + generic-fire. This QA run contradicts Lane-0's "p2p full PASS solo" note for 70ff76c. (2) Kubo `/hop` still absent (5th audit) — strict prod-hop direct-WebRTC leg unproven.** Published pointer advanced past 70ff76c mid-audit (publisher healthy, not a defect).

### vs prior audit (`96672e0` PARTIAL)
- Unit 566→**570**. Smoke respawn: 0/2 @96672e0 → **1/1 PASS @70ff76c** (not proof of fix — no respawn code changed; treat as intermittent, demand ×5). Mobile pill truncation nit: **fixed** (31/31 incl. new pill test).
- p2p: PASS first-run @96672e0 (shot1 alignErr 0.025) → **FAIL 0/2 @70ff76c** (alignErr stall 0.071–0.078). Regression or environment drift — needs Lane-1/Lane-0 triage; no netClient transport change in delta explains a turret stall (turret is Lane-1, unchanged), so suspect test-geometry/avenue-end position drift or a latent deadband.
- Safari residual #29953739: verified — prod-kubo Safari trio + WebKit + Safari<16 all PASS, zero UnsupportedListenAddresses.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa70-build`: build 8.3s (1760 modules, chunk-size warnings only), lint clean, unit **570/570** (11 files). **skyloft** `nix develop` OK. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-70ff76c.png`: 31° elevated iso, white fine-grid floor, upright grey slab maze walls with soft shadows, blue rounded tank with charcoal treads/dark wheels, pill HUD. Nits carried: walls still slightly cream/warm & thick vs reference slim grey slabs; tank a touch pale vs reference saturated blue. Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 570; BUG-28 agreement phase PASS in p2p (both runs, +3.3–3.7s). |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` PASS 42.7s (hit→kill→respawn vs dummy). |
| Smoke (respawn cycle) | ✅ PASS 1/1 (low confidence) | `smoke.spec.ts` PASS 42.7s incl. mouse-slew 180°/917ms, in batch. Single run; prior audit 0/2 — require ×5 before closing BUG-QA966-1. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop+mobile `{n=480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **31/31** (incl. pill-truncation fix #29953723–test). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiekceu…evgi/` (70ff76c) 200; `verify-pin` OK; live advanced to `6943aee` CID mid-audit (publisher working). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS 22.7s strict: B seeded from A alone (gateway cut, `abortedBlocks>0`), A `blocksServed>0`, zero errors. Cross-host: 50 blocks fetched each leg. |
| Same-host P2P (local relay) | ❌ FAIL (remote-hit leg) | `p2p.spec.ts` **0/2** (batch + solo): both-online +3.3s, mesh+roster+BUG-28 +3.3s, generic-fire +5.3s, avenue +30.9s — then remote-hit SKIP ×10 `alignErr=0.071` (solo) / `0.078` (batch), `shellB=0`, `aimedShellOnA.seen=false`, final `B never observed a shell from A`. Direct-webrtc/hop phase never reached. Mesh+state sync themselves PASS. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL | `prod-kubo.spec.ts` **10/10 PASS** (mesh 4.7s, HTTPS mesh, bootstrap.json zero errors, `:8453` WSS-only, WT-less, RTC-less+WT-less, HTTPS WT-less, real WebKit, Safari<16, hung-IDB fallback). `[GAP-1] host-no-hop` — strict `REQUIRE_HOP=1` leg correctly not run; `/hop` absent at every probe. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous `cross-host-probe.mjs` pair on **live CID** (`6943aee`/`bafybeieotz7…vm`): `QACastle70b` (castle slot qa70-xhost, npm ci guard) rostered sky **+16.3s**, `QASky70b` (sky, flock) rostered castle **+17.7s**; both FINAL `rostered=true`, `online:1:webtransport`, `remote=1`, 50 blocks, **errors=0 both**, held ~170s. (First castle leg died `ERR_MODULE_NOT_FOUND` on fresh slot — probe's documented npm-ci prerequisite; rerun with guard passed. Sky leg alone meanwhile stayed `online:1:webtransport` with 0 page errors.) |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host identical spawn. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`). `safeLibp2pStack` is a bounded app-side drop-leg guard around upstream factories (same pattern as transport guard), not a js-libp2p patch — acceptable, unit-tested incl. NC. |

## Defects (exact repro, prioritized)

### BUG-QA70-1 (P0 test/game) — p2p remote-hit: turret stalls at alignErr 0.071–0.078 rad, never fires (0/2)
```bash
TANK2TANK_SLOT=qa70-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/p2p.spec.ts --reporter=list'
# batch: avenue +33.9s, then SKIP unaligned attempt=1..10 alignErr=0.078
#   (desired=-1.732, turretYaw=-1.810 frozen, pa=8.7,1.4 hullYaw=0.24, pb=0,0)
#   -> ✘ "B never observed a shell from A in its own sim", p2p.spec.ts:672
TANK2TANK_SLOT=qa70-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/p2p.spec.ts --reporter=list'
# solo rerun: identical, alignErr=0.071 frozen all 10 attempts (turretYaw=-1.8456… constant)
```
Analysis: turretYaw is **bit-frozen** across attempts (e.g. −1.845631015725959) while desired is constant — the turret stopped slewing 0.07 rad short and never closes the gap. Either (a) a turret deadband/lerp-asymptote in Lane-1 code (unchanged in delta — but then why did it pass @96672e0 with alignErr 0.025? avenue-end pose differs per run → geometry-dependent), or (b) the test's mouse-aim→world projection at the avenue-end pose (pa≈9.1,1.9) lands 4° off and the in-game turret correctly tracks the mouse while the test's expected bearing is stale. Note the frozen value suggests the turret reached the aim point the *game* computed from the last mouse position; the test then re-aims to px=508,259 repeatedly with no movement. Fix: instrument which side is wrong (log game's aim yaw vs mouse-projected bearing at stall), then either fix the deadband (turret must converge <0.01 rad) or fix the test projection; add a stall detector (identical turretYaw ×3 → fail fast with diag). Acceptance: p2p solo ×3 green on hyrulecastle. Damage leg itself is proven by combat-loop + generic-fire receipt, so product combat is not indicted — but the flagship 2-browser aimed-hit proof is red.

### BUG-QA82D-2 (P1 host, GAP-1 ×5 audits) — Kubo advertises no `/hop`
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id  # Protocols: /libp2p/circuit/relay/0.2.0/stop only (all probes)
```
App-side correct (local-relay hop=yes in prior audits; prod mesh via gossipsub/WebTransport works — cross-host + bitswap legs). Restore AutoNAT public + hop durably. Until then direct browser↔browser WebRTC through prod Kubo unproven.

### Watch (P2) — smoke respawn 1/1 PASS but unproven fix
No respawn code changed since 96672e0's 0/2. One green full-smoke is encouraging, not closure. Lane 1: ×5 full-smoke stress (heading + `bodyPos.y` band) before closing BUG-QA966-1.

### Nit (P3) — stale-slot webServer timeout
Fresh slot `qa70-p2p2` without build → `Timed out waiting 60000ms from config.webServer` (preview serves stale/no dist) and a follow-up `tsc: command not found` (node_modules symlink absent). Pre-build in slot or raise timeout; document "always `npm run build` first in a fresh slot".

## Cleared / holding since `96672e0`
- ✅ Smoke respawn: PASS 1/1 this run (was 0/2) — pending ×5 confirmation.
- ✅ Mobile pill truncation: fixed, 31/31.
- ✅ Safari chain incl. new `safeLibp2pStack` (#29953739): WT-less/RTC-less/WebKit/Safari<16 all online via `:8453`, zero errors.
- ✅ Bitswap strict seeding, FPS 59.9/16.7ms, unit 570/570, pin gate.
- ❌ p2p aimed remote-hit: PASS→FAIL (alignErr stall) — new top defect.
- ❌ `/hop`: still absent (5th audit).

## Prioritized Fixes for the Builder
1. **BUG-QA70-1 (P0):** diagnose turret alignErr stall (game deadband vs test projection), stall detector in test, p2p solo ×3 green. Blocks PASS.
2. **Smoke respawn ×5 stress** (BUG-QA966-1 watch): confirm or fix before closing.
3. **BUG-QA82D-2 (P1 host):** durable Kubo AutoNAT Public + `/hop`; keep strict-hop leg in every audit.
4. **Keep (regression-guard):** Safari safe-wrap chain; fps asserts; `verify-published`==HEAD gate at publish time; mobile 31/31; bitswap strict leg. Note live pointer already advanced to `6943aee` — next audit should target that commit.

## Human Requests
- **Lane 1:** BUG-QA70-1 turret stall triage (frozen turretYaw 0.07 rad short at avenue-end pose); smoke respawn ×5 stress to close-or-reopen BUG-QA966-1.
- **Lane 0:** nothing net-side (Safari stack guard verified live; mesh/bitswap/cross-host all green). Confirm p2p failure is not netClient aim-related before closing your side.
- **Host/Kubo watcher:** AutoNAT `/hop` absent fifth consecutive audit — make AutoNAT public durable and re-probe `ipfs id` before next strict run. Publisher advanced live to `6943aee` mid-audit (healthy).
