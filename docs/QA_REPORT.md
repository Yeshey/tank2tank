# QA Report — Tank2Tank @ `002970d`

- **Tested Commit:** `002970d9d3cce616fbf07ec8011f93cb9821fee7` (branch `t3/83d8b56e`)
- **Worktree:** `/home/yeshey/.t3/worktrees/tank2tank/t3-83d8b56e-7b613449968daa64`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`). **`hyrulecastle` offline:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout at start and end. `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeigu5237gsocs55q7awieqibj5pzbc4c5jos46bxdvhvh7qgyrdgxq` (brief-supplied "latest"). Kubo 0.43.2, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`.
- **Method:** 2 parallel read-only sub-agents ([maintainability+IPFS](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Af989b65c-74ee-4585-ad2f-88820615d40c%3Adelegate-task%3A3be43aee-ac42-4bc0-acab-116c7a1bfe75), [visual code](t3-thread://v2/dd5a83d6-6ee0-49bb-9a27-abbfd0dffa66/thread:delegated-task:command%3Amcp%3Af989b65c-74ee-4585-ad2f-88820615d40c%3Adelegate-task%3A7885178a-af3c-49c1-95ea-f4f998fbbe0c)) + parent on skyloft: `npm ci && build && lint && test`, smoke+mobile+combat-loop, `prod-kubo.spec`, `p2p.spec` ×2, `prod-kubo-bitswap.spec`. All secrets/servers cleaned; no app source modified.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshot:** `docs/screenshots/latest-002970d.png` (copy of gitignored `latest.png` from smoke run) parent-inspected vs reference.

## Verdict: **PARTIAL**

Good: build/lint/**175/175 unit**, smoke ✅, mobile 4/4 ✅, combat-loop ✅, prod WS+HTTPS mesh through real Kubo **3/3** ✅, IPFS fetch both gateways ✅, visuals improved (finer grid + pale wheels now visible), maintainability ✅ w/ nits.

Why PARTIAL, not PASS:
1. **BUG-2 live Bitswap proof still FAILS (8th consecutive QA run):** B never seeded from A alone in 300s; B's walk logs empty, `abortedBlocks=0` (gateway-cut assertion also unmet at timeout — cut condition never triggered because B kept fetching via gateway, see below), A `blocksServed` never proven >0 end-to-end. Note delta vs prior run: no `LoadBlockFailedError` text this run (walk logs B empty) but same outcome — B did not complete `seeded=1` from A alone.
2. **BUG-12 persists (8th run):** local-relay `p2p.spec` meshes via relay but **neither peer upgraded to direct `webrtc` in 120s**. First run this session was worse (`connecting:0` at 60s, never online — flake/load), retry reached relay-mesh then failed only at upgrade. Prod-Kubo mesh (WS+HTTPS) passes, so **same-host P2P via production Kubo is proven**; direct browser↔browser transport is not.

Progress vs `ca83ceb`: grid finer (1.5u/6u) and wheels legible in fresh screenshot; unit 169→175; BUG-25 class partly explained (see below); `p2p.spec` first-run `connecting:0` is a new flake worth tracking vs the classic BUG-12 tail.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 all; `base:'./'` relative refs (`./assets/…`); chunk-size >500kB warning only. |
| Unit tests (`npm run test`) | ✅ PASS | **175/175** (constants 72, netClient 40, ipfsSeed 28, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5). |
| Smoke E2E | ✅ PASS | 1 passed, zero page errors; fresh `latest-002970d.png`. |
| Mobile E2E | ✅ PASS | **4/4** portrait/landscape/rotate/entry-fit. |
| Combat-loop E2E | ✅ PASS | Hit→kill→respawn vs dummy, zero page errors. |
| Visuals vs `docs/reference/arena-view.jpg` | ✅ PASS w/ nits | `latest-002970d.png`: 45° diagonal iso, white fine diagonal grid, thick rounded pale walls, soft shadows, sky-blue rounded tank+turret+dark barrel with pale-disc wheels now discernible at gameplay zoom, faint tread trail, full-disc radar w/ heading wedge, pill HUDs. Nits: tank smaller than ref (~8–10% vs ~15–18% frame height — camera 31.6u FOV38 perspective vs near-ortho ref); walls pale/slab-like, corner radius 0.32 reads squarer than ref; grid still coarser than ref fine tiles; nameplates clutter; bottom-centre P2P+hint pills denser than ref's 3 badges; minimap walls pale-on-white low contrast, unused `MINIMAP_*_COLOR` constants drift. |
| Infinite maze (determinism/connectivity) | ✅ PASS | 7/7 maze tests; `WORLD_SEED=1337`, shared boundary openings, spawn plaza/avenue (unit-proven; visual spot-check consistent). Long-drive soak still not done. |
| Minimap / radar | ✅ PASS | Full disc, rim-clamped blips, heading wedge, centred player; contrast nit only. |
| Combat (drive/aim/fire/hit/kill/respawn) | ✅ PASS (local) | Smoke+combat-loop cover local; remote-shell receipt/damage still unasserted by any spec. |
| IPFS fetch (gateway load) | ✅ PASS | `:8181` + `:8452` identical: index 200/798B sha `b0bbab46…`, bootstrap 200/1116B sha `c305d636…` byte-identical to `public/bootstrap.json`; assets all 200 (`index-ClpvKszF.js` 451,576B matches fresh build hash); recursive pin present; in-CID refs relative. |
| IPFS browser seeding (Helia/Bitswap) | ❌ FAIL (BUG-2) | `prod-kubo-bitswap.spec`: B never `seeded=1` from A in 300s (`aborted: 0, seenIpfs: 27`, walk logs B empty). `blocksServed>0` unproven live. Unit-proven only (28 tests). |
| Same-host P2P via local relay (`p2p.spec`) | ❌ FAIL (BUG-12 + flake) | Run 1: `connecting:0:…:0:0:0:0:0:0` 60s timeout (never online). Run 2: relay-mesh ✅ then `neither peer upgraded to direct webrtc` 120s at `p2p.spec.ts:105`. |
| Same-host P2P via production Kubo (`prod-kubo.spec`) | ✅ PASS | **3/3:** WS mesh ✅, HTTPS webtransport mesh ✅, BUG-13 zero-console ✅ (1.5m). This is the user-facing path; gameplay mesh through Kubo relay/gossip is proven same-host. |
| Maze agreement between peers | ✅ by construction + mesh | Both peers compute same deterministic maze from shared seed (unit tests); prod mesh tests assert remote tank visibility/positions, not a pixel-diff of walls. No disagreement observed. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×2; host powered off. `crossHostVerified: false`. (Prior iterations proved cross-host HTTPS mesh @`f525c6f`-era; not re-proven here.) |
| Maintainability / upstream audit | ✅ PASS w/ nits | No forks/patches/patch-package/overrides; exact libp2p/helia pins; zero TODO/FIXME/HACK/`as any`/`@ts-ignore` in `src/lib`. Private taps isolated in `ipfsSeed.ts` (`_updateSentStats` wrap, `safeDispatchEvent('peer:connected')` kick, `blockBrokers` splice, blockstore Proxy) — all feature-detected/fail-open/unit-tested (grep-verified vs installed `@helia/bitswap@4.0.22`). Residual: silent no-op if upstream renames internals on pin bump. Residual hardcodes: `p2p.spec.ts:13 startTestRelay(14001)`, `prod-kubo-bitswap.spec.ts:22` gateway const no env override. |

## Prior-bug status

| Prior bug | Status at `002970d` |
|---|---|
| BUG-2 Helia seeding | ❌ **Still FAIL live (8th run)** — B never seeded from A in 300s; walk logs B empty this run. P0. |
| BUG-12 WebRTC upgrade | ❌ **Still unproven (8th run)** — relay mesh ✅, direct upgrade ❌ 120s. Plus new run-1 `connecting:0` flake (see BUG-26). |
| BUG-13 bootstrap.json 404 | ✅ Kept: prod 3/3 incl. zero-console; in-CID 200 both gateways. |
| BUG-14 sun rig | ✅ Kept (smoke sun-rig assertion + code). |
| BUG-15 two-peer mesh | ✅ Prod WS+HTTPS mesh ✅; local-relay mesh ✅ (retry). |
| BUG-16 fixed test ports | ⚠️ `tests/p2p.spec.ts:13` still `startTestRelay(14001)`; playwright preview port now probed-free (improved). |
| BUG-24 `:8451` stale `:8453` | ⚠️ Persists host-side: live `:8451/bootstrap.json` still advertises dead `tailscaleWssMultiaddr …:8453` (404 on probe); repo/in-CID files clean. |
| BUG-25 pin ≠ fresh dist | 🔍 **Explained, not a defect at this CID:** audited CID's main hash `index-ClpvKszF.js` **equals fresh `002970d` build** (451,576B). The mismatch is that `:8451` advertises a *different, newer* pin `bafybeif6hcm…` @`f525c6f` (`index-B0SdQ_S4.js`); `002970d..f525c6f` touches zero `src/` (only MEMORY/ROADMAP/tests) yet rebuilt chunk hash differs → builds not byte-reproducible across runs/machines. See BUG-27. |
| Visual grid/wheels (post-ca83ceb fixes) | ✅ **Confirmed in fresh screenshot:** fine 1.5u/6u grid + pale wheel discs visible (were code-only last run). |
| Camera size vs ref | ⚠️ Tank ~8–10% frame height vs ref ~15–18% — persistence nit (perspective FOV38 @31.6u, not ortho). |

## Defects (exact repro, prioritized)

### BUG-2 (P0, carried, 8th run) — live Bitswap proof fails: B never seeds from A
```bash
nix develop --command bash -c 'npx playwright test tests/prod-kubo-bitswap.spec.ts'
# Error: B never seeded from A alone (aborted: 0, seenIpfs: 27, sample:
#   /ipfs/bafybeigu523…rdgxq/ | …/assets/index-ClpvKszF.js |
#   …/assets/vendor-libp2p-U5KQ8Qh7.js | …/vendor-three-BBKPKMcX.js |
#   …/vendor-rapier-BodjHcp2.js | …/index-BxHojxFe.css, walk logs B: )
# Timeout 300000ms at prod-kubo-bitswap.spec.ts:92
```
New detail this run: `abortedBlocks=0` and B walk logs are **empty** — B's page-load fetches to the bare CID were *seen* (27 URL hits) but the gateway-abort counter stayed 0, so either the abort interception never fired on the fetches that matter (Helia HTTP broker / verified-fetch path bypasses route-abort?) or interception raced. Combined with empty walk logs, the spec's diagnostic surface itself needs strengthening before the root cause is legible. **Fix direction:** (a) instrument B's Bitswap `want-block`/A's `send-block` + topology in-browser and dump at timeout; (b) assert the abort actually engages (fail fast if `abortedBlocks==0` after N seconds rather than burning 300s); (c) check whether B's walk starts before relay identify completes (kick timing). Do not weaken the proof.

### BUG-12 (P0, carried, 8th run) — direct browser↔browser WebRTC upgrade never observed
```bash
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# neither peer upgraded to direct webrtc transport — Timeout 120000ms at p2p.spec.ts:105
# (relay mesh, drive/fire phases passed first)
```
**Fix direction:** instrument circuit-relay upgrade dial attempts/ICE results in-browser; verify relay advertises `/webrtc` listen; add direct-webrtc assertion to `prod-kubo.spec.ts` (prod mesh currently passes without proving direct transport — user path may be relay-only today).

### BUG-26 (P1, new) — `p2p.spec` run 1: peer stuck `connecting:0`, never online in 60s
```bash
nix develop --command bash -c 'npx playwright test tests/p2p.spec.ts'
# Received: "connecting:0::12D3KooWCteYeTP4bqAaZngaH4TmUgp79w1qzSDRoecuZhatk6Ly:0:0:0:0:0:0"
# Timeout 60000ms at p2p.spec.ts:48 (page B never 'online'). Retry passed relay-mesh.
```
Zero relay/player peers advertised — test relay (hardcoded port 14001, BUG-16) possibly failed to start/race on a loaded host, or bootstrap dial to `127.0.0.1:14001` missed listen readiness. **Fix direction:** port `0` for `p2p.spec` relay (BUG-16 one-liner), surface relay-start errors into test output, consider retry-on-connecting:0 in harness (not product code).

### BUG-27 (P2, new framing of BUG-25) — `:8451` advertises different CID than brief/latest pin; builds not reproducible
```bash
curl -sk https://skyloft.tailb6874b.ts.net:8451/bootstrap.json
# → commit=f525c6f, latestCid=bafybeif6hcm537wtkkz7gf3d6gfqrhdinbqw4i3bd3bynunxtnlmlzbks4,
#   updatedAt 2026-12-14T11:32:52Z, still contains dead tailscaleWssMultiaddr :8453 (404)
curl -sk http://127.0.0.1:8181/ipfs/bafybeigu5237gsocs55q7awieqibj5pzbc4c5jos46bxdvhvh7qgyrdgxq/index.html
# → index-ClpvKszF.js (matches fresh 002970d build exactly)
git diff --stat 002970d f525c6f   # only MEMORY.md, ROADMAP.md, tests/* — zero src/
```
Player impact: anyone following `:8451` gets `f525c6f` build (functionally same source) while brief/QA pin is `002970d` build — source-of-truth pointer drift, plus dead `:8453` field (BUG-24). **Fix:** republish `:8451/bootstrap.json` from the intended latest pin (or pin `f525c6f` and update brief), drop `tailscaleWssMultiaddr`, and note chunk-hash non-reproducibility (same source → different `index-*.js` hash across builds is expected with content hashing only if source/deps differ; here deps identical so investigate build determinism — e.g. build-time stamps/env in chunks).

### BUG-16 residual (P2) — `p2p.spec.ts:13` hard-codes relay port 14001
```bash
grep -n "14001" tests/p2p.spec.ts   # → 13: relay = await startTestRelay(14001);
```
All other specs/relay default use port `0`; playwright preview port is now probed. One-liner: `startTestRelay()`.

## Prioritized Fixes for the Builder
1. **P0 BUG-2:** make the bitswap spec fail-fast-diagnosable (abort-engagement assertion, in-browser want/send logs dumped at timeout), then fix root-want delivery A→B. Keep spec strict; pin-failure currently `test.skip`s — make it a failure in CI.
2. **P0 BUG-12:** prove/fix direct `webrtc` upgrade; add direct-transport assertion to `prod-kubo.spec.ts` so the production path's transport mix is known.
3. **P1 BUG-26:** `p2p.spec` relay port `0` + relay-start error surfacing (also closes BUG-16).
4. **P2 BUG-27/24 (host-side):** republish `:8451/bootstrap.json` for the intended latest CID, remove dead `:8453` WSS field, investigate chunk-hash reproducibility.
5. **P3 visuals:** closer/ortho-like framing (tank ~15% frame height), wall corner radius up / darker gray vs floor, wire or delete unused `MINIMAP_*_COLOR` constants, quieter nameplates.
6. **Watch:** prod zero-console gate green; QUIC noise absent. Keep strict.

## Human Requests
- Power on `hyrulecastle` (or confirm schedule) to re-enable cross-host verification — skipped this run ×2 SSH timeouts.
- Host-side: republish `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` to the intended latest CID and drop the dead `:8453` `tailscaleWssMultiaddr` (BUG-24/27); confirm whether canonical latest is `bafybeigu523…` (`002970d`) or `bafybeif6hcm…` (`f525c6f`).
- Confirm durable `tank2tank-pubsub-forward.service` (Kubo pubsub forwarding) is enabled at boot on skyloft — `pubsub/ls` showed both topics live this run, but production P2P depends on it staying up.
- (No NixOS changes made by QA; snippet-level only if the above need host changes.)
