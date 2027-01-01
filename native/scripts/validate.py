#!/usr/bin/env python3
"""Guardrail checks (AGENTS.md). Exit 1 on any failure."""
import json, os, re, shutil, subprocess, sys, tempfile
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
for comp in ['Grid', 'Layout', 'Slider', 'Switch', 'SegmentedControl', 'BottomSheet', 'Card', 'Badge', 'AppHeader', 'EmptyState', 'Citation', 'IconButton', 'ProgressBar', 'Selector', 'List', 'ListItem', 'SearchInput', 'MetadataList', 'MetadataListItem', 'AstryxTextInput', 'FileInput', 'ToggleButton']:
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
# Build 19 character lookup: sanguo (traditional, 120 ch) +
# three-kingdoms (simplified, Ch.1) entity indexes. Data is
# package data, computed first appearances, relations resolving
# inside the index, no alias claimed by two characters, no
# single-character mark forms (備 alone would underline the page).
for _slug in ('sanguo', 'three-kingdoms'):
    _meta = json.load(open(os.path.join(ROOT, _slug, 'meta.json')))
    _idx = json.load(open(os.path.join(ROOT, _slug, 'views/index.json')))
    _view = json.load(open(os.path.join(
        ROOT, _slug, 'views/entity-index.json')))
    _ents = _view['entities']
    _passages = json.load(open(os.path.join(
        ROOT, _slug, 'passages.json')))['passages']
    _by_id = {p['id']: (i, p) for i, p in enumerate(_passages)}
    _starts, _at = [], 0
    for _ch in _meta.get('chapters', []):
        _starts.append(_at); _at += _ch['passages']
    def _chapter_of(i):
        lab = None
        for j, st in enumerate(_starts):
            if i >= st: lab = _meta['chapters'][j]['title']
        return lab
    _forms = {}
    _collision = []
    for _e in _ents:
        for _f in [_e['name']] + _e.get('aliases', []):
            if _f in _forms: _collision.append(_f)
            _forms[_f] = _e['name']
    _fa_ok = True
    for _e in _ents:
        _fa = _e.get('firstAppearance')
        if not _fa: continue
        if _fa['passageId'] not in _by_id: _fa_ok = False; break
        _i, _p = _by_id[_fa['passageId']]
        _zh_forms = [_e['name']] + [a for a in _e.get('aliases', [])
                                    if any('\u2e80' <= c <= '\uffff'
                                           for c in a)]
        if not (any(f in _p.get('zh', '') for f in _zh_forms) or
                any(f in _p.get('en', '')
                    for f in [_e.get('englishName', '')] +
                    _e.get('aliases', []))):
            _fa_ok = False; break
        if _fa.get('chapterLabel') != _chapter_of(_i):
            _fa_ok = False; break
        # It is the FIRST such passage, not just a containing one.
        for _q in _passages[:_i]:
            if any(f in _q.get('zh', '') for f in _zh_forms) or \
               any(f in _q.get('en', '')
                   for f in [_e.get('englishName', '')] +
                   _e.get('aliases', [])):
                _fa_ok = False; break
    check(f'{_slug} character index data (42, fields, rail, views)',
          35 <= len(_ents) <= 45
          and all(e.get('kind') == 'character' and e.get('detail')
                  and e.get('englishName') and e.get('pinyin')
                  and e.get('faction') and e.get('aliases')
                  and e.get('relations') for e in _ents)
          and 'entity-index.json' in _idx['views']
          and any(pl.get('rail', {}).get('label') == 'Characters'
                  and pl['rail'].get('panel') == 'entities'
                  and pl['rail'].get('icon') == 'users'
                  for pl in _meta.get('plugins', []))
          and _meta.get('version', 0) >= 7,
          f"{len(_ents)} entities")
    check(f'{_slug} aliases unique, >=2 chars, relations resolve',
          not _collision
          and all(len(f) >= 2 for f in _forms)
          and all(r['name'] in _forms
                  for e in _ents for r in e['relations']),
          str(_collision))
    check(f'{_slug} first appearances exist, first, chapter-labeled',
          _fa_ok and (_slug != 'sanguo' or
                      all('firstAppearance' in e for e in _ents)),
          f"{sum(1 for e in _ents if 'firstAppearance' in e)}/"
          f"{len(_ents)} with firstAppearance")
check('character sheet + alias marks wired (zh/ruby/en)',
      'CharacterSheet' in app and 'buildEntityMarks' in app
      and 'marksInText(entityMarkIndex(), p.zh!)' in app
      and "label: entityPanelTitle" in app
      and 'resolveEntity' in app
      # First mention, not appearance: the computed passage is
      # the first containing the name/alias, which may precede
      # the character actually appearing on stage.
      and 'First mention' in app
      and 'First appearance' not in app)
# Dictionary cache keyed by entities as well as book: an
# agent-installed entity view must refresh the dictionary
# (validator NO-GO build 19).
check('dictionary cache keyed by book + entities',
      'dictionaryRef.current?.entities !== entities' in app)

# 4b. Design-feedback guardrails (2026-12-22 screen review)
check('no ghost buttons', "variant=\"ghost\"" not in app and "variant='ghost'" not in app)
# surfaces: library detail, add-book, passage menu, practice, highlights export
# surfaces: detail Open, add-book Install, save annotation, export,
# practice Got-it, save phrase highlight (build 12), sync Import and
# merge, install agent view, picture-book Next (build 15)
# +1 build 17 NO-GO: deep-link install consent sheet primary.
# +1 build 20 NO-GO: augmentation fetch-consent sheet primary
# (attach sheet primary was already counted in the 12).
check('one primary max per surface (<=13 total)', app.count('variant="primary"') <= 13, str(app.count('variant="primary"')))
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
      and app.count('label="Remove"') == 4)  # detail + bookmarks + highlights + phrase highlights
check('catalog excludes installed', 'installedSlugs.has(c.slug)' in app and 'offered.has(c.url)' in app)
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
# Build 18: pressed glass buttons expand past their bounds; the rail
# must not clip them (capsule wider than buttons, expansion padding
# inside the ScrollView so short heights still scroll).
check('rail press expansion not clipped',
      'width: 64' in app and 'railItems.length * 50 + 14' in app
      and 'padding: 10' in app
      and "overflow: 'visible'" in app.split('rail: {position')[1][:200])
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
      and 'm.set(ref, marginHeightFor(ref))' in app
      and 'marginHeight: marginMap.get' in app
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
# Cindy 2026-12-25: sheet content must not paint its own container;
# Astryx BottomSheet panel (elevated backgroundSurface) is the bg.
check('sheet content transparent (no inner backgroundSurface container)',
      app.count('backgroundColor: tokens.color.backgroundSurface') == 1)  # add-book slot only
check('no opacity-dimmed reader text', 'opacity: 0.68' not in app)
# Tap-to-reveal freeze/wedge (2027-01-01): paging FlatList
# mounts a 3-spread window (default 21 mounted hundreds of
# ruby cells per spread, every tap rerendered all), reveal
# updates reach cells via extraData, reveal fires on
# touch-down before gesture negotiation can cancel it.
check('tap pinyin no freeze/wedge (window+extraData+pressIn)',
      'windowSize={3}' in app and 'extraData={revealedWords}' in app
      and 'onPressIn: () => {' in app and 'onResponderTerminate' in app
      and 'const hasWordStart = segments.some' in
        open(os.path.join(NATIVE, 'src/ruby.ts')).read())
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
      'searchTotal' in app
      and 'Showing ${searchResults.length} of ${searchTotal} results' in app)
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
      and 'findOccurrences(lookup, merged, 20, searchIdx)' in app
      and 'lookupDictionaryWithTotal(lookup, dictionary, 20)' in app)
check('system dictionary absence stated, not faked',
      "system dictionary isn't available in this build" in app
      and 'UIReferenceLibrary' in tools)
check('user catalogs persisted add/remove, install from any',
      'books.catalogs.v1' in store and 'loadCatalogUrls' in app
      and 'saveCatalogUrls' in app and 'label="Add catalog"' in app
      and 'label="Remove catalog"' in app
      and 'fetchCatalogs(urls, ctl.signal)' in app
      and 'onInstall(entry.url, entry.kind)' in app)
check('catalog errors isolated per source',
      'Catalog unavailable: ${source.error}' in app
      and 'fetchCatalogs' in store)
check('exact restore anchor, no ¶16->¶15 flip (build 22)',
      'spreadIndexForPassage(spreads, passageIndex)' in app
      and 'goToPassage(anchorRef.current, false)' in app
      and 'programmaticPageRef' in app
      and 'if (!progressLoaded) return;' in app
      and 'spreadRef' in app)
check('progress history + JIT translation request (build 22)',
      'recentReadingDays(stats.days' in app
      and 'buildTranslationRequest' in app
      and 'label="Export translation request"' in app
      and 'readingProgressInfo()' in app)
check('reading stats persisted + time-left chapter/book',
      'books.stats.' in store and 'mergeStats' in app
      and 'Left in chapter' in app and 'Left in book' in app
      and 'readingMinutesBetween(minutesPrefix, currentIndex' in app)
check('TTS honest partial (queue preview, no speech claim, no new dep)',
      "Speech isn't in this build yet" in app
      and 'buildSpeechQueue(merged, currentIndex, speechLang' in app
      and 'expo-speech' not in open(os.path.join(NATIVE, 'package.json')).read())
check('rail selected = primary glass, no pressed white segment',
      "variant={panel === item.panel ? 'primary' : 'secondary'}" in app
      and 'isPressed={panel === item.panel}' not in app
      and 'railItems.length * 50 + 14' in app)
check('chrome subtraction reduced (footer 24, breathing 8+8)',
      'footerHeight: 24' in app and 'height - header - footer - 16' in pag
      and 'paddingTop: 8' in app)
check('fill-split threshold 10% + shrink-retry, per-script safety',
      'availableHeight * 0.10' in pag and 'capFrac' in pag
      and '1.65 * ls * 1.06' in pag and '1.45 * ls * 1.06' in pag
      and '1.6 * ls * (1.08' in pag)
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
      and 'lookupDictionaryWithTotal(lookup, dictionary, 20)' in app)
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
check('build 25 candidate (library completion % + done badge)',
      _appjson['expo']['ios']['buildNumber'] == '25')
check('library completion % + done badge (2027-01-01)',
      'bookCompletion' in app and 'seriesCompletion' in app
      and 'doneBadge' in app and 'New chapter' in app
      and 'Map<string, BookPackage>' in app
      and 'comp.started && !comp.done' in app
      and 'editionMismatchRef' in app
      and 'progressEpoch' in app
      and 'pendingResets' in app
      and 'lastProgressReset.slug' in app
      and 'resetEpoch === undefined' in app)
# Build 16: native ruby pinyin. Segments ship in the sanguo
# package; guard must keep them, reader renders per-char cells,
# paginate estimates with ruby.ts geometry (never cutoff).
_ruby = open(os.path.join(NATIVE, 'src/ruby.ts')).read()
_guard = open(os.path.join(NATIVE, 'src/package-guard.ts')).read()
check('native ruby (segments guarded, rendered, estimated)',
      'guardRubySegments' in _guard and 'segments: ruby.segments' in _guard
      and 'RubyAnnotation' in app and 'validRubySegments(p)' in app
      and 'RUBY_RATIO = 0.5' in _ruby
      and 'estimateRubyLines' in pag and 'sliceRubySegments' in pag
      and 'react-native' not in _ruby)
# Build 17: same-version content repair. Ruby segments reached
# sanguo at meta.version 4 (already installed on device), so the
# version-only probe never re-downloaded. Packages now carry a
# contentHash (canonical meta excluding the hash field itself +
# passages+views; scripts/package-hash.py is the one definition,
# native recomputes it over downloaded bytes), the probe repairs
# on hash drift at equal version, package JSON is cache-busted,
# the detail sheet has a manual Update, splits align zh/py/en at
# one boundary, and CI seeds the simulator reader via deep link.
# NO-GO round: deep-link installs need a consent sheet (host/
# slug/version, loopback-new-slug exemption only), the update
# merge guard compares version+hash+source+generation, the
# probe requires the download to match the meta promise and
# persists attempts, manual Update refuses downgrades, zh
# overrides drop segments regardless of py, and the CI seeded
# screenshots are gated (existence/size/non-blank/reader-diff).
import importlib.util as _ilu
_spec = _ilu.spec_from_file_location(
    'package_hash', os.path.join(ROOT, 'scripts/package-hash.py'))
_pkghash = _ilu.module_from_spec(_spec); _spec.loader.exec_module(_pkghash)
_pkg_metas = {slug: json.load(open(os.path.join(
    ROOT, slug, 'meta.json')))
    for slug in ('sanguo', 'three-kingdoms', 'alice',
                 'picture-book')}
_pkg_min_version = {'sanguo': 7, 'three-kingdoms': 7,
                    'alice': 3, 'picture-book': 2}
check('build17 package versions + contentHash fresh (all packages)',
      all(_pkg_metas[slug].get('version', 0) >=
          _pkg_min_version[slug]
          and _pkg_metas[slug].get('contentHash') ==
          _pkghash.package_hash(slug)
          for slug in _pkg_metas),
      str({k: (v.get('version'), v.get('contentHash'))
           for k, v in _pkg_metas.items()}))
# Canonical meta formatting must match JS JSON.stringify
# (package-hash.ts) or on-device recompute would reject every
# package whose meta carries such a number.
check('canonical meta JS number/string formatting',
      _pkghash.canonical_meta_bytes(
          {'b': 1, 'a': [1.0, 0.1, 1e21, 1e-7, 1e16, 0.000001,
                         '天', None, True],
           'contentHash': 'f' * 64}) ==
      '{"a":[1,0.1,1e+21,1e-7,10000000000000000,0.000001,'
      '"天",null,true],"b":1}'.encode('utf-8'))
# Re-validation NO-GO: lone surrogates. Well-formed
# JSON.stringify escapes them (\\ud800); Python json.dumps
# emitted them raw (CESU-8), so publisher and device hashed
# different bytes. _js_string mirrors JSON.stringify: lone
# surrogate escaped in value AND key, adjacent pair combined
# to the astral character. The JS fixture below asserts the
# identical canonical string + framed hash from TS.
check('canonical meta lone-surrogate JS string formatting',
      _pkghash.canonical_meta_bytes(
          {'slug': 'x', 'title': 'a\ud800b',
           '\udc00k': '\ud83d\ude00', 'pair': '\U0001F600',
           'ctl': '\x01\x7f\u2028"\\'}) ==
      ('{"ctl":"\\u0001\x7f\u2028\\"\\\\",'
       '"pair":"\U0001F600","slug":"x",'
       '"title":"a\\ud800b","\\udc00k":"\U0001F600"}'
       ).encode('utf-8'))
_wf = open(os.path.join(
    ROOT, '.github/workflows/native-ios.yml')).read()
_seed = open(os.path.join(
    ROOT, 'scripts/ci-seeded-reader.sh')).read()
_tools17 = open(os.path.join(NATIVE, 'src/reader-tools.ts')).read()
check('build17 repair: hash probe, cache-bust, manual update, '
      'aligned splits, deep-link seed',
      'hashRepair' in _tools17
      and 'mergeAugmentations' in _tools17
      and 'contentHash' in _guard
      and 'cacheBust: true' in store
      and 'forceUpdatePackage' in store
      and "'Updating…' : 'Update'" in app
      and 'parseDeepLink' in app and 'Linking' in app
      and 'splitFieldsAligned' in pag
      and 'sanguo-reader' in _seed
      and 'books://install?url=' in _seed
      and 'ci-seeded-reader.sh' in _wf)
check('build17 NO-GO: consent sheet, full merge guard, attempt '
      'persistence, downgrade refusal, hash recompute, CI gate',
      'deepLinkNeedsConsent' in _tools17
      and 'isLoopbackUrl' in _tools17
      and 'pendingLink' in app
      and 'Install ${pendingLink.title}?' in app
      and 'pendingLink.host' in app
      and 'pendingLink.slug' in app
      and 'pendingLink.version' in app
      and 'Replace with older version' in app
      and 'baseHash' in _tools17 and 'baseSource' in _tools17
      and 'baseGeneration' in _tools17
      and 'installGeneration' in store
      and 'guardUpdateAttempts' in _tools17
      and 'books.updateAttempts.v1' in store
      and 'recordUpdateAttempt' in store
      and 'manualUpdateRefusal' in store
      and 'packageContentHash' in store
      and 'contentHash mismatch' in store
      and 'fetchPackageMeta' in store
      and 'check-sim-shots.py' in _seed
      and 'skipping seeded shots' not in _wf
      and 'sanguo-reader-display$D.png" || true' not in _wf
      and os.path.exists(os.path.join(
          ROOT, 'scripts/check-sim-shots.py')))
# Re-validation NO-GO (4 defects): (1) CI gate distinguishes
# reader from consent sheet via relaunch+books://open/sanguo
# reopen shots, trigger paths cover alice/picture-book/
# scripts, and the TestFlight job runs the seeded gate
# before archive/upload; (2) deterministic content errors
# record a probe attempt, only transient network/timeout/5xx
# retry unrecorded; (3) download layer surfaces the final
# URL and deep-link installs enforce loopback-final /
# consented-same-host on every file; (4) canonical hash
# lone-surrogate agreement (fixture above + JS below).
_dl17 = open(os.path.join(NATIVE, 'src/download.ts')).read()
_tf = _wf.split('\n  testflight:\n')[1]
check('re-validation NO-GO: reopen gate, trigger paths, '
      'TestFlight seeded gate, attempt classification, '
      'redirect final-URL policy',
      'books://open/sanguo' in _seed
      and 'simctl terminate' in _seed
      and 'sanguo-reopen' in _seed
      and all(f'"{p}"' in _wf for p in (
          'alice/**', 'picture-book/**', 'scripts/**'))
      and _wf.count('"alice/**"') == 2
      and _wf.count('"picture-book/**"') == 2
      and _wf.count('"scripts/**"') == 2
      and 'ci-seeded-reader.sh' in _tf
      and _tf.index('ci-seeded-reader.sh') <
          _tf.index('Archive (unsigned')
      and 'isTransientUpdateError' in _tools17
      and 'deepLinkFinalUrlCheck' in _tools17
      and 'deepLinkFinalUrlCheck' in app
      and 'finalUrlCheck' in _dl17
      and 'responseURL' in _dl17
      and 'finalUrl' in _dl17
      and 'finalUrlCheck' in store
      and 'httpDownloadError' in store)
# Final NO-GO defect 2: (a) transient classification is typed
# kind/status only — no message/name substring fallback for
# untrusted filenames ("network error.json", "HTTP 503.json")
# to impersonate a transient failure (adversarial probe matrix
# in the JS fixtures below); (b) optional-file failures throw
# regardless of contentHash — views index / listed view (and
# passages/book.epub/declared viewer) non-ok throws before
# the hash-missing gate, thrown network/timeout errors are
# not caught into a fallback, and no
# noteTransient/transientFailure swallow remains in store.ts
# (store imports AsyncStorage, so wiring is source-checked;
# the predicates + classifier are fixture-checked in JS).
# Residual: the fallback gate is integer 400-499 ONLY
# (isOptionalFileMissingStatus), not merely non-5xx — the
# old transient-only gate let 302/0/600 fall back as if the
# file were missing. Every optional site must gate on
# !isOptionalFileMissingStatus(...) into httpDownloadError,
# and no isTransientHttpStatus gate may remain in store.ts.
check('final NO-GO defect2 + residual: typed-only transient '
      'classification, optional-file fallback integer '
      '400-499 only, other non-ok throws',
      'network request failed' not in _tools17.lower()
      and 'DownloadAborted' not in _tools17
      and 'isTransientHttpStatus' in _tools17
      and 'isOptionalFileMissingStatus' in _tools17
      and 'isTransientHttpStatus' not in store
      and store.count('isOptionalFileMissingStatus') == 6
      and all(f'!isOptionalFileMissingStatus({v}.status)'
              in store for v in
              ('pRes', 'eRes', 'idxRes', 'vRes', 'viewerRes'))
      and 'noteTransient' not in store
      and 'transientFailure' not in store
      and store.index(
          '!isOptionalFileMissingStatus(pRes.status)') <
          store.index("'passages.json missing'")
      and store.index(
          '!isOptionalFileMissingStatus(idxRes.status)') <
          store.index("'views/index.json missing'")
      and store.index(
          '!isOptionalFileMissingStatus(vRes.status)') <
          store.index('views/${f} missing'))

# NO-GO 6b: CI screenshot gate actually gates. Synthetic
# library/reader shots: a diverse reader differing from the
# library passes; blank, identical-to-library, and missing
# reader shots fail the checker (nonzero exit).
def _write_bmp(path, w, h, pixel):
    row = ((24 * w + 31) // 32) * 4
    body = bytearray()
    for y in range(h - 1, -1, -1):  # bottom-up
        line = bytearray()
        for x in range(w):
            r, g, b = pixel(x, y)
            line += bytes((b, g, r))
        line += b'\0' * (row - len(line))
        body += line
    header = b'BM' + (54 + len(body)).to_bytes(4, 'little') + \
        b'\0\0\0\0' + (54).to_bytes(4, 'little') + \
        (40).to_bytes(4, 'little') + \
        w.to_bytes(4, 'little', signed=True) + \
        h.to_bytes(4, 'little', signed=True) + \
        (1).to_bytes(2, 'little') + (24).to_bytes(2, 'little') + \
        b'\0' * 24
    open(path, 'wb').write(header + body)
def _sim_shots_case(reader_pixel, drop=None, reopen_pixel=None):
    td = tempfile.mkdtemp()
    for display in (1, 3):
        for name, pixel in (
                (f'iPhone-Duo-display{display}',
                 lambda x, y: (250, 250, 248) if (x + y) % 97
                 else (200, 200, 200)),
                (f'sanguo-reader-display{display}', reader_pixel),
                (f'sanguo-reopen-display{display}',
                 reopen_pixel if reopen_pixel is not None
                 else reader_pixel)):
            if name == drop:
                continue
            open(os.path.join(td, name + '.png'), 'wb').write(
                b'\x89PNG\r\n\x1a\n' + b'\0' * 20000)
            _write_bmp(os.path.join(td, name + '.bmp'),
                       1200, 1500, pixel)
    try:
        r = subprocess.run(
            [sys.executable,
             os.path.join(ROOT, 'scripts/check-sim-shots.py'), td],
            capture_output=True, text=True)
        return r.returncode
    finally:
        # ~190MB of synthetic BMPs per validate run leaked into
        # /tmp (512MB tmpfs) until validate itself died ENOSPC.
        shutil.rmtree(td, ignore_errors=True)
_reader_px = lambda x, y: ((x * 7 + y * 13) % 256,
                           (x * 3 + y * 29) % 256,
                           (x * 11 + y * 5) % 256) \
    if (x // 9 + y // 14) % 3 else (245, 240, 230)
_library_px = lambda x, y: (250, 250, 248) if (x + y) % 97 \
    else (200, 200, 200)
check('sim-shot gate passes diverse reader+matching reopen, '
      'fails blank/identical/missing/consent-sheet',
      _sim_shots_case(_reader_px) == 0
      and _sim_shots_case(lambda x, y: (255, 255, 255)) != 0
      and _sim_shots_case(_library_px) != 0
      and _sim_shots_case(_reader_px,
                          drop='sanguo-reader-display3') != 0
      and _sim_shots_case(_reader_px,
                          drop='sanguo-reopen-display1') != 0
      # Consent sheet: first shot diverse + differs from the
      # library (old gate passed this), but nothing installed,
      # so relaunch+open lands on the library.
      and _sim_shots_case(_reader_px,
                          reopen_pixel=_library_px) != 0
      # Reopen shows a different diverse screen than the
      # seeded shot: not the same reader reproduced.
      and _sim_shots_case(
          _reader_px,
          reopen_pixel=lambda x, y: ((x * 5 + y * 3) % 256,
                                     (x * 17 + y) % 256,
                                     (x + y * 7) % 256)) != 0)

# 4i. Build 12: in-app EPUB import / OPDS / phrase highlights.
# No new dependency (native or JS): unzip/inflate/XML are pure TS in
# src/epub.ts + src/opds.ts; document picking is Astryx FileInput
# (platform picker where linked, self-announced unavailable where
# not — capabilities list is unchanged, so picker availability is
# NOT device-verified and the ledger says partial).
_deps = set(_pkgjson['dependencies'])
check('dependencies pinned (expo-file-system added 2026-12-31 Documents folder)',
      _deps == {'@astryxdesign/react-native',
                '@astryxdesign/react-native-expo',
                '@react-native-async-storage/async-storage',
                'babel-preset-expo', 'expo', 'expo-camera',
                'expo-file-system', 'react', 'react-native'}, str(sorted(_deps)))
_epub = open(os.path.join(NATIVE, 'src/epub.ts')).read()
_opds = open(os.path.join(NATIVE, 'src/opds.ts')).read()
check('epub import pure TS (zip+inflate+OPF/spine/XHTML)',
      all(x in _epub for x in ['export function unzip',
          'export function inflate', 'export function parseEpub',
          'META-INF/container.xml', 'crc32'])
      and 'react-native' not in _epub and 'react-native' not in _opds)
check('epub install paths (URL/QR sniff, folder book.epub, OPDS, file)',
      'isEpubBytes' in store and "base + 'book.epub'" in store
      and 'EPUB-only install not yet supported' not in store
      and 'FileInput' in app
      and 'accept=".epub,.pdf,.threadbound,.tbview,.zip,' in app
      and 'isMultiple' in app
      and 'UIFileSharingEnabled' in open(os.path.join(NATIVE, 'app.json')).read()
      and 'classifyPickedFile' in app and 'mergeAugmentationIntoPackage' in app
      and 'scanDocuments' in app and 'onPickFailure' in app)
check('epub update check skips re-download',
      "pkg.sourceKind === 'epub'" in store)
check('opds catalogs (atom+json sniff, browse stack, next page)',
      'parseOpds' in store and 'parseOpdsAtom' in _opds
      and 'parseOpdsJson' in _opds and 'openBrowse' in app
      and 'backBrowse' in app and 'label="Browse"' in app
      and 'label="More"' in app
      and 'placeholder="Catalog or OPDS URL"' in app)
check('phrase highlights (picker, range store, inline tint, export)',
      'books.rangeHighlights.' in store
      and 'label="Highlight phrase"' in app
      and 'label="Save phrase highlight"' in app
      and 'tokenizeForSelection' in app and 'buildSegments' in app
      and 'addRangeHighlight' in app
      and 'rangeHighlights' in open(os.path.join(NATIVE, 'src/export.ts')).read())
_dl = open(os.path.join(NATIVE, 'src/download.ts')).read()
check('inflate budget abort, preallocated at declared size',
      'new Uint8Array(expectedSize !== undefined' in _epub
      and 'deflate output exceeds declared entry size' in _epub
      and 'ensure(len); // budget abort before the back-reference copy' in _epub
      and 'const out: number[]' not in _epub)
check('streaming download caps + catalog cap (build 12 NO-GO)',
      all(x in _dl for x in ['MAX_CATALOG_BYTES = 4 * 1024 * 1024',
          'MAX_CATALOG_ENTRIES = 500', 'getReader', 'reader.cancel()',
          'onprogress', 'xhr.abort()', 'content-length'])
      and 'fetchCapped' in store and 'MAX_CATALOG_BYTES' in store
      and 'MAX_CATALOG_ENTRIES' in store
      and 'await fetch(' not in store and '.arrayBuffer()' not in store
      and 'MAX_PDF_BYTES, \'Book file\'' in app)
check('encryption.xml DRM check, font obfuscation allowed',
      'META-INF/encryption.xml' in _epub
      and 'META-INF/rights.xml' in _epub
      and 'http://www.idpf.org/2008/embedding' in _epub
      and 'DRM-protected' in _epub)
check('zip/inflate bounds fail with named errors',
      'corrupt ZIP (${what}' in _epub
      and 'truncated deflate stored block' in _epub
      and 'oversubscribed deflate' in _epub
      and 'code-length repeat with no previous length' in _epub)
check('linear tag scanning + raw occurrence caps (NO-GO round 2)',
      'boundRawTagOccurrences' in _epub and 'pairedTagBlocks' in _epub
      and 'pairedTagBlocks' in _opds
      and 'MAX_TOC_ENTRIES = 10000' in _epub
      and 'MAX_ENCRYPTED_ENTRIES = 4096' in _epub
      and 'MAX_METADATA_BYTES = 16 * 1024 * 1024' in _epub
      # No lazy-quantifier tag pairing left in either parser (the
      # one mention in epub.ts is the warning comment, not a regex).
      and _epub.count('[\\s\\S]*?') == 1 and '[\\s\\S]*?' not in _opds
      and 'matchAll' not in _epub and 'matchAll' not in _opds)
check('case-insensitive epub entry lookup is O(1) map (NO-GO round 3)',
      'filesByLowerCase' in _epub
      and 'filesByLowerCase.get(name.toLowerCase())' in _epub
      and '[...files.entries()].find' not in _epub)
check('spine/passage bounds + opds null guard (NO-GO round 4)',
      'MAX_SPINE_PROCESSED_BYTES = 64 * 1024 * 1024' in _epub
      and 'MAX_PASSAGE_CHARS = 16 * 1024 * 1024' in _epub
      and 'spineProcessedBytes += raw.length' in _epub
      and 'totalPassageChars += text.length' in _epub
      and 'repeatedBlocks' in _epub
      and 'isRecord' in _opds and 'linksOf' in _opds
      and 'recordOf' in _opds
      and "typeof body !== 'string'" in _opds)
_rt = open(os.path.join(NATIVE, 'src/reader-tools.ts')).read()
_guard = open(os.path.join(NATIVE, 'src/package-guard.ts')).read()
check('inflate cache+bounds, segments linear, package guards, '
      'opds schemes (NO-GO round 5)',
      'fixedHuffman' in _epub and 'fixedTables' in _epub
      and 'MAX_EMPTY_DEFLATE_BLOCKS = 1024' in _epub
      and 'too many deflate blocks for declared entry size' in _epub
      and 'too many deflate symbols for declared entry size' in _epub
      and 'too many dynamic deflate blocks' in _epub
      and 'markSpans.some(' not in _rt and 'ranges.some(' not in _rt
      and 'markSpans.find(' not in _rt
      and 'MAX_SELECT_TOKENS = 2000' in _rt
      and 'phraseTooLong' in app and 'MAX_SELECT_TOKENS' in app
      and all(x in _guard for x in ['guardMeta', 'guardPassages',
          'guardView', 'guardViewsIndex', 'guardLibrary',
          'MAX_PASSAGE_FIELD_CHARS = 20000'])
      and all(x in store for x in ['guardMeta(', 'guardPassages(',
          'guardView(', 'guardViewsIndex(', 'guardLibrary('])
      and "u.protocol === 'http:'" in _opds
      and 'return href' not in _opds)
check('round 6: indexes, memo, probe, timeouts, concurrency, '
      'serialized mutations, xml noise, pending ids, slug hash, '
      'opds typeless, phrase offsets',
      'indexSpansByPassage' in app and 'spansByPassage.get(pid)' in app
      and 'book.spans.filter(sp => sp.passageId' not in app
      and 'entityPassageCounts' in app and 'entityPassageCounts' in _rt
      and 'mergeAugmentations(book.passages, allViews)' in app
      and 'readingMinutesPrefix' in app and 'minutesPrefix' in app
      and 'readingMinutes(merged' not in app
      and 'probePackageUpdate' in store
      # probe full-downloads only via its injected fetcher;
      # the one direct fetchPackage(pkg.source) is the manual
      # Update button (build 17), not the launch probe
      and store.count('fetchPackage(pkg.source') == 1
      and 'forceUpdatePackage' in store
      and 'packageMetaUrl' in _rt
      and 'DOWNLOAD_TIMEOUT_MS = 30000' in _dl
      and 'LARGE_DOWNLOAD_TIMEOUT_MS = 120000' in _dl
      and 'ontimeout' in _dl and 'AbortController' in _dl
      and 'download timed out after' in _dl
      and 'mapWithConcurrency' in store
      and 'MAX_CATALOG_CONCURRENCY' in store
      and 'MAX_META_CONCURRENCY' in store
      and 'Promise.all(urls.map' not in store
      and 'createSerialQueue' in app and 'mutateLibrary' in app
      and 'applyPackageUpdates' in app and 'installedRef' in app
      and 'catalogGen' in app and 'browseGen' in app
      and 'markupAt' in _epub and 'Pending anchor ids' in _epub
      and 'contentHashOf' in _epub
      and 'isEpubLink' in _opds and 'isNavigationLink' in _opds
      and 'rangeInChunk' in app and 'indexOf(h.text)' not in app
      and 'tail.offsets[f]' in pag)
check('FileInput maxSize + aggregate views cap (NO-GO round 2)',
      'maxSize={MAX_PDF_BYTES}' in app
      and 'file.size > MAX_PDF_BYTES' in app
      and 'MAX_VIEWS_TOTAL_BYTES = 32 * 1024 * 1024' in _dl
      and 'MAX_VIEWS_TOTAL_BYTES' in store
      and 'total size past aggregate cap' in store)
check('no drag-selection claim (RN has no selection-range API)',
      'no selection-range API' in app or 'no\n                selection-range' in app
      or 'selection-range callback' in app)

check('round 7: aggregate caps, user guards, indexes, list caps, '
      'save-then-commit, abort/dedupe, trace/decode bounds',
      'MAX_TOTAL_ENTITIES = 50000' in _guard
      and 'MAX_TOTAL_AUGMENTATIONS' in _guard
      and 'MAX_TOTAL_SETTINGS = 128' in _guard
      and 'too many entities in total' in store
      and 'guardStringList' in _rt and 'guardRangeHighlights' in _rt
      and 'guardStats' in _rt and 'MAX_USER_MARKS = 10000' in _rt
      and 'dirtyRef' in app and 'guardSettingsValues' in app
      and 'indexMarks' in app and 'marksInText' in app
      and 'marks.some(m => text.includes' not in app
      and 'buildSearchIndex' in app and 'search.toLowerCase()' not in app
      and 'MAX_QUERY_CHARS' in app
      and 'bookmarkSet' in app and 'heightCacheRef' in app
      and 'pageSettings' in app
      and 'Showing 100 of' in app and 'Showing 50 of' in app
      and 'libraryWithinCaps' in app
      and 'await saveInstalled(next);' in app
      and app.index('await saveInstalled(next);') <
          app.index('installedRef.current = next;',
                    app.index('await saveInstalled(next);'))
      and 'MAX_CONCURRENT_DOWNLOADS = 8' in _dl
      and 'DownloadAborted' in _dl and 'catalogAbort' in app
      and 'installsInFlight' in app and 'removedAt' in app
      and 'prev.length >= 2000' in app
      and 'AppState' in app
      and 'String.fromCharCode(...units)' in _epub
      and 'dict: number' in _rt)

check('round 8: AC marks, cover/options/name caps, incremental '
      'repagination, lazy indexes, export cap, showing labels',
      'buildAc' in _rt and 'scanAc' in _rt
      and 'byTrigram' not in _rt
      and 'pkg.coverUrl?.length' in _rt
      and 'MAX_TOTAL_SETTING_OPTIONS = 512' in _guard
      and 'MAX_TOTAL_ENTITY_NAME_CHARS = 500000' in _guard
      and 'too many setting options in total' in store
      and 'entity names too large in total' in store
      and 'marginMap' in app and 'repaginateSuffix' in app
      and "panel === 'dictionary'" in app
      and 'lookupDictionaryWithTotal' in app
      and 'Showing 50 of ${practice.length}' in app
      and 'Showing 100 of ${Object.keys(notes).length}' in app
      and 'Export capped' in open(os.path.join(
          NATIVE, 'src/export.ts')).read())


# 4g. Build 13: collections/search/sort, justification/brightness,
# goals/streak, font pairing. Library page stays minimalist —
# organization is a sheet, assignment is in book detail.
check('library organize sheet (search/sort/collections)',
      'label="Search library"' in app and 'LIBRARY_SORTS' in app
      and 'filterSortBooks' in app and 'shownBooks' in app)
check('collections assignment in detail, persisted',
      'books.collections.v1' in store and 'toggleCollection' in app
      and 'label="New collection"' in app)
check('justification + reader brightness settings',
      'label="Alignment"' in app and 'textAlignOf' in app
      and 'label="Reader brightness"' in app and 'dimOpacity' in app
      and 'pointerEvents="none"' in app)
check('font pairing latin/cjk selectors',
      'label="Latin font"' in app and 'label="Chinese font"' in app
      and 'resolveFonts' in app)
check('collections/prefs shared queue merge (NO-GO round 2)',
      'updateCollections' in store and 'updateLibraryPrefs' in store
      and 'collectionsOp' in app
      and 'useState<Collections>(Object.create(null))' in app)
check('daily goal + streak persisted global',
      'books.dailyReading.v1' in store and 'goalProgress' in app
      and 'addReadingSeconds' in app and '>Daily goal<' in app)


# 4h. Build 14: OPDS search, EPUB illustrations, stroke-order.
check('opds search template + UI',
      'expandSearchTemplate' in app and 'parseOpenSearch' in store
      and 'label="Search this catalog"' in app)
check('epub illustrations rendered + estimated',
      'p.image' in app and 'imageH' in pag
      and 'block.image' in open(os.path.join(NATIVE,'src/epub.ts')).read())
check('stroke-order Astryx Vector practice',
      'StrokeOrder' in app and 'Vector' in app
      and os.path.exists(os.path.join(ROOT,'three-kingdoms/views/stroke-order.json')))


check('folded library grid/padding/buttons (Duo front screenshot)',
      'dims.width < 500 ? 104 : 148' in app
      and 'paddingBottom: 24' in app
      and 'label="Search and organize library"' in app)
wf = open(os.path.join(ROOT, '.github/workflows/native-ios.yml')).read()
check('CI simulator screenshots (simctl boot/install/launch)',
      'simctl io' in wf and 'simulator-screenshots' in wf
      and 'com.cixzhang.books' in wf)
check('safe area top floor / bottom off (Duo progress-at-bottom)',
      "edges={{top: 'maximum'" in app and "bottom: 'off'" in app
      and 'paddingTop: 16, paddingBottom: 8' in app
      and 'useInsets' in app and 'Layout' in app)

# 4j. Build 15: sync bundle / agent lane / declarative viewer.
_sync = open(os.path.join(NATIVE, 'src/sync.ts')).read()
_agent = open(os.path.join(NATIVE, 'src/agent.ts')).read()
_viewer = open(os.path.join(NATIVE, 'src/viewer.ts')).read()
check('sync bundle pure + versioned + merge semantics documented',
      'threadbound-sync' in _sync and 'mergeSyncBundles' in _sync
      and 'react-native' not in _sync
      and 'importedNewer' in _sync)
check('sync UI organize sheet (export share, paste import, confirm)',
      'Export sync bundle' in app and 'Paste sync bundle JSON' in app
      and 'Import and merge' in app and 'parseSyncBundle' in app
      and 'exportSyncBundle' in store and 'importSyncBundle' in store)
check('agent lane pure (packet, validated install, log/rollback)',
      'threadbound-book-packet' in _agent
      and 'unknown passageId' in _agent
      and 'rollbackAgentView' in _agent
      and 'react-native' not in _agent)
check('agent UI rail/panel + merge into aug/settings pipeline',
      "label: 'Agent', panel: 'agent'" in app
      and 'Export book packet' in app
      and 'Install agent view' in app
      and 'Install log' in app
      and 'enabledAgentViews(agentStore, passageIds)' in app
      and 'books.agentViews.' in store)
# Build 20: Files share-in (Open In), PDF import, decoupled
# augmentation packages. Document types in app.json are the iOS
# contract; the shell routes file:// through Linking, books by
# byte sniff, packages through a consent sheet; a package for a
# not-yet-imported book waits in the pending store.
_pdf = open(os.path.join(NATIVE, 'src/pdf.ts')).read()
_info = _appjson['expo']['ios']['infoPlist']
_doc_types = [t for d in _info.get('CFBundleDocumentTypes', [])
              for t in d.get('LSItemContentTypes', [])]
check('augmentation loss guards (validator NO-GO A/B)',
      app.count('targeted = true;') == 2
      and app.index('const slug = augmentationPackageSummary(aug.text)') <
          app.rindex('targeted = true;')
      and 'queuePendingAugmentation(aug.text, aug.name)' in app
      and 'queuePendingAugmentation(picked.text, file.name)' in app)
check('iOS document types + Documents folder (build20 + 2026-12-31 bundle/Files)',
      _doc_types == ['org.idpf.epub-container', 'com.adobe.pdf',
                     'com.cixzhang.threadbound.augmentation',
                     'public.zip-archive']
      and _info.get('LSSupportsOpeningDocumentsInPlace') is True
      and _info.get('UIFileSharingEnabled') is True
      and _info['UTExportedTypeDeclarations'][0][
          'UTTypeTagSpecification']['public.filename-extension'] ==
          ['threadbound', 'tbview'])
check('build20 pdf import pure TS (objects/filters/ToUnicode/outline)',
      all(x in _pdf for x in ['export function parsePdf',
          'expandObjectStreams', 'parseToUnicode',
          'outlineChapters', 'scanned/image-only',
          'MAX_PDF_PAGES'])
      and 'react-native' not in _pdf
      and 'fetchPdf' in store and 'importBookBytes' in store
      and "sourceKind: 'pdf'" in _pdf)
check('build20 share-in routing (file:// sniff, consent, pending)',
      'parseIncomingFileUrl' in app
      and 'handleIncomingFile' in app
      and 'pendingAugment' in app
      and 'queuePendingAugmentation' in store
      and 'books.pendingAugmentations.v1' in store
      and 'loadPendingAugmentations' in app)
check('build20 augmentation package lanes (paste/URL/file/deep link)',
      'threadbound-augmentation' in _agent
      and 'parseAugmentationPackage' in app
      and 'fetchAugmentationText' in app
      and 'Augmentation package URL' in app
      and 'Share package' in app
      and "kind: 'augment'" in open(
          os.path.join(NATIVE, 'src/reader-tools.ts')).read()
      and 'augmentationTarget' in _agent)
check('build20 opds pdf acquisition (epub preferred)',
      'pdfUrl' in _opds and 'isPdfLink' in _opds
      and "'pdf' as const" in store)
# Build-20 validator NO-GO round: pending-augmentation UI,
# visible notices, consent/fetch guards (pure units below
# fixture the pdf/agent/reader-tools halves).
check('build20 NO-GO pending augmentation list/delete + notices',
      'Waiting augmentations' in app
      and 'deletePendingAugment(entry)' in app
      and 'attaches when that book is imported' in app
      and 'Agent notices are visible in the reader' in app
      and app.count('label="Dismiss notice"') >= 2
      and 'Shell notices are visible over library AND reader' in app)
check('build20 NO-GO augment consent/drift/fetch guards',
      'Fetch augmentation from' in app
      and 'augmentFetchRefusal(target)' in app
      and 'pendingAugment.warnings.map' in app
      and 'Your library changed while that prompt was up' in app
      and 'Finish the current prompt first.' in app
      and 'augmentFinalUrlCheck(agentUrl.trim())' in app
      and 'Edition drift is shown BEFORE attaching' in app)
check('build20 residual share-in mutual exclusion + '
      'indirect-Length stream/private local hosts',
      'findStreamEnd' in _pdf and 'streamTailOk' in _pdf
      and 'intObjects' in _pdf
      and all(x in tools for x in ['localhost.localdomain',
          'broadcasthost', 'ip6-localhost', '0xfec0',
          '0xff9b', 'home.arpa', '.internal', '0xff00',
          '0x2001'])
      and 'postBoundary' in _pdf
      and 'GapCache' in _pdf and 'IntervalSet' in _pdf
      and 'noEndstreamFrom' in _pdf
      and 'gapScanBytesLeft' in _pdf
      and 'streamEndScanBytesLeft' in _pdf
      and 'MAX_DIFFERENCES_ENTRIES' in _pdf
      and 'pageFontCache' in _pdf
      and 'fontDictCache' in _pdf
      and 'encodingCache' in _pdf
      and 'differencesCache' in _pdf
      and 'intCache' in _pdf
      and 'cacheDependents' in _pdf
      and 'invalidateCaches' in _pdf
      and 'resolveIntValue' in _pdf
      and 'loadEncoding' in _pdf
      and 'wsRuns' in _pdf
      and 'streamEndBudgetExhausted' in _pdf
      and 'resourceTokens' in _pdf
      and 'MAX_OBJSTM_PAIRS' in _pdf
      and 'MAX_CMAP_ASSIGNMENTS' in _pdf
      and 'xmpField' in _pdf
      and 'parseObjectHeaderAt' in _pdf
      and 'isPdfWhitespace' in _pdf
      and 'gapRe' not in _pdf and 'tokenRe' not in _pdf
      and 'bodyRe' not in _pdf
      and 'shareInBusyRef' in app
      and 'linkBusyRef' in app
      and app.count('shareInBusyRef.current') >= 5
      and 'shareInBusyRef.current = true;' in app
      and app.index('shareInBusyRef.current = true;') <
          app.index('await fetchCapped(file.uri,',
                    app.index('const handleIncomingFile'))
      and 'if (augmentPromptOpen())' in app)
check('viewer declarative (no WebView dep, host escape, hotspots)',
      'guardViewer' in _viewer and 'hotspotDestination' in _viewer
      and 'variant="fullscreen"' in app
      and 'Exit picture book' in app
      and 'Standard reader' in app
      and 'react-native-webview' not in open(os.path.join(NATIVE, 'package.json')).read())
check('viewer package install/load fallback (invalid = standard)',
      'declaredViewerFile' in store and 'guardViewer(pkg.viewer' in store)
# Build-15 validator NO-GO round: wiring that pure units cannot see.
check('sync confirm discloses catalog fetch + settings overwrite',
      'added and fetched' in app
      and 'overwrite this device' in app)
# Build-15 validator NO-GO round 2 wiring.
check('sync first-import wording + export size gate + pending clear',
      'on a first import they only fill in' in app
      and 'serializeSyncBundle(bundle)' in app
      and app.index('serializeSyncBundle(bundle)') <
          app.index("result === 'shared'")
      and 'setPendingSync(null);' in app
      and 'sortChosen: true' in app and 'goalChosen: true' in app)
check('sync presence flags + slug index prune path',
      'sortChosen' in store and 'goalChosen' in store
      and 'syncSlugsToRetain' in store
      and 'setSyncSlugIndex' in store
      and 'rememberSyncSlugs' not in store)
check('sync export timestamp only after completed share',
      "result === 'shared'" in app and 'markSyncExported' in app
      and 'markSyncExported' in store
      and 'Export cancelled' in app)
check('sync import serialized + snapshot rollback (best effort)',
      'syncQueue' in store and 'rolled back' in store
      and 'discoverSyncSlugs' in store
      and 'syncSlugIndex' in store
      and 'getAllKeys' in store)
check('agent install queues behind load, persist-first, failures named',
      'agentLoadRef' in app and 'applyAgentOp' in app
      and 'Install failed:' in app
      and 'Agent view update failed:' in app)
check('paste over-cap named errors (sync + agent)',
      'syncOverCap' in app and 'agentOverCap' in app
      and 'bundle too large' in app
      and 'MAX_AGENT_VIEW_CHARS' in app)
check('agent setting toggle default applied',
      's.default !== false' in app
      and 'bookDefaultSettings' in app)
_pb_meta = json.load(open(os.path.join(ROOT, 'picture-book/meta.json')))
_pb_pass = json.load(open(os.path.join(ROOT, 'picture-book/passages.json')))['passages']
_pb_view = json.load(open(os.path.join(ROOT, 'picture-book/views/viewer.json')))
_pb_lib = json.load(open(os.path.join(ROOT, 'library.json')))['books']
check('picture-book demo package + catalog entry',
      _pb_meta['slug'] == 'picture-book'
      and _pb_meta['viewer']['entry'] == 'views/viewer.json'
      and len(_pb_pass) == len(_pb_view['pages']) >= 6
      and 'picture-book' in _pb_lib
      and os.path.exists(os.path.join(ROOT, 'picture-book/cover.jpg'))
      and all(pg['image'].startswith('data:image/png;base64,')
              for pg in _pb_view['pages']))

# 5. Ledger
led = open(os.path.join(ROOT, 'FEATURES.md')).read()
check('ledger statuses present', all(w in led for w in ['done', 'partial', 'missing']))

# 6. Pagination math: compile the real paginate.ts and run it
with tempfile.TemporaryDirectory() as td:
    r = subprocess.run(['npx', 'tsc', 'src/paginate.ts', 'src/export.ts', 'src/reader-tools.ts', 'src/epub.ts', 'src/opds.ts', 'src/download.ts', 'src/package-guard.ts', 'src/library-tools.ts', 'src/sync.ts', 'src/agent.ts', 'src/viewer.ts', 'src/ruby.ts',
          'src/package-hash.ts', 'src/pdf.ts', 'src/bundle.ts', '--outDir', td,
                        '--module', 'commonjs', '--target', 'es2020', '--skipLibCheck', '--ignoreConfig'],
                       cwd=NATIVE, capture_output=True, text=True)
    check('paginate.ts compiles', r.returncode == 0, r.stderr[-300:])
    if r.returncode == 0:
        script = r'''
const {paginate, readerLayout, typeSizes, estimatePassageHeight, estimateLines, marginFloorHeight, chapterStarts, chapterIndexAt, chapterRef, anchoredPopoverLayout, splitPassage, MAX_SPLIT_CHUNKS, progressPercent, chapterProgressPercent, formatPercent, chooseSplitCut, splitBoundaryAt} = require(process.argv[1] + '/paginate.js');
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
  // zh-only 24pt minChunk = 24*1.65*1.06 + 14 (passage box;
  // build-19 gap accounting moved the 16dp gap to packing)
  const minChunk = 24 * 1.65 * 1.06 + 14;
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
  // Build 22 per-book history: days accumulate, seed from legacy
  // today fields, guard drops future/invalid, recent zero-fills.
  if (!(st.days['2026-12-23'] === 900 &&
        st.days['2026-12-24'] === 120)) {
    console.log('FAIL stats days', JSON.stringify(st.days)); fail++; }
  const legacy = rt.mergeStats({totalSeconds: 500, todaySeconds: 500,
    todayDate: '2026-12-23', sessions: 1, lastReadAt: day1,
    furthestIndex: 9}, 60, day2, 10);
  if (!(legacy.days['2026-12-23'] === 500 &&
        legacy.days['2026-12-24'] === 60 &&
        legacy.todaySeconds === 60)) {
    console.log('FAIL stats legacy seed', JSON.stringify(legacy)); fail++; }
  const guardedDays = rt.guardStats({days: {'2026-12-23': 999999,
    '2999-01-01': 60, '2026-13-40': 60, bad: 60,
    '2026-12-22': -5}}, day2);
  if (!(guardedDays.days['2026-12-23'] === 86400 &&
        Object.keys(guardedDays.days).length === 1)) {
    console.log('FAIL guardStatsDays', JSON.stringify(guardedDays)); fail++; }
  const seeded = rt.mergeStats({totalSeconds: 1400,
    todaySeconds: 500, todayDate: '2026-12-27', sessions: 2,
    lastReadAt: day2, furthestIndex: 9,
    days: {'2026-12-26': 900}}, 15,
    new Date(2026, 11, 27, 10).getTime(), 10);
  if (!(seeded.days['2026-12-27'] === 515 &&
      seeded.todaySeconds === 515)) {
    console.log('FAIL stats seed nonempty', JSON.stringify(seeded));
    fail++; }
  const recent = rt.recentReadingDays(st.days, day2, 7);
  if (!(recent.length === 7 && recent[6].date === '2026-12-24' &&
        recent[6].seconds === 120 && recent[5].seconds === 900 &&
        recent[0].seconds === 0)) {
    console.log('FAIL recentReadingDays', JSON.stringify(recent)); fail++; }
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

// Build 12: EPUB import / OPDS / phrase highlights, pure modules
// compiled above. Synthetic EPUBs are zipped here (stored + deflate
// entries, CRCs from the module under test's own crc32 — cross-
// checked against zlib by the real book.epub files below).
{
  const zlib = require('zlib');
  const epub = require(process.argv[1] + '/epub.js');
  const opds = require(process.argv[1] + '/opds.js');
  const rt2 = require(process.argv[1] + '/reader-tools.js');
  const zip = entries => {
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, text, method, opts = {}] of entries) {
      const raw = Buffer.from(text, 'utf8');
      const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = epub.crc32(new Uint8Array(raw));
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(opts.compSize ?? comp.length, 18); lh.writeUInt32LE(opts.declaredSize ?? raw.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      locals.push(lh, nameBuf, comp);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4);
      ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
      ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(opts.compSize ?? comp.length, 20);
      ch.writeUInt32LE(opts.declaredSize ?? raw.length, 24);
      ch.writeUInt16LE(nameBuf.length, 28);
      ch.writeUInt32LE(offset, 42);
      centrals.push(ch, nameBuf);
      offset += lh.length + nameBuf.length + comp.length;
    }
    const cd = Buffer.concat(centrals);
    const eo = Buffer.alloc(22);
    eo.writeUInt32LE(0x06054b50, 0);
    eo.writeUInt16LE(entries.length, 8);
    eo.writeUInt16LE(entries.length, 10);
    eo.writeUInt32LE(cd.length, 12); eo.writeUInt32LE(offset, 16);
    return new Uint8Array(Buffer.concat([...locals, cd, eo]));
  };
  const container = '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:isbn:9780000000001</dc:identifier><dc:title>Test &amp; Tales</dc:title><dc:creator>Ann Author</dc:creator><dc:language>en</dc:language><meta name="cover" content="cov"/></metadata><manifest><item id="cov" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="nav"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`;
  const nav = '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml#start">Chapter One</a></li><li><a href="ch2.xhtml">Chapter Two</a></li></ol></nav></body></html>';
  const ch1 = '<html><head><title>x</title><style>p{}</style></head><body><h1 id="start">Chapter One</h1><p>It was a &ldquo;bright&rdquo; day &#8212; the <em>best</em> day.</p><p>Second paragraph here.</p></body></html>';
  const ch2 = '<html><body><h1>Chapter Two</h1><p>Another &amp; final chapter.</p><ul><li>List item one</li></ul></body></html>';
  const bytes = zip([['mimetype', 'application/epub+zip', 0],
    ['META-INF/container.xml', container, 8],
    ['OEBPS/content.opf', opf, 8], ['OEBPS/nav.xhtml', nav, 8],
    ['OEBPS/ch1.xhtml', ch1, 8], ['OEBPS/ch2.xhtml', ch2, 0],
    ['OEBPS/cover.jpg', 'JPEGDATA', 0]]);
  const pkg = epub.parseEpub(bytes, 'https://example.com/test.epub');
  if (!(pkg.meta.title === 'Test & Tales' && pkg.meta.author === 'Ann Author' &&
        pkg.sourceKind === 'epub' && pkg.passages.length === 6 &&
        pkg.meta.chapters.length === 2 &&
        pkg.meta.chapters[0].title === 'Chapter One' &&
        pkg.meta.chapters[0].passages === 3 &&
        pkg.meta.chapters[1].passages === 3 &&
        pkg.passages[1].en.includes('“bright” day — the best day.') &&
        pkg.coverUrl.startsWith('data:image/jpeg;base64,'))) {
    console.log('FAIL epub synthetic', JSON.stringify(pkg.meta),
      pkg.passages.length); fail++; }
  const again = epub.parseEpub(bytes, 'file:///tmp/other.epub');
  if (again.meta.slug !== pkg.meta.slug) {
    console.log('FAIL epub slug not stable', again.meta.slug, pkg.meta.slug); fail++; }
  // One-file bundle (2026-12-31): manifest + book.epub +
  // augmentation installs merged, slug identical to the inner
  // EPUB alone; legacy JSON .threadbound still classifies as
  // augmentation; a manifest-less .zip rejects by name.
  {
    const bundle = require(process.argv[1] + '/bundle.js');
    const augText = JSON.stringify({
      format: 'threadbound-augmentation', version: 1,
      target: {slug: pkg.meta.slug},
      views: [{id: 'gloss', title: 'Gloss', augmentations: [
        {passageId: pkg.passages[1].id, zh: '你好世界',
         py: 'nǐ hǎo shì jiè',
         segments: [{text: '你', reading: 'nǐ', wordStart: true},
           {text: '好', reading: 'hǎo'},
           {text: '世', reading: 'shì', wordStart: true},
           {text: '界', reading: 'jiè'}]}]}]});
    const bundleBytes = zip([
      ['manifest.json', JSON.stringify({
        format: 'threadbound-bundle', version: 1,
        book: 'book.epub',
        augmentation: 'augmentation.threadbound'}), 8],
      ['book.epub', bytes, 0],
      ['augmentation.threadbound', augText, 8]]);
    const picked = bundle.classifyPickedFile(
      bundleBytes, 'day1.threadbound');
    if (picked.kind !== 'book' ||
        picked.pkg.meta.slug !== pkg.meta.slug ||
        picked.titles.join() !== 'Gloss' ||
        !(picked.pkg.views || []).some(v => v.id === 'gloss' &&
          v.augmentations[0].segments[0].wordStart)) {
      console.log('FAIL bundle merge', picked.kind,
        picked.pkg && picked.pkg.meta.slug, picked.titles);
      fail++; }
    const legacy = bundle.classifyPickedFile(
      new TextEncoder().encode(augText), 'day1.threadbound');
    if (legacy.kind !== 'augmentation') {
      console.log('FAIL legacy augmentation classify'); fail++; }
    let named = false;
    try {
      bundle.classifyPickedFile(
        zip([['readme.txt', 'hi', 0]]), 'x.zip');
    } catch (e) { named = /manifest/.test(e.message); }
    if (!named) {
      console.log('FAIL manifest-less zip not named'); fail++; }
    const plain = bundle.parseThreadboundBundle(bytes, 'x.epub');
    if (plain !== null) {
      console.log('FAIL plain epub claimed as bundle'); fail++; }
    // Renamed plain EPUB classifies by bytes; Finder noise
    // in a bundle is ignored (validator NO-GO minors).
    const renamed = bundle.classifyPickedFile(bytes, 'x.threadbound');
    if (renamed.kind !== 'book' ||
        renamed.pkg.meta.slug !== pkg.meta.slug) {
      console.log('FAIL renamed epub classify'); fail++; }
    const finderBundle = zip([
      ['manifest.json', JSON.stringify({
        format: 'threadbound-bundle', version: 1,
        book: 'book.epub'}), 8],
      ['book.epub', bytes, 0],
      ['__MACOSX/._book.epub', 'junk', 0],
      ['.DS_Store', 'junk', 0]]);
    if (bundle.classifyPickedFile(finderBundle, 'x.zip')
        .kind !== 'book') {
      console.log('FAIL finder bundle'); fail++; }
  }
  // Bundle-as-update (2027-01-01): stable identity unions
  // chapters, out-of-order lands in order without downgrade,
  // duplicates ignored, legacy per-day copies collapse with
  // passage-id migration maps.
  {
    const bundle = require(process.argv[1] + '/bundle.js');
    const mkBook = (slug, title, chapters, seq) => ({
      meta: {slug, title, kind: 'epub',
        ...(seq ? {bookId: 'serial-1', updateSequence: seq,
          version: seq} : {}),
        chapters: chapters.map(([id, t, n], i) =>
          ({id, title: t, passages: n, order: i + 1}))},
      passages: chapters.flatMap(([id, t, n]) =>
        Array.from({length: n}, (_, j) =>
          ({id: `${id}-p00${j + 1}`, zh: `${t} passage ${j + 1}`}))),
      spans: [], views: [], source: '', sourceKind: 'epub'});
    const ch1 = mkBook('serial-1', 'Serial', [['ch1', 'One', 2]], 1);
    const ch3 = mkBook('serial-1', 'Serial', [['ch3', 'Three', 2]], 3);
    const ch2 = mkBook('serial-1', 'Serial (old title)',
      [['ch2', 'Two', 2]], 2);
    let list = bundle.mergeBundleUpdate([], ch1).list;
    list = bundle.mergeBundleUpdate(list, ch3).list;
    const oo = bundle.mergeBundleUpdate(list, ch2);
    if (oo.list.length !== 1 ||
        oo.list[0].meta.chapters.map(c => c.id).join() !==
          'ch1,ch2,ch3' ||
        oo.list[0].passages.length !== 6 ||
        oo.pkg.meta.updateSequence !== 3 ||
        oo.pkg.meta.title !== 'Serial' ||
        JSON.stringify(oo.pkg.meta.newChapterIds) !== '["ch2"]' ||
        oo.addedChapters.map(c => c.id).join() !== 'ch2') {
      console.log('FAIL bundle update out-of-order',
        JSON.stringify(oo.list[0].meta)); fail++; }
    const dup = bundle.mergeBundleUpdate(oo.list, ch2);
    if (!dup.duplicate || dup.list[0].passages.length !== 6) {
      console.log('FAIL bundle update duplicate'); fail++; }
    const legacy = mkBook('epub-serial-aaa', 'Serial',
      [['ch1', 'Two', 2]], 0);
    legacy.passages = legacy.passages.map((p, j) =>
      ({...p, zh: `Two passage ${j + 1}`}));
    const collapsed = bundle.mergeBundleUpdate(
      [legacy], mkBook('serial-1', 'Serial',
        [['ch1', 'One', 2], ['ch2', 'Two', 2]], 2));
    if (collapsed.list.length !== 1 ||
        collapsed.collapsedSlugs.join() !== 'epub-serial-aaa' ||
        collapsed.migrations[0].passageIdMap['ch1-p001'] !==
          'ch2-p001') {
      console.log('FAIL bundle update legacy collapse',
        JSON.stringify(collapsed.collapsedSlugs),
        JSON.stringify(collapsed.migrations)); fail++; }
    // Manifest update declaration remaps a standalone chapter
    // (imports as ch1) to its canonical id before augmentation.
    const declBundle = zip([
      ['manifest.json', JSON.stringify({
        format: 'threadbound-bundle', version: 1,
        book: 'book.epub',
        update: {bookId: 'serial-1', slug: 'serial-1',
          sequence: 3, title: 'Serial',
          chapters: [{id: 'ch3', title: 'Three', order: 3},
            {id: 'ch4', title: 'Four', order: 4}]}}), 8],
      ['book.epub', bytes, 0]]);
    const declPicked = bundle.classifyPickedFile(
      declBundle, 'day3.threadbound');
    if (declPicked.pkg.meta.slug !== 'serial-1' ||
        declPicked.pkg.meta.chapters[0].id !== 'ch3' ||
        !declPicked.pkg.passages[0].id.startsWith('ch3-')) {
      console.log('FAIL bundle update manifest decl',
        JSON.stringify(declPicked.pkg.meta)); fail++; }
  }
  // Series/manga stacks + same-title disambiguation
  // (2027-01-01): volumes group in order, lone books stay
  // plain, identical titles get chapter labels (Day1/Day2
  // HSK3 bug: indistinguishable copies, wrong chapter opened).
  {
    const lib = require(process.argv[1] + '/library-tools.js');
    const vol = (slug, order) => ({meta: {slug, title: 'Manga',
      kind: 'epub', series: {id: 'manga', title: 'Manga',
        volume: String(order), order}},
      passages: [{id: 'ch1-p001', zh: 'x'}], spans: [],
      views: [], source: ''});
    const solo = {meta: {slug: 'solo', title: 'Solo',
      kind: 'epub'}, passages: [{id: 'ch1-p001', zh: 'y'}],
      spans: [], views: [], source: ''};
    const entries = lib.groupLibrarySeries(
      [vol('m2', 2), solo, vol('m1', 1)]);
    if (entries.length !== 2 || entries[0].kind !== 'series' ||
        entries[0].volumes.map(v => v.meta.slug).join() !==
          'm1,m2' || entries[1].kind !== 'book') {
      console.log('FAIL series stack grouping',
        JSON.stringify(entries.map(e => e.kind))); fail++; }
    const day = (slug, chapter) => ({meta: {slug,
      title: 'HSK3', kind: 'epub',
      chapters: [{id: 'ch1', title: chapter, passages: 7}]},
      passages: [], spans: [], views: [], source: ''});
    const d1 = day('d1', 'Chapter One');
    const d2 = day('d2', 'Chapter Two');
    if (lib.bookDisambiguationLabel([d1, d2], d1) !==
          'Chapter One' ||
        lib.bookDisambiguationLabel([d1, d2], d2) !==
          'Chapter Two' ||
        lib.bookDisambiguationLabel([d1], d1) !== undefined) {
      console.log('FAIL same-title disambiguation'); fail++; }
  }
  // Library completion % + done check (2027-01-01):
  // furthest-based (reread keeps done), unread is not the
  // first-passage percent, 99.6% is not done, an appended
  // chapter (HSK daily update) drops % and clears done,
  // stack aggregate is passage-weighted.
  {
    const lib = require(process.argv[1] + '/library-tools.js');
    const bc = lib.bookCompletion, sc = lib.seriesCompletion;
    const unread = bc(21, 0, 100 / 21, false);
    const done = bc(21, 5, 100, true);
    const almost = bc(1000, 99.6, 99.6, true);
    const appended = bc(28, 75, 21 / 28 * 100, true);
    const agg = sc([bc(10, 100, 100, true),
      bc(30, 50, 50, true)]);
    const aggDone = sc([bc(10, 100, 100, true),
      bc(30, 100, 100, true)]);
    if (unread.started || unread.percent !== 0 || unread.done ||
        !done.done || done.percent !== 100 ||
        almost.done || appended.done ||
        Math.abs(appended.percent - 75) > 1e-9 ||
        agg.done || agg.doneVolumes !== 1 ||
        Math.abs(agg.percent - 62.5) > 1e-9 ||
        !aggDone.done || aggDone.percent !== 100) {
      console.log('FAIL library completion',
        JSON.stringify({unread, done, almost, appended,
          agg, aggDone})); fail++; }
  }
  // Corrupt + non-epub inputs reject with named errors, never crash
  const corrupt = Uint8Array.from(bytes);
  // Flip a central-directory CRC byte: unzip must reject, not import.
  const cdAt = new DataView(corrupt.buffer)
    .getUint32(corrupt.length - 22 + 16, true);
  corrupt[cdAt + 16] ^= 0xff;
  for (const [label, input] of [['corrupt', corrupt],
      ['notzip', new Uint8Array([1, 2, 3])],
      ['empty', new Uint8Array(0)]]) {
    let threw = false;
    try { epub.parseEpub(input, 'x'); } catch (e) { threw = /EPUB|Not an EPUB/.test(e.message); }
    if (!threw) { console.log('FAIL epub rejects', label); fail++; }
  }
  // Validator NO-GO fixtures: inflate budget / bounds / DRM.
  const namedThrow = (label, fn, re) => {
    try { fn(); } catch (e) {
      if (re.test(e.message) && !(e instanceof RangeError)) return;
      console.log('FAIL named throw', label, e.constructor.name, e.message);
      fail++; return;
    }
    console.log('FAIL named throw (no throw)', label); fail++;
  };
  { // Lying declared size: stream expands far past the preallocated
    // budget and must abort by name, not allocate then mismatch.
    const comp = new Uint8Array(zlib.deflateRawSync(Buffer.alloc(100000, 97)));
    if (epub.inflate(comp, 100000).length !== 100000) {
      console.log('FAIL inflate exact budget'); fail++; }
    namedThrow('inflate budget abort', () => epub.inflate(comp, 100),
      /deflate output exceeds declared entry size \(budget 100 bytes\)/);
    const lying = zip([['mimetype', 'application/epub+zip', 0],
      ['META-INF/container.xml', container, 8],
      ['OEBPS/content.opf', opf, 8], ['OEBPS/nav.xhtml', nav, 8],
      ['OEBPS/ch1.xhtml', '<html><body><p>' + 'word '.repeat(4000) +
        '</p></body></html>', 8, {declaredSize: 64}],
      ['OEBPS/ch2.xhtml', ch2, 0]]);
    namedThrow('zip lying declared size', () => epub.parseEpub(lying, 'x'),
      /deflate output exceeds declared entry size/);
    // Stored entry whose compressed size disagrees with declared.
    const storedLie = zip([['mimetype', 'application/epub+zip', 0],
      ['META-INF/container.xml', container, 0, {declaredSize: 5}]]);
    namedThrow('stored size mismatch', () => epub.unzip(storedLie),
      /stored entry size mismatch/);
    // Stored deflate block: truncated + bad NLEN, named not garbage.
    namedThrow('stored block truncated',
      () => epub.inflate(new Uint8Array([1, 10, 0, 245, 255, 65, 66]), 10),
      /truncated deflate stored block/);
    namedThrow('stored block NLEN',
      () => epub.inflate(new Uint8Array([1, 2, 0, 0, 0, 65, 66]), 2),
      /stored block length check/);
    namedThrow('stored block budget',
      () => epub.inflate(new Uint8Array([1, 4, 0, 251, 255, 65, 66, 67, 68]), 2),
      /deflate output exceeds declared entry size/);
  }
  { // Bounds: truncations and patched offsets/lengths all fail named.
    for (const cut of [0, 10, 21, 40, bytes.length >> 1,
        bytes.length - 23, bytes.length - 10])
      namedThrow('truncated ' + cut,
        () => epub.parseEpub(bytes.slice(0, cut), 'x'), /EPUB|Not an EPUB/);
    const patch = (label, fn, re) => {
      const b = Uint8Array.from(bytes);
      fn(new DataView(b.buffer), b);
      namedThrow(label, () => epub.parseEpub(b, 'x'), re);
    };
    const cdAt = new DataView(bytes.buffer, bytes.byteOffset)
      .getUint32(bytes.length - 22 + 16, true);
    patch('cd offset past EOF', dv =>
      dv.setUint32(bytes.length - 22 + 16, bytes.length + 1000, true),
      /corrupt ZIP \(ZIP central directory/);
    patch('cd size past EOF', dv =>
      dv.setUint32(bytes.length - 22 + 12, bytes.length, true),
      /corrupt ZIP/);
    patch('entry name length huge', dv =>
      dv.setUint16(cdAt + 28, 60000, true), /corrupt ZIP/);
    patch('entry comp size huge', dv =>
      dv.setUint32(cdAt + 20, bytes.length + 1000, true),
      /corrupt ZIP \(ZIP entry data/);
    patch('local offset past EOF', dv =>
      dv.setUint32(cdAt + 42, bytes.length + 100, true),
      /corrupt ZIP \(ZIP local header/);
    patch('multi-disk', dv =>
      dv.setUint16(bytes.length - 22 + 4, 1, true), /multi-disk/);
  }
  { // DRM: encryption.xml over content rejects; font obfuscation
    // and only font obfuscation imports; rights.xml rejects.
    const enc = (uri, alg) => '<?xml version="1.0"?>' +
      '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" ' +
      'xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData>' +
      `<enc:EncryptionMethod Algorithm="${alg}"/>` +
      `<enc:CipherData><enc:CipherReference URI="${uri}"/>` +
      '</enc:CipherData></enc:EncryptedData></encryption>';
    const base = [['mimetype', 'application/epub+zip', 0],
      ['META-INF/container.xml', container, 8],
      ['OEBPS/content.opf', opf, 8], ['OEBPS/nav.xhtml', nav, 8],
      ['OEBPS/ch1.xhtml', ch1, 8], ['OEBPS/ch2.xhtml', ch2, 0],
      ['OEBPS/cover.jpg', 'JPEGDATA', 0]];
    namedThrow('encryption.xml content DRM', () => epub.parseEpub(zip(
      [...base, ['META-INF/encryption.xml',
        enc('OEBPS/ch1.xhtml', 'http://www.w3.org/2001/04/xmlenc#aes256-cbc'), 0]]), 'x'),
      /DRM-protected \(encrypted OEBPS\/ch1\.xhtml/);
    namedThrow('encryption.xml unknown algorithm on font', () => epub.parseEpub(zip(
      [...base, ['META-INF/encryption.xml',
        enc('OEBPS/fonts/x.ttf', 'http://example.com/drm'), 0]]), 'x'),
      /DRM-protected/);
    const fontOk = epub.parseEpub(zip([...base,
      ['META-INF/encryption.xml',
        enc('OEBPS/fonts/x.ttf', 'http://www.idpf.org/2008/embedding'), 0]]), 'x');
    if (fontOk.passages.length !== 6) {
      console.log('FAIL font obfuscation import', fontOk.passages.length);
      fail++; }
    namedThrow('rights.xml DRM', () => epub.parseEpub(zip(
      [...base, ['META-INF/rights.xml', '<rights/>', 0]]), 'x'),
      /DRM-protected \(META-INF\/rights\.xml\)/);
  }
  // Real repo EPUBs (deflate-heavy Gutenberg + stored package epub)
  for (const [slug, minPassages, minChapters] of
      [['sanguo', 3000, 50], ['three-kingdoms', 100, 2]]) {
    const real = epub.parseEpub(new Uint8Array(
      fs.readFileSync(process.argv[2] + '/' + slug + '/book.epub')), slug);
    const sum = real.meta.chapters.reduce((n, c) => n + c.passages, 0);
    if (!(real.passages.length >= minPassages &&
          real.meta.chapters.length >= minChapters &&
          sum === real.passages.length &&
          real.passages.every(x => x.zh) && real.coverUrl)) {
      console.log('FAIL epub real', slug, real.passages.length,
        real.meta.chapters.length, sum); fail++; }
    console.log('INFO epub real', slug, real.passages.length, 'passages',
      real.meta.chapters.length, 'chapters', real.meta.slug);
  }
  // OPDS 1.x Atom: navigation + epub acquisition + pdf-only dropped
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog"><title>Library</title><link rel="next" href="/opds?page=2"/><entry><title>Fiction</title><id>urn:1</id><link rel="subsection" href="fiction" type="application/atom+xml;profile=opds-catalog"/></entry><entry><title>A Novel</title><id>urn:2</id><author><name>Bob</name></author><summary>Great.</summary><link rel="http://opds-spec.org/image" href="/covers/2.jpg" type="image/jpeg"/><link rel="http://opds-spec.org/acquisition" href="/books/2.epub" type="application/epub+zip"/></entry><entry><title>PDF Only</title><id>urn:3</id><link rel="http://opds-spec.org/acquisition" href="/books/3.pdf" type="application/pdf"/></entry></feed>`;
  const feed = opds.parseOpds(atom, 'https://example.com/opds');
  if (!(feed && feed.title === 'Library' && feed.entries.length === 3 &&
        feed.entries[2].pdfUrl === 'https://example.com/books/3.pdf' &&
        feed.entries[0].navigationUrl === 'https://example.com/fiction' &&
        feed.entries[1].epubUrl === 'https://example.com/books/2.epub' &&
        feed.entries[1].author === 'Bob' &&
        feed.entries[1].coverUrl === 'https://example.com/covers/2.jpg' &&
        feed.nextUrl === 'https://example.com/opds?page=2')) {
    console.log('FAIL opds atom', JSON.stringify(feed)); fail++; }
  const feed2 = opds.parseOpds(JSON.stringify({
    metadata: {title: 'OPDS2'},
    publications: [{metadata: {title: 'Book', author: {name: 'Cid'},
      identifier: 'urn:9'},
      links: [{rel: 'http://opds-spec.org/acquisition',
        href: 'b.epub', type: 'application/epub+zip'}],
      images: [{href: 'b.jpg', type: 'image/jpeg'}]}],
    navigation: [{title: 'Browse', links: [{href: 'nav',
      type: 'application/opds+json'}]}],
    links: [{rel: 'next', href: 'page2'}]}),
    'https://example.com/opds2/');
  if (!(feed2 && feed2.entries.length === 2 &&
        feed2.entries[0].epubUrl === 'https://example.com/opds2/b.epub' &&
        feed2.entries[1].navigationUrl === 'https://example.com/opds2/nav' &&
        feed2.nextUrl === 'https://example.com/opds2/page2')) {
    console.log('FAIL opds json', JSON.stringify(feed2)); fail++; }
  { // Catalog entry cap: an OPDS page past the cap fails named,
    // it does not render an unbounded list.
    const many = '<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>' +
      Array.from({length: 501}, (_, i) =>
        `<entry><title>B${i}</title><id>urn:${i}</id>` +
        `<link rel="http://opds-spec.org/acquisition" href="/${i}.epub" ` +
        'type="application/epub+zip"/></entry>').join('') + '</feed>';
    let threw = false;
    try { opds.parseOpds(many, 'https://example.com/opds'); }
    catch (e) { threw = /catalog: too many entries \(cap 500/.test(e.message); }
    if (!threw) { console.log('FAIL opds entry cap'); fail++; }
  }
  { // NO-GO round 2: adversarial tag floods fail FAST with named
    // errors (raw occurrence caps + linear paired scanning). Every
    // input below hung the old lazy-regex parsers quadratically;
    // the 2s budget is generous for the linear scan (ms in practice)
    // and unreachable for a rescan-per-tag parser.
    const fastThrow = (label, fn, re) => {
      const t0 = Date.now();
      try { fn(); } catch (e) {
        const ms = Date.now() - t0;
        if (re.test(e.message) && ms < 2000) return;
        console.log('FAIL fast throw', label, ms + 'ms', e.message);
        fail++; return;
      }
      console.log('FAIL fast throw (no throw)', label); fail++;
    };
    const fastOk = (label, fn, ok) => {
      const t0 = Date.now();
      const r = fn();
      const ms = Date.now() - t0;
      if (!(ok(r) && ms < 2000)) {
        console.log('FAIL fast ok', label, ms + 'ms'); fail++; }
    };
    const feed = inner =>
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title>' +
      inner + '</feed>';
    // OPDS entry: raw flood past cap, unclosed under cap, no-'>' tags.
    fastThrow('opds entry flood', () => opds.parseOpds(
      feed('<entry><title>x</title>'.repeat(20000)), 'https://e.com/'),
      /catalog: too many entries \(cap 500/);
    fastThrow('opds entry unclosed', () => opds.parseOpds(
      feed('<entry><title>x</title>'.repeat(400)), 'https://e.com/'),
      /catalog: malformed OPDS feed \(unclosed <entry>\)/);
    fastThrow('opds entry no gt', () => opds.parseOpds(
      feed('<entry '.repeat(400)), 'https://e.com/'),
      /catalog: malformed OPDS feed \(unclosed <entry>( tag)?\)/);
    fastThrow('opds link flood', () => opds.parseOpds(
      feed('<entry><title>x</title>' + '<link '.repeat(20000) +
        '</entry>'), 'https://e.com/'),
      /catalog: too many <link> occurrences \(cap 10000/);
    fastOk('opds title cdata flood', () => opds.parseOpds(
      feed('<entry><title>' + '<![CDATA['.repeat(10000) + '</title>' +
        '<link rel="http://opds-spec.org/acquisition" href="/x.epub" ' +
        'type="application/epub+zip"/></entry>'), 'https://e.com/'),
      r => r.entries.length === 0);
    // OPDS 2.0: raw count bound applies to dropped entries too, and
    // the cap error is not swallowed by the format sniff.
    fastThrow('opds2 raw dropped flood', () => opds.parseOpds(
      JSON.stringify({publications: Array.from({length: 501}, (_, i) =>
        ({metadata: {title: 'B' + i},
          links: [{href: 'x.pdf', type: 'application/pdf'}]}))}),
      'https://e.com/'), /catalog: too many entries \(cap 500/);
    // EPUB metadata floods: encryption.xml, nav <a>, NCX navPoint.
    const epubWith = extra => zip([
      ['mimetype', 'application/epub+zip', 0],
      ['META-INF/container.xml', container, 8],
      ['OEBPS/content.opf', extra.opf ?? opf, 8],
      ['OEBPS/nav.xhtml', extra.nav ?? nav, 8],
      ['OEBPS/ch1.xhtml', extra.ch1 ?? ch1, 8],
      ['OEBPS/ch2.xhtml', ch2, 0],
      ['OEBPS/cover.jpg', 'JPEGDATA', 0],
      ...(extra.files ?? [])]);
    fastThrow('encryption EncryptedData flood', () =>
      epub.parseEpub(epubWith({files: [['META-INF/encryption.xml',
        '<encryption>' + '<enc:EncryptedData>'.repeat(20000), 8]]}), 'x'),
      /too many EncryptedData entries.*\(cap 4096\)/);
    fastThrow('encryption EncryptedData unclosed', () =>
      epub.parseEpub(epubWith({files: [['META-INF/encryption.xml',
        '<encryption>' + '<enc:EncryptedData>'.repeat(100), 8]]}), 'x'),
      /malformed META-INF\/encryption\.xml \(unclosed <EncryptedData>\)/);
    fastThrow('nav a flood', () => epub.parseEpub(epubWith({nav:
      '<html><body><nav epub:type="toc">' +
      '<a href="ch1.xhtml">x'.repeat(20000) + '</nav></body></html>'}), 'x'),
      /table of contents too large \(cap 10000 entries\)/);
    fastThrow('nav a unclosed', () => epub.parseEpub(epubWith({nav:
      '<html><body><nav epub:type="toc">' +
      '<a href="ch1.xhtml">x'.repeat(100) + '</nav></body></html>'}), 'x'),
      /malformed navigation document \(unclosed <a>\)/);
    const opfNcx = opf
      .replace('<item id="nav" href="nav.xhtml" ' +
        'media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="ncx" href="toc.ncx" ' +
        'media-type="application/x-dtbncx+xml"/>')
      .replace('<spine>', '<spine toc="ncx">')
      .replace('<itemref idref="nav"/>', '');
    const ncxBook = ncx => epubWith({opf: opfNcx,
      files: [['OEBPS/toc.ncx', ncx, 8]]});
    fastThrow('ncx navPoint flood', () => epub.parseEpub(ncxBook(
      '<ncx><navMap>' +
      '<navPoint><navLabel><text>Ch</text></navLabel>'.repeat(20000) +
      '</navMap></ncx>'), 'x'),
      /table of contents too large \(cap 10000 entries\)/);
    fastOk('ncx navPoint no content under cap', () =>
      epub.parseEpub(ncxBook('<ncx><navMap>' +
        '<navPoint><navLabel><text>Ch</text></navLabel>'.repeat(5000) +
        '</navMap></ncx>'), 'x'),
      r => r.passages.length === 6);
    // Nested NCX still extracts every point in document order.
    fastOk('ncx nested valid', () => epub.parseEpub(ncxBook(
      '<ncx><navMap><navPoint id="n1"><navLabel><text>Chapter One</text>' +
      '</navLabel><content src="ch1.xhtml#start"/>' +
      '<navPoint id="n2"><navLabel><text>Chapter Two</text></navLabel>' +
      '<content src="ch2.xhtml"/></navPoint></navPoint>' +
      '</navMap></ncx>'), 'x'),
      r => r.meta.chapters.length === 2 &&
        r.meta.chapters[0].title === 'Chapter One' &&
        r.meta.chapters[1].title === 'Chapter Two');
    // Chapter XHTML scan: unterminated constructs never rescan.
    fastOk('xhtml unterminated tag flood', () =>
      epub.xhtmlBlocks('<body>' + '<span '.repeat(50000)),
      r => r.length === 1);
    fastOk('xhtml unclosed comment flood', () =>
      epub.xhtmlBlocks('<body><p>hi</p>' + '<!--'.repeat(50000)),
      r => r.length >= 1);
    fastOk('xhtml unclosed cdata flood', () =>
      epub.xhtmlBlocks('<body>' + '<![CDATA['.repeat(50000)),
      r => Array.isArray(r));
    // One megabyte-scale paragraph: splitLong is index-based.
    fastOk('epub long paragraph split', () => epub.parseEpub(
      epubWith({ch1: '<html><body><h1 id="start">Chapter One</h1><p>' +
        'word '.repeat(400000) + '</p></body></html>'}), 'x'),
      r => r.passages.length > 1000);
    // NO-GO round 3: missing-spine flood. Entry lookup used to
    // fall back to scanning (and re-lowercasing) every ZIP entry
    // on every get(), so a spine of missing files was quadratic:
    // 8000 missing itemrefs (under the 8192 OPF tag cap) against
    // 4000 stored entries (under the 4096 entry cap) with long
    // names took ~4.5s. The lowercase map built once in parseEpub
    // makes each get O(1); the one real chapter still imports and
    // the missing spine items are skipped, not fatal.
    {
      const pad = 'x'.repeat(160);
      let manifest = '<item id="c1" href="ch1.xhtml" ' +
        'media-type="application/xhtml+xml"/>';
      let spine = '<itemref idref="c1"/>';
      for (let i = 0; i < 8000; i++) {
        manifest += `<item id="m${i}" href="missing-${pad}-${i}.xhtml" ` +
          'media-type="application/xhtml+xml"/>';
        spine += `<itemref idref="m${i}"/>`;
      }
      const floodOpf = '<?xml version="1.0"?><package><metadata ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
        '<dc:identifier>urn:flood</dc:identifier>' +
        '<dc:title>Flood</dc:title><dc:language>en</dc:language>' +
        `</metadata><manifest>${manifest}</manifest>` +
        `<spine>${spine}</spine></package>`;
      const floodEntries = [['mimetype', 'application/epub+zip', 0],
        ['META-INF/container.xml', container, 8],
        ['OEBPS/content.opf', floodOpf, 8],
        ['OEBPS/ch1.xhtml', ch1, 8]];
      for (let i = 0; i < 4000; i++)
        floodEntries.push([`OEBPS/dummy-${pad}-${i}.bin`, 'x', 0]);
      const floodBytes = zip(floodEntries);
      fastOk('epub missing-spine flood', () =>
        epub.parseEpub(floodBytes, 'x'),
        r => r.meta.title === 'Flood' && r.passages.length === 3);
    }
    // The O(1) fallback must still hit when stored entry case
    // differs from every reference (container, OPF, nav, chapters,
    // cover). Among case variants with no exact match, the first
    // stored entry wins (the old linear find's semantics), so the
    // decoy second variant of ch1 must not be read.
    {
      const caseBytes = zip([['mimetype', 'application/epub+zip', 0],
        ['meta-inf/CONTAINER.XML', container, 8],
        ['oebps/CONTENT.OPF', opf, 8], ['OEBPS/NAV.XHTML', nav, 8],
        ['OEBPS/CH1.XHTML', ch1, 8],
        ['OEBPS/ch1.Xhtml',
          '<html><body><p>Decoy wrong case variant.</p></body></html>', 8],
        ['OEBPS/CH2.XHTML', ch2, 0], ['OEBPS/COVER.JPG', 'JPEGDATA', 0]]);
      fastOk('epub case-insensitive entry hit', () =>
        epub.parseEpub(caseBytes, 'x'),
        r => r.passages.length === 6 && r.meta.chapters.length === 2 &&
          r.passages[1].en.includes('“bright” day') &&
          !r.passages.some(p => (p.en ?? '').includes('Decoy')) &&
          r.coverUrl.startsWith('data:image/jpeg;base64,'));
    }
    // NO-GO round 4: spine amplification. Per-entry/total caps
    // did not bound spine processing: one chapter repeated by
    // thousands of itemrefs was decoded/scanned/emitted per
    // repeat, and emitted passage text was unbounded in total.
    // Now cumulative spine bytes (repeats counted, checked before
    // decoding) and cumulative passage characters fail by name;
    // a repeated document is parsed once (dedupe by resolved
    // entry identity) but its content is still emitted per spine
    // occurrence within the caps — never silently dropped.
    {
      const spineOpf = refs => opf.replace(
        '<spine><itemref idref="nav"/><itemref idref="c1"/>' +
        '<itemref idref="c2"/></spine>',
        '<spine>' + refs + '</spine>');
      const repeat8000 = '<itemref idref="c1"/>'.repeat(8000);
      // Markup-heavy chapter (~1 MB, almost no text): the spine
      // byte cap is the bound that fires, at ~66 repeats, and
      // dedupe means the 1 MB scan happens once, not 66 times.
      fastThrow('epub repeated spine markup flood', () =>
        epub.parseEpub(epubWith({opf: spineOpf(repeat8000),
          ch1: '<html><body><h1>Chapter One</h1><p>hi</p>' +
            ('<span title="' + 'x'.repeat(1000) + '"></span>')
              .repeat(1000) + '</body></html>'}), 'x'),
        /spine documents too large \(cap 64 MB processed, repeats counted\)/);
      // Text-dense chapter (~1M passage chars per repeat): the
      // passage-char cap fires first, at ~17 repeats, well under
      // the spine byte cap.
      fastThrow('epub repeated spine text flood', () =>
        epub.parseEpub(epubWith({opf: spineOpf(repeat8000),
          ch1: '<html><body><h1>Chapter One</h1><p>' +
            'word '.repeat(200000) + '</p></body></html>'}), 'x'),
        /book text too large \(cap 16777216 passage characters\)/);
      // Tiny-block amplification in a single document: millions
      // of <p>a</p> blocks fail while scanning, not after every
      // block object is built.
      fastThrow('epub tiny block flood', () =>
        epub.parseEpub(epubWith({opf: spineOpf('<itemref idref="c1"/>'),
          ch1: '<html><body>' + '<p>a</p>'.repeat(300000) +
            '</body></html>'}), 'x'),
        /too many passages \(cap 250000\)/);
      // Dedupe is parse-only: the same chapter reached by direct,
      // ./-aliased, case-variant, and percent-encoded manifest
      // items emits its passages four times (4 chapters), within
      // the caps; a nav document reached by alias is still the
      // TOC doc and emits nothing.
      const aliasOpf = spineOpf(
        '<itemref idref="nava"/><itemref idref="c1"/>' +
        '<itemref idref="c1a"/><itemref idref="c1b"/>' +
        '<itemref idref="c1c"/>')
        .replace('<item id="c2"',
          '<item id="nava" href="./nav.xhtml" ' +
          'media-type="application/xhtml+xml"/>' +
          '<item id="c1a" href="./ch1.xhtml" ' +
          'media-type="application/xhtml+xml"/>' +
          '<item id="c1b" href="CH1.XHTML" ' +
          'media-type="application/xhtml+xml"/>' +
          '<item id="c1c" href="%63h1.xhtml" ' +
          'media-type="application/xhtml+xml"/><item id="c2"');
      fastOk('epub repeated spine content kept', () =>
        epub.parseEpub(epubWith({opf: aliasOpf}), 'x'),
        r => r.passages.length === 12 && r.meta.chapters.length === 4 &&
          r.meta.chapters.every(c => c.title === 'Chapter One' &&
            c.passages === 3));
    }
    // NO-GO round 4: OPDS 2.0 null shapes. Untrusted JSON with
    // null/non-object publications, navigation, links, images,
    // metadata, and authors used to crash with a TypeError
    // (links:[null] dereferenced l.href); now they are dropped
    // or defaulted and the valid entries still parse.
    fastOk('opds2 null shapes', () => opds.parseOpds(JSON.stringify({
      metadata: null,
      publications: [null, 'x', {metadata: null, links: [null]},
        {metadata: {title: 'Real', identifier: 123, description: null,
            author: [null, {name: null}, 'Ann', 42]},
          links: [null, {href: null}, {href: 42, type: null},
            {rel: 'http://opds-spec.org/acquisition', href: 'real.epub',
              type: 'application/epub+zip'}],
          images: [null, {href: null}, {href: 'real.jpg'}]}],
      navigation: [null, {title: null, links: null},
        {title: 'Browse', links: [null,
          {href: 'nav', type: 'application/opds+json'}]}],
      links: [null, {rel: 'next', href: null},
        {rel: ['next'], href: 'page2'}],
    }), 'https://e.com/opds/'),
      r => r.title === 'OPDS catalog' && r.entries.length === 2 &&
        r.entries[0].title === 'Real' && r.entries[0].id === '123' &&
        r.entries[0].author === 'Ann, 42' &&
        r.entries[0].epubUrl === 'https://e.com/opds/real.epub' &&
        r.entries[0].coverUrl === 'https://e.com/opds/real.jpg' &&
        r.entries[1].navigationUrl === 'https://e.com/opds/nav' &&
        r.nextUrl === 'https://e.com/opds/page2');
    fastOk('opds null root and body', () => [
      opds.parseOpdsJson(null, 'https://e.com/'),
      opds.parseOpdsJson('x', 'https://e.com/'),
      opds.parseOpds(null, 'https://e.com/'),
      opds.parseOpdsJson({metadata: 'x', publications: 'x',
        navigation: {}, links: 'x'}, 'https://e.com/')],
      r => r[0].entries.length === 0 && r[0].title === 'OPDS catalog' &&
        r[1].entries.length === 0 && r[2] === null &&
        r[3].entries.length === 0);
    fastThrow('opds atom null body', () =>
      opds.parseOpdsAtom(null, 'https://e.com/'),
      /catalog: malformed OPDS feed/);
    // NO-GO round 5: inflate block/symbol floods. Fixed Huffman
    // tables are cached (built once), and blocks/symbols/empty
    // blocks/dynamic blocks are bounded against the declared
    // output — empty/tiny-block streams that produce little or
    // no output used to burn unbounded CPU under the byte budget
    // (each fixed block rebuilt 288+32 Huffman entries).
    const bitWriter = () => {
      const bits = [];
      return {
        push(v, n) { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); },
        code(c, n) { for (let i = n - 1; i >= 0; i--) bits.push((c >> i) & 1); },
        bytes() {
          const out = new Uint8Array(Math.ceil(bits.length / 8));
          bits.forEach((b, i) => { out[i >> 3] |= b << (i & 7); });
          return out;
        },
      };
    };
    const fixedFlood = (n, byte) => {
      const w = bitWriter();
      for (let b = 0; b < n; b++) {
        w.push(b === n - 1 ? 1 : 0, 1); w.push(1, 2); // fixed block
        if (byte !== undefined) w.code(0x30 + byte, 8); // literal
        w.code(0, 7); // end-of-block
      }
      return w.bytes();
    };
    fastThrow('inflate empty fixed flood, declared 0', () =>
      epub.inflate(fixedFlood(200000), 0),
      /too many empty deflate blocks \(cap 1024\)/);
    fastThrow('inflate empty fixed flood, declared huge', () =>
      epub.inflate(fixedFlood(200000), 10000000),
      /too many empty deflate blocks \(cap 1024\)/);
    fastThrow('inflate 1-byte fixed block symbol flood', () =>
      epub.inflate(fixedFlood(200000, 65), 200000),
      /too many deflate symbols for declared entry size/);
    fastOk('inflate many fixed blocks within bound', () =>
      epub.inflate(fixedFlood(5000, 65), 5000),
      r => r.length === 5000 && r.every(b => b === 65));
    { // Empty stored blocks: 5 bytes each, no output.
      const stored = new Uint8Array(200000 * 5);
      for (let i = 0; i < 200000; i++)
        stored.set([i === 199999 ? 1 : 0, 0, 0, 255, 255], i * 5);
      fastThrow('inflate empty stored flood', () =>
        epub.inflate(stored, 0),
        /too many empty deflate blocks \(cap 1024\)/);
    }
    { // Dynamic blocks each emitting 1 byte: header table rebuild
      // per block is the expensive kind, bounded vs declared size.
      // Code-length code: symbols 0/1/17/18 at length 2
      // (canonical codes 00/01/10/11); lit code: 'A' and EOB at
      // length 1 (codes 0/1); distance code empty.
      const dynBlock = (w, final) => {
        w.push(final ? 1 : 0, 1); w.push(2, 2); // dynamic
        w.push(0, 5); w.push(0, 5); w.push(14, 4); // hlit/hdist/hclen
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12,
          3, 13, 2, 14, 1, 15];
        for (let i = 0; i < 18; i++)
          w.push([0, 1, 17, 18].includes(order[i]) ? 2 : 0, 3);
        w.code(3, 2); w.push(54, 7); // 65 zero lengths (11+54)
        w.code(1, 2); // length 1 for 'A' (symbol 65)
        w.code(3, 2); w.push(127, 7); // 138 zeros
        w.code(3, 2); w.push(41, 7); // 52 zeros -> symbol 256 next
        w.code(1, 2); // length 1 for end-of-block
        w.code(0, 2); // distance length 0
        w.code(0, 1); // literal 'A'
        w.code(1, 1); // end-of-block
      };
      const one = bitWriter(); dynBlock(one, true);
      fastOk('inflate dynamic block fixture is valid', () =>
        epub.inflate(one.bytes(), 1),
        r => r.length === 1 && r[0] === 65);
      const w = bitWriter();
      for (let b = 0; b < 5000; b++) dynBlock(w, b === 4999);
      fastThrow('inflate dynamic block flood', () =>
        epub.inflate(w.bytes(), 5000),
        /too many dynamic deflate blocks for declared entry size/);
    }
    // NO-GO round 5: buildSegments linear + picker token cap.
    fastOk('buildSegments many ranges+marks', () =>
      rt2.buildSegments('a '.repeat(100000),
        Array.from({length: 50000}, (_, i) =>
          ({start: i * 4, end: i * 4 + 1})), [{text: 'a'}]),
      r => r.map(x => x.text).join('') === 'a '.repeat(100000) &&
        r.filter(x => x.mark === 0).length === 100000);
    fastOk('buildSegments many absent marks', () =>
      rt2.buildSegments('word '.repeat(40000), [],
        Array.from({length: 20000}, (_, i) => ({text: 'word' + i}))
          .concat([{text: 'word'}])),
      r => r.filter(x => x.mark === 20000).length === 40000);
    fastOk('buildSegments duplicate marks', () =>
      rt2.buildSegments('alice '.repeat(20000), [],
        Array.from({length: 50000}, () => ({text: 'alice'}))),
      r => r.filter(x => x.mark === 0).length === 20000);
    fastThrow('picker token cap', () =>
      rt2.tokenizeForSelection('字'.repeat(1000000)),
      /passage too long for the picker \(cap 2000 tokens\)/);
    fastOk('picker tokens at cap', () =>
      rt2.tokenizeForSelection('字'.repeat(2000)),
      r => r.length === 2000);
    // NO-GO round 5: OPDS href scheme allowlist (atom + json,
    // acquisition/navigation/cover/next, entity-encoded and
    // whitespace/case-disguised schemes, valid fallback wins).
    fastOk('opds atom href schemes', () => opds.parseOpds(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>L</title>' +
      '<link rel="next" href="javascript:alert(1)"/>' +
      '<link rel="next" href="/page2"/>' +
      '<entry><title>NavFallback</title><id>1</id>' +
      '<link rel="http://opds-spec.org/acquisition" ' +
      'href="javascript&#58;alert(1)" type="application/epub+zip"/>' +
      '<link rel="subsection" href="fiction" ' +
      'type="application/atom+xml"/></entry>' +
      '<entry><title>Good</title><id>2</id>' +
      '<link rel="http://opds-spec.org/image" ' +
      'href="data:image/png;base64,AAAA"/>' +
      '<link rel="http://opds-spec.org/acquisition" ' +
      'href="file:///etc/passwd" type="application/epub+zip"/>' +
      '<link rel="http://opds-spec.org/acquisition" href="/b.epub" ' +
      'type="application/epub+zip"/></entry>' +
      '<entry><title>OnlyBad</title><id>3</id>' +
      '<link rel="http://opds-spec.org/acquisition" ' +
      'href=" JaVaScRiPt:alert(1)" type="application/epub+zip"/>' +
      '</entry></feed>', 'https://e.com/opds'),
      r => r.nextUrl === 'https://e.com/page2' &&
        r.entries.length === 2 &&
        r.entries[0].navigationUrl === 'https://e.com/fiction' &&
        !r.entries[0].epubUrl &&
        r.entries[1].epubUrl === 'https://e.com/b.epub' &&
        !r.entries[1].coverUrl);
    fastOk('opds2 href schemes', () => opds.parseOpds(JSON.stringify({
      metadata: {title: 'F'},
      links: [{rel: 'next', href: 'data:text/html,x'},
        {rel: 'next', href: 'page2'}],
      publications: [
        {metadata: {title: 'BadThenGood'}, links: [
          {rel: 'http://opds-spec.org/acquisition',
            href: 'javascript:alert(1)', type: 'application/epub+zip'},
          {rel: 'http://opds-spec.org/acquisition', href: 'good.epub',
            type: 'application/epub+zip'}],
         images: [{href: 'file:///x.jpg'}, {href: 'cover.jpg'}]},
        {metadata: {title: 'NavFallback'}, links: [
          {rel: 'http://opds-spec.org/acquisition',
            href: 'blob:https://e.com/x', type: 'application/epub+zip'},
          {rel: 'subsection', href: 'nav',
            type: 'application/opds+json'}]},
      ]}), 'https://e.com/opds/'),
      r => r.nextUrl === 'https://e.com/opds/page2' &&
        r.entries.length === 2 &&
        r.entries[0].epubUrl === 'https://e.com/opds/good.epub' &&
        r.entries[0].coverUrl === 'https://e.com/opds/cover.jpg' &&
        r.entries[1].navigationUrl === 'https://e.com/opds/nav' &&
        !r.entries[1].epubUrl);
    // NO-GO round 5: library/meta/passages/views shape guards +
    // package passage caps. Malformed shapes fail by name or drop
    // the bad entry/field; valid content still parses.
    const guard = require(process.argv[1] + '/package-guard.js');
    fastOk('guard meta malformed optionals', () => guard.guardMeta({
      slug: 'x', title: 'T', chapters: 'no', version: 'v2',
      settings: [null, {id: 'a', label: 'A', type: 'toggle',
        default: true}, {id: 'b', label: 'B', type: 'bogus'}],
      plugins: [{id: 'p', capabilities: 'no',
        rail: {icon: 'i', label: 'L', panel: 'notes'}}, null]}),
      r => r.slug === 'x' && r.kind === 'package' &&
        r.chapters === undefined && r.version === undefined &&
        r.settings.length === 1 && r.plugins.length === 1 &&
        r.plugins[0].rail.panel === 'notes');
    fastThrow('guard meta null', () => guard.guardMeta(null),
      /Invalid meta\.json: slug\/title required/);
    fastThrow('guard meta chapters cap', () => guard.guardMeta({
      slug: 'x', title: 'T',
      chapters: Array.from({length: 10001}, () =>
        ({id: 'c', title: 'C', passages: 1}))}),
      /meta\.json: too many chapters \(cap 10000\)/);
    fastOk('guard passages malformed entries', () =>
      guard.guardPassages({passages: [null, 'x',
        {id: 'a', en: 'hi'}, {id: 'a', en: 'dup'},
        {id: 'b', zh: {x: 1}, en: 'yo'}, {id: 'c'}],
        spans: [null, {passageId: 'a', text: 'hi', detail: 'd'}]}),
      r => r.passages.length === 2 && r.passages[0].en === 'hi' &&
        r.passages[1].en === 'yo' && r.spans.length === 1);
    fastThrow('guard passages root shape', () =>
      guard.guardPassages([]), /passages\.json: malformed/);
    fastThrow('guard passages count cap', () =>
      guard.guardPassages({passages: new Array(250001).fill(null)}),
      /passages\.json: too many passages \(cap 250000\)/);
    fastThrow('guard passage field cap', () =>
      guard.guardPassages({passages: [{id: 'a',
        en: 'x'.repeat(20001)}]}),
      /passage field too large \(cap 20000 characters\)/);
    { const big = 'x'.repeat(20000);
      fastThrow('guard passage total chars cap', () =>
        guard.guardPassages({passages: Array.from({length: 900},
          (_, i) => ({id: 'p' + i, en: big}))}),
        /book text too large \(cap 16777216 passage characters\)/);
    }
    fastOk('guard view malformed entries', () =>
      guard.guardView({id: 'v', title: 'V',
        augmentations: [null, {passageId: 'a', py: 'pin'}],
        entities: [null, {name: 'Alice', kind: 'person',
          detail: 'd'}],
        settings: 'no'}, 'views/v.json'),
      r => r.view.augmentations.length === 1 &&
        r.view.entities.length === 1 && r.textChars > 0);
    fastThrow('guard view null', () =>
      guard.guardView(null, 'views/x.json'),
      /views\/x\.json: malformed view \(id\/title required\)/);
    fastThrow('guard view entities cap', () =>
      guard.guardView({id: 'v', title: 'V',
        entities: new Array(50001).fill(null)}, 'views/v.json'),
      /too many entities \(cap 50000\)/);
    fastThrow('guard views index shape', () =>
      guard.guardViewsIndex({views: 'x'}),
      /views\/index\.json: malformed view index/);
    fastOk('guard library malformed entries + schemes', () =>
      guard.guardLibrary({books: ['alice', '../etc', null, 42,
        {slug: 'b', title: {}, url: 'javascript:alert(1)'},
        {slug: 'c', url: 'c/'}, {slug: 'd'}]},
        'https://e.com/lib/library.json'),
      r => r.length === 3 && r[0].slug === 'alice' &&
        r[1].url === 'https://e.com/lib/c/' &&
        r[2].url === 'https://e.com/lib/d/');
    fastThrow('guard library root shape', () =>
      guard.guardLibrary({books: 'x'}, 'https://e.com/library.json'),
      /catalog: malformed library\.json/);
    fastThrow('guard library entry cap', () =>
      guard.guardLibrary({books: new Array(501).fill('a')},
        'https://e.com/library.json'),
      /catalog: too many entries \(501, cap 500\)/);
    // Real repo packages pass the guards unchanged in count.
    fastOk('guard real packages', () => {
      const out = {};
      for (const slug of ['alice', 'three-kingdoms', 'sanguo']) {
        const dir = process.argv[2] + '/' + slug;
        const meta = guard.guardMeta(JSON.parse(
          fs.readFileSync(dir + '/meta.json')));
        const {passages, spans} = guard.guardPassages(JSON.parse(
          fs.readFileSync(dir + '/passages.json')));
        const idx = guard.guardViewsIndex(JSON.parse(
          fs.readFileSync(dir + '/views/index.json')));
        const views = idx.map(f => guard.guardView(JSON.parse(
          fs.readFileSync(dir + '/views/' + f)), 'views/' + f).view);
        out[slug] = [meta.slug, passages.length, spans.length,
          views.length];
      }
      return out;
    }, r => r.alice[1] === 12 && r.sanguo[1] === 3694 &&
      r['three-kingdoms'][2] === 34);
    // NO-GO round 6: spans index map + entity counts single pass
    // + memoized stats prefix. Timed at package-cap scale: the
    // old per-passage span filter / per-entity book filter were
    // quadratic here.
    fastOk('spans index map at cap scale', () => {
      const spans = Array.from({length: 100000}, (_, i) => ({
        passageId: 'p' + (i % 1000), kind: 'vocab',
        text: 'w' + i, detail: ''}));
      const index = rt2.indexSpansByPassage(spans);
      let total = 0;
      for (let i = 0; i < 250000; i++)
        total += (index.get('p' + (i % 1000)) ?? []).length;
      return {size: index.size, total,
        first: index.get('p7')[0].text,
        missing: index.get('nope')};
    }, r => r.size === 1000 && r.total === 25000000 &&
      r.first === 'w7' && r.missing === undefined);
    fastOk('entity counts single pass (suffix/dup/empty)', () => {
      const entities = [{name: 'Alice'}, {name: 'lice'},
        {name: 'Alice'}, {name: 'Bob'}, {name: ''}];
      const passages = [{id: 'a', en: 'Alice met Alice'},
        {id: 'b', en: 'Bob and Alice'}, {id: 'c', zh: '爱丽丝'}];
      return rt2.entityPassageCounts(entities, passages);
    }, r => JSON.stringify(r) === JSON.stringify([2, 2, 2, 1, 3]));
    fastOk('entity counts at cap scale', () => {
      const entities = Array.from({length: 10000}, (_, i) =>
        ({name: 'Entity' + i + 'Name'}));
      const passages = Array.from({length: 10000}, (_, i) => ({
        id: 'p' + i,
        en: 'some prose Entity123Name and Entity9999Name here ' + i}));
      const counts = rt2.entityPassageCounts(entities, passages);
      return [counts[123], counts[9999], counts[0],
        counts.reduce((n, c) => n + c, 0)];
    }, r => JSON.stringify(r) === JSON.stringify(
      [10000, 10000, 0, 20000]));
    // Build 19 character lookup: alias marks (longest-first,
    // single-char forms never mark), counts over zh+en by alias,
    // dictionary alias lookup, guard schema + caps.
    fastOk('entity alias marks longest-first, no single-char', () => {
      const ents = [
        {name: '劉備', kind: 'character', detail: 'd',
         aliases: ['玄德', '劉玄德', '備', 'Liu Bei', 'Xuande']},
        {name: '關羽', kind: 'character', detail: 'd',
         aliases: ['雲長', '玄德']}];
      const marks = rt2.buildEntityMarks(ents);
      const segs = rt2.buildSegments(
        '劉玄德與玄德、劉備同行，備好酒。Liu Bei and Xuande.',
        [], marks);
      return {texts: marks.map(m => m.text),
        marked: segs.filter(x => x.mark !== undefined)
          .map(x => [x.text, marks[x.mark].entity.name])};
    }, r => !r.texts.includes('備') &&
      r.texts.indexOf('劉玄德') < r.texts.indexOf('玄德') &&
      JSON.stringify(r.marked) === JSON.stringify([
        ['劉玄德', '劉備'], ['玄德', '劉備'], ['劉備', '劉備'],
        ['Liu Bei', '劉備'], ['Xuande', '劉備']]));
    fastOk('entity counts by alias over zh+en', () => {
      const ents = [{name: '劉備', aliases: ['玄德', 'Liu Bei']},
        {name: '關羽', aliases: ['雲長']}];
      const passages = [
        {id: 'a', zh: '玄德與雲長', en: 'Xuande met Yunchang'},
        {id: 'b', zh: '劉備登壇', en: 'Liu Bei ascends'},
        {id: 'c', zh: '曹操大笑', en: 'Cao Cao laughs'}];
      return rt2.entityPassageCounts(ents, passages);
    }, r => JSON.stringify(r) === JSON.stringify([2, 1]));
    fastOk('dictionary alias lookup finds character', () => {
      const dict = rt2.buildDictionary([], [
        {name: '劉備', kind: 'character', detail: 'founder of Shu',
         aliases: ['玄德', 'Xuande'], englishName: 'Liu Bei'}]);
      const byZh = rt2.lookupDictionary('玄德', dict);
      const byEn = rt2.lookupDictionary('xuande', dict);
      return [byZh[0]?.text, byEn[0]?.text,
        byZh[0]?.entity?.englishName, dict.length];
    }, r => JSON.stringify(r) ===
      JSON.stringify(['劉備', '劉備', 'Liu Bei', 1]));
    fastOk('resolveEntity by name and alias', () => {
      const ents = [{name: '劉備', aliases: ['劉玄德']}];
      return [rt2.resolveEntity(ents, '劉備')?.name,
        rt2.resolveEntity(ents, '劉玄德')?.name,
        rt2.resolveEntity(ents, '曹操')];
    }, r => r[0] === '劉備' && r[1] === '劉備' && r[2] === undefined);
    fastOk('guard entity character schema kept + counted', () =>
      guard.guardView({id: 'v', title: 'V', entities: [
        {name: '劉備', kind: 'character', detail: 'd',
         aliases: ['玄德', 'Liu Bei', '劉備', 7],
         englishName: 'Liu Bei', pinyin: 'Liú Bèi',
         courtesyName: '玄德 Xuándé', faction: 'Shu 蜀',
         relations: [{name: '關羽', relation: 'sworn brother'},
           '張飛', {bogus: 1}],
         firstAppearance: {passageId: 'p1',
           chapterLabel: '第一回'}},
        {name: 'Alice', kind: 'character', detail: 'plain'}]},
        'views/v.json'),
      r => { const e = r.view.entities[0];
        return e.aliases.join() === '玄德,Liu Bei' &&
          e.faction === 'Shu 蜀' && e.relations.length === 2 &&
          e.relations[1].name === '張飛' &&
          e.firstAppearance.passageId === 'p1' &&
          r.view.entities[1].aliases === undefined &&
          r.entityNameChars ===
            '劉備玄德Liu BeiAlice'.length; });
    fastThrow('guard entity aliases cap', () =>
      guard.guardView({id: 'v', title: 'V', entities: [
        {name: 'x', detail: 'd',
         aliases: Array.from({length: 17}, (_, i) => 'a' + i)}]},
        'views/v.json'), /too many entity aliases \(cap 16\)/);
    fastThrow('guard entity alias oversize', () =>
      guard.guardView({id: 'v', title: 'V', entities: [
        {name: 'x', detail: 'd', aliases: ['a'.repeat(201)]}]},
        'views/v.json'), /entity alias too large \(cap 200/);
    fastThrow('guard entity relations cap', () =>
      guard.guardView({id: 'v', title: 'V', entities: [
        {name: 'x', detail: 'd',
         relations: Array.from({length: 17}, () => 'y')}]},
        'views/v.json'), /too many entity relations \(cap 16\)/);
    // Validator NO-GO build 19: suffix/shared patterns must
    // count even when the longer pattern's entity was already
    // counted via a different alias in the same passage (the
    // old chain-stop undercounted "lice" in "Xuande Alice").
    fastOk('entity counts suffix/shared not undercounted', () => {
      const suffix = rt2.entityPassageCounts(
        [{name: 'Alice', aliases: ['Xuande']}, {name: 'lice'}],
        [{id: 'a', en: 'Xuande met Alice'}]);
      const shared = rt2.entityPassageCounts(
        [{name: 'Liu Bei', aliases: ['Xuande']},
         {name: 'Liu Bei'}],
        [{id: 'a', en: 'Xuande, that is Liu Bei'}]);
      const marks = rt2.marksInText(
        rt2.indexMarks(rt2.buildEntityMarks(
          [{name: 'Alice', aliases: ['Xuande']},
           {name: 'lice'}])),
        'Xuande met Alice').map(m => m.text).sort();
      return {suffix, shared, marks};
    }, r => JSON.stringify(r.suffix) === '[1,1]' &&
      JSON.stringify(r.shared) === '[1,1]' &&
      JSON.stringify(r.marks) === '["Alice","Xuande","lice"]');
    // Validator NO-GO build 19: whitespace/punctuation aliases
    // drop, duplicate/self relations drop, an oversize
    // firstAppearance passageId drops whole (never truncated
    // into a wrong id), oversize label drops only the label.
    fastOk('guard alias/relation/firstAppearance hygiene', () =>
      guard.guardView({id: 'v', title: 'V', entities: [
        {name: ' 劉備 ', kind: 'character', detail: 'd',
         aliases: ['  ', '，。', '·', ' 玄德 ', '玄德'],
         relations: [{name: '關羽', relation: 'brother'},
           {name: '關羽', relation: 'brother again'},
           {name: '劉備', relation: 'self'},
           {name: '玄德', relation: 'self alias'},
           {name: '無名氏', relation: 'ghost stays'}],
         firstAppearance: {passageId: 'p'.repeat(501),
           chapterLabel: '第一回'}},
        {name: '關羽', kind: 'character', detail: 'd',
         firstAppearance: {passageId: 'p9',
           chapterLabel: '章'.repeat(301)}},
        {name: '。', kind: 'character', detail: 'punct only'}]},
        'views/v.json'),
      r => { const [a, b] = r.view.entities;
        return r.view.entities.length === 2 &&
          a.name === '劉備' &&
          JSON.stringify(a.aliases) === '["玄德"]' &&
          JSON.stringify(a.relations.map(x => x.name)) ===
            '["關羽","無名氏"]' &&
          a.firstAppearance === undefined &&
          b.firstAppearance.passageId === 'p9' &&
          b.firstAppearance.chapterLabel === undefined; });
    fastOk('reading minutes prefix sums', () => {
      const passages = Array.from({length: 50000}, (_, i) => ({
        id: 'p' + i, en: 'one two three four five six seven'}));
      const prefix = rt2.readingMinutesPrefix(passages);
      let acc = 0;
      for (let i = 0; i < 50000; i++)
        acc += rt2.readingMinutesBetween(prefix, i, i + 1);
      return {acc, whole: rt2.readingMinutes(passages),
        slice: rt2.readingMinutesBetween(prefix, 10, 20),
        direct: rt2.readingMinutes(passages, 10, 20)};
    }, r => Math.abs(r.acc - r.whole) < 1e-6 &&
      Math.abs(r.slice - r.direct) < 1e-9);
    // NO-GO round 6: XML comments/CDATA in metadata scanning.
    // Commented entries do not count toward the cap, CDATA title
    // text is not markup, comment text does not leak into fields.
    fastOk('opds comments/CDATA not markup', () => opds.parseOpds(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>L</title>' +
      '<!-- <entry><title>Fake</title></entry> -->'.repeat(600) +
      '<entry><title><![CDATA[Real </title><entry>fake]]></title>' +
      '<id>1</id><summary>Hi <!-- secret > stuff --> there</summary>' +
      '<!-- <link rel="http://opds-spec.org/acquisition" ' +
      'href="/fake.epub" type="application/epub+zip"/> -->' +
      '<link rel="http://opds-spec.org/acquisition" href="/real.epub" ' +
      'type="application/epub+zip"/></entry></feed>',
      'https://e.com/opds'),
      r => r.entries.length === 1 &&
        r.entries[0].title === 'Real </title><entry>fake' &&
        r.entries[0].summary === 'Hi there' &&
        r.entries[0].epubUrl === 'https://e.com/real.epub');
    fastOk('epub commented rootfile/title/item + encryption', () => {
      const commentedContainer = container.replace('<rootfiles>',
        '<rootfiles><!-- <rootfile full-path="OEBPS/fake.opf"/> -->');
      const commentedOpf = opf
        .replace('<dc:title>', '<!-- <dc:title>Fake</dc:title> --><dc:title>')
        .replace('<item id="c2"',
          '<!-- <item id="cX" href="fake.xhtml" ' +
          'media-type="application/xhtml+xml"/> --><item id="c2"');
      const encryption = '<?xml version="1.0"?><encryption ' +
        'xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
        '<!-- <EncryptedData><EncryptionMethod Algorithm="x"/>' +
        '<CipherReference URI="OEBPS/ch1.xhtml"/></EncryptedData> -->' +
        '<![CDATA[<EncryptedData>not real</EncryptedData>]]>' +
        '</encryption>';
      return epub.parseEpub(zip([['mimetype', 'application/epub+zip', 0],
        ['META-INF/container.xml', commentedContainer, 8],
        ['META-INF/encryption.xml', encryption, 8],
        ['OEBPS/content.opf', commentedOpf, 8],
        ['OEBPS/nav.xhtml', nav, 8], ['OEBPS/ch1.xhtml', ch1, 8],
        ['OEBPS/ch2.xhtml', ch2, 0], ['OEBPS/cover.jpg', 'JPEGDATA', 0]]),
        'x');
    }, r => r.meta.title === 'Test & Tales' && r.passages.length === 6);
    fastOk('stripTags comment/PI/CDATA', () =>
      epub.stripTags('a <!-- x > y --> b <?pi <b>?> ' +
        '<![CDATA[<keep>]]> <span title="1>2">c</span>'),
      r => r === 'a b <keep> c');
    fastOk('xml comment flood linear', () => opds.parseOpds(
      '<feed><title>T</title>' +
      '<!-- <entry><link href="x"/> -->'.repeat(20000) +
      '<entry><title>Real</title><id>1</id>' +
      '<link rel="subsection" href="nav"/></entry></feed>',
      'https://e.com/'),
      r => r.entries.length === 1 &&
        r.entries[0].navigationUrl === 'https://e.com/nav');
    // NO-GO round 6: TOC anchor pending ids — an id on an empty
    // element belongs to the next text block.
    fastOk('xhtml pending anchor ids', () => epub.xhtmlBlocks(
      '<section id="s"><h1>Head</h1><p>body text</p></section>' +
      '<div id="x"></div><p>next para</p>' +
      '<p><a id="y"></a></p><p>last para</p>'),
      r => JSON.stringify(r.map(b => [b.text, b.heading, b.ids])) ===
        JSON.stringify([['Head', 1, ['s']], ['body text', 0, []],
          ['next para', 0, ['x']], ['last para', 0, ['y']]]));
    fastOk('epub TOC anchor on empty element starts chapter', () => {
      const doc = '<html><body><p>Intro text here.</p>' +
        '<div id="part2"></div><p>Second part begins.</p>' +
        '<p>More second part.</p></body></html>';
      const tocNav = '<html><body><nav epub:type="toc"><ol>' +
        '<li><a href="ch1.xhtml">Part One</a></li>' +
        '<li><a href="ch1.xhtml#part2">Part Two</a></li>' +
        '</ol></nav></body></html>';
      return epub.parseEpub(zip([['mimetype', 'application/epub+zip', 0],
        ['META-INF/container.xml', container, 8],
        ['OEBPS/content.opf', opf, 8], ['OEBPS/nav.xhtml', tocNav, 8],
        ['OEBPS/ch1.xhtml', doc, 8], ['OEBPS/ch2.xhtml', ch2, 0]]), 'x');
    }, r => r.meta.chapters.length === 3 &&
      r.meta.chapters[1].title === 'Part Two' &&
      r.meta.chapters[1].passages === 2);
    // NO-GO round 6: slug content hash — same title+identifier,
    // different text = different book; same text, any source =
    // same slug (progress kept on re-import).
    fastOk('epub slug content hash', () => {
      const other = zip([['mimetype', 'application/epub+zip', 0],
        ['META-INF/container.xml', container, 8],
        ['OEBPS/content.opf', opf, 8], ['OEBPS/nav.xhtml', nav, 8],
        ['OEBPS/ch1.xhtml', ch1, 8],
        ['OEBPS/ch2.xhtml',
          '<html><body><h1>Chapter Two</h1>' +
          '<p>Completely different ending.</p></body></html>', 0],
        ['OEBPS/cover.jpg', 'JPEGDATA', 0]]);
      const a = epub.parseEpub(bytes, 'https://a.example/x.epub');
      const b = epub.parseEpub(other, 'https://a.example/x.epub');
      const c = epub.parseEpub(bytes, 'file:///elsewhere.epub');
      return [a.meta.slug, b.meta.slug, c.meta.slug];
    }, r => r[0] !== r[1] && r[0] === r[2] &&
      r[0].startsWith('epub-test-tales-'));
    // NO-GO round 6: OPDS typeless links (atom + json).
    fastOk('opds atom typeless links', () => opds.parseOpds(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>L</title>' +
      '<entry><title>TypelessEpub</title><id>1</id>' +
      '<link rel="http://opds-spec.org/acquisition" href="/a.epub"/></entry>' +
      '<entry><title>BareEpubHref</title><id>2</id>' +
      '<link href="/b.epub"/></entry>' +
      '<entry><title>TypelessPdf</title><id>3</id>' +
      '<link rel="http://opds-spec.org/acquisition" href="/c.pdf"/></entry>' +
      '<entry><title>TypedPdf</title><id>4</id>' +
      '<link rel="http://opds-spec.org/acquisition" href="/d" ' +
      'type="application/pdf"/></entry>' +
      '<entry><title>TypelessNav</title><id>5</id>' +
      '<link rel="subsection" href="fiction"/></entry>' +
      '<entry><title>UpperType</title><id>6</id>' +
      '<link rel="http://opds-spec.org/acquisition" href="/e" ' +
      'type="APPLICATION/EPUB+ZIP"/></entry></feed>',
      'https://e.com/opds'),
      r => r.entries.length === 6 &&
        r.entries[0].epubUrl === 'https://e.com/a.epub' &&
        r.entries[1].epubUrl === 'https://e.com/b.epub' &&
        r.entries[2].pdfUrl === 'https://e.com/c.pdf' &&
        r.entries[3].pdfUrl === 'https://e.com/d' &&
        r.entries[4].navigationUrl === 'https://e.com/fiction' &&
        r.entries[5].epubUrl === 'https://e.com/e');
    fastOk('opds2 typeless links', () => opds.parseOpds(JSON.stringify({
      metadata: {title: 'F'},
      publications: [
        {metadata: {title: 'TypelessAcq'}, links: [
          {rel: 'http://opds-spec.org/acquisition', href: 'a.epub'}]},
        {metadata: {title: 'BareEpub'}, links: [{href: 'b.epub'}]},
        {metadata: {title: 'TypelessPdf'}, links: [
          {rel: 'http://opds-spec.org/acquisition', href: 'c.pdf'}]},
      ],
      navigation: [
        {title: 'TypelessNav', links: [{href: 'fiction'}]},
        {title: 'RelNav', links: [{rel: 'subsection', href: 'more'}]},
      ]}), 'https://e.com/opds/'),
      r => r.entries.length === 5 &&
        r.entries[0].epubUrl === 'https://e.com/opds/a.epub' &&
        r.entries[1].epubUrl === 'https://e.com/opds/b.epub' &&
        r.entries[2].pdfUrl === 'https://e.com/opds/c.pdf' &&
        r.entries[3].navigationUrl === 'https://e.com/opds/fiction' &&
        r.entries[4].navigationUrl === 'https://e.com/opds/more');
    // NO-GO round 6: phrase continuation offsets — chunks carry
    // exact field offsets; a repeated phrase tints the picked
    // occurrence and a boundary-spanning phrase tints both parts.
    fastOk('phrase continuation offsets', () => {
      const pag = require(process.argv[1] + '/paginate.js');
      const layout = pag.readerLayout(393, 420, '',
        {railInset: 76, headerHeight: 64, footerHeight: 24});
      const sentence = 'alpha beta gamma delta epsilon zeta. ';
      const passage = {id: 'ch1-p001', en: sentence.repeat(30)};
      const opts = {showPinyin: true, showEnglish: true,
        spanCount: 0, hasMargin: false};
      const chunks = pag.splitPassage(passage, layout,
        pag.typeSizes(17), opts);
      const joined = chunks.map(c => c.en).join('');
      let cumulative = 0;
      const offsetsOk = chunks.every(c => {
        const ok = (c.offsets?.en ?? 0) === cumulative;
        cumulative += c.en.length;
        return ok;
      });
      // Second occurrence of 'beta' overall.
      const firstBeta = passage.en.indexOf('beta');
      const secondBeta = passage.en.indexOf('beta', firstBeta + 1);
      const picked = {start: secondBeta, end: secondBeta + 4};
      const tinted = chunks.flatMap(c => {
        const local = rt2.rangeInChunk(
          picked, c.offsets?.en ?? 0, c.en.length);
        return local ? [c.en.slice(local.start, local.end)] : [];
      });
      // Phrase spanning the first chunk boundary.
      const boundary = chunks[0].en.length;
      const spanning = {start: boundary - 3, end: boundary + 4};
      const parts = chunks.flatMap(c => {
        const local = rt2.rangeInChunk(
          spanning, c.offsets?.en ?? 0, c.en.length);
        return local ? [c.en.slice(local.start, local.end)] : [];
      });
      // Fill-split path (paginate) carries offsets too.
      const spreads = pag.paginate(
        [{id: 'ch1-p000', en: 'Short intro passage here.'}, passage],
        layout, pag.typeSizes(17), () => opts);
      const pagedChunks = spreads.flatMap(sp => sp.columns.flat())
        .filter(c => pag.lineRef(c.id) === 'ch1-p001');
      return {joinedOk: joined === passage.en, offsetsOk,
        chunkCount: chunks.length, tinted, parts,
        wantSpan: passage.en.slice(spanning.start, spanning.end),
        pagedJoined: pagedChunks.map(c => c.en).join(''),
        pagedOffsets: pagedChunks.map(c => c.offsets?.en ?? 0)};
    }, r => r.joinedOk && r.offsetsOk && r.chunkCount > 1 &&
      JSON.stringify(r.tinted) === JSON.stringify(['beta']) &&
      r.parts.join('') === r.wantSpan && r.parts.length === 2 &&
      r.pagedJoined.length > 0 &&
      r.pagedOffsets.every((o, i) => i === 0 || o > r.pagedOffsets[i - 1]));
  }
  if (opds.parseOpds('{"books":["alice"]}', 'https://x.example/library.json') !== null) {
    console.log('FAIL opds sniff library.json'); fail++; }
  for (const [inp, want] of [
      ['example.com/opds', 'https://example.com/opds'],
      ['https://example.com/opds/books', 'https://example.com/opds/books'],
      ['https://example.com/feed.xml', 'https://example.com/feed.xml']])
    if (rt2.normalizeCatalogUrl(inp) !== want) {
      console.log('FAIL catalog normalize opds', inp,
        rt2.normalizeCatalogUrl(inp)); fail++; }
  // Phrase highlights: tokenizer offsets, range, merge, segments
  const text = 'Alice was beginning to get very tired.';
  const toks = rt2.tokenizeForSelection(text);
  if (!(toks.map(t => t.text).join('') === text &&
        toks.filter(t => t.selectable).length === 7)) {
    console.log('FAIL phrase tokens en', JSON.stringify(toks)); fail++; }
  const sel = toks.map((t, i) => [t, i]).filter(([t]) => t.selectable);
  const hl = rt2.rangeFromTokens('ch1-p001', 'en', text, toks,
    sel[1][1], sel[3][1]);
  if (hl.text !== 'was beginning to' || hl.start !== 6) {
    console.log('FAIL phrase range', JSON.stringify(hl)); fail++; }
  const zhText = '话说天下大势，分久必合。';
  const zhToks = rt2.tokenizeForSelection(zhText);
  const zhHl = rt2.rangeFromTokens('ch1-p001', 'zh', zhText, zhToks, 2, 5);
  if (zhHl.text !== '天下大势') {
    console.log('FAIL phrase range zh', JSON.stringify(zhHl)); fail++; }
  let ranges = rt2.addRangeHighlight([], hl, text);
  ranges = rt2.addRangeHighlight(ranges,
    rt2.rangeFromTokens('ch1-p001', 'en', text, toks, sel[3][1], sel[4][1]),
    text);
  if (!(ranges.length === 1 && ranges[0].text === 'was beginning to get')) {
    console.log('FAIL phrase merge', JSON.stringify(ranges)); fail++; }
  const segs = rt2.buildSegments(text, ranges, [{text: 'Alice'}]);
  if (!(segs.map(x => x.text).join('') === text &&
        segs.filter(x => x.highlighted).map(x => x.text).join('') ===
          'was beginning to get' &&
        segs.some(x => x.mark === 0 && x.text === 'Alice'))) {
    console.log('FAIL phrase segments', JSON.stringify(segs)); fail++; }
  const {buildMarkdownExport: bme, exportCount: ec} =
    require(process.argv[1] + '/export.js');
  const md = bme({title: 'Alice', passages: books['alice'].slice(0, 3),
    highlights: [], rangeHighlights: [{ref: books['alice'][0].id,
      text: 'was beginning'}], notes: {}, bookmarks: []});
  if (!(md.includes('## Highlights') && md.includes('> was beginning') &&
        ec({title: 'x', passages: [], highlights: [],
          rangeHighlights: [{ref: 'a', text: 'b'}], notes: {},
          bookmarks: []}) === 1)) {
    console.log('FAIL phrase export', md); fail++; }
  console.log('INFO epub/opds/phrase units ok, synthetic slug', pkg.meta.slug);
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
  const rubyMod = require(process.argv[1] + '/ruby.js');
  const actualHeight = (p, layout, sizes, factor, lsx = 1) => {
    const inner = layout.columnWidth - 14; // border 1+1 + padding 6+6
    const w = layout.innerSideBySide && p.zh && p.en ? (inner - 20) / 2 : inner;
    // Ruby actual: cell wrap at rendered cell widths (ruby.ts is
    // the geometry App.tsx sets), line = reading+base boxes.
    const ruby = rubyMod.validRubySegments(p);
    const zh = ruby
      ? rubyMod.estimateRubyLines(p.segments, sizes.zh, w) *
          rubyMod.rubyLineHeight(sizes.zh, lsx)
      : p.zh ? actualLines(p.zh, sizes.zh, w, 1) * sizes.zh * 1.65 * lsx : 0;
    const py = !ruby && p.py ? actualLines(p.py, sizes.py, w, factor) * sizes.py * 1.45 * lsx + 4 : 0;
    const en = p.en ? actualLines(p.en, sizes.en, w, factor) * sizes.en * 1.6 * lsx : 0;
    return (layout.innerSideBySide && p.zh && p.en
      ? Math.max(zh + py, en) : zh + py + en) + 14; // border+padding
  };
  for (const [slug, w, h, label, sizes, mw, lsx] of [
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
      ['sanguo', 852, 393, 'short-852x393', [24], undefined],
      // Ruby validator NO-GO: line-spacing extreme overflowed
      // (en safety 1.08) — grid must cover ls x margin.
      ['sanguo', 393, 852, 'folded-ls13-m40', [24], 40, 1.3],
      ['sanguo', 852, 393, 'short-ls13', [24], undefined, 1.3],
      ['alice', 393, 852, 'folded-ls13-m40', [24], 40, 1.3]]) {
    for (const ts of sizes) {
      const layout = readerLayout(w, h, '',
        {railInset: 76, headerHeight: 72, footerHeight: 24, marginWidth: mw});
      const spreads = paginate(books[slug], layout, typeSizes(ts),
        () => ({showPinyin: true, showEnglish: true, spanCount: 0, hasMargin: false, lineSpacing: lsx}));
      const fills = []; let over = 0, cols = 0;
      spreads.forEach((sp, si) => sp.columns.forEach(col => {
        cols++;
        // VStack gap={4} = 16dp between passages, none trailing.
        const used = col.reduce((n, p) =>
          n + actualHeight(p, layout, typeSizes(ts), 1.01, lsx), 0)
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
      if (!label.startsWith('short') && !label.includes('ls13') && !(med >= 0.84)) {
        console.log('FAIL actual underfill', slug, label, ts, med.toFixed(2)); fail++; }
      // Zero tolerance (round 2): every cell currently renders
      // overflow-free; the old <=2-or-3% allowance would have
      // waved through the folded-m40 Latin regression in part.
      if (over !== 0) {
        console.log('FAIL actual overflow', slug, label, ts, over, cols); fail++; }
    }
  }
}
// Build 19 phrase-boundary breaks (Cindy screenshot: zh/en broke
// mid-phrase). Unit: sentence beats nearer clause beats nearer
// word break beats mid-phrase; abbreviations/decimals are not
// sentence ends; kinsoku never cuts before closing punctuation.
// Measured on real books across geometries: zh/en boundary
// quality + zh/en fraction drift at each split boundary.
// Overflow + fill stay gated by the actual-fill simulation above.
{
  const zh = '話說天下大勢，分久必合，合久必分。周末七國分爭，并入於秦。及秦滅之後，楚漢分爭，又并入於漢。';
  const cut1 = chooseSplitCut(zh, 0.34);
  if (splitBoundaryAt(zh, cut1) !== 'sentence') {
    console.log('FAIL split prefers sentence', cut1, zh.slice(0, cut1)); fail++; }
  const en = 'He came, he saw, and then he conquered the whole province. Afterwards he rested.';
  const cut2 = chooseSplitCut(en, 0.55);
  if (splitBoundaryAt(en, cut2) === 'mid') {
    console.log('FAIL split en mid-word', cut2, en.slice(0, cut2)); fail++; }
  if (splitBoundaryAt('e.g. this', 4) === 'sentence' ||
      splitBoundaryAt('3.5 men', 2) === 'sentence' ||
      splitBoundaryAt('Mr. Smith', 3) === 'sentence' ||
      splitBoundaryAt('Dr. Watson', 3) === 'sentence' ||
      splitBoundaryAt('J. R. R. Tolkien', 2) === 'sentence' ||
      splitBoundaryAt('U.S. Army', 4) === 'sentence' ||
      splitBoundaryAt('Done. Next', 5) !== 'sentence') {
    console.log('FAIL splitBoundaryAt abbreviation'); fail++; }
  // Validator NO-GO build 19 (blocker): a 1-4 char secondary
  // field must never make a long passage unsplittable. Split
  // and fill-split both ways; the short field rides whole with
  // one side and is omitted (not '') from the other; text is
  // preserved exactly and no chunk/column overflows (no
  // scrolling column).
  {
    const lay = readerLayout(393, 852, '',
      {railInset: 76, headerHeight: 72, footerHeight: 24});
    const sizes = typeSizes(20);
    const o = {showPinyin: true, showEnglish: true,
      spanCount: 0, hasMargin: false};
    const zhLong = '話說天下大勢，分久必合，合久必分。'.repeat(30);
    for (let n = 1; n <= 4; n++) {
      const en = 'x'.repeat(n), py = 'y'.repeat(n);
      const passage = {id: 'short-p001', zh: zhLong, en, py};
      const chunks = splitPassage({...passage}, lay, sizes, o);
      const join = f => chunks.map(c => c[f] ?? '').join('');
      if (!(chunks.length > 1 && join('zh') === zhLong &&
          join('en') === en && join('py') === py &&
          chunks.every(c => c.zh !== '' && c.en !== '' &&
            c.py !== '') &&
          chunks.every(c => estimatePassageHeight(
            c, lay, sizes, o) <= lay.availableHeight + 1))) {
        console.log('FAIL short secondary split', n,
          chunks.length); fail++; }
      // Fill-split: a filler leaves a strip, the target must
      // split into it rather than scroll the column.
      let filler = {id: 'fill-p001', zh: '字'.repeat(10)};
      while (estimatePassageHeight(filler, lay, sizes, o) <
          lay.availableHeight * 0.62)
        filler = {id: 'fill-p001',
          zh: filler.zh + '字'.repeat(10)};
      const spreads = paginate([filler, {...passage}], lay,
        sizes, () => o);
      const cols = spreads.flatMap(sp => sp.columns);
      const target = cols.flat()
        .filter(c => c.id.split('#')[0] === 'short-p001');
      const tjoin = f => target.map(c => c[f] ?? '').join('');
      const colOver = cols.some(col =>
        col.reduce((a, c) => a + estimatePassageHeight(
          c, lay, sizes, o), 0) +
          16 * Math.max(0, col.length - 1) >
          lay.availableHeight + 1);
      if (!(target.length > 1 && tjoin('zh') === zhLong &&
          tjoin('en') === en && tjoin('py') === py &&
          target.every(c => c.en !== '' && c.py !== '') &&
          !colOver)) {
        console.log('FAIL short secondary fill-split', n,
          target.length, colOver); fail++; }
    }
    // 1-char zh beside long en: en becomes the split primary.
    const enLong = 'word '.repeat(300).trim();
    const chunks = splitPassage(
      {id: 'short-p002', zh: '字', en: enLong}, lay, sizes, o);
    if (!(chunks.length > 1 &&
        chunks.map(c => c.en ?? '').join('') === enLong &&
        chunks.map(c => c.zh ?? '').join('') === '字' &&
        chunks.every(c => c.zh !== '' &&
          estimatePassageHeight(c, lay, sizes, o) <=
            lay.availableHeight + 1))) {
      console.log('FAIL short zh long en split',
        chunks.length); fail++; }
    console.log('INFO short secondary split/fill-split checked');
  }
  const kin = '他說：「走吧。」眾人應聲而起，紛紛離席。';
  for (let f = 0.1; f < 0.95; f += 0.05) {
    const c = chooseSplitCut(kin, f);
    if ('，。、；：？！」』）'.includes(kin[c])) {
      console.log('FAIL split kinsoku', f, c, kin.slice(0, c)); fail++; }
  }
  const counts = {zh: {}, en: {}};
  const drifts = [];
  let bounds = 0;
  for (const slug of ['sanguo', 'three-kingdoms']) {
    const ps = slug === 'sanguo' ? books[slug].slice(0, 31) : books[slug];
    const orig = new Map(ps.map(p => [p.id, p]));
    for (const [w, h] of [[393, 852], [912, 669], [852, 393]]) {
      for (const ts of [17, 20, 24]) {
        const layout = readerLayout(w, h, '',
          {railInset: 76, headerHeight: 72, footerHeight: 24});
        const spreads = paginate(ps, layout, typeSizes(ts),
          () => ({showPinyin: true, showEnglish: true,
            spanCount: 0, hasMargin: false}));
        const chunks = spreads.flatMap(sp => sp.columns.flat());
        const cum = {};
        const refOf = id => id.split('#')[0];
        for (let i = 0; i < chunks.length; i++) {
          const c = chunks[i], ref = refOf(c.id);
          cum[ref] = cum[ref] || {zh: 0, en: 0};
          cum[ref].zh += (c.zh || '').length;
          cum[ref].en += (c.en || '').length;
          const next = chunks[i + 1];
          if (!next || refOf(next.id) !== ref) continue;
          bounds++;
          for (const f of ['zh', 'en']) {
            if (!c[f]) continue;
            const k = splitBoundaryAt(
              c[f] + (next[f] || ''), c[f].length);
            counts[f][k] = (counts[f][k] || 0) + 1;
          }
          const o = orig.get(ref);
          if (o.zh && o.en) drifts.push(Math.abs(
            cum[ref].zh / o.zh.length - cum[ref].en / o.en.length));
        }
      }
    }
  }
  const share = (o, ks) => {
    const t = Object.values(o).reduce((a, b) => a + b, 0);
    return t ? ks.reduce((n, k) => n + (o[k] || 0), 0) / t : 0;
  };
  drifts.sort((a, b) => a - b);
  const dMed = drifts[Math.floor(drifts.length / 2)];
  const dP90 = drifts[Math.floor(drifts.length * 0.9)];
  console.log('INFO split boundaries', bounds,
    'zh sentence+clause', share(counts.zh, ['sentence', 'clause']).toFixed(2),
    'zh mid', share(counts.zh, ['mid']).toFixed(2),
    'en mid', share(counts.en, ['mid']).toFixed(2),
    'drift med', dMed.toFixed(3), 'p90', dP90.toFixed(3));
  // Baseline (build 18): zh mid 17-72% by geometry, en mid-word
  // up to 26%; drift med ~0.01. Gates keep the phrase quality
  // without letting drift regress past the aligned-split budget.
  if (!(share(counts.zh, ['sentence', 'clause']) >= 0.87 &&
        share(counts.zh, ['mid']) <= 0.12 &&
        share(counts.en, ['mid']) <= 0.06 &&
        dMed <= 0.02 && dP90 <= 0.05)) {
    console.log('FAIL split boundary quality/drift'); fail++; }
}
console.log(fail ? 'PAGINATION FAILURES ' + fail : 'PAGINATION OK');
process.exit(fail ? 1 : 0);
'''
        r = subprocess.run(['node', '-e', script, td, ROOT], capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('pagination math', r.returncode == 0)
        # Streaming download caps (async): fetch-reader path and
        # XHR-progress path (the React Native device path) must both
        # abort mid-download past the cap, by name.
        dl_script = r"""
const dl = require(process.argv[1] + '/download.js');
let fail = 0;
const expectCap = async (label, promise) => {
  try { await promise; console.log('FAIL cap no throw', label); fail++; }
  catch (e) { if (!/download larger than .* cap/.test(e.message)) {
    console.log('FAIL cap message', label, e.message); fail++; } }
};
(async () => {
  if (!(dl.MAX_CATALOG_BYTES === 4 * 1024 * 1024 &&
        dl.MAX_CATALOG_ENTRIES === 500)) {
    console.log('FAIL catalog cap constants'); fail++; }
  // fetch reader: chunks past cap -> cancel + named abort
  let cancelled = false;
  const chunks = [new Uint8Array(600), new Uint8Array(600), new Uint8Array(600)];
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => null},
    body: {getReader: () => ({read: async () => chunks.length
      ? {done: false, value: chunks.shift()} : {done: true},
      cancel: async () => { cancelled = true; }})},
    arrayBuffer: async () => new ArrayBuffer(0)});
  await expectCap('reader over cap',
    dl.fetchCapped('https://x.example/feed', 1000, 'catalog'));
  if (!cancelled) { console.log('FAIL reader not cancelled'); fail++; }
  // content-length past cap: abort before reading the body
  let read = false;
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => '5000'},
    body: {getReader: () => ({read: async () => { read = true;
      return {done: true}; }, cancel: async () => {}}),
      cancel: async () => {}},
    arrayBuffer: async () => new ArrayBuffer(0)});
  await expectCap('content-length over cap',
    dl.fetchCapped('https://x.example/feed', 1000, 'catalog'));
  if (read) { console.log('FAIL body read past content-length cap'); fail++; }
  // under cap: bytes concatenate intact
  const parts = [new Uint8Array([1, 2]), new Uint8Array([3])];
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => '3'},
    body: {getReader: () => ({read: async () => parts.length
      ? {done: false, value: parts.shift()} : {done: true},
      cancel: async () => {}})},
    arrayBuffer: async () => new ArrayBuffer(0)});
  const okDl = await dl.fetchCapped('https://x.example/feed', 1000, 'catalog');
  if (!(okDl.bytes.length === 3 && okDl.bytes[2] === 3)) {
    console.log('FAIL reader under cap'); fail++; }
  // no-reader fallback still enforces the cap
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => null}, body: null,
    arrayBuffer: async () => new ArrayBuffer(2000)});
  await expectCap('fallback over cap',
    dl.fetchCapped('file:///tmp/book.epub', 1000, 'EPUB file'));
  // XHR path (device): progress past cap aborts the request
  let aborted = false;
  global.XMLHttpRequest = class {
    open() {} getResponseHeader() { return null; }
    abort() { aborted = true; if (this.onabort) this.onabort(); }
    send() { this.readyState = 3;
      this.onprogress({loaded: 600, total: 1800});
      this.onprogress({loaded: 1200, total: 1800}); }
  };
  await expectCap('xhr progress over cap',
    dl.fetchCapped('https://x.example/book.epub', 1000, 'EPUB'));
  if (!aborted) { console.log('FAIL xhr not aborted'); fail++; }
  // XHR declared content-length past cap aborts at headers
  aborted = false;
  global.XMLHttpRequest = class {
    open() {} getResponseHeader() { return '5000'; }
    abort() { aborted = true; if (this.onabort) this.onabort(); }
    send() { this.readyState = 2; this.onreadystatechange(); }
  };
  await expectCap('xhr content-length over cap',
    dl.fetchCapped('https://x.example/feed', 1000, 'catalog'));
  if (!aborted) { console.log('FAIL xhr headers not aborted'); fail++; }
  // XHR under cap resolves with status + bytes
  global.XMLHttpRequest = class {
    open() {} getResponseHeader() { return '3'; }
    abort() {}
    send() { this.readyState = 2; this.onreadystatechange();
      this.onprogress({loaded: 3, total: 3});
      this.status = 200; this.response = new Uint8Array([9, 8, 7]).buffer;
      this.onload(); }
  };
  const xhrOk = await dl.fetchCapped('https://x.example/feed', 1000, 'catalog');
  if (!(xhrOk.ok && xhrOk.bytes.length === 3 && xhrOk.bytes[0] === 9)) {
    console.log('FAIL xhr under cap'); fail++; }
  // Capped JSON: a 404 body is not parsed (optional-file fallback
  // signal), a 200 with invalid JSON is a named error.
  delete global.XMLHttpRequest;
  global.fetch = async () => ({status: 404, ok: false,
    headers: {get: () => null}, body: null,
    arrayBuffer: async () => new TextEncoder().encode('<html>no</html>').buffer});
  const missing = await dl.fetchCappedJson(
    'https://x.example/passages.json', 1000, 'passages.json');
  if (!(!missing.ok && missing.status === 404 && missing.json === undefined)) {
    console.log('FAIL capped json 404'); fail++; }
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => null}, body: null,
    arrayBuffer: async () => new TextEncoder().encode('{nope').buffer});
  try {
    await dl.fetchCappedJson('https://x.example/meta.json', 1000, 'meta.json');
    console.log('FAIL capped json invalid no throw'); fail++;
  } catch (e) {
    if (!/meta\.json: invalid JSON/.test(e.message) ||
        e.kind !== 'invalid-json') {
      console.log('FAIL capped json invalid message', e.message); fail++; }
  }
  // Re-validation NO-GO 3: the download layer surfaces the
  // final URL after redirects and enforces finalUrlCheck
  // before the body is consumed (fetch) / on load+progress
  // (XHR, the device path); no final URL + a policy = refuse.
  {
    const sameHost = finalUrl =>
      new URL(finalUrl).host === 'x.example' ? null
        : 'redirected to ' + new URL(finalUrl).host;
    let bodyRead = false;
    global.fetch = async () => ({status: 200, ok: true,
      url: 'https://evil.example/meta.json',
      headers: {get: () => null},
      body: {getReader: () => ({read: async () => {
          bodyRead = true; return {done: true}; },
        cancel: async () => {}}), cancel: async () => {}},
      arrayBuffer: async () => new ArrayBuffer(0)});
    try {
      await dl.fetchCapped('https://x.example/meta.json', 1000,
        'meta.json', {finalUrlCheck: sameHost});
      console.log('FAIL fetch redirect policy no throw'); fail++;
    } catch (e) {
      if (e.kind !== 'redirect' || bodyRead ||
          e.finalUrl !== 'https://evil.example/meta.json') {
        console.log('FAIL fetch redirect policy', e.kind,
          bodyRead, e.finalUrl); fail++; }
    }
    global.fetch = async () => ({status: 200, ok: true,
      url: 'https://x.example/meta.json?tb=1',
      headers: {get: () => '3'}, body: null,
      arrayBuffer: async () =>
        new Uint8Array([1, 2, 3]).buffer});
    const landed = await dl.fetchCapped(
      'https://x.example/meta.json', 1000, 'meta.json',
      {finalUrlCheck: sameHost});
    if (landed.finalUrl !== 'https://x.example/meta.json?tb=1') {
      console.log('FAIL fetch finalUrl surfaced',
        landed.finalUrl); fail++; }
    global.fetch = async () => ({status: 200, ok: true,
      headers: {get: () => '0'}, body: null,
      arrayBuffer: async () => new ArrayBuffer(0)});
    try {
      await dl.fetchCapped('https://x.example/meta.json', 1000,
        'meta.json', {finalUrlCheck: sameHost});
      console.log('FAIL fetch missing finalUrl no throw'); fail++;
    } catch (e) {
      if (e.kind !== 'redirect') {
        console.log('FAIL fetch missing finalUrl kind',
          e.kind); fail++; }
    }
    // XHR: responseURL is the final URL; cross-host refuses,
    // same-host resolves with finalUrl surfaced.
    global.XMLHttpRequest = class {
      open() {} getResponseHeader() { return '3'; }
      abort() {}
      send() { this.readyState = 2; this.onreadystatechange();
        this.status = 200;
        this.responseURL = 'https://evil.example/feed';
        this.response = new Uint8Array([9, 8, 7]).buffer;
        this.onload(); }
    };
    try {
      await dl.fetchCapped('https://x.example/feed', 1000,
        'catalog', {finalUrlCheck: sameHost});
      console.log('FAIL xhr redirect policy no throw'); fail++;
    } catch (e) {
      if (e.kind !== 'redirect') {
        console.log('FAIL xhr redirect policy kind', e.kind);
        fail++; }
    }
    global.XMLHttpRequest = class {
      open() {} getResponseHeader() { return '3'; }
      abort() {}
      send() { this.readyState = 2; this.onreadystatechange();
        this.status = 200;
        this.responseURL = 'https://x.example/feed';
        this.response = new Uint8Array([9, 8, 7]).buffer;
        this.onload(); }
    };
    const xhrLanded = await dl.fetchCapped(
      'https://x.example/feed', 1000, 'catalog',
      {finalUrlCheck: sameHost});
    if (xhrLanded.finalUrl !== 'https://x.example/feed') {
      console.log('FAIL xhr finalUrl surfaced',
        xhrLanded.finalUrl); fail++; }
    delete global.XMLHttpRequest;
    // Typed HTTP error: 5xx carries status for the probe.
    const httpErr = dl.httpDownloadError('meta.json', 503,
      'https://x.example/meta.json');
    if (!(httpErr.kind === 'http' && httpErr.status === 503 &&
          httpErr.message === 'meta.json: HTTP 503')) {
      console.log('FAIL httpDownloadError'); fail++; }
  }
  // NO-GO round 6: download timeouts — a stalled server fails by
  // name in bounded time on every path (fetch, reader, XHR).
  const expectTimeout = async (label, promise) => {
    const t0 = Date.now();
    try { await promise; console.log('FAIL timeout no throw', label); fail++; }
    catch (e) {
      if (!/download timed out after/.test(e.message) ||
          Date.now() - t0 > 2000) {
        console.log('FAIL timeout', label, Date.now() - t0, e.message);
        fail++;
      }
    }
  };
  delete global.XMLHttpRequest;
  global.fetch = () => new Promise(() => {}); // never responds
  await expectTimeout('fetch stall',
    dl.fetchCapped('https://x.example/feed', 1000, 'catalog',
      {timeoutMs: 50}));
  let readerCancelled = false;
  global.fetch = async () => ({status: 200, ok: true,
    headers: {get: () => null},
    body: {getReader: () => ({
      read: () => new Promise(() => {}), // body stalls mid-stream
      cancel: async () => { readerCancelled = true; }})},
    arrayBuffer: async () => new ArrayBuffer(0)});
  await expectTimeout('reader stall',
    dl.fetchCapped('https://x.example/feed', 1000, 'catalog',
      {timeoutMs: 50}));
  if (!readerCancelled) {
    console.log('FAIL reader not cancelled on timeout'); fail++; }
  let xhrAborted = false;
  global.XMLHttpRequest = class {
    open() {} getResponseHeader() { return null; }
    abort() { xhrAborted = true; if (this.onabort) this.onabort(); }
    send() {} // never responds
  };
  await expectTimeout('xhr stall',
    dl.fetchCapped('https://x.example/book.epub', 1000, 'EPUB',
      {timeoutMs: 50}));
  if (!xhrAborted) { console.log('FAIL xhr not aborted on timeout'); fail++; }
  delete global.XMLHttpRequest;
  if (!(dl.DOWNLOAD_TIMEOUT_MS === 30000 &&
        dl.LARGE_DOWNLOAD_TIMEOUT_MS === 120000)) {
    console.log('FAIL timeout constants'); fail++; }
  // NO-GO round 6: catalog concurrency bound + serialized library
  // mutations + meta-only update probe + generation guard.
  const rt = require(process.argv[1] + '/reader-tools.js');
  {
    let inFlight = 0; let maxInFlight = 0;
    const t0 = Date.now();
    const out = await rt.mapWithConcurrency(
      Array.from({length: 20}, (_, i) => i), 4, async i => {
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise(r => setTimeout(r, 20));
        inFlight--;
        return i * 2;
      });
    const ms = Date.now() - t0;
    if (!(maxInFlight <= 4 && maxInFlight >= 2 && ms < 300 &&
          out.every((v, i) => v === i * 2))) {
      console.log('FAIL mapWithConcurrency', maxInFlight, ms); fail++; }
    console.log('INFO concurrency max in-flight', maxInFlight, ms + 'ms');
  }
  {
    const queue = rt.createSerialQueue();
    const order = [];
    const slow = queue.enqueue(async () => {
      await new Promise(r => setTimeout(r, 40)); order.push('slow');
    });
    const fast = queue.enqueue(async () => { order.push('fast'); });
    const bad = queue.enqueue(async () => { throw new Error('boom'); })
      .catch(e => order.push('bad:' + e.message));
    const after = queue.enqueue(async () => { order.push('after'); });
    await Promise.all([slow, fast, bad, after]);
    if (JSON.stringify(order) !==
        JSON.stringify(['slow', 'fast', 'bad:boom', 'after'])) {
      console.log('FAIL serial queue order', JSON.stringify(order));
      fail++; }
  }
  {
    const pkg = slug => ({meta: {slug, title: slug, version: 1},
      passages: [], spans: [], source: 'https://e.com/' + slug + '/'});
    let list = [pkg('a'), pkg('b')];
    list = rt.upsertPackage(list, pkg('c'));
    list = rt.removePackage(list, 'b');
    // Update probed for b before its removal must not resurrect it;
    // a's update applies; c (installed mid-probe) is untouched.
    const updA = pkg('a'); updA.meta.version = 2;
    const updB = pkg('b'); updB.meta.version = 2;
    const updOf = (u, slug) => ({pkg: u, baseVersion: 1,
      baseHash: undefined,
      baseSource: 'https://e.com/' + slug + '/',
      baseGeneration: undefined,
      nextGeneration: 'next-' + slug});
    const merged = rt.applyPackageUpdates(list, [
      updOf(updA, 'a'), updOf(updB, 'b')]);
    if (!(merged.applied === 1 &&
          merged.list.map(b => b.meta.slug).join(',') === 'a,c' &&
          merged.list[0].meta.version === 2)) {
      console.log('FAIL applyPackageUpdates generation guard',
        JSON.stringify(merged.list.map(b => b.meta.slug))); fail++; }
    // Stale probe against a since-updated copy is skipped.
    const stale = rt.applyPackageUpdates(merged.list,
      [updOf(updA, 'a')]);
    if (stale.applied !== 0 || stale.list !== merged.list) {
      console.log('FAIL applyPackageUpdates stale base'); fail++; }
  }
  {
    const installed = {meta: {slug: 'a', title: 'A', version: 2},
      passages: [], spans: [], source: 'https://e.com/a/'};
    let fullCalls = 0;
    const fetchFull = async () => { fullCalls++;
      return {...installed, meta: {...installed.meta, version: 3}}; };
    // Same version: meta-only, no full download.
    let upd = await rt.probePackageUpdate(installed,
      async url => {
        if (url !== 'https://e.com/a/meta.json')
          throw new Error('wrong meta url ' + url);
        return {slug: 'a', version: 2};
      }, fetchFull);
    if (upd !== null || fullCalls !== 0) {
      console.log('FAIL probe same version downloads full'); fail++; }
    // Slug changed at source: not an update, no full download.
    upd = await rt.probePackageUpdate(installed,
      async () => ({slug: 'other', version: 9}), fetchFull);
    if (upd !== null || fullCalls !== 0) {
      console.log('FAIL probe slug change'); fail++; }
    // Newer version: exactly one full download, base recorded.
    upd = await rt.probePackageUpdate(installed,
      async () => ({slug: 'a', version: 3}), fetchFull);
    if (!(upd && upd.baseVersion === 2 &&
          upd.baseSource === 'https://e.com/a/' &&
          upd.baseHash === undefined &&
          upd.nextGeneration &&
          upd.pkg.meta.version === 3 && fullCalls === 1)) {
      console.log('FAIL probe newer version'); fail++; }
    const metaUrls = [
      ['https://e.com/a/', 'https://e.com/a/meta.json'],
      ['https://e.com/a', 'https://e.com/a/meta.json'],
      ['https://e.com/a/meta.json', 'https://e.com/a/meta.json'],
      ['https://e.com/a/book.json?x=1', 'https://e.com/a/meta.json?x=1'],
    ];
    for (const [inp, want] of metaUrls)
      if (rt.packageMetaUrl(inp) !== want) {
        console.log('FAIL packageMetaUrl', inp, rt.packageMetaUrl(inp));
        fail++; }
  }

  // NO-GO round 7 fixtures.
  {
    const guard = require(process.argv[1] + '/package-guard.js');
    if (!(guard.MAX_TOTAL_ENTITIES === 50000 &&
          guard.MAX_TOTAL_SETTINGS === 128)) {
      console.log('FAIL aggregate cap constants'); fail++; }
    const v = guard.guardView({id: 'v', title: 'V',
      entities: [{name: 'a', detail: ''}, {name: 'b', detail: ''}],
      settings: [{id: 'x', label: 'X', type: 'toggle'}]}, 'v.json');
    if (!(v.entities === 2 && v.settings === 1)) {
      console.log('FAIL guardView counts', v.entities, v.settings);
      fail++; }
    // Suffix-nested AC: correctness + timing both shapes.
    const ents = Array.from({length: 500}, (_, i) =>
      ({name: 'a'.repeat(i + 1)}));
    const passages = Array.from({length: 20}, (_, i) =>
      ({id: 'p' + i, en: 'a'.repeat(20000)}));
    let t0 = Date.now();
    const counts = rt.entityPassageCounts(ents, passages);
    let ms = Date.now() - t0;
    if (!(counts.every(c => c === 20) && ms < 2000)) {
      console.log('FAIL AC suffix-nested', ms, counts[0], counts[499]);
      fail++; }
    console.log('INFO AC suffix-nested', ms + 'ms');
    const ents2 = [];
    for (let i = 0; i < 10000; i++)
      ents2.push({name: String.fromCharCode(0x4e00 + (i % 5000)) +
        'a'.repeat(99)});
    for (let i = 1; i <= 100; i++) ents2.push({name: 'a'.repeat(i)});
    t0 = Date.now();
    const counts2 = rt.entityPassageCounts(ents2,
      [{id: 'p', en: 'a'.repeat(5000)}]);
    ms = Date.now() - t0;
    if (!(counts2[10100 - 1] === 1 && ms < 2000)) {
      console.log('FAIL AC branchy', ms); fail++; }
    console.log('INFO AC branchy', ms + 'ms');
    // User-data guards: exact crash shapes from the report.
    if (JSON.stringify(rt.guardSettingsValues(null, {font: 'serif'})) !==
        JSON.stringify({font: 'serif'})) {
      console.log('FAIL guard settings null'); fail++; }
    if (rt.guardStringList('p1').length !== 0 ||
        rt.guardStringList(['a', 'a', 1, 'b']).join() !== 'a,b') {
      console.log('FAIL guard string list'); fail++; }
    if (rt.guardRangeHighlights([null]).length !== 0 ||
        rt.guardRangeHighlights([{ref: 'p1', field: 'en',
          start: 0, end: 2, text: 'hi'}]).length !== 1) {
      console.log('FAIL guard range highlights'); fail++; }
    const st = rt.mergeStats({}, 10, Date.now(), 3, true);
    if (![st.totalSeconds, st.todaySeconds, st.sessions]
        .every(Number.isFinite)) {
      console.log('FAIL mergeStats NaN', JSON.stringify(st)); fail++; }
    if (rt.guardProgress({percent: 'x'}).percent !== 0 ||
        rt.guardThemeChoice(42) !== 'auto' ||
        Object.keys(rt.guardNotes(null)).length !== 0) {
      console.log('FAIL guard misc'); fail++; }
    // Mark index: 50k marks, absent passage fast + present found.
    const marks = Array.from({length: 50000}, (_, i) =>
      ({text: 'entity' + i + 'xyz'}));
    marks.push({text: 'needle'});
    const idx = rt.indexMarks(marks);
    t0 = Date.now();
    let found = rt.marksInText(idx, 'a passage with a needle inside');
    ms = Date.now() - t0;
    if (!(found.length === 1 && found[0].text === 'needle' && ms < 500)) {
      console.log('FAIL marksInText', ms, found.length); fail++; }
    // Search index + query cap.
    const sidx = rt.buildSearchIndex(
      [{id: 'p1', en: 'Hello World'}, {id: 'p2', en: 'other'}]);
    const foundS = rt.searchIndex('HELLO', sidx);
    if (!(foundS.total === 1 && foundS.shownIndices[0] === 0 &&
          rt.normalizeQuery('x'.repeat(100000)).length <= 100)) {
      console.log('FAIL search index/query cap'); fail++; }
    // Library aggregate caps.
    const pkg = n => ({meta: {slug: 'b' + n, title: 'B'},
      passages: [{id: 'p', en: 'x'}], spans: [], source: ''});
    if (rt.libraryWithinCaps(
        Array.from({length: 101}, (_, i) => pkg(i))) === null ||
        rt.libraryWithinCaps([pkg(1)]) !== null) {
      console.log('FAIL library caps'); fail++; }
    // Download semaphore + abort: queued download aborted.
    let releaseFirst;
    global.fetch = () => new Promise(r => { releaseFirst = r; });
    const first = dl.fetchCapped('https://x.example/a', 1000, 'a');
    first.catch(() => {});
    const ctl = new AbortController();
    const queued = [];
    for (let i = 0; i < 8; i++)
      queued.push(dl.fetchCapped('https://x.example/' + i, 1000, 'q')
        .catch(e => e));
    const aborted = dl.fetchCapped('https://x.example/z', 1000, 'z',
      {signal: ctl.signal}).then(() => 'resolved', e => e);
    ctl.abort();
    const abortErr = await aborted;
    if (!(abortErr instanceof Error &&
          abortErr.name === 'DownloadAborted')) {
      console.log('FAIL download abort queued', abortErr); fail++; }
    delete global.fetch;
  }

  {
    // Round 8: shared-trigram marks (fixture text contains the
    // bucket trigram many times — round 7 fixture avoided it).
    const marks = Array.from({length: 50000}, (_, i) =>
      ({text: 'The entity number ' + i}));
    marks.push({text: 'The needle'});
    const idx = rt.indexMarks(marks);
    let t0 = Date.now();
    const found = rt.marksInText(idx,
      ('The quick brown fox. '.repeat(60)) + 'The needle here.');
    let ms = Date.now() - t0;
    if (!(found.length === 1 && ms < 500)) {
      console.log('FAIL marks shared trigram', ms, found.length);
      fail++; }
    console.log('INFO marks shared-trigram', ms + 'ms');
    // Cover data URIs count toward library aggregate.
    const bigCover = {meta: {slug: 'c', title: 'C'},
      passages: [{id: 'p', en: 'x'}], spans: [], source: '',
      coverUrl: 'data:image/jpeg;base64,' + 'A'.repeat(2000000)};
    if (rt.libraryWithinCaps(
        Array.from({length: 100}, () => bigCover)) === null) {
      console.log('FAIL cover aggregate cap'); fail++; }
    // Long entity names: AC build bounded by name-char cap shape.
    const longEnts = Array.from({length: 2000}, (_, i) =>
      ({name: 'entity' + i + 'x'.repeat(240)}));
    t0 = Date.now();
    const lc = rt.entityPassageCounts(longEnts,
      [{id: 'p', en: 'entity1' + 'x'.repeat(240)}]);
    ms = Date.now() - t0;
    if (!(lc[1] === 1 && ms < 2000)) {
      console.log('FAIL AC long names', ms); fail++; }
    console.log('INFO AC long names', ms + 'ms');
  }

  {
    // Round 9: incremental repagination text equivalence on
    // real books (fill-split boundary duplication), cold long-
    // passage pagination timing, meta-alone options cap.
    const pag = require(process.argv[1] + '/paginate.js');
    const fs2 = require('fs');
    for (const slug of ['alice', 'three-kingdoms', 'sanguo']) {
      const meta = JSON.parse(fs2.readFileSync(
        process.argv[2] + '/' + slug + '/meta.json'));
      let ps = JSON.parse(fs2.readFileSync(
        process.argv[2] + '/' + slug + '/passages.json')).passages;
      const limit = (meta.chapters || []).reduce(
        (n, c) => n + (c.passages || 0), 0);
      if (limit) ps = ps.slice(0, limit);
      const layout = pag.readerLayout(820, 669, undefined,
        {railInset: 76, headerHeight: 64, footerHeight: 24,
         marginWidth: 20});
      const sizes = pag.typeSizes(17);
      const opts = () => ({showPinyin: true, showEnglish: true,
        spanCount: 0, hasMargin: false, lineSpacing: 1});
      const clone = () => ps.map(p => ({...p}));
      const full = pag.paginate(clone(), layout, sizes, opts);
      const concat = spreads => {
        const byRef = new Map();
        for (const sp of spreads) for (const col of sp.columns)
          for (const chunk of col) {
            const ref = pag.lineRef(chunk.id);
            const cur = byRef.get(ref) || {zh: '', en: ''};
            cur.zh += chunk.zh || ''; cur.en += chunk.en || '';
            byRef.set(ref, cur);
          }
        return byRef;
      };
      const want = concat(full);
      for (let t = 0; t < 12; t++) {
        const earliest = Math.floor(ps.length * t / 12);
        const inc = pag.repaginateSuffix(
          pag.paginate(clone(), layout, sizes, opts),
          clone(), earliest, layout, sizes, opts);
        const got = concat(inc);
        let bad = 0;
        for (const [ref, v] of want) {
          const g = got.get(ref);
          if (!g || g.zh !== v.zh || g.en !== v.en) bad++;
        }
        if (bad) {
          console.log('FAIL repaginateSuffix', slug, earliest, bad);
          fail++;
        }
      }
    }
    console.log('INFO repaginateSuffix equivalence checked');
    const layout = pag.readerLayout(820, 669, undefined,
      {railInset: 76, headerHeight: 64, footerHeight: 24,
       marginWidth: 20});
    const longEn = Array.from({length: 800}, (_, i) =>
      ({id: 'p' + i, en: 'word '.repeat(4000)}));
    let t0 = Date.now();
    pag.paginate(longEn, layout, pag.typeSizes(17),
      () => ({showPinyin: true, showEnglish: true, spanCount: 0,
        hasMargin: false, lineSpacing: 1}));
    let ms = Date.now() - t0;
    if (ms > 5000) {
      console.log('FAIL cold long-passage paginate en', ms); fail++; }
    console.log('INFO cold long en', ms + 'ms');
    const longZh = Array.from({length: 800}, (_, i) =>
      ({id: 'p' + i, zh: '字'.repeat(20000)}));
    t0 = Date.now();
    pag.paginate(longZh, layout, pag.typeSizes(17),
      () => ({showPinyin: true, showEnglish: true, spanCount: 0,
        hasMargin: false, lineSpacing: 1}));
    ms = Date.now() - t0;
    if (ms > 5000) {
      console.log('FAIL cold long-passage paginate zh', ms); fail++; }
    console.log('INFO cold long zh', ms + 'ms');
    const guard2 = require(process.argv[1] + '/package-guard.js');
    let threw = false;
    try {
      guard2.guardMeta({slug: 'x', title: 'X',
        settings: Array.from({length: 64}, (_, i) =>
          ({id: 's' + i, label: 'S', type: 'segmented',
            options: Array.from({length: 64}, (_, j) => 'o' + j)}))});
    } catch (e) { threw = /too many setting options/.test(e.message); }
    if (!threw) {
      console.log('FAIL meta-alone options cap'); fail++; }
  }

  {
    // Round 10: repaginateSuffix cost on long-passage book +
    // wide/tall long-word overflow exact check.
    const pag2 = require(process.argv[1] + '/paginate.js');
    const layout2 = pag2.readerLayout(820, 669, undefined,
      {railInset: 76, headerHeight: 64, footerHeight: 24,
       marginWidth: 20});
    const opts2 = () => ({showPinyin: true, showEnglish: true,
      spanCount: 0, hasMargin: false, lineSpacing: 1});
    const longPs = Array.from({length: 800}, (_, i) =>
      ({id: 'p' + i, en: 'word '.repeat(4000)}));
    const cache = new Map();
    const full = pag2.paginate(longPs.map(p => ({...p})), layout2,
      pag2.typeSizes(17), opts2, cache);
    let t0 = Date.now();
    pag2.repaginateSuffix(full, longPs.map(p => ({...p})), 400,
      layout2, pag2.typeSizes(17), opts2, cache);
    let ms = Date.now() - t0;
    if (ms > 3000) {
      console.log('FAIL repaginateSuffix long toggle', ms); fail++; }
    console.log('INFO repaginateSuffix long toggle', ms + 'ms');
    const wl = pag2.readerLayout(1180, 820, undefined,
      {railInset: 76, headerHeight: 64, footerHeight: 24,
       marginWidth: 20});
    const lw = Array.from({length: 20}, (_, i) =>
      ({id: 'p' + i, en: ('x'.repeat(34) + ' ').repeat(571)}));
    const sp = pag2.paginate(lw, wl, pag2.typeSizes(14),
      () => ({showPinyin: true, showEnglish: true, spanCount: 0,
        hasMargin: false, lineSpacing: 0.85}), new Map());
    let over = 0;
    for (const s2 of sp) for (const col of s2.columns) {
      let h = 0;
      for (const c of col) h += pag2.estimatePassageHeight(
        c, wl, pag2.typeSizes(14),
        {showPinyin: true, showEnglish: true, spanCount: 0,
         hasMargin: false, lineSpacing: 0.85});
      if (h > wl.availableHeight + 1) over++;
    }
    if (over) {
      console.log('FAIL wide long-word overflow columns', over);
      fail++; }
    console.log('INFO wide long-word overflow', over);
  }

  {
    // Build 13 units: collections/search/sort, goals/streak,
    // font pairing migration, brightness/justification guards.
    const lt = require(process.argv[1] + '/library-tools.js');
    const cols = lt.guardCollections({a: [' Sci-Fi ', 'sci-fi', ''],
      b: 'nope', c: [42, ' Classics']});
    if (JSON.stringify(cols) !== JSON.stringify(
        {a: ['Sci-Fi'], c: ['Classics']})) {
      console.log('FAIL guardCollections', cols); fail++; }
    const toggled = lt.toggleCollection(cols, 'a', 'sci-fi');
    if (toggled.a || !lt.toggleCollection(cols, 'a', 'New').a
        .includes('New')) { console.log('FAIL toggleCollection'); fail++; }
    const mk = (slug, title, author) => ({meta: {slug, title, author},
      passages: [], spans: [], source: ''});
    const lib = [mk('b', 'Beta', 'Zed'), mk('a', 'Alpha', 'Amy'),
      mk('c', 'Gamma', 'Amy')];
    const ids = xs => xs.map(x => x.meta.slug).join(',');
    if (ids(lt.filterSortBooks(lib, {sort: 'title'})) !== 'a,b,c' ||
        ids(lt.filterSortBooks(lib, {sort: 'author'})) !== 'a,c,b' ||
        ids(lt.filterSortBooks(lib, {query: 'amy gam'})) !== 'c' ||
        ids(lt.filterSortBooks(lib, {collection: 'sci-fi',
          collections: {b: ['Sci-Fi']}})) !== 'b' ||
        ids(lt.filterSortBooks(lib, {sort: 'progress',
          progress: {a: 10, c: 90}})) !== 'c,a,b' ||
        ids(lt.filterSortBooks(lib, {sort: 'recent',
          lastOpened: {b: 5, a: 9}})) !== 'a,b,c') {
      console.log('FAIL filterSortBooks'); fail++; }
    const daily = lt.guardDailyReading({goalMinutes: 9999, days: {
      '2026-12-21': 1800, '2026-12-22': 1800, 'bad': 5,
      '2026-12-23': -1}});
    if (daily.goalMinutes !== 120 || daily.days.bad ||
        daily.days['2026-12-23']) {
      console.log('FAIL guardDailyReading', daily); fail++; }
    let d2 = {days: {'2026-12-21': 1200, '2026-12-22': 1200},
      goalMinutes: 20};
    // Today not met yet: streak counts through yesterday.
    let g = lt.goalProgress(d2, new Date(2026, 11, 23, 9));
    if (g.streak !== 2 || g.met) {
      console.log('FAIL streak yesterday anchor', g); fail++; }
    d2 = lt.addReadingSeconds(d2, 1200, new Date(2026, 11, 23, 9));
    g = lt.goalProgress(d2, new Date(2026, 11, 23, 10));
    if (g.streak !== 3 || !g.met || g.fraction !== 1) {
      console.log('FAIL streak today', g); fail++; }
    const f1 = lt.resolveFonts({font: 'songti'});
    const f2 = lt.resolveFonts({font: 'serif', latinFont: 'sans',
      cjkFont: 'pingfang'});
    if (f1.cjk !== 'songti' || f1.latin !== 'system' ||
        f1.fontFactor !== 1.12 || f2.latin !== 'sans' ||
        f2.cjk !== 'pingfang' || f2.fontFactor !== 1.08) {
      console.log('FAIL resolveFonts', f1, f2); fail++; }
    if (lt.textAlignOf({textAlign: 'justify'}) !== 'justify' ||
        lt.textAlignOf({}) !== 'left' ||
        lt.brightnessOf({brightness: 0.1}) !== 0.3 ||
        lt.dimOpacity(1) !== 0 || lt.dimOpacity(0.3) <= 0.4) {
      console.log('FAIL align/brightness'); fail++; }
    // NO-GO round 1: prototype-key slugs must not crash or drop.
    const protoLib = [mk('__proto__', 'Proto', 'A'),
      mk('constructor', 'Ctor', 'B'), mk('toString', 'Str', 'C')];
    if (ids(lt.filterSortBooks(protoLib, {query: 'proto'})) !== '__proto__' ||
        ids(lt.filterSortBooks(protoLib, {collection: 'x',
          collections: {}})) !== '' ||
        !lt.toggleCollection({}, '__proto__', 'X')['__proto__'] ||
        !lt.toggleCollection({}, 'constructor', 'X').constructor ||
        lt.guardCollections(JSON.parse(
          '{"__proto__":["Keep"]}'))['__proto__'][0] !== 'Keep' ||
        lt.guardLibraryPrefs(JSON.parse(
          '{"lastOpened":{"__proto__":7}}')).lastOpened['__proto__'] !== 7) {
      console.log('FAIL prototype slugs'); fail++; }
    // Add is idempotent, never toggles off; cap returns null.
    const once = lt.addCollection({}, 'a', 'Sci-Fi');
    if (lt.addCollection(once, 'a', 'sci-fi') !== once ||
        lt.addCollection({a: Array.from({length: 32},
          (_, i) => 'c' + i)}, 'a', 'new') !== null) {
      console.log('FAIL addCollection'); fail++; }
    if (ids(lt.filterSortBooks([mk('x', 'Café Tales', 'A')],
        {query: 'cafe'})) !== 'x') {
      console.log('FAIL diacritic search'); fail++; }
    console.log('INFO build13 library-tools units checked');
    // Build 14 units: OPDS search, illustration blocks, guards.
    const opds = require(process.argv[1] + '/opds.js');
    const feed = opds.parseOpdsAtom(
      '<feed xmlns="http://www.w3.org/2005/Atom">' +
      '<title>Lib</title>' +
      '<link rel="search" type="application/opensearchdescription+xml" href="/opds/search.xml"/>' +
      '<entry><title>Book</title><link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="/b.epub"/></entry></feed>',
      'https://example.com/opds/');
    if (feed.searchTemplate !== 'https://example.com/opds/search.xml' ||
        feed.entries.length !== 1) {
      console.log('FAIL opds search link', feed); fail++; }
    const tmpl = opds.parseOpenSearch(
      '<OpenSearchDescription><Url type="text/html" template="https://x.example/s?q={searchTerms}amp;"/>' +
      '<Url type="application/atom+xml" template="https://x.example/opds?q={searchTerms}&amp;page={startPage?}"/></OpenSearchDescription>');
    if (opds.expandSearchTemplate(tmpl, '三 国') !==
        'https://x.example/opds?q=' + encodeURIComponent('三 国') + '&page=') {
      console.log('FAIL opensearch expand', tmpl); fail++; }
    const feed2 = opds.parseOpdsJson({metadata: {title: 'L'},
      links: [{rel: 'search', href: '/search?q={query}'}],
      publications: []}, 'https://example.com/opds2/');
    if (feed2.searchTemplate !==
        'https://example.com/search?q={query}') {
      console.log('FAIL opds2 search', feed2); fail++; }
    const epub = require(process.argv[1] + '/epub.js');
    const blocks = epub.xhtmlBlocks(
      '<p>Before</p><figure><img src="img/a.png" alt="A cat"/></figure><p>After</p>');
    if (blocks.length !== 3 || blocks[1].image.src !== 'img/a.png' ||
        blocks[1].text !== 'A cat') {
      console.log('FAIL xhtml img blocks', blocks); fail++; }
    const guard3 = require(process.argv[1] + '/package-guard.js');
    const gp = guard3.guardPassages({passages: [
      {id: 'p1', image: 'data:image/png;base64,AAAA'},
      {id: 'p2', image: 'javascript:alert(1)', en: 'x'},
      {id: 'p3', image: 'https://x.example/a.png'}], spans: []});
    if (gp.passages.length !== 3 || !gp.passages[0].image ||
        gp.passages[1].image || !gp.passages[2].image) {
      console.log('FAIL guard image passages', gp); fail++; }
    const gv = guard3.guardView({id: 's', title: 'S', strokes: [
      {char: '天', paths: ['M20 28 L80 28', 'bad;path']},
      {char: 5, paths: ['M0 0 L1 1']}]}, 'test');
    if (gv.view.strokes.length !== 1 ||
        gv.view.strokes[0].paths.length !== 1) {
      console.log('FAIL guard strokes', gv); fail++; }
    // NO-GO b14: fill-split must not duplicate an illustration.
    const pag14 = require(process.argv[1] + '/paginate.js');
    const layout14 = pag14.readerLayout(912, 669, undefined,
      {railInset: 76, headerHeight: 64, footerHeight: 24,
       marginWidth: 20});
    const imgBook = [
      {id: 'p1', en: 'word '.repeat(120)},
      {id: 'p2', en: 'caption '.repeat(45),
       image: 'data:image/png;base64,AAAA'},
      {id: 'p3', en: 'word '.repeat(120)}];
    const spreads14 = pag14.paginate(imgBook, layout14,
      pag14.typeSizes(17),
      () => ({showPinyin: true, showEnglish: true, spanCount: 0,
        hasMargin: false, lineSpacing: 1}));
    const imgCount = spreads14.flatMap(sp => sp.columns.flat())
      .filter(x => x.image).length;
    if (imgCount !== 1) {
      console.log('FAIL fill-split image duplicate', imgCount); fail++; }
    // {?query} templated + relative OpenSearch template.
    if (opds.expandSearchTemplate(
        'https://x.example/search{?query}', 'a b') !==
        'https://x.example/search?query=a%20b' ||
        !opds.isSearchTemplate('https://x.example/s{&query}')) {
      console.log('FAIL {?query} template'); fail++; }
    const relT = opds.parseOpenSearch(
      '<OpenSearchDescription><Url type="application/atom+xml" template="/opds/search?q={searchTerms}"/></OpenSearchDescription>',
      'https://x.example/opds/search.xml');
    if (relT !== 'https://x.example/opds/search?q={searchTerms}') {
      console.log('FAIL relative opensearch template', relT); fail++; }
    // NO-GO b14 r2: {?query} end-to-end through every ingest path.
    const atomQ = opds.parseOpdsAtom(
      '<feed><title>L</title><link rel="search" href="/search{?query}"/></feed>',
      'https://x.example/opds/');
    const jsonQ = opds.parseOpdsJson({metadata: {title: 'L'},
      links: [{rel: 'search', href: 'https://x.example/s?x=1{&query}'}],
      publications: []}, 'https://x.example/');
    const relQ = opds.parseOpenSearch(
      '<OpenSearchDescription><Url type="application/atom+xml" template="/search{?query}"/></OpenSearchDescription>',
      'https://x.example/opds/search.xml');
    if (opds.expandSearchTemplate(atomQ.searchTemplate, 'a b') !==
          'https://x.example/search?query=a%20b' ||
        opds.expandSearchTemplate(jsonQ.searchTemplate, 'a b') !==
          'https://x.example/s?x=1&query=a%20b' ||
        opds.expandSearchTemplate(relQ, 'a b') !==
          'https://x.example/search?query=a%20b') {
      console.log('FAIL {?query} end-to-end', atomQ.searchTemplate,
        jsonQ.searchTemplate, relQ); fail++; }
    if (opds.expandSearchTemplate(
        'https://x.example/search{?lang,query,page}', 'a b') !==
        'https://x.example/search?query=a%20b' ||
        !opds.isSearchTemplate('/search{?lang,query,page}') ||
        opds.expandSearchTemplate(opds.parseOpdsAtom(
          '<feed><title>L</title><link rel="search" href="/search{?lang,query}"/></feed>',
          'https://x.example/opds/').searchTemplate, 'a b') !==
          'https://x.example/search?query=a%20b') {
      console.log('FAIL multi-var template'); fail++; }
    { // NO-GO b14 r8: brace flood quadratic before cap.
      const flood = '{'.repeat(200000);
      const t0 = Date.now();
      const a = opds.parseOpdsAtom('<feed><title>L</title>' +
        '<link rel="search" href="/s?x=' + flood + '"/></feed>',
        'https://x.example/opds/');
      const j = opds.parseOpdsJson({metadata:{title:'L'},
        links:[{rel:'search', href:'/s?x=' + flood}]},
        'https://x.example/opds/');
      const o = opds.parseOpenSearch('<OpenSearchDescription>' +
        '<Url type="application/atom+xml" template="https://x.example/s?q=' +
        flood + '"/></OpenSearchDescription>');
      const e = opds.expandSearchTemplate(
        'https://x.example/s?q={query}&x=' + flood, 'a');
      const ms = Date.now() - t0;
      if (a.searchTemplate !== undefined ||
          j.searchTemplate !== undefined || o !== undefined ||
          e !== undefined || ms > 2000) {
        console.log('FAIL brace flood', a.searchTemplate,
          j.searchTemplate, o, e, ms); fail++; }
      console.log('INFO brace flood ms', ms);
    }
    console.log('INFO build14 units checked');
    // Build 15 units: sync bundle, agent lane, declarative viewer.
    const sync = require(process.argv[1] + '/sync.js');
    const mkBundle = (exportedAt, book) => sync.buildSyncBundle({
      books: {alice: book}, collections: {alice: ['Classics']},
      libraryPrefs: {sort: 'title', lastOpened: {alice: 5}},
      dailyReading: {days: {'2026-12-22': 600}, goalMinutes: 30},
      catalogs: ['https://example.com/library.json']}, exportedAt);
    const local15 = mkBundle(1000, {
      progress: {percent: 40, ref: 'p4'}, settings: {textSize: 17},
      bookmarks: ['p1'], highlights: ['p2'], practice: ['cat'],
      rangeHighlights: [{id: 'x', ref: 'p2', field: 'en',
        start: 0, end: 3, text: 'cat'}],
      notes: {p2: 'local note', p3: 'keep'},
      stats: {totalSeconds: 100, todaySeconds: 50,
        todayDate: '2026-12-23', sessions: 2, lastReadAt: 10,
        furthestIndex: 4}, theme: 'cindy-matcha'});
    const imported15 = mkBundle(2000, {
      progress: {percent: 30, ref: 'p3'}, settings: {textSize: 20},
      bookmarks: ['p1', 'p9'], highlights: ['p8'], practice: ['dog'],
      rangeHighlights: [{id: 'y', ref: 'p8', field: 'en',
        start: 1, end: 4, text: 'dog'}],
      notes: {p2: 'imported note'},
      stats: {totalSeconds: 80, todaySeconds: 90,
        todayDate: '2026-12-23', sessions: 5, lastReadAt: 20,
        furthestIndex: 9}, theme: 'wada-garden'});
    const merged15 = sync.mergeSyncBundles(local15, imported15, 1500);
    const mb = merged15.bundle.books.alice;
    if (mb.progress.percent !== 40 || mb.progress.ref !== 'p4' ||
        mb.settings.textSize !== 20 || mb.theme !== 'wada-garden' ||
        mb.bookmarks.join() !== 'p1,p9' ||
        mb.highlights.join() !== 'p2,p8' ||
        mb.practice.join() !== 'cat,dog' ||
        mb.rangeHighlights.length !== 2 ||
        mb.notes.p2 !== 'imported note' || mb.notes.p3 !== 'keep' ||
        mb.stats.totalSeconds !== 100 || mb.stats.todaySeconds !== 90 ||
        mb.stats.sessions !== 5 || mb.stats.furthestIndex !== 9 ||
        !merged15.summary.settingsApplied ||
        merged15.bundle.dailyReading.days['2026-12-22'] !== 600) {
      console.log('FAIL sync merge newer', mb, merged15.summary); fail++; }
    // Older bundle: marks still union, local settings/notes win,
    // progress never moves backwards.
    const stale15 = sync.mergeSyncBundles(local15, imported15, 3000);
    if (stale15.bundle.books.alice.settings.textSize !== 17 ||
        stale15.bundle.books.alice.notes.p2 !== 'local note' ||
        stale15.bundle.books.alice.bookmarks.length !== 2 ||
        stale15.summary.settingsApplied) {
      console.log('FAIL sync merge stale', stale15); fail++; }
    const round15 = sync.parseSyncBundle(JSON.stringify(imported15));
    if (round15.books.alice.bookmarks.join() !== 'p1,p9' ||
        round15.format !== 'threadbound-sync') {
      console.log('FAIL sync roundtrip', round15); fail++; }
    for (const [bad, want] of [
        ['not json', /not valid JSON/],
        ['{"format":"x","version":1,"exportedAt":1}', /not a Threadbound/],
        ['{"format":"threadbound-sync","version":9,"exportedAt":1}',
          /unsupported bundle version 9/],
        ['{"format":"threadbound-sync","version":1}',
          /no valid exportedAt/],
        ['{"format":"threadbound-sync","version":1,"exportedAt":1,' +
          '"books":{"a/b":{}}}', /invalid book slug/],
        ['x'.repeat(sync.MAX_SYNC_CHARS + 1), /too large/]]) {
      let err = '';
      try { sync.parseSyncBundle(bad); } catch (e) { err = e.message; }
      if (!want.test(err)) {
        console.log('FAIL sync reject', want, err); fail++; }
    }
    // Malformed fields inside a valid bundle drop, valid keep.
    const messy15 = sync.parseSyncBundle(JSON.stringify({
      format: 'threadbound-sync', version: 1, exportedAt: 5,
      books: {alice: {bookmarks: 'p1', highlights: ['p2', 7, 'p2'],
        notes: {p2: 'ok'}, stats: null, theme: 'BAD THEME!'}},
      catalogs: ['javascript:alert(1)',
        'https://example.com/library.json']}));
    if (messy15.books.alice.bookmarks.length !== 0 ||
        messy15.books.alice.highlights.join() !== 'p2' ||
        messy15.books.alice.notes.p2 !== 'ok' ||
        messy15.books.alice.theme !== undefined ||
        messy15.catalogs.length !== 1) {
      console.log('FAIL sync messy guards', messy15); fail++; }

    const agent = require(process.argv[1] + '/agent.js');
    const book15 = {meta: {slug: 'alice', title: 'Alice',
        settings: [{id: 'showEnglish', label: 'English',
          type: 'toggle', default: true}]},
      passages: [{id: 'p1', en: 'word '.repeat(600)},
        {id: 'p2', en: 'second', image: 'data:image/png;base64,AA'}],
      spans: [], views: [{id: 'book-view', title: 'Book view'}],
      source: ''};
    const packet15 = agent.buildBookPacket(book15, 1234);
    // Build 22: packet carries progress; JIT queue starts at the
    // reading position and skips covered passages.
    const jitBook = {meta: {slug: 'jit', title: 'JIT', kind: 'book',
      version: 1}, passages: [
      {id: 'p1', zh: '一', py: 'yī', en: 'one'},
      {id: 'p2', zh: '二', py: 'èr', en: 'two'},
      {id: 'p3', zh: '三'},
      {id: 'p4', zh: '四', en: 'four'},
      {id: 'p5', zh: '五'}], views: []};
    const jitProgress = {passageIndex: 1, passageId: 'p2',
      percent: 40, furthestIndex: 1, lastReadAt: 99,
      chaptersCompleted: 0, chapterCount: 1,
      coverage: agent.layerCoverageCounts(jitBook.passages)};
    const jitPacket = agent.buildBookPacket(
      jitBook, 1234, [], jitProgress);
    const jitReq = agent.buildTranslationRequest(
      jitBook, jitBook.passages, jitProgress, 1234, 60);
    if (!(jitPacket.readingProgress.percent === 40 &&
          jitPacket.readingProgress.coverage.pinyin === 2 &&
          jitReq.nextUncoveredIndex === 2 &&
          jitReq.passages.map(x => x.id).join() === 'p3,p4,p5' &&
          jitReq.passages[1].missing.join() === 'py' &&
          jitReq.target.slug === 'jit' &&
          jitReq.replyContract.length >= 3)) {
      console.log('FAIL jit request', JSON.stringify(jitReq)); fail++; }
    if (!jitReq.replyContract.join(' ')
          .includes('jit-translation-2-')) {
      console.log('FAIL jit batch id', jitReq.replyContract); fail++; }
    const jitDone = agent.buildTranslationRequest(jitBook,
      jitBook.passages.map(x => ({...x, py: 'x', en: 'y'})),
      jitProgress, 1234, 60);
    if (!(jitDone.passages.length === 0 &&
          jitDone.nextUncoveredIndex === null)) {
      console.log('FAIL jit covered', JSON.stringify(jitDone)); fail++; }
    if (packet15.format !== 'threadbound-book-packet' ||
        packet15.passages[0].en.length !==
          agent.MAX_PACKET_FIELD_CHARS ||
        !packet15.passages[1].hasImage ||
        packet15.passages[1].image !== undefined ||
        packet15.existingViews[0].source !== 'book' ||
        packet15.book.settings[0].id !== 'showEnglish') {
      console.log('FAIL agent packet', packet15); fail++; }
    const ids15 = new Set(['p1', 'p2']);
    const viewJson = v => JSON.stringify({id: 'gloss', title: 'Gloss',
      version: v, augmentations: [{passageId: 'p1', en: 'gloss ' + v}],
      settings: [{id: 'showGloss', label: 'Gloss', type: 'toggle',
        default: true}]});
    const parsed15 = agent.parseAgentView(viewJson(1), ids15);
    let astore = agent.installAgentView(
      agent.EMPTY_AGENT_STORE, parsed15.view, parsed15.version, 100);
    const parsed15b = agent.parseAgentView(viewJson(2), ids15);
    astore = agent.installAgentView(
      astore, parsed15b.view, parsed15b.version, 200);
    if (astore.views.gloss.current.version !== 2 ||
        astore.views.gloss.previous.version !== 1 ||
        astore.log.length !== 2 ||
        agent.enabledAgentViews(astore, ids15)[0]
          .augmentations[0].en !== 'gloss 2') {
      console.log('FAIL agent install', astore); fail++; }
    astore = agent.rollbackAgentView(astore, 'gloss', 300);
    if (astore.views.gloss.current.version !== 1 ||
        astore.log[0].action !== 'rollback') {
      console.log('FAIL agent rollback', astore); fail++; }
    astore = agent.setAgentViewEnabled(astore, 'gloss', false, 400);
    if (agent.enabledAgentViews(astore, ids15).length !== 0 ||
        astore.log[0].action !== 'disable') {
      console.log('FAIL agent disable', astore); fail++; }
    const restored15 = agent.guardAgentStore(
      JSON.parse(JSON.stringify(astore)));
    if (restored15.views.gloss.current.version !== 1 ||
        agent.guardAgentStore(null).log.length !== 0 ||
        agent.guardAgentStore({views: {x: {current: {view: null}}},
          log: [{action: 'bogus'}]}).views.x !== undefined) {
      console.log('FAIL agent guard store', restored15); fail++; }
    for (const [bad, want] of [
        [JSON.stringify({id: 'v', title: 'V', augmentations: [
          {passageId: 'nope', en: 'x'}]}), /unknown passageId nope/],
        [JSON.stringify({id: 'v', title: 'V', settings: [
          {id: 'a', label: 'A', type: 'toggle'},
          {id: 'a', label: 'A2', type: 'toggle'}]}),
          /duplicate setting id a/],
        ['nope', /not valid JSON/],
        ['x'.repeat(agent.MAX_AGENT_VIEW_CHARS + 1), /too large/]]) {
      let err = '';
      try { agent.parseAgentView(bad, ids15); }
      catch (e) { err = e.message; }
      if (!want.test(err)) {
        console.log('FAIL agent reject', want, err); fail++; }
    }

    const viewer = require(process.argv[1] + '/viewer.js');
    const fs15 = require('fs');
    const pbViewer = JSON.parse(fs15.readFileSync(
      process.argv[2] + '/picture-book/views/viewer.json'));
    const pbPass = JSON.parse(fs15.readFileSync(
      process.argv[2] + '/picture-book/passages.json')).passages;
    const pbIds = new Set(pbPass.map(p => p.id));
    const guarded15 = viewer.guardViewer(pbViewer, pbIds);
    const order15 = new Map(pbPass.map((p, i) => [p.id, i]));
    if (guarded15.pages.length !== pbPass.length ||
        viewer.viewerPageForPassage(guarded15, 'p003', order15) !== 2 ||
        viewer.clampViewerPage(guarded15, 99) !==
          guarded15.pages.length - 1) {
      console.log('FAIL viewer demo guard', guarded15.pages.length);
      fail++; }
    const dest15 = viewer.hotspotDestination(guarded15, 0,
      guarded15.pages[0].hotspots[0], order15);
    const destGo = viewer.hotspotDestination(guarded15,
      guarded15.pages.length - 1,
      guarded15.pages[guarded15.pages.length - 1].hotspots[0],
      order15);
    if (dest15.page !== 1 || dest15.passageId !== 'p002' ||
        destGo.page !== 0 || destGo.passageId !== 'p001') {
      console.log('FAIL viewer hotspots', dest15, destGo); fail++; }
    for (const [bad, want] of [
        [{sdkVersion: '2.0', pages: [{text: 'x'}]},
          /unsupported sdkVersion/],
        [{sdkVersion: '1.0', pages: []}, /non-empty/],
        [{sdkVersion: '1.0', pages: [{passageId: 'nope', text: 'x'}]},
          /unknown passageId nope/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0.9, y: 0, w: 0.5, h: 0.5, next: true}]}]},
          /fractions inside/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5,
            goToPassageId: 'nope'}]}]}, /unknown goToPassageId/],
        [{sdkVersion: '1.0', pages: [
          {image: 'javascript:alert(1)', text: 'x'}]},
          /data:image URI or http/],
        [{sdkVersion: '1.0', pages: Array.from(
          {length: viewer.MAX_VIEWER_PAGES + 1},
          () => ({text: 'x'}))}, /too many pages/]]) {
      let err = '';
      try { viewer.guardViewer(bad, pbIds); }
      catch (e) { err = e.message; }
      if (!want.test(err)) {
        console.log('FAIL viewer reject', want, err); fail++; }
    }

    // Build-15 validator NO-GO fixtures, by blocking defect.
    const now15 = Date.UTC(2026, 11, 23, 12);
    const expectThrow15 = (label, fn, want) => {
      let err = '';
      try { fn(); } catch (e) { err = e.message; }
      if (!want.test(err)) {
        console.log('FAIL', label, want, err); fail++; }
      return err;
    };
    // 1. Merge caps reject by name, never slice a book away.
    const manyBooks = n => Object.fromEntries(
      Array.from({length: n}, (_, i) => ['b' + i, {}]));
    const local500 = sync.buildSyncBundle({books: manyBooks(500),
      collections: {}, libraryPrefs: {}, dailyReading: {},
      catalogs: []}, 1000, now15);
    const importedExtra = sync.buildSyncBundle({
      books: {extra: {bookmarks: ['p1']}}, collections: {},
      libraryPrefs: {}, dailyReading: {}, catalogs: []}, 2000, now15);
    expectThrow15('sync merge slug cap',
      () => sync.mergeSyncBundles(local500, importedExtra, 0, now15),
      /merged books.*cap 500.*extra/);
    expectThrow15('sync build slug cap',
      () => sync.buildSyncBundle({books: manyBooks(501),
        collections: {}, libraryPrefs: {}, dailyReading: {},
        catalogs: []}, 1000, now15), /books.*cap 500/);
    const colOf = (from, n) => Object.fromEntries(
      Array.from({length: n}, (_, i) => ['c' + (from + i), ['C']]));
    const localCol = sync.buildSyncBundle({books: {},
      collections: colOf(0, 500), libraryPrefs: {},
      dailyReading: {}, catalogs: []}, 1000, now15);
    const importedCol = sync.buildSyncBundle({books: {},
      collections: colOf(500, 500), libraryPrefs: {},
      dailyReading: {}, catalogs: []}, 2000, now15);
    expectThrow15('sync merge collections cap',
      () => sync.mergeSyncBundles(localCol, importedCol, 0, now15),
      /merged collections.*cap 500/);
    const openedOf = (from, n) => Object.fromEntries(
      Array.from({length: n}, (_, i) => ['o' + (from + i), 1]));
    const localOpened = sync.buildSyncBundle({books: {},
      collections: {}, libraryPrefs: {lastOpened: openedOf(0, 500)},
      dailyReading: {}, catalogs: []}, 1000, now15);
    const importedOpened = sync.buildSyncBundle({books: {},
      collections: {},
      libraryPrefs: {lastOpened: openedOf(500, 500)},
      dailyReading: {}, catalogs: []}, 2000, now15);
    expectThrow15('sync merge lastOpened cap',
      () => sync.mergeSyncBundles(
        localOpened, importedOpened, 0, now15),
      /merged lastOpened.*cap 500/);
    const marksOf = (from, n) => Array.from(
      {length: n}, (_, i) => 'p' + (from + i));
    expectThrow15('sync merge marks cap',
      () => sync.mergeSyncBundles(
        mkBundle(1000, {bookmarks: marksOf(0, 6000)}),
        mkBundle(2000, {bookmarks: marksOf(6000, 6000)}),
        0, now15), /bookmarks for alice.*cap 10000/);
    const retained15 = sync.syncSlugsFromStorageKeys([
      'books.notes.removed-book', 'books.progress.alice',
      'books.agentViews.not-synced', 'books.installed.v1']);
    if (retained15.join() !== 'removed-book,alice') {
      console.log('FAIL sync retained slugs', retained15); fail++; }
    // 2. exportedAt clamp, sanity clamps, presence semantics.
    const futureBundle = sync.parseSyncBundle(JSON.stringify({
      format: 'threadbound-sync', version: 1,
      exportedAt: now15 + 10 * 365 * 24 * 3600 * 1000,
      books: {alice: {
        progress: {percent: 250, ref: 'p1',
          updatedAt: now15 + 10 * 365 * 24 * 3600 * 1000},
        stats: {totalSeconds: 1e15, todaySeconds: 999999,
          todayDate: '2999-01-01', sessions: 1e9,
          lastReadAt: now15 + 10 * 365 * 24 * 3600 * 1000,
          furthestIndex: 1e9}}}}), now15);
    const fb = futureBundle.books.alice;
    if (futureBundle.exportedAt > now15 + 5 * 60 * 1000 ||
        fb.progress.percent !== 100 ||
        fb.progress.updatedAt > now15 + 5 * 60 * 1000 ||
        fb.stats.totalSeconds > 10 * 365.25 * 24 * 3600 ||
        fb.stats.todaySeconds !== 24 * 3600 ||
        fb.stats.todayDate !== '' ||
        fb.stats.sessions !== 1000000 ||
        fb.stats.furthestIndex !== 250000 ||
        fb.stats.lastReadAt > now15 + 5 * 60 * 1000) {
      console.log('FAIL sync sanity clamps', futureBundle); fail++; }
    expectThrow15('sync daily future day',
      () => sync.parseSyncBundle(JSON.stringify({
        format: 'threadbound-sync', version: 1, exportedAt: 5,
        dailyReading: {days: {'2999-01-01': 60}}}), now15),
      /daily reading day 2999-01-01 is in the future/);
    const bareImported = sync.buildSyncBundle({books: {},
      collections: {}, libraryPrefs: {lastOpened: {}},
      dailyReading: {days: {}}, catalogs: []}, 5000, now15);
    const bareMerged = sync.mergeSyncBundles(
      local15, bareImported, 1000, now15).bundle;
    if (bareMerged.libraryPrefs.sort !== 'title' ||
        bareMerged.dailyReading.goalMinutes !== 30) {
      console.log('FAIL sync missing sort/goal clobber',
        bareMerged.libraryPrefs, bareMerged.dailyReading); fail++; }
    const autoImported = mkBundle(5000, {theme: 'auto'});
    if (sync.mergeSyncBundles(local15, autoImported, 1000, now15)
        .bundle.books.alice.theme !== 'auto') {
      console.log('FAIL sync theme auto'); fail++; }
    const noThemeImported = mkBundle(5000, {});
    if (sync.mergeSyncBundles(local15, noThemeImported, 1000, now15)
        .bundle.books.alice.theme !== 'cindy-matcha') {
      console.log('FAIL sync missing theme clobber'); fail++; }
    // Error messages truncate untrusted strings.
    const longErr = expectThrow15('sync format truncation',
      () => sync.parseSyncBundle(JSON.stringify({
        format: 'x'.repeat(500), version: 1, exportedAt: 1})),
      /not a Threadbound/);
    if (longErr.length > 200) {
      console.log('FAIL sync error truncation', longErr.length);
      fail++; }
    // 3. Agent aggregate caps across views + on reload.
    const entView = i => ({id: 'v' + i, title: 'V' + i,
      entities: Array.from({length: 5000}, (_, j) => ({
        name: 'e' + j, kind: 'k', detail: ''}))});
    let aggStore = agent.EMPTY_AGENT_STORE;
    for (let i = 0; i < 10; i++)
      aggStore = agent.installAgentView(aggStore, entView(i), 1, i);
    expectThrow15('agent aggregate entities',
      () => agent.installAgentView(aggStore, entView(10), 1, 99),
      /too many entities across installed views \(55000, cap 50000\)/);
    const storedAgg = JSON.parse(JSON.stringify(aggStore));
    storedAgg.views.v10 = {current: {view: entView(10), version: 1,
      enabled: true, installedAt: 1}};
    const reloadedAgg = agent.guardAgentStore(storedAgg);
    if (Object.keys(reloadedAgg.views).length !== 10 ||
        reloadedAgg.views.v10 !== undefined) {
      console.log('FAIL agent guard aggregate reload',
        Object.keys(reloadedAgg.views).length); fail++; }
    const setView = i => ({id: 's' + i, title: 'S',
      settings: Array.from({length: 32}, (_, j) => ({
        id: 'set' + j, label: 'S', type: 'toggle', default: true}))});
    let setStore = agent.EMPTY_AGENT_STORE;
    for (let i = 0; i < 4; i++)
      setStore = agent.installAgentView(setStore, setView(i), 1, i);
    expectThrow15('agent aggregate settings',
      () => agent.installAgentView(setStore, setView(4), 1, 99),
      /too many settings across installed views \(160, cap 128\)/);
    expectThrow15('agent aggregate options',
      () => agent.installAgentView(agent.EMPTY_AGENT_STORE, {
        id: 'opts', title: 'O',
        settings: Array.from({length: 32}, (_, j) => ({
          id: 'o' + j, label: 'O', type: 'segmented',
          options: Array.from({length: 17}, (_, k) => 'x' + k),
          default: 'x0'}))}, 1, 1),
      /too many setting options across installed views/);
    const bigAug = n => Array.from({length: n}, () => ({
      passageId: 'p1', en: 'x'.repeat(2000)}));
    expectThrow15('agent aggregate text chars',
      () => agent.installAgentView(agent.EMPTY_AGENT_STORE, {
        id: 'big', title: 'B', augmentations: bigAug(9000)}, 1, 1),
      /too many view text characters across installed views/);
    const store16 = agent.installAgentView(
      agent.EMPTY_AGENT_STORE,
      {id: 'huge', title: 'H', augmentations: bigAug(8000)}, 1, 1);
    expectThrow15('agent store size cap',
      () => agent.installAgentView(store16,
        {id: 'huge', title: 'H', augmentations: bigAug(8000)}, 2, 2),
      /installed store too large/);
    // 4. __proto__ / reserved ids, null-prototype store.
    for (const badId of ['__proto__', 'constructor', 'a/b', 'a b'])
      expectThrow15('agent reserved id ' + badId,
        () => agent.parseAgentView(JSON.stringify(
          {id: badId, title: 'V'}), ids15), /invalid id/);
    expectThrow15('agent install proto id',
      () => agent.installAgentView(agent.EMPTY_AGENT_STORE,
        {id: '__proto__', title: 'V'}, 1, 1), /invalid id/);
    const protoStore = agent.guardAgentStore(JSON.parse(
      '{"views":{"__proto__":{"current":{"view":' +
      '{"id":"__proto__","title":"V"},"version":1}}},"log":[]}'));
    if (Object.keys(protoStore.views).length !== 0 ||
        ({}).polluted !== undefined ||
        Object.getPrototypeOf(protoStore.views) !== null) {
      console.log('FAIL agent proto store', protoStore); fail++; }
    // 5. Half-valid views reject by name, never silently drop.
    for (const [bad, want] of [
        [{id: 'v', title: 'V', augmentations: [null]},
          /augmentations\[0\] must be an object/],
        [{id: 'v', title: 'V', augmentations: [{passageId: 'p1'}]},
          /needs at least one of zh\/py\/en/],
        [{id: 'v', title: 'V', augmentations: [
          {passageId: 'p1', en: 7}]}, /augmentations\[0\]\.en/],
        [{id: 'v', title: 'V', layout: {columns: []}},
          /unsupported field layout/],
        [{id: 'v', title: 'V', capabilities: ['x']},
          /unsupported field capabilities/],
        [{id: 'v', title: 'V', surface: 'reader'},
          /unsupported field surface/],
        [{id: 'v', title: 'V', entities: [{name: 'x'}]},
          /entities\[0\]\.detail/],
        [{id: 'v', title: 'V', entities: [
          {name: 'x', detail: 'd', bogus: 1}]},
          /unsupported field bogus/],
        [{id: 'v', title: 'V', settings: [
          {id: 'a', label: 'A', type: 'segmented'}]},
          /segmented requires options/],
        [{id: 'v', title: 'V', settings: [
          {id: 'a', label: 'A', type: 'segmented',
           options: ['x'], default: 'y'}]},
          /default must be one of its options/],
        [{id: 'v', title: 'V', settings: [
          {id: 'a', label: 'A', type: 'toggle', default: 'yes'}]},
          /default must be a boolean/],
        [{id: 'v', title: 'V', settings: [
          {id: 'a', label: 'A', type: 'slider', min: 5, max: 5}]},
          /min must be below max/],
        [{id: 'v', title: 'V', settings: [
          {id: '__proto__', label: 'A', type: 'toggle'}]},
          /invalid setting id/],
        [{id: 'v', title: 'V', strokes: [
          {char: 'ab', paths: ['M0 0']}]}, /single character/],
        [{id: 'v', title: 'V', strokes: [
          {char: 'x', paths: ['evil()']}]}, /invalid stroke path/],
        [{id: 'v', title: 'V', strokes: [
          {char: 'x', paths: ['M0 0']},
          {char: 'x', paths: ['M1 1']}]}, /duplicate stroke char/],
        [{id: 'v', title: 'V', version: '2'}, /invalid version/],
        [{id: 'v', title: 't'.repeat(301)}, /title too large/]]) {
      expectThrow15('agent half-valid',
        () => agent.parseAgentView(JSON.stringify(bad), ids15), want);
    }
    const strokeView = agent.parseAgentView(JSON.stringify({
      id: 'strokes', title: 'S',
      strokes: [{char: 'x', paths: ['M0 0 L1 1']}]}), ids15);
    if (strokeView.view.strokes[0].char !== 'x') {
      console.log('FAIL agent strokes contract', strokeView); fail++; }
    // Build 19: agent entities carry character fields; unknown
    // firstAppearance passage rejects like augmentations.
    const charView = agent.parseAgentView(JSON.stringify({
      id: 'chars', title: 'C', entities: [
        {name: '劉備', kind: 'character', detail: 'd',
         aliases: ['玄德'], englishName: 'Liu Bei',
         faction: 'Shu 蜀',
         relations: [{name: '關羽', relation: 'sworn brother'}],
         firstAppearance: {passageId: 'p1',
           chapterLabel: '第一回'}}]}), ids15);
    if (charView.view.entities[0].aliases[0] !== '玄德' ||
        charView.view.entities[0].firstAppearance.passageId !== 'p1') {
      console.log('FAIL agent character entity', charView); fail++; }
    for (const [bad, want] of [
        [{id: 'v', title: 'V', entities: [{name: 'x', detail: 'd',
          firstAppearance: {passageId: 'nope'}}]},
          /unknown passageId/],
        [{id: 'v', title: 'V', entities: [{name: 'x', detail: 'd',
          aliases: '玄德'}]}, /aliases must be a list/],
        [{id: 'v', title: 'V', entities: [{name: 'x', detail: 'd',
          relations: [{name: 'y', bogus: 1}]}]},
          /unsupported field bogus/],
        [{id: 'v', title: 'V', entities: [{name: 'x', detail: 'd',
          faction: 7}]}, /entities\[0\]\.faction/]]) {
      expectThrow15('agent character entity strict',
        () => agent.parseAgentView(JSON.stringify(bad), ids15), want);
    }
    // Rollback preserves the kill switch.
    let rbStore = agent.installAgentView(agent.EMPTY_AGENT_STORE,
      agent.parseAgentView(viewJson(1), ids15).view, 1, 100);
    rbStore = agent.installAgentView(rbStore,
      agent.parseAgentView(viewJson(2), ids15).view, 2, 200);
    rbStore = agent.setAgentViewEnabled(rbStore, 'gloss', false, 300);
    rbStore = agent.rollbackAgentView(rbStore, 'gloss', 400);
    if (rbStore.views.gloss.current.version !== 1 ||
        rbStore.views.gloss.current.enabled !== false) {
      console.log('FAIL agent rollback disabled', rbStore); fail++; }
    // Packet truncation honesty.
    if (packet15.passages[0].truncated !== true ||
        !packet15.viewContract.rules.join(' ')
          .includes('capped excerpt') ||
        !packet15.viewContract.rules.join(' ')
          .includes('layout') ||
        !packet15.viewContract.fields.includes('strokes?')) {
      console.log('FAIL packet truncation rules', packet15); fail++; }
    // Viewer strictness (sdkVersion, hotspot size/label/actions).
    for (const [bad, want] of [
        [{sdkVersion: '1abc', pages: [{text: 'x'}]},
          /unsupported sdkVersion/],
        [{sdkVersion: 1, pages: [{text: 'x'}]},
          /unsupported sdkVersion/],
        [{sdkVersion: '1', pages: [{text: 'x'}]},
          /unsupported sdkVersion/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.05, h: 0.5, next: true}]}]},
          /touch target/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'l'.repeat(41), x: 0, y: 0, w: 0.5, h: 0.5,
           next: true}]}]}, /label too large/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5,
           next: true, prev: true}]}]}, /exactly one/]]) {
      expectThrow15('viewer strict',
        () => viewer.guardViewer(bad, pbIds), want);
    }

    expectThrow15('agent combined book+agent aggregate',
      () => agent.installAgentView(agent.EMPTY_AGENT_STORE,
        entView(0), 1, 1, {entities: 46000, augmentations: 0,
          settings: 0, settingOptions: 0, entityNameChars: 0,
          textChars: 0}),
      /too many entities across installed views and book views/);
    expectThrow15('sync parse per-field cap',
      () => sync.parseSyncBundle(JSON.stringify({
        format: 'threadbound-sync', version: 1, exportedAt: 5,
        books: {alice: {bookmarks: marksOf(0, 10001)}}}), now15),
      /bookmarks for alice.*cap 10000/);

    // Build-15 validator NO-GO round 2 fixtures.
    // 1. Viewer stored roundtrip: guard -> JSON -> re-guard (the
    // demo package's own guarded shape, persisted + reloaded).
    const reguarded15 = viewer.guardViewer(
      JSON.parse(JSON.stringify(guarded15)), pbIds);
    if (JSON.stringify(reguarded15) !== JSON.stringify(guarded15) ||
        viewer.hotspotDestination(reguarded15, 0,
          reguarded15.pages[0].hotspots[0], order15).page !== 1) {
      console.log('FAIL viewer stored roundtrip', reguarded15);
      fail++; }
    for (const [bad, want] of [
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5,
           action: {type: 'teleport'}}]}]}, /invalid action/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5,
           action: {type: 'goTo'}}]}]}, /invalid action/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5, next: true,
           action: {type: 'prev'}}]}]}, /exactly one/],
        [{sdkVersion: '1.0', pages: [{text: 'x', hotspots: [
          {label: 'a', x: 0, y: 0, w: 0.5, h: 0.5,
           action: {type: 'goTo', passageId: 'nope'}}]}]},
          /unknown goToPassageId/]]) {
      expectThrow15('viewer stored action', () =>
        viewer.guardViewer(bad, pbIds), want);
    }
    // 2a. Collect path presence: guarded prefs/daily (defaults
    // always present) must not mint sort/goal as chosen; an
    // explicitly chosen default does sync.
    const lt15 = require(process.argv[1] + '/library-tools.js');
    const freshPrefs = lt15.guardLibraryPrefs(null);
    const freshDaily = lt15.guardDailyReading(null);
    const collect15 = (prefs, daily) => sync.buildSyncBundle({
      books: {}, collections: {}, libraryPrefs: prefs,
      dailyReading: daily, catalogs: []}, 1000, now15);
    const freshBundle = collect15(freshPrefs, freshDaily);
    if (freshBundle.libraryPrefs.sort !== undefined ||
        freshBundle.dailyReading.goalMinutes !== undefined) {
      console.log('FAIL sync collect mints defaults', freshBundle);
      fail++; }
    // Stored pre-flag shapes: default values written by a
    // lastOpened/reading update are not choices; non-defaults are.
    const legacyBundle = collect15(
      lt15.guardLibraryPrefs({sort: 'recent', lastOpened: {a: 1}}),
      lt15.guardDailyReading({days: {}, goalMinutes: 20}));
    if (legacyBundle.libraryPrefs.sort !== undefined ||
        legacyBundle.dailyReading.goalMinutes !== undefined ||
        legacyBundle.libraryPrefs.lastOpened.a !== 1) {
      console.log('FAIL sync legacy defaults minted', legacyBundle);
      fail++; }
    const chosenBundle = collect15(
      lt15.guardLibraryPrefs({sort: 'recent', sortChosen: true,
        lastOpened: {}}),
      lt15.guardDailyReading({days: {}, goalMinutes: 20,
        goalChosen: true}));
    const nonDefaultBundle = collect15(
      lt15.guardLibraryPrefs({sort: 'title', lastOpened: {}}),
      lt15.guardDailyReading({days: {}, goalMinutes: 45}));
    if (chosenBundle.libraryPrefs.sort !== 'recent' ||
        chosenBundle.dailyReading.goalMinutes !== 20 ||
        nonDefaultBundle.libraryPrefs.sort !== 'title' ||
        nonDefaultBundle.dailyReading.goalMinutes !== 45) {
      console.log('FAIL sync chosen sort/goal dropped',
        chosenBundle, nonDefaultBundle); fail++; }
    // 2b. First import (syncedAt 0) fills missing only: local
    // settings/theme/sort/goal survive a newer-dated bundle,
    // missing keys fill, marks still union.
    const firstLocal = sync.buildSyncBundle({
      books: {alice: {settings: {textSize: 17},
        theme: 'cindy-matcha', bookmarks: ['p1'],
        notes: {p2: 'local note'}}},
      collections: {},
      libraryPrefs: {sort: 'title', sortChosen: true,
        lastOpened: {}},
      dailyReading: {days: {}, goalMinutes: 45, goalChosen: true},
      catalogs: []}, 1000, now15);
    const firstImported = sync.buildSyncBundle({
      books: {alice: {settings: {textSize: 20, showGloss: true},
        theme: 'wada-garden', bookmarks: ['p9'],
        notes: {p2: 'imported note'}},
        bob: {settings: {textSize: 22}, theme: 'auto'}},
      collections: {},
      libraryPrefs: {sort: 'author', sortChosen: true,
        lastOpened: {}},
      dailyReading: {days: {}, goalMinutes: 10, goalChosen: true},
      catalogs: []}, 2000, now15);
    const firstMerge = sync.mergeSyncBundles(
      firstLocal, firstImported, 0, now15);
    const fm = firstMerge.bundle;
    if (fm.books.alice.settings.textSize !== 17 ||
        fm.books.alice.settings.showGloss !== true ||
        fm.books.alice.theme !== 'cindy-matcha' ||
        fm.books.alice.notes.p2 !== 'local note' ||
        fm.books.alice.bookmarks.join() !== 'p1,p9' ||
        fm.books.bob.settings.textSize !== 22 ||
        fm.books.bob.theme !== 'auto' ||
        fm.libraryPrefs.sort !== 'title' ||
        fm.dailyReading.goalMinutes !== 45 ||
        firstMerge.summary.settingsApplied ||
        !firstMerge.summary.firstImport ||
        !sync.syncSummaryText(firstMerge.summary)
          .includes('first import')) {
      console.log('FAIL sync first import clobber', fm,
        firstMerge.summary); fail++; }
    // First import into an unset device fills sort/goal/theme.
    const unsetMerge = sync.mergeSyncBundles(
      collect15(freshPrefs, freshDaily), firstImported, 0, now15);
    if (unsetMerge.bundle.libraryPrefs.sort !== 'author' ||
        unsetMerge.bundle.dailyReading.goalMinutes !== 10) {
      console.log('FAIL sync first import fill', unsetMerge.bundle);
      fail++; }
    // 3. Export size vs import cap, named, before share/mark.
    const bigNotes = Object.fromEntries(Array.from(
      {length: 900}, (_, i) => ['p' + i, 'x'.repeat(10000)]));
    const bigBundle = sync.buildSyncBundle({
      books: {alice: {notes: bigNotes}}, collections: {},
      libraryPrefs: {}, dailyReading: {}, catalogs: []},
      1000, now15);
    expectThrow15('sync export over cap',
      () => sync.serializeSyncBundle(bigBundle),
      /Sync export: bundle too large.*cap 8000000.*nothing was shared/);
    const smallText = sync.serializeSyncBundle(firstImported);
    if (sync.parseSyncBundle(smallText, now15)
        .books.alice.bookmarks.join() !== 'p9') {
      console.log('FAIL sync serialize roundtrip'); fail++; }
    // Residuals: slug prune, agent core-setting collision, empty.
    const pruneBundle = sync.buildSyncBundle({
      books: {installed: {}, retained: {bookmarks: ['p1']},
        ghost: {}, collected: {}, opened: {}},
      collections: {collected: ['C']}, libraryPrefs:
        {lastOpened: {opened: 5}},
      dailyReading: {}, catalogs: []}, 1000, now15);
    const retainedSlugs = sync.syncSlugsToRetain(
      pruneBundle, ['installed']);
    if (retainedSlugs.join() !==
        'installed,retained,collected,opened' ||
        !sync.isEmptyBookUserData(pruneBundle.books.ghost)) {
      console.log('FAIL sync slug prune', retainedSlugs); fail++; }
    for (const coreId of ['textSize', 'brightness', 'showPinyin'])
      expectThrow15('agent core setting ' + coreId, () =>
        agent.parseAgentView(JSON.stringify({id: 'v', title: 'V',
          settings: [{id: coreId, label: 'X', type: 'toggle'}]}),
          ids15), /collides with a core reader setting/);
    expectThrow15('agent empty view', () =>
      agent.parseAgentView(JSON.stringify(
        {id: 'v', title: 'V', augmentations: [], settings: []}),
        ids15), /view is empty/);
    expectThrow15('agent empty install', () =>
      agent.installAgentView(agent.EMPTY_AGENT_STORE,
        {id: 'v', title: 'V'}, 1, 1), /view is empty/);
    console.log('INFO build15 NO-GO round 2 units checked');

    console.log('INFO build15 sync/agent/viewer units checked');
    // Build 16 ruby fixtures: guard keeps segments, drift falls
    // back, slicing/splitting preserves text+readings, agent lane
    // accepts segments, estimator replaces flat py (no double
    // count), cell width bounds reading width.
    {
      const ruby = require(process.argv[1] + '/ruby.js');
      const guard16 = require(process.argv[1] + '/package-guard.js');
      const segs = [{text:'天',reading:'tiān'},{text:'下',reading:'xià'},
        {text:'，'}];
      const gv = guard16.guardView({id:'v', title:'V',
        augmentations:[{passageId:'p1', py:'tiān xià，',
          segments:segs}]}, 'views/x.json');
      if (JSON.stringify(gv.view.augmentations[0].segments) !==
          JSON.stringify(segs)) {
        console.log('FAIL ruby guardView segments'); fail++; }
      const bad = guard16.guardView({id:'v', title:'V',
        augmentations:[{passageId:'p1', py:'x',
          segments:[{text:'天',reading:'x'.repeat(40)}]}]},
        'views/x.json');
      if (bad.view.augmentations[0].segments !== undefined ||
          bad.view.augmentations[0].py !== 'x') {
        console.log('FAIL ruby malformed drops layer only'); fail++; }
      if (!ruby.validRubySegments({id:'p', zh:'天下，', segments:segs}) ||
          ruby.validRubySegments({id:'p', zh:'天上，', segments:segs}) ||
          ruby.validRubySegments({id:'p', zh:'天下，',
            segments:[{text:'天下，'}]})) {
        console.log('FAIL ruby validRubySegments'); fail++; }
      const sliced = ruby.sliceRubySegments(segs, 1, 3);
      if (sliced.map(x=>x.text).join('') !== '下，' ||
          sliced[0].reading !== 'xià') {
        console.log('FAIL ruby slice', sliced); fail++; }
      // Split preservation on real sanguo Ch.1 ruby passages.
      const pag16 = require(process.argv[1] + '/paginate.js');
      const lay16 = pag16.readerLayout(393, 852, '',
        {railInset:76, headerHeight:72, footerHeight:24});
      const fs16 = require('fs');
      const sanguo16 = JSON.parse(fs16.readFileSync(
        process.argv[2] + '/sanguo/passages.json')).passages;
      const pinyin16 = JSON.parse(fs16.readFileSync(
        process.argv[2] + '/sanguo/views/pinyin-layer.json'));
      for (const a of pinyin16.augmentations) {
        const i = sanguo16.findIndex(x => x.id === a.passageId);
        if (i >= 0) sanguo16[i] = {...sanguo16[i], py: a.py,
          segments: a.segments};
      }
      const rubyPs = sanguo16.slice(0, 31)
        .filter(x => ruby.validRubySegments(x));
      if (rubyPs.length !== 31) {
        console.log('FAIL ruby sanguo ch1 count', rubyPs.length);
        fail++; }
      for (const ts of [14, 20, 24]) {
        const spreads = pag16.paginate(
          rubyPs.map(x => ({...x})), lay16, pag16.typeSizes(ts),
          () => ({showPinyin:true, showEnglish:true, spanCount:0,
            hasMargin:false}));
        for (const orig of rubyPs) {
          const chunks = spreads.flatMap(sp => sp.columns.flat())
            .filter(c => c.id.split('#')[0] === orig.id);
          if (chunks.map(c=>c.zh).join('') !== orig.zh ||
              chunks.flatMap(c=>c.segments||[])
                .map(x=>x.text).join('') !== orig.zh) {
            console.log('FAIL ruby split preservation', orig.id, ts);
            fail++; break; }
        }
      }
      // Estimator: ruby height < zh+flat-py height for a long
      // passage (readings ride above, not a second block), and
      // pinyin-off height is plain zh.
      const long16 = rubyPs.reduce((a,b)=>
        (a.zh.length > b.zh.length ? a : b));
      const hRuby = pag16.estimatePassageHeight(long16, lay16,
        pag16.typeSizes(20), {showPinyin:true, showEnglish:false,
          spanCount:0, hasMargin:false});
      const hFlat = pag16.estimatePassageHeight(
        {...long16, segments:undefined}, lay16,
        pag16.typeSizes(20), {showPinyin:true, showEnglish:false,
          spanCount:0, hasMargin:false});
      const hOff = pag16.estimatePassageHeight(long16, lay16,
        pag16.typeSizes(20), {showPinyin:false, showEnglish:false,
          spanCount:0, hasMargin:false});
      if (!(hRuby < hFlat && hOff < hRuby)) {
        console.log('FAIL ruby estimator heights',
          hRuby, hFlat, hOff); fail++; }
      console.log('INFO ruby heights ruby/flat/off',
        Math.round(hRuby), Math.round(hFlat), Math.round(hOff));
      // Agent lane accepts a segments augmentation.
      const agent16 = require(process.argv[1] + '/agent.js');
      const parsed16 = agent16.parseAgentView(JSON.stringify({
        id:'ruby-view', title:'Ruby', augmentations:[
          {passageId:'p1', segments:segs}]}), new Set(['p1']));
      if (!parsed16.view.augmentations[0].segments) {
        console.log('FAIL ruby agent segments'); fail++; }
      // Kinsoku: no line starts with closing punctuation.
      for (const [w16, ts16] of [[263,17],[263,24],[420,17],[180,20]]) {
        for (const orig of rubyPs) {
          let cur = 0;
          for (const unit of ruby.rubyWrapUnits(orig.segments)) {
            const uw = unit.reduce((n,x) =>
              n + ruby.rubyCellWidth(x, ts16), 0);
            if (cur > 0 && cur + uw > w16) {
              if ('，。、；：？！」』）'.includes(
                  [...unit[0].text][0])) {
                console.log('FAIL ruby kinsoku', orig.id, w16, ts16);
                fail++; }
              cur = uw;
            } else cur += uw;
          }
        }
      }
      // Guard caps: long/control segments drop the layer.
      for (const badSegs of [[{text:'天'.repeat(64),reading:'tiān'}],
          [{text:'天\n下',reading:'tiān'}],
          [{text:'天',reading:'tiān\n'}]]) {
        const g = guard16.guardView({id:'v',title:'V',
          augmentations:[{passageId:'p1',py:'x',segments:badSegs}]},
          'views/x.json');
        if (g.view.augmentations[0].segments !== undefined) {
          console.log('FAIL ruby guard cap', badSegs); fail++; }
      }
      // Library cap counts passage segments.
      const rt16 = require(process.argv[1] + '/reader-tools.js');
      const pkgChars = rt16.packagePassageChars({
        meta:{slug:'x',title:'X'}, source:'u', spans:[],
        passages:[{id:'p', zh:'天',
          segments:Array.from({length:1000},
            () => ({text:'天',reading:'tiān'}))}]});
      if (pkgChars < 5000) {
        console.log('FAIL ruby library cap count', pkgChars); fail++; }
      // Mixed ：「 segments + chunk-boundary kinsoku.
      const units16 = ruby.rubyWrapUnits([
        {text:'曰',reading:'yuē'},{text:'：「'},{text:'天',reading:'tiān'},
        {text:'﹔'},{text:'下',reading:'xià'}]);
      if (units16[0].map(x=>x.text).join('') !== '曰：「天') {
        console.log('FAIL ruby mixed kinsoku units', units16); fail++; }
      const layK = pag16.readerLayout(393, 852, '',
        {railInset:76, headerHeight:72, footerHeight:24});
      const spreadsK = pag16.paginate(rubyPs.map(x=>({...x})), layK,
        pag16.typeSizes(17), () => ({showPinyin:true,
          showEnglish:true, spanCount:0, hasMargin:false}));
      for (const c of spreadsK.flatMap(sp=>sp.columns.flat())) {
        if (c.zh && '，。、；：？！」』）﹔'.includes(c.zh[0])) {
          console.log('FAIL ruby chunk kinsoku', c.id, c.zh[0]);
          fail++; break; }
      }
      if (ruby.rubyCellWidth({text:'天', reading:'あ'.repeat(10)}, 30)
          > 140) {
        console.log('FAIL ruby cell width cap'); fail++; }
      // Per-language text sizes: zh base (legacy textSize
      // migrates), English independent, pinyin ruby ratio OR
      // absolute; per-book keys win over remembered global
      // defaults key-by-key; extremes clamp, never cut off.
      const rts = pag16.resolveTypeSizes;
      const szA = rts({textSize:20});
      const szB = rts({zhTextSize:24, enTextSize:12,
        pinyinRatio:0.8}, {zhTextSize:14, enTextSize:24,
        pinyinRatio:0.35});
      const szC = rts({}, {zhTextSize:18, enTextSize:15,
        pinyinSizeMode:'Absolute', pinyinTextSize:20});
      const szD = rts({zhTextSize:99, enTextSize:1,
        pinyinRatio:9});
      if (!(szA.zh===20 && szA.ruby===10 &&
          szB.zh===24 && szB.en===12 &&
          Math.abs(szB.ruby-19.2)<1e-9 &&
          szC.zh===18 && szC.en===15 && szC.ruby===20 &&
          szC.py===20 &&
          szD.zh===24 && szD.en===12 &&
          Math.abs(szD.ruby-19.2)<1e-9)) {
        console.log('FAIL per-language sizes', szA, szB, szC, szD);
        fail++; }
      if (!(rts({textSize:22}, {zhTextSize:14}).zh===22 &&
          rts({pinyinRatio:0.35, zhTextSize:20},
            {pinyinSizeMode:'Absolute', pinyinTextSize:20}).ruby===7 &&
          rts({pinyinTextSize:12},
            {pinyinSizeMode:'Ratio', pinyinRatio:0.8}).ruby===12 &&
          rts({zhTextSize:'big'}, {zhTextSize:20}).zh===20 &&
          rts({zhTextSize:'Ratio', textSize:22},
            {zhTextSize:14}).zh===22 &&
          rts({enTextSize:'Absolute'}, {enTextSize:15}).en===15 &&
          rts({pinyinSizeMode:12, pinyinTextSize:12},
            {pinyinSizeMode:'Ratio', pinyinRatio:0.8}).ruby===12 &&
          rts({pinyinRatio:'Absolute', zhTextSize:20},
            {pinyinSizeMode:'Absolute', pinyinTextSize:20}).ruby===20)) {
        console.log('FAIL per-lang precedence'); fail++; }
      // Reserved ruby line tracks the chosen reading size
      // (tap-to-reveal reveal is in-place at every size).
      if (!(ruby.rubyLineHeight(20, 1, 16) >
            ruby.rubyLineHeight(20, 1, 7) &&
          Math.abs(ruby.rubyLineHeight(20, 1) -
            20 * ruby.RUBY_LINE_EMS) < 1e-9 &&
          ruby.rubyCellWidth({text:'天', reading:'tiān'}, 14, 20) >
          ruby.rubyCellWidth({text:'天', reading:'tiān'}, 14, 7))) {
        console.log('FAIL ruby reserved line tracks size'); fail++; }
      // Extremes actual-overflow sweep (folded + short
      // landscape): independent actual height from cell wrap +
      // greedy en lines must fit every paginated column.
      const extremePs = rubyPs.map(x => ({...x,
        en: 'The realm long divided must unite. '.repeat(4)}));
      for (const [label, layX] of [['folded', lay16],
          ['short', pag16.readerLayout(852, 393, '',
            {railInset:76, headerHeight:72, footerHeight:24})]]) {
        for (const cfg of [
            {zhTextSize:24, enTextSize:24, pinyinRatio:0.8},
            {zhTextSize:24, enTextSize:24,
             pinyinSizeMode:'Absolute', pinyinTextSize:20},
            {zhTextSize:14, enTextSize:12, pinyinRatio:0.35},
            {zhTextSize:14, enTextSize:24,
             pinyinSizeMode:'Absolute', pinyinTextSize:20},
            {zhTextSize:24, enTextSize:12,
             pinyinSizeMode:'Absolute', pinyinTextSize:9}]) {
          const sizesX = rts(cfg);
          const spreadsX = pag16.paginate(
            extremePs.map(x => ({...x})), layX, sizesX,
            () => ({showPinyin:true, showEnglish:true,
              spanCount:0, hasMargin:false}));
          const innerX = layX.columnWidth - 14;
          const wX = layX.innerSideBySide ? (innerX - 20) / 2
            : innerX;
          let overX = 0;
          for (const sp of spreadsX) for (const col of sp.columns) {
            const usedX = col.reduce((n, c) => n +
              (ruby.validRubySegments(c)
                ? ruby.estimateRubyLines(c.segments, sizesX.zh,
                    wX, undefined, sizesX.ruby) *
                  ruby.rubyLineHeight(sizesX.zh, 1, sizesX.ruby)
                : 0) +
              (c.en ? pag16.estimateLines(c.en, sizesX.en, wX) *
                sizesX.en * 1.6 : 0) + 14, 0) +
              16 * Math.max(0, col.length - 1);
            if (usedX > layX.availableHeight + 1) overX++;
          }
          console.log('INFO per-lang extremes', label,
            JSON.stringify(cfg), 'overflow', overX);
          if (overX !== 0) {
            console.log('FAIL per-lang extremes overflow',
              label, cfg, overX); fail++; }
        }
      }
      console.log('INFO build16 ruby units checked');
      // Build 18: progress percent precise, never 0% mid-book.
      // Cindy 2026-12-25: paragraph 7 showed 0% (integer rounding
      // of 6/3694). Book + chapter percent, label formatting.
      const pag18 = require(process.argv[1] + '/paginate.js');
      const {progressPercent, chapterProgressPercent, formatPercent, chaptersCompleted, spreadIndexForPassage} = pag18;
      const starts18 = pag18.chapterStarts([{passages:31},{passages:40}]);
      const progCases = [
        [progressPercent(6, 3694), 7/3694*100],
        [progressPercent(0, 3694), 1/3694*100],
        [progressPercent(3693, 3694), 100],
        [progressPercent(99999, 3694), 100],
        [progressPercent(6, 0), 0],
        [chaptersCompleted(0, [0, 31, 60], 90), 0],
        [chaptersCompleted(31, [0, 31, 60], 90), 1],
        [chaptersCompleted(59, [0, 31, 60], 90), 1],
        [chaptersCompleted(89, [0, 31, 60], 90), 3],
        [chaptersCompleted(5, [], 90), 0],
        // Exact restore regression (Cindy 2026-12-27): ¶16 sits
        // on the spread starting ¶15; restore targets that spread
        // and the anchor stays ¶16, never rewritten to ¶15.
        [spreadIndexForPassage(
          [{firstIndex: 0}, {firstIndex: 14}, {firstIndex: 20}], 15), 1],
        [spreadIndexForPassage(
          [{firstIndex: 0}, {firstIndex: 14}, {firstIndex: 20}], 14), 1],
        [spreadIndexForPassage(
          [{firstIndex: 0}, {firstIndex: 14}, {firstIndex: 20}], 0), 0],
        [spreadIndexForPassage([], 5), 0],
        [chapterProgressPercent(6, starts18, 71), 7/31*100],
        [chapterProgressPercent(31, starts18, 71), 1/40*100],
        [chapterProgressPercent(70, starts18, 71), 100],
      ];
      for (const [got, want] of progCases) {
        if (Math.abs(got - want) > 1e-9) {
          console.log('FAIL progress percent', got, want); fail++; }
      }
      const labelCases = [[0,'0%'],[7/3694*100,'0.19%'],[1/3694*100,'0.03%'],
        [0.999,'0.99%'],[9.96,'9.9%'],[17.4,'17%'],
        [99.6,'99.9%'],[99.94,'99.9%'],[100,'100%']];
      for (const [pct, want] of labelCases) {
        if (formatPercent(pct) !== want) {
          console.log('FAIL formatPercent', pct, formatPercent(pct), want);
          fail++; }
      }
      console.log('INFO build18 progress units checked');
    }
    // Build 17 fixtures: same-version hash repair probe,
    // cache-bust URLs, augmentation merge precedence, aligned
    // zh/py/en split drift on real sanguo Ch.1.
    {
      const rt17 = require(process.argv[1] + '/reader-tools.js');
      const dl17 = require(process.argv[1] + '/download.js');
      const base17 = {meta: {slug: 'sanguo', title: 'S',
          version: 4},
        passages: [], spans: [],
        source: 'https://e.com/sanguo/'};
      let full17 = 0;
      const fresh17 = hash => async () => { full17++;
        return {...base17, meta: {...base17.meta,
          version: 4, contentHash: hash}}; };
      // Equal version, source gained a hash (ruby segments):
      // repair downloads exactly once.
      let upd17 = await rt17.probePackageUpdate(base17,
        async () => ({slug: 'sanguo', version: 4,
          contentHash: 'abc'}), fresh17('abc'));
      if (!(upd17 && upd17.baseVersion === 4 &&
            upd17.pkg.meta.contentHash === 'abc' &&
            full17 === 1)) {
        console.log('FAIL probe hash repair'); fail++; }
      // Equal version + same hash: no download.
      const hashed17 = {...base17, meta: {...base17.meta,
        contentHash: 'abc'}};
      upd17 = await rt17.probePackageUpdate(hashed17,
        async () => ({slug: 'sanguo', version: 4,
          contentHash: 'abc'}), fresh17('abc'));
      if (upd17 !== null || full17 !== 1) {
        console.log('FAIL probe same hash downloads'); fail++; }
      // Source meta promises a hash the package does not carry:
      // dropped, so launch cannot loop re-downloading.
      upd17 = await rt17.probePackageUpdate(hashed17,
        async () => ({slug: 'sanguo', version: 4,
          contentHash: 'xyz'}), fresh17('abc'));
      if (upd17 !== null) {
        console.log('FAIL probe phantom hash'); fail++; }
      // Downgrade never repairs, even with a different hash.
      upd17 = await rt17.probePackageUpdate(
        {...base17, meta: {...base17.meta, version: 5,
          contentHash: 'abc'}},
        async () => ({slug: 'sanguo', version: 4,
          contentHash: 'xyz'}), fresh17('xyz'));
      if (upd17 !== null) {
        console.log('FAIL probe downgrade repair'); fail++; }
      // Cache-bust URL shapes.
      if (dl17.cacheBustUrl('https://e.com/a/meta.json', 7) !==
            'https://e.com/a/meta.json?tb=7' ||
          dl17.cacheBustUrl('https://e.com/a/meta.json?x=1#f', 7) !==
            'https://e.com/a/meta.json?x=1&tb=7#f') {
        console.log('FAIL cacheBustUrl'); fail++; }
      // Augmentation merge: english-only layer keeps ruby;
      // zh override without segments drops stale py/segments.
      const segs17 = [{text: '天', reading: 'tiān'},
        {text: '下', reading: 'xià'}];
      const merged17 = rt17.mergeAugmentations(
        [{id: 'p1', zh: '天下'}],
        [{id: 'py', title: 'P', augmentations: [
            {passageId: 'p1', py: 'tiān xià',
             segments: segs17}]},
         {id: 'en', title: 'E', augmentations: [
            {passageId: 'p1', en: 'the realm'}]}]);
      if (!(merged17[0].en === 'the realm' &&
            merged17[0].py === 'tiān xià' &&
            merged17[0].segments === segs17)) {
        console.log('FAIL merge english keeps ruby'); fail++; }
      const overridden17 = rt17.mergeAugmentations(
        [{id: 'p1', zh: '天下', py: 'tiān xià',
          segments: segs17}],
        [{id: 'agent', title: 'A', augmentations: [
            {passageId: 'p1', zh: '地上'}]}]);
      if (!(overridden17[0].zh === '地上' &&
            overridden17[0].py === undefined &&
            overridden17[0].segments === undefined)) {
        console.log('FAIL merge zh override drops stale py');
        fail++; }
      // NO-GO 1: deep links never install silently. Parse,
      // loopback exemption (new slug only), consent for
      // overwrite/downgrade even on loopback, LAN not exempt.
      {
        const dl = rt17.parseDeepLink(
          'books://install?url=' +
          encodeURIComponent('https://e.com/sanguo/') + '&open=1');
        if (!(dl && dl.kind === 'install' &&
              dl.target === 'https://e.com/sanguo/' && dl.open)) {
          console.log('FAIL parseDeepLink install'); fail++; }
        const open17 = rt17.parseDeepLink('books://open/sanguo');
        if (!(open17 && open17.kind === 'open' &&
              open17.slug === 'sanguo')) {
          console.log('FAIL parseDeepLink open'); fail++; }
        for (const bad of ['books://install', 'books://nope/x',
            'https://e.com/sanguo/', 'books://install?url='])
          if (rt17.parseDeepLink(bad) !== null) {
            console.log('FAIL parseDeepLink accepts', bad); fail++; }
        const loopCases = [
          ['http://127.0.0.1:8123/sanguo/', true],
          ['http://127.5.0.9/sanguo/', true],
          ['http://localhost:8123/sanguo/', true],
          ['http://ci.localhost/sanguo/', true],
          ['http://[::1]:8123/sanguo/', true],
          ['http://192.168.1.5/sanguo/', false],
          ['http://10.0.0.5/sanguo/', false],
          ['http://0.0.0.0/sanguo/', false],
          ['https://e.com/sanguo/', false],
          ['file:///etc/passwd', false],
        ];
        for (const [u, want] of loopCases)
          if (rt17.isLoopbackUrl(u) !== want) {
            console.log('FAIL isLoopbackUrl', u); fail++; }
        const installed17 = {meta: {slug: 'sanguo', title: 'S',
            version: 6}, passages: [], spans: [],
          source: 'https://e.com/sanguo/'};
        if (rt17.deepLinkNeedsConsent(
              'http://127.0.0.1:8123/sanguo/', undefined) !== false ||
            rt17.deepLinkNeedsConsent(
              'http://127.0.0.1:8123/sanguo/', installed17) !== true ||
            rt17.deepLinkNeedsConsent(
              'https://e.com/sanguo/', undefined) !== true ||
            rt17.deepLinkNeedsConsent(
              'http://192.168.1.5/sanguo/', undefined) !== true) {
          console.log('FAIL deepLinkNeedsConsent'); fail++; }
        if (rt17.installRelation(undefined, 1) !== 'new' ||
            rt17.installRelation(installed17, 7) !== 'overwrite' ||
            rt17.installRelation(installed17, 6) !== 'same-version' ||
            rt17.installRelation(installed17, 5) !== 'downgrade') {
          console.log('FAIL installRelation'); fail++; }
        if (!rt17.isPackageUrl('https://e.com/sanguo/') ||
            !rt17.isPackageUrl('https://e.com/sanguo/meta.json') ||
            rt17.isPackageUrl('https://e.com/book.epub') ||
            rt17.isPackageUrl('https://e.com/acquire/123')) {
          console.log('FAIL isPackageUrl'); fail++; }
        // Re-validation NO-GO 3: redirect final-URL policy.
        // Loopback exemption requires a loopback final URL;
        // consent requires the consented host; https may not
        // downgrade to http.
        const loopCheck = rt17.deepLinkFinalUrlCheck(
          'http://127.0.0.1:8123/sanguo/');
        const consentCheck = rt17.deepLinkFinalUrlCheck(
          'https://e.com/sanguo/');
        const finalCases = [
          [loopCheck, 'http://127.0.0.1:8123/sanguo/meta.json',
            true],
          [loopCheck, 'http://localhost:9999/sanguo/meta.json',
            true],
          [loopCheck, 'http://[::1]:8123/sanguo/meta.json',
            true],
          [loopCheck, 'https://evil.example/sanguo/meta.json',
            false],
          [loopCheck, 'http://192.168.1.5/sanguo/meta.json',
            false],
          [loopCheck, 'file:///etc/passwd', false],
          [consentCheck, 'https://e.com/sanguo/meta.json',
            true],
          [consentCheck, 'https://e.com/other/meta.json',
            true],
          [consentCheck, 'https://cdn.e.com/sanguo/meta.json',
            false],
          [consentCheck, 'https://evil.example/sanguo/',
            false],
          [consentCheck, 'https://e.com:8443/sanguo/', false],
          [consentCheck, 'http://e.com/sanguo/meta.json',
            false],
          [rt17.deepLinkFinalUrlCheck('http://e.com/sanguo/'),
            'https://e.com/sanguo/meta.json', true],
          [consentCheck, 'not a url', false],
        ];
        for (const [checkFn, finalUrl, want] of finalCases)
          if ((checkFn(finalUrl) === null) !== want) {
            console.log('FAIL deepLinkFinalUrlCheck', finalUrl,
              checkFn(finalUrl)); fail++; }
      }
      // NO-GO 2: merge guard compares version+hash+source+
      // generation. Same version, any other field changed
      // mid-probe: the stale update must not land.
      {
        const base = {meta: {slug: 'a', title: 'A', version: 2,
            contentHash: 'h1'}, passages: [], spans: [],
          source: 'https://e.com/a/', installGeneration: 'g1'};
        const fresh = {...base, meta: {...base.meta, version: 3,
          contentHash: 'h2'}};
        const upd = {pkg: fresh, baseVersion: 2, baseHash: 'h1',
          baseSource: 'https://e.com/a/', baseGeneration: 'g1',
          nextGeneration: 'g2'};
        const okMerge = rt17.applyPackageUpdates([base], [upd]);
        if (!(okMerge.applied === 1 &&
              okMerge.appliedSlugs.join() === 'a' &&
              okMerge.list[0].meta.version === 3 &&
              okMerge.list[0].installGeneration === 'g2')) {
          console.log('FAIL merge guard exact base'); fail++; }
        const variants = [
          {...base, meta: {...base.meta, contentHash: 'hX'}},
          {...base, source: 'https://other.example/a/'},
          {...base, installGeneration: 'gX'},
          {...base, meta: {...base.meta, version: 9}},
        ];
        for (const v of variants) {
          const m = rt17.applyPackageUpdates([v], [upd]);
          if (m.applied !== 0 || m.list[0] !== v) {
            console.log('FAIL merge guard variant',
              JSON.stringify(v.meta), v.source,
              v.installGeneration); fail++; }
        }
        // Remove+reinstall identical version/hash/source still
        // mints a new generation, so the old probe cannot land.
        let lib17 = rt17.upsertPackage([], base);
        const genBefore = lib17[0].installGeneration;
        lib17 = rt17.removePackage(lib17, 'a');
        lib17 = rt17.upsertPackage(lib17,
          {...base, installGeneration: undefined});
        if (!genBefore ||
            lib17[0].installGeneration === genBefore ||
            rt17.applyPackageUpdates(lib17, [{...upd,
              baseGeneration: genBefore}]).applied !== 0) {
          console.log('FAIL reinstall generation'); fail++; }
      }
      // NO-GO 3: fresh package must match the meta promise
      // (slug+version+hash); mismatch records an attempt and
      // the same promise is not re-downloaded for the same base.
      {
        const installed = {meta: {slug: 'a', title: 'A',
            version: 3, contentHash: 'h3'}, passages: [],
          spans: [], source: 'https://e.com/a/',
          installGeneration: 'g1'};
        let downloads = 0;
        const attempts = [];
        const onAttempt = a => attempts.push(a);
        // Meta promises v5/h5, package serves v4: dropped.
        let r = await rt17.probePackageUpdate(installed,
          async () => ({slug: 'a', version: 5, contentHash: 'h5'}),
          async () => { downloads++;
            return {...installed, meta: {...installed.meta,
              version: 4, contentHash: 'h4'}}; },
          {onAttempt});
        if (r !== null || downloads !== 1 ||
            attempts.length !== 1 || attempts[0].version !== 5 ||
            attempts[0].contentHash !== 'h5' ||
            attempts[0].baseGeneration !== 'g1') {
          console.log('FAIL probe version promise mismatch');
          fail++; }
        // Same promise + same base + persisted attempt: no
        // second download (the loop is broken).
        r = await rt17.probePackageUpdate(installed,
          async () => ({slug: 'a', version: 5, contentHash: 'h5'}),
          async () => { downloads++;
            return {...installed, meta: {...installed.meta,
              version: 5, contentHash: 'h5'}}; },
          {lastAttempt: attempts[0], onAttempt});
        if (r !== null || downloads !== 1) {
          console.log('FAIL probe attempt suppression'); fail++; }
        // Changed base (reinstall): retry allowed.
        r = await rt17.probePackageUpdate(
          {...installed, installGeneration: 'g2'},
          async () => ({slug: 'a', version: 5, contentHash: 'h5'}),
          async () => { downloads++;
            return {...installed, meta: {...installed.meta,
              version: 5, contentHash: 'h5'}}; },
          {lastAttempt: attempts[0], onAttempt});
        if (!(r && r.baseGeneration === 'g2' &&
              downloads === 2)) {
          console.log('FAIL probe attempt base-change retry');
          fail++; }
        // Meta promises hash xyz, package carries a third hash
        // (neither installed nor promised): dropped + recorded.
        r = await rt17.probePackageUpdate(installed,
          async () => ({slug: 'a', version: 3, contentHash: 'xyz'}),
          async () => { downloads++;
            return {...installed, meta: {...installed.meta,
              contentHash: 'def'}}; },
          {onAttempt});
        if (r !== null || attempts.length !== 2 ||
            attempts[1].contentHash !== 'xyz') {
          console.log('FAIL probe third-hash mismatch'); fail++; }
        // fetchPackage hash-mismatch throw (recomputed over the
        // download) also records the attempt; a typed transient
        // network error does not and propagates. (A plain
        // Error('network error') is deterministic now — final
        // NO-GO matrix below.)
        r = await rt17.probePackageUpdate(installed,
          async () => ({slug: 'a', version: 4, contentHash: 'h4'}),
          async () => { throw new Error(
            'Package contentHash mismatch: meta promises h4…'); },
          {onAttempt});
        if (r !== null || attempts.length !== 3) {
          console.log('FAIL probe hash-throw attempt'); fail++; }
        let propagated = false;
        try {
          await rt17.probePackageUpdate(installed,
            async () => ({slug: 'a', version: 4,
              contentHash: 'h4'}),
            async () => { const e = new Error('network error');
              e.kind = 'network'; throw e; },
            {onAttempt});
        } catch { propagated = true; }
        if (!propagated || attempts.length !== 3) {
          console.log('FAIL probe transient error'); fail++; }
        // Attempt store guard: malformed entries drop, cap holds.
        const guarded = rt17.guardUpdateAttempts({
          a: attempts[0], bad: {version: 'x'}, nope: null,
          '': attempts[0]});
        if (!(guarded.a && guarded.a.version === 5 &&
              !guarded.bad && !guarded.nope)) {
          console.log('FAIL guardUpdateAttempts'); fail++; }
        const many = {};
        for (let i = 0; i < 500; i++)
          many['s' + i] = {...attempts[0], slug: 's' + i};
        if (Object.keys(rt17.guardUpdateAttempts(many)).length !==
            rt17.MAX_UPDATE_ATTEMPTS) {
          console.log('FAIL guardUpdateAttempts cap'); fail++; }
        // Re-validation NO-GO 2 + final NO-GO defect 2:
        // deterministic content errors record the attempt
        // (invalid JSON, caps, missing passages, HTTP 4xx,
        // guard refusals, redirect refusal); only TYPED
        // transient network/timeout/HTTP 5xx (and cancellation)
        // propagate unrecorded. Classification is kind/status
        // only — message text never classifies, because guard
        // errors embed untrusted package text: a listed view
        // named "network error.json" / "HTTP 503.json" must not
        // impersonate a transient failure and re-download on
        // every launch. Adversarial names below are the exact
        // shapes store.ts/package-guard.ts produce (guardView
        // label `views/${f}`, invalid-name shortUntrusted,
        // typed download label `views/${f}`).
        const typed = (msg, kind, status) => {
          const e = new Error(msg);
          if (kind) e.kind = kind;
          if (status !== undefined) e.status = status;
          return e;
        };
        const nameOnly = new Error('download: download ' +
          'cancelled');
        nameOnly.name = 'DownloadAborted';
        const statusOnly = new Error('meta.json: HTTP 503');
        statusOnly.status = 503;
        const deterministic = [
          typed('passages.json: invalid JSON', 'invalid-json'),
          typed('passages.json: download larger than 64 MB cap',
            'cap'),
          new Error('Package has neither passages.json nor ' +
            'book.epub'),
          new Error('Package contains no passages'),
          new Error('Package contentHash cannot be verified: ' +
            'passages.json missing'),
          typed('meta.json: HTTP 404', 'http', 404),
          new Error('meta.json: HTTP 403'),
          new Error('Invalid meta.json: slug/title required'),
          typed('Install refused: e.com redirected to ' +
            'evil.example', 'redirect'),
          new Error('EPUB: corrupt ZIP directory'),
          // Adversarial untrusted text in guard messages.
          new Error('views/network error.json: malformed view ' +
            '(id/title required)'),
          new Error('views/HTTP 503.json: malformed view ' +
            '(id/title required)'),
          new Error('views/download timed out.json: malformed ' +
            'view augmentations'),
          new Error('Package views: invalid view file name ' +
            '../network error.json'),
          new Error('Package views: invalid view file name ' +
            '../HTTP 503.json'),
          new Error('EPUB entry is encrypted: ' +
            'network error.xhtml'),
          // Adversarial text in typed deterministic errors:
          // kind/status win over the label's substrings.
          typed('views/network error.json: invalid JSON',
            'invalid-json'),
          typed('views/HTTP 503.json: download larger than ' +
            '16 MB cap', 'cap'),
          typed('views/HTTP 503.json: HTTP 404', 'http', 404),
          typed('Install refused: network error.example ' +
            'redirected to HTTP 503.example', 'redirect'),
          // Bare message/name/status, unknown or malformed
          // typed fields: none of these classify transient.
          new Error('network error'),
          new Error('meta.json: HTTP 500'),
          new Error('Network request failed'),
          new Error('passages.json: download timed out ' +
            'after 30s'),
          new Error('Book URL: HTTP unreachable'),
          nameOnly,
          statusOnly,
          typed('meta.json: HTTP 503', 'network-error'),
          typed('meta.json: HTTP 503', 'http', '503'),
          typed('meta.json: HTTP 503', 'http', 503.5),
          typed('meta.json: HTTP 600', 'http', 600),
          typed('meta.json: HTTP 499', 'http', 499),
          typed('views/network error.json: HTTP 503', 'cap',
            503),
        ];
        for (const err of deterministic) {
          const before = attempts.length;
          const rr = await rt17.probePackageUpdate(installed,
            async () => ({slug: 'a', version: 4,
              contentHash: 'h4'}),
            async () => { throw err; }, {onAttempt});
          if (rr !== null || attempts.length !== before + 1) {
            console.log('FAIL probe deterministic records',
              err.message); fail++; }
        }
        const transient = [
          typed('passages.json: network error', 'network'),
          typed('passages.json: download timed out after 120s',
            'timeout'),
          typed('meta.json: HTTP 503', 'http', 503),
          typed('meta.json: HTTP 500', 'http', 500),
          typed('views/index.json: HTTP 599', 'http', 599),
          // Genuinely transient even under an adversarial
          // label: kind/status, not the filename, decide.
          typed('views/network error.json: HTTP 503', 'http',
            503),
          typed('views/HTTP 503.json: network error',
            'network'),
          typed('download: download cancelled', 'aborted'),
        ];
        // Optional-file 5xx predicate (transient class):
        // integer 500-599 only.
        for (const [status, want] of [[500, true],
            [503, true], [599, true], [404, false],
            [499, false], [600, false], [503.5, false],
            ['503', false], [undefined, false], [null, false]])
          if (rt17.isTransientHttpStatus(status) !== want) {
            console.log('FAIL isTransientHttpStatus', status);
            fail++; }
        // Residual: unhashed optional-file fallback is
        // integer 400-499 ONLY. Every other non-ok status
        // store.ts can surface — 302, 0, 600, 5xx, 1xx/2xx
        // with ok=false, fractional/string — must throw
        // httpDownloadError, never fall back as missing.
        for (const [status, want] of [[400, true],
            [404, true], [410, true], [499, true],
            [399, false], [302, false], [301, false],
            [0, false], [500, false], [503, false],
            [599, false], [600, false], [199, false],
            [200, false], [404.5, false], ['404', false],
            [undefined, false], [null, false],
            [NaN, false]])
          if (rt17.isOptionalFileMissingStatus(status) !==
              want) {
            console.log('FAIL isOptionalFileMissingStatus',
              status);
            fail++; }
        for (const err of transient) {
          const before = attempts.length;
          let propagated = false;
          try {
            await rt17.probePackageUpdate(installed,
              async () => ({slug: 'a', version: 4,
                contentHash: 'h4'}),
              async () => { throw err; }, {onAttempt});
          } catch { propagated = true; }
          if (!propagated || attempts.length !== before) {
            console.log('FAIL probe transient unrecorded',
              err.message); fail++; }
        }
      }
      // NO-GO 4: manual Update refuses downgrade + slug change,
      // allows equal-version repair and newer versions.
      {
        const installed = {meta: {slug: 'a', title: 'A',
            version: 6}, passages: [], spans: [], source: 'u'};
        const at = (slug, version) => ({meta: {slug, title: 'A',
          version}, passages: [], spans: [], source: 'u'});
        if (!rt17.manualUpdateRefusal(installed, at('a', 5)) ||
            !rt17.manualUpdateRefusal(installed, at('b', 9)) ||
            rt17.manualUpdateRefusal(installed, at('a', 6)) !== null ||
            rt17.manualUpdateRefusal(installed, at('a', 7)) !== null) {
          console.log('FAIL manualUpdateRefusal'); fail++; }
      }
      // NO-GO 5: zh override drops segments even when it carries
      // fresh py (augmentation-over-augmentation and base), and
      // segments that do not concatenate to the zh drop.
      {
        const segs = [{text: '天', reading: 'tiān'},
          {text: '下', reading: 'xià'}];
        const m1 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下'}],
          [{id: 'py', title: 'P', augmentations: [
              {passageId: 'p1', py: 'tiān xià', segments: segs}]},
           {id: 'agent', title: 'A', augmentations: [
              {passageId: 'p1', zh: '地上', py: 'dì shàng'}]}]);
        if (!(m1[0].zh === '地上' && m1[0].py === 'dì shàng' &&
              m1[0].segments === undefined)) {
          console.log('FAIL merge zh+py drops segments'); fail++; }
        const m2 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下', py: 'tiān xià', segments: segs}],
          [{id: 'agent', title: 'A', augmentations: [
              {passageId: 'p1', zh: '地上', py: 'dì shàng'}]}]);
        if (!(m2[0].py === 'dì shàng' &&
              m2[0].segments === undefined)) {
          console.log('FAIL merge base zh+py drops segments');
          fail++; }
        const m3 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下', segments: segs}],
          [{id: 'agent', title: 'A', augmentations: [
              {passageId: 'p1', zh: '地上', py: 'dì shàng',
               segments: [{text: '地', reading: 'dì'},
                 {text: '上', reading: 'shàng'}]}]}]);
        if (!(m3[0].segments &&
              m3[0].segments[0].text === '地')) {
          console.log('FAIL merge zh+own segments kept'); fail++; }
        const m4 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下'}],
          [{id: 'bad', title: 'B', augmentations: [
              {passageId: 'p1', py: 'x', segments: segs.slice(0, 1)}]}]);
        if (m4[0].segments !== undefined) {
          console.log('FAIL merge drifted segments dropped');
          fail++; }
        // Build 21: an augmentation restating the passage's own
        // zh verbatim (agent layer adding en beside the text)
        // must NOT wipe earlier py/segments — prev.zh was
        // undefined, so identical zh counted as a replacement.
        const m5 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下'}],
          [{id: 'py', title: 'P', augmentations: [
              {passageId: 'p1', py: 'tiān xià', segments: segs}]},
           {id: 'agent', title: 'A', augmentations: [
              {passageId: 'p1', zh: '天下', en: 'the world'}]}]);
        if (!(m5[0].py === 'tiān xià' && m5[0].segments &&
              m5[0].en === 'the world')) {
          console.log('FAIL merge same-zh restatement keeps py');
          fail++; }
        const m6 = rt17.mergeAugmentations(
          [{id: 'p1', zh: '天下', py: 'tiān xià', segments: segs}],
          [{id: 'agent', title: 'A', augmentations: [
              {passageId: 'p1', zh: '天下', en: 'the world'}]}]);
        if (!(m6[0].py === 'tiān xià' && m6[0].segments)) {
          console.log('FAIL merge same-zh over base keeps py');
          fail++; }
        // Build 21: layer coverage + dropped-view repair.
        const cov21 = rt17.layerCoverage([
          {id: 'a', zh: '天', py: 'tiān', en: 'sky'},
          {id: 'b', zh: '下', segments: segs},
          {id: 'c', zh: '人'}]);
        if (!(cov21.pinyinCount === 2 && cov21.englishCount === 1 &&
              cov21.pinyinFirst === 0 && cov21.pinyinLast === 1 &&
              cov21.englishLast === 0 && cov21.total === 3)) {
          console.log('FAIL layerCoverage', cov21); fail++; }
        // HSK3 daily (2026-12-30): imported EPUB + augmentation
        // layers declare no core toggles (agent views cannot
        // declare showPinyin/showEnglish) — synthesize them from
        // coverage; declared settings and layer-free books are
        // unchanged (same reference).
        const synthT = rt17.withLayerToggles([], cov21);
        if (!(synthT.length === 2 &&
              synthT[0].id === 'pinyinMode' &&
              synthT[0].type === 'segmented' &&
              synthT[0].default === 'Tap to reveal' &&
              JSON.stringify(synthT[0].options) ===
                JSON.stringify(['Tap to reveal', 'All', 'Off']) &&
              synthT[1].id === 'showEnglish' &&
              synthT[1].type === 'toggle' &&
              synthT[1].default === true)) {
          console.log('FAIL withLayerToggles synth', synthT);
          fail++; }
        const declaredT = [{id: 'showPinyin',
          label: 'Pinyin', type: 'toggle', default: false}];
        const keptT = rt17.withLayerToggles(declaredT, cov21);
        if (!(keptT.length === 2 && keptT[0].id === 'showEnglish' &&
              keptT[1] === declaredT[0])) {
          console.log('FAIL withLayerToggles declared wins', keptT);
          fail++; }
        // Tap-to-reveal word groups + mode derivation.
        const ruby17 = require(process.argv[1] + '/ruby.js');
        const wg = ruby17.rubyWordGroups([
          {text: '学', reading: 'xué', wordStart: true},
          {text: '校', reading: 'xiào'},
          {text: '。'},
          {text: '伞', reading: 'sǎn', wordStart: true}]);
        if (JSON.stringify(wg) !== '[[0,1,2],[3]]') {
          console.log('FAIL rubyWordGroups', wg); fail++; }
        const wgBare = ruby17.rubyWordGroups([
          {text: '天', reading: 'tiān'}, {text: '下', reading: 'xià'}]);
        if (JSON.stringify(wgBare) !== '[[0],[1]]') {
          console.log('FAIL rubyWordGroups bare', wgBare); fail++; }
        if (!(ruby17.pinyinModeOf({}) === 'all' &&
              ruby17.pinyinModeOf({showPinyin: false}) === 'off' &&
              ruby17.pinyinModeOf(
                {pinyinMode: 'Tap to reveal'}) === 'tap' &&
              ruby17.pinyinModeOf({pinyinMode: 'Off',
                showPinyin: true}) === 'off')) {
          console.log('FAIL pinyinModeOf'); fail++; }
        // Defaults must COMPOSE: imported book, nothing
        // declared, ruby coverage => effective mode is tap,
        // not the panel-display-only default (validator NO-GO).
        const defsT = rt17.layerToggleDefaults([], cov21);
        const rubyT = require(process.argv[1] + '/ruby.js');
        if (!(defsT.pinyinMode === 'Tap to reveal' &&
              defsT.showEnglish === true &&
              rubyT.pinyinModeOf({...defsT}) === 'tap' &&
              rubyT.pinyinModeOf({...defsT,
                pinyinMode: 'All'}) === 'all')) {
          console.log('FAIL layerToggleDefaults compose', defsT);
          fail++; }
        // Flat-py-only: toggle, never a Tap mode with nothing
        // to tap; declared showPinyin suppresses synthesis.
        const flatCov = rt17.layerCoverage([
          {id: 'a', zh: '天', py: 'tiān'}]);
        const flatT = rt17.withLayerToggles([], flatCov);
        if (!(flatCov.rubyCount === 0 && flatCov.flatCount === 1 &&
              flatT.length === 1 && flatT[0].id === 'showPinyin')) {
          console.log('FAIL flat-py toggle', flatCov, flatT);
          fail++; }
        if (Object.keys(rt17.layerToggleDefaults(
              declaredT, cov21)).includes('pinyinMode')) {
          console.log('FAIL defaults declared suppress'); fail++; }
        // Global pref seeds ONLY the synthesized ruby-lane
        // default; legacy/flat books never gain pinyinMode
        // (validator NO-GO round 2).
        if (rt17.layerToggleDefaults([], cov21, 'All')
              .pinyinMode !== 'All' ||
            rt17.withLayerToggles([], cov21, 'Off')[0]
              .default !== 'Off' ||
            'pinyinMode' in rt17.layerToggleDefaults(
              [], flatCov, 'Tap to reveal') ||
            'pinyinMode' in rt17.layerToggleDefaults(
              declaredT, cov21, 'All')) {
          console.log('FAIL pref gating'); fail++; }
        const noneT = [];
        if (rt17.withLayerToggles(noneT,
              rt17.layerCoverage([{id: 'x', zh: '人'}])) !== noneT) {
          console.log('FAIL withLayerToggles no layers'); fail++; }
        const hollow21 = {meta: {slug: 'sanguo', version: 7,
          contentHash: 'abc'}, passages: [], spans: [],
          views: [], source: 'https://x/sanguo/'};
        const repaired21 = rt17.markDroppedViewsForRepair(
          hollow21, 2);
        if (repaired21.meta.contentHash !== undefined ||
            rt17.markDroppedViewsForRepair(hollow21, 0) !==
              hollow21) {
          console.log('FAIL markDroppedViewsForRepair'); fail++; }
        // Stripped hash => probe hash-repairs instead of
        // trusting version+hash over a hollow copy.
        let fetched21 = false;
        const upd21 = await rt17.probePackageUpdate(repaired21,
          async () => ({slug: 'sanguo', version: 7,
            contentHash: 'abc'}),
          async () => { fetched21 = true; return hollow21; });
        if (!fetched21 || !upd21) {
          console.log('FAIL dropped-view probe repair'); fail++; }
      }
      // NO-GO 6a: contentHash covers canonical meta (hash field
      // excluded) + passages + views; TS recompute matches the
      // publisher script on every real package.
      {
        const ph = require(process.argv[1] + '/package-hash.js');
        const fsH = require('fs');
        if (ph.sha256Hex(ph.encodeUtf8('')) !==
              'e3b0c44298fc1c149afbf4c8996fb924' +
              '27ae41e4649b934ca495991b7852b855' ||
            ph.sha256Hex(ph.encodeUtf8('abc')) !==
              'ba7816bf8f01cfea414140de5dae2223' +
              'b00361a396177a9cb410ff61f20015ad') {
          console.log('FAIL sha256 vectors'); fail++; }
        // Streaming in odd chunks == one shot (block boundaries).
        const big = new Uint8Array(100000);
        for (let i = 0; i < big.length; i++) big[i] = i % 251;
        const stream = new ph.Sha256();
        for (let i = 0; i < big.length; i += 63)
          stream.update(big.subarray(i, i + 63));
        if (stream.digestHex() !== ph.sha256Hex(big)) {
          console.log('FAIL sha256 streaming'); fail++; }
        if (ph.canonicalJson({b: 1, a: [1.0, 0.1, 1e21, 1e-7,
              '天', null, true]}) !==
            '{"a":[1,0.1,1e+21,1e-7,"天",null,true],"b":1}') {
          console.log('FAIL canonicalJson',
            ph.canonicalJson({b: 1, a: [1.0, 0.1, 1e21, 1e-7,
              '天', null, true]})); fail++; }
        // Re-validation NO-GO 4: lone surrogates escape as
        // \\udXXX (well-formed JSON.stringify) in value and
        // key; the framed hash equals the Python publisher's
        // for the identical meta (validate.py canonical
        // lone-surrogate check above) — Python json.dumps
        // used to emit the lone surrogate raw/CESU-8.
        const loneMeta = {slug: 'x', title: 'a\ud800b',
          '\udc00k': '\ud83d\ude00', pair: '\u{1F600}',
          ctl: '\u0001\u007f\u2028"\\'};
        if (ph.canonicalJson(loneMeta) !==
            '{"ctl":"\\u0001\u007f\u2028\\"\\\\",' +
            '"pair":"\u{1F600}","slug":"x",' +
            '"title":"a\\ud800b","\\udc00k":"\u{1F600}"}') {
          console.log('FAIL canonicalJson lone surrogate',
            ph.canonicalJson(loneMeta)); fail++; }
        if (ph.packageContentHash(loneMeta, [{
              path: 'passages.json',
              bytes: ph.encodeUtf8('{"passages":[]}')}]) !==
            '5576f1879153c16c60b998724ddfc4214302928f9148c0e951d728c3af2f44e0') {
          console.log('FAIL packageContentHash lone surrogate ' +
            'Python/TS agreement'); fail++; }
        for (const slug of ['sanguo', 'three-kingdoms', 'alice',
            'picture-book']) {
          const root = process.argv[2] + '/' + slug;
          const meta = JSON.parse(
            fsH.readFileSync(root + '/meta.json', 'utf8'));
          const idx = JSON.parse(fsH.readFileSync(
            root + '/views/index.json', 'utf8')).views;
          const files = ['passages.json', 'views/index.json',
            ...idx.map(v => 'views/' + v)].map(path => ({
              path, bytes: new Uint8Array(
                fsH.readFileSync(root + '/' + path))}));
          if (ph.packageContentHash(meta, files) !==
              meta.contentHash) {
            console.log('FAIL packageContentHash real', slug);
            fail++; }
          // The hash field's own value is excluded; any other
          // meta change (title) changes the hash.
          if (ph.packageContentHash(
                {...meta, contentHash: 'f'.repeat(64)}, files) !==
              meta.contentHash ||
              ph.packageContentHash(
                {...meta, title: meta.title + 'x'}, files) ===
              meta.contentHash) {
            console.log('FAIL packageContentHash meta scope', slug);
            fail++; }
        }
      }
      // Aligned splits: chunk-boundary fractions of zh/py stay
      // within 0.06 on real sanguo Ch.1, ruby and flat, text
      // preserved per field (was 0.18 worst pre-fix). English
      // is an abridged layer on some passages (51 chars beside
      // 187 zh), so one English word is ~0.09 of its field:
      // phrase-boundary cuts (build 19) cannot also hold a
      // 0.06 worst-case fraction there without cutting mid-word
      // — en is gated on p90 <= 0.06 and worst <= 0.09 instead.
      const pag17 = require(process.argv[1] + '/paginate.js');
      const fs17 = require('fs');
      const root17 = process.argv[2];
      let ps17 = JSON.parse(fs17.readFileSync(
        root17 + '/sanguo/passages.json')).passages.slice(0, 31);
      const views17 = ['pinyin-layer', 'english-layer'].map(
        n => JSON.parse(fs17.readFileSync(
          root17 + '/sanguo/views/' + n + '.json')));
      ps17 = rt17.mergeAugmentations(ps17, views17);
      if (ps17.filter(x => x.segments).length !== 31) {
        console.log('FAIL merge sanguo segments count'); fail++; }
      let worst17 = 0;
      const enDrifts17 = [];
      for (const flat17 of [false, true])
        for (const [w17, h17, ts17] of
            [[393, 852, 17], [393, 852, 24], [912, 669, 17]]) {
          const lay17 = pag17.readerLayout(w17, h17, '',
            {railInset: 76, headerHeight: 72, footerHeight: 24});
          const spreads17 = pag17.paginate(
            ps17.map(x => flat17
              ? {...x, segments: undefined} : {...x}),
            lay17, pag17.typeSizes(ts17),
            () => ({showPinyin: true, showEnglish: true,
              spanCount: 0, hasMargin: false}));
          const chunks17 = spreads17.flatMap(
            sp => sp.columns.flat());
          for (const orig17 of ps17) {
            const cs17 = chunks17.filter(
              c => c.id.split('#')[0] === orig17.id);
            for (const f17 of ['zh', 'py', 'en'])
              if (cs17.map(c => c[f17] || '').join('') !==
                  orig17[f17]) {
                console.log('FAIL aligned split text loss',
                  orig17.id, f17); fail++; }
            let zh17 = 0, py17 = 0, en17 = 0;
            for (const c of cs17.slice(0, -1)) {
              zh17 += c.zh?.length || 0;
              py17 += c.py?.length || 0;
              en17 += c.en?.length || 0;
              worst17 = Math.max(worst17,
                Math.abs(zh17 / orig17.zh.length -
                  py17 / orig17.py.length));
              enDrifts17.push(Math.abs(zh17 / orig17.zh.length -
                en17 / orig17.en.length));
            }
          }
        }
      enDrifts17.sort((a, b) => a - b);
      const enP90_17 = enDrifts17[Math.floor(enDrifts17.length * 0.9)];
      const enWorst17 = enDrifts17[enDrifts17.length - 1];
      if (worst17 > 0.06 || enP90_17 > 0.06 || enWorst17 > 0.09) {
        console.log('FAIL aligned split drift', worst17,
          enP90_17, enWorst17);
        fail++; }

      // Build 20: PDF import + decoupled augmentation packages.
      const pdf20 = require(process.argv[1] + '/pdf.js');
      const zlib20 = require('zlib');
      const mkPdf20 = (objects, trailerExtra) => {
        let out = '%PDF-1.7\n';
        for (const [num, body] of objects)
          out += num + ' 0 obj\n' + body + '\nendobj\n';
        out += 'trailer\n<< /Root 1 0 R /Info 8 0 R ' +
          (trailerExtra || '') + ' >>\n%%EOF';
        return Buffer.from(out, 'latin1');
      };
      const stream20 = (dict, data) =>
        '<< ' + dict + ' /Length ' + Buffer.byteLength(data) +
        ' >>\nstream\n' + data + '\nendstream';
      const page20 = contents =>
        '<< /Type /Page /Parent 2 0 R /Contents ' + contents +
        ' 0 R /Resources << /Font << /F1 7 0 R >> >> >>';
      const base20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>'],
        [3, page20(5)], [4, page20(6)],
        [5, stream20('', 'BT /F1 12 Tf 72 720 Td [(Hello) -250 (world)] TJ ' +
          '0 -28 Td (Second para-) Tj ' +
          '0 -14 Td (graph continues.) Tj ET')],
        [6, stream20('', 'BT /F1 12 Tf 72 720 Td ' +
          '(Chapter two text here.) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
          '/Encoding /WinAnsiEncoding >>'],
        [8, '<< /Title (A Shared Book) /Author (Some Author) >>'],
        [9, '<< /Type /Outlines /First 10 0 R /Count 2 >>'],
        [10, '<< /Title (Chapter One) /Parent 9 0 R ' +
          '/Dest [3 0 R /XYZ] /Next 11 0 R >>'],
        [11, '<< /Title (Chapter Two) /Parent 9 0 R ' +
          '/Dest [4 0 R /XYZ] >>'],
      ];
      const book20 = pdf20.parsePdf(
        mkPdf20(base20), 'shared.pdf', 'shared.pdf');
      const text20 = book20.passages.map(x => x.en || '').join('|');
      if (book20.meta.title !== 'A Shared Book' ||
          book20.meta.author !== 'Some Author' ||
          book20.sourceKind !== 'pdf' ||
          !book20.meta.slug.startsWith('pdf-') ||
          book20.passages[0].id !== 'pdf-p000001' ||
          !text20.includes('Hello world') ||
          !text20.includes('Second paragraph continues.') ||
          book20.meta.chapters.length !== 2 ||
          book20.meta.chapters[1].title !== 'Chapter Two') {
        console.log('FAIL pdf basic', book20.meta, text20); fail++; }
      const book20b = pdf20.parsePdf(
        mkPdf20(base20), 'elsewhere.pdf', 'elsewhere.pdf');
      if (book20b.meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf slug stability'); fail++; }
      // FlateDecode content stream.
      const flate20 = base20.map(([n, b]) => n === 5
        ? [n, '<< /Filter /FlateDecode /Length ' +
            zlib20.deflateSync(Buffer.from(
              'BT /F1 12 Tf (Flated text) Tj ET')).length +
            ' >>\nstream\n' + zlib20.deflateSync(Buffer.from(
              'BT /F1 12 Tf (Flated text) Tj ET'))
              .toString('latin1') + '\nendstream']
        : [n, b]);
      if (!pdf20.parsePdf(mkPdf20(flate20), 'f.pdf')
          .passages.some(x => (x.en || '').includes('Flated'))) {
        console.log('FAIL pdf flate'); fail++; }
      // ToUnicode CID font -> zh field.
      const cmap20 = '/CIDInit /ProcSet findresource begin ' +
        '12 dict begin begincmap 1 begincodespacerange ' +
        '<0000> <FFFF> endcodespacerange 2 beginbfchar ' +
        '<0001> <4E2D> <0002> <6587> endbfchar endcmap ' +
        'CMapName currentdict /CMap defineresource pop end end';
      const cid20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, stream20('', 'BT /F1 12 Tf <00010002> Tj ET')],
        [7, '<< /Type /Font /Subtype /Type0 /BaseFont /Fake ' +
          '/Encoding /Identity-H /ToUnicode 12 0 R >>'],
        [8, '<< /Title (CID Book) >>'],
        [12, stream20('', cmap20)],
      ];
      const cidBook20 = pdf20.parsePdf(mkPdf20(cid20), 'cid.pdf');
      if (cidBook20.passages[0].zh !== '中文') {
        console.log('FAIL pdf tounicode', cidBook20.passages);
        fail++; }
      // Object stream hiding the page dict.
      const pageDict20 = page20(5);
      const objStmData20 = zlib20.deflateSync(Buffer.from(
        '3 0 ' + pageDict20));
      const objStm20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica >>'],
        [8, '<< /Title (ObjStm Book) >>'],
        [20, '<< /Type /ObjStm /N 1 /First 4 ' +
          '/Filter /FlateDecode /Length ' + objStmData20.length +
          ' >>\nstream\n' + objStmData20.toString('latin1') +
          '\nendstream'],
      ];
      if (!pdf20.parsePdf(mkPdf20(objStm20), 'o.pdf')
          .passages.some(x =>
            (x.en || '').includes('Compressed page'))) {
        console.log('FAIL pdf objstm'); fail++; }
      const expectPdfThrow20 = (name, bytes, want) => {
        try {
          pdf20.parsePdf(bytes, 'x.pdf');
          console.log('FAIL pdf ' + name + ' accepted'); fail++;
        } catch (e) {
          if (!String(e.message).includes(want)) {
            console.log('FAIL pdf ' + name, e.message); fail++; }
        }
      };
      expectPdfThrow20('scanned', mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, stream20('', 'q 612 0 0 792 0 0 cm /Im1 Do Q')],
        [7, '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica >>'],
        [8, '<< /Title (Scan) >>'],
      ]), 'scanned/image-only');
      expectPdfThrow20('encrypted',
        mkPdf20(base20, '/Encrypt 30 0 R'), 'encrypted');
      expectPdfThrow20('not-pdf',
        Buffer.from('hello'), 'not a PDF');
      // Augmentation envelope: packet target, multi-view attach,
      // slug mismatch, fingerprint warning, atomic install,
      // pending round-trip.
      const agent20 = require(process.argv[1] + '/agent.js');
      const packet20 = agent20.buildBookPacket(book20, 1, []);
      const pkg20 = JSON.stringify({
        format: 'threadbound-augmentation', version: 1,
        target: packet20.augmentationTarget,
        views: [
          {id: 'gloss', title: 'Glosses', version: 2,
           augmentations: [{passageId: 'pdf-p000001',
             py: 'hello gloss'}]},
          {id: 'cast', title: 'Cast',
           entities: [{name: 'Hello', detail: 'a greeting'}]},
        ]});
      const parsed20 = agent20.parseAugmentationPackage(
        pkg20, book20);
      if (parsed20.views.length !== 2 || parsed20.warnings.length) {
        console.log('FAIL augmentation parse', parsed20); fail++; }
      const store20 = agent20.installAgentViews(
        agent20.EMPTY_AGENT_STORE, parsed20.views, 100,
        agent20.agentBookTotals(book20));
      if (Object.keys(store20.views).length !== 2) {
        console.log('FAIL augmentation install'); fail++; }
      try {
        agent20.parseAugmentationPackage(JSON.stringify({
          format: 'threadbound-augmentation', version: 1,
          target: {slug: 'some-other-book'},
          view: {id: 'v', title: 'V', entities: [
            {name: 'X', detail: 'y'}]}}), book20);
        console.log('FAIL augmentation slug mismatch accepted');
        fail++;
      } catch (e) {
        if (!String(e.message).includes('some-other-book')) {
          console.log('FAIL augmentation slug msg', e.message);
          fail++; }
      }
      const drift20 = agent20.parseAugmentationPackage(
        JSON.stringify({format: 'threadbound-augmentation',
          version: 1,
          target: {...packet20.augmentationTarget,
            fingerprint: 'stale', passageCount: 999},
          view: {id: 'v', title: 'V', entities: [
            {name: 'X', detail: 'y'}]}}), book20);
      if (drift20.warnings.length !== 2) {
        console.log('FAIL augmentation drift warnings', drift20);
        fail++; }
      // Bare view still attaches in-book (build 15 compat).
      if (agent20.parseAugmentationPackage(JSON.stringify(
          {id: 'bare', title: 'Bare', entities: [
            {name: 'X', detail: 'y'}]}), book20)
          .views.length !== 1) {
        console.log('FAIL augmentation bare view'); fail++; }
      // Atomic: a failing second view leaves the store untouched.
      try {
        agent20.installAgentViews(agent20.EMPTY_AGENT_STORE, [
          parsed20.views[0],
          {view: {id: 'bad', title: 'Bad', settings: [
            {id: 'textSize', label: 'Hijack', type: 'toggle'}]},
           version: 1},
        ], 100);
        console.log('FAIL augmentation atomic accepted'); fail++;
      } catch (e) { /* expected; EMPTY store is immutable */ }
      const pending20 = agent20.makePendingAugmentation(
        pkg20, 'shared.threadbound', 42);
      const guarded20 = agent20.guardPendingAugmentations(
        JSON.parse(JSON.stringify([pending20,
          {text: '{"nope":true}'}, null])));
      if (guarded20.length !== 1 ||
          guarded20[0].targetSlug !== book20.meta.slug ||
          guarded20[0].titles.length !== 2) {
        console.log('FAIL pending augmentation', guarded20);
        fail++; }
      try {
        agent20.augmentationPackageSummary(JSON.stringify(
          {id: 'bare', title: 'Bare', entities: [
            {name: 'X', detail: 'y'}]}));
        console.log('FAIL pending bare accepted'); fail++;
      } catch (e) {
        if (!String(e.message).includes('target.slug')) {
          console.log('FAIL pending bare msg', e.message); fail++; }
      }
      const shared20 = agent20.serializeAugmentationPackage(
        book20, store20.views.gloss.current.view, 2);
      if (agent20.parseAugmentationPackage(shared20, book20)
          .views[0].version !== 2) {
        console.log('FAIL augmentation share round-trip'); fail++; }
      // Share-in classification + augment deep link.
      const rt20 = require(process.argv[1] + '/reader-tools.js');
      const incoming20 = rt20.parseIncomingFileUrl(
        'file:///var/mobile/Containers/Data/Application/X/' +
        'Documents/Inbox/My%20Book.pdf');
      if (!incoming20 || incoming20.hint !== 'pdf' ||
          incoming20.name !== 'My Book.pdf' ||
          rt20.parseIncomingFileUrl('https://x/y.pdf') !== null ||
          rt20.parseIncomingFileUrl(
            'file:///Inbox/pack.threadbound').hint !==
            'augmentation') {
        console.log('FAIL incoming file classify', incoming20);
        fail++; }
      const augLink20 = rt20.parseDeepLink(
        'books://augment?url=' +
        encodeURIComponent('https://example.com/pack.threadbound'));
      if (!augLink20 || augLink20.kind !== 'augment') {
        console.log('FAIL augment deep link', augLink20); fail++; }
      // OPDS PDF acquisition; EPUB preferred when both offered.
      const opds20 = require(process.argv[1] + '/opds.js');
      const feed20 = opds20.parseOpdsAtom(
        '<feed><title>T</title>' +
        '<entry><title>Pdf Only</title><id>1</id>' +
        '<link rel="http://opds-spec.org/acquisition" ' +
        'type="application/pdf" href="/a.pdf"/></entry>' +
        '<entry><title>Both</title><id>2</id>' +
        '<link rel="http://opds-spec.org/acquisition" ' +
        'type="application/pdf" href="/b.pdf"/>' +
        '<link rel="http://opds-spec.org/acquisition" ' +
        'type="application/epub+zip" href="/b.epub"/></entry>' +
        '</feed>', 'https://example.com/feed.xml');
      if (feed20.entries.length !== 2 ||
          !feed20.entries[0].pdfUrl ||
          !feed20.entries[1].epubUrl || feed20.entries[1].pdfUrl) {
        console.log('FAIL opds pdf', feed20.entries); fail++; }

      // ---- Build-20 validator NO-GO round fixtures ----
      // 1. Slug is content-addressed: a renamed file (title
      // from the filename) and a retitled metadata copy keep
      // the same slug.
      const noInfo20 = base20.filter(([n]) => n !== 8);
      const renamedA20 = pdf20.parsePdf(mkPdf20(noInfo20),
        'First Name.pdf', 'First Name.pdf');
      const renamedB20 = pdf20.parsePdf(mkPdf20(noInfo20),
        'Renamed Copy.pdf', 'Renamed Copy.pdf');
      const retitled20 = pdf20.parsePdf(mkPdf20(base20.map(
        ([n, b]) => n === 8
          ? [n, '<< /Title (A Different Title) >>'] : [n, b])),
        'x.pdf', 'x.pdf');
      if (renamedA20.meta.title === renamedB20.meta.title ||
          renamedA20.meta.slug !== renamedB20.meta.slug ||
          retitled20.meta.slug !== book20.meta.slug ||
          !/^pdf-[a-z0-9]+$/.test(book20.meta.slug)) {
        console.log('FAIL pdf slug content-addressed',
          renamedA20.meta.slug, renamedB20.meta.slug,
          retitled20.meta.slug, book20.meta.slug); fail++; }
      // 2. Incremental updates: last trailer Root/Info win,
      // omitted keys inherit; ObjStm/direct revision order.
      const revision20 = (trailer) =>
        '\n30 0 obj\n<< /Type /Catalog /Pages 32 0 R >>\nendobj\n' +
        '32 0 obj\n<< /Type /Pages /Kids [4 0 R] /Count 1 >>\n' +
        'endobj\n31 0 obj\n<< /Title (Revised Title) ' +
        '/Author (New Author) >>\nendobj\ntrailer\n<< ' +
        trailer + ' >>\n%%EOF';
      const incr20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20(base20),
        Buffer.from(revision20('/Root 30 0 R /Info 31 0 R'),
          'latin1')]), 'i.pdf', 'i.pdf');
      const incrText20 = incr20.passages
        .map(x => x.en || '').join('|');
      if (incr20.meta.title !== 'Revised Title' ||
          incr20.meta.author !== 'New Author' ||
          !incrText20.includes('Chapter two') ||
          incrText20.includes('Hello world')) {
        console.log('FAIL pdf incremental trailer',
          incr20.meta, incrText20); fail++; }
      const incrInherit20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20(base20),
        Buffer.from(revision20('/Root 30 0 R'), 'latin1')]),
        'i2.pdf', 'i2.pdf');
      if (incrInherit20.meta.title !== 'A Shared Book' ||
          !incrInherit20.passages.some(x =>
            (x.en || '').includes('Chapter two'))) {
        console.log('FAIL pdf incremental inherit Info',
          incrInherit20.meta); fail++; }
      const objStmOf20 = (pageDict) => {
        const data = zlib20.deflateSync(
          Buffer.from('3 0 ' + pageDict));
        return [20, '<< /Type /ObjStm /N 1 /First 4 ' +
          '/Filter /FlateDecode /Length ' + data.length +
          ' >>\nstream\n' + data.toString('latin1') +
          '\nendstream'];
      };
      const orderBase20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [5, stream20('', 'BT /F1 12 Tf (Old direct text.) Tj ET')],
        [6, stream20('', 'BT /F1 12 Tf (New compressed text.) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
        [8, '<< /Title (Order Book) >>'],
      ];
      const laterObjStm20 = pdf20.parsePdf(mkPdf20([
        ...orderBase20, [3, page20(5)], objStmOf20(page20(6))]),
        'o1.pdf');
      const laterDirect20 = pdf20.parsePdf(mkPdf20([
        ...orderBase20, objStmOf20(page20(6)), [3, page20(5)]]),
        'o2.pdf');
      if (!laterObjStm20.passages.some(x =>
            (x.en || '').includes('New compressed')) ||
          !laterDirect20.passages.some(x =>
            (x.en || '').includes('Old direct'))) {
        console.log('FAIL pdf objstm revision order',
          laterObjStm20.passages, laterDirect20.passages);
        fail++; }
      // 3. Outline destinations: /A GoTo inline + indirect,
      // named dests (name tree + /Dests dict), indirect
      // dest array + dict.
      const outlineObjs20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R ' +
          '/Names << /Dests 40 0 R >> ' +
          '/Dests << /DictDest [25 0 R /XYZ] >> >>'],
        [2, '<< /Type /Pages /Kids [21 0 R 22 0 R 23 0 R ' +
          '24 0 R 25 0 R 26 0 R] /Count 6 >>'],
        [7, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
        [8, '<< /Title (Outline Book) >>'],
        [9, '<< /Type /Outlines /First 10 0 R /Count 6 >>'],
        [10, '<< /Title (Ch A) /Parent 9 0 R ' +
          '/A << /S /GoTo /D [21 0 R /XYZ] >> /Next 11 0 R >>'],
        [11, '<< /Title (Ch B) /Parent 9 0 R /A 60 0 R ' +
          '/Next 12 0 R >>'],
        [12, '<< /Title (Ch C) /Parent 9 0 R ' +
          '/Dest (named-c) /Next 13 0 R >>'],
        [13, '<< /Title (Ch D) /Parent 9 0 R /Dest 61 0 R ' +
          '/Next 14 0 R >>'],
        [14, '<< /Title (Ch E) /Parent 9 0 R ' +
          '/Dest /DictDest /Next 15 0 R >>'],
        [15, '<< /Title (Ch F) /Parent 9 0 R /Dest 62 0 R >>'],
        [40, '<< /Kids [41 0 R] >>'],
        [41, '<< /Names [(named-b) [22 0 R /XYZ] ' +
          '(named-c) << /D [23 0 R /XYZ] >>] >>'],
        [60, '<< /S /GoTo /D (named-b) >>'],
        [61, '[24 0 R /XYZ]'],
        [62, '<< /D [26 0 R /XYZ] >>'],
      ];
      for (let i = 1; i <= 6; i++) {
        outlineObjs20.push([20 + i, page20(50 + i)]);
        outlineObjs20.push([50 + i, stream20('',
          'BT /F1 12 Tf (Page ' + i + ' body text.) Tj ET')]);
      }
      const outlineBook20 = pdf20.parsePdf(
        mkPdf20(outlineObjs20), 'ol.pdf');
      const chapterTitles20 = outlineBook20.meta.chapters
        .map(c => c.title).join(',');
      if (chapterTitles20 !== 'Ch A,Ch B,Ch C,Ch D,Ch E,Ch F') {
        console.log('FAIL pdf outline dests', chapterTitles20);
        fail++; }
      // 4. Mojibake: unresolved font, control bytes, symbol
      // + differences, DecodeParms array, dropped-page note.
      const helv20 = '<< /Type /Font /Subtype /Type1 ' +
        '/BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
      const onePage20 = (content, font, extra) => mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, stream20('', content)],
        [7, font],
        [8, '<< /Title (Mojibake Book) >>'],
        ...(extra || []),
      ]);
      const unresolved20 = pdf20.parsePdf(onePage20(
        'BT /F9 12 Tf (Zqxjkvb) Tj /F1 12 Tf ' +
        '(Resolved readable text here.) Tj ET', helv20), 'u.pdf');
      const unresolvedText20 = unresolved20.passages
        .map(x => x.en || '').join('|');
      if (!unresolvedText20.includes('Resolved readable') ||
          unresolvedText20.includes('Zqxjkvb') ||
          !unresolved20.meta.note.includes('glyphs')) {
        console.log('FAIL pdf unresolved font',
          unresolvedText20, unresolved20.meta.note); fail++; }
      expectPdfThrow20('unresolved-only', onePage20(
        'BT /F9 12 Tf (Entirely unresolved font text) Tj ET',
        helv20), 'mojibake');
      const control20 = pdf20.parsePdf(onePage20(
        'BT /F1 12 Tf (Good\\001\\002 text continues here.) ' +
        'Tj ET', helv20), 'c.pdf');
      const controlText20 = control20.passages
        .map(x => x.en || '').join('|');
      if (!controlText20.includes('Good') ||
          /[\u0000-\u001f]/.test(controlText20) ||
          !control20.meta.note.includes('glyphs')) {
        console.log('FAIL pdf control bytes',
          JSON.stringify(controlText20),
          control20.meta.note); fail++; }
      expectPdfThrow20('mostly-control', onePage20(
        'BT /F1 12 Tf (A\\001\\002\\003\\004\\005\\006\\007' +
        '\\010\\011) Tj ET', helv20), 'mojibake');
      const symbolDiff20 = pdf20.parsePdf(onePage20(
        'BT /F1 12 Tf (abc) Tj ET',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol ' +
        '/Encoding << /Type /Encoding ' +
        '/Differences [97 /alpha /beta /gamma] >> >>'), 's.pdf');
      if (!symbolDiff20.passages.some(x =>
            (x.en || '').includes('αβγ'))) {
        console.log('FAIL pdf symbol differences',
          symbolDiff20.passages); fail++; }
      const symbolBare20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, '<< /Type /Page /Parent 2 0 R /Contents 5 0 R ' +
          '/Resources << /Font << /F1 7 0 R /F2 12 0 R >> >> >>'],
        [5, stream20('', 'BT /F1 12 Tf (abc) Tj ' +
          '/F2 12 Tf (Readable symbol test text.) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>'],
        [12, helv20],
        [8, '<< /Title (Symbol Book) >>'],
      ]), 's2.pdf');
      const symbolBareText20 = symbolBare20.passages
        .map(x => x.en || '').join('|');
      if (!symbolBareText20.includes('Readable symbol') ||
          symbolBareText20.includes('abc') ||
          !symbolBare20.meta.note.includes('glyphs')) {
        console.log('FAIL pdf symbol bare', symbolBareText20,
          symbolBare20.meta.note); fail++; }
      const unknownDiff20 = pdf20.parsePdf(onePage20(
        'BT /F1 12 Tf (abc readable words here) Tj ET',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
        '/Encoding << /Type /Encoding /Differences ' +
        '[97 /nosuchglyph /beta] >> >>'), 'd.pdf');
      if (!unknownDiff20.passages.some(x =>
            (x.en || '').includes('β')) ||
          !unknownDiff20.meta.note.includes('glyphs')) {
        console.log('FAIL pdf unknown difference',
          unknownDiff20.passages, unknownDiff20.meta.note);
        fail++; }
      // Indirect name objects: /Encoding, /BaseEncoding,
      // /Subtype, and /BaseFont may each be a reference to
      // a bare name object (/Encoding 9 0 R, 9 holding
      // /MacRomanEncoding). Unresolved, a MacRoman/Symbol
      // encoding read as WinAnsi, a /Type0 subtype as a
      // simple font, and a /Symbol BaseFont as Latin —
      // mojibake stored as text. F1 shows abc + byte 0x80;
      // F2 stays readable so the book imports and the
      // glyph note counts F1's undecodable glyphs.
      const indirectName20 = (font, extra) => pdf20.parsePdf(
        mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [3, '<< /Type /Page /Parent 2 0 R /Contents 5 0 R ' +
            '/Resources << /Font << /F1 7 0 R /F2 12 0 R >> >> >>'],
          [5, stream20('', 'BT /F1 12 Tf (abc\\200) Tj ' +
            '/F2 12 Tf (Readable text here.) Tj ET')],
          [7, font],
          [12, helv20],
          [8, '<< /Title (Indirect Names) >>'],
          ...(extra || []),
        ]), 'in.pdf');
      const indirectText20 = book =>
        book.passages.map(x => x.en || '').join('|');
      const helvEnc20 = enc =>
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
        '/Encoding ' + enc + ' >>';
      // /Encoding -> /MacRomanEncoding name object: ASCII
      // decodes, the high byte is undecodable (not the
      // WinAnsi euro). /Encoding -> /WinAnsiEncoding name
      // object: the euro decodes. /BaseEncoding -> name
      // object, inline and inside an indirect Encoding
      // dict: the same MacRoman result.
      if (indirectText20(indirectName20(helvEnc20('9 0 R'),
            [[9, '/MacRomanEncoding']])) !==
            'abcReadable text here.' ||
          indirectText20(indirectName20(helvEnc20('9 0 R'),
            [[9, '/WinAnsiEncoding']])) !==
            'abc€Readable text here.' ||
          indirectText20(indirectName20(
            helvEnc20('<< /BaseEncoding 9 0 R >>'),
            [[9, '/MacRomanEncoding']])) !==
            'abcReadable text here.' ||
          indirectText20(indirectName20(helvEnc20('9 0 R'),
            [[9, '<< /BaseEncoding 10 0 R >>'],
             [10, '/MacRomanEncoding']])) !==
            'abcReadable text here.') {
        console.log('FAIL pdf indirect encoding names');
        fail++; }
      // /Subtype -> /Type0 and /BaseFont -> /Symbol name
      // objects (the latter subset-prefixed, between gaps
      // and comments): F1's glyphs are undecodable and
      // counted in the note, never Latin text. A string
      // body or a reference cycle spelling /Symbol is not
      // a name object and leaves the font plain Helvetica.
      const indirectSubtype20 = indirectName20(
        '<< /Type /Font /Subtype 9 0 R /BaseFont /Fake ' +
        '/Encoding /Identity-H >>', [[9, '/Type0']]);
      const indirectBaseFont20 = indirectName20(
        '<< /Type /Font /Subtype /Type1 /BaseFont 9 0 R >>',
        [[9, '%c\n /ABCDEF+Symbol %tail\n']]);
      if (indirectText20(indirectSubtype20) !==
            'Readable text here.' ||
          !indirectSubtype20.meta.note.includes('glyphs') ||
          indirectText20(indirectBaseFont20) !==
            'Readable text here.' ||
          !indirectBaseFont20.meta.note.includes('glyphs') ||
          !indirectText20(indirectName20(
            '<< /Type /Font /Subtype /Type1 /BaseFont 9 0 R >>',
            [[9, '(/Symbol)']])).includes('abc') ||
          !indirectText20(indirectName20(
            '<< /Type /Font /Subtype /Type1 /BaseFont 9 0 R >>',
            [[9, '10 0 R'], [10, '9 0 R']])).includes('abc')) {
        console.log('FAIL pdf indirect subtype/basefont names',
          indirectSubtype20.passages,
          indirectBaseFont20.passages); fail++; }
      // Indirect names beyond font dicts: /Differences
      // glyph names, stream /Type (/ObjStm, /XRef), and
      // outline action /S. A Differences reference
      // occupies its code (code advances past it whether
      // it resolves or not); skipping it shifted every
      // later glyph name onto the wrong byte.
      const diffIndirect20 = pdf20.parsePdf(onePage20(
        'BT /F1 12 Tf (abc xyz) Tj ET',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
        '/Encoding << /Differences [97 9 0 R /beta 10 0 R] ' +
        '>> >>',
        [[9, '/alpha'], [10, '11 0 R'], [11, '/gamma']]),
        'dg.pdf');
      const diffDangling20 = pdf20.parsePdf(onePage20(
        'BT /F1 12 Tf (abcd xyz) Tj ET',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica ' +
        '/Encoding << /Differences ' +
        '[97 99 0 R /beta 12 0 R /delta] >> >>',
        [[12, '(/gamma)']]), 'dd.pdf');
      if (!diffIndirect20.passages.some(x =>
            (x.en || '').includes('αβγ')) ||
          !diffDangling20.passages.some(x =>
            (x.en || '').includes('βδ')) ||
          !diffDangling20.meta.note.includes('glyphs')) {
        console.log('FAIL pdf indirect differences glyphs',
          diffIndirect20.passages, diffDangling20.passages);
        fail++; }
      // /Type naming /ObjStm through a name-object chain
      // written after the container: the compressed page
      // dict must still expand.
      const objStmIndirect20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
        [7, helv20],
        [8, '<< /Title (ObjStm Indirect) >>'],
        [20, '<< /Type 21 0 R /N 1 /First 4 ' +
          '/Filter /FlateDecode /Length ' + objStmData20.length +
          ' >>\nstream\n' + objStmData20.toString('latin1') +
          '\nendstream'],
        [21, '22 0 R'], [22, '/ObjStm'],
      ]), 'oi.pdf');
      if (!objStmIndirect20.passages.some(x =>
            (x.en || '').includes('Compressed page'))) {
        console.log('FAIL pdf objstm indirect type',
          objStmIndirect20.passages); fail++; }
      // /Type naming /XRef indirectly: the xref stream
      // dict is the only trailer (no classic trailer), so
      // /Root + /Info — and /Encrypt — ride on resolving
      // it. A string body spelling /XRef mints no trailer.
      const xrefPdf20 = (typeObj, trailerExtra) => Buffer.from(
        '%PDF-1.7\n' +
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\n' +
        'endobj\n3 0 obj\n' + page20(5) + '\nendobj\n' +
        '5 0 obj\n' + stream20('',
          'BT /F1 12 Tf (Xref trailer text) Tj ET') +
        '\nendobj\n7 0 obj\n' + helv20 + '\nendobj\n' +
        '8 0 obj\n<< /Title (Xref Title) >>\nendobj\n' +
        '30 0 obj\n<< /Type 31 0 R /Root 1 0 R /Info 8 0 R ' +
        (trailerExtra || '') + ' /Length 4 >>\nstream\njunk\n' +
        'endstream\nendobj\n31 0 obj\n' + typeObj + '\nendobj\n' +
        '32 0 obj\n/XRef\nendobj\n%%EOF', 'latin1');
      const xrefIndirect20 = pdf20.parsePdf(
        xrefPdf20('32 0 R'), 'x.pdf');
      const xrefFake20 = pdf20.parsePdf(
        xrefPdf20('(/XRef)', '/Encrypt 9 0 R'), 'xf.pdf');
      if (xrefIndirect20.meta.title !== 'Xref Title' ||
          !xrefIndirect20.passages.some(x =>
            (x.en || '').includes('Xref trailer')) ||
          xrefFake20.meta.title === 'Xref Title') {
        console.log('FAIL pdf xref indirect type',
          xrefIndirect20.meta, xrefFake20.meta); fail++; }
      expectPdfThrow20('xref indirect encrypt',
        xrefPdf20('/XRef', '/Encrypt 9 0 R'), 'encrypted');
      // Outline action /S indirect: /GoTo chapters, an
      // indirect /GoToR (or a string spelling /GoTo)
      // skips instead of reading as an internal chapter.
      const outlineS20 = (action, extra) => pdf20.parsePdf(
        mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>'],
          [3, page20(5)], [4, page20(6)],
          [5, stream20('', 'BT /F1 12 Tf (First page text) Tj ET')],
          [6, stream20('',
            'BT /F1 12 Tf (Second page text) Tj ET')],
          [7, helv20],
          [8, '<< /Title (Outline S) >>'],
          [9, '<< /Type /Outlines /First 10 0 R /Count 1 >>'],
          [10, '<< /Title (Chapter Two) /Parent 9 0 R /A ' +
            action + ' >>'],
          ...(extra || []),
        ]), 'os.pdf').meta.chapters.map(c => c.title).join(',');
      const gotoAction20 = '<< /S 20 0 R /D [4 0 R /XYZ] >>';
      if (outlineS20(gotoAction20, [[20, '/GoTo']]) !==
            'Outline S,Chapter Two' ||
          outlineS20(gotoAction20, [[20, '/GoToR']]) !==
            'Outline S' ||
          outlineS20(gotoAction20, [[20, '(/GoTo)']]) !==
            'Outline S' ||
          outlineS20('22 0 R',
            [[22, '23 0 R'],
             [23, '<< /S 20 0 R /D [4 0 R /XYZ] >>'],
             [20, '21 0 R'], [21, '/GoTo']]) !==
            'Outline S,Chapter Two') {
        console.log('FAIL pdf outline indirect S'); fail++; }
      const a85encode20 = (buf) => {
        let out = '';
        for (let i = 0; i < buf.length; i += 4) {
          const chunk = buf.subarray(i, i + 4);
          const padded = Buffer.concat(
            [chunk, Buffer.alloc(4 - chunk.length)]);
          let v = padded.readUInt32BE(0);
          const chars = [];
          for (let k = 0; k < 5; k++) {
            chars.unshift(String.fromCharCode(33 + (v % 85)));
            v = Math.floor(v / 85);
          }
          out += chars.join('').slice(0, chunk.length + 1);
        }
        return out;
      };
      const parmsContent20 =
        'BT /F1 12 Tf (Parmed predictor text.) Tj ET';
      const parmsPadded20 = parmsContent20 +
        ' '.repeat((16 - parmsContent20.length % 16) % 16);
      const parmsRows20 = [];
      for (let i = 0; i < parmsPadded20.length; i += 16)
        parmsRows20.push(Buffer.concat([Buffer.from([0]),
          Buffer.from(parmsPadded20.slice(i, i + 16))]));
      const parmsData20 = a85encode20(zlib20.deflateSync(
        Buffer.concat(parmsRows20)));
      const parmsBook20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, '<< /Filter [/ASCII85Decode /FlateDecode] ' +
          '/DecodeParms [null << /Predictor 12 /Columns 16 >>] ' +
          '/Length ' + parmsData20.length + ' >>\nstream\n' +
          parmsData20 + '\nendstream'],
        [7, helv20],
        [8, '<< /Title (Parms Book) >>'],
      ]), 'p.pdf');
      if (!parmsBook20.passages.some(x =>
            (x.en || '').includes('Parmed predictor'))) {
        console.log('FAIL pdf decodeparms array',
          parmsBook20.passages); fail++; }
      // Filter chains through indirect references: the
      // /Filter value, its array entries, /DecodeParms,
      // and its entries may each be a reference or a
      // reference chain to the name/array/dict. A null
      // filter slot keeps DecodeParms alignment; an
      // unresolved entry is a named unsupported filter,
      // never a dropped slot shifting later parms.
      const filterChainBytes20 = (dict, extra, data) =>
        mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [3, page20(5)],
          [5, '<< ' + dict + ' /Length ' +
            (data || parmsData20).length + ' >>\nstream\n' +
            (data || parmsData20) + '\nendstream'],
          [7, helv20],
          [8, '<< /Title (Filter Chain) >>'],
          ...(extra || []),
        ]);
      const filterChainText20 = (dict, extra, data) =>
        pdf20.parsePdf(filterChainBytes20(dict, extra, data),
          'fc.pdf').passages.map(x => x.en || '').join('|');
      const flateOnly20 = zlib20.deflateSync(Buffer.from(
        'BT /F1 12 Tf (Parmed predictor text.) Tj ET'))
        .toString('latin1');
      if (!filterChainText20(
            '/Filter [9 0 R 10 0 R] /DecodeParms 11 0 R',
            [[9, '/ASCII85Decode'], [10, '12 0 R'],
             [12, '/FlateDecode'], [11, '13 0 R'],
             [13, '[null 14 0 R]'],
             [14, '<< /Predictor 12 /Columns 16 >>']])
            .includes('Parmed predictor') ||
          !filterChainText20(
            '/Filter 9 0 R /DecodeParms ' +
            '[null << /Predictor 12 /Columns 16 >>]',
            [[9, '10 0 R'],
             [10, '[/ASCII85Decode /FlateDecode]']])
            .includes('Parmed predictor') ||
          !filterChainText20(
            '/Filter [/ASCII85Decode null /FlateDecode] ' +
            '/DecodeParms [null null ' +
            '<< /Predictor 12 /Columns 16 >>]')
            .includes('Parmed predictor') ||
          !filterChainText20('/Filter 9 0 R',
            [[9, '10 0 R'], [10, '/FlateDecode']], flateOnly20)
            .includes('Parmed predictor')) {
        console.log('FAIL pdf filter chain indirect'); fail++; }
      expectPdfThrow20('filter unresolved entry',
        filterChainBytes20('/Filter [9 0 R]'),
        'unsupported stream filter');
      // Later-ObjStm fixpoint + cache poisoning: a
      // container's /Type name, /Filter chain, /DecodeParms
      // chain, and /N + /First integers may be compressed
      // inside a LATER object stream (or revised by one).
      // A single file-order pass skipped the earlier
      // container forever, and the chain predecessors it
      // resolved on the way cached a premature undefined
      // that poisoned post-expansion lookups (font
      // /BaseFont, content /Filter) even after the
      // terminal object expanded.
      const objStmEntries20 = (num, entries, type, filter) => {
        let head = '', body = '';
        for (const [n, b] of entries) {
          head += n + ' ' + body.length + ' ';
          body += b + ' ';
        }
        const data = zlib20.deflateSync(Buffer.from(head + body));
        return [num, '<< /Type ' + (type || '/ObjStm') +
          ' /N ' + entries.length + ' /First ' + head.length +
          ' /Filter ' + (filter || '/FlateDecode') +
          ' /Length ' + data.length + ' >>\nstream\n' +
          data.toString('latin1') + '\nendstream'];
      };
      const fixpointText20 = objs => pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
        [7, helv20],
        [8, '<< /Title (Fixpoint Book) >>'],
        ...objs,
      ]), 'fx.pdf').passages.map(x => x.en || '').join('|');
      const earlyPageStm20 = (type, filter) =>
        objStmEntries20(20, [[3, page20(5)]], type, filter);
      if (!fixpointText20([
            earlyPageStm20('21 0 R'),
            objStmEntries20(30, [[21, '/ObjStm']]),
          ]).includes('Compressed page') ||
          !fixpointText20([
            [21, '22 0 R'], earlyPageStm20('21 0 R'),
            objStmEntries20(30, [[22, '/ObjStm']]),
          ]).includes('Compressed page') ||
          !fixpointText20([
            [21, '/Foo'], earlyPageStm20('21 0 R'),
            objStmEntries20(30, [[21, '/ObjStm']]),
          ]).includes('Compressed page') ||
          !fixpointText20([
            [21, '22 0 R'],
            earlyPageStm20('/ObjStm', '21 0 R'),
            objStmEntries20(30, [[22, '/FlateDecode']]),
          ]).includes('Compressed page') ||
          !fixpointText20([
            [21, '22 0 R'],
            earlyPageStm20('/ObjStm', '21 0 R'),
            objStmEntries20(30, [[22, '[/FlateDecode]']]),
          ]).includes('Compressed page')) {
        console.log('FAIL pdf later objstm fixpoint');
        fail++; }
      // Deep dependency chain: each container's /Type
      // name sits in the next container, twelve deep;
      // the page dict in the first must still expand.
      {
        const objs20 = [earlyPageStm20('200 0 R')];
        for (let i = 0; i < 12; i++)
          objs20.push(objStmEntries20(101 + i,
            [[200 + i, '/ObjStm']],
            i === 11 ? '/ObjStm' : (201 + i) + ' 0 R'));
        if (!fixpointText20(objs20)
            .includes('Compressed page')) {
          console.log('FAIL pdf objstm fixpoint chain');
          fail++; }
      }
      // Cache poisoning past expansion: a junk container
      // resolving /Type 21 0 R (21 -> 22, 22 still
      // compressed) must not leave 21 cached undefined
      // for the font's /BaseFont 21 0 R once 22 expands
      // to /Symbol; likewise a junk /Filter 21 0 R must
      // not poison the content stream's /Filter 21 0 R
      // once 22 expands to [/FlateDecode].
      const namePoison20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, '<< /Type /Page /Parent 2 0 R /Contents 5 0 R ' +
          '/Resources << /Font << /F1 7 0 R /F2 12 0 R >> >> >>'],
        [5, stream20('', 'BT /F1 12 Tf (abc) Tj ' +
          '/F2 12 Tf (Readable text here.) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont 21 0 R >>'],
        [12, helv20],
        [8, '<< /Title (Name Poison) >>'],
        [21, '22 0 R'],
        objStmEntries20(20, [[40, '<< /X 1 >>']], '21 0 R'),
        objStmEntries20(30, [[22, '/Symbol']]),
      ]), 'np.pdf');
      const derefPoison20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, '<< /Filter 21 0 R /Length ' + flateOnly20.length +
          ' >>\nstream\n' + flateOnly20 + '\nendstream'],
        [7, helv20],
        [8, '<< /Title (Deref Poison) >>'],
        [21, '22 0 R'],
        objStmEntries20(20, [[40, '<< /X 1 >>']],
          '/ObjStm', '21 0 R'),
        objStmEntries20(30, [[22, '[/FlateDecode]']]),
      ]), 'dp.pdf');
      if (!indirectText20(namePoison20)
            .includes('Readable text here.') ||
          indirectText20(namePoison20).includes('abc') ||
          !namePoison20.meta.note.includes('glyphs') ||
          !indirectText20(derefPoison20)
            .includes('Parmed predictor')) {
        console.log('FAIL pdf name/deref cache poisoning',
          namePoison20.passages, derefPoison20.passages);
        fail++; }
      // ObjStm /N + /First as indirect integers: direct
      // objects, a reference chain, and integers
      // compressed in a later container. A direct-only
      // read took them as 0 and skipped the container.
      const nFirstStm20 = [20,
        '<< /Type /ObjStm /N 21 0 R /First 22 0 R ' +
        '/Filter /FlateDecode /Length ' +
        objStmData20.length + ' >>\nstream\n' +
        objStmData20.toString('latin1') + '\nendstream'];
      if (!fixpointText20([
            nFirstStm20, [21, '23 0 R'], [23, '1'],
            [22, '4'],
          ]).includes('Compressed page') ||
          !fixpointText20([
            nFirstStm20,
            objStmEntries20(30, [[21, '1'], [22, '4']]),
          ]).includes('Compressed page')) {
        console.log('FAIL pdf objstm N/First indirect ints');
        fail++; }
      // /DecodeParms integers indirect: Predictor /
      // Columns / Colors / BitsPerComponent as integer
      // objects (Columns through a chain), over PNG-Sub
      // rows that garble if Predictor defaults to none
      // or Columns to 1; and an ObjStm whose DecodeParms
      // dict chain lands in a later container (the first
      // decode garbles the head, the retry must
      // re-decode, not serve the garbled bytes cached).
      const predictorRows20 = (text, cols) => {
        const padded = text +
          ' '.repeat((cols - text.length % cols) % cols);
        const rows = [];
        for (let i = 0; i < padded.length; i += cols) {
          const row = Buffer.from(padded.slice(i, i + cols));
          const enc = Buffer.alloc(cols + 1);
          enc[0] = 1; // PNG Sub
          for (let k = 0; k < cols; k++)
            enc[k + 1] = (row[k] - (k ? row[k - 1] : 0)) & 0xff;
          rows.push(enc);
        }
        return Buffer.concat(rows);
      };
      const parmsIntData20 = zlib20.deflateSync(
        predictorRows20(parmsContent20, 16)).toString('latin1');
      const parmsIntBook20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, '<< /Filter /FlateDecode /DecodeParms ' +
          '<< /Predictor 21 0 R /Columns 22 0 R ' +
          '/Colors 23 0 R /BitsPerComponent 24 0 R >> ' +
          '/Length ' + parmsIntData20.length +
          ' >>\nstream\n' + parmsIntData20 + '\nendstream'],
        [7, helv20],
        [8, '<< /Title (Parms Ints) >>'],
        [21, '12'], [22, '25 0 R'], [25, '16'],
        [23, '1'], [24, '8'],
      ]), 'pi.pdf');
      const objStmParmsData20 = zlib20.deflateSync(
        predictorRows20('3 0 ' + page20(5), 16))
        .toString('latin1');
      if (!parmsIntBook20.passages.some(x =>
            (x.en || '').includes('Parmed predictor')) ||
          !fixpointText20([
            [21, '22 0 R'],
            [20, '<< /Type /ObjStm /N 1 /First 4 ' +
              '/Filter /FlateDecode /DecodeParms 21 0 R ' +
              '/Length ' + objStmParmsData20.length +
              ' >>\nstream\n' + objStmParmsData20 +
              '\nendstream'],
            objStmEntries20(30,
              [[22, '<< /Predictor 12 /Columns 16 >>']]),
          ]).includes('Compressed page')) {
        console.log('FAIL pdf decodeparms indirect ints',
          parmsIntBook20.passages);
        fail++; }
      // Stale-success revision (validator NO-GO build
      // 20): a container that expanded PARTIALLY on a
      // stale dependency value must re-expand when a
      // later ObjStm revises it — /N 1 -> 2 (font was
      // lost), /First pointing into the body -> head
      // length (page was lost) — and a dependency
      // revised AWAY (/Type -> /Foo, /Filter ->
      // /ASCII85Decode, /First -> into the body) must
      // remove its contributions, falling back to any
      // earlier direct revision. Controls carry the
      // correct value from the start.
      const staleText20 = objs => {
        try {
          return pdf20.parsePdf(mkPdf20([
            [1, '<< /Type /Catalog /Pages 2 0 R >>'],
            [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
            [5, stream20('',
              'BT /F1 12 Tf (Compressed page) Tj ET')],
            [8, '<< /Title (Stale Success) >>'],
            ...objs,
          ]), 'ss.pdf').passages.map(x => x.en || '').join('|');
        } catch (e) { return 'THROW: ' + e.message; }
      };
      const staleStm20 = (num, fields, entries) => {
        let head = '', body = '';
        for (const [n, b] of entries ||
            [[3, page20(5)], [7, helv20]]) {
          head += n + ' ' + body.length + ' ';
          body += b + ' ';
        }
        const data = zlib20.deflateSync(
          Buffer.from(head + body));
        return [num, '<< ' + fields(head.length) +
          ' /Length ' + data.length + ' >>\nstream\n' +
          data.toString('latin1') + '\nendstream'];
      };
      const nStale20 = staleStm20(20, first =>
        '/Type /ObjStm /N 21 0 R /First ' + first +
        ' /Filter /FlateDecode');
      const firstStale20 = staleStm20(20, () =>
        '/Type /ObjStm /N 2 /First 22 0 R ' +
        '/Filter /FlateDecode');
      const headLen20 = (() => {
        let head = '', body = '';
        for (const [n, b] of [[3, page20(5)], [7, helv20]]) {
          head += n + ' ' + body.length + ' ';
          body += b + ' ';
        }
        return head.length;
      })();
      const typeStale20 = staleStm20(20, first =>
        '/Type 21 0 R /N 2 /First ' + first +
        ' /Filter /FlateDecode');
      const filterStale20 = staleStm20(20, first =>
        '/Type /ObjStm /N 2 /First ' + first +
        ' /Filter 21 0 R');
      if (!staleText20([[21, '1'], nStale20,
            objStmEntries20(30, [[21, '2']])])
            .includes('Compressed page') ||
          !staleText20([[21, '2'], nStale20])
            .includes('Compressed page') ||
          !staleText20([[22, String(headLen20 + 30)],
            firstStale20,
            objStmEntries20(30, [[22, String(headLen20)]])])
            .includes('Compressed page') ||
          !staleText20([[22, String(headLen20)], firstStale20])
            .includes('Compressed page') ||
          staleText20([[22, String(headLen20)], firstStale20,
            objStmEntries20(30,
              [[22, String(headLen20 + 30)]])])
            .includes('Compressed page') ||
          staleText20([[21, '/ObjStm'], typeStale20,
            objStmEntries20(30, [[21, '/Foo']])])
            .includes('Compressed page') ||
          staleText20([[21, '/FlateDecode'], filterStale20,
            objStmEntries20(30, [[21, '/ASCII85Decode']])])
            .includes('Compressed page') ||
          staleText20([[21, '/ObjStm'], typeStale20,
            objStmEntries20(30, [[21, '<< /X 1 >>']])])
            .includes('Compressed page')) {
        console.log('FAIL pdf stale-success revision');
        fail++; }
      // Removal falls back to the earlier direct
      // revision, not to a hole: direct page text
      // returns when the overriding container's /Type
      // revises away.
      const fallback20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)], [7, helv20],
        [5, stream20('', 'BT /F1 12 Tf (Direct page) Tj ET')],
        [6, stream20('',
          'BT /F1 12 Tf (Compressed page) Tj ET')],
        [8, '<< /Title (Fallback) >>'],
        [21, '/ObjStm'],
        staleStm20(20, first =>
          '/Type 21 0 R /N 2 /First ' + first +
          ' /Filter /FlateDecode',
          [[3, page20(6)], [7, helv20]]),
        objStmEntries20(30, [[21, '/Foo']]),
      ]), 'fb.pdf');
      if (!fallback20.passages.some(x =>
            (x.en || '').includes('Direct page')) ||
          fallback20.passages.some(x =>
            (x.en || '').includes('Compressed page'))) {
        console.log('FAIL pdf contribution fallback',
          fallback20.passages);
        fail++; }
      // Junk-retry budget starvation (validator NO-GO
      // build 20): retry work must not re-spend the
      // aggregate pair / decoded-stream budgets. A
      // legit container pending on /Type 31 sits ahead
      // of two junk ObjStms; one wake revising the
      // junk's DecodeParms Predictor retries them
      // before the final container supplies 31.
      // Controls omit the wake. Pairs: junk /N 150000
      // invalid head pairs each (2x150k of the 400k
      // aggregate; re-charging retries starved the
      // legit container). Streams: junk decoding to
      // 50MiB each (100MiB of the 192MiB aggregate;
      // re-charging the re-decode poisoned the cap).
      const legitStale20 = staleStm20(20, first =>
        '/Type 31 0 R /N 2 /First ' + first +
        ' /Filter /FlateDecode');
      const junkPairs20 = num => {
        const head = 'x y '.repeat(150000);
        const data = zlib20.deflateSync(
          Buffer.from(head + '<< /X 1 >>'));
        return [num, '<< /Type /ObjStm /N 150000 /First ' +
          head.length + ' /Filter /FlateDecode ' +
          '/DecodeParms << /Predictor 21 0 R /Columns 16 >>' +
          ' /Length ' + data.length + ' >>\nstream\n' +
          data.toString('latin1') + '\nendstream'];
      };
      const junkStream20 = num => {
        const data = zlib20.deflateSync(Buffer.concat([
          Buffer.from('x y '),
          Buffer.alloc(50 * 1024 * 1024, 0x20)]), {level: 1});
        return [num, '<< /Type /ObjStm /N 1 /First 4 ' +
          '/Filter /FlateDecode /DecodeParms ' +
          '<< /Predictor 21 0 R /Columns 16 >> /Length ' +
          data.length + ' >>\nstream\n' +
          data.toString('latin1') + '\nendstream'];
      };
      const starveObjs20 = junk => [[21, '1'], legitStale20,
        junk(40), junk(41)];
      if (!staleText20([...starveObjs20(junkPairs20),
            objStmEntries20(50, [[31, '/ObjStm']])])
            .includes('Compressed page') ||
          !staleText20([...starveObjs20(junkPairs20),
            objStmEntries20(45, [[21, '12']]),
            objStmEntries20(50, [[31, '/ObjStm']])])
            .includes('Compressed page') ||
          !staleText20([...starveObjs20(junkStream20),
            objStmEntries20(50, [[31, '/ObjStm']])])
            .includes('Compressed page') ||
          !staleText20([...starveObjs20(junkStream20),
            objStmEntries20(45, [[21, '12']]),
            objStmEntries20(50, [[31, '/ObjStm']])])
            .includes('Compressed page')) {
        console.log('FAIL pdf junk-retry starvation');
        fail++; }
      // Dependency-cycle oscillation (validator NO-GO
      // build 20): two containers whose /Type names
      // revise each other (A installs 22=/ObjStm, B
      // installs 21=/Foo, direct 21=/ObjStm, 22=/Foo)
      // oscillate expanded<->empty, re-applying A's
      // whole contribution set per cycle. Pairs-cache
      // hits made attempt work ~0, so application /
      // invalidation / wake scans must charge the wake
      // budget per number touched or a 9KB file with
      // 2000 junk entries hangs ~44s. Timed: must
      // degrade (frozen containers, readable or named
      // throw) fast.
      {
        const cycleEntries20 = [[3, page20(5)], [7, helv20],
          [22, '/ObjStm']];
        for (let i = 0; i < 2000; i++)
          cycleEntries20.push([1000 + i, '1']);
        const cycleBytes20 = mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [5, stream20('',
            'BT /F1 12 Tf (Compressed page) Tj ET')],
          [8, '<< /Title (Cycle) >>'],
          [21, '/ObjStm'], [22, '/Foo'],
          staleStm20(20, first =>
            '/Type 21 0 R /N ' + cycleEntries20.length +
            ' /First ' + first + ' /Filter /FlateDecode',
            cycleEntries20),
          staleStm20(30, first =>
            '/Type 22 0 R /N 1 /First ' + first +
            ' /Filter /FlateDecode', [[21, '/Foo']]),
        ]);
        const cycleT0 = Date.now();
        try { pdf20.parsePdf(cycleBytes20, 'cy.pdf'); }
        catch (e) { /* frozen parity: named throw is fine */ }
        const cycleMs = Date.now() - cycleT0;
        if (cycleMs > 2000) {
          console.log('FAIL pdf objstm cycle oscillation',
            cycleMs + 'ms');
          fail++; }
      }
      // DecodeParms plan quadratic + distinct-stream
      // aggregate evasion (validator NO-GO build 20):
      // plan resolution was entries x parms-dict-size
      // uncharged (2000 null filter slots + 2000-entry
      // parms array naming one junk-key dict: 6.7s
      // single attempt, amplified per cycle when a
      // dependency revision forced plan re-resolution);
      // and distinct junk containers each inflating
      // 60MiB evaded the aggregate cap (charged only
      // after successful decode, cap throw after the
      // inflate, next container repeated it: 10
      // containers 4.1s, 30 containers 11.6s, book
      // readable throughout). Plan is now linear
      // (32-entry cap, memoized one-pass parms ints,
      // plan work charged) and decode work charges
      // the aggregate cap once per revision including
      // failures, remaining aggregate bounding the
      // inflate budget (expansion/post-expansion pools
      // separate so junk containers cannot starve
      // content). Timed, direct page must stay readable.
      {
        const parmsJunk20 = e => {
          let junk = '';
          for (let i = 0; i < e; i++)
            junk += '/J' + i + ' ' + i + ' ';
          return '<< ' + junk +
            '/Predictor 1 /Columns 16 >>';
        };
        const directObjs20 = [
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [3, page20(5)], [7, helv20],
          [5, stream20('',
            'BT /F1 12 Tf (Readable page) Tj ET')],
          [8, '<< /Title (Plan Flood) >>'],
        ];
        const timedReadable20 = (label, bytes, capMs) => {
          const t0 = Date.now();
          let ok = false;
          try {
            ok = pdf20.parsePdf(bytes, 'pf.pdf').passages
              .some(x => (x.en || '').includes('Readable page'));
          } catch (e) { ok = false; }
          const ms = Date.now() - t0;
          if (!ok || ms > capMs) {
            console.log('FAIL pdf ' + label, ms + 'ms',
              ok ? '' : 'unreadable');
            fail++; }
        };
        // Single attempt, e=2000 null slots.
        {
          const e = 2000;
          const data = zlib20.deflateSync(
            Buffer.from('x y << /X 1 >>'));
          timedReadable20('parms plan single', mkPdf20([
            ...directObjs20,
            [11, parmsJunk20(e)],
            [20, '<< /Type /ObjStm /N 1 /First 4 /Filter [' +
              'null '.repeat(e) + '/FlateDecode] ' +
              '/DecodeParms [' + '11 0 R '.repeat(e) +
              'null] /Length ' + data.length +
              ' >>\nstream\n' + data.toString('latin1') +
              '\nendstream'],
          ]), 2000);
        }
        // Parms-flip cycle, e=20 slots under the cap:
        // B revises the parms object (identical text)
        // each cycle, forcing A plan re-resolution.
        {
          const e = 20;
          const parms = parmsJunk20(e);
          timedReadable20('parms plan cycle', mkPdf20([
            ...directObjs20,
            [21, '/ObjStm'], [22, '/Foo'], [23, parms],
            staleStm20(20, first =>
              '/Type 21 0 R /N 1 /First ' + first +
              ' /Filter [' + 'null '.repeat(e) +
              '/FlateDecode] /DecodeParms [' +
              '23 0 R '.repeat(e) + 'null]',
              [[22, '/ObjStm']]),
            staleStm20(30, first =>
              '/Type 22 0 R /N 2 /First ' + first +
              ' /Filter /FlateDecode',
              [[21, '/Foo'], [23, parms]]),
          ]), 2000);
        }
        // Distinct large streams, success + failure.
        for (const [label, filter] of [
            ['distinct stream success', '/FlateDecode'],
            ['distinct stream failure',
              '[/FlateDecode /FooDecode]']]) {
          const data = zlib20.deflateSync(
            Buffer.alloc(60 * 1024 * 1024, 0), {level: 1});
          const objs = [...directObjs20];
          for (let i = 0; i < 10; i++)
            objs.push([100 + i,
              '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
              filter + ' /Length ' + data.length +
              ' >>\nstream\n' + data.toString('latin1') +
              '\nendstream']);
          timedReadable20(label, mkPdf20(objs), 2500);
        }
        // Non-Flate decoders + chain sum + downstream
        // parse floods (validator NO-GO build 20):
        // LZW/ASCII85/RunLength decoded into number[]
        // ignoring the aggregate budget (~4s and
        // >1.3GB RSS per 60MiB, ASCII85 'z' bypassing
        // the per-stream cap, chain work charging only
        // the largest intermediate); paragraph joining
        // quadratic (2MiB dense content 20s); downstream
        // latin1+tokenize of the decoded aggregate
        // ~70ns/B (10x60MiB content pages 13.7s).
        // Decoders are now budget-bounded typed-array
        // sinks with summed stage work, joining is
        // parts-accumulated, latin1 is apply-chunked,
        // long gaps regex-skipped, and downstream
        // parsing charges a 32MB aggregate budget
        // (pages past it drop by name). Timed, readable
        // direct page asserted.
        const rlJunk20 = num => {
          const rl = Buffer.alloc(491520 * 2);
          for (let i = 0; i < 491520; i++) {
            rl[2 * i] = 129; rl[2 * i + 1] = 0;
          }
          return [num, '<< /Type /ObjStm /N 1 /First 4 ' +
            '/Filter /RunLengthDecode /Length ' + rl.length +
            ' >>\nstream\n' + rl.toString('latin1') +
            '\nendstream'];
        };
        timedReadable20('runlength distinct x10', mkPdf20([
          ...directObjs20,
          ...Array.from({length: 10}, (_, i) =>
            rlJunk20(100 + i)),
        ]), 2500);
        {
          const zData = zlib20.deflateSync(
            Buffer.alloc(20 * 1024 * 1024, 0x7a));
          timedReadable20('ascii85 z chain cap', mkPdf20([
            ...directObjs20,
            [20, '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
              '[/FlateDecode /ASCII85Decode] /Length ' +
              zData.length + ' >>\nstream\n' +
              zData.toString('latin1') + '\nendstream'],
          ]), 2500);
          const unit = Buffer.concat([Buffer.from([127]),
            Buffer.alloc(128, 0x41)]);
          const chainData = zlib20.deflateSync(Buffer.concat(
            Array.from({length: 465000}, () => unit)));
          timedReadable20('runlength chain x5 summed', mkPdf20([
            ...directObjs20,
            [20, '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
              '[/FlateDecode /RunLengthDecode ' +
              '/RunLengthDecode /RunLengthDecode ' +
              '/RunLengthDecode /RunLengthDecode] /Length ' +
              chainData.length + ' >>\nstream\n' +
              chainData.toString('latin1') + '\nendstream'],
          ]), 2500);
        }
        {
          const line = 'BT /F1 12 Tf (word word word) Tj ET\n';
          const content = line.repeat(
            Math.floor(2 * 1024 * 1024 / line.length));
          const data = zlib20.deflateSync(Buffer.from(content));
          const t0 = Date.now();
          const dense = pdf20.parsePdf(mkPdf20([
            [1, '<< /Type /Catalog /Pages 2 0 R >>'],
            [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
            [3, page20(5)], [7, helv20],
            [5, '<< /Filter /FlateDecode /Length ' +
              data.length + ' >>\nstream\n' +
              data.toString('latin1') + '\nendstream'],
            [8, '<< /Title (Dense) >>'],
          ]), 'dense.pdf');
          if (Date.now() - t0 > 2500 ||
              !dense.passages.some(x =>
                (x.en || '').includes('word word'))) {
            console.log('FAIL pdf dense paragraph join',
              (Date.now() - t0) + 'ms');
            fail++; }
        }
        {
          const zeros = zlib20.deflateSync(
            Buffer.alloc(60 * 1024 * 1024, 0), {level: 1});
          const objs = [
            [1, '<< /Type /Catalog /Pages 2 0 R >>'],
            [7, helv20],
            [8, '<< /Title (Flood) >>'],
            [3, page20(5)],
            [5, stream20('',
              'BT /F1 12 Tf (Readable page) Tj ET')],
          ];
          const kids = ['3 0 R'];
          for (let i = 0; i < 10; i++) {
            kids.push((10 + i) + ' 0 R');
            objs.push([10 + i, page20(100 + i)]);
            objs.push([100 + i,
              '<< /Filter /FlateDecode /Length ' +
              zeros.length + ' >>\nstream\n' +
              zeros.toString('latin1') + '\nendstream']);
          }
          objs.push([2, '<< /Type /Pages /Kids [' +
            kids.join(' ') + '] /Count 11 >>']);
          timedReadable20('content parse flood',
            mkPdf20(objs), 2500);
          timedReadable20('xmp parse flood', mkPdf20([
            [1, '<< /Type /Catalog /Pages 2 0 R ' +
              '/Metadata 9 0 R >>'],
            [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
            [3, page20(5)], [7, helv20],
            [5, stream20('',
              'BT /F1 12 Tf (Readable page) Tj ET')],
            [8, '<< /Title (Probe) >>'],
            [9, '<< /Type /Metadata /Subtype /XML ' +
              '/Filter /FlateDecode /Length ' + zeros.length +
              ' >>\nstream\n' + zeros.toString('latin1') +
              '\nendstream'],
          ]), 2500);
        }
        // Adjacent floods (validator NO-GO build 20):
        // TJ kern endsWith rope-flatten quadratic;
        // ASCII85 non-'z' groups ~10x charged work;
        // predictor Columns=1 row allocation;
        // token/string-dense content inside the parse
        // budget; ASCIIHex output-only charging;
        // metadata strings decoded in full before
        // slicing. Line parts + tracked last char,
        // inline A85 groups + input work charge,
        // index-based predictor + per-row charge,
        // 32MB parse budget + 24M shown-text budget
        // with oversize-token rejection, typed
        // literal/hex range decoders, capped metadata
        // decode. Timed, readable asserted.
        {
          const floodPage20 = content => {
            const data = zlib20.deflateSync(
              Buffer.from(content));
            return mkPdf20([
              [1, '<< /Type /Catalog /Pages 2 0 R >>'],
              [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] ' +
                '/Count 2 >>'],
              [3, page20(5)], [4, page20(6)], [7, helv20],
              [5, stream20('',
                'BT /F1 12 Tf (Readable page) Tj ET')],
              [6, '<< /Filter /FlateDecode /Length ' +
                data.length + ' >>\nstream\n' +
                data.toString('latin1') + '\nendstream'],
              [8, '<< /Title (Probe) >>'],
            ]);
          };
          timedReadable20('tj kern flood', floodPage20(
            'BT /F1 12 Tf ' + '[(a)-200]TJ '.repeat(100000) +
            'ET'), 2500);
          timedReadable20('literal string flood',
            floodPage20('BT /F1 12 Tf (' +
              'a'.repeat(60 * 1024 * 1024) + ') Tj ET'), 2500);
          timedReadable20('hex string flood', floodPage20(
            'BT /F1 12 Tf <' + '61'.repeat(30 * 1024 * 1024) +
            '> Tj ET'), 2500);
          timedReadable20('tj token flood', floodPage20(
            'BT /F1 12 Tf ' + '(a)Tj '.repeat(10000000) +
            'ET'), 2500);
          timedReadable20('name token flood', floodPage20(
            '/F1 '.repeat(15000000)), 2500);
          timedReadable20('operator token flood',
            floodPage20('a '.repeat(30000000)), 2500);
          const junkChain20 = (num, filter, payload) =>
            [num, '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
              filter + ' /Length ' + payload.length +
              ' >>\nstream\n' + payload.toString('latin1') +
              '\nendstream'];
          const a85Data = zlib20.deflateSync(
            Buffer.alloc(64 * 1024 * 1024, 0x21));
          timedReadable20('ascii85 group flood', mkPdf20([
            ...directObjs20,
            junkChain20(20,
              '[/FlateDecode /ASCII85Decode]', a85Data),
          ]), 2500);
          timedReadable20('ascii85 group distinct x3',
            mkPdf20([
              ...directObjs20,
              junkChain20(20,
                '[/FlateDecode /ASCII85Decode]', a85Data),
              junkChain20(21,
                '[/FlateDecode /ASCII85Decode]', a85Data),
              junkChain20(22,
                '[/FlateDecode /ASCII85Decode]', a85Data),
            ]), 2500);
          const hexData = zlib20.deflateSync(
            Buffer.alloc(60 * 1024 * 1024, 0x61));
          timedReadable20('asciihex distinct x6', mkPdf20([
            ...directObjs20,
            ...[20, 21, 22, 23, 24, 25].map(num =>
              junkChain20(num,
                '[/FlateDecode /ASCIIHexDecode]', hexData)),
          ]), 2500);
          const predRows = Buffer.alloc(60 * 1024 * 1024);
          for (let i = 0; i < 30 * 1024 * 1024; i++)
            predRows[2 * i] = 2;
          const predData = zlib20.deflateSync(predRows);
          const predJunk20 = num => [num,
            '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
            '/FlateDecode /DecodeParms << /Predictor 12 ' +
            '/Columns 1 >> /Length ' + predData.length +
            ' >>\nstream\n' + predData.toString('latin1') +
            '\nendstream'];
          timedReadable20('predictor cols1 x3', mkPdf20([
            ...directObjs20,
            predJunk20(20), predJunk20(21), predJunk20(22),
          ]), 2500);
          timedReadable20('metadata title flood', mkPdf20([
            [1, '<< /Type /Catalog /Pages 2 0 R >>'],
            [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
            [3, page20(5)], [7, helv20],
            [5, stream20('',
              'BT /F1 12 Tf (Readable page) Tj ET')],
            [8, '<< /Title (' + 'a'.repeat(20 * 1024 * 1024) +
              ') >>'],
          ]), 2500);
        }
        // Comment/LZW/RL/predictor-f0 floods
        // (validator NO-GO build 20): comment skip
        // searched LF and CR separately (EOF scan per
        // comment when one terminator absent); LZW
        // CLEAR reset looped 256 entries with input
        // work charged zero; RunLength 1-byte literal
        // runs allocated a subarray per byte with
        // input uncharged; predictor filter-0 rows
        // allocated a subarray per row. Single-scan
        // comment skip, O(1) CLEAR reset, LZW/RL
        // input-scanned work charged, inline RL
        // literal copy, index-based filter-0 rows,
        // per-page shown-text cap drops the page by
        // name instead of rejecting the book.
        {
          const floodPage20 = content => {
            const data = zlib20.deflateSync(
              Buffer.from(content));
            return mkPdf20([
              [1, '<< /Type /Catalog /Pages 2 0 R >>'],
              [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] ' +
                '/Count 2 >>'],
              [3, page20(5)], [4, page20(6)], [7, helv20],
              [5, stream20('',
                'BT /F1 12 Tf (Readable page) Tj ET')],
              [6, '<< /Filter /FlateDecode /Length ' +
                data.length + ' >>\nstream\n' +
                data.toString('latin1') + '\nendstream'],
              [8, '<< /Title (Probe) >>'],
            ]);
          };
          timedReadable20('lf comment flood', floodPage20(
            'BT %x\n'.repeat(1000000)), 2500);
          timedReadable20('cr comment flood', floodPage20(
            'BT %x\r'.repeat(1000000)), 2500);
          timedReadable20('literal 23MiB page drop',
            floodPage20('BT /F1 12 Tf (' +
              'a'.repeat(23 * 1024 * 1024) + ') Tj ET'), 2500);
          const junkChain20 = (num, filter, payload, extra) =>
            [num, '<< /Type /ObjStm /N 1 /First 4 /Filter ' +
              filter + (extra || '') + ' /Length ' +
              payload.length + ' >>\nstream\n' +
              payload.toString('latin1') + '\nendstream'];
          {
            const codes = Math.floor(
              64 * 1024 * 1024 * 8 / 9);
            const buf = Buffer.alloc(Math.ceil(codes * 9 / 8));
            let bitPos = 0;
            for (let i = 0; i < codes; i++) {
              for (let k = 8; k >= 0; k--) {
                if ((256 >> k) & 1)
                  buf[bitPos >> 3] |= 1 << (7 - (bitPos & 7));
                bitPos++;
              }
            }
            const payload = zlib20.deflateSync(buf);
            timedReadable20('lzw clear flood x3', mkPdf20([
              ...directObjs20,
              ...[20, 21, 22].map(num => junkChain20(num,
                '[/FlateDecode /LZWDecode]', payload)),
            ]), 2500);
          }
          {
            const rl = Buffer.alloc(64 * 1024 * 1024);
            for (let i = 0; i < rl.length; i += 2) {
              rl[i] = 0; rl[i + 1] = 0x78;
            }
            const payload = zlib20.deflateSync(rl);
            timedReadable20('runlength literal pairs x3',
              mkPdf20([
                ...directObjs20,
                ...[20, 21, 22].map(num => junkChain20(num,
                  '[/FlateDecode /RunLengthDecode]', payload)),
              ]), 2500);
          }
          {
            const payload = zlib20.deflateSync(
              Buffer.alloc(60 * 1024 * 1024));
            timedReadable20('predictor filter0 cols1 x3',
              mkPdf20([
                ...directObjs20,
                ...[20, 21, 22].map(num => junkChain20(num,
                  '/FlateDecode', payload,
                  ' /DecodeParms << /Predictor 12 ' +
                  '/Columns 1 >>')),
              ]), 2500);
          }
        }
      }
      // /EarlyChange indirect: LZW literal streams whose
      // code-width timing distinguishes EarlyChange 0
      // from 1 (a direct-only read defaulted 0 to on).
      const lzwEncode20 = (text, early) => {
        const codes = [256];
        for (const ch of text) codes.push(ch.charCodeAt(0));
        codes.push(257);
        let tableLen = 258, codeBits = 9, prev = false;
        const bits = [];
        for (const code of codes) {
          for (let k = codeBits - 1; k >= 0; k--)
            bits.push((code >> k) & 1);
          if (code === 256) {
            tableLen = 258; codeBits = 9; prev = false;
            continue;
          }
          if (code === 257) break;
          if (prev) {
            tableLen++;
            if (tableLen >= (early
                  ? (1 << codeBits) - 1 : 1 << codeBits) &&
                codeBits < 12)
              codeBits++;
          }
          prev = true;
        }
        while (bits.length % 8) bits.push(0);
        const out = Buffer.alloc(bits.length / 8);
        bits.forEach((b, i) => {
          if (b) out[i >> 3] |= 1 << (7 - (i & 7));
        });
        return out.toString('latin1');
      };
      const lzwContent20 = 'BT /F1 12 Tf (' +
        'Lzw early change text. '.repeat(40) + ') Tj ET';
      const lzwBook20 = early => {
        const data = lzwEncode20(lzwContent20, early);
        return pdf20.parsePdf(mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [3, page20(5)],
          [5, '<< /Filter /LZWDecode /DecodeParms ' +
            '<< /EarlyChange 21 0 R >> /Length ' +
            data.length + ' >>\nstream\n' + data +
            '\nendstream'],
          [7, helv20],
          [8, '<< /Title (LZW Early) >>'],
          [21, early ? '1' : '0'],
        ]), 'lzw.pdf');
      };
      if (!lzwBook20(false).passages.some(x =>
            (x.en || '').includes('Lzw early change')) ||
          !lzwBook20(true).passages.some(x =>
            (x.en || '').includes('Lzw early change'))) {
        console.log('FAIL pdf EarlyChange indirect int');
        fail++; }
      // /Differences indirect integer reset: a reference
      // to a bare-integer object (or a chain to one, or
      // a signed integer object) resets the code for the
      // following name instead of occupying a code as an
      // undecodable glyph — including a reset back into
      // range after codes past 255.
      const diffResetFont20 = diffs =>
        '<< /Type /Font /Subtype /Type1 ' +
        '/BaseFont /Helvetica /Encoding << ' +
        '/Differences [' + diffs + '] >> >>';
      const diffResetText20 = (diffs, extra) =>
        indirectText20(pdf20.parsePdf(onePage20(
          'BT /F1 12 Tf (ac xyz) Tj ET',
          diffResetFont20(diffs), extra), 'dr2.pdf'));
      if (diffResetText20('97 /alpha 9 0 R /gamma',
            [[9, '10 0 R'], [10, '99']]) !== 'αγ xyz' ||
          diffResetText20('97 /alpha 9 0 R /gamma',
            [[9, '+99']]) !== 'αγ xyz' ||
          diffResetText20(
            '97 /alpha 300 /beta 9 0 R /gamma',
            [[9, '99']]) !== 'αγ xyz') {
        console.log('FAIL pdf differences indirect int reset',
          diffResetText20('97 /alpha 9 0 R /gamma',
            [[9, '10 0 R'], [10, '99']]));
        fail++; }
      const dropped20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>'],
        [3, page20(5)], [4, page20(6)],
        [5, stream20('', 'BT /F1 12 Tf (Kept page text.) Tj ET')],
        [6, '<< /Filter /JBIG2Decode /Length 4 >>\n' +
          'stream\njunk\nendstream'],
        [7, helv20],
        [8, '<< /Title (Dropped Book) >>'],
      ]), 'dr.pdf');
      if (!dropped20.passages.some(x =>
            (x.en || '').includes('Kept page')) ||
          !dropped20.meta.note.includes(
            '1 page could not be extracted') ||
          !dropped20.meta.note.includes('JBIG2Decode')) {
        console.log('FAIL pdf dropped page note',
          dropped20.meta.note); fail++; }
      // 5. Recursion depth caps throw named errors.
      const deepTreeObjs20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [100 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, stream20('', 'BT /F1 12 Tf (Deep text.) Tj ET')],
        [7, helv20],
        [8, '<< /Title (Deep Book) >>'],
      ];
      for (let n = 100; n < 200; n++)
        deepTreeObjs20.push([n, '<< /Type /Pages /Kids [' +
          (n === 199 ? 3 : n + 1) + ' 0 R] /Count 1 >>']);
      expectPdfThrow20('deep page tree',
        mkPdf20(deepTreeObjs20), 'page tree nested too deeply');
      expectPdfThrow20('nested content array', onePage20(
        'BT /F1 12 Tf ' + '['.repeat(100) + '(x)' +
        ']'.repeat(100) + ' TJ ET', helv20),
        'content stream nested too deeply');
      const deepOutlineObjs20 = [
        [1, '<< /Type /Catalog /Pages 2 0 R /Outlines 9 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [3, page20(5)],
        [5, stream20('', 'BT /F1 12 Tf (Outline text.) Tj ET')],
        [7, helv20],
        [8, '<< /Title (Deep Outline) >>'],
        [9, '<< /Type /Outlines /First 10 0 R >>'],
      ];
      for (let n = 10; n < 50; n++)
        deepOutlineObjs20.push([n, '<< /Title (L' + n + ') ' +
          '/Dest [3 0 R /XYZ]' +
          (n < 49 ? ' /First ' + (n + 1) + ' 0 R' : '') + ' >>']);
      expectPdfThrow20('deep outline',
        mkPdf20(deepOutlineObjs20), 'outline nested too deeply');
      try {
        agent20.parseAugmentationPackage(
          '{"a":'.repeat(150) + '1' + '}'.repeat(150), book20);
        console.log('FAIL agent json depth accepted'); fail++;
      } catch (e) {
        if (!String(e.message).includes('nested too deeply')) {
          console.log('FAIL agent json depth', e.message);
          fail++; }
      }
      // 7. Fetch consent / private-URL guard (pure half).
      const privateTargets20 = [
        'http://127.0.0.1/pack', 'http://192.168.1.1/pack',
        'http://10.0.0.5/pack', 'http://172.16.0.1/pack',
        'http://[::1]/pack', 'http://localhost:8080/pack',
        'http://printer.local/pack', 'https://169.254.1.1/pack',
        'http://[::ffff:127.0.0.1]/pack',
        'ftp://example.com/pack',
      ];
      if (privateTargets20.some(t =>
            !rt20.augmentFetchRefusal(t)) ||
          rt20.augmentFetchRefusal(
            'https://example.com/pack.threadbound') !== null ||
          !rt20.isPrivateUrl('http://100.64.1.1/pack') ||
          rt20.isPrivateUrl('https://fc.example.com/pack')) {
        console.log('FAIL augment private guard'); fail++; }
      const finalCheck20 = rt20.augmentFinalUrlCheck(
        'https://example.com/pack');
      if (!finalCheck20('https://192.168.1.1/pack') ||
          finalCheck20('https://cdn.example.com/pack') !== null ||
          !finalCheck20('http://example.com/pack') ||
          rt20.augmentFinalUrlCheck('http://127.0.0.1:9/pack')(
            'http://127.0.0.1:9/other') !== null) {
        console.log('FAIL augment final url check'); fail++; }
      // ---- Build-20 residual NO-GO fixtures ----
      // 8. Trailer/object headers ignore string/comment
      // spellings: a fake trailer/header/Encrypt inside an
      // Info title string, a comment, a trailer /ID string,
      // or a bare string object must not hijack /Root, mint
      // a trailer, or fake encryption; 'endobj'/'stream'
      // spellings inside a string must not cut a dict short.
      const evilInfo20 = '<< /Title (trailer << /Root 30 0 R ' +
        '/Encrypt 30 0 R >> 1 0 obj << /Type /Catalog ' +
        '/Pages 32 0 R >> endobj stream\nfake) ' +
        '/Author (Some Author) >>';
      const evil20 = pdf20.parsePdf(mkPdf20([
        [8, evilInfo20],
        [40, '<< /X 1 >>\n% 1 0 obj << /Type /Catalog ' +
          '/Pages 32 0 R >> endobj trailer << /Root 30 0 R ' +
          '/Encrypt 30 0 R >>'],
        [1, '<< /Type /Catalog % /Pages 32 0 R\n' +
          ' /Pages 2 0 R /Outlines 9 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R 4 0 R % 32 0 R\n' +
          '] /Count 2 >>'],
        [3, page20(5)], [4, page20(6)],
        [5, stream20('', 'BT /F1 12 Tf 72 720 Td ' +
          '[(Hello) -250 (world)] TJ 0 -28 Td ' +
          '(Second para-) Tj 0 -14 Td ' +
          '(graph continues.) Tj ET')],
        [6, stream20('', 'BT /F1 12 Tf 72 720 Td ' +
          '(Chapter two text here.) Tj ET')],
        [7, '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'],
        [9, '<< /Type /Outlines /First 10 0 R /Count 2 >>'],
        [10, '<< /Title (Chapter One) /Parent 9 0 R ' +
          '/Dest [3 0 R /XYZ] /Next 11 0 R >>'],
        [11, '<< /Title (Chapter Two) /Parent 9 0 R ' +
          '/Dest [4 0 R /XYZ] >>'],
        [30, '<< /Type /Catalog /Pages 32 0 R >>'],
        [32, '<< /Type /Pages /Kids [] /Count 0 >>'],
        [41, '(<< /Type /XRef /Root 30 0 R /Encrypt 30 0 R >>)'],
        [42, '<< /Note (/Type /ObjStm) /Length 4 >>\n' +
          'stream\njunk\nendstream'],
      ], '/ID [(trailer << /Root 30 0 R >>)] ' +
        '% /Encrypt 30 0 R\n'), 'evil.pdf', 'evil.pdf');
      const evilText20 = evil20.passages
        .map(x => x.en || '').join('|');
      if (evil20.meta.slug !== book20.meta.slug ||
          evil20.meta.author !== 'Some Author' ||
          !evilText20.includes('Hello world') ||
          !evilText20.includes('Chapter two') ||
          evil20.meta.chapters.length !== 2) {
        console.log('FAIL pdf string/comment spellings',
          evil20.meta, evilText20); fail++; }
      // A fake trailer in a comment before the real one, and
      // a comment between 'trailer' and its dict.
      const commentTrailer20 = Buffer.from(
        mkPdf20(base20).toString('latin1').replace(
          'trailer\n',
          '% trailer << /Root 30 0 R /Encrypt 30 0 R >>\n' +
          'trailer % the real one\n'), 'latin1');
      if (pdf20.parsePdf(commentTrailer20, 'c.pdf')
            .meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf comment trailer'); fail++; }
      // Hex-string metadata value parses as a unit (it used
      // to swallow the rest of the Info dict).
      const hexInfo20 = pdf20.parsePdf(mkPdf20(base20.map(
        ([n, b]) => n === 8
          ? [n, '<< /Title <412053686172656420426f6f6b> ' +
              '/Author (Some Author) /X /trailer /Y /endobj ' +
              '/Z /stream >>']
          : [n, b])), 'h.pdf', 'h.pdf');
      if (hexInfo20.meta.title !== 'A Shared Book' ||
          hexInfo20.meta.author !== 'Some Author' ||
          hexInfo20.meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf hex title', hexInfo20.meta);
        fail++; }
      // 8b. Indirect /Length stream hijack (A3/A4/A5/X1):
      // binary stream data carrying 'endstream' spellings
      // plus a fake catalog/trailer must not mint structure.
      // The fake trailer names /Encrypt (any recorded
      // trailer fakes encryption) and the fake catalog
      // points at an empty page tree, so a hijack either
      // rejects as encrypted or loses the book; slug
      // equality with book20 proves neither happened.
      const hijack20 = '\nendstream\n' +
        '1 0 obj\n<< /Type /Catalog /Pages 32 0 R >>\n' +
        'endobj\ntrailer\n<< /Root 30 0 R /Encrypt 30 0 R >>\n';
      const fakeTargets20 = [
        [30, '<< /Type /Catalog /Pages 32 0 R >>'],
        [32, '<< /Type /Pages /Kids [] /Count 0 >>'],
      ];
      const indirectStream20 = (data, lengthObj) =>
        '<< /Length ' + lengthObj + ' 0 R >>\nstream\n' +
        data + '\nendstream';
      // A3: length object BEFORE the stream resolves it.
      const dataA3 = 'binaryjunk' + hijack20 + 'moredata';
      const bookA3 = pdf20.parsePdf(mkPdf20([
        ...base20, ...fakeTargets20,
        [43, String(dataA3.length)],
        [42, indirectStream20(dataA3, 43)],
      ]), 'a3.pdf', 'a3.pdf');
      if (bookA3.meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf A3 indirect length before',
          bookA3.meta); fail++; }
      // A4: length object AFTER its content stream (the
      // usual producer layout); text after the fake
      // endstream spelling is still in the stream.
      const dataA4 = 'BT /F1 12 Tf (Before fake.) Tj ET' +
        hijack20 +
        'BT /F1 12 Tf (After fake text.) Tj ET';
      const bookA4 = pdf20.parsePdf(mkPdf20([
        ...base20.map(([n, b]) => n === 5
          ? [n, indirectStream20(dataA4, 43)] : [n, b]),
        ...fakeTargets20,
        [43, String(dataA4.length)],
      ]), 'a4.pdf', 'a4.pdf');
      const textA4 = bookA4.passages
        .map(x => x.en || '').join('|');
      if (!textA4.includes('Before fake.') ||
          !textA4.includes('After fake text.') ||
          bookA4.meta.title !== 'A Shared Book' ||
          bookA4.meta.chapters.length !== 2) {
        console.log('FAIL pdf A4 indirect length after',
          bookA4.meta, textA4); fail++; }
      // A5: indirect length dangling / wrong / absent —
      // the endstream-followed-by-endobj search bounds
      // the stream, skipping the bare fake endstream.
      for (const [labelA5, streamA5, extraA5] of [
          ['dangling', indirectStream20(dataA3, 43),
            [[43, '<< /NotALength 1 >>']]],
          ['wrong-value', indirectStream20(dataA3, 43),
            [[43, '7']]],
          ['missing-length',
            '<< >>\nstream\n' + dataA3 + '\nendstream', []],
          ['lying-direct',
            '<< /Length 10 >>\nstream\n' + dataA3 +
              '\nendstream', []],
        ]) {
        const bookA5 = pdf20.parsePdf(mkPdf20([
          ...base20, ...fakeTargets20, ...extraA5,
          [42, streamA5],
        ]), 'a5.pdf', 'a5.pdf');
        if (bookA5.meta.slug !== book20.meta.slug) {
          console.log('FAIL pdf A5', labelA5, bookA5.meta);
          fail++; }
      }
      // X1: fake endstream+endobj AND a fake length object
      // inside the data, its value landing exactly on the
      // fake endstream; the real length object after the
      // stream outvotes it and the rescan never sees the
      // interior structure.
      const prefixX1 = 'binaryjunk';
      const dataX1 = prefixX1 + '\nendstream\nendobj\n' +
        '1 0 obj\n<< /Type /Catalog /Pages 32 0 R >>\n' +
        'endobj\ntrailer\n<< /Root 30 0 R ' +
        '/Encrypt 30 0 R >>\n43 0 obj\n' +
        prefixX1.length + '\nendobj\ntrailingjunk';
      const bookX1 = pdf20.parsePdf(mkPdf20([
        ...base20, ...fakeTargets20,
        [42, indirectStream20(dataX1, 43)],
        [43, String(dataX1.length)],
      ]), 'x1.pdf', 'x1.pdf');
      if (bookX1.meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf X1 fake endstream+endobj',
          bookX1.meta); fail++; }
      // Incremental stale length-before vs real after: the
      // original length object (43, before the stream) holds
      // the old, shorter length, which validates against a
      // fake endstream+endobj inside the revised stream
      // data; the update appends the revised stream and
      // then the real length object after it. The
      // post-boundary candidate must win over the stale
      // before candidate, or the stream truncates at the
      // fake boundary and the interior trailer hijacks.
      const prefixIncr20 =
        'BT /F1 12 Tf (Before stale.) Tj ET';
      const dataIncr20 = prefixIncr20 +
        '\nendstream\nendobj\n' +
        'trailer\n<< /Root 30 0 R /Encrypt 30 0 R >>\n' +
        'BT /F1 12 Tf (After stale text.) Tj ET';
      const bookIncrLen20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20([
          [43, String(prefixIncr20.length)],
          ...base20.map(([n, b]) => n === 5
            ? [n, indirectStream20(prefixIncr20, 43)]
            : [n, b]),
          ...fakeTargets20,
        ]),
        Buffer.from(
          '\n5 0 obj\n' + indirectStream20(dataIncr20, 43) +
          '\nendobj\n43 0 obj\n' + dataIncr20.length +
          '\nendobj\ntrailer\n' +
          '<< /Root 1 0 R /Info 8 0 R >>\n%%EOF', 'latin1'),
      ]), 'incr-len.pdf', 'incr-len.pdf');
      const textIncrLen20 = bookIncrLen20.passages
        .map(x => x.en || '').join('|');
      if (!textIncrLen20.includes('Before stale.') ||
          !textIncrLen20.includes('After stale text.') ||
          bookIncrLen20.meta.title !== 'A Shared Book' ||
          bookIncrLen20.meta.chapters.length !== 2) {
        console.log('FAIL pdf incremental stale length',
          bookIncrLen20.meta, textIncrLen20); fail++; }
      // Signed length: /Length +123 (direct) and a length
      // object spelled '+123' (indirect) are the length.
      // The 123 data bytes carry a fake endstream+endobj
      // and a fake /Encrypt trailer, so a parser that
      // drops the sign falls back to the fake boundary
      // and rejects/hijacks instead of keeping book20.
      const signedHead20 = 'binaryjunk\nendstream\nendobj\n' +
        'trailer\n<< /Encrypt 30 0 R >>\n';
      const dataSigned20 = signedHead20 +
        'x'.repeat(123 - signedHead20.length);
      for (const [labelSigned20, objsSigned20] of [
          ['direct', [
            [42, '<< /Length +123 >>\nstream\n' +
              dataSigned20 + '\nendstream']]],
          ['indirect', [
            [42, indirectStream20(dataSigned20, 43)],
            [43, '+123']]],
        ]) {
        const bookSigned20 = pdf20.parsePdf(mkPdf20([
          ...base20, ...fakeTargets20, ...objsSigned20,
        ]), 'signed.pdf', 'signed.pdf');
        if (bookSigned20.meta.slug !== book20.meta.slug) {
          console.log('FAIL pdf +123 length', labelSigned20,
            bookSigned20.meta); fail++; }
      }
      // Commented bare-integer length object: comments are
      // whitespace around the integer (leading, trailing,
      // adjacent, repeated), signed or not. The comments
      // carry fake /Encrypt + /Info trailer spellings: if
      // the length is dropped the stream truncates at the
      // fake boundary inside dataSigned20 and the interior
      // trailer rejects/hijacks; if a comment spelling is
      // read as structure it fakes encryption or steals
      // /Info from object 8 (the title check).
      const fakeComment20 =
        'trailer << /Root 30 0 R /Encrypt 30 0 R ' +
        '/Info 30 0 R >>';
      for (const [labelComment20, bodyComment20] of [
          ['leading', '% ' + fakeComment20 + '\n123'],
          ['trailing', '123 % ' + fakeComment20],
          ['adjacent-trailing', '123%' + fakeComment20],
          ['leading+trailing signed',
            '% ' + fakeComment20 + '\n+123 % ' +
            fakeComment20],
          ['repeated', '% one\n% ' + fakeComment20 +
            '\n 123 \n% ' + fakeComment20 + '\n% last'],
        ]) {
        const bookComment20 = pdf20.parsePdf(mkPdf20([
          ...base20, ...fakeTargets20,
          [42, indirectStream20(dataSigned20, 43)],
          [43, bodyComment20],
        ]), 'comment-len.pdf', 'comment-len.pdf');
        if (bookComment20.meta.slug !== book20.meta.slug ||
            bookComment20.meta.title !== 'A Shared Book') {
          console.log('FAIL pdf commented length',
            labelComment20, bookComment20.meta); fail++; }
      }
      // Incremental: revised stream + revised length object
      // appended after it, the length signed and wrapped in
      // fake-Encrypt/Info comments; the stale length before
      // the stream validates against the fake boundary
      // inside the revised data and must not win.
      const prefixCommentIncr20 =
        'BT /F1 12 Tf (Before comment.) Tj ET';
      const dataCommentIncr20 = prefixCommentIncr20 +
        '\nendstream\nendobj\n' +
        'trailer\n<< /Root 30 0 R /Encrypt 30 0 R >>\n' +
        'BT /F1 12 Tf (After comment text.) Tj ET';
      const bookCommentIncr20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20([
          [43, String(prefixCommentIncr20.length)],
          ...base20.map(([n, b]) => n === 5
            ? [n, indirectStream20(prefixCommentIncr20, 43)]
            : [n, b]),
          ...fakeTargets20,
        ]),
        Buffer.from(
          '\n5 0 obj\n' +
          indirectStream20(dataCommentIncr20, 43) +
          '\nendobj\n43 0 obj\n% ' + fakeComment20 +
          '\n+' + dataCommentIncr20.length + ' % ' +
          fakeComment20 +
          '\nendobj\ntrailer\n' +
          '<< /Root 1 0 R /Info 8 0 R >>\n%%EOF', 'latin1'),
      ]), 'comment-incr.pdf', 'comment-incr.pdf');
      const textCommentIncr20 = bookCommentIncr20.passages
        .map(x => x.en || '').join('|');
      if (!textCommentIncr20.includes('Before comment.') ||
          !textCommentIncr20.includes('After comment text.') ||
          bookCommentIncr20.meta.title !== 'A Shared Book' ||
          bookCommentIncr20.meta.chapters.length !== 2) {
        console.log('FAIL pdf incremental commented length',
          bookCommentIncr20.meta, textCommentIncr20);
        fail++; }
      // Comment+NUL separator gaps between the components
      // of indirect references and object headers, and
      // around bare-integer length objects: PDF whitespace
      // includes NUL and a comment counts as whitespace, so
      // '5 %c\n 0\0R', '5\0 0\0obj', and '\0%c\n\0+123\0'
      // are the same structure as their plain spellings.
      // Fake trailer/Encrypt/header spellings inside the
      // gap comments must stay inert (slug/title/chapters
      // equality with book20 proves no hijack), and the
      // Contents reference is spelled every way: comment
      // gaps, NUL gaps, adjacent comments, mixed/repeated
      // gaps, and an array of gap-spelled refs.
      const gapPage20 = contents =>
        '<< /Type /Page /Parent 2 0 R /Contents ' + contents +
        ' /Resources << /Font << /F1 7 % font\n 0\0R >> >> >>';
      for (const [labelGapRef20, contentsGap20] of [
          ['comment gaps',
            '5 % ' + fakeComment20 + '\n 0 % x\n R'],
          ['NUL gaps', '5\0 0\0R'],
          ['adjacent comments', '5% c\n0% c\nR% c\n'],
          ['mixed repeated gaps',
            '5 \0% c\n\0 0 \0% c\n\0R'],
          ['CR-terminated comments', '5 % c\r0 % c\rR'],
        ]) {
        const bookGapRef20 = pdf20.parsePdf(mkPdf20(
          base20.map(([n, b]) => n === 3
            ? [n, gapPage20(contentsGap20)] : [n, b])),
          'gap-ref.pdf', 'gap-ref.pdf');
        if (bookGapRef20.meta.slug !== book20.meta.slug ||
            bookGapRef20.meta.title !== 'A Shared Book' ||
            bookGapRef20.meta.chapters.length !== 2) {
          console.log('FAIL pdf Contents gap ref',
            labelGapRef20, bookGapRef20.meta); fail++; }
      }
      const bookGapArray20 = pdf20.parsePdf(mkPdf20(
        base20.map(([n, b]) => n === 3
          ? [n, gapPage20('[5 % c\n 0 R 6\0 0\0R]')]
          : [n, b])), 'gap-array.pdf', 'gap-array.pdf');
      const textGapArray20 = bookGapArray20.passages
        .map(x => x.en || '').join('|');
      if (!textGapArray20.includes('Hello world') ||
          !textGapArray20.includes('Chapter two text')) {
        console.log('FAIL pdf Contents gap ref array',
          textGapArray20); fail++; }
      // One book with gap spellings everywhere at once:
      // Kids/Dest array refs, Contents/font refs, trailer
      // /Root + /Info refs, and object headers (comment
      // gaps, NUL gaps, adjacent comments, mixed gaps).
      const gapBook20 = Buffer.from(mkPdf20(base20.map(
        ([n, b]) => n === 2
          ? [n, '<< /Type /Pages /Kids [3 % c\n 0 R ' +
              '4\0 0\0R] /Count 2 >>']
          : n === 3 ? [n, gapPage20('5 % c\n 0\0R')]
          : n === 10
            ? [n, '<< /Title (Chapter One) /Parent 9 0 R ' +
                '/Dest [3 % c\n 0 R /XYZ] /Next 11 0 R >>']
            : [n, b])).toString('latin1')
        .replace('3 0 obj',
          '3 % 99 0 obj trailer << /Encrypt 30 0 R >>\n' +
          ' 0 % also fake\n obj')
        .replace('4 0 obj', '4\0 0\0obj')
        .replace('5 0 obj', '5% c\n0% c\nobj')
        .replace('6 0 obj', '6 \0% c\n\0 0 \0% c\n obj')
        .replace('trailer\n<< /Root 1 0 R /Info 8 0 R',
          'trailer\0<< /Root\0 1 % c\n 0\0R ' +
          '/Info 8\0 0 % c\n R'), 'latin1');
      const bookGap20 = pdf20.parsePdf(
        gapBook20, 'gap.pdf', 'gap.pdf');
      if (bookGap20.meta.slug !== book20.meta.slug ||
          bookGap20.meta.title !== 'A Shared Book' ||
          bookGap20.meta.chapters.length !== 2 ||
          bookGap20.meta.chapters[1].title !== 'Chapter Two') {
        console.log('FAIL pdf comment/NUL gaps',
          bookGap20.meta); fail++; }
      // Bare-integer length objects with NUL/comment gaps
      // around the integer, and a gap-spelled /Length
      // reference naming them: if either is dropped the
      // stream truncates at the fake boundary inside
      // dataSigned20 and the interior trailer hijacks.
      const gapLengthStream20 =
        '<< /Length\0 43 % c\n 0\0R >>\nstream\n' +
        dataSigned20 + '\nendstream';
      for (const [labelGapInt20, bodyGapInt20] of [
          ['NUL around', '\0 123 \0'],
          ['mixed signed fake comment',
            '\0% ' + fakeComment20 + '\n\0+123\0% ' +
            fakeComment20],
          ['adjacent NUL+comment trailing',
            '123\0% ' + fakeComment20],
          ['comment then NULs',
            '% ' + fakeComment20 + '\n\0 123\0\0'],
          ['repeated mixed',
            '\0\0% one\n% ' + fakeComment20 +
            '\n\0 123 \0 % last'],
        ]) {
        const bookGapInt20 = pdf20.parsePdf(mkPdf20([
          ...base20, ...fakeTargets20,
          [42, gapLengthStream20],
          [43, bodyGapInt20],
        ]), 'gap-int.pdf', 'gap-int.pdf');
        if (bookGapInt20.meta.slug !== book20.meta.slug ||
            bookGapInt20.meta.title !== 'A Shared Book') {
          console.log('FAIL pdf gap bare integer',
            labelGapInt20, bookGapInt20.meta); fail++; }
      }
      // A truncated bare-integer object (no endobj) closed
      // by the next, gap-spelled header: the body scan must
      // recognize that header or the integer body swallows
      // it and the length is lost to the fake boundary.
      const bookGapTrunc20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20([...base20, ...fakeTargets20,
          [42, gapLengthStream20]]),
        Buffer.from('\n43\0 0 % c\n obj\0% c\n 123 \0\n' +
          '44 % c\n 0\0obj\n<< /Z 1 >>\nendobj\n' +
          'trailer\n<< /Root 1 0 R /Info 8 0 R >>\n%%EOF',
          'latin1'),
      ]), 'gap-trunc.pdf', 'gap-trunc.pdf');
      if (bookGapTrunc20.meta.slug !== book20.meta.slug ||
          bookGapTrunc20.meta.title !== 'A Shared Book') {
        console.log('FAIL pdf gap truncated integer',
          bookGapTrunc20.meta); fail++; }
      // Gaps inside a token are not separators within it:
      // a sign or digits split by a comment/NUL gap is not
      // a bare integer (the length stays unresolved and
      // the fake interior trailer wins, as in A5), and
      // '5 %c\n 5 0 R' is three numbers, not a reference
      // to object 5 (page one loses its contents).
      for (const bodySplitInt20 of [
          '+% c\n123', '+\0 123', '12\0 3', '12% c\n3']) {
        let splitIntOk20 = false;
        try {
          splitIntOk20 = pdf20.parsePdf(mkPdf20([
            ...base20, ...fakeTargets20,
            [42, indirectStream20(dataSigned20, 43)],
            [43, bodySplitInt20],
          ]), 'split-int.pdf').meta.slug !== book20.meta.slug;
        } catch (e) { splitIntOk20 = true; }
        if (!splitIntOk20) {
          console.log('FAIL pdf split bare integer accepted',
            JSON.stringify(bodySplitInt20)); fail++; }
      }
      const bookSplitRef20 = pdf20.parsePdf(mkPdf20(
        base20.map(([n, b]) => n === 3
          ? [n, gapPage20('5 % c\n 5 0 R')] : [n, b])),
        'split-ref.pdf', 'split-ref.pdf');
      const textSplitRef20 = bookSplitRef20.passages
        .map(x => x.en || '').join('|');
      if (textSplitRef20.includes('Hello world') ||
          !textSplitRef20.includes('Chapter two text')) {
        console.log('FAIL pdf split ref digits',
          textSplitRef20); fail++; }
      // Gap-regex backtracking (timed): a failed object
      // header after a long whitespace/comment gap used to
      // backtrack exponentially through partitions of the
      // gap (28 spaces ~1.4 s, doubling per space). The
      // manual header scan is linear: every input below is
      // far past the old hang point and must still parse
      // to book20 well inside the budget.
      const timedPdf20 = (label, bytes) => {
        const t0 = Date.now();
        const book = pdf20.parsePdf(bytes, 'timed.pdf',
          'timed.pdf');
        const ms = Date.now() - t0;
        if (ms > 2000 || book.meta.slug !== book20.meta.slug) {
          console.log('FAIL pdf timed', label, ms + 'ms',
            book.meta); fail++; }
      };
      const junkBefore20 = junk => Buffer.from(
        mkPdf20(base20).toString('latin1')
          .replace('%PDF-1.7\n', '%PDF-1.7\n' + junk), 'latin1');
      timedPdf20('failed header space gap',
        junkBefore20('1' + ' '.repeat(200000) + 'x\n'));
      timedPdf20('failed header comment gap',
        junkBefore20('1 2' + ' %c\n'.repeat(50000) + 'x\n'));
      timedPdf20('failed header mixed gap',
        junkBefore20('1' + ' \0\f\t%c\r'.repeat(50000) + 'x\n'));
      timedPdf20('digit flood',
        junkBefore20('9'.repeat(200000) + ' 0 obj\n' +
          '<< /Title (Fake) >>\nendobj\n'));
      timedPdf20('many failed headers',
        junkBefore20('1 2 x\n'.repeat(50000)));
      timedPdf20('body failed header space gap', mkPdf20([
        ...base20,
        [40, '<< /X 1 >> 9' + ' '.repeat(200000) + 'x']]));
      timedPdf20('body failed header comment gap', mkPdf20([
        ...base20,
        [40, '<< /X 1 >> 9 2' + ' %c\n'.repeat(50000) + 'x']]));
      // Legit headers with huge gaps still parse (the
      // revision applies), also timed.
      for (const [labelGapHead20, gapHead20] of [
          ['space', ' '.repeat(200000)],
          ['comments', ' %c\n'.repeat(50000)]]) {
        const t0 = Date.now();
        const bookGapHead20 = pdf20.parsePdf(Buffer.concat([
          mkPdf20(base20),
          Buffer.from('\n8' + gapHead20 + '0 obj\n' +
            '<< /Title (Gap Title) >>\nendobj\n', 'latin1'),
        ]), 'gap-head.pdf', 'gap-head.pdf');
        if (Date.now() - t0 > 2000 ||
            bookGapHead20.meta.title !== 'Gap Title') {
          console.log('FAIL pdf legit gap header',
            labelGapHead20, Date.now() - t0 + 'ms'); fail++; }
      }
      // Content tokenizer separators: NUL is PDF whitespace
      // between name/number/operator/array elements, a
      // comment ends at CR (not only LF), FF separates,
      // and a '>>' inside an inline-dict comment/string
      // does not close the dict.
      for (const [labelContent20, contentGap20, wantContent20] of [
          ['NUL separators',
            'BT\0/F1\0 12\0Tf\0[(Hello)\0-250\0(world)]\0TJ\0ET',
            'Hello world'],
          ['CR comment',
            'BT /F1 12 Tf % fake (Nope) Tj\r(Hello CR) Tj ' +
              '% tail\r(More CR) Tj ET', 'Hello CR'],
          ['CRLF comment',
            'BT /F1 12 Tf % fake\r\n(Hello CRLF) Tj ET',
            'Hello CRLF'],
          ['FF separators',
            'BT\f/F1\f12\fTf\f(Hello FF) Tj ET', 'Hello FF'],
          ['array comment before close',
            'BT /F1 12 Tf [(Hello) % c\r] TJ ET', 'Hello'],
          ['inline dict CR comment',
            'BT /F1 12 Tf /Span << /K % >> (Nope) Tj\r >> BDC ' +
              '(Dict text) Tj EMC ET', 'Dict text'],
          ['inline dict string close',
            'BT /F1 12 Tf /Span << /K (>>) >> BDC ' +
              '(Dict text) Tj EMC ET', 'Dict text'],
          ['signed numbers',
            'BT /F1 +12 Tf +72 +720 Td (Signed nums) Tj ET',
            'Signed nums'],
          ['inline image NUL EI',
            'q BI /W 1 /H 1 ID \x01\x02\0EI\0' +
              'BT /F1 12 Tf (After image) Tj ET Q',
            'After image'],
        ]) {
        const bookContent20 = pdf20.parsePdf(
          onePage20(contentGap20, helv20), 'content.pdf');
        const textContent20 = bookContent20.passages
          .map(x => x.en || '').join('|');
        if (!textContent20.includes(wantContent20) ||
            textContent20.includes('Nope')) {
          console.log('FAIL pdf content tokenizer',
            labelContent20, textContent20); fail++; }
      }
      // Timed content floods: comment/NUL/word floods stay
      // linear (token scans do not slice the rest of the
      // stream per token).
      for (const [labelFlood20, flood20] of [
          ['comments', '%c\n'.repeat(50000)],
          ['NULs', '\0'.repeat(200000)],
          ['words', 'abcd '.repeat(50000)]]) {
        const t0 = Date.now();
        const bookFlood20 = pdf20.parsePdf(onePage20(
          flood20 + 'BT /F1 12 Tf (After flood) Tj ET',
          helv20), 'flood.pdf');
        if (Date.now() - t0 > 2000 || !bookFlood20.passages
            .some(x => (x.en || '').includes('After flood'))) {
          console.log('FAIL pdf content flood', labelFlood20,
            Date.now() - t0 + 'ms'); fail++; }
      }
      // ObjStm head gaps: pairs separated by comment/NUL/FF
      // gaps (leading/trailing included) expand like the
      // plain head; VT/NBSP and non-integer tokens do not.
      const objStmGap20 = head => {
        const data = head + pageDict20;
        const comp = zlib20.deflateSync(
          Buffer.from(data, 'latin1'));
        return mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
          [7, helv20],
          [8, '<< /Title (ObjStm Gap) >>'],
          [20, '<< /Type /ObjStm /N 1 /First ' +
            Buffer.byteLength(head, 'latin1') +
            ' /Filter /FlateDecode /Length ' + comp.length +
            ' >>\nstream\n' + comp.toString('latin1') +
            '\nendstream'],
        ]);
      };
      for (const [labelHead20, head20] of [
          ['plain', '3 0 '],
          ['NUL', '3\0 0\0'],
          ['comment LF', '3 % c\n 0 % d\n '],
          ['comment CR', '3 % c\r0 % d\r'],
          ['adjacent comments', '3%c\n0%c\n'],
          ['leading gap', '\0% lead\n 3\0 0 '],
          ['FF', '3\f0\f'],
          ['mixed repeated', ' \0% c\n\0 3 \0% c\n\0 0 \0 '],
          ['signed', '+3 +0 '],
          ['fake spellings in comment',
            '3 % 99 0 trailer << /Encrypt 30 0 R >>\n 0 '],
        ]) {
        const bookHead20 = pdf20.parsePdf(
          objStmGap20(head20), 'objstm-gap.pdf');
        if (!bookHead20.passages.some(x =>
            (x.en || '').includes('Compressed page'))) {
          console.log('FAIL pdf ObjStm head gap', labelHead20,
            bookHead20.passages); fail++; }
      }
      for (const headBad20 of ['3\x0b0 ', '3\xa00 ', '3.0 0 ',
          'x 0 ', '-3 0 ']) {
        expectPdfThrow20(
          'ObjStm head ' + JSON.stringify(headBad20),
          objStmGap20(headBad20), 'no pages found');
      }
      // Two compressed objects (page + font) behind a gap
      // head: pair alignment survives the gaps.
      const headTwo20 = '3 % c\n 0 7\0 ' +
        (pageDict20.length + 1) + ' ';
      const dataTwo20 = headTwo20 + pageDict20 + '\n' + helv20;
      const compTwo20 = zlib20.deflateSync(
        Buffer.from(dataTwo20, 'latin1'));
      const bookTwo20 = pdf20.parsePdf(mkPdf20([
        [1, '<< /Type /Catalog /Pages 2 0 R >>'],
        [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
        [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
        [8, '<< /Title (ObjStm Two) >>'],
        [20, '<< /Type /ObjStm /N 2 /First ' +
          Buffer.byteLength(headTwo20, 'latin1') +
          ' /Filter /FlateDecode /Length ' + compTwo20.length +
          ' >>\nstream\n' + compTwo20.toString('latin1') +
          '\nendstream'],
      ]), 'objstm-two.pdf');
      if (!bookTwo20.passages.some(x =>
          (x.en || '').includes('Compressed page'))) {
        console.log('FAIL pdf ObjStm two-object gap head',
          bookTwo20.passages); fail++; }
      // Explicit PDF whitespace: FF/NUL separate everywhere
      // (above); VT/NBSP are token characters, not
      // separators — a header/ref/dict/trailer/content/
      // length spelling glued with them is not that
      // structure. JS \s accepted both as whitespace.
      for (const [labelSep20, sep20] of [
          ['VT', '\x0b'], ['NBSP', '\xa0']]) {
        const bookSepHead20 = pdf20.parsePdf(Buffer.concat([
          mkPdf20(base20),
          Buffer.from('\n8' + sep20 + '0' + sep20 + 'obj\n' +
            '<< /Title (Fake Title) >>\nendobj\n', 'latin1'),
        ]), 'sep.pdf', 'sep.pdf');
        if (bookSepHead20.meta.title !== 'A Shared Book') {
          console.log('FAIL pdf explicit ws header', labelSep20,
            bookSepHead20.meta.title); fail++; }
        const bookSepRef20 = pdf20.parsePdf(mkPdf20(
          base20.map(([n, b]) => n === 3
            ? [n, gapPage20('5' + sep20 + '0' + sep20 + 'R')]
            : [n, b])), 'sep-ref.pdf', 'sep-ref.pdf');
        const textSepRef20 = bookSepRef20.passages
          .map(x => x.en || '').join('|');
        if (textSepRef20.includes('Hello world') ||
            !textSepRef20.includes('Chapter two text')) {
          console.log('FAIL pdf explicit ws ref', labelSep20,
            textSepRef20); fail++; }
        const bookSepDict20 = pdf20.parsePdf(mkPdf20(
          base20.map(([n, b]) => n === 8
            ? [n, '<< /Title' + sep20 + '(Sep Title) >>']
            : [n, b])), 'sep-dict.pdf', 'sep-dict.pdf');
        if (bookSepDict20.meta.title !== 'sep-dict') {
          console.log('FAIL pdf explicit ws dict', labelSep20,
            bookSepDict20.meta.title); fail++; }
        const bookSepTrailer20 = pdf20.parsePdf(Buffer.from(
          mkPdf20(base20).toString('latin1')
            .replace('trailer\n', 'trailer' + sep20), 'latin1'),
          'sep-trailer.pdf', 'sep-trailer.pdf');
        if (bookSepTrailer20.meta.title !== 'sep-trailer' ||
            !bookSepTrailer20.passages.some(x =>
              (x.en || '').includes('Hello world'))) {
          console.log('FAIL pdf explicit ws trailer', labelSep20,
            bookSepTrailer20.meta); fail++; }
        const bookSepContent20 = pdf20.parsePdf(mkPdf20(
          base20.map(([n, b]) => n === 5
            ? [n, stream20('', 'BT /F1' + sep20 +
                '12 Tf (Hidden page) Tj ET')]
            : [n, b])), 'sep-content.pdf', 'sep-content.pdf');
        const textSepContent20 = bookSepContent20.passages
          .map(x => x.en || '').join('|');
        if (textSepContent20.includes('Hidden page') ||
            !textSepContent20.includes('Chapter two text')) {
          console.log('FAIL pdf explicit ws content', labelSep20,
            textSepContent20); fail++; }
        // /Length glued: length unresolved, the fake
        // interior boundary wins (slug differs or the fake
        // Encrypt trailer rejects), as with split bare
        // integers above.
        let sepLengthOk20 = false;
        try {
          sepLengthOk20 = pdf20.parsePdf(mkPdf20([
            ...base20, ...fakeTargets20,
            [42, '<< /Length' + sep20 + '123 >>\nstream\n' +
              dataSigned20 + '\nendstream'],
          ]), 'sep-length.pdf').meta.slug !== book20.meta.slug;
        } catch (e) { sepLengthOk20 = true; }
        if (!sepLengthOk20) {
          console.log('FAIL pdf explicit ws length', labelSep20);
          fail++; }
      }
      // FF positive controls for the same spellings: the
      // header revision applies and the length resolves.
      const bookFfHead20 = pdf20.parsePdf(Buffer.concat([
        mkPdf20(base20),
        Buffer.from('\n8\f0\fobj\n' +
          '<< /Title (FF Title) >>\nendobj\n', 'latin1'),
      ]), 'ff.pdf', 'ff.pdf');
      const bookFfLength20 = pdf20.parsePdf(mkPdf20([
        ...base20, ...fakeTargets20,
        [42, '<< /Length\f123 >>\nstream\n' +
          dataSigned20 + '\nendstream'],
      ]), 'ff-length.pdf', 'ff-length.pdf');
      if (bookFfHead20.meta.title !== 'FF Title' ||
          bookFfLength20.meta.slug !== book20.meta.slug) {
        console.log('FAIL pdf FF separator controls',
          bookFfHead20.meta.title, bookFfLength20.meta);
        fail++; }
      // ToUnicode gaps: NUL/FF between bfchar pairs and
      // CR-terminated bfrange lines still map.
      const cmapGap20 = '/CIDInit /ProcSet findresource begin ' +
        '12 dict begin begincmap 1 begincodespacerange ' +
        '<0000> <FFFF> endcodespacerange 2 beginbfchar ' +
        '<0001>\0<4E2D> <0002>\f<6587> endbfchar ' +
        '2 beginbfrange <0003> <0003> <4E2D>\r' +
        '<0004> <0004> <6587> endbfrange endcmap ' +
        'CMapName currentdict /CMap defineresource pop end end';
      const bookCmapGap20 = pdf20.parsePdf(mkPdf20(
        cid20.map(([n, b]) => n === 5
          ? [n, stream20('', 'BT /F1 12 Tf <0001000200030004> Tj ET')]
          : n === 12 ? [n, stream20('', cmapGap20)] : [n, b])),
        'cmap-gap.pdf');
      if (bookCmapGap20.passages[0].zh !== '中文中文') {
        console.log('FAIL pdf ToUnicode gaps',
          bookCmapGap20.passages); fail++; }
      // PDF blocker round: ObjStm bounds, comment/tail
      // memoization, ToUnicode/XMP linearity, arbitrary
      // tail gaps. Every flood below is timed and, where
      // the passages are book20's, slug-checked: hardening
      // must not change the content-addressed slug.
      const timedBook20 = (label, bytes, wantSlug) => {
        const t0 = Date.now();
        const book = pdf20.parsePdf(bytes, 'timed.pdf',
          'timed.pdf');
        const ms = Date.now() - t0;
        if (ms > 2000 ||
            (wantSlug && book.meta.slug !== wantSlug)) {
          console.log('FAIL pdf timed', label, ms + 'ms',
            book.meta.slug, wantSlug); fail++; }
        return book;
      };
      const objStmPlainSlug20 = pdf20.parsePdf(
        objStmGap20('3 0 '), 'objstm-plain.pdf').meta.slug;
      // ObjStm monotonic offsets: alternating 0/large
      // offsets used to copy the whole body per pair
      // (20000 pairs x 200KB). Monotonic filtering keeps
      // the partition; the page still expands.
      {
        const bodyLen20 = 200000;
        const body20 = pageDict20 +
          ' '.repeat(bodyLen20 - pageDict20.length);
        let head20 = '3 0 ';
        for (let i = 0; i < 19999; i++)
          head20 += (1000 + i) + ' ' +
            (i % 2 ? '0 ' : bodyLen20 + ' ');
        const data20 = head20 + body20;
        const comp20 = zlib20.deflateSync(
          Buffer.from(data20, 'latin1'));
        timedBook20('ObjStm non-monotonic offsets', mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
          [7, helv20],
          [8, '<< /Title (ObjStm Gap) >>'],
          [20, '<< /Type /ObjStm /N 20000 /First ' +
            Buffer.byteLength(head20, 'latin1') +
            ' /Filter /FlateDecode /Length ' + comp20.length +
            ' >>\nstream\n' + comp20.toString('latin1') +
            '\nendstream'],
        ]), objStmPlainSlug20);
      }
      // ObjStm head token cap (2N): a head padded with
      // millions of extra pairs is not tokenized whole.
      {
        const head20 = '3 0 ' + '1 0 '.repeat(2000000);
        const comp20 = zlib20.deflateSync(Buffer.from(
          head20 + pageDict20, 'latin1'));
        timedBook20('ObjStm head token flood', mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [5, stream20('', 'BT /F1 12 Tf (Compressed page) Tj ET')],
          [7, helv20],
          [8, '<< /Title (ObjStm Gap) >>'],
          [20, '<< /Type /ObjStm /N 1 /First ' +
            Buffer.byteLength(head20, 'latin1') +
            ' /Filter /FlateDecode /Length ' + comp20.length +
            ' >>\nstream\n' + comp20.toString('latin1') +
            '\nendstream'],
        ]), objStmPlainSlug20);
      }
      // ObjStm aggregate pair budget: junk containers
      // cannot each re-spend the object cap in head pairs.
      {
        const junkHead20 = '1000 0 '.repeat(200000);
        const junkComp20 = zlib20.deflateSync(Buffer.from(
          junkHead20 + '<< >>', 'latin1'));
        const junkObjs20 = [...base20];
        for (let i = 0; i < 10; i++)
          junkObjs20.push([50 + i,
            '<< /Type /ObjStm /N 200000 /First ' +
            Buffer.byteLength(junkHead20, 'latin1') +
            ' /Filter /FlateDecode /Length ' +
            junkComp20.length + ' >>\nstream\n' +
            junkComp20.toString('latin1') + '\nendstream']);
        timedPdf20('ObjStm aggregate pairs', mkPdf20(junkObjs20));
      }
      // Comment tail flood: fake 'endstream' spellings
      // inside one long comment line each used to rescan
      // the line to its end (quadratic). The comment scan
      // is memoized per line; the real tail still wins.
      timedPdf20('endstream comment flood', mkPdf20([
        ...base20,
        [42, '<< >>\nstream\n' +
          'endstream %'.repeat(20000) +
          '\nxyz\nendstream'],
      ]));
      // Tail-gap length candidates: 20000 indirect-length
      // revisions landing at distinct offsets inside one
      // 200KB whitespace gap before 'endstream'. Exact
      // memoization alone would still rescan the gap
      // remainder per candidate; the interval cache
      // resolves each in O(log n).
      {
        const data42 = 'x'.repeat(100);
        const objs20 = [...base20,
          [42, '<< /Length 43 0 R >>\nstream\n' + data42 +
            ' '.repeat(200000) + '\nendstream']];
        for (let i = 0; i < 20000; i++)
          objs20.push([43, String(data42.length + i * 10)]);
        timedPdf20('tail gap length candidates',
          mkPdf20(objs20));
      }
      // Tail candidates in decreasing file order across
      // distinct gaps: recording each gap interval must
      // not shift a flat sorted array per insert.
      {
        const unit20 = ' '.repeat(100) + 'endstream\nendobj\n';
        const objs20 = [...base20,
          [42, '<< /Length 43 0 R >>\nstream\n' +
            unit20.repeat(50000) + '\nendstream']];
        for (let i = 49999; i >= 0; i--)
          objs20.push([43, String(unit20.length * i + 50)]);
        timedPdf20('tail gap decreasing candidates',
          mkPdf20(objs20));
      }
      // Indirect-length candidate aggregate: many streams
      // naming one much-revised length object must not
      // multiply streams x revisions tail checks.
      {
        const objs20 = [...base20];
        for (let i = 0; i < 2000; i++)
          objs20.push([100 + i,
            '<< /Length 43 0 R >>\nstream\n' +
            'x'.repeat(50) + '\nendstream']);
        for (let i = 0; i < 20000; i++)
          objs20.push([43, '1']);
        timedPdf20('length candidate aggregate',
          mkPdf20(objs20));
      }
      // Fallback stream-end search: many streams with a
      // stated length but no 'endstream' after them must
      // not each rescan to EOF.
      {
        const objs20 = [...base20];
        for (let i = 0; i < 10000; i++)
          objs20.push([100 + i,
            '<< /Length 10 >>\nstream\n' + 'x'.repeat(50)]);
        timedPdf20('no-endstream stream flood',
          mkPdf20(objs20));
      }
      // Arbitrary tail gap, legit: a validated indirect
      // length landing before a multi-KB whitespace/
      // comment gap (and another after 'endstream') is
      // trusted, so the fake endstream+endobj+trailer
      // inside the data never scans as structure. The
      // old 1024-byte bound rejected this tail.
      {
        const data42 = 'x\nendstream\nendobj\ntrailer\n' +
          '<< /Root 1 0 R /Encrypt 30 0 R >>\n' +
          'y'.repeat(100);
        const bookTailGap20 = pdf20.parsePdf(mkPdf20([
          ...base20,
          [42, '<< /Length 43 0 R >>\nstream\n' + data42 +
            ' \n% tail gap\n'.repeat(1000) + 'endstream' +
            ' % after endstream\n'.repeat(1000)],
          [43, String(data42.length)],
        ]), 'tail-gap.pdf', 'tail-gap.pdf');
        if (bookTailGap20.meta.slug !== book20.meta.slug) {
          console.log('FAIL pdf arbitrary tail gap',
            bookTailGap20.meta); fail++; }
      }
      // ToUnicode linearity: unclosed section floods used
      // to rescan to end-of-stream per header.
      {
        const cmapFlood20 = cmap20 + ' beginbfchar'.repeat(50000) +
          ' beginbfrange'.repeat(50000);
        const bookFloodCmap20 = timedBook20(
          'ToUnicode section flood', mkPdf20(cid20.map(
            ([n, b]) => n === 12
              ? [n, stream20('', cmapFlood20)] : [n, b])),
          cidBook20.meta.slug);
        if (bookFloodCmap20.passages[0].zh !== '中文') {
          console.log('FAIL pdf ToUnicode flood text',
            bookFloodCmap20.passages); fail++; }
      }
      // ToUnicode aggregate assignments: ranges
      // re-expanding over already-mapped codes are
      // budgeted, not multiplied per line.
      timedBook20('ToUnicode range re-expansion', mkPdf20(
        cid20.map(([n, b]) => n === 12
          ? [n, stream20('', cmap20 +
              ' 1 beginbfrange <0003> <EFFF> <4E2D> ' +
              'endbfrange'.repeat(2000))]
          : [n, b])), cidBook20.meta.slug);
      // CMap gaps + order + codespace: comment gaps
      // between every token, a destination array spanning
      // lines/comments, a later bfchar overriding an
      // earlier bfrange, and a 2-byte codespace mapping
      // only low codes on a simple font (code width from
      // the codespace, not the largest mapped code).
      {
        const cmapOrder20 =
          'begincmap 1 begincodespacerange <0000> % cs\n' +
          '<FFFF> endcodespacerange ' +
          '1 beginbfrange <0001> % lo\n<0002> [\n' +
          '<4E2D> % first\n<6587>\n] endbfrange ' +
          '1 beginbfchar <0002> % override\n<4E2D> ' +
          'endbfchar endcmap';
        const bookOrder20 = pdf20.parsePdf(mkPdf20([
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
          [3, page20(5)],
          [5, stream20('',
            'BT /F1 12 Tf <00010002> Tj ET')],
          [7, '<< /Type /Font /Subtype /Type1 ' +
            '/BaseFont /Helvetica /ToUnicode 12 0 R >>'],
          [8, '<< /Title (CMap Order) >>'],
          [12, stream20('', cmapOrder20)],
        ]), 'cmap-order.pdf');
        if (bookOrder20.passages[0].zh !== '中中' ||
            bookOrder20.meta.note.includes('glyphs')) {
          console.log('FAIL pdf CMap gaps/order/codespace',
            bookOrder20.passages, bookOrder20.meta.note);
          fail++; }
      }
      // CMap astral destination increment: a surrogate-
      // pair destination increments to the next code
      // point, not a corrupted pair.
      {
        const cmapAstral20 = 'begincmap ' +
          '1 begincodespacerange <0000> <FFFF> ' +
          'endcodespacerange 1 beginbfrange ' +
          '<0001> <0002> <D83DDE00> endbfrange endcmap';
        const bookAstral20 = pdf20.parsePdf(mkPdf20(
          cid20.map(([n, b]) => n === 12
            ? [n, stream20('', cmapAstral20)] : [n, b])),
          'cmap-astral.pdf');
        const textAstral20 = bookAstral20.passages
          .map(x => x.en || x.zh || '').join('|');
        if (!textAstral20.includes('\u{1F600}\u{1F601}')) {
          console.log('FAIL pdf CMap astral range',
            textAstral20); fail++; }
      }
      // Shared font/CMap across many pages parses once.
      {
        let cmapShared20 = 'begincmap ' +
          '1 begincodespacerange <0000> <FFFF> ' +
          'endcodespacerange 20000 beginbfchar ';
        for (let i = 1; i <= 20000; i++)
          cmapShared20 += '<' +
            i.toString(16).padStart(4, '0') + '> <' +
            (0x4e00 + i).toString(16) + '> ';
        cmapShared20 += 'endbfchar endcmap';
        const sharedObjs20 = [
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [7, '<< /Type /Font /Subtype /Type0 ' +
            '/BaseFont /Fake /Encoding /Identity-H ' +
            '/ToUnicode 12 0 R >>'],
          [8, '<< /Title (Shared CMap) >>'],
          [12, stream20('', cmapShared20)],
        ];
        const kids20 = [];
        for (let i = 0; i < 200; i++) {
          kids20.push((100 + i) + ' 0 R');
          sharedObjs20.push([100 + i, page20(1000 + i)]);
          sharedObjs20.push([1000 + i, stream20('',
            'BT /F1 12 Tf <' +
            (i + 1).toString(16).padStart(4, '0') +
            '> Tj ET')]);
        }
        sharedObjs20.push([2, '<< /Type /Pages /Kids [' +
          kids20.join(' ') + '] /Count 200 >>']);
        const bookShared20 = timedBook20(
          'shared ToUnicode across pages',
          mkPdf20(sharedObjs20), null);
        if (bookShared20.passages.length !== 200) {
          console.log('FAIL pdf shared CMap pages',
            bookShared20.passages.length); fail++; }
      }
      // XMP linearity: '<dc:title>' flood with no rdf:li
      // used to rescan to end-of-stream per title.
      timedPdf20('XMP title flood', mkPdf20(base20.map(
        ([n, b]) => n === 1
          ? [n, '<< /Type /Catalog /Pages 2 0 R ' +
              '/Outlines 9 0 R /Metadata 40 0 R >>']
          : n === 8 ? [n, '<< >>'] : [n, b]).concat([
        [40, stream20('', '<dc:title>'.repeat(50000))],
      ])));
      // XMP forms: rdf:li with entities, dc:creator
      // CDATA, direct text, and attribute spelling fill
      // title/author when Info is empty; slug unchanged.
      {
        const xmpObjs20 = xmp => mkPdf20(base20.map(
          ([n, b]) => n === 1
            ? [n, '<< /Type /Catalog /Pages 2 0 R ' +
                '/Outlines 9 0 R /Metadata 40 0 R >>']
            : n === 8 ? [n, '<< >>'] : [n, b]).concat([
          [40, stream20('', xmp)],
        ]));
        const bookXmp20 = pdf20.parsePdf(xmpObjs20(
          '<x:xmpmeta><rdf:RDF><rdf:Description>' +
          '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">' +
          'Tom &amp; Jerry &#8212; Tales</rdf:li></rdf:Alt>' +
          '</dc:title><dc:creator><rdf:Seq><rdf:li>' +
          '<![CDATA[Ann Author]]></rdf:li></rdf:Seq>' +
          '</dc:creator></rdf:Description></rdf:RDF>' +
          '</x:xmpmeta>'), 'xmp.pdf', 'xmp.pdf');
        const bookXmpAttr20 = pdf20.parsePdf(xmpObjs20(
          '<rdf:Description dc:title="Attr Title" ' +
          'dc:creator="Attr Author"/>'),
          'xmp-attr.pdf', 'xmp-attr.pdf');
        const bookXmpDirect20 = pdf20.parsePdf(xmpObjs20(
          '<dc:title>Direct Title</dc:title>'),
          'xmp-direct.pdf', 'xmp-direct.pdf');
        if (bookXmp20.meta.title !== 'Tom & Jerry — Tales' ||
            bookXmp20.meta.author !== 'Ann Author' ||
            bookXmp20.meta.slug !== book20.meta.slug ||
            bookXmpAttr20.meta.title !== 'Attr Title' ||
            bookXmpAttr20.meta.author !== 'Attr Author' ||
            bookXmpDirect20.meta.title !== 'Direct Title') {
          console.log('FAIL pdf XMP forms', bookXmp20.meta,
            bookXmpAttr20.meta, bookXmpDirect20.meta);
          fail++; }
      }
      // PDF blocker round 2: overflow EOF watermark +
      // byte budgets, gap-cache byte budget with
      // revisions-before candidates, XMP liGt/CDATA
      // memoization, inline-font cache + Differences cap.
      // Every flood is timed and slug-checked where the
      // passages are book20's.
      // endstreamOverflow: >1M occurrences clustered
      // before 3000 lying-length streams with no
      // 'endstream' after them and a 1MB tail. Discarding
      // the recorded positions on overflow made each
      // fallback search indexOf-scan to EOF (the
      // examination budget never counted those bytes);
      // keeping the prefix + the EOF watermark + the
      // scan byte budget makes the rest O(1).
      {
        const objs20 = [...base20,
          [40, '<< /X (' + 'endstream'.repeat(1010000) +
            ') >>']];
        for (let i = 0; i < 3000; i++)
          objs20.push([100 + i,
            '<< /Length 10 >>\nstream\n' + 'x'.repeat(50)]);
        timedPdf20('endstream overflow EOF watermark',
          Buffer.concat([mkPdf20(objs20),
            Buffer.from(' '.repeat(1000000), 'latin1')]));
      }
      // Gap-cache byte budget / revisions-before: 20000
      // length revisions BEFORE the stream, examined
      // newest-first at decreasing offsets inside one
      // 200KB whitespace gap (invalid tails), the oldest
      // revision the valid length past the gap. Each
      // candidate used to rescan its gap suffix
      // (quadratic); interval jump-ahead scans each only
      // to the next recorded start, and the byte budget
      // bounds the same rescans when the interval cap
      // refuses recording. The valid length must still
      // win over the fake endstream+trailer in the data.
      {
        const data20 = 'x\nendstream\nendobj\ntrailer\n' +
          '<< /Root 1 0 R /Encrypt 30 0 R >>\n' +
          'y'.repeat(100);
        const gapLen20 = 200000;
        const objs20 = [...base20,
          [43, String(data20.length + gapLen20 + 3)]];
        for (let i = 1; i <= 20000; i++)
          objs20.push([43, String(data20.length + i * 10)]);
        objs20.push([42, '<< /Length 43 0 R >>\nstream\n' +
          data20 + ' '.repeat(gapLen20) +
          'xyz\nendstream']);
        timedPdf20('gap candidates revisions-before',
          mkPdf20(objs20));
      }
      // XMP liGt/CDATA memoization: a title flood sharing
      // one unterminated '<rdf:li' (no '>' to EOF), one
      // unterminated CDATA inside rdf:li, and direct
      // unterminated CDATA titles each used to rescan to
      // end-of-stream per title.
      {
        const xmpFlood20 = xmp => mkPdf20(base20.map(
          ([n, b]) => n === 1
            ? [n, '<< /Type /Catalog /Pages 2 0 R ' +
                '/Outlines 9 0 R /Metadata 40 0 R >>']
            : n === 8 ? [n, '<< >>'] : [n, b]).concat([
          [40, stream20('', xmp)],
        ]));
        timedPdf20('XMP liGt flood', xmpFlood20(
          '<dc:title>'.repeat(50000) + '<rdf:li' +
          'a'.repeat(200000)));
        timedPdf20('XMP CDATA li flood', xmpFlood20(
          '<dc:title>'.repeat(50000) +
          '<rdf:li><![CDATA[' + ' '.repeat(200000)));
        timedPdf20('XMP CDATA direct flood', xmpFlood20(
          ('<dc:title><![CDATA[' + ' '.repeat(5000))
            .repeat(1000) + 'a'.repeat(100000)));
      }
      // Differences cap: a million junk entries past the
      // byte codes are neither materialized nor mapped,
      // and a reset past the cap is ignored (the mapping
      // already read stands); a reset within the cap
      // still applies.
      {
        const diffFont20 = diffs =>
          '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding << ' +
          '/Differences [' + diffs + '] >> >>';
        const bookDiffFlood20 = timedBook20(
          'Differences flood cap', onePage20(
            'BT /F1 12 Tf (a) Tj ET',
            diffFont20('97 /alpha' +
              ' /beta'.repeat(1000000) + ' 97 /omega')),
          null);
        const bookDiffReset20 = pdf20.parsePdf(onePage20(
          'BT /F1 12 Tf (a) Tj ET',
          diffFont20('97 /alpha' + ' /beta'.repeat(3000) +
            ' 97 /omega')), 'diff-reset.pdf');
        if (!bookDiffFlood20.passages.some(x =>
              (x.en || '').includes('α')) ||
            bookDiffFlood20.passages.some(x =>
              (x.en || '').includes('ω')) ||
            !bookDiffReset20.passages.some(x =>
              (x.en || '').includes('ω'))) {
          console.log('FAIL pdf Differences cap',
            bookDiffFlood20.passages,
            bookDiffReset20.passages); fail++; }
      }
      // Inline font cache: 3000 pages inheriting one
      // resources dict whose inline font carries an
      // 8000-entry Differences array. Inline fonts have
      // no object number, so they used to re-parse per
      // page (pages x dict size); the resources identity
      // token parses them once.
      {
        const inlineFont20 =
          '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding << ' +
          '/Differences [97 /alpha' +
          ' /beta'.repeat(8000) + '] >> >>';
        const objs20 = [
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [8, '<< /Title (Inline Font Book) >>'],
        ];
        const kids20 = [];
        for (let i = 0; i < 3000; i++) {
          kids20.push((100 + i) + ' 0 R');
          objs20.push([100 + i,
            '<< /Type /Page /Parent 2 0 R /Contents ' +
            (10000 + i) + ' 0 R >>']);
          objs20.push([10000 + i, stream20('',
            'BT /F1 12 Tf (Page' + i + ' a) Tj ET')]);
        }
        objs20.push([2, '<< /Type /Pages /Kids [' +
          kids20.join(' ') + '] /Count 3000 ' +
          '/Resources << /Font << /F1 ' + inlineFont20 +
          ' >> >> >>']);
        const bookInline20 = timedBook20(
          'inline font shared resources',
          mkPdf20(objs20), null);
        if (bookInline20.passages.length !== 3000 ||
            !bookInline20.passages.some(x =>
              (x.en || '').includes('2999 α'))) {
          console.log('FAIL pdf inline font cache',
            bookInline20.passages.length,
            bookInline20.passages[2999]); fail++; }
      }
      // PDF blocker round 3: shared indirect Resources
      // identity, comment-interior candidate jump-ahead,
      // overflow examination budget + budget degrade for
      // indirect /Length. Timed and slug-checked as above.
      // Shared indirect Resources: every page names the
      // same resources object (the usual producer layout)
      // instead of inheriting an inline dict. A fresh
      // identity token per page re-parsed the inline
      // font's 8000-entry Differences on all 3000 pages;
      // the token is keyed by the target object revision.
      {
        const sharedInlineFont20 =
          '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding << ' +
          '/Differences [97 /alpha' +
          ' /beta'.repeat(8000) + '] >> >>';
        const objs20 = [
          [1, '<< /Type /Catalog /Pages 2 0 R >>'],
          [8, '<< /Title (Shared Indirect Book) >>'],
          [9, '<< /Font << /F1 ' + sharedInlineFont20 +
            ' >> >>'],
        ];
        const kids20 = [];
        for (let i = 0; i < 3000; i++) {
          kids20.push((100 + i) + ' 0 R');
          objs20.push([100 + i,
            '<< /Type /Page /Parent 2 0 R /Contents ' +
            (10000 + i) + ' 0 R /Resources 9 0 R >>']);
          objs20.push([10000 + i, stream20('',
            'BT /F1 12 Tf (Page' + i + ' a) Tj ET')]);
        }
        objs20.push([2, '<< /Type /Pages /Kids [' +
          kids20.join(' ') + '] /Count 3000 >>']);
        const bookSharedRes20 = timedBook20(
          'shared indirect resources',
          mkPdf20(objs20), null);
        if (bookSharedRes20.passages.length !== 3000 ||
            !bookSharedRes20.passages.some(x =>
              (x.en || '').includes('2999 α'))) {
          console.log('FAIL pdf shared indirect resources',
            bookSharedRes20.passages.length,
            bookSharedRes20.passages[2999]); fail++; }
      }
      // Comment-interior candidates: the newest length
      // revision lands on a '%' inside the stream data,
      // recording that comment; 20000 older revisions
      // land at decreasing offsets in its 200KB interior
      // whitespace, and the oldest is the valid length
      // past a fake endstream+endobj+trailer. Interior
      // candidates used to rescan the whitespace suffix
      // each (the recorded region merges the run away),
      // burning the gap byte budget so the valid length
      // tail-checked false and the fake trailer hijacked
      // the book as encrypted. Recorded interior
      // whitespace runs jump instead.
      {
        const prefixComment20 = 'x' + hijack20 + '%';
        const dataComment20 = prefixComment20 +
          ' '.repeat(200000) + '\nxyz';
        const objs20 = [...base20, ...fakeTargets20,
          [43, String(dataComment20.length)]];
        for (let i = 1; i <= 20000; i++)
          objs20.push([43,
            String(prefixComment20.length + i * 10)]);
        objs20.push([43,
          String(prefixComment20.length - 1)]);
        objs20.push([42, '<< /Length 43 0 R >>\nstream\n' +
          dataComment20 + '\nendstream']);
        timedPdf20('comment-interior length candidates',
          mkPdf20(objs20));
      }
      // Overflow examination budget: >1M 'endstream'
      // occurrences before the stream push its fallback
      // search into unrecorded (overflow) territory,
      // where 500000 fake 'endstreamx' spellings precede
      // a fake trailer and the real boundary. The
      // examination budget (800000) was charged twice per
      // fake, so the search gave up at 400000, the lying
      // direct length truncated the stream, and the fake
      // trailer scanned as structure.
      {
        const dataOverflow20 =
          'endstreamx'.repeat(500000) +
          '\ntrailer\n<< /Root 30 0 R /Encrypt 30 0 R >>\ny';
        timedPdf20('endstream overflow examination budget',
          mkPdf20([...base20, ...fakeTargets20,
            [40, '<< /X (' + 'endstream'.repeat(1010000) +
              ') >>'],
            [42, '<< /Length 10 >>\nstream\n' +
              dataOverflow20 + '\nendstream']]));
      }
      // Budget degrade, indirect /Length: a junk stream
      // whose fallback search examines 810000 fakes
      // spends the whole examination budget before the
      // real content stream, whose length object sits
      // after it. The content stream's fallback then
      // finds no boundary — a budget cut, not proof of
      // truncation — so it degrades (empty this pass,
      // length object still collected) and the outer
      // resolution pins the real boundary, instead of
      // throwing the whole book unterminated.
      {
        const dataBudget20 =
          'BT /F1 12 Tf 72 720 Td [(Hello) -250 (world)] ' +
          'TJ 0 -28 Td (Second para-) Tj ' +
          '0 -14 Td (graph continues.) Tj ET';
        const objs20 = [];
        for (const [n, b] of base20) {
          if (n === 5)
            objs20.push([42, '<< /Length 10 >>\nstream\n' +
              'endstreamx'.repeat(810000) + '\nendstream']);
          objs20.push(n === 5
            ? [5, '<< /Length 43 0 R >>\nstream\n' +
                dataBudget20 + '\nendstream']
            : [n, b]);
        }
        objs20.push([43, String(dataBudget20.length)]);
        timedPdf20('budget degrade indirect length',
          mkPdf20(objs20));
      }
      // PDF blocker round 4: /Font dict + /Encoding
      // object identity. The resources token (rounds
      // 2-3) only sees sharing at the resources node;
      // pages with distinct resources dicts may still
      // share the /Font dict below them, and distinct
      // font dicts may share one /Encoding object.
      // Every flood is timed (2 s budget) and checked
      // for its decoded text; the many-entries variant
      // keeps book20's passages, so it is slug-checked
      // against book20 as well.
      {
        const encFlood20 =
          '<< /Type /Encoding /Differences [97 /alpha' +
          ' /beta'.repeat(8000) + '] >>';
        const fontEncRef20 =
          '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding 9 0 R >>';
        const fontEncInline20 =
          '<< /Type /Font /Subtype /Type1 ' +
          '/BaseFont /Helvetica /Encoding ' +
          encFlood20 + ' >>';
        const cachePages20 = (resourcesFor, extra) => {
          const objs20 = [
            [1, '<< /Type /Catalog /Pages 2 0 R >>'],
            [8, '<< /Title (Cache Book) >>'],
            ...extra,
          ];
          const kids20 = [];
          for (let i = 0; i < 3000; i++) {
            kids20.push((100 + i) + ' 0 R');
            objs20.push([100 + i,
              '<< /Type /Page /Parent 2 0 R /Contents ' +
              (10000 + i) + ' 0 R /Resources ' +
              resourcesFor(i) + ' >>']);
            objs20.push([10000 + i, stream20('',
              'BT /F1 12 Tf (Page' + i + ' a) Tj ET')]);
          }
          objs20.push([2, '<< /Type /Pages /Kids [' +
            kids20.join(' ') + '] /Count 3000 >>']);
          return mkPdf20(objs20);
        };
        const checkCache20 = (label, book) => {
          if (book.passages.length !== 3000 ||
              !book.passages.some(x =>
                (x.en || '').includes('2999 α'))) {
            console.log('FAIL pdf', label,
              book.passages.length,
              book.passages[2999]); fail++; }
        };
        // R1: own inline resources per page, one shared
        // indirect /Font dict holding an inline font
        // with an 8000-entry Differences. Distinct
        // resources tokens re-scanned the /Font dict and
        // re-parsed the font on all 3000 pages; the
        // /Font dict object revision is the cache key.
        checkCache20('R1 shared Font dict', timedBook20(
          'R1 shared Font dict inline resources',
          cachePages20(() => '<< /Font 9 0 R >>',
            [[9, '<< /F1 ' + fontEncInline20 + ' >>']]),
          null));
        // R1b: own indirect resources object per page,
        // same shared /Font dict.
        {
          const extra20 =
            [[9, '<< /F1 ' + fontEncInline20 + ' >>']];
          for (let i = 0; i < 3000; i++)
            extra20.push([20000 + i, '<< /Font 9 0 R >>']);
          checkCache20('R1b shared Font dict',
            timedBook20(
              'R1b shared Font dict indirect resources',
              cachePages20(i => (20000 + i) + ' 0 R',
                extra20),
              null));
        }
        // C1: own inline resources + inline font per
        // page, one shared indirect /Encoding object.
        // No shared node above the encoding, so its
        // Differences re-parsed per page; the encoding
        // object revision is the cache key.
        checkCache20('C1 shared Encoding', timedBook20(
          'C1 shared Encoding inline fonts',
          cachePages20(
            () => '<< /Font << /F1 ' + fontEncRef20 +
              ' >> >>',
            [[9, encFlood20]]),
          null));
        // R3: own indirect resources object per page,
        // inline font, shared /Encoding object.
        {
          const extra20 = [[9, encFlood20]];
          for (let i = 0; i < 3000; i++)
            extra20.push([20000 + i,
              '<< /Font << /F1 ' + fontEncRef20 +
              ' >> >>']);
          checkCache20('R3 shared Encoding',
            timedBook20(
              'R3 shared Encoding indirect resources',
              cachePages20(i => (20000 + i) + ' 0 R',
                extra20),
              null));
        }
        // C1b: inline encoding per font naming one
        // shared indirect /Differences array object.
        checkCache20('C1b shared Differences',
          timedBook20(
            'C1b shared indirect Differences',
            cachePages20(
              () => '<< /Font << /F1 ' +
                '<< /Type /Font /Subtype /Type1 ' +
                '/BaseFont /Helvetica /Encoding ' +
                '<< /Differences 9 0 R >> >> >> >>',
              [[9, '[97 /alpha' +
                ' /beta'.repeat(8000) + ']']]),
            null));
        // Slug: book20's pages naming one /Font dict
        // with 3000 extra font entries, every entry
        // naming one shared /Encoding object. Parsing
        // the entries must not re-parse the encoding
        // per entry, and the passages (hence the
        // content-addressed slug) are book20's.
        {
          const entries20 = ['/F1 ' + helv20];
          for (let i = 0; i < 3000; i++)
            entries20.push('/G' + i +
              ' << /Type /Font /Subtype /Type1 ' +
              '/BaseFont /Helvetica ' +
              '/Encoding 40 0 R >>');
          timedBook20(
            'font entries shared Encoding slug',
            mkPdf20(base20.map(([n, b]) =>
              n === 3 || n === 4
                ? [n, '<< /Type /Page /Parent 2 0 R ' +
                    '/Contents ' + (n + 2) + ' 0 R ' +
                    '/Resources << /Font 41 0 R >> >>']
                : [n, b]).concat([
              [40, encFlood20],
              [41, '<< ' + entries20.join(' ') + ' >>'],
            ])),
            book20.meta.slug);
        }
        // Identity, not text: distinct /Encoding
        // objects, distinct /Font dict objects, and
        // distinct indirect /Differences arrays with
        // different mappings must never merge in the
        // caches above (97 -> alpha on page 1, omega
        // on page 2 in every variant).
        {
          const twoPage20 = (res3, res4, extra) =>
            pdf20.parsePdf(mkPdf20([
              [1, '<< /Type /Catalog /Pages 2 0 R >>'],
              [2, '<< /Type /Pages /Kids [3 0 R 4 0 R] ' +
                '/Count 2 >>'],
              [3, '<< /Type /Page /Parent 2 0 R ' +
                '/Contents 5 0 R /Resources ' + res3 +
                ' >>'],
              [4, '<< /Type /Page /Parent 2 0 R ' +
                '/Contents 6 0 R /Resources ' + res4 +
                ' >>'],
              [5, stream20('', 'BT /F1 12 Tf (a) Tj ET')],
              [6, stream20('', 'BT /F1 12 Tf (a) Tj ET')],
              [8, '<< /Title (Identity Book) >>'],
              ...extra,
            ]), 'identity.pdf');
          const fontOf20 = enc =>
            '<< /Type /Font /Subtype /Type1 ' +
            '/BaseFont /Helvetica /Encoding ' + enc +
            ' >>';
          const alphaOmega20 = book =>
            book.passages.length === 2 &&
            book.passages[0].en === 'α' &&
            book.passages[1].en === 'ω';
          if (!alphaOmega20(twoPage20(
                '<< /Font << /F1 ' + fontOf20('9 0 R') +
                  ' >> >>',
                '<< /Font << /F1 ' + fontOf20('10 0 R') +
                  ' >> >>',
                [[9, '<< /Differences [97 /alpha] >>'],
                 [10, '<< /Differences [97 /omega] >>']])) ||
              !alphaOmega20(twoPage20(
                '<< /Font 9 0 R >>', '<< /Font 10 0 R >>',
                [[9, '<< /F1 ' + fontOf20(
                    '<< /Differences [97 /alpha] >>') +
                    ' >>'],
                 [10, '<< /F1 ' + fontOf20(
                    '<< /Differences [97 /omega] >>') +
                    ' >>']])) ||
              !alphaOmega20(twoPage20(
                '<< /Font << /F1 ' + fontOf20(
                    '<< /Differences 9 0 R >>') +
                  ' >> >>',
                '<< /Font << /F1 ' + fontOf20(
                    '<< /Differences 10 0 R >>') +
                  ' >> >>',
                [[9, '[97 /alpha]'],
                 [10, '[97 /omega]']]))) {
            console.log('FAIL pdf cache identity');
            fail++; }
        }
      }
      // Differences indirect-int flood: thousands of
      // resets naming one gap-flooded integer object.
      // The int cache resolves it once; rescanning its
      // 200KB gap per entry is quadratic.
      {
        const bookDiffIntFlood20 = timedBook20(
          'Differences indirect int flood', onePage20(
            'BT /F1 12 Tf (ac) Tj ET',
            '<< /Type /Font /Subtype /Type1 ' +
            '/BaseFont /Helvetica /Encoding << ' +
            '/Differences [97 /alpha' +
            ' 9 0 R /beta'.repeat(4000) + '] >> >>',
            [[9, ' '.repeat(200000) + '99']]),
          null);
        if (!bookDiffIntFlood20.passages.some(x =>
              (x.en || '').includes('αβ'))) {
          console.log('FAIL pdf Differences indirect int flood',
            bookDiffIntFlood20.passages); fail++; }
      }
      // 9. isPrivateUrl spellings: trailing-dot localhost /
      // .local, fe80::/10 in full, ::, IPv4-compatible /
      // mapped / translated / NAT64 / 6to4 embeddings, and
      // non-dotted numeric hosts (decimal/hex/octal/short
      // forms) — each refused as a deep-link target AND as
      // a redirect final from a public typed URL.
      const privateSpellings20 = [
        'localhost.', 'foo.localhost.', 'printer.local.',
        'local.', '[fe80::1]', '[fe81::1]', '[fea0::1]',
        '[febf:ffff::1]', '[::]', '[::1]',
        '[0:0:0:0:0:0:0:1]', '[::127.0.0.1]',
        '[::10.0.0.1]', '[::ffff:127.0.0.1]',
        '[::ffff:192.168.1.1]', '[::ffff:0:127.0.0.1]',
        '[::ffff:c612:1]', '[::ffff:e000:1]',
        '[64:ff9b::a9fe:a9fe]', '[2002:7f00:1::]',
        '[fd00::1]', '[fc00::1]',
        'localhost.localdomain', 'localhost.localdomain.',
        'foo.localhost.localdomain', 'broadcasthost',
        'broadcasthost.', 'ip6-localhost', 'ip6-localhost.',
        '[fec0::1]', '[feff::1]', '[fec0:ffff::1]',
        '[64:ff9b:1::7f00:1]', '[64:ff9b:1::a9fe:a9fe]',
        '[64:ff9b:1:0:0:0:808:808]',
        'home.arpa', 'router.home.arpa', 'router.home.arpa.',
        'internal', 'service.internal', 'service.internal.',
        '[ff02::1]', '[ff05::1]', '[ffff::1]',
        '[2001:2::1]', '[2001:2:0:ffff::1]',
        '2130706433', '0x7f000001', '017700000001',
        '127.1', '127.0.1', '0x7f.1', '0177.0.0.1',
        '3232235521', '2852039166', '0', '0x0',
        '192.168.1', '10.1', '169.254.169.254.',
        'user@2130706433', 'example.com@127.0.0.1',
      ];
      const publicSpellings20 = [
        'example.com', 'example.com.', '8.8.8.8',
        '134744072', '0x08080808', '[::ffff:8.8.8.8]',
        '[::8.8.8.8]', '[2606:4700:4700::1111]',
        'fc.example.com', 'localhost.example.com',
        'example.local.com', '123.example.com',
        '[64:ff9b::808:808]',
        'broadcasthost.example.com',
        'ip6-localhost.example.com',
        'localhost.localdomain.example.com',
        'home.arpa.example.com', 'internal.example.com',
        'example.internal.com',
        'notbroadcasthost', '[2001:4860:4860::8888]',
        '[2001:2:1::1]',
      ];
      for (const host of privateSpellings20) {
        const target = 'https://' + host + '/pack';
        if (!rt20.isPrivateUrl(target) ||
            !rt20.augmentFetchRefusal(target) ||
            !finalCheck20(target)) {
          console.log('FAIL private spelling', host); fail++; }
      }
      for (const host of publicSpellings20) {
        const target = 'https://' + host + '/pack';
        if (rt20.isPrivateUrl(target) ||
            rt20.augmentFetchRefusal(target) !== null ||
            finalCheck20(target) !== null) {
          console.log('FAIL public spelling', host); fail++; }
      }
      // Redirect variants: non-http(s) finals refuse even
      // from a typed private target; a typed private numeric
      // target may still redirect within private (the typed
      // host is the reader's choice); loopback spellings
      // classify as loopback for the install exemption and
      // its redirect policy, private non-loopback does not.
      if (!finalCheck20('file:///etc/passwd') ||
          !rt20.augmentFinalUrlCheck('http://127.0.0.1/pack')(
            'file:///etc/passwd') ||
          rt20.augmentFinalUrlCheck('http://2130706433:9/pack')(
            'http://127.0.0.1:9/other') !== null ||
          !rt20.isLoopbackUrl('http://localhost.:8080/') ||
          !rt20.isLoopbackUrl('http://2130706433:8080/') ||
          !rt20.isLoopbackUrl('http://[::ffff:127.0.0.1]/') ||
          rt20.isLoopbackUrl('http://192.168.1.1/') ||
          rt20.isLoopbackUrl('http://[64:ff9b::7f00:1]/') ||
          !rt20.isLoopbackUrl(
            'http://localhost.localdomain:8080/') ||
          !rt20.isLoopbackUrl('http://ip6-localhost:8080/') ||
          rt20.isLoopbackUrl('http://broadcasthost/') ||
          rt20.isLoopbackUrl('http://[fec0::1]/') ||
          rt20.isLoopbackUrl('http://router.home.arpa/') ||
          rt20.isLoopbackUrl('http://service.internal/') ||
          rt20.isLoopbackUrl('http://[ff02::1]/') ||
          rt20.isLoopbackUrl('http://[2001:2::1]/') ||
          rt20.isLoopbackUrl('http://[64:ff9b:1::7f00:1]/') ||
          rt20.deepLinkFinalUrlCheck('http://localhost:8080/x')(
            'http://2130706433:8080/x') !== null ||
          !rt20.deepLinkFinalUrlCheck('http://localhost:8080/x')(
            'http://192.168.1.1/x')) {
        console.log('FAIL redirect spelling variants'); fail++; }
      console.log('INFO build20 pdf/augmentation units checked');
      console.log('INFO build17 repair/merge/alignment units',
        'worst py drift', worst17.toFixed(3),
        'en drift p90', enP90_17.toFixed(3),
        'en worst', enWorst17.toFixed(3));
    }

  }
  console.log(fail ? 'DOWNLOAD FAILURES ' + fail : 'DOWNLOAD OK');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('FAIL download script', e); process.exit(1); });
"""
        # Script outgrew the 128KB single-argument limit
        # (build-20 NO-GO fixtures): run it from a file,
        # preserving argv[1]=td / argv[2]=ROOT inside it.
        _dl_path = os.path.join(td, 'dl-fixtures.js')
        open(_dl_path, 'w').write(dl_script)
        r = subprocess.run(
            ['node', '-e',
             'const f=process.argv[1];'
             'process.argv=[process.argv[0],process.argv[2],'
             'process.argv[3]];require(f);',
             _dl_path, td, ROOT],
            capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('streaming download caps/timeouts + concurrency/queue/probe (round 6)', r.returncode == 0)

print('VALIDATION', 'FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
