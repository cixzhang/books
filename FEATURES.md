# Threadbound Books — feature ledger

Status key: **done** (QA evidence noted) · **partial** (works, gaps named) ·
**missing** (not built). No status is claimed without the evidence in the
right column. Builder does not self-certify a release: an independent
validator runs `native/scripts/validate.py` + this ledger before ship
(see AGENTS.md / VALIDATION.md).

Last evaluated: build 10 Duo screenshot 2026-12-23 (Alice columns ending ~60%, progress at very bottom, rail top white segment) — build 11 shipped 2026-12-23 (validator GO round 4) addresses it, Duo verdict pending, not device-verified. Earlier: build 7 Duo verdict 2026-12-23 (layout better; white bottom/right safe-area strips, screens shifted upper-left, rail white+stretched, reader underfill). Build 8 shipped 2026-12-23 (validator GO round 2) — Duo verdict pending, not device-verified. Build 9 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes highlights + export + spacing/margins, margin-marker floor fix, and Highlights-panel Highlight ¶n current button. Build 10 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes chapter picker + multi-chapter sanguo, tap-anchored span card, full native theme palettes; validator NO-GO round fixed (neutral-dark selected-row contrast, chapter-qualified refs, remaining used tokens, contents scroll-to-current, search truncation count); typecheck + validate.py pass. Build 11 shipped 2026-12-23 (validator GO round 4; Duo verdict pending, not device-verified): dictionary lookup beyond spans, user-configurable catalogs, reading stats/time-left, read-aloud queue (honest partial — no speech engine in RN/Expo core, no new native dep), Alice actual-fill fix + rail segment fix; typecheck + validate.py pass incl. actual-fill simulation.

## Core reader

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Library grid minimalist (cover+title, add slot, ⋯ detail) | done | partial (build 7) | full safe width minWidth 148 max 6; catalog/URL/QR modal uninstalled-only; not device-verified |
| **No bundled book data; install-only library** | n/a | done (build 6) | assets/books + bundled.ts deleted; validate.py asserts no passages/covers in native; empty-state + catalog/URL/QR install |
| Catalog install source (library.json) | done | done (build 6) | fetchCatalog; titles from meta.json; install on tap only |
| Install by URL / QR | partial (QR codes published) | done | fetchPackage meta+passages+views; QR via expo-camera; EPUB-only packages rejected honestly |
| Update from source, progress kept | missing | partial | version check on launch; passage-ID-keyed user data; no update UI prompt |
| Remove book from device | n/a | done (build 6) | Remove button; progress/notes retained for reinstall |
| Reader frame: inline AppHeader, glass rail, panels | partial | partial (build 11 shipped, Duo verdict pending) | build 10 Alice screenshot: rail top white segment = isPressed ToggleButton pressed fill layered over the glass circle; build 11 selected rail button is primary glass (accent tint, same circle), explicit capsule height from item count (44+6 per button), no ScrollView-sized capsule. Earlier: | build 7 Duo: layout better, no cutoff seen, but unpainted SafeAreaView left white bottom + right iOS info strip, screens shifted upper-left, rail opaque white stretched full height, columns underfilled ~62%. Build 8 shipped: full-window theme bg behind Astryx SafeAreaView, centered spread measure, GlassSurface capsule auto-height rail, fill estimate recalibrated (Latin 0.52em, safety 1.16 (validator NO-GO round 1: 0.49/1.10 overflowed real-metric simulation), median fill guard ≥0.75); validator GO round 2; Duo verdict pending, not device-verified |
| **Epub-like pagination, never clips** | partial (fixed passages/page) | partial (build 11 shipped, Duo verdict pending) | Root cause of build-10 Alice ~60% columns, honestly: NOT safe-area double subtraction (dims measured inside SafeAreaView; availableHeight subtracted header+footer+24 once) — estimator double-counted headroom (Latin table avg 0.474em/char vs measured SF/Noto ~0.461, × blanket 1.16 safety, phantom +8 stacked gap) AND fill-split refused strips ≤26% of a column, leaving blank bands; estimator reported ~0.94 fill while actual rendering was ~0.73–0.88 median, worst columns ~0.4–0.6. Build 11: per-script calibration (Latin table ~0.457em/char; safety en 1.08/py 1.06/zh 1.06), greedy word/cell wrap in estimateLines for every script — discrete CJK cells (floor glyphs/line; continuous model credited fractional glyphs, ~10% line undercount at 24pt folded, validator NO-GO round 1) and whole Latin words (continuous model ignored line-end waste, undercounting lines 19% Alice / 12% three-kingdoms at folded 24pt margin 40, overflowing 9/19 + 5/63 columns, NO-GO round 2; token = word+trailing space, no hyphen-break credit, an upper bound vs the renderer) + inner −14 border-accurate, fill-split threshold 10% with shrink-retry, chrome footer 30→24 + breathing 24→16. validate.py actual-fill simulation (greedy-wrap model at measured font widths ×1.01, border/gap accurate: inner −14, passage +14, 16dp gap between only; overflow gate zero-tolerance): median actual fill Alice duo 0.88/0.86 (17/20pt), folded 0.84/0.90, folded margin-40 0.90/0.88 (20/24pt), three-kingdoms duo 0.90/0.88, folded margin-40 0.87/0.89 (20/24pt), sanguo duo 0.89/0.91, sanguo folded 0.91/0.89/0.90/0.90 at 14/17/20/24pt; actual overflow 0 columns in every cell. NO-GO round 3: short-height landscape 852×393 (availableHeight 281, 2 columns) trilingual 24pt stayed unsplit because splitPassage demanded room for two min chunks (2×~148=296>281) — three-kingdoms actually overflowed 61/74 columns, sanguo Ch.1 30 columns; guard now splits whenever one min chunk fits (availableHeight>minChunk), iterative stack instead of recursion (unbalanced splits recurse per chunk) + MAX_SPLIT_CHUNKS 512/passage cap (remainder unsplit/scrolls, text preserved; real max 44 chunks/passage at short height). Short-height actual-fill cells added: TK 24pt overflow 0/206 median 0.68, sanguo 24pt overflow 0/12380 median 0.83 — median exempt from the ≥0.84 gate there because a 148dp min chunk quantizes a 281dp column to a single chunk; overflow stays zero-tolerance. Side effect, honestly: AX margin boundary (avail 193>minChunk ~178 at 30pt) now splits into 1-line-per-layer chunks (2113 spreads/31 passages, max 191 chunks/passage, under cap) instead of whole scrollable columns. Not device-verified |
| **Text size setting** | done (slider) | done (build 6) | Astryx Slider 14–24 + A−/A+, persisted per book, re-paginates; demo-text preview |
| Pinyin / English toggles, stacked vs side-by-side | done | done | book-declared settings schema; side-by-side inner columns single-wide only |
| Themes (Neutral/Midnight/Matcha/Wada), book pref + user override | done | done (build 10 shipped, Duo verdict pending, not device-verified) | palettes in native/src/themes.ts (50 color tokens × 4 themes × light/dark — every token the used Astryx surfaces can paint with: body/surface/card/popover/muted/highlight/gray/inverted, text/icons incl. disabled+semantic, accent, borders incl. semantic, status + on-colors, overlays; data/syntax/category tokens no used component reaches stay neutral-base) via withTokenOverrides — Astryx RN has no web defineTheme(), this is its documented equivalent; accentMuted is an alpha tint in all palettes (neutral-dark opaque #474747 put selected-row secondary text at 3.91:1, validator NO-GO; now #f1f1f11a, 4.73:1 on surface); validate.py contrast: 116 pairs/mode (text/icon incl. semantic on every background incl. highlight yellow, selected-row primary/secondary on accentMuted+hover/pressed overlays over surface/body, Badge neutral/info/success/warning/error pairs, onAccent/onError) all ≥4.5:1, worst 4.51 (Midnight-light accent/yellow) |
| Progress / auto-bookmark / bookmarks | done | partial (build 7) | build 6 Bookmarks panel could not add; build 7 Bookmark ¶n add/remove current + list/go/remove; progress in detail sheet only |
| Search in book / Contents | missing | done (build 10 shipped, Duo verdict pending) | search panel (zh/py/en) jump+mark, results capped at 30 with "Showing 30 of N results" count (never silent truncation); contents panel destinations first, then Astryx List/ListItem chapter picker (current chapter selected; panel scrolls to the current chapter on open — measured List offset + average row height, List flows in the panel ScrollView so no ListHandle; not device-verified) |
| Highlights | missing | partial (build 9 shipped, Duo verdict pending) | passage-level (not text-selection): long-press menu toggle + Highlights-panel Highlight ¶n current button, backgroundYellow tint incl. continuations, margin marker (floor derived from real stack annotation 20/icons 28/gaps 6 at uncapped fontScale, validate.py asserts stack<=floor 1/2/3 markers × fs 1/1.25/2/3.5), rail+contents panel list/go/remove, persisted per book; text-range selection still missing; not device-verified |
| Chapter navigation (multi-chapter) | partial (Ch.1 only) | done (build 10 shipped, Duo verdict pending, not device-verified) | contents jumps to chapter starts from cumulative declared passage counts (chapterStarts/chapterIndexAt, unit-checked); header shows current chapter; jump persists progress; refs are chapter-qualified Ch.N ¶n (chapter-local) in header, search/bookmarks/highlights/annotations/menu panels, bookmark/highlight buttons, and markdown export on multi-chapter books (chapterRef, unit-checked incl. Ch.90 ¶3 + multi-chapter export; single-chapter keeps ¶n, stale refs keep bare ¶n). sanguo meta v3 declares all 120 chapters already in passages.json (3694 passages, counts sum-checked; Ch.90 heading appended to last Ch.89 passage in source import, that passage starts Ch.90); subtitle + contents note label pinyin/English Ch.1 only. Alice/three-kingdoms packages still declare Ch.1 only (their passages.json has no more) |
| Widgets / lock screen | missing | missing | spec'd, not built |
| Anchored Popover for spans | done | partial (build 10 shipped, Duo verdict pending, not device-verified) | Astryx RN Popover checked: trigger is a View-wrapped button control, cannot nest inside inline Text flow without breaking line-breaking/pagination (gate #1), so span card is a Modal anchored to the tap point (above/below by room, clamped, phi width, close button; anchoredPopoverLayout unit-checked) instead of centered. Not the Popover component itself — revisit if Astryx gains an inline-text anchor |
| Font selector | partial | partial (build 6) | Selector System/Serif/Sans/Songti/PingFang applied reader+demo; per-script pairing + bundled fonts missing |

## Plugins & views (book-declared, capability-based)

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Book settings schema (toggle/segmented/slider) | done | done | Astryx Switch/SegmentedControl/Slider (build 6 slider) |
| Vocab/practice (Three Kingdoms spans) | done | done (build 6) | rail Practice button; drill Reveal/Again/Got-it, trace-over-character pad, dictionary list w/ typographic definitions; stroke-order animation missing |
| Annotations (Alice) | done | partial (build 9 shipped, Duo verdict pending) | Citation margin markers + panel (quoted passage, destructive delete right, Go marks passage); markdown export of highlights+annotations+bookmarks (Ch.N ¶n refs on multi-chapter books) via Astryx host share (RN Share sheet incl. Copy; no direct clipboard button — no clipboard module in app); creation still annotations-plugin-gated |
| Entity index (Alice) | done | done (build 6) | entities moved into alice/views/entity-index.json package data; inline underlined entities → popover; Entity index panel w/ passage counts |
| Pinyin layer (sanguo, machine-generated Ch.1) | done | done | views fetched at install (build 6); Ch.1 only — labeled in book subtitle + contents Ch.1 note (build 10); polyphone errors possible |
| English layer (sanguo Ch.1, 31/31) | done | done | views fetched at install (build 6); no English past Ch.1 — labeled Ch.1 only (build 10) |
| Agent view rendering (declarative JSON) | done | partial | augmentations+settings merged; layout columns not generic; no code/data() views |
| MCP server (list/packet/passages/install_view/import_epub) | done (local) | n/a | mcp/server.py tested; not shipped in app |
| Agent access in-app (MCP/App Intents) | missing | missing | spec'd; external lane (package URL/QR) only |
| Custom HTML viewers + client SDK | missing | missing | spec'd (build-order step 9); picture-book demo not built |
| Plugin sandbox/permissions/kill switch | missing | missing | declarative JSON only today, so no code execution surface yet |

## Distribution

| Feature | Status | Evidence / gap |
|---|---|---|
| Indie-first: app doesn't sell books, install by URL/QR | done | catalog is a source list, not a store |
| Federated catalogs | partial (build 11 shipped, Duo verdict pending) | user-configurable catalog list persisted on device (books.catalogs.v1, seeded with default, default removable too); add by URL (folder or library.json, https assumed, invalid rejected), remove per catalog, each catalog fetched independently (one bad catalog shows its own error), install from any, duplicate slugs offered once; OPDS not supported |
| EPUB canonical package (epub-src → book.epub) | done (web build) | native consumes passages.json export, not in-app EPUB unzip |
| In-app EPUB import (arbitrary .epub) | missing | MCP import_epub exists locally; native rejects EPUB-only packages |

## Burn-down log

- Build 6: two-page spread + space-based pagination, text-size slider,
  Alice entity-index + annotations parity, install-only library (no
  bundled data) + catalog, ledger + guardrails + validate.py.
- Build 6 feedback round: nav frame/rail, contained buttons, sacred
  reading area, line refs, never-clip pagination, font selector,
  search/contents/bookmarks/progress, practice drill+trace+dictionary.
- Build 7 (shipped to TestFlight 2026-12-22 after Cindy approval; validator GO round 10): Duo screenshot defects —
  inline header, safe-area measured layout, rail reserve, fill-split
  pagination (Duo median fill 0.90 est.), human ¶ refs, minimalist
  library + add slot + ⋯ detail + catalog modal, bookmark-add fix.
  See DESIGN-REVIEW.md.
- Build 8 (shipped to TestFlight 2026-12-23; validator GO round 2;
  Duo verdict pending): safe-area background paint, centered measure,
  glass auto-height rail, fill calibration.
- Build 9 (shipped to TestFlight 2026-12-23; validator GO;
  Duo verdict pending): passage highlights + markdown export
  (share sheet) + line-spacing (85–130%) / margins (12–40pt) sliders
  re-paginating; margin-marker floor derived from real stack
  (20/28/6, uncapped fontScale) feeding container + minHeight +
  estimator; Highlights-panel Highlight current button; validate.py
  extremes (spacing×margins×margin-marker overflow=0) + export unit
  checks; build bumped to 9 in app.json + package.json.
- Build 10 (shipped to TestFlight 2026-12-23; validator GO;
  Duo verdict pending): chapter
  picker (Astryx List/ListItem, cumulative-count starts, current
  chapter in header, jump persists progress) + sanguo meta v3
  exposing all 120 chapters/3694 passages already in the package
  (pinyin/English labeled Ch.1 only in subtitle + contents note);
  tap-anchored span card (Astryx Popover trigger cannot nest in
  inline Text — checked contract/implementation — so anchored Modal,
  placement math unit-checked); theme palettes
  (native/src/themes.ts, 50 used tokens × 4 × light/dark, contrast
  ≥4.5:1 all 116 pairs/mode incl. selected-row + Badge pairs, worst
  4.51); paginate queue O(n)
  (120-chapter book). Typecheck clean, validate.py ALL PASS
  (full-book pagination overflow=0, Duo median fill 0.93, 1127
  spreads). Build bumped to 10. Validator NO-GO round fixed:
  neutral accentMuted alpha tint (dark selected-row secondary
  3.91→4.73:1), validate.py contrast extended to selected/badge
  pairs + semantic text/icon (116 pairs/mode) and palette
  completeness over all used tokens (onInfo/onSuccess/onWarning,
  disabled, overlays, semantic borders/text/icons, gray/inverted
  now overridden, not neutral-inherited); Ch.N ¶n refs in
  header/panels/export; contents scroll-to-current on open;
  search "Showing 30 of N" truncation count. Typecheck clean,
  validate.py ALL PASS. Independent validator GO on re-validation;
  not device-verified, Duo verdict pending.
- Build 11 (shipped to TestFlight 2026-12-23; validator GO round 4;
  Duo verdict pending): dictionary lookup beyond book spans (vocab/entities +
  any-word occurrences; system dictionary unavailable in RN/Expo
  core, stated in panel); user-configurable catalogs (persisted
  add/remove, per-source errors, install from any); reading
  stats/time-left (chapter+book, today/total/sessions persisted);
  read-aloud honest partial (queue preview + language/rate, no
  speech engine, no new native dep); Alice actual-fill fix
  (per-script estimator calibration, fill-split 26%→10% +
  shrink-retry, chrome −24→−16; validator NO-GO round 1: discrete
  CJK cell wrap + inner −14, border/gap-accurate actual-fill incl.
  folded sanguo 14/24; NO-GO round 2: greedy Latin word-wrap in
  estimateLines (continuous Latin overflowed Alice 9/19 + TK 5/63
  columns folded 24pt margin 40) + Alice/TK folded-m40 20/24pt
  actual-fill cells, safety en 1.13→1.08/py 1.09→1.06 — median
  0.84–0.92, overflow 0 in every cell, zero-tolerance gate;
  dictionary
  truncation labeled searching+browsing; stats loaded-flag guard;
  NO-GO round 3: splitPassage two-min-chunk guard overflowed
  short-height 852×393/avail-281 trilingual 24pt (TK 61/74 columns
  actual, sanguo Ch.1 30) — split when availableHeight>minChunk,
  iterative stack + 512-chunk/passage cap, short-852x393 TK+sanguo
  24pt actual-fill cells overflow 0/206 + 0/12380, median
  0.68/0.83 exempt from ≥0.84 by min-chunk quantization)
  + rail white segment fix (selected =
  primary glass, explicit capsule height). Astryx SearchInput/
  TextInput/MetadataList adopted; RN TextInput gone. Build bumped
  to 11. Typecheck clean, validate.py ALL PASS.
- Remaining, in priority order: text-selection highlights; true
  Astryx Popover if an inline-text anchor lands; EPUB unzip;
  widgets; HTML SDK; agent lane; sync; TTS engine (needs native
  dep decision); reading goals; OPDS.

## Reader-app benchmark (Apple Books / Kindle / Kobo / Libby / Readwise, 2026-12-22)

Table stakes they all have: TOC, bookmarks, in-book search, progress,
resume, font/theme/spacing controls, highlights+notes with export,
dictionary/lookup, sync across devices. Differentiators: Kindle
X-Ray/notebook export, Apple Books reading goals, Kobo stats,
Libby loans/Reading Journey export, Readwise highlight export to
note apps + read-aloud.

| Gap vs benchmark | Priority | Status |
|---|---|---|
| TOC / search / bookmarks / progress bar | P0 | done build 6 |
| Font selector, themes, text size | P0 | done/partial build 6; spacing/margins shipped build 9, Duo verdict pending (brightness missing) |
| Highlights + notes export (markdown) | P1 | partial, build 9 shipped, Duo verdict pending (passage-level; share sheet, no direct clipboard) |
| Dictionary lookup beyond book spans | P1 | partial (build 11 shipped, Duo verdict pending) | Dictionary panel (rail/contents/menu/span-card Look up): book vocab+entity entries ranked exact/headword-in-phrase/prefix/substring/definition, plus occurrences of any word in the text with snippets + jump, counts never silently truncated (search cap 20 / browse cap 30 both labeled Showing X of Y — validator NO-GO round); system dictionary NOT available (no RN/Expo core API) and panel says so |
| Line spacing / margins / justification | P1 | partial, build 9 shipped, Duo verdict pending (spacing+margins sliders; justification missing) |
| Reading stats/goals, time-left | P2 | partial (build 11 shipped, Duo verdict pending) | stats panel: progress, time left in chapter + book (one field only, bilingual not double-counted; 350 CJK chars/min, 200 Latin words/min stated rates), today/total reading time + sessions persisted per book (15s flush + on close, loaded-flag guard so a pre-load flush can't clobber stored totals with EMPTY_STATS — validator NO-GO round; today resets local day), reading time in library detail; goals missing |
| Sync progress/notes across devices | P2 | missing (on-device only by design; needs user-owned store) |
| Read-aloud / TTS, audiobook pairing | P2 | partial (build 11 shipped, honest, Duo verdict pending) | no speech engine in RN/Expo core and no new native dep added, so no audio is claimed: stats panel builds/previews the exact read-aloud queue from current passage (sentence chunks ≤180 chars, per-chunk language with zh fallback past sanguo Ch.1 English), language + rate persisted; panel labeled Not in this build. Audiobook pairing missing |
| Collections/tags/library search+sort | P2 | missing |
| OPDS / federated catalogs, EPUB import | P1 | partial (build 11 shipped user catalogs, Duo verdict pending; OPDS + EPUB import missing, see Distribution) |
