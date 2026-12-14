# QA Report — Tank2Tank @ `7f0201a`

- **Tested Commit:** `7f0201a348ded363e310161281da4a0e99092f6e` — `fix(L1#29953592): touch sticks/FIRE release on blur/tab-hidden`, over `ee77ca4` (blur clears latched keys), `2d73bfd` (mobile spec boundingBox poll), `ad3b941` (FIRE pointerIds), `7d4467a` (BUG-2 walk loads the DAG: allowLocal/Insecure same-origin gateway + cat-drain), `465cdf4` (combat-loop E2E). Prior QA @`3d68165` was PARTIAL.
- **Branch / worktree:** `t3/8d3db6e3` at `/home/yeshey/.t3/worktrees/tank2tank/t3-8d3db6e3-13ecf47eebc4af0c`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`). Load avg 7–14 throughout (concurrent agents' Playwright runs on same host — a documented confound for every timeout below; several fixed relay/preview ports were held by *other* worktrees during this audit). **`hyrulecastle` unreachable:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout at start and end — cross-host skipped per directive, `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeie2ccvtolcv26stcvgu434jkrs45bgmiyg6ktozdawwwhoyg4aag4` — recursively pinned ✅ (Kubo probe: 664 pins, 84 recursive), `:8181` + HTTPS `:8452` 200, `bootstrap.json` in CID 200 on both gateways, `:8451/bootstrap.json` reports `commit:"7f0201a"` + same CID, and **byte-identical to fresh `7f0201a` dist** (index.html asset hashes `index-CXzTKrJB`/`vendor-libp2p-U5KQ8Qh7`/`vendor-three-BBKPKMcX`/`vendor-rapier-BodjHcp2` match). Pin is fresh ✅.
- **Method:** 2 parallel read-only sub-agents (code audit of `3d68165..7f0201a`; Kubo curl probe) + parent sequential runs: build/lint/unit, smoke+mobile+combat-loop E2E, prod-kubo E2E, and a 126s gateway peer probe from the HTTPS CID page. No app source modified; only this report + `docs/screenshots/{latest-7f0201a,gw-7f0201a}.png`.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg`.

## Verdict: **PARTIAL**

Solid and improved: build/lint/**123/123 unit** ✅, visuals ✅, smoke ✅, mobile ✅ (incl. the previously-flaky landscape), combat-loop ✅ on re-run (hit→kill→respawn vs dummy), BUG-13 ✅, prod gateway load ✅ zero console errors, BUG-2 walk **now genuinely loads blocks** (`7d4467a`: fetched counter climbs 1→21 within 126s on the gateway peer — progress vs @3d68165's stuck `fetched 16`).

Why PARTIAL, not PASS:
1. **BUG-15 (P0, still open) — no peer ever sees another peer this run, again.** Production Kubo mesh failed both topologies: WS-origin peers both connect to Kubo but `remote-count` stays `0` @90s; HTTPS-origin peer **never came online via webtransport** @90s (`P2P CONNECTING… 0 players · 0 relay`). This is the 3rd consecutive commit where the two-peer claim is not re-verified. Host load 7–14 is a confound that cannot be excluded, but the full claim (discovery, direct-WebRTC upgrade, cross-fire) remains unproven at this commit. Audit confirms suspect stands unchanged: `netClient.ts:502` awaits full Helia startup before `peer:connect` registration (`:509`) and `dialBootstrap()` (`:550`) — no fix in this range.
2. **BUG-2 (P0, live half improved but not closed).** Gateway peer @126s: `online:1:webtransport:…:1:0:0:0:0:21` (seeded:served:fetched = `0:0:21`), pill stuck on `IPFS fetching · fetched 21`. The `7d4467a` fix works — blocks now actually enter the store via the cat-drain — but the walk still hasn't finished at 126s, so `seeded` never flips and **no block was wire-served to a peer** (`served=0`, `ipfsVerified=false`). No `@helia/verified-fetch`/SW. Audit also flags: walk errors are swallowed and `seeded=true` is set unconditionally after the walk, so a partial walk can report seeded with missing chunks.
3. **combat-loop is flaky under load** — first run died on `data-hp` expected `"0"` got `"100"` at `combat-loop.spec.ts:241` (respawn raced the 2s assert; the spec's own comment acknowledges this race), passed on re-run. Test-robustness defect, not a product defect, but it will keep producing red CI on a busy host.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 all steps. `base:'./'` ✅; chunk warnings only (rapier 2.1MB, libp2p 925kB, three 697kB). Fresh dist == pinned CID. |
| Unit tests (`npm run test`) | ✅ PASS | **123/123** (constants 60, netClient 15, ipfsSeed 13, protocol 8, peerId 8, maze 7, combat 7, remoteWorld 5). New ipfsSeed tests cover cat-drain self-yield cases. |
| Smoke E2E (`smoke.spec`) | ✅ PASS | Passed in combined run; zero page errors; shell fired; blur-phase asserts (new in `ee77ca4`). Screenshot `latest-7f0201a.png`. |
| Mobile E2E (`mobile-touch.spec`, 390×844 + rotate + 844×390 hasTouch) | ✅ PASS | All 3 passed in one run — including landscape, which previously flaked on null `boundingBox()` (fixed via poll in `2d73bfd`). FIRE pointerIds two-finger phase (`ad3b941`) + blur release (`7f0201a`, `__tank2tankTouchInput` negative control) pass. |
| Combat-loop E2E (`combat-loop.spec`) | ⚠️ PASS w/ flake | Run 1: FAIL `data-hp` `"100"`≠`"0"` @`:241` (respawn raced the 2s assert window under load 12+). Run 2 (alone): PASS — hit→kill→respawn vs dummy, kill feed, zero errors. Product behaviour correct; assert window is the defect. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS | `latest-7f0201a.png` + `gw-7f0201a.png`: spacious 45° diagonal iso, white grid floor at 45°, thick rounded off-white/gray walls all sides, soft studio shadows, blue rounded toy tank with charcoal treads, faint tread tracks, pill HUDs (name/level, scoreboard, HP+READY, P2P/IPFS pill), circular radar. 5 wheels not countable at SwiftShader res. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; `WORLD_SEED=1337`, per-block backtracker+braid, cross-block boundary agreement, no `Math.random` in gen path. Congruent spawn geometry across shots. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Walls fill disc, player centred in desktop + gateway shots. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | Smoke shell; combat-loop kill+respawn vs dummy; mobile sticks+FIRE. Cross-peer fire not reached (no mesh). Remote-shell receipt still unasserted by specs. |
| IPFS fetch (gateway load) | ✅ PASS | CID recursive pin ✅; `:8181`/`:8452` 200 for `/`, index, all assets, `bootstrap.json`; headless peer entered arena from HTTPS `/ipfs/<CID>/`, HP100, **zero console/page errors in 126s**. |
| IPFS browser seeding (Helia/Bitswap) | ❌ **FAIL (BUG-2 live half)** | Gateway peer @126s: seeded/served/fetched = `0/0/21`, pill `IPFS fetching`. `7d4467a` genuinely loads blocks now (fetched climbs steadily — audit-verified upstream-correct: `allowLocal`/`allowInsecure` scoped to same-origin only, cat-drain matches `@helia/unixfs` self-yield semantics), but walk doesn't finish → `seeded` never flips → no wire-served block proven. |
| Same-host P2P via local relay (`p2p.spec`, :14001) | ⏭️ **NOT RUN** | Port :14001 was held by another worktree's agent for most of the audit (BUG-16, still open); the equivalent prod-Kubo two-peer tests below cover the mesh claim and failed. |
| Same-host P2P via production Kubo (`skyloft`) | ❌ **FAIL 2/3 this run** | Test 1 (WS origin): both peers online+relay=1, `remote-count` 0 @90s → test timeout 120s (`prod-kubo.spec.ts:44`). Test 2 (HTTPS/WebTransport): peer A `P2P CONNECTING… 0 players · 0 relay`, never online via webtransport @90s (`:118`). Test 3 (BUG-13 single peer): ✅ PASS. Kubo itself healthy (sub-agent: 89 swarm peers, both pubsub topics subscribed, pin recursive, `tank2tank-pubsub-forward` running). Load 7–14 confound noted — but 3rd consecutive red commit for the mesh claim. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×2 (start + end). `crossHostVerified:false`. |
| Mobile / touch | ✅ PASS | See mobile row. Blur/tab-hidden release (`7f0201a`) verified by spec's negative control. |
| Maintainability / upstream audit | ✅ PASS w/ nits | No js-libp2p patches/forks/`overrides`; exact pins held. `7d4467a` uses public Helia APIs correctly (audit-verified against installed upstream source). Remaining fragile seams (pre-existing): private `Network._updateSentStats` tap (`ipfsSeed.ts:112-128`, feature-detected, fails silent), counting-blockstore Proxy, `as never` casts. NEW LOW from audit: keyboard latch can resurrect on re-enable after death if key released while disabled (`useTankControls.ts:24` early-return; TouchControls already clears — keyboard hook is asymmetric). `^`-ranged three/rapier deps; unused `greenlet`; rapier 2.1MB chunk. |

## Prior-bug status

| Prior bug | Status at `7f0201a` |
|---|---|
| BUG-2 Helia seeding | ⚠️ **Improved, still not proven live.** `7d4467a` cat-drain genuinely loads chunks (fetched 0→21 live, zero errors); per-connect re-announce wired. But walk never completes within 126s → `seeded=0`, `served=0`. Audit nit: `seeded=true` set unconditionally post-walk even if chunks failed. Verified-fetch/SW still absent (trustless-gateway broker is the maintained equivalent — acceptable). |
| BUG-11 Helia peerstore/roster | ✅ Kept: canonical PeerId code + tests; single-peer runs show clean canonical IDs. |
| BUG-12 WebRTC upgrade/label | ⚠️ **Still unproven**: every 2-peer spec fails at `remote-count` before the upgrade poll. |
| BUG-13 bootstrap.json | ✅ Kept: in-CID 200 both gateways; BUG-13 E2E ✅ PASS this run. |
| BUG-14 sun rig | ✅ Kept: smoke asserts rig follows off spawn; passed. |
| BUG-15 two-peer mesh | ❌ **Still open, 3rd consecutive commit.** Local relay not re-run (port held by concurrent agent, BUG-16); prod-Kubo failed both topologies. Audit: `netClient.ts:502/509/550` ordering unchanged — prime suspect not exonerated. |
| BUG-16 fixed relay ports | ❌ **Still open**: :14001/:14002/:14003 collided with other worktrees' agents during this audit (another agent's `p2p.spec` on alternate ports 4178/14001 ran concurrently). |
| Camera / mobile / stale pin | ✅ All kept. Pin byte-identical to fresh dist. |

## Defects (exact repro, prioritized)

### BUG-15 (P0) — two-peer mesh never completes (production Kubo, both topologies)
```bash
uptime   # load avg 7-14: concurrent agents' builds/E2E on skyloft (confound — see below)
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts'
# [1] WS: A+B online relay=1 ok, remote-count 0 @90s -> test timeout 120s (line 44)
# [2] HTTPS: A stuck "P2P CONNECTING… 0 players · 0 relay", never online via webtransport @90s (line 118)
# [3] BUG-13 single peer: PASS (zero console errors)
```
Single-peer paths (connect, bootstrap, WebTransport on gateway probe, zero-error) all work; only *peer-to-peer discovery/state flow* fails, in both topologies. **First action: re-run on an idle host (pause other agents, or hyrulecastle when online) before touching code.** If red clean: (1) make Helia startup concurrent/non-blocking so `peer:connect` registration (`netClient.ts:509`) and `dialBootstrap()` (`:550`) don't wait on `startIpfsSeed` (`:502`); (2) check pubsub-peer-discovery timing under SwiftShader CPU contention; (3) bisect `4157c6b..HEAD` (prod-HTTPS meshed @4157c6b). **Do not weaken timeouts to mask it.**

### BUG-2 live half (P0) — walk loads blocks but never finishes; seeded/served stay 0
Gateway peer (HTTPS `:8452` `/ipfs/bafybeie…aag4/`, name `QaGw7f0201a`, 126s sample):
```
0s   connecting:0:::0:0:0:0:0:0  ipfs=IPFS idle
59s  connecting:0::12D3KooWBMaf…:0:0:0:0:0:0  fetching · fetched 0
72s  online:1:wss:…:1:0:0:0:0:1   fetching · fetched 2
86s  online:1:webtransport:…:1:0:0:0:0:6  fetched 6
126s online:1:webtransport:…:1:0:0:0:0:21 fetched 21   ERRORS=[]
```
Progress vs @3d68165 (stuck at fetched 16): the `7d4467a` cat-drain works. But seeded/served remain 0 because the walk hasn't completed — which also means the per-connect re-announce has nothing to announce. Fix direction: budget-cap the walk well under test windows, flip `seeded` incrementally per-CID as blocks land (and only when the CID's chunks actually landed — current code sets it unconditionally), consider a pin-time block manifest. Gate: gateway-blocked second peer boots via Bitswap, first peer network-`served>0`.

### BUG-17 (new, P2 test-infra) — combat-loop `data-hp=0` assert races the 2.5s respawn
Run 1 failed at `combat-loop.spec.ts:241`: expected `data-hp="0"`, received `"100"` — the dummy respawned inside the 2s assert window (RESPAWN_DELAY=2.5s < detection lag under load). The spec author already documented this race in comments; the `data-hp` assert is still gated only on `data-alive==='0'` at poll time, not on freshness. Fix: drop the `data-hp` assert (the `data-kills` increment + kill-feed + respawn-to-100 asserts already prove the kill) or capture hp in the same poll that observed death. Re-run alone: PASS.

### BUG-16 (P2, carried) — fixed relay/preview ports collide across concurrent agents
`:14001` (:14002/:14003 likewise) and `:4173` are hard-coded in specs/config; this audit lossily overlapped with another worktree agent's `p2p.spec` run (alternate ports 4178/14001). Fix: dynamic ports (relay already returns bound addr) or env override; `trap` cleanup in harness.

### P3 residuals
Keyboard latch resurrects on re-enable if key released while disabled (`useTankControls.ts:24` — audit LOW; one-line clear-on-disable fix, asymmetric vs TouchControls). Direct browser↔browser WebRTC through Kubo topology still unproven (gated on BUG-15); remote-shell receipt unasserted; long-drive maze soak + real-GPU FPS not done; rapier 2.1MB chunk; unused `greenlet`; `^`-ranged three/rapier deps; `:8453` WSS listed in in-CID `bootstrap.json` but dead host-side (Serve 404, self-flagged in its own notes).

## What IS solid (keep)
`7d4467a` is the right fix, correctly scoped to public upstream APIs (same-origin-only trust flags, exporter-backed `ls`/`cat` walk) — and it demonstrably works live: fetched counter climbs with zero console errors. Blur-release fixes (`ee77ca4`/`7f0201a`) and FIRE pointerIds (`ad3b941`) are correct and now negative-control tested. Combat-loop proves local hit→kill→respawn end-to-end. Camera/mobile/rotate refinements all verified live. Zero dependency patches; pin fresh and byte-identical; single-peer prod paths fully green.

## Prioritized Fixes for the Builder
1. **P0 / BUG-15:** idle-host re-run of `p2p.spec` + `prod-kubo.spec` (×2 each). If red clean: unblock Helia startup from the dial flow (`netClient.ts:502` vs `:509`/`:550`), then bisect `4157c6b..HEAD`. Gate: both specs PASS incl. direct-webrtc poll. **Do not raise timeouts to mask it.**
2. **P0 / BUG-2 live:** budget-cap the walk; flip `seeded` per-CID only when chunks landed; stop setting it unconditionally post-walk. Gate: gateway-blocked second peer boots via Bitswap, `served>0` on wire.
3. **P1:** combat-loop `data-hp` assert (BUG-17); dynamic relay/preview ports (BUG-16); keyboard clear-on-disable (`useTankControls.ts:24`).
4. **P1 (human):** skyloft Tailscale Serve `:8453` WSS (currently 404 host-side) so the zero-expiry fallback in `bootstrap.json` is real; confirm durable `tank2tank-pubsub-forward` unit applied (verified subscribed this run).
5. **P3:** Kubo-topology direct-WebRTC assertion; remote-shell receipt; long-drive soak; chunk diet; pin three-stack deps; drop unused `greenlet`.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 7f0201a348ded363e310161281da4a0e99092f6e
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run lint && npm run test'
#   all exit 0; unit 123/123; dist asset hashes == pinned CID bafybeie…aag4 (byte-identical)
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/combat-loop.spec.ts'
#   smoke PASS; mobile 3/3 PASS; combat-loop FAIL data-hp race @:241 (BUG-17) — 5.1m
nix develop --command bash -c 'npx playwright test tests/combat-loop.spec.ts tests/prod-kubo.spec.ts'
#   combat-loop PASS; prod-kubo: WS mesh FAIL remote-count 0 @90s; HTTPS FAIL never online @90s; BUG-13 PASS — 6.5m
# gateway peer (HTTPS :8452 CID bafybeie…aag4, QaGw7f0201a, 126s):
#   online:1:webtransport:12D3KooWBMaf…:1:0:0:0:0:21  pill "IPFS fetching · fetched 21 · bafybeie2c…aag4"  ERRORS=[]
# Kubo (sub-agent): id 12D3KooWE22D… kubo/0.43.2, pin recursive, 89 swarm peers,
#   topics tank2tank/v1 + _peer-discovery subscribed, :8451/bootstrap.json commit=7f0201a
# hyrulecastle: ssh ConnectTimeout=4 -> timeout x2 — cross-host skipped
# cleanup: qa-gw-tmp.mjs removed; own ports 4173/14003 free; :14001/:14002 leftovers belong to concurrent agents (not killed)
```

Screenshots: `docs/screenshots/latest-7f0201a.png` (smoke wide-iso, == `latest.png` which is gitignored), `gw-7f0201a.png` (gateway peer @~126s, `P2P RELAY ONLY` + IPFS-fetching pill). No `p2p-*.png` claimed — both-peer specs failed before their screenshot step.
