import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PIN_BANNED_PATTERNS,
  PIN_REQUIRED_MARKERS,
  SKYLOFT_KUBO_PEER_ID,
  delegatedProviderFailures,
  pinAssetNames,
  publishedBootstrapFailures,
  verifyPinChunks,
  verifyPinHtml,
} from './pinVerify';

// QA BUG-38 (@e216088): the advertised CID chunk PREDATED the BUG-37
// fade fix while bootstrap.json claimed the fixed commit — nothing in
// the pipeline inspected the pinned bytes. These pins define the
// publish-gate marker contract (pure classifier + the shell twin in
// scripts/verify-pin.mjs that pin.sh runs).

const GOOD_CHUNK = [
  'scene.useRightHandedSystem = true;',
  'const light = new DirectionalLight("studio-sun", dir, scene);',
  'w.__tank2tankPlayerPose = () => pose;',
].join('\n');

// The exact pre-fix shape QA harvested from the stale pinned chunk.
const STALE_CHUNK = [
  'frag.replace("void main() {", "void main() { diffuseColor.a *= vFade;");',
].join('\n');

describe('pinVerify marker contract (BUG-38 publish gate)', () => {
  it('required markers name the current Babylon + Rapier2D bundle shape', () => {
    expect(PIN_REQUIRED_MARKERS).toContain('useRightHandedSystem');
    expect(PIN_REQUIRED_MARKERS).toContain('studio-sun');
    expect(PIN_REQUIRED_MARKERS).toContain('__tank2tankPlayerPose');
  });

  it('accepts a chunk carrying the fix (no failures)', () => {
    expect(verifyPinChunks([{ name: 'index-x.js', text: GOOD_CHUNK }])).toEqual([]);
  });

  it('refuses the stale pre-fix chunk: banned anchor + every missing marker named', () => {
    const failures = verifyPinChunks([{ name: 'index-x.js', text: STALE_CHUNK }]);
    expect(failures.length).toBe(PIN_REQUIRED_MARKERS.length + PIN_BANNED_PATTERNS.length);
    expect(failures.some((f) => f.includes('useRightHandedSystem'))).toBe(true);
    expect(failures.some((f) => f.includes('index-x.js'))).toBe(true);
  });

  it('refuses empty / markerless chunks (fail-closed, never fail-open)', () => {
    expect(verifyPinChunks([]).length).toBeGreaterThan(0);
    expect(verifyPinChunks([{ name: 'a.js', text: 'console.log(1)' }]).length).toBe(PIN_REQUIRED_MARKERS.length);
  });

  it('does not false-positive on legit three.js GLSL: bare void main() in template strings is fine', () => {
    // Bundles contain `void main() {` in GLSL sources — only the
    // diffuseColor.a-at-function-head injection shape is banned.
    const glsl = 'const g = `void main() { gl_FragColor = vec4(1.0); }`;';
    const failures = verifyPinChunks([{ name: 'three.js', text: `${glsl}\n${GOOD_CHUNK}` }]);
    expect(failures).toEqual([]);
  });

  it('does not false-positive on REAL three.js fragment heads: vec4 diffuseColor declaration is legit', () => {
    // Verified live this run against the built vendor-three chunk:
    // every three.js fragment main starts `void main() {\n\tvec4
    // diffuseColor = vec4( 1.0 );` — a bare-`diffuseColor` ban
    // refused the real publish (first verify-pin run on HEAD dist).
    const realHead = 'void main() {\n\tvec4 diffuseColor = vec4( 1.0 );\n\t#include <clipping_planes_fragment>';
    const failures = verifyPinChunks([{ name: 'vendor-three.js', text: `${realHead}\n${GOOD_CHUNK}` }]);
    expect(failures).toEqual([]);
  });

  it('pinAssetNames: .js refs only, ./ normalised, css/other ignored', () => {
    const html = '<script type="module" crossorigin src="./assets/index-AbC.js"></script><link rel="stylesheet" href="./assets/index-x.css"><link rel="modulepreload" href="./assets/vendor-y.js">';
    expect(pinAssetNames(html)).toEqual(['assets/index-AbC.js', 'assets/vendor-y.js']);
    expect(pinAssetNames('<p>none</p>')).toEqual([]);
  });

  it('verifyPinHtml: missing chunk supply and no-assets both refuse', () => {
    const html = '<script src="./assets/index-AbC.js"></script>';
    expect(verifyPinHtml(html, {}).some((f) => f.includes('not supplied'))).toBe(true);
    expect(verifyPinHtml('<p>x</p>', {}).length).toBeGreaterThan(0);
    expect(verifyPinHtml(html, { 'assets/index-AbC.js': GOOD_CHUNK })).toEqual([]);
  });

  it('shell twin scripts/verify-pin.mjs carries the identical marker lists (no drift)', () => {
    const mjs = readFileSync(resolve(process.cwd(), 'scripts/verify-pin.mjs'), 'utf8');
    for (const marker of PIN_REQUIRED_MARKERS) expect(mjs).toContain(marker);
    for (const pattern of PIN_BANNED_PATTERNS) expect(mjs).toContain(pattern.source);
    expect(mjs).toContain('useRightHandedSystem');
  });

  it('pin.sh wires the gate: pre-pin local verify + post-pin gateway verify', () => {
    const sh = readFileSync(resolve(process.cwd(), 'scripts/pin.sh'), 'utf8');
    expect(sh).toContain('verify-pin.mjs');
    expect(sh).toContain('--gateway');
    // pre-pin gate must sit BEFORE the ipfs add (fail before publish)
    expect(sh.indexOf('verify-pin.mjs')).toBeLessThan(sh.indexOf('ipfs --api'));
    // published-commit leg: pin.sh prints the exact follow-up command
    expect(sh).toContain('verify-published.mjs');
  });

  // #29953751: a fresh pin must be announced immediately (delegated-routing
  // finders otherwise get nobody until the reprovide sweep). Best-effort:
  // the announcement runs AFTER `pin add` and its failure only warns.
  it('pin.sh announces the CID after pinning (best-effort, opt-out)', () => {
    const sh = readFileSync(resolve(process.cwd(), 'scripts/pin.sh'), 'utf8');
    expect(sh).toContain('provide once --enc=json "$CID"');
    expect(sh).toContain('PIN_SKIP_PROVIDE');
    // announcement only makes sense once the pin exists (match the real
    // invocation, not the header prose that mentions the command earlier)
    expect(sh.indexOf('pin add')).toBeLessThan(sh.indexOf('provide once --enc=json'));
  });

  // BUG-38 follow-up (P3): the dashboard publish step advertises
  // {commit, latestCid} — the commit must name the pinned tree.
  const LIVE_SHAPE = { commit: 'f2e9080', latestCid: 'bafybeifzjhm6xaxvlxhdxktknmut67l6ogz47dumcyaym2bnrlkz3kzuge' };

  it('publishedBootstrapFailures: matching commit + CID passes', () => {
    expect(publishedBootstrapFailures(LIVE_SHAPE, 'f2e9080')).toEqual([]);
    expect(publishedBootstrapFailures(LIVE_SHAPE, '')).toEqual([]); // commit unchecked
  });

  it('publishedBootstrapFailures: stale commit (BUG-38 shape) refuses loudly', () => {
    const failures = publishedBootstrapFailures({ ...LIVE_SHAPE, commit: 'e7a5561' }, 'f2e9080');
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('e7a5561');
    expect(failures[0]).toContain('f2e9080');
  });

  it('publishedBootstrapFailures: missing/misshapen CID and non-object payloads fail closed', () => {
    expect(publishedBootstrapFailures({ commit: 'f2e9080' }, 'f2e9080').length).toBe(1);
    expect(publishedBootstrapFailures({ commit: 'f2e9080', latestCid: 'not-a-cid' }, 'f2e9080').length).toBe(1);
    expect(publishedBootstrapFailures(null, 'f2e9080').length).toBe(1);
    expect(publishedBootstrapFailures(['x'], 'f2e9080').length).toBe(1);
    expect(publishedBootstrapFailures('str', 'f2e9080').length).toBe(1);
  });

  it('shell twin scripts/verify-published.mjs carries the identical rules (no drift)', () => {
    const mjs = readFileSync(resolve(process.cwd(), 'scripts/verify-published.mjs'), 'utf8');
    expect(mjs).toContain('/^bafy[a-z0-9]+$/i');
    expect(mjs).toContain('cid.length < 46');
    expect(mjs).toContain('published commit');
    expect(mjs).toContain('latestCid');
  });

  // #29953758 (human directive 2026-12-15 ~14:25 CET residual): the
  // publish gate never proved the live CID is FINDABLE via the public
  // fleet — `provide once` only queues to burst workers, and every
  // run since #29953751 re-checked delegated providers by hand.
  // delegatedProviderFailures is the pure classifier (200 + body
  // names skyloft Kubo); verify-published.mjs --check-delegated is
  // the lockstep twin that polls the real endpoint.
  const SKYLOFT = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

  it('SKYLOFT_KUBO_PEER_ID names the shipped Kubo peer (DEFAULT_BOOTSTRAP twin)', () => {
    expect(SKYLOFT_KUBO_PEER_ID).toBe(SKYLOFT);
  });

  it('delegatedProviderFailures: 200 + skyloft provider line passes (ndjson + JSON shapes)', () => {
    const ndjson = `{"Addrs":["/ip4/143.47.53.175/tcp/4001"],"ID":"${SKYLOFT}"}\n`;
    expect(delegatedProviderFailures(200, ndjson)).toEqual([]);
    expect(delegatedProviderFailures(200, JSON.stringify({ Providers: [{ ID: SKYLOFT }] }))).toEqual([]);
  });

  it('delegatedProviderFailures: 404 (announced-not-yet-published shape) refuses loudly', () => {
    const failures = delegatedProviderFailures(404, '');
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain('404');
    expect(delegatedProviderFailures(500, SKYLOFT).length).toBe(1);
  });

  it('delegatedProviderFailures: 200 naming only OTHER providers refuses (wrong/no skyloft record)', () => {
    const other = '{"ID":"12D3KooWB8mxtEb8qn1Yc75FKsAPgs8Lst8nXHgXWGwXFEGyP14A"}';
    const failures = delegatedProviderFailures(200, other);
    expect(failures.length).toBe(1);
    expect(failures[0]).toContain(SKYLOFT);
    expect(delegatedProviderFailures(200, '').length).toBe(1);
    expect(delegatedProviderFailures(200, 'not json at all').length).toBe(1);
  });

  it('delegatedProviderFailures: custom expected peer honoured; empty expectation fails closed', () => {
    expect(delegatedProviderFailures(200, 'peer-QmX', 'peer-QmX')).toEqual([]);
    expect(delegatedProviderFailures(200, 'anything', '').length).toBe(1);
  });

  // Lane-0 #29953762 (deadline-chain audit): pin.sh's Kubo legs ran
  // unbounded — one hung API call stalled the whole publish forever
  // with zero diagnostics (the silent half-dead class the browser
  // legs bounded, one layer out on the publish path). Every Kubo leg
  // now goes through the `kubo` helper (GNU timeout, PIN_KUBO_TIMEOUT_S
  // override, 0 disables); a timeout fails loudly (124), and the
  // best-effort provide keeps warn-and-continue.
  it('pin.sh bounds every Kubo leg via the kubo timeout helper (#29953762)', () => {
    const sh = readFileSync(resolve(process.cwd(), 'scripts/pin.sh'), 'utf8');
    expect(sh).toContain('PIN_KUBO_TIMEOUT_S="${PIN_KUBO_TIMEOUT_S:-300}"');
    expect(sh).toContain('kubo() {');
    expect(sh).toContain('timeout -k 10s "${PIN_KUBO_TIMEOUT_S}s" ipfs --api "$API" "$@"');
    expect(sh).toContain('CID=$(kubo add -r -q --cid-version=1 --quieter "$DIR" | tail -1)');
    expect(sh).toContain('kubo pin add --progress=false "$CID"');
    expect(sh).toContain('kubo pin ls --type=recursive');
    expect(sh).toContain('kubo provide once --enc=json "$CID"');
    // no raw unbounded Kubo invocation remains outside the helper body:
    // every `ipfs --api` executable line after the helper must be a
    // kubo() call (the bare substring also appears in the usage
    // comment, so pin the executable lines, not the substring)
    const helper = sh.indexOf('kubo() {');
    const afterHelper = sh.slice(helper);
    for (const line of afterHelper.split('\n')) {
      const t = line.trim();
      if (t.startsWith('ipfs --api') || t.startsWith('timeout') && t.includes('ipfs --api')) {
        // only the helper's own two body lines may carry a raw ipfs call
        expect(t === 'ipfs --api "$API" "$@"' || t.endsWith('ipfs --api "$API" "$@"')).toBe(true);
      }
    }
    expect(afterHelper).not.toContain('ipfs --api "$API" add');
    expect(afterHelper).not.toContain('ipfs --api "$API" pin');
    expect(afterHelper).not.toContain('ipfs --api "$API" provide');
    expect((sh.match(/ipfs --api/g) ?? []).length).toBe(3); // helper x2 + usage comment only
    // helper defined before the first leg runs
    expect(sh.indexOf('kubo() {')).toBeLessThan(sh.indexOf('CID=$(kubo add'));
  });

  it('shell twin verify-published.mjs carries the delegated leg (no drift) + pin.sh advertises it', () => {
    const mjs = readFileSync(resolve(process.cwd(), 'scripts/verify-published.mjs'), 'utf8');
    expect(mjs).toContain('--check-delegated');
    expect(mjs).toContain('delegated-ipfs.dev/routing/v1/providers/');
    expect(mjs).toContain('application/x-ndjson');
    expect(mjs).toContain(SKYLOFT);
    expect(mjs).toContain('delegated providers response does not name skyloft Kubo');
    const sh = readFileSync(resolve(process.cwd(), 'scripts/pin.sh'), 'utf8');
    expect(sh).toContain('verify-published.mjs --url <bootstrap.json URL> --commit');
    expect(sh).toContain('--check-delegated');
  });
});
