import { describe, expect, it } from 'vitest';
import {
  damageEntity, entityAnchors, entityAuthority, entityVictimId, initialEntityState, stepEntity,
  type EntityPlayerPose,
} from './entities';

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
