# QA Report — Tank2Tank @ `69c1538`

- **Tested Commit:** `69c1538974f8b0a5fe730020fa11f3bffb1f161f` — merge of Lane-1 visuals (`6de5902` notice clock unification, `04b04d3` hit-notice expiry, `190218d` radar backing-scale) on top of `728d9e5`. Diff `728d9e5..69c1538`: **no `src/lib/*` changes** (visuals/constants only) — verified by sub-agent audit. All carried P0/P1 net/IPFS bugs are therefore literally unchanged code; this pass re-proved them live.
- **Branch / worktree:** `t3/5baea6ed` at `/home/yeshey/.t3/worktrees/tank2tank/t3-5baea6ed-0a22745783e955f4`
- **Date / hosts:** 2026-12-14, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `tank2tank-pubsub-forward` enabled+active, both topics in `pubsub/ls`) + `hyrulecastle` (`x86_64-linux`, SSH OK, Nix 2.34.9, gateway 200; probe staged in `/tmp/qa69`, cleaned after)
- **Pinned CID tested:** `bafybeibdqqxhyivajnoc2suycug4hpj5zaqbxpys4txjm3ovh3gvpigah4` (brief CID; recursive pin present on Kubo). Fresh `69c1538` build assets (`index-XqV-Fb_M.js`, `vendor-libp2p-W1pqgMkk.js`, `vendor-three-SEhoWWwA.js`, `vendor-rapier-BodjHcp2.js`) **exactly match** the gateway `index.html` on both `:8181` and HTTPS `:8452` — gateway runs current code.
- **Hosts ran what:** Build/lint/unit/E2E + skyloft gateway/cross-host peer on **skyloft**; castle cross-host peer on **hyrulecastle** (page under test = pinned-CID gateway build, identical on both). Parallel sub-agents: read-only code audit + hyrulecastle prep (findings integrated below). This report + commits are QA-owned. No app source modified.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (The close-up reference deleted 2026-12-13 is **not** used.)

## Verdict: **PARTIAL**

Lane-1 slice landed cleanly at helper level and the build is green: radar now fills the full circle (player dot centred), notice clock unified on one timeline, camera/treads/bursts from prior slices intact, no FPS overlay. Builds/lint/unit: **61/61** (up from 52). Local smoke: **PASS, zero page errors**.

Why PARTIAL, not PASS — the net/IPFS P0s are unchanged and were **all re-proved live this run**, plus one regression in shape:

1. **BUG-11 (P0, still open, worsened in hermetic E2E) — roster corruption.** Builder E2E now **1/4** on the clean re-run (smoke ✅; `p2p.spec` stuck `connecting:0` 60 s ❌; prod-kubo WS `B remote=2` 90 s ❌; HTTPS-origin `A remote=2` 90 s ❌ — previously A reached 1). Every gateway/cross-host peer logs the uncaught `bagqbe…` base58btc pageerror. Simultaneous cross-host pair this run was **transient/one-way**: skyloft saw `QaCastle69` for exactly one poll, then dropped back to RELAY ONLY; castle's stable `remote=1` was the ghost `ya`, and only peaked at `remote=2` (incl. `QaSky69`) for one poll. Counts/names remain untrustworthy.
2. **BUG-2 (P0, still open) — seeding never completes.** Every gateway/cross-host run ends `…:1:<players>:<topic>:0:0:<fetched>` with `ipfsSeeded=0`, `blocksServed=0` (fetched climbed 0→31 on castle, 0→14 on skyloft). No `@helia/verified-fetch`/service worker; bundle arrives via Kubo HTTP gateway; HUD pill shows none of it.
3. **BUG-12 (P1, still open) — direct WebRTC upgrade unproven.** `p2p.spec` (local relay) never reached `online` this run. Gateway peers show `circuit-relay` (+ transient `webrtc` label in prod-kubo) but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182`), so relayed conns mislabel as direct. No run proves a direct DataChannel.
4. **BUG-14 (P1, still open) — sun rig still does not follow the tank.** `SceneSetup.tsx:78` reads child local `group.position`; `:88-96,125` never assigns the rendered target to `light.target`. Unchanged code, unchanged defect.

Plus carried BUG-13 drift: `:8453` WSS addr still in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) vs its own "DROPPED" comment (:112) and absence from `docs/deploy/bootstrap.json`; `usableBootstrap` filters `/ws/p2p/` but not `/wss/p2p/` on HTTPS (test even asserts retention); every gateway peer logs `./bootstrap.json` 404 + `/ipfs/bootstrap.json` 400 console errors.

**Cross-host note (honest):** mutual visibility *did* occur transiently both ways this run (sky scoreboard gained `QaCastle69` @03:25:10Z; castle scoreboard gained `QaSky69` + `remote=2` @03:25:05Z) — so `crossHostVerified=true` for "peers on two machines can see each other", but it did **not** hold steady to end-of-run on the skyloft side (final screenshot: RELAY ONLY, 0 players). Prior run `728d9e5` was steadier; treat cross-host as flaky until BUG-11 lands.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint (`npm ci` 729 pkgs). Chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 925 kB, `vendor-three` 697 kB). Fresh `dist/` hashes **exactly match** pinned CID `bafybeib…pigah4` gateway assets. |
| Unit tests (`npm run test`) | ✅ PASS | **61/61** (maze 7, combat 7, protocol 8, remoteWorld 4, netClient 7, constants 28). |
| Builder E2E (`npm run test:e2e` equivalent: smoke + p2p + prod-kubo) | ❌ **FAIL (carried, worse)** | Clean re-run: smoke ✅ (20.1 s, zero page errors); `p2p.spec` B stuck `connecting:0::…:0:0:0` 60 s ❌; prod-kubo WS: A remote=1 ✅ then **B remote=2** 90 s ❌; HTTPS-origin: **A remote=2** 90 s ❌. (First combined attempt was polluted by a sibling lane holding ports 4173/14001 — discarded; numbers above are the clean re-run.) |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (spawn framing) | `latest-69c1538.png`: bright white grid floor (faint light-gray), thick rounded off-white maze walls, soft shadows at spawn, ~51° elevated-iso, sky-blue rounded tank legible, charcoal treads, faint paired tread trail, pill HUD + circular radar (now full-disc, player dot centred), no FPS overlay, **no burst/notice litter**. Tank still smaller than reference; wheels not individually countable at 1280×800 SwiftShader. ⚠️ Shadows >20u from spawn broken (BUG-14). |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 unit tests. Cross-host screenshots show congruent spawn wall geometry on two machines. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS (improved) | Backing-scale fix verified in code (`MiniMap.tsx:46` `setTransform`, `constants.ts:394-424`) and pixels: walls fill full disc, blue player dot + heading wedge centred in `latest-69c1538.png` / cross-host shots (was top-left quadrant). Nit: new `minimapPoint` helper is unit-tested but **not called** by `MiniMap.tsx` (inline math still used) — dead-but-tested code, same pattern that hid BUG-14. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke + all QA probes: WASD drive, mouse aim/fire, shells fire (`shellSeen=true` both cross-host peers). Local preview smoke zero page errors. Remote-shell receipt across peers not visually confirmed. Notice-expiry fix is unit-covered (smoke never takes a hit). |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive ✅. HTTPS `:8452` 200 from skyloft **and** hyrulecastle; headless Chromium entered arena from `/ipfs/<CID>/`, fired, **zero external requests** in every run. `base:'./'` ✅. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Wiring is real upstream code but **never completes**: skyloft cross-host ends `…:1:0:0:0:0:14`, castle `…:1:1:1:0:0:31` — `seeded=0, served=0` every run. No verified-fetch/SW — bundle fetched over Kubo HTTP gateway, not Bitswap. Fresh browser with gateway blocked cannot boot. No HUD diagnostics. |
| Same-host P2P via production Kubo (`skyloft`) | ⚠️ **PARTIAL / corrupt (BUG-11)** | Prod-kubo E2E: peers mesh (A remote=1, transports reach `webtransport,circuit-relay,webrtc`) but B (and HTTPS A) settle at `remote=2≠1`. Precondition healthy (forwarder active, both topics subscribed). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⚠️ **PASS-transient / FAIL-steady (BUG-11)** | Simultaneous pinned-CID HTTPS peers: castle `QaCastle69` first `remote=1` @~11 s (ghost `ya`), peaked `remote=2` incl. `QaSky69` @03:25:05Z, final `remote=1`…`ya` only; skyloft `QaSky69` first remote @03:25:10Z (`poll-8`, scoreboard gained `QaCastle69`, `players=1`) then **dropped**: polls 9–10 `RELAY ONLY, remote=0`, final status `online:1:webtransport:…:1:0:0:0:0:14`. Both: `bagqbe…` pageerror, bootstrap 404/400 console, `seeded=0 served=0`, zero external reqs, `shellSeen=true`. Mutual visibility proven; steadiness/counts not. `crossHostVerified=true` (transient mutual sighting), with caveat. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p, no `patch-package`/`overrides`; Helia/Bitswap/Kubo WebTransport are maintained upstream, exact-pinned. ⚠️ Incomplete multibase guard (BUG-11 root); hand-rolled DAG walk + Proxy served-counter + `as never` casts (`ipfsSeed.ts:41-80,120,124,128,165`); allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `tagMeshPeers:false` workaround (`:427`); `:8453` drift; `seedCurrentPage` swallows errors silently. New Lane-1 helpers are clean/pure/well-tested — failures are at component wiring (BUG-14) and dead-but-tested helpers (`minimapPoint`). |

## Prior-bug status (from `728d9e5` report)

| Prior bug | Status at `69c1538` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content) | ✅ Still fixed — WebTransport bootstrap works from HTTPS origins on both hosts (transient mutual sighting this run). |
| BUG-2 Helia seeding | ❌ **Still open, unchanged** — `seeded=0 served=0` every run; no SW/verified-fetch; no HUD diagnostics. P0. |
| BUG-3 `:8453` WSS bootstrap drift | ❌ **Still open** — addr in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) vs comment "remains DROPPED" vs absent in `bootstrap.json`; `/wss/p2p/` not filtered on HTTPS (`netClient.test.ts:13` asserts retention). |
| BUG-4 external HDR CDN | ✅ Fixed (kept). Zero external requests in all QA probes. |
| BUG-5 FPS `Stats` overlay | ✅ Fixed (kept). |
| BUG-6 HUD overstates connectivity | ⚠️ Improved split (relay/player) but counts corrupt via BUG-11; `webrtc` label can mean relayed-circuit (BUG-12). New this run: skyloft pill flip-flopped ONLINE→RELAY ONLY→CONNECTING within one session. |
| BUG-7 camera/hygiene + BUG-14 sun rig | ✅ Camera accepted. ❌ **BUG-14 still open, unchanged code** — shadows die >~20u from spawn. P1. |
| BUG-8 player count | ❌ **Still open** — `remote=2` same-host, cross-host transient `remote=2`→`0`. Same BUG-11 root. |
| BUG-9 forwarder snippet | ✅ Closed (kept) — unit `enabled`+`active`, `pubsub/ls` shows both topics this run. Note: `:8451/bootstrap.json` returned `000` on direct curl this run (Serve root) — probe via gateway instead. |
| BUG-10 E2E flake (smoke) | ✅ Smoke observer fix held (smoke passed 20.1 s). New failures are BUG-11/12, not BUG-10. Notice-clock regression (#29953565) structurally fixed (single `nowSeconds()` clock). |
| BUG-11 Helia peerstore mesh/roster | ❌ **Still open, unchanged code** — E2E worsened to 1/4; `remote=2≠1`; `bagqbe…` pageerror every peer; ghosts `ya` live. P0. |
| BUG-12 WebRTC upgrade | ❌ **Still open** — `p2p.spec` `connecting:0` 60 s; `webrtc` label ambiguous (circuit-relay mislabel, `netClient.ts:182`). P1. |
| BUG-13 console noise/drift | ❌ **Still open** — bootstrap.json 404/400 every gateway peer; `:8453` drift; no `cid` in `bootstrap.json`. P2. |

## Defects (exact repro, prioritized)

### BUG-11 (P0, carried) — Helia IDB peerstore poisons roster: `remote-count=2`, ghost names, uncaught multibase pageerror, transient cross-host mesh
**Repro:**
```bash
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts'
# clean re-run (ports 4173/14001 free): 3 failed
#  p2p.spec: B p2p-status stuck "connecting:0::12D3KooW…:0:0:0:0:0:0" @60s
#  prod-kubo WS:  A remote=1 OK, B remote=2 (never 1) @90s
#  prod-kubo HTTPS: A remote=2 (never 1) @90s
# QA cross-host simultaneous (pinned CID bafybeib…pigah4, HTTPS :8452, ~90s polls):
#   sky QaSky69: remote=1 ONLY poll-8 @03:25:10Z (scoreboard +QaCastle69), polls 9-10 RELAY ONLY remote=0
#     final online:1:webtransport:…:1:0:0:0:0:14 ; screenshot xhost-sky-69c.png shows RELAY ONLY
#   castle QaCastle69: stable remote=1 = ghost "ya", peaked remote=2 (+QaSky69 scoreboard) @03:25:05Z,
#     final remote=1 "ya" only; online:2:webtransport,circuit-relay:…:1:1:1:0:0:31
#   BOTH pageerror: Unable to decode multibase string "bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely", base58btc decoder only supports inputs prefixed with z
```
**Root cause (audited):** Helia-light persists peerstore to IDB (`ipfsSeed.ts:105-110,124`); peers reload in CID/base32 form (`bagqbe…`). The one guard `peerIdFromString(peerIdStr, base58btc)` (`netClient.ts:361`) throws *while evaluating the argument*, before `.catch/.finally` attach — uncaught, and skips the constructed-addr dials. `RemoteWorld` keys raw strings (`remoteWorld.ts:25,36`); player count unions raw forms (`netClient.ts:245,261-281`) → same peer counted twice, stale forms never pruned (ghosts `ya`). `tagMeshPeers:false` (`netClient.ts:421-427`) is an admitted symptom workaround.
**Fix (upstream-shaped, no patching js-libp2p):** canonicalize PeerIDs at every boundary (decode accepting base58btc **and** CID/base32, key `RemoteWorld`/roster/counts by canonical `peerId.toString()`), or stop persisting the gameplay peerstore to IDB (in-memory peerstore; persistence buys nothing session-scoped). Add regression E2E: two simultaneous gateway peers → both `remote=1` steady ≥30 s, zero pageerrors, 3× consecutive; assert no ghost names after reload.
**QA acceptance:** full E2E 4/4 ×3 + QA simultaneous-gateway probe both-ways steady `remote=1`, zero pageerrors, cross-host counts exact and steady.

### BUG-2 (P0, carried) — Browsers fetch blocks but never seed/serve; no Bitswap fetch path; no HUD diagnostics
**Repro:** load `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeibdqqxhyivajnoc2suycug4hpj5zaqbxpys4txjm3ovh3gvpigah4/` fresh, join, wait ≥60 s, read hidden `p2p-status`: trailing `{seeded}:{served}:{fetched}` = skyloft `0:0:14`, castle `0:0:31` (this run). `seedCurrentPage` (`ipfsSeed.ts:148-190`) fire-and-forget depth≤6 walk, errors swallowed (`:187-189`, call site `netClient.ts:537-541`). No `@helia/verified-fetch`/service worker (zero hits in `src/`). `Hud.tsx` pill shows state/players/relay/transports only. Audit nit: `served` Proxy (`ipfsSeed.ts:66-74`) counts every post-seed local `blockstore.get()` (incl. own re-reads), not Bitswap-outbound — fix semantics when wiring real serving.
**Fix:** await/log walk completion, surface CID+seeded+served (real Bitswap-outbound) in visible pill, keep polling while seeding; add maintained `@helia/verified-fetch` (or `@ipfs-shipyard/service-worker-gateway`) path. **Gate:** peer A `seeded=1`; peer B (fresh, gateway blocked) boots via Bitswap; A records `served>0`.

### BUG-14 (P1, carried) — Sun/shadow rig never follows tank (wiring bugs defeat the helper)
**Repro (code):** drive >~20u from spawn in browser — shadows skew/vanish. `SceneSetup.tsx:78` uses child `group.position` (Rapier syncs parent `RigidBody`, child local stays ~origin; everywhere else uses `getWorldPosition`, e.g. `CameraRig.tsx:34,69`); `:88-96,125` never assigns `sunTargetRef` object to `light.target` (effect adds default origin target). `sunRigForTarget` (`constants.ts:331-341`) correct but unreachable; also no finite-input guard (`NaN` propagates).
**Fix:** `getWorldPosition()` for the rig source; `light.target = sunTargetRef.current` (add that object to scene once); guard NaN in helper. Add an integration test or E2E screenshot after a >25u drive asserting shadow presence. Same dead-helper pattern: `minimapPoint` (`constants.ts:409-424`) is tested but never called by `MiniMap.tsx` — wire it or delete it.

### BUG-12 (P1, carried) — Direct browser↔browser WebRTC upgrade unproven; label ambiguity hides outcome
**Repro:** clean E2E re-run: `p2p.spec.ts:43` B stuck `connecting:0` 60 s (local-relay topology never came online). QA gateway peers show `circuit-relay` (+ transient `webrtc` in prod-kubo status snapshots) but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182-189`) → relayed `p2p-circuit/webrtc` conns mislabel as direct. Upgrade failures written to `status.error` (`:351`) but invisible (pill `Hud.tsx:110` error-state only; test span omits error).
**Fix:** label by *connection* remote addr with circuit-relay taking precedence (or report both); surface upgrade attempt/outcome in status span + pill warning; prove direct DataChannel in `p2p.spec` **and** a Kubo-topology run.

### BUG-13 (P2, carried) — Gateway console noise + bootstrap drift
Every gateway peer this run: `HTTP404 …/ipfs/<CID>/bootstrap.json`, `HTTP400 …/ipfs/bootstrap.json` (`fetchDynamicBootstrap` probes, no negative caching), favicon via `./vite.svg` (`index.html:5`). `:8453` WSS in `DEFAULT_BOOTSTRAP:118` contradicts comment :112 + `bootstrap.json` (which also lacks `cid`/IPNS; `pin.sh` never writes it). `usableBootstrap` doesn't filter `/wss/p2p/` on HTTPS and its unit test asserts retention (`netClient.test.ts:13`).
**Fix:** single source of truth for bootstrap list; filter `/wss/` on https; negative-cache bootstrap probes (or probe only from root origin); add favicon; add `cid` to `bootstrap.json` and update in `pin.sh`.

### P3 residuals
Allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `as never` casts (`ipfsSeed.ts:120,124,128,165`, `netClient.ts:469`); Vite chunk warnings (rapier 2.1 MB); long-drive maze soak + real-GPU FPS still not done; sibling-lane port collisions on 4173/14001 make parallel E2E runs misleading (infra note, not app bug — clean re-runs required).

## What IS solid (keep)
Build/lint/unit green (61/61) with dist hash-identical to pinned CID; radar full-disc fix verified by pixels; notice clock unification structurally sound; camera framing + paired tread tracks + expiring bursts match reference directionally (spawn screenshots clean, no litter); deterministic maze congruent across hosts in screenshots; cross-host mutual visibility through real Kubo WebTransport *can* occur (~03:25Z both ways) with zero external requests; forwarder unit healthy; Helia/Bitswap/Kubo stack is maintained upstream with exact pins and no patches; honest relay/player split in the common case.

## Prioritized Fixes for the Builder
1. **P0 / BUG-11:** Canonicalize PeerIDs everywhere or non-persistent gameplay peerstore; dedupe/prune roster by canonical ID. Gate: E2E 4/4 ×3 + simultaneous-gateway both-ways steady `remote=1` ≥30 s, zero pageerrors, no ghosts on reload, cross-host steady (not one-poll transient).
2. **P0 / BUG-2:** Finish seeding (seeded=true, real Bitswap-outbound served counter, visible HUD diagnostics, loud errors) + verified-fetch/SW fetch path. Gate: gateway-blocked fresh peer boots via Bitswap; first peer served>0.
3. **P1 / BUG-14:** Fix sun-rig wiring (`getWorldPosition` + `light.target` assignment + NaN guard); wire or delete dead `minimapPoint`; add drive-away shadow integration check.
4. **P1 / BUG-12:** Fix `transportLabel` precedence, surface upgrade outcome, prove direct WebRTC in `p2p.spec` + Kubo topology.
5. **P2 / BUG-13:** Bootstrap single-source-of-truth, `/wss/` https filter (+ fix asserting test), probe negative-caching, favicon, `bootstrap.json` cid.
6. **P3:** Narrow gater/casts, chunk splitting, dispose Effects geometries, long-drive soak, real-GPU check.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 69c1538974f8b0a5fe730020fa11f3bffb1f161f
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS (chunk warnings only), unit 61/61; dist hashes == pinned CID bafybeib…pigah4
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts'   # 1 passed (20.1s, zero page errors)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts tests/prod-kubo.spec.ts'
#   clean re-run: 3 failed — p2p B connecting:0 @60s; prod-kubo WS B remote=2 @90s; HTTPS A remote=2 @90s
# QA cross-host simultaneous (pinned CID, HTTPS both, skyloft + hyrulecastle, ~90s polls):
#   sky QaSky69: remote=1 only poll-8 @03:25:10Z (+QaCastle69 scoreboard), then RELAY ONLY remote=0
#     final online:1:webtransport:…:1:0:0:0:0:14 → xhost-sky-69c.png (RELAY ONLY)
#   castle QaCastle69: remote=1 (ghost ya), peaked remote=2 (+QaSky69) @03:25:05Z, final remote=1 ya-only
#     online:2:webtransport,circuit-relay:…:1:1:1:0:0:31 → xhost-castle-69c.png
#   both: bagqbe… pageerror, bootstrap 404/400 console, seeded=0 served=0, zero external reqs, shellSeen=true
curl -X POST http://127.0.0.1:5001/api/v0/id          # Kubo 0.43.2, PeerID matches task brief
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # tank2tank/v1 + discovery ✅
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?type=recursive"  # bafybeib…pigah4 ✅
systemctl is-enabled tank2tank-pubsub-forward  # enabled ✅
systemctl is-active  tank2tank-pubsub-forward  # active ✅
grep -rni "serviceWorker|verified-fetch" src/    # (no hits → no SW fetch path, BUG-2)
ssh yeshey@hyrulecastle  # x86_64, nix 2.34.9; gw :8452 200; /tmp/qa69 cleaned, no leftover probe procs
```

## Screenshots
- `docs/screenshots/latest-69c1538.png` (and gitignored `latest.png`) — local preview smoke at `69c1538`: paired tread trail, no litter, soft spawn shadows, radar full-disc.
- `docs/screenshots/xhost-sky-69c.png` — skyloft cross-host peer at end-of-run: RELAY ONLY after transient mutual sighting (BUG-11).
- `docs/screenshots/xhost-castle-69c.png` — castle cross-host peer: ONLINE via relay, ghost `ya` in scoreboard, `QaSky69` sighting transient.

## Human requests
- None for host/NixOS changes: forwarder installed+healthy; WebTransport bootstrap needs no new ports; no secrets requested.
- Optional operational note (no action now): Kubo WebTransport certhashes rotate ~14-day; `fetchDynamicBootstrap` exists but `docs/deploy/bootstrap.json` (live `:8451` copy) must be regenerated on rotation — builder owns this in BUG-13. Direct `curl http://127.0.0.1:8451/bootstrap.json` returned `000` this run (Serve root behaviour) — worth a human glance only if players report bootstrap staleness; gateway `:8452` path works.
