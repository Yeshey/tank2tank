# QA Report — Tank2Tank @ `ab09ca1`

- **Tested Commit:** `ab09ca1b3b6ace26e10ed50d55745554f79e0ea6` (merge of Sprint build `d7283d9…` on top of prior PARTIAL `243d33e`; delta vs `243d33e` = GAP-1 flap-proof per-peer-latest hop verdict (`latestHopEvidence`/`gap1VerdictPaired` in `bitswapProbe.ts`, prod-kubo consumes paired traces) + roster-isolation namespaced-callsign membership + tank blue census green-step `#084186→#0a4f96` + unit pins 497→507). Branch `t3/d5629335`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-d5629335-2a8287cba251ab37`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-ab-main`/`qa-ab-p2p`/`qa-ab-smoke2`/`qa-ab-strict`/`qa-ab-cross`/`qa-ab-mobile`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeidrzfx5bw4fbivcpj7lcya5ikfjm2txvvg3zsfctiruqp7z7o5hg4` (brief CID). Live `:8451/bootstrap.json` at audit = `commit: ab09ca1`, `latestCid: bafybeidrz…5hg4` (matches tested commit). Gateway `:8452/ipfs/<CID>/` HTTP 200 with relative `./assets/` refs; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeidrz…5hg4` → **OK** ("chunk carries BUG-37 fix markers, no banned pre-fix patterns"). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, kubo/0.43.2.
- **Kubo relay state:** `/libp2p/circuit/relay/0.2.0/hop` + `/stop` present in `ipfs id` probe at audit start (and strict leg below passed, which requires it) — no flap observed this audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up was never referenced).
- **Screenshots (committed):** `latest-ab09ca1.png` (smoke respawn frame, hyrulecastle: blue tank, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`, HP 100/100), `xhost-castle-ab09ca1.png` (castle leg on pinned CID: `P2P ONLINE … webtransport + circuit-relay + webrtc`, `IPFS seeding · served 18 · fetched 50 · bafybeidrz…5hg4`, scoreboard lists `QASkyAB`, green remote tank visible) + `xhost-sky-ab09ca1.png` (sky leg: `IPFS partial seed (28 blocks) · served 0 · fetched 30`, scoreboard lists only self at capture instant — see cross-host note).

## Verdict: **PARTIAL**

`ab09ca1` is green on build/lint/unit (507/507)/prod-Kubo incl. strict hop/Bitswap/IPFS/cross-host-mechanism/visuals/FPS/combat, but two heading-control legs still fail under batch load and pass solo — the same defect class that blocked PASS at `243d33e`, unchanged in signature:

1. **`tests/smoke.spec.ts` respawn-heading poll fails in the batch** (BUG-QAAB-1, = BUG-QA243-1 carried): `Received: 1.570804944526406` vs `< 0.6` at `smoke.spec.ts:735` (10s poll). Solo re-run on a fresh slot **PASS** (48.9s, mouse-slew 916ms). The batch frame shows the tank respawned (HP 100/100, kill-feed `E2E destroyed QA Tank`) — death→respawn works; `__tank2tankPlayerPose().hullYaw` reads ≈0/π instead of ≈π/2 under load.
2. **`tests/mobile-touch.spec.ts` arbitrary-heading leg times out in the batch** (BUG-QAAB-2, sibling): 120s test timeout inside `steerToTarget` (`page.waitForTimeout` at `mobile-touch.spec.ts:1711`). Solo re-run **PASS** (1.5m).

Everything else verified PASS: build+lint, unit **507/507**, strict GAP-1 hop leg **PASS** (2/2 mesh legs, 16.4s, `TANK2TANK_REQUIRE_HOP=1`), prod-Kubo+Bitswap batch **11/11**, same-host p2p **PASS** (remote-hit + direct `webrtc`, `hop=yes` late-start exactly-once +63.2s), FPS 59.9 median at both viewports on RTX 2060, combat-loop PASS, mobile-touch 32/34 batch (only BUG-QAAB-2 failed), IPFS fetch from pinned CID with `verify-pin` OK, cross-host smoke (see note), zero page/console errors in every leg this audit.

### vs prior audit (`243d33e` PARTIAL)
- Unit 497→**507** (+10: `latestHopEvidence`/`gap1VerdictPaired` pins + roster-isolation pins). Delta is hop-verdict classification + constants + test legs — no networking-topology change, no js-libp2p patch.
- BUG-QA243-2 (p2p remote-hit flake 1/2) did **not** recur: p2p passed first-try in the batch this audit. BUG-QA243-3 (roster pollution) is **mitigated in-test** (membership asserts landed `b27db12`); cross-host below still shows roster asymmetry worth noting.
- Smoke respawn-heading failure persists unchanged in batch context (BUG-QAAB-1 = BUG-QA243-1 = BUG-QA686-1), now with a second batch victim (mobile arbitrary-heading, BUG-QAAB-2) — both point at the same heading-write/commit-order race under load rather than two independent bugs.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa-ab-main`/`qa-ab-p2p`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warnings only: index 506kB, vendor-three 699kB, vendor-libp2p 925kB, vendor-rapier 2.1MB), `eslint .` clean. |
| Unit tests | ✅ PASS | **507/507** (10 files, 2.31s) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-ab09ca1.png` + `xhost-*-ab09ca1.png` vs ref: elevated-iso white grid floor, rounded cream/light-grey maze walls, soft studio shadows, sky-blue rounded tank with charcoal treads, circular radar, pill HUD. Nit (P3, carried): walls still cream/chunkier than ref's slim grey slabs; HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 507; identical spawn geometry across cross-host legs (both frames show same maze layout). |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS in batch (hit→kill→respawn vs dummy, zero page errors). |
| Smoke | ⚠️ BATCH FAIL / SOLO PASS (BUG-QAAB-1) | `smoke.spec.ts`: batch FAIL at respawn-heading poll (`Received: 1.5708`, `smoke.spec.ts:735`); solo fresh-slot PASS (48.9s, mouse-slew `180deg in 916ms`, zero page errors). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.7}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ⚠️ 32/34 batch, solo PASS (BUG-QAAB-2) | `mobile-touch.spec.ts` batch: only `stick-up … arbitrary heading (yaw~pi/2)` failed (120s timeout in `steerToTarget`); all other 29 mobile legs + fps + combat passed in the same run. Solo re-run of that leg: **PASS (1.5m)**. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeidrz…5hg4/` HTTP 200 (relative `./assets/`); `verify-pin` **OK**; `bootstrap.json commit == ab09ca1 == tested commit`. Cross-host castle pill: `IPFS seeding · served 18 · fetched 50 · bafybeidrz…5hg4`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in hyrulecastle slot `qa-ab-p2p` (11/11 batch): peer B adopts game blocks from peer A over Bitswap. Cross-host: castle `served 18 · fetched 50`; sky `partial seed (28 blocks) · served 0 · fetched 30` (gateway origin — honest partial, not full-seed; same shape as prior audits). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS first-try in batch: both-peers-online +3.8s, mesh+roster+BUG-28 agreement, generic-fire +5.9s, remote-hit asserts passed, direct `webrtc`, `hop=yes` late-start exactly-once +63.2s. BUG-QA243-2 did not recur. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (strict + non-strict) | `prod-kubo.spec.ts` in 11/11 batch + strict solo `TANK2TANK_REQUIRE_HOP=1` **PASS 16.4s** (2/2 mesh legs incl. HTTPS-origin leg). `/hop` live at audit start. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ⚠️ MECHANISM PASS, roster asymmetric at capture (BUG-QAAB-3) | Simultaneous pair on pinned CID, argv-named `QACastleAB`/`QASkyAB`, 110s hold: castle leg (RTX 2060) final DOM `p2p: online:2:webtransport,circuit-relay,webrtc:…:1:1:2:1:18:50`, scoreboard lists `QASkyAB`, `errors: []`, HP 66/100 (took a hit) — **fully verified one direction**. Sky leg (flock, ARM Chromium) `p2p: online:2:webtransport,circuit-relay:…:1:1:1:1:0:30`, `IPFS partial seed (28 blocks) · served 0 · fetched 30`, `errors: []`, but scoreboard at capture lists **only self + dummies** (no `QACastleAB`) and frame shows no green remote tank in view. Both legs dialled the same Kubo relay with `total=2, relay=1`; castle upgraded to direct `webrtc`, sky stayed relay — consistent with dialer/listener label asymmetry, but the sky roster missing the castle name at +110s is not explained by labelling alone (see BUG-QAAB-3). |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry in both cross-host frames. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`, `@helia/libp2p 2.2.0`); zero TODO/FIXME/@ts-ignore greps in non-test `src/`. Delta `243d33e..ab09ca1` is hop-verdict classification + constants + tests only — correct pattern, not a js-libp2p patch. Standing nits: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned); duplicated `AggregateError`/`Symbol.dispose` shims (classic twin + choke-point belt, unit-pinned against drift — acceptable while pinned). |

## Defects (exact repro, prioritized)

### BUG-QAAB-1 (P1) — `tests/smoke.spec.ts` respawn-heading poll fails under batch load, passes solo *(carried, =BQ243-1)*
```bash
# hyrulecastle batch (32 passed, smoke + mobile-arb FAIL):
TANK2TANK_SLOT=qa-ab-main /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test -- --run && npx playwright test tests/smoke.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts tests/mobile-touch.spec.ts'
# → smoke FAIL: Timeout 10000ms at smoke.spec.ts:735, Received: 1.570804944526406 (err vs π/2)
TANK2TANK_SLOT=qa-ab-smoke2 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/smoke.spec.ts'
# → PASS (48.9s): mouse-slew 180deg/916ms, zero page errors
```
Frame captured before the assert (`latest-ab09ca1.png`): tank respawned at spawn, HP 100/100, kill-feed `E2E destroyed QA Tank`. So death→respawn works; the *heading read* never lands in band under load (err ≈ π/2 exactly ⇒ hullYaw ≈ 0 while expected π/2). Same signature as `243d33e`/`6867ce4` — **not fixed by the `243d33e..ab09ca1` delta** (which touched neither respawn writes nor `Tank.tsx` heading legs). Diagnose (a) pose-surface yaw source (`__tank2tankPlayerPose` — Rapier body vs visual group), (b) both-write ordering under the death ticker (`GameScene.respawn` vs Tank un-park leg) when frames are dropped under batch load, (c) whether `spawnClearHeading` at spawn returns π/2 for this seed. Fix product or test accordingly — do not loosen the 0.6 band. Note BUG-QAAB-2 below is likely the same race in the mobile steer loop; fix once, re-prove both.

### BUG-QAAB-2 (P2) — `tests/mobile-touch.spec.ts` arbitrary-heading leg times out in batch, passes solo
```bash
# same qa-ab-main batch as above → FAIL: Test timeout 120000ms at mobile-touch.spec.ts:1711
#   (page.waitForTimeout inside steerToTarget, called from :1745)
TANK2TANK_SLOT=qa-ab-mobile /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npx playwright test tests/mobile-touch.spec.ts -g "arbitrary heading"'
# → PASS (1.5m)
```
The steer-to-yaw≈π/2 loop never settles within budget under batch load (host also running the parallel p2p/strict slots). Same heading-settle class as BUG-QAAB-1: if the product's yaw commit lags/drops under load, both legs starve. Harden together: prove the committed yaw actually reaches the pose surface, or make the steer loops wait on the same settled signal the product guarantees.

### BUG-QAAB-3 (P2/P3) — cross-host roster asymmetric at capture: sky leg never lists castle peer
```bash
# castle (hyrulecastle slot qa-ab-cross, node qa-cross-tmp.mjs on pinned CID URL):
#   QACastleAB → {"p2p":"online:2:webtransport,circuit-relay,webrtc:…:1:1:2:1:18:50",
#                 "score":"…QASkyAB0💥", "errors":[]}  HP 66/100 (was hit)
# sky (flock nix develop, same URL, simultaneous):
#   QASkyAB → {"p2p":"online:2:webtransport,circuit-relay:…:1:1:1:1:0:30",
#              "score":"SCOREBOARDQASkyAB0💥Range Orange0💥Range Green0💥", "errors":[]}  HP 100/100
```
Native names are typed into the HomeScreen on both legs (no URL-param shortcut exists — verified: name comes only from the input). Castle sees sky by name and upgrades to direct `webrtc`; sky reports `total=2, relay=1, player=1` yet its scoreboard never gains `QACastleAB` in 110s and its frame shows no remote green tank. Prior audits (`243d33e`) showed symmetric roster listing both ways. Hypotheses to check: (a) presence/state gossip from castle arrives but roster/pruning drops it on the sky (ARM/SwiftShader-slow) leg; (b) state-peer counting (`player=1`) is satisfied by the Kubo forwarder echo rather than the castle peer itself; (c) frame timing — sky capture may predate a slow roster update that castle (GPU host) completed earlier. Re-prove with a longer sky hold + roster poll (like `prod-kubo.spec`'s `waitForRosterName`) before classifying as product vs probe artefact. Verdict impact: cross-host *mechanism* (discovery, dial, canvas render, zero errors, one-way roster+hit) is proven; symmetric roster is not — hence PARTIAL, not PASS, on this row alone.

### Nit (P3 visuals, carried, narrowed)
Walls read cream-white/chunkier than the reference's slim light-grey slabs at close zoom; road wheels merge at overview zoom. No cosmetic-only slices per human directive.

## Prioritized Fixes for the Builder
1. **Fix BUG-QAAB-1 (+BUG-QAAB-2 together):** trace `hullYaw` from Rapier body → `__tank2tankPlayerPose` across the death→respawn commit under load; assert the π/2 write lands and sticks in both commit orders. Re-prove smoke batch-style (with mobile+fps+combat in one chain) ×2 on hyrulecastle — solo passes are not sufficient evidence any more.
2. **Re-prove cross-host symmetry (BUG-QAAB-3):** repeat the simultaneous sky↔castle pair with roster polls on both legs (≥180s sky hold); if sky still never rosters castle, trace presence-gossip acceptance/pruning on the slow leg. Keep the castle-direction proof as the regression baseline (direct `webrtc`, `served 18`).
3. **Keep (regression-guard):** flap-proof per-peer-latest hop verdict (strict leg green again this audit); namespaced roster-membership asserts; `Symbol.dispose`/`AggregateError` choke-point shims (unit-pinned sync); Safari<16 surface legs; `FaultTolerance.NO_FATAL` listen chain; roster-as-floor pill derivation; dynamic-bootstrap rediscovery; 59.9fps RTX profile at both viewports; Bitswap seeding proof; flat wall ends + differential track spin; tank blue `#0a4f96` census step.

## Human Requests
- **Host watch (no code change):** Kubo AutoNAT stayed Public (`/hop` in Protocols) at audit start and the strict hop leg passed — keep it that way across restarts; re-probe `ipfs id` after any Kubo/host restart.
- **Runner hygiene (load lesson):** parallel QA slots on hyrulecastle starve heading-settle loops (BUG-QAAB-1/2 both pass solo, fail batched). Either serialise heading-sensitive specs or give them isolated slots with the batch's other legs; do not read a batched heading failure as a product regression without the solo control (and vice versa — a solo pass does not close BUG-QAAB-1).
- **Cross-host probe tooling:** the ad-hoc `qa-cross-tmp.mjs` probe used here (deleted after) should become a committed QA script if cross-host re-proofs repeat — it currently lives only in auditors' `/tmp`.
