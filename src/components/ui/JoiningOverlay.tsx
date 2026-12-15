// Joining gate overlay (human 2026-12-15 ~16:20/16:35 CET, Lane-1
// slice 1 of mandate 0a2): honest join stages + live Helia/P2P
// diagnostics while the libp2p node connects, instead of dropping
// the player into a silently half-connected arena. Renders only
// while the gate is locked (connecting/error/timed-out); on `ready`
// GameScene unmounts it. Diagnostics re-render at most every
// JOIN_DIAGNOSTICS_REFRESH_MS (~4Hz, pure shouldRefreshJoinDiagnostics)
// via this component's own tick — GameScene never re-renders at
// frame rate for the panel. The sandbox pen (drive/fire while
// waiting) is the NEXT slice; this slice gates fire/publish/input.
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
  onPlayOffline: () => void;
  onRetry: () => void;
  /** ?holdJoin E2E pin: show the timeout affordance immediately. */
  held?: boolean;
}

export function JoiningOverlay({ gate, status, startedAtMs, held = false, onPlayOffline, onRetry }: JoiningOverlayProps) {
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
  const propsHeld = held;
  return (
    <div
      data-testid="joining-overlay"
      style={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        pointerEvents: 'none', fontFamily: 'system-ui, sans-serif', color: HUD_PILL_TEXT_COLOR, zIndex: 30,
      }}
    >
      <div style={{
        pointerEvents: 'auto', background: HUD_PILL_BACKGROUND_COLOR, border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
        borderRadius: 16, boxShadow: HUD_PILL_BOX_SHADOW, backdropFilter: 'blur(6px)',
        padding: '18px 22px', maxWidth: 'min(92vw, 420px)', width: 'min(92vw, 420px)', boxSizing: 'border-box',
      }}>
        <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }} data-testid="joining-title">
          {gate.stage === 'error' ? 'Connection failed' : gate.stage === 'offline' ? 'Offline mode' : 'Joining arena…'}
        </div>
        <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 10 }} data-testid="joining-stage">
          {JOIN_STAGE_LABELS[gate.stage]}
          {gate.timedOut ? ' — still waiting…' : gate.stage !== 'ready' && gate.stage !== 'error' && gate.stage !== 'offline' ? ` · offline option in ${secsLeft}s` : ''}
        </div>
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
              style={{ fontSize: 13, fontWeight: 700, padding: '8px 14px', borderRadius: 999, border: `1px solid ${HUD_PILL_BORDER_COLOR}`, background: '#fff', color: HUD_PILL_TEXT_COLOR, cursor: 'pointer' }}
            >
              Play offline (sandbox)
            </button>
            <button
              type="button"
              data-testid="join-retry-btn"
              onClick={onRetry}
              style={{ fontSize: 13, fontWeight: 700, padding: '8px 14px', borderRadius: 999, border: `1px solid ${STATUS_ERROR_COLOR}`, background: '#fff', color: STATUS_ERROR_TEXT_COLOR, cursor: 'pointer' }}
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
