import { describe, expect, it } from 'vitest';
import {
  GENERATOR_CPU_INVALID_PERCENT,
  GENERATOR_LAG_INVALID_MS,
  judgeGenerator,
  judgeGeneratorPerWorker,
  percentile,
  renderSummary,
  summarizeLatency,
  type StressReport,
} from './report';

const baseGenerator = { cpuPercent: 40, eventLoopLagP95Ms: 12, workers: 4 };

describe('S0 report: generator validity (runbook Step 1)', () => {
  it('a calm generator is valid', () => {
    expect(judgeGenerator(baseGenerator)).toEqual([]);
  });

  it('CPU saturation invalidates the run (generator-bound, fix sharding + rerun)', () => {
    const reasons = judgeGenerator({ ...baseGenerator, cpuPercent: GENERATOR_CPU_INVALID_PERCENT + 1 });
    expect(reasons.join(' ')).toContain('generator-bound');
    expect(reasons.join(' ')).toContain('CPU');
  });

  it('event-loop lag saturation invalidates the run', () => {
    const reasons = judgeGenerator({ ...baseGenerator, eventLoopLagP95Ms: GENERATOR_LAG_INVALID_MS + 1 });
    expect(reasons.join(' ')).toContain('event-loop');
  });

  it('non-finite metrics fail closed (invalid, never silently valid)', () => {
    expect(judgeGenerator({ cpuPercent: NaN, eventLoopLagP95Ms: 1, workers: 1 }).length).toBeGreaterThan(0);
    expect(judgeGenerator({ cpuPercent: 1, eventLoopLagP95Ms: Infinity, workers: 1 }).length).toBeGreaterThan(0);
  });
});

describe('S0 report: latency summaries', () => {
  it('p50/p95 over clean samples; empty/garbage reads null (honest)', () => {
    expect(summarizeLatency([])).toEqual({ p50: null, p95: null });
    const s = summarizeLatency([100, 10, 50, NaN, -5, Infinity]);
    expect(s.p50).toBe(50);
    expect(s.p95).toBe(100);
    expect(percentile([], 95)).toBeNull();
  });
});

describe('S0 report: per-worker validity (sharding must be able to pass)', () => {
  it('8 workers at 60% each are VALID (summed-CPU rule could never pass by sharding)', () => {
    const workers = Array.from({ length: 8 }, () => ({ cpuPercent: 60, eventLoopLagP95Ms: 40 }));
    expect(judgeGeneratorPerWorker(workers)).toEqual([]);
  });

  it('one saturated worker invalidates, named by index', () => {
    const workers = [{ cpuPercent: 20, eventLoopLagP95Ms: 10 }, { cpuPercent: 99, eventLoopLagP95Ms: 10 }];
    const reasons = judgeGeneratorPerWorker(workers);
    expect(reasons.length).toBe(1);
    expect(reasons[0]).toContain('worker 1');
  });
});

describe('S0 report: summary renders every gate field', () => {
  it('invalid runs say so loudly with reasons', () => {
    const r: StressReport = {
      schemaVersion: 1,
      runId: 'test-run',
      seed: 42,
      scenario: 'smoke',
      mode: 'relay-gossipsub-scale',
      startedAt: '2026-12-15T00:00:00.000Z',
      durationMs: 1000,
      valid: false,
      invalidReasons: ['generator CPU 99% > 85% (generator-bound, not relay-bound)'],
      generator: { cpuPercent: 99, eventLoopLagP95Ms: 5, workers: 2 },
      relay: {
        relayPeerId: '12D3test',
        cpuPercent: 3,
        rssBytes: 50 * 1048576,
        openFds: 12,
        fdLimit: 65535,
        connsInbound: 0,
        reservations: 2,
        reservationDenials: 0,
        noResourcesDenials: 0,
        mbpsIn: 0.1,
        mbpsOut: 0.2,
        gameplayBytes: 0,
      },
      targetPeers: 2,
      achievedPeers: 2,
      joinsAttempted: 2,
      joinsCompleted: 2,
      timeToFirstPeerMs: { p50: 300, p95: 500 },
      timeToDirectMs: { p50: null, p95: null },
      directUpgradeRate: 0,
      frameP95Ms: null,
      perClientDownstreamKBs: 4,
      failures: { dialTimeout: 0, dialRefused: 0, reservationDenied: 0, noResources: 0, noiseHandshake: 0, yamuxReset: 0, other: 0 },
    };
    const md = renderSummary(r);
    expect(md).toContain('valid: **false**');
    expect(md).toContain('generator-bound');
    expect(md).toContain('12D3test'.slice(0, 4));
    expect(md).toContain('NO_RESOURCES 0');
  });

  it('renders peak/end relay snapshots + profile when present (S1 gate lines)', () => {
    const r: StressReport = {
      schemaVersion: 1,
      runId: 's1-ramp2000-002',
      seed: 42,
      scenario: 'ramp',
      mode: 'relay-gossipsub-scale',
      startedAt: '2026-12-15T00:00:00.000Z',
      durationMs: 60000,
      valid: true,
      invalidReasons: [],
      generator: { cpuPercent: 40, eventLoopLagP95Ms: 10, workers: 8 },
      relay: {
        relayPeerId: '12D3test',
        cpuPercent: 2,
        rssBytes: 36 * 1048576,
        openFds: 30,
        fdLimit: 65535,
        connsInbound: 0,
        reservations: 0,
        reservationDenials: 0,
        noResourcesDenials: 0,
        mbpsIn: 0,
        mbpsOut: 0,
        gameplayBytes: 0,
        peak: { connections: 2000, inbound: 2000, openFds: 2100, fdPercent: 3.2, cpuPercent: 5.4, rssBytes: 36 * 1048576, reservations: 1998 },
        end: { connections: 0, inbound: 0, openFds: 12, reservations: 0 },
      },
      targetPeers: 2000,
      achievedPeers: 2000,
      joinsAttempted: 2000,
      joinsCompleted: 2000,
      timeToFirstPeerMs: { p50: null, p95: null },
      timeToDirectMs: { p50: null, p95: null },
      directUpgradeRate: 0,
      frameP95Ms: null,
      perClientDownstreamKBs: 0,
      failures: { dialTimeout: 0, dialRefused: 0, reservationDenied: 0, noResources: 0, noiseHandshake: 0, yamuxReset: 0, other: 0 },
      profile: 'reserve',
    };
    const md = renderSummary(r);
    expect(md).toContain('profile reserve');
    expect(md).toContain('relay peak: 2000 conns (2000 inbound)');
    expect(md).toContain('FD 2100 (3.2%)');
    expect(md).toContain('relay end (post-drain): 0 conns');
  });
});
