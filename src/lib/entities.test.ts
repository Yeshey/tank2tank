import { describe, expect, it } from 'vitest';
import {
  AI_RETALIATION_TTL_S, ENTITY_KIND_SPEED, POLYGON_COLLISION_RADIUS_SCALE, chunkEntities, damageEntity, entityAnchors,
  applyEntityImpulse, entityAuthority, entityVictimId, initialEntityState, resolvePolygonCollisions, retaliateEntity,
  stepEntity, stepEntityDeterministic,
  type EntityPlayerPose, type EntityState,
} from './entities';
import { getChunkWalls, isSpawnClear, type WallBox } from './maze';
import { hashEntityState } from './aiConsensus';
import type { EntityMessage } from './protocol';
import { EntityWorld } from './entityWorld';

const P = (peerId: string, x: number, z: number): EntityPlayerPose => ({ peerId, x, z });

describe('entityAnchors', () => {
  it('deterministic, includes 2 bosses + AI + polygons, none in spawn plaza', () => {
    const a = entityAnchors();
    expect(a).toEqual(entityAnchors());
    const kinds = new Set(a.map((e) => e.kind));
    expect(kinds.has('boss')).toBe(true);
    expect(kinds.has('ai')).toBe(true);
    expect(kinds.has('polygon')).toBe(true);
    expect(a.filter((e) => e.kind === 'boss').length).toBe(2);
    for (const e of a) {
      if (Math.hypot(e.x, e.z) < 40) throw new Error(`anchor ${e.entityId} inside spawn area`);
    }
  });
});

describe('entityAuthority', () => {
  it('nearest player wins; tie → smaller peer id; empty → null', () => {
    expect(entityAuthority({ x: 0, z: 0 }, [P('b-peer', 10, 0), P('a-peer', 3, 0)])).toBe('a-peer');
    expect(entityAuthority({ x: 0, z: 0 }, [P('b-peer', 5, 0), P('a-peer', -5, 0)])).toBe('a-peer');
    expect(entityAuthority({ x: 0, z: 0 }, [])).toBeNull();
  });
});

describe('stepEntity', () => {
  it('polygon drifts slowly and never fires', () => {
    const e = initialEntityState({ entityId: 'poly-0', kind: 'polygon', x: 300, z: 300, level: 1 });
    let fired = 0;
    const ev = { onFire: () => { fired++; } };
    for (let i = 0; i < 600; i++) stepEntity(e, 1 / 60, [P('p1', 310, 300)], ev);
    expect(fired).toBe(0);
    expect(Math.hypot(e.x - 300, e.z - 300)).toBeLessThan(40); // drifted a little
  });

  it('AI chases an in-aggro player and fires; out-of-aggro it wanders without firing', () => {
    const e = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 200, z: 0, level: 3 });
    const shots: string[] = [];
    const ev = { onFire: (_f: unknown, _d: unknown, t: string) => { shots.push(t); } };
    const far = [P('p1', 900, 900)];
    for (let i = 0; i < 300; i++) stepEntity(e, 1 / 60, far, ev);
    expect(shots.length).toBe(0);
    const near = [P('p1', e.x + 20, e.z)];
    for (let i = 0; i < 300; i++) stepEntity(e, 1 / 60, near, ev);
    expect(shots.length).toBeGreaterThan(0);
    expect(shots.every((s) => s === 'p1')).toBe(true);
    expect(e.turretYaw).toBeCloseTo(Math.PI / 2, 0); // aimed +x at the player
  });

  it('boss spray: Bug Cube emits side shells on some volleys', () => {
    const e = initialEntityState({ entityId: 'boss-bugcub', kind: 'boss', x: 420, z: -260, level: 8 });
    let volleys = 0;
    let total = 0;
    const ev = { onFire: () => { total++; } };
    const players = [P('p1', e.x + 30, e.z)];
    let prev = 0;
    for (let i = 0; i < 60 * 20; i++) {
      stepEntity(e, 1 / 60, players, ev);
      if (total > prev) { volleys++; prev = total; }
    }
    expect(volleys).toBeGreaterThan(2);
    expect(total).toBeGreaterThan(volleys); // sprays add shells beyond 1/volley
  });

  it.each([30, 60, 120])('boss volleys track shots at %i fps, with a safe gap in the radial pattern', (fps) => {
    for (const id of ['boss-bugcub', 'boss-siege']) {
      const boss = initialEntityState({ entityId: id, kind: 'boss', x: 420, z: -260, level: 8 });
      const volleys: number[][] = [];
      const target = P('driver', 435, -260);
      for (let tick = 0; tick < fps * 12; tick++) {
        const rays: number[] = [];
        stepEntity(boss, 1 / fps, [target], {
          onFire: (_, dir) => rays.push(Math.atan2(dir.x, dir.z)),
        });
        if (rays.length) volleys.push(rays);
      }
      expect(volleys.slice(0, 3).map((shots) => shots.length)).toEqual([1, 1, id === 'boss-siege' ? 8 : 3]);
      expect(new Set(volleys[2]).size).toBe(volleys[2].length);
    }
  });

  it('locks the turret during windup so a last-second dodge works', () => {
    const ai = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 200, z: 0, level: 3 });
    ai.fireInS = 0.3;
    const shots: number[] = [];
    for (let i = 0; i < 20; i++) {
      stepEntity(ai, 1 / 60, [P('driver', 212, 10)], { onFire: (_, d) => shots.push(d.x) });
    }
    expect(shots).toEqual([0]);
  });

  describe('events.walls (intact-wall collision + muzzle clamping)', () => {
    const wall = (minX: number, maxX: number, minZ: number, maxZ: number): WallBox => ({
      id: 'test-wall',
      position: [(minX + maxX) / 2, 1, (minZ + maxZ) / 2],
      size: [maxX - minX, 2, maxZ - minZ],
    });
    // True circle-vs-AABB overlap (the expanded-square test would falsely
    // flag the free notch beside a wall corner).
    const insideExpanded = (x: number, z: number, w: WallBox, r: number) => {
      const cx = Math.max(w.position[0] - w.size[0] / 2, Math.min(w.position[0] + w.size[0] / 2, x));
      const cz = Math.max(w.position[2] - w.size[2] / 2, Math.min(w.position[2] + w.size[2] / 2, z));
      return Math.hypot(x - cx, z - cz) < r - 1e-9;
    };

    it('AI flank/chase cannot drive through an intact wall (and wall-blind stepping still can)', () => {
      const w = wall(3.5, 4.5, -10, 10);
      const ai = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0, z: 0, level: 3 });
      ai.fireInS = 999; // stay in the moving/flanking phase
      for (let i = 0; i < 600; i++) {
        stepEntity(ai, 1 / 60, [P('p1', 20, 0)], { walls: [w] });
        expect(insideExpanded(ai.x, ai.z, w, 0.84)).toBe(false);
      }
      expect(ai.x).toBeGreaterThan(2.4); // approached the wall...
      expect(ai.x).toBeLessThan(3.5 - 0.84 + 1e-6); // ...and stopped at its face
      // Negative control: without walls the same chase crosses the wall line.
      const blind = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0, z: 0, level: 3 });
      blind.fireInS = 999;
      for (let i = 0; i < 600; i++) stepEntity(blind, 1 / 60, [P('p1', 20, 0)]);
      expect(blind.x).toBeGreaterThan(4.5);
    });

    it('AI slides along the wall face and navigates around its end instead of sticking', () => {
      const w = wall(3.5, 4.5, -10, 2); // gap at z > 2
      const ai = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0, z: 0, level: 3 });
      ai.fireInS = 999;
      let crossed = false;
      let pastEnd = false;
      for (let i = 0; i < 1800; i++) {
        stepEntity(ai, 1 / 60, [P('p1', 20, 6)], { walls: [w] });
        expect(insideExpanded(ai.x, ai.z, w, 0.84)).toBe(false);
        if (ai.x > 4.5) crossed = true;
        if (ai.z > 2 + 0.84) pastEnd = true; // cleared the wall end + hull radius
      }
      expect(crossed).toBe(true); // slid past the wall end, then through the gap
      expect(pastEnd).toBe(true);
    });

    it('boss flank cannot drive through an intact wall either', () => {
      const w = wall(5.5, 6.5, -12, 12);
      const boss = initialEntityState({ entityId: 'boss-siege', kind: 'boss', x: 0, z: 0, level: 10 });
      boss.fireInS = 999;
      for (let i = 0; i < 900; i++) {
        stepEntity(boss, 1 / 60, [P('p1', 30, 0)], { walls: [w] });
        expect(insideExpanded(boss.x, boss.z, w, 2.31)).toBe(false);
      }
      expect(boss.x).toBeGreaterThan(2.8);
      expect(boss.x).toBeLessThan(5.5 - 2.31 + 1e-6);
    });

    it('polygon wander drift is blocked by an intact wall', () => {
      const w = wall(3.5, 4.5, -10, 10);
      const poly = initialEntityState({ entityId: 'poly-0', kind: 'polygon', x: 0, z: 0, level: 1 });
      // L1 polygon hull radius is scale-derived (1.05 * 0.72 = 0.756).
      const r = 1.05 * poly.scale;
      poly.wanderX = 12; poly.wanderZ = 0;
      for (let i = 0; i < 1200; i++) {
        stepEntity(poly, 1 / 60, [P('p1', 900, 900)], { walls: [w] });
        expect(insideExpanded(poly.x, poly.z, w, r)).toBe(false);
      }
      expect(poly.x).toBeGreaterThan(1.5);
      expect(poly.x).toBeLessThan(3.5 - r + 1e-6);
    });

    it('muzzle spawns on the near side of cover instead of inside the wall', () => {
      const near = wall(1.2, 3, -5, 5); // face inside the nominal 1.76u muzzle
      const ai = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0, z: 0, level: 3 });
      ai.turretYaw = Math.PI / 2; ai.fireInS = 0.01;
      const shots: { x: number; z: number }[] = [];
      stepEntity(ai, 1 / 60, [P('p1', 12, 0)], { walls: [near], onFire: (f) => shots.push(f) });
      expect(shots.length).toBe(1);
      expect(shots[0].x).toBeGreaterThan(0);
      expect(shots[0].x).toBeLessThan(1.2); // near side of the cover face
      expect(shots[0].z).toBeCloseTo(0, 6);
      // Cover beyond the nominal muzzle: spawn unchanged, shell flies to it.
      const far = wall(3, 4, -5, 5);
      const ai2 = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0, z: 0, level: 3 });
      ai2.turretYaw = Math.PI / 2; ai2.fireInS = 0.01;
      const shots2: number[] = [];
      stepEntity(ai2, 1 / 60, [P('p1', 12, 0)], { walls: [far], onFire: (f) => shots2.push(f.x) });
      expect(shots2.length).toBe(1);
      expect(shots2[0]).toBeCloseTo(1.76, 9);
      // Boss special side shells are clamped too.
      const boss = initialEntityState({ entityId: 'boss-bugcub', kind: 'boss', x: 0, z: 0, level: 8 });
      boss.turretYaw = Math.PI / 2; boss.fireInS = 0.01; boss.volley = 2; // next volley is special
      const bossShots: number[] = [];
      stepEntity(boss, 1 / 60, [P('p1', 15, 0)], { walls: [wall(3, 4, -5, 5)], onFire: (f) => bossShots.push(f.x) });
      expect(bossShots.length).toBe(3);
      for (const sx of bossShots) expect(sx).toBeLessThan(3);
    });

    it('deterministic stepping with walls: identical inputs converge bit-identically', () => {
      const walls = [wall(3.5, 4.5, -10, 2)];
      const mk = (): EntityState => {
        const e = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 0, z: 0, level: 4 });
        e.fireInS = 999;
        return e;
      };
      const a = mk(), b = mk();
      for (let i = 0; i < 600; i++) {
        stepEntityDeterministic(a, 1 / 60, [P('p1', 20.03, 6.02)], { walls });
        stepEntityDeterministic(b, 1 / 60, [P('p1', 19.97, 5.98)], { walls });
      }
      expect(b.x).toBeCloseTo(a.x, 6);
      expect(b.z).toBeCloseTo(a.z, 6);
      expect(insideExpanded(a.x, a.z, walls[0], 0.84)).toBe(false);
    });
  });

  it('siege radial rings alternate offset between consecutive specials', () => {
    const boss = initialEntityState({ entityId: 'boss-siege', kind: 'boss', x: 420, z: -260, level: 8 });
    // Offset of each radial ring measured against the (locked) turret yaw
    // at the firing tick: first special = 0, second = half-step (π/8).
    const offsets: number[] = [];
    for (let tick = 0; tick < 60 * 30 && offsets.length < 2; tick++) {
      const rays: number[] = [];
      stepEntity(boss, 1 / 60, [P('driver', 435, -260)], { onFire: (_, dir) => rays.push(Math.atan2(dir.x, dir.z)) });
      if (rays.length >= 8) {
        const d = rays[0] - boss.turretYaw;
        offsets.push(((d % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2));
      }
    }
    expect(offsets.length).toBe(2);
    expect(offsets[0]).toBeCloseTo(0, 5);
    expect(offsets[1]).toBeCloseTo(Math.PI / 8, 5); // half-step offset
  });

  it('damage → death → respawn cycle', () => {
    const e = initialEntityState({ entityId: 'poly-1', kind: 'polygon', x: 100, z: 100, level: 2 });
    expect(damageEntity(e, 10)).toBe(false);
    expect(e.hp).toBeLessThan(e.maxHp);
    expect(damageEntity(e, 99999)).toBe(true);
    expect(e.alive).toBe(false);
    expect(damageEntity(e, 10)).toBe(false); // dead ignores damage
    for (let i = 0; i < 60 * 20 && !e.alive; i++) stepEntity(e, 1 / 60, [], undefined);
    expect(e.alive).toBe(true);
    expect(e.hp).toBe(e.maxHp);
  });

  it('victim id shape for hit-claim routing', () => {
    expect(entityVictimId('boss-bugcub')).toBe('entity:boss-bugcub');
  });
});

describe('ENTITY_KIND_SPEED', () => {
  it('matches the sim speed limits used by witnesses', () => {
    expect(ENTITY_KIND_SPEED).toEqual({ polygon: 0.6, ai: 5.2, boss: 3.2 });
  });
});

describe('stepEntityDeterministic', () => {
  it('two primaries A/B with sub-0.25u jitter converge to the same quantized trajectory/hash', () => {
    const mk = (): EntityState => initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 200, z: 0, level: 3 });
    const a = mk();
    const b = mk();
    // Fixed broadcast pose on the 0.25u grid; each peer's received copy
    // carries sub-grid jitter that quantization must erase identically.
    const jitter = (dx: number, dz: number) => [P('p1', 220 + dx, 0 + dz)];
    for (let i = 0; i < 600; i++) {
      stepEntityDeterministic(a, 1 / 60, jitter(0.05, -0.04));
      stepEntityDeterministic(b, 1 / 60, jitter(-0.06, 0.03));
    }
    expect(b.x).toBeCloseTo(a.x, 6);
    expect(b.z).toBeCloseTo(a.z, 6);
    expect(hashEntityState({ entityId: b.entityId, tick: b.seq, x: b.x, z: b.z, hp: b.hp, maxHp: b.maxHp, alive: b.alive }))
      .toBe(hashEntityState({ entityId: a.entityId, tick: a.seq, x: a.x, z: a.z, hp: a.hp, maxHp: a.maxHp, alive: a.alive }));
  });
});

describe('AI-vs-AI retaliation infighting', () => {
  const rival = (entityId: string, x: number, z: number): EntityPlayerPose => ({ peerId: entityId, x, z });

  it('retaliateEntity records aggro with the full TTL and rejects dead/polygon/self/empty attackers', () => {
    const ai = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
    expect(retaliateEntity(ai, 'ai-0')).toBe(true);
    expect(ai.aggroEntityId).toBe('ai-0');
    expect(ai.aggroTtlS).toBe(AI_RETALIATION_TTL_S);
    expect(AI_RETALIATION_TTL_S).toBe(18);
    // Self-hit and empty attacker are ignored (aggro untouched).
    expect(retaliateEntity(ai, 'ai-1')).toBe(false);
    expect(retaliateEntity(ai, '')).toBe(false);
    expect(ai.aggroEntityId).toBe('ai-0');
    // Dead victims cannot retaliate.
    const dead = initialEntityState({ entityId: 'ai-2', kind: 'ai', x: 0, z: 0, level: 2 });
    dead.alive = false;
    expect(retaliateEntity(dead, 'ai-0')).toBe(false);
    expect(dead.aggroEntityId ?? null).toBeNull();
  });

  it('polygons ignore retaliation entirely (no aggro recorded, never fire at rivals)', () => {
    const poly = initialEntityState({ entityId: 'poly-0', kind: 'polygon', x: 200, z: 0, level: 2 });
    expect(retaliateEntity(poly, 'ai-0')).toBe(false);
    expect(poly.aggroEntityId ?? null).toBeNull();
    expect(poly.aggroTtlS ?? 0).toBe(0);
    let fired = 0;
    for (let i = 0; i < 300; i++) {
      stepEntity(poly, 1 / 60, [P('p1', 210, 0)], {
        otherEntities: [rival('ai-0', 212, 0)],
        onFire: () => { fired++; },
      });
    }
    expect(fired).toBe(0);
  });

  it('retaliating AI B aims & fires at rival AI A even when a player is much nearer', () => {
    const b = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    const shots: string[] = [];
    const ev = {
      otherEntities: [rival('ai-0', 220, 0)],
      onFire: (_f: unknown, _d: unknown, t: string) => { shots.push(t); },
    };
    // Player sits 5u away (well inside normal aggro); rival is 20u east.
    const players = [P('p1', 200, 5)];
    for (let i = 0; i < 60 * 6; i++) stepEntity(b, 1 / 60, players, ev);
    expect(shots.length).toBeGreaterThan(0);
    expect(shots.every((s) => s === 'ai-0')).toBe(true); // never shoots the nearer player
    expect(b.turretYaw).toBeCloseTo(Math.PI / 2, 0); // aimed +x at the rival
    expect(b.aggroEntityId).toBe('ai-0'); // still aggro (TTL not expired)
  });

  it('mutual infighting: A hits B -> B fires at A -> retaliateEntity(A, B) -> A fires back at B', () => {
    const a = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 180, z: 0, level: 3 });
    const b = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
    // A's shell hits B: B retaliates against A.
    expect(retaliateEntity(b, a.entityId)).toBe(true);
    const bShots: string[] = [];
    for (let i = 0; i < 60 * 6 && bShots.length === 0; i++) {
      stepEntity(b, 1 / 60, [P('p1', 900, 900)], {
        otherEntities: [rival(a.entityId, a.x, a.z)],
        onFire: (_f: unknown, _d: unknown, t: string) => { bShots.push(t); },
      });
    }
    expect(bShots).toEqual(['ai-0']);
    // B's return shell hits A: now A retaliates against B and they duel
    // (player is far away, so only retaliation can drive either shot).
    expect(retaliateEntity(a, b.entityId)).toBe(true);
    const aShots: string[] = [];
    for (let i = 0; i < 60 * 6 && aShots.length === 0; i++) {
      stepEntity(a, 1 / 60, [P('p1', 900, 900)], {
        otherEntities: [rival(b.entityId, b.x, b.z)],
        onFire: (_f: unknown, _d: unknown, t: string) => { aShots.push(t); },
      });
    }
    expect(aShots).toEqual(['ai-1']);
  });

  it('rival disappearing from otherEntities clears aggro and falls back to player targeting', () => {
    const b = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    stepEntity(b, 1 / 60, [P('p1', 900, 900)], { otherEntities: [rival('ai-0', 220, 0)] });
    expect(b.aggroEntityId).toBe('ai-0');
    // Rival dies / leaves nearby set: absent next tick -> aggro dropped.
    stepEntity(b, 1 / 60, [P('p1', 900, 900)], { otherEntities: [] });
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
    // A rival beyond 1.6x aggro range also drops aggro immediately.
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    stepEntity(b, 1 / 60, [P('p1', 900, 900)], { otherEntities: [rival('ai-0', b.x + 200, b.z)] });
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
    // Omitting otherEntities entirely behaves like an absent rival.
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    stepEntity(b, 1 / 60, [P('p1', 900, 900)]);
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
  });

  it('TTL expiry clears aggro cleanly (and death clears it too)', () => {
    const b = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    b.aggroTtlS = 0.02; // expires within two 1/60 ticks
    for (let i = 0; i < 3; i++) {
      stepEntity(b, 1 / 60, [P('p1', 900, 900)], { otherEntities: [rival('ai-0', 220, 0)] });
    }
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
    // Death via damageEntity clears any live aggro.
    expect(retaliateEntity(b, 'ai-0')).toBe(true);
    expect(damageEntity(b, 99999)).toBe(true);
    expect(b.alive).toBe(false);
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
    // Respawn also starts clean.
    b.respawnInS = 0.01;
    stepEntity(b, 1 / 60, [], undefined);
    expect(b.alive).toBe(true);
    expect(b.aggroEntityId).toBeNull();
    expect(b.aggroTtlS).toBe(0);
  });

  it('stepEntityDeterministic stays bit-identical with jittered otherEntities poses', () => {
    const mk = (): EntityState => {
      const e = initialEntityState({ entityId: 'ai-1', kind: 'ai', x: 200, z: 0, level: 3 });
      expect(retaliateEntity(e, 'ai-0')).toBe(true);
      return e;
    };
    const a = mk();
    const b = mk();
    const jitter = (dx: number, dz: number) => [rival('ai-0', 220 + dx, 0 + dz)];
    for (let i = 0; i < 600; i++) {
      stepEntityDeterministic(a, 1 / 60, [P('p1', 900, 900)], { otherEntities: jitter(0.05, -0.04) });
      stepEntityDeterministic(b, 1 / 60, [P('p1', 900, 900)], { otherEntities: jitter(-0.06, 0.03) });
    }
    expect(b.x).toBeCloseTo(a.x, 6);
    expect(b.z).toBeCloseTo(a.z, 6);
    expect(b.turretYaw).toBeCloseTo(a.turretYaw, 6);
    expect(hashEntityState({ entityId: b.entityId, tick: b.seq, x: b.x, z: b.z, hp: b.hp, maxHp: b.maxHp, alive: b.alive }))
      .toBe(hashEntityState({ entityId: a.entityId, tick: a.seq, x: a.x, z: a.z, hp: a.hp, maxHp: a.maxHp, alive: a.alive }));
  });
});

describe('chunkEntities', () => {
  const insideWallPadded = (x: number, z: number, w: WallBox, pad: number) =>
    x >= w.position[0] - w.size[0] / 2 - pad && x <= w.position[0] + w.size[0] / 2 + pad &&
    z >= w.position[2] - w.size[2] / 2 - pad && z <= w.position[2] + w.size[2] / 2 + pad;

  it('deterministic multi-spawn: 2-4 polygons in EVERY chunk, >=8u apart, spawn-clear, wall-clear, inside chunk', () => {
    let chunksChecked = 0;
    for (let cx = -6; cx <= 6; cx++) {
      for (let cz = -6; cz <= 6; cz++) {
        const got = chunkEntities(cx, cz);
        expect(got).toEqual(chunkEntities(cx, cz));
        const polys = got.filter((e) => e.kind === 'polygon');
        expect(polys.length).toBeGreaterThanOrEqual(2);
        expect(polys.length).toBeLessThanOrEqual(4);
        expect(new Set(polys.map((e) => e.entityId)).size).toBe(polys.length);
        for (const e of polys) expect(e.entityId).toMatch(new RegExp(`^chunk-${cx}-${cz}-p\\d$`));
        const walls = getChunkWalls(cx, cz);
        for (const e of got) {
          expect(isSpawnClear(e.x, e.z)).toBe(false);
          expect(Math.floor(e.x / 48)).toBe(cx);
          expect(Math.floor(e.z / 48)).toBe(cz);
          for (const w of walls) expect(insideWallPadded(e.x, e.z, w, 2.2)).toBe(false);
        }
        for (let i = 0; i < polys.length; i++)
          for (let j = i + 1; j < polys.length; j++)
            expect(Math.hypot(polys[i].x - polys[j].x, polys[i].z - polys[j].z)).toBeGreaterThanOrEqual(8);
        chunksChecked++;
      }
    }
    expect(chunksChecked).toBe(13 * 13);
  });

  it('polygons scatter right around spawn (outside the 12u disc) while AI stays >=96u out', () => {
    const nearSpawn = chunkEntities(0, 0).filter((e) => e.kind === 'polygon');
    expect(nearSpawn.length).toBeGreaterThanOrEqual(2);
    for (const e of chunkEntities(0, 0)) expect(Math.hypot(e.x, e.z)).toBeGreaterThanOrEqual(12);
    let aiSeen = 0;
    for (let cx = -8; cx <= 8; cx++) {
      for (let cz = -8; cz <= 8; cz++) {
        for (const e of chunkEntities(cx, cz)) {
          if (e.kind === 'ai') {
            aiSeen++;
            expect(e.entityId).toBe(`chunk-${cx}-${cz}-ai`);
            expect(Math.hypot(e.x, e.z)).toBeGreaterThanOrEqual(96);
          }
        }
      }
    }
    expect(aiSeen).toBeGreaterThan(0); // ~1 in 4 chunks hosts a scout somewhere
  });

  it('polygon tier stats scale hp/scale/value and pin crisp names', () => {
    const expected: Record<number, { hp: number; scale: number; value: number; name: string }> = {
      1: { hp: 45, scale: 0.72, value: 30, name: 'Triangle' },
      2: { hp: 95, scale: 0.95, value: 65, name: 'Square' },
      3: { hp: 185, scale: 1.25, value: 130, name: 'Pentagon' },
      4: { hp: 360, scale: 1.65, value: 260, name: 'Alpha Crystal' },
    };
    for (const [lvl, t] of Object.entries(expected)) {
      const e = initialEntityState({ entityId: `chunk-0-0-p0`, kind: 'polygon', x: 100, z: 100, level: Number(lvl) });
      expect(e.hp).toBe(t.hp);
      expect(e.maxHp).toBe(t.hp);
      expect(e.scale).toBe(t.scale);
      expect(e.value).toBe(t.value);
      expect(e.name).toBe(t.name);
    }
    // Spawned chunk polygons carry only tier levels 1-4 with scaling stats.
    for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
      for (const a of chunkEntities(cx, cz)) {
        if (a.kind !== 'polygon') continue;
        expect(a.level).toBeGreaterThanOrEqual(1);
        expect(a.level).toBeLessThanOrEqual(4);
        const s = initialEntityState(a);
        expect(s.hp).toBe(expected[a.level].hp);
        expect(s.value).toBe(expected[a.level].value);
      }
    }
  });

  it('pure function of (chunk, seed): different seed may differ, same seed stable', () => {
    expect(chunkEntities(3, -2, 999)).toEqual(chunkEntities(3, -2, 999));
  });

  it('spawns procedural Bug Cube and Siege Turtle bosses across chunks >=110u out and keeps anchor bosses reachable', () => {
    const anchors = entityAnchors().filter((e) => e.kind === 'boss');
    expect(anchors.length).toBe(2);
    for (const b of anchors) {
      expect(Math.hypot(b.x, b.z)).toBeLessThan(200);
      expect(Math.hypot(b.x, b.z)).toBeGreaterThan(80);
    }
    let bugCubes = 0;
    let siegeTurtles = 0;
    for (let cx = -8; cx <= 8; cx++) {
      for (let cz = -8; cz <= 8; cz++) {
        for (const e of chunkEntities(cx, cz)) {
          if (e.kind !== 'boss') continue;
          expect(Math.hypot(e.x, e.z)).toBeGreaterThanOrEqual(110);
          const st = initialEntityState(e);
          if (e.entityId.endsWith('-boss-siege')) {
            siegeTurtles++;
            expect(st.name).toBe('Siege Turtle');
          } else {
            bugCubes++;
            expect(st.name).toBe('Bug Cube');
          }
          expect(st.hp).toBeGreaterThanOrEqual(1000);
        }
      }
    }
    expect(bugCubes).toBeGreaterThan(5);
    expect(siegeTurtles).toBeGreaterThan(5);
  });
});

describe('polygon-vs-polygon collisions', () => {
  const poly = (entityId: string, x: number, z: number, level = 1): EntityState =>
    initialEntityState({ entityId, kind: 'polygon', x, z, level });
  const minDist = (a: EntityState, b: EntityState) =>
    (a.scale + b.scale) * POLYGON_COLLISION_RADIUS_SCALE + 0.25;
  const dist = (a: EntityState, b: EntityState) => Math.hypot(b.x - a.x, b.z - a.z);
  const wall = (id: string, minX: number, maxX: number, minZ: number, maxZ: number): WallBox => ({
    id,
    position: [(minX + maxX) / 2, 1, (minZ + maxZ) / 2],
    size: [maxX - minX, 2, maxZ - minZ],
  });
  // True circle-vs-AABB penetration for a hull radius at (x, z).
  const penOf = (x: number, z: number, r: number, w: WallBox) => {
    const cx = Math.max(w.position[0] - w.size[0] / 2, Math.min(w.position[0] + w.size[0] / 2, x));
    const cz = Math.max(w.position[2] - w.size[2] / 2, Math.min(w.position[2] + w.size[2] / 2, z));
    return r - Math.hypot(x - cx, z - cz);
  };

  it('collision radius scale is pinned at 1.15', () => {
    expect(POLYGON_COLLISION_RADIUS_SCALE).toBe(1.15);
  });

  it('overlapping polygons push apart to >= minDist; separated pairs are untouched', () => {
    const a = poly('poly-a', 0, 0, 2);
    const b = poly('poly-b', 1, 0, 2); // 1u apart, minDist ~2.435
    const c = poly('poly-c', 40, 0, 2); // far away: no interaction
    const resolved = resolvePolygonCollisions([a, b, c]);
    expect(resolved).toBeGreaterThanOrEqual(1);
    expect(dist(a, b)).toBeGreaterThanOrEqual(minDist(a, b) - 1e-9);
    expect(c.x).toBe(40);
    expect(c.z).toBe(0);
    // A second call on already-separated pairs resolves nothing.
    expect(resolvePolygonCollisions([a, b, c])).toBe(0);
  });

  it('coincident polygons separate deterministically with zero NaN', () => {
    const a = poly('poly-a', 10, 10, 3);
    const b = poly('poly-b', 10, 10, 3);
    const twinA = poly('poly-a', 10, 10, 3);
    const twinB = poly('poly-b', 10, 10, 3);
    resolvePolygonCollisions([a, b]);
    resolvePolygonCollisions([twinA, twinB]);
    for (const e of [a, b]) {
      expect(Number.isFinite(e.x)).toBe(true);
      expect(Number.isFinite(e.z)).toBe(true);
      expect(Number.isFinite(e.wanderX)).toBe(true);
      expect(Number.isFinite(e.wanderZ)).toBe(true);
    }
    expect(dist(a, b)).toBeGreaterThanOrEqual(minDist(a, b) - 1e-9);
    // Identical inputs -> identical hashed separation direction.
    expect(a.x).toBe(twinA.x);
    expect(a.z).toBe(twinA.z);
    expect(b.x).toBe(twinB.x);
    expect(b.z).toBe(twinB.z);
  });

  it('heavier Alpha Crystal moves less than the lighter Triangle (inverse-mass split)', () => {
    const alpha = poly('poly-alpha', 0, 0, 4);
    const tri = poly('poly-tri', 0.5, 0, 1);
    resolvePolygonCollisions([alpha, tri]);
    const movedAlpha = Math.hypot(alpha.x - 0, alpha.z - 0);
    const movedTri = Math.hypot(tri.x - 0.5, tri.z - 0);
    expect(movedAlpha).toBeGreaterThan(0);
    expect(movedTri).toBeGreaterThan(movedAlpha);
    // Push ratio follows area mass (scale^2): tri moves ~alphaScale^2/triScale^2
    // times farther (at least the majority of the overlap).
    const overlap = minDist(alpha, tri) - 0.5;
    expect(movedTri).toBeCloseTo(overlap * (alpha.scale ** 2) / (alpha.scale ** 2 + tri.scale ** 2), 6);
    expect(movedAlpha).toBeCloseTo(overlap * (tri.scale ** 2) / (alpha.scale ** 2 + tri.scale ** 2), 6);
    expect(dist(alpha, tri)).toBeGreaterThanOrEqual(minDist(alpha, tri) - 1e-9);
  });

  it('a cluster pair resolves without shoving a polygon into a wall', () => {
    // Vertical wall face at x = 5; hull radius = 1.05 * scale.
    const w = wall('w', 5, 7, -20, 20);
    const a = poly('poly-a', 3.0, 0, 1);
    const b = poly('poly-b', 4.2, 0, 1); // between a and the wall, overlapping a
    // Precondition: b starts clear of the wall (hull 0.756 from 4.2 -> face at 5).
    expect(penOf(b.x, b.z, 1.05 * b.scale, w)).toBeLessThanOrEqual(0);
    resolvePolygonCollisions([a, b], [w]);
    // The wall-side polygon must never end up penetrating the wall.
    expect(penOf(a.x, a.z, 1.05 * a.scale, w)).toBeLessThanOrEqual(1e-9);
    expect(penOf(b.x, b.z, 1.05 * b.scale, w)).toBeLessThanOrEqual(1e-9);
    // Separation still made progress where the wall allows it.
    expect(Math.hypot(b.x - 4.2, b.z)).toBeGreaterThan(0);
  });

  it('dead polygons and non-polygon (ai/boss) entities are untouched', () => {
    const alive = poly('poly-a', 0, 0, 1);
    const dead = poly('poly-dead', 0.2, 0, 1);
    dead.alive = false;
    const ai = initialEntityState({ entityId: 'ai-0', kind: 'ai', x: 0.1, z: 0, level: 3 });
    const boss = initialEntityState({ entityId: 'boss-bugcub', kind: 'boss', x: -0.1, z: 0, level: 8 });
    const before = [alive, dead, ai, boss].map((e) => [e.x, e.z]);
    const resolved = resolvePolygonCollisions([alive, dead, ai, boss]);
    expect(resolved).toBe(0);
    [alive, dead, ai, boss].forEach((e, i) => {
      expect(e.x).toBe(before[i][0]);
      expect(e.z).toBe(before[i][1]);
    });
  });

  it('wander targets pulling a pair together are nudged apart', () => {
    const a = poly('poly-a', 0, 0, 2);
    const b = poly('poly-b', 1, 0, 2);
    // Both wander targets sit between them (each pulling its polygon
    // into the other): without the nudge they would drift straight
    // back into a clump next tick.
    a.wanderX = 0.5; a.wanderZ = 0;
    b.wanderX = 0.5; b.wanderZ = 0;
    resolvePolygonCollisions([a, b]);
    expect(dist(a, b)).toBeGreaterThanOrEqual(minDist(a, b) - 1e-9);
    // Targets nudged apart along the separation axis: a's target moves
    // west of its start, b's moves east, so they end farther apart
    // than the shared 0.5 they started at.
    expect(a.wanderX).toBeLessThan(0.5);
    expect(b.wanderX).toBeGreaterThan(0.5);
    expect(b.wanderX - a.wanderX).toBeGreaterThan(1);
  });

  it('deterministic across reversed input array order (sorted by entityId)', () => {
    const mk = () => [
      poly('poly-c', 0.4, 0.2, 3),
      poly('poly-a', 0, 0, 1),
      poly('poly-b', 0.8, -0.3, 4),
      poly('poly-d', 5, 5, 2),
    ];
    const forward = mk();
    const reversed = mk().reverse();
    const n1 = resolvePolygonCollisions(forward);
    const n2 = resolvePolygonCollisions(reversed);
    expect(n1).toBe(n2);
    expect(n1).toBeGreaterThan(0);
    const byId = (list: EntityState[]) => new Map(list.map((e) => [e.entityId, e]));
    const f = byId(forward), r = byId(reversed);
    for (const id of ['poly-a', 'poly-b', 'poly-c', 'poly-d']) {
      expect(r.get(id)!.x).toBe(f.get(id)!.x);
      expect(r.get(id)!.z).toBe(f.get(id)!.z);
      expect(r.get(id)!.wanderX).toBe(f.get(id)!.wanderX);
      expect(r.get(id)!.wanderZ).toBe(f.get(id)!.wanderZ);
    }
    // The overlapping trio ends pairwise separated (or as separated as
    // the iterated solver gets them in 2 passes).
    expect(dist(f.get('poly-a')!, f.get('poly-b')!)).toBeGreaterThan(1.5);
  });

  it('iterations are clamped to [1, 4] and more iterations resolve deeper clumps', () => {
    const clump = () => [poly('poly-a', 0, 0, 2), poly('poly-b', 0.3, 0, 2), poly('poly-c', 0.6, 0, 2)];
    const one = clump();
    const four = clump();
    const n1 = resolvePolygonCollisions(one, undefined, 1);
    const n4 = resolvePolygonCollisions(four, undefined, 4);
    expect(n4).toBeGreaterThanOrEqual(n1);
    // Junk iteration counts clamp instead of throwing / looping forever.
    expect(resolvePolygonCollisions(clump(), undefined, Number.NaN)).toBeGreaterThan(0);
    expect(resolvePolygonCollisions(clump(), undefined, 0)).toBeGreaterThan(0);
    expect(resolvePolygonCollisions(clump(), undefined, 99)).toBeGreaterThan(0);
  });

  it('stepEntity with otherPolygons steers an overlapping polygon apart (and stays wall-safe)', () => {
    const e = poly('poly-a', 0, 0, 2);
    e.wanderX = 0.5; e.wanderZ = 0; // drifting into the neighbour
    const others = [{ entityId: 'poly-b', x: 0.5, z: 0, scale: 0.95 }];
    for (let i = 0; i < 30; i++) stepEntity(e, 1 / 60, [P('p1', 900, 900)], { otherPolygons: others });
    const d = Math.hypot(e.x - 0.5, e.z - 0);
    expect(d).toBeGreaterThan(1.5); // pushed well clear of the neighbour's centre
    expect(Number.isFinite(e.x)).toBe(true);
    // Without otherPolygons the legacy drift is unchanged (walks toward wander).
    const lone = poly('poly-a', 0, 0, 2);
    lone.wanderX = 6; lone.wanderZ = 0;
    for (let i = 0; i < 30; i++) stepEntity(lone, 1 / 60, [P('p1', 900, 900)], {});
    expect(lone.x).toBeGreaterThan(0.1);
    // Wall-safe: separation never pushes the stepping polygon into a wall.
    const w = wall('w', 3.5, 4.5, -10, 10);
    const nearWall = poly('poly-a', 2.6, 0, 2);
    nearWall.wanderX = 9; nearWall.wanderZ = 0;
    const wallOthers = [{ entityId: 'poly-b', x: 2.2, z: 0, scale: 0.95 }]; // west neighbour shoves it east, into the wall side
    for (let i = 0; i < 30; i++) {
      stepEntity(nearWall, 1 / 60, [P('p1', 900, 900)], { walls: [w], otherPolygons: wallOthers });
      expect(penOf(nearWall.x, nearWall.z, 1.05 * nearWall.scale, w)).toBeLessThanOrEqual(1e-9);
    }
  });
});

const emsg = (over: Partial<EntityMessage> = {}): EntityMessage => ({
  kind: 'entity', peerId: 'auth-1', entityId: 'boss-bugcub', entityKind: 'boss', name: 'Bug Cube',
  seq: 1, t: 10_000, x: 420, z: -260, hullYaw: 0, turretYaw: 0, speed: 0,
  hp: 900, maxHp: 900, alive: true, level: 8, scale: 2.2, value: 400, ...over,
});

describe('EntityWorld authority failover', () => {
  it('new publisher takes over cleanly (authorityOf switches, poses keep flowing)', () => {
    let now = 10_000;
    const w = new EntityWorld(() => now);
    w.applyEntity(emsg({ seq: 1, t: now }));
    now += 16; w.applyEntity(emsg({ seq: 2, t: now, x: 421 }));
    expect(w.authorityOf('boss-bugcub')).toBe('auth-1');
    // Failover: auth-1 untrusted/gone; witness auth-2 seeds from latest seen pose.
    now += 16; w.applyEntity(emsg({ peerId: 'auth-2', seq: 3, t: now, x: 422 }));
    expect(w.authorityOf('boss-bugcub')).toBe('auth-2');
    const poses = w.poses(now);
    expect(poses.length).toBe(1);
    expect(poses[0].entityId).toBe('boss-bugcub');
    expect(poses[0].name).toBe('Bug Cube');
  });

  it('applyEntityWithValidation admits honest successor snapshots, rejects teleport/heal/wrong-authority', () => {
    let now = 10_000;
    const w = new EntityWorld(() => now);
    expect(w.applyEntityWithValidation(emsg({ seq: 1, t: now }), 'auth-1')).toEqual({ accepted: true });
    now += 500;
    expect(w.applyEntityWithValidation(emsg({ seq: 2, t: now, x: 421, hp: 850 }), 'auth-1').accepted).toBe(true);
    // Teleport: 500u in 16ms.
    now += 16;
    const tele = w.applyEntityWithValidation(emsg({ seq: 3, t: now, x: 900, hp: 850 }), 'auth-1');
    expect(tele.accepted).toBe(false);
    expect(tele.violation).toBe('speed-teleport');
    expect(w.get('boss-bugcub')?.x).toBe(421); // state untouched by rejection
    // Heal spoof while alive.
    now += 16;
    expect(w.applyEntityWithValidation(emsg({ seq: 3, t: now, x: 421, hp: 900 }), 'auth-1').violation).toBe('hp-heal');
    // Wrong publisher vs the elected authority.
    expect(w.applyEntityWithValidation(emsg({ peerId: 'rogue', seq: 3, t: now, x: 421 }), 'auth-1'))
      .toEqual({ accepted: false, violation: 'unexpected-authority' });
    // Failover: new elected primary admitted with a reset buffer (seq may continue).
    expect(w.applyEntityWithValidation(emsg({ peerId: 'auth-2', seq: 3, t: now, x: 421.5, hp: 850 }), 'auth-2').accepted).toBe(true);
    expect(w.authorityOf('boss-bugcub')).toBe('auth-2');
  });

  it('applyEntity stays backwards-compatible for same-publisher feeds', () => {
    const w = new EntityWorld(() => 5000);
    w.applyEntity(emsg({ seq: 1, t: 5000 }));
    w.applyEntity(emsg({ seq: 2, t: 5016, x: 421 }));
    expect(w.authorityOf('boss-bugcub')).toBe('auth-1');
    expect(w.poses(5016).length).toBe(1);
  });
});

describe('entity impulse motion', () => {
  const polygon = () => initialEntityState({ entityId: 'wedge', kind: 'polygon', level: 1, x: 0, z: 0 });

  it('slides and reflects only the wall-normal velocity, even across a thin wall at maximum speed', () => {
    const e = polygon();
    const wall: WallBox = { id: 'slab', position: [1.5, 1, 0], size: [0.05, 2, 10] };
    applyEntityImpulse(e, 24, 10);
    stepEntity(e, 0.1, [], { walls: [wall] });
    expect(e.x).toBeGreaterThan(0);
    expect(e.x + e.scale * 1.05).toBeLessThanOrEqual(1.475);
    expect(e.pushVx).toBeCloseTo(-24 * 0.45 * Math.exp(-0.42));
    expect(e.pushVz).toBeCloseTo(10 * Math.exp(-0.42));
    const x = e.x;
    stepEntity(e, 0.1, [], { walls: [wall] });
    expect(e.x).toBeLessThan(x);
  });

  it('adds and caps repeated pushes without changing their direction', () => {
    const e = polygon();
    applyEntityImpulse(e, 12, 16, 3);
    applyEntityImpulse(e, 12, 16, 4);
    expect(e.pushVx).toBeCloseTo(15.6);
    expect(e.pushVz).toBeCloseTo(20.8);
    expect(e.pushSpin).toBe(7);
    stepEntity(e, 0.1, []);
    expect(e.hullYaw).toBeCloseTo(0.7);
    for (let i = 0; i < 30; i++) stepEntity(e, 0.1, []);
    expect(e).toMatchObject({ pushVx: 0, pushVz: 0, pushSpin: 0 });
  });

  it('tumbles in a ballistic arc with lighter drag, bounces once and settles flat', () => {
    const e = polygon();
    applyEntityImpulse(e, 12, 0, 5, 10, 1.2);
    stepEntity(e, 0.1, []);
    expect(e.airY).toBeCloseTo(0.88);
    expect(e.airVy).toBeCloseTo(7.6);
    expect(e.pushVx).toBeCloseTo(12 * Math.exp(-0.11));
    expect(e.hullYaw).toBeCloseTo(0.5);
    expect(e.tiltZ).toBeGreaterThan(0);
    let bounces = 0;
    for (let i = 0; i < 120; i++) {
      const vy = e.airVy ?? 0;
      stepEntity(e, 1 / 60, []);
      expect(e.airY).toBeGreaterThanOrEqual(0);
      if (vy < 0 && (e.airVy ?? 0) > 0) {
        bounces++;
        expect(e.airVy).toBeCloseTo((0.4 - vy) * 0.32);
      }
    }
    expect(bounces).toBe(1);
    expect(e).toMatchObject({ airY: 0, airVy: 0, tiltX: 0, tiltZ: 0 });
  });

  it('clears motion on death and ignores blows to a dead entity', () => {
    const e = polygon();
    applyEntityImpulse(e, 10, 10, 4, 8, 1);
    damageEntity(e, 1000);
    stepEntity(e, 0.1, []);
    applyEntityImpulse(e, 10, 10, 4, 8, 1);
    expect(e).toMatchObject({ x: 0, z: 0, pushVx: 0, pushVz: 0, airVy: 0, pushSpin: 0, tiltX: 0 });
  });

  it('leaves untouched entities on their original path without adding motion state', () => {
    const e = polygon();
    for (let i = 0; i < 10; i++) stepEntity(e, 0.1, [P('nearby', 0, 10)]);
    expect(e.x).toBe(0);
    expect(e.z).toBeCloseTo(0.6);
    expect(e.hullYaw).toBe(0);
    expect(e.speed).toBeCloseTo(0.6);
    expect(Object.keys(e)).toEqual(Object.keys(polygon()));
  });
});
