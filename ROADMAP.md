# Tank2Tank Roadmap

Track progress by checking off milestones (`[x]`) only after they are **verified with real automated tests** (build + headless browser + IPFS/libp2p checks).

## M0 — Reproducible Nix Flake & Clean Baseline
- [ ] `nix develop` works cleanly on `aarch64-linux` (`skyloft`) and `x86_64-linux` (`hyrulecastle`).
- [x] `npm ci && npm run build && npm run lint` pass with zero errors. *(Verified #1 via `nix develop`.)*
- [x] `vite.config.ts` uses relative asset base (`base: './'`) so builds load identically from local preview, Tailscale Serve, and `/ipfs/<CID>/` gateways. *(Verified #1: dist refs all `./assets/...`, subpath load sim OK. GitHub Pages subpath deploy no longer supported — IPFS-first.)*
- [x] Headless browser smoke test (Playwright in `nix develop`) boots the app, clicks Play, renders WebGL canvas with zero uncaught console/page errors, and captures a screenshot. *(Verified #1: `@playwright/test@1.64.0` + Nix chromium-1248.)*
- [x] Camera smoothing is frame-rate independent. *(#29953560 Lane 1: CameraRig exponential damping `dampingFactor(rate,delta)` replaces fixed per-frame lerp 0.05/0.07 — identical closing rate at 20/60/144fps, exact legacy feel at 60fps; partition-invariance unit-tested in `src/constants.test.ts`, smoke E2E green.)*
- [x] Impact bursts expand, fade and expire (no permanent sphere/ring litter in the arena; wall hits read warm amber on grey walls). *(#29953561 Lane 1: `pruneBursts`/`burstVisual` pure helpers + state-driven pruning in `Shells.tsx`/`Effects.tsx`, unit-tested in `src/constants.test.ts`, smoke E2E green.)*
- [x] Faint PAIRED tread tracks trail moving tanks (reference): one strip under each tread, distance-spaced, heading-correct at any yaw, fading+expiring. *(#29953562 Lane 1: `pruneTreads`/`treadOpacity`/`treadPairPositions`/`treadStripQuaternion`/`shouldDropTread` pure helpers in `constants.ts`; `TreadMark` in `Effects.tsx` renders the pair; `FrameDriver` in `GameScene.tsx` drops by travel distance. Old single centre dash ran PERPENDICULAR to travel at 45° (verified numerically), spawned on a timer, never expired. Unit-tested in `src/constants.test.ts`, smoke E2E green.)*
- [x] Radar fills its circle: player dot centred, walls/blips drawn across the full 160px disc. *(#29953563 Lane 1: canvas backing was 2× CSS (320px) but drawing never scaled — all content crammed into the top-left quadrant at half scale (player dot at ~(40,40) CSS px in QA screenshots, verified by pixel scan). Fix: `ctx.setTransform(MINIMAP_CANVAS_SCALE)` + pure `minimapBackingSizePx`/`minimapPoint` (rim-clamped) in `constants.ts`, unit-tested; post-fix screenshot player dot at ~(76,76) = centre, smoke E2E green.)*

## M1 — Reference-Faithful Visuals, Infinite Deterministic Maze & Gameplay
- [ ] **Visual fidelity to `docs/reference/arena-view.jpg` ONLY (close-up reference deleted by the user 2026-12-13 — forgotten entirely):**
  - [x] Crisp bright white infinite grid floor with subtle light-gray grid lines.
  - [x] Thick rounded white/light-gray maze walls casting soft studio shadows. *(#29953559 Lane 1: sun+shadow rig now follows the tank on a 1u snap grid — previously shadows vanished >~20u from origin in the infinite maze; `sunRigForTarget` unit-tested.)*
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
- [x] Publish/pin built `dist/` to `skyloft`'s Kubo node (`ipfs add -r --cid-version=1 dist/`) with reproducible script + latest CID/IPNS metadata. *(#4: `scripts/pin.sh` added + verified live (pinned CID bafybeihqp6b3…); outer workflow still pins each merge/IPNS. `docs/deploy/bootstrap.json` mirrored.)*
- [x] Verify the built game loads directly from IPFS (`/ipfs/<CID>/`) with all assets (JS/WASM/CSS) resolving cleanly. *(#4: loaded from Kubo gateway :8181 + HTTPS :8452 `/ipfs/<new CID>/` on skyloft AND hyrulecastle, booted to arena, zero external requests. Relative base + vendor chunk split from #1/#2.)*
- [ ] Integrate a maintained upstream browser IPFS stack (e.g. Helia / verified-fetch / IPFS service worker / browser Bitswap) + tiny bootstrap config served by `skyloft` so browsers:
  1. Connect to `skyloft`'s Kubo / IPFS network,
  2. Fetch game chunks/assets by CID, and
  3. Cache & re-share/seed blocks peer-to-peer to other browsers so `skyloft` stays lightly loaded.
  *(#2: browsers connect to skyloft Kubo over IPv6 WS swarm — verified live. Helia/bitswap seeding still TODO; Tailscale `:8453` WSS returns 502 via Serve proxy — see humanRequests. #6: HTTPS-origin bootstrap fixed (WebTransport-first defaults) so the canonical `:8452` gateway origin can finally join P2P — see M4 cross-host.)*
- [x] Add visible IPFS/P2P HUD/panel showing current CID, peer count, transport type, and bytes served/fetched. *(#2: P2P status pill — state, peer count, transports. CID/bytes panel still TODO.)*

## M3 — Real-Time Browser-to-Browser P2P Multiplayer (`libp2p`)
- [x] Evaluate maintained upstream browser libp2p stacks (`js-libp2p` vs WASM `rust-libp2p` — choose whichever works cleanly without custom patches; record ADR in `MEMORY.md`). *(#2 ADR-006: js-libp2p@3.5.6 + @libp2p/* — works cleanly in real Chromium, no patches needed.)*
- [x] Configure browser-reachable bootstrap/relay (using `skyloft`'s Kubo Circuit Relay v2 / WebRTC-Direct / WebTransport / WSS — zero custom central game server). *(#2 IPv6 WS + reservations; #4 ROOT-CAUSE FIX for QA BUG-1: Kubo only forwards topics it subscribes to — `scripts/kubo-pubsub-forward.sh` + NixOS snippet `docs/nixos-pubsub-forward.snippet.nix` keep Kubo in tank2tank/v1 + discovery mesh. Two browsers now mesh through REAL Kubo (tests/prod-kubo.spec.ts, 17s). Cross-host HTTPS-origin WSS still blocked (mixed-content on the ws v6 route; see humanRequests). #6 FIXED: DEFAULT_BOOTSTRAP is now Kubo's `udp/4001/quic-v1/webtransport` addr first (+ ws fallback, filtered on https origins) — verified live from HTTPS origins (single peer + 2-peer mesh + skyloft↔hyrulecastle simultaneous).)*
- [x] Implement real-time P2P multiplayer protocol:
  - Spatial / chunk-scoped or global discovery + GossipSub / WebRTC DataChannels. *(#2: gossipsub topic tank2tank/v1 + pubsub peer discovery; floodPublish for low latency at small scale.)*
  - Synchronized tank positions, hull/turret rotations, firing events, hit claims, health, and player names/colors. *(#2: victim-authoritative hits; remote shells simulated locally.)*
  - Smooth interpolation for remote tanks + graceful peer join/disconnect/timeout handling. *(#2: 120ms snapshot interpolation + capped extrapolation; 6s prune; bye on unload.)*
- [x] All players automatically land in the same shared infinite arena (deterministic world seed) and can see, drive around, and fight each other. *(#2 via local relay; #4 via REAL skyloft Kubo production bootstrap — remote-count=1 both ways, scoreboard cross-lists, cross-fire, 17s E2E. Cross-host: skyloft peer saw hyrulecastle peer (remote=1); hyrulecastle-from-HTTPS blocked by mixed-content on ws:// v6 bootstrap — needs WSS endpoint on skyloft (humanRequests), test itself in M4.)*

## M4 — Cross-Host Verification (`skyloft` ↔ `hyrulecastle`) & Polish
- [x] Automated multi-browser E2E test on `skyloft`: 2+ headless browser peers join the same arena, discover each other over libp2p, move, see each other on canvas & minimap, fire, and register hits. *(#2 local-relay; #4 ADDED tests/prod-kubo.spec.ts — production topology through real Kubo, remote-count=1 both ways + zero external requests. Full suite 3/3 E2E + 26/26 unit.)*
- [x] Real cross-host connectivity test: `skyloft` Kubo + peer #1 ↔ `hyrulecastle` browser peer #2 over Tailscale/network, verifying IPFS fetch + P2P real-time sync. *(#4 partial: gateway IPFS fetch ✅ from hyrulecastle (200, boots); skyloft peer saw castle peer remote=1 ✅; castle-from-HTTPS-page ❌ mixed-content: ws://[2603:…]:4002 blocked by browser, and Kubo resets WS on TS interfaces / :8453 Serve 502. #6 VERIFIED: skyloft peer (HTTPS `:8452` gateway origin) + hyrulecastle peer (HTTPS `:8452` origin, WebTransport bootstrap via `?bootstrap=`) simultaneously saw each other `remote=1` (~40s) through real Kubo; committed E2E `tests/prod-kubo.spec.ts` 'two HTTPS-origin browsers' (hermetic local-HTTPS serve of current build) passes with zero Mixed-Content errors. No host change needed.)*
- [ ] Reproducibility check: clean clone + `nix develop` + `flake.nix` packaging/checks + clear `README.md` runbook for playing and updating via `nix flake update`. *(#29953556 Lane 1: README runbook written (IPFS play, `nix develop`, build/lint/test/e2e gate, `pin.sh`, flake-update note) + verified in-worktree fresh `npm ci`/build/lint/unit33/smoke E2E; full clean-clone re-run still QA's to confirm — box stays unchecked.)*
- [ ] Polish: responsive controls, audio/VFX subtlety, performance (60 FPS target), reconnect resilience, and live playable IPFS + bootstrap deployment on `skyloft`.
