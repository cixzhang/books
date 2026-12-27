# Validation — standards checklist

Run by an independent validator (not the builder) before any TestFlight
ship. Automated: `python3 native/scripts/validate.py`. The rest is this
checklist; record pass/fail + evidence per item, don't wave through.

## Automated (validate.py)
- [ ] No bundled book data under native/ (no passages/covers/book JSON)
- [ ] Astryx Grid/Layout/Slider/Switch/SegmentedControl/BottomSheet in use
- [ ] No hardcoded colors in App.tsx outside theme definitions
- [ ] Pagination: 1 column folded, 2 unfolded; columns fill height
      without overflow at text sizes 14/17/20/24; more pages at larger text
- [ ] Plugin packages well-formed (alice entity-index, sanguo layers,
      three-kingdoms agent view); entities referenced exist in text
- [ ] FEATURES.md ledger present with done/partial/missing statuses
- [ ] Typecheck clean (`npm run typecheck`)

## Manual / device
- [ ] Theming: all 4 themes × light/dark — library, reader, settings,
      popover, catalog; no invisible text, no hardcoded-color leaks
- [ ] Layout widths: folded, unfolded Duo, wide — spread vs single page,
      gutter, measure, chrome not overlapping text
- [ ] Text scaling: slider 14→24 re-paginates, place preserved,
      Dynamic Type large doesn't break chrome
- [ ] Plugin contract: book settings render from schema; Alice entities
      tappable inline + index panel; annotations add/delete; sanguo
      pinyin/English layers toggle; practice add/remove
- [ ] Build-21 layer coverage: sanguo Ch.1 shows zh+ruby pinyin+English
      with toggles on; Ch.2+ shows the coverage notice (Chapter 1 only)
      with a working jump back; imported EPUB copy is labeled imported /
      no layers on title page, Settings, and library detail; settings
      demo + toggle descriptions name the covered range
- [ ] Accessibility: labels on icon-ish buttons (Aa, Remove, entities),
      touch targets ≥44dp, contrast in both modes, VoiceOver order sane
- [ ] Install flow from empty: catalog install, URL install, QR install,
      remove + reinstall keeps progress/notes
- [ ] Gestures exercised: swipe paging across spread boundary, fold/
      unfold mid-book keeps place, long-press menu, sheet dismissal
- [ ] Ledger claims spot-checked against code; gaps named, not hidden
- [ ] Design patterns (AGENTS 11–17): nav frame consistent, no ghost
      buttons, one primary/surface, width-preserving state changes,
      no instruction text, sacred reading area, line refs, glass rail
      with plugin buttons, destructive-right, demo labeled

- [ ] Build-7 screenshot regressions: inline header, safe dims, rail reserve, ¶ refs, minimalist library, bookmark add (validate.py automated)
- [ ] Margin markers never clip (build 9): annotation+bookmark+highlight
      stack visible at Dynamic Type up to AX (validate.py asserts
      stack<=floor 1/2/3 markers × fontScale 1/1.25/2/3.5); Highlights
      panel Highlight ¶n current toggles without long-press
- [ ] Build-10 candidate: contents chapter picker jumps to chapter
      starts (sanguo Ch.1/2/90/120), header chapter follows, resume
      after jump; pinyin/English labeled Ch.1 only; span card anchors
      above/below the tap and clamps at edges (folded + unfolded);
      all 4 themes × light/dark on library/reader/settings/span card
      (validate.py automated for palette completeness over used
      tokens + 116 contrast pairs/mode incl. selected-row/Badge,
      chapter math + Ch.N ¶n refs, anchor geometry, full-book
      pagination); contents opens scrolled to current chapter
      (Ch.90/120), search shows Showing-30-of-N count, header/
      panels/export refs chapter-qualified on sanguo
- [ ] Highlights/export/spacing (post-build-8): long-press toggle on/off,
      tint+margin marker in all themes × light/dark, panel go/remove,
      export share sheet markdown (¶ refs, no raw IDs), line-spacing
      85/130% + margins 12/40pt re-paginate with place kept, no cutoff
      at extremes (validate.py automated for math/export)
- [ ] Build-11 candidate: Alice duo/folded columns fill ~85-90%
      actual (not ~60%), progress footer not stranded at bottom,
      rail selected segment is accent glass circle (no white
      segment), rail capsule hugs buttons; dictionary lookup exact/
      phrase/entity/any-word occurrences + jump, system-dictionary
      absence labeled; add/remove catalog (incl. default), bad
      catalog error isolated, install from user catalog, duplicate
      slug offered once; stats time-left chapter/book, today/total
      accumulate across sessions; read-aloud queue preview +
      language/rate persist, no audio claimed (validate.py
      automated for actual-fill sim, dictionary/catalog/stats/
      speech-queue units; NO-GO round 1: discrete CJK cells + inner −14, actual-fill border/gap accurate incl. folded sanguo 14/24, dictionary Showing-X-of-Y searching+browsing, stats loaded-flag guard; NO-GO round 2: greedy Latin word-wrap estimateLines + Alice/TK folded margin-40 20/24pt actual-fill cells overflow 0, median ≥0.84; NO-GO round 3: short-height 852×393 landscape avail ~281 trilingual 24pt overflow 0 TK+sanguo (split when availableHeight>minChunk, not two min chunks; iterative + 512-chunk cap; median exempt there by min-chunk quantization, overflow zero-tolerance))
- [ ] Build-12 candidate: import a real .epub by URL and by QR
      (chapters/contents, cover, resume after re-import keeps
      progress), EPUB-only folder package installs, corrupt/DRM
      epub fails with a named error not a crash; add an OPDS 1.x
      and an OPDS 2.0 catalog, browse sub-feeds + More, install an
      acquisition EPUB, PDF-only entries absent (build 20: PDF-only entries install via pdf.ts, EPUB preferred); document picker
      (Astryx FileInput) either picks a .epub from Files or
      announces unavailable — record which, capabilities unchanged;
      phrase highlight zh + en (first/last tap, overlap merge,
      inline tint in all themes, margin marker, panel go/remove,
      export quotes phrase), passage highlight still works
      (validate.py automated for synthetic+real EPUB parse, OPDS
      fixtures, phrase tokenizer/segments/export, dep set;
      NO-GO round: inflate budget abort preallocated at declared
      size, streaming download caps + catalog 4MB/500-entry cap
      (XHR progress abort on device — verify a >64MB EPUB URL and
      an oversized catalog fail named on the Duo, not hang/OOM),
      encryption.xml DRM rejection with font-obfuscation import,
      ZIP/inflate bounds named errors — all fixture-checked;
      NO-GO round 2: raw tag occurrences bounded + linear paired
      scanning for OPDS entry/link, encryption EncryptedData, nav
      <a>, NCX navPoint (flood/unclosed/no-'>' fixtures timed fast
      with named errors), FileInput maxSize=64MB (verify an
      oversized pick is rejected in the picker on the Duo),
      aggregate views cap 32MB across index+files;
      NO-GO round 3: case-insensitive entry lookup O(1) via
      lowercase map built once (missing-spine flood 8000 missing
      itemrefs × 4000 entries timed <2s, case-mismatched
      container/OPF/nav/chapter/cover hit fixture-checked;
      NO-GO round 4: cumulative spine-processed bytes cap 64MB
      (repeats counted, checked before decode) + total passage
      chars cap 16M (counted before storing; tiny-block flood
      fails while scanning), repeated spine document parsed once
      by resolved-entry dedupe (duplicate/./case-variant/
      percent-encoded aliases, nav alias TOC-skipped) with
      content still emitted per occurrence within caps, OPDS 2.0
      null/non-object shapes guarded (no TypeError, valid
      entries parse) — 8000x repeated-chapter floods, 300k
      tiny blocks, alias-repeat and OPDS null fixtures timed
      <2s in validate.py;
      NO-GO round 5: fixed Huffman tables cached once + inflate
      blocks/symbols/empty/dynamic blocks bounded vs declared
      output (empty fixed/stored, 1-byte fixed symbol, and
      1-byte dynamic floods fail named; verify a real .epub
      still imports on the Duo), buildSegments linear
      (many ranges/marks/absent/duplicate marks timed) + phrase
      picker cap 2000 tokens (over-cap passage shows the cap
      notice, passage highlight still works), library/meta/
      passages/views shape guards + package passage caps
      (250k/16M/20k-per-field; malformed JSON named or dropped,
      real packages unchanged), OPDS href scheme allowlist
      http/https (javascript:/data:/file: acquisition/nav/
      cover/next dropped, valid fallback installs) — fixtures
      timed <2s in validate.py;
      NO-GO round 6: spans index map + entity counts single
      Aho-Corasick pass + memoized augmentations/stats prefix
      (cap-scale fixtures timed; verify a large-span/entity
      package opens and the entity panel counts without a hang
      on the Duo), meta-only update probe (unchanged book
      downloads meta.json only on refresh — verify no full
      re-download), download timeouts 30s/120s named (verify a
      stalled catalog/EPUB URL fails named on the Duo, not
      hangs), catalog concurrency bounded 4/8 + list cap 64,
      serialized library mutations + generation guards (install
      during refresh, remove during probe — no resurrection or
      lost install), XML comments/CDATA in metadata (commented
      rootfile/EncryptedData/entry ignored), TOC pending anchor
      ids (empty-element anchor starts its chapter), slug
      content hash (same title/id different text = two books,
      same file re-import keeps progress), OPDS typeless
      acquisition/navigation (typeless PDF absent then, honored build 20), phrase
      continuation offsets (repeated phrase tints the picked
      occurrence across a page split, boundary-spanning phrase
      tints both chunks) — fixtures timed <2s in validate.py;
      NO-GO round 7: aggregate entity/augmentation/settings
      caps + display-capped lists (Showing X of Y), AC
      suffix-nested/branchy timed fixtures, stored user-data
      crash shapes guarded + dirty-load input survives, search/
      mark indexes + 100-char query cap, margin Sets + height
      cache + slider debounce, library caps + save-failure
      rollback (state matches disk), download semaphore/abort
      + install dedupe/remove-tombstone, trace cap, background
      stats excluded — verify on Duo with a large package,
      rapid catalog add/remove/browse, double-tap install,
      remove during reinstall; NO-GO rounds 8-9: AC marks
      shared-trigram fixture, cover/options/entity-name
      aggregate caps incl. meta alone + stored load,
      incremental repagination text equivalence on real books,
      cold long-passage pagination timed, lazy/cached panel
      indexes, export lazy cap)

- [ ] Build-13 candidate: library search/sort/collections (organize
      sheet; page stays books-only; assign/remove collection in
      detail; filter count honest), Left/Justified alignment,
      reader brightness dims page not rail, Latin+CJK font pairing
      re-paginates without cutoff, daily goal progress/streak
      accumulate across books (validate.py automated for
      library-tools units)

- [ ] Build-14 candidate: OPDS catalog with search link shows
      Search box, results browse/install; EPUB with illustrations
      renders images contain-fit with captions, no cutoff;
      practice stroke-order animates + Replay (validate.py
      automated for opds/epub/guard units)

- [ ] Build-15 candidate: sync export (share completes before the
      sync timestamp records; dismissed share leaves it unchanged;
      removed book's retained notes/progress are in the bundle),
      paste-import confirm discloses catalog fetch + settings
      overwrite, merge keeps furthest progress/union marks, a
      future-dated or over-cap bundle rejects by name with nothing
      imported; agent packet export, paste-install a valid view
      (augmentations/settings/entities/strokes apply, defaults
      show), half-valid/unknown-passageId/`__proto__` views reject
      by name, install immediately on reader open (before load)
      keeps previously installed views, disable + rollback stays
      disabled, aggregate-cap install rejects by name; picture
      book opens full-screen, hotspots navigate + sync progress,
      escape/Standard reader always present, invalid viewer
      package falls back to the standard frame (validate.py
      automated for sync/agent/viewer units + NO-GO fixtures;
      NO-GO round 2: viewer stored roundtrip guard->JSON->
      re-guard on the demo package, collect path omits unchosen
      default sort/goal while chosen defaults sync, first
      import fills missing only, over-cap export fails by name
      before share — verify on Duo: install picture-book,
      relaunch, viewer still opens; export from a fresh install
      and first-import it on a device with settings set)

- Build 20 (share-in/PDF/augmentation): on Duo, Files → share an
  EPUB and a text PDF → Open in Threadbound appears, book installs
  and opens, re-share keeps progress; share a scanned PDF and an
  encrypted PDF → named refusals, nothing installed; share a
  .threadbound package for an installed book → consent sheet names
  titles/source/target, Attach applies it; share one for a book
  not yet imported → saved pending, import the book, open it,
  augmentation attaches; books://augment?url= consent + redirect
  refusal; Agent panel URL/file attach preview + warnings; PDF
  outline chapters, header/footer stripping, and CJK PDF zh field
  on real-world files (extraction quality is the open risk).
  Validator NO-GO round (automated fixtures in validate.py):
  renamed/retitled PDF keeps content-addressed slug; incremental
  trailer last Root/Info + ObjStm revision order; outline /A
  GoTo + named/indirect destinations; unresolved-font/control/
  symbol/Differences mojibake counted, DecodeParms array aligned,
  dropped-page note named; recursion depth caps named errors
  (page tree/content/outline/name tree/dest chain/dict/JSON);
  pending augmentations listed + deletable in Library, notices
  visible over library and in reader; augment consent guarded
  (mutual exclusion, library-change re-prompt), drift shown
  pre-confirm, books://augment fetch-consent sheet before any
  download and private/loopback targets refused by name.
  Residual round (automated fixtures in validate.py, 198 checks):
  lexical object/trailer scanning (string/comment spellings do
  not hijack), indirect-/Length stream boundaries (A3/A4/A5/X1:
  length object before/after, dangling/wrong/missing/lying
  length, fake endstream+endobj + fake length object in stream
  data), private-spelling classification incl. fec0::/10,
  localhost.localdomain, broadcasthost, ip6-localhost, and
  local-use NAT64, share-in mutual exclusion, OPDS ledger rows.
  Follow-up blockers (automated fixtures in validate.py):
  incremental stale length-before vs real length-after
  (post-boundary candidate preferred), signed +123 length
  direct and indirect, private classification for home.arpa,
  .internal, ff00::/8 multicast, and 2001:2::/48 benchmarking.
  PDF blocker rounds (automated timed/slug fixtures in
  validate.py): ObjStm monotonic/2N/aggregate bounds,
  memoized arbitrary tail gaps, linear ToUnicode/XMP;
  round 2: endstream-overflow EOF watermark + indexOf and
  gap-scan byte budgets (revisions-before candidates),
  XMP liGt/CDATA memoization, inline-font resources cache,
  Differences entry cap; round 3: shared indirect Resources
  font-cache identity, comment-interior candidate jump-ahead,
  overflow examination budget charged once, budget-cut
  indirect-/Length stream degrades instead of throwing;
  indirect name objects for /Differences glyph names
  (unresolved refs still advance the code), /Type
  /ObjStm//XRef (xref trailer + /Encrypt ride on it),
  /Filter//DecodeParms reference chains with parms
  alignment, outline action /S (indirect /GoToR skips);
  later-ObjStm fixpoint (container /Type//Filter/
  /DecodeParms//N//First compressed in or revised by a
  later ObjStm, twelve-deep chain, cache-poisoning
  predecessors), Differences indirect-integer resets,
  DecodeParms + ObjStm /N//First indirect integers;
  stale-success revision (expanded container re-expands
  on /N 1->2 and /First wrong->right, contributions
  removed/fall back when /Type//Filter//First revise
  away, settle removal on unresolved dependency) and
  junk-retry budget starvation (pairs + decoded-stream
  budgets charged once per container/stream revision;
  junk retries with no-wake controls); dependency-cycle
  oscillation timed (mutual /Type revision re-applying
  a 2000-object contribution set per cycle charges the
  wake budget per number touched, degrades fast);
  decode-plan quadratic timed (2000 null filter/parms
  slots single attempt + parms-flip cycle; 32-entry
  cap, memoized one-pass parms ints, plan work
  charged) and distinct-stream aggregate evasion
  timed (10x60MiB junk streams success/failure,
  decode work charges aggregate once per revision
  incl. failures, remaining aggregate bounds inflate,
  book stays readable); non-Flate decoder floods timed
  (RunLength distinct x10, ASCII85 'z' chain cap,
  RunLength chain x5 summed stage work), dense
  paragraph join timed (2MiB single-paragraph
  content), downstream parse floods timed (10x60MiB
  content pages + readable page, 60MiB XMP; 32MB
  aggregate parse budget, dropped pages named);
  adjacent floods timed (TJ kern x100k, ASCII85
  group flood + distinct x3, ASCIIHex distinct x6,
  predictor Columns=1 x3, 60MiB literal / 30MiB hex
  string, (a)Tj/name/operator token floods,
  metadata title flood — readable page preserved).
  On Duo additionally: rename a shared PDF in Files, re-share →
  same book, progress kept; waiting-augmentation Delete removes
  it; augment link to a LAN address refuses with no fetch.
