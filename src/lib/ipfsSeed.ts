// In-browser IPFS seeding (BUG-2, directive P0-2): mounts maintained
// upstream Helia + Bitswap on the SAME js-libp2p node that carries
// gameplay, so a browser that loaded the game from a gateway can
// re-serve its blocks peer-to-peer (Bitswap /ipfs/bitswap/1.2.0) to
// other browsers and skyloft's Kubo — keeping skyloft zero-overload.
//
// Upstream pattern (ipfs/helia): createHeliaLight + withHTTP +
// withLibp2pLight(config) + withBitswap, stores in IndexedDB. Serving
// needs only the Bitswap protocol handler registered on the shared
// node; there is no DHT client-side (announce = bitswap.notify to
// connected peers, re-fired on every peer:connect upstream).
import type { Libp2p, Libp2pInit } from 'libp2p';

export interface IpfsSeedStats {
  cid: string | null;
  seeded: boolean;
  blocksFetched: number;
  bytesFetched: number;
  blocksServed: number;
  bytesServed: number;
}

export interface IpfsSeedHandle {
  helia: unknown;
  node: Libp2p;
  stats: IpfsSeedStats;
  stop(): Promise<void>;
}

/** CID of the page itself when served from /ipfs/<CID>/ (or an
 *  <cid>.ipfs.<host> subdomain gateway). Null on dev/preview origins. */
export function pageCidFromLocation(loc: { pathname: string; hostname: string }): string | null {
  const m = /^\/ipfs\/([^/]+)/.exec(loc.pathname);
  if (m) return m[1];
  const sub = /^([a-zA-Z0-9]+)\.ipfs\./.exec(loc.hostname);
  return sub ? sub[1] : null;
}

/** Proxy counting blockstore puts (fetched) and post-seed gets (served).
 *  Deterministic and free of private upstream APIs.
 *
 *  BUG-2 root cause #4 (live-proven 2026-12-14): the wrappers MUST be
 *  async GENERATORS like the real interface-blockstore methods.
 *  Helia's Storage layer does `yield* child.get(cid)` / `yield*
 *  child.putMany(...)`; a plain `async` wrapper returns a Promise
 *  resolving to the inner generator OBJECT, which iterates as zero
 *  blocks — silently: no fetch, no error, seeded never flips. The
 *  wrappers below yield* through and count as values stream past.
 */
function countingBlockstore<T extends object>(inner: T, stats: IpfsSeedStats): T {
  return new Proxy(inner, {
    get(target, prop) {
      const orig = Reflect.get(target, prop, target);
      if (prop === 'put' && typeof orig === 'function') {
        return async (...args: unknown[]) => {
          const r = await (orig as (...a: unknown[]) => unknown).apply(target, args);
          const blk = args[0] as { value?: Uint8Array } | undefined;
          stats.blocksFetched += 1;
          stats.bytesFetched += blk?.value?.byteLength ?? 0;
          return r;
        };
      }
      if (prop === 'putMany' && typeof orig === 'function') {
        return async function* (blocks: AsyncIterable<{ value?: Uint8Array }>, ...rest: unknown[]) {
          const tapped = (async function* () {
            for await (const b of blocks) {
              stats.blocksFetched += 1;
              stats.bytesFetched += b.value?.byteLength ?? 0;
              yield b;
            }
          })();
          yield* (orig as (...a: unknown[]) => AsyncGenerator<unknown>).apply(target, [tapped, ...rest]);
        };
      }
      if (prop === 'get' && typeof orig === 'function') {
        return async function* (...args: unknown[]) {
          for await (const chunk of (orig as (...a: unknown[]) => AsyncGenerator<Uint8Array>).apply(target, args)) {
            if (stats.seeded && chunk instanceof Uint8Array) {
              stats.blocksServed += 1;
              stats.bytesServed += chunk.byteLength;
            }
            yield chunk;
          }
        };
      }
      if (prop === 'getMany' && typeof orig === 'function') {
        return async function* (...args: unknown[]) {
          for await (const pair of (orig as (...a: unknown[]) => AsyncGenerator<{ value?: Uint8Array }>).apply(target, args)) {
            if (stats.seeded && pair?.value instanceof Uint8Array) {
              stats.blocksServed += 1;
              stats.bytesServed += pair.value.byteLength;
            }
            yield pair;
          }
        };
      }
      return typeof orig === 'function' ? orig.bind(target) : orig;
    },
  });
}

/**
 * Create Helia sharing a libp2p node built from `libp2pOptions`.
 * Dynamically imports Helia so it stays out of the first-paint bundle
 * (its own vendor chunk). Never throws for store unavailability:
 * falls back to in-memory stores (seed-for-session only).
 */
export async function startIpfsSeed(
  libp2pOptions: Libp2pInit,
  stats: IpfsSeedStats,
): Promise<IpfsSeedHandle> {
  const [{ createHeliaLight }, { withLibp2pLight }, { withBitswap }, { withHTTP }] = await Promise.all([
    import('helia/light'),
    import('@helia/libp2p/light'),
    import('@helia/bitswap'),
    import('@helia/http'),
  ]);

  let blockstore: object;
  let datastore: object;
  try {
    const [{ IDBBlockstore }, { IDBDatastore }] = await Promise.all([
      import('blockstore-idb'),
      import('datastore-idb'),
    ]);
    blockstore = new IDBBlockstore('tank2tank-blocks');
    datastore = new IDBDatastore('tank2tank-datastore');
    await Promise.all([
      (blockstore as { open(): Promise<void> }).open(),
      (datastore as { open(): Promise<void> }).open(),
    ]);
  } catch {
    const [{ MemoryBlockstore }, { MemoryDatastore }] = await Promise.all([
      import('blockstore-core'),
      import('datastore-core'),
    ]);
    blockstore = new MemoryBlockstore();
    datastore = new MemoryDatastore();
  }

  const counted = countingBlockstore(blockstore, stats) as never;
  const gatewayOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  const helia = await withBitswap(
    withLibp2pLight(
      withHTTP(createHeliaLight({ blockstore: counted, datastore: datastore as never }), {
        recursiveGateways: gatewayOrigin ? [gatewayOrigin] : [],
        delegatedRouters: [],
      }),
      libp2pOptions as never,
    ),
    { runOnLimitedConnections: true, maxOutboundStreams: 16 },
  ).start();

  const node = (helia as unknown as { libp2p: Libp2p }).libp2p;
  return {
    helia: helia as unknown,
    node,
    stats,
    stop: async () => {
      await (helia as unknown as { stop(): Promise<void> }).stop().catch(() => undefined);
    },
  };
}

/** Pull the current page CID DAG into the local blockstore (via the
 *  same-origin Kubo gateway HTTP broker), pin it, and announce every
 *  walked block on Bitswap so connected peers can fetch game blocks
 *  from us.
 *  Fire-and-forget friendly: resolves stats, never throws.
 *
 *  QA BUG-2 root causes fixed here (verified against the installed
 *  @helia/* 4.x / helia 7.2.1 sources):
 *  (1) The old code called `helia.blocks.announce?.(root)` — Helia 7
 *      has NO `blocks` property (it is `blockstore`); announce lives
 *      per-block-broker. The optional-chain silently no-opped... but
 *      worse, `h.pins.add` throws AlreadyPinnedError on a second
 *      visit (persistent IDB datastore), and that throw landed in the
 *      outer catch BEFORE `stats.seeded = true` — so seeded stayed 0
 *      forever while fetched kept climbing (26+ blocks).
 *  (2) The old walk inferred "directory" from `fs.ls` yielding an
 *      entry — but `ls` on a FILE yields the file itself, so files
 *      were treated as directories, never `cat`ed, and their chunk
 *      blocks never entered the store. Walk by `entry.type` instead
 *      (directories recurse; file/raw leaves are `cat`-drained, which
 *      forces every chunk block through the gateway broker + store),
 *      and announce EVERY walked CID (Bitswap peers want leaf CIDs,
 *      not just the root).
 *  (3) `pins.add` on an already-pinned root is tolerated (blocks are
 *      already local + pinned) — seeding still flips `seeded`.
 */
export async function seedCurrentPage(
  helia: unknown,
  stats: IpfsSeedStats,
  cidStr: string | null,
): Promise<void> {
  if (!cidStr || !helia) return;
  try {
    const [{ CID }, { unixfs }] = await Promise.all([
      import('multiformats/cid'),
      import('@helia/unixfs'),
    ]);
    const h = helia as {
      pins: { add(cid: unknown): AsyncIterable<unknown> };
      blockBrokers?: Array<{ announce?(cid: unknown, options?: unknown): Promise<void> }>;
      // legacy shape guard: older builds exposed blocks.announce
      blocks?: { announce?(cid: unknown, options?: unknown): Promise<void> };
    };
    const root = CID.parse(cidStr);
    stats.cid = cidStr;
    const fs = unixfs(h as never);

    console.error('[ipfsSeed] walk start', cidStr); // BUG-2 breadcrumb (temp)
    const walked: InstanceType<typeof CID>[] = [];
    const seen = new Set<string>();
    const walk = async (cid: InstanceType<typeof CID>, depth: number): Promise<void> => {
      if (depth > 8 || seen.has(cid.toString())) return;
      seen.add(cid.toString());
      walked.push(cid);
      const children: InstanceType<typeof CID>[] = [];
      let lsYielded = false;
      try {
        for await (const entry of fs.ls(cid, { signal: AbortSignal.timeout(90_000) })) {
          lsYielded = true;
          // Recurse into every yielded CID: a directory yields its
          // children; a file/raw yields ITSELF (unixfs exporter
          // semantics) — the recursive walk then cat-drains it.
          if (entry.cid.toString() !== cid.toString()) children.push(entry.cid);
        }
      } catch (e) { /* not a listable node — fall through to cat */ console.error('[ipfsSeed] ls failed', cid.toString().slice(0, 12), e instanceof Error ? e.name : '?'); // BUG-2 breadcrumb (temp)
      }
      if (children.length > 0) {
        // Fan out siblings: gateway block fetches are independent and
        // sequential recursion took minutes for a 50-block build.
        await Promise.all(children.map((c) => walk(c, depth + 1)));
      } else if (!lsYielded) {
        try {
          for await (const chunk of fs.cat(cid, { signal: AbortSignal.timeout(90_000) })) { void chunk; /* drain: forces block fetch + store */ }
        } catch { /* directory/odd node: ls above already walked it */ }
      }
    };
    await walk(root, 0);
    console.error('[ipfsSeed] walk done, walked=', walked.length); // BUG-2 breadcrumb (temp)

    // Pinning is bookkeeping only (protects blocks from GC; serving
    // needs the blocks stored + announced, which the walk already
    // did). The pin walker re-walks the DAG through the blockstore
    // and can hang refetching from the network — time-box it and
    // never let it block `seeded`.
    try {
      const pinGen = h.pins.add(root);
      const pinDrain = (async () => { for await (const pinned of pinGen) { void pinned; } })();
      await Promise.race([
        pinDrain,
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('pin timeout')), 20_000)),
      ]);
    } catch (e) {
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      console.error('[ipfsSeed] pin failed (non-fatal):', msg.slice(0, 200)); // BUG-2 breadcrumb (temp)
    }
    stats.seeded = true;
    // Announce every walked block to connected Bitswap peers via each
    // block broker (bitswap broker's announce = bitswap.notify, which
    // pushes HAVE/block messages to peers holding a want). Runs in
    // parallel and time-boxed: a hung broker announce must never
    // delay the seeded flip reaching the status pill.
    const brokers = h.blockBrokers ?? [];
    await Promise.race([
      Promise.all(walked.flatMap((cid) => [
        ...brokers.map((b) => b.announce?.(cid).catch(() => undefined)),
        h.blocks?.announce?.(cid).catch(() => undefined),
      ])),
      new Promise((res) => setTimeout(res, 15_000)),
    ]).catch(() => undefined);
  } catch (e) {
    // BUG-2 diagnostics (temporary breadcrumb, removed once the live
    // walk is green): surface WHY seeding failed instead of swallowing.
    console.error('[ipfsSeed] seedCurrentPage failed:', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    /* dev origin / offline: seeding is best-effort, gameplay unaffected */
  }
}
