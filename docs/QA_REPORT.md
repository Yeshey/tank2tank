# QA Report — Tank2Tank @ `d15dc3c`

- **Tested Commit:** `d15dc3c7e06326bb762d6683a5d08989b2f40e68` (merge; includes `0b7be46` Safari statics completion-4 — ES2023 copying trio `toReversed/toSpliced/with` shims). Branch `t3/a81c2ef6`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-a81c2ef6-bcff2e13aa29ac1e`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-d15-main`/`qa-d15-p2p4` (+ failed delegations `qa-d15-visual`/`qa-d15-p2p` — see Infra note); **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop`) for sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at audit start (castle online).
- **Pinned CID tested:** `bafybeifq7dq7jifudqxejtq64scmqcekftgzg4h5tkf3lpdipa43xkyd6m` — `:8451/bootstrap.json` `commit=d15dc3c`, CID matches; gateway `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` HTTP 200. `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeifq7…yd6m` → **OK** (BUG-37 markers, no banned patterns). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Kubo relay state:** `ipfs id` advertises only `/libp2p/circuit/relay/0.2.0/stop` — **no `/hop`** (live-probed this audit; BUG-35/GAP-1 still open, host leg).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `latest-d15dc3c.png` (smoke run, synced back by runner), `xhost-castle-d15dc3c.png` (cross-host castle leg on pinned CID, eyeballed), refreshed `p2p-a.png`/`p2p-b.png` (same-host P2P batch). Sky-leg screenshot timed out under SwiftShader (`page.screenshot` 15s) — not committed/substituted; sky leg evidence is the JSON probe log quoted below.

## Verdict: **PARTIAL**

`d15dc3c` is green client-side where proven this audit: build+lint clean, unit **475/475**, smoke+combat green, mobile 31/32 in batch with the 1 failure re-passing isolated (flake, below), same-host P2P **11/11** incl. Bitswap seeding and prod-Kubo mesh, IPFS fetch from pinned CID with `verify-pin` OK, and cross-host skyloft↔hyrulecastle PASS bidirectionally on the pinned CID with zero console/page errors on both legs.

One carried defect keeps this from PASS — identical to prior audits, host-side only:

1. **BUG-35 / GAP-1 (P1, host leg) — prod Kubo advertises no `/hop`; strict direct-WebRTC leg cannot pass.** Live `ipfs id`: `…/stop` only. The non-strict prod-kubo test correctly classified `host-no-hop` and passed on mesh (`remote=1`); direct browser↔browser WebRTC through prod Kubo remains unprovable until the host registers `/hop`. Gameplay stays relayed via Kubo/WebTransport (functional).

Note on delegation this audit: both parallel sub-agent probes initially failed on runner infra (empty cached `node_modules` on hyrulecastle — see Defect 3), not product. The parent re-ran every batch itself after clearing that cache; all counts below are parent-verified, not delegated claims.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa-d15-main`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ 7.47s, `eslint .` clean. Also `npm ci` via `nix develop` on **skyloft** for cross-host half. |
| Unit tests | ✅ PASS | **475/475** (10 files, 1.90s) hyrulecastle — incl. `constants.test.ts` 215, `netClient.test.ts` 139, `ipfsSeed.test.ts` 41. This commit's Safari copying-trio shims covered. |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PASS w/ nits | Eyeballed `latest-d15dc3c.png` (smoke) + `xhost-castle-d15dc3c.png` vs reference: elevated 45° iso view, bright white fine-grid floor, rounded cream/light-grey maze walls w/ soft shadows, saturated-blue toy tank (rounded hull/turret/barrel, charcoal tread pods), circular radar w/ walls+blips, pill HUD (name/HP/scoreboard/p2p). Nits: walls read cream-white in frames (measured-grey fix landed earlier at #9fb0c0 but lighting still lightens them — census still owed); road wheels merge into pod at overview zoom (P3, carried); HUD denser than ref's two badges (required P2P/IPFS diagnostics — accepted). Smoke frame caught mid-combat (hit noticeired, HP 66, ERROR pill from intentionally degraded no-transport smoke context — test-internal, zero page errors asserted by spec). |
| Infinite maze | ✅ PASS | Maze unit tests in the 475; identical spawn wall layout in castle cross-host frame; castle+sky scoreboards/maze consistent. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + blips visible in both smoke and cross-host frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS (34.4s: hit→kill→respawn vs training dummy, zero page errors); `smoke.spec.ts` PASS (38.9s, shoots dummy, zero page errors). |
| Mobile touch | ⚠️ PASS w/ flake | **hyrulecastle** `mobile-touch.spec.ts` **31/32** in batch (4.5m); sole failure `stick-up … arbitrary heading (yaw~pi/2)` — preamble yaw 1.82 vs target π/2, miss threshold 0.25 by 0.0017 rad (`0.2517`). **Re-run isolated: PASS (1.2m)** on same host/slot `qa-d15-main`. Classified test-threshold flake, not product (same class as prior landscape aim-stick flake). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeifq7…yd6m/` 200; both cross-host legs pill `IPFS seeding · served 0 · fetched 50 · bafybeifq7…yd6m`; `verify-pin` OK on CID; `:8451/bootstrap.json` commit=`d15dc3c` CID matches. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (21.2s) hyrulecastle slot `qa-d15-p2p4`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (49.0s): both peers online +3.1s, mesh+roster agreement, cross-fire remote-hit (`💥 Hit by Alpha!`), direct `webrtc` label asserted in test-relay topology. |
| Same-host P2P (prod Kubo, GAP-1) — **BUG-35** | ❌ **FAIL (strict) / classified** | `prod-kubo.spec.ts` 9/9 PASS in non-strict mode incl. `[GAP-1] host-no-hop` classification (both peers' identify proves no `/hop`); mesh `remote=1` held. Strict `TANK2TANK_REQUIRE_HOP=1` would fail by host state (see Defect 1). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (`QACastleD15b` hyrulecastle slot `qa-d15-main` + `QASkyD15b` skyloft `flock`+`nix develop`, worktree-root `qa-xhost-probe.mjs`, deleted after): castle `seenOther=true, remote=1, online:2:webtransport,circuit-relay,webrtc:…:1:1:2:1:0:50, errors=[]`; sky `seenOther=true, remote=1, online:2:webtransport,circuit-relay,webrtc:…:1:1:2:1:0:50, errors=[]`. Each scoreboard lists the other (`QACastleD15b` ↔ `QASkyD15b`). **Zero errors both legs.** Earlier overlapping run also saw stale parallel-batch peers (`remote=5` castle: SafariAlpha/RtcLessAlpha/etc.) — roster pollution from concurrent prod batches on skyloft Kubo, not a product fault; clean pair above is the verdict evidence. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across hosts in cross-host frames. |
| Maintainability audit | ✅ PASS w/ nits | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`, `three ^0.176.0`); zero TODO/FIXME/@ts-ignore/`as any` in `src/`. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts:469-476` (feature-detected, fail-open) — documented, tied to exact pin, ideally replaced by upstream public served-counter API. No js-libp2p patches; Safari repairs are capability gating + upstream shims wrapping present APIs. |

## Defects (exact repro, prioritized)

### BUG-35 / GAP-1 (P1, OPEN host leg) — prod Kubo advertises no `/hop`; strict direct-webrtc leg fails
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id | python3 -c \
  "import sys,json;print([p for p in json.load(sys.stdin)['Protocols'] if 'circuit' in p])"
# → ['/libp2p/circuit/relay/0.2.0/stop']        ← no /hop   (live-probed this audit, PeerID 12D3KooWE22D…)
TANK2TANK_SLOT=qa-d15-strict /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm ci --prefer-offline --no-audit --no-fund; npm run build; TANK2TANK_REQUIRE_HOP=1 npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
```
Without `/hop`, Kubo never accepts circuit reservations, browsers never get a `/p2p-circuit` listen addr, and the WebRTC upgrade never starts; gameplay stays relayed via Kubo (functional, direct prod WebRTC unproven). This audit's prod-kubo run classified it correctly (`host-no-hop`, mesh held) rather than masking it. **Fix/acceptance:** durable AutoNAT-Public reachability on host (Human Requests), then GAP-1 strict ×2 consecutive on quiet host; keep `TANK2TANK_REQUIRE_HOP=1` in QA/CI until then.

### Defect 2 (P3, test flake) — mobile arbitrary-heading yaw preamble threshold
```
tests/mobile-touch.spec.ts:1738  expect(Math.abs(wrap(TARGET_YAW - yawAtPush))).toBeLessThan(0.25)
# batch run: yaw=1.82, received 0.2516712424300762 (miss by 0.0017) → FAIL
# isolated re-run (qa-d15-main): PASS 1.2m
```
The preamble steering to yaw≈π/2 landed 0.0017 rad outside the gate once under full-batch load; isolated it passes. Builder: add settle/poll until `|wrapErr|<0.25` (or widen to 0.35 with justification) at `mobile-touch.spec.ts:1738`; a second batch failure with a product-side yaw error promotes it.

### Defect 3 (P2, test infra — not product) — runner dep-cache empty-dir poisoning on hyrulecastle
First runs this audit in fresh slots (`qa-d15-visual`, `qa-d15-p2p`, `qa-d15-flake1`) all failed before any test: `tsc: command not found` / `Cannot find package '@playwright/test'`. Root cause: `/home/yeshey/.cache/tank2tank-runner/deps/4ccf05…/node_modules` existed but was **empty** (0 entries), and `tank2tank-run-remote.sh` only runs `npm ci` when `[ ! -d "$DEP_DIR/node_modules" ]` — empty dir satisfies `-d`, so the cache is used forever. This audit cleared it (`rm -rf …/deps/4ccf05…`) and re-ran with explicit `npm ci` in-slot; all batches then passed. **Fix (host script, human-owned):** treat missing `node_modules/.bin/tsc` (or empty dir) as cache miss in `tank2tank-run-remote.sh`. Until then, QA must `npm ci` explicitly in-slot or delete the empty dep dir. Note the runner also rsyncs `--delete` excluding `node_modules`, so a poisoned slot never self-heals from the worktree.

### Visual / counter nits (P3, not blockers)
1. **Wall grey:** frames read cream-white; measured-grey fix (`#9fb0c0`) landed earlier but lighting still lightens them. Next visual QA: pixel census tops vs ref (~240 with flanks 200-235) before tuning further.
2. **Road wheels:** merge into dark pod silhouette at overview zoom (carried).
3. **Sky-leg screenshot:** `page.screenshot` timed out (15s) under skyloft SwiftShader during cross-host probe — probe-infra nit only; castle frame + both JSON logs prove the leg. Builder/QA: allow `--timeout` bump or CDP capture for sky probes.
4. **QA probe infra (not product):** skyloft/hyrulecastle-local probes need `npm ci` in worktree/slot first (`ERR_MODULE_NOT_FOUND` without it); ad-hoc probes must live in worktree root for `@playwright/test` resolution on both hosts.

## Prioritized Fixes for the Builder
1. **P1 BUG-35 (host leg first, then re-prove):** with the human, make Kubo AutoNAT reachability durably Public so `/hop` stays registered (Human Requests), then GAP-1 strict ×2 consecutively; record in MEMORY.md. No client change expected. Keep strict override wired until closed.
2. **P2 (infra, human-owned script):** fix dep-cache empty-dir poisoning in `tank2tank-run-remote.sh` (see Defect 3) — it burned three delegated probes this audit.
3. **P3:** settle/poll the mobile arbitrary-heading yaw preamble (`mobile-touch.spec.ts:1738`); pixel-census wall grey vs reference at next visual pass.
4. **Keep:** Safari statics completion-4 shims (this commit, unit-green), measured wall grey, un-masked zero-error gates, `host-no-hop` GAP-1 classification, cross-host method.

## Human Requests
- **BUG-35 host leg (still OPEN):** Kubo advertises `/stop` only (live-probed this audit on `12D3KooWE22D…`). Make AutoNAT reach Public durably: keep public IPv4 `143.47.53.175` advertised, ensure dial-back path on 4001/4002 (TCP+UDP), or set go-libp2p reachability knob in host Kubo config so `/hop` registers persistently. Acceptance: `curl -X POST :5001/api/v0/id` lists `/libp2p/circuit/relay/0.2.0/hop` across a Kubo restart AND GAP-1 strict passes twice consecutively.
- **BUG-24 host leg (carried):** `:8451/bootstrap.json` `kuboMultiaddrs` includes a `/webrtc-direct/` addr (harmless; client filters). Regenerate dashboard payload from live `ipfs id` addrs. Cosmetic hygiene.
- **Runner infra (new):** fix empty `node_modules` dep-cache poisoning in `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` on hyrulecastle (treat missing `.bin/tsc` as cache miss). Acceptance: fresh slot runs `npm run build` without in-slot `npm ci`.
- **No other new host requests.** Kubo online, `:8452` gateway healthy (`d15dc3c` CID 200, `verify-pin` OK), `:8451` publishing commit=`d15dc3c`.
