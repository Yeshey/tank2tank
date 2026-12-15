// S2 staging DISCOVERY forwarder — js-libp2p node subscribed ONLY to the
// low-frequency discovery topic (`_peer-discovery._p2p._pubsub`), the
// staging analogue of kubo-pubsub-forward.sh DISCOVERY_ONLY=1. It dials
// BOTH staging relays (go reservation daemon + JS S0 relay, or just the
// go daemon with --go-only in a later slice) so discovery broadcasts
// propagate through the same nodes players bootstrap from, while the go
// relay keeps reservations and NEITHER node ever joins tank2tank/v1
// (gameplay bytes through relays stay structurally 0 — S2 gate).
//
// Usage: node scripts/stress/discovery-forwarder.mjs <relayAddr> [relayAddr...]
// Prints: FORWARDER_READY <peerId>  (harness waits for this before spawning workers)
import { createLibp2p } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { multiaddr } from '@multiformats/multiaddr';

const relayAddrs = process.argv.slice(2);
if (relayAddrs.length === 0) {
  console.error('usage: discovery-forwarder.mjs <relayAddr> [...]');
  process.exit(2);
}

const node = await createLibp2p({
  transports: [webSockets(), circuitRelayTransport()],
  connectionEncrypters: [noise()],
  streamMuxers: [yamux()],
  connectionGater: { denyDialMultiaddr: () => false, denyDialPeer: () => false },
  addresses: { listen: [] },
  services: {
    identify: identify(),
    // Discovery-only control plane: floodPublish here only (broadcasts are
    // ~200B @2s interval per peer) so late joiners hear them without a
    // mesh heartbeat wait. runOnLimitedConnection: the forwarder's legs
    // to peers may be circuit (limited) conns.
    pubsub: gossipsub({ allowPublishToZeroTopicPeers: true, emitSelf: false, floodPublish: true, runOnLimitedConnection: true }),
  },
});

// Subscribe BEFORE dialing so no broadcast is missed on the relay legs.
node.services.pubsub.subscribe('_peer-discovery._p2p._pubsub');

for (const a of relayAddrs) {
  await node.dial(multiaddr(a)).catch((e) => console.error(`[forwarder] dial ${a} failed: ${String(e).slice(0, 160)}`));
}
console.log(`FORWARDER_READY ${node.peerId.toString()}`);

const stop = async () => {
  await node.stop().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
