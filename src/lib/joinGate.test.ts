import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  JOIN_DEADLINE_MS, initialJoinGate, joinGateFromStatus, joinGateView, parseJoinDeadlineMs, reduceJoinGate, withJoinDiag,
  type JoinGateState,
} from './joinGate';
import { emptyJoinDiag } from './joinDiag';

const drive = (events: Parameters<typeof reduceJoinGate>[1][], start = 0): JoinGateState =>
  events.reduce<JoinGateState>((s, e) => reduceJoinGate(s, e), initialJoinGate(start));

describe('joinGate happy path (scene -> node -> bootstrap -> topic -> ready)', () => {
  it('each evidence leg advances exactly one honest stage', () => {
    let s = initialJoinGate(0);
    expect(joinGateView(s, 0)).toMatchObject({ stage: 'scene', stageIndex: 0, ready: false });
    s = reduceJoinGate(s, { type: 'MOUNTED', atMs: 10 });
    expect(joinGateView(s, 10)).toMatchObject({ stage: 'node', stageIndex: 1, ready: false });
    s = reduceJoinGate(s, { type: 'NODE_STARTED', atMs: 20 });
    expect(joinGateView(s, 20)).toMatchObject({ stage: 'bootstrap', stageIndex: 2, ready: false });
    s = reduceJoinGate(s, { type: 'ONLINE', atMs: 30 });
    expect(joinGateView(s, 30)).toMatchObject({ stage: 'topic', stageIndex: 3, ready: false });
    s = reduceJoinGate(s, { type: 'TOPIC_JOINED', atMs: 40, joined: true });
    expect(joinGateView(s, 40)).toMatchObject({ stage: 'ready', stageIndex: 4, ready: true, canEnterOffline: false, canRetry: false });
  });
  it('evidence may land out of order (topic before online) and still readies', () => {
    const s = drive([
      { type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 },
      { type: 'TOPIC_JOINED', atMs: 2, joined: true },
    ]);
    expect(joinGateView(s, 3).stage).toBe('bootstrap'); // online still missing
    const s2 = reduceJoinGate(s, { type: 'ONLINE', atMs: 4 });
    expect(joinGateView(s2, 4).ready).toBe(true);
  });
  it('ready needs node + topic + online — no single flag readies alone', () => {
    const only = (evts: Parameters<typeof reduceJoinGate>[1][]) =>
      joinGateView(drive([{ type: 'MOUNTED', atMs: 0 }, ...evts]), 10).stage;
    expect(only([{ type: 'NODE_STARTED', atMs: 1 }])).toBe('bootstrap');
    expect(only([{ type: 'NODE_STARTED', atMs: 1 }, { type: 'ONLINE', atMs: 2 }])).toBe('topic');
    expect(only([{ type: 'ONLINE', atMs: 1 }, { type: 'TOPIC_JOINED', atMs: 2, joined: true }])).toBe('node'); // node never started
  });
});

describe('joinGate blocked paths (deadline / node failure / transient noise)', () => {
  it('a transient bootstrap error never blocks; it is carried as context', () => {
    let s = drive([{ type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 }]);
    s = reduceJoinGate(s, { type: 'TRANSIENT_ERROR', atMs: 2, error: 'bootstrap dial failed: signal timed out' });
    const v = joinGateView(s, 3);
    expect(v).toMatchObject({ stage: 'bootstrap', blocked: false, ready: false, lastError: 'bootstrap dial failed: signal timed out', error: null });
  });
  it('the virtual deadline blocks with a named timeout past JOIN_DEADLINE_MS', () => {
    const s = drive([{ type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 }]);
    expect(joinGateView(s, JOIN_DEADLINE_MS).blocked).toBe(false); // exactly at budget: still joining
    const v = joinGateView(s, JOIN_DEADLINE_MS + 1);
    expect(v).toMatchObject({ stage: 'blocked', blocked: true, ready: false, canEnterOffline: true, canRetry: true });
    expect(v.error).toContain('timed out');
  });
  it('a success landing after the virtual deadline (but before any choice) still readies', () => {
    let s = drive([
      { type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 },
      { type: 'TOPIC_JOINED', atMs: 2, joined: true },
    ]);
    expect(joinGateView(s, JOIN_DEADLINE_MS + 5_000).stage).toBe('blocked');
    s = reduceJoinGate(s, { type: 'ONLINE', atMs: JOIN_DEADLINE_MS + 6_000 });
    expect(joinGateView(s, JOIN_DEADLINE_MS + 6_000).ready).toBe(true);
  });
  it('explicit DEADLINE_EXCEEDED is sticky — late success cannot unblock it', () => {
    let s = drive([{ type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 }]);
    s = reduceJoinGate(s, { type: 'DEADLINE_EXCEEDED', atMs: JOIN_DEADLINE_MS + 1 });
    const blocked = joinGateView(s, JOIN_DEADLINE_MS + 2);
    expect(blocked.blocked).toBe(true);
    s = reduceJoinGate(s, { type: 'ONLINE', atMs: JOIN_DEADLINE_MS + 3 });
    s = reduceJoinGate(s, { type: 'TOPIC_JOINED', atMs: JOIN_DEADLINE_MS + 4, joined: true });
    expect(joinGateView(s, JOIN_DEADLINE_MS + 5)).toMatchObject({ stage: 'blocked', ready: false });
  });
  it('NODE_FAILED blocks immediately with the named error (never waits out the deadline)', () => {
    const s = drive([{ type: 'MOUNTED', atMs: 0 }]);
    const failed = reduceJoinGate(s, { type: 'NODE_FAILED', atMs: 50, error: 'UnsupportedListenAddressesError: no transport' });
    expect(joinGateView(failed, 51)).toMatchObject({
      stage: 'blocked', blocked: true, error: 'UnsupportedListenAddressesError: no transport',
    });
    const unnamed = reduceJoinGate(s, { type: 'NODE_FAILED', atMs: 50, error: '' });
    expect(joinGateView(unnamed, 51).error).toContain('failed to start');
  });
});

describe('joinGate escapes (offline choice + retry) and terminal stickiness', () => {
  const blocked = () => reduceJoinGate(
    drive([{ type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 }]),
    { type: 'DEADLINE_EXCEEDED', atMs: JOIN_DEADLINE_MS + 1 },
  );
  it('blocked -> CHOOSE_OFFLINE enters labelled offline play (ready, never silent)', () => {
    const off = reduceJoinGate(blocked(), { type: 'CHOOSE_OFFLINE', atMs: JOIN_DEADLINE_MS + 10 });
    const v = joinGateView(off, JOIN_DEADLINE_MS + 11);
    expect(v).toMatchObject({ stage: 'offline', ready: true, blocked: false, label: 'Offline play (local dummies only)' });
  });
  it('blocked -> RETRY restarts at node with a fresh clock; a full join then readies', () => {
    let s = reduceJoinGate(blocked(), { type: 'RETRY', atMs: 100_000 });
    expect(joinGateView(s, 100_000)).toMatchObject({ stage: 'node', blocked: false, ready: false });
    s = drive([
      { type: 'NODE_STARTED', atMs: 100_001 }, { type: 'ONLINE', atMs: 100_002 },
      { type: 'TOPIC_JOINED', atMs: 100_003, joined: true },
    ], 100_000);
    // drive() re-inits; fold onto the retried state instead:
    let r = reduceJoinGate(blocked(), { type: 'RETRY', atMs: 100_000 });
    r = reduceJoinGate(r, { type: 'NODE_STARTED', atMs: 100_001 });
    r = reduceJoinGate(r, { type: 'ONLINE', atMs: 100_002 });
    r = reduceJoinGate(r, { type: 'TOPIC_JOINED', atMs: 100_003, joined: true });
    expect(joinGateView(r, 100_004).ready).toBe(true);
    expect(s.stage).toBe('ready'); // sanity on the helper leg too
  });
  it('RETRY/CHOOSE_OFFLINE are no-ops outside blocked; ready/offline never regress', () => {
    const joining = drive([{ type: 'MOUNTED', atMs: 0 }]);
    expect(reduceJoinGate(joining, { type: 'RETRY', atMs: 5 })).toBe(joining);
    const ready = drive([
      { type: 'MOUNTED', atMs: 0 }, { type: 'NODE_STARTED', atMs: 1 },
      { type: 'ONLINE', atMs: 2 }, { type: 'TOPIC_JOINED', atMs: 3, joined: true },
    ]);
    expect(reduceJoinGate(ready, { type: 'DEADLINE_EXCEEDED', atMs: 99_999 })).toBe(ready);
    expect(reduceJoinGate(ready, { type: 'NODE_FAILED', atMs: 99_999, error: 'boom' })).toBe(ready);
    expect(reduceJoinGate(ready, { type: 'CHOOSE_OFFLINE', atMs: 99_999 })).toBe(ready);
    expect(joinGateView(ready, 10_000_000).ready).toBe(true); // deadline never un-readies
  });
  it('garbage inputs never throw and never ready (fail-closed flags)', () => {
    expect(joinGateView(initialJoinGate(Number.NaN, Number.NaN), Number.NaN).stage).toBe('scene');
    const s = drive([{ type: 'MOUNTED', atMs: 0 }]);
    expect(joinGateView(reduceJoinGate(s, { type: 'TOPIC_JOINED', atMs: 1, joined: undefined as unknown as boolean }), 2).topicJoined).toBe(false);
    expect(joinGateView(reduceJoinGate(s, { type: 'TRANSIENT_ERROR', atMs: 1, error: '' }), 2).lastError).toBeNull();
  });
});

describe('joinGateFromStatus (NetStatus adapter)', () => {
  it('connecting snapshot is context-only; online+topicJoined+peerId readies', () => {
    let s = reduceJoinGate(initialJoinGate(0), { type: 'MOUNTED', atMs: 0 });
    s = joinGateFromStatus(s, { state: 'connecting', peerId: '12D3KooWMe', topicJoined: false, error: 'bootstrap dial failed: x' }, 10);
    expect(joinGateView(s, 10)).toMatchObject({ stage: 'bootstrap', blocked: false, lastError: 'bootstrap dial failed: x' });
    s = joinGateFromStatus(s, { state: 'online', peerId: '12D3KooWMe', topicJoined: true }, 20);
    expect(joinGateView(s, 20).ready).toBe(true);
  });
  it("state 'error' (the failed-start catch shape) blocks with the named error", () => {
    const s = joinGateFromStatus(
      reduceJoinGate(initialJoinGate(0), { type: 'MOUNTED', atMs: 0 }),
      { state: 'error', error: 'Error: no transports' },
      10,
    );
    expect(joinGateView(s, 11)).toMatchObject({ stage: 'blocked', error: 'Error: no transports' });
    const unnamed = joinGateFromStatus(initialJoinGate(0), { state: 'error' }, 10);
    expect(joinGateView(unnamed, 11).error).toContain('failed to start');
  });
  it('ipfs seeding fields are structurally ignored (never a gate input)', () => {
    const snap = { state: 'connecting', peerId: '12D3KooWMe', topicJoined: false, ipfsSeeded: false, ipfsCid: null } as never;
    const s = joinGateFromStatus(reduceJoinGate(initialJoinGate(0), { type: 'MOUNTED', atMs: 0 }), snap, 10);
    expect(joinGateView(s, 10).stage).toBe('bootstrap'); // seeded=false does not stall, seeded=true would not advance
    const src = readFileSync(resolve(process.cwd(), 'src/lib/joinGate.ts'), 'utf8');
    expect(src).not.toMatch(/\bipfsSeeded\b[^/]{0,40}(ready|ONLINE|NODE_STARTED)/);
  });
});

describe('parseJoinDeadlineMs (?joinDeadlineMs= override bounds)', () => {
  it('bounded integers win; everything else reads the default', () => {
    expect(parseJoinDeadlineMs('?joinDeadlineMs=1500')).toBe(1500);
    expect(parseJoinDeadlineMs('joinDeadlineMs=250')).toBe(250);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=300000')).toBe(300_000);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=249')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=300001')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=0')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=-50')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=abc')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=1e9')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?joinDeadlineMs=1500.5')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('')).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs(null)).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs(undefined)).toBe(JOIN_DEADLINE_MS);
    expect(parseJoinDeadlineMs('?other=1')).toBe(JOIN_DEADLINE_MS);
  });
});

describe('joinGate wiring guards (netClient status surface)', () => {
  const src = () => readFileSync(resolve(process.cwd(), 'src/lib/netClient.ts'), 'utf8');
  it('NetStatus carries topicJoined; subscribe success sets it, failure never does', () => {
    const s = src();
    expect(s).toContain('topicJoined?: boolean');
    // subscribe leg records the safePubsubWire verdict and emits it
    expect(s).toMatch(/const topicWired = safePubsubWire\('subscribe'/);
    expect(s).toContain('topicJoined: topicWired');
  });
  it('a window probe exposes the live NetStatus for the gate E2E (cleared on stop)', () => {
    const s = src();
    expect(s).toContain('__tank2tankNetStatus');
    expect(s).toContain('delete w.__tank2tankNetStatus');
  });
});

describe('joinDiag display-only carry (#29953767: diag never gates)', () => {
  it('snapshots carrying a diag ready identically to snapshots without one', () => {
    const diag = emptyJoinDiag('self-peer');
    diag.bootstraps = [{ peerId: 'x', label: 'skyloft', kind: 'skyloft', state: 'connected', addr: '/x' }];
    const withDiag = joinGateFromStatus(initialJoinGate(0), { state: 'online', peerId: 'self', topicJoined: true, joinDiag: diag }, 10);
    const without = joinGateFromStatus(initialJoinGate(0), { state: 'online', peerId: 'self', topicJoined: true }, 10);
    expect(joinGateView(withDiag, 10).ready).toBe(joinGateView(without, 10).ready);
    expect(joinGateView(withDiag, 10)).toMatchObject({ ready: true, stage: 'ready' });
    expect(joinGateView(withDiag, 10).diag).toBe(diag);
    expect(joinGateView(without, 10).diag).toBeNull();
  });
  it('a scary diag (hop=no, zero bootstraps, unseeded) can never block a ready join', () => {
    const diag = emptyJoinDiag();
    diag.reservation = { reserved: false, hop: 'no' };
    const s = joinGateFromStatus(initialJoinGate(0), { state: 'online', peerId: 'self', topicJoined: true, joinDiag: diag }, 10);
    const view = joinGateView(s, 10);
    expect(view.ready).toBe(true);
    expect(view.blocked).toBe(false);
  });
  it('a happy diag can never ready a join missing its evidence flags', () => {
    const diag = emptyJoinDiag('self');
    diag.reservation = { reserved: true, hop: 'yes' };
    diag.bootstraps = [{ peerId: 'k', label: 'skyloft', kind: 'skyloft', state: 'connected', addr: '/x' }];
    const s = joinGateFromStatus(initialJoinGate(0), { state: 'connecting', joinDiag: diag }, 10);
    const view = joinGateView(s, 10);
    expect(view.ready).toBe(false);
    expect(view.stage).toBe('scene'); // no MOUNTED/NODE_STARTED yet — diag never advances the stage
    expect(view.diag).toBe(diag); // carried for display even pre-ready
  });
  it('the vehicle itself is inert: reduceJoinGate transitions ignore diag-filled states', () => {
    const diag = emptyJoinDiag();
    let s = withJoinDiag(initialJoinGate(0), diag);
    s = reduceJoinGate(s, { type: 'NODE_STARTED', atMs: 5 });
    expect(joinGateView(s, 5)).toMatchObject({ stage: 'bootstrap', ready: false });
    expect(s.diag).toBe(diag);
    const s2 = reduceJoinGate(s, { type: 'DEADLINE_EXCEEDED', atMs: 6 });
    expect(joinGateView(s2, 6).blocked).toBe(true);
  });
  it('withJoinDiag(null/undefined) is a no-op identity (snapshot without diag keeps the last)', () => {
    const diag = emptyJoinDiag();
    const s = withJoinDiag(initialJoinGate(0), diag);
    expect(withJoinDiag(s, null)).toBe(s);
    expect(withJoinDiag(s, undefined)).toBe(s);
    expect(withJoinDiag(s, emptyJoinDiag('new')).diag?.peerId).toBe('new');
  });
});
