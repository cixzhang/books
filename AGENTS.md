# Threadbound Books — guardrails for anyone (human or agent) building here

Quality and working screens over speed. A skeleton shipped fast is a
failure, not progress.

## Rules

1. **Astryx first.** Before building any UI primitive or layout, query the
   Astryx catalog (`astryx component <Name> --props`, or the RN package's
   `src/<Name>/` contract+examples) and use the library component —
   Grid/Layout for layout, Slider/Switch/SegmentedControl for controls,
   BottomSheet/Drawer/Popover for surfaces. Hand-roll only where Astryx
   has no equivalent, and say so (library vs custom) in the delivery.
   Read the hook/component contract before using it; don't guess its model.
2. **Theming compatibility.** Semantic tokens only; no hardcoded colors
   in components (theme definitions excepted). Every surface must work in
   all themes (Neutral, Cindy Midnight, Cindy Matcha, Wada Garden) ×
   light/dark. Theme overrides go on the theme root, nowhere else.
3. **Layout by available space.** Pages layout like an epub: content
   fills the space it has. Validate folded (~360–430dp), unfolded Duo
   (~700–820dp), and wide (≥1024dp). Two-page spread when wide, single
   page folded; never one cavernous column, never fixed passages/page.
4. **Text scaling.** Reader text size is user-configurable and
   re-paginates. Cap Dynamic Type multipliers on reader/chrome text so
   accessibility sizes don't explode layout; check 14pt and 24pt.
5. **No bundled book data.** The app ships empty. Books arrive only by
   installing packages (catalog / URL / QR) onto the device. No passages,
   covers, or book JSON under `native/`. A catalog is an install source,
   never bundled content.
6. **Plugin parity.** A plugin/view that exists on web must exist in
   native or be marked partial/missing in FEATURES.md with the reason.
   Plugin data travels in the book package (`views/*.json`), never
   hardcoded in app or reader code.
7. **Ledger honesty.** FEATURES.md is the ledger: done / partial /
   missing, with evidence. Update it in the same change that moves a
   status. Never claim done without QA evidence (typecheck, layout math
   at named widths, screenshots, device verdict — say which).
8. **Independent validation before ship.** The builder does not
   self-certify. A separate validator runs `native/scripts/validate.py`,
   checks ledger claims against the code, and reports pass/fail before
   a TestFlight dispatch.
9. **QA the gesture, not just the screenshot.** Interactive work
   (paging, drag, sheets) gets exercised, not eyeballed static.
   Device verdict (Cindy's Duo) is the final word; mirror screenshots
   are not device verification — label them as such.
10. **TestFlight is manual.** Dispatch only when a build is ready and
    validated; assign/check Internal Testers after upload.

## Automated checks

`python3 native/scripts/validate.py` (also `npm run validate` in native/,
and CI on push/PR) checks: no bundled book data, Astryx layout/control
usage, no hardcoded colors outside theme defs, pagination math at
folded/unfolded widths × text sizes, plugin package data present and
well-formed, ledger present. Manual checklist: VALIDATION.md.

## Design patterns (Cindy screen review, 2026-12-22 — general rules)

11. **Consistent nav frame.** Every screen uses the same top bar
    (Astryx AppHeader): back/title+context left, actions right
    (refresh/settings). No floating ghost buttons anywhere — every
    button has containment (secondary/primary/destructive, glass in
    the rail). One primary per surface; everything else secondary.
12. **State changes preserve width.** A button that changes on
    interaction (Install → ✓ Installed) keeps its size; swap icon/
    state, not geometry.
13. **No instruction text.** Remove copy that explains interactions;
    make the UX self-explanatory. Empty states are EmptyState, not
    cards. Settings: automatic layout, fewest settings, no
    explanation paragraphs; mark book preference (•) + Auto option.
14. **Reading area is sacred.** Plugins augment content (inline
    marks, margin widgets, images) — never add words in the reading
    area that could be mistaken for content. Annotations surface as
    Citation markers; selected passage is visibly marked on the page.
15. **Never cut off content.** Pagination adjusts to space/text size
    (more pages, split long passages); columns never scroll/clip.
    References are stable line refs (passage IDs, EPUB-anchor style),
    never variable page numbers. Header shows book title + chapter +
    progress.
16. **Discoverable plugin surfaces.** Reader sidebar rail (Apple
    Books-style glass segmented rail): core destinations + buttons
    plugins declare in meta.json `rail:{icon,label,panel}`. Nothing
    important hides behind long-press alone.
17. **Typography differentiates.** Definition / pinyin / sentence /
    translation get distinct type treatments, not one block.
    Destructive actions: destructive variant, right-aligned.

18. **Chrome never overlays content by accident.** AppHeader is
    `placement="inline"` (its default 'screen' is an absolute overlay).
    Layout sizes come from the measured safe-area container, never raw
    window dimensions; the rail strip is reserved before the text
    measure is computed. Validation checks geometry at Duo landscape
    safe size (912×669) incl. rail inset.
19. **Library is minimalist.** Books (cover+title) or empty state only;
    book-shaped add slot opens catalog/URL/QR modal; ⋯ corner menu /
    long-press opens detail (subtitle/progress/remove). No status
    chatter ("Up to date."), no duplicate installed books in catalog,
    fixed-width state buttons, edition subtitles distinguish variants.
20. **Human refs, filled pages.** Raw passage IDs never reach UI
    (¶n line refs); footer never duplicates header; pagination
    fill-splits to use the page (median column fill ≥0.68 validated,
    merged plugin layers included in height estimates).

21. **Gestalt + golden ratio.** Proximity: related controls group with
    tight gaps, groups separated by larger gaps/dividers. Common
    region: cards/sheets/demo are opaque bounded regions. Figure-ground:
    overlays sit on a scrim, content never bleeds through. Proportions:
    popover width phi-capped (<=380dp, never a full-width banner),
    sheet content measure <= width/phi capped 560dp, reader measure
    capped, cover ratio ~0.68. Validation checks the caps.

22. **Paint the full window; rail hugs content.** Root paints theme
    `backgroundBody` behind the safe area (Duo right iOS info/status
    strip + bottom inset must match, never white). Spread measure is
    centered in safe width, not shifted upper-left. Glass rail is an
    Astryx `GlassSurface` capsule, auto-height hugging its buttons —
    never an opaque surface stretched header-to-footer. Fill estimate
    calibrated so columns actually fill (median ≥0.75 validated) while
    never-cutoff remains gate #1.

23. **Safe-area edges are explicit; simulator screenshots in CI.**
    Duo top inset ~0 (status strip right) + large bottom inset made
    top buttons hug the top and the progress bar float (2026-12-23):
    root SafeAreaView is top `maximum` with 16dp floor, bottom `off`
    + 8dp (progress at the bottom), left/right additive. CI boots the real iPhone Duo simulator (xcode-27 runner;
    two displays, screenshot needs --display=1 folded /
    --display=3 unfolded) + iPad, installs/launches/screenshots
    (empty library) — chrome/safe-area evidence only, never a
    device verdict.

24. **Sheet bg is the sheet's; percent is precise; rail doesn't clip.**
    BottomSheet content paints no background of its own — the Astryx
    panel (elevated `backgroundSurface`) is the background; an inner
    `backgroundSurface` ScrollView reads as a container inside the
    sheet (2026-12-25). Reading percent is never integer-rounded
    (¶7 of 3,694 passages is 0.19%, not 0%); derive it from the
    passage index, format with decimals under 10%. Glass rail buttons
    expand while pressed: capsule wider than the buttons, expansion
    padding inside the rail ScrollView (short heights still scroll).

25. **Character lookup + phrase breaks.** Entity aliases are inline
    marks (name/courtesy/title/English all open the same sheet);
    single-character forms never mark. Split cuts prefer sentence >
    clause > word break over mid-phrase at a fill cost, zh boundary
    aligned to en/py; the 16dp passage gap is charged in packing,
    not per passage. validate.py measures boundary quality, drift,
    fill, and overflow together — tune them together, never one
    gate at the expense of another.

26. **Import and augmentation are decoupled (build 20).** A shared
    EPUB/PDF imports with no plugins; an agent augmentation is a
    declarative `threadbound-augmentation` package (target + views)
    stored per book locally and attached later by paste/URL/file/
    deep link — no app update for data in the existing vocabulary,
    ever an eval() lane for code (SPEC sandbox decision). A package
    arriving before its book waits pending and re-validates at
    attach. PDF extraction fails loudly by name (encrypted,
    scanned/image-only, mostly-undecodable) instead of storing
    mojibake an augmentation would anchor to. Slug is
    content-addressed (renaming never orphans progress);
    deep-link augmentation fetches nothing before host consent
    and never fetches private/loopback targets; drift shows
    before consent; pending packages stay listed/deletable and
    notices visible in library + reader (build-20 NO-GO).

27. **Layer coverage is stated, never silent (build 21).** A
    layer covering part of a book (sanguo pinyin/English =
    Chapter 1 of 120) must say so where the reader stands:
    coverage derived from merged passages, header notice +
    jump, toggle descriptions, settings demo from a covered
    passage. An imported copy with no layers is labeled as
    such (title page, Settings, library detail) — same title
    as the catalog edition is not identity. A stored view
    dropped on load strips the package contentHash so the
    probe hash-repairs; version+hash must never vouch for a
    hollow copy. An augmentation restating zh verbatim never
    invalidates py/ruby — only a changed zh does.

28. **One file opens once; Documents is an import lane
    (2026-12-31).** A book + its augmentation ship as ONE
    `.threadbound` bundle (ZIP manifest + book.epub/pdf +
    augmentation.threadbound, src/bundle.ts) — never a pair
    the reader must open in sequence, and never a picker
    whose accept list greys out half the pair (Add-book
    accept covers epub/pdf/threadbound/tbview/zip and is
    multi-select; a legacy pair picked/dropped together
    merges before install). Bytes classify, extension hints:
    bundle ZIP vs legacy JSON augmentation by magic.
    UIFileSharingEnabled + opening-in-place: the Files
    "Threadbound Books" folder (app icon) is the app
    Documents; dropped packages import on launch/foreground
    once per fingerprint with a notice. Astryx FileInput
    has no initial-directory contract — the folder picker
    trigger is the named exception (expo initialUri).

29. **Serial bundles update one book (2027-01-01).** A daily/
    serial bundle declares manifest `update` {bookId, slug,
    sequence, chapters with canonical ids+order}; opening it
    unions chapters into the one stable-slug book (append,
    out-of-order, dedupe), never mints a per-day copy.
    Older sequence never downgrades title/cover/text;
    missing chapters still land. Legacy content-addressed
    duplicates collapse with progress/settings/marks
    migration, never silent deletion. New chapters are
    named in the notice and marked in Contents.

30. **Series stack, duplicates labeled (2027-01-01).**
    Volumes sharing series.id are one stacked library card
    expanding in order with per-volume progress; filtering
    stays flat. Same-title books always show a distinguishing
    label (volume/chapter/subtitle) in the grid — identical
    title + blank cover is an identity collision in the UI
    even when slugs differ.

31. **Per-language text sizes (2027-01-01).** Zh is the base size,
    English independent, pinyin ruby ratio-of-zh or absolute pt;
    per-book settings win over remembered global defaults
    key-by-key. Ruby geometry (cell width, wrap, reserved tap
    line) and the pagination estimator take the same reading
    size — never render one size and estimate another.
