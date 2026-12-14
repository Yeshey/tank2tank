import { describe, expect, it } from 'vitest';
import { BITSWAP_ABORT_FAILFAST_MS, bitswapAbortStalled, normalizeKuboGateway } from './bitswapProbe';

describe('bitswapAbortStalled (BUG-2 fail-fast classifier)', () => {
  it('fires only past the window with zero aborts', () => {
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 1, 0)).toBe(true);
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS, 0)).toBe(false);
    expect(bitswapAbortStalled(0, 0)).toBe(false);
  });

  it('never fires once the gateway-cut engaged (any abort at all)', () => {
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 60_000, 1)).toBe(false);
    expect(bitswapAbortStalled(BITSWAP_ABORT_FAILFAST_MS + 60_000, 27)).toBe(false);
  });

  it('invalid elapsed never classifies as stalled (broken clock ≠ dead cut)', () => {
    expect(bitswapAbortStalled(Number.NaN, 0)).toBe(false);
    expect(bitswapAbortStalled(Number.POSITIVE_INFINITY, 0)).toBe(false);
    expect(bitswapAbortStalled(Number.NEGATIVE_INFINITY, 0)).toBe(false);
  });

  it('window is generous vs the 300s seeded poll it guards', () => {
    expect(BITSWAP_ABORT_FAILFAST_MS).toBeGreaterThanOrEqual(60_000);
    expect(BITSWAP_ABORT_FAILFAST_MS).toBeLessThan(300_000);
  });
});

describe('normalizeKuboGateway (QA @002970d env-override nit)', () => {
  const FALLBACK = 'http://127.0.0.1:8181';

  it('defaults to Kubo :8181 for missing/empty input', () => {
    expect(normalizeKuboGateway(undefined)).toBe(FALLBACK);
    expect(normalizeKuboGateway('')).toBe(FALLBACK);
    expect(normalizeKuboGateway('   ')).toBe(FALLBACK);
  });

  it('accepts http/https overrides and strips trailing slashes', () => {
    expect(normalizeKuboGateway('https://skyloft.tailb6874b.ts.net:8452/')).toBe('https://skyloft.tailb6874b.ts.net:8452');
    expect(normalizeKuboGateway('http://127.0.0.1:8181//')).toBe(FALLBACK);
    expect(normalizeKuboGateway('  http://10.0.0.2:9999  ')).toBe('http://10.0.0.2:9999');
  });

  it('falls back for non-http(s) or unparseable input', () => {
    expect(normalizeKuboGateway('ftp://127.0.0.1:8181')).toBe(FALLBACK);
    expect(normalizeKuboGateway('not a url')).toBe(FALLBACK);
    expect(normalizeKuboGateway('127.0.0.1:8181')).toBe(FALLBACK);
  });
});
