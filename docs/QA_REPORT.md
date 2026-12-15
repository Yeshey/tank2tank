# QA Report — Tank2Tank @ `9638425`

- **Tested commit:** `96384254ca55856797ffc02e7edf5abb5ca343d2` (merge `9638425`; delta since prior audit `755e6ec` = `be014f6` wheel-legibility fix + S2 stress attempt #5 `68b6151` + QA-report merges; no `src/lib/spawnNearPeers*` change in range).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa963-build`, `qa963-visual`, `qa963-p2p`, `qa963-prod`, `qa963-mobile`, `qa963-p2p-retry`, `qa963-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci, chromium-1248) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeihfdqt7fpmfrcokl3o2fqrc63lu65xy525amdoqvpkv5pdk76lxze` — recursive pin present on skyloft Kubo (`pin/ls`), served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, and live `:8451/bootstrap.json` reports `commit: 9638425`, `latestCid` = this CID, `kuboOnline: true`, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-9638425.png` (= runner-refreshed `latest.png`), joining/p2p/sandbox frames pulled back by runner, `fps-probe-1280x720.png`, `fps-probe-390x844.png`.
- **Tooling note (repeat, not a game defect, reproduced again):** fresh remote slots without `dist/` fail first Playwright run with `Timed out waiting 60000ms from config.webServer` (hit in fresh slot `qa963-p2p-retry2` this audit). Building in-slot first fixes it. Runner should build-or-fail-fast with a named message.

## Verdict: **PARTIAL**

Everything that passed at `755e6ec` still passes: build/lint clean, **unit 784/784**, prod-Kubo+Bitswap+publics **13/13**, mobile+combat **32/32**, FPS 59.9 both viewports, same-host P2P core (remote-hit over direct `webrtc`) PASS, cross-host reciprocal rostering occurred. The carried P2 wheel defect is **largely closed** by `be014f6` (mid-grey `#9aa3ab` discs are now discrete at crop zoom).

Held at PARTIAL by two live-connectivity defects:

1. **Spawn-near live envelope violated (BUG-QA-963-1, P2):** `spawn-near-closest` E2E — green at `755e6ec` — failed **2/2 live attempts** this audit, on opposite bounds: run 1 `dist(A,B)=4.79 < 5` (min ring), run 2 `dist=15.83 > 11` (max shipped ring, also > `SPAWN_RING_MAX_LIVE=14`). `src/lib/spawnNearPeers*` is byte-unchanged in `755e6ec..9638425`, so this is live-anchor drift exposure, not a code regression: the assertion (and arguably placement) uses B's pose at different times (placement snapshot vs final pose), and B settles/moves in between.

2. **Cross-host roster asymmetry at hold end (BUG-QA-963-2, P2):** reciprocal rostering + direct `webrtc` held ~100s, but the **sky leg lost the castle roster entry at +128.2s** (`LOST roster entry`, transports fell back to `webtransport,wss`, remote=0) and stayed unrostered to FINAL (+154.2s, `rostered=false`), while the castle leg still rostered sky at its FINAL (+151.6s, `rostered=true`). One-sided prune/transport-drop: castle retained sky via circuit-relay after its `webrtc` label dropped (~+56s), sky did not reciprocate.

### vs prior audit (`755e6ec` PARTIAL)
- **Closed:** BUG-QA-755-1 wheel legibility most of the way — `WHEEL_COLOR` is now `#9aa3ab` (`be014f6`, ancestor at this commit); 3× crop of `latest-9638425.png` shows discrete grey discs with dark hubs on the charcoal tread band instead of the pale scalloped strip. Residual P3: corner-vs-middle taller step still not readable at 100% gameplay zoom.
- **Regressed/exposed:** spawn-near (was PASS at `755e6ec`) failed 2/2 live runs on both envelope bounds (code unchanged — timing/drift sensitivity).
- **New:** cross-host final-roster asymmetry (prior 11 audits: both legs FINAL `rostered=true`; this run sky FINAL `false`).
- **Unchanged:** S2 stress program (300-spatial FAIL generator-bound, 1000-gate UNPROVEN per `68b6151`/MEMORY) remains builder-tracked in `docs/stress/`; out of QA matrix scope, not re-run. Unit count 779 → 784 (stress-report tests).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa963-build`: `tsc -b && vite build` OK (1773 modules, chunk-size warnings only), lint clean. (Remote runner uses flake-derived fast devshell; equivalent `nix develop` env.) |
| Unit tests | ✅ PASS (784/784) | **hyrulecastle** `qa963-build`: 19 files, 784 passed (`constants` 247, `netClient` 187, `ipfsSeed` 99, `bitswapProbe` 51, stress suites). |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL (improved) | `latest-9638425.png` + 3× crop vs reference: white fine-grid floor ✓, grey slab walls ✓, blue rounded hull/turret ✓, barrel clears nose + mantlet/muzzle ✓, discrete mid-grey wheel discs (was white strip) ✓, soft shadows present but lighter than reference studio shadows, corner-wheel taller step not readable at 100% zoom — residual P3 (BUG-QA-963-3). HUD pills/radar/HP bar ✓. |
| Infinite maze | ✅ PASS | Maze units in 784; BUG-28 maze-agreement phase PASS in p2p core (`mesh+roster+BUG-28 agreement +3.4s`). |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile screenshots; centre-dot holds. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 917ms, zero page errors), `combat-loop.spec.ts` PASS (hit→kill→respawn), p2p remote-hit PASS (`alignErr=0.004`, `Hit by Alpha!`/💥, direct `webrtc`, `hop=yes` exactly-once +48.6s). |
| Mobile touch | ✅ PASS (32/32 incl. combat-loop) | **hyrulecastle** `qa963-mobile`: **32 passed (10.3m)** — screen-relative sticks portrait+landscape, floating sticks, rotate mid-game, busy scoreboard caps, duplicate callsigns, kill-feed burst, bug34 hint, HUD no-clip. |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.7ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9 FPS median 16.7ms p95 16.8ms** (n=481). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | CID recursive-pinned on Kubo, gateway `:8452/ipfs/<CID>/` 200, `:8451/bootstrap.json` = `9638425`/this CID; both cross-host legs loaded from pinned CID on `:8452`, joined online, errors=0 (52 blocks fetched by +5.9s castle / served counters rising sky side). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (`pin.sh` announced `bafybeib2abwxxb5ckjq7e2ggalmebwqmqsvfn6bz4o7e2eo3e37ltipb3y` to DHT; B seeded from A alone, gateway cut, `blocksServed>0`); cross-host sky leg served counter rose 0→52. Delegated-routing providers query PASS in `public-bootstrap.spec.ts`. |
| Same-host P2P (local relay) | ⚠️ PARTIAL (10/11) | **hyrulecastle** `qa963-p2p`: joining 5/5, p2p core PASS (both-online +3.3s, remote-hit, direct `webrtc`, `hop=yes` +48.6s), join-gate ×2 PASS, join-diag ×2 PASS. **spawn-near FAIL** — see BUG-QA-963-1 (failed again on isolated retry: `15.83 > 11`). |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | **hyrulecastle** `qa963-prod`: two-browser + HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, Safari <16 surface, hung-IDB fallback, Bitswap strict, publics-only mesh, delegated-routing providers — all PASS. |
| Joining gate + sandbox | ✅ PASS | In the 10/11 batch: held/happy/mobile, breakout, pen-target aimed kill pre-ready. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ⚠️ PARTIAL (reciprocal, asymmetric end) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold. Sky leg (`QASky963`, flock): joined +2.4s, rostered castle **+12.4s**, `webrtc` from +18.1s, held rostered to +123s, then **LOST roster at +128.2s**, FINAL +154.2s `rostered=false`, errors=0. Castle leg (`QACastle963`, RTX slot): joined +1.2s, online +6.4s (52 blocks fetched), rostered sky **+46.5s**, `webrtc` +46–51s then circuit-relay, held to FINAL +151.6s `rostered=true`, errors=0. Both legs rostered each other + direct `webrtc` existed — connectivity proven; sky-side final prune is BUG-QA-963-2. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/`overrides` in `package.json`; all `@libp2p/*` + Helia pins exact. Upstream `pubsubPeerDiscovery`/gossipsub used correctly. One in-source prototype shim remains: `AbortController.prototype.abort` defineProperty for Safari in `src/lib/ipfsSeed.ts` (~L145) — app-code compat shim with explanatory comment, not a node_modules patch; acceptable but flag for upstream-tracking (carried P3). |

## Defects (exact repro, prioritized)

### BUG-QA-963-1 (P2) — spawn-near live placement escapes the [5,11] ring envelope (2/2 live runs)
```bash
# hyrulecastle qa963-p2p (after in-slot build):
bash -c 'npm run build && npx playwright test tests/p2p.spec.ts tests/joining.spec.ts'
# → 10 passed, spawn-near FAILED:
#   Error: ring radius dist(A,B)=4.79  expect(>=5)  (tests/p2p.spec.ts:874)

# isolated retry, fresh slot qa963-p2p-retry (after in-slot build):
bash -c 'npx playwright test tests/p2p.spec.ts -g "spawn-near-closest"'
# → FAILED on the opposite bound:
#   Error: live dist inside shipped ring max 11  expect(<=11) received 15.8263  (line 875)
```
Notes: unit `spawnNearPeers` tests all pass (pure helper honours `[8,9.5,11]` radii + `SPAWN_RING_MAX_LIVE=14` clamp); the live E2E measures A-vs-B using B's **final** pose while placement anchored on an earlier snapshot — B settling/physics drift between measure→place→assert breaks both bounds. Fix direction: (a) production: re-read anchor pose immediately before teleport and/or store anchor coords in the `__tank2tankSpawnNear` verdict probe; (b) test: assert live dist against the **placement-time anchor snapshot** (with a documented drift allowance), not B's final pose. Gameplay impact today is mild (spawn is still "near", 4.8–15.8u), but the shipped ring law is not actually guaranteed live.

### BUG-QA-963-2 (P2) — cross-host: sky leg prunes castle roster while castle still rosters sky
```bash
# sky leg (skyloft, flock + nix develop npm ci):
node scripts/cross-host-probe.mjs --url https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeihfdqt7fpmfrcokl3o2fqrc63lu65xy525amdoqvpkv5pdk76lxze/ \
  --name QASky963 --expect QACastle963 --hold-ms 150000
# castle leg (hyrulecastle slot qa963-xcast), same URL, --name QACastle963 --expect QASky963
# → sky: ROSTERED +12.4s, webrtc +18.1s, blocksServed 0→52, LOST roster +128.2s, FINAL rostered=false
# → castle: ROSTERED +46.5s, webrtc +46s then circuit-relay only, FINAL +151.6s rostered=true
```
Asymmetry to investigate: sky transports collapse `webtransport,wss,circuit-relay,webrtc` → `webtransport,wss` and the roster entry is pruned, while castle keeps a rostered entry over circuit-relay (its served/fetch counters frozen at 52). Check stale-peer prune timing vs last-state-message age on the sky (ARM, slower) leg, and whether `webrtc` conn close should trigger re-dial via relay instead of roster prune.

### BUG-QA-963-3 (P3 residual visual) — wheel corner step still not readable at 100% zoom; shadows lighter than reference
```text
latest-9638425.png (1280×720 spawn frame) + 3× crop vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, saturated blue hull,
  black tread band, barrel+mantlet+muzzle, NOW discrete mid-grey discs
  (#9aa3ab) with dark hubs — the #e8ecf0 white-strip merge is gone.
- STILL WEAK: at 100% the 5 discs are small (~15px) and the taller corner
  discs do not visibly step above the middles; directional shadows read
  lighter/flatter than the reference studio soft shadows.
```
Fix direction (optional polish): slightly larger corner-disc step or disc spacing, marginally stronger shadow opacity. Keep colliders/muzzle math + 59.9 FPS gate.

### Nit (P3, carried tooling) — fresh remote slot Playwright webServer timeout
```bash
TANK2TANK_SLOT=qa963-p2p-retry2 tank2tank-run-remote.sh bash -c 'npx playwright test tests/p2p.spec.ts -g spawn-near'
# → Error: Timed out waiting 60000ms from config.webServer. (after in-slot build → works)
```
`vite preview` needs `dist/`; runner should detect missing `dist/` and build-first or fail fast naming it. Not a game defect.

### Nit (P3, carried) — `AbortController` prototype shim
`src/lib/ipfsSeed.ts` monkey-patches `AbortController.prototype.abort` for Safari compat (documented, gated). Works (Safari<16 specs green); track removal when upstream Helia/libp2p drops the need.

## Prioritized Fixes for the Builder
1. **P2 BUG-QA-963-1:** make spawn-near's live envelope true — anchor pose re-read at teleport (production) + verdict probe carrying anchor coords; E2E asserts against placement-time anchor. Re-run `spawn-near-closest` green ≥3× consecutively.
2. **P2 BUG-QA-963-2:** fix one-sided cross-host roster prune — sky leg must not drop a still-connected (relay) peer; ideally `webrtc` close → relay re-dial before prune. Re-run the probe pair both legs FINAL `rostered=true`.
3. **P3 BUG-QA-963-3:** wheel corner-step legibility at 100% + slightly stronger soft shadows (polish, screenshot-proven, FPS gate held).
4. **P3:** runner fresh-slot `dist/` guard; `AbortController` shim removal tracking.
