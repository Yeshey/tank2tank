// visualFixes.test.ts — pure-helper pins for the dark-mode cracks,
// enemy-name-above-HP-bar + remote-scale, and minimap rim fixes.
import { describe, expect, it } from 'vitest';
import { fractureShadeColor } from './mazeMeshes';
import { remoteLabelHeights, remoteTankVisualScale } from './tankMeshes';
import { HP_BAR_TRACK_HEIGHT } from '../constants';
import { clampMinimapEdgePoint } from '../components/ui/MiniMap';

const luminance = (rgb: readonly [number, number, number]) =>
  0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

describe('fractureShadeColor', () => {
  const shades = [0.025, 0.035, 0.055, 0.09, 0.14, 0.16, 0.45];

  it('light mode keeps the original dark charcoal fissures', () => {
    for (const shade of shades) {
      const [r, g, b] = fractureShadeColor(shade, false);
      expect(r).toBeCloseTo(shade);
      expect(g).toBeCloseTo(shade * 1.09);
      expect(b).toBeCloseTo(shade * 1.22);
    }
    // Core/branch shades (0.025..0.16) are dark charcoal in light mode;
    // the 0.45 shade is only the faint outer edge highlight.
    for (const shade of shades.slice(0, -1)) {
      expect(luminance(fractureShadeColor(shade, false))).toBeLessThan(0.25);
    }
  });

  it('dark mode lifts every shade to a bright chalk/ice-slate', () => {
    for (const shade of shades) {
      const rgb = fractureShadeColor(shade, true);
      expect(luminance(rgb)).toBeGreaterThan(0.7);
      expect(rgb[0]).toBeGreaterThanOrEqual(0.7);
      expect(rgb[2]).toBeGreaterThan(rgb[0]);
      for (const ch of rgb) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
    }
    // Dark repairs read far brighter than light-mode vertices at the
    // same shade (the faintest 0.45 edge highlight converges, hence
    // the smaller floor there — both are computed from the formula).
    for (const shade of shades.slice(0, -1)) {
      expect(luminance(fractureShadeColor(shade, true)))
        .toBeGreaterThan(luminance(fractureShadeColor(shade, false)) + 0.4);
    }
    expect(luminance(fractureShadeColor(0.45, true)))
      .toBeGreaterThan(luminance(fractureShadeColor(0.45, false)) + 0.3);
  });

  it('matches the specified dark formula and tolerates invalid shade', () => {
    expect(fractureShadeColor(0.025, true)).toEqual([
      0.70 + (1 - 0.025) * 0.24,
      0.78 + (1 - 0.025) * 0.18,
      0.88 + (1 - 0.025) * 0.12,
    ]);
    expect(fractureShadeColor(NaN, false)).toEqual([0, 0, 0]);
    expect(luminance(fractureShadeColor(NaN, true))).toBeGreaterThan(0.7);
  });
});

describe('remoteTankVisualScale', () => {
  it('folds destroyed ease with a valid synced scale', () => {
    expect(remoteTankVisualScale(1, 1.38)).toBeCloseTo(1.38);
    expect(remoteTankVisualScale(0.5, 1.38)).toBeCloseTo(0.69);
    expect(remoteTankVisualScale(1, 1)).toBe(1);
    expect(remoteTankVisualScale(0, 1.38)).toBe(0);
  });

  it('falls back to scale 1 for missing/invalid synced scales', () => {
    expect(remoteTankVisualScale(1)).toBe(1);
    expect(remoteTankVisualScale(1, undefined)).toBe(1);
    expect(remoteTankVisualScale(1, NaN)).toBe(1);
    expect(remoteTankVisualScale(1, 0)).toBe(1);
    expect(remoteTankVisualScale(1, -2)).toBe(1);
    expect(remoteTankVisualScale(1, Infinity)).toBe(1);
  });

  it('never returns a negative or NaN scale', () => {
    expect(remoteTankVisualScale(-1, 1.38)).toBe(0);
    expect(remoteTankVisualScale(NaN, 1.38)).toBe(0);
  });
});

describe('remoteLabelHeights', () => {
  it('keeps the name strictly above the HP bar for scales 1.0..1.38', () => {
    for (let s = 1.0; s <= 1.381; s += 0.02) {
      const { hpY, nameY } = remoteLabelHeights(s);
      expect(nameY).toBeGreaterThan(hpY + HP_BAR_TRACK_HEIGHT);
      expect(nameY - (hpY + HP_BAR_TRACK_HEIGHT / 2)).toBeGreaterThan(0);
    }
  });

  it('lifts both labels with a bigger tank', () => {
    const big = remoteLabelHeights(1.38);
    const normal = remoteLabelHeights(1);
    expect(big.hpY).toBe(normal.hpY);
    expect(big.nameY).toBeGreaterThan(normal.nameY);
    expect(big.nameY - normal.nameY).toBeCloseTo(0.38 * 1.15);
  });

  it('treats invalid scales as 1', () => {
    expect(remoteLabelHeights(NaN)).toEqual(remoteLabelHeights(1));
    expect(remoteLabelHeights(0)).toEqual(remoteLabelHeights(1));
    expect(remoteLabelHeights(-3)).toEqual(remoteLabelHeights(1));
  });
});

describe('clampMinimapEdgePoint', () => {
  const S = 180;
  const R = 120;
  const c = S / 2;

  it('places in-range points linearly, unclamped', () => {
    const p = clampMinimapEdgePoint(60, -30, S, R, 8);
    expect(p.clamped).toBe(false);
    expect(p.x).toBeCloseTo(c + (60 / R) * c);
    expect(p.y).toBeCloseTo(c + (-30 / R) * c);
    expect(p.angle).toBeCloseTo(Math.atan2(-30, 60));
    const edge = clampMinimapEdgePoint(R, 0, S, R, 8);
    expect(edge.clamped).toBe(false);
    expect(Math.hypot(edge.x - c, edge.y - c)).toBeCloseTo(c);
  });

  it('clamps far players (500u and 50000u) inside the rim at the true angle', () => {
    for (const dist of [500, 50000]) {
      for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 0.7, -2.4]) {
        const rx = Math.cos(angle) * dist;
        const rz = Math.sin(angle) * dist;
        const p = clampMinimapEdgePoint(rx, rz, S, R, 8);
        expect(p.clamped).toBe(true);
        expect(p.angle).toBeCloseTo(angle);
        expect(Math.hypot(p.x - c, p.y - c)).toBeCloseTo(c - 8);
        expect(Math.hypot(p.x - c, p.y - c)).toBeLessThanOrEqual(c - 2);
        expect(Math.atan2(p.y - c, p.x - c)).toBeCloseTo(angle);
      }
    }
  });

  it('respects the minimum rim radius and handles zero/invalid offsets', () => {
    const tiny = clampMinimapEdgePoint(10000, 0, 20, R, 50);
    expect(tiny.clamped).toBe(true);
    expect(Math.hypot(tiny.x - 10, tiny.y - 10)).toBe(4);
    const zero = clampMinimapEdgePoint(0, 0, S, R, 8);
    expect(zero).toEqual({ x: c, y: c, clamped: false, angle: 0 });
    const bad = clampMinimapEdgePoint(NaN, 10, S, R, 8);
    expect(Number.isFinite(bad.x)).toBe(true);
    expect(Number.isFinite(bad.y)).toBe(true);
    const badRange = clampMinimapEdgePoint(10, 10, S, 0, 8);
    expect(badRange).toEqual({ x: c, y: c, clamped: false, angle: Math.atan2(10, 10) });
  });
});
