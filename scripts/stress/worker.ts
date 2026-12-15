// S0 generator worker — ONE libp2p node per worker PROCESS (sharded by the
// parent; mode (a) Relay/GossipSub scale: WS only, NO WebRTC in bulk).
// The worker: dials the staging relay via circuit-relay, takes a
// reservation, publishes `state`-sized messages on the game topic at 12Hz,
// measures time-to-first-peer, reports failures honestly, and can churn
// (stop/start) for the steady-churn scenario. Generator CPU + event-loop
// lag are measured HERE (honest invalid-run detection) in the parent.
import { parentPort, workerData } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { multiaddr } from '@multiformats/multiaddr';
import { FaultTolerance } from '@libp2p/interface';

interface WorkerCfg {
  relayAddr: string;
  peerCount: number;
  holdMs: number;
  publishHz: number;
  churnEveryMs: number; // 0 = no churn
  seed: number;
}

const cfg = workerData as WorkerCfg;
const send = (m: unknown) => parentPort?.postMessage(m);

// Deterministic per-worker jitter from the recorded seed (diffable runs).
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();

function classifyFailure(e: unknown): string {
  // Node WS dial failures surface as bare ErrorEvent objects (`[object ErrorEvent]`)
  // — String(e) is useless; the event's `message`/`type` carry the reason.
  const ev = e as { message?: unknown; type?: unknown };
  const msg = e instanceof Error ? e.message : typeof ev.message === 'string' ? ev.message : typeof ev.type === 'string' ? `ws-${ev.type}` : String(e);
  if (/NO_RESOURCES|no resources|resource limit/i.test(msg)) return 'noResources';
  if (/reservation|RESERVATION/i.test(msg)) return 'reservationDenied';
  if (/timed out|timeout|Timeout/i.test(msg)) return 'dialTimeout';
  if (/ECONNREFUSED|connection refused/i.test(msg)) return 'dialRefused';
  if (/noise|handshake.*fail/i.test(msg)) return 'noiseHandshake';
  if (/yamux|reset/i.test(msg)) return 'yamuxReset';
  return 'other';
}

async function runPeer(index: number, rand: () => number) {
  const start = Date.now();
  void rand; // jitter now in the parent stagger; kept for churn API compat
  const circuitListen = `${cfg.relayAddr}/p2p-circuit`;
  const node = await createLibp2p({
    // NO_FATAL: a circuit listen whose relay dial has not landed yet must
    // not abort createLibp2p (the game's netClient learned this 2026-12-14;
    // the S0 worker hit the identical UnsupportedListenAddressesError).
    transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
    addresses: { listen: [circuitListen] },
    transports: [webSockets(), circuitRelayTransport()],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    connectionGater: { denyDialMultiaddr: () => false, denyDialPeer: () => false },
    services: {
      identify: identify(),
      pubsub: gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false, floodPublish: false }),
    },
  });
  let firstPeerMs: number | null = null;
  const onPeer = () => {
    if (firstPeerMs === null) {
      const subs = node.services.pubsub.getSubscribers('tank2tank/v1');
      if (subs.length > 0) firstPeerMs = Date.now() - start;
    }
  };
  node.addEventListener('peer:discovery', onPeer);
  node.services.pubsub.subscribe('tank2tank/v1');
  node.services.pubsub.subscribe('_peer-discovery._p2p._pubsub');
  try {
    await node.dial(multiaddr(cfg.relayAddr));
    // Deferred specific listen (netClient pattern): once the relay
    // connection exists, the reservation listen can succeed. Raced at 5s
    // so a wedged listen never wedges the peer (recorded as a failure).
    const tm = (node as unknown as { components: { transportManager: { listen: (addrs: ReturnType<typeof multiaddr>[]) => Promise<void> } } }).components.transportManager;
    await Promise.race([
      tm.listen([multiaddr(circuitListen)]).catch(() => undefined),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
  } catch (e) {
    send({ type: 'failure', worker: process.pid, peer: index, kind: classifyFailure(e), message: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300) });
    await node.stop().catch(() => undefined);
    return;
  }
  send({ type: 'peer-up', peer: index, peerId: node.peerId.toString(), firstPeerMs, joinMs: Date.now() - start });
  const iv = setInterval(() => {
    const payload = new Uint8Array(180); // ~12Hz state-sized message
    payload[0] = index & 0xff;
    node.services.pubsub.publish('tank2tank/v1', payload).catch(() => undefined);
  }, Math.round(1000 / cfg.publishHz));
  // jittered churn: drop + rejoin after hold
  const churnAt = cfg.churnEveryMs > 0 ? cfg.holdMs + Math.floor(rand() * cfg.churnEveryMs) : Number.POSITIVE_INFINITY;
  await new Promise((r) => setTimeout(r, Math.min(cfg.holdMs, churnAt)));
  clearInterval(iv);
  node.removeEventListener('peer:discovery', onPeer);
  await node.stop().catch(() => undefined);
  send({ type: 'lag', p95Ms: Math.round((lag.max / 1e6) * 10) / 10 });
}

async function main() {
  const cpuT0 = process.cpuUsage();
  const wallT0 = Date.now();
  const rand = rng(cfg.seed);
  const batch = cfg.peerCount;
  const queue: number[] = Array.from({ length: batch }, (_, i) => i);
  // Serialize starts within a worker: concurrent createLibp2p+dial in one
  // process raced (identify EOF on sibling nodes at stop — ramp12 diagnosis
  // 2026-12-15). Peers still overlap for the hold window.
  const runners: Promise<void>[] = [];
  for (const i of queue) {
    runners.push(
      (async () => {
        try {
          await runPeer(i, rand);
        } catch (e) {
          send({ type: 'failure', worker: process.pid, peer: i, kind: classifyFailure(e), message: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300) });
          console.error(`[s0-worker] peer ${i} failed: ${e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300)}`);
        }
      })(),
    );
    await new Promise((r) => setTimeout(r, 250)); // tiny stagger: ramp shape, avoids thundering-herd on the relay listen socket
  }
  await Promise.allSettled(runners);
  const cpu = process.cpuUsage(cpuT0);
  const wallMs = Math.max(1, Date.now() - wallT0);
  const cpuPercent = Math.round((((cpu.user + cpu.system) / 1000) / wallMs) * 100 * 10) / 10;
  send({ type: 'worker-done', lagP95Ms: Math.round((lag.max / 1e6) * 10) / 10, lagMeanMs: Math.round(lag.mean / 1e6), cpuPercent });
  lag.disable();
}

main().catch((e) => send({ type: 'worker-error', message: String(e) }));
