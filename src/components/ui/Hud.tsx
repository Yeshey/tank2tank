import { useEffect, useRef, useState } from 'react';
import { AMBER_COLOR, DESKTOP_P2P_TOP_PX, HUD_HINT_BACKGROUND_COLOR, HUD_HINT_TEXT_COLOR, HUD_HP_TRACK_COLOR, HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR, HUD_RELOAD_TRACK_COLOR, MAX_HP, STATUS_ERROR_COLOR, STATUS_ERROR_TEXT_COLOR, STATUS_OK_COLOR, TANK_HULL_COLOR, ipfsHudSummary, p2pHudLabel, p2pHudState, killFeedNextWakeMs, killFeedOpacity, netErrorDisplayText, netErrorHintText, netErrorTouchText, TOUCH_P2P_PILL_MAX_WIDTH_VW, noticeAgeSeconds as noticeAgeFromStamp, noticeFadeStepMs, noticeOpacity, noticeOpacityAt, nowSeconds, scoreboardVisibleRows, touchLayoutCss, type KillFeedEntry, type TouchLayoutCss } from '../../constants';
import type { NetStatus } from '../../lib/netClient';
import { sharedAudioEngine, sfxKindForHudTransition, shouldPlayFireSfx } from '../../lib/audio';
import { MAX_SHIELD_CAPACITY, type DerivedUpgrades } from '../../lib/upgrades';
import { getHudTheme } from '../../lib/theme';

export interface ScoreEntry {
  /** unique fighter identity (`local` / `dummy-*` / canonical peerId):
   *  the React key AND the touch-cap local-always-visible anchor.
   *  Names are display text only — callsigns are NOT unique. */
  id?: string;
  name: string;
  color: string;
  kills: number;
  xp?: number;
  hp: number;
  alive: boolean;
}

function formatScoreXp(xp: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(xp) ? xp : 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M XP`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k XP`;
  return `${n} XP`;
}

interface HudProps {
  stats: DerivedUpgrades;
  children: React.ReactNode;
  shieldMax: number;
  shield: number;
  playerName: string;
  hp: number;
  /** raised HP cap from the maxHp upgrade track; defaults to MAX_HP */
  maxHp?: number;
  /** Fire timestamp drives the shot sound even without a reload indicator. */
  cooldownEndsAtSeconds?: number;
  /** incremental upgrade ready to apply (explicit prop wins; falls back to netStatus.pendingUpgrade) */
  pendingUpgrade?: { version: string; rootCid: string; ready: boolean } | null;
  scores: ScoreEntry[];
  /** kill-feed lines, newest first (id-keyed: repeated identical text
   *  keeps a stable identity + its own expiry stamp, see pruneKillFeed) */
  feed: KillFeedEntry[];
  notice: string | null;
  /** seconds since the notice was raised (drives the expiry fade) */
  noticeAgeSeconds?: number;
  /** raise stamp (performance-clock seconds, see constants.nowSeconds);
   *  when set, the pill fades itself per noticeFadeStepMs from this stamp
   *  instead of relying on unrelated re-renders (which stop happening in
   *  steady state - the snap-off bug). Callers that only pass an age keep
   *  the legacy snapshot behaviour. */
  noticeRaisedAtSeconds?: number | null;
  /** lifetime of the current notice kind (hit vs destroyed); see constants.noticeLifeSeconds */
  noticeLifeSeconds?: number;
  netStatus?: NetStatus;
  /** whole seconds of spawn protection left (0/absent = none); shown
   *  inside the HP pill so no new floating box can overlap controls */
  spawnProtectedSeconds?: number;
  /** touch layout (phones): compact pills that never collide with the
   *  thumbsticks/FIRE button, and touch wording in the controls hint */
  touchLayout?: boolean;
  /** viewport-derived touch CSS lengths (portrait vs short landscape);
   *  defaults to the portrait arrangement so existing callers keep the
   *  verified #29953582 geometry */
  touchCss?: TouchLayoutCss;
  /** Dark studio theme toggle (from SettingsMenu). */
  darkMode?: boolean;
}

const pillBase: React.CSSProperties = {
  background: HUD_PILL_BACKGROUND_COLOR,
  border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
  borderRadius: 999,
  padding: '7px 14px',
  fontFamily: 'system-ui, sans-serif',
  color: HUD_PILL_TEXT_COLOR,
  boxShadow: HUD_PILL_BOX_SHADOW,
  backdropFilter: 'blur(6px)',
};

function Meter({ label, fraction, color, height, trackColor }: { label: string; fraction: number; color: string; height: number; trackColor?: string }) {
  const percent = Math.max(0, Math.min(100, fraction * 100));
  return (
    <div role="meter" aria-label={label} aria-valuenow={Math.round(percent)}
      style={{ height, borderRadius: 999, background: trackColor ?? (height === 8 ? HUD_HP_TRACK_COLOR : HUD_RELOAD_TRACK_COLOR) }}>
      <div style={{ width: `${percent}%`, height: '100%', background: color, borderRadius: 999, transition: 'width 160ms ease-out' }} />
    </div>
  );
}

export function Hud({ playerName, stats, children, shieldMax, shield, hp, maxHp, cooldownEndsAtSeconds = 0, pendingUpgrade, scores, feed, notice, netStatus, noticeAgeSeconds = 0, noticeRaisedAtSeconds, noticeLifeSeconds: noticeLife, spawnProtectedSeconds = 0, touchLayout = false, touchCss, darkMode = false }: HudProps) {
  const theme = getHudTheme(darkMode);
  const pill: React.CSSProperties = darkMode
    ? {
        ...pillBase,
        background: theme.pillBackground,
        border: `1px solid ${theme.pillBorder}`,
        color: theme.pillText,
        boxShadow: theme.pillShadow,
      }
    : pillBase;
  const effectiveMaxHp = typeof maxHp === 'number' && Number.isFinite(maxHp) && maxHp > 0 ? maxHp : MAX_HP;
  const effectiveUpgrade = pendingUpgrade ?? (netStatus as (NetStatus & { pendingUpgrade?: { version: string; rootCid: string; ready: boolean } | null }) | undefined)?.pendingUpgrade ?? null;
  const css = touchCss ?? touchLayoutCss();
  const linkState = p2pHudState(netStatus);
  const linkDotColor = linkState === 'solo' || linkState === 'direct' || linkState === 'relayed'
    ? STATUS_OK_COLOR : linkState === 'error' ? STATUS_ERROR_COLOR : AMBER_COLOR;
  const rtt = (netStatus as { bestPeerRttMs?: number | null } | undefined)?.bestPeerRttMs;
  const rttSuffix = typeof rtt === 'number' && Number.isFinite(rtt) && rtt > 0 ? ` · ${Math.round(rtt)}ms` : '';
  // BUG-34 hint (see pill below): computed once per render; eligible only on a node-start listen failure whose named capability is absent here.
  const errorExcerpt = netStatus?.state === 'error' ? (touchLayout ? netErrorTouchText(netStatus.error) : netErrorDisplayText(netStatus.error)) : '';
  const errorHint = netStatus?.state === 'error' ? netErrorHintText(netStatus.error, undefined, touchLayout) : '';
  const showErrorHint = errorHint !== '' && errorHint !== errorExcerpt;
  // WebAudio SFX (Lane 12 audio): derive fire/hit/explosion/respawn
  // purely from HUD-observable transitions so GameScene (other lane)
  // needs no changes. - fire: reload stamp goes 0 -> future (a shot was
  //   just taken; the stamp only moves on an actual fire()).
  // - hit/explosion/respawn: local scoreboard row hp/alive transitions
  //   via the pure sfxKindForHudTransition (death dominates).
  // - kill credit: local kills increment -> explosion-adjacent UI cue
  //   is intentionally the SAME hit path? No — a kill we scored plays
  //   'explosion' only when combined with the victim dying is wrong
  //   scope; kill -> 'hit' thump is misleading. The scored-kill cue
  //   uses 'ui' (soft blip) to stay distinct from being hit.
  // All muted no-ops live inside the engine; first pointer/key gesture
  // unlocks the (lazily created) context. The music player uses the bundled tracks.
  const prevLocalRef = useRef<{ hp: number; alive: boolean; kills: number; cooldown: number } | null>(null);
  useEffect(() => {
    const local = scores.find((s) => s.id === 'local');
    const prev = prevLocalRef.current;
    const next = { hp: local?.hp ?? hp, alive: local?.alive ?? hp > 0, kills: local?.kills ?? 0, cooldown: cooldownEndsAtSeconds };
    if (prev) {
      const engine = sharedAudioEngine();
      if (shouldPlayFireSfx(prev.cooldown, next.cooldown)) engine.play('fire');
      const kind = sfxKindForHudTransition(prev, next);
      if (kind) engine.play(kind);
      else if (next.kills > prev.kills) engine.play('ui');
    }
    prevLocalRef.current = next;
  }, [scores, hp, cooldownEndsAtSeconds]);
  // First-gesture unlock: pointerdown/touchstart/keydown anywhere
  // creates+resumes the AudioContext and starts the music rotation
  // (re-checked on gestures until the context is running so iOS Safari
  // and unmute-after-tap flows always unlock cleanly).
  useEffect(() => {
    const unlock = () => {
      const engine = sharedAudioEngine();
      if (engine.isRunning() && (engine.isMuted() || engine.isMusicMuted() || engine.isMusicPlaying())) return;
      engine.unlock();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Centre-notice fade driver. Bursts/treads fade via useFrame; this DOM
  // pill used to sample its opacity from a render-time age snapshot -
  // but in steady state nothing re-renders the HUD during the fade
  // window (net polling is gated off once players are seen), so the pill
  // snapped off instead of fading. When the caller passes the raise
  // stamp, tick opacity ourselves on the tested fade grid
  // (noticeOpacity/noticeFadeStepMs) until end-of-life, then stop.
  const [noticeOpacityNow, setNoticeOpacityNow] = useState(() => noticeOpacity(noticeAgeSeconds, noticeLife));
  const noticeRef = useRef<HTMLDivElement>(null);
  const stamp = noticeRaisedAtSeconds ?? undefined;
  useEffect(() => {
    // Fresh snapshot value for this render (covers the legacy age-only path).
    setNoticeOpacityNow(noticeOpacity(noticeAgeSeconds, noticeLife));
    if (stamp === undefined) return;
    let timer = 0;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      // One clock sample feeds both helpers (noticeOpacityAt is the
      // tested stamp->opacity path; the inline reimplementation it
      // replaces drifted from noticeAgeSeconds' invalid-input policy).
      const now = nowSeconds();
      const age = noticeAgeFromStamp(stamp, now);
      const opacity = noticeOpacityAt(stamp, now, noticeLife);
      setNoticeOpacityNow(opacity);
      if (noticeRef.current) noticeRef.current.style.opacity = String(opacity);
      const wait = noticeFadeStepMs(age, noticeLife);
      if (wait <= 0) return;
      timer = window.setTimeout(tick, wait);
    };
    tick();
    return () => { cancelled = true; window.clearTimeout(timer); };
    // noticeAgeSeconds intentionally excluded: it is the snapshot fallback,
    // re-applying it must not restart the stamp-driven fade loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice, noticeLife, stamp]);

  // Kill-feed fade driver - the same snap-off class as the centre notice
  // above: lines used to render full-opacity until pruneKillFeed dropped
  // them at end-of-life (they snapped off). Each line is id-stamped, so
  // opacity is a pure function of (now - bornAt); tick ourselves on the
  // killFeedNextWakeMs grid (sleep to the fade window, then step through
  // it) so lines fade over their last KILL_FEED_FADE_SECONDS. Identity of
  // the feed array stands in for its contents: GameScene only ever
  // replaces it via push/prune, never in place.
  const [feedNow, setFeedNow] = useState(() => nowSeconds());
  useEffect(() => {
    setFeedNow(nowSeconds());
    if (feed.length === 0) return;
    let timer = 0;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const nowValue = nowSeconds();
      setFeedNow(nowValue);
      const wait = killFeedNextWakeMs(feed, nowValue);
      if (wait <= 0) return;
      timer = window.setTimeout(tick, wait);
    };
    tick();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [feed]);
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 115, fontFamily: 'system-ui, sans-serif' }}>
      {/* Reserve the leading slot for the independently layered settings button. */}
      <div style={{ ...pill, position: 'absolute', top: 'max(14px, env(safe-area-inset-top))',
        left: 'calc(max(14px, env(safe-area-inset-left)) + 40px)', display: 'flex', gap: 8,
        alignItems: 'center', height: 32, boxSizing: 'border-box', fontSize: 13,
        maxWidth: touchLayout ? (css.landscape ? 'min(24vw, 164px)' : 'min(38vw, calc(100vw - 230px))') : '20vw', padding: '0 12px' }}>
        <span style={{ width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: scores.find(s => s.id === 'local')?.color ?? TANK_HULL_COLOR }} />
        <span data-testid="player-name" title={playerName} style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{playerName}</span>
      </div>

      {/* On touch keep the local player among three single-line rows and
          count the remaining players in the header to clear the radar. */}
      <div style={touchLayout ? { display: 'contents' } : {
        position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', right: 'max(14px, env(safe-area-inset-right))',
        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8,
      }}>
        <div data-testid="scoreboard" style={{ ...pill, position: touchLayout ? 'absolute' : 'static', top: 'max(14px, env(safe-area-inset-top))', right: 'max(14px, env(safe-area-inset-right))', borderRadius: 18, lineHeight: '15px', minWidth: touchLayout ? css.scoreboardMinWidthPx : 168, maxWidth: touchLayout ? 132 : '20vw', ...(touchLayout ? { padding: '5px 10px' } : {}) }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.2, opacity: 0.55, marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>SCOREBOARD</span>
            {touchLayout && Number.isFinite(css.scoreboardMaxRows) && css.scoreboardMaxRows > 0 && scores.length > css.scoreboardMaxRows && (
              <span data-testid="scoreboard-more">+{scores.length - Math.floor(css.scoreboardMaxRows)}</span>
            )}
          </div>
          {(touchLayout ? scoreboardVisibleRows(scores, css.scoreboardMaxRows) : scores).map((s) => (
            <div key={s.id ?? s.name} data-player={s.name} data-player-id={s.id ?? ''} data-hp={s.hp} data-alive={s.alive ? '1' : '0'} data-kills={s.kills} data-xp={s.xp ?? 0} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, padding: '1px 0', opacity: s.alive ? 1 : 0.5 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 3, background: s.color, marginRight: 7 }} />
                {s.name}
              </span>
              <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{formatScoreXp(s.xp ?? 0)}</span>
            </div>
          ))}
        </div>

        {/* Limit the rendered feed only. The newest entries come first. */}
        <div data-testid="kill-feed" style={{ position: touchLayout ? 'absolute' : 'static', top: css.landscape ? css.killFeedTopPx : 'max(218px, calc(env(safe-area-inset-top) + 204px))',
          maxHeight: !touchLayout ? undefined : css.landscape ? 'max(0px, calc(100vh - 322px))' : `max(0px, calc(100vh - ${css.hpBottomPx + 356}px))`, overflow: 'hidden', maxWidth: touchLayout && css.landscape ? '27vw' : '80vw', ...(touchLayout && css.killFeedOnLeft ? { left: 'max(14px, env(safe-area-inset-left))', alignItems: 'flex-start' } : { right: 'max(14px, env(safe-area-inset-right))', alignItems: 'flex-end' }), display: 'flex', flexDirection: 'column', gap: 5 }}>
          {(touchLayout ? feed.slice(0, Number.isFinite(css.killFeedMaxLines) && css.killFeedMaxLines > 0 ? Math.floor(css.killFeedMaxLines) : feed.length) : feed).map((f) => (
            <div key={f.id} data-testid="kill-feed-line" data-born-at={f.bornAt} style={{ ...pill, flexShrink: 0, maxWidth: '100%', boxSizing: 'border-box', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, lineHeight: '15px', padding: '3px 11px', opacity: killFeedOpacity(noticeAgeFromStamp(f.bornAt, feedNow)) }}>{f.text}</div>
          ))}
        </div>

      </div>

      {/* One flow keeps the trigger attached when the shield appears or expires. */}
      <div style={{
        position: 'absolute', left: 'max(14px, env(safe-area-inset-left))',
        bottom: touchLayout
          ? `max(${css.hpBottomPx}px, calc(env(safe-area-inset-bottom) + ${css.hpBottomPx - 8}px))`
          : 14,
        width: touchLayout ? 'min(184px, calc(100vw - 148px))' : 220,
        display: 'grid', gap: 6,
      }}>
        <div data-testid="hp-pill" style={{ ...pill, display: 'grid', gap: css.landscape ? 3 : 5, padding: css.landscape ? '5px 10px' : '9px 12px',
          borderRadius: 16, fontSize: 11, lineHeight: '13px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>HP {Math.round(hp)}{effectiveMaxHp !== MAX_HP && `/${effectiveMaxHp}`}</span>
            {spawnProtectedSeconds > 0 && <span data-testid="spawn-protection-badge">SAFE {spawnProtectedSeconds}s</span>}
          </div>
          <div style={{ display: 'grid', gap: 2 }}>
            {shieldMax > 0 && (
              <div
                data-testid="shield-bar"
                style={{ width: `${Math.max(0, Math.min(100, (Math.max(shieldMax, shield) / MAX_SHIELD_CAPACITY) * 100))}%` }}
              >
                <Meter label="Shield" fraction={shield / Math.max(1, shieldMax)} color={TANK_HULL_COLOR} height={4} trackColor={darkMode ? theme.reloadTrack : undefined} />
              </div>
            )}
            <Meter label="Health" fraction={hp / effectiveMaxHp} color={hp <= effectiveMaxHp * 0.25 ? STATUS_ERROR_COLOR : STATUS_OK_COLOR} height={8} trackColor={darkMode ? theme.hpTrack : undefined} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>LV. {stats.level}</span>
            <span style={{ opacity: 0.65 }}>{stats.xpIntoLevel}/{stats.xpForNextLevel} XP</span>
          </div>
          <Meter key={stats.level} label="Level progress" fraction={stats.levelProgress} color={AMBER_COLOR} height={5} trackColor={darkMode ? theme.reloadTrack : undefined} />
        </div>
        {children}
      </div>

      {/* centre notice (respawn etc.) */}
      {notice && (
        <div ref={noticeRef} data-testid="centre-notice" style={{ position: 'absolute', top: '38%', left: '50%', transform: 'translateX(-50%)', ...pill, fontSize: 17, fontWeight: 700, opacity: noticeOpacityNow }}>
          {notice}
        </div>
      )}

      {/* P2P / IPFS status pill — top-centre on every layout (QA P3
          @ca83ceb: the desktop bottom-centre stack, p2p at bottom:52
          over the hint at bottom:14, read crowded). Centre-top is the
          slot the touch layout already uses (p2pTopPx below the
          name/scoreboard row); desktop anchors it at DESKTOP_P2P_TOP_PX
          in the same row as the name/scoreboard pills, between them.
          Touch (390px portrait): short top-centre pill (state + players
          only; the transport list would overflow onto the scoreboard)
          below the name/scoreboard row. */}
      {netStatus && (
        <div title={touchLayout ? `${netStatus.state}${rttSuffix} · ${netStatus.playerPeers} player${netStatus.playerPeers === 1 ? '' : 's'} · ${ipfsHudSummary(netStatus).text}` : undefined} style={{ ...pill, position: 'absolute', ...(touchLayout
          ? { top: `max(${css.p2pTopPx}px, calc(env(safe-area-inset-top) + ${css.p2pTopPx - 8}px))`, left: '50%', transform: 'translateX(-50%)', maxWidth: `${TOUCH_P2P_PILL_MAX_WIDTH_VW}vw`, boxSizing: 'border-box' }
          : { top: `max(${DESKTOP_P2P_TOP_PX}px, env(safe-area-inset-top))`, left: '50%', transform: 'translateX(-50%)', maxWidth: 'calc(50vw - 60px)' }), fontSize: touchLayout ? 11 : 12, display: 'flex', gap: 8, alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }} data-testid="p2p-pill">
          <span style={{ width: 8, height: 8, borderRadius: 999, background: linkDotColor, display: 'inline-block', flex: '0 0 auto' }} />
          <span style={{ fontWeight: 700, flex: '0 0 auto' }}>
            {p2pHudLabel(netStatus, touchLayout)}
            {!touchLayout && rttSuffix}
          </span>
          {/* Touch (QA fps-82d815a-mobile): the 42vw pill (163px at 390px)
              clipped '0 players' to '0 play' — full wording cannot fit
              beside the state + IPFS segments. Touch renders a compact
              `<n>p` count (players; full 'N players' stays in the pill
              `title` + hidden p2p-status span) so state+count+IPFS all
              stay fully visible. Desktop keeps the full wording. */}
          {touchLayout ? (
            <span data-testid="p2p-count" style={{ opacity: 0.65, flex: '0 0 auto' }} title={`${netStatus.playerPeers} player${netStatus.playerPeers === 1 ? '' : 's'}`}>
              {netStatus.playerPeers}p
            </span>
          ) : (
            <span style={{ opacity: 0.65 }}>
              {netStatus.playerPeers} player{netStatus.playerPeers === 1 ? '' : 's'}{` · ${netStatus.relayPeers} relay${netStatus.transports.length > 0 ? ` · ${netStatus.transports.join(' + ')}` : ''}`}
            </span>
          )}
          {/* Visible IPFS diagnostics (QA @4157c6b): seeded/CID/served/
              fetched counts previously existed only in the hidden
              p2p-status span, so BUG-2 seeding was invisible to players.
              Desktop: full short-CID wording. Touch: compact ↑/↓ counts
              (the centred pill is width-constrained). Honest idle when
              the page is not an /ipfs/ origin (local relay / dev). */}
          {/* Touch+error: the IPFS segment yields to the error text
              (#29953664 measured: centred pill still reached x=292 vs
              scoreboard left 208 at 390px even with the 18-char touch
              cap + 42vw max-width — flex-nowrap content forces width).
              Desktop keeps full diagnostics; touch recovers them the
              moment the state leaves error (title still carries them). */}
          {!(touchLayout && netStatus.state === 'error') && (
            <span data-testid="ipfs-status" style={{ opacity: 0.65 }} title={ipfsHudSummary(netStatus).text}>
              {touchLayout ? ipfsHudSummary(netStatus).compactText : ipfsHudSummary(netStatus).text}
            </span>
          )}
          {/* Render-capped error text (#29953664): the raw message can be
              160 chars of multiaddrs — on a 390-844px phone that grew this
              centred nowrap pill over the scoreboard/radar. Touch caps
              tighter (32 chars, measured overlap at 80 on 844x390);
              full text stays hover-accessible via the pill title. */}
          {netStatus.state === 'error' && (touchLayout ? netErrorTouchText(netStatus.error) : netErrorDisplayText(netStatus.error)) && (
            <span data-testid="p2p-error" title={netStatus.error} style={{ color: STATUS_ERROR_TEXT_COLOR, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto' }}>{touchLayout ? netErrorTouchText(netStatus.error) : netErrorDisplayText(netStatus.error)}</span>
          )}
          {/* Node-start capability hint (BUG-34 Lane-1 half): only when
              the error is the unsupported-listen start failure AND the
              named capability is genuinely absent here — the pure
              netErrorHintText decides (omitted caps = real globals).
              For every other error it falls back to the capped excerpt
              above, so this span renders ONLY the named-capability
              remedy (hence the not-equal guard), inline in the pill —
              no new box, so measured pill geometry cannot regress. */}
          {showErrorHint && (
            <span data-testid="p2p-error-hint" title={netStatus.error} style={{ color: STATUS_ERROR_TEXT_COLOR, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto' }}>{errorHint}</span>
          )}
        </div>
      )}

      {effectiveUpgrade?.ready && (
        <button
          type="button"
          data-testid="upgrade-ready-badge"
          data-hud-interactive="true"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => window.location.reload()}
          style={{ ...pill, position: 'absolute', top: touchLayout ? (css.landscape ? 104 : 58) : 56, left: touchLayout && !css.landscape ? 'max(14px, env(safe-area-inset-left))' : '50%', transform: touchLayout && !css.landscape ? undefined : 'translateX(-50%)', maxWidth: touchLayout ? '40vw' : undefined, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', pointerEvents: 'auto', cursor: 'pointer', fontSize: touchLayout ? 11 : 12, fontWeight: 700 }}
        >
          {`Update v${effectiveUpgrade.version} ready · Reload`}
        </button>
      )}

      {/* controls hint */}
      <div data-testid="controls-hint-pill" style={{ position: 'absolute', ...(touchLayout && css.landscape ? {top: 'max(16px, env(safe-area-inset-top))', width: 'max-content', textAlign: 'center' as const} : { bottom: touchLayout ? `max(${css.hintBottomPx}px, calc(env(safe-area-inset-bottom) + ${css.hintBottomPx - 8}px))` : 14 }), left: '50%', transform: 'translateX(-50%)', fontSize: touchLayout ? 11 : 12, color: darkMode ? theme.hintText : HUD_HINT_TEXT_COLOR, background: darkMode ? theme.hintBackground : HUD_HINT_BACKGROUND_COLOR, padding: '4px 12px', borderRadius: 999, boxSizing: 'border-box', maxWidth: !touchLayout ? 'calc(100vw - 500px)' : css.landscape ? 'max(0px, calc(100vw - 460px))' : '86vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {touchLayout ? 'Left drives · hold right stick to aim & fire' : 'WASD drive · Space brake/drift · mouse aim · hold click fire'}
      </div>
    </div>
  );
}
