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

  it('removes on bye', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ t: 0 }));
    now = 1;
    expect(w.remove('peer-a')).toBe(true);
    expect(w.size).toBe(0);
  });
});

// feat/s2-spatial-sharding: distance prune (out-of-neighbourhood ghosts).
describe('RemoteWorld distance prune (spatial mode)', () => {
  it('prunes remotes beyond REMOTE_DISTANCE_PRUNE_U of the local pos, keeps nearby', () => {
    let now = 1000;
    const w = new RemoteWorld(() => now);
    const mk = (peerId: string, x: number, z: number, seq: number) =>
      w.applyState({ kind: 'state', peerId, seq, t: now, name: peerId, color: '#fff', x, z, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true } as never);
    mk('near', 10, 10, 1);
    mk('edge', 280, 0, 1);      // inside 288
    mk('far', 400, 0, 1);       // outside 288
    mk('diagFar', 210, 210, 1); // ~297 diagonal — outside
    now += 100; // fresh (timeout would not prune)
    const gone = w.prune(undefined, undefined, undefined, { x: 0, z: 0 });
    expect(gone).toEqual(expect.arrayContaining(['far', 'diagFar']));
    expect(w.get('near')).toBeTruthy();
    expect(w.get('edge')).toBeTruthy();
    // re-entering range re-creates the entry on next state
    mk('far', 20, 0, 2);
    expect(w.get('far')).toBeTruthy();
  });

  it('no localPos ⇒ distance prune disabled (byte-identical legacy behaviour)', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState({ kind: 'state', peerId: 'faraway', seq: 1, t: 0, name: 'F', color: '#fff', x: 5000, z: 0, hullYaw: 0, turretYaw: 0, speed: 0, hp: 100, alive: true } as never);
    now = 100;
    expect(w.prune(undefined, undefined)).toEqual([]);
    expect(w.prune(undefined, undefined, undefined, null)).toEqual([]);
    expect(w.get('faraway')).toBeTruthy();
  });
});
