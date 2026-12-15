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
// Keep the rules in LOCKSTEP with publishedBootstrapFailures() +
// delegatedProviderFailures() in src/lib/pinVerify.ts (unit-pinned
// there). --check-delegated (#29953758) additionally queries the
// public delegated router for the advertised CID and requires
// skyloft's Kubo peer id among the providers (the fleet-findability
// leg; cid.contact/IPNI is deliberately NOT gated — separate
// ingestion pipeline, delegated routing is what browsers use).
import { execSync } from 'node:child_process';

// #29953758: skyloft Kubo peer id + delegated-findability classifier
// (lockstep twin of delegatedProviderFailures in pinVerify.ts).
const SKYLOFT_KUBO_PEER_ID = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ';

function delegatedProviderFailures(status, body, expectedPeerId = SKYLOFT_KUBO_PEER_ID) {
  const failures = [];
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
  let checkDelegated = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--url') url = args[++i] ?? '';
    else if (args[i] === '--commit') commit = args[++i] ?? '';
    else if (args[i] === '--check-delegated') checkDelegated = true;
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
  if (checkDelegated) {
    // #29953758: fleet-findability leg — the exact upstream request
    // shape (@helia/delegated-routing-v1-http-api-client sends
    // Accept: application/x-ndjson; the endpoint CORS-rejects json/
    // headerless fetches from browser origins and answers ndjson
    // with 200+providers — live-probed 2026-12-15). Poll briefly:
    // `ipfs provide once` queues to burst workers that may lag the
    // dashboard publish by seconds.
    const cid = payload.latestCid;
    const delegatedUrl = `https://delegated-ipfs.dev/routing/v1/providers/${cid}`;
    let delegatedFailures = [];
    for (let attempt = 1; attempt <= 6; attempt++) {
      const res = await fetch(delegatedUrl, {
        headers: { Accept: 'application/x-ndjson' },
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.text();
      delegatedFailures = delegatedProviderFailures(res.status, body);
      if (delegatedFailures.length === 0) break;
      if (attempt < 6) await new Promise((r) => setTimeout(r, 10_000));
    }
    if (delegatedFailures.length > 0) {
      for (const f of delegatedFailures) console.error(`verify-published: REFUSING publish — ${f}`);
      process.exit(1);
    }
    console.log(`verify-published: delegated OK — ${delegatedUrl} names skyloft Kubo ${SKYLOFT_KUBO_PEER_ID}`);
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
