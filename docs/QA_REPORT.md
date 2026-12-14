# QA Report — Tank2Tank @ `4cf8f10`

- **Tested Commit:** `4cf8f107099ed9987a2f512b8fb337c5cdae5014` (branch `t3/afb9d9cb`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-afb9d9cb-a84ea49b490549f5`)
- **Headline change under test:** `221511b` mobile-controls rewrite (screen-relative floating drive stick, FIRE-button-only, 300°/s touch turret) + `4cf8f10` floating-zone occlusion fix (176/148px `floatZonePx`).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-build4cf`/`qa-visual4cf`/`qa-p2p4cf`/`qa-xcastle`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`) for smoke re-run + skyloft half of cross-host. `hyrulecastle` SSH probe OK at start.
- **Pinned CID tested:** `bafybeif3cws36agciz2zvsargjyibyooahgde6tgadu74wyr6inscscpaa` — Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`; `:8451/bootstrap.json` advertises commit `4cf8f10` + this CID; pin present (`pin/ls` grep=1); fresh-build `index-D6KpuAYz.js` 455,100 B matches pinned asset name+size.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshots:** `docs/screenshots/latest-4cf8f10.png` (skyloft smoke, parent-inspected vs reference).

## Verdict: **PARTIAL**

**Cross-host `skyloft`↔`hyrulecastle` P2P is now proven live** (both peers `remote=1`, zero errors, via HTTPS gateway CID) — the one cell skipped last run. IPFS Bitswap seeding re-proven. Mobile 4/4 pass.

Why PARTIAL, not PASS — two real defects, both deterministic:

1. **BUG-29 (P0/P1, NEW regression): keyboard drive direction is broken after the mobile rewrite.** `_forwardDir` is mutated to the *world* forward at `useTankControls.ts:119`, then the W/S/touch impulses at `:125/:143/:148` apply the hull quaternion **again** (`_impulse.copy(_forwardDir).applyQuaternion(_worldQuat)`) — double rotation. At spawn this was harmless-ish (smoke only asserts travel magnitude), but `combat-loop.spec.ts` fails deterministically on **both hosts** (2/2 hyrulecastle incl. isolated re-run, 1/1 skyloft): tank faces east (yaw≈π/2) and drives south instead of east (`pose={x:0.96,z:10.43}` / `{x:-1.75,z:11.13}`, dummy px x≈1397–1536 off-screen). Introduced in `221511b` (diff vs `7138a09` verified: pre-change `_forwardDir` stayed local `(0,0,-1)`). Fix is one line — keep a separate world-forward vector for the stick projection, or stop pre-rotating `_forwardDir` — plus a direction assert (W travel must be along hull forward), because smoke's magnitude-only check let this ship.
2. **GAP-1 now asserted and FAILING (prod-Kubo direct WebRTC):** new `prod-kubo.spec.ts` GAP-1 poll (120s) timed out **2/2** (parallel + isolated rerun on hyrulecastle): both peers mesh `remote=1` via WebTransport-to-Kubo, but neither ever upgrades to direct `webrtc` and the captured upgrade trace is *empty* (`upgradeA= upgradeB=`) — i.e. no `[netClient] upgrade dial` line ever fires on the prod path, suggesting the upgrade attempts bail before dialing (empty target-addr list / claim-gate) when the only Kubo conn is WebTransport. Local-relay `p2p.spec` still proves direct upgrade works in principle. Prod gameplay currently rides Kubo/gossip relay only.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Build + lint (`npm run build && npm run lint`) | ✅ PASS | hyrulecastle slot `qa-build4cf`, exit 0; `base:'./'` preserved; chunk-size warning only (rapier/vendor-libp2p). |
| Unit tests | ✅ PASS | **215/215** (9 files; constants 89, netClient 56, ipfsSeed 28, maze 7, combat 7, protocol 8, peerId 8, remoteWorld 5, bitswapProbe 7). |
| Smoke E2E + visuals | ✅ PASS w/ flake (see BUG-30) | skyloft: 1 passed (2.2m) incl. `latest-4cf8f10.png`. hyrulecastle GPU: failed 2/2 at `smoke.spec.ts:52` “p2p pill has no box” (after `ipfs-status` visible assert passed at :42) — host-specific, see BUG-30. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS | Screenshot inspected side-by-side: 45° diagonal iso view, white floor with fine light-gray diagonal grid, thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank/turret with dark barrel, pale road-wheel discs + treads discernible, tread marks, circular radar right, pill HUDs (name/scoreboard/P2P+IPFS/HP/reload/hint), remote/dummy nameplates. Nits unchanged from prior QA: tank ~8–10% frame height (deliberate per directive), wall corners read squarer than ref, minimap walls pale. |
| Mobile (390×844 + landscape + rotate + entry) | ✅ PASS | hyrulecastle **4/4** (`mobile-touch.spec.ts`), zero errors, incl. new while-held occlusion + float-zone clear asserts. Floating sticks/FIRE ≥96px per directive. |
| Combat loop (hit→kill→respawn) | ❌ **FAIL (BUG-29)** | `combat-loop.spec.ts:161` dummy never on-screen, deterministic on hyrulecastle (×2) and skyloft (×1). Root cause in drive math above — not a timing flake (final yaw correct π/2, position went south). Local shell firing itself proven by smoke (shell seen, sun-rig follow, blur/pagehide/pageshow/death latch phases all pass on skyloft). |
| Infinite maze | ✅ PASS | 7/7 maze unit tests; deterministic shared-seed generation; screenshots/p2p peers in same walled arena. Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading wedge + blips visible in smoke + cross-host runs. Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` 200, `:8452` HTTPS 200, in-CID `bootstrap.json` 200; `:8453` WS upgrade → `101 Switching Protocols /multistream/1.0.0` (plain-GET 404 normal). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` passed in p2p slot (5/6 slot result; sole failure was GAP-1): B seeded from A with gateway cut, A `blocksServed>0`. Cross-host run also: fetched 17 (skyloft) / 50 (hyrulecastle) blocks, `seeded=1`. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` passed (direct `webrtc` upgrade via test relay). |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL | Mesh `remote=1` both ways ✅ (WS + HTTPS-WebTransport + `:8453`-only + BUG-13 zero-console all passed in slot). **Direct browser↔browser `webrtc` through prod Kubo ❌** — GAP-1 poll timeout ×2 (BUG-31). HTTPS BUG-28 trace poll passed this run. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS (new)** | Simultaneous peers on HTTPS CID gateway `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeif…/`: skyloft peer `online:1:webtransport:…:1:1:1:1:0:17 remote=1 errs=[]`; hyrulecastle peer `online:1:webtransport:…:1:1:1:1:0:50 remote=1 errs=[]`. Both saw each other ≥1. Direct-webrtc leg not observed cross-host either (same GAP-1 class). |
| Maze agreement between peers | ✅ by construction + mesh | Shared-seed determinism (unit) + both cross-host peers render same arena; no pixel-diff assert. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/fork patches; exact pins (`helia 7.2.1`, `@helia/bitswap 4.0.22`, `libp2p 3.5.6`); zero `TODO/FIXME/HACK/as any/@ts-ignore` in `src/` (grep clean). Standing nit: private taps in `ipfsSeed.ts` (`_updateSentStats` wrap :122-130 etc.), feature-detected/fail-open/unit-tested — silent no-op risk remains only on upstream rename at pin bump. `:8453` now restored in all three bootstrap sources + client reads `tailscaleWssMultiaddr` (prior BUG-24 closed; `:8451` field agrees). |

## Defects (exact repro, prioritized)

### BUG-29 (P0, NEW) — keyboard/touch drive impulse double-rotates hull quaternion; tank drives ~2×yaw instead of forward
```bash
/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/combat-loop.spec.ts'
# hyrulecastle (x2, incl. isolated): dummy never came on-screen;
#   px={"x":1536.5,"y":662.3} pose={"x":-1.75,"z":11.13,"hullYaw":2.358}
# skyloft (flock): same assert, pose={"x":-0.09,"z":10.43,"hullYaw":1.571}
grep -n "_forwardDir" src/hooks/useTankControls.ts
# 119: _forwardDir.set(0,0,-1).applyQuaternion(_worldQuat);   // now WORLD forward
# 125/143/148: _impulse.copy(_forwardDir).applyQuaternion(_worldQuat)  // rotated AGAIN
```
Introduced by `221511b` screen-relative stick change (shared `_forwardDir` mutation). Smoke misses it because its drive asserts check travel *magnitude*/sun-rig offset, never direction vs hull yaw. **Fix:** use a dedicated world-forward temp for `screenRelativeDriveAxes` and restore `_forwardDir` to local (0,0,-1) semantics for impulses (or drop the second `applyQuaternion` at all three sites — pick one, audit touch throttle too since :125 has the same double-rotation). Add a smoke/combat direction assert: after turning to yaw θ, W travel · forward(θ) > 0.8·|travel|. Re-run combat-loop on a quiet host slot to confirm.

### BUG-31 (P1, GAP-1 confirmed failing) — no direct WebRTC upgrade through production Kubo; upgrade dials never even log
```bash
/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/prod-kubo.spec.ts -g "production bootstrap"'
# FAIL 120s GAP-1 poll (x2): A/B online:1:webtransport:…:1:1:1:0:0:0 remote=1
# upgradeA= upgradeB=   ← zero '[netClient] upgrade dial' console lines captured
```
Mesh via Kubo WebTransport works; upgrade path (`netClient.ts:694-782`: direct-check → claim attempt/slot → target addrs → dial log) apparently exits before the dial log on prod (peerstore addrs are WebTransport/circuit forms only, or `claimUpgradeAttempt` rate-limit keyed on first-seen). Local-relay path passes, so compare target-addr construction (`upgradeDialTargets`, :730-750) under WebTransport-only bootstrap. **Fix direction:** log the bail reason (targets=0 / claimed / in-flight) at info level, then ensure a `<bootstrap>/p2p-circuit/webrtc/p2p/<peer>` target is built from the WebTransport bootstrap addr; keep the spec strict.

### BUG-30 (P2, host-specific flake) — smoke `p2p-pill` boundingBox null on hyrulecastle GPU only
```bash
# hyrulecastle chromium-gpu: 2/2 FAIL at tests/smoke.spec.ts:52 'p2p pill has no box'
#   (ipfs-status visible + 'IPFS idle' asserts at :42-43 passed moments before)
# skyloft Chromium: PASS (same build/commit)
```
`boundingBox()` returning null for a just-asserted-visible pill suggests a transient detach/re-render (netStatus object churn) racing the box read under GPU load, or zero-size moment. **Fix:** wrap the three `boundingBox()` reads in `expect.poll` (retry until non-null, 30s like the boot asserts) before overlap math — same BUG-10 class already fixed elsewhere in this spec.

## Prioritized Fixes for the Builder
1. **P0 BUG-29:** undo the `_forwardDir` double-rotation (one temp vector); add heading-direction drive assert to smoke; re-run combat-loop green.
2. **P1 BUG-31/GAP-1:** instrument upgrade bail reasons; make prod-Kubo direct-webrtc dial fire; keep 120s spec poll.
3. **P2 BUG-30:** poll `boundingBox()` in smoke instead of single-read assert.
4. **Keep:** bitswap spec, cross-host method (two hosts loading the HTTPS CID gateway — proven this run), mobile 4/4 + float-zone occlusion asserts. Consider committing the cross-host probe as a scripted two-host check so it stops being ad-hoc QA folklore.

## Human Requests
- Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot on skyloft (prod mesh + cross-host depend on it; was live during this audit).
- BUG-29 is a gameplay regression from the mobile rewrite — Lane 1 should land the one-line fix next slice before further cosmetic work (per directive, no micro-nits ahead of mobile/playability).
- (No NixOS changes made or needed by QA; `:8453` discrepancy from prior reports is resolved host+repo side.)
