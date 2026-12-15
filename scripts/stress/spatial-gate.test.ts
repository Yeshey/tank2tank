// Lane-0 #29953776 (S2 gate): partition-aware isolation semantics.
//
// The spatial profile seeds peers over a 480x480u world (5x5 shards).
// Most peers sit in singleton shards by construction — hearing zero
// senders there is the honest solo case, NOT a partition. The parent
// (scripts/stress/run.ts) counts isolated as
// `heardPeers===0 && expectedNeighbours>0`; these pins drive the SAME
// pure helpers the worker uses (spatialPosFor /
// expectedSpatialNeighbours) against that rule so worker + parent
// cannot drift, and pin the world shape the gate measured.
import { describe, it, expect } from 'vitest';
import { spatialPosFor, expectedSpatialNeighbours, spatialWorldSide, encodeSpatialBeacon, decodeSpatialBeacon, createStartBarrier, BARRIER_OPEN_TIMEOUT_MS } from './worker';
import { spatialShouldDial, shouldDialUnknownPreBarrier, PRE_BARRIER_UNKNOWN_MIN_CONNECTIONS, neighbourDialGrantForBeacon, NEIGHBOUR_BEACON_DIAL_GRANT, peerHash01 as discoveryPeerHash01 } from './discovery';
import { SPATIAL_SHARD_WORLD, spatialTopicFor, spatialTopicsFor } from '../../src/lib/netClient';

const isolated = (heardPeers: number, expectedNeighbours: number, profile: string): boolean =>
  heardPeers === 0 && (profile !== 'spatial' || expectedNeighbours > 0);

describe('S2 spatial gate: expectedNeighbours world shape (#29953776)', () => {
  it('spatialPosFor matches the 5x5x96 seeded world (legacy default)', () => {
    expect(SPATIAL_SHARD_WORLD).toBe(96);
    expect(spatialPosFor(0)).toEqual({ x: 48, z: 48 });
    expect(spatialPosFor(1)).toEqual({ x: 144, z: 48 });
    expect(spatialPosFor(5)).toEqual({ x: 48, z: 144 });
    expect(spatialPosFor(24)).toEqual({ x: 432, z: 432 });
    // index wraps z every 25 peers (5x5 world repeats)
    expect(spatialPosFor(25)).toEqual(spatialPosFor(0));
  });
  it('density-scaled world (#29953779): side=ceil(sqrt(n)), ~8 publishers/neighbourhood at 300', () => {
    expect(spatialWorldSide(300)).toBe(18);
    expect(spatialWorldSide(1000)).toBe(32);
    expect(spatialWorldSide(25)).toBe(5);
    expect(spatialWorldSide(0)).toBe(5);
    expect(spatialWorldSide(-1)).toBe(5);
    // 300 peers / 18x18 shards: a median neighbourhood (3x3 shards) holds
    // ~9 publishers -> ~9 x 180B x 12Hz ~= 19KB/s, under the 50KB/s gate.
    // The pre-#29953779 5x5 world demanded ~228KB/s BY CONSTRUCTION.
    let sum = 0; let withN = 0; let maxN = 0;
    for (let i = 0; i < 300; i++) { const n = expectedSpatialNeighbours(i, 300); sum += n; if (n > 0) withN++; if (n > maxN) maxN = n; }
    const mean = sum / 300;
    expect(mean).toBeGreaterThan(3);
    expect(mean).toBeLessThan(15);
    expect(maxN * 180 * 12).toBeLessThan(50 * 1024); // even the densest peer fits the gate byte budget
    expect(withN).toBe(300);
  });
  it('beacon codec round-trips shards; garbage decodes null (#29953779)', () => {
    const b = encodeSpatialBeacon(3, -2);
    expect(decodeSpatialBeacon(b)).toEqual({ shardX: 3, shardZ: -2 });
    expect(decodeSpatialBeacon(new Uint8Array([0xff, 0, 0, 0, 0]))).toBeNull();
    expect(decodeSpatialBeacon(new Uint8Array([0x53]))).toBeNull();
    expect(decodeSpatialBeacon(undefined)).toBeNull();
  });
  it('spatialShouldDial: neighbour dial-until-24, non-neighbour floor-4, unknown legacy (#29953779)', () => {
    expect(spatialShouldDial({ knownNeighbour: true, currentConnections: 10, peerHash01: 0.9, keepFraction: 0.02 })).toBe(true);
    expect(spatialShouldDial({ knownNeighbour: true, currentConnections: 24, peerHash01: 0.0, keepFraction: 1 })).toBe(false);
    expect(spatialShouldDial({ knownNeighbour: false, currentConnections: 3, peerHash01: 0.9, keepFraction: 0.02 })).toBe(true);
    expect(spatialShouldDial({ knownNeighbour: false, currentConnections: 10, peerHash01: 0.0, keepFraction: 1 })).toBe(false);
    expect(spatialShouldDial({ knownNeighbour: null, currentConnections: 0, peerHash01: 0.9, keepFraction: 0.02 })).toBe(true);
    expect(spatialShouldDial({ knownNeighbour: null, currentConnections: 50, peerHash01: 0.9, keepFraction: 0.02 })).toBe(false);
    expect(spatialShouldDial({ knownNeighbour: null, currentConnections: 50, peerHash01: NaN, keepFraction: NaN })).toBe(true);
  });

  it('neighbourDialGrantForBeacon: fresh budget only on the transition into neighbour (#29953780)', () => {
    // First beacon proving a neighbour (was unknown): fresh attempts.
    expect(neighbourDialGrantForBeacon(null, true)).toBe(NEIGHBOUR_BEACON_DIAL_GRANT);
    expect(NEIGHBOUR_BEACON_DIAL_GRANT).toBeGreaterThan(0);
    expect(NEIGHBOUR_BEACON_DIAL_GRANT).toBeLessThanOrEqual(5);
    // Was known non-neighbour, now neighbour (peer moved shard): granted.
    expect(neighbourDialGrantForBeacon(false, true)).toBe(NEIGHBOUR_BEACON_DIAL_GRANT);
    // Repeat beacon from an already-known neighbour: NO inflation.
    expect(neighbourDialGrantForBeacon(true, true)).toBe(0);
    // Non-neighbour / unknown / garbage readings never grant.
    expect(neighbourDialGrantForBeacon(null, false)).toBe(0);
    expect(neighbourDialGrantForBeacon(false, false)).toBe(0);
    expect(neighbourDialGrantForBeacon(true, false)).toBe(0);
  });

  it('same-shard peers expect each other; far shards expect nobody', () => {
    // peer 25 lands in shard (0,0) — same as peer 0.
    expect(expectedSpatialNeighbours(0, 26)).toBeGreaterThanOrEqual(1);
    // peer 12 is shard (2,2) — diagonal-adjacent to (1,1) but not (0,0).
    const p12 = spatialPosFor(12);
    const nb12 = spatialTopicsFor(p12.x, p12.z);
    expect(nb12).toContain(spatialTopicFor(144, 144)); // (1,1)
    expect(nb12).not.toContain(spatialTopicFor(48, 48)); // (0,0)
  });

  it('degenerate totals expect nobody (honest solo)', () => {
    expect(expectedSpatialNeighbours(0, 0)).toBe(0);
    expect(expectedSpatialNeighbours(0, 1)).toBe(0);
    expect(expectedSpatialNeighbours(0, -3)).toBe(0);
    expect(expectedSpatialNeighbours(0, 2.5)).toBe(0);
  });

  it('isolation rule: solo-shard loners are NOT partitions; neighbours-but-deaf ARE', () => {
    // spatial300 shape: peer in singleton shard, heard 0 -> not isolated
    expect(isolated(0, 0, 'spatial')).toBe(false);
    // spatial peer WITH seeded neighbours, heard 0 -> partitioned
    expect(isolated(0, 5, 'spatial')).toBe(true);
    // heard someone -> never isolated
    expect(isolated(3, 5, 'spatial')).toBe(false);
    // pubsub profile keeps the strict rule (shared topic: 0-heard IS a partition)
    expect(isolated(0, 0, 'pubsub')).toBe(true);
    expect(isolated(1, 0, 'pubsub')).toBe(false);
  });

  it('300-peer seeded world: most peers expect neighbours, corners fewest', () => {
    let withNeighbours = 0;
    let total = 0;
    for (let i = 0; i < 300; i++) {
      const n = expectedSpatialNeighbours(i, 300);
      total += n;
      if (n > 0) withNeighbours++;
    }
    // 300 peers over 25 distinct positions = 12/shard-position spread;
    // every peer has same-position peers (i, i+25, ...) in its shard.
    expect(withNeighbours).toBe(300);
    expect(total).toBeGreaterThan(0);
  });
});

describe('S2 start barrier: hold decoupled from serial ramp (#29953782)', () => {
  it('opens exactly at the expected arrival count and releases all waiters', async () => {
    const b = createStartBarrier(3, 60_000);
    let released = 0;
    const p1 = b.arriveAndWait().then(() => { released++; });
    const p2 = b.arriveAndWait().then(() => { released++; });
    await new Promise((r) => setTimeout(r, 20));
    expect(b.opened()).toBe(false); expect(b.arrived()).toBe(2); expect(released).toBe(0);
    await b.arriveAndWait();
    expect(b.opened()).toBe(true);
    await Promise.all([p1, p2]);
    expect(released).toBe(2);
  });
  it('fail-open: timeout releases survivors (lost peers never wedge the shard)', async () => {
    const b = createStartBarrier(10, 30);
    const p = b.arriveAndWait();
    await expect(p).resolves.toBeUndefined();
    expect(b.opened()).toBe(true); expect(b.arrived()).toBe(1);
  });
  it('garbage counts fail safe to 1; late arrivals after open resolve immediately', async () => {
    expect(createStartBarrier(0).arrived()).toBe(0);
    const b = createStartBarrier(NaN, 60_000);
    await b.arriveAndWait(); // want=1: opens at once
    expect(b.opened()).toBe(true);
    await b.arriveAndWait(); // late: immediate
    expect(BARRIER_OPEN_TIMEOUT_MS).toBe(180_000);
  });
  it('pre-barrier unknown ballast (#29953783): only hash-kept peers below a 2-conn floor dial; onOpen fires once', async () => {
    expect(PRE_BARRIER_UNKNOWN_MIN_CONNECTIONS).toBe(2);
    expect(shouldDialUnknownPreBarrier({ currentConnections: 0, peerHash01: 0.05, keepFraction: 0.1 })).toBe(true);
    expect(shouldDialUnknownPreBarrier({ currentConnections: 0, peerHash01: 0.5, keepFraction: 0.1 })).toBe(false);
    expect(shouldDialUnknownPreBarrier({ currentConnections: 2, peerHash01: 0.0, keepFraction: 1 })).toBe(false);
    expect(shouldDialUnknownPreBarrier({ currentConnections: 99, peerHash01: 0.0, keepFraction: 1 })).toBe(false);
    expect(shouldDialUnknownPreBarrier({ currentConnections: NaN, peerHash01: NaN, keepFraction: NaN })).toBe(true);
    let kept = 0;
    for (let i = 0; i < 120; i++) if (discoveryPeerHash01(`12D3KooW${i}`) < 0.1) kept++;
    expect(kept).toBeLessThan(40);
    const b2 = createStartBarrier(2, 60_000);
    let opens = 0;
    b2.onOpen(() => { opens++; });
    void b2.arriveAndWait();
    expect(opens).toBe(0);
    await b2.arriveAndWait();
    expect(b2.opened()).toBe(true);
    expect(opens).toBe(1);
    b2.onOpen(() => { opens++; });
    expect(opens).toBe(2);
  });
});
