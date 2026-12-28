// Sync export/import (build 15): a versioned JSON bundle of the
// reader's own data — per-book progress/settings/bookmarks/
// highlights/rangeHighlights/notes/practice/stats/theme plus
// collections, library prefs, daily reading, and catalogs — that
// moves between devices through the share sheet and a paste, with
// no server and no account (the product rule). Pure module:
// validate.py fixture-checks it; store.ts does the AsyncStorage IO.
//
// Merge semantics (documented, deterministic, loss-averse):
// - bookmarks/highlights/practice: union (deduped).
// - rangeHighlights: union by id (ref+field+range).
// - notes: union by passage; on conflict the newer bundle wins,
//   the local note wins when the import is not newer.
// - progress: furthest percent wins; ties take the newer bundle's
//   ref. Progress never moves backwards on import.
// - stats: max/merge — totalSeconds/sessions/furthestIndex/
//   lastReadAt take the max; todaySeconds takes the max when both
//   sides share a date, else the later date's value. All values
//   sanity-clamped by guardStats (reader-tools).
// - settings + theme + library sort + daily goal: the imported
//   value wins per key only when the bundle's exportedAt is newer
//   than this device's last sync timestamp (recorded after a
//   completed export share and on import; 0 = never synced, so a
//   first import fills missing keys but never clobbers the
//   settings of the device in hand). Presence matters: a bundle
//   that omits sort/goal/theme does not reset them to defaults,
//   while an explicit theme 'auto' in a newer bundle does sync
//   (it is a real choice, not an absence).
// - collections: union per book. libraryPrefs.lastOpened: max
//   per book. dailyReading.days: max per day (400-day retention).
//   catalogs: union.
// - Caps are hard and named (validator NO-GO): a merge whose slug
//   union, collections, lastOpened, marks, notes, or catalogs
//   would exceed a cap rejects by name before anything is
//   written — a book is never silently sliced out of a merge.
// - exportedAt is clamped to now + clock skew: a bundle dated in
//   the future cannot win every future merge or poison the
//   device's last-sync timestamp. Future daily-reading days
//   (past timezone skew) reject by name at parse.
import {
  guardCollections, guardDailyReading, guardLibraryPrefs,
  dateKey, LIBRARY_SORTS, MAX_COLLECTIONS_PER_BOOK,
  MAX_COLLECTION_BOOKS, MAX_DAILY_DAYS,
  type Collections, type LibrarySort,
} from './library-tools';
import {
  clampFutureMs, dedupeCatalogUrls, guardNotes, guardProgress,
  guardRangeHighlights, guardSettingsValues, guardStats,
  guardStringList, MAX_CATALOGS, MAX_USER_MARKS,
  type RangeHighlight, type ReadingStats,
} from './reader-tools';
import {shortUntrusted} from './package-guard';
import type {SettingsValues} from './types';

export const SYNC_FORMAT = 'threadbound-sync';
export const SYNC_VERSION = 1;
/** Paste cap: a full bundle at per-book mark caps is a few MB of
 * notes; 8M characters bounds parse + storage write work. */
export const MAX_SYNC_CHARS = 8_000_000;
export const MAX_SYNC_BOOKS = 500;

export interface SyncProgress {
  percent: number; ref?: string; updatedAt?: number;
}
export interface BookUserData {
  progress: SyncProgress;
  settings: SettingsValues;
  bookmarks: string[];
  highlights: string[];
  rangeHighlights: RangeHighlight[];
  notes: Record<string, string>;
  practice: string[];
  stats: ReadingStats;
  /** Absent = never chosen on the exporting device; 'auto' is an
   * explicit choice and syncs like any other theme. */
  theme?: string;
}
/** sort/goalMinutes are optional in a bundle: absence must not
 * clobber the importing device's values with guard defaults. */
export interface SyncLibraryPrefs {
  sort?: LibrarySort;
  lastOpened: Record<string, number>;
}
export interface SyncDailyReading {
  days: Record<string, number>;
  goalMinutes?: number;
}
export interface SyncBundle {
  format: typeof SYNC_FORMAT;
  version: typeof SYNC_VERSION;
  exportedAt: number;
  books: Record<string, BookUserData>;
  collections: Collections;
  libraryPrefs: SyncLibraryPrefs;
  dailyReading: SyncDailyReading;
  catalogs: string[];
}
export interface SyncSummary {
  books: number; bookmarks: number; highlights: number;
  rangeHighlights: number; notes: number; practice: number;
  collections: number; catalogs: number; settingsApplied: boolean;
  /** True when this device had never synced (syncedAt 0): the
   * import filled missing settings/theme/sort/goal only and
   * clobbered nothing the reader had set here. */
  firstImport: boolean;
}

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const SLUG_OK = /^[^\s/\\\u0000-\u001f]{1,200}$/;
const THEME_OK = /^[a-z0-9-]{1,64}$/;

export function emptyBookUserData(): BookUserData {
  return {
    progress: {percent: 0}, settings: {}, bookmarks: [],
    highlights: [], rangeHighlights: [], notes: {}, practice: [],
    stats: guardStats(null),
  };
}

/** Guard one book's user data (stored or imported): every field
 * shape-checked/capped/deduped by the same guards the reader load
 * path uses; malformed fields drop to defaults, valid ones keep.
 * Theme presence is preserved (see BookUserData.theme). */
export function guardBookUserData(
  v: unknown, now = Date.now(),
): BookUserData {
  if (!isRec(v)) return emptyBookUserData();
  const p = guardProgress(v.progress);
  const updatedAt = isRec(v.progress) &&
    typeof v.progress.updatedAt === 'number' &&
    Number.isFinite(v.progress.updatedAt) && v.progress.updatedAt > 0
    ? clampFutureMs(v.progress.updatedAt, now) : undefined;
  const theme = typeof v.theme === 'string' && THEME_OK.test(v.theme)
    ? v.theme : undefined;
  return {
    progress: {...p, ...(updatedAt ? {updatedAt} : {})},
    settings: guardSettingsValues(v.settings, {}),
    bookmarks: guardStringList(v.bookmarks),
    highlights: guardStringList(v.highlights),
    rangeHighlights: guardRangeHighlights(v.rangeHighlights),
    notes: guardNotes(v.notes),
    practice: guardStringList(v.practice),
    stats: guardStats(v.stats, now),
    ...(theme ? {theme} : {}),
  };
}

function slugCountOf(v: unknown): number {
  return isRec(v) ? Object.keys(v).length : 0;
}
function capError(what: string, count: number, cap: number,
    example?: string): Error {
  return new Error(
    `Sync import: ${what} would exceed the cap ` +
    `(${count}, cap ${cap})` +
    (example ? ` — first over-cap entry: ${shortUntrusted(example)}` : '') +
    '; nothing was imported');
}

/** Build a bundle from local/imported raw values. Over-cap slug
 * sets reject by name instead of slicing (a sliced book's data
 * would vanish without a word); sort/goal/theme presence is
 * preserved so defaults never masquerade as choices. */
export function buildSyncBundle(input: {
  books: Record<string, unknown>;
  collections: unknown; libraryPrefs: unknown;
  dailyReading: unknown; catalogs: unknown;
}, exportedAt: number, now = Date.now()): SyncBundle {
  const entries = Object.entries(input.books);
  if (entries.length > MAX_SYNC_BOOKS)
    throw capError('books', entries.length, MAX_SYNC_BOOKS,
      entries[MAX_SYNC_BOOKS]?.[0]);
  if (slugCountOf(input.collections) > MAX_COLLECTION_BOOKS)
    throw capError('collections', slugCountOf(input.collections),
      MAX_COLLECTION_BOOKS);
  const rawPrefs = isRec(input.libraryPrefs) ? input.libraryPrefs : {};
  if (slugCountOf(rawPrefs.lastOpened) > MAX_COLLECTION_BOOKS)
    throw capError('lastOpened entries',
      slugCountOf(rawPrefs.lastOpened), MAX_COLLECTION_BOOKS);
  const books: Record<string, BookUserData> = Object.create(null);
  for (const [slug, data] of entries) {
    if (!SLUG_OK.test(slug))
      throw new Error(
        `Sync: invalid book slug ${shortUntrusted(slug)}`);
    books[slug] = guardBookUserData(data, now);
  }
  const prefs = guardLibraryPrefs(input.libraryPrefs);
  const daily = guardDailyReading(input.dailyReading);
  // Presence: the collect path hands over guarded prefs/daily,
  // whose sort/goal always carry defaults. A sortChosen/
  // goalChosen flag of false means never chosen — omit, so a
  // default never masquerades as a choice on the other device.
  const sort = rawPrefs.sortChosen !== false &&
      LIBRARY_SORTS.some(s => s.value === rawPrefs.sort)
    ? rawPrefs.sort as LibrarySort : undefined;
  const rawDaily = isRec(input.dailyReading) ? input.dailyReading : {};
  const goal = rawDaily.goalChosen !== false &&
      typeof rawDaily.goalMinutes === 'number' &&
      Number.isFinite(rawDaily.goalMinutes)
    ? daily.goalMinutes : undefined;
  const catalogsIn = Array.isArray(input.catalogs)
    ? input.catalogs.filter((x): x is string =>
        typeof x === 'string') : [];
  return {
    format: SYNC_FORMAT, version: SYNC_VERSION,
    exportedAt: Number.isFinite(exportedAt) && exportedAt > 0
      ? clampFutureMs(exportedAt, now) : now,
    books,
    collections: guardCollections(input.collections),
    libraryPrefs: {
      ...(sort ? {sort} : {}),
      lastOpened: prefs.lastOpened,
    },
    dailyReading: {
      days: daily.days,
      ...(goal !== undefined ? {goalMinutes: goal} : {}),
    },
    catalogs: dedupeCatalogUrls(catalogsIn),
  };
}

/** Parse an untrusted pasted bundle. Root/format/version/size
 * problems are named errors (the import UI shows them verbatim);
 * malformed optional fields inside a valid bundle drop/default
 * through the guards, so a hand-trimmed bundle still imports.
 * Future exportedAt clamps; future daily days reject. */
export function parseSyncBundle(
  text: string, now = Date.now(),
): SyncBundle {
  if (typeof text !== 'string' || !text.trim())
    throw new Error('Sync import: paste a sync bundle first');
  if (text.length > MAX_SYNC_CHARS)
    throw new Error(
      `Sync import: bundle too large (${text.length} characters, ` +
      `cap ${MAX_SYNC_CHARS})`);
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw new Error('Sync import: not valid JSON'); }
  if (!isRec(raw))
    throw new Error('Sync import: bundle must be a JSON object');
  if (raw.format !== SYNC_FORMAT)
    throw new Error(
      'Sync import: not a Threadbound sync bundle ' +
      `(format ${shortUntrusted(raw.format)})`);
  if (raw.version !== SYNC_VERSION)
    throw new Error(
      `Sync import: unsupported bundle version ` +
      `${shortUntrusted(raw.version)} ` +
      `(this build reads version ${SYNC_VERSION})`);
  if (typeof raw.exportedAt !== 'number' ||
      !Number.isFinite(raw.exportedAt) || raw.exportedAt <= 0)
    throw new Error('Sync import: bundle has no valid exportedAt');
  if (raw.books !== undefined && !isRec(raw.books))
    throw new Error('Sync import: books must be an object keyed by slug');
  const bookEntries = Object.entries(
    isRec(raw.books) ? raw.books : {});
  if (bookEntries.length > MAX_SYNC_BOOKS)
    throw capError('books', bookEntries.length, MAX_SYNC_BOOKS,
      bookEntries[MAX_SYNC_BOOKS]?.[0]);
  for (const [slug, data] of bookEntries) {
    if (!SLUG_OK.test(slug))
      throw new Error(
        `Sync import: invalid book slug ${shortUntrusted(slug)}`);
    if (!isRec(data))
      throw new Error(
        `Sync import: book ${shortUntrusted(slug)} must be an object`);
    // Per-field caps reject by name at parse instead of the
    // guards silently truncating an imported book's marks.
    for (const field of ['bookmarks', 'highlights', 'practice',
        'rangeHighlights'] as const)
      if (Array.isArray(data[field]) &&
          data[field].length > MAX_USER_MARKS)
        throw capError(`${field} for ${shortUntrusted(slug)}`,
          data[field].length, MAX_USER_MARKS);
    if (isRec(data.notes) &&
        Object.keys(data.notes).length > MAX_USER_MARKS)
      throw capError(`notes for ${shortUntrusted(slug)}`,
        Object.keys(data.notes).length, MAX_USER_MARKS);
    if (isRec(data.settings) &&
        Object.keys(data.settings).length > 256)
      throw capError(`settings for ${shortUntrusted(slug)}`,
        Object.keys(data.settings).length, 256);
  }
  if (isRec(raw.collections))
    for (const [slug, names] of Object.entries(raw.collections))
      if (Array.isArray(names) &&
          names.length > MAX_COLLECTIONS_PER_BOOK)
        throw capError(
          `collections for ${shortUntrusted(slug)}`, names.length,
          MAX_COLLECTIONS_PER_BOOK);
  if (raw.catalogs !== undefined && !Array.isArray(raw.catalogs))
    throw new Error('Sync import: catalogs must be a list');
  if (Array.isArray(raw.catalogs) &&
      raw.catalogs.length > MAX_CATALOGS)
    throw capError('catalogs', raw.catalogs.length, MAX_CATALOGS);
  if (isRec(raw.dailyReading) && isRec(raw.dailyReading.days)) {
    const dayKeys = Object.keys(raw.dailyReading.days);
    if (dayKeys.length > MAX_DAILY_DAYS)
      throw capError('daily reading days', dayKeys.length,
        MAX_DAILY_DAYS);
    // Tomorrow is timezone skew; beyond that a future day is a
    // poisoned bundle and rejects by name, not silent streaks.
    const limit = dateKey(new Date(now + 24 * 3600 * 1000));
    const future = dayKeys.filter(k =>
      /^\d{4}-\d{2}-\d{2}$/.test(k) && k > limit).sort()[0];
    if (future)
      throw new Error(
        `Sync import: daily reading day ${future} is in the future`);
  }
  return buildSyncBundle({
    books: isRec(raw.books) ? raw.books : {},
    collections: raw.collections, libraryPrefs: raw.libraryPrefs,
    dailyReading: raw.dailyReading, catalogs: raw.catalogs,
  }, raw.exportedAt, now);
}

function unionList(
  a: string[], b: string[], what: string, slug: string,
): string[] {
  const out = guardStringList([...a, ...b], Number.MAX_SAFE_INTEGER);
  if (out.length > MAX_USER_MARKS)
    throw capError(`${what} for ${shortUntrusted(slug)}`,
      out.length, MAX_USER_MARKS);
  return out;
}
function mergeStatsMax(a: ReadingStats, b: ReadingStats): ReadingStats {
  const later = a.todayDate >= b.todayDate ? a : b;
  // Per-book history merges per day by max (same rule as the
  // global daily record): re-importing never double-counts.
  const days: Record<string, number> = {...(a.days ?? {})};
  for (const [k, sec] of Object.entries(b.days ?? {}))
    days[k] = Math.max(days[k] ?? 0, sec);
  for (const side of [a, b])
    if (side.todayDate && side.todaySeconds > 0)
      days[side.todayDate] = Math.max(
        days[side.todayDate] ?? 0, side.todaySeconds);
  return guardStats({
    days,
    totalSeconds: Math.max(a.totalSeconds, b.totalSeconds),
    todaySeconds: a.todayDate === b.todayDate
      ? Math.max(a.todaySeconds, b.todaySeconds)
      : later.todaySeconds,
    todayDate: later.todayDate,
    sessions: Math.max(a.sessions, b.sessions),
    lastReadAt: Math.max(a.lastReadAt, b.lastReadAt),
    furthestIndex: Math.max(a.furthestIndex, b.furthestIndex),
  });
}
function mergeBook(
  slug: string, local: BookUserData, imported: BookUserData,
  importedNewer: boolean,
): BookUserData {
  const progress = imported.progress.percent > local.progress.percent ||
      (imported.progress.percent === local.progress.percent &&
       importedNewer)
    ? imported.progress : local.progress;
  const rangeById = new Map<string, RangeHighlight>();
  for (const h of [...local.rangeHighlights,
      ...imported.rangeHighlights])
    if (!rangeById.has(h.id)) rangeById.set(h.id, h);
  if (rangeById.size > MAX_USER_MARKS)
    throw capError(
      `range highlights for ${shortUntrusted(slug)}`,
      rangeById.size, MAX_USER_MARKS);
  const notes: Record<string, string> =
    Object.assign(Object.create(null), local.notes);
  for (const [ref, note] of Object.entries(imported.notes))
    if (!(ref in notes) || importedNewer) notes[ref] = note;
  if (Object.keys(notes).length > MAX_USER_MARKS)
    throw capError(`notes for ${shortUntrusted(slug)}`,
      Object.keys(notes).length, MAX_USER_MARKS);
  // Theme: an explicit imported choice (including 'auto') wins
  // when the bundle is newer, and fills a never-chosen local
  // theme even when stale; absence never resets a local choice.
  if (Object.keys({...local.settings, ...imported.settings})
      .length > 256)
    throw capError(`settings for ${shortUntrusted(slug)}`,
      Object.keys({...local.settings, ...imported.settings}).length,
      256);
  const theme = imported.theme !== undefined &&
      (importedNewer || local.theme === undefined)
    ? imported.theme : local.theme;
  return {
    progress,
    settings: importedNewer
      ? {...local.settings, ...imported.settings}
      : {...imported.settings, ...local.settings},
    bookmarks: unionList(local.bookmarks, imported.bookmarks,
      'bookmarks', slug),
    highlights: unionList(local.highlights, imported.highlights,
      'highlights', slug),
    rangeHighlights: [...rangeById.values()],
    notes: guardNotes(notes),
    practice: unionList(local.practice, imported.practice,
      'practice', slug),
    stats: mergeStatsMax(local.stats, imported.stats),
    ...(theme ? {theme} : {}),
  };
}

/** Merge an imported bundle into the local one. `localSyncedAt` is
 * this device's last sync timestamp (0 = never): imported
 * settings/theme/sort/goal win only when the bundle is newer.
 * Over-cap unions throw by name before any write; the merged
 * bundle is re-guarded through buildSyncBundle so what is stored
 * is exactly what a later export would produce. */
export function mergeSyncBundles(
  local: SyncBundle, imported: SyncBundle, localSyncedAt: number,
  now = Date.now(),
): {bundle: SyncBundle; summary: SyncSummary} {
  const syncedAt = Number.isFinite(localSyncedAt) && localSyncedAt > 0
    ? clampFutureMs(localSyncedAt, now) : 0;
  // First import (never synced): exportedAt > 0 is always true,
  // so without the syncedAt gate a first import clobbered this
  // device's settings/theme/sort/goal — the opposite of the
  // documented fill-missing-only rule (NO-GO round 2).
  const firstImport = syncedAt === 0;
  const importedNewer = !firstImport &&
    imported.exportedAt > syncedAt;
  const slugs = [...new Set([...Object.keys(local.books),
    ...Object.keys(imported.books)])];
  if (slugs.length > MAX_SYNC_BOOKS)
    throw capError('merged books', slugs.length, MAX_SYNC_BOOKS,
      slugs[MAX_SYNC_BOOKS]);
  const books: Record<string, BookUserData> = Object.create(null);
  for (const slug of slugs) {
    const l = local.books[slug];
    const i = imported.books[slug];
    books[slug] = l && i ? mergeBook(slug, l, i, importedNewer)
      : guardBookUserData(i ?? l, now);
  }
  const colSlugs = [...new Set([...Object.keys(local.collections),
    ...Object.keys(imported.collections)])];
  if (colSlugs.length > MAX_COLLECTION_BOOKS)
    throw capError('merged collections', colSlugs.length,
      MAX_COLLECTION_BOOKS, colSlugs[MAX_COLLECTION_BOOKS]);
  const collections: Collections = Object.create(null);
  for (const slug of colSlugs) {
    const seen = new Set<string>(); const out: string[] = [];
    for (const name of [...(local.collections[slug] ?? []),
        ...(imported.collections[slug] ?? [])]) {
      const k = name.toLowerCase();
      if (!seen.has(k)) { seen.add(k); out.push(name); }
    }
    if (out.length > MAX_COLLECTIONS_PER_BOOK)
      throw capError(
        `collections for ${shortUntrusted(slug)}`, out.length,
        MAX_COLLECTIONS_PER_BOOK);
    if (out.length) collections[slug] = out;
  }
  const lastOpened: Record<string, number> = Object.create(null);
  for (const src of [local.libraryPrefs.lastOpened,
      imported.libraryPrefs.lastOpened])
    for (const [slug, t] of Object.entries(src))
      lastOpened[slug] = Math.max(lastOpened[slug] ?? 0,
        clampFutureMs(t, now));
  if (Object.keys(lastOpened).length > MAX_COLLECTION_BOOKS)
    throw capError('merged lastOpened entries',
      Object.keys(lastOpened).length, MAX_COLLECTION_BOOKS,
      Object.keys(lastOpened)[MAX_COLLECTION_BOOKS]);
  const days: Record<string, number> = {...local.dailyReading.days};
  for (const [day, s] of Object.entries(imported.dailyReading.days))
    days[day] = Math.max(days[day] ?? 0, s);
  const catalogUnion = dedupeCatalogUrls(
    [...local.catalogs, ...imported.catalogs],
    Number.MAX_SAFE_INTEGER);
  if (catalogUnion.length > MAX_CATALOGS)
    throw capError('merged catalogs', catalogUnion.length,
      MAX_CATALOGS, catalogUnion[MAX_CATALOGS]);
  const sort = imported.libraryPrefs.sort !== undefined &&
      (importedNewer || local.libraryPrefs.sort === undefined)
    ? imported.libraryPrefs.sort : local.libraryPrefs.sort;
  const goal = imported.dailyReading.goalMinutes !== undefined &&
      (importedNewer || local.dailyReading.goalMinutes === undefined)
    ? imported.dailyReading.goalMinutes
    : local.dailyReading.goalMinutes;
  // Re-guard the merged result (caps, clamps, presence) so the
  // stored shape is the guarded shape, never a hand-built one.
  const bundle = buildSyncBundle({
    books, collections,
    libraryPrefs: {...(sort ? {sort} : {}), lastOpened},
    dailyReading: {days,
      ...(goal !== undefined ? {goalMinutes: goal} : {})},
    catalogs: catalogUnion,
  }, Math.max(local.exportedAt, imported.exportedAt), now);
  const count = (fn: (b: BookUserData) => number) =>
    Object.values(bundle.books).reduce((n, b) => n + fn(b), 0);
  return {bundle, summary: {
    books: Object.keys(bundle.books).length,
    bookmarks: count(b => b.bookmarks.length),
    highlights: count(b => b.highlights.length),
    rangeHighlights: count(b => b.rangeHighlights.length),
    notes: count(b => Object.keys(b.notes).length),
    practice: count(b => b.practice.length),
    collections: Object.values(bundle.collections)
      .reduce((n, c) => n + c.length, 0),
    catalogs: bundle.catalogs.length,
    settingsApplied: importedNewer, firstImport,
  }};
}

export function syncSummaryText(s: SyncSummary): string {
  return `${s.books} book${s.books === 1 ? '' : 's'} · ` +
    `${s.bookmarks} bookmarks · ` +
    `${s.highlights + s.rangeHighlights} highlights · ` +
    `${s.notes} notes · ${s.practice} practice · ` +
    `${s.collections} collections · ${s.catalogs} catalogs` +
    (s.settingsApplied ? ' · settings applied'
      : s.firstImport
        ? ' · first import: settings filled in where unset, ' +
          'this device’s kept'
        : ' · local settings kept (bundle not newer)');
}

/** Serialize an export bundle, checking size against the import
 * cap BEFORE anything is shared or the sync timestamp marked
 * (NO-GO round 2): an over-cap bundle the other device would
 * reject by name must fail here by name, not after a share that
 * records this device as synced. */
export function serializeSyncBundle(bundle: SyncBundle): string {
  const text = JSON.stringify(bundle);
  if (text.length > MAX_SYNC_CHARS)
    throw new Error(
      `Sync export: bundle too large (${text.length} characters, ` +
      `cap ${MAX_SYNC_CHARS}) — too large to import on another ` +
      'device; nothing was shared and the sync timestamp is ' +
      'unchanged');
  return text;
}

export function isEmptyBookUserData(b: BookUserData): boolean {
  const st = b.stats;
  return b.progress.percent === 0 && !b.progress.ref &&
    !b.progress.updatedAt &&
    Object.keys(b.settings).length === 0 &&
    b.bookmarks.length === 0 && b.highlights.length === 0 &&
    b.rangeHighlights.length === 0 &&
    Object.keys(b.notes).length === 0 &&
    b.practice.length === 0 && b.theme === undefined &&
    st.totalSeconds === 0 && st.todaySeconds === 0 &&
    st.sessions === 0 && st.lastReadAt === 0 &&
    st.furthestIndex === 0;
}

/** Slug-index prune path (residual): the tracked index only ever
 * grew, so slugs whose retained data is gone (or never existed)
 * rode every export as empty books toward the 500-book cap.
 * Retain installed slugs, slugs with actual user data, and slugs
 * referenced by collections/lastOpened; prune the rest from the
 * index (and, on export, from the bundle — an empty book entry
 * carries nothing to sync). */
export function syncSlugsToRetain(
  bundle: SyncBundle, keepSlugs: readonly string[],
): string[] {
  const keep = new Set(keepSlugs);
  return Object.keys(bundle.books).filter(slug =>
    keep.has(slug) ||
    !isEmptyBookUserData(bundle.books[slug]) ||
    (bundle.collections[slug]?.length ?? 0) > 0 ||
    bundle.libraryPrefs.lastOpened[slug] !== undefined);
}

/** Slugs with retained per-book user data, recovered from storage
 * keys (build-15 validator NO-GO): removing a book keeps its
 * progress/notes for reinstall, so export must include those
 * slugs even though the book is not installed — the installed
 * list alone silently left removed books out of the bundle.
 * Only synced field prefixes count (agent views are not synced).
 * store.ts unions this with a tracked slug index, so export is
 * complete even where key enumeration is unavailable. */
export const SYNC_KEY_PREFIXES = [
  'books.progress.', 'books.settings.', 'books.bookmarks.',
  'books.highlights.', 'books.rangeHighlights.', 'books.notes.',
  'books.practice.', 'books.stats.', 'books.theme.',
] as const;
export function syncSlugsFromStorageKeys(
  keys: readonly string[],
): string[] {
  const out = new Set<string>();
  for (const k of keys)
    for (const prefix of SYNC_KEY_PREFIXES)
      if (k.startsWith(prefix)) {
        const slug = k.slice(prefix.length);
        if (SLUG_OK.test(slug)) out.add(slug);
        break;
      }
  return [...out];
}
