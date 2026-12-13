import { describe, expect, it } from 'vitest';
import {
  SnapshotBuffer,
  decodeMessage,
  encodeMessage,
  lerpAngle,
  type StateMessage,
} from './protocol';

const state = (over: Partial<StateMessage>): StateMessage => ({
  kind: 'state',
  peerId: 'peer-a',
  seq: 1,
  t: 1000,
  name: 'A',
  color: '#5dade2',
  x: 0,
  z: 0,
  hullYaw: 0,
  turretYaw: 0,
  speed: 0,
  hp: 100,
  alive: true,
  ...over,
});

describe('message codec', () => {
  it('round-trips every message kind', () => {
    const msgs = [
      state({}),
      { kind: 'fire' as const, peerId: 'p', name: 'A', seq: 2, t: 1, from: { x: 1, y: 2, z: 3 }, dir: { x: 0, y: 0, z: -1 } },
      { kind: 'hit' as const, victim: 'v', shooter: 's', shooterName: 'S', damage: 34 },
      { kind: 'bye' as const, peerId: 'p' },
    ];
    for (const m of msgs) expect(decodeMessage(encodeMessage(m))).toEqual(m);
  });

  it('rejects garbage and unknown kinds', () => {
    expect(decodeMessage(new TextEncoder().encode('not json'))).toBeNull();
    expect(decodeMessage(new TextEncoder().encode('{"kind":"bogus"}'))).toBeNull();
    expect(decodeMessage(new TextEncoder().encode('42'))).toBeNull();
  });
});

describe('SnapshotBuffer', () => {
  it('interpolates between snapshots at render time - delay', () => {
    const buf = new SnapshotBuffer(120);
    buf.push(state({ seq: 1, t: 1000, x: 0, z: 0, hullYaw: 0, turretYaw: 0 }));
    buf.push(state({ seq: 2, t: 1100, x: 10, z: 0, hullYaw: Math.PI / 2, turretYaw: 1 }));
    const pose = buf.sample(1170); // target = 1050, halfway
    expect(pose).not.toBeNull();
    expect(pose!.x).toBeCloseTo(5);
    expect(pose!.hullYaw).toBeCloseTo(Math.PI / 4);
    expect(pose!.turretYaw).toBeCloseTo(0.5);
    expect(pose!.extrapolating).toBe(false);
  });

  it('extrapolates past the newest snapshot, capped at 1s', () => {
    const buf = new SnapshotBuffer(120);
    // heading yaw=PI/2 => forward +X, speed 10
    buf.push(state({ seq: 1, t: 1000, x: 0, z: 0, hullYaw: Math.PI / 2, speed: 10 }));
    const pose = buf.sample(1500); // target 1380 => 0.38s of extrapolation
    expect(pose!.x).toBeCloseTo(3.8);
    expect(pose!.extrapolating).toBe(true);
    const far = buf.sample(999999);
    expect(far!.x).toBeCloseTo(10); // capped
  });

  it('drops out-of-order and duplicate sequences', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 5, t: 1000, x: 5 }));
    buf.push(state({ seq: 4, t: 900, x: 4 }));
    buf.push(state({ seq: 5, t: 1000, x: 99 }));
    expect(buf.size).toBe(1);
    expect(buf.latest?.x).toBe(5);
  });

  it('wraps yaw the short way across the -PI/PI seam', () => {
    const buf = new SnapshotBuffer(100);
    buf.push(state({ seq: 1, t: 1000, hullYaw: Math.PI - 0.1 }));
    buf.push(state({ seq: 2, t: 1100, hullYaw: -Math.PI + 0.1 }));
    const pose = buf.sample(1150); // halfway => ~ PI (or -PI)
    expect(Math.abs(Math.sin(pose!.hullYaw))).toBeLessThan(0.01);
    expect(Math.cos(pose!.hullYaw)).toBeCloseTo(-1);
  });

  it('returns null when empty', () => {
    expect(new SnapshotBuffer().sample(0)).toBeNull();
  });
});

describe('lerpAngle', () => {
  it('takes the shortest arc', () => {
    const v = lerpAngle(3.0, -3.0, 0.5);
    expect(Math.abs(v)).toBeGreaterThan(3.0); // went the short way around PI
    expect(lerpAngle(0, 1, 0.25)).toBeCloseTo(0.25);
  });
});
