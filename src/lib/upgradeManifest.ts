// Server-as-source-of-truth incremental upgrades: `skyloft` signs a
// tiny (~300B) upgrade manifest; browsers verify it with WebCrypto
// Ed25519, gossip it peer-to-peer (ManifestTracker dedups so each
// peer forwards a given manifest at most once — O(log N) hops), and
// fetch only the changed IPFS blocks from the new root CID over
// Bitswap after a deterministic per-peer jitter delay
// (rolloutDelayMs) so a release never stampedes skyloft's Kubo node
// with 10,000 simultaneous fetches.
//
// This module is pure logic + WebCrypto: no network, no DOM, no
// libp2p/Helia imports, so it loads anywhere (browser, Node release
// tooling, unit tests) and can never break gameplay by failing to
// import. Verification failures are values (`false` / rejected
// manifests), never throws into the game loop.

export interface UpgradeManifest {
  /** Semver or monotonic dotted version, e.g. "0.2.0" or "2026.12.21.1". */
  version: string;
  /** Pinned IPFS CID of the full game bundle for this version. */
  rootCid: string;
  /** Optional small JSON config CID for hot-reloadable balance tweaks. */
  configCid?: string;
  /** Minimum compatible wire protocol version. */
  minProtocol: number;
  /** Jitter window in seconds (e.g. 60..600) spreading fetches after release. */
  rolloutWindowS: number;
  /** Unix ms issuance timestamp (tie-breaker for same-version re-pins). */
  issuedAt: number;
  /** Base64url Ed25519 signature over canonicalManifestPayload. */
  sig: string;
}

/** Hot-reloadable balance patch from the manifest's config CID.
 *  Every field is OPTIONAL and independently range-validated by
 *  validateBalanceOverride: an out-of-range / non-finite / wrong-typed
 *  field is dropped (the stock constant keeps applying), unknown keys
 *  are stripped, and a patch with no valid fields collapses to null —
 *  so even a hostile or corrupted config can never break physics. */
export interface BalanceOverride {
  shellDamage?: number;
  fireCooldown?: number;
  maxLinearVelocity?: number;
  wallHp?: number;
}

/** Accepted ranges, anchored generous-but-sane around the stock
 *  constants (SHELL_DAMAGE 34, FIRE_COOLDOWN 0.38s,
 *  MAX_LINEAR_VELOCITY 12, ARENA_WALL_HP 204 in src/constants.ts):
 *  wide enough for real balance tuning, far too narrow for a broken
 *  config to one-shot tanks, fire infinitely fast, or wall off play. */
export const BALANCE_LIMITS: Record<keyof BalanceOverride, { min: number; max: number }> = {
  shellDamage: { min: 1, max: 200 },
  fireCooldown: { min: 0.05, max: 5 },
  maxLinearVelocity: { min: 1, max: 50 },
  wallHp: { min: 10, max: 5000 },
};

/**
 * Validate an untrusted balance patch (e.g. parsed config-CID JSON).
 * Returns a sanitized copy holding only known, finite, in-range
 * fields — or null when nothing usable remains (non-object, array,
 * empty, or every field invalid). Never throws, never mutates `raw`,
 * and copies field-by-field from a fixed key list, so prototype
 * pollution keys (`__proto__`, `constructor`) can never leak through.
 */
export function validateBalanceOverride(raw: unknown): BalanceOverride | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: BalanceOverride = {};
  let kept = 0;
  for (const key of Object.keys(BALANCE_LIMITS) as Array<keyof BalanceOverride>) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue;
    const v = src[key];
    const { min, max } = BALANCE_LIMITS[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) continue;
    out[key] = v;
    kept += 1;
  }
  return kept > 0 ? out : null;
}

/**
 * Deterministic canonical signing payload: a domain-separated,
 * newline-joined tuple of the signed fields in fixed order
 * (Omit<'sig'>). Numbers stringify via String() (integers stay bare,
 * e.g. issuedAt ms); an absent configCid signs as the empty field so
 * "no config" and "empty config CID" can never be confused. Any
 * single-field tamper changes these bytes and fails verification.
 */
export function canonicalManifestPayload(m: Omit<UpgradeManifest, 'sig'>): Uint8Array {
  const text = `tank2tank-manifest-v1\n${m.version}\n${m.rootCid}\n${m.configCid ?? ''}\n${m.minProtocol}\n${m.rolloutWindowS}\n${m.issuedAt}`;
  return new TextEncoder().encode(text);
}

// --- base64 / base64url helpers (pure JS; no Buffer/btoa dependency,
// so identical behaviour in browsers, workers, and Node) ------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL_VALUES: Record<string, number> = (() => {
  const t: Record<string, number> = {};
  for (let i = 0; i < B64.length; i++) t[B64[i]] = i;
  t['-'] = 62;
  t['_'] = 63;
  return t;
})();

function bytesToBase64(bytes: Uint8Array, urlSafe: boolean): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return urlSafe ? out.split('+').join('-').split('/').join('_').split('=').join('') : out;
}

/** Strict-ish decoder: accepts standard or URL-safe alphabets, with
 *  or without padding and surrounding whitespace. Returns null on
 *  any character outside the alphabet (callers turn that into a
 *  plain `false`, never a throw). */
function base64ToBytes(text: string): Uint8Array | null {
  if (typeof text !== 'string') return null;
  const clean = text.trim().split('=').join('');
  if (clean.length === 0) return new Uint8Array(0);
  // A final quantum of 1 char (6 bits) can never encode a byte.
  if (clean.length % 4 === 1) return null;
  const bytes: number[] = [];
  let acc = 0;
  let accBits = 0;
  for (const ch of clean) {
    const v = B64URL_VALUES[ch];
    if (v === undefined) return null;
    acc = (acc << 6) | v;
    accBits += 6;
    if (accBits >= 8) {
      accBits -= 8;
      bytes.push((acc >> accBits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function subtleCrypto(): Crypto | null {
  try {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    return c && c.subtle ? c : null;
  } catch { return null; }
}

/**
 * Verify a manifest's Ed25519 signature against the authority's SPKI
 * public key (base64, standard or URL-safe). TOTAL: returns false on
 * missing/unsupported WebCrypto, malformed key/signature encodings,
 * or any mismatch — NEVER throws, so gossip handlers can call it on
 * fully attacker-controlled input.
 */
export async function verifyManifestSignature(m: UpgradeManifest, publicKeySpkiBase64: string): Promise<boolean> {
  try {
    const subtle = subtleCrypto()?.subtle;
    if (!subtle || !m || typeof m.sig !== 'string') return false;
    const spki = base64ToBytes(publicKeySpkiBase64);
    const sig = base64ToBytes(m.sig);
    if (!spki || spki.length === 0 || !sig || sig.length === 0) return false;
    const key = await subtle.importKey('spki', spki as BufferSource, { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, key, sig as BufferSource, canonicalManifestPayload(m) as BufferSource);
  } catch {
    return false;
  }
}

/**
 * Sign a manifest (release tooling / tests) with the authority's
 * PKCS8 private key (base64) and return the base64url signature.
 * Unlike verify this MAY reject (missing WebCrypto / bad key) —
 * signing is a trusted-side operation where failing loudly is right.
 */
export async function signManifest(m: Omit<UpgradeManifest, 'sig'>, privateKeyPkcs8Base64: string): Promise<string> {
  const subtle = subtleCrypto()?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle unavailable (Ed25519 signing unsupported)');
  const pkcs8 = base64ToBytes(privateKeyPkcs8Base64);
  if (!pkcs8 || pkcs8.length === 0) throw new Error('invalid PKCS8 private key encoding');
  const key = await subtle.importKey('pkcs8', pkcs8 as BufferSource, { name: 'Ed25519' }, false, ['sign']);
  const sig = await subtle.sign({ name: 'Ed25519' }, key, canonicalManifestPayload(m) as BufferSource);
  return bytesToBase64(new Uint8Array(sig), true);
}

/** Fresh Ed25519 authority keypair, exported as base64 SPKI (public,
 *  safe to pin in clients / bootstrap.json) and base64 PKCS8
 *  (private, release-tooling secret only). */
export async function generateAuthorityKeypair(): Promise<{ publicKeySpkiBase64: string; privateKeyPkcs8Base64: string }> {
  const subtle = subtleCrypto()?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle unavailable (Ed25519 keygen unsupported)');
  const pair = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const [spki, pkcs8] = await Promise.all([
    subtle.exportKey('spki', pair.publicKey),
    subtle.exportKey('pkcs8', pair.privateKey),
  ]);
  return {
    publicKeySpkiBase64: bytesToBase64(new Uint8Array(spki), false),
    privateKeyPkcs8Base64: bytesToBase64(new Uint8Array(pkcs8), false),
  };
}

/**
 * Numeric dotted-version comparison: "0.2.10" > "0.2.2",
 * "2026.12.21.2" > "2026.12.21.1", missing segments count as 0
 * ("1.2" == "1.2.0"). A leading "v" is tolerated; each segment
 * contributes its leading integer (so "2-rc1" reads as 2). Returns
 * -1 / 0 / 1. Total: garbage in still returns a deterministic sign.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (s: unknown): number[] => String(s ?? '')
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((seg) => {
      const n = Number.parseInt(seg, 10);
      return Number.isFinite(n) ? n : 0;
    });
  const pa = parts(a);
  const pb = parts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** FNV-1a 32-bit over the string's UTF-16 code units, finished with
 *  a MurmurHash-style avalanche mix (Math.imul keeps it exact 32-bit
 *  in every engine) so near-identical peer ids ("…-1", "…-2") still
 *  spread across the whole window instead of clustering. */
function hashPeerId(peerId: string): number {
  let h = 0x811c9dc5;
  const s = String(peerId ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Deterministic rollout jitter: hash(peerId) mapped evenly onto
 * [0, rolloutWindowS * 1000] ms (window capped at 3600s so a typo'd
 * manifest cannot postpone an upgrade for a day; non-positive or
 * non-finite windows mean "fetch now", i.e. 0). Same peer + same
 * window always yields the same delay, and the population spreads
 * roughly uniformly, so post-release Bitswap fetches trickle over
 * the window instead of stampeding skyloft at t=0.
 */
export function rolloutDelayMs(peerId: string, rolloutWindowS: number): number {
  if (typeof rolloutWindowS !== 'number' || !Number.isFinite(rolloutWindowS) || rolloutWindowS <= 0) return 0;
  const windowMs = Math.min(rolloutWindowS, 3600) * 1000;
  return Math.floor((hashPeerId(peerId) / 0x100000000) * windowMs);
}

export type ManifestTrackerState = 'up-to-date' | 'scheduled' | 'fetching' | 'ready-to-reload';

/**
 * Monotonic upgrade tracker + gossip dedup.
 *
 * acceptManifest contract:
 * - Newer version than current → accepted, gossip-worthy, fetch
 *   scheduled at nowMs + rolloutDelayMs(selfPeerId, rolloutWindowS),
 *   state becomes 'scheduled'.
 * - Equal version with a DIFFERENT rootCid and a NEWER issuedAt than
 *   the accepted manifest (a same-version re-pin) → accepted the same
 *   way; this is the only rollback-shaped exception, and it still
 *   requires a strictly newer issuance.
 * - Older or equal versions otherwise (including an older version
 *   with a newer issuedAt — anti-rollback) → rejected, never gossiped.
 * - An exact repeat of the accepted manifest (the common gossip-dupe)
 *   → rejected with shouldGossip:false and no reschedule: each peer
 *   forwards a given manifest at most once, giving O(log N) spread
 *   without rebroadcast storms.
 * - Malformed manifests (empty version/rootCid, non-finite fields)
 *   → rejected. Signature verification stays the caller's job
 *   (verifyManifestSignature before acceptManifest).
 *
 * Signature verification is deliberately NOT done here: the tracker
 * is synchronous gossip bookkeeping, and verification is async
 * WebCrypto the net layer performs once per distinct manifest.
 */
export class ManifestTracker {
  currentVersion: string | null;
  latestManifest: UpgradeManifest | null;
  readonly seenVersions = new Set<string>();
  state: ManifestTrackerState = 'up-to-date';
  /** nowMs-based instant the scheduled fetch becomes due (null when
   *  nothing is scheduled). Exposed so Phase-2 wiring can arm one
   *  timer for the newest accepted manifest only. */
  scheduledFetchAtMs: number | null = null;

  #seenManifestKeys = new Set<string>();

  constructor(currentVersion: string | null = null) {
    this.currentVersion = currentVersion && currentVersion.length > 0 ? currentVersion : null;
    this.latestManifest = null;
    if (this.currentVersion) this.seenVersions.add(this.currentVersion);
  }

  acceptManifest(
    m: UpgradeManifest,
    selfPeerId: string,
    nowMs: number,
  ): { accepted: boolean; shouldGossip: boolean; fetchAtMs: number | null } {
    const reject = { accepted: false, shouldGossip: false, fetchAtMs: null };
    if (!m || typeof m.version !== 'string' || m.version.trim() === '') return reject;
    if (typeof m.rootCid !== 'string' || m.rootCid.trim() === '') return reject;
    if (!Number.isFinite(m.issuedAt) || !Number.isFinite(m.minProtocol) || !Number.isFinite(m.rolloutWindowS)) return reject;

    const key = `${m.version}\n${m.rootCid}\n${m.issuedAt}`;
    // Exact gossip repeat of an already-accepted manifest: dedupe.
    if (this.#seenManifestKeys.has(key)) return reject;

    if (this.currentVersion !== null) {
      const cmp = compareVersions(m.version, this.currentVersion);
      if (cmp < 0) return reject; // anti-rollback: older never wins
      if (cmp === 0) {
        const cur = this.latestManifest;
        const isRepin = !!cur && cur.version === m.version && cur.rootCid !== m.rootCid && m.issuedAt > cur.issuedAt;
        if (!isRepin) return reject;
      }
    }

    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const fetchAtMs = now + rolloutDelayMs(selfPeerId, m.rolloutWindowS);
    this.currentVersion = m.version;
    this.latestManifest = { ...m };
    this.seenVersions.add(m.version);
    this.#seenManifestKeys.add(key);
    this.scheduledFetchAtMs = fetchAtMs;
    this.state = 'scheduled';
    return { accepted: true, shouldGossip: true, fetchAtMs };
  }

  /** 'scheduled' → 'fetching' (the rollout instant arrived and the
   *  incremental prefetch started). No-op from other states. */
  markFetching(): void {
    if (this.state === 'scheduled') this.state = 'fetching';
  }

  /** Any post-accept state → 'ready-to-reload' (new blocks landed;
   *  caller may reload the page onto the new CID). */
  markReadyToReload(): void {
    if (this.state === 'scheduled' || this.state === 'fetching') {
      this.state = 'ready-to-reload';
      this.scheduledFetchAtMs = null;
    }
  }
}
