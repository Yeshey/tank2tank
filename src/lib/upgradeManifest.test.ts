import { describe, expect, it } from 'vitest';
import {
  ManifestTracker,
  canonicalManifestPayload,
  compareVersions,
  generateAuthorityKeypair,
  rolloutDelayMs,
  signManifest,
  validateBalanceOverride,
  verifyManifestSignature,
  type BalanceOverride,
  type UpgradeManifest,
} from './upgradeManifest';

// Signed incremental upgrade manifests: skyloft signs a tiny manifest,
// browsers verify (WebCrypto Ed25519), gossip it once per peer, and
// fetch changed blocks after a deterministic per-peer jitter delay.
// These tests pin: sign/verify round-trip, tamper/corruption failing
// closed (false, never a throw), numeric version ordering, rollout
// spread, tracker monotonicity + gossip dedup, and balance-override
// range validation (a malformed config can never break physics).

const ROOT_A = 'bafybeidszvxiiiwea75w2cmgsdyrgc355v7mf57v4hjqxwovehybknrxsm';
const ROOT_B = 'bafybeidvq553ihjzhnp3qrk44yhm3do2aaoqmmles2yu36t7rflfn3wkji';
const CONFIG = 'bafybeiderks4k6p3gdzyv52e3f6w5scay6ure55etgqnpaht44yu5sqjbm';

const unsigned = (over: Partial<Omit<UpgradeManifest, 'sig'>> = {}): Omit<UpgradeManifest, 'sig'> => ({
  version: '0.2.0',
  rootCid: ROOT_A,
  configCid: CONFIG,
  minProtocol: 3,
  rolloutWindowS: 300,
  issuedAt: 1_700_000_000_000,
  ...over,
});

const signed = async (over: Partial<Omit<UpgradeManifest, 'sig'>> = {}) => {
  const keys = await generateAuthorityKeypair();
  const body = unsigned(over);
  const sig = await signManifest(body, keys.privateKeyPkcs8Base64);
  return { manifest: { ...body, sig } satisfies UpgradeManifest, keys };
};

describe('canonicalManifestPayload', () => {
  it('is the exact domain-separated newline tuple of the signed fields', () => {
    const text = new TextDecoder().decode(canonicalManifestPayload(unsigned()));
    expect(text).toBe(
      `tank2tank-manifest-v1\n0.2.0\n${ROOT_A}\n${CONFIG}\n3\n300\n1700000000000`,
    );
  });

  it('signs an absent configCid as the empty field', () => {
    const text = new TextDecoder().decode(canonicalManifestPayload(unsigned({ configCid: undefined })));
    expect(text).toBe(`tank2tank-manifest-v1\n0.2.0\n${ROOT_A}\n\n3\n300\n1700000000000`);
  });

  it('is deterministic regardless of object key order', () => {
    const a = unsigned();
    const reordered: Omit<UpgradeManifest, 'sig'> = {
      issuedAt: a.issuedAt,
      rolloutWindowS: a.rolloutWindowS,
      minProtocol: a.minProtocol,
      configCid: a.configCid,
      rootCid: a.rootCid,
      version: a.version,
    };
    expect(new TextDecoder().decode(canonicalManifestPayload(reordered)))
      .toBe(new TextDecoder().decode(canonicalManifestPayload(a)));
  });
});

describe('Ed25519 sign + verify', () => {
  it('round-trips: generated authority keypair signs and verifies', async () => {
    const { manifest, keys } = await signed();
    expect(keys.publicKeySpkiBase64.length).toBeGreaterThan(20);
    expect(keys.privateKeyPkcs8Base64.length).toBeGreaterThan(20);
    expect(manifest.sig).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, unpadded
    expect(manifest.sig.length).toBe(86); // 64-byte Ed25519 signature
    await expect(verifyManifestSignature(manifest, keys.publicKeySpkiBase64)).resolves.toBe(true);
  });

  it('signing is deterministic (Ed25519) — same body + key, same sig', async () => {
    const keys = await generateAuthorityKeypair();
    const s1 = await signManifest(unsigned(), keys.privateKeyPkcs8Base64);
    const s2 = await signManifest(unsigned(), keys.privateKeyPkcs8Base64);
    expect(s1).toBe(s2);
  });

  it('any single-field tamper fails verification', async () => {
    const { manifest, keys } = await signed();
    const tampers: Array<Partial<UpgradeManifest>> = [
      { version: '0.2.1' },
      { rootCid: ROOT_B },
      { configCid: ROOT_B },
      { configCid: undefined },
      { minProtocol: 99 },
      { rolloutWindowS: 1 },
      { issuedAt: 1_700_000_000_001 },
    ];
    for (const t of tampers) {
      await expect(verifyManifestSignature({ ...manifest, ...t }, keys.publicKeySpkiBase64))
        .resolves.toBe(false);
    }
  });

  it('adding a configCid to a config-less signed manifest also fails', async () => {
    const { manifest, keys } = await signed({ configCid: undefined });
    await expect(verifyManifestSignature(manifest, keys.publicKeySpkiBase64)).resolves.toBe(true);
    await expect(verifyManifestSignature({ ...manifest, configCid: CONFIG }, keys.publicKeySpkiBase64))
      .resolves.toBe(false);
  });

  it('corrupted signature or key returns false and NEVER throws', async () => {
    const { manifest, keys } = await signed();
    const flipped = (manifest.sig[0] === 'A' ? 'B' : 'A') + manifest.sig.slice(1);
    const cases: Array<[UpgradeManifest, string]> = [
      [{ ...manifest, sig: flipped }, keys.publicKeySpkiBase64],
      [{ ...manifest, sig: '!!!not-base64!!!' }, keys.publicKeySpkiBase64],
      [{ ...manifest, sig: '' }, keys.publicKeySpkiBase64],
      [{ ...manifest, sig: manifest.sig.slice(0, 12) }, keys.publicKeySpkiBase64],
      [manifest, '%%%garbage%%%'],
      [manifest, ''],
      [manifest, keys.privateKeyPkcs8Base64], // PKCS8 used as SPKI: wrong key type/shape
    ];
    for (const [m, pub] of cases) {
      await expect(verifyManifestSignature(m, pub)).resolves.toBe(false);
    }
    // A different authority's key must not verify this manifest.
    const other = await generateAuthorityKeypair();
    await expect(verifyManifestSignature(manifest, other.publicKeySpkiBase64)).resolves.toBe(false);
    // Garbage manifest shapes are values, not exceptions.
    await expect(verifyManifestSignature(null as never, keys.publicKeySpkiBase64)).resolves.toBe(false);
    await expect(verifyManifestSignature({ ...manifest, sig: 42 as never }, keys.publicKeySpkiBase64)).resolves.toBe(false);
  });

  it('signManifest rejects loudly on a garbage private key (trusted-side op)', async () => {
    await expect(signManifest(unsigned(), '%%%')).rejects.toThrow();
    await expect(signManifest(unsigned(), '')).rejects.toThrow();
  });
});

describe('compareVersions', () => {
  it('orders numerically per dotted segment, not lexically', () => {
    expect(compareVersions('0.2.10', '0.2.2')).toBe(1);
    expect(compareVersions('0.2.2', '0.2.10')).toBe(-1);
    expect(compareVersions('2026.12.21.2', '2026.12.21.1')).toBe(1);
    expect(compareVersions('2026.12.21.1', '2026.12.21.2')).toBe(-1);
    expect(compareVersions('2.0.0', '10.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });

  it('treats missing segments as 0 and tolerates a leading v', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.1', '1.2')).toBe(1);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions(' 1.2.3 ', '1.2.3')).toBe(0);
  });
});

describe('rolloutDelayMs', () => {
  it('is 0 for non-positive or non-finite windows (fetch now)', () => {
    expect(rolloutDelayMs('peer-a', 0)).toBe(0);
    expect(rolloutDelayMs('peer-a', -10)).toBe(0);
    expect(rolloutDelayMs('peer-a', Number.NaN)).toBe(0);
    expect(rolloutDelayMs('peer-a', Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('is deterministic per peer and always inside [0, window)', () => {
    for (const id of ['peer-a', '12D3KooWPeerXYZ', '', 'peer-ü']) {
      const d = rolloutDelayMs(id, 600);
      expect(d).toBe(rolloutDelayMs(id, 600));
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(600_000);
      expect(Number.isInteger(d)).toBe(true);
    }
  });

  it('spreads a population roughly evenly across the window (no thundering herd)', () => {
    const N = 1000;
    const delays = Array.from({ length: N }, (_, i) => rolloutDelayMs(`peer-${i}`, 600));
    // Nearly all distinct slots: no giant clumps on one instant.
    expect(new Set(delays).size).toBeGreaterThan(900);
    // Each decile of the window holds a plausible uniform share.
    const buckets = new Array<number>(10).fill(0);
    for (const d of delays) buckets[Math.min(9, Math.floor(d / 60_000))] += 1;
    for (const count of buckets) {
      expect(count).toBeGreaterThanOrEqual(50);
      expect(count).toBeLessThanOrEqual(160);
    }
    // Near-identical ids do not cluster at the start (avalanche mix).
    const firstHundred = Array.from({ length: 100 }, (_, i) => rolloutDelayMs(`peer-${i}`, 600));
    expect(Math.max(...firstHundred)).toBeGreaterThan(300_000);
  });

  it('caps the window at 3600s even for absurd manifest values', () => {
    const d = rolloutDelayMs('peer-a', 999_999);
    expect(d).toBeGreaterThanOrEqual(0);
    expect(d).toBeLessThan(3_600_000);
    const delays = Array.from({ length: 1000 }, (_, i) => rolloutDelayMs(`p-${i}`, 999_999));
    expect(Math.max(...delays)).toBeGreaterThan(3_000_000); // cap window actually used
    expect(Math.min(...delays)).toBeLessThan(600_000);
  });
});

describe('validateBalanceOverride', () => {
  it('accepts an all-valid patch as a copy, stripping unknown keys', () => {
    const raw = { shellDamage: 40, fireCooldown: 0.3, maxLinearVelocity: 14, wallHp: 300, evil: 1 };
    const out = validateBalanceOverride(raw);
    expect(out).toEqual({ shellDamage: 40, fireCooldown: 0.3, maxLinearVelocity: 14, wallHp: 300 } satisfies BalanceOverride);
    expect(out).not.toBe(raw);
    expect(raw).toEqual({ shellDamage: 40, fireCooldown: 0.3, maxLinearVelocity: 14, wallHp: 300, evil: 1 });
  });

  it('returns null for non-objects, arrays and empty patches', () => {
    expect(validateBalanceOverride(null)).toBeNull();
    expect(validateBalanceOverride(undefined)).toBeNull();
    expect(validateBalanceOverride('shellDamage=40')).toBeNull();
    expect(validateBalanceOverride(42)).toBeNull();
    expect(validateBalanceOverride([40])).toBeNull();
    expect(validateBalanceOverride({})).toBeNull();
    expect(validateBalanceOverride({ unknownOnly: 1 })).toBeNull();
  });

  it('drops out-of-range / non-finite / wrong-typed fields, keeps valid siblings', () => {
    expect(validateBalanceOverride({ shellDamage: 0, maxLinearVelocity: 15 }))
      .toEqual({ maxLinearVelocity: 15 });
    expect(validateBalanceOverride({ shellDamage: 201, wallHp: 100 })).toEqual({ wallHp: 100 });
    expect(validateBalanceOverride({ fireCooldown: 0.04, shellDamage: 10 })).toEqual({ shellDamage: 10 });
    expect(validateBalanceOverride({ fireCooldown: Number.NaN, shellDamage: Number.POSITIVE_INFINITY, wallHp: 500 }))
      .toEqual({ wallHp: 500 });
    expect(validateBalanceOverride({ shellDamage: '40', maxLinearVelocity: null, wallHp: 250 }))
      .toEqual({ wallHp: 250 });
    // Every field invalid -> null (stock constants keep applying).
    expect(validateBalanceOverride({ shellDamage: -1, fireCooldown: 99, maxLinearVelocity: 0, wallHp: 9 })).toBeNull();
  });

  it('accepts the exact range boundaries', () => {
    expect(validateBalanceOverride({ shellDamage: 1, fireCooldown: 0.05, maxLinearVelocity: 1, wallHp: 10 }))
      .toEqual({ shellDamage: 1, fireCooldown: 0.05, maxLinearVelocity: 1, wallHp: 10 });
    expect(validateBalanceOverride({ shellDamage: 200, fireCooldown: 5, maxLinearVelocity: 50, wallHp: 5000 }))
      .toEqual({ shellDamage: 200, fireCooldown: 5, maxLinearVelocity: 50, wallHp: 5000 });
  });

  it('cannot be prototype-polluted and ignores inherited fields', () => {
    const hostile = JSON.parse('{"__proto__":{"polluted":true},"shellDamage":40}') as unknown;
    expect(validateBalanceOverride(hostile)).toEqual({ shellDamage: 40 });
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
    const inherited = Object.create({ shellDamage: 99 }) as object;
    expect(validateBalanceOverride(inherited)).toBeNull();
  });
});

describe('ManifestTracker', () => {
  const mk = (over: Partial<UpgradeManifest> = {}): UpgradeManifest => ({
    version: '0.2.0',
    rootCid: ROOT_A,
    minProtocol: 3,
    rolloutWindowS: 600,
    issuedAt: 1_700_000_000_000,
    sig: 'dummysig',
    ...over,
  });

  it('accepts a first newer manifest, schedules the jittered fetch, gossips once', () => {
    const t = new ManifestTracker();
    expect(t.state).toBe('up-to-date');
    expect(t.currentVersion).toBeNull();
    expect(t.latestManifest).toBeNull();
    const now = 5_000;
    const r = t.acceptManifest(mk(), 'self-peer', now);
    expect(r.accepted).toBe(true);
    expect(r.shouldGossip).toBe(true);
    expect(r.fetchAtMs).toBe(now + rolloutDelayMs('self-peer', 600));
    expect(r.fetchAtMs).toBeGreaterThanOrEqual(now);
    expect(r.fetchAtMs!).toBeLessThan(now + 600_000);
    expect(t.currentVersion).toBe('0.2.0');
    expect(t.latestManifest?.rootCid).toBe(ROOT_A);
    expect(t.state).toBe('scheduled');
    expect(t.seenVersions.has('0.2.0')).toBe(true);
  });

  it('dedups repeated gossip copies: no re-gossip, no reschedule', () => {
    const t = new ManifestTracker();
    const first = t.acceptManifest(mk(), 'self-peer', 5_000);
    const dupe = t.acceptManifest(mk(), 'self-peer', 9_000);
    expect(dupe).toEqual({ accepted: false, shouldGossip: false, fetchAtMs: null });
    expect(t.scheduledFetchAtMs).toBe(first.fetchAtMs);
  });

  it('rejects older versions (anti-rollback) even with a newer issuedAt', () => {
    const t = new ManifestTracker();
    t.acceptManifest(mk({ version: '0.2.0' }), 'p', 0);
    const r = t.acceptManifest(mk({ version: '0.1.9', issuedAt: 9_999_999_999_999 }), 'p', 100);
    expect(r).toEqual({ accepted: false, shouldGossip: false, fetchAtMs: null });
    expect(t.currentVersion).toBe('0.2.0');
    expect(t.latestManifest?.rootCid).toBe(ROOT_A);
  });

  it('rejects equal version + same root (not a re-pin), accepts equal version + different root + newer issuedAt', () => {
    const t = new ManifestTracker();
    t.acceptManifest(mk({ version: '0.2.0', rootCid: ROOT_A, issuedAt: 100 }), 'p', 0);
    // Same version, same root, newer issuance: still a dupe class.
    expect(t.acceptManifest(mk({ version: '0.2.0', rootCid: ROOT_A, issuedAt: 200 }), 'p', 10).accepted).toBe(false);
    // Same version, DIFFERENT root, OLDER issuance: rejected.
    expect(t.acceptManifest(mk({ version: '0.2.0', rootCid: ROOT_B, issuedAt: 50 }), 'p', 20).accepted).toBe(false);
    // Same version, different root, NEWER issuance: legitimate re-pin.
    const repin = t.acceptManifest(mk({ version: '0.2.0', rootCid: ROOT_B, issuedAt: 300 }), 'p', 30);
    expect(repin.accepted).toBe(true);
    expect(repin.shouldGossip).toBe(true);
    expect(t.latestManifest?.rootCid).toBe(ROOT_B);
    expect(t.currentVersion).toBe('0.2.0');
  });

  it('accepts strictly newer versions and then rejects the previous one', () => {
    const t = new ManifestTracker();
    t.acceptManifest(mk({ version: '0.2.0' }), 'p', 0);
    expect(t.acceptManifest(mk({ version: '0.2.1', rootCid: ROOT_B, issuedAt: 200 }), 'p', 10).accepted).toBe(true);
    expect(t.currentVersion).toBe('0.2.1');
    expect(t.acceptManifest(mk({ version: '0.2.0', rootCid: ROOT_A, issuedAt: 300 }), 'p', 20).accepted).toBe(false);
    expect(t.seenVersions.has('0.2.0')).toBe(true);
    expect(t.seenVersions.has('0.2.1')).toBe(true);
  });

  it('honours a seeded currentVersion (equal manifest without a latest is rejected)', () => {
    const t = new ManifestTracker('0.2.0');
    expect(t.acceptManifest(mk({ version: '0.2.0' }), 'p', 0).accepted).toBe(false);
    expect(t.acceptManifest(mk({ version: '0.1.0' }), 'p', 0).accepted).toBe(false);
    expect(t.acceptManifest(mk({ version: '0.3.0', rootCid: ROOT_B }), 'p', 0).accepted).toBe(true);
  });

  it('schedules immediately (fetchAtMs === now) when the rollout window is 0', () => {
    const t = new ManifestTracker();
    const r = t.acceptManifest(mk({ rolloutWindowS: 0 }), 'any-peer', 123_456);
    expect(r).toEqual({ accepted: true, shouldGossip: true, fetchAtMs: 123_456 });
  });

  it('rejects malformed manifests without touching state', () => {
    const t = new ManifestTracker();
    const bad: unknown[] = [
      null,
      mk({ version: '' }),
      mk({ version: '   ' }),
      mk({ rootCid: '' }),
      mk({ rootCid: '  ' }),
      mk({ issuedAt: Number.NaN }),
      mk({ rolloutWindowS: Number.POSITIVE_INFINITY }),
      mk({ minProtocol: Number.NaN }),
    ];
    for (const b of bad) {
      expect(t.acceptManifest(b as UpgradeManifest, 'p', 0))
        .toEqual({ accepted: false, shouldGossip: false, fetchAtMs: null });
    }
    expect(t.state).toBe('up-to-date');
    expect(t.currentVersion).toBeNull();
  });

  it('walks scheduled -> fetching -> ready-to-reload, and ignores out-of-order marks', () => {
    const t = new ManifestTracker();
    t.markFetching();
    expect(t.state).toBe('up-to-date');
    t.acceptManifest(mk(), 'p', 0);
    expect(t.state).toBe('scheduled');
    t.markReadyToReload();
    expect(t.state).toBe('ready-to-reload');
    expect(t.scheduledFetchAtMs).toBeNull();
    const t2 = new ManifestTracker();
    t2.acceptManifest(mk(), 'p', 0);
    t2.markFetching();
    expect(t2.state).toBe('fetching');
    t2.markReadyToReload();
    expect(t2.state).toBe('ready-to-reload');
  });
});
