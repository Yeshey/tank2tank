// S2 discovery-dial filter: circuit-only candidates through THIS staging
// relay, never self, never the relay itself, never another relay's circuit.
import { describe, expect, it } from 'vitest';
import { dialAddrsFromDiscovery, peerHash01, peerIdOfAddr, shouldDialDiscovered, neighbourDialGrantForBeacon, NEIGHBOUR_BEACON_DIAL_GRANT } from './discovery';

const RELAY = '/ip4/127.0.0.1/tcp/4001/ws/p2p/12D3KooWRelay';
const SELF = '12D3KooWSelf';
const PEER = '12D3KooWPeer';

describe('peerIdOfAddr', () => {
  it('extracts the tail id', () => {
    expect(peerIdOfAddr(`${RELAY}/p2p-circuit`)).toBe('12D3KooWRelay');
    expect(peerIdOfAddr('/ip4/127.0.0.1/tcp/4001/ws')).toBe('');
  });
});

describe('dialAddrsFromDiscovery (S2 generator mesh leg)', () => {
  it('keeps the staging-relay circuit addr of a discovered peer (normalized to bare seed form)', () => {
    const a = `${RELAY}/p2p/${PEER}/p2p-circuit`;
    expect(dialAddrsFromDiscovery(PEER, [a], RELAY, SELF)).toEqual([`${RELAY}/p2p-circuit`]);
  });

  it('never dials self (own broadcast echo)', () => {
    expect(dialAddrsFromDiscovery(SELF, [`${RELAY}/p2p/${SELF}/p2p-circuit`], RELAY, SELF)).toEqual([]);
  });

  it('drops direct /webrtc and /ws addrs (unreachable across workers; burns timeouts)', () => {
    expect(dialAddrsFromDiscovery(PEER, [
      `/ip4/10.0.0.9/tcp/5001/ws/p2p/${PEER}`,
      `/ip4/10.0.0.9/udp/5002/webrtc/p2p/${PEER}`,
    ], RELAY, SELF)).toEqual([]);
  });

  it('bare broadcast form passes through as the peerstore seed (diag s2-diag-001)', () => {
    // Wire shape from pubsubPeerDiscovery: ends /p2p-circuit, NO peer id.
    // Worker seeds this addr + dials BY ID; queue appends /p2p/<id>.
    expect(dialAddrsFromDiscovery(PEER, [`${RELAY}/p2p-circuit`], RELAY, SELF))
      .toEqual([`${RELAY}/p2p-circuit`]);
  });

  it('drops the relay own circuit addr as TARGET (dialling reaches the relay, not a peer)', () => {
    expect(dialAddrsFromDiscovery('12D3KooWRelay', [`${RELAY}/p2p-circuit`], RELAY, SELF)).toEqual([]);
    expect(dialAddrsFromDiscovery('12D3KooWRelay', [`${RELAY}/p2p/12D3KooWRelay/p2p-circuit`], RELAY, SELF)).toEqual([]);
  });

  it('drops circuit addrs routed via a DIFFERENT relay (cohort shares one staging relay)', () => {
    const foreign = `/ip4/127.0.0.1/tcp/4002/ws/p2p/12D3KooWOther/p2p/${PEER}/p2p-circuit`;
    expect(dialAddrsFromDiscovery(PEER, [foreign], RELAY, SELF)).toEqual([]);
  });

  it('dedupes and preserves order; empty/garbage input -> []', () => {
    const a = `${RELAY}/p2p/${PEER}/p2p-circuit`;
    // Complete form normalizes to the bare seed (queue appends /p2p/<id>).
    expect(dialAddrsFromDiscovery(PEER, [a, a, 'garbage', ''], RELAY, SELF)).toEqual([`${RELAY}/p2p-circuit`]);
    expect(dialAddrsFromDiscovery('', [a], RELAY, SELF)).toEqual([]);
    expect(dialAddrsFromDiscovery(PEER, [], RELAY, SELF)).toEqual([]);
  });
});

describe('neighbourDialGrantForBeacon (#29953780 beacon-before-mesh)', () => {
  it('grants a bounded fresh budget exactly on unknown->neighbour / non-neighbour->neighbour', () => {
    expect(neighbourDialGrantForBeacon(null, true)).toBe(NEIGHBOUR_BEACON_DIAL_GRANT);
    expect(neighbourDialGrantForBeacon(false, true)).toBe(NEIGHBOUR_BEACON_DIAL_GRANT);
    // repeat neighbour beacons never inflate the ceiling
    expect(neighbourDialGrantForBeacon(true, true)).toBe(0);
    // non-neighbour readings never grant, whatever came before
    expect(neighbourDialGrantForBeacon(null, false)).toBe(0);
    expect(neighbourDialGrantForBeacon(true, false)).toBe(0);
    expect(NEIGHBOUR_BEACON_DIAL_GRANT).toBeGreaterThan(0);
    expect(NEIGHBOUR_BEACON_DIAL_GRANT).toBeLessThanOrEqual(5);
  });
});

describe('peerHash01 (#29953777 bounded dials)', () => {
  it('is deterministic, in [0,1), and splits a cohort ~uniformly', () => {
    expect(peerHash01('12D3KooWPeer')).toBe(peerHash01('12D3KooWPeer'));
    expect(peerHash01('')).toBeGreaterThanOrEqual(0);
    expect(peerHash01('a')).toBeLessThan(1);
    let kept = 0;
    const n = 1000;
    for (let i = 0; i < n; i++) if (peerHash01(`12D3KooW${i}`) < 0.1) kept++;
    // FNV-1a over sequential ids clusters somewhat (measured 56/1000 at
    // <0.1 — suffix-similar strings cascade-poorly); the bound that
    // matters for the gate is ORDER: ~1-2 orders below dial-all (1000)
    // and well above 0. Real peer ids are random 32-byte multihash
    // strings, which hash uniformly.
    expect(kept).toBeGreaterThan(30);
    expect(kept).toBeLessThan(200);
  });
});

describe('shouldDialDiscovered (#29953777 bounded dials)', () => {
  const base = { selfId: SELF, keepFraction: 0.1, minConnections: 12 };
  it('bootstrap floor: below minConnections always dials (even hash-dropped peers)', () => {
    // A peer whose hash is >= keepFraction still gets dialled while we
    // hold < floor conns — a late joiner can never be hash-isolated.
    expect(shouldDialDiscovered({ ...base, peerId: PEER, currentConnections: 0 })).toBe(true);
    expect(shouldDialDiscovered({ ...base, peerId: PEER, currentConnections: 11 })).toBe(true);
  });
  it('above the floor, only hash-kept peers are dialled', () => {
    // Find one kept + one dropped id deterministically.
    let keptId = ''; let dropId = '';
    for (let i = 0; i < 500 && (!keptId || !dropId); i++) {
      const id = `12D3KooWTest${i}`;
      if (!keptId && peerHash01(id) < 0.1) keptId = id;
      if (!dropId && peerHash01(id) >= 0.1) dropId = id;
    }
    expect(keptId).not.toBe('');
    expect(dropId).not.toBe('');
    expect(shouldDialDiscovered({ ...base, peerId: keptId, currentConnections: 50 })).toBe(true);
    expect(shouldDialDiscovered({ ...base, peerId: dropId, currentConnections: 50 })).toBe(false);
  });
  it('never dials self or empty ids; invalid keepFraction fails open to dial-all', () => {
    expect(shouldDialDiscovered({ ...base, peerId: SELF, currentConnections: 0 })).toBe(false);
    expect(shouldDialDiscovered({ ...base, peerId: '', currentConnections: 0 })).toBe(false);
    expect(shouldDialDiscovered({ peerId: PEER, selfId: SELF, currentConnections: 99, keepFraction: NaN, minConnections: 0 })).toBe(true);
    expect(shouldDialDiscovered({ peerId: PEER, selfId: SELF, currentConnections: 99, keepFraction: 0, minConnections: 0 })).toBe(true);
  });
  it('expected degree stays bounded at cohort scale (12/n keep + floor)', () => {
    // Simulate the worker policy at n=1000: keep = clamp(12/n, .02, 1)=.02→
    // floor .02? 12/1000=.012 < .02 ⇒ keep=.02 ⇒ hash-kept ≈ 20 peers.
    const n = 1000;
    const keep = Math.min(1, Math.max(0.02, 12 / n));
    let cnt = 0;
    for (let i = 0; i < n; i++) if (shouldDialDiscovered({ peerId: `12D3KooW${i}`, selfId: SELF, currentConnections: 99, keepFraction: keep, minConnections: 12 })) cnt++;
    expect(cnt).toBeLessThan(45); // ~20 expected, generous bound (was 1000 dial-all)
    expect(cnt).toBeGreaterThan(5);
  });
});
