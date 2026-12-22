// Book packages are data, never hardcoded. A package = meta.json +
// passages/spans parsed from the book's EPUB (epub-src XHTML), same
// folder format as the web repo. Adding a book = dropping in a package
// (bundled via scripts/sync-books.py, or installed by URL at runtime).
export interface SettingDef {
  id: string; label: string;
  type: 'toggle' | 'slider' | 'segmented' | 'picker';
  default?: boolean | number | string;
  min?: number; max?: number; options?: string[];
}
export interface PluginDef { id: string; capabilities: string[]; params?: Record<string, unknown>; }
export interface BookMeta {
  slug: string; title: string; subtitle?: string; author?: string;
  kind: string; enhanced?: boolean; languagePair?: string[];
  theme?: string; demoText?: string; version?: number;
  chapters?: { id: string; title: string; passages: number }[];
  settings?: SettingDef[]; plugins?: PluginDef[];
}
export interface Passage { id: string; zh?: string; py?: string; en?: string; }
export interface Span { passageId: string; kind: string; text: string; detail: string; }
export interface ViewPackage {
  id: string; title: string; surface?: string; source?: string;
  capabilities?: string[]; settings?: SettingDef[];
  layout?: {columns?: {field: string; lang?: string; font?: string; size?: number; style?: string; opacity?: number}[]; mode?: string};
  augmentations?: ({passageId: string} & Partial<Passage>)[];
}
export interface BookPackage {
  meta: BookMeta; passages: Passage[]; spans: Span[]; views?: ViewPackage[];
  source: string; // 'bundled' or the install URL (update checks go here)
  coverUrl?: string;
}
export type SettingsValues = Record<string, boolean | number | string>;
export function defaultSettings(meta: BookMeta): SettingsValues {
  const out: SettingsValues = {};
  for (const s of meta.settings ?? []) if (s.default !== undefined) out[s.id] = s.default;
  return out;
}
