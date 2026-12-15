# QA Report — Tank2Tank @ `65d5041`

- **Tested Commit:** `65d5041eace6f04252c4de21a5010f650f5dcc75` (`65d5041` fix QA BUG-QA70-1 — p2p test aimed at wrong plane). Branch `t3/1b8d9cfb`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-1b8d9cfb-b49e125c2201934b` (protected via `/tmp/tank2tank-qa-wt.txt`, first command). Delta vs prior audit `70ff76c`: test-only fix (`src/lib/testAim.ts` + `tests/p2p.spec.ts`) admitting the game was correct and the test projected the victim at hull-centre `y=0.5` while the game raycasts mouse onto ground plane `y=-0.05`.
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa65-build`, `qa65-visual`, `qa65-p2p`, `qa65-xhost`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** at audit start live `:8451/bootstrap.json` = **`65d5041`**, CID `bafybeic2scbyuzs7oz6mo7kiivardihfrwhmlzh7lixdaoqscy5rmmgu6q` (matches brief); gateway `verify-pin --gateway` OK on that CID. **Mid-audit the publisher advanced live to `816722a` / `bafybeibjpsquxrwapvagxzcdokngskga6tzc6bfaez6aiaszrcif3x7jie`** (`updatedAt 2026-12-15T12:51:20Z`) — cross-host legs ran on the `65d5041` CID fetched directly by URL (still pinned/servable); `verify-published --commit 65d5041` then correctly refuses (published != 65d5041). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, **`/hop` still absent** (only `/stop`) — 6th consecutive audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `latest-65d5041.png` (smoke final frame), `fps-65d5041.png` + `fps-65d5041-mobile.png` (hyrulecastle fps-probe frames).

## Verdict: **PARTIAL**

Everything the builder claimed for `65d5041` reproduced cleanly on hyrulecastle: build/lint/unit **579/579**, smoke PASS, mobile 31/31, combat PASS, FPS 59.9 p95 16.7ms, **p2p full PASS incl. the previously-red remote-hit leg (shot#1 alignErr 0.020, direct `webrtc`, hop=yes exactly-once via local relay)**, prod-kubo 10/10, Bitswap strict seeding PASS, cross-host PASS both ways on the pinned CID. The sole blocker to PASS is the long-standing host defect: **Kubo still advertises no `/hop` (6th audit)**, so the strict prod-Kubo direct-WebRTC leg is classified unprovable (`[GAP-1] host-no-hop`) — mesh/state sync carry over WebTransport/gossipsub instead. No product-code defect found this audit; BUG-QA70-1 is **closed** (game was innocent, test fixed, stall detector added).

### vs prior audit (`70ff76c` PARTIAL)
- **BUG-QA70-1 CLOSED:** p2p remote-hit 0/2 → 1/1 PASS (+26.8s, `alignErr=0.020`, `aimedShellOnA.seen=true`, kill notice received). Diagnosis (test projected at `y=0.5`, game aims at `y=-0.05` ground plane) confirmed by the pass; `TurretStallDetector` ships for fast future classification.
- Unit 570→**579** (+4 testAim/stall). Smoke respawn PASS again (2 consecutive audits 1/1; still single-run per audit — ×5 stress still owed).
- `/hop`: still absent (5th→6th audit). Everything else holding.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa65-build`: `npm ci` + build (1760 modules, chunk-size warnings only) + lint clean + unit **579/579** (11 files). **skyloft** `nix develop` OK (node 24.22.3). |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-65d5041.png`: elevated iso overview, white fine diagonal grid, upright slab maze walls w/ soft shadows, blue rounded tank with charcoal treads/dark wheels, pill HUD + circular radar. Nits carried: walls slightly cream/warm & thick vs reference slim grey slabs; tank slightly pale vs reference saturated blue. Zero console/page errors in passing legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 579; BUG-28 agreement phase PASS in p2p (+4.8s). |
| Minimap / radar | ✅ PASS | Circular radar in desktop+mobile screenshots; mobile-touch radar asserts pass (incl. aim-stick spawn clear of radar). |
| Combat (local) | ✅ PASS | `combat-loop.spec.ts` PASS 43.1s, `smoke.spec.ts` PASS 44.4s (mouse-slew 180°/921ms). |
| Smoke (respawn cycle) | ✅ PASS 1/1 (low confidence) | PASS this run + prior audit (2/2 consecutive single runs). ×5 stress still required to close BUG-QA966-1. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n=480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`; mobile 390×844 `{n=480, median 16.7ms, 59.9fps, p95 16.8ms}` — meets ≥55fps / p95≤20ms acceptance. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **31/31** incl. screen-relative sticks, floating origins, rotation, busy-arena caps, pill no-clip, bug34 hint. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeic2scb…mmgu6q/` 200 (relative `./` assets); `verify-pin --gateway` OK on pinned CID. Live pointer advanced to `816722a` mid-audit (publisher healthy). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS 21.9s strict: B seeded from A alone (gateway cut), A `blocksServed>0`, zero errors. Cross-host sky leg: 23 blocks fetched live. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` **full PASS 37.3s**: both-online +4.8s, mesh+roster+BUG-28 +4.8s, generic-fire +6.8s, avenue +24.3s, **remote-hit shot#1 alignErr 0.020 seen=true**, direct `webrtc`, hop=yes exactly-once. BUG-QA70-1 closed. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL | `prod-kubo.spec.ts` **10/10 PASS** (mesh, HTTPS mesh, bootstrap.json zero errors, `:8453` WSS-only, WT-less x2, RTC-less+WT-less, real WebKit WT-undefined, Safari<16, hung-IDB). `[GAP-1] host-no-hop` — strict `REQUIRE_HOP=1` leg correctly not run; `/hop` absent. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous `cross-host-probe.mjs` pair on pinned CID `bafybeic2scb…mmgu6q`: `QACastle65` (hyrulecastle slot `qa65-xhost`) rostered sky **+31.2s**, FINAL `rostered=true`, `online:1:webtransport`, `remote=1`, 50 blocks, **errors=0**; `QASky65` (skyloft flock) rostered castle **+16.1s**, held ~134s (final `LOST` only because the castle slot's 150s hold had expired), 23 blocks, **errors=0**. |
| Maze agreement between peers | ✅ PASS | BUG-28 phase in p2p + shared-seed unit tests + cross-host reciprocal rostering. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/overrides/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`). `testAim.ts` is test-only helper code, not a protocol fork. No js-libp2p patches found. |

## Defects (exact repro, prioritized)

### BUG-QA82D-2 (P1 host, GAP-1 ×6 audits) — Kubo advertises no `/hop` (sole PASS blocker)
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # Protocols: /libp2p/circuit/relay/0.2.0/stop only
# prod-kubo.spec test 1 logs: [GAP-1] host-no-hop: Kubo identify proves no
# /libp2p/circuit/relay/0.2.0/hop on BOTH peers (AutoNAT Private) — strict leg unprovable
```
App-side correct (local-relay p2p.spec proves hop=yes + direct WebRTC; prod mesh via gossipsub/WebTransport works — cross-host + bitswap legs pass). Restore AutoNAT public + hop durably on the Kubo host config (humanRequest). Until then, direct browser↔browser WebRTC through *production* Kubo remains unproven.

### Watch (P2) — smoke respawn 2 audits green, ×5 stress still owed
No respawn code changed in this delta. Two consecutive single-run PASSes (@70ff76c, @65d5041) are encouraging but not closure of BUG-QA966-1. Lane 1: ×5 full-smoke stress before closing it.

### Nit (P3) — fresh remote slot needs `npm ci` before build
First attempt in fresh slots `qa65-{build,visual,p2p}` failed `sh: tsc: command not found` (no `node_modules` in fresh slot); `npm ci --prefer-offline` first fixed all three. Pre-existing runner nit, not a product defect. Also `verify-pin.mjs dist` on the hyrulecastle slot refuses ENOENT `dist/index.html` when dist wasn't built in that slot — build first (gateway-mode verification on the pinned CID passed).

## Cleared / holding since `70ff76c`
- ✅ **BUG-QA70-1 closed** (test aim-plane fix; p2p remote-hit PASS alignErr 0.020).
- ✅ Unit 570→579, smoke/combat/mobile 31/31/batch 35/35, FPS 59.9/16.7ms, prod-kubo 10/10, Bitswap strict, Safari family via `:8453`, cross-host both ways, pin gateway OK.
- ❌ `/hop` absent (6th audit) — only remaining PARTIAL driver.
- ⚠️ Smoke respawn ×5 stress still owed (2/2 single-run greens).

## Prioritized Fixes for the Builder
1. **Host/Kubo watcher (human):** durable AutoNAT Public + `/hop` on skyloft Kubo; re-probe `ipfs id` before next audit so the strict prod-hop leg can run.
2. **Lane 1:** smoke respawn ×5 stress (close-or-reopen BUG-QA966-1); visual nits (slimmer/greyer walls, more saturated tank blue) only after that.
3. **Keep (regression-guard):** testAim stall detector in p2p; Safari safe-wrap chain; fps asserts; `verify-published`==HEAD gate at publish time; mobile 31/31; bitswap strict leg. Note live pointer already advanced to `816722a` — next audit should target that commit (or later).

## Human Requests
- **Host/Kubo watcher:** AutoNAT `/hop` absent sixth consecutive audit — make AutoNAT public durable and re-probe `ipfs id` before next strict run. Publisher advanced live to `816722a` mid-audit (healthy); `65d5041` CID remains servable/pinned.
- **Lane 1:** smoke respawn ×5 stress to close-or-reopen BUG-QA966-1 (2 consecutive single-run greens, no respawn code change).
- **Lane 0:** nothing net-side (p2p/prod-kubo/bitswap/cross-host all green; BUG-QA70-1 confirmed test-side and fixed).
