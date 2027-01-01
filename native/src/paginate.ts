// Epub-like pagination: layout from available space, not fixed counts.
// A "spread" is what one swipe shows: 1 page column folded, 2 page
// columns unfolded/wide. Passages flow column -> column -> next spread,
// filling each column by estimated rendered height at the current text
// size, so changing text size or folding/unfolding re-paginates.
import type {Passage} from './types';
import {
  estimateRubyLines, rubyLineHeight, sliceRubySegments,
  validRubySegments,
} from './ruby';

export interface ReaderLayout {
  columns: number;       // page columns per spread (1 folded, 2 unfolded)
  columnWidth: number;   // dp per page column
  measure: number;       // total text measure across the spread
  pad: number;
  gutter: number;
  railInset: number;     // dp reserved at the right for the glass rail
  contentWidth: number;  // safe width minus rail inset
  availableHeight: number; // dp of text height per column
  innerSideBySide: boolean; // zh|en inside a passage (single wide column)
  popoverWidth: number;  // phi-capped entity/span popover width
  sheetMeasure: number;  // phi-capped sheet content measure
}

/** Golden ratio: overlay widths derive from the page, never span it.
 * Popover <= 380dp, sheet content <= ~width/phi capped 560dp. */
export const PHI = 1.618;

export interface ReaderChrome {
  railInset?: number;    // glass rail width + margins (default 76)
  headerHeight?: number; // measured inline AppHeader height
  footerHeight?: number; // progress footer height
  marginWidth?: number;  // user page margin (dp, 12-40); default by width
}

/** Layout from the SAFE-AREA size (measured container, never raw window
 * dimensions — the Duo's right safe inset otherwise pushes the second
 * column off-screen). The rail's strip is reserved before the measure
 * is computed, so text can never run under the rail. */
export function readerLayout(width: number, height: number, columnMode?: string,
  chrome: ReaderChrome = {}): ReaderLayout {
  const railInset = chrome.railInset ?? 76;
  const contentWidth = Math.max(80, width - railInset);
  const columns = contentWidth >= 640 ? 2 : 1;
  const pad = chrome.marginWidth !== undefined
    ? Math.min(40, Math.max(12, chrome.marginWidth))
    : contentWidth < 500 ? 20 : 24;
  const gutter = columns === 2 ? 32 : 0; // Astryx Grid gap={8}
  // Cap the measure so lines stay readable on very wide screens;
  // a two-page spread gets roughly two book pages, not one wide page.
  const measure = Math.max(40, Math.min(contentWidth - pad * 2, columns === 2 ? 900 : 600));
  const columnWidth = (measure - gutter * (columns - 1)) / columns;
  const header = chrome.headerHeight ?? 64;
  const footer = chrome.footerHeight ?? 30;
  return {
    columns, columnWidth, measure, pad, gutter, railInset, contentWidth,
    // Safe height (dims are measured INSIDE SafeAreaView, so insets
    // are already excluded — subtracting them again was the build-10
    // Alice underfill suspicion; the real culprits were estimator
    // safety + the fill-split threshold, see below) minus measured
    // header, footer, and 8+8 page breathing room. Nothing else.
    availableHeight: Math.max(40, height - header - footer - 16),
    innerSideBySide: columns === 1 && contentWidth >= 600 && columnMode !== 'stacked',
    popoverWidth: Math.min(380, contentWidth / PHI),
    sheetMeasure: Math.min(560, width / PHI),
  };
}

// Approximate rendered width of a string in ems, calibrated per
// script (build 11, Alice columns ending ~60%): CJK glyphs are
// exactly full width; Latin prose in SF/Noto averages ~0.46em/char
// including spaces (measured on Alice text: Noto Sans 0.461, Noto
// Serif 0.469, DejaVu wide bound 0.498-0.504). The old table
// averaged 0.474 AND carried a blanket 1.16 safety multiplier —
// double-counted headroom that left columns ~75% full in actual
// rendering while the estimator reported ~0.94. This table averages
// ~0.455 on Alice; estimateLines greedy-wraps words/cells (no
// continuous-model line-end-waste blindness), so the per-script
// safety in estimatePassageHeight (en 1.12 / py 1.06 / zh 1.06)
// only covers font-width variance (wide serif via fontFactor),
// without starving typical fonts.
const CHAR_UNITS = (() => {
  const t = new Float32Array(128).fill(0.50);
  t[32] = 0.28;
  for (const ch of "ilj.,:;'|") t[ch.charCodeAt(0)] = 0.32;
  for (const ch of 'mwMW') t[ch.charCodeAt(0)] = 0.90;
  for (let c = 65; c <= 90; c++) if (t[c] === 0.50) t[c] = 0.68;
  return t;
})();
export function textUnits(text: string): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x2e80) units += 1;            // CJK / fullwidth
    else if (code < 128) units += CHAR_UNITS[code];
    else units += 0.50;
  }
  return units;
}

export function estimateLines(
  text: string, fontSize: number, columnWidth: number,
  maxLines?: number,
): number {
  if (!text) return 0;
  const width = Math.max(40, columnWidth);
  // Greedy word-wrap for EVERY script (build-11 validator NO-GO
  // rounds 1-2). Round 1: CJK glyphs are DISCRETE full-width
  // cells — a line holds floor(width / fontSize) glyphs, never a
  // fraction of one; the continuous model credited 10.96
  // glyphs/line at 24pt folded where only 10 fit. Round 2: Latin
  // has the same disease at narrow measures — words don't split
  // across lines, so line-end waste is real. The continuous model
  // undercounted Alice lines 19% and three-kingdoms 12% at folded
  // 24pt / margin 40 (inner 223dp), overflowing 9/19 and 5/63
  // columns in the actual-fill simulation despite the safety
  // factor. So: each CJK glyph is its own break opportunity and
  // Latin runs wrap as whole words. Token = word + its trailing
  // space(s), no hyphen/dash break credit: deliberately an upper
  // bound vs the renderer (which trims trailing space and breaks
  // after hyphens) — cutoff is gate #1. (Crediting those breaks
  // in a first cut still left TK folded 24 / margin 40 at 1/67
  // overflowing columns; the upper-bound tokenization + safety
  // brings every actual-fill cell to zero.)
  const capacity = Math.max(1, width / fontSize); // ems per line
  // Manual token scan with early exit (NO-GO round 9): regex
  // tokenization of 20k-char fields on every split iteration
  // made cold pagination 9-19s at legal long-passage shapes.
  // Token semantics unchanged: CJK glyph = own token, Latin
  // word + trailing spaces = one token.
  let total = 0;
  let lines = 1;
  let cur = 0;
  let wordW = 0;
  let inWord = false;
  const flushWord = (): boolean => {
    if (!inWord) return true;
    inWord = false;
    const w = wordW; wordW = 0;
    if (cur > 0 && cur + w > capacity) { lines++; cur = w; }
    else cur += w;
    while (cur > capacity) { lines++; cur -= capacity; }
    return maxLines === undefined || total + lines <= maxLines;
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) { // newline
      if (!flushWord()) return total + lines;
      total += lines; lines = 1; cur = 0;
      if (maxLines !== undefined && total > maxLines) return total;
      continue;
    }
    if (code >= 0x2e80) {
      if (!flushWord()) return total + lines;
      if (cur > 0 && cur + 1 > capacity) { lines++; cur = 1; }
      else cur += 1;
      while (cur > capacity) { lines++; cur -= capacity; }
      if (maxLines !== undefined && total + lines > maxLines)
        return total + lines;
      continue;
    }
    const isSpace = code === 32 || code === 9 || code === 13;
    if (isSpace && !inWord) {
      // Leading spaces form their own token (regex \s* attached
      // to preceding word; a space run alone is a word token).
      inWord = true; wordW = 0;
    }
    inWord = true;
    wordW += code < 128 ? CHAR_UNITS[code] : 0.50;
    if (!isSpace && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0x2e80 || next === 10) {
        if (!flushWord()) return total + lines;
      }
    }
    if (isSpace) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next !== 32 && next !== 9 && next !== 13) {
        if (!flushWord()) return total + lines;
      }
    }
  }
  flushWord();
  return total + lines;
}

export interface TypeSizes {
  zh: number; en: number; py: number;
  /** Ruby reading size: ratio of zh or absolute pt (per-language
   * sizes). Flat py line stays its own larger size below. */
  ruby: number;
}
export function typeSizes(textSize: number): TypeSizes {
  return {zh: textSize, en: Math.max(13, textSize - 0.5),
    py: Math.max(11.5, textSize - 3.5), ruby: textSize * 0.5};
}
export const TEXT_SIZE_IDS = ['zhTextSize', 'enTextSize',
  'pinyinSizeMode', 'pinyinRatio', 'pinyinTextSize'] as const;
export interface TextSizeSettings {
  zhTextSize?: unknown; textSize?: unknown; enTextSize?: unknown;
  pinyinSizeMode?: unknown; pinyinRatio?: unknown;
  pinyinTextSize?: unknown;
}
const clampNum = (v: unknown, lo: number, hi: number,
    fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, v)) : fallback;
/** Per-language sizes: zh is the base (legacy textSize migrates),
 * English is independent, pinyin ruby is a ratio of zh OR an
 * absolute pt size. `global` remembered defaults fill only keys
 * the book has not set itself (per-book wins). Flat pinyin line:
 * absolute mode uses the chosen pt; ratio mode keeps the
 * standalone-line size (zh-3.5) since a 0.5-ratio flat line
 * would be unreadably small. Pure + fixture-checked. */
const validSizeNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const validSizeMode = (v: unknown): string | undefined =>
  v === 'Ratio' || v === 'Absolute' ? v : undefined;
/** Effective pinyin mode: explicit per-book mode, else an
 * explicit per-book value implies its mode, else global.
 * Shared by resolver + settings panel so they never disagree. */
export function pinyinAbsolute(settings: TextSizeSettings,
    global: TextSizeSettings = {}): boolean {
  if (validSizeMode(settings.pinyinSizeMode) !== undefined)
    return settings.pinyinSizeMode === 'Absolute';
  if (validSizeNum(settings.pinyinTextSize) !== undefined &&
      validSizeNum(settings.pinyinRatio) === undefined)
    return true;
  if (validSizeNum(settings.pinyinRatio) !== undefined)
    return false;
  return validSizeMode(global.pinyinSizeMode) === 'Absolute';
}
export function resolveTypeSizes(
    settings: TextSizeSettings,
    global: TextSizeSettings = {}): TypeSizes {
  const valid = (k: keyof TextSizeSettings, v: unknown) =>
    k === 'pinyinSizeMode'
      ? (v === 'Ratio' || v === 'Absolute' ? v : undefined)
      : (typeof v === 'number' && Number.isFinite(v)
          ? v : undefined);
  const pick = (k: keyof TextSizeSettings) =>
    valid(k, settings[k]) ?? valid(k, global[k]);
  // Per-book legacy textSize beats global zh (validator NO-GO:
  // adjusting one book must not resize every pre-update book).
  const zh = clampNum(
    valid('zhTextSize', settings.zhTextSize) ??
    valid('textSize', settings.textSize) ??
    valid('zhTextSize', global.zhTextSize) ??
    valid('textSize', global.textSize), 14, 24, 17);
  const en = clampNum(pick('enTextSize'), 12, 24,
    Math.max(13, zh - 0.5));
  // An explicit per-book ratio/absolute value implies its mode
  // when the book has no mode key, so a later global mode switch
  // in another book cannot override this book's choice.
  const absolute = pinyinAbsolute(settings, global);
  const ruby = absolute
    ? clampNum(pick('pinyinTextSize'), 9, 20, zh * 0.5)
    : zh * clampNum(pick('pinyinRatio'), 0.35, 0.8, 0.5);
  const py = absolute ? ruby : Math.max(11.5, zh - 3.5);
  return {zh, en, py, ruby};
}
export function scaleTypeSizes(s: TypeSizes, f: number): TypeSizes {
  return {zh: s.zh * f, en: s.en * f, py: s.py * f, ruby: s.ruby * f};
}

export interface EstimateOpts {
  showPinyin: boolean; showEnglish: boolean; spanCount: number;
  /** Any margin widget (annotation Citation, bookmark, highlight
   * marker): reserves the margin column width + a height floor. */
  hasMargin: boolean;
  fontFactor?: number; marginHeight?: number;
  /** Line-spacing factor (0.85-1.3, default 1): scales every
   * line-height multiplier below, exactly as the reader renders. */
  lineSpacing?: number;
}
/** Margin-marker stack (validator NO-GO, build 9): the real rendered
 * heights at fontScale 1 — annotation Citation 20dp, bookmark /
 * highlight IconButton (sm) 28dp each, 6dp gaps between markers.
 * Markers carry no maxFontSizeMultiplier cap, so they scale with the
 * UNCAPPED Dynamic Type fontScale (reader text caps at 1.25; markers
 * do not). The floor must cover the whole stack or the absolutely
 * positioned, overflow-hidden margin container clips the last marker
 * (old floor: 48*min(3.5,fs)+6, +40*capped-fs for a third marker —
 * 54dp for two icons needing 62 at fs 1, 224dp for three markers
 * needing 308 at fs 3.5). Gaps are scaled too: a safe upper bound
 * (the rendered gap is a fixed 6dp). One derived value feeds the
 * margin container height, the passage minHeight, and the pagination
 * estimator, so all three agree by construction. */
export interface MarginMarkers {
  annotation?: boolean; bookmark?: boolean; highlight?: boolean;
}
export const MARGIN_MARKER_HEIGHTS = {annotation: 20, icon: 28, gap: 6};
export function marginFloorHeight(markers: MarginMarkers,
  fontScale: number): number {
  const heights = [
    ...(markers.annotation ? [MARGIN_MARKER_HEIGHTS.annotation] : []),
    ...(markers.bookmark ? [MARGIN_MARKER_HEIGHTS.icon] : []),
    ...(markers.highlight ? [MARGIN_MARKER_HEIGHTS.icon] : []),
  ];
  if (!heights.length) return 0;
  const fs = Math.max(1, fontScale || 1); // uncapped above
  const stack = heights.reduce((n, h) => n + h, 0)
    + MARGIN_MARKER_HEIGHTS.gap * (heights.length - 1);
  return Math.ceil(stack * fs);
}
export function lineSpacingFactor(v?: number): number {
  return Math.min(1.3, Math.max(0.85, v ?? 1));
}

export function estimatePassageHeight(
  p: Passage, layout: ReaderLayout, sizes: TypeSizes,
  opts: EstimateOpts, maxHeight?: number,
): number {
  const ls = lineSpacingFactor(opts.lineSpacing);
  // Passage border (1+1) + padding (6+6) come off the text width:
  // inner = columnWidth - 14 (the old -12 forgot the border —
  // build-11 validator NO-GO). Margin passages render paddingRight
  // 52 REPLACING the right padding 6, so they lose 46 more, not 52.
  // Estimate is an UPPER bound: cutoff is gate #1.
  const inner = (layout.columnWidth - 14 - (opts.hasMargin ? 46 : 0)) / (opts.fontFactor ?? 1);
  const w = layout.innerSideBySide && p.zh && p.en
    ? (inner - 20) / 2 : inner;
  // Per-script safety (build 11): line counts are near-exact now
  // that estimateLines greedy-wraps discrete CJK cells AND Latin
  // words (validator NO-GO rounds 1-2) and inner subtracts the
  // border — safety dropped from en 1.17/py 1.12/zh 1.09 (round 0)
  // via en 1.13/py 1.09 (round 1) to en 1.08/py 1.06/zh 1.06,
  // which had been covering model errors and starved columns once
  // the actual-fill simulation became border/gap accurate; what
  // remains covers font-width variance only. No phantom
  // stacked-layer gap — the reader renders zh/py/en with only the
  // pinyin marginTop 4.
  const capLines = (lineH: number) => maxHeight !== undefined
    ? Math.ceil(maxHeight / lineH) + 1 : undefined;
  // Ruby (build 16): valid segments + pinyin on replaces the
  // zh block AND the flat py line with per-character cells —
  // height from the same cell geometry App.tsx renders
  // (ruby.ts), safety 1.06 like zh. Invalid/drifted segments
  // fall back to zh + flat py exactly as before.
  const ruby = opts.showPinyin && validRubySegments(p);
  const zhH = ruby
    ? estimateRubyLines(p.segments!, sizes.zh, w,
        capLines(rubyLineHeight(sizes.zh, ls, sizes.ruby) * 1.06),
        sizes.ruby) *
        rubyLineHeight(sizes.zh, ls, sizes.ruby) * 1.06
    : p.zh ? estimateLines(p.zh, sizes.zh, w,
        capLines(sizes.zh * 1.65 * ls * 1.06)) *
        sizes.zh * 1.65 * ls * 1.06 : 0;
  const pyH = !ruby && p.py && opts.showPinyin
    ? estimateLines(p.py, sizes.py, w,
        capLines(sizes.py * 1.45 * ls * 1.06)) *
        sizes.py * 1.45 * ls * 1.06 + 4 : 0;
  // Narrow-measure en line-count pad (validator NO-GO round 2):
  // word-wrap quantization at w<300 undercounted lines up to
  // 28% (7 est vs 9 actual) — height safety cannot cover a
  // whole-line jump, so pad the line count itself.
  const enLines = p.en && (opts.showEnglish || !p.zh)
    ? estimateLines(p.en, sizes.en, w,
        capLines(sizes.en * 1.6 * ls * (1.08 + Math.max(0, ls - 1) * 0.6)))
    : 0;
  const enH = enLines
    ? (enLines + (((maxHeight ?? 9999) < 350 && w < 380 && enLines <= 4) || (!p.zh && w < 220 && enLines <= 6) ? 1 : w < 300 && ls > 1 ? Math.ceil(enLines / 8) : 0)) *
        sizes.en * 1.6 * ls * (1.08 + Math.max(0, ls - 1) * 0.6) : 0;
  const body = layout.innerSideBySide && p.zh && p.en
    ? Math.max(zhH + pyH, enH)
    : zhH + pyH + enH;
  // +14 = passage border+padding (2+12), the passage's own box.
  // The 16dp VStack gap between passages is accounted in
  // paginate's packing (build 19): charging it to every passage
  // over-reserved 16dp after the last passage in every column,
  // which phrase-boundary split cuts could no longer afford
  // (TK duo median actual fill 0.835 vs the 0.84 gate). Safety
  // lives in the per-script factors above; actual-fill
  // simulation (validate.py) gates overflow at zero.
  // Plugin markers live in the margin, adding no height.
  // Illustration passages render a fixed-height image (240dp +
  // caption gap) above any caption text.
  const imageH = p.image ? 248 : 0;
  return Math.max(body + imageH + 14,
    opts.hasMargin ? (opts.marginHeight ?? 68) + 16 : 0);
}

export interface Spread<T> { columns: T[][]; firstIndex: number; }

// Greedy fill: passages in order, each column filled to availableHeight.
// A passage taller than a whole column gets a column to itself (the
// reader makes that column scrollable rather than clipping it).
export function paginate<T extends Passage>(
  passages: T[], layout: ReaderLayout, sizes: TypeSizes,
  optsFor: (p: T) => EstimateOpts,
  /** Height cache shared across repaginations (NO-GO round 7):
   * a bookmark/highlight toggle changes one passage's margin,
   * but repagination re-estimated every passage (1.8s at the
   * 250k-passage cap). Caller clears it when layout/settings/
   * book change; the margin flag is in the key, so a toggle
   * re-estimates only the toggled passage. */
  heightCache?: Map<string, number>,
): Spread<T>[] {
  const optsCache = new Map<string, EstimateOpts>();
  const optsOf = (p: T): EstimateOpts => {
    const k = p.id.includes('#') ? lineRef(p.id) : p.id;
    let o = optsCache.get(k);
    if (!o) { o = optsFor(p); optsCache.set(k, o); }
    return o;
  };
  const heightOf = (p: T, maxH?: number): number => {
    const o = optsOf(p);
    if (!heightCache) return estimatePassageHeight(
      p, layout, sizes, o, maxH ?? layout.availableHeight);
    const k = `${p.id.includes('#') ? lineRef(p.id) : p.id}|${p.zh?.length ?? 0}|${p.py?.length ?? 0}` +
      `|${p.en?.length ?? 0}|${p.segments?.length ?? 0}|${p.offsets?.zh ?? 0}|${p.offsets?.py ?? 0}|${p.offsets?.en ?? 0}` +
      `|${o.hasMargin ? o.marginHeight ?? 68 : 0}`;
    let h = heightCache.get(k);
    if (h === undefined) {
      h = estimatePassageHeight(p, layout, sizes, o,
        maxH ?? layout.availableHeight);
      if (maxH !== undefined && h > maxH) return h; // don't cache capped
      if (heightCache.size < 600000) heightCache.set(k, h);
    }
    return h;
  };
  const spreads: Spread<T>[] = [];
  let columns: T[][] = [[]];
  let used = 0;
  let firstIndex = 0; let origIndex = -1;
  // Fast path (NO-GO round 8): most passages fit a column; only
  // taller ones enter splitPassage. Warm-cache repagination was
  // dominated by per-passage split/opts overhead, not heights.
  const expanded: T[] = [];
  for (const p of passages) {
    if (heightOf(p) <= layout.availableHeight) expanded.push(p);
    else expanded.push(
      ...splitPassage(p, layout, sizes, optsOf(p), heightOf));
  }
  // Renumber continuations sequentially per line ref: recursive splits
  // can otherwise mint duplicate ids (duplicate React keys).
  const seen: Record<string, number> = {};
  expanded.forEach(p => { const base = lineRef(p.id);
    const n = (seen[base] = (seen[base] ?? 0) + 1);
    p.id = n === 1 ? base : `${base}#${n}`; });
  // Index pointer + one pending fill-split tail, not shift/unshift:
  // a 120-chapter book expands to ~5000 chunks and shift() is O(n^2).
  let queueAt = 0;
  let pending: T | null = null;
  const advanceColumn = (first: T, h: number, orig: number) => {
    if (columns.length < layout.columns) { columns.push([first]); used = h; }
    else { spreads.push({columns, firstIndex}); columns = [[first]]; used = h; firstIndex = orig; }
  };
  while (pending || queueAt < expanded.length) {
    const p: T = pending ?? expanded[queueAt++];
    pending = null;
    if (!p.id.includes('#')) origIndex++;
    const h = heightOf(p);
    const col = columns[columns.length - 1];
    // 16dp VStack gap between passages (build 19 gap accounting:
    // estimatePassageHeight is the passage box only).
    if (col.length > 0 && used + 16 + h > layout.availableHeight) {
      const remaining = layout.availableHeight - used - 16;
      // Fill-split (epub-like): flow the head of this passage into
      // the remaining strip instead of leaving a blank band. The old
      // 26%-of-column threshold left up to a quarter column empty
      // whenever the next passage was long (build-10 Alice ~60%
      // columns); 10% (~2 lines) is the smallest strip worth a
      // continuation. splitToFit shrinks its fraction until the
      // head's estimate fits, rather than giving up on the strip.
      const head: [T, T] | null = remaining > layout.availableHeight * 0.10
        ? splitToFit(p, remaining, h, headP => heightOf(headP))
        : null;
      if (head) {
        col.push(head[0]);
        pending = head[1];
        // Next item starts a fresh column/spread.
        if (columns.length < layout.columns) { columns.push([]); used = 0; }
        else { spreads.push({columns, firstIndex}); columns = [[]]; used = 0; firstIndex = origIndex; }
      } else {
        advanceColumn(p, h, origIndex);
      }
    } else {
      used += (col.length > 0 ? 16 : 0) + h;
      col.push(p);
    }
  }
  // Renumber again after fill-splits (unique continuation ids).
  const seen2: Record<string, number> = {};
  spreads.concat([{columns, firstIndex}]).forEach(sp => sp.columns.flat().forEach(pg => {
    const base = lineRef(pg.id);
    const n = (seen2[base] = (seen2[base] ?? 0) + 1);
    pg.id = n === 1 ? base : `${base}#${n}`;
  }));
  if (columns.some(c => c.length > 0)) spreads.push({columns, firstIndex});
  return spreads.length ? spreads : [{columns: [[]], firstIndex: 0}];
}

/** Chapter starts from the package's declared chapter passage counts
 * (meta.json chapters[].passages, in reading order): chapter i starts
 * at the cumulative count of the chapters before it. Contents jumps
 * and the header's current-chapter title both derive from this, so a
 * 120-chapter package needs no per-chapter code. */
export function chapterStarts(
  chapters: {passages: number}[] | undefined,
): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const c of chapters ?? []) { starts.push(at); at += c.passages; }
  return starts;
}
/** Index of the chapter containing a passage index (-1: no chapters). */
/** Reading progress percent for a 0-based passage index. Precise,
 * never integer-rounded: paragraph 7 of a 3,694-passage book is
 * 0.19%, and rounding that to 0% reads as a bug (Cindy 2026-12-25).
 * The current passage counts as reached, so the last passage is
 * exactly 100 and the first is > 0. Custom code, not Astryx:
 * ProgressBar only renders the value it is given. */
export function progressPercent(index: number, total: number): number {
  if (!Number.isFinite(index) || !Number.isFinite(total) || total <= 0)
    return 0;
  const at = Math.min(Math.max(0, index), total - 1);
  return (at + 1) / total * 100;
}
/** Chapter-local progress percent (same precise rule). */
export function chapterProgressPercent(
  index: number, starts: number[], total: number,
): number {
  const ci = chapterIndexAt(starts, index);
  if (ci < 0) return progressPercent(index, total);
  const start = starts[ci];
  const end = ci + 1 < starts.length ? starts[ci + 1] : total;
  return progressPercent(index - start, Math.max(1, end - start));
}
/** Percent label: two decimals under 1% (0.19%, not 0%), one
 * decimal under 10%, whole
 * percent at/above it, exact 0 only before the first passage. */
export function formatPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct >= 100) return '100%';
  // Never display 100% before the last passage (99.6 rounded
  // up read as finished); likewise cap tier crossings.
  if (pct < 1) return pct.toFixed(2) === '1.00'
    ? '0.99%' : `${pct.toFixed(2)}%`;
  if (pct < 10) return pct.toFixed(1) === '10.0'
    ? '9.9%' : `${pct.toFixed(1)}%`;
  return Math.round(pct) >= 100 ? '99.9%' : `${Math.round(pct)}%`;
}
/** Chapters fully behind the reader: every chapter whose end is
 * at or before the current passage. The chapter being read does
 * not count until the reader moves past it; the last passage of
 * the book completes the final chapter. */
/** Spread (page) containing a passage index, for exact restore:
 * the anchor passage may sit mid-spread (¶16 on a page starting
 * ¶15); restoring must land on that spread WITHOUT rewriting the
 * anchor to the spread's first passage (Cindy 2026-12-27 flip). */
export function spreadIndexForPassage(
  spreads: {firstIndex: number}[], passageIndex: number,
): number {
  if (!spreads.length) return 0;
  let lo = 0;
  for (let i = 0; i < spreads.length; i++) {
    if (spreads[i].firstIndex <= passageIndex) lo = i;
    else break;
  }
  return lo;
}
export function chaptersCompleted(
  index: number, starts: number[], total: number,
): number {
  if (!starts.length || total <= 0) return 0;
  if (index >= total - 1) return starts.length;
  let done = 0;
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1] : total;
    if (index >= end) done = i + 1; else break;
  }
  return done;
}
export function chapterIndexAt(starts: number[], passageIndex: number): number {
  let idx = -1;
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] <= passageIndex) idx = i; else break;
  }
  return idx;
}

/** Human reference for a passage index. Multi-chapter books qualify
 * by chapter — Ch.90 ¶3, the passage's number within its chapter —
 * because a bare ¶n repeats/ambiguates across 120 chapters (and the
 * package's raw p-numbers are EPUB artifacts, not chapter-local).
 * Single-chapter books keep the plain ¶n. */
export function chapterRef(passageIndex: number, starts: number[]): string {
  const ci = chapterIndexAt(starts, passageIndex);
  if (starts.length > 1 && ci >= 0)
    return `Ch.${ci + 1} ¶${passageIndex - starts[ci] + 1}`;
  return `¶${passageIndex + 1}`;
}

export interface AnchoredPopover {
  left: number; width: number; maxHeight: number;
  placement: 'above' | 'below';
  top?: number; bottom?: number;
}
/** Anchor a span card to its tap point (build 10). Astryx RN Popover
 * wraps its trigger in a View around a button control — it cannot
 * nest inside the reader's inline Text flow without breaking line
 * breaking/pagination — so the span surface is a Modal card placed
 * adjacent to the tap: below it when there is room, above otherwise,
 * clamped inside the window, phi-capped width from readerLayout.
 * `bottom` (not top) anchors the above form so the card's lower edge
 * stays next to the tap whatever its content height. */
export function anchoredPopoverLayout(
  tap: {x: number; y: number},
  win: {width: number; height: number},
  cardWidth: number,
): AnchoredPopover {
  const margin = 12;
  const width = Math.max(160, Math.min(cardWidth, win.width - margin * 2));
  const left = Math.min(
    Math.max(margin, tap.x - width / 2),
    Math.max(margin, win.width - width - margin));
  const belowSpace = win.height - tap.y - margin - 12;
  const aboveSpace = tap.y - margin - 12;
  const placement = belowSpace >= 260 || belowSpace >= aboveSpace
    ? 'below' : 'above';
  const space = placement === 'below' ? belowSpace : aboveSpace;
  const maxHeight = Math.max(160, Math.min(win.height * 0.82, space));
  return placement === 'below'
    ? {left, width, maxHeight, placement, top: tap.y + 12}
    : {left, width, maxHeight, placement, bottom: win.height - tap.y + 12};
}

/** Stable reference for a passage, independent of variable pagination:
 * the passage id itself (EPUB CFI-style anchor), e.g. ch1-p012.
 * Internal only — never shown to the reader. */
export function lineRef(id: string): string { return id.split('#')[0]; }

/** Human line reference for chrome/panels, e.g. pg-header-p009 -> ¶9,
 * ch1-p012 -> ¶12. Raw passage IDs must never reach the UI. */
export function humanRef(id: string): string {
  const m = lineRef(id).match(/p0*(\d+)$/);
  return m ? `¶${m[1]}` : '¶—';
}

const SPLIT_CLOSING = '，。、；：？！」』）】〉》·…—─﹔”’〕〗％｡､.,;:?!)]}%';
const SPLIT_OPENING = '「『（【〈《([{“‘';
/** Boundary quality of a cut after `head` (build 19, Cindy
 * screenshot: zh/en broke mid-phrase): sentence end beats clause
 * end beats word break beats mid-phrase. Closing quotes/brackets
 * belong to the phrase they close. A Latin '.' is a sentence end
 * only before a capital / end / CJK (not "e.g." or "3.5"). */
export type SplitBoundary = 'sentence' | 'clause' | 'space' | 'mid';
const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'st',
  'sr', 'jr', 'prof', 'hon', 'rev', 'fr', 'gen', 'col', 'capt',
  'lt', 'sgt', 'adm', 'sen', 'gov', 'rep', 'vs', 'etc', 'approx',
  'dept', 'est', 'fig', 'vol', 'pp', 'ed', 'al', 'inc', 'corp',
  'ltd', 'co', 'mt', 'ft', 'jan', 'feb', 'mar', 'apr', 'jun',
  'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec']);
export function splitBoundaryAt(text: string, cut: number):
    SplitBoundary {
  let i = cut - 1;
  while (i > 0 && '」』）】〉》”’〕〗)]}'.includes(text[i])) i--;
  if (i < 0) return 'mid';
  const c = text[i];
  if ('。！？!?'.includes(c)) return 'sentence';
  if (c === '.') {
    // Abbreviations and initials are not sentence ends even
    // before a capital: "Mr. Smith", "Dr. Watson", "J. R. R.",
    // "U.S. Army" (single-letter word before the dot).
    const word = text.slice(0, i).match(/([A-Za-z]+)$/)?.[1];
    if (word && (word.length === 1 || ABBREVIATIONS.has(
        word.toLowerCase()))) return 'clause';
    const next = text.slice(cut).match(/^\s*(\S)/)?.[1];
    return !next || /[A-Z\u2e80-\uffff"“‘「『（]/.test(next)
      ? 'sentence' : 'clause';
  }
  if ('，、；：·…—─﹔,;:'.includes(c)) return 'clause';
  if (/\s/.test(text[cut - 1]) ||
      (cut < text.length && /\s/.test(text[cut]))) return 'space';
  return 'mid';
}
// Primary (zh/en) penalties are gentler: snap distance there
// trades directly against column fill. Tight (secondary en/py)
// penalties are steeper: their snap distance barely moves fill,
// but a mid-word English cut is exactly Cindy's screenshot.
const SPLIT_PENALTY: Record<SplitBoundary, number> = {
  sentence: 0, clause: 0.045, space: 0.10, mid: 0.18,
};
const SPLIT_PENALTY_TIGHT: Record<SplitBoundary, number> = {
  sentence: 0, clause: 0.05, space: 0.11, mid: 0.22,
};
/** Choose a split cut near `frac` of the text by cost: distance
 * from the target (normalized, so a one-line snap on a small
 * fill-strip target is not priced like half a column) plus the
 * boundary penalty above. The window reaches further back than
 * forward — a forward cut can overflow the column (callers
 * re-check head fit and retry below a rejected cut), a backward
 * cut only underfills. `tight` (secondary fields in an aligned
 * split) uses a narrower window so en/py stay at the zh
 * boundary's fraction while still landing on their own phrase
 * boundary near it, instead of the old nearest-space snap that
 * broke English mid-word / mid-phrase. Kinsoku: never cut
 * before closing punctuation or after opening punctuation. */
export function chooseSplitCut(text: string, frac: number,
    tight = false): number {
  const len = text.length;
  const target = Math.max(1, Math.min(len - 1,
    Math.floor(len * frac)));
  if (len <= 2) return target;
  const back = tight
    ? Math.min(60, Math.max(24, Math.ceil(target * 0.10)))
    : Math.min(200, Math.max(24, Math.ceil(target * 0.20)));
  const fwd = tight
    ? Math.min(40, Math.max(16, Math.ceil(target * 0.06)))
    : Math.min(140, Math.max(16, Math.ceil(target * 0.12)));
  // Tight windows also cap relative to the field itself: an
  // abridged 51-char English layer beside 187 zh chars must not
  // snap half its length to a sentence end (drift, build 19).
  const backCap = tight
    ? Math.min(back, Math.max(10, Math.ceil(len * 0.18))) : back;
  const fwdCap = tight
    ? Math.min(fwd, Math.max(8, Math.ceil(len * 0.10))) : fwd;
  const lo = Math.max(1, target - backCap);
  const hi = Math.min(len - 1, target + fwdCap);
  const norm = Math.max(target, tight ? Math.min(60, len) : 48);
  let best = target;
  let bestCost = Infinity;
  for (let cut = lo; cut <= hi; cut++) {
    if (SPLIT_CLOSING.includes(text[cut]) ||
        SPLIT_OPENING.includes(text[cut - 1])) continue;
    // Only boundary positions compete, plus the target itself
    // (the mid-phrase fallback): scanning every position would
    // let a 'space' classification win at a cut inside a word
    // merely because a space follows later in the word.
    const kind = splitBoundaryAt(text, cut);
    if (kind === 'mid' && cut !== target) continue;
    // A cut just before a space is word-complete (no trailing
    // space in the head) and competes as 'space' — excluding it
    // forced en heads to jump to the next comma, drifting the
    // aligned fraction on short/abridged English layers.
    const dist = cut - target;
    // Forward cuts fill the strip (callers retry below a cut
    // that overflows); backward cuts leave a gap. Price forward
    // distance at par, backward at a premium — the reverse of
    // the first build-19 tuning, which underfilled TK columns.
    // Tight fields price distance higher: staying at the zh
    // boundary's fraction (drift) matters more than upgrading
    // a word break to a sentence end several words away.
    const cost = Math.abs(dist) / norm * (tight ? 1.6 : 1) *
      (dist > 0 ? 1 : 1.5) +
      (tight ? SPLIT_PENALTY_TIGHT : SPLIT_PENALTY)[kind];
    if (cost < bestCost - 1e-9 ||
        (Math.abs(cost - bestCost) <= 1e-9 &&
         Math.abs(cut - target) < Math.abs(best - target))) {
      best = cut; bestCost = cost;
    }
  }
  return best;
}
function splitText(text: string, frac: number,
    tight = false): [string, string] {
  const cut = chooseSplitCut(text, frac, tight);
  return [text.slice(0, cut), text.slice(cut)];
}

/** Split every field of a passage at ONE aligned boundary
 * (build 17; phrase-boundary choice build 19). The old code cut
 * zh/py/en independently at the same nominal fraction, but each
 * field snapped to its own punctuation/space: zh snapped to an
 * earlier sentence end while py/en cut at the target, so a chunk
 * held one zh sentence beside py/en half a sentence ahead.
 * Now the primary field (zh, else en, else py) chooses a
 * sentence/clause boundary near the target (chooseSplitCut) and
 * the other fields cut at that boundary's actual fraction,
 * choosing their own corresponding phrase boundary in a tight
 * window around it. Ruby segments slice by the zh cut, so
 * readings stay with their characters.
 * Returns null when any field would cut empty (caller falls
 * back / gives up); text is preserved exactly per field. */
function splitFieldsAligned<T extends Passage>(
    p: T, frac: number):
    Partial<Record<'zh' | 'py' | 'en', [string, string]>> | null {
  const fields = (['zh', 'py', 'en'] as const)
    .filter(f => p[f]);
  if (!fields.length) return null;
  // Primary is zh when it can split; a 1-char zh beside a long
  // en must not make the whole passage unsplittable (validator
  // NO-GO build 19: short fields blocked every split, column
  // scrolled). Preference order zh > en > py among splittable.
  const primary = (['zh', 'en', 'py'] as const)
    .find(f => (p[f]?.length ?? 0) >= 2);
  if (!primary) return null;
  const primaryText = p[primary]!;
  const [pHead, pTail] = splitText(primaryText, frac);
  if (!pHead || !pTail) return null;
  const actual = pHead.length / primaryText.length;
  const out: Partial<Record<'zh' | 'py' | 'en',
    [string, string]>> = {[primary]: [pHead, pTail]};
  for (const f of fields) {
    if (f === primary) continue;
    const text = p[f]!;
    if (text.length < 2) {
      // A 1-char secondary cannot split: it rides whole with
      // the side holding most of the passage, and the other
      // chunk omits the field (empty part = omit, below).
      out[f] = actual >= 0.5 ? [text, ''] : ['', text];
      continue;
    }
    const [a, b] = splitText(text, actual, true);
    out[f] = a && b ? [a, b]
      : actual >= 0.5 ? [text, ''] : ['', text];
  }
  return out;
}

/** Split a passage so its head fits `remaining` dp (estimated).
 * Starts near the proportional fraction and shrinks until the
 * head's estimated height fits — the old single 0.9-fraction try
 * abandoned the strip whenever its head estimate overshot. */
function splitToFit<T extends Passage>(p: T, remaining: number, h: number,
    heightOf: (p: T, maxH?: number) => number): [T, T] | null {
  // Illustrations never fill-split (NO-GO build 14): head+tail
  // spreads both carried the image, rendering it twice.
  if (p.image) return null;
  let frac = Math.min(0.92, (remaining / h) * 0.99);
  // A rejected head (phrase-boundary cut snapped forward past
  // the strip) caps the next try below that exact cut, so the
  // retry lands on an earlier boundary instead of re-choosing
  // the same one at a blindly shrunk fraction (build 19).
  let capFrac = 1;
  for (let attempt = 0; attempt < 8 && frac >= 0.04; attempt++) {
    const head: T = {...p}; const tail: T = {...p};
    // Exact field offsets (NO-GO round 6): head keeps the parent
    // chunk's offset, tail starts where its head field ended —
    // per field, since each field cuts at its own length. Phrase
    // highlights intersect their stored range with these.
    head.offsets = {...(p.offsets ?? {})};
    tail.offsets = {...(p.offsets ?? {})};
    const parts = splitFieldsAligned(p, frac);
    if (!parts) return null;
    for (const f of ['zh', 'py', 'en'] as const) {
      const part = parts[f]; if (!part) continue;
      if (part[0]) head[f] = part[0]; else delete head[f];
      if (part[1]) tail[f] = part[1]; else delete tail[f];
      tail.offsets[f] = (p.offsets?.[f] ?? 0) + part[0].length;
    }
    // Ruby segments slice with zh (build 16): head/tail keep the
    // readings for exactly their characters.
    if (p.segments && p.zh) {
      const cutAt = head.zh?.length ?? 0;
      head.segments = sliceRubySegments(p.segments, 0, cutAt);
      tail.segments = sliceRubySegments(p.segments, cutAt, p.zh.length);
      if (!head.segments.length) delete head.segments;
      if (!tail.segments.length) delete tail.segments;
    } else { delete head.segments; delete tail.segments; }
    const headH = heightOf(head, remaining);
    if (headH <= remaining) {
      tail.id = `${lineRef(p.id)}#cont`;
      return [head, tail];
    }
    const primaryLen = (p.zh ?? p.en ?? p.py ?? '').length;
    const headLen = (head.zh ?? head.en ?? head.py ?? '').length;
    if (primaryLen > 0)
      capFrac = Math.min(capFrac, (headLen - 1) / primaryLen);
    frac = Math.min(capFrac,
      frac * Math.min(0.92, Math.max(0.55,
        (remaining / Math.max(headH, remaining + 1)) * 0.99)));
  }
  return null;
}

/** Hard cap on continuation chunks per passage (validator NO-GO
 * round 3). Real books stay far below it (sanguo's longest passage
 * is 44 chunks at short-height 24pt); it only bites a pathological
 * passage at a barely-above-minChunk height, where the remainder
 * is emitted unsplit (reader column scrolls, never clips) instead
 * of minting thousands of chunks/spreads. */
export const MAX_SPLIT_CHUNKS = 512;

/** Split a passage taller than a whole column into continuation chunks
 * (same line ref, `#2`, `#3`…) so no page ever clips or scrolls.
 * Iterative with an explicit stack, not recursive: unbalanced
 * head/tail splits recurse one level per chunk, so a long passage
 * at a short height could overflow the call stack. The stack
 * preserves the recursive version's split decisions and order. */
/** Linear height approximation from total text units — split
 * sizing only; chunk fit is always rechecked exactly. */
export function approxPassageHeight<T extends Passage>(
  p: T, layout: ReaderLayout, sizes: TypeSizes, opts: EstimateOpts,
): number {
  const ls = lineSpacingFactor(opts.lineSpacing);
  const inner = (layout.columnWidth - 14 -
    (opts.hasMargin ? 46 : 0)) / (opts.fontFactor ?? 1);
  const w = layout.innerSideBySide && p.zh && p.en
    ? (inner - 20) / 2 : inner;
  const lines = (text: string, size: number) =>
    textUnits(text) / Math.max(1, w / size) + 2;
  const ruby = opts.showPinyin && validRubySegments(p);
  const zhH = ruby
    ? estimateRubyLines(p.segments!, sizes.zh, w,
        undefined, sizes.ruby) *
        rubyLineHeight(sizes.zh, ls, sizes.ruby) * 1.06
    : p.zh ? lines(p.zh, sizes.zh) * sizes.zh * 1.65 * ls * 1.06 : 0;
  const pyH = !ruby && p.py && opts.showPinyin
    ? lines(p.py, sizes.py) * sizes.py * 1.45 * ls * 1.06 + 4 : 0;
  const enH = p.en && (opts.showEnglish || !p.zh)
    ? lines(p.en, sizes.en) * sizes.en * 1.6 * ls * (1.08 + Math.max(0, ls - 1) * 0.6) : 0;
  const body = layout.innerSideBySide && p.zh && p.en
    ? Math.max(zhH + pyH, enH) : zhH + pyH + enH;
  return body + 14;
}

export function splitPassage<T extends Passage>(p: T, layout: ReaderLayout,
  sizes: TypeSizes, opts: EstimateOpts,
  heightOf?: (p: T) => number): T[] {
  const ls = lineSpacingFactor(opts.lineSpacing);
  const out: T[] = [];
  const stack: T[] = [p];
  // Approx height computed once, scaled by remaining length:
  // recomputing textUnits per split iteration was O(n x chunks).
  const approx0 = approxPassageHeight(p, layout, sizes, opts);
  const len0 = Math.max(1, (p.zh?.length ?? 0) + (p.py?.length ?? 0) +
    (p.en?.length ?? 0));
  while (stack.length) {
    const cur = stack.pop() as T;
    const curLen0 = (cur.zh?.length ?? 0) + (cur.py?.length ?? 0) +
      (cur.en?.length ?? 0);
    let h = curLen0 > 2000 ? approx0 * curLen0 / len0 * 1.05
      : heightOf ? heightOf(cur)
      : estimatePassageHeight(cur, layout, sizes, opts,
          layout.availableHeight);
    // Approx-sized chunks get an exact capped fit check before
    // emitting (NO-GO round 10): word-wrap waste is unbounded,
    // so approx x safety overflowed wide/tall columns 1.68x.
    // Early-exit estimate bounds the scan by column capacity.
    if (curLen0 > 2000 && h <= layout.availableHeight) {
      h = estimatePassageHeight(cur, layout, sizes, opts,
        layout.availableHeight);
    }
    if (h <= layout.availableHeight) { out.push(cur); continue; }
    // An illustration cannot split; keep it whole (column
    // scrolls in degenerate short windows, image never clips
    // horizontally — it renders contain-fit at column width).
    if (cur.image) { out.push(cur); continue; }
    // Margin floor alone exceeds the column (AX text, short window):
    // splitting cannot shrink it — keep whole rather than split.
    if (opts.hasMargin && (opts.marginHeight ?? 68) + 16 >= layout.availableHeight) {
      out.push(cur); continue;
    }
    // Split whenever a 1-line-per-layer chunk fits the column
    // (validator NO-GO round 3). The old guard demanded room for
    // TWO min chunks, so a short-height column (852x393 landscape,
    // availableHeight ~281) left every trilingual 24pt passage
    // unsplit — minChunk ~148, twice that 296 > 281 — overflowing
    // 68/74 three-kingdoms columns and sanguo Ch.1. One min chunk
    // fitting is enough: chunks quantize to 1-2 lines per layer
    // and a column may hold a single chunk, but nothing clips.
    // Only at/below minChunk is splitting impossible; then keep
    // the passage whole and the reader column scrolls.
    const ruby = opts.showPinyin && validRubySegments(cur);
    const minChunk = (ruby ? rubyLineHeight(sizes.zh, ls, sizes.ruby) * 1.06
        : cur.zh ? sizes.zh * 1.65 * ls * 1.06 : 0) +
      (!ruby && cur.py && opts.showPinyin
        ? sizes.py * 1.45 * ls * 1.06 + 4 : 0) +
      (cur.en && (opts.showEnglish || !cur.zh) ? sizes.en * 1.6 * ls * (1.08 + Math.max(0, ls - 1) * 0.6) : 0) + 14;
    if (layout.availableHeight <= minChunk) { out.push(cur); continue; }
    if ((cur.zh?.length ?? 0) + (cur.py?.length ?? 0) + (cur.en?.length ?? 0) <= 2) {
      out.push(cur); continue;
    }
    // Chunk-explosion guard: never mint more than MAX_SPLIT_CHUNKS
    // chunks for one passage. Emit the rest unsplit, in order
    // (stack top is next, so the remainder is the reversed stack).
    if (out.length + stack.length + 2 > MAX_SPLIT_CHUNKS) {
      out.push(cur, ...stack.reverse());
      break;
    }
    // Approximate total height from text units (one linear pass)
    // to size the split: exact h may be capped at column height,
    // and re-estimating shrinking tails exactly was superlinear.
    const curLen = (cur.zh?.length ?? 0) + (cur.py?.length ?? 0) +
      (cur.en?.length ?? 0);
    const approxH = Math.max(h, approx0 * curLen / len0 * 1.05);
    const frac = Math.min(0.92, (layout.availableHeight / approxH) * 0.98);
    const head: T = {...cur}; const tail: T = {...cur};
    head.offsets = {...(cur.offsets ?? {})};
    tail.offsets = {...(cur.offsets ?? {})};
    const parts = splitFieldsAligned(cur, frac);
    if (!parts) { out.push(cur); continue; }
    for (const f of ['zh', 'py', 'en'] as const) {
      const part = parts[f]; if (!part) continue;
      if (part[0]) head[f] = part[0]; else delete head[f];
      if (part[1]) tail[f] = part[1]; else delete tail[f];
      tail.offsets[f] = (cur.offsets?.[f] ?? 0) + part[0].length;
    }
    if (cur.segments && cur.zh) {
      const cutAt = head.zh?.length ?? 0;
      head.segments = sliceRubySegments(cur.segments, 0, cutAt);
      tail.segments = sliceRubySegments(
        cur.segments, cutAt, cur.zh.length);
      if (!head.segments.length) delete head.segments;
      if (!tail.segments.length) delete tail.segments;
    } else { delete head.segments; delete tail.segments; }
    // No-progress guard: head identical to parent cannot shrink further.
    if ((['zh','py','en'] as const).every(f => (head[f] ?? '') === (cur[f] ?? ''))) {
      out.push(cur); continue;
    }
    const base = lineRef(cur.id);
    const n = cur.id.includes('#') ? Number(cur.id.split('#')[1]) : 1;
    head.id = n === 1 ? base : `${base}#${n}`;
    tail.id = `${base}#${n + 1}`;
    stack.push(tail, head);
  }
  return out;
}

/** Incremental repagination after a margin toggle (NO-GO round
 * 9): reuse spreads before the changed passage, repaginate the
 * suffix. Boundary rule: the retained prefix must not contain
 * any chunk of the suffix's first passage — a fill-split head
 * in the last retained spread plus a whole-passage suffix
 * duplicated reading text. Back up until the boundary passage
 * is wholly in the suffix. */
export function repaginateSuffix<T extends Passage>(
  prev: Spread<T>[], passages: T[], earliest: number,
  layout: ReaderLayout, sizes: TypeSizes,
  optsFor: (p: T) => EstimateOpts,
  heightCache?: Map<string, number>,
): Spread<T>[] {
  if (!prev.length)
    return paginate(passages, layout, sizes, optsFor, heightCache);
  const indexById = new Map(passages.map((p, i) => [p.id, i]));
  const earliestRef = passages[earliest]?.id;
  // First spread containing the earliest changed passage.
  let s = prev.length - 1;
  outer: for (let i = 0; i < prev.length; i++) {
    for (const col of prev[i].columns)
      for (const chunk of col)
        if (lineRef(chunk.id) === earliestRef) { s = i; break outer; }
  }
  // Boundary passage = last passage chunked in the retained
  // prefix (spreads before s). If it is partial there (fill-
  // split head), suffix must start at it and keep must exclude
  // every spread containing it — computed by walking backwards
  // from the boundary, one pass, never rescanning the prefix
  // per backup step (NO-GO round 10: quadratic, 30s toggle).
  let keep = s;
  let startIndex = earliest;
  if (s > 0) {
    const prefixSpreads = prev.slice(0, s);
    let lastChunk: T | undefined;
    for (let i = prefixSpreads.length - 1; i >= 0 && !lastChunk; i--)
      for (let c = prefixSpreads[i].columns.length - 1; c >= 0; c--) {
        const col = prefixSpreads[i].columns[c];
        if (col.length) { lastChunk = col[col.length - 1]; break; }
      }
    if (lastChunk) {
      const qRef = lineRef(lastChunk.id);
      const qIndex = indexById.get(qRef) ?? earliest;
      const orig = passages[qIndex];
      let zh = 0; let py = 0; let en = 0;
      for (let i = prefixSpreads.length - 1; i >= 0; i--) {
        let done = false;
        for (const col of prefixSpreads[i].columns)
          for (const chunk of col)
            if (lineRef(chunk.id) === qRef) {
              zh += chunk.zh?.length ?? 0;
              py += chunk.py?.length ?? 0;
              en += chunk.en?.length ?? 0;
            }
        // Q chunks are contiguous at the prefix end; stop once
        // a spread has none (after the first containing spread).
        const has = prefixSpreads[i].columns.some(col =>
          col.some(chunk => lineRef(chunk.id) === qRef));
        if (!has && (zh || py || en)) { done = true; }
        if (done) break;
      }
      const partial = orig && (zh < (orig.zh?.length ?? 0) ||
        py < (orig.py?.length ?? 0) || en < (orig.en?.length ?? 0));
      if (partial) {
        // Suffix starts at Q whole; Q's head chunks are removed
        // from the retained prefix (passages before Q in those
        // spreads stay — discarding the spreads lost them, and
        // keeping the head duplicated Q).
        startIndex = qIndex;
        keep = s;
        const prefix = prev.slice(0, keep).map(sp => ({
          ...sp,
          columns: sp.columns.map(col => col.filter(
            chunk => lineRef(chunk.id) !== qRef)),
        })).filter(sp => sp.columns.some(col => col.length));
        const suffix = paginate(passages.slice(startIndex), layout,
          sizes, optsFor, heightCache)
          .map(sp => ({...sp,
            firstIndex: sp.firstIndex + startIndex}));
        return [...prefix, ...suffix];
      } else {
        startIndex = qIndex + 1;
        keep = s;
      }
    }
  } else {
    keep = 0; startIndex = 0;
  }
  startIndex = Math.min(startIndex, earliest);
  const suffix = paginate(passages.slice(startIndex), layout, sizes,
    optsFor, heightCache)
    .map(sp => ({...sp, firstIndex: sp.firstIndex + startIndex}));
  return [...prev.slice(0, keep), ...suffix];
}
