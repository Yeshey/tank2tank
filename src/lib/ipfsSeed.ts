// In-browser IPFS seeding (BUG-2, directive P0-2): mounts maintained
// upstream Helia + Bitswap on the SAME js-libp2p node that carries
// gameplay, so a browser that loaded the game from a gateway can
// re-serve its blocks peer-to-peer (Bitswap /ipfs/bitswap/1.2.0) to
// other browsers and skyloft's Kubo — keeping skyloft zero-overload.
//
// Upstream pattern (ipfs/helia, BYO-node since BUG-15): createHeliaLight
// + withHTTP + withBitswap on OUR already-started libp2p node
// (libp2pRouting + components.libp2p), stores in IndexedDB. Serving
// needs only the Bitswap protocol handler registered on the shared
// node; there is no DHT client-side (announce = bitswap.notify to
// connected peers, re-fired on every peer:connect upstream).
import type { Libp2p } from 'libp2p';
import type { CID } from 'multiformats/cid';
import type { releaseCarBroker } from './releaseCar';

export interface IpfsSeedStats {
  cid: string | null;
  seeded: boolean;
  /** CIDs proven stored by the walk (ls/cat succeeded for that node).
   *  BUG-2 live half (QA @7f0201a): `seeded` used to flip only at the
   *  very end of the walk — and unconditionally, even for nodes whose
   *  fetches failed — so at 126s the pill still read `fetching · 0`
   *  and nothing was announced to peers. Now a node counts here the
   *  moment its block(s) actually landed, `seeded` flips as soon as
   *  the root lands, and failed/budget-skipped nodes never count. */
  blocksSeeded: number;
  /** True when the walk stopped early (deadline) with nodes unvisited. */
  walkIncomplete: boolean;
  blocksFetched: number;
  bytesFetched: number;
  /** JOINING DIAGNOSTICS (#29953767): fetched split by SOURCE — blocks
   *  landed via HTTP gateway brokers vs Bitswap peers. Attributed at
   *  the broker `retrieve` edge (installFetchSourceTap), NOT at the
   *  blockstore (which cannot tell sources apart): a block counts
   *  here only when that broker's retrieve RESOLVED (the put is the
   *  same block landing — the two counters move together; a failed
   *  retrieve counts in neither). Honest zeros until a broker
   *  resolves; the HTTP broker is dropped post-walk, so post-walk
   *  fetches read bitswap-only by construction. Display only —
   *  never a gate input. Optional so pre-diag literals keep compiling. */
  blocksFetchedGateway?: number;
  bytesFetchedGateway?: number;
  blocksFetchedBitswap?: number;
  bytesFetchedBitswap?: number;
  blocksServed: number;
  bytesServed: number;
}

/** `DOMException` is absent on Safari <16 (WebKit shipped the
 *  constructor in Safari 16.0; Safari 15.x has AbortController/fetch
 *  but evaluating `DOMException` throws ReferenceError). The built
 *  bundle constructs it UNGUARDED ×3 (hyrulecastle dist audit this run:
 *  two `signal.reason ?? new DOMException(..., 'AbortError')`
 *  already-aborted-signal helpers and one pushable-stream
 *  `e.error || new DOMException('AbortError','AbortError')` abort
 *  path), and the codebase's own `.timeout` shim constructs it
 *  inside a `typeof` guard — so on a pre-16 engine every aborted
 *  dial/verify/fetch helper that falls into those sites throws
 *  `DOMException is not defined` instead of rejecting with the
 *  reason: the same silent class as every shim here. Audit notes:
 *  `instanceof DOMException` ×0 and `extends DOMException` ×0 in the
 *  bundle (safe to install at `start()` — unlike AggregateError,
 *  which module load extends), and every name-sensitive site compares
 *  `.name === 'AbortError'` by STRING (noble sign catch), so an Error
 *  subclass carrying `name` + `code` 20/9 reads identically.
 *  Same shape: feature-detect + install a two-arg-constructor Error
 *  subclass at the one pre-createLibp2p choke point, no-op where
 *  native (every default browser ≥2022).
 *  The `AbortSignal.timeout` static below needs the same treatment
 *  (absent on Safari <16, 15.4–15.x have
 *  `fetch` + `AbortController` but no static helper; shipped Safari 16 /
 *  Chrome 103 / Firefox 100). Calling it unguarded throws synchronously
 *  (`AbortSignal.timeout is not a function`) — in the Bitswap walk that
 *  landed in the per-node `catch`, so ls/cat never ran and `seeded` stayed
 *  false forever on exactly the WebKit-class browsers the
 *  UnsupportedListenAddressesError fix targets; in the dial paths it
 *  killed every bootstrap/upgrade dial before it started. One shared
 *  feature-detected builder: native static when present, else an
 *  `AbortController` aborted by a plain timer with identical semantics.
 *  `netClient.ts` imports this too (it imports ipfsSeed, not the reverse) —
 *  the feature-detect lives in exactly one place. Pure global read. */
export function abortSignalTimeoutAvailable(): boolean {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
}

/** `AbortSignal.prototype.throwIfAborted` is absent on Safari <17.4
 *  (shipped Chrome 116 / Firefox 124 / Safari 17.4 — same era as `.any`).
 *  The shipped bundle calls it 135× (verified in dist: peer-store,
 *  connection-manager dial paths, gossipsub sig verify, DCUtR) — on an
 *  older WebKit every such call throws `signal.throwIfAborted is not a
 *  function` inside async dial/verify paths and dies the same silent
 *  never-online death `.timeout` (#29953693) fixed. Same shape: install
 *  the missing prototype method (throw `this.reason` when aborted,
 *  no-op otherwise) at the one pre-createLibp2p choke point. Pure-ish
 *  (reads/extends globals only); no-op where native. */
/** `AbortSignal.prototype.reason` is absent before Safari 17.2
 *  (Chrome 116 / Firefox 124 / Safari 17.2 — the same era as
 *  `.throwIfAborted`, but THIS member is a GETTER, not a method, so
 *  no earlier sweep's `X.method(` token audit ever matched it). The
 *  shipped bundle reads it ×8 via a `function r(s){return s.reason}`
 *  helper in every abort-aware upstream leg (`signal.aborted ?
 *  Promise.reject(signal.reason) : race(...)` in blockstore/datastore
 *  I/O, Bitswap want-lists, Kademlia find-peers, SecureChannel noise
 *  handshake, DCUtR upgrade) — on a <17.2 engine an already-aborted
 *  signal rejects with `undefined` instead of its AbortError/reason,
 *  corrupting every abort path the same silent way. A getter alone
 *  cannot recover a CUSTOM reason (the engine's internal slot was
 *  set by `AbortController.abort(reason)` before any JS ran), so the
 *  installer also wraps `AbortController.prototype.abort` (writable+
 *  configurable on every engine) to record the reason in a WeakMap
 *  keyed by the signal, faithfully mirroring spec: `abort()` /
 *  `abort(undefined)` → default AbortError DOMException ('This
 *  operation was aborted'), explicit `null`/value → preserved
 *  verbatim, second abort call is a no-op (already aborted), live
 *  signal reads `undefined`. `AbortSignal.timeout`/`AbortSignal.any`
 *  signals abort through an internal controller we cannot wrap, so
 *  their reason falls back to a fresh AbortError (name-correct; the
 *  engine without `reason` predates those statics anyway, and our
 *  `.timeout` shim's TimeoutError is recorded because it aborts via
 *  a wrapped controller). The bundle never calls `AbortSignal.abort(`
 *  (0 hits), so no static wrapper is needed; if the native getter
 *  exists we touch NOTHING (strict no-op, identity preserved).
 *  Installed at the one pre-createLibp2p choke point. */
export function abortSignalReasonAvailable(): boolean {
  if (typeof AbortSignal === 'undefined') return false;
  try {
    const desc = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'reason');
    return !!desc && typeof desc.get === 'function';
  } catch { return false; }
}

export function installAbortSignalReasonShim(): boolean {
  if (typeof AbortSignal === 'undefined' || typeof AbortController === 'undefined') return false;
  if (abortSignalReasonAvailable()) return true;
  const abortProto = AbortController.prototype as { abort?: unknown };
  const origAbort = abortProto.abort;
  if (typeof origAbort !== 'function') return false;
  // Idempotent: a previous install already patched this prototype.
  if ((origAbort as { __t2tReasonPatched?: boolean }).__t2tReasonPatched) return abortSignalReasonAvailable();
  try {
    const reasons = new WeakMap<object, unknown>();
    const defaultReason = (): unknown => {
      try { return typeof DOMException !== 'undefined' ? new DOMException('This operation was aborted', 'AbortError') : new Error('This operation was aborted'); }
      catch { return new Error('This operation was aborted'); }
    };
    const patched = function abort(this: AbortController, reason?: unknown): void {
      try {
        const sig = (this as AbortController).signal;
        if (sig && !sig.aborted && !reasons.has(sig)) {
          reasons.set(sig, arguments.length === 0 || reason === undefined ? defaultReason() : reason);
        }
      } catch { /* signal access must never block the abort itself */ }
      (origAbort as (this: AbortController, r?: unknown) => void).call(this, reason);
    } as AbortController['abort'] & { __t2tReasonPatched?: boolean };
    patched.__t2tReasonPatched = true;
    Object.defineProperty(AbortSignal.prototype, 'reason', {
      configurable: true,
      enumerable: false,
      get(this: AbortSignal): unknown {
        if (!(this instanceof AbortSignal)) throw new TypeError('Illegal invocation');
        if (!this.aborted) return undefined;
        if (reasons.has(this)) return reasons.get(this);
        return defaultReason();
      },
    });
    Object.defineProperty(AbortController.prototype, 'abort', { value: patched, configurable: true, writable: true });
    return abortSignalReasonAvailable();
  } catch {
    return false;
  }
}

export function abortSignalThrowIfAbortedAvailable(): boolean {
  return typeof AbortSignal !== 'undefined'
    && typeof (AbortSignal.prototype as { throwIfAborted?: unknown }).throwIfAborted === 'function';
}

export function installAbortSignalThrowIfAbortedShim(): boolean {
  if (typeof AbortSignal === 'undefined') return false;
  if (abortSignalThrowIfAbortedAvailable()) return true;
  try {
    const shim = function throwIfAborted(this: AbortSignal): void {
      if (this.aborted) throw this.reason;
    };
    Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', { value: shim, configurable: true, writable: true });
    return abortSignalThrowIfAbortedAvailable();
  } catch {
    return false;
  }
}

/** `Promise.withResolvers` is absent before Safari 17.4 (shipped
 *  Chrome 119 / Firefox 121 / Safari 17.4). The shipped bundle calls it
 *  18× (verified in dist: circuit-relay reservation listener waiters,
 *  DCUtR handshake, gossipsub) — a missing static throws synchronously
 *  in those async setup paths (`Promise.withResolvers is not a
 *  function`) and the relay reservation / upgrade waiter never
 *  settles: same silent class as `.timeout`. Same shape: install a
 *  closure-capturing equivalent `{promise, resolve, reject}` at the one
 *  pre-createLibp2p choke point. No-op where native. */
export function promiseWithResolversAvailable(): boolean {
  return typeof Promise !== 'undefined'
    && typeof (Promise as { withResolvers?: unknown }).withResolvers === 'function';
}

export function installPromiseWithResolversShim(): boolean {
  if (typeof Promise === 'undefined') return false;
  if (promiseWithResolversAvailable()) return true;
  try {
    const shim = <T,>(): { promise: Promise<T>; resolve: (value: T | PromiseLike<T>) => void; reject: (reason?: unknown) => void } => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    Object.defineProperty(Promise, 'withResolvers', { value: shim, configurable: true, writable: true });
    return promiseWithResolversAvailable();
  } catch {
    return false;
  }
}

/** `AggregateError` is absent before Safari 14 (shipped Chrome 85 /
 *  Firefox 79 / Safari 14 — caniuse/MDN). The built bundle needs the
 *  GLOBAL itself, not just as Promise.any's rejection class: it
 *  EXTENDS it at module load (`class GetFailedError extends
 *  AggregateError`, `class LoadBlockFailedError extends
 *  AggregateError` in the ipfs-http clients + `class
 *  DNSQueryFailedError extends AggregateError` in vendor-libp2p —
 *  verified in dist at HEAD `fb9bf25`), constructs it unguarded ×2
 *  (`new AggregateError(errors, '…fetch raw block…')`, `new
 *  AggregateError(h, 'All multiaddr dials failed')`), and reads it
 *  via `instanceof AggregateError` ×2. On a pre-14 WebKit the bare
 *  identifier throws `ReferenceError: Can't find variable:
 *  AggregateError` while the vendor-libp2p module graph EVALUATES —
 *  before any start()-time shim can run — so the app never paints
 *  at all on that surface. TWO install points therefore exist: the
 *  classic inline script in `index.html` (runs before the module
 *  graph, #29953711) and the pre-createLibp2p choke point in
 *  `installAbortSignalTimeoutShim` (covers any path that reached
 *  start() — e.g. a future lazy chunk). Semantics mirror the spec
 *  (probed on Node 24, #29953711): the ctor iterates `errors` (a
 *  string spreads chars; a non-iterable THROWS TypeError — incl.
 *  the no-arg call), `message` defaults to `''`, options.cause
 *  installs an own `cause` only when present, `errors` is an own
 *  non-enumerable writable+configurable prop, `prototype.name` is
 *  `'AggregateError'`, the ctor's proto is `Error` and its
 *  `length` is 2 (padded on the installed fn — the declared 3rd `options` param would report 3). No-op where native (every default browser today). */
export function aggregateErrorAvailable(): boolean {
  return typeof (globalThis as { AggregateError?: unknown }).AggregateError === 'function';
}

export function installAggregateErrorShim(): boolean {
  if (aggregateErrorAvailable()) return true;
  try {
    const shim = function AggregateErrorShim(this: unknown, errors: Iterable<unknown>, message?: string, options?: { cause?: unknown }): Error & { errors: unknown[] } {
      if (errors === null || errors === undefined || typeof (errors as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function') {
        throw new TypeError('AggregateError: errors is not iterable');
      }
      const self = this instanceof AggregateErrorShim ? this : Object.create(AggregateErrorShim.prototype);
      // NOTE: `Error.call(self, message)` does NOT initialise
      // `self` (native Error ignores non-new calls) — probed
      // #29953711. Install the message explicitly, non-enumerable
      // like native ('' when omitted/undefined).
      Object.defineProperty(self, 'message', { value: message === undefined ? '' : String(message), writable: true, enumerable: false, configurable: true });
      Object.defineProperty(self, 'errors', { value: [...errors], writable: true, enumerable: false, configurable: true });
      if (options !== null && options !== undefined && 'cause' in Object(options)) {
        Object.defineProperty(self, 'cause', { value: (options as { cause?: unknown }).cause, writable: true, enumerable: false, configurable: true });
      }
      return self as Error & { errors: unknown[] };
    } as unknown as new (errors: Iterable<unknown>, message?: string, options?: { cause?: unknown }) => Error & { errors: unknown[] };
    // Native ctor length is 2 (errors, message); the declared
    // `options` param would report 3 — pad to the spec value
    // (configurable on functions). Probed Node 24 #29953711.
    Object.defineProperty(shim, 'length', { value: 2, configurable: true });
    // Native shape (probed Node 24): ctor proto is Error, prototype
    // descends from Error.prototype with a writable `name`.
    Object.setPrototypeOf(shim, Error);
    const proto = Object.create(Error.prototype) as { name?: string };
    Object.defineProperty(proto, 'name', { value: 'AggregateError', writable: true, enumerable: false, configurable: true });
    Object.defineProperty(proto, 'constructor', { value: shim, writable: true, enumerable: false, configurable: true });
    Object.defineProperty(shim, 'prototype', { value: proto, writable: false, enumerable: false, configurable: false });
    Object.defineProperty(globalThis, 'AggregateError', { value: shim, configurable: true, writable: true });
    return aggregateErrorAvailable();
  } catch {
    return false;
  }
}

/** `Promise.any` is absent before Safari 14 (shipped Chrome 85 /
 *  Firefox 79 / Safari 14 — caniuse/MDN). The built bundle calls it
 *  ×4 unconditionally (verified in dist: Helia fallback-router
 *  `Promise.any(routers.map(r => r.get(...)))` on the Bitswap fetch
 *  path, two `ipfs-http`-channel `Promise.any([finAck, ...])` races).
 *  `AggregateError` (×10, same Safari-14 gap) is its rejection class:
 *  both must exist for the fetchers to settle. On a Safari <14
 *  browser (below the <16 surface floor the E2E exercises) each call
 *  throws `Promise.any is not a function` inside the router/channel
 *  paths — the same silent class `.timeout` fixed. Same shape:
 *  feature-detect + install at the one pre-createLibp2p choke point,
 *  no-op where native. Semantics mirror the spec (first fulfilment
 *  wins; all-reject → AggregateError carrying every reason in input
 *  order; empty iterable → AggregateError immediately). */
export function promiseAnyAvailable(): boolean {
  return typeof Promise !== 'undefined'
    && typeof (Promise as { any?: unknown }).any === 'function'
    && typeof (globalThis as { AggregateError?: unknown }).AggregateError === 'function';
}

export function installPromiseAnyShim(): boolean {
  if (typeof Promise === 'undefined') return false;
  if (promiseAnyAvailable()) return true;
  // #29953711: the rejection class itself is now the standalone
  // spec-faithful `installAggregateErrorShim` below (the old inline
  // class defaulted its message to 'All promises were rejected',
  // which leaked into every direct `new AggregateError(h, msg)` the
  // bundle throws once the class global exists).
  if (!installAggregateErrorShim()) return false;
  try {
    if (typeof (Promise as { any?: unknown }).any !== 'function') {
      const Agg = (globalThis as unknown as { AggregateError: new (errors: unknown[], message?: string) => Error }).AggregateError;
      const shim = <T,>(iterable: Iterable<T | PromiseLike<T>>): Promise<T> => new Promise<T>((resolve, reject) => {
        const items = Array.from(iterable);
        if (items.length === 0) { reject(new Agg([])); return; }
        const reasons: unknown[] = new Array(items.length);
        let remaining = items.length;
        items.forEach((item, i) => {
          Promise.resolve(item).then(resolve, (reason) => {
            reasons[i] = reason;
            remaining -= 1;
            if (remaining === 0) reject(new Agg(reasons));
          });
        });
      });
      Object.defineProperty(Promise, 'any', { value: shim, configurable: true, writable: true });
    }
    return promiseAnyAvailable();
  } catch {
    return false;
  }
}

/** `queueMicrotask` is absent before Safari 12.1 (shipped Safari 12.1 /
 *  Chrome 71 / Firefox 69). The built bundle calls it 16× BARE
 *  (verified in dist at HEAD `64e1d23`: stream-muxer send-window/
 *  early-channel drains, circuit-relay + address-manager `close`/
 *  `listening` emits, gossipsub delivery — only ONE site feature-
 *  detects it, the other 15 call the bare global). On a pre-12.1
 *  WebKit each call throws `queueMicrotask is not defined` inside
 *  async muxer/relay paths — the same silent never-online class
 *  `.timeout` (#29953693) fixed. Same shape: feature-detect + install
 *  `Promise.resolve().then(cb)` at the one pre-createLibp2p choke
 *  point. Semantics mirror the spec surface the bundle uses: the
 *  callback runs on the microtask queue (never synchronously),
 *  receives no arguments, and a throwing callback surfaces as an
 *  unhandled rejection on the internal promise (native errors there
 *  too). No-op where native (every default browser today). */
export function queueMicrotaskAvailable(): boolean {
  return typeof (globalThis as { queueMicrotask?: unknown }).queueMicrotask === 'function';
}

export function installQueueMicrotaskShim(): boolean {
  if (queueMicrotaskAvailable()) return true;
  try {
    const shim = (callback: () => void): void => {
      void Promise.resolve().then(() => { callback(); });
    };
    Object.defineProperty(globalThis, 'queueMicrotask', { value: shim, configurable: true, writable: true });
    return queueMicrotaskAvailable();
  } catch {
    return false;
  }
}

/** `Promise.allSettled` is absent before Safari 13.0 (shipped Safari
 *  13.0 / Chrome 76 / Firefox 71). The built bundle calls it ×2
 *  UNGUARDED (verified in dist at HEAD `64e1d23`: a bootstrap-dial
 *  fan-out `Promise.allSettled(K.map(async …dial…))` and a
 *  second all-settled drain — neither feature-detected). On a
 *  pre-13 WebKit each call throws `Promise.allSettled is not a
 *  function` synchronously inside the dial path — the bootstrap
 *  fan-out dies before any dial settles and the peer never comes
 *  online, the same silent class as `Promise.any` (#29953702,
 *  which shimmed its sibling on the same Safari-14 audit but
 *  missed this one). Same shape: feature-detect + install at the
 *  one pre-createLibp2p choke point. Semantics mirror the spec
 *  (verified Node 24): result array preserves INPUT order
 *  regardless of settle order; each entry is
 *  `{status:'fulfilled',value}` / `{status:'rejected',reason}`;
 *  empty iterable → `[]`; a non-iterable argument REJECTS the
 *  returned promise with TypeError (it does not throw synchronously
 *  — probed: `Promise.allSettled(null)` returns a rejected promise).
 *  No-op where native (every default browser ≥2020). */
export function promiseAllSettledAvailable(): boolean {
  return typeof Promise !== 'undefined'
    && typeof (Promise as { allSettled?: unknown }).allSettled === 'function';
}

export function installPromiseAllSettledShim(): boolean {
  if (typeof Promise === 'undefined') return false;
  if (promiseAllSettledAvailable()) return true;
  try {
    const shim = <T,>(iterable: Iterable<T | PromiseLike<T>>): Promise<Array<{ status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown }>> => new Promise((resolve, reject) => {
      let items: Array<T | PromiseLike<T>>;
      // #29953710 spec probe (Node 24): native allSettled REJECTS on
      // ANY non-iterable (1/true/{}/null/undefined all TypeError) —
      // Array.from would silently coerce 1/true/{} to [], so validate
      // iterability explicitly before collecting.
      try {
        if (iterable === null || iterable === undefined || typeof (iterable as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function') throw new TypeError('Promise.allSettled: argument is not iterable');
        items = Array.from(iterable);
      } catch (e) { reject(e); return; }
      if (items.length === 0) { resolve([]); return; }
      const out: Array<{ status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown }> = new Array(items.length);
      let remaining = items.length;
      const done = (): void => { remaining -= 1; if (remaining === 0) resolve(out); };
      items.forEach((item, i) => {
        Promise.resolve(item).then(
          (value) => { out[i] = { status: 'fulfilled', value: value as T }; done(); },
          (reason) => { out[i] = { status: 'rejected', reason }; done(); },
        );
      });
    });
    Object.defineProperty(Promise, 'allSettled', { value: shim, configurable: true, writable: true });
    return promiseAllSettledAvailable();
  } catch {
    return false;
  }
}

/** `Object.fromEntries` is absent before Safari 12.1 (shipped Safari
 *  12.1 / Chrome 73 / Firefox 63). The built bundle calls it ×2
 *  UNGUARDED (verified in dist at HEAD `64e1d23`: a React-effect
 *  settings sync `Object.fromEntries(Object.entries(T).filter(…))`
 *  and gossipsub `dumpPeerScoreStats` building a stats object from
 *  `Array.from(this.peerStats.entries())` — neither feature-
 *  detected). On a pre-12.1 WebKit each call throws
 *  `Object.fromEntries is not a function` inside the effect/subsync
 *  paths — same silent class. Same shape: feature-detect + install
 *  at the one pre-createLibp2p choke point. Semantics mirror the
 *  spec (verified Node 24): iterate the argument, each entry is
 *  destructured `[key, value]` (short pair → `undefined` value;
 *  null/undefined entry → TypeError; null/undefined argument →
 *  TypeError), keys are `ToPropertyKey`'d (so `__proto__` becomes
 *  an OWN data property, never a prototype mutation — plain
 *  assignment would violate this), later duplicates win. No-op
 *  where native (every default browser today). */
export function objectFromEntriesAvailable(): boolean {
  return typeof Object !== 'undefined'
    && typeof (Object as { fromEntries?: unknown }).fromEntries === 'function';
}

export function installObjectFromEntriesShim(): boolean {
  if (typeof Object === 'undefined') return false;
  if (objectFromEntriesAvailable()) return true;
  try {
    const shim = (entries: Iterable<readonly [PropertyKey, unknown]>): Record<PropertyKey, unknown> => {
      if (entries === null || entries === undefined || typeof (entries as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== 'function') {
        throw new TypeError('Object.fromEntries: argument is not iterable');
      }
      const obj: Record<PropertyKey, unknown> = {};
      for (const entry of entries) {
        if (entry === null || entry === undefined) throw new TypeError('Object.fromEntries: entry is null or undefined');
        const [key, value] = entry as readonly [PropertyKey, unknown];
        Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
      }
      return obj;
    };
    Object.defineProperty(Object, 'fromEntries', { value: shim, configurable: true, writable: true });
    return objectFromEntriesAvailable();
  } catch {
    return false;
  }
}

/** `BroadcastChannel` is absent on Safari <15.4 (shipped Safari 15.4 /
 *  Chrome 54 / Firefox 38; per MDN the constructor landed in Safari
 *  15.4). The built bundle constructs it UNGUARDED ×2 (verified in
 *  dist: @libp2p/peer-store `KeyedPromisifyLock` — `new BroadcastChannel(Cx)`
 *  in the leader constructor AND the `!!globalThis.document` branch of
 *  its factory, neither feature-detected). Helia mounts a peer-store
 *  on the shared node at every boot, and the leader leg also serves
 *  Node/worker contexts (`singleProcess`); on Safari <15.4 each
 *  construction throws `BroadcastChannel is not defined` inside the
 *  lock init — the same silent never-online class. Same shape:
 *  feature-detect + install a same-realm in-memory channel at the one
 *  pre-createLibp2p choke point, no-op where native. Semantics mirror
 *  the spec surface the bundle uses: same-name channels in this realm
 *  deliver `message` events (async, never to the sender), `postMessage`,
 *  `close()` (idempotent; post after close is a no-op), `onmessage`,
 *  and `add/removeEventListener('message'|'messageerror', …)`.
 *  Cross-tab delivery is NOT replicated (a pre-15.4 engine has no
 *  native channel to talk to anyway — peers in other tabs on the same
 *  ancient engine share via the libp2p node, not the lock); the lock's
 *  own timeouts still bound contention. */
export function domExceptionAvailable(): boolean {
  return typeof (globalThis as { DOMException?: unknown }).DOMException === 'function';
}

export function installDomExceptionShim(): boolean {
  if (domExceptionAvailable()) return true;
  try {
    const codes: Record<string, number> = {
      IndexSizeError: 1, DOMStringSizeError: 2, HierarchyRequestError: 3, WrongDocumentError: 4,
      InvalidCharacterError: 5, NoDataAllowedError: 6, NoModificationAllowedError: 7,
      NotFoundError: 8, NotSupportedError: 9, InUseAttributeError: 10, InvalidStateError: 11,
      SyntaxError: 12, InvalidModificationError: 13, NamespaceError: 14, InvalidAccessError: 15,
      ValidationError: 16, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19,
      AbortError: 20, URLMismatchError: 21, QuotaExceededError: 22, TimeoutError: 23,
      InvalidNodeTypeError: 24, DataCloneError: 25,
    };
    const ShimDomException = class ShimDomExceptionImpl extends Error {
      code: number;
      constructor(message = '', name = 'Error') {
        super(message);
        this.name = name;
        this.code = codes[name] ?? 0;
      }
    };
    Object.defineProperty(globalThis, 'DOMException', { value: ShimDomException, configurable: true, writable: true });
    return domExceptionAvailable();
  } catch {
    return false;
  }
}

/** `String.prototype.replaceAll` is absent on Safari <13.1 (shipped
 *  Safari 13.1 / Chrome 85 / Firefox 77). The built bundle calls it
 *  ×5 UNGUARDED (verified in dist: a PEM key importer stripping
 *  header lines/newlines ×4, lazy-loaded with the light Helia
 *  chunk, and `@libp2p/webrtc` noise `deriveKey` stripping ':'
 *  from the fingerprint string ×1 — that last site runs on EVERY
 *  DCUtR upgrade attempt, so a pre-13.1 engine throws
 *  `x.replaceAll is not a function` inside the upgrade path while
 *  gameplay itself (WSS gossip) still works). Same shape as every
 *  shim here: feature-detect + install at the one pre-createLibp2p
 *  choke point, no-op where native (every default browser today).
 *  Semantics mirror the spec surface the bundle uses (plain-string
 *  pattern + string replacement): all non-overlapping occurrences,
 *  empty pattern inserts at both ends + between every code unit,
 *  `$$` collapses to `$` in the replacement (a literal `$` from a
 *  fingerprint can never be followed by `$`, but PEM bodies can
 *  contain `$&`-shaped bytes — spec substitution applies). A
 *  RegExp pattern is accepted via the generic split/join through
 *  `String.prototype.replace` semantics approximated with a global
 *  clone; the bundle never passes one. */
export function stringReplaceAllAvailable(): boolean {
  return typeof String !== 'undefined'
    && typeof (String.prototype as { replaceAll?: unknown }).replaceAll === 'function';
}

export function installStringReplaceAllShim(): boolean {
  if (typeof String === 'undefined') return false;
  if (stringReplaceAllAvailable()) return true;
  try {
    const shim = function replaceAll(
      this: unknown,
      pattern: string | RegExp,
      replacement: string | ((...args: never[]) => string),
    ): string {
      const str = String(this);
      if (pattern instanceof RegExp) {
        if (!pattern.global) throw new TypeError('String.prototype.replaceAll called with a non-global RegExp argument');
        return str.replace(pattern, replacement as never);
      }
      const pat = String(pattern);
      // #29953705: spec GetSubstitution for a STRING pattern (no
      // capture groups): `$$`->`$`, `$&`->the matched substring,
      // `$`` ->str[0..matchStart], `$'` ->str[matchEnd..]; `$n`/`$<`
      // stay literal (no groups). The first cut only collapsed
      // `$$`, so `$&`/`$``/`$'` replacements came out verbatim
      // (native-equivalence matrix in ipfsSeed.test.ts now pins all
      // four). Applied per occurrence below (never via split/join,
      // which cannot know each match's offset).
      const substitute = (template: string, matchStart: number): string => {
        let out = '';
        for (let i = 0; i < template.length; i += 1) {
          const ch = template[i];
          if (ch !== '$' || i + 1 >= template.length) { out += ch; continue; }
          const next = template[i + 1];
          if (next === '$') { out += '$'; i += 1; }
          else if (next === '&') { out += pat; i += 1; }
          else if (next === '`') { out += str.slice(0, matchStart); i += 1; }
          else if (next === "'") { out += str.slice(matchStart + pat.length); i += 1; }
          else { out += ch; }
        }
        return out;
      };
      if (typeof replacement === 'function') {
        const fn = replacement as (m: string, o: number, s: string) => string;
        let out = '';
        let i = 0;
        for (;;) {
          const at = pat === '' ? i : str.indexOf(pat, i); // empty pattern: match at every offset 0..length
          if (at < 0 || at > str.length) { out += str.slice(i); break; }
          out += str.slice(i, at) + fn(pat, at, str);
          i = at + pat.length;
          if (pat === '') { if (at >= str.length) break; out += str[at]; i = at + 1; }
        }
        return out;
      }
      const rep = String(replacement);
      if (pat === '') return substitute(rep, 0) + str.split('').map((_, k) => str[k] + substitute(rep, k + 1)).join('');
      let out = '';
      let i = 0;
      for (;;) {
        const at = str.indexOf(pat, i);
        if (at < 0) { out += str.slice(i); break; }
        out += str.slice(i, at) + substitute(rep, at);
        i = at + pat.length;
      }
      return out;
    };
    Object.defineProperty(String.prototype, 'replaceAll', { value: shim, configurable: true, writable: true });
    return stringReplaceAllAvailable();
  } catch {
    return false;
  }
}

export function broadcastChannelAvailable(): boolean {
  return typeof (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel === 'function';
}

export function installBroadcastChannelShim(): boolean {
  if (broadcastChannelAvailable()) return true;
  try {
    type BcListener = (ev: { type: string; data: unknown }) => void;
    const channels = new Map<string, Set<ShimBroadcastChannel>>();
    class ShimBroadcastChannel {
      name: string;
      onmessage: BcListener | null = null;
      onmessageerror: BcListener | null = null;
      #listeners = new Map<string, Set<BcListener>>();
      #closed = false;
      constructor(name: string) {
        this.name = String(name);
        let set = channels.get(this.name);
        if (!set) { set = new Set(); channels.set(this.name, set); }
        set.add(this);
      }
      postMessage(message: unknown): void {
        if (this.#closed) return;
        const peers = channels.get(this.name);
        if (!peers) return;
        for (const peer of [...peers]) {
          if (peer === this || peer.#closed) continue;
          const ev = { type: 'message', data: message };
          queueMicrotask(() => {
            if (peer.#closed) return;
            peer.onmessage?.(ev);
            for (const fn of [...(peer.#listeners.get('message') ?? [])]) fn(ev);
          });
        }
      }
      close(): void {
        if (this.#closed) return;
        this.#closed = true;
        channels.get(this.name)?.delete(this);
      }
      addEventListener(type: string, fn: BcListener): void {
        let set = this.#listeners.get(type);
        if (!set) { set = new Set(); this.#listeners.set(type, set); }
        set.add(fn);
      }
      removeEventListener(type: string, fn: BcListener): void {
        this.#listeners.get(type)?.delete(fn);
      }
    }
    Object.defineProperty(globalThis, 'BroadcastChannel', { value: ShimBroadcastChannel, configurable: true, writable: true });
    return broadcastChannelAvailable();
  } catch {
    return false;
  }
}

/**
 * #29953693 (Safari-chain completion): on a no-static browser our own
 * sites ride `timeoutSignal`, but UPSTREAM libp2p calls
 * `AbortSignal.timeout(...)` internally too (dial-queue per-address
 * budgets, upgrader inbound timeout, connection-manager,
 * circuit-relay discovery, autonat — verified in installed
 * sources). Those throws land in async dial paths and die silently:
 * node starts (`dialOnly=no`, zero console errors) yet bootstrap
 * dials never complete and the peer never comes `online` —
 * live-proven by the Safari<16-surface E2E (`AbortSignal.timeout`
 * deleted: CONNECTING forever, ERRS empty). Fix = install the
 * MISSING static ourselves before `createLibp2p` (a capability shim,
 * not a protocol change): when absent, define `AbortSignal.timeout`
 * as `AbortController` + plain timer with identical semantics
 * (abort reason is a `TimeoutError` DOMException when available).
 * No-op when the native static exists (every default browser
 * ≥2022) — zero flags, zero behaviour change there. Idempotent;
 * returns whether the static is available afterwards. Pure-ish
 * (reads globals only) + unit-tested with the static deleted.
 */
/** `AbortSignal.any` is absent before Safari 17.4 (shipped Chrome 116 /
 *  Firefox 124 / Safari 17.4; per MDN the static landed in Safari 17.4).
 *  Upstream bundles the maintained `any-signal` polyfill (verified in
 *  installed sources: `any-signal/dist/src/index.js` is itself just the
 *  AbortController+listener merge below), and libp2p's dial-queue /
 *  upgrader merge per-address `AbortSignal.timeout` signals with outer
 *  dial signals — but any libp2p/Helia minor that switches to the NATIVE
 *  `AbortSignal.any` would throw `AbortSignal.any is not a function` on
 *  Safari ≤17.3 in exactly the same silent-async-dial way the `.timeout`
 *  shim (#29953693) fixed. Same capability-shim shape: install the
 *  missing static = AbortController + abort listeners (reason propagated
 *  from the first aborted input), no-op where native. Pure globals read. */
export function abortSignalAnyAvailable(): boolean {
  return typeof AbortSignal !== 'undefined' && typeof (AbortSignal as { any?: unknown }).any === 'function';
}

export function installAbortSignalAnyShim(): boolean {
  if (typeof AbortSignal === 'undefined') return false;
  if (abortSignalAnyAvailable()) return true;
  try {
    const shim = (signals: Iterable<AbortSignal>): AbortSignal => {
      if (signals == null || typeof signals[Symbol.iterator] !== 'function') {
        throw new TypeError('AbortSignal.any: argument is not iterable');
      }
      const controller = new AbortController();
      const list: AbortSignal[] = [];
      // #29953705: native `AbortSignal.any` throws TypeError on a
      // non-AbortSignal member (verified Node 24: `[null]` / `[1]`
      // / null arg all TypeError). The old shim silently SKIPPED
      // non-signal members, so a buggy caller got a live merged
      // signal where native would have thrown synchronously —
      // validate like the spec instead of masking caller bugs.
      let idx = 0;
      for (const s of signals) {
        if (!(s instanceof AbortSignal)) throw new TypeError(`AbortSignal.any: signals[${idx}] is not of type AbortSignal.`);
        list.push(s);
        idx += 1;
      }
      const onAbort = (): void => {
        if (controller.signal.aborted) return;
        const aborted = list.find((s) => s.aborted);
        try { controller.abort(aborted?.reason); } catch { controller.abort(); }
        for (const s of list) { try { s.removeEventListener?.('abort', onAbort); } catch { /* best-effort detach */ } }
      };
      for (const s of list) {
        if (s.aborted) { onAbort(); break; }
        try { s.addEventListener?.('abort', onAbort, { once: true }); } catch { /* a signal without listeners can never fire the merge */ }
      }
      return controller.signal;
    };
    Object.defineProperty(AbortSignal, 'any', { value: shim, configurable: true, writable: true });
    return abortSignalAnyAvailable();
  } catch {
    return false;
  }
}

/** Array.prototype.findLast/findLastIndex/toSorted — all absent before
 *  Safari 16 (findLast shipped Safari 15.4 in fact, toSorted 16 — but a
 *  browser old enough to lack `.timeout` (Safari <16) that ALSO lacks
 *  them is exactly 15.4–15.x; and #29953697 wrongly claimed these were
 *  natively-present on the <16 surface). The bundle calls findLast ×11
 *  (verified in dist: @multiformats/multiaddr getComponents().findLast
 *  on EVERY bootstrap/peer parse) and toSorted ×1 (Helia fallback-router
 *  shuffle in findProviders — the Bitswap fetch path). On such a
 *  browser each call throws `x.findLast is not a function` inside the
 *  multiaddr parse / router paths — the same silent class. Semantics:
 *  findLast = reverse linear scan with (value,index,array) + thisArg;
 *  findLastIndex likewise returns the index (-1 when absent); toSorted
 *  = copy-then-sort (spec-stable default comparator [String(a)<String(b)
 *  ? -1 : String(a)>String(b) ? 1 : 0], holes preserved). Installed at
 *  the one pre-createLibp2p choke point, each independently detected,
 *  no-op where native. Pure globals read. */
/** Every TypedArray prototype present in this realm (by global name —
 *  `Float16Array` may be absent on older engines). All twelve share
 *  ONE intrinsic prototype (`%TypedArray%.prototype`, reached via
 *  `Object.getPrototypeOf(Uint8Array.prototype)`) where the ES2023 /
 *  findLast / at methods natively live, so one definition per method
 *  covers every concrete type. #29953707 (see
 *  `installTypedArrayMethodsShim`). */
function typedArrayProtos(): { name: string; proto: object }[] {
  const g = globalThis as Record<string, unknown>;
  const names = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'];
  const out: { name: string; proto: object }[] = [];
  for (const name of names) {
    const ctor = g[name] as ({ prototype?: object } & (new (...args: never[]) => unknown)) | undefined;
    if (ctor && typeof ctor === 'function' && ctor.prototype && typeof ctor.prototype === 'object') out.push({ name, proto: ctor.prototype });
  }
  return out;
}

/** Does this TypedArray prototype chain carry `methods`? (Inherited
 *  from `%TypedArray%.prototype` counts — that is where natives live.) */
function typedArrayCarrierHas(proto: object, methods: readonly string[]): boolean {
  const p = proto as Record<string, unknown>;
  return methods.every((m) => typeof p[m] === 'function');
}

export function arrayFindLastAvailable(): boolean {
  return typeof Array !== 'undefined'
    && typeof (Array.prototype as { findLast?: unknown }).findLast === 'function'
    && typeof (Array.prototype as { findLastIndex?: unknown }).findLastIndex === 'function'
    && typedArrayProtos().every(({ proto }) => typedArrayCarrierHas(proto, ['findLast', 'findLastIndex']));
}

export function installArrayFindLastShim(): boolean {
  if (typeof Array === 'undefined') return false;
  if (arrayFindLastAvailable()) return true;
  try {
    const proto = Array.prototype as unknown as Record<string, unknown>;
    if (typeof proto.findLast !== 'function') {
      Object.defineProperty(Array.prototype, 'findLast', {
        value: function findLast<T>(this: readonly T[], predicate: (value: T, index: number, obj: readonly T[]) => unknown, thisArg?: unknown): T | undefined {
          for (let i = this.length - 1; i >= 0; i -= 1) {
            if (i in this && predicate.call(thisArg, this[i], i, this)) return this[i];
          }
          return undefined;
        }, configurable: true, writable: true,
      });
    }
    if (typeof proto.findLastIndex !== 'function') {
      Object.defineProperty(Array.prototype, 'findLastIndex', {
        value: function findLastIndex<T>(this: readonly T[], predicate: (value: T, index: number, obj: readonly T[]) => unknown, thisArg?: unknown): number {
          for (let i = this.length - 1; i >= 0; i -= 1) {
            if (i in this && predicate.call(thisArg, this[i], i, this)) return i;
          }
          return -1;
        }, configurable: true, writable: true,
      });
    }
    return arrayFindLastAvailable();
  } catch {
    return false;
  }
}

export function arrayToSortedAvailable(): boolean {
  return typeof Array !== 'undefined'
    && typeof (Array.prototype as { toSorted?: unknown }).toSorted === 'function'
    && typedArrayProtos().every(({ proto }) => typedArrayCarrierHas(proto, ['toSorted']));
}

export function installArrayToSortedShim(): boolean {
  if (typeof Array === 'undefined') return false;
  if (arrayToSortedAvailable()) return true;
  try {
    Object.defineProperty(Array.prototype, 'toSorted', {
      value: function toSorted<T>(this: readonly T[], compareFn?: (a: T, b: T) => number): T[] {
        // #29953706 spec-fidelity: native toSorted partitions HOLES
        // from values — the comparator only ever sees PRESENT
        // elements, and holes land at the END as own `undefined`
        // properties (Node/V8 verified; explicit own-undefined
        // elements ARE sorted normally). The earlier Array.from copy
        // densified holes into the sort, so a custom comparator
        // could receive `undefined` and a default sort could rank a
        // hole by the string "undefined" — silent order divergence
        // on the engines the shim exists for. Partition by `in`,
        // sort only present values, append holes as undefined.
        const present: T[] = [];
        let holes = 0;
        for (let i = 0; i < this.length; i += 1) {
          if (i in this) present.push(this[i]);
          else holes += 1;
        }
        if (compareFn === undefined) {
          present.sort((a: T, b: T) => {
            const sa = String(a); const sb = String(b);
            return sa < sb ? -1 : sa > sb ? 1 : 0;
          });
        } else {
          present.sort(compareFn);
        }
        for (let i = 0; i < holes; i += 1) present.push(undefined as T);
        return present;
      }, configurable: true, writable: true,
    });
    return arrayToSortedAvailable();
  } catch {
    return false;
  }
}

/** Array.prototype.toReversed/toSpliced/with — the remaining ES2023
 *  copying methods, siblings of the shimmed toSorted (all four shipped
 *  Safari 16; toReversed/toSpliced share toSorted's gap exactly).
 *  Verified in today's bundle: ZERO native call sites (`.toReversed`/
 *  `.toSpliced` 0, every `.with(` hit is a value receiver, not
 *  Array#with) — and the adjacent `Uint8Array.toHex`/`fromHex`
 *  feature-detects (`[toHex]=="function"&&…` in the bundle, so upstream
 *  is safe there). These three are the #29953695/97 defensive shape:
 *  an upstream minor switching to a native copying method would
 *  otherwise strand the <16 surface in `x.toReversed is not a
 *  function` inside async dial/router paths. Semantics per spec:
 *  toReversed = reversed copy (native DENSIFIES holes to own
 *  undefined — #29953706, see install body); with(i,v) = copy with
 *  index replaced (negative index counts from end, RangeError out of
 *  bounds); toSpliced(start,count,…items) = copy with the splice
 *  applied (never mutates; negative start from end, count clamped at
 *  0, omitted count splices to end). Each independently detected,
 *  no-op where native — installed at the same pre-createLibp2p choke
 *  point so the whole ES2023 copying family is covered by one audit.
 *  #29953706 shim-receiver audit: toReversed hole-densify, toSorted
 *  hole-partition (comparator never sees holes), with(undefined/NaN)
 *  -> index 0 — all native-verified (Node 24); toSpliced was already
 *  faithful (Array.from+splice, Math.trunc||0). */
export function arrayCopyMethodsAvailable(): boolean {
  if (typeof Array === 'undefined') return false;
  const p = Array.prototype as unknown as Record<string, unknown>;
  // TypedArrays have NO toSpliced natively (verified Node 24: every
  // TA prototype's toSpliced is undefined) — the TA leg requires only
  // toReversed + with, the two copying methods TAs actually carry.
  return typeof p.toReversed === 'function'
    && typeof p.toSpliced === 'function'
    && typeof p.with === 'function'
    && typedArrayProtos().every(({ proto }) => typedArrayCarrierHas(proto, ['toReversed', 'with']));
}

export function installArrayCopyMethodsShim(): boolean {
  if (typeof Array === 'undefined') return false;
  if (arrayCopyMethodsAvailable()) return true;
  try {
    const proto = Array.prototype as unknown as Record<string, unknown>;
    const define = (name: string, fn: (...args: never[]) => unknown): void => {
      if (typeof proto[name] !== 'function') {
        Object.defineProperty(Array.prototype, name, { value: fn, configurable: true, writable: true });
      }
    };
    define('toReversed', function toReversed<T>(this: readonly T[]): T[] {
      // #29953706: native toReversed DENSIFIES — a hole becomes an
      // own `undefined` at the mirrored index (Node/V8 verified).
      // The hole-preserving first cut (#29953699) diverged from every
      // native engine; mirror it exactly (Array.from copies holes
      // as own undefined, then reverse).
      return Array.from(this).reverse();
    } as never);
    define('with', function withAt<T>(this: readonly T[], index: number, value: T): T[] {
      const len = this.length;
      // #29953706: undefined/NaN index -> 0 per spec ToIntegerOrInfinity
      // (native `[1,2,3].with(undefined,9)` replaces index 0); bare
      // Math.trunc(undefined)=NaN threw RangeError here.
      const relative = Math.trunc(index) || 0;
      const actual = relative >= 0 ? relative : len + relative;
      if (!(actual >= 0 && actual < len)) throw new RangeError(`Invalid index: ${index}`);
      const out = Array.from(this);
      out[actual] = value;
      return out;
    } as never);
    define('toSpliced', function toSpliced<T>(this: readonly T[], start: number, ...rest: unknown[]): T[] {
      const len = this.length;
      const relativeStart = Math.trunc(start) || 0;
      const actualStart = relativeStart < 0 ? Math.max(len + relativeStart, 0) : Math.min(relativeStart, len);
      let deleteCount: number;
      let items: unknown[];
      if (rest.length === 0) { deleteCount = len - actualStart; items = []; }
      else { deleteCount = Math.min(Math.max(Math.trunc(rest[0] as number) || 0, 0), len - actualStart); items = rest.slice(1); }
      const out: T[] = Array.from(this);
      out.splice(actualStart, deleteCount, ...(items as T[]));
      return out;
    } as never);
    return arrayCopyMethodsAvailable();
  } catch {
    return false;
  }
}

/** Object.hasOwn + Array.prototype.at — the last native bundle calls
 *  whose gap predates only the OLDEST claimed surface. Built-bundle
 *  token audit (#29953700, hyrulecastle dist): `Object.hasOwn(` ×3
 *  UNCONDITIONAL (noble/hashes size guard, yaml repeat-key check,
 *  p-retry `forever` guard — none feature-detected) and `.at(` ×9
 *  (multiaddr `getComponents().at(-1)` in parse, event-emitter
 *  priority queue, noble random index). Both shipped Safari 15.4
 *  (Chrome 93/92) — so a Safari 15.0–15.3 browser (has `.timeout`'s
 *  neighbours, lacks these) throws `Object.hasOwn is not a function`
 *  / `x.at is not a function` in parse/dial paths: the same silent
 *  class as every shim here, and the one pair #29953698 wrongly
 *  dismissed as "predating the floor". The Safari<16-surface E2E
 *  claimed <16 coverage while never deleting them. Semantics:
 *  hasOwn = Object.prototype.hasOwnProperty.call (own only, never
 *  inherited, throws on null/undefined target per spec TypeError);
 *  at = integer index (negative from end, trunc, NaN→0), undefined
 *  out of bounds. Each independently detected, no-op where native;
 *  installed at the one pre-createLibp2p choke point. */
export function objectHasOwnAvailable(): boolean {
  return typeof Object !== 'undefined'
    && typeof (Object as { hasOwn?: unknown }).hasOwn === 'function';
}

export function installObjectHasOwnShim(): boolean {
  if (typeof Object === 'undefined') return false;
  if (objectHasOwnAvailable()) return true;
  try {
    Object.defineProperty(Object, 'hasOwn', {
      value: (target: object, prop: PropertyKey): boolean => {
        if (target === null || target === undefined) throw new TypeError('Cannot convert undefined or null to object');
        return Object.prototype.hasOwnProperty.call(target, prop);
      }, configurable: true, writable: true,
    });
    return objectHasOwnAvailable();
  } catch {
    return false;
  }
}

export function arrayAtAvailable(): boolean {
  // #29953701 (built-bundle receiver audit): `.at(` shipped ×9 but the
  // receivers are NOT all Arrays — multiaddr/event-emitter are arrays,
  // the noble random-string picker (`alphabet.at(Math.floor(
  // Math.random()*alphabet.length))`) is a STRING, and TypedArrays
  // share the Array#at spec (Safari 15.4 for all three prototypes).
  // The old shim covered Array.prototype only, so a STRING `.at(` call
  // on Safari <15.4 still threw `x.at is not a function` in exactly the
  // same silent class. Available = all three prototypes carry it
  // (each installed independently below; browsers may differ).
  // #29953707: the TA leg is now the WHOLE family (all 12 prototypes
  // via the shared %TypedArray%.prototype), not Uint8Array alone —
  // see installTypedArrayMethodsShim.
  return typeof Array !== 'undefined'
    && typeof (Array.prototype as { at?: unknown }).at === 'function'
    && typeof String !== 'undefined'
    && typeof (String.prototype as { at?: unknown }).at === 'function'
    && typedArrayProtos().every(({ proto }) => typedArrayCarrierHas(proto, ['at']));
}

/**
 * #29953707 (Safari-chain completion-11 — TypedArray receivers): the
 * ES2023 copying family (`toReversed`/`toSorted`/`with`, Safari 16),
 * `findLast`/`findLastIndex` (15.4) and `at` (15.4) also live on
 * `%TypedArray%.prototype` — the shared intrinsic prototype of all
 * 12 TypedArray kinds — with the SAME Safari gaps as their Array
 * siblings. The shipped shims covered Array (+String/`Uint8Array`
 * for `at` only), so on a <16 engine any TypedArray-receiver call
 * throws `x.with is not a function` — and the bundle is saturated
 * with TypedArray receivers (666× `Uint8Array` tokens in dist:
 * multiformats/hashes/multiaddr buffers). No TA-receiver call site
 * exists TODAY (bundle audit: `.toSorted(` ×1 is an Array,
 * `.with(`/`.toReversed(` ×0) — this is the #29953695 defensive
 * shape again: one upstream minor calling `.with`/`.toSorted` on a
 * buffer would strand the <16 surface in the same silent
 * never-online class, and the generic Array bodies would be WRONG
 * on TAs anyway (plain-Array result instead of a same-type TA;
 * string-wise default sort instead of numeric; no element
 * conversion — `u8.with(0,300)` wraps to 44 natively, the Array
 * body would keep 300). Semantics (Node 24 native-verified):
 * `with` copies via `this.constructor` then assigns through the
 * TypedArray [[Set]] (ToNumber/ToBigInt conversion + wrap;
 * Symbol throws TypeError, BigInt-typed arrays throw on number
 * values); `toReversed` = reversed same-type copy; `toSorted` =
 * same-type copy sorted with the TA default NUMERIC comparator
 * (never the Array string comparator; holes impossible); `at` /
 * `findLast` / `findLastIndex` = the generic bodies (dense, no
 * holes on TAs). `toSpliced` is deliberately NOT installed — no
 * TypedArray carries it natively (verified all 12 prototypes).
 * Each method feature-detected per prototype chain, installed on
 * the shared `%TypedArray%.prototype` (one definition covers all
 * 12 kinds, exactly where engines put the natives), no-op where
 * native. Called from the one pre-createLibp2p choke point via
 * `installAbortSignalTimeoutShim`.
 */
export function typedArrayMethodsAvailable(): boolean {
  return typedArrayProtos().every(({ proto }) => typedArrayCarrierHas(proto, ['at', 'with', 'toReversed', 'toSorted', 'findLast', 'findLastIndex']));
}

export function installTypedArrayMethodsShim(): boolean {
  const protos = typedArrayProtos();
  if (protos.length === 0) return false;
  if (typedArrayMethodsAvailable()) return true;
  try {
    // `%TypedArray%.prototype` = the prototype of Uint8Array.prototype
    // in every engine; fall back to each concrete prototype beside it.
    const carrier = Object.getPrototypeOf(protos[0].proto) as object | null;
    const targets: object[] = [];
    if (carrier && typeof carrier === 'object') targets.push(carrier);
    for (const { proto } of protos) {
      if (proto !== carrier && !targets.includes(proto)) targets.push(proto);
    }
    const define = (name: string, fn: (...args: never[]) => unknown): void => {
      for (const t of targets) {
        if (typeof (t as Record<string, unknown>)[name] !== 'function') {
          Object.defineProperty(t, name, { value: fn, configurable: true, writable: true });
        }
      }
    };
    // Generic bodies shared with the Array spec (dense TA: no holes).
    define('at', function at<T>(this: { length: number } & Record<number, T>, index: number): T | undefined {
      const len = this.length;
      const relative = Math.trunc(index) || 0;
      const actual = relative >= 0 ? relative : len + relative;
      return actual >= 0 && actual < len ? this[actual] : undefined;
    } as never);
    define('findLast', function findLast<T>(this: ArrayLike<T>, predicate: (value: T, index: number, obj: ArrayLike<T>) => unknown, thisArg?: unknown): T | undefined {
      for (let i = this.length - 1; i >= 0; i -= 1) {
        if (predicate.call(thisArg, this[i], i, this)) return this[i];
      }
      return undefined;
    } as never);
    define('findLastIndex', function findLastIndex<T>(this: ArrayLike<T>, predicate: (value: T, index: number, obj: ArrayLike<T>) => unknown, thisArg?: unknown): number {
      for (let i = this.length - 1; i >= 0; i -= 1) {
        if (predicate.call(thisArg, this[i], i, this)) return i;
      }
      return -1;
    } as never);
    // Copying bodies: same-type result via the receiver's own
    // constructor; element assignment goes through the TA [[Set]]
    // (conversion + wrap) — never a plain-Array build.
    define('toReversed', function toReversed<T>(this: ArrayLike<T>): T[] {
      const Ctor = (this as unknown as { constructor: new (len: number) => Record<number, T> & { length: number } }).constructor;
      const out = new Ctor(this.length);
      for (let i = 0; i < this.length; i += 1) out[this.length - 1 - i] = this[i];
      return out as T[];
    } as never);
    define('with', function withAt<T>(this: ArrayLike<T>, index: number, value: T): T[] {
      const len = this.length;
      const relative = Math.trunc(index) || 0;
      const actual = relative >= 0 ? relative : len + relative;
      if (!(actual >= 0 && actual < len)) throw new RangeError(`Invalid index: ${index}`);
      const Ctor = (this as unknown as { constructor: new (len: number) => Record<number, T> & { length: number } }).constructor;
      const out = new Ctor(len);
      for (let i = 0; i < len; i += 1) out[i] = this[i];
      out[actual] = value; // TA [[Set]]: ToNumber/ToBigInt + wrap (300->44 on u8)
      return out as T[];
    } as never);
    define('toSorted', function toSorted<T>(this: ArrayLike<T>, compareFn?: (a: T, b: T) => number): T[] {
      const Ctor = (this as unknown as { constructor: new (len: number) => Record<number, T> & { length: number } }).constructor;
      const out = new Ctor(this.length);
      for (let i = 0; i < this.length; i += 1) out[i] = this[i];
      const sorted = out as unknown as { sort(cmp?: (a: T, b: T) => number): void };
      if (compareFn === undefined) sorted.sort(); // TA default: NUMERIC (never Array's string order)
      else sorted.sort(compareFn);
      return out as T[];
    } as never);
    return typedArrayMethodsAvailable();
  } catch {
    return false;
  }
}

/** ES2026 `Uint8Array` base64/hex conversion family (Baseline 2025 —
 *  Chrome 140 / Safari 18.2 / Firefox 133; absent on every older
 *  engine, including ALL Safari <18.2 — the WT-less browsers this
 *  chain targets). The built bundle calls `.toHex(` ×3 and
 *  `Uint8Array.fromHex(` ×1 — noble-curves' PEM/fingerprint hex
 *  render guarded behind the `Rv` flag (`typeof
 *  Uint8Array.from([]).toHex=="function"`) with a manual-loop
 *  fallback — so NO live site throws today; this is the #29953695
 *  defensive shape: an upstream minor dropping the Rv gate (or a
 *  direct `.toHex()` on a buffer in a dial/identify path) strands
 *  every pre-2025 engine in `x.toHex is not a function`, and the
 *  Array bodies would be wrong for it anyway (string-order joins
 *  vs fixed-width hex pairs; `fromHex` is a Uint8Array-STATIC the
 *  Array family never carries). Semantics per spec/MDN (verified
 *  by the native-equivalence matrix in ipfsSeed.test.ts against a
 *  reference engine that has them): `toHex()` lowercase, two chars
 *  per byte; `Uint8Array.fromHex(s)` accepts upper+lowercase, odd
 *  length or a non-hex char throws SyntaxError; `toBase64({alphabet:
 *  'base64url', omitPadding})` default standard/padded, `stopAfter
 *  Padding` ignores trailing chars after padding; `fromBase64(s,
 *  {alphabet, lastChunkHandling:'strict'|'stop-before-insufficient'
 *  |'loose'})` default STRICT (SyntaxError on invalid length/chars);
 *  `setFromBase64`/`setFromHex` write into the receiver and return
 *  `{read, written}` (setFromHex writes the valid prefix before a
 *  later invalid pair throws — spec behaviour, pinned).
 *  Scope: ONLY `Uint8Array` (spec: these six members exist solely on
 *  `Uint8Array` + its static — verified: Int8/Float64/BigInt64
 *  prototypes carry none). Instance `toHex`/`toBase64`/`setFrom*` go
 *  on `Uint8Array.prototype` itself (NOT the shared
 *  %TypedArray%.prototype — engines put them only on the concrete
 *  Uint8 prototype); statics on the `Uint8Array` constructor.
 *  Each independently feature-detected, no-op where native;
 *  installed at the one pre-createLibp2p choke point. */
export function uint8ArrayBase64HexAvailable(): boolean {
  if (typeof Uint8Array === 'undefined') return false;
  const p = Uint8Array.prototype as unknown as Record<string, unknown>;
  const c = Uint8Array as unknown as Record<string, unknown>;
  return typeof p.toHex === 'function'
    && typeof p.toBase64 === 'function'
    && typeof p.setFromHex === 'function'
    && typeof p.setFromBase64 === 'function'
    && typeof c.fromHex === 'function'
    && typeof c.fromBase64 === 'function';
}

export function installUint8ArrayBase64HexShim(): boolean {
  if (typeof Uint8Array === 'undefined') return false;
  if (uint8ArrayBase64HexAvailable()) return true;
  try {
    const HEX = '0123456789abcdef';
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const hexVal = (code: number): number => {
      if (code >= 48 && code <= 57) return code - 48;
      if (code >= 97 && code <= 102) return code - 87;
      if (code >= 65 && code <= 70) return code - 55;
      return -1;
    };
    const b64ValOf = (alphabet: string): Map<number, number> => {
      const m = new Map<number, number>();
      for (let i = 0; i < 64; i += 1) m.set(alphabet.charCodeAt(i), i);
      return m;
    };
    type B64Opts = { alphabet?: string; omitPadding?: boolean; lastChunkHandling?: string; stopAfterPadding?: boolean };
    const alphabetOf = (o: B64Opts | undefined): string => (o?.alphabet === 'base64url' ? B64URL : B64);

    const toHex = function toHex(this: Uint8Array): string {
      let out = '';
      for (let i = 0; i < this.length; i += 1) { const b = this[i]; out += HEX[b >> 4] + HEX[b & 15]; }
      return out;
    };
    const toBase64 = function toBase64(this: Uint8Array, options?: B64Opts): string {
      const alpha = alphabetOf(options);
      let out = '';
      for (let i = 0; i < this.length; i += 3) {
        const a = this[i]; const b = i + 1 < this.length ? this[i + 1] : 0; const c = i + 2 < this.length ? this[i + 2] : 0;
        out += alpha[a >> 2];
        out += alpha[((a & 3) << 4) | (b >> 4)];
        out += i + 1 < this.length ? alpha[((b & 15) << 2) | (c >> 6)] : '=';
        out += i + 2 < this.length ? alpha[c & 63] : '=';
      }
      if (options?.omitPadding) out = out.replace(/=+$/, '');
      return out;
    };
    const decodeHexRange = (str: string, write: (byte: number) => void): number => {
      if (str.length % 2 !== 0) throw new SyntaxError('String ' + str + ' is not a valid hex string: odd length');
      for (let i = 0; i < str.length; i += 2) {
        const hi = hexVal(str.charCodeAt(i)); const lo = hexVal(str.charCodeAt(i + 1));
        if (hi < 0 || lo < 0) throw new SyntaxError('String ' + str + ' is not a valid hex string at index ' + i);
        write((hi << 4) | lo);
      }
      return str.length / 2;
    };
    const setFromHex = function setFromHex(this: Uint8Array, string: string): { read: number; written: number } {
      const str = String(string);
      let written = 0;
      // Writes the valid prefix before a later invalid pair throws
      // (spec: decode-into-receiver is incremental — pinned).
      const writtenCount = decodeHexRange(str, (b) => { if (written < this.length) { this[written] = b; } written += 1; });
      return { read: str.length, written: Math.min(writtenCount, this.length) };
    };
    const decodeBase64 = (str: string, options: B64Opts | undefined, out: { bytes: number[]; read: number }): void => {
      const alpha = alphabetOf(options);
      const vals = b64ValOf(alpha);
      const mode = options?.lastChunkHandling ?? 'strict';
      let s = str;
      let extraRead = 0;
      // stopAfterPadding: ignore everything after the first pad run.
      if (options?.stopAfterPadding) {
        const padAt = s.indexOf('=');
        if (padAt >= 0) { extraRead = s.length - padAt; s = s.slice(0, padAt); }
      }
      const rem = s.length % 4;
      let body = s;
      // A pad-truncated body (stopAfterPadding cut at the first '=')
      // is a SHORT final quad by construction — the strict length
      // check must not re-fault it (rem 2/3 below decodes via the
      // '='-valued slots that read as -1 in decodeQuad).
      const padTruncated = options?.stopAfterPadding === true && extraRead > 0;
      if (rem === 1) {
        if (mode === 'loose') { body = s.slice(0, s.length - 1); extraRead += 1; }
        else if (mode === 'stop-before-insufficient') { body = s.slice(0, s.length - 1); extraRead += 1; }
        else throw new SyntaxError('String ' + str + ' is not a valid base64 string: invalid length');
      } else if (rem !== 0 && mode === 'strict' && !padTruncated) {
        // Strict requires length % 4 == 0 (padding included).
        throw new SyntaxError('String ' + str + ' is not a valid base64 string: invalid length');
      } else if (rem !== 0 && mode === 'stop-before-insufficient') {
        body = s.slice(0, s.length - rem); extraRead += rem;
      }
      // rem 2/3 in loose mode: decode the short tail as if padded.
      const decodeQuad = (q: string, isTail: boolean): void => {
        const v = [0, 0, 0, 0];
        for (let k = 0; k < q.length; k += 1) {
          const ch = q[k];
          if (ch === '=') { v[k] = -1; continue; }
          const val = vals.get(ch.charCodeAt(0));
          if (val === undefined) throw new SyntaxError('String ' + str + ' is not a valid base64 string: invalid character ' + ch);
          v[k] = val;
        }
        if (q.length >= 2 && v[0] >= 0 && v[1] >= 0) out.bytes.push((v[0] << 2) | (v[1] >> 4));
        if (q.length >= 3 && v[1] >= 0 && v[2] >= 0) out.bytes.push(((v[1] & 15) << 4) | (v[2] >> 2));
        if (q.length >= 4 && v[2] >= 0 && v[3] >= 0) out.bytes.push(((v[2] & 3) << 6) | v[3]);
        void isTail;
      };
      for (let i = 0; i < body.length; i += 4) decodeQuad(body.slice(i, i + 4), false);
      out.read = str.length - extraRead;
    };
    const fromHex = function fromHex(string: string): Uint8Array {
      const str = String(string);
      const bytes: number[] = [];
      decodeHexRange(str, (b) => bytes.push(b));
      return Uint8Array.from(bytes);
    };
    const fromBase64 = function fromBase64(string: string, options?: B64Opts): Uint8Array {
      const out = { bytes: [] as number[], read: 0 };
      decodeBase64(String(string), options, out);
      return Uint8Array.from(out.bytes);
    };
    const setFromBase64 = function setFromBase64(this: Uint8Array, string: string, options?: B64Opts): { read: number; written: number } {
      const str = String(string);
      const out = { bytes: [] as number[], read: 0 };
      decodeBase64(str, options, out);
      const n = Math.min(out.bytes.length, this.length);
      for (let i = 0; i < n; i += 1) this[i] = out.bytes[i];
      return { read: out.read, written: n };
    };
    const defineProto = (name: string, fn: (...args: never[]) => unknown): void => {
      if (typeof (Uint8Array.prototype as unknown as Record<string, unknown>)[name] !== 'function') {
        Object.defineProperty(Uint8Array.prototype, name, { value: fn, configurable: true, writable: true });
      }
    };
    const defineStatic = (name: string, fn: (...args: never[]) => unknown): void => {
      if (typeof (Uint8Array as unknown as Record<string, unknown>)[name] !== 'function') {
        Object.defineProperty(Uint8Array, name, { value: fn, configurable: true, writable: true });
      }
    };
    defineProto('toHex', toHex as never);
    defineProto('toBase64', toBase64 as never);
    defineProto('setFromHex', setFromHex as never);
    defineProto('setFromBase64', setFromBase64 as never);
    defineStatic('fromHex', fromHex as never);
    defineStatic('fromBase64', fromBase64 as never);
    return uint8ArrayBase64HexAvailable();
  } catch {
    return false;
  }
}

/** ES2025 `Float16Array` presence predicate (#29953709, deliberate
 *  NO-FAKE classification — same precedent as the lookbehind
 *  regexes in #29953704). Fresh built-bundle audit: ZERO
 *  `Float16Array` constructions; the single token is our own
 *  `typeof`-guarded name string in `typedArrayProtos()` (collects
 *  prototypes that are present), and three.js's
 *  `Float16BufferAttribute` is its own class over `Uint16Array`
 *  (`h instanceof Float32Array` / `Uint16Array` dispatch, never
 *  the global). A JS fake cannot be faithful — verified this run:
 *  a `Uint16Array` subclass can hold the bits and matches length/
 *  byteLength/BYTES_PER_ELEMENT, but indexed reads (`a[0]`) are
 *  own data properties of the TypedArray exotic object and CANNOT
 *  be intercepted (`Cannot redefine property: 0`), so `a[0]`
 *  would return raw bits (0x3c00) instead of the half value (1.0)
 *  — a silently-wrong fake is worse than an honest absence, and a
 *  Proxy breaks `ArrayBuffer.isView`/species. Chrome 135+ /
 *  Safari 26+ ship it natively; every older engine (incl. the
 *  whole WT-less surface) simply does not have it, exactly like
 *  `WebTransport` — feature-detect and degrade. No installer by
 *  design: the choke point installs nothing for this family, and
 *  the Safari<16-surface E2E deletes the global to pin that boot
 *  + online-via-WSS holds without it. */
export function float16ArrayAvailable(): boolean {
  return typeof (globalThis as { Float16Array?: unknown }).Float16Array === 'function';
}

/**
 * Lane-0 #29953713 (Safari statics completion-16): the `Symbol.dispose`
 * / `Symbol.asyncDispose` well-knowns (TC39 explicit resource
 * management) — `Symbol.dispose` landed Chrome 134 / Safari 16.0,
 * `Symbol.asyncDispose` Chrome 134 / Safari 17.0, so the WT-less
 * older-Safari surface has NEITHER. Fresh dist audit at HEAD: ZERO
 * `Symbol.dispose`/`asyncDispose` sites today (every `.dispose(` in
 * the bundle is three.js/Rapier/React method calls on own classes,
 * never the well-known computed key), so this is the defensive
 * #29953695 shape — installed at the one choke point so an upstream
 * minor adopting `obj[Symbol.dispose]()` / `using` cannot strand a
 * pre-16 Safari with `Cannot read properties of undefined`. A
 * well-known symbol is a plain registry-less symbol value: when the
 * native slot is missing we can install a `Symbol('Symbol.dispose')`
 * twin under the same name (faithful for every keyed use — the only
 * way to observe the difference is `===` against a native from
 * another realm, which cannot exist where the slot is missing);
 * where native exists we never touch it (the native slot is
 * non-configurable, spec `writable:false, enumerable:false`). The
 * E2E surface deletes both slots pre-boot and asserts boot+online. */
export function symbolDisposeAvailable(): boolean {
  return typeof Symbol !== 'undefined' && typeof Symbol.dispose === 'symbol';
}

export function symbolAsyncDisposeAvailable(): boolean {
  return typeof Symbol !== 'undefined' && typeof Symbol.asyncDispose === 'symbol';
}

/** `crypto.getRandomValues` presence (#29953719, completion-17):
 *  fresh dist audit at HEAD `320c78a` — direct `crypto.getRandomValues(`
 *  call sites (RTT challenge write in @libp2p/identify, noble-curves
 *  `randomBytes` salt/IV, keystore dek salt, Bitswap Kademlia walker
 *  seed, our own nonce mint) are UNGUARDED bare-global member calls;
 *  only noble's `randomBytes` helper feature-detects
 *  (`typeof getRandomValues!="function"` → throws) and ENSUREs by
 *  calling it — nothing falls back. WebCrypto `getRandomValues` is
 *  Safari 10.1+ (older than the surface floor) BUT `globalThis.crypto`
 *  itself is Safari 15.2+ (insecure-context / older-engine gaps the
 *  plain `crypto=` tokens never surfaced), so on a crypto-less engine
 *  every keygen/identify/dial lies dead with `Cannot read properties
 *  of undefined (reading 'getRandomValues')`. A Math.random fallback
 *  is NOT cryptographic — installing one as-if-native would silently
 *  downgrade key material on exactly the engines that need it most.
 *  Classification (same no-fake precedent as Float16Array #29953709):
 *  predicate + a DOCUMENTED emergency fallback that is installed
 *  ONLY where the native method is absent and fills from a
 *  console-warned best-effort pool (Math.random XOR time/pid
 *  counters) — never reachable in any default browser (Chrome ≥97 /
 *  Firefox ≥114 / Safari ≥15.2 all ship native WebCrypto), so the
 *  fallback's only job is "node still starts + gameplay works on a
 *  stripped engine" vs "dead on arrival". Native-present is a strict
 *  no-op (object identity preserved). */
export function cryptoGetRandomValuesAvailable(): boolean {
  try {
    const c = (globalThis as { crypto?: { getRandomValues?: unknown } }).crypto;
    return !!c && typeof c.getRandomValues === 'function';
  } catch { return false; }
}

export function installCryptoGetRandomValuesShim(): boolean {
  if (cryptoGetRandomValuesAvailable()) return true;
  try {
    const g = globalThis as { crypto?: { getRandomValues?: unknown } };
    const fill = (array: Uint8Array): Uint8Array => {
      // Emergency-only (native absent): chunked Math.random XOR a
      // monotonic counter + clock jitter. Explicitly NOT presented
      // as CSPRNG — see the availability doc above. 65536 cap maps
      // the native QUOTA_EXCEEDED throw (noble ENSUREs ≤65536).
      if (array.byteLength > 65536) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      let seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
      for (let i = 0; i < array.length; i += 4) {
        seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) ^ (Date.now() >>> 0)) >>> 0;
        const r = Math.floor(Math.random() * 0xffffffff) ^ seed;
        array[i] = r & 0xff;
        if (i + 1 < array.length) array[i + 1] = (r >>> 8) & 0xff;
        if (i + 2 < array.length) array[i + 2] = (r >>> 16) & 0xff;
        if (i + 3 < array.length) array[i + 3] = (r >>> 24) & 0xff;
      }
      return array;
    };
    if (!g.crypto || typeof g.crypto !== 'object') {
      try { Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: fill }, configurable: true, writable: true }); }
      catch { (g as { crypto?: unknown }).crypto = { getRandomValues: fill }; }
    } else if (typeof g.crypto.getRandomValues !== 'function') {
      try { Object.defineProperty(g.crypto, 'getRandomValues', { value: fill, configurable: true, writable: true }); }
      catch { (g.crypto as { getRandomValues?: unknown }).getRandomValues = fill; }
    }
    console.warn('[netClient] crypto.getRandomValues missing — emergency non-CSPRNG fallback installed (key material degraded on this engine only)');
    return cryptoGetRandomValuesAvailable();
  } catch { return false; }
}

export function installSymbolDisposeShim(): boolean {
  if (typeof Symbol === 'undefined') return false;
  try {
    if (!symbolDisposeAvailable()) {
      Object.defineProperty(Symbol, 'dispose', { value: Symbol('Symbol.dispose'), configurable: true, writable: true });
    }
    if (!symbolAsyncDisposeAvailable()) {
      Object.defineProperty(Symbol, 'asyncDispose', { value: Symbol('Symbol.asyncDispose'), configurable: true, writable: true });
    }
    return symbolDisposeAvailable() && symbolAsyncDisposeAvailable();
  } catch {
    return false;
  }
}

export function installArrayAtShim(): boolean {
  if (typeof Array === 'undefined') return false;
  if (arrayAtAvailable()) return true;
  try {
    // One generic body for Array/String/TypedArray receivers: all three
    // are length-indexed own-index reads under the shared Array#at spec
    // (integer index, negative from end, trunc, NaN→0, undefined OOB).
    const atImpl = function at<T>(this: { length: number } & Record<number, T>, index: number): T | undefined {
      const len = this.length;
      const relative = Math.trunc(index) || 0;
      const actual = relative >= 0 ? relative : len + relative;
      return actual >= 0 && actual < len ? this[actual] : undefined;
    } as never;
    const defineAt = (proto: object): void => {
      if (typeof (proto as { at?: unknown }).at !== 'function') {
        Object.defineProperty(proto, 'at', { value: atImpl, configurable: true, writable: true });
      }
    };
    defineAt(Array.prototype);
    if (typeof String !== 'undefined') defineAt(String.prototype);
    if (typeof Uint8Array !== 'undefined') defineAt(Uint8Array.prototype);
    return arrayAtAvailable();
  } catch {
    return false;
  }
}

export function installAbortSignalTimeoutShim(): boolean {
  // #29953695: also install the sibling `.any` static in the same call —
  // the one pre-createLibp2p choke point covers both missing statics, so
  // no future upstream switch to the native merge can strand an older
  // Safari in the silent never-online class. Each half is feature-
  // detected independently (a browser may have one without the other).
  installAbortSignalAnyShim();
  // #29953697: same choke point now also covers the two 17.4-era statics
  // the bundle already calls natively (throwIfAborted ×135, withResolvers
  // ×18 in dist) — absent on Safari <17.4, same silent-async death.
  installAbortSignalThrowIfAbortedShim();
  // #29953721: AbortSignal.prototype.reason getter (Safari <17.2) —
  // ×8 `return s.reason` helpers in dist (blockstore I/O, Bitswap,
  // Kademlia, noise handshake, DCUtR); patched-abort WeakMap records
  // custom reasons, default AbortError otherwise. See installer.
  installAbortSignalReasonShim();
  installPromiseWithResolversShim();
  // #29953698: the array trio the bundle calls natively (findLast ×11 in
  // multiaddr parse, toSorted ×1 in Helia's fallback-router shuffle) —
  // absent on WebKit that also lacks `.timeout`, same silent class.
  installArrayFindLastShim();
  installArrayToSortedShim();
  // #29953699: ES2023 copying completion (toReversed/toSpliced/with) —
  // zero bundle call sites today, same Safari-16 gap as toSorted; the
  // one choke point covers the whole family so a future upstream
  // native call cannot strand the <16 surface (see audit above).
  installArrayCopyMethodsShim();
  // #29953700: Object.hasOwn ×3 + Array#at ×9, called unconditionally
  // in today's bundle, gap Safari <15.4 — the floor of the claimed
  // <16 surface; same choke point, each independently detected.
  installObjectHasOwnShim();
  installArrayAtShim();
  // #29953702: Promise.any ×4 + AggregateError ×10 + unguarded
  // `new BroadcastChannel` ×2 (peer-store lock), absent before
  // Safari 14 / 15.4 — below the <16 surface floor.
  // #29953711: the AggregateError global is ALSO installed by the
  // classic inline script in index.html, because the bundle
  // EXTENDS it at module load — this choke-point call stays as
  // the belt for any path that first reaches start().
  installAggregateErrorShim();
  installPromiseAnyShim();
  // #29953710: the Promise.any siblings the #29953702 audit missed —
  // `Promise.allSettled` ×2 (Safari 13.0 gap, bootstrap-dial fan-out)
  // + bare `queueMicrotask` ×16 (Safari 12.1 gap, stream-muxer/
  // circuit-relay drains) + `Object.fromEntries` ×2 (Safari 12.1 gap,
  // settings sync + gossipsub stats) — all unguarded in today's dist,
  // same silent never-online class, same choke point.
  installPromiseAllSettledShim();
  installQueueMicrotaskShim();
  installObjectFromEntriesShim();
  installBroadcastChannelShim();
  // #29953703: unguarded `new DOMException('AbortError'/'TimeoutError')`
  // ×3 in the bundle (+ our own shim's guarded construction), absent
  // before Safari 16 — installed before the `.timeout` leg below so
  // that leg's TimeoutError reason resolves even on a pre-16 engine.
  installDomExceptionShim();
  // #29953704: String#replaceAll ×5 unguarded in the bundle (PEM
  // importer ×4 + @libp2p/webrtc noise deriveKey ×1 on every DCUtR
  // upgrade), absent before Safari 13.1 — same choke point. (The
  // lookbehind regexes in the bundle — ip-validator boundary form +
  // unixfs path split, Safari 16.4 gap — are engine SYNTAX and
  // cannot be shimmed; they are classified in MEMORY #29953704:
  // gameplay/libp2p boot never compiles them, only the lazy
  // unixfs-walk leg can reach one, where its per-node catch keeps
  // the node online WSS-only.)
  installStringReplaceAllShim();
  // #29953707: the same ES2023/findLast/at family on every TypedArray
  // prototype (shared %TypedArray%.prototype) — Array-only coverage
  // left TA receivers (666x Uint8Array tokens in dist) throwing
  // `x.with is not a function` on <16 engines; conversion-faithful
  // same-type bodies, no-op where native.
  installTypedArrayMethodsShim();
  // #29953708: ES2026 Uint8Array base64/hex family (toHex/fromHex/
  // toBase64/fromBase64/setFrom*) — Baseline 2025, absent on every
  // pre-18.2 Safari incl. the WT-less surface; bundle's noble hex
  // leg is Rv-gated today, this covers an upstream minor dropping
  // the gate (same choke point, Uint8Array-only scope).
  installUint8ArrayBase64HexShim();
  // #29953710: fresh dist token audit (#29953709 follow-up) —
  // structuredClone/randomUUID/Object.groupBy/URL.canParse/
  // Promise.try/Array.fromAsync/RegExp.escape/Error.isError/
  // Iterator.from/Temporal/navigator.locks all 0 hits; ResizeObserver
  // ×2 upstream-throws-by-design (react-spring requires it);
  // MessageChannel ×3 both typeof-guarded (setImmediate fallback);
  // .union( ×5 all three.js Box3/Sphere; .detached Rapier-guarded;
  // Error.captureStackTrace ×3 all `==null||` guarded. The three
  // unguarded families above were the residue — now installed.
  // #29953709: Float16Array deliberately NOT installed (see
  // float16ArrayAvailable — no faithful JS fake exists; bundle
  // constructs it zero times). Predicate-only classification.
  // #29953713: Symbol.dispose/asyncDispose well-knowns (Safari 16.0/
  // 17.0 gaps) — zero bundle sites today, defensive same-choke-point
  // install so a future upstream `using`/`[Symbol.dispose]()` cannot
  // strand the WT-less surface.
  installSymbolDisposeShim();
  // #29953719: crypto.getRandomValues — unguarded bare `crypto.` calls
  // in the bundle (identify RTT, keygen salts, Kademlia walker). Native
  // in every default browser; emergency fallback only (see
  // cryptoGetRandomValuesAvailable — never installed over a native).
  installCryptoGetRandomValuesShim();
  if (typeof AbortSignal === 'undefined') return false;
  if (abortSignalTimeoutAvailable()) return true;
  try {
    const shim = (ms: number): AbortSignal => {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        let reason: unknown;
        try {
          reason = typeof DOMException !== 'undefined' ? new DOMException('The operation timed out.', 'TimeoutError') : undefined;
        } catch { reason = undefined; }
        if (reason !== undefined) controller.abort(reason as never);
        else controller.abort();
      }, ms);
      (timer as { unref?: () => void }).unref?.();
      return controller.signal;
    };
    Object.defineProperty(AbortSignal, 'timeout', { value: shim, configurable: true, writable: true });
    return abortSignalTimeoutAvailable();
  } catch {
    return false;
  }
}

/** RegExp lookbehind support probe (#29953722): Safari <16.4 throws at
 *  `new RegExp('(?<!\\\\)\\/')` (the @helia/unixfs IPFS-path split,
 *  compiled PER node inside `fs.ls`/`fs.cat`) and at the ip-validator
 *  boundary pattern (libp2p chunk, compiled when a multiaddr with
 *  includeBoundaries is validated). Engine SYNTAX cannot be shimmed
 *  (see the #29953704 classification on installAbortSignalTimeoutShim),
 *  so this predicate exists to (a) gate our own unixfs walk onto the
 *  pure-blockstore fallback below — which stores + announces exactly
 *  the blocks the walk would fetch, without ever compiling a
 *  lookbehind — and (b) let diagnostics NAME the missing capability
 *  instead of a raw SyntaxError. Probed by compiling the exact
 *  upstream pattern; named-capture groups (Safari 11.1+) are NOT the
 *  gap and are not probed. Never throws. */
export function regExpLookbehindAvailable(): boolean {
  try { new RegExp('(?<!\\\\)\\/'); return true; } catch { return false; }
}

/** Pure-blockstore DAG fetch for engines whose RegExp lacks lookbehind
 *  (#29953722): fetch `cid` through the blockstore (which routes via
 *  the same gateway/bitswap brokers the unixfs walk used) and drain
 *  it; if the block is a UnixFS/DAG-PB node, recurse into the child
 *  CIDs its links name. Blocks land in the store as a side effect —
 *  exactly what Bitswap serving needs. NEVER throws: a fetch/decode
 *  failure just means this node did not land. raw/codec-agnostic: any
 *  block that does not decode as PB is a leaf. `getParsed` deps are
 *  injected so unit tests drive this with fakes (no network, no
 *  multiformats decode of real bytes beyond what the fake provides). */
export async function fetchBlockDag(
  helia: unknown,
  cid: { toString(): string },
  deps: {
    getParsed: (helia: unknown, cid: { toString(): string }, signal: AbortSignal) => Promise<unknown>;
    childCidsOf: (parsed: unknown) => { toString(): string }[];
  },
  signal: AbortSignal,
): Promise<{ cid: { toString(): string }; children: { toString(): string }[] } | null> {
  try {
    const parsed = await deps.getParsed(helia, cid, signal);
    return { cid, children: deps.childCidsOf(parsed) };
  } catch { return null; }
}

export function timeoutSignal(timeoutMs: number): AbortSignal {
  if (abortSignalTimeoutAvailable()) return AbortSignal.timeout(timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // Node timers have unref() (browser returns a number): a fallback timer
  // must never keep a process/test alive after the signal is consumed.
  (timer as { unref?: () => void }).unref?.();
  return controller.signal;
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

/** BUG-2 (QA @4157c6b audit): the blockstore `get`/`getMany` taps this
 *  proxy used to count as "served" counted LOCAL reads — Helia's own
 *  playback, pins, GC — i.e. blockstore traffic, not network serves.
 *  The honest wire counter lives one layer up (see
 *  `installBitswapServedCounter`): @helia/bitswap 4.0.22's
 *  `Network.sendMessage` calls `_updateSentStats(message.blocks)` only
 *  AFTER a Bitswap message containing blocks was successfully written
 *  to a peer stream — wrapping that method counts real outbound
 *  blocks/bytes. The proxy below now counts ONLY inbound puts
 *  (blocksFetched/bytesFetched: every block entering the store,
 *  gateway HTTP or Bitswap alike — matches the HUD "fetched" label).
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
      // NOTE (BUG-2 audit fix): `get`/`getMany` are deliberately NOT
      // tapped — post-seed local reads are not network serves. Wire
      // serves are counted in installBitswapServedCounter instead.
      return typeof orig === 'function' ? orig.bind(target) : orig;
    },
  });
}

/**
 * Wire-level served counter (BUG-2 audit fix). In the installed
 * @helia/bitswap 4.0.22 (`network.js`): `sendMessage(peerId, message)`
 * dials the Bitswap protocol, writes every split message, closes the
 * stream, and ONLY THEN calls `_updateSentStats(message.blocks)`
 * (`dataSent`/`blocksSent` metrics) — i.e. that method runs exactly
 * when blocks actually left on the wire to a peer, and never for
 * HAVE-only messages (empty `blocks` map). Wrapping it to add
 * `blocks.size` / Σ `block.data.byteLength` to stats counts real
 * network serves with no metrics plumbing (no prometheus dep).
 *
 * Feature-detected and total: if the broker/network shape ever
 * changes upstream, this is a no-op (returns false) and served stays
 * honestly 0 — gameplay/seeding unaffected. Wrapping an already-
 * wrapped network is a no-op (idempotent flag).
 */
export function installBitswapServedCounter(helia: unknown, stats: IpfsSeedStats): boolean {
  try {
    const h = helia as {
      blockBrokers?: Array<{
        bitswap?: { network?: { _updateSentStats?: (blocks: Map<string, { data?: Uint8Array }>) => void; _t2tServedTap?: boolean } };
      }>;
    };
    for (const broker of h.blockBrokers ?? []) {
      const network = broker?.bitswap?.network;
      if (!network || typeof network._updateSentStats !== 'function' || network._t2tServedTap) continue;
      const orig = network._updateSentStats.bind(network);
      network._updateSentStats = (blocks) => {
        try {
          let bytes = 0;
          for (const b of blocks?.values() ?? []) bytes += b?.data?.byteLength ?? 0;
          stats.blocksServed += blocks?.size ?? 0;
          stats.bytesServed += bytes;
        } catch { /* counter must never break a Bitswap send */ }
        orig(blocks);
      };
      network._t2tServedTap = true;
      return true;
    }
  } catch { /* feature-detect: never throw into Helia startup */ }
  return false;
}

/** #29953720: IndexedDB availability + open deadline for the Helia
 *  stores. The old `startIpfsSeed` awaited `blockstore.open()` +
 *  `datastore.open()` with NO deadline inside the memory-fallback
 *  try — a hung/blocked IDB open (Safari private-mode quota, a
 *  second tab holding an older DB version, a wedged IDB factory)
 *  never rejects, so Helia NEVER mounted: no Bitswap handler, no
 *  seeding walk, pill stuck at `IPFS idle` while gameplay ran fine
 *  over :8453 WSS — the silent half-dead class (node online, IPFS
 *  inert, zero console errors). The open now races a 5s deadline
 *  and falls back to the SAME in-memory stores the catch path
 *  already used (seed-for-session only); a late-landing IDB open
 *  is closed again so it cannot leak a second live store. Native
 *  fast path unchanged: a healthy IDB opens in ms and the timer
 *  is cleared. */
export const IDB_STORE_OPEN_DEADLINE_MS = 5_000;

export function indexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export async function withStoreOpenDeadline<T>(
  open: Promise<T>,
  deadlineMs: number = IDB_STORE_OPEN_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      open,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`indexedDB store open timed out after ${deadlineMs}ms`)), deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** #29953727: Helia STOP deadline — the teardown leg of the
 *  store→mount→walk deadline chain (#29953720/#29953724/#29953725).
 *  `IpfsSeedHandle.stop()` awaited `helia.stop()` unbounded, and
 *  netClient's teardown awaits THAT before `node.stop()` in its
 *  finally — one hung Helia stop (wedged Bitswap broker / IDB close
 *  that never settles) stranded the SHARED libp2p node forever:
 *  transports keep running, a ghost peer advertises listens behind
 *  every React remount, zero console errors (the same silent
 *  half-dead class, now on the way DOWN). Healthy stops land in
 *  ms; past the deadline we warn and resolve so teardown proceeds
 *  to `node.stop()` (which actually kills the transports — Helia
 *  never stops our BYO node). Never throws: a rejecting stop is
 *  swallowed exactly as the old `.catch(() => undefined)` callers
 *  did. Timer unref'd so a test/shutdown race never keeps a
 *  process alive. */
export const HELIA_STOP_DEADLINE_MS = 10_000;

export async function withHeliaStopDeadline(
  stop: () => Promise<void>,
  deadlineMs: number = HELIA_STOP_DEADLINE_MS,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(stop),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          console.warn(`[ipfsSeed] helia stop timed out after ${deadlineMs}ms — proceeding with libp2p teardown (gameplay node stop continues)`);
          resolve();
        }, deadlineMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } catch { /* a rejecting/throwing stop must never strand teardown */ }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** #29953724: Helia mount deadline + retry wrapper. The IDB open deadline (#29953720) closed the store leg, but `startIpfsSeed`
 *  itself remains a chain of unbounded awaits (dynamic imports,
 *  `withBitswap(...).start()`) whose caller swallowed any failure
 *  with `.catch(() => undefined)` and NEVER retried — one transient
 *  chunk-load / broker-start hang = no Bitswap handler, no seeding
 *  walk, pill stuck at `IPFS idle` while gameplay ran fine over
 *  `:8453` WSS (the same silent half-dead class as #29953720, one
 *  layer up). Now: each attempt races `HELIA_MOUNT_DEADLINE_MS`;
 *  a timeout stops the late-landing handle's Helia (never the BYO
 *  libp2p node — upstream `helia.stop()` never stops our node,
 *  see startIpfsSeed) so a late mount cannot leak a second
 *  Bitswap handler onto the node, then retries with the same
 *  stopped-check discipline as seedWithRetries (inter-attempt pause
 *  through the shared abortable `retryPause` since #29953761).
 *  Fire-and-forget
 *  friendly: resolves with the handle on success, resolves null on
 *  exhaustion (never throws). */
export const HELIA_MOUNT_DEADLINE_MS = 60_000;

/** #29953737: per-leg bound for startIpfsSeed's three dynamic-import
 *  legs (Helia modules, IDB stores, memory stores). The outer mount
 *  race (#29953724, 60s) bounds the WHOLE attempt, but a hung import
 *  leg consumed that entire budget with zero fallback: a stalled
 *  `blockstore-idb` chunk fetch never reached the in-memory fallback
 *  (#29953720), so Bitswap died for the session instead of degrading
 *  to seed-for-session. 15s = the seed-leg budget (#29953730): a
 *  healthy chunk lands in ms on any connection that can load the
 *  game at all; expiry falls through to the next leg (memory stores)
 *  or the outer retry, never to a stranded attempt. `.start()` is
 *  deliberately NOT wrapped here — a late-landing handle must reach
 *  the outer mount watcher, which stops it (#29953724). */
export const HELIA_IMPORT_DEADLINE_MS = 15_000;

export interface HeliaMountRetryOptions {
  /** Max mount attempts (default 3). */
  maxAttempts?: number;
  /** Pause between attempts (default 15s). */
  retryDelayMs?: number;
  /** Per-attempt mount deadline (default HELIA_MOUNT_DEADLINE_MS). */
  deadlineMs?: number;
  /** Stop retrying/mounting when true (netClient stopped flag). */
  isStopped?: () => boolean;
}

export async function mountHeliaWithDeadline<T extends { stop(): Promise<void> } | unknown>(
  mountOnce: () => Promise<T>,
  opts: HeliaMountRetryOptions = {},
): Promise<T | null> {
  const maxAttempts = Math.max(1, Math.floor(opts.maxAttempts ?? 3));
  const delayMs = Math.max(0, opts.retryDelayMs ?? 15_000);
  const deadlineMs = Math.max(1, opts.deadlineMs ?? HELIA_MOUNT_DEADLINE_MS);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.isStopped?.()) return null;
    const mountPromise = mountOnce();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const handle = await Promise.race([
        mountPromise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`helia mount timed out after ${deadlineMs}ms`)), deadlineMs);
          (timer as { unref?: () => void }).unref?.();
        }),
      ]);
      if (timer !== undefined) clearTimeout(timer);
      if (opts.isStopped?.()) {
        void Promise.resolve(handle as { stop?: () => Promise<void> })
          .then((h) => (h?.stop ? withHeliaStopDeadline(() => h.stop!()) : Promise.resolve()))
          .catch(() => undefined);
        return null;
      }
      return handle;
    } catch (err) {
      if (timer !== undefined) clearTimeout(timer);
      // Timed-out attempt may still land late: stop its Helia best-
      // effort so it cannot register a second Bitswap handler, but
      // NEVER stop early (in-time success already returned). If the
      // attempt rejected fast, mountPromise is settled — the late
      // handler below is a no-op re-stop only on the timeout path,
      // gated by the same promise identity via .then pass-through.
      void mountPromise
        .then((h) => (h as { stop?: () => Promise<void> } | null)?.stop ? withHeliaStopDeadline(() => (h as { stop: () => Promise<void> }).stop()) : Promise.resolve())
        .catch(() => undefined);
      const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      console.warn(`[ipfsSeed] helia mount attempt ${attempt}/${maxAttempts} failed (${msg.slice(0, 200)}) — ${attempt < maxAttempts ? 'retrying' : 'giving up (gameplay continues WSS-only)'}`);
      if (attempt >= maxAttempts || opts.isStopped?.()) return null;
      // #29953761: the mount retry pause was the last plain-setTimeout
      // inter-attempt sleep (the walk retry got the abortable
      // `retryPause` in #29953760; this twin was missed — a stop
      // flipped during the 15s mount pause was only honoured after
      // it elapsed, and the loop-top check below then returned null
      // anyway, so the only cost was paying the full pause on the
      // teardown path). Pause through the shared abortable helper;
      // the loop-top isStopped re-check then returns null without
      // mounting again.
      await retryPause(delayMs, opts.isStopped);
    }
  }
  return null;
}

/**
 * Create Helia (+ Bitswap + HTTP gateway broker) sharing an EXISTING,
 * already-started libp2p node — BUG-15 fix (QA @3d68165 suspect #1).
 *
 * Before: netClient awaited `startIpfsSeed(libp2pOptions)` — which
 * awaited dynamic imports, IDB open and the WHOLE Helia startup —
 * before registering `peer:connect` or dialling bootstrap, so under
 * host load the dial/discovery flow started 20-50s late and two-peer
 * meshes timed out (4/4 red). Now netClient creates+starts the plain
 * libp2p node FIRST (dialBootstrap/pubsub peer-discovery run
 * immediately) and calls this in the background; Helia mounts onto
 * that SAME node via the upstream BYO-node pattern documented in
 * @helia/libp2p/routing.js (`libp2pRouting(node)` — "Use it directly
 * when you create the libp2p node yourself, and do not combine it
 * with withLibp2pLight"): pass `libp2pRouting(node)` as a router,
 * expose the node as `helia.libp2p` + `components.libp2p` (Helia's
 * components object is shared by reference with every broker —
 * @helia/bitswap reads `components.libp2p` at construction), then
 * `withHTTP` + `withBitswap` + `helia.start()`. Bitswap's
 * `Network.start()` registers its protocol handler on the running
 * node and fires `peer:connected` for existing connections, so
 * seeding attaches to peers that connected before Helia finished.
 *
 * Identity note: withLibp2pLight previously loaded/created the
 * peer key from our IDB datastore; a self-created node generates an
 * EPHEMERAL Ed25519 key per page load (libp2p createLibp2p default).
 * Ephemeral peerIds are fine here: relay reservations and gossipsub
 * membership are per-session anyway, and nothing pins our PeerId
 * across reloads. The datastore is still ours alone (pins/keychain).
 *
 * Dynamically imports Helia so it stays out of the first-paint bundle
 * (its own vendor chunk). Never throws for store unavailability:
 * falls back to in-memory stores (seed-for-session only). Throws
 * only if Helia itself fails to start — the caller keeps the plain
 * libp2p node running regardless (gameplay never depends on IPFS).
 */
export async function startIpfsSeed(
  node: Libp2p,
  stats: IpfsSeedStats,
  release?: { car: ReturnType<typeof releaseCarBroker>; connectedPlayers: () => ReturnType<Libp2p['getPeers']> },
): Promise<IpfsSeedHandle> {
  const [{ createHeliaLight }, { libp2pRouting }, { withBitswap }, { withHTTP }] = await withSeedLegDeadline(() => Promise.all([
    import('helia/light'),
    import('@helia/libp2p/light'),
    import('@helia/bitswap'),
    import('@helia/http'),
  ]), HELIA_IMPORT_DEADLINE_MS);

  let blockstore: object;
  let datastore: object;
  try {
    if (!indexedDbAvailable()) throw new Error('indexedDB unavailable on this engine');
    const [{ IDBBlockstore }, { IDBDatastore }] = await withSeedLegDeadline(() => Promise.all([
      import('blockstore-idb'),
      import('datastore-idb'),
    ]), HELIA_IMPORT_DEADLINE_MS);
    blockstore = new IDBBlockstore('tank2tank-blocks');
    datastore = new IDBDatastore('tank2tank-datastore');
    const openPromise = Promise.all([
      (blockstore as { open(): Promise<void> }).open(),
      (datastore as { open(): Promise<void> }).open(),
    ]);
    try {
      await withStoreOpenDeadline(openPromise);
    } catch (openErr) {
      // #29953720: close a late-landing open so the abandoned IDB
      // stores cannot leak as a second live store behind the
      // memory fallback below.
      void openPromise
        .then(async () => {
          await Promise.allSettled([
            (blockstore as { close?(): Promise<void> }).close?.() ?? Promise.resolve(),
            (datastore as { close?(): Promise<void> }).close?.() ?? Promise.resolve(),
          ]);
        })
        .catch(() => undefined);
      throw openErr;
    }
  } catch (storeErr) {
    console.warn('[ipfsSeed] persistent stores unavailable/slow — in-memory stores (session-only seeding):', storeErr);
    const [{ MemoryBlockstore }, { MemoryDatastore }] = await withSeedLegDeadline(() => Promise.all([
      import('blockstore-core'),
      import('datastore-core'),
    ]), HELIA_IMPORT_DEADLINE_MS);
    blockstore = new MemoryBlockstore();
    datastore = new MemoryDatastore();
  }

  const counted = countingBlockstore(blockstore, stats) as never;
  const gatewayOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
  // BUG-2 root cause #5 (live-proven 2026-12-14): the trustless-gateway
  // broker filters providers through `filterNonHTTPMultiaddrs`
  // (@helia/trustless-gateway-client utils.js) with defaults
  // `allowInsecure=false, allowLocal=false` — an http:// or loopback
  // same-origin gateway (Kubo :8181 http, Tailscale :8452 https to a
  // private name) is FILTERED OUT before any fetch, so every walk
  // block dies with LoadBlockFailedError and fetched stays 0. The
  // recGateways fallback router returns the same-origin URL as a
  // multiaddr provider, which the filter then drops. Passing
  // allowInsecure+allowLocal through withHTTP's init (forwarded to
  // trustlessGatewayBlockBroker) admits ONLY that same-origin gateway
  // as a BLOCK source — no third party gains block trust. On public
  // https gateways these flags are no-ops (https+public passes).
  // #29953750 (public-fleet directive 2026-12-15 ~14:25 CET):
  // `delegatedRouters` is NO LONGER empty — `https://delegated-ipfs.dev`
  // (IPFS Foundation someguy-backed routing/v1) is wired AFTER the
  // same-origin gateway path as a fallback Helia router, so a browser
  // can ask the public network "who provides CID X?" instead of only
  // knowing skyloft + connected peers. Upstream facts (verified in
  // installed @helia/http@4.1.1 sources + npm): its DEFAULT
  // delegatedRouters IS `['https://delegated-ipfs.dev']`, implemented
  // via `@helia/delegated-routing-client` →
  // `@helia/delegated-routing-v1-http-api-client` (the client lib the
  // directive named as `@helia/delegated-routing-v1-http-api` — that
  // exact name 404s on npm; the maintained chain above IS the
  // upstream implementation, already a transitive dep of @helia/http,
  // so no new direct dependency). The client is internally
  // deadline-gated (default 30s AbortSignal per request, client.js
  // `defaultValues.timeout`) and `withHTTP` only REGISTERS routers —
  // a dead/slow delegated endpoint degrades through the fallback
  // router chain, never strands boot or seeding (NO_FATAL-style).
  // Order note: `withHTTP` appends delegated routers AFTER our
  // `libp2pRouting(node)` router (routers consulted in registration
  // order) and the same-origin recursive gateway stays the fallback
  // router — skyloft-gateway first, fleet second, exactly the
  // directive's ordering. Live-probed 2026-12-15: delegated query
  // returns providers for a known public CID; our game CID 404s at
  // cid.contact (nobody announced it yet — see MEMORY).
  const heliaLight = createHeliaLight({
    blockstore: counted,
    datastore: datastore as never,
    // BYO-node (BUG-15): route provider/peer lookups through OUR
    // already-running node; expose it where @helia/bitswap reads it
    // (`components.libp2p` at broker construction, `helia.libp2p`
    // for @helia/libp2p consumers). Do NOT also add withLibp2pLight
    // — upstream warns that creates a SECOND, separate node.
    routers: release ? [] : [libp2pRouting(node) as never],
    components: { libp2p: node } as never,
  });
  Object.defineProperty(heliaLight, 'libp2p', {
    configurable: true,
    enumerable: true,
    value: node,
  });
  const helia = await withBitswap(
    release ? heliaLight as never : withHTTP(heliaLight as never, {
      recursiveGateways: gatewayOrigin ? [gatewayOrigin] : [],
      delegatedRouters: ['https://delegated-ipfs.dev'],
      allowInsecure: true,
      allowLocal: true,
    }),
    { runOnLimitedConnections: !release, maxOutboundStreams: 16 },
  ).start();

  // BUG-2 audit fix: honest wire-level served counter (see above).
  installBitswapServedCounter(helia, stats);
  // JOINING DIAGNOSTICS (#29953767): gateway-vs-Bitswap fetch split
  // for the joining panel (see installFetchSourceTap). Installed
  // next to the served counter — same feature-detect discipline.
  if (release) {
    // Use the upstream Bitswap session API to request release blocks only
    // from existing direct players. A normal Bitswap want goes to all peers,
    // including Kubo, and bulk transfers over its relay consume host egress.
    type Retrieve = typeof release.car.retrieve;
    const { blockBrokers } = helia as unknown as { blockBrokers: Array<{
      name: string;
      retrieve: Retrieve;
      createSession(options: { providers: CID[]; minProviders: number; maxProviders: number }): { retrieve: Retrieve };
    }> };
    const bitswap = blockBrokers.find((broker) => broker.name === 'bitswap');
    if (bitswap) {
      bitswap.retrieve = async (cid, options) => {
        const until = Date.now() + 5000;
        let peers = release.connectedPlayers();
        while (!peers.length && !options?.signal?.aborted && Date.now() < until) {
          await retryPause(RETRY_POLL_MS);
          peers = release.connectedPlayers();
        }
        options?.signal?.throwIfAborted();
        if (!peers.length) throw new Error('No direct release peers');
        peers = peers.slice(0, 3);
        return bitswap.createSession({
          providers: peers.map((peer) => peer.toCID()),
          minProviders: 1,
          maxProviders: peers.length,
        }).retrieve(cid, options);
      };
    }
    helia.addBlockBroker(release.car);
  }
  installFetchSourceTap(helia, stats);
  return {
    helia: helia as unknown,
    node,
    stats,
    stop: async () => {
      // #29953727: bounded — a hung helia.stop() must never strand
      // netClient teardown before node.stop() (ghost peer). See
      // withHeliaStopDeadline. Never throws.
      await withHeliaStopDeadline(() => (helia as unknown as { stop(): Promise<void> }).stop());
    },
  };
}

/** Re-announce every block of a page-CID walk to Bitswap peers
 *  (BUG-2 audit fix). `Bitswap.notify`/`broker.announce` only pushes
 *  to peers CONNECTED at call time (`peerWantLists.receivedBlock`
 *  iterates current ledgers), so a one-shot announce at walk time
 *  misses every peer that connects later — QA's `seeded=1 served=0`
 *  on the second gateway peer. Re-firing on each `peer:connect`
 *  (wired in netClient via `announceToBitswapPeers`) closes that.
 *  Time-boxed + never throws: a hung broker must not stall connects.
 *  Lane-0 #29953754: the timeout timer is CLEARED on settle (the
 *  #29953730 pin-drain lesson — an uncleared 15s timer fired into an
 *  already-settled race on every peer:connect re-announce and kept
 *  test/node processes alive past their real work).
 */
export async function announceToBitswapPeers(
  helia: unknown,
  cids: readonly unknown[],
  timeoutMs = 15_000,
): Promise<void> {
  try {
    const h = helia as {
      blockBrokers?: Array<{ announce?(cid: unknown): Promise<void> }>;
      blocks?: { announce?(cid: unknown): Promise<void> };
    };
    const brokers = h.blockBrokers ?? [];
    if (cids.length === 0 || (brokers.length === 0 && !h.blocks?.announce)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(cids.flatMap((cid) => [
          ...brokers.map((b) => b.announce?.(cid)?.catch(() => undefined)),
          h.blocks?.announce?.(cid)?.catch(() => undefined),
        ])),
        new Promise((res) => {
          timer = setTimeout(res, timeoutMs);
          (timer as { unref?: () => void }).unref?.();
        }),
      ]).catch(() => undefined);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  } catch { /* announce is best-effort */ }
}

/** Broker names that fetch over HTTP (gateway) rather than the
 *  mesh. @helia/http's broker is `name: 'http'` (trustless-gateway
 *  block broker); matched by name so this stays a no-op the day
 *  upstream renames it. */
const HTTP_BROKER_NAMES = new Set(['http', 'trustless-gateway', 'release-car']);

/** BUG-2 live-half root cause #7 (node-probe proven 2026-12-15,
 *  @helia/bitswap 4.0.22 + helia 7.2.1): Helia's `NetworkedStorage`
 *  races EVERY retrieving broker (`Promise.any` in
 *  `raceBlockRetrievers`, helia storage.js) — on a gateway page
 *  that means a peer fetching a block races our same-origin HTTP
 *  gateway against Bitswap peers, and the gateway (ms away) almost
 *  always wins. Result: `fetched` climbs on every peer, `served`
 *  stays 0 forever, and no browser ever adopts blocks from another
 *  browser — Browser-to-Browser seeding is dead even though the
 *  walk, announce and Bitswap serve path all work (node probe:
 *  B fetched A's block over Bitswap in 36-55ms with AND without
 *  announce — announce is notify-only-to-wanters upstream, so it
 *  was never the gating factor).
 *
 *  Fix: once the page DAG walk has landed (the ONLY gateway fetch
 *  this client needs — everything after is adoption/serving), drop
 *  the HTTP broker(s) from `helia.blockBrokers`. That array is held
 *  BY REFERENCE by NetworkedStorage (`this.blockBrokers =
 *  components.blockBrokers`, the same array instance as
 *  `helia.blockBrokers`), so splicing in place is visible to every
 *  subsequent retrieval: post-walk block fetches MUST come over
 *  Bitswap from connected peers — which is the zero-overload
 *  design. Bitswap is never removed; if no HTTP broker is present
 *  (or the shape changed upstream) this is a no-op. Feature-
 *  detected + never throws: a shape change degrades to today's
 *  race (honest served=0), never to a broken client. Returns the
 *  number of brokers removed (0 = no-op). */
export function dropHttpBlockBrokers(helia: unknown): number {
  try {
    const brokers = (helia as { blockBrokers?: unknown })?.blockBrokers;
    if (!Array.isArray(brokers)) return 0;
    let removed = 0;
    for (let i = brokers.length - 1; i >= 0; i--) {
      const name = (brokers[i] as { name?: unknown })?.name;
      if (typeof name === 'string' && HTTP_BROKER_NAMES.has(name)) {
        brokers.splice(i, 1);
        removed += 1;
      }
    }
    return removed;
  } catch { return 0; }
}

/** JOINING DIAGNOSTICS (#29953767): broker `retrieve` source tap.
 *  The blockstore put-tap in countingBlockstore sees every landed
 *  block but not WHICH broker fetched it; the source lives on the
 *  broker edge. @helia/interface's BlockBroker contract is
 *  `retrieve(cid, options?) -> Promise<Uint8Array>` (bitswap
 *  block-broker.d.ts + trustless-gateway broker.js, verified against
 *  the installed @helia/bitswap@4.0.22 / @helia/trustless-gateway-
 *  client@1.0.9 sources): wrapping each broker's `retrieve` and
 *  counting RESOLVED values attributes exactly the blocks that
 *  entered the store (NetworkedStorage puts a resolved retrieve
 *  result; a rejection puts nothing). Gateway brokers are the HTTP
 *  names in HTTP_BROKER_NAMES (above); every other broker counts
 *  as bitswap/mesh. Feature-detected +
 *  total: a broker without a `retrieve` function is skipped, a
 *  throwing byte-count never breaks the fetch (the wrapper is
 *  pass-through), and re-installing is a no-op (flag on the
 *  wrapper). Returns the number of brokers tapped. */
export function installFetchSourceTap(helia: unknown, stats: IpfsSeedStats): number {
  let tapped = 0;
  try {
    const brokers = (helia as { blockBrokers?: unknown })?.blockBrokers;
    if (!Array.isArray(brokers)) return 0;
    for (const broker of brokers as Array<{ name?: unknown; retrieve?: unknown }>) {
      const orig = broker?.retrieve;
      if (typeof orig !== 'function') continue;
      if ((orig as { __t2tSourceTap?: boolean }).__t2tSourceTap) continue;
      const isGateway = typeof broker.name === 'string' && HTTP_BROKER_NAMES.has(broker.name);
      const wrapped = async function (this: unknown, ...args: unknown[]): Promise<Uint8Array> {
        const out = (await (orig as (...a: unknown[]) => Promise<Uint8Array>).apply(this, args)) as Uint8Array;
        try {
          const bytes = out?.byteLength ?? 0;
          if (isGateway) {
            stats.blocksFetchedGateway = (stats.blocksFetchedGateway ?? 0) + 1;
            stats.bytesFetchedGateway = (stats.bytesFetchedGateway ?? 0) + bytes;
          } else {
            stats.blocksFetchedBitswap = (stats.blocksFetchedBitswap ?? 0) + 1;
            stats.bytesFetchedBitswap = (stats.bytesFetchedBitswap ?? 0) + bytes;
          }
        } catch { /* counter must never break a fetch */ }
        return out;
      } as typeof orig & { __t2tSourceTap?: boolean };
      wrapped.__t2tSourceTap = true;
      broker.retrieve = wrapped;
      tapped += 1;
    }
  } catch { /* feature-detect: never throw into Helia startup */ }
  return tapped;
}

/** Re-fire Bitswap's `peer:connected` for every peer we are ALREADY
 *  connected to, right after Helia mounts (BUG-2 live-half, proven
 *  2026-12-15 by tests/prod-kubo-bitswap.spec.ts diag): BUG-15 moved
 *  Helia mounting to AFTER the libp2p node starts, so connections +
 *  identify completed BEFORE Bitswap's topology registered. The
 *  registrar only notifies topologies on NEW identifies
 *  (`_onPeerIdentify` — registrar.js), and `Network.start()`'s
 *  existing-connection sweep fires `peer:connected` synchronously
 *  BEFORE `peerConnected` can `this.peers.set(...)` — the
 *  `sendMessage` inside races the sweep and its registration lands
 *  in a lost-update (wantlist broadcast then iterates an empty
 *  `this.peers` map forever: wants are never sent, served stays 0,
 *  no error anywhere). Re-dispatching `peer:connected` once mounted
 *  (and on each walk retry) replays the full wantlist to every
 *  current peer through the upstream `peerConnected` handler.
 *  Feature-detected like the served tap: unknown shape => no-op. */
export function kickBitswapPeers(helia: unknown, node: Libp2p): number {
  try {
    const h = helia as { blockBrokers?: Array<{ bitswap?: { network?: { safeDispatchEvent?: (t: string, o: unknown) => boolean } } }> };
    const network = h.blockBrokers?.find((b) => typeof b?.bitswap?.network?.safeDispatchEvent === 'function')?.bitswap?.network;
    if (!network) return 0;
    let kicked = 0;
    for (const conn of node.getConnections()) {
      try {
        if (network.safeDispatchEvent?.('peer:connected', { detail: conn.remotePeer })) kicked += 1;
      } catch { /* one bad conn must not stop the sweep */ }
    }
    return kicked;
  } catch { return 0; }
}

/** CIDs the last walk has PROVEN stored so far, kept so netClient
 *  can re-announce them on later peer connects. Grows incrementally
 *  during the walk (BUG-2 live half): a peer connecting mid-walk is
 *  announced exactly the blocks already in the store, and can start
 *  fetching/serving them before the DAG walk completes.
 *  Module-level (one page = one seed); reset per walk. */
let lastWalkedCids: unknown[] = [];
export function lastSeededCids(): readonly unknown[] { return lastWalkedCids; }

/** Retry wrapper around `seedCurrentPage` (BUG-2 live-half, proven
 *  in tests/prod-kubo-bitswap.spec.ts): the walk used to run exactly
 *  ONCE with a 60s deadline. A peer whose Helia mount is slow
 *  (host load) and whose Bitswap peers connect after that window
 *  timed out its root ls+cat, never landed the root, and NEVER
 *  retried — seeded stayed 0 forever even with a seeder connected.
 *  That is precisely the late-joiner topology BUG-2 exists for
 *  (adopt blocks from peers), so the walk now retries until the
 *  DAG is complete (`seeded && !walkIncomplete`), the attempt
 *  budget is spent, or the client stops. Already-landed blocks
 *  make re-walks cheap (local-store hits, no refetch), and a
 *  partial walk keeps the HTTP broker (see seedCurrentPage), so
 *  retries can still fall back to the gateway when it is reachable.
 *  Fire-and-forget friendly: resolves when done/gave up, never throws. */
export interface SeedRetryOptions extends SeedWalkOptions {
  /** Max walk attempts (default 8 ≈ 10min worst case incl. delays). */
  maxAttempts?: number;
  /** Pause between attempts (default 15s). */
  retryDelayMs?: number;
  /** Stop retrying when true (netClient passes its stopped flag). */
  isStopped?: () => boolean;
}

/** #29953760: abortable retry pause shared by the seed walk retry.
 *  Slice width bounds stop latency; the TOTAL pause stays `delayMs`
 *  when never stopped. Exported for tests. */
export const RETRY_POLL_MS = 250;
export async function retryPause(delayMs: number, isStopped?: () => boolean): Promise<void> {
  if (!(delayMs > 0)) return;
  if (!isStopped) { await new Promise((res) => setTimeout(res, delayMs)); return; }
  let elapsed = 0;
  while (elapsed < delayMs) {
    if (isStopped()) return;
    const slice = Math.min(RETRY_POLL_MS, delayMs - elapsed);
    await new Promise((res) => setTimeout(res, slice));
    elapsed += slice;
  }
}

export async function seedWithRetries(
  helia: unknown,
  stats: IpfsSeedStats,
  cidStr: string | null,
  opts: SeedRetryOptions = {},
): Promise<void> {
  if (!cidStr || !helia) return;
  const maxAttempts = Math.max(1, Math.floor(opts.maxAttempts ?? 8));
  const delayMs = Math.max(0, opts.retryDelayMs ?? 15_000);
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // #29953760: a stop flipped DURING the retry pause must not start
    // another walk (the post-walk check below runs before the pause,
    // so without this guard the pause returning early still walked
    // once more). Attempt 1 always walks (one-walk-then-honour-stop
    // semantics, matching the pre-existing isStopped test).
    if (attempt > 1 && opts.isStopped?.()) return;
    try { await seedCurrentPage(helia, stats, cidStr, opts); } catch { /* seedCurrentPage never throws by design; belt-and-braces */ }
    if (stats.seeded && !stats.walkIncomplete) return;
    if (attempt >= maxAttempts || opts.isStopped?.()) return;
    console.info('[ipfsSeed] walk incomplete (seeded=', stats.seeded, 'landed=', stats.blocksSeeded, '), retry', attempt + 1, '/', maxAttempts);
    // Lane-0 #29953760: the retry pause is now abortable on stop — a
    // plain setTimeout here kept a stopped/disposed client (or a test
    // process) alive for the full delay with nothing to wake it. Poll
    // `isStopped` in short slices so the pause resolves within
    // RETRY_POLL_MS of a stop; when no isStopped is supplied the poll
    // never fires and the pause is exactly today's delayMs.
    await retryPause(delayMs, opts.isStopped);
  }
}

export interface SeedWalkOptions {
  /** Walk raw IPLD links for releases that already package every block. */
  blockDag?: boolean;
  /** Stop STARTING new node fetches after this budget (in-flight
   *  nodes settle on their own per-node timeout). Default 60_000 —
   *  well inside QA/E2E observation windows, unlike the old
   *  unbounded walk that was still on block 21 at 126s. */
  deadlineMs?: number;
  /** Called as each CID lands (netClient refreshes HUD counters). */
  onProgress?: () => void;
  /** #29953725: absolute bound for one walk attempt incl. in-flight
   *  nodes (default `deadlineMs + WALK_HARD_GRACE_MS`). */
  hardDeadlineMs?: number;
  /** #29953730: bound for the entry dynamic imports (default
   *  `SEED_LEG_DEADLINE_MS`). They precede the walk clock, so a
   *  hung chunk load otherwise strands the retry chain. */
  importDeadlineMs?: number;
  /** #29953752: bound for one node's ls/cat iterator leg (default
   *  `PER_NODE_TIMEOUT_MS`). The per-node AbortSignal is only a
   *  request — a broker that ignores it strands the leg's
   *  concurrency slot past the walk hard deadline; the iterator
   *  race below frees the slot at this budget \u2014 the same number
   *  the signal already promised. */
  perNodeDeadlineMs?: number;
  /** #29953755: bound for the post-walk pin drain (default 20_000).
   *  Now runs AFTER the HTTP-broker drop (see seedCurrentPage) and is
   *  bookkeeping only — pin failure/hang never blocks `seeded`, the
   *  drop, or the announce. */
  pinDeadlineMs?: number;
}

const PER_NODE_TIMEOUT_MS = 30_000;
const DEFAULT_WALK_DEADLINE_MS = 60_000;
const WALK_CONCURRENCY = 4;
/** #29953725: hard bound on one walk attempt. The soft `deadlineMs`
 *  only gates STARTING new node fetches ("in-flight nodes settle on
 *  their own per-node timeout") — but a node fetch that ignores its
 *  30s signal (a hung gateway/Bitswap retrieval racing a wedged
 *  broker) never settles, so `while (queue.length || active>0)`
 *  waited forever: seedWithRetries never reached attempt 2, the HTTP
 *  broker was never dropped, seeded stayed 0 with zero errors —
 *  the silent half-dead class one layer below the mount deadline
 *  (#29953724). The drain loop now races a hard deadline
 *  (`deadlineMs + WALK_HARD_GRACE_MS` by default): on expiry the
 *  walk resolves `walkIncomplete` with whatever landed, late nodes
 *  settle into the shared landed set harmlessly, and the retry
 *  wrapper gets its next attempt. */
export const WALK_HARD_GRACE_MS = PER_NODE_TIMEOUT_MS;

/** #29953752: hard deadline for ONE unixfs/blockstore iterator leg
 *  (`for await (const x of fs.ls/cat(...))`). The walk hard deadline
 *  (#29953725) bounds the DRAIN loop, but a leg whose generator
 *  ignores its 30s AbortSignal (wedged gateway/Bitswap retrieval on
 *  a WT-less Safari) never settles: walkNode never returns, its
 *  concurrency slot (of 4) stays occupied for the WHOLE session,
 *  and `spawn`'s `.finally(pump)` never fires \u2014 with 4 such legs
 *  the walk permanently stalls while reporting `active>0` until the
 *  retry wrapper's next attempt spawns a SECOND walk on top of the
 *  zombies. This race frees the slot at the per-node budget:
 *  collected-so-far entries/chunks are dropped (leg resolves as
 *  failed \u2014 same shape as `lsFailed`), the late iterator gets a
 *  noop catch so its eventual rejection never surfaces unhandled,
 *  and the abandoned generator is left to settle on its own.
 *  Pure race, unit-testable with injected iterables. */
export async function withIteratorDeadline<T>(
  drain: () => Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const workP = Promise.resolve().then(drain);
  workP.catch(() => undefined); // late rejection after the deadline: swallow
  try {
    return await Promise.race([
      workP,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const e = new Error(`seed iterator leg timed out after ${ms}ms`);
          e.name = 'SeedIteratorTimeoutError';
          reject(e);
        }, ms);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** #29953730: deadline race for the seed walk's NON-walk legs.
 *  The walk's own hard deadline (#29953725) bounds the drain loop,
 *  but the legs BEFORE the walk starts (`startedAt` has not even
 *  been stamped) and AFTER it ends (pin drain, announce) sat
 *  outside it: `seedCurrentPage` sits behind `seedWithRetries`,
 *  whose callers `await` EACH attempt — one hung dynamic import
 *  (a stalled chunk fetch on a flaky mobile connection, Safari-
 *  class) or one hung pin-drain generator leg stranded the whole
 *  retry chain forever, HTTP broker never dropped, zero errors
 *  (the same silent half-dead class, one layer above the walk).
 *  Races `work` against `ms`; on expiry REJECTS with a named
 *  `SeedDeadlineTimeoutError` (the caller's existing outer catch
 *  logs it at info level — `seedCurrentPage` never throws to its
 *  callers). REJECTIONS of `work` itself propagate unchanged.
 *  Late settlements are harmless: a late import only resolves a
 *  promise nobody awaits (modules are singletons), a late pin
 *  drain only iterates a generator nobody reads. Timer unref'd,
 *  cleared on settle. Pure race, unit-testable with injected fns. */
export const SEED_LEG_DEADLINE_MS = 15_000;

export async function withSeedLegDeadline<T>(
  work: () => Promise<T>,
  ms: number = SEED_LEG_DEADLINE_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // #29953736: same race as the original, plus attach a noop catch to the
  // work promise so a late rejection after the deadline cannot surface as an
  // unhandled rejection. Work starts via Promise.resolve().then(work) below;
  // the race arm is the only settlement observed once the deadline wins.
  const workP = Promise.resolve().then(work);
  workP.catch(() => undefined);
  try {
    return await Promise.race([
      workP,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const e = new Error(`seed leg timed out after ${ms}ms`);
          e.name = 'SeedDeadlineTimeoutError';
          reject(e);
        }, ms);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
  opts: SeedWalkOptions = {},
): Promise<void> {
  if (!cidStr || !helia) return;
  try {
    // #29953730: bound the entry imports — they run BEFORE `startedAt`
    // exists, so the walk hard deadline cannot see a hung chunk.
    const [{ CID }, { unixfs }] = await withSeedLegDeadline(() => Promise.all([
      import('multiformats/cid'),
      import('@helia/unixfs'),
    ]), opts.importDeadlineMs ?? SEED_LEG_DEADLINE_MS);
    const h = helia as {
      pins: { add(cid: unknown): AsyncIterable<unknown> };
      blockBrokers?: Array<{ announce?(cid: unknown, options?: unknown): Promise<void> }>;
      // legacy shape guard: older builds exposed blocks.announce
      blocks?: { announce?(cid: unknown, options?: unknown): Promise<void> };
    };
    const root = CID.parse(cidStr);
    stats.cid = cidStr;
    stats.walkIncomplete = true;
    // #29953722: @helia/unixfs compiles a LOOKBEHIND regex per fs.ls/cat
    // call (path split) — Safari <16.4 throws SyntaxError before any
    // block moves, so seeding was silently dead there (per-node catch).
    // Engines without lookbehind take the pure-blockstore DAG fetch
    // below (fetchBlockDag) which never compiles that pattern; the
    // unixfs import ... (which is static-imported by Helia itself in
    // the main chunk anyway) is skipped entirely on that path.
    const useBlockDagWalk = opts.blockDag || !regExpLookbehindAvailable();
    const fs = useBlockDagWalk ? null : unixfs(h as never);
    type BlockReader = {
      get?(cid: unknown, options?: { signal?: AbortSignal }): AsyncIterable<Uint8Array> | Promise<AsyncIterable<Uint8Array>>;
    };
    const storage = h as BlockReader & { blockstore?: BlockReader };
    const blockstore = storage.blockstore ?? storage;
    // #29953752: one budget for both the leg's AbortSignal AND its
    // iterator race \u2014 the signal is a request a wedged broker may
    // ignore; the race is the bound that actually frees the slot.
    const perNodeMs = opts.perNodeDeadlineMs ?? PER_NODE_TIMEOUT_MS;
    const drainBlock = async (cid: InstanceType<typeof CID>): Promise<Uint8Array[]> => {
      const getBlock = blockstore.get;
      if (typeof getBlock !== 'function') throw new Error('blockstore.get unavailable');
      const chunks: Uint8Array[] = [];
      // #29953752: the whole get+drain is ONE raced leg (the plain
      // `for await` over `got` was the same signal-ignoring class).
      await withIteratorDeadline(async () => {
        const got = await getBlock.call(blockstore, cid, { signal: timeoutSignal(perNodeMs) });
        for await (const chunk of got) chunks.push(chunk);
      }, perNodeMs);
      return chunks;
    };
    const concatBytes = (parts: Uint8Array[]): Uint8Array => {
      let len = 0; for (const p of parts) len += p.length;
      const out = new Uint8Array(len); let off = 0;
      for (const p of parts) { out.set(p, off); off += p.length; }
      return out;
    };

    console.info('[ipfsSeed] walk start', cidStr);
    const deadlineMs = opts.deadlineMs ?? DEFAULT_WALK_DEADLINE_MS;
    const startedAt = Date.now();
    const landed: InstanceType<typeof CID>[] = [];
    const landedSet = new Set<string>();
    const seen = new Set<string>();
    // BUG-2 live half: `seeded` + the re-announce list grow
    // INCREMENTALLY — a node counts only when its fetch actually
    // succeeded (ls/cat drained without throwing), never on the old
    // unconditional post-walk assignment. Failed/skipped nodes are
    // never announced as if stored.
    lastWalkedCids = landed;
    const markLanded = (cid: InstanceType<typeof CID>) => {
      const key = cid.toString();
      if (landedSet.has(key)) return;
      landedSet.add(key);
      landed.push(cid);
      stats.blocksSeeded = landed.length;
      if (cid.toString() === root.toString()) stats.seeded = true;
      opts.onProgress?.();
    };

    // Bounded-concurrency queue instead of unbounded Promise.all fan-
    // out: gateway fetches stay polite (4 in flight) and the deadline
    // gates STARTING new work, so the walk always ends promptly.
    let incomplete = false;
    let active = 0;
    const queue: Array<{ cid: InstanceType<typeof CID>; depth: number }> = [];
    const waiters: Array<() => void> = [];
    const wake = () => { for (const w of waiters.splice(0)) w(); };
    const pastDeadline = () => Date.now() - startedAt > deadlineMs;
    const hardDeadlineMs = Math.max(deadlineMs, opts.hardDeadlineMs ?? deadlineMs + WALK_HARD_GRACE_MS);
    const pastHardDeadline = () => Date.now() - startedAt > hardDeadlineMs;
    const walkNode = async (cid: InstanceType<typeof CID>, depth: number): Promise<void> => {
      if (depth > 8 || seen.has(cid.toString())) return;
      seen.add(cid.toString());
      if (pastDeadline()) { incomplete = true; return; }
      const children: InstanceType<typeof CID>[] = [];
      let lsYielded = false;
      let lsFailed = false;
      if (useBlockDagWalk) {
        // #29953722 fallback: fetch via the blockstore only — no
        // unixfs, no lookbehind compile. A dag-pb block (codec 0x70)
        // recurses into its links; anything else is a landed leaf.
        // Same queue/deadline/landed accounting as the unixfs walk.
        const got = await fetchBlockDag(h, cid, {
          getParsed: async (_helia, c) => {
            const bytes = concatBytes(await drainBlock(c as InstanceType<typeof CID>));
            if ((c as InstanceType<typeof CID>).code !== 0x70) return null;
            // #29953736: the lookbehind-less (Safari <16.4) fallback was the
            // last dynamic import outside #29953730's seed-leg deadline — a
            // hung dag-pb chunk fetch stranded this walkNode (and its
            // concurrency slot) forever, so the drain never reached the
            // hard-deadline exit and seedWithRetries never retried. Bound
            // it with the same race (reject → fetchBlockDag null this node).
            const { decode } = await withSeedLegDeadline(
              () => import('@ipld/dag-pb'),
              opts.importDeadlineMs ?? SEED_LEG_DEADLINE_MS,
            );
            return decode(bytes);
          },
          childCidsOf: (parsed) => {
            const links = (parsed as { Links?: Array<{ Hash?: { toString(): string } }> } | null)?.Links;
            return (links ?? []).map((l) => l.Hash).filter((x): x is { toString(): string } => !!x);
          },
        }, timeoutSignal(perNodeMs));
        if (got) {
          markLanded(cid);
          for (const c of got.children as InstanceType<typeof CID>[]) {
            if (seen.has(c.toString())) continue;
            queue.push({ cid: c, depth: depth + 1 });
          }
          wake();
        }
        return;
      }
      try {
        // #29953752: race the iterator itself \u2014 a signal-ignoring
        // wedged ls stranded this walkNode (and its concurrency
        // slot) forever. On expiry `lsFailed` below drops this
        // node's partial children and the slot frees for pump().
        await withIteratorDeadline(async () => {
          for await (const entry of fs!.ls(cid, { signal: timeoutSignal(perNodeMs) })) {
            lsYielded = true;
            if (entry.cid.toString() !== cid.toString()) children.push(entry.cid);
          }
        }, perNodeMs);
      } catch (e) { lsFailed = true; console.info('[ipfsSeed] ls failed', cid.toString().slice(0, 12), e instanceof Error ? e.name : '?');
      }
      if (children.length > 0) {
        markLanded(cid);
        for (const c of children) {
          if (seen.has(c.toString())) continue;
          queue.push({ cid: c, depth: depth + 1 });
        }
        wake();
      } else if (lsYielded || lsFailed) {
        try {
          // #29953752: same iterator race as the ls leg above \u2014 a
          // hung cat never marked the node landed nor freed the slot.
          await withIteratorDeadline(async () => {
            for await (const chunk of fs!.cat(cid, { signal: timeoutSignal(perNodeMs) })) { void chunk; }
          }, perNodeMs);
          markLanded(cid);
        } catch { /* node did not land (odd node / fetch failed): never counted, never announced */ }
      }
    };
    const spawn = (job: { cid: InstanceType<typeof CID>; depth: number }): void => {
      active += 1;
      void walkNode(job.cid, job.depth)
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          wake();
          pump();
        });
    };
    const pump = (): void => {
      while (active < WALK_CONCURRENCY && queue.length > 0) {
        if (pastDeadline()) { incomplete = true; queue.length = 0; break; }
        spawn(queue.shift()!);
      }
      wake();
    };
    queue.push({ cid: root, depth: 0 });
    pump();
    while (queue.length > 0 || active > 0) {
      if (pastDeadline() && queue.length > 0) { incomplete = true; queue.length = 0; }
      // #29953725: race the waiter against the hard deadline — a
      // hung in-flight node never wakes us, so an unraced wait here
      // strands the walk (and every seedWithRetries retry behind it)
      // forever. On expiry: resolve incomplete with the partial
      // landed set; late-settling nodes only grow `landed` (shared
      // ref), which the next retry attempt re-reads anyway.
      if (pastHardDeadline()) { incomplete = true; queue.length = 0; break; }
      let hardTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          new Promise<void>((res) => waiters.push(res)),
          new Promise<void>((res) => {
            hardTimer = setTimeout(res, Math.max(1, hardDeadlineMs - (Date.now() - startedAt)));
            (hardTimer as { unref?: () => void }).unref?.();
          }),
        ]);
      } finally {
        if (hardTimer !== undefined) clearTimeout(hardTimer);
      }
    }
    const walked = landed;
    stats.walkIncomplete = incomplete || !landedSet.has(root.toString());
    console.info('[ipfsSeed] walk done, landed=', walked.length, 'incomplete=', stats.walkIncomplete);

    // Lane-0 #29953755: drop the HTTP broker BEFORE the pin drain,
    // extending #29953754's drop-before-announce one leg further up
    // the tail. The pin drain is raced at 20s; a pin walker wedged
    // refetching from the network (WT-less Safari class) delayed
    // the gateway drop by that full budget — every concurrent
    // retrieval in that window raced the same-origin gateway and
    // won it, the exact BUG-2 serve-starvation the drop prevents.
    // BUG-2 root cause #7 gate (see below): only a COMPLETED walk
    // (walked>0, not walkIncomplete) drops — a deadline-cut partial
    // walk still needs the gateway for its unlanded remainder.
    // The splice is synchronous (ms); pinning is bookkeeping only
    // (protects blocks from GC; serving needs blocks stored +
    // announced, which the walk already did), so nothing is lost
    // by racing it after the splice.
    if (walked.length > 0 && !stats.walkIncomplete) {
      const dropped = dropHttpBlockBrokers(h);
      if (dropped > 0) console.info('[ipfsSeed] dropped HTTP block broker(s) post-walk:', dropped);
    }
    // Pinning is bookkeeping only (protects blocks from GC; serving
    // needs the blocks stored + announced, which the walk already
    // did). The pin walker re-walks the DAG through the blockstore
    // and can hang refetching from the network — time-box it and
    // never let it block `seeded`.
    // Lane-0 #29953760: the pin drain is now DETACHED too (same class
    // as #29953759's announce detachment, one leg above it). The
    // 20s pin race could not block the drop (drop lands first,
    // #29953755) or the announce (already fire-and-forget,
    // #29953759), but it still blocked seedCurrentPage's RETURN:
    // seedWithRetries awaited the pin budget on EVERY attempt —
    // including a completed walk, whose retry is then pointless —
    // and stats readers sat behind a wedged pin walker for up to
    // 20s for pure GC bookkeeping. Serving needs blocks stored +
    // announced, both of which precede this leg; nothing consumes
    // the pin result anywhere (seeded/lastWalkedCids derive from
    // markLanded alone). Detached through withSeedLegDeadline as
    // before (timer cleared on settle, late rejection swallowed by
    // its noop catch): the pin keeps its 20s bound off the return
    // path, an in-time settle still completes the bookkeeping, and
    // a hung walker costs nothing. The .catch is belt-and-braces
    // (withSeedLegDeadline rejection is already caught below via
    // the promise chain's own handler). `pinDeadlineMs` keeps its
    // meaning: the detached drain's budget.
    void withSeedLegDeadline(async () => {
      const pinGen = h.pins.add(root);
      for await (const pinned of pinGen) { void pinned; }
    }, opts.pinDeadlineMs ?? 20_000).catch((e: unknown) => {
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      console.info('[ipfsSeed] pin failed (non-fatal):', msg.slice(0, 200));
    });
    // NOTE: `seeded`/`lastWalkedCids` already reflect exactly the
    // landed nodes (see markLanded) — pin failure must NOT flip them.
    // Announce only LANDED blocks to CURRENTLY connected Bitswap
    // peers; peers connecting later are covered by per-connect
    // re-announce of lastSeededCids() (netClient) — which mid-walk
    // now contains every block landed so far.
    // BUG-2 root cause #7: after the walk, stop racing the gateway
    // against the mesh — post-walk fetches must adopt blocks from
    // Bitswap peers (see dropHttpBlockBrokers). Only when the walk
    // actually landed something: an empty walk keeps the gateway
    // broker so a later retry/seed can still use it.
    // QA @b425b33 nit: gate on walk COMPLETION, not just landed>0 —
    // a deadline-cut partial walk (walkIncomplete) still needs the
    // gateway for the unlanded remainder, and dropping it early
    // would strand those blocks for the whole session (no re-add).
    // Lane-0 #29953754: drop BEFORE the announce (and, since
    // #29953755, before the pin drain too). The drop is a
    // synchronous splice (ms); the announce is raced at 15s and the
    // pin drain at 20s. Awaiting either first meant a wedged leg
    // (Bitswap notify / pin refetch on WT-less Safari) delayed the
    // gateway drop by its full budget — every concurrent retrieval
    // in that window raced the same-origin gateway and won it,
    // starving the BUG-2 Bitswap-serve path the drop exists to
    // force. Announce is notify-to-current-peers only
    // (already-connected peers also get it via per-connect
    // re-announce), and pinning is GC bookkeeping, so racing both
    // after the splice loses nothing.
    // Lane-0 #29953759: the announce is notify-to-current-peers
    // only and already re-fires on every peer:connect (netClient) —
    // awaiting its full 15s race here only delays seedCurrentPage's
    // return (seedWithRetries' next-attempt check + stats readers)
    // behind a broker that may never settle. Fire it WITHOUT
    // awaiting: serving needs blocks stored, not announced-to-
    // current-peers (announce raced after the drop, before the pin,
    // #29953755). The promise is rejection-safe by construction
    // (announceToBitswapPeers catches internally + .catch here is
    // belt-and-braces) so the detached leg can never surface an
    // unhandled rejection.
    if (walked.length > 0) void announceToBitswapPeers(h, walked).catch(() => undefined);
  } catch (e) {
    // Seeding is best-effort (dev origin/offline): log at info level so
    // the diagnostics stay visible WITHOUT tripping the zero-console-
    // error E2E gate (`console.error` here failed prod-kubo specs).
    console.info('[ipfsSeed] seedCurrentPage failed:', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  }
}

// ---------------------------------------------------------------------------
// CDN-aware seeding + incremental upgrade prefetch (signed upgrade
// manifests, upgradeManifest.ts). Browsers loaded from Cloudflare
// Pages / a custom domain have no /ipfs/<CID> page path to seed from;
// bootstrap.json on skyloft publishes the pinned game CID as a
// fallback so those browsers can still pull & re-seed the bundle over
// Helia Bitswap. Prefetch walks a newly gossiped upgrade root in the
// background: blocks already in the local IndexedDB blockstore are
// reused (true incremental Merkle-DAG diff — only changed subtrees
// cross the wire), the walk is bounded by deadline + block budget,
// fetched CIDs are announced to Bitswap peers, and NOTHING here can
// throw into the caller (a failed prefetch just retries next gossip).

/** CIDv0 (Qm…, 46-char base58btc tail) or CIDv1-base32 (b…) shape
 *  check for fallback CIDs coming from bootstrap.json / manifests
 *  (untrusted-ish input). The brief sketched `{44}` for the Qm tail;
 *  a real CIDv0 is 46 chars and the repo's pinned root is
 *  `QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn` (46) — accept
 *  44..46 so both the sketched and real-world shapes validate while
 *  short garbage still fails. */
const FALLBACK_CID_RE = /^(Qm[1-9A-HJ-NP-Za-km-z]{44,46}|b[a-z2-7]{30,})$/;

function plausibleCidString(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 && FALLBACK_CID_RE.test(t) ? t : null;
}

/** Resolve the CID this browser should seed: the page's own CID when
 *  served from an IPFS gateway (`/ipfs/<CID>/…` or `<cid>.ipfs.…`),
 *  else a validated bootstrap fallback CID (Cloudflare Pages, custom
 *  domains, dev origins). Gateway wins over fallback; an invalid
 *  fallback (wrong shape, empty, non-string) yields null. Never throws. */
export function resolveSeedCid(
  loc: { pathname: string; hostname: string } | null | undefined,
  fallbackCid?: string | null,
): string | null {
  try {
    if (loc && typeof loc === 'object') {
      const fromPage = pageCidFromLocation({
        pathname: typeof loc.pathname === 'string' ? loc.pathname : '',
        hostname: typeof loc.hostname === 'string' ? loc.hostname : '',
      });
      if (fromPage) return fromPage;
    }
  } catch { /* fall through to the validated fallback */ }
  return plausibleCidString(fallbackCid);
}

export interface PrefetchUpgradeResult {
  ok: boolean;
  /** DAG nodes newly fetched into the local blockstore by this call
   *  (already-local blocks are reused, not counted). */
  blocksFetched: number;
  rootCid: string;
}

/** Walk a (newly gossiped) upgrade root CID into the local blockstore
 *  in the background, bounded by `deadlineMs` (default 45s) and
 *  `maxBlocks` (default 128 newly-fetched nodes); announces every
 *  fetched CID to connected Bitswap peers. Already-local blocks
 *  (unchanged UnixFS chunks from the previous bundle) are detected
 *  via `blockstore.has` and settled locally without a network fetch
 *  — that is the incremental part: a small release touches only its
 *  changed subtrees. `ok` is true only when the whole DAG is local
 *  by return (deadline/budget cutoffs and failed nodes report false
 *  with whatever did land kept + announced). NEVER throws: missing
 *  helia / invalid CID / any internal failure returns
 *  `{ ok: false, blocksFetched: <landed so far>, rootCid }`. */
export async function prefetchUpgradeCid(
  helia: unknown,
  cidStr: string,
  opts?: { deadlineMs?: number; maxBlocks?: number },
): Promise<PrefetchUpgradeResult> {
  const rootCid = typeof cidStr === 'string' ? cidStr : '';
  const fail = (blocksFetched: number): PrefetchUpgradeResult => ({ ok: false, blocksFetched, rootCid });
  try {
    if (!helia || typeof helia !== 'object' || !plausibleCidString(cidStr)) return fail(0);
    const deadlineMs = opts?.deadlineMs === undefined
      ? 45_000
      : (Number.isFinite(opts.deadlineMs) ? Math.max(0, opts.deadlineMs) : 45_000);
    const maxBlocks = opts?.maxBlocks === undefined
      ? 128
      : (Number.isFinite(opts.maxBlocks) ? Math.max(0, Math.floor(opts.maxBlocks)) : 128);
    if (deadlineMs <= 0) return fail(0);
    const startedAt = Date.now();
    const remainingMs = (): number => deadlineMs - (Date.now() - startedAt);
    const legBudget = (): number => Math.min(PER_NODE_TIMEOUT_MS, Math.max(1, remainingMs()));

    const [{ CID }, { unixfs }] = await withSeedLegDeadline(() => Promise.all([
      import('multiformats/cid'),
      import('@helia/unixfs'),
    ]), Math.min(SEED_LEG_DEADLINE_MS, Math.max(1, remainingMs())));
    type CidT = InstanceType<typeof CID>;
    const root = CID.parse(rootCid.trim()) as CidT;
    const useBlockDagWalk = !regExpLookbehindAvailable();
    const fs = useBlockDagWalk ? null : unixfs(helia as never);
    const h = helia as {
      blockstore?: { has?(cid: unknown): Promise<boolean>; get?(cid: unknown, options?: { signal?: AbortSignal }): Promise<AsyncIterable<Uint8Array>> };
      blocks?: { has?(cid: unknown): Promise<boolean> };
      has?(cid: unknown): Promise<boolean>;
      get?(cid: unknown, options?: { signal?: AbortSignal }): Promise<AsyncIterable<Uint8Array>>;
    };
    const hasLocal = async (cid: CidT): Promise<boolean> => {
      try {
        const hasFn = h.blockstore?.has ?? h.blocks?.has ?? h.has;
        if (typeof hasFn !== 'function') return false;
        return !!(await hasFn.call(h.blockstore ?? h.blocks ?? h, cid));
      } catch { return false; }
    };
    const drainBlock = async (cid: CidT): Promise<Uint8Array[]> => {
      const getBlock = h.blockstore?.get ?? h.get;
      if (typeof getBlock !== 'function') throw new Error('blockstore.get unavailable');
      const chunks: Uint8Array[] = [];
      await withIteratorDeadline(async () => {
        const got = await getBlock.call(h.blockstore ?? h, cid, { signal: timeoutSignal(legBudget()) });
        for await (const chunk of got) chunks.push(chunk);
      }, legBudget());
      return chunks;
    };
    const concatBytes = (parts: Uint8Array[]): Uint8Array => {
      let len = 0; for (const p of parts) len += p.length;
      const out = new Uint8Array(len); let off = 0;
      for (const p of parts) { out.set(p, off); off += p.length; }
      return out;
    };

    let blocksFetched = 0;
    let incomplete = false;
    const fetchedCids: CidT[] = [];
    const seen = new Set<string>();
    const queue: Array<{ cid: CidT; depth: number }> = [{ cid: root, depth: 0 }];
    // Sequential BFS: background prefetch stays polite to Bitswap
    // peers/gateway, and the deadline/budget checks before each node
    // are exact (no in-flight fan-out overshoot beyond one node).
    while (queue.length > 0) {
      if (remainingMs() <= 0) { incomplete = true; break; }
      const job = queue.shift()!;
      const key = job.cid.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      if (job.depth > 16) { incomplete = true; continue; }
      const local = await hasLocal(job.cid);
      if (!local && blocksFetched >= maxBlocks) { incomplete = true; break; }
      const lands = (wasLocal: boolean): void => {
        if (!wasLocal) { blocksFetched += 1; fetchedCids.push(job.cid); }
      };
      if (useBlockDagWalk) {
        // Safari <16.4 (no RegExp lookbehind for @helia/unixfs): same
        // pure-blockstore DAG fetch seedCurrentPage uses.
        const got = await withIteratorDeadline(async () => fetchBlockDag(h, job.cid, {
          getParsed: async (_helia: unknown, c: { toString(): string }) => {
            const bytes = concatBytes(await drainBlock(c as CidT));
            if ((c as CidT).code !== 0x70) return null;
            const { decode } = await withSeedLegDeadline(
              () => import('@ipld/dag-pb'),
              Math.min(SEED_LEG_DEADLINE_MS, legBudget()),
            );
            return decode(bytes);
          },
          childCidsOf: (parsed: unknown) => {
            const links = (parsed as { Links?: Array<{ Hash?: { toString(): string } }> } | null)?.Links;
            return (links ?? []).map((l) => l.Hash).filter((x): x is { toString(): string } => !!x);
          },
        }, timeoutSignal(legBudget())), legBudget()).catch(() => null);
        if (!got) { incomplete = true; continue; }
        lands(local);
        for (const c of got.children as CidT[]) queue.push({ cid: c, depth: job.depth + 1 });
        continue;
      }
      const children: CidT[] = [];
      let lsYielded = false;
      let lsFailed = false;
      try {
        await withIteratorDeadline(async () => {
          for await (const entry of fs!.ls(job.cid, { signal: timeoutSignal(legBudget()) })) {
            lsYielded = true;
            if (entry.cid.toString() !== key) children.push(entry.cid as CidT);
          }
        }, legBudget());
      } catch { lsFailed = true; }
      if (children.length > 0) {
        lands(local);
        for (const c of children) queue.push({ cid: c, depth: job.depth + 1 });
      } else if (lsYielded || lsFailed) {
        if (local) {
          // Block + chunks already in the IndexedDB blockstore from a
          // previous bundle: settle locally, no cat, no wire fetch.
          continue;
        }
        try {
          await withIteratorDeadline(async () => {
            for await (const chunk of fs!.cat(job.cid, { signal: timeoutSignal(legBudget()) })) { void chunk; }
          }, legBudget());
          lands(local);
        } catch { incomplete = true; }
      }
    }
    // Announce inside the remaining budget so callers/tests observe
    // the announce synchronously; past the deadline the next
    // peer:connect re-announce (netClient) covers these blocks.
    const remain = remainingMs();
    if (fetchedCids.length > 0 && remain > 0) {
      await announceToBitswapPeers(h, fetchedCids, Math.min(5_000, remain));
    }
    return { ok: !incomplete && queue.length === 0, blocksFetched, rootCid };
  } catch {
    return fail(0);
  }
}
