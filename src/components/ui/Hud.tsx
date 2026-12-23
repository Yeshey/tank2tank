import { useEffect, useRef, useState } from 'react';
import { AMBER_COLOR, DESKTOP_P2P_TOP_PX, FIRE_COOLDOWN, HUD_HINT_BACKGROUND_COLOR, HUD_HINT_TEXT_COLOR, HUD_HP_TRACK_COLOR, HUD_PILL_BACKGROUND_COLOR, HUD_PILL_BORDER_COLOR, HUD_PILL_BOX_SHADOW, HUD_PILL_TEXT_COLOR, HUD_RELOAD_TRACK_COLOR, MAX_HP, STATUS_ERROR_COLOR, STATUS_ERROR_TEXT_COLOR, STATUS_OK_COLOR, TANK_HULL_COLOR, ipfsHudSummary, p2pHudLabel, p2pHudState, killFeedNextWakeMs, killFeedOpacity, netErrorDisplayText, netErrorHintText, netErrorTouchText, TOUCH_P2P_PILL_MAX_WIDTH_VW, noticeAgeSeconds as noticeAgeFromStamp, noticeFadeStepMs, noticeOpacity, noticeOpacityAt, nowSeconds, cooldownLeftAt, cooldownNextWakeMs, reloadFraction, scoreboardVisibleRows, touchLayoutCss, type KillFeedEntry, type TouchLayoutCss } from '../../constants';
import type { NetStatus } from '../../lib/netClient';
import { sharedAudioEngine, sfxKindForHudTransition, shouldPlayFireSfx } from '../../lib/audio';
import { SettingsMenu } from './SettingsMenu';

export interface ScoreEntry {
  /** unique fighter identity (`local` / `dummy-*` / canonical peerId):
   *  the React key AND the touch-cap local-always-visible anchor.
   *  Names are display text only — callsigns are NOT unique. */
  id?: string;
  name: string;
  color: string;
  kills: number;
  hp: number;
  alive: boolean;
}

interface HudProps {
  level: number;
  speedMultiplier: number;
  shield: number;
  playerName: string;
  hp: number;
  /** raised HP cap from the maxHp upgrade track; defaults to MAX_HP */
  maxHp?: number;
  /** performance-clock second the current reload ends (0 = never fired);
   *  display-only — Hud ticks its own reload bar from this stamp on the
   *  tested COOLDOWN_UI_STEP_MS grid so GameScene's rAF loop never
   *  setStates per frame (#29953661). */
  cooldownEndsAtSeconds?: number;
  /** active reload duration (upgraded guns reload faster); defaults to FIRE_COOLDOWN */
  cooldownDurationSeconds?: number;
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
}

const pill: React.CSSProperties = {
  background: HUD_PILL_BACKGROUND_COLOR,
  border: `1px solid ${HUD_PILL_BORDER_COLOR}`,
  borderRadius: 999,
  padding: '7px 14px',
  fontFamily: 'system-ui, sans-serif',
  color: HUD_PILL_TEXT_COLOR,
  boxShadow: HUD_PILL_BOX_SHADOW,
  backdropFilter: 'blur(6px)',
};

/** Minimal pill HUD matching docs/reference/arena-view.jpg:
 *  name/status badge (TL), health+reload (BL), scoreboard (TR), kill feed. */
export function Hud({ playerName, level, speedMultiplier, shield, hp, maxHp, cooldownEndsAtSeconds = 0, cooldownDurationSeconds = FIRE_COOLDOWN, pendingUpgrade, scores, feed, notice, netStatus, noticeAgeSeconds = 0, noticeRaisedAtSeconds, noticeLifeSeconds: noticeLife, spawnProtectedSeconds = 0, touchLayout = false, touchCss }: HudProps) {
  const effectiveMaxHp = typeof maxHp === 'number' && Number.isFinite(maxHp) && maxHp > 0 ? maxHp : MAX_HP;
  const effectiveUpgrade = pendingUpgrade ?? (netStatus as (NetStatus & { pendingUpgrade?: { version: string; rootCid: string; ready: boolean } | null }) | undefined)?.pendingUpgrade ?? null;
  const cooldownDuration = Number.isFinite(cooldownDurationSeconds) && cooldownDurationSeconds > 0 ? cooldownDurationSeconds : FIRE_COOLDOWN;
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
  // Reload bar: derive from the fire-time stamp on our own timer grid.
  // Local state ticks at most every COOLDOWN_UI_STEP_MS (50ms) while
  // cooling and stops at READY — never a parent rAF setState (#29953661:
  // that re-rendered the whole 3D tree 60x/s for 0.38s per shot).
  const [reloadNow, setReloadNow] = useState(() => nowSeconds());
  useEffect(() => {
    if (!(cooldownEndsAtSeconds > 0)) return;
    let timer = 0;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const now = nowSeconds();
      setReloadNow(now);
      const wait = cooldownNextWakeMs(cooldownEndsAtSeconds, now, cooldownDuration);
      if (wait <= 0) return;
      timer = window.setTimeout(tick, wait);
    };
    tick();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [cooldownEndsAtSeconds, cooldownDuration]);
  const cooldownLeft = cooldownLeftAt(cooldownEndsAtSeconds, reloadNow, cooldownDuration);
  const reloadPct = reloadFraction(cooldownEndsAtSeconds, reloadNow, cooldownDuration);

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
  // unlocks the (lazily created) context. No audio assets are fetched.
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
  // creates+resumes the AudioContext and starts the ambient studio loop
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
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 100, fontFamily: 'system-ui, sans-serif' }}>
      {/* top-left identity pill */}
      {/* Touch portrait (390px): the centred P2P pill below + scoreboard
          right leave this pill ~150px (measured QA fps-82d815a-mobile:
          'FPS PHONE LVL. 1 - FAS…' clipped mid-word). Cap it at 38vw
          and let the name truncate with the full name in `title`; the
          LVL suffix yields on touch (identity > decoration). Desktop
          + landscape keep the shipped uncapped row. */}
      <div style={{ ...pill, position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', left: 'max(14px, env(safe-area-inset-left))', display: 'flex', gap: 8, alignItems: 'center', ...(touchLayout ? { padding: '5px 11px', fontSize: 13, maxWidth: '38vw', boxSizing: 'border-box', overflow: 'hidden' } : {}) }}>
        <span style={{ fontSize: 16, flex: '0 0 auto' }}>🍌</span>
        <span data-testid="player-name" title={playerName} style={{ fontWeight: 700, letterSpacing: 0.4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{playerName.toUpperCase()}</span>
        {(!touchLayout || css.landscape) && <span style={{ opacity: 0.6, fontSize: 12, flex: '0 0 auto' }}>LV. {level} · {Math.round(speedMultiplier * 100)}% SPD</span>}
      </div>

      {/* top-right scoreboard — row-capped on touch layouts: the box
          has no max-height, so every extra player used to add a row
          downward over the P2P pill (portrait) / radar (landscape).
          RENDER BUDGET (measured, #29953650): the shipped 3-row box
          bottom is 111px; p2pTopPx:118 and the landscape radar top
          (120) were clearanced against exactly that. So the cap is 3
          rows and the overflow count rides INSIDE the header line
          (`SCOREBOARD +8`) — adding a separate `+N more` row-line
          would rebuild the box 23px taller (bottom ~134) and breach
          both clearances, reintroducing the overlap by construction.
          Desktop keeps every row (space is not scarce there).
          The local player is always shown — by CONTRACT, not by
          construction order: scoreboardVisibleRows anchors the
          `local` row first at any list position, and rows key by
          fighter id (callsigns collide; ids don't, #29953653). */}
      <div style={touchLayout ? { display: 'contents' } : {
        position: 'absolute', top: 'max(14px, env(safe-area-inset-top))', right: 'max(14px, env(safe-area-inset-right))',
        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8,
      }}>
        <div data-testid="scoreboard" style={{ ...pill, position: touchLayout ? 'absolute' : 'static', top: 'max(14px, env(safe-area-inset-top))', right: 'max(14px, env(safe-area-inset-right))', borderRadius: 18, minWidth: touchLayout ? css.scoreboardMinWidthPx : 168, ...(touchLayout ? { padding: '5px 10px' } : {}) }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1.2, opacity: 0.55, marginBottom: 4, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>SCOREBOARD</span>
            {touchLayout && Number.isFinite(css.scoreboardMaxRows) && css.scoreboardMaxRows > 0 && scores.length > css.scoreboardMaxRows && (
              <span data-testid="scoreboard-more">+{scores.length - Math.floor(css.scoreboardMaxRows)}</span>
            )}
          </div>
          {(touchLayout ? scoreboardVisibleRows(scores, css.scoreboardMaxRows) : scores).map((s) => (
            <div key={s.id ?? s.name} data-player={s.name} data-player-id={s.id ?? ''} data-hp={s.hp} data-alive={s.alive ? '1' : '0'} data-kills={s.kills} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, padding: '1px 0' }}>
              <span>
                <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 3, background: s.color, marginRight: 7 }} />
                {s.name}
              </span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{s.alive ? `${s.kills}💥` : '💀'}</span>
            </div>
          ))}
        </div>

        {/* kill feed */}
        {/* Touch line cap (css.killFeedMaxLines): the feed stacks
            downward from killFeedTopPx with no height budget, so the
            shipped 4 lines bottomed out over the landscape HP pill
            (60+4*31=184 > HP top ~138). State still holds all lines
            (pushKillFeedEntry caps at KILL_FEED_MAX); only the touch
            RENDER slices, newest-first (feed is newest-first). */}
        <div data-testid="kill-feed" style={{ position: touchLayout ? 'absolute' : 'static', top: css.killFeedTopPx, ...(touchLayout && css.killFeedOnLeft ? { left: 'max(14px, env(safe-area-inset-left))', alignItems: 'flex-start' } : { right: 'max(14px, env(safe-area-inset-right))', alignItems: 'flex-end' }), display: 'flex', flexDirection: 'column', gap: 5 }}>
          {(touchLayout ? feed.slice(0, Number.isFinite(css.killFeedMaxLines) && css.killFeedMaxLines > 0 ? Math.floor(css.killFeedMaxLines) : feed.length) : feed).map((f) => (
            <div key={f.id} data-testid="kill-feed-line" data-born-at={f.bornAt} style={{ ...pill, fontSize: 12, padding: '4px 11px', opacity: killFeedOpacity(noticeAgeFromStamp(f.bornAt, feedNow)) }}>{f.text}</div>
          ))}
        </div>

      </div>

      {/* bottom-left health + reload — on touch layouts it lifts well
          above the drive stick (bottom:190) so the hint pill (152) and
          the stick labels stay clear; MiniMap mirrors this height */}
      <div data-testid="hp-pill" style={{ ...pill, position: 'absolute', left: 'max(14px, env(safe-area-inset-left))', bottom: touchLayout ? `max(${css.hpBottomPx}px, calc(env(safe-area-inset-bottom) + ${css.hpBottomPx - 8}px))` : 14, width: touchLayout ? 168 : 210, borderRadius: 18, ...(touchLayout ? { padding: '5px 11px' } : {}) }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 700, letterSpacing: 1 }}>
          <span>{effectiveMaxHp !== MAX_HP ? `HP ${Math.round(hp)}/${effectiveMaxHp}` : `HP ${Math.round(hp)}`}</span>
          {shield > 0 && <span style={{ color: '#1376b2' }}>◆ {Math.round(shield)}</span>}
          {spawnProtectedSeconds > 0 && <span data-testid="spawn-protection-badge" style={{ color: '#1376b2', fontWeight: 700 }}>{touchLayout ? `🛡️ ${spawnProtectedSeconds}s` : `🛡️ SAFE ${spawnProtectedSeconds}s`}</span>}
          <span style={{ opacity: 0.6 }}>{cooldownLeft > 0.02 ? (touchLayout && shield > 0 ? 'LOAD' : 'RELOADING…') : 'READY'}</span>
        </div>
        <div style={{ height: 8, borderRadius: 999, background: HUD_HP_TRACK_COLOR, marginTop: 6, overflow: 'hidden' }}>
          <div style={{ width: `${Math.min(100, Math.max(0, (hp / effectiveMaxHp) * 100))}%`, height: '100%', background: hp > effectiveMaxHp * 0.35 ? TANK_HULL_COLOR : STATUS_ERROR_COLOR, borderRadius: 999 }} />
        </div>
        <div style={{ height: 5, borderRadius: 999, background: HUD_RELOAD_TRACK_COLOR, marginTop: 5, overflow: 'hidden' }}>
          <div style={{ width: `${reloadPct * 100}%`, height: '100%', background: AMBER_COLOR, borderRadius: 999 }} />
        </div>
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
          : { top: `max(${DESKTOP_P2P_TOP_PX}px, env(safe-area-inset-top))`, left: '50%', transform: 'translateX(-50%)' }), fontSize: touchLayout ? 11 : 12, display: 'flex', gap: 8, alignItems: 'center', overflow: 'hidden', whiteSpace: 'nowrap' }} data-testid="p2p-pill">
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
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => window.location.reload()}
          style={{ ...pill, position: 'absolute', top: touchLayout ? `max(${(css.p2pTopPx + 40)}px, calc(env(safe-area-inset-top) + ${css.p2pTopPx + 32}px))` : 56, left: '50%', transform: 'translateX(-50%)', pointerEvents: 'auto', cursor: 'pointer', fontSize: touchLayout ? 11 : 12, fontWeight: 700 }}
        >
          {`Update v${effectiveUpgrade.version} ready · Reload`}
        </button>
      )}

      {/* settings (⚙️ below the name pill): sound toggle lives in the
          modal so mobile thumbsticks/radar stay clear of it */}
      <SettingsMenu touchLayout={touchLayout} />

      {/* controls hint */}
      <div data-testid="controls-hint-pill" style={{ position: 'absolute', ...(touchLayout && css.landscape ? {top: 'max(16px, env(safe-area-inset-top))', width: 'max-content', textAlign: 'center' as const} : { bottom: touchLayout ? `max(${css.hintBottomPx}px, calc(env(safe-area-inset-bottom) + ${css.hintBottomPx - 8}px))` : 14 }), left: '50%', transform: 'translateX(-50%)', fontSize: touchLayout ? 11 : 12, color: HUD_HINT_TEXT_COLOR, background: HUD_HINT_BACKGROUND_COLOR, padding: '4px 12px', borderRadius: 999, maxWidth: touchLayout && css.landscape ? 'max(0px, calc(100vw - 460px))' : '86vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {touchLayout ? 'Left drives · hold right stick to aim & fire' : 'WASD drive · mouse aim · click / Space fire'}
      </div>
    </div>
  );
}
