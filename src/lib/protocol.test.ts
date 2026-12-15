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
      // Expansion kinds (#29953764): every new kind round-trips.
      { kind: 'wallHit' as const, peerId: 'p', wallId: 'w:0,0:h:6:0', seq: 3, t: 42, damage: 34, at: { x: 1, y: 1, z: 2 } },
      { kind: 'wallDown' as const, peerId: 'p', wallId: 'w:0,0:h:6:0', seq: 4, t: 43 },
      { kind: 'ram' as const, victim: 'v', attacker: 'a', attackerName: 'A', damage: 12, relativeSpeed: 8.5, seq: 5, t: 44 },
      { kind: 'ram' as const, victim: 'v', attacker: 'a', attackerName: 'A', damage: 12, relativeSpeed: 0, t: 44 },
      { kind: 'entity' as const, peerId: 'p', entityId: 'boss-1', entityKind: 'boss' as const, name: 'Bug Cube', seq: 7, t: 50, x: 10, z: -4, hullYaw: 1, turretYaw: 0, speed: 3, hp: 900, maxHp: 1000, alive: true, level: 3, scale: 2.5, value: 500 },
      { kind: 'entity' as const, peerId: 'p', entityId: 'poly-9', entityKind: 'polygon' as const, name: 'Pentagon', seq: 1, t: 51, x: 0, z: 0, hullYaw: 0, turretYaw: 0, speed: 0, hp: 0, maxHp: 20, alive: false, level: 0, scale: 1, value: 10 },
      { kind: 'fx' as const, peerId: 'p', fx: 'crack' as const, targetId: 'w:0,0:h:6:0', seq: 8, t: 52, at: { x: 0, y: 0.5, z: 0 } },
      { kind: 'hit' as const, victim: 'v', shooter: 's', shooterName: 'S', damage: 34, seq: 9 },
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
    // #29953665: `seq` is optional (legacy claims omit it) but when
    // present must be a finite shot counter — a garbage seq would
    // poison the claim-dedup keyspace (NaN never collides, Infinity
    // collides across unrelated shots).
    expect(hit({ seq: 9 })).not.toBeNull();
    expect(hit({ seq: -1 })).toBeNull();
    expect(hit({ seq: '9' })).toBeNull();
    expect(hit({ seq: null })).toBeNull();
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

  it('rejects semantically impossible state (hp/speed/pose/yaw ranges, oversized text; #29953660)', () => {
    expect(isNetMessage(state({ hp: 0, speed: 0 }))).toBe(true); // dead tank snapshot
    expect(isNetMessage(state({ hp: 1000, speed: 50, x: 1e6, z: -1e6, hullYaw: 100 }))).toBe(true); // cap edges
    expect(isNetMessage(state({ hp: -1 }))).toBe(false);
    expect(isNetMessage(state({ hp: 1001 }))).toBe(false); // >10x MAX_HP spoof (HUD/scoreboard)
    expect(isNetMessage(state({ speed: -0.5 }))).toBe(false); // publisher sends hypot(linvel) >= 0
    expect(isNetMessage(state({ speed: 51 }))).toBe(false); // 4x the drive clamp (12) — 1s extrapolation teleport
    expect(isNetMessage(state({ x: 1e6 + 1 }))).toBe(false);
    expect(isNetMessage(state({ z: -1e300 }))).toBe(false); // finite, but no tank drives 1e300 units
    expect(isNetMessage(state({ hullYaw: 101 }))).toBe(false); // atan2 never exceeds PI
    expect(isNetMessage(state({ turretYaw: -101 }))).toBe(false);
    expect(isNetMessage(state({ seq: -1 }))).toBe(false);
    expect(isNetMessage(state({ t: -1 }))).toBe(false);
    expect(isNetMessage(state({ name: 'x'.repeat(65) }))).toBe(false); // entry cap is 20; 64 leaves headroom
    expect(isNetMessage(state({ color: 'x'.repeat(65) }))).toBe(false);
    expect(isNetMessage(state({ peerId: 'p'.repeat(257) }))).toBe(false);
    expect(isNetMessage(state({ peerId: 'p'.repeat(256) }))).toBe(true); // id cap edge
    // oversized hit/fire text + ids ride the same caps
    expect(isNetMessage({ kind: 'hit', victim: 'v'.repeat(257), shooter: 's', shooterName: 'S', damage: 34 })).toBe(false);
    expect(isNetMessage({ kind: 'hit', victim: 'v', shooter: 's', shooterName: 'S'.repeat(65), damage: 34 })).toBe(false);
    expect(isNetMessage({ kind: 'bye', peerId: 'p'.repeat(257) })).toBe(false);
  });

  it('rejects non-unit fire momentum (dir magnitude is shell speed; #29953660)', () => {
    const fire = { kind: 'fire' as const, peerId: 'p', name: 'A', seq: 1, t: 0, from: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
    expect(isNetMessage({ ...fire, dir: { x: 0, y: 0, z: -0.5 } })).toBe(true); // magnitude edge 0.5
    expect(isNetMessage({ ...fire, dir: { x: 0, y: 0, z: -2 } })).toBe(true); // magnitude edge 2
    expect(isNetMessage({ ...fire, dir: { x: 0, y: 0, z: -0.49 } })).toBe(false);
    expect(isNetMessage({ ...fire, dir: { x: 0, y: 0, z: -2.01 } })).toBe(false); // 2x shell speed spoof
    expect(isNetMessage({ ...fire, dir: { x: 1e6, y: 0, z: 0 } })).toBe(false); // arena-crossing tunnel shot
    expect(isNetMessage({ ...fire, from: { x: 1e6 + 1, y: 0, z: 0 } })).toBe(false);
    expect(isNetMessage({ ...fire, name: 'n'.repeat(65) })).toBe(false);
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

  // Expansion negative controls (#29953764): every field consumers
  // read must be present, finite, in semantic range — same gauntlet
  // as hit/state/fire (BUG-59..62 class).
  it('rejects malformed expansion kinds (wallHit/wallDown/ram)', () => {
    const wallHit = { kind: 'wallHit', peerId: 'p', wallId: 'w:0,0:h:6:0', seq: 3, t: 42, damage: 34, at: { x: 1, y: 1, z: 2 } };
    expect(isNetMessage(wallHit)).toBe(true);
    expect(isNetMessage({ ...wallHit, damage: 0 })).toBe(false);
    expect(isNetMessage({ ...wallHit, damage: -5 })).toBe(false);
    expect(isNetMessage({ ...wallHit, damage: 1001 })).toBe(false);
    expect(isNetMessage({ ...wallHit, wallId: '' })).toBe(false);
    expect(isNetMessage({ ...wallHit, at: { x: Infinity, y: 0, z: 0 } })).toBe(false);
    expect(isNetMessage({ ...wallHit, seq: -1 })).toBe(false);
    expect(isNetMessage({ ...wallHit, seq: undefined })).toBe(false);
    expect(isNetMessage({ kind: 'wallDown', peerId: 'p', wallId: 'w:0,0:h:6:0', seq: 1, t: 1 })).toBe(true);
    expect(isNetMessage({ kind: 'wallDown', peerId: 'p', seq: 1, t: 1 })).toBe(false);
    expect(isNetMessage({ kind: 'wallDown', peerId: '', wallId: 'w:x', seq: 1, t: 1 })).toBe(false);
    const ram = { kind: 'ram', victim: 'v', attacker: 'a', attackerName: 'A', damage: 12, relativeSpeed: 8, seq: 5, t: 44 };
    expect(isNetMessage(ram)).toBe(true);
    expect(isNetMessage({ ...ram, damage: 0 })).toBe(false);
    expect(isNetMessage({ ...ram, relativeSpeed: -1 })).toBe(false);
    expect(isNetMessage({ ...ram, relativeSpeed: 51 })).toBe(false); // > drive clamp: spoofed momentum
    expect(isNetMessage({ ...ram, relativeSpeed: 'fast' })).toBe(false);
    expect(isNetMessage({ ...ram, attacker: '' })).toBe(false);
    expect(isNetMessage({ ...ram, seq: -1 })).toBe(false);
    expect(isNetMessage({ ...ram, seq: undefined })).toBe(true); // legacy unstamped ram (windowed dedup downstream)
  });

  it('rejects malformed entity snapshots (kind enum, hp>maxHp, range caps)', () => {
    const ent = { kind: 'entity', peerId: 'p', entityId: 'boss-1', entityKind: 'boss', name: 'Bug Cube', seq: 7, t: 50, x: 10, z: -4, hullYaw: 1, turretYaw: 0, speed: 3, hp: 900, maxHp: 1000, alive: true, level: 3, scale: 2.5, value: 500 };
    expect(isNetMessage(ent)).toBe(true);
    expect(isNetMessage({ ...ent, entityKind: 'tank' })).toBe(false); // players ride `state`, never `entity`
    expect(isNetMessage({ ...ent, entityKind: 'AI' })).toBe(false);
    expect(isNetMessage({ ...ent, hp: 1001 })).toBe(false); // hp > maxHp violates the wire invariant
    expect(isNetMessage({ ...ent, hp: -1 })).toBe(false);
    expect(isNetMessage({ ...ent, maxHp: 1_000_001 })).toBe(false);
    expect(isNetMessage({ ...ent, alive: 1 })).toBe(false);
    expect(isNetMessage({ ...ent, level: -1 })).toBe(false);
    expect(isNetMessage({ ...ent, level: 1.5 })).toBe(false); // level is an integer count
    expect(isNetMessage({ ...ent, scale: 0 })).toBe(false);
    expect(isNetMessage({ ...ent, scale: 21 })).toBe(false);
    expect(isNetMessage({ ...ent, value: -10 })).toBe(false);
    expect(isNetMessage({ ...ent, speed: 51 })).toBe(false);
    expect(isNetMessage({ ...ent, entityId: '' })).toBe(false);
    expect(isNetMessage({ ...ent, name: 'x'.repeat(65) })).toBe(false);
    expect(isNetMessage({ ...ent, seq: undefined })).toBe(false); // snapshots are seq-ordered, no legacy form
  });

  it('rejects malformed fx events (fx enum, missing target/at)', () => {
    const fx = { kind: 'fx', peerId: 'p', fx: 'crack', targetId: 'w:0,0:h:6:0', seq: 8, t: 52, at: { x: 0, y: 0.5, z: 0 } };
    expect(isNetMessage(fx)).toBe(true);
    for (const k of ['impact', 'death', 'spawn', 'spark']) expect(isNetMessage({ ...fx, fx: k })).toBe(true);
    expect(isNetMessage({ ...fx, fx: 'explosion' })).toBe(false);
    expect(isNetMessage({ ...fx, targetId: '' })).toBe(false);
    expect(isNetMessage({ ...fx, at: undefined })).toBe(false);
    expect(isNetMessage({ ...fx, at: { x: 1e6 + 1, y: 0, z: 0 } })).toBe(false);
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
