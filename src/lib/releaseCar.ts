import type { CID } from 'multiformats/cid';
import { retryPause, timeoutSignal } from './ipfsSeed';

const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;

/** Give Bitswap a head start, then share a single CDN download across all
 * concurrent block requests. Helia verifies each returned block against its
 * requested CID before storing it. The archive is scoped to this release. */
export function releaseCarBroker(root: string, page: URL, signal: AbortSignal) {
  let archive: ReturnType<typeof load> | undefined;
  let attempts = 0;
  let retryAfter = 0;
  const url = new URL(`./assets/release-${root}.car`, page);
  let preferPeersUntil: number | undefined;
  signal.addEventListener('abort', () => { archive = undefined; }, { once: true });

  async function load() {
    const { CarReader } = await import('@ipld/car');
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, timeoutSignal(20_000)]),
      credentials: 'same-origin',
      redirect: 'error',
    });
    if (!response.ok || response.headers.get('content-type')?.includes('text/html') || !response.body) {
      throw new Error('Release archive unavailable');
    }
    const reader = response.body.getReader();
    async function* boundedBody() {
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          length += value.byteLength;
          if (length > MAX_ARCHIVE_BYTES) throw new Error('Release archive exceeds size limit');
          yield value;
        }
      } finally {
        void reader.cancel().catch(() => undefined);
      }
    }

    const car = await CarReader.fromIterable(boundedBody());
    const roots = await car.getRoots();
    if (roots.length !== 1 || roots[0].toString() !== root) throw new Error('Unexpected release archive root');
    return car;
  }

  return {
    name: 'release-car',
    async retrieve(cid: CID, options?: { signal?: AbortSignal }): Promise<Uint8Array> {
      // Cancel the grace period when Bitswap wins. Allow the shared fetch to
      // finish if it has already started, since subsequent blocks can use it.
      preferPeersUntil ??= Date.now() + 6000;
      await retryPause(preferPeersUntil - Date.now(), () => signal.aborted || !!options?.signal?.aborted);
      signal.throwIfAborted();
      options?.signal?.throwIfAborted();
      if (!archive && attempts < 2 && Date.now() >= retryAfter) {
        attempts += 1;
        archive = load().catch((error: unknown) => {
          archive = undefined;
          retryAfter = Date.now() + 15_000;
          throw error;
        });
      }
      if (!archive) throw new Error('Release archive unavailable');
      const block = await (await archive).get(cid);
      if (!block) throw new Error('Block missing from release archive');
      return block.bytes;
    },
  };
}
