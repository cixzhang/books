// Threadbound Books — native reader. Books are packages (data),
// installed by URL/QR/catalog only — NO book data ships in the app.
// Design guardrails (AGENTS.md, from Cindy's screen review 2026-12-22):
// consistent top-bar nav frame on every screen; contained buttons, one
// primary per surface; no instruction text — UX is self-explanatory;
// reading area is sacred (plugins augment, never add words that could
// be mistaken for content); references are line refs, not page numbers.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  FlatList, Image, Modal, Pressable, ScrollView, StyleSheet,
  Text as RNText, View, useWindowDimensions,
} from 'react-native';
import type {GestureResponderEvent, ScrollViewInstance} from 'react-native';
import {
  AppHeader, AspectRatio, AstryxAppRoot, Badge, BottomSheet, Button, Card,
  Center, Citation, Divider, EmptyState, GlassSurface, Grid, Heading, Icon, IconButton, Layout,
  LayoutContent, List, ListItem, MetadataList, MetadataListItem, ProgressBar,
  SearchInput, SegmentedControl, SegmentedControlItem,
  SafeAreaView, Selector, Slider, Switch, Text, TextInput as AstryxTextInput,
  VStack, HStack, useHostServices,
  useAstryx,
} from '@astryxdesign/react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {
  checkUpdate, fetchCatalogs, fetchPackage, getJSON, key, loadCatalogUrls,
  loadInstalled, saveCatalogUrls, saveInstalled, setJSON,
  type CatalogSource,
} from './store';
import {
  EMPTY_STATS, buildDictionary, buildSpeechQueue, catalogLabel,
  findOccurrences, formatMinutes, formatSeconds, lookupDictionary,
  mergeStats, normalizeCatalogUrl, readingMinutes, type ReadingStats,
} from './reader-tools';
import {defaultSettings, type BookPackage, type SettingsValues, type Span} from './types';
import {
  anchoredPopoverLayout, chapterIndexAt, chapterRef, chapterStarts, humanRef, lineRef,
  lineSpacingFactor, marginFloorHeight, paginate, readerLayout, typeSizes,
} from './paginate';
import {buildMarkdownExport, exportCount} from './export';
import {THEME_OPTIONS, themeFor} from './themes';
const FONTS = [
  {value: 'system', label: 'System'},
  {value: 'serif', label: 'Serif'},
  {value: 'sans', label: 'Sans'},
  {value: 'songti', label: 'Songti 宋体'},
  {value: 'pingfang', label: 'PingFang 苹方'},
];
function fontFamily(v: string): string | undefined {
  return {serif: 'Georgia', sans: 'Helvetica Neue',
    songti: 'Songti SC', pingfang: 'PingFang SC'}[v];
}

/** Consistent navigation frame for every screen (Astryx AppHeader):
 * contained icon buttons, title (+subtitle context), trailing actions. */
function TopBar({title, subtitle, onBack, actions}: {
  title: string; subtitle?: string; onBack?: () => void;
  actions?: React.ReactNode;
}) {
  // placement="inline": AppHeader's default 'screen' placement is an
  // absolute overlay — content must inset itself or it renders under
  // the header (build 6 Duo screenshot). Inline keeps it in flow.
  return <AppHeader placement="inline" titleDisplayMode="inline"
    title={title} subtitle={subtitle}
    startContent={onBack
      ? <IconButton icon="chevronLeft" label="Back" variant="secondary" onPress={onBack} />
      : undefined}
    endContent={actions} />;
}

function Library({books, onOpen, onInstall, onRefresh, onRemove, notice}: {
  books: BookPackage[]; onOpen: (b: BookPackage) => void;
  onInstall: (url: string) => void; onRefresh: () => void;
  onRemove: (slug: string) => void; notice: string;
}) {
  const {tokens} = useAstryx();
  const [dims, setDims] = useState({width: 0, height: 0});
  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<BookPackage | null>(null);
  const [perm, requestPerm] = useCameraPermissions();
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [readSeconds, setReadSeconds] = useState<Record<string, number>>({});
  // User-configurable catalogs: persisted URL list, each fetched
  // independently (one bad catalog never blanks the others).
  const [catalogUrls, setCatalogUrls] = useState<string[]>([]);
  const [catalogSources, setCatalogSources] = useState<CatalogSource[]>([]);
  const [catalogInput, setCatalogInput] = useState('');
  const [catalogNotice, setCatalogNotice] = useState('');
  const reloadCatalogs = useCallback((urls: string[]) => {
    void fetchCatalogs(urls).then(setCatalogSources);
  }, []);
  useEffect(() => { void loadCatalogUrls().then(urls => {
    setCatalogUrls(urls); reloadCatalogs(urls);
  }); }, [reloadCatalogs]);
  const addCatalog = () => {
    const normalized = normalizeCatalogUrl(catalogInput);
    if (!normalized) {
      setCatalogNotice('That is not a catalog URL.'); return;
    }
    if (catalogUrls.includes(normalized)) {
      setCatalogNotice('That catalog is already added.'); return;
    }
    const next = [...catalogUrls, normalized];
    setCatalogUrls(next); setCatalogInput(''); setCatalogNotice('');
    void saveCatalogUrls(next); reloadCatalogs(next);
  };
  const removeCatalog = (url: string) => {
    const next = catalogUrls.filter(u => u !== url);
    setCatalogUrls(next);
    void saveCatalogUrls(next); reloadCatalogs(next);
  };
  useEffect(() => { books.forEach(async b => {
    const p = await getJSON<{percent: number}>(key.progress(b.meta.slug), {percent: 0});
    setProgress(prev => ({...prev, [b.meta.slug]: p.percent}));
    const st = await getJSON<ReadingStats>(key.stats(b.meta.slug), EMPTY_STATS);
    setReadSeconds(prev => ({...prev, [b.meta.slug]: st.totalSeconds}));
  }); }, [books]);
  const pad = dims.width < 500 ? 20 : 32;
  // Catalogs show only what isn't installed; a book offered by two
  // catalogs appears once (first catalog wins). Edition subtitles
  // live here, not on the library page.
  const offered = new Set<string>();
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)}>
      <TopBar title="Threadbound Books" actions={
        <IconButton icon="refresh" label="Refresh" variant="secondary" onPress={onRefresh} />} />
      {/* Library page: books + a book-shaped add slot. Nothing else.
          Empty library is just the slot. */}
      <ScrollView contentContainerStyle={{padding: pad, paddingBottom: 64}}>
        <Grid columns={{minWidth: 148, max: 6, repeat: 'fill'}} gap={4} rowGap={5}>
          {books.map(b => (
            <Pressable key={b.meta.slug} onPress={() => onOpen(b)}
              onLongPress={() => setDetail(b)}
              accessibilityLabel={b.meta.title}>
              <VStack gap={2}>
                <View>
                  <AspectRatio ratio={0.68}>
                    <Image resizeMode="cover" style={styles.cover}
                      source={{uri: b.coverUrl}} />
                  </AspectRatio>
                  <View style={styles.bookMenu}>
                    <IconButton icon="moreHorizontal" label={`${b.meta.title} options`}
                      variant="secondary" surface="glass" size="sm"
                      onPress={() => setDetail(b)} />
                  </View>
                </View>
                <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}
                  maxLines={2}>{b.meta.title}</Text>
              </VStack>
            </Pressable>
          ))}
          <Pressable onPress={() => setAdding(true)} accessibilityLabel="Add book">
            <VStack gap={2}>
              <AspectRatio ratio={0.68}>
                <View style={[styles.addSlot, {borderColor: tokens.color.border,
                  backgroundColor: tokens.color.backgroundSurface}]}>
                  <Icon icon="plus" />
                </View>
              </AspectRatio>
              <Text type="body" color="secondary" maxFontSizeMultiplier={1.3}
                maxLines={2}>Add book</Text>
            </VStack>
          </Pressable>
        </Grid>
      </ScrollView>
      {/* Book detail (long-press): subtitle, progress, remove live here. */}
      <BottomSheet isOpen={!!detail} label="Book details" height="capped"
        onOpenChange={open => { if (!open) setDetail(null); }}>
        {detail && <ScrollView showsVerticalScrollIndicator={false}
          style={{backgroundColor: tokens.color.backgroundSurface}}>
          <View style={{width: '100%', maxWidth: Math.min(560, dims.width / 1.618),
          alignSelf: 'center'}}><VStack gap={3}>
          <Heading level={3}>{detail.meta.title}</Heading>
          {!!detail.meta.subtitle && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detail.meta.subtitle}</Text>}
          {!!detail.meta.author && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detail.meta.author}</Text>}
          {(progress[detail.meta.slug] ?? 0) > 0 && <>
            <ProgressBar label="Reading progress" isLabelHidden
              value={progress[detail.meta.slug]} max={100} />
            <Text type="supporting" color="secondary">
              {`${Math.round(progress[detail.meta.slug])}% read`}</Text>
          </>}
          {(readSeconds[detail.meta.slug] ?? 0) >= 60 &&
            <Text type="supporting" color="secondary">
              {`${formatSeconds(readSeconds[detail.meta.slug])} reading time`}</Text>}
          <HStack gap={2}>
            <Button label="Open" variant="primary"
              onPress={() => { const b = detail; setDetail(null); onOpen(b); }} />
            <View style={{flex: 1}} />
            <Button label="Remove" variant="destructive" icon="trash"
              onPress={() => { onRemove(detail.meta.slug); setDetail(null); }} />
          </HStack>
        </VStack></View></ScrollView>}
      </BottomSheet>
      {/* Add book: catalog + URL + QR, off the library page. */}
      <BottomSheet isOpen={adding} label="Add book" height="capped"
        onOpenChange={open => { if (!open) { setAdding(false); setScanning(false); } }}>
        <ScrollView showsVerticalScrollIndicator={false}
          style={{backgroundColor: tokens.color.backgroundSurface}}
          contentContainerStyle={{paddingTop: 8, paddingBottom: 24, alignItems: 'center'}}>
        <View style={{width: '100%', maxWidth: Math.min(560, dims.width / 1.618)}}>
        <VStack gap={4}>
          <Heading level={3}>Add book</Heading>
          {!!notice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{notice}</Text>}
          {!!catalogNotice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{catalogNotice}</Text>}
          {catalogUrls.length === 0 &&
            <EmptyState title="No catalogs" isCompact />}
          {catalogSources.map(source => {
            const entries = source.entries.filter(c =>
              !books.some(b => b.meta.slug === c.slug)
              && !offered.has(c.slug) && (offered.add(c.slug), true));
            return (
            <VStack key={source.url} gap={3}>
              <HStack gap={2} vAlign="center">
                <View style={{flex: 1, minWidth: 0}}>
                  <Heading level={4}>{catalogLabel(source.url)}</Heading>
                </View>
                <Button label="Remove catalog" variant="destructive"
                  icon="trash" size="sm"
                  onPress={() => removeCatalog(source.url)} />
              </HStack>
              {!!source.error && <Text type="body" color="secondary">
                {`Catalog unavailable: ${source.error}`}</Text>}
              {!source.error && entries.length === 0 &&
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>
                  Everything here is installed</Text>}
              {entries.map(c => (
                <HStack key={`${source.url}-${c.slug}`} gap={3} vAlign="center">
                  <View style={{flex: 1, minWidth: 0}}>
                    <VStack gap={0.5}>
                      <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}
                        maxLines={1}>{c.title}</Text>
                      {!!c.subtitle && <Text type="supporting" color="secondary"
                        maxFontSizeMultiplier={1.3} maxLines={2}>{c.subtitle}</Text>}
                    </VStack>
                  </View>
                  <View style={{width: 112, flexShrink: 0}}>
                    <Button label="Install" variant="secondary"
                      onPress={() => onInstall(c.url)} />
                  </View>
                </HStack>))}
            </VStack>);
          })}
          <VStack gap={2}>
            <AstryxTextInput type="url" label="Catalog URL" isLabelHidden
              placeholder="Catalog URL" value={catalogInput}
              onChange={setCatalogInput} onEnter={addCatalog} />
            <Button label="Add catalog" variant="secondary" icon="plus"
              onPress={addCatalog} />
          </VStack>
          <Divider />
          <VStack gap={2}>
            <AstryxTextInput type="url" label="Book URL" isLabelHidden
              placeholder="Book URL" value={url} onChange={setUrl} />
            <HStack gap={2}>
              <Button label="Install" variant="primary"
                onPress={() => url.trim() && onInstall(url.trim())} />
              <Button label={scanning ? 'Cancel scan' : 'Scan QR'} variant="secondary" icon="camera" onPress={async () => {
                if (scanning) { setScanning(false); return; }
                const res = perm?.granted ? perm : await requestPerm();
                if (res.granted) setScanning(true);
              }} />
            </HStack>
            {scanning && (
              <CameraView style={{height: 240, borderRadius: 12}}
                barcodeScannerSettings={{barcodeTypes: ['qr']}}
                onBarcodeScanned={({data}) => { setScanning(false); onInstall(data); }} />)}
          </VStack>
        </VStack>
        </View>
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

type Panel = 'none' | 'settings' | 'menu' | 'practice' | 'notes' |
  'entities' | 'contents' | 'search' | 'bookmarks' | 'highlights' |
  'dictionary' | 'stats';

/** Trace pad: draw over a faint character (stroke practice). Custom —
 * Astryx has no drawing canvas. Points render as dots. */
function TracePad({char}: {char: string}) {
  const {tokens} = useAstryx();
  const [points, setPoints] = useState<{x: number; y: number}[]>([]);
  return (
    <VStack gap={2}>
      <View style={[styles.trace, {borderColor: tokens.color.border}]}
        onTouchStart={e => setPoints(p => [...p,
          {x: e.nativeEvent.locationX, y: e.nativeEvent.locationY}])}
        onTouchMove={e => setPoints(p => [...p,
          {x: e.nativeEvent.locationX, y: e.nativeEvent.locationY}])}>
        <RNText style={[styles.traceChar, {color: tokens.color.textSecondary}]}>{char}</RNText>
        {points.map((pt, i) => (
          <View key={i} style={[styles.traceDot,
            {left: pt.x - 3, top: pt.y - 3, backgroundColor: tokens.color.accent}]} />))}
      </View>
      <Button label="Clear" variant="secondary" size="sm" onPress={() => setPoints([])} />
    </VStack>
  );
}

/** Span detail typography: headword / pinyin / definition / context are
 * visually distinct — never one undifferentiated block. */
function SpanDetail({span}: {span: Span}) {
  const {tokens} = useAstryx();
  const detail = span.detail ?? '';
  const pyMatch = detail.match(/[A-Za-zĀ-Žā-ž][A-Za-zĀ-Žā-ž\s]*[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü][A-Za-zĀ-Žā-ž\s]*/);
  const pinyin = pyMatch?.[0]?.trim();
  let rest = detail.replace(span.text, '').replace(pinyin ?? '', '')
    .replace(/^[\s—–\-:：]+/, '').trim();
  const sentences = rest.split(/(?<=[。.!?！？])\s*/).filter(Boolean);
  const definition = sentences[0] ?? rest;
  const context = sentences.slice(1).join(' ');
  return (
    <VStack gap={2}>
      <VStack gap={1}>
        <Heading level={2}>{span.text}</Heading>
        <Badge label={span.kind} variant="info" />
      </VStack>
      {!!pinyin && <RNText style={{fontStyle: 'italic', fontSize: 16,
        color: tokens.color.textSecondary}}>{pinyin}</RNText>}
      {!!definition && <Text type="body">{definition}</Text>}
      {!!context && <>
        <Divider />
        <RNText style={{fontFamily: 'Georgia', fontSize: 15, lineHeight: 22,
          color: tokens.color.textSecondary}}>{context}</RNText>
      </>}
    </VStack>
  );
}

function Reader({book, onBack, onTheme}: {book: BookPackage; onBack: () => void; onTheme: (slug: string) => void}) {
  const {tokens} = useAstryx();
  const window = useWindowDimensions();
  // Measured container (inside SafeAreaView), never raw window size:
  // the Duo's right safe inset otherwise pushes column 2 off-screen.
  const [dims, setDims] = useState({width: 0, height: 0});
  const [headerHeight, setHeaderHeight] = useState(64);
  const width = dims.width;
  const height = dims.height;
  const [settings, setSettings] = useState<SettingsValues>(defaultSettings(book.meta));
  const [panel, setPanel] = useState<Panel>('none');
  // Span card anchored to its tap point (window coords from the press
  // event). Astryx RN Popover wraps a button trigger in a View — it
  // cannot nest inside inline Text flow — so this is the anchored
  // Modal form (paginate.ts anchoredPopoverLayout), not centered.
  const [spanAt, setSpanAt] = useState<
    {span: Span; x: number; y: number} | null>(null);
  const span = spanAt?.span ?? null;
  const openSpan = (sp: Span, e?: GestureResponderEvent) => setSpanAt({
    span: sp,
    x: e?.nativeEvent.pageX ?? window.width / 2,
    y: e?.nativeEvent.pageY ?? window.height / 2,
  });
  const [practice, setPractice] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [highlights, setHighlights] = useState<string[]>([]);
  const {share} = useHostServices();
  const [noteDraft, setNoteDraft] = useState('');
  const [menuPassage, setMenuPassage] = useState<string | null>(null);
  const [themeChoice, setThemeChoice] = useState('auto');
  const [search, setSearch] = useState('');
  const [lookup, setLookup] = useState('');
  const [stats, setStats] = useState<ReadingStats>(EMPTY_STATS);
  const [drill, setDrill] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const anchorRef = useRef(0);
  const [currentRef, setCurrentRef] = useState('');
  const [percent, setPercent] = useState(0);
  const plugins = useMemo(() => new Set((book.meta.plugins ?? []).map(p => p.id)), [book]);
  const bookTheme = book.meta.theme ?? 'neutral';
  useEffect(() => {
    getJSON(key.settings(book.meta.slug), defaultSettings(book.meta)).then(setSettings);
    getJSON<{percent: number; ref?: string}>(key.progress(book.meta.slug), {percent: 0}).then(pr => {
      setPercent(pr.percent ?? 0);
      const idx = pr.ref ? book.passages.findIndex(p => p.id === pr.ref) : -1;
      anchorRef.current = idx >= 0 ? idx
        : Math.min(book.passages.length - 1, Math.round((pr.percent ?? 0) / 100 * book.passages.length));
      setCurrentRef(book.passages[anchorRef.current]?.id ?? '');
    });
    getJSON<string[]>(key.practice(book.meta.slug), []).then(setPractice);
    getJSON<Record<string, string>>(key.notes(book.meta.slug), {}).then(setNotes);
    getJSON<string[]>(key.bookmarks(book.meta.slug), []).then(setBookmarks);
    getJSON<string[]>(key.highlights(book.meta.slug), []).then(setHighlights);
    getJSON<string>(key.theme(book.meta.slug), 'auto').then(choice => {
      setThemeChoice(choice);
      onTheme(choice === 'auto' ? bookTheme : choice);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);
  // Reading-time tracking: a session starts when the reader opens;
  // elapsed time folds into persisted stats every 15s and on close.
  // Furthest passage only moves forward (mergeStats).
  const statsRef = useRef<ReadingStats>(EMPTY_STATS);
  const furthestRef = useRef(0);
  useEffect(() => {
    let alive = true;
    // Loaded-flag guard (build-11 validator NO-GO): until the stored
    // stats resolve, statsRef is EMPTY_STATS — an interval/cleanup
    // flush in that window would overwrite the persisted totals
    // with near-zero. Flush is a no-op until loaded; a reader closed
    // before load writes nothing (session uncounted, totals intact).
    let statsLoaded = false;
    let disposed = false;
    let last = Date.now();
    const flush = (newSession = false) => {
      if (!statsLoaded) return;
      const now = Date.now();
      const add = (now - last) / 1000;
      last = now;
      statsRef.current = mergeStats(statsRef.current, add, now,
        furthestRef.current, newSession);
      if (alive) setStats(statsRef.current);
      void setJSON(key.stats(book.meta.slug), statsRef.current);
    };
    void getJSON<ReadingStats>(key.stats(book.meta.slug), EMPTY_STATS)
      .then(st => {
        if (disposed) return; // closed before load: write nothing
        statsRef.current = st;
        furthestRef.current = Math.max(st.furthestIndex, anchorRef.current);
        last = Date.now();
        statsLoaded = true;
        flush(true);
      });
    const timer = setInterval(() => flush(), 15000);
    return () => {
      alive = false; clearInterval(timer); flush(); disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);
  const pickTheme = (slug: string) => {
    setThemeChoice(slug);
    onTheme(slug === 'auto' ? bookTheme : slug);
    void setJSON(key.theme(book.meta.slug), slug);
  };
  const update = (id: string, v: boolean | number | string) => {
    const next = {...settings, [id]: v}; setSettings(next);
    void setJSON(key.settings(book.meta.slug), next);
  };
  const textSize = Math.min(24, Math.max(14,
    typeof settings.textSize === 'number' ? settings.textSize : 17));
  // Dynamic Type + font feed the estimator: scaled glyphs re-paginate.
  const fontScale = Math.min(1.25, Math.max(1, window.fontScale || 1));
  // Margin markers have no Dynamic Type cap, so their floor derives
  // from the real marker stack at the UNCAPPED fontScale (paginate.ts
  // marginFloorHeight) — capping it clipped markers at AX sizes.
  const rawFontScale = Math.max(1, window.fontScale || 1);
  const sizes = typeSizes(textSize); // style sizes: RN scales these itself
  const estSizes = typeSizes(textSize * fontScale); // estimator only
  const font = fontFamily(String(settings.font ?? 'system'));
  // Line spacing + page margins: reader settings (per book, persisted
  // with the rest), both feed pagination so changing either re-flows.
  const lineSpacing = lineSpacingFactor(
    typeof settings.lineSpacing === 'number' ? settings.lineSpacing : 1);
  const marginWidth = Math.min(40, Math.max(12,
    typeof settings.marginWidth === 'number' ? settings.marginWidth : 20));
  // Layout is automatic from available space — columns are not a setting.
  const layout = readerLayout(width, height, undefined,
    {railInset: 76, headerHeight, footerHeight: 24, marginWidth});
  const pad = layout.pad;
  const sideBySide = layout.innerSideBySide;
  const spansFor = (pid: string) => book.spans.filter(sp => sp.passageId === pid);
  const entities = useMemo(() => (book.views ?? []).flatMap(v => v.entities ?? [])
    .slice().sort((a, b) => b.name.length - a.name.length), [book]);
  const aug: Record<string, Partial<(typeof book.passages)[number]>> = {};
  (book.views ?? []).forEach(v => (v.augmentations ?? []).forEach(a => {
    const {passageId, ...fields} = a; aug[passageId] = {...(aug[passageId] ?? {}), ...fields};
  }));
  const merged = useMemo(() => book.passages.map(p => ({...p, ...(aug[p.id] ?? {})})),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book]);
  // Margin widgets stack (annotation 20dp, bookmark/highlight icons
  // 28dp, 6dp gaps, uncapped fontScale). This one derived floor is
  // the margin container height, the passage minHeight, and the
  // estimator's marginHeight below — never three separate formulas.
  const marginCount = (ref: string) =>
    (notes[ref] ? 1 : 0) + (bookmarks.includes(ref) ? 1 : 0) +
    (highlights.includes(ref) ? 1 : 0);
  const marginHeightFor = (ref: string) => marginFloorHeight({
    annotation: !!notes[ref], bookmark: bookmarks.includes(ref),
    highlight: highlights.includes(ref)}, rawFontScale);
  const spreads = useMemo(() => paginate(merged, layout, estSizes, p => ({
    showPinyin: settings.showPinyin !== false,
    showEnglish: settings.showEnglish !== false,
    spanCount: spansFor(p.id).length,
    hasMargin: marginCount(lineRef(p.id)) > 0,
    fontFactor: ['serif','songti'].includes(String(settings.font)) ? 1.12 : 1,
    marginHeight: marginHeightFor(lineRef(p.id)), lineSpacing,
  })), [merged, layout.columns, layout.columnWidth, layout.availableHeight,
    layout.innerSideBySide, textSize, fontScale, rawFontScale, lineSpacing,
    settings.font, settings.showPinyin, settings.showEnglish, notes, bookmarks, highlights]);
  const listRef = useRef<FlatList>(null);
  const spreadKey = `${width}-${height}-${headerHeight}-${layout.columns}-${Math.round(layout.columnWidth)}-${textSize}-${fontScale}-${rawFontScale}-${lineSpacing}-${marginWidth}-${settings.font}-${settings.showPinyin}-${settings.showEnglish}-${Object.keys(notes).length}-${bookmarks.length}-${highlights.length}`;
  const goToPassage = useCallback((passageIndex: number) => {
    passageIndex = Math.min(Math.max(0, passageIndex),
      Math.max(0, merged.length - 1)); // stale ref after update
    anchorRef.current = passageIndex;
    const ref = merged[passageIndex]?.id ?? '';
    setCurrentRef(ref);
    const pct = Math.min(100, Math.round(passageIndex / Math.max(1, merged.length) * 100));
    setPercent(pct);
    // Persist on jump too (chapter/search/bookmark), not only on
    // swipe: closing right after a chapter jump must resume there.
    void setJSON(key.progress(book.meta.slug),
      {percent: pct, ref, updatedAt: Date.now()});
    const idx = spreads.findIndex(sp => sp.firstIndex > passageIndex);
    const target = idx === -1 ? spreads.length : idx;
    listRef.current?.scrollToIndex(
      {index: Math.min(target, spreads.length), animated: false});
  }, [spreads, merged, book.meta.slug]);
  useEffect(() => {
    const t = setTimeout(() => goToPassage(anchorRef.current), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spreadKey]);
  // Chapters from the package's declared passage counts: starts are
  // cumulative, current chapter follows the current passage.
  const chapters = book.meta.chapters ?? [];
  const starts = useMemo(() => chapterStarts(chapters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book]);
  const currentIndex = Math.max(0,
    merged.findIndex(p => p.id === currentRef));
  const currentChapter = chapterIndexAt(starts, currentIndex);
  if (currentIndex > furthestRef.current) furthestRef.current = currentIndex;
  const chapterTitle = chapters[currentChapter]?.title ?? '';
  // Human ref for chrome/panels: Ch.N ¶n (chapter-local) on
  // multi-chapter books, plain ¶n otherwise; a stale ref whose
  // passage vanished in an update falls back to its bare ¶n.
  const displayRef = (ref: string) => {
    const i = merged.findIndex(p => p.id === ref);
    return i >= 0 ? chapterRef(i, starts) : humanRef(ref);
  };
  // Contents scroll-to-current: the chapter List flows inside the
  // panel ScrollView (no ListHandle there), so measure the List's
  // offset/height and scroll the panel to the current chapter's
  // estimated row (rows are near-uniform; average height lands the
  // selected row in view). Once per contents opening.
  const panelScrollRef = useRef<ScrollViewInstance>(null);
  const contentsScrolledFor = useRef(-1);
  const scrollContentsToCurrent = (listY: number, listHeight: number) => {
    if (panel !== 'contents' || chapters.length < 2 ||
        contentsScrolledFor.current === currentChapter) return;
    contentsScrolledFor.current = currentChapter;
    const row = listHeight / chapters.length;
    const y = Math.max(0, 8 + listY + currentChapter * row - row);
    setTimeout(() => panelScrollRef.current?.scrollTo({y, animated: false}), 60);
  };
  useEffect(() => {
    if (panel !== 'contents') contentsScrolledFor.current = -1;
  }, [panel]);
  const noteNumbers = useMemo(() => {
    const out: Record<string, number> = {};
    Object.keys(notes).sort().forEach((pid, i) => { out[pid] = i + 1; });
    return out;
  }, [notes]);
  // Inline augmentation: entities/vocab are marked in the content itself,
  // never added as words in the reading area.
  const renderMarked = (text: string, pid: string, marks: Span[]) => {
    const usable = marks.filter(m => text.includes(m.text))
      .sort((a, b) => b.text.length - a.text.length);
    if (!usable.length) return text;
    const parts: React.ReactNode[] = []; let rest = text; let k = 0;
    while (rest) {
      let best = -1; let hit = usable[0];
      for (const m of usable) { const i = rest.indexOf(m.text);
        if (i >= 0 && (best < 0 || i < best)) { best = i; hit = m; } }
      if (best < 0) { parts.push(rest); break; }
      if (best > 0) parts.push(rest.slice(0, best));
      const mark = hit;
      parts.push(
        <RNText key={`${pid}-m${k++}`} accessibilityRole="button"
          onPress={e => openSpan(mark, e)}
          style={{color: tokens.color.accent, textDecorationLine: 'underline'}}>
          {mark.text}</RNText>);
      rest = rest.slice(best + mark.text.length);
    }
    return parts;
  };
  const renderPassage = (raw: (typeof book.passages)[number]) => {
    const p = raw; // paginated chunk as-is; re-merging aug here undid splits (validator NO-GO)
    const ref = lineRef(p.id);
    const isContinuation = p.id.includes('#');
    const marked = menuPassage === ref;
    const highlighted = highlights.includes(ref);
    const hasMargin = marginCount(ref) > 0;
    const entitySpans: Span[] = entities.map(e => ({passageId: ref, kind: e.kind, text: e.name, detail: e.detail}));
    return (
    <Pressable key={p.id}
      onLongPress={() => { setMenuPassage(ref); setPanel('menu'); }}
      style={[styles.passage,
        // Highlight = semantic yellow tint behind the passage itself
        // (continuations included); no words added to the reading area.
        highlighted && {backgroundColor: tokens.color.backgroundYellow},
        marked && {borderColor: tokens.color.accent},
        hasMargin && !isContinuation
          ? {paddingRight: 52, minHeight: marginHeightFor(ref)} : null]}>
      <View style={sideBySide ? styles.row : undefined}>
        <View style={sideBySide ? styles.col : undefined}>
          {!!p.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
            lineHeight: sizes.zh * 1.65 * lineSpacing, fontFamily: font,
            color: tokens.color.textPrimary}}>
            {renderMarked(p.zh, ref, spansFor(ref))}</RNText>}
          {!!p.py && settings.showPinyin !== false &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.py,
              lineHeight: sizes.py * 1.45 * lineSpacing, fontStyle: 'italic', marginTop: 4,
              color: tokens.color.textSecondary}}>{p.py}</RNText>}
          {!p.zh && !!p.en &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font,
              color: tokens.color.textPrimary}}>{renderMarked(p.en, ref, entitySpans)}</RNText>}
        </View>
        {!!p.zh && !!p.en && settings.showEnglish !== false &&
          <View style={sideBySide ? styles.col : undefined}>
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font,
              color: tokens.color.textPrimary}}>{renderMarked(p.en, ref, entitySpans)}</RNText>
          </View>}
      </View>
      {/* Margin widgets only — no plugin words in the reading area. */}
      {!isContinuation && hasMargin && (
        <View style={[styles.marginWidgets, {height: marginHeightFor(ref)}]}>
          {!!notes[ref] && (
            <Pressable accessibilityLabel={`Annotation ${noteNumbers[ref]}`}
              onPress={() => { setMenuPassage(ref); setPanel('notes'); }}>
              <Citation source={{title: 'Annotation'}} number={noteNumbers[ref]} variant="number" />
            </Pressable>)}
          {bookmarks.includes(ref) &&
            <IconButton icon="bookmarkFill" label="Bookmarked" variant="secondary" size="sm"
              onPress={() => { setMenuPassage(ref); setPanel('bookmarks'); }} />}
          {highlighted &&
            <IconButton icon="notebookText" label="Highlighted" variant="secondary" size="sm"
              onPress={() => { setMenuPassage(ref); setPanel('highlights'); }} />}
        </View>)}
    </Pressable>
  ); };

  // Reader sidebar rail (Apple Books-style glass segmented rail):
  // core destinations + buttons book plugins declare in meta.json
  // (`rail: {icon,label,panel}`), so plugin surfaces like Practice are
  // discoverable — no long-press archaeology to reach a sheet.
  const railItems: {icon: string; label: string; panel: Panel}[] = [
    {icon: 'list', label: 'Contents', panel: 'contents' as Panel},
    {icon: 'search', label: 'Search', panel: 'search' as Panel},
    {icon: 'fileText', label: 'Dictionary', panel: 'dictionary' as Panel},
    {icon: 'bookmark', label: 'Bookmarks', panel: 'bookmarks' as Panel},
    {icon: 'notebookText', label: 'Highlights', panel: 'highlights' as Panel},
    ...(book.meta.plugins ?? []).flatMap((pl): {icon: string; label: string; panel: Panel}[] => pl.rail
      ? [{icon: pl.rail.icon, label: pl.rail.label, panel: pl.rail.panel as Panel}] : []),
    ...(entities.length && !(book.meta.plugins ?? []).some(pl => pl.rail?.panel === 'entities')
      ? [{icon: 'users', label: 'Entity index', panel: 'entities' as Panel}] : []),
    {icon: 'clock', label: 'Reading stats', panel: 'stats' as Panel},
    {icon: 'settings', label: 'Settings', panel: 'settings' as Panel},
  ].filter((item, i, arr) => arr.findIndex(x => x.panel === item.panel) === i);
  const demoPassage = merged[0];
  const searchMatches = search.trim()
    ? merged.filter(p => [p.zh, p.py, p.en].some(t => t?.toLowerCase().includes(search.toLowerCase())))
    : [];
  const searchResults = searchMatches.slice(0, 30);
  // Dictionary beyond book spans: package vocab/entities first, then
  // occurrences of any word in the text. No system-dictionary API
  // exists in RN/Expo core — the panel says so, honestly.
  const dictionary = useMemo(
    () => buildDictionary(book.spans, entities), [book, entities]);
  // Rank ALL matches, then cap for display (20 searching / 30
  // browsing) so truncation is always labeled with the true total —
  // lookupDictionary's default cap silently hid matches past 20
  // (build-11 validator NO-GO).
  const lookupMatches = lookup.trim()
    ? lookupDictionary(lookup, dictionary, dictionary.length)
    : dictionary;
  const lookupEntries = lookupMatches.slice(0, lookup.trim() ? 20 : 30);
  const lookupTotal = lookupMatches.length;
  const occurrences = lookup.trim()
    ? findOccurrences(lookup, merged) : {total: 0, shown: []};
  // Time left from the current passage (chapter + whole book).
  const chapterEnd = starts[currentChapter + 1] ?? merged.length;
  const minutesLeftChapter = chapters.length > 1
    ? readingMinutes(merged, currentIndex, chapterEnd) : null;
  const minutesLeftBook = readingMinutes(merged, currentIndex);
  const speechLang = (['auto', 'zh', 'en'].includes(String(settings.speechLang))
    ? String(settings.speechLang) : 'auto') as 'auto' | 'zh' | 'en';
  const speechRate = Math.min(1.5, Math.max(0.5,
    typeof settings.speechRate === 'number' ? settings.speechRate : 1));
  const speechQueue = buildSpeechQueue(merged, currentIndex, speechLang, 6);
  const toggleBookmark = (ref: string) => {
    const next = bookmarks.includes(ref)
      ? bookmarks.filter(b => b !== ref) : [...bookmarks, ref];
    setBookmarks(next); void setJSON(key.bookmarks(book.meta.slug), next);
  };
  const toggleHighlight = (ref: string) => {
    const next = highlights.includes(ref)
      ? highlights.filter(h => h !== ref) : [...highlights, ref];
    setHighlights(next); void setJSON(key.highlights(book.meta.slug), next);
  };
  // Export via Astryx host share (defaults to the RN Share sheet,
  // which includes Copy / Save to Files / notes apps). No clipboard
  // module ships in the app, so there is no separate copy button.
  const exportInput = {title: book.meta.title, author: book.meta.author,
    passages: merged, highlights, notes, bookmarks,
    chapters: book.meta.chapters};
  const exportMarks = () => {
    void share.share({title: `${book.meta.title} — highlights & notes`,
      message: buildMarkdownExport(exportInput)});
  };
  const practiceDetail = (w: string) =>
    book.spans.find(sp => sp.text === w)?.detail ?? '';
  if (!width || !height) return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)} />);
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)}>
      <View onLayout={e => setHeaderHeight(e.nativeEvent.layout.height)}>
        <TopBar title={book.meta.title}
          subtitle={[chapterTitle, displayRef(currentRef), `${percent}%`]
            .filter(Boolean).join(' · ')}
          onBack={onBack} />
      </View>
      <FlatList
        ref={listRef}
        horizontal
        data={[{title: true, sp: spreads[0]}, ...spreads.map(sp => ({title: false, sp}))]}
        keyExtractor={(_, i) => String(i)}
        pagingEnabled showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({length: width, offset: width * i, index: i})}
        onScrollToIndexFailed={() => {}}
        onMomentumScrollEnd={e => {
          const page = Math.round(e.nativeEvent.contentOffset.x / width);
          const sp = spreads[page - 1];
          if (sp) {
            anchorRef.current = sp.firstIndex;
            const ref = merged[sp.firstIndex]?.id ?? '';
            setCurrentRef(ref);
            const pct = page >= spreads.length ? 100 : Math.min(100, Math.round(
              sp.firstIndex / Math.max(1, merged.length) * 100));
            setPercent(pct);
            void setJSON(key.progress(book.meta.slug),
              {percent: pct, ref, updatedAt: Date.now()});
          }
        }}
        renderItem={({item}) => item.title ? (
          <ScrollView style={{width, flex: 1}}
            contentContainerStyle={{flexGrow: 1, alignItems: 'center',
              justifyContent: 'center', paddingRight: layout.railInset,
              paddingVertical: 16}}>
            <Center axis="both" padding={4}>
            <View style={{width: Math.min(layout.contentWidth - pad * 2, 480)}}>
            <VStack gap={3}>
              <View style={{width: Math.min(220, width * 0.52, Math.max(56, (height - headerHeight - 30) * 0.30)), alignSelf: 'center'}}>
                <AspectRatio ratio={0.68}>
                  <Image resizeMode="cover" style={styles.cover}
                    source={{uri: book.coverUrl}} />
                </AspectRatio>
              </View>
              <Heading level={2}>{book.meta.title}</Heading>
              {!!book.meta.subtitle && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{book.meta.subtitle}</Text>}
              {!!book.meta.author && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{book.meta.author}</Text>}
            </VStack>
            </View>
            </Center>
          </ScrollView>
        ) : (
          <View style={{width, flex: 1, paddingTop: 8,
            paddingLeft: Math.max(pad, (layout.contentWidth - layout.measure) / 2),
            paddingRight: layout.railInset}}>
            <View style={{width: layout.measure, flex: 1}}>
              <Grid columns={layout.columns} gap={layout.columns === 2 ? 8 : 0}>
                {item.sp.columns.map((col: typeof merged, ci: number) => (
                  <ScrollView key={ci} style={{height: layout.availableHeight}}
                    showsVerticalScrollIndicator={false}>
                    <VStack gap={4}>{col.map(renderPassage)}</VStack>
                  </ScrollView>
                ))}
              </Grid>
            </View>
          </View>
        )} />

      {/* Glass segmented rail: Astryx GlassSurface capsule with an
          explicit height from the item count (44dp glass buttons +
          6dp gaps + 6dp padding) — it hugs its buttons exactly,
          never stretches (build 7) and never depends on ScrollView
          sizing inside an absolute capsule (build 10 white top
          segment). The open panel's button is primary glass (accent
          tint, same circle shape); isPressed is NOT used here — its
          ToggleButton pressed fill layers an opaque white segment
          over the glass circle. */}
      <GlassSurface cornerRadius="capsule"
        style={[styles.rail, {top: headerHeight + 8, width: 56,
          height: Math.min(
            railItems.length * 50 + 6,
            Math.max(120, height - headerHeight - 40))}]}>
        <ScrollView showsVerticalScrollIndicator={false}
          contentContainerStyle={{gap: 6, alignItems: 'center'}}>
        {railItems.map(item => (
          <IconButton key={item.panel} icon={item.icon as never} label={item.label}
            accessibilityLabel={panel === item.panel
              ? `${item.label}, open` : item.label}
            variant={panel === item.panel ? 'primary' : 'secondary'}
            surface="glass" size="sm"
            onPress={() => setPanel(panel === item.panel ? 'none' : item.panel)} />
        ))}
        </ScrollView>
      </GlassSurface>
      <View style={{paddingLeft: Math.max(pad, (layout.contentWidth - layout.measure) / 2),
        paddingRight: layout.railInset + Math.max(pad, (layout.contentWidth - layout.measure) / 2),
        paddingBottom: 4, height: 24, justifyContent: 'center'}}>
        <ProgressBar label="Reading progress" isLabelHidden value={percent} max={100} />
      </View>
      {/* Span card anchored to the tap (above/below, clamped, phi
          width) — Astryx Popover's trigger is a View-wrapped button
          and cannot nest in inline Text; see anchoredPopoverLayout. */}
      <Modal visible={!!spanAt} transparent animationType="fade"
        onRequestClose={() => setSpanAt(null)}>
        <Pressable style={styles.scrim} onPress={() => setSpanAt(null)}>
          {spanAt && (() => {
            const anchor = anchoredPopoverLayout(spanAt, window,
              layout.popoverWidth);
            return (
          <View onStartShouldSetResponder={() => true}
            style={{position: 'absolute', left: anchor.left,
              width: anchor.width, maxHeight: anchor.maxHeight,
              ...(anchor.placement === 'below'
                ? {top: anchor.top} : {bottom: anchor.bottom})}}>
          <Card padding={3}><ScrollView showsVerticalScrollIndicator={false}>
          <VStack gap={3}>
            <HStack gap={2} vAlign="center">
              <View style={{flex: 1}} />
              <IconButton icon="close" label="Close" variant="secondary"
                size="sm" onPress={() => setSpanAt(null)} />
            </HStack>
            {span && <SpanDetail span={span} />}
            {span && (
              <Button label="Look up" variant="secondary" icon="fileText"
                onPress={() => {
                  setLookup(span.text); setSpanAt(null); setPanel('dictionary');
                }} />)}
            {plugins.has('character-practice') && span && (
              <Button label={practice.includes(span.text) ? 'Remove from practice' : 'Add to practice'}
                variant="secondary" onPress={() => {
                  const next = practice.includes(span.text)
                    ? practice.filter(w => w !== span.text) : [...practice, span.text];
                  setPractice(next); void setJSON(key.practice(book.meta.slug), next);
                }} />)}
          </VStack></ScrollView></Card>
          </View>); })()}
        </Pressable>
      </Modal>

      <BottomSheet isOpen={panel !== 'none'} label="Reader panel" height="capped"
        onOpenChange={open => { if (!open) { setPanel('none'); setMenuPassage(null); } }}>
        <ScrollView ref={panelScrollRef} showsVerticalScrollIndicator={false}
          style={{backgroundColor: tokens.color.backgroundSurface}}
          contentContainerStyle={{paddingTop: 8, paddingBottom: 24,
            alignItems: 'center'}}>
        <View style={{width: '100%', maxWidth: layout.sheetMeasure}}>
        {panel === 'menu' && (
          <VStack gap={2}>
            <HStack gap={2} vAlign="center">
              <Heading level={3}>{menuPassage ? displayRef(menuPassage) : ''}</Heading>
              <Badge label="selected" variant="info" />
            </HStack>
            <Button label={menuPassage && bookmarks.includes(menuPassage) ? 'Remove bookmark' : 'Bookmark'}
              icon="bookmark" variant="secondary"
              onPress={() => menuPassage && toggleBookmark(menuPassage)} />
            <Button label={menuPassage && highlights.includes(menuPassage) ? 'Remove highlight' : 'Highlight'}
              icon="notebookText" variant="secondary"
              onPress={() => menuPassage && toggleHighlight(menuPassage)} />
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {entities.length > 0 &&
              <Button label="Entity index" variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('annotations') && (<>
              <AstryxTextInput label="Annotation" isLabelHidden
                placeholder="Annotation…" value={noteDraft}
                onChange={setNoteDraft} />
              <Button label="Save annotation" variant="primary" onPress={() => {
                if (!menuPassage || !noteDraft.trim()) return;
                const next = {...notes, [menuPassage]: noteDraft.trim()};
                setNotes(next); void setJSON(key.notes(book.meta.slug), next);
                setNoteDraft(''); setPanel('none'); setMenuPassage(null);
              }} />
              <Button label="Annotations" variant="secondary" onPress={() => setPanel('notes')} />
            </>)}
            <Button label="Dictionary" variant="secondary" icon="fileText"
              onPress={() => setPanel('dictionary')} />
            <Button label="Settings" variant="secondary" onPress={() => setPanel('settings')} />
            <Button label="Cancel" variant="secondary" onPress={() => { setPanel('none'); setMenuPassage(null); }} />
          </VStack>)}
        {panel === 'settings' && (
          <VStack gap={4}>
            <Heading level={3}>Settings</Heading>
            {!!demoPassage && (
              <View style={[styles.demo, {borderColor: tokens.color.border, backgroundColor: tokens.color.backgroundBody}]}>
                <Badge label="Demo" variant="info" />
                {!!demoPassage.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
                  lineHeight: sizes.zh * 1.65 * lineSpacing, fontFamily: font,
                  color: tokens.color.textPrimary}}>{demoPassage.zh}</RNText>}
                {!!demoPassage.py && settings.showPinyin !== false &&
                  <RNText style={{fontSize: sizes.py, fontStyle: 'italic',
                    color: tokens.color.textSecondary}}>{demoPassage.py}</RNText>}
                {!!demoPassage.en && settings.showEnglish !== false &&
                  <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
                    lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font,
                    color: tokens.color.textPrimary}}>{demoPassage.en}</RNText>}
              </View>)}
            <Slider label="Text size" min={14} max={24} step={1} value={textSize}
              valueDisplay="text" valueText={`${textSize} pt`}
              onChange={(v: number) => update('textSize', Math.round(v))} />
            <HStack gap={2} vAlign="center">
              <Button label="A−" variant="secondary" onPress={() => update('textSize', Math.max(14, textSize - 1))} />
              <Button label="A+" variant="secondary" onPress={() => update('textSize', Math.min(24, textSize + 1))} />
            </HStack>
            <Slider label="Line spacing" min={0.85} max={1.3} step={0.05}
              value={lineSpacing} valueDisplay="text"
              valueText={`${Math.round(lineSpacing * 100)}%`}
              onChange={(v: number) => update('lineSpacing', Math.round(v * 20) / 20)} />
            <Slider label="Margins" min={12} max={40} step={4}
              value={marginWidth} valueDisplay="text"
              valueText={`${marginWidth} pt`}
              onChange={(v: number) => update('marginWidth', Math.round(v / 4) * 4)} />
            <Selector label="Font" variant="secondary" options={FONTS}
              value={String(settings.font ?? 'system')}
              onChange={(v: string) => update('font', v)} />
            <Divider />
            {[...(book.meta.settings ?? []),
              ...(book.views ?? []).flatMap(v => v.settings ?? [])]
              .filter((s, i, arr) => arr.findIndex(x => x.id === s.id) === i)
              .filter(s => !['fontSize', 'columnMode', 'lineSpacing', 'marginWidth'].includes(s.id))
              .map(s => s.type === 'toggle' ? (
              <Switch key={s.id} label={s.label} value={settings[s.id] !== false}
                onChange={(v: boolean) => update(s.id, v)} />
            ) : s.type === 'segmented' ? (
              <SegmentedControl key={s.id} label={s.label} layout="fill"
                value={String(settings[s.id] ?? s.default ?? '')}
                onChange={(v: string) => update(s.id, v)}>
                {(s.options ?? []).map(o =>
                  <SegmentedControlItem key={o} value={o} label={o} />)}
              </SegmentedControl>
            ) : (
              <Slider key={s.id} label={s.label} min={s.min ?? 12} max={s.max ?? 32} step={1}
                value={Number(settings[s.id] ?? s.default ?? s.min ?? 12)} valueDisplay="text"
                onChange={(v: number) => update(s.id, Math.round(v))} />
            ))}
            <SegmentedControl label="Theme" layout="fill" value={themeChoice}
              onChange={pickTheme}>
              {THEME_OPTIONS.map(t =>
                <SegmentedControlItem key={t.slug} value={t.slug}
                  label={t.slug === bookTheme ? `${t.label} •` : t.label} />)}
            </SegmentedControl>
          </VStack>)}
        {panel === 'contents' && (
          <VStack gap={3}><Heading level={3}>Contents</Heading>
            {/* Destinations first: with 120 chapters they would
                otherwise sit below the whole chapter list. */}
            <Button label="Bookmarks" variant="secondary" onPress={() => setPanel('bookmarks')} />
            <Button label="Highlights" variant="secondary" onPress={() => setPanel('highlights')} />
            <Button label="Dictionary" variant="secondary" onPress={() => setPanel('dictionary')} />
            <Button label="Reading stats" variant="secondary" onPress={() => setPanel('stats')} />
            {plugins.has('annotations') &&
              <Button label="Annotations" variant="secondary" onPress={() => setPanel('notes')} />}
            {entities.length > 0 &&
              <Button label="Entity index" variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {chapters.length > 0 && <Divider />}
            {/* Chapter picker: Astryx List/ListItem, jump to the
                chapter's first passage (cumulative declared counts).
                A chapter note labels layer coverage for that chapter
                only (sanguo Ch. 1 pinyin + English). */}
            <View onLayout={e => scrollContentsToCurrent(
              e.nativeEvent.layout.y, e.nativeEvent.layout.height)}>
            <List>
              {chapters.map((c, i) => (
                <ListItem key={c.id} label={c.title}
                  description={[`${c.passages} passages`, c.note]
                    .filter(Boolean).join(' · ')}
                  isSelected={i === currentChapter}
                  stateLabel={i === currentChapter ? 'Current chapter' : undefined}
                  onPress={() => {
                    goToPassage(starts[i]);
                    setMenuPassage(merged[starts[i]]?.id ?? null);
                    setPanel('none');
                  }} />
              ))}
            </List>
            </View>
          </VStack>)}
        {panel === 'search' && (
          <VStack gap={3}><Heading level={3}>Search</Heading>
            <SearchInput label="Search this book" placeholder="Search this book"
              value={search} onChange={setSearch} hasCancel={false} />
            {!!search.trim() && searchResults.length === 0 && <EmptyState title="No results" isCompact />}
            {searchMatches.length > 0 && (
              <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                {searchMatches.length > searchResults.length
                  ? `Showing ${searchResults.length} of ${searchMatches.length} results`
                  : `${searchMatches.length} result${searchMatches.length === 1 ? '' : 's'}`}
              </Text>)}
            {searchResults.map(p => (
              <Pressable key={p.id} accessibilityLabel={displayRef(p.id)} onPress={() => {
                goToPassage(merged.findIndex(m => m.id === p.id));
                setMenuPassage(p.id); setPanel('none');
              }}>
                <Card padding={3}><VStack gap={1}>
                  <Badge label={displayRef(p.id)} variant="neutral" />
                  <Text type="body">{p.zh ?? p.en ?? ''}</Text>
                  {!!p.zh && !!p.en && <Text type="body" color="secondary">{p.en}</Text>}
                </VStack></Card>
              </Pressable>))}
          </VStack>)}
        {panel === 'bookmarks' && (
          <VStack gap={3}><Heading level={3}>Bookmarks</Heading>
            {!!currentRef && (
              <Button
                label={bookmarks.includes(currentRef)
                  ? `Remove bookmark ${displayRef(currentRef)}`
                  : `Bookmark ${displayRef(currentRef)}`}
                icon="bookmark" variant="secondary"
                onPress={() => toggleBookmark(currentRef)} />)}
            {bookmarks.length === 0
              ? <EmptyState title="No bookmarks" isCompact />
              : bookmarks.map(ref => (
                <Card key={ref} padding={3}><VStack gap={2}>
                  <Badge label={displayRef(ref)} variant="neutral" />
                  <Text type="body">{merged.find(m => m.id === ref)?.zh ??
                    merged.find(m => m.id === ref)?.en ?? ''}</Text>
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(merged.findIndex(m => m.id === ref));
                      setMenuPassage(ref); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Remove" variant="destructive" icon="trash"
                      onPress={() => toggleBookmark(ref)} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'highlights' && (
          <VStack gap={3}><Heading level={3}>Highlights</Heading>
            <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
              {`${highlights.length} highlights · ${Object.keys(notes).length} annotations · ${bookmarks.length} bookmarks`}
            </Text>
            {!!currentRef && (
              <Button
                label={highlights.includes(currentRef)
                  ? `Remove highlight ${displayRef(currentRef)}`
                  : `Highlight ${displayRef(currentRef)}`}
                icon="notebookText" variant="secondary"
                onPress={() => toggleHighlight(currentRef)} />)}
            <Button label="Export markdown" icon="share" variant="primary"
              isDisabled={exportCount(exportInput) === 0}
              onPress={exportMarks} />
            {highlights.length === 0
              ? <EmptyState title="No highlights" isCompact />
              : [...highlights]
                  .sort((a, b) =>
                    (merged.findIndex(m => m.id === a) + 1 || Number.MAX_SAFE_INTEGER) -
                    (merged.findIndex(m => m.id === b) + 1 || Number.MAX_SAFE_INTEGER))
                  .map(ref => (
                <Card key={ref} padding={3}><VStack gap={2}>
                  <Badge label={displayRef(ref)} variant="neutral" />
                  <Text type="body">{merged.find(m => m.id === ref)?.zh ??
                    merged.find(m => m.id === ref)?.en ?? ''}</Text>
                  {!!merged.find(m => m.id === ref)?.zh &&
                    !!merged.find(m => m.id === ref)?.en &&
                    <Text type="body" color="secondary">
                      {merged.find(m => m.id === ref)?.en ?? ''}</Text>}
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(merged.findIndex(m => m.id === ref));
                      setMenuPassage(ref); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Remove" variant="destructive" icon="trash"
                      onPress={() => toggleHighlight(ref)} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'dictionary' && (
          <VStack gap={3}><Heading level={3}>Dictionary</Heading>
            <SearchInput label="Look up a word" placeholder="Look up a word"
              value={lookup} onChange={setLookup} hasCancel={false} />
            <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
              {dictionary.length > 0
                ? `${dictionary.length} entries in this book · system dictionary isn't available in this build`
                : `Words in this book · system dictionary isn't available in this build`}
            </Text>
            {lookup.trim() && lookupEntries.length === 0 &&
              occurrences.total === 0 &&
              <EmptyState title="Not in this book" isCompact />}
            {lookupEntries.map(e => (
              <Card key={`${e.text}-${e.kind}`} padding={3}>
                <SpanDetail span={{passageId: '', kind: e.kind,
                  text: e.text, detail: e.detail}} />
              </Card>))}
            {lookupTotal > lookupEntries.length &&
              <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                {`Showing ${lookupEntries.length} of ${lookupTotal} entries`}
              </Text>}
            {occurrences.total > 0 && <>
              <Heading level={4}>
                {`In this book · ${occurrences.total} passage${occurrences.total === 1 ? '' : 's'}`}
              </Heading>
              {occurrences.shown.map(o => (
                <Pressable key={o.id} accessibilityLabel={displayRef(o.id)}
                  onPress={() => {
                    goToPassage(o.index); setMenuPassage(o.id); setPanel('none');
                  }}>
                  <Card padding={3}><VStack gap={1}>
                    <Badge label={displayRef(o.id)} variant="neutral" />
                    <Text type="body">{o.snippet}</Text>
                  </VStack></Card>
                </Pressable>))}
              {occurrences.total > occurrences.shown.length &&
                <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                  {`Showing ${occurrences.shown.length} of ${occurrences.total} passages`}
                </Text>}
            </>}
          </VStack>)}
        {panel === 'stats' && (
          <VStack gap={4}><Heading level={3}>Reading stats</Heading>
            <ProgressBar label="Reading progress" isLabelHidden
              value={percent} max={100} />
            <MetadataList>
              <MetadataListItem label="Progress">
                {`${percent}% · ${displayRef(currentRef)} of ${merged.length} passages`}
              </MetadataListItem>
              {minutesLeftChapter !== null &&
                <MetadataListItem label="Left in chapter">
                  {formatMinutes(minutesLeftChapter)}
                </MetadataListItem>}
              <MetadataListItem label="Left in book">
                {formatMinutes(minutesLeftBook)}
              </MetadataListItem>
              <MetadataListItem label="Today">
                {formatSeconds(stats.todaySeconds)}
              </MetadataListItem>
              <MetadataListItem label="Total reading time">
                {formatSeconds(stats.totalSeconds)}
              </MetadataListItem>
              <MetadataListItem label="Sessions">
                {String(stats.sessions)}
              </MetadataListItem>
            </MetadataList>
            <Divider />
            <Heading level={4}>Read aloud</Heading>
            <SegmentedControl label="Language" layout="fill" value={speechLang}
              onChange={(v: string) => update('speechLang', v)}>
              <SegmentedControlItem value="auto" label="Auto" />
              <SegmentedControlItem value="zh" label="中文" />
              <SegmentedControlItem value="en" label="English" />
            </SegmentedControl>
            <Slider label="Rate" min={0.5} max={1.5} step={0.1}
              value={speechRate} valueDisplay="text"
              valueText={`${speechRate.toFixed(1)}×`}
              onChange={(v: number) =>
                update('speechRate', Math.round(v * 10) / 10)} />
            <Card padding={3}><VStack gap={2}>
              <Badge label="Not in this build" variant="warning" />
              <Text type="body" color="secondary">
                {`Speech isn't in this build yet — no speech engine ships with the app. This is the queue it will read, from ${displayRef(currentRef)}.`}
              </Text>
            </VStack></Card>
            {speechQueue.map((c, i) => (
              <Card key={`${c.id}-${i}`} padding={3}><VStack gap={1}>
                <HStack gap={2} vAlign="center">
                  <Badge label={displayRef(c.id)} variant="neutral" />
                  <Badge label={c.language} variant="info" />
                </HStack>
                <Text type="body">{c.text}</Text>
              </VStack></Card>))}
          </VStack>)}
        {panel === 'practice' && (
          <VStack gap={3}><Heading level={3}>Practice</Heading>
            {practice.length === 0
              ? (<><EmptyState title="Nothing to practice yet" isCompact />
                <Heading level={3}>Dictionary</Heading>
                {book.spans.filter(sp => sp.kind === 'vocab').map(sp => (
                  <Card key={sp.text} padding={3}><SpanDetail span={sp} /></Card>))}</>)
              : (<>
                <Card padding={3}><VStack gap={3}>
                  <RNText style={{fontSize: 44, textAlign: 'center',
                    color: tokens.color.textPrimary}}>{practice[drill % practice.length]}</RNText>
                  {revealed
                    ? <SpanDetail span={{passageId: '', kind: 'vocab',
                        text: practice[drill % practice.length],
                        detail: practiceDetail(practice[drill % practice.length])}} />
                    : <Button label="Reveal" variant="secondary" onPress={() => setRevealed(true)} />}
                  <TracePad char={practice[drill % practice.length][0]} />
                  <HStack gap={2}>
                    <Button label="Again" variant="secondary" onPress={() => setRevealed(false)} />
                    <Button label="Got it" variant="primary" onPress={() => {
                      setDrill(d => d + 1); setRevealed(false); }} />
                  </HStack>
                </VStack></Card>
                <Heading level={3}>Dictionary</Heading>
                {practice.map(w => (
                  <Card key={w} padding={3}>
                    <SpanDetail span={{passageId: '', kind: 'vocab', text: w,
                      detail: practiceDetail(w)}} />
                  </Card>))}
              </>)}
          </VStack>)}
        {panel === 'notes' && (
          <VStack gap={3}><Heading level={3}>Annotations</Heading>
            <Button label="Export markdown" icon="share" variant="secondary"
              isDisabled={exportCount(exportInput) === 0}
              onPress={exportMarks} />
            {Object.keys(notes).length === 0
              ? <EmptyState title="No annotations" isCompact />
              : Object.entries(notes).sort().map(([pid, n]) => (
                <Card key={pid} padding={3}><VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Citation source={{title: 'Annotation'}} number={noteNumbers[pid]} variant="number" />
                    <Badge label={displayRef(pid)} variant="neutral" />
                  </HStack>
                  <RNText style={{fontFamily: 'Georgia', fontSize: 15, lineHeight: 22,
                    color: tokens.color.textSecondary}}>
                    {merged.find(m => m.id === pid)?.zh ?? merged.find(m => m.id === pid)?.en ?? ''}</RNText>
                  <Text type="body">{n}</Text>
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(merged.findIndex(m => m.id === pid));
                      setMenuPassage(pid); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Delete" variant="destructive" icon="trash" onPress={() => {
                      const next = {...notes}; delete next[pid];
                      setNotes(next); void setJSON(key.notes(book.meta.slug), next);
                    }} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'entities' && (
          <VStack gap={3}><Heading level={3}>Entity index</Heading>
            {entities.map(ent => {
              const count = merged.filter(pg => (pg.en ?? '').includes(ent.name)).length;
              return (
                <Pressable key={ent.name} accessibilityLabel={ent.name}
                  onPress={e => openSpan({passageId: '', kind: ent.kind, text: ent.name, detail: ent.detail}, e)}>
                  <Card padding={3}><VStack gap={1}>
                    <HStack gap={2} vAlign="center">
                      <Text type="body" weight="semibold">{ent.name}</Text>
                      <Badge label={ent.kind} variant="success" />
                      <Text type="supporting" color="secondary">{`${count} passage${count === 1 ? '' : 's'}`}</Text>
                    </HStack>
                    <Text type="body" color="secondary">{ent.detail}</Text>
                  </VStack></Card>
                </Pressable>);
            })}
          </VStack>)}
        </View>
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

function Shell({onTheme}: {onTheme: (slug: string) => void}) {
  const {tokens} = useAstryx();
  const [installed, setInstalled] = useState<BookPackage[]>([]);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const books = installed;
  const refresh = useCallback(async (list: BookPackage[]) => {
    let changed = false; const next = [...list];
    for (let i = 0; i < next.length; i++) {
      const upd = await checkUpdate(next[i]);
      if (upd) { next[i] = upd; changed = true; }
    }
    if (changed) { setInstalled(next); await saveInstalled(next);
      setNotice('Books updated from their sources.'); }
    else setNotice('');
  }, []);
  useEffect(() => { loadInstalled().then(list => { setInstalled(list); void refresh(list); }); },
    [refresh]);
  const install = async (url: string) => {
    try {
      const pkg = await fetchPackage(url);
      const next = [...installed.filter(b => b.meta.slug !== pkg.meta.slug), pkg];
      setInstalled(next); await saveInstalled(next);
      setNotice(`Installed ${pkg.meta.title}.`);
    } catch (e) { setNotice(`Install failed: ${e instanceof Error ? e.message : e}`); }
  };
  const open = books.find(b => b.meta.slug === openSlug);
  // Paint the FULL window in the theme background, then inset content
  // to the safe area: the Duo's right iOS info/status strip and bottom
  // inset otherwise show unpainted white and screens look shifted
  // upper-left (build 7 Duo verdict).
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
    <SafeAreaView style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
      {open
        ? <Reader book={open} onTheme={onTheme} onBack={() => setOpenSlug(null)} />
        : <Library books={books} notice={notice} onInstall={install}
            onRemove={slug => { const next = installed.filter(b => b.meta.slug !== slug);
              setInstalled(next); void saveInstalled(next); }}
            onRefresh={() => void refresh(installed)}
            onOpen={b => setOpenSlug(b.meta.slug)} />}
    </SafeAreaView>
    </View>
  );
}

export function App() {
  const [themeSlug, setThemeSlug] = useState('neutral');
  return (
    <AstryxAppRoot theme={themeFor(themeSlug)}>
      <Shell onTheme={setThemeSlug} />
    </AstryxAppRoot>
  );
}

const styles = StyleSheet.create({
  cover: {width: '100%', height: '100%', borderRadius: 8},
  bookMenu: {position: 'absolute', top: 6, right: 6},
  addSlot: {width: '100%', height: '100%', borderRadius: 8, borderWidth: 1.5,
    borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center'},
  row: {flexDirection: 'row', gap: 20},
  col: {flex: 1},
  demo: {borderWidth: 1, borderRadius: 12, padding: 14, gap: 6},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.35)'},
  passage: {borderWidth: 1, borderColor: 'transparent', borderRadius: 10, padding: 6},
  marginWidgets: {position: 'absolute', right: 0, top: 0, gap: 6, alignItems: 'center', overflow: 'hidden'},
  trace: {height: 180, borderWidth: 1, borderRadius: 12, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center'},
  traceChar: {fontSize: 140, opacity: 0.25},
  traceDot: {position: 'absolute', width: 6, height: 6, borderRadius: 3},
  rail: {position: 'absolute', right: 10,
    padding: 6, alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12,
    shadowOffset: {width: 0, height: 4}, elevation: 4},
});
