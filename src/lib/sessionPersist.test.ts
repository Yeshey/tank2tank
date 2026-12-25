import { describe, expect, it } from 'vitest';
import { peerIdFromPrivateKey } from '@libp2p/peer-id';
import {
  clearTankSession,
  decodePersistedPrivateKey,
  generatePersistedPrivateKey,
  loadTankSession,
  saveTankSession,
  SESSION_RESTORE_SEQ_BUMP,
  TANK_SESSION_STORAGE_KEY,
  TANK_SESSION_TTL_MS,
  type PersistedTankSession,
} from './sessionPersist';
import { initialUpgrades } from './upgrades';
import { GameEngine } from '../engine/gameEngine';
import { decodeMessage, encodeMessageBinary, type NetMessage, type StateMessage } from './protocol';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('sessionPersist & reload restoration', () => {
  it('round-trips an Ed25519 private key with identical PeerID', async () => {
    const { privateKey, privateKeyB64 } = await generatePersistedPrivateKey();
    const restored = decodePersistedPrivateKey(privateKeyB64);
    expect(restored).not.toBeNull();
    expect(peerIdFromPrivateKey(restored!).toString()).toBe(peerIdFromPrivateKey(privateKey).toString());
  });

  it('saves, loads, expires, and rejects corrupted sessions cleanly', async () => {
    const storage = createMemoryStorage();
    const { privateKeyB64 } = await generatePersistedPrivateKey();
    const eco = initialUpgrades();
    eco.points = 120;
    eco.spentPoints = 80;
    eco.levels.damage = 2;
    const session: PersistedTankSession = {
      version: 1,
      savedAtWallMs: 1_000_000,
      playerName: 'Commander',
      privateKeyB64,
      x: 42.5,
      z: -31.25,
      hullYaw: 1.2,
      turretYaw: -0.4,
      hp: 78,
      shield: 15,
      alive: true,
      kills: 4,
      eco,
      seq: 350,
      shellIdSeq: 120,
      ramSeq: 9,
      arenaEntered: true,
    };

    expect(saveTankSession(session, storage)).toBe(true);
    const loaded = loadTankSession(1_005_000, storage);
    expect(loaded).toEqual(session);

    // Expired after TTL -> null
    expect(loadTankSession(1_000_000 + TANK_SESSION_TTL_MS + 1, storage)).toBeNull();

    // Corrupted private key -> null
    storage.setItem(TANK_SESSION_STORAGE_KEY, JSON.stringify({ ...session, privateKeyB64: 'not-a-valid-key!' }));
    expect(loadTankSession(1_005_000, storage)).toBeNull();

    clearTankSession(storage);
    expect(storage.getItem(TANK_SESSION_STORAGE_KEY)).toBeNull();
  });

  it('restores exact tank state on reload with bumped seq so peers immediately accept state', async () => {
    const storage = createMemoryStorage();
    const engine1 = await GameEngine.create({
      playerName: 'ReloadAce',
      disableNetwork: true,
      autoTick: false,
      sessionStorage: storage,
    });
    engine1.start();
    engine1.teleportLocal(64, -48, 0.75);
    (engine1 as unknown as { award: (n: number) => void }).award(300);
    engine1.buyUpgrade('maxHp');
    engine1.buyUpgrade('damage');
    engine1.tick(0.05, null);
    expect(engine1.persistSessionNow(true)).toBe(true);
    const snap1 = engine1.getHudSnapshot();
    const saved = loadTankSession(Date.now(), storage);
    expect(saved).not.toBeNull();
    engine1.dispose();

    // Simulate page reload into a brand-new GameEngine instance reading the same sessionStorage.
    const engine2 = await GameEngine.create({
      playerName: saved!.playerName,
      disableNetwork: true,
      autoTick: false,
      restoredSession: saved,
      sessionStorage: storage,
    });
    engine2.start();
    const pose2 = engine2.getLocalPose();
    const snap2 = engine2.getHudSnapshot();
    expect(pose2.x).toBeCloseTo(64, 1);
    expect(pose2.z).toBeCloseTo(-48, 1);
    expect(snap2.eco.points).toBe(snap1.eco.points);
    expect(snap2.eco.spentPoints).toBe(snap1.eco.spentPoints);
    expect(snap2.eco.levels.maxHp).toBe(1);
    expect(snap2.eco.levels.damage).toBe(1);
    expect(snap2.maxHp).toBe(snap1.maxHp);

    // Attach mock network and verify post-reload state seq is bumped by +1000
    // AND wire-encoded backwards-compatibly (compact 0x07 binary on steady ticks,
    // JSON fallback when XP is included — never emitting unknown binary tag 0x08).
    const published: NetMessage[] = [];
    const e2Any = engine2 as unknown as {
      net: { publish: (m: NetMessage) => void; stop: () => Promise<void>; connectedPlayerPeerIds: () => string[]; connEvidence: () => []; reportPlayers: () => void };
      localPeerId: string;
      publishLocalStateNow: (opts?: { includeXp?: boolean }) => boolean;
      lastTickWallMs: number;
    };
    e2Any.net = {
      publish: (m) => published.push(m),
      stop: async () => undefined,
      connectedPlayerPeerIds: () => [],
      connEvidence: () => [],
      reportPlayers: () => undefined,
    };
    e2Any.localPeerId = '12D3KooWReloadPeerA';
    engine2.enterAnyway();
    engine2.tick(0.05, null);
    published.length = 0;

    // 1st publish includes XP (JSON fallback, readable by all old + new versions)
    expect(e2Any.publishLocalStateNow({ includeXp: true })).toBe(true);
    // 2nd immediate publish omits XP (compact binary 0x07, readable by all old + new versions)
    expect(e2Any.publishLocalStateNow()).toBe(true);

    expect(published.length).toBe(2);
    const first = published[0] as StateMessage;
    const second = published[1] as StateMessage;
    expect(first.seq).toBeGreaterThanOrEqual(saved!.seq + SESSION_RESTORE_SEQ_BUMP);
    expect(second.seq).toBe(first.seq + 1);
    expect(first.xp).toBe(300);
    expect(second.xp).toBeUndefined();

    const enc1 = encodeMessageBinary(first);
    const enc2 = encodeMessageBinary(second);
    expect(enc1[0]).toBe(0x7b); // JSON '{'
    expect(enc2[2]).toBe(0x07); // compact binary v2 (scale)
    expect(decodeMessage(enc1)).toEqual(first);
    expect((decodeMessage(enc2) as StateMessage).x).toBeCloseTo(64, 1);

    // Background keepalive test: when rAF stalls for >= 900ms (unfocused/hidden tab),
    // stepBackgroundKeepalive ticks the sim and publishes a fresh state heartbeat
    // so other players never prune the tank.
    published.length = 0;
    const fakeNow = e2Any.lastTickWallMs + 1200;
    expect(engine2.stepBackgroundKeepalive(fakeNow)).toBe(true);
    expect(published.some((m) => m.kind === 'state')).toBe(true);

    engine2.dispose();
  });
});
