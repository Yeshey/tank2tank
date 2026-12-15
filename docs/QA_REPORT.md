# QA Report — Tank2Tank @ `7702b3c`

- **Tested commit:** `7702b3ceda7a08737fc0213fb0ea241b6cd58744` (branch `t3/2b5e15b1`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-7702-build`, `qa-7702-visual`, `qa-7702-p2p`, `qa-7702-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, node v24.22.3) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start and throughout.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: 7702b3c`, CID `bafybeicouvktz7oc4smfl2ncgghp3swqlshukjt7553ctutzkt72j6hb4m` — matches HEAD. Served **200** on `:8181` and `:8452` (`curl -w`). Delegated routing (`https://delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo (`143.47.53.175`, WebTransport/WebRTC-Direct/WSS multiaddrs) as provider.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`) — 7th consecutive audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `fps-7702b3c.png` (desktop fps-probe spawn/drive frame), `fps-7702b3c-mobile.png` (390×844 fps-probe), `latest-7702b3c.png` (smoke end-state — see nit), `ref-pose-7702b3c.png` (smoke juice-idle copy).

## Verdict: **PARTIAL**

Functionally the cleanest audit yet: build/lint/unit **648/648**, visual batch **34/34** (smoke + full mobile-touch incl. the previously-failing portrait pullback, fps-probe desktop+mobile **59.9 FPS / p95 16.7–16.8 ms** on RTX 2060), P2P batch **16/16** (full `p2p.spec` incl. new spawn-near-closest ping E2E, remote-hit alignErr 0.022 + direct `webrtc` + hop exactly-once; `prod-kubo` 10/10; `prod-kubo-bitswap` strict seeding; `public-bootstrap` 2/2; `combat-loop`), and a **reciprocal cross-host pair** skyloft↔hyrulecastle on the pinned CID (castle rostered sky +6.1s, sky rostered castle +11.9s, direct `webrtc` both legs, 51 blocks fetched both legs, errors=0 both, held 120s).

One thing keeps this from PASS: **tank visual fidelity at spawn zoom still does not read like `arena-view.jpg`** (carried BUG-QA-BCA-2, human's #1 directive). The 2be8679 fix (saturated-blue `#0e62c4`, barrel r0.23) landed in code, but in `fps-7702b3c.png` / `ref-pose-7702b3c.png` the local tank is still a small dark navy slab seen from above-behind at ~(26,22,26) framing: treads/track-loop/corner wheels are not legible in-frame, the barrel reads as a thin stick, and the hull does not read saturated chunky toy-blue. Openness/slab spacing is fixed and now reference-like (sparse isolated slabs, long sightlines); the tank silhouette at the shipped framing is the remaining gap. Carried nit: smoke `latest.png` end-state is still the injected BUG-34 error pill.

### vs prior audit (`bca4052` PARTIAL)
- **Cleared:** BUG-QA-BCA-1 — portrait pullback gate `>2`→`>1.5` (`mobile-touch.spec.ts:133`); full mobile-touch 30/30 PASS this run incl. the `:82` test with span/projection asserts executing (live ≈1.76x).
- **Improved, not closed:** BUG-QA-BCA-2 — saturated-blue + thick barrel in code; still illegible at spawn framing in screenshots.
- **New (documented handoff, not a regression):** `spawnNearPeers` helpers + `@libp2p/ping` measurement ship **unwired** — no consumer in `GameScene`/components (grep: only `netClient.ts:3191` comment). E2E proves ring placement via injection, but a real second joiner still spawns at default (0,0). Lane-1 wiring is the stated next slice (MEMORY handoff); flagged P2 incomplete-feature.
- **Still open:** smoke `latest.png` BUG-34 end-state; `/hop` incidental (7th audit present, AutoNAT).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-7702-build`: `npm ci` (729 pkgs) + build (chunk-size warnings only) + lint clean + unit **648/648** (12 files, +21 vs 627: spawnNearPeers/pinVerify/ipfsSeed). **skyloft** `nix develop` OK (node 24.22.3) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `fps-7702b3c.png` + `ref-pose-7702b3c.png`: white grid, sparse isolated slabs in mostly-open floor (~6 slabs in frame), circular radar, pill HUD ✓. Tank still fails human read: small navy slab, thin stick barrel, track band + corner wheels illegible at spawn zoom (code has track loop/dome/mantlet + `#0e62c4` + r0.23 barrel per 2be8679, but silhouette/colour/scale vs saturated chunky reference tank do not land in-frame). Walls read as thick cream bars taller than reference slim slabs. Grid coarse vs reference fine diamond tiles. |
| Infinite maze | ✅ PASS | Maze unit tests in 648; maze.ts 1-line diff since bca4052; BUG-28 agreement phase PASS in p2p (+3.0s). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop+mobile screenshots; mobile-touch radar asserts PASS. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` (mouse-slew 180°/920ms) PASS, zero page errors in passing legs. |
| Mobile touch | ✅ PASS | **30/30** PASS incl. `:82` portrait pullback `>1.5` (BUG-QA-BCA-1 cleared). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n:480, median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5, ANGLE RTX 2060}`; mobile 390×844 `{59.9fps, p95 16.7ms}`. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 for CID `bafybeic…b4m`; `:8451/bootstrap.json` commit=`7702b3c` matches HEAD; delegated routing returns skyloft provider for this CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host legs: **51 blocks fetched on both legs**. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` full PASS: both-online +3.0s, mesh+roster+BUG-28 +3.0s, generic-fire +5.1s, avenue +35.2s, **remote-hit shot#1 alignErr 0.022 seen=true**, direct `webrtc`, hop=yes exactly-once +47.7s. New `spawn-near-closest` test PASS (real ping RTT + injected-RTT anchor flip, seeded ring placement). |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh, HTTPS mesh, `:8453` WSS-only, Safari-class (no WT), RTC-less+WT-less, WebKit engine, Safari<16 surface, hung-IDB fallback. |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context. |
| Spawn-near-closest (new) | ⚠️ PARTIAL (helpers only) | Unit 648 incl. `spawnNearPeers.test.ts` + injected-RTT E2E PASS, but **not wired into GameScene first-spawn** (documented handoff). Real joiners still spawn at (0,0); ring placement unproven for a genuine second human join. `@libp2p/ping` is the only caret-ranged dep (`^3.1.20`). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 3rd pair) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 120s hold: `QACastle7702` (hyrulecastle RTX slot `qa-7702-xcast`, in-slot `npm ci`) rostered `QASky7702` **+6.1s**, held to FINAL +121.3s rostered=true, 51 blocks, `webrtc` seen, errors=0; `QASky7702` (skyloft flock) rostered castle **+11.9s**, held through +123.2s (`webtransport,wss,circuit-relay,webrtc`, 51 blocks, errors=0). Fastest reciprocal rostering to date; a foreign `FPS Probe` peer (parallel builder) visible in castle FINAL board — QA pair unaffected. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/overrides/`file:` deps; upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/*`/`@helia/*` exact except new `@libp2p/ping ^3.1.20` caret — pin exactly for fleet consistency). No js-libp2p patch/fork; spawn-near uses upstream `@libp2p/ping` + pure helpers, no hand-rolled protocol. |

## Defects (exact repro, prioritized)

### BUG-QA-7702-1 (P1 visual, human's #1 directive, carried BUG-QA-BCA-2) — tank silhouette still doesn't read like reference at spawn zoom
```text
fps-7702b3c.png + ref-pose-7702b3c.png (hyrulecastle) vs docs/reference/arena-view.jpg:
- Openness FIXED: ~6 isolated slabs, most of frame open white floor, long sightlines.
- Tank: small navy slab centre-frame, thin stick barrel, flat turret read.
  Reference/human 2026-12-15 13:45: saturated chunky toy-blue hull, low wide DOMED turret,
  short THICK barrel+mantlet, CONTINUOUS charcoal track band wrapping BIGGER corner wheels.
  Code DOES contain track loop + corner wheels + dome + mantlet + #0e62c4 hull + r0.23 barrel
  (2be8679) — but at shipped (26,22,26) spawn framing none of track-band/corner-wheel/dome
  reads in-frame; tank fraction ~5-8% of frame height, well under reference tank.
- Walls: thick cream bars taller than reference slim slabs (~1.2-1.6x tank height target).
- Grid: coarse lines vs reference fine diamond tiles.
```
Fix is Lane-1 visual-only (silhouette/colour/scale at the actual spawn framing, judged same-pose heading screen-left vs reference). Keep openness + FPS 59.9 + collider/muzzle math unchanged. A close-up crop alone is not acceptance — judge in the spawn screenshot. Note the tension: shipped camera makes the tank ~8–10% frame height by directive, at which wheel/track legibility is marginal by construction; either thicken/proud-out the running gear further or accept a slightly tighter spawn framing — builder/human call, but judge the spawn shot.

### GAP-QA-7702-2 (P2 feature-incomplete, documented handoff) — spawn-near-closest not wired into first spawn
```bash
grep -rn "spawnNearPeers\|pickSpawnAnchor\|spawnNearClosestPeer" src/components src/hooks src/App.tsx  # no hits
grep -rn "spawnNearPeers" src --include="*.tsx" --include="*.ts" | grep -v test  # only netClient.ts:3191 comment
```
Helpers (`src/lib/spawnNearPeers.ts`: anchor pick direct>RTT>id, seeded [8,11,14]u ring, wall/hull legality, solo fallback) + `measurePeerRtts` in netClient are unit+E2E proven in isolation (injected RTT), but GameScene first-spawn does not consume them, so a real second joiner still lands at default (0,0) instead of near its closest peer. Lane-1 wiring slice is owed (MEMORY handoff); QA cannot verify live ring placement until wired. Also pin `@libp2p/ping` exactly (`^3.1.20` → `3.1.20`-style) to match every other `@libp2p/*` pin.

### Nit (P3, carried) — smoke `latest.png` end-state is still the injected-error pill
`tests/smoke.spec.ts:969` screenshots `latest.png` right after BUG-34 injection (`latest-7702b3c.png`: ERROR pill `UnsupportedListenAddressesError…`, HP 66/100, "Hit by E2E!"). Assertions correct; screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / clear + re-shot. (`latest.png` is gitignored; committed copy is `latest-7702b3c.png`.)

### Watch (P2 shared-arena hygiene) — parallel builder probes visible in live arena
Castle FINAL board showed foreign `FPS Probe` peer from concurrent builder work on the same live CID. QA pair rostering was unaffected this run (fastest ever: +6.1s/+11.9s). Keep namespacing/short holds for builder spawn shots on the live CID.

### Watch (P2 host) — `/hop` durability still config-unproven (7th audit)
`/hop` present at start (7th consecutive audit) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS/WebRTC even in no-hop case.

## Cleared / holding since `bca4052`
- ✅ BUG-QA-BCA-1 portrait pullback gate fixed (`>1.5`) — mobile-touch 30/30, span/projection asserts execute live.
- ✅ Relay predicate `>=1` holds — prod-kubo 10/10.
- ✅ Delegated-routing allowlist + `verify-published --check-delegated` — skyloft provider 200 for live `7702b3c` CID; `cid.contact` 404 IPNI-separate (13th fleet re-verification per builder).
- ✅ Bitswap strict PASS; p2p full PASS (alignErr 0.022, hop exactly-once, spawn-near E2E); public-bootstrap 2/2; FPS 59.9 all probes; cross-host reciprocal (direct `webrtc`, 51 blocks both legs); `/hop` present (7th audit); no js-libp2p patches.

## Prioritized Fixes for the Builder
1. **Lane 1 (human #1):** tank silhouette at spawn framing — saturated chunky hull, legible continuous track + tall corner wheels, domed turret, thick short barrel; slim walls toward ~1.2–1.6× tank height; finer grid. Judge same-pose vs `arena-view.jpg` in the spawn screenshot. Keep openness + FPS 59.9.
2. **Lane 1 (wire the handoff):** consume `spawnNearClosestPeer`/`measurePeerRtts` at GameScene first-spawn (solo (0,0) fallback preserved); add a live two-peer E2E asserting ring `[8,11,14]u` placement for a real (non-injected) joiner. Pin `@libp2p/ping` exactly.
3. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection.
4. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable (watch item, 7th audit).
5. **Shared-arena hygiene:** namespace/time-box builder probes hitting the live CID so QA cross-host windows stay clean.
6. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); unit 648; `verify-published`==HEAD gate — live pointer already at `7702b3c`.

## Human Requests
- **Lane 1:** execute the tank-silhouette read at spawn zoom (continuous track + tall corner wheels legible in-frame, domed turret, thick barrel, saturated chunky hull); openness is now correct — keep it.
- **Lane 1:** wire spawn-near-closest into GameScene first-spawn (helpers + ping measurement already shipped); prove live ring placement with a real second joiner.
- **Host/Kubo watcher:** `/hop` held 7th consecutive audit — make it config-durable across restarts.
- **Lane 0:** pin `@libp2p/ping` exactly like the rest of the `@libp2p/*` fleet (currently `^3.1.20`).
