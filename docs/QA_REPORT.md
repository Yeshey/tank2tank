# QA Report — Tank2Tank @ `e788822`

- **Tested Commit:** `e788822` (merge of `76cb8be` Safari residual WT-underlay gate, `47339ad` instanced tread trail, `14d7d9b` BUG-36 re-contract, `b2671a2` reference sun, `af2a668` Safari listen-set pins, `f6aca1e` zero-alloc juice, `6801fa3` tank proportions, `b719fd1` BUG-35 hop classification, `bd655f7` bullnose walls, on top of prior-QA `494ec1c`). Delta since `494ec1c` QA: BUG-36 classified+re-contracted, Safari non-circuit WT-underlay upgrade gate, hop=no self-classification, sun-from-camera, instanced tread trail, tank color/proportions. Branch `t3/1175df6b`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-1175df6b-40672f10a3bb1b0e`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (`pwd` first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-e788-build`/`qa-e788-visual`(+`qa-e788-visual2`/`qa-e788-combat` re-runs)/`qa-e788-p2p`/`qa-e788-xhost` (parallel distinct slots); **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop`) for mandated Nix check + sky half of cross-host. `ssh hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeih2c5f2rj3ejtyfrtcywa6dfoj7asj5guqsorugbqmjcqbhnzw7ii` — `:8451/bootstrap.json` advertises `commit=e788822, latestCid=<this CID>, kuboOnline=true`; gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` 200. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ` (kubo/0.43.2), 18 protocols, 45 swarm peers, `pubsub/ls` = `tank2tank/v1` + `_peer-discovery._p2p._pubsub`. **Live re-probe: `ipfs id` Protocols still list `/libp2p/circuit/relay/0.2.0/stop` only — no `/hop`** (BUG-35).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely, never referenced).
- **Screenshots:** `latest-e788822.png` (= `latest.png`, smoke post-injection frame), `mobile-e788822.png`, `juice-idle-e788822.png` / `juice-accel-e788822.png`, `xhost-castle-e788822.png` / `xhost-sky-e788822.png` (simultaneous cross-host pair on pinned CID), plus runner-synced `fps-probe-*.png`, `juice-*.png`, `bug34-hint.png`.

## Verdict: **PARTIAL**

One carried, host-blocked defect remains; everything else is green at `e788822`, and both prior-audit blockers are materially improved:

1. **BUG-35 (P1, carried over, host-blocked) — GAP-1 direct-WebRTC upgrade through prod Kubo still cannot fire.** Re-confirmed: mesh PASS (`remote=1` both, `online:1:wss`) but 120s upgrade poll times out with the new self-classifying trace `upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no` ×3 each — exactly matching live Kubo (`/stop` only, no `/hop`, AutoNAT Private behind Oracle VCN NAT). Client side is now correct and probe-first (`startDiagnosticsLine`: `listens=3 bareCircuit=1 specificCircuit=1 wssCircuit=yes dialOnly=no` on both cross-host peers proves the specific WSS circuit listen is emitted, so no client rebuild is at fault). **Not fixable in client code** — needs the human/NixOS hop action below. Gameplay over the `:8453` WSS relay works throughout (cross-host proof below).
2. **BUG-36 (prior P1/P2) — CLOSED as re-contracted.** HTTPS-origin leg now **PASS (2.6s)** on hyrulecastle under the honest contract `webtransport OR wss` (`httpsOnlineTransport`, unit-pinned) with `wtHealth` trace retained so a WT host outage stays visible. Root cause per builder live probe + corroborated here: skyloft `udp/4001` WebTransport dials fail (`QUIC_TLS_CERTIFICATE_UNKNOWN`/`Opening handshake failed`) while `:8453` WSS carries the mesh — host-side (VCN UDP inbound), not a client dial-order bug. Residual host item folded into Human Requests; no product defect remains open here.

No other product defects found. Build+lint clean on both hosts, unit **380/380**, FPS gate met at both viewports (59.9 FPS, p95 16.7–16.8ms), smoke/mobile(30/30)/combat green on RTX 2060 (combat flaked once under parallel load, passed clean twice alone — see Defects), `p2p.spec` PASS incl. direct-webrtc via local relay, Bitswap seeding PASS, BUG-13/`:8453`/Safari-class×2/WebKit PASS, and **cross-host `skyloft`↔`hyrulecastle` PASS on the pinned CID** (both directions scoreboard-visible, zero errors, castle fetched 34 blocks via Helia).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint (`nix develop --command 'npm ci --prefer-offline && npm run build && npm run lint'`) | ✅ PASS | **skyloft** (ARM): `npm ci` ✓, `tsc -b && vite build` ✓ 27.6s, `eslint .` clean, EXIT=0. Also hyrulecastle slots ✓ (6.6–9.4s). Chunk-size warning only (rapier 2,102 kB / libp2p 925 kB / three 699 kB). |
| Unit tests | ✅ PASS | **380/380** (9 files) hyrulecastle slot `qa-e788-build`, 2.23s: constants 193, netClient 106, ipfsSeed 28, protocol 14, combat 11, peerId 8, bitswapProbe 7, maze 7, remoteWorld 6. |
| FPS probe (human perf gate) | ✅ PASS | hyrulecastle RTX 2060 both viewports: `{"n":480,"medianMs":16.7,"fps":59.9,"p95Ms":16.8,"renderer":"ANGLE (NVIDIA … RTX 2060 …)","dpr":1.5}` @1280×720 and p95 16.7ms @390×844 driving — meets ≥55 FPS median / p95 ≤20ms. |
| Smoke E2E + visuals | ✅ PASS | hyrulecastle slot `qa-e788-visual`: smoke 1/1 (33.8s, mouse-slew 180° in 919ms, zero real page errors). `latest-e788822.png` top ERROR pill is smoke's deliberate BUG-34 injection, not a live fault. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `latest-e788822.png` + `juice-*-e788822.png` + xhost pair (all eyeballed): 45° iso overview, white grid floor, slim pale-grey rounded flat-top walls, blue toy tank w/ charcoal tread pods, circular minimap, compact HUD. **New camera-derived sun confirmed: wall+tank shadows fall screen-right/down** (high-left sun, PCFSoft) matching ref. Nits: grid coarser/graph-paper vs ref fine diamond tiles; tank reads paler/smaller at spawn zoom, domed cupola flat from above, barrel thin; **5 road wheels/side not discernible at spawn zoom**; HUD denser than ref (required P2P/IPFS diagnostics); **instanced tread trail not visible in `juice-accel-e788822.png`** (idle/accel stills near-identical — trail proven only numerically; needs driven-path screenshot). |
| Mobile (390×844 + landscape + rotate + floating sticks) | ✅ PASS | hyrulecastle `mobile-touch.spec.ts` **30/30** (twin stacks incl. 32.4s twin-stick, 58.9s arbitrary-heading, floating origins, rotate, 11-player scoreboard, kill-feed burst, net-error + BUG-34 hint pills). Zero errors. `mobile-e788822.png`: DRIVE/AIM/FIRE non-overlapping at rest, crowded, tank tiny. |
| Combat loop (hit→kill→respawn) | ✅ PASS (flaky under load) | hyrulecastle: batch run ✘ once (`data-kills` poll 1≥2, 10s timeout @`combat-loop.spec.ts:310`, under parallel slots); **clean solo re-runs PASS twice** (23.2s, 23.5s/25.4s). Classified load flake, not a regression — builder may widen slewing tolerance under load. |
| Infinite maze | ✅ PASS | Maze unit tests in the 380; deterministic shared-seed; identical wall layout around spawn in both xhost screenshots (same L-corridor/obstacles both hosts). Long-drive soak not run. |
| Minimap / radar | ✅ PASS | Disc + walls + heading + blips visible in spawn/mobile/xhost screenshots. Contrast nit only. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Gateway `:8181` 200, HTTPS `:8452` 200, in-CID `bootstrap.json` present (BUG-13 leg PASS). Castle cross-host peer `fetched 34` via Helia; `:8451` advertises `commit=e788822` + this CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` **PASS** (21.3s): peer B adopts blocks from A over Bitswap, A `blocksServed>0`. |
| Same-host P2P (local relay) — BUG-33 | ✅ PASS (held) | hyrulecastle `p2p.spec.ts` **1 passed (1.0m)**: online +3.3s both, mesh/roster agreement, generic-fire +5.3s, remote-hit (`alignErr=0.058 aimedShells=1`, B "💥 Hit by Alpha!", latch `base=1 seen=true now=2`), **direct-webrtc upgrade vs local test relay** (`webrtc direct +61.4s`), zero-error gate. |
| Same-host P2P (prod Kubo, http origin) — **GAP-1 / BUG-35** | ❌ **FAIL (host-blocked)** | Mesh PASS (`online:1:wss remote=1` both) but upgrade leg timed out 120s: `neither peer upgraded to direct webrtc through prod Kubo (GAP-1)` + `hop=no` ×3 each. Kubo `/stop`-only live-probed. Cross-fire leg never reached. |
| Same-host P2P (prod Kubo, HTTPS origin) — BUG-36 re-contract | ✅ PASS | hyrulecastle `prod-kubo.spec.ts:115` **PASS (2.6s)** secure-transport (WT-or-WSS) + mesh `remote=1` both + zero Mixed-Content. WT host-dead trace retained via `wtHealth`. |
| `:8453` WSS-only bootstrap | ✅ PASS | **PASS (1.4s)** hyrulecastle. |
| No-WebTransport (Safari-class) start | ✅ PASS | Safari-class http **PASS (1.4s)**, Safari-class HTTPS **PASS (1.1s)** (new `76cb8be` non-circuit WT-underlay gate), real **WebKit PASS (2.8s)** (`webTransport:"undefined"`, online via wss, zero `UnsupportedListenAddressesError`) — all hyrulecastle. |
| BUG-13 in-CID `bootstrap.json` (zero console errors) | ✅ PASS | **PASS (1.2s)** hyrulecastle. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ **PASS** | Simultaneous pair on pinned CID via `https://skyloft.tailb6874b.ts.net:8452/ipfs/…/`, both held W 2.5s: castle (`QACastle788`, hyrulecastle RTX 2060) `online:1:wss:…:1:1:1:1:0:34 remote=1 fetched 34`, lists `QASky788`; sky (`QASky788`, skyloft flock) `online:1:wss:…:1:1:1:0:0:0 remote=1`, lists `QACastle788`; **zero errors both**; `errors: []` both. Screenshots `xhost-castle-e788822.png` / `xhost-sky-e788822.png`. Both ride relay (`hop=no ×2–3`) — state sync unaffected. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn-area wall layout in both xhost screenshots. |
| Maintainability audit | ✅ PASS w/ standing nit | No `patch-package`/overrides/forks/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@helia/bitswap 4.0.22`). New gates (`httpsOnlineTransport`, `isDirectUpgradeAddr`, `relayAdvertisesHop`, `startDiagnosticsLine`) are pure, unit-pinned (106 netClient tests), upstream-truth based — the right pattern. Standing nit unchanged: private `_updateSentStats` tap in `ipfsSeed.ts:119-139` (feature-detected, fail-open, unit-tested; doc wording mismatch vs `constants.ts:2337` minor). No brittle hand-rolled protocol code introduced. |

## Defects (exact repro, prioritized)

### BUG-35 (P1, host-blocked, carried) — prod Kubo `/hop` absent; GAP-1 direct-WebRTC upgrade dead
```bash
TANK2TANK_SLOT=qa-e788-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# ✘ 1 failed (2.0m): neither peer upgraded to direct webrtc through prod Kubo (GAP-1) — timed out after 120000ms.
# A/B online:1:wss remote=1 both; upgrade = "[netClient] upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no" ×3 each
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c "import sys,json;print(json.load(sys.stdin)['Protocols'])"
# […, '/libp2p/circuit/relay/0.2.0/stop', …]   ← no /hop (18 protocols, live this audit)
```
New trace now self-classifies in one run: cross-host peers logged `start listens=3 bareCircuit=1 specificCircuit=1 wssCircuit=yes dialOnly=no` (client correct) + `hop=no` (host cannot grant reservations/DCUtR signaling). **Fix is host-side** (Human Requests): AutoNAT `Public` or dedicated public relay. Acceptance unchanged: GAP-1 green twice consecutively + Safari/WebKit legs still green. Builder guard worth keeping: identify-gated first reservation so early failures cannot poison hop-capable relays in the cuckoo filter.

### BUG-36 (closed) — HTTPS-origin WT dead host-side; leg honestly re-contracted
```bash
TANK2TANK_SLOT=qa-e788-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/prod-kubo.spec.ts -g "HTTPS-origin browsers" --reporter=list'
# ✓ PASS (2.6s) — online via secure transport (wss), remote=1 both, wtHealth trace retained for visibility
```
Residual is host-only: skyloft `udp/4001` inbound dead (VCN) — see Human Requests. No client action; do not re-tighten the predicate to literal `webtransport` until WT actually answers.

### Visual nits (P3, not blockers)
1. **Tread trail invisible in stills:** `juice-accel-e788822.png` trailing the blue tank shows no tread marks vs ref's faint tracks; idle/accel frames near-identical. Needs a dedicated driven-path screenshot (or stronger/longer-lived trail) to eyeball-prove `47339ad`.
2. **Tank/wheels at spawn zoom:** saturated `#0b6fd4` hull reads pale sky-blue overhead; cupola flat; **5 road wheels/side + hollow muzzle not discernible** at default framing (dark pods visible). A closer spawn framing or larger wheels would match ref readability.
3. **Grid:** coarser square graph-paper vs ref fine diamond tiles. **HUD:** denser than ref's two badges (required diagnostics; `latest.png` also carries injected error banner — not a clean beauty shot).

### Flake note (test robustness, P3)
`combat-loop.spec.ts:310` second-kill poll (10s) flaked once under parallel hyrulecastle load (batch 33/34), passed solo twice. Consider load-aware timeout or gated slewing retry; not a product defect.

### Standing nit (not a defect) — `ipfsSeed.ts` private-API tap
`_updateSentStats` wrap (`ipfsSeed.ts:119-139,258`) feature-detects and fails open; unit-tested (`ipfsSeed.test.ts:302-332`). Risk bounded to silent `blocksServed=0` telemetry loss on upstream rename. Fix the minor doc mismatch (`constants.ts:2337` "attempted incl. errors" vs `ipfsSeed.ts` "after successful write") opportunistically.

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host, human-owned — builder just re-proves):** once `/hop` registers, re-run GAP-1 twice; keep the `hop=no` early-bail (no re-dial poisoning). No client change substitutes for hop.
2. **P3 visual proof:** driven-path screenshot proving tread trail + closer tank framing for wheels/cupola readability; optional finer diamond grid. Acceptance: screenshot eyeballed vs `arena-view.jpg` in `MEMORY.md`.
3. **P3 test robustness:** combat-loop load tolerance (see flake note); opportunistic `ipfsSeed` doc-wording fix.
4. **Keep:** BUG-36 re-contract + `wtHealth` trace, Safari residual gate (`76cb8be`) + trio/WebKit proof, hop self-classification (`b719fd1`/`f690f98`), BUG-33 repair, Bitswap seeding proof, camera-derived sun (shadows now screen-right/down like ref), bullnose walls, instanced trail (pending visual proof above), zero-alloc juice/perf work (FPS gate holds), and the cross-host method (re-proven this run on the pinned CID).

## Human Requests
- **BUG-35 host action (blocks GAP-1 only; playability unaffected):** skyloft Kubo must advertise `/libp2p/circuit/relay/0.2.0/hop`. go-libp2p registers hop only when AutoNAT reachability is `Public`; this Kubo is `Private/Unknown` behind Oracle VCN NAT despite `Swarm.RelayService.Enabled=true`. Options: (a) make AutoNAT dial-back succeed (reachable public addrs + VCN/NAT config), (b) run a dedicated public relay peer in the same swarm, or (c) accept relay-only prod play and retire/skip the GAP-1 leg explicitly. QA made **no** NixOS changes; snippet ownership sits with the host owner. Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot (prod mesh + cross-host depend on it; topics live during this audit).
- **BUG-36 host residual (non-blocking):** skyloft `udp/4001` WebTransport inbound appears dead at the VCN (dials fail `QUIC_TLS_CERTIFICATE_UNKNOWN`/`Opening handshake failed` on ip4+ip6 for all certhash combos; `:8453` WSS carries players meanwhile). If WT is wanted back, open/verify UDP 4001 inbound on the VCN security list; until then WSS-via-Serve is the working secure transport and certhash rotation is moot. No client change needed.
- Runner note (not NixOS): no deps-cache wipe observed this audit across 5 slots — prior harness nit appears mitigated; keep watching.
