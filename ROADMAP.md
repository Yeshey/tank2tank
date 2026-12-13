# Tank2Tank Roadmap

Track progress by checking off milestones (`[x]`) only after they are **verified with real automated tests** (build + headless browser + IPFS/libp2p checks).

## M0 — Reproducible Nix Flake & Clean Baseline
- [ ] `nix develop` works cleanly on `aarch64-linux` (`skyloft`) and `x86_64-linux` (`hyrulecastle`).
- [ ] `npm ci && npm run build && npm run lint` pass with zero errors.
- [ ] `vite.config.ts` uses relative asset base (`base: './'`) so builds load identically from local preview, Tailscale Serve, and `/ipfs/<CID>/` gateways.
- [ ] Headless browser smoke test (Playwright in `nix develop`) boots the app, clicks Play, renders WebGL canvas with zero uncaught console/page errors, and captures a screenshot.

## M1 — Reference-Faithful Visuals, Infinite Deterministic Maze & Gameplay
- [ ] **Visual fidelity to `docs/reference/arena-view.jpg` & `docs/reference/tank-closeup.jpg`:**
  - Crisp bright white infinite grid floor with subtle light-gray grid lines.
  - Thick rounded white/light-gray maze walls casting soft studio shadows.
  - Simple toy-like rounded tank model (rounded hull, rounded turret, cylindrical barrel with hollow muzzle, dark treads with 5 road wheels per side, subtle trailing tread marks on the floor).
  - Clean minimal pill HUD badges matching the reference aesthetic.
- [ ] **Infinite deterministic procedural maze:**
  - Chunk-based deterministic maze generator `(seed, chunkX, chunkZ)` with guaranteed corridors across chunk boundaries and clear spawn areas.
  - Seamless chunk streaming & physics collider lifecycle as the player explores infinitely (no memory leaks or WebGL context loss).
- [ ] **Radar mini-map:**
  - Displays maze walls + local tank heading + nearby remote tanks within radar range.
- [ ] **Tank combat loop:**
  - Turret aiming, shell firing, wall collision/ricochet or impact effects, tank hit detection, health bar, destruction/respawn, and simple player color/name tags.

## M2 — IPFS Source-of-Truth & Browser P2P Content Sharing (`skyloft`)
- [ ] Publish/pin built `dist/` to `skyloft`'s Kubo node (`ipfs add -r --cid-version=1 dist/`) with reproducible script + latest CID/IPNS metadata.
- [ ] Verify the built game loads directly from IPFS (`/ipfs/<CID>/`) with all assets (JS/WASM/CSS) resolving cleanly.
- [ ] Integrate a maintained upstream browser IPFS stack (e.g. Helia / verified-fetch / IPFS service worker / browser Bitswap) + tiny bootstrap config served by `skyloft` so browsers:
  1. Connect to `skyloft`'s Kubo / IPFS network,
  2. Fetch game chunks/assets by CID, and
  3. Cache & re-share/seed blocks peer-to-peer to other browsers so `skyloft` stays lightly loaded.
- [ ] Add visible IPFS/P2P HUD/panel showing current CID, peer count, transport type, and bytes served/fetched.

## M3 — Real-Time Browser-to-Browser P2P Multiplayer (`libp2p`)
- [ ] Evaluate maintained upstream browser libp2p stacks (`js-libp2p` vs WASM `rust-libp2p` — choose whichever works cleanly without custom patches; record ADR in `MEMORY.md`).
- [ ] Configure browser-reachable bootstrap/relay (using `skyloft`'s Kubo Circuit Relay v2 / WebRTC-Direct / WebTransport / WSS — zero custom central game server).
- [ ] Implement real-time P2P multiplayer protocol:
  - Spatial / chunk-scoped or global discovery + GossipSub / WebRTC DataChannels.
  - Synchronized tank positions, hull/turret rotations, firing events, hit claims, health, and player names/colors.
  - Smooth interpolation for remote tanks + graceful peer join/disconnect/timeout handling.
- [ ] All players automatically land in the same shared infinite arena (deterministic world seed) and can see, drive around, and fight each other.

## M4 — Cross-Host Verification (`skyloft` ↔ `hyrulecastle`) & Polish
- [ ] Automated multi-browser E2E test on `skyloft`: 2+ headless browser peers join the same arena, discover each other over libp2p, move, see each other on canvas & minimap, fire, and register hits.
- [ ] Real cross-host connectivity test: `skyloft` Kubo + peer #1 ↔ `hyrulecastle` browser peer #2 over Tailscale/network, verifying IPFS fetch + P2P real-time sync.
- [ ] Reproducibility check: clean clone + `nix develop` + `flake.nix` packaging/checks + clear `README.md` runbook for playing and updating via `nix flake update`.
- [ ] Polish: responsive controls, audio/VFX subtlety, performance (60 FPS target), reconnect resilience, and live playable IPFS + bootstrap deployment on `skyloft`.
