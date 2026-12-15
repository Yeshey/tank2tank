// JOINING DIAGNOSTICS DATA (human 2026-12-15 ~16:35 CET, Lane 0
// #29953767): surface everything the joining screen shows from
// EXISTING signals only — per-bootstrap connect states (skyloft +
// publics), reservation/hop evidence, topic peer counts,
// direct-WebRTC upgrade count, Helia CID + blocks/bytes
// fetched+served split by source (gateway vs Bitswap). Lane 1's
// overlay renders this; Lane 0 only produces it (no wire changes,
// no new traffic — every field derives from signals netClient /
// ipfsSeed already maintain).
//
// Honesty rules baked in (unit-pinned):
//  - zeros until real: counts start at 0, hop reads 'unknown' until
//    identify evidence lands, reserved=false until a /p2p-circuit
//    listen addr actually exists on our multiaddr set.
//  - per-bootstrap state precedence: connected > dial-in-flight
//    (pending) > dial-failed > pending (not yet attempted). A retry
//    in flight after a failure reads pending (the current truth),
//    not the stale failure.
//  - ONE entry per bootstrap PEER (skyloft's WT/WSS/WS trio collapses
//    to a single 'skyloft' row; the four Amino publics stay distinct
//    rows). Classification mirrors netClient's gates: skyloft host /
//    Kubo peer id -> 'skyloft'; /dnsaddr/ fleet form -> 'public';
//    anything else (test relays, ?bootstrap= pins) -> 'custom'.
//  - the diag NEVER gates entry: joinGate carries it for display
//    only (see joinGate.ts) — a diag snapshot alone can neither
//    ready nor block the join, and Helia fields stay off the gate
//    by construction (seeding never blocks entry).
//  - emission cap: `shouldEmitDiagTick` gates the ≤4 Hz (250 ms)
//    refresh of the nested NetStatus.joinDiag field in netClient;
//    the status object keeps the last diag between ticks, so the
//    overlay never sees the field flicker absent.

export type BootstrapDiagKind = 'skyloft' | 'public' | 'custom';
export type BootstrapDiagState = 'connected' | 'pending' | 'failed';

export interface BootstrapDiag {
  /** canonical bootstrap peer id ('' when the addr carries none). */
  peerId: string;
  /** short display label: 'skyloft', the dnsaddr host, or short id. */
  label: string;
  kind: BootstrapDiagKind;
  state: BootstrapDiagState;
  /** first configured multiaddr for this peer (display/debug). */
  addr: string;
}

export interface ReservationDiag {
  /** true once WE hold a /p2p-circuit listen addr (a reservation landed). */
  reserved: boolean;
  /** relay /hop evidence: yes (any relay proven hop-capable) > no
   *  (identify landed, no hop) > unknown (identify not landed). */
  hop: 'yes' | 'no' | 'unknown';
}

export interface IpfsFetchSplit {
  /** blocks fetched via HTTP gateway brokers (@helia/http). */
  blocksGateway: number;
  bytesGateway: number;
  /** blocks fetched via Bitswap from peers. */
  blocksBitswap: number;
  bytesBitswap: number;
}

export interface JoinDiag {
  /** our own peer id ('' until the node exists). */
  peerId: string;
  bootstraps: BootstrapDiag[];
  reservation: ReservationDiag;
  /** gossipsub subscribers on the game topic (incl. relay, excl. self). */
  topicPeers: number;
  /** other PLAYER peers (roster ∪ direct ∪ topic, minus relays/self). */
  playerPeers: number;
  /** distinct player peers with a direct (non-relay) WebRTC conn. */
  directWebrtcPeers: number;
  /** connections to bootstrap/relay peers. */
  relayPeers: number;
  /** transport labels on live conns, e.g. 'wss' | 'webrtc' | … */
  transports: string[];
  /** Helia page-CID seeding snapshot (display only — never gates). */
  ipfs: {
    cid: string | null;
    seeded: boolean;
    blocksSeeded: number;
    walkIncomplete: boolean;
    blocksFetched: number;
    bytesFetched: number;
    blocksServed: number;
    bytesServed: number;
    fetchedBySource: IpfsFetchSplit;
  };
}

/** The skyloft Kubo peer id (netClient.KUBO_PEER_ID — duplicated as a
 *  literal here so this pure module stays dependency-free; the
 *  source-guard unit test pins the two spellings together). */
export const SKYLOFT_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

/** Trailing /p2p/<id> of a bootstrap multiaddr ('' when absent —
 *  nodeIneligible-style addrs without a destination never dial). */
export function bootstrapPeerIdOf(ma: string): string {
  const m = /\/p2p\/([^/]+)\s*$/.exec(typeof ma === 'string' ? ma : '');
  return m ? m[1] : '';
}

/** skyloft (host or Kubo peer id) > public fleet (/dnsaddr/ form) >
 *  custom. Mirrors netClient's isPublicBootstrapAddr + Kubo identity. */
export function classifyBootstrapAddr(ma: string): { peerId: string; kind: BootstrapDiagKind; label: string } {
  const addr = typeof ma === 'string' ? ma : '';
  const peerId = bootstrapPeerIdOf(addr);
  if (peerId === SKYLOFT_PEER_ID || addr.includes('skyloft.tailb6874b.ts.net')) {
    return { peerId, kind: 'skyloft', label: 'skyloft' };
  }
  const dns = /\/dnsaddr\/([^/]+)/.exec(addr);
  if (dns) return { peerId, kind: 'public', label: dns[1] };
  if (addr.includes('/dnsaddr/')) return { peerId, kind: 'public', label: peerId ? shortPeerId(peerId) : 'public bootstrap' };
  return { peerId, kind: 'custom', label: peerId ? shortPeerId(peerId) : 'bootstrap' };
}

/** Short display form of a peer id: first-8…last-4, '' -> '—'. Pure. */
export function shortPeerId(peerId: string): string {
  const id = typeof peerId === 'string' ? peerId : '';
  if (!id) return '—';
  if (id.length <= 12) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

const EMPTY_SPLIT: IpfsFetchSplit = { blocksGateway: 0, bytesGateway: 0, blocksBitswap: 0, bytesBitswap: 0 };

/** Honest-zero diag (pre-node / pre-seed): every count 0, hop unknown,
 *  reserved false, bootstraps pending. The joinGate view carries this
 *  shape (or null before the first status) without ever gating on it. */
export function emptyJoinDiag(peerId = ''): JoinDiag {
  return {
    peerId: typeof peerId === 'string' ? peerId : '',
    bootstraps: [],
    reservation: { reserved: false, hop: 'unknown' },
    topicPeers: 0,
    playerPeers: 0,
    directWebrtcPeers: 0,
    relayPeers: 0,
    transports: [],
    ipfs: {
      cid: null, seeded: false, blocksSeeded: 0, walkIncomplete: false,
      blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0,
      fetchedBySource: { ...EMPTY_SPLIT },
    },
  };
}

export interface BootstrapDiagInputs {
  /** canonical peer ids with a live connection. */
  connectedPeerIds: Iterable<string>;
  /** multiaddrs with a bootstrap dial currently in flight. */
  inFlightAddrs: Iterable<string>;
  /** canonical peer ids whose latest settled dial failed. */
  failedPeerIds: Iterable<string>;
}

/**
 * One row per bootstrap PEER, in first-configured order. Same peer
 * appearing under several addrs (skyloft WT+WSS+WS) collapses to one
 * row whose state is the BEST evidence across its addrs: connected
 * (any addr's peer connected) > pending (any addr dial in flight) >
 * failed (any addr's peer last dial failed) > pending (untried).
 * Pure; inputs canonicalised by the caller (netClient) — ids here are
 * compared verbatim, so callers pass canonicalPeerId forms.
 */
export function buildBootstrapDiag(addrs: readonly string[], inputs: BootstrapDiagInputs): BootstrapDiag[] {
  const connected = new Set(inputs.connectedPeerIds);
  const failed = new Set(inputs.failedPeerIds);
  const inFlight = new Set(inputs.inFlightAddrs);
  const byPeer = new Map<string, BootstrapDiag>();
  for (const ma of addrs ?? []) {
    if (typeof ma !== 'string' || !ma) continue;
    const { peerId, kind, label } = classifyBootstrapAddr(ma);
    // Addrs without a peer id cannot be keyed by peer — key by addr so
    // each still shows as its own pending row (never silently dropped).
    const key = peerId || ma;
    const prev = byPeer.get(key);
    if (prev) {
      if (prev.state !== 'connected') {
        if (peerId && connected.has(peerId)) prev.state = 'connected';
        else if (inFlight.has(ma)) prev.state = 'pending';
        else if (prev.state === 'pending' && peerId && failed.has(peerId)) prev.state = 'failed';
      }
      continue;
    }
    let state: BootstrapDiagState = 'pending';
    if (peerId && connected.has(peerId)) state = 'connected';
    else if (inFlight.has(ma)) state = 'pending';
    else if (peerId && failed.has(peerId)) state = 'failed';
    byPeer.set(key, { peerId, label, kind, state, addr: ma });
  }
  return [...byPeer.values()];
}

/**
 * Reservation + hop evidence from OUR advertised multiaddr set and
 * the per-relay identify evidence map. reserved = any /p2p-circuit
 * listen addr exists (the reservation landed — upstream only
 * advertises it then). hop precedence: any 'yes' (a hop-capable
 * relay exists — reservations CAN land there) > any 'no' (identify
 * landed everywhere we looked, no hop) > 'unknown'. Pure.
 */
export function buildReservationDiag(
  multiaddrs: readonly string[],
  hopEvidence: Iterable<string>,
): ReservationDiag {
  const reserved = (multiaddrs ?? []).some((ma) => typeof ma === 'string' && ma.includes('/p2p-circuit'));
  let hop: ReservationDiag['hop'] = 'unknown';
  for (const ev of hopEvidence ?? []) {
    if (ev === 'yes') { hop = 'yes'; break; }
    if (ev === 'no') hop = 'no';
  }
  return { reserved, hop };
}

/**
 * Distinct peers with a direct (non-relay) WebRTC connection — the
 * "webrtc upgrades landed" count for the panel. The caller computes
 * `direct` via netClient's isDirectWebrtcConnAddr (DCUtR form only —
 * webrtc-direct to Kubo and relayed …/p2p-circuit/webrtc forms never
 * count). Duplicate conns to one peer count once. Pure.
 */
export function countDirectWebrtcPeers(conns: readonly { peerId: string; direct: boolean }[]): number {
  const seen = new Set<string>();
  for (const c of conns ?? []) {
    if (c?.direct && c.peerId) seen.add(c.peerId);
  }
  return seen.size;
}

/** ≤4 Hz emission gate for the nested diag field: true at most once
 *  per `minIntervalMs` (default 250 ms). A non-finite clock reads as
 *  due (never wedge the panel on a garbage timestamp); a backwards
 *  clock (tab sleep / rAF reset) also reads due. Pure. */
export const JOIN_DIAG_MIN_INTERVAL_MS = 250;
export function shouldEmitDiagTick(lastEmitMs: number, nowMs: number, minIntervalMs: number = JOIN_DIAG_MIN_INTERVAL_MS): boolean {
  if (!Number.isFinite(lastEmitMs) || !Number.isFinite(nowMs)) return true;
  const step = Number.isFinite(minIntervalMs) && minIntervalMs > 0 ? minIntervalMs : JOIN_DIAG_MIN_INTERVAL_MS;
  const delta = nowMs - lastEmitMs;
  // Backwards clock (tab sleep / rAF reset) also reads due — handled
  // by the same comparison (a negative delta is < step, so check
  // the sign explicitly: a backwards clock must not wedge the panel
  // for a full step either).
  return delta >= step || delta < 0;
}

/** Human-readable byte counts for the panel/Kick lines (no i18n dep).
 *  Non-finite/negative reads as 0 — honest zeros, never NaN. Pure. */
export function formatBytes(n: number): string {
  const v = Number.isFinite(n) && n > 0 ? n : 0;
  if (v < 1024) return `${Math.round(v)} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The exact lines Lane-1's joining overlay renders (and E2E asserts
 * on live): stable substrings, honest zeros, no NaN/undefined ever.
 * Display-only — formatting a diag can never change gate state.
 */
export function formatJoinDiagLines(diag: JoinDiag | null | undefined): string[] {
  const d = diag ?? emptyJoinDiag();
  const lines: string[] = [];
  lines.push(`node ${shortPeerId(d.peerId)}`);
  lines.push(`transports ${d.transports.length > 0 ? d.transports.join(', ') : '—'}`);
  const connected = d.bootstraps.filter((b) => b.state === 'connected').length;
  lines.push(`bootstraps ${connected}/${d.bootstraps.length} connected`);
  for (const b of d.bootstraps) {
    lines.push(`bootstrap ${b.label} (${b.kind}): ${b.state}`);
  }
  lines.push(`relay reservation ${d.reservation.reserved ? 'held' : 'pending'} · hop ${d.reservation.hop} · relay peers ${countOr0(d.relayPeers)}`);
  lines.push(`topic peers ${countOr0(d.topicPeers)} · players ${countOr0(d.playerPeers)}`);
  lines.push(`direct webrtc peers ${countOr0(d.directWebrtcPeers)}`);
  const ipfs = d.ipfs;
  lines.push(`page CID ${ipfs.cid ?? '—'}`);
  lines.push(`seeded ${ipfs.seeded ? 'yes' : 'no'} · blocks seeded ${countOr0(ipfs.blocksSeeded)}${ipfs.walkIncomplete ? ' (walk incomplete)' : ''}`);
  const s = ipfs.fetchedBySource ?? EMPTY_SPLIT;
  lines.push(`fetched ${countOr0(ipfs.blocksFetched)} blocks (${formatBytes(ipfs.bytesFetched)}) — gateway ${countOr0(s.blocksGateway)} (${formatBytes(s.bytesGateway)}) · bitswap ${countOr0(s.blocksBitswap)} (${formatBytes(s.bytesBitswap)})`);
  lines.push(`served ${countOr0(ipfs.blocksServed)} blocks (${formatBytes(ipfs.bytesServed)}) via bitswap`);
  return lines;
}

const countOr0 = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
