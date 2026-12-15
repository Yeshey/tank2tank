# QA Report — Tank2Tank @ `04822d3`

- **Tested Commit:** `04822d30dd0f77795291271b84449c058672fc37` (merge of `cd7f6fb` Safari-chain shim receiver-semantics + `b46031e` fine diamond floor 0.375; incl. `5192bd0` completion-10, `483db45` stub barrel/low cupola, `863277a` hull-blue barrel/rim/hatch). Branch `t3/d447953a`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-d447953a-025b64990367ea0a`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa482-main`/`qa482-p2p`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock`, `nix develop`) for sky half of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK at audit start (CASTLE_ONLINE).
- **Pinned CID tested:** `bafybeifqdvmd5dxwspzl4ochc22cjh4x5on5vzwhewvg4i5hbkxytk2f6y` (brief CID; `:8452/ipfs/<CID>/` 200; `verify-pin` OK; Kubo `pin/ls` recursive present). NOTE: live `:8451/bootstrap.json` flipped mid/after audit to commit `2a32206` / CID `bafybeiaphd…` (checked after tests : concurrent builder publish; at audit start it was `04822d3`/`bafybeifqdv…`). QA tested the brief CID explicitly throughout; next audit should re-confirm `bootstrap.json commit == tested commit`.
- **Kubo relay state:** `ipfs id` lists **both** `/libp2p/circuit/relay/0.2.0/hop` **and** `/stop` (live-probed this audit) — strict leg PASS (below). PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg`.
- **Screenshots (committed):** `latest.png`/`latest-04822d3.png` (= smoke mid-run frame on hyrulecastle: blue local tank hit by E2E harness, white grid, cream maze walls, soft shadows, circular radar, pill HUD — smoke's own final write), `xhost-castle-04822d3.png` + `xhost-sky-04822d3.png` (both good arena frames, each listing the other host), refreshed `p2p-a.png`/`p2p-b.png` (hyrulecastle p2p run).

## Verdict: **PASS**

`04822d3` is fully green this audit. The P1 deterministic smoke failure from `90e9cf8` (BUG-QA90-1 respawn heading π/2-off) **did not reproduce** — smoke + combat + fps 4/4 PASS on hyrulecastle (including a second sub-probe's respawn trace slot run during the same window, per builder logs), plus: build+lint clean (remote runner = nix devShell on hyrulecastle), unit **484/484**, mobile **30/30** (no arbitrary-heading flake this run), same-host P2P PASS with direct `webrtc`+`hop=yes`, **strict `TANK2TANK_REQUIRE_HOP=1` PASS** (9.2s, 1 passed, retry after one leaked-peer count flake — see Nit), prod-Kubo **9/9** incl. Safari/WebKit/WT-less/RTC-less/Safari<16 `:8453` WSS legs, Bitswap seeding PASS, IPFS fetch from pinned CID with `verify-pin` OK, and cross-host skyloft↔hyrulecastle **PASS bidirectionally** on the pinned CID with zero console/page errors and non-blank frames on **both** legs (fixing last audit's blank-sky nit).

No blocking defects. Only P3 nits carried (below) — none keep this from PASS.

### vs prior audit (`90e9cf8` PARTIAL)
- BUG-QA90-1 (smoke respawn heading) — **cleared**: smoke PASS 52.1s this audit, strict `0.6` assert intact in spec. Do not loosen.
- BUG-QA90-2 nit1 (smoke `latest.png` lost on failure) — moot while smoke passes; failure-path screenshot still worth adding (P3).
- BUG-QA90-2 nit2 (blank sky frame) — **cleared**: `xhost-sky-04822d3.png` is a good arena frame.
- Mobile arbitrary-heading flake — **not reproduced**: 30/30 in batch incl. #24 yaw~π/2 (1.1m, slowest test).

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa482-main`: `npm ci --prefer-offline` ✓ (7s, 729 pkgs), `tsc -b && vite build` ✓ (1760 modules, 9.9s), `eslint .` clean. (Runner = `nix develop` devShell env on hyrulecastle.) |
| Unit tests | ✅ PASS | **484/484** (10 files, 2.37s) hyrulecastle — ipfsSeed 50, constants 215, netClient 139, combat/pinVerify/bitswapProbe/protocol/maze/remoteWorld/peerId green. New `cd7f6fb` receiver-semantics + `b46031e` grid constants covered. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | Eyeballed `latest-04822d3.png` (smoke: saturated-blue local tank, white grid floor, rounded cream maze walls, soft shadows, circular radar full-disc, pill HUD) + both xhost frames vs ref: elevated-iso white-studio look holds; stub barrel/low cupola (`483db45`) + fine diamonds (`b46031e`, still readable in xhost frames, majors on cell edges) close A.1/A.3 gaps. Nit: walls read cream-white vs ref light-grey (carried P3 pixel census); road wheels merge at overview zoom (P3); HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 484; identical spawn geometry in both cross-host frames/scoreboards. |
| Minimap / radar | ✅ PASS | Circular radar w/ walls + blips visible in all three committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS (31.7s: hit→kill→respawn vs dummy, zero page errors); smoke shoot-dummy leg PASS. |
| Smoke | ✅ PASS | `smoke.spec.ts` PASS (52.1s) — boots/play/shoot/death-cycle incl. respawn-heading assert that failed 2/2 at `90e9cf8`. Prior P1 not reproduced. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS ×2: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.7,renderer:"ANGLE (NVIDIA … RTX 2060 …)",dpr:1}`; 390×844 identical 59.9fps p95 16.7ms dpr 1.5. |
| Mobile touch | ✅ PASS | **hyrulecastle** `mobile-touch.spec.ts` **30/30** in batch (slot `qa482-p2p`, 4.6m total suite): twin-stick 390×844 + landscape, floating sticks, rotate, busy-arena, bug34 hint, aim-release — all green, arbitrary-heading #24 PASS (1.1m). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeifqd…2f6y/` HTTP 200 (relative `./assets/` refs); `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeifqdv…` → **OK**; Kubo `pin/ls` recursive for CID present; both xhost legs pill `IPFS seeding · served 0 · fetched 25/1 · bafybeifqd…2f6y`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (23.0s) hyrulecastle slot `qa482-p2p`: peer B adopts game blocks from peer A over Bitswap (`blocksServed>0`, B seeded). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS (48.0s): both peers online +3.2s, mesh+roster agreement, cross-fire remote-hit (`💥 Hit by Alpha!`, alignErr 0.044), direct `webrtc` + `hop=yes` late-start asserted. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ **PASS strict** | `prod-kubo.spec.ts` **9/9 PASS** incl. Safari-class/WT-less/RTC-less/WebKit/Safari<16 legs via `:8453` WSS. **Strict re-run PASS**: `TANK2TANK_REQUIRE_HOP=1 … -g "two browsers mesh through real skyloft Kubo"` **1 passed (9.2s)** slot `qa482-p2p` (after 1 leaked-peer flake + 2 infra attempts — see Nit). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS | Simultaneous pair on pinned CID (`QACastle482` hyrulecastle slot `qa482-xcastle` + `QASky482` skyloft `flock`+`nix develop`, worktree-root `qa-xhost-probe.mjs`, deleted after): castle `{"seenOther":true,"remote":"2","status":"online:2:webtransport,circuit-relay:…:1:1:1:1:0:25","ipfs":"…fetched 25…","errors":[]}` (remote=2 incl. a concurrent FPS-Probe peer on shared Kubo); sky `{"seenOther":true,"remote":"2","status":"online:3:webtransport,circuit-relay:…:1:2:1:0:0:0","ipfs":"…fetched 1…","errors":[]}`. Each scoreboard lists the other (+ dummies/FPS-Probe). Both frames show both tanks in same maze, **zero errors, non-blank both legs**. |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry across hosts in cross-host legs. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `three`); zero TODO/FIXME/@ts-ignore greps in non-test `src/` this audit. Standing nit: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned) — tied to exact pin, ideally replaced by upstream public served-counter API. New Safari shims (`cd7f6fb` ES2023 copying methods) are capability-gated, spec-semantics-pinned at the pre-`createLibp2p` choke point — correct pattern, not a js-libp2p patch. |

## Defects / Nits (exact repro, prioritized — none blocking)

### Nit-1 (P3, test-infra) — strict-hop leaked-peer flake + runner rsync wipes `dist/`
```bash
TANK2TANK_SLOT=qa482-p2p /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'export TANK2TANK_REQUIRE_HOP=1; npm run build && npx playwright test tests/prod-kubo.spec.ts -g "two browsers mesh through real skyloft Kubo" --reporter=list'
# attempt 3: remote-count expected "1", received "3"->"4"->"5" (90s) — concurrent sessions' peers on shared Kubo counted in roster
# attempt 4: 1 passed (9.2s) — strict verdict `upgraded`
```
Also: two strict attempts failed `config.webServer` timeout because the runner's `rsync --delete` wipes remote `dist/` when the local checkout has none (vite preview 404) — fixed by building in the same command. Builder/ops: consider unique per-run gossipsub topic suffix for strict legs, or assert `remote-count>=1` + peer-name presence in strict mesh test; runner could preserve/skip `--delete` on `dist/`. Strict PASS on retry is the verdict-relevant result.

### Nit-2 (P3, evidence hygiene, carried) — smoke failure-path screenshot
`tests/smoke.spec.ts` writes `latest.png` only near the end; a failure before that still loses the visual. Add screenshot in `finally`/on-failure. Moot this audit (smoke PASS, `latest.png` written).

### Nit-3 (P3 visuals, carried)
Wall grey census vs reference (~240 tops, 200–235 flanks) still owed; road-wheel legibility at overview zoom. Fine-diamond grid (`0.375`) verified readable — no regression.

## Prioritized Fixes for the Builder
1. **Keep (regression-guard):** smoke respawn-heading strict `0.6` assert — PASS this audit after 2/2 FAIL at `90e9cf8`; run smoke ×2 consecutive next audit to confirm durability.
2. **P3 test-infra:** unique topic / `>=1` roster assert for strict prod-kubo leg (Nit-1); smoke failure-path screenshot (Nit-2).
3. **P3 visuals (carried):** pixel-census wall grey vs reference; road-wheel legibility at overview zoom.
4. **Keep:** strict `TANK2TANK_REQUIRE_HOP=1` in QA rotation; Safari completion-10 + receiver-semantics shims (Safari family incl. real WebKit + Safari<16 PASS); Bitswap seeding proof; 59.9fps RTX profile at both viewports; fine-diamond grid.

## Human Requests
- **No new host requests.** GAP-1 host leg remains cleared (`/hop` present live; strict PASS ×2 audits). Watch item: keep Kubo AutoNAT reachability durably Public across restarts (re-probe `/hop` after any Kubo/host restart); if it regresses to `/stop`-only, strict leg will fail loudly by design.
- **Publish churn note (awareness, no action):** `:8451/bootstrap.json` was `04822d3`/`bafybeifqdv…` at audit start, flipped to `2a32206`/`bafybeiaphd…` after tests (concurrent builder publish). QA tested the brief CID explicitly (200 + `verify-pin` OK + cross-host PASS); next audit should re-confirm `bootstrap.json commit == tested commit`.
- **BUG-24 host leg (carried, cosmetic):** `kuboMultiaddrs` in bootstrap payload should be regenerated from live `ipfs id` addrs (includes a `/webrtc-direct/` addr the client filters — harmless).
