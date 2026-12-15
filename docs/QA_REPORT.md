# QA Report — Tank2Tank @ `96672e0`

- **Tested Commit:** `96672e02e1fe9c95f8450511c6b57e9beb2111cc` — merge `96672e0` on `1ea85c5` (BUG-QAE230-1 respawn ref-first claim + touch epoch) + `3300c70` (dag-pb lazy decode deadline) + `656b7e9` (camera elevation 44°→31°). Delta since prior audit `82d815a` also `41f1074` (upgrade-dial deadline), `ff22d5c` (throwing-transport-factory guard), `6a318a9` (peerStore.get deadline). Branch `t3/968a5b5a`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-968a5b5a-bfa40501a7465ed5` (protected via `/tmp/tank2tank-qa-wt.txt`, first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-966-visual2`, `qa-966-smoke{2,3}`, `qa-966-p2p`, `qa-966-xhost`; **`skyloft`** (`flock -w 600 /tmp/tank2tank-browser.lock` + `nix develop` + `npm ci`) for sky leg of cross-host + pin/published gates. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start.
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `96672e0`, CID `bafybeiaykg5gmu3x6d4aohx44obhrhgahtwfyyd5w4czyiozxkcmomnhvq`. `verify-published --commit 96672e0` → **OK**; `verify-pin --gateway …:8452 <CID>` → **OK**; Kubo `pin/ls` shows CID. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, **`/hop` absent** (only `/stop`) at every probe this run (4th consecutive audit).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `fps-96672e0.png` + `fps-96672e0-mobile.png` (fresh hyrulecastle fps-probe frames), `latest-96672e0.png` (smoke respawn-capture frame, mid-smoke), `latest-failure-96672e0.png` (smoke failure frame — HUD only, tank fallen through floor). Reverted runner-synced churn on older shared names; canonical `latest.png` left absent (smoke never reaches its final write on failure) — see BUG-QA966-1.

## Verdict: **PARTIAL**

Net/IPFS core is strong and partly improved: Bitswap seeding proven, same-host P2P solo PASS with direct WebRTC + hop=yes (local relay), cross-host simultaneous roster both ways, pin/published gates OK, 59.9 fps p95 16.8 ms desktop+mobile, mobile 30/30, combat PASS, zero page errors in every passing leg. Two defects keep it PARTIAL: **(1) smoke respawn STILL fails — now 0/2 solo at `96672e0` with a NEW, worse signature: the respawned body falls to y≈−162 with yaw≈π (teleport discarded, falls through floor). The `1ea85c5` ref-first claim fixed the π/2 re-teleport stomp but did not fix — and may have exposed — the kinematic-ghost discard; BUG-QAE230-1/82D-1 recurs in aggravated form. (2) Kubo `/hop` still absent — strict prod-hop leg unproven (4th audit).** Visuals improved with the 31° camera (upright slab faces, round wheels) but walls still read cream/warm and thick vs the reference's slim grey slabs.

### vs prior audit (`82d815a` PARTIAL)
- Unit 559→**566**. Build/lint clean. FPS target holds (59.9 fps, p95 16.8 ms both viewports). p2p batch clean this run (no alignErr flake; shot 1, `alignErr=0.025`).
- BUG-QA82D-1 (smoke respawn 0/2 @82d815a) → **STILL FAILING 0/2 solo @96672e0**, signature changed: heading err π/2 → body at `(0,−162,0)` yaw≈±π. `1ea85c5` claims PASS ×2 solo in its commit note, but QA full-smoke (kill via dummy-kill at distance, after all prior phases) fails deterministically 2/2 solo here. Lane 1's own note concedes minimal probes pass pre-fix-shape and full-smoke needs preceding phases — QA acceptance leg (×5 full smoke) is red.
- BUG-QA82D-2 (`/hop` flap) → **STILL ABSENT** (4th audit). Mesh via Kubo works; direct-WebRTC-through-prod-Kubo upgrade remains unproven in prod topology.
- Camera 31° (`656b7e9`) → **visible improvement**: slab side faces stand upright, wheels read round (see Visuals).
- Deadline chain extended (`3300c70` dag-pb, `6a318a9` peerStore, `41f1074` upgrade-dial, `ff22d5c` transport-factory): no boot/CONNECTING strands in any leg; unit-pinned.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots build 7.4–20.3s (1760 modules, chunk-size warnings only) + lint clean; **skyloft** `nix develop` shell OK (node 24.22.3, chromium-1248). |
| Unit tests | ✅ PASS | **566/566** (11 files) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `fps-96672e0.png`: 31° elevated iso, white fine grid diamonds, upright grey slab walls with visible side faces + soft shadows, saturated-blue rounded tank (domed turret, charcoal treads, wheels), circular radar, pill HUD. Nits: walls still slightly cream/warm and thicker than reference slabs; mobile name+P2P pills still truncate at 390px (nothing occludes radar/HP). Zero console/page errors all legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 566; identical spawn geometry across legs/peers (shared-seed determinism). |
| Minimap / radar | ✅ PASS | Circular radar walls+heading+blips desktop+mobile; remote blips via roster in P2P/cross-host legs. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS 36.6s (hit→kill→respawn vs dummy) in batch; p2p remote-hit PASS (below). Note combat-loop respawn ≠ smoke respawn path (dummy kill) — do not conflate. |
| Smoke (respawn cycle) | ❌ FAIL 0/2 solo | See BUG-QA966-1. Batch + solo both: heading never in tolerance; final pose `bodyPos.y≈−162`, `hullYaw≈±π`. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n=480, median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5}`, mobile driving identical. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **30/30** in batch (screen-relative + floating sticks, FIRE-only, HUD non-overlap, rotate, aim-hold). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiaykg5…hvq/` 200; `verify-pin` + `verify-published` OK (header). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS 22.4s strict: A fetched DAG from Kubo gateway, B `abortedBlocks>0` (gateway-cut), B seeded from A alone, A `blocksServed>0` (status field 8), zero console errors both peers. Cross-host legs: 50 blocks fetched (status field `:50`). |
| Same-host P2P (local relay) | ✅ PASS first run | `p2p.spec.ts` 29.8s: both-online +4.6s, mesh+roster+BUG-28 +4.6s, generic-fire +6.7s, avenue +16.8s, remote-hit shot 1 `alignErr=0.025`, exactly `SHELL_DAMAGE=34`, **direct webrtc + hop=yes late-start exactly-once +29.4s** (local relay advertises `/hop`). No alignErr flake this run (BUG-QA82D-3 not reproduced). |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (strict hop unproven) | Kubo `/hop` absent at all probes, so strict `REQUIRE_HOP=1` leg correctly not run. Prod mesh proven via cross-host + bitswap legs (`online:1:webtransport`, roster both ways). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID (:8452), `QASky966a` (sky, flock, 170s hold) + `QACastle966a` (castle slot qa-966-xhost, 150s hold), callsigns matched this time: **castle rostered sky +8.2s** (`remote=2`, 50 blocks), held roster ~115s; **sky rostered castle +66.2s**, FINAL `rostered=true`, `online:1:webtransport`, **errors=0 both**. Castle LOST sky +123.5s coincides with sky probe ending (+175s on its own clock started earlier) — peer-exit, not a flap. Transient co-players (FPS Probe/Phone, Safari*/WebKit* names) are other lanes' live probes on the same public arena — expected, not contamination of the roster assertions. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + BUG-28 agreement in p2p PASS + identical spawn geometry both cross-host legs. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/`overrides`/caret network pins/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`). New deadline wrappers are bounded app-side races around upstream APIs with source-guard unit tests — correct pattern, not a js-libp2p patch. |

Sub-agent evidence: [QA 966 p2p/ipfs/bitswap](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Ae4f038cb-7dc7-40c3-802c-e052f96ce66d%3Adelegate-task%3A5a6dd9d0-a79d-4da5-8dc3-caacec3c3635) (p2p 29.8s direct-webrtc hop=yes local, bitswap 22.4s PASS, hop absent, pins OK). Visual/smoke sub-probe (slot qa-966-visual) was superseded by QA-owner direct runs (slots qa-966-visual2/smoke3) after it ran long without returning — its screenshots discarded to avoid collisions. Cross-host pair + pin/published + sky build env by QA owner.

## Defects (exact repro, prioritized)

### BUG-QA966-1 (P0) — smoke respawn: body falls through floor to y≈−162, yaw≈π — teleport/rotation discarded (aggravated recurrence of BUG-QAE230-1/82D-1)
```bash
TANK2TANK_SLOT=qa-966-visual2 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts --reporter=list'
# batch: ✘ smoke.spec.ts:744 respawn heading never entered tolerance;
#   last pose={"x":0,"z":0,"hullYaw":-3.1409,"bodyPos":{"x":0,"y":-162.19,"z":0}}
TANK2TANK_SLOT=qa-966-smoke3 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/smoke.spec.ts --reporter=list'
# solo (null fleet load): ✘ identical — hullYaw=3.1412, bodyPos.y=-162.67
# (mouse-slew 180° in 919ms PASSED before the kill leg; one earlier solo
#  attempt hit a webServer 60s timeout on a cold slot — infra, reran clean)
```
Signature analysis (QA, source-read): final pose is at spawn x/z but y≈−162 (free-fall for ~5.7s at g≈9.8 ⇒ ~52s? no — y=−162 ≈ 5.7s of fall from rest at 9.8·t²/2 ⇒ t≈5.7s… consistent with body made Dynamic at y≈0.5 with **no floor collider registered / gravity on a ghost**, falling for the remainder of the 10s poll+kill window) and yaw≈π (hull flipped, err π vs expected π/2). `GameScene.respawn()` (`src/components/GameScene.tsx:494-546`) now claims ref-first, then `setBodyType(0)` + `setGravityScale(1)` + `setTranslation(spawn)` + `setRotation(hullYawQuaternion(spawnClearHeading))`. Suspects, in order: (a) Tank's dead→alive `useFrame` leg and `respawn()` now race in the OTHER order — ref-claim commits `alive=true` synchronously, Tank un-parks and writes its own transform/yaw (yaw 0 → quat π?) while `respawn()`'s writes land on a body the stepper has already re-owned; dual-writer still open structurally (Lane 1's own note flags it). (b) `setBodyType(0,true)` on a kinematic-parked body does not take effect until next step, so `setTranslation/setRotation` in the same tick land on the kinematic ghost and are discarded (the exact BUG-QAE677-1 mechanism the comment claims to fix by ordering — ordering alone doesn't flush the stepper). (c) Spawn-heading quat maps to yaw π not π/2 (convention) — but that alone wouldn't move y to −162; the fall is the primary defect, yaw secondary. Fix: single authoritative writer — do the teleport+heading in ONE leg (Tank dead→alive OR respawn(), not both), flush/step or `setBodyType` a frame before teleporting, and re-assert `setTranslation` after the body is Dynamic (verify `bodyPos.y` in-test). Add the N=10 full-smoke respawn stress QA asked for twice (heading + `bodyPos.y` band + stillness); minimal parked-kill probes are proven non-representative — use the full smoke kill leg. Proof: smoke solo ×5 green on hyrulecastle. Evidence: `latest-96672e0.png`/`latest-failure-96672e0.png` (rendered tank mesh gone/fallen — HUD + dummies only).

### BUG-QA82D-2 (P1 host, GAP-1 recurrence ×4 audits) — Kubo advertises no `/hop`
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # Protocols: only /libp2p/circuit/relay/0.2.0/stop (all probes this run)
```
App-side correct (local-relay hop=yes exactly-once; browsers wait on reservation). Host AutoNAT still flapping Private↔Public. Restore AutoNAT public + hop advertisement durably, re-probe `ipfs id` before strict legs. Until then direct browser↔browser WebRTC through prod Kubo unproven (mesh via Kubo gossipsub/WebTransport works — cross-host + bitswap legs).

### Nit (P3) — smoke failure leaves no canonical `latest.png`
`latest.png` is only written at the very end of smoke.spec.ts; on respawn failure only the pre-assert capture (now `latest-96672e0.png`) exists, and QA had to copy it forward. Write the failure capture to `latest.png` too (or in a finally). Also cold-slot webServer 60s timeout hit once (qa-966-smoke2) — pre-build in the slot or raise webServer timeout.

### Nit (P3) — mobile HUD pill truncation @390×844 (carried)
Name pill + P2P pill clip at portrait width; radar/HP/sticks unaffected. Ellipsize/wrap or shrink pills below 420px.

## Cleared / holding since `82d815a`
- ✅ FPS: 59.9 fps p95 16.8 ms desktop+mobile driving (held).
- ✅ p2p alignErr flake (BUG-QA82D-3): not reproduced — shot 1 clean first run.
- ✅ Deadline chain extended (dag-pb/peerStore/upgrade-dial/transport-factory): no boot/CONNECTING strands in any leg.
- ✅ Publish hygiene: live bootstrap == `96672e0`/CID above, both verifiers OK.
- ✅ Camera 31°: upright slab faces + round wheels vs reference (visual improvement).
- ❌ Respawn: ref-first claim did NOT hold in full smoke (0/2 solo, worse signature — see BUG-QA966-1). Acceptance (×5 full smoke) still red; this remains the top blocker.

## Prioritized Fixes for the Builder
1. **BUG-QA966-1 (P0):** single-authoritative respawn transform (kill the dual-writer; flush body-type switch before teleport; assert `bodyPos.y`), N=10 full-smoke respawn stress. Blocks PASS outright.
2. **BUG-QA82D-2 (P1 host):** durable Kubo AutoNAT Public + `/hop`; keep strict-hop leg in every audit.
3. **Keep (regression-guard):** deadline chain; fps asserts ≥55/≤20ms in-spec; publish gate (`verify-published` == HEAD); mobile 30/30; p2p first-run clean.
4. **Visual nit (P3):** mobile pill truncation; walls slightly warm/thick vs reference — opportunistic only, do not regress FPS/respawn.

## Human Requests
- **Lane 1:** BUG-QA966-1 respawn single-writer + stepper flush (body falls to y≈−162 — check kinematic→dynamic discard in `GameScene.respawn` vs Tank dead→alive leg ordering); smoke `latest.png` on failure; mobile pill truncation.
- **Lane 0:** nothing net-side (deadline chain holding; dag-pb/peerStore guards verified by unit). No code change needed for hop (host-side).
- **Host/Kubo watcher:** AutoNAT `/hop` absent for fourth consecutive audit — make AutoNAT public durable and re-probe `ipfs id` Protocols before next strict run.
