// SPAWN-NEAR-CLOSEST-PEERS (human 2026-12-15 ~16:05 CET, Lane 0 #29953763):
// a new player spawns near the existing player they have the LOWEST
// measured RTT to (libp2p ping service, measured at join), at a legal
// open spot on a deterministic ring around that anchor — never inside
// a wall or another hull. Solo / unmeasurable fallback = the default
// spawn (0,0). Every leg is pure + injected (probes, walls, anchor
// poses in; pick out), so unit tests drive tie-breaks, direct-over-
// relay preference, illegal-spot rejection and the fallback matrix
// without a live mesh; the browser measurement lives in netClient.ts
// (`measurePeerRtts`) against the upstream `@libp2p/ping` service.
//
// Ring determinism: the ring-angle offset is seeded from
// (anchorPeerId, selfPeerId) so both peers compute the same candidate
// ORDER for a given pairing — but only the joiner actually places
// itself; the anchor never moves. Candidates are scanned in ring
// order (radius bands outer→inner? no: fixed-offset candidates first,
// then widening radii) and the first legal one wins, so the choice is
// stable for identical inputs on every peer (no Math.random, no Date).

import { getChunkWalls, getChunksAround, type WallBox } from './maze';
import { canonicalPeerId } from './peerId';
import { SPAWN_CELL_SOFT_CAP } from './netClient';

export { SPAWN_CELL_SOFT_CAP };

/** Default spawn (solo fallback) — mirrors SPAWN_POSITION in
 *  src/constants.ts (Lane 1 owned; restated here so this module stays
 *  dependency-light inside the Lane-0 lane, land-mined by the
 *  spawnNearPeers test which pins the equality). */
export const DEFAULT_SPAWN = { x: 0, z: 0 } as const;

/** Ring radii probed around the anchor, nearest first. 8u is ~4 tank
 *  lengths — close enough to play together immediately, far enough
 *  that hulls (half-depth ~1u + collider pad) can never overlap.
 *  Max is 11u, NOT 14u: the anchor cannot hold perfectly still while
 *  the joiner places (physics settle drift, its own concurrent
 *  spawn-near teleport, a driving player). QA BUG-QA-9E8-1 measured
 *  live dist overshooting the 14u ring spec by ~1-2u in 4 consecutive
 *  audits (14.43/14.49/14.71/15.88 — the 15.88 run had ZERO anchor
 *  motion, so the drift is in the joiner's belief: the newest
 *  received snapshot still lags the anchor's applied teleport by
 *  the snapshot publish cadence). 11u max keeps the live envelope
 *  inside [5,14] with >=3u of headroom for that belief lag. */
export const SPAWN_RING_RADII = [8, 9.5, 11] as const;
/** Live-distance envelope the QA/product spec guarantees for a
 *  placed joiner: (SPAWN_MIN_PEER_DISTANCE, SPAWN_RING_MAX_LIVE]. */
export const SPAWN_RING_MAX_LIVE = 14;
/** Angular candidates per radius (16 = a candidate every 22.5°). */
export const SPAWN_RING_STEPS = 16;
/** Centre-to-wall-face clearance: hull half-diagonal (~1.5u) + margin,
 *  so a spawned tank's rotated hull can never clip a wall face. */
export const SPAWN_RING_CLEARANCE = 2.6;
/** Minimum centre distance to any other hull (anchor included). */
export const SPAWN_MIN_PEER_DISTANCE = 5;

export interface SpawnAnchorCandidate {
  peerId: string;
  /** feat/s2-spatial-sharding anti-dogpile: players counted in this
   *  candidate's presence cell (48 u) from the joiner's roster view.
   *  Anchors in cells at/over the soft cap are deprioritised below
   *  uncapped anchors (spill to adjacent cells on bursts). Optional:
   *  unset ⇒ treated as 0 (today's pure-RTT choice). */
  cellDensity?: number;
  /** Measured RTT in ms; null/undefined = unmeasured (never chosen
   *  over a measured peer; used only when NOTHING was measured). */
  rttMs?: number | null;
  /** True when the best connection to this peer is a direct WebRTC
   *  data channel (no relay leg) — preferred on ties AND as a class:
   *  a direct peer at 2× the RTT still beats a relayed one, because
   *  the relay leg adds jitter/loss the ping average hides. */
  direct?: boolean;
  /** Anchor pose (world x/z of the existing player). */
  x?: number;
  z?: number;
}

export interface SpawnAnchor {
  peerId: string;
  rttMs: number;
  direct: boolean;
  x: number;
  z: number;
}

const finiteOr = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

function hashSeed(text: string): number {
  // FNV-1a over the canonical pair string — tiny, deterministic,
  // dependency-free (same result on every peer/browser).
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * Pick the anchor: the existing player with the lowest measured RTT.
 * Class order (hard, before raw RTT): direct-WebRTC peers beat
 * relayed peers; within a class, lowest finite RTT wins; exact RTT
 * ties break deterministically on the canonical peer id (lexicographic
 * — same winner on every peer). Peers without a finite RTT or without
 * a finite pose are unmeasurable and never chosen; self, duplicates
 * (same canonical id twice — best RTT kept) and garbage entries are
 * skipped. Returns null when nobody is measurable (solo fallback).
 * Pure + unit-tested.
 */
export function pickSpawnAnchor(
  candidates: readonly SpawnAnchorCandidate[],
  selfPeerId?: string | null,
  cellSoftCap: number = SPAWN_CELL_SOFT_CAP,
): SpawnAnchor | null {
  const self = selfPeerId ? canonicalPeerId(selfPeerId) : '';
  const bestById = new Map<string, SpawnAnchorCandidate>();
  for (const c of candidates ?? []) {
    if (!c || typeof c.peerId !== 'string' || !c.peerId) continue;
    const id = canonicalPeerId(c.peerId);
    if (!id || id === self) continue;
    const rtt = typeof c.rttMs === 'number' && Number.isFinite(c.rttMs) && c.rttMs >= 0 ? c.rttMs : null;
    const x = typeof c.x === 'number' && Number.isFinite(c.x) ? c.x : null;
    const z = typeof c.z === 'number' && Number.isFinite(c.z) ? c.z : null;
    if (rtt === null || x === null || z === null) continue;
    const prior = bestById.get(id);
    if (!prior || rtt < (prior.rttMs ?? Infinity)) bestById.set(id, { ...c, peerId: id, rttMs: rtt, x, z });
  }
  let best: SpawnAnchor | null = null;
  let bestCapped = false;
  for (const c of bestById.values()) {
    const next: SpawnAnchor = {
      peerId: c.peerId,
      rttMs: c.rttMs ?? Infinity,
      direct: c.direct === true,
      x: c.x ?? 0,
      z: c.z ?? 0,
    };
    // Anti-dogpile class (feat/s2-spatial-sharding): an anchor whose
    // cell is at/over the soft cap loses to ANY uncapped anchor —
    // spill beats pile-up. Within a class the rules below are
    // unchanged (direct → RTT → peerId).
    const capped = typeof c.cellDensity === 'number' && Number.isFinite(c.cellDensity)
      && Number.isFinite(cellSoftCap) && cellSoftCap > 0 && c.cellDensity >= cellSoftCap;
    if (!best) { best = next; bestCapped = capped; continue; }
    if (capped !== bestCapped) { if (!capped) { best = next; bestCapped = false; } continue; }
    if (next.direct !== best.direct) { if (next.direct) best = next; continue; }
    if (next.rttMs < best.rttMs) { best = next; continue; }
    if (next.rttMs === best.rttMs && next.peerId < best.peerId) best = next;
  }
  return best;
}

/** Final ring-envelope clamp (BUG-QA-9E8-1): pull a candidate toward
 *  the anchor so its distance lands inside the live spec envelope
 *  [SPAWN_MIN_PEER_DISTANCE, SPAWN_RING_MAX_LIVE]. The ring radii are
 *  already <= SPAWN_RING_MAX_LIVE, so this is identity for the shipped
 *  scan — it guards injected/buggy radii and pins the invariant at the
 *  return site. Non-finite / degenerate geometry is returned unchanged
 *  (the caller treats it as illegal and falls back). Pure. */
export function clampToRingEnvelope(
  x: number, z: number,
  anchor: { x: number; z: number },
  minDist: number = SPAWN_MIN_PEER_DISTANCE,
  maxDist: number = SPAWN_RING_MAX_LIVE,
): { x: number; z: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.z)
    || !Number.isFinite(minDist) || !Number.isFinite(maxDist) || minDist < 0 || maxDist < minDist) return { x, z };
  const dx = x - anchor.x, dz = z - anchor.z;
  const d = Math.hypot(dx, dz);
  if (d === 0 || !Number.isFinite(d)) return { x, z };
  if (d >= minDist && d <= maxDist) return { x, z };
  const target = d < minDist ? minDist : maxDist;
  return { x: anchor.x + (dx / d) * target, z: anchor.z + (dz / d) * target };
}

/** Point-in-expanded-wall test (same slab convention as
 *  `headingBlockedDistance` in constants.ts): true when (x,z) lies
 *  inside any wall box grown by `clearance` on every side. */
export function pointInsideWall(
  x: number,
  z: number,
  walls: readonly WallBox[],
  clearance: number = SPAWN_RING_CLEARANCE,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(clearance) || clearance < 0) return true;
  for (const w of walls) {
    if (
      x >= w.position[0] - w.size[0] / 2 - clearance &&
      x <= w.position[0] + w.size[0] / 2 + clearance &&
      z >= w.position[2] - w.size[2] / 2 - clearance &&
      z <= w.position[2] + w.size[2] / 2 + clearance
    ) return true;
  }
  return false;
}

export interface SpawnNearResult {
  x: number;
  z: number;
  /** The anchor chosen (null on the solo/default fallback). */
  anchorPeerId: string | null;
  anchorRttMs: number | null;
  /** Ring radius actually used; null on fallback. */
  radius: number | null;
  /** True when no legal ring spot existed and the default spawn won. */
  fallback: boolean;
  /** BUG-QA-19-1 (QA @19ce341 live dist 14.00/11.74 > 11 at the pre-
   *  one-mover code): this peer is the DESIGNATED mover for this
   *  join and the other peer is not — computed once on the
   *  (smallerPeerId, largerPeerId) pair (see
   *  `shouldPlaceNearAnchor`) so BOTH sides agree even when a stalled
   *  mesh made one side's received seq stale. False on the solo
   *  fallback and on the designated stander — the stander records
   *  its verdict for the probe but never teleports. */
  placed: boolean;
  /** Placement-time anchor pose (the newest received snapshot the
   *  ring was centred on; BUG-QA-963-1). The live envelope law is
   *  dist(result, anchorPose) ∈ [5, maxRadius] at THIS instant; the
   *  anchor may settle/drive afterward, so a later live dist vs the
   *  anchor's FINAL pose can fall outside the band honestly.
   *  Null on fallback. */
  anchorPose: { x: number; z: number } | null;
}

/** Should THIS peer place itself near the anchor (BUG-QA-963-1)?
 *  The spawn-near effect fires on BOTH peers when a newcomer joins a
 *  veteran: each measures RTT to the other and teleports onto a ring
 *  around the other's belief pose. Two independent ring placements
 *  compose uncontrolled — the veteran's teleport recentres the
 *  newcomer's ring and vice versa, so the final A-B distance escapes
 *  [5,11] on either bound (QA @9638425: 4.79 and 15.83, 2/2 runs).
 *  Exactly ONE peer must move: the NEWCOMER (the higher pubsub seq —
 *  its state stream started later). The veteran stands still and
 *  absorbs the joiner onto its ring, making the placed distance a
 *  single-placement invariant. Pure + deterministic: both peers
 *  compute the same mover for a given (selfSeq, anchorSeq) pair, and
 *  the newcomer's seq exceeds the veteran's by construction (the
 *  veteran accumulated every seq since its own join). Junk seqs
 *  (non-finite / negative) fail closed to "do not move" — staying
 *  put is always safe; the peer with a real higher seq still moves.
 *
 *  BUG-QA-19-1 refinement (QA @19ce341, still 11.74/14.00 live): the
 *  seq comparison is NOT consensus-safe — the veteran computes
 *  `selfSeq > newcomerSeq` against the newcomer's newest RECEIVED
 *  snapshot, but under mesh publish lag (floodPublish:false) that
 *  belief can be a handful of ticks old while the veteran's own
 *  counter races ahead at 12 Hz (~1 tick/85 ms), so the veteran can
 *  wrongly conclude IT is the newcomer (its stale-belief seq < its
 *  own seq trivially) and the newcomer concludes the same — both
 *  move, the original uncontrolled composition. The tie-break that
 *  cannot disagree is the one both sides can compute identically
 *  from facts neither controls: the canonical peer-id order.
 *  Designated mover = the LARGER canonical peer id of the pair;
 *  exactly one side of the pair satisfies it, on every peer, with
 *  no timing window. It need not agree with wall-clock join order
 *  to be safe — it only needs to be agreed. Junk/equal ids fail
 *  closed (no move). */
export function shouldPlaceNearAnchor(
  selfPeerId: string | null | undefined,
  anchorPeerId: string | null | undefined,
): boolean {
  const self = typeof selfPeerId === 'string' ? canonicalPeerId(selfPeerId) : '';
  const anchor = typeof anchorPeerId === 'string' ? canonicalPeerId(anchorPeerId) : '';
  if (!self || !anchor || self === anchor) return false;
  return self > anchor;
}

/**
 * Deterministic ring candidates around the anchor, in scan order:
 * radii nearest-first; within a radius, angles start at a seeded
 * offset (hash of anchor+self ids, stable across peers) and step
 * 2π/steps. Exported for tests/probes. Pure.
 */
export function spawnRingCandidates(
  anchor: { x: number; z: number },
  seedText: string,
  radii: readonly number[] = SPAWN_RING_RADII,
  steps: number = SPAWN_RING_STEPS,
): { x: number; z: number; radius: number; angle: number }[] {
  const out: { x: number; z: number; radius: number; angle: number }[] = [];
  const offset = hashSeed(seedText) * Math.PI * 2;
  const n = Math.max(1, Math.floor(steps));
  for (const radius of radii) {
    if (!Number.isFinite(radius) || radius <= 0) continue;
    for (let k = 0; k < n; k++) {
      const angle = offset + (k * 2 * Math.PI) / n;
      out.push({ x: anchor.x + Math.cos(angle) * radius, z: anchor.z + Math.sin(angle) * radius, radius, angle });
    }
  }
  return out;
}

const defaultWallsAround = (x: number, z: number): WallBox[] =>
  getChunksAround(x, z, 1).flatMap(([cx, cz]) => getChunkWalls(cx, cz));

/**
 * Choose the spawn point near the closest peer. `walls` defaults to
 * the real deterministic 3×3 chunks around the anchor; `others` are
 * hull centres that must keep SPAWN_MIN_PEER_DISTANCE (the anchor is
 * always included — a ring candidate can never sit on the anchor).
 * Illegal candidates (inside/on a wall, too close to a hull,
 * non-finite) are rejected in scan order; the first legal one wins.
 * No anchor, or no legal ring spot at any radius ⇒ default spawn
 * (0,0) with `fallback: true` (the anchor id/RTT are still reported
 * when an anchor existed but every ring spot was illegal, so probes
 * can distinguish "solo" from "nowhere legal near peer").
 * Pure + unit-tested.
 */
export function spawnNearClosestPeer(opts: {
  candidates: readonly SpawnAnchorCandidate[];
  selfPeerId?: string | null;
  others?: readonly { x: number; z: number }[];
  walls?: readonly WallBox[];
  clearance?: number;
  minPeerDistance?: number;
  radii?: readonly number[];
  steps?: number;
  /** feat/s2-spatial-sharding anti-dogpile cap (default
   *  SPAWN_CELL_SOFT_CAP=30). Candidates carrying `cellDensity`
   *  at/over the cap lose to any uncapped anchor; all-capped falls
   *  back to pure RTT order. */
  cellSoftCap?: number;
}): SpawnNearResult {
  const anchor = pickSpawnAnchor(opts.candidates ?? [], opts.selfPeerId ?? null, opts.cellSoftCap ?? SPAWN_CELL_SOFT_CAP);
  const fallbackTo = (a: SpawnAnchor | null): SpawnNearResult => ({
    x: DEFAULT_SPAWN.x,
    z: DEFAULT_SPAWN.z,
    anchorPeerId: a?.peerId ?? null,
    anchorRttMs: a?.rttMs ?? null,
    radius: null,
    fallback: true,
    placed: false,
    anchorPose: null,
  });
  if (!anchor) return fallbackTo(null);
  const clearance = finiteOr(opts.clearance, SPAWN_RING_CLEARANCE);
  const minDist = finiteOr(opts.minPeerDistance, SPAWN_MIN_PEER_DISTANCE);
  const hulls: { x: number; z: number }[] = [
    { x: anchor.x, z: anchor.z },
    ...(opts.others ?? []).filter((o) => o && Number.isFinite(o.x) && Number.isFinite(o.z)),
  ];
  const walls = opts.walls ?? defaultWallsAround(anchor.x, anchor.z);
  const seedText = `${anchor.peerId}->${canonicalPeerId(opts.selfPeerId ?? '')}`;
  for (const cand of spawnRingCandidates(anchor, seedText, opts.radii ?? SPAWN_RING_RADII, opts.steps ?? SPAWN_RING_STEPS)) {
    if (pointInsideWall(cand.x, cand.z, walls, clearance)) continue;
    let clear = true;
    for (const h of hulls) {
      const dx = cand.x - h.x;
      const dz = cand.z - h.z;
      if (dx * dx + dz * dz < minDist * minDist) { clear = false; break; }
    }
    if (!clear) continue;
    // Final envelope guarantee: clamp the winner into the spec band
    // (identity for the shipped radii, active for injected ones), then
    // re-verify legality so the clamp can never move a spot INTO a
    // wall / another hull — a re-check failure keeps scanning.
    const clamped = clampToRingEnvelope(cand.x, cand.z, anchor, minDist);
    if (pointInsideWall(clamped.x, clamped.z, walls, clearance)) continue;
    let clear2 = true;
    for (const h of hulls) {
      const dx = clamped.x - h.x, dz = clamped.z - h.z;
      if (dx * dx + dz * dz < minDist * minDist) { clear2 = false; break; }
    }
    if (!clear2) continue;
    return { x: clamped.x, z: clamped.z, anchorPeerId: anchor.peerId, anchorRttMs: anchor.rttMs, radius: cand.radius, fallback: false, placed: shouldPlaceNearAnchor(opts.selfPeerId, anchor.peerId), anchorPose: { x: anchor.x, z: anchor.z } };
  }
  return fallbackTo(anchor);
}
