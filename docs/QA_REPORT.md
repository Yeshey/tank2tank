# QA Report — Tank2Tank @ `d33d094`

- **Tested commit:** `d33d094f520edb37ec10416ddd2d5fd0df292bc6` (branch `t3/0411b38e`)
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-d33-build`, `qa-d33-visual3`, `qa-d33-p2p`, `qa-d33-xcastle`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start.
- **Pinned CID tested:** live `:8451/bootstrap.json` reports `commit: d33d094`, CID `bafybeih5rrj25a2qwjq2w4kwbkii5yk3wuqdg3tojjkxkidui4c5v4o6rm`; served 200 on `:8181` and `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, still pinned at audit end. Delegated routing (`https://delegated-ipfs.dev/routing/v1/providers/<CID>`) returns skyloft Kubo as provider.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`) at start (5th consecutive audit).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`).
- **Screenshots (committed):** `latest-d33d094.png` (smoke end-state — see nit), `fps-d33d094.png` + `fps-d33d094-mobile.png` (hyrulecastle fps-probe frames).

## Verdict: **PARTIAL**

Functionally this is the cleanest audit yet: build/lint/unit **609/609**, visual batch **36/36** (FPS 59.9, p95 16.7 ms desktop+mobile+drive on RTX 2060), P2P batch **14/14** (p2p full incl. remote-hit alignErr 0.001 + direct `webrtc`; prod-kubo incl. the two-browser Kubo mesh with the new narrow fleet-DoH allowlist; prod-kubo-bitswap strict seeding; public-bootstrap 2/2), and a **reciprocal cross-host pair** skyloft↔hyrulecastle on the pinned CID (castle rostered sky +26.2s, sky rostered castle +13.5s, direct `webrtc` both legs, errors=0 both). Maze openness is visibly fixed: `WALL_MIN_GAP=8u` thinning (#29953733) makes the spawn frame sparse slabs in open floor, like the reference. Two things keep this from PASS: **(1) visual fidelity of the tank/walls/grid still does not match `arena-view.jpg`** — the human's 2026-12-15 directives (continuous track wrapping tall corner wheels, chunky saturated toy tank, domed turret, thick short barrel; slimmer slabs; fine diamond grid) have not landed in `TankModel`/presentation (no TankModel change in `85b07ea..d33d094`); at spawn zoom the tank still reads as a pale-blue slab + flat plate + stick barrel on a black pod. **(2) the prod-kubo relay poll is still an exact-`'1'` predicate** (`tests/prod-kubo.spec.ts:79,83`) even though its comment says `>=1` — it passed this audit only because the poll window won the race before publics connected (cross-host legs read `relayPeers=5`); at `85b07ea` the same predicate failed deterministically as BUG-QA85-1. The DoH allowlist fix (#29953753, QA94-1) is verified working in the passing mesh test, but the relay predicate remains a latent flaky gate. Tooling noise (not product): reused runner slots hit stale `.e2e-preview-port` → `ERR_CONNECTION_REFUSED` and one webServer exit-143; fresh slot + `npm ci` + pinned `TANK2TANK_E2E_PORT` ran clean (below).

### vs prior audit (`85b07ea` PARTIAL)
- **Cleared:** BUG-QA85-1's downstream DoH assertion — `nonFleetExternalRequests` allowlist (#29953753) lets prod-kubo mesh complete and pass external-requests gate. WALL spacing (#29953733, `WALL_MIN_GAP=8`, candidates back to 0.34, spawn R16) verified in unit (609) + spawn screenshots. Post-walk broker-drop pin fixes (#29953754/#29953755) — pin + announce live for the `d33d094` CID (§ delegated providers = skyloft).
- **Still open:** exact-`'1'` relay predicate at `prod-kubo.spec.ts:79,83` (passed by race this time; failed `5 relay` at 85b07ea); tank/wall/grid visual fidelity vs reference; smoke `latest.png` end-state is still the injected BUG-34 error pill; `/hop` still incidental (AutoNAT), now 5th audit present.
- **Tooling noise (not product):** first visual attempts on reused slot `qa-d33-visual` died `net::ERR_CONNECTION_REFUSED` (stale port file / webServer exit 143) and a fresh slot without `npm ci` died `@playwright/test` not found; clean rerun on fresh slot `qa-d33-visual3` with pinned port `41841` passed 36/36. Same class as prior audits — runner still needs the `npm ci` + fresh-port discipline.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa-d33-build`: `npm ci` + build (chunk-size warnings only) + lint clean + unit **609/609** (11 files, +10 vs 85b07ea). **skyloft** `nix develop` OK (node 24.22.3) for cross-host sky leg. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `fps-d33d094.png`: elevated iso overview, white grid, circular radar, pill HUD, blue tank. Openness now matches reference (sparse upright slabs, most of frame open floor, long sightlines ✓). Fails human 2026-12-15 directives: tank is a pale-blue slab with flat diamond plate + thin stick barrel on a flat black pod — no continuous track band wrapping tall corner wheels, no domed turret, no thick short barrel (reference: saturated chunky toy tank); walls still thick cream bars towering vs reference slim slabs ≈ tank height; grid coarse graph-paper vs reference fine diamond tiles. `latest-d33d094.png` end-state is the injected BUG-34 pill (smoke timing nit). Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 609 incl. `WALL_MIN_GAP` spacing (≥8u surface gap) + connectivity; BUG-28 agreement phase PASS in p2p (+3.1s). Deterministic same-world both peers. |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass in 36/36. |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` + `smoke.spec.ts` (mouse-slew 180°/917ms) in 36/36 visual batch, zero page errors. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` in 36/36 (floating sticks, screen-relative drive, FIRE button, HUD no-clip). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5, ANGLE RTX 2060}`; mobile 390×844 `{59.9fps, p95 16.7ms}`; drive-probe `{59.9fps, p95 16.7ms, over20=0}`. Meets ≥55fps / p95≤20ms. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181` and `:8452` both 200 (relative `./assets/...`); CID `bafybeih…4c5v4o6rm` pinned at audit end; delegated routing returns skyloft provider for this CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host legs: 51 blocks fetched both. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` full PASS: both-online +3.1s, mesh+roster+BUG-28 +3.1s, generic-fire +5.1s, avenue +12.7s, **remote-hit shot#1 alignErr 0.001 seen=true**, direct `webrtc`, hop=yes exactly-once +25.1s. |
| Same-host P2P (prod Kubo) | ✅ PASS w/ latent flake | `prod-kubo.spec.ts` 10/10 PASS incl. two-browser mesh (now reaches + passes GAP-1/webrtc and narrow-DoH external-requests assertions, #29953753). **Latent:** lines 79/83 still require `relayPeers==='1'` — passed by poll race; fleet peers legitimately read 5 (see BUG-QA-D33-2). |
| Public-fleet slice | ✅ PASS | `public-bootstrap.spec.ts` 2/2 PASS: skyloft REMOVED → publics mesh; delegated-routing providers in browser context. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal) | Simultaneous `cross-host-probe.mjs` pair on pinned CID, 120s hold: `QACastleD33` rostered `QASkyD33` **+26.2s** (one 5s flap at +31s while a foreign `Probe` peer churned, re-rostered +36.2s, held to FINAL +121.3s rostered=true, 51 blocks, direct `webrtc`, errors=0, rc=0); `QASkyD33` rostered castle **+13.5s**, held through +108s (direct `webrtc`, 51 blocks, errors=0); its FINAL rostered=false at +125s is after the castle leg's 120s hold expired and its browser closed — peer-shutdown artefact, not churn during overlap. rc=1 on sky leg for that reason only. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps (checked `package.json`); exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/*` exact, `@helia/*` exact). Fleet uses upstream surfaces only (dnsaddrResolver, delegated routing). Deadline guards wrap upstream calls, no protocol fork, no js-libp2p patch. |

## Defects (exact repro, prioritized)

### BUG-QA-D33-1 (P1 visual, human's #1 directive) — tank/walls/grid still don't read like `arena-view.jpg`
```text
hyrulecastle qa-d33-visual3 fps-probe screenshot (fps-d33d094.png) vs docs/reference/arena-view.jpg:
- Tank: pale-blue slab hull + flat diamond plate turret + thin stick barrel on flat black pod,
  5 small equal discs barely legible at spawn zoom. Reference/human directive 2026-12-15 13:45:
  saturated chunky toy-blue hull, low wide DOMED turret, short THICK barrel with mantlet,
  CONTINUOUS charcoal track band (stadium loop) wrapping BIGGER corner wheels (~1.4-1.7x middle),
  3-4 smaller pale road wheels inside the loop. None of this is in TankModel (unchanged 85b07ea..d33d094).
- Walls: thick cream inflated bars, taller/wider than reference slim upright slabs (~1.2-1.6x tank height, flat top).
- Grid: coarse graph-paper lines vs reference fine diamond tile pattern.
```
Spawn openness itself is now correct (WALL_MIN_GAP) — do not regress it. Fix is Lane-1 visual-only remodel (pooled geometry + constants; collider/physics/muzzle math unchanged), judged in the spawn screenshot at ~8–10% tank frame height, same-pose heading screen-left vs reference.

### BUG-QA-D33-2 (P1 test, latent flake) — prod-kubo relay poll still exact-`'1'`
```bash
grep -n "split(':')\[4\] === '1'" tests/prod-kubo.spec.ts   # lines 79, 83 — comment at :74 says relayPeers>=1, code still ==='1'
# Passed this audit (14/14 batch) only by race: poll succeeds at relayPeers=1 before the 4 Amino
# publics connect. Cross-host legs in the same audit read relayPeers=5 (status=online:…:5:…).
# At 85b07ea this predicate failed deterministically (BUG-QA85-1, snapshot '5 relay').
```
Fix: parse int and require `>= 1` at lines 79/83, aligning code with its own comment. Product behaviour is correct ("5 relay" HUD is truthful); only the test predicate is wrong. DoH allowlist (#29953753) is verified — do not reopen QA94-1.

### Nit (P3, carried) — smoke `latest.png` end-state is the injected-error pill
`tests/smoke.spec.ts:969` screenshots `latest.png` after BUG-34 injection (`UnsupportedListenAddressesError` pill, HP 66/100, "Hit by E2E!"). Assertions correct; screenshot timing wrong for visual judgment. Fix: capture clean arena earlier / clear + re-shot. Judge visuals from `fps-d33d094.png` meanwhile. (`latest.png` itself is gitignored/working-file; committed copy is `latest-d33d094.png`.)

### Watch (P2 host/tooling) — runner slots still need `npm ci` + fresh pinned port
Reused slot: `net::ERR_CONNECTION_REFUSED` on stale `.e2e-preview-port`; fresh slot w/o `npm ci`: `@playwright/test` not found; one webServer start exit 143. Clean path (fresh slot + `npm ci` + `TANK2TANK_E2E_PORT=<unique>`) passed 36/36 + 14/14. Runner-side fix: always `npm ci` in-slot and clear/pin port per slot. Not product.

### Watch (P2 host) — `/hop` durability still config-unproven
`/hop` present at start (5th consecutive audit) but still incidental (AutoNAT), not config-pinned. Keep human watcher request open. Not blocking: prod mesh + cross-host pass via WebTransport/WSS even in no-hop case.

## Cleared / holding since `85b07ea`
- ✅ QA94-1 DoH decision implemented + verified (narrow fleet-TXT allowlist, prod-kubo mesh passes end-to-end); QA85-1's downstream assertions now execute.
- ✅ WALL_MIN_GAP openness (unit 609 + spawn screenshots: sparse slabs, long sightlines); pin-time announce live (delegated providers = skyloft for `d33d094` CID); Bitswap strict PASS; p2p full PASS (alignErr 0.001, hop exactly-once); public-bootstrap 2/2; FPS 59.9 all probes; cross-host reciprocal (direct `webrtc`, 51 blocks both legs); `/hop` present (5th audit); no js-libp2p patches.

## Prioritized Fixes for the Builder
1. **Lane 1 (human #1):** tank remodel per 2026-12-15 13:45 directive — continuous track loop + tall corner wheels, domed turret, thick short barrel, saturated chunky hull; slim walls to ~1.2–1.6× tank height; fine diamond grid. Judge by same-pose spawn screenshot vs `arena-view.jpg`. Keep WALL_MIN_GAP openness + FPS 59.9.
2. **Lane 0:** prod-kubo relay predicate `>= 1` (lines 79/83) — one-line test fix, removes the latent flake that bit at 85b07ea.
3. **Smoke screenshot timing (nit):** clean `latest.png` before BUG-34 injection.
4. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` config-durable (watch item, 5th audit).
5. **Runner tooling:** fold `npm ci` + per-slot pinned port into fresh-slot path in `tank2tank-run-remote.sh`.
6. **Keep (regression-guard):** fps asserts (59.9/p95 16.7); `verify-published`==HEAD gate — live pointer already at `d33d094`.

## Human Requests
- **Lane 1:** execute the 2026-12-15 tank-remodel directive (continuous track + tall corner wheels + domed turret + thick barrel) and wall-slimming/grid-fidelity work; openness/WALL_MIN_GAP is now correct — keep it.
- **Lane 0:** fix the exact-`'1'` relay predicate to `>=1` (`tests/prod-kubo.spec.ts:79,83`) so the fleet-era mesh can't flake the gate again.
- **Host/Kubo watcher:** `/hop` held 5th consecutive audit — make it config-durable across restarts.
- **Runner owner:** fresh slots need `npm ci` + a fresh/pinned preview port (stale `.e2e-preview-port` → `ERR_CONNECTION_REFUSED` recurred) — fold into runner or document the prefix.
