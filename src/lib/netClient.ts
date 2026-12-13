// Browser libp2p client (js-libp2p@3 + @libp2p/* — maintained upstream).
//
// Topology (zero-overload skyloft): every browser dials skyloft's Kubo node
// over its Tailscale-secured WSS swarm address (and/or the public IPv6 WSS
// address), takes a Circuit Relay v2 reservation there, and advertises a
// /webrtc multiaddr. gossipsub carries tank state/fire/hit messages; the
// pubsub-peer-discovery service on the same topic lets browsers find each
// other's /webrtc addresses and upgrade relayed connections to direct
// WebRTC data channels (DCUtR handled by js-libp2p/webRTC transport).
// Kubo itself is untouched: it is only a relay + bootstrap peer.

import { createLibp2p } from 'libp2p';
import type { Libp2p, Libp2pInit } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { webRTC } from '@libp2p/webrtc';
import { webTransport } from '@libp2p/webtransport';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { gossipsub } from '@libp2p/gossipsub';
import { bootstrap } from '@libp2p/bootstrap';
import { pubsubPeerDiscovery } from '@libp2p/pubsub-peer-discovery';
import { decodeMessage, encodeMessage, type NetMessage } from './protocol';
import { multiaddr } from '@multiformats/multiaddr';

export const GAME_TOPIC = 'tank2tank/v1';

export interface NetStatus {
  state: 'connecting' | 'online' | 'offline' | 'error';
  peerId: string;
  peers: number;
  /** e.g. 'wss', 'webrtc', 'circuit-relay', 'webtransport' */
  transports: string[];
  error?: string;
}

export interface NetClient {
  start(): Promise<void>;
  stop(): Promise<void>;
  publish(msg: NetMessage): void;
  onStatus(cb: (s: NetStatus) => void): () => void;
}

export interface NetClientOptions {
  /** explicit bootstrap multiaddrs (defaults to skyloft Kubo over Tailscale) */
  bootstrapList?: string[];
  /** extra peer-discovery topics (defaults to [GAME_TOPIC]) */
  discoveryTopics?: string[];
  /** gossipsub topic for game messages */
  topic?: string;
}

/** skyloft Kubo: Tailscale WSS swarm + public IPv6 WSS swarm (from bootstrap.json). */
export const DEFAULT_BOOTSTRAP: string[] = [
  '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
];

const transportLabel = (remoteAddrs: readonly { toString(): string }[]): string[] => {
  const labels = new Set<string>();
  for (const ma of remoteAddrs) {
    const s = ma.toString();
    if (s.includes('/webrtc')) labels.add('webrtc');
    else if (s.includes('/p2p-circuit')) labels.add('circuit-relay');
    else if (s.includes('/webtransport')) labels.add('webtransport');
    else if (s.includes('/wss')) labels.add('wss');
    else if (s.includes('/ws')) labels.add('ws');
  }
  return [...labels];
};

export function readBootstrapFromQuery(): string[] {
  if (typeof window === 'undefined') return [];
  const raw = new URLSearchParams(window.location.search).get('bootstrap');
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function createNetClient(
  onMessage: (msg: NetMessage, fromPeerId: string) => void,
  options: NetClientOptions = {},
): NetClient {
  const topic = options.topic ?? GAME_TOPIC;
  const queryBootstrap = readBootstrapFromQuery();
  const bootstrapList =
    options.bootstrapList && options.bootstrapList.length > 0
      ? options.bootstrapList
      : queryBootstrap.length > 0
        ? queryBootstrap // explicit ?bootstrap= (tests / alternate relay) replaces defaults
        : DEFAULT_BOOTSTRAP;

  let node: Libp2p | null = null;
  let status: NetStatus = { state: 'connecting', peerId: '', peers: 0, transports: [] };
  const listeners = new Set<(s: NetStatus) => void>();

  const emit = (patch: Partial<NetStatus>) => {
    status = { ...status, ...patch };
    for (const cb of listeners) cb(status);
  };

  const refreshPeers = () => {
    if (!node) return;
    const conns = node.getConnections();
    const transports = new Set<string>();
    for (const c of conns) {
      for (const l of transportLabel([c.remoteAddr])) transports.add(l);
    }
    emit({ peers: conns.length, transports: [...transports] });
  };

  return {
    async start() {
      emit({ state: 'connecting', error: undefined });
      const pubsubPeerDiscoveryFactory = pubsubPeerDiscovery({
        topics: options.discoveryTopics ?? [topic],
        interval: 2000,
      } as Parameters<typeof pubsubPeerDiscovery>[0]);
      node = await createLibp2p({
        addresses: {
          listen: ['/webrtc', '/p2p-circuit'],
        },
        transports: [webSockets(), webRTC(), webTransport(), circuitRelayTransport()],
        connectionEncrypters: [noise()],
        streamMuxers: [yamux()],
        // Private/Tailscale addresses are dialled deliberately (bootstrap).
        connectionGater: {
          denyDialMultiaddr: () => false,
          denyDialPeer: () => false,
        },
        peerDiscovery: [
          bootstrap({ list: bootstrapList, tagName: 'tank-bootstrap', tagValue: 50, tagTTL: Infinity }),
          pubsubPeerDiscoveryFactory,
        ] as Libp2pInit['peerDiscovery'],
        services: {
          identify: identify(),
          pubsub: gossipsub({
            allowPublishToZeroTopicPeers: true,
            emitSelf: false,
            // small player counts published at 12Hz: flood is fine and
            // avoids mesh-formation latency through the relay (skyloft)
            floodPublish: true,
            doPX: false,
          }),
        },
      });

      node.addEventListener('peer:connect', () => {
        emit({ state: 'online' });
        refreshPeers();
      });
      node.addEventListener('peer:disconnect', refreshPeers);
      node.addEventListener('self:peer:update', refreshPeers);
      // Dial peers as soon as pubsub discovery announces them (js-libp2p
      // does not auto-dial discovered /webrtc addrs in all configs).
      node.addEventListener('peer:discovery', (evt) => {
        const info = (evt as CustomEvent<{ multiaddrs?: readonly { toString(): string }[] }>).detail;
        const addrs = (info?.multiaddrs ?? []).filter((ma) => {
          const s = ma.toString();
          return s.includes('/webrtc') || s.includes('/p2p-circuit') || s.includes('/ip4/127.0.0.1');
        });
        if (addrs.length === 0) return;
        void node!
          .dial(addrs as never, { signal: AbortSignal.timeout(15_000) })
          .then(() => refreshPeers())
          .catch(() => undefined);
      });
      // Dial bootstrap/relay peers immediately (don't wait for discovery tick)
      for (const ma of bootstrapList) {
        void node
          .dial(multiaddr(ma), { signal: AbortSignal.timeout(15_000) })
          .then(() => refreshPeers())
          .catch(() => undefined);
      }

      const pubsub = node.services.pubsub as unknown as {
        subscribe: (t: string) => void;
        unsubscribe: (t: string) => void;
        publish: (t: string, d: Uint8Array) => Promise<unknown> | void;
        addEventListener: (
          type: 'message',
          cb: (evt: { detail: { data: Uint8Array; from?: { toString(): string } } }) => void,
        ) => void;
      };
      pubsub.addEventListener('message', (evt) => {
        const msg = decodeMessage(evt.detail.data);
        if (!msg) return;
        const from = evt.detail.from?.toString() ?? '';
        // Ignore gossipsub loopback of our own messages.
        if (msg.kind !== 'hit' && 'peerId' in msg && msg.peerId === node!.peerId.toString()) return;
        onMessage(msg, from);
      });
      pubsub.subscribe(topic);

      emit({ state: 'online', peerId: node.peerId.toString() });
      refreshPeers();
    },

    async stop() {
      emit({ state: 'offline' });
      if (node) {
        try {
          const pubsub = node.services.pubsub as unknown as { unsubscribe: (t: string) => void };
          pubsub.unsubscribe(topic);
        } catch {
          /* already stopped */
        }
        await Promise.resolve(node.stop()).catch(() => undefined);
        node = null;
      }
    },

    publish(msg) {
      if (!node) return;
      const pubsub = node.services.pubsub as unknown as {
        publish: (t: string, d: Uint8Array) => Promise<unknown> | void;
      };
      void (async () => {
        try {
          await pubsub.publish(topic, encodeMessage(msg));
        } catch {
          /* topic has no peers yet / shutting down */
        }
      })();
    },

    onStatus(cb) {
      listeners.add(cb);
      cb(status);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
