# Tank2Tank Migration Plan: Babylon.js 8 + Rapier2D Architecture

**Branch:** `feat/babylon-rapier2d` (keeps `main` clean on the existing R3F/Three.js build while deploying verified milestones directly to the main test URLs!)
**Target Live URLs (for active playtesting):**
- Public CDN / PWA: `https://tank2tank-pc5.pages.dev/` (deploy from branch via `gh workflow run cdn-deploy.yml --ref feat/babylon-rapier2d -f deploy_to_main_link=true`)
- Tailscale Dashboard / IPFS: `https://skyloft.tailb6874b.ts.net:8451/` & `:8452/ipfs/<CID>/` (via `nix develop -c bash -c 'IPFS_GATEWAY=http://127.0.0.1:8181 ./scripts/pin.sh dist'`)

---

## 1. Strategic Goals & Non-Negotiable Constraints

1. **Preserve 100% of our existing P2P/IPFS & pure game logic (`16,300+ LOC`):**
   - **DO NOT rewrite** `src/lib/netClient.ts`, `src/lib/ipfsSeed.ts`, `src/lib/protocol.ts`, `src/lib/remoteWorld.ts`, `src/lib/entityWorld.ts`, `src/lib/maze.ts`, `src/lib/entities.ts`, `src/lib/upgrades.ts`, `src/lib/spawnNearPeers.ts`, `src/lib/aiConsensus.ts`, `src/lib/vicinityMesh.ts`, `src/lib/greeters.ts`, `src/lib/upgradeManifest.ts`, `src/lib/worldEvents.ts`, `src/lib/ramCollision.ts`, `src/lib/audio.ts`, or `src/lib/pwaInstall.ts`.
   - Keep **all 1,259+ Vitest tests** passing (updating only R3F/Three-specific source-code regex guards in `src/constants.test.ts` cleanly as modules migrate).
2. **Eliminate the two root sources of complexity & bugs:**
   - Remove `@react-three/fiber`, `@react-three/drei`, `@react-three/rapier`, `@dimforge/rapier3d-compat` (`2.1 MB` WASM), and `three` — ending the 76 `useRef` mirrors in `GameScene.tsx` and all React↔Rapier lifecycle races.
   - Adopt **`@dimforge/rapier2d-compat`** (strict 2D XZ physics, ~600 KB base64-inlined WASM, no WASM SIMD requirement, no IPFS `.wasm` MIME failures, works on old iPhones!) + **tree-shaken Babylon.js 8 (`@babylonjs/core`, `scene.useRightHandedSystem = true`)**.
   - **Do NOT use `@babylonjs/havok`** (requires WASM SIMD → crashes on iOS < 16.4, and external `.wasm` breaks on public IPFS gateways).
3. **Visual fidelity (`docs/reference/arena-view.jpg`) + Rich VFX:**
   - Keep the bright minimalist white studio aesthetic: crisp tiled white floor grid, rounded off-white maze walls with soft directional shadows, clean toy-like rounded tank silhouettes (no visual clutter), faint fading tread tracks, floating rounded-pill HUD.
   - Upgrade visual polish & VFX cleanly using Babylon.js first-party tools:
     - **Smoke & dust plumes:** `GPUParticleSystem` / `ParticleSystem` (exhaust puffs, damaged-tank smoke, explosion smoke clouds, shell-hit dust).
     - **Electricity & energy effects:** Selective half-res `GlowLayer` (`addIncludedOnlyMesh`, `mainTextureRatio: 0.5`) + animated crackling arcs (`GreasedLine` / `Ribbon` + procedural shader / additive blending) for shield hits, shield-ram discharges, spawn-protection shimmer, and boss attacks.
     - **Projectile trails & impacts:** Crisp shell tracer trails (`TrailMesh` or pooled streaks), ricochet sparks, wall fracture decals, and tumbling solid debris (`SolidParticleSystem` / flying wrecks).
4. **300+ Player O(nearby) Scale & Peer-Witness Collision Verification:**
   - Local Rapier2D world only simulates **1 Dynamic tank** + **nearby Kinematic peers (`< 80u`)** + **local 3×3 chunk static wall colliders** (~0.1–0.3 ms/frame).
   - **Single source of truth for collisions:** Local tank movement, wall sliding, ram detection, shell raycasts (`castRayAndGetNormal` incl. ricochets!), and on-demand peer-witness collision confirmation (`castShape` wall-clip checks & hit verification for nearby peers) all query the exact same headless Rapier2D world.
   - **Babylon `ThinInstance` rendering:** Render maze walls, remote tank hulls/turrets/barrels/treads, shells, polygons, and tread marks with `ThinInstance` buffers so even a 60–100 tank hotspot stays at ~10 draw calls and 60 FPS on mobile.
5. **Old-iPhone / Mobile PWA / Safari < 16 Compatibility:**
   - Never use `Object.fromEntries`, `Object.hasOwn`, `String.replaceAll`.
   - Always keep `vh` fallbacks for `dvh`, keep `TouchControls.tsx`'s unstuckable window pointer/touch guards, keep `LandscapePrompt.tsx`, `SettingsMenu.tsx`, `UpgradeMenu.tsx`, `Hud.tsx`, `MiniMap.tsx`, and PWA manifest/SW intact.
   - Use adaptive hardware scaling (`engine.setHardwareScalingLevel`) on high-DPR phones to preserve smooth 60 FPS without iOS OOM crashes.

---

## 2. Subagent Model Strategy (IMPORTANT!)

- **Bulk engineering, physics, tests, scene porting, refactoring:** Spawn as many **Pi `mc/Muse Ember 1.1`** worktree subagents in parallel as useful (`providerInstanceId: "pi"`, `model: "omniroute/mc/muse-ember-1.1"`, `options: { thinking: "high" }`). Keep owned file lists strictly disjoint across parallel subagents.
- **Visual look, interface polish, lighting/reference fidelity (`docs/reference/arena-view.jpg`), VFX art direction (smoke/electricity/explosions), and gameplay feel tuning:** Delegate targeted, high-leverage slices to **GPT 6.3 Astra** (`providerInstanceId: "codex"`, `model: "gpt-6.3-astra"`, `options: { reasoningEffort: "medium" }` or `"high"`).
  - **BUDGET WARNING:** `gpt-6.3-astra` has **limited remaining usage** — **do NOT abuse it**! Reserve it for **2–3 focused, well-scoped visual/UI/VFX/gameplay-feel passes** (e.g., (1) Studio look, lighting, tank/wall/floor reference fidelity & VFX design; (2) HUD/UI polish & gameplay feel review/tuning), and let Pi `mc/Muse Ember 1.1` handle all heavy plumbing, physics, tests, and scaffolding!

---

## 3. Target Architecture

```text
src/
  engine/
    physics2d.ts          # Headless @dimforge/rapier2d-compat world (Dynamic local tank,
                          # Kinematic nearby peers/entities, Static 3x3 chunk walls,
                          # shell raycast + ricochet normal, on-demand witness castShape/castRay)
    physics2d.test.ts     # Fast headless Node/Vitest physics & collision-reliability tests
    gameEngine.ts         # Headless fixed-timestep (60Hz) GameEngine class:
                          # owns fighters, shells, entities, eco/upgrades, wrecks, treads,
                          # P2P netClient bridge, respawn/join placement, witness verification,
                          # throttled HUD snapshot subscription (ZERO React refs in 60Hz loop!)
    gameEngine.test.ts    # Headless end-to-end simulation tests (combat, rams, ricochet, AI infighting, death reset)
  render/
    babylonSetup.ts       # Tree-shaken @babylonjs/core side-effect imports + Engine/Scene factory
                          # (useRightHandedSystem = true, adaptive DPR, WebGL2 + optional WebGPU)
    studioScene.ts        # Reference white studio floor grid shader, soft directional sun shadows
                          # (follows tank snapped to 1u), crisp orthographic camera rig + aim pan
    tankMeshes.ts         # Clean toy-like rounded tank builder (matching docs/reference/arena-view.jpg)
                          # + ThinInstance pool for remote tanks & AI tanks + tread shoe animation + springs/juice
    mazeMeshes.ts         # ThinInstance rounded maze wall slabs + contact shadows + wall fractures + stash rooms + sandbox pen
    entityMeshes.ts       # Pooled tiered geometric polygons (Triangle/Square/Pentagon/Alpha) + bosses + wrecks
    vfxManager.ts         # First-party Babylon VFX: GPU smoke plumes, selective half-res GlowLayer,
                          # crackling electric arcs (shield hit/discharge/spawn bubble/boss),
                          # shell tracer trails, impact bursts, ricochet sparks, tread marks
    arenaRenderer.ts      # Imperative renderer bound to GameEngine via scene.onBeforeRenderObservable
  components/
    GameScene.tsx         # Thin (~200-300 LOC) React shell: mounts <canvas>, boots GameEngine + ArenaRenderer,
                          # subscribes to throttled HUD snapshots, renders existing React HUD/UI components!
    ui/*                  # Existing React HUD, UpgradeMenu, SettingsMenu, TouchControls, MiniMap, LandscapePrompt, JoiningOverlay
```

---

## 4. Phased Implementation & Deployment Milestones

Every phase must pass `npm run lint` (0 errors, 0 warnings), `npm run build`, and `npx vitest run --maxWorkers=2`, commit cleanly to `feat/babylon-rapier2d`, push `origin feat/babylon-rapier2d`, and deploy testable builds to the main link!

### Phase 0 — Dependencies & Clean Baseline (`feat/babylon-rapier2d`)
- Install `@babylonjs/core` and `@dimforge/rapier2d-compat` (keep `flake.nix` / `package-lock.json` clean).
- Configure Vite manual chunks in `vite.config.ts` (`vendor-babylon`, `vendor-rapier2d`, `vendor-libp2p`) with `base: './'` preserved for IPFS.
- Verify tree-shaken `@babylonjs/core` + `@dimforge/rapier2d-compat` bundle sizes immediately (target: total `dist/` **< 3.5 MB**, down from `4.7 MB`!).

### Phase 1 — Headless Rapier2D Physics Core (`src/engine/physics2d.ts`)
- Implement `PhysicsWorld2D` wrapping `@dimforge/rapier2d-compat`:
  - Strict 2D XZ plane (`x, z`, rotation `yaw`) with fixed timestep (`1/60s`, clamped `dt <= 0.1s`) and `ccdEnabled(true)` on the local Dynamic tank body.
  - Tank driving physics matching our tuned traction ramp, brake-before-reverse, lateral track grip, `speedMultiplier`, `turnMultiplier` (heavier stock turn + size penalty + maneuverability upgrade), and ram impulse/knockback.
  - Synchronous wall chunk diffing (`syncWalls(walls)` adding/removing static `Cuboid` colliders cleanly when chunks stream or `wallDown` fires).
  - Kinematic colliders for nearby remote tanks (only within `REMOTE_COLLIDER_RANGE`) and AI/boss/polygon entities, using 32-bit `InteractionGroups` so Kinematic-vs-Static and Kinematic-vs-Kinematic pairs cost zero solver work.
  - Unified collision queries:
    - `castShellRay(fromX, fromZ, dirX, dirZ, dist, ownerFilter)` returning hit point, face normal `(nx, nz)` for wall ricochets, and target/wall id!
    - `verifyPeerMove(fromX, fromZ, toX, toZ, halfExtents)` (`castShape` against static walls only) & `verifyPeerHit(...)` for O(nearby) peer-witness collision confirmation.
- Write comprehensive headless Vitest tests in `src/engine/physics2d.test.ts` proving wall sliding, zero tunneling, synchronous wall removal, ricochet normals, ram collisions, and witness wall-clip detection.

### Phase 2 — Headless `GameEngine` (`src/engine/gameEngine.ts`)
- Extract the 60 Hz simulation & networking orchestration out of `GameScene.tsx` into a pure TypeScript `GameEngine` class (no React imports, no 76 `useRef` mirrors!):
  - Owns `PhysicsWorld2D`, fighters, shells (with wall ricochet & jitter), upgrades (Tank & Turret / Bullets, 30-rank cap, maxHp/regen, body damage, death rebuild reset), AI entities (with committee consensus + AI-vs-AI infighting), destructible walls & stash rooms, sandbox pen, wrecks, tread marks, spawn protection (15s, cleared on first shot), safe vicinity spawning (join + respawn), and `netClient` message dispatch.
  - Emits lightweight immutable `HudSnapshot`s on discrete events and at ≤10 Hz for smooth HUD bars (`hp`, `shield`, `cooldownEndsAt`, `scores`, `feed`, `notice`, `eco`, `netStatus`, `spawnProtectedSeconds`, `blips`).
- Write headless Vitest tests in `src/engine/gameEngine.test.ts` covering the full combat/upgrade/respawn/ricochet/AI-infighting loop.

### Phase 3 — Babylon.js 8 Studio Scene, Meshes & Reference Fidelity (`src/render/*`)
- **Pi `mc/Muse Ember 1.1` subagents** build the core modular Babylon renderers:
  - `babylonSetup.ts`: tree-shaken imports, `Engine` with WebGL2 + adaptive `setHardwareScalingLevel`, `Scene` with `useRightHandedSystem = true`, background `#f5f7fa` studio clear color, pause/resume on tab visibility hidden.
  - `studioScene.ts`: infinite tiled white studio grid floor (custom crisp shader matching `InfiniteGridHelper`), soft studio directional sun + `ShadowGenerator` (snapped to 1u around tank, PCF soft shadows), hemisphere fill light, orthographic elevated isometric camera rig (`CameraRig` parity with smooth aim-pan + `NaN` guards + `__tank2tankProject` / `__tank2tankCamera` diagnostic hooks).
  - `tankMeshes.ts`: clean toy-like rounded tank geometry (chamfered hull, rounded turret, smooth barrel with hollow muzzle, dark charcoal treads + animated road wheels/track shoes, spring recoil/squash/pitch/roll juice, floating billboard HP bar & name tag) + `ThinInstance` rendering for high-player-count scaling.
  - `mazeMeshes.ts` & `entityMeshes.ts`: `ThinInstance` rounded maze walls with soft contact shadows, wall fracture cracks, 4-walled destructible stash rooms + loot crates, sandbox pen, tiered geometric polygons (Triangle/Square/Pentagon/Alpha Crystal), bosses, and tumbling polygon/tank wrecks.
- **Targeted GPT 6.3 Astra pass #1 (Visual Fidelity & VFX Art Direction — keep tightly scoped to save usage!):**
  - Inspect `docs/reference/arena-view.jpg` and craft/polish `studioScene.ts`, `tankMeshes.ts`, `mazeMeshes.ts`, and `vfxManager.ts` so the arena looks crisp, bright, cohesive, and unmistakable next to the reference image — AND design tasteful, performant **VFX** that fit the minimalist studio aesthetic:
    - Soft stylized **smoke** puffs (muzzle puff, damaged-tank smoke trail, explosion smoke clouds via `GPUParticleSystem` / `ParticleSystem`).
    - Crisp **electricity / energy** effects (shield-absorption arc, shield-ram discharge burst, subtle spawn-protection shield shimmer, boss energy surges via selective half-res `GlowLayer` + animated `GreasedLine`/`Ribbon` arcs).
    - **Shell tracer trails**, ricochet wall sparks, and clean impact bursts.

### Phase 4 — Cut Over `GameScene.tsx`, Remove R3F/Three/Rapier3D & UI Polish
- Wire `src/components/GameScene.tsx` to mount a single `<canvas>` driven by `GameEngine` + `ArenaRenderer` beneath our existing React HUD (`Hud`, `UpgradeMenu`, `SettingsMenu`, `MiniMap`, `TouchControls`, `LandscapePrompt`, `JoiningOverlay`).
- **Targeted GPT 6.3 Astra pass #2 (Interface Polish & Gameplay Feel — concise & budgeted):**
  - Polish HUD/UI alignment, visual consistency with `docs/reference/arena-view.jpg`, touch responsiveness, and tank driving/aiming/firing feel (juice, recoil, camera pan, VFX timing).
- Remove unused legacy packages (`three`, `@types/three`, `@react-three/fiber`, `@react-three/drei`, `@react-three/rapier`, `@dimforge/rapier3d-compat`) and deleted R3F scene components; update legacy R3F source-string guards in `src/constants.test.ts` cleanly.
- Verify bundle size (`dist/` should drop significantly from 4.7 MB!).

### Phase 5 — Verification, Real Browser Checks & Deploy to Main Link
- Run full checks inside `nix develop`:
  - `npm run lint` (0 errors, 0 warnings)
  - `npm run build`
  - `npx vitest run --maxWorkers=2` (all tests green)
  - Run key Playwright smoke/visual checks (`tests/smoke.spec.ts`, `tests/arena-framing.spec.ts`, mobile viewport check) to confirm zero console errors, 60 FPS framing, crisp reference look, and working controls!
- Deploy testable builds from `feat/babylon-rapier2d` to the main test link:
  ```bash
  git push -u origin feat/babylon-rapier2d
  gh workflow run cdn-deploy.yml --ref feat/babylon-rapier2d -f deploy_to_main_link=true
  nix develop -c bash -c 'IPFS_GATEWAY=http://127.0.0.1:8181 ./scripts/pin.sh dist'
  ```
- Confirm `https://tank2tank-pc5.pages.dev/` serves the new `dist/index.html` JS bundle hash AND `https://skyloft.tailb6874b.ts.net:8451/bootstrap.json` matches the branch commit!
