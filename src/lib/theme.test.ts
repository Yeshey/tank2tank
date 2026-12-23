import { describe, expect, it } from 'vitest';
import {
  HUD_PILL_BACKGROUND_COLOR,
  HUD_PILL_TEXT_COLOR,
  MINIMAP_BACKGROUND_COLOR,
  SCENE_CLEAR_COLOR,
} from '../constants';
import { DARK_MODE_STORAGE_KEY, getHudTheme, loadDarkMode, saveDarkMode } from './theme';

describe('theme preference & HUD palette', () => {
  it('light theme returns exact constants.ts tokens and dark theme swaps to dark studio palette', () => {
    const light = getHudTheme(false);
    const dark = getHudTheme(true);
    expect(light.pillBackground).toBe(HUD_PILL_BACKGROUND_COLOR);
    expect(light.pillText).toBe(HUD_PILL_TEXT_COLOR);
    expect(light.minimapBackground).toBe(MINIMAP_BACKGROUND_COLOR);
    expect(light.canvasBackground).toBe(SCENE_CLEAR_COLOR);
    expect(dark.pillBackground).not.toBe(light.pillBackground);
    expect(dark.pillText).not.toBe(light.pillText);
    expect(dark.canvasBackground).not.toBe(light.canvasBackground);
    expect(dark.minimapBackground).not.toBe(light.minimapBackground);
  });

  it('loadDarkMode / saveDarkMode round-trip safely and default false without storage', () => {
    expect(loadDarkMode()).toBe(false);
    const store = new Map<string, string>();
    const prevWin = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => { store.set(k, v); },
        },
      },
    });
    try {
      expect(loadDarkMode()).toBe(false);
      saveDarkMode(true);
      expect(store.get(DARK_MODE_STORAGE_KEY)).toBe('1');
      expect(loadDarkMode()).toBe(true);
      saveDarkMode(false);
      expect(store.get(DARK_MODE_STORAGE_KEY)).toBe('0');
      expect(loadDarkMode()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWin });
    }
  });
});
