// Library organization, reading goals, font pairing, and reader
// display settings (build 13). Pure functions, no RN imports, so
// validate.py unit-checks them directly. All stored shapes are
// guarded on load: corrupt/hand-edited values drop to defaults,
// never crash the library or reader.
import type {BookPackage, SettingsValues} from './types';

// ---- Collections / tags -------------------------------------------

export type Collections = Record<string, string[]>;
export const MAX_COLLECTIONS_PER_BOOK = 32;
export const MAX_COLLECTION_NAME_CHARS = 48;
export const MAX_COLLECTION_BOOKS = 500;

export function normalizeCollection(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.replace(/\s+/g, ' ').trim()
    .slice(0, MAX_COLLECTION_NAME_CHARS);
}

export function guardCollections(v: unknown): Collections {
  // Null-prototype: slugs are package-controlled and may be
  // 'constructor'/'__proto__' — plain-object lookups crash.
  const out: Collections = Object.create(null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [slug, tags] of Object.entries(
      v as Record<string, unknown>).slice(0, MAX_COLLECTION_BOOKS)) {
    if (!Array.isArray(tags)) continue;
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const t of tags) {
      const name = normalizeCollection(t);
      const k = name.toLowerCase();
      if (name && !seen.has(k)) { seen.add(k); clean.push(name); }
      if (clean.length >= MAX_COLLECTIONS_PER_BOOK) break;
    }
    if (clean.length) out[slug] = clean;
  }
  return out;
}

export function toggleCollection(
  cols: Collections, slug: string, name: string,
): Collections {
  const clean = normalizeCollection(name);
  if (!clean) return cols;
  const cur = Object.prototype.hasOwnProperty.call(cols, slug) && Array.isArray(cols[slug])
    ? cols[slug] : [];
  const has = cur.some(t => t.toLowerCase() === clean.toLowerCase());
  const next = has
    ? cur.filter(t => t.toLowerCase() !== clean.toLowerCase())
    : cur.length >= MAX_COLLECTIONS_PER_BOOK ? cur : [...cur, clean];
  const out: Collections = Object.assign(Object.create(null), cols);
  if (next.length) out[slug] = next; else delete out[slug];
  return out;
}

/** Idempotent add (the detail sheet's Add button): adding an
 * already-assigned or over-cap collection changes nothing —
 * it must never toggle off. Returns null when at cap. */
export function addCollection(
  cols: Collections, slug: string, name: string,
): Collections | null {
  const clean = normalizeCollection(name);
  if (!clean) return cols;
  const cur = Object.prototype.hasOwnProperty.call(cols, slug) && Array.isArray(cols[slug])
    ? cols[slug] : [];
  if (cur.some(t => t.toLowerCase() === clean.toLowerCase()))
    return cols;
  if (cur.length >= MAX_COLLECTIONS_PER_BOOK) return null;
  const out: Collections = Object.assign(Object.create(null), cols);
  out[slug] = [...cur, clean];
  return out;
}

export function allCollections(cols: Collections): string[] {
  const seen = new Map<string, string>();
  for (const tags of Object.values(cols))
    for (const t of tags)
      if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()]
    .sort((a, b) => a.localeCompare(b, undefined, {sensitivity: 'base'}));
}

// ---- Library search / sort ----------------------------------------

export type LibrarySort = 'recent' | 'title' | 'author' | 'progress';
export const LIBRARY_SORTS: {value: LibrarySort; label: string}[] = [
  {value: 'recent', label: 'Recently read'},
  {value: 'title', label: 'Title'},
  {value: 'author', label: 'Author'},
  {value: 'progress', label: 'Progress'},
];

export interface LibraryPrefs {
  sort: LibrarySort;
  lastOpened: Record<string, number>;
  /** Presence (build-15 NO-GO round 2): sort always carries a
   * value (the 'recent' default), so sync needs to know whether
   * the reader ever chose it. Absent/false = never chosen; the
   * collect path must not mint the default as a choice. */
  sortChosen?: boolean;
}

export function guardLibraryPrefs(v: unknown): LibraryPrefs {
  const out: LibraryPrefs = {sort: 'recent', sortChosen: false,
    lastOpened: Object.create(null)};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const raw = v as Record<string, unknown>;
  if (LIBRARY_SORTS.some(s => s.value === raw.sort)) {
    out.sort = raw.sort as LibrarySort;
    // Explicit flag wins; pre-flag stored data: a non-default
    // sort must have been chosen/imported, a stored 'recent'
    // may just be the default written by a lastOpened update.
    out.sortChosen = raw.sortChosen === true ||
      (raw.sortChosen !== false && out.sort !== 'recent');
  }
  if (raw.lastOpened && typeof raw.lastOpened === 'object' &&
      !Array.isArray(raw.lastOpened)) {
    for (const [slug, t] of Object.entries(
        raw.lastOpened as Record<string, unknown>)
        .slice(0, MAX_COLLECTION_BOOKS))
      if (typeof t === 'number' && Number.isFinite(t) && t > 0)
        // Future last-opened (imported bundle) clamps to now +
        // clock skew; it must not pin a book atop Recent forever.
        out.lastOpened[slug] = Math.min(t, Date.now() + 5 * 60 * 1000);
  }
  return out;
}

export function filterSortBooks(
  books: BookPackage[],
  opts: {
    query?: string; collection?: string; sort?: LibrarySort;
    collections?: Collections;
    progress?: Record<string, number>;
    lastOpened?: Record<string, number>;
  },
): BookPackage[] {
  const fold = (x: string) => x.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold((opts.query ?? '').trim()).slice(0, 100);
  const col = (opts.collection ?? '').trim().toLowerCase();
  const cols = opts.collections ?? {};
  const out = books.filter(b => {
    const tags = Object.prototype.hasOwnProperty.call(cols, b.meta.slug) &&
      Array.isArray(cols[b.meta.slug]) ? cols[b.meta.slug] : [];
    if (col && !tags.some(t => t.toLowerCase() === col)) return false;
    if (!q) return true;
    const hay = [b.meta.title, b.meta.subtitle ?? '',
      b.meta.author ?? '', ...tags].join('\n');
    const folded = fold(hay);
    return q.split(/\s+/).every(word => folded.includes(word));
  });
  const byTitle = (a: BookPackage, b: BookPackage) =>
    a.meta.title.localeCompare(b.meta.title, undefined,
      {sensitivity: 'base'});
  switch (opts.sort ?? 'recent') {
    case 'title': out.sort(byTitle); break;
    case 'author':
      out.sort((a, b) =>
        ((a.meta.author ? 0 : 1) - (b.meta.author ? 0 : 1)) ||
        (a.meta.author ?? '').localeCompare(b.meta.author ?? '',
          undefined, {sensitivity: 'base'}) || byTitle(a, b));
      break;
    case 'progress':
      out.sort((a, b) =>
        ((opts.progress?.[b.meta.slug] ?? 0) -
         (opts.progress?.[a.meta.slug] ?? 0)) || byTitle(a, b));
      break;
    default:
      out.sort((a, b) =>
        ((opts.lastOpened?.[b.meta.slug] ?? 0) -
         (opts.lastOpened?.[a.meta.slug] ?? 0)) || byTitle(a, b));
  }
  return out;
}

// ---- Reading goal + streak ----------------------------------------
// Global (all books) daily seconds, keyed by local date. The goal
// is minutes/day; the streak counts consecutive goal-met days
// ending today, or yesterday when today is not met yet (a streak
// is not broken until the day ends).

export interface DailyReading {
  days: Record<string, number>;
  goalMinutes: number;
  /** Presence, same rule as LibraryPrefs.sortChosen: false/absent
   * = the default goal, never chosen, must not sync as a choice. */
  goalChosen?: boolean;
}
export const DEFAULT_GOAL_MINUTES = 20;
export const MAX_GOAL_MINUTES = 240;
const MAX_DAYS_KEPT = 400;
export const MAX_DAILY_DAYS = MAX_DAYS_KEPT;

export function dateKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function guardDailyReading(v: unknown): DailyReading {
  const out: DailyReading = {days: {},
    goalMinutes: DEFAULT_GOAL_MINUTES, goalChosen: false};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const raw = v as Record<string, unknown>;
  if (typeof raw.goalMinutes === 'number' &&
      Number.isFinite(raw.goalMinutes)) {
    out.goalMinutes = Math.min(120,
      Math.max(1, Math.round(raw.goalMinutes)));
    out.goalChosen = raw.goalChosen === true ||
      (raw.goalChosen !== false &&
       out.goalMinutes !== DEFAULT_GOAL_MINUTES);
  }
  if (raw.days && typeof raw.days === 'object' &&
      !Array.isArray(raw.days)) {
    // Future days past timezone skew (tomorrow) are corruption /
    // a poisoned import: dropped here, rejected by name at sync
    // parse. They must not inflate streaks or evict real history
    // from the 400-day retention window.
    const limit = dateKey(new Date(Date.now() + 24 * 3600 * 1000));
    const entries = Object.entries(raw.days as Record<string, unknown>)
      .filter(([k, s]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= limit &&
        !Number.isNaN(Date.parse(k)) &&
        dateKey(new Date(k + 'T12:00:00')) === k &&
        typeof s === 'number' && Number.isFinite(s) && s > 0)
      .sort(([a], [b]) => a < b ? -1 : 1)
      .slice(-MAX_DAYS_KEPT);
    for (const [k, s] of entries)
      out.days[k] = Math.min(s as number, 24 * 3600);
  }
  return out;
}

export function addReadingSeconds(
  daily: DailyReading, addSeconds: number, now: Date,
): DailyReading {
  if (!Number.isFinite(addSeconds) || addSeconds <= 0) return daily;
  const k = dateKey(now);
  const days = {...daily.days,
    [k]: Math.min(24 * 3600, (daily.days[k] ?? 0) + addSeconds)};
  const keys = Object.keys(days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_DAYS_KEPT)))
    delete days[old];
  return {...daily, days};
}

export function goalProgress(
  daily: DailyReading, now: Date,
): {todaySeconds: number; goalSeconds: number; fraction: number;
    met: boolean; streak: number} {
  const goalSeconds = daily.goalMinutes * 60;
  const todaySeconds = daily.days[dateKey(now)] ?? 0;
  const metOn = (d: Date) =>
    (daily.days[dateKey(d)] ?? 0) >= goalSeconds;
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(),
    now.getDate());
  if (!metOn(cursor)) cursor.setDate(cursor.getDate() - 1);
  while (metOn(cursor)) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
    if (streak > MAX_DAYS_KEPT) break;
  }
  return {todaySeconds, goalSeconds,
    fraction: Math.min(1, todaySeconds / goalSeconds),
    met: todaySeconds >= goalSeconds, streak};
}

// ---- Font pairing --------------------------------------------------
// Latin and CJK faces are independent settings; the legacy single
// `font` setting migrates to both. Only faces iOS ships are offered
// (no bundled fonts — that stays a ledger gap, stated honestly).

export const LATIN_FONTS = [
  {value: 'system', label: 'System'},
  {value: 'serif', label: 'Serif (Georgia)'},
  {value: 'sans', label: 'Sans (Helvetica)'},
];
export const CJK_FONTS = [
  {value: 'system', label: 'System'},
  {value: 'songti', label: 'Songti 宋体'},
  {value: 'pingfang', label: 'PingFang 苹方'},
  {value: 'serif', label: 'Serif fallback'},
];

export function resolveFonts(settings: SettingsValues): {
  latin: string; cjk: string;
  latinFamily?: string; cjkFamily?: string; fontFactor: number;
} {
  const legacy = String(settings.font ?? 'system');
  const latin = LATIN_FONTS.some(f => f.value === settings.latinFont)
    ? String(settings.latinFont)
    : ['serif', 'sans'].includes(legacy) ? legacy : 'system';
  const cjk = CJK_FONTS.some(f => f.value === settings.cjkFont)
    ? String(settings.cjkFont)
    : ['songti', 'pingfang', 'serif'].includes(legacy) ? legacy
    : 'system';
  return {
    latin, cjk,
    latinFamily: {serif: 'Georgia',
      sans: 'Helvetica Neue'}[latin],
    cjkFamily: {songti: 'Songti SC', pingfang: 'PingFang SC',
      serif: 'Georgia'}[cjk],
    // Serif/Songti glyphs run wider: the pagination estimator
    // scales by this so a font change re-paginates, never clips.
    fontFactor: (latin === 'serif' || cjk === 'songti' ||
      cjk === 'serif') ? 1.12 : latin === 'sans' ? 1.08 : 1,
  };
}

// ---- Justification + brightness ------------------------------------
// Brightness is a reader-only dim overlay (Apple Books style);
// there is no system-brightness API in RN/Expo core, and the
// settings label says reader brightness, not device brightness.

export function textAlignOf(settings: SettingsValues):
    'left' | 'justify' {
  return settings.textAlign === 'justify' ? 'justify' : 'left';
}

export function brightnessOf(settings: SettingsValues): number {
  const v = settings.brightness;
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(1, Math.max(0.3, v)) : 1;
}

export function dimOpacity(brightness: number): number {
  return Math.round((1 - Math.min(1, Math.max(0.3, brightness))) *
    0.65 * 1000) / 1000;
}

/** Series/manga stacks (2027-01-01): volumes sharing
 * meta.series.id collapse to ONE library entry (stacked
 * cover, expand to volumes in order); a lone volume and
 * non-series books stay plain cards — minimalist library
 * unchanged otherwise. Entry position = first volume's
 * position in the already sorted/filtered list. */
export type LibraryEntry =
  | {kind: 'book'; book: BookPackage}
  | {kind: 'series'; id: string; title: string;
     volumes: BookPackage[]};
export function groupLibrarySeries(
  books: BookPackage[],
): LibraryEntry[] {
  const bySeries = new Map<string, BookPackage[]>();
  for (const b of books) {
    const id = b.meta.series?.id;
    if (id) bySeries.set(id, [...(bySeries.get(id) ?? []), b]);
  }
  const out: LibraryEntry[] = [];
  const emitted = new Set<string>();
  for (const b of books) {
    const id = b.meta.series?.id;
    const volumes = id ? bySeries.get(id) : undefined;
    if (id && volumes && volumes.length > 1) {
      if (emitted.has(id)) continue;
      emitted.add(id);
      out.push({kind: 'series', id,
        title: b.meta.series!.title,
        volumes: [...volumes].sort((a, z) =>
          (a.meta.series?.order ?? Number.MAX_SAFE_INTEGER) -
            (z.meta.series?.order ?? Number.MAX_SAFE_INTEGER) ||
          a.meta.title.localeCompare(z.meta.title))});
    } else out.push({kind: 'book', book: b});
  }
  return out;
}
/** Same-title copies must not be indistinguishable in the
 * grid (2027-01-01: Day 1 vs Day 2 HSK3, same dc:title, blank
 * covers — opening the "Day 1" looking copy gave Ch.2).
 * Label = series volume, else first chapter title, else
 * subtitle, when another shown book shares the title. */
export function bookDisambiguationLabel(
  books: BookPackage[], book: BookPackage,
): string | undefined {
  if (book.meta.series?.volume)
    return `Vol. ${book.meta.series.volume}`;
  const dup = books.some(b => b !== book &&
    b.meta.title === book.meta.title);
  if (!dup) return undefined;
  return book.meta.chapters?.[0]?.title ??
    book.meta.subtitle ?? book.meta.author;
}

/** Library completion (2027-01-01): percent + checkmark done
 * badge on covers, aggregate on series stacks, per-volume in
 * the expanded stack. Done = the furthest place reached is
 * the book's final passage (percent exactly 100 by
 * progressPercent's rule) — rereading from the start keeps
 * the check, because completion reads furthest, not current
 * position. A bundle update appending chapters (HSK daily)
 * grows the total under the same furthest anchor, so percent
 * drops and the check clears until the new chapter is read;
 * the card's "New chapter" label explains the drop.
 * `started` is explicit because furthestIndex defaults to 0,
 * whose percent is the first passage, not "unread". */
export interface BookCompletion {
  percent: number; done: boolean; started: boolean;
  reached: number; total: number;
}
export function bookCompletion(
  total: number, currentPercent: number,
  furthestPercent: number, started: boolean,
): BookCompletion {
  const t = Number.isFinite(total) && total > 0
    ? Math.floor(total) : 0;
  if (!t || !started)
    return {percent: 0, done: false, started: false,
      reached: 0, total: t};
  const pct = Math.min(100, Math.max(0,
    Number.isFinite(currentPercent) ? currentPercent : 0,
    Number.isFinite(furthestPercent) ? furthestPercent : 0));
  const done = pct >= 100;
  return {percent: done ? 100 : pct, done, started: true,
    reached: done ? t
      : Math.min(t, Math.max(0, Math.round(pct / 100 * t))),
    total: t};
}
/** Stack aggregate is passage-weighted (a long volume counts
 * more than a short one), never a mean of percents. Done
 * only when every volume is done. */
export function seriesCompletion(
  volumes: BookCompletion[],
): BookCompletion & {doneVolumes: number} {
  const total = volumes.reduce((n, v) => n + v.total, 0);
  const reached = volumes.reduce((n, v) => n + v.reached, 0);
  const doneVolumes = volumes.filter(v => v.done).length;
  const done = volumes.length > 0 && total > 0 &&
    doneVolumes === volumes.length;
  return {percent: total ? reached / total * 100 : 0,
    done, started: volumes.some(v => v.started),
    reached, total, doneVolumes};
}
