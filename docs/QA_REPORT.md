# QA Report — Tank2Tank @ `3d68165`

- **Tested Commit:** `3d68165e13b6cdd1ad12230828cefe02addfaa93` — `fix(net-ipfs): BUG-2 core - honest Bitswap wire-served counter + per-connect re-announce (#29953633)`, over `4157c6b` (camera `(16,22,16)` FOV38 + mobile twin-stick) + interim `c0c04d0` (touch-layout re-eval on rotate), `71db8bb` (aspect-aware shadow), `c553822` (visible IPFS pill diagnostics).
- **Branch / worktree:** `t3/43c340d5` at `/home/yeshey/.t3/worktrees/tank2tank/t3-43c340d5-511c40b3e165ab91`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`, load avg 10–15 throughout — other agents' builds/E2E running concurrently on the same host; this matters for every timeout below). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout at start, middle check, and end — cross-host skipped per directive, `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeicvxnap3up3fnybq7h5rirdbcctjdmmnzhfoyvb7gy56leiubf4zu` — recursively pinned ✅, `:8181` + HTTPS `:8452` 200, `bootstrap.json` in CID 200 on both gateways, `:8451/bootstrap.json` reports `commit:"3d68165"` + same CID, and **byte-identical to fresh `3d68165` dist** (`index.html` diff empty; `index-DaYAfWE-`/`vendor-libp2p-U5KQ8Qh7`/`vendor-three-BBKPKMcX`/`vendor-rapier-BodjHcp2` hashes match). Pin is fresh ✅.
- **Method:** 2 parallel read-only sub-agent probes (code audit of `4157c6b..3d68165`, Kubo curl probe) + parent sequential Playwright on ports 4173/14001–14003 (verified free before/after each run; one mobile collision with *another agent's* relay on :14003 documented in BUG-16). No app source modified; only this report + `docs/screenshots/{latest,gw}-3d68165.png`. `node_modules`/`dist`/`test-results` are gitignored build output.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`.

## Verdict: **PARTIAL**

Solid and improved: build/lint/**118/118 unit** ✅, visuals ✅ (wide 45° diagonal iso, white tiled grid, rounded gray maze on all sides, soft shadows, blue toy tank, pill HUD, visible IPFS pill now works), smoke ✅, mobile ✅ (portrait + rotate + landscape all pass; landscape needs one re-run under load), **BUG-2 core ✅ in code** (per-connect re-announce genuinely wired; served counter genuinely moved to the Bitswap wire layer and the pill honestly shows `fetching/fetched/short-CID`), BUG-13 ✅, prod gateway load ✅ zero console errors.

Why PARTIAL, not PASS:
1. **BUG-15 (P0, still open) — no peer ever sees another peer this run.** Local-relay `p2p.spec` failed again (`remote-count` 0 @60s, both peers `online`); **production Kubo mesh also failed both topologies** (WS-origin and HTTPS/WebTransport: both peers connect to Kubo, pill `RELAY ONLY`, `remote-count` 0 @90s) — a regression vs `@4157c6b` where prod-Kubo HTTPS meshed. Host load 10–15 from concurrent agents is a confound that cannot be excluded, but **4/4 two-peer runs red** means the full P2P claim (discovery, direct-WebRTC upgrade, cross-fire) is **not re-verified** at this commit. Audit suspect stands: `netClient.ts:502` awaits full Helia startup before `peer:connect` registration (`:509`) — no fix landed in this range.
2. **BUG-2 (P0, live half still open) — seeding never completes live.** Gateway peer @90s: `online:1:webtransport:…:1:0:0:0:0:16` (seeded:served:fetched = `0:0:16`), pill stuck on `IPFS fetching · fetched 16 · bafybeicvx…f4zu`. The walk (hand-rolled, 90s/node timeouts) doesn't finish under load, so `seeded` never flips and no block is ever wire-served to a *peer*. No `@helia/verified-fetch`/SW. `ipfsVerified=false` (fetch ✅, seeding ❌).
3. Host hygiene: fixed test-relay ports (14001–14003) collided with a concurrent agent's run (`EADDRINUSE` masquerading as an app failure) — BUG-16.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 all steps (~115s). `base:'./'` ✅; chunk warnings only (rapier 2.10MB, libp2p 925kB, three 697kB). Fresh dist == pinned CID. |
| Unit tests (`npm run test`) | ✅ PASS | **118/118** (constants 58, netClient 15, ipfsSeed 10, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5). New ipfsSeed tests cover re-announce retention + served-tap counting/idempotence (fake network, not wire-proven). |
| Smoke E2E (`smoke.spec`) | ✅ PASS | 1 passed; zero page errors; shell fired; sun rig followed off spawn (BUG-14); visible `ipfs-status` pill = `IPFS idle` on hermetic origin ✅. Screenshot `latest-3d68165.png`. |
| Mobile E2E (`mobile-touch.spec`, 390×844 + 844×390 hasTouch) | ✅ PASS (1 load-flake, re-ran green) | Portrait ✅, rotate-mid-game ✅ (new `c0c04d0` live re-layout works), landscape standalone ✅ on re-run (58.6s) after first attempt died on a null `boundingBox()` under load 12+ — test-robustness nit, not a layout bug. FIRE-button now asserted isolated (prior `sticks \|\|` caveat fixed). |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS | `latest-3d68165.png` + `gw-3d68165.png`: spacious 45° diagonal iso, white grid floor at 45°, thick rounded off-white/gray walls all sides, soft shadows, blue rounded tank (~8–10% frame), charcoal treads, faint tracks, pill HUDs, circular radar. 5 wheels not countable at SwiftShader res. New: pill shows `IPFS fetching · fetched N · bafybeicvx…f4zu` on gateway. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; audit: `WORLD_SEED=1337`, integer hash32+mulberry32, per-block backtracker+22% braid, `Math.max` cross-block boundary agreement, no `Math.random` in gen path. Congruent spawn geometry across shots. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Walls fill disc, player centred in desktop + gateway shots. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke shell + dummy; mobile sticks + isolated FIRE fire shells. Cross-peer fire not reached (no mesh this run, see BUG-15). Remote-shell receipt still unasserted by specs. |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive pin ✅; `:8181`/`:8452` 200 for `/`, index, all assets, `bootstrap.json`; headless peer entered arena from HTTPS `/ipfs/<CID>/`, HP100, **zero console/page errors in 90s**. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (BUG-2 live half)** | Gateway peer @90s: seeded/served/fetched = `0/0/16`, pill `IPFS fetching`. Code fix is real (audit below) but the walk never finishes under load → `seeded` never flips → re-announce path never engages live. No verified-fetch/SW (grep 0). |
| Same-host P2P via local relay (`p2p.spec`, :14001) | ❌ **FAIL (BUG-15 carried)** | Both peers `online`, `remote-count` stuck `0` @60s (`p2p.spec.ts:48`). Same signature as @4157c6b 3/3. Direct-WebRTC upgrade poll never reached. |
| Same-host P2P via production Kubo (`skyloft`) | ❌ **FAIL 2/3 this run** | WS-origin test: peer A reached `online`+relay=1, `remote-count` 0 @90s (test timeout 120s). HTTPS/WebTransport test: both `online` via webtransport, pill `RELAY ONLY · 0 players · 1 relay`, `remote-count` 0 @90s. BUG-13 single-peer test ✅ passed (online webtransport, zero errors). **@4157c6b prod-HTTPS meshed both ways — this is a regression-or-load question that must be classified on an idle host.** Kubo itself healthy (sub-agent: 98 swarm peers, both pubsub topics subscribed, pin recursive). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×3. `crossHostVerified:false`. |
| Mobile / touch | ✅ PASS | See mobile row. Rotate re-layout (`useTouchLayout.ts`, signature-gated) verified live. |
| Maintainability / upstream audit | ✅ PASS w/ nits | No js-libp2p patches/forks/`overrides`; exact pins (libp2p 3.5.6, helia 7.2.1, @helia/*). BUG-2 fix uses one fragile private-API tap (`Network._updateSentStats` wrap, `ipfsSeed.ts:108-135`) — feature-detected, fails silent to zero, but **the comment overclaims**: upstream calls `_updateSentStats` unconditionally after stream errors, so counter = attempted sends, not proven delivers. Hand-rolled DAG walk (`ipfsSeed.ts:290-315`) remains instead of upstream exporter. Stale comment `constants.ts:958`. Stray tracked `bug2-dbg.mjs`. |

## Prior-bug status

| Prior bug | Status at `3d68165` |
|---|---|
| BUG-2 Helia seeding | ⚠️ **Core fixed in code, live proof missing.** Per-connect re-announce wired (`netClient.ts:509-519` → `ipfsSeed.ts:210-231,340`, `lastSeededCids` retained `:235,334`); blockstore `get`-counting deleted (`:84-87`), wire tap added (`:108-135`), visible pill (`c553822`) works live (`fetching · fetched 16`). But walk never completes @90s under load (`seeded=0`), so no live `served>0`. Verified-fetch/SW still absent. |
| BUG-11 Helia peerstore/roster | ✅ Kept: canonical PeerId code + tests; single-peer runs show clean canonical IDs. |
| BUG-12 WebRTC upgrade/label | ⚠️ **Still unproven**: label fix in code, but every 2-peer spec failed at `remote-count` before the upgrade poll. |
| BUG-13 bootstrap.json | ✅ Kept: in-CID 200 both gateways; BUG-13 E2E ✅; gateway peer zero console errors. |
| BUG-14 sun rig | ✅ Kept: smoke asserts rig follows off spawn; passed. |
| BUG-15 local-relay p2p.spec | ❌ **Still open, now wider**: local relay fails again **and** prod-Kubo mesh (previously green @4157c6b) failed both topologies this run. Needs idle-host classification before any code conclusion. |
| Camera / mobile / stale pin | ✅ All kept (see matrix). Pin byte-identical to fresh dist. |

## Defects (exact repro, prioritized)

### BUG-15 (P0) — two-peer mesh never completes (local relay AND production Kubo)
```bash
uptime   # load avg 10-15: concurrent agents' builds/E2E on skyloft (confound — see below)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# both online (1 relay, ws); Error: remote-count Expected "1" Received "0" Timeout 60000ms (p2p.spec.ts:48)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'
# [1] WS: A online+relay=1 ok, remote-count 0 @90s -> test timeout 120s (line 44)
# [2] HTTPS: both online webtransport, pill "RELAY ONLY · 0 players · 1 relay · webtransport", remote-count 0 @90s (line 121)
# [3] BUG-13 single peer: PASS (online webtransport, zero errors)
```
Single-peer paths (connect, bootstrap, zero-error, WebTransport) all work; only *peer-to-peer discovery/state flow* fails, in both topologies, 4/4 runs. **First action: re-run both specs on an idle host (pause other agents, or hyrulecastle when online) before touching code.** If red clean, prime suspects in order: (1) `netClient.ts:502` awaits full Helia `startIpfsSeed` before `peer:connect` handling/dial flow settles — make Helia start concurrent/non-blocking or time-boxed; (2) relay/Kubo pubsub-peer-discovery timing under SwiftShader CPU contention; (3) `3d68165` re-announce firing on every `peer:connect` adding load. **Do not weaken timeouts to mask it.**

### BUG-2 live half (P0) — walk never finishes; seeded/served stay 0
Gateway peer (HTTPS `:8452` `/ipfs/bafybeic…f4zu/`, name `QaGw3d68165`): connecting ×40s, then `online:1:webtransport:…:1:0:0:0:0:{0,4,6,16}` stalls at seeded=0/served=0; pill `IPFS fetching · fetched 16`; zero console errors. The hand-rolled walk (`ipfsSeed.ts:290-315`, per-node 90s timeouts, depth ≤8) is too slow/fragile under load to ever flip `seeded=true` — which then disables the new per-connect re-announce entirely. Fix direction: replace hand walk with upstream exporter/pin traversal (or precompute block list at pin time), cap total walk budget well under 90s, flip `seeded` per-CID as blocks land, and prove `served>0` with a second gateway-blocked peer fetching via Bitswap. Also fix the `_updateSentStats` overclaim comment (counts attempted sends incl. stream errors) and the stale `constants.ts:958` comment.

### BUG-16 (new, P2 test-infra) — fixed relay ports collide across concurrent agents
First mobile run died instantly: `EADDRINUSE 127.0.0.1:14003` — a *different* worktree agent (`t3-18c456ba`, `combat-loop.spec.ts`) held the port; its orphaned relay then also inflated this host's load. Fix: pick relay ports dynamically (port 0 + read back the bound addr, `relay.ts` already returns `addr`) or honor an env override; kill relays via `trap` in the harness. Re-run after that collision: mobile 2/3, landscape green on retry.

### P3 residuals
Mobile landscape first attempt: `boundingBox()` null under load (`mobile-touch.spec.ts:198`) — poll until non-null before geometry asserts. Direct browser↔browser WebRTC through Kubo topology still unproven (gated on BUG-15); remote-shell receipt unasserted; destroyed-tank ease not E2E-exercised; long-drive maze soak + real-GPU FPS not done; rapier 2.1MB chunk; unused `greenlet`; `^`-ranged three/rapier deps; stray `bug2-dbg.mjs` tracked at repo root; `:8453` WSS listed but host-dead (Serve 404, self-flagged in `bootstrap.json` notes).

## What IS solid (keep)
BUG-2 core is the right shape and honestly implemented: `get`-counting deleted, wire-level served tap feature-detected + idempotent, re-announce retained-CID broadcast on every connect, visible honest pill (verified live: `IPFS fetching · fetched 16 · bafybeicvx…f4zu`, `IPFS idle` off-IPFS). Camera/mobile/rotate refinements from the interim commits all verified live. Zero dependency patches; exact pins held; pin fresh and byte-identical; single-peer prod paths (bootstrap, WebTransport, zero-error) fully green at 118/118 unit.

## Prioritized Fixes for the Builder
1. **P0 / BUG-15:** idle-host re-run of `p2p.spec` + `prod-kubo.spec` (×2 each). If red clean: unblock Helia startup from the dial flow (`netClient.ts:502` vs `:509`), then bisect `4157c6b..3d68165`. Gate: both specs PASS incl. direct-webrtc poll. **Do not raise timeouts to mask it.**
2. **P0 / BUG-2 live:** replace hand-rolled walk with upstream traversal or a pin-time manifest; budget-cap the walk; flip `seeded` incrementally. Gate: gateway-blocked second peer boots via Bitswap, first peer network-`served>0`, pill shows seeded.
3. **P1:** dynamic relay ports in `tests/relay.ts` (BUG-16); poll `boundingBox()` in mobile landscape spec; delete `bug2-dbg.mjs`; fix stale comments (`constants.ts:958`, `_updateSentStats` overclaim).
4. **P1 (human):** skyloft Tailscale Serve `:8453` WSS (currently 404 host-side) so the zero-expiry fallback is real; ensure the durable `tank2tank-pubsub-forward` unit is applied (currently running — verified subscribed this run).
5. **P3:** Kubo-topology direct-WebRTC assertion; remote-shell receipt; destroyed-tank E2E; long-drive soak; chunk diet; pin three-stack deps.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 3d68165e13b6cdd1ad12230828cefe02addfaa93
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   all exit 0; unit 118/118; dist/index.html == pinned CID bafybeic…f4zu (byte-identical)
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts'
#   smoke PASS; mobile: first test EADDRINUSE :14003 (other agent's relay, BUG-16), 2 did not run
nix develop --command bash -c 'npx playwright test tests/mobile-touch.spec.ts'
#   2 passed (portrait 390x844 + rotate); landscape FAIL null boundingBox @:198 under load
nix develop --command bash -c 'npx playwright test tests/mobile-touch.spec.ts:177'  # landscape PASS (58.6s)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'        # FAIL remote-count 0 @60s (BUG-15)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # WS+HTTPS mesh FAIL remote-count 0 @90s; BUG-13 PASS (5.9m)
# gateway peer (HTTPS :8452 CID bafybeic…f4zu, QaGw3d68165, 90s sample):
#   online:1:webtransport:12D3KooWG7mWK…:1:0:0:0:0:16  pill "IPFS fetching · fetched 16 · bafybeicvx…f4zu"  ERRORS=[]
# Kubo (sub-agent): id 12D3KooWE22D… kubo/0.43.2, pin recursive, 98 swarm peers,
#   topics tank2tank/v1 + _peer-discovery subscribed, :8451/bootstrap.json commit=3d68165
# hyrulecastle: ssh ConnectTimeout=4 -> timeout x3 — cross-host skipped
# cleanup: ports 4173/14001-14003 verified free after every run; no QA procs remain
```

Screenshots: `docs/screenshots/latest-3d68165.png` (== `latest.png`, smoke wide-iso), `gw-3d68165.png` (gateway peer, `P2P RELAY ONLY` + IPFS-fetching pill). No `p2p-*.png` claimed — both-peer specs failed before their screenshot step.
