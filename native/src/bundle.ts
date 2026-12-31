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
    ...(m.augmentation ? {augmentation: AUG_ENTRY} : {})};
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
