# QA Report — Tank2Tank @ `94b57ab`

- **Tested Commit:** `94b57ab` (merge of Lane-0 Safari-chain completion `ca592f7`: `AbortSignal.timeout` shim for upstream libp2p internals + discovery on shared `timeoutSignal`, Safari<16 E2E; and Lane-1 `8af5b3a` reference-proportion wheels + slimmer wall slabs; earlier `7380eac` diamond floor). Branch `t3/871b99b2`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-871b99b2-4ca3be37ed92dcf6`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` parallel slots `qa94-build`/`qa94-visual`/`qa94-p2p`/`qa94-prod`/`qa94-strict`/`qa94-gw`/`qa94-xcast`; **`skyloft`** (ARM, `flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop` + verbatim `npm ci`) for sky half of cross-host + gateway fetch checks. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CID tested:** `bafybeiflxuo3tcu2nfj4bh3ayaeqyz4jazkppvrzyqtbu2ygwml77uu5d4` (the CID advertised for `94b57ab` at audit start, `:8451/bootstrap.json` `commit=94b57ab`; gateway `assets/index-BNNtIlID.js`, `./assets/…` relative paths, HTTP 200 at `:8452`). **Post-pin gate:** `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeiflx…u5d4` → `OK` (BUG-37 markers present, banned patterns absent). **Note — dashboard moved during audit:** live `:8451/bootstrap.json` advanced `94b57ab → 7580ccd (03:24Z) → 31f5b8f (03:31Z)` with newer CIDs (`bafybeidq4…` then `bafybeibyg…`); each was spot-checked (`verify-pin --gateway` OK on `7580ccd` CID, `verify-published --commit 7580ccd` OK at that moment). This is the publish pipeline working, not a defect — but it means a *later* QA must re-verify whatever CID is live then. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Kubo relay state:** `ipfs id` advertises only `/libp2p/circuit/relay/0.2.0/stop` — **no `/hop`** (live-probed twice this audit; BUG-35 still open, host leg).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (present; deleted close-up forgotten entirely, never referenced).
- **Screenshots (committed):** `latest-94b57ab.png` (= smoke `latest.png`), `gw-94b57ab-a.png`/`gw-94b57ab-b.png` (simultaneous gateway pair, pinned CID), `xhost-castle-94b57ab.png`/`xhost-sky-94b57ab.png` (cross-host pair on pinned CID), refreshed `fps-probe-*.png`/`juice-*.png`/`tread-trail.png`/`bug34-hint.png` (auto-synced back by runner).

## Verdict: **PARTIAL**

`94b57ab` is green everywhere client-side: build+lint clean, unit **454/454**, smoke+mobile+combat+fps **34/34** under un-masked zero-error gates on RTX 2060 (59.9 FPS both viewports), local-relay P2P PASS incl. direct-webrtc upgrade, Bitswap seeding PASS, prod-Kubo suite **9/9 under host-classifier** (8 strict PASS + GAP-1 classified `host-no-hop`), gateway pair on the `94b57ab` CID PASS bidirectionally, and **cross-host skyloft↔hyrulecastle PASS bidirectionally** on the pinned CID with **zero real errors on both legs** (BUG-39 not reproduced this audit — sky leg clean, see Defect 2).

One defect keeps this from PASS:

1. **BUG-35 / GAP-1 (P1, host leg) — direct WebRTC upgrade through prod Kubo still unprovable; Kubo advertises no `/hop`.** Strict `TANK2TANK_REQUIRE_HOP=1` FAILS (2.0m): both peers mesh (`online:1:webtransport … remote=2` incl. bystander) but neither upgrades in 120s; both log `upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no` ×3. Live `ipfs id`: `…/stop` only. Client leg proven in same batch (`p2p.spec` vs local relay: `hop=yes` late-start exactly-once + direct webrtc). Host AutoNAT fix owed (Human Requests); close only on two consecutive strict greens.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa94-build`: `tsc -b && vite build` ✓ 6.9s, `eslint .` clean. Chunk-size warning only (rapier 2,102 kB / libp2p 925 kB / three 699 kB). Verbatim `nix develop --command 'npm ci … && npm run build'` also PASS on **skyloft** for cross-host half. |
| Unit tests | ✅ PASS | **454/454** (10 files, 1.9s) hyrulecastle — up from 444 @`f2e9080` (+Safari<16/`timeoutSignal` pins). |
| FPS probe | ✅ PASS | hyrulecastle RTX 2060: `{"medianMs":16.7,"fps":59.9,"p95Ms":16.8,"renderer":"ANGLE (NVIDIA … RTX 2060 …)","dpr":1.5}` @1280×720 **and** @390×844 — meets ≥55 FPS / p95 ≤20 ms. |
| Smoke E2E (un-masked gate) | ✅ PASS | hyrulecastle `qa94-visual`: smoke PASS (38.5s, mouse-slew 180° in 920 ms), zero real page/console errors. `latest-94b57ab.png` eyeballed (see Visuals). Red ERROR pill in that frame is spec's own injected-`UnsupportedListenAddressesError` leg (BUG-34 hint assert) — by design; hint text renders correctly. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits | Eyeballed `latest-94b57ab.png`, `gw-94b57ab-a.png`, `xhost-castle/sky-94b57ab.png`, `fps-probe-390x844.png`: 45° diagonal iso overview, bright white fine diamond grid (`7380eac`), slim cream flat-top rounded maze walls (`8af5b3a` 0.72u presentation), saturated-blue toy tank (rounded hull, domed turret, barrel w/ pale hollow muzzle, charcoal tread pods, soft contact shadow), circular radar minimap w/ blips, compact pill HUD, tread trail. **This commit:** wheels now reference-proportion discs (r0.23) on lengthened pods — resolve at smoke zoom, merge at spawn zoom (honest P3). Nits: HUD denser than ref's two badges (required P2P/IPFS diagnostics — accepted); tank still paler than ref's saturated blue under studio light (close). |
| Mobile (390×844 + landscape + sticks) | ✅ PASS | hyrulecastle: mobile-touch suite PASS (in 34-test visual batch), screen-relative twin sticks all directions, floating origins, rotate, caps, BUG-34 hints — zero real errors. `fps-probe-390x844.png` eyeballed: DRIVE/AIM/FIRE clear of radar/HP/scoreboard. |
| Combat loop (hit→kill→respawn) | ✅ PASS | combat-loop + smoke dummy hit in 34-batch; p2p remote-hit (`💥 Hit by Alpha!`, alignErr 0.029). |
| Infinite maze | ✅ PASS | Maze unit tests in the 454; deterministic shared-seed; identical spawn-area layout in castle+sky frames and both gateway frames. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + heading + player blips visible desktop + mobile frames. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiflx…u5d4/` HTTP 200, `./assets/…`; gateway peers: `IPFS seeding · fetched 50 · bafybeiflx…u5d4`. Noise: `?format=raw net::ERR_ABORTED` reqfails (3 on gw-B, 17 on castle xhost) — aborted raw-block probes while Bitswap races gateway; `realConsoleErrors`-clean, classified noise. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | hyrulecastle `prod-kubo-bitswap.spec.ts` PASS (21.1s): peer B seeded from A with gateway cut, A `blocksServed>0`. |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (55.5s): online +4.8s, mesh/roster/BUG-28 agreement, generic-fire, avenue drive, remote-hit, **direct-webrtc upgrade**, `hop=yes` late-start exactly-once. |
| Same-host P2P (prod Kubo, GAP-1) — **BUG-35** | ❌ **FAIL (strict) / classified** | Default 9/9 PASS (22.4s) via `gap1Verdict` classification, mesh held; **strict** `TANK2TANK_REQUIRE_HOP=1` FAIL (2.0m, 120s poll, `hop=no` ×3 each, remote=2 w/ bystander). Kubo `/stop`-only live-probed. Not a client bug — Defect 1. |
| Same-host P2P (prod Kubo, other legs) | ✅ PASS | HTTPS-origin mesh, BUG-13 in-CID `bootstrap.json`, `:8453` WSS-only, Safari-class http+HTTPS, RTC-less+WT-less, real **WebKit**, **Safari<16 surface (WT + `AbortSignal.timeout` deleted)** — all PASS hyrulecastle (1.2–3.9s each, zero real errors) in `qa94-prod` batch (9/9 incl. classified GAP-1). New Safari<16 leg is this commit's headline and is green. |
| Gateway pair on pinned CID (simultaneous, both hyrulecastle) | ✅ PASS | `QAGwA94`/`QAGwB94` on `bafybeiflx…u5d4`: `seenOther=true` both ways in ~7s, `fetched 50` both, `P2P ONLINE`, REAL errors `[]`/`[]` (3 raw-reqfail noise on B). Screenshots `gw-94b57ab-a/b.png`. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (`QACastle94` hyrulecastle RTX slot + `QASky94` skyloft flock SwiftShader, verbatim `npm ci`+build): castle `seenOther=true, fetched 50, online:1:webtransport, rem=1`; sky `seenOther=true, P2P ONLINE, rem=1` (sky `IPFS idle` — loopback gateway fetch not counted, same nit as prior audits). **Zero real errors both legs** (castle 17 raw-reqfail noise only; sky 0 errs total — BUG-39 not reproduced). Identical spawn maze both hosts. Screenshots `xhost-castle-94b57ab.png`/`xhost-sky-94b57ab.png`. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn wall layout in gateway + cross-host frames on both hosts. |
| Maintainability audit | ✅ PASS w/ nits | No `patch-package`/overrides/forks/`file:` deps (checked `package.json`); exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three ^0.176.0`). No js-libp2p patches — Safari repair is a capability **shim** (`timeoutSignal` wrapping upstream `AbortSignal.timeout` where present), not a fork; fade uses upstream `onBeforeCompile` + `customProgramCacheKey` (verified in pinned chunk). `gap1Verdict` classifier is test-side only, unit-pinned, strict override present — acceptable, must not become permanent mask. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open). Remaining brittleness is host-side (`/hop` absent), not code-side. |

## Defects (exact repro, prioritized)

### BUG-35 / GAP-1 (P1, OPEN host leg) — prod Kubo advertises no `/hop`; strict direct-webrtc leg fails
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c \
  "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# → ['/libp2p/circuit/relay/0.2.0/stop']        ← no /hop   (live-probed 2× this audit)
TANK2TANK_SLOT=qa94-strict /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build >/tmp/bs.log 2>&1 && TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# ✘ 1 failed (2.0m): A/B online:1:webtransport remote=2 (mesh ✓), upgrade ×3 each:
#   "[netClient] upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) hop=no"
```
Without `/hop`, Kubo never accepts circuit reservations, browsers never get a `/p2p-circuit` listen addr, and the WebRTC upgrade never starts; gameplay stays relayed via Kubo (functional, direct prod WebRTC unproven). Same client code upgrades cleanly vs local relay in same batch. **Fix/acceptance:** durable AutoNAT-Public reachability on host (Human Requests), then GAP-1 strict ×2 consecutive on quiet host; keep `TANK2TANK_REQUIRE_HOP=1` in QA/CI until then.

### BUG-39 (P2, CARRIED — not reproduced this audit) — sporadic `undefined.includes` pageerror
Prior audit: sky gateway peer ×2 `Cannot read properties of undefined (reading 'includes')`, 0× elsewhere, no stack. **This audit:** sky cross-host leg 0 errors total, sky `npm ci` leg clean, all 34 visual + 9 prod + p2p + gw legs clean. Probe this audit *did* capture stacks (`pageerror … STACK:…`) — none fired. Status: still open as a lead (candidate unguarded `.includes(` in `netClient.ts` transport-label scans), but occurrence rate is low; Builder should still guard + unit-pin when next touching those scans, and any recurrence in a zero-error gate is a real failure, not noise. Downgraded from "new" to carried-watch.

### Visual nits (P3, not blockers)
1. **Road wheels:** reference-proportion discs (`8af5b3a`) resolve at smoke zoom; at spawn/overview they merge into dark pod silhouette. Acceptable toy simplification.
2. **Tank colour:** reads pale sky-blue vs ref's saturated medium blue under current lighting (hex was moved `#0d5cb8→#0a4fa3` in descendant, not in `94b57ab` visuals — check descendant QA).
3. **Shared-topic bystanders:** scoreboards/gateway `remote=2` include concurrent-test peers — correct gossip on `tank2tank/v1`.
4. **Sky-peer IPFS counter:** sky cross-host leg reads `IPFS idle` (loopback gateway path) vs castle `fetched 50` — counter nit; Bitswap spec proves seeding proper.
5. **QA probe infra (not product):** (a) remote slots need in-slot `npm run build` before Playwright webServer (hit again on strict slot: `Timed out waiting 60000ms from config.webServer` when reusing a slot without `dist/` — pre-building fixed it); (b) skyloft-local Playwright needs `npm ci` in worktree first (`Cannot find package '@playwright/test'` — fixed by verbatim `npm ci` under `nix develop`).

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host leg first, then re-prove):** with the human, make Kubo AutoNAT reachability durably Public so `/hop` stays registered (Human Requests), then GAP-1 strict ×2 consecutively; record in MEMORY.md. No client change expected. Keep strict override wired until closed.
2. **P2 BUG-39 (carried-watch):** guard candidate `.includes(` scans in `netClient.ts`, add unit pin with undefined input; keep stack capture in QA probes.
3. **Keep:** Safari<16 `timeoutSignal` chain (new leg green), BUG-38 publish gates (`verify-pin` + `verify-published` — both re-verified live this audit on `94b57ab` and descendant `7580ccd` CIDs), un-masked zero-error gates, diamond floor, slim walls, Bitswap seeding proof, cross-host method.

## Human Requests
- **BUG-35 host leg (still OPEN):** Kubo advertises `/stop` only (live-probed 2× this audit). Make AutoNAT reach Public durably: keep public IPv4 `143.47.53.175` advertised, ensure dial-back path on 4001/4002 (TCP+UDP), or set go-libp2p reachability knob in host Kubo config so `/hop` registers persistently. Acceptance: `curl -X POST :5001/api/v0/id` lists `/libp2p/circuit/relay/0.2.0/hop` across a Kubo restart AND GAP-1 strict passes twice consecutively.
- **BUG-24 host leg (carried):** `:8451/bootstrap.json` `kuboMultiaddrs` — currently led by IPv4 WS + WebTransport + a `/webrtc-direct/` addr (harmless; client filters). Regenerate dashboard payload from live `ipfs id` addrs. Cosmetic now, hygiene stands.
- **Publish-pipeline note (no action needed):** dashboard correctly advanced past `94b57ab` during audit (`7580ccd` → `31f5b8f`); `verify-published` OK against the then-live commit. Ensure each advance runs `pin.sh` post-pin gateway verify + `verify-published` as the last step (already wired) so the next QA's CID matches its commit.
- **No new host requests beyond BUG-35/BUG-24.** Kubo online, `:8452` gateway healthy (94b57ab CID 200, chunk verified), `:8453` WSS live, `:8451` publishing.
