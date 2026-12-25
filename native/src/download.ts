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
  /** Build 17: append a cache-busting query so a CDN/browser
   * cache cannot serve a stale meta.json/passages/views after a
   * package content change (the ruby segments sat behind the
   * same URLs devices had already fetched). Package JSON only;
   * large binaries keep their cacheable URLs. */
  cacheBust?: boolean;
  /** Caller cancellation (NO-GO round 7): superseded catalog/
   * browse generations abort their fetches instead of only
   * discarding results, so rapid add/remove/browse cannot spawn
   * unbounded overlapping downloads. */
  signal?: AbortSignal;
  /** Redirect final-URL policy (re-validation NO-GO): called
   * with the URL the download actually landed on after
   * redirects (XHR responseURL / fetch Response.url) and the
   * requested URL; return a refusal message to reject, null
   * to accept. Deep-link installs pass a policy so a loopback
   * link cannot redirect to a remote host past the consent
   * exemption, and a consented host cannot redirect the
   * package to a different host than the sheet named. When a
   * policy is present and the runtime surfaces no final URL,
   * the download is refused — never silently assumed to have
   * stayed put. */
  finalUrlCheck?: (finalUrl: string,
    requestedUrl: string) => string | null;
}
/** Typed download failure: the update probe classifies by
 * kind/status (transient network/timeout/5xx retry next
 * launch; deterministic content errors record an attempt and
 * stop the re-download loop), not by message regex alone. */
export type DownloadErrorKind =
  'cap' | 'timeout' | 'network' | 'invalid-json' | 'redirect' |
  'http' | 'aborted';
export class DownloadError extends Error {
  kind: DownloadErrorKind;
  status?: number;
  finalUrl?: string;
  constructor(message: string, kind: DownloadErrorKind,
      opts?: {status?: number; finalUrl?: string}) {
    super(message);
    this.name = 'DownloadError';
    this.kind = kind;
    if (opts?.status !== undefined) this.status = opts.status;
    if (opts?.finalUrl !== undefined) this.finalUrl = opts.finalUrl;
  }
}
export class DownloadAborted extends DownloadError {
  constructor(label: string) {
    super(`${label}: download cancelled`, 'aborted');
    this.name = 'DownloadAborted';
  }
}
/** HTTP status failure as a typed error (5xx = transient for
 * the update probe, 4xx = deterministic). */
export function httpDownloadError(
  label: string, status: number, finalUrl?: string,
): DownloadError {
  return new DownloadError(`${label}: HTTP ${status}`, 'http',
    {status, finalUrl});
}
function redirectRefusal(
  check: DownloadOpts['finalUrlCheck'], label: string,
  finalUrl: string | undefined, requestedUrl: string,
): DownloadError | null {
  if (!check) return null;
  if (!finalUrl)
    return new DownloadError(
      `${label}: final URL unavailable after redirects — ` +
      'refused', 'redirect');
  const refusal = check(finalUrl, requestedUrl);
  return refusal
    ? new DownloadError(refusal, 'redirect', {finalUrl}) : null;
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
  return new DownloadError(
    `${label}: download timed out after ` +
    (timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)}s`
      : `${timeoutMs}ms`), 'timeout');
}

export interface CappedDownload {
  status: number;
  ok: boolean;
  bytes: Uint8Array;
  /** URL after redirects (XHR responseURL / Response.url);
   * the requested URL when the runtime surfaces none and no
   * finalUrlCheck policy required it. */
  finalUrl: string;
}

function capError(label: string, maxBytes: number): Error {
  const mb = maxBytes / 1048576;
  return new DownloadError(
    `${label}: download larger than ${mb >= 1 ? `${mb} MB` : `${maxBytes} bytes`} cap`,
    'cap');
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
  /** Final URL after redirects (RN sets it from the native
   * response; absent until headers arrive). */
  responseURL?: string;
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
  finalUrlCheck?: DownloadOpts['finalUrlCheck'],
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
      // Redirect policy as soon as the final URL is known
      // (headers received), not only after the body lands.
      const refusal = xhr.responseURL
        ? redirectRefusal(finalUrlCheck, label,
            xhr.responseURL, url) : null;
      if (refusal) {
        fail(refusal);
        try { xhr.abort(); } catch { /* already done */ }
      }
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
      const refusal = redirectRefusal(finalUrlCheck, label,
        xhr.responseURL || undefined, url);
      if (refusal) { fail(refusal); return; }
      const bytes = xhr.response instanceof ArrayBuffer
        ? new Uint8Array(xhr.response) : new Uint8Array(0);
      if (bytes.length > maxBytes) { fail(capError(label, maxBytes)); return; }
      settled = true; clearTimeout(timer);
      resolve({status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300, bytes,
        finalUrl: xhr.responseURL || url});
    };
    const onSignalAbort = () => {
      fail(new DownloadAborted(label));
      try { xhr.abort(); } catch { /* already done */ }
    };
    if (signal) {
      if (signal.aborted) { onSignalAbort(); return; }
      signal.addEventListener('abort', onSignalAbort, {once: true});
    }
    xhr.onerror = () => fail(new DownloadError(
      `${label}: network error`, 'network'));
    xhr.onabort = () => fail(capError(label, maxBytes));
    xhr.ontimeout = () => fail(timeoutError(label, timeoutMs));
    try { xhr.timeout = timeoutMs; } catch { /* manual timer above */ }
    xhr.send();
  });
}

interface FetchResponseLike {
  status: number;
  ok: boolean;
  /** Final URL after redirects (Response.url). */
  url?: string;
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
  finalUrlCheck?: DownloadOpts['finalUrlCheck'],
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
    // Redirect policy before the body streams in.
    const refusal = redirectRefusal(finalUrlCheck, label,
      res.url || undefined, url);
    if (refusal) {
      await cancelBounded(() => res.body?.cancel?.() ?? Promise.resolve());
      throw refusal;
    }
    const finalUrl = res.url || url;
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
      return {status: res.status, ok: res.ok, bytes, finalUrl};
    }
    const bytes = new Uint8Array(await bounded(res.arrayBuffer()));
    if (bytes.length > maxBytes) throw capError(label, maxBytes);
    return {status: res.status, ok: res.ok, bytes, finalUrl};
  } catch (e) {
    if (signal?.aborted && !(e instanceof DownloadAborted))
      throw new DownloadAborted(label);
    if (e instanceof DownloadError) throw e;
    // fetch()/reader/arrayBuffer rejection: a network failure
    // (transient for the update probe), message preserved.
    throw new DownloadError(
      e instanceof Error && e.message
        ? e.message : `${label}: network error`, 'network');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onSignalAbort);
  }
}

/** Cache-busting URL (build 17): tb=<now> merged into any
 * existing query, fragment preserved. Pure, fixture-checked. */
export function cacheBustUrl(url: string, now: number): string {
  const hashAt = url.indexOf('#');
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const frag = hashAt >= 0 ? url.slice(hashAt) : '';
  return `${base}${base.includes('?') ? '&' : '?'}tb=${now}${frag}`;
}

/** GET `url` with a hard byte cap, aborting mid-download past it.
 * Non-2xx is reported (ok=false), not thrown — callers decide
 * whether a missing optional file is fatal. Cap and network
 * failures throw named errors. */
export async function fetchCapped(
  url: string, maxBytes: number, label: string, opts?: DownloadOpts,
): Promise<CappedDownload> {
  const timeoutMs = timeoutFor(maxBytes, opts);
  if (opts?.cacheBust) url = cacheBustUrl(url, Date.now());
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
        opts?.signal, opts?.finalUrlCheck);
    return await fetchViaFetch(url, maxBytes, label, remainingMs,
      opts?.signal, opts?.finalUrlCheck);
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
  catch {
    throw new DownloadError(`${label}: invalid JSON`,
      'invalid-json', {finalUrl: dl.finalUrl});
  }
  return {...dl, json};
}
