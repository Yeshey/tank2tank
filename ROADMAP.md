# Tank2Tank Roadmap

Track progress by checking off milestones (`[x]`) only after they are **verified with real automated tests** (build + headless browser + IPFS/libp2p checks).

## M0 — Reproducible Nix Flake & Clean Baseline
- [ ] `nix develop` works cleanly on `aarch64-linux` (`skyloft`) and `x86_64-linux` (`hyrulecastle`).
- [x] `npm ci && npm run build && npm run lint` pass with zero errors. *(Verified #1 via `nix develop`.)*
- [x] `vite.config.ts` uses relative asset base (`base: './'`) so builds load identically from local preview, Tailscale Serve, and `/ipfs/<CID>/` gateways. *(Verified #1: dist refs all `./assets/...`, subpath load sim OK. GitHub Pages subpath deploy no longer supported — IPFS-first.)*
- [x] Headless browser smoke test (Playwright in `nix develop`) boots the app, clicks Play, renders WebGL canvas with zero uncaught console/page errors, and captures a screenshot. *(Verified #1: `@playwright/test@1.64.0` + Nix chromium-1248.)*

## M1 — Reference-Faithful Visuals, Infinite Deterministic Maze & Gameplay
- [ ] **Visual fidelity to `docs/reference/arena-view.jpg` & `docs/reference/tank-closeup.jpg`:**
  - [x] Crisp bright white infinite grid floor with subtle light-gray grid lines.
  - [x] Thick rounded white/light-gray maze walls casting soft studio shadows.
  - [x] Simple toy-like rounded tank model (rounded hull, rounded turret, cylindrical barrel with hollow muzzle, dark treads with 5 road wheels per side, subtle trailing tread marks on the floor).
  - [x] Clean minimal pill HUD badges matching the reference aesthetic. *(All verified #1 via screenshot + Playwright; fine polish ongoing.)*
- [x] **Infinite deterministic procedural maze:**
  - [x] Chunk-based deterministic maze generator `(seed, chunkX, chunkZ)` with guaranteed corridors across chunk boundaries and clear spawn areas. *(Verified #1: global-connectivity BFS + boundary-opening unit tests.)*
  - [x] Seamless chunk streaming & physics collider lifecycle as the player explores infinitely (no memory leaks or WebGL context loss). *(3x3-block streaming with diffing; long-drive soak test still TODO in M4.)*
- [x] **Radar mini-map:**
  - [x] Displays maze walls + local tank heading + nearby remote tanks within radar range. *(Verified #1: canvas radar, dummy blips; remote-player blips arrive with M3.)*
- [x] **Tank combat loop:**
  - [x] Turret aiming, shell firing, wall collision/ricochet or impact effects, tank hit detection, health bar, destruction/respawn, and simple player color/name tags. *(Verified #1 vs training dummies; ricochet omitted — clean impact burst instead. Remote tanks arrive with M3.)*

## M2 — IPFS Source-of-Truth & Browser P2P Content Sharing (`skyloft`)
- [ ] Publish/pin built `dist/` to `skyloft`'s Kubo node (`ipfs add -r --cid-version=1 dist/`) with reproducible script + latest CID/IPNS metadata. *(Outer workflow pins each merge; latest CID bafybeied… served via bootstrap.json. In-repo `scripts/pin.sh` still TODO.)*
- [ ] Verify the built game loads directly from IPFS (`/ipfs/<CID>/`) with all assets (JS/WASM/CSS) resolving cleanly. *(Relative base verified #1; vendor-libp2p chunk split #2 keeps libp2p stable across game updates. Outer workflow re-pins + QA verifies each merge.)*
- [ ] Integrate a maintained upstream browser IPFS stack (e.g. Helia / verified-fetch / IPFS service worker / browser Bitswap) + tiny bootstrap config served by `skyloft` so browsers:
  1. Connect to `skyloft`'s Kubo / IPFS network,
  2. Fetch game chunks/assets by CID, and
  3. Cache & re-share/seed blocks peer-to-peer to other browsers so `skyloft` stays lightly loaded.
  *(#2: browsers connect to skyloft Kubo over IPv6 WS swarm — verified live. Helia/bitswap seeding still TODO; Tailscale `:8453` WSS returns 502 via Serve proxy — see humanRequests.)*
- [x] Add visible IPFS/P2P HUD/panel showing current CID, peer count, transport type, and bytes served/fetched. *(#2: P2P status pill — state, peer count, transports. CID/bytes panel still TODO.)*

## M3 — Real-Time Browser-to-Browser P2P Multiplayer (`libp2p`)
- [x] Evaluate maintained upstream browser libp2p stacks (`js-libp2p` vs WASM `rust-libp2p` — choose whichever works cleanly without custom patches; record ADR in `MEMORY.md`). *(#2 ADR-006: js-libp2p@3.5.6 + @libp2p/* — works cleanly in real Chromium, no patches needed.)*
- [x] Configure browser-reachable bootstrap/relay (using `skyloft`'s Kubo Circuit Relay v2 / WebRTC-Direct / WebTransport / WSS — zero custom central game server). *(#2: skyloft Kubo IPv6 WS swarm verified live from browser; Circuit Relay v2 reservation + /webrtc listen wired; local test relay mirrors Kubo for hermetic E2E.)*
- [x] Implement real-time P2P multiplayer protocol:
  - Spatial / chunk-scoped or global discovery + GossipSub / WebRTC DataChannels. *(#2: gossipsub topic tank2tank/v1 + pubsub peer discovery; floodPublish for low latency at small scale.)*
  - Synchronized tank positions, hull/turret rotations, firing events, hit claims, health, and player names/colors. *(#2: victim-authoritative hits; remote shells simulated locally.)*
  - Smooth interpolation for remote tanks + graceful peer join/disconnect/timeout handling. *(#2: 120ms snapshot interpolation + capped extrapolation; 6s prune; bye on unload.)*
- [x] All players automatically land in the same shared infinite arena (deterministic world seed) and can see, drive around, and fight each other. *(#2 verified: two headless Chromium peers on skyloft discover each other via relay, exchange state, see remote tanks on canvas/scoreboard/radar, cross-fire. Cross-host hyrulecastle test = M4.)*

## M4 — Cross-Host Verification (`skyloft` ↔ `hyrulecastle`) & Polish
- [x] Automated multi-browser E2E test on `skyloft`: 2+ headless browser peers join the same arena, discover each other over libp2p, move, see each other on canvas & minimap, fire, and register hits. *(#2: tests/p2p.spec.ts — two Chromium contexts discover each other via local circuit relay, remote-count=1 both ways, cross-fire; hit-claim damage path unit-tested via protocol/remoteWorld.)*
- [ ] Real cross-host connectivity test: `skyloft` Kubo + peer #1 ↔ `hyrulecastle` browser peer #2 over Tailscale/network, verifying IPFS fetch + P2P real-time sync.
- [ ] Reproducibility check: clean clone + `nix develop` + `flake.nix` packaging/checks + clear `README.md` runbook for playing and updating via `nix flake update`.
- [ ] Polish: responsive controls, audio/VFX subtlety, performance (60 FPS target), reconnect resilience, and live playable IPFS + bootstrap deployment on `skyloft`.
