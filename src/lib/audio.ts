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
/** localStorage key for the persisted ambient music mute preference. */
export const AUDIO_MUSIC_MUTE_STORAGE_KEY = 'tank2tank.musicMuted';

/** Master gain — deliberately quiet; SFX sit under the game, not over it. */
export const AUDIO_MASTER_GAIN = 0.35;
/** Ambient studio music bus gain — sits politely below combat SFX so shots
 *  and impacts always punch through cleanly. */
export const AUDIO_MUSIC_GAIN = 0.24;
/** Minimum gap between two plays of the same kind (ms). Rapid fire at
 *  weapon cadence still clicks/cooldown-throttles in GameScene, but a
 *  held touch-FIRE poll or an auto weapon can request faster than that. */
export const AUDIO_PER_KIND_THROTTLE_MS: Record<SfxKind, number> = {
  fire: 60,
  hit: 110,
  explosion: 150,
  ui: 55,
  respawn: 200,
};
/** Global floor between ANY two SFX plays (ms) — bounds node churn. */
export const AUDIO_GLOBAL_THROTTLE_MS = 25;

// Procedural ambient studio loop (112 BPM, D major / F# minor / Gmaj7 / A6):
// 8 bars × 16 sixteenth-note steps = 128 steps (~17.1 s loop).
const MUSIC_BPM = 112;
const MUSIC_STEP_SECONDS = 60 / MUSIC_BPM / 4; // 0.13393s per 16th note
const MUSIC_TOTAL_STEPS = 128;
const MUSIC_LOOKAHEAD_SECONDS = 0.22;
const MUSIC_TICK_MS = 95;

// Note frequencies (Hz) for the bright studio D-major / pentatonic-9th palette.
const N = {
  Fs1: 46.25, G1: 49.0, A1: 55.0, B1: 61.74, D2: 73.42, E2: 82.41, Fs2: 92.5, G2: 98.0, A2: 110.0, B2: 123.47,
  D3: 146.83, E3: 164.81, Fs3: 185.0, G3: 196.0, A3: 220.0, B3: 246.94, Cs4: 277.18,
  D4: 293.66, E4: 329.63, Fs4: 369.99, G4: 392.0, A4: 440.0, B4: 493.88, Cs5: 554.37,
  D5: 587.33, E5: 659.25, Fs5: 739.99, A5: 880.0,
} as const;

// 8-bar chord pads: [root, third, fifth, seventh/color]
const MUSIC_BAR_CHORDS: readonly (readonly number[])[] = [
  [N.D4, N.Fs4, N.A4, N.Cs5], // Bar 0: Dmaj7
  [N.B3, N.D4, N.Fs4, N.A4],  // Bar 1: Bm7
  [N.G3, N.B3, N.D4, N.Fs4],  // Bar 2: Gmaj7
  [N.A3, N.Cs4, N.E4, N.Fs4], // Bar 3: A6
  [N.D4, N.Fs4, N.A4, N.E5],  // Bar 4: Dmaj9
  [N.Fs3, N.A3, N.Cs4, N.E4], // Bar 5: F#m7
  [N.G3, N.B3, N.D4, N.A4],   // Bar 6: Gmaj9
  [N.A3, N.D4, N.E4, N.Cs4],  // Bar 7: A7sus4 -> A
];

// Bouncy syncopated bass roots (low & octave pop) per bar.
const MUSIC_BAR_BASS: readonly [number, number][] = [
  [N.D2, N.D3],
  [N.B1, N.B2],
  [N.G1, N.G2],
  [N.A1, N.A2],
  [N.D2, N.D3],
  [N.Fs1, N.Fs2],
  [N.G1, N.G2],
  [N.A1, N.A2],
];

// 16-step per-bar catchy marimba/kalimba lead motif (0 = rest), 8 bars.
const MUSIC_MELODY_BARS: readonly (readonly number[])[] = [
  [N.Fs5, 0, N.E5, 0, N.D5, 0, N.A4, 0, 0, N.B4, N.D5, 0, N.E5, 0, N.D5, 0],
  [N.D5, 0, N.Cs5, 0, N.B4, 0, N.Fs4, 0, 0, N.A4, N.B4, 0, N.D5, 0, N.Cs5, 0],
  [N.B4, 0, N.D5, 0, N.Fs5, 0, N.E5, 0, 0, N.D5, N.B4, 0, N.A4, 0, N.B4, 0],
  [N.Cs5, 0, N.E5, 0, N.Fs5, 0, N.E5, 0, N.D5, 0, N.Cs5, 0, N.A4, 0, 0, 0],
  [N.A5, 0, N.Fs5, 0, N.E5, 0, N.D5, 0, 0, N.E5, N.Fs5, 0, N.E5, 0, N.D5, 0],
  [N.Cs5, 0, N.E5, 0, N.Fs5, 0, N.Cs5, 0, 0, N.A4, N.Cs5, 0, N.E5, 0, N.D5, 0],
  [N.D5, 0, N.B4, 0, N.G4, 0, N.B4, 0, N.D5, 0, N.E5, 0, N.Fs5, 0, N.E5, 0],
  [N.E5, 0, N.D5, 0, N.Cs5, 0, N.B4, 0, N.A4, 0, N.B4, 0, N.Cs5, 0, N.E5, 0],
];

// Sparkle arpeggio hits on quiet off-beats (indices into the bar chord, -1 = rest).
const MUSIC_ARP_PATTERN: readonly number[] = [
  -1, 0, -1, 2, -1, 1, -1, 3, -1, 0, -1, 2, -1, 3, -1, 1,
];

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

/** Read the persisted music mute preference: true = music muted, false =
 *  explicitly unmuted, null = never set (default: music on after gesture). */
export function readPersistedMusicMuted(storage: StorageLike | null = defaultStorage()): boolean | null {
  try {
    const v = storage?.getItem(AUDIO_MUSIC_MUTE_STORAGE_KEY);
    if (v === '1') return true;
    if (v === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function persistMusicMuted(muted: boolean, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(AUDIO_MUSIC_MUTE_STORAGE_KEY, muted ? '1' : '0');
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
  return nextCooldownEndsAt > prevCooldownEndsAt + 1e-4;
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
  /** Ambient studio music mute toggle (persisted separately from SFX;
   *  master mute silences both SFX and music). */
  isMusicMuted(): boolean;
  setMusicMuted(muted: boolean): void;
  toggleMusicMuted(): boolean;
  /** True while the procedural ambient music scheduler is actively running. */
  isMusicPlaying(): boolean;
  /** True once a context exists (diagnostics / E2E surface). */
  hasContext(): boolean;
  /** True when the underlying AudioContext is running. */
  isRunning(): boolean;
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
  let musicMuted = readPersistedMusicMuted(storage) ?? false;
  let ctx: AudioContextLike | null = null;
  let master: GainLike | null = null;
  let musicBus: GainLike | null = null;
  let noiseBuffer: AudioBufferLike | null = null;
  let plays = 0;
  let lastAnyMs = -Infinity;
  const lastByKind = new Map<SfxKind, number>();
  let musicTimer: ReturnType<typeof setInterval> | null = null;
  let musicStep = 0;
  let musicNextTime = 0;
  let musicUnlocked = false;
  let visListenerAttached = false;

  const isDocHidden = (): boolean =>
    typeof document !== 'undefined' && Boolean(document.hidden);

  const ensureContext = (): AudioContextLike | null => {
    if (ctx) return ctx;
    try {
      ctx = createContext();
      if (!ctx) return null;
      master = ctx.createGain();
      master.gain.value = AUDIO_MASTER_GAIN;
      master.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = muted || musicMuted || isDocHidden() ? 0.0001 : AUDIO_MUSIC_GAIN;
      musicBus.connect(ctx.destination);
      return ctx;
    } catch {
      ctx = null;
      master = null;
      musicBus = null;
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

  const env = (g: GainLike, t: number, peak: number, decaySeconds: number, attack = 0.006) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(decaySeconds, attack + 0.005));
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

  const noise = (
    c: AudioContextLike,
    t: number,
    dur: number,
    peak: number,
    freq: number,
    type = 'lowpass',
    q = 1,
    dest: unknown = master,
  ) => {
    const buf = getNoiseBuffer(c);
    if (!buf || !dest) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (f.Q) f.Q.value = q;
    const g = c.createGain();
    env(g, t, peak, dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    // Bounded start(t, 0, dur) stops automatically without a conflicting stop().
    src.start(t, 0, dur);
  };

  const schedule = (c: AudioContextLike, kind: SfxKind) => {
    const t = c.currentTime;
    switch (kind) {
      case 'fire':
        // Crisp, punchy studio tank cannon: warm low-mid thump + sub weight
        // + tight bandpassed muzzle snap (clean on rapid fire, never harsh).
        osc(c, 'triangle', 215, 52, t, 0.14, 0.62);
        osc(c, 'sine', 128, 42, t, 0.11, 0.44);
        noise(c, t, 0.068, 0.30, 1450, 'bandpass', 1.2);
        break;
      case 'hit':
        // Metallic clang-ish: fast triangle drop + bandpassed noise.
        osc(c, 'triangle', 680, 180, t, 0.14, 0.55);
        noise(c, t, 0.1, 0.4, 1200, 'bandpass', 1.4);
        break;
      case 'explosion':
        // Big low boom: sine dive + long lowpassed noise tail.
        osc(c, 'sine', 160, 32, t, 0.55, 0.9);
        noise(c, t, 0.5, 0.8, 500, 'lowpass', 0.8);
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

  // --- Procedural catchy ambient studio soundtrack ---
  const scheduleMusicNote = (
    c: AudioContextLike,
    bus: GainLike,
    type: string,
    freq: number,
    t: number,
    dur: number,
    peak: number,
    attack = 0.008,
    filterHz?: number,
  ) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    const g = c.createGain();
    env(g, t, peak, dur, attack);
    if (filterHz) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filterHz;
      o.connect(f);
      f.connect(g);
    } else {
      o.connect(g);
    }
    g.connect(bus as unknown);
    o.start(t);
    o.stop(t + dur + 0.03);
  };

  const scheduleMusicStep = (c: AudioContextLike, bus: GainLike, stepIdx: number, t: number) => {
    const bar = Math.floor(stepIdx / 16) % MUSIC_BAR_CHORDS.length;
    const stepInBar = stepIdx % 16;
    const chord = MUSIC_BAR_CHORDS[bar];
    const [bassLow, bassHigh] = MUSIC_BAR_BASS[bar];

    // 1. Airy studio pad on each bar downbeat (soft chord shimmer).
    if (stepInBar === 0) {
      const padDur = MUSIC_STEP_SECONDS * 15.5;
      for (let i = 0; i < chord.length; i++) {
        scheduleMusicNote(c, bus, 'sine', chord[i], t, padDur, 0.048, 0.32);
      }
    }

    // 2. Bouncy syncopated warm bass groove.
    if (stepInBar === 0 || stepInBar === 6 || stepInBar === 10) {
      scheduleMusicNote(c, bus, 'triangle', bassLow, t, MUSIC_STEP_SECONDS * 2.4, 0.24, 0.008, 480);
    } else if (stepInBar === 3 || stepInBar === 8 || stepInBar === 14) {
      scheduleMusicNote(c, bus, 'triangle', bassHigh, t, MUSIC_STEP_SECONDS * 1.4, 0.14, 0.006, 620);
    }

    // 3. Catchy marimba/kalimba lead motif (fundamental sine + soft 2nd harmonic).
    const leadFreq = MUSIC_MELODY_BARS[bar][stepInBar];
    if (leadFreq > 0) {
      scheduleMusicNote(c, bus, 'sine', leadFreq, t, MUSIC_STEP_SECONDS * 2.2, 0.14, 0.005);
      scheduleMusicNote(c, bus, 'triangle', leadFreq * 2, t, MUSIC_STEP_SECONDS * 0.9, 0.028, 0.004, 2400);
    }

    // 4. Gentle sparkling off-beat arpeggio plucks.
    const arpIdx = MUSIC_ARP_PATTERN[stepInBar];
    if (arpIdx >= 0 && arpIdx < chord.length) {
      scheduleMusicNote(c, bus, 'sine', chord[arpIdx] * 2, t, MUSIC_STEP_SECONDS * 1.3, 0.042, 0.004);
    }

    // 5. Whisper-soft groove pulse (shaker on off-beats, soft woody tick on 2 & 4).
    if (stepInBar === 2 || stepInBar === 6 || stepInBar === 10 || stepInBar === 14) {
      noise(c, t, 0.032, 0.045, 5200, 'highpass', 0.9, bus);
    }
    if (stepInBar === 4 || stepInBar === 12) {
      scheduleMusicNote(c, bus, 'triangle', 1050, t, 0.028, 0.04, 0.002, 1800);
    }
  };

  const updateMusicBusGain = () => {
    if (!ctx || !musicBus) return;
    const target = !muted && !musicMuted && !isDocHidden() && musicTimer !== null
      ? AUDIO_MUSIC_GAIN
      : 0.0001;
    try {
      musicBus.gain.setValueAtTime(Math.max(0.0001, musicBus.gain.value || 0.0001), ctx.currentTime);
      musicBus.gain.linearRampToValueAtTime(target, ctx.currentTime + 0.06);
    } catch {
      musicBus.gain.value = target;
    }
  };

  const pumpMusic = () => {
    if (!ctx || !musicBus || muted || musicMuted || isDocHidden()) return;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') return;
    const now = ctx.currentTime;
    // If tab slept or clock jumped ahead, snap smoothly instead of bursting.
    if (musicNextTime < now - 0.05 || musicNextTime > now + 2) {
      musicNextTime = now + 0.05;
    }
    let scheduled = 0;
    while (musicNextTime < now + MUSIC_LOOKAHEAD_SECONDS && scheduled < 8) {
      scheduleMusicStep(ctx, musicBus, musicStep, musicNextTime);
      musicStep = (musicStep + 1) % MUSIC_TOTAL_STEPS;
      musicNextTime += MUSIC_STEP_SECONDS;
      scheduled += 1;
    }
  };

  const stopMusicScheduler = () => {
    if (musicTimer !== null) {
      clearInterval(musicTimer);
      musicTimer = null;
    }
    updateMusicBusGain();
  };

  const onVisibilityChange = () => {
    if (isDocHidden()) {
      stopMusicScheduler();
    } else if (musicUnlocked && !muted && !musicMuted) {
      startMusicScheduler();
    }
  };

  const ensureVisibilityListener = () => {
    if (visListenerAttached || typeof document === 'undefined') return;
    visListenerAttached = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
  };

  const startMusicScheduler = () => {
    if (muted || musicMuted || isDocHidden() || !musicUnlocked) {
      stopMusicScheduler();
      return;
    }
    const c = ensureContext();
    if (!c || !musicBus) return;
    ensureVisibilityListener();
    if (musicTimer === null) {
      musicNextTime = c.currentTime + 0.05;
      musicTimer = setInterval(pumpMusic, MUSIC_TICK_MS);
    }
    updateMusicBusGain();
    pumpMusic();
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
        musicUnlocked = true;
        if (muted) return;
        const c = ensureContext();
        if (c && (c.state === 'suspended' || c.state === 'interrupted')) {
          void c.resume().then(() => {
            if (!muted && !musicMuted && !isDocHidden()) startMusicScheduler();
          }).catch(() => undefined);
        }
        if (c && !musicMuted && !isDocHidden()) {
          startMusicScheduler();
        }
      } catch {
        /* noop */
      }
    },
    isMuted: () => muted,
    setMuted(next) {
      muted = next;
      persistMuted(next, storage);
      if (muted) stopMusicScheduler();
      else if (musicUnlocked && !musicMuted) startMusicScheduler();
    },
    toggleMuted() {
      muted = !muted;
      persistMuted(muted, storage);
      if (muted) stopMusicScheduler();
      else if (musicUnlocked && !musicMuted) startMusicScheduler();
      return muted;
    },
    isMusicMuted: () => musicMuted,
    setMusicMuted(next) {
      musicMuted = next;
      persistMusicMuted(next, storage);
      if (musicMuted || muted) stopMusicScheduler();
      else if (musicUnlocked) startMusicScheduler();
    },
    toggleMusicMuted() {
      musicMuted = !musicMuted;
      persistMusicMuted(musicMuted, storage);
      if (musicMuted || muted) stopMusicScheduler();
      else if (musicUnlocked) startMusicScheduler();
      return musicMuted;
    },
    isMusicPlaying: () => musicTimer !== null && !muted && !musicMuted && !isDocHidden(),
    hasContext: () => ctx !== null,
    isRunning: () => ctx !== null && ctx.state === 'running',
    playCount: () => plays,
    dispose() {
      stopMusicScheduler();
      if (visListenerAttached && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        visListenerAttached = false;
      }
      try {
        const c = ctx as (AudioContextLike & { close?: () => Promise<void> }) | null;
        void c?.close?.()?.catch?.(() => undefined);
      } catch {
        /* noop */
      }
      ctx = null;
      master = null;
      musicBus = null;
      noiseBuffer = null;
      musicUnlocked = false;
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
