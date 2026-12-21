// Pure ephemeral relay + rolling browser greeter pool + peer-assisted
// introduction (S4).
//
// Problem: a single relay (`skyloft`) has a ~3,000 reservation ceiling.
// If every browser held a permanent 1-hour Circuit Relay v2 reservation
// the relay saturates long before the game does. Instead:
//
//   * NORMAL players hold NO permanent relay reservation. A newcomer
//     bootstraps through `skyloft` only briefly; once it has >= 3
//     direct WebRTC peers it RELEASES the relay (`release-relay`) and
//     is reachable peer-to-peer. If its direct mesh collapses below
//     the self-heal floor (2) it re-acquires a *temporary* reservation
//     (`hold-self-heal`), otherwise it just holds the bootstrap path.
//   * A SMALL, ROTATING set of browsers act as GREETERS per
//     288u × 288u region (3×3 spatial shards): K_MIN..K_MAX per region,
//     each accepting at most 25 direct fan-in peers, serving a timed
//     shift (4 min) whose last 30s are a zero-gap DRAINING handoff
//     (replacements elect while the outgoing greeter still serves).
//     Greeters DO hold a relay reservation for their shift — that is
//     the ephemeral-re 비롯해 ход: reservations exist only for the
//     few greeters, only for their shift, and rotate across browsers.
//   * Self-election is deterministic-hash based (score in [0,1) over
//     peerId+region+epoch) with a deterministic election delay, so
//     100 eligible browsers do NOT elect simultaneously — the lowest
//     scores wait least, elect first, and the deficit closes.
//
// Pure and clock-injectable: every time-dependent decision takes an
// explicit `nowMs`. No timers, no I/O, no randomness. Network wiring
// (`netClient.ts`) lands in Phase 2; this module is the decision core.

import { canonicalPeerId } from './peerId';

/** World size of one greeter region (3×3 spatial shards of 96u). */
export const GREETER_REGION_WORLD = 288;
/** Minimum active greeters per region before members self-elect. */
export const GREETER_K_MIN = 2;
/** Maximum active greeters per region (soft ceiling on elections). */
export const GREETER_K_MAX = 6;
/** Hard cap on direct (fan-in) peers per greeter. */
export const GREETER_MAX_FAN_IN = 25;
/** One greeter shift: 4 minutes. */
export const GREETER_SHIFT_MS = 240_000;
/** Final portion of a shift spent draining (zero-gap handoff). */
export const GREETER_DRAIN_MS = 30_000;
/** Minimum draining time before an early (replacement-driven) retire. */
export const GREETER_DRAIN_MIN_MS = 5_000;
/** Eligibility floor: a browser must be up at least this long. */
export const GREETER_MIN_UPTIME_MS = 30_000;
/** Eligibility floor (greeter OR relay-drop): direct WebRTC peers. */
export const GREETER_MIN_DIRECT_PEERS = 3;
/** If direct peers drop below this after releasing, self-heal relay. */
export const RELAY_SELF_HEAL_DIRECT_FLOOR = 2;
/** Silent greeter records are pruned after this long. */
export const GREETER_TTL_MS = 35_000;
/** Greeter announcement heartbeat cadence. */
export const GREETER_HEARTBEAT_MS = 12_000;
/** Default number of peer-introduction candidates handed to a newcomer. */
export const DEFAULT_MAX_INTROS = 5;

export interface GreeterRecord {
  peerId: string;
  region: string;
  directPeers: number;
  maxFanIn: number;
  draining: boolean;
  multiaddrs: string[];
  lastSeenMs: number;
}

export type RelayLifecycleAction =
  | 'hold-bootstrap'
  | 'hold-greeter'
  | 'hold-self-heal'
  | 'release-relay';

export type GreeterRole = 'member' | 'greeter-active' | 'greeter-draining';

export interface GreeterDecision {
  role: GreeterRole;
  relayAction: RelayLifecycleAction;
  shouldAnnounce: boolean;
  region: string;
  /** Observed non-draining greeters in the region, excluding self. */
  activeGreetersInRegion: number;
  /** Deterministic election delay (ms) while a candidacy is pending;
   *  0 when not pending. Lets callers stagger dials/announces. */
  electionDelayMs?: number;
  /** Deterministic greeter score in [0,1) for this peer/region/epoch. */
  electionScore?: number;
}

export interface GreeterRoleInput {
  selfPeerId: string;
  region: string;
  directWebrtcPeers: number;
  uptimeMs: number;
  tabVisible: boolean;
  nowMs: number;
}

export interface KnownPeerForIntro {
  peerId: string;
  x: number;
  z: number;
  multiaddrs: string[];
}

export interface PeerIntroCandidate {
  peerId: string;
  multiaddrs: string[];
  x: number;
  z: number;
}

const finiteOr = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const nonNegative = (v: unknown, fallback: number): number => {
  const n = finiteOr(v, fallback);
  return n >= 0 ? n : fallback;
};

/** Canonical id or '' for junk input. */
const canon = (raw: unknown): string =>
  typeof raw === 'string' && raw ? canonicalPeerId(raw) : '';

/** Greeter region key for a world position: `"r:<rx>,<rz>"` over
 *  `GREETER_REGION_WORLD`-sized cells (3×3 spatial shards). Pure. */
export function regionKeyFor(x: number, z: number, regionWorld: number = GREETER_REGION_WORLD): string {
  const size = typeof regionWorld === 'number' && Number.isFinite(regionWorld) && regionWorld > 0
    ? regionWorld
    : GREETER_REGION_WORLD;
  const rx = Math.floor(finiteOr(x, 0) / size);
  const rz = Math.floor(finiteOr(z, 0) / size);
  return `r:${rx},${rz}`;
}

/** Deterministic greeter-election score in [0,1): FNV-1a over
 *  canonicalPeerId|region|epoch with a murmur-style finalizer (raw
 *  FNV low bits correlate badly across similar ids). Same inputs →
 *  same score on every peer; a new epoch rotates the winner set
 *  cleanly instead of pinning greeter duty to the same browsers. */
export function deterministicGreeterScore(peerId: string, region: string, epoch: number): number {
  const text = `${canon(peerId)}|${typeof region === 'string' ? region : ''}|${Math.floor(finiteOr(epoch, 0))}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Epoch index for candidacy at `nowMs` (one epoch per shift length). */
export function greeterEpochFor(nowMs: number): number {
  return Math.floor(finiteOr(nowMs, 0) / GREETER_SHIFT_MS);
}

function copyRecord(rec: GreeterRecord): GreeterRecord {
  return { ...rec, multiaddrs: [...rec.multiaddrs] };
}

function normalizeRecord(rec: GreeterRecord): GreeterRecord | null {
  if (!rec || typeof rec !== 'object') return null;
  const peerId = canon(rec.peerId);
  if (!peerId) return null;
  const maxFanInRaw = finiteOr(rec.maxFanIn, GREETER_MAX_FAN_IN);
  return {
    peerId,
    region: typeof rec.region === 'string' && rec.region ? rec.region : regionKeyFor(0, 0),
    directPeers: Math.max(0, Math.floor(nonNegative(rec.directPeers, 0))),
    maxFanIn: maxFanInRaw > 0 ? Math.floor(maxFanInRaw) : GREETER_MAX_FAN_IN,
    draining: rec.draining === true,
    multiaddrs: Array.isArray(rec.multiaddrs)
      ? rec.multiaddrs.filter((m): m is string => typeof m === 'string' && m.length > 0)
      : [],
    lastSeenMs: finiteOr(rec.lastSeenMs, 0),
  };
}

const byLoadThenId = (a: GreeterRecord, b: GreeterRecord): number =>
  (a.directPeers - b.directPeers) || (a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0);

const isStale = (rec: GreeterRecord, nowMs: number): boolean =>
  Number.isFinite(nowMs) && nowMs - rec.lastSeenMs > GREETER_TTL_MS;

/**
 * Peer-assisted introduction: when a peer enters a cell (or joins via
 * a greeter), pick the closest known peers — excluding the newcomer
 * itself and anyone without a dialable multiaddr — to hand over as
 * WebRTC introduction candidates. With no newcomer position, falls
 * back to deterministic peer-id order (all distances unknown).
 * Duplicate spellings of the same peer collapse to one candidate.
 * Pure + clock-free.
 */
export function pickPeerIntroCandidates(
  newcomerPeerId: string,
  newcomerPos: { x: number; z: number } | null,
  knownPeers: readonly KnownPeerForIntro[],
  maxIntros: number = DEFAULT_MAX_INTROS,
): PeerIntroCandidate[] {
  const self = canon(newcomerPeerId);
  const limitRaw = Math.floor(finiteOr(maxIntros, DEFAULT_MAX_INTROS));
  if (limitRaw <= 0 || !Array.isArray(knownPeers)) return [];
  const hasPos = !!newcomerPos && Number.isFinite(newcomerPos.x) && Number.isFinite(newcomerPos.z);
  const seen = new Set<string>();
  const scored: { cand: PeerIntroCandidate; dist: number }[] = [];
  for (const p of knownPeers) {
    if (!p || typeof p !== 'object') continue;
    const id = canon(p.peerId);
    if (!id || id === self || seen.has(id)) continue;
    const addrs: string[] = [];
    if (Array.isArray(p.multiaddrs)) {
      for (const m of p.multiaddrs) {
        if (typeof m === 'string' && m.length > 0) addrs.push(m);
      }
    }
    if (addrs.length === 0) continue;
    seen.add(id);
    const x = finiteOr(p.x, Number.NaN);
    const z = finiteOr(p.z, Number.NaN);
    const dist = hasPos && Number.isFinite(x) && Number.isFinite(z)
      ? Math.hypot(x - newcomerPos.x, z - newcomerPos.z)
      : Number.POSITIVE_INFINITY;
    scored.push({ cand: { peerId: id, multiaddrs: [...addrs], x, z }, dist });
  }
  scored.sort((a, b) => {
    if (a.dist !== b.dist) return a.dist - b.dist;
    return a.cand.peerId < b.cand.peerId ? -1 : a.cand.peerId > b.cand.peerId ? 1 : 0;
  });
  return scored.slice(0, limitRaw).map((s) => s.cand);
}

/**
 * Rolling greeter pool + local role/relay state machine.
 *
 * Pool side: stores observed `GreeterRecord`s (one per peer, latest
 * wins), prunes silent ones after `GREETER_TTL_MS`, and ranks healthy
 * greeters for dialing. Role side: tracks THIS peer's shift start,
 * draining start, last announce and relay-release latch, emitting a
 * `GreeterDecision` per `evaluateRole` call. Stateful by design (it
 * IS the machine), but with no timers/I/O of its own.
 */
export class GreeterPool {
  private readonly records = new Map<string, GreeterRecord>();

  private roleState: GreeterRole = 'member';
  private shiftStartedAtMs: number | null = null;
  private drainingStartedAtMs: number | null = null;
  private lastAnnounceMs: number | null = null;
  private hasReleasedRelay = false;
  private pendingElection: { region: string; epoch: number; sinceMs: number; delayMs: number; score: number } | null = null;

  /** Current local role (member / greeter-active / greeter-draining). */
  get currentRole(): GreeterRole {
    return this.roleState;
  }

  /** Shift start of the current greeter term, or null as a member. */
  get currentShiftStartedAtMs(): number | null {
    return this.shiftStartedAtMs;
  }

  observeGreeter(rec: GreeterRecord): void {
    const normalized = normalizeRecord(rec);
    if (!normalized) return;
    this.records.set(normalized.peerId, normalized);
  }

  removeGreeter(peerId: string): void {
    const id = canon(peerId);
    if (id) this.records.delete(id);
  }

  /** Drop greeters silent for > `GREETER_TTL_MS`; returns removed ids (sorted). */
  prune(nowMs: number): string[] {
    if (!Number.isFinite(nowMs)) return [];
    const removed: string[] = [];
    for (const [id, rec] of this.records) {
      if (isStale(rec, nowMs)) {
        this.records.delete(id);
        removed.push(id);
      }
    }
    removed.sort();
    return removed;
  }

  /** Healthy greeters in `region`: non-draining, under their fan-in
   *  cap, not stale — sorted by lowest `directPeers`, then peer id. */
  activeGreeters(region: string, nowMs: number): GreeterRecord[] {
    const out: GreeterRecord[] = [];
    for (const rec of this.records.values()) {
      if (rec.region !== region) continue;
      if (rec.draining) continue;
      if (rec.directPeers >= rec.maxFanIn) continue;
      if (isStale(rec, nowMs)) continue;
      out.push(copyRecord(rec));
    }
    out.sort(byLoadThenId);
    return out;
  }

  /** Up to `count` greeters to dial for a newcomer in `region`:
   *  local healthy greeters first, then healthy greeters in any other
   *  region (the fallback when the local region has none), then any
   *  remaining (draining/at-cap) records. Excludes self and stale
   *  records; each tier is least-loaded first. */
  pickGreetersToDial(region: string, selfPeerId: string, count: number, nowMs: number): GreeterRecord[] {
    const limit = Math.floor(finiteOr(count, 0));
    if (limit <= 0) return [];
    const self = canon(selfPeerId);
    const healthyLocal: GreeterRecord[] = [];
    const healthyRemote: GreeterRecord[] = [];
    const otherLocal: GreeterRecord[] = [];
    const otherRemote: GreeterRecord[] = [];
    for (const rec of this.records.values()) {
      if (rec.peerId === self) continue;
      if (isStale(rec, nowMs)) continue;
      const healthy = !rec.draining && rec.directPeers < rec.maxFanIn;
      const local = rec.region === region;
      if (local && healthy) healthyLocal.push(rec);
      else if (!local && healthy) healthyRemote.push(rec);
      else if (local) otherLocal.push(rec);
      else otherRemote.push(rec);
    }
    healthyLocal.sort(byLoadThenId);
    healthyRemote.sort(byLoadThenId);
    otherLocal.sort(byLoadThenId);
    otherRemote.sort(byLoadThenId);
    const ranked = [...healthyLocal, ...healthyRemote, ...otherLocal, ...otherRemote];
    return ranked.slice(0, limit).map(copyRecord);
  }

  /** Peer-assisted intro candidates (delegates to the pure helper). */
  pickPeerIntroCandidates(
    newcomerPeerId: string,
    newcomerPos: { x: number; z: number } | null,
    knownPeers: readonly KnownPeerForIntro[],
    maxIntros?: number,
  ): PeerIntroCandidate[] {
    return pickPeerIntroCandidates(newcomerPeerId, newcomerPos, knownPeers, maxIntros ?? DEFAULT_MAX_INTROS);
  }

  /**
   * Advance the local role/relay machine by one evaluation.
   *
   * Transitions:
   *  - greeter-active → greeter-draining when the shift enters its
   *    final `GREETER_DRAIN_MS`, the tab hides, or fan-in saturates.
   *    Relay stays `hold-greeter`; `shouldAnnounce` fires so the
   *    draining record propagates and replacements elect cleanly.
   *  - greeter-draining → member when the full shift elapsed, or
   *    when replacements pushed the active count to `GREETER_K_MIN`
   *    after at least 5s of draining (zero-gap handoff complete).
   *  - member → greeter-active when eligible (uptime ≥ 30s, tab
   *    visible, ≥ 3 and < 25 direct peers), the region is below
   *    `GREETER_K_MIN` healthy greeters, and this peer's deterministic
   *    election delay has elapsed (anti-thundering-herd jitter).
   *
   * Relay lifecycle (evaluated after any transition):
   *  greeter (either phase) → `hold-greeter`; else ≥ 3 direct peers →
   *  `release-relay` (the skyloft ceiling fix); else previously
   *  released AND < 2 direct peers → `hold-self-heal`; else
   *  `hold-bootstrap`.
   */
  evaluateRole(input: GreeterRoleInput): GreeterDecision {
    const selfPeerId = canon(input?.selfPeerId);
    const region = typeof input?.region === 'string' && input.region ? input.region : regionKeyFor(0, 0);
    const nowMs = finiteOr(input?.nowMs, 0);
    const directWebrtcPeers = Math.max(0, Math.floor(nonNegative(input?.directWebrtcPeers, 0)));
    const uptimeMs = nonNegative(input?.uptimeMs, 0);
    const tabVisible = input?.tabVisible === true;

    this.prune(nowMs);
    const activeOthers = this.activeGreeters(region, nowMs).filter((r) => r.peerId !== selfPeerId);
    let activeCount = activeOthers.length;

    let transitioned = false;
    let electionDelayMs = 0;
    let electionScore: number | undefined;

    if (this.roleState === 'greeter-active') {
      if (this.shiftStartedAtMs === null) this.shiftStartedAtMs = nowMs;
      const shiftElapsed = nowMs - this.shiftStartedAtMs;
      if (
        shiftElapsed >= GREETER_SHIFT_MS - GREETER_DRAIN_MS ||
        !tabVisible ||
        directWebrtcPeers >= GREETER_MAX_FAN_IN
      ) {
        this.roleState = 'greeter-draining';
        this.drainingStartedAtMs = nowMs;
        transitioned = true;
      }
    }

    if (this.roleState === 'greeter-draining') {
      if (this.shiftStartedAtMs === null) this.shiftStartedAtMs = nowMs;
      if (this.drainingStartedAtMs === null) this.drainingStartedAtMs = nowMs;
      const shiftElapsed = nowMs - this.shiftStartedAtMs;
      const drainingElapsed = nowMs - this.drainingStartedAtMs;
      const replaced = activeCount >= GREETER_K_MIN && drainingElapsed >= GREETER_DRAIN_MIN_MS;
      if (shiftElapsed >= GREETER_SHIFT_MS || replaced) {
        this.roleState = 'member';
        this.shiftStartedAtMs = null;
        this.drainingStartedAtMs = null;
        this.pendingElection = null;
        transitioned = true;
      }
    }

    if (this.roleState === 'member' && !transitioned) {
      const eligible =
        uptimeMs >= GREETER_MIN_UPTIME_MS &&
        tabVisible &&
        directWebrtcPeers >= GREETER_MIN_DIRECT_PEERS &&
        directWebrtcPeers < GREETER_MAX_FAN_IN;
      const deficit = activeCount < GREETER_K_MIN && activeCount < GREETER_K_MAX;
      if (eligible && deficit && selfPeerId) {
        const epoch = greeterEpochFor(nowMs);
        const score = deterministicGreeterScore(selfPeerId, region, epoch);
        electionScore = score;
        const delayMs = Math.floor(score * GREETER_HEARTBEAT_MS);
        if (
          !this.pendingElection ||
          this.pendingElection.region !== region ||
          this.pendingElection.epoch !== epoch
        ) {
          this.pendingElection = { region, epoch, sinceMs: nowMs, delayMs, score };
        }
        const waited = nowMs - this.pendingElection.sinceMs;
        if (waited >= this.pendingElection.delayMs) {
          this.roleState = 'greeter-active';
          this.shiftStartedAtMs = nowMs;
          this.drainingStartedAtMs = null;
          this.pendingElection = null;
          transitioned = true;
          electionDelayMs = 0;
          // We are now an active greeter in the region; report the
          // count including self-elected presence for the caller.
          activeCount = activeOthers.length + 1;
        } else {
          electionDelayMs = this.pendingElection.delayMs - waited;
        }
      } else {
        this.pendingElection = null;
      }
    } else if (this.roleState === 'member') {
      // Just retired this call: do not re-elect in the same breath.
      this.pendingElection = null;
    }

    // --- Relay lifecycle -------------------------------------------------
    let relayAction: RelayLifecycleAction;
    if (this.roleState === 'greeter-active' || this.roleState === 'greeter-draining') {
      relayAction = 'hold-greeter';
    } else if (directWebrtcPeers >= GREETER_MIN_DIRECT_PEERS) {
      relayAction = 'release-relay';
      this.hasReleasedRelay = true;
    } else if (this.hasReleasedRelay && directWebrtcPeers < RELAY_SELF_HEAL_DIRECT_FLOOR) {
      relayAction = 'hold-self-heal';
    } else {
      relayAction = 'hold-bootstrap';
    }

    // --- Announce decision ----------------------------------------------
    const heartbeatDue =
      this.roleState !== 'member' &&
      (this.lastAnnounceMs === null || nowMs - this.lastAnnounceMs >= GREETER_HEARTBEAT_MS);
    const shouldAnnounce = transitioned || heartbeatDue;
    if (shouldAnnounce) this.lastAnnounceMs = nowMs;

    const decision: GreeterDecision = {
      role: this.roleState,
      relayAction,
      shouldAnnounce,
      region,
      activeGreetersInRegion: activeCount,
    };
    if (electionScore !== undefined) decision.electionScore = electionScore;
    if (this.roleState === 'member') decision.electionDelayMs = electionDelayMs;
    return decision;
  }
}
