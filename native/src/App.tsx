// Books — native reader frame. Books are packages (data), discovered
// bundled or installed by URL; nothing book-specific is hardcoded.
// Frame pattern (SPEC.md): content only, long-press context menu,
// Settings in a panel (BottomSheet), span Popovers, plugin panels.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text as RNText, TextInput, View,
  useWindowDimensions,
} from 'react-native';
import {
  AspectRatio, AstryxAppRoot, Badge, BottomSheet, Button, Card, Center,
  Grid, Heading, Layout, LayoutContent, LayoutHeader,
  SegmentedControl, SegmentedControlItem, Switch, Text, VStack, HStack,
  neutralTheme, tokenOverridesFromCssVariables, withTokenOverrides, useAstryx,
} from '@astryxdesign/react-native';
import type {ThemeDefinition} from '@astryxdesign/react-native';
import {BUNDLED} from './bundled';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {
  checkUpdate, fetchPackage, getJSON, key, loadInstalled, saveInstalled, setJSON,
} from './store';
import {defaultSettings, type BookPackage, type SettingsValues, type Span} from './types';

// Book theme slug → Astryx theme (same defineTheme palettes as web).
const THEMES: Record<string, Record<string, string>> = {
  'cindy-midnight': {'--color-background-body': 'light-dark(#faf6ee,#171410)',
    '--color-accent': 'light-dark(#8a6d3b,#c9a86a)'},
  'cindy-matcha': {'--color-background-body': 'light-dark(#f6f8f1,#141a12)',
    '--color-accent': 'light-dark(#5f7a4e,#9db98a)'},
  'wada-garden': {'--color-accent': 'light-dark(#9b5a6b,#c48a99)'},
};
export const THEME_OPTIONS = [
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
const COVERS: Record<string, number> = {
  // bundled covers by slug; installed books use coverUrl
  'three-kingdoms': require('../assets/books/three-kingdoms.jpg'),
  alice: require('../assets/books/alice.jpg'),
  sanguo: require('../assets/books/sanguo.jpg'),
};

function Library({books, onOpen, onInstall, onRefresh, notice}: {
  books: BookPackage[]; onOpen: (b: BookPackage) => void;
  onInstall: (url: string) => void; onRefresh: () => void; notice: string;
}) {
  const {tokens} = useAstryx();
  const {width} = useWindowDimensions();
  // Duo (folded ~400dp, unfolded ~700-800dp): cap measure, let Grid reflow.
  const measure = Math.min(width, 720);
  const pad = width < 500 ? 16 : 24;
  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [perm, requestPerm] = useCameraPermissions();
  const [progress, setProgress] = useState<Record<string, number>>({});
  useEffect(() => { books.forEach(async b => {
    const p = await getJSON<{percent: number}>(key.progress(b.meta.slug), {percent: 0});
    setProgress(prev => ({...prev, [b.meta.slug]: p.percent}));
  }); }, [books]);
  return (
    <ScrollView style={{backgroundColor: tokens.color.backgroundBody}}
      contentContainerStyle={{alignItems: 'center', paddingBottom: 48}}>
      <View style={{width: measure, padding: pad, paddingTop: Math.max(pad, 52)}}>
      <Layout height="auto" padding={0}
        header={<LayoutHeader>
          <VStack gap={1}>
            <Heading level={2}>Threadbound Books</Heading>
            <Button label="Check updates" variant="ghost" onPress={onRefresh} />
          </VStack>
        </LayoutHeader>}
        content={<LayoutContent>
      <VStack gap={4}>
        {!!notice && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{notice}</Text>}
        <Grid columns={{minWidth: 128, max: 4, repeat: 'fill'}} gap={3} rowGap={4}>
          {books.map(b => (
            <Pressable key={b.meta.slug} onPress={() => onOpen(b)}
              accessibilityLabel={b.meta.title}>
              <VStack gap={1.5}>
                <AspectRatio ratio={0.68}>
                  <Image resizeMode="cover" style={styles.cover}
                    source={b.coverUrl ? {uri: b.coverUrl} : COVERS[b.meta.slug]} />
                </AspectRatio>
                <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}>{b.meta.title}</Text>
                <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                  {b.meta.subtitle ?? b.meta.author ?? ''}</Text>
                <Badge label={`${b.meta.kind}${b.meta.enhanced ? ' · enhanced' : ''} · ${progress[b.meta.slug] ?? 0}%`}
                  variant="neutral" />
              </VStack>
            </Pressable>
          ))}
        </Grid>
        <Card padding={3}><VStack gap={2}>
          <Heading level={3}>Add book by URL</Heading>
          <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
            Paste a book folder URL (meta.json + EPUB + cover). It installs
            on-device and updates from its source when a newer version appears.
          </Text>
          <TextInput value={url} onChangeText={setUrl} autoCapitalize="none"
            placeholder="https://books-coral-eight.vercel.app/three-kingdoms/"
            style={[styles.input, {color: tokens.color.textPrimary,
              borderColor: tokens.color.border}]} />
          <Button label="Install" variant="primary"
            onPress={() => url.trim() && onInstall(url.trim())} />
          <Button label="Scan QR code" variant="secondary" onPress={async () => {
            if (!perm?.granted) await requestPerm();
            setScanning(true);
          }} />
          {scanning && (
            <CameraView style={{height: 240, borderRadius: 12}}
              barcodeScannerSettings={{barcodeTypes: ['qr']}}
              onBarcodeScanned={({data}) => { setScanning(false); onInstall(data); }} />)}
        </VStack></Card>
      </VStack>
        </LayoutContent>} />
      </View>
    </ScrollView>
  );
}

function Reader({book, onBack, onTheme}: {book: BookPackage; onBack: () => void; onTheme: (slug: string) => void}) {
  const {tokens} = useAstryx();
  const {width, height} = useWindowDimensions();
  const wide = width >= 700;
  const [settings, setSettings] = useState<SettingsValues>(defaultSettings(book.meta));
  const [panel, setPanel] = useState<'none' | 'settings' | 'menu' | 'practice' | 'notes'>('none');
  const [span, setSpan] = useState<Span | null>(null);
  const [practice, setPractice] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteDraft, setNoteDraft] = useState('');
  const [menuPassage, setMenuPassage] = useState<string | null>(null);
  const [themeSlug, setThemeSlug] = useState(book.meta.theme ?? 'neutral');
  const plugins = useMemo(() => new Set((book.meta.plugins ?? []).map(p => p.id)), [book]);
  useEffect(() => {
    getJSON(key.settings(book.meta.slug), defaultSettings(book.meta)).then(setSettings);
    getJSON<string[]>(key.practice(book.meta.slug), []).then(setPractice);
    getJSON<Record<string, string>>(key.notes(book.meta.slug), {}).then(setNotes);
    // Book meta declares preferred theme; user's saved pick overrides it.
    getJSON<string>(key.theme(book.meta.slug), book.meta.theme ?? 'neutral')
      .then(slug => { setThemeSlug(slug); onTheme(slug); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book]);
  const pickTheme = (slug: string) => {
    setThemeSlug(slug); onTheme(slug);
    void setJSON(key.theme(book.meta.slug), slug);
  };
  const update = (id: string, v: boolean | number | string) => {
    const next = {...settings, [id]: v}; setSettings(next);
    void setJSON(key.settings(book.meta.slug), next);
  };
  // Book defaults (20-21) + zh+2 rendered ~23dp: too large on Duo.
  // Effective reader type 17-18dp; slider still adjusts within 15-19.
  const rawFont = typeof settings.fontSize === 'number' ? settings.fontSize : 18;
  const fontSize = Math.min(18, Math.max(15, rawFont - 2));
  const zhSize = fontSize + 0.5;
  const enSize = Math.max(15.5, fontSize - 0.5);
  const measure = Math.min(width, sideBySideMeasure(width));
  function sideBySideMeasure(w: number) { return w >= 700 ? 860 : 600; }
  const pad = width < 500 ? 20 : 32;
  const sideBySide = settings.columnMode !== 'stacked' && wide;
  const spansFor = (pid: string) => book.spans.filter(s => s.passageId === pid);
  const aug: Record<string, Partial<(typeof book.passages)[number]>> = {};
  (book.views ?? []).forEach(v => (v.augmentations ?? []).forEach(a => {
    const {passageId, ...fields} = a; aug[passageId] = {...(aug[passageId] ?? {}), ...fields};
  }));
  const perPage = width < 700 || height < 760 ? 2 : 3;
  const pages: (typeof book.passages)[] = [];
  for (let i = 0; i < book.passages.length; i += perPage) pages.push(book.passages.slice(i, i + perPage));
  const renderPassage = (raw: (typeof book.passages)[number]) => { const p = {...raw, ...(aug[raw.id] ?? {})}; return (
    <Pressable key={p.id} onLongPress={() => { setMenuPassage(p.id); setPanel('menu'); }}>
      <View style={sideBySide ? styles.row : undefined}>
        <View style={sideBySide ? styles.col : undefined}>
          {!!p.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: zhSize, lineHeight: zhSize * 1.65,
            color: tokens.color.textPrimary}}>{p.zh}</RNText>}
          {!!p.py && settings.showPinyin !== false &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: 13.5, lineHeight: 19, fontStyle: 'italic', opacity: 0.68, marginTop: 4,
              color: tokens.color.textPrimary}}>{p.py}</RNText>}
          {!p.zh && !!p.en && settings.illustrations !== false && p.id === 'ch1-p001' &&
            <Text type="body" color="secondary">{'🐇'}</Text>}
          {!p.zh && !!p.en &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: enSize, lineHeight: enSize * 1.6,
              color: tokens.color.textPrimary}}>{p.en}</RNText>}
          <HStack gap={2}>
            {spansFor(p.id).map((sp, i) => (
              <Pressable key={i} onPress={() => setSpan(sp)}>
                <RNText maxFontSizeMultiplier={1.25} style={{fontSize: 14, textDecorationLine: 'underline',
                  color: tokens.color.accent}}>{sp.text}</RNText>
              </Pressable>))}
          </HStack>
          {!!notes[p.id] && <Text type="body" color="secondary">{`✎ ${notes[p.id]}`}</Text>}
        </View>
        {!!p.zh && !!p.en && settings.showEnglish !== false &&
          <View style={sideBySide ? styles.col : undefined}>
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: enSize, lineHeight: enSize * 1.6,
              color: tokens.color.textPrimary}}>{p.en}</RNText>
          </View>}
      </View>
    </Pressable>
  ); };
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
      <FlatList
        horizontal
        data={[{title: true} as const, ...pages.map(pg => ({title: false as const, pg}))]}
        keyExtractor={(_, i) => String(i)}
        pagingEnabled showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({length: width, offset: width * i, index: i})}
        onMomentumScrollEnd={e => {
          const page = Math.round(e.nativeEvent.contentOffset.x / width);
          const pct = Math.min(100, Math.round(page / Math.max(1, pages.length) * 100));
          void setJSON(key.progress(book.meta.slug), {percent: pct, page, updatedAt: Date.now()});
        }}
        renderItem={({item, index}) => item.title ? (
          <View style={{width, height, alignItems: 'center', justifyContent: 'center'}}>
            <Center axis="both" padding={4}>
            <View style={{width: Math.min(width - pad * 2, 480)}}>
            <VStack gap={3}>
              <View style={{width: Math.min(220, width * 0.52), alignSelf: 'center'}}>
                <AspectRatio ratio={0.68}>
                  <Image resizeMode="cover" style={styles.cover}
                    source={book.coverUrl ? {uri: book.coverUrl} : COVERS[book.meta.slug]} />
                </AspectRatio>
              </View>
              <Heading level={2}>{book.meta.title}</Heading>
              {!!book.meta.subtitle && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{book.meta.subtitle}</Text>}
              {!!book.meta.author && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{book.meta.author}</Text>}
              <Button label="‹ Library" variant="ghost" onPress={onBack} />
              <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{'Swipe left to begin · long-press a passage for actions'}</Text>
            </VStack>
            </View>
            </Center>
          </View>
        ) : (
          <View style={{width, height, alignItems: 'center'}}>
            <ScrollView style={{width: measure}} showsVerticalScrollIndicator={false}
              contentContainerStyle={{padding: pad, paddingTop: 48, paddingBottom: 40}}>
            <VStack gap={4}>
              {index === 1 && <Heading level={3}>{book.meta.chapters?.[0]?.title ?? book.meta.title}</Heading>}
              {item.pg.map(renderPassage)}
              <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{`${index} / ${pages.length}`}</Text>
            </VStack>
            </ScrollView>
          </View>
        )} />
      <Modal visible={!!span} transparent animationType="fade" onRequestClose={() => setSpan(null)}>
        <Pressable style={styles.scrim} onPress={() => setSpan(null)}>
          <Card padding={3}><VStack gap={2}>
            <Heading level={3}>{span?.text ?? ''}</Heading>
            <Badge label={span?.kind ?? ''} variant="info" />
            <Text type="body">{span?.detail ?? ''}</Text>
            {plugins.has('character-practice') && span && (
              <Button label={practice.includes(span.text) ? 'Remove from practice' : 'Add to practice'}
                variant="primary" onPress={() => {
                  const next = practice.includes(span.text)
                    ? practice.filter(w => w !== span.text) : [...practice, span.text];
                  setPractice(next); void setJSON(key.practice(book.meta.slug), next);
                }} />)}
          </VStack></Card>
        </Pressable>
      </Modal>

      <BottomSheet isOpen={panel !== 'none'} label="Reader panel" height="hug"
        onOpenChange={open => { if (!open) setPanel('none'); }}>
        <ScrollView style={{maxHeight: height * 0.78}} showsVerticalScrollIndicator={false}>
        {panel === 'menu' && (
          <VStack gap={2}>
            <Heading level={3}>Passage actions</Heading>
            {plugins.has('character-practice') &&
              <Button label="My practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {plugins.has('annotations') && (<>
              <TextInput value={noteDraft} onChangeText={setNoteDraft}
                placeholder="Margin note…" style={[styles.input,
                  {color: tokens.color.textPrimary, borderColor: tokens.color.border}]} />
              <Button label="Save note" variant="secondary" onPress={() => {
                if (!menuPassage) return;
                const next = {...notes, [menuPassage]: noteDraft};
                setNotes(next); void setJSON(key.notes(book.meta.slug), next);
                setNoteDraft(''); setPanel('none');
              }} />
              <Button label="Your notes" variant="ghost" onPress={() => setPanel('notes')} />
            </>)}
            <Button label="Settings" variant="ghost" onPress={() => setPanel('settings')} />
            <Button label="Cancel" variant="ghost" onPress={() => setPanel('none')} />
          </VStack>)}
        {panel === 'settings' && (
          <VStack gap={4}>
            <Heading level={3}>Settings</Heading>
            {!!book.meta.demoText && (
              <View style={[styles.demo, {borderColor: tokens.color.border}]}>
                <RNText maxFontSizeMultiplier={1.25} style={{fontSize: zhSize, lineHeight: zhSize * 1.65,
                  color: tokens.color.textPrimary}}>{book.meta.demoText}</RNText>
              </View>)}
            {(book.meta.settings ?? []).map(s => s.type === 'toggle' ? (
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
              <HStack key={s.id} gap={2} vAlign="center">
                <Text type="body">{`${s.label}: ${String(settings[s.id] ?? s.default)}`}</Text>
                <Button label="−" variant="ghost" onPress={() =>
                  update(s.id, Math.max(s.min ?? 12, Number(settings[s.id] ?? s.default) - 1))} />
                <Button label="+" variant="ghost" onPress={() =>
                  update(s.id, Math.min(s.max ?? 32, Number(settings[s.id] ?? s.default) + 1))} />
              </HStack>
            ))}
            {(book.views ?? []).map(v => (
              <VStack key={v.id} gap={3}>
                <Heading level={3}>{v.title}</Heading>
                <Text type="body" color="secondary">{"Agent view · " + (v.augmentations ?? []).length + " passages augmented"}</Text>
                {(v.settings ?? []).map(s => s.type === 'toggle' ? (
                  <Switch key={s.id} label={s.label} value={settings[s.id] !== false}
                    onChange={(val: boolean) => update(s.id, val)} />
                ) : s.type === 'segmented' ? (
                  <SegmentedControl key={s.id} label={s.label} layout="fill"
                    value={String(settings[s.id] ?? s.default ?? '')}
                    onChange={(val: string) => update(s.id, val)}>
                    {(s.options ?? []).map(o =>
                      <SegmentedControlItem key={o} value={o} label={o} />)}
                  </SegmentedControl>
                ) : null)}
              </VStack>))}
            <SegmentedControl label="Theme" layout="fill" value={themeSlug}
              onChange={pickTheme}>
              {THEME_OPTIONS.map(t =>
                <SegmentedControlItem key={t.slug} value={t.slug} label={t.label} />)}
            </SegmentedControl>
            <Text type="body" color="secondary">
              {`Book prefers ${book.meta.theme ?? 'neutral'}; your pick overrides and is saved for this book.`}</Text>
          </VStack>)}
        {panel === 'practice' && (
          <VStack gap={3}><Heading level={3}>My practice</Heading>
            {practice.length === 0
              ? <Text type="body" color="secondary">Tap a vocab word, then Add to practice.</Text>
              : practice.map(w => <Card key={w} padding={3}>
                  <RNText maxFontSizeMultiplier={1.25} style={{fontSize: 18}}>{w}</RNText></Card>)}
          </VStack>)}
        {panel === 'notes' && (
          <VStack gap={3}><Heading level={3}>Your notes</Heading>
            {Object.entries(notes).map(([pid, n]) =>
              <Text key={pid} type="body">{`${pid}: ${n}`}</Text>)}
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
  const books = useMemo(() => {
    const bySlug = new Map(BUNDLED.map(b => [b.meta.slug, b]));
    for (const b of installed) bySlug.set(b.meta.slug, b); // installed/update wins
    return [...bySlug.values()];
  }, [installed]);
  const refresh = useCallback(async (list: BookPackage[]) => {
    let changed = false; const next = [...list];
    for (let i = 0; i < next.length; i++) {
      const upd = await checkUpdate(next[i]);
      if (upd) { next[i] = upd; changed = true; }
    }
    if (changed) { setInstalled(next); await saveInstalled(next);
      setNotice('Books updated from their sources. Progress kept.'); }
  }, []);
  useEffect(() => { loadInstalled().then(list => { setInstalled(list); void refresh(list); }); },
    [refresh]);
  const install = async (url: string) => {
    try {
      const pkg = await fetchPackage(url);
      const next = [...installed.filter(b => b.meta.slug !== pkg.meta.slug), pkg];
      setInstalled(next); await saveInstalled(next);
      setNotice(`Installed ${pkg.meta.title} (v${pkg.meta.version ?? 1}).`);
    } catch (e) { setNotice(`Install failed: ${e instanceof Error ? e.message : e}`); }
  };
  const open = books.find(b => b.meta.slug === openSlug);
  return open
    ? <Reader book={open} onTheme={onTheme} onBack={() => setOpenSlug(null)} />
    : <Library books={books} notice={notice} onInstall={install}
        onRefresh={() => void refresh(installed)}
        onOpen={b => setOpenSlug(b.meta.slug)} />;
}

export function App() {
  // Neutral by default; opening a book applies its preferred theme,
  // and the reader's theme picker overrides it (persisted per book).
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
  demo: {borderWidth: 1, borderRadius: 12, padding: 14},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center', padding: 24},
});
