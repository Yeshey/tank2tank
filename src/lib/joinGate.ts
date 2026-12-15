// JOINING GATE (human 2026-12-15 ~16:20 CET, Lane 0 #29953766):
// Start Game used to mount the arena immediately while the pill said
// P2P CONNECTING — the tank rendered and took input against local
// dummies while state publishing silently waited for a peerId (a
// "silent half-connected tank"). This module is the honest join
// state machine behind the fix: explicit stages
//   scene -> node -> bootstrap -> topic -> ready
// with an explicit join deadline; on deadline or node-start failure
// the gate lands in `blocked` with a NAMED error and offers a
// labelled offline-play choice (local dummy arena) or retry — never
// a silent half-connected spawn. Terminal offline also counts as
// "may enter" (ready=true) so the Lane-1 overlay can dismiss.
//
// Lane split: this pure machine + the NetStatus signals (topicJoined,
// state/peerId) are Lane 0 (src/lib/*). The overlay UI, input gating
// and the offline/retry buttons are Lane 1 (src/components/*, the
// GameScene/HomeScreen owner) — see the MEMORY.md #29953766 handoff.
// `joinGateView` below is the exact shape that UI consumes.
//
// Honesty rules baked in (unit-pinned):
//  - ready requires ALL THREE evidence flags: node started, game
//    topic subscribed (`topicJoined` on NetStatus, the subscribe leg
//    actually landing — not merely attempted), and online (a live
//    bootstrap/relay/player connection — NetStatus.state==='online').
//  - a transient `status.error` (e.g. one bootstrap dial failed while
//    retries continue) NEVER blocks the gate by itself; only an
//    explicit node-start failure event or the deadline does. The
//    bootstrap-dial error text is carried as `lastError` context.
//  - the deadline is virtual in the view (nowMs-based): polling the
//    view past the deadline yields `blocked` without timers, and a
//    success landing after the deadline but before any user choice
//    still readies (the view recomputes from flags) — while the pure
//    reducer's explicit DEADLINE_EXCEEDED event is sticky for tests
//    and for UI that snapshots on the transition.
//  - ready/offline are terminal-sticky: late events never regress a
//    player who is already in. blocked is escapable ONLY via RETRY
//    (fresh 'node' stage, new clock) or CHOOSE_OFFLINE.
//  - Helia seeding is NEVER a gate input: no flag reads ipfs* fields,
//    so seeding stays a non-blocking status line by construction.

export const JOIN_DEADLINE_MS = 20_000;

// JOINING DIAGNOSTICS (#29953767): the gate carries the latest
// diagnostics snapshot for DISPLAY only (Lane-1's overlay renders
// it). The snapshot is deliberately NOT part of JoinGateState's
// transitions — reduceJoinGate/reducer events never read it, so a
// diag can neither ready nor block the join (seeding-never-gates
// extended to every diag field). The import is type-only.
import type { JoinDiag } from './joinDiag';

export type JoinStage = 'scene' | 'node' | 'bootstrap' | 'topic' | 'ready' | 'blocked' | 'offline';

export interface JoinGateState {
  stage: JoinStage;
  nodeStarted: boolean;
  topicJoined: boolean;
  online: boolean;
  /** named failure (node-start error / deadline / topic subscribe) */
  error: string | null;
  /** last transient context error (bootstrap dial etc.) — never blocks */
  lastError: string | null;
  /** #29953767: latest diagnostics snapshot for display (null before
   *  the first enriched status). NEVER a gate input — see above. */
  diag: JoinDiag | null;
  startedAtMs: number;
  deadlineMs: number;
}

export type JoinGateEvent =
  | { type: 'MOUNTED'; atMs: number }
  | { type: 'NODE_STARTED'; atMs: number }
  | { type: 'TOPIC_JOINED'; atMs: number; joined: boolean }
  | { type: 'ONLINE'; atMs: number }
  | { type: 'TRANSIENT_ERROR'; atMs: number; error: string }
  | { type: 'NODE_FAILED'; atMs: number; error: string }
  | { type: 'DEADLINE_EXCEEDED'; atMs: number }
  | { type: 'CHOOSE_OFFLINE'; atMs: number }
  | { type: 'RETRY'; atMs: number };

const finiteOr = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** Fresh gate at the 'scene' stage (pre-mount). Clock/deadline sanitised:
 *  an invalid deadline fails closed to JOIN_DEADLINE_MS, an invalid start
 *  reads as 0 (the first MOUNTED event re-stamps it). */
export function initialJoinGate(atMs: number, deadlineMs: number = JOIN_DEADLINE_MS): JoinGateState {
  const dl = finiteOr(deadlineMs, JOIN_DEADLINE_MS);
  return {
    stage: 'scene',
    nodeStarted: false,
    topicJoined: false,
    online: false,
    error: null,
    lastError: null,
    startedAtMs: finiteOr(atMs, 0),
    deadlineMs: dl > 0 ? dl : JOIN_DEADLINE_MS,
    diag: null,
  };
}

/** The display stage implied by the evidence flags (order-independent:
 *  subscribe lands before the first dial usually, but an online-first
 *  join must still read 'topic' until the subscribe leg lands). */
export function stageFromFlags(s: { stage: JoinStage; nodeStarted: boolean; topicJoined: boolean; online: boolean }): JoinStage {
  if (s.stage === 'ready' || s.stage === 'offline' || s.stage === 'blocked') return s.stage;
  if (!s.nodeStarted) return s.stage === 'scene' ? 'scene' : 'node';
  if (!s.online) return 'bootstrap';
  if (!s.topicJoined) return 'topic';
  return 'ready';
}

const isTerminal = (s: JoinGateState): boolean => s.stage === 'ready' || s.stage === 'offline';

/**
 * Pure reducer. ready/offline are terminal-sticky; blocked only exits
 * via RETRY/CHOOSE_OFFLINE; NODE_FAILED blocks immediately with the
 * named error (a dead node will not heal by waiting); DEADLINE_EXCEEDED
 * blocks unless already terminal. Evidence events are idempotent and
 * may arrive in any order — the stage is always re-derived from flags.
 */
export function reduceJoinGate(state: JoinGateState, event: JoinGateEvent): JoinGateState {
  if (event.type === 'RETRY') {
    if (state.stage !== 'blocked') return state;
    return { ...initialJoinGate(event.atMs, state.deadlineMs), stage: 'node' };
  }
  if (event.type === 'CHOOSE_OFFLINE') {
    if (isTerminal(state)) return state;
    return { ...state, stage: 'offline', error: null };
  }
  if (isTerminal(state) || state.stage === 'blocked') return state;
  switch (event.type) {
    case 'MOUNTED':
      return { ...state, stage: state.stage === 'scene' ? 'node' : state.stage, startedAtMs: finiteOr(event.atMs, state.startedAtMs) };
    case 'NODE_STARTED': {
      const next = { ...state, nodeStarted: true, stage: 'node' as JoinStage };
      return { ...next, stage: stageFromFlags(next) };
    }
    case 'TOPIC_JOINED': {
      const next = { ...state, topicJoined: event.joined === true };
      return { ...next, stage: stageFromFlags(next) };
    }
    case 'ONLINE': {
      const next = { ...state, online: true };
      return { ...next, stage: stageFromFlags(next) };
    }
    case 'TRANSIENT_ERROR':
      return { ...state, lastError: typeof event.error === 'string' && event.error ? event.error : state.lastError };
    case 'NODE_FAILED':
      return { ...state, stage: 'blocked', error: typeof event.error === 'string' && event.error ? event.error : 'P2P node failed to start' };
    case 'DEADLINE_EXCEEDED':
      return {
        ...state,
        stage: 'blocked',
        error: state.error ?? `Join timed out after ${Math.round(state.deadlineMs / 1000)}s — no connection to skyloft/public bootstrappers or the game topic did not join`,
      };
    default:
      return state;
  }
}

export interface JoinGateView {
  stage: JoinStage;
  /** 0..4 across scene/node/bootstrap/topic/ready; blocked/offline keep
   *  the furthest honest index (offline = 4: the player may enter). */
  stageIndex: number;
  label: string;
  /** true when the arena may be entered + input honoured (ready or the
   *  explicit offline choice). Lane 1 gates input/publishing on this. */
  ready: boolean;
  blocked: boolean;
  canEnterOffline: boolean;
  canRetry: boolean;
  error: string | null;
  lastError: string | null;
  /** #29953767: latest diagnostics snapshot for display (null before
   *  the first enriched status). NEVER a gate input — see above. */
  diag: JoinDiag | null;
  nodeStarted: boolean;
  topicJoined: boolean;
  online: boolean;
  elapsedMs: number;
  deadlineMs: number;
}

const STAGE_INDEX: Record<JoinStage, number> = { scene: 0, node: 1, bootstrap: 2, topic: 3, ready: 4, blocked: 3, offline: 4 };

const STAGE_LABEL: Record<JoinStage, string> = {
  scene: 'Loading scene…',
  node: 'Starting P2P node…',
  bootstrap: 'Connecting to skyloft / public bootstrappers…',
  topic: 'Joining game topic…',
  ready: 'Ready',
  blocked: 'Could not join the P2P network',
  offline: 'Offline play (local dummies only)',
};

/**
 * The view Lane 1 renders. Applies the deadline VIRTUALLY: not-yet-
 * terminal and nowMs - startedAtMs > deadlineMs reads as blocked
 * (named timeout error) without mutating state — so a success that
 * lands after the deadline but before the user acts still wins when
 * the NEXT view is computed from updated flags... except once the
 * reducer has consumed DEADLINE_EXCEEDED/NODE_FAILED (stage blocked
 * is sticky there). Both disciplines pinned by tests.
 */
export function joinGateView(state: JoinGateState, nowMs: number): JoinGateView {
  const now = finiteOr(nowMs, state.startedAtMs);
  const elapsedMs = Math.max(0, now - finiteOr(state.startedAtMs, 0));
  let stage = stageFromFlags(state);
  let error = state.error;
  if (!isTerminal(state) && stage !== 'blocked' && elapsedMs > state.deadlineMs) {
    stage = 'blocked';
    error = error ?? `Join timed out after ${Math.round(state.deadlineMs / 1000)}s — no connection to skyloft/public bootstrappers or the game topic did not join`;
  }
  const blocked = stage === 'blocked';
  return {
    stage,
    stageIndex: STAGE_INDEX[stage],
    label: STAGE_LABEL[stage],
    ready: stage === 'ready' || stage === 'offline',
    blocked,
    canEnterOffline: blocked,
    canRetry: blocked,
    error,
    lastError: state.lastError,
    diag: state.diag,
    nodeStarted: state.nodeStarted,
    topicJoined: state.topicJoined,
    online: state.online,
    elapsedMs,
    deadlineMs: state.deadlineMs,
  };
}

/** Minimal NetStatus-shaped snapshot the adapter reads (Lane-0 owned
 *  fields only; ipfs* deliberately absent — seeding never gates). */
export interface JoinStatusSnapshot {
  state: string;
  peerId?: string;
  topicJoined?: boolean;
  online?: boolean;
  error?: string;
  /** #29953767: display-only diagnostics (NetStatus.joinDiag). */
  joinDiag?: JoinDiag | null;
}

/**
 * Fold one NetStatus-like snapshot into the gate — the exact adapter
 * netClient's wiring (and Lane 1, if preferred) uses. `state==='error'`
 * (the GameScene catch shape for a failed start()) blocks with the
 * named error; a connecting/online snapshot's `error` field is only
 * transient context (bootstrap dial retries continue underneath).
 * `online` defaults to state==='online' when not given explicitly.
 */
/** Attach the latest diag snapshot to the gate state WITHOUT
 *  touching any transition input (reduceJoinGate/stageFromFlags
 *  never read `diag`). joinGateFromStatus calls this on every
 *  snapshot that carries one; a snapshot without one keeps the
 *  previous diag (the ≤4 Hz tick may lag the other fields). */
export function withJoinDiag(state: JoinGateState, diag: JoinDiag | null | undefined): JoinGateState {
  if (diag == null) return state;
  return { ...state, diag };
}

export function joinGateFromStatus(
  prev: JoinGateState,
  snap: JoinStatusSnapshot,
  nowMs: number,
): JoinGateState {
  let s = prev;
  if (snap.state === 'error') {
    s = reduceJoinGate(s, { type: 'NODE_FAILED', atMs: nowMs, error: typeof snap.error === 'string' && snap.error ? snap.error : 'P2P node failed to start' });
    return s;
  }
  if (snap.peerId) s = reduceJoinGate(s, { type: 'NODE_STARTED', atMs: nowMs });
  if (typeof snap.topicJoined === 'boolean') s = reduceJoinGate(s, { type: 'TOPIC_JOINED', atMs: nowMs, joined: snap.topicJoined });
  const online = typeof snap.online === 'boolean' ? snap.online : snap.state === 'online';
  if (online) s = reduceJoinGate(s, { type: 'ONLINE', atMs: nowMs });
  if (typeof snap.error === 'string' && snap.error && snap.state !== 'online') {
    s = reduceJoinGate(s, { type: 'TRANSIENT_ERROR', atMs: nowMs, error: snap.error });
  }
  // #29953767: diag rides along for display; it can never change
  // the stage (applied AFTER every transition, read by none).
  return withJoinDiag(s, snap.joinDiag);
}

/** `?joinDeadlineMs=` test/ops override (mirrors `?bootstrap=`): a
 *  bounded positive integer in [250, 300000] wins; anything else
 *  (absent/garbage/zero/negative/huge/non-finite) reads as the default
 *  — a hostile query can shorten the wait for a test but can never
 *  disable the gate or stretch it unboundedly. */
export function parseJoinDeadlineMs(search: string | null | undefined): number {
  if (typeof search !== 'string' || !search) return JOIN_DEADLINE_MS;
  let raw: string | null;
  try {
    raw = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('joinDeadlineMs');
  } catch {
    return JOIN_DEADLINE_MS;
  }
  if (!raw || !/^-?\d+$/.test(raw.trim())) return JOIN_DEADLINE_MS;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < 250 || n > 300_000) return JOIN_DEADLINE_MS;
  return n;
}
