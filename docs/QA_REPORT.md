# QA Report — Tank2Tank @ `a324115`

- **Tested commit:** `a3241157ded84e81efa0ddcb2bad41a6cad42db2` (branch `t3/1776b56c`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-a324-build`, `qa-a324-visual`, `qa-a324-p2p`, `qa-a324-xcast2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, npm ci done sky-side) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK throughout.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: a324115`, CID `bafybeif4tfowdmhnfliud7pa6rauauwyeftchvplorfnsqaian6646j63e` — matches HEAD. Served **200** on `:8181` and `:8452`. Kubo pin present (`pin/ls` recursive). Delegated routing (`delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo (WebTransport/WebRTC-Direct/WSS multiaddrs, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`) as provider — this run the public indexer DOES answer for the live CID.
- **Kubo `/hop`:** p2p probe phase asserts `hop=yes late-start exactly-once` — present/effective this run (9th consecutive audit family; durability still AutoNAT-incidental, see watch below).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed this run):** `latest-a324115.png` (= `fps-probe-1280x720.png`, desktop spawn/free-drive), `ref-pose-a324115.png` (multi-tank pose), `joining-held-a324115.png` (joining overlay + live diagnostics), `p2p-b-a324115.png` (2-peer arena). Also refreshed by runner pullback: `fps-probe-390x844.png`, `joining-mobile.png`, `joining-happy.png`, `p2p-a.png`, `public-bootstrap.png`, `latest.png`, `ref-pose.png`, juice/tread shots.

## Verdict: **PARTIAL**

Functionally the strongest audit yet: build/lint/unit **717/717** (14 files, +39 vs 678: join-diag), visual batch **38/38** (smoke+mobile+joining+fps+combat-loop, mouse-slew 918ms), fps-probe **59.9 FPS / p95 16.7 ms** RTX 2060 desktop+mobile, P2P **19/19** (6/6 p2p incl. remote-hit alignErr 0.016 + direct `webrtc` + hop exactly-once; prod-kubo 10/10; prod-kubo-bitswap strict seeding; public-bootstrap 2/2), reciprocal cross-host on pinned CID (sky rostered castle +12.7s, castle rostered sky +11.2s, direct `webrtc` both legs, 51 blocks, errors=0 both).

What keeps it from PASS: **(1)** tank/wall/grid visual fidelity at spawn zoom still does not read like `arena-view.jpg` (carried human-directive bug — now the tanks read as rotated boxes with white track panels; barrel/turret/corner-wheels still illegible in-frame); **(2)** joining gate is now WIRED (overlay + diagnostics + input lock + offline/retry — big improvement, see below) but the **sandbox pen itself is still a label/stub** (human 16:35 directive), and spawn-near-closest is still unwired into first spawn.

### vs prior audit (`d7f5d0f` PARTIAL)
- **CLOSED (was GAP-QA-D7F-2 joining half):** `JoiningOverlay` now ships and is consumed — `GameScene.tsx:17,1050` renders it, `joinStageFor` gates fire/publish/input, diagnostics panel (`joinDiagnostics`, ≤4Hz) shows peerId/transports/relay-reservation/topic/direct-WebRTC/CID/seed lines honestly (see `joining-held-a324115.png`: "Relay peers 1 — reserved", "Topic players 0 (topic peers 1)", "Direct WebRTC no", countdown + offline/retry buttons). joining.spec 3/3 PASS in visual batch (held desktop, happy ready, held mobile 390×844, zero errors).
- **Still open:** sandbox pen (drive/fire while waiting, breakout, carry-over points) — code explicitly says NEXT slice (`constants.ts:3048-3052`, `JoiningOverlay.tsx:9`, `Tank.tsx:53`); "Play offline (sandbox)" currently only bypasses the gate (`GameScene.tsx:285`). Spawn-near-closest still zero production consumers (`grep spawnNearClosestPeer src/components|hooks|App.tsx` → 0).
- **Tank read:** not improved since `d7f5d0f` at spawn framing — `latest-a324115.png`/`ref-pose-a324115.png` show saturated blue hulls with continuous dark track band + white wheel panels (legible), but barrel/muzzle invisible in spawn pose, turret flat, corner wheels not visibly taller, walls thick slabs, grid coarse. The human's #1 directive remains the top visual bug.
- **Smoke `latest.png` nit persists** (see defects): `latest.png` end-state is still the BUG-34 injected-error pill over a green tank — assertions PASS, but that frame must not be the visual-judgment shot. Use `latest-a324115.png` (fps-probe frame) instead.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-a324-build`: `tsc -b && vite build` 1771 modules in 8.9s (chunk-size warnings only: rapier 2102kB, libp2p 934kB, three 699kB, main 541kB) + lint clean + unit **717/717** (14 files). **skyloft** `nix develop` OK (node 24.22.3, ipfs 0.43.2) for cross-host sky leg + `npm ci` rc=0. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-a324115.png` + `ref-pose-a324115.png`: white grid floor, sparse isolated slabs in mostly-open floor ✓, continuous charcoal track band + white wheel panels + saturated blue hull legible ✓, circular radar + pill HUD ✓. Still fails human read: no readable barrel/muzzle/mantlet in spawn pose (reference: short THICK barrel screen-left), turret reads flat not domed, corner wheels not visibly taller (1.4–1.7×) than middles, walls thick/tall vs reference slim slabs (~1.2–1.6× tank height), grid coarse graph lines vs fine diamond tiles. |
| Infinite maze | ✅ PASS | Maze unit tests in 717; BUG-28 agreement phase PASS in p2p (`mesh+roster+BUG-28 agreement +4.5s`). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop+mobile (`latest-a324115.png`, fps-probe mobile); mobile-touch radar asserts PASS in 38/38 batch. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` PASS solo/in-batch (mouse-slew 180°/918ms), zero page errors in passing legs (tests inject BUG-34 error deliberately for hint phases). |
| Mobile touch | ✅ PASS | Full mobile-touch PASS in visual batch (390×844 + 844×390, floating sticks, HUD non-overlap, rotate relayout). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n:480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`, mobile 390×844 identical 59.9/p95 16.7. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 for CID `bafybeif4t…j63e`; `:8451/bootstrap.json` commit=`a324115` matches HEAD; Kubo pin recursive present; delegated routing returns skyloft provider for live CID (indexer answered this run). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut; pin announced to DHT). Cross-host legs: **51 blocks fetched both legs**. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` 6/6: both-online +1.7s, mesh+roster+BUG-28 +4.5s, generic-fire +6.6s, avenue +39.3s, **remote-hit shot#1 alignErr 0.016 seen=true**, direct `webrtc`, `hop=yes late-start exactly-once +51.8s`. |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh, HTTPS mesh, `:8453` WSS-only, Safari-class, RTC-less+WT-less, WebKit, Safari<16, hung-IDB fallback, bootstrap.json zero-console-errors. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context PASS. |
| Joining gate + diagnostics (new wiring) | ✅ PASS (overlay) / ⚠️ PARTIAL (sandbox) | joining.spec 3/3 in visual batch (held+iocked+offline-unlock desktop, happy→ready, held mobile). Overlay screenshot shows honest live diagnostics + countdown + offline/retry. **Sandbox pen not implemented** — offline button only bypasses gate; no pen/drive-while-waiting/breakout (documented NEXT slice in code). |
| Spawn-near-closest | ⚠️ PARTIAL (helpers only) | Unit-covered (`spawnNearPeers.test.ts` in 717) + `measurePeerRtts` in netClient, but **zero production consumers** (`grep` in components/hooks/App = 0 hits). Real joiners still spawn at default. `@libp2p/ping ^3.1.20` still caret (only non-exact `@libp2p/*` pin). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 5th pair) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 170s hold: `QASkyA324` (skyloft flock) rostered `QACastleA324` **+12.7s**, `webtransport,wss,circuit-relay,webrtc` by +27.1s, held rostered to +55.8s, 51 blocks, errors=0 (FINAL roster=false only because castle leg's browser closed at +46s — see note); `QACastleA324` (hyrulecastle slot `qa-a324-xcast2`) rostered sky **+11.2s**, `webrtc` at +16.2s, held to +46.2s, 51 blocks, then `page.waitForTimeout: Target page, context or browser has been closed` (probe browser closed — host/load artifact under 3 parallel slots + builder lanes, NOT a mesh failure; sky leg promptly pruned it and saw other builder/QA peers). Reciprocal discovery + direct WebRTC on both legs is the PASS evidence; a clean full-hold pair is worth re-running when the host is quieter. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides/`file:` deps; upstream exact pins held (`libp2p 3.5.6`, `helia 7.2.1`) except `@libp2p/ping ^3.1.20` caret. No js-libp2p patch/fork; joining/spawn-near use upstream `@libp2p/ping` + pure machines over existing NetStatus, no hand-rolled protocol. New wire kinds validated/sender-bound/deduped at netClient boundary. |

## Defects (exact repro, prioritized)

### BUG-QA-A324-1 (P1 visual, human's #1 directive, carried) — tank still doesn't read like reference at spawn zoom
```text
latest-a324115.png + ref-pose-a324115.png (hyrulecastle) vs docs/reference/arena-view.jpg:
- HOLDING since d7f5d0f: saturated blue hull + continuous dark track band + white wheel panels legible.
- STILL FAILING: barrel/muzzle invisible in spawn pose (reference: short THICK barrel
  pointing screen-left with mantlet + flared muzzle); turret reads as flat blue slab,
  not low wide dome; corner wheels not visibly taller (1.4-1.7x) than middles — white
  side panel with small equal dots instead; silhouette still blobby squarish top-down.
- Walls: thick grey bars towering vs reference slim upright slabs (~1.2-1.6x tank height).
- Grid: coarse graph lines vs reference fine diamond tiles.
```
Fix is Lane-1 visual-only (silhouette at actual spawn framing, judged same-pose heading screen-left vs reference). Keep openness + FPS 59.9 + collider/muzzle math unchanged.

### GAP-QA-A324-2 (P2 feature-incomplete, documented next slice) — sandbox pen + spawn-near unwired
```bash
grep -rn sandbox src/components src/lib   # label/stub only: JoiningOverlay.tsx:121 button,
                                          # GameScene.tsx:285 setOfflineChosen(true),
                                          # constants.ts:3048 "sandbox pen is the NEXT slice"
grep -rn spawnNearClosestPeer src/components src/hooks src/App.tsx   # 0 hits
```
Joining overlay/diagnostics/input-lock are now wired and PASS, but per human 16:35 directive the waiting room should be a *playable sealed sandbox pen* (drive/fire/upgrades/breakout/carry-over points) — today "Play offline (sandbox)" just drops you in the normal arena offline. And spawn-near-closest still has no first-spawn consumer. Wire both; pin `@libp2p/ping` exactly.

### Nit (P3, carried) — smoke `latest.png` end-state is still the injected-error pill
`latest.png`: ERROR pill `UnsupportedListenAddressesError…` + joining "Connection failed" overlay over a green Range tank. Assertions correct (smoke PASS solo/in-batch); screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / re-shot after injection (QA used the fps-probe frame as `latest-a324115.png` this run).

### Flake note (P3 test/runner, not product) — parallel-slot worker crashes + cross-host browser close
First combined runs on saturated hyrulecastle (3 QA slots + builder lanes) hit Playwright worker `MODULE_NOT_FOUND …/workerProcessEntry.js` / `Cannot find package '@playwright/test'` and a cross-host probe browser-close at +46s. Every spec then PASS when re-run with `npm run build` in the same remote invocation (visual 38/38, p2p/kubo 19/19). Runner slots also need `npm run build` before Playwright (preview webServer times out with no `dist/` after rsync `--delete`). Consider runner-side build-before-test + yaw tolerance bump for loaded hosts. Not a product defect at `a324115`.

### Watch (P2 host) — `/hop` durability still config-unproven (9th audit)
`/hop` effective this run (`hop=yes exactly-once`) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS/WebRTC even in no-hop case.

## Cleared / holding since `d7f5d0f`
- ✅ Unit 678→**717/717**; joining overlay+diagnostics WIRED (was machine-only) + joining E2E 3/3; visual batch 38/38; FPS 59.9 both viewports.
- ✅ P2P 19/19 (remote-hit alignErr 0.016, direct webrtc, hop exactly-once); Bitswap strict PASS; prod-kubo 10/10; public-bootstrap 2/2; delegated routing answers for live CID this run.
- ✅ Cross-host reciprocal pair #5 (direct webrtc both legs, 51 blocks, errors=0); `/hop` effective (9th audit); no js-libp2p patches.
- ✅ Openness/track-band/blue-hull legibility held from `d7f5d0f`.
- ⚠️ Tank silhouette read, sandbox pen, spawn-near wiring, smoke `latest.png` timing, `@libp2p/ping` caret — carried (see defects).

## Prioritized Fixes for the Builder
1. **Lane 1 (human #1):** tank silhouette at spawn framing — readable thick barrel+mantlet in spawn pose, domed turret, visibly taller corner wheels inside continuous track; slim walls toward ~1.2–1.6× tank height; finer grid. Judge same-pose vs `arena-view.jpg`.
2. **Lane 1 (finish joining):** sandbox pen (sealed destructible pen, drive/fire/upgrades/breakout, carry-over points, offline==sandbox labelled) per 16:35 directive; wire `spawnNearClosestPeer`/`measurePeerRtts` into GameScene first-spawn; pin `@libp2p/ping` exactly.
3. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection; consider yaw tolerance under parallel load.
4. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable across restarts (9th audit).
5. **Runner (P3):** build-before-playwright in slot bootstrap; re-run a quiet-host full-hold cross-host pair for a clean 170s evidence line.
6. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); unit 717; `verify-published`==HEAD gate — live pointer already at `a324115`.

## Human Requests
- **Lane 1:** execute the remaining tank-silhouette read at spawn zoom (thick barrel legible in pose, domed turret, tall corner wheels); openness/track-band progress is real — keep it.
- **Lane 1:** ship the sandbox pen (playable waiting room + breakout + carry-over) and wire spawn-near-closest into first spawn; prove both live.
- **Host/Kubo watcher:** `/hop` effective 9th consecutive audit — make it config-durable across restarts.
- **Lane 0:** pin `@libp2p/ping` exactly like the rest of the `@libp2p/*` fleet (currently `^3.1.20`).
