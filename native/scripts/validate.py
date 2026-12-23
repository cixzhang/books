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
for comp in ['Grid', 'Layout', 'Slider', 'Switch', 'SegmentedControl', 'BottomSheet', 'Card', 'Badge', 'AppHeader', 'EmptyState', 'Citation', 'IconButton', 'ProgressBar', 'Selector', 'List', 'ListItem']:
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
check('catalog excludes installed', 'available = catalog.filter' in app)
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

# 5. Ledger
led = open(os.path.join(ROOT, 'FEATURES.md')).read()
check('ledger statuses present', all(w in led for w in ['done', 'partial', 'missing']))

# 6. Pagination math: compile the real paginate.ts and run it
with tempfile.TemporaryDirectory() as td:
    r = subprocess.run(['npx', 'tsc', 'src/paginate.ts', 'src/export.ts', '--outDir', td,
                        '--module', 'commonjs', '--target', 'es2020', '--skipLibCheck', '--ignoreConfig'],
                       cwd=NATIVE, capture_output=True, text=True)
    check('paginate.ts compiles', r.returncode == 0, r.stderr[-300:])
    if r.returncode == 0:
        script = r'''
const {paginate, readerLayout, typeSizes, estimatePassageHeight, marginFloorHeight, chapterStarts, chapterIndexAt, chapterRef, anchoredPopoverLayout} = require(process.argv[1] + '/paginate.js');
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
// Boundary regression: AX margin floor near availableHeight must not crash
try {
  const l2 = {...readerLayout(393,309,'',{railInset:76,headerHeight:64,footerHeight:30}), availableHeight:193};
  const sp2 = paginate(books['sanguo'].slice(0, 31), l2, typeSizes(30),
    () => ({showPinyin:true,showEnglish:true,spanCount:0,hasMargin:true,marginHeight:174}));
  if (sp2.length > 200) { console.log('FAIL split boundary chunk explosion', sp2.length); fail++; }
} catch (e) { console.log('FAIL split boundary crash', e.message); fail++; }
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
console.log(fail ? 'PAGINATION FAILURES ' + fail : 'PAGINATION OK');
process.exit(fail ? 1 : 0);
'''
        r = subprocess.run(['node', '-e', script, td, ROOT], capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('pagination math', r.returncode == 0)

print('VALIDATION', 'FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
