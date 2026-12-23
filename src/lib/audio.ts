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

export type SfxKind =
  | 'fire'
  | 'remoteFire'
  | 'hit'
  | 'explosion'
  | 'ui'
  | 'respawn'
  | 'wallHit'
  | 'ricochet'
  | 'polygonHit'
  | 'polygonBreak'
  | 'wallBumpSoft'
  | 'wallSlamHard'
  | 'ramTank'
  | 'ramPolygon'
  | 'shieldHit'
  | 'shieldShatter'
  | 'overdrive';

export interface SfxPlayOptions {
  /** World-space distance from local listener (omitted = local / full volume). */
  distance?: number;
  /** Max audible range for distance attenuation (default 58 world units). */
  maxRange?: number;
  /** Stereo pan in [-1, 1] (-1 = left, +1 = right). */
  pan?: number;
  /** Impact/event intensity multiplier (default 1, clamped 0.15..1.6). */
  intensity?: number;
  /** Pitch multiplier (default 1, e.g. higher for small polygons, deeper for bosses). */
  pitch?: number;
}

export interface TrackAudioState {
  /** Local tank ground speed (u/s); 0 when stationary or dead. */
  localSpeed: number;
  /** True while local tank is off the ground (silences ground roll). */
  localAirborne: boolean;
  /** True while Spacebar handbrake locks the wheels. */
  localWheelsLocked?: boolean;
  /** Tire/track drift or handbrake skid intensity in [0, 1]. */
  localSkid: number;
  /** Tank scale (bigger higher-level tanks sound slightly deeper). */
  localScale?: number;
  /** Combined nearby remote/AI tank track audibility in [0, 1]. */
  remoteLevel: number;
  /** Representative speed (u/s) of nearby moving remote/AI tanks. */
  remoteSpeed: number;
  /** Weighted stereo pan [-1, 1] for nearby remote/AI tanks. */
  remotePan: number;
}

/** localStorage key for the persisted mute preference. */
export const AUDIO_MUTE_STORAGE_KEY = 'tank2tank.audioMuted';
/** localStorage key for the persisted ambient music mute preference. */
export const AUDIO_MUSIC_MUTE_STORAGE_KEY = 'tank2tank.musicMuted';

/** Master gain — crisp and punchy without clipping. */
export const AUDIO_MASTER_GAIN = 0.40;
/** Ambient studio music bus gain — sits politely below combat SFX so shots,
 *  impacts, and tracks always punch through cleanly. */
export const AUDIO_MUSIC_GAIN = 0.22;
/** Default max hearing radius for spatialized world SFX (world units). */
export const AUDIO_SPATIAL_MAX_RANGE = 58;
/** Minimum gap between two plays of the same kind (ms). */
export const AUDIO_PER_KIND_THROTTLE_MS: Record<SfxKind, number> = {
  fire: 55,
  remoteFire: 55,
  hit: 85,
  explosion: 140,
  ui: 50,
  respawn: 200,
  wallHit: 45,
  ricochet: 45,
  polygonHit: 45,
  polygonBreak: 65,
  wallBumpSoft: 130,
  wallSlamHard: 180,
  ramTank: 120,
  ramPolygon: 90,
  shieldHit: 75,
  shieldShatter: 180,
  overdrive: 350,
};
/** Global floor between ANY two SFX plays (ms) — bounds node churn. */
export const AUDIO_GLOBAL_THROTTLE_MS = 25;

/** Pure inverse-rolloff distance attenuation in [0, 1] for spatialized SFX.
 *  Full gain within 4u, smooth quadratic rolloff to 0 at `maxRange`. */
export function spatialGainForDistance(distance: number, maxRange = AUDIO_SPATIAL_MAX_RANGE): number {
  if (!Number.isFinite(distance) || distance < 0) return 0;
  const range = Number.isFinite(maxRange) && maxRange > 4 ? maxRange : AUDIO_SPATIAL_MAX_RANGE;
  if (distance <= 4) return 1;
  if (distance >= range) return 0;
  const t = 1 - (distance - 4) / (range - 4);
  return t * t;
}

/** Pure stereo pan helper from a world-space offset relative to the listener,
 *  projected onto the isometric camera right vector `(+cos45, -sin45)`. */
export function spatialPanFromWorldOffset(dx: number, dz: number, spread = 22): number {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return 0;
  const s = Number.isFinite(spread) && spread > 1 ? spread : 22;
  // Studio camera looks from (+1, +1, +1) toward origin -> screen right is (+0.707, -0.707) in XZ.
  const right = (dx - dz) * Math.SQRT1_2;
  return Math.max(-0.85, Math.min(0.85, right / s));
}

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
  loop?: boolean;
  playbackRate?: AudioParamLike;
  connect(node: unknown): void;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}
interface StereoPannerLike {
  pan: AudioParamLike;
  connect(node: unknown): void;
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
  createStereoPanner?(): StereoPannerLike;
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
  /** Play a one-shot SFX (optionally spatialized with distance/pan/intensity/pitch).
   *  Silent no-op when muted, throttled, out of range, unavailable, or the context
   *  refuses. Never throws. */
  play(kind: SfxKind, opts?: SfxPlayOptions): void;
  /** Update continuous rolling tank tracks (local + nearby remote/AI tanks)
   *  and handbrake/drift skid sounds. Zero-allocation hot path; never creates
   *  an AudioContext on its own. */
  updateTracks(state: TrackAudioState): void;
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
  let trackNoiseBuffer: AudioBufferLike | null = null;
  let plays = 0;
  let pitchCounter = 0;
  let lastAnyMs = -Infinity;
  const lastByKind = new Map<SfxKind, number>();
  let musicTimer: ReturnType<typeof setInterval> | null = null;
  let musicStep = 0;
  let musicNextTime = 0;
  let musicUnlocked = false;
  let visListenerAttached = false;

  // Continuous zero-GC track rolling + drift/handbrake skid synth graph.
  interface TrackRig {
    localNoise: BufferSourceLike;
    localRollFilter: BiquadFilterLike;
    localRollGain: GainLike;
    localTreadFilter: BiquadFilterLike;
    localTreadGain: GainLike;
    localHumOsc: OscillatorLike;
    localHumFilter: BiquadFilterLike;
    localHumGain: GainLike;
    localSkidFilter: BiquadFilterLike;
    localSkidGain: GainLike;
    remoteNoise: BufferSourceLike;
    remoteRollFilter: BiquadFilterLike;
    remoteRollGain: GainLike;
    remoteHumOsc: OscillatorLike;
    remoteHumGain: GainLike;
    remotePanner: StereoPannerLike | null;
  }
  let trackRig: TrackRig | null = null;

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
      const len = Math.max(1, Math.floor(c.sampleRate * 0.65));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      // Deterministic white noise via LCG (no Math.random dependency in tests).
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

  const getTrackNoiseBuffer = (c: AudioContextLike): AudioBufferLike | null => {
    if (trackNoiseBuffer) return trackNoiseBuffer;
    try {
      const len = Math.max(16, Math.floor(c.sampleRate * 1.6));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      // Sculpted pink-ish rolling rumble + subtle rhythmic rubber-tread texture
      // (seamless loopable buffer, zero click at wrap).
      let seed = 918273;
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < data.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const white = (seed / 0x40000000) - 1;
        b0 = 0.997 * b0 + white * 0.045;
        b1 = 0.985 * b1 + white * 0.075;
        b2 = 0.950 * b2 + white * 0.12;
        // Subtle periodic rubber tread-lug pulse (28 lugs per loop -> scales cleanly with playbackRate).
        const lugPhase = (i / data.length) * 28 * Math.PI * 2;
        const lugMod = 0.72 + 0.28 * Math.pow(0.5 + 0.5 * Math.sin(lugPhase), 2);
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.14) * lugMod));
      }
      trackNoiseBuffer = buf;
      return buf;
    } catch {
      return null;
    }
  };

  const silenceTrackRig = () => {
    if (!trackRig || !ctx) return;
    const t = ctx.currentTime;
    try {
      trackRig.localRollGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      trackRig.localTreadGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      trackRig.localHumGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      trackRig.localSkidGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      trackRig.remoteRollGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
      trackRig.remoteHumGain.gain.linearRampToValueAtTime(0.0001, t + 0.05);
    } catch {
      trackRig.localRollGain.gain.value = 0.0001;
      trackRig.localTreadGain.gain.value = 0.0001;
      trackRig.localHumGain.gain.value = 0.0001;
      trackRig.localSkidGain.gain.value = 0.0001;
      trackRig.remoteRollGain.gain.value = 0.0001;
      trackRig.remoteHumGain.gain.value = 0.0001;
    }
  };

  const disposeTrackRig = () => {
    if (!trackRig) return;
    try { trackRig.localNoise.stop(); } catch { /* noop */ }
    try { trackRig.localHumOsc.stop(); } catch { /* noop */ }
    try { trackRig.remoteNoise.stop(); } catch { /* noop */ }
    try { trackRig.remoteHumOsc.stop(); } catch { /* noop */ }
    trackRig = null;
  };

  const ensureTrackRig = (c: AudioContextLike): TrackRig | null => {
    if (trackRig) return trackRig;
    if (!master) return null;
    const buf = getTrackNoiseBuffer(c);
    if (!buf) return null;
    try {
      const t = c.currentTime;
      // Local tank rolling track + tread-lug clatter + subtle chassis drive hum + handbrake skid.
      const localNoise = c.createBufferSource();
      localNoise.buffer = buf;
      localNoise.loop = true;

      const localRollFilter = c.createBiquadFilter();
      localRollFilter.type = 'bandpass';
      localRollFilter.frequency.value = 180;
      if (localRollFilter.Q) localRollFilter.Q.value = 0.9;
      const localRollGain = c.createGain();
      localRollGain.gain.value = 0.0001;
      localNoise.connect(localRollFilter);
      localRollFilter.connect(localRollGain);
      localRollGain.connect(master as unknown);

      const localTreadFilter = c.createBiquadFilter();
      localTreadFilter.type = 'bandpass';
      localTreadFilter.frequency.value = 740;
      if (localTreadFilter.Q) localTreadFilter.Q.value = 1.6;
      const localTreadGain = c.createGain();
      localTreadGain.gain.value = 0.0001;
      localNoise.connect(localTreadFilter);
      localTreadFilter.connect(localTreadGain);
      localTreadGain.connect(master as unknown);

      const localSkidFilter = c.createBiquadFilter();
      localSkidFilter.type = 'bandpass';
      localSkidFilter.frequency.value = 1850;
      if (localSkidFilter.Q) localSkidFilter.Q.value = 2.6;
      const localSkidGain = c.createGain();
      localSkidGain.gain.value = 0.0001;
      localNoise.connect(localSkidFilter);
      localSkidFilter.connect(localSkidGain);
      localSkidGain.connect(master as unknown);

      const localHumOsc = c.createOscillator();
      localHumOsc.type = 'triangle';
      localHumOsc.frequency.value = 44;
      const localHumFilter = c.createBiquadFilter();
      localHumFilter.type = 'lowpass';
      localHumFilter.frequency.value = 150;
      const localHumGain = c.createGain();
      localHumGain.gain.value = 0.0001;
      localHumOsc.connect(localHumFilter);
      localHumFilter.connect(localHumGain);
      localHumGain.connect(master as unknown);

      // Remote / nearby AI tank rolling tracks (stereo-panned + warm distant filter).
      const remoteNoise = c.createBufferSource();
      remoteNoise.buffer = buf;
      remoteNoise.loop = true;
      const remoteRollFilter = c.createBiquadFilter();
      remoteRollFilter.type = 'lowpass';
      remoteRollFilter.frequency.value = 380;
      if (remoteRollFilter.Q) remoteRollFilter.Q.value = 0.8;
      const remoteRollGain = c.createGain();
      remoteRollGain.gain.value = 0.0001;

      const remoteHumOsc = c.createOscillator();
      remoteHumOsc.type = 'sine';
      remoteHumOsc.frequency.value = 54;
      const remoteHumGain = c.createGain();
      remoteHumGain.gain.value = 0.0001;

      const remotePanner = typeof c.createStereoPanner === 'function' ? c.createStereoPanner() : null;
      const remoteDest: unknown = remotePanner ?? master;
      if (remotePanner) {
        remotePanner.pan.value = 0;
        remotePanner.connect(master as unknown);
      }
      remoteNoise.connect(remoteRollFilter);
      remoteRollFilter.connect(remoteRollGain);
      remoteRollGain.connect(remoteDest);
      remoteHumOsc.connect(remoteHumGain);
      remoteHumGain.connect(remoteDest);

      localNoise.start(t);
      localHumOsc.start(t);
      remoteNoise.start(t);
      remoteHumOsc.start(t);

      trackRig = {
        localNoise, localRollFilter, localRollGain,
        localTreadFilter, localTreadGain,
        localHumOsc, localHumFilter, localHumGain,
        localSkidFilter, localSkidGain,
        remoteNoise, remoteRollFilter, remoteRollGain,
        remoteHumOsc, remoteHumGain, remotePanner,
      };
      return trackRig;
    } catch {
      return null;
    }
  };

  const env = (g: GainLike, t: number, peak: number, decaySeconds: number, attack = 0.005) => {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(decaySeconds, attack + 0.005));
  };

  const osc = (
    c: AudioContextLike,
    type: string,
    freqStart: number,
    freqEnd: number,
    t: number,
    dur: number,
    peak: number,
    dest: unknown = master,
    attack = 0.004,
  ) => {
    if (!dest) return;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(15, freqStart), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(15, freqEnd), t + dur);
    const g = c.createGain();
    env(g, t, peak, dur, attack);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.025);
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
    freqEnd?: number,
    attack = 0.004,
  ) => {
    const buf = getNoiseBuffer(c);
    if (!buf || !dest) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(Math.max(40, freq), t);
    if (freqEnd !== undefined) {
      f.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur);
    }
    if (f.Q) f.Q.value = q;
    const g = c.createGain();
    env(g, t, peak, dur, attack);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    // Bounded start(t, 0, dur) stops automatically without a conflicting stop().
    src.start(t, 0, Math.min(dur, buf.duration));
  };

  const makeOutBus = (c: AudioContextLike, gainScale: number, pan: number, distance?: number): unknown => {
    if (!master) return null;
    const needsBus = Math.abs(gainScale - 1) > 0.01 || Math.abs(pan) > 0.02 || (distance !== undefined && distance > 8);
    if (!needsBus) return master;
    const bus = c.createGain();
    bus.gain.value = Math.max(0.0001, Math.min(1.8, gainScale));
    let tail: { connect(n: unknown): void } = bus;
    // Distance air absorption: far sounds gently lose brittle high frequencies.
    if (distance !== undefined && distance > 8) {
      const lpf = c.createBiquadFilter();
      lpf.type = 'lowpass';
      const frac = Math.min(1, (distance - 8) / 48);
      lpf.frequency.value = Math.max(650, 7200 * Math.pow(0.11, frac));
      tail.connect(lpf);
      tail = lpf;
    }
    if (Math.abs(pan) > 0.02 && typeof c.createStereoPanner === 'function') {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      tail.connect(p);
      tail = p;
    }
    tail.connect(master as unknown);
    return bus;
  };

  const schedule = (c: AudioContextLike, kind: SfxKind, opts?: SfxPlayOptions) => {
    const t = c.currentTime;
    const distGain = opts?.distance !== undefined
      ? spatialGainForDistance(opts.distance, opts.maxRange)
      : 1;
    const intensity = opts?.intensity !== undefined && Number.isFinite(opts.intensity)
      ? Math.max(0.15, Math.min(1.6, opts.intensity))
      : 1;
    const rawPitch = opts?.pitch !== undefined && Number.isFinite(opts.pitch)
      ? Math.max(0.55, Math.min(1.8, opts.pitch))
      : 1;
    // Subtle deterministic pitch micro-variation (±3.5%) keeps repeated impacts organic.
    const micro = 1 + (((pitchCounter++ * 37) % 7) - 3) * 0.011;
    const p = rawPitch * micro;
    const pan = opts?.pan !== undefined && Number.isFinite(opts.pan) ? opts.pan : 0;
    const dest = makeOutBus(c, distGain * intensity, pan, opts?.distance);
    if (!dest) return;

    switch (kind) {
      case 'fire':
        // Tactile miniature precision cannon: mechanical breech click + sub punch
        // + hollow chamber thump + sweeping muzzle air blast.
        osc(c, 'sine', 155 * p, 36 * p, t, 0.15, 0.62, dest, 0.002);
        osc(c, 'triangle', 265 * p, 62 * p, t, 0.12, 0.44, dest, 0.002);
        osc(c, 'square', 1150 * p, 420 * p, t, 0.022, 0.14, dest, 0.001);
        noise(c, t, 0.095, 0.42, 1950 * p, 'bandpass', 1.1, dest, 380 * p, 0.002);
        break;
      case 'remoteFire':
        // Distant/other tank cannon: fuller body thump, softer transient.
        osc(c, 'sine', 142 * p, 38 * p, t, 0.14, 0.52, dest, 0.003);
        osc(c, 'triangle', 225 * p, 58 * p, t, 0.11, 0.36, dest, 0.003);
        noise(c, t, 0.085, 0.34, 1450 * p, 'bandpass', 1.0, dest, 320 * p, 0.003);
        break;
      case 'wallHit':
        // Studio ceramic/concrete block thwack: dry knock + brief dust crunch.
        osc(c, 'triangle', 210 * p, 68 * p, t, 0.085, 0.46, dest, 0.002);
        osc(c, 'sine', 120 * p, 48 * p, t, 0.075, 0.34, dest, 0.002);
        noise(c, t, 0.08, 0.36, 1750 * p, 'bandpass', 1.5, dest, 540 * p, 0.002);
        break;
      case 'ricochet':
        // Crisp steel ricochet ping + spark snap.
        osc(c, 'sine', 1950 * p, 980 * p, t, 0.14, 0.28, dest, 0.002);
        osc(c, 'triangle', 2850 * p, 1420 * p, t, 0.09, 0.14, dest, 0.002);
        noise(c, t, 0.045, 0.22, 3400, 'highpass', 1.2, dest, 1600, 0.001);
        break;
      case 'hit':
        // Heavy armor shell impact: punchy low body thud + metallic dual clang + crack.
        osc(c, 'sine', 125 * p, 42 * p, t, 0.14, 0.56, dest, 0.002);
        osc(c, 'triangle', 540 * p, 195 * p, t, 0.13, 0.42, dest, 0.002);
        osc(c, 'sine', 835 * p, 330 * p, t, 0.11, 0.24, dest, 0.002);
        noise(c, t, 0.095, 0.40, 2100 * p, 'bandpass', 1.6, dest, 680 * p, 0.002);
        break;
      case 'polygonHit':
        // Crisp minimalist geometric block knock (clean ceramic/wood mallet feel).
        osc(c, 'triangle', 520 * p, 240 * p, t, 0.075, 0.38, dest, 0.002);
        osc(c, 'sine', 780 * p, 560 * p, t, 0.055, 0.24, dest, 0.001);
        noise(c, t, 0.042, 0.22, 2300 * p, 'bandpass', 1.8, dest, 900 * p, 0.001);
        break;
      case 'polygonBreak':
        // Satisfying hollow geometric pop + crisp crystalline crumble.
        osc(c, 'sine', 340 * p, 92 * p, t, 0.16, 0.46, dest, 0.002);
        osc(c, 'triangle', 680 * p, 390 * p, t, 0.09, 0.30, dest, 0.002);
        osc(c, 'sine', 1120 * p, 740 * p, t + 0.025, 0.08, 0.22, dest, 0.002);
        noise(c, t, 0.14, 0.34, 2800 * p, 'bandpass', 1.3, dest, 800 * p, 0.002);
        break;
      case 'wallBumpSoft':
        // Muted rubber-bumper & hull tap against a smooth studio wall.
        osc(c, 'sine', 118 * p, 46 * p, t, 0.085, 0.34, dest, 0.003);
        noise(c, t, 0.065, 0.22, 420 * p, 'lowpass', 0.9, dest, 180 * p, 0.003);
        break;
      case 'wallSlamHard':
        // Heavy full-speed wall slam: deep chassis shock + concrete crunch + suspension rattle.
        osc(c, 'sine', 138 * p, 28 * p, t, 0.28, 0.82, dest, 0.002);
        osc(c, 'triangle', 290 * p, 72 * p, t, 0.19, 0.48, dest, 0.002);
        osc(c, 'sawtooth', 420 * p, 145 * p, t + 0.015, 0.11, 0.18, dest, 0.003);
        noise(c, t, 0.26, 0.68, 1250 * p, 'lowpass', 1.1, dest, 220 * p, 0.002);
        break;
      case 'ramTank':
        // Steel-on-steel tank collision crunch: bass impact + resonant metallic clank.
        osc(c, 'sine', 130 * p, 36 * p, t, 0.20, 0.68, dest, 0.002);
        osc(c, 'triangle', 415 * p, 165 * p, t, 0.16, 0.42, dest, 0.002);
        osc(c, 'sine', 665 * p, 290 * p, t, 0.13, 0.28, dest, 0.002);
        noise(c, t, 0.15, 0.46, 1550 * p, 'bandpass', 1.4, dest, 420 * p, 0.002);
        break;
      case 'ramPolygon':
        // Tactile geometric knock & tumble when plowing/ramming a polygon.
        osc(c, 'sine', 148 * p, 52 * p, t, 0.13, 0.48, dest, 0.002);
        osc(c, 'triangle', 480 * p, 220 * p, t, 0.095, 0.34, dest, 0.002);
        noise(c, t, 0.08, 0.28, 1850 * p, 'bandpass', 1.5, dest, 600 * p, 0.002);
        break;
      case 'shieldHit':
        // Clean resonant electric force-field deflection.
        osc(c, 'sine', 880 * p, 1320 * p, t, 0.11, 0.28, dest, 0.002);
        osc(c, 'triangle', 440 * p, 620 * p, t, 0.09, 0.20, dest, 0.002);
        noise(c, t, 0.075, 0.24, 3400, 'bandpass', 2.4, dest, 1400, 0.002);
        break;
      case 'shieldShatter':
        // Dramatic electric shield discharge + shockwave boom + high plasma crackle.
        osc(c, 'sine', 168 * p, 26 * p, t, 0.44, 0.86, dest, 0.002);
        osc(c, 'sawtooth', 320 * p, 58 * p, t, 0.24, 0.28, dest, 0.002);
        osc(c, 'sine', 1480 * p, 420 * p, t, 0.22, 0.30, dest, 0.002);
        osc(c, 'triangle', 2250 * p, 840 * p, t + 0.02, 0.18, 0.22, dest, 0.002);
        noise(c, t, 0.38, 0.65, 3600, 'bandpass', 1.5, dest, 480, 0.002);
        break;
      case 'overdrive':
        // Sleek electric speed-boost spool-up whoosh (harmonic rise + airy sweep).
        osc(c, 'sine', 195 * p, 540 * p, t, 0.34, 0.30, dest, 0.02);
        osc(c, 'triangle', 292 * p, 810 * p, t, 0.32, 0.18, dest, 0.025);
        noise(c, t, 0.34, 0.26, 620, 'bandpass', 1.8, dest, 2400, 0.03);
        break;
      case 'explosion':
        // Layered studio hull detonation: deep sub dive + mid crunch + rolling blast tail.
        osc(c, 'sine', 155 * p, 24 * p, t, 0.58, 0.92, dest, 0.002);
        osc(c, 'sawtooth', 210 * p, 42 * p, t, 0.32, 0.34, dest, 0.003);
        osc(c, 'triangle', 420 * p, 95 * p, t, 0.18, 0.28, dest, 0.002);
        noise(c, t, 0.56, 0.82, 1300, 'lowpass', 0.9, dest, 180, 0.002);
        break;
      case 'ui':
        // Clean studio tactile click/blip.
        osc(c, 'sine', 880, 660, t, 0.055, 0.26, dest, 0.002);
        break;
      case 'respawn':
        // Warm rising two-note studio chime as the tank reappears.
        osc(c, 'sine', 440, 440, t, 0.09, 0.32, dest, 0.004);
        osc(c, 'sine', 660, 880, t + 0.085, 0.15, 0.32, dest, 0.004);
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
      silenceTrackRig();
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
    play(kind, opts) {
      try {
        if (muted) return;
        // Drop out-of-range spatial sounds before even touching throttles/context.
        if (opts?.distance !== undefined && spatialGainForDistance(opts.distance, opts.maxRange) <= 0.01) {
          return;
        }
        const now = nowMs();
        if (!Number.isFinite(now)) return;
        const isSpatialBackground = opts?.distance !== undefined && opts.distance > 4;
        if (!isSpatialBackground && now - lastAnyMs < AUDIO_GLOBAL_THROTTLE_MS) return;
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
        schedule(c, kind, opts);
        if (!isSpatialBackground) lastAnyMs = now;
        lastByKind.set(kind, now);
        plays += 1;
      } catch {
        /* audio is decorative — never let it break the game */
      }
    },
    updateTracks(state) {
      try {
        if (!ctx || muted || isDocHidden() || ctx.state !== 'running') {
          silenceTrackRig();
          return;
        }
        const localSpeed = Number.isFinite(state.localSpeed) && state.localSpeed > 0 ? state.localSpeed : 0;
        const localSkid = Number.isFinite(state.localSkid) ? Math.max(0, Math.min(1, state.localSkid)) : 0;
        const remoteLevel = Number.isFinite(state.remoteLevel) ? Math.max(0, Math.min(1, state.remoteLevel)) : 0;
        const remoteSpeed = Number.isFinite(state.remoteSpeed) && state.remoteSpeed > 0 ? state.remoteSpeed : 0;
        const remotePan = Number.isFinite(state.remotePan) ? Math.max(-0.85, Math.min(0.85, state.remotePan)) : 0;
        const scale = Number.isFinite(state.localScale) && (state.localScale as number) > 0 ? (state.localScale as number) : 1;

        const wantAudio = (!state.localAirborne && (localSpeed > 0.25 || localSkid > 0.04)) || remoteLevel > 0.02;
        if (!trackRig && !wantAudio) return;
        const rig = ensureTrackRig(ctx);
        if (!rig) return;
        const t = ctx.currentTime;
        const rampEnd = t + 0.06;

        // Local tank rolling tracks (silenced when airborne; wheel-tread tap drops when Spacebar locks wheels!).
        const grounded = !state.localAirborne;
        const normSpeed = grounded ? Math.min(1, localSpeed / 20) : 0;
        const rolling = normSpeed > 0.012 && !state.localWheelsLocked;
        const rollGain = rolling ? 0.018 + 0.115 * Math.pow(normSpeed, 0.85) : 0.0001;
        const treadGain = rolling ? 0.010 + 0.068 * normSpeed : 0.0001;
        const humGain = grounded && normSpeed > 0.012 ? 0.008 + 0.042 * normSpeed : 0.0001;
        const skidGain = grounded && localSkid > 0.04 ? 0.015 + 0.115 * localSkid : 0.0001;

        const pitchScale = 1 / Math.sqrt(scale);
        rig.localRollFilter.frequency.linearRampToValueAtTime((155 + 210 * normSpeed) * pitchScale, rampEnd);
        rig.localTreadFilter.frequency.linearRampToValueAtTime((620 + 680 * normSpeed) * pitchScale, rampEnd);
        rig.localHumOsc.frequency.linearRampToValueAtTime((38 + 52 * normSpeed) * pitchScale, rampEnd);
        rig.localSkidFilter.frequency.linearRampToValueAtTime(1550 + 950 * localSkid, rampEnd);
        if (rig.localNoise.playbackRate) {
          rig.localNoise.playbackRate.linearRampToValueAtTime(0.45 + 1.35 * normSpeed, rampEnd);
        }
        rig.localRollGain.gain.linearRampToValueAtTime(rollGain, rampEnd);
        rig.localTreadGain.gain.linearRampToValueAtTime(treadGain, rampEnd);
        rig.localHumGain.gain.linearRampToValueAtTime(humGain, rampEnd);
        rig.localSkidGain.gain.linearRampToValueAtTime(skidGain, rampEnd);

        // Nearby other players' & AI tanks' rolling tracks in stereo!
        const remNorm = Math.min(1, remoteSpeed / 18);
        const remActive = remoteLevel > 0.02 && remNorm > 0.02;
        const remRollGain = remActive ? 0.012 + 0.11 * remoteLevel * Math.pow(remNorm, 0.8) : 0.0001;
        const remHumGain = remActive ? 0.006 + 0.038 * remoteLevel * remNorm : 0.0001;
        rig.remoteRollFilter.frequency.linearRampToValueAtTime(220 + 360 * remoteLevel, rampEnd);
        rig.remoteHumOsc.frequency.linearRampToValueAtTime(46 + 44 * remNorm, rampEnd);
        if (rig.remoteNoise.playbackRate) {
          rig.remoteNoise.playbackRate.linearRampToValueAtTime(0.5 + 1.2 * remNorm, rampEnd);
        }
        if (rig.remotePanner) {
          rig.remotePanner.pan.linearRampToValueAtTime(remotePan, rampEnd);
        }
        rig.remoteRollGain.gain.linearRampToValueAtTime(remRollGain, rampEnd);
        rig.remoteHumGain.gain.linearRampToValueAtTime(remHumGain, rampEnd);
      } catch {
        /* audio is decorative */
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
      if (muted) {
        stopMusicScheduler();
        silenceTrackRig();
      } else if (musicUnlocked && !musicMuted) {
        startMusicScheduler();
      }
    },
    toggleMuted() {
      muted = !muted;
      persistMuted(muted, storage);
      if (muted) {
        stopMusicScheduler();
        silenceTrackRig();
      } else if (musicUnlocked && !musicMuted) {
        startMusicScheduler();
      }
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
      disposeTrackRig();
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
      trackNoiseBuffer = null;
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
