# Threadbound Books — feature ledger

Status key: **done** (QA evidence noted) · **partial** (works, gaps named) ·
**missing** (not built). No status is claimed without the evidence in the
right column. Builder does not self-certify a release: an independent
validator runs `native/scripts/validate.py` + this ledger before ship
(see AGENTS.md / VALIDATION.md).

Last evaluated: build 7 Duo verdict 2026-12-23 (layout better; white bottom/right safe-area strips, screens shifted upper-left, rail white+stretched, reader underfill). Build 8 shipped 2026-12-23 (validator GO round 2) — Duo verdict pending, not device-verified. Build 9 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes highlights + export + spacing/margins, margin-marker floor fix, and Highlights-panel Highlight ¶n current button. Build 10 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes chapter picker + multi-chapter sanguo, tap-anchored span card, full native theme palettes; validator NO-GO round fixed (neutral-dark selected-row contrast, chapter-qualified refs, remaining used tokens, contents scroll-to-current, search truncation count); typecheck + validate.py pass.

## Core reader

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Library grid minimalist (cover+title, add slot, ⋯ detail) | done | partial (build 7) | full safe width minWidth 148 max 6; catalog/URL/QR modal uninstalled-only; not device-verified |
| **No bundled book data; install-only library** | n/a | done (build 6) | assets/books + bundled.ts deleted; validate.py asserts no passages/covers in native; empty-state + catalog/URL/QR install |
| Catalog install source (library.json) | done | done (build 6) | fetchCatalog; titles from meta.json; install on tap only |
| Install by URL / QR | partial (QR codes published) | done | fetchPackage meta+passages+views; QR via expo-camera; EPUB-only packages rejected honestly |
| Update from source, progress kept | missing | partial | version check on launch; passage-ID-keyed user data; no update UI prompt |
| Remove book from device | n/a | done (build 6) | Remove button; progress/notes retained for reinstall |
| Reader frame: inline AppHeader, glass rail, panels | partial | partial (build 8 shipped, Duo verdict pending) | build 7 Duo: layout better, no cutoff seen, but unpainted SafeAreaView left white bottom + right iOS info strip, screens shifted upper-left, rail opaque white stretched full height, columns underfilled ~62%. Build 8 shipped: full-window theme bg behind Astryx SafeAreaView, centered spread measure, GlassSurface capsule auto-height rail, fill estimate recalibrated (Latin 0.52em, safety 1.16 (validator NO-GO round 1: 0.49/1.10 overflowed real-metric simulation), median fill guard ≥0.75); validator GO round 2; Duo verdict pending, not device-verified |
| **Epub-like pagination, never clips** | partial (fixed passages/page) | done (build 6) | space/text-size fill, long passages split into continuations, columns never scroll; validate.py overflow=0 at 14–24pt folded/unfolded; line refs (passage IDs) not page numbers |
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
| Federated catalogs | partial | one default catalog; catalog URL not user-configurable yet |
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
- Remaining, in priority order: text-selection highlights; true
  Astryx Popover if an inline-text anchor lands; dictionary lookup;
  user catalogs; EPUB unzip; widgets; HTML SDK; agent lane;
  sync/stats/TTS.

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
| Dictionary lookup beyond book spans | P1 | partial (book vocab/entities only) |
| Line spacing / margins / justification | P1 | partial, build 9 shipped, Duo verdict pending (spacing+margins sliders; justification missing) |
| Reading stats/goals, time-left | P2 | missing |
| Sync progress/notes across devices | P2 | missing (on-device only by design; needs user-owned store) |
| Read-aloud / TTS, audiobook pairing | P2 | missing |
| Collections/tags/library search+sort | P2 | missing |
| OPDS / federated catalogs, EPUB import | P1 | partial/missing (see Distribution) |
