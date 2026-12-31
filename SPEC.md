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

## Agent-built views — user + agent customize any book (2026-12-22)
Cindy's requirement: **for any ebook read in Threadbound, the user should be
able to build customized views with their agent on top of the EPUB** — not
only book-author plugins. A plain imported EPUB with no meta.json plugins
gets the same treatment as Three Kingdoms: the reader supplies passages,
spans, and surfaces; the user's agent supplies the view.

**First-class, same contract.** An agent-built view is not a lesser tier. It
uses the identical cross-surface view definition as book/plugin views —
`{id, title, data(ctx, params), render}` targeting Astryx primitives,
surface-agnostic (full → BottomSheet/Drawer → widget summary + deep link),
theme tokens via ctx, never hardcoded color/font — and registers against
the same host capabilities (1–10): text pipeline spans, inline renderers,
anchored Popover overlays, full-view renderers, Drawer side panel,
namespaced data store, events, commands/context menu, widget providers,
import/export. If an agent view needs something capabilities 1–10 can't
express, extend the host — don't special-case agent views.

**Who builds what.** Three view sources, one registry, toggleable per book
in Settings → Plugins/Views:
1. *Book-provided* — shipped in the book folder, declared in meta.json.
2. *User/agent-built* — created for this user, on this book (this section).
3. *Shared/imported* — a view package someone else built, installed by
   URL/QR like a book (below).
Precedence on id collision: user-built overrides shared overrides
book-provided; the user can always disable any of them and return to the
portable EPUB layer untouched.

**Agent workflow.**
1. User describes the view in plain language ("a character graph that grows
   as I read", "practice cards for words I keep missing", "a map of places
   in this chapter"), from the reader context menu ("Build a view…") or by
   handing their agent the book.
2. Agent receives a **book packet**: EPUB metadata, spine/nav, passages with
   stable IDs, existing spans (book plugins' + user's annotations), current
   progress, and the view contract + capability list. Passage IDs are the
   anchor currency — agent output references `ch1-p012`-style IDs and span
   offsets, never raw copied text positions that break on re-pagination.
3. Agent generates the view: `data(ctx, params)` deriving its model from
   passages/spans/store, `render` in Astryx primitives, plus any declared
   settings schema (rendered in Settings under the view's title) and params.
   Data-heavy views (entity lists, timelines) ship their derived data as
   JSON in the package; the view code stays small and declarative.
4. Host validates before install: schema-check the definition, verify every
   referenced passage ID exists in this edition, dry-run `data()` in the
   sandbox, render a preview on demo/current passage. Broken references
   degrade (missing passage → view notes it), never crash the reader.
5. User previews, accepts → view installs into the book's **local plugin
   set** (per book + user), appears in context menu/Drawer/widget picker
   like any plugin view. Iterate: user asks agent to revise; new version
   replaces in place, store data preserved by view id.

**Safety / sandboxing.** Agent code is untrusted code, even when it's the
user's own agent:
- Views run sandboxed: no network, no filesystem, no book-text mutation —
  only ctx capabilities (passages/spans read, namespaced store, events,
  ui registrars). Same rule as plugins: annotate, never mutate.
- Declarative first: prefer data + Astryx primitive composition over
  arbitrary code; where code runs, it's capability-scoped and
  permissioned per book (Settings → Plugins shows what each view touches:
  spans, store, events, widget).
- No exfiltration path: a view cannot send book text anywhere; sharing a
  view package shares the view + its derived data, and the host warns if
  derived data contains substantial book text (quotes beyond short
  passage-referenced excerpts).
- Kill switch per view and per book; disabling restores pure content.
  A misbehaving view (slow data(), render error) is auto-disabled with a
  note, reader unaffected.

**Persistence.** Per book + user, on-device (no server, per product rule):
view definition + version, params/settings values, namespaced store
(practice progress, graph state, annotations), enabled state. Keyed by
book slug/EPUB identifier + view id, so book updates from source
(newer package, same passage IDs) keep user views and their data —
same preservation rule as progress/practice/notes. Edition change with
new passage IDs: host re-anchors by passage text match where possible,
flags unanchored references for the agent to repair.

**Sharing views as packages.** A view exports as an installable package
like a book: folder/URL with `view.json` (id, title, version, target book
identifier/edition, capabilities used, settings schema, params), view
code, derived data JSON. Install by URL or QR, same flow as books;
updates from source like books (version check, swap in place, store
preserved). A shared view declares which book/edition it targets;
installing against a different edition runs the same validation +
re-anchor step. This makes views a distribution format: an author, a
teacher, or a friend's agent can publish "the character graph for this
novel" and anyone reading that EPUB installs it in one tap.

**Examples (must be expressible):**
- *Character graph for a novel*: agent extracts entities/relations with
  passage-ID edges → full view (4) + Drawer subgraph at current passage
  (5) + events (7) to reveal only up to reading progress (spoiler-safe).
- *Vocab practice*: agent picks hard words from spans/annotations →
  practice cards full view + inline highlights (2) + store for
  Got it/Again scheduling (6) + widget provider (9).
- *Timeline*: events extracted per chapter, each anchored to a passage →
  full view, tap event deep-links `books://view/<id>?passage=…` back
  into the text.
- *Map*: places with passage references → full view/Drawer; coordinates
  are derived data in the package, no network tiles needed at runtime
  beyond what host maps capability provides.
- *Reading companion*: margin notes/overlays (3) the agent writes per
  chapter, synced to current passage via events (7).

## Agent access model — tools are the interface (2026-12-22)

How does an agent reach the app on the user's device? Through tools the
host exposes — never raw files, never direct database access. Two lanes,
same validation at the end of both.

**In-app / trusted agent (live tools).** The app exposes a tool surface
via MCP and/or App Intents (Shortcuts/Siri/agent frameworks call the same
operations):

- `list_books()` — library: slug/EPUB id, title, author, version,
  progress, installed views.
- `get_book_packet(book)` — metadata, spine/nav, passages with stable
  IDs, spans, settings schema, current progress, and the view contract.
  This is the agent's complete input for building a view.
- `get_passages(book, range|ids)` — targeted text fetch without pulling
  the whole book.
- `install_view(book, viewPackage)` / `update_view(book, viewId, pkg)` —
  submit a view definition + derived data; host validates (schema,
  passage-ID existence, sandboxed `data()` dry-run, preview) before it
  goes live. Agent proposes, host disposes.
- `list_views(book)` — book-provided, user/agent-built, and shared views
  in one registry, with source and enabled state.
- `get_progress(book)` — spine index, passage ID, percent, practice /
  annotation state the user has permitted.

**Per-book permissions.** Agent access is granted per book by the user
and revocable at any time (Settings → Agent access): *read text*,
*install/update views*, *read annotations/progress* are separate grants.
No grant, no tool results for that book. Revoking stops future calls;
already-installed views keep running under the view sandbox (user can
disable them separately). Every install/update is logged in-app so the
user can see what their agent changed and roll back a view version.

**External agents (packages, no live access).** Any agent the user
trusts — on another device, another vendor — works package-in /
package-out: user exports a book packet (EPUB + `passages.json` + view
contract) from the app, the agent returns a view package (`view.json` +
code + derived data), user installs by URL, QR, or file — the identical
flow and validation as book install. No account, no server, no standing
access; each exchange is user-initiated.

**View runtime.** However a view arrived — book-provided, agent-built
live, shared package — it runs in the same sandbox: ctx capabilities
only (store, events, ui registrars, text spans), no network, no
filesystem, no text mutation, declarative-first. Same validation, same
kill switch, same per-book permissions display. Provenance is metadata,
not privilege.

## Distribution — indie-first, the app doesn't sell books (2026-12-22)

Cindy's framing: distribution is the open question, and the answer is
indie-first. Threadbound is a format + reader, not a bookstore. The app
never needs to sell books to win: it gives a really good baseline
reading experience out of the box, and the end user customizes further
with their agent (see agent-built views above). Authors keep their
store; we keep the format.

**DRM silos are inaccessible — by design, not by accident.** Books
purchased in Apple Books (FairPlay), Kindle, Kobo, etc. are DRM-locked
to their own reader apps; no other reader, including this one, can open
or export them. The format therefore works on books the reader actually
possesses as files: DRM-free EPUBs, public-domain texts, and packages
authors ship directly. We do not chase silo access (no DRM stripping,
no store scraping); the silos are the thing this format is an
alternative to.

**Authors/publishers ship packages directly.** An indie author or small
publisher hosts a Threadbound package (EPUB-canonical book folder +
`meta.json` plugins/settings/theme) on their own site and sells or
gives it away there — no store cut, no gatekeeper, author controls the
reading experience they ship. Reader installs by URL or QR code,
updates flow from the author's source (version check, in-place swap,
progress preserved). This works today for self-published work; it is
the primary distribution lane.

**Text rights and experience rights are decoupled.** A DRM-free EPUB
from anywhere (publisher store, Standard Ebooks, Project Gutenberg,
author's site) is a complete book in Threadbound on its own. View/plugin
packages — author-provided, agent-built, or shared — layer on top as a
separate artifact with their own distribution (URL/QR/file, free or
paid wherever the maker sells them). A reader can buy the text in one
place and the experience in another, or build the experience with their
agent for free.

**Federated catalogs, podcast-RSS style.** Anyone can publish a catalog:
a JSON document listing books/packages (title, author, cover, install
URL, version, price/link if paid at the source). The app subscribes to
catalog URLs the user adds — an author's catalog, a genre curator's, a
library's, a friend's reading list. Discovery is federated; there is no
central store, no approval queue, and no single catalog the app
privileges. Catalog entries install through the same URL flow and
validation as everything else.

**Proving ground: public domain + libraries.** Rights-free texts
(Gutenberg, Standard Ebooks) and library-adjacent collections are where
the format proves itself first — agent-built views, author-style
plugin sets, and catalogs can all be demonstrated and shared without
rights friction, and they seed the catalog ecosystem indie authors
later join.

**What we explicitly don't build:** an in-app store (payments, revenue
share, App Store digital-goods rules, becoming a bookseller), DRM of
our own, or exclusive content deals. If a book is paid, payment happens
at the author's/publisher's source; Threadbound just installs what the
reader owns.

## Customizable HTML viewers + client SDK (2026-12-22)
Cindy's direction: **the HTML viewer itself is completely customizable.**
The standard reader frame (above) is the default, not a straitjacket: a
book — or a user/agent-built view — can replace the reading UI wholesale
with its own HTML, and the host supplies a **client SDK** so that custom
UI doesn't have to reinvent reader plumbing. The book/view UI hooks
directly into state updates and renders content from the EPUB itself;
the SDK provides the standard controls as composable components the
custom UI can place, restyle, or omit.

**Why: interactive picture books are the forcing example.** Animated
pages, tap hotspots on illustrations, sound on page turn, branching
choices, read-along highlighting — none of that fits "passages in a
frame with popovers", and all of it is natural if the book owns its
HTML and subscribes to reader state. Same mechanism serves a manga
reader, a poetry book with timed line reveals, a textbook with embedded
simulations, a bilingual edition with its own column choreography. If
the SDK can express a picture book, the standard frame is just one
viewer built on it — and we should build it that way to prove it.

**SDK surface.** One entry point, capability-scoped like plugin `ctx`
(same object, extended — not a second API):

```js
import { threadbound } from '@threadbound/sdk' // or window.threadbound in webview

threadbound.state      // store + subscriptions (below)
threadbound.content    // EPUB content API
threadbound.controls   // standard reader controls as components
threadbound.actions    // navigation + reader commands
threadbound.lifecycle  // mount/unmount, visibility, errors
```

- **State store + subscriptions.** Single source of truth owned by the
  host; custom UI never keeps a shadow copy of progress/settings.
  `state.get()` returns a snapshot; `state.subscribe(selector, cb)`
  fires on change (selector-scoped, so a progress bar doesn't re-render
  on theme change). State slices: `progress` {spineIndex, passageId,
  percent, chapter}, `passage` (current passage + spans), `settings`
  {core, book, plugin — resolved, live-updating}, `theme` (Astryx
  tokens + color scheme), `bookmarks`, `annotations`, `playback`
  (read-aloud position if any), `viewport` {size class, orientation,
  safe area}. Events are the same stream plugins capability (7)
  exposes — progress/passage/settings/theme changes — so a custom
  viewer and a plugin view observe identical state.
- **Content API.** Read-only access to the EPUB as data, not just
  rendered XHTML: `content.passages(range?)`, `content.passage(id)`,
  `content.spans(passageId)`, `content.nav()` (spine + TOC),
  `content.asset(path)` (images/audio/fonts from the package, as
  host-served URLs — no filesystem access), `content.metadata()`.
  Passage IDs remain the anchor currency: a hotspot, animation cue, or
  branch target references `ch1-p012`, never a DOM node or page number,
  so progress/bookmarks/annotations survive the custom UI.
- **Controls as composable components.** Standard reader controls ship
  as Astryx components (web + RN parity, theme tokens via ctx) the
  custom UI mounts where it wants: `ProgressBar`, `ChapterPicker`,
  `SettingsButton`/`SettingsDrawer` (core + book/plugin schema),
  `BookmarkButton`, `SearchButton`, `ThemePicker`, `FontControls`,
  `BackToLibrary`. Each is usable headless (state + actions only, book
  renders its own chrome) or as the stock component. Omitting a control
  is allowed — a picture book may show nothing but the page — but the
  host always retains an escape hatch (below).
- **Actions.** `actions.goTo(passageId | spineIndex)`,
  `actions.next()/prev()`, `actions.setSetting(key, value)`,
  `actions.toggleBookmark()`, `actions.openSettings()`,
  `actions.exitToLibrary()`. Actions are requests to the host, which
  owns progress persistence — custom UI cannot corrupt reading state,
  only move it through validated transitions.
- **Lifecycle.** `lifecycle.onMount/onUnmount/onVisibilityChange`;
  host mounts the viewer when the book opens, unmounts on exit,
  suspends timers/animation/audio when backgrounded. Viewer declares
  in meta.json: `"viewer": {"entry": "viewer.html", "capabilities":
  [...], "fallback": "standard"}`. Versioned SDK (`sdkVersion` in
  meta.json); host refuses or falls back on incompatible major version.

**Sandbox / security boundaries.** Custom HTML is untrusted code with a
bigger surface than a plugin view, so boundaries are stricter, not
looser:
- Runs in an isolated webview/iframe: no network (assets only from the
  book package via `content.asset`), no filesystem, no host DOM access,
  no book-text mutation. Communication with host is the SDK message
  bridge only; every call is capability-checked against meta.json
  declarations + per-book user permissions (same grant model as agent
  views).
- Sound/haptics/motion are capabilities, declared and user-toggleable;
  autoplay audio requires a user gesture, per platform rules.
- No exfiltration: same rule as views — derived/shared artifacts warn
  on substantial quoted book text; the viewer itself has no channel to
  send text anywhere.
- Resource limits: memory/CPU watchdog; a hung or crashing viewer is
  killed and replaced by the standard frame at the same passage, with
  a note — reading never breaks because a book's UI did.

**Fallback to the standard frame.** Always available, three ways:
1. *User escape hatch*: a host-owned gesture/button (never rendered by
   book HTML) exits custom UI to the standard frame — a book cannot
   trap the reader or hide Settings/library access.
2. *Automatic*: viewer error, watchdog kill, SDK version mismatch, or
   missing entry → standard frame renders the same EPUB passages;
   progress/bookmarks/annotations carry over because they were host
   state all along.
3. *Declared*: `"fallback": "standard"` (default) vs `"none"` only for
   books with no meaningful linear text — and even then the escape
   hatch to library remains. Portable tier is untouched: the EPUB still
   renders in Apple Books; custom viewer is the enhanced tier.

**Who can ship a viewer:** book author (in the package, declared in
meta.json), user/agent-built (installed like a view package, same
validation + permissions), or shared. Precedence and kill switches match
agent views: user-built overrides shared overrides book-provided;
disabling returns to the standard frame. This makes the viewer itself
part of the format: an indie picture-book author ships animated pages
+ hotspots + sound with stock progress/chapter controls from the SDK,
and a reader's agent can reskin any book's reading UI without touching
its text.

## Build order
1. Expo + Astryx RN scaffold in books/native, library grid from manifest, webview reader.
2. Settings + Astryx theme picker applied to chrome and webview.
3. EPUB renderer (parse OPF/spine, render XHTML chapters natively).
4. Widgets (continue reading, goal) + App Group store.
5. TestFlight via existing Starlog pipeline pattern.
6. Agent-built views: book packet export, view validation/sandbox, local
   per-book view registry, view package install by URL/QR.
7. Agent access: MCP/App Intents tool surface, per-book permission
   grants + install log/rollback, packet export for external agents.
8. Distribution: federated catalog subscription (catalog JSON, install
   by URL), public-domain starter catalog.
9. Client SDK: state store + subscriptions, content API, controls as
   composable Astryx components, sandboxed custom HTML viewer with
   standard-frame fallback; rebuild standard frame on the SDK and ship
   an interactive picture-book demo as the proof.

## Open questions
- Sync progress across devices? (iCloud KV vs none v1)
- Highlights/notes in v1 or later?
- Import arbitrary EPUBs in v1 or only our library?


## Reader sidebar rail + design patterns (2026-12-22, Cindy screen review)

- **Sidebar rail**: Apple Books-style glass segmented rail on the
  reader's trailing edge. Core destinations (Contents, Search,
  Bookmarks, Settings) plus **plugin-declared buttons**: a book plugin
  declares `rail: {icon, label, panel}` in meta.json and the host
  renders it in the rail (e.g. Practice, Annotations, Entity index),
  so plugin surfaces are discoverable without long-press. Selected
  state is pressed/primary; tapping again dismisses the panel.
- Consistent AppHeader nav frame on every screen; contained buttons
  only (no ghost), one primary per surface; interaction state changes
  preserve button width (Install → ✓ Installed).
- No instruction text; self-explanatory UX; EmptyState not cards.
- Reading area sacred: plugins augment (inline marks, margin
  Citation/bookmark widgets, images) — no plugin words that could be
  mistaken for content. Selected passage visibly marked.
- Pagination never clips: space/text-size driven, long passages split
  into continuation chunks; references are stable line refs
  (passage IDs), not page numbers. Header: title + chapter + progress.
- Settings: layout automatic (no setting), demo preview labeled and
  in the book's languages, font selector, theme Auto + book
  preference marked (•), no explanation text.


## Share-in import + decoupled augmentation (2026-12-26, build 20)

Cindy's requirement: share any PDF/EPUB from Files or online into
the app; plugins/modules for shared books come from the user's
agent, are stored locally, and need no new app version; the
augmentation is made separately afterwards, decoupled from
import, and attaches later.

**Import lanes.** (1) Files / Open In: iOS document types declare
EPUB (`org.idpf.epub-container`), PDF (`com.adobe.pdf`), and the
exported augmentation type (`com.cixzhang.threadbound.augmentation`,
`.threadbound`/`.tbview`) at Alternate handler rank — Threadbound
appears in other apps' share sheets without stealing defaults.
`LSSupportsOpeningDocumentsInPlace` is true (2026-12-31,
Documents-folder lane below); iOS delivers a `file://` URL; the shell
sniffs bytes (extension is a hint), installs, and opens. Re-sharing
the same file re-imports to the same content-addressed slug, so
progress and augmentations survive. (2) Online: `.epub`/`.pdf`/
extensionless URLs and QR targets sniff the same way; OPDS PDF
acquisition entries install (EPUB preferred when both are offered
— it carries structure PDF extraction cannot). (3) The in-app
document picker accepts EPUB+PDF+Threadbound packages,
multi-select. (4) One-file bundle (2026-12-31): a ZIP
`.threadbound`/`.zip` with manifest.json
(`threadbound-bundle` v1) + `book.epub`/`book.pdf` + optional
`augmentation.threadbound` installs book+augmentation in one
open, slug identical to the inner book alone; a legacy
EPUB+augmentation pair picked or dropped together merges the
same way. (5) Documents folder: `UIFileSharingEnabled` +
`LSSupportsOpeningDocumentsInPlace` expose app Documents in
Files as "Threadbound Books" (app icon); packages dropped
there import on launch/foreground once per fingerprint with
a notice, and a folder picker opens there (Astryx FileInput
has no initial-directory contract). A true iOS Share Extension —
arbitrary URL/text shares landing in the app — is a separate
native-target + App Group decision, deliberately not smuggled in
as config: URL shares ride `books://install?url=` /
`books://augment?url=` deep links with the same consent sheet and
redirect final-URL policy as install links.

**PDF is a text-extraction import, honestly.** Pure-TS extractor
(object scan incl. xref streams and object streams, stream
filters + predictors, WinAnsi/Differences, ToUnicode CMaps,
outline chapters) into the same passage model, `pdf-pNNNNNN`
stable ids. Encrypted PDFs reject by name (no password lane, no
DRM stripping — same stance as EPUB). Scanned/image-only PDFs
reject by name: OCR is not bundled, and an augmentation cannot
anchor to passages that do not exist, so failing loudly at import
beats storing an empty book. CID text with no ToUnicode map is
dropped and counted; a mostly-undecodable book rejects rather
than storing mojibake. Layout, images, and tables are not
preserved; the book's note says so.

**Augmentation packages.** The unit an agent ships separately:
`{format: "threadbound-augmentation", version: 1, target, view |
views[]}` wrapping the existing declarative view vocabulary
(augmentations/settings/entities/strokes). The book packet carries
`augmentationTarget` (slug, title, passage count, passage
fingerprint, first/last passage id) for the agent to copy verbatim.
Attach lanes: Agent-panel paste (bare view JSON still works),
Agent-panel URL fetch and file pick (preview titles + edition
warnings, then confirm), a shared `.threadbound` file, and
`books://augment?url=`. Validation is the existing strict gate
plus target checks: a slug for a different book rejects by name,
unknown passage IDs reject, fingerprint/count/title drift warns
(the edition updated since the packet; IDs are the anchor
currency and still checked). Multi-view packages install
atomically under the aggregate caps. Installed views live in the
per-book local store with log/rollback/kill switch, and share back
out as packages. Reverse order works too: a package arriving
before its book is stored pending locally (capped, target
re-derived from the package text on load, re-validated at attach)
and attaches when the book is imported/opened. Neither direction
needs an app update, a server, or the book's publisher.

**Consent and honesty rules (validator NO-GO round).** The PDF
slug is content-addressed on extracted passage text only —
renaming the file or retitling metadata never mints a second
book. Extraction never guesses an encoding: unresolved fonts,
symbol encodings without a map, control/private-use glyphs, and
unknown Differences names count as undecodable (noted on the
book; mostly-undecodable rejects), dropped pages are counted
and named in the book note, and every recursive walk (page
tree, content, outline, name tree, dictionaries, package JSON)
caps depth with a named error. A `books://augment` link
downloads nothing before a host-naming fetch-consent sheet, and
private/loopback/link-local targets refuse by name before any
traffic (no loopback exemption — that is install's CI seed
only); attaching is a second review where edition drift is
shown before consent, prompts never stack or replace each
other, and a library change under the sheet re-prompts.
Pending augmentations are listed in the Library with Delete,
and install/augmentation notices are visible over the library
and inside the reader, not only in panels/sheets.

**Code plugins: the sandbox decision.** Data plugins need no app
version *because* they are data in a vocabulary the installed app
already renders. That boundary is explicit: a package using a new
declarative field needs an app version that knows the field, and
arbitrary code (JS views, HTML viewers) is never an `eval()` lane
in the reader process. Code plugins require, before any of it
ships: an isolated runtime (separate JS context or WebView with
no host-object leakage), a capability manifest the reader grants
per book (passages read, store, events, UI registrars — the ctx
contract above), resource watchdogs with auto-disable, and the
same install log/rollback/kill switch data views already have.
Until that decision is taken and built, the declarative vocabulary
grows by app releases and agent packages compose what's there —
which already covers layers, entities/characters, settings,
practice data, and (via viewer.json) declarative custom viewers.
