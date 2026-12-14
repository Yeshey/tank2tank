# QA Report — Tank2Tank @ `728d9e5`

- **Tested Commit:** `728d9e5d2ff3f5af204985639e68b2b8b1d425dd` — Merge of Lane-1 visuals (`d391de2` paired tread tracks, `70557ea` impact bursts, `cf0880e` frame-rate-independent camera damping, `23d10b3` studio sun rig) on top of `ead27dc` (Helia salvage `8bcf3ff` + camera `35e6d89` + smoke race fix). Diff `ead27dc..728d9e5`: **no `src/lib/*` changes** (visuals/constants only) — verified by sub-agent audit.
- **Branch / worktree:** `t3/4f70b099` at `/home/yeshey/.t3/worktrees/tank2tank/t3-4f70b099-f808a80cb3b59a54`
- **Date / hosts:** 2026-12-14, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `tank2tank-pubsub-forward` enabled+active, both topics in `pubsub/ls`) + `hyrulecastle` (`x86_64-linux`, SSH OK, Nix 2.34.9, gateway 200; QA probes in `/tmp/qa-hyrule/repo`, cleaned after)
- **Pinned CID tested:** `bafybeigj2ntar6mx46lu3cpakl44mr7l3gjounrzwoltk3susjaoal5ykq` — recursive pin present on Kubo (37 pins total); gateway `index.html` assets (`index-j_3eMP28.js`, `vendor-libp2p-W1pqgMkk.js`, `vendor-three-SEhoWWwA.js`, `vendor-rapier-BodjHcp2.js`) **exactly match** a fresh `728d9e5` build. Gateway runs current code.
- **Hosts ran what:** Build/lint/unit/E2E + gateway simultaneous pair + skyloft cross-host peer on **skyloft**; castle cross-host peer on **hyrulecastle** (stale checkout at `8ab049d` used only as Playwright/node_modules host — the *page* under test is the pinned-CID gateway build, identical on both). Parallel sub-agents: read-only code audit + hyrulecastle prep (findings integrated below). This report + commits are QA-owned. No app source modified.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (The close-up reference deleted 2026-12-13 is **not** used.)

## Verdict: **PARTIAL**

Visual lane landed cleanly at helper level and the build is green: camera framing, paired tread tracks (faint trail visible in `latest-728.png`), expiring impact bursts (no permanent orange litter), and no FPS overlay. Cross-host P2P **works** — simultaneous skyloft↔hyrulecastle peers from the pinned CID saw each other (mutual scoreboard names, identical spawn maze, `webrtc` label present, ~11–13 s to first remote).

Why PARTIAL, not PASS — the three P0/P1 regressions from `ead27dc` are **byte-identical still open** (no `src/lib` changes in this range), plus one new visual integration bug the unit tests missed:

1. **BUG-11 (P0, still open) — roster corruption / multibase pageerror.** Builder E2E **2/4** again (`p2p.spec` WebRTC poll timeout 120 s; HTTPS-origin `remote B=0` @90 s). QA simultaneous gateway pair: both peers reached each other (scoreboard + radar show the other tank) but `remote-count=2` (expected 1), both log the uncaught `bagqbe…` base58btc pageerror, `seeded:served:fetched=0:0:31`. Cross-host run inflated further: sky `remote=3`, castle `remote=3` with **ghost names** `ya`, `ProbeS` from earlier sessions replayed via the IDB-persisted peerstore/roster. Root cause as audited: `peerIdFromString(…, base58btc)` at `netClient.ts:361` throws synchronously on CID-form ids *before* `.catch` attaches; `RemoteWorld` keys raw strings (`remoteWorld.ts:25,36`) so the same peer in `z…`+`b…` forms counts twice (and stale forms never prune).
2. **BUG-2 (P0, still open) — seeding never completes.** Helia/Bitswap wired upstream (`helia@7.2.1`+`@helia/bitswap@4.0.22`, shared node, `ipfsSeed.ts:87-131`) but every QA gateway run ends `…:1:<players>:<topic>:0:0:31` — `ipfsSeeded=0`, `blocksServed=0`, `blocksFetched=31`. `seedCurrentPage` (`ipfsSeed.ts:148-190`) swallows all errors; no `@helia/verified-fetch`/service worker exists, bundle still arrives via Kubo HTTP gateway; HUD pill shows none of it (hidden test span `GameScene.tsx:527` only).
3. **BUG-12 (P1, still open, slightly changed shape) — direct WebRTC upgrade unproven in the hermetic test, but gateway runs now label `webrtc`.** `p2p.spec` (local relay) still times out at 120 s. QA gateway/cross-host peers *do* show `webtransport,circuit-relay,webrtc` from ~35 s — but `transportLabel` (`netClient.ts:181-190`) checks `/webrtc` before `/p2p-circuit`, so relayed `…/p2p-circuit/webrtc/…` connections mislabel as direct. No run proves a direct DataChannel; upgrade failures are invisible (pill shows error only in `error` state, `Hud.tsx:106`; test span omits `error`).
4. **BUG-14 (new, P1 visual integration) — sun rig does not actually follow the tank.** `SceneSetup.tsx:78` reads `group.position` (local) of the `TankModel` group nested inside a Rapier `RigidBody` — Rapier syncs the parent, so the child's local position stays ~`(0,0,0)` and the rig key never changes past spawn. And `:88-96,125` never assigns the rendered `<object3D ref={sunTargetRef}>` to `light.target` (the effect adds the light's default origin target), so the directional light always aims at the world origin. Net effect: shadows skew/die with distance from spawn — the exact failure the pure `sunRigForTarget` helper (`constants.ts:266`) was supposed to fix. Helper is correct; wiring is broken; zero integration coverage. Spawn screenshots still look right, which is why prior slices missed it.

Plus carried BUG-13 drift: `:8453` WSS addr still in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) despite its own comment saying DROPPED and absence from `docs/deploy/bootstrap.json`; `usableBootstrap` filters `/ws/p2p/` but not `/wss/p2p/` on HTTPS, so the known-502 addr is still dialled; every gateway peer logs `./bootstrap.json` 404 + `/ipfs/bootstrap.json` 400 console errors (so "zero console errors" is false on gateway origin; local-preview smoke is clean).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint. Chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 925 kB, `vendor-three` 697 kB). Fresh `dist/` hashes **exactly match** pinned CID `bafybeig…5ykq`. Mandated command's exit was masked by the harness trap (143) after all steps printed PASS — re-verified by output. |
| Unit tests (`npm run test`) | ✅ PASS | 52/52 (maze 7, combat 7, protocol 8, remoteWorld 4, netClient 7, constants 19). |
| Builder E2E (`npm run test:e2e`) | ❌ **FAIL (carried)** | **2/4** in 6.3 m: smoke ✅, prod-kubo WS ✅; `p2p.spec` "neither peer upgraded to direct webrtc" 120 s timeout ❌; HTTPS-origin `remote-count B=0` after 90 s ❌ (A saw B). Same shape as `ead27dc` — no `src/lib` change in range. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (spawn framing) | `latest-728.png` + `gw728-*.png`: bright white grid floor (faint light-gray), thick rounded off-white maze walls, soft shadows at spawn, ~51° elevated-iso, sky-blue rounded tank legible, charcoal treads, **faint paired tread trail** behind tank (new), pill HUD + circular radar, no FPS overlay, **no burst litter**. Tank still smaller than reference framing; wheels not individually countable at 1280×800 SwiftShader. ⚠️ Shadows >20u from spawn broken (BUG-14). |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 unit tests. `xhost-sky-728` vs `xhost-castle-728`: **identical spawn wall geometry** on two machines — strongest determinism evidence. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Circular radar bottom-right, north-up walls + heading wedge; remote blip visible cross-host and same-host (`gw728-b.png`). |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke + all QA probes: WASD drive, mouse aim/fire, shells fire. Local preview smoke zero page errors. Remote-shell receipt across peers not visually confirmed (mesh works but roster corrupt, BUG-11). |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive ✅. HTTPS `:8452` 200 from skyloft **and** hyrulecastle; headless Chromium entered arena from `/ipfs/<CID>/`, fired, **zero external requests** in every run. `base:'./'` ✅. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Wiring is real upstream code but **never completes**: every gateway/cross-host run ends `seeded=0, served=0, fetched=31`. No verified-fetch/SW — bundle fetched over Kubo HTTP gateway, not Bitswap. Fresh browser with gateway blocked cannot boot. No HUD diagnostics. |
| Same-host P2P via production Kubo (`skyloft`) | ⚠️ **PARTIAL / corrupt (BUG-11)** | QA simultaneous gateway pair: **both** peers rendered the other tank (scoreboards cross-list `QaSkyA728`/`QaSkyB728`, radar blips) and labels reached `webtransport,circuit-relay,webrtc` @~39 s — mesh *flows*. But `remote-count=2≠1` on both, `playerPeers=2`, both `bagqbe…` pageerrors. Builder hermetic HTTPS spec fails one-way (`B remote=0`). Precondition healthy (forwarder active). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ✅ PASS (with roster caveat) | Simultaneous pinned-CID HTTPS peers: sky `QaSkyX728` → `online:4:webtransport,circuit-relay,webrtc:…:1:3:2:0:0:31, remote=3` @26 s (first remote @~13 s); castle `QaCastle728` → `…:1:3:3:0:0:31, remote=3` @31 s (first @~11 s). Mutual scoreboard names (sky lists `QaCastle728`, castle lists `QaSkyX728`), `P2P ONLINE · 3 players`, identical maze, zero external requests. **Caveat:** counts are corrupt (BUG-11) — castle also lists ghosts `ya`, `ProbeS`; sky/castle each claim 3 remotes with only 1 real peer. `crossHostVerified=true` for mutual visibility; counts untrustworthy until BUG-11 fixed. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p, no `patch-package`/`overrides`; Helia/Bitswap/Kubo WebTransport are maintained upstream, exact-pinned. ⚠️ Incomplete multibase guard (BUG-11 root); hand-rolled DAG walk + `as never` casts (`ipfsSeed.ts:120,124,128,165`, `netClient.ts:469`); allow-all `connectionGater` (`netClient.ts:403-407`, documented deliberate); `:8453` drift; `seedCurrentPage` swallows errors silently. New visuals helpers are clean/pure/well-tested — failures are at component wiring (BUG-14), with one false-confidence test (`constants.test.ts:79` asserts lifetimes, never `BURST_WALL_COLOR`). |

## Prior-bug status (from `ead27dc` report)

| Prior bug | Status at `728d9e5` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content) | ✅ Still fixed — cross-host mutual visibility re-verified this run. |
| BUG-2 Helia seeding | ❌ **Still open, unchanged** — `seeded=0 served=0 fetched=31` every run; no SW/verified-fetch; no HUD diagnostics. P0. |
| BUG-3 `:8453` WSS bootstrap drift | ❌ **Still open** — addr in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) vs comment "remains DROPPED" vs absent in `bootstrap.json`; `/wss/p2p/` not filtered on HTTPS. |
| BUG-4 external HDR CDN | ✅ Fixed (kept). Zero external requests in all QA probes. |
| BUG-5 FPS `Stats` overlay | ✅ Fixed (kept). |
| BUG-6 HUD overstates connectivity | ⚠️ Improved (relay/player split) but counts corrupt via BUG-11 (`3 players` with ghosts); `webrtc` label can mean relayed-circuit (BUG-12). |
| BUG-7 camera/hygiene | ✅ Camera accepted. ⚠️ Gater/casts/chunk warnings remain P3. New BUG-14 sun-rig wiring is in this family. |
| BUG-8 player count | ❌ **Regressed further** — was `remote=2` ghost; now `remote=3` cross-host with stale IDB names (`ya`, `ProbeS`). Same BUG-11 root. |
| BUG-9 forwarder snippet | ✅ Closed (kept) — unit `enabled`+`active`, `pubsub/ls` shows both topics this run. |
| BUG-10 E2E flake (smoke) | ✅ Smoke observer fix held (smoke passed). New failures are BUG-11/12, not BUG-10. |
| BUG-11 Helia peerstore mesh/roster | ❌ **Still open, unchanged code** — simultaneous mesh one-way in hermetic E2E, `remote=2` in gateway probe, `bagqbe…` pageerror every peer. Mesh *content* flows cross-host; roster/counts corrupt. P0. |
| BUG-12 WebRTC upgrade | ❌ **Still open** — `p2p.spec` 120 s timeout; gateway `webrtc` label ambiguous (circuit-relay mislabel, `netClient.ts:182`). P1. |
| BUG-13 console noise/drift | ❌ **Still open** — bootstrap.json 404/400 + favicon on gateway origins; `:8453` drift; no `cid` in `bootstrap.json`. P2. |

## Defects (exact repro, prioritized)

### BUG-11 (P0, carried) — Helia IDB peerstore poisons roster: `remote-count=2→3`, ghost names, uncaught multibase pageerror
**Repro:**
```bash
nix develop --command bash -c 'npm run test:e2e'
# 2/4: p2p.spec webrtc poll timeout 120s; HTTPS-origin A remote=1, B remote=0 @90s
# QA gateway simultaneous 2-peer probe (pinned CID bafybeig…5ykq, HTTPS :8452):
#   A: B remote=2 (never 1) status online:3:webtransport,circuit-relay,webrtc:…:1:2:2:0:0:31
#   B: A remote=2 status online:3:webtransport,circuit-relay,webrtc:…:1:2:2:0:0:31
#   BOTH pageerror: Unable to decode multibase string "bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely", base58btc decoder only supports inputs prefixed with z
#   (both DID render each other's tanks — scoreboard/radar cross-check gw728-a/b.png)
# QA cross-host simultaneous (pinned CID): sky remote=3, castle remote=3,
#   castle scoreboard ghosts: ya, ProbeS (prior sessions) + QaSkyX728
```
**Root cause (audited):** Helia-light persists peerstore to IDB (`ipfsSeed.ts:105-110`); peers reload in CID/base32 form (`bagqbe…`). The one guard `peerIdFromString(peerIdStr, base58btc)` (`netClient.ts:361`) throws *while evaluating the argument*, before `.catch/.finally` attach — uncaught, and skips the constructed-addr dials. `RemoteWorld` keys raw strings (`remoteWorld.ts:25,36`); player count unions raw forms (`netClient.ts:245,261-281`) → same peer counted twice, stale forms never pruned (ghosts). `tagMeshPeers:false` (`netClient.ts:421-427`) is an admitted symptom workaround.
**Fix (upstream-shaped, no patching js-libp2p):** canonicalize PeerIDs at every boundary (decode accepting base58btc **and** CID/base32, key `RemoteWorld`/roster/counts by canonical `peerId.toString()`), or stop persisting the gameplay peerstore to IDB (in-memory peerstore; persistence buys nothing session-scoped). Add regression E2E: two simultaneous gateway peers → both `remote=1`, zero pageerrors, 3× consecutive; assert no ghost names after reload.
**QA acceptance:** full E2E 4/4 ×3 + QA simultaneous-gateway probe both-ways `remote=1`, zero pageerrors, cross-host counts exact.

### BUG-2 (P0, carried) — Browsers fetch blocks but never seed/serve; no Bitswap fetch path; no HUD diagnostics
**Repro:** load `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeigj2ntar6mx46lu3cpakl44mr7l3gjounrzwoltk3susjaoal5ykq/` fresh, join, wait ≥60 s, read hidden `p2p-status`: trailing `{seeded}:{served}:{fetched}` = `0:0:31` (gateway pair, sky cross-host, castle cross-host — every run). `seedCurrentPage` (`ipfsSeed.ts:148-190`) fire-and-forget depth≤6 walk, errors swallowed (`:187-189`, call site `netClient.ts:537-541`). No `@helia/verified-fetch`/service worker (zero hits in `src/`). `Hud.tsx` pill shows state/players/relay/transports only.
**Fix:** await/log walk completion, surface CID+seeded+served (real Bitswap-outbound, not blockstore-`get` proxy `ipfsSeed.ts:66-75`) in visible pill, keep polling while seeding; add maintained `@helia/verified-fetch` (or `@ipfs-shipyard/service-worker-gateway`) path. **Gate:** peer A `seeded=1`; peer B (fresh, gateway blocked) boots via Bitswap; A records `served>0`.

### BUG-14 (P1, new) — Sun/shadow rig never follows tank (wiring bugs defeat the helper)
**Repro (code):** drive >~20u from spawn in browser — shadows skew/vanish. `SceneSetup.tsx:78` uses child `group.position` (Rapier syncs parent `RigidBody`, child local stays ~origin; everywhere else uses `getWorldPosition`, e.g. `CameraRig.tsx:34,69`); `:88-96,125` never assigns `sunTargetRef` object to `light.target` (effect adds default origin target). `sunRigForTarget` (`constants.ts:266-274`) correct but unreachable; also no finite-input guard (`NaN` propagates).
**Fix:** `getWorldPosition()` for the rig source; `light.target = sunTargetRef.current` (add that object to scene once); guard NaN in helper. Add an integration test or E2E screenshot after a >25u drive asserting shadow presence. Also fix false-confidence test `constants.test.ts:79` (assert `BURST_WALL_COLOR` value, not lifetimes) and dispose manual materials/geometries in `Effects.tsx:22-28,64-71` on unmount (P3 leak).

### BUG-12 (P1, carried) — Direct browser↔browser WebRTC upgrade unproven; label ambiguity hides outcome
**Repro:** `tests/p2p.spec.ts:88-90` poll for `webrtc` timed out (120 s) in full E2E. QA gateway/cross-host peers show `webrtc` from ~35 s, but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182-189`) → relayed `p2p-circuit/webrtc` conns mislabel as direct. Upgrade failures written to `status.error` (`:351`) but invisible (pill `Hud.tsx:106` error-state only; test span omits error).
**Fix:** label by *connection* remote addr with circuit-relay taking precedence (or report both); surface upgrade attempt/outcome in status span + pill warning; prove direct DataChannel in `p2p.spec` **and** a Kubo-topology run. ICE config shape audited valid for `@libp2p/webrtc@8` — console ICE noise is environmental, not a typo.

### BUG-13 (P2, carried) — Gateway console noise + bootstrap drift
Every gateway peer: `HTTP404 …/ipfs/<CID>/bootstrap.json`, `HTTP400 …/ipfs/bootstrap.json` (`fetchDynamicBootstrap` probes, no negative caching), favicon 404 (`index.html:5` → `./vite.svg`, no `favicon.ico` in `public/`). `:8453` WSS in `DEFAULT_BOOTSTRAP:118` contradicts comment + `bootstrap.json` (which also lacks `cid`/IPNS; `pin.sh` never writes it). `usableBootstrap` doesn't filter `/wss/p2p/` on HTTPS.
**Fix:** single source of truth for bootstrap list; filter `/wss/` on https; negative-cache bootstrap probes (or probe only from root origin); add favicon; add `cid` to `bootstrap.json` and update in `pin.sh`.

### P3 residuals
Allow-all `connectionGater` (`netClient.ts:403-407`, documented deliberate); `as never` casts (`ipfsSeed.ts:120,124,128,165`, `netClient.ts:469`); Vite chunk warnings (rapier 2.1 MB); long-drive maze soak + real-GPU FPS still not done; `treadOpacity(Infinity)`→full-opacity edge semantics enshrined by test (`constants.ts:108-121`).

## What IS solid (keep)
Build/lint/unit green (52/52) with dist hash-identical to pinned CID; camera framing + paired tread tracks + expiring bursts match reference directionally (spawn screenshots clean, no litter); deterministic maze identical across hosts in screenshots; cross-host mutual visibility through real Kubo WebTransport works (~11–13 s to first remote); forwarder unit healthy; Helia/Bitswap/Kubo stack is maintained upstream with exact pins and no patches; zero external requests on gateway origins; honest relay/player split in the common case.

## Prioritized Fixes for the Builder
1. **P0 / BUG-11:** Canonicalize PeerIDs everywhere or non-persistent gameplay peerstore; dedupe/prune roster by canonical ID. Gate: E2E 4/4 ×3 + simultaneous-gateway both-ways `remote=1`, zero pageerrors, no ghosts on reload.
2. **P0 / BUG-2:** Finish seeding (seeded=true, real served counter, visible HUD diagnostics, loud errors) + verified-fetch/SW fetch path. Gate: gateway-blocked fresh peer boots via Bitswap; first peer served>0.
3. **P1 / BUG-14:** Fix sun-rig wiring (`getWorldPosition` + `light.target` assignment + NaN guard); add drive-away shadow integration check; fix burst-colour test assertion.
4. **P1 / BUG-12:** Fix `transportLabel` precedence, surface upgrade outcome, prove direct WebRTC in `p2p.spec` + Kubo topology.
5. **P2 / BUG-13:** Bootstrap single-source-of-truth, `/wss/` https filter, probe negative-caching, favicon, `bootstrap.json` cid.
6. **P3:** Narrow gater/casts, chunk splitting, dispose Effects geometries, long-drive soak, real-GPU check.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 728d9e5d2ff3f5af204985639e68b2b8b1d425dd
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS (chunk warnings only), unit 52/52; dist hashes == pinned CID bafybeigj2ntar6mx46lu3cpakl44mr7l3gjounrzwoltk3susjaoal5ykq
nix develop --command bash -c 'npm run test:e2e'   # 2/4 (smoke+prod-WS PASS; p2p webrtc timeout 120s, HTTPS B remote=0 @90s) — BUG-11/12
# QA gateway simultaneous 2-peer probe (pinned CID, HTTPS :8452, skyloft):
#   A/B both remote=2, online:3:webtransport,circuit-relay,webrtc, …:1:2:2:0:0:31,
#   both bagqbe… pageerror, bootstrap 404/400 console, mutual tanks rendered → gw728-a/b.png
# QA cross-host simultaneous (pinned CID, HTTPS both):
#   sky QaSkyX728 first-remote ~13s, FINAL remote=1 after prune (peaked 3) …:1:1:1:0:0:31 → xhost-sky-728.png
#   castle QaCastleX728 first-remote ~11s, FINAL remote=3 …:1:3:3:0:0:31, ghosts ya/ProbeS → xhost-castle-728.png
#   both: mutual scoreboard names, identical maze, bagqbe… pageerror, seeded=0 served=0 fetched=31, zero external reqs
curl -X POST http://127.0.0.1:5001/api/v0/id          # Kubo 0.43.2, PeerID matches task brief
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # tank2tank/v1 + discovery ✅
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?type=recursive"  # bafybeig…5ykq ✅ (37 pins)
systemctl is-enabled tank2tank-pubsub-forward  # enabled ✅
systemctl is-active  tank2tank-pubsub-forward  # active ✅
grep -rni "serviceWorker|verified-fetch" src/    # (no hits → no SW fetch path, BUG-2)
ssh yeshey@hyrulecastle  # x86_64, nix 2.34.9; gw :8452 200; probes cleaned, no leftover processes
```

## Screenshots
- `docs/screenshots/latest-728.png` (and gitignored `latest.png`) — local preview smoke at `728d9e5`: paired tread trail, no burst litter, soft spawn shadows.
- `docs/screenshots/gw728-a.png` / `gw728-b.png` — simultaneous gateway pair: mutual tanks rendered, `remote=2` corrupt (BUG-11).
- `docs/screenshots/xhost-sky-728.png` / `xhost-castle-728.png` — cross-host simultaneous mesh, identical maze, ghost names on castle.

## Human requests
- None for host/NixOS changes: forwarder installed+healthy; WebTransport bootstrap needs no new ports; no secrets requested.
- Optional operational note (no action now): Kubo WebTransport certhashes rotate ~14-day; `fetchDynamicBootstrap` exists but `docs/deploy/bootstrap.json` (live `:8451` copy) must be regenerated on rotation — builder owns this in BUG-13.
