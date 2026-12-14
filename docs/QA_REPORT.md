# QA Report — Tank2Tank @ `4157c6b`

- **Tested Commit:** `4157c6b` — `feat(M1 mobile): verify twin-stick touch controls on 390x844 (#29953582)` over `83e8aca` (camera pull-back `(16,22,16)` FOV38 45° iso) + `86539ed` (bootstrap.json in CID, single cached probe — QA BUG-13) over `2d161ee`.
- **Branch / worktree:** `t3/9a5c9b39` at `/home/yeshey/.t3/worktrees/tank2tank/t3-9a5c9b39-8fdee53676429a70`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`, load avg ~11 — another agent's build was running concurrently, which matters for the p2p flake analysis below). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout/124 ×3 checks — cross-host skipped per directive, `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeicnfx2okfztkqkflzygpxdhpxal7tlr7ogar22byztripslv7r3qm` — recursive pin ✅, `:8181` + HTTPS `:8452` 200, and **byte-identical to fresh `4157c6b` dist** (`index.html` diff empty; `index-YeR9M5YI.js`/`vendor-libp2p-U5KQ8Qh7.js`/`vendor-three-BBKPKMcX.js`/`vendor-rapier-BodjHcp2.js` hashes match). Stale-pin defect from @2d161ee:**FIXED**. In-CID `bootstrap.json` 200 on both gateways, byte-identical to `public/bootstrap.json`.
- **Method:** 3 parallel sub-agent probes (build+unit, code audit, Kubo — all in worktrees/readonly); parent ran Playwright sequential on ports 4173/14001-14003 (verified free before/after), cleanup via trap/kills, `node_modules`/`dist`/`test-results` removed. No app source modified; only this report + `docs/screenshots/*4157c6b.png`.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (Deleted close-up reference is **not** used/referenced.)

## Verdict: **PARTIAL**

Real progress on every @2d161ee P1: **camera ✅** (spacious 45° diagonal iso, maze on all sides, tank ~10% of frame), **mobile ✅** (twin sticks + centred FIRE, non-overlapping 390×844, simultaneous multi-touch drive+aim+fire E2E pass), **BUG-13 ✅** (bootstrap.json ships in CID, single session-cached `./` probe, zero console errors on gateway peer), **stale pin ✅**, **BUG-11/12 kept ✅** (prod-Kubo HTTPS mesh + webtransport both ways), build/lint/unit **100/100**.

Why PARTIAL, not PASS:
1. **BUG-15 (new, P0/P1) — local-relay `p2p.spec` failed 3/3 runs** (`remote-count` stuck 0; 3rd run didn't even reach `online`). Two prior runs are plausibly load-flake (skyloft load ~11 from a concurrent agent build), but 3/3 deterministic-looking failure after a pass @2d161ee must be treated as a suspected regression from the `netClient.ts` bootstrap-cache change — **needs a clean-host re-run to classify**. Production Kubo topology still meshes, so real players are unaffected today.
2. **BUG-2 (P0, still open) — seeding never completes.** Fresh-pin gateway peer @60s: `online:1:webtransport:…:1:0:0:0:0:2` = `{seeded}:{served}:{fetched}` = `0:0:2` (flapped connecting↔online). No `@helia/verified-fetch`/SW. `ipfsVerified=false` (fetch ✅, seeding ❌). Plus code audit: announce fires once (no per-connect re-announce despite comment), served/fetched counters measure blockstore traffic, not network serves.
3. **Prod-Kubo WS test timeout** (peer B never `online`+relay=1 in 60s) while HTTPS + BUG-13 tests passed in the same run — consistent with host overload, but unproven-clean.

`p2pVerified=false` this run: same-host mesh *was* proven via production Kubo HTTPS (2 peers, webtransport, remote=1 both ways) but the strict local-relay spec that previously proved direct-WebRTC upgrade failed 3/3, so the full P2P claim (incl. direct upgrade) is not re-verified at this commit. `ipfsVerified=false` (seeding), `crossHostVerified=false` (castle off).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 all steps (parent + sub-agent, ~115s). Chunk warnings only (rapier 2.10MB, libp2p 925kB, three 697kB). `base:'./'` ✅. Fresh dist == pinned CID (byte-identical index). |
| Unit tests (`npm run test`) | ✅ PASS | **100/100** (constants 50, netClient 15, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5). Run twice, identical. |
| Smoke E2E (`smoke.spec`) | ✅ PASS | 1 passed in pair run (57.1s for smoke+mobile), zero page errors, shell fired, sun-rig followed off spawn. Screenshot `latest-4157c6b.png`. |
| Mobile E2E (`mobile-touch.spec`, 390×844 hasTouch) | ✅ PASS | Twin sticks + FIRE visible, HUD pairwise non-overlapping & on-screen, simultaneous 2-point touch drove tank off spawn + fired shell, zero errors. `mobile-4157c6b.png`. Caveat (audit): assertion is `sticks \|\| button` — FIRE-button-under-sticks not isolated. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (best yet) | `latest-4157c6b.png` + `gw-4157c6b.png`: **wide 45° diagonal iso**, white tiled grid floor at 45°, thick rounded off-white/gray maze walls on all 4 sides, soft shadows, blue rounded tank (~8–10% frame), charcoal treads, faint tracks, pill HUD, circular radar. Matches reference framing. 5 wheels not countable at SwiftShader res. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; audit: `WORLD_SEED=1337`, integer-only hash32+mulberry32, per-block seeded backtracker+22% braid, `Math.max` cross-block boundary agreement, no `Math.random`/`Date.now`. Congruent spawn geometry across local/gateway/mobile shots. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Walls fill disc, player centred in all shots; mobile 104px disc non-overlapping. |
| Combat (drive/aim/fire/hit) | ✅ PASS | Smoke shell+dummy; mobile sticks fire; p2p cross-fire not reached this run (remote-count gate). Remote shell receipt still unasserted by specs. |
| IPFS fetch (gateway load) | ✅ PASS (fresh pin) | CID recursive ✅; `:8181`/`:8452` 200 for `/`, index, all assets, `bootstrap.json`; headless entered arena from `/ipfs/<CID>/` HTTPS, HP100, zero console errors. Only 404 anywhere: gateway-root `/bootstrap.json` (never probed by current code). |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Gateway peer (fresh pin): `{seeded}:{served}:{fetched}`=`0:0:2` @60s, state flapping connecting↔online. No verified-fetch/SW (grep 0). Audit: hand-rolled DAG walk (`ipfsSeed.ts:168-183`), one-shot announce (`:186`), Proxy counters = blockstore traffic not network serves (`:41-80`). Counters hidden in `p2p-status` span; visible pill shows state/players/relay/transport only. |
| Same-host P2P via local relay (`p2p.spec`, relay :14001) | ❌ **FAIL 3/3 (BUG-15, new)** | Runs 1–2: both `online`, `remote-count=0` @60s (pill “RELAY ONLY · 0 players · 1 relay · ws”). Run 3: failed earlier — peer A never `online` in 60s. Passed @2d161ee (1.1m). Host load ~11 (concurrent agent build) — re-run on idle host required to classify flake vs regression. Suspect: `netClient.ts` bootstrap-cache diff (explicit `?bootstrap=` path unchanged on inspection — `explicitBootstrap` skips fetch, so probe theory is weak; more likely relay/mesh timing under load, or Helia startup contention). |
| Same-host P2P via production Kubo (`skyloft`) | ⚠️ **2/3** | HTTPS test ✅ meshed both ways (webtransport online, remote=1, players≥1, zero errors). BUG-13 test ✅ (bootstrap 200 + zero console errors). WS test ❌ peer B never `online`+relay=1 in 60s — same-run HTTPS success + load ~11 ⇒ likely overload flake, not topology regression. Kubo healthy: 29 swarm peers, 2 pubsub topics subscribed. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×3. `crossHostVerified:false`. |
| Mobile / touch | ✅ PASS (1 audit caveat) | See mobile E2E row. Audit MEDIUM: touch layout decided once at mount (`GameScene.tsx:320`) — rotate/resize after mount never re-evaluates. LOW: `user-scalable=no` a11y tradeoff; FIRE button pointerId-less. |
| Maintainability / upstream audit | ✅ PASS w/ nits | No js-libp2p patches/forks/`overrides`; exact pins libp2p 3.5.6/helia 7.2.1/@helia/*. Camera/bootstrap/maze match claims exactly. Nits: `ipfsSeed.ts` hand-walk + `as never` casts + one-shot announce; `tagMeshPeers:false`; deny-none `connectionGater` (documented); gossipsub private-surface casts; `^` ranges on three/rapier stack; unused `greenlet`; shadow extent proven only @16:9 (ultrawide corner clip possible); `:8453` WSS listed but host-dead (code self-flags). |

## Prior-bug status (from `2d161ee` report)

| Prior bug | Status at `4157c6b` |
|---|---|
| BUG-13 bootstrap.json | ✅ **FIXED** (`86539ed`): ships in CID (200 both gateways), single session-cached `./bootstrap.json` probe, `../` gone. Gateway peer: zero console errors. Dedicated BUG-13 E2E ✅. |
| Stale pin | ✅ **FIXED**: pinned CID `bafybeicn…` byte-identical to fresh `4157c6b` dist. |
| Camera pull-back | ✅ **FIXED** (`83e8aca`): `(16,22,16)` FOV38, azimuth-aware pan, `SUN_SHADOW_HALF_EXTENT=30`. Screenshot matches reference framing. |
| Mobile touch | ✅ **FIXED** (`4157c6b`): twin sticks + centred FIRE + `touch-action:none`, 390×844 E2E ✅. Audit caveats above. |
| BUG-11 Helia peerstore/roster | ✅ Kept: no `bagqbe…` anywhere; HTTPS mesh exact counts; 100/100 unit incl. peerId regressions. |
| BUG-12 WebRTC upgrade/label | ⚠️ **Unproven this run**: label fix in code, but `p2p.spec` (the direct-upgrade poll) failed before reaching it. Re-prove on clean re-run. |
| BUG-2 Helia seeding | ❌ **Still open** on fresh pin: `seeded=0 served=0 fetched=2` @60s; no verified-fetch/SW; one-shot announce + blockstore-traffic counters (audit). P0. |

## Defects (exact repro, prioritized)

### BUG-15 (new, P0 until classified) — local-relay p2p.spec fails 3/3 (was PASS @2d161ee)
```bash
uptime  # load avg ~11 (concurrent agent vite build on skyloft)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# runs 1-2: both online (1 relay, ws), then:
# Error: expect(remote-count).toHaveText("1") — Received: "0" Timeout: 60000ms (p2p.spec.ts:48)
# run 3: peer A never 'online' within 60s (p2p.spec.ts:42)
```
Prod-Kubo HTTPS mesh in the same window ✅, so discovery/roster code works against Kubo. **First action: re-run on an idle host (or hyrulecastle) before touching code.** If it reproduces clean, bisect `2d161ee..4157c6b` netClient diff (bootstrap cache is the only net-relevant change; explicit-bootstrap path *looks* untouched — verify `dynamicBootstrapCache` can't leak across the two pages/contexts, and that Helia `startIpfsSeed` isn't delaying pubsub join under load).

### BUG-2 (P0) — seeding counters never flip; announce once; counters ≠ network serves
Gateway peer (fresh pin, HTTPS): `online:1:webtransport:12D3KooWKey…:1:0:0:0:0:2` @60s, flapping connecting↔online, zero console errors. Fix: re-announce on `peer:connect` (comment at `ipfsSeed.ts:10` claims upstream does — it doesn't), real Bitswap-outbound served counter (not blockstore `get`s), visible HUD CID/seeded/served, evaluate `@helia/verified-fetch`/SW gateway per AGENTS.md §2. Gate: gateway-blocked fresh peer boots via Bitswap; first peer served>0 against a *network* counter.

### Directive residuals (P1/P2)
Touch layout mount-only (`GameScene.tsx:320` — re-evaluate on resize/orientation/coarse-pointer change); FIRE-button simultaneous-fire assertion (split the `\|\|` in `mobile-touch.spec.ts:98`); `:8453` WSS host-side dead (Serve config — humanRequests); ultrawide shadow coverage; `user-scalable=no` a11y decision.

### P3 residuals
Direct browser↔browser WebRTC through Kubo topology unproven (local-relay poll unreachable this run); remote-shell receipt unasserted; destroyed-tank ease not E2E-exercised; long-drive maze soak + real-GPU FPS not done; rapier 2.1MB chunk; unused `greenlet`; `^`-ranged three stack.

## What IS solid (keep)
Camera finally matches the reference (wide 45° iso, maze everywhere, small tank) with derived shadow/pan math + unit tests; mobile twin-stick is genuinely multi-touch (per-pointer capture, singleton input state, analogue→WASD mapping) and E2E-proven at 390×844 with non-overlap guards; BUG-13 fix is the right shape (ship the file in the CID + one cached same-origin probe, mirrored addrs enforced by test); pin is now fresh and byte-identical; BUG-11 canonical PeerIDs held under Kubo HTTPS mesh; maze determinism integer-pure; zero dependency patches; 100/100 unit.

## Prioritized Fixes for the Builder
1. **P0 / BUG-15:** clean-host (idle skyloft or hyrulecastle) re-run of `p2p.spec` ×2; if red, bisect bootstrap-cache diff. Gate: p2p.spec PASS incl. direct-webrtc poll. **Do not weaken timeouts to mask it.**
2. **P0 / BUG-2:** per-connect re-announce, honest Bitswap served counter, visible HUD IPFS diagnostics, verified-fetch/SW evaluation. Gate: gateway-blocked peer boots via Bitswap, first peer network-served>0, on fresh pin.
3. **P1:** touch-layout re-evaluation on resize/orientation; split mobile FIRE assertion; re-run prod-kubo WS test on idle host.
4. **P1 (human):** skyloft Tailscale Serve `:8453` WSS (currently 404 host-side) so the zero-expiry fallback is real, not just listed.
5. **P3:** Kubo-topology direct-WebRTC assertion in prod-kubo spec; remote-shell receipt; destroyed-tank E2E; long-drive soak; chunk diet; pin three-stack deps.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 4157c6b
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   all exit 0; unit 100/100; dist/bootstrap.json present; dist/index.html == pinned CID (byte-identical)
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts'  # 2 passed (57.1s)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'   # FAIL x3 (see BUG-15; host load ~11)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # 2 passed (HTTPS mesh + BUG-13), WS FAIL (B never online)
# gateway peer (fresh CID bafybeicn… HTTPS :8452, QaGw4157): online ~40s webtransport, {seeded}:{served}:{fetched}=0:0:2 @60s, LOGS=[]; gw-4157c6b.png
# Kubo: id=12D3KooWE22D… kubo/0.43.2, pin recursive, 29 swarm peers, topics tank2tank/v1 + _peer-discovery subscribed,
#   /ipfs/<CID>/bootstrap.json 200 (matches public/), gateway-root /bootstrap.json 404 (never probed)
# hyrulecastle: ssh ConnectTimeout=4 -> timeout x3 — cross-host skipped
# NOTE: p2p.spec screenshots from failing runs were discarded (spec screenshots only on pass) — no p2p-*-4157c6b.png claimed.
```

Screenshots: `docs/screenshots/latest-4157c6b.png` (smoke, wide iso), `mobile-4157c6b.png` (390×844 twin sticks), `gw-4157c6b.png` (fresh-pin gateway peer). (`latest.png` also written by smoke spec; reverted to committed version — canonical copy is `latest-4157c6b.png`.)
