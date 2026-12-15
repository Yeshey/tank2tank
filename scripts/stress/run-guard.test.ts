// Lane-0 #29953777 (S2 1000-gate): harness RAM guard + preflight cap.
//
// The #29953776 gate attempts aborted on a ">=4GB free" floor that sampled
// os.freemem() = MemFree. On Linux hosts that use their page cache MemFree
// reads <4GB permanently (hyrulecastle at rest: MemFree 0.95GB vs
// MemAvailable 13.5GB) — the guard measured cache, not pressure, and
// aborted healthy runs. The runbook intent is MemAvailable semantics.
// These pins drive the SAME pure parser + preflight arithmetic run.ts
// uses (imported, not copied) so guard and tests cannot drift.
import { describe, it, expect } from 'vitest';
import { parseMemAvailableKb, peersPerWorker, MAX_PEERS_PER_WORKER, requiredHoldMs, SERIAL_START_SETTLE_MS, MESH_CONVERGENCE_SLACK_MS, barrierHoldMs, BARRIER_HOLD_SLACK_MS, twoHostSplit, remoteReachableRelayAddr } from './run';

describe('S2 RAM guard: MemAvailable semantics (#29953777)', () => {
  it('parses MemAvailable from realistic /proc/meminfo (cache-rich host)', () => {
    const meminfo = [
      'MemTotal:       16384000 kB',
      'MemFree:          954876 kB', // <1GB — the value that aborted #29953776
      'MemAvailable:   13573524 kB', // >13GB — cache is reclaimable, host is fine
      'Buffers:          123456 kB',
      'Cached:          6000000 kB',
    ].join('\n');
    expect(parseMemAvailableKb(meminfo)).toBe(13573524 * 1024);
  });
  it('missing/garbage MemAvailable -> null (caller falls back to freemem)', () => {
    expect(parseMemAvailableKb('MemFree: 100 kB\n')).toBeNull();
    expect(parseMemAvailableKb('')).toBeNull();
    expect(parseMemAvailableKb('MemAvailable: notanumber kB')).toBeNull();
  });
  it('a cache-rich-but-healthy host passes the 4GB floor on MemAvailable', () => {
    // The exact #29953776 failure shape: MemFree < 4GB, MemAvailable > 4GB.
    const meminfo = 'MemFree: 400000 kB\nMemAvailable: 11000000 kB\n';
    const avail = parseMemAvailableKb(meminfo) ?? 0;
    expect(avail).toBeGreaterThanOrEqual(4 * 1024 * 1024 * 1024);
  });
});

describe('S2 preflight: per-worker generator cap (#29953777)', () => {
  it('peersPerWorker rounding matches the harness sharding', () => {
    expect(peersPerWorker(1000, 10)).toBe(100);
    expect(peersPerWorker(1000, 20)).toBe(50);
    expect(peersPerWorker(300, 10)).toBe(30);
    expect(peersPerWorker(2, 4)).toBe(1);
    expect(peersPerWorker(0, 4)).toBe(1);
    expect(peersPerWorker(NaN, 0)).toBeGreaterThanOrEqual(1);
  });
  it('1000-client gate shape: 20 workers OK, 8 workers refused with named fix', () => {
    // run.ts preflight: profile!=reserve && ppw > MAX ⇒ throw naming
    // the worker count to raise to. Pin the arithmetic the message uses.
    expect(peersPerWorker(1000, 20)).toBeLessThanOrEqual(MAX_PEERS_PER_WORKER);
    expect(peersPerWorker(1000, 8)).toBeGreaterThan(MAX_PEERS_PER_WORKER);
    expect(Math.ceil(1000 / MAX_PEERS_PER_WORKER)).toBe(10);
  });
});

describe('S2 hold window: must outlive serial starts (#29953778)', () => {
  it('arithmetic: ppw*700ms + 30s slack, degenerate counts fail safe to 1 peer', () => {
    // #29953781: peer-up-driven serial starts budget 700ms/start;
    // start retries ride inside the per-attempt dial timeouts.
    expect(SERIAL_START_SETTLE_MS).toBe(700);
    expect(MESH_CONVERGENCE_SLACK_MS).toBe(30_000);
    expect(requiredHoldMs(1)).toBe(30_700);
    expect(requiredHoldMs(30)).toBe(51_000); // s2-spatial300 shape: 30/worker
    expect(requiredHoldMs(100)).toBe(100_000); // preflight cap
    expect(requiredHoldMs(0)).toBe(30_700);
    expect(requiredHoldMs(NaN)).toBe(30_700);
  });
  it('#29953782 barrier hold: 30s from the OPEN, cohort-wide (ramp excluded)', () => {
    expect(BARRIER_HOLD_SLACK_MS).toBe(30_000);
    expect(barrierHoldMs()).toBe(30_000);
    // Post-barrier hold + worst serial ramp (100*700ms) + 180s fail-open
    // timeout must stay under the 8-min hard ceiling.
    expect(barrierHoldMs() + 100 * 700 + 180_000).toBeLessThan(8 * 60 * 1000);
    // Legacy window remains the (now conservative) shipped hold.
    expect(requiredHoldMs(30)).toBe(51_000);
  });
  it('every legal ppw (<=cap) finishes inside the 8-min hard ceiling', () => {
    // Worst legal shape: MAX peers/worker. Hold + serial starts + drain
    // must stay well under HARD_TIMEOUT_MS (8*60*1000) or the harness
    // would kill its own gate run mid-window.
    const worst = requiredHoldMs(MAX_PEERS_PER_WORKER);
    expect(worst).toBeLessThan(8 * 60 * 1000);
    expect(worst).toBeGreaterThan(15_000); // the old flat hold that failed s2-spatial300
  });
});

describe('S2 two-host split (#29953788)', () => {
  it('halves by default (remote ceil), keeps >=1 local', () => {
    expect(twoHostSplit(20, 0)).toEqual({ local: 10, remote: 10 });
    expect(twoHostSplit(11, 0)).toEqual({ local: 5, remote: 6 });
    expect(twoHostSplit(2, 0)).toEqual({ local: 1, remote: 1 });
    expect(twoHostSplit(1, 0)).toEqual({ local: 1, remote: 0 });
  });
  it('explicit remote count clamps to total-1 (local never 0)', () => {
    expect(twoHostSplit(20, 6)).toEqual({ local: 14, remote: 6 });
    expect(twoHostSplit(20, 99)).toEqual({ local: 1, remote: 19 });
    expect(twoHostSplit(20, NaN)).toEqual({ local: 10, remote: 10 });
  });
  it('relay rewrite: loopback ephemeral -> staging host:port, refuses others', () => {
    expect(remoteReachableRelayAddr('/ip4/127.0.0.1/tcp/0/ws/p2p/12D3KooW-relay', '100.95.244.52', 40123))
      .toBe('/ip4/100.95.244.52/tcp/40123/ws/p2p/12D3KooW-relay');
    expect(() => remoteReachableRelayAddr('/ip4/143.47.53.175/tcp/4001/ws/p2p/x', '100.95.244.52', 40123)).toThrow(/refusing/);
    // #29953788 fix: go daemon already bound hostIP:port under --two-host,
    // so RELAY_READY carries the reachable addr — pass through unchanged.
    expect(remoteReachableRelayAddr('/ip4/100.95.244.52/tcp/40123/ws/p2p/12D3KooW-relay', '100.95.244.52', 40123))
      .toBe('/ip4/100.95.244.52/tcp/40123/ws/p2p/12D3KooW-relay');
  });
});
