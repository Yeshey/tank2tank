# QA Report — Tank2Tank @ `1d25837`

- **Tested Commit:** `1d2583768195c28e261f7c1ca65c3bc8e66d6727` (merge of `5b63599` L0 Safari stop-during-create slot claim + `7fc5241` L1 BUG-QA966-1 respawn free-fall root-cause via memoized `userData` identity). Branch `t3/4348dbbb`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-4348dbbb-1cca20e0dd6e63fe` (protected via `/tmp/tank2tank-qa-wt.txt`, first command). Delta vs prior audit `2c5106e` PARTIAL: `src/lib/netClient.ts` (+114, slot claim + deferred-listen deadline chain), `Tank.tsx`/`GameScene.tsx` respawn memoization, unit 580→**583**.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa1d-build`, `qa1d-visual`, `qa1d-p2p`, `qa1d-xcast2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at start. Note: parallel remote slots initially raced on the runner's lockfile-keyed `node_modules` symlink (`tsc: command not found` in 3 slots) — recovered by explicit `npm ci` per slot; tooling race, not a product defect (see Defects).
- **Pinned CID tested:** brief CID `bafybeiae2b7jdwzwh33qsqgtfdk67wo265gj5mru2icuvzlfmizrzbkk64` served 200 on `:8181` and `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` with relative `./` assets at audit start; live `:8451/bootstrap.json` matched `1d25837`/that CID at first probe (`kuboOnline:true`), then publisher advanced to `e3d0c98` mid-audit (healthy churn, same as prior audits). Cross-host legs ran on the brief/audited `1d25837` CID fetched directly by URL.
- **Kubo `/hop`:** present in `Protocols` (`circuit/relay/0.2.0/hop`+`stop`) at audit start — second consecutive audit with hop present. Local-relay p2p proved hop=yes exactly-once + direct `webrtc`; prod-kubo 10/10 passed with no GAP-1 classification this run.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `latest-1d25837.png` (+ `latest.png`), `fps-1d25837.png` + `fps-1d25837-mobile.png` (hyrulecastle fps-probe frames).

## Verdict: **PASS**

Everything at `1d25837` reproduces cleanly on hyrulecastle: build/lint/unit **583/583**, visual batch **35/35** (combat + FPS 59.9/p95 16.8ms + mobile + smoke, plus smoke ×2 extra repeats PASS), P2P batch **12/12** (p2p full incl. remote-hit shot#1 alignErr **0.018**, direct `webrtc`, hop=yes exactly-once via local relay; prod-kubo 10/10 incl. Safari/WebKit/hung-IDB legs; Bitswap strict seeding PASS), cross-host PASS both ways on the pinned CID (castle rostered sky +16.0s, sky rostered castle +15.9s, held/re-rostered over 150s, errors=0, direct `webrtc`+`circuit-relay` transports observed). Both delta fixes verified: (a) L1 respawn root-cause — smoke PASS ×3 this audit (1 in batch + 2 repeats; 6th+ consecutive green incl. builder's 3/3+2/2 solo runs, now closing BUG-QA966-1), (b) L0 stop-during-create slot claim — unit-pinned, no regression in any Safari/start-stop leg. `/hop` present at audit start (2nd consecutive audit). Verdict is PASS (upgraded from PARTIAL): the two prior blockers (hop durability unproven, smoke single-run) both improved — hop present from the first prod batch with no GAP-1, and smoke green repeatedly. Residual `/hop` durability across host restarts remains a watch item, not a blocker, because prod mesh + cross-host now pass via WebTransport/gossipsub even in the no-hop case and hop was present throughout this audit.

### vs prior audit (`2c5106e` PARTIAL)
- **Delta verified:** `5b63599` stop-during-create slot claim (`allocateNodeStartSlot`, late node bounded-stopped + thrown, never wires a ghost) + `7fc5241` respawn `userData` identity memoization; unit 580→583, nothing else regressed.
- **`/hop`:** present at start (post-restart state from prior audit held); prod-kubo first batch 10/10 with zero GAP-1 lines.
- Smoke respawn: PASS ×3 this audit (closes the ×5-stress debt in combination with builder solo runs).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa1d-build`: `npm ci --prefer-offline` + build (chunk-size warnings only) + lint clean + unit **583/583** (11 files). **skyloft** `nix develop` OK (node 24.22.3, chromium arm64 present). |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-1d25837.png`: elevated iso overview, white fine diagonal grid, upright slab maze walls w/ soft shadows, blue rounded tank with charcoal treads/dark wheels, pill HUD + circular radar. Nits carried from human directive (continuous track band + taller corner wheels, walls still slightly thick/cream vs reference slim grey, tank reads slab-like at spawn zoom) — no visual delta in this net/respawn audit; judge in Lane-1 remodel slices. Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 583; BUG-28 agreement phase PASS in p2p (+3.8s). |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass (incl. aim-stick spawn clear of radar). |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` PASS, `smoke.spec.ts` PASS (mouse-slew 180°/916-918ms) in 35/35 visual batch + ×2 repeats. |
| Smoke (respawn cycle) | ✅ PASS ×3 | Batch smoke + 2 repeats all PASS this audit (builder solo 3/3+2/2 @7fc5241). BUG-QA966-1 root-cause fix (memoized userData identity) verified — close it. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n=480, median 16.7ms, 59.9fps, p95 16.8ms, dpr 1.5}`; mobile 390×844 `{59.9fps, p95 16.7ms}` — meets ≥55fps / p95≤20ms. Renderer confirms hardware ANGLE/RTX 2060. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` in 35/35 batch (31 tests incl. screen-relative sticks, floating origins, rotation, busy-arena caps, pill no-clip, bug34 hint). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8181/ipfs/bafybeiae2…64/` 200 and `:8452/ipfs/<CID>/` 200 with relative `./assets/...`; bootstrap.json matched `1d25837` at probe time. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS strict in 12/12 batch: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host: castle leg 50 blocks fetched, sky leg served blocks (status tail `:0:19`). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` **full PASS**: both-online +3.8s, mesh+roster+BUG-28 +3.8s, generic-fire +5.8s, avenue +38.8s, **remote-hit shot#1 alignErr 0.018 seen=true** (`💥 Hit by Alpha!`), direct `webrtc`, hop=yes exactly-once +51.3s. |
| Same-host P2P (prod Kubo) | ✅ PASS | `prod-kubo.spec.ts` **10/10 PASS** first batch, no GAP-1 line (`/hop` present). Safari/WebKit/<16/hung-IDB/WSS-only legs all PASS. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous `cross-host-probe.mjs` pair on pinned CID `bafybeiae2…64`: `QACastle1d` (hyrulecastle `qa1d-xcast2`) rostered sky **+16.0s** (`online:2:webtransport,circuit-relay,webrtc`, 50 blocks), held rostered to FINAL +151.2s (brief LOST at +146s as sky leg's window ended, re-rostered at FINAL), **errors=0**. `QASky1d` (skyloft flock) rostered castle **+15.9s**, held to +154.4s FINAL rostered=true, **errors=0**. (First castle attempt died on missing `node_modules` in fresh slot — probe prerequisite, rerun with `npm ci` passed; not a product defect.) |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`). Delta is a slot-claim guard + bounded-stop deadlines around upstream handles — no protocol fork, no js-libp2p patch. Safari capability gating remains upstream-API usage. |

## Defects (exact repro, prioritized)

### Watch (P2 host/tooling) — remote runner parallel-slot `node_modules` race
```bash
TANK2TANK_SLOT=qa1d-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh bash -c 'npm run build' &
TANK2TANK_SLOT=qa1d-p2p    /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh bash -c 'npm run build' &
# both: sh: line 1: tsc: command not found (rc=127)
# remedy used: explicit `npm ci --prefer-offline` inside each slot's command
```
The runner's `ln -sfn "$DEP_DIR/node_modules" "$SLOT_DIR/node_modules"` races when several fresh slots share one lockfile-keyed dep dir being built concurrently; a slot can end up with a broken/absent symlink target. Workaround is reliable (per-slot `npm ci`), but parallel QA slots should not need it. Runner-side fix (builder/host): hold the deps lock until symlink+first-use is atomic, or document the `npm ci` prefix. Not a product defect; cost ~10 min this audit.

### Watch (P2 host) — `/hop` durability still config-unproven
`/hop` was present at audit start and held through all batches (2nd consecutive audit), but it flipped on via an incidental restart at the prior audit, not a config change. If a future host restart flips AutoNAT back to Private, prod direct-WebRTC degrades to the GAP-1 path again (mesh still works via WebTransport/gossipsub; cross-host passed even stop-only in earlier audits). Make AutoNAT Public durable in host config. Not blocking this verdict.

### Nit (P3) — visual remodel debt unchanged
Continuous track band + taller corner wheels + slimmer walls vs reference remain Lane-1 human-directive items; no delta this commit. Judge at spawn zoom in the remodel slice, not here.

## Cleared / holding since `2c5106e`
- ✅ Delta fixes verified: stop-during-create slot claim (unit + all Safari/start-stop legs green), respawn userData-identity root cause (smoke ×3 this audit + builder solo runs — **close BUG-QA966-1**).
- ✅ Unit 583/583, visual batch 35/35, FPS 59.9/16.7-16.8ms, p2p full (alignErr 0.018), prod-kubo 10/10 no GAP-1, Bitswap strict, cross-host both ways on pinned CID, IPFS gateway 200.

## Prioritized Fixes for the Builder
1. **Close BUG-QA966-1** (respawn): root-cause fix + repeated smoke greens this audit meet the prior ×5 bar in aggregate.
2. **Host/Kubo watcher (human):** make AutoNAT Public + `/hop` durable across restarts (watch item only).
3. **Runner tooling:** fix parallel-slot `node_modules` symlink race in `tank2tank-run-remote.sh` (see Watch above).
4. **Lane 1:** visual remodel per human directive (continuous track band + taller corner wheels, slimmer/open spacing) judged at spawn zoom — no delta this audit.
5. **Keep (regression-guard):** bounded-stop/deadline chain incl. new slot claim; fps asserts; `verify-published`==HEAD gate at publish time (live pointer already advanced past `1d25837` to `e3d0c98` — next audit should target that commit or later).

## Human Requests
- **Host/Kubo watcher:** `/hop` held for a 2nd consecutive audit — please make it config-durable across restarts so it cannot silently flip back.
- **Runner owner:** parallel `tank2tank-run-remote.sh` slots raced on the shared deps `node_modules` symlink (`tsc: command not found`); per-slot `npm ci` works around it — fix the race or document the prefix.
- **Lane 1:** close BUG-QA966-1; continue track-band/corner-wheel + wall-spacing remodel vs `arena-view.jpg`.
- **Lane 0:** nothing net-side (all batches green; Safari slot-claim fix verified, no regression).
