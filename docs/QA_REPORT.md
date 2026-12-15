# QA Report — Tank2Tank @ `13125a3`

- **Tested Commit:** `13125a341876524ecfc7ea7cd403853105a7844f` — `fix(L0#29953725): walk hard deadline — hung in-flight node can no longer strand seeding forever` (on top of `75f5fbd` Helia mount deadline+retry). Branch `t3/59e51e23`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-59e51e23-951ade4743340d44` (protected via `/tmp/tank2tank-qa-wt.txt`, first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-131-visual`, `qa-131-p2p`, `qa-131-xhost`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` + local `npm ci`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK; load 3.7→~16 during run (concurrent lanes) — all legs still completed.
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `13125a3`, CID `bafybeiamjgo3bg4zbvq37gmlddkzl4joekr25tnuwhukfiwjbuphew3zom`. `verify-pin` → **OK**; `verify-published --commit 13125a3` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up never referenced; only `docs/reference/` file present).
- **Screenshots (committed):** `fps-13125a3.png` + `fps-13125a3-mobile.png` (fresh runner-synced fps-probe frames @13125a3: elevated-iso white grid, cream rounded maze walls, blue tank, circular radar, pill HUD), `latest-13125a3.png` (smoke frame; delta vs `b413b85` touches no render code — `ipfsSeed.ts` deadlines only — so visuals are code-identical).

## Verdict: **PARTIAL**

Everything that blocked `b413b85` is now green at `13125a3`: smoke **34/34 batch PASS** (tread-trail leg fixed, respawn-heading assert now reached and passed), prod-Kubo strict `REQUIRE_HOP=1` **11/11 PASS** (Kubo `/hop` restored — AutoNAT Public again, direct `webrtc` upgrade through real Kubo), Bitswap seeding re-proven, cross-host symmetric, mobile FPS recovered to 59.9fps. Remaining partial reason: desktop fps-probe **p95 33.3ms exceeds the directive's ≤20ms budget** (median 59.9fps is fine) — a P2 perf nit, not a functional blocker. Visual nit unchanged: walls cream/chunkier than the reference's slim grey slabs.

### vs prior audit (`b413b85` PARTIAL)
- Unit 536→**543** (+5 mount deadline, +2 walk hard deadline). Build/lint clean.
- BUG-QAB413-1 (tread-trail) → **CLEARED**: smoke passes end-to-end including heading assert.
- BUG-QAB413-4 (prod Kubo no `/hop`) → **CLEARED**: `ipfs id` now advertises `/libp2p/circuit/relay/0.2.0/hop`; strict hop leg passes.
- BUG-QAB413-2 (mobile FPS 30.0) → **CLEARED this run**: 390×844 median 16.7ms / 59.9fps / p95 16.8ms. Desktop p95 33.3ms remains (BUG-QA131-1).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa-131-visual`/`qa-131-p2p`: `tsc -b && vite build` ✓ 15.8s, `eslint .` clean (chunk-size warnings only). Sky leg via `nix develop` + `npm ci`. |
| Unit tests | ✅ PASS | **543/543** (11 files) hyrulecastle. New: `mountHeliaWithDeadline` retry/hang tests, walk hard-deadline hung-cat fake + source guard. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `fps-13125a3.png` vs ref: elevated 45° iso, white fine-grid floor, rounded cream/light-grey maze walls, soft shadows, saturated-blue rounded tank (charcoal treads, road wheels, turret), circular radar, pill HUD. Nit P3: walls cream/chunkier than ref slim grey slabs; HUD denser (required diagnostics — accepted). Zero console/page errors across smoke/fps sessions. |
| Infinite maze | ✅ PASS | Maze unit tests in the 543; identical spawn geometry across all legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + heading + blips in committed frames. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS (hit→kill→respawn vs dummy); smoke dummy-kill leg PASS; p2p remote-hit PASS (`Hit by Alpha!`, alignErr 0.056 shot#1). |
| Smoke (tread-trail + respawn heading) | ✅ PASS | `smoke.spec.ts` in 34-batch PASS (4.6m): tread marks drop while driving, mouse-slew 180° in 918ms, heading assert reached+passed, zero page errors. **BUG-QAB413-1 cleared.** |
| Performance (FPS) | ⚠️ PARTIAL | **hyrulecastle RTX 2060**: desktop `{medianMs:16.7,fps:59.9,p95Ms:33.3,dpr:1.5}`, **390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}`**. Mobile now meets target; desktop p95 33.3ms > 20ms budget. See BUG-QA131-1. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **30/30** in both legs on hyrulecastle (screen-relative sticks, floating origins, rotate, HUD non-overlap). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeia…zom/` + `:8181` via tunnel; cross-host legs joined there; `verify-pin`+`verify-published` OK. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS strict (`REQUIRE_KUBO=1`): B seeded from A with gateway cut (`abortedBlocks>0`), A `blocksServed>0` asserted, zero pageerrors. Walk/mount deadline delta regression-free. Cross-host sky pill fetched rising to 37 blocks. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS: both-online +4.1s, mesh/roster +4.2s, generic-fire +6.3s, avenue +14.7s, remote-hit +17.2s, direct `webrtc`, `hop=yes` late-start exactly-once +27.2s. |
| Same-host P2P (prod Kubo) | ✅ PASS 11/11 strict | `prod-kubo.spec.ts` 10/10 + bitswap 1/1 with `REQUIRE_KUBO=1 REQUIRE_HOP=1` (59.2s): mesh, HTTPS mesh, BUG-13 zero errors, `:8453` WSS-only, Safari-class, RTC-less, WebKit, Safari<16, hung-IDB. Direct-webrtc upgrade through prod Kubo now PASSES — **BUG-QAB413-4 cleared** (Kubo `ipfs id` advertises `/hop` again). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (symmetric in overlap) | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID, `QACastle131`/`QASky131`, 150s hold: castle rostered sky **+17.4s** (lost+re-rostered +22–37s), held to FINAL +152.9s rostered=true, `errors=0`; sky rostered castle **+22.9s**, held rostered=true through +149.8s (FINAL false only after castle window expiry), fetched 37 blocks, `errors=0`. Both via Kubo `webtransport` bootstrap. Sky leg: `flock` + `nix develop` (local `npm ci` first). |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry both legs; castle leg briefly lost+recovered roster (+22.4s LOST, +37.5s back) while sky held — transient gossip flap, self-healed, no intervention. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`, `@playwright/test ^1.64.0`). `FaultTolerance.NO_FATAL` ×3 sites in `netClient.ts`. Walk hard deadline is a bounded `Promise.race` in app code around upstream Helia APIs — correct pattern, not a js-libp2p patch. Shims remain capability-gated no-ops on default browsers. |

Sub-agent evidence: [QA 13125a3 visual/build probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Ac94d8932-5a45-41b5-b736-c59a79bce17b%3Adelegate-task%3A3065c707-a479-4804-a21a-12c5f9107704) (visual leg: build/lint/unit 543, fps desktop 59.9/p95 33.3, mobile 59.9/p95 16.8, smoke batch 34 PASS); [QA 13125a3 p2p/ipfs probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Ac94d8932-5a45-41b5-b736-c59a79bce17b%3Adelegate-task%3Ae9f935fd-c674-4b43-8173-f22dec1c2abb) (p2p+mobile 31/31, prod strict-hop 11/11, Bitswap PASS, `/hop` restored). Cross-host + pin/published + `/hop` probe run by QA owner directly.

## Defects (exact repro, prioritized)

### BUG-QA131-1 (P2) — desktop frame-time p95 33.3ms exceeds ≤20ms directive budget
```bash
TANK2TANK_SLOT=qa-131-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh  # (runner: tank2tank-run-remote.sh)
TANK2TANK_SLOT=qa-131-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/fps-probe.spec.ts'
# → desktop {n:443,medianMs:16.7,fps:59.9,p95Ms:33.3,dpr:1.5}
# → 390x844 {n:458,medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}  (mobile PASS this run)
```
Median is at vsync cap; p95 spikes (GC/shadow/maze-stream churn) breach budget. Fix per directive B: adaptive DPR step-down, shadow caching, instanced walls/wheels, no per-frame allocations. Negative control: stash perf fix → p95 worsens. Note mobile improved 30.0→59.9fps since `b413b85` — record what changed in MEMORY.md so it isn't lost.

### Nit (P3) — cross-host roster transient flap
Castle leg: `LOST roster entry` at +22.4s, re-rostered +37.5s, then stable 115s. Sky leg unaffected. Self-healed gossip flap; watch on longer holds, no action unless it recurs in prod-kubo legs.

### Nit (P3 tooling, carried)
`scripts/cross-host-probe.mjs` header still doesn't state the skyloft leg needs a prior `npm ci` (fails `ERR_MODULE_NOT_FOUND @playwright/test` otherwise) — one-line doc fix for Lane 0.

## Cleared since `b413b85`
- ✅ BUG-QAB413-1 tread-trail/head­ing: smoke 34/34 PASS incl. heading assert.
- ✅ BUG-QAB413-4 prod `/hop`: Kubo advertises hop; strict `REQUIRE_HOP=1` 11/11 PASS.
- ✅ BUG-QAB413-2 mobile FPS: 30.0→59.9fps, p95 50.1→16.8ms.
- ✅ Publish hygiene holds: live bootstrap == `13125a3`/CID above, both verifiers OK.

## Prioritized Fixes for the Builder
1. **BUG-QA131-1 (P2):** desktop p95 frame-time slice (adaptive DPR, shadow cache, instancing); proof = fps-probe p95 ≤20ms desktop+mobile on hyrulecastle, before/after in MEMORY.md.
2. **Keep (regression-guard):** walk hard deadline + mount deadline/retry (`ipfsSeed.ts`); every unbounded await layer now bounded store→mount→walk. Strict prod-hop leg `REQUIRE_HOP=1` 11/11 — keep in CI rotation. Publish gate (`verify-published` == HEAD).
3. **Visual nit (P3, opportunistic with perf slice):** slim/grey the maze walls toward reference proportions if touched anyway; do not regress FPS doing it.

## Human Requests
- **Lane 1:** desktop p95 perf slice (BUG-QA131-1); document the mobile-FPS recovery cause in MEMORY.md.
- **Lane 0:** one-line `npm ci` note in `cross-host-probe.mjs` header. Keep strict-hop prod leg running — GAP-1 flap history means `/hop` must be re-probed each audit, not assumed.
- **Host/Kubo watcher:** `/hop` is back this run (AutoNAT Public) — no action needed; if it flaps Private again, restore AutoNAT public + relay hop advertisement and re-probe `ipfs id` before strict legs.
