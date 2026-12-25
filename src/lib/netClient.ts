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
import { FaultTolerance, type PrivateKey } from '@libp2p/interface';
import { releaseCarBroker } from './releaseCar';
import { abortSignalAnyAvailable, abortSignalReasonAvailable, installAbortSignalReasonShim, aggregateErrorAvailable, abortSignalThrowIfAbortedAvailable, abortSignalTimeoutAvailable, installAggregateErrorShim, announceToBitswapPeers, arrayAtAvailable, arrayCopyMethodsAvailable, arrayFindLastAvailable, arrayToSortedAvailable, broadcastChannelAvailable, cryptoGetRandomValuesAvailable, installCryptoGetRandomValuesShim, domExceptionAvailable, float16ArrayAvailable, installAbortSignalTimeoutShim, installArrayAtShim, installArrayCopyMethodsShim, installArrayFindLastShim, installArrayToSortedShim, installBroadcastChannelShim, installDomExceptionShim, installFetchSourceTap, installObjectFromEntriesShim, installObjectHasOwnShim, installPromiseAllSettledShim, installPromiseAnyShim, installQueueMicrotaskShim, installStringReplaceAllShim, installSymbolDisposeShim, installUint8ArrayBase64HexShim, kickBitswapPeers, withHeliaStopDeadline, lastSeededCids, objectFromEntriesAvailable, objectHasOwnAvailable, prefetchUpgradeCid, resolveSeedCid, promiseAllSettledAvailable, promiseAnyAvailable, promiseWithResolversAvailable, regExpLookbehindAvailable, mountHeliaWithDeadline, seedWithRetries, startIpfsSeed, stringReplaceAllAvailable, symbolAsyncDisposeAvailable, symbolDisposeAvailable, timeoutSignal, typedArrayMethodsAvailable, uint8ArrayBase64HexAvailable, queueMicrotaskAvailable, type IpfsSeedHandle, type IpfsSeedStats } from './ipfsSeed';
import type { Libp2p, Libp2pInit } from 'libp2p';
import { webSockets } from '@libp2p/websockets';
import { buildBootstrapDiag, buildReservationDiag, countDirectWebrtcPeers, emptyJoinDiag, shouldEmitDiagTick, type JoinDiag } from './joinDiag';
import { webRTC, webRTCDirect } from '@libp2p/webrtc';
import { webTransport } from '@libp2p/webtransport';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { noise } from '@libp2p/noise';
import { yamux } from '@libp2p/yamux';
import { identify } from '@libp2p/identify';
import { ping } from '@libp2p/ping';
import { gossipsub } from '@libp2p/gossipsub';
import { bootstrap } from '@libp2p/bootstrap';
import { pubsubPeerDiscovery } from '@libp2p/pubsub-peer-discovery';
import { decodeMessage, encodeMessageBinary, type NetMessage } from './protocol';
import { multiaddr } from '@multiformats/multiaddr';
import { canonicalPeerId, peerIdFromAny } from './peerId';
import { VicinityMesh, shouldBroadcastDiscovery } from './vicinityMesh';
import { GreeterPool, regionKeyFor, GREETER_MAX_FAN_IN, pickPeerIntroCandidates } from './greeters';
import { ManifestTracker, verifyManifestSignature } from './upgradeManifest';

export const GAME_TOPIC = 'tank2tank/v1';

/** Low-frequency control channel (greeter advertisements, peer intros,
 *  signed upgrade manifests) — kept OFF the gameplay/shard topics so
 *  cold-start discovery + rollout gossip never compete with 20 Hz
 *  state traffic, and every peer (meshed or not) can reach it via the
 *  bootstrap relay. Subscribed alongside `GAME_TOPIC` at start. */
export const CTRL_TOPIC = 'tank2tank/ctrl/v1';

/** Lane-0 #29953772 (S2 2-peer probe, human 2026-12-15 ~19:05 CET):
 *  the low-frequency discovery channel MUST be separate from the 12 Hz
 *  gameplay topic. `pubsubPeerDiscovery._broadcast` skips a topic while
 *  `getSubscribers(topic).length === 0` — on the S2 topology the relay
 *  deliberately does NOT subscribe to tank2tank/v1 (out of gameplay
 *  forwarding), so broadcasting discovery ON the game topic deadlocks
 *  (s2-pubsub60-006/-007: mesh=0, subs=0, 0 bytes heard). The fix is a
 *  tiny discovery/greeter-directory channel the relay DOES forward:
 *  the default global discovery topic (also forwarded by Kubo's
 *  pubsub-forwarder alongside tank2tank/v1) PLUS the game topic while
 *  any peer still meshes through it (belt-and-braces: a relay that
 *  subscribes only to the game topic keeps working). Discovery is
 *  ~200B @2s vs gameplay 180B @12Hz × N peers — separating it costs the
 *  relay only control-plane bytes, gameplay bytes through the relay
 *  stay ~0 (circuit pipes / direct WebRTC carry gameplay peer↔peer).
 *  Pinned here as ONE pure constant so the browser client, the stress
 *  generator and the S2 probe share the exact channel set. */
export const DISCOVERY_TOPIC = '_peer-discovery._p2p._pubsub';

/** Round-2 control-plane scaling: `pubsubPeerDiscovery` broadcasts the
 *  `_peer-discovery._p2p._pubsub` advertisement on this interval. The
 *  old 2s cadence flooded every peer (and the skyloft Kubo forwarder)
 *  with a global discovery broadcast every 2 seconds forever — the
 *  dominant steady-state control-plane fan-out. At 15s it drops 7.5x;
 *  join latency is unchanged because the service broadcasts
 *  IMMEDIATELY on `afterStart()` (upstream) and greeter/close-peer
 *  paths cover the gap. Pure constant, unit-pinned. */
export const DISCOVERY_BROADCAST_INTERVAL_MS = 15_000;
const COLD_START_PRESENCE_COOLDOWN_MS = 3_000;

export function shouldSendColdStartPresence(lastSentMs: number, nowMs: number, cooldownMs = COLD_START_PRESENCE_COOLDOWN_MS): boolean {
  return nowMs - lastSentMs >= cooldownMs;
}

/** Per-newcomer greeter-intro cooldown: a greeter introduces the same
 *  newcomer at most once per this window. Pure constant. */
export const PEER_INTRO_COOLDOWN_MS = 10_000;

/** Cap on remembered intro stamps (one per newcomer target) — the
 *  oldest-stamped entry is pruned once the map exceeds this. */
export const PEER_INTRO_MAP_CAP = 256;

/** Rate-limit gate for active greeter `peerIntro` publishing: returns
 *  true (and stamps `nowMs`) only when this target was not introduced
 *  within `cooldownMs`. Stamping mutates the caller's map by design
 *  (the client owns it); on overflow past `PEER_INTRO_MAP_CAP` the
 *  oldest entry is evicted so a long session cannot grow it unbounded.
 *  Junk inputs fail closed (false, nothing stamped). Pure + unit-tested. */
export const shouldSendPeerIntro = (map: Map<string, number>, targetPeerId: string, nowMs: number, cooldownMs: number = PEER_INTRO_COOLDOWN_MS): boolean => {
  try {
    if (!map || typeof targetPeerId !== 'string' || !targetPeerId) return false;
    if (!Number.isFinite(nowMs) || !Number.isFinite(cooldownMs) || cooldownMs < 0) return false;
    const last = map.get(targetPeerId);
    if (typeof last === 'number' && Number.isFinite(last) && nowMs - last < cooldownMs) return false;
    map.set(targetPeerId, nowMs);
    if (map.size > PEER_INTRO_MAP_CAP) {
      let oldestKey: string | undefined;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [k, v] of map) {
        if (typeof v === 'number' && v < oldestAt) { oldestAt = v; oldestKey = k; }
      }
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    return true;
  } catch { return false; }
};

export const discoveryTopicsFor = (gameTopic: string = GAME_TOPIC): string[] => {
  const t = typeof gameTopic === 'string' && gameTopic.length > 0 ? gameTopic : GAME_TOPIC;
  return t === DISCOVERY_TOPIC ? [DISCOVERY_TOPIC] : [DISCOVERY_TOPIC, t];
};

/** Lane-0 #29953770 (S2 commute leg 1 — runbook order after the S1 gate,
 *  #29953769): the product gossipsub options, pinned as ONE pure constant
 *  so the browser client and the stress generator share the exact mesh
 *  shape (the generator previously invented its own, so the S1/S2
 *  numbers measured a different configuration than players run).
 *
 *  `floodPublish: false` (was `true`): self-published `state` @12 Hz now
 *  rides the topic MESH (D≈6) instead of being flooded — upstream
 *  `floodPublish` data-plane cost is O(topic peers) per publish, which
 *  at the S2 1,000-client gate is the difference between ~2 KB/s and
 *  ~2 MB/s per client on the relay leg. The mesh forms via graft/prune
 *  heartbeats (first seconds-ranged lag vs flood's instant send —
 *  covered by the p95/partition arms of the S2 harness run, and the
 *  join gate's sandbox pen means pre-mesh seconds cost nothing).
 *  Mesh degrees pin the upstream defaults' intent EXPLICITLY
 *  (D=6/Dlo=4/Dhi=12/Dout=2/Dlazy=6): an upstream default change can no
 *  longer silently widen every player's fan-out. `heartbeatInterval`
 *  stays upstream-default (1 s) — the mesh reacts within ~1–2 s of a
 *  peer join/leave, and a faster heartbeat costs idle control traffic
 *  on every connection.
 *
 *  SCOPE (honest): this slice flips flood→mesh ONLY. Spatial topic
 *  sharding is the next S2 leg (see `spatialTopicFor` in the stress
 *  generator + MEMORY.md #29953770): sharding changes WHO receives
 *  `state` (nearby peers only), which touches roster/scoring semantics
 *  and must land with its own partition gate — it is NOT smuggled into
 *  this diff. The floor guarantee (`playerPeerIds` roster union)
 *  still counts only peers whose messages actually arrive; a player
 *  outside your mesh shard is simply not yet a roster peer until a
 *  shell/state crosses — same contract as flood through a
 *  non-forwarding relay had. */
export const GOSSIPSUB_OPTS = {
  allowPublishToZeroTopicPeers: true,
  emitSelf: false,
  floodPublish: false,
  doPX: false,
  D: 6,
  Dlo: 4,
  Dhi: 12,
  Dout: 2,
  Dlazy: 6,
} as const;

/** Lane-0 #29953770 (S2 spatial sharding): world-units per spatial
 *  shard side. 96 u = 2×2 maze chunks (chunk = 48 u) — large enough
 *  that a peer's 3×3 neighbourhood (288×288 u ≈ the visible arena +
 *  shell range + RTT-ring spawn radius) overlaps the shards of every
 *  peer it can actually see or hit, small enough that a 1,000-client
 *  world spread over the infinite arena splits into ~100+ shards, so
 *  per-client `state` downstream is O(nearby peers × 12 Hz × ~180 B)
 *  instead of O(all peers). Pure + deterministic: every peer computes
 *  the same `(shardX, shardZ)` from world coords. */
export const SPATIAL_SHARD_WORLD = 96;

export function shouldRouteToSpatialShard(meshPeersCount: number): boolean {
  return meshPeersCount > 0;
}

/** First-join one-way visibility fix: `state` may switch EXCLUSIVELY to
 *  the spatial shard topic ONLY when every known player peer is already
 *  reachable without the plain `tank2tank/v1` topic (which skyloft Kubo
 *  forwards, unlike shard topics). The old gate (`shardMeshPeers > 0`)
 *  let a veteran switch to its shard the moment ONE mesh graft landed
 *  while a newcomer was still Kubo-relayed / un-grafted: the veteran
 *  saw the newcomer (publishing on the plain topic), the newcomer
 *  never saw the veteran — until it left and rejoined. True ONLY when:
 *  shard-meshed AND at least one known player AND every known player
 *  peer has a direct WebRTC connection AND live state has been
 *  confirmed from every known player peer. Any junk (non-finite /
 *  negative / missing counts) fails closed to false — keep publishing
 *  `state` on the plain topic so Kubo-relayed and newly joining peers
 *  always receive it symmetrically. Pure + unit-tested. */
export function shouldRouteExclusivelyToSpatialShard(input: { shardMeshPeers: number; playerPeers: number; directWebrtcPeers: number; liveStatePeers: number }): boolean {
  try {
    if (!input || typeof input !== 'object') return false;
    const { shardMeshPeers, playerPeers, directWebrtcPeers, liveStatePeers } = input;
    const counts = [shardMeshPeers, playerPeers, directWebrtcPeers, liveStatePeers];
    if (counts.some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0)) return false;
    return shardMeshPeers > 0
      && playerPeers > 0
      && directWebrtcPeers >= playerPeers
      && liveStatePeers >= playerPeers;
  } catch { return false; }
}

/** Low-rate plain-topic `state` beacon interval: even after the
 *  exclusive-shard switch above, a peer in a distant shard (or not yet
 *  grafted onto ours) still needs our plain-topic state to find us /
 *  spawn near us, so at most once per this interval we mirror `state`
 *  onto `tank2tank/v1` whenever the shard mesh covers fewer peers
 *  than we know. Pure constant, unit-pinned. */
export const TOPIC_STATE_BEACON_INTERVAL_MS = 2_000;

/** Rate-limit gate for the plain-topic state beacon: true when at
 *  least `intervalMs` (default `TOPIC_STATE_BEACON_INTERVAL_MS`)
 *  elapsed since the last beacon. A first beacon (last = -Infinity)
 *  is due immediately. Junk clocks/intervals and a backwards clock
 *  fail closed (false — never spam the plain topic). Pure. */
export function shouldSendTopicStateBeacon(lastBeaconMs: number, nowMs: number, intervalMs = TOPIC_STATE_BEACON_INTERVAL_MS): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(intervalMs) || intervalMs < 0) return false;
  if (lastBeaconMs !== -Infinity && !Number.isFinite(lastBeaconMs)) return false;
  return nowMs - lastBeaconMs >= intervalMs;
}

/**
 * Phase-1 (2026-12-21): spatial sharding is ON by default — vicinity
 * routing is the cold-start-safe path (see `publish`: shard topics are
 * used only once a peer is meshed on them, plain-topic fallback before
 * that), so a stray small room partitions nothing. Explicit kill
 * switch only: `VITE_SPATIAL_SHARDING=0` (or `'false'`) disables it;
 * any other value (including unset/malformed) keeps it enabled. A
 * second malformed env object (null/undefined/non-object) fails closed
 * to ENABLED semantics only when passed explicitly? No — a null env is
 * a programming error; treat it as unset = default ON. The catch-all
 * below preserves the historical fail-closed-to-boolean behaviour for
 * throwing env proxies by returning true (default) — sharding off is
 * always available via the explicit '0'/'false' kill switch.
 */
export const spatialShardingEnabled = (env: Readonly<Record<string, string | undefined>> = import.meta.env as Readonly<Record<string, string | undefined>>): boolean => {
  try {
    const flag = env?.VITE_SPATIAL_SHARDING;
    return !(flag === '0' || flag === 'false');
  } catch {
    return true;
  }
};

/** The plain (non-sharded) game topic carrying EVENT kinds always. */
export const spatialTopicFor = (x: number, z: number, shardWorld: number = SPATIAL_SHARD_WORLD): string => {
  const w = Number.isFinite(shardWorld) && shardWorld > 0 ? shardWorld : SPATIAL_SHARD_WORLD;
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : 0;
  return `${GAME_TOPIC}/s/${Math.floor(px / w)},${Math.floor(pz / w)}`;
};

/** The 3×3 shard neighbourhood a peer at (x,z) must subscribe to:
 *  its own shard plus the 8 edge/corner neighbours. Deterministic
 *  order (centre first, then row-major) so tests and diffs are stable.
 *  A publisher in shard S publishes `state` to S; every peer within
 *  one shard of S subscribes to S — coverage is symmetric. */
export function spatialSubscriptionDiff(current: ReadonlySet<string>, want: readonly string[]): { add: string[]; remove: string[] } {
  const wantSet = new Set(want);
  const add = want.filter((t) => !current.has(t));
  const remove = [...current].filter((t) => !wantSet.has(t));
  return { add, remove };
}

export const spatialTopicsFor = (x: number, z: number, shardWorld: number = SPATIAL_SHARD_WORLD): string[] => {
  const w = Number.isFinite(shardWorld) && shardWorld > 0 ? shardWorld : SPATIAL_SHARD_WORLD;
  const px = Number.isFinite(x) ? x : 0;
  const pz = Number.isFinite(z) ? z : 0;
  const cx = Math.floor(px / w);
  const cz = Math.floor(pz / w);
  const out: string[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) out.push(`${GAME_TOPIC}/s/${cx + dx},${cz + dz}`);
  }
  return out;
};

/** Lane-0 #29953728 (Safari-chain teardown completion): libp2p node
 *  stop deadline. #29953727 bounded the Helia stop, but netClient's
 *  teardown then awaits `node.stop()` UNBOUNDED inside its finally —
 *  a hung libp2p stop (wedged transport listener close, stalled
 *  circuit-relay reservation teardown on a WT-less Safari) strands
 *  the shared node forever: React remounts pile up ghost peers /
 *  listeners, and `stop()` never resolves (GameScene unmount hangs).
 *  Healthy stops land in ms; past the deadline we warn + resolve so
 *  teardown completes (the node is abandoned — a late-settling stop
 *  is harmless, transports close when its internals settle).
 *  Never throws: rejecting/sync-throwing stops are swallowed exactly
 *  as the old `.catch()` callers did. Timer unref'd. Pure race,
 *  unit-tested with injected stop fns. */
export const NODE_STOP_DEADLINE_MS = 10_000;

/** Per-peer RTT ping budget for measurePeerRtts (#29953763): every
 *  spawn-near-closest ping races this; a hung ping stream drops the
 *  peer from the measurement instead of stalling join. */
export const RTT_PING_DEADLINE_MS = 2_000;
const PEER_RTT_REFRESH_MS = 6_000;

/** One peer's whole RTT measurement under ONE shared deadline
 *  (#29953765): tries each attempt (ping by PeerId, then by conn addr)
 *  with an AbortSignal that fires at the REMAINING budget, racing each
 *  attempt so a signal-ignoring wedged ping still resolves null in
 *  time. The old shape raced every attempt at the full 2s with NO
 *  signal — a wedged stream leaked per peer and the serial fallback
 *  doubled join latency to 4s/peer. Here the cap is per-peer TOTAL:
 *  a fast first failure still gets its fallback inside the budget, a
 *  budget-eating hang gets none. Never throws; non-finite/negative
 *  results count as failures; invalid deadline fails closed (null,
 *  no attempt) instead of hanging join. Pure race, unit-tested with
 *  injected attempt fns. */
export async function measureOnePeerRtt(
  attempts: readonly ((signal: AbortSignal) => Promise<number>)[],
  deadlineMs: number = RTT_PING_DEADLINE_MS,
): Promise<number | null> {
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) return null;
  const startedAt = Date.now();
  for (const attempt of attempts ?? []) {
    const remaining = deadlineMs - (Date.now() - startedAt);
    if (remaining <= 0) break;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rtt = await Promise.race([
        Promise.resolve().then(() => attempt(controller.signal)).then(
          (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null),
          () => null,
        ),
        new Promise<null>((res) => {
          timer = setTimeout(() => { controller.abort(); res(null); }, remaining);
          (timer as { unref?: () => void }).unref?.();
        }),
      ]);
      if (rtt !== null) return rtt;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  return null;
}

/** Lane-0 #29953729 (Safari-chain boot leg): libp2p node START
 *  deadline. The deadline chain closed store-open (#29953720),
 *  Helia mount (#29953724), seeding walk (#29953725), Helia stop
 *  (#29953727) and node stop (#29953728) — but `start()` still
 *  awaited `createLibp2p` UNBOUNDED on both paths (primary +
 *  the UnsupportedListenAddressesError dial-only retry). A hung
 *  create (wedged transport/listener constructor, stalled service
 *  start — the Safari-class shapes this chain exists for) strands
 *  start() forever: no node, no retry, no reuse — the tab sits at
 *  CONNECTING with zero console errors and zero recovery (caller
 *  finally runs only on settle; React sees a pending promise
 *  forever, unmount cannot interrupt it). Healthy starts land in
 *  0.1–3s even under SwiftShader load; past the deadline we warn,
 *  stop the late node when it lands (abandoned ghost otherwise),
 *  and surface ONE named error through the normal start-failure
 *  path so the in-game hint can name the missing capability
 *  instead of a silent nothing. Deadline is generous because a
 *  slow-but-healthy start under load must never be killed. */
export const NODE_START_DEADLINE_MS = 45_000;

/** Race `create()` against the start deadline (#29953729).
 *  Resolves with the created node when create settles in time
 *  (create rejections propagate unchanged — the
 *  UnsupportedListenAddressesError retry depends on them);
 *  on timeout, warns, best-effort stops the late-landing node
 *  (so an abandoned ghost cannot squat listens/ghost-publish),
 *  and rejects with a named `NodeStartTimeoutError` whose
 *  message carries the deadline + `UnsupportedListenAddresses`
 *  context for the start-failure classifier. Never hangs. */
export async function withNodeStartDeadline<T extends { stop(): Promise<void> | void }>(
  create: () => Promise<T>,
  deadlineMs: number = NODE_START_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const createP = Promise.resolve().then(create);
  // Late-landing node cleanup: attached BEFORE the race so a node
  // landing after the deadline is stopped even though the caller
  // already moved on (bounded #29953728 stop shape — never hangs
  // the cleanup itself; rejection swallowed: start already failed).
  createP.then(async (late) => {
    if (timedOut) { try { await withNodeStopDeadline(async () => { await late.stop(); }); } catch { /* start already surfaced */ } }
  }, () => undefined).catch(() => undefined);
  let timedOut = false;
  try {
    return await Promise.race([
      createP,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          console.warn(`[netClient] libp2p node start timed out after ${deadlineMs}ms — surfacing start failure (late node will be stopped)`);
          const e = new Error(`NodeStartTimeoutError: createLibp2p did not settle within ${deadlineMs}ms (possible UnsupportedListenAddressesError-class stall: no listen completed)`);
          e.name = 'NodeStartTimeoutError';
          reject(e);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function withNodeStopDeadline(
  stop: () => Promise<void>,
  deadlineMs: number = NODE_STOP_DEADLINE_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(stop),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] libp2p node stop timed out after ${deadlineMs}ms — proceeding (abandoned node; late stop is harmless)`);
          resolve();
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch { /* a rejecting/throwing stop must never strand teardown */ }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** BUG-39 (#29953694, QA @f2e9080 P2): safe string coercion for values
 *  libp2p may hand back unsettled during join (a connection whose
 *  `remoteAddr`/`remotePeer` is not yet populated, a peerstore entry
 *  with no address, a `status.transports` read before first emit).
 *  The sky gateway peer logged `Cannot read properties of undefined
 *  (reading 'includes')` as an uncaught pageerror x2 during join
 *  (castle peer + every other leg: 0) — the slow SwiftShader loopback
 *  path settling connections slower than the scans that read them.
 *  Every `.includes(`/`.split(` receiver in this module now routes
 *  through here (or an explicit `typeof === 'string'` guard): a
 *  missing/non-string value reads as '' -> no label, no gate pass,
 *  no dial target — never a throw. Pure + unit-pinned. */
export function addrString(v: unknown): string {
  return typeof v === 'string' ? v : v != null && typeof (v as { toString?: unknown }).toString === 'function' ? String(v) : '';
}

/** BUG-39: the string form of a connection's remote addr ('' when the
 *  conn has not settled one yet) — the only way the join-time scans
 *  may read `remoteAddr`. Pure + unit-pinned. */
export function connAddrString(conn: { remoteAddr?: unknown } | null | undefined): string {
  return conn ? addrString(conn.remoteAddr) : '';
}

/** BUG-39: the string form of a connection's remote peer id ('' when
 *  unsettled) — canonicalises to '' which no roster gate admits. */
export function connPeerIdString(conn: { remotePeer?: unknown } | null | undefined): string {
  return conn ? addrString(conn.remotePeer) : '';
}

/** Per-peer connection-evidence snapshot for the 120s-relay-limit
 *  diagnosis (BUG-QA-19-2 / BUG-QA-963-2 follow-up, human clue
 *  2026-12-15 ~23:35 CET: roster lost at +128s sky / +146.5s castle
 *  mirror ≈ Circuit Relay v2 default ConnectionDurationLimit 120s).
 *  Built from the REAL upstream @libp2p/interface@3.4.0 Connection
 *  shape (verified in node_modules): `direct: boolean` +
 *  `limits?: { bytes?: bigint, seconds?: number }` (seconds is a
 *  LIVE countdown getter — LimitTracker.getLimits() in
 *  @libp2p/circuit-relay-v2@4.2.x reports seconds-remaining, so a
 *  relayed leg about to hit the 120s cutoff reads ~0). There is NO
 *  `.limited`/`.transient` field on Connection — the stress
 *  s2-probe's `limited` read was always false; do not reintroduce it. */
export interface PeerConnEvidence {
  /** canonical peer id */
  peerId: string;
  /** transport labels for this peer's conns (transportLabel) */
  transports: string[];
  /** ANY conn is direct (upstream `direct:true` — not via relay) */
  direct: boolean;
  /** ANY conn proved direct browser<->browser WebRTC (isDirectWebrtcConnAddr) */
  directWebrtc: boolean;
  /** ANY conn carries relay limits (will be closed at the limit) */
  limited: boolean;
  /** min seconds-remaining across this peer's limited conns (live countdown; null = no limit / unreadable) */
  limitSecondsLeft: number | null;
  /** min bytes-remaining across this peer's limited conns (null = no limit / unreadable) */
  limitBytesLeft: number | null;
}

/** Pure: fold raw connection records into per-peer evidence.
 *  `conns` entries are duck-typed upstream Connection shapes
 *  ({ remotePeer?, remoteAddr?, direct?, limits? }) — fields are
 *  read defensively (junk/negative/NaN limits read as null, never
 *  throw); ids are canonicalised and ''/self/relay filtering is
 *  the CALLER's job (the summarizer must not silently drop a peer
 *  a diagnosis is looking for). addr classification uses the same
 *  predicates as transportLabel/isDirectWebrtcConnAddr so the
diagnostic can never disagree with the pill. Exported for tests. */
export function summarizeConnEvidence(
  conns: readonly { remotePeer?: unknown; remoteAddr?: unknown; direct?: unknown; limits?: { bytes?: unknown; seconds?: unknown } | null }[] | null | undefined,
): PeerConnEvidence[] {
  const byPeer = new Map<string, PeerConnEvidence>();
  for (const c of conns ?? []) {
    const peerId = canonicalPeerId(connPeerIdString(c as { remotePeer?: unknown }));
    if (!peerId) continue;
    const addr = connAddrString(c as { remoteAddr?: unknown });
    let e = byPeer.get(peerId);
    if (!e) {
      e = { peerId, transports: [], direct: false, directWebrtc: false, limited: false, limitSecondsLeft: null, limitBytesLeft: null };
      byPeer.set(peerId, e);
    }
    for (const l of transportLabel(addr ? [{ toString: () => addr }] : [])) if (e.transports.indexOf(l) < 0) e.transports.push(l);
    if ((c as { direct?: unknown }).direct === true) e.direct = true;
    if (isDirectWebrtcConnAddr(addr)) e.directWebrtc = true;
    const lim = (c as { limits?: { bytes?: unknown; seconds?: unknown } | null }).limits;
    if (lim != null) {
      e.limited = true;
      const sec = typeof lim.seconds === 'number' && Number.isFinite(lim.seconds) && lim.seconds >= 0 ? lim.seconds : null;
      if (sec !== null) e.limitSecondsLeft = e.limitSecondsLeft === null ? sec : Math.min(e.limitSecondsLeft, sec);
      let byt: number | null = null;
      if (typeof lim.bytes === 'bigint') byt = lim.bytes >= 0n ? Number(lim.bytes) : null;
      else if (typeof lim.bytes === 'number' && Number.isFinite(lim.bytes) && lim.bytes >= 0) byt = lim.bytes;
      if (byt !== null) e.limitBytesLeft = e.limitBytesLeft === null ? byt : Math.min(e.limitBytesLeft, byt);
    }
  }
  return [...byPeer.values()];
}

export const GOOD_LINK_MAX_RTT_MS = 250;
export const LOW_RELAY_LIMIT_SECONDS = 25;

export function classifyLinkQuality(input: {
  playerPeers: number;
  liveStatePeers: number;
  directWebrtcPeers: number;
  bestPeerRttMs?: number | null;
  connEvidence?: readonly PeerConnEvidence[] | null;
}): 'none' | 'connecting' | 'good' | 'poor' {
  const { playerPeers, liveStatePeers, directWebrtcPeers, bestPeerRttMs, connEvidence } = input;
  if (playerPeers <= 0) return 'none';
  if (bestPeerRttMs != null && Number.isFinite(bestPeerRttMs) && bestPeerRttMs > GOOD_LINK_MAX_RTT_MS) return 'poor';
  // A live direct WebRTC DataChannel with acceptable RTT is playable even when
  // both simultaneous joiners are still inside the warmup pen (liveStatePeers=0).
  if (directWebrtcPeers > 0) return 'good';
  if (liveStatePeers <= 0) return 'connecting';
  const relayExpiring = connEvidence?.some((e) =>
    !e.directWebrtc && e.limited && e.limitSecondsLeft !== null && e.limitSecondsLeft <= LOW_RELAY_LIMIT_SECONDS,
  );
  return relayExpiring ? 'poor' : 'good';
}

export interface NetStatus {
  /** 'online' only once actually connected to a bootstrap/relay peer. */
  state: 'connecting' | 'online' | 'offline' | 'error';
  peerId: string;
  /** connections to bootstrap/relay peers (incl. Kubo) — NOT players. */
  relayPeers: number;
  /**
   * Other PLAYER peers in the game topic: union of the app-reported
   * roster, direct connection peers and gossipsub topic peers, minus
   * bootstrap/relay peers and self (QA BUG-8/BUG-28 — see
   * `playerPeerIds`: the roster is a floor, so a transiently-empty
   * mesh/subscriber/connection set can never flip the pill to
   * CONNECTING/0 under a live roster).
   */
  playerPeers: number;
  /** Distinct remote players whose gameplay state has reached the roster. */
  liveStatePeers?: number;
  /** Lowest measured RTT among connected player peers. */
  bestPeerRttMs?: number | null;
  linkQuality?: ReturnType<typeof classifyLinkQuality>;
  /** gossipsub subscribers on the game topic (incl. relay/Kubo, excl. self). Diagnostics. */
  topicPeers: number;
  /** #29953766 JOINING GATE: true only once THIS node's gossipsub
   *  `subscribe(topic)` leg actually landed (safePubsubWire verdict
   *  true) — attempted-but-thrown subscribes read false honestly.
   *  Lane-1's join overlay gates entry on node+online+topicJoined
   *  (see src/lib/joinGate.ts); a fast dial-only degrade keeps
   *  false forever so the gate times out to labelled offline play
   *  instead of a silent half-connected tank. Optional so Lane-1
   *  status literals that predate the gate keep compiling;
   *  undefined reads as not-joined (fail-closed) in joinGate. */
  topicJoined?: boolean;
  /** total connections (back-compat: relayPeers + directly-connected players). Kept for diagnostics (`:peers:` field); playerPeers is the honest player count. */
  peers: number;
  /** e.g. 'wss', 'webrtc', 'circuit-relay', 'webtransport' */
  transports: string[];
  /** last bootstrap dial error, surfaced instead of silently swallowed. */
  error?: string;
  /** BUG-2: in-browser Helia/Bitswap seeding diagnostics. */
  ipfsCid: string | null;
  ipfsSeeded: boolean;
  /** BUG-2 live half: CIDs proven stored mid-walk (incremental); walkIncomplete when the deadline cut the walk short. */
  ipfsBlocksSeeded?: number;
  ipfsWalkIncomplete?: boolean;
  blocksFetched: number;
  bytesFetched: number;
  blocksServed: number;
  bytesServed: number;
  /** JOINING DIAGNOSTICS (#29953767): rich display snapshot for the
   *  joining screen — per-bootstrap connect states, reservation/hop
   *  evidence, topic/player counts, direct-WebRTC peer count, Helia
   *  CID + fetched/served split by source. Emitted at most ~4 Hz;
   *  the last snapshot rides along unchanged between ticks. Display
   *  ONLY: joinGate never gates on it. Optional so Lane-1 status
   *  literals that predate the diag keep compiling. Honest zeros
   *  until the underlying signals land (see src/lib/joinDiag.ts). */
  joinDiag?: JoinDiag;
  /** 120s-limit diagnosis (#29953790): per-player-peer conn
   *  evidence — direct vs relayed, live relay-limit countdown
   *  (`limitSecondsLeft`, the Circuit Relay v2 120s cutoff reading
   *  down in real time), direct-WebRTC proof. Additive/diagnostic
   *  only; no gate reads it. Refreshed in refreshPeers (≤4 Hz with
   *  the diag tick rides the last snapshot between ticks).
   *  Optional so Lane-1 status literals keep compiling; undefined
   *  reads as no-evidence. */
  connEvidence?: PeerConnEvidence[];
  /** Rolling-greeter role of this peer (Phase-1); HUD/diagnostics only. */
  greeterRole?: 'member' | 'greeter-active' | 'greeter-draining';
  /** True once a member intentionally released its bootstrap relay
   *  after forming >=3 direct WebRTC peers (ephemeral relay lifecycle).
   *  `state` stays 'online' while direct peers remain — see refreshPeers. */
  relayReleased?: boolean;
  /** Peers currently tracked by the vicinity mesh (known positions). */
  vicinityPeers?: number;
  /** Newest accepted signed upgrade manifest awaiting/ready after
   *  prefetch (Phase-1); null when up-to-date. Reload is the caller's
   *  decision — this layer only pre-seeds blocks. */
  pendingUpgrade?: { version: string; rootCid: string; ready: boolean } | null;
}

const emptyIpfsStats = (): IpfsSeedStats => ({
  cid: null, seeded: false, blocksSeeded: 0, walkIncomplete: false, blocksFetched: 0, bytesFetched: 0, blocksFetchedGateway: 0, bytesFetchedGateway: 0, blocksFetchedBitswap: 0, bytesFetchedBitswap: 0, blocksServed: 0, bytesServed: 0,
});

export interface NetClient {
  start(): Promise<void>;
  stop(): Promise<void>;
  publish(msg: NetMessage): void;
  onStatus(cb: (s: NetStatus) => void): () => void;
  /**
   * QA BUG-8: report player peer ids learned outside the transport
   * layer (the RemoteWorld roster — peers whose `state` we have
   * actually received). Unioned into the player count: gossipsub
   * mesh/subscriber sets are unreliable with floodPublish through a
   * forwarding-only relay (Kubo), where messages flow but neither set
   * lists the peer. Self/relay ids are filtered out internally.
   */
  reportPlayers(peerIds: string[]): void;
  /**
   * #29953763 SPAWN-NEAR-CLOSEST: measured RTT (ms) per connected
   * player peer (libp2p ping service), best connection per peer.
   * Relay legs preferred-direct as `direct` (isDirectWebrtcConnAddr).
   * Never throws; empty before the node is up / all pings failed.
   */
  measurePeerRtts(): Promise<{ peerId: string; rttMs: number; direct: boolean }[]>;
  /** BUG-QA-19-2 (QA @19ce341 cross-host): canonical ids of player
   *  peers with ANY live transport-level evidence right now — a
   *  direct connection, a gossipsub mesh peer, or a known topic
   *  subscriber (the same union `playerPeers` displays). Empty
   *  before the node is up. Never throws. GameScene consults this
   *  before pruning a silent roster entry: a peer pruned while
   *  this set still names it is a one-sided roster loss (QA: the
   *  losing leg's transports had collapsed to relay-only — the
   *  REVERSE direction was fine because relay evidence still
   *  counts — while the reciprocal leg still rostered it), so the
   *  prune is deferred in that case (see `deferPruneWhileConnected`
   *  in remoteWorld.ts). */
  connectedPlayerPeerIds(): string[];
  /** 120s-relay-limit diagnosis (#29953790): per-player-peer conn
   *  evidence (direct vs limited-relayed + live limit countdown +
   *  direct-WebRTC proof) from CURRENT connections. Same union
   *  scope as connectedPlayerPeerIds (self/bootstrappers excluded).
   *  Never throws; empty before node up / after stop. */
  connEvidence(): PeerConnEvidence[];
}

export interface NetClientOptions {
  /** explicit bootstrap multiaddrs (defaults to skyloft Kubo over Tailscale) */
  bootstrapList?: string[];
  /** extra peer-discovery topics (defaults to `discoveryTopicsFor(topic)`: the separate low-frequency discovery channel + the game topic — see DISCOVERY_TOPIC) */
  discoveryTopics?: string[];
  /** gossipsub topic for game messages */
  topic?: string;
  /**
   * Lane-0 #29953770 (S2 leg 1 slice 2, spatial sharding infra):
   * optional peer-position oracle. When set, `publish` routes a
   * `state` message to its spatial shard topic (see `spatialTopicFor`)
   * instead of the single game topic, and the client subscribes to the
   * 3×3 chunk neighbourhood around the latest reported position
   * (recomputed from the oracle each publish tick + on a 1 Hz timer).
   * UNSET (production default until the S2 partition gate passes)
   * ⇒ behaviour is byte-identical to today: one `tank2tank/v1` topic,
   * all peers mesh as before. Event kinds (`fire`/`hit`/`wallHit`/…)
   * are NEVER sharded — combat reach (≈70 u shell range) is far
   * inside a 3×3-neighbourhood's coverage, and events publish to the
   * plain game topic where every nearby peer is subscribed via its
   * own neighbourhood. The oracle must be cheap and never throw
   * (a throw ⇒ falls back to the plain topic for that tick).
   */
  spatialPosition?: () => { x: number; z: number } | null;
  /** Spatial shard size in world units (default `SPATIAL_SHARD_WORLD`).
   *  Must match what every peer in the shard uses — a mismatched peer
   *  publishes to topics nobody subscribes (its `state` is simply
   *  never received; events still flow on the plain topic). */
  spatialShardWorld?: number;
  /** Optional persisted Ed25519 PrivateKey so reloading the same browser tab
   *  keeps the exact same libp2p PeerID instead of spawning a new peer. */
  privateKey?: PrivateKey;
}

/**
 * skyloft Kubo bootstrap (QA BUG-1 @ 7eec1f3, fixed #6): the WebTransport
 * addr FIRST. Kubo's public IPv6 `udp/4001/quic-v1/webtransport` swarm
 * addr (certhash-pinned self-signed certs) is dialable from ANY origin —
 * including the canonical HTTPS gateway origin (:8452), from which the
 * old sole `ws://` addr was Mixed-Content-blocked forever (castle peer
 * stuck `connecting:0`). Verified #6 live: single HTTPS peer online in
 * ~7s, two HTTPS peers meshed both ways, and skyloft↔hyrulecastle
 * simultaneous HTTPS peers saw each other (remote=1). The `ws://` addr
 * stays as a fallback for HTTP/loopback origins (filtered out on secure
 * origins by `usableBootstrap`, below, so HTTPS pages never attempt a
 * blocked ws dial). QA BUG-21 (@b425b33): the Tailscale :8453 WSS
 * addr was REMOVED from all three bootstrap sources on the belief it
 * was dead host-side — that belief came from plain-GET 404 probes,
 * which are NORMAL for a WebSocket-upgrade endpoint (the human
 * directive warned of exactly this misdiagnosis). Live-probed
 * 2026-12-15 (#29953651): WS upgrade → `101 Switching Protocols` +
 * `/multistream/1.0.0`, and a real js-libp2p dial to Kubo over
 * :8453-only completes in 352ms. It is therefore RESTORED here as
 * the zero-expiry fallback (Tailscale Serve certs auto-renew — no
 * 14-day WebTransport certhash rotation can strand players), second
 * after the WebTransport addr. Kept in sync with
 * public/bootstrap.json (shipped inside the CID) AND
 * docs/deploy/bootstrap.json — netClient.test.ts fails if any of
 * the three drift (BUG-13/21).
 */
export const DEFAULT_BOOTSTRAP: string[] = [
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4001/quic-v1/webtransport/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/certhash/uEiDBPhcoHKpOMx3nttCciVQHv7aYiZ52st5c-He2fJbavw/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/dns4/skyloft.tailb6874b.ts.net/tcp/8453/wss/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/4002/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  // Skyloft Kubo's udp/4101 + Caddy :443 addrs (live 2026-12-16: the
  // dedicated go-libp2p relay daemon was retired and Kubo's own relay
  // service tuned up instead — MaxReservations 3000, ConnMgr 2000/4500
  // in kubo.nix; same Kubo PeerID + swarm certhashes as udp/4001).
  // WSS via Caddy tls/ws + WebTransport/WebRTC-Direct on udp/4101 (OCI
  // VCN ingress open on 4101, dropped on IPv4 4001), both families.
  // Certhashes rotate on Kubo restart — re-paste after restart.
  '/ip4/143.47.53.175/tcp/443/tls/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/tcp/443/tls/ws/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/certhash/uEiDBPhcoHKpOMx3nttCciVQHv7aYiZ52st5c-He2fJbavw/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip4/143.47.53.175/udp/4101/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/quic-v1/webtransport/certhash/uEiA_XKk_z_ZKMrXm46kVyNoew_5IdeX_U3kBumAucErceg/certhash/uEiDBPhcoHKpOMx3nttCciVQHv7aYiZ52st5c-He2fJbavw/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  '/ip6/2603:c027:8700:c37e:0:531d:cd87:4b3f/udp/4101/webrtc-direct/certhash/uEiBR29lUhoJiwZXdl0hza1epM_QGRItm7uRlTx2T6wjMxg/p2p/12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ',
  // HUMAN DIRECTIVE 2026-12-15 ~14:25 CET (tap the public fleet,
  // skyloft-first): Amino bootstrappers AFTER skyloft as discovery
  // fallbacks — re-resolved live 2026-12-15 from `_dnsaddr.bootstrap.
  // libp2p.io` TXT (dig TXT, then each <h>.bootstrap.libp2p.io TXT:
  // sg1/sv15/am6/ny5 — the four current entries, verbatim) and
  // live-proved from skyloft Kubo (all four `swarm/connect` success;
  // peerstore addrs are TCP/QUIC/WT/WSS e.g. sg1 `/dns4/sing-1.
  // bootstrap.ipni.io/tcp/4443/wss`). The `/dnsaddr/<host>/p2p/<id>`
  // form is the upstream-published shape: js-libp2p's DEFAULT
  // connection-manager `dnsaddrResolver` (connection-manager/index.js:
  // `resolvers ?? { dnsaddr: dnsaddrResolver }`) DoH-resolves each
  // host's TXT per dial and dials the concrete wss/wt addrs — so the
  // list self-refreshes when the fleet rotates hosts, no re-pin.
  // Discovery ONLY: `circuitListenAddrs` excludes `/dnsaddr/`
  // (never a relay reservation against publics — etiquette + they
  // are not our relays) and the upgrade target-1 leg gates on the
  // same predicate. Their peer ids enter `bootstrapPeerIds` only
  // via CONCRETE dialled addrs (collectBootstrapIds matches the
  // trailing `/p2p/<id>` of the dnsaddr form too — that is correct
  // roster hygiene: a connected bootstrapper is never a "player";
  // but no reservation is ever attempted against it, see above).
  '/dnsaddr/sg1.bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt',
  '/dnsaddr/sv15.bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN',
  '/dnsaddr/am6.bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb',
  '/dnsaddr/ny5.bootstrap.libp2p.io/p2p/QmQCU2EcMqAqQPR2i9bChDtGNJchTbq5TbXJJ16u19uLTa',
];

/** Public Amino bootstrappers (entries 10-13 of DEFAULT_BOOTSTRAP) —
 *  the `/dnsaddr/<host>/p2p/<id>` fleet forms. Pure predicate (`/dnsaddr/`
 *  anywhere in the addr) shared by the relay-reservation gates:
 *  publics are discovery fallbacks ONLY (directive 2026-12-15 ~14:25
 *  CET) — never a circuit listen/reservation, never an upgrade
 *  signalling target. Exported for tests. */
export function isPublicBootstrapAddr(v: unknown): boolean {
  return typeof v === 'string' && v.includes('/dnsaddr/');
}

/** Public STUN servers for direct browser<->browser WebRTC (directive P0-3). */
export const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/** Kubo peer id — connections to it are 'relay', everyone else is a player.
 *  Declared HERE (above the BUG-23 predicates that consume it,
 *  #29956397) — was mid-file beside `samePeer`, which reads it the same. */
const KUBO_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

/** BUG-23 dead leg (live-probed #29953650 + QUICK CHECKS 2026-12-15
 *  ~23:45 CET): Kubo's IPv4 WebTransport addr on skyloft
 *  (`/ip4/143.47.53.175/udp/4001/…/webtransport/…`) is browser-dead —
 *  OCI has no IPv4 ingress on Kubo udp/4001, so every dial dies
 *  ERR_QUIC_PROTOCOL_ERROR/idle-timeout while the identical-certhash
 *  IPv6 twin connects. The drop is scoped to that exact host+port
 *  (NOT an ip4/WebTransport property): Kubo's udp/4101
 *  primary rides the SAME host + certhash
 *  (`/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/certhash/…`,
 *  prep v2.2 locks udp/4101 v4+v6) and must be admitted; ip6 WT on
 *  any port (incl. Kubo's live udp/4001) and ip4 webrtc-direct are
 *  untouched. Single predicate shared by admission
 *  (`isBrowserDialableBootstrapAddr`) and the dial gater
 *  (`shouldDenyDial`, #29956393) so the two gates cannot drift.
 *  Exported for tests. */
export function isKuboDeadIp4WebTransportAddr(v: unknown): boolean {
  return typeof v === 'string'
    && /^\/ip4\/143\.47\.53\.175(?:\/ipcidr\/[^/]+)?\/udp\/4001\//.test(v)
    && /\/webtransport(\/|$)/.test(v);
}

/** Lane 0 #29956397 (QUICK CHECK #1 downstream audit #8): the Kubo
 *  dead-WT drop, transport-shape complete. The ip4 predicate above
 *  fires only at the addr PREFIX (`^/ip4/<host>/udp/4001/…`) — but a
 *  peerstore/identify-resolved RELAYED form (`<Kubo ip4-WT>/p2p/
 *  <Kubo>/p2p-circuit/webrtc/p2p/<player>`, the node-leg/joinDiag
 *  `classifyBootstrapAddr` shape for a relayed Kubo conn) buries the
 *  dead underlay mid-string, so neither gate dropped it and every
 *  DCUtR redial burned a round on a leg OCI never answers (the
 *  #29956393 class, one prefix over — its RELAYED positive control
 *  used the LIVE relay@4101 underlay, leaving the Kubo-relayed twin
 *  unpinned). Scoping stays tight, NOT a blanket substring:
 *  `isKuboDeadIp4WebTransportAddr` anywhere in the addr AND the
 *  `/p2p/<id>` immediately following the `/webtransport/` segment
 *  run must be KUBO's own peer id. The prefix form is already
 *  covered by clause 1 (peer-id independent, #29956393); clause 2
 *  adds the non-prefix shapes a peerstore/identify payload can
 *  carry (encapsulated/relayed forms whose dead underlay is not at
 *  string start — publisher-controlled strings). A non-prefix
 *  lookalike whose following id is a PLAYER stays admitted (only
 *  the real Kubo relay form is network-dead). The lazy match stops
 *  at the FIRST `/p2p/` after `/webtransport/` (Kubo emits exactly
 *  2 certhash segments there). Single predicate shared by admission
 *  + gater like `isKuboDeadIp4WebTransportAddr`. Relay @4101 (plain
 *  + relayed), dns-host WT, ip4 webrtc-direct, ip6 WT, /tls/ws
 *  untouched. Pure. Exported. */
export function isKuboDeadWebTransportAddr(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  if (isKuboDeadIp4WebTransportAddr(v)) return true;
  const m = /\/ip4\/143\.47\.53\.175(?:\/ipcidr\/[^/]+)?\/udp\/4001\/.*?\/webtransport\/.*?\/p2p\/([^/]+)/.exec(v);
  return !!m && canonicalPeerId(m[1]) === KUBO_PEER_ID;
}

/** Lane 0 #29956394 (QUICK CHECK #1 downstream audit #5): is this a
 *  WebTransport addr NO upstream transport can claim? The pinned
 *  `@libp2p/webtransport@6.0.50` `dialFilter` (transport.js:224-234)
 *  admits iff `WebTransport.exactMatch(ma) && certhashes.length > 0`,
 *  and the matcher `_WebTransport = and(_QUIC_V1, code(CODE_WEBTRANSPORT),
 *  optional(certhash)...)` requires the `/quic-v1/` segment BEFORE
 *  `/webtransport/` (live-probed installed matcher: relay ip4 WT@4101
 *  pinned WITH quic-v1 true, the same addr WITHOUT quic-v1 false;
 *  quic-v0 not wired either). The certhash leg alone (#29956391/92)
 *  therefore admitted `/udp/4101/webtransport/certhash/…` + quic-v0
 *  forms — stillborn at every dial path, the BUG-23 class one segment
 *  over. #29956396 (audit #7): >2 certhash segments also fail
 *  `exactMatch` (the matcher allows at most 2 `optional(certhash)` —
 *  live-probed: 1-hash true, 2-hash true, 3-hash false) while this
 *  predicate admitted them; audit #6 left the WT twin as the known
 *  residual — mirror the #29956395 WRD ≤2 rule here (Kubo emits
 *  exactly 2; do not regress the Kubo ip4-WT
 *  scope: Kubo dead host+4001 still drops FIRST via
 *  `isKuboDeadIp4WebTransportAddr`).
 *  Single predicate shared by admission
 *  (`isBrowserDialableBootstrapAddr`) and the gater (`shouldDenyDial`)
 *  like `isKuboDeadIp4WebTransportAddr`. Relay ip4/ip6 WT@4101 WITH
 *  quic-v1 + pin, Kubo ip6 WT@4001, /tls/ws legs untouched. Pure.
 *  Exported for tests.
 *  #29956398 (audit #9): the matcher rides `_QUIC_V1` = `_UDP` +
 *  quic-v1, so the run must be contiguous
 *  `/udp/<port>/quic-v1/webtransport/` — a port-less quic-v1 WT
 *  (or a tcp-underlay WT with the port elsewhere) exact-matches no
 *  transport (live-probed installed matcher) while the old tail-only
 *  check admitted it. All live forms carry the udp port. */
/** Segments strictly after the first `/seq/` value run start in
 *  `addr` (the addr split on `/`). Audit-#13 helper (#29956402 —
 *  segment-exact, no regex drift across the predicates below). */
function segsAfter(addr: string, seq: string): string[] {
  const segs = addr.split('/');
  const i = segs.indexOf(seq);
  return i >= 0 ? segs.slice(i + 1) : [];
}

/** Exact count of segment `seq` in `addr`. Audit-#13 helper. */
function countSeg(addr: string, seq: string): number {
  return addr.split('/').filter((s) => s === seq).length;
}

/** Longest `/certhash/<v>` run in `after` (segments after the
 *  transport segment, values are the non-empty slot following each
 *  `certhash`). The upstream matcher admits certhashes ONLY as the
 *  ≤2-slot run directly after the transport segment — a hash after
 *  `/p2p/<id>` (or after a second transport segment) exact-matches
 *  nothing. Audit-#13 helper. */
function certhashRunAfter(after: readonly string[]): number {
  let n = 0;
  for (let i = 0; i + 1 < after.length && after[i] === 'certhash' && after[i + 1] !== ''; i += 2) n++;
  return n;
}

/** `/p2p/<v>` tails in `after` (segments after the transport run):
 *  a bare bootstrap addr carries at most ONE (the destination peer).
 *  A second bare `/p2p/` exact-matches no matcher. Circuit-relayed
 *  forms are resolved by the `/p2p-circuit` boundary (callers pass
 *  only the pre-circuit part). Audit-#13 helper. */
function p2pCountAfter(after: readonly string[]): number {
  let n = 0;
  for (let i = 0; i + 1 < after.length; i++) if (after[i] === 'p2p' && after[i + 1] !== '') n++;
  return n;
}

/** Lane 0 #29956404 (QUICK CHECK #1 downstream audit #15): the strict
 *  tail-shape leg for the three unclaimable predicates. The upstream
 *  matchers are FULL-SEQUENCE token lists — after the transport
 *  segment (+ its ≤2 `/certhash/<v>` run for WT/WRD) only an optional
 *  single `/p2p/<id>` may follow, then END. Live-probed installed
 *  matcher 3.0.2: a valid-but-misplaced segment interposed in that
 *  tail (`/certhash/A/sni/<v>/p2p/<id>`, `/certhash/A/ws/p2p/<id>`,
 *  `/ws/certhash/A/p2p/<id>`, `/ws/sni/<v>/p2p/<id>`, a doubled
 *  `/udp/` after the hash) exact-matches NOTHING on every transport
 *  twin (WT/WRD/WebSockets/WebSocketsSecure), yet the count/run legs
 *  of audits #13/#14 admitted them (stillborn dials, the audit-#13
 *  class one position over). Unknown-protocol garbage never reaches
 *  the string gates (`multiaddr()` throws at parse — probed), so the
 *  residual class is exactly these valid-segment interposes + any
 *  segment trailing the destination `/p2p/<id>`. Rule: `after` must
 *  be exactly `[certhash-run pairs] [/p2p/<v>]` and nothing else
 *  (`p2p` absent = destination-less, owned by other legs). Scoped
 *  to the pre-`/p2p-circuit` head by callers, so a relayed form's
 *  single underlay tail passes. `allowCerthashRun` is transport-
 *  exact: WT/WRD matchers carry the optional certhash slots, the
 *  WS/WSS matchers carry NONE — `/certhash/<v>` after a ws tail is
 *  itself an interpose (live-probed NONE). Pure. */
function transportTailUnclaimable(after: readonly string[], allowCerthashRun: boolean): boolean {
  let i = 0;
  if (allowCerthashRun) {
    while (i + 1 < after.length && after[i] === 'certhash' && after[i + 1] !== '') i += 2;
  }
  if (after[i] === 'p2p' && after[i + 1] !== '' && after[i + 1] !== undefined) i += 2;
  return i !== after.length;
}

/** Lane 0 #29956403 (QUICK CHECK #1 downstream audit #14): does the
 *  pre-circuit `head` carry a `/p2p/<v>` segment BEFORE the transport
 *  run (the segment at `transportIdx`)? The upstream matchers are
 *  anchored at the addr START (`_WebTransport = and(_QUIC_V1,
 *  webtransport, …)` rides `_IP_OR_DOMAIN` = host-first —
 *  live-probed installed matcher 3.0.2: the plain relay form
 *  exact-matches TRUE, the same form encapsulated behind
 *  `/webrtc/p2p/<player>/…` exact-matches FALSE, while our
 *  segment-search host-run leg admitted it — a peerstore/identify
 *  encap form (the #29956397 shape) burned a stillborn dial round
 *  at admission + gater, the audit-#8/#13 class one prefix over,
 *  on EVERY transport twin: an encap relayed form
 *  (`<encap>/ip4/…/udp/4101/…/webtransport/…/p2p/<relay>/p2p-circuit/
 *  webrtc/p2p/<player>`) is claimed by NO direct transport (the
 *  circuit-relay transport claims only the `/p2p-circuit` split,
 *  whose underlay here is the encap prefix no transport dials).
 *  A RELAYED form whose head STARTS with the host run
 *  (`/ip4/…/webtransport/…/p2p/<relay>/p2p-circuit/…`) is untouched
 *  — no `/p2p/` precedes the transport there. `head` is the
 *  pre-`/p2p-circuit` part the callers already scope to. Pure. */
function hasP2pBeforeTransport(head: string, transportSeg: string): boolean {
  const segs = head.split('/');
  const t = segs.indexOf(transportSeg);
  if (t < 0) return false;
  for (let i = 0; i + 1 < t; i++) if (segs[i] === 'p2p' && segs[i + 1] !== '') return true;
  return false;
}

export function isUnclaimableWebTransportAddr(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  if (!/\/webtransport(\/|$)/.test(v)) return false;
  if (!/\/certhash\/[^/]+/.test(v)) return true;
  if ((v.match(/\/certhash\/[^/]+/g) ?? []).length > 2) return true;
  // #29956402 (audit #13): multiplicity + certhash/p2p POSITION.
  // Live-probed installed matcher 3.0.2: doubled `/webtransport/`
  // or `/quic-v1/`, doubled `/udp/`, a `/certhash/` AFTER the
  // `/p2p/<id>` tail (`/webtransport/certhash/A/p2p/<id>/certhash/B`
  // or pin-before-p2p), and a second bare `/p2p/<id>` tail all
  // exact-match NOTHING — yet the count/host-run legs admitted them
  // (stillborn dials, the audit-#5/#6 class one repeat over).
  // Scoped to the pre-`/p2p-circuit` part so a legitimately relayed
  // form (`…/webtransport/certhash/…/p2p/<relay>/p2p-circuit/webrtc/
  // p2p/<player>`) keeps its inner-relay p2p as the single tail.
  const head = v.split('/p2p-circuit')[0];
  if (countSeg(head, 'webtransport') !== 1 || countSeg(head, 'quic-v1') !== 1 || countSeg(head, 'udp') !== 1) return true;
  // #29956403 (audit #14): a `/p2p/<v>` BEFORE the transport run
  // (`/webrtc/p2p/<peer>/ip4/…/webtransport/…`) exact-matches NOTHING
  // upstream (matchers anchor host-first) — live-probed false on the
  // encap relay form while the segment-search legs below admitted it.
  if (hasP2pBeforeTransport(head, 'webtransport')) return true;
  const afterWt = segsAfter(head, 'webtransport');
  // EVERY valued certhash in the head must sit inside the ≤2-slot
  // run directly after `/webtransport/` (run === total): a hash
  // after the `/p2p/<id>` tail, or before the transport segment,
  // exact-matches nothing (live-probed, audit #13).
  const headHashes = (head.match(/\/certhash\/[^/]+/g) ?? []).length;
  const wtRun = certhashRunAfter(afterWt);
  if (wtRun === 0 || wtRun !== headHashes) return true;
  if (p2pCountAfter(afterWt) > 1) return true;
  // #29956404 (audit #15): strict tail shape — only the certhash run
  // + one optional `/p2p/<id>` may follow `/webtransport/`.
  if (transportTailUnclaimable(afterWt, true)) return true;
  // #29956398 (audit #9): `_QUIC_V1` rides `_UDP` (host + udp/port) —
  // the matcher needs the contiguous
  // host + `/udp/<port>/quic-v1/webtransport/` run (live-probed
  // installed matcher: port-less `/quic-v1/webtransport/`, host-less
  // `/udp/…`, and tcp-underlay forms exact-match false; every live
  // WT addr — Kubo ip6@4001, relay@4101 ip4/ip6/dns — carries
  // host+udp+port).
  // #29956399 (audit #10): the upstream `_IP4`/`_IP6` matchers allow an
  // OPTIONAL `/ipcidr/<v>` directly after the IP host (`_IP4 =
  // and(ip4, optional(ipcidr))`, `_IP6 = and(optional(ip6zone), ip6,
  // optional(ipcidr))` in installed @multiformats/multiaddr-matcher
  // 3.0.2) — live-probed: ip4+ipcidr, ip6+ipcidr and ip6zone WT/WRD
  // forms all exact-match TRUE, while dns+ipcidr exact-matches FALSE
  // (the `_IP_OR_DOMAIN` dns legs carry no ipcidr). The #29956398
  // host-run regex required `/udp/` IMMEDIATELY after the host value,
  // so an ipcidr-annotated ip4/ip6 WT addr (peerstore/identify form:
  // `/ip4/<h>/ipcidr/32/udp/4101/quic-v1/webtransport/certhash/…`)
  // was dropped as unclaimable though upstream claims it — the
  // QUICK CHECK #1 mirror-image (a claimable relay form drowned by
  // an over-tight gate). Allow the optional ipcidr ONLY in the
  // ip4/ip6 branch (segment-search already covers a leading
  // `/ip6zone/<z>/` prefix); dns+ipcidr stays unclaimable.
  return !/\/(?:(?:ip4|ip6)\/[^/]+(?:\/ipcidr\/[^/]+)?|(?:dns4|dns6|dns|dnsaddr)\/[^/]+)\/udp\/[^/]+\/quic-v1\/webtransport(\/|$)/.test(v);
}

/** Lane 0 #29956395 (QUICK CHECK #1 downstream audit #6): is this a
 *  webrtc-direct addr NO upstream transport can claim? The pinned
 *  `@libp2p/webrtc@8.0.2` browser `dialFilter` (transport.browser.js:116-118)
 *  = `multiaddrs.filter(WebRTCDirect.exactMatch)`, and the matcher
 *  `_WebRTCDirect = and(_UDP, code(CODE_WEBRTC_DIRECT), optional(certhash),
 *  optional(certhash), optional(p2p))` has NO quic segment (live-probed
 *  installed matcher: Kubo's live `/udp/4001/webrtc-direct/certhash/…`
 *  exact-matches true; the `/udp/4001/quic-v1/webrtc-direct/certhash/…`
 *  form false — the #29956394 WT rule mirrored onto the wrong transport
 *  in two of our own test fixtures, which admission/gater nonetheless
 *  admitted: stillborn dials). The mirror-image over-drop is also
 *  real: >2 `/certhash/` segments fail upstream `exactMatch` (each
 *  matcher allows at most 2) while our `[^/]+` pin scan admitted them.
 *  Rule: WRD dies iff it carries `/quic-v1/` or `/quic-v0/` immediately
 *  before `/webrtc-direct/` (the unclaimable-segment twin) OR more
 *  than two `/certhash/<v>/` segments. The plain pinned forms — Kubo
 *  WRD@4001, relay WRD@4101 ip4+ip6 (DEPLOY_TONIGHT Step 2), 1–2
 *  certhashes — stay admitted; the no-pin drop stays in
 *  `isBrowserDialableBootstrapAddr`/`shouldDenyDial` (upstream claims
 *  unpinned WRD then `sdp.certhash` throws, #29956392). Single
 *  predicate shared by admission + gater like the WT/Kubo predicates.
 *  Pure. Exported for tests.
 *  #29956398 (audit #9): `_WebRTCDirect` also starts with `_UDP` —
 *  require the contiguous `/udp/<port>/webrtc-direct/` run (a
 *  tcp-underlay or port-less WRD exact-matches no transport
 *  upstream, live-probed, yet passed the quic/hash legs here). */
export function isUnclaimableWebRtcDirectAddr(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  if (!/\/webrtc-direct(\/|$)/.test(v)) return false;
  if (/\/quic-v[01]\/webrtc-direct(\/|$)/.test(v)) return true;
  // #29956398 (audit #9): `_WebRTCDirect` starts with `_UDP`
  // (host + udp/port) — a tcp-underlay, port-less, or host-less WRD
  // addr exact-matches NO transport upstream (live-probed installed
  // matcher) yet passed the quic + certhash-count legs here. Require
  // the contiguous host + `/udp/<port>/webrtc-direct/` run.
  // #29956399 (audit #10): same optional-ipcidr head as the WT twin
  // above (upstream `_IP4`/`_IP6` carry `optional(ipcidr)`, dns legs
  // do not — live-probed exactMatch true for ip4/ip6+ipcidr WRD,
  // false for dns+ipcidr; ip6zone prefix already segment-matches).
  if (!/\/(?:(?:ip4|ip6)\/[^/]+(?:\/ipcidr\/[^/]+)?|(?:dns4|dns6|dns|dnsaddr)\/[^/]+)\/udp\/[^/]+\/webrtc-direct(\/|$)/.test(v)) return true;
  if ((v.match(/\/certhash\/[^/]+/g) ?? []).length > 2) return true;
  // #29956402 (audit #13): WRD mirror of the WT multiplicity +
  // certhash/p2p-position legs above (live-probed matcher 3.0.2:
  // doubled `/webrtc-direct/` or `/udp/`, a `/certhash/` after the
  // `/p2p/<id>` tail, and a second bare `/p2p/<id>` tail all
  // exact-match NOTHING). Pre-`/p2p-circuit` scoping as above.
  const head = v.split('/p2p-circuit')[0];
  if (countSeg(head, 'webrtc-direct') !== 1 || countSeg(head, 'udp') !== 1) return true;
  // #29956403 (audit #14): WRD twin of the WT encap leg above.
  if (hasP2pBeforeTransport(head, 'webrtc-direct')) return true;
  const afterWrd = segsAfter(head, 'webrtc-direct');
  // WRD twin of the WT run===total rule (hash-after-`/p2p/` dies);
  // the no-hash form (total 0, run 0) is NOT unclaimable HERE — the
  // pin-drop in admission/gater owns it (#29956392), unchanged.
  const headHashes = (head.match(/\/certhash\/[^/]+/g) ?? []).length;
  if (certhashRunAfter(afterWrd) !== headHashes) return true;
  if (p2pCountAfter(afterWrd) > 1) return true;
  // #29956404 (audit #15): strict tail shape (WRD twin).
  if (transportTailUnclaimable(afterWrd, true)) return true;
  return false;
}

/** Lane 0 #29956402 (QUICK CHECK #1 downstream audit #13): is this a
 *  WebSocket addr (`/ws` or `/wss` present) NO upstream transport can
 *  claim? `_WebSockets = and(_WEB, ws)` and `_WebSocketsSecure =
 *  or(and(_WEB, wss), and(_WEB, tls, optional(sni), ws))` are
 *  exact-shape matchers — live-probed installed matcher 3.0.2:
 *  `/wss/wss`, `/tls/wss`, `/tls/ws/wss`, `/wss/tls/ws`, stray-sni
 *  `/sni/<v>/wss`, `/tls/sni/<v>/wss`, `/ws/wss`, `/wss/ws`, and a
 *  second bare `/p2p/<id>` tail after any ws/wss tail all
 *  exact-match NOTHING. `/wss/wss` + `/tls/wss` slipped EVERY gate
 *  (no `/ws` segment for `isInsecureWsAddr` to catch; `https:` gates
 *  pass them as if secure). Rule (pre-`/p2p-circuit` part, so one
 *  relayed underlay keeps its single tail): let the ws/wss TAIL be
 *  the last `ws`/`wss` segment. The tail is claimable iff it is
 *  (a) a lone `wss` with NO other `ws`/`wss`/`tls`/`sni` segment
 *  before it, or (b) a `ws` at a WebSocketsSecure position
 *  (`isTlsSecureWsPosition`, exactly one `tls`, no stray `sni` —
 *  the #29956400/#29956401 rules) with NO `wss` segment before it;
 *  and at most one `/p2p/<v>` tail follows it. A PLAIN leading `ws`
 *  (no tls) is claimable (http origins dial it; https gates already
 *  drop it via `isInsecureWsAddr`) — this predicate only fires on
 *  shapes no transport claims on ANY origin. Single predicate
 *  shared by admission + gater + circuit-listen like the WT/WRD
 *  twins. Pure. Exported for tests. */
export function isUnclaimableWebSocketAddr(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const head = v.split('/p2p-circuit')[0];
  const segs = head.split('/');
  let tail = -1;
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i] === 'ws' || segs[i] === 'wss') { tail = i; break; }
  }
  if (tail < 0) return false; // not a ws/wss addr at all
  // #29956403 (audit #14): WS twin of the WT/WRD encap leg — a
  // `/p2p/<v>` BEFORE the ws/wss tail (`/webrtc/p2p/<peer>/ip4/…/
  // tcp/443/tls/ws…`) exact-matches NOTHING upstream (the
  // `_WebSockets`/`WebSocketsSecure` matchers anchor host-first;
  // live-probed the encap relay form false) while the position
  // legs below admitted it. A relayed form whose head STARTS with
  // the host run keeps its single tail after this segment —
  // untouched.
  if (hasP2pBeforeTransport(head, segs[tail])) return true;
  const before = segs.slice(0, tail);
  const tailSeg = segs[tail];
  // (`before` reads via indexOf below — a split of this typeof-
  // guarded string, never a raw libp2p/status value.)
  if (tailSeg === 'wss') {
    // claimable iff lone wss: no other ws/wss/tls/sni before it
    if (before.some((s) => s === 'ws' || s === 'wss' || s === 'tls' || s === 'sni')) return true;
  } else {
    // ws tail: claimable iff plain leading ws (no tls/sni/wss before)
    // or a WebSocketsSecure position with exactly one tls, no stray
    // sni, and no wss before it (the audit-#11/#12 rules).
    const tlsCount = before.filter((s) => s === 'tls').length;
    const hasStraySni = segs.some((s, j) => s === 'sni'
      && !(segs[j - 1] === 'tls' && segs[j + 2] === 'ws' && segs[j + 1] !== '' && segs[j + 1] !== undefined));
    const securePos = tlsCount === 1 && !hasStraySni && isTlsSecureWsPosition(segs, tail) && before.indexOf('wss') < 0;
    const plain = before.indexOf('tls') < 0 && before.indexOf('sni') < 0 && before.indexOf('wss') < 0;
    if (!securePos && !plain) return true;
  }
  if (p2pCountAfter(segs.slice(tail + 1)) > 1) return true;
  // #29956404 (audit #15): strict tail shape (WS twin) — only the
  // optional single `/p2p/<id>` may follow the ws/wss tail segment.
  return transportTailUnclaimable(segs.slice(tail + 1), false);
}

/** Pure: is this addr something a BROWSER libp2p node can actually dial?
 *  Only WebTransport / WebRTC-Direct / WSS carry a browser transport
 *  (@libp2p/webtransport, webrtc-direct, websockets-wss); plain `ws://`
 *  passes for HTTP/loopback origins (filtered on https: by
 *  usableBootstrap). Kubo's raw TCP (`/tcp/4001/p2p/…`) and plain QUIC
 *  (`/udp/4001/quic-v1/p2p/…`) swarm addrs are NOT browser-dialable —
 *  js-libp2p has no TCP/QUIC transport registered in the browser build,
 *  so admitting them only burns dial attempts (BUG-23 IPv4/plain-QUIC
 *  console-noise class). Also require a trailing `/p2p/<peerId>` — a
 *  bootstrap addr without a destination peer cannot be dialled.
 *  Exported for tests. */
export function isBrowserDialableBootstrapAddr(v: unknown): boolean {
  if (typeof v !== 'string' || !v.startsWith('/')) return false;
  // BUG-23 (live-probed #29953650) + QUICK CHECKS 2026-12-15 ~23:45 CET:
  // Kubo's IPv4 WebTransport addr (/ip4/143.47.53.175/udp/4001/quic-v1/
  // webtransport/…) is NOT browser-dialable — every dial dies
  // ERR_QUIC_PROTOCOL_ERROR/QUIC_NETWORK_IDLE_TIMEOUT after ~4s
  // ("Opening handshake failed.") and the peer sits at connecting:0
  // forever, while the identical-certhash IPv6 WT addr connects in
  // seconds. Root cause is Kubo-host-specific (OCI has no IPv4 ingress
  // on Kubo udp/4001), NOT an IPv4/WebTransport property — so the drop
  // is scoped to Kubo's known-dead host+port (`143.47.53.175` + udp/4001
  // only). Kubo's udp/4101 addrs ride the SAME host
  // (`/ip4/143.47.53.175/udp/4101/quic-v1/webtransport/
  // certhash/…` — prep v2.2 locks udp/4101 v4+v6), and the old blanket
  // ip4+webtransport prefix rule silently dropped it before the relay
  // wiring could ever dial it. Rule now: drop ip4-WT ONLY at the Kubo
  // dead host+port; admit ip4-WT everywhere else, PROVIDED it carries a
  // `/certhash/<hash>/` pin (a browser WebTransport dial without a hash
  // can only fail validation — the same stdlib shape every live WT addr
  // carries). ip4 ws/wss/webrtc-direct stay untouched (already admitted
  // below) — this gate never drops them.
  // #29956391: the pin rule covers BOTH families (the relay's IPv6
  // twin rides udp/4101 too — DEPLOY_TONIGHT Step 2). Upstream
  // `@libp2p/webtransport` dialFilter requires `certhashes.length > 0`
  // for ip4 AND ip6 (live-probed installed multiaddr-matcher
  // WebTransport.exactMatch: relay ip4/ip6 WT@4101 both true), so an
  // ip6 WT addr without a pin was admitted here while no transport
  // could ever claim it — the same stillborn-dial class as BUG-23,
  // one family over. The Kubo drop itself stays scoped to the dead
  // ip4 host+udp/4001 only (ip6 WT on any port, incl. Kubo's live
  // udp/4001, keeps its existing admission via the certhash leg).
  if (isKuboDeadWebTransportAddr(v)) return false;
  // #29956392 (QUICK CHECK #1 downstream audit #3, relay-bootstrap wiring):
  // the certhash-pin rule is host-agnostic and covers webrtc-direct too.
  // Upstream-verified in the pinned tarballs: `@libp2p/webtransport@6.0.50`
  // `dialFilter` = `WebTransport.exactMatch(ma) && certhashes.length > 0`
  // for EVERY host family (ip4/ip6/dns — the matcher `_QUIC_V1` rides
  // `_IP_OR_DOMAIN`, so a dns4 WT addr exact-matches too), and
  // `@libp2p/webrtc@8.0.2` webrtc-direct `dialFilter` claims the addr but
  // its `connect` → `sdp.certhash(ma)` THROWS `InvalidParametersError`
  // when no `/certhash/` component exists. An unpinned WT/webrtc-direct
  // addr admitted here was therefore a stillborn dial on EVERY dial path
  // (public-fleet resolved forms included) — same BUG-23 class as the
  // #29956391 ip4→ip6 extension, two host/transport corners over. Drop
  // unpinned forms in `Admission` AND at the gater (`shouldDenyDial`,
  // peerstore-resolved addrs); the Kubo dead-host drop above stays
  // ip4+udp/4001-scoped and untouched (ip6 WT@4001 + ip4/ip6
  // webrtc-direct pinned forms keep their admission).
  // #29956394 (audit #5): the pin rule now goes through the shared
  // `isUnclaimableWebTransportAddr` predicate, which also drops the
  // pinned-but-quic-v1-less forms upstream `exactMatch` rejects
  // (see the predicate doc). Behavior for every live form
  // (…/quic-v1/webtransport/certhash/…) is unchanged.
  if (isUnclaimableWebTransportAddr(v)) return false;
  // #29956395 (audit #6): the WRD mirror of the #29956394 WT rule —
  // `/quic-v1/webrtc-direct/…` (and 3+-certhash) forms exact-match NO
  // upstream transport (`_WebRTCDirect` has no quic segment, ≤2
  // certhashes; live-probed). Shared predicate, both gates.
  if (isUnclaimableWebRtcDirectAddr(v)) return false;
  // #29956402 (audit #13): WS mirror — `/wss/wss`, `/tls/wss`,
  // stray-sni-wss, `/ws/wss` (+ double-`/p2p/` ws tails) exact-match
  // NO upstream transport yet passed admission (and, lacking any
  // `/ws` segment, every https gate). Shared predicate, both gates;
  // the plain-`ws` http forms and single-wss/`/tls/ws` live forms
  // untouched.
  if (isUnclaimableWebSocketAddr(v)) return false;
  if (v.includes('/webrtc-direct/') && !/\/certhash\/[^/]+/.test(v)) return false;
  // #29953750 (public-fleet directive): the `/dnsaddr/<host>/p2p/<id>`
  // Amino forms are admitted here TOO — not as concrete dialled addrs
  // (libp2p's default dnsaddrResolver replaces each with its TXT-
  // resolved concrete wss/wt addrs before dialing; a raw `/dnsaddr/`
  // addr reaching a transport would match none) but because every
  // bootstrap source funnels through this gate and dropping them
  // would silently delete the fleet fallbacks the directive added.
  // They pass ONLY in the exact upstream shape (dnsaddr host +
  // exactly one trailing /p2p/<bootstrap peer id>); the bare
  // /dnsaddr/<host> form (no destination peer) fails the
  // trailing-/p2p/ check below like every destination-less addr.
  if (/^\/dnsaddr\/[^/]+\/p2p\/[^/]+$/.test(v)) return true;
  if (!/\/(webtransport|webrtc-direct|wss|ws)(\/|$)/.test(v)) return false;
  return /\/p2p\/[^/]+/.test(v);
}

/** Pure: extract bootstrap multiaddrs from a fetched bootstrap.json payload
 *  (live dashboard format: kuboMultiaddrs[], or the docs/deploy format:
 *  bootstrap[]). Keeps browser-dialable transports only (see
 *  isBrowserDialableBootstrapAddr). The dashboard's
 *  `tailscaleWssMultiaddr` field IS read (#29953651): it is the
 *  zero-expiry :8453 WSS addr, live-probed working 2026-12-15 (WS
 *  upgrade 101 + `/multistream/1.0.0`; js-libp2p dial 352ms) after
 *  an earlier slice dropped it on a plain-GET-404 misdiagnosis —
 *  404 on plain GET is normal for WS endpoints. It goes through the
 *  same `isBrowserDialableBootstrapAddr` gate as the lists, so a
 *  malformed/non-WSS value there is dropped, never dialled. */
export function parseBootstrapJson(data: unknown): string[] {
  if (!data || typeof data !== 'object') return [];
  const o = data as Record<string, unknown>;
  const out: string[] = [];
  const push = (v: unknown) => { if (isBrowserDialableBootstrapAddr(v)) out.push(v as string); };
  if (Array.isArray(o.bootstrap)) o.bootstrap.forEach(push);
  if (Array.isArray(o.kuboMultiaddrs)) o.kuboMultiaddrs.forEach(push);
  push(o.tailscaleWssMultiaddr);
  return [...new Set(out)];
}

/** Bootstrap.json metadata beyond the addr list (Phase-1 CDN-aware
 *  IPFS seeding + upgrade discovery): optional pinned bundle `cid`
 *  and game `version` shipped inside `public/bootstrap.json` /
 *  `docs/deploy/bootstrap.json`. Pure + total: junk/missing fields
 *  read as undefined; `bootstrap` is the exact `parseBootstrapJson`
 *  extraction (dialable addrs only, deduped). */
export interface BootstrapMeta {
  bootstrap: string[];
  cid?: string;
  releaseCar?: boolean;
  version?: string;
}

export function parseBootstrapMeta(data: unknown): BootstrapMeta {
  const bootstrap = parseBootstrapJson(data);
  if (!data || typeof data !== 'object') return { bootstrap };
  const o = data as Record<string, unknown>;
  const cid = typeof o.cid === 'string' && o.cid.trim() ? o.cid.trim() : undefined;
  const version = typeof o.version === 'string' && o.version.trim() ? o.version.trim() : undefined;
  return {
    bootstrap,
    ...(cid ? { cid } : {}),
    ...(o.releaseCar === true ? { releaseCar: true } : {}),
    ...(version ? { version } : {}),
  };
}

/**
 * QA BUG-13 (gate-blocking P2): every gateway peer used to probe TWO
 * urls — `./bootstrap.json` (404, absent from the CID) then
 * `../bootstrap.json` (400 from Kubo's gateway) — and a failed fetch()
 * is logged by the browser as a console error, failing the strict
 * zero-console-error E2E gate two runs running. Fix, all client-side:
 *   1. `public/bootstrap.json` now ships INSIDE the pinned CID (vite
 *      copies public/ -> dist/), so the one same-origin probe succeeds
 *      from any /ipfs/<CID>/ or preview origin.
 *   2. The `../` probe is gone (it can only 400 — nothing serves a
 *      bootstrap at the parent of a CID root).
 *   3. The result promise is cached for the session: a miss probes
 *      once per page load, never repeatedly.
 * The live :8451 dashboard bootstrap.json is NOT probed cross-port:
 * it sends no Access-Control-Allow-Origin (probed 2026-12-14), so
 * that fetch would CORS-error into the console — worse than no probe.
 * Rotating certhashes refresh by re-pinning a build whose public/
 * bootstrap.json carries current addrs (scripts/pin.sh) alongside the
 * DEFAULT_BOOTSTRAP fallback. Short timeout; [] falls back.
 */
let dynamicBootstrapCache: Promise<string[]> | null = null;
/** Lane-0 #29953712: last dynamic-probe wall-clock ms (null = never
 *  probed this session); the retry-loop refresh throttle reads it
 *  via `lastDynamicBootstrapProbeMs` + `claimDynamicBootstrapRefresh`. */
let dynamicBootstrapLastProbeMs: number | null = null;

// abortSignalTimeoutAvailable/timeoutSignal are shared with ipfsSeed
// (defined there, re-exported here): Safari <16 has no AbortSignal.timeout
// static — the discovery fetch, the bootstrap/upgrade dials and the
// Bitswap walk all degrade to AbortController+timer via ONE builder.
export { abortSignalAnyAvailable, abortSignalReasonAvailable, installAbortSignalReasonShim, aggregateErrorAvailable, abortSignalThrowIfAbortedAvailable, abortSignalTimeoutAvailable, installAggregateErrorShim, arrayAtAvailable, arrayCopyMethodsAvailable, arrayFindLastAvailable, arrayToSortedAvailable, broadcastChannelAvailable, cryptoGetRandomValuesAvailable, installCryptoGetRandomValuesShim, domExceptionAvailable, float16ArrayAvailable, installAbortSignalTimeoutShim, installArrayAtShim, installArrayCopyMethodsShim, installArrayFindLastShim, installArrayToSortedShim, installBroadcastChannelShim, installDomExceptionShim, installFetchSourceTap, installObjectFromEntriesShim, installObjectHasOwnShim, installPromiseAllSettledShim, installPromiseAnyShim, installQueueMicrotaskShim, installStringReplaceAllShim, installSymbolDisposeShim, installUint8ArrayBase64HexShim, objectFromEntriesAvailable, objectHasOwnAvailable, promiseAllSettledAvailable, promiseAnyAvailable, promiseWithResolversAvailable, queueMicrotaskAvailable, regExpLookbehindAvailable, stringReplaceAllAvailable, symbolAsyncDisposeAvailable, symbolDisposeAvailable, timeoutSignal, typedArrayMethodsAvailable, uint8ArrayBase64HexAvailable };

/** Last probed bootstrap.json metadata (cid/version) from the dynamic
 *  probe; null until a probe lands. Read by `start()` for CDN-aware
 *  seeding (`resolveSeedCid`). */
let dynamicBootstrapMeta: BootstrapMeta | null = null;
export function lastBootstrapMeta(): BootstrapMeta | null {
  return dynamicBootstrapMeta;
}

async function probeDynamicBootstrap(timeoutMs: number): Promise<string[]> {
  try {
    const url = new URL('./bootstrap.json', window.location.href).toString();
    // #29953693 (Safari-chain completion): route through the ONE
    // shared builder like every other site (dials #29953692, walk
    // in ipfsSeed) — this site kept its own inline ternary, so the
    // raw static still appeared at a call site outside the
    // feature-detect. `timeoutSignal` feature-detects internally
    // (native static when present, AbortController+timer otherwise;
    // fallback timers unref'd there).
    const signal = timeoutSignal(timeoutMs);
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) return [];
      const raw: unknown = await res.json();
      dynamicBootstrapMeta = parseBootstrapMeta(raw);
      return dynamicBootstrapMeta.bootstrap;
    } catch { return []; }
  } catch { return []; }
}

/** Lane-0 #29953732 (Safari-chain discovery leg): dynamic-bootstrap
 *  HARD deadline. `start()` awaits `fetchDynamicBootstrap()` BEFORE
 *  `createLibp2p`, and the probe's only bound was the fetch
 *  AbortSignal — a fetch/`res.json()` that ignores its signal (wedged
 *  stack behind a slow gateway on a WT-less Safari) never settles:
 *  the session cache stays a pending promise forever, `start()` never
 *  reaches node creation, the tab sits at CONNECTING with zero
 *  console errors — the same silent half-dead class as the walk
 *  (#29953725), mount/stop/start (#29953724/27/29) and dial
 *  (#29953731) legs, now on the discovery path. The probe races a
 *  hard deadline (healthy timeoutMs + grace): in-time results and
 *  rejections behave exactly as before (resolve the list / `[]`);
 *  past the deadline we warn and resolve `[]` so boot proceeds on
 *  the pinned `DEFAULT_BOOTSTRAP` fallback (`:8453` WSS carries
 *  WT-less browsers) and the session cache settles `[]` like any
 *  failed probe (the throttled refresh re-probes later). Grace
 *  2.5s: a slow-but-alive 2.5s-signal probe is never abandoned
 *  before its own signal fires. Pure race, unit-tested injected. */
export const DYNAMIC_BOOTSTRAP_HARD_GRACE_MS = 2500;
export async function withDynamicBootstrapDeadline(
  probe: () => Promise<string[]>,
  timeoutMs = 2500,
  hardDeadlineMs: number = timeoutMs + Math.min(DYNAMIC_BOOTSTRAP_HARD_GRACE_MS, Math.max(timeoutMs, 0)),
): Promise<string[]> {
  const fallbackBudget = timeoutMs + Math.min(DYNAMIC_BOOTSTRAP_HARD_GRACE_MS, Math.max(timeoutMs, 0));
  const budget = Number.isFinite(hardDeadlineMs) && hardDeadlineMs > 0
    ? hardDeadlineMs
    : fallbackBudget;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(probe),
      new Promise<string[]>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] dynamic bootstrap probe hard deadline exceeded after ${budget}ms — falling back to defaults`);
          resolve([]);
        }, budget);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch { return []; }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function fetchDynamicBootstrap(timeoutMs = 2500): Promise<string[]> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return [];
  if (!dynamicBootstrapCache) {
    dynamicBootstrapLastProbeMs = Date.now();
    dynamicBootstrapCache = withDynamicBootstrapDeadline(() => probeDynamicBootstrap(timeoutMs), timeoutMs);
  }
  return dynamicBootstrapCache;
}

/** Lane-0 #29953712: last dynamic-probe wall-clock ms (null = never
 *  probed this session). Read by the client's continuous-rediscovery
 *  throttle (`claimDynamicBootstrapRefresh`). */
export function lastDynamicBootstrapProbeMs(): number | null {
  return dynamicBootstrapLastProbeMs;
}

/**
 * Lane-0 #29953712 (continuous rediscovery): force ONE fresh
 * `./bootstrap.json` probe, bypassing the session cache — the retry
 * loop calls this (throttled by `claimDynamicBootstrapRefresh`) when
 * no relay is connected, so rotated WebTransport certhashes are
 * picked up WITHOUT a page reload (the pinned-CID copy is immutable
 * by definition; only a re-probe of the live origin can see a
 * rotation). The fresh result REPLACES the session cache (later
 * plain fetches stay cached) and stamps the probe clock; a failed
 * probe caches `[]` exactly like the first probe, so the fallback
 * (pinned copy + defaults via `mergeDynamicBootstrap`) still holds.
 * No-op (resolves `[]`) when there is no window/fetch.
 */
export async function refreshDynamicBootstrap(timeoutMs = 2500): Promise<string[]> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return [];
  dynamicBootstrapLastProbeMs = Date.now();
  dynamicBootstrapCache = withDynamicBootstrapDeadline(() => probeDynamicBootstrap(timeoutMs), timeoutMs);
  return dynamicBootstrapCache;
}

/** Test-only: drop the session cache so a fresh probe can be simulated. */
export function __resetDynamicBootstrapCacheForTests(): void {
  dynamicBootstrapCache = null;
  dynamicBootstrapLastProbeMs = null;
  dynamicBootstrapMeta = null;
}

/**
 * QA BUG-19 (@23f5bdc): is this multiaddr a plain (insecure) WebSocket
 * addr? A `/ws` segment followed by `/` or end-of-addr — `/wss/` does
 * NOT match (the char after `ws` is `s`). Browsers block `ws://` dials
 * from HTTPS origins as Mixed Content and log a console error per
 * attempt, so on HTTPS an insecure-ws addr can never connect and must
 * never be attempted on ANY dial path. Pure + unit-tested.
 *
 * Lane 0 #29956390 (relay TLS follow-on to QUICK CHECK #1 `b249486`):
 * the `/tls/ws` segment pair (upstream `@libp2p/websockets`
 * WebSocketsSecure — Caddy shortlived-IP `:443` → loopback `:4102`,
 * TLS choice LOCKED) is SECURE (wss://), so a bare `/ws` segment scan
 * misclassified it insecure and every downstream https gate dropped
 * it: `usableBootstrap` filtered it from the dial list,
 * `shouldDenyDial` denied resolved/peerstore forms at the gater, and
 * `circuitListenAddrs` never emitted its reservation listen — the
 * QUICK CHECK #1 dial-admission pin alone did not make it usable.
 * Rule: ANY `/ws` segment NOT immediately preceded by `/tls` is
 * insecure. Ancient forms (`/ws`, `/ws/p2p-circuit/...` relayed) stay
 * insecure; `/tls/ws` (incl. relayed forms below it) is secure;
 * `/ws/tls` (TLS after ws — not a real secure form) stays insecure.
 *
 * Lane 0 #29956394 (audit #5): the SNI form `/tls/sni/<host>/ws` is
 * the OTHER upstream WebSocketsSecure shape (matcher
 * `_WebSocketsSecure = or(and(_WEB, wss), and(_WEB, tls,
 * optional(sni), ws))` — live-probed installed matcher: both IP
 * `/tls/sni/…/ws` forms true; `@libp2p/websockets` dialFilter admits
 * via `WebSocketsSecure.exactMatch`). Caddy shortlived-IP serving
 * (TLS LOCKED) can present exactly this form (per-IP server blocks
 * + `default_sni` name in the addr — prep v2.2), but the bare
 * prev-segment rule read its `/ws` insecure, so every https gate
 * dropped it (usable filtered, gater denied, no circuit listen) —
 * the #29956390 class one optional segment over. Rule extension: a
 * `/ws` segment is secure iff the nearest preceding TLS marker is
 * `/tls` or `/tls/sni/<value>` (value-less or dangling `/sni/` does
 * not count — upstream requires the value segment). `/ws/tls` and
 * stray `/sni/…/ws` without `/tls` stay insecure.
 */
export function isInsecureWsAddr(addr: string | null | undefined): boolean {
  if (typeof addr !== 'string' || !addr) return false;
  const segs = addr.split('/');
  // #29956400 (QUICK CHECK #1 downstream audit #11): the matcher
  // `_WebSocketsSecure = or(and(_WEB, wss), and(_WEB, tls,
  // optional(sni), ws))` allows exactly ONE sni value segment or
  // none, and `/ws` must be the FINAL transport segment (only the
  // optional `/p2p/<id>` may follow). The prev-segment rule admitted
  // `/tls/ws/ws` (second ws reads secure by position — no transport
  // claims it, yet https gates passed it as securable) and
  // `/tls/sni/ws` (value-less sni: `ws` fills the sni slot, the real
  // tail's ws is then the matcher position — actually exact-matches
  // NOTHING) — live-probed installed matcher 3.0.2 (both `none`
  // above). Sharpen both legs in the same predicate (single source
  // for `usableBootstrap`/`shouldDenyDial`/`circuitListenAddrs`):
  // secure iff THIS `/ws` is (a) immediately after `/tls`, or a
  // `/tls/sni/<value>/ws` tail, AND (b) no further `/ws` segment
  // follows it (a second ws is the unclaimable part; a following
  // `/p2p-circuit` relayed form stays secure — its underlay ws is
  // the same single claimed segment). `/ws/tls/ws` stays insecure
  // (first ws has no tls before it); plain `/ws` unchanged.
  // #29956401 (QUICK CHECK #1 downstream audit #12): `/tls` must
  // appear EXACTLY ONCE in the whole addr. Live-probed installed
  // matcher 3.0.2: `/tls/tls/ws`, `/tls/sni/<v>/tls/ws`, stray
  // `/sni/<v>/tls/ws` and `/tls/ws/tls` all exact-match NOTHING —
  // yet the prev-segment rule read each `/ws` secure (`tls`
  // immediately before it) so https usable/gater passed stillborn
  // forms (the audit-#11 class one repeat over). Counting every
  // `tls` segment (not just the one before ws) closes it;
  // every live form carries exactly one (`/tls/ws`,
  // `/tls/sni/<v>/ws`, incl. relayed/cidr/zone heads).
  const tlsCount = segs.filter((s) => s === 'tls').length;
  // A stray `/sni/<v>/` ANYWHERE before the secure tail is also
  // unclaimable (live-probed: `/sni/<v>/tls/ws` + a second stray
  // before a real `/tls/sni/<v>/ws` both match nothing) — the
  // matcher allows sni ONLY as the one optional segment directly
  // after `/tls`. Any sni segment not at that exact position
  // (directly after the single tls, directly before this ws)
  // makes every ws insecure. Live forms carry at most that one.
  const hasStraySni = segs.some((s, j) => s === 'sni'
    && !(segs[j - 1] === 'tls' && segs[j + 2] === 'ws' && segs[j + 1] !== '' && segs[j + 1] !== undefined));
  return segs.some((seg, i) => seg === 'ws'
    && (hasStraySni || tlsCount !== 1 || !isTlsSecureWsPosition(segs, i) || segs.slice(i + 1).includes('ws')));
}

/** Pure: is the `/ws` segment at index `i` a WebSocketsSecure tail?
 *  Direct `/tls/ws`, or the upstream SNI form `/tls/sni/<value>/ws`
 *  (prep v2.2's named-server presentation). Anything else is not. */
function isTlsSecureWsPosition(segs: readonly string[], i: number): boolean {
  if (segs[i - 1] === 'tls') return true;
  return segs[i - 1] !== '' && segs[i - 2] === 'sni' && segs[i - 3] === 'tls';
}

/**
 * Drop insecure `ws://` bootstrap addrs on secure origins: browsers
 * block that dial as Mixed Content, so attempting it only adds console
 * noise and a stuck-forever 'connecting' state next to a working
 * transport. WSS/WebTransport/WebRTC addrs always pass. Pure (origin
 * passed in) so it is unit-testable.
 *
 * WT-capability too (#29953668, closes the #29953664 residual):
 * `circuitListenAddrs` and `browserTransports` already gate on the
 * `WebTransport` global, but a WT-less browser (Safari/iOS <26.4)
 * still DIALED the WT bootstrap addr every round — transport
 * absent, DialQueue errors, `bootstrap dial failed` error state in
 * the pill while :8453 WSS carries it online. When `caps` says no
 * WebTransport, drop `/webtransport/` addrs alongside the https-ws
 * filter; when caps absent, read the real globals (Node/unit =
 * WT-absent, matching `circuitListenAddrs`' default convention).
 * webrtc-direct addrs need RTCPeerConnection similarly. The ws/wss
 * https filter only applies on https:; the capability filter
 * applies on every origin (no transport registered = undialable
 * anywhere). Two-arg calls read real globals.
 *
 * #29953686 (Safari-chain completion, bootstrap-dial leg): also drop
 * addrs with NO browser transport at all (`isBrowserDialableBootstrapAddr`:
 * raw TCP, plain QUIC, destination-less). The dynamic `./bootstrap.json`
 * path already applies that gate in `parseBootstrapJson`, but the OTHER
 * three sources feeding this function — `DEFAULT_BOOTSTRAP`, an explicit
 * `?bootstrap=` list, and a caller-supplied `bootstrapList` — bypassed it,
 * so a swarm addr (Kubo advertises raw `/tcp/4001` + plain-QUIC `/udp/4001`
 * in the same `id` payload a dashboard lists) reached `dialBootstrap()`
 * and the bootstrap service verbatim: a guaranteed-failed dial on every
 * round, churned into the `bootstrap dial failed` error pill while :8453
 * WSS carried the node online — the same stillborn-dial class as the
 * gated WT leg, on the only sources that can carry it. This function is
 * the single choke point every source passes through, so gating HERE
 * covers all of them; the https-ws and capability legs are unchanged.
 * (Omitted-caps calls stay honest: with both globals absent a WT addr
 * is dropped by the capability leg AND would also pass the dialable
 * gate — the two filters are independent.)
 */
export function usableBootstrap(
  list: string[],
  protocol: string | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  return (list ?? []).filter((ma) => {
    if (!isBrowserDialableBootstrapAddr(ma)) return false;
    // #29953750 (public-fleet directive): `/dnsaddr/` publics pass
    // EVERY origin/capability filter below it — their concrete
    // resolution (dnsaddrResolver TXT walk) is capability-filtered
    // downstream by the transports that actually dial the resolved
    // wss/wt addrs (the DialQueue gater denies a WT-resolved addr
    // on a WT-less browser via shouldDenyDial). Dropping the
    // dnsaddr form here only because the *page* lacks WT would
    // delete the wss leg the TXT walk still offers. Skyloft's own
    // concrete addrs keep their existing per-capability filters.
    if (isPublicBootstrapAddr(ma)) return true;
    if (protocol === 'https:' && isInsecureWsAddr(ma)) return false;
    if (/\/webtransport(\/|$)/.test(ma) && !caps.webTransport) return false;
    if (/\/webrtc-direct(\/|$)/.test(ma) && !caps.rtcPeerConnection) return false;
    return true;
  });
}

/**
 * QA BUG-19: connection-gater predicate — deny a dial iff the page is
 * HTTPS and the target addr is insecure `ws://`. Wired into
 * `connectionGater.denyDialMultiaddr` (libp2p's DialQueue consults the
 * gater for EVERY dial — bootstrap, peerstore/identify redials,
 * pubsub-peer-discovery, Bitswap — code-verified in installed
 * libp2p@3.5.6 `dial-queue.js`). This replaces our blanket
 * `denyDialMultiaddr: () => false` (kept only to allow private/
 * Tailscale dials), which had also disabled libp2p's browser default
 * of denying insecure WebSockets — so peerstore addrs for Kubo's
 * `/tcp/4002/ws` swarm addr were attempted from HTTPS gateway pages
 * and logged Mixed Content console errors every session even though
 * the filtered bootstrap list never contained them. Pure + tested.
 */
export function shouldDenyDial(
  addr: string | null | undefined,
  protocol: string | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): boolean {
  if (typeof addr !== 'string') return true; // BUG-39: unsettled addr — never dialled
  // #29953750 (public-fleet directive): `/dnsaddr/` addrs are never
  // dialled RAW (libp2p's dnsaddrResolver replaces them with concrete
  // addrs first — connection-manager/resolvers/dnsaddr.js) — the
  // gater runs on the RESOLVED form downstream, so a `/dnsaddr/`
  // string reaching HERE is either pre-resolution (allowed: the
  // resolver leg is the only thing that can use it) or a transport-
  // manager leak (matches no transport, harmless deny-by-no-match).
  // Never deny it: denying would strand the public-fleet fallback
  // behind a gate that runs before resolution on some dial paths.
  if (isPublicBootstrapAddr(addr)) return false;
  if (protocol === 'https:' && isInsecureWsAddr(addr)) return true;
  // #29953668: a peerstore/bootstrap addr whose underlay transport
  // this browser cannot dial (no WebTransport / RTCPC global) can
  // only fail — deny it at the gater so no dial path burns a round
  // or flashes `bootstrap dial failed` in the pill. Deliberately
  // narrow: `/p2p-circuit` addrs stay allowed (that transport
  // registers unconditionally; a deny there would break the DCUtR
  // upgrade on WT-less browsers).
  // #29953681 (Safari residual): `/webrtc` dials need
  // RTCPeerConnection too — @libp2p/webrtc (DCUtR) registers
  // unconditionally, but without the global every webrtc dial is a
  // guaranteed failure (peerstore redials, the upgrade batch, the
  // dial-only retry listen leg). Deny iff RTC is absent; WT-less
  // RTC-present browsers (Safari/iOS <26.4) keep `/webrtc` exactly
  // as before — the DCUtR upgrade depends on it there.
  if (/\/webtransport(\/|$)/.test(addr) && !caps.webTransport) return true;
  if (/\/webrtc-direct(\/|$)/.test(addr) && !caps.rtcPeerConnection) return true;
  if (/\/webrtc(\/|$)/.test(addr) && !caps.rtcPeerConnection) return true;
  // #29956393 (QUICK CHECK #1 downstream audit #4): mirror the Kubo
  // dead ip4-WT drop at the gater. Admission (`usableBootstrap`) drops
  // `/ip4/143.47.53.175/udp/4001/…/webtransport/…`, but peerstore/
  // identify-resolved forms of that dead addr (Kubo advertises it in
  // its own `id` payload) reached every dial path unguarded and
  // burned full dial rounds on a leg OCI never answers — the same
  // stillborn-dial class as BUG-23, one gate downstream. The shared
  // predicate keeps this scoped to Kubo host+udp/4001 only: the relay
  // ip4 WT@4101 (even relayed underlay forms) and ip4 webrtc-direct
  // pinned forms stay admitted. Denied on EVERY origin (the leg is
  // network-dead, not Mixed-Content-dead).
  if (isKuboDeadWebTransportAddr(addr)) return true;
  // #29956392: unpinned WT / webrtc-direct addrs can never be claimed by
  // the upstream transports (WT dialFilter requires certhashes.length>0;
  // webrtc-direct connect throws without a certhash) — deny at the gater
  // too, so peerstore/identify-resolved forms never burn a dial round.
  // Pinned forms and every other addr class are untouched.
  if (/\/(webtransport|webrtc-direct)(\/|$)/.test(addr) && !/\/certhash\/[^/]+/.test(addr)) return true;
  // #29956394 (audit #5): pinned-but-quic-v1-less WT forms die here
  // too (shared `isUnclaimableWebTransportAddr` — peerstore/identify
  // forms never burn a dial round on a transport-claim-less addr).
  if (isUnclaimableWebTransportAddr(addr)) return true;
  // #29956395 (audit #6): WRD mirror — quic-segmented / 3+-certhash
  // webrtc-direct forms are exact-match-less upstream; deny at the
  // gater too (peerstore/identify-resolved forms). Plain pinned WRD
  // (Kubo @4001, relay @4101) untouched.
  if (isUnclaimableWebRtcDirectAddr(addr)) return true;
  // #29956402 (audit #13): WS mirror — `/wss/wss` / `/tls/wss` /
  // stray-sni-wss / `/ws/wss` peerstore forms exact-match no
  // transport; deny at the gater too (every origin).
  if (isUnclaimableWebSocketAddr(addr)) return true;
  // #29956396 (audit #7): WT 3+-certhash twin of the WRD rule above —
  // `_WebTransport` allows ≤2 certhashes (live-probed installed
  // matcher), so 3+ pinned WT exact-matches NO transport; the shared
  // `isUnclaimableWebTransportAddr` leg above now covers it (denied
  // every origin, peerstore/identify forms incl.). 1–2-certhash WT
  // (Kubo ip6@4001 ×2, relay @4101) untouched.
  return false;
}

/** Use the dialer's gater before ordering attempts. Preserve candidate order
 * within each group so live relay addresses still precede static fallbacks. */
export function filterUpgradeDialAddrs(
  candidates: readonly string[],
  protocol: string | undefined,
  caps?: BrowserCapabilities,
): string[] {
  const publicPreferred: string[] = [];
  const tailscalePreferred: string[] = [];
  const fallback: string[] = [];
  for (const addr of new Set(candidates)) {
    if (typeof addr !== 'string' || !addr.trim() || shouldDenyDial(addr, protocol, caps)) continue;
    if (/\/(?:tls\/ws|wss|udp\/4101\/quic-v1\/webtransport)(?:\/|$)/.test(addr)) {
      // Publicly-routable relays (:443/tls/ws, :4101/webtransport) MUST come
      // before Tailscale-only *.ts.net addrs so public-internet players never
      // burn 75s waiting on an unreachable 100.x Tailscale IP before reaching :443.
      if (/\.ts\.net\//.test(addr)) tailscalePreferred.push(addr);
      else publicPreferred.push(addr);
    } else {
      fallback.push(addr);
    }
  }
  return [...publicPreferred, ...tailscalePreferred, ...fallback];
}


/** Same peer? (any spelling — BUG-11). Exported for tests. */
const samePeer = (a: string, b: string): boolean =>
  a !== '' && b !== '' && canonicalPeerId(a) === canonicalPeerId(b);

/**
 * Scrub a received message's peer-id fields to canonical spelling
 * (BUG-11): the sender's `peerId` (state/fire/bye) and a hit's
 * `victim`/`shooter`/`attacker` may arrive CID-form from a peer whose own app
 * stamped ids differently — the roster must never store two spellings
 * of one peer. Pure (returns a new object only when something changed)
 * so it is unit-testable without a libp2p node.
 */
export function scrubMessagePeerIds<M extends NetMessage>(m: M): M {
  const out: Record<string, unknown> = { ...(m as unknown as Record<string, unknown>) };
  let changed = false;
  for (const k of ['peerId', 'victim', 'shooter', 'attacker', 'targetPeerId', 'introducedPeerId', 'accusedPeerId', 'winnerPeerId'] as const) {
    const v = out[k];
    if (typeof v === 'string' && v) {
      const c = canonicalPeerId(v);
      if (c !== v) { out[k] = c; changed = true; }
    }
  }
  return changed ? (out as M) : m;
}

/**
 * Sender binding at the gossipsub boundary (#29953661 Lane 0):
 * gossipsub authenticates the SENDER (`evt.detail.from` — the signed
 * peer id of the publishing libp2p node), but the payload's claimed
 * ids were never checked against it. Any peer could publish
 * `state`/`fire` with `peerId` = a victim's id (ghost-duplicate /
 * hijack its pose stream — SnapshotBuffer only rejects seq ≤ last,
 * so a spoof with a huge seq lockout-blocks the real peer forever),
 * or a `hit` with `shooter` = anyone (kill-feed + score spoofing,
 * applied by the VICTIM's app — the one place trust is load-bearing).
 * Binding the claim to `from` closes impersonation for every
 * directly-authenticated publisher at zero cost: the only legitimate
 * publishers (GameScene state/fire/hit) always claim their own id.
 *
 * Relay-forwarded exemption: gossipsub `from` is the SIGNED original
 * publisher, preserved across Kubo forwarding — so legit relayed
 * traffic passes `claimsSelf` above and a relayed spoof (from =
 * attacker, claim = victim) is dropped. The exemption only fires
 * if the sender IS a bootstrap/relay peer (Kubo re-publishing as
 * itself): the original publisher is then unknowable at this hop,
 * so the legacy claim is admitted (documented residual — close it
 * only with signed payloads, a separate slice; Kubo's forwarder
 * currently preserves `from`, proven by the prod-kubo mesh tests).
 * Empty `from`: fail-closed for every kind.
 * Pure + unit-tested.
 */
export function bindMessageToSender<M extends NetMessage>(
  m: M,
  from: string,
  relayPeerIds: ReadonlySet<string>,
): { msg: M; admitted: boolean } {
  const sender = canonicalPeerId(from ?? '');
  if (!sender) return { msg: m, admitted: false }; // fail closed, every kind
  const isRelay = relayPeerIds.has(sender);
  const claimsSelf = (claimed: string): boolean =>
    claimed !== '' && canonicalPeerId(claimed) === sender;
  switch (m.kind) {
    case 'state':
    case 'fire': {
      if (claimsSelf(m.peerId)) return { msg: m, admitted: true };
      // Sender is the relay itself (Kubo re-publish): original
      // publisher unknowable — admit the legacy claim (see doc).
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    case 'hit': {
      if (claimsSelf(m.shooter)) return { msg: m, admitted: true };
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    case 'bye': {
      if (claimsSelf(m.peerId)) return { msg: m, admitted: true };
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    // Expansion kinds (#29953764): same binding rule — the claiming
    // peer/attacker/authority must be the signed sender (relay
    // exemption identical to above).
    case 'wallHit':
    case 'wallDown':
    case 'entity':
    case 'entityImpulse':
    case 'fx': {
      if (claimsSelf(m.peerId)) return { msg: m, admitted: true };
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    case 'ram': {
      if (claimsSelf(m.attacker)) return { msg: m, admitted: true };
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    // Phase-1 kinds: the claiming peerId must be the signed sender
    // (a greeter advertises only itself; an intro vouches as its
    // introducer; attest/challenge authority is the sender; a
    // manifest is published by its issuer's node). Relay exemption
    // identical to the kinds above.
    case 'greeter':
    case 'peerIntro':
    case 'entityAttest':
    case 'entityChallenge':
    case 'upgradeManifest': {
      if (claimsSelf(m.peerId)) return { msg: m, admitted: true };
      if (isRelay) return { msg: m, admitted: true };
      return { msg: m, admitted: false };
    }
    default:
      return { msg: m, admitted: false };
  }
}

/** Admitted `fire.seq` values per canonical peerId, kept for the
 *  session (a peerId is a fresh ephemeral identity per session —
 *  the publisher's `shellId` restarts at 1 on remount, but a new
 *  PeerID comes with it, so `(peerId, seq)` never collides across
 *  sessions). The set is bounded by claimFireSeq's pruning and by
 *  the shot cadence (cooldown-gated publishers fire at most a few
 *  shots per second per peer). */
export type FireSeqTracker = Map<string, Set<number>>;

/** Max remembered seqs per peer — a peer firing at the 0.38s weapon
 *  cooldown reaches this in ~13 minutes; pruning the oldest entries
 *  beyond it only risks re-admitting a >13-minute-late duplicate
 *  (its shell would impact-expire in 2.2s anyway). */
export const MAX_REMEMBERED_FIRE_SEQS_PER_PEER = 2048;

/** Long-session bound for EVERY (peerId, seq) dedup tracker
 *  (`claimFireSeq` and, through it, wallHit/fx/entityImpulse and the
 *  Phase-1 kinds; `claimHitSeq` for hit/ram claims): when a peer's
 *  remembered set reaches this size the oldest entry is evicted
 *  BEFORE the new seq is added, so a multi-hour session with
 *  thousands of shots per peer never grows memory without bound.
 *  Evicting only risks re-admitting a duplicate older than the cap
 *  (~13 min of fire at weapon cooldown), whose shell/claim is long
 *  past any consumer's relevance. Alias of
 *  MAX_REMEMBERED_FIRE_SEQS_PER_PEER (one cap, one value). */
export const MAX_SEQ_HISTORY_PER_PEER = MAX_REMEMBERED_FIRE_SEQS_PER_PEER;

/**
 * Duplicate-`fire` admission (#29953663 Lane 0): gossipsub is a
 * flood/mesh broadcast with NO exactly-once guarantee — the same
 * `fire` can legitimately arrive twice (direct WebRTC leg + Kubo
 * relay leg, or a mesh re-delivery), and GameScene spawns one
 * shell per admitted message with no seq check. A duplicate is a
 * second visual shell AND a second chance to hit: the victim's
 * local sim publishes a `hit` claim per connecting shell, so one
 * trigger pull on a noisy mesh can deal double damage — the BUG-32
 * symptom class through the network leg instead of the local-sim
 * leg. The publisher already stamps each shot with a unique `seq`
 * (its `shellId`); identity is the CLAIMED peerId (canonicalised),
 * which `bindMessageToSender` has already bound to the signed
 * sender (direct) or admitted via the relay exemption — so a
 * `(peerId, seq)` pair can only be claimed by its owner.
 * Claim-before-deliver: the first delivery of a `(peerId, seq)`
 * wins; an exact repeat is dropped. Distinct seqs are admitted in
 * ANY arrival order — the publisher's counter is shared with
 * received remote shells, so it is monotonic but gappy, and a
 * reordered mesh can deliver shot N+1 before shot N; a monotonic
 * high-water mark would drop the genuine late shot N (live-proven:
 * `tests/p2p.spec.ts` remote-fire receipt went 1 -> -1 when the
 * pre-loop shots consumed high seqs and the aimed shot arrived
 * with a lower one). `fire` has no ordering consumer, unlike
 * `state`. Pure + unit-tested; the tracker lives in the message
 * handler closure.
 */
/** Admitted (shooter, seq) `hit`-claim pairs per victim — see
 *  claimHitSeq. Keyed by shooter because every claim for the same
 *  shot names the same shooter; the victim component separates
 *  claims a shooter legitimately lands on different victims with
 *  (impossible for one seq — one shell, one impact — but the
 *  composite key costs nothing and keeps the dedup exact). */
export type HitSeqTracker = Map<string, Set<string>>;

/** Minimum gap between two DISTINCT shots from one publisher:
 *  FIRE_COOLDOWN (0.38s, constants.ts) — the publisher physically
 *  cannot fire twice inside it. Used only to window legacy
 *  unstamped hit claims (see claimLegacyHitSeq): 1000ms is >2.6x the
 *  cooldown yet far below the shell's 2.2s life, so a re-delivered
 *  duplicate (direct + relay leg, seconds apart at worst) still
 *  drops while the next legitimate shot's claim lands. */
export const LEGACY_HIT_CLAIM_MIN_GAP_MS = 1000;

/** Unstamped-claim admission timestamps per (shooter, victim) —
 *  pairs with claimHitSeq's tracker at the boundary (see
 *  claimLegacyHitSeq). Session-scoped like the seq tracker. */
export type LegacyHitTracker = Map<string, number>;

/**
 * Duplicate-`hit`-claim admission (#29953665): the claim leg had NO
 * dedup while the `fire` leg did (#29953663) — a claim is published
 * by the shooter's sim, can arrive over BOTH the direct WebRTC leg
 * and the relay leg (gossipsub has no exactly-once delivery), and
 * the victim applies damage per delivery. One trigger pull dealing
 * 2xSHOT_DAMAGE was live-proven in tests/p2p.spec.ts (victim hp
 * 100 -> 32, BUG-32 symptom class through the CLAIM leg instead of
 *  the local-sim leg). Claims now carry the shot's `seq` (the
 *  publisher's shellId, stamped at the impact site in GameScene);
 *  first delivery of (`shooter`, `victim`, `seq`) wins, exact
 *  repeats drop. Legacy claims without a seq have NO identity to
 *  dedup on and are handled by claimLegacyHitSeq instead (windowed
 *  minimum-gap admission) — this function admits them unconditionally
 *  for signature compatibility, and the boundary routes undefined
 *  seq to the windowed claim. Pure + unit-tested; tracker lives in
 *  the message-handler closure,
 *  bounded like claimFireSeq (oldest evicted past the cap).
 */
export function claimHitSeq(tracker: HitSeqTracker, shooter: string, victim: string, seq: number | undefined): boolean {
  if (seq === undefined) return true; // legacy: see claimLegacyHitSeq (boundary-routed)
  if (!Number.isFinite(seq)) return false;
  const s = canonicalPeerId(shooter);
  const v = canonicalPeerId(victim);
  if (!s || !v) return false;
  const key = `${s}\u0000${v}`;
  let seen = tracker.get(key);
  if (!seen) {
    seen = new Set();
    tracker.set(key, seen);
  }
  if (seen.has(String(seq))) return false;
  // Bounded FIFO: evict oldest-inserted seqs BEFORE adding so the
  // set never exceeds MAX_SEQ_HISTORY_PER_PEER (long sessions).
  while (seen.size >= MAX_SEQ_HISTORY_PER_PEER) {
    const oldest = seen.values().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
  seen.add(String(seq));
  return true;
}

/**
 * Legacy unstamped `hit`-claim admission (#29953666): publishers
 * that predate the seq stamp (every current GameScene build — the
 * impact-site stamp is a Lane-1 change that has not landed) emit
 * claims with NO shot identity, so claimHitSeq cannot dedup them
 * and a claim delivered over BOTH legs dealt 2xSHELL_DAMAGE
 * (100 -> 32) — live-reproduced at HEAD (firstHitDelta=68) by
 * tests/p2p.spec.ts. Without an identity the only sound boundary
 * signal is TIME: one publisher cannot land two distinct shots on
 * the same victim faster than its own 0.38s fire cooldown (a
 * second shell needs >=0.38s of cooldown plus >=0s of flight,
 * and impacts from one publisher are cooldown-spaced in firing
 * order), while duplicate deliveries of one claim arrive within
 * mesh latency. Admit the first claim per (shooter, victim) and
 * any repeat at least LEGACY_HIT_CLAIM_MIN_GAP_MS after the last
 * ADMITTED one; drop repeats inside the window (they cannot be a
 * distinct shot). Once Lane 1 stamps `seq`, claims take the exact
 * claimHitSeq path and this window retires. Pure (clock in) +
 * unit-tested; fails closed on garbage ids/clock. The tracker
 * holds one entry per (shooter, victim) pair — bounded by the
 * live roster.
 */
export function claimLegacyHitSeq(
  tracker: LegacyHitTracker,
  shooter: string,
  victim: string,
  nowMs: number,
  minGapMs: number = LEGACY_HIT_CLAIM_MIN_GAP_MS,
): boolean {
  if (!Number.isFinite(nowMs) || !Number.isFinite(minGapMs) || minGapMs < 0) return false;
  const s = canonicalPeerId(shooter);
  const v = canonicalPeerId(victim);
  if (!s || !v) return false;
  const key = `${s}\u0000${v}`;
  const last = tracker.get(key);
  if (last !== undefined && nowMs < last + minGapMs) return false; // inside window: cannot be a distinct shot
  tracker.set(key, nowMs);
  return true;
}

export function claimFireSeq(tracker: FireSeqTracker, peerId: string, seq: number): boolean {
  const id = canonicalPeerId(peerId);
  if (!id || !Number.isFinite(seq)) return false;
  let seen = tracker.get(id);
  if (!seen) {
    seen = new Set();
    tracker.set(id, seen);
  }
  if (seen.has(seq)) return false;
  // Bound memory: evict oldest-inserted seqs (Set preserves
  // insertion order) BEFORE adding once the peer is at the cap, so
  // the set size never exceeds MAX_SEQ_HISTORY_PER_PEER.
  while (seen.size >= MAX_SEQ_HISTORY_PER_PEER) {
    const oldest = seen.values().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
  seen.add(seq);
  return true;
}

// --- Expansion-kind dedup (#29953764 Lane 0): the same claim-at-boundary
// discipline as fire/hit, one rule per kind. All trackers are
// session-scoped Maps in the message-handler closure (bounded like
// claimFireSeq), all fail closed on garbage ids/seqs, and every
// function is pure (tracker in, boolean out) so unit tests drive them
// without a libp2p node.

/** Admitted (peerId, seq) pairs for `wallHit`/`fx` — same shape as
 *  FireSeqTracker (shooter-keyed shell seqs). */
export type WallHitSeqTracker = FireSeqTracker;
export type FxSeqTracker = FireSeqTracker;

/** Admitted `wallDown` wallIds — a segment is destroyed at most once:
 *  the first admitted claim per canonical wallId wins, every repeat
 *  (direct leg + relay leg) drops. Bounded by MAX_REMEMBERED_WALL_DOWN. */
export type WallDownTracker = Set<string>;
export const MAX_REMEMBERED_WALL_DOWN = 8192;

export function claimWallDown(tracker: WallDownTracker, wallId: string): boolean {
  if (typeof wallId !== 'string' || !wallId || wallId.length > 256) return false;
  if (tracker.has(wallId)) return false;
  tracker.add(wallId);
  while (tracker.size > MAX_REMEMBERED_WALL_DOWN) {
    const oldest = tracker.values().next().value;
    if (oldest === undefined) break;
    tracker.delete(oldest);
  }
  return true;
}

/** Admitted (authorityPeerId, entityId) → highest seq for `entity`
 *  snapshots: stale/out-of-order snapshots (seq ≤ last admitted for
 *  that authority+entity) drop — the SnapshotBuffer discipline
 *  applied at the boundary so a delayed duplicate can never rewind
 *  a rendered boss. A second authority publishing the same
 *  entityId starts its own ladder (authority transfer stays a
 *  Lane-1 consumer concern; see protocol.ts EntityMessage). */
export type EntitySeqTracker = Map<string, number>;

export const MAX_REMEMBERED_ENTITY_KEYS = 8192;

export function claimEntitySeq(tracker: EntitySeqTracker, peerId: string, entityId: string, seq: number): boolean {
  const id = canonicalPeerId(peerId);
  if (!id || typeof entityId !== 'string' || !entityId || entityId.length > 256 || !Number.isFinite(seq) || seq < 0) return false;
  const key = `${id}\u0000${entityId}`;
  const last = tracker.get(key);
  if (last !== undefined && seq <= last) return false;
  if (last === undefined && tracker.size >= MAX_REMEMBERED_ENTITY_KEYS) {
    const oldest = tracker.keys().next().value;
    if (oldest !== undefined) tracker.delete(oldest);
  }
  tracker.set(key, seq);
  return true;
}

/** Duplicate-`ram`-claim admission: seq-stamped claims reuse the
 *  exact `claimHitSeq` keyspace shape under the `ram:` prefix
 *  (attacker, victim, seq) so a shell seq and a ram seq from the
 *  same publisher never collide; unstamped claims route to
 *  `claimLegacyHitSeq` with the same prefix (boundary-side). */
export function claimRamSeq(tracker: HitSeqTracker, attacker: string, victim: string, seq: number | undefined): boolean {
  if (seq === undefined) return true; // legacy: boundary-routed to the windowed claim
  return claimHitSeq(tracker, `ram:${attacker}`, victim, seq);
}

/** Duplicate-`wallHit` admission: the shooter's shell seq is unique
 *  per shot, so (peerId, seq) is the identity (claimFireSeq shape). */
export function claimWallHitSeq(tracker: WallHitSeqTracker, peerId: string, seq: number): boolean {
  return claimFireSeq(tracker, peerId, seq);
}

/** Duplicate-`fx` admission: (peerId, seq) identity like wallHit.
 *  Cosmetic-only, but an un-deduped re-delivery would double-play
 *  bursts/death effects — cheap to drop at the boundary. */
export function claimFxSeq(tracker: FxSeqTracker, peerId: string, seq: number): boolean {
  return claimFireSeq(tracker, peerId, seq);
}

// --- Phase-1 kind dedup: greeter / peerIntro / entityAttest /
// entityChallenge / upgradeManifest all carry a publisher `seq`
// (claim-at-boundary, same (peerId, seq) shape as fire). One shared
// helper so every new kind dedups re-deliveries (direct + relay legs)
// identically; the boundary keeps one tracker per kind.
export type Phase1SeqTracker = FireSeqTracker;
export function claimPhase1Seq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimFireSeq(tracker, peerId, seq);
}
export function claimGreeterSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}
export function claimPeerIntroSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}
export function claimEntityAttestSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}
export function claimEntityChallengeSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}
export function claimUpgradeManifestSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}
export function claimEntityImpulseSeq(tracker: Phase1SeqTracker, peerId: string, seq: number): boolean {
  return claimPhase1Seq(tracker, peerId, seq);
}

/**
 * Is this conn addr a DIRECT browser<->browser WebRTC (DCUtR)
 * connection — the only conn shape that proves gameplay left the
 * relay? Upstream-verified (@libp2p/webrtc@8.0.2 dist): the DCUtR
 * dialer sets `remoteAddr = ma` (the dialed addr, whose trailing
 * form is `…/p2p-circuit/webrtc/p2p/<peer>` or `/webrtc/p2p/<peer>`)
 * and the receiver sets `remoteAddr = /webrtc/p2p/<peer>` — a
 * `/webrtc` segment that is NOT `/webrtc-direct` and carries NO
 * `/p2p-circuit`. Two non-direct shapes share the `/webrtc`
 * substring and must NOT count: (a) webrtc-direct conns to a public
 * peer (Kubo) carry the full dialed addr
 * `…/udp/4001/webrtc-direct/certhash/…/p2p/<relay>`
 * (private-to-public transport.browser.js `remoteAddr: ma`) —
 * labelling those `webrtc` reads as a proven direct DataChannel
 * to a PLAYER when it is only browser<->Kubo; (b) relayed conns
 * (`…/p2p-circuit/webrtc/…`). Pure (addr string in, boolean out)
 * + unit-pinned; single predicate behind `transportLabel` and the
 * upgrade-completion checks so the pill and the dial loops can
 * never disagree on what `direct` means. */
export function isDirectWebrtcConnAddr(addr: string | null | undefined): boolean {
  const s = addrString(addr);
  return /\/webrtc(\/|$)/.test(s) && !/\/webrtc-direct(\/|$)/.test(s) && !s.includes('/p2p-circuit');
}

/** Exported for tests (BUG-36 classification pins). Behaviour unchanged. */
export const transportLabel = (remoteAddrs: readonly { toString(): string }[] | null | undefined): string[] => {
  const labels = new Set<string>();
  for (const ma of remoteAddrs ?? []) {
    const s = addrString(ma);
    // QA BUG-12: a RELAYED conn's addr is …/p2p-circuit/webrtc/p2p/… —
    // circuit-relay must win over webrtc or relayed conns mislabel as
    // proven-direct DataChannels.
    // #29953689: webrtc-direct (browser<->Kubo) must win over the
    // bare `/webrtc` substring too — it is a direct conn to the
    // RELAY, not to a player (see isDirectWebrtcConnAddr).
    if (s.includes('/p2p-circuit')) labels.add('circuit-relay');
    else if (/\/webrtc-direct(\/|$)/.test(s)) labels.add('webrtc-direct');
    else if (isDirectWebrtcConnAddr(s)) labels.add('webrtc');
    else if (s.includes('/webtransport')) labels.add('webtransport');
    // `/tls/ws` (WebSocketsSecure, Caddy :443) is the secure-wss class
    // (#29956390) — check before bare `/ws` or HTTPS-online reads it
    // as Mixed-Content-dead `ws` and `httpsOnlineTransport` fails a
    // working relay-only mesh.
    else if (s.includes('/wss') || /\/tls\/(sni\/[^/]+\/)?ws(\/|$)/.test(s)) labels.add('wss');
    else if (s.includes('/ws')) labels.add('ws');
  }
  return [...labels];
};

/**
 * BUG-36 (#29953677): is this p2p-status transports field an HTTPS-origin
 * SECURE-transport online? The real contract (BUG-1/#6) is "HTTPS pages
 * come online on a secure transport — never the Mixed-Content-blocked
 * plain ws://". WebTransport was the first secure transport tried, but
 * :8453 WSS (Tailscale Serve, auto-renewing certs) is an equally secure
 * fallback by design (BUG-21 restore). Live probe 2026-12-15: WT dials to
 * skyloft udp/4001 fail `QUIC_TLS_CERTIFICATE_UNKNOWN`/`Opening handshake
 * failed` on BOTH ip4+ip6 for every hash combination (host-side UDP/4001
 * inbound dead — Kubo advertises WT but no QUIC server answers), while WSS
 * carries the peer online in ~3s. Requiring the literal `webtransport`
 * label therefore failed a working mesh. This predicate accepts either
 * secure transport and rejects bare `ws` (would be Mixed-Content dead on
 * https anyway) and `circuit-relay` alone (no underlay proven).
 * Pure + unit-pinned; the prod-kubo HTTPS leg also records a wtHealth
 * trace so a host WT outage stays visible, not silently WSS-masked.
 */
export function httpsOnlineTransport(transportsField: string | null | undefined): boolean {
  const labels = addrString(transportsField).split(',').map((s) => s.trim()).filter(Boolean);
  return labels.includes('webtransport') || labels.includes('wss');
}

/**
 * Build the direct-WebRTC upgrade dial addr through a relay:
 * `<relay-addr>/p2p-circuit/webrtc/p2p/<peer>`. Circuit-relay
 * addrs REQUIRE both PeerIDs: the relay's BEFORE /p2p-circuit and
 * the destination's after /webrtc. Bootstrap multiaddrs end in a
 * trailing `/p2p/<relayId>`, so /p2p-circuit must be INSERTED
 * before it — appending after the PeerID yields an addr the
 * circuit-relay transport rejects outright ("did not have both
 * relay and destination PeerIDs", proven live #29953635). If the
 * base has no trailing /p2p/<id>, append the relay id first
 * (extracted from the base when it contains one, else null —
 * without a relay PeerID no valid circuit addr exists).
 * Pure + unit-tested (BUG-12).
 */
export function circuitUpgradeAddr(base: string | null | undefined, peerIdStr: string): string | null {
  if (typeof base !== 'string') return null; // BUG-39: unsettled base never builds a target
  const m = /^(.*\/p2p\/[^/]+)$/.exec(base);
  if (m) return `${m[1]}/p2p-circuit/webrtc/p2p/${peerIdStr}`;
  const any = /\/p2p\/([^/]+)/.exec(base);
  if (!any) return null;
  return `${base}/p2p/${any[1]}/p2p-circuit/webrtc/p2p/${peerIdStr}`;
}

/**
 * BUG-12 (#29953638, live-diag proven): upgrade dial targets must be
 * DIRECT-dialable webrtc addrs for THIS peer. Peerstore addrs come
 * back in two shapes: (a) the peer's own listen addrs ending
 * `…/p2p-circuit/p2p/<peer>` or bare `…/p2p-circuit/webrtc` (relay
 * reservation advertisement, NO destination suffix) — dialling those
 * targets the RELAY itself, never opens a signaling stream to the
 * peer, and burns the whole dial timeout trying to identify the
 * relay (live diag of the unmodified client: 3 parallel dials per
 * attempt, every one `signal timed out` at 20s, zero `/webrtc`
 * conns); (b) complete `…/p2p-circuit/webrtc/p2p/<peer>` (or plain
 * `/webrtc/p2p/<peer>`) addrs, which splitAddr in @libp2p/webrtc
 * accepts. Only (b) may be dialled. Conversely the constructed
 * <bootstrap>/p2p-circuit/webrtc/p2p/<peer> addrs from
 * circuitUpgradeAddr are always shape (b). Pure + unit-tested.
 */
export function isDirectUpgradeAddr(addr: string | null | undefined, peerIdStr: string, caps: BrowserCapabilities = defaultBrowserCapabilities()): boolean {
  if (typeof addr !== 'string') return false; // BUG-39: unsettled peerstore addr never dialled
  const canon = canonicalPeerId(peerIdStr);
  if (!canon) return false;
  const m = /\/p2p\/([^/]+)\s*$/.exec(addr);
  if (!m) return false;
  if (canonicalPeerId(m[1]) !== canon) return false;
  if (!addr.includes('/webrtc')) return false;
  // #29953683: the whole addr presupposes a DCUtR dial this browser
  // can only make with RTCPeerConnection (the webRTC transport is
  // not even registered without it, #29953682) — reject EVERY form
  // when RTC is absent, mirroring the trigger gate below.
  if (!caps.rtcPeerConnection) return false;
  // #29953669 (Safari residual): a circuit upgrade addr whose UNDERLAY
  // this browser cannot dial can never complete a DCUtR handshake —
  // e.g. a WT-capable peer's `…/webtransport/…/p2p-circuit/webrtc/
  // p2p/<us>` reservation form advertised to a WT-less Safari peer
  // (no WebTransport transport registered ⇒ the dial is denied
  // upstream and the batch slot burns 75s/addr before failing). The
  // peer's own ws/wss-underlay circuit forms (and bare `/webrtc`)
  // stay admitted. Same `isCircuitListenUnderlayDialable` gate as
  // the LISTEN side — a browser must only dial addrs whose underlay
  // transport it registered (listen + dial + upgrade legs).
  // #29953678 (Safari residual): the underlay gate must cover EVERY
  // addr whose underlay this browser cannot dial, not only circuit
  // forms — a non-circuit WT-underlay `/webrtc` form (a WT peer's
  // direct-addr advertisement over WebTransport) slipped past the
  // old `/p2p-circuit`-scoped check and became an upgrade target on
  // WT-less browsers; the dial queue's connection gater (#29953668)
  // denies it downstream, but the doomed dial still churned the error
  // pill every attempt. `isCircuitListenUnderlayDialable` excludes
  // /webtransport/ + /webrtc-direct/ underlays unconditionally
  // (browser dialFilter claims 0 addrs, capability or not); ws/wss
  // underlays, bare `/webrtc`, and any non-WT non-RTCDIRECT underlay
  // stay admitted — so apply it to the whole addr. Same predicate as
  // the listen builder (listen + dial + upgrade legs).
  if (/\/(webtransport|webrtc-direct)(\/|$)/.test(addr) && !isCircuitListenUnderlayDialable(addr, caps)) return false;
  return true;
}

/**
 * BUG-12 cooldown claim: returns true (and stamps now) only when the
 * caller wins the rate-limit slot. The stamp MUST happen
 * synchronously at the claim site — the old code checked the
 * cooldown on entry but stamped it inside an async peerstore
 * `.finally()`, so every `state` message (12Hz per peer) passed the
 * check and queued its own parallel dial batch (live diag: repeated
 * identical `upgrade dial ->` lines within the same second).
 * Pure (clock injected) + unit-tested.
 */
export function claimUpgradeAttempt(attempts: Map<string, number>, peerIdStr: string, nowMs: number, cooldownMs = 8_000): boolean {
  const last = attempts.get(peerIdStr) ?? 0;
  if (nowMs - last < cooldownMs) return false;
  attempts.set(peerIdStr, nowMs);
  return true;
}

/**
 * BUG-12 (#29953644, live trace): single-flight guard for upgrade
 * dial batches. A batch can run up to 3 addrs × 45s = 135s while
 * the cooldown is only 8s — so `claimUpgradeAttempt` happily
 * starts a SECOND batch while the first still dials, and two
 * parallel DCUtR handshakes to the same peer reset each other's
 * streams (`The stream has been reset`, both peers in the live
 * trace). Whoever holds the slot dials; the slot frees when the
 * batch ends (success / exhausted / stopped). Pure (set injected)
 * + unit-tested. Deliberately NOT cleared on success path here —
 * the caller clears in `finally` and on direct-conn detection.
 */
export function claimUpgradeSlot(inFlight: Set<string>, peerIdStr: string): boolean {
  if (inFlight.has(peerIdStr)) return false;
  inFlight.add(peerIdStr);
  return true;
}

/**
 * QA BUG-26 (#29953645, live baseline): `p2p.spec` peer stuck at
 * `connecting:0:...:0` for 60s, never online. Root cause is the
 * bootstrap dial path, the LAST unguarded dial loop: `dialBootstrap()`
 * fired a fresh set of 15s-signal dials immediately AND on every 5s
 * retry tick (`relayPeers===0`), so under SwiftShader load — where a
 * single dial routinely needs >15s of main-thread time — up to 3
 * overlapping dial rounds to the SAME relay addr raced each other
 * and every round's signal expired before identify completed.
 * A node-level probe with the identical transport stack (two
 * libp2p nodes -> scripts/test-relay.mjs via ws) dialled in <2s at
 * host load 15, so the relay/transport path is sound; the browser
 * stall is purely this overlap + too-short signal. Fix, mirroring
 * `claimUpgradeSlot`: single-flight per bootstrap addr —
 * `nextBootstrapDialTargets` claims every not-in-flight addr for
 * the round (the caller releases each in `finally` when its dial
 * settles), and the signal budget rises 15s -> 30s so one dial
 * gets to finish instead of being aborted mid-handshake while its
 * replacement starts. Pure (set injected) + unit-tested.
 */
export const BOOTSTRAP_DIAL_TIMEOUT_MS = 30_000;

/** Lane-0 #29953731 (Safari-chain dial leg): bootstrap-dial HARD
 *  deadline. The 30s `timeoutSignal` only bounds the dial if the
 *  transport honours its AbortSignal — a wedged transport/dial-queue
 *  leg that ignores the signal never settles the awaited
 *  `node.dial()`, so the single-flight slot in
 *  `bootstrapDialInFlight` is never released (`finally` never runs)
 *  and `nextBootstrapDialTargets` returns [] for that addr FOREVER:
 *  the 5s retry tick can never re-dial `:8453` WSS, the node sits at
 *  CONNECTING with zero console errors — the same silent half-dead
 *  class as the #29953725 walk drain, one layer up. Now the dial
 *  races a hard deadline (60s = 2× the healthy signal budget, so a
 *  slow-but-alive handshake is never abandoned early): on expiry we
 *  warn, unlink the slot, and settle as a failed dial (same
 *  `bootstrap dial failed` surface) so the NEXT retry round claims
 *  a fresh dial. The abandoned dial promise is left to settle on
 *  its own (its signal still aborts it at 30s in healthy paths; a
 *  truly wedged one is transport-internal state nobody awaits).
 *  Pure race, unit-tested with injected dial fns. */
export const BOOTSTRAP_HARD_DEADLINE_MS = 60_000;
export async function withBootstrapDialDeadline<T>(
  dial: () => Promise<T>,
  deadlineMs: number = BOOTSTRAP_HARD_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(dial),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] bootstrap dial hard deadline exceeded after ${deadlineMs}ms — releasing dial slot for retry`);
          const e = new Error(`BootstrapDialHardTimeoutError: bootstrap dial did not settle within ${deadlineMs}ms (signal-ignoring dial; slot released for retry)`);
          e.name = 'BootstrapDialHardTimeoutError';
          reject(e);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/** Lane-0 #29953734 (Safari-chain dial leg): DCUtR upgrade-dial HARD
 *  deadline, per leg. #29953731 deliberately left the upgrade dial
 *  unwrapped ("already holds an in-flight slot + 75s signal +
 *  sequential budget; wrapping would abandon a live handshake") —
 *  but the retry contract is the SAME shape as bootstrap: the
 *  single-flight slot (`upgradeInFlight`) releases only in the
 *  batch's `finally`, and the batch's only bound was the per-leg
 *  75s AbortSignal. A signal-ignoring upgrade dial (wedged
 *  transport/dial-queue leg) never settles its leg, so the batch
 *  never reaches `finally`, the slot latches for the node's life,
 *  and `claimUpgradeSlot` refuses every later trigger — direct-
 *  WebRTC upgrade permanently dead for that peer, zero console
 *  errors, retry timer ticking against a claimed slot (the
 *  #29953731 silent half-dead class, one flavour up).
 *  Fix keeps the batch contract intact (sequential legs,
 *  stop-at-first-success, receiver's 60s inbound timeout still
 *  fires first) and adds ONLY a per-leg hard race at 90s = the
 *  leg's own 75s signal budget + 15s grace, so a slow-but-alive
 *  45-75s handshake is never abandoned early — only a leg that
 *  ignores its own signal is cut, surfacing through the existing
 *  `webrtc upgrade dial failed` catch, after which the batch
 *  moves to the next addr (or settles and releases the slot for
 *  the next cooldown round). Deliberately NOT `withBootstrapDialDeadline`:
 *  its 60s default sits INSIDE this leg's healthy 75s budget.
 *  Pure race, unit-tested with injected dial fns. */
export const UPGRADE_DIAL_HARD_DEADLINE_MS = 90_000;
export async function withUpgradeDialDeadline<T>(
  dial: () => Promise<T>,
  deadlineMs: number = UPGRADE_DIAL_HARD_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(dial),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] webrtc upgrade dial hard deadline exceeded after ${deadlineMs}ms — abandoning leg (signal-ignoring dial; next addr/retry may proceed)`);
          const e = new Error(`UpgradeDialHardTimeoutError: webrtc upgrade dial did not settle within ${deadlineMs}ms (signal-ignoring dial; leg abandoned)`);
          e.name = 'UpgradeDialHardTimeoutError';
          reject(e);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/** Lane-0 #29953735 (Safari-chain peerstore leg): peerStore.get HARD
 *  deadline. Every read races this bound — the reads themselves look
 *  like local-store lookups, but the peerstore can be backed by a
 *  datastore whose read never settles (wedged IDB transaction / wedged
 *  tracker lock — the same signal-ignoring-hang class the dial legs
 *  #29953731/#29953734 closed, and IDB is the Safari-class storage
 *  layer this chain hunts). Two of the three call sites are
 *  slot/claim-critical: (a) the upgrade batch hangs its ENTIRE dial
 *  behind `peerStore.get(...).catch(...).finally(doDial)` — a hung get
 *  means `finally` never fires, `doDial` never runs (the constructed
 *  `circuitUpgradeAddr` targets, which need NO peerstore, never dial),
 *  and the `upgradeInFlight` single-flight slot latches for the node's
 *  life — direct WebRTC upgrade dead for that peer, zero console
 *  errors; (b) the hop-evidence bail's fallback get never logs its
 *  `hop=unknown` classification, so a GAP-1 trace just goes silent.
 *  The third (read-back for the deferred specific listens) is
 *  claim-critical the other way: a hung get means hop evidence is
 *  NEVER reassessed and the deferred `:8453` WSS circuit listen never
 *  late-starts. Fix: race each get at 5s (a healthy in-memory/IDB read
 *  lands in ms); on expiry REJECT with a named
 *  `PeerStoreGetTimeoutError` so every caller's existing `.catch`
 *  sees the same shape as a peerstore miss (batch still runs doDial
 *  on the constructed addrs, bail still logs hop=unknown, read-back
 *  still fails open) — the deadline degrades to the already-proven
 *  miss path, never to a new one. Timer unref'd, cleared on settle.
 *  Pure race, unit-tested with injected get fns. */
export const PEERSTORE_GET_HARD_DEADLINE_MS = 5_000;
export async function withPeerStoreGetDeadline<T>(
  get: () => Promise<T>,
  deadlineMs: number = PEERSTORE_GET_HARD_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(get),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] peerStore.get hard deadline exceeded after ${deadlineMs}ms — continuing without it (peerstore read hung)`);
          const e = new Error(`PeerStoreGetTimeoutError: peerStore.get did not settle within ${deadlineMs}ms (peerstore read hung)`);
          e.name = 'PeerStoreGetTimeoutError';
          reject(e);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/**
 * Lane-0 #29953744 (Safari-chain listen leg): deferred specific-circuit
 * `transportManager.listen` HARD deadline. The hop=yes late-start is
 * fire-and-forget, but its completion is load-bearing: `.then(() =>
 * refreshPeers())` is the refresh that surfaces the newly-reserved
 * `/p2p-circuit` listen (advertised own addrs / self:peer:update only
 * fire upstream on settle paths). A signal-ignoring hung listen leg
 * (wedged circuit-relay reservation dial behind it on a WT-less
 * Safari — the same transport-hang class #29953731/#29953734 bounded
 * for dials) never runs that `.then`, refreshPeers never re-reads,
 * and the `deferredLateStartLine` trace just goes silent: the upgrade
 * wait keeps reporting "waiting for relay reservation" with zero
 * console errors — the silent half-dead class, one flavour up. The
 * exactly-once `claimDeferredLateStart` claim is already taken, so a
 * later identify update can never re-fire the refresh either.
 * Fix: race the listen at 30s (a healthy WSS reservation lands in
 * well under that; the per-address dial budget is already 30s); on
 * expiry REJECT with a named `DeferredListenTimeoutError` so the
 * caller's existing `.catch` degrades to the already-proven
 * fire-and-forget path, and warn naming the addrs so a GAP-1 trace
 * classifies "late-start hung" in one run. The abandoned listen is
 * left to settle (upstream listener state; its completion is
 * harmless and `self:peer:update` still picks it up). Timer unref'd,
 * cleared on settle. Pure race, unit-tested with injected fns. */
export const DEFERRED_LISTEN_HARD_DEADLINE_MS = 30_000;

/** Lane-0 #29953746 (Safari-chain publish leg): gossipsub publish
 *  HARD deadline. The deferred-listen race above bounds a listen;
 *  the same class remained at the LAST bare await in this module:
 *  publish() awaited pubsub.publish(...) unbounded inside its
 *  fire-and-forget async wrapper. publish() runs at ~12 Hz (state
 *  ticks) plus fire/hit legs, so a wedged publish (wedged gossipsub
 *  mesh / stalled stream to the relay on a WT-less Safari) leaked
 *  one never-settling promise per call — unbounded closure/memory
 *  growth for the node's life, zero console errors, and the player
 *  silently goes dark (no state leaves) while status still reads
 *  online. Fix: race each publish at 5s (a healthy mesh publish
 *  lands in ms); on expiry WARN (throttled to 1/30s so a wedged
 *  mesh cannot console-flood at 12 Hz) and resolve — the caller
 *  already catches, and a dropped tick self-heals on the next
 *  12 Hz state. The abandoned publish is left to settle (upstream
 *  gossipsub state; a late arrival of a stale tick is harmless —
 *  receivers interpolate). Late rejections are swallowed (noop
 *  catch) so the cure never manufactures an unhandled rejection.
 *  Pure race, unit-tested with injected publish fns. */
export const PUBLISH_HARD_DEADLINE_MS = 5_000;

/** Lane-0 #29953749 (TOP Safari residual, post-start pubsub leg):
 *  the #29953740 optional-chains guard a MISSING pubsub service, but
 *  `pubsub?.subscribe?.(topic)` + the four `addEventListener` calls
 *  still invoke the PRESENT service bare, synchronously, inside
 *  `start()` AFTER `createLibp2p` succeeded (the node is live,
 *  already dialling). A gossipsub build whose subscribe/listener
 *  registration throws synchronously on an exotic/stripped engine
 *  (missing internal slot the constructor path already survived)
 *  then throws straight out of `start()` — GameScene's catch flips
 *  the pill to the permanent error state for a node that IS online:
 *  the #29953740 node-never-starts class, one frame further in
 *  (optional-chain guards absence, not a throwing present leg).
 *  Fix: every post-create pubsub-wiring invocation goes through
 *  `safePubsubWire` — one throwing leg warns once (named
 *  `[netClient] pubsub wiring <what> failed…`) and drops ONLY that
 *  leg: the node stays dial-only over bootstrap WSS, direct peers
 *  still roster via `refreshPeers`, and gameplay continues solo
 *  instead of the permanent error pill. Pure (fn in, boolean out)
 *  + unit-tested incl. the throwing matrix; each wiring leg is
 *  safe-wrapped individually so one throw cannot skip its siblings
 *  (a throw from `subscribe` must not cost the `message` listener
 *  and vice-versa). */
export function safePubsubWire(what: string, wire: () => void, warn: (line: string) => void = (line) => console.warn(line)): boolean {
  try {
    wire();
    return true;
  } catch (e) {
    warn(`[netClient] pubsub wiring ${what} failed (continuing dial-only, node stays up): ${e instanceof Error ? e.message.slice(0, 180) : String(e).slice(0, 180)}`);
    return false;
  }
}
let lastPublishDeadlineWarnMs = -Infinity;
export async function withPublishDeadline<T>(
  publish: () => Promise<T>,
  deadlineMs: number = PUBLISH_HARD_DEADLINE_MS,
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pubP = Promise.resolve().then(publish);
  pubP.catch(() => undefined);
  try {
    return await Promise.race([
      pubP,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          const now = Date.now();
          if (now - lastPublishDeadlineWarnMs >= 30_000) {
            lastPublishDeadlineWarnMs = now;
            console.warn(`[netClient] publish hard deadline exceeded after ${deadlineMs}ms \u2014 dropping tick (gossipsub publish hung)`);
          }
          resolve(undefined);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
export async function withDeferredListenDeadline<T>(
  listen: () => Promise<T>,
  deadlineMs: number = DEFERRED_LISTEN_HARD_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listenP = Promise.resolve().then(listen);
  listenP.catch(() => undefined);
  try {
    return await Promise.race([
      listenP,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          console.warn(`[netClient] deferred listen hard deadline exceeded after ${deadlineMs}ms — continuing without refresh (listen leg hung)`);
          const e = new Error(`DeferredListenTimeoutError: transportManager.listen did not settle within ${deadlineMs}ms (deferred specific listen hung; refresh skipped)`);
          e.name = 'DeferredListenTimeoutError';
          reject(e);
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
/**
 * QA BUG-26 (#29953648, dial-queue source read @libp2p 3.5.6):
 * the OUTER dial budget above is not the whole story — DialQueue
 * wraps EACH address in `AbortSignal.timeout(addressDialTimeout)`
 * (upstream default 6s) and anySignal-merges it with our outer
 * signal. A 6s-killed address dial surfaces as
 * `TimeoutError('signal timed out')` while the outer signal is
 * still live, so the batch retries the SAME address again and
 * again — each time the per-address budget is consumed mostly by
 * `calculateMultiaddrs` (gater+peerstore+resolve under SwiftShader
 * load) before the WS handshake even starts. Live repro this run
 * (load 3, previous runs blamed load): both browsers stuck
 * `connecting:0` with `bootstrap dial failed: signal timed out`
 * ×3+ at 30s; a node probe with the identical transport stack
 * dials the same relay in 152ms, so the relay/transport path is
 * sound and only the browser's per-address budget is too small.
 * Fix: raise the upstream `addressDialTimeout` init knob to match
 * the outer budget (addressDialTimeout >= BOOTSTRAP_DIAL_TIMEOUT_MS
 * is pinned by unit test) so a single slow-but-alive handshake
 * finishes instead of being aborted mid-flight by the inner 6s
 * signal. Pure constant + unit-tested; config wiring in start().
 */
/** Lane-0 #29953745 (Safari-chain teardown completion): node-start
 *  slot claim. `createLibp2p` takes 0.1–3s under load (45s deadline
 *  #29953729) and `stop()` only tears down `node` when the variable
 *  is already assigned — an unmount/stop DURING that window (React
 *  StrictMode remount, route change, flaky-mobile tab discard on
 *  exactly the WT-less Safari surface) resolved stop() with
 *  `node === null`, then the create landed, `node = …` assigned,
 *  and start() proceeded to wire listeners/pubsub/retryTimer on a
 *  node nobody will ever stop: a ghost peer advertising listens
 *  behind every remount, its retry interval never cleared (the
 *  timer is assigned AFTER stop already ran) — the #29953684
 *  ghost-peer class recreating itself one frame earlier, upstream
 *  of every bounded stop (#29953727/#29953728/#29953742/#29953743
 *  all presuppose `node` is assigned). Fix: a single synchronously-
 *  claimed slot. start() claims it with the created node the moment
 *  create settles; stop() claims it with 'stopped' SYNCHRONOUSLY
 *  (before its first await, so no create-settle microtask can
 *  interleave). Whoever claims first wins: a create that settles
 *  after stop claimed the slot is a surplus node — the caller
 *  bounded-stops it via withNodeStopDeadline and throws instead
 *  of wiring a zombie; a stop() after the claim sees `node` and
 *  tears it down through the existing bounded path. Returns the
 *  claimed value, or null when the slot was already taken. */
export function allocateNodeStartSlot<T>(slot: { current: T | null }, value: T): T | null {
  if (slot.current !== null) return null;
  slot.current = value;
  return value;
}

export const ADDRESS_DIAL_TIMEOUT_MS = 30_000;
export function nextBootstrapDialTargets(list: readonly string[], inFlight: Set<string>): string[] {
  const targets: string[] = [];
  for (const ma of list) {
    if (!ma || inFlight.has(ma)) continue;
    inFlight.add(ma);
    targets.push(ma);
  }
  return targets;
}

/**
 * Lane-0 #29953712: refresh the dynamic `./bootstrap.json` discovery
 * at most once per session — an expired WebTransport certhash must
 * refresh WITHOUT a page reload, but a flapping origin must not
 * re-probe every retry tick. Pure throttle predicate (last ms + now +
 * interval in, boolean out); `0`/missing last probe = never probed =
 * claimable. The interval floors at 0, so a degenerate/NaN interval
 * can never wedge the refresh shut forever (NaN comparisons read as
 * "due", the safe direction for rediscovery).
 */
export const DYNAMIC_BOOTSTRAP_REFRESH_MS = 10 * 60_000;
export function claimDynamicBootstrapRefresh(
  lastProbeMs: number | null | undefined,
  nowMs: number,
  intervalMs: number = DYNAMIC_BOOTSTRAP_REFRESH_MS,
): boolean {
  if (lastProbeMs == null || !Number.isFinite(lastProbeMs)) return true;
  if (!Number.isFinite(nowMs)) return false;
  const interval = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 0;
  return nowMs - lastProbeMs >= interval;
}

/**
 * Lane-0 #29953712: the dynamic-merge line, extracted pure so the
 * continuous-rediscovery invariant is unit-pinned in one place —
 * fresh `./bootstrap.json` addrs go AHEAD of the current list
 * (new certhashes dial first), de-duplicated, then re-filtered
 * through the SAME `usableBootstrap` choke point every other source
 * passes (https-ws + WT/RTCDIRECT capability + browser-dialable
 * legs all re-applied to the fresh set). Empty/missing dynamic =
 * current list unchanged (the `[]` fallback is the pinned CID copy
 * + defaults, never an empty boot).
 */
export function mergeDynamicBootstrap(
  current: readonly string[],
  dynamic: readonly string[] | null | undefined,
  protocol: string | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  const dyn = (dynamic ?? []).filter((ma) => typeof ma === 'string' && ma.length > 0);
  if (dyn.length === 0) return [...current];
  return usableBootstrap([...new Set([...dyn, ...current])], protocol, caps);
}

/**
 * QA BUG-28 (#29953652): derive the pill's player count. Input sets
 * are ALREADY canonicalised by the caller (see refreshPeers). The
 * roster set (peers whose signed `state` the app has actually
 * received) is the FLOOR: gossipsub mesh/subscriber sets and the
 * connection set are transport bookkeeping that can transiently read
 * EMPTY while messages keep flowing (floodPublish through the
 * forwarding-only Kubo relay, prune/graft churn, a dropped direct
 * conn) — deriving the count from those alone flipped the pill to
 * `P2P CONNECTING… 0 players · 0 relay` (QA @7138a09, error-context
 * snapshot) while the scoreboard listed the opponent in the same
 * frame. The roster can only SHRINK via an explicit report, so the
 * count can never drop to 0 under a live roster. NetStatus doc:
 * `playerPeers` is this union, never either source alone.
 */
export function playerPeerIds(reported: Iterable<string>, direct: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of reported) if (id) out.add(id);
  for (const id of direct) if (id) out.add(id);
  return out;
}

/**
 * BUG-12: is the remote DCUtR-upgradeable right now? @libp2p/webrtc
 * `splitAddr` dials the circuit portion via transportManager — with
 * NO live relay connection that becomes a fresh relay dial whose
 * upgrade+identify eats the dial signal (live diag: `Remote sent
 * GoAway` + 20s timeouts). Gate: only attempt while WE hold a
 * circuit (reservation) multiaddr. The retry timer re-claims the
 * slot once the reservation lands. Pure (addrs passed in) +
 * unit-tested.
 */
/** #29953690 (Safari-chain completion): is the reservation gate
 *  satisfiable by an addr this browser can actually SIGNAL over?
 *  `canAttemptUpgrade` asks only 'do we hold any /p2p-circuit addr'
 *  — but a WT-underlay reservation form (`…/webtransport/…/
 *  p2p-circuit`) advertises on a WT-less browser (bare discovery
 *  can land reservations over underlays this browser did not dial)
 *  while its upgrade dial targets are ALL excluded by
 *  `isCircuitListenUnderlayDialable` (#29953673) — so tryUpgrade
 *  would proceed past the gate, build ZERO dialable targets, and
 *  silently no-op instead of logging the upgrade-wait bail that
 *  classifies host-no-hop vs retry on the prod path. Gate the
 *  reservation addr by the SAME underlay predicate as the listen /
 *  dial / upgrade legs: ws/wss-underlay reservations (and bare
 *  `/p2p-circuit`, which carries no underlay and reserves over a
 *  dialable transport) satisfy the gate on every browser; WT /
 *  webrtc-direct-underlay forms never do. Pure (addrs + caps in). */
export function canAttemptUpgradeDialable(
  ownAddrs: readonly string[] | null | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): boolean {
  return (ownAddrs ?? []).some((a) => addrString(a).includes('/p2p-circuit') && isCircuitListenUnderlayDialableOrBare(addrString(a), caps));
}

/** Bare `/p2p-circuit` (RelayDiscovery) carries NO underlay segment
 *  — it is not a WT/RTCDIRECT form, so it passes the underlay gate
 *  like a ws/wss form. Any addr whose underlay IS /webtransport/ or
 *  /webrtc-direct/ fails unconditionally (#29953673); everything
 *  else passes iff `isCircuitListenUnderlayDialable` admits it. */
function isCircuitListenUnderlayDialableOrBare(addr: string | null | undefined, caps: BrowserCapabilities): boolean {
  if (typeof addr !== 'string') return false;
  if (/\/(webtransport|webrtc-direct)(\/|$)/.test(addr)) return false;
  if (addr === '/p2p-circuit') return true;
  return isCircuitListenUnderlayDialable(addr, caps);
}

export function canAttemptUpgrade(ownAddrs: readonly string[] | null | undefined): boolean {
  return (ownAddrs ?? []).some((a) => addrString(a).includes('/p2p-circuit'));
}

/** S3 fast-connect (Phase-1): may the dialer start a direct WebRTC
 *  upgrade NOW? True when the historical own-reservation gate holds
 *  (`canAttemptUpgradeDialable`) OR when this browser can speak RTC
 *  and is connected to at least one relay peer — the relay can signal
 *  DCUtR before our own reservation round-trip lands, so waiting for
 *  the reservation only adds seconds to first contact. RTC-absent
 *  browsers never dial (relayPeers alone is not enough). Pure. */
export function canDialWebRtcViaRelay(
  ownAddrs: readonly string[] | null | undefined,
  relayPeers: number,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): boolean {
  if (canAttemptUpgradeDialable(ownAddrs, caps)) return true;
  return !!caps.rtcPeerConnection && Number.isFinite(relayPeers) && relayPeers > 0;
}

/** Ephemeral-relay online preservation (Phase-1): after a member
 *  intentionally releases its bootstrap relay, `relayPeers` reads 0
 *  but the HUD must stay 'online' while direct WebRTC peers carry the
 *  mesh. Pure predicate behind refreshPeers' state derivation. */
export function shouldStayOnlineAfterRelayRelease(
  relayReleased: boolean,
  directWebrtcPeers: number,
): boolean {
  return relayReleased === true && Number.isFinite(directWebrtcPeers) && directWebrtcPeers > 0;
}

/** Grace window after a deferred circuit-listen attempt before a
 *  missing `/p2p-circuit` address may be read as an EXPIRED/lost
 *  reservation (Kubo reservations live ~1h upstream; a relay
 *  disconnect/release kills ours silently) rather than a listen
 *  still in flight. 15s ≫ a healthy reservation round-trip
 *  (probe-proven ~200ms) yet ≪ the reservation lifetime, so a
 *  dead reservation self-heals within one retry tick + grace. */
export const RELAY_RESERVATION_RENEW_GRACE_MS = 15_000;

/** Long-session relay-reservation renewal predicate (pure): should
 *  the retry timer clear the deferred-listen claim and re-run
 *  `transportManager.listen(specifics)` for our connected relays?
 *  True only when ALL hold: a relay-reservation listen was
 *  ATTEMPTED at least `graceMs` ago (`lastListenAttemptMs`, 0 =
 *  never — never renewable), we are connected to our own bootstrap
 *  relay (`relayPeers > 0`), the relay was not intentionally
 *  released (`relayReleased`), this was not a dial-only start
 *  (`dialOnlyStart`), and `ownAddrs` (node.getMultiaddrs()) carries
 *  NO `/p2p-circuit` address — i.e. the reservation expired/was
 *  dropped after the listen landed. A present circuit addr, a
 *  released relay, no relay conn, or a listen still inside the
 *  grace window all read false (no re-listen churn). */
export function shouldRenewRelayReservation(input: {
  ownAddrs: readonly string[] | null | undefined;
  relayPeers: number;
  relayReleased: boolean;
  dialOnlyStart: boolean;
  lastListenAttemptMs: number;
  nowMs: number;
  graceMs?: number;
}): boolean {
  const graceMs = input.graceMs ?? RELAY_RESERVATION_RENEW_GRACE_MS;
  if (!Number.isFinite(input.lastListenAttemptMs) || input.lastListenAttemptMs <= 0) return false;
  if (!Number.isFinite(input.nowMs) || input.nowMs - input.lastListenAttemptMs < graceMs) return false;
  if (input.relayReleased || input.dialOnlyStart) return false;
  if (!Number.isFinite(input.relayPeers) || input.relayPeers <= 0) return false;
  for (const a of input.ownAddrs ?? []) {
    if (addrString(a).includes('/p2p-circuit')) return false;
  }
  return true;
}

/** Long-session WebRTC-upgrade selection (pure): the candidates
 *  that still need a direct-WebRTC upgrade THIS tick — canonical
 *  candidate ids minus peers already direct, in first-seen order,
 *  capped at `maxPerTick` (default 2) so a joining burst never
 *  fans out into parallel DCUtR dials. The retry timer calls this
 *  on EVERY tick: the old 'webrtc' in transports gate
 *  latched true forever once ANY peer (Peer B) went direct, so
 *  later joiners (Peer C/D/E) whose first dial glared/failed were
 *  never retried and vanished at Kubo's 120s relay cutoff.
 *  Un-canonisable/empty ids drop; duplicates collapse. */
export function selectPeersNeedingWebrtcUpgrade(
  candidates: readonly string[] | null | undefined,
  directPeerIds: readonly string[] | null | undefined,
  maxPerTick = 2,
): string[] {
  const direct = new Set<string>();
  for (const id of directPeerIds ?? []) {
    const c = canonicalPeerId(id ?? '');
    if (c) direct.add(c);
  }
  const cap = Number.isFinite(maxPerTick) ? Math.max(0, Math.floor(maxPerTick)) : 2;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of candidates ?? []) {
    if (out.length >= cap) break;
    const c = canonicalPeerId(id ?? '');
    if (!c || direct.has(c) || seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}

/** Proactive relay-limit rescue threshold: a still-relayed peer
 *  whose live Circuit Relay limit reads under this many seconds
 *  left is dialled NOW (before Kubo's 120s cutoff drops it). */
export const RELAY_LIMIT_RESCUE_THRESHOLD_SEC = 30;

/** Long-session pre-120s rescue predicate (pure): true when the
 *  evidence shows a NON-direct, limited peer whose live limit
 *  countdown (`limitSecondsLeft`, the Circuit Relay v2
 *  seconds-remaining getter) is under `thresholdSec` — upgrading
 *  inside that window beats the cutoff. Direct peers never need a
 *  rescue; unlimited peers (`limited:false`) and unreadable
 *  countdowns (null) never fire. */
export function shouldRescueRelayLimitedPeer(
  evidence: readonly PeerConnEvidence[] | null | undefined,
  thresholdSec: number = RELAY_LIMIT_RESCUE_THRESHOLD_SEC,
): boolean {
  for (const e of evidence ?? []) {
    if (e && !e.direct && e.limited && e.limitSecondsLeft !== null && e.limitSecondsLeft !== undefined && Number.isFinite(e.limitSecondsLeft) && e.limitSecondsLeft < thresholdSec) return true;
  }
  return false;
}

/**
 * #29953683 (Safari-chain completion): can THIS browser run the
 * direct-WebRTC (DCUtR) upgrade AT ALL? Every other leg of the
 * upgrade path is capability-gated (constructed/own/peerstore
 * targets via isCircuitListenUnderlayDialable + isDirectUpgradeAddr,
 * the connection gater, transport registration in
 * browserTransports) — but the upgrade TRIGGER itself was not:
 * on an RTC-less browser (no `RTCPeerConnection` global, no
 * `webRTC()` transport registered since #29953682) `tryUpgrade-
 * ToWebRTC` still built DCUtR dial targets and dialled them on
 * every `state` (12Hz) + 5s retry tick — every dial a guaranteed
 * failure churned into the error pill as `webrtc upgrade dial
 * failed`, forever, while gameplay rode the WSS relay fine.
 * Gate the trigger on the SAME cap that withholds the transport:
 * RTC-present browsers (every default browser incl. Safari/iOS,
 * where DCUtR is the upgrade path) are byte-identical; RTC-absent
 * browsers simply never attempt (the relayed conn carries the
 * game). Pure — omitted caps read the real globals (Node = absent).
 */
export function canDialWebRtcUpgrade(
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): boolean {
  return caps.rtcPeerConnection;
}

/**
 * GAP-1 / BUG-31 (#29953656, @libp2p/circuit-relay-v2@4.2.20 source +
 * live probes): bare `/p2p-circuit` listen only starts RELAY
 * DISCOVERY (random walk) — with no peer routing it finds 0 relays
 * forever (NoPeerRoutersError), so getMultiaddrs stays EMPTY and
 * the canAttemptUpgrade gate above silently bails every direct
 * WebRTC upgrade on the prod-Kubo path: zero `[netClient] upgrade
 * dial` lines ever fired (QA BUG-31). A SPECIFIC listen addr
 * `<relay-addr>/p2p/<relayId>/p2p-circuit` instead makes a direct
 * reservation (openConnection + reserve) and yields
 * `…/p2p-circuit/webrtc/p2p/<us>` addrs — probe-proven against
 * both the local test relay and real Kubo over :8453 WSS (200ms),
 * and this is the form p2p.spec's local-relay path already used
 * implicitly via peerstore discovery. So LISTEN on one specific
 * circuit addr per usable bootstrap relay (browser-dialable +
 * not insecure-ws on https: — the same gates as the dial list).
 * Pure (list + protocol in, addr strings out) + unit-tested.
 *
 * Human mobile report 2026-12-14 ~20:15 CET — `UnsupportedListen-
 * AddressesError` on Safari/WebKit-class browsers (no `WebTransport`
 * global): this builder used to append `/p2p-circuit` to the
 * WebTransport bootstrap too, producing a
 * `…/webtransport/certhash…/p2p/<relay>/p2p-circuit` listen addr.
 * Verified in installed sources (@libp2p/circuit-relay-v2@4.2.20
 * `CircuitListen` = trailing `[/p2p/<id>, /p2p-circuit]`;
 * `@libp2p/webtransport` browser `listenFilter() = []` by design):
 * the circuit-relay listener decapsulates to the WT relay addr and
 * tries to open a reservation connection over a WebTransport
 * underlay that cannot exist on Safari (no global → WT
 * `dialFilter = []`), so that listen always fails after its 5s
 * budget — and on a WT-less browser the surviving listens
 * (`/webrtc`, bare `/p2p-circuit`, the doomed WT circuit) can ALL
 * fail, at which point libp2p@3.5.6's transport-manager THROWS
 * `UnsupportedListenAddressesError` (default `FATAL_ALL`) and the
 * node never starts. Fix: only emit circuit listens for relay
 * addrs whose UNDERLAY is dialable in this browser — ws/wss always
 * (incl. plain ws on http origins). webtransport / webrtc-direct
 * underlays are NEVER emitted (#29953673: browser dialFilter
 * claims 0 addrs + listenFilter=[] by design, capability or not —
 * see `isCircuitListenUnderlayDialable`, which owns this decision;
 * `_caps` is kept only for the shared call-site signature). Pure:
 * capability passed in, unit-tested for https × {WT present, WT
 * absent} × bootstrap mixes.
 */
export function circuitListenAddrs(
  bootstrapList: readonly string[],
  protocol: string | undefined,
  caps: { webTransport: boolean; rtcPeerConnection: boolean } = defaultBrowserCapabilities(),
): string[] {
  const out: string[] = [];
  for (const ma of bootstrapList ?? []) {
    // #29953750 (public-fleet directive): publics are discovery-only
    // — NEVER a circuit listen/reservation against a public
    // bootstrapper (etiquette + they are not our relays; skyloft
    // `:8453` WSS stays the sole specific reservation). Checked
    // FIRST, before the underlay predicate (a dnsaddr form has no
    // ws/wss underlay to test anyway).
    if (isPublicBootstrapAddr(ma)) continue;
    if (!isBrowserDialableBootstrapAddr(ma)) continue;
    if (protocol === 'https:' && isInsecureWsAddr(ma)) continue;
    if (!isCircuitListenUnderlayDialable(ma, caps)) continue;
    if (!/\/p2p\/[^/]+\s*$/.test(ma)) continue; // trailing relay /p2p/<id> required
    const listen = `${ma}/p2p-circuit`;
    if (!out.includes(listen)) out.push(listen);
  }
  return out;
}

/**
 * The FULL `addresses.listen` array for `createLibp2p` — the bare
 * legs plus one specific circuit reservation per usable relay.
 * Extracted as the single pure builder (#29953671) so the exact
 * listen set a WT-less browser boots with is unit-pinned in one
 * place: a WT-underlay `…/webtransport/…/p2p-circuit` entry can
 * NEVER appear when `caps.webTransport` is false (Safari/iOS
 * <26.4), on ANY origin — https included, where
 * `usableBootstrap` also drops the plain-ws fallback so the
 * `:8453` WSS circuit is the only specific reservation. Bare
 * `/webrtc` + `/p2p-circuit` stay unconditional (their transports
 * register in every browser; NO_FATAL tolerates their failure).
 * Pure (list + protocol + caps in) + unit-tested for
 * https × {WT present, WT absent} × bootstrap mixes.
 */
export function nodeListenAddrs(
  bootstrapList: readonly string[],
  protocol: string | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  // #29953682: the bare `/webrtc` leg is RTC-gated HERE too — a
  // listen the @libp2p/webrtc listener can never succeed on
  // (no RTCPeerConnection global) must never be emitted on the
  // PRIMARY path either (`dialOnlyListenAddrs` gated only the
  // UnsupportedListenAddressesError RETRY; `startupListenAddrs`
  // below applies the same gate to the boot set).
  return [...bareListenAddrs(caps), ...circuitListenAddrs(bootstrapList, protocol, caps)];
}

/** Bare legs that can succeed in THIS browser: `/webrtc` needs
 *  `RTCPeerConnection`; `/p2p-circuit` (RelayDiscovery over the
 *  registered ws/wss + circuit transports) is unconditional.
 *  Single source for the bare-leg gate shared by
 *  `nodeListenAddrs` / `startupListenAddrs` / `dialOnlyListenAddrs`.
 *  Pure (caps in, addrs out) + unit-pinned. */
function bareListenAddrs(caps: BrowserCapabilities): string[] {
  return caps.rtcPeerConnection ? ['/webrtc', '/p2p-circuit'] : ['/p2p-circuit'];
}

/** Capability flags for transports that are browser-optional. Pure
 *  shape (booleans in) so `circuitListenAddrs` stays unit-testable;
 *  `defaultBrowserCapabilities` reads the real globals. */
export interface BrowserCapabilities {
  webTransport: boolean;
  rtcPeerConnection: boolean;
}

export function defaultBrowserCapabilities(): BrowserCapabilities {
  const g = globalThis as { WebTransport?: unknown; RTCPeerConnection?: unknown };
  return { webTransport: g.WebTransport != null, rtcPeerConnection: g.RTCPeerConnection != null };
}

/**
 * Is the transport UNDER a relay bootstrap addr dialable in this
 * browser? The relay addr's own carries — `/wss//ws/` → websockets
 * (always); `/webtransport/` → needs the `WebTransport` global;
 * `/webrtc-direct/` → needs `RTCPeerConnection`. A circuit listen
 * over an undialable underlay can never complete its reservation,
 * so it must never be emitted (see `circuitListenAddrs`). Pure +
 * unit-tested.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- caps kept for call-site signature (see body)
export function isCircuitListenUnderlayDialable(addr: string | null | undefined, _caps: BrowserCapabilities): boolean {
  if (typeof addr !== 'string') return false; // BUG-39: unsettled addr is never a dialable underlay
  // #29953673: capability ≠ dialability. Live probe (#29953673,
  // scripts/listen-probe.mjs on hyrulecastle) proved `@libp2p/
  // webtransport@6.0.50`'s browser `dialFilter` claims ZERO addrs
  // even with the global present (live transport-manager check:
  // `@libp2p/webtransport:0` for Kubo's WT bootstrap), and its
  // `listenFilter()=[]` by design — so a WT-underlay circuit listen
  // (`…/webtransport/…/p2p-circuit`) can NEVER complete its
  // reservation from a browser, WT present or not. Failing trace at
  // HEAD (prod-kubo.spec): both peers meshed via gossipsub yet
  // `upgrade waiting for relay reservation (no /p2p-circuit listen
  // addr yet)` forever — the WT circuit listen consumed the listen
  // slot and never landed. Exclude WT-underlay circuit listens
  // entirely (bare `/p2p-circuit` + `/webrtc` already cover relay
  // discovery); ws/wss-underlay circuit listens (the :8453 WSS
  // reservation, live-proven against Kubo) are the only specifics.
  // webrtc-direct is the same class: browser `listenFilter()=[]` by
  // design (dial-only), so a circuit listen over it can never reserve
  // from a browser either. `_caps` kept for the call-site signature
  // (all five capability legs pass it); the WT/RTCDIRECT legs are now
  // unconditionally undialable-in-browser regardless of the global.
  if (/\/webtransport(\/|$)/.test(addr)) return false;
  if (/\/webrtc-direct(\/|$)/.test(addr)) return false;
  // #29956402 (audit #13): a ws/wss underlay no transport claims
  // (`/wss/wss`, `/tls/wss`, …) can never complete a reservation
  // either — never emit its circuit listen. Single-`/tls/ws` and
  // lone-`/wss` underlays untouched (the `:8453` + Caddy legs).
  if (isUnclaimableWebSocketAddr(addr)) return false;
  if (/\/(wss|ws)(\/|$)/.test(addr)) return true; // incl. `/tls/ws` WebSocketsSecure (#29956390)
  return false;
}

/**
 * #29953669: is this error libp2p's guarded listen failure
 * (`UnsupportedListenAddressesError` — its `name` in
 * libp2p@3.5.6 `errors.js`)? Name/message check (not instanceof
 * the class) so the predicate stays pure + unit-testable without
 * importing libp2p internals; anything else is NOT retried — a
 * dial-only rebuild would mask a real config/transport bug.
 * Exported for tests.
 */
export function isUnsupportedListenError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === 'UnsupportedListenAddressesError' || /UnsupportedListenAddressesError/.test(e.message);
}

/**
 * QA BUG-35 probe-first (#29953674): one startup diagnostics line so a
 * dead GAP-1 reservation classifies in a single run instead of a 120s
 * silent bail. Pure (listen list + dialOnly flag in, string out): counts
 * bare vs specific (relay) circuit listens, preserves the dial-only
 * fallback marker, and names the WSS-circuit presence. Host root cause
 * for the current prod-Kubo GAP-1 failure is upstream (Kubo advertises
 * no `hop` protocol — AutoNAT Private, see MEMORY #29953673); this line
 * distinguishes that (specific WSS listen present, dialOnly=no,
 * reservation never lands) from a client-side dial-only rebuild
 * (dialOnly=yes) or a missing WSS circuit in one trace. A failed
 * reservation also POISONS the relay in circuit-relay-v2's cuckoo
 * filter for the node's life (#29953679: so the specific listens are
 * now DEFERRED until identify proves hop — this line reflects the
 * listens actually started at boot, bare + /webrtc).
 */
export function startDiagnosticsLine(listenAddrs: readonly string[], dialOnly: boolean): string {
  const bare = listenAddrs.filter((a) => a === '/p2p-circuit').length;
  const specific = listenAddrs.filter((a) => a !== '/p2p-circuit' && a.endsWith('/p2p-circuit')).length;
  const wss = listenAddrs.some((a) => (/\/wss\//.test(a) || /\/tls\/(sni\/[^/]+\/)?ws\//.test(a)) && a.endsWith('/p2p-circuit'));
  return `[netClient] start listens=${listenAddrs.length} bareCircuit=${bare} specificCircuit=${specific} wssCircuit=${wss ? 'yes' : 'no'} dialOnly=${dialOnly ? 'yes' : 'no'} addrs=${listenAddrs.join(' ')}`;
}

/**
 * BUG-35 (#29953679): the listens actually started at boot — bare
 * legs only. The specific relay circuit listens are DEFERRED until
 * identify proves the relay speaks hop (`hopEvidenceFromProtocols`
 * == 'yes'), then late-started via `transportManager.listen` (see
 * `start()`), so the FIRST reservation attempt can never poison the
 * relay in circuit-relay-v2's cuckoo filter (a failed
 * `addRelay` on `UnsupportedProtocolError`/`DialError` is permanent
 * for the node's life when no `pendingReservations` search exists
 * to reset the filter — our specific listener never creates one).
 * Bare `/p2p-circuit` (upstream RelayDiscovery: reserves only on
 * hop-capable peers via the hop topology) and `/webrtc` start at
 * boot unconditionally; `NO_FATAL` tolerates their failure.
 * Pure (list + protocol + caps in, startup listen set out) +
 * unit-pinned; the deferred specifics stay `circuitListenAddrs`.
 */
export function startupListenAddrs(
  bootstrapList: readonly string[],
  protocol: string | undefined,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  void bootstrapList;
  void protocol;
  // #29953682: RTC-gate the bare `/webrtc` leg on the PRIMARY boot
  // path too (previously only the dial-only RETRY was gated —
  // `dialOnlyListenAddrs`). An RTC-less browser must never be
  // handed a stillborn `/webrtc` listen: it can never succeed, and
  // under a future FATAL tolerance (or a second stillborn leg) it
  // re-creates the exact UnsupportedListenAddressesError class the
  // Safari fix eliminated. RTC-present browsers (every default
  // browser incl. Safari/iOS) keep `/webrtc` + `/p2p-circuit`
  // exactly as before. Bare `/p2p-circuit` is unconditional.
  return bareListenAddrs(caps);
}

/**
 * #29953681 (Safari residual): the listen set for the
 * `UnsupportedListenAddressesError` dial-only RETRY — the leg that
 * saves node start when every configured listen fails. It was
 * hardcoded `['/webrtc']`: on a browser WITHOUT RTCPeerConnection
 * the @libp2p/webrtc listener can never succeed (no RTCPeerConnection
 * global — same capability class as the WebTransport gate), so the
 * retry listen was stillborn there. Dial-only with NO listens at all
 * is legal under `FaultTolerance.NO_FATAL` (a dial-only node is
 * legal; zero listens succeed vacuously and nothing throws) — the
 * node still carries gameplay over bootstrap WSS/WebTransport
 * dials. RTC-present browsers keep the bare `/webrtc` leg exactly
 * as before (DCUtR inbound signaling). Pure (caps in, addrs out) +
 * unit-pinned; wired into BOTH the retry `createLibp2p` call and
 * the `startDiagnosticsLine` dialOnly branch so the trace always
 * names the listens actually started.
 */
export function dialOnlyListenAddrs(
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  // #29953682: the retry keeps ONLY the bare DCUtR signaling leg
  // when RTC is present (no `/p2p-circuit` discovery — the retry
  // exists to drop every failing listen, and `/p2p-circuit` was
  // among the suspects); RTC-absent → `[]`. Unchanged semantics,
  // now expressed via the shared capability predicate so the
  // primary/retry gates can never drift apart.
  return caps.rtcPeerConnection ? ['/webrtc'] : [];
}

/**
 * BUG-35 classification (#29953675): does the relay peer's identify
 * data advertise the circuit-relay HOP protocol? `@libp2p/circuit-
 * relay-v2@4.2.20`'s `#createReservation` opens a stream on
 * `/libp2p/circuit/relay/0.2.0/hop` (RELAY_V2_HOP_CODEC); when the
 * relay does not speak it, `newStream` fails
 * `UnsupportedProtocolError` and the reservation store POISONS the
 * relay in its cuckoo filter for the node's life. DCUtR (`@libp2p/
 * webrtc` private-to-private `initiateConnection`) ALWAYS needs hop
 * too: it dials the circuit address via the circuit transport to
 * open the signaling stream — a live relayed conn to the target
 * only lets it SKIP that dial when both peers already hold
 * reservations via the SAME relay path, which the no-hop prod Kubo
 * never grants. So "no reservation + relay has no hop" = host:
 * Kubo AutoNAT-Private (go-libp2p registers hop only on Public:
 * `p2p/host/relaysvc/relay.go`); "no reservation + relay has hop" =
 * client/reservation-timing. Pure (protocol list in, boolean out)
 * + unit-tested; the caller reads protocols from the peerstore
 * identify data (feature-detected — missing data reads 'unknown').
 */
export const RELAY_HOP_PROTOCOL = '/libp2p/circuit/relay/0.2.0/hop';
export function relayAdvertisesHop(protocols: readonly string[] | undefined): boolean {
  return protocols?.includes(RELAY_HOP_PROTOCOL) ?? false;
}
/**
 * BUG-35 (#29953679): the upgrade-wait bail CLASSIFIES hop=no from
 * identify data — but the node also ATTEMPTS specific reservations at
 * startup, before identify has run, and a failed first attempt
 * poisons the relay for the node's life (circuit-relay-v2
 * reservation-store: `DialError`/`UnsupportedProtocolError` →
 * cuckoo `relayFilter.add(peerId)`; the filter resets ONLY inside
 * `#checkReservationCount` when a `pendingReservations>0` search
 * exists — our specific listener never creates one). QA's standing
 * ask (@494ec1c): gate the FIRST reservation on hop-capability
 * evidence, so a future hop-capable Kubo is never poisoned by an
 * early doomed attempt. Upstream shapes (installed sources):
 * identify stores `peer.protocols = message.protocols` ONLY when
 * `message.protocols.length > 0` (@libp2p/identify utils.js) — so an
 * EMPTY protocol list means "identify never landed", NOT "no hop":
 * it reads `unknown`, and the startup listen is DEFERRED (recoverable)
 * rather than skipped forever. A NON-EMPTY list without hop is
 * genuine negative evidence (go-libp2p hop registers only on
 * AutoNAT Public — relay.go) ⇒ `no`. Hop present ⇒ `yes`. Pure
 * (protocol list in, evidence out); the caller reassesses when
 * identify lands (see the `peer:update` leg in `start()`).
 */
export type HopEvidence = 'yes' | 'no' | 'unknown';
export function hopEvidenceFromProtocols(protocols: readonly string[] | undefined): HopEvidence {
  if (!protocols || protocols.length === 0) return 'unknown';
  return relayAdvertisesHop(protocols) ? 'yes' : 'no';
}
/**
 * BUG-35 (#29953675): one-line classification for the upgrade-wait
 * bail. `hop=no` ⇒ the relay cannot take reservations/DCUtR
 * signaling at all (host no-hop — prod Kubo behind Oracle VCN NAT,
 * AutoNAT Private; see MEMORY #29953673) and re-dialling can only
 * poison the relay further; `hop=yes`/`unknown` ⇒ retry path is
 * live (reservation pending / identify not yet landed). Pure.
 */
export function upgradeWaitLine(hopKnown: boolean, hop: boolean): string {
  const cls = hop ? 'hop=yes' : hopKnown ? 'hop=no' : 'hop=unknown';
  return `[netClient] upgrade waiting for relay reservation (no /p2p-circuit listen addr yet) ${cls}`;
}
/**
 * BUG-35 (#29953679): the deferred-specific-listen line — fires once
 * when identify evidence arrives. `hop=no` ⇒ header-blocked
 * specific circuit listens are NOT started (the relay cannot
 * reserve; bare `/p2p-circuit` discovery stays as the safety net —
 * it only ever reserves on hop-capable peers per upstream Relay-
 * Discovery's hop topology). `hop=yes` ⇒ they are late-started via
 * `transportManager.listen` (the reservation attempt now happens
 * AFTER hop is proven, so it cannot poison the relay). Pure.
 */
export function deferredListenLine(evidence: HopEvidence): string {
  return `[netClient] specific circuit listens deferred until relay identify: ${evidence}`;
}
/**
 * BUG-35 (#29953680): hop=yes late-start claim — the single-flight
 * gate for the identify-proven specific-circuit `listen()` call.
 * `transportManager.listen()` (libp2p transport-manager.js) blindly
 * appends a NEW listener per call (no dedupe check) and, under
 * NO_FATAL, resolves SILENTLY even when every addr failed — so the
 * call itself is neither idempotent nor observable. The claim makes
 * the attempt exactly-once per relay and the `deferredLateStartLine`
 * below makes it traceable (a second listener for the same addr
 * would double-reserve against the same relay).
 */
export function claimDeferredLateStart(claimed: Set<string>, relayIdStr: string): boolean {
  if (claimed.has(relayIdStr)) return false;
  claimed.add(relayIdStr);
  return true;
}
/**
 * BUG-35 (#29953680): the hop=yes late-start line — logged when the
 * identify-proven specifics are handed to `transportManager.listen`
 * (the FIRST reservation attempt now happens after hop is proven,
 * so it cannot poison the relay). Naming the addrs lets a GAP-1
 * trace distinguish "late-start never fired" (no line — identify
 * never classified yes) from "fired but reservation still pending"
 * (line present, no /p2p-circuit listen addr yet). Pure.
 */
export function deferredLateStartLine(addrs: readonly string[]): string {
  return `[netClient] specific circuit listens late-started after hop proven: ${addrs.join(' ')}`;
}

/**
 * Lane-0 #29953723: the hop=yes late-start SELECTION, extracted pure.
 * Before this the relay-id filter lived inline in `start()` —
 * `.filter((a) => { const m = /\/p2p\/([^/]+)\/p2p-circuit$/.exec(a);
 * … })` — threading canonicalisation through an inline regex with
 * NO unit pin and NO underlay re-check, so the identify-deferred
 * path (the SECOND listen path, and the one that ultimately hands
 * addrs to `transportManager.listen`) could not be swept against
 * the Safari capability matrix the primary builders are pinned
 * against (#29953696). Now ONE pure selector both the sweep and
 * `start()` consume: relay-id match via `canonicalPeerId` (CID/
 * bare spellings collapse), AND — defence in depth — every emitted
 * addr must still pass `isCircuitListenUnderlayDialable(addr,
 * caps)` (ws/wss-underlay only; WT/webrtc-direct never) even if a
 * future `circuitListenAddrs` edit over-admits. Input addrString-
 * safe (BUG-39): non-string entries never emit. Pure + unit-pinned
 * over https × {WT present, WT absent} × {WSS-only, WT-only,
 * mixed, empty}; `start()` wires it. */
export function deferredSpecificListenAddrs(
  listenAddrs: readonly string[] | null | undefined,
  relayIdStr: string,
  caps: BrowserCapabilities = defaultBrowserCapabilities(),
): string[] {
  const relay = canonicalPeerId(relayIdStr ?? '');
  if (!relay) return [];
  const out: string[] = [];
  for (const entry of listenAddrs ?? []) {
    const a = addrString(entry);
    if (!a.endsWith('/p2p-circuit') || a === '/p2p-circuit') continue; // bare discovery is never a specific
    const m = /\/p2p\/([^/]+)\/p2p-circuit$/.exec(a);
    if (!m || canonicalPeerId(m[1]) !== relay) continue;
    if (!isCircuitListenUnderlayDialable(a, caps)) continue;
    if (!out.includes(a)) out.push(a);
  }
  return out;
}

/**
 * Lane-0 #29953733: one CAPABILITY-GATED factory invocation that
 * can never throw into `createLibp2p`. The caps gate (`browserTransports`)
 * checks global PRESENCE (`globalThis.WebTransport != null`), but
 * presence ≠ constructibility: an exotic/stripped engine can expose
 * a `WebTransport`/`RTCPeerConnection` global whose constructor
 * throws (`ReferenceError`/`TypeError` on first `new`, missing
 * internal slot) — and a throwing transport factory inside
 * `createLibp2p`'s transports array aborts node creation BEFORE
 * `NO_FATAL` (which only tolerates LISTEN failures) can apply: the
 * exact node-never-starts shape the TOP Safari chain eliminated
 * for the listen set, one layer up on the registration path
 * (#29953629's NodeStartTimeoutError message already anticipates
 * this class). So each gated factory runs through `safeTransportFactory`:
 * construct → keep; throw → warn once (named) + drop THAT transport
 * (the node still carries gameplay over ws/wss + circuit-relay).
 * Returns `undefined` on throw so callers filter it out; since
 * #29953738 ALL five factories route through here (a throwing
 * ws/circuit leg degrades dial-only instead of killing the node
 * before NO_FATAL can apply — see `browserTransports`).
 * Pure-ish (factory + caps + label
 * are arguments, warn is injectable) + unit-tested incl. the
 * throwing-factory case; default warn = `[netClient]` console.info.
 */
export function safeTransportFactory<T>(
  factory: () => T,
  label: string,
  warn: (line: string) => void = (line) => console.info(line),
): T | undefined {
  try {
    return factory();
  } catch (e) {
    warn(`[netClient] ${label} transport unavailable in this browser (capability present but construction failed; continuing without it): ${e instanceof Error ? e.message.slice(0, 180) : String(e).slice(0, 180)}`);
    return undefined;
  }
}

/**
 * Transports to register for THIS browser (human mobile report
 * 2026-12-14: Safari has no `WebTransport` global). `@libp2p/
 * webtransport`'s `dialFilter` already returns [] without the
 * global, so registering it is harmless for DIALS — but its
 * presence invites the circuit-listen-underlay trap above and any
 * future WT-listen path; gate registration on the capability so a
 * WT-less browser's node only ever carries transports it can use.
 * WebRTC-Direct register-on-capability too: its browser build's
 * `createListener` throws `UnimplementedError` and `listenFilter`
 * is [] by design, so it can only ever DIAL — which needs
 * `RTCPeerConnection`; DCUtR `webRTC()` is gated the same way
 * (#29953682 — it can only fail without the global).
 * `webSockets` and `circuitRelayTransport` are unconditional
 * (registered in every browser when they construct): gameplay
 * depends on them. Since #29953738 EVERY factory runs through
 * `safeTransportFactory` (#29953733 legs + the formerly bare
 * ws/circuit legs): a present-but-throwing constructor drops
 * only that transport (warned, named) instead of aborting
 * `createLibp2p` before NO_FATAL can apply.
 * Pure (caps in, factory list out) + unit-tested; the caller
 * passes the factories so tests need no libp2p browser imports.
 */
export function browserTransports<T>(
  factories: { webSockets: () => T; webRTC: () => T; webRTCDirect: () => T; webTransport: () => T; circuitRelay: () => T },
  caps: BrowserCapabilities,
): T[] {
  // #29953682: `webRTC()` (DCUtR private-to-private) is RTC-gated
  // too — @libp2p/webrtc registers unconditionally and its
  // listener/dialer can only fail without `RTCPeerConnection`
  // (constructor is lazy — safe to call — but every listen/dial
  // through it is a guaranteed failure that can poison the listen
  // set). RTC-less browsers register ws/wss + circuit-relay only
  // (plus WT iff the global exists) and come online dial-only
  // over bootstrap WSS/WT. RTC-present browsers are unchanged.
  // #29953733: gated factories go through safeTransportFactory —
  // caps prove the global EXISTS, not that constructing the
  // transport succeeds; a throw drops only that leg.
  // #29953738 (TOP Safari residual): the unconditional legs ALSO go
  // through safeTransportFactory now. Before this, `webSockets()` /
  // `circuitRelay()` were invoked bare, so a throwing factory on an
  // exotic/stripped engine (WebSocket constructor missing its slot,
  // circuit-relay requiring an absent upstream API) aborted
  // `createLibp2p` BEFORE `transportManager.faultTolerance:
  // NO_FATAL` could apply — the same node-never-starts class as the
  // WT-listen bug, one frame up. Dropping a throwing ws/circuit leg
  // degrades to dial-only over the surviving transports (WT/RTC
  // dial legs where present) instead of dying at construction: a
  // half-capable node still beats the permanent error pill. Caps
  // gating is unchanged (WT/RTC legs only when their globals exist).
  const out: T[] = [];
  const ws = safeTransportFactory(factories.webSockets, 'websockets');
  if (ws !== undefined) out.push(ws);
  if (caps.rtcPeerConnection) {
    const webrtc = safeTransportFactory(factories.webRTC, 'webrtc');
    if (webrtc !== undefined) out.push(webrtc);
    const direct = safeTransportFactory(factories.webRTCDirect, 'webrtc-direct');
    if (direct !== undefined) out.push(direct);
  }
  const circuit = safeTransportFactory(factories.circuitRelay, 'circuit-relay');
  if (circuit !== undefined) out.push(circuit);
  if (caps.webTransport) {
    const wt = safeTransportFactory(factories.webTransport, 'webtransport');
    if (wt !== undefined) out.push(wt);
  }
  return out;
}

/**
 * Lane-0 #29953739 (TOP Safari residual, last ungated leg): stack
 * factories for the non-transport createLibp2p options (encrypters,
 * muxers, peerDiscovery, services). The #29953733/#29953738 guards
 * cover the five TRANSPORT factories, but `start()` still invoked
 * `noise()` / `yamux()` / `pubsubPeerDiscovery()` /
 * `bootstrap()` / `identify()` / `gossipsub()` BARE — a throw in any
 * of them (exotic/stripped engine missing an internal slot the
 * constructor touches) aborted node creation before
 * `transportManager.faultTolerance: NO_FATAL` (a LISTEN-failure
 * knob only) could apply: the exact node-never-starts shape the TOP
 * Safari chain eliminated for listens (#29953664) and transports
 * (#29953738), one frame further out on the SAME construction path.
 * Every leg now runs through `safeTransportFactory` (throw → named
 * `[netClient] <label> transport unavailable…` warn — the shared
 * line shape, so one grep harvests every dropped leg — + drop ONLY
 * that leg). Dropping encrypters/muxers degrades cleanly (libp2p
 * tolerates empty lists → node still starts dial-only); dropping a
 * discovery/service leg likewise never strands the player in the
 * permanent error pill. Caps gating is unchanged and lives in the
 * caller (transports via `browserTransports`); there is no
 * capability gate for these legs today — the guard is purely
 * construction-safety. Pure (factories in, survivors out) +
 * unit-tested incl. the throwing-factory matrix; the caller passes
 * factories so tests need no libp2p browser imports.
 */
export function safeLibp2pStack<T = unknown>(
  factories: {
    connectionEncrypters: () => T;
    streamMuxers: () => T;
    peerDiscovery: () => T[];
    services: { identify: () => T; pubsub: () => T; ping?: () => T };
  },
  warn: (line: string) => void = (line) => console.info(line),
): {
  connectionEncrypters: T[];
  streamMuxers: T[];
  peerDiscovery: T[];
  services: { identify?: T; pubsub?: T; ping?: T };
} {
  const one = (
    factory: (() => T) | undefined,
    label: string,
  ): T[] => {
    if (factory === undefined) return [];
    try {
      return [factory()];
    } catch (e) {
      warn(`[netClient] ${label} transport unavailable in this browser (capability present but construction failed; continuing without it): ${e instanceof Error ? e.message.slice(0, 180) : String(e).slice(0, 180)}`);
      return [];
    }
  };
  const many = (
    factory: (() => T[]) | undefined,
    label: string,
  ): T[] => {
    if (factory === undefined) return [];
    try {
      return factory() ?? [];
    } catch (e) {
      warn(`[netClient] ${label} transport unavailable in this browser (capability present but construction failed; continuing without it): ${e instanceof Error ? e.message.slice(0, 180) : String(e).slice(0, 180)}`);
      return [];
    }
  };
  const [identify] = one(factories.services?.identify, 'identify');
  const [pubsub] = one(factories.services?.pubsub, 'pubsub');
  // #29953763: ping is OPTIONAL in the factory shape — existing
  // callers/tests that don't pass it get no ping leg (drop-only).
  const [pingSvc] = factories.services?.ping ? one(factories.services.ping, 'ping') : [undefined];
  return {
    connectionEncrypters: one(factories.connectionEncrypters, 'noise'),
    streamMuxers: one(factories.streamMuxers, 'yamux'),
    peerDiscovery: many(factories.peerDiscovery, 'peer-discovery'),
    services: {
      ...(identify !== undefined ? { identify } : {}),
      ...(pubsub !== undefined ? { pubsub } : {}),
      ...(pingSvc !== undefined ? { ping: pingSvc } : {}),
    },
  };
}

/**
 * BUG-12 glare tie-break (#29953638): when BOTH peers run
 * tryUpgradeToWebRTC on each other's `state`, both initiate
 * simultaneous DCUtR handshakes (glare) — each receiver must then
 * handle its own <outgoing> dial plus the other's incoming one,
 * and the loser's abort surfaces as `Remote sent GoAway` (live
 * diag). Deterministic rule: only the lexicographically SMALLER
 * canonical PeerId initiates; the larger side still accepts
 * inbound signaling (the webrtc listener is always on) and its
 * retry timer keeps re-checking — if the designated initiator
 * never dials (left/crashed), the direct-conn check in
 * tryUpgradeToWebRTC stays false forever... so the waiter must
 * eventually take over: `waiterTakeover` (the caller passes
 * whether the initiator has had its chance — peer-connect recency
 * or a claim timestamp) flips the role. Pure + unit-tested.
 */
export function shouldInitiateUpgrade(selfId: string, peerIdStr: string, waiterTakeover = false): boolean {
  const self = canonicalPeerId(selfId);
  const peer = canonicalPeerId(peerIdStr);
  if (!self || !peer || self === peer) return false;
  return self < peer || waiterTakeover;
}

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
  // Lane-0 #29953770 (S2 spatial): opt-in oracle + shard size. Both
  // default OFF (plain single topic, today's behaviour) — GameScene
  // passes the oracle only after the S2 partition gate (stress harness
  // pubsub runs) proves zero partitions at the 1,000-client gate.
  const spatialPosition = options.spatialPosition;
  const spatialShardWorld = options.spatialShardWorld;
  // Currently-subscribed spatial topics (diff-managed by syncSpatialSubscriptions).
  const subscribedSpatialTopics = new Set<string>();
  let spatialTimer: ReturnType<typeof setInterval> | null = null;
  // Phase-1: vicinity-bounded direct WebRTC mesh (O(1) direct peers
  // per client instead of an O(N^2) full mesh) + rolling greeters +
  // signed upgrade-manifest tracker. All pure decision cores; this
  // client owns the effects (dials, closes, publishes, timers).
  const vicinityMesh = new VicinityMesh();
  const greeterPool = new GreeterPool();
  const startedAtMs = Date.now();
  let relayReleased = false;
  const manifestTracker = new ManifestTracker();
  const pendingUpgradeTimers = new Set<ReturnType<typeof setTimeout>>();
  let greeterSeqCounter = 0;
  // Round-2 active greeter intros: per-newcomer stamp (rate-limit via
  // shouldSendPeerIntro) + monotonic peerIntro seq counter. Both are
  // session state only — cleared/reset in stop().
  const peerIntroSentAt = new Map<string, number>();
  let peerIntroSeqCounter = 0;
  let lastDiscoveryBroadcastMs = 0;
  let lastColdStartPresenceMs = -Infinity;
  // Stamp of the last plain-topic `state` beacon mirror (see
  // shouldSendTopicStateBeacon) — reset in stop().
  let lastTopicStateBeaconMs = -Infinity;
  let coldStartPresenceTimer: ReturnType<typeof setTimeout> | null = null;
  let coldStartPresencePending = false;
  const spatialPos = (): { x: number; z: number } | null => {
    if (!spatialPosition) return null;
    try {
      const p = spatialPosition();
      if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
        vicinityMesh.setSelfPosition(p.x, p.z);
        return p;
      }
      return null;
    } catch {
      return null; // a throwing oracle must never break publish
    }
  };
  /** Diff-managed spatial subscriptions: subscribe the 3×3 neighbourhood
   *  around the latest oracle position; unsubscribe shards left behind
   *  as the tank drives. Pure set-diff (unit-tested via
   *  `spatialSubscriptionDiff`); each wire leg safePubsubWire'd so a
   *  throwing subscribe/unsubscribe degrades to plain-topic behaviour. */
  const syncSpatialSubscriptions = (pubsub: {
    subscribe?: (t: string) => void;
    unsubscribe?: (t: string) => void;
  } | undefined) => {
    const pos = spatialPos();
    if (!pos || !pubsub) return;
    const want = spatialTopicsFor(pos.x, pos.z, spatialShardWorld);
    const { add, remove } = spatialSubscriptionDiff(subscribedSpatialTopics, want);
    for (const t of add) {
      if (safePubsubWire('subscribe(spatial)', () => pubsub.subscribe?.(t))) subscribedSpatialTopics.add(t);
    }
    for (const t of remove) {
      safePubsubWire('unsubscribe(spatial)', () => pubsub.unsubscribe?.(t));
      subscribedSpatialTopics.delete(t);
    }
  };
  const queryBootstrap = readBootstrapFromQuery();
  const rawBootstrap =
    options.bootstrapList && options.bootstrapList.length > 0
      ? options.bootstrapList
      : queryBootstrap.length > 0
        ? queryBootstrap // explicit ?bootstrap= (tests / alternate relay) replaces defaults
        : DEFAULT_BOOTSTRAP;
  const pageProtocol = typeof window !== 'undefined' ? window.location.protocol : undefined;
  const explicitBootstrap = (options.bootstrapList && options.bootstrapList.length > 0) || queryBootstrap.length > 0;
  const browserCaps = defaultBrowserCapabilities();
  let bootstrapList = usableBootstrap(rawBootstrap, pageProtocol, browserCaps);

  let node: Libp2p | null = null;
  // #29953745: stop-during-create slot (see allocateNodeStartSlot) —
  // claimed by start() with the created node, or synchronously by
  // stop() so a late-landing create is discarded, never a ghost.
  const nodeStartSlot: { current: Libp2p | 'stopped' | null } = { current: null };
  const ipfsHandleRef: { current: IpfsSeedHandle | null } = { current: null };
  const ipfsStats: IpfsSeedStats = emptyIpfsStats();
  let status: NetStatus = { state: 'connecting', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, liveStatePeers: 0, bestPeerRttMs: null, linkQuality: 'none', transports: [], topicPeers: 0, topicJoined: false, ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0, joinDiag: emptyJoinDiag() };
  const listeners = new Set<(s: NetStatus) => void>();
  let retryTimer: ReturnType<typeof setInterval> | null = null;
  let browserOnlineHandler: (() => void) | null = null;
  // Long-session relay-reservation renewal: stamp of the last
  // deferred specific-circuit `tm.listen` attempt (0 = never).
  // The retry timer reads it via shouldRenewRelayReservation — a
  // reservation that expired/was dropped after landing (no
  // /p2p-circuit addr past the grace window, relay still
  // connected) re-runs the listen instead of staying dead for the
  // session. Set inside start() at every deferred-listen attempt.
  let lastDeferredListenAttemptMs = 0;
  let lastPeerRttRefreshMs = -Infinity;
  const peerRtts = new Map<string, number>();
  let stopped = false;
  let releaseCarController: AbortController | undefined;
  // bootstrap peer ids parsed from the bootstrap multiaddrs (relay detection)
  const bootstrapPeerIds = new Set<string>();
  const collectBootstrapIds = (list: string[]) => {
    for (const ma of list) {
      const m = /\/p2p\/([^/]+)\s*$/.exec(ma);
      if (m) bootstrapPeerIds.add(canonicalPeerId(m[1]));
    }
  };
  collectBootstrapIds(bootstrapList);
  bootstrapPeerIds.add(KUBO_PEER_ID);

  const emit = (patch: Partial<NetStatus>) => {
    status = { ...status, ...patch };
    // #29953766: live-status probe for the join-gate E2E + Lane-1
    // overlay debugging (same probe-only class as __tank2tankSelfPeerId;
    // cleared in stop()).
    try {
      if (typeof window !== 'undefined') {
        (window as unknown as { __tank2tankNetStatus?: NetStatus }).__tank2tankNetStatus = status;
      }
    } catch { /* probe only */ }
    for (const cb of listeners) cb(status);
  };

  // peer ids reported by the app layer (RemoteWorld roster) — BUG-8.
  // QA BUG-11: reported ids are canonicalised at the door — the roster
  // may report bare-base58 while gossipsub/peerstore ids arrive in CID
  // base32 form; canonical keys keep one peer = one count entry.
  let reportedPlayers = new Set<string>();
  // Peers discovered via pubsubPeerDiscovery / CTRL_TOPIC before any
  // gameplay `state` arrives (critical when skyloft Kubo only forwards
  // `tank2tank/ctrl/v1` + `_peer-discovery._p2p._pubsub` and zero gameplay).
  const discoveredPlayerPeers = new Set<string>();
  const recordDiscoveredPlayer = (rawId: string) => {
    const cid = canonicalPeerId(rawId);
    if (!cid || bootstrapPeerIds.has(cid)) return;
    if (node && cid === canonicalPeerId(node.peerId.toString())) return;
    if (!discoveredPlayerPeers.has(cid) && discoveredPlayerPeers.size >= 64) {
      const oldest = discoveredPlayerPeers.values().next().value;
      if (oldest) discoveredPlayerPeers.delete(oldest);
    }
    discoveredPlayerPeers.add(cid);
  };
  // Duplicate-fire dedup (#29953663): claimed (peerId, seq) pairs
  // already delivered to the app — see claimFireSeq. Lives for the
  // client session; entries are tiny (one number per peer).
  const admittedFireSeqs: FireSeqTracker = new Map();
  // Duplicate-`hit`-claim dedup (#29953665): (shooter, victim, seq)
  // pairs already delivered — see claimHitSeq.
  const admittedHitSeqs: HitSeqTracker = new Map();
  // Unstamped-claim window (#29953666): last admitted claim time per
  // (shooter, victim) — current publishers emit no seq, so the exact
  // tracker above cannot see their duplicates (live 100 -> 32).
  const admittedLegacyHits: LegacyHitTracker = new Map();
  // Expansion-kind dedup (#29953764): separate trackers per kind so a
  // wallHit seq can never shadow a fire/hit seq from the same peer.
  const admittedWallHitSeqs: WallHitSeqTracker = new Map();
  const admittedWallDownIds: WallDownTracker = new Set();
  const admittedRamSeqs: HitSeqTracker = new Map();
  const admittedLegacyRams: LegacyHitTracker = new Map();
  const admittedEntitySeqs: EntitySeqTracker = new Map();
  const admittedFxSeqs: FxSeqTracker = new Map();
  // Phase-1 kind dedup (one tracker per kind, (peerId, seq) identity).
  const admittedGreeterSeqs: Phase1SeqTracker = new Map();
  const admittedPeerIntroSeqs: Phase1SeqTracker = new Map();
  const admittedEntityAttestSeqs: Phase1SeqTracker = new Map();
  const admittedEntityChallengeSeqs: Phase1SeqTracker = new Map();
  const admittedUpgradeManifestSeqs: Phase1SeqTracker = new Map();
  const admittedEntityImpulseSeqs: Phase1SeqTracker = new Map();
  const canonSet = (ids: Iterable<string>) => new Set(canonicalPeerIdSet(ids));
  const canonicalPeerIdSet = (ids: Iterable<string>) => {
    const out = new Set<string>();
    for (const id of ids) { const c = canonicalPeerId(id); if (c) out.add(c); }
    return out;
  };

  const refreshPeers = () => {
    if (!node || stopped) return;
    const conns = node.getConnections();
    const selfId = canonicalPeerId(node.peerId.toString());
    const livePlayers = new Set([...reportedPlayers].filter((id) => id !== selfId && !bootstrapPeerIds.has(id)));
    const liveStatePeers = livePlayers.size;
    const transports = new Set<string>();
    let relayPeers = 0;
    // BUG-28: the roster seed is collected SEPARATELY from the transport
    // sets and unioned at the end via `playerPeerIds` — it rides along
    // here only as a working set, never as the sole source.
    const directPlayers = new Set<string>();
    const seen = new Set<string>();
    // JOINING DIAGNOSTICS (#29953767): per-conn evidence for the diag
    // snapshot (connected bootstrap ids + direct-WebRTC player peers).
    // Collected in the SAME loop — no new scans, no new signals.
    const connectedPeerIds = new Set<string>();
    const directWebrtcConns: { peerId: string; direct: boolean }[] = [];
    for (const c of conns) {
      for (const l of transportLabel([c.remoteAddr])) transports.add(l); // BUG-39: transportLabel tolerates an unsettled (undefined) remoteAddr
      const rid = canonicalPeerId(connPeerIdString(c));
      if (rid) connectedPeerIds.add(rid);
      if (rid && rid !== selfId && !bootstrapPeerIds.has(rid)) {
        directWebrtcConns.push({ peerId: rid, direct: isDirectWebrtcConnAddr(connAddrString(c)) });
      }
      if (seen.has(rid)) continue;
      seen.add(rid);
      if (bootstrapPeerIds.has(rid)) relayPeers += 1;
      else if (rid !== selfId) directPlayers.add(rid);
    }
    // QA BUG-8: peers meshed purely via gossipsub through Kubo appear in
    // the topic subscriber set but have NO direct connection, so a
    // connections-only player count wrongly reads 0 in a live match.
    // Player count = (direct ∪ topic subscribers) − relays − self.
    let topicPeers = 0;
    try {
      const pubsub = node.services.pubsub as unknown as {
        getSubscribers?: (t: string) => Array<{ toString(): string }>;
        getMeshPeers?: (t: string) => string[];
      } | undefined;
      // getSubscribers() is the *known subscriber* set (includes Kubo
      // itself, which only forwards); getMeshPeers() is the actual
      // gossipsub mesh — the peers this node exchanges messages with.
      // QA BUG-8 count = (direct ∪ mesh ∪ subscribers) − relays − self.
      // #29953770 (S2 spatial): with an oracle set, peer evidence also
      // comes from the currently-subscribed shard topics — a peer in a
      // neighbouring shard is a mesh/subscriber peer THERE, never on
      // the plain topic (which carries events, not `state`). Unioned
      // into the same cand set; empty when spatial is off (today).
      const cand = canonSet([
        ...(pubsub?.getSubscribers?.(topic) ?? []).map((s) => s.toString()),
        ...(pubsub?.getMeshPeers?.(topic) ?? []).map((s) => String(s)),
        ...(pubsub?.getSubscribers?.(CTRL_TOPIC) ?? []).map((s) => s.toString()),
        ...(pubsub?.getMeshPeers?.(CTRL_TOPIC) ?? []).map((s) => String(s)),
        ...[...subscribedSpatialTopics].flatMap((t) => [
          ...(pubsub?.getSubscribers?.(t) ?? []).map((s) => s.toString()),
          ...(pubsub?.getMeshPeers?.(t) ?? []).map((s) => String(s)),
        ]),
      ]);
      for (const sid of cand) {
        if (sid === selfId || bootstrapPeerIds.has(sid)) continue;
        directPlayers.add(sid);
      }
      topicPeers = [...cand].filter((s) => s !== selfId).length;
    } catch {
      /* pubsub not ready yet; direct-connection count still applies */
    }
    // BUG-28: the roster is a floor for the count as transport evidence changes.
    const playerPeers = playerPeerIds(livePlayers, directPlayers).size;
    let bestPeerRttMs: number | null = null;
    for (const [id, rttMs] of peerRtts) {
      if (playerPeers === 0 || !connectedPeerIds.has(id) || bootstrapPeerIds.has(id)) peerRtts.delete(id);
      else bestPeerRttMs = bestPeerRttMs === null ? rttMs : Math.min(bestPeerRttMs, rttMs);
    }
    // honest state: 'online' only with a live connection (relay or player)
    const connected = relayPeers + playerPeers > 0;
    // Phase-1 ephemeral relay: a member that released its relay after
    // forming a direct mesh stays 'online' on direct peers alone —
    // never flip the HUD back to 'connecting' for an intentional
    // release (shouldStayOnlineAfterRelayRelease).
    const directWebrtcNow = countDirectWebrtcPeers(directWebrtcConns);
    const onlineNow = connected || shouldStayOnlineAfterRelayRelease(relayReleased, directWebrtcNow);
    // JOINING DIAGNOSTICS (#29953767): rebuild the nested snapshot at
    // most ~4 Hz (shouldEmitDiagTick, 250 ms); between ticks the last
    // snapshot rides along unchanged via the status spread.
    const nowMs = Date.now();
    // 120s diagnostic (#29953790): refresh per-player conn evidence
    // on the SAME ≤4 Hz diag tick (the limits.seconds countdown is
    // read live by the summarizer); between ticks the last snapshot
    // rides unchanged. Player scope = directPlayers minus self —
    // note this is the DISPLAY union (roster ∪ conns ∪ mesh), and
    // roster-only peers simply have no conn rows (honest absence).
    let connEvidencePatch: Partial<NetStatus> = {};
    if (shouldEmitDiagTick(lastDiagEmitMs, nowMs)) {
      connEvidencePatch = {
        connEvidence: summarizeConnEvidence(conns as never).filter(
          (e) => e.peerId !== selfId && !bootstrapPeerIds.has(e.peerId),
        ),
      };
    }
    let joinDiagPatch: Partial<NetStatus> = {};
    if (shouldEmitDiagTick(lastDiagEmitMs, nowMs)) {
      lastDiagEmitMs = nowMs;
      joinDiagPatch = {
        joinDiag: {
          peerId: status.peerId,
          bootstraps: buildBootstrapDiag(bootstrapList, {
            connectedPeerIds,
            inFlightAddrs: bootstrapDialInFlight,
            failedPeerIds: bootstrapFailedPeers,
          }),
          reservation: buildReservationDiag(node.getMultiaddrs().map((ma) => addrString(ma)), relayHopEvidence.values()),
          topicPeers,
          playerPeers,
          directWebrtcPeers: directWebrtcNow,
          relayPeers,
          transports: [...transports],
          ipfs: {
            cid: ipfsStats.cid,
            seeded: ipfsStats.seeded,
            blocksSeeded: ipfsStats.blocksSeeded,
            walkIncomplete: ipfsStats.walkIncomplete,
            blocksFetched: ipfsStats.blocksFetched,
            bytesFetched: ipfsStats.bytesFetched,
            blocksServed: ipfsStats.blocksServed,
            bytesServed: ipfsStats.bytesServed,
            fetchedBySource: {
              blocksGateway: ipfsStats.blocksFetchedGateway ?? 0,
              bytesGateway: ipfsStats.bytesFetchedGateway ?? 0,
              blocksBitswap: ipfsStats.blocksFetchedBitswap ?? 0,
              bytesBitswap: ipfsStats.bytesFetchedBitswap ?? 0,
            },
          },
        },
      };
    }
    emit({
      ...joinDiagPatch,
      ...connEvidencePatch,
      peers: seen.size,
      relayPeers,
      playerPeers,
      liveStatePeers,
      bestPeerRttMs,
      linkQuality: classifyLinkQuality({
        playerPeers,
        liveStatePeers,
        directWebrtcPeers: directWebrtcNow,
        bestPeerRttMs,
        connEvidence: (connEvidencePatch.connEvidence ?? status.connEvidence)?.filter((e) => connectedPeerIds.has(e.peerId)),
      }),
      topicPeers,
      transports: [...transports],
      ipfsCid: ipfsStats.cid,
      ipfsSeeded: ipfsStats.seeded,
      ipfsBlocksSeeded: ipfsStats.blocksSeeded,
      ipfsWalkIncomplete: ipfsStats.walkIncomplete,
      blocksFetched: ipfsStats.blocksFetched,
      bytesFetched: ipfsStats.bytesFetched,
      blocksServed: ipfsStats.blocksServed,
      bytesServed: ipfsStats.bytesServed,
      greeterRole: greeterPool.currentRole,
      relayReleased,
      vicinityPeers: vicinityMesh.nearestPeers().length,
      ...(onlineNow && status.state === 'connecting' ? { state: 'online' as const, error: undefined } : {}),
      ...(!onlineNow && status.state === 'online' ? { state: 'connecting' as const } : {}),
    });
  };

  // Gossipsub mesh changes (peer joins/leaves the topic) without any
  // direct connection event — refresh the player count then too.
  const onPubsubSubscribe = () => refreshPeers();

  // QA BUG-26 (#29953645): single-flight bootstrap dials — addrs
  // with a dial currently in flight (see nextBootstrapDialTargets).
  const bootstrapDialInFlight = new Set<string>();
  // JOINING DIAGNOSTICS (#29953767): canonical ids whose latest
  // settled bootstrap dial failed (cleared on success) + the diag
  // emission clock. Declared here (after refreshPeers) because
  // refreshPeers only READS them at call time; stop() resets both.
  const bootstrapFailedPeers = new Set<string>();
  let lastDiagEmitMs = -Infinity;
  const dialBootstrap = () => {
    if (!node || stopped) return;
    const connectedIds = new Set<string>();
    for (const c of node.getConnections()) {
      const rid = canonicalPeerId(connPeerIdString(c));
      if (rid) connectedIds.add(rid);
    }
    const unconnectedBootstrap = bootstrapList.filter((ma) => {
      const m = /\/p2p\/([^/]+)\s*$/.exec(ma);
      const pid = m ? canonicalPeerId(m[1]) : '';
      return !pid || !connectedIds.has(pid);
    });
    const targets = nextBootstrapDialTargets(unconnectedBootstrap, bootstrapDialInFlight);
    if (targets.length === 0) return; // a round is already in flight — let it finish
    void Promise.allSettled(
      targets.map(async (ma) => {
        try {
          // #29953731: hard race so a signal-ignoring dial cannot
          // latch the single-flight slot forever (its finally would
          // never run and the 5s retry could never re-dial :8453).
          await withBootstrapDialDeadline(() => node!.dial(multiaddr(ma), { signal: timeoutSignal(BOOTSTRAP_DIAL_TIMEOUT_MS) }));
          // JOINING DIAGNOSTICS (#29953767): a landed dial clears the
          // peer's failure memory (the panel then reads connected).
          { const sid = canonicalPeerId((/\/p2p\/([^/]+)\s*$/.exec(ma) ?? [])[1] ?? ''); if (sid) bootstrapFailedPeers.delete(sid); }
        } catch (e) {
          // surface (was silently swallowed — QA BUG-6) and keep retrying;
          // console line so E2E traces can classify connecting:0 stalls
          // (BUG-26: overlapping 15s rounds were invisible).
          const msg = e instanceof Error ? e.message : String(e);
          console.info('[netClient] bootstrap dial failed:', msg.slice(0, 180));
          // JOINING DIAGNOSTICS (#29953767): remember the failure per
          // bootstrap peer for the panel's per-bootstrap state
          // (cleared on the next success below). Display only.
          { const fid = canonicalPeerId((/\/p2p\/([^/]+)\s*$/.exec(ma) ?? [])[1] ?? ''); if (fid) bootstrapFailedPeers.add(fid); }
          emit({ error: `bootstrap dial failed: ${msg.slice(0, 160)}` });
        } finally {
          bootstrapDialInFlight.delete(ma);
          refreshPeers();
        }
      }),
    );
  };

  // Direct-upgrade attempts per player peer (rate-limited): dial
  // <my-relay-addr>/p2p-circuit/webrtc/p2p/<player> so Kubo/test-relay
  // only signals the SDP handshake and gameplay flows browser<->browser
  // over a WebRTC DataChannel (directive P0-3).
  const upgradeAttempts = new Map<string, number>();
  const upgradeFirstSeen = new Map<string, number>();
  // BUG-35 (#29953679): relay hop evidence cache (canonical relay id →
  // 'yes'|'no'), populated by the `peer:update` leg in start() and
  // consulted by the upgrade-wait bail before any peerStore re-read.
  // 'unknown' is never stored — it just means identify has not landed.
  const relayHopEvidence = new Map<string, HopEvidence>();
  // BUG-12 (#29953644): peers with an upgrade dial batch currently
  // in flight (see claimUpgradeSlot) — a 135s batch must not be
  // overlapped by a fresh 8s-cooldown batch.
  const upgradeInFlight = new Set<string>();
  /** Canonical ids of peers with a DIRECT WebRTC conn right now
   *  (the vicinity mesh's `currentDirectPeerIds` input). */
  const currentDirectPeerIds = (): string[] => {
    if (!node) return [];
    const out = new Set<string>();
    for (const c of node.getConnections()) {
      const rid = canonicalPeerId(connPeerIdString(c));
      if (rid && isDirectWebrtcConnAddr(connAddrString(c))) out.add(rid);
    }
    return [...out];
  };
  const tryUpgradeToWebRTC = (rawPeerIdStr: string) => {
    if (!node || stopped || !rawPeerIdStr) return;
    // #29953683: RTC-less browsers never attempt the DCUtR upgrade
    // (no webRTC transport registered — see canDialWebRtcUpgrade).
    // Checked BEFORE any cooldown/slot claim so nothing is stamped
    // and no doomed dial can churn the error pill.
    if (!canDialWebRtcUpgrade(browserCaps)) return;
    // QA BUG-11: canonicalise FIRST. The old code fed the raw gossipsub
    // `from` string to peerIdFromString(x, base58btc) inside the .get()
    // argument — a CID-form id threw synchronously, before .catch could
    // attach (uncaught pageerror) and skipped the constructed-addr dials.
    const peerIdStr = canonicalPeerId(rawPeerIdStr);
    if (bootstrapPeerIds.has(peerIdStr) || peerIdStr === canonicalPeerId(node.peerId.toString())) return;
    const conns = node.getConnections();
    const direct = conns.some((c) => canonicalPeerId(connPeerIdString(c)) === peerIdStr && isDirectWebrtcConnAddr(connAddrString(c)));
    if (direct) { upgradeAttempts.delete(peerIdStr); upgradeInFlight.delete(peerIdStr); return; }
    // Phase-1 vicinity bound: never open a direct conn outside the
    // vicinity mesh's admission set (cold-start <3 direct peers is
    // always admitted by the mesh, so first contact stays instant).
    if (!vicinityMesh.shouldUpgradeToDirect(peerIdStr, currentDirectPeerIds())) return;
    // BUG-12: require our own circuit reservation first (see
    // canAttemptUpgrade). Without it splitAddr re-dials the relay
    // inside the dial signal and the handshake starves. NOT stamped
    // — the retry timer / self:peer:update re-fires once reserved.
    // #29953690: gate on a DIALABLE reservation (see
    // canAttemptUpgradeDialable) — a WT-underlay-only reservation
    // form on a WT-less browser satisfies canAttemptUpgrade yet
    // can produce zero signalable targets; the bail below then
    // classifies hop instead of silently no-op'ing the batch.
    // S3 fast-connect: dial via the relay as soon as a non-public
    // bootstrap relay (e.g. skyloft Kubo / local test relay) is
    // connected + RTC is available — do not wait for our own
    // reservation round-trip, and never treat public Amino
    // bootstrappers as signaling relays.
    const ownRelayIds = new Set<string>();
    for (const ma of bootstrapList) {
      if (isPublicBootstrapAddr(ma)) continue;
      const m = /\/p2p\/([^/]+)\s*$/.exec(ma);
      if (m) ownRelayIds.add(canonicalPeerId(m[1]));
    }
    const connectedOwnRelays = new Set<string>();
    for (const c of conns) {
      const rid = canonicalPeerId(connPeerIdString(c));
      if (rid && ownRelayIds.has(rid)) connectedOwnRelays.add(rid);
    }
    if (!canDialWebRtcViaRelay(node.getMultiaddrs().map((ma) => ma.toString()), connectedOwnRelays.size, browserCaps)) {
      // GAP-1/BUG-31 (#29953656): log the bail once per peer per
      // cooldown so prod traces show WHY no upgrade dial fires
      // instead of an empty upgrade trace (QA BUG-31). Rate-limited
      // via the same claim map; NOT stamped by the gate itself.
      // BUG-35 (#29953675): classify hop=no (host) vs hop=yes/
      // unknown (retry live) from the relay's identify protocols so
      // a GAP-1 trace self-classifies in one run. peerStore.get
      // THROWS for unknown peers — the per-id catch keeps the log
      // firing (as hop=unknown) instead of swallowing the classify.
      if (claimUpgradeAttempt(upgradeAttempts, peerIdStr, Date.now(), 4_000)) {
        const logWait = (hopKnown: boolean, hop: boolean) => console.info(upgradeWaitLine(hopKnown, hop));
        const relayId = [...bootstrapPeerIds][0];
        // #29953679: consult the identify-evidence cache first (the
        // peer:update leg keeps it fresh); fall back to peerStore.get
        // only when no event has landed yet — same classification,
        // one read instead of a re-fetch on every bail.
        const cached = relayId ? relayHopEvidence.get(relayId) : undefined;
        if (cached === 'yes' || cached === 'no') {
          logWait(true, cached === 'yes');
        } else {
          const parsedRelay = relayId ? peerIdFromAny(relayId) : undefined;
          if (parsedRelay) {
            void withPeerStoreGetDeadline(() => node!.peerStore.get(parsedRelay))
              .then((peer) => {
                const ev = hopEvidenceFromProtocols([...(peer.protocols ?? [])]);
                if (relayId && ev !== 'unknown') relayHopEvidence.set(relayId, ev);
                logWait(ev !== 'unknown', ev === 'yes');
              })
              .catch(() => logWait(false, false));
          } else {
            logWait(false, false);
          }
        }
      }
      return;
    }
    // BUG-12 glare: only the smaller canonical PeerId initiates
    // (see shouldInitiateUpgrade). The larger side accepts inbound
    // signaling; if the initiator never produces a direct conn
    // within 30s of first sight, this side takes over initiating.
    const firstSeenAt = upgradeFirstSeen.get(peerIdStr) ?? Date.now();
    if (!upgradeFirstSeen.has(peerIdStr)) upgradeFirstSeen.set(peerIdStr, firstSeenAt);
    // <30s): the designated initiator's first dial batch can run
    // 45-75s+ under load (3 addrs sequential) — a 30s takeover
    // fires mid-batch and reintroduces cross-peer parallel DCUtR
    // (the exact glare the tie-break exists to prevent; live
    // trace #29953644 showed B dialling into A's in-flight batch).
    // 120s > one full batch (≤3×45s) so takeover only fires when
    // the initiator truly never produced a conn (crashed/left).
    // S3: waiter takeover at 15s (was 120s) — the designated
    // initiator's first batch rarely needs longer to produce a conn;
    // a silent initiator should not strand first contact for 2 min.
    // Single-flight (claimUpgradeSlot) still prevents overlap.
    if (!shouldInitiateUpgrade(node.peerId.toString(), peerIdStr, Date.now() - firstSeenAt > 15_000)) return;
    // BUG-12: claim the cooldown slot SYNCHRONOUSLY (see
    // claimUpgradeAttempt) — `state` arrives at 12Hz and the old
    // async-stamp let every message queue a parallel dial batch.
    if (!claimUpgradeAttempt(upgradeAttempts, peerIdStr, Date.now(), 4_000)) return;
    // BUG-12 single-flight (#29953644): cooldown passed but a batch
    // may still be dialling (batches outlive the 8s cooldown) —
    // overlapping batches reset each other's DCUtR streams. The
    // slot is claimed here and released in doDial's finally /
    // direct-conn path; a lost claim skips this trigger (the
    // running batch + 5s retry timer cover the next attempt).
    // NOTE: cooldown was already stamped by the claim above — a
    // skipped trigger still rate-limits, which is fine (the
    // in-flight batch is the attempt that counts).
    if (!claimUpgradeSlot(upgradeInFlight, peerIdStr)) return;
    const addrs: string[] = [];
    const pushAddr = (a: string | null) => { if (a) addrs.push(a); };
    // Live-proven-first target ordering (instant upgrades):
    // 1) Our own live /p2p-circuit reservation addrs (proven reachable relay leg);
    // 2) Currently-open non-public relay connections (`conns` -> remoteAddr),
    //    so we reuse an ALREADY-OPEN relay leg instead of burning 75s on a
    //    dead/hairpinned static bootstrap entry;
    // 3) Remaining static bootstrapList fallbacks (non-public, caps-gated).
    for (const ma of node.getMultiaddrs()) {
      const s = addrString(ma);
      if (s.includes('/p2p-circuit') && !s.includes('/p2p-circuit/webrtc') && isCircuitListenUnderlayDialable(s, browserCaps)) {
        pushAddr(s.replace(/\/p2p\/[^/]+$/, `/webrtc/p2p/${peerIdStr}`));
      }
    }
    for (const c of conns) {
      const rid = canonicalPeerId(connPeerIdString(c));
      if (!rid || !ownRelayIds.has(rid)) continue;
      const addr = connAddrString(c);
      if (!addr || isPublicBootstrapAddr(addr) || addr.includes('/p2p-circuit')) continue;
      const withP2p = addr.includes('/p2p/') ? addr : `${addr}/p2p/${rid}`;
      if (isCircuitListenUnderlayDialable(withP2p, browserCaps)) pushAddr(circuitUpgradeAddr(withP2p, peerIdStr));
    }
    for (const ma of bootstrapList) {
      if (isPublicBootstrapAddr(ma)) continue;
      if (isCircuitListenUnderlayDialable(ma, browserCaps)) pushAddr(circuitUpgradeAddr(ma, peerIdStr));
    }
    const parsedPeerId = peerIdFromAny(peerIdStr);
    const doDial = () => {
      if (stopped || !node) { upgradeInFlight.delete(peerIdStr); return; }
      // Gate the combined list, including any peer-store addresses.
      const dialAddrs = filterUpgradeDialAddrs(addrs, pageProtocol, browserCaps);
      if (dialAddrs.length === 0) { upgradeInFlight.delete(peerIdStr); return; } // no targets yet; retry later
      // Sequential in preference order: parallel dials opened
      // concurrent signaling streams to the same peer (the receiver
      // handles one at a time; extras abort `Remote sent GoAway`
      // in the live diag) and every parallel dial consumed a
      // separate signal budget. One dial at a time, full 75s
      // handshake budget per leg (relay dial reuse + SDP + ICE +
      // channel open under load), stop at first success or a
      // direct conn. #29953734: each leg additionally races the
      // 90s hard deadline (withUpgradeDialDeadline) so a
      // signal-ignoring leg cannot latch `upgradeInFlight` (the
      // batch `finally` is the only slot release) forever.
      void (async () => {
      try {
        for (const a of dialAddrs) {
          if (stopped || !node) return;
          const nowDirect = node.getConnections().some((c) => canonicalPeerId(connPeerIdString(c)) === peerIdStr && isDirectWebrtcConnAddr(connAddrString(c)));
          if (nowDirect) { upgradeAttempts.delete(peerIdStr); upgradeInFlight.delete(peerIdStr); return; }
          console.info('[netClient] upgrade dial ->', a.slice(0, 160));
          try {
            // 75s > the receiver's 60s inboundUpgradeTimeout below:
            // with a 45s dial signal, any handshake needing 45-60s
            // (load-slowed SDP/ICE/channel-open) was aborted by the
            // DIALER while the receiver still waited — a guaranteed
            // fail band. The receiver must get to finish or time
            // out first; only then does the dialer move on.
            await withUpgradeDialDeadline(() => node!.dial(multiaddr(a), { signal: timeoutSignal(75_000) }));
            refreshPeers();
            return;
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.info('[netClient] upgrade dial failed:', a.slice(0, 80), msg.slice(0, 180));
            emit({ error: `webrtc upgrade dial failed: ${msg.slice(0, 140)}` });
          }
        }
      } finally {
        upgradeInFlight.delete(peerIdStr);
      }
    })();
    };
    // peerStore.get THROWS for unknown peers (v3) — catch per-branch so a
    // peerstore miss never aborts the constructed-addr dials above.
    void (parsedPeerId
      ? withPeerStoreGetDeadline(() => node!.peerStore.get(parsedPeerId))
      : Promise.resolve(undefined))
      .then((peer) => {
        for (const a of peer?.addresses ?? []) {
          const s = addrString(a?.multiaddr);
          // BUG-12: only complete destination addrs (see
          // isDirectUpgradeAddr) — the peer's reservation
          // advertisement (`…/p2p-circuit/p2p/<peer>`, `…/p2p-circuit/webrtc`)
          // targets the relay, not the peer.
          if (isDirectUpgradeAddr(s, peerIdStr, browserCaps)) pushAddr(s);
        }
      })
      .catch(() => undefined)
      .finally(doDial);
  };

  const publishGreeter = (region: string, directPeers: number, draining: boolean) => {
    if (!node || stopped) return;
    const multiaddrs = node.getMultiaddrs().map(addrString).filter((addr) => addr && addr.length <= 512).slice(0, 8);
    client.publish({
      kind: 'greeter',
      peerId: node.peerId.toString(),
      region,
      seq: ++greeterSeqCounter,
      t: Date.now(),
      directPeers,
      maxFanIn: GREETER_MAX_FAN_IN,
      draining,
      multiaddrs,
    });
  };

  const maybeSendColdStartPresence = () => {
    if (!node || stopped || !coldStartPresencePending) return;
    const directPeers = currentDirectPeerIds().length;
    const now = Date.now();
    if (directPeers >= 3) {
      coldStartPresencePending = false;
      return;
    }
    if (!shouldSendColdStartPresence(lastColdStartPresenceMs, now)) {
      scheduleColdStartPresence(lastColdStartPresenceMs + COLD_START_PRESENCE_COOLDOWN_MS - now);
      return;
    }
    const pubsub = node.services.pubsub as { getMeshPeers?: (t: string) => string[] } | undefined;
    // The relay needs the control mesh to forward a newcomer's presence.
    // Leave the announcement pending for the GossipSub graft event.
    if (!(pubsub?.getMeshPeers?.(CTRL_TOPIC)?.length)) return;
    coldStartPresencePending = false;
    lastColdStartPresenceMs = now;
    const pos = spatialPos();
    publishGreeter(regionKeyFor(pos?.x ?? 0, pos?.z ?? 0), directPeers, false);
  };

  const scheduleColdStartPresence = (delayMs: number) => {
    if (coldStartPresenceTimer !== null || stopped) return;
    coldStartPresenceTimer = setTimeout(() => {
      coldStartPresenceTimer = null;
      coldStartPresencePending = true;
      maybeSendColdStartPresence();
    }, delayMs);
  };

  const rememberAdvertisedAddrs = (peerId: string, candidates: readonly string[]) => {
    const activeNode = node;
    if (!activeNode || stopped || candidates.length === 0) return;
    const pid = peerIdFromAny(peerId);
    if (!pid) return;
    const multiaddrs = candidates.map((a) => { try { return multiaddr(a); } catch { return null; } }).filter((a) => a !== null);
    if (multiaddrs.length > 0) {
      // Preserve addresses already learned via identify and discovery.
      void activeNode.peerStore.merge(pid, { multiaddrs }).catch(() => undefined);
    }
  };

  // #29953763: window probe (E2E + live diagnostics) — triggers a
  // join-time RTT measurement on demand. Registered at client
  // construction, cleared in stop(). The implementation is
  // `measurePeerRtts` below; this probe only forwards + caches.
  const probePeerRtts = async (): Promise<{ peerId: string; rttMs: number; direct: boolean }[]> => {
    const r = await client.measurePeerRtts();
    try {
      if (typeof window !== 'undefined') {
        (window as unknown as { __tank2tankPeerRtts?: typeof r }).__tank2tankPeerRtts = r;
      }
    } catch { /* probe only */ }
    return r;
  };
  try {
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankMeasurePeerRtts?: typeof probePeerRtts }).__tank2tankMeasurePeerRtts = probePeerRtts;
    }
  } catch { /* probe only */ }
  // 120s diagnostic probe (#29953790): on-demand per-peer conn
  // evidence (direct vs limited-relayed + limit countdown) for the
  // cross-host probe / QA holds. Forwards to client.connEvidence;
  // registered at construction, cleared in stop() (identity-checked
  // like its RTT sibling so a remount never deletes a newer probe).
  const probeConnEvidence = (): PeerConnEvidence[] => client.connEvidence();
  // Round-2 active greeter introductions: when this peer is an active
  // greeter and a newcomer appears (peer:discovery, or a live
  // greeter/state message from it), hand the newcomer up to 3 nearby
  // regional peers it can dial directly — instead of waiting for the
  // newcomer to find them through the relay alone. Rate-limited per
  // newcomer (shouldSendPeerIntro), best-effort, never throws into the
  // discovery/message handlers. Candidates need a dialable multiaddr
  // for pickPeerIntroCandidates to keep them (its contract), so direct
  // connection addrs are gathered FIRST, then the nearest-3 picked;
  // the publish then carries up to 4 known addrs per candidate (the
  // wire allows 1..8 — addr-less candidates are skipped by the picker,
  // so every published peerIntro is wire-valid).
  const maybeIntroduceNewcomer = (targetPeerIdRaw: string) => {
    try {
      if (!node || stopped) return;
      if (greeterPool.currentRole !== 'greeter-active' && greeterPool.currentRole !== 'greeter-draining') return;
      const targetPeerId = canonicalPeerId(typeof targetPeerIdRaw === 'string' ? targetPeerIdRaw : '');
      if (!targetPeerId) return;
      const selfId = canonicalPeerId(node.peerId.toString());
      if (!selfId || targetPeerId === selfId) return;
      if (bootstrapPeerIds.has(targetPeerId)) return;
      if (!shouldSendPeerIntro(peerIntroSentAt, targetPeerId, Date.now())) return;
      // Known multiaddrs per direct connection peer (remoteAddr strings
      // via the BUG-39 safe reader — never a raw .toString() on an
      // unsettled addr).
      const addrsByPeer = new Map<string, string[]>();
      for (const c of node.getConnections()) {
        const rid = canonicalPeerId(connPeerIdString(c));
        if (!rid || rid === selfId || rid === targetPeerId || bootstrapPeerIds.has(rid)) continue;
        const s = connAddrString(c);
        if (!s) continue;
        const list = addrsByPeer.get(rid) ?? [];
        if (list.indexOf(s) < 0) list.push(s);
        addrsByPeer.set(rid, list);
      }
      // Candidate pool: vicinity-known positions merged with direct
      // peers (0,0 fallback / newcomer-position fallback when the mesh
      // has no coordinates yet). Exclude target + self.
      const posByPeer = new Map<string, { x: number; z: number }>();
      for (const n of vicinityMesh.nearestPeers()) {
        const pid = canonicalPeerId(n.peerId);
        if (!pid || pid === selfId || pid === targetPeerId) continue;
        posByPeer.set(pid, { x: n.x, z: n.z });
      }
      for (const rid of addrsByPeer.keys()) {
        if (!posByPeer.has(rid)) posByPeer.set(rid, { x: 0, z: 0 });
      }
      const knownPeers: { peerId: string; x: number; z: number; multiaddrs: string[] }[] = [];
      for (const [pid, pos] of posByPeer) {
        knownPeers.push({ peerId: pid, x: pos.x, z: pos.z, multiaddrs: addrsByPeer.get(pid) ?? [] });
      }
      if (knownPeers.length === 0) return;
      const targetPos = posByPeer.get(targetPeerId);
      const candidates = pickPeerIntroCandidates(targetPeerId, targetPos ?? null, knownPeers, 3);
      const region = regionKeyFor(targetPos?.x ?? 0, targetPos?.z ?? 0);
      void region; // regional grouping is distance-driven in the picker; kept for parity with the greeter region key
      for (const cand of candidates) {
        if (!cand || typeof cand.peerId !== 'string' || !cand.peerId) continue;
        const multiaddrs = (Array.isArray(cand.multiaddrs) ? cand.multiaddrs : []).slice(0, 4);
        if (multiaddrs.length === 0) continue; // wire requires 1..8 addrs
        peerIntroSeqCounter += 1;
        client.publish({
          kind: 'peerIntro',
          peerId: node.peerId.toString(),
          targetPeerId,
          introducedPeerId: cand.peerId,
          seq: peerIntroSeqCounter,
          t: Date.now(),
          multiaddrs,
          ...(Number.isFinite(cand.x) && Number.isFinite(cand.z) ? { x: cand.x, z: cand.z } : {}),
        });
      }
    } catch { /* intro publishing is best-effort; never break discovery/state handling */ }
  };
  try {
    if (typeof window !== 'undefined') {
      (window as unknown as { __tank2tankConnEvidence?: typeof probeConnEvidence }).__tank2tankConnEvidence = probeConnEvidence;
    }
  } catch { /* probe only */ }

  const client: NetClient = {
    async start() {
      emit({ state: 'connecting', error: undefined });
      // Dynamic bootstrap (directive P1-4): unless the caller/test pinned
      // an explicit list, fetch live bootstrap.json so rotated
      // WebTransport certhashes are picked up; merge ahead of defaults.
      if (!explicitBootstrap) {
        const dyn = await fetchDynamicBootstrap();
        if (dyn.length > 0 && !stopped) {
          bootstrapList = mergeDynamicBootstrap(bootstrapList, dyn, pageProtocol, browserCaps);
          collectBootstrapIds(bootstrapList);
        }
      }
      // #29953739 (TOP Safari residual): the whole non-transport stack
      // (encrypters/muxers/discovery/services) + the transports are
      // built through safe factories — a throwing constructor on an
      // exotic/stripped engine drops only that leg (named warn)
      // instead of aborting createLibp2p before NO_FATAL (listen
      // failures only) can apply. See safeLibp2pStack/browserTransports.
      const stack = safeLibp2pStack({
        connectionEncrypters: () => noise() as never,
        streamMuxers: () => yamux() as never,
        peerDiscovery: () => [
          bootstrap({ list: bootstrapList, tagName: 'tank-bootstrap', tagValue: 50, tagTTL: Infinity }),
          pubsubPeerDiscovery({
            topics: options.discoveryTopics ?? discoveryTopicsFor(topic),
            interval: DISCOVERY_BROADCAST_INTERVAL_MS,
          } as Parameters<typeof pubsubPeerDiscovery>[0]),
        ] as never,
        services: {
          identify: () => identify() as never,
          ping: () => ping() as never,
          pubsub: () => gossipsub({
            ...GOSSIPSUB_OPTS,
            // Upstream gossipsub tagMeshPeer calls peerIdFromString() on
            // ids not yet in its peers map, which throws
            // InvalidParametersError for multihash-form ids reloaded
            // from Helia's persistent peerstore (seen live #11, both
            // gateway peers). Mesh tagging only prioritizes connection
            // retention — safe to disable; gameplay is unaffected.
            tagMeshPeers: false,
          }) as never,
        },
      });
      const libp2pOptions: Libp2pInit = {
        ...(options.privateKey ? { privateKey: options.privateKey } : {}),
        addresses: {
          // GAP-1/BUG-31 (#29953656): specific relay listen addrs (one
          // per browser-dialable bootstrap relay) make a DIRECT
          // circuit reservation — bare '/p2p-circuit' only starts
          // DHT random-walk discovery, which finds 0 relays without
          // peer routing, so no reservation ever landed on prod Kubo
          // and every direct-WebRTC upgrade bailed at the gate.
          // BUG-35 (#29953679): the specifics are now DEFERRED until
          // identify proves the relay speaks hop (see
          // startupListenAddrs/deferredListenLine) — a startup
          // reservation attempt on a no-hop relay poisons it in
          // circuit-relay-v2's cuckoo filter for the node's life.
          // Bare '/p2p-circuit' discovery stays as the safety net
          // (upstream reserves only on hop-capable peers) and a
          // hop=yes identify late-starts the specifics below.
          // Human mobile report 2026-12-14 (~20:15 CET): the specific
          // listens remain capability-gated (circuitListenAddrs drops
          // relay underlays this browser cannot dial — e.g. a
          // WebTransport relay on Safari, which has no WebTransport
          // global) so a WT-less browser reserves over :8453 WSS alone.
          listen: startupListenAddrs(bootstrapList, pageProtocol, browserCaps),
        },
        // Human mobile report 2026-12-14: never let a failed listen
        // kill the node. libp2p@3.5.6's transport-manager defaults to
        // FATAL_ALL and THROWS UnsupportedListenAddressesError when
        // ≥1 configured listen fails and none succeeded (the Safari
        // failure mode). NO_FATAL = a dial-only node is legal — one
        // bad listen (dead relay, no reservation yet, no IPv6) can
        // never strand the game in the error state. (FaultTolerance
        // is exported by @libp2p/interface@3.4.0, NOT re-exported by
        // published `libp2p` — verified in installed sources.)
        transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
        // Capability-gated registration: webTransport only with the
        // WebTransport global, webRTCDirect only with
        // RTCPeerConnection (see browserTransports). On Safari the
        // node therefore carries ws/wss + webrtc(DCUtR) + circuit-
        // relay only, and comes online over :8453 WSS alone.
        transports: browserTransports({
          webSockets: () => webSockets(),
          webRTC: () => webRTC({ rtcConfiguration: { iceServers: RTC_ICE_SERVERS } }),
          webRTCDirect: () => webRTCDirect() as never,
          webTransport: () => webTransport() as never,
          circuitRelay: () => circuitRelayTransport() as never,
        }, browserCaps),
        connectionEncrypters: stack.connectionEncrypters as Libp2pInit['connectionEncrypters'],
        streamMuxers: stack.streamMuxers as Libp2pInit['streamMuxers'],
        // BUG-12 (#29953638, code-verified in installed libp2p@3.5.6
        // upgrader.js): the receiver side of a DCUtR handshake runs
        // under createInboundAbortSignal = ANY(signal, timeout(
        // inboundUpgradeTimeout)) with a 10s DEFAULT. Under headless
        // load the SDP answer + ICE candidate exchange + channel open
        // routinely exceeds 10s, so the receiver aborted mid-handshake
        // while our 45s dial signal still waited — every upgrade died
        // `signal timed out` (live-diag proven after the dial-storm
        // fix). 60s covers the full handshake with margin; a peer that
        // never completes simply times out here instead of aborting us.
        connectionManager: { inboundUpgradeTimeout: 60_000, addressDialTimeout: ADDRESS_DIAL_TIMEOUT_MS, maxConnections: 48 },
        // Private/Tailscale addresses are dialled deliberately (bootstrap).
        // QA BUG-19: but insecure ws:// addrs are DENIED on HTTPS origins
        // (see shouldDenyDial) — the DialQueue gater covers every dial
        // path, not just the filtered bootstrap list, so no Mixed
        // Content console errors from peerstore/identify redials.
        connectionGater: {
          denyDialMultiaddr: (ma) => shouldDenyDial(ma.toString(), pageProtocol, browserCaps),
          denyDialPeer: () => false,
        },
        peerDiscovery: stack.peerDiscovery as Libp2pInit['peerDiscovery'],
        services: stack.services as Libp2pInit['services'],
      };
      // BUG-15 (QA @3d68165 suspect #1): create + START the plain
      // libp2p node FIRST and register dial/discovery/pubsub wiring
      // immediately — Helia mounts onto this same running node in the
      // background at the end of start() (startIpfsSeed(node, ...)).
      // Awaiting full Helia startup here (dynamic imports + IDB open +
      // mixins) delayed peer:connect registration and the first
      // bootstrap dial by 20-50s under host load, and two-peer meshes
      // timed out 4/4. If Helia later fails, gameplay keeps running
      // on this node — IPFS seeding is best-effort by design.
      // #29953669 belt-and-braces: even with NO_FATAL + capability-
      // gated listens, a future libp2p/transport regression that
      // throws UnsupportedListenAddressesError at start must degrade
      // to a dial-only node (no listens) instead of stranding the
      // player in the permanent error state (GameScene's catch).
      // One retry, only on that error class, only while not stopped.
      // #29953693 (Safari-chain completion): upstream libp2p calls
      // `AbortSignal.timeout(...)` internally (dial-queue, upgrader,
      // connection-manager, circuit-relay discovery, autonat —
      // installed-source verified). On a no-static browser (Safari
      // <16) those throws die silently in async dial paths: node
      // starts, never comes online, zero console errors (live-
      // proven by the Safari<16-surface E2E). Install the missing
      // static (capability shim, no-op where native) BEFORE
      // createLibp2p so upstream internals ride the same builder.
      installAbortSignalTimeoutShim();
      let dialOnlyStart = false;
      try {
        const created = await withNodeStartDeadline(() => createLibp2p(libp2pOptions));
        // #29953745: claim-or-discard — if stop() ran while create was
        // in flight it claimed the slot synchronously, and this node
        // must be bounded-stopped + thrown instead of wired as a ghost.
        const claimed = allocateNodeStartSlot<Libp2p | 'stopped'>(nodeStartSlot, created);
        if (claimed === null) {
          void withNodeStopDeadline(() => Promise.resolve(created.stop()));
          throw new Error('netClient start superseded (stop() ran during node creation) — created node discarded, not wired');
        }
        node = created;
      } catch (e) {
        if (stopped || !isUnsupportedListenError(e)) throw e;
        dialOnlyStart = true;
        console.info('[netClient] node start hit UnsupportedListenAddressesError — retrying dial-only (bare /webrtc listen):', e instanceof Error ? e.message.slice(0, 180) : String(e).slice(0, 180));
        // #29953681: the retry listen set is capability-gated via
        // dialOnlyListenAddrs — RTC-absent browsers retry with ZERO
        // listens (legal dial-only under NO_FATAL) instead of a
        // stillborn `/webrtc` listen that can never succeed there.
        const retryCreated = await withNodeStartDeadline(() => createLibp2p({
          ...libp2pOptions,
          addresses: { listen: dialOnlyListenAddrs(browserCaps) },
          transportManager: { faultTolerance: FaultTolerance.NO_FATAL },
        }));
        // #29953745: same claim-or-discard on the dial-only retry — a
        // stop() during EITHER create wins the slot and the late node
        // is bounded-stopped, never wired.
        const retryClaimed = allocateNodeStartSlot<Libp2p | 'stopped'>(nodeStartSlot, retryCreated);
        if (retryClaimed === null) {
          void withNodeStopDeadline(() => Promise.resolve(retryCreated.stop()));
          throw new Error('netClient start superseded (stop() ran during node creation) — created node discarded, not wired');
        }
        node = retryCreated;
      }
      // BUG-35 probe (#29953674): resolved listen set at node start —
      // dialOnly=yes (specific circuits dropped by the rebuild, so no
      // reservation can ever land) vs specificCircuit=1/wssCircuit=yes/
      // dialOnly=no (host-side no-hop) classifies in one GAP-1 trace.
      // #29953679: the specific circuits are DEFERRED (see
      // deferredListenLine) — this line reflects bare-only at boot
      // (specificCircuit=0) until identify proves hop, then the
      // `peer:update` leg below late-starts them.
      console.info(startDiagnosticsLine(dialOnlyStart ? dialOnlyListenAddrs(browserCaps) : startupListenAddrs(bootstrapList, pageProtocol, browserCaps), dialOnlyStart));

      // BUG-35 (#29953679, QA @494ec1c ask): identify-gated reservation.
      // The specific circuit listens are NOT in the startup set — a
      // reservation attempt before identify has run poisons a no-hop
      // relay in circuit-relay-v2's cuckoo filter for the node's life
      // (installed source: reservation-store `addRelay` adds on
      // DialError/UnsupportedProtocolError; the filter resets ONLY
      // inside `#checkReservationCount` when a pendingReservations>0
      // search exists — the specific listener never creates one, and
      // bare RelayDiscovery is the only reset path upstream). So:
      // watch `peer:update` for relay peers; on hop=yes (non-empty
      // protocols incl. hop) late-start the specifics via
      // transportManager.listen — the FIRST reservation attempt now
      // happens after hop is proven and cannot poison; on hop=no
      // (non-empty protocols, no hop) log once and never start them
      // (bare-discovery safety net stays). hop=unknown (empty list =
      // identify not landed — upstream identify only overwrites
      // protocols when non-empty) keeps waiting. Re-fires on every
      // peer:update (identify re-pushes); the guard flags make it
      // once-per-relay. Listeners are node events — node.stop()
      // cleans them (no separate teardown needed).
      const deferredStarted = new Set<string>();
      const deferredLoggedNo = new Set<string>();
      const maybeStartDeferredListens = (relayIdStr: string, protocols: readonly string[] | undefined) => {
        if (stopped || !node || deferredStarted.has(relayIdStr) || deferredLoggedNo.has(relayIdStr)) return;
        // Public Amino bootstrappers are discovery-only (never our circuit
        // relays) — ignore their identify events so they never emit duplicate
        // deferred-listen evidence lines or attempt reservations.
        const isOurRelay = bootstrapList.some((ma) => !isPublicBootstrapAddr(ma) && canonicalPeerId((/\/p2p\/([^/]+)\s*$/.exec(ma) ?? [])[1] ?? '') === relayIdStr);
        if (!isOurRelay) return;
        const evidence = hopEvidenceFromProtocols(protocols);
        if (evidence === 'unknown') return; // identify not landed yet — keep deferring (claim NOT taken: a later update carries the real evidence)
        // Claim exactly-once BEFORE the no/yes branches so the
        // evidence line logs once per relay even across repeated
        // peer:updates (claimDeferredLateStart; #29953680). The claim
        // must sit AFTER the unknown gate: the first peer:update of
        // every connection carries empty protocols (pre-identify)
        // and would otherwise burn the claim before hop evidence
        // ever arrives — live-proven in p2p.spec (local relay: zero
        // deferred lines with the claim-first placement, node probe
        // shows UPDATE#1 [] -> UPDATE#3 hop=yes).
        if (!claimDeferredLateStart(deferredStarted, relayIdStr)) return;
        relayHopEvidence.set(relayIdStr, evidence);
        console.info(deferredListenLine(evidence));
        if (evidence === 'no') {
          deferredLoggedNo.add(relayIdStr);
          return;
        }
        // Late-start ONLY this relay's specific circuit addr(s) —
        // transportManager.listen claims via listenFilter (the
        // circuit transport) and, with NO_FATAL, tolerates failure
        // without throwing into the start path. Fire-and-forget:
        // a failed late reservation is upstream's listener error
        // path, and refreshPeers/self:peer:update pick up the
        // advertised addr whenever it lands.
        const specifics = deferredSpecificListenAddrs(circuitListenAddrs(bootstrapList, pageProtocol, browserCaps), relayIdStr, browserCaps);
        if (specifics.length === 0) return;
        // Long-session renewal clock: stamp EVERY listen attempt so
        // shouldRenewRelayReservation can tell "listen still in
        // flight" (inside grace) from "reservation expired" (past
        // grace, no /p2p-circuit addr) on the retry timer.
        lastDeferredListenAttemptMs = Date.now();
        console.info(deferredLateStartLine(specifics));
        const tm = (node as unknown as { components: { transportManager: { listen: (addrs: ReturnType<typeof multiaddr>[]) => Promise<void> } } }).components.transportManager;
        // #29953744: raced at the deferred-listen hard deadline — a hung
        // listen leg must not strand the refreshPeers() that surfaces
        // the reserved /p2p-circuit addr (see withDeferredListenDeadline).
        void withDeferredListenDeadline(() => tm.listen(specifics.map((a) => multiaddr(a))))
          .then(() => refreshPeers())
          .catch(() => undefined);
      };
      // Long-session reservation renewal leg (retry-timer driver):
      // clear the deferred-listen claims for relays we are CURRENTLY
      // connected to (and known hop-capable — never re-listen a
      // hop=no relay) and re-run maybeStartDeferredListens with the
      // relay's cached protocol set so tm.listen(specifics) fires
      // again. maybeStartDeferredListens re-derives specifics from
      // the live bootstrapList and re-stamps the attempt clock;
      // synchronous throws are swallowed per relay (one bad relay
      // must not block renewal against the others).
      const renewRelayReservationIfNeeded = () => {
        if (!node || stopped || dialOnlyStart) return;
        if (!shouldRenewRelayReservation({
          ownAddrs: node.getMultiaddrs().map(addrString),
          relayPeers: status.relayPeers,
          relayReleased,
          dialOnlyStart,
          lastListenAttemptMs: lastDeferredListenAttemptMs,
          nowMs: Date.now(),
        })) return;
        const connectedRelayIds = new Set<string>();
        for (const c of node.getConnections()) {
          const rid = canonicalPeerId(connPeerIdString(c));
          if (rid && bootstrapPeerIds.has(rid)) connectedRelayIds.add(rid);
        }
        for (const relayIdStr of connectedRelayIds) {
          if (relayHopEvidence.get(relayIdStr) !== 'yes') continue;
          deferredStarted.delete(relayIdStr);
          deferredLoggedNo.delete(relayIdStr);
          try {
            maybeStartDeferredListens(relayIdStr, [RELAY_HOP_PROTOCOL]);
          } catch { /* renewal is best-effort per relay */ }
        }
      };
      node.addEventListener('peer:identify', (evt) => {
        // BUG-35 (#29953680): hop evidence must come from the
        // IDENTIFY-COMPLETE protocol set, never raw peer:update —
        // opening the identify stream itself makes
        // connection.recordProtocol() merge ["/ipfs/id/1.0.0"] into
        // the relay's peerstore entry (single-protocol record), so
        // a peer:update fires with a NON-EMPTY no-hop list before
        // identify lands (node-probe + p2p.spec proven: UPDATE#2
        // ["/ipfs/id/1.0.0"] -> UPDATE#3 full set with hop).
        // Classifying that transient as `no` latched
        // deferredLoggedNo and the hop=yes late-start never fired
        // on hop-capable relays. `peer:identify` detail
        // (IdentifyResult, @libp2p/interface) carries the FULL
        // merged protocol set — that is the evidence hopEvidence*
        // was designed for. The peerstore read-back below covers
        // relays identified before this listener registered.
        const detail = (evt as unknown as { detail?: { peerId?: { toString(): string }; protocols?: readonly string[] } }).detail;
        const pid = detail?.peerId ? canonicalPeerId(detail.peerId.toString()) : '';
        if (!pid || !bootstrapPeerIds.has(pid)) return;
        maybeStartDeferredListens(pid, detail?.protocols);
      });
      // BUG-35 (#29953680): the listener above is registered AFTER
      // node.start() + the first dialBootstrap() — on a fast relay
      // (local test relay, LAN Kubo) identify can land in that
      // window, and neither the peerstore event (already fired)
      // nor any later peer:update may re-fire while protocols are
      // unchanged (peer-store #saveIfDifferent gates on `updated`,
      // and peerEquals includes protocols — unchanged = silent).
      // Without this read-back the hop=yes late-start would NEVER
      // fire on fast connects (live-proven: p2p.spec local relay
      // logged zero deferred lines at HEAD). Read the stored
      // protocols once per bootstrap relay, fail-open (get throws
      // for unknown peers).
      for (const relayIdStr of bootstrapPeerIds) {
        const parsedRelay = peerIdFromAny(relayIdStr);
        if (!parsedRelay) continue;
        void withPeerStoreGetDeadline(() => node!.peerStore.get(parsedRelay))
          .then((peer) => maybeStartDeferredListens(relayIdStr, [...(peer.protocols ?? [])]))
          .catch(() => undefined);
      }

      node.addEventListener('peer:connect', (evt) => {
        refreshPeers();
        const peerId = canonicalPeerId(addrString(evt.detail));
        const isBootstrapRelay = bootstrapPeerIds.has(peerId) && bootstrapList.some((addr) =>
          !isPublicBootstrapAddr(addr) && samePeer(addr.slice(addr.lastIndexOf('/') + 1), peerId),
        );
        if (isBootstrapRelay && currentDirectPeerIds().length < 3) {
          scheduleColdStartPresence(500);
        }
        // First-join one-way visibility: a NON-bootstrap player just
        // connected — sync the 3x3 spatial subscriptions immediately
        // (not on the next 1 Hz tick) so both peers advertise/graft
        // their shard topics over the new direct link right away.
        if (spatialPosition && peerId && !bootstrapPeerIds.has(peerId) && node) {
          const ps = node.services.pubsub as unknown as {
            subscribe?: (t: string) => void;
            unsubscribe?: (t: string) => void;
          } | undefined;
          if (ps) syncSpatialSubscriptions(ps);
        }
        // BUG-2 audit fix: Bitswap `notify` only reaches peers connected
        // at call time — re-announce the seeded DAG to every newly
        // connected peer so late joiners can fetch game blocks from us.
        const handle = ipfsHandleRef.current;
        if (handle && ipfsStats.seeded && lastSeededCids().length > 0) {
          void announceToBitswapPeers(handle.helia, lastSeededCids())
            .then(() => refreshPeers())
            .catch(() => undefined);
        }
      });
      node.addEventListener('peer:disconnect', (evt) => {
        // Long-session reservation renewal: a bootstrap-relay leg
        // dropping (NAT timeout, mobile sleep, Kubo cutoff, an
        // intentional relayReleased close) must NOT leave the
        // deferred-listen claim latched for the session — clear it
        // (and the no-hop log latch) so the reconnect's identify
        // re-runs tm.listen(specifics) and re-acquires a
        // /p2p-circuit reservation. Evicting an unclaimed id is a
        // no-op. The detail may be a PeerId or a bare string
        // depending on libp2p version — addrString covers both.
        try {
          const goneId = canonicalPeerId(addrString((evt as unknown as { detail?: unknown }).detail));
          if (goneId && bootstrapPeerIds.has(goneId)) {
            deferredStarted.delete(goneId);
            deferredLoggedNo.delete(goneId);
            lastDeferredListenAttemptMs = 0;
          } else if (goneId) {
            // Clear stale upgrade cooldown so a transiently dropped player
            // can re-upgrade to direct WebRTC immediately on reconnect.
            upgradeAttempts.delete(goneId);
          }
        } catch { /* disconnect bookkeeping must never break refresh */ }
        refreshPeers();
      });
      const upgradeCandidates = (): string[] => {
        const ids = new Set<string>(reportedPlayers);
        for (const id of discoveredPlayerPeers) ids.add(id);
        for (const id of client.connectedPlayerPeerIds()) ids.add(id);
        return [...ids];
      };
      node.addEventListener('self:peer:update', () => {
        refreshPeers();
        if (!node || stopped) return;
        const ownAddrs = node.getMultiaddrs().map(addrString);
        if (ownAddrs.some((addr) => addr.includes('/p2p-circuit'))) {
          coldStartPresencePending = true;
          maybeSendColdStartPresence();
        }
        // Our relay reservation may have just landed (/webrtc addr now
        // advertised) — retry pending direct upgrades immediately
        // instead of waiting out the cooldown/timer (research P0-3).
        if (ownAddrs.some((addr) => addr.includes('/webrtc'))) {
          for (const id of selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())) {
            tryUpgradeToWebRTC(id);
          }
        }
      });
      // (gossipsub join/leave wiring below, after pubsub handle exists)
      // Dial peers as soon as pubsub discovery announces them (js-libp2p
      // does not auto-dial discovered /webrtc addrs in all configs).
      node.addEventListener('peer:discovery', (evt) => {
        const info = (evt as CustomEvent<{ id?: { toString(): string }; multiaddrs?: readonly { toString(): string }[] }>).detail;
        const discId = info?.id?.toString();
        if (discId) {
          const canonDisc = canonicalPeerId(discId);
          recordDiscoveredPlayer(canonDisc);
          // First-join presence warm: a newcomer just appeared — answer
          // on CTRL_TOPIC immediately (instead of waiting up to 15s
          // for the next pubsubPeerDiscovery tick) so it learns our
          // multiaddrs/PeerId at once. maybeSendColdStartPresence
          // re-checks direct-peer count + cooldown + CTRL mesh; the
          // explicit `shouldSendColdStartPresence` gate below keeps
          // the intent (and the 3s cooldown) visible at the trigger.
          if (canonDisc && !bootstrapPeerIds.has(canonDisc) && node && currentDirectPeerIds().length < 3 && shouldSendColdStartPresence(lastColdStartPresenceMs, Date.now())) {
            coldStartPresencePending = true;
            maybeSendColdStartPresence();
          }
          // Round-2: an active greeter proactively introduces a newly
          // discovered peer to its nearest regional peers.
          if (greeterPool.currentRole === 'greeter-active' || greeterPool.currentRole === 'greeter-draining') {
            maybeIntroduceNewcomer(canonDisc);
          }
          tryUpgradeToWebRTC(canonDisc);
        }
        // BUG-12: do NOT dial advertised addrs here. The old blanket
        // dial fired at EVERY discovery broadcast (2s interval):
        // reservations advertisements dial the relay itself, and
        // complete /webrtc forms opened a SECOND concurrent dial to
        // the same peer alongside tryUpgradeToWebRTC — classic glare
        // (both peers initiating at once; receiver aborts extras with
        // `Remote sent GoAway`, seen in the live diag). The discovery
        // event's only job now is the state-triggered upgrade above.
      });
      // Dial bootstrap/relay peers immediately, then retry on a timer —
      // a one-shot dial that fails/drops never recovered (QA BUG-6).
      // Phase-1: adaptive retry tick — 2s while cold (no relay, or
      // players present but no direct WebRTC yet) so first contact
      // feels instant; 5s once healthy. Implemented as ONE 2s
      // interval whose redundant work is skipped on alternate ticks
      // once healthy (effective 4-5s cadence, no timer churn).
      const missingOwnRelay = (): boolean => {
        if (!node || relayReleased) return false;
        const ownIds = new Set<string>();
        for (const ma of bootstrapList) {
          if (isPublicBootstrapAddr(ma)) continue;
          const m = /\/p2p\/([^/]+)\s*$/.exec(ma);
          if (m) ownIds.add(canonicalPeerId(m[1]));
        }
        if (ownIds.size === 0) return false;
        for (const c of node.getConnections()) {
          const rid = canonicalPeerId(connPeerIdString(c));
          if (rid && ownIds.has(rid)) return false;
        }
        return true;
      };
      let retryTickCount = 0;
      dialBootstrap();
      retryTimer = setInterval(() => {
        if (stopped) return;
        const now = Date.now();
        if (status.playerPeers > 0 && now - lastPeerRttRefreshMs >= PEER_RTT_REFRESH_MS) {
          lastPeerRttRefreshMs = now;
          void client.measurePeerRtts().then((measurements) => {
            if (stopped || status.playerPeers === 0) return;
            peerRtts.clear();
            for (const { peerId, rttMs } of measurements) {
              if (Number.isFinite(rttMs)) peerRtts.set(peerId, rttMs);
            }
            refreshPeers();
          }).catch(() => undefined);
        }
        retryTickCount += 1;
        const needsOwnRelay = missingOwnRelay();
        const unhealthy = status.relayPeers === 0 || needsOwnRelay || (status.playerPeers > 0 && selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds()).length > 0);
        if (!unhealthy && retryTickCount % 3 !== 0) return; // healthy: ~6s effective cadence
        // Phase-1 vicinity maintenance: forget silent positions, then
        // cleanly close direct WebRTC conns to evicted distant peers.
        vicinityMesh.pruneStalePositions(Date.now());
        {
          const directNow = currentDirectPeerIds();
          const evict = vicinityMesh.selectPeersToDisconnect(directNow);
          if (evict.length > 0 && node) {
            const evictSet = new Set(evict.map((id) => canonicalPeerId(id)));
            for (const c of node.getConnections()) {
              const rid = canonicalPeerId(connPeerIdString(c));
              if (rid && evictSet.has(rid) && isDirectWebrtcConnAddr(connAddrString(c))) {
                void c.close().catch(() => undefined);
              }
            }
          }
        }
        // Phase-1 rolling greeter / ephemeral relay lifecycle.
        {
          const selfPos = spatialPos();
          const directWebrtcPeers = currentDirectPeerIds().length;
          const region = regionKeyFor(selfPos?.x ?? 0, selfPos?.z ?? 0);
          const tabVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
          const decision = greeterPool.evaluateRole({
            selfPeerId: node?.peerId.toString() ?? status.peerId,
            region,
            directWebrtcPeers,
            uptimeMs: Date.now() - startedAtMs,
            tabVisible,
            nowMs: Date.now(),
          });
          if (decision.shouldAnnounce) publishGreeter(region, directWebrtcPeers, decision.role === 'greeter-draining');
          const allKnownPlayersDirect = status.playerPeers === 0 || directWebrtcPeers >= status.playerPeers;
          if (decision.relayAction === 'release-relay' && decision.role === 'member' && !relayReleased && allKnownPlayersDirect) {
            relayReleased = true;
            if (node) {
              for (const c of node.getConnections()) {
                const rid = canonicalPeerId(connPeerIdString(c));
                if (rid && bootstrapPeerIds.has(rid)) void c.close().catch(() => undefined);
              }
            }
            emit({ relayReleased: true, greeterRole: decision.role });
          } else if (decision.relayAction === 'hold-self-heal') {
            if (relayReleased) {
              relayReleased = false;
              emit({ relayReleased: false });
              // Long-session reservation renewal: the relay leg was
              // released (its close fired peer:disconnect, which
              // clears these too) — clear every deferred claim again
              // so the re-dial's identify re-runs tm.listen and
              // re-acquires a /p2p-circuit reservation instead of
              // hitting the session-latched claim.
              for (const rid of [...bootstrapPeerIds]) {
                deferredStarted.delete(rid);
                deferredLoggedNo.delete(rid);
              }
              lastDeferredListenAttemptMs = 0;
            }
            dialBootstrap();
          }
          // Throttled discovery broadcast hint (vicinityMesh): cold
          // start broadcasts freely, steady state throttles — kept as
          // a pure gate over the tick cadence (pubsubPeerDiscovery
          // owns the actual broadcast).
          const regional = vicinityMesh.regionalNeighborCount();
          if (shouldBroadcastDiscovery(regional, lastDiscoveryBroadcastMs, Date.now())) {
            lastDiscoveryBroadcastMs = Date.now();
          }
        }
        if (stopped) return;
        // BUG-26: refresh FIRST so the relayPeers decision is fresh
        // (a landed dial emits via refreshPeers anyway, but a settle
        // raced with this tick must not re-fire a redundant round —
        // and now single-flight makes any overlap a no-op anyway).
        refreshPeers();
        if (status.relayPeers === 0 || needsOwnRelay) {
          dialBootstrap();
          // Lane-0 #29953712 (continuous rediscovery): no relay after
          // the dial round — re-probe the LIVE ./bootstrap.json
          // (throttled, matured certhashes rotate every ~14d and the
          // pinned-CID copy is immutable) and merge any fresh addrs
          // ahead of the current list for the NEXT round. Explicit
          // ?bootstrap=/caller lists keep their semantics (never
          // silently widened by a same-origin file in tests), and
          // the refresh never fires while a relay is connected.
          if (!explicitBootstrap && claimDynamicBootstrapRefresh(lastDynamicBootstrapProbeMs(), Date.now())) {
            void refreshDynamicBootstrap()
              .then((fresh) => {
                if (stopped || fresh.length === 0) return;
                const merged = mergeDynamicBootstrap(bootstrapList, fresh, pageProtocol, browserCaps);
                const added = merged.filter((ma) => bootstrapList.indexOf(ma) < 0);
                if (added.length === 0) return;
                bootstrapList = merged;
                collectBootstrapIds(merged);
                console.info('[netClient] dynamic bootstrap refresh:', added.length, 'new addr(s)');
                refreshPeers();
                dialBootstrap();
              })
              .catch(() => undefined);
          }
        }
        // Mesh membership can change with no event we subscribed to
        // (fanout/heartbeat) — poll, but only while the topic-derived
        // player count could still change the pill: until we have
        // seen ≥1 player via the topic/mesh sets (BUG-8). Once the
        // roster reports players (reportPlayers), the count is exact
        // and polling stops, so no steady-state React churn.
        if (status.playerPeers === 0) refreshPeers();
        // Long-session relay-reservation renewal: connected to our
        // relay, not intentionally released, no /p2p-circuit addr
        // past the grace window since the last listen attempt ⇒
        // the Kubo reservation expired/was dropped — clear the
        // deferred claim and re-listen so it self-heals.
        renewRelayReservationIfNeeded();
        // Keep retrying direct-WebRTC upgrades for EVERY non-direct
        // peer on EVERY tick — the old
        // 'webrtc' in transports gate latched false
        // forever once ANY peer went direct, so later joiners whose
        // first dial glared/failed were never retried and vanished
        // at the 120s relay cutoff. selectPeersNeedingWebrtcUpgrade
        // excludes already-direct peers and caps the tick at 2 dials;
        // the per-peer cooldown/slot inside tryUpgradeToWebRTC still
        // prevents dial spam. Includes discovered & CTRL_TOPIC peers
        // so cold-start works with zero gameplay forwarding on Kubo.
        for (const id of selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())) {
          tryUpgradeToWebRTC(id);
        }
        // Proactive pre-120s rescue: a still-relayed player whose
        // live relay limit reads <30s left gets an immediate upgrade
        // dial BEFORE Kubo's cutoff drops the leg. Reset any stale
        // cooldown stamp for that peer so the rescue is not held
        // back by a dial that already failed/glared — the
        // single-flight slot in tryUpgradeToWebRTC still prevents
        // overlapping batches.
        try {
          const evidence = client.connEvidence();
          if (shouldRescueRelayLimitedPeer(evidence)) {
            for (const ev of evidence) {
              const remaining = ev.limitSecondsLeft;
              if (!ev.direct && ev.limited && remaining !== null && remaining !== undefined && Number.isFinite(remaining) && remaining < RELAY_LIMIT_RESCUE_THRESHOLD_SEC) {
                const cid = canonicalPeerId(ev.peerId);
                if (cid) upgradeAttempts.delete(cid);
                tryUpgradeToWebRTC(ev.peerId);
              }
            }
          }
        } catch { /* rescue is best-effort; the upgrade loop above still runs */ }
      }, 2_000);

      // #29953740 (TOP Safari residual, post-start wiring): when the
      // gossipsub factory was dropped by safeLibp2pStack (#29953739),
      // `node.services.pubsub` is undefined — the bare addEventListener
      // deref below then threw TypeError
      // synchronously inside start() AFTER the node+Helia mount path
      // began, stranding GameScene's catch to report a hard start
      // failure for exactly the exotic-engine surface the factory
      // guard exists to save. Optional-chain the service read itself
      // so a dropped pubsub leg yields a dial-only node (bootstrap
      // dial still runs above) with zero subscribers — gameplay
      // continues solo, the pill says relay-only/offline honestly.
      const pubsub = node.services.pubsub as unknown as {
        subscribe: (t: string) => void;
        unsubscribe: (t: string) => void;
        publish: (t: string, d: Uint8Array) => Promise<unknown> | void;
        getSubscribers?: (t: string) => Array<{ toString(): string }>;
        getMeshPeers?: (t: string) => string[];
        addEventListener: (
          type: 'message' | 'subscription-change' | 'gossipsub:graft' | 'gossipsub:prune',
          cb: (evt: { detail: { data?: Uint8Array; from?: { toString(): string }; topic?: string; peerId?: unknown } }) => void,
        ) => void;
      } | undefined;
      // v17 gossipsub dispatches 'subscription-change' (peerId +
      // subscriptions[] — no `topic` field) plus 'gossipsub:graft'/
      // 'gossipsub:prune' (peerId+topic) — refresh on any of them;
      // mesh/subscriber sets change without peer:connect (BUG-8).
      const onTopicChange = () => {
        onPubsubSubscribe();
        maybeSendColdStartPresence();
      };
      // #29953749 (TOP Safari residual): each wiring leg is throw-
      // guarded individually (safePubsubWire) — a PRESENT gossipsub
      // whose subscribe/listener registration throws synchronously
      // on an exotic engine must degrade to dial-only, never throw
      // out of start() after the node is live (the #29953740 class
      // one frame in: `?.` guards absence, not a throwing leg).
      safePubsubWire('addEventListener(subscription-change)', () => pubsub?.addEventListener?.('subscription-change', onTopicChange));
      safePubsubWire('addEventListener(gossipsub:graft)', () => pubsub?.addEventListener?.('gossipsub:graft', onTopicChange));
      safePubsubWire('addEventListener(gossipsub:prune)', () => pubsub?.addEventListener?.('gossipsub:prune', onTopicChange));
      safePubsubWire('addEventListener(message)', () => pubsub?.addEventListener?.('message', (evt) => {
        if (!evt.detail.data) return;
        const msg = decodeMessage(evt.detail.data);
        if (!msg) return;
        const from = canonicalPeerId(evt.detail.from?.toString() ?? '');
        // Ignore gossipsub loopback of our own messages.
        if (msg.kind !== 'hit' && 'peerId' in msg && samePeer(msg.peerId, node!.peerId.toString())) return;
        // #29953661 sender binding: the payload's claimed peer/shooter
        // must match the gossipsub-authenticated sender (see
        // bindMessageToSender). Spoofed state/fire/hit/bye claiming
        // another peer's id is dropped here, before roster/shell/
        // damage consumers ever see it.
        const bound = bindMessageToSender(msg, from, bootstrapPeerIds);
        if (!bound.admitted) return;
        // Duplicate-`fire` drop (#29953663): floodPublish + mesh
        // re-delivery (direct leg + Kubo leg) can hand the same shot
        // to GameScene twice — one extra shell + one extra hit claim
        // per duplicate. Claim the publisher's monotonic seq here,
        // at the boundary, before the app spawns anything.
        if (bound.msg.kind === 'fire' && !claimFireSeq(admittedFireSeqs, bound.msg.peerId, bound.msg.seq)) return;
        // Duplicate-`hit`-claim drop (#29953665): the same claim can
        // arrive over the direct leg and the relay leg; the victim
        // applies damage per delivery, so one shot dealt 2x damage
        // (100 -> 32, live-proven). Claim-at-boundary, before the
        // app's damage handler ever sees it.
        if (bound.msg.kind === 'hit') {
          const admitted = bound.msg.seq === undefined
            ? claimLegacyHitSeq(admittedLegacyHits, bound.msg.shooter, bound.msg.victim, Date.now())
            : claimHitSeq(admittedHitSeqs, bound.msg.shooter, bound.msg.victim, bound.msg.seq);
          if (!admitted) return;
        }
        // Expansion-kind dedup (#29953764): claim-at-boundary, same
        // discipline as fire/hit above — duplicates (direct + relay
        // legs) drop before the app handler ever sees them.
        if (bound.msg.kind === 'wallHit' && !claimWallHitSeq(admittedWallHitSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'wallDown' && !claimWallDown(admittedWallDownIds, bound.msg.wallId)) return;
        if (bound.msg.kind === 'ram') {
          const admitted = bound.msg.seq === undefined
            ? claimLegacyHitSeq(admittedLegacyRams, `ram:${bound.msg.attacker}`, bound.msg.victim, Date.now())
            : claimRamSeq(admittedRamSeqs, bound.msg.attacker, bound.msg.victim, bound.msg.seq);
          if (!admitted) return;
        }
        if (bound.msg.kind === 'entity' && !claimEntitySeq(admittedEntitySeqs, bound.msg.peerId, bound.msg.entityId, bound.msg.seq)) return;
        if (bound.msg.kind === 'entityImpulse' && !claimEntityImpulseSeq(admittedEntityImpulseSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'fx' && !claimFxSeq(admittedFxSeqs, bound.msg.peerId, bound.msg.seq)) return;
        // Phase-1 kinds: claim-at-boundary dedup (direct + relay
        // re-deliveries never double-fire) BEFORE any pool/mesh work.
        const firstGreeterMessage = bound.msg.kind === 'greeter' && !admittedGreeterSeqs.has(canonicalPeerId(bound.msg.peerId));
        if (bound.msg.kind === 'greeter' && !claimGreeterSeq(admittedGreeterSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'peerIntro' && !claimPeerIntroSeq(admittedPeerIntroSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'entityAttest' && !claimEntityAttestSeq(admittedEntityAttestSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'entityChallenge' && !claimEntityChallengeSeq(admittedEntityChallengeSeqs, bound.msg.peerId, bound.msg.seq)) return;
        if (bound.msg.kind === 'upgradeManifest' && !claimUpgradeManifestSeq(admittedUpgradeManifestSeqs, bound.msg.peerId, bound.msg.seq)) return;
        // Phase-1 side effects (all best-effort, never throw into the
        // handler): vicinity positions, greeter pool, peer intros,
        // signed-manifest gossip + scheduled prefetch.
        if (bound.msg.kind === 'state') {
          vicinityMesh.updatePeerPosition(from, bound.msg.x, bound.msg.z, Date.now());
          // Round-2: an active greeter introduces a live newcomer
          // (state sender) to nearby peers as soon as it appears.
          if (greeterPool.currentRole === 'greeter-active' || greeterPool.currentRole === 'greeter-draining') {
            maybeIntroduceNewcomer(from);
          }
        }
        if (bound.msg.kind === 'bye') {
          discoveredPlayerPeers.delete(canonicalPeerId(bound.msg.peerId));
          vicinityMesh.removePeer(bound.msg.peerId);
          greeterPool.removeGreeter(bound.msg.peerId);
        }
        if (bound.msg.kind === 'greeter') {
          recordDiscoveredPlayer(bound.msg.peerId);
          rememberAdvertisedAddrs(bound.msg.peerId, bound.msg.multiaddrs);
          greeterPool.observeGreeter({
            peerId: bound.msg.peerId,
            region: bound.msg.region,
            directPeers: bound.msg.directPeers,
            maxFanIn: bound.msg.maxFanIn,
            draining: bound.msg.draining,
            multiaddrs: bound.msg.multiaddrs,
            lastSeenMs: Date.now(),
          });
          // Round-2: an active greeter introduces a newly-announced
          // greeter/newcomer to its nearest regional peers.
          if (greeterPool.currentRole === 'greeter-active' || greeterPool.currentRole === 'greeter-draining') {
            maybeIntroduceNewcomer(bound.msg.peerId);
          }
          // A connected relay can supply a signaling address even when
          // the sender advertised no addresses of its own.
          if (currentDirectPeerIds().length < 3) {
            tryUpgradeToWebRTC(bound.msg.peerId);
            // If the newcomer owns the dial by peer-id order, advertise
            // back once so it can dial a player who was already waiting.
            if (firstGreeterMessage && node && !bootstrapPeerIds.has(canonicalPeerId(bound.msg.peerId)) &&
                shouldInitiateUpgrade(bound.msg.peerId, node.peerId.toString())) {
              coldStartPresencePending = true;
              maybeSendColdStartPresence();
            }
          }
          // First-join presence warm (the greeter-triggered twin):
          // any newly-heard greeter while we still have <3 direct
          // peers gets our CTRL_TOPIC presence back immediately
          // (cooldown-gated), so a late joiner learns our multiaddrs
          // without waiting for the next discovery tick. Covers the
          // non-initiator case the `shouldInitiateUpgrade` leg above
          // misses. maybeSendColdStartPresence re-checks everything.
          if (node && !bootstrapPeerIds.has(canonicalPeerId(bound.msg.peerId)) && currentDirectPeerIds().length < 3 && shouldSendColdStartPresence(lastColdStartPresenceMs, Date.now())) {
            coldStartPresencePending = true;
            maybeSendColdStartPresence();
          }
        }
        if (bound.msg.kind === 'peerIntro') {
          const selfCanon = canonicalPeerId(node!.peerId.toString());
          if (canonicalPeerId(bound.msg.targetPeerId) === selfCanon) {
            if (bound.msg.x !== undefined && bound.msg.z !== undefined) {
              vicinityMesh.updatePeerPosition(bound.msg.introducedPeerId, bound.msg.x, bound.msg.z, Date.now());
            }
            rememberAdvertisedAddrs(bound.msg.introducedPeerId, bound.msg.multiaddrs);
            tryUpgradeToWebRTC(bound.msg.introducedPeerId);
          }
        }
        if (bound.msg.kind === 'upgradeManifest') {
          // Signature gate: fail closed when an authority key is
          // configured; in dev/test (no key) require a non-empty sig
          // and let ManifestTracker dedup/anti-rollback decide.
          void (async () => {
            try {
              const authorityPubkey = (import.meta.env?.VITE_AUTHORITY_PUBKEY as string | undefined) ?? '';
              const m = bound.msg.kind === 'upgradeManifest' ? bound.msg : null;
              if (!m) return;
              const manifest = { version: m.version, rootCid: m.rootCid, ...(m.configCid ? { configCid: m.configCid } : {}), minProtocol: m.minProtocol, rolloutWindowS: m.rolloutWindowS, issuedAt: m.issuedAt, sig: m.sig };
              if (authorityPubkey) {
                const ok = await verifyManifestSignature(manifest, authorityPubkey);
                if (!ok) return; // fail closed
              } else if (!m.sig) {
                return;
              }
              const selfId = node ? node.peerId.toString() : '';
              const res = manifestTracker.acceptManifest(manifest, selfId, Date.now());
              if (!res.accepted) return;
              if (res.shouldGossip) client.publish(m); // O(log N) re-gossip on CTRL_TOPIC
              if (res.fetchAtMs !== null) {
                emit({ pendingUpgrade: { version: m.version, rootCid: m.rootCid, ready: false } });
                const delay = Math.max(0, res.fetchAtMs - Date.now());
                const timer = setTimeout(() => {
                  pendingUpgradeTimers.delete(timer);
                  void (async () => {
                    try {
                      manifestTracker.markFetching();
                      const r = await prefetchUpgradeCid(ipfsHandleRef.current?.helia, m.rootCid);
                      if (r.ok) manifestTracker.markReadyToReload();
                      emit({ pendingUpgrade: { version: m.version, rootCid: m.rootCid, ready: r.ok } });
                    } catch { /* prefetch never throws by contract; belt-and-braces */ }
                  })();
                }, delay);
                (timer as { unref?: () => void }).unref?.();
                pendingUpgradeTimers.add(timer);
              }
            } catch { /* manifest handling must never break gameplay */ }
          })();
        }
        // Research P0-3: `state` proves the sender is a live player
        // (signed peerId) — a race-free trigger for the direct WebRTC
        // upgrade, unlike the one-shot peer:discovery event. Only an
        // ADMITTED, self-consistent state may trigger the upgrade.
        if (bound.msg.kind === 'state' && from && !bootstrapPeerIds.has(from)) tryUpgradeToWebRTC(from);
        // QA BUG-11: hand the app a CANONICAL `from` and scrub the
        // message's peerId/victim/shooter ids so the roster can never
        // store two spellings of one peer.
        const canonMsg = scrubMessagePeerIds(bound.msg);
        onMessage(canonMsg, from);
      }));
      // #29953739: pubsub.subscribe exists only when the gossipsub
      // factory constructed (safeLibp2pStack dropped a throwing leg);
      // a dropped pubsub means a dial-only node with no game topic —
      // subscribe only when the service is actually present.
      // #29953749: safe-wrapped like the listener legs above — a
      // synchronously-throwing subscribe degrades to dial-only
      // instead of throwing out of start() with the node live.
      // #29953766: record the subscribe VERDICT (true only when the
      // leg landed; false when pubsub is absent or threw) — the
      // join gate's topic evidence. Dial-only degrades stay false.
      const topicWired = safePubsubWire('subscribe', () => pubsub?.subscribe?.(topic));
      // Phase-1 control channel: greeters/intros/manifests ride
      // CTRL_TOPIC alongside the gameplay topic (unsubscribed in stop()).
      safePubsubWire('subscribe(ctrl)', () => pubsub?.subscribe?.(CTRL_TOPIC));
      // #29953770 (S2 spatial): with an oracle set, join the 3×3 shard
      // neighbourhood around the spawn position immediately (before
      // the first publish tick), then keep it synced on a 1 Hz timer
      // as the tank crosses shards. Timer cleared in stop().
      if (spatialPosition && pubsub) {
        syncSpatialSubscriptions(pubsub);
        spatialTimer = setInterval(() => {
          const ps = node?.services.pubsub as unknown as {
            subscribe?: (t: string) => void;
            unsubscribe?: (t: string) => void;
          } | undefined;
          if (ps) syncSpatialSubscriptions(ps);
        }, 1000);
      }

      // Fast mobile / Wi-Fi↔5G / sleep recovery: when the OS signals network
      // is back online, immediately re-dial bootstrap relays & clear stale
      // deferred reservation latches instead of waiting out retry backoff.
      const onBrowserOnline = () => {
        if (stopped || !node) return;
        if (status.relayPeers === 0) {
          for (const rid of [...bootstrapPeerIds]) {
            deferredStarted.delete(rid);
            deferredLoggedNo.delete(rid);
          }
          lastDeferredListenAttemptMs = 0;
          dialBootstrap();
        }
        for (const id of selectPeersNeedingWebrtcUpgrade(upgradeCandidates(), currentDirectPeerIds())) {
          upgradeAttempts.delete(canonicalPeerId(id));
          tryUpgradeToWebRTC(id);
        }
      };
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('online', onBrowserOnline);
        browserOnlineHandler = onBrowserOnline;
      }

      // stay 'connecting' until a bootstrap/relay dial actually lands
      emit({ peerId: node.peerId.toString(), topicJoined: topicWired });
      // #29953763: self-id probe for spawn-near-closest E2E/helpers
      // (self must never be its own anchor). Probe only.
      try {
        if (typeof window !== 'undefined') {
          (window as unknown as { __tank2tankSelfPeerId?: string }).__tank2tankSelfPeerId = node.peerId.toString();
        }
      } catch { /* probe only */ }
      refreshPeers();

      // BUG-15: Helia/Bitswap now mounts onto the ALREADY-RUNNING node
      // above, in the background — discovery/dial/pubsub started
      // seconds ago and are unaffected if this is slow or fails.
      // The DAG walk runs only once the handle lands (it needs a
      // live Helia), chained off the same promise — and RETRIES
      // (seedWithRetries) until complete: a single 60s walk timed out
      // its root fetch before Bitswap peers connected under load and
      // never retried, stranding late joiners at seeded=0 (BUG-2
      // live-half, proven in tests/prod-kubo-bitswap.spec.ts).
      // #29953724: mount raced against a deadline + retried (was a
      // single unbounded await silently swallowed on any failure —
      // one transient chunk/broker hang stranded Helia forever with
      // zero console errors while gameplay ran WSS-only).
      const liveNode = node;
      const location = typeof window !== 'undefined' ? window.location : undefined;
      const gatewayCid = resolveSeedCid(location);
      // The short bootstrap deadline protects gameplay startup. If it did
      // not yield metadata (or a custom relay skipped it), give the optional
      // background seed its own budget without delaying entry to the arena.
      const seedMetadataReady = location && !gatewayCid && !dynamicBootstrapMeta
        ? withDynamicBootstrapDeadline(() => probeDynamicBootstrap(15_000), 15_000)
        : Promise.resolve();
      void seedMetadataReady.then(() => {
        if (stopped) return;
        const pageCid = gatewayCid ?? resolveSeedCid(location, dynamicBootstrapMeta?.cid);
        const carController = releaseCarController = new AbortController();
        const release = location && pageCid && !gatewayCid && dynamicBootstrapMeta?.releaseCar
          ? {
              car: releaseCarBroker(pageCid, new URL(location.href), carController.signal),
              // The dialer's WebRTC address can still contain the relay's
              // signaling route. libp2p exposes the actual connection type.
              connectedPlayers: () => liveNode.getPeers().filter((peer) =>
                !bootstrapPeerIds.has(canonicalPeerId(peer.toString()))
                && liveNode.getConnections(peer).some((conn) => conn.status === 'open' && conn.direct && !conn.limits)),
            }
          : undefined;
        void mountHeliaWithDeadline(() => startIpfsSeed(liveNode, ipfsStats, release), { isStopped: () => stopped })
          .then((handle) => {
            if (!handle) return;
            // #29953743 (TOP Safari residual): mount landed AFTER stop() —
            // this late handle must be torn down, but its stop() hung bare
            // here while both sibling call sites race `withHeliaStopDeadline`
            // (#29953724 late-mount stop inside the mount watcher, and
            // #29953742 in stop() itself). A never-settling late stop leaked
            // a second Bitswap handler on the shared node behind every
            // remount (ghost-seeder class, one frame out from #29953742).
            // Race it at the Helia deadline; never throws, late settle harmless.
            if (stopped) { void withHeliaStopDeadline(() => Promise.resolve(handle.stop())).catch(() => undefined); return; }
            ipfsHandleRef.current = handle;
            // BUG-2: replay peer:connected to Bitswap for connections
            // that predated the Helia mount (see kickBitswapPeers) —
            // without it the wantlist never reaches already-connected
            // peers and adoption is dead. Re-kicked on every walk
            // progress tick (new peers may have joined mid-walk).
            kickBitswapPeers(handle.helia, node as Libp2p);
            // Phase-1 CDN-aware seeding: gateway CID wins, else the
            // bootstrap.json `cid` fallback (Cloudflare Pages users seed
            // the bundle over Bitswap too).
            if (pageCid) {
              void seedWithRetries(handle.helia, ipfsStats, pageCid, { blockDag: !!release, onProgress: () => { kickBitswapPeers(handle.helia, node!); refreshPeers(); }, isStopped: () => stopped })
                .then(() => refreshPeers())
                .catch(() => undefined)
                .finally(() => carController.abort());
            }
          })
          .catch((error: unknown) => console.warn('[ipfsSeed] initialization failed', error));
      }).catch((error: unknown) => console.warn('[ipfsSeed] metadata initialization failed', error));
    },

    async stop() {
      stopped = true;
      releaseCarController?.abort();
      try {
        if (typeof window !== 'undefined') {
          const w = window as unknown as { __tank2tankMeasurePeerRtts?: unknown; __tank2tankPeerRtts?: unknown; __tank2tankNetStatus?: unknown; __tank2tankConnEvidence?: unknown };
          if (w.__tank2tankMeasurePeerRtts === probePeerRtts) delete w.__tank2tankMeasurePeerRtts;
          if (w.__tank2tankConnEvidence === probeConnEvidence) delete w.__tank2tankConnEvidence;
          delete w.__tank2tankPeerRtts;
          delete w.__tank2tankNetStatus;
        }
      } catch { /* probe only */ }
      // #29953745: claim the start slot SYNCHRONOUSLY (before any
      // await) so a createLibp2p still in flight cannot assign/wire
      // `node` after this teardown ran — its settle path sees the
      // taken slot, bounded-stops the surplus node, and throws.
      allocateNodeStartSlot<Libp2p | 'stopped'>(nodeStartSlot, 'stopped');
      bootstrapDialInFlight.clear();
      peerIntroSentAt.clear();
      peerIntroSeqCounter = 0;
      discoveredPlayerPeers.clear();
      lastDiagEmitMs = -Infinity;
      bootstrapFailedPeers.clear();
      if (retryTimer) {
        clearInterval(retryTimer);
        retryTimer = null;
      }
      if (browserOnlineHandler && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('online', browserOnlineHandler);
        browserOnlineHandler = null;
      }
      if (coldStartPresenceTimer !== null) {
        clearTimeout(coldStartPresenceTimer);
        coldStartPresenceTimer = null;
      }
      coldStartPresencePending = false;
      lastTopicStateBeaconMs = -Infinity;
      peerRtts.clear();
      if (spatialTimer) {
        clearInterval(spatialTimer);
        spatialTimer = null;
      }
      for (const t of pendingUpgradeTimers) clearTimeout(t);
      pendingUpgradeTimers.clear();
      emit({ state: 'offline', liveStatePeers: 0, bestPeerRttMs: null, linkQuality: 'none' });
      if (node) {
        try {
          const pubsub = node.services.pubsub as unknown as { unsubscribe: (t: string) => void } | undefined;
          pubsub?.unsubscribe?.(topic);
          pubsub?.unsubscribe?.(CTRL_TOPIC);
          for (const t of [...subscribedSpatialTopics]) pubsub?.unsubscribe?.(t);
          subscribedSpatialTopics.clear();
        } catch {
          /* already stopped */
        }
        // #29953684 (Safari-chain teardown audit): stop the SHARED
        // libp2p node UNCONDITIONALLY, Helia handle or not. The old
        // else-branch meant a mounted Helia replaced node.stop()
        // entirely — but Helia never stops our BYO node: we pass
        // `libp2pRouting(node)` (a bare router, NOT withLibp2pLight's
        // mixin whose stop() calls `libp2p?.stop()` on ITS OWN
        // internally-created node), so helia.stop() tears down only
        // blockstore/datastore/routing/brokers (node_modules/helia
        // helia.js stop() + @helia/libp2p light.js, verified
        // #29953684) and the node — transports, listeners, peerstore
        // timers, gossipsub — kept running after GameScene unmount:
        // a ghost peer behind every React remount (dev StrictMode,
        // route changes) advertising listens on browsers that just
        // failed to start cleanly. Order: Helia first (Bitswap
        // handlers deregister while transports are still up), then
        // node.stop() in finally so a Helia teardown failure can
        // never strand the node either. stop() is idempotent
        // upstream (libp2p Node.stop() no-ops when not started).
        try {
          if (ipfsHandleRef.current) {
            // #29953742: bound at THIS call site too — the handle's own
            // stop() wraps helia.stop() (#29953727), but a handle whose
            // stop() itself never settles (wedged broker teardown)
            // stranded this await BEFORE the finally's node stop could
            // run (ghost peer, React remounts pile up). Race it here so
            // teardown proceeds to node.stop() regardless of handle
            // shape; never throws (finally still runs).
            const handle = ipfsHandleRef.current;
            await withHeliaStopDeadline(() => Promise.resolve(handle.stop()));
            ipfsHandleRef.current = null;
          }
        } finally {
          // #29953728: bounded — a hung libp2p stop must never strand
          // teardown/remount (ghost peer). See withNodeStopDeadline.
          await withNodeStopDeadline(() => Promise.resolve(node!.stop()));
        }
        node = null;
      }
    },

    reportPlayers(peerIds) {
      reportedPlayers = canonSet(peerIds);
      if (node) {
        refreshPeers();
        // First `state` from a player (roster) => explicitly upgrade to
        // direct browser<->browser WebRTC via the relay address.
        for (const id of reportedPlayers) tryUpgradeToWebRTC(id);
      }
    },

    async measurePeerRtts() {
      // #29953763: join-time RTTs for spawn-near-closest. Upstream
      // @libp2p/ping service (registered above through safeLibp2pStack
      // so a throwing factory drops the leg, never the node). Every
      // ping is raced at RTT_PING_DEADLINE_MS — a wedged ping stream
      // must never stall join; failures simply leave the peer
      // unmeasured (spawnNearPeers falls back). Never throws.
      const out: { peerId: string; rttMs: number; direct: boolean }[] = [];
      try {
        if (!node || stopped) return out;
        const pingSvc = (node.services as unknown as {
          ping?: { ping: (target: unknown, opts?: { signal?: AbortSignal }) => Promise<number> };
        }).ping;
        if (!pingSvc?.ping) return out;
        const selfId = canonicalPeerId(node.peerId.toString());
        const byPeer = new Map<string, { direct: boolean; addrs: string[] }>();
        for (const c of node.getConnections()) {
          const rid = canonicalPeerId(connPeerIdString(c));
          if (!rid || rid === selfId || bootstrapPeerIds.has(rid)) continue;
          const addr = connAddrString(c);
          const cur = byPeer.get(rid) ?? { direct: false, addrs: [] };
          if (isDirectWebrtcConnAddr(addr)) cur.direct = true;
          if (addr) cur.addrs.push(addr);
          byPeer.set(rid, cur);
        }
        // #29953765: ONE shared 2s budget per peer across both
        // attempts, each aborted at its remaining budget — the old
        // per-attempt full races (no signal) leaked a wedged ping
        // stream per peer and serialized to 4s before the addr
        // fallback even started.
        await Promise.all([...byPeer.entries()].map(async ([peerId, info]) => {
          const pid = peerIdFromAny(peerId);
          if (!pid) return;
          const addr0 = info.addrs[0];
          const attempts: ((signal: AbortSignal) => Promise<number>)[] = [
            (signal) => pingSvc.ping!(pid, { signal }),
          ];
          if (addr0) attempts.push((signal) => pingSvc.ping!(multiaddr(addr0), { signal }));
          const rtt = await measureOnePeerRtt(attempts);
          if (rtt === null) return;
          out.push({ peerId, rttMs: rtt, direct: info.direct });
        }));
      } catch { /* diagnostics-only leg; spawn falls back to default */ }
      out.sort((a, b) => a.rttMs - b.rttMs);
      try {
        if (!stopped && typeof window !== 'undefined') {
          (window as unknown as { __tank2tankPeerRtts?: typeof out }).__tank2tankPeerRtts = out;
        }
      } catch { /* probe only */ }
      return out;
    },

    connectedPlayerPeerIds() {
      // BUG-QA-19-2: synchronous live-evidence snapshot for the
      // prune deferral. Same union refreshPeers displays, minus the
      // bootstrapper/self filtering refresh does. Never throws;
      // empty before start / after stop / when both services are
      // not ready yet (GameScene then prunes on silence alone).
      try {
        if (!node || stopped) return [];
        const selfId = canonicalPeerId(node.peerId.toString());
        const out = new Set<string>();
        for (const c of node.getConnections()) {
          const rid = canonicalPeerId(connPeerIdString(c));
          if (rid && rid !== selfId && !bootstrapPeerIds.has(rid)) out.add(rid);
        }
        const pubsub = node.services.pubsub as unknown as {
          getSubscribers?: (t: string) => Array<{ toString(): string }>;
          getMeshPeers?: (t: string) => string[];
        } | undefined;
        const topics = [topic, CTRL_TOPIC, ...subscribedSpatialTopics];
        for (const t of topics) {
          for (const s of pubsub?.getSubscribers?.(t) ?? []) {
            const rid = canonicalPeerId(s.toString());
            if (rid && rid !== selfId && !bootstrapPeerIds.has(rid)) out.add(rid);
          }
          for (const s of pubsub?.getMeshPeers?.(t) ?? []) {
            const rid = canonicalPeerId(String(s));
            if (rid && rid !== selfId && !bootstrapPeerIds.has(rid)) out.add(rid);
          }
        }
        return [...out];
      } catch {
        return [];
      }
    },

    connEvidence() {
      // 120s diagnostic (#29953790): current-conns snapshot through
      // the pure summarizer, filtered to player peers (self +
      // bootstrappers excluded — same scope as
      // connectedPlayerPeerIds). `limits.seconds` is a LIVE getter
      // upstream, so every call re-reads the countdown. Never throws.
      try {
        if (!node || stopped) return [];
        const selfId = canonicalPeerId(node.peerId.toString());
        return summarizeConnEvidence(node.getConnections() as never).filter(
          (e) => e.peerId !== selfId && !bootstrapPeerIds.has(e.peerId),
        );
      } catch {
        return [];
      }
    },

    publish(msg) {
      if (!node) return;
      const pubsub = node.services.pubsub as unknown as {
        publish: (t: string, d: Uint8Array) => Promise<unknown> | void;
        subscribe?: (t: string) => void;
        unsubscribe?: (t: string) => void;
        getMeshPeers?: (t: string) => string[];
      } | undefined;
      void (async () => {
        try {
          // #29953746: raced at PUBLISH_HARD_DEADLINE_MS so a wedged
          // gossipsub publish cannot leak one never-settling promise
          // per 12 Hz tick for the node's life (silent half-dead).
          if (pubsub?.publish) {
            // Phase-1 routing: control kinds (greeter/peerIntro/
            // upgradeManifest) → CTRL_TOPIC; `bye` → plain topic;
            // spatial gameplay kinds → the publisher's shard topic
            // once GossipSub has grafted peers into that shard's mesh.
            // Until then use the plain topic so gameplay can flow during
            // cold start and while the player crosses shard boundaries.
            //
            // First-join one-way visibility fix: `state` switches
            // EXCLUSIVELY to the shard only via
            // shouldRouteExclusivelyToSpatialShard (every known player
            // direct-WebRTC + live-state confirmed) — the old
            // `shardMeshPeers > 0` gate let a veteran vanish from a
            // Kubo-relayed newcomer that had not grafted the shard yet.
            // Even after that switch, when the shard mesh covers fewer
            // peers than we know (a peer in a distant shard needs our
            // plain-topic position to find/spawn near us) we mirror
            // `state` on the plain topic at ≤0.5 Hz (beacon).
            let targetTopic = topic;
            let beaconTopic: string | null = null;
            if (msg.kind === 'greeter' || msg.kind === 'peerIntro' || msg.kind === 'upgradeManifest') {
              targetTopic = CTRL_TOPIC;
            } else if (msg.kind === 'bye') {
              targetTopic = topic;
            } else if (spatialPosition) {
              const pos = spatialPos();
              if (pos) {
                syncSpatialSubscriptions(pubsub);
                const shardTopic = spatialTopicFor(pos.x, pos.z, spatialShardWorld);
                const shardMeshPeers = pubsub?.getMeshPeers?.(shardTopic)?.length ?? 0;
                // Gate ALL spatial gameplay traffic (state AND fire/hit/entity/
                // wallDown/etc.) on `exclusiveShard`: if ANY known player is
                // still relayed via Kubo (e.g. mobile NAT, Tor, cold-start
                // newcomer) or not yet confirmed live-state, keep publishing on
                // the plain `topic` so they never miss entities, shots, hits,
                // or wall breaks.
                const exclusiveShard = shouldRouteExclusivelyToSpatialShard({
                  shardMeshPeers,
                  playerPeers: status.playerPeers,
                  directWebrtcPeers: currentDirectPeerIds().length,
                  liveStatePeers: status.liveStatePeers ?? 0,
                });
                if (exclusiveShard) {
                  targetTopic = shardTopic;
                  if (msg.kind === 'hit' || msg.kind === 'ram' || msg.kind === 'wallDown' || (msg.kind === 'entity' && (!msg.alive || msg.hp < msg.maxHp))) {
                    // Always mirror small critical combat/entity-damage/death
                    // events onto the plain topic so peers across shard
                    // boundaries or mid-graft never miss a hit or kill.
                    beaconTopic = topic;
                  } else if (shardMeshPeers < status.playerPeers) {
                    if (msg.kind === 'state') {
                      const nowMs = Date.now();
                      if (shouldSendTopicStateBeacon(lastTopicStateBeaconMs, nowMs)) {
                        lastTopicStateBeaconMs = nowMs;
                        beaconTopic = topic;
                      }
                    } else if (msg.kind === 'entity') {
                      beaconTopic = topic;
                    }
                  }
                }
              }
            }
            await withPublishDeadline(async () => { await pubsub.publish(targetTopic, encodeMessageBinary(msg)); });
            if (beaconTopic !== null) {
              await withPublishDeadline(async () => { await pubsub.publish(beaconTopic as string, encodeMessageBinary(msg)); });
            }
          }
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
  return client;
}
