# Tank2Tank — Agent & Engineering Specification

You are autonomously building **Tank2Tank**: a minimalist 3D P2P multiplayer browser tank game distributed over **IPFS** and networked in real time via **libp2p** (and browser-native P2P transports).

---

## 1. Visual & Gameplay Vision (Read Reference Images First!)

Inspect the two reference images committed in this repository before making visual or UI decisions:

1. **`docs/reference/arena-view.jpg`** — Arena & camera aesthetic:
   - Bright, crisp minimalist white studio aesthetic: clean white tiled floor with subtle light-gray grid lines extending infinitely.
   - Thick, rounded light-gray/off-white maze walls casting soft studio directional shadows onto the grid floor.
   - Isometric / elevated orthographic-style 3D view centered on the player's tank, with faint subtle tread/tire tracks trailing behind moving tanks.
   - Clean, minimal floating rounded-pill HUD badges in the corners (status/name/stats badge, compact health/reload bar, and radar minimap).
2. **Tank design (from `docs/reference/arena-view.jpg` ONLY — the close-up reference was deleted by the user on 2026-12-13 and must be forgotten entirely):**
   - **Keep the tank simple, clean, and toy-like**, matching the in-arena tanks in `docs/reference/arena-view.jpg`:
     - Smooth rounded rectangular hull (chamfered/filleted edges, distinct per-player pastel/vibrant color like sky-blue for the local player).
     - Simple smooth rounded rectangular turret on top that rotates smoothly toward the aim point.
     - Single clean cylindrical cannon barrel with a subtle hollow muzzle opening.
     - Simple dark charcoal treads on both sides with 5 clean cylindrical road wheels per side.
   - Avoid visual clutter, gritty textures, or overly complex meshes. Crisp studio lighting + soft shadows + readable silhouettes.

### Core Gameplay Requirements
- **Shared Infinite Arena:** All players drop into the **same** continuous infinite arena (no fragmented lobbies required to meet each other, though spatial interest management / chunk-based pubsub topics keep bandwidth O(nearby players) rather than O(world)).
- **Infinite Procedural Wall Mazes:**
  - Deterministically generated per `(chunkX, chunkZ)` from a shared world seed so every peer computes the **exact same walls** without any central map server.
  - Walls must form playable, navigable random wall mazes (not random overlapping clutter boxes) with guaranteed corridors/connectivity across chunk borders and clear spawn spots.
  - Chunks stream in/out seamlessly around the player as they drive infinitely in any direction.
- **Radar Mini-Map:**
  - Clean minimal HUD mini-map showing maze walls and nearby players/projectiles up to a configurable radar distance around the player, rotating or north-up cleanly with clear player heading indicator.
- **Real-Time Tank Combat & Feel:**
  - Responsive tank driving (WASD / Arrow keys), smooth mouse-aimed turret, projectile firing (click / space), shell collisions against maze walls (optional ricochet or clean impact burst) and enemy tanks, hit feedback, health/respawn, and scoreboard/kill feed.

---

## 2. Architecture: Zero-Overload `skyloft` + IPFS + Real-Time Browser P2P

The user's core hosting requirement is strict:

> **`skyloft` must NEVER be overloaded.** It should only host:
> 1. **The source of truth for the game in IPFS** (pinned immutable build CID + IPNS / version pointer on `skyloft`'s Kubo node), and
> 2. **A lightweight bootstrap / IPFS entry server** that serves the minimal IPFS-capable browser client / gateway / bootstrap multiaddrs so browsers can connect to the IPFS/libp2p network, fetch the game files over IPFS, **cache and re-share/seed those game files to other players**, and connect directly peer-to-peer for real-time gameplay.

### Architectural Pillars
1. **IPFS Content Distribution (Browser-to-Browser Asset Sharing):**
   - Production builds must use relative asset paths (`base: './'` in `vite.config.ts`) so the entire app works cleanly from any IPFS CID path (`/ipfs/<CID>/`), IPNS path, verified-fetch/service-worker gateway, or local preview.
   - Use maintained upstream IPFS browser libraries (e.g. **Helia** / `@helia/verified-fetch` / `@ipfs-shipyard/service-worker-gateway` / `@helia/http` / `@helia/bitswap` — evaluate what actually works reliably in real browsers today!) so browser clients connect to the IPFS network (bootstrapped via `skyloft`'s Kubo node + public IPFS peers), fetch game assets by CID, and share blocks with other players.
   - Keep `skyloft`'s HTTP surface ultra-lightweight: a tiny static bootstrap shell / `/bootstrap.json` (publishing `skyloft`'s Kubo peer multiaddrs, latest game CID, and IPNS name) + Kubo's own gateway/Swarm endpoints.
2. **Real-Time Browser-to-Browser Communication (`libp2p`):**
   - Players exchange real-time state (position, hull yaw, turret yaw, fire events, hits, presence, chat/pings) directly browser-to-browser using **libp2p** transports that work in real browsers (e.g. WebRTC browser-to-browser via Circuit Relay v2 signaling through `skyloft`'s Kubo / tiny libp2p relay node, WebTransport / WebRTC-Direct / WSS to bootstrap/relay, GossipSub or spatial chunk topics + direct streams).
   - Graceful degradation / reconnect: handle NAT traversal, peer join/leave, stale peer cleanup, client-side interpolation/extrapolation for smooth remote tanks, and visible connection/peer-count/IPFS-status diagnostics in the UI so players & testers can see P2P health immediately.
3. **Nix & Flakes First:**
   - Everything needed to develop, build, test, and package the game (and any tiny `skyloft` helper/relay/publisher service) MUST be declared cleanly in `flake.nix` so `nix flake update` upgrades dependencies cleanly with minimal maintenance.
   - Do **not** depend on ad-hoc globally installed binaries outside Nix. If you add Rust/WASM, Playwright helpers, or a NixOS module for `skyloft`, declare them cleanly in `flake.nix` (and keep `flake.lock` committed).

---

## 3. Critical Engineering Rule: Prefer Maintained Upstream Projects

**ALWAYS prefer existing, actively maintained upstream projects over writing custom patches, shims, or hand-rolled protocol reimplementations.**

- Before writing complex networking, IPFS, WebRTC, or libp2p glue code, research the current maintained ecosystem (e.g. `js-libp2p`, `helia`, `@chainsafe/libp2p-gossipsub`, `rust-libp2p` compiled to WASM, Kubo's built-in Circuit Relay v2 / WebRTC-Direct / WebTransport / AutoTLS, etc.).
- **Concrete example from the user:** If `js-libp2p` does not have what it takes for reliable browser-to-browser connectivity or required libp2p features, **do NOT hack/patch around broken `js-libp2p` internals** — switch to **WASM `rust-libp2p`** (or another actively maintained upstream project that cleanly solves it) and wire it into `flake.nix`.
- Document major library/architecture evaluations and decisions concisely in `MEMORY.md` (with versions and evidence from real browser tests).
- Goal: **low maintenance, high reliability, easy upgrades via `nix flake update`.**

---

## 4. Test Infrastructure: `skyloft` & `hyrulecastle`

You have full control over this repository (`git@github.com:Yeshey/tank2tank.git`, commits & pushes) AND permission to test across **two real NixOS hosts** on the user's Tailscale network:

- **`skyloft`** (this machine — `aarch64-linux`, Oracle Cloud VPS, public IP `143.47.53.175`, Tailscale `skyloft.tailb6874b.ts.net` / `100.97.153.5`):
  - Runs NixOS with **Kubo IPFS** enabled (`ipfs` daemon, API `:5001`, Gateway `:8181`, Swarm `:4001` TCP+UDP / WebRTC-Direct / WebTransport).
  - Runs headless T3 Code and serves `tank2tank` live build/status reports over Tailscale Serve.
  - Has `nix`, `nodejs_24`, `firefox`, and Playwright browsers via `nix develop`.
- **`hyrulecastle`** (`x86_64-linux`, Lenovo Legion laptop on home NAT behind Tailscale `hyrulecastle.tailb6874b.ts.net` / `100.95.244.52`):
  - Reachable via passwordless SSH: `ssh yeshey@hyrulecastle '<cmd>'`.
  - Has `nix` and `firefox` (and can run `nix develop` / headless browser tests against `skyloft`!).
  - Ideal for **real cross-machine, cross-NAT tests**: e.g., browser peer #1 on `skyloft` (or headless Chromium/Firefox) + browser peer #2 on `hyrulecastle`, verifying:
    1. Fetching the game bundle via IPFS from `skyloft` and seeding blocks between peers.
    2. Real-time browser-to-browser libp2p/WebRTC discovery, state sync, shooting, and wall agreement across two distinct machines!

### Safety & Hygiene Rules
- **Disk hygiene:** Keep `/tmp` clean after tests; do not leave runaway browser/node/vite processes running after your iteration ends (use timeouts and clean up background test servers in `trap ... EXIT`).
- **Never commit secrets** or `.env` files, and never read/print `/run/secrets/*`.
- **Keep `main` always buildable:** Never leave `origin/main` broken. Run `npm run build` (and automated tests) before finishing; commit cleanly.
- **Human steering:** Always read `/home/yeshey/.t3/workflow-steering/tank2tank-human-directive.md` (if present) and the `## Human steering` section of `MEMORY.md` at the start of every session, and obey both. Never silently delete human directives.
- **Read `docs/QA_REPORT.md` (if present):** The independent QA/Connectivity Verifier tests your commits end-to-end (build, IPFS, multi-browser P2P, visual check) and records defects there. Fix high-priority QA bugs before adding new features!
- **Stay strictly inside this repo** (except read-only checks against Kubo on `skyloft` and transient test commands on `hyrulecastle` via SSH). If NixOS-level changes on `skyloft` (e.g. extra firewall ports, systemd service, or Kubo config tweaks) are needed, record the exact NixOS snippet/request in `humanRequests` and `MEMORY.md` — do not edit `/home/yeshey/.setup` directly unless explicitly instructed.
