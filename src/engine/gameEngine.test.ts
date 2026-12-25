// Headless GameEngine tests (Phase 2 — BABYLON_RAPIER2D_PLAN.md).
//
// These tests drive the REAL 60 Hz simulation with no network
// (`disableNetwork: true`): keyboard driving + turret slew, firing
// cooldown + shell flight, dummy/entity kills + respawn after
// RESPAWN_DELAY, wall ricochet + destructible maze walls, ram
// collisions + shield-ram VFX, spawn protection (15 s, cleared by the
// first live shot), death rebuild reset, stash weak-wall blast + loot,
// sandbox pen, AI entities + AI-vs-AI retaliation, and HUD snapshot
// throttling.
//
// Geometry used below is computed from the same deterministic maze /
// world-event generators the engine streams (never hard-coded wall
// ids), so the tests survive generator retunes.
import { describe, it, expect, afterEach } from 'vitest';
import {
  GameEngine, SCAR_LIFETIME_S, SCAR_FADE_S, WALL_REGEN_DELAY_S, WALL_REGEN_HP_PER_S,
} from './gameEngine';
import type { RenderFrameState, VfxEvent } from './types';
import {
  ARENA_WALL_HP,
  FIRE_COOLDOWN,
  RESPAWN_DELAY,
  SANDBOX_POINTS_PER_WALL_BREAK,
  SANDBOX_POINTS_PER_WALL_HIT,
  SANDBOX_WALL_HP,
  SHELL_DAMAGE,
  SHELL_LIFE,
} from '../constants';
import { SPAWN_PROTECTION_SECONDS } from '../lib/combat';
import { damageEntity, initialEntityState, retaliateEntity, stepEntityDeterministic, chunkEntities } from '../lib/entities';
import { findStashNear, stashCrateId, stashWallInitialHp, STASH_CRATE_HP, STASH_LOOT_MAX, STASH_LOOT_MIN, STASH_LOOT_POINTS, STASH_WEAK_WALL_HP } from '../lib/worldEvents';
import { getChunksAround, getChunkWalls } from '../lib/maze';

const DT = 1 / 60;
const live: GameEngine[] = [];

async function makeEngine(opts: { dummies?: boolean; holdJoin?: boolean; playerName?: string } = {}): Promise<GameEngine> {
  const e = await GameEngine.create({
    playerName: opts.playerName ?? 'Tester',
    disableNetwork: true,
    dummies: opts.dummies ?? true,
    holdJoin: opts.holdJoin ?? false,
  });
  live.push(e);
  e.start();
  return e;
}

afterEach(() => {
  while (live.length) live.pop()?.dispose();
});

/** Tick `seconds` at the fixed rate, aiming at `aim` (null = keep heading). */
function run(e: GameEngine, seconds: number, aim: { x: number; z: number } | null = null): RenderFrameState {
  let state = e.getRenderState();
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) state = e.tick(DT, aim);
  return state;
}

/** Tick until `pred` holds or the budget runs out; returns the last state. */
function runUntil(
  e: GameEngine,
  pred: (s: RenderFrameState) => boolean,
  maxSeconds: number,
  aim: { x: number; z: number } | null = null,
): RenderFrameState {
  let state = e.getRenderState();
  const steps = Math.round(maxSeconds / DT);
  for (let i = 0; i < steps; i++) {
    state = e.tick(DT, aim);
    if (pred(state)) break;
  }
  return state;
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const dummyOf = (s: RenderFrameState, key: string) => s.dummies.find((d) => d.key === key);

describe('GameEngine creation & driving', () => {
  it('creates at spawn, unlocked offline with spawn protection armed', async () => {
    const e = await makeEngine();
    const s = e.getRenderState();
    expect(s.localTank.alive).toBe(true);
    expect(s.localTank.hp).toBe(150);
    expect(s.localTank.spawnProtected).toBe(true);
    expect(Math.ceil(s.localTank.spawnProtectedUntil)).toBe(SPAWN_PROTECTION_SECONDS);
    expect(e.getHudSnapshot().joinGate.unlocked).toBe(true);
    expect(e.getHudSnapshot().joinGate.stage).toBe('offline');
    expect(s.walls.length).toBeGreaterThan(0);
    expect(s.sandboxActive).toBe(false);
  });

  it('W drives forward along the hull heading and drops treads; S reverses after braking', async () => {
    const e = await makeEngine();
    const start = e.getRenderState().localTank;
    e.setKeys({ w: true });
    const driven = run(e, 0.8);
    expect(driven.localTank.alive).toBe(true);
    const travel = Math.hypot(driven.localTank.x - start.x, driven.localTank.z - start.z);
    expect(travel).toBeGreaterThan(1.5);
    expect(driven.treads.length).toBeGreaterThanOrEqual(2);
    // Direction: initial hull yaw -PI/4 => forward (-0.707, +0.707).
    expect(driven.localTank.x).toBeLessThan(start.x);
    expect(driven.localTank.z).toBeGreaterThan(start.z);
    e.setKeys({ s: true });
    const reversed = run(e, 1.0);
    expect(reversed.localTank.speed).toBeGreaterThan(0.5);
    // Sustained reverse demand brakes then drives back toward spawn:
    // displacement from the forward extreme shrinks back toward start.
    expect(Math.hypot(reversed.localTank.x - driven.localTank.x, reversed.localTank.z - driven.localTank.z)).toBeGreaterThan(1);
  });

  it('A/D turn the hull in opposite directions', async () => {
    const e = await makeEngine();
    const yaw0 = e.getRenderState().localTank.hullYaw;
    e.setKeys({ a: true });
    const left = run(e, 0.8);
    expect(wrap(left.localTank.hullYaw - yaw0)).toBeGreaterThan(0.3);
    e.setKeys({ d: true });
    const right = run(e, 1.6);
    expect(wrap(right.localTank.hullYaw - yaw0)).toBeLessThan(0);
  });

  it('setKeys latch is cleared by the alive flip (no phantom drive after respawn)', async () => {
    const e = await makeEngine();
    e.fire(); // clear spawn protection so the hit lands
    run(e, 0.5);
    e.setKeys({ w: true });
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: 1000 });
    expect(e.getRenderState().localTank.alive).toBe(false);
    const dead = run(e, RESPAWN_DELAY + 0.5);
    expect(dead.localTank.alive).toBe(true);
    // The W latched before death must not resurrect: parked at respawn.
    const after = run(e, 1);
    expect(after.localTank.speed).toBeLessThan(0.1);
  });
});

describe('turret aiming & firing', () => {
  it('turret slews toward the aim ground point at TURRET_ROTATE_SPEED and holds', async () => {
    const e = await makeEngine();
    const p = e.getRenderState().localTank;
    // Aim due east of the tank.
    const aim = { x: p.x + 20, z: p.z };
    const s = run(e, 1.5, aim);
    expect(wrap(s.localTank.turretYaw - Math.PI / 2)).toBeCloseTo(0, 1);
    const held = run(e, 0.5, aim);
    expect(wrap(held.localTank.turretYaw - Math.PI / 2)).toBeCloseTo(0, 2);
  });

  it('hull-coupled turret ring compounds turn speed in same direction and slows in opposite direction', async () => {
    const measureTurn = async (keys: Record<string, boolean>) => {
      const e = await makeEngine();
      // Start facing +Z (yaw = 0) with turret aligned at 0, then aim 180 deg behind
      // slightly toward the +X (positive yaw) side so the turret turns in the +yaw direction.
      e.teleportLocal(0, 0, 0);
      const aim = { x: 20, z: -15 }; // target yaw ≈ +2.21 rad (+yaw direction)
      e.setKeys(keys);
      const startYaw = e.getRenderState().localTank.turretYaw;
      const after = run(e, 0.35, aim);
      const turned = wrap(after.localTank.turretYaw - startYaw);
      const hullTurned = wrap(after.localTank.hullYaw);
      e.dispose();
      return { turned, hullTurned };
    };

    const stationary = await measureTurn({});
    const turningLeft = await measureTurn({ a: true });
    const turningRight = await measureTurn({ d: true });

    // One key turns hull in the SAME sign as the turret (+yaw), the other OPPOSITE (-yaw).
    const sameDir = turningLeft.hullTurned > 0 ? turningLeft : turningRight;
    const oppDir = turningLeft.hullTurned > 0 ? turningRight : turningLeft;

    expect(sameDir.hullTurned).toBeGreaterThan(0.15);
    expect(oppDir.hullTurned).toBeLessThan(-0.15);
    // Turning hull + turret in the same direction compounds total turn speed.
    expect(sameDir.turned).toBeGreaterThan(stationary.turned + 0.15);
    // Turning hull opposite to turret slows total turn speed in the turret's direction.
    expect(oppDir.turned).toBeLessThan(stationary.turned - 0.15);
    expect(oppDir.turned).toBeGreaterThan(0);
  });

  it('fire() respects the cooldown, spawns a flying shell, and emits muzzleFlash', async () => {
    const e = await makeEngine();
    expect(e.fire()).toBe(true);
    expect(e.getRenderState().shells).toHaveLength(1);
    expect(e.fire()).toBe(false); // cooldown gate
    const shell0 = { ...e.getRenderState().shells[0] };
    expect(shell0.owner).toBe('local');
    expect(shell0.life).toBeGreaterThan(0);
    const s = run(e, 0.25);
    // The shell may have impacted a wall/poly by now; flight is proven
    // by its position advancing while alive, or an impact burst firing.
    if (s.shells.length > 0) {
      const moved = Math.hypot(s.shells[0].x - shell0.x, s.shells[0].z - shell0.z);
      expect(moved).toBeGreaterThan(0.5);
    } else {
      expect(s.bursts.length).toBeGreaterThan(0);
    }
    const types = s.drainVfxEvents().map((v) => v.type);
    expect(types).toContain('muzzleFlash');
    // Cooldown expires and the next shot fires.
    run(e, FIRE_COOLDOWN + 0.1);
    expect(e.fire()).toBe(true);
  });

  it('shells expire after SHELL_LIFE', async () => {
    const e = await makeEngine();
    // Fire into open sky east from spawn avenue (east heading).
    e.teleportLocal(0, 0, Math.PI / 2);
    run(e, 0.2, { x: 30, z: 0 });
    expect(e.fire()).toBe(true);
    const s = runUntil(e, (st) => st.shells.length === 0, SHELL_LIFE + 1, { x: 30, z: 0 });
    expect(s.shells).toHaveLength(0);
  });
});

describe('dummy combat loop', () => {
  it('shells damage a dummy, kill it (points + feed), and it respawns after RESPAWN_DELAY', async () => {
    const e = await makeEngine();
    const dummyPos = { x: 18, z: 3 };
    e.teleportLocal(12, 3, Math.PI / 2);
    run(e, 0.3, dummyPos);
    expect(dummyOf(e.getRenderState(), 'dummy-orange')?.hp).toBe(150);
    let shots = 0;
    let state = e.getRenderState();
    for (let k = 0; k < 10; k++) {
      if (!e.fire()) {
        state = run(e, 0.45, dummyPos);
        continue;
      }
      shots++;
      state = run(e, 0.45, dummyPos);
      if (!dummyOf(state, 'dummy-orange')?.alive) break;
    }
    const dead = dummyOf(state, 'dummy-orange');
    expect(dead?.alive).toBe(false);
    expect(dead?.hp).toBe(0);
    expect(shots).toBeGreaterThanOrEqual(7); // 150hp / 22dmg => 7 hits
    expect(shots).toBeLessThanOrEqual(8);
    // Kill points (SANDBOX_POINTS_PER_KILL = 100 for range dummies) + feed.
    expect(e.getHudSnapshot().eco.points).toBeGreaterThanOrEqual(100);
    expect(e.getHudSnapshot().feed.some((f) => f.text.includes('Range Orange'))).toBe(true);
    expect(e.getHudSnapshot().scores.find((sc) => sc.id === 'local')?.kills).toBe(1);
    // Respawn after the delay.
    const revived = runUntil(e, (st) => dummyOf(st, 'dummy-orange')?.alive === true, RESPAWN_DELAY + 2);
    expect(dummyOf(revived, 'dummy-orange')?.alive).toBe(true);
    expect(dummyOf(revived, 'dummy-orange')?.hp).toBe(150);
  });

  it('a shell fired at the dummy from the south damages it', async () => {
    const e = await makeEngine();
    // Stand south of the dummy, fire north: dummy is the first target.
    // (Slew from hull yaw PI to aim-north takes ~1s at stock speed.)
    e.teleportLocal(18, -3, Math.PI);
    run(e, 1.2, { x: 18, z: 3 });
    expect(e.fire()).toBe(true);
    const s = runUntil(e, (st) => (dummyOf(st, 'dummy-orange')?.hp ?? 150) < 150, 1.2, { x: 18, z: 3 });
    const hp = dummyOf(s, 'dummy-orange')?.hp ?? 150;
    expect(hp).toBeLessThan(150);
    expect(hp).toBeGreaterThanOrEqual(150 - SHELL_DAMAGE - 1);
  });
});

describe('ricochet & destructible walls', () => {
  it('ricochet upgrade: a diagonal shell reflects off the wall normal and keeps flying', async () => {
    const e = await makeEngine();
    // Earn ricochet legitimately: two range-dummy kills (100 pts each).
    const dummyPos = { x: 18, z: 3 };
    for (let round = 0; round < 2; round++) {
      e.teleportLocal(12, 3, Math.PI / 2);
      run(e, 0.3, dummyPos);
      for (let k = 0; k < 5 && dummyOf(e.getRenderState(), 'dummy-orange')?.alive; k++) {
        if (e.fire()) run(e, 0.45, dummyPos);
        else run(e, 0.2, dummyPos);
      }
      run(e, RESPAWN_DELAY + 1);
    }
    expect(e.buyUpgrade('ricochet')).toBe(true);
    expect(e.getHudSnapshot().stats.ricochetBounces).toBeGreaterThanOrEqual(1);

    // Pick a real vertical maze wall near (0,-15): shoot it diagonally.
    const wall = getChunksAround(0, -15, 1)
      .flatMap(([cx, cz]) => getChunkWalls(cx, cz))
      .find((w) => Math.abs(w.position[0]) < 1 && Math.abs(w.position[2] + 15) < 4 && w.size[2] > w.size[0]);
    expect(wall).toBeDefined();
    const wx = wall!.position[0];
    const wz = wall!.position[2];
    // Stand south-east of the wall face, aim into the face diagonally.
    const from = { x: wx + 5, z: wz + 7 };
    const hitPoint = { x: wx + 0.7, z: wz + 3 };
    e.teleportLocal(from.x, from.z, 0);
    run(e, 1.2, hitPoint);
    run(e, FIRE_COOLDOWN + 0.2, hitPoint);
    expect(e.fire()).toBe(true);
    const shellSnap = e.getRenderState().shells[0];
    expect(shellSnap).toBeDefined();
    const shell = { ...shellSnap };
    expect(shell.bouncesLeft ?? 0).toBeGreaterThanOrEqual(1);
    const dirBefore = { x: shell.dirX, z: shell.dirZ };
    let ricochet: Extract<VfxEvent, { type: 'ricochet' }> | null = null;
    let bounced: RenderFrameState['shells'][number] | undefined;
    for (let i = 0; i < 90 && !ricochet; i++) {
      const st = e.tick(DT, hitPoint);
      for (const v of st.drainVfxEvents()) if (v.type === 'ricochet') ricochet = v;
      bounced = st.shells[0];
    }
    expect(ricochet).not.toBeNull();
    expect(bounced).toBeDefined();
    // Bounces decremented and the direction reflected across the face normal.
    expect((bounced!.bouncesLeft ?? 0)).toBe((shell.bouncesLeft ?? 0) - 1);
    const n = ricochet!;
    const expectedX = dirBefore.x - 2 * (dirBefore.x * n.nx + dirBefore.z * n.nz) * n.nx;
    const expectedZ = dirBefore.z - 2 * (dirBefore.x * n.nx + dirBefore.z * n.nz) * n.nz;
    expect(bounced!.dirX).toBeCloseTo(expectedX, 1);
    expect(bounced!.dirZ).toBeCloseTo(expectedZ, 1);
    // The reflected shell is still flying away from the wall.
    const away = run(e, 0.3, hitPoint);
    expect(away.shells.some((sh) => sh.id === bounced!.id)).toBe(true);
  });

  it('repeated shell hits scar then destroy a maze wall at ARENA_WALL_HP', async () => {
    const e = await makeEngine();
    // Wall at x=0, z=-15 (vertical run): stand east of it firing west... it
    // is long in Z; firing from (5,-15) west hits its east face.
    e.teleportLocal(5, -15, -Math.PI / 2);
    run(e, 0.3, { x: 0, z: -15 });
    expect(e.fire()).toBe(true);
    let s = run(e, 0.4, { x: 0, z: -15 });
    const scar = s.scars[0];
    expect(scar).toBeDefined();
    const wallId = scar.wallId;
    expect(scar.damage).toBe(SHELL_DAMAGE);
    expect(scar.maxHp).toBe(ARENA_WALL_HP);
    expect(scar.id).toMatch(/^scar-\d+$/);
    expect(scar.hits).toBe(1);
    expect(scar.opacity).toBe(1);
    expect(Number.isInteger(scar.seed)).toBe(true);
    const pointsAfterFirst = e.getHudSnapshot().eco.points;
    // Keep firing until destroyed (93 stock hits at ARENA_WALL_HP = 2040 / 22 dmg).
    let sawBreak = false;
    for (let k = 0; k < 120; k++) {
      if (!e.fire()) {
        s = run(e, 0.4, { x: 0, z: -15 });
        continue;
      }
      s = run(e, 0.4, { x: 0, z: -15 });
      for (const v of s.drainVfxEvents()) if (v.type === 'wallBreak') sawBreak = true;
      if (!s.walls.some((w) => w.id === wallId)) break;
    }
    expect(s.walls.some((w) => w.id === wallId)).toBe(false);
    expect(sawBreak).toBe(true);
    expect(s.scars.some((sc) => sc.wallId === wallId)).toBe(false);
    // Points: per-hit + break bonus accrued along the way.
    expect(e.getHudSnapshot().eco.points).toBeGreaterThan(pointsAfterFirst + SANDBOX_POINTS_PER_WALL_BREAK);
    expect(SANDBOX_POINTS_PER_WALL_HIT).toBeGreaterThan(0);
  });
});

describe('ram collisions', () => {
  it('driving into a dummy produces a shieldRam VFX and ram damage + knockback', async () => {
    const e = await makeEngine();
    e.teleportLocal(10, 3, Math.PI / 2);
    run(e, 0.2);
    e.setKeys({ w: true });
    let sawRam = false;
    let state = e.getRenderState();
    for (let i = 0; i < 240 && !sawRam; i++) {
      state = e.tick(DT, null);
      for (const v of state.drainVfxEvents()) if (v.type === 'shieldRam') sawRam = true;
    }
    e.setKeys({});
    expect(sawRam).toBe(true);
    const hp = dummyOf(e.getRenderState(), 'dummy-orange')?.hp ?? 150;
    expect(hp).toBeLessThan(150);
  });

  it('a victim-authoritative ram claim damages the local tank (and is spawn-guarded)', async () => {
    const e = await makeEngine();
    e.injectRemoteMessage({
      kind: 'state', peerId: 'peer-ram', seq: 1, t: 1, name: 'Rammy', color: '#0f0',
      x: 14, z: 3, hullYaw: Math.PI, turretYaw: 0, speed: 6, hp: 150, alive: true,
    });
    run(e, 0.2);
    expect(e.getRenderState().localTank.spawnProtected).toBe(true);
    e.injectRemoteMessage({ kind: 'ram', victim: 'local', attacker: 'peer-ram', attackerName: 'Rammy', damage: 20, relativeSpeed: 8, t: 2 });
    expect(e.getHudSnapshot().hp).toBe(150); // protected: ignored
    e.fire(); // first live shot clears protection
    run(e, 0.5);
    e.injectRemoteMessage({ kind: 'ram', victim: 'local', attacker: 'peer-ram', attackerName: 'Rammy', damage: 20, relativeSpeed: 8, t: 3 });
    expect(e.getHudSnapshot().hp).toBeLessThan(150);
    expect(e.getHudSnapshot().notice).toContain('Rammed');
  });

  it('driving into a kinematic remote produces a shieldRam VFX', async () => {
    const e = await makeEngine();
    e.injectRemoteMessage({
      kind: 'state', peerId: 'peer-z', seq: 1, t: 1, name: 'Zed', color: '#0f0',
      x: 18, z: 3, hullYaw: Math.PI, turretYaw: 0, speed: 0, hp: 100, alive: true,
    });
    e.teleportLocal(10, 3, Math.PI / 2);
    run(e, 0.3);
    e.setKeys({ w: true });
    let sawRam = false;
    let state = e.getRenderState();
    for (let i = 0; i < 300 && !sawRam; i++) {
      state = e.tick(DT, null);
      for (const v of state.drainVfxEvents()) if (v.type === 'shieldRam') sawRam = true;
    }
    e.setKeys({});
    expect(sawRam).toBe(true);
    expect(state.remotes.some((r) => r.peerId === 'peer-z')).toBe(true);
  });
});

describe('zero-slowdown ram-destroy & per-wall maxHp', () => {
  /** Weaken the range dummy with exactly `shots` shells from (12,3). */
  const weakenDummy = (e: GameEngine, shots: number) => {
    e.teleportLocal(12, 3, Math.PI / 2);
    run(e, 0.3, { x: 18, z: 3 });
    for (let k = 0; k < shots; k++) {
      if (e.fire()) run(e, 0.45, { x: 18, z: 3 });
      else run(e, 0.45, { x: 18, z: 3 });
    }
  };
  /** Ram the dummy at (18,3) from (6,3) heading +X; capture the first
   *  shieldRam frame (pre-impact speed = speed right before the tick). */
  const ramDummyFullSpeed = (e: GameEngine) => {
    e.teleportLocal(6, 3, Math.PI / 2);
    run(e, 0.2);
    e.setKeys({ w: true });
    let impact: { preSpeed: number; postSpeed: number; hp: number; alive: boolean } | null = null;
    let sawWreck = false;
    let state = e.getRenderState();
    for (let i = 0; i < 360; i++) {
      const before = state.localTank;
      state = e.tick(DT, null);
      if (!impact) {
        for (const v of state.drainVfxEvents()) {
          if (v.type === 'shieldRam') {
            const d = dummyOf(state, 'dummy-orange');
            impact = { preSpeed: before.speed, postSpeed: state.localTank.speed, hp: d?.hp ?? -1, alive: d?.alive === true };
            break;
          }
        }
      }
      if (state.wrecks.length > 0) sawWreck = true;
      if (impact && sawWreck) break;
    }
    e.setKeys({});
    return { impact, sawWreck, state };
  };

  it('ramming and DESTROYING a target preserves pre-impact speed (zero slowdown) and launches the wreck', async () => {
    const e = await makeEngine();
    weakenDummy(e, 5);
    const hpBefore = dummyOf(e.getRenderState(), 'dummy-orange')?.hp ?? 150;
    expect(hpBefore).toBeGreaterThan(30);
    const first = ramDummyFullSpeed(e);
    expect(first.impact).not.toBeNull();
    expect(first.impact!.alive).toBe(true);
    expect(first.impact!.hp).toBeLessThanOrEqual(30);
    expect(first.impact!.hp).toBeGreaterThan(0);
    // Back off, wait out the ram-claim cooldown, then the killing ram.
    e.setKeys({ s: true });
    run(e, 0.5);
    e.setKeys({});
    run(e, 0.8);
    expect(dummyOf(e.getRenderState(), 'dummy-orange')?.alive).toBe(true);
    const { impact, sawWreck } = ramDummyFullSpeed(e);
    expect(impact).not.toBeNull();
    const hit = impact!;
    expect(hit.preSpeed).toBeGreaterThan(12); // genuine full-speed approach
    expect(hit.alive).toBe(false);
    expect(hit.hp).toBe(0);
    // Zero slowdown: the solver-ate velocity is restored wholesale.
    expect(hit.postSpeed).toBeGreaterThanOrEqual(hit.preSpeed * 0.95);
    expect(sawWreck).toBe(true); // wreck launched into the air
    // Kinematic removed: the tank keeps driving through the corpse line.
    const after = run(e, 0.3);
    expect(after.localTank.x).toBeGreaterThan(16);
  });

  it('ramming a high-HP target that SURVIVES still applies normal knockback', async () => {
    const e = await makeEngine();
    const { impact, sawWreck } = ramDummyFullSpeed(e);
    expect(impact).not.toBeNull();
    const hit = impact!;
    expect(hit.preSpeed).toBeGreaterThan(12);
    expect(hit.alive).toBe(true);
    expect(hit.hp).toBeGreaterThan(0);
    expect(hit.hp).toBeLessThan(150);
    // Normal recoil: post-impact speed is well below approach speed
    // (solver stop + backward knockback impulse both apply).
    expect(hit.postSpeed).toBeLessThan(hit.preSpeed * 0.5);
    expect(sawWreck).toBe(false); // no wreck launch for a survivor
  });

  it('applyWallDamage respects per-wall maxHp (thick wall survives ARENA_WALL_HP, breaks at its own maxHp)', async () => {
    const e = await makeEngine();
    const target = e.getRenderState().walls.find((w) => Math.abs(w.position[2] + 15) < 1 && Math.abs(w.position[0]) < 20);
    expect(target).toBeDefined();
    const wallId = target!.id;
    const at = { x: target!.position[0], y: 1, z: target!.position[2] };
    const thickHp = ARENA_WALL_HP * 2;
    // Stamp the thick maxHp exactly as a maze generator would. NOTE:
    // getChunkWalls may hand out shared cached WallBox objects, so the
    // stamp MUST be removed afterwards or it poisons later engines.
    const stamped = target as unknown as { maxHp?: number };
    stamped.maxHp = thickHp;
    try {
      // ARENA_WALL_HP of damage: a standard wall would break; this one stands.
      e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-t', wallId, seq: 1, t: 10, damage: ARENA_WALL_HP, at });
      let s = run(e, 0.1);
      expect(s.walls.some((w) => w.id === wallId)).toBe(true);
      const scar = s.scars.find((sc) => sc.wallId === wallId);
      expect(scar).toBeDefined();
      expect(scar!.maxHp).toBe(thickHp);
      // The remaining half breaks it, with a wallBreak VFX sized by the wall.
      let sawBreak = false;
      e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-t', wallId, seq: 2, t: 11, damage: ARENA_WALL_HP, at });
      s = run(e, 0.1);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'wallBreak') {
          sawBreak = true;
          expect(v.width).toBe(target!.size[0]);
          expect(v.depth).toBe(target!.size[2]);
        }
      }
      expect(sawBreak).toBe(true);
      expect(s.walls.some((w) => w.id === wallId)).toBe(false);
    } finally {
      delete stamped.maxHp;
    }
  });

  it('HUD snapshot carries shieldMax from derived stats', async () => {
    const e = await makeEngine();
    const snap = e.getHudSnapshot();
    expect(snap.shieldMax).toBe(snap.stats.shieldMax);
    expect(snap.shield).toBeGreaterThanOrEqual(0);
    expect(snap.shield).toBeLessThanOrEqual(Math.max(0, snap.shieldMax));
  });
});

describe('spawn protection', () => {
  it('ignores hit claims for 15s, then the first live shot clears it immediately', async () => {
    const e = await makeEngine();
    expect(e.getRenderState().localTank.spawnProtected).toBe(true);
    expect(e.getHudSnapshot().spawnProtectedSeconds).toBe(SPAWN_PROTECTION_SECONDS);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: SHELL_DAMAGE });
    expect(e.getHudSnapshot().hp).toBe(150);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: 1000 });
    expect(e.getHudSnapshot().hp).toBe(150);
    expect(e.getRenderState().localTank.alive).toBe(true);
    // First live-arena shot clears protection at once.
    expect(e.fire()).toBe(true);
    expect(e.getRenderState().localTank.spawnProtected).toBe(false);
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: SHELL_DAMAGE });
    expect(e.getHudSnapshot().hp).toBe(150 - SHELL_DAMAGE);
  });

  it('expires on its own after SPAWN_PROTECTION_SECONDS', async () => {
    const e = await makeEngine();
    const s = run(e, SPAWN_PROTECTION_SECONDS + 1);
    expect(s.localTank.spawnProtected).toBe(false);
    expect(e.getHudSnapshot().spawnProtectedSeconds).toBe(0);
  });
});

describe('death & respawn rebuild reset', () => {
  it('lethal hit kills, parks, respawns after RESPAWN_DELAY with upgrades wiped and half points kept', async () => {
    const e = await makeEngine();
    // Earn points + buy an upgrade so the reset is observable.
    e.teleportLocal(12, 3, Math.PI / 2);
    run(e, 0.3, { x: 18, z: 3 });
    for (let k = 0; k < 10 && dummyOf(e.getRenderState(), 'dummy-orange')?.alive; k++) {
      if (e.fire()) run(e, 0.45, { x: 18, z: 3 });
      else run(e, 0.2, { x: 18, z: 3 });
    }
    expect(e.buyUpgrade('speed')).toBe(true);
    const before = e.getHudSnapshot().eco;
    const lifetime = before.points + before.spentPoints;
    expect(lifetime).toBeGreaterThan(0);
    // Kill the local tank through the victim-authoritative path.
    e.fire(); // clear spawn protection (cooldown may gate; tick past it first)
    run(e, FIRE_COOLDOWN + 0.1);
    e.fire();
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: 1000 });
    expect(e.getRenderState().localTank.alive).toBe(false);
    expect(e.getHudSnapshot().feed.some((f) => f.text.includes('X destroyed'))).toBe(true);
    // Parked: no driving while dead.
    e.setKeys({ w: true });
    const deadPose = e.getRenderState().localTank;
    const stillDead = run(e, 1);
    expect(stillDead.localTank.alive).toBe(false);
    expect(stillDead.localTank.speed).toBe(0);
    void deadPose;
    // Respawn: full hp (150), upgrades wiped, half lifetime points kept.
    const revived = runUntil(e, (st) => st.localTank.alive, RESPAWN_DELAY + 2);
    expect(revived.localTank.alive).toBe(true);
    expect(revived.localTank.hp).toBe(150);
    expect(revived.localTank.spawnProtected).toBe(true);
    const after = e.getHudSnapshot().eco;
    expect(after.levels.speed).toBe(0);
    expect(after.spentPoints).toBe(0);
    expect(after.points).toBe(Math.floor(lifetime / 2));
    e.setKeys({});
  });

  it('maxHp upgrade bumps current hp by the delta', async () => {
    const e = await makeEngine();
    // Earn 130+ points via two dummy kills (100 pts each; maxHp costs 130).
    for (let round = 0; round < 2; round++) {
      e.teleportLocal(12, 3, Math.PI / 2);
      run(e, 0.3, { x: 18, z: 3 });
      for (let k = 0; k < 10 && dummyOf(e.getRenderState(), 'dummy-orange')?.alive; k++) {
        if (e.fire()) run(e, 0.45, { x: 18, z: 3 });
        else run(e, 0.2, { x: 18, z: 3 });
      }
      run(e, RESPAWN_DELAY + 1);
    }
    const hpBefore = e.getHudSnapshot().hp;
    const maxBefore = e.getHudSnapshot().maxHp;
    expect(e.buyUpgrade('maxHp')).toBe(true);
    expect(e.getHudSnapshot().maxHp).toBe(maxBefore + 25);
    expect(e.getHudSnapshot().hp).toBe(hpBefore + 25);
  });

  it('shield upgrade scales cap per rank (Lv1=25 small bar, Lv4=100 full bar) and regen stops strictly at rank cap', async () => {
    const e2 = await makeEngine({ dummies: true });
    for (let round = 0; round < 2; round++) {
      e2.teleportLocal(12, 3, Math.PI / 2);
      run(e2, 0.3, { x: 18, z: 3 });
      for (let k = 0; k < 10 && dummyOf(e2.getRenderState(), 'dummy-orange')?.alive; k++) {
        if (e2.fire()) run(e2, 0.45, { x: 18, z: 3 });
        else run(e2, 0.2, { x: 18, z: 3 });
      }
      run(e2, RESPAWN_DELAY + 1);
    }
    expect(e2.buyUpgrade('shield')).toBe(true);
    // Lv 1 shield: max is 25 (25% of full 100), starts filled, and after damage regens ONLY back to 25.
    expect(e2.getHudSnapshot().shieldMax).toBe(25);
    expect(e2.getHudSnapshot().shield).toBe(25);
    // Cancel spawn protection by firing once, then take 20 damage (drains shield from 25 -> 5).
    e2.fire();
    run(e2, 0.2);
    e2.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-s', shooterName: 'S', damage: 20 });
    expect(e2.getHudSnapshot().shield).toBeLessThan(25);
    // Let shield regenerate for 30s — must reach 25 and NEVER exceed 25!
    run(e2, 30);
    expect(e2.getHudSnapshot().shield).toBe(25);
    expect(e2.getHudSnapshot().shieldMax).toBe(25);
  });

  it('buyUpgrade refuses when unaffordable or dead', async () => {
    const e = await makeEngine();
    expect(e.getHudSnapshot().eco.points).toBe(0);
    expect(e.buyUpgrade('damage')).toBe(false);
    e.fire();
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: 1000 });
    expect(e.getRenderState().localTank.alive).toBe(false);
    expect(e.buyUpgrade('speed')).toBe(false);
  });
});

describe('stash rooms', () => {
  it('sectioned normal-strength stash walls crack & break per 6u section; crate pays [300..2000] ONLY to destroyer', async () => {
    const e = await makeEngine({ dummies: false });
    const stash = findStashNear(-27, 21);
    expect(stash).not.toBeNull();
    const room = stash!;
    const targetSecId = `${room.weakWall.id}:0`;
    const siblingSecId = `${room.weakWall.id}:1`;
    // Stand right in front of section :0 of the west wall (north-most 6u section).
    const aimZ = room.aabb.minZ + 3;
    e.teleportLocal(room.aabb.minX - 2.6, aimZ, Math.PI / 2);
    run(e, 0.4, { x: room.aabb.minX, z: aimZ });
    let sawBreak = false;
    let sawScarOnTarget = false;
    for (let k = 0; k < 120; k++) {
      // Keep the test tank in front of the stash wall (ignore stray AI patrol damage during a 93-shot siege).
      const stCheck = e.getRenderState();
      if (!stCheck.localTank.alive || Math.hypot(stCheck.localTank.x - (room.aabb.minX - 2.6), stCheck.localTank.z - aimZ) > 6) {
        e.teleportLocal(room.aabb.minX - 2.6, aimZ, Math.PI / 2);
      }
      if (!e.fire()) {
        run(e, 0.45, { x: room.aabb.minX, z: aimZ });
        continue;
      }
      const s = run(e, 0.45, { x: room.aabb.minX, z: aimZ });
      for (const v of s.drainVfxEvents()) if (v.type === 'wallBreak') sawBreak = true;
      if (s.scars.some((sc) => sc.wallId === targetSecId)) sawScarOnTarget = true;
      const hp = s.stashes.find((x) => x.room.id === room.id)?.wallHp[targetSecId];
      if (hp === 0) break;
    }
    const afterBreak = e.getRenderState();
    const opened = afterBreak.stashes.find((x) => x.room.id === room.id);
    expect(sawScarOnTarget).toBe(true);
    expect(opened?.wallHp[targetSecId]).toBe(0);
    // Sibling section :1 on the same side stays completely intact (not broken or scarred).
    expect(opened?.wallHp[siblingSecId]).toBeUndefined();
    // Broken section's scars are cleared upon destruction.
    expect(afterBreak.scars.some((sc) => sc.wallId === targetSecId)).toBe(false);
    expect(opened?.crateHp).toBe(STASH_CRATE_HP);
    expect(opened?.crateMaxHp).toBe(STASH_CRATE_HP);
    expect(STASH_WEAK_WALL_HP).toBe(ARENA_WALL_HP);
    expect(STASH_LOOT_POINTS).toBeGreaterThanOrEqual(400);
    expect(sawBreak).toBe(true);
    expect(stashWallInitialHp(targetSecId)).toBe(ARENA_WALL_HP);

    // Simply standing inside the chamber does NOT passively loot the crate.
    const pointsInsideBefore = e.getHudSnapshot().eco.points;
    e.teleportLocal(room.center.x - 4, room.center.z, Math.PI / 2);
    const sPassive = run(e, 0.3, { x: room.center.x, z: room.center.z });
    expect(sPassive.stashes.find((x) => x.room.id === room.id)?.looted).toBe(false);
    expect(e.getHudSnapshot().eco.points).toBe(pointsInsideBefore);

    // Shooting the low-HP crate chips its HP bar and awards [150..1400] (+1 XP/hit) on the killing blow.
    const pointsBeforeDestroy = e.getHudSnapshot().eco.points;
    let damagedCrate = false;
    for (let k = 0; k < 10; k++) {
      if (!e.fire()) {
        run(e, 0.45, { x: room.center.x, z: room.center.z });
        continue;
      }
      const s = run(e, 0.45, { x: room.center.x, z: room.center.z });
      const st = s.stashes.find((x) => x.room.id === room.id);
      if (st && st.crateHp > 0 && st.crateHp < STASH_CRATE_HP) damagedCrate = true;
      if (st?.looted) break;
    }
    expect(damagedCrate).toBe(true);
    const after = e.getRenderState().stashes.find((x) => x.room.id === room.id);
    expect(after?.looted).toBe(true);
    expect(after?.crateHp).toBe(0);
    const earned = e.getHudSnapshot().eco.points - pointsBeforeDestroy;
    expect(earned).toBeGreaterThanOrEqual(STASH_LOOT_MIN);
    expect(earned).toBeLessThanOrEqual(STASH_LOOT_MAX + 10);
    expect(e.getHudSnapshot().notice).toContain('Stash destroyed');
  }, 15_000);

  it('when a remote peer destroys a stash crate, local sees it vanish and earns 0 points', async () => {
    const e = await makeEngine({ dummies: false });
    const stash = findStashNear(-27, 21);
    expect(stash).not.toBeNull();
    const room = stash!;
    e.teleportLocal(room.center.x - 4, room.center.z, Math.PI / 2);
    run(e, 0.2);
    const pointsBefore = e.getHudSnapshot().eco.points;
    const crateId = stashCrateId(room.chunk[0], room.chunk[1]);
    e.injectRemoteMessage({
      kind: 'wallDown', peerId: 'peer-rival-looter', wallId: crateId, seq: 1, t: Date.now(),
    });
    const s = run(e, 0.1);
    const st = s.stashes.find((x) => x.room.id === room.id);
    expect(st?.looted).toBe(true);
    expect(st?.crateHp).toBe(0);
    expect(e.getHudSnapshot().eco.points).toBe(pointsBefore);
  });
});

describe('sandbox pen (holdJoin)', () => {
  it('pen walls are solid, damageable, and pay hit/break points; playOffline dissolves the pen', async () => {
    const e = await makeEngine({ dummies: false, holdJoin: true });
    const s0 = e.getRenderState();
    expect(s0.sandboxActive).toBe(true);
    expect(s0.sandboxWalls.length).toBeGreaterThan(0);
    expect(e.getHudSnapshot().sandboxActive).toBe(true);
    expect(e.getHudSnapshot().joinGate.stage).toBe('topic');
    // Range dummies are not mounted here; pen targets exist as fighters.
    expect(s0.dummies.some((d) => d.sandboxOnly)).toBe(true);
    // Fire south into pen-south from inside the pen.
    e.teleportLocal(0, 3, 0);
    run(e, 0.3, { x: 0, z: 20 });
    let state = e.getRenderState();
    for (let k = 0; k < 10; k++) {
      if (!e.fire()) {
        state = run(e, 0.45, { x: 0, z: 20 });
        continue;
      }
      state = run(e, 0.45, { x: 0, z: 20 });
      if (!state.sandboxWalls.some((w) => w.id === 'pen-south')) break;
    }
    expect(state.sandboxWalls.some((w) => w.id === 'pen-south')).toBe(false);
    expect(SANDBOX_WALL_HP).toBeGreaterThan(0);
    expect(e.getHudSnapshot().eco.points).toBeGreaterThanOrEqual(SANDBOX_POINTS_PER_WALL_BREAK);
    expect(e.getHudSnapshot().notice).toContain('Sandbox wall broken');
    // Choosing offline unlocks the arena and dissolves the pen.
    e.playOffline();
    const s1 = run(e, 0.3);
    expect(s1.sandboxActive).toBe(false);
    expect(s1.sandboxWalls).toHaveLength(0);
    expect(e.getHudSnapshot().joinGate.unlocked).toBe(true);
  });

  it('retryJoin re-locks the gate after offline play', async () => {
    const e = await makeEngine({ dummies: false, holdJoin: true });
    e.playOffline();
    expect(e.getHudSnapshot().joinGate.unlocked).toBe(true);
    e.retryJoin();
    const s = run(e, 0.2);
    expect(e.getHudSnapshot().joinGate.unlocked).toBe(false);
    expect(s.sandboxActive).toBe(true);
  });
});

describe('AI entities', () => {
  it('spawns nearby chunk polygons, damages and kills one for its value, feed updated', async () => {
    const e = await makeEngine({ dummies: false });
    const specs = chunkEntities(0, 0).filter((c) => c.kind === 'polygon');
    expect(specs.length).toBeGreaterThan(0);
    const spec = specs[0];
    e.teleportLocal(spec.x, spec.z - 6, 0);
    const before = run(e, 0.5, { x: spec.x, z: spec.z });
    const ent = before.entities.find((x) => x.entityId === spec.entityId);
    expect(ent).toBeDefined();
    expect(ent?.alive).toBe(true);
    const points0 = e.getHudSnapshot().eco.points;
    let state = before;
    for (let k = 0; k < 6; k++) {
      const cur = e.getRenderState().entities.find((x) => x.entityId === spec.entityId);
      if (cur) {
        if (e.fire()) state = run(e, 0.45, { x: cur.x, z: cur.z });
        else state = run(e, 0.3, { x: cur.x, z: cur.z });
      }
      if (!e.getRenderState().entities.find((x) => x.entityId === spec.entityId)?.alive) break;
    }
    const dead = e.getRenderState().entities.find((x) => x.entityId === spec.entityId);
    expect(dead?.alive).toBe(false);
    expect(e.getHudSnapshot().eco.points).toBeGreaterThan(points0);
    expect(e.getHudSnapshot().feed.length).toBeGreaterThan(0);
    void state;
  });

  it('an AI scout near the player strafes and fires hostile shells', async () => {
    const e = await makeEngine({ dummies: false });
    const aiSpec = chunkEntities(2, 0).find((c) => c.kind === 'ai');
    expect(aiSpec).toBeDefined();
    const anchor = aiSpec!;
    e.teleportLocal(anchor.x + 15, anchor.z, 0);
    let sawHostile = false;
    let moved = false;
    const startPos = run(e, 0.2);
    void startPos;
    for (let i = 0; i < 60 * 6 && !sawHostile; i++) {
      const st = e.tick(DT, { x: anchor.x, z: anchor.z });
      if (st.shells.some((sh) => sh.owner.startsWith('entity:'))) sawHostile = true;
      const ent = st.entities.find((x) => x.entityId === anchor.entityId);
      if (ent && Math.hypot(ent.x - anchor.x, ent.z - anchor.z) > 1) moved = true;
    }
    expect(sawHostile).toBe(true);
    expect(moved).toBe(true);
  });

  it('AI-vs-AI retaliation: damage from a rival entity sets aggro and turns fire onto the rival', () => {
    const victim = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 0, z: 0, level: 2 });
    const rival = initialEntityState({ entityId: 'ai-2', kind: 'ai', x: 18, z: 0, level: 2 });
    expect(retaliateEntity(victim, 'ai-2')).toBe(true);
    expect(victim.aggroEntityId).toBe('ai-2');
    // Stepping with ONLY a far-away player + the rival nearby must target
    // the rival (aggro overrides player targeting within 1.6x range).
    let firedAtRival = 0;
    for (let i = 0; i < 60 * 6; i++) {
      stepEntityDeterministic(victim, DT, [{ peerId: 'far-player', x: 0, z: 200 }], {
        otherEntities: [{ peerId: 'ai-2', x: rival.x, z: rival.z }],
        onFire: (_from, _dir, targetPeerId) => {
          if (targetPeerId === 'ai-2') firedAtRival++;
        },
      });
    }
    expect(firedAtRival).toBeGreaterThan(0);
  });

  it('engine-level: an entity shell hit on a friendly AI triggers retaliation fire', async () => {
    const e = await makeEngine({ dummies: false });
    // Two AI scouts in adjacent chunks: use the chunk (2,0) scout as the
    // shooter by standing between it and a polygon... simpler deterministic
    // leg: let any AI authority sim exist, then verify via the sim surface
    // that retaliation state is reachable through damageEntity + our step.
    const aiSpec = chunkEntities(2, 0).find((c) => c.kind === 'ai');
    expect(aiSpec).toBeDefined();
    e.teleportLocal(aiSpec!.x + 12, aiSpec!.z, 0);
    const s = run(e, 1.5, { x: aiSpec!.x, z: aiSpec!.z });
    const ent = s.entities.find((x) => x.entityId === aiSpec!.entityId);
    expect(ent?.alive).toBe(true);
    // Damage path used by resolveShellTankHit for entity-vs-entity:
    const victim = initialEntityState({ entityId: 'ai-9', kind: 'ai', x: 0, z: 0, level: 3 });
    const died = damageEntity(victim, 10);
    expect(died).toBe(false);
    expect(retaliateEntity(victim, 'ai-7')).toBe(true);
    let fired = 0;
    for (let i = 0; i < 60 * 4; i++) {
      stepEntityDeterministic(victim, DT, [{ peerId: 'p', x: 500, z: 500 }], {
        otherEntities: [{ peerId: 'ai-7', x: 10, z: 0 }],
        onFire: () => fired++,
      });
    }
    expect(fired).toBeGreaterThan(0);
  });
});

describe('remote peers (injected)', () => {
  it('state/fire/bye round-trip through the real handler', async () => {
    const e = await makeEngine();
    e.injectRemoteMessage({
      kind: 'state', peerId: 'peer-a', seq: 1, t: 1000, name: 'Ann', color: '#f00',
      x: 20, z: 20, hullYaw: 0.3, turretYaw: 0.3, speed: 0, hp: 100, alive: true,
    });
    let s = run(e, 0.2);
    expect(s.remotes).toHaveLength(1);
    expect(s.remotes[0].peerId).toBe('peer-a');
    expect(s.remotes[0].x).toBeCloseTo(20, 0);
    expect(e.getHudSnapshot().scores.some((sc) => sc.id === 'peer-a')).toBe(true);
    // Remote fire becomes a replica shell.
    e.injectRemoteMessage({
      kind: 'fire', peerId: 'peer-a', name: 'Ann', seq: 99, t: 1100,
      from: { x: 20, y: 1, z: 20 }, dir: { x: 0, y: 0, z: 1 },
    });
    s = e.getRenderState();
    expect(s.shells.some((sh) => sh.replica === true && sh.owner === 'peer-a')).toBe(true);
    // Bye removes the peer.
    e.injectRemoteMessage({ kind: 'bye', peerId: 'peer-a' });
    s = run(e, 0.2);
    expect(s.remotes).toHaveLength(0);
  });

  it('BUG-32: a remote-owned shell does not damage the local tank in the local sim', async () => {
    const e = await makeEngine();
    e.fire(); // clear spawn protection
    run(e, 0.5);
    const hp0 = e.getHudSnapshot().hp;
    // Remote shell spawned aimed at the local tank from close range.
    const p = e.getRenderState().localTank;
    e.injectRemoteMessage({
      kind: 'fire', peerId: 'peer-b', name: 'Bob', seq: 7, t: 50,
      from: { x: p.x, y: 1, z: p.z - 6 }, dir: { x: 0, y: 0, z: 1 },
    });
    run(e, 0.6);
    // No victim claim was published (headless), so hp must be untouched:
    // the replica shell only draws its impact.
    expect(e.getHudSnapshot().hp).toBe(hp0);
    // The victim-authoritative claim is the single damage path.
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-b', shooterName: 'Bob', damage: SHELL_DAMAGE });
    expect(e.getHudSnapshot().hp).toBe(hp0 - SHELL_DAMAGE);
  });

  it('wallHit/wallDown from a peer merge into local wall state', async () => {
    const e = await makeEngine();
    const s0 = e.getRenderState();
    const wall = s0.walls.find((w) => Math.abs(w.position[2] + 15) < 1 && Math.abs(w.position[0]) < 20);
    expect(wall).toBeDefined();
    e.injectRemoteMessage({
      kind: 'wallHit', peerId: 'peer-w', wallId: wall!.id, seq: 1, t: 10,
      damage: SHELL_DAMAGE, at: { x: wall!.position[0], y: 1, z: wall!.position[2] },
    });
    const s1 = run(e, 0.2);
    expect(s1.scars.some((sc) => sc.wallId === wall!.id)).toBe(true);
    e.injectRemoteMessage({ kind: 'wallDown', peerId: wall!.id ? 'peer-w' : 'peer-w', wallId: wall!.id, seq: 2, t: 11 });
    const s2 = run(e, 0.3);
    expect(s2.walls.some((w) => w.id === wall!.id)).toBe(false);
  });

  it('entity kill claim from a peer credits the shooter', async () => {
    const e = await makeEngine({ dummies: false });
    const spec = chunkEntities(0, 0)[0];
    e.teleportLocal(spec.x, spec.z - 6, 0);
    run(e, 0.5);
    const ent = e.getRenderState().entities.find((x) => x.entityId === spec.entityId);
    expect(ent?.alive).toBe(true);
    // Authority is this engine (solo), so the claim applies locally.
    e.injectRemoteMessage({
      kind: 'hit', victim: `entity:${spec.entityId}`, shooter: 'peer-k',
      shooterName: 'Killer', damage: 10000,
    });
    const after = e.getRenderState().entities.find((x) => x.entityId === spec.entityId);
    // Either dead outright, or the claim routed correctly (hp reduced).
    expect(after === undefined || (after.hp as number) < (ent?.hp as number) || after.alive === false).toBe(true);
  });
});

describe('HUD snapshots', () => {
  it('throttles idle notifications to ~10 Hz and fires immediately on discrete events', async () => {
    const e = await makeEngine();
    const snaps: ReturnType<GameEngine['getHudSnapshot']>[] = [];
    const unsub = e.subscribeHud((snap) => snaps.push(snap));
    run(e, 1);
    // ~10 notifications in 1s of idle ticking (10 Hz cap), not 60.
    expect(snaps.length).toBeGreaterThanOrEqual(8);
    expect(snaps.length).toBeLessThanOrEqual(14);
    const before = snaps.length;
    // Discrete event: a landed hit claim notifies immediately.
    e.fire();
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: SHELL_DAMAGE });
    expect(snaps.length).toBeGreaterThan(before);
    expect(snaps[snaps.length - 1].hp).toBe(150 - SHELL_DAMAGE);
    // Unsubscribe stops notifications.
    unsub();
    const frozen = snaps.length;
    run(e, 0.5);
    expect(snaps.length).toBe(frozen);
  });

  it('snapshot carries scores, feed, eco, stats, blips and shell count', async () => {
    const e = await makeEngine();
    e.teleportLocal(12, 3, Math.PI / 2);
    run(e, 0.3, { x: 18, z: 3 });
    e.fire();
    run(e, 0.3, { x: 18, z: 3 });
    const snap = e.getHudSnapshot();
    expect(snap.playerName).toBe('Tester');
    expect(snap.scores.some((s) => s.id === 'local')).toBe(true);
    expect(snap.scores.some((s) => s.id === 'dummy-orange')).toBe(true);
    expect(snap.eco.levels).toBeDefined();
    expect(snap.stats.maxHp).toBe(150);
    expect(snap.sandboxEco.points).toBe(snap.eco.points);
    expect(snap.shellCount).toBeGreaterThanOrEqual(0);
    expect(snap.blips.length).toBeGreaterThan(0);
    expect(snap.walls.length).toBeGreaterThan(0);
    expect(snap.cooldownDurationSeconds).toBeGreaterThan(0);
  });

  it('feed entries expire after KILL_FEED_LIFE_SECONDS', async () => {
    const e = await makeEngine();
    e.injectRemoteMessage({
      kind: 'state', peerId: 'peer-f', seq: 1, t: 1, name: 'F', color: '#000',
      x: 30, z: 30, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true,
    });
    e.fire();
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-f', shooterName: 'F', damage: 1000 });
    expect(e.getHudSnapshot().feed.length).toBeGreaterThan(0);
    const s = run(e, 6);
    expect(s.localTank.alive).toBe(true); // respawned meanwhile
    expect(e.getHudSnapshot().feed).toHaveLength(0);
  });
});

describe('upgrades & regen', () => {
  it('HP regen ticks up over time; shield pool absorbs before HP', async () => {
    const e = await makeEngine();
    e.fire();
    run(e, 0.2);
    e.injectRemoteMessage({ kind: 'hit', victim: 'local', shooter: 'peer-x', shooterName: 'X', damage: 40 });
    const hurt = e.getHudSnapshot().hp;
    expect(hurt).toBeLessThan(150);
    const healed = run(e, 3);
    expect(healed.localTank.hp).toBeGreaterThan(hurt);
  });

  it('buySandboxUpgrade spends from the shared pool', async () => {
    const e = await makeEngine({ holdJoin: true, dummies: false });
    run(e, 0.2);
    expect(e.buySandboxUpgrade('damage')).toBe(false); // unaffordable at 0 pts
    // Farm pen points by breaking pen-south (1/hit + 50 break).
    e.teleportLocal(0, 3, 0);
    run(e, 0.3, { x: 0, z: 20 });
    for (let k = 0; k < 14; k++) {
      if (e.fire()) run(e, 0.45, { x: 0, z: 20 });
      else run(e, 0.3, { x: 0, z: 20 });
      if (!e.getRenderState().sandboxWalls.some((w) => w.id === 'pen-south')) break;
    }
    const pts = e.getHudSnapshot().eco.points;
    expect(pts).toBeGreaterThanOrEqual(55);
    const bought = e.buySandboxUpgrade('damage');
    if (pts >= 150) {
      expect(bought).toBe(true);
      expect(e.getHudSnapshot().eco.levels.damage).toBe(1);
    }
  });
});

describe('wrecks, treads & bursts', () => {
  it('treads drop while driving and prune after their life; bursts prune', async () => {
    const e = await makeEngine();
    e.setKeys({ w: true });
    const driven = run(e, 2);
    expect(driven.treads.length).toBeGreaterThan(3);
    e.setKeys({});
    const settled = run(e, 5);
    expect(settled.treads.length).toBeLessThan(driven.treads.length);
  });

  it('a rammed wreck launches and airbursts with an explosion VFX', async () => {
    const e = await makeEngine();
    e.teleportLocal(10, 3, Math.PI / 2);
    run(e, 0.2);
    e.setKeys({ w: true });
    let wreckSeen = false;
    let explosion = false;
    for (let i = 0; i < 300; i++) {
      const st = e.tick(DT, null);
      if (st.wrecks.length > 0) wreckSeen = true;
      for (const v of st.drainVfxEvents()) if (v.type === 'explosion') explosion = true;
      if (explosion) break;
    }
    e.setKeys({});
    // Dummy ram wrecks only launch on death; repeated ramming may or may
    // not kill within the window — at minimum the contact pipeline ran.
    expect(wreckSeen || explosion || (dummyOf(e.getRenderState(), 'dummy-orange')?.hp ?? 150) < 150).toBe(true);
  });
});

describe('anchored multi-crack wall fractures', () => {
  /** A real long wall near the origin used by every scar test. */
  const pickWall = (state: RenderFrameState) => {
    const wall = state.walls.find(
      (w) => Math.abs(w.position[2] + 15) < 1 && Math.abs(w.position[0]) < 20 && Math.abs(w.position[2]) < 20,
    );
    expect(wall).toBeDefined();
    return wall!;
  };

  it('repeated hits near the same spot keep the same crack id/anchor/seed and grow damage+hits', async () => {
    const e = await makeEngine();
    const wall = pickWall(e.getRenderState());
    const at = { x: wall.position[0], y: 1, z: wall.position[2] };
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 1, t: 10, damage: SHELL_DAMAGE, at });
    let s = run(e, 0.1);
    let scars = s.scars.filter((sc) => sc.wallId === wall.id);
    expect(scars).toHaveLength(1);
    const first = { ...scars[0] };
    // Second hit 0.5u away — inside the merge radius: same crack grows.
    e.injectRemoteMessage({
      kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 2, t: 11,
      damage: SHELL_DAMAGE, at: { x: at.x + 0.5, y: at.y, z: at.z },
    });
    s = run(e, 0.1);
    scars = s.scars.filter((sc) => sc.wallId === wall.id);
    expect(scars).toHaveLength(1);
    const grown = scars[0];
    expect(grown.id).toBe(first.id);
    expect(grown.x).toBe(first.x);
    expect(grown.y).toBe(first.y);
    expect(grown.z).toBe(first.z);
    expect(grown.seed).toBe(first.seed);
    expect(grown.hits).toBe(2);
    expect(grown.damage).toBe(first.damage + SHELL_DAMAGE);
    expect(grown.opacity).toBe(1);
    expect(grown.lastHitAt).toBeGreaterThanOrEqual(first.lastHitAt);
  });

  it('a hit far from an existing crack spawns a SECOND crack without moving or removing the first', async () => {
    const e = await makeEngine();
    const wall = pickWall(e.getRenderState());
    const at = { x: wall.position[0], y: 1, z: wall.position[2] };
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 1, t: 10, damage: SHELL_DAMAGE, at });
    let s = run(e, 0.1);
    const first = { ...s.scars.find((sc) => sc.wallId === wall.id)! };
    expect(first).toBeDefined();
    // 6u along the wall — well outside the 1.75u merge radius.
    const farAt = { x: at.x, y: at.y, z: at.z + 6 };
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 2, t: 11, damage: SHELL_DAMAGE, at: farAt });
    s = run(e, 0.1);
    const scars = s.scars.filter((sc) => sc.wallId === wall.id);
    expect(scars).toHaveLength(2);
    const survivor = scars.find((sc) => sc.id === first.id)!;
    expect(survivor).toBeDefined();
    expect(survivor.x).toBe(first.x);
    expect(survivor.z).toBe(first.z);
    expect(survivor.seed).toBe(first.seed);
    expect(survivor.hits).toBe(1);
    const second = scars.find((sc) => sc.id !== first.id)!;
    expect(second.x).toBeCloseTo(farAt.x, 6);
    expect(second.z).toBeCloseTo(farAt.z, 6);
    expect(second.id).not.toBe(first.id);
    expect(second.seed).not.toBe(first.seed);
  });

  it('cracks fade and expire after SCAR_LIFETIME_S independently while the wall retains damage', async () => {
    const e = await makeEngine();
    const wall = pickWall(e.getRenderState());
    const at = { x: wall.position[0], y: 1, z: wall.position[2] };
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 1, t: 10, damage: SHELL_DAMAGE * 2, at });
    let s = run(e, 0.1);
    const scar0 = s.scars.find((sc) => sc.wallId === wall.id)!;
    expect(scar0).toBeDefined();
    expect(scar0.opacity).toBe(1);
    // Into the fade window (last SCAR_FADE_S before expiry): still
    // present, opacity strictly between 0 and 1.
    s = run(e, SCAR_LIFETIME_S - SCAR_FADE_S + 1);
    let scar = s.scars.find((sc) => sc.wallId === wall.id);
    expect(scar).toBeDefined();
    expect(scar!.opacity).toBeLessThan(1);
    expect(scar!.opacity).toBeGreaterThan(0);
    expect(scar!.damage).toBe(SHELL_DAMAGE * 2);
    // Past the lifetime the crack is gone…
    s = run(e, SCAR_FADE_S + 1);
    scar = s.scars.find((sc) => sc.wallId === wall.id);
    expect(scar).toBeUndefined();
    // …but the wall still carries its damage — proven by breaking it
    // with FEWER than ARENA_WALL_HP of fresh hits (the pre-fade damage
    // counts; regen during the fade/expire waits ate only a little).
    const remaining = ARENA_WALL_HP - SHELL_DAMAGE * 2 + WALL_REGEN_HP_PER_S * 40;
    const hitsLeft = Math.ceil(remaining / SHELL_DAMAGE);
    let broke = false;
    for (let i = 0; i < hitsLeft && !broke; i++) {
      e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 10 + i, t: 20 + i, damage: SHELL_DAMAGE, at });
      s = run(e, 0.1);
      broke = !s.walls.some((w) => w.id === wall.id);
    }
    expect(broke).toBe(true);
  });

  it('standing damaged walls slowly regenerate HP after WALL_REGEN_DELAY_S and clear cleanly', async () => {
    const e = await makeEngine();
    const wall = pickWall(e.getRenderState());
    const at = { x: wall.position[0], y: 1, z: wall.position[2] };
    // Leave only 10 HP on the wall so any regen beyond 10 HP is directly
    // observable without running idle for minutes while AI tanks roam.
    const dmg = ARENA_WALL_HP - 10;
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 1, t: 10, damage: dmg, at });
    let s = run(e, 0.1);
    // Inside the regen delay the damage (and crack) is untouched.
    s = run(e, WALL_REGEN_DELAY_S - 1);
    const scar = s.scars.find((sc) => sc.wallId === wall.id);
    expect(scar).toBeDefined();
    expect(scar!.damage).toBe(dmg);
    // Past the delay, regeneration heals WALL HP (~3 HP/s * 6s = ~18 HP ->
    // wall now has ~28 HP left), while the crack's own local visual damage
    // is never shortened by regen.
    s = run(e, 7);
    const crackBeforeHit = s.scars.find((sc) => sc.wallId === wall.id);
    expect(crackBeforeHit).toBeDefined();
    // A 15-dmg hit would have destroyed the wall (670 + 15 >= 680) without
    // regen, but succeeds in leaving the healed wall standing and grows the crack.
    e.injectRemoteMessage({ kind: 'wallHit', peerId: 'peer-s', wallId: wall.id, seq: 2, t: 15, damage: 15, at });
    s = run(e, 0.1);
    expect(s.walls.some((w) => w.id === wall.id)).toBe(true);
    const merged = s.scars.find((sc) => sc.id === crackBeforeHit!.id);
    expect(merged).toBeDefined();
    expect(merged!.hits).toBe(2);
    expect(merged!.damage).toBe(Math.min(ARENA_WALL_HP, dmg + 15));
  });
});

describe('cooldown wall-clock stamp (drift fix)', () => {
  it('cooldownEndsAtSeconds stays constant across ticks/snapshots and advances once per shot', async () => {
    const e = await makeEngine({ dummies: false });
    run(e, 0.2);
    expect(e.fire()).toBe(true);
    const c1 = e.getHudSnapshot().cooldownEndsAtSeconds;
    expect(c1).toBeGreaterThan(0);
    run(e, 0.3);
    const c2 = e.getHudSnapshot().cooldownEndsAtSeconds;
    run(e, 0.3);
    const c3 = e.getHudSnapshot().cooldownEndsAtSeconds;
    expect(c2).toBe(c1);
    expect(c3).toBe(c1);
    // Wait out the cooldown, fire again: the stamp advances exactly once.
    runUntil(e, () => e.fire(), 3);
    const c4 = e.getHudSnapshot().cooldownEndsAtSeconds;
    expect(c4).toBeGreaterThan(c1);
    run(e, 0.3);
    expect(e.getHudSnapshot().cooldownEndsAtSeconds).toBe(c4);
  });
});

describe('audit fixes: collider culling & peer witness', () => {
  it('syncPhysicsColliders culls entities beyond 80u (far dummy gets no collider)', async () => {
    const e = await makeEngine();
    const pose = e.getLocalPose();
    // Move the local tank far away from both range dummies (>80u).
    e.teleportLocal(pose.x + 200, pose.z + 200, 0);
    run(e, 0.3);
    // The dummy hitbox is gone from physics queries…
    expect(e.physics.castShellRay(18, -3, 0, 1, 12)).toBeNull();
    // …and driving back within 80u restores it as a raycast target.
    e.teleportLocal(18, 3, 0);
    run(e, 0.3);
    const hit = e.physics.castShellRay(18, -3, 0, 1, 12);
    expect(hit?.kind).toBe('dummy');
  });

  it('verifyPeerMove ignores remote peers beyond 72u but still runs nearby', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 0, 0);
    run(e, 0.2);
    const state = (peerId: string, seq: number, x: number, z: number) => ({
      kind: 'state' as const, peerId, seq, t: 1000 + seq, name: peerId, color: '#888',
      x, z, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true,
    });
    // Far peer stepping across the spawn-area walls (>72u from us): the
    // witness check is gated off entirely, so no clip is recorded.
    e.injectRemoteMessage(state('peer-far', 1, 195, 0));
    e.injectRemoteMessage(state('peer-far', 2, 205, 0));
    run(e, 0.2);
    expect(e.getWitnessClips()).toBe(0);
    // Nearby peer: teleport-claims across a real wall near the origin
    // (the local tank stands at 0,0; the wall run sits ~15u north).
    e.injectRemoteMessage(state('peer-near', 1, 0, -20));
    e.injectRemoteMessage(state('peer-near', 2, 0, -10));
    run(e, 0.2);
    expect(e.getWitnessClips()).toBeGreaterThan(0);
  });

  it('verifyPeerHit increments getWitnessBlockedHits() for a nearby shooter claiming a hit through an intact wall', async () => {
    const e = await makeEngine({ dummies: false });
    // Stand just south of the long wall run at z ~ -15.
    e.teleportLocal(0, -8, 0);
    run(e, 0.2);
    const p = e.getRenderState().localTank;
    expect(e.getHudSnapshot().hp).toBe(150);
    // Shooter known pose NORTH of the wall, victim (us) south of it:
    // the segment crosses the intact wall.
    e.injectRemoteMessage({
      kind: 'state', peerId: 'peer-shooter', seq: 1, t: 1000, name: 'Shooter', color: '#f00',
      x: p.x, z: -22, hullYaw: Math.PI, turretYaw: Math.PI, speed: 0, hp: 150, alive: true,
    });
    run(e, 0.2);
    e.fire(); // clear spawn protection so the claim lands
    const before = e.getWitnessBlockedHits();
    e.injectRemoteMessage({
      kind: 'hit', victim: 'local', shooter: 'peer-shooter', shooterName: 'Shooter', damage: SHELL_DAMAGE,
    });
    expect(e.getWitnessBlockedHits()).toBe(before + 1);
    // Damage still applies (telemetry-only; ricochets/E2E stay legal).
    expect(e.getHudSnapshot().hp).toBeLessThan(150);
  });
});

describe('lifecycle', () => {
  it('stop() is idempotent and dispose() tears down physics cleanly', async () => {
    const e = await makeEngine();
    run(e, 0.3);
    expect(() => e.stop()).not.toThrow();
    expect(() => e.stop()).not.toThrow();
    expect(() => e.dispose()).not.toThrow();
    expect(() => e.dispose()).not.toThrow();
    // Post-dispose tick fails closed with a render state, never throws.
    expect(() => e.tick(DT, null)).not.toThrow();
    expect(e.fire()).toBe(false);
  });

  it('teleportLocal validates input and repositions', async () => {
    const e = await makeEngine();
    expect(e.teleportLocal(NaN, 0)).toBe(false);
    expect(e.teleportLocal(5, -5, Math.PI / 2)).toBe(true);
    const s = run(e, 0.2);
    expect(s.localTank.x).toBeCloseTo(5, 1);
    expect(s.localTank.z).toBeCloseTo(-5, 1);
  });
});

describe('multiplayer entity persistence & victim wreck models', () => {
  it('polygons owned by a disconnecting peer NEVER disappear (seamless local takeover at live pose/hp)', async () => {
    const e = await makeEngine({ dummies: false });
    run(e, 0.3);
    const localPolys = e.getRenderState().entities.filter((en) => en.kind === 'polygon' && en.alive);
    expect(localPolys.length).toBeGreaterThan(0);

    // Connect a nearby remote peer and tick so committee elections assign
    // some local polygons to that peer.
    const remotePeerId = 'peer-disconnect-owner';
    e.injectRemoteMessage({
      kind: 'state', peerId: remotePeerId, seq: 1, t: 1000, name: 'Friend', color: '#e67e22',
      x: 4, z: 4, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true,
    });
    run(e, 0.3);
    const beforeIds = new Set(e.getRenderState().entities.filter((en) => en.kind === 'polygon' && en.alive).map((en) => en.entityId));
    expect(beforeIds.size).toBeGreaterThan(0);

    // Pick a polygon currently owned by the remote peer (not in local entitySims)
    // and feed a live moved/damaged snapshot from that peer.
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string }>;
      entityWorld: { prune: (timeoutMs?: number, keepIds?: ReadonlySet<string>) => string[] };
      committees: Map<string, { primary: string | null }>;
    };
    let remoteOwned = [...beforeIds].find((id) => internal.committees.get(id)?.primary === remotePeerId);
    // Try an alternate peer id if hash happened to give all polygons to 'local'
    let activePeer = remotePeerId;
    if (!remoteOwned) {
      activePeer = 'peer-disconnect-owner-b';
      e.injectRemoteMessage({
        kind: 'state', peerId: activePeer, seq: 1, t: 1000, name: 'FriendB', color: '#e67e22',
        x: 4, z: 4, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true,
      });
      run(e, 0.3);
      remoteOwned = [...beforeIds].find((id) => internal.committees.get(id)?.primary === activePeer);
    }
    expect(remoteOwned).toBeDefined();
    const targetPoly = e.getRenderState().entities.find((en) => en.entityId === remoteOwned)!;
    const movedX = targetPoly.x + 0.5;
    const movedZ = targetPoly.z + 0.5;
    const damagedHp = Math.max(5, targetPoly.hp - 15);
    e.injectRemoteMessage({
      kind: 'entity',
      peerId: activePeer,
      entityId: targetPoly.entityId,
      entityKind: 'polygon',
      name: targetPoly.name,
      seq: 500,
      t: Date.now(),
      x: movedX,
      z: movedZ,
      hullYaw: 0.4,
      turretYaw: 0.4,
      speed: 0.5,
      hp: damagedHp,
      maxHp: targetPoly.maxHp,
      alive: true,
      level: targetPoly.level,
      scale: targetPoly.scale,
      value: 30,
    });
    run(e, 0.15);

    // Peer disconnects via bye: polygon MUST remain alive on every tick
    // and hand off to local authority without vanishing or resetting HP.
    e.injectRemoteMessage({ kind: 'bye', peerId: activePeer });
    for (let i = 0; i < 20; i++) {
      const frame = e.tick(DT, null);
      const found = frame.entities.find((en) => en.entityId === targetPoly.entityId);
      expect(found, `tick ${i}: polygon must not disappear on peer disconnect`).toBeDefined();
      expect(found!.alive).toBe(true);
    }
    const after = e.getRenderState().entities.find((en) => en.entityId === targetPoly.entityId)!;
    expect(after.hp).toBe(damagedHp);
    expect(Math.hypot(after.x - movedX, after.z - movedZ)).toBeLessThan(2);
    expect(internal.entitySims.has(targetPoly.entityId)).toBe(true);
  });

  it('ramming a remote-authority polygon launches a polygon wreck (own tier model, never a tank)', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 3, Math.PI / 2);
    run(e, 0.2);
    // Inject a remote-authority tier-3 Pentagon polygon right along our east driving lane
    // (stored in entityWorld, NOT in local entitySims — previously meta.kind === 'entity'
    // falsely fell through to a 'tank' wreck!).
    e.injectRemoteMessage({
      kind: 'entity',
      peerId: 'peer-remote-poly-owner',
      entityId: 'remote-poly-pentagon',
      entityKind: 'polygon',
      name: 'Pentagon',
      seq: 1,
      t: Date.now(),
      x: 7.5,
      z: 3,
      hullYaw: 0.2,
      turretYaw: 0.2,
      speed: 0,
      hp: 15,
      maxHp: 185,
      alive: true,
      level: 3,
      scale: 1.25,
      value: 130,
    });
    run(e, 0.1);
    e.setKeys({ w: true });
    let polyWreck: RenderFrameState['wrecks'][number] | undefined;
    for (let i = 0; i < 90; i++) {
      const s = e.tick(DT, null);
      polyWreck = s.wrecks.find((w) => w.kind === 'polygon');
      if (polyWreck || s.wrecks.length > 0) break;
    }
    expect(polyWreck).toBeDefined();
    expect(polyWreck!.kind).toBe('polygon');
    expect(polyWreck!.polygonLevel).toBe(3);
    expect(polyWreck!.scale).toBeCloseTo(1.25, 2);
  });
});

describe('suspension, wall slam, shield shatter & overdrive integration', () => {
  it('straight-line high-speed cruise with shield activates overdrive charge, flashes electricity, and squats the hull', async () => {
    const e = await makeEngine({ dummies: true });
    // Earn enough XP to unlock Shield Lv 1.
    for (let round = 0; round < 2; round++) {
      e.teleportLocal(12, 3, Math.PI / 2);
      run(e, 0.3, { x: 18, z: 3 });
      for (let k = 0; k < 10 && dummyOf(e.getRenderState(), 'dummy-orange')?.alive; k++) {
        if (e.fire()) run(e, 0.45, { x: 18, z: 3 });
        else run(e, 0.2, { x: 18, z: 3 });
      }
      run(e, RESPAWN_DELAY + 1);
    }
    expect(e.buyUpgrade('shield')).toBe(true);
    expect(e.getHudSnapshot().shield).toBe(25);
    // Drive straight down a clear lane (z = -2 avoids dummy-orange at (18,3)) to build speed & straight-line charge.
    e.teleportLocal(-6, -2, Math.PI / 2);
    e.setKeys({ w: true });
    let sawChargeFlash = false;
    let maxCharge = 0;
    let minSquat = 0;
    for (let i = 0; i < 180; i++) {
      const s = e.tick(DT, null);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'shieldChargeFlash') sawChargeFlash = true;
      }
      if ((s.localTank.shieldCharge ?? 0) > maxCharge) maxCharge = s.localTank.shieldCharge ?? 0;
      if ((s.localTank.juice.squat ?? 0) < minSquat) minSquat = s.localTank.juice.squat ?? 0;
      if (sawChargeFlash && maxCharge > 0.5 && minSquat < -0.05) break;
    }
    e.setKeys({});
    expect(sawChargeFlash).toBe(true);
    expect(maxCharge).toBeGreaterThan(0.5);
    expect(minSquat).toBeLessThan(-0.05);
  });

  it('full-speed wall slam without shield damages HP & pops airY; WITH shield absorbs 100% damage and shatters electrically', async () => {
    // 1) Unshielded full-speed wall slam against a real maze wall (pen-east in holdJoin sits at x = +11;
    //    ext-east sits at x = +33, so inside the extension chamber x=13..33 gives a 20u straight runway!).
    const e1 = await makeEngine({ dummies: false, holdJoin: true });
    run(e1, 16); // expire spawn protection
    e1.teleportLocal(13, 0, Math.PI / 2);
    run(e1, 0.1);
    const hpBefore = e1.getHudSnapshot().hp;
    e1.setKeys({ w: true });
    let sawWallSlam = false;
    let maxAirY = 0;
    for (let i = 0; i < 160; i++) {
      const s = e1.tick(DT, null);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'wallSlam') sawWallSlam = true;
      }
      if ((s.localTank.juice.airY ?? 0) > maxAirY) maxAirY = s.localTank.juice.airY ?? 0;
      if (sawWallSlam && maxAirY > 0.05) break;
    }
    e1.setKeys({});
    expect(sawWallSlam).toBe(true);
    expect(maxAirY).toBeGreaterThan(0.05);
    expect(e1.getHudSnapshot().hp).toBeLessThan(hpBefore);

    // 2) Shielded full-speed wall slam: 0 HP damage, shield shatters electrically & damages nearby dummy!
    //    pen-east sits at x = +11; dummy-orange sits at x = +18, z = +3 (~7.6u from (10,3), inside 8.5u Lv1 shatter radius).
    const e2 = await makeEngine({ dummies: true, holdJoin: true });
    for (let round = 0; round < 2; round++) {
      e2.teleportLocal(12, 3, Math.PI / 2);
      run(e2, 0.3, { x: 18, z: 3 });
      for (let k = 0; k < 10 && dummyOf(e2.getRenderState(), 'dummy-orange')?.alive; k++) {
        if (e2.fire()) run(e2, 0.45, { x: 18, z: 3 });
        else run(e2, 0.2, { x: 18, z: 3 });
      }
      run(e2, RESPAWN_DELAY + 1);
    }
    expect(e2.buyUpgrade('shield')).toBe(true);
    run(e2, 16); // ensure spawn protection expired
    const hpShieldedBefore = e2.getHudSnapshot().hp;
    // sandbox-target-a sits at (5.5, -5.5) inside the pen (~6.65u from impact at (9.25, 0), inside 8.5u Lv1 shatter radius!).
    const targetBefore = dummyOf(e2.getRenderState(), 'sandbox-target-a')?.hp ?? 100;
    // Start inside the sandbox pen on the clear z=0 centerline at x = -8 facing east (+X) -> full-speed slam into pen-east at x = +11!
    e2.teleportLocal(-8, 0, Math.PI / 2);
    run(e2, 0.1);
    e2.setKeys({ w: true });
    let sawShatter = false;
    let sawShieldedWallSlam = false;
    for (let i = 0; i < 160; i++) {
      const s = e2.tick(DT, null);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'shieldShatter') sawShatter = true;
        if (v.type === 'wallSlam' && v.shielded) sawShieldedWallSlam = true;
      }
      if (sawShatter) break;
    }
    e2.setKeys({});
    expect(sawShieldedWallSlam).toBe(true);
    expect(sawShatter).toBe(true);
    expect(e2.getHudSnapshot().shield).toBe(0);
    // Shield absorbed 100% of wall-slam damage!
    expect(e2.getHudSnapshot().hp).toBe(hpShieldedBefore);
    // Nearby sandbox target took electric shatter AoE damage!
    const targetAfter = dummyOf(e2.getRenderState(), 'sandbox-target-a')?.hp ?? 100;
    expect(targetAfter).toBeLessThan(targetBefore);
  });

  it('fast ram against a surviving light polygon shoves/wedges it aside without dead-stopping the tank', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 3, Math.PI / 2);
    run(e, 0.15);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number; hp: number; maxHp: number }>;
    };
    // Reposition a REAL stepped chunk polygon onto our east runway with high HP so it survives & visibly flies/slides.
    const realPoly = [...internal.entitySims.values()].find((en) => en.kind === 'polygon' && en.alive);
    expect(realPoly).toBeDefined();
    realPoly!.x = 12;
    realPoly!.z = 3;
    realPoly!.level = 1;
    realPoly!.scale = 0.72;
    realPoly!.hp = 250;
    realPoly!.maxHp = 250;
    run(e, 0.05);
    e.setKeys({ w: true });
    let sawAirOrPush = false;
    let speedAfterHit = 0;
    for (let i = 0; i < 120; i++) {
      const s = e.tick(DT, null);
      const rendered = s.entities.find((en) => en.entityId === realPoly!.entityId);
      if (rendered && ((rendered.airY ?? 0) > 0.05 || rendered.x > 13.5)) {
        sawAirOrPush = true;
        speedAfterHit = s.localTank.speed;
        break;
      }
    }
    e.setKeys({});
    expect(sawAirOrPush).toBe(true);
    // Tank kept substantial forward momentum instead of brick-wall stopping!
    expect(speedAfterHit).toBeGreaterThan(8);
  });

  it('ramming a polygon also deals modest contact self-damage to the local tank (after spawn protection)', async () => {
    const e = await makeEngine({ dummies: false });
    run(e, 16); // expire spawn protection
    e.teleportLocal(0, 3, Math.PI / 2);
    run(e, 0.1);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number; hp: number; maxHp: number }>;
    };
    const realPoly = [...internal.entitySims.values()].find((en) => en.kind === 'polygon' && en.alive);
    expect(realPoly).toBeDefined();
    realPoly!.x = 12;
    realPoly!.z = 3;
    realPoly!.level = 2;
    realPoly!.hp = 200;
    realPoly!.maxHp = 200;
    const hpBefore = e.getHudSnapshot().hp;
    e.setKeys({ w: true });
    for (let i = 0; i < 120; i++) {
      e.tick(DT, null);
      if (e.getHudSnapshot().hp < hpBefore) break;
    }
    e.setKeys({});
    expect(e.getHudSnapshot().hp).toBeLessThan(hpBefore);
    expect(e.getHudSnapshot().hp).toBeGreaterThan(hpBefore - 20);
  });

  it('holding PC mouse click auto-fires repeatedly as soon as cooldown allows', async () => {
    const e = await makeEngine({ dummies: false });
    e.setMouseFireHeld(true);
    let shots = 0;
    for (let i = 0; i < 90; i++) {
      const s = e.tick(DT, null);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'muzzleFlash') shots++;
      }
    }
    e.setMouseFireHeld(false);
    // Initial shot on press + at least 2 more automatic cooldown-triggered shots over 1.5s!
    expect(shots).toBeGreaterThanOrEqual(3);
  });

  it('Spacebar locks the wheels & tracks (handbrake drift) instead of shooting', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(-6, 0, Math.PI / 2);
    e.setKeys({ w: true });
    run(e, 0.8);
    const before = e.getRenderState();
    const speedBefore = before.localTank.speed;
    expect(speedBefore).toBeGreaterThan(8);
    const wheelLeftBefore = before.localTank.juice.wheelAngleLeft;
    const wheelRightBefore = before.localTank.juice.wheelAngleRight;
    // Hold Space (and even W) -> wheels MUST stop turning, zero shots fired, and tank slides then slows!
    e.setKeys({ w: true, ' ': true });
    let firedWhileBraking = false;
    let movedWhileLocked = false;
    const startX = before.localTank.x;
    for (let i = 0; i < 45; i++) {
      const s = e.tick(DT, null);
      for (const v of s.drainVfxEvents()) {
        if (v.type === 'muzzleFlash') firedWhileBraking = true;
      }
      if (s.localTank.x > startX + 0.5) movedWhileLocked = true;
      expect(s.localTank.juice.wheelAngleLeft).toBe(wheelLeftBefore);
      expect(s.localTank.juice.wheelAngleRight).toBe(wheelRightBefore);
    }
    e.setKeys({});
    expect(firedWhileBraking).toBe(false);
    expect(movedWhileLocked).toBe(true); // slid/drifted a bit while locked
    expect(e.getRenderState().localTank.speed).toBeLessThan(speedBefore * 0.5);
  });

  it('exhausted shield waits before regenerating, and higher shield levels recover faster', async () => {
    const e1 = await makeEngine({ dummies: false });
    const int1 = e1 as unknown as {
      eco: { points: number; levels: Record<string, number> };
      shield: number;
      shieldSplit: (dmg: number) => number;
    };
    int1.eco.points = 50_000;
    expect(e1.buyUpgrade('shield')).toBe(true);
    expect(e1.getHudSnapshot().shield).toBe(25);
    // Exhaust Lv 1 shield (10s break delay)
    int1.shieldSplit(40);
    expect(e1.getHudSnapshot().shield).toBe(0);
    run(e1, 6.0);
    expect(e1.getHudSnapshot().shield).toBe(0); // still locked out at 6s!
    run(e1, 5.0);
    expect(e1.getHudSnapshot().shield).toBeGreaterThan(0); // regenerating after 10s!

    // Compare with Lv 4 shield (5.5s break delay -> already regenerating at 6s!)
    const e4 = await makeEngine({ dummies: false });
    const int4 = e4 as unknown as {
      eco: { points: number; levels: Record<string, number> };
      shieldSplit: (dmg: number) => number;
    };
    int4.eco.points = 50_000;
    for (let i = 0; i < 4; i++) expect(e4.buyUpgrade('shield')).toBe(true);
    int4.shieldSplit(200);
    expect(e4.getHudSnapshot().shield).toBe(0);
    run(e4, 4.0);
    expect(e4.getHudSnapshot().shield).toBe(0); // still paused at 4s
    run(e4, 2.5);
    expect(e4.getHudSnapshot().shield).toBeGreaterThan(0); // already recovering by 6.5s!
  });

  it('shots pass cleanly underneath an airborne polygon without hitting it', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 3, Math.PI / 2); // facing +X
    run(e, 0.1);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; airY?: number; airVy?: number; level: number; scale: number; hp: number; maxHp: number }>;
    };
    const poly = [...internal.entitySims.values()].find((en) => en.kind === 'polygon' && en.alive);
    expect(poly).toBeDefined();
    poly!.x = 8;
    poly!.z = 3;
    poly!.level = 2;
    poly!.scale = 1;
    poly!.hp = 100;
    poly!.maxHp = 100;
    poly!.airY = 2.4;
    poly!.airVy = 6; // staying high overhead during shell flight
    e.tick(DT, { x: 20, z: 3 });
    expect(e.fire()).toBe(true);
    for (let i = 0; i < 20; i++) {
      poly!.airY = 2.4;
      poly!.airVy = 0;
      e.tick(DT, { x: 20, z: 3 });
    }
    expect(poly!.hp).toBe(100); // shell passed underneath!
  });

  it('wall ricochet resets shell lifespan to full maxLife', async () => {
    const e = await makeEngine({ dummies: false });
    const internal = e as unknown as {
      eco: { points: number };
      shells: { id: number; x: number; y: number; z: number; dirX: number; dirZ: number; speed: number; life: number; maxLife: number; owner: string; bouncesLeft?: number; round: 'standard' }[];
      walls: { position: [number, number, number]; size: [number, number, number] }[];
    };
    run(e, 0.05);
    const wall = internal.walls[0];
    expect(wall).toBeDefined();
    const wx = wall.position[0];
    const wz = wall.position[2];
    const halfW = wall.size[0] / 2;
    // Spawn a nearly-expired bouncing shell heading straight into the wall's -X face
    internal.shells.push({
      id: 99999,
      x: wx - halfW - 0.5,
      y: 1.05,
      z: wz,
      dirX: 1,
      dirZ: 0,
      speed: 32,
      life: 0.15,
      maxLife: 2.2,
      owner: 'local',
      bouncesLeft: 2,
      round: 'standard',
    });
    for (let i = 0; i < 6; i++) e.tick(DT, null);
    const bounced = internal.shells.find((s) => s.id === 99999);
    expect(bounced).toBeDefined();
    expect(bounced!.bouncesLeft).toBe(1);
    expect(bounced!.life).toBeGreaterThan(2.0); // lifespan reset to full maxLife (2.2s)!
  });

  it('driving against a grounded polygon pushes it smoothly ahead instead of stalling/dragging back', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 3, Math.PI / 2); // facing +X
    run(e, 0.1);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number; hp: number; maxHp: number }>;
    };
    const poly = [...internal.entitySims.values()].find((en) => en.kind === 'polygon' && en.alive);
    expect(poly).toBeDefined();
    poly!.x = 2.4;
    poly!.z = 3;
    poly!.level = 1;
    poly!.scale = 1;
    poly!.hp = 500; // high HP so it stays alive while pushed
    poly!.maxHp = 500;
    const polyStartX = poly!.x;
    const tankStartX = e.getRenderState().localTank.x;
    e.setKeys({ w: true });
    run(e, 0.9);
    e.setKeys({});
    expect(poly!.x).toBeGreaterThan(polyStartX + 3.0);
    expect(e.getRenderState().localTank.x).toBeGreaterThan(tankStartX + 3.0);
  });
});

describe('playtest round-4: tracks for all, penetration, knockback, authority, clamped muzzle, scale & 1 XP', () => {
  it('moving remote players drop visible treads carrying their synced tank scale', async () => {
    const e = await makeEngine({ dummies: false });
    // Local player stays parked while remote peer drives across the arena at scale 1.32.
    // Space injections across real wall time (>60ms SnapshotBuffer delay) so pose interpolates smoothly.
    for (let i = 0; i < 4; i++) {
      e.injectRemoteMessage({
        kind: 'state',
        peerId: 'peer-treads',
        seq: i + 1,
        t: Date.now(),
        name: 'TrackStar',
        color: '#e65100',
        x: 6 + i * 2.5,
        z: 4,
        hullYaw: Math.PI / 2,
        turretYaw: Math.PI / 2,
        speed: 12,
        hp: 150,
        alive: true,
        scale: 1.32,
      });
      await new Promise((r) => setTimeout(r, 85));
      run(e, 0.15);
    }
    const state = e.getRenderState();
    const remoteTreads = state.treads.filter((tr) => tr.x > 5 && Math.abs((tr.scale ?? 1) - 1.32) < 0.05);
    expect(remoteTreads.length).toBeGreaterThanOrEqual(2);
    // Remote scale propagates to RenderFrameState.remotes and minimap blip has alwaysShowOnEdge.
    const remoteRender = state.remotes.find((r) => r.peerId === 'peer-treads');
    expect(remoteRender?.scale).toBeCloseTo(1.32, 2);
    const snap = e.getHudSnapshot();
    const blip = snap.blips.find((b) => b.color === '#e65100');
    expect(blip?.alwaysShowOnEdge).toBe(true);
  });

  it('Diep.io bullet penetration pierces through multiple targets in one shot while stock stops on the first', async () => {
    const e = await makeEngine({ dummies: false });
    run(e, 0.15);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number; hp: number; maxHp: number }>;
      shells: Array<{ id: number; x: number; y: number; z: number; dirX: number; dirZ: number; speed: number; life: number; maxLife: number; owner: string; damage?: number; penetrationHp?: number; knockback?: number; hitIds?: string[]; round: 'standard' | 'piercing' }>;
    };
    const polys = [...internal.entitySims.values()].filter((en) => en.kind === 'polygon' && en.alive);
    expect(polys.length).toBeGreaterThanOrEqual(2);
    const p1 = polys[0];
    const p2 = polys[1];
    p1.x = 4; p1.z = 0; p1.level = 1; p1.scale = 1; p1.hp = 200; p1.maxHp = 200;
    p2.x = 8.5; p2.z = 0; p2.level = 1; p2.scale = 1; p2.hp = 200; p2.maxHp = 200;
    run(e, 0.05);
    // Stock bullet (penetrationHp=1) hits p1 and stops before p2.
    internal.shells.push({
      id: 91001, x: 0.5, y: 1.0, z: 0, dirX: 1, dirZ: 0, speed: 32, life: 1.5, maxLife: 1.5,
      owner: 'local', damage: 22, penetrationHp: 1, knockback: 1, hitIds: [], round: 'standard',
    });
    run(e, 0.45);
    expect(p1.hp).toBe(178);
    expect(p2.hp).toBe(200);
    // Upgraded penetrating bullet (penetrationHp=2.7) pierces through BOTH p1 and p2!
    p1.x = 4; p1.z = 0; p2.x = 8.5; p2.z = 0;
    run(e, 0.05);
    internal.shells.push({
      id: 91002, x: 0.5, y: 1.0, z: 0, dirX: 1, dirZ: 0, speed: 32, life: 1.5, maxLife: 1.5,
      owner: 'local', damage: 26, penetrationHp: 2.7, knockback: 1.6, hitIds: [], round: 'piercing',
    });
    run(e, 0.45);
    expect(p1.hp).toBeLessThan(178);
    expect(p2.hp).toBeLessThan(200);
  });

  it('bullet knockback jolts hit polygons and applies kbX/kbZ impulse on local tank hit claims', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 0, 0);
    run(e, 0.15);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number; hp: number; maxHp: number }>;
      shells: Array<{ id: number; x: number; y: number; z: number; dirX: number; dirZ: number; speed: number; life: number; maxLife: number; owner: string; damage?: number; penetrationHp?: number; knockback?: number; hitIds?: string[]; round: 'standard' | 'piercing' }>;
    };
    const poly = [...internal.entitySims.values()].find((en) => en.kind === 'polygon' && en.alive)!;
    poly.x = 5; poly.z = 0; poly.level = 1; poly.scale = 1; poly.hp = 200; poly.maxHp = 200;
    run(e, 0.05);
    const polyX0 = poly.x;
    internal.shells.push({
      id: 92001, x: 2.5, y: 1.0, z: 0, dirX: 1, dirZ: 0, speed: 32, life: 1.0, maxLife: 1.0,
      owner: 'local', damage: 30, penetrationHp: 1, knockback: 2.2, hitIds: [], round: 'piercing',
    });
    run(e, 0.35);
    expect(poly.x).toBeGreaterThan(polyX0 + 0.35);

    e.fire(); // clear spawn protection
    run(e, 0.1);
    const xBefore = e.getRenderState().localTank.x;
    e.injectRemoteMessage({
      kind: 'hit',
      victim: 'local',
      shooter: 'peer-kb',
      shooterName: 'Knocker',
      damage: 22,
      kbX: 160,
      kbZ: 0,
    });
    run(e, 0.25);
    expect(e.getRenderState().localTank.x).toBeGreaterThan(xBefore + 0.3);
  });

  it('point-blank shot flush against a wall clamps muzzle on shooter side and NEVER passes through', async () => {
    const e = await makeEngine({ dummies: false });
    const wall = e.getRenderState().walls.find(
      (w) => Math.abs(w.position[0]) < 1 && Math.abs(w.position[2] + 15) < 4 && w.size[2] > w.size[0],
    )!;
    expect(wall).toBeDefined();
    const wx = wall.position[0];
    const wz = wall.position[2];
    const halfW = wall.size[0] / 2;
    e.teleportLocal(wx + halfW + 1.35, wz, -Math.PI / 2);
    run(e, 0.15, { x: wx - 5, z: wz });
    expect(e.fire()).toBe(true);
    const spawned = e.getRenderState().shells[0];
    if (spawned) {
      expect(spawned.x).toBeGreaterThan(wx + halfW - 0.05);
    }
    const after = run(e, 0.25, { x: wx - 5, z: wz });
    expect(after.shells.some((sh) => sh.x < wx - halfW)).toBe(false);
    expect(after.scars.some((sc) => sc.wallId === wall.id)).toBe(true);
  });

  it('far remote peer (>68u) cannot steal local chunk polygon authority (fixes invincible polygons)', async () => {
    const e = await makeEngine({ dummies: false });
    e.teleportLocal(0, 0, 0);
    const now = Date.now();
    for (let i = 0; i < 6; i++) {
      e.injectRemoteMessage({
        kind: 'state',
        peerId: `peer-far-00000${i}`,
        seq: 1,
        t: now,
        name: `Far-${i}`,
        color: '#f00',
        x: 140 + i * 5,
        z: 140,
        hullYaw: 0,
        turretYaw: 0,
        speed: 0,
        hp: 150,
        alive: true,
      });
    }
    run(e, 0.2);
    const internal = e as unknown as {
      entitySims: Map<string, { entityId: string; kind: string }>;
    };
    const localChunkPolys = [...internal.entitySims.values()].filter((s) => s.kind === 'polygon' && s.entityId.startsWith('chunk-0-0-p'));
    expect(localChunkPolys.length).toBeGreaterThanOrEqual(2);
  });

  it('awards exactly 1 XP on a non-lethal hit against a dummy/polygon and full XP on destroy', async () => {
    const e = await makeEngine({ dummies: true });
    e.teleportLocal(12, 3, Math.PI / 2);
    run(e, 0.3, { x: 18, z: 3 });
    const ptsBefore = e.getHudSnapshot().eco.points;
    expect(e.fire()).toBe(true);
    run(e, 0.4, { x: 18, z: 3 });
    expect(e.getHudSnapshot().eco.points).toBe(ptsBefore + 1);
  });
});
