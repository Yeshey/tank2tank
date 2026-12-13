import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Stats } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Physics } from '@react-three/rapier';
import { Tank, type TankRef } from './game/Tank';
import { CameraRig } from './scene/CameraRig';
import { SceneSetup } from './scene/SceneSetup';
import { MazeField } from './game/MazeField';
import { Shells, type Shell, type Target } from './game/Shells';
import { damageFighter, type FighterState } from '../lib/combat';
import { TreadMark } from './game/Effects';
import { MiniMap, type RadarBlip } from './ui/MiniMap';
import { Hud, type ScoreEntry } from './ui/Hud';
import type { WallBox } from '../lib/maze';
import {
  USE_ORTHOGRAPHIC_CAMERA, ORTHO_CAMERA_ZOOM, BASE_CAMERA_OFFSET, ORTHO_NEAR_CLIP, ORTHO_FAR_CLIP,
  SHOW_FPS_STATS, FIRE_COOLDOWN, MAX_HP, SHELL_LIFE, SHELL_SPEED, PLAYER_COLORS, RESPAWN_DELAY,
} from '../constants';

interface GameSceneProps {
  playerName: string;
}

interface Tread {
  id: number;
  position: [number, number, number];
  yaw: number;
}

interface DummyDef {
  key: string;
  name: string;
  color: string;
  position: [number, number, number];
}

const DUMMIES: DummyDef[] = [
  { key: 'dummy-orange', name: 'Range Orange', color: PLAYER_COLORS[1], position: [18, 0.5, 3] },
  { key: 'dummy-green', name: 'Range Green', color: PLAYER_COLORS[2], position: [9, 0.5, -10] },
];

const _mp = new THREE.Vector3();
const _md = new THREE.Vector3();

export function GameScene({ playerName }: GameSceneProps) {
  const tankRef = useRef<TankRef>(null);
  const dummyRefs = useRef(new Map<string, TankRef | null>());
  const groundPlaneRef = useRef<THREE.Mesh>(null);
  const [walls, setWalls] = useState<WallBox[]>([]);
  const wallsRef = useRef<WallBox[]>([]);
  wallsRef.current = walls;

  const localKey = 'local';
  const [fighters, setFighters] = useState<Record<string, FighterState>>(() => {
    const init: Record<string, FighterState> = {
      [localKey]: { key: localKey, name: playerName || 'Player', color: PLAYER_COLORS[0], hp: MAX_HP, alive: true, respawnAt: null },
    };
    for (const d of DUMMIES) init[d.key] = { key: d.key, name: d.name, color: d.color, hp: MAX_HP, alive: true, respawnAt: null };
    return init;
  });
  const fightersRef = useRef(fighters);
  fightersRef.current = fighters;
  const killsRef = useRef<Record<string, number>>({});
  const [shells, setShells] = useState<Shell[]>([]);
  const shellId = useRef(1);
  const cooldownRef = useRef(0);
  const [cooldownUi, setCooldownUi] = useState(0);
  const [feed, setFeed] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [treads, setTreads] = useState<Tread[]>([]);
  const treadId = useRef(1);
  const treadTimer = useRef(0);
  const blipsRef = useRef<RadarBlip[]>([]);

  const pushFeed = useCallback((msg: string) => {
    setFeed((f) => [msg, ...f].slice(0, 4));
    window.setTimeout(() => setFeed((f) => f.filter((x) => x !== msg)), 5000);
  }, []);

  const respawn = useCallback((key: string) => {
    const ref = key === localKey ? tankRef.current : dummyRefs.current.get(key);
    if (ref?.rigidBody) {
      const spawn: [number, number, number] =
        key === localKey ? [0, 0.5, 0] : (DUMMIES.find((d) => d.key === key)?.position ?? [0, 0.5, 0]);
      ref.rigidBody.setTranslation({ x: spawn[0], y: spawn[1], z: spawn[2] }, true);
      ref.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      ref.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      ref.rigidBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }
    setFighters((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key], hp: MAX_HP, alive: true, respawnAt: null } } : prev));
  }, []);

  // respawn ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = performance.now() / 1000;
      for (const f of Object.values(fightersRef.current)) {
        if (!f.alive && f.respawnAt !== null && now >= f.respawnAt) respawn(f.key);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [respawn]);

  // radar blips from dummy positions (refreshed at HUD rate)
  useEffect(() => {
    const id = window.setInterval(() => {
      const blips: RadarBlip[] = [];
      for (const d of DUMMIES) {
        const ref = dummyRefs.current.get(d.key);
        const g = ref?.group;
        if (!g) continue;
        g.getWorldPosition(_mp);
        const f = fightersRef.current[d.key];
        blips.push({ x: _mp.x, z: _mp.z, color: d.color, dead: !f?.alive });
      }
      blipsRef.current = blips;
    }, 120);
    return () => window.clearInterval(id);
  }, []);

  const fire = useCallback(() => {
    const tank = tankRef.current;
    const me = fightersRef.current[localKey];
    if (!tank || !me?.alive || cooldownRef.current > 0) return;
    if (!tank.getMuzzleWorld(_mp, _md)) return;
    cooldownRef.current = FIRE_COOLDOWN;
    const shell: Shell = {
      id: shellId.current++,
      from: _mp.clone().addScaledVector(_md, 0.3),
      dir: _md.clone(),
      speed: SHELL_SPEED,
      life: SHELL_LIFE,
      owner: localKey,
    };
    setShells((s) => [...s, shell]);
  }, []);

  const fireRef = useRef(fire);
  fireRef.current = fire;

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (e.button === 0) fireRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        fireRef.current();
      }
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, []);

  const expireShells = useCallback((ids: number[]) => {
    setShells((s) => s.filter((sh) => !ids.includes(sh.id)));
  }, []);

  const handleImpact = useCallback(
    (rec: { victim?: string; shooter?: string }) => {
      if (rec.victim === localKey) setNotice('💥 Hit! Hull damaged');
    },
    [],
  );

  const handleKill = useCallback(
    (victimKey: string) => {
      const victim = fightersRef.current[victimKey];
      if (victimKey === localKey) {
        setNotice('💀 Destroyed — respawning…');
        pushFeed(`${victim?.name ?? 'You'} was destroyed`);
      } else {
        killsRef.current[localKey] = (killsRef.current[localKey] ?? 0) + 1;
        pushFeed(`🎯 ${playerName} destroyed ${victim?.name ?? victimKey}`);
      }
    },
    [playerName, pushFeed],
  );

  const targetsRef = useRef<Target[]>([]);
  targetsRef.current = useMemo<Target[]>(() => {
    const mk = (key: string): Target => ({
      key,
      name: fightersRef.current[key]?.name ?? key,
      getPos: () => {
        const g = key === localKey ? tankRef.current?.group : dummyRefs.current.get(key)?.group;
        if (!g) return null;
        const v = new THREE.Vector3();
        g.getWorldPosition(v);
        return v;
      },
      getHp: () => fightersRef.current[key]?.hp ?? 0,
      applyHit: (_shooter: string, damage: number) => {
        const now = performance.now() / 1000;
        let died = false;
        setFighters((prev) => {
          const cur = prev[key];
          if (!cur) return prev;
          const r = damageFighter(cur, damage, now, RESPAWN_DELAY);
          died = r.died;
          return { ...prev, [key]: r.state };
        });
        return died;
      },
    });
    return [mk(localKey), ...DUMMIES.map((d) => mk(d.key))];
  }, []);

  // per-frame: cooldown, tread marks, hit-notice fade
  const frameState = useRef({ lastNoticeAt: 0 });
  function FrameDriver() {
    const { clock } = useThree();
    useFrame((_, delta) => {
      if (cooldownRef.current > 0) {
        cooldownRef.current = Math.max(0, cooldownRef.current - delta);
        setCooldownUi(cooldownRef.current);
      }
      const tank = tankRef.current;
      const me = fightersRef.current[localKey];
      if (tank?.rigidBody && me?.alive) {
        treadTimer.current += delta;
        const vel = tank.rigidBody.linvel();
        const speed = Math.hypot(vel.x, vel.z);
        if (speed > 1.5 && treadTimer.current > 0.22) {
          treadTimer.current = 0;
          const g = tank.group;
          if (g) {
            const p = new THREE.Vector3();
            g.getWorldPosition(p);
            const yaw = tank.getHullYaw();
            const id = treadId.current++;
            setTreads((t) => [...t.slice(-260), { id, position: [p.x, 0.02, p.z], yaw }]);
          }
        }
      }
      void clock;
      void frameState;
    });
    return null;
  }

  const hp = fighters[localKey]?.hp ?? MAX_HP;
  const alive = fighters[localKey]?.alive ?? true;
  const scores: ScoreEntry[] = useMemo(
    () =>
      Object.values(fighters).map((f) => ({
        name: f.name,
        color: f.color,
        kills: f.key === localKey ? (killsRef.current[localKey] ?? 0) : 0,
        hp: f.hp,
        alive: f.alive,
      })),
    [fighters],
  );

  const perspectiveCameraProps = useMemo(
    () => ({ position: BASE_CAMERA_OFFSET.toArray() as [number, number, number], fov: 50 }),
    [],
  );
  const orthographicCameraProps = useMemo(
    () => ({
      position: BASE_CAMERA_OFFSET.toArray() as [number, number, number],
      zoom: ORTHO_CAMERA_ZOOM, near: ORTHO_NEAR_CLIP, far: ORTHO_FAR_CLIP,
    }),
    [],
  );

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }} data-testid="game-root">
      <Canvas
        shadows
        {...(USE_ORTHOGRAPHIC_CAMERA
          ? { orthographic: true, camera: orthographicCameraProps }
          : { camera: perspectiveCameraProps })}
        style={{ background: '#ffffff' }}
        gl={{ antialias: true }}
        dpr={[1, 2]}
        onCreated={({ gl }) => {
          gl.setClearColor('#ffffff');
        }}
      >
        {SHOW_FPS_STATS && <Stats />}
        <Physics gravity={[0, -9.81, 0]}>
          <Suspense fallback={null}>
            <SceneSetup ref={groundPlaneRef} />
            <Tank ref={tankRef} name={playerName} color={PLAYER_COLORS[0]} position={[0, 0.5, 0]} groundPlaneRef={groundPlaneRef} />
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
              />
            ))}
            <MazeField tankRef={tankRef} onWallsChange={setWalls} />
            <Shells
              shells={shells}
              walls={walls}
              targets={targetsRef}
              onExpire={expireShells}
              onImpact={handleImpact}
              onKill={handleKill}
            />
            {treads.map((t) => (
              <TreadMark key={t.id} position={t.position} yaw={t.yaw} />
            ))}
            <CameraRig tankRef={tankRef} />
            <FrameDriver />
          </Suspense>
        </Physics>
      </Canvas>
      <Hud playerName={playerName} hp={hp} cooldownLeft={cooldownUi} scores={scores} feed={feed} notice={alive ? notice : (notice ?? '💀 Destroyed — respawning…')} />
      <MiniMap tankRef={tankRef} walls={walls} blipsRef={blipsRef} />
      <span data-testid="hp-value" style={{ display: 'none' }}>{Math.round(hp)}</span>
      <span data-testid="shell-count" style={{ display: 'none' }}>{shells.length}</span>
    </div>
  );
}

export default GameScene;
