/**
 * Pure helpers for the BUG-2 live Bitswap proof
 * (`tests/prod-kubo-bitswap.spec.ts`), extracted so the spec's
 * fail-fast classification is unit-testable without importing the
 * Playwright spec (which registers tests on import).
 *
 * QA @002970d BUG-2 detail: peer B's page-load fetches were SEEN
 * (27 URL hits) but `abortedBlocks` stayed 0 and B's walk logs were
 * empty for the full 300s seeded poll — the gateway-cut abort route
 * never engaged on the fetches that matter, so the run burned its
 * whole budget proving nothing. B's walk starts on page load
 * (independent of mesh), so its first bare-CID block fetch must hit
 * the abort route within seconds; the generous window below leaves
 * ample room for a heavily loaded host before classifying the run
 * as fail-fast with a trace.
 */
export const BITSWAP_ABORT_FAILFAST_MS = 120_000;

/**
 * True when the gateway-cut has provably not engaged: no aborted
 * block fetch after more than the fail-fast window since B joined.
 * Invalid elapsed inputs (NaN / ±Infinity) never classify as
 * stalled — a broken clock must not fail a run that may be healthy.
 */
export function bitswapAbortStalled(elapsedMs: number, abortedBlocks: number): boolean {
  return abortedBlocks === 0 && Number.isFinite(elapsedMs) && elapsedMs > BITSWAP_ABORT_FAILFAST_MS;
}

/**
 * QA @002970d residual nit: the bitswap spec hard-coded gateway
 * `http://127.0.0.1:8181` with no override. Normalises an env-provided
 * gateway: trims whitespace + trailing slashes (route patterns and
 * URL joins stay exact), falls back to the Kubo :8181 default for
 * empty/invalid input.
 */
export function normalizeKuboGateway(raw: string | undefined): string {
  const fallback = 'http://127.0.0.1:8181';
  const v = (raw ?? '').trim().replace(/\/+$/, '');
  if (!v) return fallback;
  try {
    const u = new URL(v);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
  } catch {
    return fallback;
  }
  return v;
}

/**
 * Zero-error gate predicate for the Lane-0 E2E specs (`p2p.spec.ts`,
 * `tests/prod-kubo.spec.ts`) — the Lane-1 smoke un-masking
 * (#29953681, QA BUG-37 lesson) applied to the net specs. Lane-1
 * handed this off explicitly: "Lane-0 `p2p.spec.ts` carries the same
 * `/WebGL/` blanket — handoff noted, not edited here (lane boundary)."
 *
 * The old blanket filter (`!/WebGL|GT-|GPU|favicon/i`) masked EVERY
 * WebGL-prefixed line, including a hard shader-compile failure —
 * `THREE.WebGLProgram: Shader Error … VALIDATE_STATUS false` and the
 * 257× `WebGL: INVALID_OPERATION: useProgram: program not valid`
 * follow-ons sailed through two audits (BUG-37). Now only NAMED
 * driver/process noise is filtered (context-loss notices, GPU
 * process warnings, SwiftShader/software-renderer chatter, GT-*
 * driver banners, favicon) — `Shader Error` / `VALIDATE_STATUS` /
 * `INVALID_OPERATION` lines are NEVER filtered and FAIL the gate.
 * Extra per-spec allowances (e.g. RTC-less `RTCPeerConnection is not
 * defined`, or the prod mesh leg's 404/ERR_FAILED/WebSocket ignore
 * set) are passed as regexes and ORed in — an extra allowance can
 * never re-blanket `/WebGL/`. Pure + unit-tested (the probe below
 * pins: shader lines survive, named noise is dropped, extras don't
 * blanket).
 */
const WEBGL_DRIVER_NOISE_FILTERS: readonly RegExp[] = [
  /WebGL.*(context|lost|warning|info|renderer|vendor)/i,
  /SwiftShader|software.*WebGL|ANGLE.*fallback/i,
];

export function isFilteredE2eError(error: string, extraFilters: readonly RegExp[] = []): boolean {
  if (/GT-|GPU|favicon/i.test(error)) return true;
  if (WEBGL_DRIVER_NOISE_FILTERS.some((re) => re.test(error))) return true;
  return extraFilters.some((re) => re.test(error));
}

export function realE2eErrors(errors: readonly string[], extraFilters: readonly RegExp[] = []): string[] {
  return errors.filter((e) => !isFilteredE2eError(e, extraFilters));
}
