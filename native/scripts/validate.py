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
for comp in ['Grid', 'Layout', 'Slider', 'Switch', 'SegmentedControl', 'BottomSheet', 'Card', 'Badge', 'AppHeader', 'EmptyState', 'Citation', 'IconButton', 'ProgressBar', 'Selector']:
    check(f'Astryx {comp} used', bool(re.search(rf'\b{comp}\b', app)))

# 3. No hardcoded colors outside theme defs (THEMES block + scrim)
body = re.sub(r"const THEMES.*?^};", "", app, flags=re.S | re.M)
hexes = [h for h in re.findall(r"#[0-9a-fA-F]{6}\b", body)]
check('no hardcoded hex colors outside themes', not hexes, str(hexes))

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
check('one primary max per surface (<=4 total)', app.count('variant="primary"') <= 4, str(app.count('variant="primary"')))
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
      and 'humanRef(currentRef)' in app)
check('no raw ID badges', not re.search(r'Badge label=\{(pid|ref|p\.id)\}', app))
check('footer does not duplicate header', app.count('chapterTitle,') == 1)
check('no stray Up to date notice', 'Up to date' not in app)
check('library minimalist: add slot, no Remove/progress/subtitle on page',
      'addSlot' in app and 'Add book' in app
      and app.count('label="Remove"') == 2)  # detail sheet + bookmarks panel
check('catalog excludes installed', 'available = catalog.filter' in app)
check('install button fixed width, text flexes', 'width: 112' in app and 'minWidth: 0' in app)
check('book corner ... menu', 'moreHorizontal' in app and 'bookMenu' in app)
check('bookmark add current', 'Bookmark ${humanRef(currentRef)}' in app)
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

# 4d. WCAG contrast, every theme x light/dark (settings-sheet screenshot:
# translucent sheet + low-contrast demo/badge/labels). Token pairs must
# pass 4.5:1 for text; sheets must be opaque + capped, no opacity text.
check('sheets capped not hug', 'height="hug"' not in app and app.count('height="capped"') >= 3)
check('sheet opaque surface', app.count('backgroundColor: tokens.color.backgroundSurface') >= 3)
check('no opacity-dimmed reader text', 'opacity: 0.68' not in app)
def _lum(h):
    h = h.lstrip('#')[:6]
    rgb = [int(h[i:i+2], 16) / 255 for i in (0, 2, 4)]
    rgb = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]
def _cr(a, b):
    x, y = _lum(a), _lum(b)
    return (max(x, y) + .05) / (min(x, y) + .05)
# Neutral base tokens (Astryx neutralTheme light/dark) + our overrides
_base = {'light': dict(body='#f1f1f1', surface='#ffffff', primary='#000000',
                       secondary='#474747', accent='#1b1b1b'),
         'dark': dict(body='#1b1b1b', surface='#262626', primary='#ffffff',
                      secondary='#9e9e9e', accent='#f1f1f1')}
_themes = {'neutral': {}}
for _name, _body in re.findall(r"'(cindy-midnight|cindy-matcha|wada-garden)': \{([^}]*)\}", app):
    _themes[_name] = {k: (lo, hi) for k, lo, hi in re.findall(
        r"'--color-(background-body|accent)': 'light-dark\((#[0-9a-fA-F]+),(#[0-9a-fA-F]+)\)'", _body)}
for _tname, _over in _themes.items():
    for _mode in ('light', 'dark'):
        t = dict(_base[_mode])
        for _k, _v in _over.items():
            t['body' if _k == 'background-body' else 'accent'] = _v[0] if _mode == 'light' else _v[1]
        for _fg, _bg in [('primary','body'),('secondary','body'),('primary','surface'),
                         ('secondary','surface'),('accent','body'),('accent','surface')]:
            r = _cr(t[_fg], t[_bg])
            check(f'contrast {_tname}-{_mode} {_fg}/{_bg} >=4.5', r >= 4.5, f'{r:.2f}')

# 5. Ledger
led = open(os.path.join(ROOT, 'FEATURES.md')).read()
check('ledger statuses present', all(w in led for w in ['done', 'partial', 'missing']))

# 6. Pagination math: compile the real paginate.ts and run it
with tempfile.TemporaryDirectory() as td:
    r = subprocess.run(['npx', 'tsc', 'src/paginate.ts', '--outDir', td,
                        '--module', 'commonjs', '--target', 'es2020', '--skipLibCheck', '--ignoreConfig'],
                       cwd=NATIVE, capture_output=True, text=True)
    check('paginate.ts compiles', r.returncode == 0, r.stderr[-300:])
    if r.returncode == 0:
        script = r'''
const {paginate, readerLayout, typeSizes, estimatePassageHeight} = require(process.argv[1] + '/paginate.js');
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
        () => ({showPinyin:true, showEnglish:true, spanCount:0, hasNote:false}));
      const flat = spreads.flatMap(s => s.columns.flat());
      const refs = [...new Set(flat.map(p=>p.id.split('#')[0]))];
      if (refs.length !== ps.length || refs.some((r,i)=>r!==ps[i].id)) {
        console.log('FAIL order/count',label,ts,slug); fail++; }
      const fills = [];
      spreads.forEach((s,si) => s.columns.forEach(col => {
        const used = col.reduce((n,p)=>n+estimatePassageHeight(p,layout,typeSizes(ts),
          {showPinyin:true,showEnglish:true,spanCount:0,hasNote:false}),0);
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
          'passages/spread', spreads.map(s=>s.columns.flat().length).join(','));
      if (label==='folded' && ts===17)
        console.log('INFO', slug, 'folded pages', spreads.length,
          'passages/page', spreads.map(s=>s.columns.flat().length).join(','));
    }
  }
}
// Larger text => at least as many spreads
const layout = readerLayout(912,669,'',{railInset:76,headerHeight:64,footerHeight:30});
const n = ts => paginate(books['three-kingdoms'], layout, typeSizes(ts),
  () => ({showPinyin:true,showEnglish:true,spanCount:0,hasNote:false})).length;
if (!(n(24) > n(14))) { console.log('FAIL text-size reflow', n(14), n(24)); fail++; }
// Boundary regression: AX margin floor near availableHeight must not crash
try {
  const l2 = {...readerLayout(393,309,'',{railInset:76,headerHeight:64,footerHeight:30}), availableHeight:193};
  const sp2 = paginate(books['sanguo'], l2, typeSizes(30),
    () => ({showPinyin:true,showEnglish:true,spanCount:0,hasNote:true,marginHeight:174}));
  if (sp2.length > 200) { console.log('FAIL split boundary chunk explosion', sp2.length); fail++; }
} catch (e) { console.log('FAIL split boundary crash', e.message); fail++; }
console.log(fail ? 'PAGINATION FAILURES ' + fail : 'PAGINATION OK');
process.exit(fail ? 1 : 0);
'''
        r = subprocess.run(['node', '-e', script, td, ROOT], capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('pagination math', r.returncode == 0)

print('VALIDATION', 'FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
