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
