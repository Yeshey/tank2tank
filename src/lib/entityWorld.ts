// Entity snapshot store (render side): one SnapshotBuffer per entity,
// fed by admitted `entity` messages (authority-bound in netClient:
// first admitted publisher owns the entityId; seq-deduped there too).
// Mirrors RemoteWorld's discipline for player state.

import { SnapshotBuffer, type EntityMessage, type PoseSnapshot } from './protocol';

export interface EntityPose extends PoseSnapshot {
  entityId: string;
  kind: EntityMessage['entityKind'];
  name: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  level: number;
  scale: number;
  value: number;
}

interface EntityEntry {
  msg: EntityMessage;
  buffer: SnapshotBuffer;
  lastSeenMs: number;
}

export class EntityWorld {
  private entities = new Map<string, EntityEntry>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Feed an admitted entity snapshot. Wrong-authority snapshots were
   *  already dropped at the netClient boundary; seq order additionally
   *  enforced by SnapshotBuffer.push. */
  applyEntity(m: EntityMessage): void {
    let e = this.entities.get(m.entityId);
    if (!e) {
      e = { msg: m, buffer: new SnapshotBuffer(), lastSeenMs: 0 };
      this.entities.set(m.entityId, e);
    }
    e.msg = m;
    e.lastSeenMs = this.now();
    e.buffer.push(m as never);
  }

  poses(nowMs = this.now()): EntityPose[] {
    const out: EntityPose[] = [];
    for (const [entityId, e] of this.entities) {
      const pose = e.buffer.sample(nowMs);
      if (!pose) continue;
      out.push({
        ...pose,
        entityId,
        kind: e.msg.entityKind,
        name: e.msg.name,
        hp: e.msg.hp,
        maxHp: e.msg.maxHp,
        alive: e.msg.alive,
        level: e.msg.level,
        scale: e.msg.scale,
        value: e.msg.value,
      });
    }
    return out;
  }

  get(entityId: string): EntityMessage | undefined {
    return this.entities.get(entityId)?.msg;
  }

  /** Authority peer id per entity (first admitted publisher). */
  authorityOf(entityId: string): string | undefined {
    return this.entities.get(entityId)?.msg.peerId;
  }

  list(): EntityMessage[] {
    return [...this.entities.values()].map((e) => e.msg);
  }

  /** Drop entities silent longer than timeoutMs (authority left/died). */
  prune(timeoutMs = 20_000): string[] {
    const now = this.now();
    const gone: string[] = [];
    for (const [id, e] of this.entities) {
      if (now - e.lastSeenMs > timeoutMs) {
        this.entities.delete(id);
        gone.push(id);
      }
    }
    return gone;
  }

  clear(): void {
    this.entities.clear();
  }

  get size(): number {
    return this.entities.size;
  }
}
