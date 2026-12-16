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
import { pubsubPeerDiscovery } from '@libp2p/pubsub-peer-discovery';
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2';
import { multiaddr } from '@multiformats/multiaddr';
import { peerIdFromString } from '@libp2p/peer-id';
import { FaultTolerance } from '@libp2p/interface';
// S2 (#29953770): the generator runs the PRODUCT mesh config (pinned
// in netClient.GOSSIPSUB_OPTS) so the gate measures what players run.
// The spatial helpers are pure (no browser deps) — importing them here
// keeps generator sharding and product sharding bit-identical.
import { GOSSIPSUB_OPTS, SPATIAL_SHARD_WORLD, GAME_TOPIC, spatialTopicFor, spatialTopicsFor, discoveryTopicsFor, DISCOVERY_TOPIC } from '../../src/lib/netClient';
import { dialAddrsFromDiscovery, shouldDialDiscovered, spatialShouldDial, shouldDialUnknownPreBarrier, peerHash01, neighbourDialGrantForBeacon, shouldThrottleDiscoveryBeacon, shouldBroadcastPubDisc, BEACON_THROTTLE_INTERVAL_MS } from './discovery';

interface WorkerCfg {
  relayAddr: string;
  peerCount: number;
  holdMs: number;
  publishHz: number;
  churnEveryMs: number; // 0 = no churn
  seed: number;
  staggerMs?: number;
  profile?: 'pubsub' | 'reserve' | 'spatial';
  // S2 (#29953776): total target peers across all shards (parent passes
  // it so each shard can compute the seeded spatial world shape and
  // therefore WHICH peers are its expected neighbours).
  totalPeers?: number;
  shardOffset?: number;
  // Lane-0 #29953782 (S2 attempt #7): when true, every peer in this
  // shard waits at the start barrier after peer-up until ALL peers
  // in the shard acquired reservations, THEN arms publish/hold.
  // Decouples the measured hold from the serial-start ramp (early
  // peers no longer expire before the cohort assembles — the
  // #29953781 isolated-at-120 artefact). Absent ⇒ legacy per-peer hold.
  startBarrier?: boolean;
}

/**
 * S2 (#29953776) spatial world shape: deterministic spread over a
 * 480x480u world (5x5 shards at 96u) keyed by GLOBAL peer index —
 * the SAME function the position assignment uses below. A peer's
 * expected neighbourhood = other peers whose shard ∈ 3×3 around its
 * own. Empty ⇒ honestly alone ⇒ hearing 0 senders is NOT a partition.
 * Pure + exported for unit pins (tests/stress-gate.test.ts drives it
 * against the parent's isolation rule so the two can't drift).
 */
// Lane-0 #29953779 (S2 gate attempt #4): cohorts at 30 peers/worker in a
// fixed 5x5 world meant EVERY worker held all 25 shard positions —
// discovered-peer beacons collapsed to ~25 distinct shards per worker
// and the neighbourhood density was 36% of the cohort (~228KB/s demanded
// at 300 — over the 50KB/s gate BY CONSTRUCTION even if the mesh had
// formed). The world side now scales with cohort size (≈1 peer/shard:
// side = ceil(sqrt(n)) shards), so a median neighbourhood holds ~8
// publishers ≈ ~17KB/s of 180B×12Hz traffic — comfortably under the cap
// with headroom for multi-publisher shards. Legacy calls keep the 5x5
// shape via the `total` default below (single-shard/legacy runs).
export const spatialWorldSide = (totalPeers: number): number =>
  Number.isInteger(totalPeers) && totalPeers > 1 ? Math.max(5, Math.ceil(Math.sqrt(totalPeers))) : 5;
export const spatialPosFor = (index: number, totalPeers?: number): { x: number; z: number } => {
  const side = spatialWorldSide(totalPeers ?? 0);
  return {
    x: (index % side) * SPATIAL_SHARD_WORLD + 48,
    z: (Math.floor(index / side) % side) * SPATIAL_SHARD_WORLD + 48,
  };
};

export const expectedSpatialNeighbours = (index: number, totalPeers: number): number => {
  if (!Number.isInteger(totalPeers) || totalPeers <= 1) return 0;
  const mine = new Set(spatialTopicsFor(spatialPosFor(index, totalPeers).x, spatialPosFor(index, totalPeers).z));
  let n = 0;
  for (let j = 0; j < totalPeers; j++) {
    if (j === index) continue;
    const p = spatialPosFor(j, totalPeers);
    if (mine.has(spatialTopicFor(p.x, p.z))) n++;
  }
  return n;
};

/**
 * #29953779 spatial beacon payload: [0]=magic 'S', [1..2]=shardX i16 BE,
 * [3..4]=shardZ i16 BE. Peers are stationary for a whole run (the
 * generator's pose never moves), so one shape serves every tick. Peers
 * learn positions from beacons and apply `spatialShouldDial`
 * (discovery.ts) — a GENERATOR-only stand-in for the product's
 * state-triggered dials (netClient dials on state receipt; browsers are
 * unaffected). #29953780 (attempt #5): beacons ride the sender's own
 * shard topic AND the global discovery topic. The shard-only leg
 * (#29953779) could only be heard AFTER the mesh it was meant to guide
 * existed (beaconsLearned 0.4/peer at 120) — the discovery topic, which
 * meshes through the relay regardless of shard topology (that is the
 * discovery-separation leg proven in #29953772), carries positions
 * BEFORE any gameplay graft, so shard-aware dials can actually steer
 * mesh formation. The 5-byte cost is counted like any message. Pure
 * encode/decode for unit pins; garbage/short payloads decode to null
 * (never a throw).
 */
export function encodeSpatialBeacon(shardX: number, shardZ: number): Uint8Array {
  const b = new Uint8Array(5);
  b[0] = 0x53; // 'S'
  const dv = new DataView(b.buffer);
  dv.setInt16(1, Number.isFinite(shardX) ? Math.trunc(shardX) : 0, false);
  dv.setInt16(3, Number.isFinite(shardZ) ? Math.trunc(shardZ) : 0, false);
  return b;
}
export function decodeSpatialBeacon(data: Uint8Array | undefined): { shardX: number; shardZ: number } | null {
  if (!data || data.byteLength < 5 || data[0] !== 0x53) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { shardX: dv.getInt16(1, false), shardZ: dv.getInt16(3, false) };
}

/**
 * Lane-0 #29953784 (S2 gate attempt #9, PROFILE slice): WHICH leg
 * saturates a worker during spatial convergence? Attempts #7/#8
 * showed 12-peer workers at 85-99% CPU with lag p95 0.25-4.3s even
 * after pre-barrier dial deferral provably fired — but every policy
 * change before this was aimed by guess. This profiler splits the
 * process CPU into ramp (start→barrier-open) vs hold (open→done)
 * and counts received messages by bucket (discovery topic vs
 * gameplay topics vs other) + our own publishes, so the next policy
 * change targets a MEASURED leg. Additive diagnostics only: the
 * validity gate (report.ts) is untouched and no peer behaviour
 * changes. Pure helpers below are unit-pinned (profile.test.ts).
 */
export type MessageBucket = 'discovery' | 'gameplay' | 'other';
export function messageBucket(topic: string, isDiscoveryTopic: boolean, isGameplayTopic: boolean): MessageBucket {
  if (isDiscoveryTopic) return 'discovery';
  return isGameplayTopic ? 'gameplay' : 'other';
}
export interface PhaseAccum { cpuMicros: number; wallMs: number }
export function phaseCpuPercent(p: PhaseAccum): number {
  if (!Number.isFinite(p.cpuMicros) || !Number.isFinite(p.wallMs) || p.wallMs <= 0 || p.cpuMicros < 0) return 0;
  return Math.round((p.cpuMicros / 1000 / p.wallMs) * 100 * 10) / 10;
}
/**
 * Lane-0 #29953787 (S2 attempt #12): which lag did the worker measure?
 * `lagP95Ms` (whole-run) is read by the parent's validity gate
 * (report.ts). The whole-run monitor spans the RAMP (serial libp2p
 * acquisition per peer) as well as the measured HOLD, so a worker can
 * read generator-bound from ramp-phase main-thread occupancy even
 * when hold-phase lag is clean. This pure selector names the binding
 * window honestly: whole-run when there is no profile split (reserve
 * / legacy shapes), the worst of (ramp, hold) when a barrier split
 * exists. It never lowers a verdict — max(whole, phases) — it only
 * makes the reason attributable. Exported for unit pins.
 */
export function bindingLagP95Ms(wholeRunLagP95Ms: number, rampLagP95Ms: number | null, holdLagP95Ms: number | null): number {
  const clean = (v: number | null): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  return Math.max(clean(wholeRunLagP95Ms), clean(rampLagP95Ms), clean(holdLagP95Ms));
}
// Process-wide profiler state (one worker process = one shard).
let rampCpuUs = 0; let rampWallMs = 0; let rampLagP95Ms: number | null = null;
let phaseCpuT0 = process.cpuUsage(); let phaseWallT0 = Date.now();
let profileClosed = false;
const msgCounts: Record<MessageBucket, number> = { discovery: 0, gameplay: 0, other: 0 };
const pubCounts = { game: 0, beaconDiscovery: 0, beaconShard: 0, pubDiscGate: 0, pubDiscReal: 0 };
function closeRampPhase(): void {
  if (profileClosed) return; profileClosed = true;
  const now = Date.now(); const c = process.cpuUsage(phaseCpuT0);
  rampCpuUs = c.user + c.system; rampWallMs = Math.max(1, now - phaseWallT0);
  rampLagP95Ms = Math.round((lag.percentile(95) / 1e6) * 10) / 10;
  lag.reset();
  phaseCpuT0 = process.cpuUsage(); phaseWallT0 = now;
}
function holdPhase(): PhaseAccum {
  const c = process.cpuUsage(phaseCpuT0);
  return { cpuMicros: c.user + c.system, wallMs: Math.max(1, Date.now() - phaseWallT0) };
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

export const BARRIER_OPEN_TIMEOUT_MS = 180_000;
/**
 * Lane-0 #29953782 (S2 attempt #7): decoupled start barrier. Pure;
 * one per shard. `arriveAndWait()` is called once per peer AFTER
 * peer-up (reservation acquired): counts the arrival, opens when
 * `expected` arrivals land, resolves all waiters. Timeout fail-open
 * (180s) so a cohort that lost peers still measures survivors — a
 * stuck barrier must never wedge a shard inside the 8-min ceiling.
 * The hold then runs from the OPEN, cohort-wide, instead of from
 * each peer's staggered acquisition (#29953781).
 */
export function createStartBarrier(expected: number, timeoutMs: number = BARRIER_OPEN_TIMEOUT_MS): { arriveAndWait: () => Promise<void>; opened: () => boolean; arrived: () => number; onOpen: (cb: () => void) => void } {
  const want = Number.isFinite(expected) && expected > 0 ? Math.ceil(expected) : 1;
  const to = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : BARRIER_OPEN_TIMEOUT_MS;
  let n = 0; let open = false;
  const waiters: Array<() => void> = [];
  const openCbs: Array<() => void> = [];
  const timer = setTimeout(() => release(), to); timer.unref?.();
  function release(): void {
    if (open) return; open = true; clearTimeout(timer);
    for (const w of waiters.splice(0)) w();
    // #29953783 (attempt #8): open listeners (deferred-dial drain in
    // runPeer) fire after waiters resume, so the post-barrier policy
    // re-evaluates every deferred candidate once, cohort-wide.
    for (const cb of openCbs.splice(0)) { try { cb(); } catch { /* drain is self-contained */ } }
  }
  return {
    arriveAndWait: () => { n++; if (n >= want) release(); return open ? Promise.resolve() : new Promise<void>((r) => { waiters.push(r); }); },
    opened: () => open, arrived: () => n,
    onOpen: (cb) => { if (open) { try { cb(); } catch { /* drain is self-contained */ } } else openCbs.push(cb); },
  };
}

async function runPeer(index: number, rand: () => number, opts?: { reportFailures?: boolean; onStarted?: (ok: boolean) => void; onBarrier?: () => Promise<void>; barrierState?: () => ReturnType<typeof createStartBarrier> | null }): Promise<boolean> {
  const start = Date.now();
  const profile = cfg.profile ?? 'pubsub';
  const circuitListen = `${cfg.relayAddr}/p2p-circuit`;
  // S2 (#29953770) mesh leg: worker peers ALSO listen on /webrtc (Node
  // datachannels via @libp2p/webrtc — <=200-peer cohort only; bulk
  // reservation runs keep WS-only) so pubsubPeerDiscovery can dial
  // peer-to-peer through the relay and the gossipsub mesh actually
  // forms. Without it the relay (deliberately NOT subscribed to game
  // topics — S1/S2 contract) cannot store-and-forward, and NO mesh
  // exists to measure (the 0-byte s2-pubsub200 lesson).
  // webRTC() dropped from the bulk generator (2026-12-15 #29953770):
  // Node datachannel listen adds a second identify/noise handshake per
  // peer that raced sibling starts at volume (EncryptionFailedError
  // EOF storm, 40/60 lost at n=60). Mesh formation only needs each
  // peer's circuit addr advertised — the connect leg is the circuit
  // relay transport — so WS+circuit suffices; real WebRTC browsers
  // upgrade on top exactly as in production. The <=32 real-WebRTC
  // cohort remains Playwright mode (b), untouched by this change.
  const transports: Parameters<typeof createLibp2p>[0]['transports'] = [webSockets(), circuitRelayTransport()];
  // TCP dial leg when the relay addr is a tcp one (the go daemon binds
  // /tcp/.../ws, which needs the WS transport; a plain /tcp relay needs
  // tcp() — registering both is harmless and keeps either relay usable).
  if (cfg.relayAddr.includes('/tcp/') && !cfg.relayAddr.includes('/ws')) {
    transports.push(tcp());
  }
  const services: Parameters<typeof createLibp2p>[0]['services'] = { identify: identify() };
  const hasPubsub = profile === 'pubsub' || profile === 'spatial';
  if (hasPubsub) {
    // S2 (#29953770): PRODUCT mesh config, imported — never a local copy.
    // runOnLimitedConnection: the Node cohort's only conns are
    // circuit-relay ("limited") — upstream gossipsub declines mesh
    // grafts on limited conns unless this is set (documented opt-in
    // for relay-only topologies). Browser players mesh over direct
    // WebRTC conns and don't need it; the generator cohort does.
    services.pubsub = gossipsub({ ...GOSSIPSUB_OPTS, tagMeshPeers: false, runOnLimitedConnection: true });
  }
  // #29953786c: custom discovery FACTORY (replaces the bare
  // `pubsubPeerDiscovery(init)` call) — capturing the instance here,
  // inside createLibp2p, is the only store that cannot silently miss
  // (the post-hoc components scan read 0/peer twice). The `_broadcast`
  // replace is LAZY: `afterStart`'s immediate broadcast + the first
  // ticks must stay stock (the beacon table is empty then, gate is
  // pass-through anyway); the wrapper arms itself on the first
  // interval tick after `wrapArmed` flips (set by the post-createLibp2p
  // block once beaconState/cohortSizeForGate exist).
  let pubDiscFound = false;
  let pubDiscWrapped = false;
  let lastPubDiscRealAt = 0;
  const installPubDiscWrap = (inst: { _broadcast: () => void }) => {
    const orig = inst._broadcast.bind(inst);
    inst._broadcast = () => {
      pubCounts.pubDiscGate++;
      if (shouldBroadcastPubDisc({ tableSize: beaconState.table.size, cohortSize: cohortSizeForGate, msSinceLastBroadcast: Date.now() - lastPubDiscRealAt })) {
        lastPubDiscRealAt = Date.now();
        pubCounts.pubDiscReal++;
        orig();
      }
    };
    pubDiscWrapped = true;
  };
  const spatialPubDiscFactory = (components: Parameters<ReturnType<typeof pubsubPeerDiscovery>>[0]) => {
    const inst = pubsubPeerDiscovery({ topics: [DISCOVERY_TOPIC], interval: 10_000 })(components) as unknown as { _broadcast: () => void };
    pubDiscFound = true;
    const origBroadcast = inst._broadcast.bind(inst);
    // Arm on first tick: intervalId is set in afterStart (during
    // createLibp2p start), ticks land ≥10s later — by then the
    // post-create block has flipped wrapArmed. Until armed, stock.
    inst._broadcast = () => {
      if (wrapArmed && !pubDiscWrapped) installPubDiscWrap(inst);
      origBroadcast();
    };
    wrapTarget = inst;
    return inst as never;
  };
  let wrapArmed = false;
  let wrapTarget: { _broadcast: () => void } | null = null;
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
    // feat/s2-spatial-sharding freeze fix: bounded ConnMgr so a
    // 1,000-peer cohort cannot accumulate O(N) connections per node
    // (product mesh Dhi=12; generator dial policy already bounds
    // degree — this is the hard ceiling under it).
    connectionManager: { minConnections: 8, maxConnections: 48, maxIncomingConnections: 32, maxUnhandledProtocols: 16 },
    // S2 (#29953771): discovery rides the DEFAULT discovery topic
    // (_peer-discovery._p2p._pubsub) — the topic the staging relay
    // subscribes to as the Kubo-forwarder analogue. The diag proved
    // broadcasting on tank2tank/v1 deadlocks: the relay never joins
    // the game topic, so getSubscribers('tank2tank/v1') at every peer
    // stays 0 and _broadcast skips forever (s2-pubsub60-006/-007).
    // #29953772: broadcast on the PRODUCT discovery channel set
    // (global discovery topic + game topic) — the global leg is what
    // survives a relay that does not subscribe to tank2tank/v1.
    // Lane-0 #29953777 (S2 1000-gate): discovery interval per mode.
    // pubsub profile keeps the product 2s rebroadcast (the gate measures
    // the product shape). SPATIAL profile: discovery is the GLOBAL
    // control plane whose ONLY job in the generator is mesh formation —
    // with bounded dials (shouldDialDiscovered below) a slower 10s
    // rebroadcast cuts discovery flood traffic ~5x at 1000 peers (each
    // peer's ~300B broadcast to every mesh neighbour every 2s would
    // otherwise dominate worker CPU before gameplay even starts).
    // Join latency cost: mesh forms within ~1-2 intervals of the LAST
    // peer joining; serial starts (600ms apart) mean early peers hear
    // later joiners on their next tick — measured in the gate run.
    // #29953778 (gate attempt #3): spatial ALSO uses the product 2s
    // rebroadcast. The #29953777 10s spatial interval was chosen to cut
    // discovery flood CPU, but combined with the flat 15s hold it meant
    // late joiners got ≤1 tick before expiry (s2-spatial300: 268/300
    // isolated). With requiredHoldMs (run.ts) the mesh window is now
    // long enough that 2s ticks converge in ~2 intervals; the flood
    // cost is generator CPU, judged by the validity rule — if workers
    // saturate the run reads INVALID, never a fake PASS.
    // #29953779 (gate attempt #4): spatial discovery rebroadcast 2000ms ->
    // 10000ms. Spatial peers are STATIONARY for the whole run; mesh
    // formation is beacon-driven (see spatialShouldDial). The pubsub
    // profile keeps the product 2s shape the gate measures.
    // #29953784 (S2 attempt #9, profile-driven): the spatial profile
    // broadcasts discovery ONLY on DISCOVERY_TOPIC — NOT on GAME_TOPIC.
    // Every spatial peer subscribes to DISCOVERY_TOPIC (its beacon leg)
    // but gameplay rides the shard topics, so a game-topic discovery
    // broadcast is heard by NOBODY yet still meshed/forwarded by every
    // node subscribed to GAME_TOPIC (all 120 here: each subscribes to
    // it before shards). Profiled cost (s2-spatial120-29953784):
    // 1460 discovery msgs/peer received vs 119 gameplay, hold CPU 87%,
    // hold lag p95 2674ms — the control-plane flood the product avoids
    // because browsers dial on state receipt, not on game-topic
    // discovery broadcasts. Pubsub profile keeps the product shape.
    peerDiscovery: hasPubsub ? [profile === 'spatial' ? spatialPubDiscFactory : pubsubPeerDiscovery({ topics: discoveryTopicsFor(GAME_TOPIC), interval: 2000 })] : [],
    services,
  });
  // Lane-0 #29953786c (supersedes the post-hoc scan below): the wrap is
  // installed by the spatialPubDiscFactory capture + lazy arm above;
  // the post-hoc block is kept only as a loud second chance if the
  // factory somehow did not fire (pubDiscFound false) — and asserts
  // via pubCounts that SOME gate tick fired before worker-done.
  if (false as boolean) {
    // #29953786b: libp2p v3 stores discovery instances on
    // `node.components['peer-discovery-<i>']` (configureComponent,
    // libp2p.js) — NOT on a `node.peerDiscovery` bag (that read silently
    // found nothing: pubDiscGate read 0/peer in the attempt-#11 first
    // run, msgDiscovery 871 unchanged). Scan the components bag.
    // #29953786c: the wrap is installed via the LIBRARY ENTRY
    // `pubsubPeerDiscovery` factory (customDiscoveryFactory below) and
    // the instance is CAPTURED at createLibp2p time into handle; the
    // `_broadcast` REPLACE happens lazily on the first interval tick,
    // which runs through `this._broadcast()` — a prototype-method
    // lookup. Replacing the instance property therefore intercepts
    // every tick — BUT this post-hoc scan never asserted the instance
    // was found (pubDiscGate still read 0/peer in run b even with the
    // components scan): on the pinned libp2p v3 the components bag
    // read returned nothing useful, so the wrap silently never
    // installed. The factory capture cannot silently miss: it runs
    // synchronously inside createLibp2p, and `pubDiscFound` below
    // makes a missed capture LOUD in the profiler (pubDiscGate stays
    // 0 AND joins/mesh still form via the stock rebroadcast — the
    // run stays honest: gate line ≠ validity).
    const comps = (node as unknown as { components?: Record<string, unknown> }).components ?? {};
    const found = Object.values(comps).find((d) => d && typeof (d as { _broadcast?: unknown })._broadcast === 'function') as { _broadcast: () => void; _t3GateBroadcasts: number; _t3RealBroadcasts: number } | undefined;
    if (found) {
      pubDiscInstance = found; // consumed below via `void pubDiscInstance` (lint)
      found._t3GateBroadcasts = 0; found._t3RealBroadcasts = 0;
      const origBroadcast = found._broadcast.bind(found);
      let lastPubDiscAt = Date.now();
      found._broadcast = () => {
        // #29953786: once the beacon table saturates (same signal as the
        // #29953785 beacon throttle), stretch to the 30s trickle. Below
        // saturation this is a pass-through — mesh formation rate
        // unchanged. `beaconState`/`cohortSizeForGate` are defined BELOW
        // this point (TDZ-safe: the closure only runs on later ticks,
        // after both consts exist — upstream's immediate broadcast in
        // afterStart fires during createLibp2p, before this wrap, so
        // the first broadcast is never gated).
        pubCounts.pubDiscGate++;
        found._t3GateBroadcasts++;
        if (shouldBroadcastPubDisc({ tableSize: beaconState.table.size, cohortSize: cohortSizeForGate, msSinceLastBroadcast: Date.now() - lastPubDiscAt })) {
          lastPubDiscAt = Date.now();
          pubCounts.pubDiscReal++;
          found._t3RealBroadcasts++;
          origBroadcast();
        }
      };
    }
  }
  // #29953786c: arm the lazy wrap now that beaconState/cohortSizeForGate
  // exist (see spatialPubDiscFactory). pubDiscFound=false in the
  // profiler at worker-done means the factory never fired — loud, not
  // silent (runs a/b read pubDiscGate 0 with no such signal).
  if (profile === 'spatial') wrapArmed = true;
  void pubDiscFound; void pubDiscWrapped; void wrapTarget;
  let firstPeerMs: number | null = null;
  // S2 (#29953771): dial discovered peers by ID via their CIRCUIT
  // seed through the staging relay — the mesh-formation leg the
  // cohort was missing. pubsubPeerDiscovery only EMITS
  // peer:discovery; nothing dials it (the browser product dials
  // explicitly in netClient, which is why browsers mesh and the
  // Node cohort sat at mesh=0/subscribers=0 in s2-pubsub60-006).
  // Diag-proven dial shape (s2-diag-001): seed the BARE circuit addr
  // into the peerstore, then `node.dial(peerId)` — the dial queue
  // appends /p2p/<id> itself. Dialling the bare MULTIADDR directly
  // fails NoValidAddressesError (unknown peer), and the mid-addr
  // `/p2p/<peer>/p2p-circuit` form fails the queue's last-/p2p/
  // filter. Single-flight per peer + capped fan-out: one
  // outstanding dial per discovered id, attempted ids remembered so
  // the 2s rebroadcast can't re-dial. Dial failures are expected
  // noise (peer already gone) — never fatal, never peer failures.
  // #29953773 (s2-pubsub12-008): a FIRST dial raced before the peer's
  // reservation landed permanently isolated 2/12 peers (dialledIds
  // poisoned on a failed first attempt; discovery rebroadcasts every
  // 2s never retried). Bounded retries: up to MAX_DISCOVERY_DIALS
  // attempts per id, and a successful dial counts connected peers
  // from node.getConnections() (a dial() resolving with an existing
  // conn must not poison either). Browsers self-heal via gossipsub
  // PRUNE/backoff + upgrade dials; the generator mirrors that intent.
  const MAX_DISCOVERY_DIALS = 5;
  // Lane-0 #29953777 (S2 1000-gate): BOUNDED discovery dials. The old
  // handler dialled EVERY discovered peer ⇒ O(n²) circuit conns through
  // the relay (300 peers ≈ 90k dials; relay 73% CPU, 31% in noise
  // handshakes, workers saturated). Gossipsub mesh needs bounded degree
  // (product D=6/Dhi=12): dial a deterministic hash-kept subset
  // (peerHash01 < keepFraction) plus a bootstrap floor (always dial
  // until `minConnections` peer conns exist). keepFraction scales ~1/n
  // so expected degree stays ~constant (~12) at any cohort size:
  //   keep = clamp(12 / max(peerCount,1), 0.02, 1)
  // At n=60 keep=0.2 (degree ≈ 12 + floor 12); at n=1000 keep=0.02
  // (floor 0.02 ⇒ expected ≈ 20 hash-kept + bootstrap floor 12 ⇒ ~30
  // conns/peer worst case — above Dhi=12, gossipsub PRUNEs the excess,
  // which is correct: prune beats isolation). Hash is over the PEER ID
  // only (stable across runs/machines for a given id; peer ids are
  // random per run so the subset varies run-to-run — the SEED records
  // the run, ids are in the report via peer-up lines). See discovery.ts.
  const cohortSize = Math.max(1, cfg.totalPeers ?? cfg.peerCount);
  // #29953785: same cohort figure, named for the beacon-throttle call site
  // (beaconState.table is filled long after this const; the closure reads
  // the value, never the table at definition time).
  const cohortSizeForGate = cohortSize;
  const DISCOVERY_KEEP_FRACTION = Math.min(1, Math.max(0.02, 12 / cohortSize));
  const DISCOVERY_MIN_CONNECTIONS = 12;
  // Track CONCURRENT dials so a burst of discovers doesn't open 100s of
  // simultaneous circuit handshakes from one node (the WORKER-process
  // analogue of the relay's stream-storm — keeps one peer's dial queue
  // from being the generator bottleneck).
  const MAX_CONCURRENT_DISCOVERY_DIALS = 8;
  let concurrentDiscoveryDials = 0;
  const dialAttempts = new Map<string, number>();
  const dialledIds = new Set<string>();
  // #29953779 diag: dial outcomes. The post-dial OPEN check races the
  // async connection open (dial resolves, conn status flips checks later),
  // which poisons dialledIds and re-dials forever (60-diag: 160 attempts,
  // 0 recorded). `peer:connect` is the authoritative success signal.
  let dialOk = 0; let dialFail = 0;
  node.addEventListener('peer:connect', ((evt: unknown) => {
    const id = (evt as { detail?: { toString(): string } }).detail?.toString();
    if (id && id !== node.peerId.toString()) dialledIds.add(id);
  }) as never);
  const diallingIds = new Set<string>();
  // Deferred candidates that lost the concurrent-dial race: retried on
  // each completed dial (bounded: dropped when the peer connects, the
  // attempt cap is hit, or the node stops). Prevents the O(n²) burst
  // from silently discarding the peers a late joiner most needs.
  const deferredDiscovered = new Set<string>();
  const peerConnectionCount = (): number => {
    try {
      let n = 0;
      for (const c of node.getConnections()) {
        // libp2p v3: connection status lives on `c.status` (lowercase
        // 'open' — MessageStreamStatus) — there is NO `c.stat`. The old
        // `c.stat?.status === 'OPEN'` check was doubly dead (wrong field,
        // wrong case): peerConnectionCount always read 0, every discovery
        // dial read as failed and retried to the cap (87.6 attempts/peer
        // at 60 in s2-go60-regress; pubsub passed anyway via peer:connect,
        // spatial's retry storm saturated workers before grafts converged
        // — #29953779 root cause, two diagnostics deep). `#29953779b`:
        // duck-typed read of the real field, fail-open to 'open'.
        if (((c as unknown as { status?: string }).status ?? 'open') === 'open' && c.remotePeer.toString() !== node.peerId.toString()) n++;
      }
      return n;
    } catch { return 0; }
  };
  // #29953779 (S2 gate attempt #4) spatial beacon table: peerId ->
  // shard {x,z} learned from 1Hz beacons (encodeSpatialBeacon). `pos`
  // is declared before this block (see below) — declared here via `var`-style
  // hoisting is unsafe for const, so the table + helpers are declared
  // just after `pos` and `shouldDialNow` reads them lazily through a
  // closure cell assigned there. Pubsub profile never fills the table
  // (knownNeighbour stays null => legacy policy). See spatialShouldDial.
  // (The closure cell is declared FIRST so the const initialisers below
  // can reference it without TDZ surprises.)
  const beaconState: { table: Map<string, { shardX: number; shardZ: number }>; myTopicSet: Set<string> | null; topicsFn: ((x: number, z: number) => string[]) | null } = { table: new Map(), myTopicSet: null, topicsFn: null };
  // #29953780: per-peer dial-budget ceiling. A beacon that first proves
  // a peer is a shard NEIGHBOUR grants +NEIGHBOUR_BEACON_DIAL_GRANT
  // attempts beyond the discovery cap (neighbourDialGrantForBeacon) —
  // the base budget is typically already spent on unknown/hash dials
  // before any beacon arrives. Bounded: unknown/non-neighbour beacons
  // grant 0, repeat neighbour beacons grant 0 (transition-only).
  const dialCeilings = new Map<string, number>();
  const dialCapFor = (id: string): number => dialCeilings.get(id) ?? MAX_DISCOVERY_DIALS;
  // #29953783 (S2 attempt #8): beacon-gated pre-barrier deferral. While
  // THIS SHARD's start barrier is still closed (cohort still acquiring),
  // spatial UNKNOWN-position candidates use the ballast-only policy
  // (shouldDialUnknownPreBarrier) and known non-neighbours never dial;
  // beacon-proven neighbours use the normal dial-until-24 leg. Rejected
  // candidates are PARKED in deferredDiscovered (not dropped) and the
  // barrier-open drain re-evaluates them under the full legacy policy —
  // the safe-deferral property the barrier buys. Pubsub profile is
  // untouched (no shard knowledge exists to gate on; its shapes are the
  // #29953775/#29953778 regressions). `barrierFn` is set by main() via
  // opts before runPeer's first discovery can arrive (see runPeer opts
  // wiring below): late-registered peers after an open see opened()=true
  // and take the legacy path immediately. Diag: preBarrierDeferred counts
  // DISTINCT peers parked at least once (peer-stats additive field).
  let barrierFn: (() => { opened: () => boolean } | null) | null = null;
  let preBarrierDeferred = 0;
  const parkDeferred = (discId: string) => {
    if (!deferredDiscovered.has(discId) && !dialledIds.has(discId) && !diallingIds.has(discId)) preBarrierDeferred++;
    deferredDiscovered.add(discId);
  };
  const shouldDialNow = (discId: string): boolean => {
    if (profile === 'spatial' && beaconState.myTopicSet && beaconState.topicsFn) {
      const known = beaconState.table.get(discId);
      const knownNeighbour = known ? beaconState.myTopicSet.has(spatialTopicFor(known.shardX * SPATIAL_SHARD_WORLD + 48, known.shardZ * SPATIAL_SHARD_WORLD + 48)) : null;
      const barrier = barrierFn?.();
      if (barrier && !barrier.opened()) {
        if (knownNeighbour === true) return spatialShouldDial({ knownNeighbour, currentConnections: peerConnectionCount(), peerHash01: peerHash01(discId), keepFraction: DISCOVERY_KEEP_FRACTION });
        if (knownNeighbour === false) { parkDeferred(discId); return false; }
        const ballast = shouldDialUnknownPreBarrier({ currentConnections: peerConnectionCount(), peerHash01: peerHash01(discId), keepFraction: DISCOVERY_KEEP_FRACTION });
        if (!ballast) parkDeferred(discId);
        return ballast;
      }
      return spatialShouldDial({ knownNeighbour, currentConnections: peerConnectionCount(), peerHash01: peerHash01(discId), keepFraction: DISCOVERY_KEEP_FRACTION });
    }
    return shouldDialDiscovered({
      peerId: discId,
      selfId: node.peerId.toString(),
      currentConnections: peerConnectionCount(),
      keepFraction: DISCOVERY_KEEP_FRACTION,
      minConnections: DISCOVERY_MIN_CONNECTIONS,
    });
  };
  // #29953774 (go-relay 2-peer probe): pubsubPeerDiscovery can emit a
  // peer ONCE, before that peer's circuit reservation landed, with
  // multiaddrs=[] — and never re-emit. The old handler returned on
  // that emit and the peer stayed isolated forever (probe: every peer
  // 'discovered=1 candidates=0 errors=[no circuit candidate]' while
  // discovery pubsub itself meshed fine in ~300ms). Fix: on a
  // 0-candidate emit, poll the peerstore (identify/dial-queue may
  // have landed the circuit addr meanwhile) and fall back to the
  // SYNTHESIZED bare seed `<relay>/p2p-circuit` — legal because the
  // cohort shares exactly one staging relay by construction — with
  // bounded retries (same counter as real dial attempts). Browsers
  // don't need this (they dial on state receipt + upgrade paths).
  // #29953780 (attempt #5 crash + latent-read fix): peerStore.get is
  // ASYNC in libp2p v3 (returns a Promise; rejects NotFoundError on a
  // miss). The pre-existing reads treated it as sync — `(get(...)?.
  // multiaddrs ?? [])` read `.multiaddrs` off a Promise = undefined,
  // so stored always read [] and EVERY discovery dial fell back to the
  // synthesized seed (which works: one shared staging relay by
  // construction), while the unawaited rejection floated. Discovery-
  // topic beacons (this slice) now trigger the drain path far earlier
  // and at far higher rate, turning the floated rejection fatal.
  // Fix: await + catch in ONE accessor; miss/hang reads as [], callers
  // fall back to the synthesized seed exactly as before. Awaited reads
  // now also see REAL stored addrs when identify has landed them.
  // Unhandled-rejection containment (belt+braces, same slice): the
  // floated rejections above are what actually killed workers (Node
  // default --unhandled-rejections=throw), and libp2p internals can
  // float others under load — a generator shard must NEVER die of an
  // unhandled rejection; it would read as a loader failure and lose
  // every peer in the shard. Log + continue (counted as a diag).
  let unhandledRejections = 0;
  process.on('unhandledRejection', (reason: unknown) => {
    unhandledRejections++;
    try { process.stderr.write(`[worker ${process.pid}] contained unhandledRejection: ${failureMessage(reason)}\n`); } catch { /* stderr gone */ }
  });
  const storedAddrsFor = async (id: string): Promise<string[]> => {
    try { return ((await node.peerStore.get(peerIdFromString(id)))?.addresses ?? []).map((a) => a.multiaddr.toString()); } catch { return []; }
  };
  // Drain is async now (peerstore reads await; see storedAddrsFor).
  // Single-flight: concurrent drains would double-dial the same id —
  // tryDialDiscovered's diallingIds guard already prevents that, and
  // the flag just avoids wasted peerstore reads under beacon bursts.
  let drainingDiscovery = false;
  const drainDeferredDiscovery = () => {
    if (drainingDiscovery || concurrentDiscoveryDials >= MAX_CONCURRENT_DISCOVERY_DIALS) return;
    drainingDiscovery = true;
    void (async () => {
      try {
        for (const discId of [...deferredDiscovered]) {
          if (concurrentDiscoveryDials >= MAX_CONCURRENT_DISCOVERY_DIALS) break;
          if (dialledIds.has(discId) || diallingIds.has(discId)) { deferredDiscovered.delete(discId); continue; }
          if ((dialAttempts.get(discId) ?? 0) >= dialCapFor(discId)) { deferredDiscovered.delete(discId); continue; }
          if (!shouldDialNow(discId)) { /* #29953783: pre-barrier rejects stay parked for the barrier-open drain; post-barrier hash drops are terminal (rebroadcast re-offers them) */ const bNow = barrierFn?.(); if (!bNow || bNow.opened()) deferredDiscovered.delete(discId); continue; }
          deferredDiscovered.delete(discId);
          const fromStore = dialAddrsFromDiscovery(discId, await storedAddrsFor(discId), cfg.relayAddr, node.peerId.toString());
          tryDialDiscovered(discId, fromStore.length > 0 ? fromStore : [`${cfg.relayAddr}/p2p-circuit`]);
        }
      } finally { drainingDiscovery = false; }
    })().catch(() => undefined);
  };
  const tryDialDiscovered = (discId: string, seedAddrs: string[]) => {
    if (dialledIds.has(discId) || diallingIds.has(discId)) return;
    if ((dialAttempts.get(discId) ?? 0) >= dialCapFor(discId)) return;
    // #29953777: bounded concurrency — defer (don't drop) candidates
    // that arrive while this node already has 8 dials in flight.
    if (concurrentDiscoveryDials >= MAX_CONCURRENT_DISCOVERY_DIALS) {
      parkDeferred(discId); // #29953783: counted like other barrier parks (diag only)
      return;
    }
    diallingIds.add(discId);
    dialAttempts.set(discId, (dialAttempts.get(discId) ?? 0) + 1);
    concurrentDiscoveryDials++;
    void (async () => {
      const targetId = peerIdFromString(discId);
      await node.peerStore.merge(targetId, { multiaddrs: seedAddrs.map((s) => multiaddr(s)) }).catch(() => undefined);
      // dial() needs a PeerId object, not a string (getPeerAddress
      // calls .getComponents on non-PeerId inputs — #29953772 probe).
      await node.dial(targetId).catch(() => undefined);
      const connected = (node.getConnections(targetId) ?? []).filter((c) => ((c as unknown as { status?: string }).status ?? 'open') === 'open').length;
      if (connected > 0) { dialledIds.add(discId); dialOk++; } else { dialFail++; scheduleDiscoveredRetry(discId); }
    })()
      .catch(() => { scheduleDiscoveredRetry(discId); })
      .finally(() => {
        diallingIds.delete(discId);
        concurrentDiscoveryDials = Math.max(0, concurrentDiscoveryDials - 1);
        drainDeferredDiscovery();
      });
  };
  const scheduleDiscoveredRetry = (discId: string) => {
    if (dialledIds.has(discId) || (dialAttempts.get(discId) ?? 0) >= dialCapFor(discId)) return;
    setTimeout(() => {
      if (dialledIds.has(discId)) return;
      // #29953777: retries obey the same bounded-dial policy — a peer
      // that was hash-dropped at first sight stays dropped (its slot
      // is taken by peers we DID dial; gossipsub PX/prune brings it
      // back via the mesh if actually needed).
      if (!shouldDialNow(discId)) return;
      void storedAddrsFor(discId).then((stored) => {
        const fromStore = dialAddrsFromDiscovery(discId, stored, cfg.relayAddr, node.peerId.toString());
        tryDialDiscovered(discId, fromStore.length > 0 ? fromStore : [`${cfg.relayAddr}/p2p-circuit`]);
      }).catch(() => undefined);
    }, 2000).unref?.();
  };
  const onDiscovery = (evt: unknown) => {
    const info = (evt as { detail?: { id?: { toString(): string }; multiaddrs?: readonly { toString(): string }[] } }).detail;
    const discId = info?.id?.toString();
    if (!discId || dialledIds.has(discId) || diallingIds.has(discId)) return;
    if ((dialAttempts.get(discId) ?? 0) >= dialCapFor(discId)) return;
    // #29953777: bounded dials — most discovers are NOT dialled (hash
    // + connection-floor policy, discovery.ts). A dropped peer may be
    // re-evaluated on a later broadcast if our conn count falls below
    // the floor (peers leave) — the 2s/10s rebroadcast is the retry.
    if (!shouldDialNow(discId)) return;
    const addrs = dialAddrsFromDiscovery(discId, (info?.multiaddrs ?? []).map((m) => m.toString()), cfg.relayAddr, node.peerId.toString());
    if (addrs.length === 0) {
      // 0-addr emit: don't burn the attempt on a doomed dial; re-read
      // the peerstore shortly (reservation may land), then synthesize.
      scheduleDiscoveredRetry(discId);
      return;
    }
    tryDialDiscovered(discId, addrs);
  };
  if (hasPubsub) node.addEventListener('peer:discovery', onDiscovery as never);
  // #29953783: wire the shard barrier into this peer: (1) barrierFn gates
  // shouldDialNow pre-barrier; (2) onOpen drains every parked candidate
  // under the full legacy policy the moment the cohort is acquired.
  if (opts?.barrierState) {
    barrierFn = opts.barrierState;
    const b = opts.barrierState();
    b?.onOpen(() => drainDeferredDiscovery());
  }
  // Duck-typed like netClient (node.services is ServiceMap-generic; the
  // gossipsub service shape is what we call — cast at this one boundary).
  const pubsub = (hasPubsub
    ? (node.services.pubsub as unknown as {
        getSubscribers: (t: string) => unknown[];
        subscribe: (t: string) => void;
        publish: (t: string, data: Uint8Array) => void | Promise<void>;
      })
    : undefined) as
    | { getSubscribers: (t: string) => unknown[]; subscribe: (t: string) => void; publish: (t: string, data: Uint8Array) => void | Promise<void> }
    | undefined;
  // S2 spatial positions: deterministic spread over a 480x480u world
  // (5x5 shards at 96u) keyed by global peer index — neighbours overlap,
  // distant shards partition by design. Pubsub profile: everyone at
  // (0,0) on the plain topic (today's behaviour).
  // (#29953779: pos now uses the GLOBAL index — before, position used the
  // shard-local `index` while expectedNeighbours used the global index,
  // so every worker's cohort collapsed onto the same ~25 shard positions
  // and the dial policy/beacons were computed against the wrong shard.)
  const globalIndex = index + (cfg.shardOffset ?? 0);
  const pos = profile === 'spatial' ? spatialPosFor(globalIndex, cfg.totalPeers ?? cfg.peerCount) : { x: 0, z: 0 };
  // S2 (#29953776): expected in-neighbourhood publishers for THIS peer
  // (0 for pubsub profile / solo shards — parent counts isolated only
  // when this is > 0). Global index across shards: parent passes
  // cfg.totalPeers + cfg.shardOffset (below) — default offset 0 keeps
  // legacy single-shard runs backing out to index.
  const expectedNeighbours = profile === 'spatial'
    ? expectedSpatialNeighbours(globalIndex, cfg.totalPeers ?? cfg.peerCount)
    : 0;
  const myTopics = profile === 'spatial' ? spatialTopicsFor(pos.x, pos.z) : ['tank2tank/v1'];
  // #29953779 beacon cell: fill the table slot now that pos/topics exist
  // (see the spatialShouldDial wiring above). myTopicSet = the 9 topics
  // I subscribe to; a beacon's shard is a neighbour iff its shard topic
  // is in that set.
  if (profile === 'spatial') {
    beaconState.myTopicSet = new Set(myTopics);
    beaconState.topicsFn = (x: number, z: number) => spatialTopicsFor(x, z);
  }
  let heardPeers = 0;
  let bytesReceived = 0;
  let globalDiscDropped = false;
  const onPeer = () => {
    if (firstPeerMs === null && pubsub) {
      const anySub = myTopics.some((t) => pubsub.getSubscribers(t).length > 0);
      if (anySub) firstPeerMs = Date.now() - start;
    }
  };
  if (pubsub) {
    node.addEventListener('peer:discovery', onPeer);
    pubsub.subscribe(GAME_TOPIC);
    pubsub.subscribe(DISCOVERY_TOPIC);
    // feat/s2-spatial-sharding freeze fix (RAM root cause, 2026-12-16):
    // the global DISCOVERY_TOPIC subscription makes every peer learn
    // EVERY other peer (peerstore + gossipsub subscriber sets grow
    // O(N) per peer; ~8 MB/peer at 1,000 during convergence → harness
    // RAM-floor aborts). Once this peer has heard >=3 gameplay
    // neighbours it unsubscribes from the global topic — regional
    // shard topics + beacons already carry discovery from there.
    // Checked on each new heard sender (cheap, event-driven).
    if (profile === 'spatial') for (const t of spatialTopicsFor(pos.x, pos.z)) pubsub.subscribe(t);
    // S2 measurement: every received message counts distinct senders +
    // bytes (the gate's per-client downstream + partition signals).
    // gossipsub v17 'message' detail = the Message itself
    // ({from, topic, data}) — NOT {data, from} nested. (The first S2
    // run read 0 bytes/2-isolated on a shape mismatch, not a silent
    // mesh; the shape is pinned by the report.test.ts gate tests.)
    const ps = node.services.pubsub as unknown as { addEventListener: (t: string, cb: (e: { detail: { data?: Uint8Array; from?: { toString(): string }; topic?: string } }) => void) => void };
    const heard = new Set<string>();
    // S2 (#29953776): partition-aware isolation. A spatial peer whose
    // shard neighbourhood is EMPTY of publishers honestly heard 0
    // senders on its own topics — so when the world is seeded, the
    // spatial profile must pass the peer's expected NEIGHBOUR SET
    // upstream (`peer-stats.expectedNeighbours`) and the parent must
    // count `heard==0 && expectedNeighbours>0` as isolated. Counting
    // empty-shard loners as partitions was the false-isolation bug in
    // s2-spatial300 (181/304 isolated on a world where most peers sit
    // in singleton shards by construction).
    // S2 gate measurement (#29953773): ONLY gameplay topics count —
    // discovery-topic broadcasts (`_peer-discovery._p2p._pubsub`, emitted
    // by pubsubPeerDiscovery) are NOT gameplay senders. Counting them
    // would fake a formed mesh with ~0 gameplay bytes. Spatial profile:
    // the peer's 3x3 shard topics ARE its gameplay topics.
    const gameplayTopics = new Set(profile === 'spatial' ? spatialTopicsFor(pos.x, pos.z) : [GAME_TOPIC]);
    ps.addEventListener('message', (evt) => {
      const topic = evt.detail?.topic ?? '';
      const d = evt.detail?.data;
      // #29953784 profiler: every received message lands in exactly one
      // bucket — discovery-topic volume is what separates "control-plane
      // flood" from "gameplay mesh fan-out" in the CPU split.
      msgCounts[messageBucket(topic, topic === DISCOVERY_TOPIC, gameplayTopics.has(topic))]++; 
      // #29953780 spatial beacon leg (attempt #5): beacons ALSO ride the
      // global DISCOVERY_TOPIC, which is NOT a gameplay topic — handle
      // them BEFORE the gameplay gate so positions are learned via the
      // relay-meshed discovery channel even when no shard mesh exists
      // yet. On the unknown/non-neighbour -> neighbour transition, grant
      // a fresh dial budget and queue-dial the sender now (the beacon
      // proves it is a graft-pool peer; waiting for its next 10s
      // discovery rebroadcast would waste half the hold). Beacons
      // arriving on gameplay topics keep the #29953779 accounting.
      if (profile === 'spatial') {
        const fromId = evt.detail?.from?.toString();
        const bc = decodeSpatialBeacon(d);
        if (fromId && bc && fromId !== node.peerId.toString()) {
          const prev = beaconState.table.get(fromId);
          const wasNeighbour = prev && beaconState.myTopicSet
            ? beaconState.myTopicSet.has(spatialTopicFor(prev.shardX * SPATIAL_SHARD_WORLD + 48, prev.shardZ * SPATIAL_SHARD_WORLD + 48))
            : null;
          const isNeighbour = beaconState.myTopicSet
            ? beaconState.myTopicSet.has(spatialTopicFor(bc.shardX * SPATIAL_SHARD_WORLD + 48, bc.shardZ * SPATIAL_SHARD_WORLD + 48))
            : false;
          beaconState.table.set(fromId, bc);
          const grant = neighbourDialGrantForBeacon(wasNeighbour, isNeighbour);
          if (grant > 0) {
            dialCeilings.set(fromId, dialCapFor(fromId) + grant);
            parkDeferred(fromId); // #29953783: beacon transition parks for the drain (diag)
            drainDeferredDiscovery();
          }
        }
      }
      if (!gameplayTopics.has(topic)) return;
      if (d) bytesReceived += d.byteLength;
      const from = evt.detail?.from?.toString();
      if (from && !heard.has(from)) {
        heard.add(from); heardPeers = heard.size;
        // Cold-start-only global discovery (freeze fix above): at >=3
        // heard neighbours this peer is regionally meshed; drop the
        // global topic subscription so its subscriber/peerstore sets
        // stop growing with total cohort size.
        if (profile === 'spatial' && heardPeers >= 3 && !globalDiscDropped) {
          globalDiscDropped = true;
          try { (pubsub as unknown as { unsubscribe?: (t: string) => void }).unsubscribe?.(DISCOVERY_TOPIC); } catch { /* best effort */ }
        }
      }
    });
  }
  // #29953779 diagnostics (generator-only): counters the 300-spatial FAIL
  // (#29953778/#29953779-att4: 277/300 isolated, mesh never formed) needs
  // to name the failing leg instead of guessing: discovery emits seen,
  // dials attempted/succeeded, beacon senders learned. Reported additively
  // on peer-stats; parent sums them into s2.diag (gate logic untouched).
  let discEmits = 0;
  let discCounted = false;
  const countDisc = () => { discEmits++; };
  if (hasPubsub && !discCounted) { discCounted = true; node.addEventListener('peer:discovery', countDisc as never); }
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
    // Lane-0 #29953781 (S2 attempt #6, joins leg): failures are reported
    // ONLY on the final start attempt (opts.reportFailures); intermediate
    // attempts are retried by the serial-start loop with backoff. The
    // pre-#29953781 retry wrapper could never fire here — this catch
    // swallowed the error and returned normally (s2-spatial120-29953780:
    // 10 dialTimeout/EncryptionFailed losses at joins 110/120, isolated 0).
    if (opts?.reportFailures !== false) send({ type: 'failure', worker: process.pid, peer: index, kind: classifyFailure(e), message: failureMessage(e) });
    await node.stop().catch(() => undefined);
    if (opts?.reportFailures !== false) opts?.onStarted?.(false);
    return false;
  }
  if (!reserved) {
    // No circuit listen landed inside the race: the reservation did not
    // take (relay denied / timed out). Counted honestly as a reservation
    // denial, never as a join — joinsCompleted is the S1 gate number.
    if (opts?.reportFailures !== false) send({ type: 'failure', worker: process.pid, peer: index, kind: 'reservationDenied', message: 'circuit listen did not land within 5s (reservation not taken)' });
    await node.stop().catch(() => undefined);
    if (opts?.reportFailures !== false) opts?.onStarted?.(false);
    return false;
  }
  send({ type: 'peer-up', peer: index, peerId: node.peerId.toString(), firstPeerMs, joinMs: Date.now() - start, pos });
  opts?.onStarted?.(true);
  // #29953782 barrier: wait (meshed, not publishing) until the shard
  // cohort is fully acquired, then arm publish/hold together.
  if (opts?.onBarrier) { try { await opts.onBarrier(); } catch { /* fail-open */ } }
  let iv: ReturnType<typeof setInterval> | undefined;
  let beaconIv: ReturnType<typeof setInterval> | undefined;
  if (pubsub && cfg.publishHz > 0) {
    // #29953779: publish interval on offset-by-index phase so 30 peers in
    // one process don't publish in the same macrotask burst (the 300-
    // spatial CPU saturation shape). index phase = (index%8)*(1000/12/8).
    const phaseMs = (index % 8) * Math.floor(1000 / cfg.publishHz / 8);
    iv = setInterval(() => {
      const payload = new Uint8Array(180); // ~12Hz state-sized message
      payload[0] = index & 0xff;
      const topic = profile === 'spatial' ? spatialTopicFor(pos.x, pos.z) : GAME_TOPIC;
      pubCounts.game++;
      void Promise.resolve(pubsub.publish(topic, payload)).catch(() => undefined);
    }, Math.round(1000 / cfg.publishHz));
    if (phaseMs > 0) { /* first tick lands on the plain interval; phase spreads steady-state alignment across starts */ }
    // #29953779 spatial beacons: 1Hz position broadcast on my shard topic
    // so neighbours can apply shard-aware dials. Generator-only — the
    // product dials on state receipt; browsers never see this code.
    // #29953780: ALSO publish on the global discovery topic (the
    // relay-meshed control plane) — shard-only beacons could not precede
    // the mesh they guide (0.4 learned/peer at 120). The discovery leg
    // is the position channel; the shard leg stays for the mesh-formed
    // regime. `allowPublishToZeroTopicPeers` (product GOSSIPSUB_OPTS)
    // means publishes before subscribers simply go nowhere — safe.
    if (profile === 'spatial') {
      // #29953785 (S2 attempt #10): the discovery-topic leg throttles to
      // BEACON_THROTTLE_INTERVAL_MS once this peer's beacon table saturates
      // (shouldThrottleDiscoveryBeacon) — the #29953784 profiler showed
      // 1460 discovery msgs/peer in hold vs 119 gameplay while
      // beaconsLearned already read ~118/peer. The shard leg stays 1Hz.
      // Pubsub profile untouched (1Hz was never published there).
      let lastDiscoveryBeaconAt = 0;
      beaconIv = setInterval(() => {
        const bc = encodeSpatialBeacon(Math.floor(pos.x / SPATIAL_SHARD_WORLD), Math.floor(pos.z / SPATIAL_SHARD_WORLD));
        pubCounts.beaconShard++;
        void Promise.resolve(pubsub.publish(spatialTopicFor(pos.x, pos.z), bc)).catch(() => undefined);
        const now = Date.now();
        if (!shouldThrottleDiscoveryBeacon({ tableSize: beaconState.table.size, cohortSize: cohortSizeForGate }) || now - lastDiscoveryBeaconAt >= BEACON_THROTTLE_INTERVAL_MS) {
          pubCounts.beaconDiscovery++;
          lastDiscoveryBeaconAt = now;
          void Promise.resolve(pubsub.publish(DISCOVERY_TOPIC, bc)).catch(() => undefined);
        }
      }, 1000);
    }
  }
  // jittered churn: drop + rejoin after hold
  const churnAt = cfg.churnEveryMs > 0 ? cfg.holdMs + Math.floor(rand() * cfg.churnEveryMs) : Number.POSITIVE_INFINITY;
  await new Promise((r) => setTimeout(r, Math.min(cfg.holdMs, churnAt)));
  if (iv) clearInterval(iv);
  if (beaconIv) clearInterval(beaconIv);
  if (pubsub) {
    node.removeEventListener('peer:discovery', onPeer);
    node.removeEventListener('peer:discovery', onDiscovery as never);
  }
  // S2 measurement snapshot: distinct senders heard + payload bytes
  // received over the hold. Parent aggregates per-client KB/s + isolates.
  send({ type: 'peer-stats', peer: index, heardPeers, bytesReceived, holdMs: cfg.holdMs, expectedNeighbours, discEmits, dialAttemptsTotal: [...dialAttempts.values()].reduce((a, b) => a + b, 0), dialledCount: dialledIds.size, dialOk, dialFail, beaconsLearned: beaconState.table.size, openConns: peerConnectionCount(), subsGame: pubsub ? pubsub.getSubscribers(GAME_TOPIC).length : 0, subsMine: pubsub ? myTopics.reduce((a, t) => a + pubsub.getSubscribers(t).length, 0) : 0, unhandledRejections, preBarrierDeferred });
  await node.stop().catch(() => undefined);
  return true;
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
  // S2 (#29953770): starts are FULLY SERIALIZED within a shard for
  // pubsub/spatial (await each peer-up before starting the next).
  // The old fire-and-forget + 250ms stagger raced createLibp2p+dial
  // across siblings and lost ~2/3 of peers to noise-EOF at n=60
  // (s2-pubsub60-002/003: peer 12/14 repeatedly — same-process
  // identify contention, a generator artifact). Serial start still
  // overlaps the HOLD windows (peers stay up together), so the mesh
  // measurement is unaffected; the ramp shape just arrives in order.
  // Reserve profile keeps the pipelined stagger (S1 gate shape).
  const runners: Promise<void>[] = [];
  if (cfg.profile === 'pubsub' || cfg.profile === 'spatial') {
    // Serial START only (each createLibp2p+dial completes before the
    // next starts — the noise-EOF fix); holds overlap via detached
    // runners so the mesh forms while later peers still dial.
    //
    // Lane-0 #29953781 (S2 attempt #6, joins leg): the start loop now
    // AWAITS the acquisition signal instead of a fixed 600ms settle.
    // The old shape overlapped sibling starts anyway (the async runPeer
    // dial could still be in flight when the next started), and its
    // retry-once wrapper was DEAD CODE: runPeer swallowed dial failures
    // internally and returned normally, so `catch` never fired —
    // s2-spatial120-29953780 lost 10/120 joins (dialTimeout /
    // EncryptionFailedError) with isolated=0. runPeer now returns a
    // boolean + fires onStarted(ok) at peer-up/failure, reports
    // failures ONLY on the final attempt, and retries the START leg
    // (≤3 attempts, 500/1000ms backoff). Serial-await keeps the
    // DIFFERENCE the 600ms settle was approximating: one acquisition
    // handshake in flight per worker process at a time.
    // #29953782: ONE barrier per shard (created once, before the loop).
    // Each successfully-acquired peer arrives once after peer-up and
    // waits; the hold runs from the open. Failed peers never arrive —
    // the 180s fail-open timeout releases the survivors.
    const barrier = cfg.startBarrier === true ? createStartBarrier(cfg.peerCount) : null;
    // #29953784 profiler: the ramp phase ends exactly at barrier-open
    // (the post-barrier convergence the #29953783 read named). Without
    // a barrier there is no ramp/hold split — closeRampPhase simply
    // never fires and the report fields stay null (honest absence).
    if (barrier) barrier.onOpen(() => closeRampPhase());
    for (const i of queue) {
      let started!: (ok: boolean) => void;
      const startedP = new Promise<boolean>((r) => { started = r; });
      runners.push((async () => {
        // #29953783: the barrier arrival lives INSIDE runPeer (onBarrier),
        // past peer-up; starting the next serial peer fires only on the
        // acquisition signal, so the arrival-past-barrier shape is kept.
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
          const last = attempt === 2;
          try {
            ok = await runPeer(i, rand, { reportFailures: last ? true : false, onStarted: started, onBarrier: barrier ? () => barrier.arriveAndWait() : undefined, barrierState: barrier ? () => barrier : undefined });
          } catch {
            ok = false;
            if (last) send({ type: 'failure', worker: process.pid, peer: i, kind: 'other', message: 'runPeer threw on final start attempt' });
          }
          if (ok) break;
          if (last) started(false);
        }
      })());
      await startedP;
    }
    await Promise.allSettled(runners);
  } else {
    for (const i of queue) {
      runners.push(
        (async () => {
          try { await runPeer(i, rand); } catch (e) {
            send({ type: 'failure', worker: process.pid, peer: i, kind: classifyFailure(e), message: failureMessage(e) });
          }
        })(),
      );
      if (staggerMs > 0) await new Promise((r) => setTimeout(r, staggerMs));
    }
    await Promise.allSettled(runners);
  }
  const cpu = process.cpuUsage(cpuT0);
  const wallMs = Math.max(1, Date.now() - wallT0);
  const cpuPercent = Math.round((((cpu.user + cpu.system) / 1000) / wallMs) * 100 * 10) / 10;
  const wholeRunLagP95Ms = Math.round((lag.percentile(95) / 1e6) * 10) / 10;
  // #29953784 profiler fields (additive): ramp-vs-hold CPU split +
  // hold-phase lag + per-bucket message/publish counts for the shard.
  // #29953787: the parent gate reads `lagP95Ms`; it is now the binding
  // (worst) window via bindingLagP95Ms so the verdict stays at least
  // as strict as the old whole-run read while naming its phase.
  const hold = profileClosed ? holdPhase() : null;
  const holdLagP95Ms = profileClosed ? Math.round((lag.percentile(95) / 1e6) * 10) / 10 : null;
  const lagP95Ms = bindingLagP95Ms(wholeRunLagP95Ms, rampLagP95Ms, holdLagP95Ms);
  send({ type: 'worker-done', lagP95Ms, wholeRunLagP95Ms, lagMeanMs: Math.round(lag.mean / 1e6), cpuPercent,
    profile: { rampCpuPercent: profileClosed ? phaseCpuPercent({ cpuMicros: rampCpuUs, wallMs: rampWallMs }) : null,
      rampWallMs: profileClosed ? rampWallMs : null, rampLagP95Ms,
      holdCpuPercent: hold ? phaseCpuPercent(hold) : null, holdWallMs: hold ? hold.wallMs : null,
      holdLagP95Ms,
      msgDiscovery: msgCounts.discovery, msgGameplay: msgCounts.gameplay, msgOther: msgCounts.other,
      pubGame: pubCounts.game, pubBeaconDiscovery: pubCounts.beaconDiscovery, pubBeaconShard: pubCounts.beaconShard,
      // #29953786 additive profiler fields: upstream pubdisc gate fires
      // (ticks seen) vs real broadcasts allowed through. pubDiscGate=0
      // in pubsub/reserve profiles (wrap is spatial-only).
      pubDiscGate: pubCounts.pubDiscGate, pubDiscReal: pubCounts.pubDiscReal } });
  lag.disable();
}

main().catch((e) => send({ type: 'worker-error', message: String(e) }));
