// Shape guards for untrusted package/catalog JSON (build 12
// NO-GO round 5). library.json, meta.json, passages.json, and
// views/*.json are fetched from catalogs/packages the user points
// at, so every value read out of them is checked before use —
// the same rule OPDS 2.0 got in round 4, applied to the package
// formats that still cast `any` and dereferenced. Null/non-object
// roots and structurally wrong core fields fail with a named
// error; malformed optional fields and entries are dropped or
// defaulted so valid content still installs; counts and text
// sizes are capped (package passages get the same bounds EPUB
// import already had — the folder-package path bypassed them).
// Pure module: validate.py compiles and fixture-checks it.
import {MAX_PASSAGES, MAX_PASSAGE_CHARS} from './epub';
import {MAX_CATALOG_ENTRIES} from './download';
import type {
  BookMeta, Entity, Passage, PluginDef, RubySegment, SettingDef, Span,
  ViewPackage,
} from './types';

export const MAX_PACKAGE_PASSAGES = MAX_PASSAGES;
export const MAX_PACKAGE_PASSAGE_CHARS = MAX_PASSAGE_CHARS;
// One passage field: EPUB import splits blocks at 1500 chars and
// the longest real package field is 1277; 20000 is generous while
// keeping pagination/segment rendering per passage bounded. Past
// it the package is rejected by name, never truncated (content
// is never cut off silently).
export const MAX_PASSAGE_FIELD_CHARS = 20000;
export const MAX_PACKAGE_SPANS = 100000;
export const MAX_VIEW_ENTITIES = 50000;
export const MAX_VIEW_AUGMENTATIONS = MAX_PASSAGES;
// Aggregate caps across ALL view files + meta (NO-GO round 7):
// per-view caps alone allowed 64 views x 50k entities = 3.2M
// entities / 4096 settings in a legal package, hanging reader
// mount, dictionary build, and the settings sheet. Totals are
// what the reader actually renders/scans, so totals are capped.
export const MAX_TOTAL_ENTITIES = 50000;
export const MAX_TOTAL_AUGMENTATIONS = MAX_PASSAGES;
export const MAX_TOTAL_SETTINGS = 128;
export const MAX_TOTAL_SETTING_OPTIONS = 512;
export const MAX_TOTAL_ENTITY_NAME_CHARS = 500000;
export const MAX_ENTITY_NAME_CHARS = 200;
// Character-lookup fields (build 19): aliases are inline-mark
// patterns, so their characters count toward the same aggregate
// entity-name cap that bounds the mark automaton; relations and
// display fields count toward view text. Per-entity list caps
// keep one entry from minting thousands of marks/buttons.
export const MAX_ENTITY_ALIASES = 16;
export const MAX_ENTITY_RELATIONS = 16;
export const MAX_META_CHAPTERS = 10000;
const MAX_SETTINGS = 64;
const MAX_PLUGINS = 64;

type JsonRecord = Record<string, unknown>;
function isRecord(v: unknown): v is JsonRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
// A markable surface form must contain a letter or digit:
// whitespace/punctuation-only aliases ("  ", "，。", "·") would
// underline every sentence break in the book (validator NO-GO
// build 19).
const MARKABLE = /[\p{L}\p{N}]/u;
function stringOf(v: unknown, max: number): string | undefined {
  return typeof v === 'string' && v ? v.slice(0, max) : undefined;
}
function stringList(v: unknown, maxItems: number, maxLen: number):
    string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === 'string')
    .slice(0, maxItems).map(x => x.slice(0, maxLen));
  return out.length ? out : undefined;
}
function finiteOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Untrusted values quoted in error messages are truncated and
 * stripped of control characters (build-15 validator NO-GO): a
 * pasted bundle/view must not mint a megabyte-long or
 * newline-forged notice through an id/slug/format field. */
export function shortUntrusted(v: unknown, max = 60): string {
  const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** http/https only: catalog/package URLs a feed hands us must
 * never become javascript:/file:/data: fetches or image sources. */
export function httpUrlOf(v: unknown, base?: string): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  try {
    const u = new URL(v.trim(), base);
    return u.protocol === 'http:' || u.protocol === 'https:'
      ? u.toString() : undefined;
  } catch { return undefined; }
}

function guardSettings(v: unknown): SettingDef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: SettingDef[] = [];
  for (const raw of v.slice(0, MAX_SETTINGS)) {
    if (!isRecord(raw)) continue;
    const id = stringOf(raw.id, 100);
    const label = stringOf(raw.label, 200);
    const type = raw.type;
    if (!id || !label ||
        (type !== 'toggle' && type !== 'slider' &&
         type !== 'segmented' && type !== 'picker')) continue;
    const options = stringList(raw.options, 64, 200);
    // Defaults/ranges are type-checked per control kind: a slider
    // with min > max or a 1e308 default, a segmented default
    // outside its options, or a non-boolean toggle default is
    // dropped/defaulted, never handed to the control.
    let min = finiteOf(raw.min);
    let max = finiteOf(raw.max);
    if (min !== undefined) min = Math.max(-10000, Math.min(10000, min));
    if (max !== undefined) max = Math.max(-10000, Math.min(10000, max));
    if (min !== undefined && max !== undefined && min >= max) {
      min = undefined; max = undefined;
    }
    let def: boolean | number | string | undefined;
    if (type === 'toggle' && typeof raw.default === 'boolean')
      def = raw.default;
    else if (type === 'slider' && finiteOf(raw.default) !== undefined)
      def = Math.max(min ?? -10000,
        Math.min(max ?? 10000, finiteOf(raw.default)!));
    else if ((type === 'segmented' || type === 'picker') &&
        typeof raw.default === 'string' &&
        (!options || options.includes(raw.default)))
      def = raw.default.slice(0, 500);
    out.push({id, label, type,
      ...(def !== undefined ? {default: def} : {}),
      ...(min !== undefined ? {min} : {}),
      ...(max !== undefined ? {max} : {}),
      ...(options ? {options} : {})});
  }
  return out.length ? out : undefined;
}

function guardPlugins(v: unknown): PluginDef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PluginDef[] = [];
  for (const raw of v.slice(0, MAX_PLUGINS)) {
    if (!isRecord(raw)) continue;
    const id = stringOf(raw.id, 100);
    if (!id) continue;
    const rail = isRecord(raw.rail) ? raw.rail : null;
    const icon = rail && stringOf(rail.icon, 100);
    const label = rail && stringOf(rail.label, 100);
    const panel = rail && stringOf(rail.panel, 100);
    // Rail buttons open reader panels by name and render an
    // Astryx icon by name: both are allowlisted shapes, so a
    // package cannot mint a button to a nonexistent panel/icon.
    const PANELS = new Set(['settings', 'menu', 'practice', 'notes',
      'entities', 'contents', 'search', 'bookmarks', 'highlights',
      'dictionary', 'stats', 'phrase', 'agent']);
    const railOk = icon && label && panel && PANELS.has(panel) &&
      /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(icon);
    out.push({id,
      capabilities: stringList(raw.capabilities, 64, 100) ?? [],
      // params is arbitrary plugin JSON the reader never reads;
      // dropping it keeps untrusted nesting out of storage.
      ...(railOk ? {rail: {icon: icon!, label: label!, panel: panel!}} : {})});
  }
  return out.length ? out : undefined;
}

/** meta.json: slug/title are the identity core (named error when
 * missing or non-string, as before); everything else is dropped
 * or defaulted when malformed instead of crashing the reader. */
export function guardMeta(raw: unknown): BookMeta {
  // Meta alone must respect aggregate caps (NO-GO round 9):
  // 64 settings x 64 options passed when no views existed.
  const metaSettings = isRecord(raw)
    ? guardSettings(raw.settings) : undefined;
  if (metaSettings &&
      settingOptionCount(metaSettings) > MAX_TOTAL_SETTING_OPTIONS)
    throw new Error(
      `meta.json: too many setting options ` +
      `(cap ${MAX_TOTAL_SETTING_OPTIONS})`);
  if (!isRecord(raw) ||
      typeof raw.slug !== 'string' || !raw.slug ||
      raw.slug.length > 200 || /[/\\\u0000-\u001f]/.test(raw.slug) ||
      typeof raw.title !== 'string' || !raw.title)
    throw new Error('Invalid meta.json: slug/title required');
  let chapters: BookMeta['chapters'];
  if (Array.isArray(raw.chapters)) {
    if (raw.chapters.length > MAX_META_CHAPTERS)
      throw new Error(
        `meta.json: too many chapters (cap ${MAX_META_CHAPTERS})`);
    chapters = [];
    for (const c of raw.chapters) {
      if (!isRecord(c)) continue;
      const passages = finiteOf(c.passages);
      if (passages === undefined || passages < 0) continue;
      chapters.push({
        id: stringOf(c.id, 200) ?? `ch${chapters.length + 1}`,
        title: stringOf(c.title, 300) ??
          `Chapter ${chapters.length + 1}`,
        passages: Math.floor(passages),
        ...(stringOf(c.note, 300) ? {note: stringOf(c.note, 300)} : {}),
        ...(finiteOf(c.order) !== undefined
          ? {order: finiteOf(c.order)} : {}),
      });
    }
    if (!chapters.length) chapters = undefined;
  }
  return {
    slug: raw.slug,
    title: raw.title.slice(0, 300),
    ...(stringOf(raw.subtitle, 200)
      ? {subtitle: stringOf(raw.subtitle, 200)} : {}),
    ...(stringOf(raw.author, 200)
      ? {author: stringOf(raw.author, 200)} : {}),
    kind: stringOf(raw.kind, 100) ?? 'package',
    ...(typeof raw.enhanced === 'boolean'
      ? {enhanced: raw.enhanced} : {}),
    ...(stringList(raw.languagePair, 8, 35)
      ? {languagePair: stringList(raw.languagePair, 8, 35)} : {}),
    ...(stringOf(raw.theme, 64) ? {theme: stringOf(raw.theme, 64)} : {}),
    ...(stringOf(raw.demoText, 500)
      ? {demoText: stringOf(raw.demoText, 500)} : {}),
    ...(finiteOf(raw.version) !== undefined
      ? {version: finiteOf(raw.version)} : {}),
    // contentHash is a sha256 hex digest or it is not a hash:
    // a malformed value drops (probe treats the package as
    // unhashed) instead of driving repair downloads.
    ...(typeof raw.contentHash === 'string' &&
        /^[0-9a-f]{64}$/.test(raw.contentHash)
      ? {contentHash: raw.contentHash} : {}),
    ...(chapters ? {chapters} : {}),
    ...(metaSettings ? {settings: metaSettings} : {}),
    ...(isRecord(raw.viewer) ? {viewer: {
      ...(stringOf(raw.viewer.entry, 200)
        ? {entry: stringOf(raw.viewer.entry, 200)} : {}),
      ...(stringOf(raw.viewer.sdkVersion, 20)
        ? {sdkVersion: stringOf(raw.viewer.sdkVersion, 20)} : {}),
      fallback: 'standard',
    }} : {}),
    ...(guardPlugins(raw.plugins)
      ? {plugins: guardPlugins(raw.plugins)} : {}),
    ...(stringOf(raw.note, 2000) ? {note: stringOf(raw.note, 2000)} : {}),
    ...(stringOf(raw.bookId, 200) &&
        !/[/\\\u0000-\u001f]/.test(stringOf(raw.bookId, 200)!)
      ? {bookId: stringOf(raw.bookId, 200)} : {}),
    ...(finiteOf(raw.updateSequence) !== undefined &&
        finiteOf(raw.updateSequence)! >= 0
      ? {updateSequence: Math.floor(finiteOf(raw.updateSequence)!)}
      : {}),
    ...(isRecord(raw.series) &&
        stringOf(raw.series.id, 200) &&
        !/[/\\\u0000-\u001f]/.test(stringOf(raw.series.id, 200)!) &&
        stringOf(raw.series.title, 300)
      ? {series: {id: stringOf(raw.series.id, 200)!,
          title: stringOf(raw.series.title, 300)!,
          ...(stringOf(raw.series.volume, 100)
            ? {volume: stringOf(raw.series.volume, 100)} : {}),
          ...(finiteOf(raw.series.order) !== undefined
            ? {order: finiteOf(raw.series.order)} : {})}}
      : {}),
    ...(Array.isArray(raw.newChapterIds)
      ? {newChapterIds: raw.newChapterIds
          .filter((x): x is string => typeof x === 'string' &&
            !!x && x.length <= 200 &&
            !/[\u0000-\u001f]/.test(x)).slice(0, 512)}
      : {}),
  };
}

function passageField(v: unknown, label: string): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  if (v.length > MAX_PASSAGE_FIELD_CHARS)
    throw new Error(
      `${label}: passage field too large ` +
      `(cap ${MAX_PASSAGE_FIELD_CHARS} characters)`);
  return v;
}

/** Ruby segments (build 16): [{text, reading?}] over zh. Shape-
 * guarded and capped like passage fields; a malformed segment
 * list drops the ruby layer (flat py still renders), never the
 * book. Counts toward the caller's text caps via the returned
 * char total. Alignment (concat === zh) is checked at merge
 * time in the reader (ruby.ts validRubySegments), since an
 * augmentation's zh may come from the base passage. */
export const MAX_RUBY_SEGMENTS = MAX_PASSAGE_FIELD_CHARS;
export const MAX_RUBY_READING_CHARS = 10;
export function guardRubySegments(v: unknown):
    {segments: RubySegment[]; chars: number} | undefined {
  if (!Array.isArray(v) || !v.length ||
      v.length > MAX_RUBY_SEGMENTS) return undefined;
  const segments: RubySegment[] = [];
  let chars = 0;
  for (const entry of v) {
    if (!isRecord(entry) || typeof entry.text !== 'string' ||
        !entry.text || entry.text.length > 4 ||
        /[\u0000-\u001f\u007f]/.test(entry.text)) return undefined;
    let reading: string | undefined;
    if (entry.reading !== undefined && entry.reading !== null) {
      if (typeof entry.reading !== 'string' ||
          entry.reading.length > MAX_RUBY_READING_CHARS ||
          /[\u0000-\u001f\u007f]/.test(entry.reading))
        return undefined;
      reading = entry.reading || undefined;
    }
    chars += entry.text.length + (reading?.length ?? 0);
    if (chars > MAX_PASSAGE_FIELD_CHARS * 2) return undefined;
    segments.push({text: entry.text,
      ...(reading ? {reading} : {}),
      ...(entry.wordStart === true ? {wordStart: true} : {})});
  }
  return segments.some(x => x.reading)
    ? {segments, chars} : undefined;
}

/** passages.json: root/passages/spans structure is a named error
 * when wrong; malformed entries are dropped (valid passages
 * still install), duplicate passage ids keep the first, and the
 * EPUB import caps apply — count, total characters, and a
 * per-field bound — counted before storing. */
export function guardPassages(raw: unknown):
    {passages: Passage[]; spans: Span[]} {
  if (!isRecord(raw) || !Array.isArray(raw.passages))
    throw new Error(
      'passages.json: malformed package passages ' +
      '(expected an object with a passages list)');
  if (raw.passages.length > MAX_PACKAGE_PASSAGES)
    throw new Error(
      `passages.json: too many passages (cap ${MAX_PACKAGE_PASSAGES})`);
  if (raw.spans !== undefined && !Array.isArray(raw.spans))
    throw new Error(
      'passages.json: malformed package spans (expected a list)');
  const rawSpans = Array.isArray(raw.spans) ? raw.spans : [];
  if (rawSpans.length > MAX_PACKAGE_SPANS)
    throw new Error(
      `passages.json: too many spans (cap ${MAX_PACKAGE_SPANS})`);
  const passages: Passage[] = [];
  const seenIds = new Set<string>();
  let totalChars = 0;
  for (const entry of raw.passages) {
    if (!isRecord(entry)) continue;
    const id = stringOf(entry.id, 500);
    if (!id || seenIds.has(id)) continue;
    const zh = passageField(entry.zh, 'passages.json');
    const py = passageField(entry.py, 'passages.json');
    const en = passageField(entry.en, 'passages.json');
    const ruby = guardRubySegments(entry.segments);
    // Illustration (build 14): data URI capped like covers, or
    // http(s); anything else drops the image, keeps the text.
    const image = typeof entry.image === 'string' &&
      ((entry.image.startsWith('data:image/') &&
        entry.image.length <= 2_100_000) ||
       httpUrlOf(entry.image))
      ? entry.image : undefined;
    if (!zh && !py && !en && !image) continue;
    totalChars += (zh?.length ?? 0) + (py?.length ?? 0) +
      (en?.length ?? 0) + (image?.length ?? 0) + (ruby?.chars ?? 0);
    if (totalChars > MAX_PACKAGE_PASSAGE_CHARS)
      throw new Error(
        `passages.json: book text too large ` +
        `(cap ${MAX_PACKAGE_PASSAGE_CHARS} passage characters)`);
    seenIds.add(id);
    passages.push({id,
      ...(zh ? {zh} : {}), ...(py ? {py} : {}), ...(en ? {en} : {}),
      ...(ruby ? {segments: ruby.segments} : {}),
      ...(image ? {image} : {})});
  }
  const spans: Span[] = [];
  let spanChars = 0;
  for (const entry of rawSpans) {
    if (!isRecord(entry)) continue;
    const passageId = stringOf(entry.passageId, 500);
    const text = typeof entry.text === 'string' ? entry.text : '';
    const detail = typeof entry.detail === 'string' ? entry.detail : '';
    if (!passageId || !text) continue;
    if (text.length > 2000 || detail.length > MAX_PASSAGE_FIELD_CHARS)
      throw new Error(
        `passages.json: span text too large ` +
        `(cap 2000/${MAX_PASSAGE_FIELD_CHARS} characters)`);
    spanChars += text.length + detail.length;
    if (spanChars > MAX_PACKAGE_PASSAGE_CHARS)
      throw new Error(
        `passages.json: span text too large in total ` +
        `(cap ${MAX_PACKAGE_PASSAGE_CHARS} characters)`);
    spans.push({passageId,
      kind: stringOf(entry.kind, 100) ?? 'span', text, detail});
  }
  return {passages, spans};
}

/** views/index.json: the file list itself; names are validated
 * by the caller (no '..', no absolute paths) as before. */
export function guardViewsIndex(raw: unknown): unknown[] {
  if (!isRecord(raw) || !Array.isArray(raw.views))
    throw new Error(
      'views/index.json: malformed view index ' +
      '(expected an object with a views list)');
  return raw.views;
}

/** One views/*.json plugin package. id/title are core (named
 * error); augmentations/entities/settings/layout entries are
 * dropped when malformed, counts and text sizes capped.
 * `textChars` lets the caller bound view text in aggregate
 * across all view files, not just per file. */
export function guardView(raw: unknown, label: string):
    {view: ViewPackage; textChars: number; entities: number;
     augmentations: number; settings: number; settingOptions: number;
     entityNameChars: number} {
  if (!isRecord(raw) ||
      typeof raw.id !== 'string' || !raw.id ||
      typeof raw.title !== 'string' || !raw.title)
    throw new Error(`${label}: malformed view (id/title required)`);
  let textChars = 0;
  let augmentations: ViewPackage['augmentations'];
  if (raw.augmentations !== undefined) {
    if (!Array.isArray(raw.augmentations))
      throw new Error(`${label}: malformed view augmentations`);
    if (raw.augmentations.length > MAX_VIEW_AUGMENTATIONS)
      throw new Error(
        `${label}: too many augmentations ` +
        `(cap ${MAX_VIEW_AUGMENTATIONS})`);
    augmentations = [];
    for (const entry of raw.augmentations) {
      if (!isRecord(entry)) continue;
      const passageId = stringOf(entry.passageId, 500);
      if (!passageId) continue;
      const zh = passageField(entry.zh, label);
      const py = passageField(entry.py, label);
      const en = passageField(entry.en, label);
      const ruby = guardRubySegments(entry.segments);
      if (!zh && !py && !en && !ruby) continue;
      textChars += (zh?.length ?? 0) + (py?.length ?? 0) +
        (en?.length ?? 0) + (ruby?.chars ?? 0);
      if (textChars > MAX_PACKAGE_PASSAGE_CHARS)
        throw new Error(
          `${label}: view text too large ` +
          `(cap ${MAX_PACKAGE_PASSAGE_CHARS} characters)`);
      augmentations.push({passageId,
        ...(zh ? {zh} : {}), ...(py ? {py} : {}),
        ...(en ? {en} : {}),
        ...(ruby ? {segments: ruby.segments} : {})});
    }
    if (!augmentations.length) augmentations = undefined;
  }
  let entities: ViewPackage['entities'];
  if (raw.entities !== undefined) {
    if (!Array.isArray(raw.entities))
      throw new Error(`${label}: malformed view entities`);
    if (raw.entities.length > MAX_VIEW_ENTITIES)
      throw new Error(
        `${label}: too many entities (cap ${MAX_VIEW_ENTITIES})`);
    entities = [];
    for (const entry of raw.entities) {
      if (!isRecord(entry)) continue;
      const name = typeof entry.name === 'string'
        ? entry.name.trim() : '';
      const detail = typeof entry.detail === 'string'
        ? entry.detail : '';
      if (!name || !MARKABLE.test(name)) continue;
      if (name.length > MAX_ENTITY_NAME_CHARS || detail.length > MAX_PASSAGE_FIELD_CHARS)
        throw new Error(
          `${label}: entity text too large ` +
          `(cap ${MAX_ENTITY_NAME_CHARS}/${MAX_PASSAGE_FIELD_CHARS} characters)`);
      // Character-lookup fields (build 19), all optional so plain
      // {name, kind, detail} entries (Alice) pass unchanged.
      // Malformed optional entries drop (package rule); an
      // oversize alias/relation name throws like an oversize
      // entity name, since both become mark patterns / buttons.
      let aliases: string[] | undefined;
      if (Array.isArray(entry.aliases)) {
        if (entry.aliases.length > MAX_ENTITY_ALIASES)
          throw new Error(
            `${label}: too many entity aliases ` +
            `(cap ${MAX_ENTITY_ALIASES})`);
        const seenAlias = new Set<string>();
        aliases = [];
        for (const rawAlias of entry.aliases) {
          if (typeof rawAlias !== 'string') continue;
          if (rawAlias.length > MAX_ENTITY_NAME_CHARS)
            throw new Error(
              `${label}: entity alias too large ` +
              `(cap ${MAX_ENTITY_NAME_CHARS} characters)`);
          const a = rawAlias.trim();
          if (!a || a === name || seenAlias.has(a) ||
              !MARKABLE.test(a)) continue;
          seenAlias.add(a); aliases.push(a);
        }
        if (!aliases.length) aliases = undefined;
      }
      let relations: Entity['relations'];
      if (Array.isArray(entry.relations)) {
        if (entry.relations.length > MAX_ENTITY_RELATIONS)
          throw new Error(
            `${label}: too many entity relations ` +
            `(cap ${MAX_ENTITY_RELATIONS})`);
        relations = [];
        const seenRelation = new Set<string>();
        for (const r of entry.relations) {
          // A bare string is a relation with no label.
          const relName = (typeof r === 'string' ? r
            : isRecord(r) && typeof r.name === 'string'
              ? r.name : '').trim();
          const relLabel = (isRecord(r) &&
            typeof r.relation === 'string'
              ? r.relation : '').trim();
          if (!relName) continue;
          if (relName.length > MAX_ENTITY_NAME_CHARS ||
              relLabel.length > 200)
            throw new Error(
              `${label}: entity relation too large ` +
              `(cap ${MAX_ENTITY_NAME_CHARS}/200 characters)`);
          // Duplicate and self relations drop (validator NO-GO
          // build 19). A relation naming nobody in THIS view
          // stays: it may resolve against another view's or an
          // agent view's entities at render, and unresolved it
          // renders as a plain badge by design.
          if (relName === name ||
              (aliases ?? []).includes(relName) ||
              seenRelation.has(relName)) continue;
          seenRelation.add(relName);
          relations.push({name: relName, relation: relLabel});
        }
        if (!relations.length) relations = undefined;
      }
      let firstAppearance: Entity['firstAppearance'];
      if (isRecord(entry.firstAppearance)) {
        // Never truncate a passageId into a different (wrong)
        // id: oversize drops the whole firstAppearance. An
        // oversize chapterLabel drops only the label.
        const rawId = entry.firstAppearance.passageId;
        const passageId = typeof rawId === 'string'
          ? rawId.trim() : '';
        const rawLabel = entry.firstAppearance.chapterLabel;
        const chapterLabel = typeof rawLabel === 'string'
          ? rawLabel.trim() : '';
        if (passageId && passageId.length <= 500)
          firstAppearance = {passageId,
            ...(chapterLabel && chapterLabel.length <= 300
              ? {chapterLabel} : {})};
      }
      const englishName = stringOf(entry.englishName, 200);
      const pinyin = stringOf(entry.pinyin, 200);
      const courtesyName = stringOf(entry.courtesyName, 200);
      const faction = stringOf(entry.faction, 100);
      textChars += name.length + detail.length +
        (aliases ?? []).reduce((n, a) => n + a.length, 0) +
        (relations ?? []).reduce(
          (n, r) => n + r.name.length + r.relation.length, 0) +
        (englishName?.length ?? 0) + (pinyin?.length ?? 0) +
        (courtesyName?.length ?? 0) + (faction?.length ?? 0) +
        (firstAppearance?.passageId.length ?? 0) +
        (firstAppearance?.chapterLabel?.length ?? 0);
      if (textChars > MAX_PACKAGE_PASSAGE_CHARS)
        throw new Error(
          `${label}: view text too large ` +
          `(cap ${MAX_PACKAGE_PASSAGE_CHARS} characters)`);
      entities.push({name,
        kind: stringOf(entry.kind, 100) ?? 'entity', detail,
        ...(aliases ? {aliases} : {}),
        ...(englishName ? {englishName} : {}),
        ...(pinyin ? {pinyin} : {}),
        ...(courtesyName ? {courtesyName} : {}),
        ...(faction ? {faction} : {}),
        ...(relations ? {relations} : {}),
        ...(firstAppearance ? {firstAppearance} : {})});
    }
    if (!entities.length) entities = undefined;
  }
  let layout: ViewPackage['layout'];
  if (isRecord(raw.layout)) {
    const columns = Array.isArray(raw.layout.columns)
      ? raw.layout.columns.slice(0, 8).flatMap(c => {
          if (!isRecord(c)) return [];
          const field = stringOf(c.field, 100);
          if (!field) return [];
          return [{field,
            ...(stringOf(c.lang, 35) ? {lang: stringOf(c.lang, 35)} : {}),
            ...(stringOf(c.font, 100)
              ? {font: stringOf(c.font, 100)} : {}),
            ...(finiteOf(c.size) !== undefined
              ? {size: finiteOf(c.size)} : {}),
            ...(stringOf(c.style, 100)
              ? {style: stringOf(c.style, 100)} : {}),
            ...(finiteOf(c.opacity) !== undefined
              ? {opacity: finiteOf(c.opacity)} : {})}];
        })
      : undefined;
    layout = {...(columns?.length ? {columns} : {}),
      ...(stringOf(raw.layout.mode, 100)
        ? {mode: stringOf(raw.layout.mode, 100)} : {})};
    if (!layout.columns && !layout.mode) layout = undefined;
  }
  // Stroke-order data (build 14): capped chars/paths/path size;
  // paths are SVG centerline data in a 100x100 box.
  let strokes: ViewPackage['strokes'];
  if (Array.isArray(raw.strokes)) {
    strokes = [];
    for (const entry of raw.strokes.slice(0, 4096)) {
      if (!isRecord(entry)) continue;
      const char = typeof entry.char === 'string'
        ? [...entry.char][0] : undefined;
      if (!char || !Array.isArray(entry.paths)) continue;
      const paths = entry.paths.slice(0, 64)
        .filter((x): x is string => typeof x === 'string' &&
          x.length <= 4000 && /^[MLCQSTAZmlcqstaz0-9.,\s-]+$/.test(x));
      if (!paths.length) continue;
      textChars += paths.reduce((n, x) => n + x.length, 0);
      if (textChars > MAX_PACKAGE_PASSAGE_CHARS)
        throw new Error(
          `${label}: view text too large ` +
          `(cap ${MAX_PACKAGE_PASSAGE_CHARS} characters)`);
      strokes.push({char, paths});
    }
    if (!strokes.length) strokes = undefined;
  }
  const settings = guardSettings(raw.settings);
  return {textChars,
    entities: entities?.length ?? 0,
    augmentations: augmentations?.length ?? 0,
    settings: settings?.length ?? 0,
    settingOptions: (settings ?? []).reduce(
      (n, x) => n + (x.options?.length ?? 0), 0),
    // Aliases are mark patterns too: they count toward the
    // aggregate name-char cap bounding the automaton.
    entityNameChars: (entities ?? []).reduce(
      (n, e) => n + e.name.length +
        (e.aliases ?? []).reduce((m, a) => m + a.length, 0), 0),
    view: {
    id: raw.id.slice(0, 200),
    title: raw.title.slice(0, 300),
    ...(stringOf(raw.surface, 100)
      ? {surface: stringOf(raw.surface, 100)} : {}),
    ...(stringOf(raw.source, 100)
      ? {source: stringOf(raw.source, 100)} : {}),
    ...(stringList(raw.capabilities, 64, 100)
      ? {capabilities: stringList(raw.capabilities, 64, 100)} : {}),
    ...(settings ? {settings} : {}),
    ...(layout ? {layout} : {}),
    ...(augmentations ? {augmentations} : {}),
    ...(entities ? {entities} : {}),
    ...(strokes ? {strokes} : {}),
  }};
}

export function settingOptionCount(
  settings: SettingDef[] | undefined,
): number {
  return (settings ?? []).reduce(
    (n, x) => n + (x.options?.length ?? 0), 0);
}
export type LibraryEntry =
  | {kind: 'slug'; slug: string}
  | {kind: 'entry'; slug: string; title: string;
     subtitle?: string; url: string};

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** library.json catalog: root/books structure and the per-page
 * entry cap are named errors; malformed entries are dropped,
 * slugs must be path-safe (a slug becomes a URL path segment),
 * and entry URLs resolve against the catalog and must be
 * http/https — a catalog never hands the installer a
 * javascript:/file: URL. */
export function guardLibrary(raw: unknown, catalogUrl: string):
    LibraryEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.books))
    throw new Error(
      'catalog: malformed library.json ' +
      '(expected an object with a books list)');
  if (raw.books.length > MAX_CATALOG_ENTRIES)
    throw new Error(
      `catalog: too many entries (${raw.books.length}, ` +
      `cap ${MAX_CATALOG_ENTRIES})`);
  const base = catalogUrl.replace(/[^/]+$/, '');
  const out: LibraryEntry[] = [];
  for (const entry of raw.books) {
    if (typeof entry === 'string') {
      if (SLUG.test(entry) && !entry.includes('..'))
        out.push({kind: 'slug', slug: entry});
      continue;
    }
    if (!isRecord(entry)) continue;
    const slug = typeof entry.slug === 'string' ? entry.slug : '';
    if (!SLUG.test(slug) || slug.includes('..')) continue;
    const url = entry.url === undefined
      ? httpUrlOf(`${base}${slug}/`)
      : httpUrlOf(entry.url, base);
    if (!url) continue;
    out.push({kind: 'entry', slug,
      title: stringOf(entry.title, 300) ?? slug,
      ...(stringOf(entry.subtitle, 200)
        ? {subtitle: stringOf(entry.subtitle, 200)} : {}),
      url});
  }
  return out;
}
