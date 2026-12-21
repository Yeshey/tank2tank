import { describe, expect, it } from 'vitest';
import {
  ENTITY_KIND_SPEED, chunkEntities, damageEntity, entityAnchors, entityAuthority, entityVictimId,
  initialEntityState, stepEntity, stepEntityDeterministic,
  type EntityPlayerPose, type EntityState,
} from './entities';
import { isSpawnClear } from './maze';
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

describe('chunkEntities', () => {
  it('deterministic, ≤1 per chunk, never in spawn plaza/avenue, clear of central anchors', () => {
    const anchors = entityAnchors();
    let spawned = 0;
    for (let cx = -6; cx <= 6; cx++) {
      for (let cz = -6; cz <= 6; cz++) {
        const got = chunkEntities(cx, cz);
        expect(got).toEqual(chunkEntities(cx, cz));
        expect(got.length).toBeLessThanOrEqual(1);
        for (const e of got) {
          spawned++;
          expect(isSpawnClear(e.x, e.z)).toBe(false);
          expect(Math.hypot(e.x - 0, e.z - 0)).toBeGreaterThan(20);
          // inside its own chunk (chunk = 48u)
          expect(Math.floor(e.x / 48)).toBe(cx);
          expect(Math.floor(e.z / 48)).toBe(cz);
          for (const a of anchors) expect(Math.hypot(a.x - e.x, a.z - e.z)).toBeGreaterThanOrEqual(24);
          expect(['polygon', 'ai']).toContain(e.kind);
        }
      }
    }
    expect(spawned).toBeGreaterThan(0); // ambient life exists somewhere in the sweep
  });

  it('pure function of (chunk, seed): different seed may differ, same seed stable', () => {
    expect(chunkEntities(3, -2, 999)).toEqual(chunkEntities(3, -2, 999));
  });

  it('never spawns chunk entities within 96u of spawn (no AI spawn-camping)', () => {
    for (let cx = -3; cx <= 3; cx++) {
      for (let cz = -3; cz <= 3; cz++) {
        for (const e of chunkEntities(cx, cz)) {
          expect(Math.hypot(e.x, e.z)).toBeGreaterThanOrEqual(96);
        }
      }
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
