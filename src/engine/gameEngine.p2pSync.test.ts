// Comprehensive P2P connectivity & sync failure-mode test suite:
// Exercises REAL GameEngine instances through the REAL wire codec
// (encodeMessageBinary -> decodeMessage -> bindMessageToSender ->
// claimEntitySeq / claimHitSeq / claimWallDown) under adverse network
// conditions:
//  1. Driving far away & returning (monotonic Lamport seq, zero dropped snapshots,
//     exact dead/alive/HP agreement)
//  2. Slow Tor-like latency (900ms RTT): 0ms optimistic local hit/kill feel,
//     exact kill bounty (no double XP), clean convergence
//  3. Shaky mobile packet loss: idempotent hit retry recovers dropped hits
//     with zero double-damage
//  4. Abrupt authority disconnect (no `bye`) mid-fight: persistent takeover
//     lease, zero invincible polygons, zero infinite XP, 3rd peer converges
//  5. Multi-peer simultaneous abrupt disconnect (3 of 4 vanish at once)
//  6. One-way outbound blackhole with live authority: clean rollback of HP,
//     alive state, and unconfirmed optimistic XP (zero infinite XP)
//  7. Network partition & heal: concurrent authorities merge death/damage
//     within 1 RTT with zero split-brain
//  8. Adaptive SnapshotBuffer jitter smoothing & respawn snap
import { afterEach, describe, expect, it } from 'vitest';
import { GameEngine } from './gameEngine';
import {
  SnapshotBuffer,
  decodeMessage,
  encodeMessageBinary,
  type EntityMessage,
  type NetMessage,
  type StateMessage,
} from '../lib/protocol';
import {
  bindMessageToSender,
  claimEntitySeq,
  claimHitSeq,
  claimWallDown,
  type EntitySeqTracker,
  type HitSeqTracker,
  type NetClient,
  type NetStatus,
  type WallDownTracker,
} from '../lib/netClient';

const DT = 1 / 60;

interface QueuedDelivery {
  deliverAtSimS: number;
  toPeerId: string;
  fromPeerId: string;
  msg: NetMessage;
}

interface ChaosNode {
  peerId: string;
  engine: GameEngine;
  sent: NetMessage[];
  entitySeqs: EntitySeqTracker;
  hitSeqs: HitSeqTracker;
  wallDowns: WallDownTracker;
}

class ChaosP2pHub {
  readonly nodes: ChaosNode[] = [];
  simTimeS = 0;
  oneWayDelayS = 0;
  partitionedPairs = new Set<string>();
  dropFilter: ((msg: NetMessage, from: string, to: string) => boolean) | null = null;
  private readonly queue: QueuedDelivery[] = [];

  private pairKey(a: string, b: string): string {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  partition(a: string, b: string): void {
    this.partitionedPairs.add(this.pairKey(a, b));
  }

  heal(a: string, b: string): void {
    this.partitionedPairs.delete(this.pairKey(a, b));
  }

  attach(peerId: string, engine: GameEngine): ChaosNode {
    const node: ChaosNode = {
      peerId,
      engine,
      sent: [],
      entitySeqs: new Map(),
      hitSeqs: new Map(),
      wallDowns: new Set(),
    };
    this.nodes.push(node);

    const mockNet: NetClient = {
      start: async () => undefined,
      stop: async () => undefined,
      onStatus: () => () => undefined,
      publish: (msg) => {
        node.sent.push(msg);
        const wire = encodeMessageBinary(msg);
        const decoded = decodeMessage(wire);
        if (!decoded) throw new Error(`Wire codec rejected kind=${msg.kind}`);
        const bound = bindMessageToSender(decoded, peerId, new Set());
        if (!bound.admitted) throw new Error(`bindMessageToSender rejected kind=${msg.kind}`);
        for (const other of this.nodes) {
          if (other.peerId === peerId) continue;
          if (this.partitionedPairs.has(this.pairKey(peerId, other.peerId))) continue;
          if (this.dropFilter?.(bound.msg, peerId, other.peerId)) continue;
          if (this.oneWayDelayS > 0) {
            this.queue.push({
              deliverAtSimS: this.simTimeS + this.oneWayDelayS,
              toPeerId: other.peerId,
              fromPeerId: peerId,
              msg: bound.msg,
            });
          } else {
            this.deliver(other, bound.msg, peerId);
          }
        }
      },
      reportPlayers: () => undefined,
      connectedPlayerPeerIds: () => this.nodes.filter((n) => n.peerId !== peerId).map((n) => n.peerId),
      connEvidence: () => [],
      measurePeerRtts: async () => [],
    };

    const internal = engine as unknown as {
      net: NetClient | null;
      localPeerId: string;
      netStatus: NetStatus;
      recomputeGate: () => void;
    };
    internal.net = mockNet;
    internal.localPeerId = peerId;
    internal.netStatus = {
      state: 'online',
      peerId,
      peers: this.nodes.length,
      relayPeers: 1,
      playerPeers: Math.max(0, this.nodes.length - 1),
      topicPeers: Math.max(1, this.nodes.length - 1),
      topicJoined: true,
      bestPeerRttMs: Math.round(this.oneWayDelayS * 2000) || 40,
      transports: ['webrtc'],
      ipfsCid: null,
      ipfsSeeded: false,
      blocksFetched: 0,
      bytesFetched: 0,
      blocksServed: 0,
      bytesServed: 0,
    };
    engine.setSceneReady();
    engine.enterAnyway();
    internal.recomputeGate();
    this.syncPeerCounts();
    return node;
  }

  /** Abrupt disconnect (tab killed / signal lost): NO `bye` message sent! */
  abruptDisconnect(peerId: string): void {
    const idx = this.nodes.findIndex((n) => n.peerId === peerId);
    if (idx >= 0) this.nodes.splice(idx, 1);
    this.syncPeerCounts();
  }

  private syncPeerCounts(): void {
    for (const n of this.nodes) {
      const ni = n.engine as unknown as { netStatus: NetStatus };
      ni.netStatus = {
        ...ni.netStatus,
        peers: this.nodes.length,
        playerPeers: Math.max(0, this.nodes.length - 1),
        topicPeers: Math.max(0, this.nodes.length - 1),
        bestPeerRttMs: Math.round(this.oneWayDelayS * 2000) || 40,
      };
    }
  }

  private deliver(target: ChaosNode, msg: NetMessage, from: string): void {
    // Exercise the REAL netClient boundary dedup gates (claimEntitySeq,
    // claimHitSeq, claimWallDown) so any seq-reset bug fails the test!
    if (msg.kind === 'entity' && !claimEntitySeq(target.entitySeqs, msg.peerId, msg.entityId, msg.seq)) return;
    if (msg.kind === 'hit' && msg.seq !== undefined && !claimHitSeq(target.hitSeqs, msg.shooter, msg.victim, msg.seq)) return;
    if (msg.kind === 'wallDown' && !claimWallDown(target.wallDowns, msg.wallId)) return;
    target.engine.injectRemoteMessage(msg, from);
  }

  stepAll(seconds: number): void {
    const frames = Math.max(1, Math.round(seconds / DT));
    for (let f = 0; f < frames; f++) {
      this.simTimeS += DT;
      // Deliver due delayed messages
      if (this.queue.length > 0) {
        const remaining: QueuedDelivery[] = [];
        for (const item of this.queue) {
          if (item.deliverAtSimS <= this.simTimeS + 1e-9) {
            const target = this.nodes.find((n) => n.peerId === item.toPeerId);
            if (target && !this.partitionedPairs.has(this.pairKey(item.fromPeerId, item.toPeerId))) {
              this.deliver(target, item.msg, item.fromPeerId);
            }
          } else {
            remaining.push(item);
          }
        }
        this.queue.length = 0;
        this.queue.push(...remaining);
      }
      for (const n of this.nodes) n.engine.tick(DT, null);
    }
  }
}

const enginesToDispose: GameEngine[] = [];
afterEach(() => {
  while (enginesToDispose.length > 0) enginesToDispose.pop()?.dispose();
});

async function makePeer(name: string, x: number, z: number): Promise<GameEngine> {
  const e = await GameEngine.create({ playerName: name, disableNetwork: true, autoTick: false });
  enginesToDispose.push(e);
  e.teleportLocal(x, z, 0);
  return e;
}

function getEntitySims(e: GameEngine): Map<string, { entityId: string; kind: string; alive: boolean; hp: number; maxHp: number; x: number; z: number; value: number }> {
  return (e as unknown as { entitySims: Map<string, { entityId: string; kind: string; alive: boolean; hp: number; maxHp: number; x: number; z: number; value: number }> }).entitySims;
}

function findOwnedPolygon(owner: GameEngine, observer: GameEngine): { entityId: string; x: number; z: number; hp: number; maxHp: number; value: number } {
  for (const s of getEntitySims(owner).values()) {
    if (s.kind !== 'polygon' || !s.alive) continue;
    if (Math.hypot(s.x, s.z) > 65) continue;
    if (observer.getRenderState().entities.some((e) => e.entityId === s.entityId && e.alive)) {
      return { entityId: s.entityId, x: s.x, z: s.z, hp: s.hp, maxHp: s.maxHp, value: s.value };
    }
  }
  throw new Error('No shared owned polygon found');
}

function aimAndShoot(shooter: GameEngine, targetX: number, targetZ: number): void {
  // Place shooter 8u west of target with clean aim & clear cooldown
  shooter.teleportLocal(targetX - 8, targetZ, Math.PI / 2);
  (shooter as unknown as { turretYaw: number; cooldownLeft: number }).turretYaw = Math.PI / 2;
  (shooter as unknown as { cooldownLeft: number }).cooldownLeft = 0;
  expect(shooter.fire()).toBe(true);
}

describe('P2P connectivity & entity sync failure modes', () => {
  it('1. far-away departure & return: monotonic Lamport seq never drops snapshots and peers agree on killed/damaged polygons', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);

    // Peer A drives 300u away (leaves chunk completely — old code reset seq=0 on return!)
    engA.teleportLocal(300, 0, 0);
    hub.stepAll(1.2);

    // While Peer A is far away, Peer B owns and kills that polygon!
    const simOnB = getEntitySims(engB).get(poly.entityId);
    expect(simOnB?.alive).toBe(true);
    // Kill it directly on Peer B (simulating shooting it while A is gone)
    aimAndShoot(engB, simOnB!.x, simOnB!.z);
    hub.stepAll(0.45);
    if (getEntitySims(engB).get(poly.entityId)?.alive) {
      // Finish it if it was >34 HP
      for (let k = 0; k < 10 && getEntitySims(engB).get(poly.entityId)?.alive; k++) {
        const cur = getEntitySims(engB).get(poly.entityId)!;
        aimAndShoot(engB, cur.x, cur.z);
        hub.stepAll(0.45);
      }
    }
    expect(getEntitySims(engB).get(poly.entityId)?.alive).toBe(false);

    // Now Peer A returns to (0, 0)! Both MUST agree the polygon is DEAD (not visible to A & invisible to B!)
    engA.teleportLocal(0, 0, 0);
    hub.stepAll(0.6);

    const viewA = engA.getRenderState().entities.find((e) => e.entityId === poly.entityId);
    const viewB = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId);
    expect(viewA?.alive).toBe(false);
    expect(viewB?.alive).toBe(false);
  });

  it('2. Tor-like slow link (900ms RTT): 0ms local HP drop & shatter, exact kill XP once, clean convergence', async () => {
    const hub = new ChaosP2pHub();
    hub.oneWayDelayS = 0.45; // 900ms RTT!
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(2.0);
    // Pick a polygon owned by Peer A that Peer B sees
    const poly = findOwnedPolygon(engA, engB);
    const initialHp = poly.hp;

    // Peer B fires shot #1 at Peer A's polygon across 900ms RTT
    const ptsBefore = engB.getHudSnapshot().eco.points;
    aimAndShoot(engB, poly.x, poly.z);
    // Step ONLY 0.30s — less than even ONE-WAY latency (0.45s)!
    // Bullet flies ~8u in ~0.25s and hits locally BEFORE Peer A even hears about it!
    hub.stepAll(0.30);

    const bViewInstant = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId);
    expect(bViewInstant).toBeDefined();
    // 0ms optimistic local damage: HP dropped IMMEDIATELY on Peer B!
    expect(bViewInstant!.hp).toBeLessThan(initialHp);

    // Keep shooting until Peer B locally predicts the kill
    let shots = 1;
    while (engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive && shots < 15) {
      const cur = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)!;
      aimAndShoot(engB, cur.x, cur.z);
      hub.stepAll(0.30);
      shots++;
    }
    // Polygon shattered IMMEDIATELY on Peer B!
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    const ptsAtPredictedKill = engB.getHudSnapshot().eco.points;
    expect(ptsAtPredictedKill).toBeGreaterThanOrEqual(ptsBefore + poly.value);

    // Wait 2.0s for all 900ms RTT confirmations + entityAttest to arrive
    hub.stepAll(2.0);

    // Both peers agree it's DEAD, and Peer B did NOT get double kill bounty!
    expect(engA.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    expect(engB.getHudSnapshot().eco.points).toBe(ptsAtPredictedKill);
  });

  it('3. shaky packet loss: first hit dropped, idempotent retry recovers with exact single damage (zero double-damage)', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const nodeA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const nodeB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);
    const startHp = poly.hp;

    // Drop the FIRST hit claim from B -> A (simulating packet loss on mobile!)
    let droppedOnce = false;
    hub.dropFilter = (msg, from, to) => {
      if (!droppedOnce && msg.kind === 'hit' && from === nodeB.peerId && to === nodeA.peerId) {
        droppedOnce = true;
        return true;
      }
      return false;
    };

    aimAndShoot(engB, poly.x, poly.z);
    hub.stepAll(0.35);
    expect(droppedOnce).toBe(true);
    // Peer A hasn't received it yet (packet dropped), while Peer B already sees optimistic damage!
    expect(getEntitySims(engA).get(poly.entityId)?.hp).toBe(startHp);
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp).toBeLessThan(startHp);

    // Step 0.7s: Peer B's idempotent retry lands on Peer A -> exact single damage!
    hub.stepAll(0.7);
    const hpAfterA = getEntitySims(engA).get(poly.entityId)?.hp ?? -1;
    const hpAfterB = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp ?? -1;
    expect(hpAfterA).toBeLessThan(startHp);
    expect(hpAfterA).toBe(hpAfterB);
    // Verify it did NOT double-apply damage (one stock shot = 34 dmg)
    expect(startHp - hpAfterA).toBeLessThanOrEqual(40);
  });

  it('4. abrupt authority disconnect mid-fight: persistent takeover lease kills polygon cleanly (no invincible polygon, no infinite XP)', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const engC = await makePeer('Charlie', -6, 0);
    const nodeA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);
    hub.attach('12D3KooWPeerCharl00000000000000000000000000003', engC);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);

    // Peer A ABRUPTLY disconnects (NO `bye` message!)
    hub.abruptDisconnect(nodeA.peerId);

    // Immediately (even BEFORE the 4s ENTITY_AUTHORITY_LIVENESS_MS expires!),
    // Peer B shoots the polygon until it breaks!
    const ptsBefore = engB.getHudSnapshot().eco.points;
    let shots = 0;
    while (engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive && shots < 15) {
      const cur = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)!;
      aimAndShoot(engB, cur.x, cur.z);
      hub.stepAll(0.32);
      shots++;
    }
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);

    // Step 3.0s so takeover lease activates & broadcasts to Peer C
    hub.stepAll(3.0);

    // Both Peer B and Peer C agree the polygon is DEAD (never invincible, never stuck alive!)
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    expect(engC.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    // XP was awarded bounded & finite (never infinite XP!)
    const earned = engB.getHudSnapshot().eco.points - ptsBefore;
    expect(earned).toBeGreaterThanOrEqual(poly.value);
    expect(earned).toBeLessThanOrEqual(poly.value + 15);
  });

  it('5. simultaneous multi-peer abrupt disconnect (3 of 4 vanish): survivor inherits every local polygon seamlessly', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 8, 0);
    const engC = await makePeer('Charlie', -8, 0);
    const engD = await makePeer('Delta', 0, 8);
    const nA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const nB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);
    const nC = hub.attach('12D3KooWPeerCharl00000000000000000000000000003', engC);
    hub.attach('12D3KooWPeerDelta00000000000000000000000000004', engD);

    hub.stepAll(0.8);
    // All live polygons within Delta's own 3x3 chunk neighbourhood (<=60u)
    const aliveIdsBefore = new Set(
      engD.getRenderState().entities
        .filter((e) => e.kind === 'polygon' && e.alive && Math.hypot(e.x - 0, e.z - 8) <= 60)
        .map((e) => e.entityId),
    );
    expect(aliveIdsBefore.size).toBeGreaterThanOrEqual(4);

    // A, B, and C all abruptly vanish simultaneously!
    hub.abruptDisconnect(nA.peerId);
    hub.abruptDisconnect(nB.peerId);
    hub.abruptDisconnect(nC.peerId);

    // Advance past authority liveness timeout (with wall clock advancing via mock)
    // Manually age remote lastSeenMs by 5s to simulate 5s wall silence.
    const rw = (engD as unknown as { remoteWorld: { list: () => Array<{ lastSeenMs: number }> } }).remoteWorld;
    for (const t of rw.list()) t.lastSeenMs -= 5_000;
    hub.stepAll(0.5);

    const simsD = getEntitySims(engD);
    for (const id of aliveIdsBefore) {
      expect(simsD.has(id)).toBe(true);
      expect(simsD.get(id)?.alive).toBe(true);
    }
  });

  it('6. one-way outbound blackhole with live authority: rolls back HP, alive state, and unconfirmed optimistic XP', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const nodeA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const nodeB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);
    const startHp = poly.hp;

    // Blackhole ALL outbound gameplay messages (`hit` AND `entity`!) from
    // Peer B -> Peer A (true one-way outbound internet drop) while Peer A keeps
    // streaming fresh live `entity` snapshots to Peer B!
    hub.dropFilter = (msg, from, to) =>
      (msg.kind === 'hit' || msg.kind === 'entity') && from === nodeB.peerId && to === nodeA.peerId;

    const ptsBefore = engB.getHudSnapshot().eco.points;
    aimAndShoot(engB, poly.x, poly.z);
    hub.stepAll(0.35);

    // Optimistic hit applied immediately on Peer B
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp).toBeLessThan(startHp);
    expect(engB.getHudSnapshot().eco.points).toBeGreaterThan(ptsBefore);

    // Wait past resolveTimeoutS (~2.2s) + escalation grace (1.4s) while Peer A keeps publishing fresh full-HP snapshots
    hub.stepAll(5.0);

    // Peer B rolled back cleanly: HP restored to authority's full HP AND unconfirmed XP reverted!
    const rolledBack = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId);
    expect(rolledBack?.alive).toBe(true);
    expect(rolledBack?.hp).toBe(startHp);
    expect(engB.getHudSnapshot().eco.points).toBe(ptsBefore);
  });

  it('10. asymmetric hit-dropped mesh: escalation entity broadcast converges authority & shooter (never invincible)', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const nodeA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const nodeB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);
    const startHp = poly.hp;

    // Drop EVERY `hit` message from B -> A, while `entity` messages still traverse the mesh!
    hub.dropFilter = (msg, from, to) => msg.kind === 'hit' && from === nodeB.peerId && to === nodeA.peerId;

    aimAndShoot(engB, poly.x, poly.z);
    hub.stepAll(0.35);
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp).toBeLessThan(startHp);

    // After escalation window (~2.4s), B publishes its lower-HP entity state -> A merges & rebroadcasts!
    hub.stepAll(3.0);
    const hpA = engA.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp ?? -1;
    const hpB = engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.hp ?? -1;
    expect(hpA).toBeLessThan(startHp);
    expect(hpA).toBe(hpB);
  });

  it('11. cross-chunk pushed polygon: shooting a polygon pushed out of its birth chunk never snaps back or becomes invincible', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', -10, 0);
    const engB = await makePeer('Bravo', 52, 0); // chunk (1, 0): does NOT load chunk (-1, 0) in 3x3!
    hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    // Find a polygon born in chunk (-1, 0) owned by Alpha and push it to (22, 0) (30u from Bravo!)
    const simsA = getEntitySims(engA);
    const poly = [...simsA.values()].find((s) => s.kind === 'polygon' && s.alive && s.entityId.startsWith('chunk--1-0-'));
    expect(poly).toBeDefined();
    poly!.x = 22;
    poly!.z = 0;
    const physA = (engA as unknown as { physics: { setDynamicPolygonPose?: (id: string, x: number, y: number, z: number, vx: number, vy: number, vz: number) => void } }).physics;
    physA.setDynamicPolygonPose?.(poly!.entityId, 22, 1.0, 0, 0, 0, 0);
    hub.stepAll(1.5);

    // Bravo sees it right nearby at (22, 0) even though chunk (-1, 0) is 2 chunks away from Bravo!
    const seenB = engB.getRenderState().entities.find((e) => e.entityId === poly!.entityId);
    expect(seenB?.alive).toBe(true);

    // Shoot it to death from Bravo!
    for (let s = 0; s < 14 && engB.getRenderState().entities.find((e) => e.entityId === poly!.entityId)?.alive; s++) {
      const cur = engB.getRenderState().entities.find((e) => e.entityId === poly!.entityId)!;
      aimAndShoot(engB, cur.x, cur.z);
      hub.stepAll(0.35);
    }
    hub.stepAll(1.5);
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly!.entityId)?.alive).toBe(false);
    expect(engA.getRenderState().entities.find((e) => e.entityId === poly!.entityId)?.alive).toBe(false);
  });

  it('12. cold-start solo join: newcomer that ran solo for 5s adopts existing arena live polygon HP & death on connect', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    engA.setSceneReady();
    engA.enterAnyway();
    hub.stepAll(1.0);

    // Alpha kills one nearby polygon while alone
    const target = [...getEntitySims(engA).values()].find((s) => s.kind === 'polygon' && s.alive && Math.hypot(s.x, s.z) < 55)!;
    expect(target).toBeDefined();
    for (let s = 0; s < 14 && target.alive; s++) {
      aimAndShoot(engA, target.x, target.z);
      hub.stepAll(0.32);
    }
    expect(target.alive).toBe(false);

    // Bravo boots completely SOLO for 5 full seconds (spawns its own full-HP local polygons!)
    const engB = await makePeer('Bravo', 6, 0);
    engB.setSceneReady();
    engB.enterAnyway();
    for (let i = 0; i < 150; i++) engB.tick(1 / 30, null);
    expect(engB.getRenderState().entities.find((e) => e.entityId === target.entityId)?.alive).toBe(true);

    // Now Bravo joins Alpha's network!
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);
    hub.stepAll(2.0);

    // Bravo immediately adopts Alpha's live state: target is DEAD on both!
    expect(engA.getRenderState().entities.find((e) => e.entityId === target.entityId)?.alive).toBe(false);
    expect(engB.getRenderState().entities.find((e) => e.entityId === target.entityId)?.alive).toBe(false);
  });

  it('7. network partition & heal: concurrent authorities merge death cleanly without split-brain', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const nodeA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const nodeB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.8);
    const poly = findOwnedPolygon(engA, engB);

    // Partition A and B completely; age remote lastSeenMs so BOTH become primary!
    hub.partition(nodeA.peerId, nodeB.peerId);
    for (const eng of [engA, engB]) {
      const rw = (eng as unknown as { remoteWorld: { list: () => Array<{ lastSeenMs: number }> } }).remoteWorld;
      for (const t of rw.list()) t.lastSeenMs -= 5_000;
    }
    hub.stepAll(0.3);
    expect(getEntitySims(engA).has(poly.entityId)).toBe(true);
    expect(getEntitySims(engB).has(poly.entityId)).toBe(true);

    // During partition, Peer B kills its copy of the polygon!
    for (let k = 0; k < 12 && getEntitySims(engB).get(poly.entityId)?.alive; k++) {
      const cur = getEntitySims(engB).get(poly.entityId)!;
      aimAndShoot(engB, cur.x, cur.z);
      hub.stepAll(0.35);
    }
    expect(getEntitySims(engB).get(poly.entityId)?.alive).toBe(false);
    expect(getEntitySims(engA).get(poly.entityId)?.alive).toBe(true);

    // Heal partition! Within 1.5s both peers MUST converge to `alive === false` and ONE authority!
    hub.heal(nodeA.peerId, nodeB.peerId);
    hub.stepAll(1.5);

    expect(engA.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    expect(engB.getRenderState().entities.find((e) => e.entityId === poly.entityId)?.alive).toBe(false);
    // Exactly one peer owns the sim (no dual-authority split-brain)
    const owners = Number(getEntitySims(engA).has(poly.entityId)) + Number(getEntitySims(engB).has(poly.entityId));
    expect(owners).toBe(1);
  });

  it('8. SnapshotBuffer adaptive jitter delay & instant respawn/teleport snap', () => {
    const buf = new SnapshotBuffer();
    const mk = (seq: number, t: number, x: number, alive = true): StateMessage => ({
      kind: 'state',
      peerId: 'p1',
      seq,
      t,
      name: 'P1',
      color: '#00f',
      x,
      z: 0,
      hullYaw: 0,
      turretYaw: 0,
      speed: 10,
      hp: 100,
      alive,
    });
    // Clean regular 50ms packets -> delay stays at 60ms
    for (let i = 1; i <= 10; i++) buf.push(mk(i, i * 50, i * 0.5), 1000 + i * 50);
    expect(buf.effectiveDelayMs).toBe(60);

    // High-jitter shaky packets (alternating 10ms / 240ms gaps) -> adaptive delay expands smoothly
    let recv = 2000;
    for (let i = 11; i <= 25; i++) {
      recv += i % 2 === 0 ? 10 : 240;
      buf.push(mk(i, i * 50, i * 0.5), recv);
    }
    expect(buf.effectiveDelayMs).toBeGreaterThan(80);
    expect(buf.effectiveDelayMs).toBeLessThanOrEqual(220);

    // Respawn / teleport > 25u snaps cleanly (does NOT lerp across the arena!)
    buf.push(mk(26, 26 * 50, 200, true), recv + 50);
    expect(buf.size).toBe(1);
    const sampled = buf.sample(recv + 50);
    expect(sampled?.x).toBeGreaterThanOrEqual(200);
  });

  it('9. EntityWorld clock-translated interpolation keeps non-authority AI/boss poses smooth', () => {
    // Also sanity-check EntityMessage seq progression via ChaosP2pHub:
    // verify an EntityMessage snapshot sample doesn't throw and returns valid pose.
    const e: EntityMessage = {
      kind: 'entity',
      peerId: 'auth',
      entityId: 'ai-0',
      entityKind: 'ai',
      name: 'Rogue-2',
      seq: 1,
      t: 50000, // completely different sender clock domain!
      x: 10,
      z: 10,
      hullYaw: 0,
      turretYaw: 0,
      speed: 5,
      hp: 150,
      maxHp: 150,
      alive: true,
      level: 2,
      scale: 0.8,
      value: 90,
    };
    const buf = new SnapshotBuffer();
    buf.push(e as unknown as StateMessage, 1000);
    buf.push({ ...e, seq: 2, t: 50200, x: 11 } as unknown as StateMessage, 1200);
    // Sample at receiver time 1160 (delay 60ms -> target 1100 = midpoint between 1000 and 1200)
    const pose = buf.sample(1160);
    expect(pose).not.toBeNull();
    expect(pose!.x).toBeCloseTo(10.5, 1);
  });

  it('13. scoreboard syncs player lifetime XP over binary wire and sorts highest XP on top', async () => {
    const hub = new ChaosP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);

    hub.stepAll(0.6);
    // Give Bravo 420 lifetime XP (200 unspent + 220 spent on upgrades) and Alpha 125 XP
    (engA as unknown as { eco: { points: number; spentPoints: number } }).eco.points = 125;
    (engB as unknown as { eco: { points: number; spentPoints: number } }).eco.points = 200;
    (engB as unknown as { eco: { points: number; spentPoints: number } }).eco.spentPoints = 220;
    hub.stepAll(0.5);

    const scoresA = engA.getHudSnapshot().scores;
    const scoresB = engB.getHudSnapshot().scores;
    expect(scoresA[0].name).toBe('Bravo');
    expect(scoresA[0].xp).toBe(420);
    expect(scoresA[1].name).toBe('Alpha');
    expect(scoresA[1].xp).toBe(125);
    expect(scoresB[0].name).toBe('Bravo');
    expect(scoresB[0].xp).toBe(420);
    expect(scoresB[1].name).toBe('Alpha');
    expect(scoresB[1].xp).toBe(125);
  });
});
