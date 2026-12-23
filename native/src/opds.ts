// OPDS catalog support (build 12): OPDS 1.x Atom feeds and OPDS 2.0
// JSON, parsed in pure TypeScript (no XML dependency in the app).
// A catalog the user adds may be a Threadbound library.json or an
// OPDS feed; store.ts sniffs which. OPDS entries are either
// navigation (another feed to browse) or acquisition (an EPUB to
// import through epub.ts). Pure — validate.py unit-checks fixtures.
//
// Untrusted-feed bounds (NO-GO round 2): raw <entry>/<link>
// occurrences are counted and capped before any per-entry work, and
// entries are paired by a single forward scan (epub.ts
// pairedTagBlocks) — the old lazy-regex entry match rescanned to
// EOF per unclosed <entry>, quadratic on a crafted 4 MB catalog.
// OPDS 2.0 JSON is shape-guarded throughout (NO-GO round 4): a
// feed is untrusted JSON, so null/non-object publications,
// navigation entries, links, images, metadata, and authors are
// dropped or defaulted, never dereferenced into a TypeError.
// Typeless links (NO-GO round 6): many real feeds omit the type
// attribute on acquisition/navigation links. An acquisition-rel
// link with no type is an EPUB acquisition unless its href names
// another format (.pdf/.mobi/…); a typeless .epub href with no
// rel acquires too, and typeless subsection/collection links
// navigate. A declared non-EPUB type still drops the entry.
// Every href (acquisition, navigation, cover, next page) is
// scheme-allowlisted to http/https after resolution (NO-GO
// round 5): a feed must never hand the installer a
// javascript:/data:/file: URL, however it is spelled or
// entity-encoded. A disallowed href is dropped like a missing
// one, so a later valid link or a navigation fallback still
// surfaces instead of the entry being offered broken.
import {
  boundRawTagOccurrences, decodeEntities, findOpenTag,
  firstTagContent, openTags, pairedTagBlocks, stripTags, tagAttr,
} from './epub';
import {MAX_CATALOG_ENTRIES} from './download';

export interface OpdsEntry {
  id: string;
  title: string;
  author?: string;
  summary?: string;
  coverUrl?: string;
  /** EPUB acquisition link (install = import this EPUB). */
  epubUrl?: string;
  /** Sub-feed to browse. */
  navigationUrl?: string;
}
export interface OpdsFeed {
  title: string;
  entries: OpdsEntry[];
  nextUrl?: string;
}

const MAX_FEED_LINKS = 10000;
const MAX_ENTRY_LINKS = 256;

function resolve(base: string, href: string): string | undefined {
  try {
    const u = new URL(decodeEntities(href).trim(), base);
    return u.protocol === 'http:' || u.protocol === 'https:'
      ? u.toString() : undefined;
  } catch { return undefined; }
}
function textOf(xml: string, tag: string): string {
  const content = firstTagContent(xml, tag);
  return content === null ? '' : stripTags(content);
}
function attrOf(attrs: string, name: string): string {
  return tagAttr(attrs, name) ?? '';
}

const ACQUISITION = /^http:\/\/opds-spec\.org\/acquisition/;
const IMAGE = /^http:\/\/opds-spec\.org\/image/;
const NON_EPUB_HREF = /\.(pdf|mobi|azw3?|cbz|cbr|mp3|m4[ab]|txt|html?)([?#]|$)/i;
function isEpubLink(rel: string, type: string, href: string): boolean {
  const t = type.toLowerCase();
  if (t) return /epub/.test(t) && !/image|subsection/.test(rel);
  // Typeless: acquisition rel (or a bare .epub href) acquires,
  // unless the href itself names a non-EPUB format.
  if (NON_EPUB_HREF.test(href) || /image|subsection/.test(rel))
    return false;
  return ACQUISITION.test(rel) || /acquisition/.test(rel) ||
    /\.epub([?#]|$)/i.test(href);
}
function isNavigationLink(rel: string, type: string): boolean {
  const t = type.toLowerCase();
  return /subsection|collection/.test(rel) ||
    ((/atom\+xml|opds\+json/.test(t)) &&
     rel !== 'self' && rel !== 'alternate');
}

/** OPDS 1.x Atom. Entry links decide the kind: an
 * application/epub+zip acquisition link installs; an Atom
 * subsection/self-typed link navigates. Entries with neither
 * (e.g. PDF-only) are dropped, never offered as broken installs.
 * Raw entry occurrences past the per-page cap — kept or dropped —
 * fail by name before parsing, as do unclosed entries. */
export function parseOpdsAtom(xml: string, baseUrl: string): OpdsFeed {
  if (typeof xml !== 'string')
    throw new Error('catalog: malformed OPDS feed');
  boundRawTagOccurrences(xml, 'link', MAX_FEED_LINKS,
    `catalog: too many <link> occurrences (cap ${MAX_FEED_LINKS} per page)`);
  const firstEntry = findOpenTag(xml, 'entry', 0,
    'catalog: malformed OPDS feed');
  const feedHead = firstEntry ? xml.slice(0, firstEntry.start) : xml;
  const title = textOf(feedHead, 'title').slice(0, 300) || 'OPDS catalog';
  let nextUrl: string | undefined;
  for (const tag of openTags(feedHead, 'link', {
    cap: MAX_FEED_LINKS,
    tooMany: `catalog: too many <link> occurrences (cap ${MAX_FEED_LINKS} per page)`,
    malformed: 'catalog: malformed OPDS feed',
  })) {
    if (attrOf(tag.attrs, 'rel') === 'next')
      nextUrl = nextUrl ?? resolve(baseUrl, attrOf(tag.attrs, 'href'));
  }
  const entries: OpdsEntry[] = [];
  for (const block of pairedTagBlocks(xml, 'entry', {
    cap: MAX_CATALOG_ENTRIES,
    tooMany:
      `catalog: too many entries (cap ${MAX_CATALOG_ENTRIES} per page)`,
    malformed: 'catalog: malformed OPDS feed',
  })) {
    const e = block.content;
    const entryTitle = textOf(e, 'title').slice(0, 300);
    if (!entryTitle) continue;
    const authorBlock = firstTagContent(e, 'author') ?? '';
    let epubUrl: string | undefined;
    let navigationUrl: string | undefined;
    let coverUrl: string | undefined;
    for (const tag of openTags(e, 'link', {
      cap: MAX_ENTRY_LINKS,
      tooMany:
        `catalog: too many <link> occurrences in one entry (cap ${MAX_ENTRY_LINKS})`,
      malformed: 'catalog: malformed OPDS feed',
    })) {
      const rel = attrOf(tag.attrs, 'rel');
      const type = attrOf(tag.attrs, 'type');
      const href = attrOf(tag.attrs, 'href');
      if (!href) continue;
      if (isEpubLink(rel, type, href))
        epubUrl = epubUrl ?? resolve(baseUrl, href);
      else if (IMAGE.test(rel) || /image/.test(rel))
        coverUrl = coverUrl ?? resolve(baseUrl, href);
      else if (isNavigationLink(rel, type))
        navigationUrl = navigationUrl ?? resolve(baseUrl, href);
    }
    if (!epubUrl && !navigationUrl) continue;
    entries.push({
      id: textOf(e, 'id').slice(0, 500) || epubUrl || navigationUrl || entryTitle,
      title: entryTitle,
      author: textOf(authorBlock, 'name').slice(0, 200) || undefined,
      summary: (textOf(e, 'summary') || textOf(e, 'content')).slice(0, 280) || undefined,
      coverUrl, epubUrl,
      navigationUrl: epubUrl ? undefined : navigationUrl,
    });
  }
  return {title, entries, nextUrl};
}

interface Opds2Link {rel?: string; href?: string; type?: string}

// Shape guards for untrusted OPDS 2.0 JSON (NO-GO round 4): every
// value read out of the parsed JSON is checked before use. Null
// or non-object entries/links/images/authors are dropped, a null
// or non-object metadata/root defaults to {}, and scalar fields
// (title, href, author name, ...) are taken only as strings
// (bare numbers stringified, as feeds emit them for identifiers)
// rather than coerced through String()/slice into a crash or a
// "[object Object]" catalog entry.
type JsonRecord = Record<string, unknown>;
function isRecord(v: unknown): v is JsonRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function recordOf(v: unknown): JsonRecord {
  return isRecord(v) ? v : {};
}
function stringOf(v: unknown): string {
  return typeof v === 'string' ? v
    : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
}
function linksOf(v: unknown, baseUrl: string): Opds2Link[] {
  if (!Array.isArray(v)) return [];
  const links: Opds2Link[] = [];
  for (const l of v) {
    if (!isRecord(l)) continue;
    const rawHref = stringOf(l.href);
    // Resolved + scheme-allowlisted here, so a javascript:/data:
    // acquisition link is dropped before entry selection and a
    // later valid link can still win.
    const href = rawHref ? resolve(baseUrl, rawHref) : undefined;
    if (!href) continue;
    // rel may be a string or an array of strings (OPDS 2.0).
    const rel = Array.isArray(l.rel)
      ? l.rel.map(stringOf).filter(Boolean).join(' ')
      : stringOf(l.rel);
    links.push({href,
      rel: rel || undefined,
      type: stringOf(l.type) || undefined});
  }
  return links;
}
function authorOf(v: unknown): string {
  if (Array.isArray(v))
    return v.map(a => isRecord(a) ? stringOf(a.name) : stringOf(a))
      .filter(Boolean).join(', ');
  return isRecord(v) ? stringOf(v.name) : stringOf(v);
}

function opds2Entry(
  pub: unknown, baseUrl: string, navigationEntry = false,
): OpdsEntry | null {
  if (!isRecord(pub)) return null;
  const meta = recordOf(pub.metadata);
  const title = stringOf(meta.title).slice(0, 300);
  if (!title) return null;
  const links = linksOf(pub.links, baseUrl);
  const images = linksOf(pub.images, baseUrl);
  const epub = links.find(l =>
    isEpubLink(l.rel ?? '', l.type ?? '', l.href ?? ''));
  // A navigation[] entry's link navigates even when typeless and
  // rel-less (its placement in navigation[] is the declaration);
  // publication links need a navigation rel/type as before.
  const nav = links.find(l =>
    isNavigationLink(l.rel ?? '', l.type ?? '')) ??
    (navigationEntry
      ? links.find(l => l !== epub && !isEpubLink(
          l.rel ?? '', l.type ?? '', l.href ?? ''))
      : undefined);
  if (!epub?.href && !nav?.href) return null;
  return {
    id: (stringOf(meta.identifier) || epub?.href || nav?.href || title)
      .slice(0, 500),
    title,
    author: authorOf(meta.author).slice(0, 200) || undefined,
    summary: stringOf(meta.description).slice(0, 280) || undefined,
    coverUrl: images[0]?.href,
    epubUrl: epub?.href,
    navigationUrl: !epub?.href ? nav?.href : undefined,
  };
}

/** OPDS 2.0 JSON: publications[] acquire, navigation[] browse,
 * links[] rel=next paginates. Raw publication+navigation count is
 * bounded by the per-page cap before any entry is processed, kept
 * or dropped — same bound as Atom raw <entry> occurrences.
 * Null/non-object shapes anywhere in the feed are guarded
 * (recordOf/linksOf/authorOf), never a TypeError. */
export function parseOpdsJson(data: unknown, baseUrl: string): OpdsFeed {
  const root = recordOf(data);
  const meta = recordOf(root.metadata);
  const publications = Array.isArray(root.publications)
    ? root.publications : [];
  const navigation = Array.isArray(root.navigation)
    ? root.navigation : [];
  if (publications.length + navigation.length > MAX_CATALOG_ENTRIES)
    throw new Error(
      `catalog: too many entries (cap ${MAX_CATALOG_ENTRIES} per page)`);
  const entries: OpdsEntry[] = [];
  for (const pub of publications) {
    const e = opds2Entry(pub, baseUrl);
    if (e) entries.push(e);
  }
  for (const nav of navigation) {
    if (!isRecord(nav)) continue;
    const e = opds2Entry(
      {metadata: {title: nav.title}, links: nav.links}, baseUrl, true);
    if (e) entries.push(e);
  }
  const next = linksOf(root.links, baseUrl)
    .find(l => l.rel === 'next' && l.href);
  return {
    title: stringOf(meta.title).slice(0, 300) || 'OPDS catalog',
    entries,
    nextUrl: next?.href,
  };
}

/** Sniff a fetched catalog body: OPDS Atom, OPDS 2 JSON, or neither
 * (caller falls back to library.json). */
export function parseOpds(body: string, baseUrl: string): OpdsFeed | null {
  if (typeof body !== 'string') return null;
  const trimmed = body.trimStart();
  if (trimmed.startsWith('<')) {
    if (/<feed\b/i.test(trimmed) &&
        (/opds/i.test(trimmed.slice(0, 4096)) || /<entry\b/i.test(trimmed)))
      return parseOpdsAtom(body, baseUrl);
    return null;
  }
  if (trimmed.startsWith('{')) {
    try {
      const data: unknown = JSON.parse(body);
      if (isRecord(data) &&
          (Array.isArray(data.publications) ||
           Array.isArray(data.navigation)))
        return parseOpdsJson(data, baseUrl);
    } catch (e) {
      // A cap verdict from parseOpdsJson is a named error, not
      // "not OPDS": rethrow it instead of falling back silently.
      if (e instanceof Error && /catalog: too many entries/.test(e.message))
        throw e;
      return null;
    }
  }
  return null;
}
