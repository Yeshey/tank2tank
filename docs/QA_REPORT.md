# QA Report — Tank2Tank @ `ead27dc`

- **Tested Commit:** `ead27dcb1a283f6ac13a128ec7e1f088c9cff042` — `fix(M1 visuals): de-flake smoke shell observer race (BUG-10)` (on top of `8bcf3ff` Helia/WebRTC salvage + `35e6d89`/`e188206` camera work)
- **Branch / worktree:** `t3/ce511e37` at `/home/yeshey/.t3/worktrees/tank2tank/t3-ce511e37-cf0f1ca10331df41`
- **Date / hosts:** 2026-12-14, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, `tank2tank-pubsub-forward` now **enabled + active**) + `hyrulecastle` (`x86_64-linux`, SSH OK, Nix 2.34.9; QA probe files under `/tmp/qa-hyrule/repo`, cleaned up after)
- **Pinned CID tested:** `bafybeib7ya7z3syzp4ncbjclf6q36rdhrspl4fypfvwq67fq57yr4soiae` — recursive pin present on Kubo; gateway `index.html` **byte-identical** to a fresh `ead27dc` build (same hashed assets `index-DpYx74vU.js`, `vendor-libp2p-W1pqgMkk.js`, …). So gateway runs current code.
- **Method:** mandated `nix develop` build+lint+unit, builder E2E (`npm run test:e2e`, **plus isolated re-runs of failures**), QA-owned Playwright probes (`trap`-free but explicitly cleaned; probe script lived only as an untracked temp file, deleted after): (1) two simultaneous same-host peers from the HTTPS gateway pinned CID (`gw-ead27dc-a/b.png`), (2) single gateway peers on each host (`xcast-single-ead27dc.png`), (3) **simultaneous cross-host staggered start** skyloft↔hyrulecastle from the pinned CID (`xhost-sky-ead27dc.png` / `xhost-castle-ead27dc.png`). Read-only code audit by sub-agent (Helia wiring, `bootstrap.json` drift, Kubo live state). Parallel sub-agents used for the read-only audit and the hyrulecastle reachability probe; this report + commits are QA-owned. No app source modified.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (The close-up reference deleted 2026-12-13 is **not** used.)

## Verdict: **PARTIAL**

Real progress this iteration: the `10/8` camera tightening (BUG-7 follow-up) lands — `latest.png` now shows an elevated-isometric view with a legible sky-blue tank, chunky rounded off-white walls, faint tread marks, pill HUD, circular radar, no FPS overlay. The smoke shell-observer race fix (BUG-10) held: smoke passed. The pubsub-forwarder systemd unit is **now installed** (`enabled`/`active`, both topics in `pubsub/ls`) — the old BUG-9 residual is closed on the host side. **Cross-host P2P works** with a staggered start: skyloft saw the castle peer at ~24 s, castle saw skyloft at ~16 s, mutual `remote=1`, identical spawn maze on both screenshots (deterministic world), zero external requests.

Why PARTIAL, not PASS — three blocking regressions from the `8bcf3ff` Helia salvage, all reproduced by QA:

1. **BUG-11 (new P0 shape-shift) — Helia salvage broke reliable same-host/simultaneous mesh.** Builder E2E: full suite **2/4** (smoke + prod-kubo-WS passed; `p2p.spec` direct-WebRTC timed out at 120 s; HTTPS-origin Kubo test one-way `remote=0` after 90 s). Isolated re-runs: `p2p.spec` then failed earlier (`remote-count=0` after 60 s); `prod-kubo.spec` both specs failed with **`remote-count=2`** (expected exactly 1). QA gateway probe (two simultaneous peers): one-way mesh — A reached `remote=1` at ~81 s, B stayed `remote=0` for the full 100 s. Every gateway peer also logs an **uncaught pageerror**: `Unable to decode multibase string "bagqbeab…" base58btc decoder only supports inputs prefixed with z`. This is the CID-form (`b…`/`bagqbe…`) PeerID from Helia's persistent peerstore hitting gossipsub/`peerIdFromString` paths the salvage tried to guard (`tagMeshPeers:false`, base58btc decoder at `netClient.ts:361`) — the guard is incomplete; upstream throws elsewhere and message handling/mesh tagging suffers. `remote-count=2` suggests duplicate roster entries (same peer under two string forms, since `RemoteWorld` keys by raw `m.peerId` string) or ghost replay from the IDB peerstore.
2. **BUG-2 not actually closed — seeding never completes.** Helia/Bitswap **is** genuinely wired (upstream `helia@7.2.1` + `@helia/bitswap@4.0.22` on the shared libp2p node, IDB stores, same-origin `recursiveGateways`, exact pins — sub-agent verified), but in every QA gateway run the hidden status ends `…:0:0:<fetched>` — `ipfsSeeded=0`, `blocksServed=0`, `blocksFetched≈15`. `seedCurrentPage` fetches some blocks but never finishes the DAG walk/pin/announce within the session (fire-and-forget, depth≤6 walk, errors swallowed silently), so a browser **cannot yet boot with the gateway blocked and cannot serve blocks to a second fresh peer**. There is also **no service-worker/`@helia/verified-fetch` gateway**, so requests still go to Kubo's HTTP gateway — browsers do not fetch the bundle over Bitswap at all. And the human HUD pill shows none of this (CID/seeded/bytes exist only in a hidden test span; `Hud.tsx` renders only state/players/relay/transports). `ipfsVerified=false` (fetch-only PASS).
3. **Direct browser↔browser WebRTC upgrade (directive P0-3) not verified.** `p2p.spec`'s 120 s `webrtc`-transport poll timed out in the full run; QA gateway probe never saw `/webrtc` in either peer's transport set in 100 s (only `webtransport`/`circuit-relay`). One cross-host screenshot pill *does* read `webrtc` for a WebTransport-only connection — `transportLabel` checks `/webrtc` before `/webtransport`, and the webtransport cert-hash addr contains the substring… no wait: `…/quic-v1/webtransport/certhash/…` — the label logic (`netClient.ts:181-190`) matches `/webrtc` first only on `/webrtc` substring; `webtransport` does not contain it. The castle pill reading `webrtc` therefore indicates a real (possibly failed-upgrade) webrtc-labelled connection entry — needs builder instrumentation to distinguish. Either way: **no QA run proved a direct WebRTC DataChannel between browsers.** Console also shows ICE `iceServers` shape errors (`RTCIceServer` passed where a constraints object may be malformed under SwiftShader) — investigate.

Plus carried minors: `:8453` WSS reintroduced in `DEFAULT_BOOTSTRAP` while the comment says DROPPED and `docs/deploy/bootstrap.json` omits it (drift; attempts the known-502 addr on HTTPS origins); gateway peers log console 404 (`/favicon.ico`, `./bootstrap.json` probes) + 400s, so **"zero console errors" is false on gateway origin** (local preview smoke is clean); Vite chunk-size warnings remain.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint (no output = clean). Chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 925 kB, `vendor-three` 697 kB). Fresh `dist/` hashes **exactly match** pinned CID `bafybeib7y…soiae` assets. |
| Unit tests (`npm run test`) | ✅ PASS | 33/33 (maze 7, combat 7, protocol 8, remoteWorld 4, netClient 7). |
| Builder E2E (`npm run test:e2e`) | ❌ **FAIL (regression)** | Full run: **2/4 passed** (smoke, prod-kubo WS) in 5.3 m; failures: `p2p.spec` webrtc-upgrade poll 120 s timeout, HTTPS-origin `remote-count=0` (B never saw A, 90 s). Isolated re-runs: `p2p.spec` `remote=0` @60 s; `prod-kubo.spec` **both** specs `remote-count=2` ≠ 1. At `d2bc14c` this suite was 4/4 on re-run — this is a `8bcf3ff` regression, not flake (BUG-11). |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS (much improved) | `latest.png`: bright white grid floor (now faint light-gray), thick rounded off-white maze walls, soft shadows, elevated-iso (~51°) framing, sky-blue rounded tank with charcoal treads large enough to read, faint tread marks trailing, pill HUD + circular radar, no FPS overlay. Tank still smaller than reference close-up framing and wheels not individually countable at 1280×800 SwiftShader, but directionally correct now — BUG-7 camera work accepted. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 unit tests. `xhost-sky` vs `xhost-castle` screenshots: **identical spawn wall geometry** on two machines — strongest determinism evidence. Drive/wall collision exercised in probes (no tunnelling errors). Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Circular radar bottom-right, north-up walls + heading wedge; remote blip visible cross-host. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | All QA probes: WASD drive, mouse aim, `shellSeen=true`, HP 100. Local preview smoke clean (zero page errors). Remote-shell visibility across peers not visually confirmed (mesh unreliable, BUG-11). |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive ✅. HTTPS `:8452` 200 from skyloft **and** hyrulecastle; headless Chromium entered arena from `/ipfs/<CID>/`, fired, zero external requests. `base:'./'` ✅. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL / incomplete** | Wiring is real upstream code (see audit above) but **never completes**: every gateway run ends `seeded=0, served=0, fetched≈15`. No verified-fetch/service worker — bundle still fetched over Kubo HTTP gateway, not Bitswap. Fresh browser with gateway blocked cannot boot. HUD shows no IPFS diagnostics (hidden test span only; refresh polling stops once `playerPeers>0`, so counters go stale). BUG-2. |
| Same-host P2P via production Kubo (`skyloft`) | ❌ **FAIL (regression)** | Builder prod-kubo WS spec passed once in full run but both specs failed on isolated re-run (`remote-count=2`); QA simultaneous gateway pair: one-way mesh (A `remote=1` @81 s, B `remote=0` @100 s), both peers `bagqbe…` pageerror. At `d2bc14c` same-host HTTPS mesh was both-ways PASS. Precondition now healthy (forwarder unit active) — failure is in the new Helia node path. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ✅ PASS (staggered start) | Simultaneous staggered probe from pinned CID over HTTPS: sky `QaSkyX` → `online:1:webtransport:…:1:0:1:0:0:3, remote=1` @~24 s; castle `QaCastleX` → `…:1:1:1:0:0:3, remote=1` @~16 s. Mutual scoreboard names, `P2P ONLINE · 1 player`, identical maze, `shellSeen=true` both. **Caveat:** simultaneous *same-host* starts remain broken (BUG-11) — staggered cross-host mesh works, suggesting a start-up race in peerstore/gossip handling rather than transport failure. `crossHostVerified=true` for this staggered evidence; builder must still fix the simultaneous-start case. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p, no `patch-package`/`overrides`; Helia/Bitswap/unixfs are maintained upstream, exact-pinned; Kubo WebTransport path clean. ⚠️ Incomplete multibase guard around Helia peerstore IDs (upstream throws uncaught — the `tagMeshPeers:false` workaround comment admits the class but doesn't fix the root); `as never` casts in `ipfsSeed.ts` bridge Helia-light/libp2p type mismatches; allow-all `connectionGater` retained (documented deliberate); `:8453` drift between code/comment/`bootstrap.json`; `seedCurrentPage` swallows all errors silently (undebuggable in production). Root-cause fix should be upstream-shaped: normalize every PeerID through one decoder that accepts base58btc **and** CID/base32 forms at the gossipsub/peerstore boundary, or stop persisting peerstore to IDB for gameplay nodes. |

## Prior-bug status (from `d2bc14c` report)

| Prior bug | Status at `ead27dc` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content) | ✅ Still fixed — cross-host staggered mesh re-verified both ways this run. |
| BUG-2 no Helia/bitswap seeding | ⚠️ **Wired but non-functional** — code exists, `seeded` never becomes true, `served` stays 0, no SW/verified-fetch fetch path, no HUD diagnostics. Downgraded from "absent" to "present but broken" — still P0. |
| BUG-3 `:8453` WSS 502 bootstrap | ⚠️ **Regressed (drift):** addr back in `DEFAULT_BOOTSTRAP` (`netClient.ts:118`) despite comment "remains DROPPED" and absence from `bootstrap.json`. Remove or document. |
| BUG-4 external HDR CDN | ✅ Fixed (kept). Zero external requests in all QA probes. |
| BUG-5 FPS `Stats` overlay | ✅ Fixed (kept). |
| BUG-6 HUD overstates connectivity | ✅ Fixed (kept) — except one pill read `webrtc` on a webtransport conn (investigate transportLabel/conn entries). |
| BUG-7 camera/hygiene | ✅ Camera fixed & accepted (`latest.png`). ⚠️ Gater/casts/chunk warnings remain P3. |
| BUG-8 player count | ⚠️ Mostly fixed cross-host (`1 player` correct), but same-host `remote-count=2` ghost/duplication (BUG-11) corrupts the count in the other direction. |
| BUG-9 forwarder snippet | ✅ **Closed:** snippet fixed in-tree **and unit now installed on skyloft** (`enabled`/`active`, `pubsub/ls` shows both topics). No human action left. |
| BUG-10 E2E flake (smoke radar/shell) | ✅ Smoke observer fix held (smoke passed full + isolated runs). ⚠️ New flakes are BUG-11 regressions, not BUG-10 — do not conflate. |

## Defects (exact repro, prioritized)

### BUG-11 (P0, new regression from `8bcf3ff`) — Helia peerstore breaks simultaneous mesh: one-way/no mesh, `remote-count=2`, uncaught multibase pageerror
**Repro:**
```bash
nix develop --command bash -c 'npm run test:e2e'
# 2/4: p2p.spec webrtc poll timeout 120s; HTTPS-origin remote B=0 @90s
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'        # remote=0 @60s
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # BOTH: remote-count=2 != 1
# QA gateway probe (2 simultaneous peers, https://skyloft…:8452/ipfs/bafybeib7y…/):
#   A: remote=1 @~81s, status online:2:webtransport,circuit-relay:…:1:1:1:0:0:15
#   B: remote=0 @100s, status online:1:webtransport:…:1:0:0:0:0:16
#   BOTH pageerror: Unable to decode multibase string "bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely", base58btc decoder only supports inputs prefixed with z
# Cross-host staggered start WORKS (sky remote=1 @24s, castle remote=1 @16s) -> start-up race, not transport.
```
**Likely root cause:** Helia-light persists peerstore to IDB; on reload peers reappear in CID multibase form (`bagqbe…` = base32 CID encoding of the same PeerID). Gossipsub v17 / identify call `peerIdFromString` without a multi-decoder and throw uncaught; mesh formation and roster keying (`RemoteWorld` keyed by raw string) then diverge (one-way mesh, duplicate `remote-count=2`). The `tagMeshPeers:false` + base58btc-get workarounds in `netClient.ts` treat symptoms in two call sites only.
**Fix (upstream-shaped, no patching js-libp2p):** normalize PeerIDs at every boundary — decode with a decoder accepting base58btc + base32/CID forms, or (cleaner) don't persist the gameplay peerstore to IDB (Helia light with in-memory peerstore; persistence buys nothing for a session-scoped game node), and key `RemoteWorld`/roster by canonical `peerId.toString()` base58 form. Add a regression E2E: two simultaneous gateway peers → both `remote=1`, zero pageerrors, run 3×. QA acceptance: full E2E 4/4 three consecutive runs **and** QA simultaneous-gateway probe both-ways `remote=1` with zero pageerrors.

### BUG-2 (P0, carried — now "wired but never completes") — Browsers fetch some blocks but never seed/serve; no Bitswap fetch path; no HUD diagnostics
**Repro:** load `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeib7ya7z3syzp4ncbjclf6q36rdhrspl4fypfvwq67fq57yr4soiae/` in a fresh context, join arena, wait ≥60 s, read hidden `p2p-status`: trailing fields `{seeded}:{served}:{fetched}` = `0:0:15` (skyloft A/B, castle single, cross-host both — every run). `seedCurrentPage` (`ipfsSeed.ts:148`) fire-and-forget walk never sets `stats.seeded`; all errors swallowed. No `@helia/verified-fetch`/service worker exists (`grep serviceWorker src/` = no hits), so the bundle still arrives via Kubo's HTTP gateway — blocking the gateway origin leaves a fresh browser unable to boot (verify after fix). `Hud.tsx` pill shows no CID/seeded/bytes.
**Fix:** make seeding finish and fail loudly in diagnostics: await/log walk completion, surface CID + seeded + blocks/bytes served in the visible pill (not just hidden span), keep status polling alive while seeding. Then add the maintained `@helia/verified-fetch` (or `@ipfs-shipyard/service-worker-gateway`) path so a second fresh peer can fetch blocks from the first over Bitswap with the gateway blocked. QA acceptance: peer A `seeded=1`; peer B (fresh context, gateway origin blocked) boots from A/Kubo Bitswap and A records `blocksServed>0` (real Bitswap-outbound count, not any blockstore `get`).

### BUG-12 (P1, new) — Direct browser↔browser WebRTC upgrade unproven; ICE console errors
**Repro:** `p2p.spec.ts:88-90` poll for `webrtc` in either peer's transports timed out (120 s, full-suite run). QA gateway 100 s probe: transports stayed `webtransport` (+`circuit-relay` on A), never `webrtc`. Castle cross-host pill showed `webrtc` once on a webtransport connection — contradictory; `transportLabel` (`netClient.ts:181`) and/or stale connection entries need instrumentation. Gateway probes also log ICE errors mentioning `iceServers` (check the `{urls}` shape passed to `webRTC({rtcConfiguration})` at `netClient.ts:394` vs what `@libp2p/webrtc@8` expects in headless Chromium).
**Fix:** fix ICE config if malformed; emit upgrade attempt/outcome into `status.error` (already partially done — surface it in test output); prove with `p2p.spec` (local relay) **and** a two-peer gateway/Kubo run where at least the dialer shows a live `/webrtc` connection while gossip still flows. Directive P0-3 stays open until then.

### BUG-13 (P2, new minors) — Gateway-origin console noise + bootstrap drift
- Every gateway peer: console 404 (`/favicon.ico` — confirm `public/` has none; `dist` has no favicon link target) and 400s, plus `./bootstrap.json`/`../bootstrap.json` 404 probes (`fetchDynamicBootstrap` — expected fallbacks, but they pollute console on gateway origins; suppress via `console` filtering is not available — consider caching negative result or only probing when served from root). Local-preview smoke is clean, so "zero console errors" claims must be scoped per-origin.
- `:8453` WSS addr in `DEFAULT_BOOTSTRAP` contradicts its own comment and `docs/deploy/bootstrap.json` (sub-agent audit). Pick one source of truth.
- `bootstrap.json` has no `cid` field (its notes say to update it) and no IPNS name; pin.sh doesn't update it. Minor release hygiene.

### BUG-7 residual (P3) — Hygiene
Allow-all `connectionGater` + `as never` casts (documented deliberate); Vite chunk warnings (consider splitting rapier/three further or `chunkSizeWarningLimit`); 26 `npm audit` vulns (informational, unchanged); long-drive maze soak + real-GPU FPS still not done.

## What IS solid (keep)
Camera/visual fidelity (BUG-7) now matches the reference directionally; deterministic maze identical across hosts in screenshots; cross-host staggered WebTransport mesh through real Kubo still works both ways; forwarder unit installed and healthy; Helia/Bitswap uses maintained upstream libs with exact pins and a shared node (architecture right, completion/polish missing); honest relay/player status in the common case; bundled-environment zero-external-fetch builds; IPFS pin current and hash-identical to fresh `ead27dc` build.

## Prioritized Fixes for the Builder
1. **P0 / BUG-11:** Fix Helia-peerstore multibase poisoning (canonicalize PeerIDs everywhere or non-persistent peerstore; dedupe roster by canonical ID). Gate: full E2E 4/4 ×3 consecutive + QA simultaneous-gateway both-ways probe, zero pageerrors.
2. **P0 / BUG-2:** Finish seeding (seeded=true, real served counter, visible HUD diagnostics) + verified-fetch/SW fetch path. Gate: gateway-blocked fresh peer boots via Bitswap; first peer records served>0.
3. **P1 / BUG-12:** Prove direct WebRTC upgrade (fix ICE errors, instrument `transportLabel`); gate: `p2p.spec` webrtc poll + a Kubo-topology run showing live `/webrtc`.
4. **P2 / BUG-13:** Favicon/bootstrap-probe console noise; `:8453` single source of truth; `bootstrap.json` cid field.
5. **P3 / residual:** Narrow gater/casts, chunk splitting, long-drive soak, real-GPU check.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # ead27dcb1a283f6ac13a128ec7e1f088c9cff042
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS, unit 33/33; dist hashes == pinned CID bafybeib7ya7z3syzp4ncbjclf6q36rdhrspl4fypfvwq67fq57yr4soiae
nix develop --command bash -c 'npm run test:e2e'   # 2/4 (smoke+prod-WS PASS; p2p webrtc timeout, HTTPS remote=0) — BUG-11/12
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'        # FAIL remote=0 @60s
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # FAIL BOTH remote-count=2
# QA gateway simultaneous 2-peer probe (pinned CID, HTTPS :8452):
#   A remote=1 @81s / B remote=0 @100s; both bagqbe… pageerror; seeded=0 served=0 fetched=15/16 → gw-ead27dc-a/b.png
# QA castle single (gateway): online webtransport, shellSeen, same pageerror, seeded=0 → xcast-single-ead27dc.png
# QA cross-host staggered simultaneous (pinned CID, HTTPS both):
#   sky QaSkyX remote=1 @24s …:1:0:1:0:0:3 → xhost-sky-ead27dc.png
#   castle QaCastleX remote=1 @16s …:1:1:1:0:0:3 → xhost-castle-ead27dc.png (copied off castle; castle probes/files cleaned)
#   both: mutual scoreboard names, P2P ONLINE · 1 player, identical maze, shellSeen, zero external reqs
#   both still: bagqbe… pageerror, seeded=0 served=0, console 404/400
curl -X POST http://127.0.0.1:5001/api/v0/id          # Kubo 0.43.2, certhashes match DEFAULT_BOOTSTRAP
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # tank2tank/v1 + discovery ✅
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?arg=bafybeib7ya7z3syzp4ncbjclf6q36rdhrspl4fypfvwq67fq57yr4soiae&type=recursive"  # ✅
systemctl is-enabled tank2tank-pubsub-forward  # enabled ✅ (BUG-9 host residual closed)
systemctl is-active  tank2tank-pubsub-forward  # active ✅
grep -rni "serviceWorker|verified-fetch" src/    # (no hits → no SW fetch path, BUG-2)
ssh yeshey@hyrulecastle  # x86_64, nix 2.34.9; gw :8452 200 (0.06s); probes cleaned from /tmp/qa-hyrule/repo
```

## Screenshots
- `docs/screenshots/latest.png` — local preview smoke at `ead27dc` (camera/BUG-7 evidence).
- `docs/screenshots/gw-ead27dc-a.png` / `gw-ead27dc-b.png` — simultaneous gateway pair: one-way mesh (BUG-11).
- `docs/screenshots/xhost-sky-ead27dc.png` / `xhost-castle-ead27dc.png` — cross-host staggered mesh, identical maze.
- `docs/screenshots/xcast-single-ead27dc.png` — castle single gateway peer.

## Human requests
- None for host/NixOS changes: the pubsub-forwarder unit is installed and healthy; WebTransport bootstrap needs no new ports. (No secrets requested.)
- Optional operational note (no action needed now): Kubo WebTransport certhashes rotate ~14-day; `fetchDynamicBootstrap` exists but `docs/deploy/bootstrap.json` (live `:8451` copy) must be regenerated on rotation — builder owns this in BUG-13.
