# QA Report — Tank2Tank @ `0c27431`

- **Tested Commit:** `0c27431ca90356babb18db910350dfba50eb71d8` (merge of build lane; delta vs prior QA @`8ed96d0`: hybrid-device mouse-fire fix `0b1f539` — gate on `pointerType`, remote-hit exactly-once `43d1274`, plus merges).
- **Branch / worktree:** `t3/438589fa` at `/home/yeshey/.t3/worktrees/tank2tank/t3-438589fa-1a1f2f7c58338027`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`, 4 cores, load 5–18 from concurrent lanes — confound for timeouts below). **`hyrulecastle` offline:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout (checked twice). `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeigniarsrgrx2an7u5747hosx5awe5gx2bpztsfm4k6kserqturdqm` — matches live `:8451/bootstrap.json` (`commit: 0c27431`, `updatedAt 2026-12-14T10:45:52Z`) and is **byte-identical to a fresh build of `0c27431`** (IPFS probe: `dist/index.html`/`bootstrap.json` identical to in-CID copies, all asset hashes/sizes correspond; `index-xb6_7KY-.js` 449,872B, libp2p 924,901B, three 697,230B, rapier 2,102,135B). BUG-18 stays closed.
- **Method:** 2 parallel read-only sub-agents ([visual+smoke](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A429f0203-2c83-4b6e-86b2-f5d7365080db%3Adelegate-task%3A3a3cb1ee-b7ba-4711-b4a6-cec0e7238446), [IPFS+maintainability](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A429f0203-2c83-4b6e-86b2-f5d7365080db%3Adelegate-task%3Ae5ec4aaa-05ea-4bca-9b83-f8cb7f98df9e)) + parent runs on skyloft: `npm ci && build && lint`, unit, `p2p.spec`, `prod-kubo.spec` (full + HTTPS isolated rerun), smoke isolated rerun, mobile 4/4. No app source modified; only this report + `docs/screenshots/latest-0c27431.png` (+ gitignored `latest.png` copy) written.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up is forgotten entirely).
- **Sub-agent visual probe:** 0 pageerrors, 0 console.errors, 0 failed/≥400 requests in two headless-Chromium runs; drive `(0,0)→(0.47,-9.71)`, turret aims independently, Space fires (MutationObserver `shell-count=1`), sun rig follows (BUG-14 OK). Its smoke run failed at `smoke.spec.ts:232` respawn-drive under load ~15 with multiple concurrent Playwright suites — parent's isolated rerun **passed (1.2m)**, classified as load flake, not a product bug (see BUG-22).

## Verdict: **PARTIAL**

Good: build/lint/**162/162 unit**, smoke ✅ isolated, mobile **4/4**, prod WS mesh ✅, prod BUG-13 ✅, HTTPS mesh ✅ (on rerun), visuals ✅ w/ nits, IPFS fetch ✅, CID==dist ✅, maintainability ✅.

Why PARTIAL, not PASS:
1. **BUG-12 still unproven (6th consecutive QA run):** `p2p.spec` meshed via local relay this run but **neither peer upgraded to direct `webrtc` in 120s** (`p2p.spec.ts:105`). Direct browser↔browser transport remains unverified end-to-end (mesh-through-relay only).
2. **BUG-2 `served>0` live proof still missing (P0):** Helia/Bitswap code is sound and unit-proven (21 `ipfsSeed` tests), but no two-gateway-peer evidence that peer B fetched blocks via Bitswap from A.
3. **BUG-23 persists:** HTTPS prod test's strict zero-console gate fails on `ERR_QUIC_PROTOCOL_ERROR … QUIC_NETWORK_IDLE_TIMEOUT` dialing Kubo IPv4 WebTransport (mesh itself succeeded on rerun). First batch attempt also timed out at player-count under load 15 — rerun-isolated provenance: mesh ✅, console gate ❌.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm ran lint`) | ✅ PASS | Exit 0 all three; `base:'./'`, relative refs (`./assets/…`); built in 29s. Note: chunk-size >500kB warning only (rapier 2.1MB lazy vendor chunk). |
| Unit tests (`npm run test`) | ✅ PASS | **162/162** (constants 66, netClient 40, ipfsSeed 21, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5). |
| Smoke E2E (`smoke.spec`) | ✅ PASS (isolated) / ⚠️ flake under load | Isolated: 1 passed (1.2m), zero page errors. Sub-agent run failed `:232` fresh-W-after-respawn travel=0 under load ~15 + concurrent suites — load flake (manual fresh-drive OK in same probe). |
| Mobile E2E (`mobile-touch.spec`) | ✅ PASS | **4/4:** portrait twin-sticks multi-touch, rotate mid-game, landscape, entry-screen fit both orientations + live rotate. Zero errors beyond filtered WebGL noise. |
| Combat-loop E2E (`combat-loop.spec`) | ⏭️ NOT RUN this audit | Covered indirectly (smoke dummy-shot + respawn phases ✅). Matrix honesty: not executed at `0c27431` by QA this run; recommend Builder-side CI keeps it green. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS w/ nits | `docs/screenshots/latest-0c27431.png` (parent-inspected vs reference): 45° diagonal iso, white diagonal grid, thick rounded pale walls, soft shadows, sky-blue rounded tank + turret + dark barrel, tread trail faintly behind tank, puck HUDs, full-disc radar w/ heading wedge. Nits: grid coarser than ref's fine tiles; charcoal treads read as solid slab (5 wheels not discernible at gameplay zoom — visible in ref); bold floating nameplates less minimal; bottom-center P2P+hint pills slightly crowded. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; `WORLD_SEED=1337`, per-block mulberry32, shared boundary openings, spawn plaza/avenue. Same geometry both peers on spec. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Full disc, rim-clamped blips, heading wedge, centred player; remote blip seen in p2p/mobile shots. |
| Combat (drive/aim/fire/hit/kill/respawn) | ✅ PASS (local) | Smoke: shell fire, dummy shot, death→respawn phases passed. Hybrid mouse-fire fix (`0b1f539`) covered by unit suite. Remote-shell receipt/damage still unasserted by any spec. |
| IPFS fetch (gateway load) | ✅ PASS | Kubo 0.43.2 PeerID `12D3KooW…` consistent, 88 swarm peers; `:8181/ipfs/<CID>/` 200 and `:8452` HTTPS 200 identical (798B HTML); all assets 200 (sizes above); in-CID `bootstrap.json` byte-identical to `public/bootstrap.json`; pinned CID == fresh `0c27431` dist. Absolute `/bootstrap.json` on gateway root → 404 expected (client never probes it); client probes only `./bootstrap.json` once (BUG-13 stays fixed). |
| IPFS browser seeding (Helia/Bitswap) | ⚠️ PARTIAL (BUG-2 remainder) | Real implementation, unit-proven: IDB blockstore, bounded DAG walk, honest `seeded`, `fetched/served` counters, broker-drop gated on completed walk. **Live two-peer `served>0` proof still missing.** |
| Same-host P2P via local relay (`p2p.spec`) | ❌ FAIL (BUG-12) | Both peers meshed via relay (remote-count reached 1, drive/fire phases passed), then `neither peer upgraded to direct webrtc transport` — 120s timeout at `p2p.spec.ts:105`. Load 9–18 confound, but this is the 6th consecutive QA run without green direct-WebRTC. |
| Same-host P2P via production Kubo (`prod-kubo.spec`) | ⚠️ PARTIAL (2/3 + rerun) | WS mesh ✅, BUG-13 zero-console ✅. HTTPS test: batch attempt player-count timeout under load 15 (`P2P RELAY ONLY 0 players · 1 relay · webrtc` in error-context); **isolated rerun: mesh ✅** (both `webtransport` online, remote-count=1) but strict zero-console gate ❌ on BUG-23 QUIC error. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH `ConnectTimeout=4` timeout ×2 this run; host powered off. `crossHostVerified: false`. |
| Maintainability / upstream audit | ✅ PASS w/ nits | **No forks/patches/overrides/patch-package**; stack exact-pinned (`libp2p@3.5.6`, `helia@7.2.1`, `@helia/bitswap@4.0.22`, `@libp2p/webrtc@8.0.2`…). 3 guarded private taps in `ipfsSeed.ts` (`_updateSentStats` wrap :122-141, `blockBrokers` splice :335-348, `defineProperty` graft :242-246) — all feature-detected, fail-open, commented, unit-tested. `connectionGater` is public API. Hand-rolled layer is game-only JSON over gossipsub (`protocol.ts`) — acceptable. **Caveat:** taps are safe only while pins hold; re-verify on any `@helia/bitswap` bump. Residual: `p2p.spec.ts:13` still hard-codes relay port `14001`. |

## Prior-bug status

| Prior bug | Status at `0c27431` |
|---|---|
| BUG-2 Helia seeding | ⚠️ Code sound + unit-proven; live `served>0` proof still missing (P0, 6th run). |
| BUG-11 peerstore multibase | ✅ Kept (peerId 8/8). |
| BUG-12 WebRTC upgrade | ❌ **Still unproven** — mesh via relay ✅ this run, direct-webrtc upgrade ❌ 120s (6th consecutive run). |
| BUG-13 bootstrap.json 404 | ✅ Kept: prod test PASS (zero console errors), in-CID 200 both gateways. |
| BUG-14 sun rig | ✅ Kept: smoke asserts rig follows; visual probe confirmed `target [0,0,-10]`. |
| BUG-15 two-peer mesh | ⚠️ Prod WS mesh ✅ + HTTPS mesh ✅ (rerun); local-relay mesh ✅ this run. Direct-transport upgrade remains BUG-12. |
| BUG-16 fixed test ports | ⚠️ `p2p.spec.ts:13` still `startTestRelay(14001)` (verified this run). |
| BUG-17 combat-loop race | ✅ Kept via smoke respawn phases; combat-loop spec itself not run this audit. |
| BUG-18 pin ≠ fresh dist | ✅ Kept: CID content ≡ fresh `0c27431` dist (byte-identical index/bootstrap, matching asset hashes). |
| BUG-19 HTTPS Mixed Content | ✅ Kept: HTTPS mesh online via webtransport, zero Mixed Content (BUG-23 QUIC noise is separate). |
| BUG-20 HUD partial-seed honesty | ✅ Kept (ipfsSeed 21/21). |
| BUG-21 bootstrap drift / dead `:8453` | ✅ Kept in repo (all three sources identical, drift tests pass). Residual P2: live `:8451/bootstrap.json` still advertises `tailscaleWssMultiaddr` tcp/8453 — see BUG-24. |
| BUG-22 smoke/combat flake under load | ⚠️ Recurred: sub-agent smoke `:232` respawn-drive travel=0 under load ~15; isolated rerun PASS. Track as test-infra flake, not product regression. |
| BUG-23 QUIC console noise | ❌ Persists verbatim (see below). |
| BUG-24 `:8451` stale `tailscaleWssMultiaddr` | ⚠️ Persists host-side (unchanged). |
| Camera / mobile / entry fit / hybrid mouse-fire | ✅ Kept + new fix verified by unit suite + mobile 4/4 + smoke fire phases. |

## Defects (exact repro, prioritized)

### BUG-12 (P0, carried, 6th run) — direct browser↔browser WebRTC upgrade never observed
```bash
uptime  # load 9–18 on 4 cores during this run (concurrent lanes)
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# both peers mesh via local relay (remote-count=1, drive/fire OK), then:
#   p2p.spec.ts:105 neither peer upgraded to direct webrtc transport — Timeout 120000ms
```
**Fix direction:** rerun on an idle host first (cheapest discriminator — load 18 is hostile to ICE). If still red: instrument circuit-relay upgrade dial attempts/results in browser, verify `circuitUpgradeAddr`/WebRTC-Direct advertisement from relay, check ICE consent in headless Chromium. Add a direct-webrtc assertion to `prod-kubo.spec.ts`. Do not weaken the poll.

### BUG-2 remainder (P0) — `served>0` live Bitswap proof still missing
```bash
# No spec currently proves peer B fetched blocks from peer A over Bitswap.
# Code: src/lib/ipfsSeed.ts (walk, broker-drop gating, served counter) — unit-proven only.
```
**Fix direction:** two-gateway-peer E2E on a quiet host: peer A seeds CID; peer B (cleared IDB) must fetch via Bitswap with wire `served>0` on A; assert A's HUD `served` increments and B's `fetched` covers CID blocks.

### BUG-23 (P1, carried) — HTTPS sessions log QUIC WebTransport dial failure to Kubo IPv4
```bash
nix develop --command bash -c 'npx playwright test tests/prod-kubo.spec.ts -g "two HTTPS-origin"'
# isolated rerun: mesh ✅ (webtransport online both, remote-count=1), then zero-console gate ❌:
# "Failed to establish a connection to https://143.47.53.175:4001/.well-known/libp2p-webtransport?type=noise:
#  net::ERR_QUIC_PROTOCOL_ERROR.QUIC_NETWORK_IDLE_TIMEOUT (…4013606us. Timeout:4s …, num_undecryptable_packets: 0)"
```
Players still connect (IPv6/WebTransport-first). **Fix direction:** probe which advertised addr stalls from a browser (likely stale certhash on v4 addr); deprioritize/drop it in `DEFAULT_BOOTSTRAP` or fix Kubo advertised certhashes. Do not mask in spec until fixed at source.

### BUG-22 (P2, test-infra) — smoke respawn-drive phase flakes under heavy host load
```bash
# sub-agent run (concurrent suites, load ~15): smoke.spec.ts:232
#   "fresh W after respawn did not drive (travel=0.00u)" Expected >3, got 7.7e-7
# parent isolated rerun (load ~13): 1 passed (1.2m) ✅
```
Likely respawn facing a wall / physics starvation under CPU contention, not a product regression (manual drive worked in same probe). **Fix direction:** serialise E2E on shared hosts (workers=1 already), or make respawn heading deterministic-open; keep assert strict.

### BUG-24 (P2, host-side residual) — live `:8451/bootstrap.json` still advertises dead `:8453` WSS
```bash
curl -sk https://skyloft.tailb6874b.ts.net:8451/bootstrap.json | grep tailscaleWssMultiaddr
# "/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW…" — removed from all repo sources (BUG-21)
```
Player impact nil today (client never fetches `:8451` cross-port). **Fix:** host-side — drop the field from the `:8451` generator or serve `:8453`. Recorded as human request.

### BUG-16 residual (P2) — `p2p.spec.ts:13` hard-codes relay port 14001
```bash
grep -n "14001" tests/p2p.spec.ts   # → 13: relay = await startTestRelay(14001);
```
All other specs use port `0`. One-line fix: `startTestRelay()`.

## Prioritized Fixes for the Builder
1. **P0 BUG-12:** prove (or fix) direct `webrtc` upgrade — idle-host rerun, then instrument upgrade dials/ICE. Add direct-webrtc assertion to `prod-kubo.spec.ts`.
2. **P0 BUG-2:** ship the live two-peer Bitswap `served>0` E2E (quiet host, cleared IDB on peer B).
3. **P1 BUG-23:** fix/drop the stalling IPv4 WebTransport bootstrap addr at source (Kubo certhash or `DEFAULT_BOOTSTRAP` ordering); keep zero-console gate strict.
4. **P2 BUG-22:** de-flake smoke respawn-drive under load (deterministic respawn heading or serial-only E2E guidance).
5. **P2 BUG-16:** `p2p.spec.ts:13` → `startTestRelay()` (port 0).
6. **P2 BUG-24 (host-side):** remove stale `tailscaleWssMultiaddr` from `:8451` generator.
7. **Visual nits (P3):** finer floor grid, legible 5-wheel treads at gameplay zoom, quieter nameplates, declutter bottom-center pills.
