# QA Report — Tank2Tank @ `7998275`

- **Tested commit:** `79982753fde3b1d48b6979fb93e3ca3f65fb298f` (branch `t3/2017e4b8`; delta since prior audit `aab7d77`: Lane-0 S2 `02efd9d` — discovery-topic split in `src/lib/netClient.ts` (`DISCOVERY_TOPIC`/`discoveryTopicsFor`, pubsubPeerDiscovery on separate `_peer-discovery._p2p._pubsub` + game topic), `scripts/stress/discovery.ts` bare-circuit normalisation fix, S2 probe tooling. No `src/` visual/tank changes.)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa799-build`, `qa799-visual`, `qa799-p2p`, `qa799-mobile`, `qa799-prod`, `qa799-xcast`, `qa799-solo`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: 7998275`, CID `bafybeidgcomef472cokfgu3fy7jqs5csf4ai65yxrenkmyxvi7uiopm7im` — matches HEAD. Served **200** on `:8452/ipfs/<CID>/`. `node scripts/verify-published.mjs --url …:8451/bootstrap.json --commit 7998275 --check-delegated` → **OK rc=0** (delegated routing names skyloft Kubo `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-7998275.png` (= fresh `latest.png` spawn frame), `latest-7998275-mobile.png` (= `fps-probe-390x844.png`), plus runner-refreshed `latest.png`, `ref-pose.png`, `fps-probe-*.png`, `joining-*.png`, `juice-*.png`, `tread-trail.png`, `sandbox-*.png`, `bug34-hint.png`.

## Verdict: **PARTIAL**

Core is strong and one prior defect is closed: build/lint clean, **unit 755/755** (S2 discovery BUG-QA-AAB-1 **fixed** by `02efd9d`'s bare-strip), visual batch **9/9**, P2P batch **7/8**, prod-Kubo batch **10/11**, cross-host reciprocal rostering **PASS both legs** (castle rostered sky +11.2s — with one transient drop/re-roster at +21s; sky rostered castle +15.2s; direct `webrtc` both legs; 52 blocks each; errors=0), Bitswap strict seeding PASS, FPS 59.9 both viewports.

Three reproducible defect families keep it from PASS (all carried, unchanged by this delta):
1. **Mobile direction suite red (10 specs, 3rd consecutive audit):** `faa118b` spawn yaw `-π/4` vs tests' `yaw≈180°` precondition — screen-relative driving still unverified at shipped heading.
2. **Scoreboard baseline (4 specs):** pen targets force-spawned at mount (`2bbfba5`) shift baseline to 5 rows; busy/twin specs still assume 3.
3. **Safari <16 surface broken (1 spec, 3rd consecutive audit):** canvas never appears within 30s under deleted-APIs surface.

Plus: spawn-near ring spec failed **twice this run with different bounds** (batch `dist=4.66 < 5`; solo `dist=14.43 > 14`) — now classified as a genuine placement/timing defect, not a pure load flake (see BUG-QA-799-4). Visual fidelity remains PARTIAL (carried; no tank code changed in this delta).

### vs prior audit (`aab7d77` PARTIAL)
- **Closed:** BUG-QA-AAB-1 (S2 discovery unit) — `npm run test` now 755/755, both files' new `discoveryTopicsFor` pins pass.
- **New/changed:** spawn-near failed solo this run too (different bound than batch) — escalated from "load flake" to defect. Cross-host castle leg shows a transient roster drop at +21.2s then re-roster +26.2s (within BUG-28 churn class; held thereafter 125s).
- **Held/failing:** mobile yaw (10), scoreboard baseline (4), Safari <16 (1), tank silhouette, `@libp2p/ping` caret.
- **Tooling note:** parallel remote slots each ran `npm ci` — first visual attempt without `npm ci` died `ERR_MODULE_NOT_FOUND @playwright/test` (slot had no `node_modules`); serial `npm ci` per slot fixed it. Warm slots before parallelising.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa799-build`: `npm ci` rc=0, `tsc -b && vite build` OK (chunk-size warnings only), lint rc=0. |
| Unit tests | ✅ PASS (755/755) | **hyrulecastle** `qa799-build`: 17 files, 755 passed — incl. fixed `scripts/stress/discovery.test.ts` and +30 `netClient` tests (185 in file) for `discoveryTopicsFor`. Prior audit was 751/752. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-7998275.png`: white fine-grid floor ✓, grey slab walls ✓, soft shadows ✓, blue hull + dark treads ✓, HUD/radar ✓. `ref-pose.png`: domed turret, 3 tanks legible ✓. Still failing (carried BUG-QA-AAB-5): spawn-frame wheels read as pale side panels (corner wheels not visibly taller), barrel/mantlet/muzzle illegible at spawn zoom, hull boxy vs chunky toy reference. No tank code changed this delta — expected. |
| Infinite maze | ✅ PASS | Maze units in 755; BUG-28 agreement phase PASS in p2p core spec. Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile screenshots; centre-dot fix holds. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS, `combat-loop.spec.ts` PASS, p2p remote-hit shot#1 PASS (`alignErr=0.000`, `Hit by Alpha!`). |
| Mobile touch | ❌ FAIL (14 specs) | **hyrulecastle** `qa799-mobile`: **17 passed / 14 failed** — 10× spawn-yaw precondition, 4× scoreboard baseline (`+2`≠`+1`, busy pre-injection `scoreboard-more`=1). Identical to prior audit. See BUG-QA-799-1/2. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.7ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9 FPS** same. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452` 200 for CID `bafybeid…7im`; `:8451/bootstrap.json` commit=`7998275`==HEAD; `verify-published --check-delegated` rc=0. App loads + joins cleanly from gateway CID in both cross-host legs (errors=0). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut; pin.sh announced CID); cross-host legs fetched 52 blocks each. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (7/8) | `p2p.spec.ts` core PASS: both-online +4.2s, remote-hit, direct `webrtc`, `hop=yes exactly-once +21.9s`; join-gate ×2 PASS; join-diag ×2 PASS. **spawn-near FAILS batch (`dist=4.66 < 5`) AND solo (`dist=14.43 > 14`)** — see BUG-QA-799-4. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (10/11) | `prod-kubo.spec.ts` + bitswap: two-browser mesh, HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class (WT-less) desktop+HTTPS, RTC-less+WT-less, **WebKit mobile-Safari PASS**, hung-IDB fallback, Bitswap strict — all PASS. **Safari <16 surface FAILS** (canvas never visible). See BUG-QA-799-3. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2: publics-only mesh + delegated-routing providers query. |
| Joining gate + sandbox | ✅ PASS | `joining.spec.ts` 5/5 PASS incl. held/happy/mobile, breakout, pen-target aimed kill pre-ready (`2bbfba5`). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 9th pair) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold: `QACastle799` (hyrulecastle) rostered sky **+11.2s**, brief roster **drop at +21.2s then re-roster +26.2s** (direct `webrtc` at +26.2s, 52 blocks at +6.2s, held to FINAL +151.4s rostered=true, errors=0). `QASky799` (skyloft flock) rostered castle **+15.2s**, `webrtc` from +27.6s, 52 blocks by +81.6s, held rostered to +149.7s (FINAL read after castle browser closed → rostered=false at final instant only; ever-rostered 134s), errors=0. Both legs rostered each other — PASS. Castle transient drop noted under BUG-QA-799-4/note. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides; upstream pins held (`libp2p` fleet exact) except `@libp2p/ping ^3.1.20` caret (`package.json`). No js-libp2p hacks found. New `DISCOVERY_TOPIC` split is a clean constant shared by client + stress generator — upstream `pubsubPeerDiscovery` used correctly, relay correctly out of gameplay forwarding. |

## Defects (exact repro, prioritized)

### BUG-QA-799-1 (P1, carried 3rd audit) — mobile direction specs fail at stale spawn-yaw precondition
```bash
# hyrulecastle qa799-mobile (identical shape to aab7d77/f36c850):
npx playwright test tests/mobile-touch.spec.ts -g "stick-right drives right-screen from"
# → 2 failed (of 10 in class): expect(|yawDeg-180|) < 5 → Received: yaw=45.0deg
#   at tests/mobile-touch.spec.ts:564 / :1052 (same shape :629/:693/:745/:803/:1326, :1303)
```
Root cause (code): `INITIAL_SPAWN_HULL_YAW = -π/4` (`src/constants.ts:673`); directional tests still hard-assert `+Z spawn (yaw≈π)` and abort before touching a stick — **no E2E proves screen-relative driving at the shipped heading** (the human's 2026-12-14 mobile complaint class). Fix tests to derive expectations from actual spawn yaw / camera basis, or calibrate-turn first. Do not revert the silhouette heading without Lane-1 sign-off.

### BUG-QA-799-2 (P1, carried from `2bbfba5`) — pen-target fighters shift touch scoreboard baseline; 4 specs fail
```bash
# hyrulecastle qa799-mobile:
npx playwright test tests/mobile-touch.spec.ts -g "twin callsign rows coexist"
# → 2 failed: :1528 expect(scoreboard-more).toContainText('+1') → Received "+2" (saw "+3" transiently)
# busy-arena (:1445, both orientations): expect.poll(scoreboard-more.count).toBe(0) → Received: 1
```
Root cause (code): `2bbfba5` force-spawns pen targets as fighters at mount so shells can hit them pre-ready; scoreboard rows derive from all fighters, so baseline = local + 2 dummies + 2 pen targets = 5 rows → touch cap (3) already overflows before injection. Decide the product contract (recommended: hide pen targets from scoreboard while sandbox meshes unmounted) or update both tests to the 5-row baseline. Suite must be green either way.

### BUG-QA-799-3 (P1, carried 3rd audit) — Safari <16 surface: canvas never mounts
```bash
# hyrulecastle qa799-prod (10/11 batch):
npx playwright test tests/prod-kubo.spec.ts -g "Safari <16"
# → 1 failed: locator('canvas').first() not visible within 30s (tests/prod-kubo.spec.ts:1009)
```
Was 10/10 at `b1c3194`; broken since at least `f36c850`. Note `index.html` already carries the `AggregateError` shim (#29953711) and WebKit/Safari-class/RTC-less legs all PASS — the failure is specific to the full deleted-APIs surface (no `AbortSignal.timeout`/`any`). Static candidate still: `Object.fromEntries` at `src/components/GameScene.tsx:294` (sandbox) — verify behind the shim choke point. Bisect `b1c3194..7998275` with a pageerror dump. Impact: Safari <16 users get a dead page instead of WSS-only play.

### BUG-QA-799-4 (P1, escalated) — spawn-near ring placement violates radius bounds in both directions
```bash
# hyrulecastle qa799-p2p batch:
npx playwright test tests/p2p.spec.ts -g "spawn-near"
# → FAIL: ring radius dist(A,B)=4.66, expect >= 5 (tests/p2p.spec.ts:865)
# hyrulecastle qa799-solo rerun (quiet host, single spec):
# → FAIL (different bound): dist(A,B)=14.43, expect <= 14 (tests/p2p.spec.ts:866)
```
At `aab7d77` this spec failed batch (`15.96 > 14`) but **passed solo**; at `7998275` it fails solo too, on the *opposite* bound. That pattern — ring radius landing outside [5,14] on either side depending on run — points at the ping-RTT/injected-RTT placement consuming a stale or raced RTT/pose sample, not pure load flake. Fix direction: snapshot RTT+pose atomically at placement decision, or widen with a principled envelope derived from the ring helper's actual output distribution (measure first, don't just widen). Note the castle cross-host leg's transient roster drop (+21.2s lost, +26.2s re-rostered) is the same churn class BUG-28 guards — roster floor held in p2p core spec, watch on cross-host.

### BUG-QA-799-5 (P2 visual, carried) — tank silhouette at spawn zoom still off-reference
```text
latest-7998275.png vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, open floor, blue hull + dark continuous
  track band, HUD/radar pills, HP bar, domed turret in ref-pose.png.
- STILL FAILING: corner wheels not visibly taller than middles in spawn frame (pale side
  panels / equal discs); barrel+mantlet+muzzle illegible pointing screen-left at spawn
  zoom; hull silhouette boxy vs reference chunky toy tank. Mobile spawn frame: tank tiny.
```
Judge same-pose heading screen-left at 1280×720 vs reference. Visual-only fix; keep colliders/muzzle math + FPS gate. (No tank code changed in `aab7d77..7998275` — carried unchanged.)

### Nit (P3, carried) — `@libp2p/ping ^3.1.20` caret pin
Only non-exact `@libp2p/*` pin (`package.json`). Pin exactly like the fleet.

### Note (not a defect) — cross-host probe exit semantics
Sky leg exited FINAL `rostered=false` only because the final read landed after the castle browser closed (ever-rostered +15.2s→+149.7s, errors=0); castle leg exited clean `rostered=true`. Evidence inside logs is a reciprocal PASS. Probe should exit on *ever-rostered* (carried tooling nit).

### Note (not a defect) — S2 discovery-topic split
`02efd9d`'s separate discovery channel is sound: relay out of gameplay forwarding, ~200B@2s control plane only, belt-and-braces game-topic broadcast retained. Pinned as one shared constant. No action.

## Cleared / holding since `aab7d77`
- ✅ **BUG-QA-AAB-1 closed:** S2 discovery bare-form fixed; unit suite fully green 755/755.
- ✅ Build/lint clean; smoke/combat/joining/fps PASS (59.9 FPS both viewports); WebKit mobile-Safari leg PASS.
- ✅ P2P core: remote-hit + direct `webrtc` + `hop=yes exactly-once +21.9s`; prod-Kubo mesh/HTTPS/WSS-only legs PASS; Bitswap strict; publics 2/2.
- ✅ Cross-host reciprocal pair #9 (both rostered ≤15.2s, direct `webrtc` both legs, 52 blocks, errors=0); `verify-published`==HEAD + delegated routing OK; no js-libp2p patches.
- ⚠️ Mobile yaw suite (10), scoreboard baseline (4), Safari<16 mount, spawn-near radius (escalated), tank silhouette, ping caret — see defects.

## Prioritized Fixes for the Builder
1. **Lane 1 (unblock mobile proof; 3rd audit):** repair the 10 spawn-yaw preconditions to the shipped `-π/4` heading (derive from `__tank2tankPlayerPose`/camera basis or calibrate-turn first). Full `mobile-touch.spec.ts` green before claiming mobile controls verified.
2. **Lane 1 (scoreboard contract):** decide pen-target scoreboard visibility (recommended: hide while sandbox meshes unmounted); update busy/twin baselines; both specs green solo at 390×844 and 844×390.
3. **Lane 0/1 (boot compat; 3rd audit):** bisect `b1c3194..7998275` for the unguarded deleted-API use breaking Safari <16 mount (check `Object.fromEntries` at `GameScene.tsx:294` first); shim at choke point + unit pin; `-g "Safari <16"` solo green.
4. **Lane 0 (spawn-near):** make ring placement consume an atomic RTT+pose snapshot; if residual variance is inherent, derive bounds from measured distribution. Spec must pass solo AND in batch.
5. **Lane 1 (human #1 visual):** tank silhouette read at spawn framing — visibly taller corner wheels inside continuous track, legible thick barrel/mantlet in pose. Judge vs `arena-view.jpg` same-pose.
6. **Lane 0 (nits/holds):** pin `@libp2p/ping` exactly; catch target-closed / exit-on-ever-rostered in `cross-host-probe.mjs`; keep S2 sharding opt-in until its measured gate passes; prod relay diff only with human approval + per-IP/ASN caps.

## Human Requests
- **Lane 1:** repair the mobile direction tests for the `-π/4` spawn heading and prove screen-relative driving at that heading (currently zero coverage — suite aborts at its precondition, 3rd consecutive audit).
- **Lane 1:** settle the pen-target scoreboard contract and repair the 4 busy/twin specs (baseline is 5 rows since `2bbfba5`, tests assume 3).
- **Lane 0/1:** fix the Safari <16 boot regression (canvas never mounts; was green at `b1c3194`, now 3 audits red) — check the new sandbox `Object.fromEntries` first.
- **Lane 0:** fix spawn-near ring placement (fails both bounds across runs now: `4.66 < 5` batch, `14.43 > 14` solo) — atomic RTT+pose snapshot or measured bounds.
- **Lane 1:** finish the tank-silhouette read (taller corner wheels, legible barrel in spawn pose) per the standing human directive.
- **Lane 0:** pin `@libp2p/ping` exactly; make `cross-host-probe.mjs` exit on ever-rostered; keep S2/s1-prod-diff gated on human approval + caps.
- **Host/Kubo watcher:** make AutoNAT Public + `/hop` config-durable across restarts (effective again this run — `hop=yes exactly-once +21.9s` — still incidental).
- **Human (CDN):** Cloudflare Pages project + secrets if wanted; workflow inert until then.
- **Infra (runner):** warm hyrulecastle slot `node_modules` (serial `npm ci`) before parallelising — cold slots die `ERR_MODULE_NOT_FOUND @playwright/test`.
