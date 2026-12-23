# Threadbound Books — feature ledger

Status key: **done** (QA evidence noted) · **partial** (works, gaps named) ·
**missing** (not built). No status is claimed without the evidence in the
right column. Builder does not self-certify a release: an independent
validator runs `native/scripts/validate.py` + this ledger before ship
(see AGENTS.md / VALIDATION.md).

Last evaluated: build 7 Duo verdict 2026-12-23 (layout better; white bottom/right safe-area strips, screens shifted upper-left, rail white+stretched, reader underfill). Build 8 shipped 2026-12-23 (validator GO round 2) — Duo verdict pending, not device-verified. Build 9 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes highlights + export + spacing/margins, margin-marker floor fix, and Highlights-panel Highlight ¶n current button.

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
| Themes (Neutral/Midnight/Matcha/Wada), book pref + user override | done | partial | native = token overrides on neutral, not full defineTheme palettes; light/dark via light-dark() values |
| Progress / auto-bookmark / bookmarks | done | partial (build 7) | build 6 Bookmarks panel could not add; build 7 Bookmark ¶n add/remove current + list/go/remove; progress in detail sheet only |
| Search in book / Contents | missing | done (build 6) | search panel (zh/py/en) jump+mark; contents panel chapters+destinations incl. Highlights |
| Highlights | missing | partial (build 9 shipped, Duo verdict pending) | passage-level (not text-selection): long-press menu toggle + Highlights-panel Highlight ¶n current button, backgroundYellow tint incl. continuations, margin marker (floor derived from real stack annotation 20/icons 28/gaps 6 at uncapped fontScale, validate.py asserts stack<=floor 1/2/3 markers × fs 1/1.25/2/3.5), rail+contents panel list/go/remove, persisted per book; text-range selection still missing; not device-verified |
| Chapter navigation (multi-chapter) | partial (Ch.1 only) | partial | contents panel lists declared chapters; packages still present Ch.1 only |
| Widgets / lock screen | missing | missing | spec'd, not built |
| Anchored Popover for spans | done | partial | native uses centered Modal card, not anchored Popover |
| Font selector | partial | partial (build 6) | Selector System/Serif/Sans/Songti/PingFang applied reader+demo; per-script pairing + bundled fonts missing |

## Plugins & views (book-declared, capability-based)

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Book settings schema (toggle/segmented/slider) | done | done | Astryx Switch/SegmentedControl/Slider (build 6 slider) |
| Vocab/practice (Three Kingdoms spans) | done | done (build 6) | rail Practice button; drill Reveal/Again/Got-it, trace-over-character pad, dictionary list w/ typographic definitions; stroke-order animation missing |
| Annotations (Alice) | done | partial (build 9 shipped, Duo verdict pending) | Citation margin markers + panel (quoted passage, destructive delete right, Go marks passage); markdown export of highlights+annotations+bookmarks via Astryx host share (RN Share sheet incl. Copy; no direct clipboard button — no clipboard module in app); creation still annotations-plugin-gated |
| Entity index (Alice) | done | done (build 6) | entities moved into alice/views/entity-index.json package data; inline underlined entities → popover; Entity index panel w/ passage counts |
| Pinyin layer (sanguo, machine-generated Ch.1) | done | done | views fetched at install (build 6); Ch.1 only, polyphone errors possible |
| English layer (sanguo Ch.1, 31/31) | done | done | views fetched at install (build 6); no English past Ch.1 |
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
- Remaining, in priority order: text-selection highlights; chapter picker + multi-chapter sanguo; anchored
  Popover; full native themes; dictionary lookup; user catalogs;
  EPUB unzip; widgets; HTML SDK; agent lane; sync/stats/TTS.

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
