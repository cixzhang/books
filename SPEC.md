# Books — native app spec (v0.1, 2026-12-21)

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

## Data model
- Book = folder: `slug/{index.html|book.epub, cover.jpg, meta.json}`
  meta.json: title, subtitle, author, kind (web|epub), language pair, chapters.
- Library source v1: bundled + the books repo deployed site (fetch manifest).
  Later: import EPUB via Files/share sheet.
- Progress: per book {chapter, passageIndex|page, percent, updatedAt} in App Group store.

## Plugins (eventual — design for it now)
A plugin system so reading tools compose instead of bloating the reader.
**Plugin kinds**
- **Annotation** — highlights, margin notes, drawings/sketches anchored to a passage;
  notes live in a personal notebook that travels with the reader ("notes aside that
  I keep with me"), exportable (Markdown) and syncable later.
- **Entity extraction** — identify character/place names in the text (e.g. 刘备/关羽/张飞),
  build a per-book cast list with first-appearance, aliases （字/号）, and counts;
  tap a name in text → character card.
- **Connections graph** — draw relationships between characters (sworn brothers,
  lord/retainer, rivals); graph view per book, edges annotated with the passages
  that establish them; auto-suggested from co-occurrence, confirmed by the reader.
- **Reference** — dictionary lookup, maps, timelines pulled in beside the text.
**Plugin contract**
- Plugins declare: surfaces they extend (reader overlay, side panel, library, widget),
  data they read (passages, progress, annotations), data they own (namespaced store).
- Anchors are stable passage IDs (book/chapter/passage) so annotations survive
  re-pagination, theme/font changes, and new chapter builds.
- Built-in plugins first (annotations, characters, graph); third-party later.
- Plugin settings live under Settings → Plugins; each can be toggled per book.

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
