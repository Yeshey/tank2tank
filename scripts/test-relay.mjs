// Local js-libp2p circuit-relay + WebRTC test relay for hermetic E2E tests.
// Mirrors what skyloft's Kubo node provides in production (Circuit Relay v2
// reservations, identify, gossipsub mesh relaying) but on loopback, so the
// two-browser P2P test does not need Tailscale/public-IP reachability.
//
// Usage: node scripts/test-relay.mjs [port]
// Prints one line: RELAY_READY /ip4/127.0.0.1/tcp/<port>/ws/p2p/<peerId>
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { circuitRelayServer } from '@libp2p/circuit-relay-v2';

const port = Number(process.argv[2] ?? 14001);

const node = await createLibp2p({
  addresses: { listen: [`/ip4/127.0.0.1/tcp/${port}/ws`] },
  transports: [webSockets()],
  connectionEncrypters: [noise()],
  streamMuxers: [yamux()],
  connectionGater: {
    denyDialMultiaddr: () => false,
    denyDialPeer: () => false,
  },
  services: {
    identify: identify(),
    relay: circuitRelayServer({
      advertise: true,
      reservations: { maxReservations: 64, defaultDurationLimit: 60 * 60 * 1000 },
    }),
    pubsub: gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false }),
  },
});

const addr = node.getMultiaddrs().find((ma) => ma.toString().includes('/ws'));
// Subscribe so the relay meshes/forwards game + discovery traffic between
// browsers (in production, Kubo's gossipsub plays this role).
node.services.pubsub.subscribe('tank2tank/v1');
node.services.pubsub.subscribe('_peer-discovery._p2p._pubsub');
console.log(`RELAY_READY ${addr?.toString() ?? ''}`);

// keep process alive; on SIGTERM stop cleanly
const stop = async () => {
  await node.stop().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
