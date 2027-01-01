// Agent lane, external form (build 15; build 20 decoupled
// augmentation packages): the reader exports a book
// packet (meta + settings schema + capped passages + existing
// views) through the share sheet; an external agent answers with a
// declarative view JSON (augmentations/settings/entities/strokes —
// data, never code) that the reader pastes back in. Install
// validates the whole view against the contract and this
// edition's passage IDs and rejects anything half-valid by name —
// malformed entries are never silently dropped into a view that
// then reports "Installed". Installed views live in a per-book
// namespaced store with an install log, one-step rollback to the
// previous version, and an enable/disable kill switch. Enabled
// agent views merge into the same augmentation/settings pipeline
// as book-provided views, overriding them on collision (SPEC
// precedence: user-built > shared > book-provided). In-app MCP /
// App Intents remain a native-module decision (FEATURES.md).
// Pure module: validate.py fixture-checks it.
import {
  guardView, shortUntrusted, MAX_ENTITY_ALIASES,
  MAX_ENTITY_NAME_CHARS, MAX_ENTITY_RELATIONS,
  MAX_PACKAGE_PASSAGE_CHARS, MAX_PASSAGE_FIELD_CHARS,
  MAX_TOTAL_AUGMENTATIONS, MAX_TOTAL_ENTITIES,
  MAX_TOTAL_ENTITY_NAME_CHARS, MAX_TOTAL_SETTINGS,
  MAX_TOTAL_SETTING_OPTIONS,
} from './package-guard';
import type {BookPackage, Passage, SettingDef, ViewPackage} from './types';

export const PACKET_FORMAT = 'threadbound-book-packet';
/** Decoupled augmentation package (build 20): an envelope around
 * one or more declarative views naming the book they target, so
 * an agent can build the augmentation separately — before or
 * after the book is imported — and the reader attaches it later
 * by paste, URL, file share-in, or deep link. Data only: a
 * package using the existing declarative vocabulary needs no app
 * update; code plugins are a separate sandbox decision (SPEC). */
export const AUGMENTATION_FORMAT = 'threadbound-augmentation';
export const MAX_PENDING_AUGMENTATIONS = 32;
export const MAX_PENDING_AUGMENTATION_CHARS = 16_000_000;
export const MAX_PACKET_PASSAGES = 2000;
export const MAX_PACKET_FIELD_CHARS = 2000;
export const MAX_PACKET_TOTAL_CHARS = 1_500_000;
export const MAX_AGENT_VIEW_CHARS = 4_000_000;
export const MAX_AGENT_AUGMENTATIONS = 10000;
export const MAX_AGENT_ENTITIES = 5000;
export const MAX_AGENT_SETTINGS = 32;
export const MAX_AGENT_VIEWS = 32;
export const MAX_AGENT_LOG = 50;
/** Aggregate caps across ALL installed agent views (validator
 * NO-GO): per-view caps alone allowed 32 views x 5k entities /
 * 32 settings / 4M chars — past what the reader renders/scans.
 * Totals match the package aggregate caps (package-guard), and
 * the serialized store (current + previous + log) is bounded
 * like a package's view files (32MB aggregate). */
export const MAX_AGENT_TOTAL_ENTITIES = MAX_TOTAL_ENTITIES;
export const MAX_AGENT_TOTAL_AUGMENTATIONS = MAX_TOTAL_AUGMENTATIONS;
export const MAX_AGENT_TOTAL_SETTINGS = MAX_TOTAL_SETTINGS;
export const MAX_AGENT_TOTAL_SETTING_OPTIONS =
  MAX_TOTAL_SETTING_OPTIONS;
export const MAX_AGENT_TOTAL_ENTITY_NAME_CHARS =
  MAX_TOTAL_ENTITY_NAME_CHARS;
export const MAX_AGENT_TOTAL_TEXT_CHARS = MAX_PACKAGE_PASSAGE_CHARS;
export const MAX_AGENT_STORE_CHARS = 32_000_000;
/** Core reader setting ids (App.tsx settings panel + layer
 * toggles): an agent view defining one would hijack the host
 * control sharing that settings key, so it rejects by name. */
export const CORE_SETTING_IDS = new Set([
  'textSize', 'zhTextSize', 'enTextSize', 'pinyinSizeMode',
  'pinyinRatio', 'pinyinTextSize', 'fontSize', 'columnMode',
  'lineSpacing',
  'marginWidth', 'latinFont', 'cjkFont', 'textAlign',
  'brightness', 'speechLang', 'speechRate',
  'showPinyin', 'showEnglish', 'pinyinMode',
]);

export interface BookPacket {
  format: typeof PACKET_FORMAT;
  version: 1;
  exportedAt: number;
  book: {
    slug: string; title: string; subtitle?: string;
    author?: string; kind: string; languagePair?: string[];
    sourceKind?: string;
    chapters?: BookPackage['meta']['chapters'];
    settings: SettingDef[];
    plugins?: {id: string; capabilities: string[]}[];
  };
  passageCount: number;
  /** Agent-readable reading progress (build 22): where the reader
   * is, how far they have ever got, and layer coverage — so an
   * agent can work just ahead of the reading position instead of
   * translating a whole book up front. Present when the host
   * exports from the reader; absent in offline packets. */
  readingProgress?: ReadingProgressInfo;
  /** Copy verbatim into an augmentation package's `target` so it
   * can be attached later, decoupled from this export. */
  augmentationTarget: AugmentationTarget;
  passagesTruncated: boolean;
  passages: {id: string; zh?: string; py?: string; en?: string;
    hasImage?: boolean; truncated?: boolean}[];
  existingViews: {id: string; title: string; source: string}[];
  viewContract: {
    format: string; fields: string[]; caps: Record<string, number>;
    rules: string[];
  };
}

/** The packet an external agent builds a view from. Passage text
 * is capped per field and in total (a share-sheet payload, not a
 * book dump) and truncation is flagged per passage and overall;
 * passage IDs are the anchor currency — the returned view
 * references IDs, never copied text positions. */
export interface ReadingProgressInfo {
  passageIndex: number; passageId?: string; percent: number;
  furthestIndex: number; lastReadAt: number;
  chaptersCompleted: number; chapterCount: number;
  /** Passages (of passageCount) carrying each derived layer. */
  coverage: {pinyin: number; english: number};
}
export function buildBookPacket(
  book: BookPackage, exportedAt: number,
  agentViews: ViewPackage[] = [],
  readingProgress?: ReadingProgressInfo,
): BookPacket {
  const settingsById = new Map<string, SettingDef>();
  for (const s of [...(book.meta.settings ?? []),
      ...(book.views ?? []).flatMap(v => v.settings ?? []),
      ...agentViews.flatMap(v => v.settings ?? [])])
    if (!settingsById.has(s.id)) settingsById.set(s.id, s);
  const passages: BookPacket['passages'] = [];
  let chars = 0;
  for (const p of book.passages) {
    if (passages.length >= MAX_PACKET_PASSAGES) break;
    const cut = (v?: string) => v
      ? v.slice(0, MAX_PACKET_FIELD_CHARS) : undefined;
    const truncated = [p.zh, p.py, p.en].some(
      v => v !== undefined && v.length > MAX_PACKET_FIELD_CHARS);
    const entry = {id: p.id,
      ...(cut(p.zh) ? {zh: cut(p.zh)} : {}),
      ...(cut(p.py) ? {py: cut(p.py)} : {}),
      ...(cut(p.en) ? {en: cut(p.en)} : {}),
      ...(p.image ? {hasImage: true} : {}),
      ...(truncated ? {truncated: true} : {})};
    const n = (entry.zh?.length ?? 0) + (entry.py?.length ?? 0) +
      (entry.en?.length ?? 0);
    if (chars + n > MAX_PACKET_TOTAL_CHARS && passages.length) break;
    chars += n;
    passages.push(entry);
  }
  return {
    format: PACKET_FORMAT, version: 1, exportedAt,
    book: {
      slug: book.meta.slug, title: book.meta.title,
      ...(book.meta.subtitle ? {subtitle: book.meta.subtitle} : {}),
      ...(book.meta.author ? {author: book.meta.author} : {}),
      kind: book.meta.kind,
      ...(book.sourceKind ? {sourceKind: book.sourceKind} : {}),
      ...(book.meta.languagePair
        ? {languagePair: book.meta.languagePair} : {}),
      ...(book.meta.chapters ? {chapters: book.meta.chapters} : {}),
      settings: [...settingsById.values()],
      ...(book.meta.plugins ? {plugins: book.meta.plugins.map(
        p => ({id: p.id, capabilities: p.capabilities}))} : {}),
    },
    passageCount: book.passages.length,
    ...(readingProgress ? {readingProgress} : {}),
    augmentationTarget: augmentationTargetFor(book),
    passagesTruncated: passages.length < book.passages.length,
    passages,
    existingViews: [
      ...(book.views ?? []).map(v => ({
        id: v.id, title: v.title, source: 'book'})),
      ...agentViews.map(v => ({
        id: v.id, title: v.title, source: 'agent'})),
    ],
    viewContract: {
      format: 'Threadbound declarative view JSON (data, never code), ' +
        'bare or wrapped in a threadbound-augmentation envelope',
      fields: ['id', 'title', 'version?', 'augmentations?',
        'settings?', 'entities?', 'strokes?',
        'envelope: {format, version: 1, target, view | views[]}'],
      caps: {
        augmentations: MAX_AGENT_AUGMENTATIONS,
        entities: MAX_AGENT_ENTITIES,
        settings: MAX_AGENT_SETTINGS,
        totalChars: MAX_AGENT_VIEW_CHARS,
        totalEntitiesAllViews: MAX_AGENT_TOTAL_ENTITIES,
        totalSettingsAllViews: MAX_AGENT_TOTAL_SETTINGS,
        totalSettingOptionsAllViews:
          MAX_AGENT_TOTAL_SETTING_OPTIONS,
      },
      rules: [
        'the packet is a capped excerpt: at most ' +
          `${MAX_PACKET_PASSAGES} passages / ` +
          `${MAX_PACKET_TOTAL_CHARS} characters, each field cut ` +
          `at ${MAX_PACKET_FIELD_CHARS} characters (flagged ` +
          'truncated) — passagesTruncated/passageCount say how ' +
          'much of the book is shown; do not treat cut text as ' +
          'the whole passage',
        'augmentations: [{passageId, zh?, py?, en?, segments?}] — ' +
          'segments is a ruby layer [{text, reading?}] that must ' +
          'concatenate to the passage zh (reading above each ' +
          'character); passageId ' +
          'must exist in this edition; unknown IDs reject the ' +
          'whole view by name',
        'settings: [{id, label, type: toggle|slider|segmented|' +
          'picker, default?, min?, max?, options?}] rendered by ' +
          'the host in Settings; segmented/picker require ' +
          'options and a default among them; ids colliding with ' +
          'core reader settings (' +
          [...CORE_SETTING_IDS].join(', ') + ') reject',
        'entities: [{name, kind?, detail, aliases?, englishName?, ' +
          'pinyin?, courtesyName?, faction?, relations?: ' +
          '[{name, relation}], firstAppearance?: {passageId, ' +
          'chapterLabel?}}] for the dictionary/character index — ' +
          'aliases are marked inline and open the same sheet; ' +
          'firstAppearance.passageId must exist in this edition',
        'strokes: [{char, paths}] SVG centerlines in a 100x100 box',
        'only the fields above are accepted — layout, ' +
          'capabilities, surface, or any other field rejects ' +
          'the view by name; malformed entries reject, they ' +
          'are never silently dropped',
        'annotate, never mutate: a view adds layers, it cannot ' +
          'change the book text',
        'to attach later (decoupled from import), wrap views in ' +
          '{format: "threadbound-augmentation", version: 1, ' +
          'target: <augmentationTarget copied verbatim>, ' +
          'views: [<view>, ...]} — the reader attaches by paste, ' +
          'URL, shared .threadbound file, or books://augment ' +
          'deep link, even if the book is imported afterwards; ' +
          'a target slug for a different book rejects by name',
      ],
    },
  };
}


/* ---------------- Just-in-time translation (build 22) --------
 * Layers (pinyin/English) need not cover a whole book before
 * reading starts: the reader exports a request for the next
 * uncovered passages AHEAD of the current position, an agent
 * generates them, and the result attaches as a decoupled
 * augmentation (build 20) with no app update. The request is
 * self-contained: target to copy verbatim, the passages needing
 * work with their source text, and the exact reply contract. */
export const TRANSLATION_REQUEST_FORMAT =
  'threadbound-translation-request';
export const MAX_JIT_AHEAD = 120;
export interface TranslationRequest {
  format: typeof TRANSLATION_REQUEST_FORMAT;
  version: 1;
  exportedAt: number;
  target: AugmentationTarget;
  readingProgress: ReadingProgressInfo;
  /** First passage index still missing a requested layer. */
  nextUncoveredIndex: number | null;
  fields: ('py' | 'en')[];
  passages: {index: number; id: string; zh?: string; en?: string;
    missing: ('py' | 'en')[]}[];
  replyContract: string[];
}
export function layerCoverageCounts(passages: Passage[]):
    {pinyin: number; english: number} {
  let pinyin = 0; let english = 0;
  for (const p of passages) {
    if (p.py?.trim() || p.segments?.some(x => x.reading?.trim())) pinyin++;
    if (p.en?.trim()) english++;
  }
  return {pinyin, english};
}
export function buildTranslationRequest(
  book: BookPackage, merged: Passage[],
  progress: ReadingProgressInfo, exportedAt: number,
  ahead = 60,
): TranslationRequest {
  const cap = Math.max(1, Math.min(MAX_JIT_AHEAD,
    Math.floor(ahead) || 60));
  const needs = (p: Passage): ('py' | 'en')[] => {
    if (!p.zh) return [];
    const missing: ('py' | 'en')[] = [];
    if (!p.py?.trim() && !p.segments?.some(x => x.reading?.trim())) missing.push('py');
    if (!p.en?.trim()) missing.push('en');
    return missing;
  };
  // Start at the reading position, not the book start: work the
  // reader is about to reach first. Already-covered passages in
  // the window are skipped, so re-exporting after an attach
  // advances the queue instead of repeating it.
  const start = Math.max(0, Math.min(progress.passageIndex,
    Math.max(0, merged.length - 1)));
  const passages: TranslationRequest['passages'] = [];
  let nextUncoveredIndex: number | null = null;
  for (let i = start; i < merged.length &&
       passages.length < cap; i++) {
    const missing = needs(merged[i]);
    if (!missing.length) continue;
    if (nextUncoveredIndex === null) nextUncoveredIndex = i;
    passages.push({index: i, id: merged[i].id,
      ...(merged[i].zh ? {zh: merged[i].zh} : {}),
      ...(merged[i].en ? {en: merged[i].en} : {}),
      missing});
  }
  const fields = [...new Set(passages.flatMap(p => p.missing))];
  return {
    format: TRANSLATION_REQUEST_FORMAT, version: 1, exportedAt,
    target: augmentationTargetFor(book),
    readingProgress: progress,
    nextUncoveredIndex, fields, passages,
    replyContract: [
      'Reply with ONE threadbound-augmentation package: ' +
        '{format: "threadbound-augmentation", version: 1, ' +
        'target: <target copied verbatim>, views: [{id: ' +
        `"jit-translation-${nextUncoveredIndex ?? start}-${exportedAt.toString(36)}", ` +
        'title: "Pinyin + English (ahead)", ' +
        'augmentations: [{passageId, py?, en?, segments?}]}]}',
      'py: tone-mark pinyin, one syllable per hanzi, space-' +
        'separated; segments (preferred): [{text, reading?}] ' +
        'one hanzi per segment, concatenating exactly to zh, ' +
        'reading = that character\'s pinyin — the reader ' +
        'renders it as ruby above each character',
      'en: faithful English translation of zh for that passage',
      'Only the listed passageIds; unknown IDs reject the ' +
        'whole package by name. Do not restate or alter zh.',
      'The reader attaches it locally (paste/URL/file/deep ' +
        'link) — no app update — and the next export starts ' +
        'where this one left off.',
    ],
  };
}

export interface InstalledAgentView {
  view: ViewPackage;
  version: number;
  enabled: boolean;
  installedAt: number;
}
export interface AgentLogEntry {
  at: number;
  action: 'install' | 'rollback' | 'enable' | 'disable';
  viewId: string; title: string; version: number;
}
export interface AgentStore {
  views: Record<string, {
    current: InstalledAgentView;
    previous?: InstalledAgentView;
  }>;
  log: AgentLogEntry[];
}
function emptyViews(): AgentStore['views'] {
  // Null-prototype: view ids are agent-controlled; '__proto__'
  // must never resolve to Object.prototype on lookup.
  return Object.create(null);
}
export const EMPTY_AGENT_STORE: AgentStore = {views: emptyViews(), log: []};

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** View/setting ids are store keys and settings keys: a tight
 * charset plus reserved-name rejection (validator NO-GO —
 * '__proto__' as a view id corrupted plain-object stores). */
export const AGENT_ID_OK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype']);
export function isAgentId(v: unknown): v is string {
  return typeof v === 'string' && AGENT_ID_OK.test(v) &&
    !RESERVED_IDS.has(v);
}

function fail(msg: string): never {
  throw new Error(`Agent view: ${msg}`);
}
function checkKeys(
  rec: Record<string, unknown>, allowed: string[], where: string,
) {
  for (const k of Object.keys(rec))
    if (!allowed.includes(k))
      fail(`${where}: unsupported field ${shortUntrusted(k)} ` +
        `(contract fields: ${allowed.join(', ')})`);
}
function reqString(
  v: unknown, where: string, max: number,
): string {
  if (typeof v !== 'string' || !v.trim())
    fail(`${where} must be a non-empty string`);
  if ((v as string).length > max)
    fail(`${where} too large (cap ${max} characters)`);
  return v as string;
}

/** Strict contract validation (validator NO-GO): guardView drops
 * malformed package entries so a book still installs, but an
 * agent view is one author's whole submission — every entry is
 * checked here and anything malformed/unknown rejects by name
 * before guardView normalizes the (now known-valid) shape. */
function validateAgentViewShape(raw: Record<string, unknown>) {
  checkKeys(raw, ['id', 'title', 'version', 'augmentations',
    'settings', 'entities', 'strokes'], 'view');
  if (!isAgentId(raw.id))
    fail(`invalid id ${shortUntrusted(raw.id)} ` +
      '(letters/digits/._-, not a reserved name)');
  reqString(raw.title, 'title', 300);
  if (raw.version !== undefined &&
      (typeof raw.version !== 'number' ||
       !Number.isInteger(raw.version) ||
       raw.version < 1 || raw.version > 1_000_000))
    fail(`invalid version ${shortUntrusted(raw.version)} ` +
      '(positive integer)');
  if (raw.augmentations !== undefined) {
    if (!Array.isArray(raw.augmentations))
      fail('augmentations must be a list');
    if (raw.augmentations.length > MAX_AGENT_AUGMENTATIONS)
      fail(`too many augmentations (cap ${MAX_AGENT_AUGMENTATIONS})`);
    raw.augmentations.forEach((entry, i) => {
      const where = `augmentations[${i}]`;
      if (!isRec(entry)) fail(`${where} must be an object`);
      checkKeys(entry, ['passageId', 'zh', 'py', 'en', 'segments'], where);
      reqString(entry.passageId, `${where}.passageId`, 500);
      let fields = 0;
      for (const f of ['zh', 'py', 'en'] as const)
        if (entry[f] !== undefined) {
          reqString(entry[f], `${where}.${f}`,
            MAX_PASSAGE_FIELD_CHARS);
          fields++;
        }
      if (entry.segments !== undefined) {
        // Ruby segments: strict shape, same caps as package guard.
        if (!Array.isArray(entry.segments) ||
            !entry.segments.length ||
            entry.segments.length > MAX_PASSAGE_FIELD_CHARS)
          fail(`${where}.segments must be a non-empty list ` +
            `(cap ${MAX_PASSAGE_FIELD_CHARS})`);
        entry.segments.forEach((seg, j) => {
          const sw = `${where}.segments[${j}]`;
          if (!isRec(seg)) fail(`${sw} must be an object`);
          checkKeys(seg, ['text', 'reading', 'wordStart'], sw);
          reqString(seg.text, `${sw}.text`, 4);
          if (/[\u0000-\u001f\u007f]/.test(seg.text as string))
            fail(`${sw}.text must not contain control characters`);
          if (seg.wordStart !== undefined &&
              typeof seg.wordStart !== 'boolean')
            fail(`${sw}.wordStart must be a boolean`);
          if (seg.reading !== undefined && seg.reading !== null) {
            reqString(seg.reading, `${sw}.reading`, 10);
            if (/[\u0000-\u001f\u007f]/.test(seg.reading as string))
              fail(`${sw}.reading must not contain control characters`);
          }
        });
        fields++;
      }
      if (!fields)
        fail(`${where} needs at least one of zh/py/en/segments`);
    });
  }
  if (raw.entities !== undefined) {
    if (!Array.isArray(raw.entities))
      fail('entities must be a list');
    if (raw.entities.length > MAX_AGENT_ENTITIES)
      fail(`too many entities (cap ${MAX_AGENT_ENTITIES})`);
    raw.entities.forEach((entry, i) => {
      const where = `entities[${i}]`;
      if (!isRec(entry)) fail(`${where} must be an object`);
      checkKeys(entry, ['name', 'kind', 'detail', 'aliases',
        'englishName', 'pinyin', 'courtesyName', 'faction',
        'relations', 'firstAppearance'], where);
      reqString(entry.name, `${where}.name`, MAX_ENTITY_NAME_CHARS);
      if (entry.kind !== undefined)
        reqString(entry.kind, `${where}.kind`, 100);
      if (typeof entry.detail !== 'string')
        fail(`${where}.detail must be a string`);
      if ((entry.detail as string).length > MAX_PASSAGE_FIELD_CHARS)
        fail(`${where}.detail too large ` +
          `(cap ${MAX_PASSAGE_FIELD_CHARS} characters)`);
      // Character-lookup fields (build 19): strict like the rest
      // of the agent contract — malformed rejects by name.
      if (entry.aliases !== undefined) {
        if (!Array.isArray(entry.aliases) ||
            entry.aliases.length > MAX_ENTITY_ALIASES)
          fail(`${where}.aliases must be a list ` +
            `(cap ${MAX_ENTITY_ALIASES})`);
        entry.aliases.forEach((a, j) => {
          reqString(a, `${where}.aliases[${j}]`,
            MAX_ENTITY_NAME_CHARS);
          if (!/[\p{L}\p{N}]/u.test(a as string))
            fail(`${where}.aliases[${j}] must contain a ` +
              'letter or digit (punctuation-only aliases ' +
              'would mark every sentence break)');
        });
      }
      for (const f of ['englishName', 'pinyin', 'courtesyName',
          'faction'] as const)
        if (entry[f] !== undefined)
          reqString(entry[f], `${where}.${f}`,
            f === 'faction' ? 100 : 200);
      if (entry.relations !== undefined) {
        if (!Array.isArray(entry.relations) ||
            entry.relations.length > MAX_ENTITY_RELATIONS)
          fail(`${where}.relations must be a list ` +
            `(cap ${MAX_ENTITY_RELATIONS})`);
        entry.relations.forEach((r, j) => {
          const rw = `${where}.relations[${j}]`;
          if (typeof r === 'string') {
            reqString(r, rw, MAX_ENTITY_NAME_CHARS); return;
          }
          if (!isRec(r)) fail(`${rw} must be an object or string`);
          checkKeys(r, ['name', 'relation'], rw);
          reqString(r.name, `${rw}.name`, MAX_ENTITY_NAME_CHARS);
          if (r.relation !== undefined &&
              (typeof r.relation !== 'string' ||
               r.relation.length > 200))
            fail(`${rw}.relation must be a string ` +
              '(cap 200 characters)');
        });
      }
      if (entry.firstAppearance !== undefined) {
        if (!isRec(entry.firstAppearance))
          fail(`${where}.firstAppearance must be an object`);
        checkKeys(entry.firstAppearance,
          ['passageId', 'chapterLabel'],
          `${where}.firstAppearance`);
        reqString(entry.firstAppearance.passageId,
          `${where}.firstAppearance.passageId`, 500);
        if (entry.firstAppearance.chapterLabel !== undefined)
          reqString(entry.firstAppearance.chapterLabel,
            `${where}.firstAppearance.chapterLabel`, 300);
      }
    });
  }
  if (raw.settings !== undefined) {
    if (!Array.isArray(raw.settings))
      fail('settings must be a list');
    if (raw.settings.length > MAX_AGENT_SETTINGS)
      fail(`too many settings (cap ${MAX_AGENT_SETTINGS})`);
    const seen = new Set<string>();
    raw.settings.forEach((entry, i) => {
      const where = `settings[${i}]`;
      if (!isRec(entry)) fail(`${where} must be an object`);
      checkKeys(entry, ['id', 'label', 'type', 'default', 'min',
        'max', 'options'], where);
      if (!isAgentId(entry.id) || (entry.id as string).length > 100)
        fail(`${where}: invalid setting id ` +
          shortUntrusted(entry.id));
      if (seen.has(entry.id as string))
        fail(`duplicate setting id ${shortUntrusted(entry.id)}`);
      if (CORE_SETTING_IDS.has(entry.id as string))
        fail(`setting id ${shortUntrusted(entry.id)} collides ` +
          'with a core reader setting');
      seen.add(entry.id as string);
      reqString(entry.label, `${where}.label`, 200);
      const type = entry.type;
      if (type !== 'toggle' && type !== 'slider' &&
          type !== 'segmented' && type !== 'picker')
        fail(`${where}: invalid type ${shortUntrusted(type)}`);
      const options = entry.options;
      if (type === 'segmented' || type === 'picker') {
        if (!Array.isArray(options) || !options.length)
          fail(`${where}: ${type} requires options`);
        if (options.length > 64)
          fail(`${where}: too many options (cap 64)`);
        const seenOpt = new Set<string>();
        for (const o of options) {
          reqString(o, `${where} option`, 200);
          if (seenOpt.has(o as string))
            fail(`${where}: duplicate option ${shortUntrusted(o)}`);
          seenOpt.add(o as string);
        }
      } else if (options !== undefined) {
        fail(`${where}: options only apply to segmented/picker`);
      }
      if (type === 'slider') {
        for (const k of ['min', 'max'] as const)
          if (entry[k] !== undefined &&
              (typeof entry[k] !== 'number' ||
               !Number.isFinite(entry[k]) ||
               Math.abs(entry[k] as number) > 10000))
            fail(`${where}.${k} must be a number within ±10000`);
        if (typeof entry.min === 'number' &&
            typeof entry.max === 'number' && entry.min >= entry.max)
          fail(`${where}: min must be below max`);
      } else if (entry.min !== undefined || entry.max !== undefined) {
        fail(`${where}: min/max only apply to slider`);
      }
      if (entry.default !== undefined) {
        const d = entry.default;
        if (type === 'toggle' && typeof d !== 'boolean')
          fail(`${where}.default must be a boolean`);
        if (type === 'slider' &&
            (typeof d !== 'number' || !Number.isFinite(d) ||
             (typeof entry.min === 'number' && d < entry.min) ||
             (typeof entry.max === 'number' && d > entry.max)))
          fail(`${where}.default must be a number within min/max`);
        if ((type === 'segmented' || type === 'picker') &&
            (typeof d !== 'string' ||
             !(options as string[]).includes(d)))
          fail(`${where}.default must be one of its options`);
      }
    });
  }
  if (raw.strokes !== undefined) {
    if (!Array.isArray(raw.strokes))
      fail('strokes must be a list');
    if (raw.strokes.length > 4096)
      fail('too many strokes (cap 4096)');
    const seen = new Set<string>();
    raw.strokes.forEach((entry, i) => {
      const where = `strokes[${i}]`;
      if (!isRec(entry)) fail(`${where} must be an object`);
      checkKeys(entry, ['char', 'paths'], where);
      const char = entry.char;
      if (typeof char !== 'string' || [...char].length !== 1)
        fail(`${where}.char must be a single character`);
      if (seen.has(char as string))
        fail(`duplicate stroke char ${shortUntrusted(char)}`);
      seen.add(char as string);
      if (!Array.isArray(entry.paths) || !entry.paths.length)
        fail(`${where}.paths must be a non-empty list`);
      if (entry.paths.length > 64)
        fail(`${where}: too many paths (cap 64)`);
      for (const p of entry.paths)
        if (typeof p !== 'string' || !p || p.length > 4000 ||
            !/^[MLCQSTAZmlcqstaz0-9.,\s-]+$/.test(p))
          fail(`${where}: invalid stroke path ` +
            shortUntrusted(p));
    });
  }
  // An empty view (no augmentations/settings/entities/strokes)
  // installs as a named nothing in the panel: reject by name.
  const entries = (Array.isArray(raw.augmentations)
      ? raw.augmentations.length : 0) +
    (Array.isArray(raw.settings) ? raw.settings.length : 0) +
    (Array.isArray(raw.entities) ? raw.entities.length : 0) +
    (Array.isArray(raw.strokes) ? raw.strokes.length : 0);
  if (!entries)
    fail('view is empty — needs at least one of augmentations, ' +
      'settings, entities, strokes');
}

/** Parse + validate a pasted agent view against this edition's
 * passage IDs. Unknown augmentation passage IDs, duplicate
 * setting IDs, malformed entries, unsupported fields, and cap
 * overruns reject by name — nothing installs half-valid. */
function parseAgentViewRaw(
  raw: Record<string, unknown>, passageIds: ReadonlySet<string>,
): {view: ViewPackage; version: number} {
  validateAgentViewShape(raw);
  const {view} = guardView(raw, 'Agent view');
  const unknown = [...new Set([
    ...(view.augmentations ?? []).map(a => a.passageId),
    ...(view.entities ?? []).flatMap(e =>
      e.firstAppearance ? [e.firstAppearance.passageId] : []),
  ].filter(id => !passageIds.has(id)))];
  if (unknown.length)
    throw new Error(
      `Agent view: unknown passageId${unknown.length === 1 ? '' : 's'} ` +
      `${unknown.slice(0, 5).map(id => shortUntrusted(id)).join(', ')}` +
      (unknown.length > 5 ? ` and ${unknown.length - 5} more` : '') +
      ' — not in this edition');
  const version = typeof raw.version === 'number' ? raw.version : 1;
  return {view: {...view, source: 'agent'}, version};
}
export function parseAgentView(
  text: string, passageIds: ReadonlySet<string>,
): {view: ViewPackage; version: number} {
  return parseAgentViewRaw(parseAgentJson(text), passageIds);
}
/** JSON nesting cap (validator NO-GO build 20): a package
 * nested thousands deep overflowed the parser stack with an
 * unnamed RangeError. Pre-scan bracket depth (strings skipped)
 * and refuse by name; real packages nest ~6 deep. */
export const MAX_AGENT_JSON_DEPTH = 100;
function checkJsonDepth(text: string): void {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{' || c === '[') {
      if (++depth > MAX_AGENT_JSON_DEPTH)
        throw new Error(
          'Agent view: JSON nested too deeply ' +
          `(cap ${MAX_AGENT_JSON_DEPTH})`);
    } else if (c === '}' || c === ']')
      depth = Math.max(0, depth - 1);
  }
}
function parseAgentJson(text: string): Record<string, unknown> {
  if (typeof text !== 'string' || !text.trim())
    throw new Error('Agent view: paste a view JSON first');
  if (text.length > MAX_AGENT_VIEW_CHARS)
    throw new Error(
      `Agent view: too large (${text.length} characters, ` +
      `cap ${MAX_AGENT_VIEW_CHARS})`);
  checkJsonDepth(text);
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw new Error('Agent view: not valid JSON'); }
  if (!isRec(raw))
    throw new Error('Agent view: must be a JSON object');
  return raw;
}

export interface AgentTotals {
  entities: number; augmentations: number; settings: number;
  settingOptions: number; entityNameChars: number;
  textChars: number;
}
export function agentViewTotals(view: ViewPackage): AgentTotals {
  let textChars = 0;
  for (const a of view.augmentations ?? [])
    textChars += (a.zh?.length ?? 0) + (a.py?.length ?? 0) +
      (a.en?.length ?? 0) +
      (a.segments ?? []).reduce((m, x) =>
        m + x.text.length + (x.reading?.length ?? 0), 0);
  let entityNameChars = 0;
  for (const e of view.entities ?? []) {
    const aliasChars = (e.aliases ?? []).reduce(
      (n, a) => n + a.length, 0);
    entityNameChars += e.name.length + aliasChars;
    textChars += e.name.length + e.detail.length + aliasChars +
      (e.relations ?? []).reduce(
        (n, r) => n + r.name.length + r.relation.length, 0) +
      (e.englishName?.length ?? 0) + (e.pinyin?.length ?? 0) +
      (e.courtesyName?.length ?? 0) + (e.faction?.length ?? 0) +
      (e.firstAppearance?.passageId.length ?? 0) +
      (e.firstAppearance?.chapterLabel?.length ?? 0);
  }
  for (const st of view.strokes ?? [])
    textChars += st.paths.reduce((n, x) => n + x.length, 0);
  return {
    entities: view.entities?.length ?? 0,
    augmentations: view.augmentations?.length ?? 0,
    settings: view.settings?.length ?? 0,
    settingOptions: (view.settings ?? []).reduce(
      (n, s) => n + (s.options?.length ?? 0), 0),
    entityNameChars, textChars,
  };
}
function storeTotals(store: AgentStore): AgentTotals {
  const out: AgentTotals = {entities: 0, augmentations: 0,
    settings: 0, settingOptions: 0, entityNameChars: 0,
    textChars: 0};
  for (const entry of Object.values(store.views)) {
    const t = agentViewTotals(entry.current.view);
    out.entities += t.entities;
    out.augmentations += t.augmentations;
    out.settings += t.settings;
    out.settingOptions += t.settingOptions;
    out.entityNameChars += t.entityNameChars;
    out.textChars += t.textChars;
  }
  return out;
}
/** Named aggregate-cap verdict for a prospective store, or null
 * when it fits. Current views count toward the package-matching
 * totals (they are what merges into the reader); current +
 * previous + log count toward the serialized store size. */
export function agentStoreCapError(
  store: AgentStore, base?: AgentTotals,
): string | null {
  const own = storeTotals(store);
  const t: AgentTotals = base ? {
    entities: own.entities + base.entities,
    augmentations: own.augmentations + base.augmentations,
    settings: own.settings + base.settings,
    settingOptions: own.settingOptions + base.settingOptions,
    entityNameChars: own.entityNameChars + base.entityNameChars,
    textChars: own.textChars + base.textChars,
  } : own;
  const checks: [string, number, number][] = [
    ['entities', t.entities, MAX_AGENT_TOTAL_ENTITIES],
    ['augmentations', t.augmentations,
      MAX_AGENT_TOTAL_AUGMENTATIONS],
    ['settings', t.settings, MAX_AGENT_TOTAL_SETTINGS],
    ['setting options', t.settingOptions,
      MAX_AGENT_TOTAL_SETTING_OPTIONS],
    ['entity name characters', t.entityNameChars,
      MAX_AGENT_TOTAL_ENTITY_NAME_CHARS],
    ['view text characters', t.textChars,
      MAX_AGENT_TOTAL_TEXT_CHARS],
  ];
  for (const [what, n, cap] of checks)
    if (n > cap)
      return `Agent views: too many ${what} across installed ` +
        `views${base ? ' and book views' : ''} (${n}, cap ${cap})`;
  const size = JSON.stringify(store).length;
  if (size > MAX_AGENT_STORE_CHARS)
    return `Agent views: installed store too large ` +
      `(${size} characters, cap ${MAX_AGENT_STORE_CHARS})`;
  return null;
}

function withLog(store: AgentStore, entry: AgentLogEntry): AgentStore {
  return {...store,
    log: [entry, ...store.log].slice(0, MAX_AGENT_LOG)};
}
function copyViews(store: AgentStore): AgentStore['views'] {
  return Object.assign(emptyViews(), store.views);
}

/** Install (or replace) a view: the replaced version becomes the
 * rollback target; store data is keyed by view id, so replacing
 * in place keeps the reader's settings values. Aggregate caps
 * across all installed views reject by name. */
export function installAgentView(
  store: AgentStore, view: ViewPackage, version: number, now: number,
  base?: AgentTotals,
): AgentStore {
  if (!isAgentId(view.id))
    fail(`invalid id ${shortUntrusted(view.id)}`);
  if (!(view.augmentations?.length || view.settings?.length ||
        view.entities?.length || view.strokes?.length))
    fail('view is empty — needs at least one of augmentations, ' +
      'settings, entities, strokes');
  for (const setting of view.settings ?? [])
    if (CORE_SETTING_IDS.has(setting.id))
      fail(`setting id ${shortUntrusted(setting.id)} collides ` +
        'with a core reader setting');
  const existing = Object.prototype.hasOwnProperty.call(
    store.views, view.id) ? store.views[view.id] : undefined;
  if (!existing &&
      Object.keys(store.views).length >= MAX_AGENT_VIEWS)
    throw new Error(
      `Agent views: limit reached (${MAX_AGENT_VIEWS} per book)`);
  const views = copyViews(store);
  views[view.id] = {
    current: {view, version, enabled: true, installedAt: now},
    ...(existing ? {previous: existing.current} : {}),
  };
  const next = withLog({...store, views}, {
    at: now, action: 'install', viewId: view.id,
    title: view.title, version});
  const capError = agentStoreCapError(next, base);
  if (capError) throw new Error(capError);
  return next;
}

export function rollbackAgentView(
  store: AgentStore, viewId: string, now: number,
): AgentStore {
  const entry = Object.prototype.hasOwnProperty.call(
    store.views, viewId) ? store.views[viewId] : undefined;
  if (!entry?.previous) return store;
  const views = copyViews(store);
  views[viewId] = {
    // Rollback preserves the kill-switch state: rolling back a
    // disabled view must not silently re-enable it.
    current: {...entry.previous, enabled: entry.current.enabled},
    previous: entry.current,
  };
  const next = withLog({...store, views}, {
    at: now, action: 'rollback', viewId,
    title: entry.previous.view.title,
    version: entry.previous.version});
  const capError = agentStoreCapError(next);
  if (capError) throw new Error(capError);
  return next;
}

export function setAgentViewEnabled(
  store: AgentStore, viewId: string, enabled: boolean, now: number,
): AgentStore {
  const entry = Object.prototype.hasOwnProperty.call(
    store.views, viewId) ? store.views[viewId] : undefined;
  if (!entry || entry.current.enabled === enabled) return store;
  const views = copyViews(store);
  views[viewId] = {...entry, current: {...entry.current, enabled}};
  return withLog({...store, views}, {
    at: now, action: enabled ? 'enable' : 'disable', viewId,
    title: entry.current.view.title,
    version: entry.current.version});
}

/** Guard the stored per-book agent store on load: malformed
 * entries drop, valid ones keep (same rule as user data), and
 * the same aggregate caps as install are enforced — a stored
 * store past the caps (legacy/corrupt) keeps the views that fit
 * in stored order instead of reloading an unbounded merge. A
 * previous version that alone busts the store-size cap drops
 * before its current version does. */
export function guardAgentStore(v: unknown): AgentStore {
  if (!isRec(v)) return {views: emptyViews(), log: []};
  const guardInstalled = (x: unknown): InstalledAgentView | undefined => {
    if (!isRec(x) || !isRec(x.view)) return undefined;
    try {
      // Stored views carry the host-added source tag; the strict
      // contract shape is checked on the author's fields.
      const {source: _source, ...authored} = x.view;
      validateAgentViewShape(authored);
      const {view} = guardView(authored, 'stored agent view');
      return {
        view: {...view, source: 'agent'},
        version: typeof x.version === 'number' &&
          Number.isInteger(x.version) && x.version > 0
          ? x.version : 1,
        enabled: x.enabled !== false,
        installedAt: typeof x.installedAt === 'number' &&
          Number.isFinite(x.installedAt) ? x.installedAt : 0,
      };
    } catch { return undefined; }
  };
  const log: AgentLogEntry[] = [];
  if (Array.isArray(v.log))
    for (const e of v.log.slice(0, MAX_AGENT_LOG)) {
      if (!isRec(e)) continue;
      if (e.action !== 'install' && e.action !== 'rollback' &&
          e.action !== 'enable' && e.action !== 'disable') continue;
      if (!isAgentId(e.viewId)) continue;
      log.push({
        at: typeof e.at === 'number' && Number.isFinite(e.at)
          ? e.at : 0,
        action: e.action, viewId: e.viewId,
        title: typeof e.title === 'string'
          ? e.title.slice(0, 300) : e.viewId,
        version: typeof e.version === 'number' &&
          Number.isFinite(e.version) ? Math.floor(e.version) : 1,
      });
    }
  let store: AgentStore = {views: emptyViews(), log};
  if (isRec(v.views))
    for (const [id, entry] of Object.entries(v.views)
        .slice(0, MAX_AGENT_VIEWS)) {
      if (!isAgentId(id) || !isRec(entry)) continue;
      const current = guardInstalled(entry.current);
      if (!current || current.view.id !== id) continue;
      const previous = guardInstalled(entry.previous);
      const withPrevious: AgentStore = {
        views: Object.assign(copyViews(store), {
          [id]: {current,
            ...(previous && previous.view.id === id
              ? {previous} : {})}}),
        log};
      if (!agentStoreCapError(withPrevious)) {
        store = withPrevious;
        continue;
      }
      const currentOnly: AgentStore = {
        views: Object.assign(copyViews(store),
          {[id]: {current}}),
        log};
      if (!agentStoreCapError(currentOnly)) store = currentOnly;
      // else: this view busts an aggregate cap on reload — drop
      // it, keep the views that fit.
    }
  return store;
}

/** Enabled agent views ready to merge. Augmentations pointing at
 * passages this edition no longer has are dropped (degrade, never
 * crash) — install-time validation is the strict gate. */
export function enabledAgentViews(
  store: AgentStore, passageIds: ReadonlySet<string>,
): ViewPackage[] {
  return Object.values(store.views)
    .filter(e => e.current.enabled)
    .map(e => {
      const v = e.current.view;
      const augmentations = (v.augmentations ?? [])
        .filter(a => passageIds.has(a.passageId));
      return {...v,
        ...(augmentations.length ? {augmentations}
          : {augmentations: undefined})};
    });
}

/* ---------------- augmentation packages (build 20) ----------------
 * Import and augmentation are decoupled: a book arrives by
 * Files share-in / URL / catalog with no plugins at all, and an
 * agent builds the augmentation separately, afterwards (or
 * beforehand), as a declarative package stored per book locally.
 * Attaching needs no app update — the package is data in the
 * vocabulary the installed app already renders. A package that
 * needs a NEW declarative field does need an app version; that
 * boundary is honest in SPEC, and code plugins stay a sandbox
 * decision, never an eval() lane. */

export interface AugmentationTarget {
  slug?: string;
  title?: string;
  passageCount?: number;
  /** Hash of passage IDs + field lengths: detects an edition
   * change between packet export and attach. Mismatch warns
   * (passage-ID validation is still the strict gate); a slug
   * mismatch rejects, because that is a different book. */
  fingerprint?: string;
  firstPassageId?: string;
  lastPassageId?: string;
}
export function bookFingerprint(book: BookPackage): string {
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
  for (const p of book.passages)
    feed(`${p.id}:${p.zh?.length ?? 0}/${p.py?.length ?? 0}/` +
      `${p.en?.length ?? 0}\n`);
  return h1.toString(36) + h2.toString(36);
}
export function augmentationTargetFor(
  book: BookPackage,
): AugmentationTarget {
  return {
    slug: book.meta.slug,
    title: book.meta.title,
    passageCount: book.passages.length,
    fingerprint: bookFingerprint(book),
    ...(book.passages.length ? {
      firstPassageId: book.passages[0].id,
      lastPassageId: book.passages[book.passages.length - 1].id,
    } : {}),
  };
}
/** Share an installed view back out as a decoupled package
 * (agent panel Share): whoever holds the same book edition can
 * attach it later; the target names that edition. */
export function serializeAugmentationPackage(
  book: BookPackage, view: ViewPackage, version: number,
): string {
  const {source: _source, ...authored} = view;
  return JSON.stringify({
    format: AUGMENTATION_FORMAT, version: 1,
    target: augmentationTargetFor(book),
    views: [{...authored, version}],
  }, null, 2);
}

function validateAugmentationTarget(
  raw: unknown,
): AugmentationTarget | undefined {
  if (raw === undefined) return undefined;
  if (!isRec(raw)) fail('target must be an object');
  checkKeys(raw, ['slug', 'title', 'passageCount', 'fingerprint',
    'firstPassageId', 'lastPassageId'], 'target');
  const target: AugmentationTarget = {};
  if (raw.slug !== undefined)
    target.slug = reqString(raw.slug, 'target.slug', 300);
  if (raw.title !== undefined)
    target.title = reqString(raw.title, 'target.title', 300);
  if (raw.fingerprint !== undefined)
    target.fingerprint = reqString(
      raw.fingerprint, 'target.fingerprint', 100);
  for (const f of ['firstPassageId', 'lastPassageId'] as const)
    if (raw[f] !== undefined)
      target[f] = reqString(raw[f], `target.${f}`, 500);
  if (raw.passageCount !== undefined) {
    if (typeof raw.passageCount !== 'number' ||
        !Number.isInteger(raw.passageCount) ||
        raw.passageCount < 0 || raw.passageCount > 10_000_000)
      fail('target.passageCount must be a non-negative integer');
    target.passageCount = raw.passageCount;
  }
  return target;
}
interface AugmentationEnvelope {
  target?: AugmentationTarget;
  rawViews: Record<string, unknown>[];
}
/** Envelope or bare view. A bare view has no target: it can only
 * attach in the context of the book whose panel it was pasted
 * into, never travel on its own. */
function parseAugmentationEnvelope(
  text: string,
): AugmentationEnvelope {
  const raw = parseAgentJson(text);
  if (raw.format === undefined && raw.target === undefined &&
      raw.view === undefined && raw.views === undefined)
    return {rawViews: [raw]};
  checkKeys(raw, ['format', 'version', 'target', 'view', 'views'],
    'augmentation package');
  if (raw.format !== AUGMENTATION_FORMAT)
    fail(`unsupported format ${shortUntrusted(raw.format)} ` +
      `(expected ${AUGMENTATION_FORMAT})`);
  if (raw.version !== undefined && raw.version !== 1)
    fail(`unsupported augmentation package version ` +
      `${shortUntrusted(raw.version)} (this app reads version 1)`);
  const hasView = raw.view !== undefined;
  const hasViews = raw.views !== undefined;
  if (hasView === hasViews)
    fail('augmentation package needs exactly one of view / views');
  const list = hasView ? [raw.view] : raw.views;
  if (!Array.isArray(list) || !list.length)
    fail('augmentation package views must be a non-empty list');
  if (list.length > MAX_AGENT_VIEWS)
    fail(`too many views in package (cap ${MAX_AGENT_VIEWS})`);
  const rawViews = list.map((v, i) => {
    if (!isRec(v)) fail(`views[${i}] must be an object`);
    return v;
  });
  const ids = new Set<string>();
  for (const v of rawViews) {
    validateAgentViewShape(v);
    if (ids.has(v.id as string))
      fail(`duplicate view id ${shortUntrusted(v.id)} in package`);
    ids.add(v.id as string);
  }
  return {target: validateAugmentationTarget(raw.target), rawViews};
}
export interface ParsedAugmentationPackage {
  views: {view: ViewPackage; version: number}[];
  target?: AugmentationTarget;
  /** Edition drift the reader should see, not a rejection:
   * passage IDs still validated strictly against this book. */
  warnings: string[];
}
/** Validate a package against the book it will attach to. Slug
 * mismatch and unknown passage IDs reject by name; fingerprint /
 * passage-count / title drift warns (the book may have updated
 * since the packet was exported, with IDs intact). */
export function parseAugmentationPackage(
  text: string, book: BookPackage,
): ParsedAugmentationPackage {
  const {target, rawViews} = parseAugmentationEnvelope(text);
  if (target?.slug && target.slug !== book.meta.slug)
    throw new Error(
      `Augmentation package targets ${shortUntrusted(target.slug)}` +
      `${target.title ? ` (${shortUntrusted(target.title)})` : ''}` +
      `, not this book (${book.meta.slug}) — open that book, or ` +
      'import it first and the package can attach then');
  const passageIds = new Set(book.passages.map(p => p.id));
  const views = rawViews.map(v => parseAgentViewRaw(v, passageIds));
  const warnings: string[] = [];
  if (target?.fingerprint &&
      target.fingerprint !== bookFingerprint(book))
    warnings.push(
      'built against a different edition of this book ' +
      '(passage fingerprint differs); every referenced passage ' +
      'still exists here');
  if (target?.passageCount !== undefined &&
      target.passageCount !== book.passages.length)
    warnings.push(
      `built against ${target.passageCount} passages; ` +
      `this copy has ${book.passages.length}`);
  if (target?.title && target.title !== book.meta.title)
    warnings.push(
      `package names the book ${shortUntrusted(target.title)}`);
  return {views, target, warnings};
}
/** Target + view titles without a book in hand (shared file /
 * deep link arriving before import): shape-validated, passage
 * IDs checked when the book is present to attach to. A package
 * with no target slug cannot wait for its book. */
export function augmentationPackageSummary(text: string): {
  target: AugmentationTarget & {slug: string};
  titles: string[];
} {
  const {target, rawViews} = parseAugmentationEnvelope(text);
  if (!target?.slug)
    throw new Error(
      'Augmentation package has no target.slug — it can only ' +
      'attach from the Agent panel of its book (export a book ' +
      'packet and copy augmentationTarget into the package)');
  return {target: {...target, slug: target.slug},
    titles: rawViews.map(v => String(v.title))};
}
/** Install every view in a package or none: the store is
 * immutable, so a cap failure on view N leaves the installed
 * set untouched instead of half-attached. */
export function installAgentViews(
  store: AgentStore,
  entries: {view: ViewPackage; version: number}[],
  now: number, base?: AgentTotals,
): AgentStore {
  let next = store;
  for (const entry of entries)
    next = installAgentView(next, entry.view, entry.version,
      now, base);
  return next;
}

/* Pending augmentations: a package that arrives before its book
 * (shared file, deep link) is stored locally and attaches when
 * the book is imported/opened — the reverse decoupling. Raw
 * package text is kept (capped) and re-validated against the
 * book at attach time; nothing installs from storage unchecked. */
export interface PendingAugmentation {
  id: string;
  targetSlug: string;
  targetTitle?: string;
  titles: string[];
  text: string;
  source: string;
  queuedAt: number;
}
export function makePendingAugmentation(
  text: string, source: string, now: number,
): PendingAugmentation {
  const {target, titles} = augmentationPackageSummary(text);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return {
    id: `${target.slug}-${h.toString(36)}-${text.length}`,
    targetSlug: target.slug,
    ...(target.title ? {targetTitle: target.title} : {}),
    titles: titles.slice(0, MAX_AGENT_VIEWS),
    text, source: source.slice(0, 300), queuedAt: now,
  };
}
export function addPendingAugmentation(
  list: PendingAugmentation[], entry: PendingAugmentation,
): PendingAugmentation[] {
  const rest = list.filter(p => p.id !== entry.id);
  if (rest.length >= MAX_PENDING_AUGMENTATIONS)
    throw new Error(
      `Pending augmentations: limit reached ` +
      `(${MAX_PENDING_AUGMENTATIONS} waiting for their books)`);
  const chars = rest.reduce((n, p) => n + p.text.length, 0) +
    entry.text.length;
  if (chars > MAX_PENDING_AUGMENTATION_CHARS)
    throw new Error(
      'Pending augmentations: stored packages too large ' +
      `(cap ${MAX_PENDING_AUGMENTATION_CHARS} characters)`);
  return [...rest, entry];
}
export function guardPendingAugmentations(
  v: unknown,
): PendingAugmentation[] {
  if (!Array.isArray(v)) return [];
  const out: PendingAugmentation[] = [];
  let chars = 0;
  for (const entry of v.slice(0, MAX_PENDING_AUGMENTATIONS)) {
    if (!isRec(entry)) continue;
    try {
      // Re-derive from the stored text: a hand-edited store
      // cannot smuggle a different target than the package names.
      if (typeof entry.text !== 'string' ||
          entry.text.length > MAX_AGENT_VIEW_CHARS) continue;
      const made = makePendingAugmentation(entry.text,
        typeof entry.source === 'string' ? entry.source : 'stored',
        typeof entry.queuedAt === 'number' &&
          Number.isFinite(entry.queuedAt) ? entry.queuedAt : 0);
      if (out.some(p => p.id === made.id)) continue;
      chars += made.text.length;
      if (chars > MAX_PENDING_AUGMENTATION_CHARS) break;
      out.push(made);
    } catch { /* malformed stored package drops, rest keep */ }
  }
  return out;
}

/** Book-provided totals an agent install must fit alongside
 * (aggregate caps span book + agent views). Shared by the
 * reader panel and the shell's share-in attach lane. */
export function agentBookTotals(book: BookPackage): AgentTotals {
  const totals: AgentTotals = {
    entities: 0, augmentations: 0,
    settings: book.meta.settings?.length ?? 0,
    settingOptions: (book.meta.settings ?? []).reduce(
      (n, x) => n + (x.options?.length ?? 0), 0),
    entityNameChars: 0, textChars: 0};
  for (const v of book.views ?? []) {
    const t = agentViewTotals(v);
    totals.entities += t.entities;
    totals.augmentations += t.augmentations;
    totals.settings += t.settings;
    totals.settingOptions += t.settingOptions;
    totals.entityNameChars += t.entityNameChars;
    totals.textChars += t.textChars;
  }
  return totals;
}
