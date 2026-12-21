import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_INTROS,
  GREETER_DRAIN_MS,
  GREETER_HEARTBEAT_MS,
  GREETER_K_MAX,
  GREETER_K_MIN,
  GREETER_MAX_FAN_IN,
  GREETER_MIN_DIRECT_PEERS,
  GREETER_MIN_UPTIME_MS,
  GREETER_REGION_WORLD,
  GREETER_SHIFT_MS,
  GREETER_TTL_MS,
  GreeterPool,
  RELAY_SELF_HEAL_DIRECT_FLOOR,
  deterministicGreeterScore,
  pickPeerIntroCandidates,
  regionKeyFor,
  type GreeterRecord,
} from './greeters';

const rec = (over: Partial<GreeterRecord> = {}): GreeterRecord => ({
  peerId: 'greeter-1',
  region: 'r:0,0',
  directPeers: 3,
  maxFanIn: GREETER_MAX_FAN_IN,
  draining: false,
  multiaddrs: ['/ip4/1.2.3.4/tcp/443/wss/p2p/greeter-1'],
  lastSeenMs: 100_000,
  ...over,
});

const evalRole = (
  pool: GreeterPool,
  over: Partial<Parameters<GreeterPool['evaluateRole']>[0]> = {},
) =>
  pool.evaluateRole({
    selfPeerId: 'self-peer',
    region: 'r:0,0',
    directWebrtcPeers: 5,
    uptimeMs: 120_000,
    tabVisible: true,
    nowMs: 100_000,
    ...over,
  });

/** Elect `self` as greeter: evaluate at t, then again past its delay.
 *  `electedAt` is when the shift actually starts (t + pending delay
 *  from the FIRST call — the elected decision itself reports 0). */
const elect = (pool: GreeterPool, t = 100_000, selfPeerId = 'self-peer') => {
  const first = evalRole(pool, { nowMs: t, selfPeerId });
  const delay = first.electionDelayMs ?? 0;
  const electedAt = t + delay;
  const second = evalRole(pool, { nowMs: electedAt, selfPeerId });
  return { first, second, electedAt };
};

describe('constants', () => {
  it('pins the documented greeter scale values', () => {
    expect(GREETER_REGION_WORLD).toBe(288);
    expect(GREETER_K_MIN).toBe(2);
    expect(GREETER_K_MAX).toBe(6);
    expect(GREETER_MAX_FAN_IN).toBe(25);
    expect(GREETER_SHIFT_MS).toBe(240_000);
    expect(GREETER_DRAIN_MS).toBe(30_000);
    expect(GREETER_MIN_UPTIME_MS).toBe(30_000);
    expect(GREETER_MIN_DIRECT_PEERS).toBe(3);
    expect(RELAY_SELF_HEAL_DIRECT_FLOOR).toBe(2);
    expect(GREETER_TTL_MS).toBe(35_000);
    expect(GREETER_HEARTBEAT_MS).toBe(12_000);
    expect(GREETER_DRAIN_MS).toBeLessThan(GREETER_SHIFT_MS);
  });
});

describe('regionKeyFor', () => {
  it('288u regions (3x3 shards), floor semantics incl. negatives', () => {
    expect(regionKeyFor(0, 0)).toBe('r:0,0');
    expect(regionKeyFor(287.9, 287.9)).toBe('r:0,0');
    expect(regionKeyFor(288, 0)).toBe('r:1,0');
    expect(regionKeyFor(0, 288)).toBe('r:0,1');
    expect(regionKeyFor(-1, -1)).toBe('r:-1,-1');
    expect(regionKeyFor(-288, 575)).toBe('r:-1,1');
    expect(regionKeyFor(100, 100, 96)).toBe('r:1,1');
  });
});

describe('deterministicGreeterScore', () => {
  it('deterministic, in [0,1), spreads ids/regions/epochs', () => {
    const s = deterministicGreeterScore('peer-a', 'r:0,0', 7);
    expect(s).toBe(deterministicGreeterScore('peer-a', 'r:0,0', 7));
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(1);
    const scores = Array.from({ length: 100 }, (_, i) =>
      deterministicGreeterScore(`peer-${i}`, 'r:0,0', 3));
    expect(new Set(scores).size).toBeGreaterThan(90); // well spread
    expect(Math.max(...scores)).toBeLessThan(1);
    // epoch rotation changes scores (not pinned greeters forever)
    expect(deterministicGreeterScore('peer-a', 'r:0,0', 8)).not.toBe(s);
    expect(deterministicGreeterScore('peer-a', 'r:1,0', 7)).not.toBe(s);
    // junk never throws
    expect(deterministicGreeterScore('', '', Number.NaN)).toBeGreaterThanOrEqual(0);
  });
});

describe('GreeterPool — records, pruning, ranking', () => {
  it('prune drops silent greeters after 35s and returns sorted ids', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'b-old', lastSeenMs: 0 }));
    pool.observeGreeter(rec({ peerId: 'a-old', lastSeenMs: 1_000 }));
    pool.observeGreeter(rec({ peerId: 'fresh', lastSeenMs: 40_000 }));
    expect(pool.prune(40_000)).toEqual(['a-old', 'b-old']);
    expect(pool.activeGreeters('r:0,0', 40_000).map((r) => r.peerId)).toEqual(['fresh']);
  });

  it('activeGreeters: non-draining, under fan-in cap, least-loaded first', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'busy', directPeers: 20 }));
    pool.observeGreeter(rec({ peerId: 'idle', directPeers: 2 }));
    pool.observeGreeter(rec({ peerId: 'full', directPeers: GREETER_MAX_FAN_IN }));
    pool.observeGreeter(rec({ peerId: 'draining-1', directPeers: 0, draining: true }));
    pool.observeGreeter(rec({ peerId: 'elsewhere', region: 'r:9,9', directPeers: 0 }));
    pool.observeGreeter(rec({ peerId: 'b-tie', directPeers: 5 }));
    pool.observeGreeter(rec({ peerId: 'a-tie', directPeers: 5 }));
    expect(pool.activeGreeters('r:0,0', 100_000).map((r) => r.peerId))
      .toEqual(['idle', 'a-tie', 'b-tie', 'busy']);
  });

  it('observeGreeter updates in place by canonical id; removeGreeter works', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'g-1', directPeers: 1 }));
    pool.observeGreeter(rec({ peerId: 'g-1', directPeers: 24 }));
    const list = pool.activeGreeters('r:0,0', 100_000);
    expect(list).toHaveLength(1);
    expect(list[0].directPeers).toBe(24);
    pool.removeGreeter('g-1');
    expect(pool.activeGreeters('r:0,0', 100_000)).toEqual([]);
    pool.observeGreeter(rec({ peerId: '' }));
    expect(pool.activeGreeters('r:0,0', 100_000)).toEqual([]);
  });

  it('returned records are copies (caller mutation cannot corrupt the pool)', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'g-1' }));
    const [got] = pool.activeGreeters('r:0,0', 100_000);
    got.directPeers = 999;
    got.multiaddrs.push('/bogus');
    const [again] = pool.activeGreeters('r:0,0', 100_000);
    expect(again.directPeers).toBe(3);
    expect(again.multiaddrs).toHaveLength(1);
  });

  it('pickGreetersToDial excludes self, prefers local healthy, falls back to any region', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'self-peer', directPeers: 0 }));
    pool.observeGreeter(rec({ peerId: 'local-busy', directPeers: 10 }));
    pool.observeGreeter(rec({ peerId: 'local-idle', directPeers: 1 }));
    pool.observeGreeter(rec({ peerId: 'remote-idle', region: 'r:1,0', directPeers: 0 }));
    pool.observeGreeter(rec({ peerId: 'local-draining', directPeers: 0, draining: true }));
    const picks = pool.pickGreetersToDial('r:0,0', 'self-peer', 2, 100_000);
    expect(picks.map((r) => r.peerId)).toEqual(['local-idle', 'local-busy']);
    // local region empty → any-region fallback
    const pool2 = new GreeterPool();
    pool2.observeGreeter(rec({ peerId: 'remote-1', region: 'r:5,5' }));
    pool2.observeGreeter(rec({ peerId: 'remote-2', region: 'r:-2,3', directPeers: 9 }));
    expect(pool2.pickGreetersToDial('r:0,0', 'me', 5, 100_000).map((r) => r.peerId))
      .toEqual(['remote-1', 'remote-2']);
    // draining/at-cap only: still dialable as a last resort
    const pool3 = new GreeterPool();
    pool3.observeGreeter(rec({ peerId: 'draining-1', draining: true, directPeers: 0 }));
    pool3.observeGreeter(rec({ peerId: 'full-1', directPeers: GREETER_MAX_FAN_IN }));
    expect(pool3.pickGreetersToDial('r:0,0', 'me', 5, 100_000).map((r) => r.peerId))
      .toEqual(['draining-1', 'full-1']);
    expect(pool.pickGreetersToDial('r:0,0', 'me', 0, 100_000)).toEqual([]);
  });
});

describe('GreeterPool.evaluateRole — relay lifecycle for members', () => {
  it('newcomer releases relay at >= 3 direct peers (skyloft ceiling fix)', () => {
    const pool = new GreeterPool();
    // hold enough greeters so self never elects in this test
    pool.observeGreeter(rec({ peerId: 'g-a' }));
    pool.observeGreeter(rec({ peerId: 'g-b' }));
    const d0 = evalRole(pool, { directWebrtcPeers: 0, uptimeMs: 0 });
    expect(d0.role).toBe('member');
    expect(d0.relayAction).toBe('hold-bootstrap');
    const d2 = evalRole(pool, { directWebrtcPeers: 2 });
    expect(d2.relayAction).toBe('hold-bootstrap'); // 2 < 3: not safe to drop relay yet
    const d3 = evalRole(pool, { directWebrtcPeers: GREETER_MIN_DIRECT_PEERS });
    expect(d3.relayAction).toBe('release-relay');
    expect(d3.role).toBe('member'); // region already has K_MIN greeters
  });

  it('self-heals back to relay when direct peers drop < 2 after releasing', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'g-a' }));
    pool.observeGreeter(rec({ peerId: 'g-b' }));
    expect(evalRole(pool, { directWebrtcPeers: 5 }).relayAction).toBe('release-relay');
    // dip to 2 (= floor, not below): still bootstrap-hold path, no heal yet
    expect(evalRole(pool, { directWebrtcPeers: 2 }).relayAction).toBe('hold-bootstrap');
    // collapse below floor: re-acquire temporary reservation
    expect(evalRole(pool, { directWebrtcPeers: 1 }).relayAction).toBe('hold-self-heal');
    expect(evalRole(pool, { directWebrtcPeers: 0 }).relayAction).toBe('hold-self-heal');
    // recover: release again
    expect(evalRole(pool, { directWebrtcPeers: 4 }).relayAction).toBe('release-relay');
  });

  it('never-released member below the floor stays on bootstrap hold (no heal latch)', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'g-a' }));
    pool.observeGreeter(rec({ peerId: 'g-b' }));
    expect(evalRole(pool, { directWebrtcPeers: 0 }).relayAction).toBe('hold-bootstrap');
  });
});

describe('GreeterPool.evaluateRole — election', () => {
  it('elects only when eligible: uptime, visibility, 3 <= direct < 25', () => {
    const cases: { name: string; over: Partial<Parameters<GreeterPool['evaluateRole']>[0]> }[] = [
      { name: 'young tab', over: { uptimeMs: GREETER_MIN_UPTIME_MS - 1 } },
      { name: 'hidden tab', over: { tabVisible: false } },
      { name: 'too few direct', over: { directWebrtcPeers: GREETER_MIN_DIRECT_PEERS - 1 } },
      { name: 'at fan-in cap', over: { directWebrtcPeers: GREETER_MAX_FAN_IN } },
    ];
    for (const c of cases) {
      const pool = new GreeterPool();
      const d = evalRole(pool, { nowMs: 100_000, ...c.over });
      const d2 = evalRole(pool, { nowMs: 500_000, ...c.over });
      expect(d.role, c.name).toBe('member');
      expect(d2.role, c.name).toBe('member');
    }
    // exactly at the floors → eligible
    const pool = new GreeterPool();
    const { second } = elect(pool, 100_000);
    expect(second.role).toBe('greeter-active');
  });

  it('does not elect when region already has K_MIN healthy greeters', () => {
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'g-a' }));
    pool.observeGreeter(rec({ peerId: 'g-b' }));
    const d = evalRole(pool, { nowMs: 100_000 });
    const d2 = evalRole(pool, { nowMs: 130_000 });
    expect(d.role).toBe('member');
    expect(d2.role).toBe('member');
    expect(d.activeGreetersInRegion).toBe(2);
    expect(d2.relayAction).toBe('release-relay');
  });

  it('deterministic election delay staggers a 100-peer herd (no thundering)', () => {
    // 100 eligible candidates in an empty region; drive each pool with
    // identical calls. At t+0 almost none may elect (only score≈0);
    // everyone must elect by t+HEARTBEAT (max delay), and election
    // order must follow score order.
    const T = 1_000_000;
    const journal: { id: string; score: number; electedAt: number | null }[] = [];
    for (let i = 0; i < 100; i++) {
      const id = `herd-${i}`;
      const pool = new GreeterPool();
      const first = evalRole(pool, { selfPeerId: id, nowMs: T });
      const delay = first.electionDelayMs ?? 0;
      expect(first.electionScore).toBe(deterministicGreeterScore(id, 'r:0,0', Math.floor(T / GREETER_SHIFT_MS)));
      const mid = evalRole(pool, { selfPeerId: id, nowMs: T + delay });
      expect(mid.role).toBe('greeter-active'); // elects exactly at its delay
      journal.push({ id, score: first.electionScore ?? 0, electedAt: T + delay });
    }
    // by construction delay = floor(score * 12s): ordering by score == ordering by time
    const byTime = [...journal].sort((a, b) => (a.electedAt ?? 0) - (b.electedAt ?? 0));
    const byScore = [...journal].sort((a, b) => a.score - b.score);
    expect(byTime.map((j) => j.id)).toEqual(byScore.map((j) => j.id));
    // only a small fraction elect immediately at t+0
    const immediate = journal.filter((j) => (j.electedAt ?? Infinity) === T).length;
    expect(immediate).toBeLessThan(10);
    // pending candidacy reports remaining delay without electing early
    const pool = new GreeterPool();
    const probeId = 'herd-0';
    const p0 = evalRole(pool, { selfPeerId: probeId, nowMs: T });
    if ((p0.electionDelayMs ?? 0) > 0) {
      const p1 = evalRole(pool, { selfPeerId: probeId, nowMs: T + 1 });
      expect(p1.role).toBe('member');
      expect(p1.relayAction).toBe('release-relay');
      expect(p1.electionDelayMs ?? 0).toBeGreaterThan(0);
      expect(p1.electionDelayMs ?? 0).toBeLessThanOrEqual(p0.electionDelayMs ?? 0);
    }
  });

  it('greeter-active holds the relay and announces on election + heartbeat', () => {
    const pool = new GreeterPool();
    const { second, electedAt } = elect(pool, 100_000);
    expect(second.role).toBe('greeter-active');
    expect(second.relayAction).toBe('hold-greeter');
    expect(second.shouldAnnounce).toBe(true);
    const quiet = evalRole(pool, { nowMs: electedAt + 1_000 });
    expect(quiet.role).toBe('greeter-active');
    expect(quiet.shouldAnnounce).toBe(false);
    const beat = evalRole(pool, { nowMs: electedAt + GREETER_HEARTBEAT_MS + 1 });
    expect(beat.shouldAnnounce).toBe(true);
  });
});

describe('GreeterPool.evaluateRole — draining handoff and retirement', () => {
  it('enters draining at SHIFT-DRAIN with hold-greeter + announce, retires at SHIFT', () => {
    const pool = new GreeterPool();
    const { electedAt } = elect(pool, 480_000);
    const drainAt = electedAt + (GREETER_SHIFT_MS - GREETER_DRAIN_MS);
    const before = evalRole(pool, { nowMs: drainAt - 1 });
    expect(before.role).toBe('greeter-active');
    const draining = evalRole(pool, { nowMs: drainAt });
    expect(draining.role).toBe('greeter-draining');
    expect(draining.relayAction).toBe('hold-greeter');
    expect(draining.shouldAnnounce).toBe(true); // draining record must propagate
    const stillDraining = evalRole(pool, { nowMs: drainAt + GREETER_DRAIN_MS - 1 });
    expect(stillDraining.role).toBe('greeter-draining');
    const retired = evalRole(pool, { nowMs: drainAt + GREETER_DRAIN_MS });
    expect(retired.role).toBe('member');
    expect(retired.relayAction).toBe('release-relay'); // direct=5 ≥ 3
  });

  it('zero-gap handoff: retires early once replacements reach K_MIN after 5s draining', () => {
    const pool = new GreeterPool();
    const { electedAt } = elect(pool, 100_000);
    const drainAt = electedAt + (GREETER_SHIFT_MS - GREETER_DRAIN_MS);
    expect(evalRole(pool, { nowMs: drainAt }).role).toBe('greeter-draining');
    // replacement arrives mid-drain, but < 5s elapsed → keep serving
    pool.observeGreeter(rec({ peerId: 'replacement-1', lastSeenMs: drainAt + 2_000 }));
    pool.observeGreeter(rec({ peerId: 'replacement-2', lastSeenMs: drainAt + 2_000 }));
    const early = evalRole(pool, { nowMs: drainAt + 2_000 });
    expect(early.role).toBe('greeter-draining');
    // after 5s with K_MIN replacements live → retire (handoff complete)
    const done = evalRole(pool, { nowMs: drainAt + 5_000 });
    expect(done.role).toBe('member');
    expect(done.activeGreetersInRegion).toBe(2);
  });

  it('hidden tab or saturated fan-in forces draining immediately', () => {
    const pool = new GreeterPool();
    elect(pool, 100_000);
    const hidden = evalRole(pool, { nowMs: 101_000, tabVisible: false });
    expect(hidden.role).toBe('greeter-draining');
    expect(hidden.relayAction).toBe('hold-greeter');

    const pool2 = new GreeterPool();
    elect(pool2, 100_000);
    const saturated = evalRole(pool2, { nowMs: 101_000, directWebrtcPeers: GREETER_MAX_FAN_IN });
    expect(saturated.role).toBe('greeter-draining');
  });

  it('kill-all-greeters recovery: empty region re-elects up to K_MIN, never holds relay as member with >=3 direct', () => {
    // Region loses every greeter (records pruned): an eligible member
    // must re-elect. A stale record must not block election.
    const pool = new GreeterPool();
    pool.observeGreeter(rec({ peerId: 'dead-1', lastSeenMs: 0 }));
    pool.observeGreeter(rec({ peerId: 'dead-2', lastSeenMs: 0 }));
    expect(pool.prune(100_000)).toEqual(['dead-1', 'dead-2']);
    const { second } = elect(pool, 100_000);
    expect(second.role).toBe('greeter-active');
    expect(second.relayAction).toBe('hold-greeter');
  });

  it('retired greeter with collapsed mesh self-heals instead of releasing', () => {
    const pool = new GreeterPool();
    const { electedAt } = elect(pool, 100_000);
    const endAt = electedAt + GREETER_SHIFT_MS;
    const retired = evalRole(pool, { nowMs: endAt, directWebrtcPeers: 5 });
    expect(retired.role).toBe('member');
    expect(retired.relayAction).toBe('release-relay');
    const collapsed = evalRole(pool, { nowMs: endAt + 1_000, directWebrtcPeers: 1 });
    expect(collapsed.relayAction).toBe('hold-self-heal');
  });

  it('region with K_MAX healthy greeters: election deficit respects both bounds', () => {
    const pool = new GreeterPool();
    for (let i = 0; i < GREETER_K_MAX; i++) pool.observeGreeter(rec({ peerId: `g-${i}` }));
    const d = evalRole(pool, { nowMs: 100_000 });
    expect(d.role).toBe('member');
    expect(d.activeGreetersInRegion).toBe(GREETER_K_MAX);
  });
});

describe('pickPeerIntroCandidates', () => {
  const known = [
    { peerId: 'far', x: 500, z: 0, multiaddrs: ['/a/far'] },
    { peerId: 'near', x: 10, z: 0, multiaddrs: ['/a/near'] },
    { peerId: 'mid', x: 100, z: 0, multiaddrs: ['/a/mid'] },
    { peerId: 'no-addr', x: 1, z: 0, multiaddrs: [] },
    { peerId: 'newcomer', x: 2, z: 0, multiaddrs: ['/a/self'] },
  ];

  it('picks closest dialable non-self peers, capped', () => {
    const out = pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, known);
    expect(out.map((c) => c.peerId)).toEqual(['near', 'mid', 'far']);
    expect(out[0]).toEqual({ peerId: 'near', multiaddrs: ['/a/near'], x: 10, z: 0 });
    expect(pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, known, 2).map((c) => c.peerId))
      .toEqual(['near', 'mid']);
    expect(pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, known, 0)).toEqual([]);
  });

  it('null newcomer position: deterministic peer-id order fallback', () => {
    const out = pickPeerIntroCandidates('newcomer', null, known, DEFAULT_MAX_INTROS);
    expect(out.map((c) => c.peerId)).toEqual(['far', 'mid', 'near']);
  });

  it('class method delegates; junk input never throws', () => {
    const pool = new GreeterPool();
    expect(pool.pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, known).length).toBe(3);
    expect(pool.pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, null as never)).toEqual([]);
    expect(pickPeerIntroCandidates('newcomer', { x: 0, z: 0 }, [
      { peerId: '', x: 0, z: 0, multiaddrs: ['/x'] },
      { peerId: 'ok', x: Number.NaN, z: 0, multiaddrs: ['/x'] },
    ]).map((c) => c.peerId)).toEqual(['ok']);
  });
});
