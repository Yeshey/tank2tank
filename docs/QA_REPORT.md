# QA Report — Tank2Tank @ `aab7d77`

- **Tested commit:** `aab7d77cc145f34de533735a36b8cd4fce2858cf` (branch `t3/16d7f35c`, merge of L0 salvage `7130040` + L1 `2bbfba5` pen-targets/overlay-fix; delta since `f36c850`: dome turret `a878039`, wheel-centreline `b98e351`, sandbox pen targets `2bbfba5`, S2 discovery `7130040` — app `src/` delta is only `GameScene.tsx` +67, `TankModel.tsx`, `JoiningOverlay.tsx`, `constants.ts` +68)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-aab-build`, `qa-aab-visual`, `qa-aab-p2p`, `qa-aab-solo`, `qa-aab-solo2`, `qa-aab-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci) for build cross-check + sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: aab7d77`, CID `bafybeihwn3paq4miczh3247bv46i7x7nz4jwja3mnsfajjsqemjm7vu25a` — matches HEAD. Served **200** on `:8181` and `:8452`. `node scripts/verify-published.mjs --url …:8451/bootstrap.json --commit aab7d77 --check-delegated` → **OK rc=0** (delegated routing names skyloft Kubo `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-aab7d77.png` (= fresh `fps-probe-1280x720.png`), `latest-aab7d77-mobile.png` (= `fps-probe-390x844.png`), plus runner-refreshed `latest.png`, `ref-pose.png`, `sandbox-*.png`, `joining-*.png`, `fps-probe-*.png`, `juice-*.png`, `tread-trail.png`.

## Verdict: **PARTIAL**

Core is strong at `aab7d77`: build/lint clean on both hosts, P2P batch **17/19**, visual batch **26/40**, cross-host reciprocal rostering **PASS both legs** (castle rostered sky +21.2s, sky rostered castle +12.1s, direct `webrtc` both, 52 blocks fetched each, errors=0), Bitswap strict seeding PASS, sandbox pen targets work, FPS 59.9 both viewports.

Four reproducible defects keep it from PASS:
1. **NEW unit failure (1/752):** `scripts/stress/discovery.test.ts` — the salvaged S2 generator's `dialAddrsFromDiscovery` returns the full circuit addr instead of the bare seed form its own docstring/API contract requires. App unit suites (743) all pass; this is generator-only code, but `npm run test` is red.
2. **NEW (from `2bbfba5`): 4 mobile scoreboard specs fail deterministically** — pen targets are now force-spawned fighters at mount (`GameScene.tsx:110-114`), so the touch scoreboard baseline is 5 rows (me + 2 dummies + 2 pen targets), not the assumed 3: `scoreboard-more` is already present (`+2`) before injection, and twin-overflow reads `+2` not `+1`. Either the product should hide pen targets from the scoreboard when meshes are unmounted/offline, or the tests' baseline/off-by-two maths must be updated — currently neither matches.
3. **Carried mobile direction suite red (10 specs):** `faa118b` spawn yaw `-π/4` vs tests' `yaw≈180°` precondition — screen-relative driving still unverified at shipped heading.
4. **Carried Safari <16 surface broken (1 spec, now 2 audits):** canvas never appears within 30s under deleted-APIs surface; solo re-run fails identically.

Visual fidelity remains PARTIAL (carried, slightly improved): dome turret now reads domed in `ref-pose.png`, but spawn framing in `latest-aab7d77.png` still does not read as the reference toy tank (see BUG-QA-AAB-5).

### vs prior audit (`f36c850` PARTIAL)
- **Closed:** nothing from the `f36c850` defect list — mobile yaw (10) and Safari<16 (1) both persist; tank silhouette improved (dome) but not closed.
- **New defects:** S2 discovery unit (1/752, from salvage `7130040`); scoreboard baseline shift (4 specs, from `2bbfba5` pen-target fighters). Spawn-near spec failed in batch (`dist=15.96 > 14`) but **passed solo** — load-sensitive/flaky, not deterministic (see note).
- **Held:** build/lint; app units; smoke/combat/joining/fps PASS; P2P core (remote-hit, direct `webrtc`, `hop=yes exactly-once +23.6s`); Bitswap strict; publics 2/2; prod-kubo 8/9 other legs (WSS-only, WT-less, RTC-less, WebKit, hung-IDB all PASS); cross-host reciprocal; `verify-published`==HEAD.
- **Tooling note:** hyrulecastle runner deps cache (`850c1462…`, lockfile of `aab7d77`) was poisoned by a parallel first-run race (372K, missing `is-ip`/`ip-regex`, `tsc: command not found`). Cleaned under flock on hyrulecastle; serial re-run `npm ci` (729 pkgs) fixed it. Not an app defect — do not parallelise first-run `npm ci` for a cold lockfile hash.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **skyloft** `nix develop`: `npm ci` rc=0, `tsc -b && vite build` OK (chunk-size warnings only), lint rc=0. **hyrulecastle** `qa-aab-build` same after cache repair (1773 modules). |
| Unit tests | ❌ FAIL (751/752) | Both hosts identical: 16 files PASS, `scripts/stress/discovery.test.ts` 7/8 — `dialAddrsFromDiscovery` expected bare `…/p2p/12D3KooWRelay/p2p-circuit`, received full `…/p2p/12D3KooWRelay/p2p/12D3KooWPeer/p2p-circuit` (`discovery.test.ts:20`). App suites 743/743 within that total. See BUG-QA-AAB-1. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-aab7d77.png`: white fine-grid floor ✓, slim grey slabs in open floor ✓, blue hull + dark track band ✓, HP pill/radar ✓. `ref-pose.png`: domed turret now reads ✓, 3 tanks + walls legible. Still failing: spawn-frame wheels read as white side panels/equal pale discs (corner wheels not visibly taller), barrel/mantlet/muzzle illegible top-down, hull boxy vs reference chunky toy silhouette. See BUG-QA-AAB-5. |
| Infinite maze | ✅ PASS | Maze units in 751; BUG-28 agreement phase PASS in p2p core spec. Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile (`latest-aab7d77*.png`); mobile HUD specs in passing set. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS, `combat-loop.spec.ts` PASS, p2p remote-hit shot#1 PASS (`alignErr=0.007`, `Hit by Alpha!`). |
| Mobile touch | ❌ FAIL (14 specs) | Visual batch **26 passed / 14 failed** (hyrulecastle): 10× spawn-yaw precondition (`yaw=45.0deg` vs assumed 180°), 4× scoreboard baseline (`scoreboard-more` count=1 pre-injection; twin overflow `+2`≠`+1`). Solo re-runs of both classes FAIL identically. See BUG-QA-AAB-2/3. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.7ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9 FPS** same. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` 200, `:8452` 200 for CID `bafybeih…25a`; `:8451/bootstrap.json` commit=`aab7d77`==HEAD; `verify-published --check-delegated` rc=0. App loads cleanly from gateway CID in cross-host legs. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut); cross-host legs fetched 52 blocks each (sky leg `:…:0:52`, castle `:…:52`). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` core PASS: both-online +4.0s, remote-hit, direct `webrtc`, `hop=yes late-start exactly-once +23.6s`; join-gate (ready + blocked→offline) PASS; join-diag ×2 PASS. Spawn-near spec: batch FAIL (`dist(A,B)=15.96 > 14`, `p2p.spec.ts:866`), **solo PASS (5.6s)** — load-flaky, see note. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (8/9) | `prod-kubo.spec.ts`: two-browser mesh, HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class (WT-less) desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, hung-IDB fallback — all PASS. **Safari <16 surface FAILS solo** (canvas never visible). See BUG-QA-AAB-4. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2: publics-only mesh + delegated-routing providers query. |
| Joining gate + sandbox | ✅ PASS | `joining.spec.ts` 5/5 PASS incl. held/happy/mobile, breakout, **pen targets: aimed kill pre-ready pays points, respawns in-pen** (`2bbfba5`). `sandbox-target-kill.png` captured. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 8th pair) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold: `QACastleAAB` (hyrulecastle) rostered sky **+21.2s**, saw `webrtc` briefly then circuit-relay, 52 blocks, remote=1 full hold to +136s (browser closed by ssh-session teardown at the very end — `page.waitForTimeout: Target closed`, not an app error; errors=0 in log). `QASkyAAB` (skyloft flock) rostered castle **+12.1s**, `online:6:webtransport,wss,circuit-relay,webrtc`, 52 blocks, errors=0, held to +139s (lost castle only after castle browser closed, +144.5s). Both legs rostered each other — PASS. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides; upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`) except `@libp2p/ping ^3.1.20` caret (carried nit, `package.json:27`). No js-libp2p hacks found. S2 discovery is generator-only (`scripts/stress/`), not shipped app code. |

## Defects (exact repro, prioritized)

### BUG-QA-AAB-1 (P1, NEW `7130040`) — S2 discovery unit red: bare-vs-full circuit addr contract broken
```bash
# both hosts:
npm run test -- --run   # skyloft nix develop AND hyrulecastle qa-aab-build
# → Test Files 1 failed | 16 passed (17); Tests 1 failed | 751 passed (752)
#   FAIL scripts/stress/discovery.test.ts > dialAddrsFromDiscovery > keeps the
#   staging-relay circuit addr … (normalized to bare seed form)
#   Expected: "/ip4/127.0.0.1/tcp/4001/ws/p2p/12D3KooWRelay/p2p-circuit"
#   Received: "/ip4/127.0.0.1/tcp/4001/ws/p2p/12D3KooWRelay/p2p/12D3KooWPeer/p2p-circuit"
```
Root cause (code): `scripts/stress/discovery.ts:54-72` — `peerIdOfAddr()` splits on the **first** `/p2p/` (relay id ✓), but the returned `bare = ${tail}/p2p-circuit` keeps the whole tail including `/p2p/<peerId>` when the input is the full form `…/p2p/<relay>/p2p/<peer>/p2p-circuit`. The docstring itself says the worker seeds the **bare** addr and dials by peer id (full form fails the queue's last-`/p2p/` filter, `s2-diag-001`). Fix the normalisation (strip to relay host + relay id) **or** fix the test — but decide from the worker's actual consumption (`scripts/stress/worker.ts` dial queue), not by editing the assertion to match. Impact: generator-only (stress harness), does not affect shipped browsers; still red `npm run test` blocks every lane's gate.

### BUG-QA-AAB-2 (P1, NEW `2bbfba5`) — pen-target fighters shift touch scoreboard baseline; 4 specs fail at precondition
```bash
# hyrulecastle qa-aab-visual batch + qa-aab-solo reruns (identical):
npx playwright test tests/mobile-touch.spec.ts -g "11-player scoreboard stays capped"
# → 2 failed: tests/mobile-touch.spec.ts:1460
#   expect.poll(scoreboard-more.count).toBe(0) → Received: 1 (5s timeout)
npx playwright test tests/mobile-touch.spec.ts -g "twin callsign rows coexist"
# → 2 failed: :1528 expect(scoreboard-more).toContainText('+1') → Received "+2" (saw "+3" transiently)
```
Root cause (code): `2bbfba5` force-spawns pen targets as fighters at mount (`GameScene.tsx:105-114`: `for (const d of SANDBOX_TARGET_DEFS) init[d.key]=…`, both alive/full-HP from first render) so shells can hit them pre-ready. Scoreboard rows derive from all fighters (`GameScene.tsx:1145`), so baseline = local + 2 range dummies + 2 pen targets = 5 rows → touch cap (3) already overflows (`+2`) before any injection. The busy-arena test assumes a 3-row baseline (`mobile-touch.spec.ts:1458-1460`); the twin test does the +1 maths on the same assumption. Decide the product contract: (a) pen targets should not appear in the scoreboard while their meshes are unmounted (sandbox inactive — the comment at `GameScene.tsx:1234` even says "fighters stay in state/scoreboard"), or (b) update both tests to the 5-row baseline (busy: `+2` pre-injection, `+10` after +8; twin: `+3` after +1). (a) is the cleaner product read — a player who never entered the sandbox shouldn't see "Pen Target A/B" on their scoreboard — but either way the suite must be green and the choice documented. Note the sandbox-held screenshot shows the pen targets are legitimately present *while held*; the defect is their persistence into ready/arena play.

### BUG-QA-AAB-3 (P1, carried from `f36c850`) — mobile direction specs fail at stale spawn-yaw precondition
```bash
# hyrulecastle qa-aab-visual + qa-aab-solo:
npx playwright test tests/mobile-touch.spec.ts -g "stick-right drives right-screen from"
# → 2 failed: expect(|yawDeg-180|) < 5 → Received: yaw=45.0deg (|45-180|=135)
#   at tests/mobile-touch.spec.ts:564 / :1052 (same shape at :629/:693/:745/:803/:1326)
```
Root cause (code): `faa118b` set `INITIAL_SPAWN_HULL_YAW = -π/4` (`src/constants.ts:673`); directional mobile tests still hard-assert `+Z spawn (yaw≈π)` and abort before touching a stick — **no E2E proves screen-relative driving at the shipped heading** (the human's 2026-12-14 mobile complaint class). Fix tests to derive expectations from actual spawn yaw / camera basis, or calibrate-turn first (like smoke's BUG-29). Do not revert the silhouette heading without Lane-1 sign-off.

### BUG-QA-AAB-4 (P1, carried, 2nd audit) — Safari <16 surface: canvas never mounts
```bash
# hyrulecastle qa-aab-p2p batch (prod-kubo 8/9) + qa-aab-solo rerun:
npx playwright test tests/prod-kubo.spec.ts -g "Safari <16"
# → 1 failed (both runs, quiet host):
#   locator('canvas').first() not visible within 30s (tests/prod-kubo.spec.ts:1009)
```
Was 10/10 at `b1c3194`; broken since at least `f36c850`. The delta since `b1c3194` touches `GameScene.tsx`, `netClient.ts`, `constants.ts`, `JoiningOverlay.tsx`, `Tank.tsx` — one slice references a deleted API unguarded (`crypto.getRandomValues`, `AbortSignal.timeout`, typed-array hex/base64, `Promise.allSettled`, `queueMicrotask`, `Object.fromEntries`, `Float16Array`…). Static grep this run: app code uses `Object.fromEntries` at `RemoteTanks.tsx:93` and **`GameScene.tsx:294` (`Object.fromEntries(sandboxWalls()…)`)** — the latter is new sandbox code; verify it's behind the `installObjectFromEntriesShim` choke point or shim it. Repro locally with a pageerror dump added. Impact: Safari <16 / pre-2025-engine users get a dead page instead of WSS-only play.

### BUG-QA-AAB-5 (P2 visual, carried, improved) — tank silhouette at spawn zoom still off-reference
```text
latest-aab7d77.png vs docs/reference/arena-view.jpg:
- HOLDING/IMPROVED: fine white grid, slim flat-top grey slabs, open floor, blue hull + dark
  continuous track band, HUD/radar pills, HP bar. ref-pose.png: turret now visibly domed.
- STILL FAILING: corner wheels not visibly taller than middles in spawn frame (pale side
  panels / equal discs); barrel+mantlet+muzzle illegible pointing screen-left at spawn zoom;
  hull silhouette boxy vs reference chunky toy tank. Mobile spawn frame: tank tiny, wheels
  unreadable, dummies dominate — acceptable at phone zoom but same read gap.
```
Judge same-pose heading screen-left at 1280×720 vs reference. Visual-only fix; keep colliders/muzzle math + FPS gate.

### Nit (P3, carried) — `@libp2p/ping ^3.1.20` caret pin
Only non-exact `@libp2p/*` pin (`package.json:27`). Pin exactly like the fleet.

### Note (not a defect) — spawn-near load flake
Batch run: `spawn-near-closest` failed `dist(A,B)=15.96 ≤ 14` (`p2p.spec.ts:866`); solo rerun on quiet hyrulecastle **passed in 5.6s**. The ring-placement helper is deterministic (seeded); the batch failure is timing/load (real ping RTT race under parallel slots), not a placement-logic break. Re-run solo before treating as regression. If it recurs solo, widen/sequence the assertion.

### Note (not a defect) — cross-host probe exit code
Both probe legs exited rc=1/2 despite reciprocal rostering: castle browser was closed at +136s by the runner's ssh-session teardown (`page.waitForTimeout: Target closed` uncaught at `cross-host-probe.mjs:85`), sky leg then correctly reported `LOST roster` at +144.5s and `rostered=false` FINAL. Evidence inside the logs (both `ROSTERED` lines, `webrtc`, 52 blocks, errors=0) is a PASS; the probe should catch `waitForTimeout` target-closed and exit on *ever-rostered* rather than final-board state. Tooling nit for Lane 0.

### Note (not a defect) — S2 pubsub gate
`439f8d5` honestly captures the S2 measured FAIL; sharding infra opt-in. Correct posture — do not enable by default until the gate passes (see BUG-QA-AAB-1 for the generator fix that gate depends on).

## Cleared / holding since `f36c850`
- ✅ Pen targets shipped + joining 5/5 (kill pays, respawns in-pen, dissolves on ready); dome turret reads in `ref-pose.png`.
- ✅ Build/lint clean; app units 743 within 751/752; smoke/combat/joining/fps PASS (59.9 FPS both viewports).
- ✅ P2P core: remote-hit + direct `webrtc` + `hop=yes exactly-once +23.6s`; Bitswap strict; publics 2/2; prod-kubo other 8 legs PASS.
- ✅ Cross-host reciprocal pair #8 (both rostered ≤21s, direct `webrtc` both legs, 52 blocks, errors=0).
- ✅ `verify-published`==HEAD + delegated routing OK; no js-libp2p patches.
- ⚠️ S2 discovery unit (new), scoreboard baseline (new), mobile yaw suite, Safari<16 mount, tank silhouette, ping caret — see defects.

## Prioritized Fixes for the Builder
1. **Lane 0/stress (unblock every gate):** fix `dialAddrsFromDiscovery` bare-normalisation (strip `/p2p/<peer>` tail) per its own docstring + worker consumption; `npm run test -- --run` must be 752/752. (Generator-only — keep it small.)
2. **Lane 1 (scoreboard contract):** decide pen-target scoreboard visibility (recommended: hide pen targets from scoreboard while sandbox meshes unmounted); update `mobile-touch.spec.ts` busy/twin baselines accordingly; busy + twin specs green solo on hyrulecastle at 390×844 and 844×390.
3. **Lane 1 (unblock mobile proof):** repair the 10 spawn-yaw preconditions to the shipped `-π/4` heading (derive from `__tank2tankPlayerPose`/camera basis or calibrate-turn first). Full `mobile-touch.spec.ts` green before claiming mobile controls verified.
4. **Lane 0/1 (boot compat):** bisect `b1c3194..aab7d77` for the unguarded deleted-API use breaking Safari<16 mount (check new `Object.fromEntries` at `GameScene.tsx:294` first); shim at choke point + unit pin; `-g "Safari <16"` solo green.
5. **Lane 1 (human #1 visual):** tank silhouette read at spawn framing — visibly taller corner wheels inside continuous track, legible thick barrel/mantlet in pose. Judge vs `arena-view.jpg` same-pose.
6. **Lane 0 (nits/holds):** pin `@libp2p/ping` exactly; catch target-closed in `cross-host-probe.mjs` (exit on ever-rostered); keep S2 sharding opt-in until gate passes; prod relay diff only with human approval + per-IP/ASN caps.
7. **Host/Kubo watcher (human):** `/hop` effective again this run (`hop=yes exactly-once +23.6s`) — still AutoNAT-incidental; make config-durable. Cloudflare Pages secrets if CDN rollout wanted (workflow guard-skipped).
8. **Runner hygiene (infra):** do not parallelise first `npm ci` for a cold lockfile hash on hyrulecastle (poisoned deps cache this run; cleaned under flock, serial rerun OK). Keep slot-per-agent but warm deps serially first.

## Human Requests
- **Lane 0/stress:** fix the S2 `dialAddrsFromDiscovery` bare-form normalisation — `npm run test` is red on a salvaged unit (generator-only, but it gates every lane).
- **Lane 1:** settle the pen-target scoreboard contract and repair the 4 busy/twin specs (baseline is 5 rows since `2bbfba5`, tests assume 3).
- **Lane 1:** repair the mobile direction tests for the `-π/4` spawn heading and prove screen-relative driving at that heading (currently zero coverage — suite aborts at its precondition, 2nd consecutive audit).
- **Lane 0/1:** fix the Safari <16 boot regression (canvas never mounts; was green at `b1c3194`, now 2 audits red) — check the new sandbox `Object.fromEntries` first.
- **Lane 1:** finish the tank-silhouette read (taller corner wheels, legible barrel in spawn pose) per the standing human directive.
- **Lane 0:** pin `@libp2p/ping` exactly; make `cross-host-probe.mjs` exit on ever-rostered + catch target-closed; keep S2/s1-prod-diff gated on human approval + caps.
- **Host/Kubo watcher:** make AutoNAT Public + `/hop` config-durable across restarts (effective 12th consecutive audit family, still incidental).
- **Human (CDN):** Cloudflare Pages project + secrets if wanted; workflow inert until then.
- **Infra (runner):** warm hyrulecastle deps cache serially for new lockfile hashes — parallel first-run poisoned the `850c1462…` cache this audit.
