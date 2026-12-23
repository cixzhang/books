// Capped downloads (build 12 validator NO-GO round): nothing the
// app fetches — EPUB, catalog/OPDS feed, package JSON — may buffer
// unbounded bytes before a size check. Every download carries a
// byte cap and aborts mid-stream the moment it is exceeded, with a
// named error. Pure module (no React Native imports) so
// validate.py can unit-check the abort paths with fakes.
//
// How the cap is enforced, per runtime:
// - http(s) with XMLHttpRequest (React Native, browsers): XHR
//   download-progress events report loaded bytes as they arrive;
//   exceeding the cap (or a Content-Length past it) aborts the
//   request immediately. RN's fetch is whatwg-fetch over XHR and
//   exposes no streaming body, so fetch+reader alone would never
//   stream on device — XHR progress is the real device path.
// - fetch with a streaming body (other runtimes): reader loop,
//   cancel on cap.
// - neither (e.g. a picked local file's uri): content-length
//   pre-check when present, then arrayBuffer + length check —
//   the cap is still enforced, just not mid-stream, and the
//   ledger says so.
//
// Every path also carries a timeout (NO-GO round 6): a server
// that accepts and then stalls hung install/catalog/update
// forever. Small downloads (catalog/meta) get 30 s, large ones
// (EPUB/passages past 16 MB caps) 120 s; expiry aborts the
// request and throws a named timeout error, same as the cap.
import {decodeText} from './epub';

export const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
export const MAX_META_BYTES = 2 * 1024 * 1024;
export const MAX_PASSAGES_BYTES = 64 * 1024 * 1024;
export const MAX_VIEW_BYTES = 16 * 1024 * 1024;
export const MAX_CATALOG_ENTRIES = 500;
export const MAX_PACKAGE_VIEWS = 64;
// Aggregate cap across all of a package's view files (incl. the
// index): per-file caps alone allowed 64 x 16 MB of views into the
// AsyncStorage JSON library (NO-GO round 2).
export const MAX_VIEWS_TOTAL_BYTES = 32 * 1024 * 1024;
export const DOWNLOAD_TIMEOUT_MS = 30000;
export const LARGE_DOWNLOAD_TIMEOUT_MS = 120000;
export interface DownloadOpts {
  timeoutMs?: number;
  /** Caller cancellation (NO-GO round 7): superseded catalog/
   * browse generations abort their fetches instead of only
   * discarding results, so rapid add/remove/browse cannot spawn
   * unbounded overlapping downloads. */
  signal?: AbortSignal;
}
export class DownloadAborted extends Error {
  constructor(label: string) {
    super(`${label}: download cancelled`); this.name = 'DownloadAborted';
  }
}
// Global download semaphore: nested bounds (4 catalogs x 8 meta
// resolutions = 32 in flight) do not compose; this caps actual
// concurrent downloads across every caller/generation.
export const MAX_CONCURRENT_DOWNLOADS = 8;
let downloadsInFlight = 0;
const downloadWaiters: (() => void)[] = [];
async function acquireDownload(
  signal?: AbortSignal, timeoutMs?: number, label = 'download',
): Promise<void> {
  if (signal?.aborted) throw new DownloadAborted('download');
  if (downloadsInFlight < MAX_CONCURRENT_DOWNLOADS) {
    downloadsInFlight++; return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = timeoutMs ? setTimeout(() => {
      const i = downloadWaiters.indexOf(waiter);
      if (i >= 0) downloadWaiters.splice(i, 1);
      reject(timeoutError(label, timeoutMs));
    }, timeoutMs) : undefined;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      const i = downloadWaiters.indexOf(waiter);
      if (i >= 0) downloadWaiters.splice(i, 1);
      reject(new DownloadAborted('download'));
    };
    const waiter = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    downloadWaiters.push(waiter);
    signal?.addEventListener('abort', onAbort, {once: true});
  });
  if (signal?.aborted) {
    releaseDownload();
    throw new DownloadAborted('download');
  }
}
function releaseDownload() {
  const next = downloadWaiters.shift();
  if (next) next(); // slot transfers, count unchanged
  else downloadsInFlight--;
}
function timeoutFor(maxBytes: number, opts?: DownloadOpts): number {
  const t = opts?.timeoutMs;
  if (t !== undefined && Number.isFinite(t) && t > 0) return t;
  return maxBytes > 16 * 1024 * 1024
    ? LARGE_DOWNLOAD_TIMEOUT_MS : DOWNLOAD_TIMEOUT_MS;
}
function timeoutError(label: string, timeoutMs: number): Error {
  return new Error(
    `${label}: download timed out after ` +
    (timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)}s`
      : `${timeoutMs}ms`));
}

export interface CappedDownload {
  status: number;
  ok: boolean;
  bytes: Uint8Array;
}

function capError(label: string, maxBytes: number): Error {
  const mb = maxBytes / 1048576;
  return new Error(
    `${label}: download larger than ${mb >= 1 ? `${mb} MB` : `${maxBytes} bytes`} cap`);
}

interface XhrLike {
  open(method: string, url: string): void;
  send(): void;
  abort(): void;
  getResponseHeader(name: string): string | null;
  responseType: string;
  status: number;
  readyState: number;
  response: unknown;
  onprogress: ((e: {loaded: number; total: number}) => void) | null;
  onreadystatechange: (() => void) | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  ontimeout: (() => void) | null;
  timeout: number;
}

function fetchViaXhr(
  url: string, maxBytes: number, label: string, timeoutMs: number,
  signal?: AbortSignal,
): Promise<CappedDownload> {
  const XHR = (globalThis as {XMLHttpRequest?: new () => XhrLike})
    .XMLHttpRequest!;
  return new Promise((resolve, reject) => {
    const xhr = new XHR();
    let settled = false;
    const timer = setTimeout(() => {
      fail(timeoutError(label, timeoutMs));
      try { xhr.abort(); } catch { /* already done */ }
    }, timeoutMs);
    const fail = (e: Error) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(e); }
    };
    const abortOverCap = () => {
      fail(capError(label, maxBytes));
      try { xhr.abort(); } catch { /* already done */ }
    };
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onprogress = e => {
      if (e.loaded > maxBytes || e.total > maxBytes) abortOverCap();
    };
    xhr.onreadystatechange = () => {
      // HEADERS_RECEIVED: a declared length past the cap aborts
      // before the body streams in.
      if (xhr.readyState === 2) {
        const declared = Number(xhr.getResponseHeader('content-length'));
        if (Number.isFinite(declared) && declared > maxBytes)
          abortOverCap();
      }
    };
    xhr.onload = () => {
      if (settled) return;
      const bytes = xhr.response instanceof ArrayBuffer
        ? new Uint8Array(xhr.response) : new Uint8Array(0);
      if (bytes.length > maxBytes) { fail(capError(label, maxBytes)); return; }
      settled = true; clearTimeout(timer);
      resolve({status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300, bytes});
    };
    const onSignalAbort = () => {
      fail(new DownloadAborted(label));
      try { xhr.abort(); } catch { /* already done */ }
    };
    if (signal) {
      if (signal.aborted) { onSignalAbort(); return; }
      signal.addEventListener('abort', onSignalAbort, {once: true});
    }
    xhr.onerror = () => fail(new Error(`${label}: network error`));
    xhr.onabort = () => fail(capError(label, maxBytes));
    xhr.ontimeout = () => fail(timeoutError(label, timeoutMs));
    try { xhr.timeout = timeoutMs; } catch { /* manual timer above */ }
    xhr.send();
  });
}

interface FetchResponseLike {
  status: number;
  ok: boolean;
  headers?: {get(name: string): string | null};
  body?: {
    getReader?: () => {
      read(): Promise<{done: boolean; value?: Uint8Array}>;
      cancel(): Promise<void>;
    };
    cancel?: () => Promise<void>;
  } | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

async function fetchViaFetch(
  url: string, maxBytes: number, label: string, timeoutMs: number,
  signal?: AbortSignal,
): Promise<CappedDownload> {
  // Deadline race + AbortController: the signal stops a real
  // fetch/body, the race bounds even a body read that ignores it.
  const controller = typeof AbortController === 'function'
    ? new AbortController() : null;
  const onSignalAbort = () => {
    try { controller?.abort(); } catch { /* ignore */ }
  };
  if (signal) {
    if (signal.aborted) throw new DownloadAborted(label);
    signal.addEventListener('abort', onSignalAbort, {once: true});
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try { controller?.abort(); } catch { /* ignore */ }
      reject(timeoutError(label, timeoutMs));
    }, timeoutMs);
  });
  const bounded = <T>(work: Promise<T>): Promise<T> =>
    Promise.race([work, deadline]);
  // A cancel that never settles must not hang the download past
  // its timeout either.
  const cancelBounded = async (cancel?: () => Promise<void>) => {
    if (!cancel) return;
    try {
      await Promise.race([cancel(),
        new Promise<void>(r => setTimeout(r, 1000))]);
    } catch { /* ignore */ }
  };
  try {
    const fetchWork = fetch(url,
      controller ? {signal: controller.signal} : undefined) as
      unknown as Promise<FetchResponseLike>;
    const res = await bounded(fetchWork);
    const declared = Number(res.headers?.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelBounded(() => res.body?.cancel?.() ?? Promise.resolve());
      throw capError(label, maxBytes);
    }
    const reader = res.body?.getReader?.();
    if (reader) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        let chunk: {done: boolean; value?: Uint8Array};
        try { chunk = await bounded(reader.read()); }
        catch (e) {
          await cancelBounded(() => reader.cancel());
          throw e;
        }
        const {done, value} = chunk;
        if (done) break;
        if (!value?.length) continue;
        total += value.length;
        if (total > maxBytes) {
          await cancelBounded(() => reader.cancel());
          throw capError(label, maxBytes);
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.length; }
      return {status: res.status, ok: res.ok, bytes};
    }
    const bytes = new Uint8Array(await bounded(res.arrayBuffer()));
    if (bytes.length > maxBytes) throw capError(label, maxBytes);
    return {status: res.status, ok: res.ok, bytes};
  } catch (e) {
    if (signal?.aborted && !(e instanceof DownloadAborted))
      throw new DownloadAborted(label);
    throw e;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onSignalAbort);
  }
}

/** GET `url` with a hard byte cap, aborting mid-download past it.
 * Non-2xx is reported (ok=false), not thrown — callers decide
 * whether a missing optional file is fatal. Cap and network
 * failures throw named errors. */
export async function fetchCapped(
  url: string, maxBytes: number, label: string, opts?: DownloadOpts,
): Promise<CappedDownload> {
  const timeoutMs = timeoutFor(maxBytes, opts);
  const startedAt = Date.now();
  await acquireDownload(opts?.signal, timeoutMs, label);
  // Total deadline includes queue wait (NO-GO round 9).
  const remainingMs = Math.max(1,
    timeoutMs - (Date.now() - startedAt));
  try {
    const hasXhr = typeof (globalThis as {XMLHttpRequest?: unknown})
      .XMLHttpRequest === 'function';
    if (hasXhr && /^https?:\/\//i.test(url))
      return await fetchViaXhr(url, maxBytes, label, remainingMs,
        opts?.signal);
    return await fetchViaFetch(url, maxBytes, label, remainingMs,
      opts?.signal);
  } finally { releaseDownload(); }
}

export async function fetchCappedText(
  url: string, maxBytes: number, label: string, opts?: DownloadOpts,
): Promise<CappedDownload & {text: string}> {
  const dl = await fetchCapped(url, maxBytes, label, opts);
  return {...dl, text: decodeText(dl.bytes)};
}

export async function fetchCappedJson<T>(
  url: string, maxBytes: number, label: string, opts?: DownloadOpts,
): Promise<CappedDownload & {json: T}> {
  const dl = await fetchCappedText(url, maxBytes, label, opts);
  // Non-2xx bodies are not parsed: an optional file's 404 (e.g.
  // passages.json in an EPUB-only package) is the caller's
  // fallback signal, not a JSON error.
  if (!dl.ok) return {...dl, json: undefined as T};
  let json: T;
  try { json = JSON.parse(dl.text) as T; }
  catch { throw new Error(`${label}: invalid JSON`); }
  return {...dl, json};
}
