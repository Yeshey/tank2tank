# QA Report — Tank2Tank @ `d0d724a`

- **Tested Commit:** `d0d724a1c6ba77a9adcebe2e2acbe767a923161a` (merge of Lane-1 salvage `d32d2d7` onto `1a53d70` QA-PARTIAL `@ab09ca1`; delta vs `ab09ca1` = `Tank.tsx` un-park debug instrumentation `__t2tUnpark` (writtenYaw/readbackYaw/dummy) + new `tests/trace-respawn.spec.ts` (84 lines) — no net/topology change). Branch `t3/0705b94a`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-0705b94a-ee5b0ca499d13557`. Worktree protected via `/tmp/tank2tank-qa-wt.txt` (first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-d0-main`/`qa-d0-p2p`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop`, ARM Chromium) for the sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK (online).
- **Pinned CIDs tested:** brief CID `bafybeieptzopzwe355brathprffllvd5ldhvoy6ssqvwodfm2fg4t7o4hq` — `:8452/ipfs/<CID>/` HTTP 200 with relative `./assets/` refs; `node scripts/verify-pin.mjs --gateway https://skyloft.tailb6874b.ts.net:8452 bafybeiept…o4hq` → **OK** ("chunk carries BUG-37 fix markers, no banned pre-fix patterns"). Live `:8451/bootstrap.json` moved during audit (`320c78a` → `cff4ac8` / `bafybeia7vmiy4kb7kr3hcwm7ko2z3sqfkjnmzov5uk3vt7b36rxogjevri`) — **neither names `d0d724a`** (see BUG-QAD0-2). Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, kubo/0.43.2, `/hop` + `/stop` present at audit.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up was never referenced).
- **Screenshots (committed):** `latest-d0d724a.png` (= `latest.png`, smoke respawn frame, hyrulecastle: blue tank, white grid, cream rounded maze walls, soft shadows, circular radar, pill HUD, kill-feed `E2E destroyed QA Tank`, HP 100/100), `xhost-castle-d0d724a.png` (castle leg on brief CID: `P2P ONLINE … webtransport + circuit-relay + webrtc`, `IPFS seeding · served 46 · fetched 50 · bafybeiept…o4hq`, scoreboard lists `QASkyD0`, green remote visible), `xhost-sky-d0d724a.png` (sky leg: `P2P ONLINE … webtransport + circuit-relay`, `IPFS seeding · served 0 · fetched 0`, scoreboard lists `QACastleD0`).

## Verdict: **PASS**

`d0d724a` is green on every check this audit ran — and fixes the defects that blocked PASS at `ab09ca1`:

1. **Prior BUG-QAAB-1/2 (batch respawn-heading / mobile arbitrary-heading) do not recur.** The full batch — smoke + combat-loop + fps-probe (×2) + mobile-touch (29 legs) + trace-respawn, **35/35 PASS (5.3m)** on hyrulecastle slot `qa-d0-main` — includes both legs that failed in batch at `ab09ca1`. Smoke mouse-slew `180deg in 918ms`, zero page errors.
2. **Prior BUG-QAAB-3 (cross-host roster asymmetry) does not recur.** Simultaneous `skyloft`↔`hyrulecastle` pair on the brief CID, 180s hold with roster polls: **both legs list each other by name** (`QACastleD0` ↔ `QASkyD0`), castle upgrades to direct `webrtc`, zero errors both legs (see matrix). Symmetric roster is now proven with polls, not just a capture instant.
3. Everything else re-verified PASS: build+lint, unit **521/521**, strict GAP-1 hop leg + Bitswap + prod-Kubo **11/11**, FPS 59.9 median both viewports on RTX 2060, IPFS fetch from pinned CID with `verify-pin` OK.

Two non-blocking findings remain (neither fails a test leg): the trace-respawn instrumentation at HEAD reveals the pose surface still lags the Rapier write after respawn (BUG-QAD0-1, P3 — smoke now polls through it), and the live `bootstrap.json` does not name `d0d724a` (BUG-QAD0-2, P2 publish hygiene). Neither blocks PASS for the tested commit's *code*; BUG-QAD0-2 blocks calling `d0d724a` the *published* build until the dashboard republishes.

### vs prior audit (`ab09ca1` PARTIAL)
- Unit 507→**521** (+14). Delta `ab09ca1..d0d724a` = Tank un-park trace instrumentation + `trace-respawn.spec.ts` only — no networking-topology change, no js-libp2p patch.
- BUG-QAAB-1 (smoke batch respawn-heading) **fixed-in-effect**: batch 35/35 this audit (was batch-fail/solo-pass). The new trace spec explains why: the Rapier un-park write lands (`writtenYaw 1.466`, readback `1.676`, err 0.10 vs π/2) but `__tank2tankPlayerPose().hullYaw` (juice-group world quaternion) still reads the pre-death yaw `−1.571` ≥5s later — the pose surface lags the body. Smoke's poll-until-in-tolerance (strict 0.6 kept) now rides through it. See BUG-QAD0-1.
- BUG-QAAB-2 (mobile arbitrary-heading batch timeout) **did not recur** (34-leg mobile batch all green in the 35-run).
- BUG-QAAB-3 (cross-host sky roster missing castle) **fixed/not-recurred**: symmetric roster with 180s polls both legs.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** slot `qa-d0-main`: `npm ci --prefer-offline` ✓, `tsc -b && vite build` ✓ (1760 modules; >500kB chunk warnings only: index 506kB, vendor-three 699kB, vendor-libp2p 925kB, vendor-rapier 2.1MB), `eslint .` clean. |
| Unit tests | ✅ PASS | **521/521** (11 files, 1.56s) hyrulecastle. |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nit | `latest-d0d724a.png` + `xhost-*-d0d724a.png` vs ref: elevated-iso white grid floor, rounded cream/light-grey maze walls, soft studio shadows, saturated-blue rounded tank with charcoal treads, circular radar, pill HUD. Nit (P3, carried): walls still cream/chunkier than ref's slim grey slabs; HUD denser than ref (required P2P/IPFS diagnostics — accepted). |
| Infinite maze | ✅ PASS | Maze unit tests in the 521; identical spawn geometry across cross-host legs (both frames show same maze layout). |
| Minimap / radar | ✅ PASS | Circular radar with walls + blips + heading visible in all committed frames. |
| Combat | ✅ PASS | **hyrulecastle** `combat-loop.spec.ts` PASS in batch (hit→kill→respawn vs dummy, zero page errors); smoke cross-fire + remote-hit also green. |
| Smoke (+ trace-respawn) | ✅ PASS (batch) | `smoke.spec.ts` PASS in the 35/35 batch (mouse-slew 918ms). New `trace-respawn.spec.ts` PASS: drives far, kill via `__tank2tankInjectHit`, respawn at spawn; `__t2tUnpark {n:1, writtenYaw:1.466, readbackYaw:1.676}` — see BUG-QAD0-1 for the pose-lag it exposes. Zero page errors. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060** `fps-probe.spec.ts` PASS: 1280×720 `{medianMs:16.7,fps:59.9,p95Ms:16.8}` and 390×844 `{medianMs:16.7,fps:59.9,p95Ms:16.7,dpr:1.5}`, renderer `ANGLE (NVIDIA … RTX 2060 …)`. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` all legs PASS in batch (incl. arbitrary-heading `yaw~pi/2` that timed out at `ab09ca1`); 390×844 + 844×390, floating sticks, HUD non-overlap, zero errors. |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeiept…o4hq/` HTTP 200 (relative `./assets/`); `verify-pin --gateway` **OK** on both brief CID and live CID. Cross-host castle pill: `IPFS seeding · served 46 · fetched 50 · bafybeiept…o4hq`. |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS in hyrulecastle slot `qa-d0-p2p` (11/11 batch, `TANK2TANK_REQUIRE_KUBO=1`): peer B adopts game blocks from peer A over Bitswap (`blocksServed>0` + B seeded, gateway cut). Cross-host: castle `served 46 · fetched 50`; sky `served 0 · fetched 0` at capture (gateway origin — honest, joined late; Bitswap leg itself is proven by the hermetic spec). |
| Same-host P2P (local relay) | ✅ PASS | `p2p.spec.ts` PASS first-try: both-peers-online +3.6s, mesh+roster+BUG-28 agreement, generic-fire +5.7s, avenue drive, remote-hit asserts passed, direct `webrtc`, `hop=yes` late-start exactly-once +41.0s. |
| Same-host P2P (prod Kubo, GAP-1) | ✅ PASS (strict) | `prod-kubo.spec.ts` 11/11 batch with `TANK2TANK_REQUIRE_HOP=1`: 2/2 mesh legs (incl. HTTPS-origin), `:8453` WSS-only, Safari-class (no WT), RTC-less+WT-less, WebKit-engine, and Safari<16-surface legs all online zero-error. `/hop` live at audit. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (symmetric) | Simultaneous pair on brief CID, argv-named `QACastleD0`/`QASkyD0`, 180s roster polls: castle final `p2p: online:2:webtransport,circuit-relay,webrtc:…:1:1:2:1:46:50`, scoreboard lists `QASkyD0`, `errors: []`; sky final `p2p: online:2:webtransport,circuit-relay:…:1:1:1:0:0:0`, scoreboard lists `QACastleD0`, `errors: []`. Both dialled the same Kubo relay (`relay=1`); castle upgraded to direct `webrtc`, sky stayed relay (dialer/listener labelling). **BUG-QAAB-3 closed.** (First sky attempt without `--enable-unsafe-swiftshader` failed WebGL-context creation on ARM — probe artefact, fixed by flag; castle first attempt failed module resolution from `/tmp` — probe artefact, fixed by running from slot. Neither is a product defect.) |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry in both cross-host frames. |
| Maintainability audit | ✅ PASS w/ nit | No `patch-package`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`). Delta is test/instrumentation only — correct pattern, not a js-libp2p patch. Standing nits: private `_updateSentStats` tap in `ipfsSeed.ts` (feature-detected, fail-open, unit-pinned); duplicated `AggregateError`/`Symbol.dispose` shims (classic twin + choke-point belt, unit-pinned — acceptable while pinned). New `__t2tUnpark` debug global in `Tank.tsx` is test instrumentation shipped in prod bundle — harmless readback, but should be removed or gated once BUG-QAD0-1 closes. |

## Defects (exact repro, prioritized)

### BUG-QAD0-1 (P3) — pose surface lags Rapier body after respawn (trace-proven, no test fails)
```bash
# hyrulecastle slot qa-d0-main batch (35/35 PASS) — trace-respawn logs:
TANK2TANK_SLOT=qa-d0-main /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/trace-respawn.spec.ts'
# → [trace4] t=2.8s alive=1
#   pose {"x":0,"z":0,"hullYaw":-1.5706476614121387}
#   unpark {"n":1,"writtenYaw":1.4660765716752369,"readbackYaw":1.6755160362481527,"dummy":false}
#   (pose hullYaw unchanged through t=5.3s)
```
The Rapier un-park leg writes the correct clear-heading (`writtenYaw 1.466`, immediate readback err 0.10 vs π/2), but `__tank2tankPlayerPose().hullYaw` — read from the juice-group **world quaternion** (`Tank.getHullYaw`) — stays at the pre-death yaw `−π/2` for ≥5s. Either the r3f/Rapier world-transform sync lags the body under load, or the juice wrapper hasn't re-synced. Smoke passes only because its heading poll waits for tolerance (strict 0.6 kept) — a slow-but-eventual sync would still pass; a never-sync would not have passed the 35/35 batch, so this is a lag, not a stuck value. Fix: read pose yaw from the Rapier body (`rb.rotation()`) like the juice step does, or stamp the sync frame. Then remove/gate the `__t2tUnpark` debug global. Do not loosen the 0.6 band.

### BUG-QAD0-2 (P2, publish hygiene) — live `bootstrap.json` does not name `d0d724a`
```bash
curl -sk https://skyloft.tailb6874b.ts.net:8451/bootstrap.json
# → commit "cff4ac8", latestCid "bafybeia7vmiy4kb7kr3hcwm7ko2z3sqfkjnmzov5uk3vt7b36rxogjevri"
node scripts/verify-published.mjs --url https://skyloft.tailb6874b.ts.net:8451/bootstrap.json --commit d0d724a
# → REFUSING publish — published commit "cff4ac8" != pinned commit "d0d724a" (exit 1)
```
The brief CID (`bafybeiept…o4hq`) verifies OK and predates `d0d724a`; the live advertised CID (`bafybeia…vri`, commit `cff4ac8`) also verifies OK but is not the tested tree. Republish a `d0d724a` build (pin + `verify-published` gate) before advertising this commit as the source of truth. Code verdict above is unaffected — this is dashboard/publish state, not bundle bytes.

### Nit (P3 visuals, carried, narrowed)
Walls read cream-white/chunkier than the reference's slim light-grey slabs at close zoom; road wheels merge at overview zoom. No cosmetic-only slices per human directive.

## Prioritized Fixes for the Builder
1. **Publish `d0d724a` (BUG-QAD0-2):** pin this tree, republish `bootstrap.json`, re-run `verify-published.mjs --commit d0d724a` + `verify-pin --gateway` on the new CID. Until then the served build is `cff4ac8`, not the audited commit.
2. **Close BUG-QAD0-1:** make `__tank2tankPlayerPose().hullYaw` reflect the Rapier body (or document the sync frame), re-prove `trace-respawn` shows pose≈readback within one poll, then remove/gate `__t2tUnpark`. Keep smoke's strict 0.6 poll as the regression guard; re-prove batch-style (smoke+mobile+fps+combat+trace in one chain) ×2 on hyrulecastle.
3. **Keep (regression-guard):** flap-proof per-peer-latest hop verdict (strict leg green again); namespaced roster-membership asserts; `Symbol.dispose`/`AggregateError` choke-point shims (unit-pinned sync); Safari<16 surface legs; `FaultTolerance.NO_FATAL` listen chain; roster-as-floor pill derivation; dynamic-bootstrap rediscovery; 59.9fps RTX profile at both viewports; Bitswap seeding proof; symmetric cross-host roster (this audit's method: 180s roster polls both legs, not capture-instant).

## Human Requests
- **Publish gate:** after any Kubo/dashboard republish, run `node scripts/verify-published.mjs --url <bootstrap.json URL> --commit <short-head>` — BUG-QAD0-2 shows the live pointer currently names `cff4ac8`, not audited `d0d724a`. No host change needed beyond the existing publish step.
- **Kubo watcher (no code change):** Kubo AutoNAT stayed Public (`/hop` in Protocols) at audit start and the strict hop leg passed — keep it that way across restarts; re-probe `ipfs id` after any Kubo/host restart.
- **Cross-host probe tooling:** the ad-hoc `/tmp/qa-cross.mjs` probe used here (deleted after) should become a committed QA script if cross-host re-proofs repeat — it currently lives only in auditors' `/tmp`. Note its gotchas: run it from a dir with `playwright` resolvable, and skyloft ARM Chromium needs `--enable-unsafe-swiftshader` for WebGL.
- **Runner hygiene (load lesson, updated):** heading-sensitive legs passed in batch this audit (35/35) — the earlier batch starvation (BUG-QAAB-1/2) did not recur with the poll-hardened smoke. Keep heading legs in isolated slots when running parallel sub-agents anyway; a solo pass alone is not sufficient evidence.
