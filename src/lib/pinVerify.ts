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
