// In-app EPUB import (build 12), pure TypeScript, no new dependency
// (native or JS): the app ships no unzip/XML library, so this file
// carries a small ZIP reader (stored + DEFLATE inflate, CRC-checked),
// a UTF-8/UTF-16 decoder, and OPF/spine/XHTML parsing into the same
// BookPackage shape catalog packages install as. No React Native
// imports — validate.py compiles and unit-checks it against synthetic
// EPUBs and the repo's real book.epub files.
//
// Honest limits, rejected with a named error rather than guessed at:
// encrypted entries, compression methods other than stored/deflate,
// DRM (META-INF/encryption.xml with encrypted content documents),
// and archives past the size caps below (AsyncStorage holds the
// installed library as JSON, so unbounded books cannot persist).
import type {BookPackage, Passage} from './types';

export const MAX_EPUB_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 4096;
const MAX_TOTAL_UNCOMPRESSED = 192 * 1024 * 1024;
const MAX_COVER_BYTES = 1536 * 1024;
// Raw tag-occurrence caps (NO-GO round 2): metadata documents are
// scanned linearly, but their tag counts are bounded before any
// per-tag work so adversarial counts fail fast by name. Chapter
// XHTML is not tag-capped (a whole book may be one file); its scan
// is single-pass linear instead.
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_TOC_ENTRIES = 10000;
const MAX_ENCRYPTED_ENTRIES = 4096;
const MAX_OPF_TAGS = 8192;
// Spine amplification bounds (NO-GO round 4): the per-entry and
// total-uncompressed caps do not bound spine *processing* — one
// large chapter repeated by thousands of itemrefs (or aliased
// manifest items) was decoded, scanned, and emitted per repeat,
// and distinct chapters could emit unbounded passage text into
// the AsyncStorage JSON library. So cumulative spine-document
// bytes are counted before each document is decoded, repeats
// included, and cumulative emitted passage characters are counted
// before each passage is stored; either cap fails by name.
// 64 MB of XHTML / 16M passage characters (~2.7M words) is far
// past any single novel and past the real repo books (~2 MB).
export const MAX_SPINE_PROCESSED_BYTES = 64 * 1024 * 1024;
export const MAX_PASSAGE_CHARS = 16 * 1024 * 1024;
export const MAX_PASSAGES = 250000;

/* ---------------- ZIP ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Canonical Huffman table: counts per code length + symbols in
 * code order (puff-style decode, no per-bit Map lookup). */
interface HuffmanTable {
  counts: Uint16Array; symbols: Uint16Array; maxBits: number; used: number;
}
function huffmanTable(lengths: ArrayLike<number>, what: string): HuffmanTable {
  let maxBits = 0;
  for (let i = 0; i < lengths.length; i++)
    if (lengths[i] > maxBits) maxBits = lengths[i];
  if (maxBits > 15)
    throw new Error(`EPUB: invalid deflate ${what} code length ${maxBits}`);
  const counts = new Uint16Array(16);
  let used = 0;
  for (let i = 0; i < lengths.length; i++)
    if (lengths[i]) { counts[lengths[i]]++; used++; }
  // Oversubscribed or incomplete codes are corrupt, not decodable:
  // reject by name (RFC 1951 permits a single 1-bit code, and an
  // empty distance code when no length/distance pair is used).
  let left = 1;
  for (let b = 1; b <= maxBits; b++) {
    left <<= 1;
    left -= counts[b];
    if (left < 0)
      throw new Error(`EPUB: oversubscribed deflate ${what} Huffman code`);
  }
  if (left > 0 && used > 1)
    throw new Error(`EPUB: incomplete deflate ${what} Huffman code`);
  const offsets = new Uint16Array(17);
  for (let b = 1; b <= 15; b++) offsets[b + 1] = offsets[b] + counts[b];
  const symbols = new Uint16Array(used);
  for (let sym = 0; sym < lengths.length; sym++) {
    const l = lengths[sym];
    if (l) symbols[offsets[l]++] = sym;
  }
  return {counts, symbols, maxBits, used};
}
// Fixed Huffman tables are constants of RFC 1951, built once and
// cached (NO-GO round 5): rebuilding the 288+32-symbol tables for
// every fixed block made a stream of tiny/empty fixed blocks cost
// ~320 table entries per ~10 input bits — a small crafted entry
// hung import. Cached, a fixed block costs only its own symbols.
let fixedTables: {lit: HuffmanTable; dist: HuffmanTable} | null = null;
function fixedHuffman(): {lit: HuffmanTable; dist: HuffmanTable} {
  if (!fixedTables) {
    const lit = new Array(288).fill(8);
    for (let i = 144; i < 256; i++) lit[i] = 9;
    for (let i = 256; i < 280; i++) lit[i] = 7;
    fixedTables = {lit: huffmanTable(lit, 'literal/length'),
      dist: huffmanTable(new Array(32).fill(5), 'distance')};
  }
  return fixedTables;
}
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27,
  31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129,
  193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193,
  12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// Block/symbol work bounds vs declared output (NO-GO round 5): the
// output budget alone does not bound inflate work — empty blocks
// (header + end-of-block, ~10 bits) and dynamic-header symbols
// produce no output, so a stream could burn unbounded CPU while
// staying under budget. Every non-empty block and every literal/
// length symbol emits >= 1 byte, so blocks and symbols past the
// declared size plus a fixed slack for empty/flush blocks prove a
// flood (or a lying header) and fail by name. Empty blocks get
// their own absolute cap so a large declared size cannot license
// millions of them either; code-length (dynamic header) symbols
// count toward the symbol bound, so header-heavy tiny blocks are
// bounded by the output they claim to produce.
const MAX_EMPTY_DEFLATE_BLOCKS = 1024;
const MAX_DEFLATE_SYMBOL_SLACK = 8192;

/** DEFLATE (RFC 1951) inflate. Bit reader + canonical Huffman.
 * Output budget: when the ZIP central directory declares the entry
 * size (the only in-app caller), the output buffer is preallocated
 * at exactly that size and inflate aborts with a named error the
 * moment the stream would write past it — a lying header cannot
 * expand a small declared entry into an unbounded allocation
 * (zip-bomb). Without a declared size the budget is the import cap
 * and the buffer grows geometrically toward it, same abort.
 * Block and symbol counts are bounded against the same budget
 * (see MAX_EMPTY_DEFLATE_BLOCKS), so empty-block and header floods
 * abort by name instead of burning CPU under the output cap. */
export function inflate(data: Uint8Array, expectedSize?: number,
    budgetCap?: number): Uint8Array {
  const budget = expectedSize ?? Math.min(MAX_TOTAL_UNCOMPRESSED,
    budgetCap ?? MAX_TOTAL_UNCOMPRESSED);
  if (!Number.isInteger(budget) || budget < 0 ||
      budget > MAX_TOTAL_UNCOMPRESSED)
    throw new Error(
      `EPUB: deflate output budget ${budget} past import cap`);
  // Preallocated at the declared size; the no-declared-size path
  // starts small and doubles, never past the budget.
  let out = new Uint8Array(expectedSize !== undefined
    ? budget : Math.min(budget, 65536));
  let outLen = 0;
  const ensure = (extra: number) => {
    if (outLen + extra > budget)
      throw new Error(
        `EPUB: deflate output exceeds declared entry size ` +
        `(budget ${budget} bytes)`);
    if (outLen + extra > out.length) {
      const grown = new Uint8Array(Math.min(budget,
        Math.max(outLen + extra, out.length * 2, 1)));
      grown.set(out.subarray(0, outLen));
      out = grown;
    }
  };
  let bitPos = 0;
  const totalBits = data.length * 8;
  const bits = (n: number): number => {
    if (!n) return 0;
    if (bitPos + n > totalBits)
      throw new Error('EPUB: truncated deflate stream');
    const at = bitPos >> 3;
    const v = ((data[at] | (data[at + 1] << 8) | (data[at + 2] << 16)) >>
      (bitPos & 7)) & ((1 << n) - 1);
    bitPos += n;
    return v;
  };
  const decode = (table: HuffmanTable, what: string): number => {
    if (!table.used)
      throw new Error(`EPUB: deflate ${what} code used but not defined`);
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      if (bitPos >= totalBits)
        throw new Error('EPUB: truncated deflate stream');
      code = (code << 1) | ((data[bitPos >> 3] >> (bitPos & 7)) & 1);
      bitPos++;
      const count = table.counts[len];
      if (code - first < count) return table.symbols[index + code - first];
      index += count;
      first = (first + count) << 1;
    }
    throw new Error(`EPUB: invalid deflate ${what} Huffman code`);
  };
  const maxBlocks = budget + MAX_EMPTY_DEFLATE_BLOCKS + 1;
  // Normal blocks average <= 1 symbol per output byte (literals
  // 1:1, length+distance 2 per >= 3 bytes, one EOB per block);
  // the slack absorbs headers/EOBs of small entries. A stream
  // averaging more is a tiny-block/header flood, not a book entry.
  const maxSymbols = budget + MAX_DEFLATE_SYMBOL_SLACK;
  const maxDynamicBlocks = 1024 + Math.floor(budget / 4096);
  let blocks = 0;
  let dynamicBlocks = 0;
  let emptyBlocks = 0;
  let symbols = 0;
  const countSymbol = () => {
    if (++symbols > maxSymbols)
      throw new Error(
        `EPUB: too many deflate symbols for declared entry size ` +
        `(budget ${budget} bytes)`);
  };
  for (;;) {
    if (++blocks > maxBlocks)
      throw new Error(
        `EPUB: too many deflate blocks for declared entry size ` +
        `(budget ${budget} bytes)`);
    const blockStart = outLen;
    const final = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitPos = Math.ceil(bitPos / 8) * 8;
      const at = bitPos / 8;
      if (at + 4 > data.length)
        throw new Error('EPUB: truncated deflate stored block header');
      const len = data[at] | (data[at + 1] << 8);
      const nlen = data[at + 2] | (data[at + 3] << 8);
      if (nlen !== (len ^ 0xffff))
        throw new Error('EPUB: corrupt deflate stored block length check');
      if (at + 4 + len > data.length)
        throw new Error('EPUB: truncated deflate stored block');
      ensure(len); // budget abort before copying a single byte
      out.set(data.subarray(at + 4, at + 4 + len), outLen);
      outLen += len;
      bitPos += (4 + len) * 8;
    } else {
      let litTable: HuffmanTable;
      let distTable: HuffmanTable;
      if (type === 1) {
        const fixed = fixedHuffman(); // cached, built once ever
        litTable = fixed.lit;
        distTable = fixed.dist;
      } else if (type === 2) {
        // Dynamic blocks rebuild Huffman tables from their header,
        // the expensive block kind: bound their count against the
        // declared output too (a normal dynamic block covers
        // kilobytes; 1024 + 1 per 4 KB declared is generous).
        if (++dynamicBlocks > maxDynamicBlocks)
          throw new Error(
            `EPUB: too many dynamic deflate blocks for declared ` +
            `entry size (budget ${budget} bytes)`);
        const hlit = bits(5) + 257;
        const hdist = bits(5) + 1;
        const hclen = bits(4) + 4;
        if (hlit > 288 || hdist > 32)
          throw new Error('EPUB: invalid deflate dynamic code counts');
        const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const codeLengths = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) codeLengths[ORDER[i]] = bits(3);
        const codeTable = huffmanTable(codeLengths, 'code-length');
        const lengths = new Uint8Array(hlit + hdist);
        let filled = 0;
        while (filled < hlit + hdist) {
          countSymbol(); // header symbols count vs declared output
          const sym = decode(codeTable, 'code-length');
          if (sym < 16) lengths[filled++] = sym;
          else if (sym === 16) {
            if (!filled)
              throw new Error(
                'EPUB: deflate code-length repeat with no previous length');
            const prev = lengths[filled - 1];
            const rep = 3 + bits(2);
            if (filled + rep > hlit + hdist)
              throw new Error('EPUB: deflate code lengths overrun declared counts');
            lengths.fill(prev, filled, filled + rep);
            filled += rep;
          } else if (sym === 17) {
            const rep = 3 + bits(3);
            if (filled + rep > hlit + hdist)
              throw new Error('EPUB: deflate code lengths overrun declared counts');
            filled += rep; // lengths are already zero there
          } else {
            const rep = 11 + bits(7);
            if (filled + rep > hlit + hdist)
              throw new Error('EPUB: deflate code lengths overrun declared counts');
            filled += rep;
          }
        }
        if (!lengths[256])
          throw new Error('EPUB: deflate literal code has no end-of-block');
        litTable = huffmanTable(lengths.subarray(0, hlit), 'literal/length');
        distTable = huffmanTable(lengths.subarray(hlit), 'distance');
      } else throw new Error('EPUB: invalid deflate block type');
      for (;;) {
        countSymbol();
        const sym = decode(litTable, 'literal/length');
        if (sym < 256) { ensure(1); out[outLen++] = sym; }
        else if (sym === 256) break;
        else {
          const li = sym - 257;
          if (li >= LENGTH_BASE.length)
            throw new Error('EPUB: invalid deflate length code');
          const len = LENGTH_BASE[li] + bits(LENGTH_EXTRA[li]);
          countSymbol();
          const di = decode(distTable, 'distance');
          if (di >= DIST_BASE.length)
            throw new Error('EPUB: invalid deflate distance code');
          const dist = DIST_BASE[di] + bits(DIST_EXTRA[di]);
          if (dist > outLen)
            throw new Error('EPUB: deflate distance past output start');
          ensure(len); // budget abort before the back-reference copy
          for (let i = 0; i < len; i++) {
            out[outLen] = out[outLen - dist];
            outLen++;
          }
        }
      }
    }
    if (outLen === blockStart && ++emptyBlocks > MAX_EMPTY_DEFLATE_BLOCKS)
      throw new Error(
        `EPUB: too many empty deflate blocks ` +
        `(cap ${MAX_EMPTY_DEFLATE_BLOCKS})`);
    if (final) break;
  }
  if (expectedSize !== undefined && outLen !== expectedSize)
    throw new Error(
      `EPUB: entry size mismatch (${outLen} != ${expectedSize})`);
  return outLen === out.length ? out : out.slice(0, outLen);
}

export interface ZipEntry {name: string; bytes: Uint8Array}

/** Read a ZIP archive (EPUB container) via its central directory.
 * Stored + deflate only; CRC verified per entry; zip64 size/offset
 * extra fields honored. Directory entries are skipped. Every
 * offset/length field is bounds-checked against the archive before
 * it is read — corrupt archives fail with a named EPUB error, never
 * a raw RangeError or a silently truncated subarray. */
export function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length > MAX_EPUB_BYTES)
    throw new Error(`EPUB larger than ${MAX_EPUB_BYTES / 1048576} MB import cap`);
  if (bytes.length < 22)
    throw new Error('Not an EPUB (file too small for a ZIP directory)');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (offset: number, length: number, what: string) => {
    if (!Number.isInteger(offset) || !Number.isInteger(length) ||
        offset < 0 || length < 0 || offset + length > bytes.length)
      throw new Error(
        `EPUB: corrupt ZIP (${what} at ${offset}+${length} ` +
        `outside ${bytes.length}-byte archive)`);
  };
  const u16 = (o: number, what: string) => { need(o, 2, what); return dv.getUint16(o, true); };
  const u32 = (o: number, what: string) => { need(o, 4, what); return dv.getUint32(o, true); };
  // End of central directory: scan back over the max comment length.
  // The comment-length field must land exactly on EOF, so a signature
  // inside a comment (or trailing garbage) is not mistaken for EOCD.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
    if (u32(i, 'end of central directory') === 0x06054b50 &&
        i + 22 + u16(i + 20, 'ZIP comment length') === bytes.length) {
      eocd = i; break;
    }
  }
  if (eocd < 0) throw new Error('Not an EPUB (no ZIP directory found)');
  if (u16(eocd + 4, 'ZIP disk number') !== 0 ||
      u16(eocd + 6, 'ZIP directory disk') !== 0)
    throw new Error('EPUB: multi-disk ZIP archives are not supported');
  const count = u16(eocd + 10, 'ZIP entry count');
  const cdSize = u32(eocd + 12, 'ZIP directory size');
  let at = u32(eocd + 16, 'ZIP directory offset');
  if (count === 0xffff || cdSize === 0xffffffff || at === 0xffffffff)
    throw new Error('EPUB: zip64 end-of-directory is not supported');
  if (count > MAX_ENTRIES) throw new Error('EPUB: too many entries');
  need(at, cdSize, 'ZIP central directory');
  if (at + cdSize > eocd)
    throw new Error('EPUB: corrupt ZIP (central directory overlaps its end record)');
  const cdEnd = at + cdSize;
  const out = new Map<string, Uint8Array>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    need(at, 46, `ZIP central directory entry ${n}`);
    if (at + 46 > cdEnd)
      throw new Error('EPUB: corrupt ZIP (directory entry past directory end)');
    if (u32(at, 'ZIP directory signature') !== 0x02014b50)
      throw new Error('EPUB: corrupt ZIP directory');
    const flags = u16(at + 8, 'ZIP entry flags');
    const method = u16(at + 10, 'ZIP entry method');
    const crc = u32(at + 16, 'ZIP entry CRC');
    let compSize = u32(at + 20, 'ZIP entry compressed size');
    let size = u32(at + 24, 'ZIP entry size');
    const nameLen = u16(at + 28, 'ZIP entry name length');
    const extraLen = u16(at + 30, 'ZIP entry extra length');
    const commentLen = u16(at + 32, 'ZIP entry comment length');
    if (u16(at + 34, 'ZIP entry disk') !== 0)
      throw new Error('EPUB: multi-disk ZIP archives are not supported');
    let localAt = u32(at + 42, 'ZIP entry local offset');
    need(at + 46, nameLen + extraLen + commentLen, 'ZIP entry name/extra/comment');
    if (at + 46 + nameLen + extraLen + commentLen > cdEnd)
      throw new Error('EPUB: corrupt ZIP (directory entry past directory end)');
    const name = decodeUtf8(bytes.subarray(at + 46, at + 46 + nameLen));
    // Zip64 extra field (0x0001): 8-byte values in field order for
    // whichever of size/compSize/localAt overflowed to 0xffffffff.
    let ex = at + 46 + nameLen;
    const exEnd = ex + extraLen;
    while (ex < exEnd) {
      need(ex, 4, 'ZIP extra field header');
      if (ex + 4 > exEnd)
        throw new Error(`EPUB: corrupt ZIP extra field for ${name}`);
      const tag = u16(ex, 'ZIP extra field tag');
      const len = u16(ex + 2, 'ZIP extra field length');
      need(ex + 4, len, 'ZIP extra field body');
      if (ex + 4 + len > exEnd)
        throw new Error(`EPUB: corrupt ZIP extra field for ${name}`);
      if (tag === 0x0001) {
        let p = ex + 4;
        const read64 = () => {
          need(p, 8, 'ZIP64 extra field value');
          if (p + 8 > ex + 4 + len)
            throw new Error(`EPUB: corrupt ZIP64 extra field for ${name}`);
          const lo = u32(p, 'ZIP64 value'); const hi = u32(p + 4, 'ZIP64 value');
          p += 8;
          if (hi > 0) throw new Error('EPUB: entry larger than import cap');
          return lo;
        };
        if (size === 0xffffffff) size = read64();
        if (compSize === 0xffffffff) compSize = read64();
        if (localAt === 0xffffffff) localAt = read64();
      }
      ex += 4 + len;
    }
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (!name) throw new Error('EPUB: ZIP entry with an empty name');
    if (flags & 0x1) throw new Error(`EPUB entry is encrypted: ${name}`);
    total += size;
    if (total > MAX_TOTAL_UNCOMPRESSED)
      throw new Error('EPUB: uncompressed size past import cap');
    need(localAt, 30, `ZIP local header for ${name}`);
    if (u32(localAt, 'ZIP local header signature') !== 0x04034b50)
      throw new Error(`EPUB: corrupt local header for ${name}`);
    const localFlags = u16(localAt + 6, 'ZIP local flags');
    if (localFlags & 0x1) throw new Error(`EPUB entry is encrypted: ${name}`);
    const localNameLen = u16(localAt + 26, 'ZIP local name length');
    const localExtraLen = u16(localAt + 28, 'ZIP local extra length');
    need(localAt + 30, localNameLen + localExtraLen,
      `ZIP local name/extra for ${name}`);
    const dataAt = localAt + 30 + localNameLen + localExtraLen;
    need(dataAt, compSize, `ZIP entry data for ${name}`);
    const comp = bytes.subarray(dataAt, dataAt + compSize);
    let data: Uint8Array;
    if (method === 0) {
      if (compSize !== size)
        throw new Error(
          `EPUB: stored entry size mismatch for ${name} ` +
          `(${compSize} compressed != ${size} declared)`);
      data = Uint8Array.from(comp);
    } else if (method === 8) data = inflate(comp, size);
    else throw new Error(`EPUB: unsupported compression method ${method} (${name})`);
    if (data.length !== size || crc32(data) !== crc)
      throw new Error(`EPUB: CRC mismatch in ${name}`);
    out.set(name, data);
  }
  return out;
}

/* ---------------- text decoding ---------------- */

export function decodeUtf8(bytes: Uint8Array): string {
  // Chunked code-unit assembly (NO-GO round 7): per-char string
  // concat cost ~2s per 16MB synchronously blocking import.
  const parts: string[] = [];
  let units: number[] = [];
  const flush = () => {
    if (units.length) {
      parts.push(String.fromCharCode(...units)); units = [];
    }
  };
  const pushCp = (cp: number) => {
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      units.push(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    } else units.push(cp);
    if (units.length >= 8192) flush();
  };
  let i = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length) {
    const b = bytes[i];
    let cp: number; let len: number;
    if (b < 0x80) { cp = b; len = 1; }
    else if ((b & 0xe0) === 0xc0) { cp = b & 0x1f; len = 2; }
    else if ((b & 0xf0) === 0xe0) { cp = b & 0x0f; len = 3; }
    else if ((b & 0xf8) === 0xf0) { cp = b & 0x07; len = 4; }
    else { pushCp(0xfffd); i++; continue; }
    if (i + len > bytes.length) { pushCp(0xfffd); break; }
    let ok = true;
    for (let k = 1; k < len; k++) {
      const c = bytes[i + k];
      if ((c & 0xc0) !== 0x80) { ok = false; break; }
      cp = (cp << 6) | (c & 0x3f);
    }
    if (!ok || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      pushCp(0xfffd); i++; continue;
    }
    pushCp(cp);
    i += len;
  }
  flush();
  return parts.join('');
}

export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0xfe && bytes[1] === 0xff) {
    const le = bytes[0] === 0xff;
    const parts: string[] = [];
    for (let at = 2; at + 1 < bytes.length; at += 16384) {
      const units: number[] = [];
      const end = Math.min(bytes.length - 1, at + 16384);
      for (let i = at; i + 1 <= end; i += 2)
        units.push(le ? bytes[i] | (bytes[i + 1] << 8)
          : (bytes[i] << 8) | bytes[i + 1]);
      parts.push(String.fromCharCode(...units));
    }
    return parts.join('');
  }
  const head = decodeUtf8(bytes.subarray(0, Math.min(200, bytes.length)));
  if (/encoding\s*=\s*["'](iso-8859-1|windows-1252|latin1)["']/i.test(head)) {
    const parts: string[] = [];
    for (let at = 0; at < bytes.length; at += 8192)
      parts.push(String.fromCharCode(
        ...bytes.subarray(at, Math.min(bytes.length, at + 8192))));
    return parts.join('');
  }
  return decodeUtf8(bytes);
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©',
  reg: '®', trade: '™', deg: '°', middot: '·', bull: '•',
  eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ntilde: 'ñ',
  ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', shy: '',
};
export function decodeEntities(s: string): string {
  // Entity bodies are length-bounded: an unbounded [a-z0-9]+ run
  // after '&' backtracks over the whole run when no ';' follows.
  return s.replace(
    /&(#(?:[xX][0-9a-fA-F]{1,6}|[0-9]{1,7})|[a-zA-Z][a-zA-Z0-9]{1,31});/g,
    (m, body) => {
      if (body[0] === '#') {
        const cp = body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      return NAMED_ENTITIES[body] ?? m;
    });
}

/** Linear attribute lookup in a tag's attribute string (the part
 * between the tag name and '>'). Namespaced names match by local
 * name. No regex: a regex search over a megabyte attribute string
 * full of word runs backtracks quadratically. */
export function tagAttr(attrs: string, name: string): string | undefined {
  const want = name.toLowerCase();
  let i = 0;
  while (i < attrs.length) {
    while (i < attrs.length && /[\s/]/.test(attrs[i])) i++;
    const start = i;
    while (i < attrs.length && /[\w:.-]/.test(attrs[i])) i++;
    if (i === start) { i++; continue; }
    const local = attrs.slice(start, i).toLowerCase().split(':').pop();
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (attrs[i] !== '=') continue;
    i++;
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    let value: string;
    const quote = attrs[i];
    if (quote === '"' || quote === "'") {
      const end = attrs.indexOf(quote, i + 1);
      value = end < 0 ? attrs.slice(i + 1) : attrs.slice(i + 1, end);
      i = end < 0 ? attrs.length : end + 1;
    } else {
      const vStart = i;
      while (i < attrs.length && !/[\s>]/.test(attrs[i])) i++;
      value = attrs.slice(vStart, i);
    }
    if (local === want) return decodeEntities(value);
  }
  return undefined;
}
function attr(attrs: string, name: string): string | undefined {
  return tagAttr(attrs, name);
}

/* ---- Linear tag scanning (build 12 NO-GO round 2) ----
 * Untrusted XML/XHTML (OPDS feeds, encryption.xml, nav, NCX, OPF)
 * must never be parsed with lazy-quantifier regexes like
 * /<entry>([\s\S]*?)<\/entry>/: with many unclosed tags each match
 * attempt rescans to EOF, which is quadratic in the input (a 4 MB
 * catalog of unclosed <entry> hangs for minutes). Instead: raw tag
 * occurrences are counted first and bounded by a cap (aborting at
 * cap+1, before any per-tag work), then a single forward pass pairs
 * each open tag with the next close tag and continues after it, so
 * the scanned ranges partition the input — total work is linear,
 * and malformed input fails fast with a named error. */
export interface OpenTag {
  attrs: string; start: number; end: number; selfClosing: boolean;
}
export interface TagBlock {attrs: string; content: string}

/** One markup construct at a '<': a tag, or XML noise (comment,
 * CDATA, processing instruction, DOCTYPE/declaration) that tag
 * scanning must skip (NO-GO round 6). Metadata scanners used to
 * regex-search raw text, so a commented-out <item>/<entry>/
 * <EncryptedData>/rootfile was parsed as real, CDATA text
 * containing tag spellings minted fake tags (and fake cap
 * floods), and a close-tag spelling inside a comment/CDATA ended
 * a block early. Scanning is token-wise now: every '<' is
 * classified once and the cursor jumps past the construct, so
 * total work stays linear and an unterminated construct consumes
 * the rest in one search instead of rescanning per opener. */
interface MarkupToken {
  kind: 'tag' | 'noise';
  name: string; // local name, lowercased ('' for noise)
  attrs: string; start: number; end: number;
  selfClosing: boolean; closing: boolean; unterminated: boolean;
}
// Unterminated comment/CDATA/PI openers are literal text, not
// document-swallowing noise (tolerant metadata parsing: a title
// full of '<![CDATA[' spellings drops the entry, it does not
// make the whole feed malformed). Once a terminator search has
// failed for a document, later openers of that kind cannot close
// either — remembered in a one-document cache so repeated
// openers never rescan to EOF (the quadratic trap).
let noiseCacheXml = '';
let noiseCacheDead = new Set<string>();
function noiseDead(xml: string, kind: string): boolean {
  if (xml !== noiseCacheXml) {
    noiseCacheXml = xml;
    noiseCacheDead = new Set();
  }
  return noiseCacheDead.has(kind);
}
function markupAt(xml: string, lt: number): MarkupToken | null {
  const noise = (end: number): MarkupToken => ({
    kind: 'noise', name: '', attrs: '', start: lt,
    end: end < 0 ? xml.length : end,
    selfClosing: false, closing: false, unterminated: end < 0});
  const unterminatedNoise = (kind: string): null => {
    if (xml !== noiseCacheXml) {
      noiseCacheXml = xml;
      noiseCacheDead = new Set();
    }
    noiseCacheDead.add(kind);
    return null; // literal '<', scanning continues after it
  };
  if (xml.startsWith('<!--', lt)) {
    if (noiseDead(xml, 'comment')) return null;
    const end = xml.indexOf('-->', lt + 4);
    return end < 0 ? unterminatedNoise('comment') : noise(end + 3);
  }
  if (xml.startsWith('<![CDATA[', lt)) {
    if (noiseDead(xml, 'cdata')) return null;
    const end = xml.indexOf(']]>', lt + 9);
    return end < 0 ? unterminatedNoise('cdata') : noise(end + 3);
  }
  if (xml.startsWith('<?', lt)) {
    if (noiseDead(xml, 'pi')) return null;
    const end = xml.indexOf('?>', lt + 2);
    return end < 0 ? unterminatedNoise('pi') : noise(end + 2);
  }
  if (xml.startsWith('<!', lt)) {
    // DOCTYPE/declaration: quote- and internal-subset-aware, so
    // entity declarations inside [...] cannot leak fake tags.
    let quote = '';
    let depth = 0;
    for (let i = lt + 2; i < xml.length; i++) {
      const c = xml[i];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '[') depth++;
      else if (c === ']') depth = Math.max(0, depth - 1);
      else if (c === '>' && depth === 0) return noise(i + 1);
    }
    return noise(-1);
  }
  let j = lt + 1;
  const closing = xml[j] === '/';
  if (closing) j++;
  const nameStart = j;
  while (j < xml.length && /[\w:.-]/.test(xml[j])) j++;
  const rawName = xml.slice(nameStart, j);
  if (!/^[a-zA-Z_]/.test(rawName)) return null; // literal '<' in text
  const name = (rawName.toLowerCase().split(':').pop() ?? '');
  let quote = '';
  for (let i = j; i < xml.length; i++) {
    const c = xml[i];
    if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '>') {
      const attrs = xml.slice(j, i);
      return {kind: 'tag', name, attrs, start: lt, end: i + 1,
        selfClosing: /\/\s*$/.test(attrs), closing,
        unterminated: false};
    }
  }
  return {kind: 'tag', name, attrs: xml.slice(j), start: lt,
    end: xml.length, selfClosing: false, closing, unterminated: true};
}

/** Count raw `<name` open-tag occurrences (any namespace prefix,
 * outside comments/CDATA/PIs and other tags' attributes),
 * throwing `tooMany` the moment the count passes `cap`. */
export function boundRawTagOccurrences(
  xml: string, name: string, cap: number, tooMany: string,
): void {
  const want = name.toLowerCase();
  let count = 0;
  let pos = 0;
  const bump = () => { if (++count > cap) throw new Error(tooMany); };
  for (;;) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) return;
    const tok = markupAt(xml, lt);
    if (!tok) { pos = lt + 1; continue; }
    if (tok.kind === 'tag') {
      if (!tok.closing && tok.name === want) bump();
      // Flood spellings inside one mega-tag ('<link <link <link…'
      // with no '>' between) are occurrences too — the first tag
      // token swallows the rest as its attribute text, so count
      // unquoted '<name' spellings there. Quoted attribute values
      // are data, not occurrences.
      let quote = '';
      const attrs = tok.attrs;
      for (let i = 0; i < attrs.length; i++) {
        const c = attrs[i];
        if (quote) { if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c !== '<') continue;
        let j = i + 1;
        while (j < attrs.length && /[\w:.-]/.test(attrs[j])) j++;
        const inner = attrs.slice(i + 1, j).toLowerCase()
          .split(':').pop();
        if (inner === want && /[\s/>]/.test(attrs[j] ?? '')) bump();
      }
    }
    pos = tok.end;
    if (tok.unterminated) return;
  }
}

/** First `<name ...>` at/after `from`, or null, skipping comments,
 * CDATA, PIs, declarations, and other tags (quote-aware). A
 * target open tag with no '>' is malformed (`label`), never a
 * rescan; an unterminated non-target tag ends the search (the
 * rest of the document is inside it). */
export function findOpenTag(
  xml: string, name: string, from: number, label: string,
): OpenTag | null {
  const want = name.toLowerCase();
  let pos = from;
  for (;;) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) return null;
    const tok = markupAt(xml, lt);
    if (!tok) { pos = lt + 1; continue; }
    if (tok.kind === 'tag' && !tok.closing && tok.name === want) {
      if (tok.unterminated)
        throw new Error(`${label} (unclosed <${name}> tag)`);
      return {attrs: tok.attrs, start: tok.start, end: tok.end,
        selfClosing: tok.selfClosing};
    }
    if (tok.unterminated) return null;
    pos = tok.end;
  }
}

function findCloseTag(
  xml: string, name: string, from: number,
): {start: number; end: number} | null {
  const want = name.toLowerCase();
  let pos = from;
  for (;;) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) return null;
    const tok = markupAt(xml, lt);
    if (!tok) { pos = lt + 1; continue; }
    if (tok.kind === 'tag' && tok.closing && tok.name === want &&
        !tok.unterminated)
      return {start: tok.start, end: tok.end};
    if (tok.unterminated) return null;
    pos = tok.end;
  }
}

/** All `<name>...</name>` blocks in one forward pass. Raw
 * occurrences are bounded by `cap` first; an unclosed block is a
 * named malformed error. Nested same-name tags pair with the first
 * close, exactly as the old lazy regex did. */
export function pairedTagBlocks(
  xml: string, name: string,
  opts: {cap: number; tooMany: string; malformed: string},
): TagBlock[] {
  boundRawTagOccurrences(xml, name, opts.cap, opts.tooMany);
  const blocks: TagBlock[] = [];
  let from = 0;
  for (;;) {
    const open = findOpenTag(xml, name, from, opts.malformed);
    if (!open) return blocks;
    if (open.selfClosing) {
      blocks.push({attrs: open.attrs, content: ''});
      from = open.end;
      continue;
    }
    const close = findCloseTag(xml, name, open.end);
    if (!close)
      throw new Error(`${opts.malformed} (unclosed <${name}>)`);
    blocks.push({attrs: open.attrs,
      content: xml.slice(open.end, close.start)});
    from = close.end;
  }
}

/** All `<name ...>` open tags (void-style elements: item, link…),
 * raw-bounded by `cap`, one forward pass. */
export function openTags(
  xml: string, name: string,
  opts: {cap: number; tooMany: string; malformed: string},
): OpenTag[] {
  boundRawTagOccurrences(xml, name, opts.cap, opts.tooMany);
  const tags: OpenTag[] = [];
  let from = 0;
  for (;;) {
    const open = findOpenTag(xml, name, from, opts.malformed);
    if (!open) return tags;
    tags.push(open);
    from = open.end;
  }
}

/** Content of the first `<name>...</name>`, or null. One forward
 * search for the open, one for the close — never a rescan, and an
 * unclosed element is simply absent (metadata fields). */
export function firstTagContent(xml: string, name: string): string | null {
  let open: OpenTag | null;
  try { open = findOpenTag(xml, name, 0, 'malformed'); }
  catch { return null; }
  if (!open) return null;
  if (open.selfClosing) return '';
  const close = findCloseTag(xml, name, open.end);
  return close ? xml.slice(open.end, close.start) : null;
}

/** Resolve an OPF/nav href against the containing document's path,
 * percent-decoding and normalizing ./ ../ segments. */
export function resolvePath(baseDoc: string, href: string): string {
  const clean = decodeEntities(href).split('#')[0];
  let decoded = clean;
  try { decoded = decodeURIComponent(clean); } catch { /* keep raw */ }
  const parts = decoded.startsWith('/')
    ? [] : baseDoc.split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

/** Text content of a markup fragment, one forward pass: tags are
 * skipped (quote-aware), comments/PIs/declarations contribute
 * nothing (NO-GO round 6 — comment text used to leak into titles
 * up to the first '>' inside the comment), CDATA sections keep
 * their inner text. An unterminated construct drops the rest
 * instead of rescanning for a terminator that never comes. */
export function stripTags(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { out += html.slice(i); break; }
    out += html.slice(i, lt) + ' ';
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9);
      if (end < 0) break;
      out += html.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    const tok = markupAt(html, lt);
    if (!tok) { out += '<'; i = lt + 1; continue; }
    i = tok.end;
  }
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

/* ---------------- XHTML -> blocks ---------------- */

export interface Block {text: string; heading: number; ids: string[];
  /** Illustration (build 14): img src as written + alt text.
   * Resolution/caps happen in parseEpub against the zip. */
  image?: {src: string; alt: string}}
const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'li', 'ul',
  'ol', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td',
  'th', 'tr', 'figcaption', 'figure', 'header', 'footer', 'main',
  'aside', 'dt', 'dd', 'caption']);
const SKIP_TAGS = new Set(['head', 'script', 'style', 'svg', 'rt', 'rp',
  'title', 'noscript']);

/** Linear XHTML scan: block elements delimit passages, headings are
 * tagged, element ids ride along (TOC anchors point at them). Inline
 * markup contributes its text only. Ruby annotations (rt/rp) are
 * skipped so furigana never pollutes the reading text. */
export function xhtmlBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let blockChars = 0;
  let buf = '';
  let heading = 0;
  let ids: string[] = [];
  let skipDepth = 0;
  const flush = () => {
    const text = decodeEntities(buf)
      .replace(/[ \t\r\n\f\v ]+/g, ' ')
      // Spaces introduced by line breaks inside CJK text are not words.
      .replace(/([㐀-鿿豈-﫿぀-ヿ가-힯，。；：！？、）」』]) ([㐀-鿿豈-﫿぀-ヿ가-힯，。；：！？、（「『])/g, '$1$2')
      .trim();
    if (text && /[\p{L}\p{N}]/u.test(text)) {
      // Bound block amplification inside one document too (NO-GO
      // round 4): millions of tiny <p>a</p> blocks must fail by
      // name while scanning, not after building every block
      // object for the passage caps in parseEpub to reject. Every
      // block becomes at least one passage, so the passage caps
      // are the right per-document bounds as well.
      if (blocks.length >= MAX_PASSAGES)
        throw new Error(`EPUB: too many passages (cap ${MAX_PASSAGES})`);
      blockChars += text.length;
      if (blockChars > MAX_PASSAGE_CHARS)
        throw new Error(
          `EPUB: book text too large ` +
          `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
      blocks.push({text, heading, ids});
      heading = 0; ids = [];
    }
    // Pending anchor ids (NO-GO round 6): an id on an empty
    // element (<section id="ch2"><h1>…, <div id="x"></div><p>…,
    // <p><a id="x"></a></p><p>…) belongs to the NEXT text block —
    // TOC anchors point at exactly those. The old flush reset
    // ids on every empty block, losing the anchor before the
    // chapter text arrived. Ids clear only when a block emits;
    // an empty heading does not make the next block a heading.
    else heading = 0;
    buf = '';
  };
  // Manual single-pass scan (NO-GO round 2): the old token regex
  // rescanned to EOF for every unclosed comment/CDATA/tag, which is
  // quadratic on adversarial chapters ('<span ' repeated hung it).
  // Here every index only moves forward; an unterminated construct
  // is treated as text or dropped once, never rescanned.
  let i = 0;
  // Once a terminator search fails, no later construct of that kind
  // can close either — remember it instead of rescanning to EOF
  // for every repeated opener ('<!--' x 50000 was quadratic).
  let noCommentEnd = false;
  let noCdataEnd = false;
  let noPiEnd = false;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { if (!skipDepth) buf += html.slice(i); break; }
    if (lt > i && !skipDepth) buf += html.slice(i, lt);
    if (html.startsWith('<!--', lt)) {
      const end = noCommentEnd ? -1 : html.indexOf('-->', lt + 4);
      if (end < 0) {
        noCommentEnd = true;
        if (!skipDepth) buf += '<!--';
        i = lt + 4;
      } else i = end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = noCdataEnd ? -1 : html.indexOf(']]>', lt + 9);
      if (end < 0) {
        noCdataEnd = true;
        if (!skipDepth) buf += '<![CDATA[';
        i = lt + 9;
      }
      else {
        if (!skipDepth) buf += html.slice(lt + 9, end);
        i = end + 3;
      }
      continue;
    }
    if (html.startsWith('<?', lt)) {
      const end = noPiEnd ? -1 : html.indexOf('?>', lt + 2);
      if (end < 0) {
        noPiEnd = true;
        if (!skipDepth) buf += '<?';
        i = lt + 2;
      } else i = end + 2;
      continue;
    }
    if (html.startsWith('<!', lt)) { // DOCTYPE/declarations, subset-aware
      i = markupAt(html, lt)?.end ?? html.length;
      continue;
    }
    let j = lt + 1;
    const closing = html[j] === '/';
    if (closing) j++;
    const nameStart = j;
    while (j < html.length && /[\w:.-]/.test(html[j])) j++;
    const rawName = html.slice(nameStart, j);
    if (!/^[a-zA-Z]/.test(rawName)) {
      if (!skipDepth) buf += '<';
      i = lt + 1;
      continue;
    }
    // Tag end: quote-aware forward scan to '>'.
    let quote = '';
    let gt = -1;
    for (let k = j; k < html.length; k++) {
      const c = html[k];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') { gt = k; break; }
    }
    if (gt < 0) {
      // Unterminated tag(s) to EOF: keep the words, drop the '<'s.
      if (!skipDepth) buf += html.slice(lt).replace(/</g, ' ');
      break;
    }
    const attrs = html.slice(j, gt);
    i = gt + 1;
    const tag = rawName.toLowerCase().split(':').pop() ?? '';
    if (SKIP_TAGS.has(tag)) {
      if (!closing && !/\/\s*$/.test(attrs)) skipDepth++;
      else if (closing && skipDepth) skipDepth--;
      continue;
    }
    if (skipDepth) continue;
    if (tag === 'br') { buf += ' '; continue; }
    if (tag === 'img' && !closing) {
      // Illustration block: flush pending text, emit the image
      // as its own block (alt = caption). Bounded per document.
      flush();
      const src = attr(attrs, 'src') ?? '';
      const alt = decodeEntities(attr(attrs, 'alt') ?? '')
        .replace(/\s+/g, ' ').trim().slice(0, 500);
      if (src && blocks.length < MAX_PASSAGES)
        blocks.push({text: alt, heading: 0, ids,
          image: {src, alt}});
      ids = [];
      continue;
    }
    const id = attr(attrs, 'id');
    if (BLOCK_TAGS.has(tag)) {
      flush();
      if (!closing) {
        if (/^h[1-6]$/.test(tag)) heading = Number(tag[1]);
        if (id && ids.length < 1024) ids.push(id);
      }
    } else if (id && !closing && ids.length < 1024) ids.push(id);
  }
  flush();
  return blocks;
}

/** Split an over-long block at sentence boundaries so passage refs
 * stay passage-sized (pagination splits further as needed). */
export function splitLong(text: string, max = 1500): string[] {
  if (text.length <= max) return [text];
  // Index-based: slicing the remainder each chunk copies O(n) per
  // chunk, quadratic on a megabyte single-paragraph block.
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > max) {
    // Search only this chunk's window: lastIndexOf on the whole
    // text scans back to position 0 for every absent separator,
    // quadratic on a long block with no sentence punctuation.
    const window = text.slice(start, start + max + 2);
    let cut = -1;
    for (const sep of ['。', '！', '？', '. ', '! ', '? ', '；', '; ']) {
      const at = window.lastIndexOf(sep, max);
      if (at >= 0 && at + sep.length > cut) cut = at + sep.length;
    }
    if (cut < max / 3) cut = max;
    parts.push(text.slice(start, start + cut).trim());
    start += cut;
    while (start < text.length && /\s/.test(text[start])) start++;
  }
  const rest = text.slice(start).trim();
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

/* ---------------- OPF / EPUB ---------------- */

/** Two independent 32-bit hashes (FNV-1a + djb2 variant) as one
 * ~64-bit base36 token: a single 32-bit hash collides by birthday
 * at library scale and is trivially craftable. */
function hashSlug(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}
export function importedSlug(prefix: string,
  title: string, identifier: string, contentHash: string,
): string {
  const base = title.toLowerCase().normalize('NFKD')
    .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 48) || 'book';
  // Content hash in the slug (NO-GO round 6): title+identifier
  // alone collided for distinct books with no identifier, a
  // shared/duplicated identifier, or the same title — the second
  // import silently overwrote the first and conflated progress.
  // Hashing the passage text keeps the same book stable across
  // re-imports from any source (progress keyed by slug) while a
  // different text is a different book. Honestly: a revised
  // edition with changed text imports as its own book rather
  // than updating in place.
  return `${prefix}-${base}-${hashSlug(identifier || title)}-${contentHash}`;
}
/** Hash of the book's readable content (passage texts in order,
 * length-prefixed so boundaries cannot be shifted to collide). */
export function contentHashOf(passages: Passage[], field: 'zh' | 'en'): string {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 = (Math.imul(h2, 33) ^ c) >>> 0;
    }
  };
  for (const p of passages) {
    const text = p[field] ?? '';
    feed(`${text.length}:`);
    feed(text);
    feed('\n');
  }
  return h1.toString(36) + h2.toString(36);
}

function base64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    out += chars[a >> 2] + chars[((a & 3) << 4) | (b >> 4)] +
      (i + 1 < bytes.length ? chars[((b & 15) << 2) | (c >> 6)] : '=') +
      (i + 2 < bytes.length ? chars[c & 63] : '=');
  }
  return out;
}

interface TocEntry {doc: string; fragment: string; title: string}
/** Split a TOC href into document + fragment, decoding the
 * fragment the way resolvePath decodes the document (entity- and
 * percent-encoded anchors must match the raw element id). */
function splitHref(href: string): [string, string] {
  const at = href.indexOf('#');
  if (at < 0) return [href, ''];
  let fragment = decodeEntities(href.slice(at + 1));
  try { fragment = decodeURIComponent(fragment); } catch { /* raw */ }
  return [href.slice(0, at), fragment];
}

/** Parse an EPUB file into an installable BookPackage. `source` is
 * where it came from (URL or file name) for display/update rules. */
export function parseEpub(bytes: Uint8Array, source: string): BookPackage {
  const files = unzip(bytes);
  // Case-insensitive entry lookup, built once (NO-GO round 3):
  // some EPUBs store entries whose case differs from the OPF/
  // container references, so a miss falls back to a lowercase map.
  // The old fallback rescanned (and re-lowercased) every entry on
  // every get() — a spine flood of missing files (8000 itemrefs x
  // 4000 entries) was quadratic and hung import for seconds. This
  // map is O(entries) to build and O(1) per get. Exact match wins;
  // among case variants the first stored entry wins, as the old
  // linear find did.
  const filesByLowerCase = new Map<string, Uint8Array>();
  for (const [name, data] of files) {
    const lower = name.toLowerCase();
    if (!filesByLowerCase.has(lower)) filesByLowerCase.set(lower, data);
  }
  const get = (name: string) => files.get(name) ??
    filesByLowerCase.get(name.toLowerCase());
  // DRM: META-INF/rights.xml is an Adobe DRM license; encryption.xml
  // lists encrypted resources. Font obfuscation (IDPF/Adobe font
  // embedding algorithms over font files only) is not content DRM
  // and imports fine — the reader uses system fonts. Anything else
  // encrypted (content documents, OPF, images, unknown algorithms)
  // is rejected by name instead of importing as garbage text.
  if (get('META-INF/rights.xml'))
    throw new Error('EPUB is DRM-protected (META-INF/rights.xml); ' +
      'Threadbound cannot import DRM books');
  const metadataText = (raw: Uint8Array, label: string): string => {
    if (raw.length > MAX_METADATA_BYTES)
      throw new Error(
        `EPUB: ${label} larger than ${MAX_METADATA_BYTES / 1048576} MB metadata cap`);
    return decodeText(raw);
  };
  const encryption = get('META-INF/encryption.xml');
  if (encryption) {
    const xml = metadataText(encryption, 'META-INF/encryption.xml');
    const FONT_ALGORITHMS = new Set([
      'http://www.idpf.org/2008/embedding',
      'http://ns.adobe.com/pdf/enc#RC',
    ]);
    const blocks = pairedTagBlocks(xml, 'EncryptedData', {
      cap: MAX_ENCRYPTED_ENTRIES,
      tooMany: `EPUB: too many EncryptedData entries in ` +
        `META-INF/encryption.xml (cap ${MAX_ENCRYPTED_ENTRIES})`,
      malformed: 'EPUB: malformed META-INF/encryption.xml',
    });
    // No EncryptedData blocks = nothing encrypted. (A commented-
    // out or CDATA-quoted EncryptedData spelling is not a block —
    // the scanner skips XML noise, NO-GO round 6.)
    for (const block of blocks) {
      const method = findOpenTag(block.content, 'EncryptionMethod', 0,
        'EPUB: malformed META-INF/encryption.xml');
      const algorithm = (method && attr(method.attrs, 'Algorithm')) ?? '';
      const ref = findOpenTag(block.content, 'CipherReference', 0,
        'EPUB: malformed META-INF/encryption.xml');
      let uri = (ref && attr(ref.attrs, 'URI')) ?? '';
      try { uri = decodeURIComponent(uri); } catch { /* keep raw */ }
      uri = uri.replace(/^\//, '');
      const fontOnly = FONT_ALGORITHMS.has(algorithm) &&
        /\.(ttf|otf|woff2?|ttc)$/i.test(uri);
      if (!fontOnly)
        throw new Error(
          `EPUB is DRM-protected (encrypted ${uri || 'resource'} ` +
          `in META-INF/encryption.xml); Threadbound cannot import DRM books`);
    }
  }
  const container = get('META-INF/container.xml');
  if (!container) throw new Error('Not an EPUB (no META-INF/container.xml)');
  const rootfile = findOpenTag(
    metadataText(container, 'META-INF/container.xml'), 'rootfile', 0,
    'EPUB: malformed META-INF/container.xml');
  const opfPath = rootfile && attr(rootfile.attrs, 'full-path');
  if (!opfPath || !get(opfPath))
    throw new Error('EPUB container points at a missing package document');
  const opf = metadataText(get(opfPath)!, 'package document (OPF)');
  const dc = (name: string) => {
    const content = firstTagContent(opf, name);
    return content === null ? '' : stripTags(content);
  };
  const title = dc('title').slice(0, 300) || 'Untitled';
  const author = dc('creator').slice(0, 200);
  const language = (dc('language') || 'en').toLowerCase().slice(0, 35);
  const identifier = dc('identifier').slice(0, 500);
  const description = dc('description');
  // Series/manga stack identity: calibre:series (+series_index)
  // or EPUB3 belongs-to-collection (+group-position).
  const metaContent = (names: string[]) => {
    for (const tag of openTags(opf, 'meta', {
        cap: MAX_OPF_TAGS, tooMany: 'EPUB: too many <meta> tags',
        malformed: 'EPUB: malformed package document (OPF)'})) {
      const name = (attr(tag.attrs, 'name') ??
        attr(tag.attrs, 'property') ?? '').toLowerCase();
      if (names.includes(name)) {
        const c = attr(tag.attrs, 'content');
        if (c) return c.slice(0, 300);
      }
    }
    return '';
  };

  interface Item {id: string; href: string; path: string; type: string; props: string}
  const items = new Map<string, Item>();
  const opfTagOpts = (name: string) => ({
    cap: MAX_OPF_TAGS,
    tooMany: `EPUB: too many <${name}> tags in package document ` +
      `(cap ${MAX_OPF_TAGS})`,
    malformed: 'EPUB: malformed package document (OPF)',
  });
  for (const tag of openTags(opf, 'item', opfTagOpts('item'))) {
    const id = attr(tag.attrs, 'id') ?? '';
    const href = attr(tag.attrs, 'href') ?? '';
    if (id && href) items.set(id, {id, href,
      path: resolvePath(opfPath, href),
      type: attr(tag.attrs, 'media-type') ?? '',
      props: attr(tag.attrs, 'properties') ?? ''});
  }
  const spine: Item[] = [];
  const spineTag = findOpenTag(opf, 'spine', 0,
    'EPUB: malformed package document (OPF)');
  for (const tag of openTags(opf, 'itemref', opfTagOpts('itemref'))) {
    if ((attr(tag.attrs, 'linear') ?? '').toLowerCase() === 'no') continue;
    const item = items.get(attr(tag.attrs, 'idref') ?? '');
    if (item) spine.push(item);
  }
  if (!spine.length) throw new Error('EPUB has an empty spine');

  // Table of contents: EPUB3 nav document, else NCX (spine toc attr
  // or the application/x-dtbncx+xml manifest item).
  const toc: TocEntry[] = [];
  const navItem = [...items.values()].find(i => /\bnav\b/.test(i.props));
  if (navItem && get(navItem.path)) {
    const nav = metadataText(get(navItem.path)!, 'navigation document');
    // The toc <nav> section if present (landmarks/page-list links
    // are not chapters), else the whole document. Forward scan
    // only: an unclosed toc nav runs to EOF, never a rescan.
    let tocNav = nav;
    for (let from = 0;;) {
      const open = findOpenTag(nav, 'nav', from,
        'EPUB: malformed navigation document');
      if (!open) break;
      const type = attr(open.attrs, 'type') ?? '';
      if (/\btoc\b/.test(type)) {
        const close = findCloseTag(nav, 'nav', open.end);
        tocNav = nav.slice(open.end, close ? close.start : nav.length);
        break;
      }
      from = open.end;
    }
    for (const block of pairedTagBlocks(tocNav, 'a', {
      cap: MAX_TOC_ENTRIES,
      tooMany: `EPUB: table of contents too large ` +
        `(cap ${MAX_TOC_ENTRIES} entries)`,
      malformed: 'EPUB: malformed navigation document',
    })) {
      const href = attr(block.attrs, 'href') ?? '';
      const [doc, fragment = ''] = splitHref(href);
      const label = stripTags(block.content).slice(0, 300);
      if (label && doc)
        toc.push({doc: resolvePath(navItem.path, doc), fragment, title: label});
    }
  }
  if (!toc.length) {
    const ncxId = spineTag && attr(spineTag.attrs, 'toc');
    const ncx = (ncxId && items.get(ncxId)) ||
      [...items.values()].find(i => i.type.includes('dtbncx'));
    if (ncx && get(ncx.path)) {
      const xml = metadataText(get(ncx.path)!, 'NCX document');
      // navPoints nest, so each point's label/content are read from
      // the slice up to the next navPoint open (in well-formed NCX
      // they precede any child point). Slices partition the
      // document, so the scan stays linear however many points are
      // missing their label/content — the old triple-lazy regex
      // rescanned to EOF per point.
      const points = openTags(xml, 'navPoint', {
        cap: MAX_TOC_ENTRIES,
        tooMany: `EPUB: table of contents too large ` +
          `(cap ${MAX_TOC_ENTRIES} entries)`,
        malformed: 'EPUB: malformed NCX document',
      });
      points.forEach((point, idx) => {
        const slice = xml.slice(point.end,
          idx + 1 < points.length ? points[idx + 1].start : xml.length);
        const labelText = firstTagContent(slice, 'text');
        const content = findOpenTag(slice, 'content', 0,
          'EPUB: malformed NCX document');
        const href = (content && attr(content.attrs, 'src')) ?? '';
        const [doc, fragment = ''] = splitHref(href);
        const label = labelText === null ? '' : stripTags(labelText).slice(0, 300);
        if (label && doc)
          toc.push({doc: resolvePath(ncx.path, doc), fragment, title: label});
      });
    }
  }
  const tocByAnchor = new Map<string, string>();
  for (const t of toc) if (t.fragment)
    tocByAnchor.set(`${t.doc.toLowerCase()}#${t.fragment}`, t.title);
  const tocByDoc = new Map<string, string>();
  for (const t of toc) {
    const docKey = t.doc.toLowerCase();
    if (!tocByDoc.has(docKey)) tocByDoc.set(docKey, t.title);
  }

  // Cover: cover-image property, else <meta name="cover" content=id>.
  let coverUrl: string | undefined;
  const coverMeta = openTags(opf, 'meta', opfTagOpts('meta'))
    .find(tag => attr(tag.attrs, 'name') === 'cover');
  const coverItem = [...items.values()].find(i => /\bcover-image\b/.test(i.props)) ||
    (coverMeta ? items.get(attr(coverMeta.attrs, 'content') ?? '') : undefined);
  if (coverItem) {
    const img = get(coverItem.path);
    const declared = (coverItem.type ?? '').toLowerCase()
      .split(';')[0].trim();
    const mime = ['image/png', 'image/jpeg', 'image/gif',
      'image/webp'].includes(declared) ? declared
      : /\.png$/i.test(coverItem.path) ? 'image/png'
      : /\.gif$/i.test(coverItem.path) ? 'image/gif'
      : /\.webp$/i.test(coverItem.path) ? 'image/webp'
      : 'image/jpeg';
    if (img && img.length <= MAX_COVER_BYTES)
      coverUrl = `data:${mime};base64,${base64(img)}`;
  }

  const cjk = /^(zh|ja|ko)/.test(language);
  const field: 'zh' | 'en' = cjk ? 'zh' : 'en';
  const passages: Passage[] = [];
  const chapters: {id: string; title: string; passages: number}[] = [];
  const startChapter = (chapterTitle: string) => {
    if (chapters.length >= MAX_TOC_ENTRIES)
      throw new Error(
        `EPUB: too many chapters (cap ${MAX_TOC_ENTRIES})`);
    chapters.push({id: `ch${chapters.length + 1}`,
      title: (chapterTitle || `Chapter ${chapters.length + 1}`).slice(0, 300),
      passages: 0});
  };
  let totalPassageChars = 0;
  let imageCount = 0;
  let imageBytes = 0;
  const pushPassage = (text: string, image?: string) => {
    if (passages.length >= MAX_PASSAGES)
      throw new Error(`EPUB: too many passages (cap ${MAX_PASSAGES})`);
    // Total emitted text is bounded before storing (NO-GO round
    // 4): passage count alone allowed 250000 x 1500 characters.
    // Image data URIs count too (NO-GO build 14): stored-book
    // reload guards text+image against the same cap, so an
    // import that ignores image chars installs then vanishes.
    totalPassageChars += text.length + (image?.length ?? 0);
    if (totalPassageChars > MAX_PASSAGE_CHARS)
      throw new Error(
        `EPUB: book text too large ` +
        `(cap ${MAX_PASSAGE_CHARS} passage characters)`);
    if (!chapters.length) startChapter('');
    const ch = chapters[chapters.length - 1];
    ch.passages++;
    passages.push({id: `${ch.id}-p${String(ch.passages).padStart(3, '0')}`,
      ...(text ? {[field]: text} : {}),
      ...(image ? {image} : {})});
  };
  const CJK_CHAPTER = /^第[一二三四五六七八九十百千零〇0-9]+[回章節节卷]/;

  // Spine documents, resolved to stored entries. Dedupe is by
  // resolved entry identity, not by href spelling: duplicate
  // itemrefs, aliased manifest items (./ch1.xhtml, %63h1.xhtml),
  // and case-variant references all resolve through get() to the
  // same Uint8Array, so a repeated document is decoded/scanned
  // once and its blocks reused. Content is NOT deduped — each
  // spine occurrence still emits its passages (a legitimately
  // repeated chapter keeps both copies) — but every occurrence
  // counts toward the spine-byte and passage-char caps below, so
  // a repeat flood fails by name instead of amplifying. Distinct
  // entries that differ only by case stay distinct (exact match
  // in get() returns a different object). Only documents the
  // spine actually repeats are cached, so single-use chapters
  // are not retained after emission.
  const navRaw = navItem ? get(navItem.path) : undefined;
  const spineRaw = (item: Item): Uint8Array | undefined => {
    if (!/xhtml|html|xml/.test(item.type) && !/\.x?html?$/i.test(item.path))
      return undefined;
    const raw = get(item.path);
    if (!raw || (navRaw && raw === navRaw)) return undefined; // TOC doc
    return raw;
  };
  const spineUseCount = new Map<Uint8Array, number>();
  for (const item of spine) {
    const raw = spineRaw(item);
    if (raw) spineUseCount.set(raw, (spineUseCount.get(raw) ?? 0) + 1);
  }
  const repeatedBlocks = new Map<Uint8Array, Block[]>();
  const typeByPath = new Map<string, string>();
  const typeByLowerPath = new Map<string, string>();
  for (const i of items.values()) {
    if (!typeByPath.has(i.path)) typeByPath.set(i.path, i.type);
    const k = i.path.toLowerCase();
    if (!typeByLowerPath.has(k)) typeByLowerPath.set(k, i.type);
  }
  // Cover identity by resolved entry (NO-GO b14 r5): exact path,
  // or case-variant path resolving to the same zip entry as the
  // cover. A distinct case-variant entry is not the cover.
  const isCoverImage = (imgPath: string): boolean => {
    if (!coverItem) return false;
    if (imgPath === coverItem.path) return true;
    if (imgPath.toLowerCase() !== coverItem.path.toLowerCase())
      return false;
    const a = get(imgPath);
    return a !== undefined && a === get(coverItem.path);
  };
  let spineProcessedBytes = 0;
  for (const item of spine) {
    const raw = spineRaw(item);
    if (!raw) continue;
    // Counted before decoding, repeats included: past the cap the
    // document is never scanned, however it was reached.
    spineProcessedBytes += raw.length;
    if (spineProcessedBytes > MAX_SPINE_PROCESSED_BYTES)
      throw new Error(
        `EPUB: spine documents too large ` +
        `(cap ${MAX_SPINE_PROCESSED_BYTES / 1048576} MB processed, ` +
        `repeats counted)`);
    let blocks = repeatedBlocks.get(raw);
    if (!blocks) {
      blocks = xhtmlBlocks(decodeText(raw));
      if ((spineUseCount.get(raw) ?? 0) > 1)
        repeatedBlocks.set(raw, blocks);
    }
    if (!blocks.length) continue; // cover/title-image page
    // Cover-only spine doc: its img is the library cover; the
    // doc must not mint a spurious first chapter (NO-GO b14).
    if (coverItem && blocks.every(b => b.image &&
        isCoverImage(resolvePath(item.path, b.image.src))))
      continue;
    let docChapterStarted = false;
    for (const block of blocks) {
      const tocTitle = block.ids
        .map(id => tocByAnchor.get(`${item.path.toLowerCase()}#${id}`)).find(Boolean);
      const headingStart = (block.heading === 1 || block.heading === 2) &&
        block.text.length <= 120;
      const cjkStart = block.text.length <= 48 && CJK_CHAPTER.test(block.text);
      if (tocTitle || headingStart || cjkStart) {
        // A chapter break only counts once the current chapter has
        // content; leading headings title the first chapter instead
        // of minting an empty one before it.
        if (!chapters.length || chapters[chapters.length - 1].passages > 0)
          startChapter(tocTitle || block.text);
        else if (tocTitle || headingStart)
          chapters[chapters.length - 1].title = tocTitle || block.text;
        docChapterStarted = true;
      } else if (!docChapterStarted && !chapters.length) {
        startChapter(tocByDoc.get(item.path.toLowerCase()) ?? '');
        docChapterStarted = true;
      }
      if (block.image) {
        // Illustration: resolve against the document, cap count/
        // per-image/aggregate; oversized/missing/SVG/cover images
        // skip (caption still reads), never fail the book. The
        // cover image itself is the library cover, not a passage
        // (a cover spine doc must not mint a spurious chapter).
        const imgPath = resolvePath(item.path, block.image.src);
        const isCover = isCoverImage(imgPath);
        const raw = !isCover && imageCount < 256 &&
          imageBytes < 6 * 1024 * 1024 ? get(imgPath) : undefined;
        const declared = (typeByPath.get(imgPath) ??
          typeByLowerPath.get(imgPath.toLowerCase()) ?? '')
          .toLowerCase().split(';')[0].trim();
        const mime = ['image/png', 'image/jpeg', 'image/gif',
          'image/webp'].includes(declared) ? declared
          : /\.png$/i.test(imgPath) ? 'image/png'
          : /\.gif$/i.test(imgPath) ? 'image/gif'
          : /\.webp$/i.test(imgPath) ? 'image/webp'
          : /\.jpe?g$/i.test(imgPath) ? 'image/jpeg' : '';
        if (raw && mime && raw.length <= MAX_COVER_BYTES &&
            imageBytes + raw.length <= 6 * 1024 * 1024) {
          imageCount++;
          imageBytes += raw.length;
          pushPassage(block.text,
            `data:${mime};base64,${base64(raw)}`);
        } else if (block.text && !isCover) pushPassage(block.text);
        continue;
      }
      for (const part of splitLong(block.text)) pushPassage(part);
    }
  }
  // Drop trailing empty chapters (a final TOC anchor with no text).
  while (chapters.length > 1 && chapters[chapters.length - 1].passages === 0)
    chapters.pop();
  if (!passages.length)
    throw new Error('EPUB contains no readable passages (DRM?)');

  return {
    meta: {
      slug: importedSlug('epub', title, identifier, contentHashOf(passages, field)),
      title,
      subtitle: author || undefined,
      author: author || undefined,
      kind: 'epub',
      languagePair: [language],
      version: 1,
      chapters,
      demoText: (passages.find(p => p[field])?.[field] ?? '').slice(0, 120),
      // Annotations are a reader capability, not book data: imported
      // books get the same rail surface packaged books declare.
      plugins: [{id: 'annotations',
        capabilities: ['anchored-overlays', 'data-store', 'drawer-panel', 'export'],
        rail: {icon: 'comment', label: 'Annotations', panel: 'notes'}}],
      ...(description ? {note: description.slice(0, 280)} : {}),
      ...(() => {
        const seriesTitle = metaContent(
          ['calibre:series', 'belongs-to-collection']);
        if (!seriesTitle) return {};
        const idx = parseFloat(metaContent(
          ['calibre:series_index', 'group-position']));
        return {series: {
          id: seriesTitle.toLowerCase()
            .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
            .replace(/^-|-$/g, '').slice(0, 200) || 'series',
          title: seriesTitle,
          ...(Number.isFinite(idx)
            ? {volume: String(idx), order: idx} : {})}};
      })(),
    },
    passages,
    spans: [],
    views: [],
    source,
    sourceKind: 'epub',
    coverUrl,
  };
}

export function isEpubBytes(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    bytes[2] === 0x03 && bytes[3] === 0x04;
}
