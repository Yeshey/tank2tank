# QA Report — Tank2Tank @ `7eec1f3`

- **Tested Commit:** `7eec1f3e23e00b3bcffb2eb3e77195a9c5261a11` — `fix(M3/M2): mesh browsers through real skyloft Kubo (QA BUG-1 root cause) + BUG-3/4/5/6/7`
- **Branch / worktree:** `t3/458e943f` at `/home/yeshey/.t3/worktrees/tank2tank/t3-458e943f-4f4b10ca36281c77`
- **Date / hosts:** 2026-12-13, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`) + `hyrulecastle` (`x86_64-linux`, Tailscale SSH, Nix Playwright Chromium, code fetched at `7eec1f3` from origin)
- **Method:** `nix develop` — mandated `npm ci --prefer-offline && npm run build && npm run lint`, unit tests, builder E2E (3 specs), plus **QA-owned headless probes** (Playwright Chromium from Nix, `trap EXIT` cleanup): (1) single-player local preview, (2) single via IPFS gateway `http://127.0.0.1:8181/ipfs/<CID>/`, (3) two-peer same-host via **production default bootstrap** (real Kubo IPv6 WS `:4002`, no local relay), (4) cross-host simultaneous: skyloft gateway peer vs hyrulecastle peer first from HTTPS gateway `:8452`, then from HTTP `:8181` origin. No app source modified; only this report + `docs/screenshots/`. All QA servers/browsers killed; hyrulecastle `/tmp/qa7e-hyrule` removed and its checkout reset.

## Verdict: **PARTIAL**

Real progress over `8ab049d`: **same-host production P2P through real skyloft Kubo now works** — independently reproduced by QA (not just builder E2E): two browsers mesh via Kubo gossipsub, `remote-count=1` both ways in ~24 s, cross-listed names/scoreboard, remote tank + radar blip visible, zero page/console errors, zero external requests (`docs/screenshots/prod-qa7e-a.png`/`prod-qa7e-b.png`). Prior BUG-3 (dead `:8453`), BUG-4 (CDN HDR), BUG-5 (FPS overlay) and BUG-7 (Playwright↔Nix coupling, gh-pages) are **fixed and verified**. Single-player, maze, combat, minimap and IPFS *gateway fetch* (fresh-build hashes == pinned CID `bafybeihqp6b3cjlguotplp4czdpfslumpkkzbjrb7rrzdxcmishsckocvq`) are solid.

But two P0s remain open, so this is not yet the IPFS-seeding cross-host product: **(1) cross-host `skyloft↔hyrulecastle` P2P from the real HTTPS gateway origin still fails** — Chromium blocks the only bootstrap (`ws://` IPv6) as Mixed Content, castle peer stuck `connecting:0, remote=0`; from an HTTP origin it connects to Kubo and briefly saw a remote, but mutual simultaneous visibility was **not** proven in QA's window (skyloft peer logged `remote=0` for its full 110 s). **(2) No Helia/bitswap browser seeding exists** (builder admits BUG-2 deferred) — browsers fetch plain HTTP from the gateway and never share blocks P2P. Additionally the Kubo pubsub forwarder that makes production P2P work is currently only **ad-hoc processes on skyloft**, and the shipped systemd snippet that would make it durable is broken (`IPFS_API=http://…` rejected by `ipfs --api`, proven live). HUD also now *understates* players (`RELAY ONLY · 0 players` while a remote tank is in match).

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0. Vite chunk warnings only (`vendor-rapier` 2.10 MB, `vendor-libp2p` 965 kB, `vendor-three` 697 kB). `npm ci`: 26 audit vulns (1 low, 5 mod, 16 high, 4 critical) — informational. |
| Unit tests (`npm run test`) | ✅ PASS | 26/26 (maze 7, combat 7, protocol 8, remoteWorld 4). |
| Builder E2E (`npm run test:e2e`) | ✅ PASS | 3/3 in 1.3 m: smoke + local-relay P2P + **`prod-kubo.spec.ts` (default bootstrap → real Kubo)**. QA re-ran independently; not taken on trust (see probes below). |
| Visuals vs `docs/reference/` | ⚠️ PARTIAL | `docs/screenshots/latest.png` (QA single-player): white grid floor, thick rounded light-gray maze walls, soft shadows, sky-blue rounded tank, circular radar, pill HUD, **no FPS `Stats` overlay** (BUG-5 fixed). Defects carried: camera is near-top-down vs reference elevated-isometric close-up, so tank is small and 5 wheels/treads + tread marks are barely legible at gameplay zoom; walls read thinner/flatter than reference chunky blocks; grid lines bluer/heavier than reference light-gray. No external HDR/font fetches (BUG-4 fixed). |
| Infinite maze (determinism/connectivity) | ✅ PASS | Seeded generator, 7/7 unit tests (BFS connectivity, ≥2 openings/boundary). Identical spawn layout across QA's local/gateway/two-peer runs (same walls in every screenshot). Long-drive soak not done by QA. |
| Minimap / radar | ✅ PASS | Circular radar bottom-right, walls + heading wedge + dummy blips in `latest.png`; remote blip in `prod-qa7e-b.png`. North-up. |
| Combat (drive/aim/fire/hit) | ✅ PASS (local + remote visibility) | QA probe: WASD drive, mouse aim, shell fired (`shellSeen=true`, HP 100), zero errors locally and via gateway. Cross-fire in prod-2-peer: A fired after mesh, both stayed `remote=1`. No dummy-kill visually confirmed by QA. |
| IPFS fetch (gateway load) | ✅ PASS | CID pinned recursive ✅ (`pin/ls`). HTTP 200 from `:8181` and `https://skyloft…:8452` (also from hyrulecastle). Fresh `dist/index.html` asset hashes **exactly match** pinned CID (`index-BsOBDLBm.js`, `vendor-libp2p-BJl7iIFH.js`, …). Headless Chromium loaded `/ipfs/<CID>/`, entered arena, fired, zero page/console errors, zero external requests. `base:'./'` ✅. |
| IPFS browser seeding (Helia/bitswap) | ❌ FAIL / NOT IMPLEMENTED | `grep -rni "helia\|bitswap\|verified-fetch\|service-worker" src/ package.json scripts/` → **no hits**. Gateway load is plain HTTP; js-libp2p node serves no bitswap. Fresh browser with gateway blocked cannot boot P2P. Builder commit message admits BUG-2 deferred. See BUG-2. |
| Same-host P2P via production Kubo (`skyloft`) | ✅ PASS (with live forwarder) | QA probe (preview origin, default bootstrap, real Kubo `:4002` IPv6 WS): `online:1:ws:…:1:0` (relay=1), `remote-count=1` both peers at ~24 s, mutual scoreboard names (`A sees BravoQA=true, B sees AlphaQA=true`), zero errors/external. **Precondition:** Kubo subscribed to `tank2tank/v1` + `_peer-discovery._p2p._pubsub` — verified live (`pubsub/ls` shows both; ad-hoc `scripts/kubo-pubsub-forward.sh` processes running since 22:06 + one stray earlier discovery sub since 21:45). Durability of that precondition is broken — see BUG-9. Note HUD pill reads `P2P RELAY ONLY · 0 players` even at `remote=1` — see BUG-8. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ❌ FAIL (HTTPS origin) / ⚠️ partial evidence (HTTP origin) | Simultaneous test: skyloft peer (`:8181` gateway, 110 s) held `online:1:ws, remote=0` throughout. Hyrulecastle peer from **HTTPS `:8452`** gateway: `connecting:0::…:0:0, remote=0` for 55 s, console: *Mixed Content … insecure WebSocket `ws://[2603:…]:4002/` blocked; must be WSS* (retries every ~10 s, same error) — never connected even to Kubo (`cross-hyrule-https-qa7e.png`). Hyrulecastle peer from **HTTP `:8181`** origin: `online:1:ws` to Kubo, `remote=1` at 6.5–11.5 s then `remote=0` (skyloft peer exited in that window; mutual visibility not established). Builder's claim "skyloft peer saw castle peer" was **not reproduced** by QA in a clean simultaneous window. See BUG-1. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No patches/forks of js-libp2p; maintained upstream exact pins (`libp2p@3.5.6`, `@libp2p/*`, gossipsub, circuit-relay-v2). ✅ BUG-7 Playwright decoupling done (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` in `flake.nix` shellHook + `launchOptions`); gh-pages dropped. ⚠️ Kubo-mesh fix is a hand-rolled `ipfs pubsub sub` supervisor (discards all messages to `/dev/null`, restart-loops forever) — clever but brittle, and its systemd snippet is untested/broken (BUG-9); a promoted dedicated js-libp2p relay service (`scripts/test-relay.mjs` already subscribes correctly) would be the maintained, testable form. ⚠️ `connectionGater` allow-all + `as never`/`as unknown` casts remain (documented deliberate for TS/loopback). |

## Prior-bug status (from `8ab049d` report)

| Prior bug | Status at `7eec1f3` |
|---|---|
| BUG-1 production P2P never meshes | ✅ **Fixed same-host** (Kubo pubsub forwarder; QA-reproduced). ❌ **Still open cross-host via HTTPS** (mixed-content/no WSS bootstrap) — now the P0. |
| BUG-2 no Helia/bitswap seeding | ❌ **Open, admitted deferred** by builder. Still P0. |
| BUG-3 `:8453` WSS 502 bootstrap | ✅ Fixed — addr dropped from `DEFAULT_BOOTSTRAP` + `docs/deploy/bootstrap.json`; zero `:8453` errors in QA logs. |
| BUG-4 external HDR CDN (`preset="city"` + troika/jsdelivr) | ✅ Fixed — bundled `RoomEnvironment` PMREM + canvas-sprite name tags; QA probes: zero external requests, no githack/jsdelivr strings in `dist/assets/*.js`. |
| BUG-5 FPS `Stats` overlay on | ✅ Fixed — `SHOW_FPS_STATS=false`; absent in QA screenshots. |
| BUG-6 HUD overstates connectivity | ⚠️ Mostly fixed (relay vs player split, `connecting` until relay dial lands, dial errors surfaced, 10 s retry) — but see new BUG-8 (player count stuck at 0 via gossipsub meshing). |
| BUG-7 Playwright/gh-pages/casts hygiene | ✅ Playwright decoupled, gh-pages removed. ⚠️ Allow-all gater/casts remain (documented). |

## Defects (exact repro, prioritized)

### BUG-1 (P0) — Cross-host P2P from HTTPS gateway origin impossible: only bootstrap is insecure `ws://` IPv6 (Mixed Content)
**Repro:**
1. Skyloft peer: `http://127.0.0.1:8181/ipfs/bafybeihqp6b3cjlguotplp4czdpfslumpkkzbjrb7rrzdxcmishsckocvq/` → `online:1:ws:…:1:0, remote=0` for 110 s.
2. Hyrulecastle peer (Chromium via `nix develop` on x86_64): `https://skyloft.tailb6874b.ts.net:8452/ipfs/<same CID>/`, name `CastleHTTPS` → `connecting:0::…:0:0, remote=0` for 55 s; console every ~10 s: *Mixed Content: … attempted to connect to insecure WebSocket `ws://[2603:c027:8700:c37e:0:531d:cd87:4b3f]:4002/` … blocked; must be available over WSS*.
3. Control (HTTP origin): same castle peer from `http://100.97.153.5:8181/ipfs/<CID>/` → `online:1:ws` to Kubo immediately, `remote=1` briefly — proves castle→Kubo WS transport works; the blocker is specifically secure-origin → insecure-WS, plus the dead Tailscale `:8453` WSS path (Kubo resets/times-out WS on TS interfaces per builder notes; QA did not retest `:8453` dials since builder dropped it).

**Impact:** the canonical user URL is the HTTPS `:8452` gateway; every player arriving there (i.e. all real cross-host players) gets `P2P CONNECTING…` forever. Dropping `:8453` (correct for the 502 noise) left a **single** bootstrap that only works from HTTP/loopback origins.
**Fix:** provide a WSS-reachable bootstrap (human/NixOS request below): e.g. Kubo WS-over-Tailscale-Serve made to actually upgrade, or a tiny WSS reverse proxy / dedicated js-libp2p relay service on skyloft with a valid cert on a public/TS name, added to `DEFAULT_BOOTSTRAP` as `/wss/` (prefer ordering WSS first so HTTPS origins never attempt `ws://`). Alternatively serve the game only from HTTP origins — unacceptable for real browsers. QA re-test must be simultaneous HTTPS-origin peers on both hosts, `remote=1` **both ways**.

### BUG-2 (P0, carried) — No IPFS-in-browser seeding: browsers never fetch-by-CID via libp2p nor seed/share blocks
**Repro:** `grep -rni "helia\|bitswap" src/ package.json` → no hits. Gateway load is plain HTTP from Kubo; the js-libp2p node enables no bitswap/Helia. Two browsers therefore cannot seed blocks to each other.
**Fix:** wire maintained Helia (`@helia/verified-fetch`/bitswap) bootstrapped from skyloft multiaddrs, with diagnostics (CID, bitswap peers, blocks served). QA acceptance: fresh context boots with gateway origin blocked, blocks served to a second fresh peer. `ipfsVerified=false` until then (fetch-only PASS above).

### BUG-9 (P1, new) — Durable Kubo pubsub forwarder shipped broken: systemd snippet uses `http://` API form that `ipfs --api` rejects
**Repro:**
```bash
ipfs --api http://127.0.0.1:5001 pubsub sub tank2tank/v1
# Error: failed to parse multiaddr "http://127.0.0.1:5001": must begin with /
```
`docs/nixos-pubsub-forward.snippet.nix:29` sets `Environment = "IPFS_API=http://127.0.0.1:5001"`, which `scripts/kubo-pubsub-forward.sh` passes straight to `ipfs --api` (script default is correctly `/dns4/127.0.0.1/tcp/5001`; its own header even notes http form fails). If the human applies the snippet as-is, the unit restart-loops subscribing to nothing and production P2P silently regresses to `remote=0` (the `8ab049d` failure). Currently production works only because builder-launched ad-hoc processes (22:06, plus a stray 21:45 discovery-only sub) hold the subscriptions — they die with those shells/next reboot.
**Fix:** change snippet to `IPFS_API=/dns4/127.0.0.1/tcp/5001`; also fix snippet `ExecStart` path assumption (`/var/lib/tank2tank/…` checkout must exist) and verify the unit actually subscribes (`pubsub/ls` + `systemctl status`) after `nixos-rebuild`. Prefer promoting `scripts/test-relay.mjs` (correctly subscribes to both topics, tested) as the maintained skyloft relay service over the `/dev/null`-discarding `pubsub sub` supervisor — or keep Kubo forwarding but add a healthcheck/alert when `pubsub/ls` loses the topics. Kill the stray duplicate 21:45 sub.

### BUG-8 (P2, new) — HUD player count stuck at 0 while remote players are in match (`playerPeers` counts connections, not gossipsub topic peers)
**Repro:** QA two-peer prod run at `remote-count=1` both ways, remote tank + name + scoreboard visible (`prod-qa7e-a.png`): `p2p-status = online:1:ws:…:1:0` and pill reads **“P2P RELAY ONLY · 0 players · 1 relay · ws”**. `refreshPeers()` in `netClient.ts` derives `playerPeers` from `node.getConnections()`; peers meshed purely via gossipsub-through-Kubo have no direct connection, so they never count. (Same-host local-relay E2E presumably dials directly via `/webrtc`//p2p-circuit and counts correctly — production path differs.)
**Impact:** inverse of old BUG-6: pill now tells a player in a live match they are alone. Test diagnostics (`:relay:players` fields) also mislead.
**Fix:** derive displayed player count from gossipsub topic peers / `RemoteWorld` roster (or count discovered pubsub peers), labelled e.g. “players in topic”; keep connection-based relay count separate. QA acceptance: pill shows `P2P ONLINE · 1 player` whenever `remote-count=1`.

### BUG-7 (P3, carried remnants) — Hygiene/visual polish
- Allow-all `connectionGater` + `dial(addrs as never)` / pubsub casts in `netClient.ts` — documented deliberate; narrow before public release.
- Camera near-top-down vs reference elevated iso: wheels/treads/tread-marks illegible at play zoom (`latest.png` vs `docs/reference/tank-closeup.jpg`); consider lower/further camera or slight default zoom-in. Grid lines bluer/heavier than reference.
- Vite chunk warnings + 26 `npm audit` vulns; headless SwiftShader FPS not representative — capture real-GPU FPS before perf claims.

## What IS solid (keep)
Same-host production mesh through real Kubo (root cause correctly diagnosed + QA-reproduced); bundled-environment zero-external-fetch builds; honest-ish relay/player status scaffolding + bootstrap retry; Playwright/Nix decoupling; deterministic maze + swept combat + pure protocol/interpolation with 26 unit tests; IPFS pin current with hashes matching a fresh build; upstream js-libp2p stack, no forks/patches.

## Prioritized Fixes for the Builder
1. **P0 / BUG-1:** Ship a WSS bootstrap reachable from HTTPS origins (builder: add `/wss/` addrs to `DEFAULT_BOOTSTRAP` + `docs/deploy/bootstrap.json`; host side per humanRequests). Add a cross-host (or HTTPS-origin) E2E/debug probe — do not claim cross-host on HTTP-origin evidence.
2. **P0 / BUG-2:** Helia/bitswap in-browser seeding with diagnostics; QA re-test with gateway blocked.
3. **P1 / BUG-9:** Fix snippet `IPFS_API` to multiaddr form (one line) — or replace Kubo-sub supervisor with promoted `test-relay.mjs` systemd service; verify `pubsub/ls` after rebuild; remove stray duplicate sub.
4. **P2 / BUG-8:** Pill player count from topic roster, not direct connections.
5. **P3 / BUG-7:** Narrow connection gater/casts; camera/framing closer to reference; chunk splitting; real-GPU FPS; long-drive maze soak.

## Repro summary (commands used)
```bash
git rev-parse HEAD  # 7eec1f3…
nix develop --command bash -c 'npm ci --prefer-offline && npm run build && npm run lint'  # PASS exit 0
nix develop --command bash -c 'npm run test'       # 26/26 PASS
nix develop --command bash -c 'npm run test:e2e'   # 3/3 PASS (smoke + local-relay P2P + prod-Kubo), 1.3m
# QA single (preview + gateway :8181): name → drive WASD → aim → fire shellSeen=true → zero errs/ext → docs/screenshots/latest.png, gateway-qa7e.png
# QA 2-peer prod (default bootstrap, real Kubo): remote=1 both ways ~24s, names cross-listed, zero errs/ext → prod-qa7e-a.png / prod-qa7e-b.png (pill BUG-8 visible)
# QA cross-host simultaneous: skyloft :8181 peer (remote=0/110s) vs hyrulecastle https :8452 peer (connecting:0, Mixed Content ws:// blocked) → cross-hyrule-https-qa7e.png
#   hyrulecastle http :8181 peer: online:1:ws, remote=1 brief then 0 → cross-hyrule-http-qa7e.png (mutual visibility NOT proven)
curl -X POST http://127.0.0.1:5001/api/v0/id          # Kubo 0.43.2 online, IPv6 ws :4002 advertised
curl -X POST http://127.0.0.1:5001/api/v0/pubsub/ls   # tank2tank/v1 + discovery topics subscribed ✅ (ad-hoc forwarder)
curl -X POST "http://127.0.0.1:5001/api/v0/pin/ls?arg=bafybeihqp6b3cjlguotplp4czdpfslumpkkzbjrb7rrzdxcmishsckocvq"  # recursive ✅, hashes == fresh dist
ipfs --api http://127.0.0.1:5001 pubsub sub tank2tank/v1  # fails 'must begin with /' → BUG-9 snippet bug
grep -rni "helia\|bitswap" src/ package.json        # (no hits → BUG-2)
ssh yeshey@hyrulecastle  # x86_64, nix 2.34.9; gw :8452/:8181 200; IPv6 WS :4002 reachable (curl 404 on / = WS server up)
```

## Human requests
- **NixOS (skyloft) — WSS bootstrap for HTTPS origins (blocks BUG-1):** browsers on HTTPS origins cannot use the sole `ws://[2603:…]:4002` bootstrap (Mixed Content, QA-proven from hyrulecastle). Please provide/verify a WSS path to Kubo swarm or a relay: options in preference order — (a) fix Tailscale Serve `:8453` so WSS upgrades to Kubo `:4002` actually forward (currently 502 for HTTPS; builder notes Kubo resets WS handshakes arriving on TS interfaces — please check Kubo `Addresses.Swarm`/interface binding), or (b) approve a tiny dedicated relay service on skyloft (builder to supply systemd/NixOS snippet, WSS with valid cert on `skyloft.tailb6874b.ts.net:<port>`), or (c) publish Kubo's WebTransport/Web8827-direct addr as browser bootstrap if js-libp2p can dial it from HTTPS (builder to verify). Builder must then add the `/wss/` (or equivalent) multiaddr to `DEFAULT_BOOTSTRAP`.
- **NixOS (skyloft) — pubsub forwarder durability (BUG-9):** do NOT apply `docs/nixos-pubsub-forward.snippet.nix` as-is (`IPFS_API=http://…` fails). Builder to fix snippet to `/dns4/127.0.0.1/tcp/5001` (and confirm `ExecStart` checkout path + `ipfs.service` unit name), then human applies + `nixos-rebuild switch` and verifies `curl -X POST :5001/api/v0/pubsub/ls` still lists both topics after reboot. Until then production P2P depends on ad-hoc builder processes (incl. one stray duplicate discovery sub from 21:45 — safe to kill duplicates, keep one supervisor per topic).
- No other host changes requested. Kubo pin/gateway `:8181`, HTTPS `:8452`, IPv6 WS `:4002` all healthy.
