# tank2tank

Minimalist 3D P2P multiplayer browser tank arena: one shared, infinite,
deterministic procedural maze on a bright white grid floor
(`docs/reference/arena-view.jpg` is the sole visual reference). Players
drive, aim and shoot each other in real time, browser-to-browser over
libp2p/WebRTC. The game bundle is distributed over IPFS from `skyloft`
(Kubo pin + tiny bootstrap only — browsers fetch the bundle and seed
blocks to each other, so `skyloft` stays lightly loaded). Deeper context:
`AGENTS.md`, `ROADMAP.md`, `MEMORY.md`, `WORKFLOW.md`.

## Play (live)

- **Primary public URL (anyone on the open internet, auto-deployed from `main`):**
  **https://tank2tank-pc5.pages.dev/**
  (Cloudflare Pages CDN frontend — connects directly to `skyloft` Kubo + peer
  browsers via WebTransport/WebRTC and seeds the pinned IPFS CID over Bitswap.
  **Installable as a fullscreen PWA** so mobile browser bars disappear!)
- **Playing fullscreen on phones (Brave / Chrome / Safari):**
  Install Tank2Tank as a PWA so the browser address/tab bar goes away completely:
  - **Android (Brave / Chrome):** open https://tank2tank-pc5.pages.dev/, tap
    **Install App (Fullscreen)** on the title screen (or browser menu `⋮ → Install app`
    / `Add to Home screen`), then launch **Tank2Tank** from your home screen.
  - **iOS (Safari):** open https://tank2tank-pc5.pages.dev/, tap **Share → Add to Home Screen**,
    then launch **Tank2Tank** from your home screen.
- **Tailscale IPFS dashboard & gateway (Tailnet-only, auto-synced on every `scripts/pin.sh`):**
  - Dashboard / `bootstrap.json` (`latestCid`, Kubo multiaddrs, gateway URL):
    https://skyloft.tailb6874b.ts.net:8451/
  - Direct pinned IPFS CID gateway:
    https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/
    (substitute `latestCid` from the dashboard above — the repo bootstrap
    files deliberately carry no CID; a CID is only named by a pin, see
    *Publish to IPFS* below)
- Enter a callsign, click **Start Game**. **Desktop:** `WASD`/arrows
  drive, mouse aims the turret (view pans slightly toward the cursor),
  click or `Space` fires. **On phones/tablets** (touch/coarse pointer or
  ≤640px wide) the desktop keys are replaced by **floating multi-touch
  twin thumbsticks**: touch anywhere on your screen half and the stick
  spawns under your thumb — left stick drives *screen-relative* (push up
  = up-screen at the 45° camera, any hull heading), right stick aims (it
  never fires), and the red ≥96px **FIRE** button (centred between the
  sticks) is the only shot, on press/hold — both thumbs work
  simultaneously, the page never scrolls/zooms mid-battle, and the
  HUD/radar shrink and lift clear of the sticks at rest **and** while a
  floating stick is spawned/deflected (mid-arena thumbs spawn just below
  the lifted HUD row — never over the radar/HP). Portrait 390×844 and
  short landscape 844×390 are both verified non-overlapping in
  `tests/mobile-touch.spec.ts`. The pill HUD shows P2P status
  (relay/player/topic peers, transport) and the radar (bottom-right)
  shows walls, your heading and nearby tanks. No account, no external
  requests: the build is fully self-contained (relative `base: './'`,
  bundled studio environment — zero CDN fetches).

> GitHub Pages (`yeshey.github.io/tank2tank`) is **deprecated**: IPFS-first
> distribution replaced it (relative asset base does not resolve under a
> `/tank2tank/` subpath). Play/dev via the links above or locally below.

## Local development (Nix, clean-clone reproducible)

Prerequisite: Nix with flakes enabled. Everything else (Node 24, Kubo,
Playwright Chromium) is declared in `flake.nix` — no ad-hoc global
installs, and **no `.env` is needed** (there are no config secrets; the
committed `.env.example` Firebase block and `.nvmrc` = Node 20 are stale
leftovers — the flake's Node 24 is canonical; ignore both). `direnv`
users: `.envrc` is just `use flake`.

```bash
git clone git@github.com:Yeshey/tank2tank.git
cd tank2tank
nix develop                                    # or: direnv allow
npm ci --prefer-offline --no-audit --no-fund
npm run dev                                    # vite dev server (default http://localhost:5173/)
```

Non-interactive one-liner (CI-style, no shell kept open):

```bash
nix develop --command bash -c 'npm ci --prefer-offline --no-audit --no-fund && npm run build'
```

Notes:

- Inside `nix develop` the shell hook exports
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` (nixpkgs' Chromium) — never run
  `npx playwright install`, and don't run Playwright with a bare
  host Node: outside the shell that env var is unset and the browser
  is missing.
- The dev server dials the default skyloft bootstrap, so P2P needs
  internet/Tailscale reachability to Kubo; isolated locally you still
  get the full single-player arena + training dummies. `?bootstrap=<multiaddrs>`
  in the page URL replaces the default bootstrap addrs (tests use this
  with a hermetic local relay).
- **Heavy builds/E2E belong on `hyrulecastle`** (12 threads + RTX 2060
  GPU, per-worktree slots, zero lock contention with other lanes):
  ```bash
  /home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh bash -c 'npm run build && npm run lint && npm run test -- --run && npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts'
  ```
  This auto-falls back to `skyloft` under
  `flock -w 300 /tmp/tank2tank-browser.lock` if the castle is offline.
  Don't run un-locked local Chromium on `skyloft` (4 ARM cores; stagger
  heavy E2E when host load >8 — the lanes starve each other).

## Build + checks (the gate every commit must pass)

**Always build first** — the Playwright webServer is `vite preview`,
which serves `dist/`; with no `dist/` it dies with
"Timed out waiting from config.webServer" (the remote runner syncs
sources, not a prebuilt `dist/`, so a bare `playwright test` in a fresh
slot fails the same way). One remote command is the whole gate:

```bash
npm run build          # tsc -b && vite build  -> dist/ (relative ./assets/... refs)
npm run lint           # eslint ., zero errors
npm run test -- --run  # vitest unit tests (maze, combat, protocol, remoteWorld, netClient, constants)
# hermetic E2E subset (local relay / no external host needed):
npx playwright test tests/smoke.spec.ts tests/mobile-touch.spec.ts tests/combat-loop.spec.ts
```

`npm run test:e2e` runs **every** spec, including `tests/prod-kubo.spec.ts`
and `tests/prod-kubo-bitswap.spec.ts`, which require the **live** skyloft
Kubo (`:8451` dashboard up, bootstrap addrs reachable) — they are not
hermetic and will fail on an offline/isolated machine by design. Run them
only via the hyrulecastle runner (it tunnels Kubo RPC/gateway) or on
`skyloft` itself.

`nix flake update` bumps the whole toolchain (nixpkgs, Node, Kubo,
Playwright browser); if Playwright then complains about a browser
revision mismatch, bump `@playwright/test` to match the Chromium revision
nixpkgs ships (see `MEMORY.md` ADR-005 — the shell hook already points
Playwright at nixpkgs' Chromium).

## Publish to IPFS (`skyloft`)

```bash
npm run build
scripts/pin.sh         # ipfs add -r --cid-version=1 dist/ + recursive pin; prints CID
```

`pin.sh` refuses to pin a dirty or stale build tree (a CID must name the
committed tree that produced it) — commit/stash and rebuild, or
`PIN_ALLOW_DIRTY=1` for a deliberate local experiment. It needs Kubo
reachable (`IPFS_API=/dns4/127.0.0.1/tcp/5001` on `skyloft`, or the
remote runner's tunnel from `hyrulecastle`).

When run cleanly on `skyloft`, `pin.sh` also automatically syncs
`/home/yeshey/Documents/tank2tank-live` (`bootstrap.json`, `app/`, and
`index.html` served on `:8451`) so the Tailscale dashboard and gateway
pointer never drift behind the latest pinned CID (`PIN_SKIP_LIVE_SYNC=1`
opts out). Every push to `main` packages the Cloudflare release. Pin its
CAR on skyloft before publishing it to Pages using the [CDN release runbook](docs/cdn.md).
The repo's `docs/deploy/bootstrap.json` and `public/bootstrap.json`
carry **no CID field**; they carry the bootstrap multiaddr list, which
must exactly mirror `DEFAULT_BOOTSTRAP` in `src/lib/netClient.ts`
(unit tests fail on drift) — refresh all three whenever Kubo's
addrs/certhashes rotate, then re-pin so the shipped copy stays fresh.

Verify the pin honestly before announcing it:

```bash
ipfs pin ls --type=recursive | grep <CID>          # recursive pin present
curl -s https://skyloft.tailb6874b.ts.net:8451/bootstrap.json | grep <CID>  # dashboard names it
curl -sI https://skyloft.tailb6874b.ts.net:8452/ipfs/<CID>/ | head -1       # gateway serves it (200)
```

Browsers then fetch and re-share blocks P2P (Helia/bitswap on the shared
libp2p node).

## Test machines

- **`skyloft`** (aarch64, hosting target): Kubo online, Tailscale
  Serve `:8451` (live/bootstrap dashboard), `:8452` (IPFS gateway),
  `:8453` WSS swarm (zero-expiry fallback behind WebTransport —
  live-probed 101 WS upgrade; a plain HTTP GET 404 is normal for a WS
  endpoint, never diagnose it that way).
- **`hyrulecastle`** (`ssh yeshey@hyrulecastle`, x86_64 + RTX 2060, may be
  off overnight): run heavy builds/E2E there via
  `/home/yeshey/.t3/workflow-scripts/tank2tank-run-remote.sh <cmd>`
  (auto-falls back to skyloft under flock). Real cross-NAT second browser
  peer for skyloft ↔ castle P2P tests — skip gracefully if unreachable.

## Browser support

Works **out of the box, no flags to flip**, in current default
browsers: Chrome / Edge / Brave / Opera / Samsung Internet (desktop
and Android), Firefox ≥114 (desktop and Android), and Safari ≥26.4.
WebTransport ships default-on in all of those; no `brave://flags` /
`chrome://flags` experiment is needed or recommended — Brave inherits
Chromium defaults and simply has the WebTransport API.

Older Safari / iOS (pre-26.4) has **no WebTransport API at all**, and
there is no setting that adds it: **update the OS/browser**. On such a
browser the game still starts where it can (the node falls back to
the zero-expiry `:8453` WSS bootstrap + WebRTC relaying); only if the
libp2p node itself fails to start does the in-game P2P pill show a
hint naming the actually-missing capability (e.g. "This browser lacks
WebTransport — update your browser/OS") — it appears only on that
start failure, never on ordinary connection retries.

## Troubleshooting

- **`Timed out waiting from config.webServer`** — `dist/` missing or
  stale: run `npm run build` in the same command before Playwright.
- **Preview port collisions across worktrees** — Playwright probes a
  free port once per run (persisted to `.e2e-preview-port`, removed by
  global teardown); if a stray `vite preview` lingers, kill it or pin
  `TANK2TANK_E2E_PORT=<port>`. Never kill another lane's server.
- **Browser executable missing** — you're outside `nix develop`:
  re-enter the shell or use the remote runner; don't
  `npx playwright install`.
- **Blank/slow WebGL headless** — software rendering on `skyloft`:
  use the hyrulecastle runner (RTX 2060 EGL).
- **`pin.sh` refuses (dirty tree / stale dist)** — commit your changes
  and rebuild; the guard exists so a CID never names uncommitted bytes.
- **No peers in `npm run dev`** — default bootstrap needs Kubo
  reachability (internet/Tailscale); offline you still get the arena +
  dummies. For hermetic tests use the Playwright specs (local relay).

## Layout

- `src/components/` — React Three Fiber scene, HUD, radar, tanks, shells
- `src/lib/` — deterministic maze, combat, protocol, net client (libp2p), IPFS seeding
- `src/constants.ts` — camera/tank/combat tuning (single source; camera at (16,22,16) ≈ 45° diagonal iso overview, ~31.6u distance, FOV 38, per reference; studio sun + shadow rig follow the tank through the infinite maze)
- `tests/` — Playwright specs (`smoke`, `mobile-touch` (390×844 portrait + 844×390 landscape multi-touch), `combat-loop`, `p2p`, `prod-kubo`, `prod-kubo-bitswap`) + hermetic relay helper
- `scripts/` — `pin.sh` (IPFS publish), `kubo-pubsub-forward.sh`, `test-relay.mjs`
