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
  books[slug] = limit ? ps.slice(0, limit) : ps;
}
let fail = 0;
for (const [w,h,label] of [[393,852,'folded'],[430,932,'folded-lg'],[760,900,'unfolded'],[820,1180,'wide']]) {
  for (const ts of [14,17,20,24]) {
    const layout = readerLayout(w,h,'side-by-side');
    const expectCols = w >= 680 ? 2 : 1;
    if (layout.columns !== expectCols) { console.log('FAIL cols',label,ts); fail++; }
    for (const [slug, ps] of Object.entries(books)) {
      const spreads = paginate(ps, layout, typeSizes(ts),
        () => ({showPinyin:true, showEnglish:true, spanCount:0, hasNote:false}));
      const flat = spreads.flatMap(s => s.columns.flat());
      const refs = [...new Set(flat.map(p=>p.id.split('#')[0]))];
      if (refs.length !== ps.length || refs.some((r,i)=>r!==ps[i].id)) {
        console.log('FAIL order/count',label,ts,slug); fail++; }
      for (const s of spreads) for (const col of s.columns) {
        const used = col.reduce((n,p)=>n+estimatePassageHeight(p,layout,typeSizes(ts),
          {showPinyin:true,showEnglish:true,spanCount:0,hasNote:false}),0);
        if (used > layout.availableHeight + 1) {
          console.log('FAIL overflow',label,ts,slug,Math.round(used),Math.round(layout.availableHeight)); fail++; }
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
const layout = readerLayout(760,900,'');
const n = ts => paginate(books['three-kingdoms'], layout, typeSizes(ts),
  () => ({showPinyin:true,showEnglish:true,spanCount:0,hasNote:false})).length;
if (!(n(24) > n(14))) { console.log('FAIL text-size reflow', n(14), n(24)); fail++; }
console.log(fail ? 'PAGINATION FAILURES ' + fail : 'PAGINATION OK');
process.exit(fail ? 1 : 0);
'''
        r = subprocess.run(['node', '-e', script, td, ROOT], capture_output=True, text=True)
        print(r.stdout, r.stderr[-500:])
        check('pagination math', r.returncode == 0)

print('VALIDATION', 'FAILED: ' + ', '.join(fails) if fails else 'ALL PASS')
sys.exit(1 if fails else 0)
