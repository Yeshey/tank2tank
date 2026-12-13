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
