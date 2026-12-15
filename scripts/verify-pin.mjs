#!/usr/bin/env node
// verify-pin.mjs — QA BUG-38 publish gate (see src/lib/pinVerify.ts
// for the marker contract; pinVerify.test.ts pins BOTH files to the
// same literals so they cannot drift).
//
// Usage:
//   node scripts/verify-pin.mjs <dist-dir>            # pre-pin: local build
//   node scripts/verify-pin.mjs --gateway <baseUrl> <CID>
//        # post-pin: fetch /ipfs/<CID>/index.html + its JS chunks
//        # through a gateway and verify the PINNED bytes
//
// Exit 0 = chunk carries the current-fix markers and none of the
// banned pre-fix patterns. Exit 1 = refuse to publish (message on
// stderr). Wired into scripts/pin.sh both pre-pin (local dist) and
// post-pin (gateway copy when IPFS_GATEWAY is set).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep in LOCKSTEP with src/lib/pinVerify.ts (unit-pinned there).
const PIN_REQUIRED_MARKERS = [
  'tank2tank-instanced-fade-v1',
  '#include <color_fragment>',
  'diffuseColor.a *=',
];
const PIN_BANNED_PATTERNS = [
  /replace\(\s*["'`]void main\(\)/,
  /void main\(\) \{[^}]{0,60}diffuseColor\.a/,
];

function pinAssetNames(indexHtml) {
  const names = [];
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(indexHtml)) !== null) {
    const ref = m[1].trim();
    if (!ref.endsWith('.js')) continue;
    const bare = ref.replace(/^\.\//, '').replace(/^\//, '');
    if (bare) names.push(bare);
  }
  return names;
}

function verifyChunks(chunks) {
  const failures = [];
  if (chunks.length === 0) return ['no JS chunks supplied (index.html referenced no .js assets?)'];
  const joined = chunks.map((c) => c.text).join('\n');
  for (const marker of PIN_REQUIRED_MARKERS) {
    if (!joined.includes(marker)) {
      failures.push(`missing required marker ${JSON.stringify(marker)} — chunk predates the BUG-37 fade fix or is stale vs HEAD`);
    }
  }
  for (const pattern of PIN_BANNED_PATTERNS) {
    const hit = chunks.find((c) => pattern.test(c.text));
    if (hit) failures.push(`banned pre-fix pattern ${pattern} found in ${hit.name} (BUG-37 shape: diffuseColor.a injected at void main() head)`);
  }
  return failures;
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return await res.text();
}

async function main() {
  const args = process.argv.slice(2);
  let failures;
  if (args[0] === '--gateway') {
    const base = (args[1] ?? '').replace(/\/+$/, '');
    const cid = args[2] ?? '';
    if (!base || !cid) {
      console.error('verify-pin: --gateway needs <baseUrl> <CID>');
      process.exit(1);
    }
    const root = `${base}/ipfs/${cid}/`;
    const indexHtml = await fetchText(`${root}index.html`);
    const names = pinAssetNames(indexHtml);
    const chunks = [];
    for (const name of names) chunks.push({ name, text: await fetchText(new URL(name, root).toString()) });
    failures = verifyChunks(chunks);
  } else {
    const dir = args[0] ?? 'dist';
    const indexHtml = readFileSync(join(dir, 'index.html'), 'utf8');
    const names = pinAssetNames(indexHtml);
    const chunks = names.map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }));
    failures = verifyChunks(chunks);
  }
  if (failures.length > 0) {
    for (const f of failures) console.error(`verify-pin: REFUSING publish — ${f}`);
    process.exit(1);
  }
  console.log('verify-pin: OK — chunk carries BUG-37 fix markers, no banned pre-fix patterns');
}

main().catch((e) => {
  console.error(`verify-pin: REFUSING publish — ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
