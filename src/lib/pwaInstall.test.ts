import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  __resetPwaInstallForTests,
  canTriggerNativeInstall,
  isIosBrowser,
  isStandalonePwa,
  shouldRegisterServiceWorker,
  triggerNativeInstall,
  type BeforeInstallPromptEvent,
} from './pwaInstall';

describe('pwaInstall', () => {
  it('detects standalone/fullscreen display modes and iOS navigator.standalone', () => {
    expect(isStandalonePwa(undefined)).toBe(false);
    expect(isStandalonePwa({ navigator: { standalone: true } } as unknown as Window)).toBe(true);
    expect(isStandalonePwa({
      navigator: {},
      matchMedia: (q: string) => ({ matches: q.includes('fullscreen') }),
    } as unknown as Window)).toBe(true);
    expect(isStandalonePwa({
      navigator: {},
      matchMedia: (q: string) => ({ matches: q.includes('standalone') }),
    } as unknown as Window)).toBe(true);
    expect(isStandalonePwa({
      navigator: {},
      matchMedia: () => ({ matches: false }),
    } as unknown as Window)).toBe(false);
  });

  it('registers SW only on real HTTPS origins, never on loopback test servers', () => {
    expect(shouldRegisterServiceWorker({ protocol: 'https:', hostname: 'tank2tank-pc5.pages.dev' })).toBe(true);
    expect(shouldRegisterServiceWorker({ protocol: 'https:', hostname: 'skyloft.tailb6874b.ts.net' })).toBe(true);
    expect(shouldRegisterServiceWorker({ protocol: 'https:', hostname: '127.0.0.1' })).toBe(false);
    expect(shouldRegisterServiceWorker({ protocol: 'https:', hostname: 'localhost' })).toBe(false);
    expect(shouldRegisterServiceWorker({ protocol: 'http:', hostname: 'tank2tank-pc5.pages.dev' })).toBe(false);
  });

  it('identifies iOS browsers cleanly', () => {
    expect(isIosBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')).toBe(true);
    expect(isIosBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) Brave/1.69')).toBe(false);
  });

  it('triggers deferred install prompt and clears on acceptance', async () => {
    __resetPwaInstallForTests(null);
    expect(canTriggerNativeInstall()).toBe(false);
    expect(await triggerNativeInstall()).toBe('unavailable');

    let prompted = false;
    const fakeEvt = {
      prompt: async () => { prompted = true; },
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    } as unknown as BeforeInstallPromptEvent;
    __resetPwaInstallForTests(fakeEvt);
    expect(canTriggerNativeInstall()).toBe(true);
    expect(await triggerNativeInstall()).toBe('accepted');
    expect(prompted).toBe(true);
    expect(canTriggerNativeInstall()).toBe(false);
    __resetPwaInstallForTests(null);
  });

  it('ships valid manifest.webmanifest with relative paths and fullscreen display', () => {
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/manifest.webmanifest'), 'utf8')) as {
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; type: string }[];
    };
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.display).toBe('fullscreen');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('./')).toBe(true);
      expect(icon.type).toBe('image/png');
    }
  });
});
