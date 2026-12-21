import { describe, expect, it } from 'vitest';
import {
  DISCOVERY_ACTIVE_INTERVAL_MS,
  DISCOVERY_STEADY_INTERVAL_MS,
  MAX_DIRECT_WEBRTC_PEERS,
  SOFT_DIRECT_WEBRTC_PEERS,
  STRUCTURAL_MESH_PEERS,
  VICINITY_DISCONNECT_RADIUS,
  VICINITY_RADIUS,
  VicinityMesh,
  shouldBroadcastDiscovery,
} from './vicinityMesh';

const meshAt = (x = 0, z = 0, opts?: ConstructorParameters<typeof VicinityMesh>[0]) => {
  const m = new VicinityMesh(opts);
  m.setSelfPosition(x, z);
  return m;
};

const peerIds = (n: number, prefix = 'p'): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

describe('constants', () => {
  it('pins the documented scale values', () => {
    expect(MAX_DIRECT_WEBRTC_PEERS).toBe(20);
    expect(SOFT_DIRECT_WEBRTC_PEERS).toBe(16);
    expect(STRUCTURAL_MESH_PEERS).toBe(3);
    expect(VICINITY_RADIUS).toBe(160);
    expect(VICINITY_DISCONNECT_RADIUS).toBe(240);
    expect(DISCOVERY_ACTIVE_INTERVAL_MS).toBe(2_000);
    expect(DISCOVERY_STEADY_INTERVAL_MS).toBe(30_000);
    expect(VICINITY_DISCONNECT_RADIUS).toBeGreaterThan(VICINITY_RADIUS);
  });
});

describe('positions and distances', () => {
  it('Euclidean XZ distance; null when either side unknown', () => {
    const m = new VicinityMesh();
    expect(m.distanceTo('a')).toBeNull(); // self unknown
    m.setSelfPosition(0, 0);
    expect(m.distanceTo('a')).toBeNull(); // peer unknown
    m.updatePeerPosition('a', 3, 4, 1_000);
    expect(m.distanceTo('a')).toBeCloseTo(5);
    m.updatePeerPosition('a', 6, 8, 2_000);
    expect(m.distanceTo('a')).toBeCloseTo(10);
    m.removePeer('a');
    expect(m.distanceTo('a')).toBeNull();
  });

  it('ignores non-finite positions and empty ids', () => {
    const m = meshAt();
    m.updatePeerPosition('a', Number.NaN, 0, 0);
    m.updatePeerPosition('', 10, 0, 0);
    m.setSelfPosition(Number.POSITIVE_INFINITY, 0);
    expect(m.distanceTo('a')).toBeNull();
    expect(m.nearestPeers()).toEqual([]);
  });

  it('nearestPeers sorts ascending, ties by peer id, honours limit', () => {
    const m = meshAt(0, 0);
    m.updatePeerPosition('b-peer', 50, 0, 0);
    m.updatePeerPosition('a-peer', -50, 0, 0);
    m.updatePeerPosition('c-peer', 10, 0, 0);
    const all = m.nearestPeers();
    expect(all.map((p) => p.peerId)).toEqual(['c-peer', 'a-peer', 'b-peer']);
    expect(all[0]).toEqual({ peerId: 'c-peer', dist: 10, x: 10, z: 0 });
    expect(m.nearestPeers(2).map((p) => p.peerId)).toEqual(['c-peer', 'a-peer']);
    expect(m.nearestPeers(0)).toEqual([]);
  });

  it('pruneStalePositions forgets silent peers (default 30s), keeps fresh ones', () => {
    const m = meshAt();
    m.updatePeerPosition('old', 10, 0, 1_000);
    m.updatePeerPosition('fresh', 20, 0, 39_000);
    m.pruneStalePositions(40_000);
    expect(m.distanceTo('old')).toBeNull();
    expect(m.distanceTo('fresh')).toBe(20);
    // custom maxAge
    m.pruneStalePositions(40_000, 500);
    expect(m.distanceTo('fresh')).toBeNull();
  });

  it('regionalNeighborCount counts within vicinity radius by default', () => {
    const m = meshAt();
    m.updatePeerPosition('near', 100, 0, 0);
    m.updatePeerPosition('edge', 160, 0, 0);
    m.updatePeerPosition('far', 161, 0, 0);
    expect(m.regionalNeighborCount()).toBe(2);
    expect(m.regionalNeighborCount(200)).toBe(3);
    expect(new VicinityMesh().regionalNeighborCount()).toBe(0);
  });
});

describe('shouldUpgradeToDirect — cold start and structural floor', () => {
  it('admits < 3 peers regardless of distance or unknown position', () => {
    const m = meshAt();
    m.updatePeerPosition('far-away', 5_000, 5_000, 0);
    expect(m.shouldUpgradeToDirect('far-away', [])).toBe(true);
    expect(m.shouldUpgradeToDirect('far-away', ['x'])).toBe(true);
    expect(m.shouldUpgradeToDirect('far-away', ['x', 'y'])).toBe(true);
    // unknown position, still < structural: connect fast
    expect(m.shouldUpgradeToDirect('never-heard-of', ['x', 'y'])).toBe(true);
    // no self position yet: structural fast-connect still applies
    const bare = new VicinityMesh();
    expect(bare.shouldUpgradeToDirect('anyone', [])).toBe(true);
  });

  it('returns false if already a direct peer', () => {
    const m = meshAt();
    m.updatePeerPosition('a', 10, 0, 0);
    expect(m.shouldUpgradeToDirect('a', ['a'])).toBe(false);
    expect(m.shouldUpgradeToDirect('', [])).toBe(false);
  });
});

describe('shouldUpgradeToDirect — vicinity and soft cap', () => {
  it('admits within 160u between structural and max; rejects beyond', () => {
    const m = meshAt();
    m.updatePeerPosition('near', 159, 0, 0);
    m.updatePeerPosition('just-beyond', 161, 0, 0);
    m.updatePeerPosition('far', 1_000, 0, 0);
    const current = peerIds(3, 'cur');
    expect(m.shouldUpgradeToDirect('near', current)).toBe(true);
    expect(m.shouldUpgradeToDirect('just-beyond', current)).toBe(false);
    expect(m.shouldUpgradeToDirect('far', current)).toBe(false);
  });

  it('unknown position: admits below soft cap (16), rejects at/above it', () => {
    const m = meshAt();
    expect(m.shouldUpgradeToDirect('ghost', peerIds(3))).toBe(true);
    expect(m.shouldUpgradeToDirect('ghost', peerIds(15))).toBe(true);
    expect(m.shouldUpgradeToDirect('ghost', peerIds(16))).toBe(false);
    expect(m.shouldUpgradeToDirect('ghost', peerIds(19))).toBe(false);
  });

  it('known-far above soft cap still rejected; known-near above soft cap admitted', () => {
    const m = meshAt();
    m.updatePeerPosition('near', 10, 0, 0);
    m.updatePeerPosition('far', 900, 0, 0);
    const current = peerIds(18, 'cur');
    expect(m.shouldUpgradeToDirect('near', current)).toBe(true);
    expect(m.shouldUpgradeToDirect('far', current)).toBe(false);
  });
});

describe('shouldUpgradeToDirect — hard cap replacement', () => {
  // 20 connected: 3 very near (protected structural), rest at 100u.
  const atCap = () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 3; i++) {
      m.updatePeerPosition(`guard-${i}`, 5 + i, 0, 0);
      current.push(`guard-${i}`);
    }
    for (let i = 0; i < 17; i++) {
      m.updatePeerPosition(`mid-${i}`, 100, 0, 0);
      current.push(`mid-${i}`);
    }
    return { m, current };
  };

  it('at cap: closer near candidate replaces a farther incumbent', () => {
    const { m, current } = atCap();
    m.updatePeerPosition('newcomer', 10, 0, 0);
    // farthest non-protected is 100u > 160? no — but 100 > 10 * 1.25,
    // so the >25%-farther clause admits the swap.
    expect(m.shouldUpgradeToDirect('newcomer', current)).toBe(true);
  });

  it('at cap: only slightly-closer candidate does not displace (no churn)', () => {
    const { m, current } = atCap();
    m.updatePeerPosition('slightly-nearer', 95, 0, 0);
    // 100 is not > 160 and not > 95*1.25=118.75 → no swap.
    expect(m.shouldUpgradeToDirect('slightly-nearer', current)).toBe(false);
  });

  it('at cap: candidate closer but still beyond vicinity is rejected', () => {
    const { m, current } = atCap();
    m.updatePeerPosition('mid-far', 170, 0, 0);
    // dist 170 >= 160 → rejected (vicinity gate applies even at cap)
    expect(m.shouldUpgradeToDirect('mid-far', current)).toBe(false);
    // …and against incumbents much farther away, too:
    const m2 = meshAt();
    const cur2: string[] = [];
    for (let i = 0; i < 20; i++) { m2.updatePeerPosition(`f-${i}`, 500, 0, 0); cur2.push(`f-${i}`); }
    m2.updatePeerPosition('cand', 170, 0, 0);
    expect(m2.shouldUpgradeToDirect('cand', cur2)).toBe(false);
  });

  it('at cap: candidate replaces a >>vicinity incumbent', () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 20; i++) { m.updatePeerPosition(`f-${i}`, 500, 0, 0); current.push(`f-${i}`); }
    m.updatePeerPosition('cand', 50, 0, 0);
    expect(m.shouldUpgradeToDirect('cand', current)).toBe(true);
    // unknown-distance candidate never displaces at cap
    expect(m.shouldUpgradeToDirect('ghost', current)).toBe(false);
  });

  it('at cap with only near incumbents, a nearer candidate still needs the 25% rule', () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 20; i++) { m.updatePeerPosition(`n-${i}`, 60, 0, 0); current.push(`n-${i}`); }
    m.updatePeerPosition('very-near', 10, 0, 0);
    m.updatePeerPosition('near', 55, 0, 0);
    expect(m.shouldUpgradeToDirect('very-near', current)).toBe(true); // 60 > 12.5
    expect(m.shouldUpgradeToDirect('near', current)).toBe(false); // 60 !> 68.75 and !> 160
  });
});

describe('500-peer world stays capped at 20 direct', () => {
  it('admission gating holds MAX_DIRECT_WEBRTC_PEERS under a flood', () => {
    const m = meshAt();
    const direct: string[] = [];
    // 500 peers: 160 near (i<160 → x=i), rest scattered far + some unknown.
    for (let i = 0; i < 500; i++) {
      const id = `world-${i}`;
      if (i % 10 === 9) {
        // leave 10% with unknown positions
      } else if (i < 160) {
        m.updatePeerPosition(id, i, 0, 0);
      } else {
        m.updatePeerPosition(id, 1_000 + i * 7, (i % 13) * 31, 0);
      }
      if (m.shouldUpgradeToDirect(id, direct)) direct.push(id);
      const prune = m.selectPeersToDisconnect(direct);
      for (const p of prune) direct.splice(direct.indexOf(p), 1);
      expect(direct.length).toBeLessThanOrEqual(MAX_DIRECT_WEBRTC_PEERS);
    }
    expect(direct.length).toBeLessThanOrEqual(MAX_DIRECT_WEBRTC_PEERS);
    expect(direct.length).toBeGreaterThan(0);
    // survivors in the vicinity should be near peers
    const nearDirect = direct.filter((id) => (m.distanceTo(id) ?? Infinity) < VICINITY_RADIUS);
    expect(nearDirect.length).toBeGreaterThan(0);
  });
});

describe('selectPeersToDisconnect — hysteresis and caps', () => {
  it('never disconnects below the structural floor', () => {
    const m = meshAt();
    for (let i = 0; i < 3; i++) m.updatePeerPosition(`p-${i}`, 5_000, 0, 0);
    expect(m.selectPeersToDisconnect(['p-0', 'p-1', 'p-2'])).toEqual([]);
    expect(m.selectPeersToDisconnect(['p-0'])).toEqual([]);
    expect(m.selectPeersToDisconnect([])).toEqual([]);
  });

  it('over soft cap: evicts >240u farthest-first, keeps 160–240 band (no flap)', () => {
    const m = meshAt();
    const current: string[] = [];
    // 3 guards near, 12 in hysteresis band (200u), 5 far (300–700u) = 20 total, > soft 16
    for (let i = 0; i < 3; i++) { m.updatePeerPosition(`g-${i}`, 10, 0, 0); current.push(`g-${i}`); }
    for (let i = 0; i < 12; i++) { m.updatePeerPosition(`band-${i}`, 200, 0, 0); current.push(`band-${i}`); }
    const farIds: string[] = [];
    for (let i = 0; i < 5; i++) { const id = `far-${i}`; m.updatePeerPosition(id, 300 * (i + 1), 0, 0); current.push(id); farIds.push(id); }
    const out = m.selectPeersToDisconnect(current);
    // 20 → 16: exactly the 4 farthest, farthest first
    expect(out).toEqual(['far-4', 'far-3', 'far-2', 'far-1']);
    expect(out.some((id) => id.startsWith('band-'))).toBe(false);
  });

  it('hysteresis: peers at 160–240u are never soft-evicted and never re-admitted churn', () => {
    const m = meshAt();
    m.updatePeerPosition('drifter', 200, 0, 0);
    const current = peerIds(17, 'cur');
    // drifter in band: connected set over soft cap, but band peer kept
    expect(m.selectPeersToDisconnect([...current.slice(0, 16), 'drifter'])).not.toContain('drifter');
    // and a band peer is not newly admitted once structural floor met…
    expect(m.shouldUpgradeToDirect('drifter', peerIds(5))).toBe(false);
    // …but once inside 160 it would be admitted and protected:
    m.updatePeerPosition('drifter', 150, 0, 0);
    expect(m.shouldUpgradeToDirect('drifter', peerIds(5))).toBe(true);
  });

  it('never evicts peers within vicinity radius', () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 25; i++) { m.updatePeerPosition(`n-${i}`, 50, 0, 0); current.push(`n-${i}`); }
    // 25 > max 20 but all within 160u → nobody evictable (admission
    // gating is the cap-keeper in this case); structural floor also holds.
    expect(m.selectPeersToDisconnect(current)).toEqual([]);
  });

  it('over hard cap: evicts farthest down to 20, unknown-distance last', () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 3; i++) { m.updatePeerPosition(`g-${i}`, 10, 0, 0); current.push(`g-${i}`); }
    for (let i = 0; i < 17; i++) { m.updatePeerPosition(`mid-${i}`, 100, 0, 0); current.push(`mid-${i}`); }
    m.updatePeerPosition('far-a', 800, 0, 0); current.push('far-a');
    m.updatePeerPosition('far-b', 600, 0, 0); current.push('far-b');
    current.push('ghost'); // unknown distance
    // 23 connected → evict 3: farthest known first, ghost last
    const out = m.selectPeersToDisconnect(current);
    expect(out.length).toBe(3);
    expect(out[0]).toBe('far-a');
    expect(out[1]).toBe('far-b');
    expect(out[2]).toBe('ghost');
    expect(out).not.toContain('g-0');
  });

  it('over hard cap still respects structural floor when cap < floor configured', () => {
    const m = meshAt(0, 0, { maxDirect: 2, softDirect: 1, structuralPeers: 3 });
    const current = ['a', 'b', 'c', 'd'];
    for (const id of current) m.updatePeerPosition(id, 5_000, 0, 0);
    const out = m.selectPeersToDisconnect(current);
    // floor 3 wins over maxDirect 2: at most 1 evicted
    expect(out.length).toBeLessThanOrEqual(1);
    expect(current.length - out.length).toBeGreaterThanOrEqual(3);
  });

  it('returns the caller strings verbatim (raw spellings preserved)', () => {
    const m = meshAt();
    const current: string[] = [];
    for (let i = 0; i < 20; i++) { const id = `r-${i}`; m.updatePeerPosition(id, 900, 0, 0); current.push(id); }
    m.updatePeerPosition('raw-far', 2_000, 0, 0);
    const withRaw = [...current, 'raw-far'];
    const out = m.selectPeersToDisconnect(withRaw);
    expect(out).toContain('raw-far');
    expect(out.every((id) => withRaw.includes(id))).toBe(true);
  });

  it('eviction follows movement: peer drifting beyond 240u becomes evictable', () => {
    const m = meshAt();
    const current = peerIds(18, 'cur');
    for (const id of current) m.updatePeerPosition(id, 50, 0, 0);
    m.updatePeerPosition('cur-17', 100, 0, 0);
    expect(m.selectPeersToDisconnect(current)).toEqual([]);
    m.updatePeerPosition('cur-17', 300, 0, 0);
    expect(m.selectPeersToDisconnect(current)).toEqual(['cur-17']);
  });
});

describe('shouldBroadcastDiscovery', () => {
  it('2s cadence below 3 regional neighbors; 30s at/above 3', () => {
    // cold: < 3 neighbours
    expect(shouldBroadcastDiscovery(0, 10_000, 11_999)).toBe(false);
    expect(shouldBroadcastDiscovery(0, 10_000, 12_000)).toBe(true);
    expect(shouldBroadcastDiscovery(2, 10_000, 12_000)).toBe(true);
    expect(shouldBroadcastDiscovery(2, 10_000, 29_999)).toBe(true);
    // steady: >= 3 neighbours — a 2s-old broadcast is NOT refreshed
    expect(shouldBroadcastDiscovery(3, 10_000, 12_000)).toBe(false);
    expect(shouldBroadcastDiscovery(3, 10_000, 39_999)).toBe(false);
    expect(shouldBroadcastDiscovery(3, 10_000, 40_000)).toBe(true);
    expect(shouldBroadcastDiscovery(25, 10_000, 40_000)).toBe(true);
    // clock skew / first broadcast
    expect(shouldBroadcastDiscovery(0, 10_000, 9_000)).toBe(false);
    expect(shouldBroadcastDiscovery(0, 0, 2_000)).toBe(true);
  });

  it('throttling engages exactly when the third regional neighbor appears', () => {
    const m = meshAt();
    const last = 100_000;
    m.updatePeerPosition('a', 10, 0, last);
    m.updatePeerPosition('b', 20, 0, last);
    expect(shouldBroadcastDiscovery(m.regionalNeighborCount(), last, last + 2_000)).toBe(true);
    m.updatePeerPosition('c', 30, 0, last);
    expect(m.regionalNeighborCount()).toBe(3);
    expect(shouldBroadcastDiscovery(m.regionalNeighborCount(), last, last + 2_000)).toBe(false);
    expect(shouldBroadcastDiscovery(m.regionalNeighborCount(), last, last + 30_000)).toBe(true);
  });
});

describe('custom options', () => {
  it('respects injected caps/radii', () => {
    const m = meshAt(0, 0, { maxDirect: 4, softDirect: 3, structuralPeers: 1, vicinityRadius: 50, disconnectRadius: 90 });
    expect(m.maxDirect).toBe(4);
    expect(m.softDirect).toBe(3);
    expect(m.vicinityRadius).toBe(50);
    m.updatePeerPosition('near', 40, 0, 0);
    m.updatePeerPosition('far', 60, 0, 0);
    expect(m.shouldUpgradeToDirect('near', ['x'])).toBe(true);
    expect(m.shouldUpgradeToDirect('far', ['x'])).toBe(false);
    expect(m.regionalNeighborCount()).toBe(1);
  });
});
