// Canonical PeerID strings (QA BUG-11 / BUG-8).
//
// A js-libp2p PeerId has several string spellings of the SAME identity:
//   * bare base58btc                12D3KooW…          (PeerId#toString())
//   * z-prefixed base58btc          z12D3KooW…
//   * CIDv1/base32 (identity mhash) bagqbeab… / bafzaa…
// Helia-light persists the peerstore to IndexedDB and reloads peer ids
// in CID/base32 form (`bagqbe…`), while gossipsub `from` ids, connection
// ids and the ids we put in StateMessages arrive bare-base58. Keying
// rosters/counts by the RAW string therefore counts one peer TWICE and
// never prunes the stale spelling (ghost tanks, "3 players" for a
// 2-peer test); and feeding a `bagqbe…` string to
// `peerIdFromString(x, base58btc)` throws *while evaluating the
// argument* — before any .catch/.finally can attach — which silently
// skipped direct-WebRTC upgrade dials (uncaught pageerror, verified
// live against @libp2p/peer-id in libp2p 3.5.6).
//
// `canonicalPeerId` collapses every spelling to the ONE canonical form
// `peerIdFromString(x).toString()` (bare base58btc) and NEVER throws:
// inputs that are not recognisable peer ids (test fixtures like
// 'peer-a', empty strings) pass through unchanged so unit tests and
// log lines keep working. All roster keys, player counts and
// peerstore lookups go through this.

import { CID } from 'multiformats/cid';
import { base58btc } from 'multiformats/bases/base58';
import { peerIdFromCID, peerIdFromString } from '@libp2p/peer-id';
import type { PeerId } from '@libp2p/interface';

/** Bare base58btc of a multihash — THE canonical roster key. Decoded
 *  from the BYTES, never via toString(): for an identity-multihash
 *  peer (code 0x00 — Kubo and every browser peer), PeerId#toString()
 *  prints the CID/base32 spelling, so toString()-keying would split
 *  one peer across two spellings. */
const bareOfMultihash = (mh: { bytes: Uint8Array }): string =>
  base58btc.encode(mh.bytes).replace(/^z/, '');

const CANONICAL_CACHE_MAX = 1024;
const canonicalCache = new Map<string, string>();

/** Canonical (bare base58btc) spelling of any peer-id string form.
 *  Memoized with a bounded FIFO cache (pure function of `raw`) so hot
 *  paths (VicinityMesh, GreeterPool, netClient, RemoteWorld) never
 *  re-parse base58/CID or throw/catch on repeat lookups. */
export function canonicalPeerId(raw: string): string {
  if (!raw) return raw;
  const cached = canonicalCache.get(raw);
  if (cached !== undefined) return cached;
  let result = raw;
  // 1) bare / z-prefixed base58btc (the normal JS spelling). Decode
  //    WIDE (peerIdFromString accepts every encoding) then re-encode
  //    the multihash bytes — a plain toString() pass-through would
  //    re-expand identity-mhash ids to CID form and break idempotence
  //    + spelling-collapse.
  try {
    result = bareOfMultihash(peerIdFromString(raw, base58btc).toMultihash());
  } catch {
    // 2) CIDv1/base32 or any multibase CID (bagqbe…, bafzaa…): decode via
    //    the CID codec, then re-encode the multihash as bare base58btc.
    try {
      result = bareOfMultihash(CID.parse(raw).multihash);
    } catch { /* unrecognisable — pass through unchanged (never throw) */ }
  }
  if (canonicalCache.size >= CANONICAL_CACHE_MAX) {
    const oldest = canonicalCache.keys().next().value;
    if (oldest !== undefined) canonicalCache.delete(oldest);
  }
  canonicalCache.set(raw, result);
  return result;
}

/** Decode any peer-id spelling to a PeerId, or null if unrecognisable.
 *  Never throws (unlike peerIdFromString on CID/base32 input). */
export function peerIdFromAny(raw: string): PeerId | null {
  if (!raw) return null;
  try {
    return peerIdFromString(raw, base58btc);
  } catch { /* try CID form below */ }
  try {
    return peerIdFromCID(CID.parse(raw));
  } catch { /* unrecognisable */ }
  return null;
}

/** True when two peer-id spellings refer to the same peer. */
export function samePeerId(a: string, b: string): boolean {
  return a !== '' && canonicalPeerId(a) === canonicalPeerId(b);
}
