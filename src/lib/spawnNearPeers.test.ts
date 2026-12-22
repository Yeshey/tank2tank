import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getChunkWalls, getChunksAround, type WallBox } from './maze';
import {
  DEFAULT_SPAWN, SAFE_SPAWN_MIN_PEER_DISTANCE, SAFE_SPAWN_RADII, SAFE_SPAWN_STEPS, SPAWN_RING_MAX_LIVE, SPAWN_RING_RADII, clampToRingEnvelope, pickSafeVicinitySpawn, pickSpawnAnchor, pointInsideWall, shouldMoveOnInitialJoin, shouldPlaceNearAnchor, spawnNearClosestPeer, spawnRingCandidates,
  type SpawnAnchorCandidate,
} from './spawnNearPeers';

const A = '12D3KooWAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const B = '12D3KooWBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const C = '12D3KooWCccccccccccccccccccccccccccccccccccccccccccccccccccccc';
const SELF = '12D3KooWSsssssssssssssssssssssssssssssssssssssssssssssssssss';

const cand = (peerId: string, rttMs: number | null | undefined, x = 100, z = 100, direct = false): SpawnAnchorCandidate =>
  ({ peerId, rttMs, x, z, direct });

describe('pickSpawnAnchor (#29953763 spawn-near-closest)', () => {
  it('lowest finite RTT wins; pose/RTT ride along', () => {
    const pick = pickSpawnAnchor([cand(A, 80), cand(B, 25, 40, -30), cand(C, 50)], SELF);
    expect(pick).toEqual({ peerId: B, rttMs: 25, direct: false, x: 40, z: -30 });
  });
  it('direct-WebRTC class beats relayed even at worse RTT', () => {
    const pick = pickSpawnAnchor([cand(A, 10), cand(B, 120, 0, 0, true)], SELF);
    expect(pick?.peerId).toBe(B);
    expect(pick?.direct).toBe(true);
  });
  it('exact RTT ties break deterministically on canonical peer id (order-independent)', () => {
    const fwd = pickSpawnAnchor([cand(B, 30), cand(A, 30)], SELF);
    const rev = pickSpawnAnchor([cand(A, 30), cand(B, 30)], SELF);
    expect(fwd?.peerId).toBe(rev?.peerId);
    expect(fwd?.peerId).toBe(A < B ? A : B);
    // direct tie inside the class follows the same rule
    const bothDirect = pickSpawnAnchor([cand(B, 30, 0, 0, true), cand(A, 30, 0, 0, true)], SELF);
    expect(bothDirect?.peerId).toBe(A < B ? A : B);
  });
  it('unmeasured / non-finite RTT or pose is never chosen; solo ⇒ null', () => {
    expect(pickSpawnAnchor([], SELF)).toBeNull();
    expect(pickSpawnAnchor([cand(A, null), cand(B, undefined)], SELF)).toBeNull();
    expect(pickSpawnAnchor([cand(A, Number.NaN), cand(B, Infinity), cand(C, -5)], SELF)).toBeNull();
    expect(pickSpawnAnchor([{ peerId: A, rttMs: 5 }], SELF)).toBeNull(); // no pose
    expect(pickSpawnAnchor([cand(A, 5, Number.NaN)], SELF)).toBeNull();
    expect(pickSpawnAnchor([cand(A, 5)], SELF)?.peerId).toBe(A); // sanity: 0-RTT is legal
    expect(pickSpawnAnchor([cand(A, 0)], SELF)?.rttMs).toBe(0);
  });
  it('self is skipped in every spelling; duplicates keep the best RTT', () => {
    expect(pickSpawnAnchor([cand(SELF, 1), cand(A, 90)], SELF)?.peerId).toBe(A);
    expect(pickSpawnAnchor([cand(SELF, 1)], SELF)).toBeNull();
    const dup = pickSpawnAnchor([cand(A, 90), cand(A, 12), cand(B, 40)], SELF);
    expect(dup).toMatchObject({ peerId: A, rttMs: 12 });
    const dupRev = pickSpawnAnchor([cand(A, 12), cand(A, 90), cand(B, 40)], SELF);
    expect(dupRev).toMatchObject({ peerId: A, rttMs: 12 });
  });
  it('garbage entries never throw and never win', () => {
    const junk = [null, undefined, {}, { peerId: '' }, { peerId: 42 }, cand(A, 33)] as unknown as SpawnAnchorCandidate[];
    expect(pickSpawnAnchor(junk, SELF)?.peerId).toBe(A);
    expect(pickSpawnAnchor(null as unknown as SpawnAnchorCandidate[], SELF)).toBeNull();
  });
});

describe('spawnNearClosestPeer ring legality', () => {
  it('solo ⇒ default spawn (0,0), fallback, no anchor', () => {
    const r = spawnNearClosestPeer({ candidates: [], selfPeerId: SELF, others: [], walls: [] });
    expect(r).toEqual({ x: DEFAULT_SPAWN.x, z: DEFAULT_SPAWN.z, anchorPeerId: null, anchorRttMs: null, radius: null, fallback: true, placed: false, anchorPose: null });
    expect(DEFAULT_SPAWN).toEqual({ x: 0, z: 0 });
  });
  it('open ground: first seeded candidate at the nearest radius wins, deterministically', () => {
    const opts = { candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [{ x: 100, z: 100 }], walls: [] };
    const r1 = spawnNearClosestPeer(opts);
    const r2 = spawnNearClosestPeer(opts);
    expect(r1).toEqual(r2);
    expect(r1.fallback).toBe(false);
    expect(r1.radius).toBe(SPAWN_RING_RADII[0]);
    expect(r1.anchorPeerId).toBe(A);
    expect(r1.anchorRttMs).toBe(20);
    const d = Math.hypot(r1.x - 100, r1.z - 100);
    expect(d).toBeCloseTo(SPAWN_RING_RADII[0], 6);
    expect(d).toBeGreaterThanOrEqual(5); // never inside min-peer distance of the anchor hull
  });
  it('a wall over the first candidates ⇒ the next legal candidate wins (never in a wall); all-illegal ⇒ fallback but anchor reported', () => {
    // Wall covering the whole nearest ring (one giant box at the anchor).
    const wallAll = [{ id: 'w:test', position: [100, 1, 100] as [number, number, number], size: [60, 2, 60] as [number, number, number] }];
    const r = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [], walls: wallAll });
    expect(r.fallback).toBe(true);
    expect(r.anchorPeerId).toBe(A);
    expect(r.x).toBe(DEFAULT_SPAWN.x);
    // Partial wall: block exactly the seeded-first candidate; result must differ and be legal.
    const first = spawnRingCandidates({ x: 100, z: 100 }, `${A}->${SELF}`)[0];
    const wallFirst = [{ id: 'w:first', position: [first.x, 1, first.z] as [number, number, number], size: [4, 2, 4] as [number, number, number] }];
    const r2 = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [], walls: wallFirst });
    expect(r2.fallback).toBe(false);
    expect(Math.hypot(r2.x - first.x, r2.z - first.z)).toBeGreaterThan(2);
    expect(pointInsideWall(r2.x, r2.z, wallFirst)).toBe(false);
  });
  it('another hull on the first candidate ⇒ skipped; anchor hull always respected', () => {
    const first = spawnRingCandidates({ x: 100, z: 100 }, `${A}->${SELF}`)[0];
    const r = spawnNearClosestPeer({
      candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF,
      others: [{ x: 100, z: 100 }, { x: first.x, z: first.z }], walls: [],
    });
    expect(r.fallback).toBe(false);
    expect(Math.hypot(r.x - first.x, r.z - first.z)).toBeGreaterThanOrEqual(5);
    expect(Math.hypot(r.x - 100, r.z - 100)).toBeGreaterThanOrEqual(5);
  });
  it('real maze: chosen spot near each anchor is wall-legal against the live generator', () => {
    for (const [ax, az] of [[0, 0], [100, 60], [-90, 140], [500, -500]] as const) {
      const walls = getChunksAround(ax, az, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
      const r = spawnNearClosestPeer({ candidates: [cand(A, 15, ax, az)], selfPeerId: SELF, others: [{ x: ax, z: az }], walls });
      expect(r.fallback, `anchor ${ax},${az}`).toBe(false);
      expect(pointInsideWall(r.x, r.z, walls)).toBe(false);
      expect(Math.hypot(r.x - ax, r.z - az)).toBeGreaterThanOrEqual(5);
      expect(Math.hypot(r.x - ax, r.z - az)).toBeLessThanOrEqual(SPAWN_RING_RADII[SPAWN_RING_RADII.length - 1] + 1e-9);
    }
  });
  it('closest-peer semantics end-to-end: spawn radius is around the LOWEST-RTT peer, not the nearest in world', () => {
    const r = spawnNearClosestPeer({
      candidates: [cand(A, 200, 10, 10), cand(B, 30, 400, 400, true)],
      selfPeerId: SELF, others: [{ x: 10, z: 10 }, { x: 400, z: 400 }], walls: [],
    });
    expect(r.anchorPeerId).toBe(B);
    expect(Math.hypot(r.x - 400, r.z - 400)).toBeLessThanOrEqual(SPAWN_RING_RADII[0] + 1e-9);
  });
  it('degenerate options fall back safely (bad walls/steps/radii never throw)', () => {
    const r = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [], walls: [], clearance: Number.NaN, minPeerDistance: -1, radii: [Number.NaN, -3, 0], steps: 0 });
    expect(r.fallback).toBe(true); // only finite positive ring radii are legal; injected junk yields none
  });
});

describe('ring envelope (BUG-QA-9E8-1): radii + final clamp keep live dist inside [5,14]', () => {
  it('shipped radii stay inside the live envelope with >=3u belief-lag headroom below the 14u spec max', () => {
    expect(SPAWN_RING_RADII.length).toBeGreaterThanOrEqual(2);
    for (const r of SPAWN_RING_RADII) {
      expect(Number.isFinite(r)).toBe(true);
      expect(r).toBeGreaterThanOrEqual(5); // >= SPAWN_MIN_PEER_DISTANCE: never inside the anchor hull
      expect(r).toBeLessThanOrEqual(SPAWN_RING_MAX_LIVE - 3 + 1e-9); // headroom for stale-snapshot centre drift
    }
    // radii are probed nearest-first, strictly increasing (scan order matters)
    const sorted = [...SPAWN_RING_RADII].sort((a, b) => a - b);
    expect([...SPAWN_RING_RADII]).toEqual(sorted);
    expect(new Set(SPAWN_RING_RADII).size).toBe(SPAWN_RING_RADII.length);
  });
  it('real maze: every shipped anchor lands inside [5, maxRadius] and hence inside the [5,14] spec', () => {
    for (const [ax, az] of [[0, 0], [6.7, -3.3], [100, 60], [-90, 140], [500, -500], [-7.99, 2.75]] as const) {
      const walls = getChunksAround(ax, az, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
      const r = spawnNearClosestPeer({ candidates: [cand(A, 15, ax, az)], selfPeerId: SELF, others: [{ x: ax, z: az }], walls });
      expect(r.fallback, `anchor ${ax},${az}`).toBe(false);
      const d = Math.hypot(r.x - ax, r.z - az);
      expect(d).toBeGreaterThanOrEqual(5);
      expect(d).toBeLessThanOrEqual(SPAWN_RING_RADII[SPAWN_RING_RADII.length - 1] + 1e-9);
      expect(d).toBeLessThanOrEqual(SPAWN_RING_MAX_LIVE + 1e-9);
      expect(pointInsideWall(r.x, r.z, walls)).toBe(false);
    }
  });
  it('clampToRingEnvelope pulls outside points into the band, leaves inside points exact, garbage passes through', () => {
    const a = { x: 0, z: 0 };
    const far = clampToRingEnvelope(30, 40, a); // d=50 -> scaled to 14
    expect(Math.hypot(far.x, far.z)).toBeCloseTo(SPAWN_RING_MAX_LIVE, 9);
    expect(far.x).toBeCloseTo((30 / 50) * SPAWN_RING_MAX_LIVE, 9);
    const near = clampToRingEnvelope(3, 0, a); // d=3 < 5 -> pushed to 5
    expect(Math.hypot(near.x, near.z)).toBeCloseTo(5, 9);
    expect(clampToRingEnvelope(7, 0, a)).toEqual({ x: 7, z: 0 }); // inside: exact identity
    expect(clampToRingEnvelope(Number.NaN, 0, a)).toEqual({ x: Number.NaN, z: 0 });
    expect(clampToRingEnvelope(0, 0, a)).toEqual({ x: 0, z: 0 }); // centre: unchanged (caller legality rejects)
  });
  it('injected oversize radius is clamped back into the envelope before return (never returned > max)', () => {
    const r = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [{ x: 100, z: 100 }], walls: [], radii: [20] });
    expect(r.fallback).toBe(false);
    const d = Math.hypot(r.x - 100, r.z - 100);
    expect(d).toBeLessThanOrEqual(SPAWN_RING_MAX_LIVE + 1e-9);
    expect(d).toBeGreaterThanOrEqual(5);
  });
});

describe('one-mover gate + placement anchor (BUG-QA-963-1, QA @9638425)', () => {
  it('anchorPose records the placement-time anchor (null on fallback)', () => {
    const ok = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [{ x: 100, z: 100 }], walls: [] });
    expect(ok.anchorPose).toEqual({ x: 100, z: 100 });
    const d = Math.hypot(ok.x - ok.anchorPose!.x, ok.z - ok.anchorPose!.z);
    expect(d).toBeGreaterThanOrEqual(5);
    expect(d).toBeLessThanOrEqual(Math.max(...SPAWN_RING_RADII) + 1e-9);
    const fb = spawnNearClosestPeer({ candidates: [], selfPeerId: SELF, others: [], walls: [] });
    expect(fb.anchorPose).toBeNull();
  });
  it('shouldPlaceNearAnchor: larger canonical peer id is the designated mover (BUG-QA-19-1)', () => {
    // Consensus-safe pair rule: exactly one side of the pair moves,
    // whichever side computes it — unlike the old seq comparison,
    // which a veteran could win against a stale-belief newcomer seq
    // (QA @19ce341: both moved, live dist 11.74/14.00 > 11).
    expect(shouldPlaceNearAnchor(SELF, A)).toBe(SELF > A);
    expect(shouldPlaceNearAnchor(A, SELF)).toBe(A > SELF);
    expect(shouldPlaceNearAnchor(A, SELF)).not.toBe(shouldPlaceNearAnchor(SELF, A));
    expect(shouldPlaceNearAnchor(A, A)).toBe(false); // tie: nobody moves
    expect(shouldPlaceNearAnchor(B, A)).toBe(B > A);
  });
  it('shouldPlaceNearAnchor: junk/equal ids fail closed (stay put)', () => {
    expect(shouldPlaceNearAnchor(null, A)).toBe(false);
    expect(shouldPlaceNearAnchor(A, null)).toBe(false);
    expect(shouldPlaceNearAnchor(undefined, undefined)).toBe(false);
    expect(shouldPlaceNearAnchor('', A)).toBe(false);
    expect(shouldPlaceNearAnchor(42 as unknown as string, A)).toBe(false);
    expect(shouldPlaceNearAnchor(A, 42 as unknown as string)).toBe(false);
  });
  it('spawnNearClosestPeer: placed iff this peer is the designated mover', () => {
    const moverSelf = SELF > A ? SELF : A;
    const stander = moverSelf === SELF ? A : SELF;
    const ok = spawnNearClosestPeer({ candidates: [cand(stander, 20, 100, 100)], selfPeerId: moverSelf, others: [{ x: 100, z: 100 }], walls: [] });
    expect(ok.placed).toBe(true);
    expect(ok.fallback).toBe(false);
    const no = spawnNearClosestPeer({ candidates: [cand(A, 20, 100, 100)], selfPeerId: SELF, others: [{ x: 100, z: 100 }], walls: [] });
    expect(no.placed).toBe(SELF > A);
    const fb = spawnNearClosestPeer({ candidates: [], selfPeerId: SELF, others: [], walls: [] });
    expect(fb.placed).toBe(false);
  });
});

describe('ring candidates deterministic', () => {
  it('same seed text ⇒ identical ring; different self ⇒ different offset (order, not legality)', () => {
    const r1 = spawnRingCandidates({ x: 0, z: 0 }, `${A}->${SELF}`);
    const r2 = spawnRingCandidates({ x: 0, z: 0 }, `${A}->${SELF}`);
    expect(r1).toEqual(r2);
    expect(r1.length).toBe(SPAWN_RING_RADII.length * 16);
    const r3 = spawnRingCandidates({ x: 0, z: 0 }, `${A}->${B}`);
    expect(r3[0]).not.toEqual(r1[0]);
  });
});

describe('pickSafeVicinitySpawn: safe vicinity spawning (32-92u rings)', () => {
  const arenaWalls = (x: number, z: number): WallBox[] =>
    getChunksAround(x, z, 2).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
  const minDistTo = (x: number, z: number, ps: readonly { x: number; z: number }[]): number =>
    Math.min(...ps.map((p) => Math.hypot(x - p.x, z - p.z)));

  it('exported constants pin the spec values', () => {
    expect(SAFE_SPAWN_MIN_PEER_DISTANCE).toBe(28);
    expect([...SAFE_SPAWN_RADII]).toEqual([32, 44, 58, 74, 92]);
    expect(SAFE_SPAWN_STEPS).toBe(24);
  });

  it('solo (no other players) => centre (0,0) with fallback:true', () => {
    const solo = { x: DEFAULT_SPAWN.x, z: DEFAULT_SPAWN.z, anchorPeerId: null, anchorPose: null, radius: null, minOtherDist: null, fallback: true };
    expect(pickSafeVicinitySpawn({ players: [], selfPeerId: SELF })).toEqual(solo);
    // self-only roster is solo too (self filtered via canonical id).
    expect(pickSafeVicinitySpawn({ players: [{ peerId: SELF, x: 50, z: 50 }], selfPeerId: SELF })).toEqual(solo);
    // garbage / non-finite poses are not valid players.
    expect(pickSafeVicinitySpawn({ players: [{ peerId: A, x: Number.NaN, z: 0 }], selfPeerId: SELF })).toEqual(solo);
    expect(pickSafeVicinitySpawn({ players: [null as unknown as { x: number; z: number }], selfPeerId: SELF })).toEqual(solo);
  });

  it('single player far from origin => vicinity (32..92u), >=28u away, wall-free against the live maze', () => {
    const anchor = { peerId: A, x: 320, z: -240 };
    const r = pickSafeVicinitySpawn({ players: [anchor], selfPeerId: SELF }); // walls fetched internally (radius 2)
    expect(r.fallback).toBe(false);
    expect(r.anchorPeerId).toBe(A);
    expect(r.anchorPose).toEqual({ x: 320, z: -240 });
    const d = Math.hypot(r.x - 320, r.z + 240);
    expect(d).toBeGreaterThanOrEqual(SAFE_SPAWN_RADII[0]);
    expect(d).toBeLessThanOrEqual(SAFE_SPAWN_RADII[SAFE_SPAWN_RADII.length - 1]);
    expect(r.radius).toBeCloseTo(d, 9);
    expect(r.minOtherDist).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
    expect(r.minOtherDist).toBeCloseTo(d, 9);
    expect(pointInsideWall(r.x, r.z, arenaWalls(320, -240))).toBe(false);
    // deterministic: identical inputs => identical spot
    expect(pickSafeVicinitySpawn({ players: [anchor], selfPeerId: SELF })).toEqual(r);
  });

  it('cluster of players => >=28u from EVERY player, wall-free, in the pocket maximising minOtherDist', () => {
    const players = [A, B, C, '12D3KooWDdddddddddddddddddddddddddddddddddddddddddddddd'].map((peerId, i) => ({
      peerId, x: 200 + (i % 2) * 12 - 6, z: 150 + Math.floor(i / 2) * 12 - 6,
    }));
    const r = pickSafeVicinitySpawn({ players, selfPeerId: SELF });
    expect(r.fallback).toBe(false);
    expect(players.map((p) => p.peerId)).toContain(r.anchorPeerId);
    expect(r.minOtherDist).not.toBeNull();
    expect(r.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
    for (const p of players) expect(Math.hypot(r.x - p.x, r.z - p.z)).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
    expect(r.minOtherDist).toBeCloseTo(minDistTo(r.x, r.z, players), 9);
    expect(pointInsideWall(r.x, r.z, arenaWalls(r.anchorPose!.x, r.anchorPose!.z))).toBe(false);
    // Maximal-minOtherDist on the winning ring: no other legal candidate
    // on that ring (same seeded scan) may beat the returned pocket.
    // (Recomputed independently with an empty wall set would only be
    // weaker; instead verify against the live walls + full 28u rule:
    // every strictly-better-on-this-ring candidate must be illegal.)
    const anchor = players.find((p) => p.peerId === r.anchorPeerId)!;
    for (let k = 0; k < SAFE_SPAWN_STEPS; k++) {
      // The returned angle is unknown externally, so cover the whole
      // ring analytically: if some candidate were both legal and
      // strictly quieter, the scan-maximality is violated — probe a
      // dense sweep instead of the exact lattice (conservative check).
      const angle = (k * 2 * Math.PI) / SAFE_SPAWN_STEPS;
      const cx = anchor.x + Math.cos(angle) * r.radius!;
      const cz = anchor.z + Math.sin(angle) * r.radius!;
      const legal = !pointInsideWall(cx, cz, arenaWalls(anchor.x, anchor.z))
        && minDistTo(cx, cz, players) >= SAFE_SPAWN_MIN_PEER_DISTANCE;
      // Any ring point lies within r*7.5deg of a lattice candidate, and
      // minOtherDist is 1-Lipschitz in position, so no legal point on
      // this ring can beat the lattice winner by more than that arc.
      if (legal) expect(minDistTo(cx, cz, players)).toBeLessThanOrEqual(r.minOtherDist! + r.radius! * (Math.PI / 24) + 1e-9);
    }
  });

  it('anchor choice prefers the lowest-RTT / direct player when RTTs exist', () => {
    const r = pickSafeVicinitySpawn({
      players: [
        { peerId: A, x: 100, z: 100, rttMs: 120 },
        { peerId: B, x: 400, z: -300, rttMs: 30, direct: true },
      ],
      selfPeerId: SELF, walls: [],
    });
    expect(r.anchorPeerId).toBe(B);
    expect(Math.hypot(r.x - 400, r.z + 300)).toBeLessThanOrEqual(SAFE_SPAWN_RADII[SAFE_SPAWN_RADII.length - 1]);
  });

  it('works even when rttMs is omitted/null (respawn / relayed join without ping)', () => {
    for (const rttMs of [undefined, null] as const) {
      const r = pickSafeVicinitySpawn({
        players: [
          { peerId: A, x: -140, z: 90, rttMs },
          { peerId: B, x: 260, z: 60, rttMs },
        ],
        selfPeerId: SELF,
      });
      expect(r.fallback).toBe(false);
      expect([A, B]).toContain(r.anchorPeerId); // a REAL existing player is always the anchor
      expect(r.anchorPose).not.toBeNull();
      expect(r.minOtherDist).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
      expect(pointInsideWall(r.x, r.z, arenaWalls(r.anchorPose!.x, r.anchorPose!.z))).toBe(false);
    }
  });

  it('consecutive respawns (salt 0,1,2) produce varied legal spots, deterministically', () => {
    const players = [{ peerId: A, x: 180, z: -120 }, { peerId: B, x: 210, z: -90 }];
    const spots = [0, 1, 2].map((salt) => pickSafeVicinitySpawn({ players, selfPeerId: SELF, salt }));
    const keys = spots.map((s) => `${s.x.toFixed(3)},${s.z.toFixed(3)}`);
    expect(new Set(keys).size).toBe(spots.length); // no exact-repeat coordinate
    for (const s of spots) {
      expect(s.fallback).toBe(false);
      expect(s.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
      expect(pointInsideWall(s.x, s.z, arenaWalls(s.anchorPose!.x, s.anchorPose!.z))).toBe(false);
    }
    // string salt works and is deterministic too
    const again = pickSafeVicinitySpawn({ players, selfPeerId: SELF, salt: 'respawn-7' });
    expect(pickSafeVicinitySpawn({ players, selfPeerId: SELF, salt: 'respawn-7' })).toEqual(again);
  });

  it('real maze across world coordinates: always a wall-free, peer-safe vicinity spot', () => {
    for (const [ax, az] of [[-90, 140], [300, -200], [0, 0], [320, -240], [200, 150], [-500, -500]] as const) {
      const players = [{ peerId: A, x: ax, z: az }];
      const r = pickSafeVicinitySpawn({ players, selfPeerId: SELF });
      expect(r.fallback, `anchor ${ax},${az}`).toBe(false);
      expect(r.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
      const d = Math.hypot(r.x - ax, r.z - az);
      expect(d).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE); // >= first ring => >= 28 from the anchor
      expect(d).toBeLessThanOrEqual(SAFE_SPAWN_RADII[SAFE_SPAWN_RADII.length - 1]);
      expect(pointInsideWall(r.x, r.z, arenaWalls(ax, az))).toBe(false);
    }
  });

  it('on open ground the quietest pocket wins: distance to the nearest player is maximised on the ring', () => {
    // Anchor at origin + second player 40u east: on the 32u ring the
    // west point is ~40u+ from the second player while the east point
    // is 8u away (illegal) — the winner must be the far side.
    const players = [{ peerId: A, x: 0, z: 0 }, { peerId: B, x: 40, z: 0 }];
    const r = pickSafeVicinitySpawn({ players, selfPeerId: SELF, walls: [] });
    expect(r.fallback).toBe(false);
    const anchor = players.find((p) => p.peerId === r.anchorPeerId)!;
    const dAnchor = Math.hypot(r.x - anchor.x, r.z - anchor.z);
    expect(dAnchor).toBeCloseTo(r.radius!, 9);
    expect(r.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
    // Brute-force the same seeded lattice is internal; instead check the
    // winner beats every coarse ring probe that is legal: sample the
    // ring finely and require no legal probe is >2u quieter (the lattice
    // winners must sit near the true optimum on open ground).
    let bestProbe = 0;
    for (let k = 0; k < 720; k++) {
      const angle = (k * 2 * Math.PI) / 720;
      const cx = anchor.x + Math.cos(angle) * r.radius!;
      const cz = anchor.z + Math.sin(angle) * r.radius!;
      const md = minDistTo(cx, cz, players);
      if (md >= SAFE_SPAWN_MIN_PEER_DISTANCE) bestProbe = Math.max(bestProbe, md);
    }
    expect(r.minOtherDist!).toBeGreaterThanOrEqual(bestProbe - 2);
  });

  it('destroyed walls are filtered out; a fully walled anchor falls back but still reports the anchor', () => {
    const blocker: WallBox = { id: 'w:arena', position: [100, 1, 100], size: [400, 2, 400] };
    const blocked = pickSafeVicinitySpawn({ players: [{ peerId: A, x: 100, z: 100 }], selfPeerId: SELF, walls: [blocker] });
    expect(blocked.fallback).toBe(true);
    expect(blocked.anchorPeerId).toBe(A);
    expect(blocked.radius).toBeNull();
    expect(blocked.minOtherDist).toBeNull();
    const freed = pickSafeVicinitySpawn({
      players: [{ peerId: A, x: 100, z: 100 }], selfPeerId: SELF,
      walls: [blocker], destroyedWallIds: new Set(['w:arena']),
    });
    expect(freed.fallback).toBe(false);
    expect(freed.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE);
  });

  it('crowded map: relaxed pass (0.65x on outer rings) rescues a spawn instead of dumping at (0,0)', () => {
    // Concentric crowd rings (every 8deg on radii 30..90) around the
    // anchor at (0,0): every candidate on the primary rings 32..92 is
    // within ~10u of some crowd hull, so the 28u rule vetoes them all.
    // On the relaxed 112u ring the nearest crowd hull is ~22u away
    // (>= 28*0.65 = 18.2), so the relaxed pass still finds a spot.
    const players: { peerId: string; x: number; z: number; rttMs?: number }[] = [{ peerId: A, x: 0, z: 0, rttMs: 1 }];
    for (const ringR of [30, 45, 60, 75, 90]) {
      for (let k = 0; k < 45; k++) {
        const angle = (k * 2 * Math.PI) / 45;
        players.push({ peerId: `crowd-${ringR}-${k}`, x: Math.cos(angle) * ringR, z: Math.sin(angle) * ringR, rttMs: 50 });
      }
    }
    const r = pickSafeVicinitySpawn({ players, selfPeerId: SELF, walls: [] });
    expect(r.fallback).toBe(false);
    expect(r.anchorPeerId).toBe(A); // lowest RTT anchors the ring, per pickSpawnAnchor
    expect(r.radius).toBe(112);
    expect(r.minOtherDist!).toBeGreaterThanOrEqual(SAFE_SPAWN_MIN_PEER_DISTANCE * 0.65 - 1e-9);
    expect(r.minOtherDist!).toBeLessThan(SAFE_SPAWN_MIN_PEER_DISTANCE); // proof the relaxed rule (not the primary) admitted it
  });
});

describe('shouldMoveOnInitialJoin', () => {
  const origin = { x: 0, z: 0 };
  it('veteran already moved (>=12 from origin) => false, never yanked', () => {
    expect(shouldMoveOnInitialJoin({ selfPeerId: SELF, anchorPeerId: A, selfPos: { x: 40, z: 0 }, anchorPos: origin })).toBe(false);
    expect(shouldMoveOnInitialJoin({ selfPeerId: SELF, anchorPeerId: A, selfPos: { x: 12, z: 0 }, anchorPos: origin })).toBe(false); // boundary: >=12 counts as moved
    expect(shouldMoveOnInitialJoin({ selfPeerId: SELF, anchorPeerId: A, selfPos: { x: 0, z: -13 }, anchorPos: { x: 200, z: 200 } })).toBe(false);
  });
  it('newcomer at origin + veteran moved away => true regardless of peerId order', () => {
    for (const [selfId, anchorId] of [[SELF, A], [A, SELF], [B, C], [C, B]] as const) {
      expect(shouldMoveOnInitialJoin({ selfPeerId: selfId, anchorPeerId: anchorId, selfPos: origin, anchorPos: { x: 320, z: -240 } })).toBe(true);
      expect(shouldMoveOnInitialJoin({ selfPeerId: selfId, anchorPeerId: anchorId, selfPos: origin, anchorPos: { x: 9, z: 9 } })).toBe(true); // hypot ~12.7 >= 12
    }
  });
  it('simultaneous join at origin => exactly one of the pair moves', () => {
    const ab = shouldMoveOnInitialJoin({ selfPeerId: A, anchorPeerId: B, selfPos: origin, anchorPos: origin });
    const ba = shouldMoveOnInitialJoin({ selfPeerId: B, anchorPeerId: A, selfPos: origin, anchorPos: origin });
    expect(ab).not.toBe(ba);
    expect(ab).toBe(shouldPlaceNearAnchor(A, B));
    expect(ba).toBe(shouldPlaceNearAnchor(B, A));
    const ac = shouldMoveOnInitialJoin({ selfPeerId: A, anchorPeerId: C, selfPos: origin, anchorPos: origin });
    const ca = shouldMoveOnInitialJoin({ selfPeerId: C, anchorPeerId: A, selfPos: origin, anchorPos: origin });
    expect(ac).not.toBe(ca);
  });
  it('both near origin but anchor just under the radius => pair tie-break, not auto-move', () => {
    // anchor at hypot 11 (< 12): falls through to shouldPlaceNearAnchor
    expect(shouldMoveOnInitialJoin({ selfPeerId: A, anchorPeerId: B, selfPos: origin, anchorPos: { x: 11, z: 0 } })).toBe(shouldPlaceNearAnchor(A, B));
  });
  it('custom originRadius is honoured; junk ids stay put on an origin tie', () => {
    expect(shouldMoveOnInitialJoin({ selfPeerId: SELF, anchorPeerId: A, selfPos: { x: 30, z: 0 }, anchorPos: origin, originRadius: 50 })).toBe(shouldPlaceNearAnchor(SELF, A));
    expect(shouldMoveOnInitialJoin({ selfPeerId: SELF, anchorPeerId: A, selfPos: origin, anchorPos: { x: 60, z: 0 }, originRadius: 50 })).toBe(true);
    expect(shouldMoveOnInitialJoin({ selfPeerId: '', anchorPeerId: A, selfPos: origin, anchorPos: origin })).toBe(false);
  });
});

describe('wiring guards (#29953763)', () => {
  const src = readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
  it('netClient registers the upstream ping service + measures RTTs for spawn', () => {
    expect(src).toContain("import { ping } from '@libp2p/ping'");
    expect(src).toContain("ping: () => ping() as never");
    expect(src).toContain('measurePeerRtts');
    expect(src).toContain('__tank2tankPeerRtts');
    expect(src).toContain('__tank2tankSelfPeerId');
    expect(src).toContain('RTT_PING_DEADLINE_MS');
  });
  it('direct-over-relay freshness uses the existing isDirectWebrtcConnAddr predicate', () => {
    expect(src).toContain('isDirectWebrtcConnAddr(connAddrString(c))');
  });
});
