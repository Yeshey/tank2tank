import { createMusicRotation } from './musicRotation';
import { describe, expect, it, vi } from 'vitest';
import {
  AUDIO_GLOBAL_THROTTLE_MS,
  AUDIO_MASTER_GAIN,
  AUDIO_MUSIC_GAIN,
  AUDIO_MUSIC_MUTE_STORAGE_KEY,
  AUDIO_MUTE_STORAGE_KEY,
  AUDIO_PER_KIND_THROTTLE_MS,
  createAudioEngine,
  readPersistedMusicMuted,
  readPersistedMuted,
  resolveAudioContextCtor,
  sfxKindForHudTransition,
  shouldPlayFireSfx,
  spatialGainForDistance,
  spatialPanFromWorldOffset,
  type SfxKind,
} from './audio';

class FakeParam {
  value = 0;
  setValueAtTime(v: number) { this.value = v; }
  exponentialRampToValueAtTime(v: number) { this.value = v; }
  linearRampToValueAtTime(v: number) { this.value = v; }
}
class FakeNode {
  frequency = new FakeParam();
  gain = new FakeParam();
  Q = new FakeParam();
  type = '';
  buffer: unknown = null;
  connectedTo: unknown[] = [];
  started: number[] = [];
  connect(n: unknown) { this.connectedTo.push(n); }
  start(when = 0) { this.started.push(when); }
  stop() { /* noop */ }
}
class FakeBuffer {
  duration = 0.5;
  private data = new Float32Array(16);
  getChannelData() { return this.data; }
}
class FakeContext {
  state = 'running';
  currentTime = 0;
  destination = { kind: 'destination' };
  sampleRate = 44100;
  oscillators = 0;
  resumed = 0;
  createOscillator() { this.oscillators++; return new FakeNode(); }
  createGain() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createBuffer() { return new FakeBuffer(); }
  createBufferSource() { return new FakeNode(); }
  async resume() { this.resumed++; this.state = 'running'; }
}

function storageWith(v: string | null) {
  const map = new Map<string, string>();
  if (v !== null) map.set(AUDIO_MUTE_STORAGE_KEY, v);
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, val: string) => { map.set(k, val); },
    map,
  };
}

describe('audio engine — lazy, muted-first', () => {
  it('creates NO context until the first unmuted play', () => {
    let created = 0;
    const ctx = new FakeContext();
    const engine = createAudioEngine({ createContext: () => { created++; return ctx as never; }, nowMs: () => 1000 });
    expect(engine.hasContext()).toBe(false);
    expect(created).toBe(0);
    engine.play('fire');
    expect(created).toBe(1);
    expect(engine.hasContext()).toBe(true);
    expect(engine.playCount()).toBe(1);
  });

  it('muted engine never creates a context and never plays', () => {
    let created = 0;
    const engine = createAudioEngine({
      createContext: () => { created++; return new FakeContext() as never; },
      nowMs: () => 1000,
      storage: storageWith('1'),
    });
    expect(engine.isMuted()).toBe(true);
    engine.play('fire');
    engine.play('explosion');
    expect(created).toBe(0);
    expect(engine.playCount()).toBe(0);
  });

  it('persisted unmute + toggle round-trips through storage', () => {
    const st = storageWith(null);
    const engine = createAudioEngine({ createContext: () => new FakeContext() as never, storage: st, nowMs: () => 0 });
    expect(engine.isMuted()).toBe(false); // default-on when unset
    expect(engine.toggleMuted()).toBe(true);
    expect(st.map.get(AUDIO_MUTE_STORAGE_KEY)).toBe('1');
    expect(engine.toggleMuted()).toBe(false);
    expect(st.map.get(AUDIO_MUTE_STORAGE_KEY)).toBe('0');
    expect(readPersistedMuted(st)).toBe(false);
  });

  it('unavailable context (no AudioContext) is a silent no-op', () => {
    const engine = createAudioEngine({ createContext: () => null, nowMs: () => 1000 });
    engine.play('hit');
    expect(engine.playCount()).toBe(0);
    expect(engine.hasContext()).toBe(false);
  });

  it('throwing context factory is swallowed', () => {
    const engine = createAudioEngine({ createContext: () => { throw new Error('nope'); }, nowMs: () => 1000 });
    expect(() => engine.play('fire')).not.toThrow();
    expect(engine.playCount()).toBe(0);
  });

  it('suspended context: resume is kicked, cue still scheduled (frozen clock, throttle bounds the queue)', () => {
    const ctx = new FakeContext();
    ctx.state = 'suspended';
    let t = 1000;
    const engine = createAudioEngine({ createContext: () => ctx as never, nowMs: () => t });
    engine.play('fire');
    expect(ctx.resumed).toBeGreaterThanOrEqual(1);
    expect(engine.playCount()).toBe(1);
    t += 5; // global throttle still applies while suspended
    engine.play('hit');
    expect(engine.playCount()).toBe(1);
  });

  it('unlock() creates + resumes without counting a play; muted unlock creates nothing', () => {
    const ctx = new FakeContext();
    ctx.state = 'suspended';
    let created = 0;
    const engine = createAudioEngine({ createContext: () => { created++; return ctx as never; }, nowMs: () => 0 });
    engine.unlock();
    expect(created).toBe(1);
    expect(engine.playCount()).toBe(0);
    const mutedEngine = createAudioEngine({ createContext: () => { created++; return new FakeContext() as never; }, storage: storageWith('1'), nowMs: () => 0 });
    mutedEngine.unlock();
    expect(created).toBe(1); // unchanged — muted unlock is a no-op
  });
});

describe('audio throttles', () => {
  it('per-kind throttle drops rapid repeats but allows others', () => {
    let t = 1000;
    const engine = createAudioEngine({ createContext: () => new FakeContext() as never, nowMs: () => t });
    engine.play('fire');
    t += AUDIO_GLOBAL_THROTTLE_MS + 1;
    engine.play('fire'); // within per-kind 90ms
    expect(engine.playCount()).toBe(1);
    t += AUDIO_PER_KIND_THROTTLE_MS.fire;
    engine.play('fire');
    expect(engine.playCount()).toBe(2);
  });

  it('global throttle bounds cross-kind stacking', () => {
    let t = 5000;
    const engine = createAudioEngine({ createContext: () => new FakeContext() as never, nowMs: () => t });
    engine.play('fire');
    engine.play('hit'); // same instant
    expect(engine.playCount()).toBe(1);
    t += AUDIO_GLOBAL_THROTTLE_MS;
    engine.play('hit');
    expect(engine.playCount()).toBe(2);
  });

  it('every kind schedules on a running context', () => {
    let t = 0;
    const engine = createAudioEngine({ createContext: () => new FakeContext() as never, nowMs: () => t });
    const kinds: SfxKind[] = [
      'fire', 'remoteFire', 'hit', 'explosion', 'ui', 'respawn',
      'wallHit', 'ricochet', 'polygonHit', 'polygonBreak',
      'wallBumpSoft', 'wallSlamHard', 'ramTank', 'ramPolygon',
      'shieldHit', 'shieldShatter', 'overdrive',
    ];
    for (const k of kinds) { engine.play(k); t += 400; }
    expect(engine.playCount()).toBe(kinds.length);
  });

  it('spatial distance drops out-of-range events silently and attenuates smoothly', () => {
    expect(spatialGainForDistance(0)).toBe(1);
    expect(spatialGainForDistance(4)).toBe(1);
    expect(spatialGainForDistance(20)).toBeGreaterThan(0.2);
    expect(spatialGainForDistance(20)).toBeLessThan(0.8);
    expect(spatialGainForDistance(100)).toBe(0);
    expect(spatialPanFromWorldOffset(22, 0)).toBeGreaterThan(0.5);
    expect(spatialPanFromWorldOffset(-22, 0)).toBeLessThan(-0.5);
    const t = 1000;
    const engine = createAudioEngine({ createContext: () => new FakeContext() as never, nowMs: () => t });
    engine.play('remoteFire', { distance: 120 });
    expect(engine.hasContext()).toBe(false); // out-of-range doesn't even create AudioContext
    expect(engine.playCount()).toBe(0);
    engine.play('remoteFire', { distance: 12, pan: 0.4 });
    expect(engine.playCount()).toBe(1);
  });

  it('updateTracks never creates context lazily and drives continuous track loops once unlocked', () => {
    const ctx = new FakeContext();
    const engine = createAudioEngine({ createContext: () => ctx as never, nowMs: () => 0 });
    engine.updateTracks({ localSpeed: 12, localAirborne: false, localSkid: 0, remoteLevel: 0.5, remoteSpeed: 8, remotePan: 0.3 });
    expect(engine.hasContext()).toBe(false);
    engine.unlock();
    expect(engine.hasContext()).toBe(true);
    expect(() => engine.updateTracks({
      localSpeed: 14, localAirborne: false, localWheelsLocked: true, localSkid: 0.8,
      remoteLevel: 0.6, remoteSpeed: 10, remotePan: -0.4,
    })).not.toThrow();
    engine.dispose();
  });

  it('master gain is capped quiet', () => {
    expect(AUDIO_MASTER_GAIN).toBeGreaterThan(0);
    expect(AUDIO_MASTER_GAIN).toBeLessThanOrEqual(0.5);
  });
});

describe('sfxKindForHudTransition (pure)', () => {
  it('hp drop -> hit; recovery/same -> silent', () => {
    expect(sfxKindForHudTransition({ hp: 100, alive: true }, { hp: 66, alive: true })).toBe('hit');
    expect(sfxKindForHudTransition({ hp: 66, alive: true }, { hp: 66, alive: true })).toBeNull();
    expect(sfxKindForHudTransition({ hp: 66, alive: true }, { hp: 100, alive: true })).toBeNull();
  });

  it('death dominates: hp 0 or alive flip -> explosion', () => {
    expect(sfxKindForHudTransition({ hp: 34, alive: true }, { hp: 0, alive: true })).toBe('explosion');
    expect(sfxKindForHudTransition({ hp: 34, alive: true }, { hp: 34, alive: false })).toBe('explosion');
  });

  it('dead -> alive -> respawn; non-finite inputs stay silent', () => {
    expect(sfxKindForHudTransition({ hp: 0, alive: false }, { hp: 100, alive: true })).toBe('respawn');
    expect(sfxKindForHudTransition({ hp: NaN, alive: true }, { hp: 10, alive: true })).toBeNull();
    expect(sfxKindForHudTransition({ hp: 100, alive: true }, { hp: Infinity, alive: true })).toBeNull();
  });
});

describe('shouldPlayFireSfx (multi-shot monotonic cooldown)', () => {
  it('fires on shot #1 (0 -> stamp) AND subsequent shots (stamp -> higher stamp) in live arena', () => {
    expect(shouldPlayFireSfx(0, 12.38)).toBe(true);
    expect(shouldPlayFireSfx(12.38, 12.38)).toBe(false);
    expect(shouldPlayFireSfx(12.38, 15.72)).toBe(true);
    expect(shouldPlayFireSfx(15.72, 18.05)).toBe(true);
    expect(shouldPlayFireSfx(18.05, 18.05)).toBe(false);
    expect(shouldPlayFireSfx(18.05, 0)).toBe(false);
    expect(shouldPlayFireSfx(0, NaN)).toBe(false);
    // Sub-millisecond float jitter must not trigger phantom shots.
    expect(shouldPlayFireSfx(12.38, 12.38005)).toBe(false);
    expect(shouldPlayFireSfx(12.38, 12.381)).toBe(true);
  });
});

describe('recorded music rotation', () => {
  function fakePlayer() {
    return {
      src: '', volume: 0, paused: true, currentTime: 0,
      onended: null as (() => void) | null,
      onerror: null,
      play() { this.paused = false; return Promise.resolve(); },
      pause() { this.paused = true; },
      end() { this.paused = true; this.onended?.(); },
    };
  }

  it('starts on unlock and follows the independent and master mute preferences', async () => {
    const st = storageWith(null);
    const player = fakePlayer();
    const ctx = new FakeContext();
    const engine = createAudioEngine({ createContext: () => ctx as never, createMusicPlayer: () => player, storage: st });
    expect(engine.isMusicPlaying()).toBe(false);
    engine.unlock();
    expect(engine.isMusicPlaying()).toBe(true);
    expect(player.volume).toBe(AUDIO_MUSIC_GAIN);
    expect(AUDIO_MUSIC_GAIN).toBeLessThanOrEqual(AUDIO_MASTER_GAIN);
    expect(ctx.oscillators).toBe(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(engine.toggleMusicMuted()).toBe(true);
    expect(engine.isMusicPlaying()).toBe(false);
    expect(engine.isMuted()).toBe(false);
    expect(readPersistedMusicMuted(st)).toBe(true);
    expect(st.map.get(AUDIO_MUSIC_MUTE_STORAGE_KEY)).toBe('1');
    expect(engine.toggleMusicMuted()).toBe(false);
    expect(engine.isMusicPlaying()).toBe(true);
    engine.setMuted(true);
    expect(engine.isMusicPlaying()).toBe(false);
    engine.setMuted(false);
    expect(engine.isMusicPlaying()).toBe(true);
    engine.dispose();
    expect(engine.isMusicPlaying()).toBe(false);
  });

  it.each([[0, 2, 180_000], [0.999999, 3, 300_000]])('repeats and then switches tracks after silence (%s)', async (random, plays, silence) => {
    vi.useFakeTimers();
    const player = fakePlayer();
    const rotation = createMusicRotation(() => player, AUDIO_MUSIC_GAIN, () => random);
    try {
      rotation.setEnabled(true);
      const first = player.src;
      for (let count = 0; count < plays; count++) {
        expect(player.src).toBe(first);
        expect(rotation.isPlaying()).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
        player.end();
      }
      expect(rotation.isPlaying()).toBe(false);
      await vi.advanceTimersByTimeAsync(silence - 1);
      expect(rotation.isPlaying()).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(rotation.isPlaying()).toBe(true);
      expect(player.src).not.toBe(first);
    } finally {
      rotation.dispose();
      vi.useRealTimers();
    }
  });
});

describe('resolveAudioContextCtor', () => {
  it('prefers standard, falls back to webkit, null when absent', () => {
    class Std {}
    class Webkit {}
    expect(resolveAudioContextCtor({ AudioContext: Std })).toBe(Std);
    expect(resolveAudioContextCtor({ webkitAudioContext: Webkit })).toBe(Webkit);
    expect(resolveAudioContextCtor({})).toBeNull();
    expect(resolveAudioContextCtor({ AudioContext: 42 })).toBeNull();
  });
});
