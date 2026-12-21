// Pure vicinity-bounded WebRTC mesh + discovery gating.
//
// Tank2Tank previously tried to open a direct WebRTC connection to
// EVERY player in the world (O(N²) client overload: every client
// holding a data channel + DTLS/SCTP state per peer on Earth). This
// module caps DIRECT WebRTC connections per client at O(1):
//
//   * Only peers inside a vicinity radius (~160 world units, about
//     1.7 spatial shards of 96u) are prioritised for direct WebRTC —
//     they are the only ones whose tanks you can actually see/fight.
//   * A hard cap (20) and a soft cap (16) bound the connection count
//     no matter how many peers exist in the world.
//   * A structural floor (3) keeps the closest fallback peers even in
//     empty areas / at cold start (before any coordinates are known),
//     so the GossipSub mesh underneath never partitions.
//   * Hysteresis: peers enter the priority set inside 160u but are
//     not pruned until they are beyond 240u, so peers hovering at the
//     boundary never flap connect/disconnect.
//   * Discovery broadcasts throttle from a 2s cold-start cadence to a
//     30s steady cadence once >= 3 regional neighbours are known,
//     eliminating the O(N²) discovery flood.
//
// Everything here is pure and clock-injectable: positions arrive with
// explicit `nowMs` timestamps, there are no timers, no I/O and no
// randomness. `netClient.ts` integration happens in Phase 2; this
// module only decides WHICH peers should be direct and which should
// be pruned. Zero dependencies beyond `canonicalPeerId` (which never
// throws and passes test-fixture ids through unchanged).

import { canonicalPeerId } from './peerId';

/** Hard cap on direct WebRTC peer connections per client. */
export const MAX_DIRECT_WEBRTC_PEERS = 20;
/** Start pruning distant peers above this many direct connections. */
export const SOFT_DIRECT_WEBRTC_PEERS = 16;
/** Minimum non-vicinity/closest fallback peers kept even in empty
 *  areas so the GossipSub mesh underneath never partitions. Also the
 *  cold-start fast-connect floor: while fewer than this many direct
 *  peers are connected, any candidate is admitted immediately. */
export const STRUCTURAL_MESH_PEERS = 3;
/** World units (~1.7 spatial shards of 96u): peers within this
 *  radius are prioritised for direct WebRTC. */
export const VICINITY_RADIUS = 160;
/** World units: hysteresis gap beyond `VICINITY_RADIUS` — a peer
 *  must drift past this distance before soft pruning evicts it, so
 *  peers at the boundary don't flap connect/disconnect. */
export const VICINITY_DISCONNECT_RADIUS = 240;
/** Cold-start discovery cadence (ms) when < 3 regional neighbours. */
export const DISCOVERY_ACTIVE_INTERVAL_MS = 2_000;
/** Throttled discovery cadence (ms) once >= 3 regional neighbours. */
export const DISCOVERY_STEADY_INTERVAL_MS = 30_000;
/** Default age after which a silent peer position is forgotten. */
export const DEFAULT_STALE_POSITION_MS = 30_000;

export interface VicinityMeshOptions {
  maxDirect?: number;
  softDirect?: number;
  structuralPeers?: number;
  vicinityRadius?: number;
  disconnectRadius?: number;
}

interface PeerPosition {
  x: number;
  z: number;
  updatedAtMs: number;
}

const finiteNonNegative = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

const clampInt = (v: number, min: number): number =>
  Math.max(min, Math.floor(v));

/**
 * Should a discovery broadcast go out now? Cold start (< 3 regional
 * neighbours) broadcasts every `DISCOVERY_ACTIVE_INTERVAL_MS`;
 * steady state (>= 3 neighbours) throttles to
 * `DISCOVERY_STEADY_INTERVAL_MS`. Pure; junk times never broadcast.
 */
export function shouldBroadcastDiscovery(
  regionalNeighbors: number,
  lastBroadcastMs: number,
  nowMs: number,
): boolean {
  if (!Number.isFinite(regionalNeighbors) || !Number.isFinite(lastBroadcastMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  const interval = regionalNeighbors < 3
    ? DISCOVERY_ACTIVE_INTERVAL_MS
    : DISCOVERY_STEADY_INTERVAL_MS;
  return nowMs - lastBroadcastMs >= interval;
}

/**
 * Per-client vicinity-bounded direct-WebRTC mesh manager.
 *
 * The manager tracks the last known XZ position (with timestamp) of
 * every peer it hears about and of self, and answers two questions
 * for the network layer:
 *   - `shouldUpgradeToDirect(peerId, currentDirect)` — may we dial a
 *     direct WebRTC connection to this peer right now?
 *   - `selectPeersToDisconnect(currentDirect)` — which direct
 *     connections should be pruned now?
 * Neither mutates the direct set itself: the caller owns the live
 * connections and applies the decisions. Pure + clock-injectable.
 */
export class VicinityMesh {
  readonly maxDirect: number;
  readonly softDirect: number;
  readonly structuralPeers: number;
  readonly vicinityRadius: number;
  readonly disconnectRadius: number;

  private self: { x: number; z: number } | null = null;
  private readonly peers = new Map<string, PeerPosition>();

  constructor(opts: VicinityMeshOptions = {}) {
    this.maxDirect = clampInt(finiteNonNegative(opts.maxDirect, MAX_DIRECT_WEBRTC_PEERS), 0);
    this.structuralPeers = clampInt(finiteNonNegative(opts.structuralPeers, STRUCTURAL_MESH_PEERS), 0);
    // Soft cap is at least the structural floor (never prune below
    // structural) and at most the hard cap.
    const soft = clampInt(finiteNonNegative(opts.softDirect, SOFT_DIRECT_WEBRTC_PEERS), 0);
    this.softDirect = Math.min(Math.max(soft, this.structuralPeers), Math.max(this.maxDirect, this.structuralPeers));
    this.vicinityRadius = finiteNonNegative(opts.vicinityRadius, VICINITY_RADIUS);
    const disconnect = finiteNonNegative(opts.disconnectRadius, VICINITY_DISCONNECT_RADIUS);
    // Hysteresis requires the disconnect radius to be strictly
    // outside the vicinity radius; collapse a degenerate config to
    // the documented gap rather than creating a flap band of <= 0.
    this.disconnectRadius = disconnect > this.vicinityRadius ? disconnect : VICINITY_DISCONNECT_RADIUS;
    if (this.disconnectRadius <= this.vicinityRadius) {
      this.disconnectRadius = this.vicinityRadius;
    }
  }

  setSelfPosition(x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    this.self = { x, z };
  }

  /** Current self position, or null if never set (or set invalid). */
  get selfPosition(): { x: number; z: number } | null {
    return this.self ? { ...this.self } : null;
  }

  updatePeerPosition(peerId: string, x: number, z: number, nowMs: number): void {
    if (typeof peerId !== 'string' || !peerId) return;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const id = canonicalPeerId(peerId);
    if (!id) return;
    this.peers.set(id, {
      x,
      z,
      updatedAtMs: Number.isFinite(nowMs) ? nowMs : 0,
    });
  }

  removePeer(peerId: string): void {
    if (typeof peerId !== 'string' || !peerId) return;
    this.peers.delete(canonicalPeerId(peerId));
  }

  /** Forget positions not heard from for > `maxAgeMs` (default 30s).
   *  A peer whose timestamp is in the future (clock skew) is kept. */
  pruneStalePositions(nowMs: number, maxAgeMs: number = DEFAULT_STALE_POSITION_MS): void {
    if (!Number.isFinite(nowMs)) return;
    const maxAge = finiteNonNegative(maxAgeMs, DEFAULT_STALE_POSITION_MS);
    for (const [id, p] of this.peers) {
      if (nowMs - p.updatedAtMs > maxAge) this.peers.delete(id);
    }
  }

  /** Euclidean XZ distance from self to `peerId`, or null if either
   *  position is unknown. */
  distanceTo(peerId: string): number | null {
    if (typeof peerId !== 'string' || !peerId || !this.self) return null;
    const p = this.peers.get(canonicalPeerId(peerId));
    if (!p) return null;
    return Math.hypot(p.x - this.self.x, p.z - this.self.z);
  }

  /** Known peers sorted ascending by distance to self (ties break on
   *  canonical peer id for determinism). Unknown-distance peers are
   *  excluded; empty when self position is unknown. */
  nearestPeers(limit?: number): { peerId: string; dist: number; x: number; z: number }[] {
    if (!this.self) return [];
    const out: { peerId: string; dist: number; x: number; z: number }[] = [];
    for (const [peerId, p] of this.peers) {
      out.push({ peerId, dist: Math.hypot(p.x - this.self.x, p.z - this.self.z), x: p.x, z: p.z });
    }
    out.sort((a, b) => (a.dist - b.dist) || (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0));
    if (limit === undefined) return out;
    const n = Math.floor(limit);
    return n <= 0 ? [] : out.slice(0, n);
  }

  /** Count of known peers within `radius` (default: vicinity radius)
   *  of self. 0 when self position is unknown. */
  regionalNeighborCount(radius?: number): number {
    if (!this.self) return 0;
    const r = radius === undefined ? this.vicinityRadius : finiteNonNegative(radius, this.vicinityRadius);
    let count = 0;
    for (const p of this.peers.values()) {
      if (Math.hypot(p.x - this.self.x, p.z - this.self.z) <= r) count++;
    }
    return count;
  }

  /**
   * May `peerId` upgrade to a direct WebRTC connection given the
   * currently-connected direct set?
   *
   *  - Already direct → false.
   *  - Fewer than `structuralPeers` direct peers → ALWAYS true
   *    (cold start: connect fast, even before coordinates known).
   *  - At/over `maxDirect` → true ONLY if the candidate has a known
   *    distance < `vicinityRadius` AND is strictly closer than the
   *    farthest currently-connected non-protected peer, and that
   *    farthest peer is beyond `vicinityRadius` or >25% farther than
   *    the candidate. (Protected = the `structuralPeers` nearest
   *    connected peers, which are never the eviction/replacement
   *    candidates while a farther peer exists.)
   *  - Between structural and max → true if within `vicinityRadius`,
   *    or if the candidate's position is unknown and we are still
   *    below the soft cap.
   */
  shouldUpgradeToDirect(peerId: string, currentDirectPeerIds: readonly string[]): boolean {
    if (typeof peerId !== 'string' || !peerId) return false;
    const id = canonicalPeerId(peerId);
    if (!id) return false;
    const current: string[] = [];
    const seen = new Set<string>();
    for (const raw of currentDirectPeerIds ?? []) {
      if (typeof raw !== 'string' || !raw) continue;
      const c = canonicalPeerId(raw);
      if (!c || seen.has(c)) continue;
      seen.add(c);
      current.push(c);
    }
    if (seen.has(id)) return false;
    if (current.length < this.structuralPeers) return true;

    const dist = this.distanceTo(id);

    if (current.length >= this.maxDirect) {
      if (dist === null || dist >= this.vicinityRadius) return false;
      const farthest = this.farthestNonProtectedDistance(current);
      if (farthest === null) return false;
      if (!(dist < farthest)) return false;
      return farthest > this.vicinityRadius || farthest > dist * 1.25;
    }

    if (dist !== null) return dist < this.vicinityRadius;
    return current.length < this.softDirect;
  }

  /**
   * Which direct connections to prune now? Returned ids are the
   * exact strings from `currentDirectPeerIds` (so the caller can
   * match them against its own connection table), farthest first.
   *
   *  - Never drops below `structuralPeers`, and NEVER evicts a peer
   *    within `vicinityRadius`.
   *  - Over the hard cap: evict farthest peers (beyond
   *    `disconnectRadius` first, then the hysteresis band, then
   *    unknown-distance peers) down to `maxDirect`. If too many
   *    peers are inside the vicinity radius the cap cannot be
   *    enforced without breaking the never-evict-within rule, so
   *    fewer are returned — admission gating in
   *    `shouldUpgradeToDirect` is what holds the cap in that case.
   *  - Over the soft cap (but within hard): evict peers whose known
   *    distance is beyond `disconnectRadius`, farthest first, down
   *    to `softDirect`. Peers in the 160–240 hysteresis band and
   *    peers with unknown distances are kept.
   */
  selectPeersToDisconnect(currentDirectPeerIds: readonly string[]): string[] {
    const entries: { raw: string; id: string; dist: number | null }[] = [];
    const seen = new Set<string>();
    for (const raw of currentDirectPeerIds ?? []) {
      if (typeof raw !== 'string' || !raw) continue;
      const id = canonicalPeerId(raw);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      entries.push({ raw, id, dist: this.distanceTo(id) });
    }
    if (entries.length <= this.structuralPeers) return [];

    // Protected: the structuralPeers nearest known peers (unknown
    // distance ranks last for protection purposes — a known-close
    // peer is a better structural anchor than an unlocated one).
    const protectedIds = this.protectedPeerIds(entries.map((e) => e.id));

    if (entries.length > this.maxDirect) {
      const target = Math.max(this.maxDirect, this.structuralPeers);
      const needed = entries.length - target;
      if (needed <= 0) return [];
      const candidates = entries.filter(
        (e) => !protectedIds.has(e.id) && (e.dist === null || e.dist >= this.vicinityRadius),
      );
      candidates.sort((a, b) => {
        // Known-far first (farthest first); unknown-distance last.
        const da = a.dist ?? -1;
        const db = b.dist ?? -1;
        if (da !== db) return db - da;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      return candidates.slice(0, needed).map((e) => e.raw);
    }

    if (entries.length > this.softDirect) {
      const target = Math.max(this.softDirect, this.structuralPeers);
      const needed = entries.length - target;
      if (needed <= 0) return [];
      const candidates = entries.filter(
        (e) => !protectedIds.has(e.id) && e.dist !== null && e.dist > this.disconnectRadius,
      );
      candidates.sort((a, b) => {
        const da = a.dist ?? 0;
        const db = b.dist ?? 0;
        if (da !== db) return db - da;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      return candidates.slice(0, needed).map((e) => e.raw);
    }

    return [];
  }

  /** Canonical ids of the `structuralPeers` nearest known peers
   *  among `ids` (unknown-distance peers only fill the protected set
   *  when fewer than structural known peers exist). */
  private protectedPeerIds(ids: readonly string[]): Set<string> {
    const protectedIds = new Set<string>();
    if (this.structuralPeers <= 0) return protectedIds;
    const known: { id: string; dist: number }[] = [];
    const unknown: string[] = [];
    for (const id of ids) {
      const d = this.distanceTo(id);
      if (d === null) unknown.push(id);
      else known.push({ id, dist: d });
    }
    known.sort((a, b) => (a.dist - b.dist) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const k of known) {
      if (protectedIds.size >= this.structuralPeers) break;
      protectedIds.add(k.id);
    }
    unknown.sort();
    for (const id of unknown) {
      if (protectedIds.size >= this.structuralPeers) break;
      protectedIds.add(id);
    }
    return protectedIds;
  }

  /** Farthest known distance among connected peers excluding the
   *  protected structural set, or null if no such peer is located. */
  private farthestNonProtectedDistance(current: readonly string[]): number | null {
    const protectedIds = this.protectedPeerIds(current);
    let farthest: number | null = null;
    for (const id of current) {
      if (protectedIds.has(id)) continue;
      const d = this.distanceTo(id);
      if (d !== null && (farthest === null || d > farthest)) farthest = d;
    }
    return farthest;
  }
}
