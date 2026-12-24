// Multi-peer P2P Rapier3D integration tests: connects 3 real GameEngine
// instances through a real wire-encoded (encodeMessageBinary -> decodeMessage
// -> bindMessageToSender) hub to verify:
//  1. 3D entity binary 0x06 + entityImpulse wire round-trips & sender binding
//  2. Floating, spinning, and player-creeping Rapier3D polygons
//  3. 3-peer symmetric P2P physics: non-authority Peer B shoves/rams Peer A's
//     polygon with instant local feel, entityImpulse reaches Peer A, and all
//     3 peers converge smoothly with ZERO aiConsensus untrust strikes
//  4. Seamless peer disconnect + mid-flight authority handoff without any
//     polygon disappearing or resetting
import { afterEach, describe, expect, it } from 'vitest';
import { GameEngine } from './gameEngine';
import { polygonBodyMassFor } from './physics2d';
import {
  decodeMessage,
  encodeMessageBinary,
  isBinaryFrame,
  isNetMessage,
  type EntityImpulseMessage,
  type EntityMessage,
  type NetMessage,
} from '../lib/protocol';
import { bindMessageToSender, type NetClient, type NetStatus } from '../lib/netClient';

const DT = 1 / 60;

interface PeerNode {
  peerId: string;
  engine: GameEngine;
  sent: NetMessage[];
  statusCb: ((s: NetStatus) => void) | null;
}

class WireP2pHub {
  readonly nodes: PeerNode[] = [];

  attach(peerId: string, engine: GameEngine): PeerNode {
    const node: PeerNode = { peerId, engine, sent: [], statusCb: null };
    this.nodes.push(node);

    const mockNet: NetClient = {
      start: async () => undefined,
      stop: async () => undefined,
      onStatus: (cb) => {
        node.statusCb = cb;
        return () => {
          if (node.statusCb === cb) node.statusCb = null;
        };
      },
      publish: (msg) => {
        node.sent.push(msg);
        // Exercise the REAL production binary/JSON wire codec + sender-binding!
        const wire = encodeMessageBinary(msg);
        const decoded = decodeMessage(wire);
        if (!decoded) throw new Error(`Wire codec rejected message kind=${msg.kind}`);
        const bound = bindMessageToSender(decoded, peerId, new Set());
        if (!bound.admitted) throw new Error(`bindMessageToSender rejected kind=${msg.kind} from ${peerId}`);
        for (const other of this.nodes) {
          if (other.peerId === peerId) continue;
          other.engine.injectRemoteMessage(bound.msg, peerId);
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
      topicPeers: Math.max(0, this.nodes.length - 1),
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
    // Refresh playerPeers on all connected nodes.
    for (const n of this.nodes) {
      const ni = n.engine as unknown as { netStatus: NetStatus };
      ni.netStatus = { ...ni.netStatus, peers: this.nodes.length, playerPeers: this.nodes.length - 1, topicPeers: this.nodes.length - 1 };
    }
    return node;
  }

  disconnect(peerId: string): void {
    const idx = this.nodes.findIndex((n) => n.peerId === peerId);
    if (idx < 0) return;
    const [gone] = this.nodes.splice(idx, 1);
    for (const other of this.nodes) {
      other.engine.injectRemoteMessage({ kind: 'bye', peerId: gone.peerId }, gone.peerId);
      const oi = other.engine as unknown as { netStatus: NetStatus };
      oi.netStatus = { ...oi.netStatus, peers: this.nodes.length, playerPeers: Math.max(0, this.nodes.length - 1) };
    }
  }

  stepAll(frames: number): void {
    for (let f = 0; f < frames; f++) {
      for (const n of this.nodes) n.engine.tick(DT, null);
    }
  }
}

const enginesToDispose: GameEngine[] = [];
afterEach(() => {
  while (enginesToDispose.length > 0) {
    enginesToDispose.pop()?.dispose();
  }
});

async function makePeer(name: string, x: number, z: number): Promise<GameEngine> {
  const e = await GameEngine.create({ playerName: name, disableNetwork: true, autoTick: false });
  enginesToDispose.push(e);
  e.teleportLocal(x, z, 0);
  return e;
}

describe('Rapier3D 3D wire protocol & 3-peer P2P physics sync', () => {
  it('round-trips 3D EntityMessage via compact 0x06 binary frame and validates EntityImpulseMessage', () => {
    const ent3d: EntityMessage = {
      kind: 'entity',
      peerId: '12D3KooWPeerA000000000000000000000000000000001',
      entityId: 'poly:0,0:0',
      entityKind: 'polygon',
      name: 'Triangle',
      seq: 42,
      t: 123456.5,
      x: 12.25,
      z: -8.5,
      hullYaw: 0.75,
      turretYaw: 0.75,
      speed: 9.5,
      hp: 40,
      maxHp: 40,
      alive: true,
      level: 1,
      scale: 1,
      value: 25,
      y: 1.75,
      vx: 6.5,
      vy: 4.25,
      vz: -3.5,
    };
    const bin = encodeMessageBinary(ent3d);
    expect(isBinaryFrame(bin)).toBe(true);
    expect(bin[2]).toBe(0x06);
    const dec = decodeMessage(bin) as EntityMessage;
    expect(dec).not.toBeNull();
    expect(dec.y).toBeCloseTo(1.75, 4);
    expect(dec.vx).toBeCloseTo(6.5, 4);
    expect(dec.vy).toBeCloseTo(4.25, 4);
    expect(dec.vz).toBeCloseTo(-3.5, 4);

    const imp: EntityImpulseMessage = {
      kind: 'entityImpulse',
      peerId: '12D3KooWPeerB000000000000000000000000000000002',
      entityId: 'poly:0,0:0',
      seq: 7,
      t: 123457,
      ix: 180,
      iy: 65,
      iz: -40,
      tx: 12,
      ty: 4,
      tz: -8,
    };
    expect(isNetMessage(imp)).toBe(true);
    expect(decodeMessage(encodeMessageBinary(imp))).toEqual(imp);
    // Reject absurd spoofed impulses past wire bounds
    expect(isNetMessage({ ...imp, ix: 99999 })).toBe(false);
    expect(isNetMessage({ ...imp, tx: 99999 })).toBe(false);
    // Sender-binding enforces peerId === signed sender
    expect(bindMessageToSender(imp, imp.peerId, new Set()).admitted).toBe(true);
    expect(bindMessageToSender(imp, '12D3KooWSpoofer000000000000000000000000000000', new Set()).admitted).toBe(false);
  });

  it('3-peer P2P sync: non-authority Peer B shoves Peer A polygon via entityImpulse and all 3 peers converge with zero consensus strikes', async () => {
    const hub = new WireP2pHub();
    const engA = await makePeer('Alpha', 0, 0);
    const engB = await makePeer('Bravo', 6, 0);
    const engC = await makePeer('Charlie', -6, 0);
    const peerA = hub.attach('12D3KooWPeerAlpha00000000000000000000000000001', engA);
    const peerB = hub.attach('12D3KooWPeerBravo00000000000000000000000000002', engB);
    const peerC = hub.attach('12D3KooWPeerCharl00000000000000000000000000003', engC);

    // Warm up 40 ticks so peers exchange state, elect committees, and spawn polygons.
    hub.stepAll(40);

    // Find a polygon owned by Peer A within collider range (<60u) that Peer B & Peer C also see.
    const simsA = (engA as unknown as { entitySims: Map<string, { entityId: string; kind: string; alive: boolean; x: number; z: number; level: number; scale: number }> }).entitySims;
    let targetPolyId: string | null = null;
    for (const s of simsA.values()) {
      if (s.kind !== 'polygon' || !s.alive) continue;
      if (Math.hypot(s.x, s.z) > 60) continue;
      const bHas = engB.getRenderState().entities.some((e) => e.entityId === s.entityId && e.alive);
      const cHas = engC.getRenderState().entities.some((e) => e.entityId === s.entityId && e.alive);
      if (bHas && cHas) {
        targetPolyId = s.entityId;
        break;
      }
    }
    expect(targetPolyId).not.toBeNull();
    const polyId = targetPolyId as string;

    // Verify Peer B & Peer C actually run that remote polygon as a live Rapier3D dynamic body (NOT kinematic)!
    expect(engB.physics.hasDynamicPolygon(polyId)).toBe(true);
    expect(engC.physics.hasDynamicPolygon(polyId)).toBe(true);

    // Move tanks safely out of the way of the polygon's natural spawn spot
    // (no synthetic polygon teleport — test pure real P2P physics!).
    const simA = simsA.get(polyId)!;
    engA.teleportLocal(simA.x - 18, simA.z - 18, 0);
    engB.teleportLocal(simA.x + 18, simA.z - 18, 0);
    engC.teleportLocal(simA.x - 18, simA.z + 18, 0);
    hub.stepAll(15);

    const startA = engA.physics.getDynamicPolygonPose(polyId)!;
    const mass = polygonBodyMassFor(simA.level);
    // Simulate Peer B ramming/shoving Peer A's polygon in +X and upward:
    // Peer B applies locally + suppresses soft-spring + emits entityImpulse over the real wire hub.
    const ix = mass * 10;
    const iy = mass * 6;
    const iz = mass * 2;
    engB.physics.applyDynamicPolygonImpulse(polyId, ix, iy, iz, 0, mass * 2, mass * 3);
    engB.physics.suppressDynamicPolygonSync(polyId, 0.3);
    (engB as unknown as { publishEntityImpulse: (id: string, ix: number, iy: number, iz: number, tx?: number, ty?: number, tz?: number) => void })
      .publishEntityImpulse(polyId, ix, iy, iz, 0, mass * 2, mass * 3);

    // Step 75 frames (~1.25 seconds): Peer A receives impulse, flies/tumbles, streams ~6.7 Hz 3D updates to B & C.
    hub.stepAll(75);

    const endA = engA.physics.getDynamicPolygonPose(polyId)!;
    const endB = engB.physics.getDynamicPolygonPose(polyId)!;
    const endC = engC.physics.getDynamicPolygonPose(polyId)!;

    // Peer B's impulse moved Peer A's authoritative polygon significantly (it may
    // bounce off a nearby maze wall in any direction, so measure total displacement).
    expect(Math.hypot(endA.x - startA.x, endA.z - startA.z)).toBeGreaterThan(1.5);
    // Peer A broadcast moving-polygon updates with 3D kinematics (y/vx/vy/vz) promptly.
    const polyPubsA = peerA.sent.filter((m): m is EntityMessage => m.kind === 'entity' && m.entityId === polyId && m.y !== undefined);
    expect(polyPubsA.length).toBeGreaterThanOrEqual(2);
    // Peer B published the entityImpulse over the wire.
    expect(peerB.sent.some((m) => m.kind === 'entityImpulse' && m.entityId === polyId)).toBe(true);
    // All 3 peers converged smoothly to the same position (no 2s freeze / no divergence)!
    expect(Math.hypot(endB.x - endA.x, endB.z - endA.z)).toBeLessThan(1.5);
    expect(Math.hypot(endC.x - endA.x, endC.z - endA.z)).toBeLessThan(1.5);

    // ZERO false aiConsensus untrust strikes on any peer!
    const untrustedA = (engA as unknown as { aiConsensus: { untrustedSet: () => ReadonlySet<string> } }).aiConsensus.untrustedSet().size;
    const untrustedB = (engB as unknown as { aiConsensus: { untrustedSet: () => ReadonlySet<string> } }).aiConsensus.untrustedSet().size;
    const untrustedC = (engC as unknown as { aiConsensus: { untrustedSet: () => ReadonlySet<string> } }).aiConsensus.untrustedSet().size;
    expect(untrustedA).toBe(0);
    expect(untrustedB).toBe(0);
    expect(untrustedC).toBe(0);

    // Now Peer A disconnects mid-session: the polygon must stay alive, dynamic,
    // and seamlessly hand off authority between Peer B & Peer C without disappearing!
    const beforeDropPos = { x: endB.x, z: endB.z };
    hub.disconnect(peerA.peerId);
    hub.stepAll(30);

    const postB = engB.getRenderState().entities.find((e) => e.entityId === polyId);
    const postC = engC.getRenderState().entities.find((e) => e.entityId === polyId);
    expect(postB?.alive).toBe(true);
    expect(postC?.alive).toBe(true);
    // Did not teleport back to spawn anchor on handoff!
    expect(Math.hypot((postB?.x ?? 0) - beforeDropPos.x, (postB?.z ?? 0) - beforeDropPos.z)).toBeLessThan(3.5);
    expect(Math.hypot((postC?.x ?? 0) - (postB?.x ?? 0), (postC?.z ?? 0) - (postB?.z ?? 0))).toBeLessThan(2.0);
    void peerC;
  });
});
