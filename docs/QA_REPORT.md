# QA Report — Tank2Tank @ `82d815a`

- **Tested Commit:** `82d815a0b83a36df111f094bbd458d4ee0d15c91` — merge of `5e67a1b` (dynamic-bootstrap hard deadline, hung `./bootstrap.json` probe) on `e422ca2`/QA@`e230c4b`; delta since `e230c4b` also `4891eaf` (TOP MISSION A: slim flat-top wall slabs 0.60u/0.09r/0.06-bevel), `e2da24e` (bootstrap-dial hard deadline), `aff896a` (seed-leg deadline). Branch `t3/831df424`, worktree `/home/yeshey/.t3/worktrees/tank2tank/t3-831df424-c311a99b029a63dd` (protected via `/tmp/tank2tank-qa-wt.txt`, first command).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060 `chromium-gpu`, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa-82d-visual`, `qa-82d-p2p`, `qa-82d-p2p2`, `qa-82d-xhost{,2,3}`; **`skyloft`** (`flock -w 300/600 /tmp/tank2tank-browser.lock` + `nix develop` + `npm ci`) for local build/unit + sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK; castle online all run. Note: sky-leg flock initially starved ~14 min behind another lane's local smoke run (first cross-host attempt invalid — castle leg alone, never rostered); rerun clean below.
- **Pinned CID tested:** live `:8451/bootstrap.json` commit `82d815a`, CID `bafybeigow6ubiarird4dq2non5yoa4zj24vtd6djckjsyy3jk5pvhyjtd4`. `verify-published --commit 82d815a` → **OK**; `verify-pin --gateway …:8452 <CID>` → **OK**; Kubo `pin/ls` shows CID recursive. Kubo PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, **`/hop` absent** (only `/stop`) at every probe this run.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (only file in `docs/reference/`; deleted close-up never referenced).
- **Screenshots (committed):** `fps-82d815a.png` + `fps-82d815a-mobile.png` (fresh hyrulecastle fps-probe frames @82d815a), `latest-82d815a.png` (smoke respawn frame), `latest-failure.png` (smoke solo failure frame).

## Verdict: **PARTIAL**

Net/IPFS core is strong (Bitswap seeding proven, same-host P2P solo PASS with direct-WebRTC+hop, cross-host simultaneous roster both ways, pin/published gates OK, zero page errors in every passing leg, 59.9fps p95 16.7ms). Two defects keep it PARTIAL: **(1) smoke respawn instability NOT fixed — 0/2 this run (respawn heading err = π/2 solo + marginal juice-deflection miss in batch); BUG-QAE230-1 recurs at 82d815a. (2) Kubo `/hop` still absent — strict prod-hop leg unproven (host AutoNAT flap, third audit in a row).** Plus a flaky first `p2p.spec.ts` aimed-hit failure (constant alignErr 0.066 vs 0.06 gate; solo rerun PASS).

### vs prior audit (`e230c4b` PARTIAL)
- Unit 553→**559**. Build/lint clean. FPS target holds (59.9fps, p95 16.7/16.8ms desktop+mobile driving).
- BUG-QAE230-1 (smoke respawn 3/3 fail @e230c4b) → **STILL FAILING 0/2** @82d815a (π/2 heading solo; juice 0.947 batch). No respawn-fix commit in delta — expected, Lane 1 slices were visuals/deadlines.
- BUG-QAE230-2 (`/hop` flap) → **STILL ABSENT** all probes (start/mid/end). Mesh via Kubo still works; direct-WebRTC-through-prod-Kubo upgrade remains unproven in prod topology (local-relay hop=yes proven solo).
- Wall slimming (`4891eaf`) → **visible improvement**: flat-top grey slabs in fresh frames, closer to reference (see Visuals).
- Deadline chain extended (`5e67a1b` dynamic-bootstrap, `e2da24e` dial, `aff896a` seed): no CONNECTING/boot strands observed in any leg; source guards unit-pinned.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **skyloft** `nix develop` + `npm ci` + build (18.7s, chunk warnings only) + lint clean; **hyrulecastle** slots build 6.9–13.5s ✓. |
| Unit tests | ✅ PASS | **559/559** (11 files) both hosts (netClient 149, constants 225, ipfsSeed 81, bitswapProbe 33, pinVerify 14, protocol 14, combat 11, testAim 11, peerId 8, maze 7, remoteWorld 6). |
| Visual fidelity vs `arena-view.jpg` | ✅ PASS w/ nits | `fps-82d815a.png`: 45° elevated iso, white fine grid, **slim flat-top grey walls (4891eaf landed — flat tops/bright rims vs reference slabs)**, soft shadows, saturated-blue rounded tank (domed turret, charcoal treads, wheels), circular radar, pill HUD. Nits: walls still slightly cream/warm; mobile 390×844 name pill + P2P pill truncate (`FPS PHONE LVL. 1 - FAS…`, `P2P RELAY ONLY 0 play`) — nothing occludes radar/HP. Zero console/page errors all legs. |
| Infinite maze | ✅ PASS | Maze unit tests in 559; identical spawn geometry across legs/peers (shared-seed determinism). |
| Minimap / radar | ✅ PASS | Circular radar walls+heading+blips desktop+mobile; remote blips via roster in P2P/cross-host legs. |
| Combat | ✅ PASS | `combat-loop.spec.ts` PASS 19.5s; p2p remote-hit loop PASS solo (below). |
| Smoke (respawn cycle) | ❌ FAIL 0/2 | See BUG-QA82D-1. Batch: juice deflection 0.947<1. Solo: respawn heading π/2. |
| Performance (FPS) | ✅ PASS | **hyrulecastle RTX 2060**: desktop `{n=480, median 16.7ms, 59.9fps, p95 16.7ms, dpr 1.5}`, mobile driving `{16.7ms, 59.9fps, p95 16.8ms}`. |
| Mobile touch | ✅ PASS | `mobile-touch.spec.ts` **30/30** hyrulecastle (screen-relative sticks, floating origins, FIRE-only, HUD non-overlap). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | `:8452/ipfs/bafybeigow…td4/` 200; `verify-pin` + `verify-published` OK (commands in header). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS 22.1s strict: A fetched DAG from Kubo gateway, B `abortedBlocks>0` (gateway-cut), B seeded from A alone, A `blocksServed>0` (field 8), `errsA==errsB==[]`. Cross-host both legs fetched 50 blocks (status field `:50`). |
| Same-host P2P (local relay) | ⚠️ PASS solo / flaky batch | Run 1 (with bitswap, slot qa-82d-p2p): **FAIL** aimed-hit — mesh+roster+BUG-28 +4.4s, generic-fire +6.4s, avenue +36.5s, then 11 attempts SKIP unaligned `alignErr=0.066` constant (gate 0.06, `testAim.ts:17`), `shellA=0`, B hp100, exit +100.4s. **Solo rerun (qa-82d-p2p2): PASS 49.4s** — both-online +3.1s, mesh+roster +3.1s, generic-fire +5.2s, avenue +36.5s, remote-hit attempt 1 `alignErr=0.019` aimedShells=1 seen=true, `Hit by Alpha!`, **direct webrtc + hop=yes late-start exactly-once +49.1s**. Flake, not deterministic regression (constant 0.066 ≈ steady-state offset 0.34° over gate). |
| Same-host P2P (prod Kubo) | ⚠️ PARTIAL (strict hop unproven) | Kubo `/hop` absent at all probes (`Protocols` has only `/stop`), so strict `REQUIRE_HOP=1` leg correctly not run (would be `host-no-hop` GAP-1 as @e230c4b). Prod mesh itself proven via cross-host + bitswap legs (`online:1:webtransport`, roster both ways). |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (probe-tooling nit) | Simultaneous `scripts/cross-host-probe.mjs` pair on live CID (:8452), `QASky82b` (sky, flock) + `QACastle82c` (castle slot qa-82d-xhost3), 150s holds: **castle rostered sky +6.6s**, remote=1 for 26 samples; **sky remote=1 from +37.5s with `QACastle82c` on board** for 21 samples (sky's `--expect` named the earlier `QACastle82b` callsign, so its exit code/string match missed despite roster — QA tooling error, board-proven). Castle LOST sky +136.8s/FINAL rostered=false coincides with sky probe ending (~+156s on its own clock; castle3 joined ~40s later) — peer-exit, not proven flap this run. FINAL both `online:1:webtransport`, **errors=0 both**, 50 blocks fetched each. (First attempt invalid: sky leg starved on shared flock behind another lane, castle alone 150s `FINAL rostered=false errors=0` — discarded.) |
| Maze agreement between peers | ✅ PASS | Shared-seed determinism (unit) + identical spawn geometry both cross-host legs; BUG-28 agreement in p2p solo PASS. |
| Maintainability audit | ✅ PASS | No `patch-package`/`patches/`/`overrides`/`file:` deps; exact upstream pins held (`libp2p 3.5.6`, `helia 7.2.1`, `@libp2p/webrtc 8.0.2`, `@helia/bitswap 4.0.22`, `@playwright/test ^1.64.0`). New deadline wrappers (`withDynamicBootstrapDeadline`, dial/seed deadlines) are bounded app-side races around upstream APIs with source-guard unit tests — correct pattern, not a js-libp2p patch. `AbortSignal.timeout` Safari shim restores original after use (unit-pinned). |

Sub-agent evidence: [QA 82d visual/build/smoke](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A718b37dd-e336-45bd-96a4-bd63669a8a70%3Adelegate-task%3A2431168c-689f-439d-847a-4fbfaceaef54) (559 unit, fps 59.9/p95 16.7, smoke 0/2); [QA 82d p2p/ipfs/prod](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A718b37dd-e336-45bd-96a4-bd63669a8a70%3Adelegate-task%3Ae2afb7d8-4bd9-4059-b379-ed51af112d0c) (bitswap PASS, p2p batch FAIL alignErr 0.066, hop absent); [QA 82d p2p recheck](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A718b37dd-e336-45bd-96a4-bd63669a8a70%3Adelegate-task%3A77bb0382-4d87-4254-969e-cbd1dca9b12a) (p2p solo PASS direct-webrtc hop=yes). Cross-host pair + pin/published + build/unit sky leg by QA owner.

## Defects (exact repro, prioritized)

### BUG-QA82D-1 (P1) — smoke respawn cycle still unstable: heading err = π/2 (solo) + juice deflection marginal (batch) — recurrence of BUG-QAE230-1
```bash
TANK2TANK_SLOT=qa-82d-visual /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh \
  bash -c 'npm run build && npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/combat-loop.spec.ts tests/fps-probe.spec.ts --reporter=list'
# batch: ✘ smoke.spec.ts:308 juice never deflected — Received 0.947 (<1, 15s poll)
# solo rerun: ✘ smoke.spec.ts:735 respawn heading — Received 1.5711 rad (err vs π/2, 10s poll; mouse-slew 180° in 919ms passed)
```
Now 0/2 here + 0/3 @e230c4b. The poll-hardened heading assert (`#29953707`, 10s strict 0.6) still never enters band on solo run → hull genuinely stranded ~90° off east avenue on some respawns (pre-death-yaw / kinematic-park class, `1daadec`). Juice miss is separate/borderline (0.947 vs 1.0; springs may need slightly larger accel pitch or longer ramp under load — do not just lower assert without checking feel). Fix: single-authoritative respawn heading write under kinematic park (order vs stepper), clear drive latch in `respawn()`, add N=10 respawn stress (heading+stillness, `bodyYaw` vs `renderedYaw` probe). Proof: smoke solo ×5 green on hyrulecastle. Evidence: `latest-failure.png` (tank alone, no maze context at respawn frame).

### BUG-QA82D-2 (P1 host, GAP-1 recurrence ×3 audits) — Kubo advertises no `/hop`
```bash
curl -s -X POST http://127.0.0.1:5001/api/v0/id   # Protocols: only /libp2p/circuit/relay/0.2.0/stop (all probes this run)
```
App-side correct (local-relay hop=yes exactly-once solo; browsers wait on reservation). Host AutoNAT still flapping Private↔Public. Restore AutoNAT public + hop advertisement durably, re-probe `ipfs id` before strict legs. Until then direct browser↔browser WebRTC through prod Kubo unproven (mesh via Kubo gossipsub/WebTransport works — cross-host + bitswap legs).

### BUG-QA82D-3 (P2 flake) — p2p aimed-hit align gate borderline: constant 0.066 rad steady-state offset
Batch run: 11/11 attempts SKIP `alignErr=0.066` (gate: strict `<0.06`, `src/lib/testAim.ts:17-19`, sustained×3), `desired=-1.636 turretYaw=-1.702`, `shellA=0`. Solo rerun first attempt `0.019` PASS. Constant (non-decaying) error suggests turret settles to a small steady-state offset vs re-projected desired under some geometry/load (mouse-move quantization / refresh cadence / slew deadband), occasionally landing just outside gate forever. Fix test/product: widen sustained gate slightly (e.g. 0.08) with damage-proof still required, or log turret-vs-desired trace on SKIP; check slew deadband in turret controller. Not a mesh regression.

### Nit (P3) — mobile HUD pill truncation @390×844
Name pill (`FPS PHONE LVL. 1 - FAS…`) + P2P pill (`P2P RELAY ONLY 0 play`) clip at portrait width; radar/HP/sticks unaffected. Ellipsize/wrap or shrink pills below 420px.

### Nit (P3 QA tooling, own goal) — cross-host probe callsign mismatch
Sky leg `--expect QACastle82b` vs actual `QACastle82c` made sky exit 1/FINAL `rostered=false` despite board roster. Future pairs: fix both callsigns before launch; also start sky leg first and check flock holder before timing castle leg (shared `tank2tank-browser.lock` can starve ~15 min behind other lanes).

## Cleared / holding since `e230c4b`
- ✅ FPS: 59.9fps p95 16.7ms desktop+mobile driving (held).
- ✅ Deadline chain extended (dynamic-bootstrap/dial/seed): no boot/CONNECTING strands in any leg.
- ✅ Publish hygiene: live bootstrap == `82d815a`/CID above, both verifiers OK.
- ✅ Wall slimming visible vs reference (flat-top slabs).

## Prioritized Fixes for the Builder
1. **BUG-QA82D-1 (P1):** respawn stability slice (single-authoritative heading post-park, latch clear, N-respawn stress). This is now the top blocker — 0/5 across two audits.
2. **BUG-QA82D-2 (P1 host):** durable Kubo AutoNAT Public + `/hop`; keep strict-hop leg in every audit.
3. **BUG-QA82D-3 (P2):** aim-gate steady-state offset (test gate or slew deadband) — p2p batch should be green without solo rerun.
4. **Keep (regression-guard):** deadline chain; fps asserts ≥55/≤20ms in-spec; publish gate (`verify-published` == HEAD); mobile 30/30.
5. **Visual nit (P3):** mobile pill truncation; walls slightly warm vs reference — opportunistic only, do not regress FPS/respawn.

## Human Requests
- **Lane 1:** BUG-QA82D-1 respawn stability (kinematic park × heading/latch); juice deflection feel check under load (0.947 marginal); mobile pill truncation.
- **Lane 0:** BUG-QA82D-3 aim-gate offset (0.066 steady-state vs 0.06 gate). No net code change needed for hop (host-side).
- **Host/Kubo watcher:** AutoNAT `/hop` absent for third consecutive audit — make AutoNAT public durable and re-probe `ipfs id` Protocols before next strict run.
