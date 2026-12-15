import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getChunkWalls, getChunksAround } from './maze';
import {
  DEFAULT_SPAWN, SPAWN_RING_RADII, pickSpawnAnchor, pointInsideWall, spawnNearClosestPeer, spawnRingCandidates,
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
    expect(r).toEqual({ x: DEFAULT_SPAWN.x, z: DEFAULT_SPAWN.z, anchorPeerId: null, anchorRttMs: null, radius: null, fallback: true });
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
    expect(r.fallback).toBe(true); // only radius 8..14 are legal radii; injected junk yields none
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
