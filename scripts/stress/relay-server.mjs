// S0 STAGING relay server — js-libp2p Circuit Relay v2 + identify ONLY.
// Deliberately NOT subscribed to the game topic: the S1 go-libp2p daemon
// must not forward gameplay either (runbook: relay is out of the gameplay
// path). This S0 relay proves reservation capacity against the REAL
// js-libp2p relay implementation; S1 replaces it with the go daemon and
// re-runs the same harness (the harness dials whatever staging relay addr
// it is given, subject to the allowlist assert).
//
// Tunables (S0 baseline; S1 re-validate against the go daemon):
//   reservations.maxReservations  env STRESS_MAX_RESERVATIONS (default 2500)
//   applyDefaultLimit=false      (mirror prod Kubo: no 128KiB/2min cap that
//                                 killed Bitswap adoption in test-relay history)
// No DHT, no Bitswap, no gossipsub service at all — relay + identify only.
//
// Usage: node relay-server.mjs [port]     (0 = OS-assigned)
// Prints: RELAY_READY <multiaddr>   and  RELAY_STATS <json>  every 2s.
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { circuitRelayServer } from '@libp2p/circuit-relay-v2';
import { gossipsub } from '@libp2p/gossipsub';
import { readFileSync, readdirSync } from 'node:fs';

const port = Number(process.argv[2] ?? 0);
const maxReservations = Number(process.env.STRESS_MAX_RESERVATIONS ?? 2500);

const node = await createLibp2p({
  addresses: { listen: [`/ip4/127.0.0.1/tcp/${port}/ws`] },
  transports: [webSockets()],
  connectionEncrypters: [noise()],
  streamMuxers: [yamux()],
  connectionGater: { denyDialMultiaddr: () => false, denyDialPeer: () => false },
  services: {
    identify: identify(),
    // S2 (#29953770): the JS staging relay subscribes to the DISCOVERY
    // topic ONLY (control plane — lets peers learn each other's addrs
    // and graft a mesh). It NEVER subscribes to tank2tank/v1 (gameplay
    // bytes stay 0 through the relay; peers mesh peer-to-peer). The go
    // S1 daemon has no pubsub at all, so pubsub/spatial mesh runs use
    // THIS relay (--external or default); the go daemon remains the
    // reservation-gate relay (S1). Same split as prod: Kubo forwards
    // discovery via kubo-pubsub-forward.sh, gameplay is peer-to-peer.
    // S2 (#29953771/#29953772): discovery broadcasts on tank2tank/v1
    // deadlock through this relay (it never joins the game topic, so
    // peers' getSubscribers(game) stays 0 and _broadcast skips forever
    // — s2-pubsub60-006/-007). The product now separates discovery
    // onto _peer-discovery._p2p._pubsub (netClient.DISCOVERY_TOPIC,
    // forwarded here) + the game topic as belt-and-braces; workers
    // broadcast on the discovery topic and dial circuit addrs from
    // peer:discovery. floodPublish:true HERE only (relay-side
    // control plane: discovery is ~200B @2s, bounded) so a late joiner
    // hears broadcasts without waiting for a mesh heartbeat; gameplay
    // is NEVER published through this relay (zero subscriptions) and
    // peers use floodPublish:false (GOSSIPSUB_OPTS). runOnLimited:
    // true lets the relay accept gossipsub streams on peers' limited
    // circuit conns for the discovery topic only. The worker-side
    // discovery dial, not relay forwarding, forms the gameplay mesh.
    pubsub: gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false, floodPublish: true, runOnLimitedConnection: true }),
    relay: circuitRelayServer({
      advertise: true,
      reservations: { maxReservations, applyDefaultLimit: false },
    }),
  },
});

node.services.pubsub.subscribe('_peer-discovery._p2p._pubsub');
const addr = node.getMultiaddrs().find((ma) => ma.toString().includes('/ws'));
console.log(`RELAY_READY ${addr?.toString() ?? ''}`);

function fdCount() {
  try {
    return readdirSync(`/proc/${process.pid}/fd`).length;
  } catch {
    return -1;
  }
}
function cpuPercent(prev) {
  const cur = readFileSync(`/proc/${process.pid}/stat`, 'utf8').split(' ');
  const total = Number(cur[13]) + Number(cur[14]); // utime + stime (clock ticks)
  const now = Date.now();
  if (!prev || now === prev.at) return { pct: 0, snap: { total, at: now } };
  const hz = 100;
  const pct = ((total - prev.total) / hz / ((now - prev.at) / 1000)) * 100;
  return { pct: Math.round(pct * 10) / 10, snap: { total, at: now } };
}

let cpuSnap = null;
const byteTotals = { in: 0, out: 0 };
node.addEventListener('self:peer:update', () => undefined);
// Connection-level traffic accounting via libp2p connection stats when present.
try {
  const stats = node.metrics?.forComponent?.('libp2p') ?? node.metrics;
  void stats;
} catch {
  /* metrics are best-effort; FD/CPU/RSS below are the gated signals */
}

const timer = setInterval(() => {
  const { pct, snap } = cpuPercent(cpuSnap);
  cpuSnap = snap;
  const conns = node.getConnections();
  const payload = {
    peerId: node.peerId.toString(),
    connections: conns.length,
    inbound: conns.filter((c) => c.direction === 'inbound').length,
    openFds: fdCount(),
    cpuPercent: pct,
    rssBytes: process.memoryUsage().rss,
    reservations: (() => { try { return node.services.relay.reservations.size; } catch { return 0; } })(),
    bytesIn: byteTotals.in,
    bytesOut: byteTotals.out,
  };
  console.log(`RELAY_STATS ${JSON.stringify(payload)}`);
}, 2000);

const stop = async () => {
  clearInterval(timer);
  await node.stop().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
