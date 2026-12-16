// Optional lightweight WebAudio SFX — synthesized, zero assets, lazy-init.
//
// Design constraints (Lane 12 audio slice):
// - NOTHING is created, fetched, or scheduled until an explicit play call
//   for a non-muted, non-suppressed sound (browsers require a user gesture
//   before AudioContext may run; creating/suspending one eagerly would
//   just warn). First play creates it and resumes it; later plays reuse.
// - All sounds are oscillator/noise-buffer synthesis in-memory — no
//   network/IPFS fetch, no decodeAudioData, no files to pin.
// - Every failure mode is a silent no-op: no AudioContext (old browser /
//   unit tests), context construction throws, resume rejects, nodes fail.
//   Audio must never break gameplay, join, or FPS.
// - Per-kind throttle + a single shared "last played" stamp keep rapid
//   fire (auto weapons, held FIRE polls) from stacking nodes; a master
//   gain caps everything well below clipping.
// - Mute has three layers, in priority order: an explicit session mute
//   toggle (UI), the persisted preference (localStorage), then — as the
//   DEFAULT when nothing is persisted — reduced-volume playback only
//   after the user has interacted (the gesture that unlocked audio).
//   Persisted values: '1' = muted, '0' = explicitly unmuted.
// - No DOM/React/three imports: this module is unit-testable with a fake
//   AudioContext. The Hud derives *what to play* from its observable
//   props (hp drops, kills, notice changes) so no other lane's files
//   need touching.

export type SfxKind = 'fire' | 'hit' | 'explosion' | 'ui' | 'respawn';

/** localStorage key for the persisted mute preference. */
export const AUDIO_MUTE_STORAGE_KEY = 'tank2tank.audioMuted';

/** Master gain — deliberately quiet; SFX sit under the game, not over it. */
export const AUDIO_MASTER_GAIN = 0.35;
/** Minimum gap between two plays of the same kind (ms). Rapid fire at
 *  weapon cadence still clicks/cooldown-throttles in GameScene, but a
 *  held touch-FIRE poll or an auto weapon can request faster than that. */
export const AUDIO_PER_KIND_THROTTLE_MS: Record<SfxKind, number> = {
  fire: 90,
  hit: 120,
  explosion: 150,
  ui: 60,
  respawn: 200,
};
/** Global floor between ANY two SFX plays (ms) — bounds node churn. */
export const AUDIO_GLOBAL_THROTTLE_MS = 30;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
}
interface OscillatorLike {
  type: string;
  frequency: AudioParamLike;
  connect(node: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
}
interface GainLike {
  gain: AudioParamLike;
  connect(node: unknown): void;
}
interface BufferSourceLike {
  buffer: AudioBufferLike | null;
  connect(node: unknown): void;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}
interface BiquadFilterLike {
  type: string;
  frequency: AudioParamLike;
  Q: AudioParamLike;
  connect(node: unknown): void;
}
interface AudioBufferLike {
  duration: number;
}
interface AudioContextLike {
  state: string;
  currentTime: number;
  destination: unknown;
  sampleRate: number;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  createBiquadFilter(): BiquadFilterLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike & { getChannelData(channel: number): Float32Array };
  createBufferSource(): BufferSourceLike;
  resume(): Promise<void>;
}

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // storage can throw (private mode / sandboxed iframe)
  }
};

/** Read the persisted mute preference: true = muted, false = explicitly
 *  unmuted, null = never set (default: sound on after a gesture). */
export function readPersistedMuted(storage: StorageLike | null = defaultStorage()): boolean | null {
  try {
    const v = storage?.getItem(AUDIO_MUTE_STORAGE_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function persistMuted(muted: boolean, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(AUDIO_MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    /* private mode — the session toggle still works */
  }
}

/** Pure decision for the HUD hook: given the previous hp/alive snapshot
 *  and the new one, which SFX (if any) should fire? Death (hp hits 0 or
 *  alive flips false) dominates everything; a respawn (dead -> alive at
 *  full-ish hp) gets its own cue; any hp drop is a hit. Recovery and
 *  no-change are silent. */
export function sfxKindForHudTransition(
  prev: { hp: number; alive: boolean },
  next: { hp: number; alive: boolean },
): SfxKind | null {
  if (!Number.isFinite(next.hp) || !Number.isFinite(prev.hp)) return null;
  if (next.hp <= 0 || (prev.alive && !next.alive)) return 'explosion';
  if (!prev.alive && next.alive) return 'respawn';
  if (next.hp < prev.hp) return 'hit';
  return null;
}

/** Pure decision for the fire SFX: GameScene stamps `cooldownEndsAtSeconds`
 *  monotonically (`nowSeconds() + FIRE_COOLDOWN`) and never resets it to 0
 *  between shots. Any finite advance (`next > prev`) means a new shot fired —
 *  checking `prev === 0` only fired once (e.g. first shot in the sandbox). */
export function shouldPlayFireSfx(
  prevCooldownEndsAt: number,
  nextCooldownEndsAt: number,
): boolean {
  if (!Number.isFinite(nextCooldownEndsAt) || nextCooldownEndsAt <= 0) return false;
  if (!Number.isFinite(prevCooldownEndsAt) || prevCooldownEndsAt <= 0) return true;
  return nextCooldownEndsAt > prevCooldownEndsAt;
}

/** Test seam + browser compat: the AudioContext constructor (webkit
 *  prefix for older Safari). Returns null when unavailable. */
export function resolveAudioContextCtor(
  globalObj: { AudioContext?: unknown; webkitAudioContext?: unknown } = typeof globalThis !== 'undefined' ? (globalThis as never) : {},
): (new () => AudioContextLike) | null {
  const ctor = (globalObj.AudioContext ?? globalObj.webkitAudioContext) as
    | (new () => AudioContextLike)
    | undefined;
  return typeof ctor === 'function' ? ctor : null;
}

export interface AudioEngineOptions {
  /** Override context factory (unit tests inject a fake). */
  createContext?: () => AudioContextLike | null;
  /** Injectable clock for throttle tests (defaults to performance.now). */
  nowMs?: () => number;
  storage?: StorageLike | null;
}

export interface AudioEngine {
  /** Play a one-shot SFX. Silent no-op when muted, throttled,
   *  unavailable, or the context refuses. Never throws. */
  play(kind: SfxKind): void;
  /** Create (if needed) + resume the context without scheduling a
   *  sound — call from pointer/key handlers so the first real shot
   *  after the gesture is not lost to the suspended state. */
  unlock(): void;
  isMuted(): boolean;
  setMuted(muted: boolean): void;
  /** Toggle and return the new state. Does NOT play a confirmation cue
   *  when muting (that would be absurd); unmuting plays a soft ui cue
   *  so the user hears the toggle land. Handled by callers via play(). */
  toggleMuted(): boolean;
  /** True once a context exists (diagnostics / E2E surface). */
  hasContext(): boolean;
  /** Number of SFX actually scheduled (diagnostics / E2E / tests). */
  playCount(): number;
  /** Release the context (pagehide/unmount). Next play re-creates. */
  dispose(): void;
}

export function createAudioEngine(options: AudioEngineOptions = {}): AudioEngine {
  const createContext = options.createContext ?? (() => {
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      return new Ctor();
    } catch {
      return null;
    }
  });
  const nowMs = options.nowMs ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const storage = options.storage !== undefined ? options.storage : defaultStorage();

  let muted = readPersistedMuted(storage) ?? false;
  let ctx: AudioContextLike | null = null;
  let master: GainLike | null = null;
  let noiseBuffer: AudioBufferLike | null = null;
  let plays = 0;
  let lastAnyMs = -Infinity;
  const lastByKind = new Map<SfxKind, number>();

  const ensureContext = (): AudioContextLike | null => {
    if (ctx) return ctx;
    try {
      ctx = createContext();
      if (!ctx) return null;
      master = ctx.createGain();
      master.gain.value = AUDIO_MASTER_GAIN;
      master.connect(ctx.destination);
      return ctx;
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  };

  const getNoiseBuffer = (c: AudioContextLike): AudioBufferLike | null => {
    if (noiseBuffer) return noiseBuffer;
    try {
      const len = Math.max(1, Math.floor(c.sampleRate * 0.5));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      // Deterministic-ish white noise with a simple LCG (no Math.random
      // dependency in tests; audibly identical for a 0.5s crash tail).
      let seed = 22222;
      for (let i = 0; i < data.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        data[i] = (seed / 0x40000000) - 1;
      }
      noiseBuffer = buf;
      return buf;
    } catch {
      return null;
    }
  };

  const env = (g: GainLike, t: number, peak: number, decaySeconds: number) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decaySeconds);
  };

  const osc = (c: AudioContextLike, type: string, freqStart: number, freqEnd: number, t: number, dur: number, peak: number) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freqStart, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 1), t + dur);
    const g = c.createGain();
    env(g, t, peak, dur);
    o.connect(g);
    g.connect(master as unknown);
    o.start(t);
    o.stop(t + dur + 0.02);
  };

  const noise = (c: AudioContextLike, t: number, dur: number, peak: number, freq: number, type = 'lowpass') => {
    const buf = getNoiseBuffer(c);
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = c.createGain();
    env(g, t, peak, dur);
    src.connect(f);
    f.connect(g);
    g.connect(master as unknown);
    src.start(t, 0, dur);
    src.stop(t + dur + 0.02);
  };

  const schedule = (c: AudioContextLike, kind: SfxKind) => {
    const t = c.currentTime;
    switch (kind) {
      case 'fire':
        // Short punchy thump: pitch-dropping square + noise snap.
        osc(c, 'square', 220, 55, t, 0.12, 0.5);
        noise(c, t, 0.08, 0.35, 3000, 'highpass');
        break;
      case 'hit':
        // Metallic clang-ish: fast triangle drop + bandpassed noise.
        osc(c, 'triangle', 680, 180, t, 0.14, 0.55);
        noise(c, t, 0.1, 0.4, 1200, 'bandpass');
        break;
      case 'explosion':
        // Big low boom: sine dive + long lowpassed noise tail.
        osc(c, 'sine', 160, 32, t, 0.55, 0.9);
        noise(c, t, 0.5, 0.8, 500, 'lowpass');
        break;
      case 'ui':
        // Tiny click/blip for the mute toggle landing.
        osc(c, 'sine', 880, 660, t, 0.06, 0.3);
        break;
      case 'respawn':
        // Rising two-note affirmation as the tank reappears.
        osc(c, 'sine', 440, 440, t, 0.09, 0.35);
        osc(c, 'sine', 660, 880, t + 0.09, 0.14, 0.35);
        break;
    }
  };

  return {
    play(kind) {
      try {
        if (muted) return;
        const now = nowMs();
        if (!Number.isFinite(now)) return;
        if (now - lastAnyMs < AUDIO_GLOBAL_THROTTLE_MS) return;
        const lastKind = lastByKind.get(kind);
        if (lastKind !== undefined && now - lastKind < AUDIO_PER_KIND_THROTTLE_MS[kind]) return;
        const c = ensureContext();
        if (!c || !master) return;
        if (c.state === 'suspended' || c.state === 'interrupted') {
          // Kick resume and still schedule: currentTime is frozen while
          // suspended, so the cue plays ~immediately on resume instead
          // of bursting (throttles above bound how many can queue).
          void c.resume().catch(() => undefined);
        }
        schedule(c, kind);
        lastAnyMs = now;
        lastByKind.set(kind, now);
        plays += 1;
      } catch {
        /* audio is decorative — never let it break the game */
      }
    },
    unlock() {
      try {
        if (muted) return;
        const c = ensureContext();
        if (c && (c.state === 'suspended' || c.state === 'interrupted')) {
          void c.resume().catch(() => undefined);
        }
      } catch {
        /* noop */
      }
    },
    isMuted: () => muted,
    setMuted(next) {
      muted = next;
      persistMuted(next, storage);
    },
    toggleMuted() {
      muted = !muted;
      persistMuted(muted, storage);
      return muted;
    },
    hasContext: () => ctx !== null,
    playCount: () => plays,
    dispose() {
      try {
        const c = ctx as (AudioContextLike & { close?: () => Promise<void> }) | null;
        void c?.close?.()?.catch?.(() => undefined);
      } catch {
        /* noop */
      }
      ctx = null;
      master = null;
      noiseBuffer = null;
    },
  };
}

/** Process-wide engine the UI uses. Lazy: module load creates only the
 *  (cheap, context-free) engine shell — no AudioContext until play(). */
let sharedEngine: AudioEngine | null = null;
export function sharedAudioEngine(): AudioEngine {
  if (!sharedEngine) sharedEngine = createAudioEngine();
  return sharedEngine;
}
