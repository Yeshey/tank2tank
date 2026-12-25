import { describe, expect, it } from 'vitest';
import {
  SnapshotBuffer,
  decodeMessage,
  encodeMessage,
  encodeMessageBinary,
  isBinaryFrame,
  isBinaryStateFrame,
  isNetMessage,
  lerpAngle,
  type EntityMessage,
  type FireMessage,
  type HitMessage,
  type NetMessage,
  type PoseSnapshot,
  type RamMessage,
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
      // Scaling / verifiable-AI / upgrade kinds round-trip over JSON.
      { kind: 'greeter' as const, peerId: 'p', region: 'eu-west', seq: 1, t: 2, directPeers: 3, maxFanIn: 10, draining: false, multiaddrs: ['/ip4/1.2.3.4/tcp/4001'] },
      { kind: 'greeter' as const, peerId: 'p', region: 'local', seq: 2, t: 3, directPeers: 0, maxFanIn: 1, draining: true, multiaddrs: [] },
      { kind: 'peerIntro' as const, peerId: 'p', targetPeerId: 't', introducedPeerId: 'i', seq: 1, t: 2, multiaddrs: ['/ip4/1.2.3.4/tcp/4001', '/webrtc'] },
      { kind: 'peerIntro' as const, peerId: 'p', targetPeerId: 't', introducedPeerId: 'i', seq: 2, t: 3, multiaddrs: ['/dns4/x/tcp/1'], x: 10, z: -20 },
      { kind: 'entityAttest' as const, peerId: 'p', entityId: 'boss-1', epoch: 3, tick: 99, event: 'kill' as const, winnerPeerId: 'w', stateHash: 'hash-abc', seq: 5, t: 6 },
      { kind: 'entityAttest' as const, peerId: 'p', entityId: 'poly-1', epoch: 0, tick: 0, event: 'checkpoint' as const, stateHash: 'hash-def', seq: 6, t: 7 },
      { kind: 'entityChallenge' as const, peerId: 'p', accusedPeerId: 'a', entityId: 'boss-1', epoch: 3, tick: 99, reason: 'hash mismatch', expectedHash: 'hash-exp', observedHash: 'hash-obs', seq: 7, t: 8 },
      { kind: 'upgradeManifest' as const, peerId: 'p', version: '1.2.3', rootCid: 'bafy-root', configCid: 'bafy-cfg', minProtocol: 1, rolloutWindowS: 3600, issuedAt: 123, sig: 'sig-1', seq: 8, t: 9 },
      { kind: 'upgradeManifest' as const, peerId: 'p', version: '2.0.0', rootCid: 'bafy-root2', minProtocol: 0, rolloutWindowS: 0, issuedAt: 0, sig: 'sig-2', seq: 9, t: 10 },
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

  it('extrapolates past the newest snapshot, capped at 250ms (was 1s)', () => {
    const buf = new SnapshotBuffer(120);
    // heading yaw=PI/2 => forward +X, speed 10
    buf.push(state({ seq: 1, t: 1000, x: 0, z: 0, hullYaw: Math.PI / 2, speed: 10 }));
    const pose = buf.sample(1500); // target 1380 => 0.38s requested, 0.25s applied
    expect(pose!.x).toBeCloseTo(2.5);
    expect(pose!.extrapolating).toBe(true);
    expect(pose!.speed).toBe(10); // extrapolation carries the newest speed
    const far = buf.sample(999999);
    expect(far!.x).toBeCloseTo(2.5); // capped: vanished tanks freeze, no wall-ghosting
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

  it('interpolates speed between snapshots (ram velocity reads pose.speed)', () => {
    const buf = new SnapshotBuffer(100);
    buf.push(state({ seq: 1, t: 1000, speed: 0 }));
    buf.push(state({ seq: 2, t: 1100, speed: 12 }));
    const pose = buf.sample(1150); // target 1050, halfway
    expect(pose!.speed).toBeCloseTo(6);
  });

  it('default delay is 60ms (was 120ms)', () => {
    const buf = new SnapshotBuffer();
    buf.push(state({ seq: 1, t: 1000, x: 0 }));
    buf.push(state({ seq: 2, t: 1040, x: 4 }));
    // sample at 1090: with a 60ms delay the target is 1030 -> f=0.75 -> x=3.
    // (The old 120ms delay would target 970, clamp to the first snapshot.)
    expect(buf.sample(1090)!.x).toBeCloseTo(3);
    expect(buf.sample(1090)!.extrapolating).toBe(false);
  });

  // Cross-browser clock skew: the sender stamps `t` from ITS tab's
  // performance.now() (since ITS navigation). A receiver that opened
  // 60s later used to render the sender 60s+ in the past (frozen at the
  // oldest snapshot); a receiver opened 60s EARLIER extrapolated 60s
  // into the future (through walls). push(m, receivedAtMs) aligns the
  // sender domain into the receiver's before any comparison.
  it('clock skew +60s (sender tab older): receiver still interpolates at ~60ms delay', () => {
    const buf = new SnapshotBuffer(); // default 60ms delay
    // Sender clock = receiver clock + 60000. Two snapshots 100ms apart in
    // sender time, received 100ms apart in receiver time (10ms transit).
    buf.push(state({ seq: 1, t: 1_060_010, x: 0 }), 1_000_020);
    buf.push(state({ seq: 2, t: 1_060_110, x: 10 }), 1_000_120);
    // Alignment uses the first-received offset (-59990): localTs are
    // rx 1000020 and 1000120 (the 10ms transit rides along, as it must).
    const pose = buf.sample(1_000_130); // target = now-60 = rx 1_000_070 = halfway
    expect(pose).not.toBeNull();
    expect(pose!.x).toBeCloseTo(5);
    expect(pose!.extrapolating).toBe(false);
  });

  it('clock skew -60s (sender tab younger): no 60s extrapolation into the future', () => {
    const buf = new SnapshotBuffer();
    // Sender clock = receiver clock - 60000.
    buf.push(state({ seq: 1, t: 940_010, x: 0, hullYaw: Math.PI / 2, speed: 10 }), 1_000_020);
    buf.push(state({ seq: 2, t: 940_110, x: 10, hullYaw: Math.PI / 2, speed: 10 }), 1_000_120);
    const pose = buf.sample(1_000_130); // target = halfway between the two aligned snapshots
    expect(pose!.x).toBeCloseTo(5);
    expect(pose!.extrapolating).toBe(false);
    // And past the newest aligned snapshot the ghost-drive stays capped
    // at 250ms worth of travel (x=10 + 2.5), not 60s worth.
    const far = buf.sample(1_060_000);
    expect(far!.x).toBeCloseTo(12.5);
  });

  it('tab-sleep jump (>2s offset change) resyncs instead of EMA-ing across the lie', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0 }), 1010); // offset +10
    buf.push(state({ seq: 2, t: 1100, x: 10 }), 1110);
    // Sender tab slept/resumed weirdly: its clock jumped +5000 while only
    // 100ms of receiver time passed. Offset sample is now ~+5010 — a >2s
    // disagreement with the smoothed +10 must SNAP, not blend.
    buf.push(state({ seq: 3, t: 6200, x: 20 }), 1210);
    // Aligned: localT(3) = 6200 + 5010 = 11210?? No — resync sets
    // offset = 1210 - 6200 = -4990, so localT(3) = 1210, exactly its
    // receive time. Sampling at 1210 (delay 0) lands on seq 3.
    expect(buf.sample(1210)!.x).toBeCloseTo(20);
    expect(buf.sample(1210)!.extrapolating).toBe(false);
    // Halfway between seq2 (localT 1110) and seq3 (localT 1210):
    expect(buf.sample(1160)!.x).toBeCloseTo(15);
  });

  it('small clock drift is EMA-smoothed, not snapped (jitter does not move poses)', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0 }), 1000); // offset 0
    buf.push(state({ seq: 2, t: 1100, x: 10 }), 1110); // sample +10 -> offset 1.0
    buf.push(state({ seq: 3, t: 1200, x: 20 }), 1120); // sample -80 -> offset -7.1
    // seq3 localT = 1200 - 7.1 = 1192.9 (smoothed), NOT 1120 (raw receive
    // time) and NOT 1201 (snapped-to-sample). Sampling at 1192.9 hits x=20.
    expect(buf.sample(1192.9)!.x).toBeCloseTo(20);
    expect(buf.sample(1120)!.x).toBeLessThan(20); // still interpolating toward it
  });

  it('non-finite receivedAtMs falls back to the legacy same-domain path', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0 }), Number.NaN);
    buf.push(state({ seq: 2, t: 1100, x: 10 }), Number.POSITIVE_INFINITY);
    expect(buf.sample(1050)!.x).toBeCloseTo(5);
  });

  it('latest still returns the original StateMessage (sender timestamps untouched)', () => {
    const buf = new SnapshotBuffer();
    const m = state({ seq: 1, t: 1_060_010, x: 7 });
    buf.push(m, 1_000_020);
    expect(buf.latest).toBe(m);
    expect(buf.latest!.t).toBe(1_060_010);
  });

  it('clear() also resets the smoothed clock offset', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0 }), 61_000); // offset +60000
    buf.clear();
    expect(buf.size).toBe(0);
    // After clear, a same-domain push must not inherit the stale +60s offset.
    buf.push(state({ seq: 1, t: 2000, x: 5 }), 2000);
    expect(buf.sample(2000)!.x).toBe(5);
  });
});

describe('binary state codec (encodeMessageBinary)', () => {
  // Values chosen exactly representable in float32 so round-trip is exact.
  const binState = state({ seq: 42, t: 1234.5, x: 1.5, z: -2.25, hullYaw: 0.5, turretYaw: -0.25, speed: 3.5, hp: 66, alive: true });

  it('round-trips a state message and is far smaller than JSON', () => {
    const bin = encodeMessageBinary(binState);
    expect(bin[0]).toBe(0x54); // 'T'
    expect(bin[1]).toBe(0x32); // '2'
    expect(bin[2]).toBe(0x01); // v1
    expect(isBinaryStateFrame(bin)).toBe(true);
    expect(bin.length).toBeLessThan(encodeMessage(binState).length / 2);
    expect(decodeMessage(bin)).toEqual(binState);
  });

  it('round-trips dead (alive=false) and unicode strings', () => {
    const dead = state({ seq: 7, t: 9000, name: 'Tänker 🚀', color: '#ff0000', hp: 0, alive: false });
    expect(decodeMessage(encodeMessageBinary(dead))).toEqual(dead);
    // alive rides in flags bit 0 only:
    expect(encodeMessageBinary(dead)[3] & 1).toBe(0);
    expect(encodeMessageBinary(binState)[3] & 1).toBe(1);
  });

  it('float32 fields round-trip at float32 precision', () => {
    const m = state({ x: 0.1, z: 1 / 3, hullYaw: Math.PI, speed: 7.123456, hp: 33.333 });
    const out = decodeMessage(encodeMessageBinary(m)) as StateMessage;
    expect(out).not.toBeNull();
    expect(out.x).toBeCloseTo(Math.fround(0.1), 6);
    expect(out.speed).toBeCloseTo(Math.fround(7.123456), 6);
    expect(out.kind).toBe('state');
    expect(out.seq).toBe(m.seq);
    expect(out.t).toBe(m.t); // t is float64: exact
  });

  it('fire rides the 0x03 binary frame; low-frequency kinds fall back to JSON (leading 0x7b)', () => {
    const fire: NetMessage = { kind: 'fire', peerId: 'p', name: 'A', seq: 1, t: 0, from: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
    const enc = encodeMessageBinary(fire);
    expect(enc[0]).toBe(0x54); expect(enc[1]).toBe(0x32); expect(enc[2]).toBe(0x03); // 'T','2',fire
    expect(isBinaryStateFrame(enc)).toBe(false);
    expect(decodeMessage(enc)).toEqual(fire);
    const greeter: NetMessage = { kind: 'greeter', peerId: 'p', region: 'eu', seq: 1, t: 2, directPeers: 1, maxFanIn: 2, draining: false, multiaddrs: [] };
    expect(decodeMessage(encodeMessageBinary(greeter))).toEqual(greeter);
  });

  it('JSON encodeMessage still decodes (100% back-compat)', () => {
    expect(decodeMessage(encodeMessage(binState))).toEqual(binState);
    expect(isBinaryStateFrame(encodeMessage(binState))).toBe(false);
  });

  it('rejects truncated / corrupted binary frames (null, never throws)', () => {
    const bin = encodeMessageBinary(binState);
    // every strict prefix is a truncation
    for (const len of [0, 1, 2, 3, 4, 10, 39, 40, bin.length - 1]) {
      expect(decodeMessage(bin.subarray(0, len))).toBeNull();
    }
    // trailing garbage byte
    expect(decodeMessage(new Uint8Array([...bin, 0xff]))).toBeNull();
    // unknown flag bits set (not a v1 frame)
    const badFlags = new Uint8Array(bin);
    badFlags[3] |= 0xfe;
    expect(decodeMessage(badFlags)).toBeNull();
    // invalid UTF-8 in the peerId payload (first string starts at 41)
    const badUtf8 = new Uint8Array(bin);
    badUtf8[41] = 0xff;
    badUtf8[42] = 0xff;
    expect(decodeMessage(badUtf8)).toBeNull();
    // NaN payload in x (f32 bits all-ones exponent) fails isNetMessage
    const badX = new Uint8Array(bin);
    new DataView(badX.buffer).setFloat32(16, Number.NaN, true);
    expect(decodeMessage(badX)).toBeNull();
    // out-of-range speed in the binary payload fails isNetMessage
    const badSpeed = new Uint8Array(bin);
    new DataView(badSpeed.buffer).setFloat32(32, 500, true);
    expect(decodeMessage(badSpeed)).toBeNull();
    // length prefix claiming more bytes than remain
    const badLen = new Uint8Array(bin);
    badLen[40] = 250;
    expect(decodeMessage(badLen)).toBeNull();
  });

  it('honours byteOffset on pooled/slab buffers', () => {
    const bin = encodeMessageBinary(binState);
    const slab = new Uint8Array(bin.length + 16);
    slab.set(bin, 8);
    const view = slab.subarray(8, 8 + bin.length);
    expect(decodeMessage(view)).toEqual(binState);
  });

  it('falls back to JSON when a string exceeds the u8 length prefix', () => {
    // 100 rockets = 200 JS chars (<= 256-char peerId cap, so the message
    // is wire-valid) but 400 UTF-8 bytes > the 255-byte u8 prefix max.
    const m = state({ peerId: '🚀'.repeat(100) });
    const enc = encodeMessageBinary(m);
    expect(enc[0]).toBe(0x7b); // JSON fallback, not a truncated binary frame
    expect(decodeMessage(enc)).toEqual(m);
  });
});

describe('scaling wire types validation (greeter/peerIntro/attest/challenge/upgrade)', () => {
  const greeter = { kind: 'greeter', peerId: 'p', region: 'eu-west', seq: 1, t: 2, directPeers: 3, maxFanIn: 10, draining: false, multiaddrs: ['/ip4/1.2.3.4/tcp/4001'] };
  const intro = { kind: 'peerIntro', peerId: 'p', targetPeerId: 't', introducedPeerId: 'i', seq: 1, t: 2, multiaddrs: ['/dns4/x/tcp/1'] };
  const attest = { kind: 'entityAttest', peerId: 'p', entityId: 'boss-1', epoch: 1, tick: 2, event: 'kill', winnerPeerId: 'w', stateHash: 'h1', seq: 3, t: 4 };
  const challenge = { kind: 'entityChallenge', peerId: 'p', accusedPeerId: 'a', entityId: 'boss-1', epoch: 1, tick: 2, reason: 'bad hash', expectedHash: 'h-exp', observedHash: 'h-obs', seq: 3, t: 4 };
  const manifest = { kind: 'upgradeManifest', peerId: 'p', version: '1.2.3', rootCid: 'bafyroot', configCid: 'bafycfg', minProtocol: 1, rolloutWindowS: 60, issuedAt: 100, sig: 'sig', seq: 3, t: 4 };

  it('greeter: valid shapes and caps', () => {
    expect(isNetMessage(greeter)).toBe(true);
    expect(isNetMessage({ ...greeter, multiaddrs: [] })).toBe(true); // 0 allowed (draining greeter may advertise none)
    expect(isNetMessage({ ...greeter, directPeers: 0, maxFanIn: 1 })).toBe(true);
    expect(isNetMessage({ ...greeter, directPeers: 1000, maxFanIn: 200 })).toBe(true);
    expect(isNetMessage({ ...greeter, directPeers: 1001 })).toBe(false);
    expect(isNetMessage({ ...greeter, directPeers: -1 })).toBe(false);
    expect(isNetMessage({ ...greeter, maxFanIn: 0 })).toBe(false);
    expect(isNetMessage({ ...greeter, maxFanIn: 201 })).toBe(false);
    expect(isNetMessage({ ...greeter, draining: 'no' })).toBe(false);
    expect(isNetMessage({ ...greeter, region: '' })).toBe(false);
    expect(isNetMessage({ ...greeter, region: 'r'.repeat(65) })).toBe(false); // region <= 64 chars
    expect(isNetMessage({ ...greeter, peerId: '' })).toBe(false);
    expect(isNetMessage({ ...greeter, seq: -1 })).toBe(false);
    expect(isNetMessage({ ...greeter, multiaddrs: 'x' })).toBe(false);
    expect(isNetMessage({ ...greeter, multiaddrs: ['a', ''] })).toBe(false); // empty addr
    expect(isNetMessage({ ...greeter, multiaddrs: ['a'.repeat(513)] })).toBe(false);
    expect(isNetMessage({ ...greeter, multiaddrs: Array.from({ length: 9 }, () => '/a') })).toBe(false); // >8 addrs
    expect(isNetMessage({ ...greeter, multiaddrs: [42] })).toBe(false);
  });

  it('peerIntro: ids, 1..8 multiaddrs, optional bounded x/z', () => {
    expect(isNetMessage(intro)).toBe(true);
    expect(isNetMessage({ ...intro, x: 0, z: 0 })).toBe(true);
    expect(isNetMessage({ ...intro, x: 1e6, z: -1e6 })).toBe(true);
    expect(isNetMessage({ ...intro, x: 1e6 + 1 })).toBe(false);
    expect(isNetMessage({ ...intro, z: Number.NaN })).toBe(false);
    expect(isNetMessage({ ...intro, x: '5' })).toBe(false);
    expect(isNetMessage({ ...intro, multiaddrs: [] })).toBe(false); // an intro with no addr introduces nothing
    expect(isNetMessage({ ...intro, multiaddrs: Array.from({ length: 8 }, () => '/a') })).toBe(true);
    expect(isNetMessage({ ...intro, multiaddrs: Array.from({ length: 9 }, () => '/a') })).toBe(false);
    expect(isNetMessage({ ...intro, targetPeerId: '' })).toBe(false);
    expect(isNetMessage({ ...intro, introducedPeerId: 9 })).toBe(false);
    expect(isNetMessage({ ...intro, peerId: undefined })).toBe(false);
  });

  it('entityAttest: event enum, epoch/tick bounds, optional winner', () => {
    expect(isNetMessage(attest)).toBe(true);
    expect(isNetMessage({ ...attest, winnerPeerId: undefined })).toBe(true); // checkpoint attestations omit the winner
    expect(isNetMessage({ ...attest, event: 'checkpoint' })).toBe(true);
    expect(isNetMessage({ ...attest, event: 'win' })).toBe(false);
    expect(isNetMessage({ ...attest, event: 1 })).toBe(false);
    expect(isNetMessage({ ...attest, epoch: -1 })).toBe(false);
    expect(isNetMessage({ ...attest, epoch: Number.MAX_SAFE_INTEGER })).toBe(true);
    expect(isNetMessage({ ...attest, tick: Number.MAX_SAFE_INTEGER + 1 })).toBe(false); // 2^53: not a safe integer counter
    expect(isNetMessage({ ...attest, winnerPeerId: '' })).toBe(false);
    expect(isNetMessage({ ...attest, winnerPeerId: 7 })).toBe(false);
    expect(isNetMessage({ ...attest, stateHash: '' })).toBe(false);
    expect(isNetMessage({ ...attest, stateHash: 'h'.repeat(257) })).toBe(false);
    expect(isNetMessage({ ...attest, entityId: '' })).toBe(false);
    expect(isNetMessage({ ...attest, t: -5 })).toBe(false);
  });

  it('entityChallenge: ids, reason text cap, hash ids', () => {
    expect(isNetMessage(challenge)).toBe(true);
    expect(isNetMessage({ ...challenge, reason: '' })).toBe(true); // empty reason is still text-shaped
    expect(isNetMessage({ ...challenge, reason: 'x'.repeat(64) })).toBe(true);
    expect(isNetMessage({ ...challenge, reason: 'x'.repeat(65) })).toBe(false);
    expect(isNetMessage({ ...challenge, reason: 42 })).toBe(false);
    expect(isNetMessage({ ...challenge, accusedPeerId: '' })).toBe(false);
    expect(isNetMessage({ ...challenge, expectedHash: '' })).toBe(false);
    expect(isNetMessage({ ...challenge, observedHash: 'h'.repeat(257) })).toBe(false);
    expect(isNetMessage({ ...challenge, epoch: -1 })).toBe(false);
    expect(isNetMessage({ ...challenge, seq: undefined })).toBe(false);
  });

  it('upgradeManifest: cid/sig ids, protocol + window bounds, optional configCid', () => {
    expect(isNetMessage(manifest)).toBe(true);
    expect(isNetMessage({ ...manifest, configCid: undefined })).toBe(true);
    expect(isNetMessage({ ...manifest, minProtocol: 0, rolloutWindowS: 0 })).toBe(true);
    expect(isNetMessage({ ...manifest, minProtocol: 10000, rolloutWindowS: 86400 })).toBe(true);
    expect(isNetMessage({ ...manifest, minProtocol: 10001 })).toBe(false);
    expect(isNetMessage({ ...manifest, minProtocol: -1 })).toBe(false);
    expect(isNetMessage({ ...manifest, rolloutWindowS: 86401 })).toBe(false);
    expect(isNetMessage({ ...manifest, rolloutWindowS: -1 })).toBe(false);
    expect(isNetMessage({ ...manifest, version: '' })).toBe(false);
    expect(isNetMessage({ ...manifest, rootCid: '' })).toBe(false);
    expect(isNetMessage({ ...manifest, configCid: '' })).toBe(false);
    expect(isNetMessage({ ...manifest, sig: 12345 })).toBe(false);
    expect(isNetMessage({ ...manifest, issuedAt: -1 })).toBe(false);
    expect(isNetMessage({ ...manifest, peerId: 'p'.repeat(257) })).toBe(false);
  });

  it('all five kinds survive JSON decode (and bogus variants do not)', () => {
    for (const m of [greeter, intro, attest, challenge, manifest]) {
      expect(decodeMessage(encodeMessage(m as NetMessage))).toEqual(m);
    }
    expect(decodeMessage(new TextEncoder().encode(JSON.stringify({ ...greeter, directPeers: -3 })))).toBeNull();
    expect(decodeMessage(new TextEncoder().encode(JSON.stringify({ ...manifest, rolloutWindowS: 999999 })))).toBeNull();
  });
});

// Round-2 full binary wire codec (tags 0x02 entity / 0x03 fire /
// 0x04 hit / 0x05 ram): round-trips at float32 precision, <50% of
// the JSON size for realistic payloads, and adversarial decodes
// (every truncation, trailing bytes, unknown tags/flags, NaN/Inf
// floats, pooled subarrays, >255-byte string JSON fallback).
// NOTE: entity/fire/ram also carry speed/value, name and t in a
// trailer AFTER the u8-strings — those fields are required by
// isNetMessage (and entity speed/value by consumers), so a frame
// without them could never decode validly.
describe('binary codec round-2: entity/fire/hit/ram', () => {
  const LONG_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ'; // realistic 52-char peer id
  const entity = (over: Partial<EntityMessage> = {}): EntityMessage => ({
    kind: 'entity', peerId: LONG_ID, entityId: 'boss-bugcub-1', entityKind: 'boss',
    name: 'Bug Cube', seq: 42, t: 1234.5, x: 10.5, z: -4.25, hullYaw: 1, turretYaw: 0.5,
    speed: 3.5, hp: 900, maxHp: 1000, alive: true, level: 3, scale: 2.5, value: 500, ...over,
  });
  const fireMsg = (over: Partial<FireMessage> = {}): FireMessage => ({
    kind: 'fire', peerId: LONG_ID, name: 'Shooter', seq: 7, t: 987.5,
    from: { x: 1.5, y: 2.25, z: -3 }, dir: { x: 0, y: 0, z: -1 }, ...over,
  });
  const hitMsg = (over: Partial<HitMessage> = {}): HitMessage => ({
    kind: 'hit', victim: LONG_ID, shooter: '12D3KooWOtherPeerIdForShooter0123456789abcde',
    shooterName: 'Shooter', damage: 34, ...over,
  });
  const ramMsg = (over: Partial<RamMessage> = {}): RamMessage => ({
    kind: 'ram', victim: LONG_ID, attacker: '12D3KooWOtherPeerIdForAttacker0123456789abc',
    attackerName: 'Attacker', damage: 12.5, relativeSpeed: 8.5, t: 4321.25, ...over,
  });

  it('entity: round-trips ai/boss/polygon, alive and dead, with the 0x02 tag + flags', () => {
    for (const entityKind of ['ai', 'boss', 'polygon'] as const) {
      const m = entity({ entityKind });
      const bin = encodeMessageBinary(m);
      expect(bin[0]).toBe(0x54); expect(bin[1]).toBe(0x32); expect(bin[2]).toBe(0x02);
      // flags: bit0 alive, bit1 hasHp=1, bits2-3 kind, bits4-7 = 0
      expect(bin[3] & 1).toBe(1);
      expect(bin[3] & 2).toBe(2);
      expect(bin[3] & 0xf0).toBe(0);
      expect(bin[3] >> 2).toBe({ ai: 0, boss: 1, polygon: 2 }[entityKind]);
      expect(decodeMessage(bin)).toEqual(m);
    }
    const dead = entity({ alive: false, hp: 0, level: 0, speed: 0 });
    const deadBin = encodeMessageBinary(dead);
    expect(deadBin[3] & 1).toBe(0);
    expect(decodeMessage(deadBin)).toEqual(dead);
    // unicode name survives the u8-prefixed string
    const uni = entity({ name: 'Tänker 🚀', entityKind: 'ai' });
    expect(decodeMessage(encodeMessageBinary(uni))).toEqual(uni);
  });

  it('entity: f32 fields round-trip at float32 precision; seq/t/level exact', () => {
    const m = entity({ x: 0.1, z: 1 / 3, scale: 1.7, value: 123.456, hp: 33.333, seq: 0xffffffff, level: 1000 });
    const out = decodeMessage(encodeMessageBinary(m)) as EntityMessage;
    expect(out).not.toBeNull();
    expect(out.x).toBeCloseTo(Math.fround(0.1), 6);
    expect(out.value).toBeCloseTo(Math.fround(123.456), 3);
    expect(out.seq).toBe(0xffffffff); // u32 wraps/stays exact at the top of the range
    expect(out.t).toBe(m.t); // f64 exact
    expect(out.level).toBe(m.level);
  });

  it('fire: round-trips with the 0x03 tag (name included) at f32 precision', () => {
    const m = fireMsg({ from: { x: 0.1, y: 0, z: 1 / 3 }, dir: { x: 0.5, y: 0, z: -0.5 } });
    const bin = encodeMessageBinary(m);
    expect(bin[0]).toBe(0x54); expect(bin[1]).toBe(0x32); expect(bin[2]).toBe(0x03);
    const out = decodeMessage(bin) as FireMessage;
    expect(out).not.toBeNull();
    expect(out.from.x).toBeCloseTo(Math.fround(0.1), 6);
    expect(out.from.z).toBeCloseTo(Math.fround(1 / 3), 6);
    expect(out).toEqual(fireMsg({ from: { x: Math.fround(0.1), y: 0, z: Math.fround(1 / 3) }, dir: { x: 0.5, y: 0, z: -0.5 } }));
  });

  it('hit: round-trips with and without seq; hasSeq flag rides bit0 only', () => {
    const withSeq = hitMsg({ seq: 9 });
    const b1 = encodeMessageBinary(withSeq);
    expect(b1[2]).toBe(0x04); expect(b1[3]).toBe(0x01);
    expect(decodeMessage(b1)).toEqual(withSeq);
    const legacy = hitMsg();
    const b0 = encodeMessageBinary(legacy);
    expect(b0[3]).toBe(0x00);
    const out0 = decodeMessage(b0) as HitMessage;
    expect(out0).toEqual(legacy);
    expect('seq' in out0).toBe(false); // absent stays absent (legacy dedup path)
    // damage is f32 on the wire
    const out1 = decodeMessage(encodeMessageBinary(hitMsg({ damage: 0.1, seq: 1 }))) as HitMessage;
    expect(out1.damage).toBeCloseTo(Math.fround(0.1), 6);
  });

  it('ram: round-trips with and without seq (t trailer preserved)', () => {
    const withSeq = ramMsg({ seq: 5 });
    const b1 = encodeMessageBinary(withSeq);
    expect(b1[2]).toBe(0x05); expect(b1[3]).toBe(0x01);
    expect(decodeMessage(b1)).toEqual(withSeq);
    const legacy = ramMsg();
    const b0 = encodeMessageBinary(legacy);
    expect(b0[3]).toBe(0x00);
    const out0 = decodeMessage(b0) as RamMessage;
    expect(out0).toEqual(legacy);
    expect('seq' in out0).toBe(false);
    expect(out0.t).toBe(4321.25); // f64 trailer exact
  });

  // Size: with REAL 52-char peer ids the binary floor is
  // fixed + ids, so <50% of JSON is reachable only where the JSON
  // field count is high (`entity`, 17 fields). fire/hit/ram carry
  // 2-3 ids + few fields: their JSON overhead (~80 B of keys) over a
  // ~100 B binary floor caps the saving at ~35-45% — asserted at
  // the true bound per kind rather than pretending 50%.
  it('binary frames are far smaller than JSON for realistic payloads (entity <50%; fire/hit/ram at their id-floor bound)', () => {
    const cases: [NetMessage, number][] = [
      [entity({ entityId: 'boss-bugcub-elite-1', name: 'Bug Cube Elite' }), 0.5],
      [fireMsg({}), 0.6],
      [hitMsg({ seq: 9 }), 0.68],
      [hitMsg(), 0.68],
      [ramMsg({ seq: 5 }), 0.65],
      [ramMsg(), 0.65],
    ];
    for (const [m, ratio] of cases) {
      const bin = encodeMessageBinary(m);
      expect(isBinaryFrame(bin)).toBe(true);
      expect(bin.length).toBeLessThan(encodeMessage(m).length * ratio);
    }
  });

  it('low-frequency kinds keep the JSON fallback and still decode', () => {
    const jsonKinds: NetMessage[] = [
      { kind: 'bye', peerId: LONG_ID },
      { kind: 'wallHit', peerId: LONG_ID, wallId: 'w:0,0:h:6:0', seq: 3, t: 42, damage: 34, at: { x: 1, y: 1, z: 2 } },
      { kind: 'wallDown', peerId: LONG_ID, wallId: 'w:0,0:h:6:0', seq: 4, t: 43 },
      { kind: 'fx', peerId: LONG_ID, fx: 'crack', targetId: 'w:0,0:h:6:0', seq: 8, t: 52, at: { x: 0, y: 0.5, z: 0 } },
      { kind: 'greeter', peerId: LONG_ID, region: 'eu', seq: 1, t: 2, directPeers: 1, maxFanIn: 2, draining: false, multiaddrs: [] },
      { kind: 'peerIntro', peerId: LONG_ID, targetPeerId: 't', introducedPeerId: 'i', seq: 1, t: 2, multiaddrs: ['/webrtc'] },
      { kind: 'entityAttest', peerId: LONG_ID, entityId: 'boss-1', epoch: 1, tick: 2, event: 'kill', stateHash: 'h', seq: 3, t: 4 },
      { kind: 'entityChallenge', peerId: LONG_ID, accusedPeerId: 'a', entityId: 'boss-1', epoch: 1, tick: 2, reason: 'r', expectedHash: 'e', observedHash: 'o', seq: 3, t: 4 },
      { kind: 'upgradeManifest', peerId: LONG_ID, version: '1', rootCid: 'bafy', minProtocol: 1, rolloutWindowS: 60, issuedAt: 1, sig: 's', seq: 3, t: 4 },
    ];
    for (const m of jsonKinds) {
      const enc = encodeMessageBinary(m);
      expect(enc[0]).toBe(0x7b); // '{' JSON fallback
      expect(decodeMessage(enc)).toEqual(m);
    }
  });

  it('>255-byte UTF-8 strings fall back to JSON for every binary kind', () => {
    // 100 rockets = 400 UTF-8 bytes > u8 prefix; char count stays
    // within the isNetMessage id/text caps so the JSON path admits it.
    const cases: NetMessage[] = [
      entity({ peerId: '🚀'.repeat(100) }),
      fireMsg({ peerId: '🚀'.repeat(100) }),
      hitMsg({ shooter: '🚀'.repeat(100) }),
      ramMsg({ attacker: '🚀'.repeat(100) }),
    ];
    for (const m of cases) {
      const enc = encodeMessageBinary(m);
      expect(enc[0]).toBe(0x7b);
      expect(decodeMessage(enc)).toEqual(m);
    }
  });

  it('adversarial: every strict truncation of every binary kind decodes null, never throws', () => {
    const frames = [
      encodeMessageBinary(entity({})),
      encodeMessageBinary(entity({ entityKind: 'ai', alive: false, hp: 0 })),
      encodeMessageBinary(fireMsg({})),
      encodeMessageBinary(hitMsg({ seq: 9 })),
      encodeMessageBinary(hitMsg()),
      encodeMessageBinary(ramMsg({ seq: 5 })),
      encodeMessageBinary(ramMsg()),
    ];
    for (const bin of frames) {
      for (let len = 0; len < bin.length; len++) {
        expect(decodeMessage(bin.subarray(0, len))).toBeNull();
      }
      expect(decodeMessage(bin)).not.toBeNull(); // the intact frame still decodes
    }
  });

  it('adversarial: trailing byte, unknown version tags, unknown magic', () => {
    const frames = [
      encodeMessageBinary(entity({})),
      encodeMessageBinary(fireMsg({})),
      encodeMessageBinary(hitMsg({ seq: 9 })),
      encodeMessageBinary(ramMsg({ seq: 5 })),
    ];
    for (const bin of frames) {
      expect(decodeMessage(new Uint8Array([...bin, 0x00]))).toBeNull();
      expect(decodeMessage(new Uint8Array([...bin, 0xff]))).toBeNull();
      for (const tag of [0x00, 0x06, 0x07, 0xff]) {
        const bad = new Uint8Array(bin);
        bad[2] = tag;
        expect(decodeMessage(bad)).toBeNull();
      }
      const badMagic = new Uint8Array(bin);
      badMagic[1] = 0x33;
      expect(decodeMessage(badMagic)).toBeNull();
    }
  });

  it('adversarial: unknown flag bits rejected (entity high bits / kind 3 / no-hp; hit+ram bits 1-7)', () => {
    const ent = encodeMessageBinary(entity({ entityKind: 'boss' }));
    for (const mutate of [
      (b: Uint8Array) => { b[3] |= 0x10; }, // bit4
      (b: Uint8Array) => { b[3] |= 0x80; }, // bit7
      (b: Uint8Array) => { b[3] = (b[3] & ~(3 << 2)) | (3 << 2); }, // kind code 3: not an EntityKind
      (b: Uint8Array) => { b[3] &= ~0x02; }, // hasHp must be 1 in this codec
    ]) {
      const bad = new Uint8Array(ent);
      mutate(bad);
      expect(decodeMessage(bad)).toBeNull();
    }
    const hit = encodeMessageBinary(hitMsg({ seq: 9 }));
    const ram = encodeMessageBinary(ramMsg({ seq: 5 }));
    for (const frame of [hit, ram]) {
      for (const bit of [0x02, 0x40, 0x80]) {
        const bad = new Uint8Array(frame);
        bad[3] |= bit;
        expect(decodeMessage(bad)).toBeNull();
      }
    }
    // Clearing hasSeq on a frame that HAS a seq shifts every string
    // offset -> the following bytes misparse and validation rejects.
    const hitNoSeqFlag = new Uint8Array(hit);
    hitNoSeqFlag[3] = 0x00;
    expect(decodeMessage(hitNoSeqFlag)).toBeNull();
  });

  it('adversarial: NaN/Infinity/out-of-range floats fail isNetMessage (null, never throws)', () => {
    // entity x (offset 16), speed trailer (last 8 bytes), scale (40)
    const ent = encodeMessageBinary(entity({}));
    const badX = new Uint8Array(ent);
    new DataView(badX.buffer).setFloat32(16, Number.NaN, true);
    expect(decodeMessage(badX)).toBeNull();
    const badSpeed = new Uint8Array(ent);
    new DataView(badSpeed.buffer).setFloat32(ent.length - 8, Number.POSITIVE_INFINITY, true);
    expect(decodeMessage(badSpeed)).toBeNull();
    const badScale = new Uint8Array(ent);
    new DataView(badScale.buffer).setFloat32(40, 0, true); // scale must be >= 0.1
    expect(decodeMessage(badScale)).toBeNull();
    const badLevel = new Uint8Array(ent);
    new DataView(badLevel.buffer).setUint16(44, 1001, true); // level cap
    expect(decodeMessage(badLevel)).toBeNull();
    // fire dir magnitude (dir.z at 35) and a NaN from.y (19)
    const fire = encodeMessageBinary(fireMsg({}));
    const badDir = new Uint8Array(fire);
    new DataView(badDir.buffer).setFloat32(35, -5, true); // |dir| must be in [0.5, 2]
    expect(decodeMessage(badDir)).toBeNull();
    const badFrom = new Uint8Array(fire);
    new DataView(badFrom.buffer).setFloat32(19, Number.NaN, true);
    expect(decodeMessage(badFrom)).toBeNull();
    // hit damage (4): NaN, 0, negative, over-cap
    const hit = encodeMessageBinary(hitMsg({ seq: 1 }));
    for (const d of [Number.NaN, 0, -5, 1001, Number.POSITIVE_INFINITY]) {
      const bad = new Uint8Array(hit);
      new DataView(bad.buffer).setFloat32(4, d, true);
      expect(decodeMessage(bad)).toBeNull();
    }
    // ram relativeSpeed (8) over the speed cap; t trailer NaN
    const ram = encodeMessageBinary(ramMsg({ seq: 1 }));
    const badRel = new Uint8Array(ram);
    new DataView(badRel.buffer).setFloat32(8, 500, true);
    expect(decodeMessage(badRel)).toBeNull();
    const badT = new Uint8Array(ram);
    new DataView(badT.buffer).setFloat64(ram.length - 8, Number.NaN, true);
    expect(decodeMessage(badT)).toBeNull();
  });

  it('adversarial: invalid UTF-8 and over-claimed length prefixes rejected', () => {
    const hit = encodeMessageBinary(hitMsg({ seq: 1 })); // strings start at 12
    const badUtf8 = new Uint8Array(hit);
    badUtf8[13] = 0xff; badUtf8[14] = 0xff;
    expect(decodeMessage(badUtf8)).toBeNull();
    const badLen = new Uint8Array(hit);
    badLen[12] = 250; // claims 250 bytes; frame is far shorter
    expect(decodeMessage(badLen)).toBeNull();
    const ram = encodeMessageBinary(ramMsg()); // strings start at 12
    const badRamUtf8 = new Uint8Array(ram);
    badRamUtf8[13] = 0xff;
    expect(decodeMessage(badRamUtf8)).toBeNull();
  });

  it('honours byteOffset on pooled subarrays for every binary kind', () => {
    const msgs: NetMessage[] = [entity({}), fireMsg({}), hitMsg({ seq: 3 }), ramMsg({ seq: 4 })];
    for (const m of msgs) {
      const bin = encodeMessageBinary(m);
      const slab = new Uint8Array(bin.length + 24);
      slab.set(bin, 11);
      const view = slab.subarray(11, 11 + bin.length);
      expect(decodeMessage(view)).toEqual(m);
    }
  });
});

describe('SnapshotBuffer.sample(atMs, out) scratch target', () => {
  it('writes into the caller-provided pose and returns it (zero alloc parity)', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0, speed: 0 }));
    buf.push(state({ seq: 2, t: 1100, x: 10, speed: 12 }));
    const out = {} as PoseSnapshot;
    const got = buf.sample(1050, out);
    expect(got).toBe(out);
    expect(out).toEqual(buf.sample(1050)); // same values as the allocating path
    expect(out.x).toBeCloseTo(5);
    // reuse across frames: same object, freshly written values
    const got2 = buf.sample(1100, out);
    expect(got2).toBe(out);
    expect(out.x).toBeCloseTo(10);
  });

  it('extrapolation branch also fills `out`; empty buffer still returns null', () => {
    const buf = new SnapshotBuffer(0);
    const out = {} as PoseSnapshot;
    expect(buf.sample(1000, out)).toBeNull();
    buf.push(state({ seq: 1, t: 1000, x: 0, hullYaw: Math.PI / 2, speed: 10 }));
    expect(buf.sample(1500, out)).toBe(out);
    expect(out.x).toBeCloseTo(2.5); // 250ms capped extrapolation
    expect(out.extrapolating).toBe(true);
    expect(out).toEqual(buf.sample(1500));
  });

  it('allocating path is unaffected: previously returned poses are not mutated by later samples', () => {
    const buf = new SnapshotBuffer(0);
    buf.push(state({ seq: 1, t: 1000, x: 0 }));
    buf.push(state({ seq: 2, t: 1100, x: 10 }));
    const held = buf.sample(1050)!;
    const heldX = held.x;
    buf.sample(1100);
    buf.sample(1000);
    expect(held.x).toBe(heldX);
  });
});

describe('lerpAngle', () => {
  it('takes the shortest arc', () => {
    const v = lerpAngle(3.0, -3.0, 0.5);
    expect(Math.abs(v)).toBeGreaterThan(3.0); // went the short way around PI
    expect(lerpAngle(0, 1, 0.25)).toBeCloseTo(0.25);
  });
});

describe('fire.bounces (wall-ricochet wire field)', () => {
  const fire = { kind: 'fire' as const, peerId: 'p', name: 'A', seq: 1, t: 0, from: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } };
  it('accepts omitted bounces (legacy publishers) and valid 0..8 integers', () => {
    expect(isNetMessage(fire)).toBe(true);
    expect(isNetMessage({ ...fire, bounces: undefined })).toBe(true);
    for (const n of [0, 1, 2, 7, 8]) {
      expect(isNetMessage({ ...fire, bounces: n })).toBe(true);
    }
  });
  it('rejects -1, 9, 1.5, NaN and other garbage bounces', () => {
    for (const bad of [-1, 9, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '2', null, true]) {
      expect(isNetMessage({ ...fire, bounces: bad as unknown as number })).toBe(false);
    }
  });
  it('round-trips over JSON (encodeMessage/decodeMessage)', () => {
    for (const n of [0, 3, 8]) {
      const m = { ...fire, bounces: n } as FireMessage;
      expect(decodeMessage(encodeMessage(m))).toEqual(m);
    }
    const omitted = decodeMessage(encodeMessage(fire)) as FireMessage;
    expect(omitted).toEqual(fire);
    expect('bounces' in omitted).toBe(false); // absent stays absent (legacy path)
  });
  it('binary codec: bounces rides JSON fallback so the field is never dropped', () => {
    const m: FireMessage = { ...fire, bounces: 2 };
    const enc = encodeMessageBinary(m);
    expect(enc[0]).toBe(0x7b); // '{' JSON fallback
    expect(decodeMessage(enc)).toEqual(m);
    // Without bounces the compact 0x03 frame is still used.
    const plain = encodeMessageBinary(fire);
    expect(plain[2]).toBe(0x03);
    expect(decodeMessage(plain)).toEqual(fire);
  });
});

describe('scale, penetration, knockback & hit impulse wire fields', () => {
  it('StateMessage.scale round-trips via compact binary 0x07 and SnapshotBuffer preserves it', () => {
    const s = { ...state({ seq: 4, t: 2000 }), scale: 1.32 };
    expect(isNetMessage(s)).toBe(true);
    expect(isNetMessage({ ...s, scale: 0 })).toBe(false);
    expect(isNetMessage({ ...s, scale: 9 })).toBe(false);
    const enc = encodeMessageBinary(s);
    expect(enc[2]).toBe(0x07);
    const dec = decodeMessage(enc) as StateMessage;
    expect(dec.kind).toBe('state');
    expect(dec.scale).toBeCloseTo(1.32, 3);
    const buf = new SnapshotBuffer(0);
    buf.push(dec);
    expect(buf.sample(2000)?.scale).toBeCloseTo(1.32, 3);
  });

  it('StateMessage.xp rides backwards-compatible JSON fallback while legacy 0x08 binary still decodes', () => {
    const withXp: StateMessage = { ...state({ seq: 5, t: 2500 }), scale: 1.2, xp: 420 };
    const enc = encodeMessageBinary(withXp);
    // Must use JSON ('{') so older open tabs that only know binary tags 0x01..0x07 never drop it.
    expect(enc[0]).toBe(0x7b);
    expect(decodeMessage(enc)).toEqual(withXp);

    // Build a legacy v3 (0x08) binary frame manually and verify decodeMessage still accepts it.
    const baseV2 = encodeMessageBinary({ ...state({ seq: 6, t: 2600 }), scale: 1.25 });
    expect(baseV2[2]).toBe(0x07);
    const v3 = new Uint8Array(baseV2.length + 4);
    v3.set(baseV2, 0);
    v3[2] = 0x08;
    new DataView(v3.buffer).setUint32(baseV2.length, 777, true);
    const decV3 = decodeMessage(v3) as StateMessage;
    expect(decV3).not.toBeNull();
    expect(decV3.xp).toBe(777);
    expect(decV3.scale).toBeCloseTo(1.25, 3);
  });

  it('FireMessage.penetration/knockback and HitMessage.kbX/kbZ validate and round-trip', () => {
    const fire = {
      kind: 'fire' as const, peerId: 'p', name: 'A', seq: 1, t: 0,
      from: { x: 0, y: 1, z: 0 }, dir: { x: 1, y: 0, z: 0 },
      penetration: 3, knockback: 1.9,
    };
    expect(isNetMessage(fire)).toBe(true);
    expect(isNetMessage({ ...fire, penetration: 99 })).toBe(false);
    expect(decodeMessage(encodeMessageBinary(fire))).toEqual(fire);

    const hit = {
      kind: 'hit' as const, victim: 'v', shooter: 's', shooterName: 'S', damage: 22, seq: 7,
      kbX: 120.5, kbZ: -45.2,
    };
    expect(isNetMessage(hit)).toBe(true);
    expect(isNetMessage({ ...hit, kbX: 99999 })).toBe(false);
    expect(decodeMessage(encodeMessageBinary(hit))).toEqual(hit);
  });
});
