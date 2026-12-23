// On-device only. No keys, no server, no demo mode.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {BookPackage} from './types';
import {
  guardCollections, guardDailyReading, guardLibraryPrefs,
  type Collections, type DailyReading, type LibraryPrefs,
} from './library-tools';
import {
  MAX_CATALOG_CONCURRENCY, MAX_META_CONCURRENCY, clampFutureMs,
  createSerialQueue, dedupeCatalogUrls,
  mapWithConcurrency, probePackageUpdate, type PackageUpdate,
} from './reader-tools';
import {MAX_EPUB_BYTES, isEpubBytes, parseEpub} from './epub';
import {
  MAX_CATALOG_BYTES, MAX_CATALOG_ENTRIES, MAX_META_BYTES,
  MAX_PACKAGE_VIEWS, MAX_PASSAGES_BYTES, MAX_VIEW_BYTES,
  MAX_VIEWS_TOTAL_BYTES,
  fetchCapped, fetchCappedJson, fetchCappedText,
} from './download';
import {
  isSearchTemplate, parseOpenSearch, parseOpds, type OpdsFeed,
} from './opds';
import {
  MAX_PACKAGE_PASSAGE_CHARS, MAX_TOTAL_AUGMENTATIONS,
  MAX_TOTAL_ENTITIES, MAX_TOTAL_ENTITY_NAME_CHARS,
  MAX_TOTAL_SETTINGS, MAX_TOTAL_SETTING_OPTIONS, guardLibrary,
  guardMeta, settingOptionCount,
  guardPassages, guardView, guardViewsIndex, httpUrlOf,
  shortUntrusted,
} from './package-guard';
import {MAX_PACKAGE_VIEWS as MAX_STORED_VIEWS} from './download';
import {
  MAX_INSTALLED_BOOKS, MAX_LIBRARY_PASSAGE_CHARS,
  packagePassageChars,
} from './reader-tools';
import {guardViewer, type ViewerPackage} from './viewer';
import {
  buildSyncBundle, mergeSyncBundles, syncSlugsFromStorageKeys,
  syncSlugsToRetain, type SyncBundle, type SyncSummary,
} from './sync';

const INSTALLED = 'books.installed.v1'; // BookPackage[] installed by URL
export const key = {
  progress: (slug: string) => `books.progress.${slug}`,
  settings: (slug: string) => `books.settings.${slug}`,
  practice: (slug: string) => `books.practice.${slug}`,
  notes: (slug: string) => `books.notes.${slug}`,
  theme: (slug: string) => `books.theme.${slug}`,
  bookmarks: (slug: string) => `books.bookmarks.${slug}`,
  highlights: (slug: string) => `books.highlights.${slug}`,
  rangeHighlights: (slug: string) => `books.rangeHighlights.${slug}`,
  stats: (slug: string) => `books.stats.${slug}`,
  collections: 'books.collections.v1',
  libraryPrefs: 'books.libraryPrefs.v1',
  dailyReading: 'books.dailyReading.v1',
  agentViews: (slug: string) => `books.agentViews.${slug}`,
  syncSyncedAt: 'books.syncSyncedAt.v1',
  syncSlugIndex: 'books.syncSlugIndex.v1',
};
export async function loadInstalled(): Promise<BookPackage[]> {
  try {
    const raw: unknown = JSON.parse(
      (await AsyncStorage.getItem(INSTALLED)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    // Stored packages are re-guarded on load (round 5): a corrupt
    // or hand-edited library entry is dropped, never dereferenced
    // into a reader crash. Valid books load unchanged in shape.
    const out: BookPackage[] = [];
    let libraryChars = 0;
    for (const entry of raw) {
      // Aggregate library caps on load too (NO-GO round 7):
      // excess stored books drop rather than hang launch.
      if (out.length >= MAX_INSTALLED_BOOKS) break;
      try {
        if (!entry || typeof entry !== 'object') continue;
        const pkg = entry as Record<string, unknown>;
        const meta = guardMeta(pkg.meta);
        const {passages, spans} = guardPassages(
          {passages: pkg.passages, spans: pkg.spans});
        if (!passages.length) continue;
        const views: NonNullable<BookPackage['views']> = [];
        let totEnt = 0; let totAug = 0; let totNames = 0;
        let totOpts = settingOptionCount(meta.settings);
        let totSet = meta.settings?.length ?? 0; let totText = 0;
        if (Array.isArray(pkg.views))
          for (const v of pkg.views.slice(0, MAX_STORED_VIEWS)) {
            try {
              const g = guardView(v, 'stored view');
              const next = {
                ent: totEnt + g.entities, aug: totAug + g.augmentations,
                set: totSet + g.settings, text: totText + g.textChars,
                names: totNames + g.entityNameChars,
                opts: totOpts + g.settingOptions};
              if (next.ent > MAX_TOTAL_ENTITIES ||
                  next.aug > MAX_TOTAL_AUGMENTATIONS ||
                  next.set > MAX_TOTAL_SETTINGS ||
                  next.names > MAX_TOTAL_ENTITY_NAME_CHARS ||
                  next.opts > MAX_TOTAL_SETTING_OPTIONS ||
                  next.text > MAX_PACKAGE_PASSAGE_CHARS)
                throw new Error('stored view aggregate cap');
              totEnt = next.ent; totAug = next.aug;
              totSet = next.set; totText = next.text;
              totNames = next.names; totOpts = next.opts;
              views.push(g.view);
            } catch { /* drop the malformed view, keep the book */ }
          }
        // Stored viewer re-guarded (build 15): an invalid stored
        // viewer drops to the standard frame, never crashes.
        let viewer: ViewerPackage | undefined;
        if (pkg.viewer !== undefined) {
          try {
            viewer = guardViewer(pkg.viewer,
              new Set(passages.map(p => p.id)));
          } catch { viewer = undefined; }
        }
        const pkgChars = packagePassageChars({meta, passages, spans,
          views, viewer, source: typeof pkg.source === 'string'
            ? pkg.source : '',
          coverUrl: typeof pkg.coverUrl === 'string'
            ? pkg.coverUrl : undefined});
        if (libraryChars + pkgChars > MAX_LIBRARY_PASSAGE_CHARS)
          continue;
        libraryChars += pkgChars;
        out.push({meta, passages, spans, views,
          ...(viewer ? {viewer} : {}),
          source: typeof pkg.source === 'string' ? pkg.source : '',
          ...(pkg.sourceKind === 'epub' || pkg.sourceKind === 'package'
            ? {sourceKind: pkg.sourceKind} : {}),
          ...(typeof pkg.coverUrl === 'string' &&
              (httpUrlOf(pkg.coverUrl) ||
               (pkg.coverUrl.startsWith('data:image/') &&
                pkg.coverUrl.length <= 2_100_000))
            ? {coverUrl: pkg.coverUrl} : {})});
      } catch { /* drop the malformed package, keep the rest */ }
    }
    return out;
  } catch { return []; }
}
export async function saveInstalled(pkgs: BookPackage[]) {
  await AsyncStorage.setItem(INSTALLED, JSON.stringify(pkgs));
}
export async function getJSON<T>(k: string, fallback: T): Promise<T> {
  try { const v = await AsyncStorage.getItem(k); return v ? JSON.parse(v) : fallback; }
  catch { return fallback; }
}
export async function setJSON(k: string, v: unknown) {
  await AsyncStorage.setItem(k, JSON.stringify(v));
}

/** Fetch + parse a single .epub (URL, QR target, OPDS acquisition,
 * or a picked file's uri). Bytes are sniffed (PK zip magic), so an
 * extensionless acquisition URL works the same as a .epub one. */
export async function fetchEpub(url: string): Promise<BookPackage> {
  // Scheme allowlist (round 5): install URLs come from catalogs,
  // QR codes, and typed input — http/https only, never file:/data:.
  const clean = httpUrlOf(url);
  if (!clean) throw new Error('Book URL must be an http(s) URL');
  const {ok, status, bytes} = await fetchCapped(clean, MAX_EPUB_BYTES, 'EPUB');
  if (!ok) throw new Error(`EPUB: HTTP ${status}`);
  if (!isEpubBytes(bytes)) throw new Error('That URL is not an EPUB file');
  return parseEpub(bytes, clean);
}
export function importEpubBytes(bytes: Uint8Array, name: string): BookPackage {
  if (!isEpubBytes(bytes)) throw new Error('That file is not an EPUB');
  return parseEpub(bytes, name);
}

/** Install/update a book from a URL. Three shapes:
 * - a direct .epub URL (or extensionless EPUB, sniffed) — imported
 *   in-app by epub.ts (build 12);
 * - a folder URL (…/three-kingdoms/) or direct meta.json URL —
 *   meta.json + passages.json when present, else the folder's
 *   book.epub parsed in-app under the package's own meta (slug,
 *   theme, settings, plugins, views still travel with it).
 * Progress/practice/notes are keyed by slug+passageId, so updating a
 * package in place preserves them (passage IDs are stable). */
export async function fetchPackage(
  url: string, hint?: 'epub' | 'package',
): Promise<BookPackage> {
  const clean = httpUrlOf(url);
  if (!clean) throw new Error('Book URL must be an http(s) URL');
  if (hint === 'epub' || /\.epub($|[?#])/i.test(clean))
    return fetchEpub(clean);
  // Extensionless non-folder URL: could be an OPDS acquisition or a
  // bare file. Sniff it instead of guessing meta.json beside it.
  if (hint !== 'package' && !clean.endsWith('/') &&
      !/\.json($|[?#])/i.test(clean)) {
    const res = await fetchCapped(clean, MAX_EPUB_BYTES, 'Book URL')
      .catch((e: Error) => {
        // A cap abort is a named verdict, not "unreachable".
        if (/cap$|timed out/.test(e.message)) throw e;
        return null;
      });
    if (res?.ok) {
      if (isEpubBytes(res.bytes)) return parseEpub(res.bytes, clean);
      throw new Error('That URL is neither a book package nor an EPUB');
    }
    throw new Error(`Book URL: HTTP ${res?.status ?? 'unreachable'}`);
  }
  const base = clean.endsWith('.json')
    ? clean.replace(/[^/]+$/, '') : clean.replace(/\/?$/, '/');
  const metaRes = await fetchCappedJson<unknown>(
    base + 'meta.json', MAX_META_BYTES, 'meta.json');
  if (!metaRes.ok) throw new Error(`meta.json: HTTP ${metaRes.status}`);
  // Shape-guarded (round 5): malformed optional fields are
  // dropped/defaulted, slug/title core fails by name.
  const meta = guardMeta(metaRes.json);
  let passages: BookPackage['passages'] = [];
  let spans: BookPackage['spans'] = [];
  let epubCover: string | undefined;
  const pRes = await fetchCappedJson<unknown>(
    base + 'passages.json', MAX_PASSAGES_BYTES, 'passages.json')
    .catch((e: Error) => {
      if (/cap$|invalid JSON|timed out/.test(e.message)) throw e;
      return null;
    });
  // Shape + passage caps (round 5): the folder-package path gets
  // the same count/character bounds EPUB import already had.
  if (pRes?.ok) ({passages, spans} = guardPassages(pRes.json));
  if (!passages.length) {
    // EPUB-only package: parse book.epub in-app; the package meta
    // (slug/theme/settings/plugins) wins over the EPUB's own, and
    // chapter declarations come from the EPUB spine/TOC.
    const eRes = await fetchCapped(base + 'book.epub', MAX_EPUB_BYTES, 'book.epub')
      .catch((e: Error) => {
        if (/cap$|timed out/.test(e.message)) throw e;
        return null;
      });
    if (!eRes?.ok)
      throw new Error('Package has neither passages.json nor book.epub');
    const parsed = parseEpub(eRes.bytes, base);
    passages = parsed.passages;
    epubCover = parsed.coverUrl;
    if (!meta.chapters?.length) meta.chapters = parsed.meta.chapters;
    if (!meta.author) meta.author = parsed.meta.author;
    if (!meta.demoText) meta.demoText = parsed.meta.demoText;
  }
  // Respect declared chapter scope (e.g. sanguo ships 120 chapters of
  // passages; meta declares the chapter(s) this package presents).
  const limit = (meta.chapters ?? []).reduce(
    (n, c) => n + c.passages, 0);
  if (limit > 0) passages = passages.slice(0, limit);
  if (!passages.length) throw new Error('Package contains no passages');
  // Book-provided views/plugins travel with the package: views/index.json
  // lists view files (layers, entity index, agent views).
  const views: NonNullable<BookPackage['views']> = [];
  let viewer: ViewerPackage | undefined;
  // Viewer meta entry honored or rejected (validator NO-GO): the
  // declared entry names the viewer file under views/; an entry
  // pointing elsewhere (viewer.html, ../, absolute) or an
  // unsupported declared sdkVersion means no declarative viewer
  // (standard-frame fallback) — views/viewer.json is then NOT
  // silently substituted. No declaration defaults to
  // views/viewer.json, as before.
  const declaredEntry = meta.viewer?.entry;
  const declaredSdkOk = !meta.viewer?.sdkVersion ||
    /^1\.\d{1,3}$/.test(meta.viewer.sdkVersion);
  const declaredViewerFile = !declaredSdkOk ? null
    : declaredEntry === undefined ? 'viewer.json'
    : /^views\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(declaredEntry) &&
        !declaredEntry.includes('..')
      ? declaredEntry.slice('views/'.length) : null;
  let viewsBytesTotal = 0;
  const idxRes = await fetchCappedJson<unknown>(
    base + 'views/index.json', MAX_META_BYTES, 'views/index.json')
    .catch((e: Error) => {
      if (/cap$|invalid JSON|timed out/.test(e.message)) throw e;
      return null;
    });
  if (idxRes?.ok) {
    const files = guardViewsIndex(idxRes.json);
    if (files.length > MAX_PACKAGE_VIEWS)
      throw new Error(
        `Package views: too many view files (cap ${MAX_PACKAGE_VIEWS})`);
    // Aggregate cap across index + every view file, enforced as
    // each file lands: per-file caps alone allowed 64 x 16 MB.
    let viewsBytes = idxRes.bytes.length;
    viewsBytesTotal = viewsBytes;
    let viewsTextChars = 0;
    let viewsEntities = 0; let viewsAugmentations = 0;
    let viewsNames = 0;
    let viewsOptions = settingOptionCount(meta.settings);
    let viewsSettings = meta.settings?.length ?? 0;
    for (const f of files) {
      if (typeof f !== 'string' || f.length > 200 ||
          f.includes('..') || f.startsWith('/'))
        throw new Error(
          `Package views: invalid view file name ${shortUntrusted(f)}`);
      if (f === 'viewer.json' && declaredViewerFile !== 'viewer.json')
        continue; // undeclared/rejected viewer: standard fallback
      const vRes = await fetchCappedJson<unknown>(
        base + 'views/' + f, MAX_VIEW_BYTES, `views/${f}`)
        .catch((e: Error) => {
          if (/cap$|invalid JSON|timed out/.test(e.message)) throw e;
          return null;
        });
      if (vRes?.ok) {
        viewsBytes += vRes.bytes.length;
        viewsBytesTotal = viewsBytes;
        if (viewsBytes > MAX_VIEWS_TOTAL_BYTES)
          throw new Error(
            `Package views: total size past aggregate cap ` +
            `(${MAX_VIEWS_TOTAL_BYTES / 1048576} MB across all view files)`);
        if (f === declaredViewerFile) {
          // Declarative picture-book viewer (build 15): guarded
          // against this edition's passage IDs; invalid = no
          // viewer (standard-frame fallback), never a failed
          // install. Aggregate bytes above still bound it.
          try {
            viewer = guardViewer(vRes.json,
              new Set(passages.map(p => p.id)));
          } catch { viewer = undefined; }
          continue;
        }
        const g = guardView(vRes.json, `views/${f}`);
        const {view, textChars} = g;
        viewsEntities += g.entities;
        viewsAugmentations += g.augmentations;
        viewsSettings += g.settings;
        viewsNames += g.entityNameChars;
        viewsOptions += g.settingOptions;
        if (viewsNames > MAX_TOTAL_ENTITY_NAME_CHARS)
          throw new Error(
            `Package views: entity names too large in total ` +
            `(cap ${MAX_TOTAL_ENTITY_NAME_CHARS} characters)`);
        if (viewsOptions > MAX_TOTAL_SETTING_OPTIONS)
          throw new Error(
            `Package views: too many setting options in total ` +
            `(cap ${MAX_TOTAL_SETTING_OPTIONS})`);
        // Aggregate entity/augmentation/settings caps (NO-GO
        // round 7): totals are what the reader renders/scans.
        if (viewsEntities > MAX_TOTAL_ENTITIES)
          throw new Error(
            `Package views: too many entities in total ` +
            `(cap ${MAX_TOTAL_ENTITIES} across all view files)`);
        if (viewsAugmentations > MAX_TOTAL_AUGMENTATIONS)
          throw new Error(
            `Package views: too many augmentations in total ` +
            `(cap ${MAX_TOTAL_AUGMENTATIONS} across all view files)`);
        if (viewsSettings > MAX_TOTAL_SETTINGS)
          throw new Error(
            `Package views: too many settings in total ` +
            `(cap ${MAX_TOTAL_SETTINGS} across meta + all view files)`);
        viewsTextChars += textChars;
        if (viewsTextChars > MAX_PACKAGE_PASSAGE_CHARS)
          throw new Error(
            `Package views: view text too large in total ` +
            `(cap ${MAX_PACKAGE_PASSAGE_CHARS} characters ` +
            `across all view files)`);
        views.push(view);
      }
    }
  }
  if (!viewer && declaredViewerFile) {
    const vRes = await fetchCappedJson<unknown>(
      base + 'views/' + declaredViewerFile, MAX_VIEW_BYTES,
      `views/${declaredViewerFile}`)
      .catch(() => null);
    if (vRes?.ok &&
        viewsBytesTotal + vRes.bytes.length <=
          MAX_VIEWS_TOTAL_BYTES) {
      try {
        viewer = guardViewer(vRes.json,
          new Set(passages.map(p => p.id)));
      } catch { viewer = undefined; }
    }
  }
  return {meta, passages, spans, views,
    ...(viewer ? {viewer} : {}), source: base,
    sourceKind: 'package', coverUrl: base + 'cover.jpg',
    ...(epubCover ? {coverUrl: epubCover} : {})};
}

/** Check a package's source for a newer meta.version; returns the
 * update (with the probed base version, for the shell's generation
 * guard) or null. Meta-only probe (NO-GO round 6): meta.json is
 * fetched first and the full package downloads only when the
 * version is actually newer — launch/refresh no longer re-download
 * every installed book to learn nothing changed. Imported EPUBs
 * have no meta.json to poll: skipped. User data is untouched
 * (keyed by slug+passageId). */
export async function checkUpdate(
  pkg: BookPackage,
): Promise<PackageUpdate | null> {
  if (!pkg.source.startsWith('http') || pkg.sourceKind === 'epub')
    return null;
  try {
    return await probePackageUpdate(pkg, async metaUrl => {
      const res = await fetchCappedJson<unknown>(
        metaUrl, MAX_META_BYTES, 'meta.json');
      return res.ok ? guardMeta(res.json) : null;
    }, source => fetchPackage(source, 'package'));
  } catch { return null; }
}

export interface CatalogEntry {
  slug: string; title: string; subtitle?: string; url: string;
  sourceUrl?: string;
  /** 'package' folder install, 'epub' direct EPUB import, 'opds'
   * sub-feed to browse (build 12). */
  kind?: 'package' | 'epub' | 'opds';
  coverUrl?: string;
}
export interface CatalogResult {
  entries: CatalogEntry[];
  /** Present when the catalog is an OPDS feed (browsable, paginated). */
  opds?: OpdsFeed;
}
/** A catalog is an install source, not bundled data. Two shapes,
 * sniffed from the body: Threadbound library.json
 * ({books: [slug | {slug,title,subtitle,url}]}, titles resolved from
 * each book's meta.json) or an OPDS 1.x/2.0 feed (navigation entries
 * browse, EPUB acquisition entries import). Nothing installs until
 * chosen. */
export async function fetchCatalog(
  rawCatalogUrl: string, signal?: AbortSignal,
): Promise<CatalogResult> {
  const catalogUrl = httpUrlOf(rawCatalogUrl);
  if (!catalogUrl) throw new Error('catalog: URL must be an http(s) URL');
  const res = await fetchCappedText(catalogUrl, MAX_CATALOG_BYTES, 'catalog', {signal});
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`);
  const body = res.text;
  const opds = parseOpds(body, catalogUrl);
  if (opds && opds.entries.length > MAX_CATALOG_ENTRIES)
    throw new Error(
      `catalog: too many entries (${opds.entries.length}, ` +
      `cap ${MAX_CATALOG_ENTRIES} per page)`);
  if (opds) {
    // Resolve an OpenSearch description URL to its template
    // (build 14); a failed description fetch just means no
    // search box for this catalog, never a failed catalog.
    if (opds.searchTemplate &&
        !isSearchTemplate(opds.searchTemplate)) {
      try {
        const desc = await fetchCappedText(opds.searchTemplate,
          MAX_CATALOG_BYTES, 'OpenSearch description', {signal});
        opds.searchTemplate = desc.ok
          ? parseOpenSearch(desc.text, opds.searchTemplate) : undefined;
      } catch { opds.searchTemplate = undefined; }
    }
    return {opds, entries: opds.entries.map(e => ({
      slug: e.id, title: e.title,
      subtitle: e.author ?? e.summary,
      url: e.epubUrl ?? e.navigationUrl ?? '',
      sourceUrl: catalogUrl,
      kind: e.epubUrl ? 'epub' as const : 'opds' as const,
      coverUrl: e.coverUrl,
    }))};
  }
  let data: unknown;
  try { data = JSON.parse(body); }
  catch { throw new Error('catalog is neither library.json nor OPDS'); }
  // Shape-guarded (round 5): malformed roots/books fail by name,
  // malformed entries are dropped, slugs are path-safe, and
  // entry URLs are http/https only.
  const books = guardLibrary(data, catalogUrl);
  const base = catalogUrl.replace(/[^/]+$/, '');
  // Title resolution is bounded-concurrent (NO-GO round 6): a
  // 500-entry library.json was 500 sequential meta.json fetches
  // (each now timeout-bounded, so worst case was hours); order
  // is preserved, a failed meta still falls back to the slug.
  const entries = await mapWithConcurrency(
    books, MAX_META_CONCURRENCY, async (b): Promise<CatalogEntry> => {
      if (b.kind !== 'slug')
        return {slug: b.slug, title: b.title,
          subtitle: b.subtitle, url: b.url,
          sourceUrl: catalogUrl, kind: 'package'};
      const url = base + b.slug + '/';
      try {
        const mRes = await fetchCappedJson<unknown>(
          url + 'meta.json', MAX_META_BYTES, 'meta.json', {signal});
        if (!mRes.ok) throw new Error(`meta.json: HTTP ${mRes.status}`);
        const m = guardMeta(mRes.json);
        return {slug: b.slug, title: m.title,
          subtitle: m.subtitle ?? m.author, url,
          sourceUrl: catalogUrl, kind: 'package'};
      } catch {
        return {slug: b.slug, title: b.slug, url,
          sourceUrl: catalogUrl, kind: 'package'};
      }
    });
  return {entries};
}
export const DEFAULT_CATALOG = 'https://books-coral-eight.vercel.app/library.json';

/** User-configurable catalogs (build 11): the persisted list of
 * catalog URLs the Add-book sheet reads. First run seeds the default
 * catalog; after that the list is entirely the user's — removing
 * every catalog (including the default) sticks. OPDS feeds are
 * catalogs too (build 12). */
const CATALOGS = 'books.catalogs.v1';
export async function loadCatalogUrls(): Promise<string[]> {
  const stored = await getJSON<unknown>(CATALOGS, null);
  if (stored === null) return [DEFAULT_CATALOG];
  return dedupeCatalogUrls(Array.isArray(stored)
    ? stored.filter((x): x is string => typeof x === 'string')
      .slice(0, 256)
    : []);
}
export async function saveCatalogUrls(urls: string[]) {
  await setJSON(CATALOGS, dedupeCatalogUrls(urls));
}
export interface CatalogSource {
  url: string; entries: CatalogEntry[]; error?: string;
  opdsTitle?: string; nextUrl?: string;
  searchTemplate?: string;
}
/** Fetch every configured catalog, bounded-concurrent (NO-GO
 * round 6 — was an unbounded Promise.all over every catalog and
 * its 4 MB body at once); one bad catalog reports its own error
 * and never blanks the others. Order follows the configured list. */
export async function fetchCatalogs(
  urls: string[], signal?: AbortSignal,
): Promise<CatalogSource[]> {
  return mapWithConcurrency(urls, MAX_CATALOG_CONCURRENCY,
    async (url): Promise<CatalogSource> => {
      try {
        const {entries, opds} = await fetchCatalog(url, signal);
        return {url, entries, opdsTitle: opds?.title,
          nextUrl: opds?.nextUrl,
          searchTemplate: opds?.searchTemplate};
      } catch (e) {
        return {url, entries: [],
          error: e instanceof Error ? e.message : String(e)};
      }
    });
}

/** Global daily reading (goal/streak): one shared cache + write
 * queue for the whole app session. Updates issued before the
 * stored value loads merge into it instead of overwriting it
 * (build-13 validator NO-GO), and closing one book and opening
 * another cannot resurrect stale state. */
let dailyCache: DailyReading | null = null;
let dailyLoad: Promise<DailyReading> | null = null;
let dailyQueue: Promise<unknown> = Promise.resolve();
export function loadDailyReading(): Promise<DailyReading> {
  if (dailyCache) return Promise.resolve(dailyCache);
  dailyLoad ??= getJSON<unknown>(key.dailyReading, null).then(v => {
    dailyCache = guardDailyReading(v);
    return dailyCache;
  });
  return dailyLoad;
}
export function updateDailyReading(
  fn: (d: DailyReading) => DailyReading,
): Promise<DailyReading> {
  const run = dailyQueue.then(async () => {
    const cur = await loadDailyReading();
    const raw = fn(cur);
    // Presence: an update that changes the goal marks it chosen;
    // one that carries it along (reading seconds, import fill)
    // preserves the flag unless fn set it explicitly.
    const next: DailyReading = {...raw,
      goalChosen: raw.goalChosen ??
        (raw.goalMinutes !== cur.goalMinutes
          ? true : cur.goalChosen)};
    dailyCache = next;
    await setJSON(key.dailyReading, next);
    return next;
  });
  dailyQueue = run.catch(() => {});
  return run;
}

/** Collections + library prefs: same shared cache/queue shape as
 * daily reading. Ops issued before the stored value loads merge
 * into it (functional update), never replace a book's stored
 * collections from an empty pre-load base (NO-GO round 2 — the
 * Library remounts on every return from the reader, so the
 * pre-load window recurs constantly). */
let collectionsCache: Collections | null = null;
let collectionsLoad: Promise<Collections> | null = null;
let collectionsQueue: Promise<unknown> = Promise.resolve();
export function loadCollections(): Promise<Collections> {
  if (collectionsCache) return Promise.resolve(collectionsCache);
  collectionsLoad ??= getJSON<unknown>(key.collections, null)
    .then(v => {
      collectionsCache = guardCollections(v);
      return collectionsCache;
    });
  return collectionsLoad;
}
export function updateCollections(
  fn: (c: Collections) => Collections | null,
): Promise<Collections> {
  const run = collectionsQueue.then(async () => {
    const cur = await loadCollections();
    const next = fn(cur) ?? cur;
    collectionsCache = next;
    if (next !== cur) await setJSON(key.collections, next);
    return next;
  });
  collectionsQueue = run.catch(() => {});
  return run;
}
let prefsCache: LibraryPrefs | null = null;
let prefsLoad: Promise<LibraryPrefs> | null = null;
let prefsQueue: Promise<unknown> = Promise.resolve();
export function loadLibraryPrefs(): Promise<LibraryPrefs> {
  if (prefsCache) return Promise.resolve(prefsCache);
  prefsLoad ??= getJSON<unknown>(key.libraryPrefs, null).then(v => {
    prefsCache = guardLibraryPrefs(v);
    return prefsCache;
  });
  return prefsLoad;
}
export function updateLibraryPrefs(
  fn: (p: LibraryPrefs) => LibraryPrefs,
): Promise<LibraryPrefs> {
  const run = prefsQueue.then(async () => {
    const cur = await loadLibraryPrefs();
    const raw = fn(cur);
    // Presence: changing sort marks it chosen; carrying it along
    // (lastOpened updates) preserves the flag. The sort selector
    // sets sortChosen explicitly so re-choosing the current
    // default still counts as a choice.
    const next: LibraryPrefs = {...raw,
      sortChosen: raw.sortChosen ??
        (raw.sort !== cur.sort ? true : cur.sortChosen)};
    prefsCache = next;
    await setJSON(key.libraryPrefs, next);
    return next;
  });
  prefsQueue = run.catch(() => {});
  return run;
}

/** Sync bundle IO (build 15, pure merge in src/sync.ts): collect
 * every per-book user-data key for the given slugs plus the
 * global collections/prefs/daily/catalogs, or merge an imported
 * bundle into current stored state and write it back. Import
 * writes keys for slugs that are not installed too — retained
 * user data applies when the book is (re)installed, same rule as
 * removing a book. Export includes retained removed-book data:
 * slugs are discovered from the installed list, a tracked slug
 * index, collections/lastOpened keys, and AsyncStorage key
 * enumeration, so a removed book's notes are never silently
 * left out of the bundle (validator NO-GO). The last-sync
 * timestamp records only after a completed export share (the
 * caller marks it) and on import; imported settings win only
 * when the bundle is newer than it (see sync.ts). Import/export
 * are serialized through one queue; import snapshots every key
 * it will write and rolls back best-effort on failure —
 * AsyncStorage has no transactions, so a crash mid-import can
 * still land partially, and the error says which happened. */
const syncQueue = createSerialQueue();
async function readBookUserData(slug: string) {
  const [progress, settings, bookmarks, highlights,
    rangeHighlights, notes, practice, stats, theme] =
    await Promise.all([
      getJSON<unknown>(key.progress(slug), null),
      getJSON<unknown>(key.settings(slug), null),
      getJSON<unknown>(key.bookmarks(slug), null),
      getJSON<unknown>(key.highlights(slug), null),
      getJSON<unknown>(key.rangeHighlights(slug), null),
      getJSON<unknown>(key.notes(slug), null),
      getJSON<unknown>(key.practice(slug), null),
      getJSON<unknown>(key.stats(slug), null),
      getJSON<unknown>(key.theme(slug), null),
    ]);
  return {progress, settings, bookmarks, highlights,
    rangeHighlights, notes, practice, stats, theme};
}
async function loadSyncSlugIndex(): Promise<string[]> {
  const raw = await getJSON<unknown>(key.syncSlugIndex, []);
  return Array.isArray(raw)
    ? raw.filter((x): x is string =>
        typeof x === 'string' && x.length <= 200).slice(0, 5000)
    : [];
}
async function setSyncSlugIndex(slugs: string[]) {
  // Replace, never just grow (prune path): callers pass the
  // retained set (syncSlugsToRetain), so slugs with no data left
  // drop out instead of riding every future export.
  await setJSON(key.syncSlugIndex, [...new Set(slugs)]);
}
async function discoverSyncSlugs(
  seed: string[],
): Promise<string[]> {
  const slugs = new Set(seed);
  for (const slug of await loadSyncSlugIndex()) slugs.add(slug);
  try {
    for (const slug of syncSlugsFromStorageKeys(
        await AsyncStorage.getAllKeys())) slugs.add(slug);
  } catch { /* enumeration unavailable: index + seed still cover */ }
  const [collections, prefs] = await Promise.all(
    [loadCollections(), loadLibraryPrefs()]);
  for (const slug of Object.keys(collections)) slugs.add(slug);
  for (const slug of Object.keys(prefs.lastOpened)) slugs.add(slug);
  return [...slugs];
}
export async function collectSyncBundle(
  slugs: string[], exportedAt: number,
): Promise<SyncBundle> {
  const books: Record<string, unknown> = Object.create(null);
  for (const slug of [...new Set(slugs)])
    books[slug] = await readBookUserData(slug);
  const [collections, libraryPrefs, dailyReading, catalogs] =
    await Promise.all([loadCollections(), loadLibraryPrefs(),
      loadDailyReading(), loadCatalogUrls()]);
  // Guarded prefs/daily carry sortChosen/goalChosen presence;
  // buildSyncBundle omits unchosen defaults (NO-GO round 2).
  return buildSyncBundle(
    {books, collections, libraryPrefs, dailyReading, catalogs},
    exportedAt);
}
/** Collect an export bundle (installed + retained removed-book
 * slugs). Does NOT record the sync timestamp: the caller marks
 * it only after the share actually completes, so a dismissed
 * share sheet cannot make this device treat its own settings as
 * already-synced. */
export function exportSyncBundle(
  installedSlugs: string[],
): Promise<SyncBundle> {
  return syncQueue.enqueue(async () => {
    const slugs = await discoverSyncSlugs(installedSlugs);
    const collected = await collectSyncBundle(slugs, Date.now());
    // Prune empty retained slugs from bundle + index; installed
    // books and slugs with data/collections/lastOpened stay.
    const retain = syncSlugsToRetain(collected, installedSlugs);
    const books: SyncBundle['books'] = Object.create(null);
    for (const slug of retain) books[slug] = collected.books[slug];
    const bundle = {...collected, books};
    await setSyncSlugIndex(retain);
    return bundle;
  });
}
export async function markSyncExported(exportedAt: number) {
  const raw = await getJSON<unknown>(key.syncSyncedAt, 0);
  const prev = typeof raw === 'number' && Number.isFinite(raw)
    ? clampFutureMs(raw) : 0;
  await setJSON(key.syncSyncedAt,
    Math.max(prev, clampFutureMs(exportedAt)));
}
const BOOK_SYNC_KEYS = [
  key.progress, key.settings, key.bookmarks, key.highlights,
  key.rangeHighlights, key.notes, key.practice, key.stats,
  key.theme,
];
export function importSyncBundle(
  imported: SyncBundle, installedSlugs: string[],
): Promise<{summary: SyncSummary; catalogs: string[]}> {
  return syncQueue.enqueue(async () => {
    const slugs = await discoverSyncSlugs([...installedSlugs,
      ...Object.keys(imported.books),
      ...Object.keys(imported.collections),
      ...Object.keys(imported.libraryPrefs.lastOpened)]);
    const local = await collectSyncBundle(slugs, Date.now());
    const syncedAtRaw = await getJSON<unknown>(key.syncSyncedAt, 0);
    const localSyncedAt = typeof syncedAtRaw === 'number' &&
      Number.isFinite(syncedAtRaw) && syncedAtRaw > 0
      ? clampFutureMs(syncedAtRaw) : 0;
    // Merge first: cap violations throw by name before any write.
    const {bundle, summary} = mergeSyncBundles(
      local, imported, localSyncedAt);
    const writeKeys = [
      ...Object.keys(bundle.books).flatMap(slug =>
        BOOK_SYNC_KEYS.map(k => k(slug))),
      key.collections, key.libraryPrefs, key.dailyReading,
      CATALOGS, key.syncSyncedAt, key.syncSlugIndex,
    ];
    const snapshot = new Map<string, string | null>();
    for (const k of writeKeys)
      snapshot.set(k, await AsyncStorage.getItem(k));
    const [prevCollections, prevPrefs, prevDaily] =
      await Promise.all([loadCollections(), loadLibraryPrefs(),
        loadDailyReading()]);
    try {
      for (const [slug, data] of Object.entries(bundle.books)) {
        await setJSON(key.progress(slug), data.progress);
        await setJSON(key.settings(slug), data.settings);
        await setJSON(key.bookmarks(slug), data.bookmarks);
        await setJSON(key.highlights(slug), data.highlights);
        await setJSON(key.rangeHighlights(slug),
          data.rangeHighlights);
        await setJSON(key.notes(slug), data.notes);
        await setJSON(key.practice(slug), data.practice);
        await setJSON(key.stats(slug), data.stats);
        // Absent theme stays absent (presence semantics): writing
        // 'auto' would mint an explicit choice nobody made.
        if (data.theme !== undefined)
          await setJSON(key.theme(slug), data.theme);
        else await AsyncStorage.removeItem(key.theme(slug));
      }
      // Global values go through the shared cache/queues so a
      // reader or library already holding them sees the merged
      // value; absent sort/goal keep this device's current ones.
      await updateCollections(() => bundle.collections);
      await updateLibraryPrefs(cur => ({
        sort: bundle.libraryPrefs.sort ?? cur.sort,
        // A sort that arrived in the bundle is a chosen sort;
        // an absent one preserves this device's presence flag.
        ...(bundle.libraryPrefs.sort !== undefined
          ? {sortChosen: true} : {}),
        lastOpened: bundle.libraryPrefs.lastOpened}));
      await updateDailyReading(cur => ({
        days: bundle.dailyReading.days,
        goalMinutes: bundle.dailyReading.goalMinutes ??
          cur.goalMinutes,
        ...(bundle.dailyReading.goalMinutes !== undefined
          ? {goalChosen: true} : {})}));
      await saveCatalogUrls(bundle.catalogs);
      await setSyncSlugIndex(
        syncSlugsToRetain(bundle, installedSlugs));
      await setJSON(key.syncSyncedAt,
        Math.max(localSyncedAt, imported.exportedAt));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      try {
        for (const [k, raw] of snapshot)
          if (raw === null) await AsyncStorage.removeItem(k);
          else await AsyncStorage.setItem(k, raw);
        await updateCollections(() => prevCollections);
        await updateLibraryPrefs(() => prevPrefs);
        await updateDailyReading(() => prevDaily);
      } catch (rollbackError) {
        throw new Error(
          `Sync import failed (${msg}) and rollback was ` +
          `incomplete (${rollbackError instanceof Error
            ? rollbackError.message : rollbackError}) — ` +
          'some merged data may remain');
      }
      throw new Error(
        `Sync import failed and was rolled back: ${msg}`);
    }
    return {summary, catalogs: bundle.catalogs};
  });
}
