// Pure bookkeeping for remote (networked) tanks: who is known, their
// snapshot streams, and who has gone silent. No React/three — unit-tested.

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

export const REMOTE_TIMEOUT_MS = 6000;

export class RemoteWorld {
  private tanks = new Map<string, RemoteTank>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  applyState(m: StateMessage): void {
    let t = this.tanks.get(m.peerId);
    if (!t) {
      t = {
        peerId: m.peerId,
        name: m.name,
        color: m.color,
        buffer: new SnapshotBuffer(),
        lastSeenMs: 0,
        hp: m.hp,
        alive: m.alive,
      };
      this.tanks.set(m.peerId, t);
    }
    t.name = m.name;
    t.color = m.color;
    t.hp = m.hp;
    t.alive = m.alive;
    t.lastSeenMs = this.now();
    t.buffer.push(m);
  }

  remove(peerId: string): boolean {
    return this.tanks.delete(peerId);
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
    return this.tanks.get(peerId);
  }

  get size(): number {
    return this.tanks.size;
  }

  clear(): void {
    this.tanks.clear();
  }
}
