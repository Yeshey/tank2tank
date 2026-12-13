// Browser libp2p client (js-libp2p@3 + @libp2p/* — maintained upstream).
//
// Topology (zero-overload skyloft): every browser dials skyloft's Kubo node
// over its public IPv6 WS swarm address, takes a Circuit Relay v2
// reservation there, and advertises a /webrtc multiaddr. gossipsub carries
// tank state/fire/hit messages; the pubsub-peer-discovery service on the
// same topic lets browsers find each other's /webrtc addresses and upgrade
// relayed connections to direct WebRTC data channels (DCUtR handled by
// js-libp2p/webRTC transport).
//
// CRITICAL host requirement (QA BUG-1 @ 8ab049d, root-caused #4): Kubo's
// gossipsub only joins/forwards topics it is itself subscribed to, and it
// does NOT subscribe to tank2tank/v1 by default — so browsers connected to
// Kubo but never meshed (remote-count=0 forever). Fix lives host-side:
// scripts/kubo-pubsub-forward.sh (systemd snippet:
// docs/nixos-pubsub-forward.snippet.nix) holds `ipfs pubsub sub` streams
// for tank2tank/v1 + _peer-discovery._p2p._pubsub on Kubo. Verified live:
// with Kubo subscribed/forwarding, two nodes exchange gossip through real
// Kubo in ~6s.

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
  /** 'online' only once actually connected to a bootstrap/relay peer. */
  state: 'connecting' | 'online' | 'offline' | 'error';
  peerId: string;
  /** connections to bootstrap/relay peers (incl. Kubo) — NOT players. */
  relayPeers: number;
  /** connections to other player peers (non-bootstrap). */
  playerPeers: number;
  /** total connections (back-compat: relayPeers + playerPeers). */
  peers: number;
  /** e.g. 'wss', 'webrtc', 'circuit-relay', 'webtransport' */
  transports: string[];
  /** last bootstrap dial error, surfaced instead of silently swallowed. */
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

/**
 * skyloft Kubo — single working default (QA BUG-3 @ 8ab049d): public IPv6
 * WSS swarm. The Tailscale :8453 WSS addr was DROPPED: Tailscale Serve
 * 502s WSS upgrades to Kubo :4002, so it only produced a console error on
 * every load. Re-add once the Serve proxy forwards WSS (see humanRequests).
 * Mirror: docs/deploy/bootstrap.json.
 */
export const DEFAULT_BOOTSTRAP: string[] = [
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
];

/** Kubo peer id — connections to it are 'relay', everyone else is a player. */
const KUBO_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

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
  let status: NetStatus = { state: 'connecting', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, transports: [] };
  const listeners = new Set<(s: NetStatus) => void>();
  let retryTimer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  // bootstrap peer ids parsed from the bootstrap multiaddrs (relay detection)
  const bootstrapPeerIds = new Set<string>();
  for (const ma of bootstrapList) {
    const m = /\/p2p\/([^/]+)\s*$/.exec(ma);
    if (m) bootstrapPeerIds.add(m[1]);
  }
  bootstrapPeerIds.add(KUBO_PEER_ID);

  const emit = (patch: Partial<NetStatus>) => {
    status = { ...status, ...patch };
    for (const cb of listeners) cb(status);
  };

  const refreshPeers = () => {
    if (!node) return;
    const conns = node.getConnections();
    const transports = new Set<string>();
    let relayPeers = 0;
    let playerPeers = 0;
    const seen = new Set<string>();
    for (const c of conns) {
      for (const l of transportLabel([c.remoteAddr])) transports.add(l);
      const rid = c.remotePeer.toString();
      if (seen.has(rid)) continue;
      seen.add(rid);
      if (bootstrapPeerIds.has(rid)) relayPeers += 1;
      else playerPeers += 1;
    }
    // honest state: 'online' only with a live bootstrap/relay connection
    const connected = relayPeers + playerPeers > 0;
    emit({
      peers: relayPeers + playerPeers,
      relayPeers,
      playerPeers,
      transports: [...transports],
      ...(connected && status.state === 'connecting' ? { state: 'online' as const, error: undefined } : {}),
      ...(!connected && status.state === 'online' ? { state: 'connecting' as const } : {}),
    });
  };

  const dialBootstrap = () => {
    if (!node || stopped) return;
    for (const ma of bootstrapList) {
      void node
        .dial(multiaddr(ma), { signal: AbortSignal.timeout(15_000) })
        .then(() => {
          refreshPeers();
        })
        .catch((e) => {
          // surface (was silently swallowed — QA BUG-6) and keep retrying
          const msg = e instanceof Error ? e.message : String(e);
          emit({ error: `bootstrap dial failed: ${msg.slice(0, 160)}` });
        });
    }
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
      // Dial bootstrap/relay peers immediately, then retry on a timer —
      // a one-shot dial that fails/drops never recovered (QA BUG-6).
      dialBootstrap();
      retryTimer = setInterval(() => {
        if (stopped) return;
        if (status.relayPeers === 0) dialBootstrap();
      }, 10_000);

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

      // stay 'connecting' until a bootstrap/relay dial actually lands
      emit({ peerId: node.peerId.toString() });
      refreshPeers();
    },

    async stop() {
      stopped = true;
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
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
