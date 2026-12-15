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
