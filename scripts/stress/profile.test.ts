// Lane-0 #29953784 (S2 gate attempt #9, PROFILE slice): the pure
// profiler helpers in worker.ts. These pin the message-bucket and
// phase-CPU math so a future edit can't silently mislabel a leg —
// the whole point of the slice is that the NEXT policy change is
// aimed by these numbers, correctly labelled.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { messageBucket, phaseCpuPercent, bindingLagP95Ms } from './worker';
import { GAME_TOPIC, DISCOVERY_TOPIC } from '../../src/lib/netClient';

describe('messageBucket (#29953784 profiler)', () => {
  it('routes the discovery topic to the discovery bucket even when it is also subscribed as gameplay-shaped', () => {
    expect(messageBucket('_peer-discovery._p2p._pubsub', true, true)).toBe('discovery');
    expect(messageBucket('_peer-discovery._p2p._pubsub', true, false)).toBe('discovery');
  });
  it('routes gameplay topics to gameplay and everything else to other', () => {
    expect(messageBucket('tank2tank/v1', false, true)).toBe('gameplay');
    expect(messageBucket('tank2tank/shard/1/2', false, true)).toBe('gameplay');
    expect(messageBucket('tank2tank/shard/9/9', false, false)).toBe('other');
    expect(messageBucket('', false, false)).toBe('other');
  });
});

describe('bindingLagP95Ms (#29953787: name the binding lag window, never lower it)', () => {
  it('is the worst of whole-run/ramp/hold — max(), never a min or a phase pick', () => {
    expect(bindingLagP95Ms(718, 800, 40)).toBe(800);
    expect(bindingLagP95Ms(718, 90, 60)).toBe(718);
    expect(bindingLagP95Ms(50, null, 40)).toBe(50);
    expect(bindingLagP95Ms(0, null, null)).toBe(0);
  });
  it('garbage phases read as 0, never NaN into the validity gate', () => {
    expect(bindingLagP95Ms(Number.NaN, null, null)).toBe(0);
    expect(bindingLagP95Ms(120, Number.NaN, -5)).toBe(120);
  });
});

describe('phaseCpuPercent (#29953784 profiler)', () => {
  it('computes percent of one core (100 = saturated single thread)', () => {
    // 1s of CPU over 2s wall = 50%; full core = 100%.
    expect(phaseCpuPercent({ cpuMicros: 1_000_000, wallMs: 2000 })).toBe(50);
    expect(phaseCpuPercent({ cpuMicros: 2_000_000, wallMs: 2000 })).toBe(100);
    expect(phaseCpuPercent({ cpuMicros: 0, wallMs: 2000 })).toBe(0);
  });
  it('spatial discovery broadcast stays OFF the game topic (#29953784 source pin)', () => {
    // The profile run (s2-spatial120-29953784) received 1460 discovery
    // msgs/peer vs 119 gameplay — every spatial peer subscribes to
    // GAME_TOPIC, so game-topic discovery broadcasts flood the mesh
    // while reaching nobody as discovery. Source-pin the fix: the
    // spatial branch broadcasts only on DISCOVERY_TOPIC.
    const src = readFileSync(resolve(process.cwd(), 'scripts/stress/worker.ts'), 'utf8');
    // #29953786c: the spatial branch selects the factory-wrap peer
    // discovery (topics:[DISCOVERY_TOPIC] inside spatialPubDiscFactory);
    // the literal from #29953784 no longer exists but the property
    // (spatial ⇒ DISCOVERY_TOPIC only, never the game topic) holds.
    expect(src).toContain('profile === \'spatial\' ? spatialPubDiscFactory');
    expect(src).toContain('pubsubPeerDiscovery({ topics: [DISCOVERY_TOPIC]');
    expect(GAME_TOPIC).not.toBe(DISCOVERY_TOPIC);
  });
  it('honest zero on garbage input (never NaN into a report)', () => {
    expect(phaseCpuPercent({ cpuMicros: -1, wallMs: 1000 })).toBe(0);
    expect(phaseCpuPercent({ cpuMicros: 1000, wallMs: 0 })).toBe(0);
    expect(phaseCpuPercent({ cpuMicros: Number.NaN, wallMs: 1000 })).toBe(0);
    expect(phaseCpuPercent({ cpuMicros: 1000, wallMs: Number.POSITIVE_INFINITY })).toBe(0);
  });
});
