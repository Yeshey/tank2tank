import { describe, expect, it } from 'vitest';
import { CID } from 'multiformats/cid';
import { peerIdFromString } from '@libp2p/peer-id';
import { RemoteWorld } from './remoteWorld';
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

  it('removes on bye', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ t: 0 }));
    now = 1;
    expect(w.remove('peer-a')).toBe(true);
    expect(w.size).toBe(0);
  });
});
