# QA Report — Tank2Tank @ `c5328fa`

- **Tested Commit:** `c5328fa` — merge of `b2ef0e0 fix(M1 visuals): name-tag fade direction was inverted — visible is post-flip target (#29953573)` (+ `7a96c34` name-tag fade, `6d3fcb1` prior QA). Range `6bda8ea..c5328fa` src diff is **only** `PlayerNameTag.tsx`, `constants.ts`, `constants.test.ts` (verified `git diff --stat` + read-only sub-agent blob check). **No changes to `src/lib/netClient.ts`, `ipfsSeed.ts`, `remoteWorld.ts`, `protocol.ts`, or `package.json`** (blob hashes identical to `6bda8ea`) — all carried net/IPFS bugs below are byte-identical code, re-proved live this run.
- **Branch / worktree:** `t3/6ab59eb9` at `/home/yeshey/.t3/worktrees/tank2tank/t3-6ab59eb9-48971ef664273487`
- **Date / hosts:** 2026-12-14, all probes on **skyloft** (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `pubsub/peers` = 35 on both `tank2tank/v1` + `_peer-discovery._p2p._pubsub`). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout/255 (checked twice, parent + sub-agent) — cross-host skipped per directive, `crossHostVerified: false`. No castle-side evidence this run.
- **Pinned CID tested:** `bafybeiewjrwzu4jfikdwrlox4ektjcc26v2vxhcf7asfu432epc5nttd3e` (recursive pin ✅ on Kubo). Fresh `c5328fa` build `dist/index.html` **byte-diff == pinned CID** gateway `:8181` and HTTPS `:8452` (assets `index-BYqJ5Rpf.js`, `vendor-libp2p-W1pqgMkk.js`, `vendor-three-CdDApNws.js`, `vendor-rapier-BodjHcp2.js`, `index-B4Vng4yl.css`) — gateway runs current code.
- **Hosts ran what:** Everything on skyloft this run (build/lint/unit/smoke/p2p/prod-kubo/single gateway peer; sequential, ports 4173/14001/14002 verified free before/after each run). Parallel read-only sub-agents: code audit (name-tag fix + carried-bug blob equality) and Kubo audit (id/pin/pubsub/gateway/bootstrap) — findings integrated; parent re-proved all verdict drivers live. This report + commits are QA-owned. No app source modified.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (The close-up reference deleted 2026-12-13 is **not** used, not referenced.)

## Verdict: **PARTIAL**

Lane-1 slice is sound: build/lint/unit green (**73/73**, up from 70 — 3 new name-tag semantics tests), smoke **PASS** with zero page errors *and* sun-rig-follow assertion passing, name-tag fade-direction fix `b2ef0e0` verified correct by code audit (helper-only change; component already passed post-flip target) + unit tests. Fresh spawn screenshots match the reference directionally (white grid, rounded gray walls, blue tank, pill HUD, circular radar centred).

Why PARTIAL, not PASS — net/IPFS P0s unchanged and re-proved, E2E this run **1/4**:

1. **BUG-11 (P0, still open) — roster/mesh corruption.** `p2p.spec` reached `online` this run (better than 6bda8ea's `connecting:0`) but `remote-count=0` stuck full 60 s; prod-kubo WS `remote=0` at 90 s timeout; prod-kubo HTTPS meshed to `remote=1` + player-count≥1 then **failed strict zero-console-error** on bootstrap 404s (2×/peer). Gateway peer logs the uncaught `bagqbe…` base58btc pageerror. Whether peers count 0, 1, or ghosts varies run-to-run — steady exact counts never proven.
2. **BUG-2 (P0, still open) — seeding never completes.** Gateway peer at ~48 s: `online:1:webtransport:…:1:0:1:0:0:17` — trailing `{seeded}:{served}:{fetched}` = `0:0:17` despite 17 fetched. No `@helia/verified-fetch`/service worker; bundle arrives via Kubo HTTP gateway; HUD pill shows none of the IPFS counters.
3. **BUG-12 (P1, still open) — direct WebRTC unproven/ambiguous.** `p2p.spec` never passed `remote-count`, so its 120 s `webrtc`-label poll never ran. Gateway peer shows only `webtransport`, but `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182`) so any relayed conn would mislabel as direct — cannot claim a proven direct DataChannel from the label alone.

**Cross-host note (honest):** `hyrulecastle` powered off/unreachable this run — **no** cross-host evidence (`crossHostVerified=false`). Prior run (6bda8ea) proved castle→skyloft Kubo reachability, but that does not carry to this commit verdict. `p2pVerified=false`, `ipfsVerified=false` (fetch ✅, seeding ❌).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint (`npm ci` ok). Chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 925 kB, `vendor-three` 697 kB). Fresh `dist/index.html` **byte-identical** to pinned CID `bafybeie…d3e` gateway/HTTPS. `base:'./'` ✅. |
| Unit tests (`npm run test`) | ✅ PASS | **73/73** (protocol 8, maze 7, combat 7, constants 40, remoteWorld 4, netClient 7). +3 vs 6bda8ea cover `nameTagOpacity` target semantics both directions + invalid-input policy. |
| Builder E2E (`smoke` + `p2p` + `prod-kubo`, sequential, clean ports) | ❌ **FAIL 1/4** | Smoke ✅ 24.4 s zero page errors (incl. sun-rig-follow). `p2p.spec`: online OK, then `A remote-count=0` @60 s ❌. Prod-kubo WS: both online via Kubo (relay field `:1:` passed), then `A remote-count=0` @90 s ❌. Prod-kubo HTTPS: meshed (`remote=1`, players≥1 both) then **failed zero-console-error** — 2×404/peer ❌. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (spawn framing) | `latest-c5328fa.png` (smoke, QA Tank, post-drive): bright white grid floor (faint light-gray), thick rounded off-white/gray maze walls, soft shadows, elevated-iso, sky-blue rounded tank legible, charcoal treads, pill HUD + circular radar (player dot centred), tread tracks visible behind tank, no FPS overlay. `gw-c5328fa.png` (gateway peer): same arena/tank/radar, label pill “P2P RELAY ONLY · 0 players · 1 relay”. Tank still smaller than reference; 5 wheels not individually countable at 1280×800 SwiftShader. Name-tag fade itself not visually exercised by smoke (unit-covered on exact helper). |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 unit tests + congruent spawn wall geometry across local-smoke and gateway screenshots. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Screenshots: walls fill disc correctly, blue player dot + heading wedge centred (rim-clamp wired since #29953567). |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke: WASD drive, mouse aim/fire, shell observed (MutationObserver), dummy range, sun-rig followed >3u, zero page errors. Remote-shell receipt / cross-fire across peers not confirmed (mesh tests failed before cross-fire assertions; HTTPS test fired nothing assertable). |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive ✅. `:8181` + HTTPS `:8452` 200 from skyloft (identical 741 B `index.html`, Etag=CID); headless Chromium entered arena from `/ipfs/<CID>/` via HTTPS, canvas+radar present, HP 100. `base:'./'` ✅. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Gateway peer: `…:1:0:1:0:0:17` = `seeded=0, served=0, fetched=17` after ~48 s (fetched still climbing 2→6→10→17, seeded never flips). No verified-fetch/SW (grep zero hits in `src/`). Fresh browser with gateway blocked cannot boot (not re-run; unchanged code). No HUD diagnostics (counters on `NetStatus` `netClient.ts:291-295`, rendered only in hidden `p2p-status` span `GameScene.tsx:565`; visible pill shows state/players/relay/transports). |
| Same-host P2P via local relay (`p2p.spec`, relay :14001) | ❌ **FAIL (carried BUG-11/12)** | Both peers reached `online` (progress vs `connecting:0` @6bda8ea), but A `remote-count=0` full 60 s — peers online yet never see each other. Port verified free before run. |
| Same-host P2P via production Kubo (`skyloft`) | ❌ **FAIL (carried BUG-11)** | WS test: both `online` with relayPeers=1, then `A remote-count=0` @90 s → timeout. HTTPS test: meshed to `remote=1` both ways + playerPeers≥1, but failed zero-console assertion (bootstrap 404 ×2/peer); ghost/over-count not observed this run in HTTPS test, but WS+p2p under-count proves mesh/roster still unreliable. Precondition healthy (Kubo pubsub peers=35 both topics). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | `ssh hyrulecastle` timeout/255 (×2 attempts). `crossHostVerified=false`. Re-run when castle is powered + reachable. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p, no `patch-package`/`overrides`/`patches/` (grep `package.json`/`package-lock.json` clean, blob-identical); Helia/Bitswap/Kubo maintained upstream, exact-pinned (`libp2p 3.5.6`, `helia 7.2.1`, `@helia/bitswap 4.0.22`, `gossipsub 17.2.7`). ⚠️ Incomplete multibase guard (BUG-11 root); hand-rolled DAG walk + Proxy served-counter + `as never` casts (`ipfsSeed.ts:41-80,120,124,128,165`); allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `tagMeshPeers:false` workaround (`:427`); `:8453` drift; `bootstrap.json` absent everywhere (see below); `seedCurrentPage` swallows errors silently. New Lane-1 name-tag helper clean/pure/well-tested (one P3 nit: mid-fade reversal restarts from opposite end instead of current opacity — strictly better than old binary pop). |

## Prior-bug status (from `6bda8ea` report)

| Prior bug | Status at `c5328fa` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content) | ✅ Still fixed on skyloft HTTPS (WebTransport bootstrap works; gateway peer online ~24 s). Castle side untestable this run. |
| BUG-2 Helia seeding | ❌ **Still open, unchanged** — `seeded=0 served=0` (fetched=17) on gateway peer; no SW/verified-fetch; no HUD diagnostics. P0. |
| BUG-3 `:8453` WSS bootstrap drift | ❌ **Still open** — addr in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) vs comment “remains DROPPED” (:112) and absence from `docs/deploy/bootstrap.json`; `/wss/p2p/` not filtered on HTTPS (`netClient.test.ts:13` asserts retention). P2. |
| BUG-4 external HDR CDN | ✅ Fixed (kept). |
| BUG-5 FPS `Stats` overlay | ✅ Fixed (kept) — absent in both screenshots. |
| BUG-6 HUD overstates connectivity | ⚠️ Relay/player split landed, but counts unreliable via BUG-11 (WS `remote=0` while online+relay=1; HTTPS meshed this run but gate failed on console). `webrtc` label can mean relayed-circuit (BUG-12). |
| BUG-7 camera/hygiene + BUG-14 sun rig | ✅ Kept — smoke sun-rig assertion passed again (24.4 s). |
| BUG-8 player count | ❌ **Still open** — WS `remote=0`, p2p.spec `remote=0` despite `online`. Same BUG-11 root. |
| BUG-9 forwarder snippet | ✅ Closed (kept) — Kubo `pubsub/peers` 35 on both topics this run. |
| BUG-10 E2E flake (smoke) | ✅ Smoke held (24.4 s). Failures are BUG-11/12/13, not BUG-10. |
| BUG-11 Helia peerstore mesh/roster | ❌ **Still open, unchanged code** — E2E 1/4; `bagqbe…` pageerror every gateway peer; under-count (0) in 2/3 mesh tests. P0. |
| BUG-12 WebRTC upgrade | ❌ **Still open** — `p2p.spec` never passed `remote-count` so upgrade poll never ran; label ambiguity (`netClient.ts:182`). Gateway peer shows `webtransport` only (no other peer to upgrade to — inconclusive, not proof). P1. |
| BUG-13 console noise/drift | ❌ **Still open** — bootstrap.json **absent everywhere** (gateway root, `:8452` root, inside CID all 404 — Kubo audit) yet client probes `./bootstrap.json`+`../bootstrap.json` every start → 404+400 per peer; this run again **failed the HTTPS E2E zero-console-error gate** solely on these. `:8453` drift unchanged. P2 (now gate-blocking). |
| Name-tag fade inversion (#29953572 regression → #29953573) | ✅ **FIXED in-range** (`b2ef0e0`): code audit confirms `visible`=post-flip target, age 0 = pre-flip, age≥0.25 s = target; 40 constants tests pass. Chrome-side live fade still not visually asserted (smoke never flips parked↔driving mid-fade with assertions) — helper is the exact code path `PlayerNameTag.useFrame` calls. |

## Defects (exact repro, prioritized)

### BUG-11 (P0, carried) — Helia IDB peerstore poisons roster: under/over-count, uncaught multibase pageerror
**Repro:**
```bash
nix develop --command bash -c 'npm run test:e2e -- tests/p2p.spec.ts tests/prod-kubo.spec.ts'
# this run (ports 4173/14001/14002 free, sequential): 3 failed
#  p2p.spec: both online-ish, A remote-count=0 @60s (never 1)
#  prod-kubo WS: both online relay=1, A remote-count=0 @90s → timeout
#  prod-kubo HTTPS: meshed remote=1 + players>=1, then failed zero-console (bootstrap 404 x2/peer)
# gateway peer (pinned CID, HTTPS, ~48s):
#   pageerror: Unable to decode multibase string "bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely", base58btc decoder only supports inputs prefixed with z
#   status online:1:webtransport:12D3KooWJfkkaJtBgwapF42bBmbVcx1jZn5Cvn7APqFku3JjtRbS:1:0:1:0:0:17
```
**Root cause (audited, unchanged, blob-identical):** Helia-light persists peerstore to IDB (`ipfsSeed.ts:105-106`); peers reload in CID/base32 form (`bagqbe…`). Guard `peerIdFromString(peerIdStr, base58btc)` (`netClient.ts:361`) throws *while evaluating the argument*, before `.catch/.finally` attach — uncaught, skips constructed-addr dials. `RemoteWorld` keys raw strings (`remoteWorld.ts:20,25,36`); player count unions raw forms (`netClient.ts:238,249,270-275`) → same peer double-counted or stale forms never pruned. `tagMeshPeers:false` (`netClient.ts:421-427`) is an admitted symptom workaround.
**Fix (upstream-shaped, no patching js-libp2p):** canonicalize PeerIDs at every boundary (decode accepting base58btc **and** CID/base32, key `RemoteWorld`/roster/counts by canonical `peerId.toString()`), or stop persisting the gameplay peerstore to IDB (in-memory peerstore; persistence buys nothing session-scoped). Add regression E2E: two simultaneous gateway peers → both `remote=1` steady ≥30 s, zero pageerrors, 3× consecutive; assert no ghost names after reload.
**QA acceptance:** full E2E 4/4 ×3 + QA simultaneous-gateway probe both-ways steady `remote=1`, zero pageerrors, cross-host counts exact and steady.

### BUG-2 (P0, carried) — Browsers fetch blocks but never seed/serve; no Bitswap fetch path; no HUD diagnostics
**Repro:** gateway peer (above): trailing `{seeded}:{served}:{fetched}` = `0:0:17` after ~48 s (fetched climbing 2→17, seeded stuck 0). `seedCurrentPage` (`ipfsSeed.ts:148-190`) fire-and-forget depth≤6 walk, errors swallowed (`:187-189`, call site `netClient.ts:537-540`). No `@helia/verified-fetch`/service worker (zero hits in `src/`). Visible pill (`Hud`) shows state/players/relay/transports only; IPFS counters exist only in hidden `p2p-status` span (`GameScene.tsx:565`). Audit nit: `served` Proxy (`ipfsSeed.ts:66-74`) counts every post-seed local `blockstore.get()` (incl. own re-reads), not Bitswap-outbound — fix semantics when wiring real serving. Also observed: `reqfail …/ipfs/bafkrei…?format=raw net::ERR_ABORTED` during Helia HTTP fetch (investigate whether aborted walks stall seeding).
**Fix:** await/log walk completion, surface CID+seeded+served (real Bitswap-outbound) in visible pill, keep polling while seeding; add maintained `@helia/verified-fetch` (or `@ipfs-shipyard/service-worker-gateway`) path. **Gate:** peer A `seeded=1`; peer B (fresh, gateway blocked) boots via Bitswap; A records `served>0`.

### BUG-12 (P1, carried) — Direct browser↔browser WebRTC upgrade unproven; label ambiguity hides outcome
**Repro:** `p2p.spec.ts:42-49` never passed `remote-count=1` this run (online OK, remote stuck 0), so the 120 s `webrtc` poll at `:72-80` never executed. Gateway single peer naturally shows `webtransport` only. Where a `webrtc` label does appear, `transportLabel` checks `/webrtc` before `/p2p-circuit` (`netClient.ts:182-183`; same pattern `:330`) → relayed `p2p-circuit/webrtc` conns mislabel as direct and clear the upgrade attempt.
**Fix:** label by *connection* remote addr with circuit-relay taking precedence (or report both); surface upgrade attempt/outcome in status span + pill warning; prove direct DataChannel in `p2p.spec` **and** a Kubo-topology run (once BUG-11 mesh lands — upgrade is downstream of discovery).

### BUG-13 (P2, carried — gate-blocking) — bootstrap.json missing everywhere + probe noise fails E2E + `:8453` drift
**Evidence:** Kubo audit: `bootstrap.json` 404 at `:8181/bootstrap.json`, `:8181/ipfs/<CID>/bootstrap.json`, `https://…:8452/bootstrap.json`, and inside CID `ls` (only `assets/`, `index.html`, `vite.svg`). Client `fetchDynamicBootstrap` (`netClient.ts:149-162`, probes `./bootstrap.json` then `../bootstrap.json`) has no negative caching → every gateway peer logs `404 …/ipfs/<CID>/bootstrap.json` + `400 …/ipfs/bootstrap.json`. This run the HTTPS E2E's zero-console-error assertion failed *solely* on these 404s (meshing itself worked) — second consecutive run. `:8453` WSS in `DEFAULT_BOOTSTRAP:118` contradicts comment :112 + `docs/deploy/bootstrap.json` (no `cid`/IPNS; `pin.sh` never writes it). `usableBootstrap` doesn't filter `/wss/p2p/` on HTTPS and its unit test asserts retention (`netClient.test.ts:13`).
**Fix:** publish a real `bootstrap.json` (gateway root + pinned in CID, updated by `pin.sh`, single source of truth with `DEFAULT_BOOTSTRAP`); filter `/wss/` on https (+ fix asserting test); negative-cache probes; add favicon. Until then, either relax the HTTPS E2E filter to allow bootstrap-probe 404s *with a tracking issue*, or (preferred) silence the probes so the strict assertion passes.

### P3 residuals
Allow-all `connectionGater` (`netClient.ts:404-407`, documented deliberate); `as never` casts (`ipfsSeed.ts:120,124,128,165`, `netClient.ts:469`); Vite chunk warnings (rapier 2.1 MB); name-tag mid-fade reversal snaps to opposite end rather than continuing from current opacity (`constants.ts:471` — cosmetic, better than prior binary pop); render-phase ref stamp in `PlayerNameTag.tsx:23-26` (practically safe here); long-drive maze soak + real-GPU FPS still not done; Helia HTTP `ERR_ABORTED` raw-block request on gateway peer (see BUG-2).

## What IS solid (keep)
Build/lint/unit green (73/73) with dist byte-identical to pinned CID; name-tag fade-direction fix `b2ef0e0` correct by audit + tests (post-flip target semantics, unified invalid-input policy, texture dispose); BUG-14 sun-rig fix holds (smoke assertion); kill-feed/notice expiry+fade on single `performance.now()/1000` clock; radar `minimapPoint` wired, player dot centred; camera framing + tread tracks match reference directionally (spawn screenshots clean, no FPS overlay); deterministic maze congruent across local + gateway screenshots; skyloft Kubo healthy (pin recursive, pubsub peers=35 both topics, gateway 200 on `:8181`+`:8452`); HTTPS-origin WebTransport bootstrap works (gateway peer online, HTTPS E2E meshed); Helia/Bitswap/Kubo stack maintained upstream, exact pins, no patches; `base:'./'` loads from `/ipfs/<CID>/`.

## Prioritized Fixes for the Builder
1. **P0 / BUG-11:** Canonicalize PeerIDs everywhere or non-persistent gameplay peerstore; dedupe/prune roster by canonical ID. Gate: E2E 4/4 ×3 + simultaneous-gateway both-ways steady `remote=1` ≥30 s, zero pageerrors, no ghosts on reload, cross-host steady (not one-poll transient).
2. **P0 / BUG-2:** Finish seeding (seeded=true, real Bitswap-outbound served counter, visible HUD diagnostics, loud errors, investigate `ERR_ABORTED` raw fetch) + verified-fetch/SW fetch path. Gate: gateway-blocked fresh peer boots via Bitswap; first peer served>0.
3. **P1 / BUG-12:** Fix `transportLabel` precedence, surface upgrade outcome, prove direct WebRTC in `p2p.spec` + Kubo topology (after BUG-11 mesh works).
4. **P2 / BUG-13:** Publish real `bootstrap.json` (gateway root + in CID + `pin.sh`), bootstrap single-source-of-truth, `/wss/` https filter (+ fix asserting test), probe negative-caching, favicon — this now blocks the HTTPS E2E gate two runs running.
5. **P3:** Narrow gater/casts, chunk splitting, name-tag mid-fade continuity, long-drive soak, real-GPU check. Re-run cross-host when `hyrulecastle` is back online.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # c5328fa
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS (chunk warnings only), unit 73/73; dist/index.html byte-identical to pinned CID bafybeiewj…d3e
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts'      # 1 passed (24.4s, zero page errors, sun-rig followed)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'        # 1 failed: online OK, remote-count=0 @60s
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # 2 failed: WS remote=0 @90s timeout; HTTPS meshed but 404 console errors
# gateway peer (skyloft, pinned CID HTTPS, QaGwC532): online ~24s webtransport,
#   {seeded}:{served}:{fetched}=0:0:17 @48s, bagqbe… pageerror + bootstrap 404/400 + raw ERR_ABORTED; screenshot gw-c5328fa.png
# Kubo: id=12D3KooWE22D… (kubo/0.43.2), pubsub/peers 35 both topics, pin recursive, gateway 200 :8181+:8452, bootstrap.json 404 everywhere
# hyrulecastle: ssh ConnectTimeout=4 -> timeout/255 (x2) — cross-host skipped
```

Screenshots: `docs/screenshots/latest-c5328fa.png` (smoke spawn/drive), `docs/screenshots/gw-c5328fa.png` (gateway peer via pinned CID HTTPS). (`latest.png` also written by smoke spec; gitignored pattern — canonical copies are the `*-c5328fa.png` files.)
