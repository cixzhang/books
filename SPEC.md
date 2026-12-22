# Threadbound Books — native app spec (v0.1, 2026-12-21)

## Summary
A native iOS book app (Astryx React Native + Expo, TestFlight) mirroring Apple Books'
surface: library grid, reader, and widgets. It renders two book kinds — webview
books (our bilingual readers) and EPUBs (native renderer) — from the same
folder-per-book library as the web PWA. No server; progress and settings on-device.

## Screens
1. **Library** — cover grid (2–3 cols folded, more unfolded), sort by recent/title,
   search, collections. Each tile: cover, title, progress bar, kind badge (Web/EPUB).
2. **Book detail** — cover, metadata, chapters/TOC, progress, "Continue" button.
3. **Reader (webview)** — WKWebView hosting the book's reader page; native chrome:
   back, TOC, settings, bookmark. Auto-bookmark via scroll position bridge.
4. **Reader (EPUB)** — native paginated/scroll renderer; chapter nav, progress %,
   tap zones, highlights/bookmarks (later).
5. **Settings** — see Theming and Reader settings below.
6. **Stats** — today/this week minutes, streak, goal ring (feeds widgets).

## Widgets (WidgetKit, parity with Apple Books)
- **Continue Reading** (small/medium): current cover + title + progress; tap opens reader at place.
- **Reading Goal** (small): ring with today's minutes vs goal.
- **Today's Passage** (medium): a line from current book (Chinese · pinyin · English).
- **Lock Screen** (accessory circular/rectangular): goal ring; current book + %.
- **StandBy**: continue-reading cover, large type.
Data via App Group shared store (progress, goal, current passage) written by the app.

## Theming via Astryx (Cindy's requirement)
- Settings → Theme picker listing Astryx themes: Neutral, Wada Garden,
  Cindy Matcha, Cindy Midnight (+ future themes added as defineTheme files).
- Theme applies app-wide AND inside the reader: webview books receive the theme
  tokens (CSS variables injected / theme slug passed to the page); EPUB renderer
  maps Astryx tokens to page background, text, accent, highlight colors.
- Custom theme editor (later): pick brand color → derive muted status colors
  (the Dec 21 rule: status colors muted toward brand), preview live, save as
  a named theme. Export/import theme JSON.
- Typography settings ride on theme: serif choices for Chinese (Songti/Noto Serif SC)
  and Latin, size/leading sliders, measure cap.

## Reader settings
**Font & text**
- Chinese font: Songti / Noto Serif SC / PingFang; Latin font: serif / sans / dyslexia-friendly
- Font size slider (per script: Chinese and Latin scale independently)
- Line height, letter spacing, paragraph spacing sliders
- Text alignment (left/justify), measure (column width) cap
- Bold text toggle; pinyin size relative to Chinese
**Layout**
- Column mode: side-by-side (zh+py | en) / stacked / Chinese-only / English-only
- Pinyin on/off, English on/off (quick toggles in reader toolbar too)
- Page mode: scroll vs paginated (EPUB); page-turn animation (curl/slide/none)
- Margins slider; safe-area padding
**Appearance**
- Astryx theme picker (see Theming); light/dark follow system or forced
- Brightness slider (reader-only, like Apple Books)
- Highlight color for current passage/bookmark
**Behavior**
- Auto-bookmark on scroll (on/off); reopen at place
- Tap zones / swipe to turn page; keep screen awake while reading
- Reading goal minutes/day; daily reminder time (optional)
Settings persist per-device; font/layout can override per book.
**Settings are book-configurable:** the reader exposes a settings *schema*
(control types: toggle, slider, segmented, picker) and each book/plugin
declares its own settings in meta.json — e.g. Three Kingdoms declares
pinyin/English toggles and column mode; a plain English novel declares none
of those and instead maybe chapter illustrations on/off. The Settings screen
renders core settings (theme, font, brightness) plus whatever the current
book declares; book settings persist per book. No Chinese-specific controls
are hardcoded in the reader.
**Settings preview:** visual settings (font, size, leading, theme, column mode)
preview live on demo text — each book defines its demo passage in meta.json
(e.g. Three Kingdoms: 话说天下大势… with pinyin/English), falling back to the
current passage, then a default. The preview sits pinned above the controls
in Settings so changes are visible while adjusting.

## Data model
- **EPUB is the canonical book format, even on the web.** A book folder holds
  `slug/{book.epub, cover.jpg, meta.json}`; the web reader is generated from the
  EPUB (spine → chapters, XHTML → passages), so web and native render the same
  source. Our bilingual books are authored as EPUB first (zh/py/en line groups
  as structured XHTML), then rendered to web + native.
- Chapters/TOC come from the EPUB nav document; progress is
  {spineIndex, passageId, percent} — passage IDs are XHTML element ids, stable
  across renderers, and double as plugin anchors.
- meta.json only for what EPUB metadata lacks: kind, language pair, theme hints.
- **EPUB structure, HTML power:** chapters are XHTML documents, so anything HTML
  can render is fair game inside a chapter — our zh/py/en groups, ruby, tables,
  inline SVG, interactive figures. We use EPUB for what it's good at (package,
  spine, nav/TOC, metadata, manifest, stable ids) and HTML for presentation.
  Two tiers: (a) *portable* XHTML that also renders in Apple Books — the default
  for book content; (b) *enhanced* chapters that use our reader's components/
  scripts (interactive diagrams, plugin surfaces), declared in meta.json so
  other readers degrade gracefully to the portable layer.
- Library source v1: bundled + the books repo deployed site (fetch manifest).
  Later: import EPUB via Files/share sheet.
- Progress: per book {chapter, passageIndex|page, percent, updatedAt} in App Group store.

## Plugins — capabilities the host must expose
Don't spec plugins; spec the surfaces they plug into. A plugin is a bundle that
registers against these capabilities, each independently:
1. **Text pipeline** — tokenizers/parsers over book text (custom segmentation,
   entity recognition, dictionary splitting). Input: passages; output: spans
   with types + payloads, keyed by stable passage ID + offsets.
2. **Inline renderers** — render a span type inline in the reader (highlight,
   underline, ruby, badge, tap target) in both webview and EPUB readers.
3. **Anchored overlays** — UI attached to a passage/span (popover, margin note,
   sketch layer) that tracks its anchor through re-pagination and settings changes.
4. **Full-view renderers** — a whole screen/panel keyed or referenced by line:
   e.g. a view that takes a passage ID (or set of IDs) and renders graph, map,
   timeline, notebook. Reachable from reader, library, or widget deep link.
5. **Side panel / split view** — a companion surface beside the text (unfolded:
   side-by-side; folded: sheet), synced to current passage.
6. **Data store** — namespaced per-plugin storage, keyed by book/passage IDs,
   exportable; annotations/notes are just one plugin's data.
7. **Events** — passage viewed, selection made, bookmark moved, chapter finished;
   plugins subscribe instead of polling.
8. **Commands & toolbar** — plugin actions in reader toolbar / selection menu /
   library context menu, with Astryx components so they theme with the app.
9. **Widget providers** — plugin-supplied widget content (goal, passage, graph peek)
   reading the shared App Group store.
10. **Import/export** — file types a plugin can ingest (EPUB, Markdown notes,
    character lists) and produce.
**Book-provided plugins:** a book can ship its own plugin set in its folder
(meta.json declares them) — e.g. Three Kingdoms ships vocab footnotes,
character practice, and a character index, built on the same capabilities.
The book becomes self-teaching material; the reader stays generic.
**Plugin params:** a plugin receives one context object at activation, nothing
global. `ctx = { book: meta.json, chapter, passageId, settings: {core, book,
plugin} (resolved values, live-updating), theme: Astryx tokens, store:
namespaced KV, events: subscribe(), ui: {toolbar, sheet, popover, panel}
registrars, text: {passages, spans} }`. Book-declared params live in meta.json
under the plugin entry (`"params": {...}` — e.g. vocab list source, practice
dictionary, entity list); user-tunable params are declared as settings schema
entries and arrive resolved in ctx.settings.plugin. Renderers receive
`{passageId, span, ctx}`; full views receive `{passageId?, ctx}` from deep link.
Plugins never read each other's params or store — composition is via spans,
events, and passage IDs only.
**Custom views:** a plugin (or book) registers a view as
`{id, title, surface: 'full'|'sheet'|'panel'|'popover'|'inline', render(props)}`
where props = `{passageId?, span?, params, ctx}`. Views are Astryx components
(web) / Astryx RN components (native) receiving theme tokens via ctx — they
never hardcode color or font. Navigation is by view id + passageId deep link
(`books://view/<id>?passage=ch1-p012`), so widgets, annotations, and other
plugins can open a view at a line without knowing its internals. A view may
declare its own settings schema, rendered in Settings under its title.
**Cross-surface views:** a view is defined once and must work across surfaces —
web reader, PWA, native app, widget, lock screen. The definition is
surface-agnostic: `{id, title, data(ctx, params), render}` where render targets
Astryx primitives that exist on both web and RN (Stack, Card, List, Badge,
Button, Text); the host adapts the same view to its surface (full screen →
sheet → widget card) by size class, degrading gracefully (widget = read-only
summary + deep link into the app view). No DOM APIs, no RN-only APIs in view
code; platform needs go through ctx capabilities. A view that can't degrade
declares `surfaces: [...]` explicitly instead of breaking.
Host rules: stable passage IDs everywhere; plugins never mutate book text, only
annotate it; every capability is permissioned per book and toggleable in
Settings → Plugins; built-in plugins use the same contract as future third-party ones.

**Validation — target plugins must be expressible:**
- Annotations/notes aside: inline renderers (2) + anchored overlays (3) +
  data store (6) + side panel notebook (5) + export (10). ✓
- Character identification: text pipeline tokenizer/parser (1) → spans;
  inline tap targets (2) → character card overlay (3); cast list as
  full-view renderer keyed by first-appearance passage (4). ✓
- Connections graph: full-view renderer (4) over entities/edges in data
  store (6), edges referencing passage IDs; side panel (5) for the
  subgraph around the current passage; events (7) to grow it as you read. ✓
- Dictionary/reference: parser (1) + overlay (3) + side panel (5). ✓
If a target plugin needs something not in 1–10, the capability list is
wrong — extend the host, don't special-case the plugin.

## Design — grounded in the best readers, built with Astryx
Reference points: Apple Books (chrome that disappears, cover-forward library,
themes/brightness sheet), Kindle (typography controls, progress %, dictionary
popover), Libby (clean library, shelf metaphor without kitsch), Readwise Reader
(highlight-first, keyboard, dense-but-calm lists).
**Principles**
- Content first: reading shows content only. Library and Settings are separate
  screens/panels — never permanent panes beside the text, even unfolded.
  Reader chrome auto-hides; one tap summons toolbar + progress; settings,
  practice, notes, and plugin panels are sheets/overlays summoned on demand
  and dismissed back to pure text. (Duo mock's three-pane layout is a
  composition study, not the reading state.)
- Covers are the library's color; UI around them stays neutral (Astryx tokens).
- Typography is the interface: serif text, generous leading, capped measure;
  settings preview live on real text, not lorem ipsum.
- Progress always legible: % + chapter + time-left estimate, like Kindle.
- Popovers over pages: dictionary/vocab/character cards float, never navigate away.
**Astryx mapping (no hand-rolled primitives)**
- Chrome: Astryx Toolbar/Button/Badge/SegmentedControl/Slider/Switch/List/Card —
  query `astryx component <Name>` before building anything custom.
- Theming: defineTheme files (Neutral, Wada Garden, Cindy Matcha, Cindy Midnight);
  semantic tokens only, no hardcoded colors; status colors muted toward brand.
- Motion: useAnimator springs for card/popover/sheet; usePanGesture for
  swipe-to-turn and sheet detents (useDragToSnapPoints); reorder via
  createReorderable where lists reorder (collections, plugin order).
- Web/PWA uses Astryx prebuilt CSS + experimental export; native uses Astryx RN.
  Same theme files drive both.

## Worked example: Three Kingdoms (built 2026-12-21)
`three-kingdoms/book.epub` is canonical: OPF/spine/nav, cover, Chapter 1 XHTML
with 45 passages (`ch1-p001`…`ch1-p045`), each zh/py/en structured markup.
Language-learning layer lives in the XHTML: 14 vocab footnote asides
(`epub:type="footnote"`, pinyin/gloss/example) + chapter-end vocab list, and
8 character-practice asides (word/pinyin/meaning in data attributes).
Portable tier: asides render as static footnotes (Apple Books-safe).
Enhanced tier (web reader at three-kingdoms/index.html, Astryx + Cindy
Midnight, generated from the same structure): longest-match span tokenizer
highlights vocab (gold dotted) and character names (blue underline, 10 names);
tap → floating Astryx Card popover (vocab gloss / character card); practice
slots tap-to-reveal with Got it/Again self-check persisted to localStorage;
vocab list at chapter end jumps to passages; responsive zh+py|en columns,
auto-bookmark, Kindle-style chapter progress % in sticky toolbar.
Binary note: book.epub/cover/icons cannot go through the GitHub snapshot
push (UTF-8 only); book.epub is local until a binary push path exists —
do not store base64 text as binary.

## Reading fonts (shortlist)
- **Chinese serif**: Songti SC (iOS system, zero download) default;
  Noto Serif SC (embeddable, consistent web/native) alternative.
- **Chinese sans**: PingFang SC (system) for UI/labels, not body.
- **Latin serif**: New York (iOS system serif, Apple Books' own) default;
  Georgia / Source Serif for web parity.
- **Latin sans / UI**: SF Pro via Astryx theme typography.
- **Pinyin**: Latin serif italic at ~0.68 opacity, tone marks must render
  cleanly (test ā á ǎ à in chosen face).
- Books may declare a preferred reading font in meta.json; user setting wins.
- Embed only what's needed: subset Noto Serif SC per book if embedded at all.

**Astryx vocabulary:** use Astryx's own terms for surfaces/components so spec,
code, and catalog agree: sheet = `BottomSheet`, side panel = `Drawer`,
popover = `Popover`, menu = `DropdownMenu`, card = `Card`, list = `List`,
theme = `defineTheme` + semantic tokens, motion = `useAnimator`,
gestures = `usePanGesture` / `useDragToSnapPoints`, reorder =
`createReorderable`, layout glide = `useAnimatedLayout`. Where the spec says
"surface" generically it means an Astryx presentation surface (full screen,
BottomSheet, Drawer, Popover, widget) chosen by the host.

## Reader frame (the pattern)
Every book renders inside one consistent reader frame — native or HTML, the
frame is the host's, the content is the book's:
- **Content only by default.** No always-visible buttons.
- **Hover** (pointer devices) reveals minimal chrome: title + progress.
  Settings is NOT in the toolbar.
- **Context menu** (right-click / long-press) is the action surface:
  passage actions, plugin commands, Settings.
- **Settings = Drawer** panel, out of the way, summoned from context menu,
  dismissed back to content. Practice/notes/plugin panels likewise Drawers.
- **Span Popovers**: vocab/character/entity spans carry payload from the text,
  anchored Astryx Popover on hover/tap.
- **Plugins use distinct host capabilities** (text-pipeline, inline
  renderers, Popover overlays, Drawer panels, data-store, export, events,
  commands) — declared in meta.json, matching implementation.
- Keyboard/focus fallback for every hover/long-press action.
- **EPUB renders directly within the frame**: the frame parses the EPUB
  (package/spine/nav), renders its XHTML passages in place, and plugins
  attach via passage IDs/spans — no separate EPUB viewer, no conversion to a
  different document model. Portable tier renders as-is; enhanced tier adds
  spans/popovers/panels around the same passages.

## Build order
1. Expo + Astryx RN scaffold in books/native, library grid from manifest, webview reader.
2. Settings + Astryx theme picker applied to chrome and webview.
3. EPUB renderer (parse OPF/spine, render XHTML chapters natively).
4. Widgets (continue reading, goal) + App Group store.
5. TestFlight via existing Starlog pipeline pattern.

## Open questions
- Sync progress across devices? (iCloud KV vs none v1)
- Highlights/notes in v1 or later?
- Import arbitrary EPUBs in v1 or only our library?
