// Joining gate overlay (human 2026-12-15 ~16:20/16:35 CET, Lane-1
// slice 1 of mandate 0a2): honest join stages + live Helia/P2P
// diagnostics while the libp2p node connects, instead of dropping
// the player into a silently half-connected arena. Renders only
// while the gate is locked (connecting/error/timed-out); on `ready`
// GameScene unmounts it. Diagnostics re-render at most every
// JOIN_DIAGNOSTICS_REFRESH_MS (~4Hz, pure shouldRefreshJoinDiagnostics)
// via this component's own tick — GameScene never re-renders at
// frame rate for the panel. The sandbox pen (drive/fire while
// waiting) shipped in slice 2 (#29953740); this panel stays up while
// joined state settles, with economy controls from GameScene.
import { useEffect, useRef, useState } from 'react';
import {
  AMBER_COLOR,
  HUD_PILL_BACKGROUND_COLOR,
  HUD_PILL_BORDER_COLOR,
  HUD_PILL_BOX_SHADOW,
  HUD_PILL_TEXT_COLOR,
  JOIN_STAGE_LABELS,
  JOIN_STAGE_ORDER,
  JOIN_DEADLINE_MS,
  JOIN_DIAGNOSTICS_REFRESH_MS,
  SANDBOX_DAMAGE_UPGRADE_COST,
  SANDBOX_HEAVY_UPGRADE_COST,
  SANDBOX_MAX_DAMAGE_LEVEL,
  SANDBOX_MAX_HEAVY_LEVEL,
  sandboxGunDamage,
  type SandboxEconomy,
  STATUS_ERROR_COLOR,
  STATUS_ERROR_TEXT_COLOR,
  STATUS_OK_COLOR,
  joinDiagnostics,
  nowMs,
  shouldRefreshJoinDiagnostics,
  type JoinDiagnostics,
  type JoinGateState,
  type JoinStatusLike,
} from '../../constants';

interface JoiningOverlayProps {
  gate: JoinGateState;
  status: JoinStatusLike | null;
  startedAtMs: number;
  /** sandbox economy (points carry into the arena — slice-1 ADR) */
  economy?: SandboxEconomy;
  onBuyDamage?: () => void;
  onBuyHeavy?: () => void;
  onEnterAnyway?: () => void;
  onPlayOffline: () => void;
  onRetry: () => void;
  /** ?holdJoin E2E pin: show the timeout affordance immediately. */
  held?: boolean;
}

export function JoiningOverlay({ gate, status, startedAtMs, held = false, economy, onBuyDamage, onBuyHeavy, onEnterAnyway, onPlayOffline, onRetry }: JoiningOverlayProps) {
  const statusRef = useRef(status);
  statusRef.current = status;
  const gateRef = useRef(gate);
  gateRef.current = gate;
  const [diag, setDiag] = useState<JoinDiagnostics>(() => joinDiagnostics(status));
  const [nowTick, setNowTick] = useState(() => nowMs());
  const lastPaintRef = useRef(nowMs());
  const prevStageRef = useRef(gate.stage);

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = nowMs();
      setNowTick(now);
      const stageChanged = prevStageRef.current !== gateRef.current.stage;
      if (shouldRefreshJoinDiagnostics(lastPaintRef.current, now, stageChanged)) {
        prevStageRef.current = gateRef.current.stage;
        lastPaintRef.current = now;
        setDiag(joinDiagnostics(statusRef.current));
      }
    }, JOIN_DIAGNOSTICS_REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  const elapsedMs = Math.max(0, nowTick - startedAtMs);
  const progressStage = gate.stage === 'offline' || gate.stage === 'error' ? -1 : gate.stageIndex;
  const secsLeft = Math.max(0, Math.ceil((JOIN_DEADLINE_MS - elapsedMs) / 1000));
  const players = Math.floor(status?.playerPeers ?? 0);
  const rtt = status?.bestPeerRttMs;
  const rttText = typeof rtt === 'number' && Number.isFinite(rtt) && rtt > 0 ? ` (${Math.round(rtt)}ms)` : '';
  const propsHeld = held;
  return (
    <div
      data-testid="joining-overlay"
      style={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        // Above TouchControls (z 110/111): the sandbox mounts the
        // sticks while joining, and their floating zones must never
        // intercept the overlay card's buttons (E2E-proven).
        pointerEvents: 'none', fontFamily: 'system-ui, sans-serif', color: HUD_PILL_TEXT_COLOR, zIndex: 120,
      }}
    >
      <div style={{
        // Card body passes pointer events THROUGH (Lane 1 #29953748
        // root cause): pointerEvents:auto here swallowed the canvas
        // pointermove that drives turret aim, so while joining the
        // barrel could never track a pen target under the centred
        // card — every sandbox shot flew hull-forward into the pen
        // wall (E2E diag: 40 shots, 160 wall-hit points, target hp
        // untouched). Only the BUTTONS re-enable events (below);
        // the text/diagnostics stay click-through so aim+fire work
        // anywhere in the pen.
        pointerEvents: 'none', background: HUD_PILL_BACKGROUND_COLOR, border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
        borderRadius: 16, boxShadow: HUD_PILL_BOX_SHADOW, backdropFilter: 'blur(6px)',
        padding: '18px 22px', maxWidth: 'min(92vw, 420px)', width: 'min(92vw, 420px)', boxSizing: 'border-box',
      }}>
        <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }} data-testid="joining-title">
          {gate.stage === 'error' ? 'Connection failed' : gate.stage === 'offline' ? 'Offline mode' : 'Joining arena…'}
        </div>
        <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 10 }} data-testid="joining-stage" data-sandbox-active={economy ? 'true' : undefined}>
          {JOIN_STAGE_LABELS[gate.stage]}
          {gate.timedOut ? ' — still waiting…' : gate.stage !== 'ready' && gate.stage !== 'error' && gate.stage !== 'offline' ? ` · offline option in ${secsLeft}s` : ''}
        </div>
        {gate.waitingForPeerLink && (
          <div data-testid="joining-peer-link-status" style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
            {status?.linkQuality === 'poor'
              ? `Connection to player is weak${rttText} — stabilizing before entering arena…`
              : `Found ${players} player${players === 1 ? '' : 's'} — establishing playable P2P link… (warm up in sandbox while connecting)`}
          </div>
        )}
        {gate.canEnterAnyway && onEnterAnyway && (
          <button
            type="button"
            data-testid="join-enter-anyway-btn"
            onClick={onEnterAnyway}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => { if (event.code === 'Space') event.stopPropagation(); }}
            style={{ pointerEvents: 'auto', fontSize: 13, fontWeight: 700, padding: '8px 14px', marginBottom: 10, borderRadius: 999, border: `1px solid ${AMBER_COLOR}`, background: HUD_PILL_BACKGROUND_COLOR, color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}
          >
            Enter arena anyway
          </button>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 }}>
          {JOIN_STAGE_ORDER.map((stage, i) => {
            const done = i < progressStage || gate.stage === 'ready';
            const current = i === progressStage;
            return (
              <div key={stage} data-testid={`join-stage-${stage}`} data-state={done ? 'done' : current ? 'current' : 'pending'} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, opacity: done || current ? 1 : 0.45 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: done ? STATUS_OK_COLOR : current ? AMBER_COLOR : 'rgba(120,130,145,0.5)', display: 'inline-block', flex: '0 0 auto' }} />
                <span style={{ fontWeight: current ? 700 : 400 }}>{JOIN_STAGE_LABELS[stage]}</span>
              </div>
            );
          })}
        </div>
        {gate.stage === 'error' && gate.errorText && (
          <div data-testid="joining-error" style={{ fontSize: 12, color: STATUS_ERROR_TEXT_COLOR, marginBottom: 10, overflowWrap: 'anywhere' }}>
            {gate.errorText}
          </div>
        )}
        {economy && (
          <div data-testid="sandbox-panel" style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.95, marginBottom: 10 }}>
            <div data-testid="sandbox-points">Sandbox points {economy.points} · gun damage {sandboxGunDamage(economy.damageLevel, economy.heavyLevel)} (points carry into the arena)</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
              <button type="button" data-testid="sandbox-buy-damage" disabled={economy.damageLevel >= SANDBOX_MAX_DAMAGE_LEVEL || economy.points < SANDBOX_DAMAGE_UPGRADE_COST} onClick={onBuyDamage} style={{ pointerEvents: 'auto', fontSize: 12, fontWeight: 700, padding: '6px 10px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: '#fff', color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}>
                Damage + {economy.damageLevel >= SANDBOX_MAX_DAMAGE_LEVEL ? 'MAX' : `${SANDBOX_DAMAGE_UPGRADE_COST} pts`}
              </button>
              <button type="button" data-testid="sandbox-buy-heavy" disabled={economy.heavyLevel >= SANDBOX_MAX_HEAVY_LEVEL || economy.points < SANDBOX_HEAVY_UPGRADE_COST} onClick={onBuyHeavy} style={{ pointerEvents: 'auto', fontSize: 12, fontWeight: 700, padding: '6px 10px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: '#fff', color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}>
                Heavy slug {economy.heavyLevel >= SANDBOX_MAX_HEAVY_LEVEL ? 'MAX' : `${SANDBOX_HEAVY_UPGRADE_COST} pts`}
              </button>
            </div>
          </div>
        )}
        <div data-testid="join-diagnostics" style={{ fontSize: 12, lineHeight: 1.5, opacity: 0.85, marginBottom: 10 }}>
          {diag.lines.map((line) => (
            <div key={line} style={{ overflowWrap: 'anywhere' }}>{line}</div>
          ))}
        </div>
        {(gate.timedOut || gate.stage === 'error' || propsHeld) && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="join-offline-btn"
              onClick={onPlayOffline}
              style={{ pointerEvents: 'auto', fontSize: 13, fontWeight: 700, padding: '8px 14px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: '#fff', color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}
            >
              Play offline (sandbox)
            </button>
            <button
              type="button"
              data-testid="join-retry-btn"
              onClick={onRetry}
              style={{ pointerEvents: 'auto', fontSize: 13, fontWeight: 700, padding: '8px 14px', borderRadius: 999, border: `1px solid ${STATUS_ERROR_COLOR}`, background: '#fff', color: STATUS_ERROR_TEXT_COLOR, cursor: 'pointer' }}
            >
              Retry connection
            </button>
          </div>
        )}
        {gate.stage === 'offline' && (
          <div style={{ fontSize: 12, opacity: 0.75 }}>
            You are playing offline against dummies — no players will join this session.
          </div>
        )}
      </div>
    </div>
  );
}
