// Composition definitions for the three Tank2Tank music options.
// Each track is fully deterministic (seeded noise + fixed score).

import {
  SR, n, hz, createSession, mixdown, mallet, lead, bass, epiano, organ, supersaw,
  brass, pluck, kick, snare, clap, hat, shaker, rim, tom, crash, riser,
} from './lib.mjs';

function chordNotes(list) {
  return list.map(n);
}

// ===========================================================================
// Option A — "Turbo Arcade" (124 BPM, E major, synth-funk + arcade)
// ===========================================================================
export function renderTurboArcade() {
  const bpm = 124;
  const bars = 32;
  const sess = createSession({ bpm, bars, tailSec: 6, swing: 0.06 });
  const step = sess.stepSec;
  const T = (bar, st) => sess.stepTime(bar, st);

  // Chord dictionary (voicings around middle C) + bass roots.
  const CH = {
    E: { notes: chordNotes(['E3', 'G#3', 'B3', 'D#4']), bass: n('E2') },
    B_Ds: { notes: chordNotes(['D#3', 'F#3', 'B3', 'D#4']), bass: n('D#2') },
    Csm7: { notes: chordNotes(['C#3', 'E3', 'G#3', 'B3']), bass: n('C#2') },
    A: { notes: chordNotes(['A2', 'C#3', 'E3', 'G#3']), bass: n('A1') },
    B: { notes: chordNotes(['B2', 'D#3', 'F#3', 'B3']), bass: n('B1') },
  };

  // 32-bar chord map: intro 4 | A1 8 | B 8 | A2 8 | turnaround 4.
  const A_PROG = [CH.E, CH.B_Ds, CH.Csm7, CH.A];
  const B_PROG = [CH.Csm7, CH.A, CH.E, CH.B];
  const TURN = [CH.A, CH.B, CH.Csm7, CH.B];
  const chordAt = [];
  for (let b = 0; b < 4; b++) chordAt.push(A_PROG[b % 4]);
  for (let b = 4; b < 12; b++) chordAt.push(A_PROG[(b - 4) % 4]);
  for (let b = 12; b < 20; b++) chordAt.push(B_PROG[(b - 12) % 4]);
  for (let b = 20; b < 28; b++) chordAt.push(A_PROG[(b - 20) % 4]);
  for (let b = 28; b < 32; b++) chordAt.push(TURN[b - 28]);

  const sectionOf = (bar) => {
    if (bar < 4) return 'intro';
    if (bar < 12) return 'A1';
    if (bar <20) return 'B';
    if (bar < 28) return 'A2';
    return 'turn';
  };

  // Lead hooks: arrays per 4-bar phrase: [barOffset, step, durSteps, noteName].
  const HOOK_A = [
    // Bar 1 (E)
    [0, 0, 2, 'E5'], [0, 3, 1, 'G#5'], [0, 4, 1, 'F#5'], [0, 6, 2, 'E5'], [0, 8, 1, 'B4'], [0, 10, 1, 'C#5'], [0, 12, 2, 'E5'], [0, 14, 2, 'F#5'],
    // Bar 2 (B/D#)
    [1, 0, 2, 'D#5'], [1, 3, 1, 'F#5'], [1, 4, 2, 'B5'], [1, 7, 1, 'G#5'], [1, 8, 1, 'F#5'], [1, 9, 1, 'E5'], [1, 10, 2, 'D#5'], [1, 12, 2, 'B4'], [1, 14, 2, 'C#5'],
    // Bar 3 (C#m7)
    [2, 0, 2, 'E5'], [2, 3, 1, 'G#5'], [2, 4, 2, 'B5'], [2, 7, 1, 'G#5'], [2, 8, 2, 'E5'], [2, 10, 1, 'C#5'], [2, 11, 1, 'E5'], [2, 12, 2, 'G#5'], [2, 14, 2, 'E5'],
    // Bar 4 (A)
    [3, 0, 2, 'C#5'], [3, 3, 1, 'E5'], [3, 4, 2, 'A5'], [3, 6, 1, 'G#5'], [3, 8, 2, 'E5'], [3, 10, 1, 'C#5'], [3, 12, 1, 'E5'], [3, 14, 2, 'B4'],
  ];
  const HOOK_B = [
    // B1 (C#m7)
    [0, 0, 3, 'B5'], [0, 4, 1, 'G#5'], [0, 6, 2, 'E5'], [0, 8, 1, 'F#5'], [0, 9, 1, 'G#5'], [0, 10, 2, 'B5'], [0, 12, 2, 'G#5'], [0, 14, 2, 'E5'],
    // B2 (A)
    [1, 0, 3, 'A5'], [1, 4, 1, 'E5'], [1, 6, 2, 'C#5'], [1, 8, 1, 'E5'], [1, 9, 1, 'F#5'], [1, 10, 2, 'A5'], [1, 12, 2, 'G#5'], [1, 14, 2, 'E5'],
    // B3 (E)
    [2, 0, 2, 'G#5'], [2, 3, 1, 'G#5'], [2, 4, 2, 'B5'], [2, 6, 1, 'G#5'], [2, 8, 2, 'F#5'], [2, 10, 1, 'E5'], [2, 11, 1, 'F#5'], [2, 12, 2, 'G#5'], [2, 14, 2, 'B5'],
    // B4 (B)
    [3, 0, 2, 'F#5'], [3, 3, 1, 'D#5'], [3, 4, 2, 'B4'], [3, 6, 1, 'D#5'], [3, 8, 2, 'F#5'], [3, 10, 2, 'A5'], [3, 12, 2, 'D#5'], [3, 14, 2, 'B4'],
  ];
  // Turnaround phrase (4 bars, chords A B C#m B) — reuses/varies hooks.
  const HOOK_TURN = [
    [0, 0, 2, 'C#5'], [0, 3, 1, 'E5'], [0, 4, 2, 'A5'], [0, 6, 1, 'G#5'], [0, 8, 2, 'E5'], [0, 10, 1, 'C#5'], [0, 12, 1, 'E5'], [0, 14, 2, 'B4'],
    [1, 0, 2, 'F#5'], [1, 3, 1, 'D#5'], [1, 4, 2, 'B4'], [1, 6, 1, 'D#5'], [1, 8, 2, 'F#5'], [1, 10, 2, 'A5'], [1, 12, 2, 'D#5'], [1, 14, 2, 'B4'],
    [2, 0, 2, 'E5'], [2, 3, 1, 'G#5'], [2, 4, 2, 'B5'], [2, 7, 1, 'G#5'], [2, 8, 2, 'E5'], [2, 10, 1, 'C#5'], [2, 11, 1, 'E5'], [2, 12, 2, 'G#5'], [2, 14, 2, 'B5'],
    [3, 0, 2, 'A5'], [3, 3, 1, 'F#5'], [3, 4, 2, 'D#5'], [3, 6, 1, 'F#5'], [3, 8, 2, 'B5'], [3, 10, 1, 'A5'], [3, 11, 1, 'F#5'], [3, 12, 4, 'B4'],
  ];

  const leadOpts = {
    wave: 'mixed', duty: 0.3, cutoff: 2600, envAmt: 1700, q: 1.15, attack: 0.005, decay: 0.13,
    sustain: 0.72, release: 0.08, vibDepth: 0.0032, vibRate: 5.6, vibDelay: 0.13, sub: 0.16, detune: 8, drive: 1.15,
  };

  // ---- Bass ----
  // Syncopated 16th-note synth-funk bass. Offsets in semitones from chord root.
  const BASS_A = [
    [0, 2, 0, 1.0], [2, 0.8, 0, 0.72], [3, 0.7, 12, 0.72], [5, 0.8, 0, 0.78], [6, 1.2, 12, 0.9],
    [8, 1.2, 0, 0.92], [10, 0.8, 12, 0.72], [11, 0.8, 7, 0.68], [13, 0.8, 0, 0.76], [14, 1.0, 12, 0.82],
  ];
  const BASS_B = [
    [0, 1.4, 0, 1.0], [2, 0.9, 12, 0.8], [4, 1.1, 0, 0.9], [6, 0.9, 12, 0.8], [8, 1.3, 0, 0.95],
    [10, 0.9, 12, 0.8], [11, 0.8, 7, 0.68], [12, 0.8, 0, 0.82], [14, 1.0, 12, 0.85],
  ];
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const sec = sectionOf(bar);
    const pat = sec === 'B' ? BASS_B : BASS_A;
    for (const [st, durSt, off, vel] of pat) {
      const f = hz(ch.bass + off);
      const opts = {
        style: 'funk', cutoff: 360, envAmt: 1500 + (off === 12 ? 450 : 0), envTau: 0.075, q: 1.5,
        attack: 0.004, decay: 0.09, sustain: 0.7, release: 0.05, drive: 1.35,
      };
      const s = bass(f, durSt * step * 0.86, opts);
      sess.noteAt('bass', T(bar, st), s, 0.72 * vel);
    }
  }

  // ---- Drums ----
  const kickHit = (bar, st, vel = 1) => {
    const t = T(bar, st);
    sess.recordKick(t);
    sess.noteAt('drums', t, kick({ pitchStart: 150, pitchEnd: 48, pitchTau: 0.032, ampTau: 0.21, click: 0.42, drive: 1.9 }), 0.86 * vel);
  };
  const snareHit = (bar, st, vel = 1) => sess.noteAt('drums', T(bar, st), snare({ tone: 190, tau: 0.1, gain: 1 }), 0.52 * vel);
  const clapHit = (bar, st, vel = 1) => sess.noteAt('drums', T(bar, st), clap({ tau: 0.11, gain: 1 }), 0.62 * vel);
  const hatC = (bar, st, vel = 1, pan = 0) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.02, length: 0.075, hp: 8200, gain: 0.5 }), 0.42 * vel, pan);
  const hatO = (bar, st, vel = 1, pan = 0.12) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.075, length: 0.2, hp: 7200, gain: 0.5 }), 0.44 * vel, pan);
  const shk = (bar, st, vel = 1, pan = -0.28) => sess.noteAt('perc', T(bar, st), shaker({ tau: 0.026, length: 0.085, gain: 0.42 }), 0.5 * vel, pan);
  const rimHit = (bar, st, vel = 1, pan = 0.3) => sess.noteAt('perc', T(bar, st), rim({ freq: 1680, tau: 0.01, gain: 0.55 }), 0.48 * vel, pan);
  const crashHit = (bar, vel = 1) => sess.noteAt('fx', T(bar, 0), crash({ tau: 0.5, length: 1.7, gain: 0.5 }), 0.55 * vel, -0.1);

  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    const isFillBar = bar === 11 || bar === 19 || bar === 27 || bar === 31;
    const intro = sec === 'intro';

    // Kick: four-on-floor + funky pickups.
    for (const st of [0, 4, 8, 12]) kickHit(bar, st, 1);
    if (bar % 2 === 1 && !isFillBar) kickHit(bar, 14, 0.62);
    if (bar % 4 === 2 || bar % 4 === 3) kickHit(bar, 10, 0.55);

    // Backbeat: clap + light snare layered.
    if (!intro || bar >= 2) {
      for (const st of [4, 12]) {
        clapHit(bar, st, 0.95);
        snareHit(bar, st, 0.6);
      }
    } else if (bar === 1) {
      snareHit(bar, 12, 0.45);
    }

    // Hats: 16th closed pattern with offbeat open hats.
    const openHatSteps = intro && bar < 2 ? [14] : [2, 6, 10, 14];
    for (let st = 0; st < 16; st++) {
      if (openHatSteps.includes(st)) {
        hatO(bar, st, st === 14 ? 0.85 : 1, 0.14);
      } else {
        const accent = st % 4 === 0 ? 0.7 : st % 2 === 0 ? 0.62 : 0.4;
        hatC(bar, st, accent, st % 2 === 0 ? 0.22 : -0.18);
      }
    }
    for (let st = 0; st < 16; st += 2) shk(bar, st, st % 4 === 0 ? 0.5 : 0.9, -0.3);
    // Percussion accents
    rimHit(bar, 7, 0.55, 0.35);
    rimHit(bar, 15, 0.45, -0.32);
    if (bar % 2 === 0) rimHit(bar, 11, 0.5, 0.3);

    // Fills + crashes at phrase edges.
    if (isFillBar) {
      for (let st = 12; st < 16; st++) {
        const v = 0.5 + (st - 12) * 0.16;
        snareHit(bar, st, v * 1.1);
      }
      sess.noteAt('perc', T(bar, 13), tom(hz(n('A2')), { gain: 0.9 }), 0.38, 0.25);
      sess.noteAt('perc', T(bar, 14.5), tom(hz(n('E2')), { gain: 0.9 }), 0.38, -0.2);
    }
    if (bar === 4 || bar === 12 || bar === 20 || bar === 28) crashHit(bar, bar === 4 ? 0.9 : 0.78);
    if (bar === 0) crashHit(bar, 0.45);
  }
  // Riser into each new section.
  for (const [bar, gain] of [[3, 0.5], [11, 0.48], [19, 0.48], [27, 0.42], [31, 0.55]]) {
    sess.noteAt('fx', T(bar, 0) - 0.05, riser(sess.barSec * 1.02, { gain }), 0.6, 0.1);
  }

  // ---- Chords: EP strums + supersaw stabs + soft pad ----
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const sec = sectionOf(bar);
    const intro = sec === 'intro';
    const notes = ch.notes;

    // Electric piano strummed comp: bar downbeat + step 8 re-hit.
    if (!(sec === 'intro' && bar < 2)) {
      for (let i = 0; i < notes.length; i++) {
        const t = T(bar, 0) + i * 0.012;
        sess.noteAt('epiano', t, epiano(hz(notes[i] + 12), 0.42, { tau: 0.55, index: 1.35, tine: 0.38, bell: 0.1 }), 0.25, -0.18 + i * 0.1);
      }
      for (let i = 0; i < notes.length; i++) {
        const t = T(bar, 8) + i * 0.009;
        sess.noteAt('epiano', t, epiano(hz(notes[i] + 12), 0.28, { tau: 0.4, index: 1.2, tine: 0.35, bell: 0.08 }), 0.17, -0.18 + i * 0.1);
      }
    }

    // Funky supersaw chord stabs on off-beats.
    const stabSteps = intro ? (bar < 2 ? [6, 14] : [2, 6, 10, 14]) : [2, 6, 10, 14];
    for (const st of stabSteps) {
      const dur = st === 14 ? 0.11 : 0.09;
      const vel = st === 6 || st === 14 ? 1 : 0.82;
      for (const note of notes) {
        const pair = supersaw(hz(note + 12), dur, {
          attack: 0.003, decay: 0.08, sustain: 0.22, release: 0.055, cutoff: 3000, envAmt: 1900, q: 1.0,
          detune: 10, voices: 3, spread: 0.65, drive: 1.05,
        });
        sess.stereoAt('chords', T(bar, st), pair, 0.115 * vel);
      }
    }

    // Warm sustain pad (brass-ish) low in the mix.
    const padDur = sess.barSec * 0.94;
    for (const note of notes) {
      const s = brass(hz(note), padDur, { cutoff: 900, envAmt: 650, q: 0.9, attack: 0.05, decay: 0.3, sustain: 0.72, release: 0.25, detune: 6 });
      sess.noteAt('pad', T(bar, 0), s, 0.075, (note % 3 - 1) * 0.35);
    }
  }

  // ---- Sparkle arp (pluck) ----
  const ARP_STEPS = [0, 3, 6, 8, 11, 14];
  const ARP_IDX = [0, 2, 1, 3, 2, 1];
  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    const notes = chordAt[bar].notes;
    const arpGain = sec === 'intro' ? 0.16 : sec === 'B' ? 0.12 : 0.13;
    for (let i = 0; i < ARP_STEPS.length; i++) {
      const st = ARP_STEPS[i];
      const note = notes[ARP_IDX[i] % notes.length] + 24;
      const s = pluck(hz(note), 0.16, { wave: 'pulse', duty: 0.34, cutoff: 3200, envAmt: 2600, q: 1.2, tau: 0.11 });
      sess.noteAt('arp', T(bar, st), s, arpGain, 0.26);
    }
  }
  // Soft high bell echo on the hook's long notes in B and A2.
  const addBellForHook = (startBar, hook) => {
    for (const [bo, st, durSt, name] of hook) {
      if (durSt >= 2) {
        const note = n(name) + 12;
        const s = mallet(hz(note), 0.5, { kind: 'kalimba', tau: 0.22, ratio: 3, index: 1.1, click: 0.03 });
        sess.noteAt('bell', T(startBar + bo, st) + 0.01, s, 0.14, -0.25);
      }
    }
  };

  // ---- Lead melody ----
  const playHook = (startBar, hook, opts = {}) => {
    const { gain = 1, octaveDouble = false, bell = false } = opts;
    for (const [bo, st, durSt, name] of hook) {
      const bar = startBar + bo;
      const durSec = durSt * step * 0.93;
      const f = hz(name);
      const s = lead(f, durSec, leadOpts);
      sess.noteAt('lead', T(bar, st), s, 0.5 * gain, 0);
      if (octaveDouble) {
        const s2 = lead(f * 2, durSec * 0.95, { ...leadOpts, cutoff: 3000, envAmt: 1200, sub: 0, drive: 1.05 });
        sess.noteAt('lead', T(bar, st) + 0.004, s2, 0.17 * gain, 0.22);
      }
    }
    if (bell) addBellForHook(startBar, hook);
  };
  playHook(4, HOOK_A, { gain: 1 });
  playHook(8, HOOK_A, { gain: 1 });
  playHook(12, HOOK_B, { gain: 1.02, bell: true });
  playHook(16, HOOK_B, { gain: 1.02, octaveDouble: true });
  playHook(20, HOOK_A, { gain: 1, bell: true });
  playHook(24, HOOK_A, { gain: 1, octaveDouble: true, bell: true });
  playHook(28, HOOK_TURN, { gain: 1.02, octaveDouble: true });

  const mix = mixdown(sess, {
    drums: { gain: 0.9 },
    perc: { gain: 1.7, reverb: 0.15 },
    bass: { gain: 0.82, sidechain: { depth: 0.26, tau: 0.075, attack: 0.004 } },
    chords: { gain: 3.0, reverb: 0.18, delay: 0.06, sidechain: { depth: 0.16, tau: 0.08, attack: 0.005 } },
    epiano: { gain: 1.5, reverb: 0.28, delay: 0.12, sidechain: { depth: 0.12, tau: 0.08, attack: 0.005 } },
    pad: { gain: 1.6, reverb: 0.32, sidechain: { depth: 0.14, tau: 0.1, attack: 0.005 } },
    arp: { gain: 1.7, reverb: 0.24, delay: 0.28 },
    lead: { gain: 0.8, reverb: 0.2, delay: 0.22 },
    bell: { gain: 1.8, reverb: 0.34, delay: 0.3 },
    fx: { gain: 1.2, reverb: 0.25 },
  }, {
    name: 'Turbo Arcade',
    reverb: { room: 0.82, damp: 0.28, wetScale: 1 },
    delay: { delaySec: step * 3, feedback: 0.34, repeats: 3, toneHz: 3800 },
    targetRmsDb: -14.3,
    ceilingDb: -0.9,
    delayReturn: 0.9,
    reverbReturn: 1.0,
  });
  return {
    ...mix,
    meta: {
      slug: 'turbo-arcade',
      title: 'Turbo Arcade',
      tagline: 'Synth-funk + arcade hook · 124 BPM · E major',
      vibe: 'Bouncy four-on-the-floor groove, funky syncopated bass and a bright mixed-wave lead hook. The most danceable / playful option.',
      bpm,
      key: 'E major',
      bars,
      loopSec: sess.loopSec,
    },
  };
}

// ===========================================================================
// Option B — "Sunny Circuit" (118 BPM, A major, tropical house / nu-disco)
// ===========================================================================
export function renderSunnyCircuit() {
  const bpm = 118;
  const bars = 28;
  const sess = createSession({ bpm, bars, tailSec: 6, swing: 0.045 });
  const step = sess.stepSec;
  const T = (bar, st) => sess.stepTime(bar, st);

  const CH = {
    A: { notes: chordNotes(['A3', 'C#4', 'E4', 'B4']), bass: n('A1') },
    EGs: { notes: chordNotes(['G#3', 'B3', 'E4', 'G#4']), bass: n('G#1') },
    Fsm7: { notes: chordNotes(['F#3', 'A3', 'C#4', 'E4']), bass: n('F#1') },
    D: { notes: chordNotes(['D3', 'F#3', 'A3', 'C#4']), bass: n('D2') },
    Bm7: { notes: chordNotes(['B2', 'D3', 'F#3', 'A3']), bass: n('B1') },
    E7: { notes: chordNotes(['E3', 'G#3', 'B3', 'D4']), bass: n('E2') },
  };
  const PROG_INTRO = [CH.A, CH.EGs, CH.Fsm7, CH.D];
  const PROG_A = [CH.A, CH.EGs, CH.Fsm7, CH.D, CH.A, CH.EGs, CH.Bm7, CH.E7];
  const PROG_B = [CH.Fsm7, CH.D, CH.A, CH.E7, CH.Fsm7, CH.D, CH.A, CH.E7];
  const chordAt = [...PROG_INTRO, ...PROG_A, ...PROG_B, ...PROG_A];
  const sectionOf = (bar) => (bar < 4 ? 'intro' : bar < 12 ? 'A1' : bar < 20 ? 'B' : 'A2');

  // ---- Bass: bouncy off-beat tropical-house pulse ----
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const sec = sectionOf(bar);
    const bassRoot = ch.bass;
    const hits = [
      [2, 1.5, 0, 1.0],
      [6, 1.5, 0, 0.94],
      [10, 1.4, sec === 'B' || bar % 2 === 1 ? 12 : 0, 0.88],
      [14, 1.3, 0, 0.95],
    ];
    if (bar % 4 === 3) hits.push([15, 0.75, 7, 0.55]);
    if (sec === 'B' || sec === 'A2') hits.push([0, 1.0, 0, 0.55]);
    for (const [st, durSt, off, vel] of hits) {
      const f = hz(bassRoot + off);
      const s = bass(f, durSt * step * 0.82, {
        style: 'house', cutoff: 260, envAmt: 0, q: 0.9, attack: 0.006, decay: 0.16, sustain: 0.72, release: 0.07,
      });
      sess.noteAt('bass', T(bar, st), s, 0.68 * vel);
    }
  }

  // ---- Drums ----
  const kickHit = (bar, st, vel = 1) => {
    const t = T(bar, st);
    sess.recordKick(t);
    sess.noteAt('drums', t, kick({ pitchStart: 138, pitchEnd: 49, pitchTau: 0.04, ampTau: 0.2, click: 0.32, drive: 1.55 }), 0.82 * vel);
  };
  const clapHit = (bar, st, vel = 1) => sess.noteAt('drums', T(bar, st), clap({ tau: 0.1, gain: 0.9 }), 0.52 * vel);
  const snareHit = (bar, st, vel = 1) => sess.noteAt('drums', T(bar, st), snare({ tone: 205, tau: 0.085, gain: 1 }), 0.36 * vel);
  const hatC = (bar, st, vel = 1, pan = 0) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.017, length: 0.065, hp: 8400, gain: 0.45, metallic: 0.2 }), 0.34 * vel, pan);
  const hatO = (bar, st, vel = 1, pan = 0.16) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.06, length: 0.17, hp: 7000, gain: 0.45, metallic: 0.2 }), 0.34 * vel, pan);
  const shk = (bar, st, vel = 1, pan = -0.26) => sess.noteAt('perc', T(bar, st), shaker({ tau: 0.024, length: 0.08, gain: 0.42 }), 0.58 * vel, pan);
  const congaLo = (bar, st, vel = 1, pan = -0.3) => sess.noteAt('perc', T(bar, st), tom(185, { gain: 0.75, ampTau: 0.13, pitchTau: 0.03, length: 0.26 }), 0.42 * vel, pan);
  const congaHi = (bar, st, vel = 1, pan = 0.32) => sess.noteAt('perc', T(bar, st), tom(285, { gain: 0.7, ampTau: 0.1, pitchTau: 0.025, length: 0.2 }), 0.36 * vel, pan);
  const rimHit = (bar, st, vel = 1, pan = 0.28) => sess.noteAt('perc', T(bar, st), rim({ freq: 1520, tau: 0.011, gain: 0.5 }), 0.45 * vel, pan);
  const crashHit = (bar, vel = 1) => sess.noteAt('fx', T(bar, 0), crash({ tau: 0.48, length: 1.6, gain: 0.48, hp: 4600 }), 0.5 * vel, -0.12);

  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    const intro = sec === 'intro';
    const lightIntro = bar < 2;
    const fillBar = bar === 11 || bar === 19 || bar === 27;

    for (const st of [0, 4, 8, 12]) kickHit(bar, st, st === 0 ? 1 : 0.95);
    if (!lightIntro) {
      for (const st of [4, 12]) {
        clapHit(bar, st, 0.95);
        snareHit(bar, st, 0.55);
      }
    }
    // Hats / shaker: steady 16th shaker with off-beat open hats.
    for (let st = 0; st < 16; st++) {
      if (st % 4 === 2) {
        if (!lightIntro) hatO(bar, st, st === 2 ? 0.8 : 1, 0.18);
      } else {
        const accent = st % 4 === 0 ? 0.55 : st % 2 === 0 ? 0.65 : 0.35;
        if (!lightIntro || st % 2 === 0) hatC(bar, st, accent, st % 2 === 0 ? 0.2 : -0.16);
      }
      shk(bar, st, st % 4 === 0 ? 0.35 : st % 2 === 0 ? 0.72 : 1.0, -0.3);
    }
    // 3-3-2 tropical percussion bed.
    congaLo(bar, 3, 0.9, -0.3);
    congaHi(bar, 6, 0.75, 0.32);
    congaLo(bar, 10, 0.8, -0.26);
    congaHi(bar, 13, 0.85, 0.3);
    rimHit(bar, 7, 0.65, 0.28);
    rimHit(bar, 15, 0.55, -0.25);
    if (!lightIntro) rimHit(bar, 11, 0.5, 0.22);

    if (fillBar) {
      for (let st = 12; st < 16; st++) snareHit(bar, st, 0.55 + (st - 12) * 0.17);
      sess.noteAt('perc', T(bar, 13.5), tom(hz(n('E2')), { gain: 0.85, ampTau: 0.16 }), 0.36, 0.25);
      sess.noteAt('perc', T(bar, 14.5), tom(hz(n('A2')), { gain: 0.85, ampTau: 0.14 }), 0.36, -0.22);
    }
    if (!lightIntro && (bar === 4 || bar === 12 || bar === 20)) crashHit(bar, bar === 12 ? 0.95 : 0.8);
    if (bar === 0) crashHit(bar, 0.35);
  }
  for (const [bar, gain] of [[3, 0.42], [11, 0.44], [19, 0.44], [27, 0.48]]) {
    sess.noteAt('fx', T(bar, 0) - 0.05, riser(sess.barSec * 1.02, { gain, f0: 700, f1: 6000 }), 0.5, 0.1);
  }

  // ---- Chords: EP / organ offbeat stabs + warm pad ----
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const sec = sectionOf(bar);
    const lightIntro = sec === 'intro' && bar < 2;
    const notes = ch.notes;

    // Classic off-beat chord skank (EP + organ).
    const stabSteps = sec === 'intro' ? [2, 6, 10, 14] : [2, 6, 10, 14];
    if (!(lightIntro && bar === 0)) {
      for (const st of stabSteps) {
        const vel = st === 6 || st === 14 ? 1 : 0.82;
        for (let i = 0; i < notes.length; i++) {
          const note = notes[i];
          // Organ stab (bright)
          const org = organ(hz(note + 12), 0.11, { attack: 0.003, decay: 0.08, sustain: 0.32, release: 0.05, bright: 0.9 });
          sess.noteAt('organ', T(bar, st), org, 0.12 * vel, -0.15 + i * 0.12);
          // Rounded EP layer (warm)
          const epS = epiano(hz(note + 12), 0.2, { tau: 0.32, index: 1.15, tine: 0.3, bell: 0.08 });
          sess.noteAt('epiano', T(bar, st), epS, 0.17 * vel, 0.18 - i * 0.1);
        }
      }
    }
    // Also soft EP chord on downbeat for warmth on every bar (skip light intro).
    if (!lightIntro) {
      for (let i = 0; i < notes.length; i++) {
        const epS = epiano(hz(notes[i]), 0.38, { tau: 0.65, index: 1.2, tine: 0.28, bell: 0.06 });
        sess.noteAt('epiano', T(bar, 0) + i * 0.008, epS, 0.19, -0.2 + i * 0.12);
      }
    }
    // Warm pad bed.
    const padDur = sess.barSec * 0.96;
    for (const note of notes) {
      const s = brass(hz(note), padDur, { cutoff: 850, envAmt: 500, q: 0.85, attack: 0.09, decay: 0.35, sustain: 0.75, release: 0.3, detune: 7 });
      sess.noteAt('pad', T(bar, 0), s, 0.07, (note % 4 - 1.5) * 0.28);
    }
  }

  // ---- Marimba arpeggio bed ----
  const ARP_STEPS = [0, 2, 3, 5, 6, 8, 10, 11, 13, 14];
  const ARP_IDX = [0, 1, 2, 1, 3, 2, 1, 0, 2, 3];
  for (let bar = 0; bar < bars; bar++) {
    const notes = chordAt[bar].notes;
    const sec = sectionOf(bar);
    const g = sec === 'intro' ? 0.18 : sec === 'B' ? 0.12 : 0.11;
    for (let i = 0; i < ARP_STEPS.length; i++) {
      const st = ARP_STEPS[i];
      const note = notes[ARP_IDX[i] % notes.length] + 24;
      const s = mallet(hz(note), 0.24, { kind: 'marimba', tau: 0.09, ratio: 4, index: 2.0, click: 0.04 });
      sess.noteAt('arp', T(bar, st), s, g, i % 2 === 0 ? 0.3 : -0.26);
    }
  }

  // ---- Steel-drum lead hooks ----
  const HOOK_A1 = [
    // A (first 4 bars)
    [0, 0, 1, 'E5'], [0, 3, 1, 'C#5'], [0, 6, 1, 'E5'], [0, 8, 1, 'F#5'], [0, 11, 1, 'E5'], [0, 14, 2, 'C#5'],
    [1, 0, 1, 'B4'], [1, 3, 1, 'G#4'], [1, 6, 1, 'B4'], [1, 8, 1, 'C#5'], [1, 11, 1, 'B4'], [1, 14, 2, 'G#4'],
    [2, 0, 1, 'A4'], [2, 3, 1, 'C#5'], [2, 6, 1, 'F#5'], [2, 8, 1, 'E5'], [2, 11, 1, 'C#5'], [2, 14, 2, 'A4'],
    [3, 0, 1, 'F#5'], [3, 3, 1, 'E5'], [3, 6, 1, 'D5'], [3, 8, 1, 'B4'], [3, 11, 1, 'D5'], [3, 14, 2, 'F#5'],
    // A (second 4 bars: A, E/G#, Bm7, E7)
    [4, 0, 1, 'E5'], [4, 3, 1, 'C#5'], [4, 6, 1, 'E5'], [4, 8, 1, 'A5'], [4, 11, 1, 'G#5'], [4, 14, 2, 'E5'],
    [5, 0, 1, 'B4'], [5, 3, 1, 'G#4'], [5, 6, 1, 'B4'], [5, 8, 1, 'E5'], [5, 11, 1, 'B4'], [5, 14, 2, 'G#4'],
    [6, 0, 1, 'F#5'], [6, 3, 1, 'D5'], [6, 6, 1, 'B4'], [6, 8, 1, 'D5'], [6, 11, 1, 'F#5'], [6, 14, 2, 'D5'],
    [7, 0, 1, 'E5'], [7, 3, 1, 'G#4'], [7, 6, 1, 'B4'], [7, 8, 1, 'D5'], [7, 11, 1, 'E5'], [7, 14, 2, 'B4'],
  ];
  const HOOK_INTRO = HOOK_A1.slice(0, 24); // first 4 bars only
  const HOOK_B = [
    // F#m
    [0, 0, 2, 'C#5'], [0, 2, 2, 'F#5'], [0, 4, 2, 'A5'], [0, 6, 2, 'G#5'], [0, 8, 2, 'F#5'], [0, 10, 2, 'E5'], [0, 12, 4, 'C#5'],
    // D
    [1, 0, 2, 'D5'], [1, 2, 2, 'F#5'], [1, 4, 2, 'A5'], [1, 6, 2, 'B5'], [1, 8, 2, 'A5'], [1, 10, 2, 'F#5'], [1, 12, 4, 'E5'],
    // A
    [2, 0, 2, 'E5'], [2, 2, 2, 'A5'], [2, 4, 2, 'G#5'], [2, 6, 2, 'F#5'], [2, 8, 2, 'E5'], [2, 10, 2, 'C#5'], [2, 12, 4, 'E5'],
    // E7
    [3, 0, 2, 'B4'], [3, 2, 2, 'E5'], [3, 4, 2, 'G#5'], [3, 6, 2, 'F#5'], [3, 8, 2, 'E5'], [3, 10, 2, 'D5'], [3, 12, 4, 'B4'],
    // F#m
    [4, 0, 2, 'C#5'], [4, 2, 2, 'F#5'], [4, 4, 2, 'A5'], [4, 6, 2, 'B5'], [4, 8, 2, 'A5'], [4, 10, 2, 'G#5'], [4, 12, 4, 'F#5'],
    // D
    [5, 0, 2, 'D5'], [5, 2, 2, 'F#5'], [5, 4, 2, 'A5'], [5, 6, 2, 'G#5'], [5, 8, 2, 'F#5'], [5, 10, 2, 'E5'], [5, 12, 4, 'D5'],
    // A
    [6, 0, 2, 'E5'], [6, 2, 2, 'A5'], [6, 4, 2, 'C#6'], [6, 6, 2, 'B5'], [6, 8, 2, 'A5'], [6, 10, 2, 'E5'], [6, 12, 4, 'C#5'],
    // E7 (turn back to A)
    [7, 0, 2, 'B4'], [7, 2, 2, 'E5'], [7, 4, 2, 'G#5'], [7, 6, 2, 'A5'], [7, 8, 2, 'G#5'], [7, 10, 2, 'F#5'], [7, 12, 4, 'E5'],
  ];

  const playSteel = (startBar, hook, opts = {}) => {
    const { gain = 1, double = false, marimba = false } = opts;
    for (const [bo, st, durSt, name] of hook) {
      const bar = startBar + bo;
      const t = T(bar, st);
      const ring = Math.min(0.95, Math.max(0.34, durSt * step * 1.35));
      const steel = mallet(hz(name), ring, { kind: 'steel', tau: 0.24, click: 0.06 });
      sess.noteAt('steel', t, steel, 0.55 * gain, 0.04);
      if (durSt >= 2) {
        // Softer marimba body an octave down reinforces the melody.
        const mar = mallet(hz(n(name) - 12), ring * 0.8, { kind: 'marimba', tau: 0.17, ratio: 4, index: 1.8, click: 0.03 });
        sess.noteAt('steel', t, mar, 0.22 * gain, -0.2);
      }
      if (double) {
        const hi = mallet(hz(n(name) + 12), ring * 0.8, { kind: 'kalimba', tau: 0.2, ratio: 3, index: 1.0, click: 0.02 });
        sess.noteAt('bell', t + 0.006, hi, 0.15 * gain, 0.28);
      }
      if (marimba) {
        const m2 = mallet(hz(n(name)), ring * 0.6, { kind: 'marimba', tau: 0.1, ratio: 4, index: 2.2, click: 0.04 });
        sess.noteAt('arp', t + 0.01, m2, 0.12 * gain, 0.15);
      }
    }
  };
  // Intro: marimba plays the first 4 bars quietly (no steel).
  for (const [bo, st, durSt, name] of HOOK_INTRO) {
    const s = mallet(hz(name), Math.min(0.7, durSt * step * 1.3), { kind: 'marimba', tau: 0.16, ratio: 4, index: 2.0, click: 0.04 });
    sess.noteAt('steel', T(bo, st), s, 0.34, 0.08);
  }
  playSteel(4, HOOK_A1, { gain: 1, double: false, marimba: true });
  playSteel(12, HOOK_B, { gain: 1.02, double: false, marimba: false });
  playSteel(20, HOOK_A1, { gain: 1, double: true, marimba: true });

  const mix = mixdown(sess, {
    drums: { gain: 0.9 },
    perc: { gain: 1.85, reverb: 0.15 },
    bass: { gain: 2.0, sidechain: { depth: 0.2, tau: 0.07, attack: 0.006 } },
    epiano: { gain: 1.5, reverb: 0.24, delay: 0.1, sidechain: { depth: 0.1, tau: 0.08, attack: 0.006 } },
    organ: { gain: 3.1, reverb: 0.2, delay: 0.14, sidechain: { depth: 0.12, tau: 0.08, attack: 0.006 } },
    pad: { gain: 1.9, reverb: 0.35, sidechain: { depth: 0.12, tau: 0.1, attack: 0.006 } },
    arp: { gain: 2.1, reverb: 0.26, delay: 0.2 },
    steel: { gain: 0.95, reverb: 0.26, delay: 0.24 },
    bell: { gain: 2.0, reverb: 0.34, delay: 0.28 },
    fx: { gain: 1.5, reverb: 0.22 },
  }, {
    name: 'Sunny Circuit',
    reverb: { room: 0.83, damp: 0.26, wetScale: 1 },
    delay: { delaySec: step * 3, feedback: 0.32, repeats: 3, toneHz: 4200 },
    targetRmsDb: -14.4,
    ceilingDb: -0.9,
    delayReturn: 0.95,
    reverbReturn: 1.0,
  });
  return {
    ...mix,
    meta: {
      slug: 'sunny-circuit',
      title: 'Sunny Circuit',
      tagline: 'Tropical house + steel-drum hook · 118 BPM · A major',
      vibe: 'Warm off-beat house bounce, congas and shakers, with a sunny steel-drum melody and marimba sparkle. Light, breezy and instantly hummable.',
      bpm,
      key: 'A major',
      bars,
      loopSec: sess.loopSec,
    },
  };
}

// ===========================================================================
// Option C — "Pixel Pursuit" (138 BPM, B minor, synthwave / chiptune arcade racer)
// ===========================================================================
export function renderPixelPursuit() {
  const bpm = 138;
  const bars = 32;
  const sess = createSession({ bpm, bars, tailSec: 6, swing: 0 });
  const step = sess.stepSec;
  const T = (bar, st) => sess.stepTime(bar, st);

  const CH = {
    Bm: { notes: chordNotes(['B2', 'F#3', 'B3', 'D4']), bass: n('B1') },
    G: { notes: chordNotes(['G2', 'D3', 'G3', 'B3']), bass: n('G1') },
    D: { notes: chordNotes(['D3', 'A3', 'D4', 'F#4']), bass: n('D2') },
    A: { notes: chordNotes(['A2', 'E3', 'A3', 'C#4']), bass: n('A1') },
  };
  const PROG_A = [CH.Bm, CH.G, CH.D, CH.A];
  const PROG_B = [CH.G, CH.A, CH.Bm, CH.D, CH.G, CH.A, CH.Bm, CH.A];
  const PROG_TURN = [CH.G, CH.A, CH.Bm, CH.A];
  const chordAt = [
    ...PROG_A, // 0-3 intro
    ...PROG_A, ...PROG_A, // 4-11 A1
    ...PROG_B, // 12-19 B
    ...PROG_A, ...PROG_A, // 20-27 A2
    ...PROG_TURN, // 28-31 turnaround
  ];
  const sectionOf = (bar) => (bar < 4 ? 'intro' : bar < 12 ? 'A1' : bar < 20 ? 'B' : bar < 28 ? 'A2' : 'turn');

  // ---- Driving synthwave bass (eighth-note pulse + 16th pickups) ----
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const root = ch.bass;
    const sec = sectionOf(bar);
    const intro = sec === 'intro';
    // 8th-note pulse with octave sparkle.
    const pattern = [];
    for (let st = 0; st < 16; st += 2) pattern.push([st, 1.55, 0, st === 0 || st === 8 ? 1 : 0.86]);
    if (bar % 2 === 1) pattern.push([15, 0.7, 12, 0.55]);
    if (sec === 'B' || sec === 'A2' || sec === 'turn') pattern.push([7, 0.7, 12, 0.6]);
    if (intro && bar < 2) {
      // lighter intro bass: quarter notes only in the first two bars
      for (let st = 0; st < 16; st += 4) {
        const s = bass(hz(root), 3.2 * step, {
          style: 'synthwave', cutoff: 280, envAmt: 1100, envTau: 0.09, q: 1.5, attack: 0.004, decay: 0.12, sustain: 0.65, release: 0.06, drive: 1.25,
        });
        sess.noteAt('bass', T(bar, st), s, 0.62);
      }
      continue;
    }
    for (const [st, durSt, off, vel] of pattern) {
      const s = bass(hz(root + off), durSt * step * 0.84, {
        style: 'synthwave', cutoff: 320, envAmt: 1350, envTau: 0.085, q: 1.5, attack: 0.004, decay: 0.1, sustain: 0.68, release: 0.05, drive: 1.3,
      });
      sess.noteAt('bass', T(bar, st), s, 0.62 * vel);
    }
  }

  // ---- Drums ----
  const kickHit = (bar, st, vel = 1) => {
    const t = T(bar, st);
    sess.recordKick(t);
    sess.noteAt('drums', t, kick({ pitchStart: 170, pitchEnd: 44, pitchTau: 0.03, ampTau: 0.24, click: 0.5, drive: 2.1 }), 0.86 * vel);
  };
  const snareHit = (bar, st, vel = 1) => {
    sess.noteAt('snare', T(bar, st), snare({ tone: 185, tau: 0.11, hp: 1500, noiseGain: 0.95, gain: 1 }), 0.62 * vel);
    sess.noteAt('snare', T(bar, st), clap({ tau: 0.09, gain: 0.8 }), 0.28 * vel);
  };
  const hatC = (bar, st, vel = 1, pan = 0) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.016, length: 0.06, hp: 8600, gain: 0.46, metallic: 0.3 }), 0.36 * vel, pan);
  const hatO = (bar, st, vel = 1, pan = 0.14) => sess.noteAt('drums', T(bar, st), hat({ tau: 0.055, length: 0.16, hp: 7400, gain: 0.46, metallic: 0.3 }), 0.34 * vel, pan);
  const crashHit = (bar, vel = 1) => sess.noteAt('fx', T(bar, 0), crash({ tau: 0.55, length: 1.8, gain: 0.52, hp: 4000 }), 0.55 * vel, -0.1);

  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    const intro = sec === 'intro';
    const fillBar = bar === 11 || bar === 19 || bar === 27 || bar === 31;

    // Kick: four-on-floor + galloping extra 16ths.
    for (const st of [0, 4, 8, 12]) kickHit(bar, st, 1);
    if (bar % 2 === 1) kickHit(bar, 14, 0.62);
    if (sec === 'B' || sec === 'A2' || sec === 'turn') kickHit(bar, 10, 0.6);

    // Snare on 2 & 4.
    if (!(intro && bar < 2)) {
      for (const st of [4, 12]) snareHit(bar, st, 0.95);
    } else {
      snareHit(bar, 12, 0.6);
    }
    // Hats: 16th drive with offbeat open hats.
    for (let st = 0; st < 16; st++) {
      if (st % 4 === 2 && !(intro && bar < 2)) {
        hatO(bar, st, st === 2 ? 0.8 : 1, 0.16);
      } else if (!(intro && bar < 2) || st % 2 === 0) {
        const accent = st % 4 === 0 ? 0.62 : st % 2 === 0 ? 0.68 : 0.42;
        hatC(bar, st, accent, st % 2 === 0 ? 0.2 : -0.18);
      }
    }
    // Percussion: rim ticks and syncopated toms.
    sess.noteAt('perc', T(bar, 7), rim({ freq: 1750, tau: 0.01, gain: 0.5 }), 0.42, 0.3);
    sess.noteAt('perc', T(bar, 15), rim({ freq: 1600, tau: 0.01, gain: 0.5 }), 0.36, -0.3);
    if (bar % 2 === 1) sess.noteAt('perc', T(bar, 3), rim({ freq: 1600, tau: 0.01, gain: 0.5 }), 0.36, 0.3);

    if (fillBar) {
      // Snare roll + toms fill.
      for (let st = 12; st < 16; st++) {
        snareHit(bar, st, 0.5 + (st - 12) * 0.16);
      }
      sess.noteAt('perc', T(bar, 12), tom(hz(n('D2')), { gain: 0.9, ampTau: 0.16 }), 0.42, 0.3);
      sess.noteAt('perc', T(bar, 13), tom(hz(n('B1')), { gain: 0.9, ampTau: 0.15 }), 0.42, -0.24);
      sess.noteAt('perc', T(bar, 14), tom(hz(n('G1')), { gain: 0.9, ampTau: 0.16 }), 0.42, 0.18);
    }
    if (bar === 4 || bar === 12 || bar === 20 || bar === 28) crashHit(bar, bar === 12 ? 1 : 0.85);
    if (bar === 0) crashHit(bar, 0.4);
  }
  for (const [bar, gain] of [[3, 0.5], [11, 0.46], [19, 0.48], [27, 0.46], [31, 0.52]]) {
    sess.noteAt('fx', T(bar, 0) - 0.05, riser(sess.barSec * 1.02, { gain, f0: 600, f1: 7500 }), 0.5, 0.1);
  }

  // ---- 16th-note synth arpeggio ----
  const ARP_IDX = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 2, 3, 2];
  for (let bar = 0; bar < bars; bar++) {
    const sec = sectionOf(bar);
    const notes = chordAt[bar].notes;
    const tones = [notes[0] + 24, notes[1] + 24, notes[2] + 24, notes[3] + 24];
    const gainBase = sec === 'intro' ? 0.2 : sec === 'B' ? 0.13 : 0.12;
    for (let st = 0; st < 16; st++) {
      const idx = ARP_IDX[st] % tones.length;
      const note = tones[idx];
      const s = pluck(hz(note), 0.11, { wave: 'saw', cutoff: 2600, envAmt: 2400, q: 1.3, tau: 0.07 });
      sess.noteAt('arp', T(bar, st), s, gainBase * (st % 4 === 0 ? 1.1 : 0.85), st % 2 === 0 ? 0.35 : -0.35);
    }
  }

  // ---- Supersaw chord stabs + pad ----
  for (let bar = 0; bar < bars; bar++) {
    const ch = chordAt[bar];
    const sec = sectionOf(bar);
    const notes = ch.notes;
    const intro = sec === 'intro';
    const stabSteps = intro ? (bar < 2 ? [6, 14] : [2, 6, 10, 14]) : [0, 3, 6, 10, 14];
    for (const st of stabSteps) {
      const vel = st === 6 || st === 14 ? 1 : 0.78;
      for (const note of notes) {
        const pair = supersaw(hz(note + 12), st === 0 ? 0.16 : 0.1, {
          attack: 0.004, decay: 0.1, sustain: 0.28, release: 0.06, cutoff: 2800, envAmt: 2200, q: 1.1,
          detune: 11, voices: 3, spread: 0.7, drive: 1.08,
        });
        sess.stereoAt('chords', T(bar, st), pair, 0.12 * vel);
      }
    }
    // Warm sustained pad (wider in B / A2).
    const padDur = sess.barSec * 0.95;
    const padGain = sec === 'intro' ? 0.06 : sec === 'B' ? 0.1 : 0.085;
    for (const note of notes) {
      const s = brass(hz(note), padDur, { cutoff: 1000, envAmt: 700, q: 0.9, attack: 0.06, decay: 0.3, sustain: 0.74, release: 0.22, detune: 7 });
      sess.noteAt('pad', T(bar, 0), s, padGain, (note % 4 - 1.5) * 0.3);
    }
  }

  // ---- Chiptune lead hooks ----
  const HOOK_A = [
    // Bm
    [0, 0, 2, 'F#5'], [0, 2, 1, 'F#5'], [0, 3, 1, 'G5'], [0, 4, 2, 'F#5'], [0, 6, 2, 'E5'], [0, 8, 2, 'D5'], [0, 10, 1, 'E5'], [0, 11, 1, 'F#5'], [0, 12, 4, 'D5'],
    // G
    [1, 0, 2, 'B4'], [1, 2, 1, 'D5'], [1, 3, 1, 'E5'], [1, 4, 2, 'D5'], [1, 6, 2, 'B4'], [1, 8, 2, 'G4'], [1, 10, 1, 'A4'], [1, 11, 1, 'B4'], [1, 12, 4, 'D5'],
    // D
    [2, 0, 2, 'A4'], [2, 2, 1, 'D5'], [2, 3, 1, 'E5'], [2, 4, 2, 'F#5'], [2, 6, 2, 'A5'], [2, 8, 2, 'G5'], [2, 10, 1, 'F#5'], [2, 11, 1, 'E5'], [2, 12, 4, 'F#5'],
    // A
    [3, 0, 2, 'E5'], [3, 2, 1, 'C#5'], [3, 3, 1, 'D5'], [3, 4, 2, 'E5'], [3, 6, 2, 'A5'], [3, 8, 2, 'G5'], [3, 10, 1, 'F#5'], [3, 11, 1, 'E5'], [3, 12, 2, 'C#5'], [3, 14, 2, 'E5'],
  ];
  const HOOK_B = [
    // G
    [0, 0, 2, 'D5'], [0, 2, 2, 'G5'], [0, 4, 2, 'B5'], [0, 6, 2, 'A5'], [0, 8, 2, 'G5'], [0, 10, 2, 'F#5'], [0, 12, 4, 'E5'],
    // A
    [1, 0, 2, 'E5'], [1, 2, 2, 'A5'], [1, 4, 2, 'B5'], [1, 6, 2, 'A5'], [1, 8, 2, 'F#5'], [1, 10, 2, 'E5'], [1, 12, 4, 'C#5'],
    // Bm
    [2, 0, 2, 'D5'], [2, 2, 2, 'F#5'], [2, 4, 2, 'B5'], [2, 6, 2, 'A5'], [2, 8, 2, 'F#5'], [2, 10, 2, 'E5'], [2, 12, 4, 'D5'],
    // D
    [3, 0, 2, 'F#5'], [3, 2, 2, 'A5'], [3, 4, 2, 'F#5'], [3, 6, 2, 'E5'], [3, 8, 2, 'D5'], [3, 10, 2, 'E5'], [3, 12, 4, 'F#5'],
    // G
    [4, 0, 2, 'D5'], [4, 2, 2, 'G5'], [4, 4, 2, 'B5'], [4, 6, 2, 'A5'], [4, 8, 2, 'G5'], [4, 10, 2, 'F#5'], [4, 12, 4, 'D5'],
    // A
    [5, 0, 2, 'E5'], [5, 2, 2, 'A5'], [5, 4, 2, 'B5'], [5, 6, 2, 'A5'], [5, 8, 2, 'F#5'], [5, 10, 2, 'E5'], [5, 12, 4, 'C#5'],
    // Bm
    [6, 0, 2, 'D5'], [6, 2, 2, 'F#5'], [6, 4, 2, 'B5'], [6, 6, 2, 'A5'], [6, 8, 2, 'F#5'], [6, 10, 2, 'D5'], [6, 12, 4, 'F#5'],
    // A (turnaround)
    [7, 0, 2, 'E5'], [7, 2, 2, 'C#5'], [7, 4, 2, 'E5'], [7, 6, 2, 'A5'], [7, 8, 2, 'G5'], [7, 10, 2, 'F#5'], [7, 12, 4, 'E5'],
  ];
  const HOOK_B_CLEAN = HOOK_B;

  const leadOpts = {
    wave: 'pulse', duty: 0.25, cutoff: 5200, envAmt: 500, q: 0.85,
    attack: 0.004, decay: 0.11, sustain: 0.82, release: 0.07, vibDepth: 0.0032, vibRate: 5.8, vibDelay: 0.12, sub: 0.14, detune: 6, drive: 1.08,
  };
  const playHook = (startBar, hook, opts = {}) => {
    const { gain = 1, octave = false } = opts;
    for (const [bo, st, durSt, name] of hook) {
      const bar = startBar + bo;
      const t = T(bar, st);
      const durSec = durSt * step * 0.9;
      const f = hz(name);
      sess.noteAt('lead', t, lead(f, durSec, leadOpts), 0.5 * gain, -0.02);
      // Soft saw sub layer for body on longer notes.
      if (durSt >= 2) {
        sess.noteAt('lead', t, lead(f / 2, durSec * 0.92, { ...leadOpts, wave: 'saw', cutoff: 1900, envAmt: 900, sub: 0.2, drive: 1.1 }), 0.17 * gain, 0.08);
      }
      if (octave) {
        sess.noteAt('lead', t + 0.004, lead(f * 2, durSec * 0.82, { ...leadOpts, cutoff: 4200, envAmt: 350, sub: 0, drive: 1.0 }), 0.15 * gain, 0.24);
      }
    }
  };
  playHook(4, HOOK_A, { gain: 1 });
  playHook(8, HOOK_A, { gain: 1 });
  playHook(12, HOOK_B_CLEAN, { gain: 1 });
  playHook(20, HOOK_A, { gain: 1, octave: true });
  playHook(24, HOOK_A, { gain: 1, octave: true });
  // Turnaround: G, A, Bm, A variants of the B hook.
  const HOOK_TURN = [
    ...HOOK_B_CLEAN.filter(([bo]) => bo === 0),
    ...HOOK_B_CLEAN.filter(([bo]) => bo === 1),
    ...HOOK_B_CLEAN.filter(([bo]) => bo === 6).map(([bo, st, dur, nm]) => [2, st, dur, nm]),
    ...HOOK_B_CLEAN.filter(([bo]) => bo === 7).map(([bo, st, dur, nm]) => [3, st, dur, nm]),
  ];
  playHook(28, HOOK_TURN, { gain: 1, octave: true });

  // Extra high chiptune sparkle in B / A2 (counter-arpeggio stabs on bar starts).
  for (let bar = 12; bar < 28; bar += 4) {
    const ch = chordAt[bar];
    for (let i = 0; i < 4; i++) {
      const note = ch.notes[i] + 36;
      const s = mallet(hz(note), 0.35, { kind: 'kalimba', tau: 0.14, ratio: 3, index: 0.9, click: 0.02 });
      sess.noteAt('bell', T(bar, i * 0.5), s, 0.18, i % 2 === 0 ? 0.3 : -0.3);
    }
  }

  const mix = mixdown(sess, {
    drums: { gain: 0.85, reverb: 0.08 },
    snare: { gain: 2.6, reverb: 0.26 },
    bass: { gain: 0.95, sidechain: { depth: 0.34, tau: 0.075, attack: 0.004 } },
    chords: { gain: 3.2, reverb: 0.22, delay: 0.08, sidechain: { depth: 0.22, tau: 0.09, attack: 0.004 } },
    pad: { gain: 2.5, reverb: 0.32, sidechain: { depth: 0.18, tau: 0.1, attack: 0.004 } },
    arp: { gain: 3.3, reverb: 0.2, delay: 0.3, sidechain: { depth: 0.16, tau: 0.08, attack: 0.004 } },
    lead: { gain: 0.8, reverb: 0.18, delay: 0.24 },
    bell: { gain: 3.1, reverb: 0.3, delay: 0.28 },
    perc: { gain: 1.8, reverb: 0.18 },
    fx: { gain: 1.25, reverb: 0.25 },
  }, {
    name: 'Pixel Pursuit',
    reverb: { room: 0.85, damp: 0.24, wetScale: 1 },
    delay: { delaySec: step * 3, feedback: 0.35, repeats: 3, toneHz: 4600 },
    targetRmsDb: -14.2,
    ceilingDb: -0.9,
    delayReturn: 0.95,
    reverbReturn: 1.0,
  });
  return {
    ...mix,
    meta: {
      slug: 'pixel-pursuit',
      title: 'Pixel Pursuit',
      tagline: 'Synthwave + chiptune racer · 138 BPM · B minor',
      vibe: 'Fast four-on-the-floor drums, pulsing 16th arps and a soaring square-wave hero hook. The highest-energy, most arcade option.',
      bpm,
      key: 'B minor',
      bars,
      loopSec: sess.loopSec,
    },
  };
}

export const tracks = [
  { meta: { slug: 'turbo-arcade' }, render: renderTurboArcade },
  { meta: { slug: 'sunny-circuit' }, render: renderSunnyCircuit },
  { meta: { slug: 'pixel-pursuit' }, render: renderPixelPursuit },
];
