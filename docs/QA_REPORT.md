# QA Report — Tank2Tank @ `17d5381`

- **Tested Commit:** `17d5381` (merge of `2540f8e` BUG-35 identify-gated first reservation; on top of `ab37bb2` wall pale-grey residual `WALL_COLOR=#bcc5cf` and prior-QA `a0f6b7c` @`e788822`). Delta since `e788822` QA: identify-gated circuit listens (defer specific `/p2p-circuit` until relay hop proven, no cuckoo poisoning) + wall colour. Branch `t3/189aa411`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-189aa411-af6ca2ebe00b72e3`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (`pwd` first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa17-build`/`qa17-visual`/`qa17-p2p`/`qa17-prod`/`qa17-mobile-rerun` (parallel distinct slots); **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop`) for mandated Nix check + sky half of cross-host probes. `ssh hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeie637gmprrn5qk2xeokwulbmf52qtjdov2wxgrjimj4gvclr4ilbu` — `:8451/bootstrap.json` advertises `commit=17d5381, latestCid=<this CID>, kuboOnline=true`; gateway `:8452/ipfs/<CID>/` HTTP 200. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ` (kubo/0.43.2), 18 protocols, `pubsub/ls` = `tank2tank/v1` + `_peer-discovery._p2p._pubsub`. **Live re-probe: `ipfs id` Protocols still list `/libp2p/circuit/relay/0.2.0/stop` only — no `/hop`** (BUG-35, unchanged).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely, never referenced).
- **Screenshots:** `latest-17d5381.png` (= smoke-synced `latest.png` frame), `juice-idle-17d5381.png` / `juice-accel-17d5381.png`, `xhost-castle-17d5381.png` / `xhost-sky-17d5381.png` (cross-host pair on pinned CID; run-2 pair overwrite run-1, see Cross-host row).

## Verdict: **PARTIAL**

One carried host-blocked defect (BUG-35, unchanged) + **one NEW product defect found this audit (BUG-37, tread-trail shader never compiles)**. Everything else is green at `17d5381`:

1. **BUG-37 (P1, NEW) — instanced tread trail shader is invalid; tread marks never render, and every E2E masks it.** The `onBeforeCompile` patch in `Effects.tsx` writes `vFade = aFade;` in the vertex shader without declaring `varying float vFade;` there, and writes `diffuseColor.a *= vFade;` in the fragment **before** `vec4 diffuseColor` is declared. Both pinned-CID browsers (hyrulecastle RTX + skyloft) log `THREE.WebGLProgram: Shader Error … VALIDATE_STATUS false … 'vFade' : undeclared identifier` ×2. No tread marks are visible in any driven screenshot (smoke `latest-17d5381.png`, `juice-accel-17d5381.png`, both xhost frames) — the reference's faint paired tracks are absent. It stayed invisible because every spec's zero-error gate filters `/WebGL|…/` (`smoke.spec.ts:723`, `p2p.spec.ts:658`). Introduced in `47339ad` (instanced tread trail); prior QA flagged "trail not visible in stills" as a P3 nit — it is in fact a hard shader-compile failure, so P1.
2. **BUG-35 (P1, carried, host-blocked) — GAP-1 direct-WebRTC upgrade through prod Kubo still cannot fire.** Mesh PASS (`remote=1` both, now via `webtransport` on HTTP origin this run) but the 120s upgrade poll times out with `upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no` ×3 each — exactly matching live Kubo (`/stop` only, no `/hop`, AutoNAT Private behind Oracle VCN NAT). The new identify-gated deferral works as designed (`start listens=2 bareCircuit=1 specificCircuit=0 … specific circuit listens deferred until relay identify: no` on both xhost peers) — the client correctly refuses to poison, the host simply never grants hop. **Not fixable in client code.** Gameplay over the relay works throughout.

No other product defects found. Build+lint clean on both hosts, unit **384/384**, FPS gate met at both viewports (59.9 FPS, p95 16.7–16.8ms), smoke/mobile(30/30 after 1 solo re-pass)/combat/p2p(local relay incl. direct-webrtc)/Bitswap seeding/BUG-13/`:8453`/Safari-class×2/WebKit all PASS, and **cross-host `skyloft`↔`hyrulecastle` PASS on the pinned CID** (both directions observed `remote=1` during overlapped 45s holds; castle `fetched 50` via Helia).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint (`nix develop --command 'npm ci --prefer-offline && npm run build && npm run lint'`) | ✅ PASS | **skyloft** (ARM): `npm ci` ✓ (729 pkgs), `tsc -b && vite build` ✓ 15.4s, `eslint .` clean, EXIT=0. Also hyrulecastle slots ✓ (8.7–9.7s). Chunk-size warning only (rapier 2,102 kB / libp2p 925 kB / three 699 kB). |
| Unit tests | ✅ PASS | **384/384** (9 files) hyrulecastle slot `qa17-build`, 2.79s: constants 193, netClient 110 (+4 vs `e788822` for identify-gated listens), ipfsSeed 28, protocol 14, combat 11, peerId 8, bitswapProbe 7, maze 7, remoteWorld 6. |
| FPS probe (human perf gate) | ✅ PASS | hyrulecastle RTX 2060 both viewports: `{"n":480,"medianMs":16.7,"fps":59.9,"p95Ms":16.7,"renderer":"ANGLE (NVIDIA … RTX 2060 …)","dpr":1.5}` @1280×720 and p95 16.8ms @390×844 driving — meets ≥55 FPS median / p95 ≤20ms. |
| Smoke E2E | ✅ PASS w/ masked defect | hyrulecastle slot `qa17-visual`: smoke 1/1 (34.7s, mouse-slew 180° in 917ms). Zero-error gate passes only because `/WebGL/` filters the BUG-37 shader errors — see Defects. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits + BUG-37 | `latest-17d5381.png` + `juice-*-17d5381.png` + xhost pair (all eyeballed): 45° iso overview, white grid floor, slim pale-grey rounded flat-top walls (new `#bcc5cf` reads near-white, closer to ref than prior blue-grey), blue toy tank w/ charcoal tread pods, circular minimap, compact HUD, camera-derived sun (shadows screen-right/down, matches ref). Nits: grid coarser square graph-paper vs ref fine diamond tiles; tank reads paler/smaller at spawn zoom, cupola flat from above, barrel thin; **5 road wheels/side not discernible at spawn zoom**; HUD denser than ref (required P2P/IPFS diagnostics); **no tread tracks anywhere (BUG-37 — trail mesh never compiles)**. |
| Mobile (390×844 + landscape + rotate + floating sticks) | ✅ PASS (1 load flake) | hyrulecastle `mobile-touch.spec.ts` **30/30 in batch modulo one flake**: batch run 31/32 overall with `mobile net-error pill 844x390` timing out on the `title` poll under parallel slots; **clean solo re-run PASS** (`qa17-mobile-rerun`, both net-error legs 2/2, 2.7s/2.6s). Twin-stick, arbitrary-heading, floating origins, rotate, scoreboard caps, kill-feed, BUG-34 hints all green. Classified load flake, not a regression. |
| Combat loop (hit→kill→respawn) | ✅ PASS | hyrulecastle slot `qa17-p2p`: 1/1 (43.0s) in the parallel batch this run — no flake observed. |
| Infinite maze | ✅ PASS | Maze unit tests in the 384; deterministic shared-seed; identical spawn-area wall layout in both xhost screenshots (same L-corridor/obstacles both hosts, incl. after W-drives). Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading + blips visible in spawn/mobile/xhost screenshots; fills full circle (backing-scale fix holds). Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeie637…/` HTTP 200; castle xhost peer `IPFS seeding · fetched 50 · bafybeie63…ilbu`, `walk done landed=32 incomplete=false`; `:8451` advertises `commit=17d5381` + this CID. Sky peer fetched 0–1 (walk incomplete on loopback retry — see nit). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` **PASS** (21.7s): peer B adopts blocks from A over Bitswap, A `blocksServed>0`. |
| Same-host P2P (local relay) — BUG-33 | ✅ PASS (held) | hyrulecastle `p2p.spec.ts` **1 passed (53.5s)**: online +3.0s both, mesh/roster agreement, generic-fire +5.0s, remote-hit (`alignErr=0.028 aimedShells=1`, B "💥 Hit by Alpha!", latch `base=1 seen=true now=2`), **direct-webrtc upgrade vs local test relay** (`webrtc direct +53.2s`). |
| Same-host P2P (prod Kubo, http origin) — **GAP-1 / BUG-35** | ❌ **FAIL (host-blocked)** | Mesh PASS (`online:1:webtransport remote=1` both) but upgrade leg timed out 120s: `neither peer upgraded to direct webrtc through prod Kubo (GAP-1)` + `hop=no` ×3 each. Kubo `/stop`-only live-probed. Cross-fire leg never reached. |
| Same-host P2P (prod Kubo, HTTPS origin) — BUG-36 re-contract | ✅ PASS | hyrulecastle `prod-kubo.spec.ts:115` **PASS (2.3s)** secure-transport (WT-or-WSS) + mesh `remote=1` both + zero Mixed-Content. |
| `:8453` WSS-only bootstrap | ✅ PASS | **PASS (1.4s)** hyrulecastle. |
| No-WebTransport (Safari-class) start | ✅ PASS | Safari-class http **PASS (1.4s)**, Safari-class HTTPS **PASS (964ms)**, real **WebKit PASS (2.5s)** (`webTransport:"undefined"`, online via wss, zero `UnsupportedListenAddressesError`) — all hyrulecastle. |
| BUG-13 in-CID `bootstrap.json` (zero console errors) | ✅ PASS | **PASS (1.1s)** hyrulecastle. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS** | Simultaneous pair on pinned CID `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeie637…/`, both with 45s W-hold polls. Run 1: castle (`QACastle17`) lists `QASky17` in scoreboard, `remote=1`, `fetched 50`; sky (`QASky17`) `online:1:webtransport … remote=0` at final read (window ended first). Run 2 (overlapped holds): **both logged `seenRemote=true`** (castle `QACastle17b online:1:webtransport … fetched 50`, sky `QASky17b online:1:webtransport`) — final-read `remote=0` on each is the peer having exited first. Zero non-shader errors both runs (BUG-37 shader errors aside — both hosts). Screenshots `xhost-castle-17d5381.png` / `xhost-sky-17d5381.png` (run-2 frames; identical spawn maze both hosts). Both ride relay (`hop=no`) — state sync unaffected. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn-area wall layout in both xhost screenshots. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/forks/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`). Identify-gated listens (`2540f8e`) are pure/unit-pinned and upstream-truth based — right pattern. Standing nit unchanged: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open). **BUG-37 is hand-rolled GLSL string patching — switch to a maintained `onBeforeCompile` pattern with `customProgramCacheKey` + declared varyings (or `MeshBasicMaterial` instanceColor/`opacity` path) and add a compile-proof test.** |

## Defects (exact repro, prioritized)

### BUG-37 (P1, NEW) — instanced tread-trail shader never compiles; tread marks never render; E2E masks it
```bash
# Any pinned-CID browser session (both hosts reproduced). Console shows, twice per session:
#   THREE.WebGLProgram: Shader Error 0 - VALIDATE_STATUS false … Material Type: MeshBasicMaterial
#   VERTEX … ERROR: 0:508: 'vFade' : undeclared identifier … 'vFade = aFade;'
#   FRAGMENT … ERROR: 0:423: 'diffuseColor' : undeclared identifier … 'diffuseColor.a *= vFade;' (before its declaration on 424)
grep -n "vFade\|aFade\|onBeforeCompile" src/components/game/Effects.tsx   # :149-162
grep -n "WebGL|" tests/smoke.spec.ts tests/p2p.spec.ts                   # :723 / :658-659 — the mask
```
Root cause (builder-verifiable in 1 min): the vertex patch assigns `vFade` but never declares `varying float vFade;` in the vertex shader (only the fragment gets the declaration), and the fragment patch inserts `diffuseColor.a *= vFade;` as the first line of `main()` — before three.js declares `vec4 diffuseColor`. Fix: declare the varying in **both** shaders and apply the fade after `#include <color_fragment>` (or set `material.customProgramCacheKey` since the pooled material is shared — the missing cache key is a second latent collision risk with the unpatched pool twin). Also narrow the E2E error filters: exclude only known SwiftShader/driver noise, not all `/WebGL/` — a `Shader Error`/`VALIDATE_STATUS` line must fail the gate. Acceptance: driven screenshot showing paired tread tracks + smoke/p2p gates green with the shader lines unfiltered. Introduced `47339ad`; prior QA's "trail not visible in stills (P3)" was this same failure understated.

### BUG-35 (P1, host-blocked, carried) — prod Kubo `/hop` absent; GAP-1 direct-WebRTC upgrade dead
```bash
TANK2TANK_SLOT=qa17-prod /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# ✘ 1 failed (2.0m): neither peer upgraded to direct webrtc through prod Kubo (GAP-1) — timed out after 120000ms.
# A/B online:1:webtransport remote=1 both; upgrade = "… (no /p2p-circuit listen addr yet) hop=no" ×3 each
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# ['/libp2p/circuit/relay/0.2.0/stop']   ← no /hop (18 protocols, live this audit)
```
The `2540f8e` identify-gated deferral is confirmed working by both xhost peers' traces (`specificCircuit=0 … deferred until relay identify: no`) — one run now self-classifies host-blocked vs client-broken. **Fix is host-side** (Human Requests). Acceptance unchanged: GAP-1 green twice consecutively + Safari/WebKit legs still green.

### Visual nits (P3, not blockers)
1. **Tank/wheels at spawn zoom:** `#bcc5cf` walls now read near-white like ref (fix confirmed visually), but the saturated-blue hull still reads pale overhead; cupola flat; **5 road wheels/side + hollow muzzle not discernible** at default framing (dark pods visible). A closer spawn framing or larger wheels would match ref readability.
2. **Grid:** coarser square graph-paper vs ref fine diamond tiles. **HUD:** denser than ref's two badges (required diagnostics — accepted).
3. **Sky-peer IPFS walk:** on the skyloft half, `ls failed … PutFailedError / walk done landed=0 incomplete=true` and `fetched 0–1` (vs castle `fetched 50, landed=32`) — loopback Kubo RPC flakiness under the flock'd browser; seeding itself is proven by the Bitswap spec + castle fetch. Worth a look if it recurs on real-user origins.

### Flake notes (test robustness, P3)
- `mobile-touch.spec.ts:1790` net-error-pill `title` poll (10s, `:1850`) flaked once under parallel hyrulecastle load (batch 31/32); solo re-run PASS 2/2. Same class as the carried combat-loop load flake (combat passed first-try in batch this run). Consider load-aware timeouts on these two polls; not product defects.

### Standing nit (not a defect) — `ipfsSeed.ts` private-API tap
`_updateSentStats` wrap feature-detects and fails open; unit-tested. Risk bounded to silent `blocksServed=0` telemetry loss on upstream rename.

## Prioritized Fixes for the Builder
1. **P1 BUG-37 (client, do first):** fix the tread-trail `onBeforeCompile` (declare `varying float vFade;` in vertex too; fade after `#include <color_fragment>`; add `customProgramCacheKey`), un-mask `Shader Error` lines in the smoke/p2p zero-error gates, and prove paired tread tracks in a driven screenshot. This also finally closes the P3 "trail invisible" nit from the last two audits with evidence.
2. **P1 BUG-35 (host, human-owned — builder just re-proves):** once `/hop` registers, re-run GAP-1 twice; keep the identify-gated early-bail. No client change substitutes for hop.
3. **P3 visual proof:** closer tank framing for wheels/cupola readability; optional finer diamond grid. Acceptance: screenshot eyeballed vs `arena-view.jpg` in `MEMORY.md`.
4. **P3 test robustness:** load-aware timeouts for net-error-pill `title` poll + combat-loop second-kill poll; watch sky-peer `PutFailedError` walk retries.
5. **Keep:** identify-gated reservation (`2540f8e`, confirmed live), BUG-36 re-contract + `wtHealth` trace, Safari residual gate + trio/WebKit proof, BUG-33 repair, Bitswap seeding proof, camera-derived sun, bullnose/pale-grey walls (`#bcc5cf` visually closer to ref), zero-alloc juice/perf work (FPS gate holds), and the cross-host method (re-proven this run both directions on the pinned CID).

## Human Requests
- **BUG-35 host action (blocks GAP-1 only; playability unaffected):** skyloft Kubo must advertise `/libp2p/circuit/relay/0.2.0/hop`. go-libp2p registers hop only when AutoNAT reachability is `Public`; this Kubo is `Private/Unknown` behind Oracle VCN NAT despite `Swarm.RelayService.Enabled=true`. Options: (a) make AutoNAT dial-back succeed (reachable public addrs + VCN/NAT config), (b) run a dedicated public relay peer in the same swarm, or (c) accept relay-only prod play and retire/skip the GAP-1 leg explicitly. QA made **no** NixOS changes. Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot (topics live during this audit).
- **BUG-36 host residual (non-blocking, unchanged):** announce WT now works on the http origin leg (`online:1:webtransport` in GAP-1 mesh + both xhost peers) — WT host health improved since `e788822`; re-check `udp/4001` inbound on the VCN only if WT regresses. No client change needed.
- Runner note (not NixOS): 6 slots ran this audit (build/visual/p2p/prod/mobile-rerun + xhost) with no cache-collision observed; keep watching per-slot.
