import { describe, expect, it, vi } from 'vitest';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import { abortSignalAnyAvailable, abortSignalReasonAvailable, installAbortSignalReasonShim, abortSignalThrowIfAbortedAvailable, abortSignalTimeoutAvailable, aggregateErrorAvailable, announceToBitswapPeers, installAggregateErrorShim, arrayAtAvailable, arrayCopyMethodsAvailable, arrayFindLastAvailable, arrayToSortedAvailable, broadcastChannelAvailable, cryptoGetRandomValuesAvailable, installCryptoGetRandomValuesShim, domExceptionAvailable, dropHttpBlockBrokers, float16ArrayAvailable, installDomExceptionShim, installAbortSignalAnyShim, installAbortSignalThrowIfAbortedShim, installAbortSignalTimeoutShim, installArrayAtShim, installArrayFindLastShim, installArrayToSortedShim, installBitswapServedCounter, installFetchSourceTap, indexedDbAvailable, prefetchUpgradeCid, resolveSeedCid, withStoreOpenDeadline, IDB_STORE_OPEN_DEADLINE_MS, mountHeliaWithDeadline, HELIA_MOUNT_DEADLINE_MS, HELIA_IMPORT_DEADLINE_MS, withHeliaStopDeadline, HELIA_STOP_DEADLINE_MS, installArrayCopyMethodsShim, installBroadcastChannelShim, installObjectFromEntriesShim, installObjectHasOwnShim, installPromiseAllSettledShim, installPromiseAnyShim, installQueueMicrotaskShim, installStringReplaceAllShim, installTypedArrayMethodsShim, installPromiseWithResolversShim, installUint8ArrayBase64HexShim, installSymbolDisposeShim, kickBitswapPeers, lastSeededCids, objectFromEntriesAvailable, objectHasOwnAvailable, pageCidFromLocation, promiseAllSettledAvailable, promiseAnyAvailable, queueMicrotaskAvailable, promiseWithResolversAvailable, regExpLookbehindAvailable, WALK_HARD_GRACE_MS, SEED_LEG_DEADLINE_MS, withSeedLegDeadline, withIteratorDeadline, fetchBlockDag, seedCurrentPage, seedWithRetries, retryPause, RETRY_POLL_MS, stringReplaceAllAvailable, symbolAsyncDisposeAvailable, symbolDisposeAvailable, timeoutSignal, typedArrayMethodsAvailable, uint8ArrayBase64HexAvailable, type IpfsSeedStats } from './ipfsSeed';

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
//
// Regression for the self-yield bug (2026-12-14): real `@helia/unixfs`
// ls.js yields the node itself (`type:'file'`/`'raw'`) for
// non-directories. The walk collected `children` only from entries
// whose cid !== self, so a file landed in the `children.length===0`
// branch — where the OLD condition (`!lsYielded`) skipped the
// cat-drain entirely, meaning file DATA-CHUNK blocks never entered
// the store (only the unixfs root block did, via ls). The fake here
// models ls(file) = yields itself (tree entry pointing at itself) so
// the tests below pin cat-draining for exactly that shape, while
// still covering ls-throws leaves.

// sha256.digest is sync at runtime but typed `Promise | Digest` in
// multiformats 14 — cast through unknown to the sync MultihashDigest.
const cid = (n: number) => CID.createV1(0x55, sha256.digest(new Uint8Array(32).fill(n)) as unknown as Parameters<typeof CID.createV1>[1]) as InstanceType<typeof CID>;

interface FakeEntry { type: string; cid: InstanceType<typeof CID> }

function fakeHelia(opts: {
  tree: Map<string, FakeEntry[]>;
  catCids?: Set<string>;
  pinError?: Error;
  pinHang?: boolean;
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
        if (opts.pinHang) await new Promise(() => { /* never settles: wedged pin walker */ });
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
  cid: null, seeded: false, blocksSeeded: 0, walkIncomplete: false, blocksFetched: 0, bytesFetched: 0, blocksServed: 0, bytesServed: 0,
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

  it('tolerates a non-AlreadyPinned pin error too: blocks are stored+announced, so seeding still flips (pin is bookkeeping only)', async () => {
    // Reconciled with the salvaged implementation: pinning never gates
    // `seeded` (see seedCurrentPage comment) — what matters for serving
    // is that the walk stored the blocks locally and announced them.
    // The old expectation (seeded=false on any pin error) was the QA
    // BUG-2 defect itself: AlreadyPinned threw → seeded stuck at 0.
    const root = cid(11); const file = cid(12);
    const { helia, announced } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
      pinError: new Error('datastore exploded'),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(true);
    expect(announced).toContain(file.toString());
  });

  it('cat-drains a file whose ls() yields ITSELF (real @helia/unixfs self-yield — chunks must enter the store)', async () => {
    const root = cid(31); const file = cid(32);
    const { helia, announced, catCalls } = fakeHelia({
      tree: new Map([
        [root.toString(), [{ type: 'directory', cid: file }]],
        // real ls(file): yields the file entry itself, not an error
        [file.toString(), [{ type: 'file', cid: file }]],
      ]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(true);
    // THE regression assertion: the self-yielded file IS cat-drained
    // (its chunk blocks enter the blockstore and can be served).
    expect(catCalls).toContain(file.toString());
    expect(new Set(announced)).toEqual(new Set([root.toString(), file.toString()]));
  });

  it('cat-drains the root itself when the page CID is a single file (ls yields itself at depth 0)', async () => {
    const file = cid(33);
    const { helia, catCalls } = fakeHelia({
      tree: new Map([[file.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, file.toString());
    expect(stats.seeded).toBe(true);
    expect(catCalls).toEqual([file.toString()]);
  });

  it('does not loop or re-cat when a directory child is listed (normal dir walk, no self-entry)', async () => {
    const root = cid(34); const sub = cid(35); const file = cid(36);
    const { helia, catCalls } = fakeHelia({
      tree: new Map([
        [root.toString(), [{ type: 'directory', cid: sub }]],
        [sub.toString(), [{ type: 'file', cid: file }]],
        [file.toString(), [{ type: 'file', cid: file }]], // self-yield leaf
      ]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(true);
    expect(catCalls).toEqual([file.toString()]); // exactly once; dirs never cat-ed
  });

  it('BUG-2 live: failed nodes never count as seeded/landed and are never announced (no unconditional post-walk flip)', async () => {
    const root = cid(41); const bad = cid(42); const good = cid(43);
    const { helia, announced, catCalls } = fakeHelia({
      tree: new Map([
        [root.toString(), [{ type: 'directory', cid: bad }, { type: 'file', cid: good }]],
        [bad.toString(), [{ type: 'file', cid: bad }]], // self-yield, but cat throws (catCids excludes it)
      ]),
      catCids: new Set([good.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(catCalls).toContain(bad.toString()); // attempted
    expect(stats.seeded).toBe(true); // root landed
    expect(stats.blocksSeeded).toBe(2); // root + good only
    expect(new Set(announced)).toEqual(new Set([root.toString(), good.toString()]));
    expect(lastSeededCids().map(String)).not.toContain(bad.toString());
  });

  it('BUG-2 live: root fetch failure leaves seeded=false, blocksSeeded=0, walkIncomplete=true, nothing announced', async () => {
    const root = cid(44);
    const { helia, announced } = fakeHelia({ tree: new Map(), catCids: new Set() });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString());
    expect(stats.seeded).toBe(false);
    expect(stats.blocksSeeded).toBe(0);
    expect(stats.walkIncomplete).toBe(true);
    expect(announced).toEqual([]);
  });

  it('BUG-2 live: seeded flips incrementally as the root lands (progress fires before walk end)', async () => {
    const root = cid(45); const file = cid(46);
    const { helia } = fakeHelia({
      tree: new Map([
        [root.toString(), [{ type: 'file', cid: file }]],
        [file.toString(), [{ type: 'file', cid: file }]],
      ]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    const seen: Array<{ seeded: boolean; blocksSeeded: number }> = [];
    await seedCurrentPage(helia, stats, root.toString(), {
      onProgress: () => seen.push({ seeded: stats.seeded, blocksSeeded: stats.blocksSeeded }),
    });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]).toEqual({ seeded: true, blocksSeeded: 1 }); // already true mid-walk
    expect(stats.blocksSeeded).toBe(2);
    expect(stats.walkIncomplete).toBe(false);
  });

  it('BUG-2 live: deadline budget stops starting new fetches and reports walkIncomplete with partial landed set', async () => {
    // Deterministic: 6 files, each cat takes 80ms (in-flight nodes are
    // allowed to settle), concurrency is 4, deadline 30ms — so the
    // first batch lands after the deadline and the queued remainder
    // must never start. Instant fakes would race a 0ms deadline.
    const root = cid(47);
    const files = [48, 49, 50, 51, 52, 53].map(cid);
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), files.map((c) => ({ type: 'file', cid: c }))]]),
      catCids: new Set(files.map((c) => c.toString())),
    });
    const catCalls: string[] = [];
    (helia as unknown as { __unixfs: { cat: unknown } }).__unixfs.cat = async function* (c: InstanceType<typeof CID>) {
      catCalls.push(c.toString());
      await new Promise((r) => setTimeout(r, 80));
      yield new Uint8Array([1]);
    };
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { deadlineMs: 30 });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(stats.walkIncomplete).toBe(true);
    expect(stats.seeded).toBe(true); // root landed before deadline
    expect(stats.blocksSeeded).toBeLessThan(7); // queued remainder never landed
    expect(catCalls.length).toBeLessThan(6); // queued remainder never started
  });

  it('#29953725: hung in-flight node cannot strand the walk — hard deadline resolves partial + incomplete', async () => {
    // Root lands fast; one file's cat NEVER settles (signal ignored,
    // like a wedged gateway/Bitswap retrieval). The soft deadline only
    // gates NEW fetches, so pre-fix the drain loop waited on `active`
    // forever and seedWithRetries never retried. Hard deadline must
    // resolve the attempt with the partial landed set, promptly.
    const root = cid(71); const hung = cid(72); const ok = cid(73);
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [
        { type: 'file', cid: hung },
        { type: 'file', cid: ok },
      ]]]),
      catCids: new Set([hung.toString(), ok.toString()]),
    });
    (helia as unknown as { __unixfs: { cat: unknown } }).__unixfs.cat = async function* (c: InstanceType<typeof CID>) {
      if (c.toString() === hung.toString()) await new Promise(() => { /* never settles */ });
      yield new Uint8Array([1]);
    };
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { deadlineMs: 30, hardDeadlineMs: 120 });
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(stats.walkIncomplete).toBe(true);
    expect(stats.seeded).toBe(true); // root landed
    expect(stats.blocksSeeded).toBeGreaterThanOrEqual(2); // root + settled file; hung file excluded
    expect(stats.blocksSeeded).toBeLessThan(3);
  });
  // #29953730: the walk's entry legs ran BEFORE the walk clock existed
  // — a hung dynamic import (stalled chunk on a flaky mobile link)
  // stranded seedWithRetries forever (each attempt awaited by its
  // caller), and the pin drain's 20s timer was never cleared on an
  // in-time settle. Both legs now race withSeedLegDeadline.
  it('withSeedLegDeadline: fast settle passes, reject propagates unchanged, hung leg rejects named (#29953730)', async () => {
    await expect(withSeedLegDeadline(async () => 42, 1000)).resolves.toBe(42);
    const err = new Error('chunk boom');
    await expect(withSeedLegDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    await expect(withSeedLegDeadline(() => new Promise<void>(() => undefined), 40))
      .rejects.toMatchObject({ name: 'SeedDeadlineTimeoutError' });
    let late = false;
    let release!: () => void;
    const lateP = new Promise<void>((res) => { release = () => { late = true; res(); }; });
    await expect(withSeedLegDeadline(() => lateP, 40)).rejects.toMatchObject({ name: 'SeedDeadlineTimeoutError' });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(late).toBe(true); // late settlement is harmless (nobody awaits)
    expect(SEED_LEG_DEADLINE_MS).toBe(15_000);
  });
  it('source guard: seedCurrentPage entry imports + pin drain race withSeedLegDeadline (#29953730)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('withSeedLegDeadline(() => Promise.all([');
    expect(seed).toContain('opts.importDeadlineMs ?? SEED_LEG_DEADLINE_MS');
    expect(seed).toContain('void withSeedLegDeadline(async () => {');
    expect(seed).not.toContain("new Promise<never>((_, rej) => setTimeout(() => rej(new Error('pin timeout')), 20_000))");
  });
  // #29953736 (Safari<16.4 fallback residual): the pure-blockstore walk's
  // dag-pb decode import was the last dynamic import outside the seed-leg
  // deadline — a hung chunk stranded that walkNode (and its concurrency
  // slot), so the drain never reached the hard-deadline exit. Now bounded
  // by the same race + budget; source guard pins the wrapped form and the
  // never-unhandled late rejection on the race.
  it('source guard: dag-pb lazy decode import races withSeedLegDeadline; late rejections never unhandled (#29953736)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain("await withSeedLegDeadline(\n              () => import('@ipld/dag-pb'),");
    expect(seed).toContain('opts.importDeadlineMs ?? SEED_LEG_DEADLINE_MS');
    // wrapped fetchBlockDag getParsed deadline rejection surfaces as null:
    const failed = await fetchBlockDag(null, { toString: () => 'bafyDagPbHung' }, {
      getParsed: async () => withSeedLegDeadline(() => new Promise<unknown>(() => undefined), 40),
      childCidsOf: () => [],
    }, new AbortController().signal);
    expect(failed).toBeNull();
    // late rejection after the deadline must not become unhandled: vitest
    // surfaces unhandled rejections as failures; drive one with a flush.
    await expect(withSeedLegDeadline(() => new Promise<unknown>((_res, rej) => setTimeout(() => rej(new Error('late boom')), 60)), 30))
      .rejects.toMatchObject({ name: 'SeedDeadlineTimeoutError' });
    await new Promise((r) => setTimeout(r, 120));
  });
  it('seedCurrentPage still walks when the entry imports settle (deadline is a pure race, #29953730)', async () => {
    const root = cid(79); const file = cid(80);
    const { helia, announced } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString(), { importDeadlineMs: 40 });
    expect(stats.seeded).toBe(true);
    expect(announced).toContain(file.toString());
  });
  it('source guard: walk drain races the hard deadline (never an unraced waiter wait)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(WALK_HARD_GRACE_MS).toBe(30_000);
    expect(seed).toContain('pastHardDeadline');
    expect(seed).toContain('hardDeadlineMs - (Date.now() - startedAt)');
    expect(seed).not.toContain('await new Promise<void>((res) => waiters.push(res));\n    }');
  });
  it('is a no-op without a CID or helia', async () => {
    const stats = freshStats();
    await seedCurrentPage({}, stats, null);
    await seedCurrentPage(null, stats, cid(1).toString());
    expect(stats.seeded).toBe(false);
    expect(stats.cid).toBeNull();
  });
});

describe('announceToBitswapPeers (BUG-2 per-connect re-announce)', () => {
  it('re-announces the seeded DAG to every broker (late-joiner path)', async () => {
    const a = cid(21); const b = cid(22);
    const { helia, announced } = fakeHelia({ tree: new Map() });
    await announceToBitswapPeers(helia, [a, b]);
    expect(new Set(announced)).toEqual(new Set([a.toString(), b.toString()]));
  });

  it('swallows broker hangs/errors and empty inputs (never stalls peer:connect)', async () => {
    const hanging = { blockBrokers: [{ announce: () => new Promise<void>(() => undefined) }] };
    await announceToBitswapPeers(hanging, [cid(23)], 20); // resolves via timeout
    await announceToBitswapPeers(null, [cid(24)]);
    await announceToBitswapPeers({}, []);
  });

  it('seedCurrentPage retains walked CIDs for later re-announce', async () => {
    const root = cid(25); const file = cid(26);
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    await seedCurrentPage(helia, freshStats(), root.toString());
    const retained = lastSeededCids().map((c) => String(c));
    expect(retained).toContain(root.toString());
    expect(retained).toContain(file.toString());
  });
});

describe('installBitswapServedCounter (BUG-2 honest wire counter)', () => {
  it('counts blocks/bytes only when the network reports a sent message, and still delegates', async () => {
    const stats = freshStats();
    const delegated: number[] = [];
    const network = {
      _updateSentStats: (blocks: Map<string, { data: Uint8Array }>) => { delegated.push(blocks.size); },
    };
    const helia = { blockBrokers: [{ bitswap: { network } }] };
    expect(installBitswapServedCounter(helia, stats)).toBe(true);
    // a HAVE-only message (empty blocks map) sends nothing on the wire
    network._updateSentStats(new Map());
    expect(stats.blocksServed).toBe(0);
    // a message carrying blocks to a peer = a real network serve
    network._updateSentStats(new Map([
      ['bafyA', { data: new Uint8Array(100) }],
      ['bafyB', { data: new Uint8Array(50) }],
    ]));
    expect(stats.blocksServed).toBe(2);
    expect(stats.bytesServed).toBe(150);
    expect(delegated).toEqual([0, 2]); // upstream metrics fn still runs
    // idempotent: a second install must not double-count
    expect(installBitswapServedCounter(helia, stats)).toBe(false);
    network._updateSentStats(new Map([['bafyC', { data: new Uint8Array(10) }]]));
    expect(stats.blocksServed).toBe(3);
  });

  it('is a no-op (false) when the bitswap network shape is absent', () => {
    const stats = freshStats();
    expect(installBitswapServedCounter({}, stats)).toBe(false);
    expect(installBitswapServedCounter(null, stats)).toBe(false);
    expect(installBitswapServedCounter({ blockBrokers: [{ announce: async () => undefined }] }, stats)).toBe(false);
    expect(stats.blocksServed).toBe(0);
  });
});

describe('dropHttpBlockBrokers (BUG-2 root cause #7: gateway race starves Bitswap serves)', () => {
  it('removes HTTP/trustless-gateway brokers in place, keeps Bitswap', () => {
    // Same array instance NetworkedStorage holds by reference —
    // splicing must be visible to later retrievals (no rebinding).
    const brokers = [
      { name: 'bitswap', announce: async () => undefined },
      { name: 'http', retrieve: async () => undefined },
      { name: 'trustless-gateway', retrieve: async () => undefined },
    ];
    const helia = { blockBrokers: brokers };
    const storageView = brokers; // alias standing in for NetworkedStorage
    expect(dropHttpBlockBrokers(helia)).toBe(2);
    expect(storageView.map((b) => b.name)).toEqual(['bitswap']);
    expect(helia.blockBrokers).toBe(brokers); // same instance, mutated
    // idempotent: a second call removes nothing
    expect(dropHttpBlockBrokers(helia)).toBe(0);
    expect(brokers.map((b) => b.name)).toEqual(['bitswap']);
  });

  it('is a no-op (0) on absent/odd shapes and never removes Bitswap-only lists', () => {
    expect(dropHttpBlockBrokers({})).toBe(0);
    expect(dropHttpBlockBrokers(null)).toBe(0);
    expect(dropHttpBlockBrokers({ blockBrokers: 'nope' })).toBe(0);
    const only = { blockBrokers: [{ name: 'bitswap' }, { announce: async () => undefined }] };
    expect(dropHttpBlockBrokers(only)).toBe(0);
    expect(only.blockBrokers).toHaveLength(2);
  });

  it('seedCurrentPage drops the HTTP broker only after a landed walk, never on an empty walk', async () => {
    const root = cid(41); const file = cid(42);
    const http = { name: 'http', retrieve: vi.fn(async () => undefined) };
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    (helia as { blockBrokers: unknown[] }).blockBrokers.push(http);
    await seedCurrentPage(helia, freshStats(), root.toString());
    const names = (helia as { blockBrokers: Array<{ name?: string }> }).blockBrokers.map((b) => b.name);
    expect(names).toEqual(['bitswap']); // HTTP gone post-walk

    // empty walk (root never lands) keeps the gateway broker for a retry
    const http2 = { name: 'http', retrieve: vi.fn(async () => undefined) };
    const empty = fakeHelia({ tree: new Map(), catCids: new Set<string>() });
    (empty.helia as { blockBrokers: unknown[] }).blockBrokers.push(http2);
    await seedCurrentPage(empty.helia, freshStats(), root.toString());
    const names2 = (empty.helia as { blockBrokers: Array<{ name?: string }> }).blockBrokers.map((b) => b.name);
    expect(names2).toContain('http');
  });

  // Lane-0 #29953754: post-walk order. The HTTP-broker drop is a
  // synchronous splice; the announce is raced at 15s. Awaiting the
  // announce FIRST delayed the drop by the full announce budget when
  // a broker's announce hung — every concurrent retrieval in that
  // window raced the gateway and won it (the BUG-2 serve-starvation
  // class the drop exists to prevent). Now the drop lands first.
  it('seedCurrentPage drops the HTTP broker BEFORE awaiting a hanging announce (#29953754; #29953759: tail announce detached)', async () => {
    const root = cid(81); const file = cid(82);
    const http = { name: 'http', retrieve: vi.fn(async () => undefined) };
    let releaseAnnounce!: () => void;
    const hangAnnounce = new Promise<void>((res) => { releaseAnnounce = res; });
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    (helia as { blockBrokers: unknown[] }).blockBrokers.push(http);
    // Bitswap announce hangs until released (wedged notify leg).
    ((helia as { blockBrokers: Array<{ announce?: unknown }> }).blockBrokers[0]).announce = () => hangAnnounce;
    let settled = false;
    const walk = seedCurrentPage(helia, freshStats(), root.toString())
      .then(() => { settled = true; });
    // Give the walk room to finish its fetches and reach the tail.
    await new Promise((r) => setTimeout(r, 150));
    const names = (helia as { blockBrokers: Array<{ name?: string }> }).blockBrokers.map((b) => b.name);
    expect(names).toEqual(['bitswap']); // drop already landed...
    // #29953759: the tail announce is fire-and-forget now — the walk
    // settles even while the detached announce still hangs (pre-fix
    // it waited out the full 15s announce race before returning).
    expect(settled).toBe(true);
    releaseAnnounce();
    await walk;
    expect(settled).toBe(true);
  });

  it('source guard: announce timeout timer cleared on settle + drop precedes announce (#29953754)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('if (timer !== undefined) clearTimeout(timer);');
    const dropIdx = seed.indexOf('const dropped = dropHttpBlockBrokers(h);');
    const announceIdx = seed.indexOf('void announceToBitswapPeers(h, walked)');
    expect(dropIdx).toBeGreaterThan(-1);
    expect(announceIdx).toBeGreaterThan(dropIdx);
    // the pin-drain via withSeedLegDeadline clears its timer on settle (#29953730)
    expect(seed).toContain('void withSeedLegDeadline(async () => {');
  });

  // Lane-0 #29953755: the pin drain (20s race) sat BEFORE the HTTP-
  // broker drop, so a hung pin walker delayed the gateway drop by its
  // full budget — the #29953754 announce class one leg further up the
  // tail. Now the drop lands before pin AND announce; pin budget is
  // overridable (`pinDeadlineMs`) so tests never wait out 20s.
  it('seedCurrentPage drops the HTTP broker BEFORE a hanging pin drain (#29953755)', async () => {
    const root = cid(85); const file = cid(86);
    const http = { name: 'http', retrieve: vi.fn(async () => undefined) };
    const { helia, announced } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
      pinHang: true,
    });
    (helia as { blockBrokers: unknown[] }).blockBrokers.push(http);
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { pinDeadlineMs: 60 });
    // pre-fix: the 20s pin race (or the test's own budget) delayed the
    // drop past this window — walk still resolves via the pin deadline.
    expect(Date.now() - t0).toBeLessThan(2_000);
    const names = (helia as { blockBrokers: Array<{ name?: string }> }).blockBrokers.map((b) => b.name);
    expect(names).toEqual(['bitswap']); // drop landed despite the hung pin
    expect(stats.seeded).toBe(true); // pin failure/hang never blocks seeded
    expect(announced).toContain(file.toString()); // announce still fired after the pin deadline (detached tail leg, #29953759)
  });

  // Lane-0 #29953760 (b): the pin drain was DETACHED (was #29953759's
  // announce, one leg up). Pre-fix every attempt awaited the pin race
  // (20s default) before seedCurrentPage returned — a wedged pin
  // walker delayed the retry wrapper's completion check AND this
  // test's return by the full pinDeadlineMs even on a COMPLETED walk.
  // The timing assert below separates the two: with pinDeadlineMs
  // 6_000 the detached walk returns in tens of ms, while the old
  // awaited race cannot return before ~6s.
  it('seedCurrentPage returns WITHOUT awaiting a hung pin drain (#29953760)', async () => {
    const root = cid(87); const file = cid(88);
    const { helia, announced } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
      pinHang: true,
    });
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { pinDeadlineMs: 6_000 });
    expect(Date.now() - t0).toBeLessThan(2_000); // detached: NOT the 6s pin budget
    expect(stats.seeded).toBe(true);
    expect(announced).toContain(file.toString()); // detached announce still fired
  });

  it('source guard: pin budget overridable + drop precedes pin drain and announce (#29953755)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('void withSeedLegDeadline(async () => {');
    expect(seed).not.toContain('await withSeedLegDeadline(() => pinDrain');
    expect(seed).toContain('opts.pinDeadlineMs ?? 20_000');
    expect(seed).toContain('pinDeadlineMs?: number;');
    expect(seed.match(/const dropped = dropHttpBlockBrokers\(h\);/g)?.length).toBe(1);
    const dropIdx = seed.indexOf('const dropped = dropHttpBlockBrokers(h);');
    const pinIdx = seed.indexOf('const pinGen = h.pins.add(root);');
    const announceIdx = seed.indexOf('void announceToBitswapPeers(h, walked)');
    expect(dropIdx).toBeGreaterThan(-1);
    expect(pinIdx).toBeGreaterThan(dropIdx);
    expect(announceIdx).toBeGreaterThan(pinIdx);
  });

  it('seedCurrentPage KEEPS the HTTP broker on a deadline-cut partial walk (QA @b425b33 nit)', async () => {
    // Root lands (walked>0, seeded=true) but the deadline cuts the
    // walk short with files unvisited. The old gate (walked>0)
    // dropped the gateway broker here, stranding the unlanded file
    // blocks for the whole session with no path to re-fetch them.
    const root = cid(61);
    const files = [62, 63, 64, 65, 66, 67].map(cid);
    const http = { name: 'http', retrieve: vi.fn(async () => undefined) };
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), files.map((c) => ({ type: 'file', cid: c }))]]),
      catCids: new Set(files.map((c) => c.toString())),
    });
    (helia as { blockBrokers: unknown[] }).blockBrokers.push(http);
    // Slow every cat so the 30ms deadline expires with queued files
    // unvisited (same deterministic shape as the deadline test above).
    (helia as unknown as { __unixfs: { cat: unknown } }).__unixfs.cat = async function* () {
      await new Promise((r) => setTimeout(r, 80));
      yield new Uint8Array([1]);
    };
    const stats = freshStats();
    await seedCurrentPage(helia, stats, root.toString(), { deadlineMs: 30 });
    expect(stats.blocksSeeded).toBeGreaterThan(0); // partial walk landed something
    expect(stats.walkIncomplete).toBe(true); // ...but did not complete
    const names = (helia as { blockBrokers: Array<{ name?: string }> }).blockBrokers.map((b) => b.name);
    expect(names).toContain('http'); // gateway kept for the unlanded remainder
  });
});

describe('seedWithRetries (BUG-2 live-half: single-shot walk stranded late joiners)', () => {
  it('retries until the walk completes (root missing on attempt 1, lands on attempt 2)', async () => {
    const root = cid(71);
    const file = cid(72);
    let lsCalls = 0;
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      // root is NOT cat-able: attempt 1's ls throws, then the cat
      // fallback also fails, so the root never lands and the retry
      // is the only path to seeded (the file's cat is irrelevant).
      catCids: new Set([file.toString()]),
    });
    const origLs = (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls;
    (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls = async function* (c: unknown, o?: unknown) {
      lsCalls += 1;
      if (lsCalls === 1) throw new Error('root fetch timed out (no peers yet)');
      yield* (origLs as (c: unknown, o?: unknown) => AsyncGenerator<unknown>)(c, o);
    };
    const stats = freshStats();
    await seedWithRetries(helia, stats, root.toString(), { retryDelayMs: 1 });
    expect(stats.seeded).toBe(true);
    expect(stats.walkIncomplete).toBe(false);
    expect(lsCalls).toBeGreaterThanOrEqual(2); // attempt 2 really re-walked
  });

  it('stops after maxAttempts when the walk never completes', async () => {
    const root = cid(81);
    const { helia } = fakeHelia({ tree: new Map(), catCids: new Set<string>() });
    let lsCalls = 0;
    (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls = async function* () { lsCalls += 1; if (lsCalls < 0) yield undefined; throw new Error('always fails'); };
    const stats = freshStats();
    await seedWithRetries(helia, stats, root.toString(), { maxAttempts: 3, retryDelayMs: 1 });
    expect(stats.seeded).toBe(false);
    expect(lsCalls).toBe(3); // exactly maxAttempts walks, then gave up
  });

  it('stops retrying when isStopped flips (client stop)', async () => {
    const root = cid(91);
    const { helia } = fakeHelia({ tree: new Map(), catCids: new Set<string>() });
    let lsCalls = 0;
    (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls = async function* () { lsCalls += 1; if (lsCalls < 0) yield undefined; throw new Error('fails'); };
    await seedWithRetries(helia, freshStats(), root.toString(), { maxAttempts: 8, retryDelayMs: 1, isStopped: () => true });
    expect(lsCalls).toBe(1); // one walk, then honoured the stop
  });

  it('null cid / null helia is a no-op (never walks)', async () => {
    await expect(seedWithRetries(null, freshStats(), cid(101).toString())).resolves.toBeUndefined();
    await expect(seedWithRetries({}, freshStats(), null)).resolves.toBeUndefined();
  });

  // Lane-0 #29953760 (a): the retry pause used to be a plain
  // setTimeout — a stop flipped during the 15s default pause was
  // only honoured AFTER it elapsed, keeping a stopped client (and
  // test processes) alive for the full delay. retryPause polls
  // isStopped in RETRY_POLL_MS slices; seedWithRetries now pauses
  // through it so stop latency is bounded by one slice.
  it('retry pause resolves promptly when isStopped flips mid-pause (#29953760)', async () => {
    expect(RETRY_POLL_MS).toBe(250);
    let stopped = false;
    const t0 = Date.now();
    setTimeout(() => { stopped = true; }, 60);
    await retryPause(5_000, () => stopped);
    expect(Date.now() - t0).toBeLessThan(1_500); // one poll slice past the flip, not 5s
    // never-stopped: the FULL delay is honoured (no early return)
    const t1 = Date.now();
    await retryPause(120, () => false);
    expect(Date.now() - t1).toBeGreaterThanOrEqual(110); // timer epsilon: 119ms measured for a 120ms pause
    // no isStopped supplied: exactly today's plain delay
    const t2 = Date.now();
    await retryPause(120);
    expect(Date.now() - t2).toBeGreaterThanOrEqual(110); // timer epsilon, same class
    // degenerate delays never wait
    await expect(retryPause(0, () => false)).resolves.toBeUndefined();
    await expect(retryPause(-5, () => false)).resolves.toBeUndefined();
  });

  it('seedWithRetries honours a stop flipped during the retry pause without starting another walk (#29953760)', async () => {
    const root = cid(95);
    const { helia } = fakeHelia({ tree: new Map(), catCids: new Set<string>() });
    let lsCalls = 0;
    let stopped = false;
    (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls = async function* () { lsCalls += 1; if (lsCalls < 0) yield undefined; throw new Error('fails'); };
    setTimeout(() => { stopped = true; }, 80);
    const t0 = Date.now();
    await seedWithRetries(helia, freshStats(), root.toString(), { maxAttempts: 8, retryDelayMs: 5_000, isStopped: () => stopped });
    expect(Date.now() - t0).toBeLessThan(2_000); // stopped promptly, did not ride out the 5s pause
    expect(lsCalls).toBe(1); // no further walk after the stop
  });
});

describe('kickBitswapPeers (BUG-2 live-half: mounted-after-connect wantlist loss)', () => {
  const fakeNode = (peers: string[]) => ({ getConnections: () => peers.map((p) => ({ remotePeer: p })) }) as never;
  it('dispatches peer:connected for every current connection and returns the count', () => {
    const dispatched: Array<{ t: string; detail: unknown }> = [];
    const helia = { blockBrokers: [{ name: 'bitswap', bitswap: { network: { safeDispatchEvent: (t: string, o: { detail: unknown }) => { dispatched.push({ t, detail: o.detail }); return true; } } } }] };
    expect(kickBitswapPeers(helia, fakeNode(['peer-a', 'peer-b']))).toBe(2);
    expect(dispatched).toEqual([{ t: 'peer:connected', detail: 'peer-a' }, { t: 'peer:connected', detail: 'peer-b' }]);
  });
  it('no-op (0) when the bitswap network shape is absent or throws', () => {
    expect(kickBitswapPeers({}, fakeNode(['peer-a']))).toBe(0);
    expect(kickBitswapPeers(null, fakeNode(['peer-a']))).toBe(0);
    expect(kickBitswapPeers({ blockBrokers: 'nope' }, fakeNode(['peer-a']))).toBe(0);
    const boom = { blockBrokers: [{ bitswap: { network: { safeDispatchEvent: () => { throw new Error('boom'); } } } }] };
    expect(kickBitswapPeers(boom, fakeNode(['peer-a']))).toBe(0); // per-conn catch, count stays honest
  });
  it('zero connections kicks nobody', () => {
    const helia = { blockBrokers: [{ bitswap: { network: { safeDispatchEvent: () => true } } }] };
    expect(kickBitswapPeers(helia, fakeNode([]))).toBe(0);
  });
});

describe('pageCidFromLocation', () => {
  it('extracts /ipfs/<CID> and ipfs subdomain CIDs, null elsewhere', () => {
    expect(pageCidFromLocation({ pathname: '/ipfs/bafyX/', hostname: 'gw.example' })).toBe('bafyX');
    expect(pageCidFromLocation({ pathname: '/', hostname: 'bafyY.ipfs.example' })).toBe('bafyY');
    expect(pageCidFromLocation({ pathname: '/', hostname: 'localhost' })).toBeNull();
  });
});

// Safari <16 has AbortSignal/AbortController/fetch but NO AbortSignal.timeout
// static. The walk's ls/cat called it unguarded (inside the per-node catch),
// so the walk silently never landed a block on exactly the browsers the
// UnsupportedListenAddressesError fix targets. timeoutSignal() is the one
// shared feature-detected builder (netClient re-uses it for dials).
describe('timeoutSignal (Safari <16: no AbortSignal.timeout static)', () => {
  it('timeoutSignal({ms}) builds a signal that actually aborts after the budget', async () => {
    vi.useFakeTimers();
    // Native AbortSignal.timeout runs on the REAL clock (immune to fake
    // timers) — hide the static so this leg drives the AbortController
    // fallback, which is the path Safari <16 actually takes.
    const orig = AbortSignal.timeout;
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try {
      const sig = timeoutSignal(1000);
      expect(sig).toBeInstanceOf(AbortSignal);
      expect(sig.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(999);
      expect(sig.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(sig.aborted).toBe(true);
    } finally { (AbortSignal as unknown as { timeout?: unknown }).timeout = orig; vi.useRealTimers(); }
  });
  it('seedCurrentPage still walks + seeds with AbortSignal.timeout deleted (fake unixfs, pre-fix threw per-node)', async () => {
    const root = cid(201); const file = cid(202);
    const { helia, announced, catCalls } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    const orig = AbortSignal.timeout;
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try {
      expect(abortSignalTimeoutAvailable()).toBe(false);
      const stats = freshStats();
      await seedCurrentPage(helia, stats, root.toString());
      expect(stats.seeded).toBe(true);
      expect(catCalls).toContain(file.toString());
      expect(announced).toContain(file.toString());
    } finally { (AbortSignal as unknown as { timeout?: unknown }).timeout = orig; }
  });
  // #29953693: UPSTREAM libp2p also calls AbortSignal.timeout internally
  // (dial-queue/upgrader/connection-manager/discovery/autonat). On a
  // no-static browser those throws die silently in async dial paths —
  // node starts, never online, zero console errors (live-proven by the
  // Safari<16-surface E2E pre-fix). The shim installs the missing static
  // (AbortController + timer) before createLibp2p; no-op when native.
  it('installAbortSignalTimeoutShim: installs a working static when absent; idempotent; no-op when native', async () => {
    const orig = AbortSignal.timeout;
    // Native present → true, static untouched.
    expect(installAbortSignalTimeoutShim()).toBe(true);
    expect(AbortSignal.timeout).toBe(orig);
    // Absent → installs; the installed static really aborts after budget.
    (AbortSignal as unknown as { timeout?: unknown }).timeout = undefined;
    try {
      expect(abortSignalTimeoutAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(typeof AbortSignal.timeout).toBe('function');
      const sig = AbortSignal.timeout(20);
      expect(sig).toBeInstanceOf(AbortSignal);
      expect(sig.aborted).toBe(false);
      await new Promise((r) => setTimeout(r, 60));
      expect(sig.aborted).toBe(true);
      // timeoutSignal now rides the native fast-path (the shim).
      expect(abortSignalTimeoutAvailable()).toBe(true);
      // Idempotent: second install keeps the same function.
      const installed = AbortSignal.timeout;
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(AbortSignal.timeout).toBe(installed);
    } finally { (AbortSignal as unknown as { timeout?: unknown }).timeout = orig; }
  });

  // #29953695: the sibling `.any` static (absent before Safari 17.4).
  // Upstream bundles the `any-signal` polyfill today, but a libp2p/Helia
  // minor switching to the NATIVE merge would strand Safari \u226417.3 in the
  // same silent never-online class. The shim installs it at the same
  // pre-createLibp2p choke point; no-op where native.
  it('installAbortSignalAnyShim: merges inputs + propagates reason when absent; idempotent; no-op when native', async () => {
    const sigAny = AbortSignal as unknown as { any?: unknown };
    const orig = sigAny.any;
    // Native present (Node/modern browser) \u2192 true, untouched.
    expect(installAbortSignalAnyShim()).toBe(true);
    expect(sigAny.any).toBe(orig);
    // Absent \u2192 installs; merged signal aborts when ANY input aborts.
    sigAny.any = undefined;
    try {
      expect(abortSignalAnyAvailable()).toBe(false);
      expect(installAbortSignalAnyShim()).toBe(true);
      expect(abortSignalAnyAvailable()).toBe(true);
      const anyFn = AbortSignal.any;
      expect(typeof anyFn).toBe('function');
      const a = new AbortController();
      const b = new AbortController();
      const merged = anyFn([a.signal, b.signal]);
      expect(merged).toBeInstanceOf(AbortSignal);
      expect(merged.aborted).toBe(false);
      b.abort();
      await new Promise((r) => setTimeout(r, 10));
      expect(merged.aborted).toBe(true);
      // Already-aborted input \u2192 immediately aborted merged signal.
      const reason = new Error('boom');
      const c = new AbortController();
      c.abort(reason);
      const merged2 = anyFn([a.signal, c.signal]);
      expect(merged2.aborted).toBe(true);
      expect((merged2 as { reason?: unknown }).reason).toBe(reason);
      // Empty input list \u2192 a signal that never aborts (native semantics).
      expect(anyFn([]).aborted).toBe(false);
      // #29953705: native `AbortSignal.any` validates members — a
      // null/non-signal member or a null argument throws TypeError
      // synchronously (Node 24 verified). The old shim silently
      // skipped such members and returned a live signal.
      expect(() => anyFn([null] as never)).toThrow(TypeError);
      expect(() => anyFn([1] as never)).toThrow(TypeError);
      expect(() => anyFn(null as never)).toThrow(TypeError);
      // Idempotent: second install keeps the same function.
      const installedAny = sigAny.any;
      expect(installAbortSignalAnyShim()).toBe(true);
      expect(sigAny.any).toBe(installedAny);
    } finally { sigAny.any = orig; }
  });

  it('installAbortSignalTimeoutShim also installs the .any sibling (one choke point, #29953695)', () => {
    const sigAny = AbortSignal as unknown as { any?: unknown };
    const origAny = sigAny.any;
    sigAny.any = undefined;
    try {
      expect(abortSignalAnyAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(abortSignalAnyAvailable()).toBe(true);
      expect(typeof sigAny.any).toBe('function');
    } finally { sigAny.any = origAny; }
  });

  // #29953697: the 17.4-era pair the BUNDLE already calls natively
  // (throwIfAborted ×135, Promise.withResolvers ×18 in dist — circuit-
  // relay reservation waiters, DCUtR, peer-store, gossipsub verify).
  // Both absent on Safari <17.4 → same silent never-online class.
  it('installAbortSignalThrowIfAbortedShim: throws reason when aborted, no-op otherwise; idempotent; no-op when native', async () => {
    const proto = AbortSignal.prototype as unknown as { throwIfAborted?: unknown };
    const orig = proto.throwIfAborted;
    // Native present → true, untouched (identity).
    expect(installAbortSignalThrowIfAbortedShim()).toBe(true);
    expect(proto.throwIfAborted).toBe(orig);
    // Absent → installs; live signal no-ops, aborted throws its reason.
    proto.throwIfAborted = undefined;
    try {
      expect(abortSignalThrowIfAbortedAvailable()).toBe(false);
      expect(installAbortSignalThrowIfAbortedShim()).toBe(true);
      expect(abortSignalThrowIfAbortedAvailable()).toBe(true);
      const live = new AbortController();
      expect(() => live.signal.throwIfAborted()).not.toThrow();
      const dead = new AbortController();
      const reason = new Error('dial aborted');
      dead.abort(reason);
      let caught: unknown;
      try { dead.signal.throwIfAborted(); } catch (e) { caught = e; }
      expect(caught).toBe(reason);
      // AbortSignal.timeout(0) does NOT fire synchronously in Node —
      // pin after a tick instead (reason must surface verbatim).
      const t = AbortSignal.timeout(0);
      expect(() => t.throwIfAborted()).not.toThrow();
      await new Promise((r) => setTimeout(r, 10));
      let caught2: unknown;
      try { t.throwIfAborted(); } catch (e) { caught2 = e; }
      expect(String((caught2 as { name?: string })?.name ?? '')).toBe('TimeoutError');
      // Idempotent: second install keeps the same function.
      const installed = proto.throwIfAborted;
      expect(installAbortSignalThrowIfAbortedShim()).toBe(true);
      expect(proto.throwIfAborted).toBe(installed);
    } finally { proto.throwIfAborted = orig; }
  });

  it('installPromiseWithResolversShim: resolves/rejects the returned promise; idempotent; no-op when native', async () => {
    const holder = Promise as unknown as { withResolvers?: unknown };
    const orig = holder.withResolvers;
    expect(installPromiseWithResolversShim()).toBe(true);
    expect(holder.withResolvers).toBe(orig);
    holder.withResolvers = undefined;
    try {
      expect(promiseWithResolversAvailable()).toBe(false);
      expect(installPromiseWithResolversShim()).toBe(true);
      expect(promiseWithResolversAvailable()).toBe(true);
      type WR<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (r?: unknown) => void };
      const wr = (Promise as unknown as { withResolvers: <T>() => WR<T> }).withResolvers;
      const a = wr<number>();
      a.resolve(42);
      await expect(a.promise).resolves.toBe(42);
      const b = wr<number>();
      const boom = new Error('reservation failed');
      b.reject(boom);
      await expect(b.promise).rejects.toBe(boom);
      const installed = holder.withResolvers;
      expect(installPromiseWithResolversShim()).toBe(true);
      expect(holder.withResolvers).toBe(installed);
    } finally { holder.withResolvers = orig; }
  });

  it('installAbortSignalReasonShim: native no-op identity; absent getter + patched abort record custom/default/null reasons (#29953721)', () => {
    const sigProto = AbortSignal.prototype as unknown as Record<string, unknown>;
    const ctrlProto = AbortController.prototype as unknown as Record<string, unknown>;
    const origReasonDesc = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason');
    const origAbort = ctrlProto.abort;
    // Native present → true, untouched (getter + abort identity).
    expect(abortSignalReasonAvailable()).toBe(true);
    expect(installAbortSignalReasonShim()).toBe(true);
    expect(Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get).toBe(origReasonDesc?.get);
    expect(ctrlProto.abort).toBe(origAbort);
    // Absent → installer installs getter + wraps abort; live reads
    // undefined, abort() defaults to AbortError, custom/null verbatim,
    // second abort no-op, our .timeout shim's TimeoutError recorded.
    delete sigProto.reason;
    try {
      expect(abortSignalReasonAvailable()).toBe(false);
      expect(installAbortSignalReasonShim()).toBe(true);
      expect(abortSignalReasonAvailable()).toBe(true);
      const live = new AbortController();
      expect(live.signal.reason).toBeUndefined();
      live.abort();
      expect(live.signal.reason).toBeInstanceOf(Error);
      expect((live.signal.reason as Error).name).toBe('AbortError');
      const custom = new Error('dial aborted');
      const dead = new AbortController();
      dead.abort(custom);
      expect(dead.signal.reason).toBe(custom);
      dead.abort(new Error('second'));
      expect(dead.signal.reason).toBe(custom);
      const nul = new AbortController();
      nul.abort(null);
      expect(nul.signal.reason).toBeNull();
      const undef = new AbortController();
      undef.abort(undefined);
      expect((undef.signal.reason as Error).name).toBe('AbortError');
      const get = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason')?.get as ((this: unknown) => unknown) | undefined;
      expect(() => get?.call({})).toThrow(TypeError);
      const installedAbort = ctrlProto.abort;
      expect(installAbortSignalReasonShim()).toBe(true);
      expect(ctrlProto.abort).toBe(installedAbort);
    } finally {
      if (origReasonDesc) Object.defineProperty(AbortSignal.prototype, 'reason', origReasonDesc);
      ctrlProto.abort = origAbort;
    }
  });

  it('installAbortSignalTimeoutShim also installs throwIfAborted + withResolvers (one choke point, #29953697)', () => {
    const proto = AbortSignal.prototype as unknown as { throwIfAborted?: unknown };
    const holder = Promise as unknown as { withResolvers?: unknown };
    const origThrow = proto.throwIfAborted;
    const origWR = holder.withResolvers;
    proto.throwIfAborted = undefined;
    holder.withResolvers = undefined;
    try {
      expect(abortSignalThrowIfAbortedAvailable()).toBe(false);
      expect(promiseWithResolversAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(abortSignalThrowIfAbortedAvailable()).toBe(true);
      expect(promiseWithResolversAvailable()).toBe(true);
      expect(typeof proto.throwIfAborted).toBe('function');
      expect(typeof holder.withResolvers).toBe('function');
    } finally { proto.throwIfAborted = origThrow; holder.withResolvers = origWR; }
  });

  // #29953698: Array trio the bundle calls natively (findLast ×11 in
  // multiaddr getComponents parses, toSorted ×1 in Helia fallback-router
  // shuffle) — absent on WebKit that also lacks .timeout.
  it('installArrayFindLastShim: reverse scan + index + holes/thisArg; idempotent; no-op when native', () => {
    const proto = Array.prototype as unknown as { findLast?: unknown; findLastIndex?: unknown };
    const origFL = proto.findLast;
    const origFLI = proto.findLastIndex;
    expect(installArrayFindLastShim()).toBe(true);
    expect(proto.findLast).toBe(origFL);
    expect(proto.findLastIndex).toBe(origFLI);
    proto.findLast = undefined;
    proto.findLastIndex = undefined;
    try {
      expect(arrayFindLastAvailable()).toBe(false);
      expect(installArrayFindLastShim()).toBe(true);
      expect(arrayFindLastAvailable()).toBe(true);
      const fl = proto.findLast as (this: readonly number[], p: (v: number) => unknown) => number | undefined;
      const fli = proto.findLastIndex as (this: readonly number[], p: (v: number) => unknown) => number;
      const arr = [1, 2, 3, 4];
      expect(fl.call(arr, (v: number) => v % 2 === 0)).toBe(4);
      expect(fl.call(arr, (v: number) => v > 9)).toBeUndefined();
      expect(fli.call(arr, (v: number) => v % 2 === 0)).toBe(3);
      expect(fli.call(arr, (v: number) => v > 9)).toBe(-1);
      // Holes skipped (spec): sparse index 1 must not match.
      const sparse: number[] = [1]; sparse[2] = 3; // index 1 is a hole
      expect(fli.call(sparse, (v: number) => v === 2)).toBe(-1);
      expect(fl.call(sparse, (v: number) => v === 3)).toBe(3);
      const installed = proto.findLast;
      expect(installArrayFindLastShim()).toBe(true);
      expect(proto.findLast).toBe(installed);
    } finally { proto.findLast = origFL; proto.findLastIndex = origFLI; }
  });

  it('installArrayToSortedShim: copy-sorts, never mutates, default comparator; idempotent; no-op when native', () => {
    const proto = Array.prototype as unknown as { toSorted?: unknown };
    const orig = proto.toSorted;
    expect(installArrayToSortedShim()).toBe(true);
    expect(proto.toSorted).toBe(orig);
    proto.toSorted = undefined;
    try {
      expect(arrayToSortedAvailable()).toBe(false);
      expect(installArrayToSortedShim()).toBe(true);
      expect(arrayToSortedAvailable()).toBe(true);
      const tsN = proto.toSorted as (this: readonly number[], c?: (a: number, b: number) => number) => number[];
      const tsS = proto.toSorted as (this: readonly string[], c?: (a: string, b: string) => number) => string[];
      const src = [3, 1, 2];
      expect(tsN.call(src, (a: number, b: number) => a - b)).toEqual([1, 2, 3]);
      expect(src).toEqual([3, 1, 2]); // original untouched
      expect(tsS.call(['b', 'a', 'c'])).toEqual(['a', 'b', 'c']);
      expect(tsN.call([10, 9, 2])).toEqual([10, 2, 9]); // String() default: '10'<'2'<'9'
      // #29953706: holes partition to the END as own undefined; the
      // comparator never receives undefined (native-verified) — the
      // Array.from first cut sorted holes by "undefined" instead.
      const sparse: number[] = [3]; sparse[2] = 1;
      const seen: unknown[] = [];
      const sortedSparse = tsN.call(sparse, (a: number, b: number) => { seen.push(a, b); return a - b; });
      expect(seen).not.toContain(undefined);
      expect(sortedSparse).toEqual([1, 3, undefined]);
      expect(2 in sortedSparse).toBe(true); // own property, not a hole
      expect(tsN.call(sparse)).toEqual([1, 3, undefined]); // default: holes last too
      const installed = proto.toSorted;
      expect(installArrayToSortedShim()).toBe(true);
      expect(proto.toSorted).toBe(installed);
    } finally { proto.toSorted = orig; }
  });

  // #29953699: ES2023 copying completion (toReversed/toSpliced/with) —
  // zero bundle call sites today (bundle-token audited), same Safari-16
  // gap as toSorted; defensive sibling of #29953695/97.
  it('installArrayCopyMethodsShim: toReversed/with/toSpliced semantics; copy-never-mutate; idempotent; no-op when native', () => {
    const proto = Array.prototype as unknown as { toReversed?: unknown; toSpliced?: unknown; with?: unknown };
    const origTR = proto.toReversed; const origTS = proto.toSpliced; const origW = proto.with;
    expect(installArrayCopyMethodsShim()).toBe(true);
    expect(proto.toReversed).toBe(origTR); expect(proto.toSpliced).toBe(origTS); expect(proto.with).toBe(origW);
    proto.toReversed = undefined; proto.toSpliced = undefined; proto.with = undefined;
    try {
      expect(arrayCopyMethodsAvailable()).toBe(false);
      expect(installArrayCopyMethodsShim()).toBe(true);
      const tr = proto.toReversed as (this: readonly number[]) => number[];
      const ts = proto.toSpliced as (this: readonly number[], s: number, c?: number, ...i: number[]) => number[];
      const w = proto.with as (this: readonly number[], i: number, v: number) => number[];
      const src = [1, 2, 3];
      expect(tr.call(src)).toEqual([3, 2, 1]); expect(src).toEqual([1, 2, 3]);
      const sparse: number[] = [1]; sparse[3] = 4;
      // #29953706: native toReversed DENSIFIES holes (own undefined
      // at the mirrored index) — the hole-preserving first cut was
      // wrong vs every native engine.
      const rev = tr.call(sparse); expect(rev.length).toBe(4); expect(1 in rev).toBe(true); expect(rev[1]).toBeUndefined(); expect(rev[3]).toBe(1); expect(rev[0]).toBe(4);
      expect(w.call(src, 1, 9)).toEqual([1, 9, 3]); expect(src).toEqual([1, 2, 3]);
      expect(w.call(src, -1, 9)).toEqual([1, 2, 9]);
      // #29953706: undefined/NaN index -> 0 (ToIntegerOrInfinity), not RangeError.
      expect(w.call(src, undefined as unknown as number, 9)).toEqual([9, 2, 3]);
      expect(w.call(src, NaN, 9)).toEqual([9, 2, 3]);
      // toSpliced sparse parity: Array.from densifies, holes never survive a copy.
      const sp = ts.call(sparse, 0, 1); expect(sp).toEqual([undefined, undefined, 4]); expect(0 in sp).toBe(true);
      expect(() => w.call(src, 3, 9)).toThrow(RangeError);
      expect(() => w.call(src, -4, 9)).toThrow(RangeError);
      expect(ts.call(src, 1, 1)).toEqual([1, 3]);
      expect(ts.call(src, 1)).toEqual([1]); // omitted count -> to end
      expect(ts.call(src, -1, 1, 9, 8)).toEqual([1, 2, 9, 8]);
      expect(ts.call(src, 99, 1)).toEqual([1, 2, 3]); // start clamped, nothing deleted
      expect(src).toEqual([1, 2, 3]); // never mutated
      const installed = proto.toReversed;
      expect(installArrayCopyMethodsShim()).toBe(true);
      expect(proto.toReversed).toBe(installed);
    } finally { proto.toReversed = origTR; proto.toSpliced = origTS; proto.with = origW; }
  });

  it('installAbortSignalTimeoutShim also installs toReversed/toSpliced/with (one choke point, #29953699)', () => {
    const proto = Array.prototype as unknown as { toReversed?: unknown; toSpliced?: unknown; with?: unknown };
    const origTR = proto.toReversed; const origTS = proto.toSpliced; const origW = proto.with;
    proto.toReversed = undefined; proto.toSpliced = undefined; proto.with = undefined;
    try {
      expect(arrayCopyMethodsAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(arrayCopyMethodsAvailable()).toBe(true);
    } finally { proto.toReversed = origTR; proto.toSpliced = origTS; proto.with = origW; }
  });

  // #29953700: Object.hasOwn ×3 + Array#at ×9 called unconditionally
  // in today's built bundle (audit hyrulecastle dist), both absent
  // before Safari 15.4 — the floor of the claimed <16 surface.
  it('installObjectHasOwnShim/installArrayAtShim: semantics; own-only; null TypeError; negative/OOB/trunc at; idempotent; no-op when native', () => {
    const origHasOwn = (Object as { hasOwn?: unknown }).hasOwn;
    const origAt = Array.prototype.at as ((this: readonly number[], i: number) => number | undefined) | undefined;
    expect(objectHasOwnAvailable()).toBe(true);
    expect(arrayAtAvailable()).toBe(true);
    expect(installObjectHasOwnShim()).toBe(true);
    expect(installArrayAtShim()).toBe(true);
    expect((Object as { hasOwn?: unknown }).hasOwn).toBe(origHasOwn);
    expect(Array.prototype.at).toBe(origAt);
    (Object as { hasOwn?: unknown }).hasOwn = undefined;
    (Array.prototype as { at?: unknown }).at = undefined;
    try {
      expect(objectHasOwnAvailable()).toBe(false);
      expect(arrayAtAvailable()).toBe(false);
      expect(installObjectHasOwnShim()).toBe(true);
      expect(installArrayAtShim()).toBe(true);
      const hasOwn = (Object as unknown as { hasOwn: (t: object, p: PropertyKey) => boolean }).hasOwn;
      expect(hasOwn({ a: 1 }, 'a')).toBe(true);
      expect(hasOwn({ a: 1 }, 'b')).toBe(false);
      expect(hasOwn({}, 'toString')).toBe(false); // own only, never inherited
      expect(hasOwn(Object.create({ x: 1 }), 'x')).toBe(false);
      expect(() => hasOwn(null as never, 'a')).toThrow(TypeError);
      expect(() => hasOwn(undefined as never, 'a')).toThrow(TypeError);
      const at = Array.prototype.at as (this: readonly number[], i: number) => number | undefined;
      const src = [10, 20, 30];
      expect(at.call(src, 0)).toBe(10);
      expect(at.call(src, -1)).toBe(30);
      expect(at.call(src, -3)).toBe(10);
      expect(at.call(src, 3)).toBe(undefined);
      expect(at.call(src, -4)).toBe(undefined);
      expect(at.call(src, 1.9)).toBe(20); // trunc toward zero
      expect(at.call(src, Number.NaN)).toBe(10); // NaN -> 0 per spec
      const installedHasOwn = (Object as { hasOwn?: unknown }).hasOwn; const installedAt = Array.prototype.at;
      expect(installObjectHasOwnShim()).toBe(true);
      expect(installArrayAtShim()).toBe(true);
      expect((Object as { hasOwn?: unknown }).hasOwn).toBe(installedHasOwn);
      expect(Array.prototype.at).toBe(installedAt);
    } finally { (Object as { hasOwn?: unknown }).hasOwn = origHasOwn; (Array.prototype as { at?: unknown }).at = origAt; }
  });

  it('installAbortSignalTimeoutShim also installs Object.hasOwn + Array#at/String#at/TypedArray#at (one choke point, #29953700/#29953701)', () => {
    const origHasOwn = (Object as { hasOwn?: unknown }).hasOwn;
    const origAt = Array.prototype.at;
    const origSAt = String.prototype.at as ((this: string, i: number) => string | undefined) | undefined;
    const origUAt = Uint8Array.prototype.at as ((this: Uint8Array, i: number) => number | undefined) | undefined;
    (Object as { hasOwn?: unknown }).hasOwn = undefined;
    (Array.prototype as { at?: unknown }).at = undefined;
    (String.prototype as { at?: unknown }).at = undefined;
    (Uint8Array.prototype as { at?: unknown }).at = undefined;
    try {
      expect(arrayAtAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(objectHasOwnAvailable()).toBe(true);
      expect(arrayAtAvailable()).toBe(true);
      // #29953701 receiver audit: the bundle's third `.at(` receiver is a
      // STRING (noble random alphabet picker) — String#at semantics are
      // the Array#at spec (negative from end, undefined OOB, single-char
      // string result), and TypedArrays share it too.
      const sat = String.prototype.at as (this: string, i: number) => string | undefined;
      expect(sat.call('abc', 0)).toBe('a');
      expect(sat.call('abc', -1)).toBe('c');
      expect(sat.call('abc', 3)).toBe(undefined);
      expect(sat.call('abc', -4)).toBe(undefined);
      const uat = Uint8Array.prototype.at as (this: Uint8Array, i: number) => number | undefined;
      expect(uat.call(new Uint8Array([7, 8, 9]), -1)).toBe(9);
      expect(uat.call(new Uint8Array([7, 8, 9]), 5)).toBe(undefined);
    } finally {
      (Object as { hasOwn?: unknown }).hasOwn = origHasOwn;
      (Array.prototype as { at?: unknown }).at = origAt;
      (String.prototype as { at?: unknown }).at = origSAt;
      (Uint8Array.prototype as { at?: unknown }).at = origUAt;
    }
  });

  // #29953707: TypedArray-receiver family — the ES2023 copying
  // methods + findLast/findLastIndex + at on ALL 12 TA prototypes
  // (shared %TypedArray%.prototype), conversion-faithful (300->44
  // wrap on u8.with, numeric TA default sort, same-type results,
  // BigInt conversion TypeError), toSpliced deliberately absent on
  // TAs (no native TA carries it). Deleting the concrete-proto
  // shadow `at` re-exposes the family predicate (Uint8Array alone
  // no longer suffices: every kind must carry at).
  it('installTypedArrayMethodsShim: whole-family at/with/toReversed/toSorted/findLast conversion semantics; no toSpliced; idempotent; no-op when native', () => {
    const g = globalThis as Record<string, unknown>;
    const names = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];
    const ctors = names.map((n) => g[n] as (new (len: number) => Record<string, unknown> & { length: number }) | undefined).filter((c): c is NonNullable<typeof c> => typeof c === 'function');
    expect(typedArrayMethodsAvailable()).toBe(true);
    expect(installTypedArrayMethodsShim()).toBe(true);
    // #29953701's Uint8-only delete still drives arrayAtAvailable()
    // false (family-wide predicate), and the choke point restores it.
    const origUAt = (Uint8Array.prototype as { at?: unknown }).at;
    (Uint8Array.prototype as { at?: unknown }).at = undefined;
    try {
      expect(arrayAtAvailable()).toBe(false);
      expect(typedArrayMethodsAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(typedArrayMethodsAvailable()).toBe(true);
      expect(arrayAtAvailable()).toBe(true);
      const u8 = new Uint8Array([10, 9, 100]);
      const withFn = (Uint8Array.prototype as unknown as { with: (this: Uint8Array, i: number, v: number) => Uint8Array }).with;
      const wrapped = withFn.call(u8, 0, 300);
      expect(wrapped instanceof Uint8Array).toBe(true); // same-type result, not a plain Array
      expect([...wrapped]).toEqual([44, 9, 100]); // 300 wraps via TA [[Set]]
      expect([...u8]).toEqual([10, 9, 100]); // never mutated
      expect(() => withFn.call(u8, 3, 1)).toThrow(RangeError);
      const fl = (Uint8Array.prototype as unknown as { findLast: (this: Uint8Array, p: (v: number) => boolean) => number | undefined }).findLast;
      expect(fl.call(u8, (v) => v < 20)).toBe(9);
      const sorted = (Uint8Array.prototype as unknown as { toSorted: (this: Uint8Array) => Uint8Array }).toSorted.call(u8);
      expect(sorted instanceof Uint8Array).toBe(true);
      expect([...sorted]).toEqual([9, 10, 100]); // TA default NUMERIC, never Array string order
      const rev = (Uint8Array.prototype as unknown as { toReversed: (this: Uint8Array) => Uint8Array }).toReversed.call(u8);
      expect(rev instanceof Uint8Array).toBe(true);
      expect([...rev]).toEqual([100, 9, 10]);
      // BigInt element conversion: number into a BigInt64Array throws (native TypeError).
      const bwith = (BigInt64Array.prototype as unknown as { with: (this: BigInt64Array, i: number, v: unknown) => BigInt64Array }).with;
      expect(() => bwith.call(new BigInt64Array([1n, 2n]), 0, 9)).toThrow(TypeError);
      expect([...bwith.call(new BigInt64Array([1n, 2n]), 0, 9n)]).toEqual([9n, 2n]);
      // toSpliced is NOT a TypedArray method natively — must stay absent.
      expect((Uint8Array.prototype as unknown as { toSpliced?: unknown }).toSpliced).toBeUndefined();
      // every concrete kind resolves the family through the shared carrier
      for (const C of ctors) {
        const p = (C as { prototype: Record<string, unknown> }).prototype;
        expect(typeof p.at).toBe('function');
        expect(typeof p.with).toBe('function');
        expect(typeof p.toSorted).toBe('function');
      }
      const installed = (Uint8Array.prototype as unknown as { with?: unknown }).with;
      expect(installTypedArrayMethodsShim()).toBe(true);
      expect((Uint8Array.prototype as unknown as { with?: unknown }).with).toBe(installed); // idempotent
    } finally { (Uint8Array.prototype as { at?: unknown }).at = origUAt; }
  });

  // #29953708: ES2026 Uint8Array base64/hex family (Baseline 2025 —
  // Chrome 140 / Safari 18.2 / Firefox 133; absent on EVERY pre-18.2
  // Safari incl. all WT-less browsers). Bundle audit: `.toHex(` ×3 +
  // `Uint8Array.fromHex(` ×1, both noble legs behind the `Rv`
  // feature flag with manual fallbacks — defensive #29953695 shape:
  // an upstream minor dropping the Rv gate strands pre-2025 engines
  // in `x.toHex is not a function`. Node 24 here has NONE of the six
  // (verified: prototype+static undefined), so this test exercises
  // the shim and cross-checks semantics against btoa/atob + manual
  // hex (the two independent references available in this engine).
  it('installUint8ArrayBase64HexShim: toHex/fromHex/toBase64/fromBase64/setFrom* semantics, SyntaxErrors, prefix-write, Uint8Array-only scope, idempotent', () => {
    const proto = Uint8Array.prototype as unknown as Record<string, unknown>;
    const ctor = Uint8Array as unknown as Record<string, unknown>;
    const orig = {
      toHex: proto.toHex, toBase64: proto.toBase64, setFromHex: proto.setFromHex, setFromBase64: proto.setFromBase64,
      fromHex: ctor.fromHex, fromBase64: ctor.fromBase64,
    };
    // Node 24: genuinely absent natively (verified this run:
    // prototype+static undefined) — but a PRIOR test in this file may
    // have installed the shim via the choke point, so first delete
    // all six to reach the honest pre-install state this test pins.
    for (const n of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64']) proto[n] = undefined;
    ctor.fromHex = undefined; ctor.fromBase64 = undefined;
    expect(uint8ArrayBase64HexAvailable()).toBe(false);
    expect(proto.toHex).toBeUndefined();
    try {
      expect(installUint8ArrayBase64HexShim()).toBe(true);
      expect(uint8ArrayBase64HexAvailable()).toBe(true);
      const u8 = (proto.toHex as (this: Uint8Array) => string);
      const toB64 = (proto.toBase64 as (this: Uint8Array, o?: { alphabet?: string; omitPadding?: boolean }) => string);
      const setHex = (proto.setFromHex as (this: Uint8Array, s: string) => { read: number; written: number });
      const setB64 = (proto.setFromBase64 as (this: Uint8Array, s: string, o?: { alphabet?: string; lastChunkHandling?: string }) => { read: number; written: number });
      const fromHex = ctor.fromHex as (s: string) => Uint8Array;
      const fromB64 = ctor.fromBase64 as (s: string, o?: { alphabet?: string; lastChunkHandling?: string; stopAfterPadding?: boolean }) => Uint8Array;
      const vec = new Uint8Array([72, 101, 108, 108, 111, 0, 255, 16]);
      expect(u8.call(vec)).toBe('48656c6c6f00ff10'); // lowercase, zero-padded pairs
      expect(u8.call(new Uint8Array([]))).toBe('');
      expect([...fromHex('48656C6C6F00FF10')]).toEqual([...vec]); // upper accepted
      expect(() => fromHex('abc')).toThrow(SyntaxError); // odd length
      expect(() => fromHex('zz')).toThrow(SyntaxError); // non-hex
      expect(() => fromHex('4g')).toThrow(SyntaxError);
      // base64 cross-check vs btoa/atob (independent reference)
      const bin = String.fromCharCode(...vec);
      expect(toB64.call(vec)).toBe(btoa(bin));
      expect([...fromB64(btoa(bin))]).toEqual([...vec]);
      expect(toB64.call(vec, { alphabet: 'base64url' })).toBe(btoa(bin).split('+').join('-').split('/').join('_'));
      expect(toB64.call(vec, { omitPadding: true })).toBe(btoa(bin).replace(/=+$/, ''));
      expect([...fromB64(btoa(bin).split('+').join('-').split('/').join('_'), { alphabet: 'base64url' })]).toEqual([...vec]);
      // strict default: bad length / bad char throw SyntaxError
      expect(() => fromB64('SGVsbG8')).toThrow(SyntaxError); // len%4==3, strict
      expect(() => fromB64('SGVs$G8=')).toThrow(SyntaxError);
      expect(() => fromB64('A')).toThrow(SyntaxError); // len%4==1
      // loose decodes the short tail; stop-before-insufficient drops it
      expect([...fromB64('SGVsbG8', { lastChunkHandling: 'loose' })]).toEqual([72, 101, 108, 108, 111]);
      expect([...fromB64('SGVsbG9xQQ', { lastChunkHandling: 'stop-before-insufficient' })]).toEqual([72, 101, 108, 108, 111, 113]); // 'SGVsbG9x' complete quads kept, tail 'QQ' dropped
      // stopAfterPadding ignores trailing garbage
      expect([...fromB64('SGVsbG8=trailing!', { stopAfterPadding: true })]).toEqual([72, 101, 108, 108, 111]);
      // setFromHex: writes into receiver, {read, written}; capacity clamp
      const dst = new Uint8Array([9, 9, 9, 9, 9]);
      expect(setHex.call(dst, 'aabbcc')).toEqual({ read: 6, written: 3 });
      expect([...dst]).toEqual([0xaa, 0xbb, 0xcc, 9, 9]);
      const small = new Uint8Array([0, 0]);
      expect(setHex.call(small, 'aabbccdd')).toEqual({ read: 8, written: 2 });
      expect([...small]).toEqual([0xaa, 0xbb]);
      // setFromHex prefix-write on error (spec-incremental decode)
      const partial = new Uint8Array([7, 7, 7]);
      expect(() => setHex.call(partial, 'aabbzz')).toThrow(SyntaxError);
      expect([...partial]).toEqual([0xaa, 0xbb, 7]);
      // setFromBase64 round-trip
      const dst2 = new Uint8Array(8);
      const res = setB64.call(dst2, btoa(bin)); // vec's true base64 (btoa cross-checked above)
      expect(res.written).toBe(8);
      expect([...dst2]).toEqual([...vec]);
      // Scope pin: ONLY Uint8Array carries the six (spec) — no other
      // TypedArray kind gains them from this shim.
      for (const C of [Int8Array, Uint8ClampedArray, Int16Array, Float64Array, BigInt64Array]) {
        expect((C.prototype as unknown as Record<string, unknown>).toHex).toBeUndefined();
        expect((C as unknown as Record<string, unknown>).fromHex).toBeUndefined();
      }
      const installed = proto.toHex;
      expect(installUint8ArrayBase64HexShim()).toBe(true);
      expect(proto.toHex).toBe(installed); // idempotent
    } finally {
      proto.toHex = orig.toHex; proto.toBase64 = orig.toBase64; proto.setFromHex = orig.setFromHex; proto.setFromBase64 = orig.setFromBase64;
      ctor.fromHex = orig.fromHex; ctor.fromBase64 = orig.fromBase64;
    }
  });

  it('installAbortSignalTimeoutShim also installs the Uint8Array base64/hex family (one choke point, #29953708)', () => {
    const proto = Uint8Array.prototype as unknown as Record<string, unknown>;
    const ctor = Uint8Array as unknown as Record<string, unknown>;
    const names = ['toHex', 'toBase64', 'setFromHex', 'setFromBase64'] as const;
    const origP = Object.fromEntries(names.map((n) => [n, proto[n]]));
    const origC = { fromHex: ctor.fromHex, fromBase64: ctor.fromBase64 };
    // Install first so orig captures the shimmed state honestly if a
    // prior test left it in place; then delete all six and drive the
    // choke point.
    installUint8ArrayBase64HexShim();
    for (const n of names) proto[n] = undefined;
    ctor.fromHex = undefined; ctor.fromBase64 = undefined;
    try {
      expect(uint8ArrayBase64HexAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(uint8ArrayBase64HexAvailable()).toBe(true);
    } finally {
      for (const n of names) proto[n] = origP[n];
      ctor.fromHex = origC.fromHex; ctor.fromBase64 = origC.fromBase64;
    }
  });

  // #29953709: Float16Array (ES2025, Chrome 135+/Safari 26+) —
  // deliberate NO-FAKE classification. Bundle audit: 0 constructions
  // (sole token = our typeof-guarded typedArrayProtos name string;
  // three.js Float16BufferAttribute rides Uint16Array). A Uint16/
  // Float64-subclass fake would be silently wrong (TA indices are
  // non-redefinable own data props — `a[0]` returns raw bits;
  // Proxy breaks ArrayBuffer.isView) — verified this run, so the
  // choke point installs NOTHING and the predicate merely reports
  // presence. Native in Node 24 (true); deleting the global must
  // read false AND stay false after the choke point (no installer),
  // while the TA family still works over the 11 present kinds.
  it('float16ArrayAvailable: native-present true (Node 24), deleted-global false, choke point installs no fake (#29953709)', () => {
    const g = globalThis as Record<string, unknown>;
    const orig = g.Float16Array;
    expect(typeof orig).toBe('function'); // Node 24 ships it — honest native leg
    expect(float16ArrayAvailable()).toBe(true);
    g.Float16Array = undefined;
    try {
      expect(float16ArrayAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(float16ArrayAvailable()).toBe(false); // NO fake installed at the choke point
      const u8 = new Uint8Array([3, 1, 2]);
      const rev = (Uint8Array.prototype as unknown as { toReversed: (this: Uint8Array) => Uint8Array }).toReversed;
      expect([...rev.call(u8)]).toEqual([2, 1, 3]); // family unaffected by the absence
    } finally { g.Float16Array = orig; }
    expect(float16ArrayAvailable()).toBe(true);
  });

  // #29953719: crypto.getRandomValues — direct `crypto.getRandomValues(`
  // sites in dist (identify RTT, noble salt/IV, keystore dek,
  // Kademlia walker) are unguarded bare-global member calls. Native
  // everywhere default; emergency fallback only, never over native.
  it('cryptoGetRandomValues: native no-op identity; absent → emergency fill + quota throw; choke point installs (#29953719)', () => {
    const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown } };
    const origCrypto = g.crypto;
    const origFn = origCrypto?.getRandomValues;
    expect(cryptoGetRandomValuesAvailable()).toBe(true);
    expect(installCryptoGetRandomValuesShim()).toBe(true);
    expect(g.crypto?.getRandomValues).toBe(origFn); // strict no-op over native
    // Absent-method leg: delete the method (crypto object survives).
    (g.crypto as { getRandomValues?: unknown }).getRandomValues = undefined;
    try {
      expect(cryptoGetRandomValuesAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true); // choke point
      expect(cryptoGetRandomValuesAvailable()).toBe(true);
      const fn = (g.crypto as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues;
      const a = new Uint8Array(64); const b = new Uint8Array(64);
      expect(fn(a)).toBe(a);
      fn(b);
      expect(a.some((x) => x !== 0)).toBe(true);
      expect(a).not.toEqual(b); // counter+clock pool advances
      expect(() => fn(new Uint8Array(65537))).toThrow(/quota/i);
      expect(fn(new Uint8Array(65536)).length).toBe(65536);
    } finally { (g.crypto as { getRandomValues?: unknown }).getRandomValues = origFn; }
    // Absent-object leg: whole global gone → a minimal crypto appears
    // only via the installer (still never over native).
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    try {
      expect(cryptoGetRandomValuesAvailable()).toBe(false);
      expect(installCryptoGetRandomValuesShim()).toBe(true);
      expect(cryptoGetRandomValuesAvailable()).toBe(true);
      const fn = (g.crypto as { getRandomValues: (a: Uint8Array) => Uint8Array }).getRandomValues;
      const a = new Uint8Array(8); fn(a); expect(a.some((x) => x !== 0)).toBe(true);
    } finally { Object.defineProperty(globalThis, 'crypto', { value: origCrypto, configurable: true, writable: true }); }
    expect(cryptoGetRandomValuesAvailable()).toBe(true);
  });

  // #29953702: Promise.any ×4 + AggregateError ×10 (Safari 14 gap) +
  // unguarded new BroadcastChannel ×2 in the peer-store lock (Safari
  // 15.4 gap) — the last unshimmed modern tokens in the built bundle.
  it('installPromiseAnyShim: semantics; first fulfilment wins; all-reject AggregateError in order; empty rejects; idempotent; no-op when native', async () => {
    const P = Promise as unknown as { any?: unknown };
    const origAny = P.any;
    const origAgg = (globalThis as { AggregateError?: unknown }).AggregateError;
    expect(promiseAnyAvailable()).toBe(true);
    expect(installPromiseAnyShim()).toBe(true);
    expect(P.any).toBe(origAny);
    P.any = undefined;
    (globalThis as { AggregateError?: unknown }).AggregateError = undefined;
    try {
      expect(promiseAnyAvailable()).toBe(false);
      expect(installPromiseAnyShim()).toBe(true);
      expect(promiseAnyAvailable()).toBe(true);
      const anyFn = (Promise as unknown as { any: <T>(it: Iterable<T | PromiseLike<T>>) => Promise<T> }).any;
      const Agg = (globalThis as unknown as { AggregateError: new (e: unknown[], m?: string) => Error & { errors: unknown[] } }).AggregateError;
      expect(await anyFn([Promise.reject(new Error('x')), Promise.resolve(42), Promise.resolve(7)])).toBe(42);
      expect(await anyFn([Promise.resolve('first')])).toBe('first');
      const r1 = new Error('a'); const r2 = new Error('b');
      const agg = await anyFn([Promise.reject(r1), Promise.reject(r2)]).catch((e: unknown) => e);
      expect(agg).toBeInstanceOf(Agg);
      expect((agg as { name: string }).name).toBe('AggregateError');
      expect((agg as { errors: unknown[] }).errors).toEqual([r1, r2]);
      const empty = await anyFn([]).catch((e: unknown) => e);
      expect(empty).toBeInstanceOf(Agg);
      expect((empty as { errors: unknown[] }).errors).toEqual([]);
      const installed = P.any;
      expect(installPromiseAnyShim()).toBe(true);
      expect(P.any).toBe(installed);
    } finally { P.any = origAny; (globalThis as { AggregateError?: unknown }).AggregateError = origAgg; }
  });

  // #29953710: the Promise.any siblings missed by #29953702 —
  // Promise.allSettled ×2 (Safari 13.0, bootstrap-dial fan-out),
  // bare queueMicrotask ×16 (Safari 12.1, muxer/relay drains),
  // Object.fromEntries ×2 (Safari 12.1, settings sync + gossipsub
  // stats) — all unguarded in the HEAD dist audit.
  it('installPromiseAllSettledShim/installQueueMicrotaskShim/installObjectFromEntriesShim: spec semantics; idempotent; no-op when native', async () => {
    const P = Promise as unknown as { allSettled?: unknown };
    const origSettled = P.allSettled;
    const g = globalThis as { queueMicrotask?: unknown };
    const origQm = g.queueMicrotask;
    const origFe = (Object as { fromEntries?: unknown }).fromEntries;
    expect(promiseAllSettledAvailable()).toBe(true);
    expect(queueMicrotaskAvailable()).toBe(true);
    expect(objectFromEntriesAvailable()).toBe(true);
    expect(installPromiseAllSettledShim()).toBe(true);
    expect(installQueueMicrotaskShim()).toBe(true);
    expect(installObjectFromEntriesShim()).toBe(true);
    expect(P.allSettled).toBe(origSettled);
    expect(g.queueMicrotask).toBe(origQm);
    expect((Object as { fromEntries?: unknown }).fromEntries).toBe(origFe);
    P.allSettled = undefined;
    g.queueMicrotask = undefined;
    (Object as { fromEntries?: unknown }).fromEntries = undefined;
    try {
      expect(promiseAllSettledAvailable()).toBe(false);
      expect(queueMicrotaskAvailable()).toBe(false);
      expect(objectFromEntriesAvailable()).toBe(false);
      expect(installPromiseAllSettledShim()).toBe(true);
      expect(installQueueMicrotaskShim()).toBe(true);
      expect(installObjectFromEntriesShim()).toBe(true);
      expect(promiseAllSettledAvailable()).toBe(true);
      expect(queueMicrotaskAvailable()).toBe(true);
      expect(objectFromEntriesAvailable()).toBe(true);
      const settled = (Promise as unknown as { allSettled: <T>(it: Iterable<T | PromiseLike<T>>) => Promise<Array<{ status: string; value?: T; reason?: unknown }>> }).allSettled;
      const r1 = new Error('a');
      // input order regardless of settle order; mixed outcomes
      const mixed = await settled([new Promise((res) => setTimeout(() => res('slow'), 15)), Promise.reject(r1), Promise.resolve(3)]);
      expect(mixed).toEqual([{ status: 'fulfilled', value: 'slow' }, { status: 'rejected', reason: r1 }, { status: 'fulfilled', value: 3 }]);
      expect(await settled([])).toEqual([]);
      // generator input is consumed like native
      function* gen(): Generator<Promise<number>> { yield Promise.resolve(1); yield Promise.reject(new Error('g')); }
      const fromGen = await settled(gen());
      expect(fromGen[0]).toEqual({ status: 'fulfilled', value: 1 });
      expect(fromGen[1].status).toBe('rejected');
      // non-iterable REJECTS (does not throw synchronously) — native probe
      const badNull = settled(null as never).catch((e: unknown) => e);
      expect(badNull).toBeInstanceOf(Promise);
      expect(await badNull).toBeInstanceOf(TypeError);
      expect(await settled(1 as never).catch((e: unknown) => e)).toBeInstanceOf(TypeError);
      // queueMicrotask: async (never sync), cb args undefined
      const qm = (globalThis as unknown as { queueMicrotask: (cb: (...a: unknown[]) => void) => void }).queueMicrotask;
      let ran = 0; let argCount = -1;
      qm((...a: unknown[]) => { ran += 1; argCount = a.length; });
      expect(ran).toBe(0); // not synchronous
      await Promise.resolve();
      expect(ran).toBe(1);
      expect(argCount).toBe(0);
      // fromEntries: dup last-wins, iterable input, short pair, __proto__ own-prop
      const fe = (Object as unknown as { fromEntries: (e: Iterable<readonly [PropertyKey, unknown]>) => Record<PropertyKey, unknown> }).fromEntries;
      expect(fe([['a', 1], ['b', 2], ['a', 3]])).toEqual({ a: 3, b: 2 });
      expect(fe(new Map([['x', 1]]))).toEqual({ x: 1 });
      expect(fe([['onlykey'] as unknown as readonly [PropertyKey, unknown]])).toEqual({ onlykey: undefined });
      const proto = fe([['__proto__', 7]]);
      expect(Object.getPrototypeOf(proto)).toBe(Object.prototype); // no prototype mutation
      expect(Object.prototype.hasOwnProperty.call(proto, '__proto__')).toBe(true);
      expect(proto['__proto__']).toBe(7);
      expect(() => fe(null as never)).toThrow(TypeError);
      expect(() => fe([null] as never)).toThrow(TypeError);
      const instSettled = P.allSettled; const instQm = g.queueMicrotask; const instFe = (Object as { fromEntries?: unknown }).fromEntries;
      expect(installPromiseAllSettledShim()).toBe(true);
      expect(installQueueMicrotaskShim()).toBe(true);
      expect(installObjectFromEntriesShim()).toBe(true);
      expect(P.allSettled).toBe(instSettled);
      expect(g.queueMicrotask).toBe(instQm);
      expect((Object as { fromEntries?: unknown }).fromEntries).toBe(instFe);
    } finally { P.allSettled = origSettled; g.queueMicrotask = origQm; (Object as { fromEntries?: unknown }).fromEntries = origFe; }
  });

  // #29953711: AggregateError GLOBAL (Safari 14 gap) — the bundle
  // EXTENDS it at module load (class GetFailedError/LoadBlockFailed-
  // Error/DNSQueryFailedError extends AggregateError, verified in
  // dist at HEAD fb9bf25) + constructs it unguarded ×2 + reads it
  // via instanceof ×2. The pre-createLibp2p choke point is too LATE
  // for the extends sites (they evaluate with the vendor chunk,
  // before any start()), so the global is ALSO installed by the
  // classic inline script in index.html; this unit leg pins the
  // TS copy's spec semantics (Node 24 probe) and the source guard
  // below pins both copies + the pre-module wiring. The old inline
  // class defaulted message to 'All promises were rejected' — that
  // default leaked into every direct construction; native is ''.
  it('installAggregateErrorShim: spec semantics (iterable errors, cause, proto/length, extensible) + index.html twin + choke point', async () => {
    const g = globalThis as { AggregateError?: unknown };
    const orig = g.AggregateError;
    const Native = orig as new (e: Iterable<unknown>, m?: string, o?: { cause?: unknown }) => Error & { errors: unknown[]; cause?: unknown };
    expect(aggregateErrorAvailable()).toBe(true);
    expect(installAggregateErrorShim()).toBe(true);
    expect(g.AggregateError).toBe(orig); // no-op where native
    g.AggregateError = undefined;
    try {
      expect(aggregateErrorAvailable()).toBe(false);
      expect(installAggregateErrorShim()).toBe(true);
      expect(aggregateErrorAvailable()).toBe(true);
      const Shim = g.AggregateError as new (e: Iterable<unknown>, m?: string, o?: { cause?: unknown }) => Error & { errors: unknown[]; cause?: unknown };
      expect(Object.getPrototypeOf(Shim)).toBe(Error);
      expect(Shim.length).toBe(2); // spec value — the TS installer declares 3 params but pads length to 2 (see ipfsSeed.ts note)
      expect(Object.getPrototypeOf(Shim.prototype)).toBe(Error.prototype);
      expect((Shim.prototype as { name?: string }).name).toBe('AggregateError');
      const r1 = new Error('a');
      const e = new Shim([r1, 42], 'msg', { cause: 'c' });
      expect(e).toBeInstanceOf(Error);
      expect(e.name).toBe('AggregateError');
      expect(e.message).toBe('msg');
      expect(e.errors).toEqual([r1, 42]);
      expect(e.cause).toBe('c');
      expect(String(e)).toBe('AggregateError: msg');
      expect(Object.keys(e)).toEqual([]); // errors+cause+message all non-enumerable
      expect(Object.prototype.hasOwnProperty.call(e, 'errors')).toBe(true);
      // string errors spread chars (native probe)
      expect(new Shim('ab').errors).toEqual(['a', 'b']);
      expect(new Shim([]).message).toBe(''); // native default, NOT 'All promises were rejected'
      expect(new Shim([1]).message).toBe('');
      // no-arg / non-iterable THROWS TypeError (native probe)
      expect(() => new (Shim as unknown as new (...a: unknown[]) => unknown)(undefined)).toThrow(TypeError);
      expect(() => new (Shim as unknown as new (...a: unknown[]) => unknown)()).toThrow(TypeError);
      expect(() => new (Shim as unknown as new (...a: unknown[]) => unknown)(42)).toThrow(TypeError);
      // cause absent when options lacks it (native: no own prop)
      expect(Object.prototype.hasOwnProperty.call(new Shim([1]), 'cause')).toBe(false);
      // subclassing (the bundle's module-load shape) works
      class Sub extends (Shim as unknown as new (e: Iterable<unknown>, m?: string) => Error & { errors: unknown[] }) {
        constructor(...a: [Iterable<unknown>, (string | undefined)?]) { super(...a); this.name = 'Sub'; }
      }
      const s = new Sub([r1], 'boom');
      expect(s).toBeInstanceOf(Shim as never);
      expect(s).toBeInstanceOf(Error);
      expect(s.name).toBe('Sub');
      expect((s as unknown as { errors: unknown[] }).errors).toEqual([r1]);
      // Promise.any all-reject now carries errors with the ''
      // message default only when constructed bare — the any shim
      // passes no message, so agg.message is '' (native parity).
      const P = Promise as unknown as { any?: unknown };
      const origAny = P.any;
      P.any = undefined;
      try {
        expect(installPromiseAnyShim()).toBe(true);
        const anyFn = (Promise as unknown as { any: <T>(it: Iterable<T | PromiseLike<T>>) => Promise<T> }).any;
        const agg = await anyFn([Promise.reject(r1)]).catch((x: unknown) => x);
        expect(agg).toBeInstanceOf(Shim as never);
        expect((agg as { message: string }).message).toBe('');
      } finally { P.any = origAny; }
      const installed = g.AggregateError;
      expect(installAggregateErrorShim()).toBe(true);
      expect(g.AggregateError).toBe(installed); // idempotent
      // source guards: index.html carries the pre-module twin and
      // the choke point installs the TS copy (one choke point).
      const { readFileSync } = await import('node:fs');
      const { resolve } = await import('node:path');
      const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
      expect(indexHtml).toContain('AggregateErrorShim');
      expect(indexHtml).toContain("'AggregateError: errors is not iterable'");
      const seed = readFileSync(resolve(process.cwd(), 'src/lib/ipfsSeed.ts'), 'utf8');
      expect(seed).toContain('installAggregateErrorShim();');
    } finally { g.AggregateError = orig; }
    expect(aggregateErrorAvailable()).toBe(true);
    expect(Native).toBe(g.AggregateError);
  });

  it('installAbortSignalTimeoutShim also installs Promise.allSettled + queueMicrotask + Object.fromEntries (one choke point, #29953710)', async () => {
    const P = Promise as unknown as { allSettled?: unknown };
    const origSettled = P.allSettled;
    const g = globalThis as { queueMicrotask?: unknown };
    const origQm = g.queueMicrotask;
    const origFe = (Object as { fromEntries?: unknown }).fromEntries;
    P.allSettled = undefined;
    g.queueMicrotask = undefined;
    (Object as { fromEntries?: unknown }).fromEntries = undefined;
    try {
      expect(promiseAllSettledAvailable()).toBe(false);
      expect(queueMicrotaskAvailable()).toBe(false);
      expect(objectFromEntriesAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(promiseAllSettledAvailable()).toBe(true);
      expect(queueMicrotaskAvailable()).toBe(true);
      expect(objectFromEntriesAvailable()).toBe(true);
    } finally { P.allSettled = origSettled; g.queueMicrotask = origQm; (Object as { fromEntries?: unknown }).fromEntries = origFe; }
  });

  it('installBroadcastChannelShim: same-name delivery, no self-echo, close semantics; idempotent; no-op when native', async () => {
    const g = globalThis as { BroadcastChannel?: unknown };
    const origBc = g.BroadcastChannel;
    expect(broadcastChannelAvailable()).toBe(true);
    expect(installBroadcastChannelShim()).toBe(true);
    expect(g.BroadcastChannel).toBe(origBc);
    g.BroadcastChannel = undefined;
    try {
      expect(broadcastChannelAvailable()).toBe(false);
      expect(installBroadcastChannelShim()).toBe(true);
      expect(broadcastChannelAvailable()).toBe(true);
      const BC = (globalThis as unknown as { BroadcastChannel: new (n: string) => { name: string; postMessage(m: unknown): void; close(): void; onmessage: ((ev: { data: unknown }) => void) | null; addEventListener(t: string, fn: (ev: { data: unknown }) => void): void; removeEventListener(t: string, fn: (ev: { data: unknown }) => void): void } }).BroadcastChannel;
      const a = new BC('tank2tank-test-29953702');
      const b = new BC('tank2tank-test-29953702');
      const c = new BC('tank2tank-test-other');
      const aGot: unknown[] = []; const bGot: unknown[] = []; const cGot: unknown[] = [];
      a.onmessage = (ev) => aGot.push(ev.data);
      b.addEventListener('message', (ev) => bGot.push(ev.data));
      c.onmessage = (ev) => cGot.push(ev.data);
      a.postMessage({ hello: 1 });
      await new Promise((r) => setTimeout(r, 10));
      expect(bGot).toEqual([{ hello: 1 }]);
      expect(aGot).toEqual([]); // never to the sender
      expect(cGot).toEqual([]); // different name
      b.close();
      a.postMessage({ hello: 2 });
      await new Promise((r) => setTimeout(r, 10));
      expect(bGot).toEqual([{ hello: 1 }]); // closed peer receives nothing
      const installed = g.BroadcastChannel;
      expect(installBroadcastChannelShim()).toBe(true);
      expect(g.BroadcastChannel).toBe(installed);
      a.close(); c.close();
    } finally { g.BroadcastChannel = origBc; }
  });

  it('installAbortSignalTimeoutShim also installs Promise.any/AggregateError + BroadcastChannel (one choke point, #29953702)', () => {
    const P = Promise as unknown as { any?: unknown };
    const origAny = P.any;
    const origAgg = (globalThis as { AggregateError?: unknown }).AggregateError;
    const g = globalThis as { BroadcastChannel?: unknown };
    const origBc = g.BroadcastChannel;
    P.any = undefined;
    (globalThis as { AggregateError?: unknown }).AggregateError = undefined;
    g.BroadcastChannel = undefined;
    try {
      expect(promiseAnyAvailable()).toBe(false);
      expect(broadcastChannelAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(promiseAnyAvailable()).toBe(true);
      expect(broadcastChannelAvailable()).toBe(true);
    } finally { P.any = origAny; (globalThis as { AggregateError?: unknown }).AggregateError = origAgg; g.BroadcastChannel = origBc; }
  });

  // #29953703: unguarded `new DOMException(..., 'AbortError')` ×3 in
  // the built bundle (two already-aborted-signal helpers + one
  // pushable abort path; 0 instanceof/extends sites) — absent before
  // Safari 16, and the bundle's `.name === 'AbortError'` catches make
  // a name-carrying Error subclass behaviour-identical.
  it('installDomExceptionShim: AbortError/TimeoutError name+code+message; defaults; idempotent; no-op when native', () => {
    const g = globalThis as { DOMException?: unknown };
    const orig = g.DOMException;
    expect(domExceptionAvailable()).toBe(true);
    expect(installDomExceptionShim()).toBe(true);
    expect(g.DOMException).toBe(orig);
    g.DOMException = undefined;
    try {
      expect(domExceptionAvailable()).toBe(false);
      expect(installDomExceptionShim()).toBe(true);
      expect(domExceptionAvailable()).toBe(true);
      const DE = (globalThis as unknown as { DOMException: new (m?: string, n?: string) => Error & { name: string; code: number } }).DOMException;
      const a = new DE('This operation was aborted.', 'AbortError');
      expect(a).toBeInstanceOf(Error);
      expect(a.name).toBe('AbortError');
      expect(a.message).toBe('This operation was aborted.');
      expect(a.code).toBe(20);
      const t = new DE('The operation timed out.', 'TimeoutError');
      expect(t.name).toBe('TimeoutError');
      expect(t.code).toBe(23);
      // The bundle's catch idiom: name-string compare must rethrow the same error.
      expect(a.name === 'AbortError' ? a : a).toBe(a);
      // Defaults per native constructor: empty message, name 'Error', code 0.
      const d0 = new DE();
      expect(d0.message).toBe('');
      expect(d0.name).toBe('Error');
      expect(d0.code).toBe(0);
      // Unknown name keeps code 0 but carries the name verbatim.
      const u = new DE('x', 'CustomBoom');
      expect(u.name).toBe('CustomBoom');
      expect(u.code).toBe(0);
      const installed = g.DOMException;
      expect(installDomExceptionShim()).toBe(true);
      expect(g.DOMException).toBe(installed);
    } finally { g.DOMException = orig; }
  });

  it('installAbortSignalTimeoutShim also installs DOMException (one choke point, #29953703)', () => {
    const g = globalThis as { DOMException?: unknown };
    const orig = g.DOMException;
    g.DOMException = undefined;
    try {
      expect(domExceptionAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(domExceptionAvailable()).toBe(true);
    } finally { g.DOMException = orig; }
  });

  // #29953704: unguarded String#replaceAll ×5 in the bundle (PEM
  // importer ×4 + @libp2p/webrtc noise deriveKey ×1 on every DCUtR
  // upgrade) — absent before Safari 13.1; string-pattern + string /
  // function replacement must match native semantics.
  it('installStringReplaceAllShim: string/function/empty-pattern semantics; idempotent; no-op when native', () => {
    const proto = String.prototype as unknown as { replaceAll?: unknown };
    const orig = proto.replaceAll;
    expect(stringReplaceAllAvailable()).toBe(true);
    expect(installStringReplaceAllShim()).toBe(true);
    expect(proto.replaceAll).toBe(orig);
    proto.replaceAll = undefined;
    try {
      expect(stringReplaceAllAvailable()).toBe(false);
      expect(installStringReplaceAllShim()).toBe(true);
      expect(stringReplaceAllAvailable()).toBe(true);
      const ra = (s: string, p: string, r: string) => (s as unknown as { replaceAll: (a: string, b: string) => string }).replaceAll(p, r);
      // the webrtc deriveKey site verbatim: strip every ':'
      expect(ra('AA:BB:CC', ':', '')).toBe('AABBCC');
      // the PEM importer sites: strip header lines + CR/LF everywhere
      expect(ra('-----BEGIN X-----\na\r\nb-----END X-----', '-----BEGIN X-----', '')).toBe('\na\r\nb-----END X-----');
      expect(ra('a\r\nb\nc', '\r', '')).toBe('a\nb\nc');
      // empty pattern: insert at both ends + between every code unit
      expect(ra('abc', '', '-')).toBe('-a-b-c-');
      // $$ collapses to $
      expect(ra('a$sa', '$s', '$$')).toBe('a$a');
      // function replacement receives (match, offset, string)
      const seen: unknown[][] = [];
      const out = ('xaxbx' as unknown as { replaceAll: (a: string, f: (m: string, o: number, s: string) => string) => string })
        .replaceAll('x', (m, o, s) => { seen.push([m, o, s]); return 'Y'; });
      expect(out).toBe('YaYbY');
      expect(seen).toEqual([['x', 0, 'xaxbx'], ['x', 2, 'xaxbx'], ['x', 4, 'xaxbx']]);
      // non-global RegExp throws TypeError (spec)
      expect(() => ('aaa' as unknown as { replaceAll: (r: RegExp, r2: string) => string }).replaceAll(/a/, 'b')).toThrow(TypeError);
      expect(('aaa' as unknown as { replaceAll: (r: RegExp, r2: string) => string }).replaceAll(/a/g, 'b')).toBe('bbb');
      // #29953705: full GetSubstitution for string patterns — `$&`
      // (match), `$`` ` (prefix), `$'` (suffix) are native semantics
      // the first cut (only `$$`) got wrong verbatim; `$n`/`$<` stay
      // literal (no capture groups for a string pattern).
      expect(ra('hello', 'l', '$&')).toBe('hello'); // $& = the match itself
      expect(ra('abc', 'a', '$&')).toBe('abc');
      expect(ra('abc', 'b', '$`')).toBe('aac');
      expect(ra('abc', 'b', "$'")).toBe('acc');
      expect(ra('abc', 'a', '$$$&')).toBe('$abc');
      expect(ra('abc', 'a', '$1')).toBe('$1bc');
      expect(ra('abc', 'a', '$<n>')).toBe('$<n>bc');
      expect(ra('abc', '', '$&')).toBe('abc'); // empty match = '' at every offset
      expect(ra('xaxbx', 'x', '<$&>')).toBe('<x>a<x>b<x>');
      // function replacement with the EMPTY pattern: offset walks
      // 0..length and the code unit between matches is kept.
      const seenEmpty: unknown[][] = [];
      const outEmpty = ('ab' as unknown as { replaceAll: (a: string, f: (m: string, o: number, s: string) => string) => string })
        .replaceAll('', (m, o, s) => { seenEmpty.push([m, o, s]); return '-'; });
      expect(outEmpty).toBe('-a-b-');
      expect(seenEmpty).toEqual([['', 0, 'ab'], ['', 1, 'ab'], ['', 2, 'ab']]);
      const installed = proto.replaceAll;
      expect(installStringReplaceAllShim()).toBe(true);
      expect(proto.replaceAll).toBe(installed);
    } finally { proto.replaceAll = orig; }
  });

  it('installAbortSignalTimeoutShim also installs String#replaceAll (one choke point, #29953704)', () => {
    const proto = String.prototype as unknown as { replaceAll?: unknown };
    const orig = proto.replaceAll;
    proto.replaceAll = undefined;
    try {
      expect(stringReplaceAllAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(stringReplaceAllAvailable()).toBe(true);
    } finally { proto.replaceAll = orig; }
  });

  it('installAbortSignalTimeoutShim also installs findLast/toSorted (one choke point, #29953698)', () => {
    const proto = Array.prototype as unknown as { findLast?: unknown; findLastIndex?: unknown; toSorted?: unknown };
    const origFL = proto.findLast;
    const origFLI = proto.findLastIndex;
    const origTS = proto.toSorted;
    proto.findLast = undefined;
    proto.findLastIndex = undefined;
    proto.toSorted = undefined;
    try {
      expect(arrayFindLastAvailable()).toBe(false);
      expect(arrayToSortedAvailable()).toBe(false);
      expect(installAbortSignalTimeoutShim()).toBe(true);
      expect(arrayFindLastAvailable()).toBe(true);
      expect(arrayToSortedAvailable()).toBe(true);
    } finally { proto.findLast = origFL; proto.findLastIndex = origFLI; proto.toSorted = origTS; }
  });

  // #29953713: Symbol.dispose/asyncDispose well-knowns (Safari 16.0/
  // 17.0 gaps). Native slot is non-configurable, so a truly-missing
  // slot cannot be simulated on Node 24 — instead pin: predicates/
  // installer are no-ops where native (identity preserved), the
  // installer ITSELF is semantics-correct (installs a usable twin
  // into a plain object stand-in via the same code path guarded by
  // availability), and the E2E Safari-surface leg deletes both slots
  // pre-boot and asserts boot+online. Source guards pin the choke
  // point so deleting installSymbolDisposeShim() there fails here.
  it('symbolDispose: native no-op identity; choke point installs; predicates track slot presence', async () => {
    const g = Symbol as unknown as { dispose?: unknown; asyncDispose?: unknown };
    const origD = g.dispose;
    const origA = g.asyncDispose;
    expect(symbolDisposeAvailable()).toBe(typeof origD === 'symbol');
    expect(symbolAsyncDisposeAvailable()).toBe(typeof origA === 'symbol');
    expect(installSymbolDisposeShim()).toBe(symbolDisposeAvailable() && symbolAsyncDisposeAvailable());
    expect(g.dispose).toBe(origD); // native untouched (non-configurable slot)
    expect(g.asyncDispose).toBe(origA);
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('installSymbolDisposeShim();');
    expect(seed).toContain("Symbol('Symbol.dispose')");
    expect(seed).toContain("Symbol('Symbol.asyncDispose')");
  });
});

// #29953720: hung/blocked IndexedDB open must not strand Helia —
// startIpfsSeed races the IDB store open against a deadline and
// falls back to in-memory stores (the old code awaited open()
// unbounded inside the try, so a never-settling open meant Helia
// never mounted: pill stuck at IPFS idle, zero errors).
describe('IDB store open deadline (#29953720)', () => {
  it('resolves with the open value when the open settles in time; timer cleared', async () => {
    await expect(withStoreOpenDeadline(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
  });
  it('rejects with the open error itself when the open fails fast (no deadline wait)', async () => {
    const boom = new Error('idb open failed');
    await expect(withStoreOpenDeadline(Promise.reject(boom), 5000)).rejects.toBe(boom);
  });
  it('rejects at the deadline when the open hangs forever (the stranded-Helia shape)', async () => {
    const hung = new Promise<string>(() => { /* never settles: blocked IDB open */ });
    const started = Date.now();
    await expect(withStoreOpenDeadline(hung, 40)).rejects.toThrow(/timed out after 40ms/);
    expect(Date.now() - started).toBeLessThan(2000);
    // Uncleared-timer tripwire: the watchdog above resolves quickly, so
    // only a cleared/short timer lets this file finish — vitest would
    // hang on a leaked 5s-class timer otherwise.
  });
  it('indexedDbAvailable() is false (not a throw) when the global is absent; source guards pin the wiring', async () => {
    const g = globalThis as unknown as { indexedDB?: unknown };
    const orig = g.indexedDB;
    try {
      delete g.indexedDB;
      expect(indexedDbAvailable()).toBe(false);
    } finally { g.indexedDB = orig; }
    expect(IDB_STORE_OPEN_DEADLINE_MS).toBe(5000);
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    // startIpfsSeed must gate on availability AND race the open —
    // removing either reintroduces the unbounded-await strand.
    expect(seed).toContain('if (!indexedDbAvailable()) throw');
    expect(seed).toContain('await withStoreOpenDeadline(openPromise)');
    expect(seed).toContain("console.warn('[ipfsSeed] persistent stores unavailable/slow");
  });
});

// #29953722: RegExp lookbehind (Safari <16.4). @helia/unixfs compiles a
// lookbehind when its chunk loads/each ls-cat, and libp2p's ip-validator
// chunk carries one for multiaddr validation. Engine syntax cannot be
// shimmed, so seedCurrentPage falls back to a pure-blockstore DAG fetch
// (raw/dag-pb decode only, link recursion) on engines whose RegExp
// rejects lookbehind — seeding must still LAND blocks there.
describe('RegExp lookbehind fallback (#29953722)', () => {
  it('regExpLookbehindAvailable is true on this engine (compiles the upstream pattern)', () => {
    expect(regExpLookbehindAvailable()).toBe(true);
  });
  it('fetchBlockDag recurses decoded links, treats null as a landed leaf, and swallows fetch failure', async () => {
    const child = { toString: () => 'bafyChild' };
    const got = await fetchBlockDag(null, { toString: () => 'bafyRoot' }, {
      getParsed: async () => ({ Links: [{ Hash: child }] }),
      childCidsOf: (parsed) => ((parsed as { Links: Array<{ Hash: { toString(): string } }> }).Links.map((l) => l.Hash)),
    }, new AbortController().signal);
    expect(got?.children).toEqual([child]);
    const leaf = await fetchBlockDag(null, { toString: () => 'bafyLeaf' }, {
      getParsed: async () => null,
      childCidsOf: () => [],
    }, new AbortController().signal);
    expect(leaf).toEqual({ cid: { toString: expect.any(Function) }, children: [] });
    const failed = await fetchBlockDag(null, { toString: () => 'bafyGone' }, {
      getParsed: async () => { throw new SyntaxError('Invalid regular expression: lookbehind'); },
      childCidsOf: () => [],
    }, new AbortController().signal);
    expect(failed).toBeNull();
  });
  it('seedCurrentPage source gates the unixfs walk on lookbehind and skips fs on the fallback path', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('const useBlockDagWalk = opts.blockDag || !regExpLookbehindAvailable();');
    expect(seed).toContain('const fs = useBlockDagWalk ? null : unixfs(h as never);');
    expect(seed).toContain("import('@ipld/dag-pb')"); // #29953736: now seed-leg-deadline-wrapped (see guard above)
    expect(seed).toContain('if (useBlockDagWalk)'); // fallback branch present
  });
});

// #29953724: Helia mount deadline + retry. startIpfsSeed is a chain
// of unbounded awaits (dynamic imports, withBitswap().start()); the
// caller swallowed any failure silently and never retried, so one
// transient hang/rejection stranded Helia forever (pill idle, zero
// errors). mountHeliaWithDeadline races each attempt, stops a
// late-landing duplicate, and retries until success/exhaustion.
describe('Helia mount deadline + retry (#29953724)', () => {
  it('resolves the handle on first success without retrying', async () => {
    const mount = vi.fn(async () => ({ stop: async () => undefined, id: 1 }));
    await expect(mountHeliaWithDeadline(mount, { retryDelayMs: 0, deadlineMs: 1000 })).resolves.toMatchObject({ id: 1 });
    expect(mount).toHaveBeenCalledTimes(1);
  });
  it('retries a rejecting mount and resolves the later success', async () => {
    const mount = vi.fn()
      .mockRejectedValueOnce(new Error('chunk load failed'))
      .mockResolvedValueOnce({ stop: async () => undefined, id: 2 });
    await expect(mountHeliaWithDeadline(mount, { retryDelayMs: 0, deadlineMs: 1000 })).resolves.toMatchObject({ id: 2 });
    expect(mount).toHaveBeenCalledTimes(2);
  });
  it('hung mount times out, late handle is stopped, exhaustion resolves null (never throws)', async () => {
    let lateRes!: (v: { stop: () => Promise<void>; id: number }) => void;
    const stoppedLate: string[] = [];
    const mount = vi.fn(() => new Promise<{ stop: () => Promise<void>; id: number }>((res) => { lateRes = res; }));
    const result = await mountHeliaWithDeadline(mount, { maxAttempts: 1, retryDelayMs: 0, deadlineMs: 30 });
    expect(result).toBeNull();
    lateRes({ id: 99, stop: async () => { stoppedLate.push('stopped'); } });
    // flush the late-stop microtask chain
    await new Promise((r) => setTimeout(r, 10));
    expect(stoppedLate).toEqual(['stopped']);
  });
  it('stopped before first attempt resolves null without mounting', async () => {
    const mount = vi.fn(async () => ({ stop: async () => undefined }));
    await expect(mountHeliaWithDeadline(mount, { isStopped: () => true })).resolves.toBeNull();
    expect(mount).not.toHaveBeenCalled();
  });
  // #29953761: the mount retry pause was the last plain-setTimeout
  // inter-attempt sleep (seedWithRetries got the abortable retryPause
  // in #29953760; this twin was missed) — a stop flipped during the
  // 15s mount pause was only honoured after it elapsed. Now the
  // pause goes through retryPause and the loop-top re-check returns
  // null without mounting again.
  it('honours a stop flipped during the mount-retry pause without remounting (#29953761)', async () => {
    const mount = vi.fn(async () => { throw new Error('chunk load failed'); });
    let stopped = false;
    const t0 = Date.now();
    setTimeout(() => { stopped = true; }, 80);
    await expect(mountHeliaWithDeadline(mount, { maxAttempts: 3, retryDelayMs: 5_000, deadlineMs: 1000, isStopped: () => stopped })).resolves.toBeNull();
    expect(Date.now() - t0).toBeLessThan(2_000); // stopped promptly, did not ride out the 5s pause
    expect(mount).toHaveBeenCalledTimes(1); // no remount after the stop
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('await retryPause(delayMs, opts.isStopped);');
    expect(seed).not.toContain('await new Promise((res) => setTimeout(res, delayMs));\n    }\n  }\n  return null;');
  });
  // #29953737: startIpfsSeed's three dynamic-import legs were the last
  // unwrapped awaits in the mount chain — the outer 60s mount race
  // bounded the attempt but a hung blockstore-idb chunk never reached
  // the in-memory fallback, so Bitswap died for the session. Each leg
  // now races HELIA_IMPORT_DEADLINE_MS (15s, inside the mount budget);
  // `.start()` stays unwrapped so a late handle reaches the mount
  // watcher's stop-late path.
  it('source guards pin per-leg import deadlines in startIpfsSeed; .start() stays outer-wrapped (#29953737)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(HELIA_IMPORT_DEADLINE_MS).toBe(15_000);
    expect(HELIA_IMPORT_DEADLINE_MS).toBeLessThan(HELIA_MOUNT_DEADLINE_MS);
    expect(seed).toContain("await withSeedLegDeadline(() => Promise.all([\n    import('helia/light'),");
    expect(seed).toContain("import('@helia/http'),\n  ]), HELIA_IMPORT_DEADLINE_MS);");
    expect(seed).toContain("import('blockstore-idb'),\n      import('datastore-idb'),\n    ]), HELIA_IMPORT_DEADLINE_MS);");
    expect(seed).toContain("import('blockstore-core'),\n      import('datastore-core'),\n    ]), HELIA_IMPORT_DEADLINE_MS);");
    // .start() deliberately NOT seed-leg-wrapped: a late-landing handle
    // must reach mountHeliaWithDeadline's stop-late path instead.
    expect(seed).not.toContain('withSeedLegDeadline(() => withBitswap');
    expect(seed).toContain(').start();');
    // #29953750 (public-fleet directive): delegated routing wired
    // AFTER the same-origin gateway path — the IPFS Foundation
    // someguy endpoint, skyloft-gateway first, fleet second. Upstream
    // @helia/http's own default is exactly this URL (installed-source
    // verified); the empty-list form must never return.
    expect(seed).toContain("delegatedRouters: ['https://delegated-ipfs.dev'],");
    expect(seed).not.toContain('delegatedRouters: [],');
    // hung import leg bounds at the small budget (behavioural twin):
    await expect(withSeedLegDeadline(() => new Promise<unknown>(() => undefined), 40))
      .rejects.toMatchObject({ name: 'SeedDeadlineTimeoutError' });
  });
  it('source guards pin deadline + retry wiring at the netClient choke point', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    const net = readFileSync(new URL('./netClient.ts', import.meta.url), 'utf8');
    expect(HELIA_MOUNT_DEADLINE_MS).toBe(60_000);
    expect(seed).toContain('helia mount timed out after');
    expect(net).toContain('mountHeliaWithDeadline(() => startIpfsSeed(liveNode, ipfsStats, release)');
    expect(net).not.toContain('void startIpfsSeed(node, ipfsStats)');
    expect(net).not.toContain('void startIpfsSeed(liveNode, ipfsStats)');
  });
});

// #29953727: Helia STOP deadline — teardown leg. The handle's stop()
// awaited helia.stop() unbounded and netClient's finally awaits it
// BEFORE node.stop(): a hung stop stranded the shared libp2p node
// (ghost peer behind every remount). withHeliaStopDeadline races the
// stop, warns + resolves past the deadline, and never throws.
describe('Helia stop deadline (#29953727)', () => {
  it('resolves promptly when stop settles fast, and propagates nothing', async () => {
    const stop = vi.fn(async () => undefined);
    await expect(withHeliaStopDeadline(stop, 1000)).resolves.toBeUndefined();
    expect(stop).toHaveBeenCalledTimes(1);
  });
  it('a rejecting or sync-throwing stop resolves (never strands teardown)', async () => {
    await expect(withHeliaStopDeadline(async () => { throw new Error('broker wedged'); }, 1000)).resolves.toBeUndefined();
    await expect(withHeliaStopDeadline(() => { throw new Error('sync boom'); }, 1000)).resolves.toBeUndefined();
  });
  it('a hung stop resolves at the deadline instead of awaiting forever', async () => {
    const hung = vi.fn(() => new Promise<void>(() => undefined));
    const t0 = Date.now();
    await expect(withHeliaStopDeadline(hung, 40)).resolves.toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(hung).toHaveBeenCalledTimes(1);
  });
  it('source guards pin the bounded stop in the handle + deadline value', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(HELIA_STOP_DEADLINE_MS).toBe(10_000);
    expect(seed).toContain('await withHeliaStopDeadline(() => (helia as unknown as { stop(): Promise<void> }).stop());');
    expect(seed).not.toContain("await (helia as unknown as { stop(): Promise<void> }).stop().catch(() => undefined);");
  });
});

// #29953752: the walk hard deadline (#29953725) bounds the DRAIN loop,
// but a per-node ls/cat iterator that ignores its 30s AbortSignal
// (wedged gateway/Bitswap retrieval) never settled walkNode: its
// concurrency slot stayed occupied forever and spawn's
// .finally(pump) never fired for that slot \u2014 4 such legs stall the
// walk permanently behind a clean `active>0` until the next retry
// spawns a second walk over the zombies. Same shape in the
// lookbehind-less fallback's drainBlock (plain for-await over got).
// Each iterator leg now races withIteratorDeadline at the per-node
// budget (signal AND race share perNodeMs); expiry drops the leg as
// failed (lsFailed / node-not-landed) and frees the slot.
describe('seed iterator hard deadline (#29953752)', () => {
  it('withIteratorDeadline: fast settle passes, reject propagates unchanged, hung leg rejects named', async () => {
    await expect(withIteratorDeadline(async () => 42, 1000)).resolves.toBe(42);
    const err = new Error('ls boom');
    await expect(withIteratorDeadline(async () => { throw err; }, 1000)).rejects.toBe(err);
    await expect(withIteratorDeadline(() => new Promise<unknown>(() => undefined), 40))
      .rejects.toMatchObject({ name: 'SeedIteratorTimeoutError' });
    // late rejection after the deadline must not surface unhandled:
    let lateRej!: (e: Error) => void;
    const late = new Promise<unknown>((_res, rej) => { lateRej = rej; });
    await expect(withIteratorDeadline(() => late, 30)).rejects.toMatchObject({ name: 'SeedIteratorTimeoutError' });
    lateRej(new Error('late boom'));
    await new Promise((r) => setTimeout(r, 20));
  });
  it('hung ls iterator frees its slot at the per-node budget (root never lands, walk resolves incomplete fast)', async () => {
    const root = cid(81);
    const { helia } = fakeHelia({ tree: new Map([[root.toString(), [{ type: 'file', cid: root }]]]), catCids: new Set() });
    (helia as unknown as { __unixfs: { ls: unknown } }).__unixfs.ls = async function* () {
      await new Promise(() => { /* never settles: signal-ignoring wedged broker */ });
      yield { type: 'file', cid: root };
    };
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { perNodeDeadlineMs: 60, hardDeadlineMs: 5_000 });
    // pre-fix: hung ls stranded the drain until the 5s hard deadline
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(stats.seeded).toBe(false);
    expect(stats.walkIncomplete).toBe(true);
  });
  it('hung cat iterator frees its slot at the per-node budget (root lands, hung file never counted)', async () => {
    const root = cid(83); const hung = cid(84);
    const { helia } = fakeHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: hung }]]]),
      catCids: new Set([hung.toString()]),
    });
    (helia as unknown as { __unixfs: { cat: unknown } }).__unixfs.cat = async function* (c: InstanceType<typeof CID>) {
      if (c.toString() === hung.toString()) await new Promise(() => { /* never settles */ });
      yield new Uint8Array([1]);
    };
    const stats = freshStats();
    const t0 = Date.now();
    await seedCurrentPage(helia, stats, root.toString(), { perNodeDeadlineMs: 60, hardDeadlineMs: 5_000 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(stats.seeded).toBe(true); // root landed via ls
    expect(stats.blocksSeeded).toBe(1); // hung file excluded, never announced-as-stored
  });
  it('source guards pin raced ls/cat/blockstore legs on one per-node budget (#29953752)', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('./ipfsSeed.ts', import.meta.url), 'utf8');
    expect(seed).toContain('const perNodeMs = opts.perNodeDeadlineMs ?? PER_NODE_TIMEOUT_MS;');
    // unixfs legs raced; blockstore fallback drain raced as one leg
    expect(seed).toContain('await withIteratorDeadline(async () => {\n          for await (const entry of fs!.ls(');
    expect(seed).toContain('await withIteratorDeadline(async () => {\n            for await (const chunk of fs!.cat(');
    expect(seed).toContain('await withIteratorDeadline(async () => {\n        const got = await getBlock.call(');
    // signal + race share the budget; no bare signal-only leg remains in the walk
    expect(seed.match(/timeoutSignal\(perNodeMs\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(seed).not.toContain('timeoutSignal(PER_NODE_TIMEOUT_MS)');
  });
});

describe('installFetchSourceTap (joining-diagnostics fetch split #29953767)', () => {
  const fakeBrokers = () => {
    const gw = { name: 'trustless-gateway', retrieve: async () => new Uint8Array(100) };
    const bs = { name: 'bitswap', retrieve: async () => new Uint8Array(50) };
    const other = { name: 'http', retrieve: async () => new Uint8Array(25) };
    return { helia: { blockBrokers: [gw, bs, other] }, gw, bs, other };
  };
  it('attributes resolved retrieves by broker source (gateway vs bitswap)', async () => {
    const { helia, gw, bs, other } = fakeBrokers();
    const stats = freshStats();
    expect(installFetchSourceTap(helia, stats)).toBe(3);
    await (gw.retrieve as (c: unknown) => Promise<Uint8Array>)(new Uint8Array(0));
    await (other.retrieve as (c: unknown) => Promise<Uint8Array>)(new Uint8Array(0));
    await (bs.retrieve as (c: unknown) => Promise<Uint8Array>)(new Uint8Array(0));
    expect(stats.blocksFetchedGateway).toBe(2);
    expect(stats.bytesFetchedGateway).toBe(125);
    expect(stats.blocksFetchedBitswap).toBe(1);
    expect(stats.bytesFetchedBitswap).toBe(50);
  });
  it('a rejected retrieve counts in NEITHER source (nothing landed)', async () => {
    const { helia, gw } = fakeBrokers();
    gw.retrieve = async () => { throw new Error('gateway down'); };
    const stats = freshStats();
    installFetchSourceTap(helia, stats);
    await expect((gw.retrieve as (c: unknown) => Promise<Uint8Array>)(new Uint8Array(0))).rejects.toThrow('gateway down');
    expect(stats.blocksFetchedGateway ?? 0).toBe(0);
    expect(stats.bytesFetchedGateway ?? 0).toBe(0);
  });
  it('re-install is a no-op (wrapped once — counts once per fetch)', async () => {
    const { helia, bs } = fakeBrokers();
    const stats = freshStats();
    expect(installFetchSourceTap(helia, stats)).toBe(3);
    expect(installFetchSourceTap(helia, stats)).toBe(0);
    await (bs.retrieve as (c: unknown) => Promise<Uint8Array>)(new Uint8Array(0));
    expect(stats.blocksFetchedBitswap).toBe(1);
  });
  it('feature-detects: no brokers / no retrieve / garbage input never throw', () => {
    const stats = freshStats();
    expect(installFetchSourceTap({}, stats)).toBe(0);
    expect(installFetchSourceTap(null, stats)).toBe(0);
    expect(installFetchSourceTap({ blockBrokers: [{ name: 'bitswap' }] }, stats)).toBe(0);
  });
});

describe('resolveSeedCid (CDN-aware fallback for Cloudflare Pages / custom domains)', () => {
  const FALLBACK = 'bafybeidszvxiiiwea75w2cmgsdyrgc355v7mf57v4hjqxwovehybknrxsm';
  const FALLBACK_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdGJ3';

  it('gateway /ipfs/<CID> path wins over the bootstrap fallback', () => {
    expect(resolveSeedCid({ pathname: '/ipfs/bafyGatewayCid/', hostname: 'gw.example' }, FALLBACK))
      .toBe('bafyGatewayCid');
    expect(resolveSeedCid({ pathname: '/ipfs/bafyGatewayCid/index.html', hostname: 'gw.example' }, FALLBACK))
      .toBe('bafyGatewayCid');
  });

  it('ipfs-subdomain gateway CID wins over the fallback too', () => {
    expect(resolveSeedCid({ pathname: '/', hostname: 'bafySub.ipfs.example' }, FALLBACK)).toBe('bafySub');
    expect(resolveSeedCid({ pathname: '/about', hostname: 'bafySub.ipfs.example' }, FALLBACK_V0)).toBe('bafySub');
  });

  it('Cloudflare Pages origin (no CID in page URL) uses the valid bootstrap fallback', () => {
    expect(resolveSeedCid({ pathname: '/', hostname: 'tank2tank-pc5.pages.dev' }, FALLBACK)).toBe(FALLBACK);
    expect(resolveSeedCid({ pathname: '/index.html', hostname: 'tank2tank.example.com' }, FALLBACK_V0)).toBe(FALLBACK_V0);
    expect(resolveSeedCid({ pathname: '/', hostname: 'localhost' }, `  ${FALLBACK}  `)).toBe(FALLBACK); // trimmed
  });

  it('rejects invalid fallbacks with null (never seeds a garbage CID)', () => {
    const loc = { pathname: '/', hostname: 'tank2tank-pc5.pages.dev' };
    expect(resolveSeedCid(loc, '')).toBeNull();
    expect(resolveSeedCid(loc, '   ')).toBeNull();
    expect(resolveSeedCid(loc, 'not-a-cid')).toBeNull();
    expect(resolveSeedCid(loc, 'QmTooShort')).toBeNull();
    expect(resolveSeedCid(loc, 'bafy!!with-bad-chars!!xxxxxxxxxxxxxxx')).toBeNull();
    expect(resolveSeedCid(loc, undefined)).toBeNull();
    expect(resolveSeedCid(loc, null)).toBeNull();
    expect(resolveSeedCid(loc, 42 as never)).toBeNull();
    expect(resolveSeedCid(null, undefined)).toBeNull();
    expect(resolveSeedCid(undefined, '')).toBeNull();
  });

  it('still returns the fallback when loc is absent/garbage (never throws)', () => {
    expect(resolveSeedCid(null, FALLBACK)).toBe(FALLBACK);
    expect(resolveSeedCid(undefined, FALLBACK)).toBe(FALLBACK);
    expect(resolveSeedCid({} as never, FALLBACK)).toBe(FALLBACK);
    expect(resolveSeedCid({ pathname: 7, hostname: null } as never, FALLBACK)).toBe(FALLBACK);
  });
});

describe('prefetchUpgradeCid (incremental DAG prefetch, bounded, never throws)', () => {
  // Reuse the fakeHelia tree shape above: ls(dir) yields children,
  // ls(file) throws/yields itself, cat() drains files. `localCids`
  // models blocks already in the IndexedDB blockstore (blockstore.has)
  // — the incremental-diff half: those settle without a cat fetch.
  const prefetchHelia = (opts: {
    tree: Map<string, FakeEntry[]>;
    catCids?: Set<string>;
    localCids?: Set<string>;
    catDelayMs?: number;
  }) => {
    const base = fakeHelia(opts);
    const local = opts.localCids ?? new Set<string>();
    const helia = {
      ...base.helia,
      blockstore: { has: async (c: InstanceType<typeof CID>) => local.has(c.toString()) },
    };
    if (opts.catDelayMs) {
      (helia as unknown as { __unixfs: { cat: unknown } }).__unixfs.cat = async function* (c: InstanceType<typeof CID>) {
        base.catCalls.push(c.toString());
        await new Promise((r) => setTimeout(r, opts.catDelayMs));
        yield new Uint8Array([1, 2, 3]);
      };
    }
    return { helia, announced: base.announced, catCalls: base.catCalls };
  };

  it('fetches the whole DAG, announces every fetched CID, reports blocksFetched', async () => {
    const root = cid(201); const file = cid(202);
    const { helia, announced, catCalls } = prefetchHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
    });
    const r = await prefetchUpgradeCid(helia, root.toString());
    expect(r).toEqual({ ok: true, blocksFetched: 2, rootCid: root.toString() });
    expect(new Set(announced)).toEqual(new Set([root.toString(), file.toString()]));
    expect(catCalls).toContain(file.toString());
  });

  it('skips already-local blocks cleanly (incremental diff: unchanged chunks never re-fetched)', async () => {
    const root = cid(203); const changed = cid(204); const unchanged = cid(205);
    const { helia, announced, catCalls } = prefetchHelia({
      tree: new Map([[root.toString(), [
        { type: 'file', cid: changed },
        { type: 'file', cid: unchanged },
      ]]]),
      catCids: new Set([changed.toString(), unchanged.toString()]),
      localCids: new Set([unchanged.toString()]),
    });
    const r = await prefetchUpgradeCid(helia, root.toString());
    expect(r).toEqual({ ok: true, blocksFetched: 2, rootCid: root.toString() }); // root + changed only
    expect(catCalls).toContain(changed.toString());
    expect(catCalls).not.toContain(unchanged.toString()); // already-local: settled, no fetch
    expect(new Set(announced)).toEqual(new Set([root.toString(), changed.toString()]));
  });

  it('fully-local DAG fetches nothing and still reports ok', async () => {
    const root = cid(206); const file = cid(207);
    const { helia, announced, catCalls } = prefetchHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
      localCids: new Set([root.toString(), file.toString()]),
    });
    const r = await prefetchUpgradeCid(helia, root.toString());
    expect(r).toEqual({ ok: true, blocksFetched: 0, rootCid: root.toString() });
    expect(catCalls).toEqual([]);
    expect(announced).toEqual([]);
  });

  it('respects maxBlocks: stops fetching past the budget, reports not-ok, keeps what landed', async () => {
    const root = cid(208);
    const files = [209, 210, 211].map(cid);
    const { helia, catCalls } = prefetchHelia({
      tree: new Map([[root.toString(), files.map((c) => ({ type: 'file', cid: c }))]]),
      catCids: new Set(files.map((c) => c.toString())),
    });
    const r = await prefetchUpgradeCid(helia, root.toString(), { maxBlocks: 2 });
    expect(r.ok).toBe(false);
    expect(r.blocksFetched).toBe(2); // root + 1 file; budget hit before file 2
    expect(r.rootCid).toBe(root.toString());
    expect(catCalls.length).toBeLessThanOrEqual(1);
  });

  it('respects deadlineMs: a slow fetch past the deadline reports not-ok without hanging', async () => {
    const root = cid(212); const file = cid(213);
    const { helia } = prefetchHelia({
      tree: new Map([[root.toString(), [{ type: 'file', cid: file }]]]),
      catCids: new Set([file.toString()]),
      catDelayMs: 5_000, // wedged-ish leg: the iterator race must cut it at the deadline
    });
    const t0 = Date.now();
    const r = await prefetchUpgradeCid(helia, root.toString(), { deadlineMs: 120 });
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(r.ok).toBe(false);
    expect(r.rootCid).toBe(root.toString());
  });

  it('deadlineMs 0 fetches nothing and reports not-ok', async () => {
    const root = cid(214);
    const { helia, catCalls } = prefetchHelia({ tree: new Map(), catCids: new Set<string>() });
    const r = await prefetchUpgradeCid(helia, root.toString(), { deadlineMs: 0 });
    expect(r).toEqual({ ok: false, blocksFetched: 0, rootCid: root.toString() });
    expect(catCalls).toEqual([]);
  });

  it('missing helia / invalid CID / failed root never throw (ok:false, rootCid echoed)', async () => {
    const root = cid(215);
    await expect(prefetchUpgradeCid(null, root.toString())).resolves.toEqual({ ok: false, blocksFetched: 0, rootCid: root.toString() });
    await expect(prefetchUpgradeCid(undefined, root.toString())).resolves.toMatchObject({ ok: false, blocksFetched: 0 });
    await expect(prefetchUpgradeCid({}, 'not-a-cid')).resolves.toEqual({ ok: false, blocksFetched: 0, rootCid: 'not-a-cid' });
    await expect(prefetchUpgradeCid({}, '')).resolves.toEqual({ ok: false, blocksFetched: 0, rootCid: '' });
    await expect(prefetchUpgradeCid({}, 42 as never)).resolves.toMatchObject({ ok: false, blocksFetched: 0 });
    // Valid-looking CID but nothing behind it: walk fails soft, still a value.
    const { helia } = prefetchHelia({ tree: new Map(), catCids: new Set<string>() });
    const r = await prefetchUpgradeCid(helia, root.toString());
    expect(r).toEqual({ ok: false, blocksFetched: 0, rootCid: root.toString() });
    // Helia-shaped object whose accessors explode: still never throws.
    const exploding = new Proxy({}, { get() { throw new Error('hostile helia'); } });
    await expect(prefetchUpgradeCid(exploding, root.toString())).resolves.toMatchObject({ ok: false, rootCid: root.toString() });
  });

  it('a failed leaf reports not-ok but keeps + announces the landed remainder', async () => {
    const root = cid(216); const bad = cid(217); const good = cid(218);
    const { helia, announced } = prefetchHelia({
      tree: new Map([[root.toString(), [
        { type: 'file', cid: bad },
        { type: 'file', cid: good },
      ]]]),
      catCids: new Set([good.toString()]), // bad's cat throws
    });
    const r = await prefetchUpgradeCid(helia, root.toString());
    expect(r.ok).toBe(false);
    expect(r.blocksFetched).toBe(2); // root + good
    expect(new Set(announced)).toEqual(new Set([root.toString(), good.toString()]));
    expect(announced).not.toContain(bad.toString());
  });
});
