# QA Report — Tank2Tank @ `f36c850`

- **Tested commit:** `f36c850c02cd1179088e6905d2c86db14e0be540` (branch `t3/dec87551`, merge of L0 `439f8d5` S2-leg1 + L1 `242afea` HP-bars, incl. `faa118b` spawn-silhouette, `a0e1cb4` sandbox, `25e1fb2` spawn-near wiring, `8324107` S1-2000 gate)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-f36-build`, `qa-f36-visual`, `qa-f36-p2p`, `qa-f36-solo`, `qa-f36-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci, node_modules pre-provisioned) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK throughout.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: f36c850`, CID `bafybeicetius6gq62fcyu2zwxltmmqowmtzdyn6ibjq5grilysw33k7rqq` — matches HEAD. Served **200** on `:8181` and `:8452`. `node scripts/verify-published.mjs --url …:8451/bootstrap.json --commit f36c850 --check-delegated` → **OK rc=0** (delegated routing names skyloft Kubo `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed this run):** `latest-f36c850.png` (= fresh `fps-probe-1280x720.png` desktop spawn/free-drive; pulled back by runner), `latest-f36c850-mobile.png`, `joining-f36c850.png` (= `joining-held.png`), plus runner-refreshed `latest.png`, `sandbox-held.png`, `sandbox-breakout.png`, `fps-probe-*.png`, etc.

## Verdict: **PARTIAL**

Functional core is strong at `f36c850`: build/lint clean, unit **743/743**, P2P batch **18/19** (remote-hit + direct `webrtc` + `hop=yes exactly-once`, Bitswap strict seeding, public-bootstrap 2/2, prod-kubo 9/10), cross-host reciprocal pair **PASS both legs** (castle rostered sky +11.3s, sky rostered castle +14.3s, direct `webrtc` both, 52 blocks fetched each, errors=0, full 150s hold), sandbox pen + spawn-near-closest now **wired** (prior GAP closed), floating HP bars render.

Two reproducible defects keep it from PASS — both **new in this delta**, both solo-reproduced on a quiet host (not flakes):
1. **Mobile direction suite red (10 specs):** `faa118b` changed first-spawn hull yaw to `-π/4` (45°, for the broadside silhouette pose) but `tests/mobile-touch.spec.ts` direction tests still assert the old `+Z spawn (yaw≈π)` precondition and fail at the gate before touching a stick — so screen-relative driving is currently **unverified at the shipped spawn heading**. 29 visual-batch specs pass (incl. smoke, combat, joining, fps-probe, HUD caps), 10 fail deterministically.
2. **Safari <16 surface broken (1 spec, was 10/10 at `b1c3194`):** canvas never appears within 30s under the deleted-APIs surface (`crypto.getRandomValues`, `AbortSignal.timeout`, typed-array hex/base64, `Promise.allSettled`, `queueMicrotask`, `Object.fromEntries`, `Float16Array`…). Solo re-run fails identically. Something in the `b1c3194..f36c850` slices uses an unshimmed deleted API at boot (or blocks mount), stranding pre-2025-engine users despite the `:8453` WSS-only legs otherwise passing.

Visual fidelity also remains PARTIAL (carried): slim walls / fine grid / open floor now read close to reference, but the tank at spawn framing still does not read as the reference toy tank (see BUG-QA-F36-3).

### vs prior audit (`b1c3194` PARTIAL)
- **Closed:** sandbox pen shipped (`SandboxPen.tsx`, drivable pre-ready, destructible + breakout screenshots, joining specs PASS); spawn-near-closest wired into first spawn (`GameScene.tsx:574`, p2p spawn-near spec PASS with real ping RTT); S1 2,000-reservation gate **MET** (`8324107`, `docs/stress/s1-ramp2000-005`); HP bars above tanks (`242afea`, visible in `latest.png`); rich joinDiag lines rendered (`a474e22`); S2 leg-1 `floodPublish:false` + spatial sharding infra merged with honest measured FAIL (`439f8d5`).
- **New defects:** mobile yaw-precondition suite (10 specs) from `faa118b`; Safari<16 canvas-never-mounts.
- **Held:** unit 732→**743/743**; P2P remote-hit/hop/webrtc; Bitswap strict; public-bootstrap publics-only mesh; delegated-routing OK; cross-host reciprocal; smoke zero-error drive+shoot.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint + unit | ✅ PASS | **hyrulecastle** `qa-f36-build`: `npm ci` rc=0, `tsc -b && vite build` OK (chunk warnings only), lint clean, unit **743/743** (16 files). **skyloft** `nix develop` OK for cross-host leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-f36c850.png`: white fine-grid floor ✓, slim flat-top grey slabs in mostly-open floor ✓, saturated blue hull + dark continuous track band ✓, HP bars ✓, circular radar + pill HUD ✓. Still failing human read: wheels read as white rectangular side panels with equal small discs (corner wheels not visibly 1.4–1.7× taller in-frame), turret flat slab not domed, barrel/mantlet/muzzle illegible top-down at spawn zoom, tank still boxy vs reference chunky toy silhouette. |
| Infinite maze | ✅ PASS | Maze units in 743; BUG-28 agreement phase PASS in p2p batch. Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile (`latest-f36c850*.png`); mobile HUD/radar specs in passing 29. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180°/918ms, zero page errors), `combat-loop.spec.ts` PASS, p2p remote-hit shot#1 PASS. |
| Mobile touch | ❌ FAIL (10 specs) | Visual batch **29 passed / 10 failed** (4.2m, hyrulecastle): all 10 are `+Z spawn (yaw≈180°)` precondition asserts vs actual spawn yaw **45°** (`yaw=45.0deg`) — direction assertions never execute. Solo re-run of 2 representative specs FAILS identically (not a load flake). See BUG-QA-F36-1. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS in visual batch (desktop + 390×844, RTX 2060); screenshots pulled back. (Numeric median/p95 not re-captured in tail log this run — spec asserts gate internally.) |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` 200, `:8452` 200 for CID `bafybeic…rqq`; `:8451/bootstrap.json` commit=`f36c850`==HEAD; `verify-published --check-delegated` rc=0. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut); cross-host legs fetched 52 blocks each. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` 6/6 incl. remote-hit alignErr pass, direct `webrtc`, `hop=yes late-start exactly-once +23.8s`, spawn-near-closest, join-gate (ready + blocked→offline choice), join-diag specs. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (9/10) | `prod-kubo.spec.ts`: two-browser mesh, HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class (WT-less) desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, hung-IDB fallback — all PASS. **Safari <16 surface FAILS solo** (canvas never visible). See BUG-QA-F36-2. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2: publics-only mesh + delegated-routing providers query. |
| Joining gate + sandbox | ✅ PASS | `joining.spec.ts` in passing 29 (held/happy/mobile); `sandbox-held.png` shows overlay + diagnostics over arena; `sandbox-breakout.png` captured. Sandbox pen implemented (was stub at `b1c3194`). |
| Spawn-near-closest | ✅ PASS (wired) | `GameScene.tsx:23,574` consumes `spawnNearClosestPeer`; p2p spec PASS. (Closes prior PARTIAL.) |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 7th pair) | `scripts/cross-host-probe.mjs` pair on pinned CID, 150s hold: `QACastleF36b` (hyrulecastle) rostered sky **+11.3s**, FINAL `online:6:webtransport,wss,circuit-relay …:52` rostered=true rc OK, errors=0; `QASkyF36b` (skyloft flock) rostered castle **+14.3s**, FINAL `online:6:webtransport,wss,webrtc …:52` rostered=true, errors=0. (First attempt failed only on missing `npm ci` in fresh slot — probe prerequisite, rerun clean.) |
| Maze agreement between peers | ✅ PASS | BUG-28 phase + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides; upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`) except `@libp2p/ping ^3.1.20` caret (carried nit). S2 sharding is opt-in infra with honest FAIL doc (`docs/stress/s2-pubsub60-006`), not shipped-on forced. No js-libp2p hacks found. |

## Defects (exact repro, prioritized)

### BUG-QA-F36-1 (P1, NEW `faa118b`) — mobile direction specs all fail at stale spawn-yaw precondition; shipped heading unverified
```bash
# hyrulecastle, quiet solo slot (reproduced twice: batch + solo):
TANK2TANK_SLOT=qa-f36-visual tank2tank-run-remote.sh bash -c \
  'npm run build && npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/joining.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts'
# → 29 passed, 10 failed (4.2m). Every failure:
#   tests/mobile-touch.spec.ts:564/629/693/745/1052/1326
#   expect(|yawDeg-180|) < 5  →  Received: yaw=45.0deg
# Solo rerun (qa-f36-solo):
npx playwright test tests/mobile-touch.spec.ts -g "stick-right drives right-screen from"
# → 2 failed (390x844 + 844x390), same precondition, identical values.
```
Root cause (code): `faa118b` set `INITIAL_SPAWN_HULL_YAW = -π/4` (`src/constants.ts:673`, hull forward screen-left for barrel silhouette) and `Tank.tsx:102` mounts at `INITIAL_SPAWN_HULL_YAW+π`. The mobile direction tests hard-assert the pre-`faa118b` `+Z spawn (yaw≈π)` and abort before any stick input — so **no E2E currently proves screen-relative driving at the shipped heading** (the human's 2026-12-14 mobile-controls complaint class). Fix options: update tests to derive expectations from the actual spawn yaw (screen-relative semantics are heading-independent — assert displacement vs camera basis, not hull), and/or add a heading-bootstrap phase (turn to a known yaw before asserting, like smoke's BUG-29 calibration). Do not revert the silhouette heading without Lane-1 sign-off. Also audit the other `yaw≈π` assumptions (`tests/mobile-touch.spec.ts:587` comment block).

### BUG-QA-F36-2 (P1, NEW since `b1c3194`) — Safari <16 surface: canvas never mounts
```bash
# hyrulecastle qa-f36-p2p batch: prod-kubo 9/10, then solo qa-f36-solo:
npx playwright test tests/prod-kubo.spec.ts -g "Safari <16"
# → 1 failed (both runs, quiet host):
#   locator('canvas').first() not visible within 30s after Start Game click
#   (tests/prod-kubo.spec.ts:1009) — page never paints the arena.
```
At `b1c3194` this spec passed (prod-kubo 10/10). The delta touches `GameScene.tsx` (+196), `netClient.ts` (+205), `constants.ts` (+273), `JoiningOverlay.tsx`, `Tank.tsx` — one of these slices (sandbox/join-gate/spawn-near/HP-bar/S2) presumably references a deleted API unguarded at boot/mount (candidates from the test's deletion list: `crypto.getRandomValues`, `AbortSignal.timeout`, `Uint8Array.toHex/toBase64/setFrom*`, `Promise.allSettled`, `queueMicrotask`, `Object.fromEntries`, `Float16Array`, `AggregateError` resurrection). Repro locally: run the single spec, capture pageerrors (test's error context is screenshot-only; add a pageerror dump). Fix at the choke point with the existing shim discipline + a unit pin; re-run `-g "Safari <16"` solo. Impact: real Safari <16 / pre-2025-engine users get a dead page (no canvas, no hint) instead of WSS-only play.

### BUG-QA-F36-3 (P2 visual, carried) — tank silhouette at spawn zoom still off-reference
```text
latest-f36c850.png vs docs/reference/arena-view.jpg:
- HOLDING: slim walls, fine grid, open floor, blue hull + dark track band, HUD/radar/HP.
- STILL FAILING: corner wheels not visibly taller than middles in the spawn frame
  (white side panels / equal pale discs); turret reads flat, not low domed cupola;
  barrel+mantlet+muzzle not legible pointing screen-left; hull silhouette boxy.
```
Judge same-pose heading screen-left at 1280×720 vs reference (human 2026-12-15 directive). Visual-only fix; keep colliders/muzzle math + FPS.

### Nit (P3, carried) — `@libp2p/ping ^3.1.20` caret pin
Only non-exact `@libp2p/*` pin in `package.json`. Pin exactly like the fleet.

### Note (not a defect) — S2 pubsub gate
`439f8d5` honestly captures the S2 measured FAIL (`docs/stress/s2-pubsub60-006`); sharding infra is opt-in. Correct posture — do not enable by default until the gate passes. S1 2,000 gate is MET (`8324107`); prod relay diff still needs human approval + real per-IP/ASN caps before exposure.

## Cleared / holding since `b1c3194`
- ✅ Sandbox pen implemented + joining specs PASS; spawn-near wired + spec PASS; HP bars render.
- ✅ Unit 732→743; build/lint clean; smoke/combat/joining/fps PASS; P2P 6/6 core + Bitswap strict + publics 2/2.
- ✅ Cross-host reciprocal pair #7 (both rostered ≤15s, direct webrtc both legs, 52 blocks, errors=0, full hold).
- ✅ `verify-published`==HEAD + delegated routing OK; no js-libp2p patches.
- ⚠️ Mobile direction suite (new), Safari<16 mount (new), tank silhouette read, ping caret — see defects.

## Prioritized Fixes for the Builder
1. **Lane 1 (unblock mobile proof):** fix `mobile-touch.spec.ts` spawn-yaw assumptions to the shipped `-π/4` heading (derive from `__tank2tankPlayerPose`/camera basis, or calibrate-turn first like smoke BUG-29). Re-run full mobile-touch solo on hyrulecastle: must be green at the new heading before claiming mobile controls verified.
2. **Lane 0/1 (boot compat):** bisect `b1c3194..f36c850` for the unguarded deleted-API use breaking Safari<16 mount; shim at choke point + unit pin; `-g "Safari <16"` solo green.
3. **Lane 1 (human #1 visual):** tank silhouette read at spawn framing — visibly taller corner wheels inside continuous track, domed turret, legible thick barrel/mantlet in pose. Judge vs `arena-view.jpg` same-pose.
4. **Lane 0 (nits/holds):** pin `@libp2p/ping` exactly; keep S2 sharding opt-in until gate passes; prod relay diff only with human approval + per-IP/ASN caps.
5. **Host/Kubo watcher (human):** `/hop` effective again this run (`hop=yes exactly-once +23.8s`) — still AutoNAT-incidental; make config-durable. Cloudflare Pages secrets if CDN rollout wanted (workflow guard-skipped).
6. **Keep (regression-guard):** unit 743; fps-probe gate; `verify-published`==HEAD — live pointer already at `f36c850`.

## Human Requests
- **Lane 1:** repair the mobile direction tests for the `-π/4` spawn heading and prove screen-relative driving at that heading (currently zero coverage — the suite aborts at its precondition).
- **Lane 0/1:** fix the Safari <16 boot regression (canvas never mounts; was green at `b1c3194`) — find the unshimmed deleted API in the new slices.
- **Lane 1:** finish the tank-silhouette read (taller corner wheels, domed turret, legible barrel in spawn pose) per the standing human directive.
- **Lane 0:** pin `@libp2p/ping` exactly; keep S2/s1-prod-diff gated on human approval + caps.
- **Host/Kubo watcher:** make AutoNAT Public + `/hop` config-durable across restarts (effective 11th consecutive audit family, still incidental).
- **Human (CDN):** Cloudflare Pages project + secrets if wanted; workflow inert until then.
