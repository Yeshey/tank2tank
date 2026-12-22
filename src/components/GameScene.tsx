import { LandscapePrompt } from './ui/LandscapePrompt';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PerformanceMonitor, Stats } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Physics } from '@react-three/rapier';
import { Tank, type TankRef } from './game/Tank';
import { CameraRig } from './scene/CameraRig';
import { SceneSetup } from './scene/SceneSetup';
import { Fractures, type Scar } from './game/Fractures';
import { MazeField } from './game/MazeField';
import { Shells, type Shell, type Target } from './game/Shells';
import { applyBulletJitter, damageFighter, localSimShouldApplyShellHit, isSpawnProtected, spawnProtectionRemaining, SPAWN_PROTECTION_SECONDS, type FighterState } from '../lib/combat';
import { Shield } from './game/Shield';
import { CHARGE_COST, shieldRamDamage, closingSpeed, computeRamKnockback, ramClaimForContact, remoteVelocityFromPose } from '../lib/ramCollision';
import { AiConsensusTracker, committeeEpochAt, electEntityCommittee, hashEntityState, type EntityCommittee } from '../lib/aiConsensus';
import { chunkOfWorld } from '../lib/maze';
import { WreckFlight, type Wreck } from './game/Wrecks';
import { TreadTrail } from './game/Effects';
import { RemoteTanks, type RemoteRosterEntry } from './game/RemoteTanks';
import { Entities } from './game/Entities';
import { EntityWorld } from '../lib/entityWorld';
import { chunkEntities, damageEntity, entityAnchors, entityVictimId, initialEntityState, retaliateEntity, stepEntityDeterministic, type EntityState } from '../lib/entities';
import { POINTS_PER_ENTITY_KILL, awardPoints, buyUpgrade, deriveUpgrades, gunDamageFromUpgrades, initialUpgrades, resetUpgradesOnDeath, type UpgradeState, type UpgradeTrack } from '../lib/upgrades';
import { UpgradeMenu } from './ui/UpgradeMenu';
import { MiniMap, type RadarBlip } from './ui/MiniMap';
import { Hud, type ScoreEntry } from './ui/Hud';
import { TouchControls } from './ui/TouchControls';
import { JoiningOverlay } from './ui/JoiningOverlay';
import { SandboxPen, sandboxWallBoxes } from './game/SandboxPen';
import { WorldEvents } from './game/WorldEvents';
import { damageStashWall, findStashNear, stashAllWallBoxes, stashWallInitialHp, stashesAround, STASH_LOOT_POINTS, type StashRoom } from '../lib/worldEvents';
import { touchInput, invalidateTouchInputEpoch } from '../helpers/touchInput';
import { useTouchLayout } from '../hooks/useTouchLayout';
import { createNetClient, spatialShardingEnabled, type NetStatus, type PeerConnEvidence } from '../lib/netClient';
import { RemoteWorld, type PruneDecision } from '../lib/remoteWorld';
import { spawnNearClosestPeer, shouldPlaceNearAnchor, type SpawnNearResult } from '../lib/spawnNearPeers';
import { canonicalPeerId } from '../lib/peerId';
import type { NetMessage } from '../lib/protocol';
import { SpatialBoxGrid } from '../lib/spatialGrid';
import type { WallBox } from '../lib/maze';
import {
  BURST_WALL_COLOR, ARENA_VIEW_WIDTH, ARENA_VIEW_HEIGHT, CAMERA_DESIGN_ASPECT, BASE_CAMERA_OFFSET, ORTHO_NEAR_CLIP, ORTHO_FAR_CLIP,
  SHOW_FPS_STATS, FIRE_COOLDOWN, MAX_HP, SHELL_LIFE, SHELL_SPEED, SHELL_DAMAGE, PLAYER_COLORS, RESPAWN_DELAY, SCENE_CLEAR_COLOR, TANK_GROUND_Y,
  TREAD_MARK_MAX, TREAD_MARK_MIN_SPEED, SPAWN_POSITION, pruneTreads, shouldDropTread,
  noticeLifeSeconds as noticeLifeFor, isNoticeExpired, noticeAgeSeconds, nowSeconds, nowMs,
  ARENA_WALL_HP, pruneKillFeed, pushKillFeedEntry, STATE_PUBLISH_INTERVAL_MS, STATE_IDLE_PUBLISH_INTERVAL_MS, REMOTE_PRUNE_INTERVAL_MS, RESPAWN_TICK_INTERVAL_MS, CANVAS_DPR_MAX, ADAPTIVE_DPR_FLIPFLOPS, adaptiveDprBounds, steppedAdaptiveDpr, spawnClearHeading, hullYawQuaternion, hullYawFromQuaternion, joinStageFor, JOIN_DEADLINE_MS, sandboxDamageWall, sandboxWalls, SANDBOX_POINTS_PER_KILL, SANDBOX_POINTS_PER_TARGET_KILL, SANDBOX_POINTS_PER_WALL_BREAK, SANDBOX_POINTS_PER_WALL_HIT, SANDBOX_TARGETS, type KillFeedEntry, type SandboxEconomy,
} from '../constants';

interface GameSceneProps {
  playerName: string;
}

interface Tread {
  id: number;
  x: number;
  z: number;
  yaw: number;
  bornAt: number;
}

interface DummyDef {
  key: string;
  name: string;
  color: string;
  position: [number, number, number];
}

// Stationary range dummies are removed from live gameplay (opt-in only
// via ?dummies=1 for legacy range-target harnesses).
const SHOW_RANGE_DUMMIES = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('dummies') === '1';
const DUMMIES: DummyDef[] = SHOW_RANGE_DUMMIES ? [
  { key: 'dummy-orange', name: 'Range Orange', color: PLAYER_COLORS[1], position: [18, TANK_GROUND_Y, 3] },
  { key: 'dummy-green', name: 'Range Green', color: PLAYER_COLORS[2], position: [9, TANK_GROUND_Y, -10] },
] : [];

// Sandbox pen targets (0a2 slice 3): parked dummies INSIDE the pen
// while the join gate is locked, so the wait has real targets to
// earn points on (SANDBOX_POINTS_PER_TARGET_KILL). Same DummyDef
// shape as the range dummies; positions come from the pure
// SANDBOX_TARGETS list in constants.ts. Rendered ONLY while the
// sandbox is active (dissolve with the pen on ready); their fighter
// state is force-spawned below so targets exist before the first
// target build even though the meshes mount after the gate.
const SANDBOX_TARGET_DEFS: DummyDef[] = SANDBOX_TARGETS.map((t) => ({
  key: t.key,
  name: t.name,
  color: t.color,
  position: [t.x, TANK_GROUND_Y, t.z],
}));
const SANDBOX_TARGET_KEYS: ReadonlySet<string> = new Set(SANDBOX_TARGETS.map((t) => t.key));

// Keys whose shells are simulated LOCALLY on this peer (BUG-32 guard):
// the local player + local dummies. Any other shooter id is a remote
// peer, whose shells damage the local fighter only via the claim.
const LOCAL_FIGHTER_KEYS: ReadonlySet<string> = new Set(['local', ...DUMMIES.map((d) => d.key), ...SANDBOX_TARGET_KEYS]);

const _turretPoint = new THREE.Vector3();
const _mp = new THREE.Vector3();
const _md = new THREE.Vector3();
const _dp = new THREE.Vector3();
const _tp = new THREE.Vector3(); // FrameDriver tread anchor probe (#29953669: no per-frame Vector3)
const _dq = new THREE.Quaternion();
const _dp2 = new THREE.Vector3();

export function GameScene({ playerName }: GameSceneProps) {
  // Adaptive DPR (#29953667 Lane 1, TOP MISSION B tail): starts at the
  // shipped cap CANVAS_DPR_MAX on fast hardware; drei's upstream
  // PerformanceMonitor steps it down toward ADAPTIVE_DPR_FLOOR=1 when the
  // measured fps sits below adaptiveDprBounds for 10x250ms averages, and
  // back up only on sustained headroom — flipflops cap pins the floor.
  // State changes only on those rare events, never per-frame.
  const [dpr, setDpr] = useState(CANVAS_DPR_MAX);
  const dprRef = useRef(dpr);
  dprRef.current = dpr;
  const tankRef = useRef<TankRef>(null);
  const dummyRefs = useRef(new Map<string, TankRef | null>());
  const groundPlaneRef = useRef<THREE.Mesh>(null);
  const [walls, setWalls] = useState<WallBox[]>([]);
  // Shells and AI share one index of intact walls, rebuilt on chunk
  // changes or destruction. A sim consumes the scratch list synchronously.
  const wallGrid = useMemo(() => new SpatialBoxGrid(walls.map((wall) => ({
    wall, id: wall.id,
    minX: wall.position[0] - wall.size[0] / 2, maxX: wall.position[0] + wall.size[0] / 2,
    minZ: wall.position[2] - wall.size[2] / 2, maxZ: wall.position[2] + wall.size[2] / 2,
  }))), [walls]);
  const nearbyWalls = useMemo(() => {
    const found: WallBox[] = [];
    const collect = (box: { wall: WallBox }) => { found.push(box.wall); };
    return (x: number, z: number) => {
      found.length = 0;
      wallGrid.querySegment(x - 6, z - 6, x + 6, z + 6, collect);
      return found;
    };
  }, [wallGrid]);

  const localKey = 'local';
  const [fighters, setFighters] = useState<Record<string, FighterState>>(() => {
    const init: Record<string, FighterState> = {
      [localKey]: { key: localKey, name: playerName || 'Player', color: PLAYER_COLORS[0], hp: MAX_HP, alive: true, respawnAt: null },
    };
    for (const d of DUMMIES) init[d.key] = { key: d.key, name: d.name, color: d.color, hp: MAX_HP, alive: true, respawnAt: null };
    // Pen targets are force-spawned too (alive at full HP from mount)
    // so the shell sweep can never hit a not-yet-rendered target;
    // their meshes only mount while the sandbox is active.
    for (const d of SANDBOX_TARGET_DEFS) init[d.key] = { key: d.key, name: d.name, color: d.color, hp: MAX_HP, alive: true, respawnAt: null };
    return init;
  });
  const fightersRef = useRef(fighters);
  // Render-sync guard (BUG-QA82D-1, Lane 1 #29953724): unconditional
  // `fightersRef.current = fighters` on every render lets a STALE
  // render clobber a just-claimed ref-first state (damageFighter /
  // respawn write refs synchronously, React commits later). A render
  // whose fighters object is older than the ref must not rewind the
  // ref — the next 200ms ticker would then re-fire a second respawn
  // teleport (~200ms later, stomping Tank's settle), and under batch
  // load the parked body strands at y=-162 with identity rotation
  // while React reads alive (smoke poll trace, this run). Sync only
  // when the ref still holds the previous render's object.
  const fightersPrevRef = useRef(fighters);
  if (fightersPrevRef.current !== fighters) {
    if (fightersRef.current === fightersPrevRef.current) {
      fightersRef.current = fighters;
    }
    fightersPrevRef.current = fighters;
  }
  const killsRef = useRef<Record<string, number>>({});
  // Shells are a ref-owned pool (Round-3): pushing/expiring a shell
  // must NEVER re-render this component — Shells.tsx already draws
  // them from one instancedMesh per frame. The hidden shell-count
  // span is synced straight to the DOM so test MutationObservers
  // still fire the instant a shot lands.
  const shellsRef = useRef<Shell[]>([]);
  const shellCountElRef = useRef<HTMLSpanElement | null>(null);
  const syncShellCountDom = useCallback(() => {
    if (shellCountElRef.current) shellCountElRef.current.textContent = String(shellsRef.current.length);
  }, []);
  const pushShell = useCallback((shell: Shell) => {
    shellsRef.current.push(shell);
    syncShellCountDom();
  }, [syncShellCountDom]);
  const shellId = useRef(1);
  const cooldownRef = useRef(0);
  // Reload-bar stamp (display only): set ONCE per shot; Hud ticks its own
  // bar from it. The rAF FrameDriver must never setState here — it used to
  // re-render the whole tree 60x/s for 0.38s after every shot (#29953661).
  const [cooldownEndsAt, setCooldownEndsAt] = useState(0);
  // Active reload duration (upgraded guns): tracked alongside the stamp
  // so Hud's bar animates on the upgraded cadence, not stock FIRE_COOLDOWN.
  const cooldownDurationRef = useRef(FIRE_COOLDOWN);
  const [cooldownDurationSeconds, setCooldownDurationSeconds] = useState(FIRE_COOLDOWN);
  const [feed, setFeed] = useState<KillFeedEntry[]>([]);
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const feedId = useRef(1);
  const [notice, setNotice] = useState<string | null>(null);
  // Centre notice lifetime (Hud pill): clock time the pill was raised +
  // which kind it is. The pill used to have NO expiry — one hit left it
  // on screen for the rest of the session. FrameDriver clears it once
  // its kind's life elapses (noticeLifeFor); Hud fades it in its last
  // HIT_NOTICE_FADE_SECONDS via noticeOpacity.
  const noticeRaisedAt = useRef<number | null>(null);
  const noticeDestroyed = useRef(false);
  const showNotice = useCallback((text: string, destroyed = false, nowSec?: number) => {
    noticeDestroyed.current = destroyed;
    noticeRaisedAt.current = nowSec ?? nowSeconds();
    setNotice(text);
  }, []);
  // Test/diagnostic surface (same class as __tank2tankSunRig): live
  // world position of the east-avenue training dummy, so combat-loop
  // E2E can aim at its real position. Dummy tanks are parked, so this
  // is stable; null while the dummy sprite is unmounted.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankDummyPos?: () => { x: number; z: number } | null;
    };
    w.__tank2tankDummyPos = () => {
      const g = dummyRefs.current.get('dummy-orange')?.group;
      if (!g) return null;
      g.getWorldPosition(_dp);
      return { x: _dp.x, z: _dp.z };
    };
    return () => { delete w.__tank2tankDummyPos; };
  }, []);

  // Same diagnostic class: live player pose (x/z/hullYaw, hullYaw as
  // returned by TankRef.getHullYaw) so combat-loop E2E can closed-loop
  // steer/drive toward the dummy instead of guessing key timings.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankPlayerPose?: () => { x: number; z: number; hullYaw: number; bodyYaw?: number; renderedYaw?: number; bodyQuat?: unknown; bodyPos?: unknown } | null;
      __tank2tankDeadDbg?: () => unknown;
    };
    w.__tank2tankDeadDbg = () => {
      const t = tankRef.current;
      const local = t?.getDeadDbg?.() ?? null;
      const dummies = [...dummyRefs.current.values()].map((d) => d?.getDeadDbg?.() ?? null);
      return { local, dummies };
    };
    // Entity probe (2026-12-16 E2E): authority sims first, then the
    // snapshot world — same shape either way.
    (w as unknown as { __tank2tankEntities?: () => { entityId: string; hp: number; alive: boolean; x: number; z: number }[]; __tank2tankLastImpact?: () => unknown }).__tank2tankLastImpact = () => entityImpactLogRef.current;
    (w as unknown as { __tank2tankEntities?: () => { entityId: string; hp: number; alive: boolean; x: number; z: number }[] }).__tank2tankEntities = () => {
      const sims = [...entitySimsRef.current.values()].map((s) => ({ entityId: s.entityId, hp: s.hp, alive: s.alive, x: s.x, z: s.z }));
      if (sims.length) return sims;
      return entityWorld.list().map((m) => ({ entityId: m.entityId, hp: m.hp, alive: m.alive, x: m.x, z: m.z }));
    };
    (w as unknown as { __tank2tankTargetKeys?: () => string[] }).__tank2tankTargetKeys = () => (targetsRef.current ?? []).map((t) => t.key);
    (w as unknown as { __tank2tankDestroyedWalls?: () => string[] }).__tank2tankDestroyedWalls = () => [...destroyedWallsRef.current];
    w.__tank2tankPlayerPose = () => {
      const tank = tankRef.current;
      if (!tank?.group) return null;
      tank.group.getWorldPosition(_dp);
      const rb = tank.rigidBody;
      const q = rb?.rotation();
      const bodyYaw = q ? hullYawFromQuaternion(q) : undefined;
      tank.group.getWorldQuaternion(_dq);
      _dp2.set(0, 0, -1).applyQuaternion(_dq);
      return { x: _dp.x, z: _dp.z, hullYaw: tank.getHullYaw(), bodyYaw, renderedYaw: Math.atan2(_dp2.x, _dp2.z), bodyQuat: q, bodyPos: rb?.translation() };
    };
    return () => { delete w.__tank2tankPlayerPose; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Same diagnostic class: live turret world yaw (barrel direction as
  // atan2(x,z) of the turret quaternion's -Z, 0 pointing -Z) so the
  // mobile E2E can time a 180 deg touch-aim flick against
  // TOUCH_TURRET_ROTATE_SPEED (~300 deg/s) instead of eyeballing frames.
  // Same diagnostic class (#29953658): cumulative REMOTE-shell receipt
  // count -- shells accepted from `fire` messages. The hidden
  // shell-count DOM text cannot prove receipt: React batches a
  // same-tick add+impact-expire into one commit (0->0, zero mutation),
  // which is exactly how a landed remote hit read as 'never observed'
  // in tests/p2p.spec.ts. Read-only counter, no behaviour change.
  const remoteFireCount = useRef(0);
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankRemoteFireCount?: () => number;
    };
    w.__tank2tankRemoteFireCount = () => remoteFireCount.current;
    return () => { delete w.__tank2tankRemoteFireCount; };
  }, []);

  // Same diagnostic class (#29953681 BUG-37): live tread-trail strip
  // count so smoke E2E can prove marks actually DROP while driving (the
  // tread shader itself now fails the error gate on its log line, so a
  // dropped-but-invisible trail cannot pass silently). Read-only counter.
  useEffect(() => {
    const w = window as unknown as { __tank2tankTreadInstances?: () => number };
    w.__tank2tankTreadInstances = () => treadsRef.current.length * 2;
    return () => { delete w.__tank2tankTreadInstances; };
  }, []);

  useEffect(() => {
    const w = window as unknown as {
      __tank2tankJuice?: () => { pitch: number; roll: number; bob: number; recoil: number; squash: number; wheelAngle: number } | null;
    };
    w.__tank2tankJuice = () => tankRef.current?.getJuice?.() ?? null;
    return () => { delete w.__tank2tankJuice; };
  }, []);

  // Same diagnostic class (#29953667): live adaptive-dpr value so E2E can
  // prove the monitor is wired (starts at the cap, never above it) and
  // the fps-probe can log the rung the scene actually rendered at.
  useEffect(() => {
    const w = window as unknown as { __tank2tankDpr?: () => number };
    w.__tank2tankDpr = () => dprRef.current;
    return () => { delete w.__tank2tankDpr; };
  }, []);

  useEffect(() => {
    const w = window as unknown as {
      __tank2tankTurretYaw?: () => number | null;
    };
    const _tq = new THREE.Quaternion();
    const _tv = new THREE.Vector3();
    w.__tank2tankTurretYaw = () => {
      const turret = tankRef.current?.turret;
      if (!turret) return null;
      turret.getWorldQuaternion(_tq);
      _tv.set(0, 0, -1).applyQuaternion(_tq);
      return Math.atan2(_tv.x, _tv.z);
    };
    return () => { delete w.__tank2tankTurretYaw; };
  }, []);

  const [treads, setTreads] = useState<Tread[]>([]);
  const treadsRef = useRef<Tread[]>(treads);
  treadsRef.current = treads;
  const treadId = useRef(1);
  // Distance anchor of the last drop: spacing along the ground is constant
  // at any speed (the old 0.22s timer made fast tanks leave sparse dashes
  // and slow tanks a solid smear).
  const treadAnchor = useRef<{ x: number; z: number } | null>(null);
  const blipsRef = useRef<RadarBlip[]>([]);

  // ---- P2P networking (js-libp2p via skyloft Kubo bootstrap) ----
  const remoteWorld = useMemo(() => new RemoteWorld(), []);
  const entityWorld = useMemo(() => new EntityWorld(), []);
  // Authority-local entity sims (only entities we currently authority).
  const entitySimsRef = useRef(new Map<string, EntityState>());
  // Verifiable client-run AI consensus (aiConsensus.ts): committee per
  // entity/epoch, tracked so handleRemoteMessage can validate incoming
  // `entity` snapshots against the elected Primary.
  const aiConsensus = useMemo(() => new AiConsensusTracker(), []);
  const entityCommitteesRef = useRef(new Map<string, EntityCommittee>());
  // Externally queued impact sparks (ram contacts) drained by Shells.
  const extraBurstsRef = useRef<{ x: number; y: number; z: number; color: string; energy?: number }[]>([]);
  const approachVelocity = useRef({ x: 0, z: 0 });
  const [wrecks, setWrecks] = useState<Wreck[]>([]);
  const wreckSeq = useRef(0);
  const recentRams = useRef(new Map<string, Wreck>());
  const launch = useCallback((wreck: Wreck) => {
    const flight = { ...wreck, start: nowSeconds() };
    setWrecks((list) => [...list.slice(-3), flight]);
  }, []);
  const airburst = useCallback((wreck: Wreck, x: number, y: number, z: number) => {
    extraBurstsRef.current.push({ x, y, z, color: '#ff5b15', energy: 2.8 });
    setWrecks((list) => list.filter((w) => w.id !== wreck.id));
  }, []);
  const confirmRam = useCallback((key: string) => {
    const wreck = recentRams.current.get(key);
    if (!wreck) return;
    recentRams.current.delete(key);
    if (nowSeconds() - wreck.start < 1.25) launch(wreck);
  }, [launch]);
  const entityPublishAccRef = useRef(0);
  const entityLastNetPubRef = useRef(new Map<string, { at: number; hp: number; alive: boolean }>());
  const [entityEpoch, setEntityEpoch] = useState(0);
  const entityEpochSizeRef = useRef(0);
  const [remoteRoster, setRemoteRoster] = useState<RemoteRosterEntry[]>([]);
  const [netStatus, setNetStatus] = useState<NetStatus>({ state: 'connecting', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, topicPeers: 0, transports: [], ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0 });
  const netStatusRef = useRef(netStatus);
  netStatusRef.current = netStatus;
  // Join gate (#29953739 Lane 1, 0a2 slice 1): honest stages +
  // diagnostics panel until ready/offline-chosen. `joinStateRef`
  // mirrors the gate for the fire/publish intervals without
  // re-subscribing them. Driving and firing stay local in the sandbox
  // until the gate unlocks. ?holdJoin=1 holds the gate for E2E tests.
  const [offlineChosen, setOfflineChosen] = useState(false);
  const [forceEnterArena, setForceEnterArena] = useState(false);
  // Sandbox economy (#29953740 Lane 1, 0a2 slice 2): points/upgrades
  // earned while joining CARRY INTO the real arena (slice-1 ADR).
  // `wallHp` is the pen's destructible-wall state (id -> hpLeft).
  // Unified arena economy (2026-12-16): UpgradeState is the single
  // points pool (sandbox pen purchases carry into the arena — slice-1
  // ADR preserved); sandboxEco below is a derived view for the
  // JoiningOverlay/probe surface.
  const [eco, setEco] = useState<UpgradeState>(() => initialUpgrades());
  const ecoRef = useRef(eco);
  ecoRef.current = eco;
  const stats = useMemo(() => deriveUpgrades(eco), [eco]);
  const statsRef = useRef(stats);
  statsRef.current = stats;
  const hpRegenAccRef = useRef(0);
  const sandboxEco: SandboxEconomy = { points: eco.points, damageLevel: eco.levels.damage, heavyLevel: eco.levels.heavy };
  const sandboxEcoRef = useRef(sandboxEco);
  sandboxEcoRef.current = sandboxEco;
  // Shield pool (absorbs before HP; regen in FrameDriver).
  const shieldRef = useRef(0);
  const shieldRoundedRef = useRef(0);
  const [shieldView, setShieldView] = useState(0);
  // Spawn protection (nowSeconds-domain deadline; 0 = inactive): the
  // freshly-entered/respawned local tank is invincible until this
  // instant OR its first live-arena shot, whichever comes first.
  // HUD seconds are ticked throttled in FrameDriver (ceil changes only).
  const spawnProtectedUntilRef = useRef<number>(0);
  const spawnProtectedLastSecRef = useRef(0);
  const [spawnProtectedLeft, setSpawnProtectedLeft] = useState(0);
  const activateSpawnProtection = useCallback(() => {
    spawnProtectedUntilRef.current = nowSeconds() + SPAWN_PROTECTION_SECONDS;
    spawnProtectedLastSecRef.current = SPAWN_PROTECTION_SECONDS;
    setSpawnProtectedLeft(SPAWN_PROTECTION_SECONDS);
  }, []);
  const clearSpawnProtection = useCallback(() => {
    spawnProtectedUntilRef.current = 0;
    spawnProtectedLastSecRef.current = 0;
    setSpawnProtectedLeft(0);
  }, []);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // Destructible arena walls (2026-12-16): per-wall accumulated damage
  // (max-wins merge) + destroyed set; synced via wallHit/wallDown.
  const [scars, setScars] = useState<ReadonlyMap<string, Scar>>(new Map());
  const wallDamageRef = useRef(new Map<string, number>());
  const [destroyedWalls, setDestroyedWalls] = useState<ReadonlySet<string>>(new Set());
  const destroyedWallsRef = useRef(destroyedWalls);
  destroyedWallsRef.current = destroyedWalls;
  // QA @f36c850 BUG-QA-F36-2: hand-rolled map — Object.fromEntries is
  // deleted on the Safari<16 surface this state initializer runs on
  // BEFORE the netClient shim choke point (render-time throw killed
  // the tree; canvas never mounted). Never call deleted APIs in
  // render/initializers; the shim only covers post-start() legs.
  const [sandboxWallHp, setSandboxWallHp] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const w of sandboxWalls()) init[w.id] = w.hp;
    return init;
  });
  const sandboxWallHpRef = useRef(sandboxWallHp);
  sandboxWallHpRef.current = sandboxWallHp;
  // Stash rooms (Lane 14 #29956563): per-weak-wall hp (id -> hpLeft,
  // absent = pristine) + looted crate ids. Local state mirrors the
  // sandbox pen pattern — multiplayer sync of weak-wall damage rides
  // the wire wallHit/wallDown protocol in a later slice.
  const [stashWallHp, setStashWallHp] = useState<Record<string, number>>({});
  const stashWallHpRef = useRef(stashWallHp);
  stashWallHpRef.current = stashWallHp;
  const [lootedStashes, setLootedStashes] = useState<ReadonlySet<string>>(new Set());
  const lootedStashesRef = useRef<ReadonlySet<string>>(lootedStashes);
  lootedStashesRef.current = lootedStashes;
  // Streamed stash rooms around the player, mirrored from
  // WorldEvents' stream tick (onStashesChange) so shell collision
  // boxes ALWAYS cover every rendered chamber wall — previously
  // stashWalls only came from the E2E diagnostic target below, so
  // real players' shells passed straight through every stash wall.
  const [streamedStashes, setStreamedStashes] = useState<StashRoom[]>(() => stashesAround(0, 0));
  const streamedStashesRef = useRef(streamedStashes);
  streamedStashesRef.current = streamedStashes;
  const handleStashesChange = useCallback((stashes: StashRoom[]) => {
    setStreamedStashes((prev) =>
      prev.length === stashes.length && prev.every((s, i) => s.id === stashes[i].id) ? prev : stashes,
    );
  }, []);
  // Diagnostic target window: the nearest stash + its streamed room
  // (same pure placement WorldEvents renders), so E2E can aim at the
  // REAL weak wall without parsing pixels.
  const stashTargetRef = useRef<StashRoom | null>(null);
  // Spawn-near-closest (#29953763 Lane 0 helpers, wired here): at join
  // time ONLY (never on respawn), when the gate first unlocks with a
  // non-empty remote roster, measure REAL ping RTTs to connected
  // peers and place the local tank on the seeded ring around the
  // closest peer (direct-WebRTC class first). Solo/unmeasurable keeps
  // the default (0,0) spawn. The result is LOCAL knowledge — peers
  // learn the new spot from the next state publish (no wire change).
  // placed = terminal success; inFlight guards the async leg; a
  // fallback verdict records but re-arms (see effect below).
  // Verifiable-AI diagnostic surface (aiConsensus tracker state).
  useEffect(() => {
    const w = window as unknown as { __tank2tankAiConsensus?: () => { untrusted: string[]; activeEntities: number } };
    w.__tank2tankAiConsensus = () => ({ untrusted: [...aiConsensus.untrustedSet()], activeEntities: entityWorld.size });
    return () => { delete w.__tank2tankAiConsensus; };
  }, [aiConsensus, entityWorld]);
  const spawnNearPlacedRef = useRef(false);
  const spawnNearInFlightRef = useRef(false);
  const spawnNearCancelledRef = useRef(false);
  const spawnNearResultRef = useRef<SpawnNearResult | null>(null);
  const [spawnNearInfo, setSpawnNearInfo] = useState<SpawnNearResult | null>(null);
  const [spawnNearRetry, setSpawnNearRetry] = useState(0);
  const [joinEpoch, setJoinEpoch] = useState(0);
  const joinStartedAtRef = useRef(nowMs());
  const joinStateRef = useRef(joinStageFor({ elapsedMs: 0, sceneReady: false }));
  const arenaEnteredRef = useRef(false);
  const [holdJoin] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('holdJoin') === '1');
  const sceneReadyRef = useRef(false);
  // Derived gate (recomputed each render; the 4Hz clock tick above
  // advances it when NetStatus is silent). sceneReady flips true in
  // the Canvas onCreated below. ?holdJoin=1 (E2E) pins the gate at
  // the topic stage regardless of NetStatus.
  // The join clock uses the first discovery time for the grace period.
  const playersFirstSeenAtRef = useRef<number | null>(null);
  const joinNow = nowMs();
  if (netStatus.playerPeers > 0 && playersFirstSeenAtRef.current === null) {
    playersFirstSeenAtRef.current = joinNow;
  }
  const joinGate = joinStageFor({
    elapsedMs: joinNow - joinStartedAtRef.current,
    totalMs: JOIN_DEADLINE_MS,
    status: netStatus,
    sceneReady: sceneReadyRef.current,
    offlineChosen,
    // Keep an active player in the arena as link quality changes so
    // newcomers can receive their gameplay state during warmup.
    forceEnterArena: forceEnterArena || arenaEnteredRef.current,
    nowMs: joinNow,
    playersFirstSeenAtMs: playersFirstSeenAtRef.current,
  });
  const effectiveGate = holdJoin && !offlineChosen && !forceEnterArena && netStatus.state !== 'error'
    ? { ...joinGate, stage: 'topic' as const, stageIndex: 3, unlocked: false }
    : arenaEnteredRef.current && !offlineChosen && netStatus.state !== 'error'
      ? { ...joinGate, stage: 'ready' as const, stageIndex: 4, unlocked: true, timedOut: false }
      : joinGate;
  if (effectiveGate.stage === 'ready') arenaEnteredRef.current = true;
  // Spawn protection fires ONCE per arena entry (refs, so re-renders
  // never re-arm it): first ready/offline transition out of the
  // locked gate. retryJoin re-arms the entry latch below.
  const spawnArenaEnteredRef = useRef(false);
  const arenaUnlockedNow = effectiveGate.unlocked && (effectiveGate.stage === 'ready' || effectiveGate.stage === 'offline');
  if (arenaUnlockedNow && !spawnArenaEnteredRef.current) {
    spawnArenaEnteredRef.current = true;
    activateSpawnProtection();
  }
  joinStateRef.current = effectiveGate;
  // Sandbox window = gate locked (joining). While it is open the
  // tank is DRIVABLE/firable inside the pen (slice 2 replaces the
  // slice-1 freeze); publish still waits for ready/offline. Once
  // ready/offline the pen dissolves and normal rules apply. The
  // overlay stays up (compact line) so diagnostics remain visible.
  const joinHold = !effectiveGate.unlocked && effectiveGate.stage !== 'ready';
  const sandboxActive = joinHold;
  const playOffline = useCallback(() => setOfflineChosen(true), []);
  const retryJoin = useCallback(() => {
    playersFirstSeenAtRef.current = null;
    arenaEnteredRef.current = false;
    setForceEnterArena(false);
    setOfflineChosen(false);
    spawnNearPlacedRef.current = false;
    spawnNearInFlightRef.current = false;
    spawnNearCancelledRef.current = false;
    spawnNearResultRef.current = null;
    setSpawnNearInfo(null);
    spawnArenaEnteredRef.current = false;
    spawnProtectedUntilRef.current = 0;
    spawnProtectedLastSecRef.current = 0;
    setSpawnProtectedLeft(0);
    joinStartedAtRef.current = nowMs();
    setJoinEpoch((e) => e + 1);
    setNetStatus({ state: 'connecting', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, topicPeers: 0, transports: [], ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0 });
  }, []);
    const netRef = useRef<ReturnType<typeof createNetClient> | null>(null);
  // Lane-0 #29953776 (S2 gate): spatial-sharding oracle, wired ONLY
  // when BOTH build flags opt in (see netClient.spatialShardingEnabled).
  // Default off ⇒ NO oracle ⇒ plain single-topic path, byte-identical
  // to today. When on, netClient routes `state` to its 96u shard topic
  // and resubscribes the 3×3 neighbourhood from this oracle (cheap;
  // never throws — a throw falls back to the plain topic per tick).
  // The oracle reads the SAME group world position the 12 Hz publish
  // tick uses, so shard + payload can never disagree.
  const spatialPositionRef = useRef<(() => { x: number; z: number } | null) | undefined>(undefined);
  spatialPositionRef.current = spatialShardingEnabled()
    ? () => {
        const tank = tankRef.current;
        if (!tank?.group) return null;
        tank.group.getWorldPosition(_mp);
        return { x: _mp.x, z: _mp.z };
      }
    : undefined;
  const seqRef = useRef(1);
  const localPeerIdRef = useRef('');
  const rosterKeyRef = useRef('');
  const syncedWallPeersRef = useRef(new Set<string>());

  const refreshRoster = useCallback(() => {
    const list = remoteWorld.list().map((t) => ({ peerId: t.peerId, name: t.name, color: t.color }));
    const key = list.map((t) => `${t.peerId}:${t.name}:${t.color}`).sort().join('|');
    if (key !== rosterKeyRef.current) {
      rosterKeyRef.current = key;
      setRemoteRoster(list);
      // QA BUG-8: the pill player count must agree with the roster —
      // peers meshed via Kubo gossipsub may have no direct connection
      // and may not appear in gossipsub mesh/subscriber sets either.
      netRef.current?.reportPlayers(list.map((t) => t.peerId));
      // Late-joiner wall sync: if any new peer just appeared and walls
      // were already destroyed in this arena, rebroadcast `wallDown` so
      // both peers agree on gaps instead of one appearing to drive
      // through intact walls.
      let hasNewPeer = false;
      for (const p of list) {
        if (!syncedWallPeersRef.current.has(p.peerId)) {
          syncedWallPeersRef.current.add(p.peerId);
          hasNewPeer = true;
        }
      }
      const net = netRef.current;
      const selfId = localPeerIdRef.current;
      if (hasNewPeer && net && selfId) {
        const now = nowMs();
        let sent = 0;
        for (const wallId of destroyedWallsRef.current) {
          if (sent++ >= 64) break;
          net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: seqRef.current++, t: now });
        }
        for (const [wallId, hpLeft] of Object.entries(stashWallHpRef.current)) {
          if (hpLeft <= 0 && sent++ < 64) {
            net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: seqRef.current++, t: now });
          }
        }
      }
    }
  }, [remoteWorld]);

  // Destructible arena walls (2026-12-16): local shell hit → accumulate
  // (max-wins), publish wallHit; crossing WALL_HP destroys locally +
  // broadcasts wallDown. Remote wallHit/wallDown merge the same way.
  const applyWallDamage = useCallback((wallId: string, damage: number, broadcast: boolean, at?: { x: number; y: number; z: number }, shellSeq?: number, earnPoints = false) => {
    if (destroyedWallsRef.current.has(wallId)) return;
    const total = (wallDamageRef.current.get(wallId) ?? 0) + Math.max(0, damage);
    wallDamageRef.current.set(wallId, total);
    if (at && total < ARENA_WALL_HP) {
      setScars((previous) => {
        const next = new Map(previous);
        next.delete(wallId);
        next.set(wallId, { ...at, damage: total });
        if (next.size > 96) next.delete(next.keys().next().value!);
        return next;
      });
    }
    const net = netRef.current;
    const selfId = localPeerIdRef.current;
    if (broadcast && net && selfId && at) {
      net.publish({ kind: 'wallHit', peerId: selfId, wallId, seq: shellSeq ?? 0, t: nowMs(), damage, at });
    }
    if (total >= ARENA_WALL_HP) {
      const next = new Set(destroyedWallsRef.current);
      next.add(wallId);
      destroyedWallsRef.current = next;
      setDestroyedWalls(next);
      if (broadcast && net && selfId) net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: shellSeq ?? 0, t: nowMs() });
      if (earnPoints) setEco((e) => awardPoints(e, SANDBOX_POINTS_PER_WALL_BREAK));
      if (at) extraBurstsRef.current.push({ ...at, color: BURST_WALL_COLOR, energy: 2.2 });
      wallDamageRef.current.delete(wallId);
    } else if (earnPoints) {
      setEco((e) => awardPoints(e, SANDBOX_POINTS_PER_WALL_HIT));
    }
  }, []);
  const handleMazeWallHit = useCallback((wallId: string, damage: number, at: { x: number; y: number; z: number }, shellId: number, firedByPlayer: boolean) => {
    applyWallDamage(wallId, damage, true, at, shellId, firedByPlayer);
  }, [applyWallDamage]);


  /** Shield-first damage split (2026-12-16 upgrades): drains the local
   *  shield pool before HP. Returns the HP damage that remains. */
  const shieldSplit = useCallback((damage: number): number => {
    const shield = shieldRef.current;
    if (shield <= 0) return damage;
    const absorbed = Math.min(shield, Math.max(0, damage));
    shieldRef.current = shield - absorbed;
    setShieldView(shieldRef.current);
    return damage - absorbed;
  }, []);

  // Instant-feel publish helper (20 Hz active / 4 Hz idle): stamps the
  // last-published pose so the interval only re-sends on real change or
  // the idle keepalive; event-leg callers (fire/damage/death/respawn)
  // invoke it directly for zero-interval lag.
  const lastPublishRef = useRef<{ x: number; z: number; hullYaw: number; turretYaw: number; hp: number; alive: boolean; at: number } | null>(null);
  const publishLocalStateNow = useCallback((): boolean => {
    const client = netRef.current;
    const tank = tankRef.current;
    if (!joinStateRef.current.unlocked) return false;
    if (!client || !tank?.group || !localPeerIdRef.current) return false;
    const g = tank.group;
    g.getWorldPosition(_mp);
    const spin = fightersRef.current[localKey];
    const vel = tank.rigidBody ? tank.rigidBody.linvel() : { x: 0, z: 0 };
    const speed = Math.hypot(vel.x, vel.z);
    const hullYaw = tank.getHullYaw();
    let turretYaw = hullYaw;
    if (tank.getMuzzleWorld(_turretPoint, _md)) turretYaw = Math.atan2(_md.x, _md.z);
    const hp = spin?.hp ?? MAX_HP;
    const alive = spin?.alive ?? true;
    client.publish({
      kind: 'state', peerId: localPeerIdRef.current, seq: seqRef.current++, t: nowMs(),
      name: playerName || 'Player', color: PLAYER_COLORS[0], x: _mp.x, z: _mp.z,
      hullYaw, turretYaw, speed, hp, alive,
    });
    lastPublishRef.current = { x: _mp.x, z: _mp.z, hullYaw, turretYaw, hp, alive, at: nowMs() };
    return true;
  }, [playerName]);
  const publishLocalStateNowRef = useRef(publishLocalStateNow);
  publishLocalStateNowRef.current = publishLocalStateNow;

  const handleRemoteMessage = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    (msg: NetMessage, _from: string) => {
      if (msg.kind === 'state') {
        if (msg.peerId === localPeerIdRef.current) return;
        // First-join visibility: a peer we have never seen cannot know
        // where we are — answer immediately with our live pose instead
        // of waiting for the idle/max publish cadence.
        const isNewPeer = !remoteWorld.get(msg.peerId);
        remoteWorld.applyState(msg);
        if (isNewPeer) publishLocalStateNowRef.current();
        if (!msg.alive && !remoteWorld.get(msg.peerId)?.alive) confirmRam(canonicalPeerId(msg.peerId));
        refreshRoster();
      } else if (msg.kind === 'entityAttest') {
        const committee = entityCommitteesRef.current.get(msg.entityId);
        aiConsensus.recordAttestation({ peerId: msg.peerId, entityId: msg.entityId, epoch: msg.epoch, tick: msg.tick, event: msg.event, ...(msg.winnerPeerId !== undefined ? { winnerPeerId: msg.winnerPeerId } : {}), stateHash: msg.stateHash }, committee?.committee ?? [msg.peerId]);
      } else if (msg.kind === 'entityChallenge') {
        const committee = entityCommitteesRef.current.get(msg.entityId);
        aiConsensus.recordChallenge({ peerId: msg.peerId, accusedPeerId: msg.accusedPeerId, entityId: msg.entityId, epoch: msg.epoch, tick: msg.tick, reason: msg.reason, expectedHash: msg.expectedHash, observedHash: msg.observedHash }, committee?.committee ?? []);
      } else if (msg.kind === 'entity') {
        if (msg.peerId === localPeerIdRef.current) return; // our own sim echoes back via mesh
        const committee = entityCommitteesRef.current.get(msg.entityId);
        const res = entityWorld.applyEntityWithValidation(msg, committee?.primary);
        if (res.accepted && !msg.alive) confirmRam(entityVictimId(msg.entityId));
        if (!res.accepted && res.violation && committee && committee.witnesses.includes(localPeerIdRef.current)) {
          const epoch = committeeEpochAt(nowMs());
          const observedHash = hashEntityState({ entityId: msg.entityId, tick: msg.seq, x: msg.x, z: msg.z, hp: msg.hp, maxHp: msg.maxHp, alive: msg.alive });
          const challenge = { peerId: localPeerIdRef.current, accusedPeerId: msg.peerId, entityId: msg.entityId, epoch, tick: msg.seq, reason: res.violation, expectedHash: committee.primary ?? '', observedHash };
          aiConsensus.recordChallenge(challenge, committee.committee);
          console.warn('[ai-consensus] fraud proof', aiConsensus.buildFraudProof(msg.peerId, msg.entityId, epoch, entityWorld.get(msg.entityId) ?? null, msg, res.violation));
          netRef.current?.publish({ kind: 'entityChallenge', peerId: localPeerIdRef.current, accusedPeerId: msg.peerId, entityId: msg.entityId, epoch, tick: msg.seq, reason: res.violation, expectedHash: challenge.expectedHash, observedHash, seq: seqRef.current++, t: nowMs() });
        } else if (res.accepted && !msg.alive && committee && committee.witnesses.includes(localPeerIdRef.current)) {
          const epoch = committeeEpochAt(nowMs());
          const stateHash = hashEntityState({ entityId: msg.entityId, tick: msg.seq, x: msg.x, z: msg.z, hp: msg.hp, maxHp: msg.maxHp, alive: msg.alive });
          netRef.current?.publish({ kind: 'entityAttest', peerId: localPeerIdRef.current, entityId: msg.entityId, epoch, tick: msg.seq, event: 'kill', stateHash, seq: seqRef.current++, t: nowMs() });
        }
      } else if (msg.kind === 'bye') {
        remoteWorld.remove(msg.peerId);
        refreshRoster();
      } else if (msg.kind === 'fire') {
        if (msg.peerId === localPeerIdRef.current) return;
        const shell: Shell = {
          id: shellId.current++,
          from: new THREE.Vector3(msg.from.x, msg.from.y, msg.from.z),
          dir: new THREE.Vector3(msg.dir.x, msg.dir.y, msg.dir.z),
          speed: SHELL_SPEED,
          life: SHELL_LIFE,
          owner: msg.peerId,
          replica: true,
          bouncesLeft: msg.bounces && msg.bounces > 0 ? msg.bounces : undefined,
          round: msg.name === 'Siege Turtle' ? 'siege' : 'hostile',
        };
        remoteFireCount.current++;
        pushShell(shell);
      } else if (msg.kind === 'wallHit' && msg.wallId.startsWith('stash-')) {
        // Stash chamber wall damage from a peer: merge into the same
        // per-wall hp map the renderer reads (max-wins equivalent —
        // summed hits, floored at 0), never the arena-wall ledger.
        const initial = stashWallInitialHp(msg.wallId);
        if (initial > 0) {
          const cur = stashWallHpRef.current[msg.wallId] ?? initial;
          if (cur > 0) {
            stashWallHpRef.current = { ...stashWallHpRef.current, [msg.wallId]: damageStashWall(cur, msg.damage) };
            setStashWallHp(stashWallHpRef.current);
          }
        }
      } else if (msg.kind === 'wallHit') {
        applyWallDamage(msg.wallId, msg.damage, false, msg.at);
      } else if (msg.kind === 'wallDown' && msg.wallId.startsWith('stash-')) {
        if ((stashWallHpRef.current[msg.wallId] ?? stashWallInitialHp(msg.wallId)) > 0) {
          stashWallHpRef.current = { ...stashWallHpRef.current, [msg.wallId]: 0 };
          setStashWallHp(stashWallHpRef.current);
        }
      } else if (msg.kind === 'wallDown') {
        if (!destroyedWallsRef.current.has(msg.wallId)) {
          const next = new Set(destroyedWallsRef.current);
          next.add(msg.wallId);
          destroyedWallsRef.current = next;
          setDestroyedWalls(next);
        }
      } else if (msg.kind === 'hit' && msg.victim.startsWith('entity:')) {
        // Entity damage claim: applies ONLY if we are the entity's
        // authority (we simulate it). Others ignore — the authority's
        // next snapshot carries the new hp.
        const entityId = msg.victim.slice('entity:'.length);
        const sim = entitySimsRef.current.get(entityId);
        if (!sim) return;
        const died = damageEntity(sim, msg.damage);
        if (died) {
          killsRef.current[msg.shooter] = (killsRef.current[msg.shooter] ?? 0) + 1;
          pushFeedRef.current(`🎯 ${msg.shooterName} destroyed ${sim.name}`);
        }
      } else if (msg.kind === 'hit') {
        // Victim-authoritative: only the victim applies damage to itself.
        // Compute SYNCHRONOUSLY from fightersRef (mirrors applyHit below,
        // #29953597): side-effects inside a setFighters updater (killsRef
        // increment, feed push, notice) may run twice when React
        // double-invokes updaters in dev StrictMode/concurrent retries,
        // double-counting the kill and duplicating the feed line; and a
        // second hit arriving before the commit would read the stale
        // pre-hit hp/alive. Ref-first makes both hits land exactly once
        // and in order; damageFighter already no-ops on a dead fighter.
        if (msg.victim !== localPeerIdRef.current) return;
        // Spawn protection: ignore the claim entirely (no shield/HP
        // drain, no death) while protected. The E2E inject surface
        // clears the deadline before calling in (see below).
        if (isSpawnProtected(spawnProtectedUntilRef.current, nowSeconds())) return;
        const cur = fightersRef.current[localKey];
        if (!cur?.alive) return;
        const now = nowSeconds();
        const r = damageFighter(cur, shieldSplit(msg.damage), now, RESPAWN_DELAY);
        if (r.state === cur) return; // already dead: duplicate hit claim
        fightersRef.current = { ...fightersRef.current, [localKey]: r.state };
        setFighters((prev) => (prev[localKey] === cur ? { ...prev, [localKey]: r.state } : prev));
        tankRef.current?.kickVisual?.('impact');
        if (r.died) {
          killsRef.current[msg.shooter] = (killsRef.current[msg.shooter] ?? 0) + 1;
          pushFeedRef.current(`🎯 ${msg.shooterName} destroyed ${cur.name}`);
          showNotice('💀 Destroyed — respawning…', true, now);
        } else if (r.state.hp < cur.hp) {
          showNotice(`💥 Hit by ${msg.shooterName}!`, false, now);
        }
        publishLocalStateNowRef.current();
      } else if (msg.kind === 'ram') {
        // Victim-authoritative ram claim (mirror of `hit` above): only
        // the victim applies it. The attacker computed damage from the
        // closing speed ITS local sim saw; boundary dedup (claimRamSeq)
        // already dropped re-deliveries. Sender-binding in netClient
        // guarantees attacker === publisher.
        if (msg.victim !== localPeerIdRef.current) return;
        // Spawn protection also blocks ram kills (no damage, knockback
        // or death while protected).
        if (isSpawnProtected(spawnProtectedUntilRef.current, nowSeconds())) return;
        const cur = fightersRef.current[localKey];
        if (!cur?.alive) return;
        const now = nowSeconds();
        const r = damageFighter(cur, shieldSplit(msg.damage), now, RESPAWN_DELAY);
        if (r.state === cur) return;
        fightersRef.current = { ...fightersRef.current, [localKey]: r.state };
        setFighters((prev) => (prev[localKey] === cur ? { ...prev, [localKey]: r.state } : prev));
        tankRef.current?.kickVisual?.('impact');
        // Victim knockback: push our tank away from the attacker's latest
        // known pose, scaled by the claimed closing speed.
        {
          const attackerPose = remoteWorld.poses().find((p) => canonicalPeerId(p.tank.peerId) === canonicalPeerId(msg.attacker))?.pose;
          const rb = tankRef.current?.rigidBody;
          if (attackerPose && rb) {
            const myPos = rb.translation();
            const kb = computeRamKnockback({ x: myPos.x - attackerPose.x, z: myPos.z - attackerPose.z }, msg.relativeSpeed);
            if (r.died) {
              launch({ id: ++wreckSeq.current, start: now, x: myPos.x, z: myPos.z,
                vx: kb.x * 0.29, vz: kb.z * 0.29, yaw: tankRef.current!.getHullYaw(), color: cur.color, scale: 1 });
            }
            if (kb.x !== 0 || kb.z !== 0) rb.applyImpulse({ x: kb.x, y: 0, z: kb.z }, true);
            extraBurstsRef.current.push({ x: (myPos.x + attackerPose.x) / 2, y: TANK_GROUND_Y + 0.6, z: (myPos.z + attackerPose.z) / 2, color: '#ffb74d' });
          }
        }
        if (r.died) {
          killsRef.current[msg.attacker] = (killsRef.current[msg.attacker] ?? 0) + 1;
          pushFeedRef.current(`💥 ${msg.attackerName} rammed ${cur.name} to death`);
          showNotice('💀 Destroyed — respawning…', true, now);
        } else if (r.state.hp < cur.hp) {
          showNotice(`💥 Rammed by ${msg.attackerName}!`, false, now);
        }
        publishLocalStateNowRef.current();
      }
    },
    [remoteWorld, entityWorld, refreshRoster, showNotice, applyWallDamage, shieldSplit, aiConsensus, launch, confirmRam, pushShell],
  );
  const handleRemoteMessageRef = useRef(handleRemoteMessage);
  handleRemoteMessageRef.current = handleRemoteMessage;

  // Test-only injection surface (same class as __tank2tankDummyPos):
  // hand a victim-authoritative hit claim to the REAL message handler
  // so E2E can kill the local tank through the production
  // damage/respawn path — no other test can reach the local
  // death/respawn cycle (shells skip their owner). Victim id is read
  // live from the hidden p2p-status span so no peer id is faked.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankInjectHit?: (damage: number) => boolean;
    };
    w.__tank2tankInjectHit = (damage: number) => {
      const statusEl = document.querySelector('[data-testid="p2p-status"]');
      const victim = statusEl?.textContent?.split(':')[3] ?? '';
      if (!victim) return false;
      // Test-only surface: clear spawn protection first so E2E
      // death/respawn tests exercise the real damage path even when
      // injected inside the fresh-spawn window. Real remote `hit`
      // claims never clear it (only firing does).
      spawnProtectedUntilRef.current = 0;
      spawnProtectedLastSecRef.current = 0;
      setSpawnProtectedLeft(0);
      handleRemoteMessageRef.current({ kind: 'hit', victim, shooter: 'e2e-inject', shooterName: 'E2E', damage }, victim);
      return true;
    };
    return () => { delete w.__tank2tankInjectHit; };
  }, []);

  // BUG-32 E2E surface (same class as __tank2tankInjectHit): hand the
  // REAL local-sim applyHit a remote-owned shell hit against the local
  // fighter — the exact victim-side leg that double-damaged (remote
  // shell simulated locally + victim 'hit' claim). The targets memo is
  // not exposed, so route through the same pure guard the target uses:
  // apply iff localSimShouldApplyShellHit(remotePeerId, local) — the
  // spec asserts hp stays 100 after this, then drops to exactly 66
  // after ONE __tank2tankInjectHit(SHELL_DAMAGE) claim. Negative
  // control: reverting the guard in applyHit drops hp to 66 here.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankRemoteShellHit?: () => boolean;
    };
    w.__tank2tankRemoteShellHit = () => {
      const applies = localSimShouldApplyShellHit({ shooter: 'remote-peer-e2e', victimKey: localKey, localKey, localKeys: LOCAL_FIGHTER_KEYS });
      if (!applies) return false;
      const cur = fightersRef.current[localKey];
      if (!cur) return false;
      const r = damageFighter(cur, SHELL_DAMAGE, nowSeconds(), RESPAWN_DELAY);
      fightersRef.current = { ...fightersRef.current, [localKey]: r.state };
      setFighters((prev) => (prev[localKey] === cur ? { ...prev, [localKey]: r.state } : prev));
      return true;
    };
    return () => { delete w.__tank2tankRemoteShellHit; };
  }, []);

  // Scoreboard-growth diagnostic (same class as __tank2tankInjectHit):
  // inject N synthetic remote `state` messages through the REAL handler
  // so E2E can prove the touch scoreboard stays row-capped (and HUD
  // non-overlapping) in a busy arena — a second browser per peer would
  // be needed otherwise. Synthetic ids are unparseable peer ids (they
  // pass canonicalisation unchanged) far outside handleRemoteMessage's
  // self-echo guard. The roster prune (REMOTE_TIMEOUT_MS) clears them
  // like any silent peer, so the injection is self-limiting.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankInjectRemotes?: (count: number) => number;
    };
    w.__tank2tankInjectRemotes = (count: number): number => {
      if (!Number.isFinite(count) || count <= 0) return 0;
      const n = Math.min(64, Math.floor(count));
      const t = nowMs();
      for (let i = 0; i < n; i++) {
        // #29953653: index 0 reuses the LOCAL callsign at a distinct hp
        // (66) so E2E can prove duplicate-callsign rows coexist keyed by
        // fighter id (the old name key dropped one) — hp 66 also keeps it
        // distinguishable from the local row's 100 through every React
        // reconciliation path.
        const dupName = i === 0 ? (playerName || 'Player') : null;
        handleRemoteMessage({
          kind: 'state', peerId: `e2e-remote-${i}`, seq: seqRef.current++, t,
          name: dupName ?? `E2E-${i}`, color: '#888888', x: 50 + i * 3, z: 50 + i * 3,
          hullYaw: 0, turretYaw: 0, speed: 0, hp: dupName ? 66 : MAX_HP, alive: true,
        }, `e2e-remote-${i}`);
      }
      return n;
    };
    return () => { delete w.__tank2tankInjectRemotes; };
  }, [handleRemoteMessage, playerName]);

  // Kill-feed-burst diagnostic (same class as __tank2tankInjectRemotes):
  // push N feed lines through the REAL pushFeed path so E2E can prove
  // the touch HUD stays non-overlapping when kills stream in fast
  // (the feed stacks downward over the HP pill landscape-side).
  // Texts carry a per-call tag so successive bursts stay distinct;
  // lines expire via their own bornAt stamps like real kills.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankInjectKillFeed?: (count: number) => number;
    };
    w.__tank2tankInjectKillFeed = (count: number): number => {
      if (!Number.isFinite(count) || count <= 0) return 0;
      const n = Math.min(64, Math.floor(count));
      for (let i = 0; i < n; i++) pushFeedRef.current(`E2E kill ${i}`);
      return n;
    };
    return () => { delete w.__tank2tankInjectKillFeed; };
  }, []);

  // P2P-error-pill diagnostic (same class as __tank2tankInjectHit):
  // force the REAL Hud via setNetStatus so E2E can prove a long
  // transport error renders capped (netErrorDisplayText) without the
  // centred nowrap pill growing over the scoreboard/radar on phones
  // (#29953664). Passing no string clears back to connecting/idle.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankInjectNetError?: (message: string | null) => boolean;
    };
    w.__tank2tankInjectNetError = (message: string | null): boolean => {
      if (typeof message !== 'string' || message.trim().length === 0) {
        setNetStatus((prev) => (prev.state === 'error' ? { state: 'connecting', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, topicPeers: 0, transports: [], ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0 } : prev));
        return true;
      }
      setNetStatus({ state: 'error', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, topicPeers: 0, transports: [], ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0, error: message });
      return true;
    };
    return () => { delete w.__tank2tankInjectNetError; };
  }, []);

  // Join-gate clock: recomputes the pure stage at ~4Hz so the
  // deadline/text advance even when NetStatus is silent (wedged
  // bootstrap = zero emissions). Cheap: one setState at 4Hz max.
  const [, setJoinClockTick] = useState(0);
  useEffect(() => {
    // Tick only while the gate is locked (deadline/stage advance);
    // once unlocked this costs zero re-renders in steady-state play.
    const id = window.setInterval(() => {
      if (!joinStateRef.current.unlocked) setJoinClockTick((t) => t + 1);
    }, 250);
    return () => window.clearInterval(id);
  }, []);
  // Spawn-near-closest placement (helpers above): fires ONCE at join
  // time when the gate unlocks with a live remote pose (a peer has
  // published state — they only publish after THEIR gate readies, so
  // a real anchor candidate exists). Solo joins never fire the
  // measurement (fallback = default spawn, unchanged). Measurement
  // is deadline-bounded inside measurePeerRtts (2s shared budget per
  // peer); every failure path leaves the tank where it is — a
  // fallback verdict is RECORDED but does not consume the one-shot
  // (a later pose/RTT can still place), while a successful placement
  // is terminal. Respawns never re-run this (join-time only, per
  // Lane-0 handoff). The in-flight flag is set BEFORE the async leg
  // starts, so roster churn mid-measurement cannot double-fire.
  // Guards deliberately do NOT require topic-stage evidence, the
  // Rapier body, or publish permission: a peer reachable enough to
  // publish state to us is a valid anchor even on the relay leg
  // before our own topic evidence lands (the sandbox-era Lesson:
  // requiring every signal before acting wedges the action forever).
  useEffect(() => {
    const unlocked = effectiveGate.unlocked;
    if (!unlocked || effectiveGate.stage === 'offline' || offlineChosen) return;
    if (spawnNearPlacedRef.current || spawnNearInFlightRef.current) return;
    if (!netRef.current || !localPeerIdRef.current) return;
    const poses = remoteWorld.poses();
    if (poses.length === 0) return;
    spawnNearInFlightRef.current = true;
    void (async () => {
      try {
        const client = netRef.current;
        if (!client) return;
        const rtts = await client.measurePeerRtts().catch(() => []);
        if (spawnNearCancelledRef.current) return;
        const rttById = new Map(rtts.map((r) => [canonicalPeerId(r.peerId), r]));
        const candidates: { peerId: string; rttMs: number; direct: boolean; x: number; z: number }[] = [];
        const others: { x: number; z: number }[] = [];
        // BUG-QA-963-1 (QA @9638425, dist 4.79<5 AND 15.83>11 across
        // runs): exactly ONE peer moves. Both clients fire this effect
        // at join — the veteran also sees a fresh roster pose and would
        // teleport onto a ring around the newcomer, recentring the
        // newcomer's own ring (and vice versa), so the final distance
        // escaped the band on either side. The NEWCOMER places (higher
        // state seq — its stream started later); the veteran stands.
        // Eligibility needs both seqs: our own publish seq (seqRef) and
        // the anchor's newest received seq (rt.buffer.latest.seq).
        // BUG-QA-19-1 refinement: the mover designation itself must be
        // consensus-safe (peer-id order, see shouldPlaceNearAnchor) —
        // seqs are recorded on the verdict for diagnostics only.
        const moverEligible = Number.isFinite(seqRef.current) && seqRef.current >= 0;
        void moverEligible;
        let bestSelfSeq = -1;
        // BUG-QA-799-4 (escalated @7998275, dist 4.66<5 batch / 14.43>14
        // solo): snapshot poses AFTER the RTT await, never before it —
        // the anchor's own spawn-near teleport (or any drive) during the
        // measurement window left the ring centred on a stale pose, so
        // the live dist(A,B) fell outside [5,14] on either side.
        for (const { tank: rt, pose } of remoteWorld.poses()) {
          // Anchor on the NEWEST received snapshot, not the sampled
          // render pose: SnapshotBuffer.sample() renders ~120ms in the
          // past and extrapolates up to 1s along heading past the newest
          // snapshot, so a just-teleported/still-settling anchor reads
          // up to ~1u away from its live position and the placed ring
          // centre drifts outside the [5,14] band vs the anchor's live
          // pose (residual BUG-QA-799-4 @6498862: dist>14 in batch).
          // The spawn verdict must describe where the anchor IS now.
          const anchorPose = rt.buffer.latest ?? pose;
          others.push({ x: anchorPose.x, z: anchorPose.z });
          const anchorSeq = rt.buffer.latest?.seq ?? Number.NaN;
          if (anchorSeq > bestSelfSeq) bestSelfSeq = anchorSeq;
          const r = rttById.get(canonicalPeerId(rt.peerId));
          if (r) candidates.push({ peerId: rt.peerId, rttMs: r.rttMs, direct: r.direct, x: anchorPose.x, z: anchorPose.z });
          else if (rtts.length === 0) {
            // Relayed-only join: no direct ping landed yet (peers are
            // connected via Kubo relay before WebRTC completes), so a
            // measured-RTT-only candidate list would be empty and the
            // spawn would fall back to (0,0) — potentially >150u from
            // the veteran. Real measured RTTs (handled above) always
            // win when present; only the fully-unmeasured case uses
            // this conservative fallback.
            candidates.push({ peerId: rt.peerId, rttMs: 250, direct: false, x: anchorPose.x, z: anchorPose.z });
          }
        }
        // One-mover gate (BUG-QA-963-1 / BUG-QA-19-1): with no
        // measurable anchor, stay put. The verdict probe still records
        // the would-be placement (recorded below) so QA can observe
        // both sides, but only the designated mover teleports —
        // designated by canonical peer-id order so both sides agree
        // even when mesh lag made a received seq stale (the old
        // seq comparison let the veteran conclude IT was the
        // newcomer against a stale belief, so both moved).
        const res = spawnNearClosestPeer({ candidates, selfPeerId: localPeerIdRef.current, others });
        const isMover = !res.fallback && shouldPlaceNearAnchor(localPeerIdRef.current, res.anchorPeerId);
        spawnNearResultRef.current = res;
        setSpawnNearInfo(res);
        if (spawnNearCancelledRef.current) return;
        if (res.fallback) return; // unmeasurable/ring-exhausted: stay, retry on next roster change
        if (!isMover) { spawnNearPlacedRef.current = true; return; } // designated stander: verdict recorded, never teleports (BUG-QA-19-1)
        spawnNearPlacedRef.current = true;
        if (!fightersRef.current[localKey]?.alive) return;
        const live = tankRef.current;
        const rb = live?.rigidBody;
        if (!live || !rb) return;
        // Same teleport discipline as respawn(): restore Dynamic+
        // gravity first (a kinematic body would swallow the writes),
        // then translation + zeroed velocities + clearest-run heading.
        rb.setBodyType(0, true);
        rb.setGravityScale(1, true);
        rb.setTranslation({ x: res.x, y: SPAWN_POSITION[1], z: res.z }, true);
        rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
        rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
        rb.setRotation(hullYawQuaternion(spawnClearHeading({ x: res.x, z: res.z }).yaw), true);
        rb.wakeUp();
        live.resyncJuice?.();
        treadAnchor.current = null;
      } finally {
        spawnNearInFlightRef.current = false;
        // If we fell back (no anchor measurable yet) and poses exist,
        // the next roster/state change re-runs the effect; if a
        // placement succeeded the placed flag makes it terminal.
        if (!spawnNearPlacedRef.current && !spawnNearCancelledRef.current) setSpawnNearRetry((t) => t + 1);
      }
    })();
  }, [effectiveGate.unlocked, effectiveGate.stage, offlineChosen, remoteRoster, remoteWorld, spawnNearRetry]);
  // Unmount-only cancel for the in-flight placement leg above (a dep-
  // change cleanup here would silently void a valid measurement).
  useEffect(() => () => { spawnNearCancelledRef.current = true; }, []);
  // E2E/diagnostic surface (same class as the sandbox probe): the
  // join-time placement verdict, null until the leg completes.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankSpawnNear?: () => SpawnNearResult | null;
      __tank2tankRemotePrune?: () => PruneDecision[];
    };
    w.__tank2tankSpawnNear = () => spawnNearResultRef.current;
    // BUG-QA-19-2 diagnostics (QA @19ce341): the newest prune verdicts
    // with last-seen ages, so a cross-host hold can read WHY the
    // losing leg dropped (or deferred) a roster entry. Each verdict
    // also carries the peer's connEvidence row at prune time
    // (#29956390, Lane-0 #29953790 follow-up) so the 120s-relay-
    // cutoff correlation is one probe read, not a two-probe join.
    w.__tank2tankRemotePrune = () => remoteWorld.lastPruneDecisions;
    return () => { delete w.__tank2tankSpawnNear; delete w.__tank2tankRemotePrune; };
  }, [remoteWorld]);
  // start/stop the libp2p node for the lifetime of the scene
  // (joinEpoch: Retry button restarts the client; unmount cancels)
  useEffect(() => {
    void joinEpoch;
    const client = createNetClient(handleRemoteMessage, { spatialPosition: spatialPositionRef.current });
    netRef.current = client;
    const off = client.onStatus((s) => {
      setNetStatus(s);
      if (s.peerId) localPeerIdRef.current = s.peerId;
    });
    client.start().catch((e) => setNetStatus({ state: 'error', peerId: '', peers: 0, relayPeers: 0, playerPeers: 0, topicPeers: 0, transports: [], ipfsCid: null, ipfsSeeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0, error: String(e) }));
    const pruneId = window.setInterval(() => {
      // BUG-QA-19-2: defer pruning a silent peer that still has
      // transport-level live evidence (direct conn / mesh / topic
      // subscriber) — the losing cross-host leg collapsed to
      // relay-only transports and pruned a peer the reciprocal leg
      // still held. Bounded by REMOTE_CONNECTED_GRACE_MS inside
      // RemoteWorld; `bye` still removes immediately. The evidence
      // call is synchronous and cheap (conn list + two set scans).
      let connected: string[] = [];
      try { connected = netRef.current?.connectedPlayerPeerIds() ?? []; } catch { connected = []; }
      // #29956390: stamp the peer's conn class (direct vs limited-
      // relayed + live `limitSecondsLeft` countdown, #29953790) onto
      // each prune verdict so QA's hold can see a loss coinciding
      // with the 120s relay cutoff directly on the prune probe.
      // Diagnostic only — prune() never decides from it.
      let connEvidence: PeerConnEvidence[] = [];
      try { connEvidence = netRef.current?.connEvidence() ?? []; } catch { connEvidence = []; }
      if (remoteWorld.prune(undefined, connected, connEvidence).length > 0) refreshRoster();
    }, REMOTE_PRUNE_INTERVAL_MS);
    return () => {
      window.clearInterval(pruneId);
      off();
      const pid = localPeerIdRef.current;
      if (pid) client.publish({ kind: 'bye', peerId: pid });
      void client.stop().catch(() => undefined);
      netRef.current = null;
    };
  }, [handleRemoteMessage, remoteWorld, refreshRoster, joinEpoch]);

  // Publish local state on the 50 ms tick (20 Hz active): publish
  // immediately when the pose/HP/alive changed, else fall back to the
  // 4 Hz idle keepalive (STATE_IDLE_PUBLISH_INTERVAL_MS) so a parked
  // tank costs 5x less bandwidth while combat stays instant.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!joinStateRef.current.unlocked) return;
      const tank = tankRef.current;
      if (!tank?.group || !localPeerIdRef.current || !netRef.current) return;
      tank.group.getWorldPosition(_mp);
      const spin = fightersRef.current[localKey];
      const hullYaw = tank.getHullYaw();
      let turretYaw = hullYaw;
      if (tank.getMuzzleWorld(_turretPoint, _md)) turretYaw = Math.atan2(_md.x, _md.z);
      const hp = spin?.hp ?? MAX_HP;
      const alive = spin?.alive ?? true;
      const last = lastPublishRef.current;
      const changed = !last
        || Math.hypot(_mp.x - last.x, _mp.z - last.z) > 0.02
        || Math.abs(hullYaw - last.hullYaw) > 0.01
        || Math.abs(turretYaw - last.turretYaw) > 0.01
        || hp !== last.hp || alive !== last.alive;
      if (changed || !last || nowMs() - last.at >= STATE_IDLE_PUBLISH_INTERVAL_MS) {
        publishLocalStateNowRef.current();
      }
    }, STATE_PUBLISH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  // Kill-feed lines are id-stamped entries (pruneKillFeed, driven by
  // FrameDriver on the performance clock). The old per-line setTimeout
  // filter removed by TEXT, so a repeated identical line (same victim
  // destroyed twice) vanished when the first copy's timer fired.
  const pushFeed = useCallback((msg: string) => {
    const entry: KillFeedEntry = { id: feedId.current++, text: msg, bornAt: nowSeconds() };
    setFeed((f) => pushKillFeedEntry(f, entry));
  }, []);
  const pushFeedRef = useRef(pushFeed);
  pushFeedRef.current = pushFeed;

  const respawn = useCallback((key: string) => {
    // BUG-QAE230-1 (QA @e230c4b, Lane 1 #29953734): claim the respawn
    // SYNCHRONOUSLY in fightersRef first — the same ref-first pattern
    // damageFighter already uses. Before this, only setFighters ran:
    // the 200ms ticker re-read the still-dead ref until React committed
    // and re-teleported ~200ms later, stomping whatever Tank's
    // dead→alive leg had just settled (heading err π/2 + a tank that
    // reads 21.9u of phantom travel for a pose pair straddling the
    // re-teleport). The ref claim makes the ticker's re-read see
    // alive=true immediately, so each death respawns exactly once.
    // The setFighters updater below still guards on prev[key] identity
    // via spread (it no longer needs the ===cur check: fightersRef
    // already holds the claimed state, so prev IS that object or a
    // newer committed one — either way the spread keeps it).
    const claimed = fightersRef.current[key];
    if (claimed?.alive) return;
    // A dead fighter with respawnAt=null (fresh init for a dummy that
    // never died) has nothing to claim. The ticker only calls us when
    // respawnAt is set, so this guard keeps direct callers honest.
    if (!claimed?.respawnAt) return;
    const claimedState = { ...claimed, hp: MAX_HP, alive: true, respawnAt: null };
    fightersRef.current = { ...fightersRef.current, [key]: claimedState };
    const ref = key === localKey ? tankRef.current : dummyRefs.current.get(key);
    if (ref?.rigidBody) {
      // BUG-QAE677-1: dead tanks are kinematic-parked by Tank's useFrame;
      // restore Dynamic+gravity BEFORE teleporting here, or these writes
      // land on the kinematic ghost and the stepper discards them.
      ref.rigidBody.setBodyType(0, true);
      ref.rigidBody.setGravityScale(1, true);
      const spawn: [number, number, number] =
        key === localKey ? SPAWN_POSITION : (DUMMIES.find((d) => d.key === key)?.position ?? SANDBOX_TARGET_DEFS.find((d) => d.key === key)?.position ?? SPAWN_POSITION);
      ref.rigidBody.setTranslation({ x: spawn[0], y: spawn[1], z: spawn[2] }, true);
      ref.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      ref.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      // Respawn heading (#29953671 Lane 1): same clearest-run heading
      // Tank's dead→alive leg applies — yaw 0 faces the ~10u north
      // wall, so a fresh W wedged nose-first (smoke flake class).
      // Dummies keep authored yaw 0 (test-aimed, not user-driven).
      ref.rigidBody.setRotation(
        key === localKey
          ? hullYawQuaternion(spawnClearHeading({ x: spawn[0], z: spawn[2] }).yaw)
          : { x: 0, y: 0, z: 0, w: 1 },
        true,
      );
      // #29953715 (BUG-QAAB-1): Tank bodies are canSleep={false} now, so
      // the mesh-sync never skips a sleeping body — wake anyway so a
      // hypothetical sleeper still syncs the respawn transform.
      ref.rigidBody.wakeUp();
      ref.resyncJuice?.();
    }
    // Commit the ref-claimed state; spread (not identity-gated) so a
    // commit that lands after a concurrent damage lands on the latest.
    setFighters((prev) => (prev[key] ? { ...prev, [key]: claimedState } : prev));
    if (key === localKey) {
      // Death reset: keep half of total lifetime points (unspent + spent)
      // and wipe all upgrades so the player picks a fresh build on respawn.
      const nextEco = resetUpgradesOnDeath(ecoRef.current);
      ecoRef.current = nextEco;
      setEco(nextEco);
      shieldRef.current = 0;
      shieldRoundedRef.current = 0;
      setShieldView(0);
      hpRegenAccRef.current = 0;
      // Respawned local tank: fresh spawn protection (local only —
      // dummies/pen targets never get it).
      activateSpawnProtection();
      publishLocalStateNowRef.current();
    }
  }, [activateSpawnProtection]);

  // respawn ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = nowSeconds(); // same clock damageFighter stamps respawnAt with
      for (const f of Object.values(fightersRef.current)) {
        if (!f.alive && f.respawnAt !== null && now >= f.respawnAt) respawn(f.key);
      }
    }, RESPAWN_TICK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [respawn]);

  // radar blips from dummy + remote positions (refreshed at HUD rate)
  useEffect(() => {
    const id = window.setInterval(() => {
      const blips: RadarBlip[] = [];
      for (const d of [...DUMMIES, ...SANDBOX_TARGET_DEFS]) {
        const ref = dummyRefs.current.get(d.key);
        const g = ref?.group;
        if (!g) continue;
        g.getWorldPosition(_mp);
        const f = fightersRef.current[d.key];
        blips.push({ x: _mp.x, z: _mp.z, color: d.color, dead: !f?.alive });
      }
      remoteWorld.forEachPose((tank, pose) => {
        blips.push({ x: pose.x, z: pose.z, color: tank.color, dead: !pose.alive });
      });
      for (const e of entityWorld.list()) {
        if (!e.alive) continue;
        blips.push({ x: e.x, z: e.z, color: e.entityKind === 'boss' ? '#902999' : e.entityKind === 'ai' ? '#db4834' : '#bb962e', sizePx: e.entityKind === 'boss' ? 6 : 3 });
      }
      for (const shell of shellsRef.current) {
        blips.push({ x: shell.from.x, z: shell.from.z, color: shell.owner === localKey ? '#de910a' : '#ec4141', sizePx: 1.7 });
      }
      blipsRef.current = blips;
    }, 120);
    return () => window.clearInterval(id);
  }, [remoteWorld, entityWorld]);

  const fire = useCallback(() => {
    const tank = tankRef.current;
    const me = fightersRef.current[localKey];
    // Sandbox (0a2 slice 2): firing works while JOINING inside the
    // pen (local shells only — publish below still waits for the
    // gate). Ready/offline play is unchanged.
    const sandbox = !joinStateRef.current.unlocked;
    const derived = deriveUpgrades(ecoRef.current);
    const gunDamage = gunDamageFromUpgrades(ecoRef.current);
    if (!tank || !me?.alive || cooldownRef.current > 0) return;
    if (!tank.getMuzzleWorld(_mp, _md)) return;
    // Firing in the live arena ends spawn protection immediately
    // (sandbox shots do not: protection only arms on arena entry, so
    // there is nothing to clear while locked in the pen).
    if (!sandbox && isSpawnProtected(spawnProtectedUntilRef.current, nowSeconds())) clearSpawnProtection();
    const effectiveCooldown = sandbox ? FIRE_COOLDOWN : derived.reloadSeconds;
    cooldownRef.current = effectiveCooldown;
    cooldownDurationRef.current = effectiveCooldown;
    setCooldownDurationSeconds(effectiveCooldown);
    setCooldownEndsAt(nowSeconds() + effectiveCooldown);
    const jittered = applyBulletJitter(_md);
    const dirVec = new THREE.Vector3(jittered.x, 0, jittered.z);
    const bounces = sandbox ? 0 : derived.ricochetBounces;
    const shell: Shell = {
      id: shellId.current++,
      from: _mp.clone(),
      origin: tank.group?.getWorldPosition(new THREE.Vector3()).setY(_mp.y),
      dir: dirVec,
      speed: SHELL_SPEED,
      life: SHELL_LIFE,
      owner: localKey,
      damage: gunDamage,
      bouncesLeft: bounces > 0 ? bounces : undefined,
      round: derived.heavyMultiplier > 1 ? 'heavy' : derived.damageMultiplier > 1 ? 'piercing' : 'standard',
    };
    pushShell(shell);
    // Cosmetic recoil (#29953660): barrel droop spring kick — visual only.
    tank.kickVisual?.('recoil');
    // broadcast the shot so remote peers simulate the same shell
    // (sandbox shots stay local: the gate is not ready yet)
    publishLocalStateNowRef.current();
    const net = sandbox ? null : netRef.current;
    if (net && localPeerIdRef.current) {
      net.publish({
        kind: 'fire',
        peerId: localPeerIdRef.current,
        name: playerName || 'Player',
        seq: shell.id,
        t: nowMs(),
        from: { x: shell.from.x, y: shell.from.y, z: shell.from.z },
        dir: { x: shell.dir.x, y: shell.dir.y, z: shell.dir.z },
        ...(bounces > 0 ? { bounces } : {}),
      });
    }
  }, [playerName, pushShell, clearSpawnProtection]);

  const fireRef = useRef(fire);
  fireRef.current = fire;

  // Mobile touch layout: coarse-pointer / touch devices (or narrow
  // viewports) get the twin thumbsticks + FIRE button. LIVE-evaluated
  // (resize/orientation/coarse-MQL) via useTouchLayout — rotating the
  // phone mid-game now swaps portrait<->short-landscape HUD geometry
  // instead of keeping the mount-time portrait lift (QA @4157c6b).
  // Desktop keeps pointerEvents untouched.
  const { touchLayout, touchCss, signature: touchSignature } = useTouchLayout();

  // Touch FIRE poll: while the FIRE button is held, fire at the
  // weapon's own cadence — `fire()` already
  // enforces cooldown + alive, so a plain rAF poll is safe and needs no
  // edge detection. Runs only on touch layouts.
  useEffect(() => {
    if (!touchLayout) return;
    let raf = 0;
    const poll = () => {
      raf = requestAnimationFrame(poll);
      if (touchInput.firing) fireRef.current();
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [touchLayout]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      // Primary-button pointer presses only. Filter on pointerType,
      // NOT on touchLayout: hybrid devices (touchscreen laptops,
      // tablets with a mouse/trackpad) show the thumbsticks because
      // maxTouchPoints>0, and gating on touchLayout silenced their
      // real mouse clicks entirely — no FIRE button is reachable
      // while a hand stays on the mouse. Touch/pen pointerdowns are
      // the thumbsticks/FIRE button's business (their own handlers
      // own them; a stray arena tap is not a shot command and must
      // not double-fire alongside them — cooldown would dedupe
      // anyway, but the intent is explicit here).
      if (e.button === 0 && e.pointerType === 'mouse') fireRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.code === 'KeyU') {
        if (e.repeat) return;
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
        setUpgradeOpen((o) => !o);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        // Ignore key-repeat: the OS refires keydown ~30x/s while held,
        // and fire()'s cooldown tap alone would turn a held spacebar
        // into a permanent full-auto stream + page scroll attempts.
        // One press = one shot command; the cooldown owns cadence.
        if (e.repeat) return;
        fireRef.current();
      }
    };
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, []);

  const expireShells = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    const arr = shellsRef.current;
    let w = 0;
    for (let r = 0; r < arr.length; r++) {
      if (!gone.has(arr[r].id)) arr[w++] = arr[r];
    }
    arr.length = w;
    syncShellCountDom();
  }, [syncShellCountDom]);

  const entityImpactLogRef = useRef<{ victim?: string; shooter?: string; simHp?: number } | null>(null);
  const handleImpact = useCallback(
    (rec: { victim?: string; shooter?: string; at?: { x: number; y: number; z: number }; shellId?: number; damage?: number }) => {
      entityImpactLogRef.current = { victim: rec.victim, shooter: rec.shooter, simHp: rec.victim?.startsWith('entity:') ? entitySimsRef.current.get(rec.victim.slice('entity:'.length))?.hp : undefined };
      if (rec.victim === localKey) {
        // Spawn protection absorbs entity shells too: no notice, no
        // shield/HP drain while protected (the burst in Shells still
        // shows the impact shimmer).
        if (isSpawnProtected(spawnProtectedUntilRef.current, nowSeconds())) return;
        showNotice(shieldRef.current >= (rec.damage ?? SHELL_DAMAGE) ? 'Shield absorbed hit' : '💥 Hit! Hull damaged');
        tankRef.current?.kickVisual?.('impact');
        // Entity-owned shell (2026-12-16): the victim's OWN sim detected
        // the hit, so victim-authority applies it here directly (the
        // BUG-32 guard blocks it in applyHit because the shooter is not
        // a local fighter — correct for player shells, whose claims
        // arrive via `hit`; entity shells have no shooter machine to
        // claim from, the authority publishes `fire` only).
        if (rec.shooter?.startsWith('entity:')) {
          const cur = fightersRef.current[localKey];
          if (cur?.alive) {
            const r = damageFighter(cur, shieldSplit(rec.damage ?? SHELL_DAMAGE), nowSeconds(), RESPAWN_DELAY);
            if (r.state !== cur) {
              fightersRef.current = { ...fightersRef.current, [localKey]: r.state };
              setFighters((prev) => (prev[localKey] === cur ? { ...prev, [localKey]: r.state } : prev));
              if (r.died) showNotice('💀 Destroyed — respawning…', true);
            }
            publishLocalStateNowRef.current();
          }
        }
      }
      // remote victim: victim-authoritative — send a hit claim
      const aiShooter = rec.shooter?.startsWith('entity:') ? entitySimsRef.current.get(rec.shooter.slice(7)) : undefined;
      // The elected AI client resolves the sweep and claims a hit with
      // its own signed identity. Replicas never apply projectile damage.
      if (rec.victim && !LOCAL_FIGHTER_KEYS.has(rec.victim) && (rec.shooter === localKey || aiShooter)
        && !(rec.victim.startsWith('entity:') && entitySimsRef.current.has(rec.victim.slice(7)))) {
        const net = netRef.current;
        if (net && localPeerIdRef.current) {
          net.publish({
            kind: 'hit',
            victim: rec.victim,
            shooter: localPeerIdRef.current,
            shooterName: aiShooter?.name ?? (playerName || 'Player'),
            damage: Math.min(1000, Math.max(1, Math.round(rec.damage ?? SHELL_DAMAGE))),
            // Shot identity for exact hit-claim dedup (#29953665 Lane 0,
            // stamped here per its request): same shellId counter value
            // already sent as fire.seq, so (shooter, victim, seq) matches
            // the fire leg. Absent only if Shells failed to pass it —
            // receiver then falls back to the legacy windowed claim.
            ...(rec.shellId !== undefined ? { seq: rec.shellId } : {}),
          });
        }
      }
    },
    [playerName, showNotice, shieldSplit],
  );

  const handleKill = useCallback(
    (victimKey: string) => {
      const victim = fightersRef.current[victimKey];
      const entity = victimKey.startsWith('entity:') ? entityWorld.get(victimKey.slice(7)) : undefined;
      if (victimKey === localKey) {
        showNotice('💀 Destroyed — respawning…', true);
        pushFeed(`${victim?.name ?? 'You'} was destroyed`);
      } else {
        killsRef.current[localKey] = (killsRef.current[localKey] ?? 0) + 1;
        pushFeed(`🎯 ${playerName} destroyed ${victim?.name ?? entity?.name ?? victimKey}`);
        // Sandbox economy: a dummy kill pays points (carry into arena).
        // Pen targets pay their own (lower) warm-up rate.
        const pts = SANDBOX_TARGET_KEYS.has(victimKey)
          ? SANDBOX_POINTS_PER_TARGET_KILL
          : entity
            ? (entity.entityKind === 'polygon' ? entity.value : Math.max(POINTS_PER_ENTITY_KILL, entity.value))
            : SANDBOX_POINTS_PER_KILL;
        setEco((e) => awardPoints(e, pts));
      }
    },
    [playerName, pushFeed, showNotice, entityWorld],
  );

  const targetsRef = useRef<Target[]>([]);
  const ramLastClaimRef = useRef(new Map<string, number>());
  const ramSeqRef = useRef(1);
  const handleRamCollision = useCallback((payload: import('@react-three/rapier').CollisionEnterPayload) => {
    const rb = tankRef.current?.rigidBody;
    const other = payload.other.rigidBody;
    if (!fightersRef.current[localKey]?.alive || !rb || !other) return;
    const data = other.userData as { type?: string; peerId?: string; entityId?: string } | undefined;
    const peer = data?.type === 'remote-tank' && data.peerId ? canonicalPeerId(data.peerId) : undefined;
    const entity = data?.type === 'entity' && data.entityId ? entityWorld.get(data.entityId) : undefined;
    const dummy = data?.type === 'tank' ? [...dummyRefs.current].find(([, ref]) => ref?.rigidBody?.handle === other.handle) : undefined;
    const key = peer ?? (entity ? entityVictimId(entity.entityId) : dummy?.[0]);
    if (!key || key === localPeerIdRef.current) return;
    const me = rb.translation();
    const pos = other.translation();
    const normal = { x: pos.x - me.x, z: pos.z - me.z };
    const pose = peer ? remoteWorld.get(peer)?.buffer.latest : entity;
    const velocity = pose ? remoteVelocityFromPose(pose.hullYaw, pose.speed) : other.linvel();
    const approach = closingSpeed(approachVelocity.current, { x: 0, z: 0 }, normal);
    // A stationary victim must not mirror the attacker's ram claim.
    if (approach < 1) return;
    const closing = closingSpeed(approachVelocity.current, velocity, normal);
    const now = nowSeconds();
    const claim = ramClaimForContact({ victimPeerId: key, closingSpeed: closing }, now, ramLastClaimRef.current.get(key));
    if (!claim) return;
    for (const [id, at] of ramLastClaimRef.current) {
      if (now - at > 2) { ramLastClaimRef.current.delete(id); recentRams.current.delete(id); }
    }
    ramLastClaimRef.current.set(key, now);
    const charged = shieldRamDamage(approach, closing, shieldRef.current);
    const damage = Math.round((charged || claim.damage) * statsRef.current.bodyDamageMultiplier);
    if (charged) shieldSplit(CHARGE_COST);
    const kb = computeRamKnockback(normal, closing);
    if (!charged) rb.applyImpulse({ x: -kb.x, y: 0, z: -kb.z }, true);
    tankRef.current?.kickVisual('impact');
    extraBurstsRef.current.push({ x: (me.x + pos.x) / 2, y: 0.85, z: (me.z + pos.z) / 2,
      color: charged ? '#00cfff' : '#ffb74d', energy: charged ? 1.7 : 1 });
    const isPolygon = entity?.entityKind === 'polygon';
    const wreck: Wreck = {
      id: ++wreckSeq.current, start: now, x: pos.x, z: pos.z, vx: kb.x * 0.29, vz: kb.z * 0.29,
      yaw: pose?.hullYaw ?? dummy?.[1]?.getHullYaw() ?? 0, scale: entity?.scale ?? 1,
      color: isPolygon ? '' : ((peer && remoteWorld.get(peer)?.color) || fightersRef.current[key]?.color || '#c2571b'),
      kind: isPolygon ? 'polygon' : 'tank',
      polygonLevel: isPolygon ? entity.level : undefined,
    };
    if (dummy || (entity && entitySimsRef.current.has(entity.entityId))) {
      const target = targetsRef.current.find((t) => t.key === key);
      if (target?.applyHit(localKey, damage)) {
        launch(wreck);
        handleKill(key);
      } else if (dummy) {
        other.applyImpulse({ x: kb.x, y: 0, z: kb.z }, true);
      }
      return;
    }
    // A remote wreck appears only after the victim or AI authority
    // confirms death in its usual state snapshot.
    const self = localPeerIdRef.current;
    const net = netRef.current;
    if (!net || !self) return;
    recentRams.current.set(key, wreck);
    if (entity) {
      net.publish({ kind: 'hit', victim: key, shooter: self, shooterName: playerName, damage, seq: shellId.current++ });
    } else {
      net.publish({ kind: 'ram', victim: key, attacker: self, attackerName: playerName || 'Player',
        damage, relativeSpeed: claim.relativeSpeed, seq: ramSeqRef.current++, t: nowMs() });
    }
  }, [playerName, remoteWorld, entityWorld, handleKill, launch, shieldSplit]);

  // Sandbox pen wall hit (local economy only): crack progression +
  // hit/break points. Ref-first like damageFighter so rapid fire in
  // one frame cannot double-pay (hp claim lands synchronously).
  const handleSandboxHit = useCallback((wallId: string, damage: number) => {
    const cur = sandboxWallHpRef.current[wallId];
    if (cur === undefined || cur <= 0) return;
    const next = sandboxDamageWall(cur, damage);
    sandboxWallHpRef.current = { ...sandboxWallHpRef.current, [wallId]: next };
    setSandboxWallHp(sandboxWallHpRef.current);
    const broke = next <= 0 && cur > 0;
    setEco((e) => awardPoints(e, SANDBOX_POINTS_PER_WALL_HIT + (broke ? SANDBOX_POINTS_PER_WALL_BREAK : 0)));
    if (broke) showNotice('🧱 Sandbox wall broken — breakout!', false);
  }, [showNotice]);

  // Stash wall hit (Lane 14 #29956563): same ref-first claim
  // discipline as the sandbox pen — crack progression is render-side
  // (WorldEvents cracks by quartile), broke opens the wall.
  // EVERY chamber wall routes here (`stash-weak:` west entry at the
  // 120hp budget, `stash-n:/s:/e:` side walls at 340hp); pristine hp
  // comes from stashWallInitialHp. Breaks sync over P2P on the wire
  // wallHit/wallDown protocol (`at` anchor from the chamber centre
  // region is cosmetic — receivers merge ids max-wins/down-wins).
  const handleStashHit = useCallback((wallId: string, damage: number) => {
    if (!wallId.startsWith('stash-')) return;
    const initialHp = stashWallInitialHp(wallId);
    if (initialHp <= 0) return;
    const base = stashWallHpRef.current[wallId] ?? initialHp;
    if (base <= 0) return;
    const next = damageStashWall(base, damage);
    stashWallHpRef.current = { ...stashWallHpRef.current, [wallId]: next };
    setStashWallHp(stashWallHpRef.current);
    const broke = next <= 0 && base > 0;
    const net = netRef.current;
    const selfId = localPeerIdRef.current;
    if (net && selfId) {
      net.publish({ kind: 'wallHit', peerId: selfId, wallId, seq: seqRef.current++, t: nowMs(), damage, at: { x: 0, y: TANK_GROUND_Y, z: 0 } });
      if (broke) net.publish({ kind: 'wallDown', peerId: selfId, wallId, seq: seqRef.current++, t: nowMs() });
    }
    if (broke) {
      showNotice('🗝️ Stash wall blasted open!', false);
      const chamber = streamedStashesRef.current.find((s) => wallId.endsWith(`${s.chunk[0]},${s.chunk[1]}`));
      if (chamber) {
        extraBurstsRef.current.push({ x: chamber.center.x, y: TANK_GROUND_Y + 0.6, z: chamber.center.z, color: BURST_WALL_COLOR, energy: 2.2 });
      }
    }
  }, [showNotice]);

  // E2E/diagnostic surface (Lane 14 #29956563, same class as the
  // sandbox probe): nearest-stash target + weak-wall hp + a direct
  // damage hook so the blast budget can be proven without aimed
  // shots at a moving turret, plus the streamed rooms near the tank.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankStash?: () => { id: string; chunk: [number, number]; center: { x: number; z: number }; weakWall: { id: string; x: number; z: number }; hp: number; looted: boolean } | null;
      __tank2tankStashHit?: (wallId: string, damage: number) => boolean;
    };
    w.__tank2tankStash = () => {
      const g = tankRef.current?.group;
      if (!g) return null;
      g.getWorldPosition(_dp);
      const s = findStashNear(_dp.x, _dp.z);
      stashTargetRef.current = s;
      if (!s) return null;
      return {
        id: s.id, chunk: s.chunk, center: s.center, weakWall: s.weakWall,
        hp: stashWallHpRef.current[s.weakWall.id] ?? s.weakWallHp,
        looted: lootedStashesRef.current.has(s.id),
      };
    };
    w.__tank2tankStashHit = (wallId, damage) => {
      const before = stashWallHpRef.current[wallId] ?? stashWallInitialHp(wallId);
      handleStashHit(wallId, damage);
      return (stashWallHpRef.current[wallId] ?? stashWallInitialHp(wallId)) !== before;
    };
    // Staging teleport (Lane 14 #29956563, same discipline as the
    // respawn/spawn-near teleports above): staging-drive across
    // ~70u of maze in headless E2E is the flaky leg — the world-
    // events spec teleports WEST of the weak wall, then drives/
    // aims/fires/enters FOR REAL through the shipped physics.
    const w3 = w as unknown as { __tank2tankTeleport?: (x: number, y: number, z: number) => boolean };
    w3.__tank2tankTeleport = (x, y, z) => {
      const rb = tankRef.current?.rigidBody;
      if (!rb || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
      rb.setBodyType(0, true);
      rb.setGravityScale(1, true);
      rb.setTranslation({ x, y, z }, true);
      rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
      rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
      rb.wakeUp();
      tankRef.current?.resyncJuice?.();
      return true;
    };
    return () => { delete w.__tank2tankStash; delete w.__tank2tankStashHit; delete w3.__tank2tankTeleport; };
  }, [handleStashHit]);

  // Tank entered a chamber: loot the crate (once; re-entry is quiet).
  // Pays STASH_LOOT_POINTS so blasting into a stash directly fuels
  // upgrades (the points are local-only economy, like kill points).
  const handleStashEntered = useCallback((stashId: string) => {
    if (lootedStashesRef.current.has(stashId)) return;
    const next = new Set(lootedStashesRef.current);
    next.add(stashId);
    lootedStashesRef.current = next;
    setLootedStashes(next);
    setEco((e) => awardPoints(e, STASH_LOOT_POINTS));
    showNotice('🎁 Stash looted! +200 pts', false);
  }, [showNotice]);

  const buySandboxUpgrade = useCallback((track: 'damage' | 'heavy') => {
    setEco((e) => buyUpgrade(e, track));
  }, []);
  const buyArenaUpgrade = useCallback((track: UpgradeTrack) => {
    if (!fightersRef.current[localKey]?.alive) return;
    const prev = ecoRef.current;
    const next = buyUpgrade(prev, track);
    if (next === prev) return;
    ecoRef.current = next;
    setEco(next);
    if (track === 'maxHp') {
      const prevMax = deriveUpgrades(prev).maxHp;
      const nextMax = deriveUpgrades(next).maxHp;
      const deltaHp = Math.max(0, nextMax - prevMax);
      const cur = fightersRef.current[localKey];
      if (cur?.alive && deltaHp > 0) {
        const updated = { ...cur, hp: Math.min(nextMax, cur.hp + deltaHp) };
        fightersRef.current = { ...fightersRef.current, [localKey]: updated };
        setFighters((p) => (p[localKey] ? { ...p, [localKey]: updated } : p));
      }
    }
  }, []);

  // E2E/diagnostic surface (same class as __tank2tankInjectHit):
  // sandbox state probe + direct damage so the breakout budget can
  // be proven without 6+ aimed shots at a moving turret.
  useEffect(() => {
    const w = window as unknown as {
      __tank2tankSandbox?: () => { points: number; damageLevel: number; heavyLevel: number; wallHp: Record<string, number>; active: boolean };
      __tank2tankSandboxHit?: (wallId: string, damage: number) => boolean;
      __tank2tankSandboxBuy?: (track: 'damage' | 'heavy') => boolean;
    };
    w.__tank2tankSandbox = () => ({
      points: sandboxEcoRef.current.points,
      damageLevel: sandboxEcoRef.current.damageLevel,
      heavyLevel: sandboxEcoRef.current.heavyLevel,
      wallHp: { ...sandboxWallHpRef.current },
      active: !joinStateRef.current.unlocked,
    });
    w.__tank2tankSandboxHit = (wallId, damage) => {
      const before = sandboxWallHpRef.current[wallId];
      handleSandboxHit(wallId, damage);
      return sandboxWallHpRef.current[wallId] !== before;
    };
    w.__tank2tankSandboxBuy = (track) => { buySandboxUpgrade(track); return true; };
    // Sandbox targets probe (slice 3): live poses + fighter state of
    // the in-pen targets so E2E can aim at the REAL position (same
    // class as __tank2tankDummyPos). Null entries = mesh unmounted
    // (sandbox dissolved) — honest pre-ready evidence.
    const w2 = w as unknown as { __tank2tankSandboxTargets?: () => { key: string; name: string; x: number; z: number; hp: number; alive: boolean }[] };
    w2.__tank2tankSandboxTargets = () => SANDBOX_TARGET_DEFS.map((d) => {
      const g = dummyRefs.current.get(d.key)?.group;
      const f = fightersRef.current[d.key];
      if (g) { g.getWorldPosition(_dp); return { key: d.key, name: d.name, x: _dp.x, z: _dp.z, hp: f?.hp ?? 0, alive: f?.alive ?? false }; }
      return { key: d.key, name: d.name, x: d.position[0], z: d.position[2], hp: f?.hp ?? 0, alive: f?.alive ?? false };
    });
    return () => { delete w.__tank2tankSandbox; delete w.__tank2tankSandboxHit; delete w.__tank2tankSandboxBuy; delete w2.__tank2tankSandboxTargets; };
  }, [handleSandboxHit, buySandboxUpgrade]);

  targetsRef.current = useMemo<Target[]>(() => {
    const mk = (key: string): Target => ({
      key,
      name: fightersRef.current[key]?.name ?? key,
      getPos: (out) => {
        // Dead fighters are neither hittable nor shadowing a shell —
        // the Tank component parks their physics body + eases the
        // model to scale 0 (#29953574), and shells skip them here.
        if (!fightersRef.current[key]?.alive) return null;
        const g = key === localKey ? tankRef.current?.group : dummyRefs.current.get(key)?.group;
        if (!g) return null;
        g.getWorldPosition(out);
        return out;
      },
      getHp: () => fightersRef.current[key]?.hp ?? 0,
      applyHit: (shooter: string, damage: number) => {
        // BUG-32: a remote-owned shell hitting the LOCAL fighter must
        // not damage it here — the shooter's peer also publishes a
        // victim-authoritative 'hit' claim (handleImpact) and the
        // 'hit' handler above is the single damage path for remote
        // hits. Applying both dealt 2xSHELL_DAMAGE (100 -> 32). The
        // impact burst/onImpact still fire in Shells (visual + claim
        // publication are in handleImpact, gated on shooter===local).
        if (!localSimShouldApplyShellHit({ shooter, victimKey: key, localKey, localKeys: LOCAL_FIGHTER_KEYS })) return false;
        // Spawn protection: a local-sim shell (own/dummy) must not
        // damage the freshly spawned local tank either. Remote shells
        // are already excluded above (their `hit` claim owns damage
        // and is spawn-guarded in handleRemoteMessage).
        if (key === localKey && isSpawnProtected(spawnProtectedUntilRef.current, nowSeconds())) return false;
        // Compute `died` SYNCHRONOUSLY from the ref, not inside the
        // setFighters updater: React does not run updaters before the
        // next line executes, so the old `died = r.died` inside the
        // updater was still false when Shells read the return value —
        // onKill (kill-feed line + kills increment) silently never
        // fired for local/dummy kills (QA BUG-17 root cause: the spec's
        // feed poll timed out with the kill itself proven). Updating
        // the ref immediately also makes a second shell in the same
        // frame see the pre-hit hp/alive state.
        const cur = fightersRef.current[key];
        if (!cur) return false;
        const r = damageFighter(cur, damage, nowSeconds(), RESPAWN_DELAY);
        fightersRef.current = { ...fightersRef.current, [key]: r.state };
        setFighters((prev) => (prev[key] === cur ? { ...prev, [key]: r.state } : prev));
        return r.died;
      },
    });
    const localAndDummies = [mk(localKey), ...DUMMIES.map((d) => mk(d.key)), ...SANDBOX_TARGET_DEFS.map((d) => mk(d.key))];
    // remote tanks are targets too (victim-authoritative hit claims)
    const remoteTargets: Target[] = remoteWorld.list().map((t) => ({
      key: t.peerId,
      name: t.name,
      getPos: (out) => {
        if (!t.alive) return null;
        const pose = t.buffer.sample(nowMs());
        return pose ? out.set(pose.x, TANK_GROUND_Y, pose.z) : null;
      },
      getHp: () => remoteWorld.get(t.peerId)?.hp ?? 0,
      // no local application: the victim applies damage on receipt
      applyHit: () => false,
    }));
    // Entities are targets too (2026-12-16): enemy shells (entity-owned)
    // damage the local fighter through the BUG-32 guard (shooter is not
    // local/peer → false; the authority's own shells hitting *its*
    // local target route via onImpact→hit claim like remote players).
    // If WE authority the entity, apply locally; else claim-only.
    const entityTargets: Target[] = entityWorld.list().map((m) => ({
      key: entityVictimId(m.entityId),
      radius: 1.35 * m.scale,
      name: m.name,
      getPos: (out) => {
        const sim = entitySimsRef.current.get(m.entityId);
        if (sim) return sim.alive ? out.set(sim.x, TANK_GROUND_Y, sim.z) : null;
        const pose = entityWorld.get(m.entityId);
        return pose?.alive ? out.set(pose.x, TANK_GROUND_Y, pose.z) : null;
      },
      getHp: () => entitySimsRef.current.get(m.entityId)?.hp ?? entityWorld.get(m.entityId)?.hp ?? 0,
      applyHit: (shooter, damage) => {
        const sim = entitySimsRef.current.get(m.entityId);
        if (!sim) return false; // not ours: onImpact publishes the claim
        const died = damageEntity(sim, damage);
        if (!died && shooter.startsWith('entity:')) {
          const attackerId = shooter.slice(7);
          if (attackerId !== m.entityId) retaliateEntity(sim, attackerId);
        }
        if (died && shooter !== localKey) {
          killsRef.current[shooter] = (killsRef.current[shooter] ?? 0) + 1;
          const shooterLabel = shooter.startsWith('entity:')
            ? (entitySimsRef.current.get(shooter.slice(7))?.name ?? entityWorld.get(shooter.slice(7))?.name ?? shooter)
            : shooter;
          pushFeedRef.current(`🎯 ${shooterLabel} destroyed ${sim.name}`);
        }
        return died;
      },
    }));
    return [...localAndDummies, ...remoteTargets, ...entityTargets];
    // remoteRoster + entityWorld intentionally included: rebuild targets
    // when rosters change (entityWorld identity is stable; its LIST is
    // read live — targets rebuild on roster changes and first authority
    // acquisition rides the remoteRoster change in practice).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteWorld, remoteRoster, entityWorld, entityEpoch]);

  // per-frame: cooldown, tread marks (distance-spaced, fading, pruned),
  // centre-notice expiry. Treads used to spawn on a 0.22s timer as a single
  // centre dash and NEVER expire (up to 260 permanent planes); now paired
  // strips drop every TREAD_MARK_SPACING of travel and fade via
  // pruneTreads/treadOpacity (see constants.ts + Effects.TreadMark).
  // Nested (like FrameDriver) so it closes over the spawn refs:
  // keeps the spawn Shield bubble glued to the local tank's world
  // pose every frame. Only mounted while shieldMax === 0 (Tank
  // mounts its own pool-driven Shield when a shield pool exists —
  // that one cannot see spawn protection without a Tank prop).
  function ShieldFollower({ bodyRef, poolRef, protectedUntilRef }: {
    bodyRef: React.RefObject<import('@react-three/rapier').RapierRigidBody | null>;
    poolRef: React.RefObject<number>;
    protectedUntilRef: React.RefObject<number>;
  }) {
    const anchor = useRef<THREE.Group>(null);
    useFrame(() => {
      const g = anchor.current;
      const tank = tankRef.current?.group;
      if (!g) return;
      if (tank) tank.getWorldPosition(g.position);
    });
    return (
      <group ref={anchor}>
        <Shield body={bodyRef} pool={poolRef} protectedUntil={protectedUntilRef} />
      </group>
    );
  }

  function FrameDriver() {
    const { clock } = useThree();
    useFrame((state, delta) => {
      if (cooldownRef.current > 0) {
        // Ref only — no setState in useFrame. The reload bar reads the
        // fire-time stamp via Hud's own timer (#29953661); this counter
        // remains the authoritative fire gate.
        cooldownRef.current = Math.max(0, cooldownRef.current - delta);
      }
      // Slow passive HP & shield regeneration (scales with `regen` rank).
      // Points NEVER accrue passively for simply staying alive (the
      // survival-banking helper stays exported in upgrades.ts for
      // back-compat but is deliberately not called here — points come
      // from kills, stash loot, pen farming only).
      {
        const cur = fightersRef.current[localKey];
        if (cur?.alive) {
          const s = statsRef.current;
          const maxShield = s.shieldMax;
          if (shieldRef.current < maxShield && s.shieldRegenPerSecond > 0) {
            shieldRef.current = Math.min(maxShield, shieldRef.current + delta * s.shieldRegenPerSecond);
          } else if (shieldRef.current > maxShield) {
            shieldRef.current = maxShield;
          }
          const roundedShield = Math.round(shieldRef.current);
          if (roundedShield !== shieldRoundedRef.current) {
            shieldRoundedRef.current = roundedShield;
            setShieldView(shieldRef.current);
          }
          if (cur.hp < s.maxHp && s.hpRegenPerSecond > 0) {
            hpRegenAccRef.current += delta * s.hpRegenPerSecond;
            const whole = Math.floor(hpRegenAccRef.current);
            if (whole >= 1) {
              hpRegenAccRef.current -= whole;
              const nextHp = Math.min(s.maxHp, cur.hp + whole);
              if (nextHp !== cur.hp) {
                const updated = { ...cur, hp: nextHp };
                fightersRef.current = { ...fightersRef.current, [localKey]: updated };
                setFighters((prev) => (prev[localKey]?.alive ? { ...prev, [localKey]: updated } : prev));
              }
            }
          } else {
            hpRegenAccRef.current = 0;
            if (cur.hp > s.maxHp) {
              const updated = { ...cur, hp: s.maxHp };
              fightersRef.current = { ...fightersRef.current, [localKey]: updated };
              setFighters((prev) => (prev[localKey]?.alive ? { ...prev, [localKey]: updated } : prev));
            }
          }
        }
      }
      // Centre notice: clear once its kind's life elapses (hits ~2.2s;
      // destroyed covers respawn + a beat). Without this the pill stuck
      // forever — the comment here promised a fade that never existed.
      if (noticeRaisedAt.current !== null) {
        // SAME clock as showNotice's stamp (performance timeline). Using
        // THREE clock.elapsedTime here made ages negative by the
        // home-screen idle load offset — clamped, the pill never expired.
        const age = noticeAgeSeconds(noticeRaisedAt.current, nowSeconds());
        if (isNoticeExpired(age, noticeLifeFor(noticeDestroyed.current))) {
          noticeRaisedAt.current = null;
          setNotice(null);
        }
      }
      // Spawn-protection HUD countdown: setState ONLY when the whole
      // second changes (or flips to 0 at expiry) — never per frame.
      if (spawnProtectedUntilRef.current > 0) {
        const rem = spawnProtectionRemaining(spawnProtectedUntilRef.current, nowSeconds());
        const sec = Math.ceil(rem);
        if (sec !== spawnProtectedLastSecRef.current) {
          spawnProtectedLastSecRef.current = sec;
          if (sec <= 0) spawnProtectedUntilRef.current = 0;
          setSpawnProtectedLeft(sec);
        }
      }
      // Kill-feed expiry (performance clock, same as the raise stamps).
      // #29953666: identity prune — unchanged array = no expiry, not even
      // a throwaway allocation on this 60Hz path.
      const liveFeed = pruneKillFeed(feedRef.current, nowSeconds());
      if (liveFeed !== feedRef.current) setFeed(liveFeed);
      // Entity authority sim (2026-12-16): step entities we authority
      // (nearest player per anchor), publish snapshots at ~10 Hz, and
      // spawn their shells locally. Cheap: ≤19 entities, no React state.
      {
        const sims = entitySimsRef.current;
        const selfId = localPeerIdRef.current;
        if (selfId && joinStateRef.current.unlocked) {
          const players: { peerId: string; x: number; z: number }[] = [];
          const lg = tankRef.current?.group;
          if (lg && fightersRef.current[localKey]?.alive) { lg.getWorldPosition(_tp); players.push({ peerId: selfId, x: _tp.x, z: _tp.z }); }
          remoteWorld.forEachPose((tank, pose) => { if (pose.alive) players.push({ peerId: tank.peerId, x: pose.x, z: pose.z }); });
          if (players.length) {
            const [cx, cz] = chunkOfWorld(players[0].x, players[0].z);
            const epoch = committeeEpochAt(Date.now());
            const specs = [...entityAnchors()];
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) specs.push(...chunkEntities(cx + dx, cz + dz));
            const otherEntities: { peerId: string; x: number; z: number }[] = [];
            for (const e of entityWorld.list()) {
              if (e.alive && e.entityKind !== 'polygon') {
                const liveSim = sims.get(e.entityId);
                otherEntities.push({ peerId: e.entityId, x: liveSim ? liveSim.x : e.x, z: liveSim ? liveSim.z : e.z });
              }
            }
            const seenSpec = new Set<string>();
            for (const anchor of specs) {
              if (seenSpec.has(anchor.entityId)) continue;
              seenSpec.add(anchor.entityId);
              const committee = electEntityCommittee(anchor.entityId, anchor, players, epoch, aiConsensus.untrustedSet());
              entityCommitteesRef.current.set(anchor.entityId, committee);
              if (committee.primary !== selfId) { sims.delete(anchor.entityId); continue; }
              let sim = sims.get(anchor.entityId);
              if (!sim) {
                const seen = entityWorld.get(anchor.entityId);
                sim = seen
                  ? { entityId: seen.entityId, kind: seen.entityKind, name: seen.name, x: seen.x, z: seen.z, hullYaw: seen.hullYaw, turretYaw: seen.turretYaw, speed: seen.speed, hp: seen.hp, maxHp: seen.maxHp, alive: seen.alive, level: seen.level, scale: seen.scale, value: seen.value, seq: seen.seq, respawnInS: 0, wanderX: seen.x, wanderZ: seen.z, anchorX: seen.x, anchorZ: seen.z, fireInS: 1.5 }
                  : initialEntityState(anchor);
                sims.set(anchor.entityId, sim);
              }
              const wasAlive = sim.alive;
              stepEntityDeterministic(sim, delta, players, {
                walls: nearbyWalls(sim.x, sim.z),
                otherEntities,
                onFire: (from, dir) => {
                  const shell: Shell = { id: shellId.current++, from: new THREE.Vector3(from.x, from.y, from.z), origin: new THREE.Vector3(sim!.x, from.y, sim!.z), dir: new THREE.Vector3(dir.x, dir.y, dir.z), speed: SHELL_SPEED, life: SHELL_LIFE, owner: entityVictimId(sim!.entityId), round: sim!.entityId === 'boss-siege' ? 'siege' : 'hostile' };
                  pushShell(shell);
                  const net = netRef.current;
                  if (net) net.publish({ kind: 'fire', peerId: selfId, name: sim!.name, seq: shell.id, t: nowMs(), from: { x: from.x, y: from.y, z: from.z }, dir: { x: dir.x, y: dir.y, z: dir.z } });
                },
              });
              if (wasAlive && !sim.alive) {
                const stateHash = hashEntityState({ entityId: sim.entityId, tick: sim.seq, x: sim.x, z: sim.z, hp: sim.hp, maxHp: sim.maxHp, alive: sim.alive });
                const net = netRef.current;
                if (net) net.publish({ kind: 'entityAttest', peerId: selfId, entityId: sim.entityId, epoch, tick: sim.seq, event: 'kill', stateHash, seq: seqRef.current++, t: nowMs() });
              }
            }
            for (const id of sims.keys()) {
              if (!seenSpec.has(id)) sims.delete(id);
            }
            for (const id of entityCommitteesRef.current.keys()) {
              if (!seenSpec.has(id)) entityCommitteesRef.current.delete(id);
            }
            if (entityWorld.size !== entityEpochSizeRef.current) {
              entityEpochSizeRef.current = entityWorld.size;
              setEntityEpoch((e) => e + 1); // targets memo rebuild (rare)
            }
            entityPublishAccRef.current += delta;
            if (entityPublishAccRef.current >= 0.1) {
              // (epoch check runs next tick after self-apply populates)
              entityPublishAccRef.current = 0;
              const net = netRef.current;
              const nowPub = nowMs();
              const hasRemotePeers = (netStatusRef.current.playerPeers ?? 0) > 0 || remoteWorld.size > 0;
              const lastPubMap = entityLastNetPubRef.current;
              for (const id of lastPubMap.keys()) {
                if (!sims.has(id)) lastPubMap.delete(id);
              }
              entityWorld.prune();
              for (const sim of sims.values()) {
                const msg = { kind: 'entity' as const, peerId: selfId, entityId: sim.entityId, entityKind: sim.kind, name: sim.name, seq: sim.seq, t: nowPub, x: sim.x, z: sim.z, hullYaw: sim.hullYaw, turretYaw: sim.turretYaw, speed: sim.speed, hp: sim.hp, maxHp: sim.maxHp, alive: sim.alive, level: sim.level, scale: sim.scale, value: sim.value };
                // Self-apply: the authority's own renderer/targets read
                // entityWorld (solo authority never receives its own
                // snapshots back reliably) — same discipline as remotes.
                entityWorld.applyEntity(msg);
                // Throttle entity gossip over the wire (~98% bandwidth cut):
                // solo players publish zero entity traffic to Kubo; with peers,
                // HP/alive flips publish immediately, nearby AI/bosses at 4Hz,
                // and slow-drifting polygons / distant entities at 0.5Hz so 50+
                // world polygons never flood gossipsub or starve player state.
                if (net && hasRemotePeers) {
                  const prev = lastPubMap.get(sim.entityId);
                  const stateFlipped = !prev || prev.hp !== sim.hp || prev.alive !== sim.alive;
                  let nearRemote = false;
                  if (players.length > 1) {
                    for (let pi = 1; pi < players.length; pi++) {
                      const ddx = players[pi].x - sim.x;
                      const ddz = players[pi].z - sim.z;
                      if (ddx * ddx + ddz * ddz <= 120 * 120) { nearRemote = true; break; }
                    }
                  } else {
                    // Remote peer connected on topic before first pose arrived:
                    // keep a slow 0.5Hz cadence for entities near spawn/us.
                    nearRemote = true;
                  }
                  const intervalMs = sim.kind === 'polygon' ? 2000 : (nearRemote ? 250 : 2000);
                  if (stateFlipped || (nearRemote && nowPub - prev.at >= intervalMs)) {
                    lastPubMap.set(sim.entityId, { at: nowPub, hp: sim.hp, alive: sim.alive });
                    net.publish(msg);
                  }
                }
              }
            }
          }
        }
      }
      // Expire faded treads even while parked (same lesson as bursts).
      const live = pruneTreads(treadsRef.current, state.clock.elapsedTime);
      if (live !== treadsRef.current) setTreads(live);
      const tank = tankRef.current;
      const me = fightersRef.current[localKey];
      if (tank?.rigidBody && me?.alive) {
        const vel = tank.rigidBody.linvel();
        const speed = Math.hypot(vel.x, vel.z);
        const g = tank.group;
        if (g && speed > TREAD_MARK_MIN_SPEED) {
          g.getWorldPosition(_tp);
          const p = _tp;
          const a = treadAnchor.current;
          if (!a || shouldDropTread(a.x, a.z, p.x, p.z)) {
            treadAnchor.current = { x: p.x, z: p.z };
            const yaw = tank.getHullYaw();
            const id = treadId.current++;
            const bornAt = state.clock.elapsedTime;
            setTreads((t) => [...t.slice(-(TREAD_MARK_MAX - 1)), { id, x: p.x, z: p.z, yaw, bornAt }]);
          }
        } else if (speed <= TREAD_MARK_MIN_SPEED) {
          // Parked: reset the anchor so resuming motion drops a fresh mark
          // instead of a stale-distance jump mark mid-corridor.
          treadAnchor.current = null;
        }
      }
      void clock;
    });
    return null;
  }

  // Shell-collision boxes for EVERY wall of EVERY streamed stash
  // chamber (plus the E2E diagnostic target when it sits outside the
  // streamed 3x3), each skipped once broken — the exact population
  // WorldEvents renders, so no bullet can pass through a stash wall.
  const stashAllWallBoxesList = useMemo(() => {
    const boxes = streamedStashes.flatMap((s) => stashAllWallBoxes(s, stashWallHp));
    const target = stashTargetRef.current;
    if (target && !streamedStashes.some((s) => s.id === target.id)) {
      boxes.push(...stashAllWallBoxes(target, stashWallHp));
    }
    return boxes;
  }, [streamedStashes, stashWallHp]);

  const noticeLife = noticeLifeFor(noticeDestroyed.current);
  const hp = fighters[localKey]?.hp ?? MAX_HP;
  const alive = fighters[localKey]?.alive ?? true;
  // Spawn-protection bubble follower: Shield reads the body's live
  // linvel to drive its shader, so it needs a RapierRigidBody-shaped
  // handle. TankRef.rigidBody is set AFTER mount (useImperativeHandle
  // without deps re-reads the ref each render), so this lazy proxy
  // forwards linvel() to the mounted tank body (null-safe pre-mount).
  const localShieldBodyRef = useMemo(() => ({
    current: {
      linvel: () => tankRef.current?.rigidBody?.linvel() ?? { x: 0, y: 0, z: 0 },
    } as unknown as import('@react-three/rapier').RapierRigidBody,
  }), []);
  // Always mount Shield for the local tank (even at shieldMax 0, when
  // Tank passes no shield pool) so spawn protection has its bubble;
  // pool={shieldRef} keeps the existing shield-pool rendering.
  const spawnShieldPoolRef = useMemo(() => ({ current: 0 }), []);
  // Touch epoch invalidation (BUG-QAE230-1): a finger held down
  // across the death→respawn gate keeps its pointer capture; its
  // moves after respawn would re-assert the pre-death deflection
  // (phantom drive). Bump the epoch whenever alive flips EITHER way
  // — death drops any held deflection immediately, and the first
  // alive frame re-centres whatever a racing move wrote (see
  // touchInputEpoch in helpers/touchInput + useTankControls).
  const wasAliveRef = useRef(alive);
  useEffect(() => {
    if (wasAliveRef.current !== alive) {
      wasAliveRef.current = alive;
      invalidateTouchInputEpoch();
    }
  }, [alive]);
  const scores: ScoreEntry[] = useMemo(
    () => [
      // Pen targets are sandbox-only fighters: their meshes mount only
      // while `sandboxActive`, so their scoreboard rows show only then
      // too (BUG-QA-AAB-2). In ready/arena play they persist in the
      // fighters state (shell sweep / sandbox probe keep them), but a
      // player who never entered the pen must not see "Pen Target A/B"
      // rows — and the touch 3-row cap baseline stays me + 2 dummies.
      ...Object.values(fighters)
        .filter((f) => sandboxActive || !SANDBOX_TARGET_KEYS.has(f.key))
        .map((f) => ({
        id: f.key,
        name: f.name,
        color: f.color,
        kills: f.key === localKey ? (killsRef.current[localKey] ?? 0) : 0,
        hp: f.hp,
        alive: f.alive,
      })),
      ...remoteWorld.list().map((t) => ({
        id: t.peerId,
        name: t.name,
        color: t.color,
        kills: killsRef.current[t.peerId] ?? 0,
        hp: t.hp,
        alive: t.alive,
      })),
    ],
    // remoteWorld is mutated externally; roster changes retrigger this memo.
    // sandboxActive gates the pen-target rows (BUG-QA-AAB-2).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fighters, remoteRoster, sandboxActive],
  );

  const orthographicCameraProps = useMemo(
    () => ({
      position: BASE_CAMERA_OFFSET.toArray() as [number, number, number],
      left: -ARENA_VIEW_WIDTH / 2, right: ARENA_VIEW_WIDTH / 2,
      top: ARENA_VIEW_HEIGHT / 2, bottom: -ARENA_VIEW_HEIGHT / 2, near: ORTHO_NEAR_CLIP, far: ORTHO_FAR_CLIP,
    }),
    [],
  );

  const vhUnit = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh') ? 'dvh' : 'vh';

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', placeItems: 'center', background: '#e5ebf1' }} data-testid="game-root">
      <div className={touchLayout ? 'touch-arena' : undefined} data-testid="arena-frame" style={{ width: `min(100%, ${CAMERA_DESIGN_ASPECT * 100}${vhUnit})`, aspectRatio: CAMERA_DESIGN_ASPECT, minWidth: 0, minHeight: 0, boxShadow: '0 0 25px #344c651a' }}>
      <Canvas
        // On-demand shadow map (#29953683): three would otherwise
        // re-render the 2048px sun map every frame; SceneSetup flags
        // needsUpdate only when a caster actually moved (heartbeat
        // floor keeps dummy sweeps / missed signals self-healing).
        shadows
        orthographic camera={orthographicCameraProps}
        style={{ background: SCENE_CLEAR_COLOR }}
        gl={{ antialias: true }}
        dpr={dpr}
        onCreated={({ gl }) => {
          sceneReadyRef.current = true;
          gl.setClearColor(SCENE_CLEAR_COLOR);
          // On-demand shadow map (#29953683): SceneSetup's gate flags
          // needsUpdate only when a caster moved (0.5s heartbeat floor).
          gl.shadowMap.autoUpdate = false;
        }}
      >
        {SHOW_FPS_STATS && <Stats />}
        <PerformanceMonitor
          bounds={adaptiveDprBounds}
          flipflops={ADAPTIVE_DPR_FLIPFLOPS}
          onIncline={() => setDpr((d) => steppedAdaptiveDpr(d, 'incline'))}
          onDecline={() => setDpr((d) => steppedAdaptiveDpr(d, 'decline'))}
          onFallback={() => setDpr((d) => steppedAdaptiveDpr(d, 'fallback'))}
        />
        <Physics gravity={[0, -9.81, 0]}>
          <Suspense fallback={null}>
            <SceneSetup ref={groundPlaneRef} tankRef={tankRef} />
            {alive && stats.shieldMax > 0 ? null : alive ? <group position={SPAWN_POSITION} name="spawn-shield-follower"><ShieldFollower bodyRef={localShieldBodyRef} poolRef={spawnShieldPoolRef} protectedUntilRef={spawnProtectedUntilRef} /></group> : null}
            <Tank ref={tankRef} name={playerName} color={PLAYER_COLORS[0]} position={SPAWN_POSITION} groundPlaneRef={groundPlaneRef} dead={!alive} holdControls={false} fighterHp={hp} maxHp={stats.maxHp} hpBarAlways={false} onColliderCollisionEnter={handleRamCollision} turretMultiplier={stats.turretMultiplier} speedMultiplier={stats.speedMultiplier} turnMultiplier={stats.turnMultiplier} tankScale={stats.tankScale} shield={stats.shieldMax ? shieldRef : undefined} approachVelocity={approachVelocity} />
            {DUMMIES.map((d) => (
              <Tank
                key={d.key}
                ref={(r) => {
                  if (r) dummyRefs.current.set(d.key, r);
                  else dummyRefs.current.delete(d.key);
                }}
                name={d.name}
                color={d.color}
                position={d.position}
                groundPlaneRef={groundPlaneRef}
                dummy
                dead={!fighters[d.key]?.alive}
                fighterHp={fighters[d.key]?.hp}
                hpBarAlways
              />
            ))}
            <MazeField tankRef={tankRef} onWallsChange={setWalls} destroyedIds={destroyedWalls} />
            {walls.map((wall) => {
              const scar = scars.get(wall.id);
              return scar && <Fractures key={wall.id} x={wall.position[0]} z={wall.position[2]} width={wall.size[0]} depth={wall.size[2]} severity={scar.damage / ARENA_WALL_HP} hit={scar} />;
            })}
            <WorldEvents tankRef={tankRef} weakWallHp={stashWallHp} looted={lootedStashes} onStashEntered={handleStashEntered} onStashesChange={handleStashesChange} />
            <SandboxPen wallHp={sandboxWallHp} dissolved={!sandboxActive} />
            {/* Pen targets (slice 3): mounted only while the gate is
                locked — they dissolve with the pen on ready/offline
                (fighters stay in state, meshes unmount, and the
                scoreboard rows hide with them — BUG-QA-AAB-2). */}
            {sandboxActive && SANDBOX_TARGETS.map((t) => (
              <Tank
                key={t.key}
                ref={(r) => {
                  if (r) dummyRefs.current.set(t.key, r);
                  else dummyRefs.current.delete(t.key);
                }}
                name={t.name}
                color={t.color}
                position={[t.x, TANK_GROUND_Y, t.z]}
                groundPlaneRef={groundPlaneRef}
                dummy
                dead={!fighters[t.key]?.alive}
                fighterHp={fighters[t.key]?.hp}
                hpBarAlways
              />
            ))}
            <RemoteTanks world={remoteWorld} roster={remoteRoster} />
            <Entities world={entityWorld} />
            {wrecks.map((wreck) => <WreckFlight key={wreck.id} wreck={wreck} onBurst={airburst} />)}
            <Shells
              shellsRef={shellsRef}
              wallGrid={wallGrid}
              targets={targetsRef}
              sandboxWalls={sandboxWallBoxes(sandboxWallHp, !sandboxActive)}
              onSandboxHit={handleSandboxHit}
              onWallHit={handleMazeWallHit}
              stashWalls={stashAllWallBoxesList}
              onStashHit={handleStashHit}
              onExpire={expireShells}
              onImpact={handleImpact}
              onKill={handleKill}
              extraBurstsRef={extraBurstsRef}
            />
            <TreadTrail strips={treads} />
            <CameraRig tankRef={tankRef} />
            <FrameDriver />
          </Suspense>
        </Physics>
      </Canvas>
      </div>
      {touchLayout && !touchCss.landscape && !joinHold && <LandscapePrompt />}
      <Hud level={stats.level} shield={shieldView} speedMultiplier={stats.speedMultiplier} playerName={playerName} hp={hp} maxHp={stats.maxHp} cooldownEndsAtSeconds={cooldownEndsAt} cooldownDurationSeconds={cooldownDurationSeconds} scores={scores} feed={feed} notice={alive ? notice : (notice ?? '💀 Destroyed — respawning…')} noticeAgeSeconds={noticeRaisedAt.current !== null ? noticeAgeSeconds(noticeRaisedAt.current, nowSeconds()) : 0} noticeRaisedAtSeconds={noticeRaisedAt.current} noticeLifeSeconds={noticeLife} spawnProtectedSeconds={spawnProtectedLeft} netStatus={netStatus} touchLayout={touchLayout} touchCss={touchCss} />
      <UpgradeMenu shortLandscape={touchCss.landscape} touchLayout={touchLayout} eco={eco} open={upgradeOpen} onToggle={() => setUpgradeOpen((o) => !o)} onBuy={buyArenaUpgrade} />
      <span data-testid="shield-value" style={{ display: 'none' }}>{Math.round(shieldView)}</span>
      <MiniMap tankRef={tankRef} walls={walls} blipsRef={blipsRef} compact={touchLayout} radarSizePx={touchLayout ? touchCss.radarSizePx : undefined} radarBottomPx={touchLayout ? touchCss.radarBottomPx : undefined} radarRightPx={touchLayout ? touchCss.radarRightPx : undefined} />
      {/* key=signature: a portrait<->landscape flip must REMOUNT the
          controls, not just resize them. useTouchLayout already zeroes the
          singleton on flip, but the old ThumbStick would keep its pointer
          owner + knob offset and the FIRE set its held ids — the still-down
          finger's next move would re-acquire and resurrect phantom
          drive/fire after the rotate (#29953598, sixth leg of
          #29953591-95). Remount drops every owner/id/knob; the finger must
          lift and re-touch, exactly like the blur/pagehide releases. */}
      {touchLayout && <TouchControls key={touchSignature} enabled={alive} stickBasePx={touchCss.stickBasePx} stickTravelPx={touchCss.stickTravelPx} firePx={touchCss.firePx} floatZonePx={touchCss.floatZonePx} hudClearBottomPx={touchCss.hudClearBottomPx} aimHudClearBottomPx={touchCss.aimHudClearBottomPx} />}
      {joinHold && (
        <JoiningOverlay gate={effectiveGate} status={netStatus} startedAtMs={joinStartedAtRef.current} held={holdJoin} economy={sandboxEco} onBuyDamage={() => buySandboxUpgrade('damage')} onBuyHeavy={() => buySandboxUpgrade('heavy')} onEnterAnyway={() => setForceEnterArena(true)} onPlayOffline={playOffline} onRetry={retryJoin} />
      )}
      <span data-testid="join-stage-value" style={{ display: 'none' }}>{effectiveGate.stage}</span>
      <span data-testid="hp-value" style={{ display: 'none' }}>{Math.round(hp)}</span>
      <span data-testid="hpbar-value" style={{ display: 'none' }}>{hp}:{Math.round(hp)}</span>
      <span data-testid="shell-count" ref={shellCountElRef} style={{ display: 'none' }}>0</span>
      <span data-testid="spawn-near-value" style={{ display: 'none' }}>{spawnNearInfo ? `${spawnNearInfo.fallback ? 1 : 0}:${spawnNearInfo.anchorPeerId ?? '-'}:${spawnNearInfo.radius ?? '-'}` : 'pending'}</span>
      <span data-testid="sandbox-points-value" style={{ display: 'none' }}>{sandboxEco.points}:{sandboxEco.damageLevel}:{sandboxEco.heavyLevel}</span>
      <span data-testid="sandbox-wall-value" style={{ display: 'none' }}>{Object.values(sandboxWallHp).filter((h) => h > 0).length}</span>
      <span data-testid="p2p-status" style={{ display: 'none' }}>{netStatus.state}:{netStatus.peers}:{netStatus.transports.join(',')}:{netStatus.peerId}:{netStatus.relayPeers}:{netStatus.playerPeers}:{netStatus.topicPeers}:{netStatus.ipfsSeeded ? 1 : 0}:{netStatus.blocksServed}:{netStatus.blocksFetched}</span>
      <span data-testid="remote-count" style={{ display: 'none' }}>{remoteRoster.length}</span>
    </div>
  );
}

/** Player-vs-player ram arbitration (2026-12-16): Rapier collision
 *  events between the LOCAL dynamic body and remote KINEMATIC bodies
 *  (RemoteTanks) arrive via Tank's onColliderCollisionEnter. On a hard
 *  contact we publish a victim-authoritative `ram` claim (attacker=
 *  self); the victim applies damage to itself ('ram' leg in
 *  handleRemoteMessage). Closing speed from both live linvels along
 *  the contact normal; per-pair cooldown in ramCollision.ts bounds
 *  claim rate. Separation/push-out is Rapier's — free. The handler is
 *  a stable useCallback reading refs, so the collider prop identity
 *  never churns. */

export default GameScene;
