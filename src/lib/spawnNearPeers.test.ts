import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getChunkWalls, getChunksAround } from './maze';
import {
  DEFAULT_SPAWN, SPAWN_RING_MAX_LIVE, SPAWN_RING_RADII, clampToRingEnvelope, pickSpawnAnchor, pointInsideWall, shouldPlaceNearAnchor, spawnNearClosestPeer, spawnRingCandidates,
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

// feat/s2-spatial-sharding anti-dogpile: a capped anchor (cellDensity >=
// soft cap) loses to ANY uncapped anchor, even at worse RTT / relayed;
// all-capped falls back to the classic order. Unset density = 0 (uncapped).
describe('pickSpawnAnchor cell-density cap (feat/s2-spatial-sharding)', () => {
  const dcand = (peerId: string, rttMs: number, cellDensity: number, x = 0, z = 0, direct = false) =>
    ({ peerId, rttMs, x, z, direct, cellDensity });
  it('uncapped anchor beats a capped lower-RTT direct anchor', () => {
    const pick = pickSpawnAnchor([dcand(A, 5, 30, 100, 0, true), dcand(B, 90, 3, 200, 0)], SELF);
    expect(pick?.peerId).toBe(B);
  });
  it('all capped ⇒ classic order (direct, then RTT)', () => {
    const pick = pickSpawnAnchor([dcand(A, 90, 99), dcand(B, 10, 30, 0, 0, true)], SELF);
    expect(pick?.peerId).toBe(B);
  });
  it('below cap ⇒ density ignored (pure RTT)', () => {
    const pick = pickSpawnAnchor([dcand(A, 10, 29), dcand(B, 50, 0)], SELF);
    expect(pick?.peerId).toBe(A);
  });
  it('custom cap respected via spawnNearClosestPeer opts', () => {
    const res = spawnNearClosestPeer({
      candidates: [dcand(A, 5, 2, 0, 0), dcand(B, 80, 0, 300, 0)],
      selfPeerId: SELF, others: [], walls: [], cellSoftCap: 2,
    });
    expect(res.anchorPeerId).toBe(B);
  });
});
