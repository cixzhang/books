// On-device only. No keys, no server, no demo mode.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {BookPackage} from './types';

const INSTALLED = 'books.installed.v1'; // BookPackage[] installed by URL
export const key = {
  progress: (slug: string) => `books.progress.${slug}`,
  settings: (slug: string) => `books.settings.${slug}`,
  practice: (slug: string) => `books.practice.${slug}`,
  notes: (slug: string) => `books.notes.${slug}`,
  theme: (slug: string) => `books.theme.${slug}`,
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
  return {meta, passages, spans, source: base, coverUrl: base + 'cover.jpg'};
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
