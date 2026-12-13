import { describe, expect, it } from 'vitest';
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

  it('removes on bye', () => {
    let now = 0;
    const w = new RemoteWorld(() => now);
    w.applyState(state({ t: 0 }));
    now = 1;
    expect(w.remove('peer-a')).toBe(true);
    expect(w.size).toBe(0);
  });
});
