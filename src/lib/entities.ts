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
import { WORLD_SEED, cellCenter, chunkOfWorld, isSpawnClear } from './maze';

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
}

export interface EntityPlayerPose { peerId: string; x: number; z: number }

const clampNum = (v: number, f: number) => (typeof v === 'number' && Number.isFinite(v) ? v : f);

/** Canonical victim id used in `hit` claims against entities. */
export const entityVictimId = (entityId: string): string => `entity:${entityId}`;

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
  // Boss 1: Bug Cube — skittering cube, projectile sprays.
  out.push({ entityId: 'boss-bugcub', kind: 'boss', x: 420, z: -260, level: 8 });
  // Boss 2: Siege Turtle — slow, radial bursts, huge HP.
  out.push({ entityId: 'boss-siege', kind: 'boss', x: -380, z: 340, level: 10 });
  // Centre-ring defenders: polygons guarding the far centre-east ring.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    out.push({ entityId: `guard-${i}`, kind: 'polygon', x: Math.cos(a) * 96 + 320, z: Math.sin(a) * 96 - 200, level: 3 });
  }
  return out;
}

export function initialEntityState(a: { entityId: string; kind: EntityKind; x: number; z: number; level: number }): EntityState {
  const base = a.kind === 'boss' ? { hp: 900 + a.level * 120, scale: 2.2, value: 400 } : a.kind === 'ai' ? { hp: 120 + a.level * 40, scale: 0.8, value: 60 + a.level * 15 } : { hp: 60 + a.level * 20, scale: 1, value: 25 + a.level * 5 };
  return {
    entityId: a.entityId, kind: a.kind,
    name: a.entityId === 'boss-bugcub' ? 'Bug Cube' : a.entityId === 'boss-siege' ? 'Siege Turtle' : a.kind === 'ai' ? `Rogue-${a.level}` : `Polygon ${a.level}`,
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
const KIND_AGGRO_R: Record<EntityKind, number> = { polygon: 26, ai: 55, boss: 80 };
const KIND_FIRE_PERIOD_S: Record<EntityKind, number> = { polygon: 0, ai: 1.6, boss: 1.1 };
const KIND_RESPAWN_S: Record<EntityKind, number> = { polygon: 12, ai: 20, boss: 90 };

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
  /** authority fired a shell at `targetPeerId` from muzzle pos/dir */
  onFire?: (from: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, targetPeerId: string) => void;
  /** entity died (authority-local kill credit handled by caller via claim) */
  onDeath?: (entityId: string) => void;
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
    e.respawnInS -= dt;
    e.speed = 0;
    if (e.respawnInS <= 0) {
      e.alive = true;
      e.hp = e.maxHp;
      e.wanderX = e.x; e.wanderZ = e.z;
    }
    return;
  }
  // Nearest player (targeting).
  let target: EntityPlayerPose | null = null;
  let targetD = Infinity;
  for (const p of players) {
    const d = Math.hypot(p.x - e.x, p.z - e.z);
    if (d < targetD) { targetD = d; target = p; }
  }
  const aggro = target !== null && targetD <= KIND_AGGRO_R[e.kind];
  const maxSpeed = KIND_SPEED[e.kind];
  if (e.kind === 'polygon') {
    // Slow drift toward wander point; inside aggro, creep toward player.
    const tx = aggro && target ? target.x : e.wanderX;
    const tz = aggro && target ? target.z : e.wanderZ;
    e.speed = moveToward(e, tx, tz, maxSpeed * (aggro ? 1 : 0.5), dt);
    if (!aggro && Math.hypot(e.wanderX - e.x, e.wanderZ - e.z) < 3) {
      // deterministic retarget ring around the ANCHOR (leash: no drift)
      const a = ((e.seq * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
      e.wanderX = e.anchorX + Math.cos(a) * 30;
      e.wanderZ = e.anchorZ + Math.sin(a) * 30;
    }
  } else {
    // ai / boss: chase with strafe oscillation when in weapons range.
    const want = aggro && target ? targetD : 0;
    let tx = e.wanderX, tz = e.wanderZ;
    if (aggro && target) {
      const strafe = e.kind === 'ai' && targetD < 26 ? Math.sin(e.seq * 0.05) * 10 : 0;
      const dx = target.x - e.x, dz = target.z - e.z;
      const inv = targetD > 0.001 ? 1 / targetD : 0;
      tx = target.x - dx * inv * 14 + -dz * inv * strafe;
      tz = target.z - dz * inv * 14 + dx * inv * strafe;
    }
    e.speed = moveToward(e, tx, tz, maxSpeed, dt);
    if (!aggro && Math.hypot(e.wanderX - e.x, e.wanderZ - e.z) < 4) {
      const a = ((e.seq * 40503) >>> 0) / 4294967296 * Math.PI * 2;
      e.wanderX = e.anchorX + Math.cos(a) * 40;
      e.wanderZ = e.anchorZ + Math.sin(a) * 40;
    }
    // Turret tracks target.
    if (target) {
      const wantYaw = Math.atan2(target.x - e.x, target.z - e.z);
      e.turretYaw += angleDelta(e.turretYaw, wantYaw) * Math.min(1, dt * 3.2);
    }
    // Fire control.
    e.fireInS -= dt;
    const period = KIND_FIRE_PERIOD_S[e.kind];
    if (period > 0 && e.fireInS <= 0 && aggro && target && targetD <= KIND_AGGRO_R[e.kind] * 1.15) {
      e.fireInS = period * (0.85 + ((e.seq * 97) % 10) / 33);
      const dir = { x: Math.sin(e.turretYaw), y: 0, z: Math.cos(e.turretYaw) };
      const from = { x: e.x + dir.x * 1.6 * e.scale, y: 1.1, z: e.z + dir.z * 1.6 * e.scale };
      events?.onFire?.(from, dir, target.peerId);
      // Bug Cube spray: every 3rd volley, two side shells.
      if (e.entityId === 'boss-bugcub' && e.seq % 3 === 0) {
        for (const s of [-0.35, 0.35]) {
          const yaw = e.turretYaw + s;
          const d2 = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
          events?.onFire?.({ x: e.x + d2.x * 1.6 * e.scale, y: 1.1, z: e.z + d2.z * 1.6 * e.scale }, d2, target.peerId);
        }
      }
      // Siege Turtle radial burst every 4th volley.
      if (e.entityId === 'boss-siege' && e.seq % 4 === 0) {
        for (let k = 0; k < 6; k++) {
          const yaw = e.turretYaw + (k / 6) * Math.PI * 2;
          const d2 = { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
          events?.onFire?.({ x: e.x, y: 1.1, z: e.z }, d2, target.peerId);
        }
      }
    }
    void want;
  }
}

/** Move toward (tx,tz) capped by maxSpeed; updates hullYaw/speed. Returns actual speed. */
function moveToward(e: EntityState, tx: number, tz: number, maxSpeed: number, dt: number): number {
  const dx = tx - e.x, dz = tz - e.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05 || maxSpeed <= 0) { e.speed = 0; return 0; }
  const wantYaw = Math.atan2(dx, dz);
  e.hullYaw += angleDelta(e.hullYaw, wantYaw) * Math.min(1, dt * 4);
  const step = Math.min(dist, maxSpeed * dt);
  e.x += (dx / dist) * step;
  e.z += (dz / dist) * step;
  e.speed = step / dt;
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
 *  by the caller for bit-identical stepping. */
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
  stepEntity(e, tickDtS, quantized, events);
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

/** Deterministic ambient entity for one maze chunk (0 or 1): polygons and
 *  AI scouts sprinkled across the infinite world so exploration anywhere
 *  encounters life. Pure function of (chunkX, chunkZ, seed) — every peer
 *  computes the same spawn without communication. Spawn-plaza/avenue safe
 *  (isSpawnClear rejected, retried with salted candidates), kept clear of
 *  the central entityAnchors() ring, and inset from chunk edges so the
 *  entity never spawns half-inside a neighbouring chunk. Bosses stay on
 *  the central ring only. */
export function chunkEntities(
  chunkX: number,
  chunkZ: number,
  seed: number = WORLD_SEED,
): { entityId: string; kind: EntityKind; x: number; z: number; level: number }[] {
  const roll = chunkHash32(seed, chunkX, chunkZ, 0);
  // ~1 in 3 chunks hosts an ambient entity: cheap, everywhere, not cluttered.
  if (roll % 3 !== 0) return [];
  const anchors = entityAnchors(seed);
  const originX = chunkX * ENTITY_CHUNK_UNITS;
  const originZ = chunkZ * ENTITY_CHUNK_UNITS;
  for (let attempt = 0; attempt < 4; attempt++) {
    const h = chunkHash32(seed, chunkX, chunkZ, attempt + 1);
    const x = originX + 8 + ((h % 1000) / 1000) * (ENTITY_CHUNK_UNITS - 16);
    const z = originZ + 8 + (((h >>> 10) % 1000) / 1000) * (ENTITY_CHUNK_UNITS - 16);
    if (isSpawnClear(x, z)) continue;
    // Keep chunk-streamed hostile AI outside aggro+wander reach of the
    // central spawn plaza (55u aggro + 40u wander leash) so newly
    // spawned players are never spawn-camped at (0,0).
    if (Math.hypot(x, z) < 96) continue;
    if (anchors.some((a) => Math.hypot(a.x - x, a.z - z) < 24)) continue;
    const kind: EntityKind = h % 10 < 7 ? 'polygon' : 'ai';
    const level = kind === 'polygon' ? 1 + (h % 5) : 2 + (h % 6);
    return [{ entityId: `chunk-${chunkX}-${chunkZ}`, kind, x, z, level }];
  }
  return [];
}

/** World-anchor cell for spawn-clear checks (re-exported convenience). */
export { cellCenter, chunkOfWorld };
