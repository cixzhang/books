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
  availableHeight: number; // dp of text height per column
  innerSideBySide: boolean; // zh|en inside a passage (single wide column)
}

export function readerLayout(width: number, height: number, columnMode?: string): ReaderLayout {
  const columns = width >= 680 ? 2 : 1;
  const pad = width < 500 ? 20 : 28;
  const gutter = columns === 2 ? 32 : 0; // Astryx Grid gap={8}
  // Cap the measure so lines stay readable on very wide screens;
  // a two-page spread gets roughly two book pages, not one wide page.
  const measure = Math.min(width - pad * 2, columns === 2 ? 900 : 600);
  const columnWidth = (measure - gutter * (columns - 1)) / columns;
  return {
    columns, columnWidth, measure, pad, gutter,
    // top bar (56) + progress footer (52) + breathing room; conservative
    // so a column never needs scrolling and nothing is cut off.
    availableHeight: Math.max(220, height - 56 - 64),
    innerSideBySide: columns === 1 && width >= 600 && columnMode !== 'stacked',
  };
}

// Approximate rendered width of a string in ems: CJK glyphs are full
// width, Latin averages ~0.5em, spaces narrower.
export function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80) units += 1;            // CJK / fullwidth
    else if (ch === ' ') units += 0.28;
    else if ('ilj.,:;\'|'.includes(ch)) units += 0.3;
    else if ('mwMW'.includes(ch)) units += 0.85;
    else units += 0.52;
  }
  return units;
}

export function estimateLines(text: string, fontSize: number, columnWidth: number): number {
  if (!text) return 0;
  // Explicit line breaks each start a new line.
  return text.split('\n').reduce((sum, part) =>
    sum + Math.max(1, Math.ceil((textUnits(part) * fontSize) / Math.max(80, columnWidth))), 0);
}

export interface TypeSizes { zh: number; en: number; py: number; }
export function typeSizes(textSize: number): TypeSizes {
  return {zh: textSize, en: Math.max(13, textSize - 0.5), py: Math.max(11.5, textSize - 3.5)};
}

export function estimatePassageHeight(
  p: Passage, layout: ReaderLayout, sizes: TypeSizes,
  opts: {showPinyin: boolean; showEnglish: boolean; spanCount: number; hasNote: boolean},
): number {
  const w = layout.innerSideBySide && p.zh && p.en
    ? (layout.columnWidth - 20) / 2 : layout.columnWidth;
  const zhH = p.zh ? estimateLines(p.zh, sizes.zh, w) * sizes.zh * 1.65 : 0;
  const pyH = p.py && opts.showPinyin
    ? estimateLines(p.py, sizes.py, w) * sizes.py * 1.45 + 4 : 0;
  const enH = p.en && (opts.showEnglish || !p.zh)
    ? estimateLines(p.en, sizes.en, w) * sizes.en * 1.6 : 0;
  const body = layout.innerSideBySide && p.zh && p.en
    ? Math.max(zhH + pyH, enH)
    : zhH + pyH + (zhH && enH ? 8 : 0) + enH;
  // Safety factor: estimates err tall, so pages gain whitespace rather
  // than clipping. Plugin markers live in the margin, adding no height.
  return body * 1.28 + 26; // paragraph gap
}

export interface Spread<T> { columns: T[][]; firstIndex: number; }

// Greedy fill: passages in order, each column filled to availableHeight.
// A passage taller than a whole column gets a column to itself (the
// reader makes that column scrollable rather than clipping it).
export function paginate<T extends Passage>(
  passages: T[], layout: ReaderLayout, sizes: TypeSizes,
  optsFor: (p: T) => {showPinyin: boolean; showEnglish: boolean; spanCount: number; hasNote: boolean},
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
  expanded.forEach((p, i) => {
    if (!p.id.includes('#')) origIndex++;
    const h = estimatePassageHeight(p, layout, sizes, optsFor(p));
    const col = columns[columns.length - 1];
    if (col.length > 0 && used + h > layout.availableHeight) {
      if (columns.length < layout.columns) {
        columns.push([p]); used = h;
      } else {
        spreads.push({columns, firstIndex});
        columns = [[p]]; used = h; firstIndex = origIndex;
      }
    } else {
      col.push(p); used += h;
    }
  });
  if (columns.some(c => c.length > 0)) spreads.push({columns, firstIndex});
  return spreads.length ? spreads : [{columns: [[]], firstIndex: 0}];
}

/** Stable reference for a passage, independent of variable pagination:
 * the passage id itself (EPUB CFI-style anchor), e.g. ch1-p012. */
export function lineRef(id: string): string { return id.split('#')[0]; }

function splitText(text: string, frac: number): [string, string] {
  const target = Math.max(1, Math.floor(text.length * frac));
  const stops = '。！？；.!?;，,、 ';
  let cut = target;
  for (let i = target; i > target * 0.5; i--) if (stops.includes(text[i])) { cut = i + 1; break; }
  return [text.slice(0, cut), text.slice(cut)];
}

/** Split a passage taller than a whole column into continuation chunks
 * (same line ref, `#2`, `#3`…) so no page ever clips or scrolls. */
export function splitPassage<T extends Passage>(p: T, layout: ReaderLayout,
  sizes: TypeSizes, opts: {showPinyin: boolean; showEnglish: boolean;
  spanCount: number; hasNote: boolean}): T[] {
  const h = estimatePassageHeight(p, layout, sizes, opts);
  if (h <= layout.availableHeight) return [p];
  const frac = Math.min(0.85, (layout.availableHeight / h) * 0.9);
  const head: T = {...p}; const tail: T = {...p};
  for (const f of ['zh', 'py', 'en'] as const) {
    const v = p[f]; if (!v) continue;
    const [a, b] = splitText(v, frac); head[f] = a; tail[f] = b;
  }
  const base = lineRef(p.id);
  const n = p.id.includes('#') ? Number(p.id.split('#')[1]) : 1;
  head.id = n === 1 ? base : `${base}#${n}`;
  tail.id = `${base}#${n + 1}`;
  return [...splitPassage(head, layout, sizes, opts), ...splitPassage(tail, layout, sizes, opts)];
}
