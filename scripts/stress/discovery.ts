// S2 discovery-dial helpers (pure) — the generator's mesh-formation leg.
//
// Root cause of the s2-pubsub60-006 gate FAIL (39/60 joins, 0 bytes heard,
// every peer isolated): pubsubPeerDiscovery only EMITS `peer:discovery`
// events; js-libp2p never auto-dials them. The browser product dials
// discovered peers explicitly (netClient peer:discovery -> upgrade/dial),
// so browsers mesh — the Node generator cohort never dialled anyone, held
// zero non-relay connections, and gossipsub had no peers to graft (mesh=0,
// subscribers=0 at stop in the #29953770 diag). The fix is generator-only:
// dial a discovered peer's CIRCUIT addr through the staging relay (the
// bulk cohort stays WS+circuit — no node-datachannel WebRTC at volume).
//
// `dialAddrsFromDiscovery` is the pure filter: circuit addrs only (a
// direct /webrtc or /ws addr of a remote peer is unreachable from another
// machine/process and would just burn dial timeouts), never self, never
// the relay's own circuit addr (that dial lands on the relay itself).

/**
 * Lane-0 #29953777 (S2 1000-gate scaling): deterministic hash of a peer id
 * to [0,1) — FNV-1a over the string bytes. The worker's discovery-dial
 * scheduler uses it to pick a bounded, STABLE subset of discovered peers
 * to dial (see `shouldDialDiscovered`): same peer + same seed ⇒ same
 * decision on every machine, so a run is diffable/reproducible.
 */
export function peerHash01(peerId: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < peerId.length; i++) {
    h ^= peerId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 4294967296;
}

/**
 * Lane-0 #29953779 (S2 gate attempt #4): shard-aware dial policy for the
 * SPATIAL generator profile. The #29953778 runs failed on TWO generator
 * defects this policy + the density-scaled world (worker.ts
 * `spatialWorldSide`) fix together:
 *
 *  1. DENSITY MATH (measured, #29953778 post-mortem): the fixed 5x5-shard
 *     world puts 36% of ANY cohort in every neighbourhood, so a 300-peer
 *     spatial run demands ~108 publishers x 12Hz x 180B ~= 228KB/s/client
 *     downstream — over the 50KB/s gate BY CONSTRUCTION. The world must
 *     scale with cohort size (≈1 peer/shard) — that lives in worker.ts;
 *     this helper is the dial half.
 *  2. TOPIC-BLIND DIALS: `shouldDialDiscovered` dials by peer-id hash +
 *     connection floor, ignoring shards. In the spatial profile most of
 *     those dials land on peers sharing NO topic — pure CPU/relay churn
 *     that saturates workers before gameplay grafts converge (300-spatial:
 *     worker CPU 83-94%, lag p95 >1s, mesh never formed). The generator
 *     now learns peer positions from low-rate spatial beacons (worker.ts,
 *     generator-only stand-in for the product's state-triggered dials)
 *     and dials SHARD-AWARE:
 *       - known NEIGHBOUR (peer shard in my 3x3): dial until a healthy
 *         neighbourhood degree (24 conns) — these are the graft pool.
 *       - known NON-neighbour: dial ONLY below a tiny safety floor (4
 *         conns) — keeps a beacon-loss corner from sealing a peer off,
 *         without rebuilding the dial-everyone flood.
 *       - UNKNOWN position (beacon not yet heard): legacy hash+floor
 *         policy (`shouldDialDiscovered` semantics inlined) — mesh
 *         formation never waits on beacon arrival.
 *     Pure + exported for unit pins. `knownNeighbour===null` = unknown.
 *     Invalid numbers fail toward dialling (never toward isolation):
 *     NaN hash/conns read as "unknown, dial".
 */
export function spatialShouldDial(args: {
  knownNeighbour: boolean | null;
  currentConnections: number;
  peerHash01: number;
  keepFraction: number;
}): boolean {
  const conns = Number.isFinite(args.currentConnections) && args.currentConnections > 0 ? args.currentConnections : 0;
  if (args.knownNeighbour === true) return conns < 24;
  if (args.knownNeighbour === false) return conns < 4;
  const keep = Number.isFinite(args.keepFraction) && args.keepFraction > 0 ? Math.min(1, args.keepFraction) : 1;
  const h = Number.isFinite(args.peerHash01) ? args.peerHash01 : 0;
  return conns < 12 || h < keep;
}

/**
 * Lane-0 #29953783 (S2 attempt #8): UNKNOWN-position dial policy BEFORE
 * the shard start barrier opens. Attempts #6/#7 measured the cost of the
 * pre-barrier period under the legacy unknown policy (floor-12 + hash):
 * while the serial ramp was still acquiring later peers, every early peer
 * burned its discovery budget on unknown peers (~108 emits, 15.5 dial
 * attempts at ~25% success per peer at 120) and saturated its event loop
 * (CPU 85-90%, lag p95 0.6-2.8s => run INVALID generator-bound) BEFORE the
 * measured hold even began. The barrier (#29953782) makes deferral safe:
 * nothing is measured until it opens, and at open the full legacy policy
 * applies to everything deferred.
 *
 * Pre-barrier, an unknown peer is dialled ONLY as bootstrap ballast:
 * while this node holds fewer than PRE_BARRIER_UNKNOWN_MIN_CONNECTIONS
 * AND the peer ranks in the hash-kept subset. Expected unknown dials per
 * node ≈ minConns × (cohort above floor…) — in practice ≤2 handshakes
 * before beacons (which ride the relay-meshed discovery topic from 1Hz)
 * prove who the real neighbours are; beacon-proven neighbours use the
 * normal spatialShouldDial dial-until-24 leg pre-barrier too (they are
 * the graft pool — few of them, ~8 median at 300). Known NON-neighbours
 * are never dialled pre-barrier (their legacy floor-4 safety leg runs
 * post-barrier). Deferred candidates are re-evaluated at barrier open
 * (worker onOpen drain), never dropped. Pure + exported for unit pins.
 * Invalid hash reads 0 (dial, fail-open toward meshing — matches
 * spatialShouldDial); invalid keepFraction reads 1 (dial-all ballast).
 */
export const PRE_BARRIER_UNKNOWN_MIN_CONNECTIONS = 2;
export function shouldDialUnknownPreBarrier(args: {
  currentConnections: number;
  peerHash01: number;
  keepFraction: number;
}): boolean {
  const conns = Number.isFinite(args.currentConnections) && args.currentConnections > 0 ? args.currentConnections : 0;
  if (conns >= PRE_BARRIER_UNKNOWN_MIN_CONNECTIONS) return false;
  const keep = Number.isFinite(args.keepFraction) && args.keepFraction > 0 ? Math.min(1, args.keepFraction) : 1;
  const h = Number.isFinite(args.peerHash01) ? args.peerHash01 : 0;
  return h < keep;
}

/**
 * Lane-0 #29953780 (S2 gate attempt #5): fresh dial budget granted when a
 * spatial beacon first proves a peer is a shard NEIGHBOUR. The
 * #29953779 runs proved the two failure legs this fixes:
 *  (1) beacons rode ONLY the sender's shard topic — a peer hears a shard
 *      beacon only after the mesh it is supposed to guide already exists
 *      (beaconsLearned 0.4/peer at 120), so `spatialShouldDial` almost
 *      never saw knownNeighbour=true;
 *  (2) a peer's 5-attempt discovery-dial budget was typically spent on
 *      unknown/hash dials BEFORE any beacon could arrive, so even a
 *      learned neighbour often had no budget left to dial.
 * The worker now ALSO publishes beacons on the global discovery topic
 * (which meshes via the relay regardless of shard topology) and, on the
 * transition unknown/non-neighbour -> known neighbour, grants a small
 * fresh budget (`NEIGHBOUR_BEACON_DIAL_GRANT` attempts beyond the
 * per-peer cap) and immediately queue-dials that peer. Repeat beacons
 * from an already-known neighbour grant nothing (no inflation); the
 * transition unknown->neighbour grants exactly once per learning.
 * Pure + exported for unit pins. `previouslyKnownNeighbour===null`
 * means unknown (no beacon seen yet).
 */
/**
 * Lane-0 #29953785 (S2 gate attempt #10): the discovery-topic beacon
 * THROTTLE decision. The #29953784 profiler proved the hold-phase flood
 * rides DISCOVERY_TOPIC itself: 1460 discovery msgs/peer vs 119 gameplay
 * over a 40s hold (~37/s/peer: every subscriber's 1Hz beacon published on
 * the global topic + 10s pubsubPeerDiscovery rebroadcasts, all mesh-
 * forwarded). `beaconsLearnedMean ~118` showed the position table
 * saturates in the first seconds — later beacons carry NO new info, but
 * every receiver still pays gossipsub validation/forward CPU per copy.
 * Fix (generator-only, sender-side): drop the discovery-topic beacon far
 * below 1Hz once THIS peer's own table holds a floor fraction of the
 * cohort (mesh formed from this peer's seat). The shard-topic leg stays
 * 1Hz (cheap: only ~/.3x3 shard subscribers receive it, and the product
 * analogue — state on shard topics — needs it while the mesh forms).
 * A late joiner of a saturated-but-throttled cohort still learns
 * positions from the throttled 0.1Hz leg (one beacon per 10s per peer =
 * 12/s cohort-wide at 120, vs 120/s before) AND from pubsubPeerDiscovery
 * dial candidates (unchanged 10s interval) — discovery separation is
 * weakened in RATE, not removed. Pure + exported for unit pins. Invalid
 * inputs fail open toward publishing (mesh formation > flood cuts).
 */
export const BEACON_THROTTLE_MIN_TABLE = 16;
export const BEACON_THROTTLE_FRACTION = 0.6;
export const BEACON_THROTTLE_INTERVAL_MS = 10_000;
export function shouldThrottleDiscoveryBeacon(args: {
  tableSize: number;
  cohortSize: number;
}): boolean {
  const table = Number.isFinite(args.tableSize) && args.tableSize > 0 ? args.tableSize : 0;
  const cohort = Number.isFinite(args.cohortSize) && args.cohortSize > 0 ? Math.floor(args.cohortSize) : 0;
  if (cohort <= 0) return false;
  return table >= Math.max(BEACON_THROTTLE_MIN_TABLE, Math.ceil(cohort * BEACON_THROTTLE_FRACTION));
}

/**
 * Lane-0 #29953786 (S2 gate attempt #11): throttle the spatial profile's
 * `pubsubPeerDiscovery` rebroadcast the SAME way #29953785 throttled the
 * beacon leg. Attempt #10 halved the discovery bucket (1460→825/peer)
 * but left the upstream module's fixed 10s rebroadcast untouched — its
 * remainder is what still rides DISCOVERY_TOPIC after the table
 * saturates. Throttling BOTH legs on the identical saturation signal
 * (reuse `shouldThrottleDiscoveryBeacon`) attacks the residual 825
 * without a new threshold to tune: below saturation the leg stays at
 * the configured 10s interval, so a late joiner of an unsaturated
 * cohort sees zero behaviour change. Once saturated, the worker may
 * stretch this leg's effective interval to
 * `PUBDISC_THROTTLE_INTERVAL_MS` (30s) AND gate it on observed traffic
 * (see `shouldBroadcastPubDisc`): the upstream `_broadcast` skips only
 * when subscribers==0, so in a meshed cohort every tick is fanned out
 * to every subscriber for zero new information.
 * Receiver side (worker): discovery messages on DISCOVERY_TOPIC are
 * still processed identically — throttling is sender-side only, and a
 * throttled peer's candidates still arrive (≤1/30s/cohort-mate instead
 * of ≤1/10s) plus its 0.1Hz discovery beacon. Pure + exported for
 * unit pins; garbage table/cohort → false (fail open toward mesh
 * formation, same policy as the beacon throttle).
 */
export const PUBDISC_THROTTLE_INTERVAL_MS = 30_000;
export function shouldThrottlePubDisc(args: {
  tableSize: number;
  cohortSize: number;
}): boolean {
  return shouldThrottleDiscoveryBeacon(args);
}
/**
 * Lane-0 #29953786: `pubsubPeerDiscovery` should broadcast pubdisc info
 * now iff ALL of: (1) the beacon table is NOT yet saturated (below the
 * throttle floor the leg broadcasts at its configured interval — mesh
 * formation still needs candidate flow), (2) OR at least
 * `PUBDISC_THROTTLE_INTERVAL_MS` elapsed since the last broadcast.
 * When saturated AND inside the throttle window, skip (return false):
 * the cohort learned this peer from beacons/earlier broadcasts, and
 * the 30s trickle keeps late-joiner discovery alive. A saturated peer
 * whose last broadcast is ancient (clock skew, long idle setInterval
 * starvation) still broadcasts — fail-open toward discovery.
 * Pure + deterministic in its three inputs (no clock reads), so the
 * worker's `Date.now()` stays the only impure input at the call site.
 */
export function shouldBroadcastPubDisc(args: {
  tableSize: number;
  cohortSize: number;
  msSinceLastBroadcast: number;
}): boolean {
  if (!shouldThrottlePubDisc({ tableSize: args.tableSize, cohortSize: args.cohortSize })) return true;
  const elapsed = Number.isFinite(args.msSinceLastBroadcast) && args.msSinceLastBroadcast > 0
    ? args.msSinceLastBroadcast
    : 0;
  return elapsed >= PUBDISC_THROTTLE_INTERVAL_MS;
}

export const NEIGHBOUR_BEACON_DIAL_GRANT = 3;
export function neighbourDialGrantForBeacon(
  previouslyKnownNeighbour: boolean | null,
  nowNeighbour: boolean,
): number {
  if (nowNeighbour !== true) return 0;
  return previouslyKnownNeighbour === true ? 0 : NEIGHBOUR_BEACON_DIAL_GRANT;
}

/**
 * Lane-0 #29953777: should this worker dial a newly discovered peer?
 *
 * THE BUG this fixes (s2-spatial300, #29953776): the worker dialled EVERY
 * discovered peer. On the GLOBAL discovery topic every peer eventually
 * hears every other peer, so the cohort built O(n²) circuit connections
 * (300 peers ⇒ ~90k dials, most of them pure waste — gossipsub only needs
 * a bounded mesh degree, D=6/Dhi=12 in the product config). The relay
 * then carried ~90k hop handshakes and ran at 71-73% CPU with 31% of its
 * time in noise handshakes, and workers saturated dialling peers their
 * gossipsub mesh would PRUNE anyway. The 1000-client gate was
 * unreachable: n² hop negotiation, not the relay's reservation capacity.
 *
 * The fix mirrors what gossipsub itself does: keep total connections
 * bounded near Dout+D (~8-12). A peer is dialled when EITHER:
 *  - its deterministic hash ranks it in the `keepFraction` of THIS
 *    worker's view (stable subset ⇒ every pair that both rank each other
 *    dials once, no coordination needed), OR
 *  - we currently hold FEWER than `minConnections` peer conns (bootstrap:
 *    a fresh peer with 0 conns always dials candidates until it has a
 *    floor to graft onto — without this the hash cut could leave a late
 *    joiner with nobody to talk to).
 * The hash leg uses the peer's OWN hash (not pair-hashed): if A keeps B
 * (hash(B) < k) then B keeps A iff hash(A) < k — asymmetric is fine,
 * gossipsub grafts need only one side to dial. Redundant dials to an
 * already-connected peer are still filtered downstream (dialledIds).
 *
 * Pure + exported for unit pins. `keepFraction` ∈ (0,1]; invalid ⇒ 1
 * (dial-all legacy behaviour, only used by tests that pin the old path
 * explicitly). `currentConnections` invalid/negative ⇒ treated as 0
 * (bootstrap dial — fail-open toward meshing, never toward isolation).
 */
export function shouldDialDiscovered(args: {
  peerId: string;
  selfId: string;
  currentConnections: number;
  keepFraction: number;
  minConnections: number;
}): boolean {
  const { peerId, selfId } = args;
  if (!peerId || peerId === selfId) return false;
  const keep = Number.isFinite(args.keepFraction) && args.keepFraction > 0 ? Math.min(1, args.keepFraction) : 1;
  const conns = Number.isFinite(args.currentConnections) && args.currentConnections > 0 ? args.currentConnections : 0;
  const min = Number.isFinite(args.minConnections) && args.minConnections > 0 ? args.minConnections : 0;
  if (conns < min) return true;
  return peerHash01(peerId) < keep;
}

/** Extract the /p2p/<id> tail peer id from a multiaddr string, or ''. */
export function peerIdOfAddr(addr: string): string {
  const parts = addr.split('/p2p/');
  return parts.length > 1 ? parts[1].split('/')[0] : '';
}

/**
 * Circuit dial candidates for a discovered peer:
 * - only addrs containing `/p2p-circuit` (relay-mediated; the only leg a
 *   bulk Node worker can actually reach another worker on)
 * - excludes the peer's own id == selfId (our own broadcast echo)
 * - excludes addrs whose circuit endpoint IS the relay as the TARGET
 *   (the relay's own advertised circuit addr — dialling it reaches the
 *   relay, not a peer)
 * - excludes addrs routed via a DIFFERENT relay than the staging one
 *   (worker cohorts share exactly one staging relay by construction)
 * Deduped, order-preserved (first advertised circuit addr wins downstream).
 *
 * WIRE SHAPE (diag-proven, s2-diag-001): pubsubPeerDiscovery
 * broadcasts `addressManager.getAddresses()`, whose `/p2p/<self>`
 * encapsulation SKIPS circuit addrs (last component is `/p2p-circuit`,
 * not self) — so the wire addr ends `/p2p-circuit` with NO peer id.
 * The dial queue appends `/p2p/<peerId>` itself when dialling BY
 * PEER ID, so the worker seeds this bare addr into the peerstore and
 * dials the ID (dialling the bare multiaddr directly resolves to an
 * unknown peer — NoValidAddressesError; the `/p2p/<peer>/p2p-circuit`
 * mid-addr reconstruction also fails the queue's last-/p2p/ filter).
 * This filter therefore returns BARE relay circuit addrs (the seed);
 * the worker dials `node.dial(peerId)`.
 */
export function dialAddrsFromDiscovery(
  peerId: string,
  addrs: readonly string[],
  relayAddr: string,
  selfId: string,
): string[] {
  if (!peerId || peerId === selfId) return [];
  const relayId = peerIdOfAddr(relayAddr);
  const relayHost = relayAddr.split('/p2p/')[0];
  const out: string[] = [];
  for (const a of addrs) {
    if (!a.includes('/p2p-circuit')) continue;
    // The circuit endpoint is the /p2p/<relayId> right before
    // /p2p/<peerId>. A BARE relay addr `/ws/p2p/<relay>/p2p-circuit`
    // (the relay's own reservation listen, no trailing peer segment)
    // must never be dialled — it reaches the relay, not a peer.
    const tail = a.split('/p2p-circuit')[0];
    const endpoint = peerIdOfAddr(tail);
    if (!endpoint || endpoint !== relayId) continue;
    if (peerId === relayId) continue;
    if (relayHost && !a.startsWith(relayHost)) continue;
    // `tail` may end `/p2p/<peerId>` (complete circuit form): the
    // seed is the BARE relay circuit addr (strip the trailing peer
    // segment) — worker dials BY ID and the queue appends it.
    const stripped = tail.endsWith(`/p2p/${peerId}`) ? tail.slice(0, -(peerId.length + 5)) : tail;
    const bare = `${stripped}/p2p-circuit`;
    if (!out.includes(bare)) out.push(bare);
  }
  return out;
}
