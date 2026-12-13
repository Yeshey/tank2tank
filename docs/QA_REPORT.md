# QA Report — Tank2Tank @ `07c347a`

- **Tested Commit:** `07c347addc9080a839c0dd8ce730f688fe3f7a38` (`feat(M0+M1): deterministic infinite maze, reference visuals, combat loop, pill HUD/radar, tests`)
- **Branch / worktree:** `t3/86f21146` at `/home/yeshey/.t3/worktrees/tank2tank/t3-86f21146-dd2dd7d31df60d99`
- **Date / host:** 2026-12-13, `skyloft` (`aarch64-linux`, Kubo 0.43.2 online) + `hyrulecastle` (`x86_64-linux`, SSH, via Tailscale)
- **Method:** `nix develop` (Node 24.22.3, Nix Playwright Chromium-1248) — build/lint/unit+E2E, headless Chromium driving/aiming/firing, IPFS gateway load, 2-peer same-host run, cross-host reachability probe. No app source modified; only this report + `docs/screenshots/latest.png`.

## Verdict: **PARTIAL**

M0+M1 single-player slice is genuinely good: build/lint clean, deterministic infinite maze proven by unit tests + in-browser agreement, reference-faithful visuals, combat fires/hits, and the pinned build loads cleanly from Kubo's gateway. But the product's headline promises — **IPFS browser seeding and real-time browser-to-browser P2P (M2/M3/M4) — are not implemented at all** (no libp2p/Helia/WebRTC code in `src/`; `libp2p` is an unused npm dep). Two peers on the same host therefore never discover or see each other, and the same code path cannot work cross-host. Plus a few must-fix polish/robustness defects (external HDR fetch, FPS overlay left on, `npm run test` red because Vitest collects the Playwright spec). Builder's own `MEMORY.md`/`ROADMAP.md` honestly record M2–M4 as un-done — this QA confirms that, it does not contradict it.

## Check Matrix

| Area | Result | Evidence |
|---|---|---|
| Build (`nix develop`, `npm ci && npm run build && npm run lint`) | ✅ PASS | Clean. Vite warns chunks >500 kB (`vendor-rapier` 2.1 MB / 777 kB gzip). 29 audit vulns (1 low, 5 mod, 19 high, 4 critical) — informational. |
| Unit tests (`npm run test` = vitest) | ⚠️ PARTIAL | 14/14 maze+combat tests pass, **but command exits red**: Vitest also collects `tests/smoke.spec.ts` → `FAIL tests/smoke.spec.ts … Playwright Test did not expect test() to be called here`. See BUG-2. |
| Browser E2E (`npm run test:e2e`, Playwright) | ✅ PASS (by builder run; QA equivalent manual script also clean) | QA headless Chromium: boot → name → canvas+radar → aim → fire → drive, **zero pageerrors, zero console errors** (see caveats for warnings/301). |
| Visuals vs `docs/reference/` | ✅ PASS (minor) | White grid floor, thick rounded light-gray walls, soft shadows, sky-blue rounded tank, dark treads + 5 wheels/side, hollow muzzle, pill HUD + circular radar — all present in `docs/screenshots/latest.png`. Defects: FPS `Stats` overlay visible top-left, camera more top-down/top-heavy than reference's elevated iso (walls/tank read flat/small), tank wheels barely legible at this zoom. See BUG-4/5. |
| Infinite maze (determinism, connectivity, streaming) | ✅ PASS | `src/lib/maze.ts` pure seeded generator; unit BFS connectivity + ≥2-openings-per-boundary + symmetry tests pass (7/7). Two browsers render identical walls at spawn (same screenshots, peer runs). Maze streamed while driving 4 s in-browser with no errors/context loss. Long-drive soak still TODO (builder-noted). |
| Minimap / radar | ✅ PASS | Circular radar (bottom-right, `data-testid=radar`), walls + heading wedge + dummy blips within 55 u, north-up. Remote-player blips impossible until M3. |
| Combat (drive/aim/fire/hit/respawn loop) | ✅ PASS (local) | WASD drives, mouse aims turret, click/Space fires (poll-confirmed `shell-count` 0→1), swept collision vs walls/dummies (`combat.ts`, 7/7 tests), HP 100, respawn logic present. QA's first sample read `shellsAfter=0` only because the 400 ms-late read landed after the 2.2 s-life shell had travelled — re-poll shows firing works. No hit on dummy visually confirmed in QA screenshots (dummies parked on avenue within range; HP/kill-feed code paths unit-tested). |
| IPFS fetch (gateway load) | ✅ PASS | Pinned CID `bafybeied7kcexn23zli7z6lslf64f2lb7eabto2w3qlouayl3paiwfik7y` served by Kubo `:8181` **and** `https://skyloft.tailb6874b.ts.net:8452` (HTTP 200); asset names/hashes match fresh `npm run build` output (`index-D0e_ZgvA.js` etc.) → pin is current for `07c347a`. Headless Chromium loaded `/ipfs/<CID>/` cleanly, entered arena, zero errors. `base:'./'` verified in `dist/index.html` (all `./assets/…`). |
| IPFS browser seeding (Helia/bitswap in-browser) | ❌ FAIL / NOT IMPLEMENTED | `grep -ri helia|ipfs|bitswap|webrtc src/` → **no matches**. Browsers never join the IPFS network, never fetch-by-CID via libp2p, never re-share blocks. Gateway load ≠ browser seeding. See BUG-1. |
| Same-host P2P (2 browsers, `skyloft`) | ❌ FAIL / NOT IMPLEMENTED | Two simultaneous Chromium peers entered arena; each scoreboard shows only itself + 2 local training dummies (`Range Orange/Green`) — **never each other**, even after Peer A drove 2 s. No discovery, no position/fire sync. Maze agreement is by shared seed only (which works). See BUG-1. |
| Cross-host P2P (`skyloft` ↔ `hyrulecastle`) | ❌ FAIL / NOT IMPLEMENTED | `ssh yeshey@hyrulecastle` OK (x86_64, nix 2.34.9, firefox present, no `node` outside nix develop). From hyrulecastle, both `http://100.97.153.5:8181/ipfs/<CID>/` and Tailscale-Serve `:8452` return the game HTML — gateway reachable cross-host ✅. But with zero P2P code in the app there is nothing to sync; no cross-host browser peer test was possible beyond reachability. See BUG-1. |
| Maintainability / upstream audit | ⚠️ PARTIAL | ✅ No custom patches to `js-libp2p`, no hand-rolled protocol — because no networking exists yet. ⚠️ Dead `libp2p@^2.8.5` dep in `package.json` (never imported) misleads readers into thinking M3 is wired. ⚠️ `@playwright/test` pinned 1.64.0 to Nix chromium-1248 (documented ADR-005) — brittle on `nix flake update`, needs a guard. Maze/combat are clean pure TS with tests — good pattern to keep for the M3 sync layer. |

## Defects (exact repro)

### BUG-1 (P0) — No IPFS-in-browser, no libp2p/WebRTC P2P multiplayer at all (M2/M3/M4 absent)
**Repro:**
1. `grep -rni "helia\|ipfs\|webrtc\|libp2p" src/` → no hits (only `package.json: "libp2p": "^2.8.5"`, unused).
2. Same-host: open game in 2 Chromium contexts, name them `QA PeerA`/`QA PeerB`, drive/fire — each HUD scoreboard lists only self + `Range Orange` + `Range Green`; neither tank ever appears on the other's canvas/radar.
3. Cross-host: load `https://skyloft.tailb6874b.ts.net:8452/ipfs/bafybeied7…/` in Firefox on hyrulecastle — page/nav works, but there is no peer/IPFS panel and no second player to discover.

**Impact:** Core product promise (shared arena over IPFS + real-time P2P) unmet; `skyloft`-zero-overload goal achieved only vacuously (nothing runs P2P anywhere).
**Fix (builder, per steering §1 — prefer maintained upstream, don't patch js-libp2p):** evaluate and wire ONE maintained stack: Helia (`@helia/verified-fetch`/bitswap) with Kubo bootstrap multiaddrs from `skyloft` (its Kubo advertises WebRTC-Direct/WebTransport/WS + Circuit Relay v2 hop — confirmed via `ipfs id`) for M2 seeding; js-libp2p (WebRTC + Circuit Relay v2 + GossipSub, `libp2p` v2) **or** WASM rust-libp2p for M3, recording the ADR in `MEMORY.md` with versions + real-browser evidence. Add visible IPFS/peer diagnostics pill (CID, peer count, transport) so QA can verify. Remove or actually use the dead `libp2p` dep.

### BUG-2 (P1) — `npm run test` is red: Vitest collects the Playwright spec
**Repro:** `nix develop --command npm run test` → `Test Files 1 failed | 2 passed`, `FAIL tests/smoke.spec.ts — Playwright Test did not expect test() to be called here`; 14 unit tests pass but exit code ≠ 0.
**Fix:** Exclude `tests/**` (or `**/*.spec.ts`) from Vitest in config/`vitest` include, keep `test:e2e` for Playwright. One-line config change; makes CI signal trustworthy again.

### BUG-3 (P1) — Runtime depends on external CDN HDR (`Environment preset="city"`)
**Repro:** Every QA browser run: `HTTP 301 https://raw.githack.com/pmndrs/drei-assets/…/hdri/potsdamer_platz_1k.hdr` (drei preset fetch in `src/components/scene/SceneSetup.tsx:63`). Page errors stay zero only because Suspense tolerates it.
**Impact:** Breaks the IPFS/offline story — a CID-served game must not phone a third-party CDN; offline/hyrulecastle-NAT or githack outage = degraded/black lighting or hang; also leaks viewer IPs to a third party.
**Fix:** Bundle a local HDR/room-environment (e.g. three `RoomEnvironment`/PMREMGenerator, zero network) or self-host the HDR under `public/` so it's pinned into the CID.

### BUG-4 (P2) — drei `Stats` FPS overlay shipped ON
**Repro:** Screenshot top-left `4 FPS (3-10)` (headless SwiftShader numbers; on real GPU it's the same overlay). `src/constants.ts: SHOW_FPS_STATS = true` + `GameScene.tsx:287`. Not in reference. Also drags a perf panel into every player's view.
**Fix:** Default `false` (or gate behind `?debug`). Note QA headless FPS (3–10) is SwiftShader, not representative of real-GPU perf — builder should capture a real-hardware FPS number before claiming 60 FPS.

### BUG-5 (P2) — Visual polish vs reference (minor)
Camera is more top-down than reference's elevated isometric: walls read as flat slabs, tank is small and wheels/treads barely legible, shadows faint. Maze reads sparse/clean near spawn (avenue) vs reference's dense thick-walled look (acceptable — braid 22% opens it up; verify density at distance). Tread marks: code present, not clearly visible in QA shots at this zoom. Fixes: lower camera pitch/raise FOV framing toward reference angle, slightly larger tank-to-camera ratio, strengthen tread opacity.

### BUG-6 (P3) — Noise / hygiene
- Console (non-error): Rapier `deprecated parameters for the initialization function` warning; font GPOS/GSUB debug spam from headless Chromium (harmless, faulty-filter in `tests/smoke.spec.ts` already masks WebGL/GPU noise — keep).
- Vite chunk-size warnings (rapier 2.1 MB) — consider lazy/manual split already partially done.
- `npm audit`: 29 vulns — run `npm audit fix` under nix node; none observed exploitable in this static app, but don't ship `gh-pages` deploy with them unaudited.
- Kubo API side-note (not app bug): shell `ipfs` CLI has no repo at `~/.ipfs` on skyloft (daemon uses system repo) — use `curl :5001` or `sudo`/`IPFS_PATH`. Pins confirmed via API: CID pinned recursive ✅.

## What IS solid (keep)
Deterministic maze design (shared boundary-id openings, merged runs, spawn plaza) + swept combat math are clean, dependency-free, unit-tested — exactly the right foundation for M3 (peers computing identical walls locally). Pill HUD/radar already match reference layout. `base:'./'` + current pin means IPFS gateway distribution works today.

## Prioritized Fixes for the Builder
1. **P0 / M2+M3:** Implement maintained-upstream IPFS-in-browser (Helia) + libp2p/WebRTC-or-rust-libp2p-WASM realtime sync behind Kubo Circuit Relay v2/WebRTC-Direct bootstrap; ADR + diagnostics HUD; then re-run same-host 2-peer + cross-host skyloft↔hyrulecastle tests (this QA will happily re-verify).
2. **P1:** Fix Vitest/Playwright test collection (BUG-2) — 5 min.
3. **P1:** Remove external HDR fetch; bundle env lighting into the IPFS build (BUG-3).
4. **P2:** `SHOW_FPS_STATS=false` default; camera/tank framing closer to reference; real-GPU FPS capture (BUG-4/5).
5. **P3:** Rapier init warning, chunk split, `npm audit`, long-drive maze-streaming soak test (builder-noted TODO).

## Repro summary (commands used)
```bash
git rev-parse HEAD   # 07c347addc9080a839c0dd8ce730f688fe3f7a38
nix develop --command bash -c 'npm ci --prefer-offline && npm run build && npm run lint'  # PASS
nix develop --command bash -c 'npm run test'     # 14 pass, suite FAIL (BUG-2)
nix develop --command npm run preview -- --port 4173   # + headless Chromium (Nix): name→arena→mouse-aim→click/Space fire→WASD drive→screenshot docs/screenshots/latest.png — 0 page/console errors, HDR 301 (BUG-3)
# IPFS: http://127.0.0.1:8181/ipfs/bafybeied7kcexn23zli7z6lslf64f2lb7eabto2w3qlouayl3paiwfik7y/ — same clean run
# Two-peer: 2 Chromium contexts QA PeerA/QA PeerB — scoreboards never cross-list (BUG-1)
ssh yeshey@hyrulecastle 'curl -s http://100.97.153.5:8181/ipfs/bafybeied7…/'  # HTML OK cross-host; no P2P to test (BUG-1)
curl -X POST http://127.0.0.1:5001/api/v0/pin/ls   # CID pinned recursive
grep -rni "helia|ipfs|webrtc|libp2p" src/            # (no hits)
```

## Human requests
- None requiring NixOS changes on skyloft. Kubo already advertises browser-reachable WebRTC-Direct/WebTransport/WS + relay hop; builder should confirm Circuit Relay v2 reservations are enabled for browser peers when wiring M3 (read-only check, no host edit expected).
- If builder chooses WASM rust-libp2p: add toolchain to `flake.nix` (repo change, builder-owned) — no QA action needed.
