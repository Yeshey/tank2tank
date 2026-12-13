# QA Report — Tank2Tank @ `8ab049d`

- **Tested Commit:** `8ab049d` (merge of `35e6aa5 feat(M3): real-time P2P multiplayer via js-libp2p (gossipsub + circuit relay via skyloft Kubo)` into HEAD)
- **Branch / worktree:** `t3/17274cd4` at `/home/yeshey/.t3/worktrees/tank2tank/t3-17274cd4-70aeef8fd3244e2d`
- **Date / hosts:** 2026-12-13, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online) + `hyrulecastle` (`x86_64-linux`, via Tailscale SSH, Nix Playwright Chromium cloned from GitHub at `8ab049d`, built there)
- **Method:** `nix develop` (Node 24.22.3, Nix Playwright Chromium-1248) — `npm ci && npm run build && npm run lint`, unit tests, builder E2E, plus **QA-owned** headless runs: (1) single-player local preview, (2) 2-peer same-host via production default bootstrap (Kubo `:4002` IPv6 WS + Tailscale `:8453` WSS), (3) same with IPv6-only `?bootstrap=`, (4) IPFS gateway load `http://127.0.0.1:8181/ipfs/<CID>/`, (5) cross-host skyloft peer (gateway) vs hyrulecastle peer (Tailscale `:8452` gateway) simultaneously. No app source modified; only this report + `docs/screenshots/`. All QA servers/browsers killed (`trap EXIT`); hyrulecastle `/tmp/qa-hyrule` test procs killed.

## Verdict: **PARTIAL**

Single-player is solid and M3's *local-relay* P2P genuinely works (builder E2E reproduced: 2 browsers discover each other through the loopback js-libp2p relay, `remote-count=1` both ways, cross-fire — see `docs/screenshots/p2p-a.png`/`p2p-b.png`). **But production P2P through skyloft's Kubo does not work at all**: with the default bootstrap, two peers on skyloft itself never discover each other (`remote-count=0` after 60 s+, scoreboards never cross-list), the only connection is a transient `ws` to Kubo that drops to 0 peers after ~25 s, and the Tailscale `:8453` WSS bootstrap always 502s. The same failure repeats cross-host (hyrulecastle peer never even reaches 1 peer). IPFS *gateway* fetch works and the pinned CID is current, but there is **no IPFS-in-browser seeding** (no Helia/bitswap code at all). Two prior P1s also remain unfixed: external HDR CDN fetch and FPS `Stats` overlay shipped on. So: ship-shape single-player demo, not yet a working multiplayer/IPFS-seeding product.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Clean exit 0. Vite chunk warnings only (`vendor-rapier` 2.10 MB / 777 kB gzip, `vendor-libp2p` 965 kB, `vendor-three` 696 kB, app 591 kB). `npm ci` reports 26 audit vulns (1 low, 5 mod, 16 high, 4 critical) — informational. Fresh build asset hashes match pinned CID exactly (`index-QHfR9nuE.js`, `vendor-libp2p-BJl7iIFH.js`, …). |
| Unit tests (`npm run test` = vitest) | ✅ PASS | 26/26 (maze 7, combat 7, protocol 8, remoteWorld 4). Prior BUG-2 (Vitest collecting Playwright spec) **fixed** via `vitest.config.ts` include `src/**/*.test.ts`. |
| Builder E2E (`npm run test:e2e`, local relay) | ✅ PASS (hermetic only) | 2/2 in 44 s: smoke + two-browser P2P through `scripts/test-relay.mjs` on loopback. Zero page errors after WebGL-noise filter. Remote tank/name/scoreboard visible in `p2p-a.png`. **This proves js-libp2p logic, not production topology.** |
| Visuals vs `docs/reference/` | ⚠️ PARTIAL | Matches reference structure: white grid floor (now blue-gray grid lines vs reference light-gray), thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank, dark treads, pill HUD, circular radar (`docs/screenshots/latest.png`). Defects: **FPS `Stats` overlay still visible top-left** (`SHOW_FPS_STATS=true`, `src/constants.ts:4`); camera near-top-down makes tank small and 5 wheels/treads barely legible (reference is elevated iso close-up); walls thinner/flatter than reference's chunky blocks; tread marks not visible at this zoom. |
| Infinite maze (determinism/connectivity) | ✅ PASS | Pure seeded generator (`src/lib/maze.ts`), 7/7 unit tests (BFS connectivity, ≥2 openings/boundary, symmetry). Identical walls at spawn across QA's multiple browser runs (same layout in every screenshot). Drive/aim/fire streamed with no context loss. Long-drive soak still not done by QA. |
| Minimap / radar | ✅ PASS (local) | Circular radar bottom-right, walls + heading wedge + dummy blips, north-up. Remote blips only appear when a remote tank exists (local-relay E2E); never observed in production runs because no remote ever connected. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local) | WASD drives, mouse aims, click fires (`shell-count` 0→1 observed), swept collision unit-tested (7/7), HP 100, respawn/feed code present. QA did not visually confirm a dummy kill; builder smoke asserts firing only. Remote fire/hit sync verified only via local relay. |
| IPFS fetch (gateway load) | ✅ PASS | CID `bafybeicnhn4j27324qvmylxfqhigpp6gt3hdptfmnbvn2ot7zi4nyttqye` pinned recursive on Kubo (API check ✅), HTTP 200 from `:8181` and `https://skyloft.tailb6874b.ts.net:8452` (also from hyrulecastle: both 200). Headless Chromium loaded `/ipfs/<CID>/` cleanly, entered arena, zero page errors. `base:'./'` verified (`./assets/…`). |
| IPFS browser seeding (Helia/bitswap) | ❌ FAIL / NOT IMPLEMENTED | `grep -rni "helia\|bitswap\|verified-fetch\|service-worker" src/ package.json scripts/` → **no hits**. Browsers never join the IPFS/bitswap network; the js-libp2p node in `netClient.ts` enables no bitswap/Helia service, so fetching via gateway ≠ seeding/sharing blocks browser-to-browser. HUD pill says "P2P", never IPFS peer/block info. See BUG-2. |
| Same-host P2P via production Kubo (`skyloft`) | ❌ FAIL | Two simultaneous Chromium peers, default bootstrap: both `online:1:ws` at t+5 s then degrade; after 15 s wait both `online:0` + `remote=0` (transient Kubo WS connection drops, never re-meshes). IPv6-only `?bootstrap=` retry: stable `online:1:ws` (that 1 peer is Kubo) for 60 s but **`remote=0` the whole time** — peers never discover/mesh through the real Kubo relay. Scoreboards show only self + 2 dummies. Contrast: local-relay E2E passes same code path → fault is production relay/discovery against Kubo, not game protocol. See BUG-1. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ❌ FAIL | Real simultaneous test run: skyloft peer (gateway `:8181`) held `online:1:ws, remote=0` for 64 s; hyrulecastle peer (`https://skyloft…:8452/ipfs/<CID>/`, Chromium via `nix develop` on x86_64) stuck at `online:0, remote=0` for 48 s+ — never connected even to Kubo. Neither saw the other. Gateway reachability cross-host ✅; P2P ❌. See BUG-1. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p; stack is maintained upstream (`js-libp2p@3.5.6`, `@libp2p/*` exact pins, gossipsub, circuit-relay-v2, WebRTC) — good. ⚠️ Hand-rolled glue worth flagging: `connectionGater` allow-all (`denyDial* → false`), `dial(addrs as never)`, `pubsub as unknown as {…}` casts, manual dial-on-discovery + manual bootstrap dials, JSON codec in `protocol.ts` (fine, pure+tested). ⚠️ Test relay must manually subscribe to game+discovery topics or browsers never mesh (`scripts/test-relay.mjs`) — production Kubo has no such subscription, which is a plausible root cause of BUG-1 the builder must rule in/out. ⚠️ `@playwright/test@1.64.0` still coupled to Nix chromium-1248 (human directive asked to decouple via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`; `flake.nix` still only sets `PLAYWRIGHT_BROWSERS_PATH`). ⚠️ Legacy `gh-pages` deploy scripts remain despite IPFS-first directive. |

## Defects (exact repro, prioritized)

### BUG-1 (P0) — Production P2P through skyloft Kubo never meshes peers (same-host and cross-host)
**Repro:**
1. Same-host, default bootstrap: serve `dist/` (`npm run preview -- --host 127.0.0.1 --port 4173`), open 2 Chromium contexts, name them `QAPeerA`/`QAPeerB`, drive/fire, wait 60 s. Result: `p2p-status` goes `online:1:ws:…` → `online:0::…`, `remote-count=0` on both, scoreboards never cross-list (screenshots `prod-final-A.png`).
2. Same-host, IPv6-only: `?bootstrap=/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ` (skip broken `:8453`). Result: stable `online:1:ws` (Kubo only), `remote=0` for full 60 s on both peers, zero console errors.
3. Cross-host: skyloft peer at `http://127.0.0.1:8181/ipfs/<CID>/` + hyrulecastle peer at `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/` simultaneously. Result: skyloft `remote=0` (64 s), hyrulecastle `online:0, remote=0` (48 s+).
4. Control: builder E2E with loopback `scripts/test-relay.mjs` relay on same code → `remote-count=1` both ways ✅ (isolates fault to Kubo-as-relay/discovery, not `protocol.ts`/rendering).

**Likely causes to investigate (builder):** Kubo gossipsub does not subscribe/forward `tank2tank/v1` + `_peer-discovery._p2p._pubsub` the way the test relay explicitly does; Circuit Relay v2 reservation/listen (`/p2p-circuit`, `/webrtc`) against Kubo may fail silently (only `ws` transport label ever observed — never `webrtc`/`circuit-relay`); Tailscale `:8453` WSS bootstrap 502s on every load (console error, see BUG-3) wasting one of only two bootstrap addrs; HUD "ONLINE" is set on node start (`netClient.ts` emits `online` immediately) and `peers` counts connections incl. the relay, so the pill overstates health (1 peer = Kubo, not a player).
**Fix:** reproduce against real Kubo (not loopback relay) in E2E — e.g. a test-mode/bootstrap pointing at skyloft Kubo — and make 2-browser discovery pass there before claiming M3. Options: ensure browsers mesh via gossipsub through Kubo (subscribe/forwarding, floodPublish already on), verify relay reservations succeed and `/webrtc` listen addrs are advertised/discoverable, add diagnostics distinguishing relay vs player peers and transport labels actually observed. If Kubo cannot relay pubsub discovery reliably, use a tiny dedicated js-libp2p relay service (as in `scripts/test-relay.mjs`, promoted to a maintained deployment on skyloft) while keeping Kubo for IPFS/bootstrap — still zero-overload. Fix `:8453` Serve proxy (human/NixOS request below) or drop it from defaults.

### BUG-2 (P0) — No IPFS-in-browser: browsers never fetch-by-CID via libp2p nor seed/share blocks (M2 absent)
**Repro:** `grep -rni "helia\|bitswap" src/ package.json` → no matches. Loading from gateway is plain HTTP fetch from Kubo; the js-libp2p node serves no bitswap. Two browsers therefore cannot seed blocks to each other — kill/ block the gateway and a fresh browser cannot obtain the bundle P2P.
**Fix:** wire a maintained stack (Helia `@helia/verified-fetch`/bitswap or Kubo-fronted approach) bootstrapped from skyloft multiaddrs, with visible IPFS diagnostics (CID, bitswap peers, blocks served). QA must be able to: load once via IPFS-libp2p, then load a fresh context with gateway origin blocked/unavailable and still boot + observe seeding. Until then `ipfsVerified=false` for seeding (fetch-only PASS in matrix).

### BUG-3 (P1) — Tailscale `:8453` WSS bootstrap always 502 (console error on every production load)
**Repro:** Every QA production/gateway run: `WebSocket connection to 'wss://skyloft.tailb6874b.ts.net:8453/' failed: … Unexpected response code: 502`; `curl -k https://skyloft.tailb6874b.ts.net:8453/` → `HTTP/2 502` (also from hyrulecastle). This is `DEFAULT_BOOTSTRAP[0]` in `src/lib/netClient.ts:56`.
**Impact:** half the default bootstrap is dead; hyrulecastle peer gets zero working bootstrap routes except possibly IPv6 `:4002` (which still didn't mesh, BUG-1). Also pollutes the "zero errors" claim — builder E2E filters/misses it because it uses loopback relay.
**Fix:** builder: remove or fix `:8453` default until Serve proxy actually forwards WSS to Kubo `:4002`; human/NixOS: check `tailscale serve` config for :8453 → `http://127.0.0.1:4002` forwarding (see humanRequests).

### BUG-4 (P1) — External HDR CDN fetch still shipped (breaks IPFS/offline story; carried from prior QA)
**Repro:** Every browser run: `301 https://raw.githack.com/pmndrs/drei-assets/…/hdri/potsdamer_platz_1k.hdr` → `200 https://raw.githubusercontent.com/…` (`src/components/scene/SceneSetup.tsx:63 <Environment preset="city">`).
**Impact:** CID-pinned game phones a third-party CDN at runtime; offline/NAT-restricted players (hyrulecastle) get degraded lighting and leaked IPs. Violates the self-contained-bundle directive.
**Fix:** bundle env lighting locally (three `RoomEnvironment`/PMREM or self-hosted HDR under `public/` pinned into CID); verify zero external requests in QA network log.

### BUG-5 (P2) — FPS `Stats` overlay shipped ON (carried from prior QA)
**Repro:** Screenshots show `4 FPS (…)` top-left in `latest.png`/`p2p-a.png`. `src/constants.ts:4 SHOW_FPS_STATS = true`, gated in `GameScene.tsx:465`.
**Fix:** default `false` (or `?debug` gate). Note headless SwiftShader FPS is not representative — capture a real-GPU number before claiming perf.

### BUG-6 (P2) — HUD/status overstates connectivity; connection drops silently
**Repro:** Pill shows green "P2P ONLINE" in all production runs while `peers` is only the Kubo relay (or drops to 0 with state still `online`). `netClient.ts` emits `online` right after `createLibp2p` regardless of bootstrap dial success; failed dials are swallowed (`.catch(() => undefined)`); `refreshPeers` counts relay connections as "peers". A player cannot distinguish "connected to relay, alone" from "in a match".
**Fix:** derive state from actual bootstrap/relay connection + reservation; label relay vs player peers; surface last dial error in pill/`data-testid`; auto-retry bootstrap dials with backoff (currently one-shot at start; the ~25 s drop to 0 peers never recovers in QA's 60 s samples).

### BUG-7 (P3) — Hygiene / maintainability leftovers
- Playwright↔Nix coupling not decoupled per human directive (`flake.nix` sets `PLAYWRIGHT_BROWSERS_PATH` only; no `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` + `launchOptions.executablePath`). Will break on `nix flake update`.
- Legacy `gh-pages` scripts/dep remain (`package.json` predeploy/deploy) despite IPFS-first directive; drone `deploy` with `base:'./'` would break under `/tank2tank/` subpath.
- Allow-all `connectionGater` + `as never`/`as unknown` casts in `netClient.ts` — documented as deliberate for Tailscale/loopback, but narrow it (allow-list bootstrap/discovered addrs) before public release.
- Vite chunk warnings + 26 audit vulns; Rapier init deprecation warning (non-error) still present in console noise.
- Visual polish (minor): camera too top-down vs reference elevated iso; wheels/treads illegible at gameplay zoom; tread marks faint; grid lines bluer/heavier than reference. Screenshot evidence in `latest.png` vs `docs/reference/arena-view.jpg` / `tank-closeup.jpg`.

## What IS solid (keep)
Deterministic maze + swept combat + pure protocol/snapshot-interpolation (`protocol.ts`, `remoteWorld.ts`) with 26 unit tests; local-relay two-browser sync incl. remote rendering/scoreboard/radar (`p2p-a.png`); IPFS gateway pin current with fresh-build hashes; upstream js-libp2p stack with exact pins and no forked patches; honest `MEMORY.md` ADR-006 (it already flags `:8453` 502).

## Prioritized Fixes for the Builder
1. **P0 / BUG-1:** Make 2-browser P2P pass against **real skyloft Kubo** (add a production-bootstrap E2E; debug relay reservation/gossipsub forwarding/discovery). Do not claim M3 done on loopback-relay evidence alone. Consider promoting `test-relay.mjs` to a tiny maintained relay service if Kubo can't mesh pubsub.
2. **P0 / BUG-2:** Implement Helia/bitswap in-browser seeding with diagnostics; QA re-test: fresh browser boots from P2P blocks with gateway unavailable.
3. **P1 / BUG-3+4+6:** Fix/remove `:8453` bootstrap; bundle lighting (zero external fetches); honest connection state + bootstrap retry/backoff + relay-vs-player peer labels.
4. **P2 / BUG-5+7:** `SHOW_FPS_STATS=false`; decouple Playwright from Nix chromium revision; drop `gh-pages`; narrow connection gater; camera/tank framing closer to reference.
5. **P3:** Chunk splitting, `npm audit fix` under nix node, real-GPU FPS capture, long-drive maze-streaming soak.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 8ab049d…
nix develop --command bash -c 'npm ci --prefer-offline && npm run build && npm run lint'  # PASS (exit 0)
nix develop --command bash -c 'npm run test'        # 26/26 PASS
nix develop --command bash -c 'npm run test:e2e'    # 2/2 PASS via loopback relay (hermetic)
# QA single/gateway: headless Chromium (Nix) → name → arena → WASD → mouse-aim → fire → docs/screenshots/latest.png
#   local preview: 0 page errors; HDR 301→200 (BUG-4); wss :8453 502 console error (BUG-3)
#   gateway http://127.0.0.1:8181/ipfs/bafybeicnhn4j27324qvmylxfqhigpp6gt3hdptfmnbvn2ot7zi4nyttqye/ → clean arena entry, online:1:ws sustained 25 s
# QA 2-peer production (default + IPv6-only ?bootstrap=): remote-count=0 after 60 s (BUG-1); prod-final-A.png
ssh yeshey@hyrulecastle 'cd /tmp/qa-hyrule/repo && git checkout 8ab049d && nix develop --command "npm ci && npm run build"'  # PASS, hashes match CID
# Cross-host simultaneous: skyloft gateway peer + hyrulecastle https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/ peer → both remote=0 (hyrule online:0)
curl -X POST http://127.0.0.1:5001/api/v0/id          # PeerID 12D3KooWE22D…WZ, Kubo online
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?arg=bafybeicnhn4j27324qvmylxfqhigpp6gt3hdptfmnbvn2ot7zi4nyttqye"  # recursive ✅
grep -rni "helia|bitswap" src/ package.json          # (no hits → BUG-2)
grep -rn "preset=\"city\"\|SHOW_FPS_STATS" src/      # SceneSetup.tsx:63, constants.ts:4 (BUG-4/5)
```

## Human requests
- **NixOS (skyloft):** Tailscale Serve `:8453` returns 502 for Kubo WSS — please verify/fix the Serve proxy mapping for `/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss` → Kubo swarm WS `:4002` (read-only QA check: `curl -k https://skyloft.tailb6874b.ts.net:8453/` = 502). If not fixable via Serve, builder should remove `:8453` from default bootstrap and rely on IPv6 `:4002` (plus a proper relay, BUG-1).
- **NixOS/Kubo config check (only if builder's BUG-1 fix requires it):** confirm Circuit Relay v2 reservations + gossipsub forwarding expectations for browser peers on Kubo; if a dedicated tiny js-libp2p relay service is needed on skyloft, that is a builder-repo change (systemd/NixOS snippet to be recorded by builder, not edited by QA).
- No other host changes requested. Kubo pin/gateway/HTTPS `:8452` all healthy.
