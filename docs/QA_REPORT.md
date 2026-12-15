# QA Report — Tank2Tank @ `b413b85`

- **Tested Commit:** `b413b850ccc0adc819824264b2de497e6f27e916` — `fix(L0#29953723): extract deferred late-start selector — hop=yes specifics pass the underlay gate`. Branch `t3/a709d9e2`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-a709d9e2-fa77ca7f8f68a544` (protected via `/tmp/tank2tank-qa-wt.txt`, first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-b413-visual`, `qa-b413-xhost`, `qa-b413-xhost2`, `qa-b413-smoke2`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at audit start; load later rose to ~15 under concurrent builder/QA lanes (see BUG-QAB413-3).
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `b413b85`, CID `bafybeidqycxefvl5kpbrzqttmdtgd5w4ziw6lwpx2h7tex3pw3z6lttmnm`. `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeidqycx...ttmnm` → **OK**; `node scripts/verify-published.mjs --url https://skyloft.tailb6874b.ts.net:8451/bootstrap.json --commit b413b85` → **OK**. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`; gateways `:8181/ipfs/<CID>/` and `:8452/ipfs/<CID>/` HTTP 200.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up never referenced).
- **Screenshots (committed):** `latest-b413b85.png` (smoke failure-hook frame on hyrulecastle: blue tank in maze, white diamond grid, cream rounded walls, circular radar, pill HUD, HP/reload), `fps-b413b85.png` + `fps-b413b85-mobile.png` (fps-probe frames).

## Verdict: **PARTIAL**

Build/lint/unit (536), combat, desktop FPS, IPFS fetch/pin/publish, same-host local-relay P2P incl. `hop=yes` late-start, prod-Kubo Bitswap seeding (gateway cut, `blocksServed>0`), Safari-family WSS legs, and real cross-host `skyloft`↔`hyrulecastle` roster sync are green. Blockers: (1) `smoke.spec.ts` fails at the tread-trail leg before ever reaching the respawn-heading assert, so the BUG-QAD0-1 `getHullYaw` fix in this delta is **code-correct but E2E-unverified** at `b413b85`; (2) prod-Kubo direct-WebRTC leg fails `host-no-hop` — skyloft Kubo advertises no `/hop` (AutoNAT Private), so neither browser upgrades to direct `webrtc` through prod Kubo under `REQUIRE_HOP=1`; (3) mobile FPS misses directive target. Delta vs prior audit `2a633d5`: `getHullYaw` now reads Rapier body via new pure `hullYawFromQuaternion` (`Tank.tsx`, `constants.ts`) — the exact fix site prior QA prescribed; `deferredSpecificListenAddrs()` extracts the late-start selector with canonical relay match + `isCircuitListenUnderlayDialable` per addr (`netClient.ts:1430+`), unit-pinned https×WT matrix.

### vs prior audit (`2a633d5` PARTIAL)
- Unit 530→**536** (+6). Build/lint clean; chunk-size warnings only.
- Publish hygiene **holds**: live bootstrap == tested commit/CID, both verifiers OK.
- Prior P1 (respawn heading, batch FAIL/solo PASS) → code fix landed, but smoke now fails **earlier** at tread-trail (BUG-QAB413-1) so heading leg is unreachable in this run; solo rerun timed out on webServer under load ~15 (BUG-QAB413-3). Not a heading regression — an unverified fix + a new/earlier smoke failure.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa-b413-visual`: `tsc -b && vite build` ✓ 1760 modules 18.94s, `eslint .` clean. (Runner devshell-fast; skyloft `nix develop` npm ci also done locally for cross-host sky leg.) |
| Unit tests | ✅ PASS | **536/536** (11 files) hyrulecastle `qa-b413-visual`. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-b413b85.png` vs ref: elevated-iso white diamond-grid floor, rounded cream/light-grey maze walls, soft shadows, saturated-blue rounded tank (charcoal treads, pale wheels, turret), circular radar, pill HUD. Nit P3: walls cream/chunkier than ref slim grey slabs; HUD denser (required diagnostics — accepted). Zero console/page errors in smoke frame's session up to failure point. |
| Infinite maze | ✅ PASS | Maze unit tests in the 536; identical spawn geometry across cross-host legs. |
| Minimap / radar | ✅ PASS | Circular radar with walls + heading visible in committed frames. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS (hit→kill→respawn vs dummy), hyrulecastle `qa-b413-visual`. |
| Smoke (tread-trail + respawn heading) | ❌ FAIL (P1) | `smoke.spec.ts:376`: `tread trail never dropped fresh marks while driving (count stuck at 8)`, 15s poll. Respawn-heading assert (~:731) never reached → **no headingErr**. Solo rerun `qa-b413-smoke2`: webServer 60s timeout under load ~15. See BUG-QAB413-1/3. |
| Performance (FPS) | ⚠️ PARTIAL | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS as test, but numbers miss directive: desktop `{medianMs:16.7,fps:59.9,p95Ms:33.4,dpr:1.5}`, **390×844 `{medianMs:33.3,fps:30.0,p95Ms:50.1,dpr:1.25}`**, renderer `ANGLE (NVIDIA … RTX 2060 …)`. See BUG-QAB413-2. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **30/30** in `qa-b413-p2p` leg 1 (31 passed combined with p2p.spec.ts) on hyrulecastle. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeidqycx...ttmnm/` and `:8181` HTTP 200; both cross-host legs joined there; `verify-pin` + `verify-published` OK. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS strict (`qa-b413-p2p` leg 2): B seeded from A with gateway `/ipfs/**` aborted, `abortedBlocks>0`, A `blocksServed>0` asserted (no numeric value printed on success path), zero errors. Cross-host: sky pill fetched rising counts to **50**. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (`qa-b413-p2p` leg 1): both-online +7.1s, mesh+roster+BUG-28 +8.1s, generic-fire +10.9s, remote-hit +23.1s, direct `webrtc`, `hop=yes` late-start exactly-once +33.2s — the `b413b85` deferred-selector delta proven against local relay. |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL: 10/11 PASS, direct-WebRTC hop leg FAIL | `prod-kubo.spec.ts`+bitswap: **10 passed, 1 failed** with `REQUIRE_KUBO=1 REQUIRE_HOP=1`. PASS: Bitswap seeding, HTTPS mesh, WSS-only `:8453`, Safari-class, RTC-less, WebKit, Safari<16, hung-IDB. ❌ `two browsers mesh through real skyloft Kubo` verdict `host-no-hop` after 120s: Kubo identify shows **no `/libp2p/circuit/relay/0.2.0/hop`** (AutoNAT Private); both peers stuck `upgrade waiting for relay reservation … hop=no`. Mesh held (remote=5/3) but no direct `webrtc` upgrade through prod Kubo. See BUG-QAB413-4. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (symmetric in overlap) | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID, names `QACastleB413`/`QASkyB413`, 150s hold: castle rostered sky **+13.4s**, held rostered=true through +148.9s, `errors=0` (FINAL false only after sky window-skew); sky rostered castle **+20.6s**, held to +154s FINAL rostered=true, fetched 50 blocks, `errors=0`. Both via Kubo `webtransport` bootstrap. (First attempt's sky leg died `ERR_MODULE_NOT_FOUND @playwright/test` — no local `node_modules`; fixed with local `npm ci`, rerun clean. See nit.) |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry both legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`). `FaultTolerance.NO_FATAL` on both `createLibp2p` calls. `deferredSpecificListenAddrs` is a bounded pure selector reusing the existing underlay gate — correct pattern, not a js-libp2p patch. Shims (AggregateError/AbortSignal.reason) remain capability-gated no-ops on default browsers. Nit: cross-host sky leg needs `npm ci` first (undocumented in probe header). |

Sub-agent evidence: [QA b41383 visual/build probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A3f273ac7-9fad-421e-ad1f-b09173b31aef%3Adelegate-task%3A6efc0091-784e-4848-88bf-8329723ceffb) (smoke tread fail, FPS); [QA b413 p2p prod probe](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A3f273ac7-9fad-421e-ad1f-b09173b31aef%3Adelegate-task%3Abde26db8-db13-4e63-96eb-818f68159a0e) (41/42: p2p+mobile 31/31, prod 10/11, `host-no-hop` fail, Bitswap PASS).

## Defects (exact repro, prioritized)

### BUG-QAB413-1 (P1) — smoke tread-trail leg: fresh marks never drop, heading leg unreachable
```bash
TANK2TANK_SLOT=qa-b413-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npm run lint && npm run test -- --run && \
           npx playwright test tests/smoke.spec.ts tests/fps-probe.spec.ts tests/combat-loop.spec.ts'
# → build/lint/unit(536)/combat/fps PASS; smoke ❌ at smoke.spec.ts:376
#   "tread trail never dropped fresh marks while driving (count stuck at 8)" (15s poll)
#   Respawn-heading assert (~:731-740) never reached; no headingErr emitted.
```
Note `latest-b413b85.png` (failure hook) visibly shows faint tread marks behind the tank, so the trail renders at least sometimes — suspect drop-gating (speed/distance threshold, juice-group pose vs body, or instanced-count surface lagging under load), not a missing trail. Fix: instrument `__tank2tankTreadInstances` drop condition against body speed/position; require smoke batch×2 + solo×2 on hyrulecastle **and** reach the heading assert. Do not loosen either assert.

### BUG-QAB413-2 (P2) — mobile FPS 30.0 / p95 50.1ms misses 55fps target
Desktop median is fine (59.9fps) but p95 33.4ms already exceeds the ≤20ms budget; 390×844 is 30.0fps, p95 50.1ms, DPR 1.25 on RTX 2060. Per directive B: adaptive DPR step-down, shadow-map caching, instanced walls/wheels, no per-frame React state. Negative control: stash perf fix → FPS drops.

### BUG-QAB413-3 (P2, infra) — hyrulecastle saturation breaks solo reruns
Solo smoke rerun (`qa-b413-smoke2`) timed out waiting 60s for webServer while host load was ~15.9 (concurrent Lane-0/Lane-1/QA slots). Heading + prod-Kubo legs must be re-run in isolated slots / off-peak to be trustworthy; do not claim PASS from a load-timeout.

### BUG-QAB413-4 (P1, host config) — prod Kubo has no relay `/hop`: direct WebRTC upgrade through prod Kubo fails `host-no-hop`
```bash
TANK2TANK_SLOT=qa-b413-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh bash -c \
 'npm run build && npx playwright test tests/p2p.spec.ts tests/mobile-touch.spec.ts && \
  TANK2TANK_REQUIRE_KUBO=1 TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts tests/prod-kubo-bitswap.spec.ts'
# Leg1 31/31 PASS (local hop=yes +33.2s, webrtc direct). Leg2 10/11: bitswap+Safari PASS;
# prod-kubo.spec.ts:34 FAIL host-no-hop 120s — no /libp2p/circuit/relay/0.2.0/hop (AutoNAT Private),
# both peers hop=no awaiting reservation; mesh held but no direct webrtc via prod Kubo.
```
This is skyloft Kubo host config (AutoNAT/relay), not app code — local-relay hop leg proves the `b413b85` selector. Fix on host: restore Kubo AutoNAT public + Circuit Relay v2 hop advertisement, re-probe `ipfs id`, then rerun strict leg. Record exact NixOS snippet in MEMORY/humanRequests; do not edit `/home/yeshey/.setup` from builder lanes.

### Nit (P3 tooling)
`scripts/cross-host-probe.mjs` header doesn't state the skyloft leg needs a prior `npm ci` (fails `ERR_MODULE_NOT_FOUND @playwright/test` otherwise) — one-line doc fix for Lane 0.

## Prioritized Fixes for the Builder
1. **BUG-QAB413-1 (P1, blocks PASS):** tread-trail drop gating; proof = smoke reaches + passes heading assert, solo×2 + batch×2 on quiet hyrulecastle.
2. **BUG-QAB413-4 (P1, host):** restore skyloft Kubo `/hop` (AutoNAT public) so prod-Kubo direct-WebRTC strict leg passes; rerun `prod-kubo.spec.ts` with `REQUIRE_HOP=1`.
3. **BUG-QAB413-2 (P2):** mobile/desktop p95 perf slice with before/after FPS numbers in MEMORY.md.
4. **Keep (regression-guard):** `getHullYaw` from Rapier body; `deferredSpecificListenAddrs` underlay gate; `FaultTolerance.NO_FATAL`; publish gate (`verify-published` == `b413b85` — keep); symmetric cross-host overlap judging.

## Human Requests
- **Lane 1:** fix BUG-QAB413-1 tread gating; then verify heading fix E2E (unreachable this audit). No code change in heading path itself — it is already the prescribed fix.
- **Lane 0:** re-run/complete pending prod-Kubo + Bitswap strict legs for `b413b85` and publish counts; one-line `npm ci` note in `cross-host-probe.mjs` header.
- **Scheduling:** run heading/prod proof legs when hyrulecastle load < ~4 (isolated slots); load ~15 invalidates webServer/timing legs.
- **Kubo watcher / host fix (P1):** skyloft Kubo currently AutoNAT Private with no `/hop` — restore public AutoNAT + relay hop advertisement, re-probe `ipfs id`, rerun strict prod leg. Until then `crossHostVerified` relies on webtransport bootstrap mesh, not prod direct-webrtc upgrade.
