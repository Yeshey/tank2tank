#!/usr/bin/env node
// verify-published.mjs — QA BUG-38 follow-up publish gate (P3): the
// chunk-marker leg lives in scripts/verify-pin.mjs (wired into pin.sh);
// this twin checks the DASHBOARD publish step. `:8451/bootstrap.json`
// advertises {commit, latestCid}; pin.sh proves the chunk, but nothing
// proved the advertised commit is the tree that was pinned. Run AFTER
// the dashboard republishes, e.g.:
//   node scripts/verify-published.mjs --url https://skyloft…:8451/bootstrap.json --commit $(git rev-parse --short HEAD)
// --commit defaults to `git rev-parse --short HEAD` when run inside a
// checkout; pass --commit '' (or run outside a repo) to check only the
// CID shape. Exit 1 = refuse (message on stderr).
//
// Keep the rules in LOCKSTEP with publishedBootstrapFailures() in
// src/lib/pinVerify.ts (unit-pinned there).
import { execSync } from 'node:child_process';

function publishedBootstrapFailures(payload, expectedCommit) {
  const failures = [];
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return ['published bootstrap payload is not a JSON object'];
  }
  const commit = typeof payload.commit === 'string' ? payload.commit : '';
  if (expectedCommit && commit !== expectedCommit) {
    failures.push(
      `published commit ${JSON.stringify(commit)} != pinned commit ${JSON.stringify(expectedCommit)} — dashboard advertises a tree whose chunk was not pinned (BUG-38 shape)`,
    );
  }
  const cid = typeof payload.latestCid === 'string' ? payload.latestCid : '';
  if (!/^bafy[a-z0-9]+$/i.test(cid) || cid.length < 46) {
    failures.push(`published latestCid ${JSON.stringify(cid)} is missing or not CID-shaped (bafy…)`);
  }
  return failures;
}

async function main() {
  const args = process.argv.slice(2);
  let url = '';
  let commit = null; // null = not supplied on CLI
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--url') url = args[++i] ?? '';
    else if (args[i] === '--commit') commit = args[++i] ?? '';
  }
  if (!url) {
    console.error('verify-published: --url <bootstrap.json URL> is required');
    process.exit(1);
  }
  if (commit === null) {
    try {
      commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
    } catch {
      commit = '';
    }
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  const payload = await res.json();
  const failures = publishedBootstrapFailures(payload, commit);
  if (failures.length > 0) {
    for (const f of failures) console.error(`verify-published: REFUSING publish — ${f}`);
    process.exit(1);
  }
  console.log(
    `verify-published: OK — ${url} advertises commit=${payload.commit ?? '?'} latestCid=${payload.latestCid}` +
      (commit ? ` (matches pinned ${commit})` : ' (commit unchecked)'),
  );
}

main().catch((e) => {
  console.error(`verify-published: REFUSING publish — ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
