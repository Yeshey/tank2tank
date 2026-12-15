# QA Report — Tank2Tank @ `bca4052`

- **Tested commit:** `bca4052925188711a7bd1c837ee9a98be63f5da5` (branch `t3/b431239d`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-bca-build`, `qa-bca-visual`, `qa-bca-visual2`, `qa-bca-p2p`, `qa-bca-xcast2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop --command`, after local `npm ci`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start.
- **Pinned CID tested:** live `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` reports `commit: bca4052`, CID `bafybeielm7ijfek4x5lprarppcsjcekfkizpgefm7awxbbx2bpseekl3zm`; served **200** on `:8181` and `:8452`. Delegated routing (`https://delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo as provider.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`) — 6th consecutive audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`).
- **Screenshots (committed):** `fps-bca4052.png` (desktop fps-probe spawn/drive frame), `fps-bca4052-mobile.png` (390×844 fps-probe), `latest-bca4052.png` (smoke end-state — see nit), `ref-pose-bca4052.png` (smoke juice-idle copy).

## Verdict: **PARTIAL**

Functionally the strongest audit yet: build/lint/unit **627/627**, P2P batch **14/14** (full `p2p.spec` incl. remote-hit alignErr 0.002 + direct `webrtc` + hop exactly-once; `prod-kubo` 10/10 incl. the relay-predicate fix and WebKit/Safari-class legs; `prod-kubo-bitswap` strict seeding; `public-bootstrap` 2/2), FPS **59.9 / p95 16.7–16.8 ms** desktop+mobile+drive on RTX 2060, and a **reciprocal cross-host pair** skyloft↔hyrulecastle on the pinned CID (castle rostered sky +16.2s, sky rostered castle +21.1s, direct `webrtc` both legs, errors=0 both). Maze openness improved again: single-cell slabs (`gap16`) + camera `(26,22,26)` — spawn frame is now sparse isolated slabs in open floor like the reference.

Two things keep this from PASS: **(1) one deterministic E2E failure** — `mobile-touch.spec.ts:82` still gates portrait pullback `> 2` (line 129) from the old `(19,16,19)` camera; at `(26,22,26)` the live value is **1.760** (unit suite was updated to `>1.5 … ~1.76x`, the E2E gate was not). Reproduced twice (full batch + isolated rerun). The downstream span/projection asserts never execute because of it. **(2) tank visual fidelity still does not read like `arena-view.jpg` at spawn zoom** — `TankModel` does now contain the continuous track loop + 1.6× corner wheels + dome/mantlet/thickish barrel in code, but in `fps-bca4052.png` the tank is a small navy slab with a thin stick barrel; treads/wheels/corn wheels are not legible at this framing, and the hull does not read saturated chunky toy-blue. Openness/slab spacing is fixed; tank silhouette is the remaining human-directive gap. Carried nit: smoke `latest.png` end-state is still the injected BUG-34 error pill.

### vs prior audit (`d33d094` PARTIAL)
- **Cleared:** BUG-QA-D33-2 exact-`'1'` relay predicate — now `p2pStatusRelayPeersAtLeastOne` (`>=1`), prod-kubo 10/10. Delegated-routing allowlist + `verify-published --check-delegated` hold (skyloft provider 200 for live CID). Bitswap strict PASS. WALL openness advanced (gap16 single-cell slabs, spawn 3 runs/6 blocks).
- **New:** BUG-QA-BCA-1 portrait-pullback E2E gate stale vs new camera (deterministic fail, see below).
- **Still open:** tank silhouette legibility vs reference at spawn zoom; smoke `latest.png` BUG-34 end-state; `/hop` incidental (6th audit present, AutoNAT).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-bca-build`: `npm ci` + build (chunk-size warnings only) + lint clean + unit **627/627** (11 files). **skyloft** `nix develop` OK (node 24.22.3) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `fps-bca4052.png`: white grid, sparse upright slabs in mostly-open floor, circular radar, pill HUD ✓ openness/sightlines now match reference. Tank still fails human 2026-12-15 read: small navy slab hull, thin stick barrel, track band + corner wheels illegible at spawn zoom (code has loop/dome/mantlet, but silhouette/colour/scale vs saturated chunky reference tank do not land in-frame). Walls read as thick cream bars, taller than reference slim slabs. Grid still coarse vs reference fine diamond tiles. |
| Infinite maze | ✅ PASS | Maze unit tests in 627 incl. gap16 spacing/connectivity; BUG-28 agreement phase PASS in p2p (+3.9s). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Radar visible desktop+mobile screenshots; mobile-touch radar asserts pass except the one pullback-gated test (BUG-QA-BCA-1). |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` (mouse-slew 180°/920ms) in visual batch, zero page errors in passing legs. |
| Mobile touch | ⚠️ PARTIAL | 30/31 mobile-touch tests PASS (floating sticks, screen-relative drive, FIRE, HUD no-clip). 1 deterministic FAIL: `mobile-touch.spec.ts:82` pullback `>2` got `1.760` (BUG-QA-BCA-1). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5, ANGLE RTX 2060}`; mobile 390×844 `{59.9fps, p95 16.7ms}`; drive-probe `{59.9fps, p95 16.8ms, over20=0}`. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 for CID `bafybeiel…3zm`; `:8451/bootstrap.json` commit=`bca4052` matches HEAD; delegated routing returns skyloft provider for this CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host legs: castle 51 blocks fetched, sky up to 30. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` full PASS: both-online +3.8s, mesh+roster+BUG-28 +3.9s, generic-fire +5.9s, avenue +35.0s, **remote-hit shot#1 alignErr 0.002 seen=true**, direct `webrtc`, hop=yes exactly-once +47.6s. |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh, HTTPS mesh, `:8453` WSS-only, Safari-class (no WT), RTC-less+WT-less, WebKit engine, Safari<16 surface, hung-IDB fallback. Relay predicate `>=1` fix verified (BUG-QA-D33-2 cleared). |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 2nd pair) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 120s hold: `QACastleBca` (hyrulecastle RTX slot `qa-bca-xcast2`, after in-slot `npm ci`) rostered `QASkyBca2` **+16.2s** (one 5s flap +21.2s, re-rostered +26.2s, held to FINAL +121.4s rostered=true, 51 blocks, `webrtc` seen, errors=0); `QASkyBca2` (skyloft flock) rostered castle **+21.1s**, held through +118.2s (`webtransport,wss,webrtc`, errors=0); its FINAL rostered=false at +124s is castle's 120s hold expiring — shutdown artefact. First pair attempt failed tooling-side only (castle slot missing `@playwright/test` → exit 2; sky leg alone read foreign `SpawnShot` from a parallel builder probe). |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/*`/`@helia/*` exact). Fleet uses upstream surfaces only (dnsaddrResolver, delegated routing, `FaultTolerance.NO_FATAL` class guards). No js-libp2p patch/fork found. |

## Defects (exact repro, prioritized)

### BUG-QA-BCA-1 (P1 test, deterministic) — mobile portrait pullback gate `> 2` stale vs `(26,22,26)` camera
```bash
# hyrulecastle slot qa-bca-visual (full batch) and qa-bca-visual2 (isolated rerun), both:
TANK2TANK_E2E_PORT=41853 npx playwright test tests/mobile-touch.spec.ts:82
# Error: expect(received).toBeGreaterThan(expected)  Expected: > 2  Received: 1.7601549241753618
#   at tests/mobile-touch.spec.ts:129 (30s poll timeout)
grep -n "toBeGreaterThan(2)" tests/mobile-touch.spec.ts        # :129
grep -n "cameraPullbackForAspect(portrait)" -A3 src/constants.test.ts  # unit updated: expect(scale).toBeGreaterThan(1.5) // ~1.76x at (26,22,26)
sed -n '1445,1455p' src/constants.ts  # scale = 24 / (aspect * verticalSpan); larger base offset => smaller scale, same absolute framing
```
Root cause: commit `f918def` moved `BASE_CAMERA_OFFSET (19,16,19)->(26,22,26)` (~1.37× distance) and updated the unit pin to `>1.5`, but the E2E gate at `mobile-touch.spec.ts:129` still requires `>2` from the old framing. Absolute portrait framing is preserved (1.37×1.76 ≈ 2.41 vs old 2.39) and unit asserts `wideSpan >= CAMERA_MIN_HORIZONTAL_SPAN`; however the E2E's own downstream span/projection asserts (lines ~130–160) now never run, so portrait framing has **no live-browser proof** this commit. Fix: align gate to `>1.5` (matching unit) *and* keep/strengthen the span+projection asserts below it — or replace the absolute gate with the span assert directly. Do not just lower blindly without the projection check executing.

### BUG-QA-BCA-2 (P1 visual, human's #1 directive, carried) — tank silhouette still doesn't read like reference at spawn zoom
```text
fps-bca4052.png (hyrulecastle fps-probe) vs docs/reference/arena-view.jpg:
- Openness FIXED: ~4 isolated slabs, most of frame open white floor, long sightlines (gap16 + (26,22,26)).
- Tank: small navy slab, thin stick barrel pointing screen-left, turret reads flat.
  Reference/human 2026-12-15 13:45: saturated chunky toy-blue hull, low wide DOMED turret,
  short THICK barrel+mantlet, CONTINUOUS charcoal track band wrapping BIGGER corner wheels.
  Code DOES contain pooledTrackLoopGeometry + WHEEL_CORNER_RADIUS_FACTOR 1.6 + dome + mantlet
  + BARREL_RADIUS 0.19 (TankModel.tsx, constants.ts) — but at the shipped spawn framing none
  of track-band/corner-wheel/dome reads in-frame; tank fraction also looks <8-10% in this frame.
- Walls: thick cream bars taller than reference slim slabs (~1.2-1.6x tank height).
- Grid: coarse lines vs reference fine diamond tiles.
```
Fix is Lane-1 visual-only (silhouette/colour/scale at the actual spawn framing, judged same-pose heading screen-left vs reference). Keep gap16 openness + FPS 59.9 + collider/muzzle math unchanged. A close-up crop alone is not acceptance — judge in the spawn screenshot.

### Nit (P3, carried) — smoke `latest.png` end-state is still the injected-error pill
`tests/smoke.spec.ts:966-969` screenshots `latest.png` right after BUG-34 injection (`latest-bca4052.png`: ERROR pill `UnsupportedListenAddressesError…`, HP 66/100, "Hit by E2E!"). Assertions correct; screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / clear + re-shot. (`latest.png` is gitignored; committed copy is `latest-bca4052.png`.)

### Watch (P2 tooling) — fresh runner slot needs in-slot `npm ci` for probe scripts too
First cross-host castle leg (`qa-bca-xcast`, no `npm ci`): `cross-host-probe.mjs` exited 2 `Cannot find package '@playwright/test'`. Rerun with in-slot `npm ci` (`qa-bca-xcast2`) passed reciprocally. Same class as prior audits' fresh-slot discipline. Runner-side fix: always `npm ci`/link cached deps in-slot when the command imports `@playwright/test` directly.

### Watch (P2 shared-arena hygiene) — parallel builder probes visible in live arena
During cross-host legs both scoreboards also showed foreign `SpawnShot` / `DriveProbe` peers from concurrent builder work on the same live CID arena. Rostering of the QA pair was unaffected, but concurrent probes on the production arena can flap rosters (castle 5s flap at +21.2s). Consider namespacing/short holds for builder spawn shots on the live CID, or judging cross-host on a quiet window.

### Watch (P2 host) — `/hop` durability still config-unproven (6th audit)
`/hop` present at start (6th consecutive audit) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS/WebRTC even in no-hop case.

## Cleared / holding since `d33d094`
- ✅ BUG-QA-D33-2 relay predicate fixed (`>=1`, unit-pinned) — prod-kubo 10/10, no exact-'1' flake.
- ✅ Delegated-routing allowlist + `verify-published --check-delegated` — skyloft provider 200 for live `bca4052` CID through the gate.
- ✅ WALL openness advanced (gap16 single-cell slabs + (26,22,26) camera; spawn frame sparse like reference).
- ✅ Bitswap strict PASS; p2p full PASS (alignErr 0.002, hop exactly-once); public-bootstrap 2/2; FPS 59.9 all probes; cross-host reciprocal (direct `webrtc`, 51 blocks castle leg); `/hop` present (6th audit); no js-libp2p patches.

## Prioritized Fixes for the Builder
1. **Test owner (quick):** fix `mobile-touch.spec.ts:129` pullback gate to match `(26,22,26)` (`>1.5`, aligned with `constants.test.ts`) and ensure the span/projection asserts below execute live — portrait framing currently has unit proof only.
2. **Lane 1 (human #1):** tank silhouette at spawn framing — saturated chunky hull, legible continuous track + tall corner wheels, domed turret, thick short barrel; slim walls toward ~1.2–1.6× tank height; finer grid. Judge same-pose vs `arena-view.jpg` in the spawn screenshot. Keep gap16 openness + FPS 59.9.
3. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection.
4. **Runner tooling:** in-slot `npm ci` (or cached-deps link) for direct `@playwright/test` probe scripts on fresh slots.
5. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable (watch item, 6th audit).
6. **Shared-arena hygiene:** namespace/time-box builder probes hitting the live CID so QA cross-host windows stay clean.
7. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); unit 627; `verify-published`==HEAD gate — live pointer already at `bca4052`.

## Human Requests
- **Test owner:** align the portrait-pullback E2E gate (`tests/mobile-touch.spec.ts:129`) with the `(26,22,26)` camera and restore live span/projection proof.
- **Lane 1:** execute the tank-silhouette read at spawn zoom (continuous track + tall corner wheels legible in-frame, domed turret, thick barrel, saturated chunky hull); openness/gap16 is now correct — keep it.
- **Host/Kubo watcher:** `/hop` held 6th consecutive audit — make it config-durable across restarts.
- **Runner owner:** fresh slots need in-slot `npm ci` for `cross-host-probe.mjs`-style direct imports (exit 2 recurred on `qa-bca-xcast`).
