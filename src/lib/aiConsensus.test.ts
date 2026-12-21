import { describe, expect, it } from 'vitest';
import {
  AI_AUTHORITY_RANGE, AI_COMMITTEE_EPOCH_MS, AI_COMMITTEE_MAX_SIZE, AI_STRIKES_TO_UNTRUST,
  AiConsensusTracker, committeeEpochAt, electEntityCommittee, hashEntityState,
  requiredQuorumSize, verifyEntityTransition,
  type TransitionSnap,
} from './aiConsensus';

const P = (peerId: string, x: number, z: number) => ({ peerId, x, z });
const snap = (over: Partial<TransitionSnap> = {}): TransitionSnap => ({
  x: 100, z: 100, hp: 80, maxHp: 100, alive: true, seq: 10, t: 10_000, ...over,
});

describe('committeeEpochAt', () => {
  it('floors now/epoch, clamps negatives, custom epoch respected', () => {
    expect(committeeEpochAt(0)).toBe(0);
    expect(committeeEpochAt(AI_COMMITTEE_EPOCH_MS - 1)).toBe(0);
    expect(committeeEpochAt(AI_COMMITTEE_EPOCH_MS)).toBe(1);
    expect(committeeEpochAt(2 * AI_COMMITTEE_EPOCH_MS + 5)).toBe(2);
    expect(committeeEpochAt(-5000)).toBe(0);
    expect(committeeEpochAt(1999, 1000)).toBe(1);
  });
});

describe('electEntityCommittee', () => {
  const roster = [
    P('peer-close', 5, 0), P('peer-a', 30, 10), P('peer-b', -40, 20),
    P('peer-c', 0, -60), P('peer-d', 80, 80), P('peer-e', -90, -30),
    P('peer-f', 15, -15),
  ];

  it('constants match the spec', () => {
    expect(AI_COMMITTEE_MAX_SIZE).toBe(5);
    expect(AI_COMMITTEE_EPOCH_MS).toBe(60_000);
    expect(AI_AUTHORITY_RANGE).toBe(240);
    expect(AI_STRIKES_TO_UNTRUST).toBe(2);
  });

  it('deterministic: same inputs → same committee, capped at 5, primary+witnesses partition it', () => {
    const c1 = electEntityCommittee('boss-bugcub', { x: 0, z: 0 }, roster, 7);
    const c2 = electEntityCommittee('boss-bugcub', { x: 0, z: 0 }, roster, 7);
    expect(c1).toEqual(c2);
    expect(c1.committee.length).toBe(AI_COMMITTEE_MAX_SIZE);
    expect(c1.primary).toBe(c1.committee[0]);
    expect(c1.witnesses).toEqual(c1.committee.slice(1));
    expect(new Set(c1.committee).size).toBe(c1.committee.length);
  });

  it('driving closest does NOT hijack authority (closest is not primary across the epoch sweep)', () => {
    // Search a small deterministic sweep: there must exist epochs/entities
    // where the closest driver is not Primary — distance grants committee
    // membership, never rank.
    let closestNotPrimary = 0;
    let total = 0;
    for (let epoch = 0; epoch < 20; epoch++) {
      for (const entityId of ['boss-bugcub', 'boss-siege', 'ai-0']) {
        const c = electEntityCommittee(entityId, { x: 0, z: 0 }, roster, epoch);
        total++;
        if (c.primary !== 'peer-close') closestNotPrimary++;
      }
    }
    expect(total).toBe(60);
    expect(closestNotPrimary).toBeGreaterThan(total / 2); // hash order dominates distance
  });

  it('epoch rotation changes the primary unpredictably', () => {
    const primaries = new Set<string>();
    for (let epoch = 0; epoch < 30; epoch++) {
      primaries.add(electEntityCommittee('boss-siege', { x: 0, z: 0 }, roster, epoch).primary as string);
    }
    expect(primaries.size).toBeGreaterThan(1);
  });

  it('untrusted peer excluded; failover picks witness #1 deterministically', () => {
    const before = electEntityCommittee('boss-bugcub', { x: 0, z: 0 }, roster, 3);
    expect(before.primary).not.toBeNull();
    const after = electEntityCommittee('boss-bugcub', { x: 0, z: 0 }, roster, 3, new Set([before.primary as string]));
    expect(after.committee).not.toContain(before.primary);
    expect(after.primary).toBe(before.witnesses[0]); // clean failover to witness #1
    expect(after.witnesses[0]).toBe(before.witnesses[1]);
    expect(after.committee.length).toBe(before.committee.length); // refilled from next-ranked peer
  });

  it('range preference: only in-range peers join; falls back to all trusted when none in range', () => {
    const near = [P('near-1', 10, 0), P('near-2', -20, 0)];
    const far = [P('far-1', 900, 900), P('far-2', -900, 400), P('far-3', 500, -800)];
    const c1 = electEntityCommittee('ai-0', { x: 0, z: 0 }, [...near, ...far], 0);
    expect(new Set(c1.committee)).toEqual(new Set(['near-1', 'near-2']));
    const c2 = electEntityCommittee('ai-0', { x: 0, z: 0 }, far, 0);
    expect(c2.committee.length).toBe(3);
    expect(c2.primary).not.toBeNull();
    const edge = electEntityCommittee('ai-0', { x: 0, z: 0 }, [P('edge', AI_AUTHORITY_RANGE, 0)], 0);
    expect(edge.primary).toBe('edge'); // boundary is inclusive
  });

  it('solo → committee of 1; empty/all-untrusted roster → null primary', () => {
    expect(electEntityCommittee('ai-0', { x: 0, z: 0 }, [P('solo', 9999, 9999)], 0))
      .toEqual({ primary: 'solo', witnesses: [], committee: ['solo'] });
    expect(electEntityCommittee('ai-0', { x: 0, z: 0 }, [], 0).primary).toBeNull();
    expect(electEntityCommittee('ai-0', { x: 0, z: 0 }, roster, 0, new Set(roster.map((p) => p.peerId))).primary).toBeNull();
  });
});

describe('hashEntityState', () => {
  const base = { entityId: 'boss-bugcub', tick: 42, x: 100.1, z: -50.1, hp: 799.6, maxHp: 900, alive: true };

  it('8-hex deterministic; sub-grid drift (±0.1u, fractional hp) hashes equal', () => {
    const h = hashEntityState(base);
    expect(h).toMatch(/^[0-9a-f]{8}$/);
    expect(hashEntityState(base)).toBe(h);
    expect(hashEntityState({ ...base, x: 100.18, z: -50.18, hp: 800.4 })).toBe(h);
  });

  it('different tick / cell / hp / alive hash differently', () => {
    const h = hashEntityState(base);
    expect(hashEntityState({ ...base, tick: 43 })).not.toBe(h);
    expect(hashEntityState({ ...base, x: 101 })).not.toBe(h);
    expect(hashEntityState({ ...base, hp: 500 })).not.toBe(h);
    expect(hashEntityState({ ...base, alive: false })).not.toBe(h);
    expect(hashEntityState({ ...base, entityId: 'boss-siege' })).not.toBe(h);
  });
});

describe('verifyEntityTransition', () => {
  const AI_SPEED = 5.2;
  const BOSS_SPEED = 3.2;

  it('passes normal AI/boss movement and damage', () => {
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, x: 100.08, hp: 70 }), 'ai', AI_SPEED)).toEqual({ valid: true });
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 11_000, x: 103, z: 101, hp: 80 }), 'boss', BOSS_SPEED).valid).toBe(true);
  });

  it('rejects non-advancing seq', () => {
    expect(verifyEntityTransition(snap(), snap({ seq: 10 }), 'ai', AI_SPEED)).toEqual({ valid: false, reason: 'seq-not-advancing' });
    expect(verifyEntityTransition(snap(), snap({ seq: 3 }), 'ai', AI_SPEED).valid).toBe(false);
  });

  it('rejects speed-hack / teleport, tolerates latency slack', () => {
    // 100u in 16ms at boss speed (166ms of travel) → teleport.
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, x: 200 }), 'boss', BOSS_SPEED))
      .toEqual({ valid: false, reason: 'speed-teleport' });
    // Same jump over a clamped 5s window: 100u > 3.2*5*1.75+2=30 → still rejected.
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 99_000, x: 200 }), 'boss', BOSS_SPEED).valid).toBe(false);
    // Honest fast play with slack: 8u in 1s at AI speed (5.2*1.75+2 = 11.1) → ok.
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 11_000, x: 108 }), 'ai', AI_SPEED).valid).toBe(true);
  });

  it('rejects HP spoofs: above max, negative, healing while alive', () => {
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, hp: 101 }), 'ai', AI_SPEED).reason).toBe('hp-above-max');
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, hp: -1 }), 'ai', AI_SPEED).reason).toBe('hp-negative');
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, hp: 95 }), 'ai', AI_SPEED).reason).toBe('hp-heal');
  });

  it('rejects premature respawn; allows respawn after the 2s floor', () => {
    const dead = snap({ alive: false, hp: 0 });
    expect(verifyEntityTransition(dead, snap({ seq: 11, t: 10_500, alive: true, hp: 100 }), 'ai', AI_SPEED))
      .toEqual({ valid: false, reason: 'premature-respawn' });
    expect(verifyEntityTransition(dead, snap({ seq: 11, t: 13_000, alive: true, hp: 100 }), 'ai', AI_SPEED).valid).toBe(true);
    // Dead→dead and alive→dead transitions are fine either way.
    expect(verifyEntityTransition(dead, snap({ seq: 11, t: 10_016, alive: false, hp: 0 }), 'ai', AI_SPEED).valid).toBe(true);
    expect(verifyEntityTransition(snap(), snap({ seq: 11, t: 10_016, alive: false, hp: 0 }), 'ai', AI_SPEED).valid).toBe(true);
  });
});

describe('requiredQuorumSize', () => {
  it('1→1, 2→2, 3→2, 4→3, 5→3', () => {
    expect([1, 2, 3, 4, 5].map(requiredQuorumSize)).toEqual([1, 2, 2, 3, 3]);
    expect(requiredQuorumSize(0)).toBe(1);
  });
});

describe('AiConsensusTracker · quorum receipts', () => {
  const att = (peerId: string, over: Partial<Parameters<AiConsensusTracker['recordAttestation']>[0]> = {}) => ({
    peerId, entityId: 'boss-bugcub', epoch: 0, tick: 100, event: 'kill' as const, stateHash: 'abcd1234', ...over,
  });

  it('solo 1-of-1 reaches quorum immediately', () => {
    const t = new AiConsensusTracker();
    expect(t.recordAttestation(att('solo'), ['solo'])).toEqual({ quorumReached: true, count: 1, required: 1 });
  });

  it('2-of-3 majority; duplicates and non-committee votes ignored', () => {
    const t = new AiConsensusTracker();
    const committee = ['p1', 'p2', 'p3'];
    expect(t.recordAttestation(att('p1'), committee)).toEqual({ quorumReached: false, count: 1, required: 2 });
    expect(t.recordAttestation(att('p1'), committee).count).toBe(1); // duplicate peer
    expect(t.recordAttestation(att('outsider'), committee).count).toBe(1); // not in committee
    expect(t.recordAttestation(att('p2'), committee)).toEqual({ quorumReached: true, count: 2, required: 2 });
    // Different stateHash / tick are separate receipts.
    expect(t.recordAttestation(att('p3', { stateHash: 'deadbeef' }), committee).count).toBe(1);
  });

  it('3-of-5 committee needs 3 distinct attestors', () => {
    const t = new AiConsensusTracker();
    const committee = ['a', 'b', 'c', 'd', 'e'];
    expect(t.recordAttestation(att('a'), committee).quorumReached).toBe(false);
    expect(t.recordAttestation(att('b'), committee).quorumReached).toBe(false);
    expect(t.recordAttestation(att('c'), committee)).toEqual({ quorumReached: true, count: 3, required: 3 });
  });

  it('2-peer session degrades to unanimity (2-of-2)', () => {
    const t = new AiConsensusTracker();
    expect(t.recordAttestation(att('a'), ['a', 'b'])).toEqual({ quorumReached: false, count: 1, required: 2 });
    expect(t.recordAttestation(att('b'), ['a', 'b']).quorumReached).toBe(true);
  });
});

describe('AiConsensusTracker · challenges / fraud proofs', () => {
  const ch = (peerId: string, accusedPeerId: string, tick: number) => ({
    peerId, accusedPeerId, entityId: 'boss-bugcub', epoch: 0, tick, reason: 'speed-teleport',
    expectedHash: '11111111', observedHash: '22222222',
  });

  it('majority of distinct challengers at one tick untrusts the cheater', () => {
    const t = new AiConsensusTracker();
    const committee = ['cheat', 'w1', 'w2'];
    expect(t.recordChallenge(ch('w1', 'cheat', 50), committee)).toEqual({ peerUntrusted: false, challengesCount: 1 });
    expect(t.isUntrusted('cheat')).toBe(false);
    const r = t.recordChallenge(ch('w2', 'cheat', 50), committee);
    expect(r.peerUntrusted).toBe(true);
    expect(t.isUntrusted('cheat')).toBe(true);
    expect(t.untrustedSet()).toContain('cheat');
    // Once untrusted, further challenges stay untrusted; untrusted attestations stop counting.
    expect(t.recordChallenge(ch('w1', 'cheat', 51), committee).peerUntrusted).toBe(true);
    const att = t.recordAttestation(
      { peerId: 'cheat', entityId: 'boss-bugcub', epoch: 0, tick: 50, event: 'kill', stateHash: 'abcd1234' },
      committee,
    );
    expect(att.count).toBe(0);
  });

  it('2 corroborated strikes across ticks untrust (lone-witness 2-peer path)', () => {
    const t = new AiConsensusTracker();
    const committee = ['primary', 'witness'];
    expect(t.recordChallenge(ch('witness', 'primary', 1), committee).peerUntrusted).toBe(false);
    expect(t.recordChallenge(ch('witness', 'primary', 1), committee).challengesCount).toBe(1); // same tick+peer deduped
    expect(t.recordChallenge(ch('witness', 'primary', 2), committee)).toEqual({ peerUntrusted: true, challengesCount: 2 });
  });

  it('ignores self-challenges, non-committee challengers, and untrusted challengers', () => {
    const t = new AiConsensusTracker();
    const committee = ['a', 'b', 'c'];
    expect(t.recordChallenge(ch('a', 'a', 1), committee).challengesCount).toBe(0);
    expect(t.recordChallenge(ch('outsider', 'a', 1), committee).challengesCount).toBe(0);
    expect(t.isUntrusted('a')).toBe(false);
  });

  it('buildFraudProof produces a clean JSON-serializable dispute packet', () => {
    const t = new AiConsensusTracker();
    const prev = { entityId: 'boss-bugcub', tick: 9, x: 100, z: 100, hp: 500, maxHp: 900, alive: true };
    const bad = { entityId: 'boss-bugcub', tick: 10, x: 900, z: 100, hp: 500, maxHp: 900, alive: true };
    const proof = t.buildFraudProof('cheat', 'boss-bugcub', 4, prev, bad, 'speed-teleport');
    expect(proof.kind).toBe('fraud-proof');
    expect(proof.version).toBe(1);
    expect(proof.accusedPeerId).toBe('cheat');
    expect(proof.entityId).toBe('boss-bugcub');
    expect(proof.epoch).toBe(4);
    expect(proof.reason).toBe('speed-teleport');
    expect(proof.prevHash).toBe(hashEntityState(prev));
    expect(proof.badHash).toBe(hashEntityState(bad));
    expect(JSON.parse(JSON.stringify(proof))).toEqual(proof);
  });

  it('tracker requiredQuorumSize mirrors the standalone helper', () => {
    const t = new AiConsensusTracker();
    expect([1, 2, 3, 5].map((n) => t.requiredQuorumSize(n))).toEqual([1, 2, 2, 3]);
  });
});
