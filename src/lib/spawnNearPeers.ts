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
  for (const c of bestById.values()) {
    const next: SpawnAnchor = {
      peerId: c.peerId,
      rttMs: c.rttMs ?? Infinity,
      direct: c.direct === true,
      x: c.x ?? 0,
      z: c.z ?? 0,
    };
    if (!best) { best = next; continue; }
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
}): SpawnNearResult {
  const anchor = pickSpawnAnchor(opts.candidates ?? [], opts.selfPeerId ?? null);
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

/** Safe-vicinity rings around an existing player (human steering):
 *  the joiner/respawner lands 32–92u from an active player — outside
 *  point-blank range, close enough to reach the action quickly — in
 *  the pocket that maximises distance to the nearest other player,
 *  never inside a wall. Unlike the close ring above ([8, 9.5, 11]),
 *  these radii keep a freshly spawned tank out of immediate screen /
 *  muzzle range of every other hull.
 *  `pickSafeVicinitySpawn` falls back to (0,0) ONLY when solo (or
 *  when every ring spot is walled/blocked even after the relaxed
 *  crowded-map pass) — joining an occupied world always places the
 *  newcomer in someone's vicinity, anchored on a real player even
 *  before any RTT measurement exists. */
export const SAFE_SPAWN_MIN_PEER_DISTANCE = 28;
/** Vicinity ring radii probed around the anchor, nearest first. */
export const SAFE_SPAWN_RADII = [32, 44, 58, 74, 92] as const;
/** Angular candidates per ring (24 = a candidate every 15°). */
export const SAFE_SPAWN_STEPS = 24;
/** Outer rings for the relaxed crowded-map pass ([74, 92, 112] at
 *  0.65× the minimum peer distance), tried only when a crowd blocks
 *  every primary-ring spot around the anchor, so crowded maps still
 *  spawn safely in the vicinity instead of dumping everyone at (0,0). */
const SAFE_SPAWN_RELAXED_RADII = [74, 92, 112] as const;
const SAFE_SPAWN_RELAXED_FACTOR = 0.65;

export interface SafeVicinitySpawnOptions {
  /** Other active players on the map (self is filtered out when
   *  `selfPeerId` matches, via canonicalPeerId). Entries without a
   *  finite x/z are ignored. */
  players: readonly { peerId?: string; x: number; z: number; rttMs?: number | null; direct?: boolean }[];
  selfPeerId?: string | null;
  /** Deterministic variation seed (e.g. a respawn counter) so
   *  consecutive respawns vary their anchor/angle choices. */
  salt?: number | string;
  /** Pre-fetched walls; when omitted, walls are fetched around the
   *  anchor via `getChunksAround(anchor.x, anchor.z, 2)` (radius 2
   *  covers ±96u+ around the anchor, beyond the outermost ring). */
  walls?: readonly WallBox[];
  /** Ids of destroyed arena walls to exclude from legality checks. */
  destroyedWallIds?: ReadonlySet<string>;
  /** Ring radii probed around the anchor, nearest first
   *  (default `SAFE_SPAWN_RADII`). */
  radii?: readonly number[];
  /** Angular candidates per ring (default `SAFE_SPAWN_STEPS`). */
  steps?: number;
  /** Centre-to-wall-face clearance (default `SPAWN_RING_CLEARANCE`). */
  clearance?: number;
  /** Minimum centre distance to any other player
   *  (default `SAFE_SPAWN_MIN_PEER_DISTANCE`). */
  minPeerDistance?: number;
}

export interface SafeVicinitySpawnResult {
  x: number;
  z: number;
  /** The anchor player the spot is centred on; null when solo. */
  anchorPeerId: string | null;
  /** Placement-time anchor pose; null on the solo fallback and on
   *  the all-rings-blocked fallback (mirrors `SpawnNearResult`). */
  anchorPose: { x: number; z: number } | null;
  /** Ring radius actually used; null on fallback. */
  radius: number | null;
  /** Actual distance from the chosen spot to the nearest other
   *  player; null when solo / on fallback (no spot was chosen). */
  minOtherDist: number | null;
  /** True ONLY when no other valid players exist (first player /
   *  solo) or every ring spot was walled/blocked even after the
   *  relaxed crowded-map pass. */
  fallback: boolean;
}

interface SafeVicinityPlayer {
  /** Canonical peer id ('' when the entry carried none). */
  peerId: string;
  x: number;
  z: number;
  rttMs?: number | null;
  direct?: boolean;
}

/**
 * Pick a safe spawn spot in the vicinity (32–92u) of an existing
 * player: wall-free, at least `minPeerDistance` (default 28u) from
 * EVERY other player, and — on the first ring that has any legal
 * spot — the candidate maximising the distance to the nearest other
 * player (ties broken by deterministic scan order), i.e. the
 * quietest pocket near the action. Anchor choice: the
 * lowest-RTT / direct-first player via `pickSpawnAnchor` when any
 * valid player carries a finite RTT; otherwise a deterministic
 * hash pick over the valid players sorted by canonical peer
 * id/coords, so a real existing player is ALWAYS the anchor even
 * before ping measurements complete (relay join / respawn without
 * RTT). Solo (no valid other players) ⇒ centre (0,0), fallback.
 * If a crowd blocks every primary ring spot, a relaxed pass
 * (0.65× min distance on [74, 92, 112]) maximising `minOtherDist`
 * runs before the (0,0) fallback is ever returned. Pure +
 * deterministic (no Math.random/Date): identical inputs ⇒ identical
 * spot on every peer. Unit-tested against the live maze generator.
 */
export function pickSafeVicinitySpawn(opts: SafeVicinitySpawnOptions): SafeVicinitySpawnResult {
  const selfRaw = typeof opts?.selfPeerId === 'string' ? opts.selfPeerId : '';
  const self = selfRaw ? canonicalPeerId(selfRaw) : '';
  const salt = opts?.salt ?? 0;
  const valid: SafeVicinityPlayer[] = [];
  for (const p of opts?.players ?? []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const rawId = typeof p.peerId === 'string' ? p.peerId : '';
    const peerId = rawId ? canonicalPeerId(rawId) : '';
    if (self && peerId && peerId === self) continue;
    valid.push({ peerId, x: p.x, z: p.z, rttMs: p.rttMs, direct: p.direct });
  }
  const soloFallback: SafeVicinitySpawnResult = {
    x: DEFAULT_SPAWN.x,
    z: DEFAULT_SPAWN.z,
    anchorPeerId: null,
    anchorPose: null,
    radius: null,
    minOtherDist: null,
    fallback: true,
  };
  if (valid.length === 0) return soloFallback;

  // Anchor: lowest-RTT (direct-first) via pickSpawnAnchor when any
  // valid player was measured; otherwise a deterministic hash pick
  // over the id/coords-sorted valid players so an unmeasured join
  // (or an RTT-less respawn) still anchors on a real player.
  let anchor: SafeVicinityPlayer | null = null;
  const hasRtt = valid.some((p) => typeof p.rttMs === 'number' && Number.isFinite(p.rttMs) && p.rttMs >= 0);
  if (hasRtt) {
    const picked = pickSpawnAnchor(
      valid.filter((p) => p.peerId).map((p) => ({ peerId: p.peerId, rttMs: p.rttMs, direct: p.direct, x: p.x, z: p.z })),
      selfRaw || null,
    );
    if (picked) anchor = { peerId: picked.peerId, x: picked.x, z: picked.z, rttMs: picked.rttMs, direct: picked.direct };
  }
  if (!anchor) {
    const sorted = [...valid].sort((a, b) =>
      a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : a.x - b.x || a.z - b.z);
    const idx = Math.min(sorted.length - 1, Math.floor(hashSeed(`${self}:${salt}`) * sorted.length));
    anchor = sorted[idx];
  }

  const clearanceRaw = finiteOr(opts.clearance, SPAWN_RING_CLEARANCE);
  const clearance = clearanceRaw >= 0 ? clearanceRaw : SPAWN_RING_CLEARANCE;
  const minRaw = finiteOr(opts.minPeerDistance, SAFE_SPAWN_MIN_PEER_DISTANCE);
  const minPeerDistance = minRaw >= 0 ? minRaw : SAFE_SPAWN_MIN_PEER_DISTANCE;
  const steps = Math.max(1, opts.steps !== undefined && Number.isFinite(opts.steps) ? Math.floor(opts.steps) : SAFE_SPAWN_STEPS);
  const radii = (opts.radii ?? SAFE_SPAWN_RADII).filter((r) => Number.isFinite(r) && r > 0);

  let walls: readonly WallBox[] = opts.walls ?? getChunksAround(anchor.x, anchor.z, 2).flatMap(([cx, cz]) => getChunkWalls(cx, cz));
  if (opts.destroyedWallIds && opts.destroyedWallIds.size > 0) {
    const destroyed = opts.destroyedWallIds;
    walls = walls.filter((w) => !destroyed.has(w.id));
  }

  const phase = hashSeed(`${anchor.peerId}:${self}:${salt}`) * Math.PI * 2;
  const scan = (ringRadii: readonly number[], effectiveMin: number): { x: number; z: number; radius: number; minOtherDist: number } | null => {
    for (const radius of ringRadii) {
      let best: { x: number; z: number; radius: number; minOtherDist: number } | null = null;
      for (let k = 0; k < steps; k++) {
        const angle = phase + (k * 2 * Math.PI) / steps;
        const cx = anchor.x + Math.cos(angle) * radius;
        const cz = anchor.z + Math.sin(angle) * radius;
        if (pointInsideWall(cx, cz, walls, clearance)) continue;
        let minOtherDist = Infinity;
        let clear = true;
        for (const p of valid) {
          const d = Math.hypot(cx - p.x, cz - p.z);
          if (d < minOtherDist) minOtherDist = d;
          if (d < effectiveMin) clear = false;
        }
        if (!clear) continue;
        // Quietest pocket on this ring: strictly greater wins, so
        // ties keep the earliest candidate in deterministic scan order.
        if (!best || minOtherDist > best.minOtherDist) best = { x: cx, z: cz, radius, minOtherDist };
      }
      if (best) return best;
    }
    return null;
  };

  const hit = scan(radii, minPeerDistance)
    ?? (minPeerDistance > 0 ? scan(SAFE_SPAWN_RELAXED_RADII, minPeerDistance * SAFE_SPAWN_RELAXED_FACTOR) : null);
  if (!hit) {
    // Every ring spot walled/blocked (even relaxed): centre fallback,
    // but the anchor id is still reported so probes can distinguish
    // "solo" from "nowhere legal near a real peer" (mirrors
    // spawnNearClosestPeer).
    return {
      x: DEFAULT_SPAWN.x,
      z: DEFAULT_SPAWN.z,
      anchorPeerId: anchor.peerId || null,
      anchorPose: null,
      radius: null,
      minOtherDist: null,
      fallback: true,
    };
  }
  return {
    x: hit.x,
    z: hit.z,
    anchorPeerId: anchor.peerId || null,
    anchorPose: { x: anchor.x, z: anchor.z },
    radius: hit.radius,
    minOtherDist: hit.minOtherDist,
    fallback: false,
  };
}

/**
 * Should a freshly joining player relocate to the safe vicinity
 * spot next to `anchorPeerId`? Pure helper, safe to call on both
 * peers: the veteran never moves, the newcomer always does, and a
 * simultaneous fresh join breaks the tie deterministically.
 *  - Self already drove away from (0,0) (`|selfPos| >= originRadius`,
 *    default 12) ⇒ false — never yank an already-playing veteran.
 *  - Anchor already away from (0,0) ⇒ true — a newcomer joining an
 *    existing player ALWAYS relocates into their vicinity (never
 *    the 50/50 peerId luck of the close-ring pair rule).
 *  - Both still near (0,0) (simultaneous fresh join) ⇒
 *    `shouldPlaceNearAnchor(selfPeerId, anchorPeerId)`, so exactly
 *    one of the pair steps out while the other stays at (0,0).
 */
export function shouldMoveOnInitialJoin(args: {
  selfPeerId: string;
  anchorPeerId: string;
  selfPos: { x: number; z: number };
  anchorPos: { x: number; z: number };
  originRadius?: number;
}): boolean {
  const radiusRaw = finiteOr(args?.originRadius, 12);
  const originRadius = radiusRaw >= 0 ? radiusRaw : 12;
  const selfDist = Math.hypot(args?.selfPos?.x ?? Number.NaN, args?.selfPos?.z ?? Number.NaN);
  if (Number.isFinite(selfDist) && selfDist >= originRadius) return false;
  const anchorDist = Math.hypot(args?.anchorPos?.x ?? Number.NaN, args?.anchorPos?.z ?? Number.NaN);
  if (Number.isFinite(anchorDist) && anchorDist >= originRadius) return true;
  return shouldPlaceNearAnchor(args?.selfPeerId, args?.anchorPeerId);
}
