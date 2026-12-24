import { useEffect, useRef } from 'react';
import type { WallBox } from '../../lib/maze';
import { MINIMAP_BACKGROUND_COLOR, MINIMAP_BLIP_STROKE_COLOR, MINIMAP_BORDER_COLOR, MINIMAP_BOX_SHADOW, MINIMAP_CANVAS_SCALE, MINIMAP_DEAD_BLIP_COLOR, MINIMAP_HEADING_COLOR, MINIMAP_PLAYER_DOT_COLOR, MINIMAP_PLAYER_DOT_SIZE_PX, MINIMAP_RING_COLOR, MINIMAP_SIZE_PX, MINIMAP_VIEW_RANGE_RADIUS, MINIMAP_WALL_DOT_COLOR, MINIMAP_WALL_DOT_MIN_SIZE_PX, minimapBackingSizePx, minimapPoint } from '../../constants';
import { getHudTheme } from '../../lib/theme';

export interface RadarBlip {
  x: number;
  z: number;
  color: string;
  sizePx?: number;
  dead?: boolean;
  /** Remote players: always shown — clamped onto the radar rim (with
   *  a directional edge chevron) when beyond radar range, so distant
   *  players stay unmistakably visible no matter how far away. */
  alwaysShowOnEdge?: boolean;
}

/** Radar point for a relative offset (rx, rz) on a `cssSizePx` radar
 *  with range `rangeRadius`. Inside range: linear `(r/R) * c`
 *  placement, `clamped: false`. Beyond range: clamped onto the rim
 *  circle at radius `max(4, c - insetPx)` along the offset direction
 *  (never NaN for zero/invalid offsets), `clamped: true`, with the
 *  direction `angle = atan2(rz, rx)` for edge indicator drawing.
 *  Pure. */
// eslint-disable-next-line react-refresh/only-export-components
export function clampMinimapEdgePoint(
  rx: number, rz: number, cssSizePx: number, rangeRadius: number, insetPx: number,
): { x: number; y: number; clamped: boolean; angle: number } {
  const c = cssSizePx / 2;
  const angle = Math.atan2(rz, rx);
  if (!Number.isFinite(rx) || !Number.isFinite(rz) || !Number.isFinite(rangeRadius) || rangeRadius <= 0) {
    return { x: c, y: c, clamped: false, angle };
  }
  const dist = Math.hypot(rx, rz);
  if (dist <= rangeRadius) {
    return { x: c + (rx / rangeRadius) * c, y: c + (rz / rangeRadius) * c, clamped: false, angle };
  }
  const rim = Math.max(4, c - insetPx);
  if (dist <= 0) return { x: c, y: c, clamped: false, angle };
  return { x: c + (rx / dist) * rim, y: c + (rz / dist) * rim, clamped: true, angle };
}

export interface MiniMapPose {
  x: number;
  z: number;
  hullYaw: number;
}

interface MiniMapProps {
  getLocalPose: () => MiniMapPose | null;
  walls: WallBox[];
  blipsRef: React.RefObject<RadarBlip[]>;
  /** touch layout: smaller radar lifted above the aim stick + FIRE
   *  button so thumbs never cover it (see TouchControls) */
  compact?: boolean;
  /** explicit touch geometry from constants.touchLayoutCss (portrait
   *  lift vs short-landscape tuck under the scoreboard); falls back to
   *  the compact defaults when omitted */
  radarSizePx?: number;
  radarBottomPx?: number;
  radarRightPx?: number;
  darkMode?: boolean;
}

/** Circular radar: light walls, player heading wedge at centre, coloured
 *  remote/dummy blips within MINIMAP_VIEW_RANGE_RADIUS. North-up. */
export function MiniMap({ getLocalPose, walls, blipsRef, compact = false, radarSizePx, radarBottomPx, radarRightPx, darkMode = false }: MiniMapProps) {
  const cssSize = radarSizePx ?? (compact ? 104 : MINIMAP_SIZE_PX);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wallsRef = useRef(walls);
  wallsRef.current = walls;
  const poseGetterRef = useRef(getLocalPose);
  poseGetterRef.current = getLocalPose;
  const darkRef = useRef(darkMode);
  darkRef.current = darkMode;

  useEffect(() => {
    let raf = 0;
    let last = 0;
    // Cached once per effect run (not re-fetched every 100ms frame);
    // the canvas element identity is stable for this effect's lifetime.
    const ctx = canvasRef.current?.getContext('2d') ?? null;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      // Hidden tab: skip all radar drawing (zero background CPU burn).
      if (typeof document !== 'undefined' && document.hidden) return;
      if (now - last < 100) return;
      last = now;
      const pose = poseGetterRef.current?.() ?? null;
      if (!ctx || !pose) return;
      ctx.setTransform(MINIMAP_CANVAS_SCALE, 0, 0, MINIMAP_CANVAS_SCALE, 0, 0);
      const S = cssSize;
      const c = S / 2;
      const R = MINIMAP_VIEW_RANGE_RADIUS;
      const px = pose.x;
      const pz = pose.z;
      const dark = darkRef.current;
      const theme = getHudTheme(dark);
      ctx.clearRect(0, 0, S, S);
      ctx.fillStyle = dark ? theme.minimapBackground : MINIMAP_BACKGROUND_COLOR;
      ctx.beginPath();
      ctx.arc(c, c, c - 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, c, c - 2, 0, Math.PI * 2);
      ctx.clip();
      // range rings
      ctx.strokeStyle = dark ? theme.minimapRing : MINIMAP_RING_COLOR;
      ctx.lineWidth = 1;
      for (const f of [0.33, 0.66]) {
        ctx.beginPath();
        ctx.arc(c, c, c * f, 0, Math.PI * 2);
        ctx.stroke();
      }
      // walls
      ctx.fillStyle = dark ? theme.minimapWall : MINIMAP_WALL_DOT_COLOR;
      for (const w of wallsRef.current) {
        const rx = w.position[0] - px;
        const rz = w.position[2] - pz;
        if (Math.abs(rx) > R + 8 || Math.abs(rz) > R + 8) continue;
        const mx = c + (rx / R) * c;
        const mz = c + (rz / R) * c;
        const mw = (w.size[0] / R) * c;
        const mh = (w.size[2] / R) * c;
        ctx.fillRect(mx - mw / 2, mz - mh / 2, Math.max(MINIMAP_WALL_DOT_MIN_SIZE_PX, mw), Math.max(MINIMAP_WALL_DOT_MIN_SIZE_PX, mh));
      }
      // remote blips
      for (const b of blipsRef.current ?? []) {
        const rx = b.x - px;
        const rz = b.z - pz;
        const s = b.sizePx ?? 7;
        const blipColor = b.dead ? (dark ? theme.minimapDeadBlip : MINIMAP_DEAD_BLIP_COLOR) : b.color;
        if (b.alwaysShowOnEdge === true) {
          // Remote players are ALWAYS on the radar: beyond range they
          // clamp onto the rim with a crisp outward chevron so a
          // player 500u (or 50,000u) away is still unmistakable.
          const edge = clampMinimapEdgePoint(rx, rz, S, R, Math.max(6, s * 0.85));
          ctx.fillStyle = blipColor;
          ctx.beginPath();
          ctx.arc(edge.x, edge.y, s / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = dark ? theme.minimapBlipStroke : MINIMAP_BLIP_STROKE_COLOR;
          ctx.stroke();
          if (edge.clamped) {
            const ux = Math.cos(edge.angle);
            const uz = Math.sin(edge.angle);
            const pxn = -uz;
            const pzn = ux;
            const tip = Math.max(4, s * 0.75);
            const back = tip * 0.9;
            const wide = tip * 0.65;
            ctx.fillStyle = blipColor;
            ctx.strokeStyle = dark ? theme.minimapBlipStroke : MINIMAP_BLIP_STROKE_COLOR;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(edge.x + ux * tip, edge.y + uz * tip);
            ctx.lineTo(edge.x - ux * back + pxn * wide, edge.y - uz * back + pzn * wide);
            ctx.lineTo(edge.x - ux * back - pxn * wide, edge.y - uz * back - pzn * wide);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
          continue;
        }
        const { x: mx, y: mz } = minimapPoint(rx, rz, S, R);
        ctx.fillStyle = blipColor;
        ctx.beginPath();
        ctx.arc(mx, mz, s / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = dark ? theme.minimapBlipStroke : MINIMAP_BLIP_STROKE_COLOR;
        ctx.stroke();
      }
      // player heading wedge + centre dot
      const yaw = pose.hullYaw;
      const hx = Math.sin(yaw);
      const hz = Math.cos(yaw);
      ctx.fillStyle = dark ? theme.minimapHeading : MINIMAP_HEADING_COLOR;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, 20, Math.atan2(hz, hx) - 0.45, Math.atan2(hz, hx) + 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = dark ? theme.minimapPlayerDot : MINIMAP_PLAYER_DOT_COLOR;
      ctx.beginPath();
      ctx.arc(c, c, MINIMAP_PLAYER_DOT_SIZE_PX / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = dark ? theme.minimapBorder : MINIMAP_BORDER_COLOR;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c, c, c - 1.5, 0, Math.PI * 2);
      ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [blipsRef, cssSize]);

  const theme = getHudTheme(darkMode);
  return (
    <canvas
      ref={canvasRef}
      data-testid="radar"
      width={minimapBackingSizePx(cssSize)}
      height={minimapBackingSizePx(cssSize)}
      style={{
        position: 'absolute',
        right: `max(${radarRightPx ?? 16}px, env(safe-area-inset-right))`,
        bottom: radarBottomPx !== undefined
          ? `max(${radarBottomPx}px, calc(env(safe-area-inset-bottom) + ${radarBottomPx - 8}px))`
          : compact ? 'max(198px, calc(env(safe-area-inset-bottom) + 190px))' : 16,
        width: cssSize, height: cssSize,
        borderRadius: '50%', pointerEvents: 'none', zIndex: 100,
        filter: `drop-shadow(${darkMode ? theme.minimapShadow : MINIMAP_BOX_SHADOW})`,
      }}
    />
  );
}
