# QA Report — Tank2Tank @ `d7f5d0f`

- **Tested commit:** `d7f5d0fff5c8bfdbd7ccf503d364531172fc0b87` (branch `t3/35ea56f9`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-d7f-build`, `qa-d7f-visual`, `qa-d7f-p2p`, `qa-d7f-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK throughout.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: d7f5d0f`, CID `bafybeicbm4tzyulyd2miwydkwn2j6qkfh6n354ryo7yjsjfp2nfy7ilsdu` — matches HEAD. Served **200** on `:8181` and `:8452`. Delegated routing (`delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo (WebTransport/WebRTC-Direct/WSS multiaddrs) as provider.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`) — 8th consecutive audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `fps-d7f5d0f.png` (desktop 1280×720 fps-probe), `fps-d7f5d0f-mobile.png` (390×844), `ref-pose-d7f5d0f.png`, `latest-d7f5d0f.png` (smoke end-state — see nit).

## Verdict: **PARTIAL**

Functionally excellent: build/lint/unit **678/678** (new joining-gate machine), visual batch 33/34 in parallel run then smoke **PASS solo** (see flake note), fps-probe desktop+mobile **59.9 FPS / p95 16.7 ms** RTX 2060, P2P batch **18/18** (full `p2p.spec` incl. new join-gate happy/blocked E2Es, remote-hit alignErr 0.007 + direct `webrtc` + hop exactly-once; `prod-kubo` 10/10; `prod-kubo-bitswap` strict seeding; `public-bootstrap` 2/2; `combat-loop`), and reciprocal cross-host pair skyloft↔hyrulecastle on pinned CID (sky rostered castle +12.8s, castle rostered sky +26.3s, direct `webrtc` observed, 51 blocks fetched both legs, errors=0 both, held ~120s).

What keeps it from PASS: **(1)** tank visual fidelity at spawn zoom still does not read like `arena-view.jpg` (carried human-directive bug — improved: continuous dark track band + blue chunky hull now legible, but barrel/turret/corner-wheels still do not read in-frame); **(2)** two Lane-0 pieces ship unwired into UI/gameplay — joining-gate has **no UI consumer** and spawn-near-closest still has no first-spawn consumer.

### vs prior audit (`7702b3c` PARTIAL)
- **Improved, not closed:** tank — `fps-d7f5d0f.png` now shows saturated blue hull with continuous charcoal track band wrapping white wheel panels (legible at spawn zoom, unlike 7702b3c navy slab). Remaining gap: no readable barrel/muzzle or domed turret in the spawn/top-down pose, corner wheels not visibly taller than middles, walls still thick slabs vs reference slim pillars, grid coarse.
- **New (documented handoff):** joining-gate pure machine + `__tank2tankNetStatus` probe + E2E (happy ready, dead-bootstrap named-timeout blocked) PASS, but `grep joinGate src/components|hooks|App.tsx` = no hits — no loading overlay, no input gate, no sandbox pen yet (human 16:35 directive). Same for spawn-near-closest at `d7f5d0f`.
- **Still open:** smoke `latest.png` BUG-34 end-state; `/hop` incidental (8th audit, AutoNAT).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-d7f-build`: build (chunk-size warnings only) + lint clean + unit **678/678** (13 files, +30 vs 648: joinGate/protocol/wire kinds). **skyloft** `nix develop` OK (node 24.22.3) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `fps-d7f5d0f.png` + `ref-pose-d7f5d0f.png`: white grid, sparse isolated slabs in mostly-open floor, circular radar, pill HUD ✓; track band + blue hull now legible ✓. Still fails human read: barrel invisible/thin in spawn pose, turret reads flat, tall corner wheels not distinct from middles, walls thick/tall vs reference slim slabs (~1.2–1.6× tank height), grid coarse vs fine diamond tiles. |
| Infinite maze | ✅ PASS | Maze unit tests in 678; BUG-28 agreement phase PASS in p2p (+3.1s). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop+mobile; mobile-touch radar asserts PASS. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` solo PASS (mouse-slew 180°/918ms), zero page errors in passing legs. |
| Mobile touch | ✅ PASS | Full mobile-touch PASS in visual batch (incl. portrait pullback). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n:480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`; mobile 390×844 `{n:481, 59.9fps, p95 16.7ms}`. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 for CID `bafybeic…ilsdu`; `:8451/bootstrap.json` commit=`d7f5d0f` matches HEAD; delegated routing returns skyloft provider. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut). Cross-host legs: **51 blocks fetched on both legs**, served counters climbing (castle `:48`, sky served rising to 51 fetched). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` full PASS: both-online +3.1s, mesh+roster+BUG-28 +3.1s, generic-fire +5.2s, avenue +35.5s, **remote-hit shot#1 alignErr 0.007 seen=true**, direct `webrtc`, hop=yes exactly-once +47.9s. |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh, HTTPS mesh, `:8453` WSS-only, Safari-class, RTC-less+WT-less, WebKit, Safari<16, hung-IDB fallback. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context. `public/bootstrap.json` + `docs/deploy/bootstrap.json` mirror skyloft-first + 4 Amino `/dnsaddr/` fallbacks. |
| Joining-gate (new) | ⚠️ PARTIAL (machine only) | Unit + E2E PASS (happy `ready` 390×844, dead-bootstrap named-timeout `blocked`, never ready, seeding never gates). **No UI consumer** (`grep joinGate src/components src/hooks src/App.tsx` → 0 hits): no loading overlay/diagnostics panel/sandbox pen/input gate in the shipped app yet. Lane-1 overlay is the documented handoff. |
| Spawn-near-closest | ⚠️ PARTIAL (helpers only) | E2E PASS with real ping + injected RTT; still **not wired into GameScene first-spawn** (`grep spawnNearClosestPeer src/components src/hooks src/App.tsx` → 0 hits; only `src/lib/netClient.ts:3357 measurePeerRtts` + helper). Real joiners still spawn at default. `@libp2p/ping ^3.1.20` still caret (only non-exact `@libp2p/*` pin). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 4th pair) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 120s hold: `QASkyD7F` (skyloft flock) rostered `QACastleD7F` **+12.8s**, held rostered through +107.8s with `webtransport,wss,circuit-relay,webrtc`, 51 blocks, errors=0 (FINAL roster=false only because castle probe exited at its 120s hold end and was pruned — expected bye, not a mesh failure); `QACastleD7F` (hyrulecastle slot `qa-d7f-xcast`) rostered sky **+26.3s**, held to FINAL +121.4s rostered=true, `webrtc` seen at +31.3s, 51 blocks, errors=0, rc=0. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides/`file:` deps; upstream exact pins held (`libp2p 3.5.6`, `helia 7.2.1`) except `@libp2p/ping ^3.1.20` caret. No js-libp2p patch/fork; join-gate/spawn-near use upstream `@libp2p/ping` + pure machines over existing NetStatus, no hand-rolled protocol. New wire kinds (wallHit/wallDown/ram/entity/fx) validated/sender-bound/deduped at netClient boundary — Lane-1 gameplay consumption unwired (documented handoff, watch item, not a defect at `d7f5d0f`). |

## Defects (exact repro, prioritized)

### BUG-QA-D7F-1 (P1 visual, human's #1 directive, carried) — tank still doesn't read like reference at spawn zoom
```text
fps-d7f5d0f.png + ref-pose-d7f5d0f.png (hyrulecastle) vs docs/reference/arena-view.jpg:
- IMPROVED since 7702b3c: saturated blue hull + continuous dark track band legible.
- STILL FAILING: barrel/muzzle invisible in spawn pose (reference: short THICK barrel
  pointing screen-left with mantlet); turret reads as flat blue disc, not low wide dome;
  corner wheels not visibly taller (1.4-1.7x) than middles — white side panel with
  small equal dots instead; tank ~10% frame width but silhouette still blobby top-down.
- Walls: thick grey bars towering vs reference slim upright slabs.
- Grid: coarse graph lines vs reference fine diamond tiles.
```
Fix is Lane-1 visual-only (silhouette at actual spawn framing, judged same-pose heading screen-left vs reference). Keep openness + FPS 59.9 + collider/muzzle math unchanged.

### GAP-QA-D7F-2 (P2 feature-incomplete, documented handoff) — joining-gate + spawn-near ship unwired
```bash
grep -rn "joinGate" src/components src/hooks src/App.tsx        # 0 hits
grep -rn "spawnNearClosestPeer" src/components src/hooks src/App.tsx  # 0 hits
```
Pure machines + E2E prove happy/blocked paths and ring placement in isolation, but the shipped app still mounts GameScene immediately on Start (half-connected tank), spawns joiners at default, and shows no joining diagnostics/sandbox. Wire both (Lane-1 overlay incl. sandbox pen per human 16:35 directive; GameScene first-spawn consumption) and pin `@libp2p/ping` exactly.

### Nit (P3, carried) — smoke `latest.png` end-state is still the injected-error pill
`latest-d7f5d0f.png`: ERROR pill `UnsupportedListenAddressesError…`, HP 66/100, "Hit by E2E!". Assertions correct (solo PASS); screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / re-shot after injection.

### Flake note (P3 test, not product) — smoke yaw phase fails under parallel-slot load
First parallel visual run: `smoke.spec.ts:206 tank never turned to yaw≈π/2 (lastErr=0.24)` with 3 slots saturating hyrulecastle; **solo rerun PASS 45.5s** (mouse-slew 918ms). Runner slots also need `npm run build` before Playwright (preview webServer times out with no `dist/`) — QA method note, builder suites already build first. Consider a yaw-phase retry/tolerance bump for loaded hosts.

### Watch (P2 host) — `/hop` durability still config-unproven (8th audit)
`/hop` present at start (8th consecutive audit) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS/WebRTC even in no-hop case.

## Cleared / holding since `7702b3c`
- ✅ Unit 648→**678/678**; p2p includes join-gate E2Es 2/2 + spawn-near + episode wire kinds.
- ✅ Bitswap strict PASS; prod-kubo 10/10; public-bootstrap 2/2; FPS 59.9 all probes; cross-host reciprocal (direct `webrtc`, 51 blocks both legs); `/hop` present (8th audit); no js-libp2p patches.
- ✅ Tank track-band/blue-hull legibility improved (see BUG-QA-D7F-1 for what remains).

## Prioritized Fixes for the Builder
1. **Lane 1 (human #1):** tank silhouette at spawn framing — readable thick barrel+mantlet in spawn pose, domed turret, visibly taller corner wheels inside continuous track; slim walls toward ~1.2–1.6× tank height; finer grid. Judge same-pose vs `arena-view.jpg`.
2. **Lane 1 (wire the handoffs):** joining overlay consuming `joinGateView`/`joinGateFromStatus` (diagnostics panel + sandbox pen + input gate + offline/retry choice) and GameScene first-spawn consuming `spawnNearClosestPeer`/`measurePeerRtts`; live E2Es for both. Pin `@libp2p/ping` exactly.
3. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection; consider yaw tolerance under parallel load.
4. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable (watch item, 8th audit).
5. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); unit 678; `verify-published`==HEAD gate — live pointer already at `d7f5d0f`.

## Human Requests
- **Lane 1:** execute the remaining tank-silhouette read at spawn zoom (thick barrel legible in pose, domed turret, tall corner wheels); openness/track-band progress is real — keep it.
- **Lane 1:** wire joining-gate overlay (diagnostics + sandbox pen per 16:35 directive) and spawn-near-closest into first spawn; prove both live.
- **Host/Kubo watcher:** `/hop` held 8th consecutive audit — make it config-durable across restarts.
- **Lane 0:** pin `@libp2p/ping` exactly like the rest of the `@libp2p/*` fleet (currently `^3.1.20`).
