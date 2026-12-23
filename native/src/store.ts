// On-device only. No keys, no server, no demo mode.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {BookPackage} from './types';
import {dedupeCatalogUrls} from './reader-tools';

const INSTALLED = 'books.installed.v1'; // BookPackage[] installed by URL
export const key = {
  progress: (slug: string) => `books.progress.${slug}`,
  settings: (slug: string) => `books.settings.${slug}`,
  practice: (slug: string) => `books.practice.${slug}`,
  notes: (slug: string) => `books.notes.${slug}`,
  theme: (slug: string) => `books.theme.${slug}`,
  bookmarks: (slug: string) => `books.bookmarks.${slug}`,
  highlights: (slug: string) => `books.highlights.${slug}`,
  stats: (slug: string) => `books.stats.${slug}`,
};
export async function loadInstalled(): Promise<BookPackage[]> {
  try { return JSON.parse((await AsyncStorage.getItem(INSTALLED)) ?? '[]'); }
  catch { return []; }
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

/** Install/update a book package from a URL.
 * Accepts a folder URL (…/three-kingdoms/ → meta.json + book.epub + cover.jpg)
 * or a direct meta.json URL. Validates meta; passages come from the
 * package's passages.json when present (web reader export), else the EPUB
 * is recorded and passages must be parsed — v1: folder packages published
 * by this repo include passages via meta-adjacent JSON (see README).
 * Progress/practice/notes are keyed by slug+passageId, so updating a
 * package in place preserves them (passage IDs are stable). */
export async function fetchPackage(url: string): Promise<BookPackage> {
  const base = url.endsWith('.json') ? url.replace(/[^/]+$/, '') : url.replace(/\/?$/, '/');
  const metaRes = await fetch(base + 'meta.json');
  if (!metaRes.ok) throw new Error(`meta.json: HTTP ${metaRes.status}`);
  const meta = await metaRes.json();
  if (!meta.slug || !meta.title) throw new Error('Invalid meta.json: slug/title required');
  let passages: BookPackage['passages'] = [];
  let spans: BookPackage['spans'] = [];
  const pRes = await fetch(base + 'passages.json').catch(() => null);
  if (pRes?.ok) { const p = await pRes.json(); passages = p.passages ?? []; spans = p.spans ?? []; }
  // Respect declared chapter scope (e.g. sanguo ships 120 chapters of
  // passages; meta declares the chapter(s) this package presents).
  const limit = (meta.chapters ?? []).reduce(
    (n: number, c: {passages?: number}) => n + (c.passages ?? 0), 0);
  if (limit > 0) passages = passages.slice(0, limit);
  if (!passages.length) throw new Error('No passages.json in package (EPUB-only install not yet supported)');
  // Book-provided views/plugins travel with the package: views/index.json
  // lists view files (layers, entity index, agent views).
  const views: NonNullable<BookPackage['views']> = [];
  const idxRes = await fetch(base + 'views/index.json').catch(() => null);
  if (idxRes?.ok) {
    const idx = await idxRes.json();
    for (const f of idx.views ?? []) {
      const vRes = await fetch(base + 'views/' + f).catch(() => null);
      if (vRes?.ok) views.push(await vRes.json());
    }
  }
  return {meta, passages, spans, views, source: base, coverUrl: base + 'cover.jpg'};
}

/** Check a package's source for a newer meta.version; returns the updated
 * package or null. Caller swaps it in place — user data is untouched. */
export async function checkUpdate(pkg: BookPackage): Promise<BookPackage | null> {
  if (!pkg.source.startsWith('http')) return null;
  try {
    const fresh = await fetchPackage(pkg.source);
    return (fresh.meta.version ?? 1) > (pkg.meta.version ?? 1) ? fresh : null;
  } catch { return null; }
}

export interface CatalogEntry { slug: string; title: string; subtitle?: string; url: string; sourceUrl?: string; }
/** A catalog is an install source, not bundled data: fetch its book list
 * (library.json: {books: [slug | {slug,title,subtitle,url}]}), resolve
 * titles from each book's meta.json. Nothing is installed until chosen. */
export async function fetchCatalog(catalogUrl: string): Promise<CatalogEntry[]> {
  const res = await fetch(catalogUrl);
  if (!res.ok) throw new Error(`catalog: HTTP ${res.status}`);
  const data = await res.json();
  const base = catalogUrl.replace(/[^/]+$/, '');
  const entries: CatalogEntry[] = [];
  for (const b of data.books ?? []) {
    if (typeof b === 'string') {
      const url = base + b + '/';
      try {
        const m = await (await fetch(url + 'meta.json')).json();
        entries.push({slug: b, title: m.title ?? b, subtitle: m.subtitle ?? m.author, url, sourceUrl: catalogUrl});
      } catch { entries.push({slug: b, title: b, url, sourceUrl: catalogUrl}); }
    } else if (b?.slug) {
      entries.push({slug: b.slug, title: b.title ?? b.slug,
        subtitle: b.subtitle, url: b.url ?? base + b.slug + '/', sourceUrl: catalogUrl});
    }
  }
  return entries;
}
export const DEFAULT_CATALOG = 'https://books-coral-eight.vercel.app/library.json';

/** User-configurable catalogs (build 11): the persisted list of
 * catalog URLs the Add-book sheet reads. First run seeds the default
 * catalog; after that the list is entirely the user's — removing
 * every catalog (including the default) sticks. */
const CATALOGS = 'books.catalogs.v1';
export async function loadCatalogUrls(): Promise<string[]> {
  const stored = await getJSON<string[] | null>(CATALOGS, null);
  return stored === null ? [DEFAULT_CATALOG] : dedupeCatalogUrls(stored);
}
export async function saveCatalogUrls(urls: string[]) {
  await setJSON(CATALOGS, dedupeCatalogUrls(urls));
}
export interface CatalogSource {
  url: string; entries: CatalogEntry[]; error?: string;
}
/** Fetch every configured catalog; one bad catalog reports its own
 * error and never blanks the others. */
export async function fetchCatalogs(urls: string[]): Promise<CatalogSource[]> {
  return Promise.all(urls.map(async url => {
    try { return {url, entries: await fetchCatalog(url)}; }
    catch (e) {
      return {url, entries: [],
        error: e instanceof Error ? e.message : String(e)};
    }
  }));
}
