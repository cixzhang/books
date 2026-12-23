// Epub-like pagination: layout from available space, not fixed counts.
// A "spread" is what one swipe shows: 1 page column folded, 2 page
// columns unfolded/wide. Passages flow column -> column -> next spread,
// filling each column by estimated rendered height at the current text
// size, so changing text size or folding/unfolding re-paginates.
import type {Passage} from './types';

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
    // Safe height minus measured header, footer, and page breathing
    // room (16 top + 8 bottom). Nothing else is subtracted — pages
    // fill the space they actually have (build 6 underfilled by ~45%).
    availableHeight: Math.max(40, height - header - footer - 24),
    innerSideBySide: columns === 1 && contentWidth >= 600 && columnMode !== 'stacked',
    popoverWidth: Math.min(380, contentWidth / PHI),
    sheetMeasure: Math.min(560, width / PHI),
  };
}

// Approximate rendered width of a string in ems: CJK glyphs are full
// width, Latin averages ~0.5em, spaces narrower.
export function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80) units += 1;            // CJK / fullwidth
    else if (ch === ' ') units += 0.30;
    else if ('ilj.,:;\'|'.includes(ch)) units += 0.34;
    else if ('mwMW'.includes(ch)) units += 0.92;
    else units += 0.52;
  }
  return units;
}

export function estimateLines(text: string, fontSize: number, columnWidth: number): number {
  if (!text) return 0;
  // Explicit line breaks each start a new line.
  return text.split('\n').reduce((sum, part) =>
    sum + Math.max(1, Math.ceil((textUnits(part) * fontSize) / Math.max(40, columnWidth))), 0);
}

export interface TypeSizes { zh: number; en: number; py: number; }
export function typeSizes(textSize: number): TypeSizes {
  return {zh: textSize, en: Math.max(13, textSize - 0.5), py: Math.max(11.5, textSize - 3.5)};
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
  opts: EstimateOpts,
): number {
  const ls = lineSpacingFactor(opts.lineSpacing);
  // Passage padding (6+6) comes off the text width — ignoring it was
  // an overflow path. Estimate is an UPPER bound: cutoff is gate #1.
  const inner = (layout.columnWidth - 12 - (opts.hasMargin ? 52 : 0)) / (opts.fontFactor ?? 1);
  const w = layout.innerSideBySide && p.zh && p.en
    ? (inner - 20) / 2 : inner;
  const zhH = p.zh ? estimateLines(p.zh, sizes.zh, w) * sizes.zh * 1.65 * ls : 0;
  const pyH = p.py && opts.showPinyin
    ? estimateLines(p.py, sizes.py, w) * sizes.py * 1.45 * ls + 4 : 0;
  const enH = p.en && (opts.showEnglish || !p.zh)
    ? estimateLines(p.en, sizes.en, w) * sizes.en * 1.6 * ls : 0;
  const body = layout.innerSideBySide && p.zh && p.en
    ? Math.max(zhH + pyH, enH)
    : zhH + pyH + (zhH && enH ? 8 : 0) + enH;
  // Upper-bound safety factor: never cut off (gate #1) beats fill.
  // +28 = passage padding (12) + VStack gap (16).
  // Plugin markers live in the margin, adding no height.
  return Math.max(body * 1.16 + 28, opts.hasMargin ? (opts.marginHeight ?? 68) + 16 : 0);
}

export interface Spread<T> { columns: T[][]; firstIndex: number; }

// Greedy fill: passages in order, each column filled to availableHeight.
// A passage taller than a whole column gets a column to itself (the
// reader makes that column scrollable rather than clipping it).
export function paginate<T extends Passage>(
  passages: T[], layout: ReaderLayout, sizes: TypeSizes,
  optsFor: (p: T) => EstimateOpts,
): Spread<T>[] {
  const spreads: Spread<T>[] = [];
  let columns: T[][] = [[]];
  let used = 0;
  let firstIndex = 0; let origIndex = -1;
  const expanded = passages.flatMap(p => splitPassage(p, layout, sizes, optsFor(p)));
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
    const h = estimatePassageHeight(p, layout, sizes, optsFor(p));
    const col = columns[columns.length - 1];
    if (col.length > 0 && used + h > layout.availableHeight) {
      const remaining = layout.availableHeight - used;
      // Fill-split (epub-like): if a meaningful strip remains, flow the
      // head of this passage into it instead of leaving a blank band —
      // this is what keeps 24pt pages from underfilling.
      const head: [T, T] | null = remaining > layout.availableHeight * 0.26
        ? splitToFit(p, remaining, h) : null;
      if (head && estimatePassageHeight(head[0], layout, sizes, optsFor(head[0])) <= remaining) {
        col.push(head[0]);
        pending = head[1];
        // Next item starts a fresh column/spread.
        if (columns.length < layout.columns) { columns.push([]); used = 0; }
        else { spreads.push({columns, firstIndex}); columns = [[]]; used = 0; firstIndex = origIndex; }
      } else {
        advanceColumn(p, h, origIndex);
      }
    } else {
      col.push(p); used += h;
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

function splitText(text: string, frac: number): [string, string] {
  const target = Math.max(1, Math.floor(text.length * frac));
  const stops = '。！？；.!?;，,、 ';
  let cut = target;
  for (let i = target; i > target * 0.5; i--) if (stops.includes(text[i])) { cut = i + 1; break; }
  return [text.slice(0, cut), text.slice(cut)];
}

/** Split a passage so its head fits `remaining` dp (estimated). */
function splitToFit<T extends Passage>(p: T, remaining: number, h: number): [T, T] | null {
  const frac = Math.min(0.85, (remaining / h) * 0.9);
  if (frac < 0.15) return null;
  const head: T = {...p}; const tail: T = {...p};
  let any = false;
  for (const f of ['zh', 'py', 'en'] as const) {
    const v = p[f]; if (!v) continue;
    const [a, b] = splitText(v, frac);
    if (!a || !b) return null;
    head[f] = a; tail[f] = b; any = true;
  }
  if (!any) return null;
  tail.id = `${lineRef(p.id)}#cont`;
  return [head, tail];
}

/** Split a passage taller than a whole column into continuation chunks
 * (same line ref, `#2`, `#3`…) so no page ever clips or scrolls. */
export function splitPassage<T extends Passage>(p: T, layout: ReaderLayout,
  sizes: TypeSizes, opts: EstimateOpts): T[] {
  const h = estimatePassageHeight(p, layout, sizes, opts);
  if (h <= layout.availableHeight) return [p];
  // Margin floor alone exceeds the column (AX text, short window):
  // splitting cannot shrink it — return unsplit rather than recurse.
  if (opts.hasMargin && (opts.marginHeight ?? 68) + 16 >= layout.availableHeight) return [p];
  // Degenerate tiny height: even a 1-line-per-layer chunk cannot fit;
  // keep passage whole, reader column scrolls (never clips).
  const ls = lineSpacingFactor(opts.lineSpacing);
  const minChunk = ((p.zh ? sizes.zh * 1.65 * ls : 0) +
    (p.py && opts.showPinyin ? sizes.py * 1.45 * ls + 4 : 0) +
    (p.en && (opts.showEnglish || !p.zh) ? sizes.en * 1.6 * ls : 0)) * 1.16 + 28;
  if (layout.availableHeight < minChunk * 2) return [p];
  if ((p.zh?.length ?? 0) + (p.py?.length ?? 0) + (p.en?.length ?? 0) <= 2) return [p];
  const frac = Math.min(0.85, (layout.availableHeight / h) * 0.9);
  const head: T = {...p}; const tail: T = {...p};
  for (const f of ['zh', 'py', 'en'] as const) {
    const v = p[f]; if (!v) continue;
    const [a, b] = splitText(v, frac); head[f] = a; tail[f] = b;
  }
  // No-progress guard: head identical to parent cannot shrink further.
  if ((['zh','py','en'] as const).every(f => (head[f] ?? '') === (p[f] ?? ''))) return [p];
  const base = lineRef(p.id);
  const n = p.id.includes('#') ? Number(p.id.split('#')[1]) : 1;
  head.id = n === 1 ? base : `${base}#${n}`;
  tail.id = `${base}#${n + 1}`;
  return [...splitPassage(head, layout, sizes, opts), ...splitPassage(tail, layout, sizes, opts)];
}
