// Tiny zero-dependency offline synth + sequencer used to render the music
// options in public/music-preview/. Pure math -> Float32Array -> WAV -> mp3
// (via ffmpeg). Keep it dependency-free so `nix develop` / Node 24 runs it.

export const SR = 44100;
export const TAU = Math.PI * 2;

import { writeFileSync } from 'node:fs';

const NOTE_OFFSETS = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, f: 5, 'f#': 6, gb: 6,
  g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11,
};

/** Parse a note name like "F#4" / "Bb3" (or pass a MIDI number through) -> MIDI number. */
export function n(name) {
  if (typeof name === 'number') return name;
  const m = /^([a-g][#b]?)(-?\d)$/i.exec(name);
  if (!m) throw new Error(`bad note: ${name}`);
  return NOTE_OFFSETS[m[1].toLowerCase()] + (parseInt(m[2], 10) + 1) * 12;
}

/** MIDI number -> Hz. */
export function hz(midi) {
  return 440 * 2 ** ((n(midi) - 69) / 12);
}

export function dbToGain(db) {
  return 10 ** (db / 20);
}

export function gainToDb(g) {
  return 20 * Math.log10(Math.max(g, 1e-12));
}

export function rmsDb(L, R = L) {
  let sum = 0;
  for (let i = 0; i < L.length; i++) sum += L[i] * L[i] + R[i] * R[i];
  return gainToDb(Math.sqrt(sum / (L.length * 2)));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function noiseArray(len, seed = 1234) {
  const rnd = mulberry32(seed);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = rnd() * 2 - 1;
  return out;
}

export function makeBus(seconds) {
  const len = Math.ceil(seconds * SR);
  return { L: new Float32Array(len), R: new Float32Array(len), len };
}

export function mixMono(bus, startSec, samples, gain = 1, pan = 0) {
  const start = Math.round(startSec * SR);
  const angle = (Math.max(-1, Math.min(1, pan)) + 1) * (Math.PI / 4);
  const gl = Math.cos(angle) * gain;
  const gr = Math.sin(angle) * gain;
  const { L, R, len } = bus;
  const limit = Math.min(samples.length, len - start);
  for (let i = Math.max(0, -start); i < limit; i++) {
    const j = start + i;
    const s = samples[i];
    L[j] += s * gl;
    R[j] += s * gr;
  }
}

export function mixStereo(bus, startSec, left, right, gain = 1) {
  const start = Math.round(startSec * SR);
  const { L, R, len } = bus;
  const limit = Math.min(left.length, len - start);
  for (let i = 0; i < limit; i++) {
    const j = start + i;
    L[j] += left[i] * gain;
    R[j] += right[i] * gain;
  }
}

// ---------------------------------------------------------------------------
// Band-limited oscillators (PolyBLEP saw / pulse; naive sine & triangle)
// ---------------------------------------------------------------------------

function polyBlep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

export function sawOsc(freq, len, phase = 0, detuneCents = 0) {
  const out = new Float32Array(len);
  const f = freq * 2 ** (detuneCents / 1200);
  const dt = f / SR;
  let t = phase;
  for (let i = 0; i < len; i++) {
    out[i] = 2 * t - 1 - polyBlep(t, dt);
    t += dt;
    if (t >= 1) t -= 1;
  }
  return out;
}

export function pulseOsc(freq, len, duty = 0.5, phase = 0) {
  const out = new Float32Array(len);
  const dt = freq / SR;
  const dc = 2 * duty - 1; // asymmetric pulse carries DC; remove it so envelopes don't thump
  let t = phase;
  for (let i = 0; i < len; i++) {
    let v = t < duty ? 1 : -1;
    v += polyBlep(t, dt);
    let t2 = t + 1 - duty;
    if (t2 >= 1) t2 -= 1;
    v -= polyBlep(t2, dt);
    out[i] = v - dc;
    t += dt;
    if (t >= 1) t -= 1;
  }
  return out;
}

export function sineOsc(freq, len, phase = 0) {
  const out = new Float32Array(len);
  const w = TAU * freq / SR;
  for (let i = 0; i < len; i++) out[i] = Math.sin(phase + w * i);
  return out;
}

export function triOsc(freq, len, phase = 0) {
  const out = new Float32Array(len);
  const dt = freq / SR;
  let t = phase;
  for (let i = 0; i < len; i++) {
    out[i] = 4 * Math.abs(t - 0.5) - 1;
    t += dt;
    if (t >= 1) t -= 1;
  }
  return out;
}

/** In-place add scaled source into dest (optionally delayed by samples). */
function addInto(dest, src, gain = 1, offset = 0) {
  const end = Math.min(dest.length, src.length + offset);
  for (let i = Math.max(0, offset); i < end; i++) dest[i] += src[i - offset] * gain;
  return dest;
}

// ---------------------------------------------------------------------------
// Envelopes + filters
// ---------------------------------------------------------------------------

export function envADSR(t, dur, a, d, s, r) {
  let e;
  if (t < 0) return 0;
  if (t < a) e = t / a;
  else if (t < a + d) e = 1 - (1 - s) * ((t - a) / d);
  else e = s;
  if (t > dur) e *= Math.max(0, 1 - (t - dur) / r);
  return e;
}

export function envExp(t, a, tau) {
  if (t < 0) return 0;
  return t < a ? t / a : Math.exp(-(t - a) / tau);
}

export function applyAmp(input, envFn) {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] * envFn(i / SR);
  return out;
}

/** TPT state-variable filter over a buffer. type: 'lp' | 'bp' | 'hp'. cutoff may be number or fn(t). */
export function filterBuf(input, type, cutoff, q = 0.707) {
  const out = new Float32Array(input.length);
  let ic1 = 0;
  let ic2 = 0;
  let g = 0;
  let k = 1 / q;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  let lastFc = -1;
  const isFn = typeof cutoff === 'function';
  for (let i = 0; i < input.length; i++) {
    if ((i & 7) === 0) {
      const fc = Math.min(SR * 0.45, Math.max(20, isFn ? cutoff(i / SR) : cutoff));
      if (fc !== lastFc) {
        lastFc = fc;
        g = Math.tan(Math.PI * fc / SR);
        k = 1 / q;
        a1 = 1 / (1 + g * (g + k));
        a2 = g * a1;
        a3 = g * a2;
      }
    }
    const x = input[i];
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    out[i] = type === 'lp' ? v2 : type === 'bp' ? v1 : x - k * v1 - v2;
  }
  return out;
}

function fadeEdges(buf, fadeInSec = 0.002, fadeOutSec = 0.01) {
  const fi = Math.min(buf.length, Math.round(fadeInSec * SR));
  const fo = Math.min(buf.length, Math.round(fadeOutSec * SR));
  for (let i = 0; i < fi; i++) buf[i] *= i / fi;
  for (let i = 0; i < fo; i++) buf[buf.length - 1 - i] *= i / fo;
  return buf;
}

// ---------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------

/** Warm mallet / marimba / kalimba / steel-drum style FM pluck. */
export function mallet(freq, dur = 0.45, opts = {}) {
  const {
    kind = 'marimba', tau = 0.16, ratio = 4, index = 2.2, click = 0.08, ratio2 = 0, index2 = 0, tau2 = 0.08,
  } = opts;
  const len = Math.max(64, Math.round((dur + 0.04) * SR));
  const out = new Float32Array(len);
  const w = TAU * freq / SR;
  const wMod = w * ratio;
  const wMod2 = w * ratio2;
  const clickBuf = noiseArray(Math.min(len, Math.round(0.012 * SR)), Math.round(freq * 7) >>> 0);
  const clickHp = filterBuf(clickBuf, 'bp', Math.min(6000, 2500 + freq * 1.5), 1.2);
  const ampTau = kind === 'steel' ? tau * 1.15 : tau;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.002) * Math.exp(-t / ampTau) * (t > dur ? Math.max(0, 1 - (t - dur) / 0.04) : 1);
    const p = w * i;
    let s;
    if (kind === 'steel') {
      // Bright tuned partials with fast-decaying upper ring (steel pan vibe).
      s = Math.sin(p + 1.1 * Math.exp(-t / 0.045) * Math.sin(w * 2 * i));
      s += 0.42 * Math.exp(-t / (ampTau * 0.5)) * Math.sin(2 * p + 0.3 * Math.sin(4 * p));
      s += 0.2 * Math.exp(-t / (ampTau * 0.32)) * Math.sin(3 * p);
      s += 0.08 * Math.exp(-t / (ampTau * 0.18)) * Math.sin(4.02 * p);
    } else {
      const idx = index * Math.exp(-t / (kind === 'kalimba' ? 0.05 : 0.035));
      const mod = Math.sin(wMod * i);
      s = Math.sin(p + idx * mod);
      if (index2 > 0 && ratio2 > 0) {
        s += 0.3 * Math.sin(p * 2) * Math.exp(-t / tau2) * Math.sin(idx * 0.6 * Math.sin(wMod2 * i));
      }
      if (kind === 'kalimba') s += 0.25 * Math.exp(-t / (ampTau * 0.6)) * Math.sin(2 * p);
    }
    if (click > 0 && i < clickHp.length) {
      s += click * clickHp[i] * Math.exp(-t / 0.004);
    }
    out[i] = s * env;
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Subtractive synth lead: 'pulse' (chiptune), 'saw' (warm/funky), 'brass'. */
export function lead(freq, dur, opts = {}) {
  const {
    wave = 'pulse', duty = 0.25, cutoff = 3200, envAmt = 1200, q = 1.1,
    attack = 0.004, decay = 0.12, sustain = 0.78, release = 0.09,
    vibDepth = 0.0035, vibRate = 5.6, vibDelay = 0.12, sub = 0.25, detune = 7, drive = 1,
  } = opts;
  const total = dur + release;
  const len = Math.max(64, Math.round(total * SR));
  const raw = new Float32Array(len);
  // Slight pitch scoop at note-on (synth-style) + delayed vibrato.
  let phaseA = 0;
  let phaseB = 0.13;
  let phaseSub = 0;
  const fBase = freq;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let cents = 0;
    if (t < 0.03) cents += -25 * (1 - t / 0.03);
    if (vibDepth > 0 && t > vibDelay) {
      const ramp = Math.min(1, (t - vibDelay) / 0.12);
      cents += 1200 * vibDepth * ramp * Math.sin(TAU * vibRate * t);
    }
    const f = fBase * 2 ** (cents / 1200);
    const dt = f / SR;
    let s = 0;
    if (wave === 'pulse' || wave === 'mixed') {
      // PolyBLEP pulse (DC-compensated so asymmetric duty doesn't thump)
      let v = phaseA < duty ? 1 : -1;
      v += polyBlep(phaseA, dt);
      let t2 = phaseA + 1 - duty;
      if (t2 >= 1) t2 -= 1;
      v -= polyBlep(t2, dt);
      v -= 2 * duty - 1;
      s += v * (wave === 'pulse' ? 1 : 0.65);
    }
    if (wave === 'saw' || wave === 'mixed' || wave === 'brass') {
      const dt2 = (f * 2 ** (detune / 1200)) / SR;
      s += (2 * phaseB - 1 - polyBlep(phaseB, dt2)) * (wave === 'saw' ? 0.8 : 0.5);
      phaseB += dt2;
      if (phaseB >= 1) phaseB -= 1;
    }
    if (sub > 0) {
      s += sub * Math.sin(phaseSub);
    }
    raw[i] = s;
    phaseA += dt;
    if (phaseA >= 1) phaseA -= 1;
    phaseSub += TAU * (f * 0.5) / SR;
  }
  const cut = (t) => cutoff + envAmt * Math.exp(-t / 0.09);
  let filtered;
  if (wave === 'pulse') {
    filtered = filterBuf(raw, 'lp', Math.min(cutoff + envAmt * 0.5, 9000), 0.8);
  } else {
    filtered = filterBuf(raw, 'lp', cut, q);
  }
  const envFn = (t) => envADSR(t, dur, attack, decay, sustain, release);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = filtered[i] * envFn(i / SR);
    if (drive > 1) s = Math.tanh(s * drive) / Math.tanh(drive);
    out[i] = s;
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Bass synth: 'funk' (filtered saw/pulse pluck), 'house' (round), 'synthwave' (gritty). */
export function bass(freq, dur, opts = {}) {
  const {
    style = 'funk', cutoff = 420, envAmt = 1500, envTau = 0.08, q = 1.4,
    attack = 0.004, decay = 0.1, sustain = 0.72, release = 0.055, drive = 1.2,
  } = opts;
  const len = Math.max(64, Math.round((dur + release) * SR));
  const raw = new Float32Array(len);
  const sub = new Float32Array(len);
  const w = TAU * freq / SR;
  if (style === 'house' || style === 'round') {
    // Round sine/triangle bass with a pinch of saw for definition.
    let ph = 0;
    const dt = freq / SR;
    for (let i = 0; i < len; i++) {
      const saw = 2 * ph - 1 - polyBlep(ph, dt);
      raw[i] = 0.68 * Math.sin(w * i) + 0.2 * saw + 0.12 * (4 * Math.abs(ph - 0.5) - 1);
      ph += dt;
      if (ph >= 1) ph -= 1;
    }
  } else {
    // funk / synthwave: saw + pulse blend through an envelope filter, plus sub sine.
    let phA = 0;
    let phB = 0.21;
    const dt = freq / SR;
    for (let i = 0; i < len; i++) {
      let v = 0;
      v += 0.6 * (2 * phA - 1 - polyBlep(phA, dt));
      v += 0.42 * ((phB < 0.5 ? 1 : -1) + polyBlep(phB, dt) - polyBlep((phB + 0.5) % 1, dt));
      raw[i] = v;
      sub[i] = Math.sin(w * i);
      phA += dt;
      if (phA >= 1) phA -= 1;
      phB += dt;
      if (phB >= 1) phB -= 1;
    }
  }
  const cut = (t) => cutoff + envAmt * Math.exp(-t / envTau);
  const filtered = style === 'house' || style === 'round'
    ? raw
    : filterBuf(raw, 'lp', cut, q);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let s = filtered[i] * envADSR(t, dur, attack, decay, sustain, release);
    s += sub[i] * 0.55 * envADSR(t, dur, 0.006, 0.2, 0.85, release);
    if (style === 'house' || style === 'round') {
      s = Math.tanh(s * 0.9) * 0.95;
    } else {
      s = Math.tanh(s * drive) / Math.tanh(drive);
    }
    out[i] = s;
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Electric piano (2-op FM with a tine partial). */
export function epiano(freq, dur = 0.5, opts = {}) {
  const { tau = 0.7, attack = 0.003, release = 0.08, index = 1.5, tine = 0.45, bell = 0.12 } = opts;
  const len = Math.max(64, Math.round((dur + release) * SR));
  const out = new Float32Array(len);
  const w = TAU * freq / SR;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / attack) * Math.exp(-t / tau) * (t > dur ? Math.max(0, 1 - (t - dur) / release) : 1);
    const i1 = index * Math.exp(-t / 0.28);
    const i2 = tine * Math.exp(-t / 0.045);
    let s = Math.sin(w * i + i1 * Math.sin(w * i) + i2 * Math.sin(w * 14 * i));
    if (bell > 0) s += bell * Math.sin(2 * w * i) * Math.exp(-t / 0.25);
    out[i] = s * env;
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Soft organ / chord stab voice. */
export function organ(freq, dur = 0.25, opts = {}) {
  const { release = 0.06, attack = 0.003, decay = 0.1, sustain = 0.55, bright = 1 } = opts;
  const len = Math.max(64, Math.round((dur + release) * SR));
  const out = new Float32Array(len);
  const w = TAU * freq / SR;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const vib = 1 + 0.0025 * Math.sin(TAU * 6 * t + freq * 0.01);
    const p = w * i * vib;
    const s = Math.sin(p) + 0.5 * Math.sin(2 * p) + 0.22 * bright * Math.sin(3 * p) + 0.12 * bright * Math.sin(4 * p);
    out[i] = s * 0.55 * envADSR(t, dur, attack, decay, sustain, release);
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Supersaw stack note, returned as stereo pair (use for chord stabs / pads). */
export function supersaw(freq, dur, opts = {}) {
  const {
    attack = 0.006, decay = 0.18, sustain = 0.35, release = 0.12, cutoff = 3200,
    envAmt = 1600, q = 1.0, detune = 9, voices = 3, spread = 0.75, drive = 1,
  } = opts;
  const len = Math.max(64, Math.round((dur + release) * SR));
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const offsets = voices === 3 ? [-detune, 0, detune] : [-detune, -detune / 2, 0, detune / 2, detune];
  for (let v = 0; v < voices; v++) {
    const pan = voices === 1 ? 0 : ((v / (voices - 1)) * 2 - 1) * spread;
    const osc = sawOsc(freq, len, v * 0.17, offsets[v]);
    const gl = Math.cos(((pan + 1) * Math.PI) / 4) / Math.sqrt(voices);
    const gr = Math.sin(((pan + 1) * Math.PI) / 4) / Math.sqrt(voices);
    for (let i = 0; i < len; i++) {
      L[i] += osc[i] * gl;
      R[i] += osc[i] * gr;
    }
  }
  const cut = (t) => cutoff + envAmt * Math.exp(-t / 0.11);
  const fL = filterBuf(L, 'lp', cut, q);
  const fR = filterBuf(R, 'lp', cut, q);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let e = envADSR(t, dur, attack, decay, sustain, release);
    if (drive > 1) e *= 1; // keep peaks controlled; drive applied below
    L[i] = Math.tanh(fL[i] * e * drive) / Math.tanh(drive);
    R[i] = Math.tanh(fR[i] * e * drive) / Math.tanh(drive);
  }
  fadeEdges(L, 0.001, 0.006);
  fadeEdges(R, 0.001, 0.006);
  return { L, R };
}

/** Brass-ish saw stack note for fanfare chords / pads. */
export function brass(freq, dur, opts = {}) {
  const {
    cutoff = 1400, envAmt = 1400, q = 1.1, attack = 0.02, decay = 0.15, sustain = 0.7,
    release = 0.09, detune = 5,
  } = opts;
  const len = Math.max(64, Math.round((dur + release) * SR));
  const raw = new Float32Array(len);
  addInto(raw, sawOsc(freq, len, 0, -detune), 0.5);
  addInto(raw, sawOsc(freq, len, 0.23, detune), 0.5);
  addInto(raw, sawOsc(freq * 0.5, len, 0, 0), 0.22);
  const cut = (t) => cutoff + envAmt * (1 - Math.exp(-t / 0.04)) * Math.exp(-t / 0.4);
  const filtered = filterBuf(raw, 'lp', cut, q);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = filtered[i] * envADSR(i / SR, dur, attack, decay, sustain, release);
  }
  return fadeEdges(out, 0.001, 0.006);
}

/** Short bright synth pluck / blip. */
export function pluck(freq, dur = 0.2, opts = {}) {
  const { cutoff = 3600, envAmt = 2200, q = 1.2, tau = 0.13, duty = 0.5, wave = 'saw', attack = 0.002 } = opts;
  const len = Math.max(48, Math.round((dur + 0.03) * SR));
  let raw;
  if (wave === 'pulse') raw = pulseOsc(freq, len, duty);
  else if (wave === 'square') raw = pulseOsc(freq, len, 0.5);
  else if (wave === 'tri') raw = triOsc(freq, len);
  else raw = sawOsc(freq, len, 0);
  const filtered = filterBuf(raw, 'lp', (t) => cutoff + envAmt * Math.exp(-t / 0.06), q);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / attack) * Math.exp(-t / tau) * Math.max(0, 1 - Math.max(0, t - dur) / 0.03);
    out[i] = filtered[i] * env;
  }
  return fadeEdges(out, 0.001, 0.004);
}

// ---------------------------------------------------------------------------
// Drums
// ---------------------------------------------------------------------------

export function kick(opts = {}) {
  const {
    pitchStart = 150, pitchEnd = 48, pitchTau = 0.035, ampTau = 0.23, click = 0.45, drive = 1.8, length = 0.45,
  } = opts;
  const len = Math.round(length * SR);
  const out = new Float32Array(len);
  const noise = noiseArray(Math.round(0.008 * SR), 77);
  const noiseHp = filterBuf(noise, 'hp', 1800, 0.8);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const f = pitchEnd + (pitchStart - pitchEnd) * Math.exp(-t / pitchTau);
    phase += TAU * f / SR;
    const env = Math.min(1, t / 0.0015) * Math.exp(-t / ampTau);
    let s = Math.sin(phase) * env;
    s += 0.15 * Math.sin(phase * 2) * env * Math.exp(-t / 0.05);
    if (click > 0 && i < noiseHp.length) s += click * noiseHp[i] * Math.exp(-t / 0.003);
    out[i] = Math.tanh(s * drive) / Math.tanh(drive);
  }
  return fadeEdges(out, 0.0005, 0.02);
}

export function snare(opts = {}) {
  const { tone = 190, toneGain = 0.35, noiseGain = 0.85, tau = 0.12, hp = 1300, length = 0.32, seed = 11 } = opts;
  const len = Math.round(length * SR);
  const noise = filterBuf(noiseArray(len, seed), 'bp', 2100, 0.7);
  const noiseHp = filterBuf(noise, 'hp', hp, 0.7);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const body = Math.sin(TAU * (tone + 55 * Math.exp(-t / 0.02)) * t) * Math.exp(-t / 0.055) * toneGain;
    let n = noiseHp[i] * Math.exp(-t / tau) * noiseGain;
    n += noise[i] * 0.4 * Math.exp(-t / (tau * 0.55));
    out[i] = Math.tanh((body + n) * 1.25) * 0.85;
  }
  return fadeEdges(out, 0.0005, 0.02);
}

export function clap(opts = {}) {
  const { tau = 0.12, length = 0.34, seed = 23, gain = 0.8 } = opts;
  const len = Math.round(length * SR);
  const n1 = filterBuf(noiseArray(len, seed), 'bp', 1350, 0.9);
  const n2 = filterBuf(noiseArray(len, seed + 5), 'bp', 2400, 0.9);
  const out = new Float32Array(len);
  const bursts = [0, 0.011, 0.022, 0.034];
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    let env = 0;
    for (let b = 0; b < bursts.length; b++) {
      if (t >= bursts[b]) env += Math.exp(-(t - bursts[b]) / (b === bursts.length - 1 ? tau : 0.012)) * (b === bursts.length - 1 ? 0.85 : 0.55);
    }
    out[i] = (n1[i] * 0.8 + n2[i] * 0.35) * env * gain;
  }
  return fadeEdges(out, 0.0005, 0.02);
}

export function hat(opts = {}) {
  const { tau = 0.022, length = 0.09, hp = 7800, seed = 31, metallic = 0.35, gain = 0.5 } = opts;
  const len = Math.round(length * SR);
  const noise = filterBuf(noiseArray(len, seed), 'hp', hp, 0.8);
  // A pinch of metallic square cluster for 808-style sizzle.
  const sq1 = pulseOsc(6200, len, 0.5);
  const sq2 = pulseOsc(8100, len, 0.5);
  const sq3 = pulseOsc(9700, len, 0.5);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.0008) * Math.exp(-t / tau);
    out[i] = (noise[i] * 0.75 + (sq1[i] + sq2[i] + sq3[i]) * 0.12 * metallic) * env * gain;
  }
  return fadeEdges(out, 0.0003, 0.01);
}

export function shaker(opts = {}) {
  const { tau = 0.028, length = 0.09, seed = 41, center = 6500, gain = 0.42 } = opts;
  const len = Math.round(length * SR);
  const n1 = filterBuf(noiseArray(len, seed), 'bp', center, 1.1);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.009) * Math.exp(-Math.max(0, t - 0.01) / tau);
    out[i] = n1[i] * env * gain * 1.8;
  }
  return fadeEdges(out, 0.0005, 0.01);
}

export function rim(opts = {}) {
  const { freq = 1700, tau = 0.011, length = 0.05, gain = 0.55, seed = 53 } = opts;
  const len = Math.round(length * SR);
  const noise = filterBuf(noiseArray(len, seed), 'hp', 3000, 0.8);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.0005) * Math.exp(-t / tau);
    out[i] = (Math.sin(TAU * freq * t) * 0.6 + noise[i] * 0.35) * env * gain;
  }
  return fadeEdges(out, 0.0003, 0.008);
}

export function tom(freq = 120, opts = {}) {
  const { pitchStart = freq * 1.7, pitchTau = 0.04, ampTau = 0.2, length = 0.42, gain = 0.8 } = opts;
  const len = Math.round(length * SR);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const f = freq + (pitchStart - freq) * Math.exp(-t / pitchTau);
    phase += TAU * f / SR;
    const env = Math.min(1, t / 0.002) * Math.exp(-t / ampTau);
    out[i] = Math.tanh(Math.sin(phase) * env * 1.5) * gain * 0.75;
  }
  return fadeEdges(out, 0.001, 0.02);
}

export function crash(opts = {}) {
  const { tau = 0.55, length = 1.7, seed = 71, gain = 0.5, hp = 4200 } = opts;
  const len = Math.round(length * SR);
  const noise = filterBuf(noiseArray(len, seed), 'hp', hp, 0.8);
  const shimmer = filterBuf(noiseArray(len, seed + 9), 'bp', 7600, 0.7);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.003) * Math.exp(-t / tau);
    out[i] = (noise[i] * 0.7 + shimmer[i] * 0.45) * env * gain;
  }
  return fadeEdges(out, 0.001, 0.05);
}

export function riser(length = 1.6, opts = {}) {
  const { gain = 0.35, seed = 83, f0 = 500, f1 = 7000 } = opts;
  const len = Math.round(length * SR);
  const noise = noiseArray(len, seed);
  const out = new Float32Array(len);
  const f = (t) => f0 + (f1 - f0) * (t / length) ** 2;
  const filtered = filterBuf(noise, 'bp', f, 1.6);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = (t / length) ** 2.2 * (t > length - 0.03 ? Math.max(0, 1 - (t - (length - 0.03)) / 0.03) : 1);
    out[i] = filtered[i] * env * gain * 2.2;
  }
  return fadeEdges(out, 0.002, 0.02);
}

// ---------------------------------------------------------------------------
// Effects: sidechain, reverb (Freeverb), ping-pong delay, mastering
// ---------------------------------------------------------------------------

/** Return a per-sample gain curve ducking after every kick time. */
export function sidechainCurve(len, kickTimes, opts = {}) {
  const { depth = 0.32, tau = 0.1, attack = 0.004, releaseFloor = 0.65 } = opts;
  const curve = new Float32Array(len).fill(1);
  const times = [...kickTimes].sort((a, b) => a - b);
  let k = 0;
  let last = -1e9;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    while (k < times.length && times[k] <= t) {
      last = times[k];
      k++;
    }
    const dt = t - last;
    if (dt < 0) continue;
    let duck;
    if (dt < attack) duck = dt / attack;
    else duck = Math.min(releaseFloor, Math.exp(-(dt - attack) / tau));
    curve[i] = 1 - depth * duck;
  }
  return curve;
}

export function applyGainCurve(bus, curve) {
  const L = bus.L;
  const R = bus.R;
  const len = Math.min(L.length, curve.length);
  for (let i = 0; i < len; i++) {
    L[i] *= curve[i];
    R[i] *= curve[i];
  }
}

/** Freeverb-style stereo reverb. Returns wet L/R scaled so wet RMS = input RMS * wetScale. */
export function freeverb(inputL, inputR, opts = {}) {
  const { room = 0.84, damp = 0.25, wetScale = 1, preDelaySec = 0.012 } = opts;
  const len = inputL.length;
  const pre = Math.max(1, Math.round(preDelaySec * SR));
  const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const allTunings = [556, 441, 341, 225];
  const spread = 23;
  const feedback = room * 0.28 + 0.7;
  const damp1 = damp * 0.4;
  const damp2 = 1 - damp1;

  function processChan(input, spreadN) {
    const out = new Float32Array(len);
    const combs = combTunings.map((c) => new Float32Array(c + spreadN));
    const cIdx = new Int32Array(8);
    const cFilt = new Float32Array(8);
    const alls = allTunings.map((a) => new Float32Array(a + spreadN));
    const aIdx = new Int32Array(4);
    let inSum = 0;
    let outSum = 0;
    for (let i = 0; i < len; i++) {
      const dry = i >= pre ? input[i - pre] : 0;
      inSum += dry * dry;
      let acc = 0;
      for (let c = 0; c < 8; c++) {
        const buf = combs[c];
        const idx = cIdx[c];
        const y = buf[idx];
        cFilt[c] = y * damp2 + cFilt[c] * damp1;
        buf[idx] = dry * 0.015 + cFilt[c] * feedback;
        cIdx[c] = idx + 1 === buf.length ? 0 : idx + 1;
        acc += y;
      }
      let y = acc;
      for (let a = 0; a < 4; a++) {
        const buf = alls[a];
        const idx = aIdx[a];
        const bo = buf[idx];
        const outv = -y + bo;
        buf[idx] = y + bo * 0.5;
        aIdx[a] = idx + 1 === buf.length ? 0 : idx + 1;
        y = outv;
      }
      out[i] = y;
      outSum += y * y;
    }
    return { out, inRms: Math.sqrt(inSum / len), outRms: Math.sqrt(outSum / len) };
  }

  const l = processChan(inputL, 0);
  const r = processChan(inputR, spread);
  const target = Math.max(l.inRms, r.inRms) * wetScale;
  const scale = (l.outRms + r.outRms) / 2 > 1e-9 ? target / ((l.outRms + r.outRms) / 2) : 0;
  const L = l.out;
  const R = r.out;
  for (let i = 0; i < len; i++) {
    L[i] *= scale;
    R[i] *= scale;
  }
  return { L, R };
}

/** Stereo ping-pong delay with low-pass feedback, added into a wet stereo pair. */
export function pingpong(inputL, inputR, opts = {}) {
  const { delaySec = 0.35, feedback = 0.38, repeats = 3, wetScale = 1, toneHz = 4200 } = opts;
  const len = inputL.length;
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  const d = Math.max(1, Math.round(delaySec * SR));
  let drySq = 0;
  let wetSq = 0;
  for (let i = 0; i < len; i++) drySq += (inputL[i] * inputL[i] + inputR[i] * inputR[i]) / 2;
  // Feed mono sum, then ping-pong taps alternating channels.
  for (let rep = 1; rep <= repeats; rep++) {
    const off = d * rep;
    const g = feedback ** (rep - 1);
    for (let i = off; i < len; i++) {
      const s = (inputL[i - off] + inputR[i - off]) * 0.5 * g;
      const target = rep % 2 === 1 ? L : R;
      target[i] += s;
      if (rep % 2 === 1) R[i] += s * 0.25;
      else L[i] += s * 0.25;
    }
  }
  // Darken repeats.
  const fL = filterBuf(L, 'lp', toneHz, 0.7);
  const fR = filterBuf(R, 'lp', toneHz, 0.7);
  for (let i = 0; i < len; i++) wetSq += (fL[i] * fL[i] + fR[i] * fR[i]) / 2;
  const inRms = Math.sqrt(drySq / len);
  const wetRms = Math.sqrt(wetSq / len);
  const scale = wetRms > 1e-9 ? (inRms * wetScale) / wetRms : 0;
  for (let i = 0; i < len; i++) {
    L[i] = fL[i] * scale;
    R[i] = fR[i] * scale;
  }
  return { L, R };
}

function softLimit(x, threshold = 0.78, ceiling = 0.985) {
  const ax = Math.abs(x);
  if (ax <= threshold) return x;
  const over = (ax - threshold) / (1 - threshold);
  const limited = threshold + (ceiling - threshold) * Math.tanh(over);
  return Math.sign(x) * limited;
}

export function writeWav(path, L, R) {
  // 16-bit PCM stereo, TPDF dither.
  const n = L.length;
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 4, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 4, 40);
  let s = 0x12345678;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  let off = 44;
  for (let i = 0; i < n; i++) {
    const dl = (rnd() - rnd()) * 0.5;
    const dr = (rnd() - rnd()) * 0.5;
    const l = Math.max(-1, Math.min(1, L[i] + dl / 32768));
    const r = Math.max(-1, Math.min(1, R[i] + dr / 32768));
    buf.writeInt16LE(Math.round(l * 32767), off);
    buf.writeInt16LE(Math.round(r * 32767), off + 2);
    off += 4;
  }
  // Lazy import at runtime only (caller passes path).
  return { buf, n };
}

export function saveWav(path, L, R) {
  const { buf } = writeWav(path, L, R);
  writeFileSync(path, buf);
}

// ---------------------------------------------------------------------------
// Session: step grid + layer mixdown
// ---------------------------------------------------------------------------

export function createSession({ bpm, bars, tailSec = 6, swing = 0 }) {
  const stepSec = 60 / bpm / 4; // 16th note
  const barSec = stepSec * 16;
  const loopSec = bars * barSec;
  const totalSec = loopSec + tailSec;
  const buses = new Map();
  const kicks = [];
  const stepTime = (bar, step) => bar * barSec + (step + (step % 2 === 1 ? swing : 0)) * stepSec;
  const bus = (name) => {
    if (!buses.has(name)) buses.set(name, makeBus(totalSec));
    return buses.get(name);
  };
  return {
    bpm, bars, stepSec, barSec, loopSec, totalSec, stepTime,
    bus,
    kickTimes: kicks,
    recordKick(t) { kicks.push(t); },
    note(busName, bar, step, durSteps, samples, gain = 1, pan = 0) {
      const t = stepTime(bar, step);
      mixMono(bus(busName), t, samples, gain, pan);
    },
    noteAt(busName, timeSec, samples, gain = 1, pan = 0) {
      mixMono(bus(busName), timeSec, samples, gain, pan);
    },
    stereoAt(busName, timeSec, pair, gain = 1) {
      mixStereo(bus(busName), timeSec, pair.L, pair.R, gain);
    },
  };
}

/**
 * Mix layers -> sidechain -> reverb/delay sends -> fold loop tail -> master.
 * layers: { busName: { gain, pan?, sidechain?, reverb?, delay?, eq? } }
 * sendReverb/sendDelay are summed from layers with their per-layer reverb/delay amounts.
 */
export function mixdown(sess, layers, opts = {}) {
  const {
    reverb: revOpts = { room: 0.84, damp: 0.25, wetScale: 1 },
    delay: delOpts = { delaySec: 0.35, feedback: 0.35, repeats: 3, wetScale: 1 },
    targetRmsDb = -14.5,
    ceilingDb = -0.8,
    masterGainDb = 0,
    fold = true,
    printStats = true,
  } = opts;
  const len = Math.ceil(sess.totalSec * SR);
  const revSendL = new Float32Array(len);
  const revSendR = new Float32Array(len);
  const dlySendL = new Float32Array(len);
  const dlySendR = new Float32Array(len);
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);

  const scCache = new Map();
  const getSc = (cfg) => {
    const key = JSON.stringify(cfg);
    if (!scCache.has(key)) {
      scCache.set(key, sidechainCurve(len, sess.kickTimes, cfg));
    }
    return scCache.get(key);
  };

  const rows = [];
  for (const [name, cfg] of Object.entries(layers)) {
    const b = sess.bus(name);
    if (cfg.sidechain) {
      const curve = getSc(cfg.sidechain);
      const n = Math.min(len, curve.length);
      for (let i = 0; i < n; i++) {
        b.L[i] *= curve[i];
        b.R[i] *= curve[i];
      }
    }
    const g = cfg.gain ?? 1;
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const l = b.L[i] * g;
      const r = b.R[i] * g;
      outL[i] += l;
      outR[i] += r;
      sumSq += l * l + r * r;
      const p = Math.max(Math.abs(l), Math.abs(r));
      if (p > peak) peak = p;
      if (cfg.reverb) {
        revSendL[i] += l * cfg.reverb;
        revSendR[i] += r * cfg.reverb;
      }
      if (cfg.delay) {
        dlySendL[i] += l * cfg.delay;
        dlySendR[i] += r * cfg.delay;
      }
    }
    rows.push({ name, rmsDb: gainToDb(Math.sqrt(sumSq / (len * 2))), peakDb: gainToDb(peak), gain: g });
  }

  // Reverb return
  const rev = freeverb(revSendL, revSendR, revOpts);
  const revGain = opts.reverbReturn ?? 1;
  let revRms = 0;
  for (let i = 0; i < len; i++) {
    outL[i] += rev.L[i] * revGain;
    outR[i] += rev.R[i] * revGain;
    revRms += rev.L[i] * rev.L[i] + rev.R[i] * rev.R[i];
  }
  // Delay return
  const dly = pingpong(dlySendL, dlySendR, delOpts);
  const dlyGain = opts.delayReturn ?? 1;
  let dlyRms = 0;
  for (let i = 0; i < len; i++) {
    outL[i] += dly.L[i] * dlyGain;
    outR[i] += dly.R[i] * dlyGain;
    dlyRms += dly.L[i] * dly.L[i] + dly.R[i] * dly.R[i];
  }

  // Fold loop tail back to the loop start for a seamless loop.
  const loopSamples = Math.min(len, Math.round(sess.loopSec * SR));
  let finalL;
  let finalR;
  if (fold) {
    finalL = new Float32Array(loopSamples);
    finalR = new Float32Array(loopSamples);
    for (let i = 0; i < len; i++) {
      const j = i % loopSamples;
      finalL[j] += outL[i];
      finalR[j] += outR[i];
    }
  } else {
    finalL = outL;
    finalR = outR;
  }

  // Pre-master stats
  let preRms = 0;
  let prePeak = 0;
  for (let i = 0; i < finalL.length; i++) {
    preRms += finalL[i] * finalL[i] + finalR[i] * finalR[i];
    prePeak = Math.max(prePeak, Math.abs(finalL[i]), Math.abs(finalR[i]));
  }
  preRms = Math.sqrt(preRms / (finalL.length * 2));

  // Gain to target RMS, then soft limiter to ceiling.
  const targetGain = dbToGain(targetRmsDb) / Math.max(preRms, 1e-9);
  const masterGain = targetGain * dbToGain(masterGainDb);
  const ceiling = dbToGain(ceilingDb);
  const threshold = ceiling * 0.8;
  for (let i = 0; i < finalL.length; i++) {
    finalL[i] = softLimit(finalL[i] * masterGain, threshold, ceiling);
    finalR[i] = softLimit(finalR[i] * masterGain, threshold, ceiling);
  }
  // Final safety scale to exact ceiling if limiter overshoots slightly.
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < finalL.length; i++) {
    peak = Math.max(peak, Math.abs(finalL[i]), Math.abs(finalR[i]));
    sumSq += finalL[i] * finalL[i] + finalR[i] * finalR[i];
  }
  if (peak > ceiling) {
    const k = ceiling / peak;
    for (let i = 0; i < finalL.length; i++) {
      finalL[i] *= k;
      finalR[i] *= k;
    }
    peak *= k;
    sumSq *= k * k;
  }
  const finalRmsDb = gainToDb(Math.sqrt(sumSq / (finalL.length * 2)));
  const stats = {
    loopSec: sess.loopSec,
    samples: finalL.length,
    preRmsDb: gainToDb(preRms),
    prePeakDb: gainToDb(prePeak),
    rmsDb: finalRmsDb,
    peakDb: gainToDb(peak),
    reverbRmsDb: gainToDb(Math.sqrt(revRms / (len * 2))),
    delayRmsDb: gainToDb(Math.sqrt(dlyRms / (len * 2))),
    layers: rows.sort((a, b) => b.rmsDb - a.rmsDb),
  };
  if (printStats) {
    console.log(`\n[${opts.name || 'mix'}] loop=${stats.loopSec.toFixed(2)}s rms=${stats.rmsDb.toFixed(2)}dB peak=${stats.peakDb.toFixed(2)}dB (pre rms=${stats.preRmsDb.toFixed(1)} peak=${stats.prePeakDb.toFixed(1)}) reverb=${stats.reverbRmsDb.toFixed(1)} delay=${stats.delayRmsDb.toFixed(1)}`);
    for (const r of stats.layers) {
      console.log(`  ${r.name.padEnd(10)} rms=${r.rmsDb.toFixed(1).padStart(6)}dB peak=${r.peakDb.toFixed(1).padStart(6)}dB gain=${r.gain}`);
    }
  }
  return { L: finalL, R: finalR, stats };
}
