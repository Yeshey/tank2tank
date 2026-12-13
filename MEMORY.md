# Tank2Tank — Engineering Memory & Architecture Log

## Human steering
- Always prefer existing, actively maintained upstream projects over custom patches or hand-rolled solutions (e.g., if `js-libp2p` lacks required browser capabilities, switch to WASM `rust-libp2p` or another maintained upstream stack rather than patching `js-libp2p`).
- Keep everything reproducible with Nix flakes so updates stay low-maintenance (`nix flake update`).
- `skyloft` must only host the IPFS source-of-truth + lightweight browser bootstrap/IPFS entry so browsers fetch and re-share game files P2P and `skyloft` is never overloaded.
- Visuals must stay clean, minimalist, and faithful to `docs/reference/arena-view.jpg` and `docs/reference/tank-closeup.jpg` (simple rounded toy-like tank, bright white tiled grid arena, rounded gray maze walls, soft shadows, clean minimap).
- You may use `skyloft` and `hyrulecastle` (`ssh yeshey@hyrulecastle`) to test real browser-to-browser and IPFS connectivity.

## Architecture Decision Records (ADRs)
- **ADR-001 (2026-12-13 — Initial repo bootstrap):** Existing repo has a React 19 + TypeScript + Vite 6 + Three.js (`@react-three/fiber`, `@react-three/drei`, `@react-three/rapier`) single-player prototype with random static boxes (`GameScene.tsx`), `TankModel.tsx`, `MiniMap.tsx`, and an unused `libp2p` npm dependency. Updated `flake.nix` to `nixos-unstable` with `nodejs_24`, `kubo`, and Playwright browsers.

## Known Issues & Open Questions
- `vite.config.ts` currently sets `base: '/tank2tank/'` (for GitHub Pages), which breaks IPFS `/ipfs/<CID>/` subpath loading — switch to `base: './'`.
- `GameScene.tsx` currently generates 1-shot random non-deterministic boxes on mount instead of an infinite deterministic procedural maze.
- No P2P networking, shooting/combat, or IPFS browser seeding is wired up yet.
- Check `skyloft`'s Kubo node transports (`ipfs id` / `ipfs config show Addresses.Swarm` / `Swarm.RelayService`) to confirm exact browser-reachable multiaddrs (WebRTC-Direct / WebTransport / WSS).

## Iteration Log
- **2026-12-13 (Bootstrap):** Cloned `Yeshey/tank2tank`, added `docs/reference/arena-view.jpg` & `docs/reference/tank-closeup.jpg`, refreshed `flake.nix`, and initialized `AGENTS.md`, `ROADMAP.md`, `MEMORY.md`, and `WORKFLOW.md`.

## Iteration #1 (2026-12-13) — M0 baseline + M1 infinite maze vertical slice
- **ADR-002 (maze):** Deterministic infinite maze in `src/lib/maze.ts` (pure TS, no deps): per-block recursive-backtracker perfect maze + 22% braid, >=2 openings on every block boundary (shared boundary id => both neighbours agree), walls merged into collinear runs (3x3 blocks ≈ few hundred boxes). Global connectivity + determinism proven by `src/lib/maze.test.ts` (vitest). Spawn plaza + east training avenue always open. This satisfies "same world on every peer" with zero networking — M3 peers will compute identical walls from the shared seed.
- **ADR-003 (combat):** Swept-segment collision in `src/lib/combat.ts` (slab test vs wall AABBs + point-radius vs tanks) so 32 u/s shells can't tunnel. Unit-tested. Shells/dummies/respawn wired in `Shells.tsx`/`GameScene.tsx` (local player + 2 parked training dummies on the avenue).
- **ADR-004 (assets):** `vite.config.ts` `base: './'` — verified `dist/index.html` uses only `./assets/...` refs and loads under an `/ipfs/<CID>/`-style subpath (local http server sim). GitHub Pages deploy script (`gh-pages`) will break with relative base under `/tank2tank/` subpath unless served at root; acceptable per IPFS-first architecture (see humanRequests).
- **ADR-005 (test tooling):** Playwright pinned to `@playwright/test@1.64.0` because the nixpkgs `playwright-driver.browsers` in current `flake.lock` ships chromium-1248, which 1.64.x expects. When `nix flake update` bumps the browser store, bump `@playwright/test` to match (check `npx playwright install --dry-run`). Vitest 3 for unit tests.
- **Visuals:** Tank remodelled to reference (sky-blue rounded hull/turret, charcoal treads, 5 road wheels/side, hollow muzzle bore), cream rounded maze walls (`RoundedWall`), canvas radar (walls + heading wedge + blips), pill HUD (identity/scoreboard/HP+reload/kill feed), tread marks. `SHOW_FPS_STATS` still on (drei Stats) — turn off before release.
- **Verified:** `npm run build` ✓, `npm run lint` ✓ (0 errors/warnings), `npm run test` 14/14 ✓, `npm run test:e2e` (Playwright, headless Chromium from Nix store) boots → name entry → canvas+radar → fire → drive, zero page/console errors ✓, screenshot `docs/screenshots/latest.png` (gitignored, QA-owned dir). `hyrulecastle` SSH reachable (x86_64, nix present) — cross-host P2P test deferred to M4 once networking exists.
- **Kubo on skyloft:** still OFFLINE at iteration start (`curl :5001/api/v0/id` no response, nothing on 8181/4001). Outer workflow owns pinning; recorded in humanRequests.
- Existing unused `libp2p` npm dep left in place (removal decided with M3 stack choice — no patching js-libp2p per steering).
