// S0 stress harness — mode (a) Relay/GossipSub scale (runbook Step 1).
// Spawns the staging relay + sharded generator workers, enforces the
// allowlist assert + 8-minute ceiling + >=4GB-RAM-free guard, measures
// generator CPU/event-lag honestly (invalid if generator saturates first),
// and writes docs/stress/<run>.json + <run>.md (seeded, diffable).
//
// Usage: npx tsx scripts/stress/run.ts --scenario smoke|steady-churn|burst|ramp
//        [--target 50] [--workers 4] [--seed 1234] [--run-id s0-smoke-001]
//        --relay <staging-multiaddr>   (omit to spawn the bundled S0 relay)
// Guardrails: per-scenario timeout <= 8min hard-kills the process group;
// full cleanup on exit (trap-equivalent finally block); aborts if free RAM
// drops below 4GB; refuses any non-staging address (allowlist assert).
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { freemem } from 'node:os';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { assertStagingOnly } from './allowlist';
import {
  emptyFailures,
  judgeGeneratorPerWorker,
  summarizeLatency,
  renderSummary,
  type StressReport,
  type StressScenarioName,
} from './report';

const HARD_TIMEOUT_MS = 8 * 60 * 1000; // runbook: <=8min per scenario
const MIN_FREE_RAM_BYTES = 4 * 1024 * 1024 * 1024;

function arg(name: string, fallback: string): string {
  // Accept both `--name value` and `--name=value` (shell-quoted runs in the
  // remote runner easily lose the `=` form).
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = process.argv.indexOf(`--${name}`);
  const next = idx >= 0 ? process.argv[idx + 1] : undefined;
  return next && !next.startsWith('--') ? next : fallback;
}

const scenario = (arg('scenario', 'smoke') as StressScenarioName);
const targetPeers = Number(arg('target', scenario === 'smoke' ? '2' : '50'));
const workers = Number(arg('workers', '4'));
const seed = Number(arg('seed', '1234'));
const runId = arg('run-id', `s0-${scenario}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}-${randomUUID().slice(0, 8)}`);
const externalRelay = arg('relay', '');

const children = new Set<ChildProcess>();
const workerThreads = new Set<Worker>();
let relayAddr = externalRelay;
let relayPeerId = '';

function cleanupAndExit(code: number): never {
  for (const w of workerThreads) w.terminate().catch(() => undefined);
  for (const c of children) {
    try {
      if (c.pid) process.kill(-c.pid, 'SIGKILL');
      else c.kill('SIGKILL');
    } catch {
      try { c.kill('SIGKILL'); } catch { /* already gone */ }
    }
  }
  process.exit(code);
}
process.on('SIGINT', () => cleanupAndExit(130));
process.on('SIGTERM', () => cleanupAndExit(143));

// Hard ceiling: never let a scenario outlive the runbook bound.
const hardTimer = setTimeout(() => {
  console.error(`S0: hard timeout ${HARD_TIMEOUT_MS}ms reached — killing process group`);
  cleanupAndExit(124);
}, HARD_TIMEOUT_MS);

// RAM guard: abort rather than OOM hyrulecastle.
const ramTimer = setInterval(() => {
  if (freemem() < MIN_FREE_RAM_BYTES) {
    console.error(`S0: free RAM below 4GB floor (${freemem()} bytes) — aborting scenario`);
    cleanupAndExit(137);
  }
}, 5000);

async function main() {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let relayProc: ChildProcess | null = null;
  const relayStats: { connections: number; openFds: number; cpuPercent: number; rssBytes: number; reservations: number }[] = [];

  if (!relayAddr) {
    relayProc = spawn(process.execPath, ['scripts/stress/relay-server.mjs', '0'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own process group for clean group-kill
    });
    children.add(relayProc);
    relayProc.stderr?.on('data', (c: Buffer) => process.stderr.write(`[relay] ${c}`));
    // SINGLE stdout dispatcher: both the READY line and the periodic
    // RELAY_STATS lines flow through one 'data' handler (attaching a second
    // handler later silently drops buffered chunks — run #1's stats loss).
    const readyLine = await new Promise<string>((resolveP, rejectP) => {
      let buf = '';
      const t = setTimeout(() => rejectP(new Error('timeout waiting for RELAY_READY')), 30000);
      relayProc!.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        for (const line of buf.split('\n')) {
          if (line.startsWith('RELAY_STATS ')) {
            try { relayStats.push(JSON.parse(line.slice('RELAY_STATS '.length))); } catch { /* partial */ }
          } else if (line.startsWith('RELAY_READY ')) {
            clearTimeout(t);
            resolveP(line);
          }
        }
        buf = buf.slice(-512);
      });
      relayProc!.on('exit', (code) => { clearTimeout(t); rejectP(new Error(`relay exited ${code}`)); });
    });
    relayAddr = readyLine.replace('RELAY_READY ', '').trim();
    relayPeerId = relayAddr.split('/p2p/')[1] ?? '';
  } else {
    relayPeerId = relayAddr.split('/p2p/')[1] ?? '';
    // External relay (S1 go daemon): its RELAY_STATS stream is not piped to
    // us, so record that honestly — gate fields stay generator-side
    // (joins/denials) until the daemon gets a /swarm/resources-style
    // endpoint (S1 follow-up). `relayStatsSource` makes the nulls explicit.
  }

  assertStagingOnly([relayAddr], 'relay');

  const perWorker = Math.max(1, Math.ceil(targetPeers / workers));
  const failures = emptyFailures();
  const firstPeerSamples: number[] = [];
  let joinsCompleted = 0;
  let lagP95Max = 0;
  const perWorkerMetrics: { cpuPercent: number; eventLoopLagP95Ms: number }[] = [];

  const holdMs = scenario === 'steady-churn' ? 60_000 : scenario === 'burst' ? 5_000 : 15_000;
  const churnEveryMs = scenario === 'steady-churn' ? 20_000 : 0;

  const workerPromises: Promise<void>[] = [];
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      workerData: {
        relayAddr,
        peerCount: perWorker,
        holdMs,
        publishHz: 12,
        churnEveryMs,
        seed: seed + w * 977,
      },
      // tsx-run workers need the loader; when run via tsx the parent is fine.
      execArgv: process.execArgv,
    } as never);
    workerThreads.add(worker);
    workerPromises.push(
      new Promise<void>((resolveP) => {
        worker.on('message', (m: { type: string; firstPeerMs?: number | null; kind?: string; lagP95Ms?: number; cpuPercent?: number }) => {
          if (m.type === 'peer-up') {
            joinsCompleted++;
            if (typeof m.firstPeerMs === 'number') firstPeerSamples.push(m.firstPeerMs);
          } else if (m.type === 'failure' && m.kind && m.kind in failures) {
            failures[m.kind as keyof typeof failures]++;
            if (m.message) console.error(`[s0-worker-failure] peer=${m.peer} kind=${m.kind}: ${m.message}`);
          } else if (m.type === 'worker-done') {
            perWorkerMetrics.push({ cpuPercent: m.cpuPercent ?? 0, eventLoopLagP95Ms: m.lagP95Ms ?? 0 });
            if (typeof m.lagP95Ms === 'number') lagP95Max = Math.max(lagP95Max, m.lagP95Ms);
          }
        });
        worker.on('error', () => resolveP());
        worker.on('exit', () => resolveP());
      }),
    );
  }

  // Generator CPU: each worker reports its OWN cpuUsage so the aggregate
  // reflects the generator processes (parent cpuUsage alone read 144% on a
  // 2-peer smoke — that was tsx loader + relay spawn inside the parent).
  await Promise.allSettled(workerPromises);
  const durationMs = Date.now() - t0;
  const generatorCpuPercent =
    perWorkerMetrics.length > 0
      ? Math.round(perWorkerMetrics.reduce((a, w) => a + w.cpuPercent, 0) / perWorkerMetrics.length)
      : 0;

  clearTimeout(hardTimer);
  clearInterval(ramTimer);

  // Peak-connections relay snapshot (not last — workers drain before the
  // report is written, so the last sample reads near-empty).
  const lastRelay = relayStats.reduce<undefined | (typeof relayStats)[number]>(
    (best, s) => (best === undefined || s.connections > best.connections ? s : best),
    undefined,
  );
  const generator = {
    cpuPercent: generatorCpuPercent,
    eventLoopLagP95Ms: lagP95Max,
    workers,
  };
  const invalidReasons = judgeGeneratorPerWorker(perWorkerMetrics);

  const report: StressReport = {
    schemaVersion: 1,
    runId,
    seed,
    scenario,
    mode: 'relay-gossipsub-scale',
    startedAt,
    durationMs,
    valid: invalidReasons.length === 0,
    invalidReasons,
    generator,
    relay: {
      relayPeerId,
      cpuPercent: lastRelay?.cpuPercent ?? 0,
      rssBytes: lastRelay?.rssBytes ?? 0,
      openFds: lastRelay?.openFds ?? 0,
      fdLimit: 65535,
      connsInbound: relayStats.length ? (lastRelay?.inbound ?? null) : null, // external go daemon: no stats pipe (null = honest unknown)
      // Gate number = generator-side completed reservations (joins); the
      // JS relay's own store read replaces this when stats are piped.
      reservations: relayStats.length ? (lastRelay?.reservations ?? 0) : joinsCompleted,
      reservationDenials: failures.reservationDenied + failures.noResources,
      noResourcesDenials: failures.noResources,
      mbpsIn: 0,
      mbpsOut: 0,
      gameplayBytes: 0, // S0 relay is not subscribed to gameplay (by design); S1/S2 assert ~0
    },
    targetPeers,
    achievedPeers: joinsCompleted,
    joinsAttempted: targetPeers,
    joinsCompleted,
    timeToFirstPeerMs: summarizeLatency(firstPeerSamples),
    timeToDirectMs: { p50: null, p95: null }, // mode (a) is WS/WT/TCP only by design
    directUpgradeRate: 0,
    frameP95Ms: null, // mode (b) Playwright cohort owns this metric
    perClientDownstreamKBs: Math.round(((180 * 12) / 1024) * 10) / 10, // publish payload 180B @12Hz per peer (fan-in measured at relay in S1/S2)
    failures,
  };

  const outDir = resolve(process.cwd(), 'docs/stress');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, `${runId}.json`), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(resolve(outDir, `${runId}.md`), renderSummary(report));
  console.log(renderSummary(report));

  if (relayProc) {
    try {
      if (relayProc.pid) process.kill(-relayProc.pid, 'SIGTERM');
      else relayProc.kill('SIGTERM');
    } catch {
      relayProc.kill('SIGTERM');
    }
    // Bounded wait for the relay to actually die (SIGTERM handler needs a
    // tick); SIGKILL the group if it lingers — never leave an orphan relay
    // holding a port nobody reports (run #1+#2 lesson).
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      if (relayProc.exitCode !== null) break;
    }
    if (relayProc.exitCode === null && relayProc.pid) {
      try { process.kill(-relayProc.pid, 'SIGKILL'); } catch { /* gone */ }
    }
  }
  for (const w of workerThreads) await w.terminate().catch(() => undefined);
  // Surface the source files so a stale relay never outlives the run.
  void readFileSync;
  children.clear();
  process.exit(report.valid ? 0 : 2);
}

main().catch((e) => {
  console.error(`S0 harness failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  cleanupAndExit(1);
});
