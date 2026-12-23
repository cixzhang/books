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
  const hl = ordered(input.highlights, input.passages);
  if (hl.length) sections.push(
    `## Highlights\n\n${hl.map(r => entry(r)).join('\n\n')}`);
  const noteRefs = ordered(Object.keys(input.notes), input.passages);
  if (noteRefs.length) sections.push(
    `## Annotations\n\n${noteRefs.map(r => entry(r, input.notes[r])).join('\n\n')}`);
  const bm = ordered(input.bookmarks, input.passages);
  if (bm.length) sections.push(
    `## Bookmarks\n\n${bm.map(r => entry(r)).join('\n\n')}`);
  const head = [`# ${input.title}`,
    input.author ? `by ${input.author}` : ''].filter(Boolean).join('\n\n');
  return sections.length
    ? `${head}\n\n${sections.join('\n\n')}\n`
    : `${head}\n\n_No highlights, annotations, or bookmarks yet._\n`;
}

export function exportCount(input: ExportInput): number {
  return new Set(input.highlights.map(lineRef)).size +
    Object.keys(input.notes).length +
    new Set(input.bookmarks.map(lineRef)).size;
}
