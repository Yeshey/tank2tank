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
 *  Deterministic and free of private upstream APIs. */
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
        return async (blocks: AsyncIterable<{ value?: Uint8Array }>) => {
          const seen: { value?: Uint8Array }[] = [];
          const tapped = (async function* () {
            for await (const b of blocks) { seen.push(b); yield b; }
          })();
          const r = await (orig as (b: unknown) => unknown).call(target, tapped);
          stats.blocksFetched += seen.length;
          stats.bytesFetched += seen.reduce((n, b) => n + (b.value?.byteLength ?? 0), 0);
          return r;
        };
      }
      if (prop === 'get' && typeof orig === 'function') {
        return async (...args: unknown[]) => {
          const r = await (orig as (...a: unknown[]) => unknown).apply(target, args);
          if (stats.seeded && r instanceof Uint8Array) {
            stats.blocksServed += 1;
            stats.bytesServed += r.byteLength;
          }
          return r;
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
 *  same-origin Kubo gateway HTTP broker), pin it, and announce it on
 *  Bitswap so connected peers can fetch game blocks from us.
 *  Fire-and-forget friendly: resolves stats, never throws. */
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
      blocks: { announce?(cid: unknown, options?: unknown): Promise<void> };
    };
    const root = CID.parse(cidStr);
    stats.cid = cidStr;
    const fs = unixfs(h as never);

    const seen = new Set<string>();
    const walk = async (cid: InstanceType<typeof CID>, depth: number): Promise<void> => {
      if (depth > 6 || seen.has(cid.toString())) return;
      seen.add(cid.toString());
      let isDir = false;
      try {
        for await (const entry of fs.ls(cid)) {
          isDir = true;
          await walk(entry.cid, depth + 1);
        }
      } catch { /* not a directory */ }
      if (!isDir) {
        for await (const chunk of fs.cat(cid)) { void chunk; /* drain: forces block fetch + store */ }
      }
    };
    await walk(root, 0);

    for await (const pinned of h.pins.add(root)) { void pinned; /* drain pin generator */ }
    stats.seeded = true;
    await h.blocks.announce?.(root).catch(() => undefined);
  } catch {
    /* dev origin / offline: seeding is best-effort, gameplay unaffected */
  }
}
