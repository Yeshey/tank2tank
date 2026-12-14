# QA Report — Tank2Tank @ `eb795a2`

- **Tested Commit:** `eb795a29b89032a0d028fcfeb659137c6e75294e` (branch `t3/ad8458c8`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-ad8458c8-dfd39cd6b4470a1b`)
- **Headline changes under test:** `f2392b8` BUG-29 double-rotation drive fix (dedicated `_worldForwardDir`) + smoke heading-direction guard; `9349626` clean-clone reproducibility + smoke pill-box poll hardening (BUG-30); `b4a34ac` salvaged `p2p.spec.ts` remote-hit extension (new closed-loop remote-shell/damage assert, timeout 420s→600s).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-build-eb795`/`qa-visual-eb795`/`qa-p2p-eb795`/`qa-probe-eb795`/`qa-xcastle-eb795`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`) for the skyloft half of cross-host. `hyrulecastle` SSH probe OK (online, RTX 2060 present).
- **Pinned CID tested:** `bafybeidenkmbnkqdyzdtm7ywpjcuuqsvp4k7ds6vweggogye66w36srthe` — Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`; `:8451/bootstrap.json` advertises commit `eb795a2` + this CID; gateway `:8181` and HTTPS `:8452` both 200.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshots:** `docs/screenshots/latest-eb795.png` (= `latest.png`, hyrulecastle smoke), `xhost-sky-eb795.png`, `xhost-castle-eb795.png`.

## Verdict: **PARTIAL**

Everything from the prior audit is fixed or re-proven — BUG-29 (heading), BUG-30 (pill-box poll), both green; cross-host `skyloft`↔`hyrulecastle` P2P proven live again on the `eb795a2` CID; prod-Kubo mesh + `webrtc` upgrade + Bitswap seeding all pass. Two defects keep this from PASS, one newly exposed this run:

1. **BUG-32 (P1, NEW, product): remote hits deal double damage.** A single aimed shot from A landed on B and B's hp went **100 → 32** (68 = 2×`SHELL_DAMAGE` 34), not 66. Root cause is in the victim sim: B's `Shells` pass applies the remote shell against B's *local* fighter target (`applyHit` damages B locally), and the same impact on A also publishes a victim-authoritative `hit` claim which B applies again. The design contract ("only the victim applies, via the claim") is violated by the local-sim leg. Deterministic from code + probe (below).
2. **BUG-33 (P1/P2, test): the salvaged `p2p.spec.ts` remote-hit extension times out (600s) on a quiet host.** 12 aimed shots, `hpB` never dropped, test killed at `poseA` evaluate (`p2p.spec.ts:296`). An instrumented clone of the flow with a longer turret dwell (2.0s vs 1.2s+0.8s) hits on shot #1 — so the app's fire/hit legs work; the spec's aim loop is too marginal under load (turret slews at π/2 rad/s; a near-180° re-aim needs the full dwell, and the spec re-reads the projection but moves the mouse only twice per shot). Note the spec as written would *also* fail its `hp === 66` assert once it connects — that's BUG-32, not a test bug. Fix the spec dwell/loop (poll turret alignment instead of fixed waits) and, after BUG-32 is fixed, the exact-66 assert becomes the regression guard.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Build + lint (`npm run build && npm run lint`) | ✅ PASS | hyrulecastle slot `qa-build-eb795`, exit 0. |
| Unit tests | ✅ PASS | **215/215** (9 files), 1.85s on hyrulecastle. |
| Smoke E2E + visuals | ✅ PASS | hyrulecastle `smoke.spec.ts` passed (29.5s) incl. new heading-direction guard; BUG-30 pill-box flake did not recur (poll hardening in `9349626`). Zero uncaught page errors. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-eb795.png` inspected vs reference: 45° diagonal iso view, white fine-grid floor, thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank/turret/dark barrel, tread marks, circular radar, pill HUDs, remote/dummy nameplates. Nits unchanged: tank ~8–10% frame height (deliberate), wall corners squarer than ref, minimap walls pale. Shot captured mid-respawn ("Destroyed") after dummy fire — HUD/notice states verified, normal-play state covered by smoke sequence. |
| Mobile (390×844 + landscape + rotate + entry) | ✅ PASS | hyrulecastle **5/5** (`mobile-touch.spec.ts`), zero errors. |
| Combat loop (hit→kill→respawn) | ✅ PASS | `combat-loop.spec.ts` passed 39.7s on hyrulecastle — **BUG-29 fix verified** (was deterministic FAIL on both hosts @`4cf8f10`). |
| Infinite maze | ✅ PASS | 7/7 maze unit tests; deterministic shared-seed generation; smoke/p2p/cross-host peers render the same arena. Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading wedge + blips visible in smoke + cross-host screenshots. Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` 200 with WebTransport + `:8453` WSS + IPv6 WS. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` passed (21.6s): B seeded from A with gateway cut, A `blocksServed>0`. |
| Same-host P2P (local relay) | ⚠️ PARTIAL | Mesh + `webrtc` upgrade + state exchange proven (probe: `online:2:ws,circuit-relay,webrtc`, remote-hit landed). Committed `p2p.spec.ts` **fails** its new remote-hit phase (BUG-33) and hits the 600s test timeout before its own direct-`webrtc` poll/screenshots. |
| Same-host P2P (prod Kubo) | ✅ PASS | hyrulecastle `prod-kubo.spec.ts` **3/3**: mesh through real Kubo incl. GAP-1 direct-`webrtc` upgrade poll (prior BUG-31 — now passing), HTTPS-origin WebTransport mesh + BUG-28 trace, BUG-13 zero-console, `:8453`-only WSS online. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS** | Simultaneous peers on the pinned CID via HTTPS gateway `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeiden…/`: skyloft peer (flock) `online:1:webtransport:…:1:1:1:0:0:0 remote=1 errs=[]`; hyrulecastle peer `online:1:webtransport:…:1:1:1:1:0:50 remote=1 errs=[]`. Both saw each other; castle fetched 50 blocks via Helia. Direct-`webrtc` leg not asserted cross-host this run (mesh rides Kubo WebTransport). |
| Maze agreement between peers | ✅ by construction + mesh | Shared-seed determinism (unit) + both cross-host peers online in the same arena; no pixel-diff assert. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/fork patches; exact pins (`helia 7.2.1`, `@helia/bitswap 4.0.22`, `libp2p 3.5.6`); zero `TODO/FIXME/HACK/as any/@ts-ignore` in `src/` (grep clean). Standing nit unchanged: private taps in `ipfsSeed.ts` (`_updateSentStats` wrap, lines 123–130), feature-detected/fail-open/unit-tested — silent no-op risk only on upstream rename at pin bump. |

## Defects (exact repro, prioritized)

### BUG-32 (P1, NEW) — remote shell damage applied twice (local sim + victim claim) → one hit deals 68
```bash
# Instrumented clone of p2p.spec remote-hit flow (QA probe, deleted after run):
# 2 peers via local test relay on hyrulecastle; A drives ~10u from B,
# closed-loop aim at B, single click + 2.0s turret dwell.
#   shot=1 px=536,185 pa=10.01,5.02 pb=0.00,0.00 hpB=32 seenBremoteShell=true
#   noticeB="💥 Hit by Alpha!"   errsA=[] errsB=[]
# Expected hpB=66 (100 − SHELL_DAMAGE 34). Got 32 = 100 − 2×34.
```
Code path: on the victim (B), the replicated remote shell is stepped by `Shells.tsx` against `targetsRef`, which includes B's own local fighter via `mk(localKey)` whose `applyHit` calls `damageFighter` — damage #1. The same shell on the shooter (A) hits the remote target for B, `applyHit` no-ops there, and `handleImpact` publishes `{kind:'hit', damage: SHELL_DAMAGE}` — B's `hit` handler applies damage #2. **Fix direction:** remote-owned shells must not damage the local fighter in the local sim (skip `hitTarget` damage when `shell.owner` is a remote peer targeting `localKey`, or make `mk(localKey).applyHit` ignore remote-owner shells), leaving the victim-claim as the single damage path — that's the documented victim-authoritative contract. The `p2p.spec` `hp === 66` assert is the right guard once BUG-33 is fixed. Until fixed: remote kills take 2 hits instead of 3.

### BUG-33 (P1 test / P2 product-risk) — `p2p.spec.ts` remote-hit extension: 12 shots, never lands, 600s timeout
```bash
TANK2TANK_SLOT=qa-p2p-eb795 /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts'
# [p2p remote-hit] shot=1..12 px≈233,307 pb=0.0,0.0  (hpB stayed 100)
# ✘ timeout 600000ms at tests/p2p.spec.ts:296 (poseA evaluate, test ended)
```
The salvaged extension (`b4a34ac`) aims with fixed 1200ms+800ms dwells. Turret slew is π/2 rad/s (90°/s), so a large re-aim can exhaust the dwell; under headless load the mouse-move→raycast→turret loop lags further. QA probe with 2000ms+600ms dwell hit on shot #1 on the same host/build, with `remoteShellSeen=true` on B — product fire/hit legs work. **Fix:** poll alignment (project B, move mouse, wait until muzzle dir ≈ desired dir or timeout per shot) instead of fixed sleeps; also assert `remoteShellSeen` *during* the loop for a classified failure rather than burning the global budget. Keep the exact-`66` assert — it is what will catch BUG-32.

### Standing nit (not a defect) — `ipfsSeed.ts` private-API taps
`_updateSentStats` wrap (`src/lib/ipfsSeed.ts:123–130`) feature-detects and fails open; unit-tested. Risk is bounded to an upstream rename silently zeroing `blocksServed` telemetry at a future pin bump. No action required beyond keeping the unit tests.

## Prioritized Fixes for the Builder
1. **P1 BUG-32:** single-damage remote hits — exclude remote-owned shells from local-fighter `applyHit` damage in `Shells`/`GameScene` targets so the victim `hit` claim is the only damage path. Verify: probe hp goes 100→66 in one hit.
2. **P1 BUG-33:** make `p2p.spec.ts` remote-hit loop alignment-polled (no fixed dwell guesses) with in-loop diagnostics; keep strict asserts (`remoteShellSeen`, hp 100→66). Re-run the full spec green on hyrulecastle.
3. **Keep:** BUG-29 heading guard in smoke, BUG-30 pill polls, prod-Kubo GAP-1 spec, bitswap spec, cross-host method (two hosts loading the `eb795a2` HTTPS CID gateway — re-proven this run). Consider committing the QA cross-host probe as a scripted two-host check.

## Human Requests
- Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot on skyloft (prod mesh + cross-host depend on it; was live during this audit).
- BUG-32 is a live gameplay defect (remote tanks die in 2 hits), not just a test failure — Lane 0/1 should land the single-damage-path fix next slice; the salvaged `p2p.spec` extension is the right regression guard once its aim loop is hardened (BUG-33).
- (No NixOS changes made or needed by QA.)
