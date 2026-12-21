import { describe, expect, it } from 'vitest';
import { CID } from 'multiformats/cid';
import { peerIdFromString } from '@libp2p/peer-id';
import { REMOTE_CONNECTED_GRACE_MS, REMOTE_TIMEOUT_MS, RemoteWorld, decidePrune } from './remoteWorld';
import type { StateMessage } from './protocol';

const state = (over: Partial<StateMessage>): StateMessage => ({
  kind: 'state',
  peerId: 'peer-a',
  seq: 1,
  t: 1000,
  name: 'A',
  color: '#5dade2',
  x: 0,
  z: 0,
  hullYaw: 0,
  turretYaw: 0,
  speed: 0,
  hp: 100,
  alive: true,
  ...over,
});

describe('RemoteWorld', () => {
  it('registers a new peer and samples its pose', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 1, t: 1000, x: 4, z: 8 }));
    expect(w.size).toBe(1);
    now = 1120;
    const poses = w.poses();
    expect(poses).toHaveLength(1);
    expect(poses[0].tank.name).toBe('A');
    expect(poses[0].pose.x).toBe(4);
    expect(poses[0].pose.z).toBe(8);
  });

  it('updates identity fields on later states', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 1, t: 0, name: 'Old', hp: 90 }));
    now = 100;
    w.applyState(state({ seq: 2, t: 100, name: 'New', hp: 55, alive: false }));
    const t = w.get('peer-a')!;
    expect(t.name).toBe('New');
    expect(t.hp).toBe(55);
    expect(t.alive).toBe(false);
  });

  it('prunes silent peers after the timeout, keeps fresh ones', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'old', seq: 1, t: 0 }));
    now = 5000;
    w.applyState(state({ peerId: 'fresh', seq: 1, t: 5000 }));
    now = 7000;
    const gone = w.prune(6000);
    expect(gone).toEqual(['old']);
    expect(w.size).toBe(1);
    expect(w.get('fresh')).toBeDefined();
  });

  it('BUG-QA-19-2: connected-but-silent peer defers, then prunes after the grace', () => {
    expect(REMOTE_CONNECTED_GRACE_MS).toBe(60000);
    expect(decidePrune(5000, true)).toBe('connected-deferred');
    expect(decidePrune(REMOTE_TIMEOUT_MS + 1000, true)).toBe('connected-deferred');
    expect(decidePrune(REMOTE_TIMEOUT_MS + REMOTE_CONNECTED_GRACE_MS + 1, true)).toBe('connected-grace-expired');
    expect(decidePrune(REMOTE_TIMEOUT_MS + 1000, false)).toBe('timeout');
    // live prune: connected peer survives past timeout inside grace
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 0 }));
    now = REMOTE_TIMEOUT_MS + 1000;
    expect(w.prune(undefined, ['peer-a'])).toEqual([]);
    expect(w.lastPruneDecisions[0]).toMatchObject({ peerId: 'peer-a', removed: false, reason: 'connected-deferred', silentMs: REMOTE_TIMEOUT_MS + 1000, conn: null });
    now = REMOTE_TIMEOUT_MS + REMOTE_CONNECTED_GRACE_MS + 1;
    expect(w.prune(undefined, ['peer-a'])).toEqual(['peer-a']);
    expect(w.lastPruneDecisions[0].reason).toBe('connected-grace-expired');
  });

  it('BUG-QA-19-2: disconnected silent peer prunes at the plain timeout (no evidence, no grace)', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 0 }));
    now = REMOTE_TIMEOUT_MS + 1;
    expect(w.prune(undefined, [])).toEqual(['peer-a']);
    expect(w.lastPruneDecisions[0]).toMatchObject({ removed: true, reason: 'timeout' });
  });

  it('BUG-QA-963-2: default prune timeout is 20s (mesh-publish starvation tolerance)', () => {
    // QA @9638425 cross-host: the 6s default pruned a still-connected
    // peer after its direct conn closed and mesh state ticks starved
    // past 6s on the slower leg. 20s spans several heartbeat cycles.
    expect(REMOTE_TIMEOUT_MS).toBe(20000);
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 0 }));
    now = 15000; // past the old 6s, well inside 20s: kept
    expect(w.prune()).toEqual([]);
    now = 20001;
    expect(w.prune()).toEqual(['peer-a']);
  });

  it('BUG-11: bare + CID/base32 spellings of one peer are ONE tank (no ghost dup)', () => {
    const bare = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';
    const cidForm = CID.createV1(0x72, peerIdFromString(bare).toMultihash()).toString();
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: bare, seq: 1, t: 0, name: 'Same' }));
    now = 100;
    w.applyState(state({ peerId: cidForm, seq: 2, t: 100, name: 'Same' }));
    expect(w.size).toBe(1);
    expect(w.list()[0].peerId).toBe(bare); // canonical key stored
    expect(w.get(cidForm)).toBeDefined(); // lookups canonicalise too
    expect(w.get(bare)).toBeDefined();
    expect(w.remove(cidForm)).toBe(true); // bye in either spelling removes it
    expect(w.size).toBe(0);
  });

  it('#29953662: stale/duplicate seq changes NOTHING — no hp/alive/name rollback, no liveness refresh', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 5, t: 0, name: 'Fresh', hp: 66, alive: true }));
    now = 5000;
    // Reordered old state: pose correctly dropped by the buffer, but
    // pre-fix it also rolled hp back to 100, revived nothing, renamed,
    // and (worst) refreshed lastSeen so the peer would never prune.
    w.applyState(state({ seq: 3, t: 0, name: 'Stale', hp: 100, alive: false }));
    const t = w.get('peer-a')!;
    expect(t.name).toBe('Fresh');
    expect(t.hp).toBe(66);
    expect(t.alive).toBe(true);
    // Liveness NOT refreshed by the stale copy: at 6001ms from the
    // REAL last-seen (t=0) the peer prunes despite the stale arrival
    // at now=5000. Pre-fix, lastSeen=5000 would keep it alive.
    now = 6001;
    expect(w.prune(6000)).toEqual(['peer-a']);
    // Duplicate seq (== last) is likewise a no-op for a live peer.
    let now2 = 0;
    const w2 = new RemoteWorld(() => now2);
    w2.applyState(state({ seq: 5, t: 0, hp: 66 }));
    now2 = 100;
    w2.applyState(state({ seq: 5, t: 100, name: 'Dup', hp: 100, alive: false }));
    expect(w2.get('peer-a')!.name).toBe('A');
    expect(w2.get('peer-a')!.hp).toBe(66);
    expect(w2.get('peer-a')!.alive).toBe(true);
    // A genuinely newer seq still advances everything.
    w2.applyState(state({ seq: 6, t: 200, name: 'Newer', hp: 32, alive: false }));
    expect(w2.get('peer-a')!.name).toBe('Newer');
    expect(w2.get('peer-a')!.hp).toBe(32);
    expect(w2.get('peer-a')!.alive).toBe(false);
  });

  it('#29956390: prune verdict stamps connEvidence row verbatim (120s-relay-cutoff correlation, diagnostic only)', () => {
    // Lane-0 #29953790 follow-up (its MEMORY note queued this for
    // Lane 1): connEvidence rows (direct/limited/limitSecondsLeft)
    // ride lastPruneDecisions so a cross-host hold correlates a
    // roster loss with a limited-relay leg hitting the 120s cutoff
    // in ONE `__tank2tankRemotePrune` read. Diagnostic only — the
    // decision inputs stay (silentMs, connected set).
    const relayRow = { peerId: 'peer-a', transports: ['circuit-relay-v2'], direct: false, directWebrtc: false, limited: true, limitSecondsLeft: 0, limitBytesLeft: 4096 };
    const directRow = { peerId: 'peer-b', transports: ['webrtc'], direct: true, directWebrtc: true, limited: false, limitSecondsLeft: null, limitBytesLeft: null };
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 0 }));
    w.applyState(state({ peerId: 'peer-b', seq: 1, t: 0 }));
    now = REMOTE_TIMEOUT_MS + 1000;
    // connected set names BOTH; evidence rows stamped verbatim.
    expect(w.prune(undefined, ['peer-a', 'peer-b'], [relayRow, directRow])).toEqual([]);
    expect(w.lastPruneDecisions).toHaveLength(2);
    const byId = Object.fromEntries(w.lastPruneDecisions.map((d) => [d.peerId, d]));
    expect(byId['peer-a'].conn).toEqual(relayRow);
    expect(byId['peer-a'].conn?.limited).toBe(true);
    expect(byId['peer-a'].conn?.limitSecondsLeft).toBe(0);
    expect(byId['peer-b'].conn).toEqual(directRow);
    expect(byId['peer-b'].conn?.directWebrtc).toBe(true);
    // Past the grace both prune; the removed verdict still carries
    // its row (the loss read QA needs). A peer with NO row reads
    // conn === null (honest absence), and a row for a non-roster
    // peer is ignored rather than inventing a verdict.
    now = REMOTE_TIMEOUT_MS + REMOTE_CONNECTED_GRACE_MS + 1;
    expect(w.prune(undefined, ['peer-a', 'peer-b'], [relayRow])).toEqual(expect.arrayContaining(['peer-a', 'peer-b']));
    const byId2 = Object.fromEntries(w.lastPruneDecisions.map((d) => [d.peerId, d]));
    expect(byId2['peer-a']).toMatchObject({ removed: true, reason: 'connected-grace-expired' });
    expect(byId2['peer-a'].conn).toEqual(relayRow);
    expect(byId2['peer-b'].conn).toBeNull();
    // Evidence never changes the decision: same silence + same
    // connected set, with vs without rows -> identical verdicts.
    let now2 = 0;
    const w2 = new RemoteWorld(() => now2);
    w2.applyState(state({ peerId: 'peer-a', seq: 1, t: 0 }));
    now2 = REMOTE_TIMEOUT_MS + 1000;
    expect(w2.prune(undefined, ['peer-a'])).toEqual([]);
    expect(w2.lastPruneDecisions[0]).toMatchObject({ removed: false, reason: 'connected-deferred', conn: null });
    expect(w2.prune(undefined, ['peer-a'], [relayRow])).toEqual([]);
    expect(w2.lastPruneDecisions[0]).toMatchObject({ removed: false, reason: 'connected-deferred' });
    expect(w2.lastPruneDecisions[0].conn).toEqual(relayRow);
  });

  // Cross-browser clock skew through the REAL applyState path: the
  // sender stamps `t` from its own tab's performance.now(). RemoteWorld
  // now hands its receive time to the buffer, so a sender whose clock
  // is 60s ahead OR behind still interpolates at the ~60ms render delay
  // instead of rendering 60s stale / extrapolating 60s into the future.
  it('clock skew: sender 60s AHEAD still interpolates smoothly at 60ms delay', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    // Sender performance.now() = receiver now + 60000 (their tab is 60s older).
    w.applyState(state({ seq: 1, t: 61_000, x: 0 }));
    now = 1100;
    w.applyState(state({ seq: 2, t: 61_100, x: 10 }));
    now = 1110; // render target = 1110 - 60 = 1050 aligned localT -> halfway
    const poses = w.poses();
    expect(poses).toHaveLength(1);
    expect(poses[0].pose.x).toBeCloseTo(5);
    expect(poses[0].pose.extrapolating).toBe(false);
  });

  it('clock skew: sender 60s BEHIND does not extrapolate a minute into the future', () => {
    let now = 61_000;
    const w = new RemoteWorld(() => now);
    // Sender performance.now() = receiver now - 60000 (their tab is 60s younger).
    w.applyState(state({ seq: 1, t: 1000, x: 0, hullYaw: Math.PI / 2, speed: 10 }));
    now = 61_100;
    w.applyState(state({ seq: 2, t: 1100, x: 10, hullYaw: Math.PI / 2, speed: 10 }));
    now = 61_110; // target = 61050 aligned -> halfway
    const pose = w.poses()[0].pose;
    expect(pose.x).toBeCloseTo(5);
    expect(pose.extrapolating).toBe(false);
    // Silence thereafter: ghost-drive capped at 250ms (x <= 12.5), never 60s.
    now = 121_000;
    expect(w.poses()[0].pose.x).toBeCloseTo(12.5);
  });

  it('both skew directions at once: two peers on opposite clocks render in sync', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    // Peer A: tab opened 60s before us (its t runs +60s). Peer B: 60s after (t runs -60s).
    w.applyState(state({ peerId: 'peer-old', seq: 1, t: 61_000, x: 0 }));
    w.applyState(state({ peerId: 'peer-young', seq: 1, t: -59_000, x: 100 }));
    now = 1100;
    w.applyState(state({ peerId: 'peer-old', seq: 2, t: 61_100, x: 10 }));
    w.applyState(state({ peerId: 'peer-young', seq: 2, t: -58_900, x: 110 }));
    now = 1110; // target 1050 aligned -> halfway for both clocks
    const byId = Object.fromEntries(w.poses().map((p) => [p.tank.peerId, p.pose.x]));
    expect(byId['peer-old']).toBeCloseTo(5);
    expect(byId['peer-young']).toBeCloseTo(105);
  });

  it('sender tab sleep/resume jump resyncs (no multi-second pose freeze)', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 1, t: 1010, x: 0 }));
    now = 1100;
    w.applyState(state({ seq: 2, t: 1110, x: 10 }));
    // Sender tab slept: on resume its performance.now() jumped +5000ms
    // while only 100ms of receiver time passed (offset disagreement >2s).
    now = 1200;
    w.applyState(state({ seq: 3, t: 6210, x: 20 }));
    now = 1260; // target = 1200 aligned -> exactly seq 3
    const pose = w.poses()[0].pose;
    expect(pose.x).toBeCloseTo(20);
    expect(pose.extrapolating).toBe(false);
  });

  // Round-2 zero-alloc sampling: `poses()` must keep allocating fresh
  // poses (callers hold them — GameScene `.find()?.pose`), while
  // `posesInto`/`forEachPose` reuse scratch slots for per-frame loops
  // with identical values.
  it('poses() returns fresh, independent snapshots (held poses never mutate)', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 1, t: 1000, x: 0 }));
    now = 1100;
    w.applyState(state({ seq: 2, t: 1100, x: 10 }));
    const first = w.poses(1170); // target 1110 -> extrapolating at seq2
    const held = first[0].pose;
    const heldObj = first[0];
    expect(held.x).toBeCloseTo(10);
    now = 2000;
    w.applyState(state({ seq: 3, t: 2000, x: 50 }));
    const second = w.poses(2060);
    expect(second[0]).not.toBe(heldObj); // fresh entry
    expect(second[0].pose).not.toBe(held); // fresh pose
    expect(held.x).toBeCloseTo(10); // previously returned snapshot untouched
    expect(second[0].pose.x).toBeCloseTo(50);
  });

  it('posesInto matches poses() values and reuses entries/scratch poses across calls', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 1000, x: 0 }));
    w.applyState(state({ peerId: 'peer-b', seq: 1, t: 1000, x: 100 }));
    now = 1100;
    w.applyState(state({ peerId: 'peer-a', seq: 2, t: 1100, x: 10 }));
    w.applyState(state({ peerId: 'peer-b', seq: 2, t: 1100, x: 110 }));
    const expected = w.poses(1170);
    const out = w.posesInto(1170);
    expect(out).toHaveLength(expected.length);
    for (let i = 0; i < expected.length; i++) {
      expect(out[i].tank).toBe(expected[i].tank);
      expect(out[i].pose).toEqual(expected[i].pose);
    }
    // Second call with a caller-held array reuses the SAME array,
    // entry objects and per-tank scratch poses (zero churn).
    const entry0 = out[0];
    const pose0 = out[0].pose;
    const again = w.posesInto(1170, out);
    expect(again).toBe(out);
    expect(again[0]).toBe(entry0);
    expect(again[0].pose).toBe(pose0);
    // A new peer grows the reused array; a removal shrinks its length
    // (stale trailing entries are truncated, not leaked).
    w.applyState(state({ peerId: 'peer-c', seq: 1, t: 1100, x: 5 }));
    expect(w.posesInto(1170, out)).toHaveLength(3);
    expect(w.posesInto(1170, out)).toHaveLength(3);
    w.remove('peer-c');
    expect(w.posesInto(1170, out)).toHaveLength(2);
    expect(out).toHaveLength(2);
  });

  it('posesInto scratch poses do not alias poses() snapshots', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ seq: 1, t: 1000, x: 0 }));
    now = 1100;
    w.applyState(state({ seq: 2, t: 1100, x: 10 }));
    const held = w.poses(1170)[0].pose;
    w.posesInto(1170);
    w.posesInto(2060); // later frame, extrapolated far pose
    expect(held.x).toBeCloseTo(10); // poses() snapshot unaffected by scratch reuse
  });

  it('forEachPose iterates the same (tank, pose) values as poses(), at explicit and implicit times', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ peerId: 'peer-a', seq: 1, t: 1000, x: 0 }));
    w.applyState(state({ peerId: 'peer-b', seq: 1, t: 1000, x: 100 }));
    now = 1100;
    w.applyState(state({ peerId: 'peer-a', seq: 2, t: 1100, x: 10 }));
    w.applyState(state({ peerId: 'peer-b', seq: 2, t: 1100, x: 110 }));
    const expected = new Map(w.poses(1170).map((p) => [p.tank.peerId, p.pose]));
    const seen = new Map<string, unknown>();
    w.forEachPose(1170, (tank, pose) => { seen.set(tank.peerId, { ...pose }); });
    expect(seen.size).toBe(expected.size);
    for (const [id, pose] of expected) expect(seen.get(id)).toEqual(pose);
    // fn-only overload uses the world clock (now() = 1170 here)
    now = 1170;
    const seen2 = new Map<string, unknown>();
    w.forEachPose((tank, pose) => { seen2.set(tank.peerId, { ...pose }); });
    for (const [id, pose] of expected) expect(seen2.get(id)).toEqual(pose);
    // posesInto(atMs) with the clock default likewise matches poses().
    expect(w.posesInto()).toEqual(w.poses());
  });

  it('forEachPose/posesInto on an empty world are no-ops (no phantom entries)', () => {
    const w = new RemoteWorld(() => 1000);
    let calls = 0;
    w.forEachPose(1000, () => { calls += 1; });
    expect(calls).toBe(0);
    expect(w.posesInto(1000)).toEqual([]);
    expect(w.posesInto(1000, [])).toHaveLength(0);
  });

  it('removes on bye', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ t: 0 }));
    now = 1;
    expect(w.remove('peer-a')).toBe(true);
    expect(w.size).toBe(0);
  });
});
