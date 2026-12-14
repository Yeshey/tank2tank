import { describe, expect, it } from 'vitest';
import { CID } from 'multiformats/cid';
import { peerIdFromString } from '@libp2p/peer-id';
import { canonicalPeerId, peerIdFromAny, samePeerId } from './peerId';

// QA BUG-11 regression fixtures: one peer, three spellings.
const KUBO = '12D3KooWE22D6y1EAroBWr6tzY3eA51hK3ENbhwpMTXLYYuqwQWZ'; // bare base58btc
const kuboCidV1 = CID.createV1(0x72, peerIdFromString(KUBO).toMultihash()).toString(); // bafzaa…/bagqbe…
const BAG_FIXTURE = 'bagqbeabhnb2hi4dthixs643lpfwg6ztufz2gc2lmmi3dqnzumixhi4zonzsxiorygq2tely'; // exact QA pageerror string

describe('canonicalPeerId (BUG-11: one peer, one roster key)', () => {
  it('bare base58btc is already canonical (identity)', () => {
    expect(canonicalPeerId(KUBO)).toBe(KUBO);
  });

  it('z-prefixed base58btc collapses to bare', () => {
    expect(canonicalPeerId(`z${KUBO}`)).toBe(KUBO);
  });

  it('CIDv1/base32 form (Helia IDB reload spelling) collapses to bare', () => {
    expect(canonicalPeerId(kuboCidV1)).toBe(KUBO);
    expect(canonicalPeerId(kuboCidV1).startsWith('b')).toBe(false);
  });

  it('the exact QA pageerror bagqbe… string no longer throws and canonicalises', () => {
    // Before: peerIdFromString(x, base58btc) threw while evaluating the
    // argument (uncaught pageerror, skipped upgrade dials). Canonical
    // form = bare base58btc of the identity multihash (12xa11… here) —
    // note PeerId#toString() of an identity-mhash peer prints the CID
    // form, so canonical form is defined by multihash bytes, which is
    // exactly what makes all spellings collapse to one roster key.
    expect(() => canonicalPeerId(BAG_FIXTURE)).not.toThrow();
    const canon = canonicalPeerId(BAG_FIXTURE);
    expect(canon).toMatch(/^12/); // bare base58btc of the identity multihash
    expect(canon).not.toBe(BAG_FIXTURE);
    expect(canonicalPeerId(canon)).toBe(canon); // idempotent
    expect(peerIdFromAny(canon)?.toString()).toBe(BAG_FIXTURE); // same peer, its JS spelling
  });

  it('all spellings of one peer share ONE canonical key (no double-count/ghosts)', () => {
    const keys = new Set([KUBO, `z${KUBO}`, kuboCidV1].map(canonicalPeerId));
    expect(keys.size).toBe(1);
    expect(samePeerId(KUBO, kuboCidV1)).toBe(true);
    expect(samePeerId(kuboCidV1, `z${KUBO}`)).toBe(true);
    expect(samePeerId(KUBO, '12D3KooWsomeOtherPeerId000000000000000000000')).toBe(false);
  });

  it('never throws on garbage; unrecognisable input passes through unchanged', () => {
    for (const junk of ['', 'peer-a', 'ya', 'not a peer id', '///', 'zzz']) {
      expect(() => canonicalPeerId(junk)).not.toThrow();
    }
    expect(canonicalPeerId('peer-a')).toBe('peer-a'); // test-fixture passthrough
    expect(canonicalPeerId('')).toBe('');
    expect(samePeerId('', 'peer-a')).toBe(false);
  });
});

describe('peerIdFromAny', () => {
  it('decodes every spelling to the same PeerId (peerstore lookup safe)', () => {
    const bare = peerIdFromAny(KUBO);
    const zForm = peerIdFromAny(`z${KUBO}`);
    const cidForm = peerIdFromAny(kuboCidV1);
    const bag = peerIdFromAny(BAG_FIXTURE);
    expect(bare?.toString()).toBe(KUBO);
    expect(zForm?.toString()).toBe(KUBO);
    expect(cidForm?.toString()).toBe(KUBO);
    expect(bag).not.toBeNull();
    // identity-multihash peer: JS spelling IS the bagqbe… CID form
    expect(bag!.toString()).toBe(BAG_FIXTURE);
    expect(peerIdFromAny(canonicalPeerId(BAG_FIXTURE))!.toString()).toBe(BAG_FIXTURE);
  });

  it('returns null (never throws) for unrecognisable input', () => {
    expect(peerIdFromAny('peer-a')).toBeNull();
    expect(peerIdFromAny('')).toBeNull();
    expect(peerIdFromAny('bagqbe-invalid')).toBeNull();
  });
});
