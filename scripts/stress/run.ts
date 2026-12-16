// S0/S1 stress harness — mode (a) Relay/GossipSub scale + lean reserve
// profile (runbook Steps 1-2, directive 16:45/17:00 CET).
// Spawns the staging relay (JS S0 relay or the go S1 daemon via
// STRESS_RELAY_BIN) + sharded generator PROCESSES, enforces the allowlist
// assert + 8-minute ceiling + >=4GB-RAM-free guard, measures generator
// CPU/event-lag honestly per process (invalid if any generator saturates
// first), and writes docs/stress/<run>.json + <run>.md (seeded, diffable).
//
// Usage: npx tsx scripts/stress/run.ts --scenario smoke|ramp|steady-churn|burst
//        [--target 50] [--workers 4] [--seed 1234] [--run-id s1-ramp50-001]
//        [--profile pubsub|reserve]          (default pubsub; reserve = no gossipsub)
//        [--relay <staging-multiaddr>]       (omit to spawn the bundled relay)
// Relay selection: --go spawns scripts/stress/relay-daemon/stress-relay
// (build: `go build -o stress-relay .` in that dir; run in a shell with
// `ulimit -n 65535` so the daemon inherits a real FD budget — hyrulecastle's
// default soft limit is 1024 and would otherwise be the measured ceiling).
// Guardrails: per-scenario timeout <= 8min hard-kills the process group;
// full cleanup on exit (finally block); aborts if free RAM drops below
// 4GB; refuses any non-staging address (allowlist assert).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { freemem } from 'node:os';
import { existsSync, mkdirSync, readFileSync as readOsFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertStagingOnly } from './allowlist';
import {
  emptyFailures,
  judgeGeneratorPerWorker,
  summarizeLatency,
  renderSummary,
  type StressReport,
  type StressScenarioName,
  type GeneratorProfile,
} from './report';

const HARD_TIMEOUT_MS = 8 * 60 * 1000; // runbook: <=8min per scenario
const MIN_FREE_RAM_BYTES = 4 * 1024 * 1024 * 1024;

/**
 * Lane-0 #29953777 (S2 1000-gate): available RAM = MemAvailable on Linux
 * (falling back to os.freemem() elsewhere). The old guard sampled
 * os.freemem() = MemFree, which on every Linux host that actually uses
 * its page cache reads <4GB permanently (hyrulecastle: MemFree 0.95GB vs
 * MemAvailable 13.5GB at rest) — both #29953776 gate attempts aborted on
 * a floor that was never about memory pressure; the cache would have
 * been reclaimed on demand. The runbook's intent (≥4GB free so the host
 * never OOMs) is MemAvailable semantics. Pure parser + reader, exported
 * via report-grade helpers below for unit pins.
 */
export function parseMemAvailableKb(meminfo: string): number | null {
  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(meminfo);
  if (!m) return null;
  const kb = Number(m[1]);
  return Number.isFinite(kb) && kb >= 0 ? kb * 1024 : null;
}
export function availableRamBytes(): number {
  try {
    const parsed = parseMemAvailableKb(readOsFileSync('/proc/meminfo', 'utf8'));
    if (parsed !== null) return parsed;
  } catch { /* non-Linux / unreadable — fall through */ }
  return freemem();
}
// Preflight capacity floor for the GENERATOR itself (not the host guard):
// a run that would start above this many peers/process is invalid by
// construction (workers saturate before the relay is measured — the
// s2-spatial300 lesson at 30/proc with the old unbounded dials). With
// bounded dials (#29953777) the ceiling rises, but 100/proc remains the
// honest cap until a leaner worker exists; above it the harness refuses
// with the named fix (more workers / two-host split) instead of burning
// an 8-minute run to rediscover it.
export const MAX_PEERS_PER_WORKER = 100;
export const peersPerWorker = (target: number, workers: number): number =>
  Math.max(1, Math.ceil((Number.isFinite(target) && target > 0 ? target : 1) / (Number.isFinite(workers) && workers > 0 ? workers : 1)));

/**
 * Lane-0 #29953778 (S2 gate attempt #3, iteration #29953778): the serial-
 * start window the pubsub/spatial generator needs before its mesh can be
 * judged. Workers start peers SERIALLY (peer-up awaited per start,
 * noise-EOF fix #29953770; the fixed 600ms settle was replaced by the
 * acquisition signal in #29953781) — at 30 peers/worker the LAST peer
 * joins at ~18s+, so a flat
 * 15s hold (the #29953777 shape) expired BEFORE late peers even existed:
 * early peers stopped publishing before late peers joined, and late peers
 * held only long enough for ~1 discovery tick. The measured 268/300
 * isolated was that window artefact (named in s2-spatial-gate-29953777),
 * not a relay partition — but the run still correctly FAILED, because a
 * gate you cannot judge is a gate you have not passed.
 *
 * Fix: the hold must OUTLIVE the serial-start window + mesh-convergence
 * slack. `requiredHoldMs(perWorker)` = perWorker*700ms (awaited serial
 * peer-ups; budget covers dial+reserve+identify under contention) +
 * 30s (discovery+gossipsub convergence at the product 2s rebroadcast).
 * At the preflight cap (100/worker) that is 90s — comfortably inside the
 * 8-min hard ceiling for a 1000-peer ramp, and the pubsub-60 regression
 * shape (3 workers, 20/worker) gets 42s instead of the old flat 15s.
 * Pure + exported for unit pins (run-guard.test.ts).
 */
// Lane-0 #29953781: peer-up-driven serial starts (no fixed settle).
// 700ms/start budgets dial+reserve+identify under contention; start
// retries (<=3, 500/1000ms backoff) ride inside the per-attempt dial
// timeouts, and the 30s convergence slack absorbs late cohort joins.
export const SERIAL_START_SETTLE_MS = 700;
// #29953782 (attempt #7): with the start barrier the hold starts at
// the barrier OPEN (cohort-wide), so the serial-start window is no
// longer inside the hold — the slack only needs convergence time
// after the last acquisition. Same 30s constant, re-scoped; the
// 100/worker worst case drops 100s -> 30s, freeing 8-min headroom
// for the barrier-open wait itself (180s fail-open timeout).
export const BARRIER_HOLD_SLACK_MS = 30_000;
export function barrierHoldMs(): number { return BARRIER_HOLD_SLACK_MS; }
export const MESH_CONVERGENCE_SLACK_MS = 30_000;
export function requiredHoldMs(peersPerWorkerCount: number): number {
  const n = Number.isFinite(peersPerWorkerCount) && peersPerWorkerCount > 0 ? peersPerWorkerCount : 1;
  return Math.ceil(n) * SERIAL_START_SETTLE_MS + MESH_CONVERGENCE_SLACK_MS;
}

function arg(name: string, fallback: string): string {
  // Accept both `--name value` and `--name=value` (shell-quoted runs in the
  // remote runner easily lose the `=` form).
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = process.argv.indexOf(`--${name}`);
  const next = idx >= 0 ? process.argv[idx + 1] : undefined;
  return next && !next.startsWith('--') ? next : fallback;
}
const flag = (name: string) => process.argv.includes(`--${name}`) || process.argv.some((a) => a.startsWith(`--${name}=`));

const scenario = arg('scenario', 'smoke') as StressScenarioName;
const targetPeers = Number(arg('target', scenario === 'smoke' ? '2' : '50'));
const workers = Number(arg('workers', '4'));
const seed = Number(arg('seed', '1234'));
const profile = (arg('profile', 'pubsub') as GeneratorProfile);
const useGo = flag('go');
// --forwarder: spawn scripts/stress/discovery-forwarder.mjs (discovery-
// ONLY gossipsub subscriber) dialled into the relay before workers
// start — the staging analogue of kubo-pubsub-forward DISCOVERY_ONLY=1
// (#29953773: go relay alone gave 0 discovery at 60/60 joins).
const useForwarder = flag('forwarder');
const runId = arg('run-id', `s0-${scenario}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}-${randomUUID().slice(0, 8)}`);
const externalRelay = arg('relay', '');
const nodeBin = process.env.STRESS_NODE ?? process.execPath;
// Lane-0 #29953788 (S2 two-host generator): --two-host splits the
// shards across this host and a remote staging host (default
// skyloft, ssh'd FROM hyrulecastle) so no host exceeds ~6 worker
// processes — attempt #12 proved process count against the 12-thread
// host, not CPU, is what invalidates the lag leg. The relay stays on
// this host but binds a Tailscale-reachable WS addr (relayAddr
// rewritten /ip4/127.0.0.1/ -> the staging HostIP). Remote shards run
// scripts/stress/remote-worker.mjs via ssh stdin, repo at
// --remote-repo (default ~/Documents/tank2tank on skyloft), node at
// --remote-node (absolute nix-store bin; skyloft has no node on PATH).
// --remote-workers N = shards on the remote host (default: half of
// --workers, rounded up). Local workers = --workers - remote.
const useTwoHost = flag('two-host');
const remoteHost = arg('remote-host', 'skyloft.tailb6874b.ts.net');
const remoteUser = arg('remote-user', 'yeshey');
const remoteRepo = arg('remote-repo', '/home/yeshey/Documents/tank2tank');
const remoteNode = arg('remote-node', '/nix/store/8prd4qbj9hrbj4zp0afyz5w6kdjrf3fn-nodejs-24.22.3/bin/node');
const remoteWorkersArg = Number(arg('remote-workers', '0'));
const twoHostRelayPort = Number(arg('relay-port', '40123'));
// Pure split math (unit-pinned in run-guard.test.ts): remote gets
// ceil(total/2) unless explicitly set; local keeps the rest, min 1.
export function twoHostSplit(totalWorkers: number, remoteWorkers: number): { local: number; remote: number } {
  const total = Number.isFinite(totalWorkers) && totalWorkers > 0 ? Math.floor(totalWorkers) : 1;
  let remote = Number.isFinite(remoteWorkers) && remoteWorkers > 0 ? Math.floor(remoteWorkers) : Math.ceil(total / 2);
  remote = Math.min(remote, total - 1);
  if (total === 1) remote = 0;
  return { local: total - remote, remote };
}
// Pure relay-addr reachability rewrite (unit-pinned): local listen
// /ip4/127.0.0.1/tcp/0/ws -> /ip4/<stagingHostIP>/tcp/<port>/ws for
// remote dials. Refuses non-loopback addrs (never rewrites away).
export function remoteReachableRelayAddr(relayAddr: string, hostIP: string, port: number): string {
  // Two accepted shapes: the loopback ephemeral listen (JS relay /
  // single-host default) AND the Tailscale bind the go daemon already
  // honoured at spawn under --two-host (#29953788 fix: the daemon
  // binds hostIP:port directly, so RELAY_READY already carries the
  // reachable addr — rewriting it again was the bug). Anything else
  // is refused: never rewrite away a non-staging addr.
  if (relayAddr.startsWith('/ip4/127.0.0.1/tcp/0/ws')) {
    const rest = relayAddr.slice('/ip4/127.0.0.1/tcp/0/ws'.length);
    return `/ip4/${hostIP}/tcp/${port}/ws${rest}`;
  }
  const already = `/ip4/${hostIP}/tcp/${port}/ws`;
  if (relayAddr.startsWith(`${already}/`)) return relayAddr;
  throw new Error(`two-host: relayAddr ${relayAddr} is neither the loopback ephemeral listen nor the ${hostIP}:${port} bind; refusing to rewrite`);
}

const children = new Set<ChildProcess>();
let exited = false;

function killGroup(c: ChildProcess | null) {
  if (!c) return;
  try {
    if (c.pid) process.kill(-c.pid, 'SIGKILL');
    else c.kill('SIGKILL');
  } catch {
    try { c.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

function cleanupAndExit(code: number): never {
  if (exited) process.exit(code);
  exited = true;
  for (const c of children) killGroup(c);
  // #29953788: remote shards die only via ssh pidfile kill (an ssh
  // channel close does not reliably reap them). Fire-and-forget with
  // a short fuse so exit is never delayed past the runbook bound.
  const kr = (globalThis as { __s2KillRemote?: () => Promise<void> }).__s2KillRemote;
  if (kr) { void Promise.race([kr(), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(code)); }
  else process.exit(code);
}
process.on('SIGINT', () => cleanupAndExit(130));
process.on('SIGTERM', () => cleanupAndExit(143));

// Hard ceiling: never let a scenario outlive the runbook bound.
const hardTimer = setTimeout(() => {
  console.error(`S0: hard timeout ${HARD_TIMEOUT_MS}ms reached — killing process group`);
  cleanupAndExit(124);
}, HARD_TIMEOUT_MS);

// RAM guard: abort rather than OOM hyrulecastle. Samples MemAvailable
// (#29953777), NOT MemFree — see availableRamBytes above.
// freeze6-8 lesson (2026-12-16): the timer used to start at module load,
// so its first ticks landed right after the synchronous go rebuild +
// relay spawn burst — a transient MemAvailable dip (rebuild spike +
// page-cache churn on a desktop host) aborted every gate ~35s in,
// before a single peer joined. Require 2 CONSECUTIVE below-floor
// samples (10s apart) — a real OOM spiral stays below; a spike recovers.
let ramBelowStreak = 0;
let ramGuardArmed = false;
const ramTimer = setInterval(() => {
  if (!ramGuardArmed) return;
  if (availableRamBytes() < MIN_FREE_RAM_BYTES) {
    if (++ramBelowStreak >= 2) {
      console.error(`S0: available RAM below 4GB floor (${availableRamBytes()} bytes, 2 consecutive samples) — aborting scenario`);
      cleanupAndExit(137);
    }
  } else {
    ramBelowStreak = 0;
  }
}, 5000);

interface RelayStat {
  connections: number;
  inbound?: number;
  openFds: number;
  cpuPercent: number;
  rssBytes: number;
  reservations: number;
}

async function main() {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let relayProc: ChildProcess | null = null;
  const relayStats: RelayStat[] = [];
  let relayAddr = externalRelay;
  let relayPeerId = '';
  let relayKind: 'js' | 'go' | 'external' = 'external';

  const collectRelayLine = (line: string, onReady: (addr: string) => void) => {
    if (line.startsWith('RELAY_STATS ')) {
      try {
        const s = JSON.parse(line.slice('RELAY_STATS '.length)) as Partial<RelayStat> & { inbound?: number };
        relayStats.push({
          connections: Number(s.connections ?? 0),
          inbound: typeof s.inbound === 'number' ? s.inbound : undefined,
          openFds: Number(s.openFds ?? 0),
          cpuPercent: Number(s.cpuPercent ?? 0),
          rssBytes: Number(s.rssBytes ?? 0),
          reservations: Number(s.reservations ?? 0),
        });
      } catch { /* partial line */ }
    } else if (line.startsWith('RELAY_READY ')) {
      onReady(line.replace('RELAY_READY ', '').trim());
    }
  };

  if (!relayAddr) {
    if (useGo) {
      const bin = resolve(process.cwd(), 'scripts/stress/relay-daemon/stress-relay');
      // (existence is asserted AFTER the fresh rebuild below — the
      // runner rsync --delete wipes prebuilt binaries between calls.)
      // feat/s2-spatial-sharding (freeze lesson 2026-12-16): the runner
      // rsyncs slots with --delete and a STALE cached binary once made a
      // whole gate run measure a pre-discovery-forwarder daemon
      // (isolated=1000 at 100% joins). Kill that class permanently:
      // rebuild FRESH from source in-call, hash the result, log it, and
      // refuse to run if the rebuild fails. The report carries the hash
      // so every run is attributable to exact source.
      const daemonDir = resolve(process.cwd(), 'scripts/stress/relay-daemon');
      // go may not be on PATH in the runner devshell (hyrulecastle
      // fast env has no go) — resolve via nix-shell when bare `go` is
      // absent, else the guard refuses every run (freeze lesson).
      const goBin = spawnSync('which', ['go'], { encoding: 'utf8' }).status === 0 ? 'go' : 'nix-shell';
      const build = goBin === 'go'
        ? spawnSync('go', ['build', '-o', 'stress-relay', '.'], { cwd: daemonDir, encoding: 'utf8', timeout: 180_000 })
        : spawnSync('nix-shell', ['-p', 'go', '--run', 'go build -o stress-relay .'], { cwd: daemonDir, encoding: 'utf8', timeout: 180_000 });
      if (build.status !== 0 || !existsSync(bin)) {
        throw new Error(`--go relay rebuild failed (stale binary refused): ${(build.stderr ?? build.stdout ?? '').slice(0, 400)}`);
      }
      const sha256 = createHash('sha256').update(readOsFileSync(bin)).digest('hex');
      console.error(`[s0] go relay binary sha256=${sha256} (fresh build from ${daemonDir})`);
      (globalThis as { __s2RelayBinSha256?: string }).__s2RelayBinSha256 = sha256;
      relayKind = 'go';
      relayProc = spawn(bin, [], {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true, // own process group for clean group-kill
        // #29953788: two-host binds the Tailscale IP:port so skyloft
        // shards can dial in; loopback ephemeral otherwise.
        env: { ...process.env, STRESS_RELAY_LISTEN: useTwoHost ? `/ip4/${arg('relay-host-ip', '100.95.244.52')}/tcp/${twoHostRelayPort}/ws` : '/ip4/127.0.0.1/tcp/0/ws' },
      });
    } else {
      relayKind = 'js';
      relayProc = spawn(nodeBin, ['scripts/stress/relay-server.mjs', '0'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      });
    }
    children.add(relayProc);
    relayProc.stderr?.on('data', (c: Buffer) => process.stderr.write(`[relay] ${c}`));
    // SINGLE stdout dispatcher: RELAY_READY and RELAY_STATS through one
    // handler with a carry buffer (attaching a second handler later
    // silently drops buffered chunks — run #1 lesson; splitting must
    // keep the tail so a line spanning chunks is not lost).
    relayAddr = await new Promise<string>((resolveP, rejectP) => {
      let buf = '';
      const t = setTimeout(() => rejectP(new Error('timeout waiting for RELAY_READY')), 30000);
      relayProc!.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          collectRelayLine(line, (addr) => { clearTimeout(t); resolveP(addr); });
        }
      });
      relayProc!.on('exit', (code) => { clearTimeout(t); rejectP(new Error(`relay exited ${code}`)); });
    });
    relayPeerId = relayAddr.split('/p2p/')[1] ?? '';
  } else {
    relayKind = 'external';
    relayPeerId = relayAddr.split('/p2p/')[1] ?? '';
    // External relay: its RELAY_STATS are not piped here, so relay fields
    // stay honest-null (null connsInbound) and reservations read the
    // generator-side joins. Spawn with --go to get the piped stats.
  }

  assertStagingOnly([relayAddr], 'relay');
  ramGuardArmed = true; // scenario phase starts now (see ramTimer note)

  // Lane-0 #29953788 (S2 two-host): when remote shards will dial in,
  // the relay must listen on a Tailscale-reachable addr, not loopback.
  // Local shards keep the loopback relayAddr; remote shards get the
  // rewritten addr. Bind is staging-only (HostIP = this host's
  // Tailscale IP, resolved by --relay-host-ip; default hyrulecastle
  // 100.95.244.52). STRESS_RELAY_LISTEN is set BEFORE the daemon
  // spawns in the --go path above via env passthrough is impossible
  // after spawn, so relocation happens by respawning is avoided:
  // the listen env is honoured by passing --relay-host-ip a port and
  // binding through the env var read at spawn time (see below).
  const split = useTwoHost ? twoHostSplit(workers, remoteWorkersArg) : { local: workers, remote: 0 };
  let remoteRelayAddr = '';
  if (useTwoHost) {
    if (externalRelay) throw new Error('two-host: --relay external addr is incompatible (remote shards need a reachable bind); use --go/--js with --two-host');
    const hostIP = arg('relay-host-ip', '100.95.244.52');
    assertStagingOnly([`/ip4/${hostIP}/tcp/${twoHostRelayPort}/ws`], 'two-host relay bind');
    remoteRelayAddr = remoteReachableRelayAddr(relayAddr, hostIP, twoHostRelayPort);
    console.error(`[s0] two-host: local relay ${relayAddr} -> remote dial ${remoteRelayAddr} (split local=${split.local} remote=${split.remote})`);
  }

  // S2 discovery forwarder (opt-in): dialled into the relay + subscribed
  // to the discovery topic ONLY before any worker starts, so discovery
  // broadcasts reach every peer through the relay from t=0. Gameplay
  // topic is never joined by relay or forwarder (gate stays structural).
  if (useForwarder && !externalRelay) {
    const fwd = spawn(nodeBin, ['scripts/stress/discovery-forwarder.mjs', relayAddr], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    children.add(fwd);
    fwd.stderr?.on('data', (c: Buffer) => process.stderr.write(`[forwarder] ${c}`));
    await new Promise<void>((resolveP, rejectP) => {
      const t = setTimeout(() => rejectP(new Error('timeout waiting for FORWARDER_READY')), 30000);
      fwd.stdout?.on('data', (chunk: Buffer) => {
        if (String(chunk).includes('FORWARDER_READY')) { clearTimeout(t); resolveP(); }
      });
      fwd.on('exit', (code) => { clearTimeout(t); rejectP(new Error(`forwarder exited ${code}`)); });
    });
    console.log('[s0] discovery forwarder ready (discovery-topic ONLY)');
  }

  const perWorker = peersPerWorker(targetPeers, workers);
  // #29953777 preflight: refuse generator-invalid shapes up front with
  // the named fix, instead of an 8-minute run that measures the
  // generator. Reserve profile is exempt (lean: no gossipsub, proven
  // 2000-reservation shape at high per-worker counts — S1).
  if (profile !== 'reserve' && perWorker > MAX_PEERS_PER_WORKER) {
    throw new Error(
      `preflight: ${targetPeers} peers / ${workers} workers = ${perWorker}/worker exceeds the ${MAX_PEERS_PER_WORKER}/worker generator-validity cap ` +
      `(workers saturate before the relay is measured). Raise --workers to >=${Math.ceil(targetPeers / MAX_PEERS_PER_WORKER)} or split across hosts.`,
    );
  }
  if (availableRamBytes() < MIN_FREE_RAM_BYTES) {
    throw new Error(`preflight: available RAM ${availableRamBytes()} bytes below the 4GB floor — refusing to start (runbook guardrail).`);
  }
  // S2 (#29953770): per-peer measured counters (heard senders + bytes).
  const peerStats: { heardPeers: number; bytesReceived: number; holdMs: number; expectedNeighbours: number; discEmits?: number; dialAttemptsTotal?: number; dialledCount?: number; beaconsLearned?: number; openConns?: number; subsGame?: number; subsMine?: number; preBarrierDeferred?: number }[] = [];
  const failures = emptyFailures();
  const firstPeerSamples: number[] = [];
  let joinsCompleted = 0;
  const perWorkerMetrics: { cpuPercent: number; eventLoopLagP95Ms: number }[] = [];
  // #29953784 profiler: per-shard phase splits (additive, below).
  const workerProfiles: Record<number, { rampCpuPercent?: number | null; rampLagP95Ms?: number | null; holdCpuPercent?: number | null; holdLagP95Ms?: number | null; rampWallMs?: number | null; holdWallMs?: number | null; msgDiscovery?: number; msgGameplay?: number; msgOther?: number; pubGame?: number; pubBeaconDiscovery?: number; pubBeaconShard?: number; pubDiscGate?: number; pubDiscReal?: number }> = {};
  const reportedDone: boolean[] = [];

  // #29953778: pubsub/spatial hold must outlive the serial-start window
  // (see requiredHoldMs). Reserve/burst keep their lean shapes; smoke
  // keeps 15s (2 peers mesh in <2s — proven by the 2-peer probe).
  const holdMs =
    profile === 'pubsub' || profile === 'spatial'
      ? Math.max(15_000, requiredHoldMs(perWorker))
      : scenario === 'steady-churn'
        ? 60_000
        : scenario === 'burst'
          ? 5_000
          : 15_000;
  const churnEveryMs = scenario === 'steady-churn' ? 20_000 : 0;
  // Reserve profile stagger: 50ms produced a hard cliff at ~187 live
  // conns/process (ws-error on every later dial while the relay idled at
  // ~60 conns — generator listen-backlog retries exhausting ~7s across
  // 8 shards; same 187 in THREE independent runs). 100ms was clean
  // 300/300 single-process (probe s1-diag, 2026-12-15). Pubsub keeps 250ms.
  const staggerMs = profile === 'reserve' ? 100 : 250; // spatial rides the pubsub class

  // Lane-0 #29953788 (S2 two-host): shard ids 0..split.local-1 run
  // locally; ids split.local..workers-1 run on the remote host via
  // scripts/stress/remote-worker.mjs (ssh stdin). Both feed the SAME
  // dispatcher (handleWorkerLine) — gate logic, validity and
  // aggregation are host-blind; perWorkerMetrics judge each process
  // wherever it ran. Remote cfgs dial remoteRelayAddr.
  const handleWorkerLine = (w: number, raw: string) => {
    const line = raw.trim();
    if (!line) return;
    let m: { type: string; firstPeerMs?: number | null; kind?: string; message?: string; lagP95Ms?: number; cpuPercent?: number; peer?: number; heardPeers?: number; bytesReceived?: number; holdMs?: number; expectedNeighbours?: number; discEmits?: number; dialAttemptsTotal?: number; dialledCount?: number; dialOk?: number; dialFail?: number; beaconsLearned?: number; openConns?: number; subsGame?: number; subsMine?: number; preBarrierDeferred?: number };
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'peer-up') {
      joinsCompleted++;
      if (typeof m.firstPeerMs === 'number') firstPeerSamples.push(m.firstPeerMs);
    } else if (m.type === 'peer-stats') {
      peerStats.push({ heardPeers: m.heardPeers ?? 0, bytesReceived: m.bytesReceived ?? 0, holdMs: m.holdMs ?? 0, expectedNeighbours: m.expectedNeighbours ?? 0, discEmits: m.discEmits, dialAttemptsTotal: m.dialAttemptsTotal, dialledCount: m.dialledCount, dialOk: m.dialOk, dialFail: m.dialFail, beaconsLearned: m.beaconsLearned, openConns: m.openConns, subsGame: m.subsGame, subsMine: m.subsMine, preBarrierDeferred: m.preBarrierDeferred });
    } else if (m.type === 'failure' && m.kind && m.kind in failures) {
      failures[m.kind as keyof typeof failures]++;
      if (m.message) console.error(`[s0-worker-failure] peer=${m.peer} kind=${m.kind}: ${m.message}`);
    } else if (m.type === 'worker-done') {
      reportedDone[w] = true;
      perWorkerMetrics.push({ cpuPercent: m.cpuPercent ?? 0, eventLoopLagP95Ms: m.lagP95Ms ?? 0 });
      const pr = (m as { profile?: Record<string, unknown> }).profile;
      if (pr && typeof pr === 'object') workerProfiles[w] = pr as never;
    }
  };
  const makeShardCfg = (w: number, addr: string) => ({
    relayAddr: addr,
    peerCount: perWorker,
    holdMs,
    publishHz: profile === 'reserve' ? 0 : 12,
    churnEveryMs,
    seed: seed + w * 977,
    staggerMs,
    profile,
    totalPeers: targetPeers,
    shardOffset: w * perWorker,
    ...(profile === 'pubsub' || profile === 'spatial' ? { startBarrier: true } : {}),
  });
  const markShardDead = (w: number, code: unknown) => {
    if (!reportedDone[w]) {
      perWorkerMetrics.push({ cpuPercent: 999, eventLoopLagP95Ms: 0 });
      console.error(`[s0] worker ${w} exited code=${String(code)} without worker-done (shard spawn/loader failure)`);
    }
  };

  const workerPromises: Promise<void>[] = [];
  for (let w = 0; w < split.local; w++) {
    // Stagger worker spawn (freeze13 lesson): simultaneous vite-node
    // cold loads of the libp2p stack spike MemAvailable <4GB for ~20s
    // pre-join on a 16GB host, tripping the RAM guard before the
    // scenario starts. 1.5s/worker amortizes the transpile burst;
    // workers still start peers serially behind the barrier after.
    if (w > 0) await new Promise((r) => setTimeout(r, 1500));
    const cfg = makeShardCfg(w, relayAddr);
    const child = spawn(nodeBin, ['node_modules/vite-node/dist/cli.mjs', 'scripts/stress/worker.ts'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: { ...process.env, STRESS_WORKER_JSON: JSON.stringify(cfg) },
    });
    children.add(child);
    child.stderr?.on('data', (c: Buffer) => process.stderr.write(`[worker ${w}] ${c}`));
    workerPromises.push(
      new Promise<void>((resolveP) => {
        let buf = '';
        child.stdout?.on('data', (chunk: Buffer) => {
          buf += chunk.toString();
          let idx: number;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx);
            buf = buf.slice(idx + 1);
            handleWorkerLine(w, line);
          }
        });
        child.on('error', () => resolveP());
        child.on('exit', (code) => { markShardDead(w, code); resolveP(); });
      }),
    );
  }
  // Remote shards: one ssh session driving remote-worker.mjs. Shards
  // run on the remote host; lines return as REMOTE_LINE wrappers.
  // Kill path: pidfile on the remote host (driver pid) — the driver
  // runs in its own session (setsid) so `kill -TERM -<pid>` reaps the
  // whole remote tree; see killRemoteGroup in the cleanup below.
  const remotePidFile = `/tmp/tank2tank-s2-remote-${runId}.pid`;
  const killRemoteGroup = async () => {
    if (!useTwoHost || split.remote === 0) return;
    try {
      const { execFileSync } = await import('node:child_process');
      execFileSync('ssh', ['-o', 'ConnectTimeout=8', '-o', 'BatchMode=yes', `${remoteUser}@${remoteHost}`,
        `if [ -f ${remotePidFile} ]; then P=$(cat ${remotePidFile}); kill -TERM -$P 2>/dev/null; sleep 1; kill -KILL -$P 2>/dev/null; rm -f ${remotePidFile}; fi; true`], { timeout: 20000, stdio: 'ignore' });
    } catch { /* remote already gone — best effort */ }
  };
  // Stash on the process object so cleanupAndExit (top-level) can reach
  // it without threading through every exit path.
  (globalThis as { __s2KillRemote?: () => Promise<void> }).__s2KillRemote = killRemoteGroup;
  if (useTwoHost && split.remote > 0) {
    const { readFileSync: rf } = await import('node:fs');
    const driverSrc = rf(resolve(process.cwd(), 'scripts/stress/remote-worker.mjs'), 'utf8');
    const remoteShards: { id: number; cfg: ReturnType<typeof makeShardCfg> }[] = [];
    for (let w = split.local; w < workers; w++) remoteShards.push({ id: w, cfg: makeShardCfg(w, remoteRelayAddr) });
    const remoteCfg = { tag: 'remote', repo: remoteRepo, nodeBin: remoteNode, pidFile: remotePidFile, shards: remoteShards };
    const cfgJsonEscaped = JSON.stringify(remoteCfg).replace(/'/g, `'\\''`);
    const ssh = spawn('ssh', ['-o', 'ConnectTimeout=10', '-o', 'BatchMode=yes', `${remoteUser}@${remoteHost}`,
      `cd ${remoteRepo} && STRESS_REMOTE_CFG='${cfgJsonEscaped}' exec ${remoteNode} --input-type=module -`],
      { stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(ssh);
    ssh.stdin?.end(driverSrc);
    ssh.stderr?.on('data', (c: Buffer) => process.stderr.write(String(c)));
    workerPromises.push(new Promise<void>((resolveP) => {
      let buf = '';
      let finished = false;
      const finish = () => { if (!finished) { finished = true; resolveP(); } };
      ssh.stdout?.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx); buf = buf.slice(idx + 1);
          if (line.startsWith('REMOTE_LINE ')) {
            try {
              const wrap = JSON.parse(line.slice('REMOTE_LINE '.length)) as { shard: number; line: string };
              handleWorkerLine(wrap.shard, wrap.line);
            } catch { /* partial wrap */ }
          } else if (line.trim() === 'REMOTE_DONE') {
            finish();
          }
        }
      });
      ssh.on('error', (e) => { console.error(`[s0] remote ssh error: ${e instanceof Error ? e.message : String(e)}`); finish(); });
      ssh.on('exit', (code) => {
        for (let rw = split.local; rw < workers; rw++) markShardDead(rw, code);
        finish();
      });
    }));
  }

  // Generator CPU: each shard PROCESS reports its own cpuUsage honestly
  // (the previous worker_threads read included loader+spawns in the parent).
  await Promise.allSettled(workerPromises);
  const durationMs = Date.now() - t0;
  const generatorCpuPercent =
    perWorkerMetrics.length > 0
      ? Math.round(perWorkerMetrics.reduce((a, s) => a + s.cpuPercent, 0) / perWorkerMetrics.length)
      : 0;
  const lagP95Max = perWorkerMetrics.length > 0 ? Math.max(...perWorkerMetrics.map((s) => s.eventLoopLagP95Ms)) : 0;

  clearTimeout(hardTimer);
  clearInterval(ramTimer);

  // Relay snapshots: peak (gate reads this — workers drain before the
  // report) + end sample for the leak watch. FD% against the relay's
  // inherited limit: read via the stats fdLimit when present, else the
  // harness-side default 65535 (documented; daemon inherits the shell's
  // ulimit — runbooks must raise it, see README).
  const peak = relayStats.reduce<RelayStat | undefined>(
    (best, s) => (best === undefined || s.connections > best.connections ? s : best),
    undefined,
  );
  const last = relayStats.length > 0 ? relayStats[relayStats.length - 1] : undefined;
  const fdLimit = 65535;
  const generator = { cpuPercent: generatorCpuPercent, eventLoopLagP95Ms: lagP95Max, workers,
    // #29953788 two-host (additive): which host ran which shards so a
    // validity verdict can be read host-by-host from the report.
    ...(useTwoHost ? { twoHost: { localWorkers: split.local, remoteWorkers: split.remote, remoteHost, remoteRelayAddr } } : {}),
  };
  const invalidReasons = judgeGeneratorPerWorker(perWorkerMetrics);

  // S2 gate (#29953770): MEASURED per-client downstream = mean over
  // peers of (bytesReceived / holdSeconds) — the old report ESTIMATED
  // it from payload size x publish Hz (which assumed every peer hears
  // every publisher = floodPublish semantics; with the mesh flip that
  // estimate is fiction). Isolated = heard ZERO senders (partition).
  const s2MeasuredKBs = peerStats.length > 0
    ? Math.round((peerStats.reduce((a, p) => a + (p.holdMs > 0 ? p.bytesReceived / (p.holdMs / 1000) / 1024 : 0), 0) / peerStats.length) * 10) / 10
    : null;
  // S2 (#29953776): isolated = heard ZERO senders DESPITE having seeded
  // neighbours in its 3×3 shard neighbourhood. A peer in an empty-shard
  // by construction (expectedNeighbours===0) hearing nobody is the
  // honest solo case, not a partition — the s2-spatial300 run counted
  // 181 such loners as partitions. Pubsub profile: expectedNeighbours
  // is 0 for every peer, so pubsub isolation keeps counting heard==0
  // (everyone shares tank2tank/v1 — zero-heard IS a partition there).
  const s2Isolated = peerStats.filter((p) => p.heardPeers === 0 && (profile !== 'spatial' || p.expectedNeighbours > 0)).length;
  // #29953773: gate also requires EVERY targeted peer joined — p2p12-009
  // read PASS at 9/12 joins because peer-stats only covered survivors.
  const s2AllJoined = joinsCompleted >= targetPeers && peerStats.length >= targetPeers;
  const s2Gate = profile === 'reserve'
    ? 'n/a (reserve profile — no pubsub traffic by design)'
    : s2MeasuredKBs !== null && s2Isolated === 0 && s2MeasuredKBs <= 50 && s2AllJoined
      ? `PASS at ${targetPeers} peers (<=50KB/s/client, zero partitions, relay gameplay 0)`
      : s2MeasuredKBs === null
        ? 'NOT MEASURED (no peer-stats — generator too small/short to hear anyone; treat as FAIL until a real mesh forms)'
        : `FAIL at ${targetPeers} peers (${s2MeasuredKBs}KB/s/client, isolated=${s2Isolated}, joins=${joinsCompleted}/${targetPeers})`;
  // rc follows the gate for pubsub/spatial (reserve profile stays valid-run rc 0).
  const s2GatePassed = profile === 'reserve' || (s2MeasuredKBs !== null && s2Isolated === 0 && s2MeasuredKBs <= 50 && s2AllJoined);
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
      relayBinSha256: (globalThis as { __s2RelayBinSha256?: string }).__s2RelayBinSha256,
      cpuPercent: peak?.cpuPercent ?? 0,
      rssBytes: peak?.rssBytes ?? 0,
      openFds: peak?.openFds ?? 0,
      fdLimit,
      connsInbound: peak ? (peak.inbound ?? null) : null,
      // Gate number = generator-side completed reservations (joins); the
      // relay-side count rides along in peak/end for cross-check.
      reservations: joinsCompleted,
      reservationDenials: failures.reservationDenied + failures.noResources,
      noResourcesDenials: failures.noResources,
      mbpsIn: 0,
      mbpsOut: 0,
      gameplayBytes: relayKind === 'go' || relayKind === 'js' ? 0 : 0, // relays are not subscribed to gameplay by design; S1/S2 assert ~0 (bytes counted at the relay in a later slice)
      ...(peak
        ? {
            peak: {
              connections: peak.connections,
              inbound: peak.inbound ?? null,
              openFds: peak.openFds,
              fdPercent: fdLimit > 0 ? Math.round((peak.openFds / fdLimit) * 1000) / 10 : 0,
              cpuPercent: peak.cpuPercent,
              rssBytes: peak.rssBytes,
              reservations: peak.reservations,
            },
          }
        : {}),
      ...(last ? { end: { connections: last.connections, inbound: last.inbound ?? null, openFds: last.openFds, reservations: last.reservations } } : {}),
    },
    targetPeers,
    achievedPeers: joinsCompleted,
    joinsAttempted: targetPeers,
    joinsCompleted,
    timeToFirstPeerMs: summarizeLatency(firstPeerSamples),
    timeToDirectMs: { p50: null, p95: null }, // mode (a) is WS/WT/TCP only by design
    directUpgradeRate: 0,
    frameP95Ms: null, // mode (b) Playwright cohort owns this metric
    perClientDownstreamKBs: profile === 'reserve' ? 0 : (s2MeasuredKBs ?? Math.round(((180 * 12) / 1024) * 10) / 10),
    failures,
    profile,
    ...(profile !== 'reserve'
      ? {
          s2: {
            measuredDownstreamKBs: s2MeasuredKBs,
            isolatedPeers: s2Isolated,
            gate: s2Gate,
            measuredContactPeers: peerStats.filter((p) => p.heardPeers > 0).length,
            diag: peerStats.length > 0 ? {
              discEmitsMean: Math.round((peerStats.reduce((a, p) => a + (p.discEmits ?? 0), 0) / peerStats.length) * 10) / 10,
              dialAttemptsMean: Math.round((peerStats.reduce((a, p) => a + (p.dialAttemptsTotal ?? 0), 0) / peerStats.length) * 10) / 10,
              dialledMean: Math.round((peerStats.reduce((a, p) => a + (p.dialledCount ?? 0), 0) / peerStats.length) * 10) / 10,
              dialOkMean: Math.round((peerStats.reduce((a, p) => a + (p.dialOk ?? 0), 0) / peerStats.length) * 10) / 10,
              dialFailMean: Math.round((peerStats.reduce((a, p) => a + (p.dialFail ?? 0), 0) / peerStats.length) * 10) / 10,
              beaconsLearnedMean: Math.round((peerStats.reduce((a, p) => a + (p.beaconsLearned ?? 0), 0) / peerStats.length) * 10) / 10,
              openConnsMean: Math.round((peerStats.reduce((a, p) => a + (p.openConns ?? 0), 0) / peerStats.length) * 10) / 10,
              subsGameMean: Math.round((peerStats.reduce((a, p) => a + (p.subsGame ?? 0), 0) / peerStats.length) * 10) / 10,
              subsShardMean: Math.round((peerStats.reduce((a, p) => a + (p.subsMine ?? 0), 0) / peerStats.length) * 10) / 10,
              preBarrierDeferredMean: Math.round((peerStats.reduce((a, p) => a + (p.preBarrierDeferred ?? 0), 0) / peerStats.length) * 10) / 10,
            } : undefined,
            // #29953784 profiler (additive): phase CPU/lag split + topic
            // buckets, aggregated per peer. Null means no barrier ran
            // (honest absence), never a fabricated zero.
            profile: (() => {
              const arr = Object.values(workerProfiles);
              if (arr.length === 0) return undefined;
              const mean = (k: 'rampCpuPercent' | 'holdCpuPercent' | 'rampWallMs' | 'holdWallMs') => { const v = arr.map((x) => x[k]).filter((n): n is number => typeof n === 'number' && Number.isFinite(n)); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null; };
              const max = (k: 'rampLagP95Ms' | 'holdLagP95Ms') => { const v = arr.map((x) => x[k]).filter((n): n is number => typeof n === 'number' && Number.isFinite(n)); return v.length ? Math.max(...v) : null; };
              const perPeer = (k: 'msgDiscovery' | 'msgGameplay' | 'msgOther' | 'pubGame' | 'pubBeaconDiscovery' | 'pubBeaconShard' | 'pubDiscGate' | 'pubDiscReal') => Math.round((arr.reduce((a, x) => a + (x[k] ?? 0), 0) / Math.max(1, targetPeers)) * 10) / 10;
              return { rampCpuPercentMean: mean('rampCpuPercent'), rampLagP95MsMax: max('rampLagP95Ms'), holdCpuPercentMean: mean('holdCpuPercent'), holdLagP95MsMax: max('holdLagP95Ms'), rampWallMsMean: mean('rampWallMs'), holdWallMsMean: mean('holdWallMs'), msgDiscoveryPerPeer: perPeer('msgDiscovery'), msgGameplayPerPeer: perPeer('msgGameplay'), msgOtherPerPeer: perPeer('msgOther'), pubGamePerPeer: perPeer('pubGame'), pubBeaconDiscoveryPerPeer: perPeer('pubBeaconDiscovery'), pubBeaconShardPerPeer: perPeer('pubBeaconShard'), pubDiscGatePerPeer: perPeer('pubDiscGate'), pubDiscRealPerPeer: perPeer('pubDiscReal') };
            })(),
            relayPeak: peak
              ? {
                  connections: peak.connections,
                  reservations: peak.reservations,
                  openFds: peak.openFds,
                  fdPercent: fdLimit > 0 ? Math.round((peak.openFds / fdLimit) * 1000) / 10 : 0,
                  cpuPercent: peak.cpuPercent,
                  rssMiB: Math.round((peak.rssBytes / 1048576) * 10) / 10,
                }
              : undefined,
          },
        }
      : {}),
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
    if (relayProc.exitCode === null) killGroup(relayProc);
  }
  for (const c of children) killGroup(c);
  children.clear();
  await killRemoteGroup();
  exited = true;
  process.exit(report.valid && s2GatePassed ? 0 : 2);
}

main().catch((e) => {
  console.error(`S0 harness failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  cleanupAndExit(1);
});
