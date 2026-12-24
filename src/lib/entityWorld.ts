// Entity snapshot store (render side): one SnapshotBuffer per entity,
// fed by admitted `entity` messages (authority-bound in netClient:
// first admitted publisher owns the entityId; seq-deduped there too).
// Mirrors RemoteWorld's discipline for player state.
//
// Authority FAILOVER (aiConsensus): when the elected Primary changes —
// epoch rotation, or the old Primary was marked untrusted — the new
// authority's snapshots must be accepted cleanly: the entry's publisher
// switches and the SnapshotBuffer resets so the failover seq can restart
// (or continue) without the entity staying locked to a dead/cheating
// first publisher. `applyEntityWithValidation` additionally runs the
// shadow invariant check (aiConsensus.verifyEntityTransition) against
// the last accepted snapshot before admitting a successor snapshot.

import { SnapshotBuffer, type EntityKind, type EntityMessage, type PoseSnapshot } from './protocol';
import { verifyEntityTransition } from './aiConsensus';
import { ENTITY_KIND_SPEED } from './entities';
import { canonicalPeerId } from './peerId';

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
   *  enforced by SnapshotBuffer.push. Authority failover: a snapshot from
   *  a DIFFERENT publisher than the current entry owner takes over the
   *  entity (buffer reset, seq continuity the new authority's problem —
   *  it seeds from the latest snapshot it has seen). Backwards-compatible
   *  with the previous first-publisher-wins behaviour for same-peer feeds. */
  applyEntity(m: EntityMessage): void {
    let e = this.entities.get(m.entityId);
    if (!e) {
      e = { msg: m, buffer: new SnapshotBuffer(), lastSeenMs: 0 };
      this.entities.set(m.entityId, e);
    } else if (canonicalPeerId(e.msg.peerId) !== canonicalPeerId(m.peerId)) {
      // Authority failover: new publisher owns the entity now.
      e.buffer = new SnapshotBuffer();
    }
    e.msg = m;
    e.lastSeenMs = this.now();
    e.buffer.push(m as never);
  }

  /** Validating feed for consensus-aware consumers: admits `m` only when
   *  (a) it advances seq over the last accepted snapshot (same publisher),
   *  (b) it passes the shadow invariant check vs that snapshot, and
   *  (c) when `expectedAuthority` is given, the publisher IS the expected
   *  authority (e.g. the elected committee Primary from aiConsensus).
   *  A publisher change with no expected authority is a failover admit
   *  (buffer reset). Rejections change no state. */
  applyEntityWithValidation(
    m: EntityMessage,
    expectedAuthority?: string | null,
  ): { accepted: boolean; violation?: string } {
    if (expectedAuthority != null && canonicalPeerId(m.peerId) !== canonicalPeerId(expectedAuthority)) {
      return { accepted: false, violation: 'unexpected-authority' };
    }
    const e = this.entities.get(m.entityId);
    if (e && canonicalPeerId(e.msg.peerId) === canonicalPeerId(m.peerId)) {
      // Dynamic Rapier3D polygons AND knocked-back AI/boss tanks can move faster
      // than normal cruise speed when hit by rams, bullets or shield shatters;
      // allow physical knockback speeds up to 32 u/s while still rejecting
      // impossible teleport hacks (prevents AI tanks vanishing on knockback).
      const baseSpeed = ENTITY_KIND_SPEED[m.entityKind as EntityKind] ?? 5.2;
      const maxPhysicalSpeed = Math.max(baseSpeed, 32);
      const verdict = verifyEntityTransition(
        { x: e.msg.x, z: e.msg.z, hp: e.msg.hp, maxHp: e.msg.maxHp, alive: e.msg.alive, seq: e.msg.seq, t: e.msg.t },
        { x: m.x, z: m.z, hp: m.hp, maxHp: m.maxHp, alive: m.alive, seq: m.seq, t: m.t },
        m.entityKind as EntityKind,
        maxPhysicalSpeed,
      );
      if (!verdict.valid) return { accepted: false, violation: verdict.reason };
    }
    this.applyEntity(m);
    return { accepted: true };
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

  /** Drop entities silent longer than timeoutMs (authority left/died),
   *  EXCEPT ids in `keepIds` (watched local-chunk entities that must stay
   *  visible and hand off seamlessly rather than popping out of existence). */
  prune(timeoutMs = 20_000, keepIds?: ReadonlySet<string>): string[] {
    const now = this.now();
    const gone: string[] = [];
    for (const [id, e] of this.entities) {
      if (keepIds?.has(id)) continue;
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
