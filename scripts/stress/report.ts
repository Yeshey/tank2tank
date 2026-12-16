// S0 stress report schema + aggregation (pure, no I/O, no libp2p).
//
// One report per run, seeded/diffable: `docs/stress/<run>.json` carries the
// seed + scenario + every metric the runbook gates on; `docs/stress/<run>.md`
// is the human summary. The validity rule lives here so every generator mode
// judges itself identically: **a run whose GENERATOR saturates first is
// invalid** (it measured the generator, not the relay) — generator CPU% or
// event-loop p95 above threshold flips `valid:false` with named reasons, and
// such a report must be re-run with more sharding before any gate is read
// from it (runbook Step 1).
export const REPORT_SCHEMA_VERSION = 1;

export type StressScenarioName = 'ramp' | 'steady-churn' | 'burst' | 'smoke';

export interface GeneratorMetrics {
  /** Aggregate CPU% across generator worker processes (100 = one core). */
  cpuPercent: number;
  /** Longest single-process event-loop lag p95 (ms) over the run. */
  eventLoopLagP95Ms: number;
  workers: number;
  /** #29953788 (S2 two-host, additive): shard split across hosts so
   *  validity can be read per-host. Absent on single-host reports. */
  twoHost?: { localWorkers: number; remoteWorkers: number; remoteHost: string; remoteRelayAddr: string };
}

export interface RelayMetrics {
  relayPeerId: string;
  cpuPercent: number;
  rssBytes: number;
  /** Open FDs (relay process) at end of run. */
  openFds: number;
  fdLimit: number;
  /** `/swarm/resources`-style metrics when the relay exposes them, else null. */
  connsInbound: number | null;
  reservations: number;
  reservationDenials: number;
  /** NO_RESOURCES denials specifically (runbook S1 gate names these). */
  noResourcesDenials: number;
  mbpsIn: number;
  mbpsOut: number;
  /** Gameplay-topic bytes seen by the relay (S2 gate: ~0 once sharded). */
  gameplayBytes: number;
  /** feat/s2-spatial-sharding freeze fix: SHA256 of the freshly-built
   *  go relay binary for --go runs (stale-binary trap guard). Absent on
   *  js/external runs. */
  relayBinSha256?: string;
  /** Peak snapshot over the run (workers drain before the report, so the
   *  end-of-run sample alone under-reads; the gate reads the peak). */
  peak?: {
    connections: number;
    inbound: number | null;
    openFds: number;
    fdPercent: number;
    cpuPercent: number;
    rssBytes: number;
    reservations: number;
  };
  /** End-of-run snapshot (post-drain) — leak watch compares peak vs end. */
  end?: { connections: number; inbound: number | null; openFds: number; reservations: number };
}

/** Generator profile: `pubsub` = full mode (a) incl. 12Hz publish;
 *  `reserve` = reservation-only (gossipsub skipped — isolates the S1
 *  reservation gate from pubsub fan-out, which S2 owns). */
export type GeneratorProfile = 'pubsub' | 'reserve' | 'spatial';

export interface FailureCounts {
  dialTimeout: number;
  dialRefused: number;
  reservationDenied: number;
  noResources: number;
  noiseHandshake: number;
  yamuxReset: number;
  other: number;
}

export interface StressReport {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  runId: string;
  /** Deterministic seed recorded so a run is reproducible/diffable. */
  seed: number;
  scenario: StressScenarioName;
  mode: 'relay-gossipsub-scale' | 'webrtc-real';
  startedAt: string;
  durationMs: number;
  /** False when the generator saturated before the relay (run invalid). */
  valid: boolean;
  invalidReasons: string[];
  generator: GeneratorMetrics;
  relay: RelayMetrics;
  /** Target/achieved concurrent generator peers. */
  targetPeers: number;
  achievedPeers: number;
  /** Joins attempted/completed in the scenario window. */
  joinsAttempted: number;
  joinsCompleted: number;
  /** Wall-clock ms from join start to first topic peer / direct WebRTC. */
  timeToFirstPeerMs: { p50: number | null; p95: number | null };
  timeToDirectMs: { p50: number | null; p95: number | null };
  directUpgradeRate: number;
  /** Browser frame p95 (real-WebRTC mode only; null for scale mode). */
  frameP95Ms: number | null;
  perClientDownstreamKBs: number | null;
  failures: FailureCounts;
  /** Which generator profile produced this run (default pubsub). */
  profile?: GeneratorProfile;
  /** S2 gate fields (#29953770): measured, never estimated. Present on
   *  pubsub/spatial runs; absent on legacy reports (render skips). */
  s2?: {
    /** Mean per-client downstream KB/s measured at the generator
     *  (gossipsub `message` listener byte sum ÷ peers ÷ seconds).
     *  S2 gate: ≤50 at 1,000 clients. Null when no bytes were counted
     *  (reserve profile reads honest 0 via perClientDownstreamKBs). */
    measuredDownstreamKBs: number | null;
    /** Publishers>0 per (topic) — partitions: peers that never heard
     *  any peer. A healthy mesh run keeps this at ~0 for topic peers
     *  that joined before the hold window closed. */
    isolatedPeers: number;
    /** S2 gate string, judged in run.ts (zero partitions + bytes). */
    gate: string;
    /** #29953778: how many peer-stats windows proved mesh contact (heard>0)
     *  inside the MEASURED window (see measuredDownstreamKBs doc in run.ts).
     *  Lets a reader distinguish "0 isolated because early peers had a
     *  real window" from "0 isolated because the measured window was
     *  degenerate". Absolute counts, never hidden behind the verdict. */
    measuredContactPeers?: number;
    /** #29953778: peaks of relay behaviour across the run — honest snapshot
     *  of what the daemon reported (peak reservations held, peak conns,
     *  peak FDs/FD%, peak CPU%). The gate verdict must never be <== than
     *  these; they ride along for the brief/MEMORY diff. */
    relayPeak?: {
      connections: number;
      reservations: number;
      openFds: number;
      fdPercent: number;
      cpuPercent: number;
      rssMiB: number;
    };
    /** #29953779 diagnostics (additive; gate logic untouched): per-peer
     *  means of the worker's mesh-formation counters — names WHICH leg
     *  failed (discovery emits / dial attempts / beacons learned / open
     *  conns / topic subscribers) instead of a bare isolated count. */
    diag?: {
      discEmitsMean: number;
      dialAttemptsMean: number;
      dialledMean: number;
      dialOkMean: number;
      dialFailMean: number;
      beaconsLearnedMean: number;
      openConnsMean: number;
      subsGameMean: number;
      subsShardMean: number;
      /** #29953783 (attempt #8, additive): mean distinct peers parked by
       *  the beacon-gated pre-barrier deferral per peer (0 on pubsub /
       *  pre-#29953783 reports). */
      preBarrierDeferredMean?: number;
    };
    /** #29953784 (S2 attempt #9 profile slice, additive): per-worker
     *  profiler split — ramp (start→barrier-open) vs hold CPU/lag and
     *  messages received/published by bucket (discovery topic vs
     *  gameplay). Names WHICH leg saturates a worker during spatial
     *  convergence; never feeds the validity/gate rules. Absent on
     *  reserve runs and pre-#29953784 reports. */
    profile?: {
      rampCpuPercentMean: number | null;
      rampLagP95MsMax: number | null;
      holdCpuPercentMean: number | null;
      holdLagP95MsMax: number | null;
      rampWallMsMean: number | null;
      holdWallMsMean: number | null;
      msgDiscoveryPerPeer: number;
      msgGameplayPerPeer: number;
      msgOtherPerPeer: number;
      pubGamePerPeer: number;
      /** #29953786 additive: pubsubPeerDiscovery gate ticks vs real broadcasts per peer (spatial only; 0 elsewhere). */
      pubDiscGatePerPeer?: number;
      pubDiscRealPerPeer?: number;
      pubBeaconDiscoveryPerPeer: number;
      pubBeaconShardPerPeer: number;
    };
  };
}

/**
 * Generator-saturation thresholds (runbook: invalid if generator-bound).
 * CPU is judged PER WORKER (aggregate/mean), not summed: 8 workers at 60%
 * each = 480% summed but each process has 40% headroom — the binding
 * constraint is per-process saturation, and runbook Step 1's "fix sharding
 * and rerun" only makes sense per-process. Event-loop lag is likewise
 * per-process (p95 of the worst worker). A summed-CPU rule could never be
 * satisfied by adding workers, which is the opposite of the intent.
 */
export const GENERATOR_CPU_INVALID_PERCENT = 85;
export const GENERATOR_LAG_INVALID_MS = 100;

/** Per-worker validity: every worker must be under both bounds. */
export function judgeGeneratorPerWorker(perWorker: { cpuPercent: number; eventLoopLagP95Ms: number }[]): string[] {
  const reasons: string[] = [];
  for (const [i, w] of perWorker.entries()) {
    if (!Number.isFinite(w.cpuPercent) || w.cpuPercent > GENERATOR_CPU_INVALID_PERCENT) {
      reasons.push(`worker ${i} CPU ${w.cpuPercent}% > ${GENERATOR_CPU_INVALID_PERCENT}% (generator-bound, not relay-bound; shard more)`);
    }
    if (!Number.isFinite(w.eventLoopLagP95Ms) || w.eventLoopLagP95Ms > GENERATOR_LAG_INVALID_MS) {
      reasons.push(`worker ${i} event-loop lag p95 ${w.eventLoopLagP95Ms}ms > ${GENERATOR_LAG_INVALID_MS}ms (generator-bound)`);
    }
  }
  return reasons;
}

export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return sorted[idx] ?? null;
}

export function summarizeLatency(samples: number[]): { p50: number | null; p95: number | null } {
  const clean = samples.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  return { p50: percentile(clean, 50), p95: percentile(clean, 95) };
}

/** Judge generator validity; returns human-readable reasons (empty = valid). */
export function judgeGenerator(g: GeneratorMetrics): string[] {
  const reasons: string[] = [];
  if (!Number.isFinite(g.cpuPercent) || g.cpuPercent > GENERATOR_CPU_INVALID_PERCENT) {
    reasons.push(`generator CPU ${g.cpuPercent}% > ${GENERATOR_CPU_INVALID_PERCENT}% (generator-bound, not relay-bound)`);
  }
  if (!Number.isFinite(g.eventLoopLagP95Ms) || g.eventLoopLagP95Ms > GENERATOR_LAG_INVALID_MS) {
    reasons.push(`generator event-loop lag p95 ${g.eventLoopLagP95Ms}ms > ${GENERATOR_LAG_INVALID_MS}ms (generator-bound)`);
  }
  return reasons;
}

export function emptyFailures(): FailureCounts {
  return { dialTimeout: 0, dialRefused: 0, reservationDenied: 0, noResources: 0, noiseHandshake: 0, yamuxReset: 0, other: 0 };
}

export function renderSummary(r: StressReport): string {
  const lat = (l: { p50: number | null; p95: number | null }) => `p50 ${l.p50 ?? '-'}ms / p95 ${l.p95 ?? '-'}ms`;
  const lines = [
    `# S0 stress run ${r.runId} (${r.scenario}, ${r.mode})`,
    ``,
    `- valid: **${r.valid}**${r.invalidReasons.length ? ` — ${r.invalidReasons.join('; ')}` : ''}`,
    `- seed ${r.seed}, duration ${r.durationMs}ms, peers ${r.achievedPeers}/${r.targetPeers}, joins ${r.joinsCompleted}/${r.joinsAttempted}`,
    `- generator: CPU ${r.generator.cpuPercent}% across ${r.generator.workers} worker(s), event-loop lag p95 ${r.generator.eventLoopLagP95Ms}ms${r.generator.twoHost ? ` (two-host: ${r.generator.twoHost.localWorkers} local + ${r.generator.twoHost.remoteWorkers} on ${r.generator.twoHost.remoteHost})` : ''}`,
    `- relay ${r.relay.relayPeerId}: CPU ${r.relay.cpuPercent}%, RSS ${(r.relay.rssBytes / 1048576).toFixed(1)}MiB, FD ${r.relay.openFds}/${r.relay.fdLimit}, reservations ${r.relay.reservations} (denials ${r.relay.reservationDenials}, NO_RESOURCES ${r.relay.noResourcesDenials}), ${r.relay.mbpsIn}Mbps in / ${r.relay.mbpsOut}Mbps out, gameplay bytes ${r.relay.gameplayBytes}`,
    `- time-to-first-peer ${lat(r.timeToFirstPeerMs)}; time-to-direct ${lat(r.timeToDirectMs)}; direct-upgrade rate ${r.directUpgradeRate.toFixed(3)}`,
    `- per-client downstream ${r.perClientDownstreamKBs ?? '-'}KB/s; browser frame p95 ${r.frameP95Ms ?? '-'}ms`,
    `- profile ${r.profile ?? 'pubsub'}`,
    ...(r.relay.peak
      ? [`- relay peak: ${r.relay.peak.connections} conns (${r.relay.peak.inbound ?? '-'} inbound), FD ${r.relay.peak.openFds} (${r.relay.peak.fdPercent}%), CPU ${r.relay.peak.cpuPercent}%, RSS ${(r.relay.peak.rssBytes / 1048576).toFixed(1)}MiB, reservations ${r.relay.peak.reservations}`]
      : []),
    ...(r.relay.end ? [`- relay end (post-drain): ${r.relay.end.connections} conns, FD ${r.relay.end.openFds}, reservations ${r.relay.end.reservations}`] : []),
    ...(r.s2
      ? [`- S2: measured downstream ${r.s2.measuredDownstreamKBs ?? '-'}KB/s/client, isolated peers ${r.s2.isolatedPeers}, gate: ${r.s2.gate}`]
      : []),
    `- failures ${JSON.stringify(r.failures)}`,
    ``,
  ];
  return lines.join('\n');
}
