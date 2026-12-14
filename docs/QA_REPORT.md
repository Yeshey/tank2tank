# QA Report — Tank2Tank @ `ca83ceb`

- **Tested Commit:** `ca83ceb` (merge of `refs/tank2tank-wip/lane-0`; delta vs prior QA @`0c27431`: new live Bitswap proof spec `tests/prod-kubo-bitswap.spec.ts`, `ipfsSeed` per-connect re-announce (`kickBitswapPeers`) + `seedWithRetries` (8×15s), `applyDefaultLimit:false` on test-relay circuit reservations, BUG-22 kill-feed MutationObserver fix + combat-loop strengthening).
- **Branch / worktree:** `t3/456e6fa3` at `/home/yeshey/.t3/worktrees/tank2tank/t3-456e6fa3-6467f0efb493f1a7`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`, 4 cores, load 3–14 during runs). **`hyrulecastle` offline:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout (checked start + end). `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeiet5xv6dtixd7yrhna42bdpdle4wf3gu2nr37vnhfjp5fs2vxqkkq` — matches live `:8451/bootstrap.json` (`commit: ca83ceb`, `updatedAt 2026-12-14T11:04:31Z`). In-CID `bootstrap.json` byte-identical to fresh `ca83ceb` dist; `index.html` differs only in hashed asset names (see BUG-25 note — sizes 450,066B pinned vs 450,777B fresh, vendor hashes identical).
- **Method:** 2 parallel read-only sub-agents ([visual+smoke](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A798051ee-b9ab-406c-8e89-ea607bb77643%3Adelegate-task%3A0a0904d9-d765-42c8-a099-b76c52349f10), [IPFS+maintainability](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3A798051ee-b9ab-406c-8e89-ea607bb77643%3Adelegate-task%3A1ffd174b-bb83-4a24-82f0-5a21b609ddfa)) + parent runs on skyloft: `npm ci && build && lint && test`, `prod-kubo.spec` 3/3, smoke+mobile+combat-loop 6/6, `prod-kubo-bitswap.spec`, `p2p.spec`. No app source modified; only this report + `docs/screenshots/latest-ca83ceb.png` (+ gitignored `latest.png` copy) written.
- **Reference image policy:** compared **only** against `docs/reference/arena-view.jpg` (the deleted close-up is forgotten entirely).
- **Note on first parent batch:** the combined bitswap+prod-kubo run hit `/tmp/nix-shell.*` TMPDIR exhaustion (`mkdtemp ENOENT`) for tests 2–4 after the bitswap test — infra artifact of back-to-back `nix develop` shells on this host, not a product failure. All suites below were rerun isolated with `TMPDIR=/tmp/qa-tmp`.

## Verdict: **PARTIAL**

Good: build/lint/**169/169 unit** (ipfsSeed now 28), smoke ✅, mobile **4/4**, combat-loop ✅ (BUG-22 fix holds), prod WS+HTTPS mesh ✅, prod BUG-13 ✅ (3/3), visuals ✅ w/ nits, IPFS fetch ✅ both gateways, maintainability ✅.

Why PARTIAL, not PASS:
1. **BUG-2 live proof still FAILS (7th consecutive QA run):** the new `prod-kubo-bitswap.spec.ts` is a genuine live proof by construction, but in a real run **peer B never seeded from A alone in 300s** — B's walk died immediately with `LoadBlockFailedError` on the root CID despite A's blocks being present. `blocksServed>0` remains unproven end-to-end.
2. **BUG-12 persists (7th run):** `p2p.spec` meshes via local relay (drive/fire phases pass) but **neither peer upgraded to direct `webrtc` in 120s** (`p2p.spec.ts:105`).

Progress vs `0c27431`: BUG-23 QUIC console noise did **not** recur (HTTPS prod test fully green this run, incl. zero-console gate); BUG-22 smoke flake did not recur (6/6 isolated).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 all three; `base:'./'`, relative refs (`./assets/…`); 169 unit tests run in same chain. Chunk-size >500kB warning only (rapier/vendor lazy chunks). |
| Unit tests (`npm run test`) | ✅ PASS | **169/169** (ipfsSeed 28, netClient 40, constants 66, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5). ipfsSeed +7 tests for re-announce/retries/broker-drop gating. |
| Smoke E2E (`smoke.spec`) | ✅ PASS | Isolated batch: 1 passed, zero page errors. |
| Mobile E2E (`mobile-touch.spec`) | ✅ PASS | **4/4:** portrait twin-sticks multi-touch, rotate mid-game, landscape, entry-screen fit. |
| Combat-loop E2E (`combat-loop.spec`) | ✅ PASS | Hit→kill→respawn vs training dummy, zero page errors (BUG-22 kill-feed fix holds). |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS w/ nits | `docs/screenshots/latest-ca83ceb.png` (parent-inspected vs reference): 45° diagonal iso, white diagonal grid, thick rounded pale walls, soft shadows, sky-blue rounded tank + turret + dark barrel, tread trail, puck HUDs, full-disc radar w/ heading wedge. Sub-agent probe: 0 pageerrors/console/failed requests; drive `(0,0)→(0,-9.5)` travel 9.50u, mouse+Space fire seen (`shell-count=1`), sun rig follows (BUG-14 OK). Nits: walls very pale vs ref gray; grid coarser than ref's fine tiles; charcoal treads read as solid slab (5 wheels not discernible at gameplay zoom); bold floating nameplates less minimal; bottom-center P2P+hint pills slightly crowded. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; `WORLD_SEED=1337`, per-block mulberry32, shared boundary openings, spawn plaza/avenue. Same geometry both peers on spec. Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Full disc, rim-clamped blips, heading wedge, centred player. |
| Combat (drive/aim/fire/hit/kill/respawn) | ✅ PASS (local) | Smoke + combat-loop: shell fire, dummy kill, death→respawn. Remote-shell receipt/damage still unasserted by any spec. |
| IPFS fetch (gateway load) | ✅ PASS | Kubo 0.43.2 PeerID `12D3KooW…`, pinned CID recursive, 50 blocks / 4,493,425B. `:8181/ipfs/<CID>/` and `:8452` HTTPS both 200 (798B HTML, 1,116B bootstrap, all assets 200, sizes match Kubo `ls`). In-CID `bootstrap.json` byte-identical to repo `public/bootstrap.json`; relative `./assets/…` refs → IPFS-portable. |
| IPFS browser seeding (Helia/Bitswap) | ❌ FAIL (BUG-2) | Code improved (re-announce kick, retries, broker-drop gating; 28 unit tests) and spec is a real live proof by construction — but the live run **failed**: B never seeded from A in 300s (`LoadBlockFailedError` on root). See defect below. |
| Same-host P2P via local relay (`p2p.spec`) | ❌ FAIL (BUG-12) | Both peers mesh via relay (remote-count=1, drive/fire OK), then `neither peer upgraded to direct webrtc transport` — 120s timeout at `p2p.spec.ts:105` (7th consecutive run). |
| Same-host P2P via production Kubo (`prod-kubo.spec`) | ✅ PASS | **3/3 isolated:** WS mesh ✅, HTTPS webtransport mesh ✅, BUG-13 zero-console ✅. BUG-23 QUIC noise did not recur this run. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH `ConnectTimeout=4` timeout ×2 this run; host powered off. `crossHostVerified: false`. |
| Maintainability / upstream audit | ✅ PASS w/ nits | **No forks/patches/patch-package/overrides**; exact pins (`libp2p@3.5.6`, `helia@7.2.1`, `@helia/bitswap@4.0.22`, `@libp2p/webrtc@8.0.2`…). Private taps isolated in `src/lib/ipfsSeed.ts` (`_updateSentStats` wrap, `blockBrokers` splice, `safeDispatchEvent` replay, blockstore Proxy) — all feature-detected/fail-open/commented/unit-tested (grep TODO/FIXME/HACK/as-any/ts-ignore in `src/lib` = 0). New `kickBitswapPeers` reuses upstream `peer:connected` dispatch (verified against installed `@helia/bitswap@4.0.22`). Residual: taps safe only while pins hold; a silent upstream rename degrades `blocksServed` to 0 — which the (red) bitswap spec would catch if it got that far. `p2p.spec.ts:13` still hard-codes relay port `14001` (BUG-16). |

## Prior-bug status

| Prior bug | Status at `ca83ceb` |
|---|---|
| BUG-2 Helia seeding | ❌ **Live proof now exists but FAILS** — B never seeded from A in 300s (`LoadBlockFailedError`). Unit-proven only. P0, 7th run. |
| BUG-11 peerstore multibase | ✅ Kept (peerId 8/8). |
| BUG-12 WebRTC upgrade | ❌ **Still unproven** — relay mesh ✅, direct-webrtc upgrade ❌ 120s (7th consecutive run). |
| BUG-13 bootstrap.json 404 | ✅ Kept: prod test 3/3 incl. zero-console; in-CID 200 both gateways. |
| BUG-14 sun rig | ✅ Kept: visual probe confirmed rig follows player. |
| BUG-15 two-peer mesh | ✅ Prod WS+HTTPS mesh ✅; local-relay mesh ✅. Direct-transport upgrade remains BUG-12. |
| BUG-16 fixed test ports | ⚠️ `p2p.spec.ts:13` still `startTestRelay(14001)` (verified this run). |
| BUG-17/22 combat/smoke flake | ✅ Kept: smoke+combat-loop+mobile 6/6 green this run; kill-feed observer fix holds. |
| BUG-18 pin ≠ fresh dist | ⚠️ Mostly kept: pinned CID ≡ `ca83ceb` commit; in-CID bootstrap byte-identical; index differs only by hashed names (450,066B vs fresh 450,777B main chunk — see BUG-25). |
| BUG-19 HTTPS Mixed Content | ✅ Kept: HTTPS mesh online via webtransport, zero Mixed Content. |
| BUG-20 HUD partial-seed honesty | ✅ Kept (ipfsSeed 28/28). |
| BUG-21 bootstrap drift / dead `:8453` | ✅ Kept in repo sources. Residual: live `:8451` dashboard still advertises `:8453` (BUG-24). |
| BUG-23 QUIC console noise | ✅ **Did not recur** this run (HTTPS prod test 3/3 incl. strict zero-console gate). Downgrade to watch. |
| BUG-24 `:8451` stale `tailscaleWssMultiaddr` | ⚠️ Persists host-side (verified: present only in `:8451` payload; `:8453` probes 404/400). |
| Camera / mobile / entry fit / hybrid mouse-fire | ✅ Kept (mobile 4/4, smoke fire phases, visual probe mouse+Space fire). |

## Defects (exact repro, prioritized)

### BUG-2 (P0, carried, 7th run) — live Bitswap proof fails: B never seeds from A
```bash
nix develop --command bash -c 'npx playwright test tests/prod-kubo-bitswap.spec.ts'
# Peer A seeds from Kubo gateway ✅. Peer B (fresh IDB, bare-CID gateway
# fetches aborted — abortedBlocks>0, seenIpfs=29) meshes with A, then:
#   B never seeded from A alone (… walk logs B:
#     [ipfsSeed] walk start bafybeif6hcm537wtkkz7gf3d6gfqrhdinbqw4i3bd3bynunxtnlmlzbks4 ;
#     [ipfsSeed] ls failed bafybeif6hcm LoadBlockFailedError)
#   Timeout 300000ms at prod-kubo-bitswap.spec.ts:92; A blocksServed never >0.
```
B's walk dies on the **root** CID immediately — B either never asks A for the root (Bitswap wantlist not reaching A: topology/`peer:connected` race the new kick was meant to fix, or announce gap) or A refuses/no-response over the relayed connection. Note `kickBitswapPeers` + `seedWithRetries` shipped this delta, so the race was already targeted; the root-level `LoadBlockFailedError` suggests the want never lands or lands before A is seeded/topologised. **Fix direction:** instrument B's Bitswap wants and A's topology registrations in-browser (log `want-block`/`send-block`); assert A's seeded=1 *before* B joins (spec does) then dump A's bitswap peer list at B-join time; check whether B's walk starts before the relay connection is identified (kick replay timing). Do **not** weaken the spec — it is a true live proof (modulo: pin failure currently `test.skip`s, and only bare-CID paths are aborted).

### BUG-12 (P0, carried, 7th run) — direct browser↔browser WebRTC upgrade never observed
```bash
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# both peers mesh via local relay (remote-count=1, drive/fire OK), then:
#   p2p.spec.ts:105 neither peer upgraded to direct webrtc transport — Timeout 120000ms
```
**Fix direction:** rerun on an idle host (load 11–14 here is hostile to ICE); instrument circuit-relay upgrade dial attempts/results in browser; verify `circuitUpgradeAddr`/WebRTC advertisement from relay; add a direct-webrtc assertion to `prod-kubo.spec.ts`. Do not weaken the poll.

### BUG-25 (P2, new) — pinned CID main chunk ≠ fresh `ca83ceb` build (size drift)
```bash
curl -sk http://127.0.0.1:8181/ipfs/bafybeiet5xv6dtixd7yrhna42bdpdle4wf3gu2nr37vnhfjp5fs2vxqkkq/index.html
# pinned: ./assets/index-BzNoiFMU.js (450,066B)
diff dist/index.html <(curl -sk http://127.0.0.1:8181/ipfs/<CID>/index.html)
# fresh ca83ceb build: ./assets/index-B0SdQ_S4.js (450,777B); vendor hashes identical
```
bootstrap.json is byte-identical, so the pin is from `ca83ceb` sources but the build is not reproducible byte-for-byte (likely built pre-merge with a slightly different tree, or non-deterministic chunking). Player impact nil (app loads and meshes fine), but it muddies "CID == this commit's dist" proofs (BUG-18 class). **Fix:** pin only after final merge commit + verify `dist` hash equality in pin script.

### BUG-24 (P2, host-side residual) — live `:8451/bootstrap.json` still advertises dead `:8453` WSS
```bash
curl -sk https://skyloft.tailb6874b.ts.net:8451/bootstrap.json | grep tailscaleWssMultiaddr
# "/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooW…" — removed from all repo sources (BUG-21); :8453 probes 404/400
```
Player impact nil today (client never fetches `:8451` cross-port). **Fix:** host-side — drop the field from the `:8451` generator or serve `:8453`. Recorded as human request.

### BUG-16 residual (P2) — `p2p.spec.ts:13` hard-codes relay port 14001
```bash
grep -n "14001" tests/p2p.spec.ts   # → 13: relay = await startTestRelay(14001);
```
All other specs use port `0`. One-line fix: `startTestRelay()`.

## Prioritized Fixes for the Builder
1. **P0 BUG-2:** debug the live Bitswap root-want failure (instrument wants/topology in-browser; check kick timing vs identify). Keep the spec strict; also make pin-failure a test failure rather than `skip` in CI.
2. **P0 BUG-12:** prove (or fix) direct `webrtc` upgrade — idle-host rerun, then instrument upgrade dials/ICE. Add direct-webrtc assertion to `prod-kubo.spec.ts`.
3. **P2 BUG-25:** pin only post-merge `dist`; add hash-equality check to pin script.
4. **P2 BUG-16:** `p2p.spec.ts:13` → `startTestRelay()` (port 0).
5. **P2 BUG-24 (host-side):** remove stale `tailscaleWssMultiaddr` from `:8451` generator (or serve `:8453`).
6. **Watch BUG-23:** QUIC noise absent this run — keep strict zero-console gate; reopen only if it recurs.
7. **Visual nits (P3):** stronger wall gray vs white floor, finer floor grid, legible 5-wheel treads at gameplay zoom, quieter nameplates, declutter bottom-center pills.
