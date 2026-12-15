# QA Report — Tank2Tank @ `2a633d5`

- **Tested Commit:** `2a633d5a8e330fbc829130a8a428f1e60edb3fbc` (merge of Lane-0 `2c8db46` AbortSignal.reason shim onto prior QA commit; delta vs `e677036` = `2c8db46` + prior QA report). Branch `t3/8c03903b`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-8c03903b-8c5a3353efb67bab`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-2a633-main`/`qa-2a633-visual`/`qa-2a633-visual2`/`qa-2a633-p2p`/`qa-2a633-xhost`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online, load ~6 under parallel QA — see BUG-QA2A633-1 load sensitivity).
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `2a633d5`, CID `bafybeibrh5ety3tu67zzfrpzh44u42ocdskewk7wdnwpzy6gr77tf32xwa`. `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeibrh…32xwa` → **OK**; `node scripts/verify-published.mjs --url https://skyloft.tailb6874b.ts.net:8451/bootstrap.json --commit 2a633d5` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `/hop` + `/stop` present at audit; gateway `:8181/ipfs/<CID>/` HTTP 200.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up never referenced).
- **Screenshots (committed):** `latest-2a633d5.png` (= `latest.png` from failing smoke frame on hyrulecastle: blue tank respawned at spawn pocket, white diamond grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill feed, HP 100/100), `fps-2a633d5.png` (fps-probe 1280×720 pulled from hyrulecastle).

## Verdict: **PARTIAL**

Networking/IPFS/cross-host/bitswap, mobile, combat and the new `AbortSignal.prototype.reason` shim (unit + Safari<16 E2E legs inside the 42/42 prod batch) are green. The sole blocker is the carried-over respawn-heading defect (prior BUG-QAE677-1, renumbered below): `smoke.spec.ts` fails in batch runs under parallel-slot load (err ≈ π/2, and 2.94 rad in one main-slot run) yet passes solo — intermittent, not deterministic at this commit, but still load-reproducible and code-rooted in `getHullYaw` reading the juice-group world quaternion instead of the Rapier body. Delta `e677036..2a633d5` (Lane-0 shim only, no Lane-1 change) does not touch this path, so no regression in this delta; the defect is simply still open.

### vs prior audit (`e677036` PARTIAL)
- Unit 528→**530** (+2 AbortSignal.reason pins). Build/lint clean; chunk-size >500kB warnings only.
- BUG-QAD0-2 publish hygiene **holds**: live bootstrap names `2a633d5` + brief CID, both verifiers OK.
- Prior smoke: deterministic 3/3 FAIL at `e677036` → at `2a633d5` **batch FAIL / solo PASS** (2 batch fails received 1.571 and 2.939; 1 solo pass). Improvement is timing/load luck, not a fix — the pose-surface split is unchanged in code.
- Cross-host symmetry **holds** again (below).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa-2a633-main`/`-p2p`/`-visual`: `tsc -b && vite build` ✓ (1760 modules), `eslint .` clean. (Nix devshell via runner `devshell-fast.env`; skyloft `nix develop` also used for cross-host sky leg.) |
| Unit tests | ✅ PASS | **530/530** (11 files) hyrulecastle slot `qa-2a633-main`. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-2a633d5.png` vs ref: elevated-iso white diamond-grid floor, rounded cream/light-grey maze walls, soft studio shadows, saturated-blue rounded tank with charcoal treads + pale road wheels, domed turret, circular radar, pill HUD. Nit (P3): walls cream/chunkier than ref slim grey slabs; HUD denser (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 530; identical spawn geometry across legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in committed frames. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS in main slot (hit→kill→respawn vs dummy). |
| Smoke (respawn heading) | ⚠️ FAIL in batch / PASS solo (P1) | `tests/smoke.spec.ts`: main slot FAIL (err 2.939 rad, 10s poll, `:735`), visual-slot batch FAIL (err 1.571), solo slot **PASS** (mouse-slew 917ms, heading entered 0.6 band). See BUG-QA2A633-1. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.7,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` 30/30 inside 42/42 p2p-slot batch on hyrulecastle (incl. floating sticks, HUD occlusion, bug34 hint legs). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeibrh…32xwa/` loads (cross-host legs joined there); `:8181` HTTP 200; `verify-pin` + `verify-published` **OK** for `2a633d5`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in 42/42 batch (`TANK2TANK_REQUIRE_KUBO=1`): B seeded from A, gateway cut (`blocksServed>0` asserted; count not printed). Cross-host: castle pill served 18 blocks, sky fetched 30 in overlap window. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS: both-online +3.3s, mesh+roster+BUG-28 agreement +3.4s, generic-fire +5.4s, remote-hit asserts, direct `webrtc`, `hop=yes` late-start exactly-once +49.2s. |
| Same-host P2P (prod Kubo) | ✅ PASS (strict) | `prod-kubo.spec.ts` 10/10 in 42/42 with `TANK2TANK_REQUIRE_HOP=1`: mesh, HTTPS, WSS-only `:8453`, Safari-class, RTC-less, WebKit, Safari<16 (incl. new `AbortSignal.reason` leg), hung-IDB legs all online zero-error. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (symmetric in overlap) | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID, names `QACastle2a633`/`QASky2a633`, 120s hold: castle rostered sky +21.8s via `webtransport,circuit-relay`, held to +122s `errors=0` FINAL rostered=true EXIT 0 (served 18). Sky rostered castle +16.1s, upgraded to direct `webrtc` by +34.5s, held through +123s overlapping (fetched 30), `errors=0`; its FINAL at +129s rostered=false only because castle's window ended first and sky's board then rolled to other live peers (probe artefact, as in prior audit) EXIT 1. Both dialled same Kubo relay. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry in both cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`). Delta `2c8db46` is a bounded, capability-gated `AbortSignal.reason` getter+`abort()`-recording shim at the one pre-`createLibp2p` choke point (native = strict no-op) — correct upstream-usage pattern, not a js-libp2p patch. Standing nit: `getHullYaw` reads juice-group world quat instead of Rapier `rb.rotation()` (`Tank.tsx:110-116`) — BUG-QA2A633-1's likely fix site. `FaultTolerance.NO_FATAL` present on both `createLibp2p` calls (unit-pinned). |

Sub-agent evidence (parallel probes, this audit): [QA visual smoke fps probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Add4968af-6ad9-42a1-9b92-d0b159dc618f%3Adelegate-task%3A31283505-f786-403e-a793-cdbbf075a94c), [QA p2p prod-kubo bitswap probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Add4968af-6ad9-42a1-9b92-d0b159dc618f%3Adelegate-task%3Aa542016f-ce98-439f-995d-bcd221b51f23).

## Defects (exact repro, prioritized)

### BUG-QA2A633-1 (P1) — respawn heading intermittent: batch FAIL / solo PASS (carried BUG-QAE677-1)
```bash
# Batch (parallel slots, hyrulecastle load ~6):
TANK2TANK_SLOT=qa-2a633-main /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npm run lint && npm run test -- --run && npx playwright test tests/combat-loop.spec.ts tests/smoke.spec.ts'
# → combat PASS; smoke FAIL: [mouse-slew] 180deg swing in 915ms
#   Expected: < 0.6  Received: 2.9389255547520152  (Timeout 10000ms, smoke.spec.ts:735)
# Second batch fail (qa-2a633-visual, smoke+fps): Received: 1.571197887459388
# Solo (qa-2a633-visual2, build + smoke only): 1 passed (47.4s), mouse-slew 917ms
```
Code-read at `2a633d5` unchanged from prior audit: `getHullYaw()` (`src/components/game/Tank.tsx:110-116`) derives yaw from `juiceGroupRef.getWorldQuaternion(_q)`, while the `useFrame` juice step in the same file reads the Rapier body correctly. Consumers (pose surface, camera follow, minimap, fire origin) can therefore lag the body after respawn under load. Fix: read yaw from `rigidBodyRef.current.rotation()` (mirror the juice step), keep the strict 0.6 band + 10s poll, restore a body-vs-pose readback regression pin. Do not loosen the assert into a pass-through; do not claim fixed on a single solo pass — require batch ×2 + solo ×2 on hyrulecastle.

### Nit (P3 visuals, carried)
Walls read cream-white/chunkier than the reference's slim light-grey slabs; HUD denser than ref (required diagnostics — accepted).

## Prioritized Fixes for the Builder
1. **Close BUG-QA2A633-1 (P1, blocks PASS):** `getHullYaw` from Rapier body rotation; proof = smoke solo ×2 + full batch (smoke+mobile+fps+combat) ×2 on hyrulecastle RTX 2060, ideally without concurrent builder/QA slots (load-sensitive).
2. **Keep (regression-guard):** AbortSignal.reason shim + Safari<16 legs (proven in 42/42); hung-IDB deadline; flap-proof hop verdict (strict leg green); `FaultTolerance.NO_FATAL`; publish gate (`verify-published` names `2a633d5` — keep it that way); symmetric cross-host method (judge by overlap window + `errors=0`; shorter leg's FINAL=false after the longer exits is a probe artefact).
3. **Visual nit (only if a Lane-1 slice is open anyway):** slim/grey wall slabs toward ref; no cosmetic-only slice per human directive.

## Human Requests
- **Respawn-heading owner:** Lane 1 to fix BUG-QA2A633-1 (pose surface vs Rapier body). No host change needed; re-audit will re-run smoke solo+batch.
- **Kubo watcher (no code change):** Kubo AutoNAT/`/hop` stayed live and strict hop leg passed — keep it that way across restarts; re-probe `ipfs id` after any Kubo/host restart.
- **Runner hygiene:** parallel QA slots drove hyrulecastle load to ~6 and the heading leg is load-sensitive — run heading proof legs in isolated slots where possible.
- **Publish gate:** already satisfied at `2a633d5` (live bootstrap == tested commit/CID, both verifiers OK) — no action; keep running `verify-published.mjs` after every republish.
