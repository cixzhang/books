// Markdown export of the reader's own marks: highlights, annotations,
// bookmarks. Pure (no RN imports) so validate.py can compile and run
// it. Human line refs only (¶n, Ch.N ¶n multi-chapter) — raw passage
// IDs never leave the app, same rule as the UI (AGENTS.md #20).
import {chapterRef, chapterStarts, humanRef, lineRef} from './paginate';
import type {Passage} from './types';

export interface ExportInput {
  title: string;
  author?: string;
  passages: Passage[]; // merged (plugin layers applied), reading order
  highlights: string[]; // passage refs
  /** Phrase highlights (build 12): quoted text + its passage ref. */
  rangeHighlights?: {ref: string; text: string}[];
  notes: Record<string, string>; // passage ref -> annotation
  bookmarks: string[]; // passage refs
  chapters?: {passages: number}[]; // declared chapters: refs become Ch.N ¶n
}

function quote(p: Passage | undefined): string {
  if (!p) return '';
  const lines = [p.zh, p.py, p.en].filter(Boolean) as string[];
  return lines.flatMap(t => t.split('\n')).map(l => `> ${l}`).join('\n');
}

/** Entries in reading order; refs whose passage is gone (book updated)
 * keep their place at the end rather than vanishing from the export. */
function ordered(refs: string[], passages: Passage[]): string[] {
  const index = new Map(passages.map((p, i) => [lineRef(p.id), i]));
  return [...new Set(refs.map(lineRef))].sort((a, b) =>
    (index.get(a) ?? Number.MAX_SAFE_INTEGER) -
    (index.get(b) ?? Number.MAX_SAFE_INTEGER) || a.localeCompare(b));
}

export function buildMarkdownExport(input: ExportInput): string {
  const byRef = new Map(input.passages.map(p => [lineRef(p.id), p]));
  const indexOf = new Map(input.passages.map((p, i) => [lineRef(p.id), i]));
  const starts = chapterStarts(input.chapters);
  // Multi-chapter: Ch.N ¶n (chapter-local). A ref whose passage is
  // gone (book updated) keeps its bare ¶n — no chapter to qualify by.
  const displayRef = (ref: string) => {
    const i = indexOf.get(ref);
    return i === undefined ? humanRef(ref) : chapterRef(i, starts);
  };
  const entry = (ref: string, extra?: string) => {
    const q = quote(byRef.get(ref));
    return [`### ${displayRef(ref)}`, q, extra].filter(Boolean).join('\n\n');
  };
  const sections: string[] = [];
  // Total export cap (NO-GO round 8): at user-mark caps the
  // markdown string reached 200MB for the share sheet. Entries
  // accumulate to 5M chars; the rest are counted, not silent.
  let exportChars = 0; let omitted = 0;
  const capEntries = (entries: (() => string)[]): string[] => {
    // Lazy (NO-GO round 9): entries build only while under cap;
    // past it they are counted without constructing strings.
    const out: string[] = [];
    for (const build of entries) {
      if (exportChars > 5_000_000) { omitted++; continue; }
      const e = build();
      if (exportChars + e.length > 5_000_000) { omitted++; continue; }
      exportChars += e.length; out.push(e);
    }
    return out;
  };
  const hl = ordered(input.highlights, input.passages);
  // Phrase highlights export their exact quoted phrase (not the
  // whole passage), in reading order alongside passage highlights.
  const phrases = [...(input.rangeHighlights ?? [])].sort((a, b) =>
    (indexOf.get(lineRef(a.ref)) ?? Number.MAX_SAFE_INTEGER) -
    (indexOf.get(lineRef(b.ref)) ?? Number.MAX_SAFE_INTEGER));
  const hlEntries = [
    ...hl.map(r => ({at: indexOf.get(r) ?? Number.MAX_SAFE_INTEGER,
      md: () => entry(r)})),
    ...phrases.map(p => ({
      at: indexOf.get(lineRef(p.ref)) ?? Number.MAX_SAFE_INTEGER,
      md: () => `### ${displayRef(lineRef(p.ref))}\n\n> ${p.text.slice(0, 20000).replace(/\n/g, '\n> ')}`,
    })),
  ].sort((a, b) => a.at - b.at).map(e => e.md);
  const cappedHl = capEntries(hlEntries);
  if (cappedHl.length) sections.push(
    `## Highlights\n\n${cappedHl.join('\n\n')}`);
  const noteRefs = ordered(Object.keys(input.notes), input.passages);
  const cappedNotes = capEntries(
    noteRefs.map(r => () => entry(r, input.notes[r])));
  if (cappedNotes.length) sections.push(
    `## Annotations\n\n${cappedNotes.join('\n\n')}`);
  const bm = ordered(input.bookmarks, input.passages);
  const cappedBm = capEntries(bm.map(r => () => entry(r)));
  if (cappedBm.length) sections.push(
    `## Bookmarks\n\n${cappedBm.join('\n\n')}`);
  if (omitted) sections.push(
    `_Export capped: ${omitted} entries omitted past 5M characters._`);
  const head = [`# ${input.title}`,
    input.author ? `by ${input.author}` : ''].filter(Boolean).join('\n\n');
  return sections.length
    ? `${head}\n\n${sections.join('\n\n')}\n`
    : `${head}\n\n_No highlights, annotations, or bookmarks yet._\n`;
}

export function exportCount(input: ExportInput): number {
  return new Set(input.highlights.map(lineRef)).size +
    (input.rangeHighlights?.length ?? 0) +
    Object.keys(input.notes).length +
    new Set(input.bookmarks.map(lineRef)).size;
}
