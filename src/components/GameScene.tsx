// Thin React shell mounting the Babylon.js 8 <canvas> driven by the
// headless 60 Hz Rapier2D GameEngine + imperative ArenaRenderer, while
// preserving 100% of our existing React HUD, mobile touch controls,
// UpgradeMenu, MiniMap, LandscapePrompt, JoiningOverlay, and E2E hooks.
import { useCallback, useEffect, useRef, useState } from 'react';
import { GameEngine } from '../engine/gameEngine';
import type { HudSnapshot } from '../engine/types';
import { ArenaRenderer } from '../render/arenaRenderer';
import { useTouchLayout } from '../hooks/useTouchLayout';
import type { UpgradeTrack } from '../lib/upgrades';
import { deriveUpgrades, initialUpgrades } from '../lib/upgrades';
import { getHudTheme, loadDarkMode, saveDarkMode } from '../lib/theme';
import { loadTankSession } from '../lib/sessionPersist';
import {
  CAMERA_DESIGN_ASPECT,
  FIRE_COOLDOWN,
  MAX_HP,
  PLAYER_COLORS,
  SCENE_CLEAR_COLOR,
  joinStageFor,
  noticeAgeSeconds,
  nowMs,
  nowSeconds,
  sandboxWalls,
} from '../constants';
import { Hud } from './ui/Hud';
import { SettingsMenu } from './ui/SettingsMenu';
import { UpgradeMenu } from './ui/UpgradeMenu';
import { MiniMap, type RadarBlip } from './ui/MiniMap';
import { TouchControls } from './ui/TouchControls';
import { LandscapePrompt } from './ui/LandscapePrompt';
import { JoiningOverlay } from './ui/JoiningOverlay';

interface GameSceneProps {
  playerName: string;
}

function initialHudSnapshot(playerName: string): HudSnapshot {
  const saved = loadTankSession();
  const eco = saved ? { ...saved.eco, levels: { ...saved.eco.levels } } : initialUpgrades();
  const stats = deriveUpgrades(eco);
  const resumed = saved?.arenaEntered === true;
  const joinGate = joinStageFor({ elapsedMs: 0, sceneReady: resumed, forceEnterArena: resumed });
  const xp = Math.max(0, Math.round(eco.points + eco.spentPoints));
  return {
    playerName: playerName || 'Player',
    hp: saved ? Math.min(saved.hp, stats.maxHp) : MAX_HP,
    maxHp: stats.maxHp,
    alive: saved ? saved.alive : true,
    shield: saved ? Math.min(saved.shield, stats.shieldMax) : 0,
    shieldMax: stats.shieldMax,
    level: stats.level,
    speedMultiplier: stats.speedMultiplier,
    cooldownEndsAtSeconds: 0,
    cooldownDurationSeconds: FIRE_COOLDOWN,
    scores: [
      {
        id: 'local',
        name: playerName || 'Player',
        color: PLAYER_COLORS[0],
        kills: saved?.kills ?? 0,
        xp,
        hp: saved ? Math.min(saved.hp, stats.maxHp) : MAX_HP,
        alive: saved ? saved.alive : true,
      },
    ],
    feed: [],
    notice: null,
    noticeRaisedAtSeconds: null,
    noticeLifeSeconds: 2.2,
    spawnProtectedSeconds: 0,
    netStatus: {
      state: 'connecting',
      peerId: '',
      peers: 0,
      relayPeers: 0,
      playerPeers: 0,
      topicPeers: 0,
      transports: [],
      ipfsCid: null,
      ipfsSeeded: false,
      blocksFetched: 0,
      bytesFetched: 0,
      blocksServed: 0,
      bytesServed: 0,
    },
    eco,
    stats,
    sandboxEco: { points: 0, damageLevel: 0, heavyLevel: 0 },
    sandboxActive: !resumed,
    joinGate,
    joinHold: !resumed,
    spawnNearInfo: null,
    walls: [],
    blips: [],
    shellCount: 0,
    remoteCount: 0,
    standingSandboxWallCount: sandboxWalls().length,
    joinStartedAtMs: nowMs(),
  };
}

export function GameScene({ playerName }: GameSceneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const rendererRef = useRef<ArenaRenderer | null>(null);
  const blipsRef = useRef<RadarBlip[]>([]);
  const shellCountElRef = useRef<HTMLSpanElement | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(() => initialHudSnapshot(playerName));
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => loadDarkMode());
  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;

  const [holdJoin] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('holdJoin') === '1',
  );
  const [showDummies] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('dummies') === '1',
  );

  const { touchLayout, touchCss: layout, signature: touchSignature } = useTouchLayout();
  // On short screens reserve a 14px gutter above the 96px sticks at bottom:36.
  // Keep the floating origins clamped below the very same HUD edges.
  const touchCss = layout.landscape
    ? { ...layout, hpBottomPx: 146, hudClearBottomPx: 146, radarBottomPx: 142, aimHudClearBottomPx: 142 }
    : touchLayout && window.innerHeight < 640
      ? { ...layout, hpBottomPx: 222, radarBottomPx: 222, hintBottomPx: 182, hudClearBottomPx: 182, aimHudClearBottomPx: 182 }
      : layout;

  // Boot headless Rapier2D GameEngine + Babylon.js 8 ArenaRenderer.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let engine: GameEngine | null = null;
    let renderer: ArenaRenderer | null = null;
    let unsubHud: (() => void) | null = null;
    let lastShellCount = -1;

    void (async () => {
      const created = await GameEngine.create({
        playerName: playerName || 'Player',
        dummies: showDummies,
        holdJoin,
        registerWindowDiagnostics: true,
        autoTick: false,
      });
      if (cancelled) {
        created.dispose();
        return;
      }
      engine = created;
      engineRef.current = created;

      unsubHud = created.subscribeHud((snap) => {
        blipsRef.current = snap.blips;
        if (shellCountElRef.current && snap.shellCount !== lastShellCount) {
          lastShellCount = snap.shellCount;
          shellCountElRef.current.textContent = String(snap.shellCount);
        }
        setHud(snap);
      });

      renderer = new ArenaRenderer({
        canvas,
        playerName: playerName || 'Player',
        playerColor: PLAYER_COLORS[0],
        onFrame: (dt, aimGroundPoint) => {
          const frame = created.tick(dt, aimGroundPoint);
          if (shellCountElRef.current && frame.shells.length !== lastShellCount) {
            lastShellCount = frame.shells.length;
            shellCountElRef.current.textContent = String(frame.shells.length);
          }
          return frame;
        },
      });
      rendererRef.current = renderer;
      renderer.setDarkMode(darkModeRef.current);

      created.setSceneReady();
      created.start();
      const first = created.getHudSnapshot();
      blipsRef.current = first.blips;
      setHud(first);
    })();

    return () => {
      cancelled = true;
      unsubHud?.();
      renderer?.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
      engine?.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [playerName, showDummies, holdJoin]);

  useEffect(() => {
    saveDarkMode(darkMode);
    rendererRef.current?.setDarkMode(darkMode);
  }, [darkMode]);

  const handleToggleDarkMode = useCallback(() => {
    setDarkMode((prev) => !prev);
  }, []);

  // KeyU toggles the UpgradeMenu (kept in React shell so UI stays decoupled).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyU') {
        if (e.repeat) return;
        const el = document.activeElement;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
        setUpgradeOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const getLocalPose = useCallback(() => engineRef.current?.getLocalPose() ?? null, []);
  const handleBuyUpgrade = useCallback((track: UpgradeTrack) => {
    engineRef.current?.buyUpgrade(track);
  }, []);
  const handleBuySandboxUpgrade = useCallback((track: 'damage' | 'heavy') => {
    engineRef.current?.buySandboxUpgrade(track);
  }, []);
  const handleEnterAnyway = useCallback(() => {
    engineRef.current?.enterAnyway();
  }, []);
  const handlePlayOffline = useCallback(() => {
    engineRef.current?.playOffline();
  }, []);
  const handleRetryJoin = useCallback(() => {
    engineRef.current?.retryJoin();
  }, []);

  const vhUnit =
    typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh')
      ? 'dvh'
      : 'vh';

  const { netStatus, spawnNearInfo } = hud;
  const theme = getHudTheme(darkMode);

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        display: 'grid',
        gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)',
        placeItems: 'center',
        background: theme.pageBackground,
      }}
      data-testid="game-root"
      data-theme={darkMode ? 'dark' : 'light'}
    >
      <div
        className={touchLayout ? 'touch-arena' : undefined}
        data-testid="arena-frame"
        style={{
          width: `min(100%, ${CAMERA_DESIGN_ASPECT * 100}${vhUnit})`,
          aspectRatio: CAMERA_DESIGN_ASPECT,
          minWidth: 0,
          minHeight: 0,
          boxShadow: theme.frameShadow,
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            background: darkMode ? theme.canvasBackground : SCENE_CLEAR_COLOR,
            outline: 'none',
            touchAction: 'none',
          }}
        />
      </div>

      {touchLayout && !touchCss.landscape && !hud.joinHold && (
        <div style={{ display: upgradeOpen ? 'none' : 'contents' }}>
          <LandscapePrompt />
        </div>
      )}

      <Hud
        stats={hud.stats}
        shield={hud.shield}
        shieldMax={hud.shieldMax}
        playerName={hud.playerName}
        hp={hud.hp}
        maxHp={hud.maxHp}
        cooldownEndsAtSeconds={hud.cooldownEndsAtSeconds}
        scores={hud.scores}
        feed={hud.feed}
        notice={hud.alive ? hud.notice : (hud.notice ?? '💀 Destroyed — respawning…')}
        noticeAgeSeconds={
          hud.noticeRaisedAtSeconds !== null ? noticeAgeSeconds(hud.noticeRaisedAtSeconds, nowSeconds()) : 0
        }
        noticeRaisedAtSeconds={hud.noticeRaisedAtSeconds}
        noticeLifeSeconds={hud.noticeLifeSeconds}
        spawnProtectedSeconds={hud.spawnProtectedSeconds}
        netStatus={netStatus}
        touchLayout={touchLayout}
        touchCss={touchCss}
        darkMode={darkMode}
      >
        <UpgradeMenu
          touchLayout={touchLayout}
          darkMode={darkMode}
          eco={hud.eco}
          derived={hud.stats}
          open={upgradeOpen}
          onToggle={() => setUpgradeOpen((o) => !o)}
          onBuy={handleBuyUpgrade}
        />
      </Hud>

      <span data-testid="shield-value" style={{ display: 'none' }}>{Math.round(hud.shield)}</span>

      <MiniMap
        getLocalPose={getLocalPose}
        walls={hud.walls}
        blipsRef={blipsRef}
        compact={touchLayout}
        radarSizePx={touchLayout ? touchCss.radarSizePx : undefined}
        radarBottomPx={touchLayout ? touchCss.radarBottomPx : undefined}
        radarRightPx={touchLayout ? touchCss.radarRightPx : undefined}
        darkMode={darkMode}
      />

      {touchLayout && (
        <TouchControls
          key={touchSignature}
          enabled={hud.alive}
          stickBasePx={touchCss.stickBasePx}
          stickTravelPx={touchCss.stickTravelPx}
          firePx={touchCss.firePx}
          floatZonePx={touchCss.floatZonePx}
          hudClearBottomPx={touchCss.hudClearBottomPx}
          aimHudClearBottomPx={touchCss.aimHudClearBottomPx}
        />
      )}

      <SettingsMenu touchLayout={touchLayout} darkMode={darkMode} onToggleDarkMode={handleToggleDarkMode} />

      {hud.joinHold && (
        <JoiningOverlay
          gate={hud.joinGate}
          status={netStatus}
          startedAtMs={hud.joinStartedAtMs}
          held={holdJoin}
          economy={hud.sandboxEco}
          onBuyDamage={() => handleBuySandboxUpgrade('damage')}
          onBuyHeavy={() => handleBuySandboxUpgrade('heavy')}
          onEnterAnyway={handleEnterAnyway}
          onPlayOffline={handlePlayOffline}
          onRetry={handleRetryJoin}
        />
      )}

      <span data-testid="join-stage-value" style={{ display: 'none' }}>{hud.joinGate.stage}</span>
      <span data-testid="hp-value" style={{ display: 'none' }}>{Math.round(hud.hp)}</span>
      <span data-testid="hpbar-value" style={{ display: 'none' }}>{hud.hp}:{Math.round(hud.hp)}</span>
      <span data-testid="shell-count" ref={shellCountElRef} style={{ display: 'none' }}>{hud.shellCount}</span>
      <span data-testid="spawn-near-value" style={{ display: 'none' }}>
        {spawnNearInfo
          ? `${spawnNearInfo.fallback ? 1 : 0}:${spawnNearInfo.anchorPeerId ?? '-'}:${spawnNearInfo.radius ?? '-'}`
          : 'pending'}
      </span>
      <span data-testid="sandbox-points-value" style={{ display: 'none' }}>
        {hud.sandboxEco.points}:{hud.sandboxEco.damageLevel}:{hud.sandboxEco.heavyLevel}
      </span>
      <span data-testid="sandbox-wall-value" style={{ display: 'none' }}>{hud.standingSandboxWallCount}</span>
      <span data-testid="p2p-status" style={{ display: 'none' }}>
        {netStatus.state}:{netStatus.peers}:{netStatus.transports.join(',')}:{netStatus.peerId}:{netStatus.relayPeers}:{netStatus.playerPeers}:{netStatus.topicPeers}:{netStatus.ipfsSeeded ? 1 : 0}:{netStatus.blocksServed}:{netStatus.blocksFetched}
      </span>
      <span data-testid="remote-count" style={{ display: 'none' }}>{hud.remoteCount}</span>
    </div>
  );
}

export default GameScene;
