// Lightweight PWA install + fullscreen helper (Safari <16 & IPFS-safe).
// Registers ./sw.js on real HTTPS origins (skipped on 127.0.0.1/localhost
// self-signed test servers so E2E sees zero console noise) and captures
// `beforeinstallprompt` so Brave/Chrome mobile users get a 1-tap Install button.

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch { /* listener error must not break boot */ }
  }
}

/** True when already running as an installed fullscreen/standalone PWA. */
export function isStandalonePwa(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return false;
  try {
    const nav = win.navigator as Navigator & { standalone?: boolean };
    if (nav?.standalone === true) return true;
    if (typeof win.matchMedia === 'function') {
      if (win.matchMedia('(display-mode: fullscreen)').matches) return true;
      if (win.matchMedia('(display-mode: standalone)').matches) return true;
    }
  } catch { /* ignore */ }
  return false;
}

/** True on iOS / iPadOS browsers where Add to Home Screen lives under Share. */
export function isIosBrowser(ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
  return /iPhone|iPad|iPod/i.test(ua);
}

/** True when we should register `./sw.js` (real HTTPS origins, never self-signed loopback). */
export function shouldRegisterServiceWorker(loc: { protocol?: string; hostname?: string } | undefined): boolean {
  if (!loc || loc.protocol !== 'https:') return false;
  const host = loc.hostname ?? '';
  if (!host || host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]') return false;
  return true;
}

/** Bind `beforeinstallprompt` and register `./sw.js` once per page session. */
export function initPwaInstall(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  try {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e as BeforeInstallPromptEvent;
      notify();
    });
    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      notify();
    });
    if (shouldRegisterServiceWorker(window.location) && 'serviceWorker' in navigator && typeof navigator.serviceWorker?.register === 'function') {
      void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
    }
  } catch { /* never throw during app boot */ }
}

/** True when the browser captured a native install prompt ready to trigger. */
export function canTriggerNativeInstall(): boolean {
  return deferredPrompt !== null;
}

/** Trigger the native browser install dialog (Android Brave / Chrome). */
export async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const promptEvt = deferredPrompt;
  if (!promptEvt) return 'unavailable';
  try {
    await promptEvt.prompt();
    const choice = await promptEvt.userChoice;
    if (choice?.outcome === 'accepted') {
      deferredPrompt = null;
      notify();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export function subscribePwaInstall(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Clear state for unit tests only. */
export function __resetPwaInstallForTests(evt: BeforeInstallPromptEvent | null = null): void {
  deferredPrompt = evt;
  initialized = false;
  listeners.clear();
}
