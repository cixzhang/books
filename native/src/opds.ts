// OPDS catalog support (build 12): OPDS 1.x Atom feeds and OPDS 2.0
// JSON, parsed in pure TypeScript (no XML dependency in the app).
// A catalog the user adds may be a Threadbound library.json or an
// OPDS feed; store.ts sniffs which. OPDS entries are either
// navigation (another feed to browse) or acquisition (an EPUB to
// import through epub.ts, or — build 20 — a PDF through pdf.ts;
// EPUB wins when an entry offers both, it carries structure a
// PDF extraction cannot). Pure — validate.py unit-checks fixtures.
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
  boundRawTagOccurrences, findOpenTag,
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
  /** PDF acquisition link (build 20; used only when no EPUB). */
  pdfUrl?: string;
  /** Sub-feed to browse. */
  navigationUrl?: string;
}
export interface OpdsFeed {
  title: string;
  entries: OpdsEntry[];
  nextUrl?: string;
  /** Search URL template ({searchTerms}/{query} placeholder) or
   * an OpenSearch description URL to resolve (build 14). */
  searchTemplate?: string;
}

/** One shared RFC 6570 var-list parse for is/resolve/expand
 * (NO-GO b14 rounds 3-4): an expression is {op? varlist} where
 * op is ?/& (query forms) or absent (value form, e.g.
 * ?q={lang,query}); modifiers strip. `is` is exactly
 * "expand would substitute query/searchTerms". */
interface TemplateExpr {
  op: '?' | '&' | '';
  name: 'query' | 'searchTerms';
  raw: string;
}
export const MAX_SEARCH_TEMPLATE_CHARS = 8192;
/** Linear brace-expression scan (NO-GO b14 r8): the regex
 * /\{[^}]*\}/ is quadratic on a run of '{' with no '}' — a
 * crafted catalog href froze the UI for hours. indexOf scan,
 * advance past '}', identical match semantics. */
function braceExprs(s: string): {raw: string; inner: string;
    start: number; end: number}[] {
  const out: {raw: string; inner: string; start: number;
    end: number}[] = [];
  let i = 0;
  for (;;) {
    const open = s.indexOf('{', i);
    if (open < 0) break;
    const close = s.indexOf('}', open + 1);
    if (close < 0) break;
    out.push({raw: s.slice(open, close + 1),
      inner: s.slice(open + 1, close), start: open, end: close + 1});
    i = close + 1;
  }
  return out;
}
/** Remove brace expressions not in `keep` (linear rebuild). */
function stripBraceExprs(s: string, keep: Set<string>): string {
  let out = '';
  let last = 0;
  for (const e of braceExprs(s)) {
    if (keep.has(e.raw)) continue;
    out += s.slice(last, e.start);
    last = e.end;
  }
  return out + s.slice(last);
}
function templateExprs(template: string): TemplateExpr[] {
  const out: TemplateExpr[] = [];
  for (const e of braceExprs(template)) {
    const op = e.inner.startsWith('?') || e.inner.startsWith('&')
      ? e.inner[0] : '';
    const name = e.inner.slice(op.length).split(',').map(v =>
      v.trim().replace(/(\?|\*|:\d+)$/, ''))
      .find(v => v === 'query' || v === 'searchTerms');
    if (name) out.push({op: op as TemplateExpr['op'],
      name: name as TemplateExpr['name'], raw: e.raw});
  }
  return out;
}

/** Expand an OPDS/OpenSearch search template. Unknown optional
 * params drop out. Returns undefined for non-http(s) results. */
export function expandSearchTemplate(
  template: string, query: string,
): string | undefined {
  const q = query.trim().slice(0, 100);
  if (!q || template.length > MAX_SEARCH_TEMPLATE_CHARS)
    return undefined;
  let expanded = template;
  for (const expr of templateExprs(template))
    expanded = expanded.split(expr.raw).join(
      expr.op ? `${expr.op}${expr.name}=${encodeURIComponent(q)}`
        : encodeURIComponent(q));
  expanded = stripBraceExprs(expanded, new Set());
  return /^https?:\/\//i.test(expanded) ? expanded : undefined;
}

export function isSearchTemplate(v: string): boolean {
  return v.length <= MAX_SEARCH_TEMPLATE_CHARS &&
    templateExprs(v).length > 0;
}

/** Resolve a (possibly relative) search template against a base
 * URL without losing its operator/variable: sentinels encode
 * operator + name through URL resolution, then restore. The
 * sentinel prefix is absent from base+stripped href, and
 * entities decode exactly once at the XML layer (tagAttr). */
export function resolveSearchTemplate(
  base: string, hrefIn: string,
): string | undefined {
  // Mirror the URL parser first (NO-GO b14 r7): WHATWG URL
  // strips tab/LF/CR, which assembled sentinels after the
  // absence check. Length cap bounds prefix selection.
  if (hrefIn.length > MAX_SEARCH_TEMPLATE_CHARS ||
      base.length > MAX_SEARCH_TEMPLATE_CHARS) return undefined;
  const href = hrefIn.replace(/[\t\r\n]/g, '');
  base = base.replace(/[\t\r\n]/g, '');
  // Strip unknown expressions FIRST (NO-GO b14 r6): stripping
  // after choosing the sentinel prefix let __T{foo}B_query__
  // assemble a sentinel the absence check never saw.
  const known = new Set(templateExprs(href).map(e => e.raw));
  const stripped = stripBraceExprs(href, known);
  let prefix = '__TB';
  while ((base + stripped).includes(prefix)) prefix += 'X';
  let sentinel = stripped;
  for (const expr of templateExprs(stripped))
    sentinel = sentinel.split(expr.raw).join(
      `${prefix}${expr.op === '?' ? 'Q' : expr.op === '&' ? 'A' : ''}` +
      `_${expr.name}__`);
  const resolved = resolve(base, sentinel);
  if (!resolved) return undefined;
  return resolved
    .split(`${prefix}Q_query__`).join('{?query}')
    .split(`${prefix}Q_searchTerms__`).join('{?searchTerms}')
    .split(`${prefix}A_query__`).join('{&query}')
    .split(`${prefix}A_searchTerms__`).join('{&searchTerms}')
    .split(`${prefix}_query__`).join('{query}')
    .split(`${prefix}_searchTerms__`).join('{searchTerms}');
}

/** OpenSearch description document -> search URL template.
 * Prefers an Atom/OPDS Url, falls back to the first Url. */
export function parseOpenSearch(xml: string,
    baseUrl?: string): string | undefined {
  if (typeof xml !== 'string' || xml.length > 1024 * 1024)
    return undefined;
  let fallback: string | undefined;
  for (const tag of openTags(xml, 'Url', {
    cap: 64, tooMany: 'catalog: malformed OpenSearch description',
    malformed: 'catalog: malformed OpenSearch description',
  })) {
    let template = tagAttr(tag.attrs, 'template') ?? '';
    if (!template || template.length > MAX_SEARCH_TEMPLATE_CHARS ||
        !isSearchTemplate(template)) continue;
    // Relative templates resolve against the description URL.
    if (baseUrl && !/^https?:\/\//i.test(template))
      template = resolveSearchTemplate(baseUrl, template) ?? '';
    if (!template) continue;
    const type = (tagAttr(tag.attrs, 'type') ?? '').toLowerCase();
    if (/atom|opds/.test(type)) return template;
    fallback = fallback ?? template;
  }
  return fallback;
}

const MAX_FEED_LINKS = 10000;
const MAX_ENTRY_LINKS = 256;

function resolve(base: string, href: string): string | undefined {
  try {
    // No entity decode here (NO-GO b14 r5): XML attributes are
    // decoded by tagAttr, JSON hrefs are literal — decoding in
    // resolve() was a second/third decode that minted templates
    // and sentinel collisions from literal text.
    const u = new URL(href.trim(), base);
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
const NON_EPUB_HREF = /\.(mobi|azw3?|cbz|cbr|mp3|m4[ab]|txt|html?)([?#]|$)/i;
function isEpubLink(rel: string, type: string, href: string): boolean {
  const t = type.toLowerCase();
  if (t) return /epub/.test(t) && !/image|subsection/.test(rel);
  // Typeless: acquisition rel (or a bare .epub href) acquires,
  // unless the href itself names a non-EPUB format (.pdf is
  // isPdfLink's, build 20).
  if (NON_EPUB_HREF.test(href) || /\.pdf([?#]|$)/i.test(href) ||
      /image|subsection/.test(rel))
    return false;
  return ACQUISITION.test(rel) || /acquisition/.test(rel) ||
    /\.epub([?#]|$)/i.test(href);
}
function isPdfLink(rel: string, type: string, href: string): boolean {
  const t = type.toLowerCase();
  if (/image|subsection/.test(rel)) return false;
  if (t) return /pdf/.test(t);
  return /\.pdf([?#]|$)/i.test(href) &&
    (ACQUISITION.test(rel) || /acquisition/.test(rel) || !rel);
}
function isNavigationLink(rel: string, type: string): boolean {
  const t = type.toLowerCase();
  return /subsection|collection/.test(rel) ||
    ((/atom\+xml|opds\+json/.test(t)) &&
     rel !== 'self' && rel !== 'alternate');
}

/** OPDS 1.x Atom. Entry links decide the kind: an
 * application/epub+zip acquisition link installs; an Atom
 * subsection/self-typed link navigates. PDF acquisition entries
 * install through pdf.ts (build 20). Entries with none of these
 * are dropped, never offered as broken installs.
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
  let searchTemplate: string | undefined;
  for (const tag of openTags(feedHead, 'link', {
    cap: MAX_FEED_LINKS,
    tooMany: `catalog: too many <link> occurrences (cap ${MAX_FEED_LINKS} per page)`,
    malformed: 'catalog: malformed OPDS feed',
  })) {
    if (attrOf(tag.attrs, 'rel') === 'next')
      nextUrl = nextUrl ?? resolve(baseUrl, attrOf(tag.attrs, 'href'));
    if (attrOf(tag.attrs, 'rel') === 'search' && !searchTemplate) {
      const href = attrOf(tag.attrs, 'href');
      // Template hrefs carry {searchTerms} — resolve() would
      // percent-encode the braces, so keep the raw template when
      // it is absolute, else resolve the description URL.
      searchTemplate = href.length > MAX_SEARCH_TEMPLATE_CHARS
        ? undefined
        : isSearchTemplate(href)
          ? resolveSearchTemplate(baseUrl, href)
          : resolve(baseUrl, href);
    }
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
    let pdfUrl: string | undefined;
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
      else if (isPdfLink(rel, type, href))
        pdfUrl = pdfUrl ?? resolve(baseUrl, href);
      else if (IMAGE.test(rel) || /image/.test(rel))
        coverUrl = coverUrl ?? resolve(baseUrl, href);
      else if (isNavigationLink(rel, type))
        navigationUrl = navigationUrl ?? resolve(baseUrl, href);
    }
    if (!epubUrl && !pdfUrl && !navigationUrl) continue;
    entries.push({
      id: textOf(e, 'id').slice(0, 500) || epubUrl || pdfUrl || navigationUrl || entryTitle,
      title: entryTitle,
      author: textOf(authorBlock, 'name').slice(0, 200) || undefined,
      summary: (textOf(e, 'summary') || textOf(e, 'content')).slice(0, 280) || undefined,
      coverUrl, epubUrl,
      pdfUrl: epubUrl ? undefined : pdfUrl,
      navigationUrl: epubUrl || pdfUrl ? undefined : navigationUrl,
    });
  }
  return {title, entries, nextUrl, searchTemplate};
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
  const pdf = epub ? undefined : links.find(l =>
    isPdfLink(l.rel ?? '', l.type ?? '', l.href ?? ''));
  // A navigation[] entry's link navigates even when typeless and
  // rel-less (its placement in navigation[] is the declaration);
  // publication links need a navigation rel/type as before.
  const nav = links.find(l =>
    isNavigationLink(l.rel ?? '', l.type ?? '')) ??
    (navigationEntry
      ? links.find(l => l !== epub && l !== pdf && !isEpubLink(
          l.rel ?? '', l.type ?? '', l.href ?? ''))
      : undefined);
  if (!epub?.href && !pdf?.href && !nav?.href) return null;
  return {
    id: (stringOf(meta.identifier) || epub?.href || pdf?.href || nav?.href || title)
      .slice(0, 500),
    title,
    author: authorOf(meta.author).slice(0, 200) || undefined,
    summary: stringOf(meta.description).slice(0, 280) || undefined,
    coverUrl: images[0]?.href,
    epubUrl: epub?.href,
    pdfUrl: pdf?.href,
    navigationUrl: !epub?.href && !pdf?.href ? nav?.href : undefined,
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
  let searchTemplate: string | undefined;
  if (Array.isArray(root.links))
    for (const l of root.links) {
      if (!isRecord(l)) continue;
      const rel = Array.isArray(l.rel)
        ? l.rel.map(stringOf).join(' ') : stringOf(l.rel);
      const href = stringOf(l.href);
      if (!/\bsearch\b/.test(rel) || !href) continue;
      searchTemplate = href.length > MAX_SEARCH_TEMPLATE_CHARS
        ? undefined
        : isSearchTemplate(href)
          ? resolveSearchTemplate(baseUrl, href)
          : resolve(baseUrl, href);
      if (searchTemplate) break;
    }
  return {
    title: stringOf(meta.title).slice(0, 300) || 'OPDS catalog',
    entries,
    nextUrl: next?.href,
    searchTemplate,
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
