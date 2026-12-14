# QA Report — Tank2Tank @ `eaf3173`

- **Tested Commit:** `eaf31736e7f01293673b7b91605ed1668409da59` (merge) over `451a96b` (BUG-15 Helia decouple + BUG-12 upgrade-addr shape + p2p.spec shell retry) and `eb0214e` (touch `lostpointercapture` release). Prior QA @`7f0201a` was PARTIAL.
- **Branch / worktree:** `t3/fc9f3f60` at `/home/yeshey/.t3/worktrees/tank2tank/t3-fc9f3f60-0080c3e34e2f3e05`
- **Date / hosts:** 2026-12-15, **skyloft only** (`aarch64-linux`, 4 cores). Load avg 8–11 throughout (concurrent lane agents on same host — confound for every timeout below; fixed relay/preview ports repeatedly held by other worktrees, BUG-16). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout at start and end — cross-host skipped per directive, `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeibntixs5yx47gwe6qp6ucugty4dgsqi4lx6jgl3s7rglnxtmv2lbe` — recursive pin ✅ (86 recursive pins, Kubo `12D3KooWE22D…` kubo/0.43.2, 175 swarm peers, both pubsub topics subscribed). ⚠️ **Pin ≠ fresh `eaf3173` dist:** pinned `index.html` references `assets/index-D7rzgjfZ.js`, fresh build references `assets/index-03-nAVxa.js` (vendor/CSS hashes identical) — the pin was built from a slightly different tree; re-pin at `eaf3173`. Also note `:8451/bootstrap.json` **flip-flopped during this audit** between `commit:"eaf3173"`/CID `bafybeib…` and `commit:"da1931e"`/CID `bafybeia6x…` (concurrent lane publishing newer work) — dashboard publisher race, not this commit's defect, but players were being sent a moving target all morning.
- **Method:** 2 parallel read-only sub-agents (Kubo curl probe + net/ipfs code audit; visual/maze/touch code audit) + parent runs: build/lint/unit, smoke (alt-port copy, BUG-16), mobile, p2p ×3, combat-loop ×2, prod-kubo, 137s gateway peer probe. No app source modified; only this report + `docs/screenshots/{latest,gw}-eaf3173.png`.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`.

## Verdict: **PARTIAL**

Big progress: **production Kubo mesh 3/3 PASS** (first green two-peer mesh through real Kubo in 4 QA runs — WS + HTTPS/WebTransport topologies both mesh, BUG-13 clean), build/lint/**127/127 unit** ✅, smoke ✅, mobile 3/3 ✅, and the gateway peer now actually **finishes the IPFS walk** (`seeded=1, fetched=50` @82s, zero console errors — BUG-2 walk half closed live).

Why PARTIAL, not PASS:
1. **BUG-12 direct-WebRTC upgrade still unproven (P0).** Local-relay `p2p.spec` now meshes and cross-fires reliably (runs 2–3 got past `remote-count=1` + shell), but **neither peer upgrades to a direct `/webrtc` connection within 120s** (2 consecutive runs, test timeout caps the poll). Code audit verifies the addr-shape fix is correct (`circuitUpgradeAddr`, `netClient.ts:257-263`) and node-level probes in MEMORY show DataChannels form — but in-browser under load 8–11 the handshake never completes here. `prod-kubo.spec` has **no direct-webrtc assertion at all**, so prod PASS above proves relay/pubsub mesh, not direct browser↔browser transport.
2. **BUG-2 served half still unproven (P0).** Single gateway peer: `served=0` (nobody wanted blocks). No second-peer Bitswap-fetch evidence; `seeded=true` is set unconditionally after walk returns even if chunks failed (`ipfsSeed.ts:408`), and walk has no total block/byte/time budget (per-op 90s timeouts, unbounded `Promise.all` fan-out).
3. **combat-loop spec failed 2/2 this run** on the kill-feed 5s assert (BUG-17 family) — product kill path demonstrably progressed past hp/alive/kills asserts to `:245`, so this is test-window fragility under load, but the spec is red and needs the window fix/poll.
4. **`:8453` WSS fallback still DEAD host-side (404 on every path)** while advertised in in-CID `bootstrap.json`, `:8451`, and `DEFAULT_BOOTSTRAP`. WebTransport carries HTTPS peers today; the zero-expiry fallback is fictional until the host Serve target exists.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 (lint 0 errors). `base:'./'` ✅; `dist/bootstrap.json` shipped ✅; chunk warnings only. ⚠️ Fresh dist main chunk `index-03-nAVxa.js` ≠ pinned CID's `index-D7rzgjfZ.js` (BUG-18). |
| Unit tests (`npm run test`) | ✅ PASS | **127/127** (constants 60, netClient 19 incl. 4 `circuitUpgradeAddr`, ipfsSeed 13, protocol 8, peerId 8, maze 7, combat 7, remoteWorld 5). |
| Smoke E2E (`smoke.spec`) | ✅ PASS | 1 passed (36.3s) via alt-port copy (44273/44012) because `:14002`+`:4173` held by concurrent worktree (BUG-16); zero page errors, shell fired, sun-rig + blur phases assert. Screenshot `latest-eaf3173.png`. |
| Mobile E2E (`mobile-touch.spec`) | ✅ PASS | 3/3 (portrait 390×844 multi-touch + two-finger FIRE + blur + lostcapture phases, landscape 844×390, live rotate) in combined run. |
| Combat-loop E2E (`combat-loop.spec`) | ⚠️ FAIL ×2 (test-infra) | Both runs reached the kill (hp/alive asserts passed) then died at `:245` kill-feed assert: `data-hp`/kills detected but feed line (5s life) expired before the 5s `toContainText` poll under load ~10. Product hit→kill→respawn path exercised; spec window is BUG-17 expanded (see defects). |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS w/ nits | `latest-eaf3173.png` + `gw-eaf3173.png`: 45° diagonal iso, white grid floor, thick rounded pale-gray walls, soft shadows, sky-blue rounded toy tank w/ charcoal treads (5 wheels/side coded, sub-visible at this zoom), pill HUDs, circular radar w/ heading wedge. Nits (sub-agent): walls read washed/near-white vs ref contrast (lighting, colour `#d9dde2` correct); HUD busier than ref (scoreboard dummy rows, long P2P pill). No regression vs @7f0201a (visual code unchanged in delta). |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; `WORLD_SEED=1337`, per-block mulberry32, shared boundary openings ≥2, 22% braid, spawn plaza; **no `Math.random` in `src/`** (grep). Identical geometry across peers on spec. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Disc w/ walls, rings, heading wedge, centred player in both shots. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke shell; combat-loop kill progression ×2 (feed-window assert only); mobile sticks+FIRE. Cross-peer shell *firing* seen in p2p runs 2–3 (shell-count flips on peer A); remote-shell *receipt/damage* still unasserted by any spec. |
| IPFS fetch (gateway load) | ✅ PASS | `:8452` + `:8181` 200 for `/`, assets, `bootstrap.json` (1149B). Gateway peer entered arena, HP100-equivalent, **zero console/page errors in 137s**. |
| IPFS browser seeding (Helia/Bitswap) | ⚠️ PARTIAL (BUG-2) | Gateway peer timeline: fetched 0→2@27s→10→24→49→**50@67s, seeded flips @82s**, pill `IPFS seeding · served 0 · fetched 50 · bafybeibnt…2lbe`, zero errors. Walk now *completes* (vs @7f0201a stuck at fetched 21/126s). But `served=0` (single peer, nobody wanted blocks) and `seeded` semantics are unconditional-post-walk (audit `ipfsSeed.ts:408`). No `@helia/verified-fetch`/SW (trustless-gateway broker is the maintained equivalent — acceptable). |
| Same-host P2P via local relay (`p2p.spec`, :14001) | ⚠️ PARTIAL | Run 1: `remote-count 0` @60s FAIL. Runs 2–3: **mesh + cross-state + shell-fire PASS**, then direct-`/webrtc` poll FAIL @120s global test timeout ("neither peer upgraded", `p2p.spec.ts:100`) ×2. BUG-15 fix works live (mesh in every run now vs 0/3 at @7f0201a); BUG-12 upgrade not proven in-browser. |
| Same-host P2P via production Kubo (`prod-kubo.spec`) | ✅ PASS 3/3 | **58.2s, all passed**: WS mesh through real Kubo, HTTPS/WebTransport mesh, BUG-13 in-CID bootstrap zero-error. First prod mesh green in 4 QA runs. Caveat: proves pubsub/relay mesh + `remote-count=1`; no direct-webrtc assertion in this spec. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×2 (start + end). `crossHostVerified: false`. |
| Mobile / touch | ✅ PASS | See mobile row. `lostpointercapture` release (`eb0214e`) code-verified (owner/id-guarded, idempotent after normal pointerup) + spec phases pass. |
| Maintainability / upstream audit | ✅ PASS w/ nits | **No js-libp2p patches/forks/`overrides`/patch-package**; exact pins (`libp2p@3.5.6`, `helia@7.2.1`, `@helia/bitswap@4.0.22`…). BUG-15 uses upstream BYO-node pattern exactly as documented in installed `@helia/libp2p@2.2.0` (`libp2pRouting(node)`, no `withLibp2pLight`) ✅. Residual private taps (guarded, version-pinned): Bitswap `Network._updateSentStats` wrap (`ipfsSeed.ts:109-133`, feature-detected, may count aborted sends), gossipsub `getSubscribers`/`getMeshPeers` optional casts. Unbounded walk fan-out; `as never` casts type-only. `^`-ranged three/rapier deps; unused `greenlet`; rapier 2.1MB chunk (carried P3s). |

## Prior-bug status

| Prior bug | Status at `eaf3173` |
|---|---|
| BUG-2 Helia seeding | ⚠️ **Walk half closed live** (seeded flips, fetched=50, zero errors). Served-to-peer still unproven; `seeded` unconditional post-walk; no walk budget. |
| BUG-11 Helia peerstore/roster | ✅ Kept (canonical PeerId; clean IDs in all runs this audit). |
| BUG-12 WebRTC upgrade/label | ⚠️ **Code fixed, live proof still missing.** Addr shape + label precedence audit/unit-verified; in-browser upgrade timed out ×2 under load and prod spec doesn't assert it. |
| BUG-13 bootstrap.json | ✅ Kept: in-CID 200 both gateways; prod-kubo BUG-13 test PASS. |
| BUG-14 sun rig | ✅ Kept: smoke asserts rig follows; passed. |
| BUG-15 two-peer mesh | ✅ **FIXED (finally).** Node-first/Helia-background ordering (`451a96b`, audit-verified `netClient.ts:490-669`); local mesh every run, prod-Kubo mesh 3/3. |
| BUG-16 fixed relay ports | ❌ **Still open, bit this run twice**: `:14002` held by other worktree killed smoke first attempt (`EADDRINUSE`); `:4173/:14001` held at end by `t3-b3d1d943` worktree (not killed). Smoke ran via temporary alt-port copy (deleted). |
| BUG-17 combat-loop assert race | ❌ **Open, expanded**: hp-assert race documented; this run the sibling kill-feed 5s assert (`:245`) failed 2/2 *after* kill detection — feed-life window vs detection lag under load. |
| Camera / mobile / stale pin | ✅ Camera/mobile kept. ⚠️ New pin-drift (BUG-18 below) + `:8451` publisher race. |
| Keyboard latch clear-on-disable (prior P1) | ❌ **Still open at `eaf3173`** (`useTankControls.ts:27` early-return, no clear on `enabled` drop; touch twin clears correctly). Phantom-throttle-on-respawn sequence confirmed by audit. (A concurrent lane commit `bebbd01` fixes exactly this but is **not** in `eaf3173` — not credited here.) |

## Defects (exact repro, prioritized)

### BUG-12 (P0) — direct browser↔browser WebRTC upgrade never completes in-browser
```bash
uptime  # load 8-11 on 4 cores (confound — see below)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# run1: remote-count 0 @60s FAIL (:48)
# run2+3: mesh ok, shell fired ok, then:
#   Error: neither peer upgraded to direct webrtc transport — Test timeout 120000ms (:100)
```
Mesh/state/fire now pass every run post-BUG-15-fix; only the transport upgrade fails. Poll timeout (120s) equals global test timeout, so the poll is capped before expiring. **First action: re-run on idle host / hyrulecastle.** If red clean: instrument upgrade dial attempts/results (breadcrumbs exist at info level per MEMORY #29953635), check `circuitUpgradeAddr` output addrs against `@multiformats/multiaddr-matcher` patterns in the *browser* build, verify ICE completes headless. Add a direct-webrtc assertion to `prod-kubo.spec` (currently absent). Do not weaken the poll.

### BUG-2 remainder (P0) — served>0 never proven; seeded is unconditional; walk unbounded
Gateway peer (`https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeib…2lbe/`, `QaGwEaf3173`, 137s):
```
13s  online:1:webtransport:…:1:0:1:0:0:0   fetching · fetched 0    errs=0
52s  …:0:0:49  fetched 49
82s  …:1:1:0:50  IPFS seeding · served 0 · fetched 50
137s …:1:1:0:50  (stable)  ERRORS=[]
```
Fix direction: (1) two-gateway-peer E2E — peer B with cleared IDB must boot blocks via Bitswap from A (`served>0` on wire counter); (2) flip `seeded` per-CID only when its chunks landed (today `:408` unconditional after walk returns, pin/ls/cat failures swallowed per-node); (3) total walk budget (blocks/bytes/deadline) instead of per-op 90s + unbounded fan-out. Note the wire tap counts *attempted* sends incl. aborted streams (upstream `_updateSentStats` placement) — comment already corrected upstream in `2d73bfd`; keep wording honest in HUD/docs.

### BUG-17 expanded (P1 test-infra) — combat-loop kill-feed window fails under load
Runs ×2 died at `tests/combat-loop.spec.ts:245`: kill detected (hp/alive/kills asserts passed), then `kill-feed-line` not found within 5s because `KILL_FEED_LIFE_SECONDS=5` elapsed during detection lag under load ~10. Fix: capture feed text in the same ≤250ms poll that observes death (or extend feed life in test via existing diag surface), and drop/guard the `data-hp='0'` two-read assert (`:240-242`) as previously recommended. Product behaviour is correct on evidence reached; spec must go green on a busy host to be useful in CI.

### BUG-16 (P1 carried) — fixed relay/preview ports collide across concurrent agents
Hit twice this audit (`:14002` EADDRINUSE killed smoke attempt 1; `:4173/:14001` held by other worktrees at end). Fix: dynamic ports (relay already returns bound addr — specs ignore it) or env overrides (`TANK2TANK_RELAY_PORT`/`PREVIEW_PORT`); harness `trap` cleanup already in specs' `afterAll` but collisions are cross-worktree.

### BUG-18 (new, P2) — pinned CID ≠ fresh `eaf3173` build; `:8451` publisher races concurrent lanes
Pinned `index.html` → `index-D7rzgjfZ.js`; fresh `eaf3173` dist → `index-03-nAVxa.js` (all vendor/CSS identical). During the audit `:8451/bootstrap.json` flipped `eaf3173/bafybeib…` ↔ `da1931e/bafybeia6x…` (concurrent lane). Players following `:8451` get whichever lane published last. Fix: re-pin from a clean `eaf3173`-equivalent tree and serialize/guards the dashboard publisher (single-writer lock or commit-monotonic check) so `latestCid` never regresses/duels. *(Host-side publisher is dashboard-owned; recorded in humanRequests.)*

### P3 residuals
Keyboard clear-on-disable latch (`useTankControls.ts:27`, one-line clear in `[enabled]` effect — touch already asymmetric-correct); `:8453` WSS dead-but-advertised (host Serve 404, body `page not found`; `netClient.ts:115-119` comment admits it); prod-kubo lacks direct-webrtc assertion + its first test stacks 60+60+90+90s polls inside a 120s global timeout; remote-shell receipt unasserted; long-drive maze soak + real-GPU FPS not done; wall contrast washed vs ref; rapier 2.1MB chunk; unused `greenlet`; `^`-ranged three/rapier deps.

## What IS solid (keep)
`451a96b` is the right structural fix and it works: node-first startup with Helia mounted in background via the documented upstream BYO-node pattern — prod-Kubo mesh went from 3-consecutive-red to 3/3 green, local mesh forms every run. Gateway walk completing (`seeded=1 @82s`, zero errors) closes the live half of BUG-2's fetch story. Camera/mobile/rotate/lostcapture all verified live with negative-control history. Zero dependency patches; canonical PeerId discipline held under prod topology. Kubo/dashboard healthy (175 peers, topics live, pin recursive).

## Prioritized Fixes for the Builder
1. **P0 / BUG-12:** idle-host (hyrulecastle when online) re-run of `p2p.spec`; if upgrade still times out, instrument dial results in-page and bisect the constructed addrs in-browser. Add prod-topology direct-webrtc assertion. Gate: `p2p.spec` PASS incl. final poll ×2. **Do not raise timeouts to mask it** (fix poll==global-timeout collision instead via `test.setTimeout`).
2. **P0 / BUG-2 remainder:** two-peer Bitswap-fetch E2E (`served>0` gate); per-CID honest `seeded`; total walk budget.
3. **P1:** combat-loop feed/hp window capture in death poll (BUG-17); dynamic ports (BUG-16); keyboard clear-on-disable one-liner.
4. **P1 (human/host):** serve `:8453` WSS for real (currently 404) *or* remove it from advertised bootstrap; serialize `:8451` publisher vs concurrent lanes + re-pin `eaf3173`-equivalent CID (BUG-18).
5. **P3:** remote-shell receipt assert; long-drive soak; chunk diet; pin three-stack deps; drop unused `greenlet`.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # eaf31736e7f01293673b7b91605ed1668409da59
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   exit 0; lint 0 errors; unit 127/127; fresh main idx index-03-nAVxa.js != pin index-D7rzgjfZ.js (BUG-18)
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts'
#   smoke FAIL EADDRINUSE :14002 (BUG-16, other worktree); mobile 3/3 PASS — 2.4m
# smoke via temp alt-port copy (44273/44012, deleted after): 1 PASS (36.3s), zero page errors
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'   # ×3
#   run1 remote-count 0 @60s; run2+3 mesh+fire PASS, direct-webrtc poll timeout @120s (BUG-12)
nix develop --command bash -c 'npx playwright test tests/combat-loop.spec.ts'  # ×2
#   both FAIL kill-feed-line @:245 after kill detection (BUG-17)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'
#   3 passed (58.2s): WS mesh + HTTPS/webtransport mesh + BUG-13 zero-error
# gateway peer (HTTPS :8452 CID bafybeib…2lbe, QaGwEaf3173, 137s):
#   online:1:webtransport:12D3KooWBCPc…:1:0:1:1:0:50  pill "IPFS seeding · served 0 · fetched 50"  ERRORS=[]
# Kubo (sub-agent): id 12D3KooWE22D… kubo/0.43.2, 86 recursive pins incl. target, 175 swarm peers,
#   topics tank2tank/v1 + _peer-discovery subscribed, :8451 commit flip-flopped eaf3173<->da1931e (BUG-18),
#   :8453 404 all paths (dead fallback)
# hyrulecastle: ssh ConnectTimeout=4 -> timeout x2 — cross-host skipped
# cleanup: qa temp spec/config/script removed; test-results removed; own ports free
#   (:4173/:14001 leftovers at end belong to t3-b3d1d943 worktree — not killed)
```

Screenshots: `docs/screenshots/latest-eaf3173.png` (smoke wide-iso arena, == gitignored `latest.png`), `gw-eaf3173.png` (gateway peer @137s, `IPFS seeding` pill). No `p2p-*.png` claimed — `p2p.spec` failed before its screenshot step in all 3 runs (existing `p2p-a.png` in repo predates this audit).
