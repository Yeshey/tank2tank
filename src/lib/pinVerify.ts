/**
 * Publish-time chunk verification for `scripts/pin.sh` (QA BUG-38,
 * @e216088): the advertised IPFS CID pointed at a chunk that PREDATED
 * the BUG-37 fade fix (`void main() {`-anchored `diffuseColor.a`
 * injection, no program-cache key) while `bootstrap.json` claimed the
 * fixed commit. Source-level unit tests + the local smoke gate both
 * exercise the WORKING TREE build — neither ever inspects the bytes
 * actually pinned. This pure classifier is the marker contract the
 * publish gate enforces on the built/pinned JS:
 *
 *  - REQUIRED markers (current-fix shape, must be present in the
 *    concatenated JS the entry page loads):
 *      `tank2tank-instanced-fade-v1`   — the fade program cache key
 *      `#include <color_fragment>`     — the post-declaration anchor
 *      `diffuseColor.a *=`             — the multiply itself
 *  - BANNED markers (the known-broken pre-fix shape, must be absent):
 *      a `.replace("void main() {", …)` anchor, or `diffuseColor.a`
 *      within the function head right after `void main() {`
 *      (use-before-declare). NOTE: bare `diffuseColor` after
 *      `void main() {` is LEGIT three.js (`vec4 diffuseColor =
 *      vec4( 1.0 );` is the first line of every fragment main) —
 *      the ban targets the `.a` injection signature only.
 *
 * `scripts/verify-pin.mjs` carries the same marker lists for the
 * shell-side gate (node, no deps, reads `dist/` or fetches the
 * gateway copy); `pinVerify.test.ts` pins both files to the same
 * literals so the two implementations cannot drift.
 */

/** One built JS chunk as text (name is only for failure messages). */
export interface PinChunk {
  name: string;
  text: string;
}

export const PIN_REQUIRED_MARKERS: readonly string[] = [
  'tank2tank-instanced-fade-v1',
  '#include <color_fragment>',
  'diffuseColor.a *=',
];

/**
 * The pre-fix BUG-37 shape. Deliberately specific: built bundles
 * legitimately contain `void main() {` inside three.js GLSL template
 * strings, so the ban is on the ANCHOR pattern (replace onto
 * `void main()`, or diffuseColor within the same function head),
 * never on the bare GLSL fragment.
 */
export const PIN_BANNED_PATTERNS: readonly RegExp[] = [
  /replace\(\s*["'`]void main\(\)/,
  /void main\(\) \{[^}]{0,60}diffuseColor\.a/,
];

/**
 * Asset refs (`src=`/`href=`) from a built `index.html`, normalised
 * to bare relative paths (`./assets/x.js` → `assets/x.js`). Only
 * `.js` refs are returned — the marker contract lives in JS chunks.
 */
export function pinAssetNames(indexHtml: string): string[] {
  const names: string[] = [];
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(indexHtml)) !== null) {
    const ref = m[1].trim();
    if (!ref.endsWith('.js')) continue;
    const bare = ref.replace(/^\.\//, '').replace(/^\//, '');
    if (bare) names.push(bare);
  }
  return names;
}

/**
 * Classify a set of built JS chunks against the BUG-38 marker
 * contract. Returns the list of failures (empty = publishable).
 * Fail-open never applies here: a publish gate that cannot find its
 * markers REFUSES — that is the entire point (BUG-38 sailed through
 * because nothing looked).
 */
export function verifyPinChunks(chunks: readonly PinChunk[]): string[] {
  const failures: string[] = [];
  if (chunks.length === 0) {
    return ['no JS chunks supplied (index.html referenced no .js assets?)'];
  }
  const joined = chunks.map((c) => c.text).join('\n');
  for (const marker of PIN_REQUIRED_MARKERS) {
    if (!joined.includes(marker)) {
      failures.push(`missing required marker ${JSON.stringify(marker)} — chunk predates the BUG-37 fade fix or is stale vs HEAD`);
    }
  }
  for (const pattern of PIN_BANNED_PATTERNS) {
    const hit = chunks.find((c) => pattern.test(c.text));
    if (hit) {
      failures.push(`banned pre-fix pattern ${pattern} found in ${hit.name} (BUG-37 shape: diffuseColor.a injected at void main() head)`);
    }
  }
  return failures;
}

/** Convenience: classify from raw index.html + chunk texts. */
export function verifyPinHtml(indexHtml: string, chunksByName: Readonly<Record<string, string>>): string[] {
  const names = pinAssetNames(indexHtml);
  if (names.length === 0) {
    return ['index.html references no .js assets — cannot verify pinned chunk'];
  }
  const missing = names.filter((n) => !(n in chunksByName));
  if (missing.length > 0) {
    return [`referenced chunks not supplied: ${missing.join(', ')}`];
  }
  return verifyPinChunks(names.map((n) => ({ name: n, text: chunksByName[n] })));
}

/** Skyloft's Kubo peer id — the provider every delegated-routing
 *  providers query for the live game CID must name (#29953751). */
export const SKYLOFT_KUBO_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

/**
 * #29953758 (human directive 2026-12-15 ~14:25 CET residual): the
 * fleet findability leg of the publish gate. `pin.sh` announces
 * (`ipfs provide once` — queued to burst workers, NOT yet published)
 * and `verify-published` proves commit↔CID, but nothing automated
 * proved the advertised CID is actually FINDABLE via the public
 * fleet every run since #29953751 re-checked it by hand with curl
 * (200 skyloft-provider on delegated-ipfs.dev; cid.contact 404 —
 * the IPNI ingestion is a separate pipeline, deliberately NOT gated:
 * delegated routing is the path browsers use). This classifier
 * checks a providers-query result: status must be 200 and the body
 * must name the skyloft Kubo peer id (ndjson `{"ID":"12D3…"}` lines
 * or a JSON `Providers` array). Fail-closed on empty/garbage bodies
 * and non-200 statuses. `scripts/verify-published.mjs --check-delegated`
 * is the no-deps twin (lockstep unit-pinned). Pure: takes the raw
 * response body text + status, no fetch (unit-testable offline).
 */
export function delegatedProviderFailures(
  status: number,
  body: string,
  expectedPeerId: string = SKYLOFT_KUBO_PEER_ID,
): string[] {
  const failures: string[] = [];
  if (status !== 200) {
    failures.push(`delegated providers query -> ${status} (expected 200; a fresh pin's provide may still be queued in burst workers)`);
    return failures;
  }
  const text = typeof body === 'string' ? body : '';
  if (!expectedPeerId || !text.includes(expectedPeerId)) {
    failures.push(`delegated providers response does not name skyloft Kubo ${JSON.stringify(expectedPeerId)} — fleet finders cannot locate the game CID (pin announced but not yet published, or provider record lost)`);
  }
  return failures;
}

/**
 * QA BUG-38 follow-up (P3, @e216088): `scripts/pin.sh` verifies the
 * chunk bytes, but the DASHBOARD publish step (`:8451/bootstrap.json`)
 * is a separate host-side write — it once advertised commit X while
 * pinning the chunk of commit Y. This classifier checks the published
 * payload against the commit that was actually pinned: `commit` must
 * equal the expected short hash (when one is supplied) and
 * `latestCid` must be a present, CID-shaped string. Fail-closed on
 * missing/misshapen fields. `scripts/verify-published.mjs` is the
 * no-deps twin (lockstep unit-pinned, same rule as the marker lists).
 */
export function publishedBootstrapFailures(
  payload: unknown,
  expectedCommit: string,
): string[] {
  const failures: string[] = [];
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return ['published bootstrap payload is not a JSON object'];
  }
  const p = payload as Record<string, unknown>;
  const commit = typeof p.commit === 'string' ? p.commit : '';
  if (expectedCommit && commit !== expectedCommit) {
    failures.push(
      `published commit ${JSON.stringify(commit)} != pinned commit ${JSON.stringify(expectedCommit)} — dashboard advertises a tree whose chunk was not pinned (BUG-38 shape)`,
    );
  }
  const cid = typeof p.latestCid === 'string' ? p.latestCid : '';
  if (!/^bafy[a-z0-9]+$/i.test(cid) || cid.length < 46) {
    failures.push(`published latestCid ${JSON.stringify(cid)} is missing or not CID-shaped (bafy…)`);
  }
  return failures;
}
