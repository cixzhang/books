# Threadbound Books — feature ledger

Status key: **done** (QA evidence noted) · **partial** (works, gaps named) ·
**missing** (not built). No status is claimed without the evidence in the
right column. Builder does not self-certify a release: an independent
validator runs `native/scripts/validate.py` + this ledger before ship
(see AGENTS.md / VALIDATION.md).

Build 19 candidate (2026-12-25, Cindy: Three Kingdoms character lookup + mid-phrase page breaks; includes build-18 sheet/progress/rail fixes, not shipped, not device-verified): character index for sanguo (traditional) + three-kingdoms (simplified), 42 major characters each as package data (views/entity-index.json, packages v7 + contentHash refreshed) — aliases （玄德/劉玄德/劉備/Liu Bei/Xuande all open Liu Bei), courtesy name, pinyin, faction, who-they-are, relationships (tap jumps to that character), first mention computed from passages.json — sheet labeled First mention, since the first containing passage may precede the character appearing on stage (sanguo 42/42 with chapter labels; three-kingdoms 7/42 — its package is Ch.1 only, the rest honestly omit it) with Go jump, passage counts by name+alias over zh+en. Inline name/alias marks now render in zh, ruby cells, and en (previously zh/ruby marked book spans only, en entities only — Chinese names were not tappable); single-character forms never mark （備 alone). Entity schema extended optionally (aliases/englishName/pinyin/courtesyName/faction/relations/firstAppearance) in types/package-guard (caps: 16 aliases, 16 relations, alias chars count toward the aggregate name-char automaton cap) + agent lane (strict, unknown firstAppearance passageId rejects); Alice plain entities unchanged. Characters rail button (users icon) declared in both metas; panel groups by faction; dictionary lookup finds characters by alias （玄德→劉備）. Web reader does not render the character sheet yet (parity gap, below). Phrase-boundary pagination: split cuts chosen by cost (distance + boundary penalty: sentence > clause > word break > mid-phrase, kinsoku, abbreviations/decimals not sentence ends), primary zh boundary aligned to en/py corresponding phrase boundary in a tight window; fill-split retry caps below a rejected cut instead of blind 0.82 shrink; estimator gap accounting fixed (16dp inter-passage gap charged in packing, not to every passage — over-reserved a gap after each column's last passage). Measured (validate.py, real books × folded/duo/short × 17/20/24pt, 1827 boundaries): zh sentence+clause 95% (build-18 baseline zh mid-phrase 17–72% by geometry), zh mid 5%, en mid-word 4%, zh/en drift median 0.005 / p90 0.020; actual-fill overflow 0 in every cell, medians 0.85–0.94 gated cells. Validator NO-GO round fixed: (1) blocker — a 1-char secondary field (en/py gloss) or 1-char zh beside long en made the whole passage unsplittable and the column scrolled; short fields now ride whole with the majority side and are omitted from the other chunk, primary falls back zh>en>py among splittable fields, fixtures cover 1-4 char en/py in split + fill-split with exact text preservation and no column overflow; (2) entityPassageCounts/marks suffix undercount — AC output chain stopped at an already-counted entity, missing suffix/shared patterns of other entities ("Xuande Alice" missed "lice"); per-scan node stamps now bound chain walks instead; (3) guard hygiene — whitespace/punctuation-only aliases (and names) drop, aliases/relations trimmed, duplicate/self relations drop (ghost relations stay: they may resolve against another view's entities, unresolved renders as badge by design), oversize firstAppearance passageId drops whole instead of truncating into a wrong id, oversize chapterLabel drops only the label, agent lane rejects punctuation-only aliases by name; (4) dictionary cache keyed by book+entities so agent-installed character views refresh it; (5) abbreviation classification (Mr./Dr./initials/U.S. not sentence ends); (6) formatPercent never shows 100% before the last passage (99.6→99.9%, tier crossings capped likewise). Typecheck clean, validate.py ALL PASS (190 checks). Independent re-validation + Duo verdict pending. Build 18 candidate (2026-12-25, Cindy Duo screenshots; ruby visible on device): bottom-sheet content no longer paints its own backgroundSurface container inside the Astryx BottomSheet panel (elevated surface) — all five sheets (book detail, library search, add book, reader panel, install consent) are transparent over the sheet bg; progress percent is precise, not integer-rounded (paragraph 7 of sanguo showed 0%: 6/3694 rounds to 0; now 0.19% book / chapter percent in stats, percent derived from stored passage ref so old stored 0 self-heals); glass rail no longer clips pressed-button expansion (capsule 64dp wide, 10dp expansion padding inside the rail ScrollView so short heights still scroll, overflow visible). Root causes were app usage/custom code, not Astryx: BottomSheet panel already paints the themed elevated surface, ProgressBar renders the value given, and our ScrollView/exact-width capsule clipped the glass press expansion. No Astryx gap report. Validator fixtures: sheet-content transparency, progress/chapter/format units, rail geometry. Duo verdict + simulator screenshot pending. Build 17 shipped 2026-12-24 (validator GO; Duo verdict pending, not device-verified): build-16 ruby never reached Cindy's device — segments were added to sanguo at meta.version 4, the version already installed, so the version-only update probe returned null forever; also pagination cut zh/py/en independently, so chunks held zh beside py/en up to 18% of a passage ahead. Fixes: sanguo + three-kingdoms packages v6, alice v3, picture-book v2, all with contentHash (sha256 over canonical meta — hash field itself excluded — + passages + listed views, scripts/package-hash.py; validate.py fails on a stale hash and the app recomputes it over downloaded bytes, refusing mismatch; cover.jpg/book.epub are not hashed), probe repairs on hash drift at equal version, package JSON cache-busted, manual Update button in book detail, aligned split boundary (zh cut decides, py/en cut at its actual fraction; worst chunk-boundary drift 0.038 vs 0.18, actual-fill overflow 0), augmentation merge extracted to reader-tools (english-only layer keeps ruby; zh override drops stale segments even with fresh py), books://install/open deep links, CI seeds the Duo simulator with the real sanguo package from a localhost server and screenshots the reader (gated: missing/blank/library-identical shots fail the job, pinyin-layer fetch required in the HTTP log; not run yet, not a device verdict, no OCR proof of ruby glyphs). Re-validation NO-GO round fixed: (1) the seeded gate now terminates/relaunches and screenshots books://open/sanguo as a second phase — reopen shots must match the seeded reader and differ from the empty library, so a consent sheet (which also differs from the library) cannot pass as reader evidence; trigger paths add alice/**, picture-book/**, scripts/**; the TestFlight job builds the simulator app and runs the same scripts/ci-seeded-reader.sh gate before archive/upload; (2) the update probe records a persisted attempt for every deterministic content error (invalid JSON, download/guard caps, missing passages/views, HTTP 4xx, hash mismatch, redirect refusal) and only transient network/timeout/HTTP 5xx failures retry unrecorded — optional-file 5xx/network failures stay transient instead of masquerading as missing content; (3) the download layer surfaces the final URL after redirects (XHR responseURL / fetch Response.url, typed DownloadError kinds/status) and deep-link installs enforce it on every file: loopback exemption requires a loopback final URL, consented installs must land on the consented host, https may not downgrade to http, and a runtime that surfaces no final URL is refused under a policy; (4) canonical-hash lone surrogates agree Python/TS (JSON.stringify escapes \udXXX; package-hash.py _js_string mirrors it in values and keys, adjacent pairs combine) with a cross-language fixture hash. Fixtures for each in validate.py (synthetic consent-sheet sim shots fail, probe classification matrix, redirect policy + download-layer fakes); typecheck + validate.py ALL PASS (180 checks). Final NO-GO defect 2 fixed: transient classification is typed kind/status only (kind network/timeout/aborted, or kind http with integer 5xx) — the message/name/bare-status substring fallback is gone, so untrusted package text in guard/download error messages (a listed view named "network error.json" or "HTTP 503.json") can no longer impersonate a transient failure; guard/plain errors are always deterministic and record the attempt. Optional-file transient failures now throw regardless of contentHash: views/index.json and each listed view (and passages.json/book.epub/declared viewer) network/timeout/5xx abort the install/update instead of silently stripping that file from the installed copy; only a 4xx missing file is the unhashed fallback signal. Adversarial-name probe matrix + optional-file wiring check in validate.py; typecheck + validate.py ALL PASS. Residual fixed: that fallback is integer 400-499 only (`isOptionalFileMissingStatus` in reader-tools) at every optional site — passages.json, book.epub, views/index.json, each listed view, declared viewer — so any other non-ok status (302/0/600/5xx/fractional) throws `httpDownloadError` instead of silently stripping the file (the old transient-only gate let 302/0/600 fall back as missing); predicate matrix (400/404/499 fallback vs 302/0/600/503/… throw) + all-sites wiring check in validate.py; typecheck + validate.py ALL PASS. Still not run in CI, not shipped, not device-verified; independent re-validation + Duo verdict pending. Validator NO-GO round fixed: deep-link installs require a consent sheet naming host/slug/version and the overwrite/downgrade relation (folder packages identified by meta.json before download and the download must match the consented slug/version/hash; EPUB targets download+parse capped first because slug/version live inside the file, consent still precedes install; loopback exemption only for a not-yet-installed slug — the CI seed — LAN hosts and loopback overwrites/downgrades still prompt; library changes while the sheet is up re-prompt), update merge guard compares base version+contentHash+source+install generation (remove+reinstall mints a new generation), probe requires the downloaded package to match the meta promise exactly and persists the last attempted version/hash per slug+base so an inconsistent source cannot re-download on every launch (manual Update retries), manual Update refuses downgrades/slug changes by name. Build 16 (native ruby pinyin, validator GO round 5, TestFlight uploaded 2026-12-24 run 51646856867 commit 8c62537, Duo verdict pending): per-character RubyAnnotation cells (reading 0.5x base above hanzi, Astryx HStack wrap + tokens — no Astryx ruby primitive), segments guarded in package/agent lane, pagination estimates/splits with ruby.ts cell geometry, flat py fallback on drift, settings demo ruby. Build 15 shipped to TestFlight 2026-12-23 (validator GO round 3; run 51448938579; Duo verdict pending, not device-verified) (validator NO-GO rounds 1-2 fixed): sync export/import bundle (share + paste, merge semantics in src/sync.ts), external agent lane (book packet export, paste-install declarative views with passage-ID validation, per-book store + install log/rollback/enable-disable, merged into augmentation/settings pipeline), declarative picture-book viewer (views/viewer.json SDK-contract partial — no WebView dep exists or was added; full-screen Astryx Dialog host renderer with escape/progress/hotspots, standard-frame fallback) + picture-book demo package in the catalog. Typecheck + validate.py pass incl. build-15 fixtures (see burn-down log). Build 14 shipped to TestFlight 2026-12-23 (validator GO round 9; Duo verdict pending, not device-verified; incl. folded Duo library fix from Cindy's 2026-12-23 front-screen screenshot: 3-across narrow grid, scroll paddingBottom 64->24 inside safe area, smaller top-bar/… buttons; safe-area edges explicit — top 16dp floor, bottom inset off so progress sits at bottom, layout diagnostics in stats panel; CI real iPhone+iPad Simulator screenshots, empty library, Duo simulator exists on runner, see build 15 sim run): OPDS search (Atom search link + OpenSearch description + OPDS 2.0 templated link; auth still missing — credential storage decision), EPUB illustrations (img passages, capped data URIs, alt captions, fixed-layout still missing), stroke-order practice (package strokes data on Astryx Vector, three-kingdoms 天/下/大/义/人; other books need package data). Typecheck + validate.py pass incl. build-14 units. Build 13 shipped to TestFlight 2026-12-23 (validator GO round 3; Duo verdict pending, not device-verified): collections/tags + library search/sort (organize sheet, minimalist page kept), justification + reader brightness (dim overlay, no system-brightness API), daily reading goal + streak (global daily seconds), Latin/CJK font pairing (legacy font migrates; bundled fonts still missing). Typecheck + validate.py pass incl. library-tools units. Last evaluated: build 10 Duo screenshot 2026-12-23 (Alice columns ending ~60%, progress at very bottom, rail top white segment) — build 11 shipped 2026-12-23 (validator GO round 4) addresses it, Duo verdict pending, not device-verified. Build 12 shipped to TestFlight 2026-12-23 (validator GO round 11; commit 028b8a63, run 51414116590; Duo verdict pending, not device-verified): in-app EPUB import + OPDS catalogs + phrase highlights; typecheck + validate.py pass incl. NO-GO round 10 fixtures (aggregate entity/augmentation/settings caps, AC dictionary-suffix links, stored user-data guards + dirty-load guards, search/mark indexes + query cap, margin Sets + pagination height cache + slider debounce, capped panel/catalog lists, library aggregate caps + save-then-commit, download semaphore/abort + install dedupe/tombstones, trace cap, chunked decode, AppState stats) (spans index/entity single-pass/memoized aug+stats, meta-only update probe, download timeouts, catalog concurrency, serialized library mutations + generation guards, XML comment/CDATA metadata scanning, TOC pending anchor ids, slug content hash, OPDS typeless links, phrase continuation offsets). Earlier: build 7 Duo verdict 2026-12-23 (layout better; white bottom/right safe-area strips, screens shifted upper-left, rail white+stretched, reader underfill). Build 8 shipped 2026-12-23 (validator GO round 2) — Duo verdict pending, not device-verified. Build 9 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes highlights + export + spacing/margins, margin-marker floor fix, and Highlights-panel Highlight ¶n current button. Build 10 shipped 2026-12-23 (validator GO) — Duo verdict pending, not device-verified. Includes chapter picker + multi-chapter sanguo, tap-anchored span card, full native theme palettes; validator NO-GO round fixed (neutral-dark selected-row contrast, chapter-qualified refs, remaining used tokens, contents scroll-to-current, search truncation count); typecheck + validate.py pass. Build 11 shipped 2026-12-23 (validator GO round 4; Duo verdict pending, not device-verified): dictionary lookup beyond spans, user-configurable catalogs, reading stats/time-left, read-aloud queue (honest partial — no speech engine in RN/Expo core, no new native dep), Alice actual-fill fix + rail segment fix; typecheck + validate.py pass incl. actual-fill simulation. First seeded-gate run (TestFlight dispatch 51700356709, commit 4104b554) FAILED: empty-library shots good, but the seed deep link fetched nothing within the fixed sleep 20 on a very slow Duo simulator (install/launch ~5 min) — no upload. Gate now polls the HTTP log up to 240 s, re-issues the link once if nothing fetched in 60 s, and screenshots before failing; sanguo meta v6 + contentHash verified live on Vercel before dispatch. Second run 51707109102 root-caused it via the pre-failure screenshot: iOS 27 shows an "Open in Threadbound Books?" system prompt for simctl openurl, which nothing taps — the link never reaches the app. Gate now pre-approves books:// in the schemeapproval plist (Expo CLI mechanism) before the first openurl. Third run 51714637357: seed install + reader + reopen all worked (ruby pinyin over zh in the shot, reopen reproduced it) but check-sim-shots.py rejected sips BI_BITFIELDS BMPs and would have failed the powered-off black display3; checker now decodes bitfields masks and skips a solid-black display3 (display1 carries the gate), verified PASS on that run's real shots + validate.py ALL PASS. SHIPPED: TestFlight run 51720565194 success (commit ae978419; seeded gate PASS — display1 reader 1398x2034, library diff 0.065, reopen match diff ~0.0005 on the prior run's shots; reader+reopen screenshots inspected: ruby pinyin over zh, English aligned, glass rail; display3 solid black folded). Sanguo meta v6 + contentHash 6b23003c… verified live on Vercel. Apple TestFlight mail "0.1.0 (17) is now available to test" arrived 2026-12-24 21:04 PT — Duo verdict pending.

## Core reader

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Library grid minimalist (cover+title, add slot, ⋯ detail) | done | partial (build 7) | full safe width minWidth 148 max 6; catalog/URL/QR modal uninstalled-only; not device-verified |
| **No bundled book data; install-only library** | n/a | done (build 6) | assets/books + bundled.ts deleted; validate.py asserts no passages/covers in native; empty-state + catalog/URL/QR install |
| Catalog install source (library.json) | done | done (build 6) | fetchCatalog; titles from meta.json; install on tap only |
| Install by URL / QR | partial (QR codes published) | done (build 12 candidate) | fetchPackage meta+passages+views; QR via expo-camera; direct .epub URL/QR and extensionless EPUB (PK-magic sniff) import in-app; EPUB-only folder packages parse book.epub under package meta; NO-GO round 5: library/meta/passages/views JSON shape-guarded (src/package-guard.ts — malformed roots/core fields named errors, malformed optional fields/entries dropped or defaulted, valid content still installs, stored library re-guarded on load) and folder-package passages get the EPUB caps (250000 passages / 16M total chars / 20000 chars per field, spans/entities/augmentations/settings/plugins/chapters capped, view text capped in aggregate across files) instead of bypassing them |
| Update from source, progress kept | missing | partial (build 17 shipped, Duo verdict pending) | meta-only probe on launch/refresh (round 6: meta.json first, full package only when newer, slug-change rejected; bounded-concurrent probes, merge serialized so a slow probe cannot resurrect a removed book or drop a fresh install); build 17: contentHash repair at equal version (same-version content change — the build-16 ruby failure; hash over canonical meta+passages+listed views, recomputed on download, mismatch refused), cache-busted package JSON, manual Update button in book detail (refuses downgrade/slug change); NO-GO round: merge guard compares base version+hash+source+install generation, probe requires download == meta promise and persists last-attempted version/hash per slug+base (no re-download loop; manual Update is the retry); re-validation NO-GO: deterministic content errors (invalid JSON/caps/missing passages/HTTP 4xx) also record the attempt, only transient network/timeout/HTTP 5xx retry unrecorded; final NO-GO defect 2: classification by typed kind/status only (no message substring — adversarial view filenames like "network error.json"/"HTTP 503.json" in guard errors stay deterministic), and optional-file failures throw regardless of contentHash instead of silently stripping views — unhashed fallback is integer 400-499 only, any other non-ok status (302/0/600/5xx) throws httpDownloadError (residual fix, predicate + wiring fixtures in validate.py). Passage-ID-keyed user data. Not device-verified |
| Remove book from device | n/a | done (build 6) | Remove button; progress/notes retained for reinstall |
| Reader frame: inline AppHeader, glass rail, panels | partial | partial (build 11 shipped, Duo verdict pending) | build 10 Alice screenshot: rail top white segment = isPressed ToggleButton pressed fill layered over the glass circle; build 11 selected rail button is primary glass (accent tint, same circle), explicit capsule height from item count (44+6 per button), no ScrollView-sized capsule. Earlier: | build 7 Duo: layout better, no cutoff seen, but unpainted SafeAreaView left white bottom + right iOS info strip, screens shifted upper-left, rail opaque white stretched full height, columns underfilled ~62%. Build 8 shipped: full-window theme bg behind Astryx SafeAreaView, centered spread measure, GlassSurface capsule auto-height rail, fill estimate recalibrated (Latin 0.52em, safety 1.16 (validator NO-GO round 1: 0.49/1.10 overflowed real-metric simulation), median fill guard ≥0.75); validator GO round 2; Duo verdict pending, not device-verified |
| **Epub-like pagination, never clips** | partial (fixed passages/page) | partial (build 11 shipped, Duo verdict pending) | Root cause of build-10 Alice ~60% columns, honestly: NOT safe-area double subtraction (dims measured inside SafeAreaView; availableHeight subtracted header+footer+24 once) — estimator double-counted headroom (Latin table avg 0.474em/char vs measured SF/Noto ~0.461, × blanket 1.16 safety, phantom +8 stacked gap) AND fill-split refused strips ≤26% of a column, leaving blank bands; estimator reported ~0.94 fill while actual rendering was ~0.73–0.88 median, worst columns ~0.4–0.6. Build 11: per-script calibration (Latin table ~0.457em/char; safety en 1.08/py 1.06/zh 1.06), greedy word/cell wrap in estimateLines for every script — discrete CJK cells (floor glyphs/line; continuous model credited fractional glyphs, ~10% line undercount at 24pt folded, validator NO-GO round 1) and whole Latin words (continuous model ignored line-end waste, undercounting lines 19% Alice / 12% three-kingdoms at folded 24pt margin 40, overflowing 9/19 + 5/63 columns, NO-GO round 2; token = word+trailing space, no hyphen-break credit, an upper bound vs the renderer) + inner −14 border-accurate, fill-split threshold 10% with shrink-retry, chrome footer 30→24 + breathing 24→16. validate.py actual-fill simulation (greedy-wrap model at measured font widths ×1.01, border/gap accurate: inner −14, passage +14, 16dp gap between only; overflow gate zero-tolerance): median actual fill Alice duo 0.88/0.86 (17/20pt), folded 0.84/0.90, folded margin-40 0.90/0.88 (20/24pt), three-kingdoms duo 0.90/0.88, folded margin-40 0.87/0.89 (20/24pt), sanguo duo 0.89/0.91, sanguo folded 0.91/0.89/0.90/0.90 at 14/17/20/24pt; actual overflow 0 columns in every cell. NO-GO round 3: short-height landscape 852×393 (availableHeight 281, 2 columns) trilingual 24pt stayed unsplit because splitPassage demanded room for two min chunks (2×~148=296>281) — three-kingdoms actually overflowed 61/74 columns, sanguo Ch.1 30 columns; guard now splits whenever one min chunk fits (availableHeight>minChunk), iterative stack instead of recursion (unbalanced splits recurse per chunk) + MAX_SPLIT_CHUNKS 512/passage cap (remainder unsplit/scrolls, text preserved; real max 44 chunks/passage at short height). Short-height actual-fill cells added: TK 24pt overflow 0/206 median 0.68, sanguo 24pt overflow 0/12380 median 0.83 — median exempt from the ≥0.84 gate there because a 148dp min chunk quantizes a 281dp column to a single chunk; overflow stays zero-tolerance. Side effect, honestly: AX margin boundary (avail 193>minChunk ~178 at 30pt) now splits into 1-line-per-layer chunks (2113 spreads/31 passages, max 191 chunks/passage, under cap) instead of whole scrollable columns. Not device-verified |
| **Text size setting** | done (slider) | done (build 6) | Astryx Slider 14–24 + A−/A+, persisted per book, re-paginates; demo-text preview |
| Pinyin / English toggles, stacked vs side-by-side | done | done | book-declared settings schema; side-by-side inner columns single-wide only |
| Themes (Neutral/Midnight/Matcha/Wada), book pref + user override | done | done (build 10 shipped, Duo verdict pending, not device-verified) | palettes in native/src/themes.ts (50 color tokens × 4 themes × light/dark — every token the used Astryx surfaces can paint with: body/surface/card/popover/muted/highlight/gray/inverted, text/icons incl. disabled+semantic, accent, borders incl. semantic, status + on-colors, overlays; data/syntax/category tokens no used component reaches stay neutral-base) via withTokenOverrides — Astryx RN has no web defineTheme(), this is its documented equivalent; accentMuted is an alpha tint in all palettes (neutral-dark opaque #474747 put selected-row secondary text at 3.91:1, validator NO-GO; now #f1f1f11a, 4.73:1 on surface); validate.py contrast: 116 pairs/mode (text/icon incl. semantic on every background incl. highlight yellow, selected-row primary/secondary on accentMuted+hover/pressed overlays over surface/body, Badge neutral/info/success/warning/error pairs, onAccent/onError) all ≥4.5:1, worst 4.51 (Midnight-light accent/yellow) |
| Progress / auto-bookmark / bookmarks | done | partial (build 7) | build 6 Bookmarks panel could not add; build 7 Bookmark ¶n add/remove current + list/go/remove; progress in detail sheet only |
| Search in book / Contents | missing | done (build 10 shipped, Duo verdict pending) | search panel (zh/py/en) jump+mark, results capped at 30 with "Showing 30 of N results" count (never silent truncation); contents panel destinations first, then Astryx List/ListItem chapter picker (current chapter selected; panel scrolls to the current chapter on open — measured List offset + average row height, List flows in the panel ScrollView so no ListHandle; not device-verified) |
| Highlights | missing | partial (build 12 shipped, Duo verdict pending, Duo verdict pending) | passage-level (build 9): long-press toggle + Highlights-panel button, backgroundYellow tint, margin marker, persisted, markdown export. Phrase-level (build 12): Highlight phrase in passage menu → Astryx ToggleButton word/character picker (first tap start, second end; zh/en field choice on bilingual), character-range stored per book (books.rangeHighlights), inline backgroundYellow tint combined with entity marks (buildSegments unit-checked and linear — segment-tree overlap + sorted sweep + absent-mark trigram prefilter, NO-GO round 5; continuation chunks tint by exact stored-range ∩ chunk-offset intersection (round 6: repeated phrase tints the picked occurrence, boundary-spanning phrase tints both parts; chunks carry per-field offsets from paginate.ts)), picker capped at 2000 tokens (over-cap passage says so in the sheet, passage highlight still works; tokenize throws by name past the cap instead of building unbounded token buttons), margin marker + panel list/go/remove + export quotes the exact phrase. NOT drag text-selection: RN core Text selectable offers system copy only, no selection-range callback, and Astryx Text/Markdown expose no selection hook (contracts checked) — true drag-selection needs a native module decision. Not device-verified |
| Chapter navigation (multi-chapter) | partial (Ch.1 only) | done (build 10 shipped, Duo verdict pending, not device-verified) | contents jumps to chapter starts from cumulative declared passage counts (chapterStarts/chapterIndexAt, unit-checked); header shows current chapter; jump persists progress; refs are chapter-qualified Ch.N ¶n (chapter-local) in header, search/bookmarks/highlights/annotations/menu panels, bookmark/highlight buttons, and markdown export on multi-chapter books (chapterRef, unit-checked incl. Ch.90 ¶3 + multi-chapter export; single-chapter keeps ¶n, stale refs keep bare ¶n). sanguo meta v3 declares all 120 chapters already in passages.json (3694 passages, counts sum-checked; Ch.90 heading appended to last Ch.89 passage in source import, that passage starts Ch.90); subtitle + contents note label pinyin/English Ch.1 only. Alice/three-kingdoms packages still declare Ch.1 only (their passages.json has no more) |
| Widgets / lock screen | missing | missing | spec'd, not built |
| Anchored Popover for spans | done | partial (build 10 shipped, Duo verdict pending, not device-verified) | Astryx RN Popover checked: trigger is a View-wrapped button control, cannot nest inside inline Text flow without breaking line-breaking/pagination (gate #1), so span card is a Modal anchored to the tap point (above/below by room, clamped, phi width, close button; anchoredPopoverLayout unit-checked) instead of centered. Not the Popover component itself — revisit if Astryx gains an inline-text anchor |
| Font selector | partial | partial (build 13 shipped, Duo verdict pending) | Latin (System/Georgia/Helvetica) + CJK (System/Songti/PingFang) selectors independent, legacy font migrates, estimator fontFactor re-paginates; bundled fonts missing (iOS faces only) |

## Plugins & views (book-declared, capability-based)

| Feature | Web | Native | Evidence / gap |
|---|---|---|---|
| Book settings schema (toggle/segmented/slider) | done | done | Astryx Switch/SegmentedControl/Slider (build 6 slider) |
| Vocab/practice (Three Kingdoms spans) | done | done (build 6) | rail Practice button; drill Reveal/Again/Got-it, trace-over-character pad, dictionary list w/ typographic definitions; stroke-order build 14 shipped (package strokes data; three-kingdoms 5 chars) |
| Annotations (Alice) | done | partial (build 9 shipped, Duo verdict pending) | Citation margin markers + panel (quoted passage, destructive delete right, Go marks passage); markdown export of highlights+annotations+bookmarks (Ch.N ¶n refs on multi-chapter books) via Astryx host share (RN Share sheet incl. Copy; no direct clipboard button — no clipboard module in app); creation still annotations-plugin-gated |
| Entity index / character lookup | partial (Alice entities only; no character sheet/aliases on web) | partial (build 19 candidate, not device-verified) | Alice entities in alice/views/entity-index.json (plain {name,kind,detail}, back-compat). Build 19: sanguo + three-kingdoms 42-character indexes (package data, v7) with aliases/courtesy/pinyin/faction/relations/first-mention; inline name+alias marks in zh/ruby/en → anchored character sheet (faction badge, relationships tap-to-jump, first-mention Go, passage count); Characters rail panel grouped by faction; dictionary alias lookup; schema guarded + capped in package-guard and agent lane. three-kingdoms first mentions only where its Ch.1 text contains the character (7/42). Web parity missing |
| Pinyin layer (sanguo, machine-generated Ch.1) | done (ruby, 2026-12-23) | partial (build 16 candidate) | Per-character RubySegment[] segments in pinyin-layer.json (31/31 Ch.1, alignment validated: concat=passage, 1 reading/hanzi) rendered as <ruby><rt> in web reader via RubyText.tsx/alignPinyin.ts — gifted by Jurmarcus Allen via Konata, generalized from his jisho library. Five drifted passages (p016/p017/p019/p025/p039) were ─/﹔ punctuation tokens in flat py, removed; readings verified unchanged vs heteronym dictionary. Native ruby build 16 candidate: RubyAnnotation per-char cells (0.5 ratio), guard keeps segments, paginate cell-geometry estimate + segment slicing on split, flat-py fallback when segments drift; validator GO round 5; Duo verdict pending. Polyphone errors possible |
| English layer (sanguo Ch.1, 31/31) | done | done | views fetched at install (build 6); no English past Ch.1 — labeled Ch.1 only (build 10) |
| Agent view rendering (declarative JSON) | done | partial (build 15 candidate, not device-verified) | augmentations+settings merged; layout columns not generic; no code/data() views; agent-installed views override book views on collision |
| MCP server (list/packet/passages/install_view/import_epub) | done (local) | n/a | mcp/server.py tested; not shipped in app |
| Agent access in-app (MCP/App Intents) | missing | partial (build 15 candidate) | external lane built: book packet export (meta/settings schema/capped passages/existing views) via share sheet, paste-install view JSON validated against passage IDs (unknown IDs/caps reject by name), per-book namespaced store, install log + rollback + enable/disable kill switch, wired into augmentation/settings/entities merge. In-app MCP/App Intents still missing — native-module decision |
| Custom HTML viewers + client SDK | missing | partial (build 15 candidate) | declarative SDK-contract form only: views/viewer.json {sdkVersion, pages:[passageId/image/text/hotspots]} validated/capped (src/viewer.ts), full-screen Astryx Dialog renderer, host escape + progress + prev/next always present, hotspot tap navigates host progress, invalid viewer falls back to standard frame at install/load; picture-book demo package (original story, generated PNG art) in library.json catalog. Arbitrary HTML/JS viewer + SDK bridge still missing — no WebView dependency exists in the app and none was added; that is a native-module decision |
| Plugin sandbox/permissions/kill switch | missing | partial (build 15 candidate) | declarative JSON only, so no code execution surface; agent views get enable/disable kill switch + rollback + install log; per-capability permission grants still missing |

## Distribution

| Feature | Status | Evidence / gap |
|---|---|---|
| Indie-first: app doesn't sell books, install by URL/QR | done | catalog is a source list, not a store |
| Deep-link install (books://install, books://open) | partial (build 17 shipped, Duo verdict pending) | install links never install/overwrite silently: consent sheet names host/slug/version + new/overwrite/same-version/downgrade relation, Cancel discards; folder packages identified from meta.json before the full download and the download must match the consented slug/version/hash, EPUB targets download+parse (capped/guarded) before the sheet since slug/version are inside the file; loopback (localhost/127.0.0.0/8/::1) exemption only when the slug is not installed (CI simulator seed) — LAN hosts and loopback overwrites/downgrades prompt; links queue behind library load, library changes during the prompt re-prompt; re-validation NO-GO: redirect final URLs are checked at the download layer on every file — loopback exemption requires a loopback final URL, consented installs must land on the consented host (https may not downgrade to http; cover image load is not a download-layer fetch and is not checked). Not device-verified |
| Federated catalogs | partial (build 12 shipped, Duo verdict pending, Duo verdict pending) | user-configurable catalog list persisted (books.catalogs.v1, seeded default, default removable); add by URL (folder/library.json or OPDS feed — .xml/.atom/opds paths kept, body sniffed), remove per catalog, per-source errors isolated, install from any, duplicates offered once. OPDS 1.x Atom + 2.0 JSON (src/opds.ts, pure TS): navigation entries browse in-sheet (Back stack), next-page More, EPUB acquisition entries import via epub.ts, PDF-only entries dropped not offered broken; OPDS search build 14 shipped; auth/indirect-acquisition not supported. NO-GO round 2: raw <entry>/<link> occurrences bounded before parsing (500 entries / 10000 links per page, 256 links/entry; OPDS 2.0 raw publications+navigation likewise, cap error no longer swallowed by the format sniff) and entries paired by single forward linear scan — unclosed-entry/link floods fail fast by name, fixture-timed; NO-GO round 4: OPDS 2.0 JSON shape-guarded throughout — null/non-object publications/navigation/links/images/metadata/authors dropped or defaulted, non-string scalars ignored, rel-as-array honored, parseOpds(null) returns null — never a TypeError, valid entries still parse (fixture-checked); NO-GO round 5: every OPDS href (acquisition/navigation/cover/next, Atom + 2.0) is scheme-allowlisted to http/https after resolution — javascript:/data:/file:/blob: hrefs, entity-encoded or case/whitespace-disguised, are dropped like missing links so a later valid link or navigation fallback still surfaces; install/catalog fetch entry points enforce http/https too; NO-GO round 6: catalog fetches bounded-concurrent (4 catalogs / 8 meta resolutions, was unbounded Promise.all + sequential metas), catalog list capped at 64, stale catalog/browse responses generation-guarded, typeless acquisition/navigation links honored (Atom + 2.0, typeless PDF still dropped), commented/CDATA-quoted entries/links are not markup and do not count toward caps |
| EPUB canonical package (epub-src → book.epub) | done (web build) | native consumes passages.json export, or parses book.epub in-app when a package has no passages.json (build 12 candidate) |
| In-app EPUB import (arbitrary .epub) | partial (build 12 shipped, Duo verdict pending, Duo verdict pending) | Pure-TS ZIP+DEFLATE inflate+CRC, container/OPF/spine, nav/NCX TOC anchors (incl. pending ids on empty elements before the chapter text, percent/entity-decoded fragments, case-variant doc paths) + h1/h2 + 第X回章 chapter starts, XHTML blocks→passages (entities, ruby rt skipped, long-block sentence split), cover-image→data URI (≤1.5MB), deterministic slug from identifier + passage-content hash (round 6: same title/identifier with different text is a different book, same text from any source re-imports to the same slug and keeps progress; a revised edition with changed text imports as its own book), zh/ja/ko→zh field else en, annotations rail declared. No new dependency (validate.py asserts dep set unchanged). Entry points: .epub/extensionless URL, QR, OPDS acquisition, EPUB-only folder package, and Astryx FileInput document picker (accept .epub) — picker carries maxSize=64MB (rejected in-picker) plus a pre-read size guard in pickEpub; picker availability NOT device-verified: it needs Astryx's platform file-picker module, app capabilities list is unchanged ([]), FileInput self-announces unavailable where unlinked and onPickFailure surfaces; URL/QR/OPDS paths do not depend on it. Caps: 64MB file / 192MB uncompressed / 4096 entries / 64MB cumulative spine-processed bytes (repeats counted, checked before decoding) / 16M total passage characters / 250000 passages (AsyncStorage JSON library); inflate output is preallocated at the central directory's declared entry size and aborts by name the moment a stream would write past that budget (lying declared size = zip-bomb, fixture-checked), every ZIP offset/length is bounds-checked before reading (truncations/patched offsets fail named, never RangeError/silent truncation), stored-block NLEN + Huffman oversubscription checked; NO-GO round 5: fixed Huffman tables cached once (was rebuilt per fixed block) and inflate work bounded against declared output — blocks <= declared+1025, symbols (incl. dynamic-header code-length symbols) <= declared+8192 (normal blocks average <=1 symbol/output byte; tiny-block/header floods past that reject by name), empty blocks <=1024 absolute, dynamic blocks <=1024+declared/4096 — empty/tiny/dynamic floods fail fast by name, fixture-timed; downloads stream under caps and timeouts (src/download.ts: EPUB 64MB, catalog/OPDS 4MB + 500 entries/page, meta 2MB, passages 64MB, view 16MB/64 files + 32MB aggregate across all view files incl. index; round 6 timeouts — 30s small / 120s large downloads, XHR timeout+abort on device, AbortController + deadline race on fetch/reader, named timeout error instead of a hung install; XHR download-progress abort on device since RN fetch has no streaming body, fetch-reader cancel where available, picked-file fallback enforces after read; XHR path not device-verified); metadata scanning is token-wise over XML comments/CDATA/PIs/DOCTYPE (round 6: commented rootfile/title/item/EncryptedData and CDATA-quoted tags are not markup, comment text does not leak into titles; unterminated comment/CDATA openers stay literal without rescanning); META-INF/encryption.xml checked — encrypted content/unknown algorithms and rights.xml rejected as DRM by name, IDPF/Adobe font-obfuscation over font files only imports; encrypted entries and non-deflate methods rejected with named errors; NO-GO round 2: no lazy-regex tag pairing anywhere in epub/opds — raw tag occurrences bounded before per-tag work (EncryptedData 4096, nav <a>/NCX navPoint 10000, OPF item/itemref/meta 8192) and paired by single forward linear scans, metadata docs (container/encryption/OPF/nav/NCX) capped 16MB, chapter XHTML scanned in one manual pass (unterminated comment/CDATA/tag floods linear), splitLong windowed; adversarial fixtures timed <2s with named errors in validate.py; NO-GO round 3: case-insensitive entry lookup was a per-get linear scan re-lowercasing every ZIP entry (missing-spine flood: 8000 missing itemrefs × 4000 stored entries ≈4.5s) — now a lowercase map built once, O(1) get (exact match first, first case-variant wins as before); validate.py times the missing-spine flood <2s (real chapter imports, missing items skipped) and a case-mismatched container/OPF/nav/chapters/cover hit with a decoy second case-variant not read; NO-GO round 4: spine amplification bounded — cumulative spine-processed bytes (64MB, repeats counted before decode) and total passage chars (16M, counted before storing) fail by name, tiny-block floods fail while scanning a document, and a repeated document is parsed once (dedupe by resolved entry identity: duplicate itemrefs and ./, case-variant, percent-encoded aliases share one parse; nav alias still skipped as TOC) while its content is still emitted per spine occurrence within the caps, never silently dropped; timed fixtures (8000x markup-heavy chapter -> spine cap, 8000x text-dense chapter -> passage-char cap, 300k tiny blocks, alias repeat content kept) <2s; illustrations build 14 shipped (img passages capped 256/1.5MB each/6MB aggregate raw (base64 counted in passage-char cap, reload-consistent), alt captions; oversized/missing skip with caption), fixed-layout not supported. Evidence: validate.py synthetic EPUB (stored+deflate, TOC chapters, entities, cover, slug stability, CRC-corrupt rejection, inflate-budget/stored/bounds/DRM fixtures, download-cap reader+XHR abort fixtures) + real sanguo book.epub (3755 passages, 109 chapters) and three-kingdoms book.epub (174 passages, 3 chapters); typecheck clean. Not device-verified |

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
- Build 12 shipped to TestFlight 2026-12-23 (validator GO round
  11; commit 028b8a63, run 51414116590; Duo verdict pending): in-app EPUB import (pure-TS unzip/inflate/
  OPF/spine/XHTML, no new dep; URL/QR/OPDS/EPUB-only-package +
  Astryx FileInput picker wired, picker availability not
  device-verified), OPDS 1.x/2.0 catalogs (browse stack, next
  page, EPUB acquisition; no search/auth), phrase highlights
  (word/character ToggleButton picker → character ranges, inline
  tint, export; drag-selection unavailable in RN core, stated).
  Build bumped to 12. Typecheck clean, validate.py ALL PASS
  (synthetic + real EPUBs, OPDS fixtures, phrase units).
  Validator NO-GO round fixed: inflate preallocates at declared
  entry size and aborts past budget before writing (was number[]
  growth to the 192MB cap on a lying header); all downloads
  capped mid-stream (src/download.ts — XHR progress abort on
  device, fetch-reader cancel elsewhere; catalog 4MB/500 entries,
  EPUB 64MB, meta/passages/views capped; picked-file fallback
  enforces after read); META-INF/encryption.xml DRM check added
  (was claimed in the epub.ts header but never read — content/
  unknown-algorithm encryption + rights.xml reject by name,
  font obfuscation imports); ZIP/inflate bounds all named errors
  (EOCD comment-length exactness, central/local offset+length,
  stored NLEN/size, Huffman oversubscription, code-length
  overrun). Fixtures for each in validate.py; typecheck clean,
  validate.py ALL PASS. Validator NO-GO round 2 fixed: quadratic lazy-regex tag pairing replaced by raw-occurrence caps + linear paired scanning (OPDS entry/link, encryption EncryptedData, nav <a>, NCX navPoint, OPF item/itemref/meta; metadata docs 16MB), chapter XHTML single-pass manual scan, FileInput maxSize=64MB + pre-read size guard, aggregate views cap 32MB across index+files; timed adversarial fixtures (floods/unclosed/no-'>') fail fast by name in validate.py. Validator NO-GO round 3 fixed: case-insensitive ZIP entry lookup was a per-get scan re-lowercasing all entries — missing-spine flood (8000 missing itemrefs × 4000 entries, long names) ≈4.5s; lowercase map built once, O(1) get, exact-first/first-variant semantics preserved; validate.py fixtures time the flood <2s and verify a case-mismatched container/OPF/nav/chapter/cover hit (decoy variant unread). Validator NO-GO round 4 fixed: spine amplification — cumulative spine-processed bytes capped 64MB (repeats counted, checked before decoding each document) and total passage characters capped 16M (counted before storing; tiny-block floods also fail while scanning), repeated documents parsed once via dedupe by resolved entry identity (duplicate/aliased/case-variant/percent-encoded references share one parse, content still emitted per spine occurrence within caps, nav alias still TOC-skipped); OPDS 2.0 null/non-object shapes guarded throughout (publications/navigation/links/images/metadata/authors, rel-as-array, parseOpds(null) -> null) instead of TypeError; timed fixtures <2s in validate.py. Validator NO-GO round 5 fixed: fixed Huffman tables cached once (puff-style canonical decode, no per-block table rebuild or per-bit Map lookup) and inflate blocks/symbols/empty/dynamic blocks bounded against declared output (empty fixed/stored floods, 1-byte fixed-block symbol flood, and 1-byte dynamic-block flood fail fast by name; a stream averaging >1 symbol per output byte past 8192 slack is rejected as a tiny-block flood, honestly); buildSegments linear (segment-tree overlap, deduped marks, absent-mark trigram prefilter, sorted range/span sweep — equivalence-checked against the old segmenter, adversarial fixtures timed) + phrase picker token cap 2000 (sheet says so, no silent truncation); library/meta/passages/views JSON shape-guarded in src/package-guard.ts (null/non-object/malformed shapes named or dropped, valid entries parse, real repo packages pass unchanged) with package passage caps matching EPUB import (250k/16M/20k-per-field, aggregate view text); OPDS hrefs scheme-allowlisted http/https (Atom+2.0, acquisition/navigation/cover/next, disguised schemes dropped, valid fallback wins) and install/catalog fetches enforce http/https. Fixtures timed <2s in validate.py; typecheck clean, validate.py ALL PASS.
  Validator NO-GO round 6 fixed: spans indexed by passage once
  (was a span-list filter per passage per pagination/render),
  entity passage counts in one Aho-Corasick pass over the book
  (was entities x passages per render), augmentations + reading-
  minutes prefix sums + search/lookup/occurrences memoized (was
  whole-book rescans per render); update check is a meta-only
  probe (full package only when meta.version is newer — was a
  full re-download of every book per launch/refresh); every
  download carries a timeout (30s small / 120s large, XHR
  timeout+abort, fetch AbortController + deadline race, named
  error); catalog fetches bounded-concurrent (4 catalogs, 8
  meta resolutions; list capped 64) instead of unbounded
  Promise.all + sequential metas; library install/remove/
  update-merge/load serialized through one FIFO queue against
  current state with the storage write inside the queue, update
  merges generation-guarded by slug+base-version, stale
  catalog/browse responses generation-guarded; metadata XML
  scanning token-wise over comments/CDATA/PIs/DOCTYPE
  (commented/CDATA-quoted tags not markup, no comment-text leak
  into titles, unterminated openers literal without rescans,
  mega-tag flood spellings still counted toward raw caps); TOC
  anchor ids pending across empty elements to the next text
  block (section/empty-div/empty-anchor chapters start), with
  decoded fragments + case-variant doc paths; EPUB slug carries
  a passage-content hash (same title/identifier, different text
  = different book; same text any source = same slug); OPDS
  typeless acquisition/navigation links honored (Atom + 2.0,
  typeless/typed PDF still dropped); phrase highlights tint by
  exact range∩chunk-offset (repeated phrase = picked occurrence,
  boundary-spanning = both parts). Fixtures timed <2s in
  validate.py (cap-scale spans/entities/stats, comment floods,
  timeout/concurrency/queue/probe async fixtures); typecheck
  clean, validate.py ALL PASS. Validator NO-GO round 7 fixed:
  aggregate caps across views+meta (entities 50k, augmentations
  250k, settings 128 — per-view caps allowed 2M entities/4096
  settings legally) enforced on install + stored-library load,
  entity/settings/practice/bookmark/highlight/note/catalog/
  chapter lists display-capped with Showing-X-of-Y, inline
  entity marks via trigram candidate index (was every mark x
  every passage); Aho-Corasick dictionary-suffix links with
  seen-stamp early stop, no output copying (suffix-nested
  a/aa/aaa… 629ms→36ms fixture, branchy 3.48s→~0.57s); stored
  per-book user data shape-guarded/capped/deduped on load
  (settings/progress/practice/notes/bookmarks/highlights/
  rangeHighlights/stats/theme — null/wrong-shape crash fixtures
  pass, mergeStats finite) with dirty-key load guards and
  slug-keyed effects (package update no longer resets anchor/
  session, pre-load input survives); search/occurrences scan a
  once-built lowercased index, queries capped 100 chars,
  dictionary lowercase precomputed; margin membership via Sets,
  pagination height cache shared across repaginations (toggle
  re-estimates one passage), slider repagination debounced
  200ms; library aggregate caps (100 books / 64M passage chars)
  + save-then-commit with surfaced errors (no state/storage
  desync); downloads under a global 8-slot semaphore with
  AbortSignal through XHR/fetch, superseded catalog/browse
  generations abort, install dedupe by URL + remove tombstones
  + notice generation, QR/picker in-flight guards; TracePad
  capped/decimated 2000 points, chunked UTF-8/UTF-16/latin1
  decode, cover data-URI length cap, stats exclude background
  time (AppState) and flush only when active, library progress
  batched/cached/guarded. Remote cover images still load via RN
  Image without a byte cap (stated gap). Fixtures in
  validate.py; typecheck clean, validate.py ALL PASS. Not
  device-verified (XHR abort path, picker). Validator NO-GO
  round 8 fixed: inline marks compile to a compact
  Aho-Corasick automaton (one transition Map + typed arrays,
  dictionary-suffix links) scanned per passage in
  O(text+matches) — trigram buckets re-scanned per position
  were 2.9s/passage at 50k shared-trigram marks, now ~1ms
  fixture; entity counts use the same automaton; aggregate
  entity-name cap 500k chars + name ≤200 bounds trie size
  (was 16M name chars/~1GB heap); cover data URIs count toward
  the library aggregate (100 max covers were a 200MB storage
  value passing caps); aggregate setting-options cap 512 +
  segmented settings past 8 options render as Selector (was
  8192 SegmentedControlItems); repagination incremental —
  margin toggle reuses spreads before the changed passage and
  repaginates only the suffix, paginate fast-path skips
  splitPassage for column-fitting passages; dictionary/search/
  minutes indexes build lazily per panel, lookup bounded
  top-20 with true total (no full-match sort per keystroke);
  export capped 5M chars with omitted count; practice/notes/
  highlights Showing labels added; panel cards text-capped
  (maxLines); queued-download timeout starts at enqueue;
  swipe marks progress dirty; stored-view totals roll back on
  drop; spreads reuse keyed on merged identity. Fixtures at
  the round-8 shapes in validate.py; typecheck clean,
  validate.py ALL PASS. Validator NO-GO round 9 fixed:
  incremental repagination boundary backs up until the suffix
  passage is wholly in the suffix (fill-split head in retained
  spread duplicated text on ordinary toggles; equivalence
  fixture concatenates per-field text on all real books);
  cold long-passage pagination bounded (manual token scan with
  early exit, capped height estimates, approx split sizing
  computed once and scaled — 800x20k en/zh cold ~1.8-2.0s
  desktop, was 9.2/19.5s); meta-alone setting-options cap
  enforced in guardMeta + picker renders Selector; stored-load
  cover accounting includes coverUrl + meta/source size so
  excess books drop instead of rejecting the whole library;
  mark/entity-count indexes lazy+cached across panel switches,
  span marks via per-passage AC index, lookup heap top-k,
  export entries built lazily under cap, panel text caps
  completed (search/notes/SpanDetail/highlights), queued
  download deadline includes queue wait, height cache
  invalidates on merged identity. Fixtures in validate.py;
  typecheck clean, validate.py ALL PASS. Not device-verified,
  independent re-validation + Duo verdict pending.
- Build 13 shipped to TestFlight 2026-12-23 (validator GO round 3;
  Duo verdict pending, not device-verified): collections/search/
  sort, justification + reader brightness, daily goal/streak,
  font pairing (validator NO-GO round 1 fixed: prototype-slug
  safety, daily/library pre-load merges, collection cap labels +
  idempotent add).
- Build 14 shipped to TestFlight 2026-12-23 (validator GO round 9;
  Duo verdict pending, not device-verified): OPDS search (Atom
  search link + OpenSearch description + OPDS 2.0 templated link;
  auth still missing), EPUB illustrations (img passages, capped
  data URIs, alt captions; fixed-layout missing), stroke-order
  practice (package strokes on Astryx Vector, three-kingdoms
  天/下/大/义/人), folded Duo library fix (3-across narrow grid,
  scroll padding, smaller top-bar/… buttons), explicit safe-area
  edges (top 16dp floor, bottom inset off), CI iPhone+iPad
  Simulator screenshots (empty library, chrome evidence only).
  Typecheck clean, validate.py ALL PASS incl. build-14 units.
- Build 15 shipped to TestFlight 2026-12-23 (validator GO round 3; run 51448938579; Duo verdict pending, not device-verified) (independent
  validation + Duo verdict pending): sync export/import
  (src/sync.ts pure bundle/parse/merge + store IO; organize-sheet
  Export via share, paste-import with confirm + summary; merge
  semantics documented in sync.ts), external agent lane
  (src/agent.ts packet/parse/install/rollback/enable + guard;
  reader rail Agent panel; enabled views merge into
  augmentations/settings/entities/strokes, agent overrides book),
  declarative picture-book viewer (src/viewer.ts guard/navigation;
  views/viewer.json handled in package install + stored load with
  standard-frame fallback; full-screen Astryx Dialog, host escape,
  progress, hotspot navigation syncing host progress) +
  picture-book/ demo package added to library.json. Build bumped
  to 15 in app.json + package.json. Typecheck clean, validate.py
  ALL PASS incl. build-15 sync/agent/viewer fixtures (merge
  newer/stale, named rejections, packet caps, install/rollback/
  disable, demo viewer guard + hotspot destinations). Validator
  NO-GO round fixed: sync merge caps reject by name instead of
  slicing books/collections/lastOpened/marks (merged bundle
  re-guarded; export discovers retained removed-book slugs via
  tracked index + storage-key enumeration), exportedAt/stats/
  daily/progress sanity clamps + future daily days rejected,
  confirm sheet discloses catalog fetch + settings overwrite,
  missing sort/goal/theme no longer clobber (explicit theme
  'auto' syncs), agent aggregate caps across views matching
  package caps (entities/settings/options/chars/store size,
  combined with book views at install, enforced on reload),
  '__proto__'/reserved view ids rejected + null-prototype
  stores, install-before-load queued behind the load with
  persist-first failure surfacing, half-valid agent views reject
  by name (malformed/unknown-field entries; strokes in contract,
  layout/capabilities rejected). Also: serialized sync import
  with snapshot rollback (best effort — AsyncStorage has no
  transactions), sync timestamp only after a completed share,
  agent setting defaults applied, rollback preserves disabled,
  viewer meta entry honored or rejected, hotspot min size +
  badge label cap, strict sdkVersion, truncated untrusted
  strings in errors, paste over-cap named errors, packet
  truncation flagged in rules + per passage. Validator NO-GO
  round 2 fixed: viewer guard accepts its own stored action
  shape (guard -> JSON -> re-guard roundtrip on the demo
  package fixture-checked; invalid/conflicting actions reject),
  sync presence tracked end-to-end (sortChosen/goalChosen on
  guarded prefs/daily, set by the sort/goal controls and by
  import, preserved across lastOpened/reading updates, legacy
  stored defaults read as unchosen) so the collect path no
  longer mints default sort/goal as choices, first import
  (syncedAt 0) fills missing settings/theme/sort/goal only and
  clobbers nothing set on this device (confirm + summary
  wording say so), export serializes through a size check
  against the 8M import cap before share/timestamp-mark with a
  named error. Residuals: paste edit clears the previewed
  bundle, slug index prunes empty retained slugs on
  export/import, agent views colliding with core reader
  setting ids or empty reject by name. Fixtures for each
  blocking defect in validate.py; typecheck clean, validate.py
  ALL PASS. Not device-verified, independent re-validation +
  Duo verdict pending.
- Remaining, in priority order: drag text-selection + document
  picker device verification (native-module decisions); true
  Astryx Popover if an inline-text anchor lands; widgets
  (native-module/App Group decision); arbitrary HTML viewer +
  SDK bridge (WebView native-module decision); in-app MCP/App
  Intents (native-module decision); automatic sync (user-owned
  store decision); TTS engine (needs native dep decision);
  OPDS auth (credential-storage decision); EPUB fixed-layout.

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
| Font selector, themes, text size | P0 | partial build 13 shipped, Duo verdict pending: font pairing + reader brightness (overlay); spacing/margins build 9; system brightness unavailable in RN/Expo core |
| Highlights + notes export (markdown) | P1 | partial, build 12 shipped, Duo verdict pending (passage + phrase highlights; share sheet, no direct clipboard; drag-selection needs native module) |
| Dictionary lookup beyond book spans | P1 | partial (build 11 shipped, Duo verdict pending) | Dictionary panel (rail/contents/menu/span-card Look up): book vocab+entity entries ranked exact/headword-in-phrase/prefix/substring/definition, plus occurrences of any word in the text with snippets + jump, counts never silently truncated (search cap 20 / browse cap 30 both labeled Showing X of Y — validator NO-GO round); system dictionary NOT available (no RN/Expo core API) and panel says so |
| Line spacing / margins / justification | P1 | partial, build 13 shipped, Duo verdict pending (spacing+margins sliders build 9; Left/Justified alignment build 13, demo+reader, pagination unchanged — justification does not change line count) |
| Reading stats/goals, time-left | P2 | partial (build 11 shipped, Duo verdict pending) | stats panel: progress, time left in chapter + book (one field only, bilingual not double-counted; 350 CJK chars/min, 200 Latin words/min stated rates), today/total reading time + sessions persisted per book (15s flush + on close, loaded-flag guard so a pre-load flush can't clobber stored totals with EMPTY_STATS — validator NO-GO round; today resets local day), reading time in library detail; goals build 13 shipped, Duo verdict pending (daily minutes goal, global today, streak; reminder missing) |
| Sync progress/notes across devices | P2 | partial, build 15 candidate (not device-verified) | versioned JSON bundle (per-book progress/settings/bookmarks/highlights/rangeHighlights/notes/practice/stats/theme + collections/libraryPrefs/dailyReading/catalogs) export via share sheet, paste-import with confirm + result summary; untrusted import shape-guarded/capped with named errors; merge: union marks/notes/practice, furthest progress, stats max/merge, settings/theme/sort/goal imported-wins only when bundle newer than device's last sync timestamp (documented in src/sync.ts). No server/account — bundle moves by hand; automatic sync still missing |
| Read-aloud / TTS, audiobook pairing | P2 | partial (build 11 shipped, honest, Duo verdict pending) | no speech engine in RN/Expo core and no new native dep added, so no audio is claimed: stats panel builds/previews the exact read-aloud queue from current passage (sentence chunks ≤180 chars, per-chunk language with zh fallback past sanguo Ch.1 English), language + rate persisted; panel labeled Not in this build. Audiobook pairing missing |
| Collections/tags/library search+sort | P2 | partial, build 13 shipped, Duo verdict pending (collections per book in detail, search title/author/collection, sort recent/title/author/progress in organize sheet; library page stays minimalist) |
| OPDS / federated catalogs, EPUB import | P1 | partial (build 12 shipped, Duo verdict pending: user catalogs + OPDS browse/acquisition + in-app EPUB import, Duo verdict pending; OPDS search/auth + picker device check missing, see Distribution) |
