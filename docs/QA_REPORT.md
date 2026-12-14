# QA Report — Tank2Tank @ `7138a09`

- **Tested Commit:** `7138a09968007ac5ad07a62566237f212b59d8cb` (branch `t3/33d36b12`)
- **Worktree:** `/home/yeshey/.t3/worktrees/tank2tank/t3-33d36b12-b0cf3979cffba691`
- **Date / hosts:** 2026-12-14, **skyloft only** (`aarch64-linux`). **`hyrulecastle` offline:** `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` → timeout at start and end. `crossHostVerified: false`.
- **Pinned CID tested:** `bafybeihri5zlvimyy4p4besomg55t4lqkuanzak64jqd4l6uzp4l6kispu` (= `:8451 latestCid`, commit `7138a09`, updated `2026-12-14T12:52:50Z`). Kubo 0.43.2, PeerID `12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ`, recursive pin present.
- **Method:** skyloft only, all browser runs serialised with `flock -w 300 /tmp/tank2tank-browser.lock`. `npm ci && build && lint && test`; smoke (screenshot), mobile+combat, `p2p.spec`, `prod-kubo.spec` (incl. 1 retry of HTTPS test), `prod-kubo-bitswap.spec`. No app source modified.
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (deleted close-up forgotten entirely).
- **Screenshots:** `docs/screenshots/latest-7138a09.png` (smoke `latest.png`, parent-inspected vs reference), `p2p-a.png`/`p2p-b.png` (2-peer mesh, parent-inspected).

## Verdict: **PARTIAL**

Breakthrough vs `002970d` (prior QA PARTIAL): **BUG-2 Bitswap seeding now PASS live** and **BUG-12 direct WebRTC upgrade now PASS (local relay)**; **205/205 unit** (was 175); `:8451` now advertises this exact commit/CID (BUG-27 closed); fresh build `index-Bk5kimsF.js` byte-size/hash matches pinned CID (453,557 B).

Why PARTIAL, not PASS:
1. **Cross-host `skyloft`↔`hyrulecastle` not verified** — host offline ×2 probes. Prior iterations proved cross-host mesh; not re-proven here (per brief: skipped, not failed).
2. **Prod-Kubo HTTPS test flaked once** (full-suite run): mesh + remote-count passed, then BUG-8 player-count poll timed out at `prod-kubo.spec.ts:129` with A's pill stuck at `P2P CONNECTING… 0 players · 0 relay` in the error-context snapshot while scoreboard showed both players. Isolated retry passed in 31.2s. Treat as load/trace flake (host load ~7–11) **but** it exposes a real observability gap: at failure, pill, hidden `p2p-status`, and roster disagreed with no snapshot in the thrown error (see BUG-28).

Direct-WebRTC through *production Kubo* (as opposed to local test relay) is still not asserted by any spec — `p2p.spec` proves it via test relay; prod tests prove mesh + transports list may include `webrtc` opportunistically. That is the remaining gap before PASS.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci --prefer-offline && npm run build && npm run lint`) | ✅ PASS | Exit 0; `base:'./'`, relative `./assets/…`; fresh `index-Bk5kimsF.js` 453,557 B **matches pinned CID asset exactly** (size + name). |
| Unit tests (`npm run test`) | ✅ PASS | **205/205** (9 files: constants, netClient 51, ipfsSeed 28, peerId 8, protocol 8, maze 7, combat 7, remoteWorld 5, bitswapProbe 7). |
| Smoke E2E + visuals | ✅ PASS w/ nits | 1 passed (56.4s), zero page errors. `latest-7138a09.png` vs `arena-view.jpg`: 45° diagonal iso, white fine diagonal grid (0.75u minors), thick rounded mid-grey walls, soft shadows, sky-blue rounded tank+turret+dark barrel, pale wheel discs discernible, faint tread, full-disc radar w/ heading wedge, pill HUDs, quiet nameplate. Nits: tank still ~8–10% frame height vs ref ~15–18% (deliberate per human directive — camera unchanged); wall corners read squarer than ref despite radius 0.55; minimap walls improved contrast but still pale. |
| Mobile E2E | ✅ PASS | **4/4** mobile-touch (390×844 twin-stick, rotate, landscape, entry-fit) + combat-loop in same serial run: 5 passed (3.6m), zero errors. (Screenshot assertions inside spec; QA did not separately eyeball a 390×844 frame this run — spec covers occlusion/screen-relative drive.) |
| Combat (drive/aim/fire/hit/kill/respawn) | ✅ PASS (local) | Smoke + combat-loop (hit→kill→respawn vs dummy) pass. Remote-shell receipt/damage still not asserted by any spec. |
| Infinite maze | ✅ PASS | 7/7 maze unit tests; deterministic per-chunk from shared seed; p2p screenshots show both peers in same walled arena with matching maze walls (by construction). Long-drive soak not done. |
| Minimap / radar | ✅ PASS | Disc, rim-clamped blips, heading wedge, walls now wired to `MINIMAP_*` constants (`#788597`). Contrast nit only. |
| IPFS fetch (gateway load) | ✅ PASS | `:8181` + `:8452`: `bootstrap.json` 200/1116B **byte-identical to `public/bootstrap.json`**; `index-Bk5kimsF.js` 200/453,557B both; root `/` 307→index (normal gateway). Recursive pin present for brief CID. |
| IPFS browser seeding (Helia/Bitswap) | ✅ **PASS (BUG-2 closed live)** | `prod-kubo-bitswap.spec`: **1 passed (2.5m)** — B seeded from A with gateway cut, A `blocksServed>0`. First live pass after 8 consecutive QA failures. Unit-proven (28 tests) + live-proven. |
| Same-host P2P via local relay (`p2p.spec`) | ✅ **PASS (BUG-12 + BUG-26 closed)** | 1 passed (1.2m): relay mesh → drive/fire exchange → **direct `webrtc` upgrade observed** (B pill: `ws + circuit-relay + webrtc`). No `connecting:0` stall this run. |
| Same-host P2P via production Kubo (`prod-kubo.spec`) | ✅ PASS w/ flake | WS mesh ✅, HTTPS-WebTransport mesh ✅ (retry 31.2s), BUG-13 zero-console ✅. Full-suite run: HTTPS test failed once at BUG-8 player-count poll (`:129`, 30s) despite mesh passing — see BUG-28. 2/3 then 1/1 on retry. |
| Maze agreement between peers | ✅ by construction + mesh | Shared-seed determinism (unit) + both prod/p2p peers render same arena; screenshots consistent. No pixel-diff assert (unchanged). |
| Cross-host P2P (`skyloft`↔`hyrulecastle`) | ⏭️ **SKIPPED** | SSH timeout ×2 (start + end). `crossHostVerified: false`. |
| Maintainability / upstream audit | ✅ PASS w/ nits | No forks/patches/patch-package/overrides; exact pins (`helia 7.2.1`, `@helia/bitswap 4.0.22`, `libp2p 3.5.6`); zero TODO/FIXME/HACK/`as any`/`@ts-ignore` in `src/`. Private taps in `ipfsSeed.ts` (`_updateSentStats` wrap :122-130, blockstore Proxy :71, `blockBrokers` splice :335, `safeDispatchEvent('peer:connected')` kick :367-373) — all feature-detected/fail-open/unit-tested (grep-verified present in pinned `@helia/bitswap@4.0.22` shape). Residual: silent no-op if upstream renames internals on pin bump. `p2p.spec.ts:13` now `startTestRelay(0)` (BUG-16 closed). |

## Prior-bug status

| Prior bug | Status at `7138a09` |
|---|---|
| BUG-2 Helia seeding | ✅ **PASS live** — bitswap spec 1 passed (2.5m), gateway cut, `blocksServed>0` end-to-end. |
| BUG-12 WebRTC upgrade | ✅ **PASS (local relay)** — `p2p.spec` 1 passed incl. direct-webrtc poll; B screenshot pill shows `+ webrtc`. Prod-Kubo direct upgrade still unasserted. |
| BUG-26 `connecting:0` stall | ✅ Not reproduced — DialQueue timeout raise (`e79f9b6`) + single-flight dials; both mesh specs online promptly. |
| BUG-27 pin≠fresh / `:8451` drift | ✅ **Closed** — `:8451` advertises `7138a09`/`bafybeihri…`; fresh build asset name+size equals pinned; `scripts/pin.sh` refuses dirty/stale inputs. |
| BUG-24 `:8453` | ⚠️ **Reframed:** plain GET 404 is normal, but WS upgrade now returns **101 Switching Protocols** (`/multistream/1.0.0`) — `:8453` WSS swarm endpoint is actually LIVE (`curl --http1.1 -H Upgrade:websocket …:8453/`). Client deliberately does not read legacy `tailscaleWssMultiaddr` field (`netClient.ts:155`, tested :119) and repo bootstrap sources omit `:8453` — so a working zero-expiry fallback exists host-side but is unused by clients. `:8451` still publishes it. Builder decision needed: re-add to all three bootstrap sources together, or remove host field to stop drift confusion. |
| BUG-16 fixed test port | ✅ Closed — `startTestRelay(0)` OS-assigned. |
| BUG-13 bootstrap 404 | ✅ Kept — in-CID 200 both gateways, zero-console tests pass. |
| Visual P3s (grid/walls/nameplates/minimap/HUD pills) | ✅ Kept/improved — fine grid, darker walls, bullnose corners, wired minimap palette, top-centre P2P pill all visible in fresh screenshots. Camera-size nit persists by design. |

## Defects (exact repro, prioritized)

### BUG-28 (P1, new) — HTTPS prod mesh: BUG-8 player-count pill lags roster under load; failure snapshot contradicts itself
```bash
flock -w 300 /tmp/tank2tank-browser.lock nix develop --command bash -c \
  'npx playwright test tests/prod-kubo.spec.ts --timeout=300000'
# 2 passed, 1 failed (1.6m): HTTPS test mesh+remote-count=1 passed, then
# "A player count stuck at 0 in live match (BUG-8)" Timeout 30000ms at prod-kubo.spec.ts:129
# error-context snapshot: pill "P2P CONNECTING… 0 players · 0 relay" while scoreboard lists HttpsAlpha+HttpsBravo
# Isolated retry: 1 passed (31.2s)
```
Player impact if real (not just test load): pill says CONNECTING/0 players while opponent tank is in match — exactly BUG-8's symptom class. Likely contributors: `playerPeers` derived in `refreshPeers()` from direct∪mesh∪subscribers minus relays, plus roster `reportPlayers` → `refreshPeers` (`netClient.ts:549-579,991`); under SwiftShader load the 30s poll may expire before roster→status propagation, or Kubo relay peer drops out of `bootstrapPeerIds` accounting transiently (pill showed `0 relay` too, suggesting `refreshPeers` ran with empty connection set while gossip still delivered state). **Fix direction:** (a) in the spec, on timeout dump `p2p-status` + pill text + roster for both peers (as `p2p.spec` trace does); (b) consider deriving pill `playerPeers` directly from roster count when roster non-empty (single source of truth, BUG-8 original intent); (c) widen poll to 60s to match mesh polls if (b) shows code is correct-but-slow. Do not just widen without (a).

### BUG-24 residual (P2) — live `:8453` WSS works (101) but no client dials it; `:8451` field and repo sources disagree
```bash
curl -sk --http1.1 -i -H "Upgrade: websocket" -H "Connection: Upgrade" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" \
  https://skyloft.tailb6874b.ts.net:8453/
# → HTTP/1.1 101 Switching Protocols … /multistream/1.0.0   (plain GET → 404, normal)
grep -rn tailscaleWss src/ public/   # client ignores the field; bootstrap[] omits :8453
curl -sk https://skyloft.tailb6874b.ts.net:8451/bootstrap.json  # still publishes tailscaleWssMultiaddr :8453
```
Earlier “dead :8453” diagnosis conflated plain-GET 404 with dead WebSocket endpoint. **Fix direction:** decide once — either (preferred, zero-expiry fallback) add `:8453` WSS addr back to all three bootstrap sources (`DEFAULT_BOOTSTRAP`, `public/bootstrap.json`, `docs/deploy/bootstrap.json`) + tests together, or remove the field host-side from `:8451`. Current state wastes a proven fallback and invites repeat misdiagnosis. Update the stale “Tailscale Serve 404s it” notes in bootstrap files.

### GAP-1 (P1) — direct `webrtc` upgrade through production Kubo unproven/unasserted
`p2p.spec` proves direct upgrade via test relay; `prod-kubo.spec` proves mesh through Kubo but never asserts a `/webrtc` transport between the two browser peers (only bootstrap transport to Kubo). Prod path may be relay/gossip-only today. **Fix:** add direct-transport assertion to `prod-kubo.spec` (poll `p2p-status` transports for `webrtc` on at least one peer, generous timeout, trace dump on failure like `p2p.spec`).

## Prioritized Fixes for the Builder
1. **P1 BUG-28:** reproduce HTTPS player-count lag with trace dump; make roster the single source for pill count.
2. **P1 GAP-1:** prove direct `webrtc` on prod-Kubo path in spec.
3. **P2 BUG-24:** settle `:8453` — re-add everywhere or remove host field; fix stale notes.
4. **P3 visuals:** keep (camera-size nit is by-design per directive); no action unless human reopens.
5. **Watch:** BUG-2/BUD-12 fixes are live-proven — keep bitswap + p2p specs strict and in CI so regressions surface immediately.

## Human Requests
- Power on `hyrulecastle` to re-enable cross-host verification — skipped this run (SSH timeout ×2). Cross-host is the only unproven matrix cell.
- Decide `:8453` fate (BUG-24): host endpoint is live (101 on upgrade); either confirm it should return to all bootstrap sources as zero-expiry fallback, or remove `tailscaleWssMultiaddr` from `:8451/bootstrap.json`.
- Confirm durable `tank2tank-pubsub-forward.service` remains enabled at boot on skyloft (prod mesh depends on it; was live during this audit).
- (No NixOS changes made by QA.)
