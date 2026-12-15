// S2 discovery-dial filter: circuit-only candidates through THIS staging
// relay, never self, never the relay itself, never another relay's circuit.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dialAddrsFromDiscovery, peerHash01, peerIdOfAddr, shouldDialDiscovered, neighbourDialGrantForBeacon, NEIGHBOUR_BEACON_DIAL_GRANT, shouldThrottleDiscoveryBeacon, BEACON_THROTTLE_INTERVAL_MS, BEACON_THROTTLE_MIN_TABLE, BEACON_THROTTLE_FRACTION, shouldBroadcastPubDisc, shouldThrottlePubDisc, PUBDISC_THROTTLE_INTERVAL_MS } from './discovery';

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

describe('shouldThrottleDiscoveryBeacon (#29953785 S2 attempt #10 discovery-topic throttle)', () => {
  it('throttles only once the table saturates a floor fraction of the cohort', () => {
    // 120-cohort (gate shape): 60% of 120 = 72 — just below stays 1Hz,
    // at/above throttles. Floor 16 never binds here.
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 71, cohortSize: 120 })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 72, cohortSize: 120 })).toBe(true);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 118, cohortSize: 120 })).toBe(true);
    // Small cohorts: the absolute floor binds (a 10-peer cohort never
    // throttles — its table can never reach 16, discovery stays 1Hz).
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 9, cohortSize: 10 })).toBe(false);
    expect(BEACON_THROTTLE_MIN_TABLE).toBe(16);
    expect(BEACON_THROTTLE_FRACTION).toBe(0.6);
    // 1000-cohort: 60% = 600 learned positions before throttling.
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 599, cohortSize: 1000 })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 600, cohortSize: 1000 })).toBe(true);
  });
  it('garbage input fails OPEN toward publishing (mesh formation > flood cuts)', () => {
    expect(shouldThrottleDiscoveryBeacon({ tableSize: Number.NaN, cohortSize: 120 })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 100, cohortSize: Number.NaN })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: -5, cohortSize: 120 })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: 100, cohortSize: 0 })).toBe(false);
    expect(shouldThrottleDiscoveryBeacon({ tableSize: Infinity, cohortSize: 120 })).toBe(false);
  });
  it('throttle interval is a real cut, and the worker source wires it (#29953785 source pin)', () => {
    expect(BEACON_THROTTLE_INTERVAL_MS).toBeGreaterThanOrEqual(10_000);
    const src = readFileSync(resolve(process.cwd(), 'scripts/stress/worker.ts'), 'utf8');
    expect(src).toContain('shouldThrottleDiscoveryBeacon');
    expect(src).toContain('BEACON_THROTTLE_INTERVAL_MS');
    // shard leg must stay 1Hz while the discovery leg throttles
    expect(src).toContain('publish(spatialTopicFor(pos.x, pos.z), bc)');
  });
});

describe('shouldBroadcastPubDisc (#29953786 S2 attempt #11 pubsubPeerDiscovery throttle)', () => {
  it('below saturation: always broadcast (mesh formation rate unchanged)', () => {
    expect(shouldBroadcastPubDisc({ tableSize: 71, cohortSize: 120, msSinceLastBroadcast: 0 })).toBe(true);
    expect(shouldBroadcastPubDisc({ tableSize: 0, cohortSize: 120, msSinceLastBroadcast: 0 })).toBe(true);
    expect(shouldBroadcastPubDisc({ tableSize: 9, cohortSize: 10, msSinceLastBroadcast: 0 })).toBe(true);
  });
  it('at/above saturation: only after the 30s trickle window elapses', () => {
    expect(shouldBroadcastPubDisc({ tableSize: 72, cohortSize: 120, msSinceLastBroadcast: 0 })).toBe(false);
    expect(shouldBroadcastPubDisc({ tableSize: 118, cohortSize: 120, msSinceLastBroadcast: 29_999 })).toBe(false);
    expect(shouldBroadcastPubDisc({ tableSize: 118, cohortSize: 120, msSinceLastBroadcast: 30_000 })).toBe(true);
    expect(shouldBroadcastPubDisc({ tableSize: 118, cohortSize: 120, msSinceLastBroadcast: 120_000 })).toBe(true);
    // garbage elapsed reads as 0 ⇒ throttled when saturated (fail toward quiet, never toward flood).
    expect(shouldBroadcastPubDisc({ tableSize: 118, cohortSize: 120, msSinceLastBroadcast: Number.NaN })).toBe(false);
    expect(shouldBroadcastPubDisc({ tableSize: 118, cohortSize: 120, msSinceLastBroadcast: -5 })).toBe(false);
  });
  it('garbage table/cohort fails OPEN toward broadcasting (discovery separation preserved)', () => {
    expect(shouldBroadcastPubDisc({ tableSize: Number.NaN, cohortSize: 120, msSinceLastBroadcast: 0 })).toBe(true);
    expect(shouldBroadcastPubDisc({ tableSize: 100, cohortSize: 0, msSinceLastBroadcast: 0 })).toBe(true);
    expect(shouldBroadcastPubDisc({ tableSize: Infinity, cohortSize: 120, msSinceLastBroadcast: 0 })).toBe(true);
  });
  it('shares the beacon-throttle signal + a real 30s cut; worker wraps the upstream _broadcast (#29953786 source pin)', () => {
    expect(shouldThrottlePubDisc({ tableSize: 72, cohortSize: 120 })).toBe(shouldThrottleDiscoveryBeacon({ tableSize: 72, cohortSize: 120 }));
    expect(shouldThrottlePubDisc({ tableSize: 71, cohortSize: 120 })).toBe(false);
    expect(PUBDISC_THROTTLE_INTERVAL_MS).toBeGreaterThanOrEqual(30_000);
    const src = readFileSync(resolve(process.cwd(), 'scripts/stress/worker.ts'), 'utf8');
    expect(src).toContain('shouldBroadcastPubDisc');
    expect(src).toContain('found._broadcast = () =>');
    expect(src).toContain('origBroadcast();');
    // profiler counter wired through to the report path
    expect(src).toContain('pubDiscGate: pubCounts.pubDiscGate');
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
