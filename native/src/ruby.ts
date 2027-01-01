// Native ruby annotation (build 16): per-character readings above
// the base text, mirroring web RubyText.tsx (gifted by Jurmarcus
// Allen via Konata). Astryx RN has no ruby primitive (catalog
// checked: no Ruby component; HStack wrap exists), so the reader
// composes Astryx HStack wrap + token-colored RNText cells —
// custom layout, library tokens. This module is the single source
// of truth for cell geometry: App.tsx renders exactly these
// widths/heights and paginate.ts estimates with them, so the
// never-cutoff gate models the real layout, not a parallel guess.
// Pure module: validate.py compiles and fixture-checks it.
import type {Passage, RubySegment} from './types';

/** Reading size as a fraction of base size (web <rt> default). */
export const RUBY_RATIO = 0.5;
/** Reading line box, in reading-size ems. */
export const RUBY_READING_LINE = 1.25;
/** Base line box in base ems when ruby is on (plain zh is 1.65;
 * the reading row supplies the inter-line breathing instead). */
export const RUBY_BASE_LINE = 1.4;
/** Total ruby line height in base ems (before lineSpacing). */
export const RUBY_LINE_EMS =
  RUBY_RATIO * RUBY_READING_LINE + RUBY_BASE_LINE; // 2.025
/** Horizontal breathing inside a cell (dp, split both sides) so
 * adjacent readings never touch. Estimator includes it. */
export const RUBY_CELL_PAD = 2;
/** Atomic cell/unit width cap (dp): narrowest real inner
 * column (360dp, margin 40, margin passage = 144dp). */
export const MAX_RUBY_CELL_WIDTH = 140;

export function rubyReadingSize(baseSize: number,
    readingSize?: number): number {
  return readingSize !== undefined && Number.isFinite(readingSize)
    ? Math.max(1, readingSize) : baseSize * RUBY_RATIO;
}
export function rubyLineHeight(baseSize: number,
    lineSpacing = 1, readingSize?: number): number {
  return (baseSize * RUBY_BASE_LINE +
    rubyReadingSize(baseSize, readingSize) * RUBY_READING_LINE) *
    lineSpacing;
}

/** Upper-bound rendered width of a reading string at reading
 * size: Latin/diacritic glyphs in SF/Noto italic average well
 * under 0.55em; wide letters (m/w) bounded at 0.85em. The cell
 * is sized to this bound and the reading text is single-line
 * centered, so a reading can never overflow its cell. */
export function rubyReadingWidth(reading: string,
    baseSize: number, readingSize?: number): number {
  let ems = 0;
  for (const ch of reading)
    ems += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1
      : ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W'
        ? 0.85 : 0.55;
  return ems * rubyReadingSize(baseSize, readingSize);
}

/** Base-text width bound: CJK/fullwidth glyphs are exactly 1em;
 * other glyphs bounded at 0.6em (punctuation is narrower). */
const WIDE_PUNCT = new Set([...'—─…·「」『』（）【】〈〉《》']);
export function rubyBaseWidth(text: string,
    baseSize: number): number {
  let ems = 0;
  for (const ch of text)
    ems += (ch.codePointAt(0) ?? 0) >= 0x2e80 ||
      WIDE_PUNCT.has(ch) ? 1 : 0.6;
  return ems * baseSize;
}

/** Kinsoku wrap units (validator NO-GO rounds 1-2): a segment
 * starting with closing punctuation glues to the previous cell;
 * a segment ending with opening punctuation glues to the next
 * (mixed segments like ：「 do both). Units are capped at 4 base
 * characters so a pathological punctuation chain can never mint
 * an atomic row wider than the narrowest column — chains break
 * (kinsoku yields to never-cutoff, gate #1). Renderer and
 * estimator wrap the same units. */
const CLOSING = new Set([...'，。、；：？！」』）】〉》·…—─﹔”’〕〗％｡､.,;:?!)]}%']);
const OPENING = new Set([...'「『（【〈《([{“‘']);
export const MAX_RUBY_UNIT_CHARS = 4;
/** Atomic unit width cap (dp): narrowest real inner column. */
export const MAX_RUBY_UNIT_WIDTH = MAX_RUBY_CELL_WIDTH;
export function rubyWrapUnits(
    segments: RubySegment[], baseSize = 20,
    readingSize?: number): RubySegment[][] {
  const units: RubySegment[][] = [];
  let openEnded = false; // last unit ends with opening punct
  const unitChars = (u: RubySegment[]) =>
    u.reduce((n, x) => n + x.text.length, 0);
  for (const seg of segments) {
    const chars = [...seg.text];
    const startsClosing = CLOSING.has(chars[0] ?? '');
    const endsOpening = OPENING.has(chars[chars.length - 1] ?? '');
    const last = units[units.length - 1];
    const unitWidth = last ? last.reduce(
      (n, x) => n + rubyCellWidth(x, baseSize, readingSize), 0) : 0;
    if (last && (startsClosing || openEnded) &&
        unitChars(last) + seg.text.length <= MAX_RUBY_UNIT_CHARS &&
        unitWidth + rubyCellWidth(seg, baseSize, readingSize) <=
          MAX_RUBY_UNIT_WIDTH) {
      last.push(seg);
    } else {
      units.push([seg]);
    }
    openEnded = endsOpening;
  }
  return units;
}

/** Rendered cell width: widest of base/reading plus padding.
 * App.tsx sets this exact width; estimator wraps on it. */
export function rubyCellWidth(seg: RubySegment,
    baseSize: number, readingSize?: number): number {
  // Capped (validator NO-GO round 4): a legal 10-kana reading
  // at base 30 is 152dp uncapped; renderer shrinks the reading
  // to fit (adjustsFontSizeToFit), estimator shares this cap.
  return Math.min(MAX_RUBY_CELL_WIDTH,
    Math.max(rubyBaseWidth(seg.text, baseSize),
      seg.reading ? rubyReadingWidth(seg.reading, baseSize,
        readingSize) : 0)
      + RUBY_CELL_PAD);
}

/** Segments are usable only when they reconstruct the passage's
 * zh exactly — a drifted/mismatched layer falls back to the flat
 * py line instead of annotating the wrong characters. */
export function validRubySegments(p: Passage): boolean {
  if (!p.zh || !p.segments?.length) return false;
  let joined = '';
  let readings = 0;
  for (const s of p.segments) {
    joined += s.text;
    if (s.reading) readings++;
    if (joined.length > p.zh.length) return false;
  }
  return joined === p.zh && readings > 0;
}

/** Greedy cell wrap, mirroring flexWrap row layout: cells never
 * split; a cell wider than the column takes its own line (the
 * reading shrinks to fit via adjustsFontSizeToFit in the cell,
 * base glyph is 1em so it always fits a real column). */
export function estimateRubyLines(segments: RubySegment[],
    baseSize: number, columnWidth: number,
    maxLines?: number, readingSize?: number): number {
  if (!segments.length) return 0;
  const width = Math.max(40, columnWidth);
  let lines = 1;
  let cur = 0;
  for (const unit of rubyWrapUnits(segments, baseSize, readingSize)) {
    const w = unit.reduce(
      (n, seg) => n + rubyCellWidth(seg, baseSize, readingSize), 0);
    if (cur > 0 && cur + w > width) { lines++; cur = w; }
    else cur += w;
    if (maxLines !== undefined && lines > maxLines) return lines;
  }
  return lines;
}

/** Slice segments to the zh character range [start, end) for
 * pagination chunks. A segment straddling a boundary keeps its
 * reading on the part containing its first character only when
 * the whole segment is inside; a cut segment drops the reading
 * (never annotate a partial base) — flat py still carries it. */
export function sliceRubySegments(segments: RubySegment[],
    start: number, end: number): RubySegment[] {
  const out: RubySegment[] = [];
  let at = 0;
  for (const seg of segments) {
    const segStart = at;
    const segEnd = at + seg.text.length;
    at = segEnd;
    if (segEnd <= start || segStart >= end) continue;
    const a = Math.max(start, segStart) - segStart;
    const b = Math.min(end, segEnd) - segStart;
    const text = seg.text.slice(a, b);
    if (!text) continue;
    const whole = a === 0 && b === seg.text.length;
    out.push({text,
      ...(whole && seg.reading ? {reading: seg.reading} : {}),
      // A chunk starting mid-word opens a reveal group at its
      // first segment, so tap-to-reveal never merges two
      // unrelated partial words across a page boundary.
      ...(seg.wordStart || out.length === 0
        ? {wordStart: true} : {})});
  }
  return out;
}

export function rubySegmentsTextChars(
    segments: RubySegment[] | undefined): number {
  if (!segments) return 0;
  let n = 0;
  for (const s of segments)
    n += s.text.length + (s.reading?.length ?? 0);
  return n;
}

/** Word groups over ruby segments for tap-to-reveal pinyin
 * (HSK3 daily): a segment with wordStart opens a new word;
 * punctuation-only segments (no reading) attach to the word
 * before them, so tapping 学校。 reveals xuéxiào and the 。
 * stays blank. No wordStart data anywhere = every segment is
 * its own word (per-character reveal, the honest fallback).
 * Returns groups of segment indices, in order, covering all
 * segments exactly once. Pure + fixture-checked. */
export function rubyWordGroups(
    segments: RubySegment[]): number[][] {
  const groups: number[][] = [];
  // Precompute once: segments.some() inside the loop was
  // O(n^2) for books without wordStart data (sanguo) and ran
  // on every tap-to-reveal rerender (freeze, 2027-01-01).
  const hasWordStart = segments.some(s => s.wordStart);
  segments.forEach((seg, i) => {
    if (seg.wordStart || !groups.length ||
        (seg.reading && !hasWordStart))
      groups.push([i]);
    else groups[groups.length - 1].push(i);
  });
  return groups;
}

/** Pinyin display mode: 'tap' (hidden until a word is tapped,
 * HSK3 default), 'all', 'off'. The segmented setting stores
 * its human labels; legacy books declare the showPinyin
 * toggle instead and keep their meaning. */
export type PinyinMode = 'tap' | 'all' | 'off';
export const PINYIN_MODE_OPTIONS =
  ['Tap to reveal', 'All', 'Off'] as const;
export function pinyinModeOf(settings: {
    pinyinMode?: unknown; showPinyin?: unknown}): PinyinMode {
  if (settings.pinyinMode === 'Tap to reveal') return 'tap';
  if (settings.pinyinMode === 'All') return 'all';
  if (settings.pinyinMode === 'Off') return 'off';
  return settings.showPinyin === false ? 'off' : 'all';
}
