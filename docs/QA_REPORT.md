# QA Report — Tank2Tank @ `6bda8ea`

- **Tested Commit:** `6bda8ea` — `fix(M1 visuals): kill-feed lines fade out on their own stamp — no snap-off at prune (#29953571)`. Range `69c1538..6bda8ea` (15 files, +721/−143) is a Lane-1 visuals slice: kill-feed per-entry expiry+fade (`KillFeedEntry{id,text,bornAt}`, `constants.ts:485-568`, `Hud.tsx:92,102,149`), centre-notice stamp-driven fade, radar rim-clamp now actually calling `minimapPoint`, burst colours centralised, Effects geometry disposal, and sun-rig fix `b6a8628`. **No changes to `src/lib/netClient.ts`, `ipfsSeed.ts`, `remoteWorld.ts`, `protocol.ts`, or `package.json`** (verified `git diff` empty) — all carried net/IPFS bugs below are byte-identical code, re-proved live.
- **Branch / worktree:** `t3/1690668f` at `/home/yeshey/.t3/worktrees/tank2tank/t3-1690668f-d5d3a40ab24c3065`
- **Date / hosts:** 2026-12-14, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `pubsub/ls` = both `_peer-discovery._p2p._pubsub` + `tank2tank/v1`) + `hyrulecastle` (`x86_64-linux`, SSH OK, Nix 2.34.9, probe via ephemeral `nix shell nodejs_24+chromium` in `/tmp/qa_castle_probe` on castle, cleaned after).
- **Pinned CID tested:** `bafybeicmyxgklb6trryhjqxbbwkd3kd6wuujdgn2t7y3f6msgqbbkrdmee` (recursive pin ✅ on Kubo). Fresh `6bda8ea` build assets (`index-CNfvS-TH.js`, `vendor-libp2p-W1pqgMkk.js`, `vendor-three-CdDApNws.js`, `vendor-rapier-BodjHcp2.js`, `index-B4Vng4yl.css`) **exactly match** gateway `:8181`/HTTPS `:8452` `index.html` — gateway runs current code.
- **Hosts ran what:** Build/lint/unit/smoke/p2p/prod-kubo E2E on **skyloft** (sequential, ports 4173/14001/14002 freed between runs — a stale sibling `test-relay.mjs:14001` pid 1048432 was killed first); single-browser gateway peer on **hyrulecastle**; simultaneous cross-host pair was *not* re-run this pass (castle peer saw a live remote, see matrix). Parallel sub-agents: code/Kubo audit, hyrulecastle probe, P2P-test audit (findings integrated). This report + commits are QA-owned. No app source modified.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (The close-up reference deleted 2026-12-13 is **not** used.)

## Verdict: **PARTIAL**

Lane-1 slice is sound: build/lint/unit green (**70/70**, up from 61 — kill-feed expiry/fade helpers unit-covered), smoke **PASS** with zero page errors *and* the new sun-rig-follows-tank assertion passing (BUG-14 fixed in-range, `SceneSetup.tsx:83,108`), radar rim-clamp wired, no FPS overlay. Fresh spawn screenshot matches the reference directionally (white grid, rounded gray walls, blue tank, pill HUD, circular radar).

Why PARTIAL, not PASS — net/IPFS P0s unchanged and re-proved, E2E this run **1/4**:

1. **BUG-11 (P0, still open) — roster corruption.** `p2p.spec` stuck `connecting:0` 60 s (never online via local relay — worse than a wrong count); prod-kubo WS `remote=0` at 120 s test timeout; HTTPS-origin test *did* mesh to `remote=1` both ways but then failed strict zero-console-error assertion on bootstrap 404s, and its page snapshot shows the tell-tale corruption: scoreboard `QaCastle7f` + ghost `ya` + `HttpsBravo`, pill **“3 players”** for a 2-peer test. Every gateway peer logs the uncaught `bagqbe…` base58btc pageerror.
2. **BUG-2 (P0, still open) — seeding never completes.** Castle gateway peer: `…:1:1:2:0:0:31` — `seeded=0, served=0` after ~95 s despite `fetched=31`. No `@helia/verified-fetch`/service worker; bundle arrives via Kubo HTTP gateway; HUD pill shows none of the IPFS counters.
3. **BUG-12 (P1, still open) — direct WebRTC unproven/ambiguous.** `p2p.spec` never reached `online`, so its 120 s `webrtc`-label poll never ran. Castle peer shows `webtransport,circuit-relay,webrtc`, but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182`) so relayed conns mislabel as direct — cannot claim a proven direct DataChannel from the label alone.

**Cross-host note (honest):** castle browser on the pinned HTTPS gateway reached `online` in ~7 s, hit `remote-count=1` by ~9 s (a live skyloft-side peer), and saw the arena/tank/radar correctly — so cross-host *reachability + discovery through real Kubo* is proven this run (`crossHostVerified=true` for “castle peer can join via skyloft Kubo and see a remote”), but a *controlled simultaneous pair with exact counts* was not executed (castle probe was single-browser; the simultaneous HTTPS E2E on skyloft meshed yet over-counted to 3 incl. ghosts). Treat cross-host counting as still flaky until BUG-11 lands. `p2pVerified=false` (same-host controlled assertions failed), `ipfsVerified=false` (fetch ✅, seeding ❌).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint (`npm ci` 729 pkgs). Chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 925 kB, `vendor-three` 697 kB). Fresh `dist/` hashes **exactly match** pinned CID `bafybeic…krdmee` gateway assets. `base:'./'` ✅. |
| Unit tests (`npm run test`) | ✅ PASS | **70/70** (protocol 8, maze 7, combat 7, constants 37, remoteWorld 4, netClient 7). |
| Builder E2E (`smoke` + `p2p` + `prod-kubo`, sequential, clean ports) | ❌ **FAIL 1/4** | Smoke ✅ 52.9 s zero page errors (incl. sun-rig-follow assertion). `p2p.spec`: A `connecting:0:::0:0:0:0:0:0` @60 s ❌. Prod-kubo WS: `remote-count=0` (expected `1`) @90 s → 120 s test timeout ❌. Prod-kubo HTTPS: meshed (remote=1, scoreboard incl. ghosts, pill “3 players”) then **failed zero-console-error** assertion — 2×404 per peer ❌. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (spawn framing) | `latest-6bda8ea.png` (smoke, QA Tank): bright white grid floor (faint light-gray), thick rounded off-white/gray maze walls, soft shadows at spawn, elevated-iso, sky-blue rounded tank legible, charcoal treads, pill HUD + circular radar (player dot centred), no FPS overlay. Castle shot `xhost-castle-6bda.png`: same arena/tank/radar, “online – 2 peers” pill. Tank still smaller than reference; 5 wheels not individually countable at 1280×800 SwiftShader. Shadows at spawn present; >20u drive-away shadow now covered by smoke sun-rig assertion (pixels not re-verified far from spawn). |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 unit tests. Congruent spawn wall geometry across hosts in screenshots. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Rim-clamp fix now wired (`MiniMap.tsx:90` calls `minimapPoint`, previously dead-but-tested). Screenshots: walls fill disc correctly, blue player dot + heading wedge centred. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke: WASD drive, mouse aim/fire, shell observed, dummy shootable, zero page errors. Kill-feed fade is unit-covered (smoke never takes a hit — no live visual of fade/expiry). Remote-shell receipt across peers not confirmed this run (mesh tests failed before cross-fire assertions). |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive ✅. HTTPS `:8452` 200 from skyloft **and** hyrulecastle (0.07 s); headless Chromium entered arena from `/ipfs/<CID>/` on castle, settled, canvas present. `base:'./'` ✅. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Castle: `ipfsSeeded=0, blocksServed=0, blocksFetched=31` after ~95 s. No verified-fetch/SW (zero hits in `src/`). Fresh browser with gateway blocked cannot boot. Sandbox note: castle probe scrolls via Kubo HTTP, not Bitswap. No HUD diagnostics (counters exist on `NetStatus` `netClient.ts:291-295`, never rendered; pill `Hud.tsx` shows state/players/relay/transports only). |
| Same-host P2P via local relay (`p2p.spec`, relay :14001) | ❌ **FAIL (carried BUG-12/11)** | A stuck `connecting:0:::0:0:0:0:0:0` full 60 s — never dialled relay. (Port was verified free before run; stale sibling relay on 14001 killed.) |
| Same-host P2P via production Kubo (`skyloft`) | ❌ **FAIL (carried BUG-11)** | WS test: both peers relay-connected but `A remote-count=0` @90 s → 120 s timeout, pill “RELAY ONLY · 0 players · 1 relay · webtransport”. HTTPS test: meshed to remote=1, but scoreboard gained ghost `ya` + stale `QaCastle7f`, pill “3 players” — count corruption again. Precondition healthy (forwarder active, both topics in `pubsub/ls`). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⚠️ **PASS-reachability / FAIL-controlled-pair** | Castle (`CastleProbe`, pinned CID, HTTPS): `online:2:webtransport,circuit-relay,webrtc:…:1:1:2:0:0:31`, `remote-count=1`, `players=1` by ~9–15 s, screenshot saved. Proves castle browser discovers a live remote through skyloft Kubo WebTransport. Not a controlled simultaneous pair (names/counts exactness unproven; skyloft-side HTTPS E2E over-counted ghosts same run). `crossHostVerified=true` (reachability), caveat above. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p, no `patch-package`/`overrides`/`patches/` (grep `package.json`/`package-lock.json` clean); Helia/Bitswap/Kubo WebTransport maintained upstream, exact-pinned (`libp2p 3.5.6`, `helia 7.2.1`, `@helia/bitswap 4.0.22`, `gossipsub 17.2.7`). ⚠️ Incomplete multibase guard (BUG-11 root); hand-rolled DAG walk + Proxy served-counter + `as never` casts (`ipfsSeed.ts:41-80,120,124,128,165`); allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `tagMeshPeers:false` workaround (`:427`); `:8453` drift; `seedCurrentPage` swallows errors silently. New Lane-1 helpers clean/pure/well-tested. |

## Prior-bug status (from `69c1538` report)

| Prior bug | Status at `6bda8ea` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content) | ✅ Still fixed — WebTransport bootstrap works from HTTPS origins on both hosts (castle peer online ~7 s). |
| BUG-2 Helia seeding | ❌ **Still open, unchanged** — `seeded=0 served=0` (fetched=31) on castle; no SW/verified-fetch; no HUD diagnostics. P0. |
| BUG-3 `:8453` WSS bootstrap drift | ❌ **Still open** — addr in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) vs comment “remains DROPPED” (:112) and absence from `docs/deploy/bootstrap.json`; `/wss/p2p/` not filtered on HTTPS (`netClient.test.ts:13` asserts retention). P2. |
| BUG-4 external HDR CDN | ✅ Fixed (kept). |
| BUG-5 FPS `Stats` overlay | ✅ Fixed (kept) — absent in both screenshots. |
| BUG-6 HUD overstates connectivity | ⚠️ Relay/player split landed, but counts corrupt via BUG-11 (HTTPS pill “3 players” in 2-peer test); `webrtc` label can mean relayed-circuit (BUG-12). |
| BUG-7 camera/hygiene + BUG-14 sun rig | ✅ **BUG-14 FIXED in-range** (`b6a8628`): `SceneSetup.tsx:83` `getWorldPosition`, `:108` `light.target = target`, NaN guard `constants.ts:414-417`; smoke sun-rig-follow assertion passed this run. Camera accepted. |
| BUG-8 player count | ❌ **Still open** — WS `remote=0` (never meshed), HTTPS pill “3 players” + ghost `ya`/`QaCastle7f` in scoreboard. Same BUG-11 root. |
| BUG-9 forwarder snippet | ✅ Closed (kept) — `pubsub/ls` shows both topics this run; Kubo `id` + pin healthy. |
| BUG-10 E2E flake (smoke) | ✅ Smoke held (52.9 s). New failures are BUG-11/12/13, not BUG-10. Notice/kill-feed single-clock structurally sound. |
| BUG-11 Helia peerstore mesh/roster | ❌ **Still open, unchanged code** — E2E 1/4; `bagqbe…` pageerror every gateway peer; ghosts live. P0. |
| BUG-12 WebRTC upgrade | ❌ **Still open** — `p2p.spec` `connecting:0` 60 s; label ambiguity (`netClient.ts:182`). Castle `webrtc` label present but unprovable as direct due to mislabel. P1. |
| BUG-13 console noise/drift | ❌ **Still open** — bootstrap.json 404/400 every gateway peer (this run *failed* the HTTPS E2E zero-error assertion — escalating from noise to gate failure); `:8453` drift. P2. |

## Defects (exact repro, prioritized)

### BUG-11 (P0, carried) — Helia IDB peerstore poisons roster: ghosts, over/under-count, uncaught multibase pageerror
**Repro:**
```bash
nix develop --command bash -c 'npm run test:e2e -- tests/p2p.spec.ts tests/prod-kubo.spec.ts'
# this run (ports 4173/14001 free, sequential): 3 failed
#  p2p.spec: A "connecting:0:::0:0:0:0:0:0" @60s (never online)
#  prod-kubo WS: A remote-count=0 (expected 1) @90s → 120s test timeout; pill RELAY ONLY
#  prod-kubo HTTPS: meshed remote=1 BUT scoreboard +QaCastle7f +ghost "ya", pill "3 players";
#    then failed zero-console-error (bootstrap 404 ×2/peer)
# castle gateway peer (pinned CID, HTTPS, ~95s):
#   pageerror: Unable to decode multibase string "bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely", base58btc decoder only supports inputs prefixed with z
```
**Root cause (audited, unchanged):** Helia-light persists peerstore to IDB (`ipfsSeed.ts:101-110,124`); peers reload in CID/base32 form (`bagqbe…`). Guard `peerIdFromString(peerIdStr, base58btc)` (`netClient.ts:361`) throws *while evaluating the argument*, before `.catch/.finally` attach — uncaught, skips constructed-addr dials. `RemoteWorld` keys raw strings (`remoteWorld.ts:25,36`); player count unions raw forms (`netClient.ts:238,245,253,275`) → same peer counted twice / stale forms never pruned (ghosts `ya`, `QaCastle7f`). `tagMeshPeers:false` (`netClient.ts:421-427`) is an admitted symptom workaround.
**Fix (upstream-shaped, no patching js-libp2p):** canonicalize PeerIDs at every boundary (decode accepting base58btc **and** CID/base32, key `RemoteWorld`/roster/counts by canonical `peerId.toString()`), or stop persisting the gameplay peerstore to IDB (in-memory peerstore; persistence buys nothing session-scoped). Add regression E2E: two simultaneous gateway peers → both `remote=1` steady ≥30 s, zero pageerrors, 3× consecutive; assert no ghost names after reload.
**QA acceptance:** full E2E 4/4 ×3 + QA simultaneous-gateway probe both-ways steady `remote=1`, zero pageerrors, cross-host counts exact and steady.

### BUG-2 (P0, carried) — Browsers fetch blocks but never seed/serve; no Bitswap fetch path; no HUD diagnostics
**Repro:** castle gateway peer (above): trailing `{seeded}:{served}:{fetched}` = `0:0:31` after ~95 s. `seedCurrentPage` (`ipfsSeed.ts:148-190`) fire-and-forget depth≤6 walk, errors swallowed (`:187-189`, call site `netClient.ts:537-541`). No `@helia/verified-fetch`/service worker (zero hits in `src/`). `Hud.tsx` pill shows state/players/relay/transports only. Audit nit: `served` Proxy (`ipfsSeed.ts:66-74`) counts every post-seed local `blockstore.get()` (incl. own re-reads), not Bitswap-outbound — fix semantics when wiring real serving.
**Fix:** await/log walk completion, surface CID+seeded+served (real Bitswap-outbound) in visible pill, keep polling while seeding; add maintained `@helia/verified-fetch` (or `@ipfs-shipyard/service-worker-gateway`) path. **Gate:** peer A `seeded=1`; peer B (fresh, gateway blocked) boots via Bitswap; A records `served>0`.

### BUG-12 (P1, carried) — Direct browser↔browser WebRTC upgrade unproven; label ambiguity hides outcome
**Repro:** `p2p.spec.ts:42` A stuck `connecting:0` 60 s (local-relay topology never came online — pre-check: port 14001 verified free, stale sibling relay killed). Castle gateway peer shows `webtransport,circuit-relay,webrtc` but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182-189`; same pattern `:330`) → relayed `p2p-circuit/webrtc` conns mislabel as direct. Upgrade failures go to `status.error` (`:351`) but are invisible (pill error-state only; test span omits error).
**Fix:** label by *connection* remote addr with circuit-relay taking precedence (or report both); surface upgrade attempt/outcome in status span + pill warning; prove direct DataChannel in `p2p.spec` **and** a Kubo-topology run.

### BUG-13 (P2, carried — escalating) — Gateway console noise now fails E2E + bootstrap drift
Every gateway/HTTPS peer: `404 …/ipfs/<CID>/bootstrap.json`, `400 …/ipfs/bootstrap.json` (`fetchDynamicBootstrap` probes `./bootstrap.json` then `../bootstrap.json`, no negative caching). This run the HTTPS E2E's zero-console-error assertion failed *solely* on these 404s (meshing itself worked) — noise has become a gate failure. `:8453` WSS in `DEFAULT_BOOTSTRAP:118` contradicts comment :112 + `bootstrap.json` (no `cid`/IPNS; `pin.sh` never writes it). `usableBootstrap` doesn't filter `/wss/p2p/` on HTTPS and its unit test asserts retention (`netClient.test.ts:13`).
**Fix:** single source of truth for bootstrap list; filter `/wss/` on https; negative-cache bootstrap probes (or probe only from root origin); add favicon; add `cid` to `bootstrap.json` and update in `pin.sh`; either relax the HTTPS E2E filter to allow bootstrap-probe 404s *with a tracking issue*, or (preferred) silence the probes so the strict assertion passes.

### P3 residuals
Allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `as never` casts (`ipfsSeed.ts:120,124,128,165`, `netClient.ts:469`); Vite chunk warnings (rapier 2.1 MB); long-drive maze soak + real-GPU FPS still not done; sibling-lane port collisions on 4173/14001 make parallel E2E misleading (kill stale `test-relay.mjs` before runs — infra note, not app bug).

## What IS solid (keep)
Build/lint/unit green (70/70) with dist hash-identical to pinned CID; BUG-14 sun-rig fix verified by passing smoke assertion (getWorldPosition + light.target assignment); kill-feed/notice expiry+fade on a single `performance.now()/1000` clock (`nowSeconds()`, `constants.ts:124`) with unified invalid-input policy and 37 constants tests; radar `minimapPoint` now wired; camera framing + tread tracks match reference directionally (spawn screenshots clean); deterministic maze congruent across hosts; castle→skyloft Kubo WebTransport join works in ~7 s with zero external requests; forwarder healthy; Helia/Bitswap/Kubo stack maintained upstream, exact pins, no patches; `base:'./'` loads from `/ipfs/<CID>/` on both hosts.

## Prioritized Fixes for the Builder
1. **P0 / BUG-11:** Canonicalize PeerIDs everywhere or non-persistent gameplay peerstore; dedupe/prune roster by canonical ID. Gate: E2E 4/4 ×3 + simultaneous-gateway both-ways steady `remote=1` ≥30 s, zero pageerrors, no ghosts on reload, cross-host steady (not one-poll transient).
2. **P0 / BUG-2:** Finish seeding (seeded=true, real Bitswap-outbound served counter, visible HUD diagnostics, loud errors) + verified-fetch/SW fetch path. Gate: gateway-blocked fresh peer boots via Bitswap; first peer served>0.
3. **P1 / BUG-12:** Fix `transportLabel` precedence, surface upgrade outcome, prove direct WebRTC in `p2p.spec` + Kubo topology. (Also diagnose why `p2p.spec` A never left `connecting:0` with a free relay port — may be BUG-11-adjacent peerstore throw during relay dial.)
4. **P2 / BUG-13:** Bootstrap single-source-of-truth, `/wss/` https filter (+ fix asserting test), probe negative-caching, favicon, `bootstrap.json` cid — this now blocks the HTTPS E2E gate.
5. **P3:** Narrow gater/casts, chunk splitting, long-drive soak, real-GPU check.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 6bda8ea
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS (chunk warnings only), unit 70/70; dist hashes == pinned CID bafybeic…krdmee
nix develop --command bash -c 'npm run test:e2e -- tests/smoke.spec.ts'      # 1 passed (52.9s, zero page errors, sun-rig followed)
nix develop --command bash -c 'npm run test:e2e -- tests/p2p.spec.ts'        # 1 failed: connecting:0 @60s
nix develop --command bash -c 'npm run test:e2e -- tests/prod-kubo.spec.ts'  # 2 failed: WS remote=0 @120s timeout; HTTPS meshed but 404 console errors
# castle (hyrulecastle, ephemeral nix shell, /tmp/qa_castle_probe, cleaned):
#   pinned-CID HTTPS peer CastleProbe: online ~7s, remote=1 ~9s, {seeded}:{served}:{fetched}=0:0:31,
#   bagqbe… pageerror + bootstrap 404/400; screenshot xhost-castle-6bda.png
# Kubo: id=12D3KooWE22D… (kubo/0.43.2), pubsub/ls both topics, pin recursive, gateway 200 both hosts
```

Screenshots: `docs/screenshots/latest-6bda8ea.png` (smoke spawn, = `latest.png`), `docs/screenshots/xhost-castle-6bda.png` (castle gateway peer).
