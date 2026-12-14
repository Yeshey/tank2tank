import { describe, expect, it } from 'vitest';
import {
  SnapshotBuffer,
  decodeMessage,
  encodeMessage,
  isNetMessage,
  lerpAngle,
  type NetMessage,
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

  // Wire-validation (#29953659 Lane 0): gossipsub is untrusted — a bare
  // kind check admitted payloads that poisoned consumers (NaN/heal hp,
  // Infinity poses, missing fire vectors). Every field consumers read
  // must be present and finite; hit damage must be a sane positive.
  it('rejects malformed hit claims (missing/zero/negative/huge/string damage, missing ids)', () => {
    const hit = (over: Record<string, unknown>) =>
      decodeMessage(new TextEncoder().encode(JSON.stringify({ kind: 'hit', victim: 'v', shooter: 's', shooterName: 'S', damage: 34, ...over })));
    expect(hit({})).not.toBeNull();
    expect(hit({ damage: undefined })).toBeNull(); // JSON drops the key -> missing damage
    expect(hit({ damage: 0 })).toBeNull();
    expect(hit({ damage: -50 })).toBeNull(); // negative damage healed past MAX_HP
    expect(hit({ damage: 1001 })).toBeNull(); // insta-kill spoof cap
    expect(hit({ damage: '34' })).toBeNull();
    expect(hit({ victim: '' })).toBeNull();
    expect(hit({ victim: 123 })).toBeNull();
    expect(hit({ shooter: undefined })).toBeNull();
    expect(hit({ shooterName: 7 })).toBeNull();
    // Infinity damage arrives as 1e999 in JSON text (JSON.stringify would null it)
    expect(decodeMessage(new TextEncoder().encode('{"kind":"hit","victim":"v","shooter":"s","shooterName":"S","damage":1e999}'))).toBeNull();
    expect(isNetMessage({ kind: 'hit', victim: 'v', shooter: 's', shooterName: 'S' })).toBe(false);
  });

  it('rejects malformed state (Infinity pose, string hp, non-boolean alive, empty peerId)', () => {
    expect(decodeMessage(encodeMessage(state({})))).not.toBeNull();
    expect(decodeMessage(new TextEncoder().encode('{"kind":"state","peerId":"p","seq":1,"t":0,"name":"A","color":"#fff","x":1e999,"z":0,"hullYaw":0,"turretYaw":0,"speed":0,"hp":100,"alive":true}'))).toBeNull();
    expect(isNetMessage(state({ hp: 'full' as unknown as number }))).toBe(false);
    expect(isNetMessage(state({ alive: 1 as unknown as boolean }))).toBe(false);
    expect(isNetMessage(state({ peerId: '' }))).toBe(false);
    expect(isNetMessage(state({ x: NaN }))).toBe(false);
    expect(isNetMessage(state({ speed: Infinity }))).toBe(false);
    // extra unknown fields stay tolerated (forward-compatible)
    expect(isNetMessage({ ...state({}), futureField: 1 })).toBe(true);
  });

  it('rejects malformed fire (missing/partial from, zero dir, empty peerId)', () => {
    const fire = { kind: 'fire' as const, peerId: 'p', name: 'A', seq: 1, t: 0, from: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
    expect(isNetMessage(fire)).toBe(true);
    expect(isNetMessage({ ...fire, from: undefined })).toBe(false);
    expect(isNetMessage({ ...fire, from: { x: 0, y: 0 } })).toBe(false);
    expect(isNetMessage({ ...fire, dir: { x: 0, y: 0, z: 0 } })).toBe(false); // zero dir never fires
    expect(isNetMessage({ ...fire, peerId: '' })).toBe(false);
    expect(isNetMessage({ ...fire, dir: { x: Infinity, y: 0, z: 0 } })).toBe(false);
  });

  it('rejects malformed bye (missing/non-string peerId); accepts valid kinds', () => {
    expect(isNetMessage({ kind: 'bye', peerId: 'p' })).toBe(true);
    expect(isNetMessage({ kind: 'bye' })).toBe(false);
    expect(isNetMessage({ kind: 'bye', peerId: 42 })).toBe(false);
    const valid: NetMessage[] = [
      state({}),
      { kind: 'hit', victim: 'v', shooter: 's', shooterName: 'S', damage: 34 },
    ];
    for (const m of valid) expect(isNetMessage(m)).toBe(true);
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
