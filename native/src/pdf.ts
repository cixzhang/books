// In-app PDF import (build 20), pure TypeScript, no new dependency
// (native or JS): the app ships no PDF library, so this file carries
// a bounded PDF object scanner + content-stream text extractor into
// the same BookPackage shape EPUB import produces. It reuses
// epub.ts's DEFLATE inflate (FlateDecode is zlib-wrapped deflate)
// and its content-hash helper. The slug is content-addressed
// (extracted passage text only — never the filename or metadata
// title), so a re-shared or renamed PDF re-imports to the same
// slug and keeps progress + agent augmentations (validator
// NO-GO build 20: a filename-derived title changed the slug).
//
// What extraction covers: classic xref tables and xref streams
// (objects are scanned directly, so a broken xref still imports),
// object streams (/ObjStm, where modern producers hide page/font
// dicts), Flate/LZW/ASCIIHex/ASCII85/RunLength stream filters with
// PNG/TIFF predictors, WinAnsi + Differences simple fonts,
// ToUnicode CMaps (bfchar/bfrange) for CID fonts, TJ kerning word
// gaps, Td/Tm line + paragraph breaks, repeated header/footer and
// page-number stripping, outline (/Outlines) chapters, Info/XMP
// title+author.
//
// Honest limits, rejected with a named error rather than guessed
// at: encrypted PDFs (/Encrypt — no password lane, no DRM
// stripping), scanned/image-only PDFs (no extractable text; OCR is
// not bundled — an agent augmentation cannot anchor to passages
// that do not exist, so this must fail loudly at import), CID text
// with no ToUnicode map (glyph codes are not Unicode; undecodable
// runs are dropped and counted, and a book that is mostly
// undecodable fails by name), and anything past the caps below
// (AsyncStorage holds the installed library as JSON).
import {
  MAX_PASSAGES, MAX_PASSAGE_CHARS, contentHashOf,
  inflate, splitLong,
} from './epub';
import type {BookPackage, Passage} from './types';

export const MAX_PDF_BYTES = 64 * 1024 * 1024;
export const MAX_PDF_PAGES = 3000;
export const MAX_PDF_OBJECTS = 200000;
/** Aggregate decompressed stream bytes (content + ToUnicode +
 * object streams): a small file must not expand unbounded. */
export const MAX_PDF_STREAM_TOTAL = 192 * 1024 * 1024;
const MAX_PDF_STREAM_BYTES = 64 * 1024 * 1024;
/** Aggregate decoded bytes fed to downstream parsers
 * (content tokenizer, ToUnicode CMap, XMP): decode
 * bounds alone left ~192MB of tokenizing at ~70ns/B
 * — 13s from a 2.7MB file of zero-filled streams
 * (validator NO-GO build 20). Pages past the budget
 * drop by name, CMaps/XMP skip; passage chars cap
 * at 16M, so 32MB of content bytes is generous;
 * token/string-dense content inside the budget is
 * bounded by the shown-text budget below and cheap
 * per-token handling (validator NO-GO build 20). */
const MAX_PDF_PARSE_BYTES = 32 * 1024 * 1024;
/** Aggregate shown-text characters decoded across
 * the book: passage chars cap at 16M, so decoding
 * far past that is waste a single 60MiB literal
 * string exploited (29s, then whole-book cap
 * rejection losing the readable page). Pages past
 * the budget drop by name instead. */
const MAX_PDF_TEXT_CHARS = 24 * 1024 * 1024;
const MAX_TOC_ENTRIES = 10000;
const MAX_CMAP_ENTRIES = 65536;
/** Aggregate ToUnicode assignments (bfchar + bfrange
 * expansions + array destinations): one range may expand
 * to the entry cap, so ranges re-expanding over codes
 * already mapped must not multiply that work per line. */
const MAX_CMAP_ASSIGNMENTS = MAX_CMAP_ENTRIES * 4;
/** Differences entries examined per font: a simple font
 * has 256 byte codes, so a producer writes at most a
 * few hundred names plus resets; an array flood past
 * this is junk whose entries must not each materialize
 * a string and a map slot (codes past 255 can never be
 * shown by a byte anyway). Entries past the cap are
 * ignored, including resets — the mappings already read
 * stand. */
const MAX_DIFFERENCES_ENTRIES = 8192;
/** Aggregate object-stream work: pairs examined across
 * every /ObjStm (a container's head holds exactly 2N
 * tokens; junk containers must not each re-spend the
 * object cap) and expanded dictionary characters copied
 * out of them (monotonic offsets already partition each
 * container's decoded bytes; this is the aggregate
 * backstop across containers). */
const MAX_OBJSTM_PAIRS = MAX_PDF_OBJECTS * 2;
const MAX_OBJSTM_EXPANDED_CHARS = MAX_PDF_STREAM_TOTAL;
/** Recursion depth caps (validator NO-GO build 20): hostile or
 * damaged files nest page trees / content arrays / outlines /
 * dictionaries until the JS stack overflows with an unnamed
 * RangeError. Every recursive walk caps depth and throws a
 * named PDF error instead. */
const MAX_PAGE_TREE_DEPTH = 64;
const MAX_CONTENT_DEPTH = 64;
const MAX_OUTLINE_DEPTH = 32;
const MAX_NAME_TREE_DEPTH = 32;
const MAX_DEST_DEPTH = 16;
const MAX_DICT_DEPTH = 64;

export function isPdfBytes(bytes: Uint8Array): boolean {
  // The %PDF- header may sit after a small junk prefix in files
  // that travelled through mail gateways; the spec tolerates it
  // within the first 1024 bytes.
  const head = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= head; i++)
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 &&
        bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 &&
        bytes[i + 4] === 0x2d)
      return true;
  return false;
}

/* ---------------- byte/text helpers ---------------- */

function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  // apply() over 8K chunks, not spread over 32K: spread
  // conversion cost ~4s per 60MiB decoded stream and
  // dominated downstream parse floods (validator
  // NO-GO build 20). TextDecoder('iso-8859-1') is
  // windows-1252 under WHATWG and would corrupt
  // 0x80-0x9F byte values, so it cannot substitute.
  const parts: string[] = [];
  for (let i = start; i < end; i += 8192)
    parts.push(String.fromCharCode.apply(null,
      bytes.subarray(i, Math.min(end, i + 8192)) as
        unknown as number[]));
  return parts.join('');
}
function bytesOfLatin1(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

/* ---------------- object scanning ---------------- */

interface PdfObject {
  num: number;
  /** Dictionary/body text (latin1), stream bytes excluded. */
  dict: string;
  /** Raw (still filtered) stream bytes, when present. */
  stream?: Uint8Array;
  /** File offset of this revision (validator NO-GO build 20):
   * incremental updates append revised objects — direct or
   * inside an object stream — and the LAST revision in file
   * order wins, whichever container carried it. */
  pos: number;
}

interface PdfDoc {
  objects: Map<number, PdfObject>;
  /** Trailer dictionaries (classic + xref-stream) in file
   * order. Incremental updates append a new trailer; per key
   * (/Root, /Info, /Encrypt) the last trailer naming it wins
   * and keys it omits inherit from earlier trailers. */
  trailers: {dict: string; pos: number}[];
  streamTotal: number;
  /** Decoded stream bytes charged to streamTotal per
   * stream revision ('num:pos' -> high-water length):
   * a stream re-decoded after a dependency revision
   * (an ObjStm retry) must not charge the aggregate
   * cap twice for the same revision's bytes — junk
   * containers retrying starved a legit container
   * behind them (validator NO-GO build 20). */
  streamCharged: Map<string, number>;
  /** Aggregate fresh-decode WORK (largest intermediate
   * produced + plan scan), charged once per stream
   * revision at its high-water mark, failures and cap
   * throws included: distinct junk containers each
   * inflating 60MiB evaded the aggregate cap entirely
   * when only successful decodes charged it — the cap
   * throw landed after the inflate and the next
   * container repeated it (validator NO-GO build 20).
   * Capped at MAX_PDF_STREAM_TOTAL; the remaining
   * aggregate (plus this revision's already-charged
   * high-water, so a retry re-decode is not starved
   * by its own first charge) is the inflate budget. */
  streamWorkTotal: number;
  /** Post-expansion decode-work pool (content /
   * ToUnicode / XMP), separate from the expansion
   * pool so junk ObjStm containers exhausting theirs
   * cannot starve a readable book's content decode;
   * each pool caps at MAX_PDF_STREAM_TOTAL, and the
   * combined successful-bytes cap (streamTotal)
   * still applies across both. */
  postStreamWorkTotal: number;
  streamWorkCharged: Map<string, number>;
  /** Remaining downstream parse budget (see
   * MAX_PDF_PARSE_BYTES). */
  parseBytesLeft: number;
  /** Remaining shown-text budget (see
   * MAX_PDF_TEXT_CHARS). */
  textCharsLeft: number;
  /** Decoded streams by object number. An entry whose
   * decode dependencies were revised is marked stale,
   * not evicted: the next decode re-resolves the
   * /Filter//DecodeParms plan and reuses the bytes
   * (or the cached failure) when the plan fingerprint
   * is unchanged, instead of re-inflating megabytes
   * per dependency revision. deps are the resolution
   * heads the decode depended on, merged into a
   * container attempt's wake set on a cache hit. */
  decoded: Map<number, {
    pos: number;
    data?: Uint8Array;
    error?: string;
    fingerprint?: string;
    deps: Set<number>;
    stale: boolean;
  }>;
  /** Parsed fonts / ToUnicode CMaps by object revision:
   * every page naming the same font must not re-parse
   * its CMap (pages x CMap size is quadratic on a book
   * whose pages share one large ToUnicode stream). */
  fonts: Map<string, PdfFont>;
  cmaps: Map<number,
    {pos: number; map: Map<number, string>; codeBytes: number}>;
  /** Parsed page font maps by resources identity token
   * (collectPages mints one token per resources dict —
   * inline node or indirect object revision — and shares
   * it with every page inheriting or naming that dict):
   * an inline font dict — no object number to cache
   * under — must not re-parse its Differences array per
   * page (pages x inline-dict size is quadratic). Keyed
   * by object identity, never by the resources text:
   * hashing or comparing a huge resources string per
   * page is the same quadratic in another costume. */
  pageFontCache: WeakMap<object, Map<string, PdfFont>>;
  /** Parsed page font maps by /Font dict object revision
   * ('num:pos'): pages each carrying their own resources
   * dict — inline, or a distinct indirect resources
   * object per page — but naming one shared indirect
   * /Font dict must not re-scan that dict (or re-parse
   * its inline fonts' Differences) per page. The
   * resources token cannot see this sharing: the
   * resources dicts really are distinct; the /Font dict
   * is the shared node. Keyed by object identity,
   * never by the dict text. */
  fontDictCache: Map<string, Map<string, PdfFont>>;
  /** Parsed /Encoding dicts by object revision
   * ('num:pos'): distinct font dicts — inline per page,
   * or thousands of entries in one /Font dict — naming
   * one shared indirect /Encoding object must not
   * re-parse its Differences array per font (fonts x
   * encoding size is quadratic). Inline encodings are
   * distinct nodes and are never merged; distinct
   * encoding objects keep distinct entries even when
   * their text matches. */
  encodingCache: Map<string, PdfEncoding>;
  /** Parsed /Differences arrays by object revision, for
   * an encoding naming its array indirectly
   * (/Differences n 0 R): the same sharing one level
   * down. */
  differencesCache: Map<string,
    Map<number, string | null> | undefined>;
  /** Resolved indirect name objects by object revision
   * ('num:pos'): a font naming its /Subtype, /BaseFont,
   * /Encoding, or /BaseEncoding indirectly
   * (/BaseFont 9 0 R where 9 is /Symbol), a /Differences
   * glyph name, a stream /Type (/ObjStm, /XRef, /Page),
   * a /Filter entry, or an outline action /S resolves
   * the name object once, however many dicts name it —
   * rescanning a gap-flooded name body per font is the
   * same quadratic the encoding cache removes. A cached
   * undefined is a body that is not a bare name (a dict,
   * a string, a dangling/cyclic reference chain). */
  nameCache: Map<string, string | undefined>;
  /** Dereferenced value bodies by object revision
   * ('num:pos'), for /Filter and /DecodeParms chains
   * and outline actions: streams sharing one chained
   * filter array must not each rescan a gap-flooded
   * intermediate body. A cached undefined is a
   * dangling/cyclic chain. */
  derefCache: Map<string, string | undefined>;
  /** Resolved indirect integer objects by revision
   * ('num:pos'), for /Differences code resets,
   * /DecodeParms entries (/Predictor, /Columns, …),
   * and ObjStm /N + /First: any of those values may
   * be a reference (or chain) to a bare-integer
   * object instead of a direct integer. A cached
   * undefined is a dangling/cyclic/non-integer
   * chain. */
  intCache: Map<string, number | undefined>;
  /** Reverse dependency index for the three caches
   * above plus decoded streams, keyed by the object
   * number an entry directly depends on: encoded
   * entries ('n:'/'d:'/'i:'/'s:' + 'num:pos'). The
   * object map mutates while object streams expand
   * (a later container may add or revise the very
   * name/int/array object an earlier resolution
   * read, or one it found missing), so a cached
   * result is only valid until a dependency
   * changes: expansion invalidates dependents
   * transitively through this index instead of
   * letting a premature undefined (or a stale
   * revision's value) poison every later lookup.
   * Each entry registers exactly one direct
   * dependency (the next reference in its chain),
   * so registration and invalidation stay linear
   * in entries created/deleted. */
  cacheDependents: Map<number, Set<string>>;
  /** While an ObjStm container attempt runs, the
   * head reference of every name/deref/int
   * resolution it performs, so the container can
   * be woken when a later container expands an
   * object it was waiting on (the fixpoint below).
   * Head only: cache invalidation propagates from
   * a changed terminal object back to the head's
   * number, which is what the wake check matches. */
  depSink?: Set<number>;
  /** Aggregate body characters the name/deref/int
   * resolvers may scan across ObjStm container
   * attempts (fixpoint retries included): a
   * revision flood that keeps invalidating a long
   * reference chain must not re-walk it per
   * revision without bound. Exhaustion degrades
   * the attempt (container stays unexpanded, the
   * aborted resolution caches nothing) rather
   * than rescanning quadratically. Undefined
   * outside expansion: post-expansion lookups
   * read the final object map and are unbudgeted
   * (their caches make them linear). */
  expansionResolveCharsLeft?: number;
  /** Set when a resolution aborted on the budget
   * above during the current container attempt, so
   * the attempt degrades to pending instead of
   * expanding on a defaulted/garbled decode. */
  expansionResolveExhausted?: boolean;
}
/** Last trailer value for a reference key, in file order. */
function trailerRef(doc: PdfDoc, key: string): number | undefined {
  for (let i = doc.trailers.length - 1; i >= 0; i--) {
    const ref = dictRef(doc.trailers[i].dict, key);
    if (ref !== undefined) return ref;
  }
  return undefined;
}
function trailerHas(doc: PdfDoc, key: string): boolean {
  // Top-level key only: a '/Encrypt' spelling inside a string
  // or comment value in the trailer dict is not encryption.
  return doc.trailers.some(t =>
    dictEntries(t.dict).some(([k]) => k === key));
}

/** PDF whitespace is exactly these six bytes (32000-1
 * §7.2.2: NUL, tab, LF, FF, CR, space). JS \s is wrong in
 * both directions for PDF lexing: it misses NUL (a real
 * separator) and includes VT and NBSP/Unicode spaces
 * (regular characters that glue a token together, so
 * '5\v0 R' and '5\xa00 R' are not references and
 * '/F1\v12 Tf' names no font). Every lexical whitespace
 * test in this file goes through this predicate or an
 * explicit character class spelling the same set; \s
 * remains only on decoded Unicode text (extracted lines,
 * titles), where it is the right notion. */
function isPdfWhitespace(ch: string | undefined): boolean {
  return ch === '\0' || ch === '\t' || ch === '\n' ||
    ch === '\f' || ch === '\r' || ch === ' ';
}
function isPdfDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}
/** Keyword-boundary word character, matching the \b the
 * old header regexes used: 'objx'/'xobj'/'obj_1' are not
 * the 'obj' keyword, '/obj' is a name (callers guard). */
function isPdfWordChar(ch: string | undefined): boolean {
  return ch !== undefined &&
    ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
     (ch >= '0' && ch <= '9') || ch === '_');
}
function isPdfAlnum(ch: string | undefined): boolean {
  return ch !== undefined &&
    ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
     (ch >= '0' && ch <= '9'));
}
/** End index of the regular-character token at text[i]:
 * PDF whitespace and the delimiters []<>()/% end it.
 * Manual scan, not a regex over text.slice(i) — slicing
 * the rest of the stream/dict per token is quadratic on
 * token floods. */
function scanTokenEnd(text: string, i: number): number {
  let j = i;
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (c === 0 || c === 9 || c === 10 || c === 12 ||
        c === 13 || c === 32 || c === 0x5b || c === 0x5d ||
        c === 0x3c || c === 0x3e || c === 0x28 || c === 0x29 ||
        c === 0x2f || c === 0x25)
      break;
    j++;
  }
  return j;
}
/** End index (exclusive) of the comment starting at text[i]
 * === '%': a comment runs to end of line (CR, LF, or CRLF)
 * and its contents are never markup — a
 * 'trailer << /Root … >>' or 'n g obj' spelling inside one
 * must not hijack the catalog. */
const COMMENT_END_RE = /[\r\n]/g;
function skipPdfComment(text: string, i: number): number {
  // Single scan for the first terminator: searching
  // LF and CR separately scanned to EOF per comment
  // when one terminator was absent — quadratic on
  // LF-only comment floods (validator NO-GO build
  // 20). Manual for short comments, regex for long.
  let j = i + 1;
  const manualEnd = Math.min(text.length, j + 4096);
  while (j < manualEnd) {
    const c = text.charCodeAt(j);
    if (c === 10 || c === 13) return j;
    j++;
  }
  COMMENT_END_RE.lastIndex = j;
  const m = COMMENT_END_RE.exec(text);
  return m ? m.index : text.length;
}
const NON_GAP_RE = /[^\0\t\n\f\r ]/g;
/** Skip a separator gap: PDF whitespace (explicit set
 * above) and comments (§7.2.3: a comment is treated as a
 * single whitespace character), in any mixture or
 * repetition. Gaps like these may sit between the
 * components of an indirect reference ('5 %c\n 0\0R'),
 * an object header ('5\0 0 %c\n obj'), and around a
 * bare-integer object; the spellings inside a comment in
 * the gap are never structure. Linear: each byte is
 * examined once, unlike the nested-quantifier gap regex
 * this replaced, which partitioned a long whitespace/
 * comment run exponentially when the header after it
 * failed to complete. */
function skipPdfGap(text: string, i: number): number {
  for (;;) {
    let run = 0;
    while (i < text.length && isPdfWhitespace(text[i])) {
      i++;
      // Long whitespace runs (decoded-stream floods)
      // finish with a regex scan instead of a per-char
      // JS loop; short gaps never pay regex overhead.
      if (++run === 64) {
        NON_GAP_RE.lastIndex = i;
        const m = NON_GAP_RE.exec(text);
        i = m ? m.index : text.length;
        break;
      }
    }
    if (text[i] !== '%') return i;
    i = skipPdfComment(text, i);
  }
}
/** Memoized separator-gap scans over the one file text,
 * for stream-tail checks. A tail gap may be arbitrarily
 * long (whitespace/comments between the stream data,
 * 'endstream', and 'endobj'), and arbitrarily many length
 * candidates / fake 'endstream' spellings may land inside
 * the same gap: rescanning the remainder per candidate
 * is quadratic, and bounding the gap at a fixed window
 * rejects the legit long gap. Instead each gap region
 * and each comment line is scanned once — a comment
 * line's scan is bounded to that single pass, however
 * many candidates land in it — and recorded as an
 * interval; a later candidate inside a recorded
 * region resolves in O(log n) — a position inside a
 * comment's interior is not a gap position (its suffix
 * is comment text), except a '%' there, whose comment
 * ends at the same end of line. A whitespace run inside
 * a comment interior is recorded separately (wsRuns):
 * the region interval merges it away, so without the
 * run a candidate landing in the interior whitespace
 * rescanned the suffix to the comment's end, and
 * candidates at decreasing interior offsets were
 * quadratic (and burned the byte budget before the
 * valid length candidate was examined). Intervals
 * merge, and recording stops at a cap so the cache
 * itself stays bounded on comment floods. */
interface GapCache {
  tailOk: Map<number, boolean>;
  regions: IntervalSet;
  comments: IntervalSet;
  /** Proven whitespace runs that started inside a
   * recorded comment's interior: a later candidate
   * inside one jumps to its end, and a candidate
   * before one scans only up to its start. */
  wsRuns: IntervalSet;
  recorded: number;
  /** Aggregate bytes of uncached gap/comment scanning
   * left. The interval cap bounds cache memory, but once
   * recording stops at the cap every later candidate in
   * an unrecorded gap rescans its remainder — the cap
   * alone turns a memory bound into a quadratic time
   * sink. Charging scanned bytes (scaled to file size:
   * legit disjoint gaps scan at most the file once)
   * bounds the total; when it runs out, uncached tail
   * checks simply fail and the fallback boundary stands,
   * rather than rescanning forever. */
  gapScanBytesLeft: number;
  /** Aggregate indirect-/Length candidate examinations
   * left: streams x length-object revisions is quadratic
   * when many streams name one much-revised length
   * object, however cheap each memoized tail check is. */
  candidateChecksLeft: number;
  /** 'endstream' occurrence positions, collected once
   * (linear) on first fallback search, up to the
   * recording cap. On overflow the recorded prefix is
   * KEPT (discarding it made every later fallback search
   * rescan from its stream to the occurrence cluster or
   * to EOF — streams x file-size in indexOf bytes, which
   * the examination budget never counted), and
   * endstreamOverflowAt is the first unrecorded
   * occurrence; searches past the recorded prefix resume
   * indexOf there under streamEndScanBytesLeft. */
  endstreamPositions?: number[];
  endstreamOverflow: boolean;
  endstreamOverflowAt?: number;
  /** EOF watermark: no 'endstream' occurrence at or after
   * this offset (a search scanned from here to EOF and
   * found none, or the collected positions end before
   * it). Later fallback searches starting at/past it
   * return at once instead of rescanning to EOF each. */
  noEndstreamFrom?: number;
  /** Aggregate indexOf bytes left for fallback searches
   * in unrecorded (overflow) territory. One indexOf can
   * scan to EOF; charging its distance bounds how many
   * such scans a file can force. */
  streamEndScanBytesLeft: number;
  /** Aggregate fake-'endstream' examinations left across
   * fallback searches (streams x fakes is quadratic). */
  streamEndChecksLeft: number;
  /** Set by findStreamEnd when the most recent search
   * stopped on a budget (examinations or overflow scan
   * bytes) rather than proving no boundary exists: the
   * caller degrades an indirect-/Length stream instead
   * of throwing it unterminated, so the outer length
   * resolution can still pin its boundary. */
  streamEndBudgetExhausted: boolean;
}
const MAX_GAP_CACHE_INTERVALS = 1000000;
/** Sorted non-overlapping intervals in blocks, so
 * recording a new interval never shifts more than one
 * block (a flat sorted array splices O(n) per insert —
 * candidates landing in distinct gaps in decreasing
 * file order would make the cache itself quadratic).
 * Intervals merge on overlap/adjacency. */
class IntervalSet {
  blocks: {starts: number[]; ends: number[]}[] = [];
  /** Interval containing pos, if any. */
  containing(pos: number): {start: number; end: number} | undefined {
    let lo = 0;
    let hi = this.blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.blocks[mid].starts[0] <= pos) lo = mid + 1;
      else hi = mid;
    }
    if (!lo) return undefined;
    const block = this.blocks[lo - 1];
    let a = 0;
    let b = block.starts.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (block.starts[mid] <= pos) a = mid + 1;
      else b = mid;
    }
    const idx = a - 1;
    return idx >= 0 && pos < block.ends[idx]
      ? {start: block.starts[idx], end: block.ends[idx]}
      : undefined;
  }
  /** First interval starting strictly after pos, if any:
   * a whitespace scan that reaches its start may jump
   * straight to its end (the recorded scan from there is
   * exactly the scan the current one would repeat), so
   * candidates landing at decreasing offsets inside one
   * huge gap each scan only to the next recorded start
   * instead of rescanning the whole suffix. */
  nextStartAfter(
    pos: number,
  ): {start: number; end: number} | undefined {
    let lo = 0;
    let hi = this.blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const block = this.blocks[mid];
      if (block.starts[block.starts.length - 1] <= pos)
        lo = mid + 1;
      else hi = mid;
    }
    if (lo >= this.blocks.length) return undefined;
    const block = this.blocks[lo];
    let a = 0;
    let b = block.starts.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (block.starts[mid] <= pos) a = mid + 1;
      else b = mid;
    }
    return a < block.starts.length
      ? {start: block.starts[a], end: block.ends[a]}
      : undefined;
  }
  /** Record [start, end), merging overlaps. Returns the
   * change in interval count, or undefined when the
   * caller's recording cap refuses a new interval. */
  record(
    start: number, end: number, capReached: boolean,
  ): number | undefined {
    if (end <= start) return 0;
    // First interval with end >= start (merge candidate).
    let blockAt = this.blocks.length;
    let idxAt = 0;
    {
      let a = 0;
      let c = this.blocks.length;
      while (a < c) {
        const mid = (a + c) >> 1;
        const block = this.blocks[mid];
        if (block.ends[block.ends.length - 1] < start)
          a = mid + 1;
        else c = mid;
      }
      if (a < this.blocks.length) {
        const block = this.blocks[a];
        let lo = 0;
        let hi = block.ends.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (block.ends[mid] < start) lo = mid + 1;
          else hi = mid;
        }
        blockAt = a;
        idxAt = lo;
      }
    }
    // Scan the merge range, expanding [mergedStart, mergedEnd).
    let mergedStart = start;
    let mergedEnd = end;
    let endBlock = blockAt;
    let endIdx = idxAt;
    let removed = 0;
    scan: for (let b = blockAt; b < this.blocks.length; b++) {
      const block = this.blocks[b];
      for (let i = b === blockAt ? idxAt : 0;
          i < block.starts.length; i++) {
        if (block.starts[i] > mergedEnd) {
          endBlock = b;
          endIdx = i;
          break scan;
        }
        mergedStart = Math.min(mergedStart, block.starts[i]);
        mergedEnd = Math.max(mergedEnd, block.ends[i]);
        removed++;
        endBlock = b;
        endIdx = i + 1;
      }
      endBlock = b + 1;
      endIdx = 0;
    }
    if (!removed && capReached) return undefined;
    // Delete the merge range, then insert the merged
    // interval at its start position.
    if (blockAt >= this.blocks.length) {
      if (!this.blocks.length)
        this.blocks.push({starts: [], ends: []});
      const block = this.blocks[this.blocks.length - 1];
      block.starts.push(mergedStart);
      block.ends.push(mergedEnd);
      this.split(this.blocks.length - 1);
      return 1;
    }
    if (endBlock === blockAt) {
      const block = this.blocks[blockAt];
      block.starts.splice(idxAt, endIdx - idxAt, mergedStart);
      block.ends.splice(idxAt, endIdx - idxAt, mergedEnd);
      this.split(blockAt);
    } else {
      const first = this.blocks[blockAt];
      first.starts.splice(idxAt, first.starts.length - idxAt,
        mergedStart);
      first.ends.splice(idxAt, first.ends.length - idxAt,
        mergedEnd);
      if (endBlock < this.blocks.length && endIdx > 0) {
        const last = this.blocks[endBlock];
        last.starts.splice(0, endIdx);
        last.ends.splice(0, endIdx);
        this.blocks.splice(blockAt + 1, endBlock - blockAt - 1);
        if (!last.starts.length)
          this.blocks.splice(blockAt + 1, 1);
      } else {
        this.blocks.splice(blockAt + 1,
          Math.min(endBlock, this.blocks.length) - blockAt - 1);
      }
      this.split(blockAt);
    }
    return 1 - removed;
  }
  private split(blockAt: number) {
    const block = this.blocks[blockAt];
    if (!block || block.starts.length <= 2048) return;
    const half = block.starts.length >> 1;
    const tail = {starts: block.starts.splice(half),
      ends: block.ends.splice(half)};
    this.blocks.splice(blockAt + 1, 0, tail);
  }
}
function newGapCache(textLength: number): GapCache {
  // Byte budgets scale with the file: legit disjoint gap
  // scans and fallback searches each cover the file at
  // most a few times over; anything past that is a flood
  // rescanning the same bytes, and the budget cuts it.
  const byteBudget = textLength * 4 + 1048576;
  return {tailOk: new Map(), regions: new IntervalSet(),
    comments: new IntervalSet(), wsRuns: new IntervalSet(),
    recorded: 0,
    gapScanBytesLeft: byteBudget,
    candidateChecksLeft: MAX_PDF_OBJECTS * 4,
    endstreamOverflow: false,
    streamEndScanBytesLeft: byteBudget,
    streamEndChecksLeft: MAX_PDF_OBJECTS * 4,
    streamEndBudgetExhausted: false};
}
/** Cache-entry cap is shared between intervals and tail
 * verdicts: each pool capped separately still doubles
 * the memory, and a verdict flood starving interval
 * recording (or the reverse) is exactly the byte-budget
 * case above, not a correctness one. */
function gapCacheFull(cache: GapCache): boolean {
  return cache.recorded + cache.tailOk.size >=
    MAX_GAP_CACHE_INTERVALS;
}
function recordInterval(
  cache: GapCache, set: IntervalSet, start: number, end: number,
) {
  const delta = set.record(start, end, gapCacheFull(cache));
  if (delta !== undefined) cache.recorded += delta;
}
/** skipPdfGap with the interval memo above: linear total
 * work over all tail candidates in one file, however
 * long the gap and wherever inside it they land.
 * Candidates at decreasing offsets inside one gap scan
 * only until the next recorded interval start, then
 * jump to its end; a candidate inside a comment's
 * interior whitespace does the same against the
 * recorded wsRuns (the region interval alone cannot
 * jump it: the region was recorded from before the
 * comment, so its interior suffix is comment text, not
 * a proven gap). Uncached scanning (the cap refused
 * recording) is charged to the byte budget, and when
 * that runs out the scan reports no gap at all
 * (returning i) so the tail check fails closed instead
 * of rescanning; proven intervals recorded before the
 * budget ran out still jump for free. */
function skipPdfGapCached(
  text: string, i: number, cache: GapCache,
): number {
  let j = i;
  for (;;) {
    // A proven whitespace run jumps whole, wherever the
    // candidate landed inside it.
    const wsRun = cache.wsRuns.containing(j);
    if (wsRun) { j = wsRun.end; continue; }
    const region = cache.regions.containing(j);
    if (region) {
      if (text[j] === '%') { j = region.end; continue; }
      const comment = cache.comments.containing(j);
      if (!comment || j === comment.start) {
        j = region.end;
        continue;
      }
      // Inside a comment's interior: the recorded region
      // is not this suffix's gap; scan it on its own
      // terms below, recording the whitespace run so
      // the next interior candidate jumps it instead of
      // rescanning the suffix.
    }
    if (!isPdfWhitespace(text[j]) && text[j] !== '%') break;
    if (text[j] === '%') {
      // A recorded comment jumps free, budget or not:
      // a '%' inside it ends at the same end of line.
      const known = cache.comments.containing(j);
      if (known) { j = known.end; continue; }
    }
    if (cache.gapScanBytesLeft <= 0) return i;
    // Whitespace run, stopping at the next recorded
    // interval start (region or interior wsRun) so the
    // loop above can jump it.
    const nextRegion = cache.regions.nextStartAfter(j);
    const nextRun = cache.wsRuns.nextStartAfter(j);
    const limit = Math.min(
      nextRegion ? nextRegion.start : text.length,
      nextRun ? nextRun.start : text.length);
    const runStart = j;
    while (j < limit && isPdfWhitespace(text[j])) j++;
    if (j > runStart) {
      const comment = cache.comments.containing(runStart);
      if (comment && runStart > comment.start)
        recordInterval(cache, cache.wsRuns, runStart, j);
    }
    cache.gapScanBytesLeft -= j - runStart;
    if (cache.gapScanBytesLeft < 0) return i;
    if (j === limit && j < text.length &&
        isPdfWhitespace(text[j]))
      continue; // reached a recorded start: jump it
    if (text[j] !== '%') break;
    const known = cache.comments.containing(j);
    if (known) { j = known.end; continue; }
    const commentEnd = skipPdfComment(text, j);
    recordInterval(cache, cache.comments, j, commentEnd);
    cache.gapScanBytesLeft -= commentEnd - j;
    if (cache.gapScanBytesLeft < 0) return i;
    j = commentEnd;
  }
  recordInterval(cache, cache.regions, i, j);
  return j;
}
/** Value text with separator gaps stripped from both ends
 * (a trailing comment included). String.prototype.trim is
 * not a substitute: it strips VT/NBSP, which would rescue
 * '/Length\v123' into a length, and leaves a trailing
 * comment glued to a name value. Units (strings, dicts,
 * arrays, hex strings) scan whole so a '%' inside one is
 * never mistaken for the trailing comment. */
function trimPdfGap(s: string): string {
  const start = skipPdfGap(s, 0);
  let i = start;
  let end = start;
  while (i < s.length) {
    if (isPdfWhitespace(s[i])) { i++; continue; }
    if (s[i] === '%') { i = skipPdfComment(s, i); continue; }
    if (s[i] === '(') i = skipLiteralString(s, i);
    else if (s.startsWith('<<', i) || s[i] === '[' ||
        s[i] === '<') {
      const unit = balancedText(s, i);
      i = unit ? i + unit.length : i + 1;
    } else i++;
    end = i;
  }
  return s.slice(start, end);
}
/** Indirect reference at text[i] ('n g R'), or undefined.
 * A separator gap (whitespace incl. NUL, and/or comments)
 * is required between each pair of components — '5%c\n0 R'
 * and '5\0 0\0R' are references, '50R' is not — and the
 * 'R' must end the token ('5 0 Rx' is not a reference).
 * The digits of each component are one token: a gap inside
 * them ('5 %c\n 5 0 R') is three numbers, not a reference
 * to object 55. */
function parseRefAt(
  text: string, i: number,
): {num: number; gen: number; end: number} | undefined {
  let j = i;
  while (isPdfDigit(text[j])) j++;
  if (j === i) return undefined;
  const numEnd = j;
  const gap1 = skipPdfGap(text, j);
  if (gap1 === j) return undefined;
  j = gap1;
  while (isPdfDigit(text[j])) j++;
  if (j === gap1) return undefined;
  const genEnd = j;
  const gap2 = skipPdfGap(text, j);
  if (gap2 === j || text[gap2] !== 'R' ||
      isPdfWordChar(text[gap2 + 1]))
    return undefined;
  return {num: Number(text.slice(i, numEnd)),
    gen: Number(text.slice(gap1, genEnd)), end: gap2 + 1};
}
/** Object number when a whole value text is one indirect
 * reference (separator gaps around/between its components
 * allowed), else undefined. */
function refValueNum(value: string): number | undefined {
  const start = skipPdfGap(value, 0);
  const ref = parseRefAt(value, start);
  return ref && skipPdfGap(value, ref.end) === value.length
    ? ref.num : undefined;
}
/** End index of the literal string at text[i] === '('
 * (parens nest, backslash escapes); an unterminated string
 * swallows the rest of the file, as it does for a reader. */
const LITERAL_SPECIAL_RE = /[()\\]/g;
function skipLiteralString(text: string, i: number): number {
  let depth = 1;
  let j = i + 1;
  // Manual scan for the common short string (regex
  // exec per token dominated token floods); regex
  // scan for long strings.
  const manualEnd = Math.min(text.length, j + 4096);
  while (j < manualEnd && depth > 0) {
    const c = text.charCodeAt(j);
    if (c === 0x5c) j += 2;
    else if (c === 0x28) { depth++; j++; }
    else if (c === 0x29) { depth--; j++; }
    else j++;
  }
  while (depth > 0) {
    LITERAL_SPECIAL_RE.lastIndex = j;
    const m = LITERAL_SPECIAL_RE.exec(text);
    if (!m) return text.length;
    j = m.index;
    if (text[j] === '\\') j += 2;
    else if (text[j] === '(') { depth++; j++; }
    else { depth--; j++; }
  }
  return j;
}
/** End index of the hex string at text[i] === '<' (single). */
function skipHexString(text: string, i: number): number {
  const end = text.indexOf('>', i + 1);
  return end < 0 ? text.length : end + 1;
}
/** Value of a bare-integer object body (an indirect /Length
 * object), or undefined when the body is anything else.
 * Comments are whitespace (PDF 32000-1 §7.2.3): leading,
 * trailing, adjacent, and repeated comments around the
 * integer — fake '/Encrypt'/'/Info' trailer spellings
 * inside them included — neither hide the length nor
 * count as structure. NUL is PDF whitespace too, so gaps
 * mixing NULs and comments ('\0 %…\n\0+123\0%…')
 * around the integer are the same separator. The sign and
 * digits are one token, so a gap between them
 * ('+%…\n123', '+\0 123'), between digits
 * ('12%…\n3' / '12\0 3' are two numbers), or a real
 * ('123.0') is not a bare integer. */
function bareIntegerValue(body: string): number | undefined {
  const start = skipPdfGap(body, 0);
  let j = start;
  if (body[j] === '+' || body[j] === '-') j++;
  const digitsStart = j;
  while (isPdfDigit(body[j])) j++;
  if (j === digitsStart) return undefined;
  return skipPdfGap(body, j) === body.length
    ? Number(body.slice(start, j)) : undefined;
}

interface StreamSpec {
  /** File offset of the stream object's header. */
  pos: number;
  dataStart: number;
  /** /Length n g R target, when the length is indirect. */
  lengthRef?: number;
  /** Stream byte count this pass settled on. */
  streamLength: number;
}
interface ScanPass {
  objects: Map<number, PdfObject>;
  trailers: {dict: string; pos: number}[];
  /** Dicts whose /Type is an indirect reference: whether
   * one is an xref-stream trailer (/Type 31 0 R where 31
   * is /XRef) cannot be settled during the scan — the
   * name object may sit after the stream — so every such
   * revision is kept and resolved once the final pass's
   * object map stands. Bounded by the object cap, like
   * the direct-/Type trailers list. */
  xrefCandidates: {dict: string; pos: number; typeValue: string}[];
  specs: StreamSpec[];
  /** Every bare-integer object revision, by object number:
   * the candidates an indirect /Length may resolve to. */
  intObjects: Map<number, {pos: number; value: number}[]>;
}
/** Does the text at `end` look like the tail of a stream:
 * a separator gap (explicit PDF whitespace/comments, the
 * usual EOL included) then 'endstream' as a keyword? A
 * /Length (direct or resolved indirect) is only trusted
 * when it lands exactly there, on an endstream that
 * closes the object — a length that lands mid-stream is
 * how stream bytes get rescanned as objects/trailers.
 * Both gaps may be arbitrarily long (a producer may pad
 * with whitespace/comments); the gap cache keeps the
 * total work linear however many candidates land inside
 * the same gap, and the verdict itself is memoized per
 * candidate end across resolution passes. */
function streamTailOk(
  text: string, end: number, cache: GapCache,
): boolean {
  const memoized = cache.tailOk.get(end);
  if (memoized !== undefined) return memoized;
  const at = skipPdfGapCached(text, end, cache);
  let ok = false;
  if (text.startsWith('endstream', at) &&
      !isPdfAlnum(text[at + 9])) {
    // The endstream must close the object: 'endobj' after
    // whitespace/comments (or EOF on a truncated tail). A
    // length landing on a bare 'endstream' spelling inside
    // the data — followed by fake structure, not endobj —
    // is a lying length, not a boundary.
    const j = skipPdfGapCached(text, at + 9, cache);
    ok = j >= text.length ||
      (text.startsWith('endobj', j) && !isPdfAlnum(text[j + 6]));
  }
  if (!gapCacheFull(cache)) cache.tailOk.set(end, ok);
  return ok;
}
/** Fallback stream boundary when no trustworthy /Length
 * exists (missing, dangling, or not landing on endstream):
 * the first 'endstream' that is followed by 'endobj'
 * (whitespace/comments between). A bare 'endstream'
 * spelling inside binary data — the indirect-/Length
 * hijack — is skipped unless nothing better exists
 * (truncated object with no endobj: first plain spelling). */
function findStreamEnd(
  text: string, dataStart: number, cache: GapCache,
): {dataEnd: number; resume: number} | undefined {
  let firstPlain: number | undefined;
  let firstFollowed: number | undefined;
  cache.streamEndBudgetExhausted = false;
  // EOF watermark: a previous search already proved no
  // occurrence exists from here to EOF.
  if (cache.noEndstreamFrom !== undefined &&
      dataStart >= cache.noEndstreamFrom)
    return undefined;
  // Occurrence positions are collected once for the
  // whole file: a fallback search per stream rescanning
  // to EOF (no 'endstream' left) or re-walking the same
  // fake spellings is streams x file-size quadratic.
  // Past the recording cap the recorded prefix stays:
  // searches inside it binary-search as usual, searches
  // past it resume indexOf from the first unrecorded
  // occurrence under a byte budget, and a search that
  // reaches EOF sets the watermark above so the next
  // thousand streams after an EOF occurrence cluster
  // do not each rescan the tail of the file.
  if (!cache.endstreamPositions) {
    const positions: number[] = [];
    for (let at = text.indexOf('endstream'); at >= 0;
        at = text.indexOf('endstream', at + 1)) {
      if (positions.length >= MAX_GAP_CACHE_INTERVALS) {
        cache.endstreamOverflow = true;
        cache.endstreamOverflowAt = at;
        break;
      }
      positions.push(at);
    }
    cache.endstreamPositions = positions;
    if (!cache.endstreamOverflow)
      cache.noEndstreamFrom = positions.length
        ? positions[positions.length - 1] + 1 : 0;
  }
  const positions = cache.endstreamPositions;
  let lo = 0;
  let hi = positions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (positions[mid] < dataStart) lo = mid + 1;
    else hi = mid;
  }
  let posIdx = lo;
  let at = dataStart;
  for (;;) {
    let idx: number;
    if (posIdx < positions.length) {
      idx = positions[posIdx++];
    } else if (cache.endstreamOverflow) {
      // Unrecorded territory: the first unrecorded
      // occurrence is known exactly; past it, indexOf
      // scans are charged by distance to the byte budget
      // (checked before scanning, so total scanned bytes
      // stay within budget plus one scan).
      const overflowAt = cache.endstreamOverflowAt ?? at;
      if (at <= overflowAt) {
        idx = overflowAt;
      } else {
        if (cache.streamEndScanBytesLeft <= 0) {
          cache.streamEndBudgetExhausted = true;
          break;
        }
        idx = text.indexOf('endstream', at);
        cache.streamEndScanBytesLeft -=
          (idx < 0 ? text.length : idx + 9) - at;
        if (idx < 0) {
          cache.noEndstreamFrom = Math.min(
            cache.noEndstreamFrom ?? at, at);
          break;
        }
      }
    } else break;
    // One examination, one decrement: this budget is the
    // aggregate fake-'endstream' bound, and charging it
    // twice halved it — a search in overflow territory
    // gave up halfway to a real boundary it had budget
    // to reach, and the lying length then truncated the
    // stream into the fake structure inside its data.
    if (cache.streamEndChecksLeft-- <= 0) {
      cache.streamEndBudgetExhausted = true;
      break;
    }
    at = idx + 'endstream'.length;
    if (isPdfAlnum(text[at]))
      continue; // 'endstreamx' is data, not the keyword
    if (firstPlain === undefined) firstPlain = idx;
    // Followed by endobj? Gap is whitespace/comments only,
    // arbitrarily long but memoized (GapCache): fake
    // 'endstream' spellings inside one long comment line
    // each resolve against the recorded comment interval
    // instead of rescanning the line to its end.
    const j = skipPdfGapCached(text, at, cache);
    if (!text.startsWith('endobj', j) || isPdfAlnum(text[j + 6]))
      continue;
    firstFollowed = idx;
    break;
  }
  const idx = firstFollowed ?? firstPlain;
  if (idx === undefined) return undefined;
  let dataEnd = idx;
  if (text[dataEnd - 1] === '\n') dataEnd--;
  if (text[dataEnd - 1] === '\r') dataEnd--;
  return {dataEnd: Math.max(dataStart, dataEnd),
    resume: idx + 'endstream'.length};
}

/** Keyword at text[i] with word boundaries on both sides
 * (the old regexes' \b): 'trailerx'/'xtrailer' are not
 * the trailer keyword. A preceding '/' makes it a name;
 * callers guard that separately, as before. */
function keywordAt(text: string, i: number, word: string): boolean {
  return text.startsWith(word, i) &&
    !isPdfWordChar(text[i - 1]) &&
    !isPdfWordChar(text[i + word.length]);
}
/** Indirect object header at text[i] ('n g obj', separator
 * gaps between components), parsed manually in linear
 * time. This replaces a regex whose gap alternative
 * nested quantifiers over whitespace/comments: on a
 * failed header after a long gap ('1' + 28 spaces + 'x',
 * or a run of gap comments) it backtracked through every
 * partition of the gap — exponential, ~1.4 s at 28 spaces
 * and unbounded from there, on a file the importer must
 * reject or read, never hang on. Here a failed attempt
 * examines at most its two gaps, and each gap is examined
 * by at most two adjacent attempts, so the whole scan is
 * linear in file size. Digit runs are capped as the old
 * regex capped them (object number 1-7 digits, generation
 * 1-5): a longer run is not a header, and positions inside
 * a run have a word character before them, so they are
 * never attempted. */
function parseObjectHeaderAt(
  text: string, i: number,
): {num: number; end: number} | undefined {
  if (!isPdfDigit(text[i]) || isPdfWordChar(text[i - 1]))
    return undefined;
  let j = i;
  while (isPdfDigit(text[j]) && j - i < 8) j++;
  if (j - i > 7) return undefined;
  const numEnd = j;
  const gap1 = skipPdfGap(text, j);
  if (gap1 === j) return undefined;
  j = gap1;
  while (isPdfDigit(text[j]) && j - gap1 < 6) j++;
  if (j === gap1 || j - gap1 > 5) return undefined;
  const gap2 = skipPdfGap(text, j);
  if (gap2 === j || !keywordAt(text, gap2, 'obj'))
    return undefined;
  return {num: Number(text.slice(i, numEnd)), end: gap2 + 3};
}

function scanObjects(bytes: Uint8Array): PdfDoc {
  const text = latin1(bytes);
  // Indirect /Length (build-20 residual NO-GO): the length
  // object usually sits AFTER its stream, so a single pass
  // cannot know the boundary when it reaches the stream —
  // the old fallback took the first 'endstream' spelling,
  // letting binary stream data mint fake objects/trailers
  // that hijacked the catalog under last-wins rules. Now:
  // a pass settles each stream by a validated direct or
  // already-seen indirect length, else the endstream+endobj
  // search; afterwards every indirect length is resolved
  // against all integer-object revisions and only trusted
  // when it lands exactly on 'endstream'. A resolved length
  // that disagrees with the pass boundary (a fake
  // endstream+endobj inside the data) triggers a rescan
  // with that boundary pinned, so the interior spellings
  // are never scanned as structure. Bounded passes; the
  // last pass stands if lengths somehow oscillate.
  let known = new Map<number, number>();
  let pass: ScanPass | undefined;
  // One gap cache for every pass: tail verdicts and gap
  // intervals learned in one pass stay valid (same text)
  // and keep later passes linear too.
  const gapCache = newGapCache(text.length);
  for (let attempt = 0; attempt < 4; attempt++) {
    pass = scanObjectsOnce(bytes, text, known, gapCache);
    const next = new Map(known);
    let changed = false;
    for (const spec of pass.specs) {
      if (spec.lengthRef === undefined) continue;
      // Prefer a post-boundary candidate: a length object
      // sitting after the boundary its own value claims is
      // a later revision than any length object written
      // before the stream. An incremental update that
      // revises a stream appends the revised length after
      // it, while the stale length still sits before it
      // (and may validate against a fake endstream+endobj
      // inside the revised data) — the stale one must not
      // outvote the real one. The last post-boundary
      // revision wins, past any interior fake. With none
      // post-boundary, the producer's length object before
      // the stream stands. Revisions are examined newest
      // first (the winner is usually found immediately)
      // under one aggregate examination budget across all
      // streams/passes; a spec whose examination the
      // budget cuts short keeps its pass boundary.
      const revisions = pass.intObjects.get(spec.lengthRef)
        ?? [];
      let postBoundary: {pos: number; value: number} | undefined;
      let before: {pos: number; value: number} | undefined;
      let other: {pos: number; value: number} | undefined;
      let exhausted = false;
      for (let ci = revisions.length - 1; ci >= 0; ci--) {
        if (gapCache.candidateChecksLeft-- <= 0) {
          exhausted = true;
          break;
        }
        const c = revisions[ci];
        if (c.value < 0 ||
            spec.dataStart + c.value > bytes.length ||
            !streamTailOk(
              text, spec.dataStart + c.value, gapCache))
          continue;
        if (c.pos > spec.dataStart + c.value) {
          postBoundary = c;
          break;
        }
        if (c.pos < spec.pos) before ??= c;
        else other ??= c;
      }
      const chosen = postBoundary ??
        (exhausted ? undefined : before ?? other);
      if (!chosen) continue;
      if (chosen.value === spec.streamLength) continue;
      // Length counting the EOL before endstream is the
      // same boundary the fallback already found.
      if (chosen.value > spec.streamLength &&
          chosen.value - spec.streamLength <= 2 &&
          /^[\r\n]+$/.test(text.slice(
            spec.dataStart + spec.streamLength,
            spec.dataStart + chosen.value)))
        continue;
      next.set(spec.pos, chosen.value);
      changed = true;
    }
    if (!changed) break;
    known = next;
  }
  const {objects, trailers, xrefCandidates} = pass!;
  if (!objects.size)
    throw new Error('Not a PDF (no objects found)');
  const doc: PdfDoc = {objects, trailers, streamTotal: 0,
    streamCharged: new Map(), streamWorkTotal: 0,
    postStreamWorkTotal: 0, streamWorkCharged: new Map(),
    parseBytesLeft: MAX_PDF_PARSE_BYTES,
    textCharsLeft: MAX_PDF_TEXT_CHARS,
    decoded: new Map(), fonts: new Map(), cmaps: new Map(),
    pageFontCache: new WeakMap(), fontDictCache: new Map(),
    encodingCache: new Map(), differencesCache: new Map(),
    nameCache: new Map(), derefCache: new Map(),
    intCache: new Map(), cacheDependents: new Map()};
  expandObjectStreams(doc);
  // Xref-stream trailers whose /Type names /XRef through
  // an indirect name object (possibly a reference chain,
  // possibly compressed): resolved now that the object
  // map is final, merged at their file positions so
  // last-trailer-wins / omitted-key inheritance and the
  // /Encrypt check see them exactly as direct-/Type
  // xref dicts. A /Type reference to a string/dict body
  // or a cycle is not /XRef and mints no trailer.
  for (const candidate of xrefCandidates)
    if (resolveNameValue(doc, candidate.typeValue) === 'XRef')
      trailers.push({dict: candidate.dict, pos: candidate.pos});
  trailers.sort((a, b) => a.pos - b.pos);
  return doc;
}

function scanObjectsOnce(
  bytes: Uint8Array, text: string,
  knownLengths: Map<number, number>,
  gapCache: GapCache,
): ScanPass {
  const objects = new Map<number, PdfObject>();
  const trailers: {dict: string; pos: number}[] = [];
  const xrefCandidates:
    {dict: string; pos: number; typeValue: string}[] = [];
  const specs: StreamSpec[] = [];
  const intObjects =
    new Map<number, {pos: number; value: number}[]>();
  // Lexical scan (build-20 residual NO-GO): object headers and
  // trailer keywords are only structure OUTSIDE literal/hex
  // strings, comments, dictionaries, and stream data. The old
  // regex scan found 'n g obj' / 'trailer <<…>>' spellings
  // inside an Info title string or a comment and let them
  // overwrite objects / hijack /Root under last-wins rules,
  // and an 'endobj'/'stream' spelling inside a string cut a
  // dict short. Tokens are matched in file order, so a string
  // or comment opener always wins over spellings inside it;
  // a keyword immediately after '/' is a name, not a keyword.
  // Header components may be separated by any separator gap
  // (explicit PDF whitespace incl. NUL/FF, and/or comments):
  // '5 %c\n 0 obj', '5\0 0\0obj' — but not VT/NBSP, which
  // are token characters. The scan is manual and linear
  // (parseObjectHeaderAt): the gap regex it replaced
  // backtracked exponentially on a failed header after a
  // long whitespace/comment gap. A header starting before
  // a comment still wins over the '%' inside its own gap,
  // because the attempt at its first digit consumes the
  // whole gap; a comment with no header before it is
  // skipped whole when the scan reaches it.
  let count = 0;
  let at = 0;
  while (at < text.length) {
    const c = text[at];
    if (c === '%') {
      at = skipPdfComment(text, at);
      continue;
    }
    if (c === '(') {
      at = skipLiteralString(text, at);
      continue;
    }
    if (c === '<') {
      if (text[at + 1] === '<') {
        // A stray top-level dict is one unit; its strings and
        // comments cannot mint headers. Unbalanced: step over
        // the opener and keep scanning (recovery).
        const dict = balancedText(text, at);
        at = dict ? at + dict.length : at + 2;
      } else at = skipHexString(text, at);
      continue;
    }
    if (text[at - 1] === '/') { at++; continue; } // a name
    if (c === 't' && keywordAt(text, at, 'trailer')) {
      // Classic trailer: 'trailer' then a dict, a separator
      // gap (whitespace incl. NUL, comments) between them.
      const j = skipPdfGap(text, at + 'trailer'.length);
      const dict = text.startsWith('<<', j)
        ? balancedText(text, j) : undefined;
      if (dict) {
        trailers.push({dict, pos: at});
        at = j + dict.length;
      } else at += 'trailer'.length;
      continue;
    }
    const header = isPdfDigit(c)
      ? parseObjectHeaderAt(text, at) : undefined;
    if (!header) { at++; continue; }
    // Indirect object header.
    if (++count > MAX_PDF_OBJECTS)
      throw new Error(
        `PDF: too many objects (cap ${MAX_PDF_OBJECTS})`);
    const num = header.num;
    const bodyStart = header.end;
    // Scan the body lexically for its stream/endobj: strings,
    // comments, hex strings, and balanced dicts are units, so
    // spellings inside them cannot end the object early or
    // fake a stream. A following header/trailer before endobj
    // means this object was truncated; its body up to there
    // is still the best revision available (broken-xref
    // tolerance), and the following structure is reprocessed.
    const headerPos = at;
    let dict: string | undefined;
    let stream: Uint8Array | undefined;
    let resume = text.length;
    let bAt = bodyStart;
    while (bAt < text.length) {
      const bCh = text[bAt];
      if (bCh === '%') {
        bAt = skipPdfComment(text, bAt);
        continue;
      }
      if (bCh === '(') {
        bAt = skipLiteralString(text, bAt);
        continue;
      }
      if (bCh === '<') {
        if (text[bAt + 1] === '<') {
          const inner = balancedText(text, bAt);
          bAt = inner ? bAt + inner.length : bAt + 2;
        } else bAt = skipHexString(text, bAt);
        continue;
      }
      if (text[bAt - 1] === '/') { bAt++; continue; } // a name
      if (bCh === 's' && keywordAt(text, bAt, 'stream') &&
          (text[bAt + 6] === '\r' || text[bAt + 6] === '\n')) {
        dict = text.slice(bodyStart, bAt);
        const eol = text.startsWith('\r\n', bAt + 6) ? 2 : 1;
        const dataStart = bAt + 6 + eol;
        // Binary stream bytes may contain any spelling, so a
        // /Length that lands exactly on 'endstream' is the
        // authority for where the data ends: direct, pinned
        // by an earlier pass's indirect resolution, or an
        // indirect length object already scanned. Anything
        // else (indirect length still ahead, dangling, or a
        // length landing mid-stream) falls back to the
        // endstream-followed-by-endobj search, and the
        // outer pass re-resolves indirect lengths.
        const lengthRef = dictRef(dict, 'Length');
        let length = knownLengths.get(headerPos) ??
          dictInt(dict, 'Length');
        let lengthBudgetExhausted = false;
        if (length === undefined && lengthRef !== undefined) {
          // Newest already-seen revision that validates,
          // under the shared candidate budget.
          const seen = intObjects.get(lengthRef) ?? [];
          for (let ci = seen.length - 1; ci >= 0; ci--) {
            if (gapCache.candidateChecksLeft-- <= 0) {
              lengthBudgetExhausted = true;
              break;
            }
            const c = seen[ci];
            if (c.value >= 0 &&
                dataStart + c.value <= bytes.length &&
                streamTailOk(text, dataStart + c.value, gapCache)) {
              length = c.value;
              break;
            }
          }
        }
        if (length !== undefined && length >= 0 &&
            dataStart + length <= bytes.length &&
            streamTailOk(text, dataStart + length, gapCache)) {
          stream = bytes.subarray(dataStart, dataStart + length);
          resume = dataStart + length;
        } else {
          const end = findStreamEnd(text, dataStart, gapCache);
          if (!end) {
            if (length === undefined || length < 0 ||
                dataStart + length > bytes.length) {
              // A budget cut this search short (candidate
              // examinations, fake-'endstream' checks, or
              // overflow scan bytes spent on an earlier
              // flood): that is not proof the stream is
              // unterminated, and throwing here loses the
              // whole book over a junk flood elsewhere.
              // An indirect /Length degrades instead —
              // empty stream this pass, scanning resumes
              // at the data so the length object after it
              // is still collected, and the outer
              // resolution pins the real boundary for a
              // rescan when it validates. With no budget
              // spent, no boundary really exists and the
              // named error stands.
              if (lengthRef === undefined ||
                  (!lengthBudgetExhausted &&
                   !gapCache.streamEndBudgetExhausted))
                throw new Error(
                  'PDF: unterminated stream object');
              stream = bytes.subarray(dataStart, dataStart);
              resume = dataStart;
            } else {
              // No endstream at all (truncated tail): the
              // stated length is all that remains.
              stream = bytes.subarray(
                dataStart, dataStart + length);
              resume = dataStart + length;
            }
          } else {
            stream = bytes.subarray(dataStart, end.dataEnd);
            resume = end.resume;
          }
        }
        specs.push({pos: headerPos, dataStart, lengthRef,
          streamLength: stream.length});
        break;
      }
      if (bCh === 'e' && keywordAt(text, bAt, 'endobj')) {
        dict = text.slice(bodyStart, bAt);
        resume = bAt + 'endobj'.length;
        break;
      }
      if ((bCh === 't' && keywordAt(text, bAt, 'trailer')) ||
          (isPdfDigit(bCh) &&
            parseObjectHeaderAt(text, bAt) !== undefined)) {
        // Next header/trailer: truncated object, reprocess it.
        dict = text.slice(bodyStart, bAt);
        resume = bAt;
        break;
      }
      bAt++;
    }
    at = resume;
    if (dict === undefined) continue; // truncated tail: skip
    // Incremental updates append revised objects; the last
    // revision in the file wins, as it does for a reader
    // following the newest xref. pos records that order for
    // object-stream expansion below.
    objects.set(num, {num, dict, stream, pos: headerPos});
    // An xref stream's dict is a trailer; record every
    // revision at its file position (a later revision reusing
    // the object number must not erase an earlier /Info).
    // /Type is read top-level, so a '/Type /XRef' spelling in
    // a string/comment value cannot mint a trailer. An
    // indirect /Type (/Type 31 0 R where 31 is /XRef) is
    // a candidate for the outer pass to resolve: the name
    // object may not have been scanned yet.
    const typeValue = dictValueText(dict, 'Type');
    if (typeValue !== undefined && typeValue.startsWith('/')) {
      if (decodePdfName(typeValue.slice(1)) === 'XRef')
        trailers.push({dict, pos: headerPos});
    } else if (typeValue !== undefined &&
        refValueNum(typeValue) !== undefined) {
      xrefCandidates.push(
        {dict, pos: headerPos, typeValue});
    }
    // Bare-integer objects are indirect-/Length candidates;
    // keep every revision for the outer resolution.
    if (!stream) {
      // PDF integers may carry a sign ('+123' is still the
      // length) and comments around them are whitespace.
      const value = bareIntegerValue(dict);
      if (value !== undefined) {
        const list = intObjects.get(num) ?? [];
        list.push({pos: headerPos, value});
        intObjects.set(num, list);
      }
    }
  }
  return {objects, trailers, xrefCandidates, specs, intObjects};
}

/** Object streams hide compressed dicts (pages, fonts, outlines
 * in files from modern producers). Expand them into the object
 * map in file order (validator NO-GO build 20): an incremental
 * update may revise an object by moving it into a later object
 * stream, or revise a compressed object with a later direct
 * one — whichever revision sits later in the file wins, not
 * whichever container type it arrived in.
 *
 * Fixpoint: a container's own dependencies — its /Type name,
 * /N + /First integers, /Filter and /DecodeParms chains — may
 * themselves be compressed inside a LATER object stream (or
 * revised by one). A single file-order pass visited the
 * earlier container before those objects existed and skipped
 * it forever, losing every dict inside; worse, the chain
 * predecessors it resolved on the way cached a premature
 * undefined that poisoned later lookups even after the
 * terminal object expanded. So containers run as a worklist:
 * every attempt records the head reference of every
 * resolution it made, and when a later container
 * adds/revises objects, cache entries depending on them are
 * invalidated (invalidateCaches) and containers whose heads
 * were affected retry.
 *
 * Expanded containers retry too (validator NO-GO build 20):
 * a container that expanded on a STALE dependency value —
 * /N 21 0 R reading 1 before a later ObjStm revises 21 to
 * 2, /First pointing into the body, /Type or /Filter
 * revised away from /ObjStm//FlateDecode — was unregistered
 * forever and its partial/wrong contents stood. So each
 * container's contribution set (the candidate revisions it
 * installs, keyed by object number) is tracked and
 * replaced wholesale on re-expansion: numbers it no longer
 * installs fall back to the next-latest candidate (an
 * earlier container's revision, or the direct object),
 * never to a hole where an earlier revision existed. A
 * container whose dependencies resolve to not-an-ObjStm /
 * invalid /N//First / undecodable stream contributes
 * nothing but stays registered, so a further revision
 * revives it; one whose dependency is still unresolved
 * keeps its standing contributions until the worklist
 * drains, then a settle pass removes them if the
 * dependency never landed (final-map semantics). A
 * superseded container (its own number revised by a later
 * container) freezes: it neither expands nor loses what
 * it already installed, and wakes if the superseding
 * revision is itself removed.
 *
 * Retry work is bounded without starving legit containers
 * (validator NO-GO build 20): head pairs and expanded
 * chars charge each container once at its high-water
 * mark — a retry re-examines its already-charged pairs
 * for free instead of re-spending the aggregate budget
 * and starving a legit container queued behind junk
 * retries — and decoded stream bytes charge once per
 * stream revision (PdfDoc.streamCharged). Repeat
 * attempts also charge their actual work (dict scan,
 * head bytes, copied chars, fresh decode bytes, and
 * contribution application/invalidation/wake scans per
 * number touched) against an aggregate wake budget —
 * a dependency-cycle container oscillating
 * expanded/empty re-applies its whole contribution set
 * per cycle and must pay for it, or a kilobyte file
 * hangs the importer; unchanged retries are cheap
 * (decode-plan fingerprint reuse + pairs cache), and a
 * revision flood degrades to frozen containers, never
 * quadratic rescans. Resolver body scans keep their own
 * budget (expansionResolveCharsLeft).
 *
 * Bounds (validator NO-GO): the head holds exactly N pairs,
 * so tokenization stops at 2N tokens — a head padded with
 * millions of extra pairs is not tokenized whole — and
 * pairs examined across all containers share one aggregate
 * budget. Offsets must be monotonic non-decreasing in head
 * order, as producers write them: each object's bytes then
 * partition the decoded stream, so total copied dictionary
 * text per container is at most the decoded length. The
 * old end-at-next-offset slicing with arbitrary offsets
 * let alternating 0/large offsets copy the whole body per
 * pair — quadratic memory from a small compressed file.
 * An aggregate expanded-chars budget backs that up across
 * containers; a pair that would exceed it is skipped, not
 * sliced. */
function expandObjectStreams(doc: PdfDoc) {
  // /Type may name /ObjStm through an indirect name
  // object (/Type 21 0 R where 21 is /ObjStm); an
  // unresolved direct-only read skipped the container
  // and every page/font dict compressed inside it.
  const containers = [...doc.objects.values()]
    .filter(o => o.stream)
    .sort((a, b) => a.pos - b.pos);
  let pairsLeft = MAX_OBJSTM_PAIRS;
  let expandedCharsLeft = MAX_OBJSTM_EXPANDED_CHARS;
  doc.expansionResolveCharsLeft = 64 * 1024 * 1024;
  // Candidate revisions per object number: the direct
  // (scanned) winner plus each container's current
  // contribution. The object map holds the max-pos
  // candidate; replacing a container's contributions
  // recomputes only the numbers it touched. A lazy
  // max-heap per number (entries invalidated by
  // identity when a container replaces/removes its
  // candidate) keeps winner recomputation logarithmic
  // even when thousands of containers revise one
  // number — a scan of all candidates per apply is
  // quadratic under a revision flood.
  const direct = new Map(doc.objects);
  const candidates = new Map<number, Map<PdfObject, PdfObject>>();
  const heaps = new Map<number,
    {pos: number; container: PdfObject; cand: PdfObject}[]>();
  const heapPush = (num: number,
      entry: {pos: number; container: PdfObject; cand: PdfObject}) => {
    let heap = heaps.get(num);
    if (!heap) {
      heap = [];
      heaps.set(num, heap);
    }
    heap.push(entry);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].pos >= heap[i].pos) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const winnerOf = (num: number): PdfObject | undefined => {
    let best = direct.get(num);
    const heap = heaps.get(num);
    if (heap) {
      while (heap.length) {
        const top = heap[0];
        if (candidates.get(num)?.get(top.container) === top.cand)
          break;
        const last = heap.pop()!;
        if (heap.length) {
          heap[0] = last;
          let i = 0;
          for (;;) {
            const left = 2 * i + 1, right = left + 1;
            let largest = i;
            if (left < heap.length &&
                heap[left].pos > heap[largest].pos)
              largest = left;
            if (right < heap.length &&
                heap[right].pos > heap[largest].pos)
              largest = right;
            if (largest === i) break;
            [heap[largest], heap[i]] = [heap[i], heap[largest]];
            i = largest;
          }
        }
      }
      if (heap.length &&
          (!best || heap[0].pos > best.pos))
        best = heap[0].cand;
    }
    return best;
  };
  interface ContainerState {
    /** High-water pairs/chars charged to the aggregate
     * budgets; retries re-spend up to these for free. */
    chargedPairs: number;
    chargedChars: number;
    contributions: Map<number, PdfObject>;
    lastKind?: 'expanded' | 'empty' | 'pending';
    pendingReason?: 'superseded' | 'exhausted' | 'unresolved';
    /** Last tokenization, reused when a retry resolves
     * the same /N//First over the same decoded bytes
     * (identity): contributions are then identical, so
     * re-tokenizing the head is pure waste. */
    pairsCache?: {
      data: Uint8Array; n: number; first: number;
      contributions: Map<number, PdfObject>;
      pairsExamined: number; installedChars: number;
    };
  }
  const states = new Map<PdfObject, ContainerState>();
  const stateOf = (obj: PdfObject): ContainerState => {
    let state = states.get(obj);
    if (!state) {
      state = {chargedPairs: 0, chargedChars: 0,
        contributions: new Map()};
      states.set(obj, state);
    }
    return state;
  };
  // Replace a container's contribution set; returns the
  // object numbers whose current winner changed and
  // how many numbers were touched (the wake budget
  // charges application per touched number: an
  // oscillating container re-applying thousands of
  // contributions per cycle was charged ~nothing and
  // hung the importer — validator NO-GO build 20).
  const applyContributions = (
    obj: PdfObject, state: ContainerState,
    next: Map<number, PdfObject>,
  ): {changed: number[]; touched: number} => {
    if (next === state.contributions)
      return {changed: [], touched: 0};
    const changed: number[] = [];
    const nums = new Set([...state.contributions.keys(),
      ...next.keys()]);
    for (const num of nums) {
      const oldCand = state.contributions.get(num);
      const newCand = next.get(num);
      if (oldCand === newCand) continue;
      let byContainer = candidates.get(num);
      if (!byContainer) {
        byContainer = new Map();
        candidates.set(num, byContainer);
      }
      if (newCand) {
        byContainer.set(obj, newCand);
        heapPush(num, {pos: obj.pos, container: obj, cand: newCand});
      } else {
        byContainer.delete(obj);
      }
      const winner = winnerOf(num);
      if (winner !== doc.objects.get(num)) {
        if (winner) doc.objects.set(num, winner);
        else doc.objects.delete(num);
        changed.push(num);
      }
    }
    state.contributions = next;
    return {changed, touched: nums.size};
  };
  type Attempt =
    | {kind: 'expanded'; contributions: Map<number, PdfObject>;
       pairsExamined: number; installedChars: number; work: number}
    | {kind: 'empty'; pairsExamined: number; work: number}
    | {kind: 'pending';
       reason: 'superseded' | 'exhausted' | 'unresolved';
       work: number};
  // One expansion attempt. 'expanded'/'empty' replace
  // the container's contributions (empty = resolved to
  // not-a-container/invalid/undecodable on current
  // dependency values); 'pending' keeps standing
  // contributions — superseded, resolution budget
  // exhausted, or a dependency reference still
  // unresolved. Every resolution head lands in
  // doc.depSink for the wake index, whatever the
  // outcome, so a later revision always re-wakes it.
  const attempt = (
    obj: PdfObject, state: ContainerState,
  ): Attempt => {
    // Superseded by a compressed revision of its own
    // number: the stream object in hand is no longer
    // the object's current revision and must not
    // (re-)expand; what it already installed stands.
    // Wake if the superseding revision is removed.
    if (doc.objects.get(obj.num) !== obj || !obj.stream) {
      doc.depSink?.add(obj.num);
      return {kind: 'pending', reason: 'superseded', work: 0};
    }
    const isRef = (v: string | undefined) =>
      v !== undefined && refValueNum(v) !== undefined;
    const rawType = dictValueText(obj.dict, 'Type');
    const typeName = resolveNameValue(doc, rawType);
    if (doc.expansionResolveExhausted)
      return {kind: 'pending', reason: 'exhausted', work: 0};
    if (typeName !== 'ObjStm')
      return isRef(rawType) && typeName === undefined
        ? {kind: 'pending', reason: 'unresolved', work: 0}
        : {kind: 'empty', pairsExamined: 0, work: 0};
    // One dictEntries pass per container, not one rescan
    // per key. /N and /First may be indirect integer
    // objects (/N 21 0 R, /First 22 0 R, chains included,
    // possibly compressed in a later container): a
    // direct-only read took them as 0 and skipped the
    // container and everything inside it.
    const entries = new Map<string, string>();
    for (const [k, v] of dictEntries(obj.dict))
      if (!entries.has(k)) entries.set(k, v); // first wins
    const rawN = entries.get('N');
    const rawFirst = entries.get('First');
    const n = resolveIntValue(doc, rawN);
    const first = resolveIntValue(doc, rawFirst);
    if (doc.expansionResolveExhausted)
      return {kind: 'pending', reason: 'exhausted', work: 0};
    if (n === undefined || first === undefined)
      return (isRef(rawN) && n === undefined) ||
          (isRef(rawFirst) && first === undefined)
        ? {kind: 'pending', reason: 'unresolved', work: 0}
        : {kind: 'empty', pairsExamined: 0, work: 0};
    if (n <= 0 || n > MAX_PDF_OBJECTS || first <= 0)
      return {kind: 'empty', pairsExamined: 0, work: 0};
    let data: Uint8Array;
    const decodeWork = {bytes: -1};
    try { data = decodeStream(doc, obj, decodeWork); }
    catch {
      // Undecodable on current dependency values (a
      // /Filter name still missing, revised to an
      // unsupported filter, corrupt bytes): contributes
      // nothing now, wakes when a dependency lands.
      // A budget-aborted decode decides nothing.
      const work = decodeWork.bytes >= 0
        ? decodeWork.bytes : obj.stream.length;
      return doc.expansionResolveExhausted
        ? {kind: 'pending', reason: 'exhausted', work}
        : {kind: 'empty', pairsExamined: 0, work};
    }
    const decodeBytes = decodeWork.bytes >= 0
      ? decodeWork.bytes : 0;
    // A resolution inside the decode hit the expansion
    // budget and defaulted (predictor ignored, parms
    // dropped): the bytes may be garbled, so this attempt
    // must not expand on them.
    if (doc.expansionResolveExhausted)
      return {kind: 'pending', reason: 'exhausted',
        work: decodeBytes};
    if (first > data.length)
      return {kind: 'empty', pairsExamined: 0, work: decodeBytes};
    const cachedPairs = state.pairsCache;
    if (cachedPairs && cachedPairs.data === data &&
        cachedPairs.n === n && cachedPairs.first === first)
      return {kind: 'expanded',
        contributions: cachedPairs.contributions,
        pairsExamined: cachedPairs.pairsExamined,
        installedChars: cachedPairs.installedChars,
        work: decodeBytes};
    const wantPairs = Math.min(n,
      pairsLeft + state.chargedPairs);
    const charsAllowance =
      expandedCharsLeft + state.chargedChars;
    // Head pairs ('num offset' per object) separated by
    // separator gaps: explicit PDF whitespace (NUL/FF
    // included) and/or comments may sit before, between,
    // and after the pairs, exactly as between header
    // components — '3\0 0', '3 %c\n 0 %d\r', and a leading
    // gap are the same head as '3 0 '. Tokens are
    // gap-delimited runs scanned on the bytes (no latin1
    // copy of a possibly huge head); a pair counts only
    // when both tokens are integer spellings ('3.0'/'0x3'
    // are not object numbers), and an invalid pair is
    // dropped without losing pair alignment for the rest.
    // At most 2*wantPairs tokens are read: the head of a
    // well-formed stream contains nothing beyond them.
    const isWsByte = (b: number) =>
      b === 0 || b === 9 || b === 10 || b === 12 ||
      b === 13 || b === 32;
    const pairs: [number, number][] = [];
    let tokens = 0;
    let pairsExamined = 0;
    let pendingNum: number | undefined;
    let pendingValid = false;
    let lastOffset = 0;
    let hi = 0;
    while (hi < first && tokens < 2 * wantPairs) {
      // Separator gap: whitespace bytes and comments.
      for (;;) {
        while (hi < first && isWsByte(data[hi])) hi++;
        if (hi >= first || data[hi] !== 0x25) break;
        while (hi < first && data[hi] !== 10 && data[hi] !== 13)
          hi++;
      }
      if (hi >= first) break;
      let hj = hi;
      while (hj < first && !isWsByte(data[hj]) &&
          data[hj] !== 0x25)
        hj++;
      // Integer token, parsed on bytes with a digit cap:
      // a longer run is not an object number/offset.
      let value = 0;
      let valid = hj > hi;
      let k = hi;
      let sign = 1;
      if (data[k] === 0x2b || data[k] === 0x2d) {
        sign = data[k] === 0x2d ? -1 : 1;
        k++;
      }
      if (k >= hj || hj - k > 10) valid = false;
      for (; valid && k < hj; k++) {
        if (data[k] < 0x30 || data[k] > 0x39) valid = false;
        else value = value * 10 + (data[k] - 0x30);
      }
      value *= sign;
      tokens++;
      hi = hj;
      if (tokens % 2 === 1) {
        pendingNum = value;
        pendingValid = valid;
        continue;
      }
      pairsExamined++;
      // Monotonic offsets only (see bounds above): a pair
      // pointing backwards is dropped, keeping the
      // partition property for the pairs that remain.
      if (pendingValid && valid && pendingNum !== undefined &&
          pendingNum >= 0 && value >= lastOffset &&
          first + value <= data.length) {
        pairs.push([pendingNum, value]);
        lastOffset = value;
      }
      pendingNum = undefined;
      pendingValid = false;
    }
    const work = decodeBytes + hi + pairsExamined * 16;
    // No valid pairs: the decode may have garbled the
    // head (DecodeParms stale) or /N//First may be
    // stale revisions. Contributes nothing on current
    // values and wakes when a dependency lands; with
    // no dependencies recorded it simply never wakes.
    if (!pairs.length)
      return {kind: 'empty', pairsExamined, work};
    const contributions = new Map<number, PdfObject>();
    let installedChars = 0;
    pairs.forEach(([num, off], i) => {
      if (num === obj.num) return;
      const end = i + 1 < pairs.length
        ? first + pairs[i + 1][1] : data.length;
      const sliceChars = Math.max(0, end - (first + off));
      if (installedChars + sliceChars > charsAllowance)
        return; // aggregate bound: skip, never slice
      if (!doc.objects.has(num) &&
          doc.objects.size >= MAX_PDF_OBJECTS)
        throw new Error(
          `PDF: too many objects (cap ${MAX_PDF_OBJECTS})`);
      installedChars += sliceChars;
      contributions.set(num, {num, pos: obj.pos,
        dict: latin1(data, first + off, first + off + sliceChars)});
    });
    state.pairsCache = {data, n, first, contributions,
      pairsExamined, installedChars};
    return {kind: 'expanded', contributions, pairsExamined,
      installedChars, work: work + installedChars};
  };
  const pendingDeps = new Map<PdfObject, Set<number>>();
  const wakeIndex = new Map<number, Set<PdfObject>>();
  const unregister = (obj: PdfObject) => {
    const deps = pendingDeps.get(obj);
    if (!deps) return;
    pendingDeps.delete(obj);
    for (const dep of deps) wakeIndex.get(dep)?.delete(obj);
  };
  const register = (obj: PdfObject, deps: Set<number>) => {
    unregister(obj);
    if (!deps.size) return;
    pendingDeps.set(obj, deps);
    for (const dep of deps) {
      let set = wakeIndex.get(dep);
      if (!set) {
        set = new Set();
        wakeIndex.set(dep, set);
      }
      set.add(obj);
    }
  };
  const queue = [...containers];
  const queued = new Set(queue);
  const attempted = new Set<PdfObject>();
  // Containers pending on an unresolved dependency
  // while holding contributions: settle candidates
  // once the worklist drains (see header comment).
  const settleCandidates = new Set<PdfObject>();
  // Repeat attempts charge their actual work against
  // an aggregate budget: a revision flood waking one
  // container per revision degrades to frozen
  // containers instead of rescanning quadratically.
  // First attempts are linear in the file (bounded by
  // the pairs/chars/stream caps) and uncharged. The
  // budget is stream-cap scale so a few legit large
  // containers can re-expand on a dependency revision.
  let wakeWorkLeft = MAX_PDF_STREAM_TOTAL +
    8 * containers.reduce((sum, o) => sum + o.dict.length, 0) +
    8 * 1024 * 1024;
  // Invalidate + wake; returns a work count (affected
  // numbers + waiters scanned) for the wake budget —
  // a changed number with many registered waiters is
  // rescanned on every change, so the scan charges
  // like the application that caused it.
  const wakeFromChanged = (changed: number[]): number => {
    if (!changed.length) return 0;
    const affected = invalidateCaches(doc, changed);
    let scanned = affected.size;
    for (const num of affected) {
      const waiting = wakeIndex.get(num);
      if (!waiting) continue;
      scanned += waiting.size;
      for (const waiter of waiting)
        if (!queued.has(waiter)) {
          queued.add(waiter);
          queue.push(waiter);
        }
    }
    return scanned;
  };
  try {
    let qi = 0;
    for (;;) {
      while (qi < queue.length) {
        const obj = queue[qi++];
        queued.delete(obj);
        if (attempted.has(obj) && wakeWorkLeft <= 0) {
          // The budget only shrinks, so this retry can
          // never run: unregister rather than requeue
          // (and rescan the wake set) on every later
          // revision of its dependencies. Standing
          // contributions freeze as they are.
          unregister(obj);
          settleCandidates.delete(obj);
          continue;
        }
        const repeat = attempted.has(obj);
        attempted.add(obj);
        const state = stateOf(obj);
        doc.expansionResolveExhausted = false;
        const sink = new Set<number>();
        doc.depSink = sink;
        let result: Attempt;
        try { result = attempt(obj, state); }
        finally { doc.depSink = undefined; }
        // Charge pairs/chars once per container at its
        // high-water mark: retries re-examine what they
        // already paid for, only growth spends budget.
        if (result.kind !== 'pending') {
          const pairDelta = Math.max(0,
            result.pairsExamined - state.chargedPairs);
          pairsLeft -= pairDelta;
          state.chargedPairs += pairDelta;
        }
        let changed: number[] = [];
        let touched = 0;
        if (result.kind === 'expanded') {
          const charDelta = Math.max(0,
            result.installedChars - state.chargedChars);
          expandedCharsLeft -= charDelta;
          state.chargedChars += charDelta;
          ({changed, touched} = applyContributions(
            obj, state, result.contributions));
          state.lastKind = 'expanded';
          state.pendingReason = undefined;
        } else if (result.kind === 'empty') {
          ({changed, touched} = applyContributions(
            obj, state, new Map()));
          state.lastKind = 'empty';
          state.pendingReason = undefined;
        } else {
          state.lastKind = 'pending';
          state.pendingReason = result.reason;
        }
        if (state.lastKind === 'pending' &&
            state.pendingReason === 'unresolved' &&
            state.contributions.size > 0)
          settleCandidates.add(obj);
        else
          settleCandidates.delete(obj);
        register(obj, sink);
        const scanned = wakeFromChanged(changed);
        if (repeat)
          // Actual work: dict scan + attempt work +
          // contribution application/invalidation/wake
          // scans per number touched/changed/scanned.
          // The per-number coefficient is what bounds
          // an oscillating container with a large
          // contribution set (validator NO-GO build
          // 20): pairs-cache hits made its attempt
          // work ~0 while each cycle re-applied the
          // whole set.
          wakeWorkLeft -= 8 * obj.dict.length + 8192 +
            result.work + 256 * (touched + changed.length) +
            64 * (scanned + sink.size);
      }
      // Worklist drained: a container still pending on
      // an unresolved dependency will never see it land
      // (nothing left to expand), so its standing
      // contributions were installed on stale values
      // and come out — falling back to earlier
      // candidates — unless a settle removal elsewhere
      // revives its dependency, which the wake below
      // re-queues it for. Superseded/exhausted pending
      // containers keep theirs (frozen/degraded).
      if (!settleCandidates.size) break;
      const settled = [...settleCandidates];
      settleCandidates.clear();
      const changed: number[] = [];
      let settleTouched = 0;
      for (const obj of settled) {
        const state = stateOf(obj);
        state.lastKind = 'empty';
        state.pendingReason = undefined;
        const applied = applyContributions(
          obj, state, new Map());
        changed.push(...applied.changed);
        settleTouched += applied.touched;
      }
      const settleScanned = wakeFromChanged(changed);
      wakeWorkLeft -= 256 * (settleTouched + changed.length) +
        64 * settleScanned;
      if (qi >= queue.length) break;
    }
  } finally {
    doc.depSink = undefined;
    doc.expansionResolveCharsLeft = undefined;
    doc.expansionResolveExhausted = false;
  }
}

/* ---------------- dictionary access ---------------- */

function dictInt(dict: string, key: string): number | undefined {
  // Top-level value only; /Length 12 0 R is a reference, not 12.
  // PDF integers may carry a sign: /Length +123 is 123.
  const raw = dictValueText(dict, key);
  const value = raw !== undefined ? trimPdfGap(raw) : undefined;
  return value !== undefined && /^[+-]?\d+$/.test(value)
    ? Number(value) : undefined;
}
/** PDF name objects escape bytes as #xx (e.g. /F#31 is /F1). */
function decodePdfName(name: string): string {
  if (!name.includes('#')) return name;
  return name.replace(/#([0-9A-Fa-f]{2})/g,
    (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
function dictRef(dict: string, key: string): number | undefined {
  const value = dictValueText(dict, key);
  return value !== undefined ? refValueNum(value) : undefined;
}
/** Cache-entry dependency registration + invalidation
 * (see PdfDoc.cacheDependents): an entry created for a
 * chain node registers the next reference in the chain
 * as its one direct dependency; a terminal entry (bare
 * name/int/body) registers none, because its own
 * revision is already in its cache key and a revision
 * of it deletes its predecessors through their
 * registration on its number. */
function registerCacheDep(
  doc: PdfDoc, kind: string, key: string,
  depNum: number | undefined,
) {
  if (depNum === undefined) return;
  let set = doc.cacheDependents.get(depNum);
  if (!set) {
    set = new Set();
    doc.cacheDependents.set(depNum, set);
  }
  set.add(kind + ':' + key);
}
function commitCacheEntries<T>(
  doc: PdfDoc, kind: string,
  cache: Map<string, T | undefined>,
  visited: {key: string; dep?: number}[],
  result: T | undefined,
) {
  for (const v of visited) {
    cache.set(v.key, result);
    registerCacheDep(doc, kind, v.key, v.dep);
  }
}
/** Objects changed (added/revised/removed by an ObjStm
 * expansion): delete every name/deref/int cache entry
 * that directly or transitively depended on them
 * (decoded streams are marked stale for plan
 * re-check instead), and return every affected object
 * number (the changed ones plus each invalidated
 * entry's number) so containers waiting on any of
 * those heads wake for a retry. Each entry is deleted
 * at most once, so the walk is linear in entries
 * created. */
function invalidateCaches(
  doc: PdfDoc, changed: number[],
): Set<number> {
  const affected = new Set(changed);
  const queue = [...changed];
  for (let qi = 0; qi < queue.length; qi++) {
    const entries = doc.cacheDependents.get(queue[qi]);
    if (!entries) continue;
    doc.cacheDependents.delete(queue[qi]);
    for (const encoded of entries) {
      const kind = encoded[0];
      const key = encoded.slice(2);
      const num = Number(key.slice(0, key.indexOf(':')));
      if (kind === 's') {
        const decoded = doc.decoded.get(num);
        if (!decoded ||
            decoded.pos !== Number(key.slice(key.indexOf(':') + 1)))
          continue;
        // Mark stale, don't evict: the next decode
        // re-resolves the plan and reuses these bytes
        // when the fingerprint is unchanged (see
        // PdfDoc.decoded).
        decoded.stale = true;
      } else {
        const cache = kind === 'n' ? doc.nameCache
          : kind === 'd' ? doc.derefCache : doc.intCache;
        if (!cache.has(key)) continue;
        cache.delete(key);
      }
      if (!affected.has(num)) {
        affected.add(num);
        queue.push(num);
      }
    }
  }
  return affected;
}
/** Charge one visited chain node's body scan against
 * the expansion resolution budget (see
 * PdfDoc.expansionResolveCharsLeft), with a per-node
 * floor so re-walking a long chain of tiny bodies is
 * bounded in node visits as well as scanned chars.
 * False means the
 * resolution must abort caching nothing: a cached
 * budget-undefined would poison post-expansion
 * lookups exactly like a premature missing-target
 * undefined did. */
function resolveBudgetCharge(doc: PdfDoc, chars: number): boolean {
  if (doc.expansionResolveCharsLeft === undefined) return true;
  if (doc.expansionResolveCharsLeft < chars) {
    doc.expansionResolveCharsLeft = 0;
    doc.expansionResolveExhausted = true;
    return false;
  }
  doc.expansionResolveCharsLeft -= chars;
  return true;
}
/** A name value, resolved: a direct /Name, or an indirect
 * reference to a name object (/Subtype 9 0 R where 9's
 * body is /Type0 — any PDF value may be indirect, names
 * included, and producers do emit these for /Encoding,
 * /BaseEncoding, /Subtype, /BaseFont, /Differences
 * glyph names, /Type, /Filter entries, and outline
 * action /S). The target
 * body must be one bare name token between separator
 * gaps; a dict/string/array body, trailing junk, a
 * dangling reference, or a reference cycle resolves to
 * undefined, never to a name spelling inside some other
 * value. A reference chain through further indirect
 * objects is followed (cycle-safe), and every object
 * revision on the chain caches the result. */
function resolveNameValue(
  doc: PdfDoc, value: string | undefined,
): string | undefined {
  if (value === undefined) return undefined;
  if (value.startsWith('/'))
    return decodePdfName(value.slice(1));
  let ref = refValueNum(value);
  if (ref === undefined) return undefined;
  doc.depSink?.add(ref);
  let result: string | undefined;
  const visited: {key: string; dep?: number}[] = [];
  const seen = new Set<number>();
  while (ref !== undefined && !seen.has(ref)) {
    seen.add(ref);
    const target = doc.objects.get(ref);
    if (!target) break;
    const key = ref + ':' + target.pos;
    if (doc.nameCache.has(key)) {
      result = doc.nameCache.get(key);
      break;
    }
    if (!resolveBudgetCharge(doc, Math.max(64, target.dict.length + 1)))
      return undefined; // aborted: cache nothing
    const entry: {key: string; dep?: number} = {key};
    visited.push(entry);
    const body = target.dict;
    const start = skipPdfGap(body, 0);
    if (body[start] === '/') {
      const end = scanTokenEnd(body, start + 1);
      if (end > start + 1 &&
          skipPdfGap(body, end) === body.length)
        result = decodePdfName(body.slice(start + 1, end));
      break;
    }
    ref = refValueNum(body);
    entry.dep = ref;
  }
  commitCacheEntries(doc, 'n', doc.nameCache, visited, result);
  return result;
}
/** A dict's name entry, resolved through an indirect
 * name object when the value is a reference
 * (/Type 21 0 R where 21 is /ObjStm). */
function dictNameResolved(
  doc: PdfDoc, dict: string, key: string,
): string | undefined {
  return resolveNameValue(doc, dictValueText(dict, key));
}
/** An integer value, resolved: a direct signed integer,
 * or an indirect reference (or reference chain) to a
 * bare-integer object — any PDF value may be indirect,
 * and producers emit these for ObjStm /N + /First,
 * /DecodeParms entries, and /Differences code resets.
 * A dangling/cyclic chain or a non-integer terminal
 * body (name, dict, string, real) resolves to
 * undefined, never to a number spelling inside some
 * other value. Every revision on the chain caches the
 * result, with the same dependency invalidation as
 * the name cache: an int object expanded out of a
 * later ObjStm must not leave a premature undefined
 * (or a stale revision's value) cached on its chain
 * predecessors. */
function resolveIntValue(
  doc: PdfDoc, value: string | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  const direct = trimPdfGap(value);
  if (/^[+-]?\d+$/.test(direct)) return Number(direct);
  let ref = refValueNum(value);
  if (ref === undefined) return undefined;
  doc.depSink?.add(ref);
  let result: number | undefined;
  const visited: {key: string; dep?: number}[] = [];
  const seen = new Set<number>();
  while (ref !== undefined && !seen.has(ref)) {
    seen.add(ref);
    const target = doc.objects.get(ref);
    if (!target) break;
    const key = ref + ':' + target.pos;
    if (doc.intCache.has(key)) {
      result = doc.intCache.get(key);
      break;
    }
    if (!resolveBudgetCharge(doc, Math.max(64, target.dict.length + 1)))
      return undefined; // aborted: cache nothing
    const entry: {key: string; dep?: number} = {key};
    visited.push(entry);
    result = bareIntegerValue(target.dict);
    if (result !== undefined) break;
    ref = refValueNum(target.dict);
    entry.dep = ref;
  }
  commitCacheEntries(doc, 'i', doc.intCache, visited, result);
  return result;
}
/** A dict's integer entry, resolved through an indirect
 * integer object when the value is a reference
 * (/Predictor 21 0 R where 21 is 12). */
function dictIntResolved(
  doc: PdfDoc, dict: string, key: string,
): number | undefined {
  return resolveIntValue(doc, dictValueText(dict, key));
}
/** Balanced <<...>> / [...] / (...) text starting at s[start],
 * literal strings and hex strings skipped as units. Nesting
 * past the cap is a named error, never a stack overflow or an
 * unbounded scan (validator NO-GO build 20). */
function balancedText(s: string, start: number): string | undefined {
  const open = s[start];
  if (open !== '<' && open !== '[' && open !== '(')
    return undefined;
  if (open === '<' && s[start + 1] !== '<') {
    // A hex string is a unit: return it, never scan past its
    // '>' into the rest of the dict (a /Title <FEFF…> value
    // used to swallow the dict and lose the metadata).
    const end = s.indexOf('>', start + 1);
    return end < 0 ? undefined : s.slice(start, end + 1);
  }
  let depth = 0;
  let i = start;
  while (i < s.length) {
    const c = s[i];
    if (c === '%') {
      // Comment: its >> / ( / trailer spellings are not markup.
      i = skipPdfComment(s, i);
      continue;
    }
    // No per-character slice for the two-char delimiters:
    // a flood-sized dict/array (Differences) scans here
    // several times, and slice allocation per byte made
    // the linear scan itself the bottleneck.
    if ((c === '<' && s[i + 1] === '<') || c === '[') {
      if (++depth > MAX_DICT_DEPTH)
        throw new Error(
          `PDF: dictionary nested too deeply (cap ${MAX_DICT_DEPTH})`);
      i += c === '<' ? 2 : 1;
    } else if ((c === '>' && s[i + 1] === '>') || c === ']') {
      depth--; i += c === '>' ? 2 : 1;
      if (!depth) return s.slice(start, i);
      if (depth < 0) return undefined;
    } else if (c === '(') {
      // Literal string: parens nest, backslash escapes.
      let pd = 1; i++;
      while (i < s.length && pd > 0) {
        if (s[i] === '\\') i++;
        else if (s[i] === '(') pd++;
        else if (s[i] === ')') pd--;
        i++;
      }
      if (open === '(' && depth === 0) return s.slice(start, i);
    } else if (c === '<') {
      const end = s.indexOf('>', i);
      if (end < 0) return undefined;
      i = end + 1;
    } else i++;
  }
  return undefined;
}
/** Raw value text of /key at the top level of a dict body:
 * <<...>>, [...], (...), <hex>, /name, `n g R`, number, or
 * keyword. Top-level only — a /Key inside a nested dict is
 * that dict's, not this one's (the old regexes matched the
 * first spelling at any depth). */
function dictValueText(dict: string, key: string): string | undefined {
  for (const [k, v] of dictEntries(dict))
    if (k === key) return v;
  return undefined;
}
/** Top-level /Key value pairs of a dictionary body. Strings
 * and comments are units throughout: a '/Key value' spelling
 * inside a title string or a comment is never an entry, and
 * a bare string/array body has no entries even when its text
 * contains '<< /Type /XRef >>'. */
function dictEntries(dict: string): [string, string][] {
  const out: [string, string][] = [];
  // Enter the outermost << lexically (a bare /Key list with
  // no << is tolerated, as before).
  let i = 0;
  while (i < dict.length) {
    if (dict[i] === '%') { i = skipPdfComment(dict, i); continue; }
    if (dict[i] === '(') { i = skipLiteralString(dict, i); continue; }
    if (dict.startsWith('<<', i)) { i += 2; break; }
    if (dict[i] === '<') { i = skipHexString(dict, i); continue; }
    if (dict[i] === '[') return out; // array body: no dict keys
    if (dict[i] === '/') break;
    i++;
  }
  while (i < dict.length) {
    if (dict[i] === '%') { i = skipPdfComment(dict, i); continue; }
    if ((dict[i] === '<' && dict[i + 1] === '<') ||
        dict[i] === '[') {
      // A nested value with no key scan: skip it balanced.
      const skipped = balancedText(dict, i);
      if (!skipped) break;
      i += skipped.length;
      continue;
    }
    if ((dict[i] === '>' && dict[i + 1] === '>') ||
        dict[i] === ']') break;
    if (dict[i] === '(' || dict[i] === '<') {
      const skipped = balancedText(dict, i);
      if (!skipped) break;
      i += skipped.length;
      continue;
    }
    if (dict[i] !== '/') { i++; continue; }
    const nameEnd = scanTokenEnd(dict, i + 1);
    if (nameEnd === i + 1) { i++; continue; }
    const name = decodePdfName(dict.slice(i + 1, nameEnd));
    i = nameEnd;
    // A separator gap (whitespace incl. NUL, comments) may
    // sit between key and value.
    i = skipPdfGap(dict, i);
    if (i >= dict.length) break;
    let value: string | undefined;
    if (dict.startsWith('<<', i) || dict[i] === '[' ||
        dict[i] === '(' || dict[i] === '<') {
      value = balancedText(dict, i);
      if (value) i += value.length;
    } else {
      // A reference value may carry separator gaps between
      // its components ('/Contents 5 %c\n 0\0R'); store it
      // canonicalized so downstream readers see one shape.
      const ref = parseRefAt(dict, i);
      if (ref) {
        value = ref.num + ' ' + ref.gen + ' R';
        i = ref.end;
      } else {
        // Name values keep their slash for the caller; a
        // bare '/' or stray delimiter is no value.
        const tokEnd = dict[i] === '/'
          ? scanTokenEnd(dict, i + 1) : scanTokenEnd(dict, i);
        if (tokEnd > i && !(dict[i] === '/' && tokEnd === i + 1)) {
          value = dict.slice(i, tokEnd);
          i = tokEnd;
        }
      }
    }
    if (value !== undefined) out.push([name, value]);
  }
  return out;
}
function refsInArrayText(text: string): number[] {
  // Entry-wise, not a regex over the raw text: a '99 0 R'
  // spelling inside a string/comment entry is not a ref.
  const out: number[] = [];
  for (const entry of arrayEntries(text)) {
    const ref = refValueNum(entry);
    if (ref !== undefined) out.push(ref);
  }
  return out;
}
function dictRefs(doc: PdfDoc, dict: string, key: string): number[] {
  const value = dictValueText(dict, key);
  if (value === undefined) return [];
  if (value.startsWith('[')) return refsInArrayText(value);
  const num = refValueNum(value);
  if (num === undefined) return [];
  // An indirect array object (/Kids 5 0 R where 5 is [..])
  // expands; a reference to a dict/stream object is itself.
  const target = doc.objects.get(num);
  if (target && target.dict.slice(
        skipPdfGap(target.dict, 0)).startsWith('['))
    return refsInArrayText(target.dict);
  return [num];
}
/** The balanced <<...>> value of /key, or the referenced object's
 * dict when the value is an indirect reference. */
function dictSection(
  doc: PdfDoc, dict: string, key: string,
): string | undefined {
  const value = dictValueText(dict, key);
  if (value === undefined) return undefined;
  if (value.startsWith('<<')) return value;
  const ref = refValueNum(value);
  if (ref !== undefined) return doc.objects.get(ref)?.dict;
  return undefined;
}
/** A PDF string value: literal (escapes, nesting) or hex, decoded
 * as UTF-16BE when it carries the FEFF BOM, else PDFDocEncoding
 * approximated by WinAnsi (identical for the Latin range that
 * titles/authors use). */
function stringValueText(value: string): string | undefined {
  const rest = trimPdfGap(value);
  if (!rest.startsWith('(') && !rest.startsWith('<'))
    return undefined;
  // Titles/names slice to a few hundred chars at use;
  // decoding a 60MiB metadata string in full first
  // was seconds of uncharged work (validator NO-GO
  // build 20). Cap the input scanned and bytes kept.
  const capped = rest.length > 16384
    ? rest.slice(0, 16384) : rest;
  const bytes = capped.startsWith('<') &&
      !capped.startsWith('<<')
    ? hexBytes(capped.slice(1, capped.indexOf('>')), 8192)
    : literalBytes(capped, 8192);
  return decodePdfString(bytes).slice(0, 4096).trim() ||
    undefined;
}
function dictString(dict: string, key: string): string | undefined {
  const value = dictValueText(dict, key);
  return value !== undefined ? stringValueText(value) : undefined;
}
/** dictString, following an indirect string object
 * (/Title 12 0 R where 12 is a literal/hex string). */
function dictStringRef(
  doc: PdfDoc, dict: string, key: string,
): string | undefined {
  const direct = dictString(dict, key);
  if (direct) return direct;
  const ref = dictRef(dict, key);
  const target = ref !== undefined
    ? doc.objects.get(ref) : undefined;
  return target ? stringValueText(target.dict) : undefined;
}
function decodePdfString(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const codes: number[] = [];
    for (let i = 2; i + 1 < bytes.length; i += 2)
      codes.push((bytes[i] << 8) | bytes[i + 1]);
    const parts: string[] = [];
    for (let i = 0; i < codes.length; i += 8192)
      parts.push(String.fromCharCode.apply(null,
        codes.slice(i, i + 8192)));
    return parts.join('');
  }
  // latin1 + targeted replaces, not per-byte map/join.
  return latin1(bytes)
    .replace(/[\u0080-\u009f]/g, ch =>
      WIN_ANSI_HIGH[ch.charCodeAt(0)] ?? ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}
/** Hex digits to bytes, collecting at most cap bytes
 * (string tokens/metadata truncate; stream decoding
 * uses asciiHexDecode with a throwing cap). */
function hexBytes(hex: string, cap = Infinity): Uint8Array {
  return hexBytesRange(hex, 0, hex.length, cap);
}
function hexBytesRange(
  s: string, start: number, end: number, cap: number,
): Uint8Array {
  let buf = new Uint8Array(Math.min(cap, 1024));
  let len = 0;
  let hi = -1;
  for (let i = start; i < end && len < cap; i++) {
    const c = s.charCodeAt(i);
    const d = c >= 0x30 && c <= 0x39 ? c - 0x30
      : c >= 0x41 && c <= 0x46 ? c - 0x37
      : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1;
    if (d < 0) continue;
    if (hi < 0) { hi = d; continue; }
    if (len === buf.length) {
      const grown = new Uint8Array(
        Math.min(cap, buf.length * 2));
      grown.set(buf);
      buf = grown;
    }
    buf[len++] = (hi << 4) | d;
    hi = -1;
  }
  if (hi >= 0 && len < cap) {
    if (len === buf.length) {
      const grown = new Uint8Array(
        Math.min(cap, buf.length * 2));
      grown.set(buf);
      buf = grown;
    }
    buf[len++] = hi << 4;
  }
  return buf.slice(0, len);
}
/** Literal string starting at s[0] === '(': bytes,
 * collecting at most cap (scan continues for depth
 * so truncation never misreads the string end;
 * callers that must bound scan cost cap the input
 * or reject oversize tokens before calling). */
function literalBytes(s: string, cap = Infinity): Uint8Array {
  return literalBytesRange(s, 0, s.length, cap);
}
function literalBytesRange(
  s: string, start: number, end: number, cap: number,
): Uint8Array {
  // Output never exceeds input length: size once, no
  // grow checks or per-byte closure calls (literal
  // tokens are the token-flood hot path).
  const buf = new Uint8Array(
    Math.min(cap, Math.max(0, end - start)));
  let len = 0;
  let depth = 1;
  for (let i = start + 1; i < end && depth > 0; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x5c) { // backslash
      if (++i >= end) break;
      const next = s.charCodeAt(i);
      let byte = -1;
      if (next === 0x6e) byte = 10;
      else if (next === 0x72) byte = 13;
      else if (next === 0x74) byte = 9;
      else if (next === 0x62) byte = 8;
      else if (next === 0x66) byte = 12;
      else if (next === 0x28) byte = 40;
      else if (next === 0x29) byte = 41;
      else if (next === 0x5c) byte = 92;
      else if (next >= 0x30 && next <= 0x37) {
        let oct = next - 0x30;
        for (let k = 0; k < 2 && i + 1 < end; k++) {
          const d = s.charCodeAt(i + 1);
          if (d < 0x30 || d > 0x37) break;
          oct = oct * 8 + (d - 0x30);
          i++;
        }
        byte = oct & 0xff;
      } else if (next === 0x0d) {
        if (s.charCodeAt(i + 1) === 0x0a) i++;
      } else if (next === 0x0a) { /* line continuation */ }
      else byte = next & 0xff;
      if (byte >= 0 && len < buf.length) buf[len++] = byte;
    } else if (c === 0x28) {
      depth++;
      if (len < buf.length) buf[len++] = 40;
    } else if (c === 0x29) {
      if (--depth > 0 && len < buf.length) buf[len++] = 41;
    } else if (len < buf.length) buf[len++] = c & 0xff;
  }
  return buf.slice(0, len);
}

/* ---------------- stream filters ---------------- */

/** Top-level entries of an array value text: [<<..>> null 5 0 R]
 * -> ['<<..>>', 'null', '5 0 R']. */
function arrayEntries(text: string): string[] {
  const out: string[] = [];
  let i = text.indexOf('[');
  if (i < 0) return out;
  i++;
  while (i < text.length) {
    i = skipPdfGap(text, i);
    if (i >= text.length || text[i] === ']') break;
    if (text.startsWith('<<', i) || text[i] === '[' ||
        text[i] === '(' || text[i] === '<') {
      const entry = balancedText(text, i);
      if (!entry) break;
      out.push(entry); i += entry.length;
      continue;
    }
    // Reference entries canonicalize like dict values, so a
    // gap-spelled ref ('[3 %c\n 0\0R]') reads as '3 0 R'.
    const ref = parseRefAt(text, i);
    if (ref) {
      out.push(ref.num + ' ' + ref.gen + ' R');
      i = ref.end;
      continue;
    }
    const tokEnd = text[i] === '/'
      ? scanTokenEnd(text, i + 1) : scanTokenEnd(text, i);
    if (tokEnd === i || (text[i] === '/' && tokEnd === i + 1))
      break;
    out.push(text.slice(i, tokEnd)); i = tokEnd;
  }
  return out;
}
/** Resolve a value that may be an indirect reference to the
 * referenced object's body text, following a reference
 * chain (9 0 obj 10 0 R, 10 holding the array/dict/name)
 * cycle-safely: a one-hop read left a chained /Filter
 * unresolved and the raw filtered bytes were extracted
 * as text. A dangling or cyclic chain is undefined.
 * Cached by revision with dependency invalidation, as
 * the name cache is: a chain predecessor resolved
 * before its terminal object was expanded out of a
 * later ObjStm must not keep the premature undefined. */
function derefValueText(
  doc: PdfDoc, value: string | undefined,
): string | undefined {
  let current = value;
  const visited: {key: string; dep?: number}[] = [];
  const seen = new Set<number>();
  let result: string | undefined;
  let head = true;
  for (;;) {
    if (current === undefined) break;
    const ref = refValueNum(current);
    if (ref === undefined) { result = current; break; }
    if (head) { doc.depSink?.add(ref); head = false; }
    if (seen.has(ref)) break;
    seen.add(ref);
    const target = doc.objects.get(ref);
    if (!target) break;
    const key = ref + ':' + target.pos;
    if (doc.derefCache.has(key)) {
      result = doc.derefCache.get(key);
      break;
    }
    if (!resolveBudgetCharge(doc, Math.max(64, target.dict.length + 1)))
      return undefined; // aborted: cache nothing
    const entry: {key: string; dep?: number} = {key};
    visited.push(entry);
    current = trimPdfGap(target.dict);
    entry.dep = refValueNum(current);
  }
  commitCacheEntries(doc, 'd', doc.derefCache, visited, result);
  return result;
}
/** Filter/DecodeParms array entries per stream: real
 * chains are a handful of filters; a null-slot flood
 * (thousands of entries aligning one real filter) is
 * junk whose plan resolution must not scale with the
 * flood (validator NO-GO build 20). */
const MAX_STREAM_FILTERS = 32;
/** The resolved decode plan for a stream: filter names
 * and DecodeParms integers, with every indirect value
 * resolved. The fingerprint captures everything the
 * decode output depends on — filter names and the
 * parms integers (Predictor/Columns/Colors/
 * BitsPerComponent/EarlyChange) resolved through
 * indirect objects; other parms keys cannot affect
 * the bytes — so a stale cached decode whose plan
 * re-resolves identically reuses its bytes instead of
 * re-inflating. Plan resolution is linear: array
 * entries capped, parms integers read in one
 * dictEntries pass per distinct parms dict (memoized
 * by entry reference within the plan), never
 * entries x parms-dict-size — that product was
 * quadratic and uncharged, seconds from a kilobyte
 * file, amplified per cycle when a dependency
 * revision forced plan re-resolution (validator
 * NO-GO build 20). work counts the scan so repeat
 * attempts charge it to the wake budget and first
 * attempts to the aggregate decode-work cap. */
interface StreamDecodePlan {
  filterNames: (string | null | undefined)[];
  /** Per filter slot: [Predictor, Columns, Colors,
   * BitsPerComponent, EarlyChange], null = absent. */
  parmsInts: ((number | null)[] | null)[];
  fingerprint: string;
  work: number;
}
function streamDecodePlan(
  doc: PdfDoc, obj: PdfObject,
): StreamDecodePlan {
  // /Filter may be a name, an array of names, or an indirect
  // reference (or reference chain) to either; array entries
  // may themselves name their filter through an indirect
  // name object or chain (/Filter [9 0 R 10 0 R] where 10
  // chains to /FlateDecode). /DecodeParms parallels it
  // (validator NO-GO build 20): a single dict, or an ARRAY
  // of dict/null entries aligned with the filter array —
  // applying the first dict (or none) to every filter
  // silently garbled predictor streams behind ASCII85/LZW
  // chains. Entries keep their positions (a null entry is
  // a no-op slot, an unresolved entry throws in the
  // decode): dropping one shifted every later filter
  // onto the wrong parms dict.
  const rawFilter = dictValueText(obj.dict, 'Filter') ??
    dictValueText(obj.dict, 'F');
  const filterValue = derefValueText(doc, rawFilter);
  let filterNames: (string | null | undefined)[];
  if (rawFilter === undefined || filterValue === 'null') {
    filterNames = [];
  } else if (filterValue?.startsWith('[')) {
    const entries = arrayEntries(filterValue);
    if (entries.length > MAX_STREAM_FILTERS)
      throw new Error(
        `PDF: too many stream filters (cap ${MAX_STREAM_FILTERS})` +
        ' — Threadbound cannot extract this PDF');
    filterNames = entries.map(entry =>
      entry === 'null' ? null : resolveNameValue(doc, entry));
  } else {
    filterNames = [resolveNameValue(doc, rawFilter)];
  }
  const rawParms = dictValueText(obj.dict, 'DecodeParms') ??
    dictValueText(obj.dict, 'DP');
  const parmsValue = derefValueText(doc, rawParms);
  // Parms slots with a memo key per slot: a reference
  // entry keys by head object revision (every entry
  // naming the same parms dict resolves its integers
  // once per plan), an inline dict by its text (its
  // length is part of the array text already scanned).
  const slots: {text?: string; key: string}[] = [];
  if (parmsValue !== undefined && parmsValue.startsWith('[')) {
    const entries = arrayEntries(parmsValue);
    if (entries.length > MAX_STREAM_FILTERS)
      throw new Error(
        `PDF: too many stream filters (cap ${MAX_STREAM_FILTERS})` +
        ' — Threadbound cannot extract this PDF');
    for (const entry of entries) {
      const resolved = derefValueText(doc, entry);
      const ref = refValueNum(entry);
      slots.push({
        text: resolved?.startsWith('<<') ? resolved : undefined,
        key: ref !== undefined
          ? 'r' + ref + ':' + (doc.objects.get(ref)?.pos ?? -1)
          : 't' + entry,
      });
    }
  } else if (parmsValue !== undefined &&
      parmsValue.startsWith('<<')) {
    const ref = rawParms !== undefined
      ? refValueNum(rawParms) : undefined;
    slots.push({text: parmsValue,
      key: ref !== undefined
        ? 'r' + ref + ':' + (doc.objects.get(ref)?.pos ?? -1)
        : 't' + parmsValue});
  }
  const PARMS_KEYS = ['Predictor', 'Columns', 'Colors',
    'BitsPerComponent', 'EarlyChange'];
  const memo = new Map<string, (number | null)[]>();
  let distinctParmsChars = 0;
  let distinctParmsEntries = 0;
  const parmsInts = slots.map(slot => {
    if (slot.text === undefined) return null;
    let ints = memo.get(slot.key);
    if (!ints) {
      distinctParmsChars += slot.text.length;
      // One dictEntries pass for all five keys, first
      // wins — five dictValueText scans of a junk-key
      // flooded parms dict per entry was the quadratic.
      const entries = dictEntries(slot.text);
      distinctParmsEntries += entries.length;
      const raw = new Map<string, string>();
      for (const [k, v] of entries)
        if (PARMS_KEYS.includes(k) && !raw.has(k))
          raw.set(k, v);
      ints = PARMS_KEYS.map(key =>
        resolveIntValue(doc, raw.get(key)) ?? null);
      memo.set(slot.key, ints);
    }
    return ints;
  });
  const fingerprint = [
    filterNames.map(f => f === null ? 'null'
      : f === undefined ? 'undef' : '/' + f).join(' '),
    JSON.stringify(parmsInts),
  ].join('\n');
  // Coefficients reflect dictEntries pair allocation
  // per parms entry, not just chars scanned: a cycle
  // re-resolving a junk-key flooded parms dict per
  // expand phase must pay for the scan it repeats.
  const work = obj.dict.length +
    (filterValue?.length ?? 0) + (parmsValue?.length ?? 0) +
    4 * distinctParmsChars + 64 * distinctParmsEntries +
    64 * (filterNames.length + slots.length);
  return {filterNames, parmsInts, fingerprint, work};
}
/** Decode a stream, registering the decoded bytes in
 * the dependency graph under every indirect head the
 * decode resolved through (/Filter, /DecodeParms, and
 * their entries/ints): a stream decoded while one of
 * those objects was still missing or at a stale
 * revision — an ObjStm whose DecodeParms dict sits in
 * a later ObjStm, say, decoding garbled with the
 * predictor ignored — must not serve the garbled
 * bytes from cache after the dependency expands.
 * Invalidation marks the entry stale; the next decode
 * re-resolves the plan and reuses the bytes (or the
 * cached failure) only when the plan fingerprint is
 * unchanged — a dependency revision that resolves to
 * the same plan must not re-inflate megabytes per
 * wake, and the aggregate stream cap charges each
 * revision's bytes once (validator NO-GO build 20).
 * Fresh-decode work (plan scan + largest intermediate
 * produced, failures and cap throws included) charges
 * the aggregate decode-work cap once per revision at
 * its high-water mark, and the remaining aggregate
 * bounds the inflate budget, so distinct junk
 * containers cannot each inflate to the per-stream
 * cap past the aggregate (validator NO-GO build 20).
 * A decode that ran into the expansion resolution
 * budget is not cached at all for the same reason.
 * work.bytes reports this call's actual work (plan
 * scan on a fingerprint reuse, 0 on a fresh cache
 * hit) for the ObjStm wake budget. */
function decodeStream(
  doc: PdfDoc, obj: PdfObject, work?: {bytes: number},
): Uint8Array {
  if (!obj.stream) throw new Error('PDF: object has no stream');
  const cached = doc.decoded.get(obj.num);
  const outerSink = doc.depSink;
  if (cached && cached.pos === obj.pos && !cached.stale) {
    if (outerSink)
      for (const dep of cached.deps) outerSink.add(dep);
    if (work) work.bytes = 0;
    if (cached.error) throw new Error(cached.error);
    return cached.data!;
  }
  const sink = new Set<number>();
  doc.depSink = sink;
  const exhaustedBefore = doc.expansionResolveExhausted;
  const registerDeps = () => {
    for (const dep of sink)
      registerCacheDep(doc, 's', obj.num + ':' + obj.pos, dep);
  };
  // Aggregate decode-work accounting (see
  // PdfDoc.streamWorkTotal): charge this call's work
  // delta past the revision's high-water mark.
  const workKey = obj.num + ':' + obj.pos;
  const workHighWater = doc.streamWorkCharged.get(workKey) ?? 0;
  const inExpansion =
    doc.expansionResolveCharsLeft !== undefined;
  const chargeWork = (bytes: number) => {
    const delta = Math.max(0, bytes - workHighWater);
    if (inExpansion)
      doc.streamWorkTotal = Math.min(MAX_PDF_STREAM_TOTAL,
        doc.streamWorkTotal + delta);
    else
      doc.postStreamWorkTotal = Math.min(MAX_PDF_STREAM_TOTAL,
        doc.postStreamWorkTotal + delta);
    if (bytes > workHighWater)
      doc.streamWorkCharged.set(workKey, bytes);
  };
  const remaining = MAX_PDF_STREAM_TOTAL -
    (inExpansion ? doc.streamWorkTotal
      : doc.postStreamWorkTotal);
  // Budget is aggregate-scale (chain stages sum
  // against it); per-stage caps min with the
  // per-stream cap inside decodeStreamInner.
  const budget = remaining + workHighWater;
  try {
    const plan = streamDecodePlan(doc, obj);
    const exhausted = !exhaustedBefore &&
      doc.expansionResolveExhausted;
    if (!exhausted && cached && cached.pos === obj.pos &&
        cached.fingerprint === plan.fingerprint) {
      cached.stale = false;
      cached.deps = sink;
      registerDeps();
      if (work) work.bytes = plan.work;
      chargeWork(plan.work);
      if (cached.error) throw new Error(cached.error);
      return cached.data!;
    }
    if (budget <= 0) {
      if (work) work.bytes = plan.work;
      chargeWork(plan.work);
      throw new Error(
        'PDF: decompressed streams too large ' +
        `(cap ${MAX_PDF_STREAM_TOTAL / 1048576} MB total)`);
    }
    let data: Uint8Array;
    const innerWork = {bytes: -1};
    try {
      data = decodeStreamInner(doc, obj, plan, innerWork, budget);
    } catch (e) {
      // Charge the work actually done: plan scan plus
      // summed stage work (cap throws charge the stage
      // budget inside), at least the compressed input.
      const bytes = plan.work + Math.max(innerWork.bytes,
        obj.stream.length);
      if (work) work.bytes = bytes;
      chargeWork(bytes);
      if (!exhaustedBefore && doc.expansionResolveExhausted) {
        const entry = doc.decoded.get(obj.num);
        if (entry && entry.pos === obj.pos)
          doc.decoded.delete(obj.num);
      } else {
        // Cache the failure under its plan: a wake that
        // re-resolves the same plan rethrows without
        // re-running a doomed inflate.
        doc.decoded.set(obj.num, {pos: obj.pos,
          error: e instanceof Error ? e.message : String(e),
          fingerprint: plan.fingerprint, deps: sink,
          stale: false});
        registerDeps();
      }
      throw e;
    }
    const bytes = plan.work +
      Math.max(innerWork.bytes, data.length);
    if (work) work.bytes = bytes;
    chargeWork(bytes);
    if (!exhaustedBefore && doc.expansionResolveExhausted) {
      const entry = doc.decoded.get(obj.num);
      if (entry && entry.pos === obj.pos)
        doc.decoded.delete(obj.num);
    } else {
      doc.decoded.set(obj.num, {pos: obj.pos, data,
        fingerprint: plan.fingerprint, deps: sink,
        stale: false});
      registerDeps();
    }
    return data;
  } finally {
    doc.depSink = outerSink;
    if (outerSink) for (const dep of sink) outerSink.add(dep);
  }
}
function decodeStreamInner(
  doc: PdfDoc, obj: PdfObject, plan: StreamDecodePlan,
  work: {bytes: number}, budget: number,
): Uint8Array {
  let data = obj.stream!;
  const {filterNames, parmsInts} = plan;
  // Summed stage work, not the largest intermediate:
  // identity-ish chain stages each re-produce ~60MiB
  // and must each pay (validator NO-GO build 20).
  // Each stage's output cap is the remaining budget
  // (aggregate cap + this revision's high-water,
  // decremented per stage) minned with the
  // per-stream cap, for every decoder — non-Flate
  // decoders ignoring the budget decoded in full
  // past the aggregate before charging.
  let workSum = 0;
  const stageCap = () => Math.min(MAX_PDF_STREAM_BYTES,
    Math.max(0, budget - workSum));
  // Predictor stage: output bytes plus per-row work —
  // Columns=1 rows cost an order of magnitude more
  // than their byte count (validator NO-GO build 20).
  const predictorStage = (
    data: Uint8Array, ints: (number | null)[] | null | undefined,
    stageWork: number,
  ): Uint8Array => {
    const predictor = ints?.[0] ?? 1;
    const out = applyPredictor(data, ints);
    let rows = 0;
    if (predictor > 1) {
      const columns = ints?.[1] ?? 1;
      const colors = ints?.[2] ?? 1;
      const rowBytes = Math.max(1, colors * columns);
      rows = predictor === 2
        ? Math.floor(data.length / rowBytes)
        : Math.floor(data.length / (rowBytes + 1));
    }
    workSum += Math.max(stageWork, out.length) + rows * 4;
    return out;
  };
  for (let filterIndex = 0;
      filterIndex < filterNames.length; filterIndex++) {
    const filter = filterNames[filterIndex];
    if (filter === null) continue; // null slot: alignment kept
    if (filter === undefined)
      throw new Error(
        'PDF: unsupported stream filter ' +
        '(unresolved or invalid /Filter value) — ' +
        'Threadbound cannot extract this PDF');
    const ints = parmsInts[filterIndex];
    const cap = stageCap();
    try {
      if (filter === 'FlateDecode' || filter === 'Fl') {
        data = inflateZlib(data, cap);
        // Predictor transforms the same bytes: stage
        // work is the max, not the sum (summing made
        // two 50MiB junk containers exhaust the
        // aggregate and starve a legit container).
        data = predictorStage(data, ints, data.length);
      } else if (filter === 'LZWDecode' || filter === 'LZW') {
        // /EarlyChange may be an indirect integer object
        // (/EarlyChange 21 0 R where 21 is 0): the plan
        // resolved it; a direct-only read defaulted it
        // to early-change-on and garbled code-width
        // timing.
        const lzwInputLen = data.length;
        data = lzwDecode(data, (ints?.[4] ?? null) !== 0, cap);
        // Work is input scanned or output, whichever
        // larger (CLEAR-code floods produce nothing).
        data = predictorStage(data, ints,
          Math.max(lzwInputLen, data.length));
      } else if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
        const inputLen = data.length;
        data = asciiHexDecode(data, cap);
        // Work is the input scanned, not just the
        // half-size output (validator NO-GO build 20).
        workSum += Math.max(inputLen, data.length);
      } else if (filter === 'ASCII85Decode' || filter === 'A85') {
        const inputLen = data.length;
        data = ascii85Decode(data, cap);
        // Work is the input scanned (5 chars per 4
        // bytes out), not just output bytes.
        workSum += Math.max(inputLen, data.length);
      } else if (filter === 'RunLengthDecode' || filter === 'RL') {
        const rlInputLen = data.length;
        data = runLengthDecode(data, cap);
        workSum += Math.max(rlInputLen, data.length);
      } else {
        throw new Error(
          `PDF: unsupported stream filter /${filter} — ` +
          'Threadbound cannot extract this PDF');
      }
    } catch (e) {
      // A cap throw consumed the stage budget; charge
      // it so aggregate/wake accounting sees the work.
      const message = e instanceof Error ? e.message : '';
      if (/too large|past the import cap/.test(message))
        workSum += cap;
      work.bytes = Math.max(work.bytes, workSum);
      throw e;
    }
    work.bytes = Math.max(work.bytes, workSum);
    if (data.length > MAX_PDF_STREAM_BYTES)
      throw new Error(
        `PDF: stream too large (cap ${MAX_PDF_STREAM_BYTES / 1048576} MB)`);
  }
  work.bytes = Math.max(work.bytes, workSum, data.length);
  // Charge the aggregate cap once per stream revision
  // at its high-water decoded length: a retry
  // re-decoding the same revision after a dependency
  // revision must not re-spend the cap (junk retries
  // starved a legit container), and a cap throw must
  // not leave the increment behind poisoning every
  // later decode (validator NO-GO build 20).
  const chargeKey = obj.num + ':' + obj.pos;
  const charged = doc.streamCharged.get(chargeKey) ?? 0;
  const delta = Math.max(0, data.length - charged);
  if (doc.streamTotal + delta > MAX_PDF_STREAM_TOTAL)
    throw new Error(
      'PDF: decompressed streams too large ' +
      `(cap ${MAX_PDF_STREAM_TOTAL / 1048576} MB total)`);
  doc.streamTotal += delta;
  if (data.length > charged)
    doc.streamCharged.set(chargeKey, data.length);
  return data;
}
function inflateZlib(
  data: Uint8Array, budget: number,
): Uint8Array {
  // FlateDecode is zlib: 2-byte header + deflate + Adler-32.
  // epub.ts inflate is raw deflate with a hard output
  // budget: the remaining aggregate decode-work cap
  // (plus this revision's charged high-water), never
  // just the per-stream cap — distinct junk streams
  // each inflating to 64MiB past the aggregate was a
  // CPU flood (validator NO-GO build 20).
  const attempts = data.length > 6
    ? [data.subarray(2, data.length - 4), data.subarray(2), data]
    : [data];
  let last: Error | undefined;
  for (const attempt of attempts) {
    try {
      return inflate(attempt, undefined, budget);
    } catch (e) {
      last = e instanceof Error ? e : new Error(String(e));
      if (/budget|too many|exceeds/.test(last.message))
        throw new Error(
          'PDF: stream decompresses past the import cap ' +
          `(${MAX_PDF_STREAM_BYTES / 1048576} MB)`);
    }
  }
  throw new Error(
    `PDF: corrupt FlateDecode stream (${last?.message ?? 'inflate failed'})`);
}
function applyPredictor(
  data: Uint8Array, ints: (number | null)[] | null | undefined,
): Uint8Array {
  // DecodeParms integers resolved by the decode plan
  // (indirect objects/chains included): a direct-only
  // read defaulted Predictor to none and Columns to
  // 1, silently garbling the row geometry.
  const predictor = ints?.[0] ?? 1;
  if (predictor <= 1) return data;
  const columns = ints?.[1] ?? 1;
  const colors = ints?.[2] ?? 1;
  const bpc = ints?.[3] ?? 8;
  if (bpc !== 8)
    throw new Error(
      `PDF: unsupported predictor BitsPerComponent ${bpc}`);
  if (!(columns > 0) || !(colors > 0))
    throw new Error(
      'PDF: unsupported predictor geometry ' +
      `(Columns ${columns}, Colors ${colors})`);
  const rowBytes = Math.ceil(colors * columns * bpc / 8);
  const bpp = Math.max(1, Math.ceil(colors * bpc / 8));
  if (predictor === 2) { // TIFF horizontal differencing
    const out = new Uint8Array(data);
    for (let row = 0; row + rowBytes <= out.length; row += rowBytes)
      for (let i = bpp; i < rowBytes; i++)
        out[row + i] = (out[row + i] + out[row + i - bpp]) & 0xff;
    return out;
  }
  // PNG predictors (10-15): each row prefixed by a filter
  // byte. Index-based, no per-row subarray allocation:
  // Columns=1 makes 30M rows from 30MiB, and three
  // subarrays per row cost seconds (validator NO-GO
  // build 20).
  const stride = rowBytes + 1;
  const rows = Math.floor(data.length / stride);
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const filter = data[r * stride];
    const rowAt = r * stride + 1;
    const curAt = r * rowBytes;
    const prevAt = curAt - rowBytes;
    if (filter === 0) {
      if (rowBytes <= 8) {
        for (let i = 0; i < rowBytes; i++)
          out[curAt + i] = data[rowAt + i];
      } else {
        out.set(data.subarray(rowAt, rowAt + rowBytes), curAt);
      }
      continue;
    }
    if (filter > 4)
      throw new Error(`PDF: bad PNG predictor filter ${filter}`);
    for (let i = 0; i < rowBytes; i++) {
      const left = i >= bpp ? out[curAt + i - bpp] : 0;
      const up = r ? out[prevAt + i] : 0;
      const upLeft = r && i >= bpp ? out[prevAt + i - bpp] : 0;
      let v = data[rowAt + i];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        v += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[curAt + i] = v & 0xff;
    }
  }
  return out;
}
/** Growable typed-array output sink with a hard cap:
 * the number[] push decoders cost ~4s and >1.3GB RSS
 * per 60MiB output and ignored the aggregate budget
 * until after decoding in full (validator NO-GO
 * build 20). cap is the remaining aggregate work
 * budget for this stage, already minned with the
 * per-stream cap by the caller. */
function byteSink(cap: number) {
  let buf = new Uint8Array(Math.min(cap, 1024));
  let len = 0;
  const ensure = (extra: number) => {
    if (len + extra > cap)
      throw new Error('PDF: stream decompresses past the import cap');
    if (len + extra > buf.length) {
      let next = Math.max(buf.length * 2, len + extra);
      next = Math.min(next, cap);
      const grown = new Uint8Array(next);
      grown.set(buf.subarray(0, len));
      buf = grown;
    }
  };
  return {
    push(byte: number) {
      ensure(1);
      buf[len++] = byte;
    },
    push4(b0: number, b1: number, b2: number, b3: number,
        count: number) {
      ensure(count);
      if (count > 0) buf[len] = b0;
      if (count > 1) buf[len + 1] = b1;
      if (count > 2) buf[len + 2] = b2;
      if (count > 3) buf[len + 3] = b3;
      len += count;
    },
    pushBytes(bytes: Uint8Array) {
      ensure(bytes.length);
      buf.set(bytes, len);
      len += bytes.length;
    },
    fill(byte: number, count: number) {
      ensure(count);
      buf.fill(byte, len, len + count);
      len += count;
    },
    finish(): Uint8Array {
      return buf.slice(0, len);
    },
  };
}
function ascii85Decode(data: Uint8Array, cap: number): Uint8Array {
  // Inline group accumulation: per-group closure +
  // array allocation made non-'z' groups ~10x the
  // charged work (validator NO-GO build 20).
  const out = byteSink(cap);
  let i = 0;
  if (data[0] === 0x3c && data[1] === 0x7e) i = 2; // <~
  let v = 0;
  let count = 0;
  for (; i < data.length; i++) {
    const b = data[i];
    if (b === 0x7e && data[i + 1] === 0x3e) break; // ~>
    // Explicit PDF whitespace only (NUL/FF included).
    if (b === 0 || b === 9 || b === 10 || b === 12 ||
        b === 13 || b === 32)
      continue;
    if (b === 0x7a && !count) { // 'z'
      out.fill(0, 4); // cap-checked in the sink
      continue;
    }
    const d = b - 33;
    if (d < 0 || d > 84) continue;
    v = v * 85 + d;
    if (++count === 5) {
      out.push4((v >>> 24) & 0xff, (v >>> 16) & 0xff,
        (v >>> 8) & 0xff, v & 0xff, 4);
      v = 0;
      count = 0;
    }
  }
  if (count > 1) {
    const n = count;
    while (count < 5) { v = v * 85 + 84; count++; }
    out.push4((v >>> 24) & 0xff, (v >>> 16) & 0xff,
      (v >>> 8) & 0xff, v & 0xff, n - 1);
  }
  return out.finish();
}
function asciiHexDecode(data: Uint8Array, cap: number): Uint8Array {
  const out = byteSink(cap);
  let hi = -1;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0x3e) break; // '>'
    const d = c >= 0x30 && c <= 0x39 ? c - 0x30
      : c >= 0x41 && c <= 0x46 ? c - 0x37
      : c >= 0x61 && c <= 0x66 ? c - 0x57 : -1;
    if (d < 0) continue;
    if (hi < 0) { hi = d; continue; }
    out.push((hi << 4) | d);
    hi = -1;
  }
  if (hi >= 0) out.push(hi << 4);
  return out.finish();
}
function runLengthDecode(data: Uint8Array, cap: number): Uint8Array {
  const out = byteSink(cap);
  for (let i = 0; i < data.length;) {
    const len = data[i++];
    if (len === 128) break;
    if (len < 128) {
      const count = Math.min(len + 1, data.length - i);
      // Inline small literal runs: a subarray
      // allocation per 1-byte run was the flood.
      if (count === 1) out.push(data[i]);
      else if (count > 1)
        out.pushBytes(data.subarray(i, i + count));
      i += count;
    } else {
      out.fill(data[i++] ?? 0, 257 - len);
    }
  }
  return out.finish();
}
function lzwDecode(
  data: Uint8Array, earlyChange: boolean, cap: number,
): Uint8Array {
  const CLEAR = 256, EOD = 257;
  // Prefix-chain table in typed arrays: entry =
  // prefix entry + suffix byte; first/length cached
  // per entry. The number[][] table copied strings
  // per code and pushed into a number[] output.
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const entryLen = new Uint16Array(4096);
  let tableLen = 258;
  let codeBits = 9;
  let prevCode = -1;
  // Literal entries never change and entries >= 258
  // are rewritten before use (tableLen gates reads),
  // so CLEAR reset is O(1): a 256-entry reset loop
  // per CLEAR code was a work-charged-zero flood
  // (validator NO-GO build 20).
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    entryLen[i] = 1;
  }
  const reset = () => {
    tableLen = 258;
    codeBits = 9;
    prevCode = -1;
  };
  const out = byteSink(cap);
  const stack = new Uint8Array(4096);
  let bitPos = 0;
  const readCode = (): number | undefined => {
    if (bitPos + codeBits > data.length * 8) return undefined;
    let v = 0;
    for (let k = 0; k < codeBits; k++) {
      const at = bitPos + k;
      v = (v << 1) | ((data[at >> 3] >> (7 - (at & 7))) & 1);
    }
    bitPos += codeBits;
    return v;
  };
  for (;;) {
    const code = readCode();
    if (code === undefined || code === EOD) break;
    if (code === CLEAR) { reset(); continue; }
    let entryCode: number;
    let kwkwk = false;
    if (code < tableLen) entryCode = code;
    else if (prevCode >= 0 && code === tableLen) {
      entryCode = prevCode;
      kwkwk = true;
    } else throw new Error('PDF: corrupt LZWDecode stream');
    const entryFirst = first[entryCode];
    // Emit entry bytes by walking the prefix chain
    // backwards into the stack, then copy out.
    let sp = 0;
    for (let c = entryCode; c >= 0; c = prefix[c])
      stack[sp++] = suffix[c];
    for (let k = sp - 1; k >= 0; k--) out.push(stack[k]);
    if (kwkwk) out.push(entryFirst);
    if (prevCode >= 0 && tableLen < 4096) {
      prefix[tableLen] = prevCode;
      suffix[tableLen] = entryFirst;
      first[tableLen] = first[prevCode];
      entryLen[tableLen] = entryLen[prevCode] + 1;
      tableLen++;
      const limit = earlyChange
        ? (1 << codeBits) - 1 : 1 << codeBits;
      if (tableLen >= limit && codeBits < 12) codeBits++;
    }
    prevCode = code;
  }
  return out.finish();
}
const WIN_ANSI_HIGH: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…',
  0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š',
  0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’',
  0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
  0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ',
  0x9e: 'ž', 0x9f: 'Ÿ',
};
function winAnsiChar(b: number): string {
  if (b < 0x80 || b >= 0xa0) return String.fromCharCode(b);
  return WIN_ANSI_HIGH[b] ?? '';
}
const GLYPH_NAMES: Record<string, string> = {
  fi: 'fi', fl: 'fl', ffi: 'ffi', ffl: 'ffl', ff: 'ff',
  quoteleft: '‘', quoteright: '’', quotedblleft: '“',
  quotedblright: '”', endash: '–', emdash: '—', bullet: '•',
  ellipsis: '…', space: ' ', hyphen: '-', minus: '−',
  Euro: '€', sterling: '£', yen: '¥', cent: '¢',
  Lslash: 'Ł', lslash: 'ł', Oslash: 'Ø', oslash: 'ø',
  AE: 'Æ', ae: 'æ', OE: 'Œ', oe: 'œ', germandbls: 'ß',
  // Greek (Symbol-font Differences name glyphs this way;
  // validator NO-GO build 20: /alpha silently dropped).
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ',
  epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι',
  kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ',
  omicron: 'ο', pi: 'π', rho: 'ρ', sigma: 'σ', sigma1: 'ς',
  tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ',
  omega: 'ω', Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ',
  Epsilon: 'Ε', Zeta: 'Ζ', Eta: 'Η', Theta: 'Θ', Iota: 'Ι',
  Kappa: 'Κ', Lambda: 'Λ', Mu: 'Μ', Nu: 'Ν', Xi: 'Ξ',
  Omicron: 'Ο', Pi: 'Π', Rho: 'Ρ', Sigma: 'Σ', Tau: 'Τ',
  Upsilon: 'Υ', Phi: 'Φ', Chi: 'Χ', Psi: 'Ψ', Omega: 'Ω',
  theta1: 'ϑ', phi1: 'ϕ', omega1: 'ϖ', epsilon1: 'ϵ',
  // Math / symbol names.
  integral: '∫', summation: '∑', product: '∏', radical: '√',
  infinity: '∞', partialdiff: '∂', nabla: '∇', element: '∈',
  notelement: '∉', angle: '∠', perpendicular: '⊥',
  similar: '∼', congruent: '≅', approxequal: '≈',
  notequal: '≠', equivalence: '≡', lessequal: '≤',
  greaterequal: '≥', propersubset: '⊂', propersuperset: '⊃',
  notsubset: '⊄', subset: '⊆', superset: '⊇', union: '∪',
  intersection: '∩', logicaland: '∧', logicalor: '∨',
  logicalnot: '¬', exists: '∃', forall: '∀', emptyset: '∅',
  aleph: 'ℵ', arrowleft: '←', arrowright: '→',
  arrowup: '↑', arrowdown: '↓', arrowboth: '↔',
  carriagereturn: '↵', club: '♣', diamond: '♦', heart: '♥',
  spade: '♠', degree: '°', plusminus: '±', multiply: '×',
  divide: '÷', fraction: '⁄', currency: '¤', copyright: '©',
  registered: '®', trademark: '™', paragraph: '¶',
  section: '§', dagger: '†', daggerdbl: '‡',
  perthousand: '‰', guilsinglleft: '‹', guilsinglright: '›',
  guillemotleft: '«', guillemotright: '»',
  quotedblbase: '„', quotesinglbase: '‚', quotesingle: "'",
  quotedbl: '"', grave: '`', acute: '´', circumflex: 'ˆ',
  tilde: '˜', macron: '¯', breve: '˘', dotaccent: '˙',
  dieresis: '¨', ring: '˚', cedilla: '¸', ogonek: '˛',
  caron: 'ˇ', hungarumlaut: '˝', exclam: '!', question: '?',
  period: '.', comma: ',', colon: ':', semicolon: ';',
  slash: '/', backslash: '\\', bar: '|', parenleft: '(',
  parenright: ')', bracketleft: '[', bracketright: ']',
  braceleft: '{', braceright: '}', less: '<', greater: '>',
  equal: '=', plus: '+', asterisk: '*', ampersand: '&',
  percent: '%', dollar: '$', numbersign: '#', at: '@',
  underscore: '_', exclamdown: '¡', questiondown: '¿',
  ordfeminine: 'ª', ordmasculine: 'º', brokenbar: '¦',
  logicalnot2: '¬', softhyphen: '\u00ad', nbspace: '\u00a0',
  zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  Eth: 'Ð', eth: 'ð', Thorn: 'Þ', thorn: 'þ',
  Sarrow: '→', dotlessi: 'ı', Idotaccent: 'İ',
};
/** Glyph name -> text, or null when the name is unknown: an
 * unknown Differences name is an undecodable glyph (counted,
 * noted), never a silent drop (validator NO-GO build 20).
 * The raw form still carries #xx escapes; an indirect
 * glyph name arrives already decoded from
 * resolveNameValue and must not be decoded twice (a name
 * for 'a#41' would become 'aA'). */
function glyphNameChar(rawName: string): string | null {
  return glyphNameDecoded(decodePdfName(rawName));
}
function glyphNameDecoded(decodedName: string): string | null {
  const name = decodedName.replace(/\..*$/, '');
  const uni = /^uni([0-9A-Fa-f]{4})$/.exec(name) ??
    /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (uni) {
    const code = parseInt(uni[1], 16);
    return code > 0x10ffff ? null : String.fromCodePoint(code);
  }
  if (name.length === 1) return name;
  if (GLYPH_NAMES[name]) return GLYPH_NAMES[name];
  // Underscore-joined ligature components (f_f_i).
  if (name.includes('_')) {
    const parts = name.split('_').map(glyphNameDecoded);
    return parts.every(p => p !== null) ? parts.join('') : null;
  }
  // Accented letters compose: Aacute, ecircumflex, ntilde…
  const accent = /^(.)(acute|grave|circumflex|tilde|dieresis|ring|cedilla|ogonek|caron|breve|macron|dotaccent|hungarumlaut)$/
    .exec(name);
  if (accent) {
    const marks: Record<string, string> = {
      acute: '\u0301', grave: '\u0300', circumflex: '\u0302',
      tilde: '\u0303', dieresis: '\u0308', ring: '\u030a',
      cedilla: '\u0327', ogonek: '\u0328', caron: '\u030c',
      breve: '\u0306', macron: '\u0304', dotaccent: '\u0307',
      hungarumlaut: '\u030b'};
    return (accent[1] + marks[accent[2]]).normalize('NFC');
  }
  return null;
}

interface PdfFont {
  toUnicode?: Map<number, string>;
  codeBytes: number;
  /** Differences value null = glyph name we cannot map:
   * undecodable, counted — never silently dropped. */
  differences?: Map<number, string | null>;
  isCid: boolean;
  /** Symbol/ZapfDingbats built-in encoding is not WinAnsi:
   * byte 0x61 is α, not 'a'. Without ToUnicode/Differences
   * those glyphs are undecodable, not Latin mojibake. */
  symbolLike: boolean;
  /** Named encoding (/MacRomanEncoding, /StandardEncoding…):
   * high bytes are not WinAnsi positions. ASCII still decodes;
   * high bytes without a Differences entry are undecodable
   * rather than wrong-accent mojibake. */
  encodingName?: string;
  /** Lazily built per-byte decode table for simple
   * fonts (text or null=undecodable per byte). */
  byteTable?: (string | null)[];
}
/** Parse a ToUnicode CMap in one linear pass.
 *
 * The old regexes (beginbfchar([\s\S]*?)endbfchar and
 * friends) rescanned to end-of-stream per unclosed
 * section header — a CMap flood of 'beginbfchar' with no
 * 'endbfchar' was quadratic — and only allowed plain
 * whitespace between tokens, so comment gaps between
 * bfchar pairs, bfrange triples spanning lines, and
 * destination arrays with comment gaps silently dropped
 * mappings. Here tokens are scanned once, separator
 * gaps (explicit PDF whitespace incl. NUL/FF, and
 * comments) may sit between any tokens (and inside hex
 * strings), sections apply in file order (a later bfchar
 * overrides an earlier bfrange for the same code), the
 * codespacerange declares the code width (a 2-byte
 * codespace mapping only low codes is still 2-byte), and
 * total assignments are budgeted so re-expanding ranges
 * over already-mapped codes cannot multiply the work. */
function parseToUnicode(
  text: string,
): {map: Map<number, string>; codeBytes: number} {
  const map = new Map<number, string>();
  let assignments = 0;
  let codespaceBytes = 0;
  let maxCode = 0;
  // ToUnicode destinations are UTF-16BE code units (a FEFF BOM
  // is permitted but rare); decode pairs, not WinAnsi bytes.
  const dstOfBytes = (b: Uint8Array): string => {
    const start = b.length >= 2 && b[0] === 0xfe && b[1] === 0xff
      ? 2 : 0;
    let out = '';
    for (let i = start; i + 1 < b.length; i += 2)
      out += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return out || decodePdfString(b);
  };
  type Operand =
    | {kind: 'hex'; hex: string}
    | {kind: 'string'; bytes: Uint8Array}
    | {kind: 'array'; items: Operand[]};
  const dstOf = (op: Operand): string | undefined => {
    if (op.kind === 'hex')
      return op.hex.length <= 128
        ? dstOfBytes(hexBytes(op.hex)) : undefined;
    if (op.kind === 'string')
      return op.bytes.length <= 64
        ? dstOfBytes(op.bytes) : undefined;
    return undefined;
  };
  const codeOf = (op: Operand): number | undefined =>
    op.kind === 'hex' && op.hex.length >= 1 &&
        op.hex.length <= 8
      ? parseInt(op.hex, 16) : undefined;
  const assign = (code: number, dst: string): boolean => {
    if (++assignments > MAX_CMAP_ASSIGNMENTS) return false;
    if (map.size < MAX_CMAP_ENTRIES || map.has(code))
      map.set(code, dst);
    if (code > maxCode) maxCode = code;
    return true;
  };
  let i = 0;
  // Next token: hex string, literal string, '[', ']',
  // name/keyword/number word, or undefined at EOF.
  // Hex digits are collected with a cap (an overlong hex
  // token is consumed but marked by its length, never
  // materialized whole); comments/whitespace inside the
  // angle brackets are gaps.
  const nextToken = (): Operand | string | undefined => {
    i = skipPdfGap(text, i);
    if (i >= text.length) return undefined;
    const c = text[i];
    if (c === '<' && text[i + 1] !== '<') {
      i++;
      let hex = '';
      let digits = 0;
      while (i < text.length && text[i] !== '>') {
        if (text[i] === '%') { i = skipPdfComment(text, i); continue; }
        if (/[0-9A-Fa-f]/.test(text[i])) {
          digits++;
          if (hex.length < 256) hex += text[i];
        }
        i++;
      }
      i++; // past '>' (or EOF)
      return {kind: 'hex', hex: digits > 256 ? 'x'.repeat(257) : hex};
    }
    if (c === '(') {
      const end = skipLiteralString(text, i);
      const bytes = end - i <= 512
        ? literalBytes(text.slice(i, end)) : new Uint8Array(65);
      i = end;
      return {kind: 'string', bytes};
    }
    if (c === '[' || c === ']') { i++; return c; }
    if (c === '<' && text[i + 1] === '<') { i += 2; return '<<'; }
    const end = scanTokenEnd(text, i);
    if (end === i) { i++; return c; }
    const word = text.slice(i, end);
    i = end;
    return word;
  };
  let section: 'none' | 'codespace' | 'bfchar' | 'bfrange' =
    'none';
  let operands: Operand[] = [];
  const flushOperands = (): boolean => {
    // Apply complete operand groups for the section;
    // returns false when the assignment budget is spent.
    const groupSize = section === 'bfrange' ? 3 : 2;
    while (operands.length >= groupSize) {
      const group = operands.splice(0, groupSize);
      if (section === 'codespace') {
        for (const op of group)
          if (op.kind === 'hex' && op.hex.length <= 8)
            codespaceBytes = Math.max(codespaceBytes,
              Math.ceil(op.hex.length / 2));
        continue;
      }
      const lo = codeOf(group[0]);
      if (lo === undefined) continue;
      if (section === 'bfchar') {
        const dst = dstOf(group[1]);
        if (dst !== undefined && !assign(lo, dst)) return false;
        continue;
      }
      // bfrange: lo hi dst | [dst ...]
      const hiRaw = codeOf(group[1]);
      if (hiRaw === undefined || hiRaw < lo) continue;
      const hi = Math.min(hiRaw, lo + 65535);
      const dstOp = group[2];
      if (dstOp.kind === 'array') {
        for (let k = 0; k < dstOp.items.length &&
            lo + k <= hi; k++) {
          const dst = dstOf(dstOp.items[k]);
          if (dst !== undefined && !assign(lo + k, dst))
            return false;
        }
      } else {
        const base = dstOf(dstOp);
        if (base === undefined) continue;
        // Increment the destination as UTF-16 code units
        // with carry, so an astral destination (surrogate
        // pair) increments to the next code point instead
        // of corrupting the pair.
        const units: number[] = [];
        for (let k = 0; k < base.length; k++)
          units.push(base.charCodeAt(k));
        for (let code = lo; code <= hi; code++) {
          const next = [...units];
          let carry = code - lo;
          for (let k = next.length - 1; k >= 0 && carry; k--) {
            const sum = next[k] + carry;
            next[k] = sum & 0xffff;
            carry = sum >> 16;
          }
          if (carry) break; // past the last code unit
          if (!assign(code, String.fromCharCode(...next)))
            return false;
        }
      }
    }
    return true;
  };
  for (;;) {
    const tok = nextToken();
    if (tok === undefined) break;
    if (typeof tok === 'string') {
      if (tok === '[') {
        const items: Operand[] = [];
        for (;;) {
          const inner = nextToken();
          if (inner === undefined || inner === ']') break;
          if (typeof inner !== 'string' &&
              items.length < MAX_CMAP_ENTRIES)
            items.push(inner);
        }
        if (section !== 'none') {
          operands.push({kind: 'array', items});
          if (!flushOperands()) break;
        }
        continue;
      }
      if (tok === 'begincodespacerange' ||
          tok === 'beginbfchar' || tok === 'beginbfrange') {
        section = tok === 'begincodespacerange' ? 'codespace'
          : tok === 'beginbfchar' ? 'bfchar' : 'bfrange';
        operands = [];
      } else if (tok === 'endcodespacerange' ||
          tok === 'endbfchar' || tok === 'endbfrange') {
        section = 'none';
        operands = [];
      }
      continue;
    }
    if (section === 'none') continue;
    operands.push(tok);
    if (!flushOperands()) break;
  }
  const neededBytes = maxCode > 0xffff ? 4
    : maxCode > 0xff ? 2 : 1;
  return {map, codeBytes: Math.max(codespaceBytes, neededBytes)};
}
/** One parsed /Encoding dict: its /BaseEncoding name
 * (when present) and its /Differences map. Shared by
 * every font naming the same encoding object; the map
 * is read-only once parsed (decodeTextBytes only
 * reads it). */
interface PdfEncoding {
  baseEncoding?: string;
  differences?: Map<number, string | null>;
}
/** Parse a /Differences array text (leading separator
 * gap tolerated, for an indirect array object body).
 * Streamed with an entry cap, never materialized
 * whole: arrayEntries on a Differences flood builds
 * a string and a map slot per junk entry. Only byte
 * codes 0-255 can ever be shown, so names past them
 * are counted and skipped without glyph mapping; a
 * reset back into range within the cap still
 * applies. Oversize glyph names are undecodable,
 * not regex fodder. A glyph name may be indirect
 * ([97 9 0 R /beta] where 9 is /alpha): the reference
 * occupies that code exactly as a direct name does —
 * code advances past it whether it resolves or not
 * (dangling/string/cyclic targets are undecodable
 * glyphs at their code, never a shift of every later
 * name onto the wrong byte). A code reset may be
 * indirect too ([97 /alpha 9 0 R /beta] where 9 is
 * the integer 99, or a chain to it): that reference
 * resets the code for the following name instead of
 * occupying one — reading it as an undecodable glyph
 * shifted every later name onto the wrong byte. The
 * reset is resolved even past code 255, since it may
 * bring the code back into range. Resolved names and
 * resets cache by object revision, so a flood of
 * references to one name/int object stays linear. */
function parseDifferences(
  doc: PdfDoc, arr: string,
): Map<number, string | null> | undefined {
  let i = skipPdfGap(arr, 0);
  if (arr[i] !== '[') return undefined;
  const differences = new Map<number, string | null>();
  let code = 0;
  i++;
  for (let entries = 0;
      entries < MAX_DIFFERENCES_ENTRIES; entries++) {
    i = skipPdfGap(arr, i);
    if (i >= arr.length || arr[i] === ']') break;
    if (arr[i] === '/') {
      const end = scanTokenEnd(arr, i + 1);
      if (code >= 0 && code <= 255)
        differences.set(code, end - i - 1 <= 64
          ? glyphNameChar(arr.slice(i + 1, end)) : null);
      code++;
      i = end;
      continue;
    }
    const ref = isPdfDigit(arr[i])
      ? parseRefAt(arr, i) : undefined;
    if (ref) {
      const refText = ref.num + ' ' + ref.gen + ' R';
      const reset = resolveIntValue(doc, refText);
      if (reset !== undefined) {
        code = reset;
      } else {
        if (code >= 0 && code <= 255) {
          const name = resolveNameValue(doc, refText);
          differences.set(code,
            name !== undefined && name.length <= 64
              ? glyphNameDecoded(name) : null);
        }
        code++;
      }
      i = ref.end;
      continue;
    }
    if (isPdfDigit(arr[i]) ||
        ((arr[i] === '+' || arr[i] === '-') &&
         isPdfDigit(arr[i + 1]))) {
      let end = i;
      if (arr[end] === '+' || arr[end] === '-') end++;
      const digitsStart = end;
      while (isPdfDigit(arr[end])) end++;
      code = end - digitsStart <= 6
        ? Number(arr.slice(i, end))
        : arr[i] === '-' ? -Infinity : Infinity;
      i = end;
      continue;
    }
    if (arr.startsWith('<<', i) || arr[i] === '[' ||
        arr[i] === '(' || arr[i] === '<') {
      const unit = balancedText(arr, i);
      if (!unit) break;
      i += unit.length;
      continue;
    }
    const end = scanTokenEnd(arr, i);
    if (end === i) break;
    i = end;
  }
  return differences;
}
/** Parse one /Encoding dict text. A /Differences array
 * named indirectly is followed and cached by that
 * object's revision, so encodings sharing one array
 * object parse it once. */
function parseEncoding(
  doc: PdfDoc, encoding: string,
): PdfEncoding {
  const parsed: PdfEncoding = {
    // /BaseEncoding may name its encoding indirectly
    // (/BaseEncoding 9 0 R where 9 is /WinAnsiEncoding).
    baseEncoding: resolveNameValue(
      doc, dictValueText(encoding, 'BaseEncoding'))};
  const arr = dictValueText(encoding, 'Differences');
  if (arr?.startsWith('['))
    parsed.differences = parseDifferences(doc, arr);
  else if (arr !== undefined) {
    // Follow a reference chain to the array object
    // itself (9 0 obj 10 0 R, 10 holding the array),
    // cycle-safe; the array object's revision is the
    // cache key.
    let ref = refValueNum(arr);
    let target = ref !== undefined
      ? doc.objects.get(ref) : undefined;
    const seen = new Set<number>();
    while (ref !== undefined && target && !seen.has(ref)) {
      seen.add(ref);
      const next = refValueNum(target.dict);
      if (next === undefined) break;
      ref = next;
      target = doc.objects.get(ref);
    }
    if (target && ref !== undefined &&
        !(seen.has(ref) &&
          refValueNum(target.dict) !== undefined)) {
      const key = ref + ':' + target.pos;
      if (!doc.differencesCache.has(key))
        doc.differencesCache.set(key,
          parseDifferences(doc, target.dict));
      parsed.differences = doc.differencesCache.get(key);
    }
  }
  return parsed;
}
/** A font dict's /Encoding value, resolved: a name
 * (/WinAnsiEncoding…), an inline dict (a distinct
 * node, parsed for this font), or an indirect
 * reference — to an encoding dict, parsed once per
 * encoding object revision and shared by every font
 * naming it, however many distinct font dicts/pages
 * do, or to a bare name object (/Encoding 9 0 R
 * where 9 is /WinAnsiEncoding), which is the named
 * encoding with no Differences. A dangling reference
 * resolves to no encoding, as before. */
function loadEncoding(
  doc: PdfDoc, value: string | undefined,
): {encodingName?: string;
    differences?: Map<number, string | null>} {
  if (value === undefined) return {};
  if (value.startsWith('/'))
    return {encodingName: decodePdfName(value.slice(1))};
  if (value.startsWith('<<')) {
    const parsed = parseEncoding(doc, value);
    return {encodingName: parsed.baseEncoding,
      differences: parsed.differences};
  }
  const indirectName = resolveNameValue(doc, value);
  if (indirectName !== undefined)
    return {encodingName: indirectName};
  // Follow a reference chain to the encoding dict itself
  // (9 0 obj 10 0 R, 10 the dict), cycle-safe; the dict
  // object's revision is the cache key below.
  let ref = refValueNum(value);
  let target = ref !== undefined
    ? doc.objects.get(ref) : undefined;
  const seen = new Set<number>();
  while (ref !== undefined && target && !seen.has(ref)) {
    seen.add(ref);
    const next = refValueNum(target.dict);
    if (next === undefined) break;
    ref = next;
    target = doc.objects.get(ref);
  }
  if (!target || ref === undefined || seen.has(ref) &&
      refValueNum(target.dict) !== undefined) return {};
  const key = ref + ':' + target.pos;
  let parsed = doc.encodingCache.get(key);
  if (!parsed) {
    parsed = parseEncoding(doc, target.dict);
    doc.encodingCache.set(key, parsed);
  }
  return {encodingName: parsed.baseEncoding,
    differences: parsed.differences};
}
function loadFont(doc: PdfDoc, dict: string): PdfFont {
  // One entry scan for the whole font dict: the old
  // per-key dictName/dictRef/dictSection lookups each
  // re-scanned (and re-sliced) a flood-sized inline
  // /Encoding value. First entry per key wins, as
  // dictValueText had it.
  const entries = dictEntries(dict);
  const entryOf = (key: string) =>
    entries.find(([k]) => k === key)?.[1];
  // /Subtype and /BaseFont may be indirect name objects
  // (/Subtype 9 0 R where 9 is /Type0), not only direct
  // names — an unresolved /Type0 read as a simple font
  // and an unresolved /Symbol BaseFont as WinAnsi.
  const nameOf = (key: string) =>
    resolveNameValue(doc, entryOf(key));
  const subtype = nameOf('Subtype') ?? '';
  const isCid = subtype === 'Type0' || subtype === 'CIDFontType0' ||
    subtype === 'CIDFontType2';
  let toUnicode: Map<number, string> | undefined;
  let cmapCodeBytes = 0;
  const tuValue = entryOf('ToUnicode');
  const tuRef = tuValue !== undefined
    ? refValueNum(tuValue) : undefined;
  if (tuRef !== undefined) {
    const obj = doc.objects.get(tuRef);
    if (obj?.stream) {
      // Parsed once per ToUnicode object revision, however
      // many pages/fonts name it.
      const cached = doc.cmaps.get(tuRef);
      if (cached && cached.pos === obj.pos) {
        toUnicode = cached.map;
        cmapCodeBytes = cached.codeBytes;
      } else {
        try {
          const cmapBytes = decodeStream(doc, obj);
          if (cmapBytes.length > doc.parseBytesLeft)
            throw new Error('PDF: ToUnicode stream too large');
          doc.parseBytesLeft -= cmapBytes.length;
          const parsed = parseToUnicode(latin1(cmapBytes));
          toUnicode = parsed.map;
          cmapCodeBytes = parsed.codeBytes;
          doc.cmaps.set(tuRef, {pos: obj.pos,
            map: parsed.map, codeBytes: parsed.codeBytes});
        } catch { toUnicode = undefined; }
      }
      if (toUnicode && !toUnicode.size) toUnicode = undefined;
    }
  }
  const {encodingName, differences} =
    loadEncoding(doc, entryOf('Encoding'));
  // BaseFont may carry a subset prefix (ABCDEF+Symbol).
  const baseFont = (nameOf('BaseFont') ?? '')
    .replace(/^[A-Z]{6}\+/, '');
  const symbolLike = /^(Symbol|ZapfDingbats)/i.test(baseFont) ||
    encodingName === 'SymbolEncoding' ||
    encodingName === 'ZapfDingbatsEncoding';
  // Code width: the CMap's codespacerange declares it
  // (parseToUnicode also floors it at the width the
  // largest mapped code needs); CID without a map is
  // still 2-byte. Mixed-width codespaces decode at the
  // widest width — variable-length codes are not
  // supported and their short codes count undecodable
  // rather than guessing a split.
  return {toUnicode, differences, isCid, symbolLike,
    encodingName,
    codeBytes: Math.max(isCid ? 2 : 1, cmapCodeBytes)};
}
/** Control / private-use / replacement characters in decoded
 * text are mojibake evidence, not content (validator NO-GO
 * build 20): drop and count them as undecodable glyphs. */
function cleanDecoded(
  text: string,
): {text: string; undecodable: number} {
  if (!/[\u0000-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/
      .test(text))
    return {text, undecodable: 0};
  const parts: string[] = [];
  let undecodable = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a || code === 0x0d)
      parts.push(' ');
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f) ||
        (code >= 0xe000 && code <= 0xf8ff) || code === 0xfffd)
      undecodable++;
    else parts.push(ch);
  }
  return {text: parts.join(''), undecodable};
}
function decodeTextBytes(
  font: PdfFont | undefined, bytes: Uint8Array,
): {text: string; undecodable: number} {
  const parts: string[] = [];
  let undecodable = 0;
  if (!font) {
    // Unresolved font (Tf named a font the resources do
    // not define, or text shown before any Tf): the
    // bytes' encoding is unknown. WinAnsi-guessing them
    // stored mojibake an augmentation would anchor to
    // (validator NO-GO build 20) — count undecodable.
    return {text: '', undecodable: bytes.length};
  }
  if (font.toUnicode) {
    const w = font.codeBytes;
    for (let i = 0; i < bytes.length; i += w) {
      if (i + w > bytes.length) { undecodable++; break; }
      let code = 0;
      for (let k = 0; k < w; k++) code = code * 256 + bytes[i + k];
      const mapped = font.toUnicode.get(code);
      if (mapped !== undefined) {
        const cleaned = cleanDecoded(mapped);
        parts.push(cleaned.text);
        undecodable += cleaned.undecodable;
      } else if (code === 0x20 || code === 0x0020) parts.push(' ');
      else undecodable++;
    }
    return {text: parts.join(''), undecodable};
  }
  if (font.isCid) {
    // Glyph IDs are not Unicode. Dropping (and counting)
    // beats printing mojibake that an augmentation
    // would anchor to.
    return {text: '', undecodable: Math.ceil(bytes.length / 2)};
  }
  // Simple font: per-byte table built once per font —
  // differences/symbol/encoding/WinAnsi logic per byte
  // per shown string was token-flood fuel.
  let table = font.byteTable;
  if (!table) {
    table = new Array<string | null>(256);
    for (let b = 0; b < 256; b++) {
      if (font.differences?.has(b)) {
        const mapped = font.differences.get(b);
        if (mapped == null) { table[b] = null; continue; }
        const cleaned = cleanDecoded(mapped);
        // Undecodable chars inside a Differences mapping
        // count once per use in the old code; the table
        // stores cleaned text and the count is folded
        // into null only when nothing remains. Mappings
        // with both text and bad chars are vanishingly
        // rare; text wins, count approximated.
        table[b] = cleaned.text || null;
        continue;
      }
      if (b === 0x09 || b === 0x0a || b === 0x0d || b === 0x20) {
        table[b] = ' ';
        continue;
      }
      // Control bytes and undefined WinAnsi slots are
      // not text.
      if (b < 0x20 || b === 0x7f || !winAnsiChar(b) ||
          font.symbolLike ||
          (b >= 0x80 && font.encodingName &&
            font.encodingName !== 'WinAnsiEncoding')) {
        table[b] = null;
        continue;
      }
      table[b] = winAnsiChar(b);
    }
    font.byteTable = table;
  }
  for (let i = 0; i < bytes.length; i++) {
    const mapped = table[bytes[i]];
    if (mapped === null) undecodable++;
    else parts.push(mapped);
  }
  return {text: parts.join(''), undecodable};
}

/* ---------------- pages + content ---------------- */

interface PdfPage {
  objNum: number;
  dict: string;
  resources?: string;
  /** Identity token for the resources dict this page
   * resolved to: pages inheriting one dict — or each
   * naming the same indirect resources object — share
   * the token, so pageFonts parses its inline fonts
   * once (see PdfDoc.pageFontCache). */
  resourcesToken?: object;
}
function collectPages(doc: PdfDoc): PdfPage[] {
  const rootRef = trailerRef(doc, 'Root');
  const catalog = rootRef !== undefined
    ? doc.objects.get(rootRef) : undefined;
  const pages: PdfPage[] = [];
  const visited = new Set<number>();
  // Resources identity (inline-font cache): an inline
  // dict is one node, shared by the pages inheriting it;
  // an indirect reference is the same dict for every
  // page naming it, so its token is keyed by the target
  // object revision (num + pos, as fonts/CMaps are),
  // never by the dict text — hashing a huge resources
  // string per page is the quadratic the cache exists
  // to remove. Minting a fresh token per page that
  // names one shared indirect resources object (the
  // usual producer layout) re-parsed its inline fonts
  // on every page.
  const resourceTokens = new Map<string, object>();
  const resourcesOf = (
    dict: string,
  ): {text: string; token: object} | undefined => {
    const value = dictValueText(dict, 'Resources');
    if (value === undefined) return undefined;
    if (value.startsWith('<<'))
      return {text: value, token: {}};
    const ref = refValueNum(value);
    const target = ref !== undefined
      ? doc.objects.get(ref) : undefined;
    if (!target) return undefined;
    const key = ref + ':' + target.pos;
    let token = resourceTokens.get(key);
    if (!token) {
      token = {};
      resourceTokens.set(key, token);
    }
    return {text: target.dict, token};
  };
  const walk = (
    num: number,
    inherited: {text: string; token: object} | undefined,
    depth: number,
  ) => {
    if (depth > MAX_PAGE_TREE_DEPTH)
      throw new Error(
        'PDF: page tree nested too deeply ' +
        `(cap ${MAX_PAGE_TREE_DEPTH})`);
    if (visited.has(num) || pages.length > MAX_PDF_PAGES) return;
    visited.add(num);
    const obj = doc.objects.get(num);
    if (!obj) return;
    const resources = resourcesOf(obj.dict) ?? inherited;
    const type = dictNameResolved(doc, obj.dict, 'Type');
    const kids = dictRefs(doc, obj.dict, 'Kids');
    if (type === 'Page' ||
        (!kids.length &&
         dictValueText(obj.dict, 'Contents') !== undefined)) {
      pages.push({objNum: num, dict: obj.dict,
        resources: resources?.text,
        resourcesToken: resources?.token});
      return;
    }
    for (const kid of kids) walk(kid, resources, depth + 1);
  };
  const pagesRef = catalog && dictRef(catalog.dict, 'Pages');
  if (pagesRef !== undefined) walk(pagesRef, undefined, 0);
  else if (catalog) {
    // Inline /Pages dict in the catalog.
    const section = dictSection(doc, catalog.dict, 'Pages');
    if (section) {
      const inherited = resourcesOf(section);
      for (const kid of dictRefs(doc, section, 'Kids'))
        walk(kid, inherited, 1);
    }
  }
  if (!pages.length) {
    // No usable catalog tree (damaged file): fall back to
    // every /Type /Page object in object-number order.
    // resourcesOf gives a shared indirect resources
    // object one token here too, by revision identity.
    for (const obj of [...doc.objects.values()]
        .sort((a, b) => a.num - b.num))
      if (dictNameResolved(doc, obj.dict, 'Type') === 'Page') {
        const resources = resourcesOf(obj.dict);
        pages.push({objNum: obj.num, dict: obj.dict,
          resources: resources?.text,
          resourcesToken: resources?.token});
      }
  }
  if (!pages.length)
    throw new Error('PDF: no pages found');
  if (pages.length > MAX_PDF_PAGES)
    throw new Error(`PDF: too many pages (cap ${MAX_PDF_PAGES})`);
  return pages;
}
function pageFonts(
  doc: PdfDoc, page: PdfPage,
): Map<string, PdfFont> {
  // Inline font dicts have no object number to cache
  // under; the resources identity token is the cache
  // key, so pages sharing one resources dict parse its
  // inline fonts (Differences included) exactly once.
  if (page.resourcesToken) {
    const cached = doc.pageFontCache.get(page.resourcesToken);
    if (cached) return cached;
  }
  if (!page.resources) {
    const fonts = new Map<string, PdfFont>();
    if (page.resourcesToken)
      doc.pageFontCache.set(page.resourcesToken, fonts);
    return fonts;
  }
  // The /Font dict is the next shared node down: pages
  // with distinct resources dicts (inline per page, or
  // a distinct indirect resources object per page) may
  // still name one shared indirect /Font dict, whose
  // inline fonts must parse once — by that object's
  // revision identity, never by its text. An inline
  // /Font dict is a distinct node per resources dict
  // and parses under the resources token above; its
  // fonts' shared /Encoding objects still cache in
  // loadEncoding.
  const fontValue = dictValueText(page.resources, 'Font');
  let fontDict: string | undefined;
  let fontDictKey: string | undefined;
  if (fontValue?.startsWith('<<')) fontDict = fontValue;
  else if (fontValue !== undefined) {
    const ref = refValueNum(fontValue);
    const target = ref !== undefined
      ? doc.objects.get(ref) : undefined;
    if (target) {
      fontDict = target.dict;
      fontDictKey = ref + ':' + target.pos;
      const cached = doc.fontDictCache.get(fontDictKey);
      if (cached) {
        if (page.resourcesToken)
          doc.pageFontCache.set(page.resourcesToken, cached);
        return cached;
      }
    }
  }
  const fonts = new Map<string, PdfFont>();
  if (!fontDict) {
    if (page.resourcesToken)
      doc.pageFontCache.set(page.resourcesToken, fonts);
    return fonts;
  }
  for (const [name, value] of dictEntries(fontDict)) {
    if (value.startsWith('<<')) {
      fonts.set(name, loadFont(doc, value));
      continue;
    }
    const ref = refValueNum(value);
    const obj = ref !== undefined
      ? doc.objects.get(ref) : undefined;
    if (obj) {
      const key = ref + ':' + obj.pos;
      let font = doc.fonts.get(key);
      if (!font) {
        font = loadFont(doc, obj.dict);
        doc.fonts.set(key, font);
      }
      fonts.set(name, font);
    }
  }
  // Cache only a completed parse: a loadFont throw
  // (nested-too-deep dict) must fail the next page
  // naming this dict the same way, not hand it a
  // half-filled map.
  if (page.resourcesToken)
    doc.pageFontCache.set(page.resourcesToken, fonts);
  if (fontDictKey)
    doc.fontDictCache.set(fontDictKey, fonts);
  return fonts;
}

interface PageText {
  paragraphs: string[];
  undecodable: number;
  images: number;
}
/** Content-stream text extraction. Lines break on Td/T-star/Tm moves;
 * a vertical move well past the font size is a paragraph break.
 * TJ kern gaps past the threshold are word spaces. */
function extractPageText(
  doc: PdfDoc, page: PdfPage,
): PageText {
  const fonts = pageFonts(doc, page);
  const contentRefs = dictRefs(doc, page.dict, 'Contents');
  const chunks: Uint8Array[] = [];
  for (const ref of contentRefs) {
    const obj = doc.objects.get(ref);
    if (obj?.stream) {
      const chunk = decodeStream(doc, obj);
      if (chunk.length > doc.parseBytesLeft)
        throw new Error(
          'PDF: content streams too large to parse ' +
          `(cap ${MAX_PDF_PARSE_BYTES / 1048576} MB total)`);
      doc.parseBytesLeft -= chunk.length;
      chunks.push(chunk);
    }
  }
  // A page naming contents that do not resolve is a dropped
  // page (counted + noted at import), not a blank page.
  if (contentRefs.length && !chunks.length)
    throw new Error('PDF: page contents missing');
  const lines: {text: string; paraBefore: boolean}[] = [];
  // Line parts + tracked last char: line.endsWith(' ')
  // per TJ kern item flattened the growing rope each
  // time — quadratic, 30s from a 3KB file of kern TJ
  // (validator NO-GO build 20).
  let lineParts: string[] = [];
  let lineChars = 0;
  let lineLastChar = '';
  let paraBefore = true;
  let font: PdfFont | undefined;
  let fontSize = 12;
  let undecodable = 0;
  let images = 0;
  let lastTmX = 0;
  let lastTmY = 0;
  const flushLine = (paragraph: boolean) => {
    const text = lineParts.join('')
      .replace(/\s+/g, ' ').trim();
    if (text) lines.push({text, paraBefore});
    lineParts = [];
    lineChars = 0;
    lineLastChar = '';
    paraBefore = paragraph;
  };
  const pushLine = (text: string) => {
    if (!text) return;
    // Coalesce small parts: millions of 1-char parts
    // make the flush join the flood.
    const last = lineParts.length - 1;
    if (last >= 0 && lineParts[last].length < 4096)
      lineParts[last] += text;
    else lineParts.push(text);
    lineChars += text.length;
    lineLastChar = text[text.length - 1];
  };
  let pageTextChars = 0;
  const show = (bytes: Uint8Array) => {
    // Shown-text budgets before decoding: a single
    // 60MiB literal string must drop its page by
    // name, not decode for 29s then sink the book;
    // a page alone past the passage cap drops too
    // instead of rejecting the whole book.
    pageTextChars += bytes.length;
    if (pageTextChars > MAX_PASSAGE_CHARS)
      throw new Error(
        'PDF: page text too large ' +
        `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
    if (bytes.length > doc.textCharsLeft)
      throw new Error(
        'PDF: book text too large ' +
        `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
    doc.textCharsLeft -= bytes.length;
    const decoded = decodeTextBytes(font, bytes);
    undecodable += decoded.undecodable;
    pushLine(decoded.text);
  };
  for (const chunk of chunks) {
    const s = latin1(chunk);
    const operands: (string | number | Uint8Array |
      (string | number | Uint8Array)[])[] = [];
    let i = 0;
    // Depth-capped + iterative tails (validator NO-GO build
    // 20): nested arrays recurse, so depth is capped with a
    // named error; comments/dicts/stray closers loop instead
    // of recursing once per token. Separators are explicit
    // PDF whitespace (NUL/FF included, VT/NBSP are token
    // characters) and comments, terminated by CR, LF, or
    // CRLF: a CR-terminated comment used to swallow the
    // rest of the stream hunting for LF, and a NUL glued
    // itself into the neighbouring name/number/operator
    // ('/F1\0 12\0Tf', '(text)\0Tj' lost the page).
    const readToken = (depth = 0): string | number | Uint8Array |
        (string | number | Uint8Array)[] | undefined => {
      if (depth > MAX_CONTENT_DEPTH)
        throw new Error(
          'PDF: content stream nested too deeply ' +
          `(cap ${MAX_CONTENT_DEPTH})`);
      for (;;) {
      i = skipPdfGap(s, i);
      if (i >= s.length) return undefined;
      const c = s[i];
      if (c === '(') {
        const j = skipLiteralString(s, i);
        // Oversize string token: reject before decoding
        // (shown-text budget; escapes at most double
        // the raw length). Page drops by name.
        if (j - i > 2 * doc.textCharsLeft + 4096)
          throw new Error(
            'PDF: book text too large ' +
            `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
        const bytes = literalBytesRange(s, i, j,
          doc.textCharsLeft + 1024);
        i = j;
        return bytes;
      }
      if (c === '<' && s[i + 1] !== '<') {
        const end = s.indexOf('>', i);
        if (end < 0) { i = s.length; return new Uint8Array(); }
        if (end - i > 2 * doc.textCharsLeft + 4096)
          throw new Error(
            'PDF: book text too large ' +
            `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
        const bytes = hexBytesRange(s, i + 1, end,
          doc.textCharsLeft + 1024);
        i = end + 1;
        return bytes;
      }
      if (c === '[') {
        i++;
        const arr: (string | number | Uint8Array)[] = [];
        for (;;) {
          // Gap first, so a comment before ']' ('[(a) %c\r]')
          // cannot make readToken consume the closer and
          // swallow the operator into the array.
          i = skipPdfGap(s, i);
          if (i >= s.length || s[i] === ']') { i++; break; }
          const tok = readToken(depth + 1);
          if (tok !== undefined && !Array.isArray(tok)) arr.push(tok);
          if (arr.length > 100000)
            throw new Error('PDF: content array too large');
        }
        return arr;
      }
      if (c === ']' || c === '>') { i++; continue; }
      if (c === '<' && s[i + 1] === '<') {
        // Inline dict (marked content): skip balanced, with
        // strings/comments/hex strings as units — a '>>'
        // inside a comment or string value must not close
        // it early and leak the rest as operators.
        let unit: string | undefined;
        try { unit = balancedText(s, i); }
        catch {
          throw new Error(
            'PDF: content stream nested too deeply ' +
            `(cap ${MAX_CONTENT_DEPTH})`);
        }
        i = unit ? i + unit.length : s.length;
        continue;
      }
      if (c === '/') {
        const nameEnd = scanTokenEnd(s, i + 1);
        const name = s.slice(i + 1, nameEnd);
        i = nameEnd;
        return '/' + decodePdfName(name);
      }
      const wordEnd = scanTokenEnd(s, i);
      const word = s.slice(i, wordEnd);
      i += Math.max(word.length, 1);
      // PDF numbers may carry a sign ('+12 Tf' is a size,
      // not an operator that clears the font operand).
      // Fast reject alphabetic operators before
      // Number/regex: operator-token floods paid both
      // per token.
      const first = word.charCodeAt(0);
      if ((first >= 0x30 && first <= 0x39) ||
          first === 0x2b || first === 0x2d || first === 0x2e) {
        const num = Number(word);
        if (Number.isFinite(num) &&
            /^[+-]?(\d+\.?\d*|\.\d+)$/.test(word))
          return num;
      }
      return word;
      }
    };
    for (;;) {
      const tok = readToken();
      if (tok === undefined) break;
      if (typeof tok !== 'string' || tok.startsWith('/')) {
        operands.push(tok);
        if (operands.length > 64)
          operands.splice(0, operands.length - 32);
        continue;
      }
      const op = tok;
      // Numeric operands only for ops that read them:
      // filtering per operator token allocated an
      // array per token in operator floods.
      const nums = op === 'Tf' || op === 'Td' ||
          op === 'TD' || op === 'Tm'
        ? operands.filter(
            (o): o is number => typeof o === 'number')
        : [];
      if (op === 'Tf') {
        const name = operands.find(
          (o): o is string => typeof o === 'string');
        font = name ? fonts.get(name.slice(1)) : undefined;
        fontSize = nums[nums.length - 1] || fontSize;
      } else if (op === 'Tj' || op === "'" || op === '"') {
        if (op !== 'Tj') flushLine(false);
        const str = operands.find(
          (o): o is Uint8Array => o instanceof Uint8Array);
        if (str) show(str);
      } else if (op === 'TJ') {
        const arr = operands.find(Array.isArray);
        if (arr) for (const item of arr) {
          if (item instanceof Uint8Array) show(item);
          else if (typeof item === 'number' && item <= -120 &&
              lineChars && lineLastChar !== ' ')
            pushLine(' ');
        }
      } else if (op === 'Td' || op === 'TD') {
        const [tx, ty] = nums.slice(-2);
        if (ty) flushLine(Math.abs(ty) > fontSize * 1.9);
        else if (tx && Math.abs(tx) > fontSize * 2 &&
            lineChars && lineLastChar !== ' ')
          pushLine(' ');
      } else if (op === 'T*') {
        flushLine(false);
      } else if (op === 'Tm') {
        const [x, y] = nums.slice(-2);
        if (x !== undefined && y !== undefined && lineChars) {
          const dy = Math.abs(y - lastTmY);
          if (dy > fontSize * 1.9) flushLine(true);
          else if (dy > fontSize * 0.5) flushLine(false);
          else if (x - lastTmX > fontSize * 2 &&
              lineLastChar !== ' ')
            pushLine(' ');
        }
        if (x !== undefined) lastTmX = x;
        if (y !== undefined) lastTmY = y;
      } else if (op === 'Do') {
        images++;
      } else if (op === 'ID') {
        // Inline image: raw bytes until EI are data, never
        // operators — a stray 'Tj' spelling in image bytes must
        // not mint text. EI is delimited by explicit PDF
        // whitespace (NUL/FF included) or ']'/EOF.
        images++;
        let ei = s.indexOf('EI', i);
        while (ei >= 0 &&
            !(isPdfWhitespace(s[ei - 1]) &&
              (ei + 2 >= s.length || isPdfWhitespace(s[ei + 2]) ||
                s[ei + 2] === ']')))
          ei = s.indexOf('EI', ei + 1);
        i = ei >= 0 ? ei + 2 : s.length;
      } else if (op === 'ET') {
        // Many producers wrap each line in BT/ET; a line break
        // here is safe because paragraph joining reflows lines.
        flushLine(false);
      }
      operands.length = 0;
    }
  }
  flushLine(true);
  // Join lines into paragraphs: hyphenated word breaks rejoin,
  // CJK lines join without a space, everything else with one.
  // Parts accumulate and join once: concatenating onto
  // the growing paragraph with $-anchored regex tests
  // forced rope flattening per line — quadratic, 20s
  // from an 11KB file of dense lines joining one
  // paragraph (validator NO-GO build 20). Join tests
  // read only the tracked last characters.
  const paragraphs: string[] = [];
  let parts: string[] = [];
  let lastChar = '';
  let prevChar = '';
  const flushParagraph = () => {
    if (parts.length) paragraphs.push(parts.join(''));
    parts = [];
    lastChar = '';
    prevChar = '';
  };
  const isCjk = (ch: string) => {
    const code = ch.charCodeAt(0);
    return (code >= 0x3400 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff);
  };
  for (const {text, paraBefore: para} of lines) {
    if (para || !parts.length) {
      flushParagraph();
      parts = [text];
    } else if (lastChar === '-' &&
        /[A-Za-z]/.test(prevChar) && /^[a-z]/.test(text)) {
      // Hyphenated break: drop the hyphen (last part
      // is one line; slicing it is linear in the line).
      const last = parts[parts.length - 1];
      parts[parts.length - 1] = last.slice(0, -1);
      parts.push(text);
    } else {
      const cjkJoin = isCjk(lastChar) && isCjk(text[0] ?? '');
      parts.push(cjkJoin ? text : ' ' + text);
    }
    if (text.length >= 2) {
      prevChar = text[text.length - 2];
      lastChar = text[text.length - 1];
    } else if (text.length === 1) {
      prevChar = lastChar;
      lastChar = text;
    }
  }
  flushParagraph();
  return {paragraphs, undecodable, images};
}

/* ---------------- outline + metadata ---------------- */

/** Named destinations (validator NO-GO build 20): catalog
 * /Dests dictionary and the /Names -> /Dests name tree both
 * map a name to a destination value (array, << /D [...] >>
 * dict, or an indirect reference to either). Name-tree /Kids
 * recursion is depth-capped with a named error. */
function namedDestinations(
  doc: PdfDoc, catalog: PdfObject | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!catalog) return out;
  const destsDict = dictSection(doc, catalog.dict, 'Dests');
  if (destsDict)
    for (const [name, value] of dictEntries(destsDict))
      if (!out.has(name)) out.set(name, value);
  const namesDict = dictSection(doc, catalog.dict, 'Names');
  const treeRoot = namesDict
    ? dictSection(doc, namesDict, 'Dests') : undefined;
  const visited = new Set<string>();
  const walkTree = (node: string, depth: number) => {
    if (depth > MAX_NAME_TREE_DEPTH)
      throw new Error(
        'PDF: destination name tree nested too deeply ' +
        `(cap ${MAX_NAME_TREE_DEPTH})`);
    if (visited.has(node)) return;
    visited.add(node);
    const names = dictValueText(node, 'Names');
    if (names?.startsWith('[')) {
      const entries = arrayEntries(names);
      for (let i = 0; i + 1 < entries.length; i += 2) {
        const name = stringValueText(entries[i]) ??
          (entries[i].startsWith('/')
            ? decodePdfName(entries[i].slice(1)) : undefined);
        if (name && !out.has(name)) out.set(name, entries[i + 1]);
        if (out.size > MAX_TOC_ENTRIES) return;
      }
    }
    for (const kid of dictRefs(doc, node, 'Kids')) {
      const kidObj = doc.objects.get(kid);
      if (kidObj) walkTree(kidObj.dict, depth + 1);
    }
  };
  if (treeRoot) walkTree(treeRoot, 0);
  return out;
}
/** Resolve a destination value to a page index: direct array
 * [pageRef /XYZ], indirect array/dict object, << /D ... >>
 * wrapper, named destination (string or name), or an /A GoTo
 * action's /D (handled by the caller passing that value).
 * Reference chains are depth-capped with a named error. */
function resolveDestination(
  doc: PdfDoc, value: string,
  pageIndexByObj: Map<number, number>, pageCount: number,
  named: Map<string, string>, depth = 0,
): number | undefined {
  if (depth > MAX_DEST_DEPTH)
    throw new Error(
      'PDF: destination reference nested too deeply ' +
      `(cap ${MAX_DEST_DEPTH})`);
  const text = trimPdfGap(value);
  const ref = refValueNum(text);
  if (ref !== undefined) {
    const target = doc.objects.get(ref);
    return target
      ? resolveDestination(doc, target.dict, pageIndexByObj,
          pageCount, named, depth + 1)
      : undefined;
  }
  if (text.startsWith('[')) {
    const first = arrayEntries(text)[0];
    if (first === undefined) return undefined;
    const pageRef = refValueNum(first);
    if (pageRef !== undefined)
      return pageIndexByObj.get(pageRef);
    if (/^\d+$/.test(first)) {
      const at = Number(first);
      return at < pageCount ? at : undefined;
    }
    return resolveDestination(doc, first, pageIndexByObj,
      pageCount, named, depth + 1);
  }
  if (text.startsWith('<<')) {
    const inner = dictValueText(text, 'D');
    return inner !== undefined
      ? resolveDestination(doc, inner, pageIndexByObj,
          pageCount, named, depth + 1)
      : undefined;
  }
  const name = stringValueText(text) ??
    (text.startsWith('/')
      ? decodePdfName(text.slice(1)) : undefined);
  if (name !== undefined) {
    const target = named.get(name);
    return target !== undefined
      ? resolveDestination(doc, target, pageIndexByObj,
          pageCount, named, depth + 1)
      : undefined;
  }
  return undefined;
}
/** An outline item's page: /Dest in any form above, else its
 * /A action when that action is an internal GoTo (inline or
 * indirect action dict, /S itself possibly an indirect
 * name object: /S 20 0 R where 20 is /GoTo). GoToR/URI/etc.
 * actions point outside this book and skip the entry rather
 * than guessing — an unresolved /S is not a GoTo either:
 * the old direct-only read left kind undefined and let an
 * indirect /GoToR through as an internal chapter. */
function outlinePageIndex(
  doc: PdfDoc, itemDict: string,
  pageIndexByObj: Map<number, number>, pageCount: number,
  named: Map<string, string>,
): number | undefined {
  const dest = dictValueText(itemDict, 'Dest');
  if (dest !== undefined)
    return resolveDestination(
      doc, dest, pageIndexByObj, pageCount, named);
  const actionValue = dictValueText(itemDict, 'A');
  if (actionValue === undefined) return undefined;
  const action = derefValueText(doc, actionValue);
  if (!action?.startsWith('<<')) return undefined;
  const kindValue = dictValueText(action, 'S');
  const kind = resolveNameValue(doc, kindValue);
  if (kindValue !== undefined && kind !== 'GoTo')
    return undefined;
  const inner = dictValueText(action, 'D');
  return inner !== undefined
    ? resolveDestination(
        doc, inner, pageIndexByObj, pageCount, named)
    : undefined;
}
function outlineChapters(
  doc: PdfDoc, pages: PdfPage[],
): {pageIndex: number; title: string}[] {
  const rootRef = trailerRef(doc, 'Root');
  const catalog = rootRef !== undefined
    ? doc.objects.get(rootRef) : undefined;
  const outlines = catalog
    ? dictSection(doc, catalog.dict, 'Outlines') : undefined;
  if (!outlines) return [];
  const pageIndexByObj = new Map(pages.map((p, i) => [p.objNum, i]));
  const named = namedDestinations(doc, catalog);
  const chapters: {pageIndex: number; title: string}[] = [];
  const visited = new Set<number>();
  const walk = (ref: number | undefined, depth: number) => {
    if (depth > MAX_OUTLINE_DEPTH)
      throw new Error(
        'PDF: outline nested too deeply ' +
        `(cap ${MAX_OUTLINE_DEPTH})`);
    let current = ref;
    while (current !== undefined &&
        chapters.length < MAX_TOC_ENTRIES) {
      if (visited.has(current)) return;
      visited.add(current);
      const obj = doc.objects.get(current);
      if (!obj) return;
      const title = dictStringRef(doc, obj.dict, 'Title');
      const pageIndex = outlinePageIndex(
        doc, obj.dict, pageIndexByObj, pages.length, named);
      if (title && pageIndex !== undefined)
        chapters.push({pageIndex, title: title.slice(0, 300)});
      walk(dictRef(obj.dict, 'First'), depth + 1);
      current = dictRef(obj.dict, 'Next');
    }
  };
  walk(dictRef(outlines, 'First'), 0);
  // Reading order, one chapter per page (first outline entry
  // landing on a page titles it).
  const seen = new Set<number>();
  return chapters
    .filter(c => !seen.has(c.pageIndex) && seen.add(c.pageIndex))
    .sort((a, b) => a.pageIndex - b.pageIndex);
}
/** XML text decoding for XMP values: CDATA sections and
 * the predefined/numeric entities. Input is capped by
 * the caller, so this stays a small linear replace. */
function decodeXmlText(raw: string): string {
  let text = raw.trim();
  if (text.startsWith('<![CDATA[')) {
    text = text.slice('<![CDATA['.length);
    if (text.endsWith(']]>')) text = text.slice(0, -3);
  }
  return text.replace(
    /&(amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9A-Fa-f]{1,6});/g,
    (_, entity: string) => {
      switch (entity) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        default: {
          const code = entity.startsWith('#x')
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
          return code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code) : '';
        }
      }
    }).trim();
}
/** One XMP field (dc:title / dc:creator) in linear time.
 * The old lazy regex rescanned to end-of-stream per
 * '<dc:title>' with no following '<rdf:li>' — quadratic
 * on a metadata flood. Here every needle pointer only
 * advances: title, close-tag, rdf:li, and '>' searches
 * each scan the stream once in total. The rdf:li tag
 * end, the CDATA terminator, and the next '<' are
 * memoized the same way (a title flood sharing one
 * unterminated '<rdf:li' or '<![CDATA[' otherwise
 * rescans to end-of-stream per title): a cached hit at
 * or after the new search start, found from an earlier
 * start, is still the first hit, and an absent needle
 * records a watermark past which it stays absent.
 * Forms accepted:
 * <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Text
 * </rdf:li>…, direct <dc:title>Text</dc:title>, CDATA,
 * entities, and the attribute spelling dc:title="Text". */
function xmpField(xmp: string, tag: string): string | undefined {
  const openNeedle = '<' + tag;
  const closeNeedle = '</' + tag + '>';
  let pos = 0;
  // -2 = not searched yet; -1 = searched, absent from
  // the whole stream (never rescanned per title).
  let closePos = -2;
  let liPos = -2;
  let gtPos = -2;
  interface SearchMemo {
    from: number; end: number; absentFrom: number;
  }
  const newMemo = (): SearchMemo =>
    ({from: -1, end: -2, absentFrom: Infinity});
  const liGtMemo = newMemo();
  const cdataMemo = newMemo();
  const ltMemo = newMemo();
  const searchMemo = (
    memo: SearchMemo, needle: string, from: number,
  ): number => {
    if (from >= memo.absentFrom) return -1;
    if (memo.end >= from && memo.from <= from)
      return memo.end;
    const end = xmp.indexOf(needle, from);
    if (end < 0)
      memo.absentFrom = Math.min(memo.absentFrom, from);
    else { memo.from = from; memo.end = end; }
    return end;
  };
  // Text at a position: CDATA section or up to the
  // next '<', capped.
  const rawTextAt = (start: number): string | undefined => {
    if (xmp.startsWith('<![CDATA[', start)) {
      const cdataEnd = searchMemo(cdataMemo, ']]>', start + 9);
      return xmp.slice(start + 9, Math.min(
        cdataEnd < 0 ? xmp.length : cdataEnd, start + 9 + 4096));
    }
    const textEnd = searchMemo(ltMemo, '<', start);
    return textEnd > start
      ? xmp.slice(start, Math.min(textEnd, start + 4096))
      : undefined;
  };
  for (;;) {
    const at = xmp.indexOf(openNeedle, pos);
    if (at < 0) break;
    const after = at + openNeedle.length;
    const next = xmp[after];
    if (next !== '>' && next !== '/' &&
        !isPdfWhitespace(next)) {
      pos = after; // '<dc:titlex' is another element
      continue;
    }
    if (gtPos !== -1 && gtPos < after)
      gtPos = xmp.indexOf('>', after);
    if (gtPos < 0) break;
    const openEnd = gtPos;
    if (xmp[openEnd - 1] === '/') { pos = openEnd + 1; continue; }
    if (closePos !== -1 && closePos < openEnd)
      closePos = xmp.indexOf(closeNeedle, openEnd);
    if (liPos !== -1 && liPos < openEnd)
      liPos = xmp.indexOf('<rdf:li', openEnd);
    const inElement = (p: number) =>
      p >= 0 && (closePos < 0 || p < closePos);
    let raw: string | undefined;
    if (inElement(liPos)) {
      const liGt = searchMemo(liGtMemo, '>', liPos);
      if (liGt >= 0 && (closePos < 0 || liGt < closePos))
        raw = rawTextAt(liGt + 1);
    }
    if (raw === undefined &&
        (closePos < 0 || openEnd + 1 <= closePos))
      raw = rawTextAt(openEnd + 1);
    const value = raw !== undefined
      ? decodeXmlText(raw) : '';
    if (value) return value;
    pos = closePos >= 0
      ? closePos + closeNeedle.length : openEnd + 1;
  }
  // Attribute spelling: dc:title="Text" / dc:title='Text'.
  let attrPos = 0;
  for (;;) {
    const at = xmp.indexOf(tag + '=', attrPos);
    if (at < 0) return undefined;
    const quote = xmp[at + tag.length + 1];
    if (quote !== '"' && quote !== "'") {
      attrPos = at + tag.length + 1;
      continue;
    }
    const valueStart = at + tag.length + 2;
    const valueEnd = xmp.indexOf(quote, valueStart);
    if (valueEnd < 0) return undefined;
    const value = decodeXmlText(xmp.slice(valueStart,
      Math.min(valueEnd, valueStart + 4096)));
    if (value) return value;
    attrPos = valueEnd + 1;
  }
}
function pdfMetadata(
  doc: PdfDoc,
): {title?: string; author?: string} {
  const infoRef = trailerRef(doc, 'Info');
  const info = infoRef !== undefined
    ? doc.objects.get(infoRef) : undefined;
  let title = info && dictStringRef(doc, info.dict, 'Title');
  let author = info && dictStringRef(doc, info.dict, 'Author');
  if (!title || !author) {
    const rootRef = trailerRef(doc, 'Root');
    const catalog = rootRef !== undefined
      ? doc.objects.get(rootRef) : undefined;
    const metaRef = catalog && dictRef(catalog.dict, 'Metadata');
    const meta = metaRef !== undefined
      ? doc.objects.get(metaRef) : undefined;
    if (meta?.stream) {
      try {
        const xmpBytes = decodeStream(doc, meta);
        if (xmpBytes.length > doc.parseBytesLeft)
          throw new Error('PDF: XMP stream too large');
        doc.parseBytesLeft -= xmpBytes.length;
        const xmp = latin1(xmpBytes);
        title = title || xmpField(xmp, 'dc:title');
        author = author || xmpField(xmp, 'dc:creator');
      } catch { /* XMP is a nicety, never an import failure */ }
    }
  }
  return {title: title?.slice(0, 300), author: author?.slice(0, 200)};
}

/* ---------------- entry point ---------------- */

export function parsePdf(
  bytes: Uint8Array, source: string, fallbackTitle?: string,
): BookPackage {
  if (bytes.length > MAX_PDF_BYTES)
    throw new Error(
      `PDF larger than ${MAX_PDF_BYTES / 1048576} MB import cap`);
  if (!isPdfBytes(bytes))
    throw new Error('That file is not a PDF');
  const doc = scanObjects(bytes);
  if (trailerHas(doc, 'Encrypt'))
    throw new Error(
      'PDF is encrypted/password-protected; ' +
      'Threadbound cannot import encrypted PDFs');
  const pages = collectPages(doc);
  const pageTexts: PageText[] = [];
  let firstError: Error | undefined;
  let droppedPages = 0;
  for (const page of pages) {
    try { pageTexts.push(extractPageText(doc, page)); }
    catch (e) {
      // One bad page (unsupported filter) must not sink a book
      // whose other pages extract; if every page fails, the
      // first named error is the import error. Dropped pages
      // are counted and named in the book note below — never
      // silently missing (validator NO-GO build 20).
      droppedPages++;
      firstError ??= e instanceof Error ? e : new Error(String(e));
      pageTexts.push({paragraphs: [], undecodable: 0, images: 0});
    }
  }
  // Repeated first/last lines across most pages are running
  // heads/feet, not content; bare page numbers likewise.
  if (pages.length >= 5) {
    const edgeCounts = new Map<string, number>();
    for (const pt of pageTexts) {
      for (const edge of [pt.paragraphs[0],
          pt.paragraphs[pt.paragraphs.length - 1]])
        if (edge) edgeCounts.set(edge,
          (edgeCounts.get(edge) ?? 0) + 1);
    }
    const repeated = new Set([...edgeCounts]
      .filter(([, n]) => n >= pages.length * 0.6)
      .map(([text]) => text));
    pageTexts.forEach((pt, i) => {
      pt.paragraphs = pt.paragraphs.filter((text, j) => {
        const edge = j === 0 || j === pt.paragraphs.length - 1;
        if (!edge) return true;
        if (repeated.has(text)) return false;
        if (/^\d{1,5}$/.test(text) &&
            Math.abs(Number(text) - (i + 1)) <= 2) return false;
        return true;
      });
    });
  }
  const totalChars = pageTexts.reduce((n, pt) =>
    n + pt.paragraphs.reduce((m, p) => m + p.length, 0), 0);
  const undecodable = pageTexts.reduce(
    (n, pt) => n + pt.undecodable, 0);
  const images = pageTexts.reduce((n, pt) => n + pt.images, 0);
  if (!totalChars) {
    if (firstError) throw firstError;
    if (undecodable)
      throw new Error(
        'PDF text is entirely undecodable (unresolved font, ' +
        'symbol encoding, or no ToUnicode table); import ' +
        'refused rather than storing mojibake');
    throw new Error(images
      ? 'PDF has no extractable text (scanned/image-only PDF?) — ' +
        'Threadbound imports text PDFs; OCR is not bundled'
      : 'PDF contains no extractable text');
  }
  if (undecodable > totalChars)
    throw new Error(
      'PDF text is mostly undecodable (unresolved font, ' +
      'symbol encoding, or no ToUnicode table); import ' +
      'refused rather than storing mojibake');
  if (totalChars > MAX_PASSAGE_CHARS)
    throw new Error(
      `PDF: book text too large (cap ${MAX_PASSAGE_CHARS} passage characters)`);
  const cjkChars = pageTexts.reduce((n, pt) => n +
    pt.paragraphs.reduce((m, p) =>
      m + (p.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length ?? 0), 0), 0);
  const field: 'zh' | 'en' = cjkChars > totalChars * 0.3
    ? 'zh' : 'en';
  const outline = outlineChapters(doc, pages);
  const meta = pdfMetadata(doc);
  const title = meta.title ||
    (fallbackTitle ?? '').replace(/\.[^.]+$/, '').trim() ||
    'Untitled PDF';
  // Chapters: outline entries in reading order; front matter
  // before the first entry is its own chapter. No outline = one
  // chapter (the contents panel still shows progress by ¶ref).
  const chapterStarts = outline.length &&
      (outline.length >= 2 || outline[0].pageIndex > 0)
    ? (outline[0].pageIndex > 0
        ? [{pageIndex: 0, title}, ...outline] : outline)
    : [{pageIndex: 0, title}];
  const passages: Passage[] = [];
  const chapters: {id: string; title: string; passages: number}[] =
    chapterStarts.map((c, i) => ({
      id: `ch${i + 1}`, title: c.title, passages: 0}));
  let chapterAt = 0;
  pageTexts.forEach((pt, pageIndex) => {
    while (chapterAt + 1 < chapterStarts.length &&
        chapterStarts[chapterAt + 1].pageIndex <= pageIndex)
      chapterAt++;
    for (const paragraph of pt.paragraphs)
      for (const part of splitLong(paragraph)) {
        if (passages.length >= MAX_PASSAGES)
          throw new Error(
            `PDF: too many passages (cap ${MAX_PASSAGES})`);
        chapters[chapterAt].passages++;
        passages.push({
          id: `pdf-p${String(passages.length + 1).padStart(6, '0')}`,
          [field]: part});
      }
  });
  // Chapters the outline promised but no text landed in (blank
  // divider pages) drop, unless that empties the book.
  const keptChapters = chapters.filter(c => c.passages > 0);
  return {
    meta: {
      // Content-addressed slug: passage text only. Filename
      // and metadata title are display data — renaming the
      // file (or re-exporting with a new title) must not mint
      // a second book and orphan progress/augmentations.
      slug: `pdf-${contentHashOf(passages, field)}`,
      title,
      subtitle: meta.author || undefined,
      author: meta.author || undefined,
      kind: 'pdf',
      languagePair: [field === 'zh' ? 'zh' : 'en'],
      version: 1,
      chapters: keptChapters.length ? keptChapters : chapters,
      demoText: (passages[0]?.[field] ?? '').slice(0, 120),
      plugins: [{id: 'annotations',
        capabilities: ['anchored-overlays', 'data-store',
          'drawer-panel', 'export'],
        rail: {icon: 'comment', label: 'Annotations',
          panel: 'notes'}}],
      note: `Imported PDF · ${pages.length} pages · text ` +
        'extracted on device (layout/images not preserved)' +
        (droppedPages
          ? ` · ${droppedPages} page${droppedPages === 1 ? '' : 's'} ` +
            'could not be extracted and ' +
            `${droppedPages === 1 ? 'was' : 'were'} dropped` +
            (firstError ? ` (${firstError.message})` : '')
          : '') +
        (undecodable
          ? ` · ${undecodable} glyphs had no Unicode mapping`
          : ''),
    },
    passages,
    spans: [],
    views: [],
    source,
    sourceKind: 'pdf',
  };
}
