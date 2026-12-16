# Tank2Tank — Final Gameplay Expansion Architecture & Lane Contracts

**Hard Ship Deadline:** **07:59 AM WET (`2026-12-16T07:59:00Z`)** — all features MUST be merged, tested, pushed to `origin/main`, and live on `https://tank2tank-pc5.pages.dev/` before 07:59 UTC.

## Core Principle: Zero Merge-Conflict Modularity
All 7 parallel Hyrulecastle Ember lanes run simultaneously against `origin/main`.
- Put **90% of your logic** in your lane's dedicated pure module (`src/lib/<feature>.ts`) + dedicated React/R3F component (`src/components/game/<Feature>.tsx` or `src/components/ui/<Feature>.tsx`).
- Keep edits to shared files (`src/components/GameScene.tsx`, `src/constants.ts`, `src/components/ui/Hud.tsx`, `src/components/ui/MiniMap.tsx`) **minimal, additive, and self-contained** (one clean mount/callback hook per feature).
- **ALWAYS work in BOTH Solo/Offline AND Online Multiplayer!** A player opening `https://tank2tank-pc5.pages.dev/` alone must immediately experience varied density regions, AI enemy tanks, bosses, destructible walls, live upgrades, pickups, and live-arena audio.
- **ALWAYS use existing wire types in `src/lib/protocol.ts`** (`RamMessage`, `EntityMessage`, `WallHitMessage`, `WallDownMessage`, `FxMessage`) — do NOT break wire back-compat.

## Target Playable Pillar Checklist
1. **L0 (`collision`) — Real Player-vs-Player Collision & Ram Damage:**
   - Remote player tanks in `RemoteTanks.tsx` get Rapier `type="kinematicPosition"` rigid bodies + cuboid colliders updated via `setNextKinematicTranslation`/`setNextKinematicRotation` from interpolated pose.
   - Pure `src/lib/ramCollision.ts`: speed-scaled ram damage curve (soft tap = bump only, hard impact = damage + knockback impulse + spark VFX + `hit` SFX), wired via existing `RamMessage` (`kind: 'ram'`, victim-authoritative, sender-bound, seq-deduped).
2. **L1 (`density-regions`) — Macro Regions with High & Low Wall Density:**
   - Pure `src/lib/mazeRegions.ts`: deterministic macro-scale `regionAtChunk(cx, cz)` / `worldRegionAt(x, z)` returning contrasting region types: `open-plaza` (sparse walls, wide combat/boss arenas), `standard` (balanced reference corridors), `dense-fortress` (high wall density, tight tactical chokes), `ruined-outpost` (clustered cover + destructible weak walls).
   - Preserves `SPAWN_CLEAR_RADIUS` and BFS navigability across chunk boundaries. Subtle floor/wall accent tint + HUD region name indicator.
3. **L2 (`ai-enemies`) — Autonomous AI Enemy Tanks & Shootable Resource Polygons:**
   - Pure `src/lib/aiEntities.ts` + R3F `src/components/game/AiTanks.tsx`: Scout/Chaser, Patrol Gunner, Heavy Turret AI tanks + glowing shootable resource polygons/crates (`EntityKind: 'ai' | 'polygon'`).
   - Real Rapier colliders + `Shells.tsx` targets, wall-aware steering, turret aiming, real enemy shells that damage players, floating HP bars, explosion VFX, point rewards, clean chunk respawning.
4. **L3 (`bosses`) — Giant Boss Tank Encounters:**
   - Pure `src/lib/bosses.ts` + `src/components/game/BossTank.tsx` + `src/components/ui/BossBar.tsx`: 2.2× scale Boss Tanks (Iron Juggernaut / Twin-Cannon Dreadnought / Siege Overlord) spawning in Open Plaza / landmark zones within reachable driving distance.
   - Telegraphed multi-phase attacks (spread volley, burst barrage, <50% HP enrage/shield), top-center `BossBar` HUD when nearby, radar boss marker/direction pointer, jackpot points + pickups on defeat.
5. **L4 (`upgrades-destruct`) — Live Arena Upgrades, Energy Shield & Destructible Walls:**
   - Pure `src/lib/upgrades.ts` + `src/components/ui/UpgradePanel.tsx`: live in-arena upgrades (`1`–`5` hotkeys + click/touch): Engine Speed, Fire Rate, Cannon Damage, Max HP + Repair, Energy Shield (absorbs damage, regens after combat delay, visible glowing ring).
   - Pure `src/lib/destructibleWalls.ts`: designated cracked/amber weak maze walls that take shell damage (`WallHitMessage`/`WallDownMessage`), show crack stages, shatter with VFX, drop collider so tanks can blast shortcuts, and award points.
6. **L5 (`world-polish-minimap`) — Minimap Radar, Pickups, Audio & Mobile Polish:**
   - `MiniMap.tsx`: distinct radar blips for AI enemies, Bosses (with off-radar edge pointer!), pickups, and subtle region density tinting.
   - `src/lib/pickups.ts` + `src/components/game/Pickups.tsx`: Repair Kit, Shield Cell, Rapid-Fire Overdrive, Point Crate drops collected by driving over them.
   - Note: Multi-shot fire SFX bug (`prev.cooldown === 0`) was fixed at `Hud.tsx` via `shouldPlayFireSfx`; add hit/pickup/upgrade/boss SFX triggers cleanly as features land.
   - Fix short-landscape (`844x390`) `JoiningOverlay` button clipping.
7. **L6 (`integration-qa`) — Continuous Cross-Lane Wiring & Playable QA:**
   - Verify all 6 pillars work **together** in `GameScene.tsx` with zero console/page errors, ≥55 FPS, clean `npm run build && npm run lint && npx vitest run`, and Playwright E2E in `tests/full-gameplay.spec.ts`.

## Fast Local Commands (Hyrulecastle)
Always run via `/home/yeshey/.t3/workflow-scripts/tank2tank-run-local.sh "<cmd>"`:
- Build + lint + unit: `/home/yeshey/.t3/workflow-scripts/tank2tank-run-local.sh "npm run build && npm run lint && npx vitest run"`
- Playwright E2E: `/home/yeshey/.t3/workflow-scripts/tank2tank-run-local.sh "npx playwright test tests/<spec>.spec.ts"`
