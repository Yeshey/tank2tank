# QA Report — Tank2Tank @ `2d161ee`

- **Tested Commit:** `2d161ee` — merge of `fa2883e fix(net-ipfs): canonical PeerIDs everywhere — QA BUG-11 (#29953626)` (+ `d6456c1` destroyed-tank 0.35s ease, `5d15dbf` prior QA) over `c5328fa`. Range `c5328fa..2d161ee` src diff: `src/lib/peerId.ts` (new), `netClient.ts`, `remoteWorld.ts`, `Tank.tsx`, `RemoteTanks.tsx`, `GameScene.tsx`, `constants.ts` + tests.
- **Branch / worktree:** `t3/2f66326c` at `/home/yeshey/.t3/worktrees/tank2tank/t3-2f66326c-4ae02b4c1563e36a`
- **Date / hosts:** 2026-12-14, all probes on **skyloft** (`aarch64-linux`, Kubo 0.43.2, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout/255 (checked parent twice) — cross-host skipped per directive, `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeife6ilqyshmcvp5qezsopz4hwyye3g52zuxgl5bnm3yksguwba4fe` (recursive pin ✅, gateway `:8181` + HTTPS `:8452` 200). **STALE PIN:** fresh `2d161ee` `dist/index.html` differs from pinned CID at byte 327 (`index-ClTHAyo7.js`/`vendor-libp2p-U5KQ8Qh7.js` vs pinned `index-BlPCa5fF.js`/`vendor-libp2p-W1pqgMkk.js`) — gateway still serves `c5328fa` build; `scripts/pin.sh` re-pin needed. Local E2E (smoke/p2p/prod-kubo) ran the fresh build; gateway-peer probe ran the stale pinned build (both noted per-test below).
- **Hosts ran what:** skyloft only. Parallel: build+unit sub-agent PASS; Kubo sub-agent failed on credentials — parent re-proved Kubo directly; code-audit sub-agent still running at report time (parent audited `peerId.ts`/`transportLabel` directly). Sequential Playwright on ports 4173/14001/14002 (verified free before/after). No app source modified; only this report + `docs/screenshots/*2d161ee.png`.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`. (Close-up reference deleted 2026-12-13 is **not** used/refereced.)

## Verdict: **PARTIAL**

Big progress: **BUG-11 canonical-PeerID fix verified live** — E2E **3/4** this run (was 1/4 at c5328fa): smoke PASS, `p2p.spec` PASS incl. direct-WeRTC upgrade poll, prod-kubo WS PASS; prod-kubo HTTPS **meshed both ways** but failed the strict zero-console gate on bootstrap 404s (2/peer, carried BUG-13 — now the *sole* E2E failure). No `bagqbe…` pageerror, no roster ghosts in any run; unit **88/88** (+15 peerId/remoteWorld/netClient regression tests).

Why PARTIAL, not PASS:
1. **BUG-2 (P0, still open) — seeding never completes.** Gateway peer (pinned CID, HTTPS): `online:1:webtransport:…:1:0:1:0:0:26` — `{seeded}:{served}:{fetched}` = `0:0:26` after ~47s (fetched climbing 2→26, seeded stuck 0). Stale pin confound noted, but `ipfsSeed.ts` unchanged in-range; no `@helia/verified-fetch`/SW. `ipfsVerified=false` (fetch ✅, seeding ❌).
2. **BUG-13 (P2, gate-blocking) — bootstrap.json missing everywhere.** 404 on `:8181` + `:8452`; client probes `./bootstrap.json`+`../bootstrap.json` every start → 404+400 per peer → HTTPS E2E red for the 3rd consecutive run despite meshing.
3. **Stale gateway pin** (above) — players via IPFS get c5328fa, not 2d161ee. Builder ops fix (`pin.sh`), not a code defect, but blocks CID-match QA.
4. **Human-directive gaps:** camera still `(0,10,8)` FOV42 straight-behind (not pulled-back 45° diagonal iso); **no touch/thumbstick controls at all** (`grep touch/thumbstick/coarse` in `src/` = 0 hits) — mobile playability priority unlanded.

`p2pVerified=true` for same-host (local-relay direct WebRTC + Kubo WS mesh both proven); `crossHostVerified=false` (castle off).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint (sub-agent + parent). Chunk warnings only (`vendor-rapier` 2.10MB, `vendor-libp2p` 925kB, `vendor-three` 697kB). `base:'./'` ✅. Fresh dist ≠ pinned CID (stale pin, see above). |
| Unit tests (`npm run test`) | ✅ PASS | **88/88** (constants 43, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5, netClient 10). Run twice (sub-agent + parent), identical. |
| Builder E2E (sequential, clean ports) | ⚠️ **3/4** | Smoke ✅ 17.5s zero pageerrors (incl. sun-rig-follow). `p2p.spec` ✅ 1.1m — both `remote-count=1`, cross-drive held, shell seen, **direct `webrtc` upgrade poll passed**, zero real errors. Prod-kubo WS ✅ 1.3m pair — both online relay=1, `remote=1` both ways. Prod-kubo HTTPS ❌ — meshed (`remote=1`, players≥1 both) then failed zero-console on 2×404/peer (BUG-13). |
| Visuals vs `docs/reference/arena-view.jpg` | ⚠️ PARTIAL | `latest-2d161ee.png` (smoke): white grid floor, thick rounded off-white/gray walls, soft shadows, blue rounded tank, charcoal treads, pill HUD, circular radar domed, tread tracks faint. Matches reference directionally, **but camera still straight-behind close-up** (tank ~15-20% frame, maze cropped on left/right) vs reference wide 45° iso with maze on all 4 sides — human directive explicitly flags this. 5 wheels not countable at 1280×800 SwiftShader. `p2p-a-2d161ee.png`: Alpha blue tank + green Bravo tank both visible same arena ✅. `gw-2d161ee.png`: same arena via pinned CID, “P2P RELAY ONLY · 0 players · 1 relay” pill. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests + congruent walls across local/gateway/p2p screenshots (same spawn geometry). Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | All screenshots: walls fill disc, player dot+heading centred, remote dots in p2p shots. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local+remote-state) | Smoke shell + dummy + sun-rig; p2p cross-drive held `remote=1`, shell on A; remote shell *receipt* on B not directly asserted (spec fires from A, checks A shell-count). |
| IPFS fetch (gateway load) | ✅ PASS (stale build) | CID recursive ✅; `:8181`+`:8452` 200; headless entered arena from `/ipfs/<CID>/` (pinned c5328fa build, see stale-pin note), canvas+radar, HP100. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (carried BUG-2)** | Gateway peer: `{seeded}:{served}:{fetched}` = `0:0:2` at online → `0:0:26` after ~47s. No verified-fetch/SW (grep 0 hits `src/`). Counters only in hidden `p2p-status` span; visible pill shows state/players/relay/transports only. |
| Same-host P2P via local relay (`p2p.spec`, relay :14001) | ✅ **PASS (BUG-11 fixed)** | Was `remote-count=0` @60s at c5328fa → this run passed full spec incl. 120s direct-`webrtc` poll (1.1m total). No pageerrors. |
| Same-host P2P via production Kubo (`skyloft`) | ⚠️ **PASS mesh / FAIL console gate** | WS test ✅ passed outright. HTTPS test meshed both ways (`remote=1`, playerPeers≥1) — BUG-11 roster now correct under Kubo too — sole failure = bootstrap 404 console errors (BUG-13). Kubo healthy: pubsub peers 34→26 both topics during runs. Gateway single peer showed `webtransport` only (expected, no peer to upgrade to). |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout/255 ×2. `crossHostVerified=false`. |
| Mobile / touch (human directive 2026-12-14) | ❌ **FAIL (not implemented)** | `grep -rn touchstart/onTouch/thumbstick/coarse/touch-action src/` = 0 hits. No virtual sticks, no `hasTouch` handling, HomeScreen still “WASD/mouse”. Not E2E-tested (nothing to test). |
| Maintainability / upstream audit | ✅ PASS w/ nits | No js-libp2p patches/forks/`patchOverrides` (package.json clean, exact pins libp2p 3.5.6 / helia 7.2.1). New `peerId.ts` is upstream-shaped (multiformats decode, bytes-canonical, never-throws) — exactly the right layer. Nits carried: hand-rolled DAG walk + Proxy served-counter + `as never` casts in `ipfsSeed.ts`; allow-all `connectionGater` (documented deliberate); `tagMeshPeers:false` workaround. |

## Prior-bug status (from `c5328fa` report)

| Prior bug | Status at `2d161ee` |
|---|---|
| BUG-11 Helia peerstore/roster | ✅ **FIXED** (`fa2883e`): canonical bare-base58-by-multihash-bytes keying (`peerId.ts`), `peerIdFromAny` never-throws for upgrade dials, RemoteWorld+roster+counts canonical. Live: p2p.spec + prod-kubo WS pass, HTTPS meshes, zero `bagqbe…` pageerrors, exact `remote=1` both ways. |
| BUG-12 WebRTC upgrade/label | ✅ **FIXED** (`fa2883e` rider): `transportLabel` checks `/p2p-circuit` before `/webrtc` (`netClient.ts:209-210`); `p2p.spec` direct-webrtc poll now executes and **passes** (local relay). Kubo-topology direct upgrade still unproven (gateway peer alone; WS/HTTPS tests don't assert a direct browser↔browser conn through Kubo). |
| BUG-2 Helia seeding | ❌ **Still open** — `seeded=0 served=0` (fetched=26) on gateway peer; unchanged code in-range. CAVEAT: gateway peer ran *stale pinned c5328fa build*; re-probe after re-pin before final closure judgement. P0. |
| BUG-13 bootstrap.json/`:8453` drift | ❌ **Still open, now sole E2E failure** — `bootstrap.json` 404 on `:8181`+`:8452` (parent curl this run); HTTPS E2E red on probe 404s 3rd run running despite correct mesh. `:8453` in `DEFAULT_BOOTSTRAP` vs “DROPPED” comment drift unchanged. P2→gate-blocking. |
| BUG-1/3/4/5/7/9/14 | ✅ Kept — HTTPS WebTransport bootstrap works; no FPS overlay (`latest`/`p2p-a` clean); sun-rig assertion passed in smoke. |
| BUG-6/8 HUD counts | ✅ Fixed via BUG-11 (pill `1 player` in p2p-a shot agrees with remote-count=1; no ghosts). |
| Destroyed-tank ease (`d6456c1`) | ⚠️ Code present (`Tank.tsx`/`RemoteTanks.tsx` +38 lines, in-range); not visually exercised by E2E this run (nobody died in specs). Unit-covered only. |
| Camera pull-back + mobile (directive) | ❌ **Not landed** — `(0,10,8)` unchanged; zero touch code. P1 per directive (Lane-1 priority #2). |

## Defects (exact repro, prioritized)

### BUG-13 (gate-blocking) — bootstrap.json absent everywhere; probe 404s fail HTTPS E2E despite correct mesh
```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8181/bootstrap.json          # 404
curl -sk -o /dev/null -w '%{http_code}\n' https://skyloft.tailb6874b.ts.net:8452/bootstrap.json  # 404
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'
# HTTPS test: meshed remote=1 both ways, then:
# Error: A console: Failed to load resource: 404 (Not Found)  x2/peer -> expect(real).toEqual([]) FAILS (:132)
```
Client `fetchDynamicBootstrap` (`netClient.ts:150`) probes `./bootstrap.json` then `../bootstrap.json` with no negative caching; `docs/deploy/bootstrap.json` exists in-repo but is never published to gateway root or into the CID. **Fix:** publish real `bootstrap.json` (gateway root + pinned in CID via `pin.sh`, single source of truth with `DEFAULT_BOOTSTRAP`), or silence/negative-cache probes on `/ipfs/<CID>/` pages. Interim: filter bootstrap-probe 404s in the HTTPS spec *with tracking issue* — preferred is silence (strict gate caught real mesh correctness this run; don't weaken it permanently).

### BUG-2 (P0) — seeding counters never flip; no Bitswap fetch path; no HUD diagnostics
Gateway peer (pinned CID HTTPS, stale build — re-probe after re-pin): `online:1:webtransport:12D3KooWPdFd…:1:0:1:0:0:26` = `seeded=0 served=0 fetched=26` after ~47s. Fix as before: await/log DAG walk, real Bitswap-outbound served counter, visible HUD CID/seeded/served, `@helia/verified-fetch` or SW gateway. Gate: gateway-blocked fresh peer boots via Bitswap; first peer `served>0`.

### STALE-PIN (ops, P1) — gateway serves c5328fa, not 2d161ee
```bash
diff <(curl -s http://127.0.0.1:8181/ipfs/bafybeife6ilqyshmcvp5qezsopz4hwyye3g52zuxgl5bnm3yksguwba4fe/) dist/index.html
# line 8 differs: pinned index-BlPCa5fF.js vs local index-ClTHAyo7.js
```
Run `scripts/pin.sh` for 2d161ee, publish new CID (+`bootstrap.json` per BUG-13), update `docs/deploy/bootstrap.json` `cid`/notes. Until then IPFS players miss the BUG-11 fix.

### Directive gaps (P1, Lane-1) — camera + mobile
`constants.ts:357-364` still `CAMERA_Y_OFFSET=10, Z=8, FOV=42` straight-behind; screenshot tank ~15-20% of frame vs reference ~8-10% in wide iso. Zero touch controls in `src/`. Per 2026-12-14 directive these outrank micro-visual tweaks: pull camera to diagonal `(16,22,16)`-equivalent (widen `SUN_SHADOW_HALF_EXTENT`), add dual thumbsticks + `touch-action:none`, verify 390×844 `hasTouch` Playwright.

### P3 residuals
Kubo-topology direct WebRTC (browser↔browser through Kubo relay, not just local test-relay) unproven; remote-shell receipt unasserted; destroyed-tank ease not E2E-exercised; long-drive maze soak + real-GPU FPS still not done; rapier 2.1MB chunk; `ipfsSeed.ts` `as never` casts + Proxy counter semantics.

## What IS solid (keep)
BUG-11 fix is the right upstream-shaped solution (canonicalize by multihash bytes at every boundary, never-throw decode) with regression tests incl. the exact QA `bagqbe…` string; BUG-12 label precedence + live direct-WebRTC pass on local relay; prod-Kubo WS mesh + HTTPS mesh now correct (exact counts, no ghosts/pageerrors); build/lint/unit 88/88; smoke sun-rig + shell + zero errors; maze/radar/combat local paths; Kubo healthy (pubsub 26-34 peers both topics); no dependency patches.

## Prioritized Fixes for the Builder
1. **P0 / BUG-13 (unblocks E2E gate):** publish `bootstrap.json` (gateway root + in CID + `pin.sh`), negative-cache probes. Gate: prod-kubo 2/2 ×3.
2. **P0 / stale pin:** re-pin 2d161ee (and successors) via `pin.sh`; record new CID. Gate: fresh dist byte-identical to gateway CID.
3. **P0 / BUG-2:** finish seeding + verified-fetch/SW + visible HUD diagnostics; re-probe gateway peer on *fresh* pin. Gate: gateway-blocked peer boots via Bitswap, first peer served>0.
4. **P1 / directive:** camera pull-back to 45° iso + shadow extent; dual-thumbstick mobile controls + 390×844 touch E2E.
5. **P1 / BUG-12 remainder:** prove direct browser↔browser WebRTC through Kubo topology in prod-kubo spec.
6. **P3:** remote-shell receipt assertion, destroyed-tank E2E, long-drive soak, chunk diet. Re-run cross-host when hyrulecastle is powered.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 2d161ee
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   build+lint PASS (chunk warnings only), unit 88/88; fresh dist/index.html != pinned CID (stale pin, byte 327)
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts'      # 1 passed (17.5s, zero page errors, sun-rig followed)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'        # 1 passed (1.1m; remote=1 both, cross-drive, shell, direct webrtc poll OK)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'  # WS passed; HTTPS meshed then FAIL zero-console (bootstrap 404 x2/peer)
# gateway peer (pinned CID bafybeife… HTTPS, QaGw2d161ee, STALE c5328fa build): online ~24s webtransport,
#   {seeded}:{served}:{fetched}=0:0:26 @~47s, logs = bootstrap 404+400 only; screenshot gw-2d161ee.png
# Kubo: id=12D3KooWE22D… (kubo/0.43.2), pubsub/peers 26-34 both topics, pin recursive, gateway 200 :8181+:8452, bootstrap.json 404 both
# hyrulecastle: ssh ConnectTimeout=4 -> timeout/255 (x2) — cross-host skipped
```

Screenshots: `docs/screenshots/latest-2d161ee.png` (smoke), `p2p-a-2d161ee.png`/`p2p-b-2d161ee.png` (local-relay mesh), `gw-2d161ee.png` (pinned-CID gateway peer, stale build). (`latest.png`/`p2p-a.png` also written by specs; reverted to committed versions — canonical copies are the `*2d161ee.png` files.)
