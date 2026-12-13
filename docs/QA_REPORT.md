# QA Report — Tank2Tank @ `d2bc14c`

- **Tested Commit:** `d2bc14c308bcc6c97effb38bf18239f1f1715a55` — `fix(M3/M2): HTTPS-origin cross-host P2P via Kubo WebTransport bootstrap (QA BUG-1) + BUG-8 player count + BUG-9 snippet`
- **Branch / worktree:** `t3/26e08ec3` at `/home/yeshey/.t3/worktrees/tank2tank/t3-26e08ec3-51cbb3f6132020f5`
- **Date / hosts:** 2026-12-13, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`) + `hyrulecastle` (`x86_64-linux`, Tailscale SSH, Nix Playwright Chromium; pinned-CID page loaded remotely, no app code from castle checkout)
- **Method:** `nix develop` — mandated `npm ci --prefer-offline && npm run build && npm run lint`, unit tests, builder E2E (4 specs, run twice), plus **QA-owned headless probes** (Playwright Chromium from Nix, `trap`/explicit cleanup): (1) single-player local preview (`docs/screenshots/latest.png`), (2) single via pinned IPFS CID `bafybeigb4rcqgwhylwglqstnu35zw5evm74sscbibwflt7zebmanz2i6za` over HTTPS gateway `:8452` (`gateway-d2bc.png`), (3) **simultaneous cross-host**: skyloft peer + hyrulecastle peer, both from the HTTPS gateway pinned CID (`cross-skyA-d2bc.png` / `cross-castle-d2bc.png`). No app source modified; only this report + `docs/screenshots/`. All QA servers/browsers killed; castle `/tmp` probe files removed.

## Verdict: **PARTIAL**

**BUG-1 is fixed and independently QA-verified, including genuine simultaneous cross-host HTTPS-origin P2P — the headline this iteration.** Both peers loaded `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, connected to real Kubo via WebTransport (`online:1:webtransport:…:1:1:1`, i.e. relay=1, players=1, topicPeers=1), reached `remote-count=1` **both ways** (skyloft at ~23 s, castle immediately on mesh), cross-listed each other by name in the scoreboard, showed `P2P ONLINE · 1 player · 1 relay · webtransport` (BUG-8 pill fixed), rendered the other tank + radar blip, fired shells, and logged **zero console/page errors and zero external requests** on both hosts. The two screenshots show the **identical maze layout** (same spawn walls) from different spawn headings — distant-proof of shared deterministic world. BUG-9 snippet is also fixed in-tree (correct multiaddr `IPFS_API`).

Why still PARTIAL, not PASS: **BUG-2 remains open and untouched — there is still no Helia/bitswap browser IPFS seeding at all** (`grep -rni "helia|bitswap|verified-fetch" src/ package.json scripts/` → no hits). Browsers fetch the bundle over plain HTTPS from Kubo gateway and never share blocks P2P, so the "skyloft zero-overload / browsers seed to each other" pillar is unimplemented (builder admits deferred). Also: the builder E2E suite was **flaky on QA's first full run (2/4 failed, 2 passed; re-run of the 2 failures passed)** — see BUG-10; production P2P still depends on **ad-hoc `ipfs pubsub sub` processes** on skyloft (snippet fixed but not installed: no `/var/lib/tank2tank` checkout, unit `not-found`/inactive) — see BUG-9 residual; visuals remain top-down with tiny tank vs reference (carried BUG-7).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0 incl. lint. Vite chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 965 kB, `vendor-three` 697 kB). `npm ci`: 26 audit vulns (1 low, 5 mod, 16 high, 4 critical) — informational. Fresh `dist/` hashes **exactly match** pinned CID `bafybeigb4rcqgwhylwglqstnu35zw5evm74sscbibwflt7zebmanz2i6za` (`index-Fl_aECwe.js`, `vendor-libp2p-BJl7iIFH.js`, …). |
| Unit tests (`npm run test`) | ✅ PASS | 30/30 (maze 7, combat 7, protocol 8, remoteWorld 4, netClient 4 incl. `usableBootstrap`). |
| Builder E2E (`npm run test:e2e`) | ⚠️ FLAKY | Run 1: **2/4 passed** (both `prod-kubo.spec.ts` incl. new HTTPS-origin WebTransport mesh) + 2 failed: `smoke` radar `hidden` ("Loading 3D Scene…", 5 s default expect timeout), `p2p.spec` shell never observed in 10 s. Run 2 (only those two): **2/2 passed in 59.9 s**. Same code, opposite results ⇒ timing/flake (BUG-10), not a d2bc14c regression. |
| Visuals vs `docs/reference/` | ⚠️ PARTIAL | `latest.png`: white grid floor, thick rounded light-gray maze walls, soft shadows, sky-blue tank, circular radar, pill HUD, no FPS overlay, tread marks faintly visible. Defects carried: camera near-top-down vs reference elevated-isometric close-up ⇒ tank small, 5 wheels/treads + tread marks barely legible at play zoom (compare `docs/reference/tank-closeup.jpg`); walls flatter/thinner than reference chunky blocks; grid lines bluer/heavier than reference light-gray. Zero external fetches. |
| Infinite maze (determinism/connectivity) | ✅ PASS | Seeded generator, 7/7 unit tests. Cross-host screenshots (`cross-skyA-d2bc.png` vs `cross-castle-d2bc.png`) show identical spawn wall geometry on two different machines — strongest evidence yet. Long-drive soak still not done by QA. |
| Minimap / radar | ✅ PASS | Circular radar bottom-right, north-up walls + heading wedge; remote blip visible in both cross-host shots (orange dot in `cross-castle-d2bc.png`). |
| Combat (drive/aim/fire/hit) | ✅ PASS (local + remote visibility) | QA probes on local, gateway, and both cross-host peers: WASD drive, mouse aim, `shellSeen=true`, HP 100, zero errors. Remote tank visible/moving per scoreboard+radar; no dummy/remote kill visually confirmed by QA. |
| IPFS fetch (gateway load) | ✅ PASS | CID pinned recursive ✅ (`pin/ls`). HTTP 200 `:8181`, HTTPS 200 `:8452` (also from hyrulecastle). Headless Chromium loaded `/ipfs/<CID>/` over HTTPS, entered arena, fired, zero page/console errors, zero external requests (`gateway-d2bc.png`). `base:'./'` ✅. |
| IPFS browser seeding (Helia/bitswap) | ❌ FAIL / NOT IMPLEMENTED | No hits for helia/bitswap/verified-fetch in `src/ package.json scripts/`. Gateway load is plain HTTPS; js-libp2p node serves no bitswap. Fresh browser with gateway blocked cannot boot. Unchanged from `7eec1f3`. See BUG-2. `ipfsVerified=false` (fetch-only PASS). |
| Same-host P2P via production Kubo (`skyloft`) | ✅ PASS | Builder `prod-kubo.spec.ts` (default bootstrap + hermetic HTTPS-origin) both passed on QA run 1; QA single-peer gateway probe: `online:1:webtransport:…:1:0:1`. **Precondition still ad-hoc:** `pubsub/ls` shows `tank2tank/v1` + `_peer-discovery._p2p._pubsub` because two bare `ipfs pubsub sub` processes (started 23:00) hold them — not the systemd unit. See BUG-9 residual. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ✅ PASS (this iteration's fix) | Simultaneous HTTPS-origin pinned-CID peers: skyloft `SkyA` → `online:1:webtransport:…:1:1:1, remote=1` at T+23 s; castle `CastleQa` → same, `remote=1` at first poll. Mutual scoreboard names (`SkyA`↔`CastleQa`), pill `P2P ONLINE · 1 player`, zero errors/external both hosts, identical maze. This is the exact scenario that failed at `7eec1f3` with Mixed Content. BUG-1 ✅ fixed. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p; WebTransport fix uses maintained `@libp2p/webtransport` + Kubo certhash addr — clean upstream path, no host hack needed. ✅ `usableBootstrap` pure/tested. ⚠️ Kubo-mesh still depends on hand-rolled `/dev/null`-discarding `ipfs pubsub sub` supervisor (now durable-in-snippet but not installed); promoted `scripts/test-relay.mjs` relay service would be more testable. BUG-2 (Helia) is the upstream-missing piece. Allow-all `connectionGater` + casts remain (documented deliberate). |

## Prior-bug status (from `7eec1f3` report)

| Prior bug | Status at `d2bc14c` |
|---|---|
| BUG-1 cross-host HTTPS P2P (Mixed Content `ws://`) | ✅ **Fixed & QA-verified cross-host** — WebTransport-first `DEFAULT_BOOTSTRAP` + `usableBootstrap` filtering; simultaneous skyloft↔castle HTTPS peers meshed both ways, zero errors. |
| BUG-2 no Helia/bitswap seeding | ❌ **Open, untouched at d2bc14c.** Still P0. |
| BUG-3 `:8453` WSS 502 bootstrap | ✅ Fixed (kept dropped). |
| BUG-4 external HDR CDN | ✅ Fixed (verified zero external requests in all QA probes). |
| BUG-5 FPS `Stats` overlay | ✅ Fixed. |
| BUG-6 HUD overstates connectivity | ✅ Fixed (relay vs player split). |
| BUG-7 Playwright decoupling / hygiene | ✅ Playwright decoupled. ⚠️ Gater/casts + camera framing remain (P3). |
| BUG-8 player count stuck at 0 | ✅ **Fixed & verified:** cross-host pills read `P2P ONLINE · 1 player`; status `:1:1:1` (relay:players:topicPeers) agrees with `remote-count=1`. Single-peer correctly reads `1:0:1` / `0 players`. |
| BUG-9 broken systemd snippet (`http://` API) | ✅ Snippet fixed in-tree (`IPFS_API=/dns4/127.0.0.1/tcp/5001`, checkout requirement documented). ⚠️ **Not yet installed on skyloft** (see residual below) — production still rides ad-hoc processes. |

## Defects (exact repro, prioritized)

### BUG-2 (P0, carried) — No IPFS-in-browser seeding: browsers never fetch-by-CID via libp2p nor seed/share blocks
**Repro:** `grep -rni "helia|bitswap|verified-fetch" src/ package.json scripts/` → no hits. Gateway load is plain HTTPS from Kubo; the js-libp2p node enables no bitswap/Helia. Two browsers cannot seed blocks to each other; blocking the gateway origin leaves a fresh browser unable to boot.
**Fix:** wire maintained Helia (`@helia/verified-fetch`/bitswap, `ipshipyard` service-worker gateway patterns) bootstrapped from skyloft multiaddrs, with diagnostics (CID, bitswap peers, blocks served). QA acceptance: fresh context boots with gateway origin blocked; blocks served to a second fresh peer. `ipfsVerified=false` until then.

### BUG-10 (P1, new) — Builder E2E suite flaky: smoke radar visibility (5 s default) and p2p shell observation fail intermittently under load
**Repro (QA run 1, full suite):**
```
nix develop --command bash -c 'npm run test:e2e'   # 2 passed, 2 failed, 1.5m
smoke.spec.ts:32 expect(getByTestId('radar')).toBeVisible() — "hidden", page still "Loading 3D Scene…" (default 5s expect timeout vs slower scene load)
p2p.spec.ts:73 expect(sawShell).resolves.toBe(true) — shell never observed in 10s window
# prod-kubo specs (both) passed in the same run
```
Re-run of just `smoke+p2p`: 2/2 passed (59.9 s). Root cause class: hard-coded short waits/default expect timeouts racing software-WebGL scene load + short-lived shells when the preceding Kubo tests saturate CPU. The d2bc14c commit also notes an earlier 5 s-polling flake fixed by gating — same fragility family.
**Fix:** give radar/scene assertions explicit generous timeouts (e.g. `toBeVisible({timeout: 30_000})` like canvas), wait for `shell-count` element + HUD ready before firing, and retry-fire (smoke already retries; p2p spec fires once). QA acceptance: 3 consecutive full-suite green runs.

### BUG-9 residual (P1) — Forwarder snippet fixed but not installed; production P2P depends on ad-hoc shell processes
**Repro:**
```bash
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # both topics ✅ — held by bare `ipfs pubsub sub …` PIDs since 23:00
systemctl is-enabled tank2tank-pubsub-forward          # not-found
test -d /var/lib/tank2tank                              # missing (snippet's required checkout)
```
Snippet fix itself verified in-tree (`docs/nixos-pubsub-forward.snippet.nix` now multiaddr form). But until the human clones to `/var/lib/tank2tank`, applies the snippet and `nixos-rebuild switch`, a reboot (or killing those shells) silently regresses production mesh to `remote=0` (the `8ab049d` failure). **Fix:** human applies snippet (see humanRequests); builder consider promoting `test-relay.mjs` as the maintained relay service + healthcheck on `pubsub/ls`.

### BUG-7 (P3, carried remnants) — Hygiene/visual polish
- Allow-all `connectionGater` + `as never`/`as unknown` casts in `netClient.ts` — documented deliberate; narrow before public release.
- Camera near-top-down vs reference elevated iso: wheels/treads/tread-marks illegible at play zoom (`latest.png` vs `tank-closeup.jpg`); grid lines bluer/heavier than reference. Consider lower/farther camera or default zoom-in.
- Vite chunk warnings + 26 `npm audit` vulns; headless SwiftShader FPS not representative.

## What IS solid (keep)
HTTPS-origin cross-host WebTransport mesh through real Kubo (root cause + upstream fix correct, QA-reproduced simultaneously on two machines); honest relay/player/topic status (BUG-8 fixed, pill agrees with roster); bundled-environment zero-external-fetch builds; snippet multiaddr fix; deterministic maze (identical across hosts in screenshots) + swept combat + pure protocol/interpolation with 30 unit tests; IPFS pin current with hashes matching fresh build; upstream js-libp2p stack, no forks/patches.

## Prioritized Fixes for the Builder
1. **P0 / BUG-2:** Helia/bitswap in-browser seeding with diagnostics; QA re-test with gateway blocked. This is now the sole P0 blocker to PASS.
2. **P1 / BUG-10:** De-flake E2E (explicit timeouts, wait-for-ready, retry-fire in p2p spec); require 3 consecutive green full runs.
3. **P1 / BUG-9 residual:** (builder) consider promoted relay service + `pubsub/ls` healthcheck; (human) install fixed snippet — see humanRequests.
4. **P3 / BUG-7:** Narrow connection gater/casts; camera/framing closer to reference; chunk splitting; real-GPU FPS; long-drive maze soak.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # d2bc14c…
nix develop --command bash -c 'npm ci --prefer-offline && npm run build && npm run lint && npm run test'  # PASS, 30/30 unit
nix develop --command bash -c 'npm run test:e2e'   # run1: 2/4 (prod-kubo×2 PASS; smoke radar-hidden + p2p shell FAIL) — BUG-10
nix develop --command bash -c 'npx playwright test tests/smoke.spec.ts tests/p2p.spec.ts'  # re-run: 2/2 PASS 59.9s
# QA single local preview: online:1:webtransport:…:1:0:1, shellSeen=true, zero errs/ext → latest.png
# QA gateway single (pinned CID, HTTPS :8452): online:1:webtransport, shellSeen=true, zero errs/ext → gateway-d2bc.png
# QA cross-host simultaneous (pinned CID, HTTPS :8452 both):
#   skyloft SkyA: remote=1 @~23s, status …:1:1:1 → cross-skyA-d2bc.png
#   hyrulecastle CastleQa: remote=1 @first poll, status …:1:1:1 → cross-castle-d2bc.png (copied off castle, castle temp cleaned)
#   both: scoreboard mutual names, P2P ONLINE · 1 player, identical maze, zero errs/ext
curl -X POST http://127.0.0.1:5001/api/v0/id          # Kubo 0.43.2 online, webtransport addr advertised
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # tank2tank/v1 + discovery ✅ (ad-hoc subs since 23:00; unit not-found)
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?arg=bafybeigb4rcqgwhylwglqstnu35zw5evm74sscbibwflt7zebmanz2i6za"  # recursive ✅, hashes == fresh dist
grep -rni "helia\|bitswap" src/ package.json         # (no hits → BUG-2)
ssh yeshey@hyrulecastle  # x86_64, nix 2.34.9; gw :8452 200; probe ran in prior /tmp/qa-hyrule/repo (old commit, remote CID page), temp files removed
```

## Human requests
- **NixOS (skyloft) — install the now-fixed pubsub-forwarder snippet (BUG-9 residual):** clone/update repo at `/var/lib/tank2tank`, apply `docs/nixos-pubsub-forward.snippet.nix` (now `IPFS_API=/dns4/127.0.0.1/tcp/5001`), `nixos-rebuild switch`, verify `systemctl is-active tank2tank-pubsub-forward` and `curl -X POST :5001/api/v0/pubsub/ls` lists both topics after reboot. Currently the unit does not exist (`not-found`), `/var/lib/tank2tank` is missing, and mesh depends on two ad-hoc `ipfs pubsub sub` processes started 23:00 — safe to kill once the unit is active. No other host change needed for BUG-1: WebTransport bootstrap works with current Kubo config, no WSS proxy required.
- No secrets/self-host changes otherwise requested.
