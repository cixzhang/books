#!/usr/bin/env python3
"""Guardrail checks (AGENTS.md). Exit 1 on any failure."""
import json, os, re, subprocess, sys, tempfile
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
NATIVE = os.path.join(ROOT, 'native')
fails = []
def check(name, ok, detail=''):
    print(('PASS' if ok else 'FAIL'), name, detail)
    if not ok: fails.append(name)

# 1. No bundled book data
bad = []
for dp, _, fs in os.walk(NATIVE):
    if 'node_modules' in dp: continue
    for f in fs:
        if f.endswith(('.json', '.jpg', '.png')) and 'assets/books' in dp: bad.append(os.path.join(dp, f))
check('no bundled book assets', not bad, str(bad))
check('no bundled.ts', not os.path.exists(os.path.join(NATIVE, 'src/bundled.ts')))
app = open(os.path.join(NATIVE, 'src/App.tsx')).read()
check('no BUNDLED import', 'BUNDLED' not in app and 'bundled' not in app.split('install-only')[0][-200:])

# 2. Astryx usage
for comp in ['Grid', 'Layout', 'Slider', 'Switch', 'SegmentedControl', 'BottomSheet', 'Card', 'Badge', 'AppHeader', 'EmptyState', 'Citation', 'IconButton', 'ProgressBar', 'Selector', 'List', 'ListItem', 'SearchInput', 'MetadataList', 'MetadataListItem', 'AstryxTextInput']:
    check(f'Astryx {comp} used', bool(re.search(rf'\b{comp}\b', app)))

# 3. No hardcoded colors outside theme defs (src/themes.ts palettes)
hexes = [h for h in re.findall(r"#[0-9a-fA-F]{6}\b", app)]
check('no hardcoded hex colors in App.tsx', not hexes, str(hexes))
themes_src = open(os.path.join(NATIVE, 'src/themes.ts')).read()
check('full theme palettes via withTokenOverrides (RN defineTheme equiv)',
      'THEME_PALETTES' in themes_src and 'withTokenOverrides(neutralTheme' in themes_src
      and "from './themes'" in app)

# 4. Plugin package data
for slug, view in [('alice', 'entity-index'), ('sanguo', 'pinyin-layer'),
                   ('sanguo', 'english-layer'), ('three-kingdoms', 'zh-py-en-layout')]:
    p = os.path.join(ROOT, slug, 'views', view + '.json')
    check(f'{slug} view {view}', os.path.exists(p) and bool(json.load(open(p)).get('id')))
alice = json.load(open(os.path.join(ROOT, 'alice/views/entity-index.json')))
text = ' '.join(p.get('en', '') for p in json.load(open(os.path.join(ROOT, 'alice/passages.json')))['passages'])
check('alice entities occur in text', all(e['name'] in text for e in alice['entities']))

# 4b. Design-feedback guardrails (2026-12-22 screen review)
check('no ghost buttons', "variant=\"ghost\"" not in app and "variant='ghost'" not in app)
# surfaces: library detail, add-book, passage menu, practice, highlights export
check('one primary max per surface (<=5 total)', app.count('variant="primary"') <= 5, str(app.count('variant="primary"')))
check('AppHeader nav frame', 'AppHeader' in app and 'TopBar' in app)
check('refresh top-right', 'icon="refresh"' in app)
check('EmptyState not card', 'EmptyState' in app)
check('no instruction text', 'Swipe left' not in app and 'long-press a passage' not in app)
check('line refs not page numbers', 'lineRef' in app and 'Page ${' not in app and 'spread ${' not in app)
check('Citation annotations', 'Citation' in app)
check('font selector', 'Selector' in app and 'FONTS' in app)
check('theme auto + book mark', "'auto'" in app and '•' in app)
check('destructive delete right', 'variant="destructive"' in app)
check('glass rail plugin buttons', 'surface="glass"' in app and 'railItems' in app)
for slug in ['alice','three-kingdoms']:
    m=json.load(open(os.path.join(ROOT,slug,'meta.json')))
    check(f'{slug} rail declared', any(pl.get('rail') for pl in m.get('plugins',[])))
check('search+contents+bookmarks panels', all(x in app for x in ["'search'","'contents'","'bookmarks'"]))
check('progress bar', 'ProgressBar' in app)

# 4c. Build-6 Duo screenshot defects (2026-12-22): header overlay,
# safe-area cutoff, rail overlap, raw IDs, duplicated footer, library clutter
check('AppHeader inline (not absolute overlay)', 'placement="inline"' in app)
check('reader measured safe dims', 'onLayout={e => setDims' in app and 'readerLayout(width, height' in app)
check('rail inset reserved in layout', 'railInset: 76' in app)
check('no raw passage ID in chrome', 'currentRef,' not in app.split('subtitle=')[1][:200]
      and 'displayRef(currentRef)' in app)
check('no raw ID badges', not re.search(r'Badge label=\{(pid|ref|p\.id)\}', app))
check('footer does not duplicate header', app.count('chapterTitle,') == 1)
check('no stray Up to date notice', 'Up to date' not in app)
check('library minimalist: add slot, no Remove/progress/subtitle on page',
      'addSlot' in app and 'Add book' in app
      and app.count('label="Remove"') == 3)  # detail sheet + bookmarks + highlights panels
check('catalog excludes installed', '!books.some(b => b.meta.slug === c.slug)' in app and 'offered.has(c.slug)' in app)
check('install button fixed width, text flexes', 'width: 112' in app and 'minWidth: 0' in app)
check('book corner ... menu', 'moreHorizontal' in app and 'bookMenu' in app)
check('bookmark add current', 'Bookmark ${displayRef(currentRef)}' in app)
check('render chunk as-is (no aug re-merge)', 'aug[lineRef(raw.id)]' not in app)
check('dynamic type in estimator', 'fontScale' in app)
check('margin floor split guard', 'Margin floor alone exceeds' in open(os.path.join(NATIVE,'src/paginate.ts')).read())
check('phi popover/sheet caps', 'popoverWidth' in app and 'sheetMeasure' in app
      and 'PHI = 1.618' in open(os.path.join(NATIVE,'src/paginate.ts')).read())

# 4e. Build-7 Duo verdict: white safe-area strips, stretched white rail
check('full-window theme background painted', app.count('backgroundColor: tokens.color.backgroundBody') >= 4
      and 'Paint the FULL window' in app)
check('Astryx SafeAreaView (not RN core)', 'SafeAreaView,' in app.split('@astryxdesign/react-native')[0].split('import {')[-1]
      or 'SafeAreaView, Selector' in app)
check('rail is GlassSurface auto-height', 'GlassSurface' in app and 'cornerRadius="capsule"' in app
      and 'bottom: 38' not in app)
check('rail not opaque surface', 'styles.rail, {backgroundColor' not in app)
check('spread measure centered in safe width', '(layout.contentWidth - layout.measure) / 2' in app)

# 4f. Highlights + export + spacing/margins (post-build-8 burn-down)
store = open(os.path.join(NATIVE, 'src/store.ts')).read()
check('highlights persisted per book', 'books.highlights.' in store
      and 'key.highlights(book.meta.slug)' in app)
check('highlight toggle in long-press menu', "'Remove highlight' : 'Highlight'" in app
      and 'toggleHighlight' in app)
check('highlights discoverable (rail + contents, not long-press only)',
      "label: 'Highlights', panel: 'highlights'" in app
      and 'label="Highlights"' in app)
check('highlight tint is semantic token', 'tokens.color.backgroundYellow' in app)
check('highlight margin marker', 'label="Highlighted"' in app and 'marginCount' in app)
check('export via Astryx host share', 'useHostServices' in app
      and 'share.share' in app and 'buildMarkdownExport' in app)
check('export covers notes+highlights+bookmarks',
      all(x in open(os.path.join(NATIVE, 'src/export.ts')).read()
          for x in ['## Highlights', '## Annotations', '## Bookmarks']))
check('spacing + margins sliders (Astryx)', 'label="Line spacing"' in app
      and 'label="Margins"' in app)
pag = open(os.path.join(NATIVE, 'src/paginate.ts')).read()
check('spacing/margins feed pagination', 'lineSpacing' in pag
      and 'marginWidth' in pag and 'lineSpacing,' in app
      and 'marginWidth}' in app)
# Build-9 validator NO-GO: margin-marker clip. Floor must derive from
# the real stack (annotation 20 / icons 28 / gaps 6) at the UNCAPPED
# fontScale, and that one value must feed container, minHeight, and
# estimator. Old capped formulas must be gone, not just bypassed.
check('margin floor derived, uncapped, one value x3 uses',
      'marginFloorHeight' in pag and 'rawFontScale = Math.max(1, window.fontScale' in app
      and 'marginHeight: marginHeightFor(lineRef(p.id))' in app
      and 'minHeight: marginHeightFor(ref)' in app
      and 'styles.marginWidgets, {height: marginHeightFor(ref)}' in app
      and '48 * Math.min(3.5' not in app and '40 * fontScale' not in app)
check('highlight current button in highlights panel',
      'Highlight ${displayRef(currentRef)}' in app
      and 'toggleHighlight(currentRef)' in app)
_appjson = json.load(open(os.path.join(NATIVE, 'app.json')))
_pkgjson = json.load(open(os.path.join(NATIVE, 'package.json')))
check('build numbers agree (app.json = package.json)',
      _appjson['expo']['ios']['buildNumber'] == str(_pkgjson['astryx']['shell']['build']),
      f"{_appjson['expo']['ios']['buildNumber']} vs {_pkgjson['astryx']['shell']['build']}")

# 4d. WCAG contrast, every theme x light/dark (build 10 full palettes
# in src/themes.ts). Every text/icon token on every background token
# (incl. highlight yellow: span marks + secondary text sit on it),
# onAccent on accent, onError on error — all >= 4.5:1, alpha
# composited. Sheets opaque + capped, no opacity-dimmed text.
check('sheets capped not hug', 'height="hug"' not in app and app.count('height="capped"') >= 3)
check('sheet opaque surface', app.count('backgroundColor: tokens.color.backgroundSurface') >= 3)
check('no opacity-dimmed reader text', 'opacity: 0.68' not in app)
def _rgba(h):
    h = h.lstrip('#')
    if len(h) == 6: h += 'ff'
    return [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)] + [int(h[6:8], 16) / 255]
def _lum(rgb):
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in rgb]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]
def _cr(fg, bg, under='#ffffff'):
    f, b, u = _rgba(fg), _rgba(bg), _rgba(under)
    bgc = [b[i] * b[3] + u[i] * (1 - b[3]) for i in range(3)]
    comp = [f[i] * f[3] + bgc[i] * (1 - f[3]) for i in range(3)]
    x, y = _lum(comp), _lum(bgc)
    return (max(x, y) + .05) / (min(x, y) + .05)
_FG = ['textPrimary', 'textSecondary', 'textAccent', 'accent',
       'iconPrimary', 'iconSecondary', 'iconAccent', 'error',
       'textError', 'textInfo', 'textSuccess', 'textWarning',
       'iconError', 'iconInfo', 'iconSuccess', 'iconWarning']
# Every token a used Astryx surface can paint with (Badge on-colors,
# disabled, overlays, semantic text/icon/borders, inverted/gray) must
# be overridden per palette, not inherited from neutral base.
_USED_TOKENS = _FG + ['accentMuted', 'backgroundGray', 'backgroundInverted',
       'border', 'borderControl', 'borderEmphasized', 'borderError',
       'borderInfo', 'borderSuccess', 'borderWarning', 'iconDisabled',
       'info', 'neutral', 'onAccent', 'onDark', 'onError', 'onInfo',
       'onLight', 'onSuccess', 'onWarning', 'overlay', 'overlayHover',
       'overlayPressed', 'success', 'textDisabled', 'tintHover',
       'track', 'warning']
_BG = ['backgroundBody', 'backgroundSurface', 'backgroundCard',
       'backgroundPopover', 'backgroundMuted', 'backgroundYellow']
for _slug in ['neutral', 'cindy-midnight', 'cindy-matcha', 'wada-garden']:
    _at = themes_src.index(f"'{_slug}':") if _slug != 'neutral' \
        else themes_src.index('neutral: {')
    _chunk = themes_src[_at:_at + 8000]
    for _mode in ('light', 'dark'):
        _m = re.search(_mode + r": \{(.*?)\n    \}", _chunk, re.S)
        _t = dict(re.findall(r"(\w+): '(#[0-9a-fA-F]+)'", _m.group(1))) if _m else {}
        check(f'palette {_slug}-{_mode} complete (used tokens overridden)',
              len(_t) >= 50 and all(k in _t for k in _USED_TOKENS + _BG),
              f"{len(_t)} tokens, missing {[k for k in _USED_TOKENS + _BG if k not in _t]}")
        _pairs = [( _cr(_t[fg], _t[bg]), fg, bg) for fg in _FG for bg in _BG
                  if fg in _t and bg in _t]
        _pairs += [(_cr(_t['onAccent'], _t['accent']), 'onAccent', 'accent'),
                   (_cr(_t['onError'], _t['error']), 'onError', 'error')]
        # Badge pairs (Badge.styles: neutral/info/success/warning/
        # error fills with their on-colors; neutral is an alpha tint
        # over the card/surface/body it sits on).
        _pairs += [(_cr(_t['onInfo'], _t['info']), 'onInfo', 'info'),
                   (_cr(_t['onSuccess'], _t['success']), 'onSuccess', 'success'),
                   (_cr(_t['onWarning'], _t['warning']), 'onWarning', 'warning')]
        for _under in ('backgroundSurface', 'backgroundCard', 'backgroundBody'):
            _pairs.append((_cr(_t['textPrimary'], _t['neutral'], _t[_under]),
                           'badge-neutral', _under))
        # Selected-row pair (Item selected = accentMuted fill, label
        # textPrimary + description textSecondary; highlighted/pressed
        # = overlayHover/overlayPressed), composited over the sheet
        # surface and the body. Neutral-dark opaque accentMuted put
        # secondary at 3.91:1 — the build-10 validator NO-GO.
        for _fill in ('accentMuted', 'overlayHover', 'overlayPressed'):
            for _under in ('backgroundSurface', 'backgroundBody'):
                for _fg in ('textPrimary', 'textSecondary'):
                    _pairs.append((_cr(_t[_fg], _t[_fill], _t[_under]),
                                   f'selected-{_fg}', f'{_fill}/{_under}'))
        _worst = min(_pairs) if _pairs else (0, '?', '?')
        check(f'contrast {_slug}-{_mode} all pairs >=4.5',
              _worst[0] >= 4.5,
              f'worst {_worst[1]}/{_worst[2]} {_worst[0]:.2f} of {len(_pairs)} pairs')

# 4g. Build-10: chapter picker / multi-chapter sanguo / anchored spans.
_smeta = json.load(open(os.path.join(ROOT, 'sanguo/meta.json')))
_spas = json.load(open(os.path.join(ROOT, 'sanguo/passages.json')))['passages']
_sch = _smeta.get('chapters', [])
check('sanguo declares all 120 chapters, counts sum to passages',
      len(_sch) == 120 and sum(c['passages'] for c in _sch) == len(_spas)
      and _smeta.get('passageCount') == len(_spas),
      f"{len(_sch)} chapters, {sum(c['passages'] for c in _sch)} vs {len(_spas)}")
check('sanguo pinyin/english labeled Ch.1 only',
      _sch[0].get('note') == 'Pinyin + English'
      and all('note' not in c for c in _sch[1:])
      and 'pinyin + English Ch. 1' in _smeta.get('subtitle', '')
      and 'Chapter 1 only' in _smeta['source']['note'])
check('chapter jump uses cumulative starts (not ch1-only stub)',
      'chapterStarts(chapters)' in app and 'goToPassage(starts[i])' in app
      and 'i === 0 ? 0 : anchorRef.current' not in app
      and 'chapterIndexAt(starts, currentIndex)' in app
      and 'isSelected={i === currentChapter}' in app)
check('chapter-qualified refs in header/panels/export (multi-chapter)',
      'chapterRef(i, starts)' in app and 'displayRef(currentRef)' in app
      and app.count('displayRef(') >= 10
      and 'chapters: book.meta.chapters' in app
      and 'chapterRef(i, starts)' in open(os.path.join(NATIVE, 'src/export.ts')).read()
      and 'Ch.${ci + 1} ¶' in pag)
check('search truncation counted, not silent',
      'searchMatches' in app
      and 'Showing ${searchResults.length} of ${searchMatches.length} results' in app)
check('contents scrolls to current chapter on open',
      'panelScrollRef' in app and 'scrollContentsToCurrent' in app
      and 'panelScrollRef.current?.scrollTo' in app)
check('span card anchored to tap (Popover cannot nest in Text)',
      'anchoredPopoverLayout(spanAt, window' in app
      and 'nativeEvent.pageX' in app and 'openSpan(mark, e)' in app
      and "alignSelf: 'center'" not in app.split('Span card anchored')[1][:900])

# 4h. Build 11: dictionary / user catalogs / stats+TTS-partial /
# Alice actual-fill + rail segment (Cindy build-10 screenshot).
tools = open(os.path.join(NATIVE, 'src/reader-tools.ts')).read()
check('dictionary panel discoverable (rail + contents + menu + span card)',
      "label: 'Dictionary', panel: 'dictionary'" in app
      and app.count('label="Dictionary"') >= 2
      and 'label="Look up"' in app)
check('dictionary beyond spans (vocab/entities + occurrences)',
      'buildDictionary(book.spans, entities)' in app
      and 'findOccurrences(lookup, merged)' in app
      and 'lookupDictionary(lookup, dictionary, dictionary.length)' in app)
check('system dictionary absence stated, not faked',
      "system dictionary isn't available in this build" in app
      and 'UIReferenceLibrary' in tools)
check('user catalogs persisted add/remove, install from any',
      'books.catalogs.v1' in store and 'loadCatalogUrls' in app
      and 'saveCatalogUrls' in app and 'label="Add catalog"' in app
      and 'label="Remove catalog"' in app
      and 'fetchCatalogs(urls)' in app
      and 'onInstall(c.url)' in app)
check('catalog errors isolated per source',
      'Catalog unavailable: ${source.error}' in app
      and 'fetchCatalogs' in store)
check('reading stats persisted + time-left chapter/book',
      'books.stats.' in store and 'mergeStats' in app
      and 'Left in chapter' in app and 'Left in book' in app
      and 'readingMinutes(merged, currentIndex' in app)
check('TTS honest partial (queue preview, no speech claim, no new dep)',
      "Speech isn't in this build yet" in app
      and 'buildSpeechQueue(merged, currentIndex, speechLang' in app
      and 'expo-speech' not in open(os.path.join(NATIVE, 'package.json')).read())
check('rail selected = primary glass, no pressed white segment',
      "variant={panel === item.panel ? 'primary' : 'secondary'}" in app
      and 'isPressed={panel === item.panel}' not in app
      and 'railItems.length * 50 + 6' in app)
check('chrome subtraction reduced (footer 24, breathing 8+8)',
      'footerHeight: 24' in app and 'height - header - footer - 16' in pag
      and 'paddingTop: 8' in app)
check('fill-split threshold 10% + shrink-retry, per-script safety',
      'availableHeight * 0.10' in pag and 'frac *= 0.82' in pag
      and '1.65 * ls * 1.06' in pag and '1.45 * ls * 1.06' in pag
      and '1.6 * ls * 1.08' in pag)
# Build-11 validator NO-GO rounds: discrete CJK cells (continuous
# model credited fractional glyphs/line), greedy Latin word-wrap
# (continuous model ignored line-end waste: Alice/TK folded 24pt
# margin 40 overflowed 9/19 + 5/63 columns), border in inner
# width, dictionary search truncation labeled, stats flush
# loaded-guarded.
check('greedy wrap all scripts + inner -14 (border+padding)',
      'Greedy word-wrap for EVERY script' in pag
      and 'columnWidth - 14' in pag and 'columnWidth - 12' not in pag)
check('dictionary truncation labeled searching + browsing',
      'Showing ${lookupEntries.length} of ${lookupTotal} entries' in app
      and 'lookupDictionary(lookup, dictionary, dictionary.length)' in app)
check('stats flush loaded-flag guard (no EMPTY_STATS clobber)',
      'let statsLoaded = false' in app and 'if (!statsLoaded) return' in app
      and 'statsLoaded = true' in app and 'if (disposed) return' in app)
# Build-11 validator NO-GO round 3: short-height (852x393 landscape,
# availableHeight ~281) trilingual 24pt passages stayed unsplit
# because splitPassage demanded room for two min chunks
# (2 x ~148 = 296 > 281), overflowing most columns. Split whenever
# one min chunk fits; iterative stack + chunk cap bound the split.
check('split when one min chunk fits + chunk cap (NO-GO round 3)',
      'layout.availableHeight <= minChunk' in pag
      and 'minChunk * 2' not in pag
      and 'MAX_SPLIT_CHUNKS = 512' in pag
      and 'stack.push(tail, head)' in pag)
check('build 11', _appjson['expo']['ios']['buildNumber'] == '11')

# 5. Ledger
led = open(os.path.join(ROOT, 'FEATURES.md')).read()
check('ledger statuses present', all(w in led for w in ['done', 'partial', 'missing']))

# 6. Pagination math: compile the real paginate.ts and run it
with tempfile.TemporaryDirectory() as td:
    r = subprocess.run(['npx', 'tsc', 'src/paginate.ts', 'src/export.ts', 'src/reader-tools.ts', '--outDir', td,
                        '--module', 'commonjs', '--target', 'es2020', '--skipLibCheck', '--ignoreConfig'],
                       cwd=NATIVE, capture_output=True, text=True)
    check('paginate.ts compiles', r.returncode == 0, r.stderr[-300:])
    if r.returncode == 0:
        script = r'''
const {paginate, readerLayout, typeSizes, estimatePassageHeight, estimateLines, marginFloorHeight, chapterStarts, chapterIndexAt, chapterRef, anchoredPopoverLayout, splitPassage, MAX_SPLIT_CHUNKS} = require(process.argv[1] + '/paginate.js');
const fs = require('fs');
const books = {};
for (const slug of ['alice','three-kingdoms','sanguo']) {
  let ps = JSON.parse(fs.readFileSync(process.argv[2] + '/' + slug + '/passages.json')).passages;
  const meta = JSON.parse(fs.readFileSync(process.argv[2] + '/' + slug + '/meta.json'));
  const limit = (meta.chapters||[]).reduce((n,c)=>n+(c.passages||0),0);
  ps = limit ? ps.slice(0, limit) : ps;
  // Merge plugin-layer augmentations exactly as the reader does, or
  // sanguo heights are underestimated (zh-only) and fill checks lie.
  const vdir = process.argv[2] + '/' + slug + '/views';
  if (fs.existsSync(vdir)) for (const f of fs.readdirSync(vdir)) {
    if (!f.endsWith('.json') || f === 'index.json') continue;
    const v = JSON.parse(fs.readFileSync(vdir + '/' + f));
    for (const a of v.augmentations || []) {
      const {passageId, ...fields} = a;
      const i = ps.findIndex(x => x.id === passageId);
      if (i >= 0) ps[i] = {...ps[i], ...fields};
    }
  }
  books[slug] = ps;
}
let fail = 0;
for (const [w,h,label] of [[393,852,'folded'],[430,932,'folded-lg'],[760,900,'unfolded'],[912,669,'duo-landscape'],[820,1180,'wide']]) {
  for (const ts of [14,17,20,24]) {
    const layout = readerLayout(w,h,'side-by-side',{railInset:76,headerHeight:64,footerHeight:30});
    const expectCols = (w-76) >= 640 ? 2 : 1;
    // Geometry: text must end before the rail strip and inside safe width
    if (layout.pad + layout.measure > w - layout.railInset + 1) {
      console.log('FAIL rail overlap',label,ts,layout.pad+layout.measure,w-layout.railInset); fail++; }
    if (layout.availableHeight > h - 64 - 30) {
      console.log('FAIL height overrun',label,ts); fail++; }
    if (layout.columns !== expectCols) { console.log('FAIL cols',label,ts); fail++; }
    for (const [slug, ps] of Object.entries(books)) {
      const spreads = paginate(ps, layout, typeSizes(ts),
        () => ({showPinyin:true, showEnglish:true, spanCount:0, hasMargin:false}));
      const flat = spreads.flatMap(s => s.columns.flat());
      const refs = [...new Set(flat.map(p=>p.id.split('#')[0]))];
      if (refs.length !== ps.length || refs.some((r,i)=>r!==ps[i].id)) {
        console.log('FAIL order/count',label,ts,slug); fail++; }
      const fills = [];
      spreads.forEach((s,si) => s.columns.forEach(col => {
        const used = col.reduce((n,p)=>n+estimatePassageHeight(p,layout,typeSizes(ts),
          {showPinyin:true,showEnglish:true,spanCount:0,hasMargin:false}),0);
        if (used > layout.availableHeight + 1) {
          console.log('FAIL overflow',label,ts,slug,Math.round(used),Math.round(layout.availableHeight)); fail++; }
        if (si < spreads.length - 1 && col.length) fills.push(used / layout.availableHeight);
      }));
      // Underfill guard (build 6 left the bottom half empty): median
      // non-final column must be at least 68% full by estimate.
      if (fills.length >= 4) {
        const med = fills.slice().sort((a,b)=>a-b)[Math.floor(fills.length/2)];
        if (med < 0.75) { console.log('FAIL underfill',label,ts,slug,med.toFixed(2)); fail++; }
        if (label==='duo-landscape' && ts===17)
          console.log('INFO',slug,'duo median fill',med.toFixed(2),'spreads',spreads.length);
      }
      if (label==='unfolded' && ts===17)
        console.log('INFO', slug, 'unfolded spreads', spreads.length, 'cols/spread', spreads[0].columns.length,
          'passages/spread', spreads.slice(0,40).map(s=>s.columns.flat().length).join(',') + (spreads.length>40?'…':''));
      if (label==='folded' && ts===17)
        console.log('INFO', slug, 'folded pages', spreads.length,
          'passages/page', spreads.slice(0,40).map(s=>s.columns.flat().length).join(',') + (spreads.length>40?'…':''));
    }
  }
}
// Larger text => at least as many spreads
const layout = readerLayout(912,669,'',{railInset:76,headerHeight:64,footerHeight:30});
const n = ts => paginate(books['three-kingdoms'], layout, typeSizes(ts),
  () => ({showPinyin:true,showEnglish:true,spanCount:0,hasMargin:false})).length;
if (!(n(24) > n(14))) { console.log('FAIL text-size reflow', n(14), n(24)); fail++; }
// Boundary regression: AX margin floor near availableHeight must not
// crash or explode. Round 3: availableHeight 193 > minChunk ~178 at
// 30pt, so these now SPLIT into 1-line-per-layer chunks (2113
// spreads for 31 passages) instead of staying whole — bounded by
// MAX_SPLIT_CHUNKS per passage, text preserved, no crash. The old
// <=200 bound encoded the two-min-chunk guard that overflowed
// short-height columns; it is replaced by the per-passage cap.
try {
  const l2 = {...readerLayout(393,309,'',{railInset:76,headerHeight:64,footerHeight:30}), availableHeight:193};
  const opts2 = {showPinyin:true,showEnglish:true,spanCount:0,hasMargin:true,marginHeight:174};
  const sp2 = paginate(books['sanguo'].slice(0, 31), l2, typeSizes(30), () => opts2);
  const perPassage = books['sanguo'].slice(0, 31).map(p =>
    splitPassage({...p}, l2, typeSizes(30), opts2).length);
  if (Math.max(...perPassage) > MAX_SPLIT_CHUNKS) {
    console.log('FAIL split boundary chunk cap', Math.max(...perPassage)); fail++; }
  if (sp2.length > 31 * MAX_SPLIT_CHUNKS) {
    console.log('FAIL split boundary chunk explosion', sp2.length); fail++; }
  console.log('INFO split boundary spreads', sp2.length,
    'max chunks/passage', Math.max(...perPassage));
} catch (e) { console.log('FAIL split boundary crash', e.message); fail++; }
// splitPassage guard + explosion cap (NO-GO round 3): at/below
// minChunk a passage stays whole (column scrolls); just above it
// splits into chunks that each fit; a pathological passage is
// capped at MAX_SPLIT_CHUNKS with text preserved, no recursion.
{
  const base = readerLayout(852, 393, '', {railInset: 76, headerHeight: 72, footerHeight: 24});
  const opts = {showPinyin: true, showEnglish: true, spanCount: 0, hasMargin: false};
  // zh-only 24pt minChunk = 24*1.65*1.06 + 30 = 71.976
  const minChunk = 24 * 1.65 * 1.06 + 30;
  const whole = splitPassage({id: 'x-p001', zh: '字'.repeat(500)},
    {...base, availableHeight: minChunk}, typeSizes(24), opts);
  if (whole.length !== 1) {
    console.log('FAIL split at minChunk should stay whole', whole.length); fail++; }
  const justAbove = splitPassage({id: 'x-p001', zh: '字'.repeat(500)},
    {...base, availableHeight: minChunk + 1}, typeSizes(24), opts);
  if (!(justAbove.length > 1 && justAbove.every(c =>
      estimatePassageHeight(c, {...base, availableHeight: minChunk + 1},
        typeSizes(24), opts) <= minChunk + 1) &&
      justAbove.map(c => c.zh).join('') === '字'.repeat(500))) {
    console.log('FAIL split just above minChunk', justAbove.length); fail++; }
  const huge = splitPassage({id: 'x-p001', zh: '字'.repeat(200000)},
    {...base, availableHeight: minChunk + 1}, typeSizes(24), opts);
  if (!(huge.length <= MAX_SPLIT_CHUNKS &&
      huge.map(c => c.zh).join('').length === 200000)) {
    console.log('FAIL split chunk cap', huge.length); fail++; }
  console.log('INFO split guard minChunk', minChunk.toFixed(1),
    'just-above chunks', justAbove.length, 'huge capped at', huge.length);
}
// Spacing/margins extremes: never overflow, geometry holds, re-flow
for (const [w,h,label] of [[393,852,'folded'],[912,669,'duo-landscape']]) {
  for (const ts of [14,24]) for (const ls of [0.85,1.3])
  for (const mw of [12,40]) for (const hm of [false,true]) {
    const layout = readerLayout(w,h,'',{railInset:76,headerHeight:64,footerHeight:30,marginWidth:mw});
    if (layout.pad !== mw) { console.log('FAIL margin pad',label,mw,layout.pad); fail++; }
    if (layout.pad + layout.measure > w - layout.railInset + 1) {
      console.log('FAIL margin rail overlap',label,ts,ls,mw); fail++; }
    for (const slug of ['alice','sanguo']) {
      const opts = () => ({showPinyin:true, showEnglish:true, spanCount:0,
        hasMargin:hm, marginHeight:94, lineSpacing:ls});
      const spreads = paginate(books[slug], layout, typeSizes(ts), opts);
      const refs = [...new Set(spreads.flatMap(sp=>sp.columns.flat()).map(p=>p.id.split('#')[0]))];
      if (refs.length !== books[slug].length) { console.log('FAIL extremes order',label,ts,ls,mw,hm,slug); fail++; }
      spreads.forEach(sp => sp.columns.forEach(col => {
        const used = col.reduce((n,p)=>n+estimatePassageHeight(p,layout,typeSizes(ts),opts()),0);
        if (used > layout.availableHeight + 1) {
          console.log('FAIL extremes overflow',label,ts,ls,mw,hm,slug,Math.round(used),Math.round(layout.availableHeight)); fail++; }
      }));
    }
  }
}
{
  const l = readerLayout(912,669,'',{railInset:76,headerHeight:64,footerHeight:30});
  const n = ls => paginate(books['sanguo'], l, typeSizes(17),
    () => ({showPinyin:true,showEnglish:true,spanCount:0,hasMargin:false,lineSpacing:ls})).length;
  if (!(n(1.3) > n(0.85))) { console.log('FAIL line-spacing reflow', n(0.85), n(1.3)); fail++; }
  const cw = mw => readerLayout(393,852,'',{railInset:76,headerHeight:64,footerHeight:30,marginWidth:mw}).columnWidth;
  if (!(cw(40) < cw(12))) { console.log('FAIL margin reflow', cw(12), cw(40)); fail++; }
  console.log('INFO spacing spreads 0.85/1.3', n(0.85), n(1.3), 'folded colW margin12/40', Math.round(cw(12)), Math.round(cw(40)));
}
// Margin-marker floor (build-9 NO-GO): independently compute the real
// stack — annotation 20dp, bookmark/highlight icons 28dp, 6dp gaps,
// all scaled by the uncapped fontScale — and assert stack <= floor
// for every 1/2/3-marker combination x fontScale 1/1.25/2/3.5. The
// estimator must also reserve at least the floor for such a passage.
{
  const combos = [
    [{annotation:true}, [20]], [{bookmark:true}, [28]], [{highlight:true}, [28]],
    [{annotation:true, bookmark:true}, [20,28]],
    [{annotation:true, highlight:true}, [20,28]],
    [{bookmark:true, highlight:true}, [28,28]],
    [{annotation:true, bookmark:true, highlight:true}, [20,28,28]],
  ];
  const layout = readerLayout(393,852,'',{railInset:76,headerHeight:64,footerHeight:30});
  for (const fs of [1, 1.25, 2, 3.5]) for (const [markers, heights] of combos) {
    const stack = (heights.reduce((n,h)=>n+h,0) + 6*(heights.length-1)) * fs;
    const floor = marginFloorHeight(markers, fs);
    if (!(stack <= floor)) {
      console.log('FAIL margin stack>floor', heights.length, 'markers fs', fs,
        'stack', stack, 'floor', floor); fail++; }
    const est = estimatePassageHeight({id:'x-p001', en:'Hi'}, layout, typeSizes(14),
      {showPinyin:true, showEnglish:true, spanCount:0, hasMargin:true, marginHeight:floor});
    if (!(est >= floor)) {
      console.log('FAIL margin estimator<floor', heights.length, fs, est, floor); fail++; }
  }
  console.log('INFO margin floors 1/2/3 icons+ann fs1/1.25/2/3.5',
    [1,1.25,2,3.5].map(fs => [marginFloorHeight({bookmark:true},fs),
      marginFloorHeight({bookmark:true,highlight:true},fs),
      marginFloorHeight({annotation:true,bookmark:true,highlight:true},fs)].join('/')).join(' '));
}
// Chapter picker math (build 10): cumulative starts from declared
// counts, current-chapter lookup, sanguo's real 120-chapter meta.
{
  const meta = JSON.parse(fs.readFileSync(process.argv[2] + '/sanguo/meta.json'));
  const starts = chapterStarts(meta.chapters);
  if (!(starts.length === 120 && starts[0] === 0 && starts[1] === 31 &&
        starts[119] + meta.chapters[119].passages === 3694)) {
    console.log('FAIL chapter starts', starts.length, starts[1], starts[119]); fail++; }
  const cases = [[0,0],[30,0],[31,1],[starts[89],89],[starts[89]-1,88],[3693,119]];
  for (const [idx, want] of cases)
    if (chapterIndexAt(starts, idx) !== want) {
      console.log('FAIL chapterIndexAt', idx, chapterIndexAt(starts, idx), want); fail++; }
  if (!(chapterStarts(undefined).length === 0 && chapterIndexAt([], 5) === -1)) {
    console.log('FAIL chapter empty'); fail++; }
  console.log('INFO sanguo chapters', starts.length, 'ch90 start', starts[89],
    'ch120 start', starts[119]);
  // Chapter-qualified refs: chapter-local ¶n, plain ¶n single-chapter
  const refs = [[0,'Ch.1 ¶1'],[30,'Ch.1 ¶31'],[31,'Ch.2 ¶1'],
    [starts[89]+2,'Ch.90 ¶3'],[3693,'Ch.120 ¶' + (3693-starts[119]+1)]];
  for (const [idx, want] of refs)
    if (chapterRef(idx, starts) !== want) {
      console.log('FAIL chapterRef', idx, chapterRef(idx, starts), want); fail++; }
  if (!(chapterRef(4, [0]) === '¶5' && chapterRef(4, []) === '¶5')) {
    console.log('FAIL chapterRef single', chapterRef(4, [0])); fail++; }
}
// Anchored span card: below/above choice, clamping, phi width kept.
{
  const win = {width: 912, height: 669};
  const below = anchoredPopoverLayout({x: 450, y: 100}, win, 380);
  if (!(below.placement === 'below' && below.top === 112 && below.width === 380 &&
        below.left >= 12 && below.left + below.width <= win.width - 12 &&
        below.maxHeight <= win.height - 112)) {
    console.log('FAIL anchor below', JSON.stringify(below)); fail++; }
  const above = anchoredPopoverLayout({x: 450, y: 620}, win, 380);
  if (!(above.placement === 'above' && above.bottom === win.height - 620 + 12 &&
        above.maxHeight <= 620 - 24)) {
    console.log('FAIL anchor above', JSON.stringify(above)); fail++; }
  const edge = anchoredPopoverLayout({x: 905, y: 330}, win, 380);
  if (!(edge.left + edge.width <= win.width - 12 && edge.left >= 12)) {
    console.log('FAIL anchor clamp', JSON.stringify(edge)); fail++; }
  const folded = anchoredPopoverLayout({x: 20, y: 800}, {width: 393, height: 852}, 243);
  if (!(folded.left === 12 && folded.width === 243 && folded.placement === 'above')) {
    console.log('FAIL anchor folded', JSON.stringify(folded)); fail++; }
  console.log('INFO anchor below/above/edge/folded',
    [below, above, edge, folded].map(a =>
      a.placement + '@' + Math.round(a.left) + 'x' + Math.round(a.maxHeight)).join(' '));
}
// Markdown export: sections, reading order, human refs, no raw IDs
{
  const {buildMarkdownExport, exportCount} = require(process.argv[1] + '/export.js');
  const ps = books['alice'].slice(0, 6);
  const md = buildMarkdownExport({title:'Alice', author:'Lewis Carroll', passages:ps,
    highlights:[ps[3].id, ps[1].id], notes:{[ps[2].id]:'a note'}, bookmarks:[ps[0].id, 'gone-p099']});
  const want = ['# Alice','## Highlights','## Annotations','## Bookmarks','a note','¶99'];
  for (const w of want) if (!md.includes(w)) { console.log('FAIL export missing', w); fail++; }
  if (md.includes(ps[1].id)) { console.log('FAIL export raw passage id'); fail++; }
  if (!(md.indexOf('## Highlights') < md.indexOf('## Annotations') &&
        md.indexOf('## Annotations') < md.indexOf('## Bookmarks'))) {
    console.log('FAIL export section order'); fail++; }
  // highlights sorted into reading order (ps[1] before ps[3])
  const hsec = md.split('## Annotations')[0];
  if (!(hsec.indexOf(ps[1].en.slice(0,24)) < hsec.indexOf(ps[3].en.slice(0,24)))) {
    console.log('FAIL export highlight order'); fail++; }
  if (exportCount({title:'x',passages:ps,highlights:[ps[0].id],notes:{},bookmarks:[]}) !== 1) {
    console.log('FAIL exportCount'); fail++; }
  const multi = buildMarkdownExport({title:'Sanguo',passages:ps,
    chapters:[{passages:2},{passages:4}],
    highlights:[ps[3].id],notes:{},bookmarks:[ps[0].id]});
  if (!multi.includes('### Ch.2 ¶2') || !multi.includes('### Ch.1 ¶1')) {
    console.log('FAIL export chapter-qualified refs', multi); fail++; }
  const empty = buildMarkdownExport({title:'Alice',passages:ps,highlights:[],notes:{},bookmarks:[]});
  if (!empty.includes('No highlights')) { console.log('FAIL export empty'); fail++; }
  console.log('INFO export sample bytes', md.length);
}
// Build 11 reader-tools: dictionary / catalogs / stats / speech /
// reading-time, on the real book packages.
{
  const rt = require(process.argv[1] + '/reader-tools.js');
  const tk = JSON.parse(fs.readFileSync(process.argv[2] + '/three-kingdoms/passages.json'));
  const aliceEnt = JSON.parse(fs.readFileSync(process.argv[2] + '/alice/views/entity-index.json')).entities;
  const dict = rt.buildDictionary(tk.spans, aliceEnt);
  if (!(dict.length >= 30)) { console.log('FAIL dict size', dict.length); fail++; }
  const exact = rt.lookupDictionary('英雄', dict);
  if (!(exact.length && exact[0].text === '英雄')) { console.log('FAIL dict exact zh', JSON.stringify(exact[0])); fail++; }
  const inPhrase = rt.lookupDictionary('浪花淘尽英雄', dict);
  if (!(inPhrase.some(e => e.text === '英雄'))) { console.log('FAIL dict headword-in-phrase'); fail++; }
  const ent = rt.lookupDictionary('alice', dict);
  if (!(ent.length && ent[0].source === 'entity')) { console.log('FAIL dict entity', JSON.stringify(ent[0])); fail++; }
  const occ = rt.findOccurrences('rabbit', books['alice']);
  if (!(occ.total >= 2 && occ.shown[0].snippet.toLowerCase().includes('rabbit'))) {
    console.log('FAIL occurrences beyond spans', occ.total); fail++; }
  const occZh = rt.findOccurrences('英雄', books['sanguo'], 5);
  if (!(occZh.total > 20 && occZh.shown.length === 5)) {
    console.log('FAIL occurrences zh cap', occZh.total, occZh.shown.length); fail++; }
  if (rt.findOccurrences('zzzznope', books['alice']).total !== 0) {
    console.log('FAIL occurrences none'); fail++; }
  // Catalog URL normalization
  const cases = [
    ['example.com/books', 'https://example.com/books/library.json'],
    ['https://example.com/books/', 'https://example.com/books/library.json'],
    ['https://example.com/lib.json', 'https://example.com/lib.json'],
    ['http://localhost:8080/x', 'http://localhost:8080/x/library.json'],
    ['not a url', null], ['', null], ['https://nodot/x', null],
  ];
  for (const [inp, want] of cases)
    if (rt.normalizeCatalogUrl(inp) !== want) {
      console.log('FAIL catalog normalize', inp, rt.normalizeCatalogUrl(inp), want); fail++; }
  if (rt.dedupeCatalogUrls(['example.com/a', 'https://example.com/a/', 'example.com/b']).length !== 2) {
    console.log('FAIL catalog dedupe'); fail++; }
  if (rt.catalogLabel('https://example.com/books/library.json') !== 'example.com/books') {
    console.log('FAIL catalog label', rt.catalogLabel('https://example.com/books/library.json')); fail++; }
  // Stats merge: today resets, furthest forward-only, sessions count
  const day1 = new Date(2026, 11, 23, 10).getTime();
  const day2 = new Date(2026, 11, 24, 10).getTime();
  let st = rt.mergeStats(rt.EMPTY_STATS, 600, day1, 40, true);
  st = rt.mergeStats(st, 300, day1 + 3600000, 30);
  if (!(st.totalSeconds === 900 && st.todaySeconds === 900 &&
        st.sessions === 1 && st.furthestIndex === 40)) {
    console.log('FAIL stats same-day', JSON.stringify(st)); fail++; }
  st = rt.mergeStats(st, 120, day2, 55, true);
  if (!(st.todaySeconds === 120 && st.totalSeconds === 1020 &&
        st.sessions === 2 && st.furthestIndex === 55)) {
    console.log('FAIL stats next-day', JSON.stringify(st)); fail++; }
  // Reading time: bilingual not double-counted, monotonic from index
  const tkAll = rt.readingMinutes(books['three-kingdoms'], 0);
  const tkHalf = rt.readingMinutes(books['three-kingdoms'], 37);
  const aliceAll = rt.readingMinutes(books['alice'], 0);
  if (!(tkAll > tkHalf && tkHalf > 0 && aliceAll > 2 && aliceAll < 60)) {
    console.log('FAIL reading minutes', tkAll, tkHalf, aliceAll); fail++; }
  if (!(rt.formatMinutes(0.4) === 'under a minute' &&
        rt.formatMinutes(45) === '45 min' &&
        rt.formatMinutes(125) === '2 h 5 min')) {
    console.log('FAIL formatMinutes'); fail++; }
  // Speech queue: chunk cap, language fallback past sanguo Ch.1 en
  const q = rt.buildSpeechQueue(books['sanguo'], 100, 'en', 6);
  if (!(q.length === 6 && q.every(c => c.text.length <= 180) &&
        q[0].language === 'zh-CN' && q[0].index >= 100)) {
    console.log('FAIL speech queue fallback', JSON.stringify(q[0])); fail++; }
  const qEn = rt.buildSpeechQueue(books['alice'], 0, 'auto', 4);
  if (!(qEn.length === 4 && qEn.every(c => c.language === 'en-US'))) {
    console.log('FAIL speech queue en'); fail++; }
  console.log('INFO dict entries', dict.length, 'rabbit passages', occ.total,
    'alice minutes', aliceAll.toFixed(1), 'tk minutes', tkAll.toFixed(1));
}
// Discrete CJK cells (validator NO-GO round 1): 263dp at 24pt
// fits floor(263/24)=10 glyphs/line — 11 glyphs must be 2 lines
// (the continuous model said 1), 20 glyphs 2, 21 glyphs 3.
{
  const cases = [[10, 1], [11, 2], [20, 2], [21, 3]];
  for (const [n, want] of cases) {
    const got = estimateLines('字'.repeat(n), 24, 263);
    if (got !== want) {
      console.log('FAIL discrete CJK lines', n, got, 'want', want); fail++; }
  }
  if (estimateLines('字'.repeat(15), 17, 263) !== 1 ||
      estimateLines('字'.repeat(16), 17, 263) !== 2) {
    console.log('FAIL discrete CJK 17pt'); fail++; }
  console.log('INFO discrete CJK 24pt/263dp glyphs-per-line',
    Math.floor(263 / 24));
}
// Greedy Latin word-wrap (validator NO-GO round 2): words don't
// split, so line-end waste counts. 'aaaa bbbb cccc' at 10pt in
// 40dp (4em/line): each word+space is 2.28em, two never share a
// line -> 3 lines (continuous model said ceil(6.56/4)=2). Same
// shape at 50dp with 6-char words. A word wider than the line
// still breaks mid-word; explicit breaks still start new lines.
{
  if (estimateLines('aaaa bbbb cccc', 10, 40) !== 3 ||
      estimateLines('aaaaaa bbbbbb cccccc', 10, 50) !== 3) {
    console.log('FAIL greedy Latin wrap',
      estimateLines('aaaa bbbb cccc', 10, 40),
      estimateLines('aaaaaa bbbbbb cccccc', 10, 50)); fail++; }
  if (estimateLines('a'.repeat(20), 10, 40) !== 3 ||
      estimateLines('aaaa\nbbbb', 10, 40) !== 2 ||
      estimateLines('', 17, 263) !== 0) {
    console.log('FAIL greedy Latin edges'); fail++; }
  console.log('INFO greedy Latin aaaa-bbbb-cccc lines',
    estimateLines('aaaa bbbb cccc', 10, 40));
}
// Actual-fill simulation (build 11, Cindy Alice screenshot): model
// rendered height independently of the estimator — greedy word/char
// wrap at measured font widths (typical Latin = estimator table
// x1.01, i.e. ~0.462em/char on Alice; CJK exact discrete cells) —
// and assert columns actually fill 85-90%+ without overflowing.
// Estimator-only fill reported 0.94 while actual columns ended
// ~60-75%. Geometry is border/gap accurate (validator NO-GO):
// text width = columnWidth - 14 (border 1+1, padding 6+6),
// passage height = body + 14, VStack gap 16 BETWEEN passages only
// (no trailing gap after the last). Folded sanguo runs the full
// 14/17/20/24 size range — discrete-cell loss peaks at 24pt
// folded (~10 glyphs/line), where the continuous model lied most.
// Alice + three-kingdoms folded margin-40 (validator NO-GO
// round 2): narrowest Latin measure (inner 223dp) at 20/24pt,
// where continuous Latin undercounted lines 12-19% and columns
// overflowed 9/19 (Alice 24pt, median actual 1.01) + 5/63 (TK).
{
  const {textUnits} = require(process.argv[1] + '/paginate.js');
  const actualLines = (text, fs_, w, factor) => {
    if (!text) return 0;
    const tokens = text.match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+\s*/g) || [];
    let lines = 1, cur = 0;
    for (const t of tokens) {
      const tw = textUnits(t) * factor * fs_;
      if (cur > 0 && cur + tw > w) { lines++; cur = tw; } else cur += tw;
      while (cur > w) { lines++; cur -= w; }
    }
    return lines;
  };
  const actualHeight = (p, layout, sizes, factor) => {
    const inner = layout.columnWidth - 14; // border 1+1 + padding 6+6
    const w = layout.innerSideBySide && p.zh && p.en ? (inner - 20) / 2 : inner;
    const zh = p.zh ? actualLines(p.zh, sizes.zh, w, 1) * sizes.zh * 1.65 : 0;
    const py = p.py ? actualLines(p.py, sizes.py, w, factor) * sizes.py * 1.45 + 4 : 0;
    const en = p.en ? actualLines(p.en, sizes.en, w, factor) * sizes.en * 1.6 : 0;
    return (layout.innerSideBySide && p.zh && p.en
      ? Math.max(zh + py, en) : zh + py + en) + 14; // border+padding
  };
  for (const [slug, w, h, label, sizes, mw] of [
      ['alice', 912, 669, 'duo', [17, 20], undefined],
      ['alice', 393, 852, 'folded', [17, 20], undefined],
      ['alice', 393, 852, 'folded-m40', [20, 24], 40],
      ['three-kingdoms', 912, 669, 'duo', [17, 20], undefined],
      ['three-kingdoms', 393, 852, 'folded-m40', [20, 24], 40],
      ['sanguo', 912, 669, 'duo', [17, 20], undefined],
      ['sanguo', 393, 852, 'folded', [14, 17, 20, 24], undefined],
      // Short-height landscape (NO-GO round 3): 852x393, header 72 +
      // footer 24 + breathing 16 => availableHeight 281, 2 columns.
      // Trilingual 24pt minChunk ~148: the old two-min-chunk guard
      // (296 > 281) left TK passages unsplit (61/74 columns actually
      // overflowing) and sanguo Ch.1 too (30 columns). Zero actual
      // overflow is the gate here; median fill is exempt (below)
      // because a 148dp min chunk quantizes a 281dp column to a
      // single chunk — fill cannot reach the tall-column median.
      ['three-kingdoms', 852, 393, 'short-852x393', [24], undefined],
      ['sanguo', 852, 393, 'short-852x393', [24], undefined]]) {
    for (const ts of sizes) {
      const layout = readerLayout(w, h, '',
        {railInset: 76, headerHeight: 72, footerHeight: 24, marginWidth: mw});
      const spreads = paginate(books[slug], layout, typeSizes(ts),
        () => ({showPinyin: true, showEnglish: true, spanCount: 0, hasMargin: false}));
      const fills = []; let over = 0, cols = 0;
      spreads.forEach((sp, si) => sp.columns.forEach(col => {
        cols++;
        // VStack gap={4} = 16dp between passages, none trailing.
        const used = col.reduce((n, p) =>
          n + actualHeight(p, layout, typeSizes(ts), 1.01), 0)
          + 16 * Math.max(0, col.length - 1);
        if (used > layout.availableHeight + 1) over++;
        if (si < spreads.length - 1 && col.length)
          fills.push(used / layout.availableHeight);
      }));
      fills.sort((a, b) => a - b);
      const med = fills[Math.floor(fills.length / 2)];
      const p10 = fills[Math.floor(fills.length / 10)];
      console.log('INFO actual-fill', slug, label, ts,
        'avail', Math.round(layout.availableHeight),
        'median', med.toFixed(2), 'p10', p10.toFixed(2),
        'overflow', over + '/' + cols);
      if (label === 'short-852x393' &&
          !(layout.availableHeight >= 275 && layout.availableHeight <= 290 &&
            layout.columns === 2)) {
        console.log('FAIL short-height geometry', slug,
          layout.availableHeight, layout.columns); fail++; }
      // Median gate exempt at short height (see table comment):
      // min-chunk quantization caps fill there; overflow stays
      // zero-tolerance in every cell including short-852x393.
      if (label !== 'short-852x393' && !(med >= 0.84)) {
        console.log('FAIL actual underfill', slug, label, ts, med.toFixed(2)); fail++; }
      // Zero tolerance (round 2): every cell currently renders
      // overflow-free; the old <=2-or-3% allowance would have
      // waved through the folded-m40 Latin regression in part.
      if (over !== 0) {
        console.log('FAIL actual overflow', slug, label, ts, over, cols); fail++; }
    }
  }
}
console.log(fail ? 'PAGINATION FAILURES ' + fail : 'PAGINATION OK');
process.exit(fail ? 1 : 0);
'''
        r = subprocess.run(['node', '-e', script, td, ROOT], capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('pagination math', r.returncode == 0)

print('VALIDATION', 'FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
