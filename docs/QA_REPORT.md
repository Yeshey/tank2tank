# QA Report — Tank2Tank @ `64e1d23`

- **Tested Commit:** `64e1d238137d3742796e2280c8ad61332bcc9152` (merge of Lane-0 Safari completion-13 #29953709 `ca7ff66` + Lane-1 barrel run-length #29953708 `0bb6297` + smoke failure-screenshot #29953707 `2c82af8`, on top of prior PASS `43e35ee`). Branch `t3/30828af3`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-30828af3-0c7b8501fc1de6e9`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa64-main`/`qa64-p2p`/`qa64-xcastle`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeia234v4pu5ooka73lvz3nsqdhxknugck6xn2wcjz77o6e3oy4bvsu` (brief CID). Live `:8451/bootstrap.json` at audit = `commit: 64e1d23`, `latestCid: bafybeia23…bvsu` (matches tested commit). Gateway `:8452/ipfs/<CID>/` HTTP 200 with relative `./assets/` refs; Kubo `pin/ls` recursive present; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeia23…` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`; `:8453` WSS probe (WS-upgrade) → `101`.
- **Kubo relay state (flapped during audit):** early probes `/libp2p/circuit/relay/0.2.0/stop` only; a later probe during cross-host retry showed **both** `/hop` and `/stop`. This is the known AutoNAT-reachability watch item (see Nit-1 / Human Requests), not a client change — `prod-kubo.spec.ts` host-aware GAP-1 verdict handles both states.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `latest.png`/`latest-64e1d23.png` (smoke on hyrulecastle: blue tank with lengthened barrel, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`), refreshed `p2p-a.png`/`p2p-b.png`, `xhost-castle-64e1d23.png` (castle leg lists `QASky64` in scoreboard) + `xhost-sky-64e1d23.png`.

## Verdict: **PASS**

`64e1d23` is fully green on the sequential evidence. On **hyrulecastle RTX 2060**: build+lint clean, unit **489/489**, smoke+combat+fps+mobile **34/34**, same-host P2P PASS (direct `webrtc` upgrade + remote-hit), prod-Kubo **9/9** incl. Safari/WebKit/WT-less/RTC-less/Safari<16 `:8453` WSS legs (incl. the new Float16Array-deletion surface), Bitswap seeding PASS, IPFS fetch from pinned CID with `verify-pin` OK, and cross-host skyloft↔hyrulecastle **PASS** (castle leg: `seenOther:true, remote=1`, scoreboard lists `QASky64`, zero errors). FPS 59.9 median at both viewports on RTX 2060.

No blocking defects. Two P3 infra/host nits: strict-hop re-run blocked by runner deps/webServer timeouts (0 tests executed — Nit-1), and Kubo `/hop` registration flapping with AutoNAT reachability (turned present mid-audit). Neither is app code; the non-strict prod-Kubo suite passed in the same window.

### vs prior audit (`43e35ee` PASS)
- Unit 488→**489** (+1 Float16 predicate); delta is: Float16Array deliberate no-fake classification (predicate-only, 0 bundle constructions, TA-index fake verified unfaithful), barrel length 0.82→1.02 same-pose fix, smoke failure-path screenshot (Nit-2 **closed**), wall-grey census close (`5550459`, Nit-3 substantially closed).
- Strict `TANK2TANK_REQUIRE_HOP=1` PASS at `43e35ee` was **not** re-proven this audit (both attempts died in runner infra before any test ran — Nit-1). Prod-Kubo non-strict suite (which asserts `upgraded` OR classified `host-no-hop`) passed 9/9, and `/hop` was observed present later in the same audit window.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa64-main`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warning only), `eslint .` clean. |
| Unit tests | ✅ PASS | **489/489** (10 files, 1.60s) hyrulecastle — ipfsSeed 54 (+Float16 predicate), constants 215, netClient 140, combat/maze/protocol/bitswapProbe/peerId green. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-64e1d23.png` + `xhost-*-64e1d23.png` vs ref: elevated-iso white grid floor, rounded cream/light-grey maze walls, soft studio shadows, sky-blue rounded tank (now correct-length thick barrel, charcoal treads), circular radar, pill HUD. Nit (P3, carried): walls still read cream-white and chunkier than ref's slim grey slabs at close zoom; HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 489; identical spawn geometry across cross-host legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible/centred in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS in 34-batch (hit→kill→respawn vs dummy, zero page errors); smoke shoot leg + `[mouse-slew] 180deg in 918ms`. |
| Smoke | ✅ PASS | `smoke.spec.ts` PASS in 34-batch (boots/play/shoot/death-cycle/respawn-heading); failure-path screenshot now wired (`afterEach` on status≠expected). |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS ×2: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.7}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.8,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | **hyrulecastle** `mobile-touch.spec.ts` **30/30** in batch (twin-stick screen-relative incl. arbitrary-heading, floating sticks, rotate, busy-arena, bug34 hint, aim-release). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeia23…bvsu/` HTTP 200 (relative `./assets/`); `verify-pin` **OK**; Kubo `pin/ls` recursive present; `bootstrap.json commit == 64e1d23 == tested commit`. Cross-host pills: castle `IPFS seeding · served 0 · fetched 34 · bafybeia23…bvsu`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in 11-batch hyrulecastle slot `qa64-p2p`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS: both-peers-online +3.2s, mesh+roster+BUG-28 agreement, generic-fire, remote-hit (`💥 Hit by Alpha!`), direct `webrtc` + `hop=yes` late-start exactly-once (+43.3s). |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (non-strict) / ⚠️ strict infra-blocked | `prod-kubo.spec.ts` **9/9 PASS** in 11-batch (15.3s-class): mesh through real Kubo + HTTPS leg + BUG-13 zero-console-errors + `:8453` WSS-only + Safari-class/WT-less/RTC-less/WebKit/Safari<16 legs. Strict re-runs: attempt 1 died on runner deps `MODULE_NOT_FOUND playwright/package.json` (0 tests), attempt 2 on `config.webServer` 60s timeout (0 tests) — Nit-1. `/hop` observed present in a later live probe same audit. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (argv-named `QACastle64`/`QASky64`, probe deleted after): castle leg `{"name":"QACastle64","seenOther":true,"remote":"1","status":"online:1:webtransport:…:1:1:1:1:0:34","ipfs":"IPFS seeding · served 0 · fetched 34 · bafybeia23…bvsu","errors":[]}` with scoreboard listing `QASky64` + both dummies; sky leg came online via `webtransport`, `fetched 53/34-class` counters, `errors:[]` (its final sample raced castle exit → `connecting:0`, but castle's settled board proves sky's published state traversed Kubo/pubsub-forwarder across NAT). Both frames non-blank, same maze. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across hosts in cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`); zero TODO/FIXME/@ts-ignore greps in non-test `src/`. Delta `43e35ee..64e1d23` is capability-classification only (Float16 predicate + barrel constant + failure-screenshot test hook) — correct pattern, not a js-libp2p patch. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned) — tied to exact pin, ideally replaced by upstream public served-counter API. |

## Defects / Nits (exact repro, prioritized — none blocking)

### Nit-1 (P3, test-infra + host watch) — strict-hop re-run infra-blocked; Kubo `/hop` flaps with AutoNAT
```bash
# Attempt 1 (slot qa64-p2p, chained after 11-batch):
TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo"
# → MODULE_NOT_FOUND …/deps/<hash>/node_modules/playwright/package.json (deps symlink mid-reify under load)

# Attempt 2 (fresh npm ci, same slot):
TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo"
# → Error: Timed out waiting 60000ms from config.webServer (0 tests)

# Live Kubo relay probes during audit (same host, minutes apart):
curl -s -X POST http://127.0.0.1:5001/api/v0/id | … Protocols relay
# → ['/libp2p/circuit/relay/0.2.0/stop']  (early)  then later  ['…/hop', '…/stop']
```
Builder/ops: (a) runner must hold the per-lockfile deps lock through symlink+build or document one-npm-ci-per-lockfile (same race as prior Nit-1); (b) re-run the strict leg solo when runner slots are idle; (c) keep the host watch: Kubo AutoNAT reachability flipping Private↔Public toggles `/hop` — if it settles `/stop`-only, GAP-1 strict will fail loudly by design (client code is not the cause; the spec's host-no-hop classification already distinguishes it).

### Nit-2 (P3, evidence hygiene) — cross-host sky-leg final sample races peer exit
The skyloft leg's last status read landed after the castle peer closed (`connecting:0`), so its committed frame alone doesn't show the mesh; the castle leg's settled scoreboard (listing `QASky64`) is the proof. Future probes: snapshot both legs every poll and keep the *best* frame per leg, or hold both browsers until both settle. Probe-side only.

### Nit-3 (P3 visuals, carried, narrowed)
Walls read cream-white/chunkier than the reference's slim light-grey slabs (wall-grey step shipped in `5550459`; close-zoom screenshots still warmer/thicker than ref). Road wheels merge at overview zoom. No regression this audit; barrel length now matches the reference pose.

## Prioritized Fixes for the Builder
1. **Close Nit-1 evidence gap:** re-run `TANK2TANK_REQUIRE_HOP=1` prod-Kubo mesh test solo on an idle runner slot and record the verdict line; serialise per-lockfile `npm ci` in `tank2tank-run-remote.sh` (deps-lock through symlink) so parallel slots stop corrupting each other's `node_modules`.
2. **Host watch (no code change):** keep Kubo AutoNAT reachability durably Public (`/hop` in Protocols) across restarts; re-probe after any Kubo/host restart. If it regresses durably, that's a `skyloft` host request, not a client fix.
3. **Keep (regression-guard):** Float16 no-fake predicate + Safari<16 deletion leg; smoke failure-path screenshot; barrel run-length pins; `FaultTolerance.NO_FATAL` listen chain; roster-as-floor pill derivation; 59.9fps RTX profile at both viewports; fine-diamond grid.
4. **P3 visuals (carried):** slim/grey the walls closer to reference proportions if a future Lane-1 slice touches them (no cosmetic-only slices per human directive).

## Human Requests
- **No new host requests.** kubo `/hop` was observed present mid-audit (GAP-1 host leg cleared when AutoNAT is Public; flapping noted in Nit-1). Publish alignment holds: `:8451/bootstrap.json` = `64e1d23` / `bafybeia23…bvsu` == tested commit/CID.
- **Watch item:** runner deps race + webServer timeout under parallel slots (Nit-1) — ops fix in `tank2tank-run-remote.sh` (per-lockfile lock), not app code. If `/hop` settles `/stop`-only durably, file the AutoNAT reachability host request then.
- **BUG-24 host leg (carried, cosmetic):** `kuboMultiaddrs` in the bootstrap payload should be regenerated from live `ipfs id` addrs (includes a `/webrtc-direct/` addr the client filters — harmless).
