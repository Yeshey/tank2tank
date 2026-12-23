// Persisted Dark Mode preference + HUD/UI theme palette tokens.
// Light mode mirrors the exact src/constants.ts tokens so visual parity
// and constants.test.ts color guards remain 100% intact.
// Safari <16 safe: no Object.fromEntries / Object.hasOwn / String.replaceAll.
import {
  HUD_HINT_BACKGROUND_COLOR,
  HUD_HINT_TEXT_COLOR,
  HUD_HP_TRACK_COLOR,
  HUD_PILL_BACKGROUND_COLOR,
  HUD_PILL_BORDER_COLOR,
  HUD_PILL_BOX_SHADOW,
  HUD_PILL_TEXT_COLOR,
  HUD_RELOAD_TRACK_COLOR,
  MINIMAP_BACKGROUND_COLOR,
  MINIMAP_BLIP_STROKE_COLOR,
  MINIMAP_BORDER_COLOR,
  MINIMAP_BOX_SHADOW,
  MINIMAP_DEAD_BLIP_COLOR,
  MINIMAP_HEADING_COLOR,
  MINIMAP_PLAYER_DOT_COLOR,
  MINIMAP_RING_COLOR,
  MINIMAP_WALL_DOT_COLOR,
  SCENE_CLEAR_COLOR,
} from '../constants';

export const DARK_MODE_STORAGE_KEY = 'tank2tank:darkMode';

export function loadDarkMode(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(DARK_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveDarkMode(dark: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(DARK_MODE_STORAGE_KEY, dark ? '1' : '0');
  } catch {
    // Ignore private-browsing / quota storage errors.
  }
}

export interface HudThemePalette {
  pageBackground: string;
  canvasBackground: string;
  frameShadow: string;
  pillBackground: string;
  pillBorder: string;
  pillShadow: string;
  pillText: string;
  hpTrack: string;
  reloadTrack: string;
  hintBackground: string;
  hintText: string;
  modalBackground: string;
  backdropBackground: string;
  activeTabBackground: string;
  minimapBackground: string;
  minimapBorder: string;
  minimapShadow: string;
  minimapRing: string;
  minimapWall: string;
  minimapHeading: string;
  minimapPlayerDot: string;
  minimapBlipStroke: string;
  minimapDeadBlip: string;
}

const LIGHT_THEME: HudThemePalette = {
  pageBackground: '#e5ebf1',
  canvasBackground: SCENE_CLEAR_COLOR,
  frameShadow: '0 0 25px #344c651a',
  pillBackground: HUD_PILL_BACKGROUND_COLOR,
  pillBorder: HUD_PILL_BORDER_COLOR,
  pillShadow: HUD_PILL_BOX_SHADOW,
  pillText: HUD_PILL_TEXT_COLOR,
  hpTrack: HUD_HP_TRACK_COLOR,
  reloadTrack: HUD_RELOAD_TRACK_COLOR,
  hintBackground: HUD_HINT_BACKGROUND_COLOR,
  hintText: HUD_HINT_TEXT_COLOR,
  modalBackground: 'rgba(255,255,255,0.92)',
  backdropBackground: 'rgba(30,38,50,0.35)',
  activeTabBackground: 'white',
  minimapBackground: MINIMAP_BACKGROUND_COLOR,
  minimapBorder: MINIMAP_BORDER_COLOR,
  minimapShadow: MINIMAP_BOX_SHADOW,
  minimapRing: MINIMAP_RING_COLOR,
  minimapWall: MINIMAP_WALL_DOT_COLOR,
  minimapHeading: MINIMAP_HEADING_COLOR,
  minimapPlayerDot: MINIMAP_PLAYER_DOT_COLOR,
  minimapBlipStroke: MINIMAP_BLIP_STROKE_COLOR,
  minimapDeadBlip: MINIMAP_DEAD_BLIP_COLOR,
};

const DARK_THEME: HudThemePalette = {
  pageBackground: '#0e1219',
  canvasBackground: '#141821',
  frameShadow: '0 0 28px rgba(0, 0, 0, 0.55)',
  pillBackground: 'rgba(20, 25, 34, 0.84)',
  pillBorder: 'rgba(130, 150, 180, 0.26)',
  pillShadow: '0 4px 18px rgba(0, 0, 0, 0.45)',
  pillText: '#e6edf7',
  hpTrack: 'rgba(255, 255, 255, 0.14)',
  reloadTrack: 'rgba(255, 255, 255, 0.12)',
  hintBackground: 'rgba(20, 25, 34, 0.72)',
  hintText: '#9aa8bd',
  modalBackground: 'rgba(18, 23, 32, 0.94)',
  backdropBackground: 'rgba(5, 8, 14, 0.58)',
  activeTabBackground: 'rgba(48, 60, 78, 0.96)',
  minimapBackground: 'rgba(16, 21, 29, 0.88)',
  minimapBorder: 'rgba(130, 150, 180, 0.28)',
  minimapShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
  minimapRing: 'rgba(148, 168, 198, 0.22)',
  minimapWall: 'rgba(148, 168, 198, 0.65)',
  minimapHeading: 'rgba(120, 190, 255, 0.35)',
  minimapPlayerDot: '#4aa8ff',
  minimapBlipStroke: '#10151d',
  minimapDeadBlip: '#64748b',
};

export function getHudTheme(dark: boolean): HudThemePalette {
  return dark ? DARK_THEME : LIGHT_THEME;
}
