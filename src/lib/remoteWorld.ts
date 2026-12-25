// Pure bookkeeping for remote (networked) tanks: who is known, their
// snapshot streams, and who has gone silent. No React/three — unit-tested.

import { canonicalPeerId } from './peerId';
import { SnapshotBuffer, type PoseSnapshot, type StateMessage } from './protocol';

export interface RemoteTank {
  peerId: string;
  name: string;
  color: string;
  buffer: SnapshotBuffer;
  /** performance.now() ms of the last received state message */
  lastSeenMs: number;
  hp: number;
  alive: boolean;
  xp: number;
}

export const REMOTE_TIMEOUT_MS = 20000; // BUG-QA-963-2 (QA @9638425 cross-host): 6s pruned a
// still-connected peer once its direct webrtc conn closed and the
// mesh-publish leg (floodPublish:false) starved state ticks past 6s —
// the sky leg LOST a roster entry castle kept via circuit-relay.
// 20s spans several gossipsub heartbeat/graft cycles on the healthy
// relay leg; a genuinely gone peer vanishes <=20s later (was 6s) —
// acceptable for fairness (its tank freezes meanwhile anyway).
// BUG-QA-19-2 (QA @19ce341, at BOTH 6s and 20s): the losing cross-host
// leg STILL pruned a live peer ~2min in while the reciprocal leg held
// it — silence alone cannot distinguish "mesh starved but connected"
// from "gone". The prune therefore takes the transport-level live
// evidence set (`connectedPlayerPeerIds` in netClient.ts: direct
// conns ∪ mesh ∪ topic subscribers) and DEFERS a silent peer that is
// still named there — but only for a bounded grace (`REMOTE_CONNECTED_GRACE_MS`),
// after which even a connected-but-silent peer prunes (a wedged mesh
// must not pin a ghost forever). `bye` still removes immediately.
/** Extra silence budget for a peer that is still transport-connected
 *  but stopped publishing state (BUG-QA-19-2). Total worst-case
 *  silence before prune for a connected ghost = TIMEOUT + GRACE. */
export const REMOTE_CONNECTED_GRACE_MS = 60000;
/** Conn-class snapshot for ONE peer at prune time (#29953790
 *  follow-up): structural copy of netClient's `PeerConnEvidence`
 *  (kept local so this module stays dependency-free; GameScene
 *  passes `netClient.connEvidence()` rows straight through). */
export interface PruneConnEvidence { peerId: string; transports: string[]; direct: boolean; directWebrtc: boolean; limited: boolean; limitSecondsLeft: number | null; limitBytesLeft: number | null; }
/** Prune verdict for ONE roster entry. `prune` keeps its public shape
 *  (removed ids) and ALSO records the newest verdict here so QA /
 *  diagnostics can read WHY (timeout vs deferred-connected vs
 *  connected-grace-expired) — QA @19ce341 asked for prune-reason +
 *  last-seen-age instrumentation on the probe-visible status.
 *  `conn` (#29956390): the peer's transport evidence AT PRUNE TIME
 *  (direct vs limited-relayed + live limit countdown) so a
 *  cross-host hold can correlate a roster loss with a relayed leg
 *  hitting the Circuit Relay v2 120s cutoff in ONE probe read
 *  (#29953790 clue) instead of joining two probes by eye. `null`
 *  = no live conn row for that peer (honest absence, never a
 *  fabricated row). Diagnostic only — no prune logic reads it. */
export interface PruneDecision { peerId: string; removed: boolean; reason: 'timeout' | 'connected-deferred' | 'connected-grace-expired'; silentMs: number; conn?: PruneConnEvidence | null; }
/** Should a peer silent for `silentMs` prune, given it is still
 *  transport-connected? (BUG-QA-19-2). Pure: connected peers get the
 *  grace extension; the grace is measured from the FIRST
 *  timeout-crossing (silentMs - timeoutMs), so a peer that stays
 *  connected-but-silent prunes exactly once, when the grace lapses.
 *  Non-finite/negative inputs do not defer (a still-connected peer
 *  with a broken clock prunes at the plain timeout). */
export function decidePrune(silentMs: number, connected: boolean, timeoutMs: number = REMOTE_TIMEOUT_MS, graceMs: number = REMOTE_CONNECTED_GRACE_MS): PruneDecision['reason'] {
  if (!Number.isFinite(silentMs) || silentMs < 0) return 'timeout';
  if (silentMs <= timeoutMs) return 'connected-deferred';
  if (!connected) return 'timeout';
  if (!Number.isFinite(graceMs) || graceMs < 0) return 'timeout';
  return silentMs - timeoutMs > graceMs ? 'connected-grace-expired' : 'connected-deferred';
}

export interface RemotePose {
  tank: RemoteTank;
  pose: PoseSnapshot;
}

export class RemoteWorld {
  private tanks = new Map<string, RemoteTank>();
  /** Per-tank scratch poses for the zero-alloc paths (`posesInto` /
   *  `forEachPose`): reused every frame so a render loop allocates
   *  nothing. Keyed by canonical peerId; slots for pruned peers are
   *  dropped in `prune`/`remove`/`clear` so the map stays roster-sized.
   *  NEVER handed out by `poses()` — that legacy path allocates fresh
   *  objects because existing callers hold the returned pose past the
   *  frame (GameScene reads `.find(...)?.pose` after building the list). */
  private poseScratch = new Map<string, PoseSnapshot>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  applyState(m: StateMessage): void {
    // QA BUG-11: key by CANONICAL id — the same peer may arrive in
    // bare-base58 (`12D3…`) and CID/base32 (`bagqbe…`) spellings;
    // keying raw strings made one peer two roster entries (ghosts,
    // over-count) and left the stale spelling unprunable.
    const peerId = canonicalPeerId(m.peerId);
    // Stale/duplicate seq (#29953662 Lane 0): SnapshotBuffer.push drops
    // seq <= last INSIDE the buffer, but roster fields were mutated
    // BEFORE that check — a reordered/relayed old `state` rolled back
    // hp/alive/name and refreshed lastSeenMs (peer never prunes), while
    // its pose was correctly ignored. Check seq against the buffer's
    // latest here first: a non-advancing seq changes NOTHING. A NEW
    // peer's first state always advances (empty buffer, latest null).
    const existing = this.tanks.get(peerId);
    const lastSeq = existing?.buffer.latest?.seq;
    if (lastSeq !== undefined && m.seq <= lastSeq) return;
    let t = existing;
    if (!t) {
      t = {
        peerId,
        name: m.name,
        color: m.color,
        buffer: new SnapshotBuffer(),
        lastSeenMs: 0,
        hp: m.hp,
        alive: m.alive,
        xp: typeof m.xp === 'number' && Number.isFinite(m.xp) ? Math.max(0, Math.round(m.xp)) : 0,
      };
      this.tanks.set(peerId, t);
    }
    t.name = m.name;
    t.color = m.color;
    t.hp = m.hp;
    t.alive = m.alive;
    if (typeof m.xp === 'number' && Number.isFinite(m.xp)) {
      t.xp = Math.max(0, Math.round(m.xp));
    }
    // One receive-time read serves both liveness and clock alignment:
    // the buffer translates the sender's `performance.now()` domain
    // into ours (see SnapshotBuffer.push) so `sample(now)` never
    // compares two tabs' unrelated clocks.
    const now = this.now();
    t.lastSeenMs = now;
    t.buffer.push(m, now);
  }

  remove(peerId: string): boolean {
    const key = canonicalPeerId(peerId);
    this.poseScratch.delete(key);
    return this.tanks.delete(key);
  }

  /** Newest prune verdicts (BUG-QA-19-2 diagnostics): one entry per
   *  tank examined by the last `prune()` call, with its silence age
   *  and the reason it was kept/dropped. GameScene exposes this on
   *  the `__tank2tankRemotePrune` probe so QA's cross-host run can
   *  read the losing leg's last-seen age at hold end instead of
   *  inferring it. */
  lastPruneDecisions: PruneDecision[] = [];

  /** Drop tanks not heard from within `timeoutMs`. `connectedPeerIds`
   *  (transport-level evidence, netClient.connectedPlayerPeerIds)
   *  defers a silent-but-connected peer for up to
   *  `REMOTE_CONNECTED_GRACE_MS` past the timeout (BUG-QA-19-2).
   *  `connEvidence` (netClient.connEvidence, #29953790) is stamped
   *  onto each verdict's `conn` field for diagnosis only — it never
   *  influences the decision. Returns removed ids. */
  prune(timeoutMs = REMOTE_TIMEOUT_MS, connectedPeerIds?: ReadonlySet<string> | readonly string[], connEvidence?: readonly PruneConnEvidence[] | null): string[] {
    const now = this.now();
    const gone: string[] = [];
    const connected = connectedPeerIds ? new Set([...connectedPeerIds].map((id) => canonicalPeerId(id))) : null;
    const connByPeer = connEvidence && connEvidence.length > 0 ? new Map(connEvidence.map((e) => [canonicalPeerId(e.peerId), e] as const)) : null;
    const decisions: PruneDecision[] = [];
    for (const [id, t] of this.tanks) {
      const silentMs = now - t.lastSeenMs;
      const isConnected = connected?.has(id) ?? false;
      const conn = connByPeer?.get(id) ?? null;
      if (silentMs > timeoutMs) {
        const reason = connected ? decidePrune(silentMs, isConnected, timeoutMs) : 'timeout';
        if (reason === 'connected-deferred') {
          decisions.push({ peerId: id, removed: false, reason, silentMs, conn });
          continue;
        }
        this.tanks.delete(id);
        this.poseScratch.delete(id);
        gone.push(id);
        decisions.push({ peerId: id, removed: true, reason, silentMs, conn });
      } else {
        decisions.push({ peerId: id, removed: false, reason: 'connected-deferred', silentMs, conn });
      }
    }
    this.lastPruneDecisions = decisions;
    return gone;
  }

  /** All currently known remote tanks with a sampled pose (null while empty).
   *  Allocates a fresh array + fresh pose objects on every call — kept
   *  deliberately: existing callers (GameScene `.find()?.pose`, RemoteTanks
   *  frame loop) may hold a returned pose past the call, so reusing the
   *  scratch slots here would silently mutate their snapshots. Per-frame
   *  render loops that consume poses synchronously should use
   *  `forEachPose` (or `posesInto`) instead — zero allocation. */
  poses(nowMs = this.now()): RemotePose[] {
    const out: RemotePose[] = [];
    for (const tank of this.tanks.values()) {
      const pose = tank.buffer.sample(nowMs);
      if (pose) out.push({ tank, pose });
    }
    return out;
  }

  private scratchPose(tank: RemoteTank): PoseSnapshot {
    let pose = this.poseScratch.get(tank.peerId);
    if (!pose) {
      pose = {} as PoseSnapshot;
      this.poseScratch.set(tank.peerId, pose);
    }
    return pose;
  }

  /** Zero-allocation variant of `poses()`: samples into per-tank scratch
   *  pose slots (and, when `out` is given, reuses its entry objects,
   *  growing it only when the roster outgrows it) and returns the filled
   *  array. The returned entries/poses are REUSED next call — consume
   *  them synchronously; do not retain across frames (use `poses()`
   *  when a pose must outlive the call). */
  posesInto(atMs = this.now(), out?: RemotePose[]): RemotePose[] {
    const result = out ?? [];
    let i = 0;
    for (const tank of this.tanks.values()) {
      const pose = tank.buffer.sample(atMs, this.scratchPose(tank));
      if (!pose) continue;
      const entry = result[i] ?? ({} as RemotePose);
      entry.tank = tank;
      entry.pose = pose;
      result[i] = entry;
      i += 1;
    }
    result.length = i;
    return result;
  }

  /** Zero-allocation iteration over sampled poses: `fn(tank, pose)` runs
   *  synchronously per tank with a reused scratch pose per peer. The
   *  pose is only valid inside the callback. Same values as `poses()`. */
  forEachPose(atMs: number, fn: (tank: RemoteTank, pose: PoseSnapshot) => void): void;
  forEachPose(fn: (tank: RemoteTank, pose: PoseSnapshot) => void): void;
  forEachPose(atMsOrFn: number | ((tank: RemoteTank, pose: PoseSnapshot) => void), fn?: (tank: RemoteTank, pose: PoseSnapshot) => void): void {
    const atMs = typeof atMsOrFn === 'number' ? atMsOrFn : this.now();
    const cb = typeof atMsOrFn === 'function' ? atMsOrFn : fn;
    if (!cb) return;
    for (const tank of this.tanks.values()) {
      const pose = tank.buffer.sample(atMs, this.scratchPose(tank));
      if (pose) cb(tank, pose);
    }
  }

  list(): RemoteTank[] {
    return [...this.tanks.values()];
  }

  get(peerId: string): RemoteTank | undefined {
    return this.tanks.get(canonicalPeerId(peerId));
  }

  get size(): number {
    return this.tanks.size;
  }

  clear(): void {
    this.tanks.clear();
    this.poseScratch.clear();
  }
}
