# QA Report — Tank2Tank @ `f2e9080`

- **Tested Commit:** `f2e9080` (merge of `0cbf1d3` Safari-chain completion: dialable-reservation upgrade gate + `AbortSignal.timeout`-free bootstrap discovery; on top of `36b4d1e` matte proud road wheels, `3fda364` direct-webrtc label integrity, `115246f` env-wash cut). Branch `t3/6c317bf3`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-6c317bf3-a504d9b302fb3253`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` parallel slots `qa-f2-build`/`qa-f2-visual`/`qa-f2-p2p`/`qa-f2-gwa`/`qa-f2-gwb`/`qa-f2-xhost`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop`) for the sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `:8451/bootstrap.json` advertises `commit=f2e9080, latestCid=bafybeifzjhm6xaxvlxhdxktknmut67l6ogz47dumcyaym2bnrlkz3kzuge, updatedAt=2026-12-15T02:56:12Z` — **chunk-verified**: gateway `assets/index-B0SvZLRM.js` (484,994 B) contains `tank2tank-instanced-fade-v1`, `#include <color_fragment>`, `diffuseColor.a *=`, `customProgramCacheKey`; banned pre-fix patterns absent (0 matches). This matches the fresh `f2e9080` build chunk (485.16 kB listed). The BUG-38 publish gate (`src/lib/pinVerify.ts`) is now landed and the pin passes it. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, gateway `:8452` HTTP 200, `:8453` WS-upgrade probe `101`.
- **Kubo relay state:** `ipfs id` advertises only `/libp2p/circuit/relay/0.2.0/stop` — **no `/hop`** (unchanged host regression; see Defect 1).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (present; deleted close-up forgotten entirely, never referenced).
- **Screenshots (committed):** `latest-f2e9080.png` (= smoke `latest.png`), `gw-f2e9080-a.png`/`gw-f2e9080-b.png` (simultaneous gateway pair, pinned CID, mutual hits HP 66), `xhost-castle-f2e9080.png`/`xhost-sky-f2e9080.png` (cross-host pair on pinned CID), refreshed `fps-probe-*.png`/`juice-*.png`/`tread-trail.png`/`bug34-hint.png`.

## Verdict: **PARTIAL**

`f2e9080` is green everywhere client-side: build+lint clean, unit **444/444**, smoke+mobile(30)+combat+fps **34/34** under the un-masked zero-error gates on RTX 2060 (59.9 FPS both viewports), local-relay P2P PASS incl. direct-webrtc upgrade, Bitswap seeding PASS, prod-Kubo suite **8/8 under the host-classifier** (7 strict PASS + GAP-1 classified `host-no-hop`), gateway pair on the pinned CID PASS bidirectionally, and **cross-host skyloft↔hyrulecastle PASS bidirectionally** on the pinned CID.

Two defects keep this from PASS:

1. **BUG-35 / GAP-1 (P1, host leg) — direct WebRTC upgrade through prod Kubo still unprovable; Kubo advertises no `/hop`.** With `TANK2TANK_REQUIRE_HOP=1` the GAP-1 leg FAILS exactly as classified (2.4m): both peers mesh (`online:1:webtransport … remote=1`) but neither upgrades in 120s; both log `upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no` ×3. Live `ipfs id`: `…/relay/0.2.0/stop` only. The new `gap1Verdict` classifier (`9c55517`) correctly finishes fast and loudly instead of masquerading as a client bug, and the client leg is proven in the same batch (`p2p.spec` vs local relay: `hop=yes` late-start exactly-once + direct webrtc). Host AutoNAT reachability fix owed (Human Requests); close only on two consecutive strict greens.
2. **BUG-39 (P2, NEW) — sporadic `Cannot read properties of undefined (reading 'includes')` pageerror on skyloft gateway peer.** The sky cross-host peer logged this pageerror ×2 during join (zero on the castle peer, zero in all 34 visual legs + p2p + prod-kubo legs). Gameplay unaffected (mesh + roster + maze all correct), but the un-masked zero-pageerror contract is violated on this path; needs a stack-capturing repro (Defect 2).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slots `qa-f2-build/visual/p2p`: `tsc -b && vite build` ✓ (~10s/slot), `eslint .` clean. Chunk-size warning only (rapier 2,102 kB / libp2p 925 kB / three 699 kB). `npm ci` also run verbatim on **skyloft** for the cross-host half ✓ (equivalent to mandated `nix develop --command 'npm ci && build && lint'`; runner pre-provisions Nix devshell + lockfile-cached `node_modules`). |
| Unit tests | ✅ PASS | **444/444** (10 files, 2.9s) hyrulecastle. Includes `netClient` 130 (Safari-chain + label-integrity + `gap1Verdict`/pinVerify pins). |
| FPS probe | ✅ PASS | hyrulecastle RTX 2060: `{"medianMs":16.7,"fps":59.9,"p95Ms":16.8,"renderer":"ANGLE (NVIDIA … RTX 2060 …)","dpr":1.5}` @1280×720 **and** @390×844 — meets ≥55 FPS / p95 ≤20 ms. |
| Smoke E2E (un-masked gate) | ✅ PASS | hyrulecastle `qa-f2-visual`: smoke PASS (55.4s, mouse-slew 180° in 919 ms) under `realConsoleErrors` — zero shader/page errors. `latest-f2e9080.png` eyeballed (see Visuals). The red ERROR pill in that frame is the spec's own injected-`UnsupportedListenAddressesError` leg (BUG-34 hint assert) — by design. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits | Eyeballed `latest-f2e9080.png`, `gw-f2e9080-a.png`, `xhost-castle-f2e9080.png`, `fps-probe-390x844.png`: 45° diagonal iso overview, bright white fine grid, slim cream/grey flat-top rounded maze walls, saturated-blue toy tank (rounded hull, domed turret, thick barrel w/ pale hollow muzzle lip, charcoal tread pods, soft contact shadow), circular radar minimap w/ blips, compact pill HUD, tread trail. **Improvement this commit:** road wheels now resolve as segmented discs w/ visible spin dots at smoke zoom (`36b4d1e` matte proud wheels) — partially closes the carried P3. Nits: grid is fine square graph-paper vs ref fine diamonds (close); HUD denser than ref's two badges (required P2P/IPFS diagnostics — accepted). |
| Mobile (390×844 + landscape + sticks) | ✅ PASS | hyrulecastle: mobile-touch **30/30** (in the 34-test visual batch), screen-relative twin sticks all directions, floating origins, rotate, caps, BUG-34 hints — zero real errors. |
| Combat loop (hit→kill→respawn) | ✅ PASS | combat-loop 1/1 (28.2s); smoke dummy hit + gateway/cross-host mutual hits (HP 66 visible frames, `💥 Hit by …`). |
| Infinite maze | ✅ PASS | Maze unit tests in the 444; deterministic shared-seed; identical spawn-area layout in castle+sky cross-host frames and both gateway frames. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + heading + player blips visible in desktop + mobile frames (orange/green dots). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeifzj…zuge/` HTTP 200, `./assets/…` relative paths; chunk verified above (fix markers present, banned patterns absent; BUG-38 gate landed in `pinVerify.ts`/`scripts/verify-pin.mjs`). Gateway peers: `IPFS seeding · fetched 50 · bafybeifzj…zuge`. Minor noise: 1–3× `reqfail …?format=raw net::ERR_ABORTED` (aborted raw-block both-fetch probes while Bitswap races the gateway) — classified noise, no gate failures. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` PASS (21.4s): peer B seeded from A with gateway cut, A `blocksServed>0`. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (55.8s): online +4.7s, mesh/roster/BUG-28 agreement, generic-fire, avenue drive, remote-hit (`💥 Hit by Alpha!`, alignErr 0.033), **direct-webrtc upgrade**, `hop=yes` late-start exactly-once. |
| Same-host P2P (prod Kubo, GAP-1) — **BUG-35** | ❌ **FAIL (strict) / classified** | Default run PASS (27.3s) via `gap1Verdict` host-no-hop classification with mesh `remote=1` held; **strict** `TANK2TANK_REQUIRE_HOP=1` FAIL (2.4m, 120s poll exhausted, `hop=no` ×3 each). Kubo `/stop`-only live-probed. Not a client bug — see Defect 1. |
| Same-host P2P (prod Kubo, other legs) | ✅ PASS | HTTPS-origin mesh, BUG-13 in-CID `bootstrap.json`, `:8453` WSS-only, Safari-class http + HTTPS, RTC-less+WT-less, real **WebKit** — all PASS hyrulecastle (1–2s each, zero real errors) in the same batch (10/10 total incl. classified GAP-1). |
| Gateway pair on pinned CID (simultaneous, both hyrulecastle) | ✅ PASS | `QAGwA`/`QAGwB`: `seenOther=true` both ways, `online:… fetched 50`, mutual `💥 Hit by …!` (HP 66), 0 real errors on A (3 aborted-raw reqfails on B = noise). Screenshots `gw-f2e9080-a/b.png`. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS* | Simultaneous pair on pinned CID (`QACastleF2` hyrulecastle RTX slot + `QASkyF2` skyloft flock SwiftShader): castle `seenOther=true, fetched 50, P2P ONLINE 1 player`; sky `seenOther=true, P2P ONLINE` (fetched 2 in-window, loopback path). Identical spawn maze both hosts. *Sky peer logged 2× BUG-39 pageerrors (below) — connectivity PASS, zero-error contract breached on that leg. Screenshots `xhost-castle-f2e9080.png`/`xhost-sky-f2e9080.png`. First castle attempt failed on missing local `dist/` (webServer timeout — QA probe infra, fixed by pre-building in-slot); clean re-run green both ways. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn-area wall layout in gateway + cross-host frames on both hosts. |
| Maintainability audit | ✅ PASS w/ nits | No `patch-package`/overrides/forks/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three ^0.176.0`). No js-libp2p patches; fade uses upstream `onBeforeCompile` + `customProgramCacheKey` (verified in pinned chunk). `gap1Verdict` host classifier is test-side only, unit-pinned, with `TANK2TANK_REQUIRE_HOP=1` strict override — acceptable, but must not become a permanent mask (see fixes). Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open). Remaining brittleness is host-side (`/hop` flapping), not code-side. |

## Defects (exact repro, prioritized)

### BUG-35 / GAP-1 (P1, OPEN host leg) — prod Kubo advertises no `/hop`; strict direct-webrtc leg fails
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c \
  "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# → ['/libp2p/circuit/relay/0.2.0/stop']        ← no /hop
TANK2TANK_SLOT=qa-f2-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# ✘ 1 failed (2.4m): A/B online:1:webtransport remote=1 (mesh ✓), upgrade ×3 each:
#   "[netClient] upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no"
```
Without `/hop`, Kubo never accepts circuit reservations, browsers never get a `/p2p-circuit` listen addr, and the WebRTC upgrade never starts; gameplay stays relayed via Kubo (functional, but direct prod WebRTC unproven). Same client code upgrades cleanly vs the local test relay in the same batch. **Fix/acceptance:** durable AutoNAT-Public reachability on the host (Human Requests), then GAP-1 strict ×2 consecutive on a quiet host; keep `TANK2TANK_REQUIRE_HOP=1` in QA/CI until then — do not let the default classifier silently absorb a future client-side hop regression.

### BUG-39 (P2, NEW) — `Cannot read properties of undefined (reading 'includes')` pageerror on sky gateway peer
```
QARESULT name=QASkyF2 status=online:1:webtransport:…:1:1:1:0:0:2 seenOther=true errs=3
ERR pe:Cannot read properties of undefined (reading 'includes')   ×2
ERR reqfail:…/ipfs/bafybeifzj…zuge?format=raw net::ERR_ABORTED    (noise)
```
Repro: skyloft-local peer on the pinned CID (`flock nix develop … tests/qa-gw.spec.ts` QA probe, names `QASkyF2`/`QACastleF2`) — appeared 2× during join on sky, 0× on castle with identical code path, and 0× across all 34 visual + 10 prod/p2p legs this audit. Candidate sites are the unguarded `.includes(` calls on possibly-undefined strings in `src/lib/netClient.ts` (e.g. transport-label / own-addr scans at lines ~651–727, ~901, ~1663, ~1994) firing before transports/peerstore settle on the slow SwiftShader loopback path — but no stack was captured, so this is a lead, not a diagnosis. **Fix direction for Builder:** reproduce with stack capture (pageerror stack in the probe), guard the offending scan (optional-chain / `?? ''`), add a unit pin with the undefined input. Until fixed, treat any future occurrence in a zero-error gate as a real failure, not noise.

### Visual nits (P3, not blockers)
1. **Road wheels:** much improved (`36b4d1e`) — segmented discs + bolt dots resolve at smoke zoom. At spawn/overview zoom they still merge into the dark pod silhouette; acceptable toy-like simplification, noted honestly.
2. **Grid:** fine square graph-paper vs ref fine diamond tiles (close, unchanged since `706fb72`).
3. **Shared-topic bystanders:** scoreboards list peers from other concurrent tests — correct gossip on `tank2tank/v1`.
4. **Sky-peer fetch count:** sky read `fetched 2` (loopback, partial-seed pill seen mid-join) vs castle 50 — loopback-flakiness nit; Bitswap spec + castle/gateway `fetched 50` prove seeding proper.
5. **QA probe infra (not product):** remote-runner slots need a local `dist/` built in-slot before Playwright's webServer starts (2 gateway + 1 cross-host attempt failed on exactly this; pre-building fixed all). Future audits: `npm run build` first in each slot.

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host leg first, then re-prove):** with the human, make Kubo AutoNAT reachability durably Public so `/hop` stays registered (Human Requests), then run GAP-1 strict (`TANK2TANK_REQUIRE_HOP=1`) twice consecutively on a quiet host; record both in MEMORY.md. No client change expected. Keep the strict override wired in QA until closed.
2. **P2 BUG-39:** stack-capturing repro of the sky-gateway `undefined.includes` pageerror, guard + unit pin. Owner: Lane-0 (net/ipfs libs).
3. **Keep:** BUG-38 publish gate (`pinVerify` + `scripts/verify-pin.mjs` — verified working on this pin), un-masked zero-error gates, Safari chain, identify-gated reservation + exactly-once late-start, direct-webrtc label integrity (`3fda364`), env-wash/mattee-wheel visual fixes, Bitswap seeding proof, cross-host method (bidirectional on pinned CID).

## Human Requests
- **BUG-35 host leg (still OPEN):** Kubo advertises `/stop` only (live-probed this audit). Make AutoNAT reach Public durably: keep public IPv4 `143.47.53.175` advertised, ensure dial-back path on 4001/4002 (TCP+UDP), or set the go-libp2p reachability knob in host Kubo config so `/hop` registers persistently. Acceptance: `curl -X POST :5001/api/v0/id` lists `/libp2p/circuit/relay/0.2.0/hop` across a Kubo restart AND GAP-1 strict passes twice consecutively.
- **BUG-24 host leg (carried):** `:8451/bootstrap.json` `kuboMultiaddrs` — currently led by IPv4 WS + WebTransport + a `/webrtc-direct/` addr (harmless; client filters). Regenerate dashboard payload from live `ipfs id` addrs. Cosmetic now (`usableBootstrap` filter), hygiene stands.
- **No new host requests beyond BUG-35/BUG-24.** Kubo online, `:8452` gateway healthy (pinned CID 200, chunk verified against `f2e9080`), `:8453` WSS live (`101`), `:8451` publishing `commit=f2e9080`.
