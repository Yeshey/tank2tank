# tank2tank

Minimalist 3D P2P multiplayer browser tank arena: one shared, infinite,
deterministic procedural maze on a bright white grid floor
(`docs/reference/arena-view.jpg` is the sole visual reference). Players
drive, aim with the mouse and shoot each other in real time,
browser-to-browser over libp2p/WebRTC. The game bundle is distributed
over IPFS from `skyloft` (Kubo pin + tiny bootstrap only — browsers fetch
the bundle and seed blocks to each other, so `skyloft` stays lightly
loaded). See `AGENTS.md`, `ROADMAP.md`, `MEMORY.md`, `WORKFLOW.md`.

## Play (live, via IPFS)

- **Live preview / bootstrap:** https://skyloft.tailb6874b.ts.net:8451/
  (`/bootstrap.json` lists Kubo multiaddrs, latest game CID and IPNS name)
- **Game from the pinned IPFS CID (HTTPS gateway):**
  https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/
  (latest CID is in `docs/deploy/bootstrap.json` / served `bootstrap.json`)
- Enter a callsign, click **Start Game**. `WASD`/arrows drive, mouse aims
  the turret (view pans slightly toward the cursor), click or `Space`
  fires. **On phones/tablets** (touch/coarse pointer or ≤640px wide) the
  desktop keys are replaced by **floating multi-touch twin thumbsticks**:
  touch anywhere on your screen half and the stick spawns under your thumb —
  left stick drives *screen-relative* (push up = up-screen at the 45° camera,
  any hull heading), right stick aims (it never fires), and the red ≥96px
  **FIRE** button (centred between the sticks) is the only shot, on press/hold — both
  thumbs work simultaneously, the page never scrolls/zooms mid-battle, and
  the HUD/radar shrink and lift clear of the sticks — at rest AND while a
  floating stick is spawned/deflected anywhere in its half (mid-arena
  thumbs spawn just below the lifted HUD row — never over the radar/HP)
  (portrait
  390×844 and short landscape 844×390 phones both verified non-overlapping
  in `tests/mobile-touch.spec.ts`, incl. an eyeballed 390×844 screenshot).
  The pill HUD shows P2P status (relay/player/topic peers, transport)
  and the radar (bottom-right) shows walls, your heading and nearby tanks.
  No account, no external requests: the build is fully self-contained
  (relative `base: './'`, bundled studio environment — zero CDN fetches).

> GitHub Pages (`yeshey.github.io/tank2tank`) is **deprecated**: IPFS-first
> distribution replaced it (relative asset base does not resolve under a
> `/tank2tank/` subpath). Play/dev via the links above or locally below.

## Local development (Nix, clean-clone reproducible)

Everything (Node 24, Kubo, Playwright Chromium) is declared in `flake.nix` —
no ad-hoc global installs:

```bash
git clone git@github.com:Yeshey/tank2tank.git
cd tank2tank
nix develop            # dev shell; exports PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
npm ci --prefer-offline --no-audit --no-fund
npm run dev            # vite dev server (P2P falls back to skyloft bootstrap / local relay)
```

Notes:

- **No `.env` is needed** (there is no Firebase/config secret to supply):
  `nix develop` alone provides Node 24, Kubo, git, curl, jq and the
  Playwright Chromium (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` is exported
  from the nixpkgs browser store — never `npx playwright install`). Node
  outside the shell is not supported (`.nvmrc` is stale; ignore it).
  `direnv` users: `.envrc` is just `use flake`.
- **Heavy/E2E runs can go to `hyrulecastle`** (more cores + GPU):
  `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh npm run test:e2e`
  (auto-falls back to local `flock` if the castle is offline).

Production build + checks (the gate every commit must pass):

```bash
npm run build          # tsc -b && vite build  -> dist/ (relative ./assets/... refs)
npm run lint           # eslint ., zero errors
npm run test           # vitest unit tests (maze, combat, protocol, remoteWorld, netClient)
npm run test:e2e       # playwright: smoke + mobile-touch + p2p + prod-kubo specs (hermetic local relay)
```

`nix flake update` bumps the whole toolchain (nixpkgs, Node, Kubo,
Playwright browser); bump `@playwright/test` to match the shipped Chromium
revision if Playwright complains (see `MEMORY.md` ADR-005 — the shell hook
already points Playwright at nixpkgs' Chromium).

## Publish to IPFS (`skyloft`)

```bash
npm run build
scripts/pin.sh         # ipfs add -r --cid-version=1 dist/ + recursive pin; prints CID
```

Then update the CID in `docs/deploy/bootstrap.json` (and the served
`:8451/bootstrap.json`) and open the gateway URL above to verify the build
loads from `/ipfs/<CID>/` with zero external requests. Verify the pin
honestly before announcing it:

```bash
ipfs pin ls --type=recursive | grep <CID>          # recursive pin present
curl -s https://skyloft.tailb6874b.ts.net:8451/bootstrap.json | grep <CID>  # dashboard names it
```

Browsers then fetch and re-share blocks P2P (Helia/bitswap on the shared
libp2p node).

## Test machines

- **`skyloft`** (aarch64, this hosting target): Kubo online, Tailscale
  Serve `:8451` (live/bootstrap), `:8452` (IPFS gateway), `:8453` WSS swarm
  (zero-expiry fallback behind WebTransport — live-probed 101 upgrade;
  a plain GET 404 is normal for a WS endpoint, never diagnose it that way).
- **`hyrulecastle`** (`ssh yeshey@hyrulecastle`, x86_64 + RTX 2060, may be
  off overnight): run heavy builds/E2E there via
  `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh <cmd>` (auto
  falls back to skyloft under flock). Real cross-NAT second browser peer
  for skyloft ↔ castle P2P tests — skip gracefully if unreachable.

## Layout

- `src/components/` — React Three Fiber scene, HUD, radar, tanks, shells
- `src/lib/` — deterministic maze, combat, protocol, net client (libp2p), IPFS seeding
- `src/constants.ts` — camera/tank/combat tuning (single source; camera at (16,22,16) ≈ 45° diagonal iso overview, ~31.6u distance, FOV 38, per reference; studio sun + shadow rig follow the tank through the infinite maze)
- `tests/` — Playwright specs (`smoke`, `mobile-touch` (390×844 portrait + 844×390 landscape multi-touch), `p2p`, `prod-kubo`) + hermetic relay helper
- `scripts/` — `pin.sh` (IPFS publish), `kubo-pubsub-forward.sh`, `test-relay.mjs`
