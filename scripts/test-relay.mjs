// Local js-libp2p circuit-relay + WebRTC test relay for hermetic E2E tests.
// Mirrors what skyloft's Kubo node provides in production (Circuit Relay v2
// reservations, identify, gossipsub mesh relaying) but on loopback, so the
// two-browser P2P test does not need Tailscale/public-IP reachability.
//
// Usage: node scripts/test-relay.mjs [port]
// Prints one line: RELAY_READY /ip4/127.0.0.1/tcp/<port>/ws/p2p/<peerId>
// BUG-16: pass port 0 (or omit) to bind an OS-assigned free port — fixed
// ports collided across concurrent worktree agents on the shared host.
// The bound address is read back from getMultiaddrs() below, so callers
// always dial the port that actually bound, never the requested one.
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { circuitRelayServer } from '@libp2p/circuit-relay-v2';

const port = Number(process.argv[2] ?? 0);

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
      // BUG-2 live proof (#29953642): applyDefaultLimit defaults TRUE in
      // js-libp2p circuit-relay-v2 — every relayed connection then gets
      // the upstream defaults (128KiB data / 2min duration per
      // constants.js) unless overridden. The old config raised only the
      // duration, so relay-routed Bitswap adoption died at 128KiB
      // (`TransferLimitError`) — gameplay state (small, <128KiB chunks)
      // never noticed, only bulk block transfer did. Production Kubo
      // reserves relayed connections with big/no limits; mirror that
      // here so the hermetic relay matches production topology.
      reservations: { maxReservations: 64, applyDefaultLimit: false },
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
