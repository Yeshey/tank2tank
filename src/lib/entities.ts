// Simulated entities (AI mini-tanks, bosses, wild polygons) — pure sim.
//
// Authority model (protocol.ts EntityMessage doc): ONE peer simulates an
// entity and publishes snapshots; everyone else renders interpolated
// poses. Authority = the player nearest the entity's anchor (ties broken
// by canonical peer id) — deterministic from roster poses, so every peer
// agrees on who simulates without negotiation. Solo player is always
// authority. Authority TRANSFER is implicit: when a nearer player joins,
// authority moves (the new authority seeds its sim from the latest
// snapshot it has seen — seq continues from there).
//
// Placement is seeded/deterministic (both peers agree where entities
// live); only live state rides the wire. Damage: the authority applies
// shell hits locally; remote shooters send victim-authoritative `hit`
// claims with victim = `entity:<entityId>` — the authority routes them
// (handleRemoteMessage in GameScene). Kill credit goes to the shooter
// named in the killing claim/local hit.

import { angleDelta, type EntityKind } from './protocol';
import { WORLD_SEED, cellCenter, chunkOfWorld, getChunkWalls, isSpawnClear, type WallBox } from './maze';

export interface EntityState {
  entityId: string;
  kind: EntityKind;
  name: string;
  x: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  speed: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  level: number;
  scale: number;
  value: number;
  /** authority-side sim tick counter */
  seq: number;
  /** seconds until respawn when dead (authority-local) */
  respawnInS: number;
  /** wander target (authority-local) */
  wanderX: number;
  wanderZ: number;
  /** spawn anchor (leash centre — wander never drifts more than ~90u) */
  anchorX: number;
  anchorZ: number;
  /** fire cooldown remaining (authority-local) */
  fireInS: number;
  volley?: number;
  combatTime?: number;
  /** rival AI/boss entityId that last damaged this entity (authority-local retaliation target) */
  aggroEntityId?: string | null;
  /** seconds left of retaliation aggro (authority-local) */
  aggroTtlS?: number;
  /** Transient authority-side motion, absent until an impact. */
  pushVx?: number;
  pushVz?: number;
  pushSpin?: number;
  airY?: number;
  airVy?: number;
  tiltX?: number;
  tiltZ?: number;
  hasBounced?: boolean;
  /** True while Rapier3D owns this polygon's live 3D rigid-body motion. */
  physicsDriven?: boolean;
  /** Real 3D center height, velocity, and orientation quaternion from Rapier3D. */
  y3d?: number;
  vx3d?: number;
  vy3d?: number;
  vz3d?: number;
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
}

export interface EntityPlayerPose { peerId: string; x: number; z: number }

/** How long a wounded AI/boss stays focused on the rival entity that hit it. */
export const AI_RETALIATION_TTL_S = 18;

/** Mark `victim` as retaliating against `attackerEntityId` (AI-vs-AI
 *  infighting): the victim's next authority steps override player
 *  targeting with the rival's pose (see `SimEvents.otherEntities`).
 *  Polygons never retaliate, the dead cannot, and self-hits are ignored.
 *  Returns true when aggro was recorded. */
export function retaliateEntity(victim: EntityState, attackerEntityId: string): boolean {
  if (!victim.alive || victim.kind === 'polygon' || !attackerEntityId || attackerEntityId === victim.entityId) return false;
  victim.aggroEntityId = attackerEntityId;
  victim.aggroTtlS = AI_RETALIATION_TTL_S;
  return true;
}

const clampNum = (v: number, f: number) => (typeof v === 'number' && Number.isFinite(v) ? v : f);

/** Canonical victim id used in `hit` claims against entities. */
export const entityVictimId = (entityId: string): string => `entity:${entityId}`;

/** True for both the classic anchor `boss-siege` and procedural chunk Siege Turtle bosses. */
export const isSiegeBossId = (entityId: string): boolean =>
  entityId === 'boss-siege' || entityId.endsWith('-boss-siege');

/** Seeded anchor placement (pure): entities live on a deterministic ring
 *  lattice around the world so every peer agrees where they spawn.
 *  Anchors are pushed out of the spawn plaza/avenue (isSpawnClear). */
export function entityAnchors(seed = WORLD_SEED): { entityId: string; kind: EntityKind; x: number; z: number; level: number }[] {
  const out: { entityId: string; kind: EntityKind; x: number; z: number; level: number }[] = [];
  let s = (seed >>> 0) ^ 0x5eed1234;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  // Wild polygons scattered widely (defdos-style ambient targets).
  for (let i = 0; i < 10; i++) {
    let x = 0, z = 0, guard = 0;
    do {
      x = (rnd() * 2 - 1) * 900;
      z = (rnd() * 2 - 1) * 900;
    } while (isSpawnClear(x, z) && ++guard < 20);
    out.push({ entityId: `poly-${i}`, kind: 'polygon', x, z, level: 1 });
  }
  // AI mini-tanks at mid range.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rnd() * 0.6;
    const r = 160 + rnd() * 140;
    out.push({ entityId: `ai-${i}`, kind: 'ai', x: Math.cos(a) * r, z: Math.sin(a) * r, level: 2 + i });
  }
  // Boss 1: Bug Cube — skittering cube, projectile sprays (~146u NE of spawn).
  out.push({ entityId: 'boss-bugcub', kind: 'boss', x: 120, z: -84, level: 8 });
  // Boss 2: Siege Turtle — slow, radial bursts, huge HP (~149u SW of spawn).
  out.push({ entityId: 'boss-siege', kind: 'boss', x: -118, z: 92, level: 10 });
  // Centre-ring defenders: polygons guarding the far centre-east ring.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    out.push({ entityId: `guard-${i}`, kind: 'polygon', x: Math.cos(a) * 96 + 320, z: Math.sin(a) * 96 - 200, level: 3 });
  }
  return out;
}

/** Destructible wild-polygon tiers (Diep.io-style XP targets): level 1-4
 *  pin exact hp/scale/value/name; higher levels (legacy anchors) clamp
 *  to the Alpha tier stats while keeping their level number. */
export const POLYGON_TIERS: Record<number, { hp: number; scale: number; value: number; name: string }> = {
  1: { hp: 45, scale: 0.72, value: 30, name: 'Triangle' },
  2: { hp: 95, scale: 0.95, value: 65, name: 'Square' },
  3: { hp: 185, scale: 1.25, value: 130, name: 'Pentagon' },
  4: { hp: 360, scale: 1.65, value: 260, name: 'Alpha Crystal' },
};

function polygonTier(level: number): { hp: number; scale: number; value: number; name: string } {
  const l = Math.max(1, Math.min(4, Math.floor(level) || 1));
  return POLYGON_TIERS[l];
}

export function initialEntityState(a: { entityId: string; kind: EntityKind; x: number; z: number; level: number }): EntityState {
  const poly = a.kind === 'polygon' ? polygonTier(a.level) : null;
  const base = poly ? { hp: poly.hp, scale: poly.scale, value: poly.value } : a.kind === 'boss' ? { hp: 540 + a.level * 70, scale: 2.2, value: 400 } : a.kind === 'ai' ? { hp: 110 + a.level * 20, scale: 0.8, value: 60 + a.level * 15 } : { hp: 60 + a.level * 20, scale: 1, value: 25 + a.level * 5 };
  return {
    entityId: a.entityId, kind: a.kind,
    name: a.kind === 'boss'
      ? (isSiegeBossId(a.entityId) ? 'Siege Turtle' : 'Bug Cube')
      : a.kind === 'ai' ? `Rogue-${a.level}` : poly ? poly.name : `Polygon ${a.level}`,
    x: a.x, z: a.z, hullYaw: 0, turretYaw: 0, speed: 0,
    hp: base.hp, maxHp: base.hp, alive: true, level: a.level, scale: base.scale, value: base.value,
    seq: 0, respawnInS: 0, wanderX: a.x, wanderZ: a.z, anchorX: a.x, anchorZ: a.z, fireInS: 1 + (a.level % 3),
  };
}

const KIND_SPEED: Record<EntityKind, number> = { polygon: 0.6, ai: 5.2, boss: 3.2 };

/** Shared speed limits (world units/s) per kind — single source of truth
 *  for both the authority sim above and shadow-witness transition
 *  verification in aiConsensus.ts / entityWorld.ts. */
export const ENTITY_KIND_SPEED: Record<EntityKind, number> = KIND_SPEED;
const KIND_AGGRO_R: Record<EntityKind, number> = { polygon: 26, ai: 34, boss: 42 };
const KIND_FIRE_PERIOD_S: Record<EntityKind, number> = { polygon: 0, ai: 1.85, boss: 1.65 };
const KIND_RESPAWN_S: Record<EntityKind, number> = { polygon: 12, ai: 20, boss: 45 };

/** Deterministic authority: nearest player pose to the anchor; tie →
 *  lexicographically smaller canonical peer id. Null when no players. */
export function entityAuthority(anchor: { x: number; z: number }, players: readonly EntityPlayerPose[]): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const p of players) {
    const d = (p.x - anchor.x) ** 2 + (p.z - anchor.z) ** 2;
    if (d < bestD || (d === bestD && best !== null && p.peerId < best)) { best = p.peerId; bestD = d; }
  }
  return best;
}

export interface SimEvents {
  /** Nearby INTACT maze walls (XZ AABBs) for collision + muzzle clamping.
   *  The caller passes only the local set (e.g. walls of the chunks around
   *  the entity) — this is never an all-world scan, and movement/fire
   *  tests are O(passed walls) with zero allocation. Omit/empty preserves
   *  the legacy wall-blind stepping exactly. Deterministic witnesses must
   *  all receive the same list (chunk walls are seed-derived, so peers
   *  naturally agree). */
  walls?: readonly WallBox[];
  /** Live non-polygon rival AI/boss entities (poses only), where
   *  `peerId` is the rival's `entityId`. When this entity has
   *  retaliation aggro (see `retaliateEntity`), the matching rival
   *  overrides player targeting within `KIND_AGGRO_R * 1.6`. */
  otherEntities?: readonly EntityPlayerPose[];
  /** Nearby live polygons (poses only) for polygon-vs-polygon separation
   *  during this polygon's step: the stepping polygon is pushed out of
   *  overlap so wild polygons collide instead of bunching up. Omit to
   *  preserve legacy wall-blind polygon stepping exactly. */
  otherPolygons?: readonly { entityId: string; x: number; z: number; scale: number }[];
  /** authority fired a shell at `targetPeerId` from muzzle pos/dir */
  onFire?: (from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, targetPeerId: string) => void;
  /** entity died (authority-local kill credit handled by caller via claim) */
  onDeath?: (entityId: string) => void;
}

/** Add world-space velocity, keeping repeated hits within the slide budget. */
export function applyEntityImpulse(
  e: EntityState, pushVx: number, pushVz: number, spin = 0, liftVy = 0, tiltKick = 0,
): void {
  if (!e.alive) return;
  const vx = (e.pushVx ?? 0) + clampNum(pushVx, 0);
  const vz = (e.pushVz ?? 0) + clampNum(pushVz, 0);
  const scale = 26 / Math.max(26, Math.hypot(vx, vz));
  e.pushVx = vx * scale;
  e.pushVz = vz * scale;
  e.pushSpin = Math.max(-18, Math.min(18, (e.pushSpin ?? 0) + clampNum(spin, 0)));
  if (clampNum(liftVy, 0) > 0) {
    e.airY ??= 0;
    e.airVy = Math.min(12, Math.max(0, e.airVy ?? 0) + liftVy);
    e.hasBounced = false;
    e.tiltX = clampNum(tiltKick, 0);
    e.tiltZ = 0;
  }
}

function stepEntityImpulse(e: EntityState, dt: number, walls?: readonly WallBox[]): void {
  const airborne = (e.airY ?? 0) > 0 || (e.airVy ?? 0) > 0;
  const friction = airborne ? 1.1 : 4.2;
  const decay = Math.exp(-friction * dt);
  if (e.pushVx || e.pushVz) {
    // Integrate exponential drag exactly. Advance by less than a hull
    // radius at a time so even a thin wall catches a full-speed throw.
    const travel = (1 - decay) / friction;
    const distance = Math.hypot(e.pushVx ?? 0, e.pushVz ?? 0) * travel;
    const steps = walls?.length ? Math.max(1, Math.ceil(distance / Math.max(0.1, entityHullRadius(e) * 0.5))) : 1;
    for (let i = 0; i < steps; i++) {
      e.x += (e.pushVx ?? 0) * travel / steps;
      e.z += (e.pushVz ?? 0) * travel / steps;
      if (walls?.length) resolveWallOverlap(e, walls, true);
    }
    e.pushVx = (e.pushVx ?? 0) * decay;
    e.pushVz = (e.pushVz ?? 0) * decay;
    if (Math.hypot(e.pushVx, e.pushVz) < 0.01) e.pushVx = e.pushVz = 0;
  }
  if (e.pushSpin) {
    e.hullYaw += e.pushSpin * dt;
    e.pushSpin *= decay;
    if (Math.abs(e.pushSpin) < 0.01) e.pushSpin = 0;
  }
  if (!airborne) return;
  const vy = e.airVy ?? 0;
  e.airY = (e.airY ?? 0) + (vy - 12 * dt) * dt;
  e.airVy = vy - 24 * dt;
  // Rotate the tilt axis as the polygon spins.
  const angle = (e.pushSpin ?? 0) * dt;
  const x = e.tiltX ?? 0, z = e.tiltZ ?? 0;
  e.tiltX = x * Math.cos(angle) - z * Math.sin(angle);
  e.tiltZ = x * Math.sin(angle) + z * Math.cos(angle);
  if (e.airY <= 0) {
    e.airY = 0;
    if (!e.hasBounced && e.airVy < -1.8) {
      e.hasBounced = true;
      e.airVy *= -0.32;
      e.tiltX *= 0.32;
      e.tiltZ *= 0.32;
    } else {
      e.airVy = e.tiltX = e.tiltZ = 0;
    }
  }
}

/** Advance one entity one tick (authority-only). Players = live poses
 *  (local + remotes). Polygons drift + rarely nudge toward the nearest
 *  player inside aggro range; AI chase/strafe/fire; bosses chase slowly
 *  and spray radial bursts every other volley. Deterministic wander via
 *  a per-entity seeded LCG advanced per retarget (authority-local). */
export function stepEntity(e: EntityState, dtRaw: number, players: readonly EntityPlayerPose[], events?: SimEvents): void {
  const dt = Math.min(Math.max(clampNum(dtRaw, 0), 0), 0.1);
  if (dt <= 0) return;
  e.seq++;
  if (!e.alive) {
    if (e.pushVx || e.pushVz || e.pushSpin || e.airY || e.airVy) {
      e.pushVx = e.pushVz = e.pushSpin = e.airY = e.airVy = e.tiltX = e.tiltZ = 0;
      e.hasBounced = false;
    }
    e.physicsDriven = false;
    e.y3d = undefined;
    e.vx3d = e.vy3d = e.vz3d = undefined;
    e.qx = e.qy = e.qz = e.qw = undefined;
    e.aggroEntityId = null;
    e.aggroTtlS = 0;
    e.respawnInS -= dt;
    e.speed = 0;
    if (e.respawnInS <= 0) {
      e.alive = true;
      e.hp = e.maxHp;
      e.aggroEntityId = null;
      e.aggroTtlS = 0;
      e.wanderX = e.x; e.wanderZ = e.z;
    }
    return;
  }
  // When Rapier3D owns this live polygon as a true 3D dynamic rigid body,
  // skip legacy 2D scripted drift/impulse math so the two solvers never fight.
  if (e.kind === 'polygon' && e.physicsDriven) {
    return;
  }
  if (e.pushVx || e.pushVz || e.pushSpin || e.airY || e.airVy) {
    stepEntityImpulse(e, dt, events?.walls);
  }
  // Retaliation TTL: counts down while the victim is alive; expiry
  // clears aggro and normal player targeting resumes next tick.
  if (e.aggroEntityId) {
    e.aggroTtlS = (typeof e.aggroTtlS === 'number' ? e.aggroTtlS : 0) - dt;
    if (e.aggroTtlS <= 0) {
      e.aggroEntityId = null;
      e.aggroTtlS = 0;
    }
  }
  // Nearest player (targeting).
  let target: EntityPlayerPose | null = null;
  let targetD = Infinity;
  for (const p of players) {
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (d < targetD) { targetD = d; target = p; }
  }
  let aggro = target !== null && targetD <= KIND_AGGRO_R[e.kind];
  // Retaliation: a rival AI/boss that recently hit this entity takes
  // priority over any player target (within 1.6x normal aggro range).
  // When the rival hits back, the caller retaliates on it too, so both
  // AIs turn and shoot each other. A rival that is absent (dead/gone)
  // or too far away drops the aggro cleanly.
  if (e.kind !== 'polygon' && e.aggroEntityId) {
    let rival: EntityPlayerPose | null = null;
    const others = events?.otherEntities;
    if (others) {
      for (const o of others) {
        if (o.peerId === e.aggroEntityId) { rival = o; break; }
      }
    }
    if (rival) {
      const rivalD = Math.hypot(rival.x - e.x, rival.z - e.z);
      if (rivalD <= KIND_AGGRO_R[e.kind] * 1.6) {
        target = rival;
        targetD = rivalD;
        aggro = true;
      } else {
        e.aggroEntityId = null;
        e.aggroTtlS = 0;
      }
    } else {
      e.aggroEntityId = null;
      e.aggroTtlS = 0;
    }
  }
  const maxSpeed = KIND_SPEED[e.kind];
  const walls = events?.walls?.length ? events.walls : undefined;
  if (e.kind === 'polygon') {
    // Slow drift toward wander point; inside aggro, creep toward player.
    const tx = aggro && target ? target.x : e.wanderX;
    const tz = aggro && target ? target.z : e.wanderZ;
    e.speed = moveToward(e, tx, tz, maxSpeed * (aggro ? 1 : 0.5), dt, walls);
    separateFromOtherPolygons(e, events?.otherPolygons, walls);
    if (!aggro && Math.hypot(e.wanderX - e.x, e.wanderZ - e.z) < 3) {
      // deterministic retarget ring around the ANCHOR (leash: no drift)
      const a = ((e.seq * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
      e.wanderX = e.anchorX + Math.cos(a) * 30;
      e.wanderZ = e.anchorZ + Math.sin(a) * 30;
    }
  } else {
    const boss = e.kind === 'boss';
    const siege = isSiegeBossId(e.entityId);
    const windup = boss ? 0.62 : 0.32;
    if (!aggro || !target) {
      // A new engagement always gives the player a reaction window.
      e.fireInS = Math.max(e.fireInS, windup + 0.6);
      e.speed = moveToward(e, e.wanderX, e.wanderZ, maxSpeed * 0.55, dt, walls);
      if (Math.hypot(e.wanderX - e.x, e.wanderZ - e.z) < 4) {
        const a = ((e.seq * 40503) >>> 0) / 4294967296 * Math.PI * 2;
        e.wanderX = e.anchorX + Math.cos(a) * 24;
        e.wanderZ = e.anchorZ + Math.sin(a) * 24;
      }
      return;
    }
    const enraged = boss && e.hp <= e.maxHp / 2;
    e.combatTime = (e.combatTime ?? 0) + dt;
    e.fireInS -= dt;
    if (e.fireInS > windup) {
      // Flank between shots, then stop and commit to the displayed aim.
      const distance = siege ? 19 : boss ? 15 : 12;
      const strafe = siege ? 0 : Math.sin(e.combatTime * (boss ? 2.3 : 1.4) + e.level) * (boss ? 12 : 7);
      const dx = target.x - e.x, dz = target.z - e.z;
      const inv = 1 / Math.max(0.01, targetD);
      const tx = target.x - (dx * distance + dz * strafe) * inv;
      const tz = target.z - (dz * distance - dx * strafe) * inv;
      e.speed = moveToward(e, tx, tz, siege ? maxSpeed * 0.6 : maxSpeed, dt, walls);
      e.turretYaw += angleDelta(e.turretYaw, Math.atan2(dx, dz)) * (1 - Math.exp(-5.4 * dt));
      return;
    }
    e.speed = 0;
    if (e.fireInS > 0) return;
    e.volley = (e.volley ?? 0) + 1;
    const special = boss && e.volley % (enraged ? 2 : 3) === 0;
    e.fireInS += KIND_FIRE_PERIOD_S[e.kind] * (enraged ? 0.88 : 1) + (special ? 0.45 : 0);
    const shoot = (angle: number) => {
      const dir = { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
      // Start the shell on the NEAR side of any cover the muzzle segment
      // would penetrate, instead of spawning it inside/beyond the wall.
      const dist = muzzleDistance(e, dir.x, dir.z, walls);
      const from = { x: e.x + dir.x * dist, y: 0.4 + 0.55 * e.scale, z: e.z + dir.z * dist };
      events?.onFire?.(from, dir, target.peerId);
    };
    if (special && siege) {
      // Alternate rings by SPECIAL index (half-step on odd specials), so
      // consecutive radial bursts never repeat the same rays. The old
      // `volley % 4` test fired only every 4th special (volleys 12, 24…
      // are the first multiples of 3/2 divisible by 4) and repeated the
      // identical ring on all other specials.
      const count = enraged ? 10 : 8;
      const period = enraged ? 2 : 3;
      const specialIndex = Math.floor(e.volley / period) - 1; // 0-based: 1st special straight, 2nd offset…
      const offset = (specialIndex % 2 === 1 ? Math.PI : 0) / count;
      for (let k = 0; k < count; k++) shoot(e.turretYaw + offset + k * Math.PI * 2 / count);
    } else {
      shoot(e.turretYaw);
      if (special) {
        shoot(e.turretYaw - 0.26);
        shoot(e.turretYaw + 0.26);
        if (enraged) {
          shoot(e.turretYaw - 0.52);
          shoot(e.turretYaw + 0.52);
        }
      }
    }
  }
}

/** Hull collision radius (world units): proportional to the visual scale
 *  (AI 0.8→0.84, polygon 1→1.05, boss 2.2→2.31), approximating the tank
 *  body so the hull circle can never overlap an intact wall box. */
export function entityHullRadius(e: EntityState): number {
  const s = clampNum(e.scale, 1);
  return s > 0 ? 1.05 * s : 1.05;
}

/** Deepest penetration of the hull circle (centre x,z, radius r) into any
 *  wall box; 0 = free. Centre-inside depth includes the distance to the
 *  nearest face so escaping moves strictly reduce penetration. Pure
 *  loop, no allocation; far boxes reject on the clamped-distance test. */
function wallPenetration(x: number, z: number, r: number, walls: readonly WallBox[]): number {
  let pen = 0;
  const r2 = r * r;
  for (const w of walls) {
    const minX = w.position[0] - w.size[0] / 2;
    const maxX = w.position[0] + w.size[0] / 2;
    const minZ = w.position[2] - w.size[2] / 2;
    const maxZ = w.position[2] + w.size[2] / 2;
    const cx = x < minX ? minX : x > maxX ? maxX : x;
    const cz = z < minZ ? minZ : z > maxZ ? maxZ : z;
    const ddx = x - cx, ddz = z - cz;
    const d2 = ddx * ddx + ddz * ddz;
    if (d2 >= r2) continue;
    let p: number;
    if (d2 === 0) {
      const edge = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
      p = r + edge;
    } else {
      p = r - Math.sqrt(d2);
    }
    if (p > pen) pen = p;
  }
  return pen;
}

/** Polygon collision radius multiplier: a polygon of `scale` collides
 *  as a circle of radius POLYGON_COLLISION_RADIUS_SCALE * scale (plus a
 *  small padding in the pair distance) so rotating meshes never clip. */
export const POLYGON_COLLISION_RADIUS_SCALE = 1.15;

function polygonScaleOf(scaleRaw: number): number {
  const s = clampNum(scaleRaw, 1);
  return s > 0 ? s : 1;
}

/** Deterministic unit angle from a pair of entity ids (FNV-1a hash) —
 *  used when two polygons share exact centre coordinates so their
 *  separation direction is stable, peer-identical, and never NaN. */
function hashPairAngle(idA: string, idB: string): number {
  const key = `${idA}:${idB}`;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 4294967296) * Math.PI * 2;
}

/** Push a hull circle fully out of any wall box it penetrates
 *  (centre-inside exits via the nearest face). A few passes so adjacent
 *  walls traded off against each other still settle clear. */
export function resolveWallOverlap(e: EntityState, walls: readonly WallBox[], bounce = false): void {
  const r = entityHullRadius(e);
  const r2 = r * r;
  for (let pass = 0; pass < 3; pass++) {
    let pushed = false;
    for (const w of walls) {
      const minX = w.position[0] - w.size[0] / 2;
      const maxX = w.position[0] + w.size[0] / 2;
      const minZ = w.position[2] - w.size[2] / 2;
      const maxZ = w.position[2] + w.size[2] / 2;
      const cx = e.x < minX ? minX : e.x > maxX ? maxX : e.x;
      const cz = e.z < minZ ? minZ : e.z > maxZ ? maxZ : e.z;
      const dx = e.x - cx, dz = e.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r2) continue;
      pushed = true;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        const push = (r - d) / d;
        e.x += dx * push;
        e.z += dz * push;
        if (bounce) {
          // Reflect only the incoming component. Preserve tangential slide.
          const vx = e.pushVx ?? 0, vz = e.pushVz ?? 0;
          const dot = vx * dx + vz * dz;
          if (dot < 0) {
            e.pushVx = vx - 1.45 * dot * dx / d2;
            e.pushVz = vz - 1.45 * dot * dz / d2;
          }
        }
      } else {
        const left = e.x - minX, right = maxX - e.x, top = e.z - minZ, bottom = maxZ - e.z;
        const m = Math.min(left, right, top, bottom);
        if (m === left) e.x = minX - r;
        else if (m === right) e.x = maxX + r;
        else if (m === top) e.z = minZ - r;
        else e.z = maxZ + r;
      }
    }
    if (!pushed) break;
  }
}

/** Deterministic polygon-vs-polygon collision separation. Alive
 *  polygons are pairwise pushed out of overlap (`minDist` from their
 *  scales), split inversely by mass (~scale²) so heavy Alpha Crystals
 *  barely budge while light Triangles bounce away. Pair order is sorted
 *  by entityId, so the result is identical regardless of input array /
 *  Map insertion order on every peer. Moved polygons are immediately
 *  resolved back out of any supplied walls, and wander targets that
 *  were pulling a pair together are nudged apart along the separation
 *  axis so they do not bunch back up next tick. Returns the number of
 *  overlapping pair-resolutions performed across all iterations. */
export function resolvePolygonCollisions(
  entities: readonly EntityState[],
  walls?: readonly WallBox[],
  iterations = 2,
): number {
  const iters = Math.max(1, Math.min(4, Math.floor(clampNum(iterations, 2))));
  const polys = entities.filter((e) => e.alive && e.kind === 'polygon');
  polys.sort((a, b) => (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0));
  const hasWalls = !!walls && walls.length > 0;
  let resolved = 0;
  for (let iter = 0; iter < iters; iter++) {
    for (let i = 0; i < polys.length; i++) {
      const a = polys[i];
      const sa = polygonScaleOf(a.scale);
      for (let j = i + 1; j < polys.length; j++) {
        const b = polys[j];
        const sb = polygonScaleOf(b.scale);
        const minDist = (sa + sb) * POLYGON_COLLISION_RADIUS_SCALE + 0.25;
        const dx = b.x - a.x, dz = b.z - a.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist) continue;
        let nx: number, nz: number, dist: number;
        if (distSq < 1e-8) {
          const ang = hashPairAngle(a.entityId, b.entityId);
          nx = Math.cos(ang); nz = Math.sin(ang); dist = 0;
        } else {
          dist = Math.sqrt(distSq);
          nx = dx / dist; nz = dz / dist;
        }
        const overlap = minDist - dist;
        if (!(overlap > 0)) continue;
        const ma = sa * sa, mb = sb * sb, mt = ma + mb;
        const pushA = overlap * (mb / mt);
        const pushB = overlap * (ma / mt);
        a.x -= nx * pushA; a.z -= nz * pushA;
        b.x += nx * pushB; b.z += nz * pushB;
        if (hasWalls) {
          resolveWallOverlap(a, walls);
          resolveWallOverlap(b, walls);
        }
        // Nudge wander targets apart when they point into each other.
        if ((a.wanderX - a.x) * nx + (a.wanderZ - a.z) * nz > 0) {
          a.wanderX -= nx * pushA; a.wanderZ -= nz * pushA;
        }
        if ((b.wanderX - b.x) * nx + (b.wanderZ - b.z) * nz < 0) {
          b.wanderX += nx * pushB; b.wanderZ += nz * pushB;
        }
        resolved++;
      }
    }
  }
  return resolved;
}

/** Per-tick separation for a stepping polygon against its nearby peers
 *  (`SimEvents.otherPolygons`): pushes this polygon fully out of overlap
 *  with each neighbour, wall-safe, and nudges its wander target off a
 *  neighbour it was drifting into. No-op when omitted. */
function separateFromOtherPolygons(
  e: EntityState,
  others: readonly { entityId: string; x: number; z: number; scale: number }[] | undefined,
  walls: readonly WallBox[] | undefined,
): void {
  if (!others || others.length === 0) return;
  const se = polygonScaleOf(e.scale);
  for (const o of others) {
    if (o.entityId === e.entityId) continue;
    const so = polygonScaleOf(o.scale);
    const minDist = (se + so) * POLYGON_COLLISION_RADIUS_SCALE + 0.25;
    const dx = e.x - o.x, dz = e.z - o.z;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) continue;
    let nx: number, nz: number, dist: number;
    if (distSq < 1e-8) {
      const ang = hashPairAngle(e.entityId, o.entityId);
      nx = Math.cos(ang); nz = Math.sin(ang); dist = 0;
    } else {
      dist = Math.sqrt(distSq);
      nx = dx / dist; nz = dz / dist;
    }
    const overlap = minDist - dist;
    if (!(overlap > 0)) continue;
    e.x += nx * overlap;
    e.z += nz * overlap;
    if (walls && walls.length > 0) resolveWallOverlap(e, walls);
    if ((e.wanderX - e.x) * nx + (e.wanderZ - e.z) * nz < 0) {
      e.wanderX += nx * overlap;
      e.wanderZ += nz * overlap;
    }
  }
}

/** Muzzle distance along (dirX,dirZ): the nominal 2.2*scale, shortened so
 *  the spawn point stops just before the first wall face the muzzle
 *  segment would enter. Walls entirely beyond the nominal muzzle (the
 *  normal case: shell flies on and hits cover in flight) leave the
 *  distance unchanged. No allocation. */
function muzzleDistance(e: EntityState, dirX: number, dirZ: number, walls: readonly WallBox[] | undefined): number {
  const sc = clampNum(e.scale, 1);
  const desired = 2.2 * (sc > 0 ? sc : 1);
  if (!walls) return desired;
  let best = desired;
  for (const w of walls) {
    const minX = w.position[0] - w.size[0] / 2;
    const maxX = w.position[0] + w.size[0] / 2;
    const minZ = w.position[2] - w.size[2] / 2;
    const maxZ = w.position[2] + w.size[2] / 2;
    // Broadphase: closest point of the box to the entity centre.
    const cx = e.x < minX ? minX : e.x > maxX ? maxX : e.x;
    const cz = e.z < minZ ? minZ : e.z > maxZ ? maxZ : e.z;
    const cdx = cx - e.x, cdz = cz - e.z;
    if (cdx * cdx + cdz * cdz > desired * desired) continue;
    // Slab test for ray entry distance along the (unit) muzzle direction.
    let tmin = 0, tmax = desired, hit = true;
    if (Math.abs(dirX) < 1e-9) {
      if (e.x < minX || e.x > maxX) hit = false;
    } else {
      let t1 = (minX - e.x) / dirX, t2 = (maxX - e.x) / dirX;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) hit = false;
    }
    if (hit) {
      if (Math.abs(dirZ) < 1e-9) {
        if (e.z < minZ || e.z > maxZ) hit = false;
      } else {
        let t1 = (minZ - e.z) / dirZ, t2 = (maxZ - e.z) / dirZ;
        if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) hit = false;
      }
    }
    if (hit && tmin < best) best = tmin;
  }
  if (best >= desired) return desired;
  // Near side of cover: stop just short of the entry face. The floor keeps
  // a degenerate spawn (centre already inside a box) from collapsing the
  // muzzle to the entity centre; movement collision prevents that case.
  const clearance = 0.12;
  const floor = 0.6 * (sc > 0 ? sc : 1);
  return Math.max(floor, best - clearance);
}

/** Move toward (tx,tz) capped by maxSpeed; updates hullYaw/speed. Returns actual speed.
 *  With walls: axis-separated sliding — try the full step, then X-only,
 *  then Z-only — accepting the first candidate whose hull penetration
 *  does not exceed the current one (0 when free). This blocks driving
 *  through intact walls, slides along a face toward a corner/gap, and
 *  still lets an entity that somehow starts embedded move back out.
 *  Without walls the trajectory is bit-identical to the legacy step. */
function moveToward(e: EntityState, tx: number, tz: number, maxSpeed: number, dt: number, walls?: readonly WallBox[]): number {
  const dx = tx - e.x, dz = tz - e.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05 || maxSpeed <= 0) { e.speed = 0; return 0; }
  const wantYaw = Math.atan2(dx, dz);
  if (!e.airY && !e.pushSpin) e.hullYaw += angleDelta(e.hullYaw, wantYaw) * Math.min(1, dt * 4);
  const step = Math.min(dist, maxSpeed * dt);
  const mx = (dx / dist) * step;
  const mz = (dz / dist) * step;
  let ax = mx, az = mz;
  if (walls && walls.length) {
    const r = entityHullRadius(e);
    const curPen = wallPenetration(e.x, e.z, r, walls);
    if (wallPenetration(e.x + mx, e.z + mz, r, walls) > curPen) {
      if (wallPenetration(e.x + mx, e.z, r, walls) <= curPen) { az = 0; }
      else if (wallPenetration(e.x, e.z + mz, r, walls) <= curPen) { ax = 0; }
      else { ax = 0; az = 0; }
    }
  }
  e.x += ax;
  e.z += az;
  const moved = Math.hypot(ax, az);
  e.speed = dt > 0 ? moved / dt : 0;
  return e.speed;
}

/** Apply damage (authority-local). Returns true when this hit killed. */
export function damageEntity(e: EntityState, damageRaw: number): boolean {
  if (!e.alive) return false;
  const damage = clampNum(damageRaw, 0);
  if (damage <= 0) return false;
  e.hp = Math.max(0, e.hp - damage);
  if (e.hp <= 0) {
    e.alive = false;
    e.aggroEntityId = null;
    e.aggroTtlS = 0;
    e.respawnInS = KIND_RESPAWN_S[e.kind];
    e.speed = 0;
    return true;
  }
  return false;
}

/** Deterministic fixed-tick stepping for shadow-witness consensus:
 *  player poses are quantized to a 0.25u grid before targeting so the
 *  Primary and every Shadow Witness replaying the same tick compute
 *  identical trajectories (hashEntityState in aiConsensus.ts tolerates
 *  the remaining sub-0.5u drift). Tick dt should be fixed (e.g. 1/60)
 *  by the caller for bit-identical stepping. `events.walls` (nearby
 *  intact chunk walls) is forwarded unchanged — every witness must pass
 *  the same list, which seed-derived chunk walls guarantee. */
export function stepEntityDeterministic(
  e: EntityState,
  tickDtS: number,
  players: readonly EntityPlayerPose[],
  events?: SimEvents,
): void {
  const quantized = players.map((p) => ({
    peerId: p.peerId,
    x: Math.round(p.x * 4) / 4,
    z: Math.round(p.z * 4) / 4,
  }));
  // Quantize rival poses to the same 0.25u grid so shadow witnesses
  // replaying retaliation targeting stay bit-identical.
  let quantizedEvents = events as SimEvents | undefined;
  if (events?.otherEntities || events?.otherPolygons) {
    quantizedEvents = { ...events };
    if (events.otherEntities) {
      quantizedEvents.otherEntities = events.otherEntities.map((p) => ({
        peerId: p.peerId,
        x: Math.round(p.x * 4) / 4,
        z: Math.round(p.z * 4) / 4,
      }));
    }
    if (events.otherPolygons) {
      quantizedEvents.otherPolygons = events.otherPolygons.map((o) => ({
        entityId: o.entityId,
        x: Math.round(o.x * 4) / 4,
        z: Math.round(o.z * 4) / 4,
        scale: o.scale,
      }));
    }
  }
  stepEntity(e, tickDtS, quantized, quantizedEvents);
}

/** Chunk size in world units (mirrors maze CELL * CHUNK_CELLS = 48). */
const ENTITY_CHUNK_UNITS = 48;

function chunkHash32(seed: number, chunkX: number, chunkZ: number, salt: number): number {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (chunkX >>> 0), 0x85ebca6b);
  h = Math.imul(h ^ (chunkZ >>> 0), 0xc2b2ae35);
  h = Math.imul(h ^ (salt >>> 0), 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return h >>> 0;
}

/** Tier roll for a wild polygon: ~50% L1, ~30% L2, ~15% L3, ~5% L4. */
function polygonTierLevel(r: number): number {
  if (r < 0.5) return 1;
  if (r < 0.8) return 2;
  if (r < 0.95) return 3;
  return 4;
}

interface XZ { x: number; z: number }

function pointClearOfWalls(x: number, z: number, walls: readonly WallBox[], pad: number): boolean {
  for (const w of walls) {
    const minX = w.position[0] - w.size[0] / 2 - pad;
    const maxX = w.position[0] + w.size[0] / 2 + pad;
    const minZ = w.position[2] - w.size[2] / 2 - pad;
    const maxZ = w.position[2] + w.size[2] / 2 + pad;
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) return false;
  }
  return true;
}

/** Deterministic ambient entities for one maze chunk: 2-4 destructible
 *  wild polygons in EVERY chunk (including chunks around spawn) plus an
 *  occasional hostile AI scout (~1 in 4 chunks, strictly >=96u from
 *  origin so new players are never spawn-camped). Pure function of
 *  (chunkX, chunkZ, seed) — every peer computes the same spawns without
 *  communication. Polygons sit outside isSpawnClear (the 12u spawn disc
 *  + east avenue), >=8u apart, and clear of every emitted maze wall in
 *  the chunk (AABB expanded by 2.2u). Bosses stay on the central ring. */
export function chunkEntities(
  chunkX: number,
  chunkZ: number,
  seed: number = WORLD_SEED,
): { entityId: string; kind: EntityKind; x: number; z: number; level: number }[] {
  const originX = chunkX * ENTITY_CHUNK_UNITS;
  const originZ = chunkZ * ENTITY_CHUNK_UNITS;
  const walls = getChunkWalls(chunkX, chunkZ, seed);
  const rngState = chunkHash32(seed, chunkX, chunkZ, 0x9e37);
  let s = rngState >>> 0 || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const candidate = (): XZ => ({
    x: originX + 3 + rnd() * (ENTITY_CHUNK_UNITS - 6),
    z: originZ + 3 + rnd() * (ENTITY_CHUNK_UNITS - 6),
  });
  const targetCount = 2 + Math.floor(rnd() * 3); // 2..4
  const out: { entityId: string; kind: EntityKind; x: number; z: number; level: number }[] = [];
  const placed: XZ[] = [];
  let guard = 0;
  while (out.length < targetCount && guard < 240) {
    guard++;
    const { x, z } = candidate();
    if (isSpawnClear(x, z)) continue;
    if (!pointClearOfWalls(x, z, walls, 2.2)) continue;
    let spaced = true;
    for (const p of placed) {
      if (Math.hypot(p.x - x, p.z - z) < 8) { spaced = false; break; }
    }
    if (!spaced) continue;
    const level = polygonTierLevel(rnd());
    const i = out.length;
    out.push({ entityId: `chunk-${chunkX}-${chunkZ}-p${i}`, kind: 'polygon', x, z, level });
    placed.push({ x, z });
  }
  // Occasional hostile scout: ~1 in 4 chunks, strictly outside 96u.
  const aiRoll = chunkHash32(seed, chunkX, chunkZ, 0xa17);
  if (aiRoll % 4 === 0) {
    guard = 0;
    while (guard < 120) {
      guard++;
      const { x, z } = candidate();
      if (isSpawnClear(x, z)) continue;
      if (Math.hypot(x, z) < 96) continue;
      if (!pointClearOfWalls(x, z, walls, 2.2)) continue;
      let spaced = true;
      for (const p of placed) {
        if (Math.hypot(p.x - x, p.z - z) < 8) { spaced = false; break; }
      }
      if (!spaced) continue;
      const level = 2 + Math.floor(rnd() * 3); // 2..4
      out.push({ entityId: `chunk-${chunkX}-${chunkZ}-ai`, kind: 'ai', x, z, level });
      break;
    }
  }
  // Procedural infinite-arena bosses: ~1 in 7 chunks, strictly outside 110u
  // so spawn is safe while explorers regularly encounter Bug Cubes & Siege Turtles!
  const bossRoll = chunkHash32(seed, chunkX, chunkZ, 0xb055);
  if (bossRoll % 7 === 0) {
    const isSiege = ((bossRoll >>> 4) & 1) === 1;
    guard = 0;
    while (guard < 160) {
      guard++;
      const { x, z } = candidate();
      if (isSpawnClear(x, z)) continue;
      if (Math.hypot(x, z) < 110) continue;
      if (!pointClearOfWalls(x, z, walls, 3.2)) continue;
      let spaced = true;
      for (const p of placed) {
        if (Math.hypot(p.x - x, p.z - z) < 10) { spaced = false; break; }
      }
      if (!spaced) continue;
      const level = isSiege ? 8 + (bossRoll % 3) : 7 + (bossRoll % 3); // 7..10
      out.push({
        entityId: `chunk-${chunkX}-${chunkZ}-${isSiege ? 'boss-siege' : 'boss-bugcub'}`,
        kind: 'boss',
        x,
        z,
        level,
      });
      break;
    }
  }
  return out;
}

/** World-anchor cell for spawn-clear checks (re-exported convenience). */
export { cellCenter, chunkOfWorld };
