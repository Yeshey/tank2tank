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
}

export const REMOTE_TIMEOUT_MS = 20000; // BUG-QA-963-2 (QA @9638425 cross-host): 6s pruned a
// still-connected peer once its direct webrtc conn closed and the
// mesh-publish leg (floodPublish:false) starved state ticks past 6s —
// the sky leg LOST a roster entry castle kept via circuit-relay.
// 20s spans several gossipsub heartbeat/graft cycles on the healthy
// relay leg; a genuinely gone peer vanishes <=20s later (was 6s) —
// acceptable for fairness (its tank freezes meanwhile anyway).

export class RemoteWorld {
  private tanks = new Map<string, RemoteTank>();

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
      };
      this.tanks.set(peerId, t);
    }
    t.name = m.name;
    t.color = m.color;
    t.hp = m.hp;
    t.alive = m.alive;
    t.lastSeenMs = this.now();
    t.buffer.push(m);
  }

  remove(peerId: string): boolean {
    return this.tanks.delete(canonicalPeerId(peerId));
  }

  /** Drop tanks not heard from within `timeoutMs`. Returns removed ids. */
  prune(timeoutMs = REMOTE_TIMEOUT_MS): string[] {
    const now = this.now();
    const gone: string[] = [];
    for (const [id, t] of this.tanks) {
      if (now - t.lastSeenMs > timeoutMs) {
        this.tanks.delete(id);
        gone.push(id);
      }
    }
    return gone;
  }

  /** All currently known remote tanks with a sampled pose (null while empty). */
  poses(nowMs = this.now()): { tank: RemoteTank; pose: PoseSnapshot }[] {
    const out: { tank: RemoteTank; pose: PoseSnapshot }[] = [];
    for (const tank of this.tanks.values()) {
      const pose = tank.buffer.sample(nowMs);
      if (pose) out.push({ tank, pose });
    }
    return out;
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
  }
}
