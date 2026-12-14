import { describe, expect, it, vi } from 'vitest';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { pageCidFromLocation, seedCurrentPage, type IpfsSeedStats } from './ipfsSeed';

// QA BUG-2 regression tests. The live failure (QA @2d161ee, gateway
// peer): p2p-status seeded:served:fetched = 0:0:26 forever. Root
// causes in the old seedCurrentPage:
//  (1) pins.add(root) could throw AlreadyPinnedError (persistent IDB
//      store on revisit) — the throw landed in the outer catch BEFORE
//      stats.seeded flipped, so seeded stayed 0.
//  (2) helia.blocks.announce does not exist in Helia 7 (announce is
//      per-block-broker); the ?. silently no-opped.
//  (3) the walk treated ANY ls() yield as "directory" — ls(file)
//      yields the file itself, so files were never cat()-drained and
//      their chunk blocks never entered the store.
// These tests drive seedCurrentPage with a fake Helia shaped like the
// REAL helia 7.2.1 API (blockstore + blockBrokers[].announce, no
// `blocks` property) and a fake unixfs whose ls() mirrors
// @helia/unixfs semantics (file -> yields itself).

// sha256.digest is sync at runtime but typed `Promise | Digest` in
// multiformats 14 — cast through unknown to the sync MultihashDigest.
const cid = (n: number) => CID.createV1(0x55, sha256.digest(new Uint8Array(32).fill(n)) as unknown as Parameters<typeof CID.createV1>[1]) as InstanceType<typeof CID>;

interface FakeEntry { type: string; cid: InstanceType<typeof CID> }

function fakeHelia(opts: {
  tree: Map<string, FakeEntry[]>;
  catCids?: Set<string>;
  pinError?: Error;
}) {
  const announced: string[] = [];
  const catCalls: string[] = [];
  const broker = {
    name: 'bitswap',
    announce: vi.fn(async (c: InstanceType<typeof CID>) => { announced.push(c.toString()); }),
  };
  const helia = {
    // NOTE: intentionally NO `blocks` property — Helia 7 removed it.
    blockBrokers: [broker],
    pins: {
      add: async function* () {
        if (opts.pinError) throw opts.pinError;
        yield 'pinned';
      },
    },
    __unixfs: {
      ls: async function* (c: InstanceType<typeof CID>) {
        const entries = opts.tree.get(c.toString());
        if (!entries) throw new Error('not a directory');
        yield* entries;
      },
      cat: async function* (c: InstanceType<typeof CID>) {
        catCalls.push(c.toString());
        if (opts.catCids && !opts.catCids.has(c.toString())) throw new Error('not a file');
        yield new Uint8Array([1, 2, 3]);
      },
    },
  };
  return { helia, broker, announced, catCalls };
}

vi.mock('@helia/unixfs', () => ({
  unixfs: (h: { __unixfs: unknown }) => h.__unixfs,
}));

const freshStats = (): IpfsSeedStats => ({
  cid: null, seeded: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0,
});

describe('seedCurrentPage (BUG-2)', () => {
  it('flips seeded and announces EVERY walked CID via block brokers when pin throws AlreadyPinned', async () => {
    const root = cid(1); const dir = cid(2); const file = cid(3); const raw = cid(4);
    const { helia, announced, catCalls } = fakeHelia({
      tree: new Map([
        [root.toString(), [
          { type: 'directory', cid: dir },
          { type: 'file', cid: file },
        ]],
        [dir.toString(), [{ type: 'raw', cid: raw }]],
        // file/raw nodes: ls throws (not listable), cat must drain them
      ]),
      catCids: new Set([file.toString(), raw.toString()]),
      pinError: Object.assign(new Error('AlreadyPinnedError: CID already pinned'), { name: 'AlreadyPinnedError' }),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.cid).toBe(root.toString());
    expect(stats.seeded).toBe(true); // BUG-2: was stuck false on revisit
    // every walked block announced (root, dir, file, raw) — peers want leaves
    expect(new Set(announced)).toEqual(new Set([root.toString(), dir.toString(), file.toString(), raw.toString()]));
    // file + raw leaves cat-drained (chunk blocks enter the store)
    expect(catCalls).toContain(file.toString());
    expect(catCalls).toContain(raw.toString());
    // the directory itself is NOT cat-ed (ls already fetched its block)
    expect(catCalls).not.toContain(dir.toString());
  });

  it('still flips seeded on the clean first-visit path (pin succeeds)', async () => {
    const root = cid(9); const file = cid(10);
    const { helia, announced } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(true);
    expect(announced).toContain(root.toString());
    expect(announced).toContain(file.toString());
  });

  it('a non-AlreadyPinned pin error leaves seeded false (real failure)', async () => {
    const root = cid(11);
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), []]]),
      pinError: new Error('datastore exploded'),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(false);
  });

  it('is a no-op without a CID or helia', async () => {
    const stats = freshStats();
    await seedCurrentPage({}, stats, null);
    await seedCurrentPage(null, stats, cid(1).toString());
    expect(stats.seeded).toBe(false);
    expect(stats.cid).toBeNull();
  });
});

describe('pageCidFromLocation', () => {
  it('extracts /ipfs/<CID> and ipfs subdomain CIDs, null elsewhere', () => {
    expect(pageCidFromLocation({ pathname: '/ipfs/bafyX/', hostname: 'gw.example' })).toBe('bafyX');
    expect(pageCidFromLocation({ pathname: '/', hostname: 'bafyY.ipfs.example' })).toBe('bafyY');
    expect(pageCidFromLocation({ pathname: '/', hostname: 'localhost' })).toBeNull();
  });
});
