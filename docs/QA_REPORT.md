# QA Report — Tank2Tank @ `e230c4b`

- **Tested Commit:** `e230c4b6a9cce31fc529c1b51e870acae44f8447` — merge of `61f2108` (node-start deadline: hung `createLibp2p` 45s `NodeStartTimeoutError`, `FaultTolerance.NO_FATAL` both paths) on `1db8ddf`; delta since `13125a3` also includes `1daadec` (kinematic park respawn fix), `b5b6983` (30Hz shadow cap), `2b09bc4` (BUG-QA131-1 tail: 1024px shadow map, fps asserts ≥55/≤20ms), `7ec6519`/`6a1e0c9` (stop deadlines). Branch `t3/cc84d317`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-cc84d317-b524b531505d6928` (protected via `/tmp/tank2tank-qa-wt.txt`, first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-e230-visual`, `qa-e230-p2p`, `qa-e230-xhost`, `qa-e230-smoke{,3,4}`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` + `npm ci`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK all run; hyrulecastle load 7.5 during smoke reruns (concurrent lanes).
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `e230c4b`, CID `bafybeiakrfqgmiuna5oie5lnqe7rvypvrfwvgqmsrqoctpmnt4qgk6objq`. `verify-published --commit e230c4b` → **OK**; `verify-pin --gateway …:8452 <CID>` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `fps-e230c4b.png` + `fps-e230c4b-mobile.png` (fresh hyrulecastle fps-probe frames @e230c4b, copied from `fps-probe-{1280x720,390x844}.png`), `latest-e230c4b.png` (smoke respawn frame captured before heading assert).

## Verdict: **PARTIAL**

Perf target **met** (BUG-QA131-1 cleared: p95 16.7ms desktop+mobile+driving), P2P/IPFS functionally strong (local direct-webrtc+hop, prod mesh both ways, Bitswap `blocksServed>0` gateway-cut, cross-host rostered both ways, zero page errors everywhere). Two defects keep it PARTIAL: **(1) smoke respawn stability regressed/flaky at HEAD — 3/3 solo reruns failed, two different respawn asserts (heading err exactly π/2 and stale-latch phantom travel 21.9u); the kinematic-park fix `1daadec` claimed this class fixed. (2) Kubo `/hop` flap is back: `ipfs id` had no `/hop` at audit start/end-most (one mid-audit probe transiently true), strict `REQUIRE_HOP=1` leg timed out `host-no-hop` GAP-1 — mesh works, direct-webrtc-through-prod-Kubo upgrade unproven this run.**

### vs prior audit (`13125a3` PARTIAL)
- Unit 543→**553** (+deadline family). Build/lint clean.
- BUG-QA131-1 (desktop p95 33.3ms) → **CLEARED**: 59.9fps, p95 16.7ms desktop/mobile/driving; shadow refresh 22/s driving (30Hz cap live).
- BUG-QAB413-4 (`/hop` restored at 13125a3) → **RECURRED**: no `/hop` in `Protocols` at audit start; strict hop leg fail. Host AutoNAT flap, not app code.
- Cross-host roster: symmetric most of 150s hold, `errors=0` both; castle-side transient LOST→re-roster (+77.9s) and final LOST at +133s (FINAL rostered=false) while sky held castle to FINAL — asymmetry note, self-healing gossip class.
- `61f2108` node-start deadline: **no CONNECTING stalls** in any leg (p2p/prod/cross-host); delta regression-free on net side.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots: `tsc -b && vite build` 12.5s ✓ (chunk-size warnings only), `eslint .` clean. Sky leg `nix develop` + `npm ci` ✓. |
| Unit tests | ✅ PASS | **553/553** (11 files) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `fps-e230c4b.png` vs ref: 45° elevated iso, white fine diagonal grid, rounded maze walls, soft shadows (1024px, no harsh aliasing in stills), saturated-blue rounded tank (domed turret, charcoal treads, road wheels), circular radar, pill HUD. Nit P3 unchanged: walls cream/warm + chunkier than ref's slim cool-grey slabs; HUD denser (required diagnostics). Mobile 390×844: sticks+FIRE at rest, radar/HP **not occluded**. Zero console/page errors in all passing specs. |
| Infinite maze | ✅ PASS | Maze unit tests in 553; identical spawn geometry across legs/peers (shared-seed determinism). |
| Minimap / radar | ✅ PASS | Circular radar walls+heading+blips in desktop+mobile frames; remote blips via roster in P2P legs. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS; p2p remote-hit loop PASS; smoke dummy-kill leg reached (fails later at respawn). |
| Smoke (respawn cycle) | ❌ FAIL 3/3 solo | See BUG-QAE230-1. Batch 34/35 (only smoke failed); solo reruns smoke3/smoke4 + owner rerun all fail at respawn asserts. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{median 16.7ms, 59.9fps, p95 16.7ms, n=479, dpr 1.5}`, mobile 390×844 `{16.7ms, 59.9fps, p95 16.7ms}`, driving p95 16.7/p99 16.8, over20=2/478, shadow refreshes 176/8s=22/s. **BUG-QA131-1 cleared.** |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` 30/30 hyrulecastle (screen-relative sticks, floating origins, FIRE-only, HUD non-overlap). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybei…objq/` + `:8181` tunnel; `verify-pin`+`verify-published` OK (exact commands in header notes). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS strict `REQUIRE_KUBO=1` 22.9s: B seeded from A gateway-cut (`abortedBlocks>0`), A `blocksServed>0`, `errsA==errsB==[]`. Cross-host sky pill fetched 43 blocks, castle 50. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` 31.4s: both-online +4.6s, mesh/roster both ways +6.4s, generic-fire +8.5s, avenue +18.1s, remote-hit +20.7s, **direct webrtc + hop=yes late-start exactly-once +30.9s**. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (strict hop fail) | `prod-kubo.spec.ts` 10/11-ish: mesh-through-Kubo both peers `online:1:webtransport`, remote=1 both ways, but strict `REQUIRE_HOP=1` upgrade poll timed out 120s → `host-no-hop` GAP-1, hop=no both (no `/p2p-circuit` listen yet). All other legs PASS: HTTPS mesh, BUG-13 bootstrap.json zero errors, `:8453` WSS-only, Safari-noWT, RTC-less+WT-less, Safari-on-HTTPS, WebKit engine, Safari<16, hung-IDB — each `online` 1.2–5.9s, zero errors. `ipfs id`: `/hop` absent at audit start (transient true mid-audit, absent again after) — host AutoNAT flap. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS w/ flap nit | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID, `QASkyE230`/`QACastleE230`, 150s: castle rostered sky **+7.7s**, LOST +72.9s→re-rostered +77.9s, LOST again +133.0s, FINAL rostered=false (still `online:1:webtransport`, errors=0); sky rostered castle **+38.8s**, LOST +104.2s→re-rostered +110.1s, **FINAL +155.1s rostered=true**, errors=0. Both via Kubo webtransport bootstrap; sky fetched 43 blocks, castle 50. Symmetric for ~125s of the hold. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry both cross-host legs. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`, `@playwright/test ^1.64.0`). `FaultTolerance.NO_FATAL` + `withNodeStartDeadline` are bounded app-side wrappers around upstream APIs (in-time rejections propagate unchanged) — correct pattern, not a js-libp2p patch. |

Sub-agent evidence: [QA e230 visual/build/fps](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Ad062822f-3bba-427d-8617-dcd9c0422040%3Adelegate-task%3Af7e7b8e4-1c54-4c22-9220-97d7c620ff9b) (553 unit, fps 59.9/p95 16.7 all legs, smoke heading fail 1.569 rad); [QA e230 p2p/ipfs/prod](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Ad062822f-3bba-427d-8617-dcd9c0422040%3Adelegate-task%3Acde154a4-7eea-4786-9d31-ee0fd9b) (p2p PASS direct-webrtc, bitswap PASS, strict-hop `host-no-hop` fail, all Safari/WebKit legs PASS). Cross-host + pin/published + `/hop` probes + smoke solo reruns (×3) by QA owner.

## Defects (exact repro, prioritized)

### BUG-QAE230-1 (P1) — smoke respawn cycle unstable at HEAD: heading err = π/2 (2/3 solo) and stale-latch phantom travel (1/3)
```bash
TANK2TANK_SLOT=qa-e230-smoke4 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/smoke.spec.ts --reporter=list'
# run A (visual probe batch + owner rerun): ✘ smoke.spec.ts:735 respawn heading
#   expect err<0.6, Received: 1.5704 rad (~π/2) after 10s poll timeout
# run B (slot qa-e230-smoke3): ✘ smoke.spec.ts:706 Received: 21.89u
#   "respawned tank drove itself on a stale latch" (expected <1.5u in 1.2s window)
# run C (slot qa-e230-smoke4): ✘ same :735, Received: 1.5709 rad
# mouse-slew leg passes each time (180° in ~916ms); tread/dummy legs reached.
```
3/3 solo failures across two distinct respawn asserts = real instability, not a single flake (hyrulecastle load ~7.5 concurrent, but QA@13125a3 batch was 34/34 PASS under similar load). Suspect area: `1daadec` kinematic-park/un-park (`Tank.tsx` dead leg + `GameScene.respawn`) interaction — the exact-π/2 signature is the known pre-death-yaw strand class (BUG-QAE677-1) resurfacing under load; phantom-travel suggests input latch not cleared on some respawn path. Note the pose probe now also exposes `bodyYaw/renderedYaw/bodyQuat` (added in same delta) — use it to bisect whether body or rendered hull strands. Fix: make respawn heading write single-authoritative under the kinematic park (ordering vs stepper), clear drive latch in `respawn()`, add load-stress respawn unit/E2E loop (N=10 respawns assert heading+stillness). Negative control: revert kinematic park → rate should worsen (historical 3/3 @e677036).

### BUG-QAE230-2 (P1 host, GAP-1 recurrence) — Kubo advertises no `/hop`: strict prod hop leg fails `host-no-hop`
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # Protocols lacks /libp2p/circuit/relay/0.2.0/hop (audit start & end; transiently present mid-audit)
TANK2TANK_SLOT=qa-e230-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'export TANK2TANK_REQUIRE_KUBO=1 TANK2TANK_REQUIRE_HOP=1; npx playwright test tests/prod-kubo.spec.ts'
# → both peers online:1:webtransport remote=1 (mesh ✓) but 120s upgrade poll → host-no-hop, hop=no both
```
App-side is correct (local-relay hop=yes exactly-once in same run; browsers wait on reservation). Host AutoNAT flapping Private↔Public. Restore AutoNAT public + relay hop advertisement, then re-probe `ipfs id` before strict legs. Until then direct browser↔browser WebRTC through prod Kubo is unproven (mesh via Kubo gossipsub still works).

### Nit (P3) — cross-host gossip roster flap
Castle leg LOST sky at +72.9s (recovered +77.9s) and +133.0s (FINAL rostered=false, still online/errors=0); sky leg mirrored one flap (+104.2s, recovered). Self-healing; watch on longer holds — if FINAL-false recurs, raise roster prune grace or heartbeat rate.

### Nit (P3 tooling, carried from 13125a3 — now FIXED in tree, noted for completeness)
`scripts/cross-host-probe.mjs` gained the `npm ci` prerequisite note + import guard (observed live: castle slot without node_modules exits 2 with the actionable message). No action.

## Cleared since `13125a3`
- ✅ BUG-QA131-1 desktop p95: 33.3ms → **16.7ms** (1024px shadow + 30Hz cap verified in code+measurement, driving 22 refreshes/s).
- ✅ Node-start deadline (`61f2108`): zero CONNECTING strands across p2p/prod/cross-host legs.
- ✅ Publish hygiene holds: live bootstrap == `e230c4b`/CID above, both verifiers OK.

## Prioritized Fixes for the Builder
1. **BUG-QAE230-1 (P1):** respawn-cycle stability slice — single-authoritative heading write post-kinematic-park, clear input latch on respawn, N-respawn stress assert in smoke (heading err + phantom travel, use `bodyYaw` vs `renderedYaw` probe to localize). Proof: smoke solo ×5 green on hyrulecastle.
2. **BUG-QAE230-2 (P1 host):** restore/stabilize Kubo AutoNAT Public + `/hop` (host watcher); re-probe `ipfs id` then strict `REQUIRE_HOP=1` prod leg to green. Keep hop leg in every audit — it flaps.
3. **Keep (regression-guard):** deadline chain (store→mount→walk→start→stops); fps asserts (≥55/≤20ms) now in-spec — keep. Publish gate (`verify-published` == HEAD).
4. **Visual nit (P3, opportunistic):** slim/grey walls toward reference if touched anyway; do not regress FPS/respawn doing it.

## Human Requests
- **Lane 1:** BUG-QAE230-1 respawn stability (kinematic park × heading/latch); N=10 respawn stress in smoke.
- **Lane 0:** no net code change needed for hop (host-side); keep strict-hop leg un-skipped so GAP-1 stays visible. Optional: castle-side roster FINAL-false flap — extend prune grace if it recurs.
- **Host/Kubo watcher:** AutoNAT `/hop` flapped off again after being restored @13125a3 — make AutoNAT public durable (not just current state) and re-probe `ipfs id` Protocols before the next QA strict run.
