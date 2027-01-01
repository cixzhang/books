// One-file Threadbound package (2026-12-31, HSK3 Day 1 add-flow
// fix): a ZIP bundle carrying the book AND its augmentation, so
// opening one file installs both — no two-step EPUB-then-
// .threadbound dance, and no picker that greys out half the pair.
//
//   manifest.json            {format: "threadbound-bundle",
//                             version: 1, book: "book.epub",
//                             augmentation:
//                               "augmentation.threadbound"}
//   book.epub | book.pdf     the book (imported exactly as a
//                             shared EPUB/PDF: same content-
//                             addressed slug, progress survives)
//   augmentation.threadbound optional threadbound-augmentation
//                             JSON (build-20 vocabulary); its
//                             views merge into the installed
//                             package, validated against the
//                             book's passages before install.
//
// The bundle itself is usually named *.threadbound (the exported
// UTI the app already owns) or *.zip; bytes are sniffed (PK zip
// magic + manifest), extension is a hint. A legacy JSON
// .threadbound augmentation still works everywhere it did —
// classifyPickedFile tells the two apart by magic, not name.
// No React Native imports: validate.py compiles + fixtures this.
import type {BookPackage, ViewPackage} from './types';
import {decodeText, isEpubBytes, parseEpub, unzip} from './epub';
import {isPdfBytes, parsePdf} from './pdf';
import {
  MAX_AGENT_VIEW_CHARS, parseAugmentationPackage,
} from './agent';

export const BUNDLE_FORMAT = 'threadbound-bundle';
export const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const MANIFEST = 'manifest.json';
const BOOK_ENTRIES = ['book.epub', 'book.pdf'];
const AUG_ENTRY = 'augmentation.threadbound';

export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 &&
    bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

interface BundleManifest {
  book: string;
  augmentation?: string;
  update?: BundleUpdateDecl;
  series?: NonNullable<BookPackage['meta']['series']>;
}
function parseSeriesDecl(raw: unknown):
    NonNullable<BookPackage['meta']['series']> {
  const bad = (why: string) => new Error(
    `Threadbound package: manifest series ${why}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw bad('must be an object');
  const u = raw as Record<string, unknown>;
  if (typeof u.id !== 'string' || !SAFE_ID.test(u.id))
    throw bad('id must be a safe id');
  if (typeof u.title !== 'string' || !u.title ||
      u.title.length > 300 || /[\u0000-\u001f]/.test(u.title))
    throw bad('title required');
  return {id: u.id, title: u.title,
    ...(typeof u.volume === 'string' && u.volume &&
        u.volume.length <= 100 && !/[\u0000-\u001f]/.test(u.volume)
      ? {volume: u.volume} : {}),
    ...(typeof u.order === 'number' && Number.isFinite(u.order)
      ? {order: u.order} : {})};
}
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
function parseUpdateDecl(raw: unknown): BundleUpdateDecl {
  const bad = (why: string) => new Error(
    `Threadbound package: manifest update ${why}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw bad('must be an object');
  const u = raw as Record<string, unknown>;
  if (typeof u.bookId !== 'string' || !SAFE_ID.test(u.bookId))
    throw bad('bookId must be a safe id');
  if (typeof u.slug !== 'string' || !SAFE_ID.test(u.slug))
    throw bad('slug must be a safe id');
  if (typeof u.sequence !== 'number' ||
      !Number.isInteger(u.sequence) || u.sequence < 0 ||
      u.sequence > 1000000)
    throw bad('sequence must be a non-negative integer');
  if (!Array.isArray(u.chapters) || !u.chapters.length ||
      u.chapters.length > 512)
    throw bad('chapters must be a non-empty list (cap 512)');
  const seen = new Set<string>();
  const chapters = u.chapters.map((c, i) => {
    if (!c || typeof c !== 'object' || Array.isArray(c))
      throw bad(`chapters[${i}] must be an object`);
    const ch = c as Record<string, unknown>;
    if (typeof ch.id !== 'string' || !SAFE_ID.test(ch.id) ||
        seen.has(ch.id))
      throw bad(`chapters[${i}].id must be a unique safe id`);
    seen.add(ch.id);
    if (typeof ch.title !== 'string' || !ch.title ||
        ch.title.length > 300 ||
        /[\u0000-\u001f]/.test(ch.title))
      throw bad(`chapters[${i}].title required`);
    const order = typeof ch.order === 'number' &&
      Number.isFinite(ch.order) ? ch.order : i + 1;
    return {id: ch.id, title: ch.title, order,
      ...(typeof ch.note === 'string' && ch.note.length <= 300
        ? {note: ch.note} : {})};
  });
  const opt = (k: string, cap: number) =>
    typeof u[k] === 'string' && u[k] &&
    (u[k] as string).length <= cap &&
    !/[\u0000-\u001f]/.test(u[k] as string)
      ? {[k]: u[k] as string} : {};
  return {bookId: u.bookId, slug: u.slug,
    sequence: u.sequence, chapters,
    ...opt('title', 300), ...opt('subtitle', 200),
    ...opt('author', 200), ...opt('theme', 64)};
}

function parseManifest(raw: Uint8Array): BundleManifest {
  let parsed: unknown;
  try { parsed = JSON.parse(decodeText(raw)); }
  catch {
    throw new Error('Threadbound package: manifest.json is ' +
      'not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' ||
      Array.isArray(parsed))
    throw new Error('Threadbound package: manifest.json must ' +
      'be an object');
  const m = parsed as Record<string, unknown>;
  if (m.format !== BUNDLE_FORMAT)
    throw new Error(`Threadbound package: manifest format is ` +
      `not ${BUNDLE_FORMAT}`);
  if (m.version !== 1)
    throw new Error('Threadbound package: unsupported bundle ' +
      `version ${String(m.version)}`);
  if (typeof m.book !== 'string' ||
      !BOOK_ENTRIES.includes(m.book))
    throw new Error('Threadbound package: manifest book must ' +
      'be book.epub or book.pdf');
  if (m.augmentation !== undefined &&
      m.augmentation !== AUG_ENTRY)
    throw new Error('Threadbound package: manifest ' +
      `augmentation must be ${AUG_ENTRY}`);
  return {book: m.book,
    ...(m.augmentation ? {augmentation: AUG_ENTRY} : {}),
    ...(m.update !== undefined
      ? {update: parseUpdateDecl(m.update)} : {}),
    ...(m.series !== undefined
      ? {series: parseSeriesDecl(m.series)} : {})};
}

/** Merge an augmentation package's views into a book package
 * (same-id views replace). Validated by the build-20 gate:
 * target slug must match, passage IDs must exist, drift warns
 * (returned, never silently swallowed). */
export function mergeAugmentationIntoPackage(
  pkg: BookPackage, text: string,
): {pkg: BookPackage; titles: string[]; warnings: string[]} {
  const parsed = parseAugmentationPackage(text, pkg);
  const byId = new Map<string, ViewPackage>();
  for (const v of pkg.views ?? []) byId.set(v.id, v);
  for (const {view} of parsed.views) byId.set(view.id, view);
  return {
    pkg: {...pkg, views: [...byId.values()]},
    titles: parsed.views.map(v => v.view.title),
    warnings: parsed.warnings,
  };
}

/** Parse a one-file bundle. Returns null when the ZIP is not a
 * bundle at all (no manifest — a plain EPUB), so callers can
 * fall through to EPUB import; a manifest that claims to be a
 * bundle but is malformed rejects by name. */
export function parseThreadboundBundle(
  bytes: Uint8Array, name: string,
): {pkg: BookPackage; titles: string[]; warnings: string[]} | null {
  if (!isZipBytes(bytes)) return null;
  if (bytes.length > MAX_BUNDLE_BYTES)
    throw new Error('Threadbound package larger than ' +
      `${MAX_BUNDLE_BYTES / 1048576} MB import cap`);
  let entries: Map<string, Uint8Array>;
  try { entries = unzip(bytes); }
  catch (e) {
    // A .threadbound/.zip the reader picked that is not even a
    // readable ZIP: name it as a package failure, not EPUB.
    if (/\.(threadbound|tbview|zip)$/i.test(name))
      throw new Error('Threadbound package: not a readable ' +
        `ZIP bundle (${e instanceof Error ? e.message : e})`);
    return null;
  }
  const manifestRaw = entries.get(MANIFEST);
  if (!manifestRaw) {
    // Bytes decide: a plain EPUB renamed .threadbound/.zip is
    // still an EPUB (container.xml present), not a bundle.
    if (entries.has('META-INF/container.xml')) return null;
    if (/\.(threadbound|tbview|zip)$/i.test(name))
      throw new Error('Threadbound package: ZIP has no ' +
        'manifest.json — not a Threadbound bundle');
    return null;
  }
  const manifest = parseManifest(manifestRaw);
  for (const entry of entries.keys())
    if (entry.startsWith('__MACOSX/') ||
        entry.endsWith('/.DS_Store') || entry === '.DS_Store')
      continue; // Finder re-zip noise, never content
    else if (entry !== MANIFEST && entry !== manifest.book &&
        entry !== manifest.augmentation)
      throw new Error('Threadbound package: unexpected entry ' +
        `${entry.slice(0, 80)} (only manifest.json, ` +
        `${manifest.book}` +
        `${manifest.augmentation ? `, ${AUG_ENTRY}` : ''} ` +
        'belong in a bundle)');
  const bookBytes = entries.get(manifest.book);
  if (!bookBytes)
    throw new Error('Threadbound package: manifest names ' +
      `${manifest.book} but the bundle does not contain it`);
  let pkg: BookPackage;
  if (manifest.book === 'book.epub') {
    if (!isEpubBytes(bookBytes))
      throw new Error('Threadbound package: book.epub is not ' +
        'an EPUB');
    pkg = parseEpub(bookBytes, name);
  } else {
    if (!isPdfBytes(bookBytes))
      throw new Error('Threadbound package: book.pdf is not ' +
        'a PDF');
    pkg = parsePdf(bookBytes, name, name);
  }
  // Stable identity before augmentation merge: the
  // augmentation targets the canonical slug + chapter ids.
  if (manifest.update)
    pkg = applyBundleUpdateDecl(pkg, manifest.update);
  // A volume bundle lands in its series stack (2027-01-01).
  if (manifest.series)
    pkg = {...pkg, meta: {...pkg.meta, series: manifest.series}};
  if (!manifest.augmentation)
    return {pkg, titles: [], warnings: []};
  const augBytes = entries.get(AUG_ENTRY);
  if (!augBytes)
    throw new Error('Threadbound package: manifest names an ' +
      'augmentation but the bundle does not contain it');
  const text = decodeText(augBytes);
  if (text.length > MAX_AGENT_VIEW_CHARS)
    throw new Error('Threadbound package: augmentation too ' +
      `large (${text.length} characters, cap ` +
      `${MAX_AGENT_VIEW_CHARS})`);
  const merged = mergeAugmentationIntoPackage(pkg, text);
  return {pkg: merged.pkg, titles: merged.titles,
    warnings: merged.warnings};
}

/** Augmentation text inside a bundle, for lanes that preview
 * an augmentation against an already-open book (Agent panel).
 * Null when the file is not a bundle or carries none. */
export function bundleAugmentationText(
  bytes: Uint8Array,
): string | null {
  if (!isZipBytes(bytes)) return null;
  try {
    const entries = unzip(bytes);
    if (!entries.has(MANIFEST)) return null;
    const aug = entries.get(AUG_ENTRY);
    return aug ? decodeText(aug) : null;
  } catch { return null; }
}

export type PickedFile =
  | {kind: 'book'; pkg: BookPackage; titles: string[];
      warnings: string[]}
  | {kind: 'augmentation'; text: string};

/** Classify one picked/shared/dropped file by its bytes:
 * bundle ZIP or EPUB/PDF -> book (augmentation already merged
 * for a bundle); JSON -> legacy augmentation package. */
export function classifyPickedFile(
  bytes: Uint8Array, name: string,
): PickedFile {
  const bundle = parseThreadboundBundle(bytes, name);
  if (bundle) return {kind: 'book', ...bundle};
  if (isEpubBytes(bytes))
    return {kind: 'book', pkg: parseEpub(bytes, name),
      titles: [], warnings: []};
  if (isPdfBytes(bytes))
    return {kind: 'book', pkg: parsePdf(bytes, name, name),
      titles: [], warnings: []};
  const head = decodeText(bytes.subarray(0, 4096)).trimStart();
  if (head.startsWith('{')) {
    const text = decodeText(bytes);
    if (text.length > MAX_AGENT_VIEW_CHARS * 2)
      throw new Error('Augmentation package: too large ' +
        `(${text.length} characters)`);
    return {kind: 'augmentation', text};
  }
  throw new Error('That file is not a Threadbound package, ' +
    'EPUB, or PDF');
}

/** Bundle-as-update (2027-01-01, HSK3 daily duplicates in
 * Cindy's library screenshot): a serial/daily bundle declares
 * a stable identity in manifest.update, so opening Day N
 * updates the one book instead of minting a content-addressed
 * copy per day. Chapters union by canonical id and sort by
 * declared order (out-of-order arrival lands in place);
 * passage ids are canonical chapter ids, so progress/settings
 * (slug-keyed) survive. An older sequence never downgrades
 * title/cover/passage text, but chapters it carries that the
 * library lacks still append. Legacy per-day copies (same
 * title, overlapping text, no bookId) collapse into the
 * stable book; their slugs + passage-id maps return so the
 * shell migrates progress/settings/marks before removing. */
export interface BundleUpdateDecl {
  bookId: string; slug: string; sequence: number;
  title?: string; subtitle?: string; author?: string;
  theme?: string;
  chapters: {id: string; title: string; order: number;
    note?: string}[];
}
export interface BundleMergeResult {
  list: BookPackage[]; pkg: BookPackage;
  addedChapters: {id: string; title: string}[];
  collapsedSlugs: string[];
  migrations: {fromSlug: string;
    passageIdMap: Record<string, string>}[];
  duplicate: boolean; updated: boolean;
}

function chapterOrderOf(id: string): number {
  const m = /(\d+)\s*$/.exec(id);
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
}
function passageSortKey(id: string): [number, string] {
  const m = /-p(\d+)$/.exec(id);
  return [m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER, id];
}

/** Apply a manifest update declaration to a freshly parsed
 * bundle book: stable slug/bookId/sequence, canonical
 * chapter + passage ids (by chapter position, so a standalone
 * Day-3 EPUB whose only chapter imports as ch1 lands as ch3). */
export function applyBundleUpdateDecl(
  pkg: BookPackage, decl: BundleUpdateDecl,
): BookPackage {
  const incoming = pkg.meta.chapters ?? [];
  if (incoming.length !== decl.chapters.length)
    throw new Error('Threadbound package: update declares ' +
      `${decl.chapters.length} chapter(s) but the book ` +
      `contains ${incoming.length}`);
  const idMap = new Map<string, string>();
  let at = 0;
  const chapters = decl.chapters.map((c, i) => {
    const count = incoming[i].passages;
    for (let j = 0; j < count; j++) {
      const old = pkg.passages[at + j];
      if (old) idMap.set(old.id,
        `${c.id}-p${String(j + 1).padStart(3, '0')}`);
    }
    at += count;
    return {id: c.id, title: c.title, passages: count,
      order: c.order, ...(c.note ? {note: c.note} : {})};
  });
  const remap = (id: string) => idMap.get(id) ?? id;
  const sortedChapters = [...chapters].sort((a, b) =>
    a.order - b.order);
  const rank = new Map(sortedChapters.map((c, i) => [c.id, i]));
  const sortedPassages = pkg.passages
    .map(p => ({...p, id: remap(p.id)}))
    .sort((a, b) => {
      const ca = [...rank.keys()].find(id =>
        a.id.startsWith(id + '-p')) ?? '';
      const cb = [...rank.keys()].find(id =>
        b.id.startsWith(id + '-p')) ?? '';
      return (rank.get(ca) ?? 99) - (rank.get(cb) ?? 99);
    });
  return {...pkg,
    meta: {...pkg.meta, slug: decl.slug, bookId: decl.bookId,
      updateSequence: decl.sequence,
      version: Math.max(pkg.meta.version ?? 1, decl.sequence),
      ...(decl.title ? {title: decl.title} : {}),
      ...(decl.subtitle ? {subtitle: decl.subtitle} : {}),
      ...(decl.author ? {author: decl.author} : {}),
      ...(decl.theme ? {theme: decl.theme} : {}),
      chapters: sortedChapters},
    passages: sortedPassages,
    spans: pkg.spans.map(s => ({...s,
      passageId: remap(s.passageId)})),
    views: (pkg.views ?? []).map(v => ({...v,
      augmentations: (v.augmentations ?? []).map(a =>
        ({...a, passageId: remap(a.passageId)}))}))};
}

function textOf(p: {zh?: string; en?: string}): string {
  return (p.zh ?? p.en ?? '').trim();
}

/** Remap a legacy per-day copy into canonical ids: a passage
 * whose text already exists in the merged book maps to that
 * passage; otherwise it appends to the chapter whose title
 * matches its legacy chapter (or a legacy chapter of its own). */
function remapLegacy(
  legacy: BookPackage, canonical: BookPackage,
): {pkg: BookPackage; passageIdMap: Record<string, string>} {
  const byText = new Map<string, string>();
  for (const p of canonical.passages)
    if (textOf(p)) byText.set(textOf(p), p.id);
  const canonChapters = canonical.meta.chapters ?? [];
  const legacyChapters = legacy.meta.chapters ?? [];
  const counts = new Map(canonChapters.map(c => [c.id, c.passages]));
  const passageIdMap: Record<string, string> = {};
  const passages = legacy.passages.map((p, i) => {
    const hit = textOf(p) ? byText.get(textOf(p)) : undefined;
    if (hit) { passageIdMap[p.id] = hit; return {...p, id: hit}; }
    let start = 0, li = 0;
    while (li < legacyChapters.length - 1 &&
        i >= start + legacyChapters[li].passages) {
      start += legacyChapters[li].passages; li++;
    }
    const title = legacyChapters[li]?.title;
    const target = canonChapters.find(c => c.title === title);
    const chapterId = target?.id ??
      `legacy-${legacy.meta.slug.slice(-6)}-` +
      `${legacyChapters[li]?.id ?? 'ch1'}`;
    const n = (counts.get(chapterId) ?? 0) + 1;
    counts.set(chapterId, n);
    const id = `${chapterId}-p${String(n).padStart(3, '0')}`;
    passageIdMap[p.id] = id;
    return {...p, id};
  });
  const remap = (id: string) => passageIdMap[id] ?? id;
  const extraChapters = [...counts.entries()]
    .filter(([id]) => !canonChapters.some(c => c.id === id))
    .map(([id, n]) => ({id, title: id, passages: n,
      order: 100000 + chapterOrderOf(id)}));
  return {passageIdMap, pkg: {...legacy, passages,
    meta: {...legacy.meta,
      chapters: [...canonChapters, ...extraChapters]},
    spans: legacy.spans.map(s => ({...s,
      passageId: remap(s.passageId)})),
    views: (legacy.views ?? []).map(v => ({...v,
      augmentations: (v.augmentations ?? []).map(a =>
        ({...a, passageId: remap(a.passageId)}))}))}};
}

function isLegacyDuplicate(
  candidate: BookPackage, incoming: BookPackage,
): boolean {
  if (candidate.meta.slug === incoming.meta.slug ||
      candidate.meta.bookId) return false;
  if (candidate.meta.title !== incoming.meta.title) return false;
  const incomingText = new Set(incoming.passages.map(textOf)
    .filter(Boolean));
  const mine = candidate.passages.map(textOf).filter(Boolean);
  if (!mine.length || !incomingText.size) return false;
  const overlap = mine.filter(t => incomingText.has(t)).length;
  // A per-day copy is (mostly) a subset of the consolidated
  // book; a different edition sharing a title is not.
  return overlap >= Math.ceil(mine.length * 0.5);
}

function mergeTwo(
  base: BookPackage, incoming: BookPackage,
  incomingWins: boolean,
): BookPackage {
  const chaptersById = new Map<string,
    NonNullable<BookPackage['meta']['chapters']>[number]>();
  for (const c of base.meta.chapters ?? [])
    chaptersById.set(c.id, c);
  for (const c of incoming.meta.chapters ?? [])
    if (incomingWins || !chaptersById.has(c.id))
      chaptersById.set(c.id, c);
  const passagesById = new Map(base.passages.map(p => [p.id, p]));
  for (const p of incoming.passages)
    if (incomingWins || !passagesById.has(p.id))
      passagesById.set(p.id, p);
  const chapterRank = new Map([...chaptersById.values()]
    .map(c => [c.id, c.order ?? chapterOrderOf(c.id)]));
  const rankOf = (id: string) => {
    let best = Number.MAX_SAFE_INTEGER, bestLen = -1;
    for (const [cid, rank] of chapterRank)
      if (id.startsWith(cid + '-p') && cid.length > bestLen) {
        best = rank; bestLen = cid.length;
      }
    return best;
  };
  const passages = [...passagesById.values()].sort((a, b) =>
    rankOf(a.id) - rankOf(b.id) ||
    passageSortKey(a.id)[0] - passageSortKey(b.id)[0] ||
    a.id.localeCompare(b.id));
  const chapters = [...chaptersById.values()]
    .map(c => ({...c, passages: passages.filter(p =>
      p.id.startsWith(c.id + '-p')).length}))
    .filter(c => c.passages > 0)
    .sort((a, b) => (a.order ?? chapterOrderOf(a.id)) -
      (b.order ?? chapterOrderOf(b.id)) ||
      a.id.localeCompare(b.id));
  const viewsById = new Map<string, ViewPackage>();
  for (const v of base.views ?? []) viewsById.set(v.id, v);
  for (const v of incoming.views ?? []) {
    const prev = viewsById.get(v.id);
    if (!prev) { viewsById.set(v.id, v); continue; }
    const augs = new Map((prev.augmentations ?? [])
      .map(a => [a.passageId, a]));
    for (const a of v.augmentations ?? [])
      if (incomingWins || !augs.has(a.passageId))
        augs.set(a.passageId, a);
    viewsById.set(v.id, {...(incomingWins ? v : prev),
      augmentations: [...augs.values()]});
  }
  const spanKey = (s: BookPackage['spans'][number]) =>
    `${s.passageId}|${s.kind}|${s.text}`;
  const spans = [...new Map(
    (incomingWins ? [...base.spans, ...incoming.spans]
      : [...incoming.spans, ...base.spans])
    .map(s => [spanKey(s), s])).values()];
  const meta = {...base.meta,
    ...(incomingWins ? {
      title: incoming.meta.title,
      ...(incoming.meta.subtitle
        ? {subtitle: incoming.meta.subtitle} : {}),
      ...(incoming.meta.author
        ? {author: incoming.meta.author} : {}),
      ...(incoming.meta.theme
        ? {theme: incoming.meta.theme} : {}),
      ...(incoming.meta.settings
        ? {settings: incoming.meta.settings} : {}),
      ...(incoming.meta.demoText
        ? {demoText: incoming.meta.demoText} : {}),
    } : {}),
    slug: incoming.meta.slug,
    ...(incomingWins && incoming.meta.series
      ? {series: incoming.meta.series}
      : base.meta.series ? {series: base.meta.series}
      : incoming.meta.series
        ? {series: incoming.meta.series} : {}),
    bookId: incoming.meta.bookId ?? base.meta.bookId,
    updateSequence: Math.max(base.meta.updateSequence ?? 0,
      incoming.meta.updateSequence ?? 0),
    version: Math.max(base.meta.version ?? 1,
      incoming.meta.version ?? 1),
    chapters};
  return {...base, meta, passages, spans,
    views: [...viewsById.values()],
    coverUrl: incomingWins && incoming.coverUrl
      ? incoming.coverUrl
      : base.coverUrl ?? incoming.coverUrl,
    source: base.source || incoming.source,
    sourceKind: base.sourceKind ?? incoming.sourceKind,
    ...(incomingWins && incoming.viewer
      ? {viewer: incoming.viewer} : {})};
}

/** Install-or-update one book into the library list. Plain
 * books (no bookId) keep the old upsert-by-slug behavior.
 * Bundle updates union chapters, collapse legacy duplicates,
 * and report what was new. Pure: user-data migration for
 * collapsed slugs is the shell's job (migrations returned). */
export function mergeBundleUpdate(
  list: BookPackage[], incoming: BookPackage,
): BundleMergeResult {
  if (!incoming.meta.bookId) {
    const pkg = incoming;
    return {list: [...list.filter(b =>
        b.meta.slug !== pkg.meta.slug), pkg],
      pkg, addedChapters: [], collapsedSlugs: [],
      migrations: [], duplicate: false, updated: true};
  }
  const bySlug = list.find(b =>
    b.meta.slug === incoming.meta.slug);
  const byBookId = list.find(b =>
    b.meta.bookId === incoming.meta.bookId);
  if (bySlug && byBookId && bySlug !== byBookId)
    throw new Error('Threadbound package: identity collision ' +
      `— slug ${incoming.meta.slug} and bookId ` +
      `${incoming.meta.bookId} belong to different books; ` +
      'refusing to merge either');
  const existing = byBookId ?? bySlug;
  if (existing && !existing.meta.bookId &&
      !isLegacyDuplicate(existing, incoming) &&
      existing.meta.title !== incoming.meta.title)
    throw new Error('Threadbound package: identity collision ' +
      `— a different book already uses slug ` +
      `${incoming.meta.slug}; refusing to absorb it`);
  const legacy = list.filter(b => b !== existing &&
    isLegacyDuplicate(b, incoming));
  const incomingWins = !existing ||
    (incoming.meta.updateSequence ?? 0) >=
      (existing.meta.updateSequence ?? 0);
  let merged = existing
    ? mergeTwo(existing, incoming, incomingWins)
    : incoming;
  const migrations: BundleMergeResult['migrations'] = [];
  for (const old of legacy) {
    const remapped = remapLegacy(old, merged);
    migrations.push({fromSlug: old.meta.slug,
      passageIdMap: remapped.passageIdMap});
    // Legacy text never overwrites canonical text.
    merged = mergeTwo(merged, remapped.pkg, false);
    merged = {...merged, meta: {...merged.meta,
      slug: incoming.meta.slug, bookId: incoming.meta.bookId,
      title: incomingWins ? incoming.meta.title
        : merged.meta.title}};
  }
  // Chapters already present via legacy copies are not new:
  // match by chapter title or majority passage-text overlap.
  const legacyTitles = new Set(legacy.flatMap(b =>
    (b.meta.chapters ?? []).map(c => c.title)));
  const legacyText = new Set(legacy.flatMap(b =>
    b.passages.map(textOf).filter(Boolean)));
  const beforeIds = new Set((existing?.meta.chapters ?? [])
    .map(c => c.id));
  for (const c of incoming.meta.chapters ?? []) {
    if (legacyTitles.has(c.title)) beforeIds.add(c.id);
    const ps = incoming.passages.filter(p =>
      p.id.startsWith(c.id + '-p'));
    if (ps.length && ps.filter(p =>
        legacyText.has(textOf(p))).length >=
        Math.ceil(ps.length / 2)) beforeIds.add(c.id);
  }
  const addedChapters = (merged.meta.chapters ?? [])
    .filter(c => !beforeIds.has(c.id) &&
      (incoming.meta.chapters ?? []).some(x => x.id === c.id))
    .map(c => ({id: c.id, title: c.title}));
  const unchanged = !!existing &&
    merged.passages.length === existing.passages.length &&
    merged.meta.title === existing.meta.title &&
    (merged.coverUrl ?? '') === (existing.coverUrl ?? '') &&
    merged.passages.every((p, i) =>
      p.id === existing.passages[i]?.id &&
      textOf(p) === textOf(existing.passages[i]));
  const duplicate = !!existing && !legacy.length &&
    !addedChapters.length && unchanged &&
    (incoming.meta.updateSequence ?? 0) <=
      (existing.meta.updateSequence ?? 0);
  merged = {...merged, meta: {...merged.meta,
    newChapterIds: existing || legacy.length
      ? addedChapters.map(c => c.id) : []}};
  if (existing && existing.meta.slug !== incoming.meta.slug)
    migrations.push({fromSlug: existing.meta.slug,
      passageIdMap: Object.fromEntries(
        existing.passages.map(p => [p.id, p.id]))});
  const drop = new Set([existing?.meta.slug,
    ...legacy.map(b => b.meta.slug)]);
  return {list: [...list.filter(b => !drop.has(b.meta.slug)),
      merged],
    pkg: merged, addedChapters,
    collapsedSlugs: legacy.map(b => b.meta.slug),
    migrations, duplicate, updated: !duplicate};
}
