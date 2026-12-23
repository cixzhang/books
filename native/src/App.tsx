// Threadbound Books — native reader. Books are packages (data),
// installed by URL/QR/catalog only — NO book data ships in the app.
// Design guardrails (AGENTS.md, from Cindy's screen review 2026-12-22):
// consistent top-bar nav frame on every screen; contained buttons, one
// primary per surface; no instruction text — UX is self-explanatory;
// reading area is sacred (plugins augment, never add words that could
// be mistaken for content); references are line refs, not page numbers.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  FlatList, Image, Modal, Pressable, SafeAreaView, ScrollView, StyleSheet,
  Text as RNText, TextInput, View, useWindowDimensions,
} from 'react-native';
import {
  AppHeader, AspectRatio, AstryxAppRoot, Badge, BottomSheet, Button, Card,
  Center, Citation, Divider, EmptyState, Grid, Heading, IconButton, Layout,
  LayoutContent, ProgressBar, SegmentedControl, SegmentedControlItem,
  Selector, Slider, Switch, Text, VStack, HStack,
  neutralTheme, tokenOverridesFromCssVariables, withTokenOverrides, useAstryx,
} from '@astryxdesign/react-native';
import type {ThemeDefinition} from '@astryxdesign/react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {
  DEFAULT_CATALOG, checkUpdate, fetchCatalog, fetchPackage, getJSON, key,
  loadInstalled, saveInstalled, setJSON, type CatalogEntry,
} from './store';
import {defaultSettings, type BookPackage, type SettingsValues, type Span} from './types';
import {lineRef, paginate, readerLayout, typeSizes} from './paginate';

const THEMES: Record<string, Record<string, string>> = {
  'cindy-midnight': {'--color-background-body': 'light-dark(#faf6ee,#171410)',
    '--color-accent': 'light-dark(#8a6d3b,#c9a86a)'},
  'cindy-matcha': {'--color-background-body': 'light-dark(#f6f8f1,#141a12)',
    '--color-accent': 'light-dark(#5f7a4e,#9db98a)'},
  'wada-garden': {'--color-accent': 'light-dark(#9b5a6b,#c48a99)'},
};
export const THEME_OPTIONS = [
  {slug: 'auto', label: 'Auto'},
  {slug: 'neutral', label: 'Neutral'},
  {slug: 'cindy-midnight', label: 'Midnight'},
  {slug: 'cindy-matcha', label: 'Matcha'},
  {slug: 'wada-garden', label: 'Wada'},
] as const;
function themeFor(slug?: string): ThemeDefinition {
  const t = slug ? THEMES[slug] : undefined;
  if (!t) return neutralTheme;
  return {...withTokenOverrides(neutralTheme, {
    light: tokenOverridesFromCssVariables(t, 'light'),
    dark: tokenOverridesFromCssVariables(t, 'dark')}), name: slug ?? 'neutral'};
}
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
  return <AppHeader title={title} subtitle={subtitle}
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
  const {width} = useWindowDimensions();
  const measure = Math.min(width, 720);
  const pad = width < 500 ? 16 : 24;
  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [perm, requestPerm] = useCameraPermissions();
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [catalogError, setCatalogError] = useState('');
  useEffect(() => { fetchCatalog(DEFAULT_CATALOG).then(setCatalog)
    .catch(e => setCatalogError(e instanceof Error ? e.message : String(e))); }, []);
  useEffect(() => { books.forEach(async b => {
    const p = await getJSON<{percent: number}>(key.progress(b.meta.slug), {percent: 0});
    setProgress(prev => ({...prev, [b.meta.slug]: p.percent}));
  }); }, [books]);
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
      <TopBar title="Threadbound Books" actions={
        <IconButton icon="refresh" label="Refresh" variant="secondary" onPress={onRefresh} />} />
      <ScrollView contentContainerStyle={{alignItems: 'center', paddingBottom: 48}}>
        <View style={{width: measure, padding: pad}}>
        <Layout height="auto" padding={0} content={<LayoutContent>
        <VStack gap={4}>
          {!!notice && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{notice}</Text>}
          {books.length === 0
            ? <EmptyState title="Your library is empty" icon="notebookText" />
            : <Grid columns={{minWidth: 128, max: 4, repeat: 'fill'}} gap={3} rowGap={4}>
              {books.map(b => (
                <Pressable key={b.meta.slug} onPress={() => onOpen(b)}
                  accessibilityLabel={b.meta.title}>
                  <VStack gap={1.5}>
                    <AspectRatio ratio={0.68}>
                      <Image resizeMode="cover" style={styles.cover}
                        source={{uri: b.coverUrl}} />
                    </AspectRatio>
                    <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}>{b.meta.title}</Text>
                    <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                      {b.meta.subtitle ?? b.meta.author ?? ''}</Text>
                    <ProgressBar label={`${b.meta.title} progress`} isLabelHidden
                      value={progress[b.meta.slug] ?? 0} max={100} />
                    <Button label="Remove" variant="destructive" size="sm"
                      onPress={() => onRemove(b.meta.slug)} />
                  </VStack>
                </Pressable>
              ))}
            </Grid>}
          <VStack gap={3}>
            <Heading level={3}>Catalog</Heading>
            {!!catalogError && <Text type="body" color="secondary">{`Catalog unavailable: ${catalogError}`}</Text>}
            {catalog.map(c => {
              const installed = books.some(b => b.meta.slug === c.slug);
              return (
                <HStack key={c.slug} gap={2} vAlign="center">
                  <VStack gap={0.5}>
                    <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}>{c.title}</Text>
                    {!!c.subtitle && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{c.subtitle}</Text>}
                  </VStack>
                  {/* State change keeps its width: same contained button,
                      check icon replaces the word. */}
                  <View style={{width: 104}}>
                    <Button label={installed ? 'Installed' : 'Install'}
                      icon={installed ? 'check' : undefined}
                      variant="secondary" isDisabled={installed}
                      onPress={() => onInstall(c.url)} />
                  </View>
                </HStack>);
            })}
          </VStack>
          <Divider />
          <VStack gap={2}>
            <Heading level={3}>Add book</Heading>
            <TextInput value={url} onChangeText={setUrl} autoCapitalize="none"
              placeholder="Book URL" accessibilityLabel="Book URL"
              style={[styles.input, {color: tokens.color.textPrimary,
                borderColor: tokens.color.border}]} />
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
        </LayoutContent>} />
        </View>
      </ScrollView>
    </View>
  );
}

type Panel = 'none' | 'settings' | 'menu' | 'practice' | 'notes' |
  'entities' | 'contents' | 'search' | 'bookmarks';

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
      <HStack gap={2} vAlign="center">
        <Heading level={2}>{span.text}</Heading>
        <Badge label={span.kind} variant="info" />
      </HStack>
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
  const {width, height} = useWindowDimensions();
  const [settings, setSettings] = useState<SettingsValues>(defaultSettings(book.meta));
  const [panel, setPanel] = useState<Panel>('none');
  const [span, setSpan] = useState<Span | null>(null);
  const [practice, setPractice] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [noteDraft, setNoteDraft] = useState('');
  const [menuPassage, setMenuPassage] = useState<string | null>(null);
  const [themeChoice, setThemeChoice] = useState('auto');
  const [search, setSearch] = useState('');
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
    getJSON<string>(key.theme(book.meta.slug), 'auto').then(choice => {
      setThemeChoice(choice);
      onTheme(choice === 'auto' ? bookTheme : choice);
    });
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
  const sizes = typeSizes(textSize);
  const font = fontFamily(String(settings.font ?? 'system'));
  // Layout is automatic from available space — no layout setting.
  const layout = readerLayout(Math.max(300, width - 84), height); // reserve rail inset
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
  const spreads = useMemo(() => paginate(merged, layout, sizes, p => ({
    showPinyin: settings.showPinyin !== false,
    showEnglish: settings.showEnglish !== false,
    spanCount: spansFor(p.id).length,
    hasNote: !!notes[lineRef(p.id)],
  })), [merged, layout.columns, layout.columnWidth, layout.availableHeight,
    layout.innerSideBySide, textSize, settings.showPinyin, settings.showEnglish, notes]);
  const listRef = useRef<FlatList>(null);
  const spreadKey = `${layout.columns}-${Math.round(layout.columnWidth)}-${textSize}-${settings.showPinyin}-${settings.showEnglish}`;
  const goToPassage = useCallback((passageIndex: number) => {
    anchorRef.current = passageIndex;
    const idx = spreads.findIndex(sp => sp.firstIndex > passageIndex);
    const target = idx === -1 ? spreads.length : idx;
    listRef.current?.scrollToIndex(
      {index: Math.min(target, spreads.length), animated: false});
  }, [spreads]);
  useEffect(() => {
    const t = setTimeout(() => goToPassage(anchorRef.current), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spreadKey]);
  const chapterTitle = book.meta.chapters?.[0]?.title ?? '';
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
          onPress={() => setSpan(mark)}
          style={{color: tokens.color.accent, textDecorationLine: 'underline'}}>
          {mark.text}</RNText>);
      rest = rest.slice(best + mark.text.length);
    }
    return parts;
  };
  const renderPassage = (raw: (typeof book.passages)[number]) => {
    const p = {...raw, ...(aug[lineRef(raw.id)] ?? {})};
    const ref = lineRef(p.id);
    const isContinuation = p.id.includes('#');
    const marked = menuPassage === ref;
    const entitySpans: Span[] = entities.map(e => ({passageId: ref, kind: e.kind, text: e.name, detail: e.detail}));
    return (
    <Pressable key={p.id}
      onLongPress={() => { setMenuPassage(ref); setPanel('menu'); }}
      style={marked ? [styles.marked, {borderColor: tokens.color.accent,
        backgroundColor: tokens.color.backgroundBody}] : styles.passage}>
      <View style={sideBySide ? styles.row : undefined}>
        <View style={sideBySide ? styles.col : undefined}>
          {!!p.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
            lineHeight: sizes.zh * 1.65, fontFamily: font,
            color: tokens.color.textPrimary}}>
            {renderMarked(p.zh, ref, spansFor(ref))}</RNText>}
          {!!p.py && settings.showPinyin !== false &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.py,
              lineHeight: sizes.py * 1.45, fontStyle: 'italic', opacity: 0.68, marginTop: 4,
              color: tokens.color.textPrimary}}>{p.py}</RNText>}
          {!p.zh && !!p.en &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6, fontFamily: font,
              color: tokens.color.textPrimary}}>{renderMarked(p.en, ref, entitySpans)}</RNText>}
        </View>
        {!!p.zh && !!p.en && settings.showEnglish !== false &&
          <View style={sideBySide ? styles.col : undefined}>
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6, fontFamily: font,
              color: tokens.color.textPrimary}}>{renderMarked(p.en, ref, entitySpans)}</RNText>
          </View>}
      </View>
      {/* Margin widgets only — no plugin words in the reading area. */}
      {!isContinuation && (notes[ref] || bookmarks.includes(ref)) && (
        <View style={styles.marginWidgets}>
          {!!notes[ref] && (
            <Pressable accessibilityLabel={`Annotation ${noteNumbers[ref]}`}
              onPress={() => { setMenuPassage(ref); setPanel('notes'); }}>
              <Citation source={{title: 'Annotation'}} number={noteNumbers[ref]} variant="number" />
            </Pressable>)}
          {bookmarks.includes(ref) &&
            <IconButton icon="bookmarkFill" label="Bookmarked" variant="secondary" size="sm"
              onPress={() => { setMenuPassage(ref); setPanel('bookmarks'); }} />}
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
    {icon: 'bookmark', label: 'Bookmarks', panel: 'bookmarks' as Panel},
    ...(book.meta.plugins ?? []).flatMap((pl): {icon: string; label: string; panel: Panel}[] => pl.rail
      ? [{icon: pl.rail.icon, label: pl.rail.label, panel: pl.rail.panel as Panel}] : []),
    ...(entities.length && !(book.meta.plugins ?? []).some(pl => pl.rail?.panel === 'entities')
      ? [{icon: 'users', label: 'Entity index', panel: 'entities' as Panel}] : []),
    {icon: 'settings', label: 'Settings', panel: 'settings' as Panel},
  ].filter((item, i, arr) => arr.findIndex(x => x.panel === item.panel) === i);
  const demoPassage = merged[0];
  const searchResults = search.trim()
    ? merged.filter(p => [p.zh, p.py, p.en].some(t => t?.toLowerCase().includes(search.toLowerCase()))).slice(0, 30)
    : [];
  const toggleBookmark = (ref: string) => {
    const next = bookmarks.includes(ref)
      ? bookmarks.filter(b => b !== ref) : [...bookmarks, ref];
    setBookmarks(next); void setJSON(key.bookmarks(book.meta.slug), next);
  };
  const practiceDetail = (w: string) =>
    book.spans.find(sp => sp.text === w)?.detail ?? '';
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
      <TopBar title={book.meta.title}
        subtitle={[chapterTitle, currentRef, `${percent}%`].filter(Boolean).join(' · ')}
        onBack={onBack}
 />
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
          <View style={{width, flex: 1, alignItems: 'center', justifyContent: 'center'}}>
            <Center axis="both" padding={4}>
            <View style={{width: Math.min(width - pad * 2, 480)}}>
            <VStack gap={3}>
              <View style={{width: Math.min(220, width * 0.52), alignSelf: 'center'}}>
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
          </View>
        ) : (
          <View style={{width, flex: 1, alignItems: 'center'}}>
            <View style={{width: layout.measure, flex: 1}}>
              <Grid columns={layout.columns} gap={layout.columns === 2 ? 8 : 0}>
                {item.sp.columns.map((col: typeof merged, ci: number) => (
                  <View key={ci} style={{height: layout.availableHeight}}>
                    <VStack gap={4}>{col.map(renderPassage)}</VStack>
                  </View>
                ))}
              </Grid>
            </View>
          </View>
        )} />

      <View style={[styles.rail, {backgroundColor: tokens.color.backgroundSurface,
        borderColor: tokens.color.border}]}>
        {railItems.map(item => (
          <IconButton key={item.panel} icon={item.icon as never} label={item.label}
            variant="secondary" surface="glass"
            isPressed={panel === item.panel}
            onPress={() => setPanel(panel === item.panel ? 'none' : item.panel)} />
        ))}
      </View>
      <View style={{paddingHorizontal: pad, paddingBottom: 10}}>
        <ProgressBar label="Reading progress" isLabelHidden value={percent} max={100} />
        <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
          {[chapterTitle, currentRef, `${percent}%`].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Modal visible={!!span} transparent animationType="fade" onRequestClose={() => setSpan(null)}>
        <Pressable style={styles.scrim} onPress={() => setSpan(null)}>
          <Card padding={3}><VStack gap={3}>
            {span && <SpanDetail span={span} />}
            {plugins.has('character-practice') && span && (
              <Button label={practice.includes(span.text) ? 'Remove from practice' : 'Add to practice'}
                variant="secondary" onPress={() => {
                  const next = practice.includes(span.text)
                    ? practice.filter(w => w !== span.text) : [...practice, span.text];
                  setPractice(next); void setJSON(key.practice(book.meta.slug), next);
                }} />)}
          </VStack></Card>
        </Pressable>
      </Modal>

      <BottomSheet isOpen={panel !== 'none'} label="Reader panel" height="hug"
        onOpenChange={open => { if (!open) { setPanel('none'); setMenuPassage(null); } }}>
        <ScrollView style={{maxHeight: height * 0.78}} showsVerticalScrollIndicator={false}>
        {panel === 'menu' && (
          <VStack gap={2}>
            <HStack gap={2} vAlign="center">
              <Heading level={3}>{menuPassage ?? ''}</Heading>
              <Badge label="selected" variant="info" />
            </HStack>
            <Button label={menuPassage && bookmarks.includes(menuPassage) ? 'Remove bookmark' : 'Bookmark'}
              icon="bookmark" variant="secondary"
              onPress={() => menuPassage && toggleBookmark(menuPassage)} />
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {entities.length > 0 &&
              <Button label="Entity index" variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('annotations') && (<>
              <TextInput value={noteDraft} onChangeText={setNoteDraft}
                placeholder="Annotation…" accessibilityLabel="Annotation"
                style={[styles.input, {color: tokens.color.textPrimary, borderColor: tokens.color.border}]} />
              <Button label="Save annotation" variant="primary" onPress={() => {
                if (!menuPassage || !noteDraft.trim()) return;
                const next = {...notes, [menuPassage]: noteDraft.trim()};
                setNotes(next); void setJSON(key.notes(book.meta.slug), next);
                setNoteDraft(''); setPanel('none'); setMenuPassage(null);
              }} />
              <Button label="Annotations" variant="secondary" onPress={() => setPanel('notes')} />
            </>)}
            <Button label="Settings" variant="secondary" onPress={() => setPanel('settings')} />
            <Button label="Cancel" variant="secondary" onPress={() => { setPanel('none'); setMenuPassage(null); }} />
          </VStack>)}
        {panel === 'settings' && (
          <VStack gap={4}>
            <Heading level={3}>Settings</Heading>
            {!!demoPassage && (
              <View style={[styles.demo, {borderColor: tokens.color.border}]}>
                <Badge label="Demo" variant="neutral" />
                {!!demoPassage.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
                  lineHeight: sizes.zh * 1.65, fontFamily: font,
                  color: tokens.color.textPrimary}}>{demoPassage.zh}</RNText>}
                {!!demoPassage.py && settings.showPinyin !== false &&
                  <RNText style={{fontSize: sizes.py, fontStyle: 'italic', opacity: 0.68,
                    color: tokens.color.textPrimary}}>{demoPassage.py}</RNText>}
                {!!demoPassage.en && settings.showEnglish !== false &&
                  <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
                    lineHeight: sizes.en * 1.6, fontFamily: font,
                    color: tokens.color.textPrimary}}>{demoPassage.en}</RNText>}
              </View>)}
            <Slider label="Text size" min={14} max={24} step={1} value={textSize}
              valueDisplay="text" valueText={`${textSize} pt`}
              onChange={(v: number) => update('textSize', Math.round(v))} />
            <HStack gap={2} vAlign="center">
              <Button label="A−" variant="secondary" onPress={() => update('textSize', Math.max(14, textSize - 1))} />
              <Button label="A+" variant="secondary" onPress={() => update('textSize', Math.min(24, textSize + 1))} />
            </HStack>
            <Selector label="Font" variant="secondary" options={FONTS}
              value={String(settings.font ?? 'system')}
              onChange={(v: string) => update('font', v)} />
            <Divider />
            {[...(book.meta.settings ?? []),
              ...(book.views ?? []).flatMap(v => v.settings ?? [])]
              .filter((s, i, arr) => arr.findIndex(x => x.id === s.id) === i)
              .filter(s => s.id !== 'fontSize' && s.id !== 'columnMode')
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
            {(book.meta.chapters ?? []).map((c, i) => (
              <Button key={c.id} label={c.title} variant="secondary"
                onPress={() => { goToPassage(i === 0 ? 0 : anchorRef.current); setPanel('none'); }} />
            ))}
            <Button label="Bookmarks" variant="secondary" onPress={() => setPanel('bookmarks')} />
            {plugins.has('annotations') &&
              <Button label="Annotations" variant="secondary" onPress={() => setPanel('notes')} />}
            {entities.length > 0 &&
              <Button label="Entity index" variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
          </VStack>)}
        {panel === 'search' && (
          <VStack gap={3}><Heading level={3}>Search</Heading>
            <TextInput value={search} onChangeText={setSearch} autoCapitalize="none"
              placeholder="Search this book" accessibilityLabel="Search this book"
              style={[styles.input, {color: tokens.color.textPrimary, borderColor: tokens.color.border}]} />
            {!!search.trim() && searchResults.length === 0 && <EmptyState title="No results" isCompact />}
            {searchResults.map(p => (
              <Pressable key={p.id} accessibilityLabel={p.id} onPress={() => {
                goToPassage(merged.findIndex(m => m.id === p.id));
                setMenuPassage(p.id); setPanel('none');
              }}>
                <Card padding={3}><VStack gap={1}>
                  <Badge label={p.id} variant="neutral" />
                  <Text type="body">{p.zh ?? p.en ?? ''}</Text>
                  {!!p.zh && !!p.en && <Text type="body" color="secondary">{p.en}</Text>}
                </VStack></Card>
              </Pressable>))}
          </VStack>)}
        {panel === 'bookmarks' && (
          <VStack gap={3}><Heading level={3}>Bookmarks</Heading>
            {bookmarks.length === 0
              ? <EmptyState title="No bookmarks" isCompact />
              : bookmarks.map(ref => (
                <Card key={ref} padding={3}><VStack gap={2}>
                  <Badge label={ref} variant="neutral" />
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
            {Object.keys(notes).length === 0
              ? <EmptyState title="No annotations" isCompact />
              : Object.entries(notes).sort().map(([pid, n]) => (
                <Card key={pid} padding={3}><VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Citation source={{title: 'Annotation'}} number={noteNumbers[pid]} variant="number" />
                    <Badge label={pid} variant="neutral" />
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
                  onPress={() => setSpan({passageId: '', kind: ent.kind, text: ent.name, detail: ent.detail})}>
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
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

function Shell({onTheme}: {onTheme: (slug: string) => void}) {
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
    else setNotice('Up to date.');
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
  return (
    <SafeAreaView style={{flex: 1}}>
      {open
        ? <Reader book={open} onTheme={onTheme} onBack={() => setOpenSlug(null)} />
        : <Library books={books} notice={notice} onInstall={install}
            onRemove={slug => { const next = installed.filter(b => b.meta.slug !== slug);
              setInstalled(next); void saveInstalled(next); }}
            onRefresh={() => void refresh(installed)}
            onOpen={b => setOpenSlug(b.meta.slug)} />}
    </SafeAreaView>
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
  input: {borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15},
  row: {flexDirection: 'row', gap: 20},
  col: {flex: 1},
  demo: {borderWidth: 1, borderRadius: 12, padding: 14, gap: 6},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center', padding: 24},
  passage: {borderWidth: 1, borderColor: 'transparent', borderRadius: 10, padding: 6},
  marked: {borderWidth: 1, borderRadius: 10, padding: 6},
  marginWidgets: {position: 'absolute', right: -6, top: 0, gap: 6, alignItems: 'center'},
  trace: {height: 180, borderWidth: 1, borderRadius: 12, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center'},
  traceChar: {fontSize: 140, opacity: 0.25},
  traceDot: {position: 'absolute', width: 6, height: 6, borderRadius: 3},
  rail: {position: 'absolute', right: 10, top: '32%', borderWidth: 1,
    borderRadius: 28, padding: 6, gap: 6, alignItems: 'center',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12,
    shadowOffset: {width: 0, height: 4}, elevation: 4},
});
