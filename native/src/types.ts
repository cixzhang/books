// Book packages are data, never hardcoded. A package = meta.json +
// passages/spans parsed from the book's EPUB (epub-src XHTML), same
// folder format as the web repo. Adding a book = dropping in a package
// (installed by URL/QR/catalog at runtime; none bundled).
import type {ViewerPackage} from './viewer';
export interface SettingDef {
  id: string; label: string;
  type: 'toggle' | 'slider' | 'segmented' | 'picker';
  default?: boolean | number | string;
  min?: number; max?: number; options?: string[];
}
export interface PluginDef { id: string; capabilities: string[]; params?: Record<string, unknown>;
  /** Reader sidebar rail button this plugin contributes (Apple Books-style
   * glass rail): icon + label + panel it opens. Book-declared, so plugin
   * surfaces are discoverable without long-press archaeology. */
  rail?: {icon: string; label: string; panel: string}; }
export interface BookMeta {
  slug: string; title: string; subtitle?: string; author?: string;
  kind: string; enhanced?: boolean; languagePair?: string[];
  theme?: string; demoText?: string; version?: number;
  /** sha256 over canonical meta (this field excluded) +
   * passages.json + views (scripts/package-hash.py, recomputed
   * on download in fetchPackage).
   * The update probe repairs an installed copy whose hash differs
   * even at equal version — build 16 shipped ruby segments into
   * sanguo without a version bump, so devices holding the old
   * same-version package never re-downloaded and ruby never
   * appeared. Publishers bump version AND refresh this hash. */
  contentHash?: string;
  /** Declared chapters in reading order; `passages` is the chapter's
   * passage count (starts are cumulative). `note` labels layer
   * coverage that applies to this chapter only (e.g. sanguo Ch. 1
   * pinyin + English) so contents never implies it book-wide. */
  chapters?: { id: string; title: string; passages: number; note?: string;
    /** Canonical reading order for bundle-as-update merges
     * (2027-01-01): chapters arriving out of order sort by
     * this, not by arrival. Absent = list position. */
    order?: number }[];
  /** Stable bundle-as-update identity (2027-01-01): a daily/
   * serial bundle declares bookId + slug in its manifest, so
   * each new chapter updates ONE library book instead of
   * minting a content-addressed copy per day. updateSequence
   * is monotonic per bookId; an older bundle never downgrades
   * title/cover/passages, but its missing chapters still land.
   * newChapterIds = chapters the last update added (Contents
   * shows "New"); cleared by a later update adding none. */
  bookId?: string; updateSequence?: number;
  newChapterIds?: string[];
  /** Series/manga stack identity (2027-01-01): volumes sharing
   * series.id render as ONE stacked library card, expanding to
   * volumes in order with per-volume progress. Distinct from
   * bookId (chapters of one book); a volume bundle declares
   * series in its manifest, EPUBs via calibre:series /
   * belongs-to-collection metadata. */
  series?: {id: string; title: string; volume?: string;
    order?: number};
  settings?: SettingDef[]; plugins?: PluginDef[];
  /** Declarative picture-book viewer declaration (build 15):
   * entry is views/viewer.json; fallback is always the standard
   * frame. Arbitrary HTML viewers need a WebView dep decision. */
  viewer?: {entry?: string; sdkVersion?: string; fallback?: string};
  note?: string; // package/importer note (description, coverage labels)
}
/** Per-character ruby segment (web RubyText model, gifted by
 * Jurmarcus Allen via Konata): base text + optional reading
 * rendered above it (pinyin / zhuyin / furigana). Segments must
 * concatenate to the passage zh or native falls back to flat py. */
export interface RubySegment { text: string; reading?: string | null;
  /** First segment of a word (HSK3 daily, 2026-12-30): tap-to-
   * reveal pinyin reveals the whole word's readings at once.
   * Absent = no word data; each segment reveals alone. */
  wordStart?: boolean; }
export interface Passage {
  id: string; zh?: string; py?: string; en?: string;
  /** Ruby layer over zh (build 16 native rendering). Travels in
   * the book package (passages or view augmentations), never
   * hardcoded; flat py kept for search/fallback. */
  segments?: RubySegment[];
  /** Illustration (build 14): data URI (EPUB import, capped) or
   * http(s) URL (package). Alt/caption text rides zh/en. */
  image?: string;
  /** Pagination-internal (never package data, never persisted —
   * package-guard constructs passages without it): for a
   * continuation chunk, each field's character offset in the
   * original passage, so phrase highlights tint by exact range
   * intersection instead of searching the chunk text. */
  offsets?: {zh?: number; py?: number; en?: number};
}
export interface Span { passageId: string; kind: string; text: string; detail: string; }
/** One entity-index entry (build 19 character lookup). `name` is
 * the primary surface form in the book's script; `aliases` are the
 * other surface forms marked inline (courtesy name, titles,
 * English name) — every alias tap opens this entity's sheet.
 * All fields past name/kind/detail are optional: Alice's plain
 * {name, kind, detail} entries stay valid unchanged. */
export interface EntityRelation { name: string; relation: string; }
export interface Entity {
  name: string; kind: string; detail: string;
  aliases?: string[];
  /** Display name in English when `name` is not (劉備 → Liu Bei). */
  englishName?: string;
  /** Reading of `name` (Liú Bèi). */
  pinyin?: string;
  /** Courtesy name 字 with reading (玄德 Xuándé). */
  courtesyName?: string;
  /** Allegiance badge (Shu 蜀 / Wei 魏 / Wu 吳 / Han court …). */
  faction?: string;
  /** Key relationships; `name` resolves against the index
   * (name or alias) so the sheet can jump to that character. */
  relations?: EntityRelation[];
  /** First passage containing name/alias, computed by the
   * package publisher; chapterLabel is its chapter title. */
  firstAppearance?: {passageId: string; chapterLabel?: string};
}
export interface ViewPackage {
  id: string; title: string; surface?: string; source?: string;
  capabilities?: string[]; settings?: SettingDef[];
  layout?: {columns?: {field: string; lang?: string; font?: string; size?: number; style?: string; opacity?: number}[]; mode?: string};
  augmentations?: ({passageId: string} & Partial<Passage>)[];
  entities?: Entity[];
  /** Stroke-order data (build 14): per character, SVG path
   * centerlines in a 100x100 box, in writing order. */
  strokes?: {char: string; paths: string[]}[];
}
export interface BookPackage {
  meta: BookMeta; passages: Passage[]; spans: Span[]; views?: ViewPackage[];
  source: string; // install URL (update checks go here)
  /** 'epub'/'pdf' = imported from a single file (URL/QR/OPDS/
   * Files share-in): no meta.json to poll, so update checks skip
   * it instead of re-downloading the whole book. Absent = folder
   * package. Augmentations attach per slug either way (build 20:
   * import and augmentation are decoupled). */
  sourceKind?: 'package' | 'epub' | 'pdf';
  coverUrl?: string;
  /** Transient: final URL the package meta/EPUB landed on
   * after redirects (download layer). Deep-link consent names
   * this host when a loopback link redirected within
   * loopback. Stripped before persistence (saveInstalled);
   * never loaded back. */
  finalUrl?: string;
  /** Unique token minted on every install/replace of this slug
   * (build 17 NO-GO): the update merge guard compares it, so a
   * probe started before a remove+reinstall of the same
   * version/hash/source cannot overwrite the fresh copy.
   * Absent on copies installed before the token existed. */
  installGeneration?: string;
  /** Guarded views/viewer.json (build 15); absent when the package
   * declares none or it failed validation (standard-frame fallback). */
  viewer?: ViewerPackage;
}
export type SettingsValues = Record<string, boolean | number | string>;
export function defaultSettings(meta: BookMeta): SettingsValues {
  const out: SettingsValues = {};
  for (const s of meta.settings ?? []) if (s.default !== undefined) out[s.id] = s.default;
  return out;
}
