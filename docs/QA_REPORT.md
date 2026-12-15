# QA Report — Tank2Tank @ `d4b101e`

- **Tested Commit:** `d4b101e` (Lane-0 Safari listen-invariant sweep + real-WebKit DEFAULT-bootstrap proof; test/unit-only diff vs `333c111`: `netClient.test.ts` +60, `prod-kubo.spec.ts` WebKit leg). Branch `t3/476df122`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-476df122-d99057e60738450d`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` parallel slots `qa-d4-build`/`qa-d4-visual`/`qa-d4-prod`/`qa-d4-strict`/`qa-d4-retry`/`qa-d4-xcast`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop` + `npm ci`) for sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at audit start.
- **Pinned CID tested:** `bafybeienb6hdbrkkuihx5owd2lsslnnegvu5qcyyukivkh47pg5vlvft7m` — `:8451/bootstrap.json` `commit=d4b101e` at audit start; gateway `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` HTTP 200, `./assets/…` relative. `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeie…ft7m` → **OK** (BUG-37 markers, no banned patterns). **Dashboard advanced during audit** (`d4b101e → 78128f3 → b5c8e6e → fb916e6`); `verify-published --commit d4b101e` then correctly **REFUSED** (live commit ≠ `d4b101e`) — pipeline advancing past the audited commit, not a `d4b101e` defect; next QA must re-verify whatever CID is live then. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Kubo relay state:** `ipfs id` advertises only `/libp2p/circuit/relay/0.2.0/stop` — **no `/hop`** (live-probed this audit; BUG-35/GAP-1 still open, host leg).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshots (committed):** `latest-d4b101e.png` (= smoke `latest.png`; red pill is smoke's injected-`UnsupportedListenAddressesError` BUG-34 leg by design), `xhost-castle-d4b101e.png`/`xhost-sky-d4b101e.png` (cross-host pair on pinned CID), refreshed `fps-probe-1280x720.png`/`fps-probe-390x844.png`/`juice-*.png`/`tread-trail.png`/`bug34-hint.png` (auto-synced back by runner).

## Verdict: **PARTIAL**

`d4b101e` is green everywhere client-side: build+lint clean, unit **466/466**, prod-Kubo suite **9/9** (incl. new real-WebKit DEFAULT-bootstrap leg: WebTransport `undefined`, `listens=2`, online via `:8453` WSS), local-relay P2P PASS incl. direct-webrtc, Bitswap seeding PASS, cross-host skyloft↔hyrulecastle PASS bidirectionally on the pinned CID with zero errors on both legs, visuals faithful (`fps-probe-1280x720.png` clean frame eyeballed).

One carried defect keeps this from PASS — identical to prior audits, host-side only:

1. **BUG-35 / GAP-1 (P1, host leg) — prod Kubo advertises no `/hop`; strict direct-WebRTC leg fails.** Strict `TANK2TANK_REQUIRE_HOP=1` FAILS (2.0m): both peers mesh (`online:1:webtransport … remote=1`) but neither upgrades in 120s; `hop=no` ×3 each. Live `ipfs id`: `…/stop` only. Client leg proven same batch (`p2p.spec` vs local relay: `hop=yes` + direct webrtc). Host AutoNAT fix owed; close only on two consecutive strict greens.

One flake seen (not reproduced isolated): landscape aim-stick width assertion `got 0` in the 34-test batch, PASS in 2.0s isolated retry — P3 test-timing flake lead, not a proven product defect (see Defect 2).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa-d4-build`: `tsc -b && vite build` ✓, `eslint .` clean. Verbatim `nix develop` + `npm ci` PASS on **skyloft** for cross-host half. |
| Unit tests | ✅ PASS | **466/466** (10 files, 2.4s) hyrulecastle — incl. this commit's Safari listen-invariant sweep (caps × protocol × builder, no dead-underlay listen; WT-absent https = `:8453` WSS alone) + 2× `createLibp2p`/`NO_FATAL` source guard. |
| FPS probe | ✅ PASS | hyrulecastle RTX 2060: `{"medianMs":16.7,"fps":59.9,"p95Ms":16.7,"renderer":"ANGLE (NVIDIA … RTX 2060 …)","dpr":1.5}` @1280×720 **and** @390×844 — ≥55 FPS / p95 ≤20 ms. |
| Smoke E2E | ✅ PASS | hyrulecastle `qa-d4-visual`: PASS (38.9s, mouse-slew 180° in 918 ms), zero real errors. `latest-d4b101e.png` red ERROR pill = spec's injected BUG-34 leg by design. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits | Eyeballed clean `fps-probe-1280x720.png`, `xhost-castle-d4b101e.png`, `fps-probe-390x844.png`: elevated iso overview, bright white fine grid floor, slim cream rounded maze walls w/ soft shadows, saturated-blue toy tank (rounded hull, domed turret, parallel barrel w/ hollow muzzle, charcoal tread pods, soft contact shadow), dashed tread trail, circular radar w/ blips, pill HUD. Nits: wheels merge into pod silhouette at overview zoom (P3); HUD denser than ref's two badges (required P2P/IPFS diagnostics — accepted). |
| Mobile (390×844 + landscape) | ✅ PASS (1 flake, see Defect 2) | hyrulecastle: 33/34 in batch incl. screen-relative sticks all directions, floating origins, rotate, caps, BUG-34 hints; the 1 failure PASS isolated (2.0s). `fps-probe-390x844.png`: DRIVE/AIM/FIRE clear of radar/HP/scoreboard. |
| Combat loop | ✅ PASS | combat-loop hit→kill→respawn + smoke dummy hit + p2p remote-hit (`💥 Hit by Alpha!`) in batches. |
| Infinite maze | ✅ PASS | Maze unit tests in the 466; deterministic shared-seed; identical spawn layout in castle+sky cross-host frames. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + heading + blips, desktop + mobile frames; landscape aim stick clear of radar (isolated PASS). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeie…ft7m/` 200; cross-host castle pill `IPFS seeding · served 0 · fetched 50 · bafybeie…ft7m`; `verify-pin` OK on CID. Noise: 1 `?format=raw` aborted reqfail on castle leg — classified noise. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` PASS (21.3s): peer B seeded from A with gateway cut, A `blocksServed>0`. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (1.2m): online +3.8s, mesh/roster/BUG-28 agreement, generic-fire, avenue drive, remote-hit, **direct-webrtc upgrade**, `hop=yes` late-start exactly-once. |
| Same-host P2P (prod Kubo, GAP-1) — **BUG-35** | ❌ **FAIL (strict) / classified** | Default PASS (2.7s) via `gap1Verdict` classification, mesh held; **strict** `TANK2TANK_REQUIRE_HOP=1` FAIL (2.0m, 120s poll, `hop=no` ×3 each, `online:1:webtransport remote=1`). Kubo `/stop`-only live-probed. Not a client bug — Defect 1. |
| Same-host P2P (prod Kubo, other legs) | ✅ PASS | HTTPS mesh, BUG-13 in-CID `bootstrap.json`, `:8453` WSS-only, Safari-class (WT-less) http+HTTPS, RTC-less+WT-less, **real WebKit on WT-first DEFAULT bootstrap (`listens=2`, WT `undefined`)**, Safari<16 surface — all PASS hyrulecastle (1.1–3.0s each, zero real errors) in `qa-d4-prod` batch (11/11 incl. p2p+bitswap). WebKit leg is this commit's headline and is green. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (`QACastleD4` hyrulecastle RTX slot + `QASkyD4` skyloft flock SwiftShader, both `qa-xhost-probe.mjs`): castle `seenOther=true, fetched 50, online:1:webtransport:…:1:1:1:1:0:50, rem=1`; sky `seenOther=true, online:1:webtransport:…:1:0:1, rem=1` (sky `IPFS idle` — loopback gateway fetch not counted, carried counter nit). **Zero errors both legs** (castle 1 raw-reqfail noise; sky 0). Identical spawn maze both hosts; scoreboard shows both callsigns. Screenshots `xhost-castle/sky-d4b101e.png`. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn wall layout in cross-host frames on both hosts. |
| Maintainability audit | ✅ PASS w/ nits | No `patch-package`/overrides/forks (checked `package.json`); exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three ^0.176.0`). No js-libp2p patches — Safari repairs are capability gating + upstream `FaultTolerance.NO_FATAL` + `AbortSignal` shims (wrap upstream where present), not forks; this commit adds only tests. `gap1Verdict` classifier is test-side, unit-pinned, strict override present — acceptable, must not become permanent mask. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open). Remaining brittleness is host-side (`/hop` absent), not code-side. BUG-39 (`undefined.includes`) closed in `b9bad34` (in history) — no recurrence this audit. |

## Defects (exact repro, prioritized)

### BUG-35 / GAP-1 (P1, OPEN host leg) — prod Kubo advertises no `/hop`; strict direct-webrtc leg fails
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c \
  "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# → ['/libp2p/circuit/relay/0.2.0/stop']        ← no /hop   (live-probed this audit)
TANK2TANK_SLOT=qa-d4-strict /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build >/tmp/b.log 2>&1 && TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# ✘ 1 failed (2.0m): A/B online:1:webtransport remote=1 (mesh ✓), upgrade ×3 each:
#   "[netClient] upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no"
```
Without `/hop`, Kubo never accepts circuit reservations, browsers never get a `/p2p-circuit` listen addr, and the WebRTC upgrade never starts; gameplay stays relayed via Kubo (functional, direct prod WebRTC unproven). Same client code upgrades cleanly vs local relay in same batch. **Fix/acceptance:** durable AutoNAT-Public reachability on host (Human Requests), then GAP-1 strict ×2 consecutive on quiet host; keep `TANK2TANK_REQUIRE_HOP=1` in QA/CI until then.

### Defect 2 (P3, flake lead) — landscape aim-stick width reads 0 once in batch, PASS isolated
```bash
TANK2TANK_SLOT=qa-d4-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build >/tmp/b.log 2>&1 && npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts --reporter=list'
# ✘ 1/34: mobile-touch:2075 landscape aim base must be shrunk 96px (got 0) — spawned!w = 0
TANK2TANK_SLOT=qa-d4-retry /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npx playwright test tests/mobile-touch.spec.ts -g "mid-screen right-half thumb spawns aim stick" --reporter=list'
# ✓ 1 passed (2.0s)
```
Width-0 measurement suggests the probe sampled the aim stick before layout/animation settled under batch load, not a persistent product fault (isolated green, all other stick/HUD legs green in batch). Builder: add a settle/poll for stick size in that spec (or confirm no product race where width is transiently 0); QA will re-run the full batch next audit — a second batch failure promotes this to a real defect.

### Visual / counter nits (P3, not blockers)
1. **Road wheels:** merge into dark pod silhouette at spawn/overview zoom; resolve when driving close. Acceptable toy simplification vs reference.
2. **Sky-peer IPFS counter:** sky cross-host leg reads `IPFS idle` (loopback gateway path) vs castle `fetched 50` — counter nit; Bitswap spec proves seeding proper.
3. **HUD density:** denser than ref's two badges (required P2P/IPFS diagnostics + scoreboard) — accepted, not a defect.
4. **QA probe infra (not product):** (a) remote slots need in-slot `npm run build` before Playwright webServer; (b) ad-hoc probe scripts must live in the worktree root (not `/tmp`) for `@playwright/test` resolution on both hosts — first cross-host attempt failed `ERR_MODULE_NOT_FOUND` from `/tmp`, fixed by worktree-root probe; (c) skyloft-local Playwright needs `npm ci` in worktree first.

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host leg first, then re-prove):** with the human, make Kubo AutoNAT reachability durably Public so `/hop` stays registered (Human Requests), then GAP-1 strict ×2 consecutively; record in MEMORY.md. No client change expected. Keep strict override wired until closed.
2. **P3 Defect 2:** settle/poll the aim-stick width measurement in `mobile-touch.spec.ts:2075` (or rule out a product transient-0 race); next QA batch re-run decides promotion.
3. **Keep:** Safari listen-invariant chain + real-WebKit DEFAULT-bootstrap proof (this commit, green), BUG-38 publish gates (`verify-pin` OK on `d4b101e` CID; `verify-published` correctly refused stale commit after dashboard advanced), un-masked zero-error gates, Bitswap seeding proof, cross-host method.

## Human Requests
- **BUG-35 host leg (still OPEN):** Kubo advertises `/stop` only (live-probed this audit on `12D3KooWE22D…`). Make AutoNAT reach Public durably: keep public IPv4 `143.47.53.175` advertised, ensure dial-back path on 4001/4002 (TCP+UDP), or set go-libp2p reachability knob in host Kubo config so `/hop` registers persistently. Acceptance: `curl -X POST :5001/api/v0/id` lists `/libp2p/circuit/relay/0.2.0/hop` across a Kubo restart AND GAP-1 strict passes twice consecutively.
- **BUG-24 host leg (carried):** `:8451/bootstrap.json` `kuboMultiaddrs` — currently led by IPv4 WS + WebTransport + a `/webrtc-direct/` addr (harmless; client filters). Regenerate dashboard payload from live `ipfs id` addrs. Cosmetic now, hygiene stands.
- **Publish-pipeline note (no action needed):** dashboard correctly advanced past `d4b101e` during audit (`78128f3 → b5c8e6e → fb916e6`); `verify-pin` OK against `d4b101e` CID at audit start and `verify-published` refused the stale commit after advance (correct BUG-38 behavior). Ensure each advance runs `pin.sh` post-pin gateway verify + `verify-published` as the last step so the next QA's CID matches its commit.
- **No new host requests beyond BUG-35/BUG-24.** Kubo online, `:8452` gateway healthy (`d4b101e` CID 200, chunk verified), `:8453` WSS live, `:8451` publishing.
