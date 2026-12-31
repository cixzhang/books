// Pure reader logic for build 11: dictionary lookup beyond book
// spans, reading stats / time-left, read-aloud queue, and catalog
// URL handling. No React Native imports — validate.py compiles and
// unit-checks this file directly.
import type {
  BookPackage, Entity, Passage, SettingDef, Span, ViewPackage,
} from './types';

/* ---------------- Dictionary ----------------
 * On-device only. Entries come from the book package itself (vocab /
 * practice spans + entity index); any other word still resolves to
 * its occurrences in the book text. There is no system-dictionary
 * API in React Native / Expo core (iOS UIReferenceLibraryViewController
 * is not exposed), so nothing here pretends to be one. */
export interface DictEntry {
  text: string; kind: string; detail: string;
  source: 'span' | 'entity';
  /** The entity behind an entity entry (character sheet). */
  entity?: Entity;
  /** Precomputed once at build (NO-GO round 7): lookup runs per
   * keystroke and must not re-lowercase every headword/detail.
   * aliasLowers lets 玄德 / Xuande find Liu Bei without minting
   * a duplicate browse row per alias. */
  headLower: string; detailLower: string; aliasLowers?: string[];
}
export function buildDictionary(
  spans: Span[],
  entities: Entity[],
): DictEntry[] {
  const byKey = new Map<string, DictEntry>();
  const add = (e: Omit<DictEntry,
      'headLower' | 'detailLower' | 'aliasLowers'>) => {
    const k = `${e.text}\u0000${e.kind}`;
    const prev = byKey.get(k);
    if (!prev || e.detail.length > prev.detail.length)
      byKey.set(k, {...e, headLower: e.text.toLowerCase(),
        detailLower: e.detail.toLowerCase(),
        ...(e.entity?.aliases?.length
          ? {aliasLowers: e.entity.aliases.map(
              a => a.toLowerCase())} : {})});
  };
  for (const sp of spans) {
    if (sp.text?.trim()) add({text: sp.text, kind: sp.kind,
      detail: sp.detail ?? '', source: 'span'});
  }
  for (const ent of entities) {
    if (ent.name?.trim()) add({text: ent.name, kind: ent.kind,
      detail: ent.detail ?? '', source: 'entity', entity: ent});
  }
  return [...byKey.values()].sort((a, b) => a.text.localeCompare(b.text));
}

export const MAX_QUERY_CHARS = 100;
export function normalizeQuery(q: string): string {
  return q.slice(0, MAX_QUERY_CHARS).trim().toLowerCase().replace(/^[\s"'“”‘’.,;:!?()[\]{}]+|[\s"'“”‘’.,;:!?()[\]{}]+$/g, '');
}

/** Ranked lookup: exact headword, headword inside the query (a tapped
 * phrase containing a known word), prefix, substring, then a match
 * inside a definition. Works for CJK substrings and Latin words. */
export function lookupDictionary(
  query: string, entries: DictEntry[], limit = 20,
): DictEntry[] {
  return lookupDictionaryWithTotal(query, entries, limit).entries;
}
export function lookupDictionaryWithTotal(
  query: string, entries: DictEntry[], limit = 20,
): {entries: DictEntry[]; total: number} {
  const q = normalizeQuery(query);
  if (!q) return {entries: [], total: 0};
  const scored: {e: DictEntry; rank: number}[] = [];
  for (const e of entries) {
    const head = e.headLower ?? e.text.toLowerCase();
    let rank = -1;
    if (head === q) rank = 0;
    else if (q.length > head.length && q.includes(head)) rank = 1;
    else if (head.startsWith(q)) rank = 2;
    else if (head.includes(q)) rank = 3;
    else if ((e.detailLower ?? e.detail.toLowerCase()).includes(q)) rank = 4;
    // Alias match (玄德 → 劉備): exact alias ranks with exact
    // headword, alias-in-query / prefix / substring likewise.
    if (e.aliasLowers?.length) {
      for (const a of e.aliasLowers) {
        let ar = -1;
        if (a === q) ar = 0;
        else if (q.length > a.length && q.includes(a)) ar = 1;
        else if (a.startsWith(q)) ar = 2;
        else if (a.includes(q)) ar = 3;
        if (ar >= 0 && (rank < 0 || ar < rank)) rank = ar;
        if (rank === 0) break;
      }
    }
    if (rank >= 0) scored.push({e, rank});
  }
  const total = scored.length;
  // Bounded selection (NO-GO round 8): sorting all matches per
  // keystroke at 150k entries cost 44-62ms; bucket by rank and
  // sort only until the limit is filled.
  const buckets: typeof scored[] = [[], [], [], [], []];
  for (const x of scored) buckets[x.rank].push(x);
  const out: DictEntry[] = [];
  for (let rank = 0; rank <= 4 && out.length < limit; rank++) {
    let bucket = buckets[rank];
    const cmp = (a: typeof bucket[number], b: typeof bucket[number]) =>
      a.e.text.length - b.e.text.length ||
      a.e.text.localeCompare(b.e.text);
    // Bounded top-k: heap-select instead of sorting a huge bucket.
    const need = limit - out.length;
    if (bucket.length > need * 4) {
      const heap: typeof bucket = [];
      for (const x of bucket) {
        if (heap.length < need) {
          heap.push(x);
          let i = heap.length - 1;
          while (i > 0) {
            const parent = (i - 1) >> 1;
            if (cmp(heap[i], heap[parent]) <= 0) break;
            [heap[i], heap[parent]] = [heap[parent], heap[i]];
            i = parent;
          }
        } else if (cmp(x, heap[0]) < 0) {
          heap[0] = x;
          let i = 0;
          for (;;) {
            const l = i * 2 + 1; const r = l + 1;
            let worst = i;
            if (l < heap.length && cmp(heap[l], heap[worst]) > 0)
              worst = l;
            if (r < heap.length && cmp(heap[r], heap[worst]) > 0)
              worst = r;
            if (worst === i) break;
            [heap[i], heap[worst]] = [heap[worst], heap[i]];
            i = worst;
          }
        }
      }
      bucket = heap;
    }
    bucket.sort(cmp);
    for (const x of bucket) {
      if (out.length >= limit) break;
      out.push(x.e);
    }
  }
  return {entries: out, total};
}

export interface Occurrence {
  index: number; id: string; field: 'zh' | 'en' | 'py'; snippet: string;
}
/** Every passage containing the query, in reading order, with a
 * context snippet. This is what makes lookup work for words the
 * book never declared as spans/entities. */
export interface SearchIndexEntry {
  index: number; id: string;
  fields: {field: 'zh' | 'en' | 'py'; text: string; lower: string}[];
}
/** Lowercased book text built once per book (NO-GO round 7):
 * search/occurrence keystrokes scan this, never re-lowercase
 * 16M chars (and never re-lowercase the query per field). */
export function buildSearchIndex(passages: Passage[]): SearchIndexEntry[] {
  return passages.map((p, index) => ({index, id: p.id,
    fields: (['zh', 'en', 'py'] as const).flatMap(field => {
      const text = p[field];
      return text ? [{field, text, lower: text.toLowerCase()}] : [];
    })}));
}
export function searchIndex(
  query: string, index: SearchIndexEntry[], limit = 30,
): {total: number; shownIndices: number[]} {
  const q = normalizeQuery(query);
  if (!q) return {total: 0, shownIndices: []};
  let total = 0; const shownIndices: number[] = [];
  for (const e of index) {
    if (e.fields.some(f => f.lower.includes(q))) {
      total++;
      if (shownIndices.length < limit) shownIndices.push(e.index);
    }
  }
  return {total, shownIndices};
}
export function findOccurrences(
  query: string, passages: Passage[], limit = 20,
  index?: SearchIndexEntry[],
): {total: number; shown: Occurrence[]} {
  const q = normalizeQuery(query);
  if (!q) return {total: 0, shown: []};
  const shown: Occurrence[] = [];
  let total = 0;
  const entries = index ?? buildSearchIndex(passages);
  entries.forEach(e => {
    const index = e.index;
    for (const {field, text, lower} of e.fields) {
      const at = lower.indexOf(q);
      if (at < 0) continue;
      total++;
      if (shown.length < limit) {
        const from = Math.max(0, at - 36);
        const to = Math.min(text.length, at + q.length + 36);
        shown.push({index, id: e.id, field,
          snippet: `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`});
      }
      break; // one occurrence row per passage
    }
  });
  return {total, shown};
}


/* ---------------- Indexes / single-pass counts (NO-GO round 6) ----
 * Package caps allow 100k spans, 50k entities, and 250k passages,
 * so per-passage scans of the span list (pagination asked for every
 * passage's spans) and per-entity scans of the book (entity panel
 * counts) were quadratic hangs on a crafted-but-legal package.
 * Both are built once and memoized by the reader. */
export function indexSpansByPassage(
  spans: Span[],
): Map<string, Span[]> {
  const byPassage = new Map<string, Span[]>();
  for (const sp of spans) {
    const list = byPassage.get(sp.passageId);
    if (list) list.push(sp); else byPassage.set(sp.passageId, [sp]);
  }
  return byPassage;
}
export function indexPassagesById(
  passages: Passage[],
): Map<string, number> {
  const byId = new Map<string, number>();
  passages.forEach((p, i) => { if (!byId.has(p.id)) byId.set(p.id, i); });
  return byId;
}

/** Inline-mark surface forms for one entity (build 19): name +
 * aliases, deduped. Single-character forms never mark — 備 alone
 * (or a lone Latin letter) occurs inside unrelated words and
 * would underline half the page; the entity still lives in the
 * panel/dictionary under its full name. */
export function entityMarkTexts(entity: Entity): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const t of [entity.name, ...(entity.aliases ?? [])]) {
    if (!t || t.length < 2 || seen.has(t)) continue;
    seen.add(t); out.push(t);
  }
  return out;
}
/** One inline mark: a Span-shaped tap target carrying its entity,
 * so the anchored card renders the character sheet. A surface
 * form claimed by two entities marks for the first declared
 * (package data is checked for collisions in validate.py). */
export interface EntityMark extends Span { entity: Entity; }
export function buildEntityMarks(entities: Entity[]): EntityMark[] {
  const seen = new Set<string>(); const out: EntityMark[] = [];
  for (const entity of entities)
    for (const text of entityMarkTexts(entity)) {
      if (seen.has(text)) continue;
      seen.add(text);
      out.push({passageId: '', kind: entity.kind, text,
        detail: entity.detail, entity});
    }
  // Longest first: 劉玄德 wins over 玄德 at the same position
  // (buildSegments re-sorts, but candidate order is the tiebreak
  // and the mark index keeps first-declared per text).
  return out.sort((a, b) => b.text.length - a.text.length);
}
/** Resolve a relation/display name against the index by primary
 * name first, then alias (劉玄德 → 劉備). */
export function resolveEntity(
  entities: Entity[], name: string,
): Entity | undefined {
  return entities.find(e => e.name === name) ??
    entities.find(e => e.aliases?.includes(name));
}

/** Compact Aho-Corasick automaton (NO-GO rounds 7-8): one
 * transition Map keyed node|char + typed arrays, dictionary-
 * suffix links instead of copied outputs. Node count is bounded
 * by total pattern length, which package-guard caps in
 * aggregate (entity names 500k chars). Scanning is
 * O(text + matches); per-scan node stamps stop output-chain
 * walks at already-walked nodes. */
interface AcAutomaton {
  trans: Map<string, number>;
  fail: Int32Array; dict: Int32Array;
  out: (number[] | undefined)[];
  nodes: number;
  // Per-scan node stamps: a node whose output chain was fully
  // walked this scan is not walked again (suffix-nested
  // patterns stay linear), but an already-counted ENTITY must
  // not stop the chain — its suffix/shared patterns may belong
  // to entities not yet counted (validator NO-GO build 19:
  // "Xuande Alice" undercounted a "lice" entity because 劉備
  // was already seen via Xuande when Alice matched).
  nodeSeen: Int32Array; scanSeq: number;
}
function buildAc(patterns: Map<string, number[]>): AcAutomaton {
  const trans = new Map<string, number>();
  const fail: number[] = [0];
  const dict: number[] = [-1];
  const out: (number[] | undefined)[] = [undefined];
  const children: [string, number][][] = [[]];
  for (const [name, idxs] of patterns) {
    let node = 0;
    for (const ch of name) {
      const k = node + '|' + ch;
      let child = trans.get(k);
      if (child === undefined) {
        child = fail.length;
        trans.set(k, child);
        fail.push(0); dict.push(-1); out.push(undefined);
        children.push([]);
        children[node].push([ch, child]);
      }
      node = child;
    }
    out[node] = idxs;
  }
  const queue: number[] = [];
  for (const [, child] of children[0]) queue.push(child);
  for (let q = 0; q < queue.length; q++) {
    const node = queue[q];
    const f = fail[node];
    dict[node] = out[f]?.length ? f : dict[f];
    for (const [ch, child] of children[node]) {
      let ff = f;
      while (ff && !trans.has(ff + '|' + ch)) ff = fail[ff];
      fail[child] = trans.get(ff + '|' + ch) ?? 0;
      queue.push(child);
    }
  }
  return {trans, fail: Int32Array.from(fail),
    dict: Int32Array.from(dict), out, nodes: fail.length,
    nodeSeen: new Int32Array(fail.length), scanSeq: 0};
}
function scanAc(
  ac: AcAutomaton, text: string,
  visit: (patternIndex: number) => boolean,
): void {
  // Every pattern index on the chain is visited; dedupe is
  // the caller's seen-stamp. The node stamp (not visit's
  // return) bounds chain walks: reaching a node already
  // walked this scan means its suffix chain was too.
  if (++ac.scanSeq >= 2147483647) {
    ac.nodeSeen.fill(0); ac.scanSeq = 1;
  }
  const seq = ac.scanSeq;
  let node = 0;
  for (const ch of text) {
    while (node && !ac.trans.has(node + '|' + ch))
      node = ac.fail[node];
    node = ac.trans.get(node + '|' + ch) ?? 0;
    for (let n = node; n > 0; n = ac.dict[n]) {
      if (ac.nodeSeen[n] === seq) break;
      ac.nodeSeen[n] = seq;
      const out = ac.out[n];
      if (out) for (const pi of out) visit(pi);
    }
  }
}

export function entityPassageCounts(
  entities: Entity[], passages: Passage[],
): number[] {
  const counts = new Array<number>(entities.length).fill(0);
  // Patterns are every markable surface form (name + aliases),
  // so 玄德 passages count for 劉備; a form shared by two
  // entities counts for both. Scanning covers zh AND en (the
  // old en-only scan counted 0 for every Chinese name in
  // sanguo), joined with NUL so no pattern matches across the
  // field boundary.
  const byText = new Map<string, number[]>();
  entities.forEach((e, i) => {
    // The name itself always counts (even a single character);
    // aliases count only in their markable (>=2 char) forms.
    const texts = [...new Set([e.name,
      ...(e.aliases ?? []).filter(a => a.length >= 2)])]
      .filter(Boolean);
    if (!texts.length) {
      // Legacy semantics: an empty name matches everywhere.
      if (!e.name) counts[i] = passages.length;
      return;
    }
    for (const t of texts) {
      const list = byText.get(t);
      if (list) { if (!list.includes(i)) list.push(i); }
      else byText.set(t, [i]);
    }
  });
  if (!byText.size) return counts;
  const ac = buildAc(byText);
  const seenAt = new Int32Array(entities.length).fill(-1);
  passages.forEach((p, pi) => {
    const text = (p.zh ?? '') + '\u0000' + (p.en ?? '');
    if (text.length < 2) return;
    scanAc(ac, text, ei => {
      if (seenAt[ei] === pi) return false;
      seenAt[ei] = pi; counts[ei]++;
      return true;
    });
  });
  return counts;
}

/** Inline-mark index (NO-GO round 8): trigram buckets re-scanned
 * per text position were quadratic when 50k marks shared a
 * trigram. Marks now compile to the same AC automaton, built
 * once per book; each passage scan is O(text + matches). */
export interface MarkIndex<T extends {text: string}> {
  ac: AcAutomaton; marks: T[];
}
export function indexMarks<T extends {text: string}>(
  marksIn: T[],
): MarkIndex<T> {
  const seen = new Set<string>();
  const marks: T[] = [];
  const byText = new Map<string, number[]>();
  for (const m of marksIn) {
    if (!m.text || seen.has(m.text)) continue;
    seen.add(m.text);
    byText.set(m.text, [marks.length]);
    marks.push(m);
  }
  return {ac: buildAc(byText), marks};
}
export function marksInText<T extends {text: string}>(
  index: MarkIndex<T>, text: string,
): T[] {
  if (!text || !index.marks.length) return [];
  const found: T[] = [];
  const seen = new Uint8Array(index.marks.length);
  scanAc(index.ac, text, mi => {
    if (seen[mi]) return false;
    seen[mi] = 1; found.push(index.marks[mi]);
    return true;
  });
  return found;
}

/* ---------------- Reading time / stats ----------------
 * A passage's zh and en are translations of each other, so time is
 * estimated from ONE field (zh when present, else en) — never the
 * sum, which would double-count bilingual books. Rates are stated
 * assumptions, not measurements: 350 CJK chars/min, 200 Latin
 * words/min. */
export const CJK_CHARS_PER_MIN = 350;
export const LATIN_WORDS_PER_MIN = 200;
const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/g;
function passageMinutes(p: Passage): number {
  const text = p.zh ?? p.en ?? '';
  if (!text) return 0;
  const cjk = (text.match(CJK) ?? []).length;
  const latinWords = text.replace(CJK, ' ').split(/\s+/)
    .filter(w => /[A-Za-z0-9]/.test(w)).length;
  return cjk / CJK_CHARS_PER_MIN + latinWords / LATIN_WORDS_PER_MIN;
}
export function readingMinutes(passages: Passage[],
    from = 0, to = passages.length): number {
  let minutes = 0;
  for (let i = Math.max(0, from); i < Math.min(to, passages.length); i++)
    minutes += passageMinutes(passages[i]);
  return minutes;
}
/** Prefix sums of per-passage reading minutes (length+1), built
 * once per book (NO-GO round 6): time-left in chapter/book is then
 * a subtraction per render instead of a regex scan of the whole
 * remaining book on every swipe/render. */
export function readingMinutesPrefix(passages: Passage[]): number[] {
  const prefix = new Array<number>(passages.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < passages.length; i++)
    prefix[i + 1] = prefix[i] + passageMinutes(passages[i]);
  return prefix;
}
export function readingMinutesBetween(
  prefix: number[], from: number, to: number,
): number {
  const lo = Math.max(0, Math.min(prefix.length - 1, from));
  const hi = Math.max(lo, Math.min(prefix.length - 1, to));
  return prefix[hi] - prefix[lo];
}
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return 'under a minute';
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  return formatMinutes(seconds / 60);
}

export interface ReadingStats {
  totalSeconds: number; todaySeconds: number; todayDate: string;
  sessions: number; lastReadAt: number; furthestIndex: number;
  /** Per-book daily history (build 22): local date -> seconds,
   * capped 400 days like the global daily record. Optional so
   * pre-build-22 stored stats and sync bundles load unchanged;
   * mergeStats seeds it from todaySeconds on first write. */
  days?: Record<string, number>;
}
export const EMPTY_STATS: ReadingStats = {
  totalSeconds: 0, todaySeconds: 0, todayDate: '',
  sessions: 0, lastReadAt: 0, furthestIndex: 0, days: {},
};
export const MAX_STATS_DAYS = 400;
/** Guard a per-book day map: valid local dates only, no future
 * past timezone skew, each day capped at 24h, newest 400 kept. */
export function guardStatsDays(v: unknown, now = Date.now()):
    Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const limit = localDate(now + 24 * 3600 * 1000);
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(([k, sec]) => /^\d{4}-\d{2}-\d{2}$/.test(k) &&
      k <= limit && guardTodayDate(k, now) === k &&
      typeof sec === 'number' && Number.isFinite(sec) && sec > 0)
    .sort(([a], [b]) => a < b ? -1 : 1)
    .slice(-MAX_STATS_DAYS);
  const out: Record<string, number> = {};
  for (const [k, sec] of entries)
    out[k] = Math.min(sec as number, 24 * 3600);
  return out;
}
/** Last `count` local days ending today, oldest first, zero-filled
 * so the history view shows gaps honestly. */
export function recentReadingDays(
  days: Record<string, number> | undefined, now: number, count = 7,
): {date: string; seconds: number}[] {
  const out: {date: string; seconds: number}[] = [];
  const base = new Date(now);
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(),
      base.getDate() - i);
    const k = localDate(d.getTime());
    out.push({date: k, seconds: Math.min(24 * 3600,
      Math.max(0, days?.[k] ?? 0))});
  }
  return out;
}
function localDate(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  // Zero-padded so date strings sort chronologically (sync merge
  // compares todayDate lexicographically).
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** Fold elapsed reading time into persisted stats. `today` resets on
 * the local calendar day; furthestIndex only ever moves forward. */
export function mergeStats(prevIn: ReadingStats, addSeconds: number,
    now: number, furthestIndex: number, newSession = false): ReadingStats {
  const prev = guardStats(prevIn);
  const today = localDate(now);
  const sameDay = prev.todayDate === today;
  const add = Number.isFinite(addSeconds)
    ? Math.min(24 * 3600, Math.max(0, addSeconds)) : 0;
  const days = {...(prev.days ?? {})};
  // Seed history from the pre-build-22 today fields once, so
  // upgrading does not erase today's already-read time.
  if (prev.todayDate && prev.todaySeconds > 0)
    days[prev.todayDate] = Math.max(
      days[prev.todayDate] ?? 0, prev.todaySeconds);
  if (add > 0)
    days[today] = Math.min(24 * 3600, (days[today] ?? 0) + add);
  const kept = Object.keys(days).sort().slice(-MAX_STATS_DAYS);
  const trimmed: Record<string, number> = {};
  for (const k of kept) trimmed[k] = days[k];
  return {
    totalSeconds: prev.totalSeconds + add,
    todaySeconds: trimmed[today] ??
      ((sameDay ? prev.todaySeconds : 0) + add),
    todayDate: today,
    days: trimmed,
    sessions: prev.sessions + (newSession ? 1 : 0),
    lastReadAt: now,
    furthestIndex: Math.max(prev.furthestIndex,
      Number.isFinite(furthestIndex) ? furthestIndex : 0),
  };
}

/* ---------------- Read-aloud queue ----------------
 * Honest partial: RN/Expo core ships no speech engine and this app
 * adds no native dependency for one, so build 11 builds and previews
 * the exact queue (passages from the current place, sentence-chunked,
 * language per chunk) without claiming to speak it. When a speech
 * module is adopted, it consumes this queue unchanged. */
export interface SpeechChunk {
  index: number; id: string; text: string; language: 'zh-CN' | 'en-US';
}
export function buildSpeechQueue(passages: Passage[], fromIndex: number,
    prefer: 'auto' | 'zh' | 'en', maxChunks = 12): SpeechChunk[] {
  const chunks: SpeechChunk[] = [];
  for (let i = Math.max(0, fromIndex);
       i < passages.length && chunks.length < maxChunks; i++) {
    const p = passages[i];
    // Preferred field, falling back per passage (sanguo English is
    // Ch. 1 only — past that the queue honestly switches to zh and
    // labels the chunk language instead of going silent).
    const field = prefer === 'en'
      ? (p.en ? 'en' : 'zh')
      : prefer === 'zh' ? (p.zh ? 'zh' : 'en') : (p.zh ? 'zh' : 'en');
    const text = (field === 'zh' ? p.zh : p.en)?.trim();
    if (!text) continue;
    const sentences = text.split(/(?<=[。！？.!?])\s*/).filter(Boolean);
    let buf = '';
    const push = () => {
      if (buf.trim() && chunks.length < maxChunks) {
        chunks.push({index: i, id: p.id, text: buf.trim(),
          language: field === 'zh' ? 'zh-CN' : 'en-US'});
      }
      buf = '';
    };
    for (const s of sentences) {
      if (buf && buf.length + 1 + s.length > 180) push();
      if (s.length > 180) { // hard-split an over-long sentence
        push();
        for (let at = 0; at < s.length; at += 180) {
          buf = s.slice(at, at + 180); push();
        }
      } else buf += (buf ? ' ' : '') + s;
    }
    push();
  }
  return chunks;
}

/* ---------------- Catalogs ----------------
 * A catalog is any library.json or OPDS feed the user points at.
 * Accept a folder URL (…/books/ → …/books/library.json), a direct
 * .json/.xml/.atom URL, an OPDS path (…/opds, …/opds/books — kept
 * as-is, store.ts sniffs the feed), or a bare host/path (https
 * assumed). Anything else is rejected, not guessed at. */
export function normalizeCatalogUrl(input: string): string | null {
  let s = input.trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
  const path = /\.(json|xml|atom)$/i.test(u.pathname) ||
      /(^|\/)opds(\/|$)/i.test(u.pathname)
    ? u.pathname
    : `${u.pathname.replace(/\/?$/, '/')}library.json`;
  return `${u.protocol}//${u.host}${path}${u.search}`;
}
export function catalogLabel(url: string): string {
  try {
    const u = new URL(url);
    const dir = u.pathname.replace(/[^/]+$/, '');
    return dir && dir !== '/' ? `${u.host}${dir.replace(/\/$/, '')}` : u.host;
  } catch { return url; }
}
export function dedupeCatalogUrls(
  urls: string[], cap = MAX_CATALOGS,
): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const raw of urls) {
    // MAX_CATALOGS is declared with the concurrency helpers
    // below; a stored list past it is trimmed to the bound the
    // add-catalog UI enforces, never fetched unbounded. Callers
    // that must reject instead of trim (sync merge) pass a huge
    // cap and check the true union size themselves.
    if (out.length >= cap) break;
    const n = normalizeCatalogUrl(raw);
    if (n && !seen.has(n)) { seen.add(n); out.push(n); }
  }
  return out;
}


/* ---------------- Stored user data guards (NO-GO round 7) ----
 * Per-book user data (settings/progress/practice/notes/
 * bookmarks/highlights/rangeHighlights/stats/theme) was cast
 * straight from AsyncStorage: settings=null crashed on
 * settings.font, bookmarks="p1" on toggle, rangeHighlights=
 * [null] in pagination, stats={} persisted NaNs back as nulls.
 * Every key is shape-guarded, capped, and deduped on load;
 * malformed entries drop, valid ones survive. */
export const MAX_USER_MARKS = 10000;
export const MAX_NOTE_CHARS = 10000;
function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function finiteNonNeg(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}
export function guardStringList(v: unknown, max = MAX_USER_MARKS): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>(); const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string' || !x || x.length > 500 || seen.has(x))
      continue;
    seen.add(x); out.push(x);
    if (out.length >= max) break;
  }
  return out;
}
export function guardNotes(v: unknown): Record<string, string> {
  // Null-prototype: a note keyed '__proto__' is data, not a
  // prototype mutation (plain-object assignment would drop it).
  const out: Record<string, string> = Object.create(null);
  if (!isRec(v)) return out;
  let n = 0;
  for (const [k, val] of Object.entries(v)) {
    if (n >= MAX_USER_MARKS) break;
    if (!k || k.length > 500 || typeof val !== 'string' || !val) continue;
    out[k] = val.slice(0, MAX_NOTE_CHARS); n++;
  }
  return out;
}
export function guardSettingsValues(
  v: unknown, defaults: Record<string, boolean | number | string>,
): Record<string, boolean | number | string> {
  const out: Record<string, boolean | number | string> =
    Object.assign(Object.create(null), defaults);
  if (!isRec(v)) return out;
  let n = 0;
  for (const [k, val] of Object.entries(v)) {
    if (n >= 256) break;
    if (!k || k.length > 100) continue;
    if (typeof val === 'boolean') { out[k] = val; n++; }
    else if (typeof val === 'number' && Number.isFinite(val)) {
      out[k] = Math.max(-10000, Math.min(10000, val)); n++;
    } else if (typeof val === 'string') {
      out[k] = val.slice(0, 500); n++;
    }
  }
  return out;
}
export function guardProgress(v: unknown):
    {percent: number; ref?: string; spreadRef?: string;
     offset?: number} {
  if (!isRec(v)) return {percent: 0};
  const percent = Math.min(100, finiteNonNeg(v.percent));
  // Exact restore (build 22): ref is the anchor passage;
  // spreadRef/offset record where it sat on its page so restart
  // lands on the same page without rewriting the anchor to the
  // spread's first passage (¶16 -> ¶15 flip, Cindy 2026-12-27).
  return {percent,
    ...(typeof v.ref === 'string' && v.ref && v.ref.length <= 500
      ? {ref: v.ref} : {}),
    ...(typeof v.spreadRef === 'string' && v.spreadRef &&
        v.spreadRef.length <= 500 ? {spreadRef: v.spreadRef} : {}),
    ...(typeof v.offset === 'number' && Number.isFinite(v.offset)
      ? {offset: Math.min(10000,
          Math.max(0, Math.floor(v.offset)))} : {})};
}
/** Sanity bounds for reading stats (build-15 validator NO-GO):
 * imported/stored stats are untrusted — a bundle claiming 1e15
 * seconds, a million sessions a day, or a last-read time in the
 * next century must clamp to plausible values, not poison the
 * stats panel and every future merge (max-merge never recovers). */
export const MAX_STATS_TOTAL_SECONDS = 10 * 365.25 * 24 * 3600;
export const MAX_STATS_SESSIONS = 1_000_000;
/** Matches the package passage cap (epub MAX_PASSAGES). */
export const MAX_STATS_FURTHEST_INDEX = 250000;
/** Epoch timestamps may run this far ahead (clock skew) and no
 * further; date keys get a full day (timezone) in guardTodayDate. */
export const FUTURE_SKEW_MS = 5 * 60 * 1000;
export function clampFutureMs(t: number, now = Date.now()): number {
  return Math.min(t, now + FUTURE_SKEW_MS);
}
function guardTodayDate(v: unknown, now: number): string {
  if (typeof v !== 'string') return '';
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v.trim());
  if (!m) return '';
  const y = Number(m[1]); const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 ||
      date.getDate() !== d) return '';
  // A future "today" (past timezone skew) is corruption: drop it
  // so todaySeconds cannot pin itself to a day that never arrives.
  const tomorrow = new Date(now + 24 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  const key = `${y}-${p(mo)}-${p(d)}`;
  const limit = `${tomorrow.getFullYear()}-` +
    `${p(tomorrow.getMonth() + 1)}-${p(tomorrow.getDate())}`;
  return key <= limit ? key : '';
}
export function guardStats(v: unknown, now = Date.now()): ReadingStats {
  if (!isRec(v)) return {...EMPTY_STATS};
  const todaySeconds = Math.min(24 * 3600,
    finiteNonNeg(v.todaySeconds));
  return {
    totalSeconds: Math.min(MAX_STATS_TOTAL_SECONDS,
      Math.max(finiteNonNeg(v.totalSeconds), todaySeconds)),
    todaySeconds,
    todayDate: guardTodayDate(v.todayDate, now),
    sessions: Math.min(MAX_STATS_SESSIONS,
      Math.floor(finiteNonNeg(v.sessions))),
    lastReadAt: clampFutureMs(finiteNonNeg(v.lastReadAt), now),
    furthestIndex: Math.min(MAX_STATS_FURTHEST_INDEX,
      Math.floor(finiteNonNeg(v.furthestIndex))),
    days: guardStatsDays(v.days, now),
  };
}
export function guardRangeHighlights(v: unknown): RangeHighlight[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>(); const out: RangeHighlight[] = [];
  for (const x of v) {
    if (out.length >= MAX_USER_MARKS) break;
    if (!isRec(x)) continue;
    const {ref, field, start, end, text} = x;
    if (typeof ref !== 'string' || !ref || ref.length > 500) continue;
    if (field !== 'zh' && field !== 'en') continue;
    if (typeof start !== 'number' || typeof end !== 'number' ||
        !Number.isFinite(start) || !Number.isFinite(end)) continue;
    const s0 = Math.max(0, Math.floor(start));
    const e0 = Math.min(20000, Math.floor(end));
    if (e0 <= s0) continue;
    if (typeof text !== 'string' || !text || text.length > 20000)
      continue;
    const id = `${ref}:${field}:${s0}-${e0}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({id, ref, field, start: s0, end: e0, text});
  }
  return out;
}
export function guardThemeChoice(v: unknown): string {
  return typeof v === 'string' && /^[a-z0-9-]{1,64}$/.test(v)
    ? v : 'auto';
}
/** Aggregate library bounds (NO-GO round 7): per-book caps alone
 * allowed unbounded installed count/total text in one
 * AsyncStorage JSON value, re-stringified on every mutation. */
export const MAX_INSTALLED_BOOKS = 100;
export const MAX_LIBRARY_PASSAGE_CHARS = 64 * 1024 * 1024;
export function packagePassageChars(pkg: BookPackage): number {
  // Cover data URIs count too (NO-GO round 8): 100 max-size
  // covers alone were a 200MB AsyncStorage value passing caps.
  let n = (pkg.coverUrl?.length ?? 0) + pkg.source.length +
    JSON.stringify(pkg.meta).length;
  for (const p of pkg.passages)
    n += (p.zh?.length ?? 0) + (p.py?.length ?? 0) + (p.en?.length ?? 0) +
      (p.image?.length ?? 0) + (p.segments ?? []).reduce(
        (m, x) => m + x.text.length + (x.reading?.length ?? 0), 0);
  for (const sp of pkg.spans) n += sp.text.length + sp.detail.length;
  for (const pg of pkg.viewer?.pages ?? [])
    n += pg.text.length + (pg.image?.length ?? 0);
  for (const v of pkg.views ?? []) {
    for (const e of v.entities ?? [])
      n += e.name.length + e.detail.length +
        (e.aliases ?? []).reduce((m, a) => m + a.length, 0) +
        (e.relations ?? []).reduce(
          (m, r) => m + r.name.length + r.relation.length, 0) +
        (e.englishName?.length ?? 0) + (e.pinyin?.length ?? 0) +
        (e.courtesyName?.length ?? 0) + (e.faction?.length ?? 0) +
        (e.firstAppearance?.passageId.length ?? 0) +
        (e.firstAppearance?.chapterLabel?.length ?? 0);
    for (const a of v.augmentations ?? [])
      n += (a.zh?.length ?? 0) + (a.py?.length ?? 0) +
        (a.en?.length ?? 0) + (a.segments ?? []).reduce(
          (m, x) => m + x.text.length + (x.reading?.length ?? 0), 0);
    for (const st of v.strokes ?? [])
      n += st.char.length +
        st.paths.reduce((m, x) => m + x.length, 0);
  }
  return n;
}
export function libraryWithinCaps(list: BookPackage[]): string | null {
  if (list.length > MAX_INSTALLED_BOOKS)
    return `Library full (${MAX_INSTALLED_BOOKS} books) — remove a book first`;
  let total = 0;
  for (const pkg of list) {
    total += packagePassageChars(pkg);
    if (total > MAX_LIBRARY_PASSAGE_CHARS)
      return 'Library storage full — remove a book first';
  }
  return null;
}

/* ---------------- Phrase (range) highlights ----------------
 * Build 12. React Native core has no text-selection range API:
 * Text `selectable` offers system copy only, with no callback for
 * the selected range, and Astryx Text/Markdown expose no selection
 * hook either (checked contracts). So phrase selection is a
 * word/character picker: tap the first and last token of the
 * phrase in the passage menu. The stored highlight is a character
 * range in one field of one passage, rendered as an inline tint —
 * background only, so pagination heights never change. */
export interface RangeHighlight {
  id: string; ref: string; field: 'zh' | 'en';
  start: number; end: number; text: string;
}
export interface SelectToken {
  text: string; start: number; end: number; selectable: boolean;
}
/** Tokens cover the whole string with exact offsets: CJK characters
 * individually (no word boundaries to tap), Latin words with their
 * trailing punctuation, whitespace/punctuation runs unselectable. */
// Picker token cap (NO-GO round 5): the picker renders one
// ToggleButton per token, so tokenizing an unbounded passage
// (a package passage can be far longer than an EPUB-split one)
// built millions of tokens/buttons and hung the sheet. Past the
// cap this throws by name and the picker says so instead of
// truncating silently; passage-level highlight still works.
// 2000 tokens covers the longest real package passage field
// (sanguo zh 1277 chars = 1277 tokens) with room to spare.
export const MAX_SELECT_TOKENS = 2000;
export function tokenizeForSelection(text: string): SelectToken[] {
  const out: SelectToken[] = [];
  const re = /[㐀-鿿豈-﫿぀-ヿ가-힯]|[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*[.,;:!?…"'”’)\]]*|\s+|./gs;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const t = m[0];
    if (out.length >= MAX_SELECT_TOKENS)
      throw new Error(
        `phrase highlight: passage too long for the picker ` +
        `(cap ${MAX_SELECT_TOKENS} tokens)`);
    out.push({text: t, start: m.index, end: m.index + t.length,
      selectable: /[\p{L}\p{N}]/u.test(t)});
  }
  return out;
}
export function rangeFromTokens(
  ref: string, field: 'zh' | 'en', text: string,
  tokens: SelectToken[], first: number, last: number,
): RangeHighlight {
  const a = tokens[Math.min(first, last)];
  const b = tokens[Math.max(first, last)];
  if (!a || !b)
    throw new Error(
      `phrase highlight: token index out of bounds (${first}, ${last} ` +
      `for ${tokens.length} tokens)`);
  return {id: `${ref}:${field}:${a.start}-${b.end}`, ref, field,
    start: a.start, end: b.end, text: text.slice(a.start, b.end)};
}
/** Add a range, merging overlaps in the same passage+field into one
 * union highlight (text re-sliced from the passage). Exact
 * duplicates are a no-op. */
export function addRangeHighlight(
  list: RangeHighlight[], hl: RangeHighlight, passageText: string,
): RangeHighlight[] {
  let {start, end} = hl;
  const rest: RangeHighlight[] = [];
  for (const h of list) {
    if (h.ref === hl.ref && h.field === hl.field &&
        h.start <= end && start <= h.end) {
      start = Math.min(start, h.start);
      end = Math.max(end, h.end);
    } else rest.push(h);
  }
  return [...rest, {id: `${hl.ref}:${hl.field}:${start}-${end}`,
    ref: hl.ref, field: hl.field, start, end,
    text: passageText.slice(start, end)}];
}
export interface TextSegment {
  text: string; highlighted: boolean; mark?: number;
}
/** Split passage text into render segments combining phrase-
 * highlight ranges with inline entity/vocab marks (longest mark
 * first, non-overlapping — same rule the reader always used).
 * Segment texts concatenate back to the original exactly.
 *
 * Linear-ish (NO-GO round 5): the old version checked every mark
 * occurrence against every accepted span (markSpans.some) and
 * every segment against every range/span (ranges.some /
 * markSpans.find) — quadratic in occurrences/segments, so a long
 * passage with many entity marks or highlights hung rendering.
 * Now overlap queries hit a segment tree over occupied positions
 * (O(log n) per occurrence, each position occupied at most once),
 * duplicate mark texts are deduped (a later identical mark can
 * never win a span the first one took), scanning stops once the
 * text is fully marked, and segments are emitted by one sweep
 * over sorted boundaries with range/span pointers. Total work is
 * O((text + occurrences + ranges + spans) log text), with mark
 * occurrence search itself native indexOf per distinct mark. */
export function buildSegments(
  text: string,
  ranges: {start: number; end: number}[],
  marks: {text: string}[],
): TextSegment[] {
  if (!text) return [];
  // Clamp/merge highlight ranges once, sorted for the sweep.
  const mergedRanges: {start: number; end: number}[] = [];
  const clampedRanges = ranges
    .filter(r => r && Number.isFinite(r.start) && Number.isFinite(r.end))
    .map(r => ({start: Math.max(0, Math.min(text.length, r.start)),
      end: Math.max(0, Math.min(text.length, r.end))}));
  const cleanRanges = clampedRanges
    .filter(r => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  for (const r of cleanRanges) {
    const last = mergedRanges[mergedRanges.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else mergedRanges.push({...r});
  }
  // Marks: distinct texts only, longest first (stable for ties, so
  // the earliest declared mark wins equal-length overlaps, as
  // before). Non-string/empty mark text is dropped, never crashed on.
  const seenMarkText = new Set<string>();
  const usable: {text: string; i: number}[] = [];
  marks.forEach((m, i) => {
    if (m && typeof m.text === 'string' && m.text &&
        !seenMarkText.has(m.text)) {
      seenMarkText.add(m.text);
      usable.push({text: m.text, i});
    }
  });
  usable.sort((a, b) => b.text.length - a.text.length);
  // Absent-mark prefilter: indexOf per mark is a native scan of
  // the whole text, so thousands of entity marks that never occur
  // in this passage were marks x text work. A mark containing a
  // trigram the text never contains cannot occur — one O(text)
  // trigram set rejects those in O(mark length) each. Marks that
  // pass still get the exact indexOf occurrence scan.
  const present = usable.filter(m => m.text.length <= text.length);
  if (present.length > 32 && text.length >= 3) {
    const trigrams = new Set<string>();
    for (let i = 0; i + 3 <= text.length; i++)
      trigrams.add(text.slice(i, i + 3));
    usable.length = 0;
    for (const m of present) {
      let possible = true;
      for (let i = 0; i + 3 <= m.text.length; i++)
        if (!trigrams.has(m.text.slice(i, i + 3))) {
          possible = false; break;
        }
      if (possible) usable.push(m);
    }
  } else {
    usable.length = 0;
    usable.push(...present);
  }
  const markSpans: {start: number; end: number; mark: number}[] = [];
  if (usable.length) {
    // Segment tree of occupied counts over text positions.
    let size = 1;
    while (size < text.length) size <<= 1;
    const tree = new Uint32Array(size * 2);
    const occupiedIn = (start: number, end: number): boolean => {
      let l = start + size;
      let r = end + size;
      while (l < r) {
        if (l & 1) { if (tree[l]) return true; l++; }
        if (r & 1) { r--; if (tree[r]) return true; }
        l >>= 1; r >>= 1;
      }
      return false;
    };
    const occupy = (start: number, end: number) => {
      for (let pos = start; pos < end; pos++) {
        let node = pos + size;
        tree[node] = 1;
        for (node >>= 1; node; node >>= 1)
          tree[node] = tree[node * 2] + tree[node * 2 + 1];
      }
    };
    let occupied = 0;
    for (const m of usable) {
      if (occupied >= text.length) break; // fully marked: done
      let at = text.indexOf(m.text);
      while (at >= 0) {
        const end = at + m.text.length;
        if (!occupiedIn(at, end)) {
          occupy(at, end);
          occupied += m.text.length;
          markSpans.push({start: at, end, mark: m.i});
          if (occupied >= text.length) break;
        }
        at = text.indexOf(m.text, at + 1);
      }
    }
    markSpans.sort((a, b) => a.start - b.start);
  }
  const cuts = new Set<number>([0, text.length]);
  // Every clamped range boundary cuts, even empty/reversed ranges,
  // exactly as the old segmenter split — only the lookup changed.
  for (const r of clampedRanges) { cuts.add(r.start); cuts.add(r.end); }
  for (const s of markSpans) { cuts.add(s.start); cuts.add(s.end); }
  const points = [...cuts].sort((a, b) => a - b);
  const segments: TextSegment[] = [];
  let rangeAt = 0;
  let spanAt = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    while (rangeAt < mergedRanges.length &&
        mergedRanges[rangeAt].end <= start) rangeAt++;
    while (spanAt < markSpans.length &&
        markSpans[spanAt].end <= start) spanAt++;
    const range = mergedRanges[rangeAt];
    const span = markSpans[spanAt];
    segments.push({
      text: text.slice(start, end),
      highlighted: !!range && start >= range.start && end <= range.end,
      mark: span && start >= span.start && end <= span.end
        ? span.mark : undefined,
    });
  }
  return segments;
}

/* ---------------- Concurrency / serialized mutations -------------
 * NO-GO round 6. Catalogs were fetched with an unbounded
 * Promise.all (every configured catalog + its 4 MB body at once,
 * and a library.json's 500 meta.json resolutions were the opposite
 * extreme, strictly sequential); library install/remove/update
 * raced each other through stale state closures, so a slow update
 * check could resurrect a removed book or drop a fresh install,
 * and AsyncStorage writes could land out of order. */
export const MAX_CATALOG_CONCURRENCY = 4;
export const MAX_META_CONCURRENCY = 8;
export const MAX_CATALOGS = 64;

/** Map with a bounded number of workers, order preserved. The
 * queue is an index, not a promise per item, so a huge list does
 * not mint unbounded in-flight work. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[], limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    {length: Math.max(1, Math.min(limit, items.length))},
    async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i], i);
      }
    });
  await Promise.all(workers);
  return out;
}

/** A FIFO promise chain: tasks run one at a time, in enqueue
 * order, even when enqueued while an earlier task is in flight.
 * A rejected task does not poison the chain. */
export interface SerialQueue {
  enqueue<R>(task: () => Promise<R> | R): Promise<R>;
}
export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    enqueue<R>(task: () => Promise<R> | R): Promise<R> {
      const run = tail.then(task, task);
      tail = run.then(() => undefined, () => undefined);
      return run;
    },
  };
}

/** Library mutations as pure list transforms, applied by the
 * shell inside the serial queue against the CURRENT list (never
 * a stale closure snapshot). Every install/replace mints a
 * fresh installGeneration token: version+hash+source can all
 * repeat across a remove+reinstall, the token cannot. */
let generationCounter = 0;
export function newInstallGeneration(): string {
  generationCounter++;
  return `${Date.now().toString(36)}-` +
    `${generationCounter.toString(36)}-` +
    Math.floor(Math.random() * 0xffffffff).toString(36);
}
export function upsertPackage(
  list: BookPackage[], pkg: BookPackage,
): BookPackage[] {
  return [...list.filter(b => b.meta.slug !== pkg.meta.slug),
    {...pkg, installGeneration: newInstallGeneration()}];
}
export function removePackage(
  list: BookPackage[], slug: string,
): BookPackage[] {
  return list.filter(b => b.meta.slug !== slug);
}
export interface PackageUpdate {
  pkg: BookPackage;
  /** Identity of the installed copy the probe/manual update
   * started from. The merge guard compares ALL of it (build 17
   * NO-GO: version alone let a slow probe overwrite a same-
   * version reinstall from a different source, or a repaired
   * copy whose hash had already changed). */
  baseVersion: number;
  baseHash?: string;
  baseSource: string;
  baseGeneration?: string;
  /** Token the applied copy carries, so the next probe's base
   * differs from any probe still in flight. */
  nextGeneration: string;
  /** The meta promise this download was made against, persisted
   * by the shell when the update does not land so the same
   * promise is not re-downloaded on every launch. */
  attempt?: UpdateAttempt;
}
/** Merge probed updates into the current library (generation
 * guard): an update lands only if that slug is still installed
 * with the exact version, contentHash, source, and install
 * generation the probe read. A book removed mid-probe is not
 * resurrected, a book reinstalled/repaired/re-sourced mid-probe
 * is not overwritten by the older probe, and books installed
 * mid-probe are untouched. */
export function applyPackageUpdates(
  list: BookPackage[], updates: PackageUpdate[],
): {list: BookPackage[]; applied: number; appliedSlugs: string[]} {
  if (!updates.length)
    return {list, applied: 0, appliedSlugs: []};
  const bySlug = new Map(updates.map(u => [u.pkg.meta.slug, u]));
  const appliedSlugs: string[] = [];
  const next = list.map(b => {
    const u = bySlug.get(b.meta.slug);
    if (u && (b.meta.version ?? 1) === u.baseVersion &&
        b.meta.contentHash === u.baseHash &&
        b.source === u.baseSource &&
        b.installGeneration === u.baseGeneration) {
      appliedSlugs.push(b.meta.slug);
      return {...u.pkg, installGeneration: u.nextGeneration};
    }
    return b;
  });
  return {list: appliedSlugs.length ? next : list,
    applied: appliedSlugs.length, appliedSlugs};
}

/** A persisted record of one update download attempt: the meta
 * promise (version+hash) and the installed base it was tried
 * against. When a source's meta keeps promising content its
 * package does not carry, the probe records the attempt and
 * does not download that same promise again for that same base
 * — the hash-repair loop (re-download on every launch forever)
 * the first build-17 probe still allowed when the served hash
 * differed from both installed and promised. A changed promise,
 * a changed base (reinstall/manual update), or the manual
 * Update button all retry. */
export interface UpdateAttempt {
  slug: string;
  /** Promised meta version/hash the download was made against. */
  version: number;
  contentHash?: string;
  baseVersion: number;
  baseHash?: string;
  baseSource: string;
  baseGeneration?: string;
  at?: number;
}
export const MAX_UPDATE_ATTEMPTS = 200;
export function guardUpdateAttempts(
  raw: unknown,
): Record<string, UpdateAttempt> {
  const out: Record<string, UpdateAttempt> = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return out;
  let kept = 0;
  for (const [slug, v] of Object.entries(
      raw as Record<string, unknown>)) {
    if (kept >= MAX_UPDATE_ATTEMPTS) break;
    if (!slug || slug.length > 200 || !v ||
        typeof v !== 'object' || Array.isArray(v)) continue;
    const a = v as Record<string, unknown>;
    const num = (x: unknown) =>
      typeof x === 'number' && Number.isFinite(x) ? x : undefined;
    const str = (x: unknown, max: number) =>
      typeof x === 'string' && x.length <= max ? x : undefined;
    const version = num(a.version);
    const baseVersion = num(a.baseVersion);
    const baseSource = str(a.baseSource, 4096);
    if (version === undefined || baseVersion === undefined ||
        baseSource === undefined) continue;
    const contentHash = str(a.contentHash, 128);
    const baseHash = str(a.baseHash, 128);
    const baseGeneration = str(a.baseGeneration, 128);
    const at = num(a.at);
    out[slug] = {slug, version, baseVersion, baseSource,
      ...(contentHash ? {contentHash} : {}),
      ...(baseHash ? {baseHash} : {}),
      ...(baseGeneration ? {baseGeneration} : {}),
      ...(at !== undefined ? {at} : {})};
    kept++;
  }
  return out;
}
/** HTTP 5xx is the transient status class (integer only: a
 * string/fractional/out-of-range status is not a status the
 * download layer produced). */
export function isTransientHttpStatus(status: unknown): boolean {
  return typeof status === 'number' &&
    Number.isInteger(status) && status >= 500 && status <= 599;
}
/** The ONLY status class that may fall back as a missing
 * optional package file (unhashed): integer HTTP 4xx. Every
 * other non-ok status — 3xx the runtime surfaced instead of
 * following, 0 (no status), 5xx, out-of-range 600+, a
 * fractional/string status — is a download failure, not
 * evidence the file is absent, and throws httpDownloadError
 * in store.ts (residual: the old transient-only gate let
 * 302/0/600 silently strip passages/views/viewer). */
export function isOptionalFileMissingStatus(
    status: unknown): boolean {
  return typeof status === 'number' &&
    Number.isInteger(status) && status >= 400 && status <= 499;
}
/** Transient vs deterministic update-download failure
 * (re-validation NO-GO, final round): only a transient
 * failure — network, timeout, HTTP 5xx, caller cancellation
 * — may retry on the next launch unrecorded. Every
 * deterministic content error (invalid JSON, download/guard
 * caps, missing passages/views, HTTP 4xx, hash mismatch,
 * redirect refusal, malformed EPUB…) records the attempt,
 * because the same meta promise served the same broken
 * package will fail identically on every launch — the
 * hash-repair loop.
 *
 * Classification is by the download layer's TYPED kind/status
 * ONLY (download.ts DownloadError, duck-typed to keep this
 * module dependency-free): kind network/timeout/aborted, or
 * kind http with a 5xx status. Message text, error name, and
 * a bare status never classify — error messages embed
 * untrusted package text (a listed view file literally named
 * "network error.json" or "HTTP 503.json" puts that substring
 * into its guard/cap/invalid-JSON error), and substring
 * matching let such a deterministic failure impersonate a
 * transient one and re-download on every launch. Guard and
 * other plain Errors carry no kind, so they are always
 * deterministic; every genuinely transient path in
 * download.ts/store.ts throws a typed DownloadError. */
export function isTransientUpdateError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as {kind?: unknown; status?: unknown};
  if (err.kind === 'network' || err.kind === 'timeout' ||
      err.kind === 'aborted')
    return true;
  if (err.kind === 'http')
    return isTransientHttpStatus(err.status);
  return false;
}
function attemptMatchesBase(
  a: UpdateAttempt, pkg: BookPackage,
  promise: {version: number; contentHash?: string},
): boolean {
  return a.slug === pkg.meta.slug &&
    a.version === promise.version &&
    a.contentHash === promise.contentHash &&
    a.baseVersion === (pkg.meta.version ?? 1) &&
    a.baseHash === pkg.meta.contentHash &&
    a.baseSource === pkg.source &&
    a.baseGeneration === pkg.installGeneration;
}

/** meta.json URL for a folder-package source (the source fetch
 * returns the folder base; older stored sources may name the
 * meta file itself). */
export function packageMetaUrl(source: string): string {
  if (/\.json($|[?#])/i.test(source))
    return source.replace(/[^/?#]+($|[?#])/, 'meta.json$1');
  return source.replace(/\/?($|[?#])/, '/meta.json$1');
}
/** Meta-only update probe (NO-GO round 6): read meta.json first
 * and download the whole package (passages/views/book.epub) only
 * when its version is actually newer — the old check re-fetched
 * every installed package in full on every launch/refresh and
 * discarded it when unchanged. A slug change at the source is
 * not an update of this book. Fetchers are injected so the
 * probe is fixture-checkable without the network.
 *
 * Build 17 repair: equal version + different contentHash also
 * downloads. Build 16 added ruby segments to sanguo at the same
 * meta.version 4 devices already held, so this probe returned
 * null forever and ruby never reached the device — a content
 * change without a version bump must still repair. The hash is
 * over canonical meta + passages + views (package-hash.ts); an
 * installed copy predating hashes has none, so a hashed source
 * repairs it once. A downgrade (lower version) never repairs.
 *
 * Build 17 NO-GO round: the downloaded package must match the
 * meta promise exactly — same slug, same version, and when
 * meta carries a hash, that hash (fetchPackage also recomputes
 * the hash over the downloaded bytes). Any mismatch — and any
 * deterministic content error from the full download (invalid
 * JSON, caps, missing passages, HTTP 4xx; re-validation
 * NO-GO) — records a persisted attempt (opts.onAttempt) and
 * the same promise is not downloaded again for the same
 * installed base, so an inconsistent source cannot loop the
 * repair on every launch. Only transient network/timeout/
 * HTTP 5xx failures retry unrecorded. */
export async function probePackageUpdate(
  pkg: BookPackage,
  fetchMeta: (metaUrl: string) => Promise<{
    slug: string; version?: number; contentHash?: string;
  } | null>,
  fetchFull: (source: string) => Promise<BookPackage>,
  opts?: {
    lastAttempt?: UpdateAttempt | null;
    onAttempt?: (a: UpdateAttempt) => void | Promise<void>;
  },
): Promise<PackageUpdate | null> {
  const meta = await fetchMeta(packageMetaUrl(pkg.source));
  if (!meta || meta.slug !== pkg.meta.slug) return null;
  const baseVersion = pkg.meta.version ?? 1;
  const sourceVersion = meta.version ?? 1;
  if (sourceVersion < baseVersion) return null;
  const hashRepair = sourceVersion === baseVersion &&
    !!meta.contentHash &&
    meta.contentHash !== pkg.meta.contentHash;
  if (sourceVersion === baseVersion && !hashRepair) return null;
  const promise = {version: sourceVersion,
    ...(meta.contentHash ? {contentHash: meta.contentHash} : {})};
  if (opts?.lastAttempt &&
      attemptMatchesBase(opts.lastAttempt, pkg, promise))
    return null; // already tried this promise against this base
  const attempt: UpdateAttempt = {
    slug: pkg.meta.slug, ...promise, baseVersion,
    ...(pkg.meta.contentHash
      ? {baseHash: pkg.meta.contentHash} : {}),
    baseSource: pkg.source,
    ...(pkg.installGeneration
      ? {baseGeneration: pkg.installGeneration} : {}),
    at: Date.now(),
  };
  let fresh: BookPackage;
  try {
    fresh = await fetchFull(pkg.source);
  } catch (e) {
    // Deterministic content errors record the attempt so
    // launch does not re-download the same broken promise
    // forever: hash mismatch/unverifiable, invalid JSON,
    // caps, missing passages/views, HTTP 4xx, guard refusals
    // (isTransientUpdateError). Only transient network/
    // timeout/HTTP 5xx (and caller cancellation) propagate
    // unrecorded — checkUpdate treats them as no update this
    // launch and the next launch retries.
    if (!isTransientUpdateError(e)) {
      await opts?.onAttempt?.(attempt);
      return null;
    }
    throw e;
  }
  if (fresh.meta.slug !== pkg.meta.slug ||
      (fresh.meta.version ?? 1) !== sourceVersion ||
      (meta.contentHash &&
        fresh.meta.contentHash !== meta.contentHash)) {
    // Source meta promised one package, served another: drop
    // the update and remember the attempt so launch does not
    // re-download it in a loop.
    await opts?.onAttempt?.(attempt);
    return null;
  }
  return {pkg: fresh, baseVersion,
    baseHash: pkg.meta.contentHash, baseSource: pkg.source,
    baseGeneration: pkg.installGeneration,
    nextGeneration: newInstallGeneration(), attempt};
}

/** Manual Update refusal (build 17 NO-GO): the detail-sheet
 * Update re-downloads unconditionally to repair a stale copy,
 * but it must never silently downgrade — a source that rolled
 * back (or was replaced by an older edition) is refused by
 * name, installed copy untouched. Equal version (hash repair)
 * and newer versions pass; a slug change is a different book. */
export function manualUpdateRefusal(
  installed: BookPackage, fresh: BookPackage,
): string | null {
  if (fresh.meta.slug !== installed.meta.slug)
    return `Source now serves a different book ` +
      `(${fresh.meta.slug})`;
  const from = installed.meta.version ?? 1;
  const to = fresh.meta.version ?? 1;
  if (to < from)
    return `Source serves version ${to}, older than the ` +
      `installed version ${from} — downgrade refused`;
  return null;
}

/** Deep links (build 17 NO-GO): books://install?url=… must
 * never install or overwrite silently — any app or web page
 * can open the link. The shell shows a confirmation sheet
 * (host, slug, version, overwrite/downgrade relation) and only
 * the reader's tap installs. The one exemption is a loopback
 * target with no same-slug book installed: that is the CI
 * simulator seed (and a developer's own local server), which
 * cannot be reached by a remote page; a loopback overwrite or
 * downgrade still needs consent. */
export type DeepLink =
  | {kind: 'install'; target: string; open: boolean}
  | {kind: 'open'; slug: string}
  /** books://augment?url=… (build 20): fetch a decoupled
   * augmentation package and attach it to the book its target
   * names — consent sheet first, like install; if that book is
   * not imported yet the package waits locally (pending store)
   * and attaches on import/open. */
  | {kind: 'augment'; target: string};
export function parseDeepLink(url: string): DeepLink | null {
  if (!url.startsWith('books://')) return null;
  try {
    const u = new URL(url);
    if (u.hostname === 'install') {
      const target = u.searchParams.get('url');
      if (!target) return null;
      return {kind: 'install', target,
        open: u.searchParams.get('open') === '1'};
    }
    if (u.hostname === 'augment') {
      const target = u.searchParams.get('url');
      if (!target) return null;
      return {kind: 'augment', target};
    }
    if (u.hostname === 'open') {
      const slug = decodeURIComponent(u.pathname.replace(/^\//, ''));
      return slug ? {kind: 'open', slug} : null;
    }
  } catch { /* malformed link: ignore */ }
  return null;
}
/** Host classification for the fetch guards below (build-20
 * residual NO-GO). Spellings that reach the same private
 * address must classify the same: trailing-dot names
 * (localhost., printer.local.), the full fe80::/10 link-local
 * range (not just fe80:), the unspecified ::, IPv4 embedded
 * in IPv6 (mapped ::ffff:a.b.c.d, compatible ::a.b.c.d,
 * translated ::ffff:0:a.b.c.d, NAT64 64:ff9b::/96, 6to4
 * 2002::/16), the deprecated site-local fec0::/10 and the
 * local-use NAT64 64:ff9b:1::/48 (its translator is on the
 * local network whatever it embeds), IPv6 multicast
 * ff00::/8 and the benchmarking prefix 2001:2::/48, the
 * private-use names home.arpa (home networks) and
 * .internal, the local hostnames
 * resolvers answer for this device (localhost.localdomain,
 * ip6-localhost, broadcasthost), and non-dotted numeric
 * IPv4 in inet_aton forms
 * (2130706433, 0x7f000001, 017700000001, 127.1, 0x7f.1).
 * WHATWG URL parsers normalize the numeric forms, but React
 * Native's may hand back the raw spelling while the native
 * network stack still resolves it — so the raw authority is
 * parsed here too, not just URL.hostname. */
function isPrivateIPv4(a: number, b: number): boolean {
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224;
}
/** inet_aton numeric IPv4: 1-4 dot parts, each decimal,
 * octal (leading 0), or hex (0x); the last part fills the
 * remaining bytes. Returns [a,b,c,d], 'invalid' for a
 * numeric-looking host that is not a valid address (fail
 * closed — no public TLD is all-numeric), or null for a
 * DNS name. */
function parseNumericIPv4(
  host: string,
): [number, number, number, number] | 'invalid' | null {
  const parts = host.split('.');
  const values: number[] = [];
  for (const part of parts) {
    if (/^0x[0-9a-f]+$/.test(part))
      values.push(parseInt(part, 16));
    else if (/^0[0-7]*$/.test(part))
      values.push(parseInt(part, 8));
    else if (/^[1-9]\d*$/.test(part))
      values.push(Number(part));
    else if (/^[\d]/.test(part) || part === '')
      return 'invalid'; // 08…, 1..2, …: numeric but malformed
    else return null; // a DNS label
  }
  if (values.length > 4) return 'invalid';
  const lastMax = 256 ** (5 - values.length);
  if (values.some((v, i) =>
      v > (i === values.length - 1 ? lastMax - 1 : 255)))
    return 'invalid';
  const last = values[values.length - 1];
  const tail: number[] = [];
  for (let i = 4 - values.length; i >= 0; i--)
    tail.push(Math.floor(last / 256 ** i) % 256);
  return [...values.slice(0, -1), ...tail] as
    [number, number, number, number];
}
/** IPv6 literal to its 8 groups (zone id dropped, embedded
 * dotted IPv4 tail expanded), or null when malformed. */
function parseIPv6(host: string): number[] | null {
  let h = host.split('%')[0];
  const v4Tail = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
    .exec(h);
  if (v4Tail) {
    const o = v4Tail.slice(2).map(Number);
    if (o.some(x => x > 255)) return null;
    h = v4Tail[1] +
      ((o[0] << 8) | o[1]).toString(16) + ':' +
      ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const side = (t: string): number[] | null => {
    if (t === '') return [];
    const groups = t.split(':');
    if (groups.some(g => !/^[0-9a-f]{1,4}$/.test(g)))
      return null;
    return groups.map(g => parseInt(g, 16));
  };
  const head = side(halves[0]);
  const tail = halves.length === 2 ? side(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 1)
    return head.length === 8 ? head : null;
  if (head.length + tail.length > 7) return null;
  return [...head,
    ...Array(8 - head.length - tail.length).fill(0), ...tail];
}
/** Embedded IPv4 [a,b] of an IPv6 group list, when the form
 * carries one (mapped/compatible/translated/NAT64/6to4). */
function embeddedIPv4(g: number[]): [number, number] | null {
  const last: [number, number] = [g[6] >> 8, g[6] & 0xff];
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff)
    return last; // ::ffff:a.b.c.d mapped
  if (g.slice(0, 6).every(x => x === 0))
    return last; // ::a.b.c.d compatible (incl. :: and ::1)
  if (g.slice(0, 4).every(x => x === 0) &&
      g[4] === 0xffff && g[5] === 0)
    return last; // ::ffff:0:a.b.c.d translated
  if (g[0] === 0x64 && g[1] === 0xff9b &&
      g.slice(2, 6).every(x => x === 0))
    return last; // 64:ff9b::/96 NAT64 well-known prefix
  if (g[0] === 0x2002) return [g[1] >> 8, g[1] & 0xff]; // 6to4
  return null;
}
function normalizeHost(host: string): string {
  return host.toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, ''); // trailing-dot FQDN spelling
}
function hostIsPrivate(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') ||
      host === 'localhost.localdomain' ||
      host.endsWith('.localhost.localdomain') ||
      host === 'ip6-localhost' || host === 'ip6-loopback' ||
      host === 'broadcasthost' ||
      host === 'local' || host.endsWith('.local') ||
      // home.arpa names home-network devices (like .local);
      // .internal is reserved for private use. Neither is
      // this device, so neither gets a loopback exemption.
      host === 'home.arpa' || host.endsWith('.home.arpa') ||
      host === 'internal' || host.endsWith('.internal'))
    return true;
  if (host.includes(':')) {
    const g = parseIPv6(host);
    if (!g) return true; // malformed IP literal: fail closed
    if (g.every(x => x === 0)) return true; // :: unspecified
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    // 2001:2::/48 benchmarking: not a public unicast target.
    if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0)
      return true;
    // Local-use NAT64 64:ff9b:1::/48: translation happens on
    // the local network, so the target is local whatever
    // IPv4 it embeds (unlike the well-known 64:ff9b::/96).
    if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0x0001)
      return true;
    const embedded = embeddedIPv4(g);
    return embedded ? isPrivateIPv4(embedded[0], embedded[1])
      : false;
  }
  const numeric = parseNumericIPv4(host);
  if (numeric === 'invalid') return true;
  if (numeric) return isPrivateIPv4(numeric[0], numeric[1]);
  return false;
}
function hostIsLoopback(rawHost: string): boolean {
  const host = normalizeHost(rawHost);
  // localhost.localdomain / ip6-localhost are resolver
  // aliases for 127.0.0.1 / ::1. broadcasthost (broadcast),
  // fec0::/10 (site-local), and local-use NAT64 are private
  // but not this device, so they get no loopback exemption.
  if (host === 'localhost' || host.endsWith('.localhost') ||
      host === 'localhost.localdomain' ||
      host.endsWith('.localhost.localdomain') ||
      host === 'ip6-localhost' || host === 'ip6-loopback')
    return true;
  if (host.includes(':')) {
    const g = parseIPv6(host);
    if (!g) return false;
    if (g.slice(0, 7).every(x => x === 0) && g[7] === 1)
      return true; // ::1, any spelling
    // Mapped/compatible/translated 127.0.0.0/8 is loopback;
    // NAT64/6to4 embeddings are relays, not this device.
    const embedded = embeddedIPv4(g);
    return !!embedded && embedded[0] === 127 &&
      g[0] !== 0x64 && g[0] !== 0x2002;
  }
  const numeric = parseNumericIPv4(host);
  return Array.isArray(numeric) && numeric[0] === 127;
}
/** The authority host as spelled in the URL text, before any
 * parser normalization (percent-decoded; userinfo/port
 * stripped; backslash ends the authority in special schemes,
 * tabs/newlines are stripped by URL parsers). */
function rawHostOf(url: string): string | null {
  const m = /^https?:\/\/([^/?#\\]*)/i
    .exec(url.replace(/[\t\r\n]/g, ''));
  if (!m) return null;
  let authority = m[1];
  const at = authority.lastIndexOf('@');
  if (at >= 0) authority = authority.slice(at + 1);
  let host: string;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    host = close >= 0 ? authority.slice(0, close + 1) : authority;
  } else host = authority.split(':')[0];
  try { host = decodeURIComponent(host); } catch { /* keep raw */ }
  return host || null;
}
function urlHosts(url: string): string[] | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:')
      return null;
    const raw = rawHostOf(url);
    return raw && raw !== u.hostname
      ? [u.hostname, raw] : [u.hostname];
  } catch { return null; }
}
/** Loopback only — localhost (trailing dot included),
 * *.localhost, 127.0.0.0/8 in any numeric spelling, ::1 and
 * its mapped/compatible spellings. LAN/private addresses
 * (192.168…, 10…) are NOT exempt: another device on the
 * network is not the reader's own CI seed. */
export function isLoopbackUrl(url: string): boolean {
  const hosts = urlHosts(url);
  return !!hosts && hosts.some(hostIsLoopback);
}
/** Private/loopback/link-local target (validator NO-GO
 * build 20): a books://augment link must never make the
 * device fetch a LAN or loopback address — any app or web
 * page can open the link, and the fetch itself is the probe.
 * Unlike install, augment has no loopback CI-seed exemption.
 * A URL the reader types into the Agent panel is their own
 * explicit fetch and is not refused here; only redirects
 * from a public typed URL down to a private host are. */
export function isPrivateUrl(url: string): boolean {
  const hosts = urlHosts(url);
  if (!hosts) return true; // unparseable or non-http(s)
  return hosts.some(hostIsPrivate);
}
/** Refusal for a deep-link augmentation fetch target, or
 * null to proceed to the fetch-consent sheet. Checked BEFORE
 * any network traffic: consent precedes the fetch. */
export function augmentFetchRefusal(target: string): string | null {
  let u: URL;
  try { u = new URL(target); } catch {
    return 'Augment link target is not an http(s) URL.';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    return 'Augment link target is not an http(s) URL.';
  if (isPrivateUrl(target))
    return `Augmentation link refused: ${u.host.slice(0, 100)} ` +
      'is a private or loopback address — deep links may ' +
      'only fetch public augmentation packages.';
  return null;
}
/** Redirect policy for a reader-typed augmentation URL: the
 * typed host is the reader's choice (private included), but
 * a public URL may not redirect down to a private host, and
 * https may not downgrade to http. */
export function augmentFinalUrlCheck(
  target: string,
): (finalUrl: string) => string | null {
  const targetPrivate = isPrivateUrl(target);
  let targetHttps = false;
  try { targetHttps = new URL(target).protocol === 'https:'; }
  catch { /* refused by the fetch layer */ }
  return (finalUrl: string) => {
    let fin: URL;
    try { fin = new URL(finalUrl); } catch {
      return 'Augmentation refused: download landed on an ' +
        'unparseable final URL.';
    }
    if (fin.protocol !== 'http:' && fin.protocol !== 'https:')
      return 'Augmentation refused: the package URL ' +
        `redirected to ${fin.protocol}//${fin.host.slice(0, 100)}` +
        ' — not an http(s) URL.';
    if (targetHttps && fin.protocol === 'http:')
      return 'Augmentation refused: the package URL ' +
        `redirected down to http://${fin.host.slice(0, 100)}.`;
    // Every private spelling counts as a redirect down:
    // trailing-dot, fe80::/10, ::, embedded-IPv4, and
    // non-dotted numeric finals all refuse via isPrivateUrl.
    if (!targetPrivate && isPrivateUrl(finalUrl))
      return 'Augmentation refused: the package URL ' +
        `redirected to private address ${fin.host.slice(0, 100)}.`;
    return null;
  };
}
export type InstallRelation =
  'new' | 'overwrite' | 'downgrade' | 'same-version';
export function installRelation(
  existing: BookPackage | undefined, incomingVersion: number,
): InstallRelation {
  if (!existing) return 'new';
  const from = existing.meta.version ?? 1;
  if (incomingVersion < from) return 'downgrade';
  if (incomingVersion === from) return 'same-version';
  return 'overwrite';
}
/** Consent is required for every deep-link install except a
 * loopback target installing a slug that is not already
 * present. Overwrite/downgrade/same-version replacement always
 * needs the sheet, loopback included. */
export function deepLinkNeedsConsent(
  target: string, existing: BookPackage | undefined,
): boolean {
  return !(isLoopbackUrl(target) && !existing);
}
/** Redirect final-URL policy for a deep-link install
 * (re-validation NO-GO): consent/exemption is decided from
 * the link target, but downloads follow redirects — a
 * loopback server redirecting to a remote host would install
 * remote content under the loopback exemption, and a
 * consented host redirecting elsewhere would install from a
 * host the sheet never named. So every file of a deep-link
 * install is checked at the download layer
 * (DownloadOpts.finalUrlCheck) against where it actually
 * landed: loopback targets must land on loopback; consented
 * targets must land on the same host (hostname+port, as the
 * sheet displays it). An https target may not downgrade to
 * http. Returns a refusal message, or null to accept. */
export function deepLinkFinalUrlCheck(
  target: string,
): (finalUrl: string) => string | null {
  let targetUrl: URL | null = null;
  try { targetUrl = new URL(target); } catch { /* refused below */ }
  const loopback = isLoopbackUrl(target);
  return (finalUrl: string) => {
    let fin: URL;
    try { fin = new URL(finalUrl); } catch {
      return 'Install refused: download landed on an ' +
        'unparseable final URL.';
    }
    if (fin.protocol !== 'http:' && fin.protocol !== 'https:')
      return `Install refused: download redirected to ` +
        `${fin.protocol}//${fin.host.slice(0, 100)} — ` +
        'not an http(s) URL.';
    if (targetUrl?.protocol === 'https:' &&
        fin.protocol === 'http:')
      return `Install refused: ${targetUrl.host} redirected ` +
        `down to http://${fin.host.slice(0, 100)}.`;
    if (loopback)
      return isLoopbackUrl(finalUrl) ? null
        : `Install refused: loopback link redirected to ` +
          `${fin.host.slice(0, 100)} — the loopback ` +
          'exemption covers loopback content only.';
    if (!targetUrl || fin.host !== targetUrl.host)
      return `Install refused: ${targetUrl?.host ?? target} ` +
        `redirected to ${fin.host.slice(0, 100)} — consent ` +
        'covers the named host only.';
    return null;
  };
}
/** A folder-package URL (…/slug/ or …/meta.json) can be
 * identified from meta.json alone, so consent precedes the
 * full download; an .epub/extensionless target carries its
 * slug/version inside the file, so it is downloaded+parsed
 * (capped, guarded) first and consent precedes the install. */
export function isPackageUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname;
    return path.endsWith('/') || /\.json$/i.test(path);
  } catch { return false; }
}

/** Merge view augmentations over base passages (build 17,
 * extracted from App.tsx so it is fixture-checkable). Views
 * apply in order — book views first, agent views last, so a
 * user-built layer overrides book-provided fields (SPEC
 * precedence) — field by field: an english layer carrying only
 * `en` never disturbs an earlier pinyin layer's py/segments.
 * The cross-field rule: an augmentation that replaces `zh`
 * without supplying its own segments invalidates earlier
 * segments — and earlier py when it supplies none — because
 * they annotated the OLD zh. Supplying a fresh `py` does not
 * rescue stale segments (build 17 NO-GO: zh+py without
 * segments kept ruby for the previous characters). Segments
 * whose text does not concatenate to the merged zh drop too;
 * flat py remains the fallback. */
export function mergeAugmentations(
  passages: Passage[], views: ViewPackage[],
): Passage[] {
  const baseZh = new Map(passages.map(p => [p.id, p.zh]));
  const aug: Record<string, Partial<Passage>> = Object.create(null);
  for (const v of views)
    for (const a of v.augmentations ?? []) {
      const {passageId, ...fields} = a;
      const prev = aug[passageId] ?? {};
      const next: Partial<Passage> = {...prev, ...fields};
      // Build 21: compare against the EFFECTIVE zh (earlier
      // augmentation, else the base passage), not prev.zh alone.
      // An agent layer that restates the passage's own zh
      // verbatim (the natural shape when it adds en/py beside
      // the text it annotated) used to count as a zh replacement
      // — prev.zh was undefined — and silently wiped the book
      // pinyin layer's py/segments merged before it.
      const effectiveZh = prev.zh ?? baseZh.get(passageId);
      if (fields.zh !== undefined && fields.zh !== effectiveZh) {
        if (fields.segments === undefined) delete next.segments;
        if (fields.py === undefined) delete next.py;
      }
      aug[passageId] = next;
    }
  return passages.map(p => {
    const a = aug[p.id];
    if (!a) return {...p};
    const merged: Passage = {...p, ...a};
    // Same rule against the base passage's own py/segments:
    // a zh override drops base segments unless the augmentation
    // supplies its own, regardless of any py it carries.
    if (a.zh !== undefined && a.zh !== p.zh) {
      if (a.segments === undefined) delete merged.segments;
      if (a.py === undefined) delete merged.py;
    }
    if (merged.segments && merged.zh !== undefined &&
        merged.segments.map(s => s.text).join('') !== merged.zh)
      delete merged.segments;
    return merged;
  });
}

/** Layer coverage (build 21): which passages actually carry
 * pinyin (py or ruby segments) / English after merging, so the
 * reader can say plainly when the current passage is outside
 * the covered range instead of the toggles looking broken.
 * Sanguo's layers cover Chapter 1 (passages 0–30) of 3,694 —
 * beyond that the page is zh-only by design, and nothing in
 * the reader said so (Cindy, build 20: "pinyin+English not
 * working anymore"). Pure + fixture-checked. */
export interface LayerCoverage {
  pinyinCount: number; englishCount: number;
  /** Ruby-segment passages vs flat-py-only passages: tap-to-
   * reveal needs segments; flat py has nothing to tap. */
  rubyCount: number; flatCount: number;
  /** First/last covered passage index per layer, -1 if none. */
  pinyinFirst: number; pinyinLast: number;
  englishFirst: number; englishLast: number;
  total: number;
}
export function layerCoverage(merged: Passage[]): LayerCoverage {
  const out: LayerCoverage = {pinyinCount: 0, englishCount: 0,
    rubyCount: 0, flatCount: 0,
    pinyinFirst: -1, pinyinLast: -1, englishFirst: -1,
    englishLast: -1, total: merged.length};
  merged.forEach((p, i) => {
    if (p.segments && p.segments.length) out.rubyCount++;
    else if (p.py) out.flatCount++;
    if (p.py || (p.segments && p.segments.length)) {
      out.pinyinCount++;
      if (out.pinyinFirst < 0) out.pinyinFirst = i;
      out.pinyinLast = i;
    }
    if (p.en && p.zh) {
      out.englishCount++;
      if (out.englishFirst < 0) out.englishFirst = i;
      out.englishLast = i;
    }
  });
  return out;
}

/** Layer toggles are core reader settings, but only packaged
 * books declare them in meta.settings. An imported EPUB/PDF
 * whose pinyin/English arrives later as a decoupled
 * augmentation (build 20) declares nothing — and agent views
 * are barred from declaring core ids (showPinyin/showEnglish
 * collide) — so the layers rendered always-on with no way to
 * hide them (HSK3 daily reader, 2026-12-30). Synthesize the
 * toggle wherever the merged book actually has the layer and
 * no setting declares it; declared settings win unchanged.
 * Pure + fixture-checked. */
export function withLayerToggles(
  settings: SettingDef[], coverage: LayerCoverage,
  pinyinPref?: string,
): SettingDef[] {
  const have = new Set(settings.map(s => s.id));
  const synth: SettingDef[] = [];
  if (!have.has('showPinyin') && !have.has('pinyinMode')) {
    if (coverage.rubyCount > 0)
      synth.push({id: 'pinyinMode', label: 'Pinyin',
        type: 'segmented',
        options: ['Tap to reveal', 'All', 'Off'],
        // Remembered mode (global pref) seeds the synthesized
        // default only — never injected into a book that
        // presents showPinyin instead (legacy/flat: validator
        // NO-GO round 2, pref broke their toggle).
        default: pinyinPref === 'All' || pinyinPref === 'Off' ||
            pinyinPref === 'Tap to reveal'
          ? pinyinPref : 'Tap to reveal'});
    else if (coverage.flatCount > 0)
      // Flat py has no per-word reveal target: a Tap mode
      // would hide it with nothing to tap (validator NO-GO).
      synth.push({id: 'showPinyin', label: 'Show pinyin',
        type: 'toggle', default: true});
  }
  if (coverage.englishCount > 0 && !have.has('showEnglish'))
    synth.push({id: 'showEnglish', label: 'Show English',
      type: 'toggle', default: true});
  return synth.length ? [...synth, ...settings] : settings;
}

/** Defaults for synthesized layer toggles, to merge UNDER the
 * reader's settings when deriving effective settings. The
 * synthesized setting's default alone only fed the settings
 * panel display — render/pagination read settings state,
 * which never contained it, so an imported book + augmentation
 * rendered All while Settings showed Tap selected (validator
 * NO-GO, HSK3 Day 1). Effective = {...defaults, ...settings}. */
export function layerToggleDefaults(
  declared: SettingDef[], coverage: LayerCoverage,
  pinyinPref?: string,
): Record<string, boolean | string> {
  const have = new Set(declared.map(s => s.id));
  const out: Record<string, boolean | string> = {};
  for (const s of withLayerToggles(declared, coverage, pinyinPref))
    if (!have.has(s.id) && s.default !== undefined)
      out[s.id] = s.default as boolean | string;
  return out;
}

/** Dropped stored views must self-repair (build 21):
 * loadInstalled re-guards stored views and drops a malformed
 * one, keeping the book — but meta keeps its version +
 * contentHash, so the update probe sees "same version, same
 * hash" and never re-downloads: the layers are gone forever
 * and the meta-declared toggles do nothing. Stripping the
 * stored hash makes the next probe a hash-repair download
 * (and changes the attempt base, so a recorded attempt cannot
 * suppress the repair). Pure + fixture-checked. */
export function markDroppedViewsForRepair<T extends {
  meta: {contentHash?: string};
}>(pkg: T, droppedViews: number): T {
  if (droppedViews <= 0 || !pkg.meta.contentHash) return pkg;
  const meta = {...pkg.meta};
  delete meta.contentHash;
  return {...pkg, meta};
}

/** Phrase-highlight range inside one pagination chunk, by exact
 * offsets (NO-GO round 6): the chunk carries its field offset in
 * the original passage (paginate.ts), so the tint is the
 * intersection of the stored range with the chunk — a repeated
 * phrase tints the occurrence that was picked, and a phrase
 * spanning a chunk boundary tints its part in each chunk. The
 * old indexOf(text) tinted the first occurrence in the chunk,
 * or nothing when the phrase straddled the split. */
export function rangeInChunk(
  range: {start: number; end: number},
  chunkOffset: number, chunkLength: number,
): {start: number; end: number} | null {
  const start = Math.max(range.start, chunkOffset) - chunkOffset;
  const end = Math.min(range.end, chunkOffset + chunkLength) -
    chunkOffset;
  return end > start ? {start, end} : null;
}

/** Files share-in (build 20): iOS document types (app.json
 * CFBundleDocumentTypes: EPUB, PDF, .threadbound augmentation
 * packages) make Threadbound an Open-In target from Files and
 * other apps' share sheets; iOS copies the file into the app
 * container and delivers a file:// URL through Linking, the
 * same channel as books:// deep links. Classify it here (pure,
 * fixture-checked); the shell reads it capped and sniffs the
 * bytes — extension is a hint, never the verdict. A true Share
 * Extension (arbitrary URL/text shares) needs a native target +
 * App Group, a separate decision documented in SPEC; Open-In
 * covers file shares, books://install/augment cover URLs. */
export interface IncomingFile {
  uri: string;
  name: string;
  hint: 'epub' | 'pdf' | 'augmentation' | 'unknown';
}
export function parseIncomingFileUrl(
  url: string | null | undefined,
): IncomingFile | null {
  if (!url || !/^file:\/\//i.test(url)) return null;
  let name = '';
  try {
    const path = new URL(url).pathname;
    name = decodeURIComponent(path.split('/').filter(Boolean)
      .pop() ?? '');
  } catch { return null; }
  if (!name) return null;
  const lower = name.toLowerCase();
  const hint = lower.endsWith('.epub') ? 'epub' as const
    : lower.endsWith('.pdf') ? 'pdf' as const
    : /\.(threadbound|tbview)$/.test(lower) ||
        lower.endsWith('.json') ? 'augmentation' as const
    : 'unknown' as const;
  return {uri: url, name: name.slice(0, 300), hint};
}
