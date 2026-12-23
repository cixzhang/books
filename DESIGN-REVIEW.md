# Design review — build 6 Duo screenshots (2026-12-22) → proposed build 7

Reviewed every screen, not just the two screenshots. Status: proposed
build 7 implemented locally, Screen Review mocks updated for Cindy's
annotation BEFORE TestFlight dispatch.

## Root causes (reader screenshot)
1. AppHeader default `placement="screen"` is an absolute overlay; content
   never inset itself → title/subtitle rendered over chapter heading/pinyin,
   back button floated disconnected. Fix: `placement="inline"` everywhere.
2. Reader sized from raw window dimensions; Duo right safe inset (~39dp)
   pushed column 2 off-screen/under rail. Fix: measured container inside
   SafeAreaView; rail strip (76dp) reserved before measure computed.
3. Pagination height estimate safety 1.28 + chrome over-subtraction →
   bottom half empty. Fix: 1.18, measured header/footer, fill-split flow
   (head of next passage fills remaining strip, epub-like). Duo landscape
   median column fill now 0.90 by estimate (validate.py).
4. Raw passage ID `pg-header-p009` in header/footer/panels. Fix: human
   line refs (¶9) in all chrome; IDs internal only; validation greps for it.
5. Footer duplicated header chapter/ref/%. Fix: footer is progress bar only.

## Library (screenshot 2) → minimalist
- Page shows books or empty state only: cover + title, intentional
  whitespace, grid uses full safe width (minWidth 148, max 6).
- Book-shaped dashed add slot in grid → modal: catalog (not-yet-installed
  only, edition subtitles distinguish 三国演义 bilingual vs 三國志演義
  Gutenberg), URL, QR. Install buttons fixed 112dp, text flexes/truncates
  (no "Installe/d" wrap, no misplaced check).
- ⋯ menu corner of each book (also long-press) → detail sheet: subtitle,
  author, progress (only if >0), Open primary, Remove destructive right.
- No stray "Up to date.", no pink Remove/progress bars/subtitles on page.

## All-screen review
| Screen | Finding | Proposed build 7 |
|---|---|---|
| Library empty | card + multiple primaries (old) | add slot only |
| Library grid | left-half grid, oversized covers, clutter | full-width grid, cover+title, ⋯ corner |
| Add/catalog | duplicates installed, wrap, inconsistent widths | modal, uninstalled only, fixed-width Install |
| Book detail | didn't exist; Remove on page | ⋯/long-press sheet |
| Title page | nav/instructions | inline header, rail reserved, no instructions |
| Reader folded | header overlay risk, raw refs | inline header, ¶ refs, fill-split |
| Reader spread | overlap/cutoff/underfill/rail over text | safe dims + rail reserve + fill 0.90 |
| Reader Alice | annotation/settings discoverability | Citation + rail (build 6, recheck) |
| Settings | demo/language/layout/theme/font | build 6 fixes; recheck in mocks |
| Long-press menu | ghost buttons, no marker | contained + marked passage; bookmark add also in Bookmarks panel (bug: panel couldn't add) |
| Bookmarks | couldn't add one | "Bookmark ¶n" add/remove current, list, Go, Remove |
| Practice | unclear purpose | drill + trace + dictionary (stroke-order still partial) |
| Notes | destructive placement, annotation sense | destructive right, Go highlights in book |
| Span popover | typography | headword/pinyin/definition/context distinct; anchored still partial |
| Search/Contents | raw ID badges | ¶ refs |

## Guardrails added
AGENTS 18–20; validate.py: inline header, measured dims, rail geometry,
raw-ID grep, footer-duplication, library minimalism, catalog exclusion,
fixed install width, ⋯ menu, bookmark-add, Duo-landscape (912×669 safe)
geometry + median fill ≥0.68 + merged-layer heights.

## Settings / contrast / Gestalt (follow-ups)
- Settings sheet was translucent + oversized (hug to 92% + inner 78%
  scroll), title cut, demo/badge/labels low contrast over bleeding text.
  Fix: capped opaque sheets, solid demo, info badge, pinyin token color
  (no opacity). WCAG audit automated in validate.py: all themes
  (Neutral/Midnight/Matcha/Wada × light/dark) primary/secondary/accent
  on body/surface ≥4.5:1 — all pass; matcha/midnight accents darkened.
- Entity popover was full-width banner. Gestalt + golden ratio:
  popover phi-capped ≤380dp centered, sheet measure ≤width/phi ≤560dp,
  proximity grouping, common-region opaque cards, figure-ground scrim.
- Bookmark bug: panel could not add. Now Bookmark ¶n add/remove current.
- Gate #1: no cutoff/overflow/overlap ever. Height estimate is an
  upper bound (Latin 0.54em, passage padding subtracted, ×1.18);
  validated Duo 912×669 safe, folded/unfolded/wide, 14–24pt, merged
  layers; median fill 0.90 at Duo landscape.
