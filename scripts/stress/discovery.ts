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
