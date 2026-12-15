// S0 generator worker — ONE generator PROCESS per shard (parent spawns
// `node --import tsx worker.ts`; process-per-shard replaced worker_threads
// 2026-12-15 #29953769: worker_threads share one OS thread pool + heap and
// saturated ~170 nodes/process at 90% CPU each on the ramp2000 run, so the
// relay ceiling was never measured). Mode (a) Relay/GossipSub scale: WS
// only, NO WebRTC in bulk. Config arrives via STRESS_WORKER_JSON; events
// leave as JSON lines on stdout (one dispatcher in the parent).
//
// Profiles:
//   pubsub  — gossipsub + 12Hz state-sized publish (full mode (a)).
//   reserve — reservation-only lean profile (no gossipsub service at all):
//             dial the relay, take the circuit reservation, hold. Isolates
//             the S1 2000-reservation gate from pubsub fan-out (S2 owns
//             that); the earlier ramp2000 conflated both and died in the
//             JS generator before either was measured cleanly.
//
// CPU + event-loop lag are measured HERE (own cpuUsage; lag via
// monitorEventLoopDelay) — the parent judges per-process validity.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { tcp } from '@libp2p/tcp';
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
  staggerMs?: number;
  profile?: 'pubsub' | 'reserve';
}

const cfg = JSON.parse(process.env.STRESS_WORKER_JSON ?? '{}') as WorkerCfg;
const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);

// Deterministic per-shard jitter from the recorded seed (diffable runs).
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

function failureMessage(e: unknown): string {
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    const head = e.stack?.split('\n')[0] ?? e.message;
    return `${e.name}${typeof code === 'string' ? `(${code})` : ''}: ${head}`.slice(0, 300);
  }
  const ev = e as { message?: unknown; type?: unknown; code?: unknown; name?: unknown };
  if (typeof ev?.message === 'string' && ev.message) return ev.message.slice(0, 300);
  if (typeof ev?.type === 'string') return `ws-${ev.type}`.slice(0, 300);
  // Last resort: name+code+keys — an empty String(e) hid the ramp2000
  // failure class entirely (ErrorEvent without message/type). Never ''.
  const keys = ev && typeof ev === 'object' ? Object.keys(ev).join(',') : '';
  return `${typeof ev?.name === 'string' ? ev.name : typeof e}${typeof ev?.code === 'string' ? `(${ev.code})` : ''} keys=[${keys}]`.slice(0, 300);
}

async function runPeer(index: number, rand: () => number) {
  const start = Date.now();
  const profile = cfg.profile ?? 'pubsub';
  const circuitListen = `${cfg.relayAddr}/p2p-circuit`;
  const transports: Parameters<typeof createLibp2p>[0]['transports'] = [webSockets(), circuitRelayTransport()];
  // TCP dial leg when the relay addr is a tcp one (the go daemon binds
  // /tcp/.../ws, which needs the WS transport; a plain /tcp relay needs
  // tcp() — registering both is harmless and keeps either relay usable).
  if (cfg.relayAddr.includes('/tcp/') && !cfg.relayAddr.includes('/ws')) {
    transports.push(tcp());
  }
  const services: Parameters<typeof createLibp2p>[0]['services'] = { identify: identify() };
  if (profile === 'pubsub') {
    services.pubsub = gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false, floodPublish: false });
  }
  const node = await createLibp2p({
    // NO_FATAL: a circuit listen whose relay dial has not landed yet must
    // not abort createLibp2p (the game's netClient learned this 2026-12-14;
    // the S0 worker hit the identical UnsupportedListenAddressesError).
    transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
    addresses: { listen: [circuitListen] },
    transports,
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    connectionGater: { denyDialMultiaddr: () => false, denyDialPeer: () => false },
    services,
  });
  let firstPeerMs: number | null = null;
  // Duck-typed like netClient (node.services is ServiceMap-generic; the
  // gossipsub service shape is what we call — cast at this one boundary).
  const pubsub = (profile === 'pubsub'
    ? (node.services.pubsub as unknown as {
        getSubscribers: (t: string) => unknown[];
        subscribe: (t: string) => void;
        publish: (t: string, data: Uint8Array) => void | Promise<void>;
      })
    : undefined) as
    | { getSubscribers: (t: string) => unknown[]; subscribe: (t: string) => void; publish: (t: string, data: Uint8Array) => void | Promise<void> }
    | undefined;
  const onPeer = () => {
    if (firstPeerMs === null && pubsub) {
      const subs = pubsub.getSubscribers('tank2tank/v1');
      if (subs.length > 0) firstPeerMs = Date.now() - start;
    }
  };
  if (pubsub) {
    node.addEventListener('peer:discovery', onPeer);
    pubsub.subscribe('tank2tank/v1');
    pubsub.subscribe('_peer-discovery._p2p._pubsub');
  }
  let reserved = false;
  try {
    await node.dial(multiaddr(cfg.relayAddr));
    // Deferred specific listen (netClient pattern): once the relay
    // connection exists, the reservation listen can succeed. Raced at 5s
    // so a wedged listen never wedges the peer (recorded as a failure).
    const tm = (node as unknown as { components: { transportManager: { listen: (addrs: ReturnType<typeof multiaddr>[]) => Promise<void> } } }).components.transportManager;
    await Promise.race([
      tm.listen([multiaddr(circuitListen)]).then(() => { reserved = true; }).catch(() => undefined),
      new Promise((r) => setTimeout(r, 5000)),
    ]);
  } catch (e) {
    send({ type: 'failure', worker: process.pid, peer: index, kind: classifyFailure(e), message: failureMessage(e) });
    await node.stop().catch(() => undefined);
    return;
  }
  if (!reserved) {
    // No circuit listen landed inside the race: the reservation did not
    // take (relay denied / timed out). Counted honestly as a reservation
    // denial, never as a join — joinsCompleted is the S1 gate number.
    send({ type: 'failure', worker: process.pid, peer: index, kind: 'reservationDenied', message: 'circuit listen did not land within 5s (reservation not taken)' });
    await node.stop().catch(() => undefined);
    return;
  }
  send({ type: 'peer-up', peer: index, peerId: node.peerId.toString(), firstPeerMs, joinMs: Date.now() - start });
  let iv: ReturnType<typeof setInterval> | undefined;
  if (pubsub && cfg.publishHz > 0) {
    iv = setInterval(() => {
      const payload = new Uint8Array(180); // ~12Hz state-sized message
      payload[0] = index & 0xff;
      void Promise.resolve(pubsub.publish('tank2tank/v1', payload)).catch(() => undefined);
    }, Math.round(1000 / cfg.publishHz));
  }
  // jittered churn: drop + rejoin after hold
  const churnAt = cfg.churnEveryMs > 0 ? cfg.holdMs + Math.floor(rand() * cfg.churnEveryMs) : Number.POSITIVE_INFINITY;
  await new Promise((r) => setTimeout(r, Math.min(cfg.holdMs, churnAt)));
  if (iv) clearInterval(iv);
  if (pubsub) node.removeEventListener('peer:discovery', onPeer);
  await node.stop().catch(() => undefined);
}

async function main() {
  const cpuT0 = process.cpuUsage();
  const wallT0 = Date.now();
  const rand = rng(cfg.seed);
  const staggerMs = cfg.staggerMs ?? 250;
  const queue: number[] = Array.from({ length: cfg.peerCount }, (_, i) => i);
  // Serialize starts within a shard: concurrent createLibp2p+dial in one
  // process raced (identify EOF on sibling nodes at stop — ramp12 diagnosis
  // 2026-12-15). Peers still overlap for the hold window. In reserve
  // profile a 0ms stagger is allowed by the parent (pure reservation ramp).
  const runners: Promise<void>[] = [];
  for (const i of queue) {
    runners.push(
      (async () => {
        try {
          await runPeer(i, rand);
        } catch (e) {
          send({ type: 'failure', worker: process.pid, peer: i, kind: classifyFailure(e), message: failureMessage(e) });
        }
      })(),
    );
    if (staggerMs > 0) await new Promise((r) => setTimeout(r, staggerMs)); // tiny stagger: ramp shape, avoids thundering-herd on the relay listen socket
  }
  await Promise.allSettled(runners);
  const cpu = process.cpuUsage(cpuT0);
  const wallMs = Math.max(1, Date.now() - wallT0);
  const cpuPercent = Math.round((((cpu.user + cpu.system) / 1000) / wallMs) * 100 * 10) / 10;
  const lagP95Ms = Math.round((lag.percentile(95) / 1e6) * 10) / 10;
  send({ type: 'worker-done', lagP95Ms, lagMeanMs: Math.round(lag.mean / 1e6), cpuPercent });
  lag.disable();
}

main().catch((e) => send({ type: 'worker-error', message: String(e) }));
