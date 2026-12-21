import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { WallBox } from '../../lib/maze';
import type { TankRef } from '../game/Tank';
import { MINIMAP_BACKGROUND_COLOR, MINIMAP_BLIP_STROKE_COLOR, MINIMAP_BORDER_COLOR, MINIMAP_BOX_SHADOW, MINIMAP_CANVAS_SCALE, MINIMAP_DEAD_BLIP_COLOR, MINIMAP_HEADING_COLOR, MINIMAP_PLAYER_DOT_COLOR, MINIMAP_PLAYER_DOT_SIZE_PX, MINIMAP_RING_COLOR, MINIMAP_SIZE_PX, MINIMAP_VIEW_RANGE_RADIUS, MINIMAP_WALL_DOT_COLOR, MINIMAP_WALL_DOT_MIN_SIZE_PX, minimapBackingSizePx, minimapPoint } from '../../constants';

export interface RadarBlip {
  x: number;
  z: number;
  color: string;
  sizePx?: number;
  dead?: boolean;
}

interface MiniMapProps {
  tankRef: React.RefObject<TankRef | null>;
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
}

const _p = new THREE.Vector3();

/** Circular radar: light walls, player heading wedge at centre, coloured
 *  remote/dummy blips within MINIMAP_VIEW_RANGE_RADIUS. North-up. */
export function MiniMap({ tankRef, walls, blipsRef, compact = false, radarSizePx, radarBottomPx, radarRightPx }: MiniMapProps) {
  const cssSize = radarSizePx ?? (compact ? 104 : MINIMAP_SIZE_PX);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wallsRef = useRef(walls);
  wallsRef.current = walls;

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
      const g = tankRef.current?.group;
      if (!ctx || !g) return;
      // Backing store is MINIMAP_CANVAS_SCALE x the CSS size: draw in CSS
      // coordinates via setTransform so content fills the whole circle.
      // (Previously no transform: everything landed in the top-left
      // quadrant at half scale — player dot at (40,40) not (80,80).)
      ctx.setTransform(MINIMAP_CANVAS_SCALE, 0, 0, MINIMAP_CANVAS_SCALE, 0, 0);
      const S = cssSize;
      const c = S / 2;
      const R = MINIMAP_VIEW_RANGE_RADIUS;
      g.getWorldPosition(_p);
      const px = _p.x;
      const pz = _p.z;
      ctx.clearRect(0, 0, S, S);
      ctx.fillStyle = MINIMAP_BACKGROUND_COLOR;
      ctx.beginPath();
      ctx.arc(c, c, c - 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, c, c - 2, 0, Math.PI * 2);
      ctx.clip();
      // range rings
      ctx.strokeStyle = MINIMAP_RING_COLOR;
      ctx.lineWidth = 1;
      for (const f of [0.33, 0.66]) {
        ctx.beginPath();
        ctx.arc(c, c, c * f, 0, Math.PI * 2);
        ctx.stroke();
      }
      // walls
      ctx.fillStyle = MINIMAP_WALL_DOT_COLOR;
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
      // remote blips: placed via the tested minimapPoint helper — in-range
      // blips map linearly; beyond-range blips clamp onto the rim keeping
      // their direction instead of vanishing ("that way, far"). The old
      // hand-rolled `> R*R continue` culled them silently, so a distant
      // opponent gave no bearing at all. Dead blips stay grey.
      for (const b of blipsRef.current ?? []) {
        const rx = b.x - px;
        const rz = b.z - pz;
        const { x: mx, y: mz } = minimapPoint(rx, rz, S, R);
        const s = b.sizePx ?? 7;
        ctx.fillStyle = b.dead ? MINIMAP_DEAD_BLIP_COLOR : b.color;
        ctx.beginPath();
        ctx.arc(mx, mz, s / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = MINIMAP_BLIP_STROKE_COLOR;
        ctx.stroke();
      }
      // player heading wedge + centre dot
      const yaw = tankRef.current?.getHullYaw() ?? 0;
      const hx = Math.sin(yaw);
      const hz = Math.cos(yaw);
      ctx.fillStyle = MINIMAP_HEADING_COLOR;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, 20, Math.atan2(hz, hx) - 0.45, Math.atan2(hz, hx) + 0.45);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = MINIMAP_PLAYER_DOT_COLOR;
      ctx.beginPath();
      ctx.arc(c, c, MINIMAP_PLAYER_DOT_SIZE_PX / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = MINIMAP_BORDER_COLOR;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c, c, c - 1.5, 0, Math.PI * 2);
      ctx.stroke();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [tankRef, blipsRef, cssSize]);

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
        filter: `drop-shadow(${MINIMAP_BOX_SHADOW})`,
      }}
    />
  );
}
