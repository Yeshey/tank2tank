# QA Report — Tank2Tank @ `755e6ec`

- **Tested commit:** `755e6ec0371ec0ef82545ac3e59571229fef9a7c` (merge of `8668a91` spawn-near fix + S2 stress slices; delta since prior audit `9e8ec89`).
- **Hosts:** primary **`hyrulecastle`** (RTX 2060, 12 threads) via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh` slots `qa755-build`, `qa755-visual`, `qa755-mobile`, `qa755-p2p-main`, `qa755-prod-main`, `qa755-xcast`; **`skyloft`** (`flock -w 300 /tmp/tank2tank-browser.lock` + `nix develop` npm ci, chromium-1248) for sky leg of cross-host. `ssh -o ConnectTimeout=4 yeshey@hyrulecastle true` OK.
- **Pinned CID tested:** `bafybeihfdqt7fpmfrcokl3o2fqrc63lu65xy525amdoqvpkv5pdk76lxze` — recursive pin present on skyloft Kubo, served **200** on `https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/`, and live `:8451/bootstrap.json` reports `commit: 755e6ec`, `latestCid` = this CID. Delegated-routing providers query for the CID returns skyloft Kubo addrs (announce OK).
- **Reference policy:** compared **only** against `docs/reference/arena-view.jpg` (close-up reference deleted 2026-12-13, not used).
- **Screenshots (committed this run):** `latest-755e6ec.png` (= `latest.png`, md5 `1d125886…`, joining-diagnostics frame over live arena), runner-refreshed `fps-probe-1280x720.png`, `fps-probe-390x844.png`, `ref-pose.png`.
- **Tooling note (repeat, not a game defect):** fresh remote slots without `dist/` fail first Playwright run with `Timed out waiting 60000ms from config.webServer` (`vite preview` has nothing to serve). Re-running after in-slot `npm run build` fixes it — hit in both the p2p-main and visual lanes this audit. Runner should build-or-fail-fast with a named message.

## Verdict: **PARTIAL**

All functional/connectivity areas PASS this audit — **both carried P1 defects from `9e8ec89` are closed**: spawn-near (BUG-QA-9E8-1) passes in the full p2p batch, and the `@libp2p/ping` caret nit is fixed (exact pin). Build/lint clean, **unit 779/779**, p2p+joining **11/11**, prod-Kubo+Bitswap+publics **13/13**, mobile **31/31**, FPS 59.9 both viewports, cross-host reciprocal rostering **PASS** (11th consecutive pair, both legs FINAL `rostered=true`).

Held at PARTIAL by one carried P2 visual defect:

1. **Tank wheel legibility** (BUG-QA-755-1, carried from BUG-QA-799-5/9E8-2): the `fd4bb2d` barrel-length fix is visibly landed (barrel clears hull nose, mantlet + muzzle bore legible in crops), but at gameplay zoom the 5 road wheels still merge into a pale scalloped strip inside the black tread loop — corner wheels do not read taller than middles. `WHEEL_COLOR` at this commit is still pale `#e8ecf0`.

### vs prior audit (`9e8ec89` PARTIAL)
- **Closed:** BUG-QA-9E8-1 spawn-near over-bound (fix `8668a91`: ring max radii `[8, 9.5, 11]` + final envelope clamp to `SPAWN_RING_MAX_LIVE=14` with post-clamp legality re-check; spec now asserts dist ≤ shipped ring max **and** ≤ 14). `@libp2p/ping` exact pin (P3 nit closed).
- **Half-closed:** BUG-QA-9E8-2 silhouette — barrel/mantlet/muzzle PASS now; wheel legibility + shadow strength remain.
- **New:** nothing functional. S2 stress program (300-spatial FAIL generator-bound, 1000-gate unproven) remains builder-tracked in `docs/stress/`; out of QA matrix scope, not re-run.

## Check Matrix

| Area | Result | Host / Evidence |
|---|---|---|
| Nix + build + lint | ✅ PASS | **hyrulecastle** `qa755-build`: `tsc -b && vite build` OK (1773 modules, chunk-size warnings only), lint clean rc=0. (Remote runner uses flake-derived fast devshell; equivalent `nix develop` env.) |
| Unit tests | ✅ PASS (779/779) | **hyrulecastle** `qa755-build`: 19 files, 779 passed (`ipfsSeed` 99, `netClient` 187, `bitswapProbe` 51, `constants` 247). |
| Visual fidelity vs `arena-view.jpg` | ⚠️ PARTIAL | `latest-755e6ec.png` + `ref-pose.png` + crops vs reference: white fine-grid floor ✓, grey slab walls ✓, blue rounded hull/turret ✓, barrel+mantlet+muzzle now legible ✓ (fd4bb2d fix visible), HUD pills/radar/HP bar ✓. Still failing: wheels read as pale scalloped strip, corner-vs-middle step marginal at gameplay zoom; directional shadows present but weaker/flatter than reference studio shadows — BUG-QA-755-1. |
| Infinite maze | ✅ PASS | Maze units in 779; BUG-28 maze-agreement phase PASS in p2p core spec (`mesh+roster+BUG-28 agreement +3.1s`). |
| Minimap / radar | ✅ PASS | Radar visible desktop + mobile screenshots; centre-dot holds. |
| Combat (local + remote) | ✅ PASS | `smoke.spec.ts` PASS (mouse-slew 180° in 918ms), p2p remote-hit PASS (`alignErr=0.011`, `Hit by Alpha!`, direct `webrtc`, `hop=yes exactly-once +27.4s`). |
| Mobile touch | ✅ PASS (31/31 solo serial) | **hyrulecastle** `qa755-mobile`: **31 passed (10.8m)** — directional set, floating sticks, busy scoreboard caps, duplicate callsigns, kill-feed burst, bug34 hint, HUD no-clip. No load failures this run (serial slot). |
| Performance (FPS) | ✅ PASS | `fps-probe.spec.ts` PASS: desktop **59.9 FPS median 16.7ms p95 16.8ms** (n=480, RTX 2060 ANGLE), 390×844 **59.9 FPS median 16.7ms p95 16.8ms** (n=481). |
| IPFS fetch (`/ipfs/<CID>/`) | ✅ PASS | Given CID recursive-pinned on Kubo (`pin/ls`), gateway `:8452/ipfs/<CID>/` 200, `:8451/bootstrap.json` = `755e6ec`/this CID; both cross-host legs loaded from pinned CID, joined, errors=0 (castle 52 blocks fetched by +7.7s). |
| IPFS browser seeding (Helia/Bitswap) | ✅ PASS | `prod-kubo-bitswap.spec.ts` PASS (B seeded from A alone, gateway cut; `blocksServed>0`; pin re-announced to DHT); cross-host final counters: castle served rising to 40, sky served to 54. Delegated routing providers query returns Kubo. |
| Same-host P2P (local relay) | ✅ PASS (11/11 incl. joining) | **hyrulecastle** `qa755-p2p-main` (after in-slot build): joining 5/5, p2p core PASS (both-online +3.1s, remote-hit, direct `webrtc`, `hop=yes` exactly-once +27.4s), **spawn-near PASS** (BUG-QA-9E8-1 closed), join-gate ×2 PASS, join-diag ×2 PASS. |
| Same-host P2P (prod Kubo) | ✅ PASS (13/13 incl. bitswap+public) | **hyrulecastle** `qa755-prod-main`: two-browser + HTTPS mesh, BUG-13 zero-console-errors, `:8453` WSS-only, Safari-class desktop+HTTPS, RTC-less+WT-less, WebKit mobile-Safari, Safari <16 surface, hung-IDB fallback, Bitswap strict, publics-only mesh, delegated-routing providers — all PASS. |
| Joining gate + sandbox | ✅ PASS | In the 11/11 batch: held/happy/mobile, breakout, pen-target aimed kill pre-ready. |
| Cross-host P2P `skyloft`↔`hyrulecastle` | ✅ PASS (reciprocal, 11th pair) | `scripts/cross-host-probe.mjs` pair on pinned CID `:8452`, 150s hold. Sky leg (`QASky755`, flock): joined +2.3s, rostered castle **+12.6s**, direct `webrtc` from +18.2s, held rostered to FINAL +157.6s `rostered=true`, errors=0. Castle leg (`QACastle755`, RTX slot): joined +2.3s, rostered sky **+12.7s**, `webrtc` from +17.7s, held to FINAL +152.8s `rostered=true`, errors=0. Both legs ever+final rostered — PASS. |
| Maze agreement between peers | ✅ PASS | BUG-28 agreement phase in p2p core + cross-host reciprocal rostering on same CID. |
| Maintainability audit | ✅ PASS (1 nit) | No `patch-package`/`patches/`/`overrides`; all `@libp2p/*` + Helia pins exact (ping nit closed). Upstream `pubsubPeerDiscovery`/gossipsub used correctly. One in-source prototype shim: `AbortController.prototype.abort` defineProperty for Safari in `src/lib/ipfsSeed.ts:165` — app-code compat shim, not a node_modules patch; acceptable but flag for upstream-tracking. |

## Defects (exact repro, prioritized)

### BUG-QA-755-1 (P2 visual, carried) — road wheels illegible at gameplay zoom; corner step not visible
```text
latest-755e6ec.png / ref-pose.png crops vs docs/reference/arena-view.jpg:
- HOLDING: fine white grid, flat-top grey slabs, saturated blue hull,
  black continuous tread band, barrel now clears nose with visible
  mantlet collar + muzzle bore, HUD/radar pills, HP bar.
- STILL FAILING: inside the tread loop the 5 wheels merge into a pale
  scalloped strip; corner discs (r≈0.326 = 0.21×1.55) are NOT visibly
  taller than middles at spawn/overview zoom (only faintly in 300-400%
  crops). WHEEL_COLOR still pale #e8ecf0 at 755e6ec. Shadows also read
  weaker/flatter than the reference studio soft shadows.
```
Repro: same-pose heading screen-left/right at 1280×720 spawn frame (ref-pose shot) vs reference, at 100% zoom — judge wheel count/step without enlarging. Fix direction: darken/contrast wheel discs + hubs against the tread band, increase corner step or disc separation spacing, strengthen sun shadow opacity/softness slightly. Keep colliders/muzzle math + 59.9 FPS gate. (Note: a later non-ancestor commit `be014f6` reportedly tries mid-grey discs — judge on its own audit, not here.)

### Nit (P3, carried tooling) — fresh remote slot Playwright webServer timeout
```bash
# fresh hyrulecastle slot (no dist/):
TANK2TANK_SLOT=qa755-p2p-main tank2tank-run-remote.sh bash -c 'npx playwright test tests/p2p.spec.ts'
# → Error: Timed out waiting 60000ms from config.webServer.
# after in-slot `npm run build` → works (11/11).
```
`vite preview` needs `dist/`; runner should detect missing `dist/` and either build first or fail fast naming the missing build. Not a game defect.

### Nit (P3) — `AbortController` prototype shim
`src/lib/ipfsSeed.ts:165` monkey-patches `AbortController.prototype.abort` for Safari compat. Works (Safari<16 spec green), but track removing it when upstream Helia/libp2p drops the need.

## Prioritized Fixes for the Builder
1. **P2 BUG-QA-755-1:** wheel legibility pass — distinct 5 discs + visible taller corner step at 100% spawn zoom vs `arena-view.jpg`, darker disc/hub contrast, slightly stronger soft shadows; screenshot-proven, FPS gate held.
2. **P3:** runner fresh-slot `dist/` guard (build-or-named-fail) so QA lanes don't burn a cycle on webServer timeouts.
3. **P3:** track/removal plan for the `AbortController` prototype shim.
