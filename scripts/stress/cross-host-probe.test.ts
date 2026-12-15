import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// #29953790 (120s-relay-limit clue): the cross-host probe must poll
// conn evidence + prune verdicts every tick, dump them verbatim on
// roster loss, and assert rostered past a >150s hold. Source pins
// (the probe is a standalone .mjs driver, not importable unit code —
// same source-pin pattern as profile.test.ts).
const src = readFileSync(resolve(process.cwd(), 'scripts/cross-host-probe.mjs'), 'utf8');

describe('cross-host-probe 120s diagnosis pins', () => {
  it('polls live conn evidence (probe fn, NetStatus fallback) + prune verdicts each tick', () => {
    expect(src).toContain('__tank2tankConnEvidence');
    expect(src).toContain('__tank2tankRemotePrune');
    expect(src).toContain('st.connEvidence');
    expect(src).toContain('limitSecondsLeft');
    expect(src).toContain('directWebrtc');
  });

  it('LOST transition dumps evidence + prune verbatim (both legs classify)', () => {
    expect(src).toContain('LOST roster entry');
    expect(src).toContain('fmtEvidence(evidence)');
    expect(src).toContain('fmtPrune(prune)');
  });

  it('>150s hold assertion: rostered past cutoff exits with HOLD>150s line', () => {
    expect(src).toContain('holdMs > 150_000');
    expect(src).toContain('HOLD>150s ROSTERED');
    expect(src).toContain('HOLD>150s NOT-ROSTERED-AT-END');
    // default hold stays 180s (past the 120s cutoff + prune grace)
    expect(src).toContain("arg('--hold-ms', '180000')");
  });
});
