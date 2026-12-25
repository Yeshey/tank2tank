// Per-tab session persistence for Tank2Tank reloads.
// Uses `window.sessionStorage` (scoped to ONE browser tab) so reloading the
// page brings the player straight back into their exact tank — same libp2p
// PeerID (Ed25519 private key), position, HP, shield, XP, upgrades, kills,
// and callsign — while opening a second tab still starts a distinct tank.

import { generateKeyPair, privateKeyFromProtobuf, privateKeyToProtobuf } from '@libp2p/crypto/keys';
import type { PrivateKey } from '@libp2p/interface';
import { initialUpgrades, UPGRADE_TRACKS, type UpgradeState, type UpgradeTrack } from './upgrades';

export const TANK_SESSION_STORAGE_KEY = 'tank2tank:session:v1';
/** Persisted tank snapshot expires after 10 minutes of inactivity. */
export const TANK_SESSION_TTL_MS = 10 * 60 * 1000;
/** Sequence bump applied on restore so post-reload packets always advance past
 *  any last-sent packet even if the tab reloaded just before a periodic save. */
export const SESSION_RESTORE_SEQ_BUMP = 1000;

export interface PersistedTankSession {
  version: 1;
  savedAtWallMs: number;
  playerName: string;
  /** Base64-encoded libp2p Ed25519 PrivateKey protobuf. */
  privateKeyB64: string;
  x: number;
  z: number;
  hullYaw: number;
  turretYaw: number;
  hp: number;
  shield: number;
  alive: boolean;
  kills: number;
  eco: UpgradeState;
  seq: number;
  shellIdSeq: number;
  ramSeq: number;
  arenaEntered: boolean;
}

const ALL_UPGRADE_TRACKS = Object.keys(UPGRADE_TRACKS) as UpgradeTrack[];

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function generatePersistedPrivateKey(): Promise<{ privateKey: PrivateKey; privateKeyB64: string }> {
  const privateKey = await generateKeyPair('Ed25519');
  const raw = privateKeyToProtobuf(privateKey);
  return { privateKey, privateKeyB64: bytesToBase64(raw) };
}

export function decodePersistedPrivateKey(b64: string): PrivateKey | null {
  try {
    if (typeof b64 !== 'string' || b64.length < 16 || b64.length > 512) return null;
    const raw = base64ToBytes(b64);
    if (raw.length < 32) return null;
    return privateKeyFromProtobuf(raw);
  } catch {
    return null;
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function sanitizeEco(raw: unknown): UpgradeState {
  const base = initialUpgrades();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  const points = typeof r.points === 'number' && Number.isFinite(r.points) && r.points >= 0 ? r.points : 0;
  const spentPoints = typeof r.spentPoints === 'number' && Number.isFinite(r.spentPoints) && r.spentPoints >= 0 ? r.spentPoints : 0;
  const survivalBankS = typeof r.survivalBankS === 'number' && Number.isFinite(r.survivalBankS) && r.survivalBankS >= 0 ? r.survivalBankS : 0;
  const rawLevels = r.levels && typeof r.levels === 'object' ? (r.levels as Record<string, unknown>) : {};
  const levels = { ...base.levels };
  for (const track of ALL_UPGRADE_TRACKS) {
    const v = rawLevels[track];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 50) {
      levels[track] = Math.floor(v);
    }
  }
  return { points, spentPoints, survivalBankS, levels };
}

export function loadTankSession(nowWallMs: number = Date.now(), storage: Storage | null = defaultStorage()): PersistedTankSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TANK_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const o = parsed as Record<string, unknown>;
    if (o.version !== 1) return null;
    if (typeof o.savedAtWallMs !== 'number' || !Number.isFinite(o.savedAtWallMs)) return null;
    const ageMs = nowWallMs - o.savedAtWallMs;
    if (ageMs < -60_000 || ageMs > TANK_SESSION_TTL_MS) return null;
    if (typeof o.playerName !== 'string' || o.playerName.trim().length === 0 || o.playerName.length > 64) return null;
    if (typeof o.privateKeyB64 !== 'string' || !decodePersistedPrivateKey(o.privateKeyB64)) return null;
    const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    if (
      !finite(o.x) || Math.abs(o.x) > 1e6 ||
      !finite(o.z) || Math.abs(o.z) > 1e6 ||
      !finite(o.hullYaw) || !finite(o.turretYaw) ||
      !finite(o.hp) || o.hp < 0 || o.hp > 10_000 ||
      !finite(o.shield) || o.shield < 0 || o.shield > 10_000 ||
      typeof o.alive !== 'boolean' ||
      !finite(o.kills) || o.kills < 0 ||
      !finite(o.seq) || o.seq < 1 ||
      !finite(o.shellIdSeq) || o.shellIdSeq < 1 ||
      !finite(o.ramSeq) || o.ramSeq < 1 ||
      typeof o.arenaEntered !== 'boolean'
    ) {
      return null;
    }
    return {
      version: 1,
      savedAtWallMs: o.savedAtWallMs,
      playerName: o.playerName,
      privateKeyB64: o.privateKeyB64,
      x: o.x,
      z: o.z,
      hullYaw: o.hullYaw,
      turretYaw: o.turretYaw,
      hp: o.hp,
      shield: o.shield,
      alive: o.alive,
      kills: Math.floor(o.kills),
      eco: sanitizeEco(o.eco),
      seq: Math.floor(o.seq),
      shellIdSeq: Math.floor(o.shellIdSeq),
      ramSeq: Math.floor(o.ramSeq),
      arenaEntered: o.arenaEntered,
    };
  } catch {
    return null;
  }
}

export function saveTankSession(session: PersistedTankSession, storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(TANK_SESSION_STORAGE_KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function clearTankSession(storage: Storage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(TANK_SESSION_STORAGE_KEY);
  } catch {
    // ignore restricted storage errors
  }
}
