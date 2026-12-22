# Books native (iOS, Astryx RN + Expo)

Reader frame per ../SPEC.md. **Books are data, not code**: a book package is
`meta.json` (+ EPUB/passages + cover) in the same folder format as the web repo.

- Bundled: `scripts/sync-books.py` scans `../*/meta.json`, parses each book's
  `epub-src` XHTML into `assets/books/<slug>.json` + `src/bundled.ts` registry.
  Add a book folder to the repo, re-run, done — no app changes.
- Install by URL: Library → Add book by URL fetches `<url>/meta.json`
  (validated), `<url>/passages.json`, `<url>/cover.jpg`; stored on-device.
  The two demo books install from https://books-coral-eight.vercel.app/<slug>/
- Updates: `meta.json` carries `version`; on launch/library refresh the app
  checks each installed book's source and swaps in a newer package in place.
  Progress/practice/notes keyed by slug+passageId survive (IDs stable).
- No keys, no server, no demo mode. Bundle `com.cixzhang.books`, Team RPDHFJLN9A.

## TestFlight
`.github/workflows/native-ios.yml` mirrors Starlog: push/PR = unsigned build;
manual dispatch with `testflight=true` archives + uploads (needs repo secrets
ASC_KEY_ID, ASC_ISSUER_ID, ASC_PRIVATE_KEY, APPLE_TEAM_ID — same values as
starlog repo — and an App Store Connect app record for com.cixzhang.books).

## v1 simplifications (honest)
- Passages parsed at sync/install time from XHTML/passages.json, not a full
  in-app EPUB unzip+spine renderer yet; structure is passage-ID/span based.
- Span popover is a modal card (Astryx Popover anchoring on RN TBD);
  settings panel is BottomSheet (Drawer equivalent on touch).
- Slider settings use −/+ steppers; widgets not yet; theme applies app-wide
  (per-book theme slug read from meta, picker later).
