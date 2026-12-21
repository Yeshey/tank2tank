// Trustworthy client-run AI: deterministic committee election, shadow
// witness verification, quorum receipts, and fraud-proof challenges.
//
// Pure, zero-React, fully deterministic: every peer given the same roster
// poses + epoch computes the same committee for an entity, so a Primary
// authority is predictable to honest peers but NOT hijackable by merely
// driving closest to a boss. When a Primary is caught cheating and added
// to the untrusted set, every honest peer deterministically fails over to
// the next witness on the next election tick.
//
// This module owns *verification* only — it never simulates gameplay and
// never touches the wire. GameScene/netClient (Phase 2) feed it snapshots
// and act on its verdicts; `skyloft` may optionally arbitrate FraudProofs.

/** Max committee per entity: 1 Primary + up to 4 Shadow Witnesses. */
export const AI_COMMITTEE_MAX_SIZE = 5;
/** Committee reshuffles (unpredictably) on this cadence. */
export const AI_COMMITTEE_EPOCH_MS = 60_000;
/** World units: only peers within this range of the entity anchor join its
 *  committee; falls back to all trusted peers when none are in range. */
export const AI_AUTHORITY_RANGE = 240;
/** Corroborated violations that mark a peer untrusted for the session. */
export const AI_STRIKES_TO_UNTRUST = 2;

/** 32-bit FNV-1a. */
function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** FNV-1a + Murmur3-style avalanche finalizer (avoids near-identical
 *  hashes for peer ids that differ only in a suffix character). */
function electionHash(input: string): number {
  let h = fnv1a32(input);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Current committee epoch for a timestamp (rotates every `epochMs`). */
export function committeeEpochAt(nowMs: number, epochMs: number = AI_COMMITTEE_EPOCH_MS): number {
  const safeEpoch = epochMs > 0 ? epochMs : AI_COMMITTEE_EPOCH_MS;
  return Math.floor(Math.max(0, nowMs) / safeEpoch);
}

export interface CommitteePlayerPose { peerId: string; x: number; z: number }

export interface EntityCommittee {
  primary: string | null;
  witnesses: string[];
  committee: string[];
}

/**
 * Unpredictable committee election for one entity/epoch.
 *
 * Eligible peers are the untrusted-filtered roster, preferring those
 * within AI_AUTHORITY_RANGE of `anchor` (all trusted peers when none are
 * in range — e.g. a lone far-away player still gets a committee of one).
 * Eligible peers are ordered by hash(`${entityId}:${epoch}:${peerId}`),
 * tie-broken lexicographically by peerId, and the top
 * AI_COMMITTEE_MAX_SIZE form the committee: [0] is Primary, the rest are
 * Shadow Witnesses. Distance grants membership, never rank — the closest
 * driver cannot hijack authority.
 */
export function electEntityCommittee(
  entityId: string,
  anchor: { x: number; z: number },
  players: readonly CommitteePlayerPose[],
  epoch: number,
  untrustedPeers?: ReadonlySet<string>,
): EntityCommittee {
  const trusted = players.filter((p) => !untrustedPeers?.has(p.peerId));
  const inRange = trusted.filter(
    (p) => Math.hypot(p.x - anchor.x, p.z - anchor.z) <= AI_AUTHORITY_RANGE,
  );
  const eligible = inRange.length > 0 ? inRange : trusted;
  const ordered = [...eligible].sort((a, b) => {
    const ha = electionHash(`${entityId}:${epoch}:${a.peerId}`);
    const hb = electionHash(`${entityId}:${epoch}:${b.peerId}`);
    if (ha !== hb) return ha - hb;
    return a.peerId < b.peerId ? -1 : a.peerId > b.peerId ? 1 : 0;
  });
  const committee = ordered.slice(0, AI_COMMITTEE_MAX_SIZE).map((p) => p.peerId);
  return {
    primary: committee[0] ?? null,
    witnesses: committee.slice(1),
    committee,
  };
}

/** Minimal entity snapshot shape hashed / verified by witnesses. */
export interface EntityStateSnap {
  entityId: string;
  tick: number;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  alive: boolean;
}

/**
 * Deterministic state hash: x/z quantized to a 0.5u grid and hp to an
 * integer so sub-grid float drift between Primary and a Shadow Witness
 * replaying the same deterministic step does not false-positive.
 * Returns 8 lowercase hex chars (32-bit FNV-1a).
 */
export function hashEntityState(snap: EntityStateSnap): string {
  const qx = Math.round(snap.x * 2);
  const qz = Math.round(snap.z * 2);
  const hp = Math.round(snap.hp);
  const maxHp = Math.round(snap.maxHp);
  const key = `${snap.entityId}|${snap.tick}|${qx}|${qz}|${hp}|${maxHp}|${snap.alive ? 1 : 0}`;
  return fnv1a32(key).toString(16).padStart(8, '0');
}

/** Snapshot shape compared by verifyEntityTransition (msg seq + wall clock). */
export interface TransitionSnap {
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  seq: number;
  /** ms wall-clock timestamp of the snapshot (EntityMessage.t) */
  t: number;
}

/**
 * Shadow invariant check: would an honest Primary have produced `next`
 * from `prev`? Rejects non-advancing seq, impossible HP (out of range or
 * healing while alive), speed-hack/teleport (with latency slack), and
 * premature respawn. `kind` is accepted for call-site symmetry/logging;
 * the speed bound itself comes from the caller via `maxSpeed`
 * (ENTITY_KIND_SPEED in entities.ts) so limits stay single-sourced.
 */
export function verifyEntityTransition(
  prev: TransitionSnap,
  next: TransitionSnap,
  _kind: 'ai' | 'boss' | 'polygon',
  maxSpeed: number,
): { valid: boolean; reason?: string } {
  if (next.seq <= prev.seq) return { valid: false, reason: 'seq-not-advancing' };
  if (next.maxHp <= 0 || next.hp > next.maxHp) return { valid: false, reason: 'hp-above-max' };
  if (next.hp < 0) return { valid: false, reason: 'hp-negative' };
  if (prev.alive && next.alive && next.hp > prev.hp) return { valid: false, reason: 'hp-heal' };
  const dtS = Math.max(0.05, Math.min(5, (next.t - prev.t) / 1000));
  if (!prev.alive && next.alive && dtS < 2.0) return { valid: false, reason: 'premature-respawn' };
  if (prev.alive && next.alive) {
    const dist = Math.hypot(next.x - prev.x, next.z - prev.z);
    if (dist > maxSpeed * dtS * 1.75 + 2.0) return { valid: false, reason: 'speed-teleport' };
  }
  return { valid: true };
}

/** Majority quorum: 1→1, 2→2, 3→2, 4→3, 5→3. */
export function requiredQuorumSize(committeeSize: number): number {
  return committeeSize <= 1 ? 1 : Math.floor(committeeSize / 2) + 1;
}

export interface Attestation {
  peerId: string;
  entityId: string;
  epoch: number;
  tick: number;
  event: 'kill' | 'checkpoint';
  winnerPeerId?: string;
  stateHash: string;
}

export interface Challenge {
  peerId: string;
  accusedPeerId: string;
  entityId: string;
  epoch: number;
  tick: number;
  reason: string;
  expectedHash: string;
  observedHash: string;
}

/** Compact JSON-serializable dispute packet for optional server arbitration. */
export interface FraudProof {
  kind: 'fraud-proof';
  version: 1;
  accusedPeerId: string;
  entityId: string;
  epoch: number;
  reason: string;
  /** hashEntityState of the honest prev snapshot (or hash of its JSON) */
  prevHash: string;
  /** hashEntityState of the offending snapshot (or hash of its JSON) */
  badHash: string;
  prevSnap: unknown;
  badSnap: unknown;
}

function hashUnknownSnap(snap: unknown): string {
  if (snap !== null && typeof snap === 'object') {
    const s = snap as Record<string, unknown>;
    if (
      typeof s.entityId === 'string' && typeof s.tick === 'number' &&
      typeof s.x === 'number' && typeof s.z === 'number' &&
      typeof s.hp === 'number' && typeof s.maxHp === 'number' && typeof s.alive === 'boolean'
    ) {
      return hashEntityState(snap as unknown as EntityStateSnap);
    }
  }
  let json = '';
  try { json = JSON.stringify(snap) ?? ''; } catch { json = String(snap); }
  return fnv1a32(json).toString(16).padStart(8, '0');
}

/**
 * Tracks quorum receipts and fraud-proof challenges for one session.
 *
 * Attestations: only committee members (never untrusted peers) count,
 * deduped per peer per (entity, epoch, tick, event, stateHash).
 * Challenges: only committee members other than the accused count;
 * the accused is marked untrusted when, for one (entity, epoch, tick),
 * distinct challengers reach the committee majority, OR cumulative
 * corroborated strikes reach AI_STRIKES_TO_UNTRUST (the 2-peer path:
 * a lone witness challenging at two ticks untrusts the Primary).
 */
export class AiConsensusTracker {
  private attestorsByEvent = new Map<string, Set<string>>();
  private challengersByContext = new Map<string, Set<string>>();
  private strikesByPeer = new Map<string, number>();
  private untrusted = new Set<string>();

  requiredQuorumSize(committeeSize: number): number {
    return requiredQuorumSize(committeeSize);
  }

  recordAttestation(
    att: Attestation,
    committee: readonly string[],
  ): { quorumReached: boolean; count: number; required: number } {
    const required = requiredQuorumSize(committee.length);
    const key = `${att.entityId}|${att.epoch}|${att.tick}|${att.event}|${att.stateHash}`;
    let voters = this.attestorsByEvent.get(key);
    if (!voters) {
      voters = new Set<string>();
      this.attestorsByEvent.set(key, voters);
    }
    if (committee.includes(att.peerId) && !this.untrusted.has(att.peerId)) {
      voters.add(att.peerId);
    }
    const count = voters.size;
    return { quorumReached: count >= required, count, required };
  }

  recordChallenge(
    ch: Challenge,
    committee: readonly string[],
  ): { peerUntrusted: boolean; challengesCount: number } {
    const strikes = this.strikesByPeer.get(ch.accusedPeerId) ?? 0;
    if (this.untrusted.has(ch.accusedPeerId)) {
      return { peerUntrusted: true, challengesCount: strikes };
    }
    if (
      ch.peerId === ch.accusedPeerId ||
      !committee.includes(ch.peerId) ||
      this.untrusted.has(ch.peerId)
    ) {
      return { peerUntrusted: false, challengesCount: strikes };
    }
    const key = `${ch.entityId}|${ch.epoch}|${ch.tick}|${ch.accusedPeerId}`;
    let challengers = this.challengersByContext.get(key);
    if (!challengers) {
      challengers = new Set<string>();
      this.challengersByContext.set(key, challengers);
    }
    if (!challengers.has(ch.peerId)) {
      challengers.add(ch.peerId);
      this.strikesByPeer.set(ch.accusedPeerId, strikes + 1);
    }
    const totalStrikes = this.strikesByPeer.get(ch.accusedPeerId) ?? 0;
    const required = requiredQuorumSize(committee.length);
    if (challengers.size >= required || totalStrikes >= AI_STRIKES_TO_UNTRUST) {
      this.untrusted.add(ch.accusedPeerId);
      return { peerUntrusted: true, challengesCount: totalStrikes };
    }
    return { peerUntrusted: false, challengesCount: totalStrikes };
  }

  isUntrusted(peerId: string): boolean {
    return this.untrusted.has(peerId);
  }

  untrustedSet(): ReadonlySet<string> {
    return new Set(this.untrusted);
  }

  /** Build the dispute packet a witness can send/log for arbitration. */
  buildFraudProof(
    accusedPeerId: string,
    entityId: string,
    epoch: number,
    prevSnap: unknown,
    badSnap: unknown,
    reason: string,
  ): FraudProof {
    return {
      kind: 'fraud-proof',
      version: 1,
      accusedPeerId,
      entityId,
      epoch,
      reason,
      prevHash: hashUnknownSnap(prevSnap),
      badHash: hashUnknownSnap(badSnap),
      prevSnap,
      badSnap,
    };
  }
}
