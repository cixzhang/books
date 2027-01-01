// Threadbound Books — native reader. Books are packages (data),
// installed by URL/QR/catalog only — NO book data ships in the app.
// Design guardrails (AGENTS.md, from Cindy's screen review 2026-12-22):
// consistent top-bar nav frame on every screen; contained buttons, one
// primary per surface; no instruction text — UX is self-explanatory;
// reading area is sacred (plugins augment, never add words that could
// be mistaken for content); references are line refs, not page numbers.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState, FlatList, Image, Linking, Modal, Pressable, ScrollView,
  StyleSheet,
  Text as RNText, View, useWindowDimensions,
} from 'react-native';
import type {GestureResponderEvent, ScrollViewInstance} from 'react-native';
import {
  AppHeader, AspectRatio, AstryxAppRoot, Badge, BottomSheet, Button, Card,
  Center, Citation, Dialog, Divider, EmptyState, FileInput, GlassSurface, Grid, Heading, Icon, IconButton, Image as AstryxImage, Layout,
  LayoutContent, List, ListItem, MetadataList, MetadataListItem, ProgressBar,
  SearchInput, SegmentedControl, SegmentedControlItem,
  SafeAreaView, Selector, Slider, Switch, Text, TextInput as AstryxTextInput,
  ToggleButton, Vector, VStack, HStack, useHostServices, useInsets,
  useAstryx, type FileInputFile,
} from '@astryxdesign/react-native';
import {CameraView, useCameraPermissions} from 'expo-camera';
import {
  checkUpdate, exportSyncBundle, fetchCatalog, fetchCatalogs,
  fetchPackageMeta, forceUpdatePackage, recordUpdateAttempt,
  fetchAugmentationText, fetchPackage, getJSON,
  importSyncBundle, key, loadCatalogUrls, loadPendingAugmentations,
  loadCollections, loadDailyReading, loadInstalled,
  loadLibraryPrefs, markSyncExported, saveCatalogUrls,
  queuePendingAugmentation, removePendingAugmentation,
  deleteLegacyBookUserData, migrateBookUserData,
  saveInstalled, setJSON,
  updateCollections, updateDailyReading, updateLibraryPrefs,
  type CatalogEntry, type CatalogSource,
} from './store';
import {
  EMPTY_STATS, MAX_CATALOGS, MAX_NOTE_CHARS, MAX_QUERY_CHARS,
  MAX_SELECT_TOKENS, MAX_USER_MARKS, addRangeHighlight,
  applyPackageUpdates, buildDictionary, buildSearchIndex, buildSegments,
  augmentFetchRefusal, augmentFinalUrlCheck,
  deepLinkFinalUrlCheck, deepLinkNeedsConsent,
  installRelation, isLoopbackUrl, parseIncomingFileUrl,
  isPackageUrl, parseDeepLink,
  buildEntityMarks, buildSpeechQueue, catalogLabel, createSerialQueue,
  entityPassageCounts, findOccurrences, formatMinutes, formatSeconds,
  guardNotes, guardProgress, guardRangeHighlights, guardSettingsValues,
  guardStats, guardStringList, guardThemeChoice, indexMarks,
  indexPassagesById, indexSpansByPassage, libraryWithinCaps,
  lookupDictionaryWithTotal, mapWithConcurrency, marksInText,
  layerCoverage, layerToggleDefaults, mergeAugmentations,
  mergeStats, newInstallGeneration, recentReadingDays,
  normalizeCatalogUrl, rangeFromTokens, rangeInChunk, resolveEntity,
  readingMinutesBetween, readingMinutesPrefix, removePackage,
  searchIndex, tokenizeForSelection, upsertPackage, withLayerToggles,
  type EntityMark, type PackageUpdate, type RangeHighlight,
  type ReadingStats,
} from './reader-tools';
import {
  defaultSettings, type BookPackage, type Entity,
  type SettingsValues, type Span,
} from './types';
/** An inline tap target: a book span, or an entity mark carrying
 * its entity so the anchored card renders the character sheet. */
type InlineMark = Span & {entity?: Entity};
import {
  anchoredPopoverLayout, chapterIndexAt, chapterProgressPercent, chapterRef,
  chaptersCompleted, spreadIndexForPassage,
  chapterStarts, formatPercent, humanRef, lineRef, progressPercent,
  lineSpacingFactor, marginFloorHeight, paginate, readerLayout,
  pinyinAbsolute, repaginateSuffix, resolveTypeSizes,
  scaleTypeSizes,
  TEXT_SIZE_IDS,
} from './paginate';
import {buildMarkdownExport, exportCount} from './export';
import {
  CJK_FONTS, LATIN_FONTS, LIBRARY_SORTS, addReadingSeconds,
  allCollections, brightnessOf, dimOpacity, filterSortBooks,
  addCollection, bookCompletion, bookDisambiguationLabel,
  goalProgress, groupLibrarySeries, seriesCompletion, normalizeCollection, resolveFonts,
  textAlignOf, toggleCollection,
  type Collections, type DailyReading, type LibrarySort,
} from './library-tools';
import {
  bundleAugmentationText, classifyPickedFile,
  mergeAugmentationIntoPackage, mergeBundleUpdate,
  type BundleMergeResult,
} from './bundle';
import {
  Directory as FsDirectory, File as FsFile, Paths as FsPaths,
} from 'expo-file-system';
import {MAX_PDF_BYTES} from './pdf';
import {
  MAX_SYNC_CHARS, parseSyncBundle, serializeSyncBundle,
  syncSummaryText,
  type SyncBundle,
} from './sync';
import {
  EMPTY_AGENT_STORE, MAX_AGENT_VIEW_CHARS, agentBookTotals,
  augmentationPackageSummary, buildBookPacket, buildTranslationRequest,
  layerCoverageCounts,
  enabledAgentViews, guardAgentStore, installAgentViews,
  parseAugmentationPackage, rollbackAgentView,
  serializeAugmentationPackage, setAgentViewEnabled,
  type AgentStore, type PendingAugmentation,
} from './agent';
import {
  clampViewerPage, hotspotDestination, viewerPageForPassage,
} from './viewer';
import {expandSearchTemplate} from './opds';
import {
  RUBY_BASE_LINE, RUBY_READING_LINE, pinyinModeOf, rubyCellWidth,
  rubyReadingSize, rubyWordGroups, rubyWrapUnits, validRubySegments,
  type PinyinMode,
} from './ruby';
import type {RubySegment} from './types';
import {fetchCapped, fetchCappedText} from './download';
import {THEME_OPTIONS, themeFor} from './themes';
// Font pairing (build 13): Latin and CJK faces are independent
// settings (library-tools resolveFonts, legacy `font` migrates).


/** Native ruby annotation (build 16): reading above each base
 * character, mirroring web RubyText (Jurmarcus Allen gift).
 * Astryx RN has no ruby primitive (catalog checked), so this is
 * custom layout on Astryx HStack wrap + semantic tokens; cell
 * widths/heights come from ruby.ts, the same geometry
 * paginate.ts estimates with — never-cutoff gate #1. Punctuation
 * cells carry an empty reading row so bases stay aligned.
 * `styleFor` carries phrase-highlight tint + span marks by zh
 * character offset, so ruby never hides existing augmentation. */
const EMPTY_REVEALED: ReadonlySet<number> = new Set();
const lastRevealPressIn = {key: '', at: 0};
function RubyAnnotation({segments, baseSize, readingSize: readingSizeProp, lineSpacing,
    baseColor, readingColor, accentColor, highlightColor,
    fontFamily, offset = 0, styleFor, onMark,
    revealMode = 'all', revealed, onTapWord}: {
  segments: RubySegment[]; baseSize: number;
  /** Ruby reading size (ratio of zh or absolute pt, already
   * Dynamic-Type-scaled like baseSize). The reserved reading
   * line tracks it in tap mode too — reveal never shifts. */
  readingSize?: number; lineSpacing: number;
  baseColor: string; readingColor: string; accentColor: string;
  highlightColor: string; fontFamily?: string; offset?: number;
  styleFor?: (start: number, len: number) =>
    {highlighted: boolean; mark?: InlineMark} | undefined;
  onMark?: (mark: InlineMark, e: GestureResponderEvent) => void;
  /** Tap-to-reveal (HSK3 daily): readings hidden until their
   * word is tapped. The reading line is always reserved and
   * cell widths always include the reading, so revealing is
   * in-place with zero layout shift — pagination already
   * charged the ruby height. `revealed` holds absolute zh
   * offsets of revealed word starts. */
  revealMode?: PinyinMode;
  revealed?: ReadonlySet<number>;
  onTapWord?: (wordStart: number) => void;
}) {
  const wordStartOf = new Map<number, number>();
  {
    let at0 = offset;
    const starts = segments.map(seg => {
      const s = at0; at0 += seg.text.length; return s; });
    for (const group of rubyWordGroups(segments))
      for (const i of group) wordStartOf.set(i, starts[group[0]]);
  }
  const segIndex = new Map(segments.map((s, i) => [s, i]));
  // baseSize arrives already Dynamic-Type-scaled (capped 1.25,
  // matching the estimator); allowFontScaling={false} below so
  // glyphs, cells, and line heights scale together — never a
  // 1.25x glyph in an unscaled cell (validator NO-GO).
  const readingSize = rubyReadingSize(baseSize, readingSizeProp);
  let at = offset;
  const cell = (seg: RubySegment, i: number) => {
    const start = at; at += seg.text.length;
    const st = styleFor?.(start, seg.text.length);
    const gi = segIndex.get(seg) ?? i;
    const wordStart = wordStartOf.get(gi) ?? start;
    const wordRevealed = revealMode === 'all' ||
      (revealed?.has(wordStart) ?? false);
    const tappable = revealMode === 'tap' && !!onTapWord &&
      !(st?.mark && onMark);
    const Cell = (st?.mark && onMark) || tappable ? Pressable : View;
    return (
      <Cell key={i} accessible
        accessibilityLabel={st?.mark
          ? `${st.mark.kind}: ${st.mark.text}` +
            (seg.reading && wordRevealed ? ` ${seg.reading}` : '')
          : seg.reading && wordRevealed
            ? `${seg.text} ${seg.reading}`
            : tappable && seg.reading
              ? `${seg.text}, tap to reveal pinyin` : seg.text}
        {...(st?.mark && onMark
          ? {accessibilityRole: 'button' as const,
             onPress: (e: GestureResponderEvent) =>
               onMark(st.mark!, e)}
          : tappable
            ? {accessibilityRole: 'button' as const,
               // Touch-down, not touch-up: nested in a
               // long-press passage + vertical ScrollView +
               // horizontal paging FlatList, onPress could be
               // cancelled by gesture negotiation and the page
               // wedged until a page switch (2027-01-01).
               onPressIn: () => {
                 lastRevealPressIn.key =
                   `${wordStart}`;
                 lastRevealPressIn.at = Date.now();
                 onTapWord!(wordStart);
               },
               // VoiceOver/Switch activation routes through
               // onPress only; dedupe against the touch
               // pressIn so one tap never double-toggles.
               onPress: () => {
                 if (lastRevealPressIn.key === `${wordStart}` &&
                     Date.now() - lastRevealPressIn.at < 700)
                   return;
                 onTapWord!(wordStart);
               },
               // Scroll takeover cancels the press: revert
               // the touch-down toggle so swiping from a word
               // does not reveal it as a side effect.
               onResponderTerminate: () => {
                 if (lastRevealPressIn.key === `${wordStart}` &&
                     Date.now() - lastRevealPressIn.at < 700) {
                   lastRevealPressIn.at = 0;
                   onTapWord!(wordStart);
                 }
               }}
            : {})}
        style={{width: rubyCellWidth(seg, baseSize, readingSize),
          alignItems: 'center',
          ...(st?.highlighted
            ? {backgroundColor: highlightColor} : {})}}>
        <RNText allowFontScaling={false} numberOfLines={1}
          adjustsFontSizeToFit minimumFontScale={0.7}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{fontSize: readingSize,
            lineHeight: readingSize * RUBY_READING_LINE *
              lineSpacing,
            fontStyle: 'italic', color: readingColor,
            textAlign: 'center'}}>
          {wordRevealed ? seg.reading ?? ' ' : ' '}
        </RNText>
        <RNText allowFontScaling={false} numberOfLines={1}
          adjustsFontSizeToFit minimumFontScale={0.7}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{fontSize: baseSize,
            lineHeight: baseSize * RUBY_BASE_LINE * lineSpacing,
            fontFamily, textAlign: 'center',
            color: st?.mark ? accentColor : baseColor,
            ...(st?.mark
              ? {textDecorationLine: 'underline' as const}
              : {})}}>
          {seg.text}
        </RNText>
      </Cell>);
  };
  return (
    <HStack gap={0} wrap="wrap" hAlign="start" vAlign="start">
      {rubyWrapUnits(segments, baseSize, readingSize).map((unit, ui) => (
        <View key={ui} style={{flexDirection: 'row'}}>
          {unit.map((seg, i) => cell(seg, i))}
        </View>))}
    </HStack>);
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
      ? <IconButton icon="chevronLeft" label="Back" variant="secondary" size="sm" onPress={onBack} />
      : undefined}
    endContent={actions} />;
}

/** Settings defaults from meta + book-provided views (meta wins,
 * matching bookSettings precedence). Agent-view defaults apply
 * in the settings panel until the reader sets a value. */
function bookDefaultSettings(book: BookPackage): SettingsValues {
  const out: SettingsValues = {};
  for (const v of book.views ?? [])
    for (const s of v.settings ?? [])
      if (s.default !== undefined &&
          !(TEXT_SIZE_IDS as readonly string[]).includes(s.id) &&
          s.id !== 'textSize') out[s.id] = s.default;
  const meta = defaultSettings(book.meta);
  for (const id of [...TEXT_SIZE_IDS, 'textSize']) delete meta[id];
  return {...out, ...meta};
}

/** One catalog/OPDS row: title + subtitle flex, fixed-width action
 * (Install, or Browse for an OPDS sub-feed) — width never changes
 * with state (AGENTS.md #12/#19). */
function CatalogRow({entry, onInstall, onBrowse}: {
  entry: CatalogEntry;
  onInstall: (url: string, kind?: CatalogEntry['kind']) => void;
  onBrowse: (url: string, title: string) => void;
}) {
  return (
    <HStack gap={3} vAlign="center">
      <View style={{flex: 1, minWidth: 0}}>
        <VStack gap={0.5}>
          <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}
            maxLines={1}>{entry.title}</Text>
          {!!entry.subtitle && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3} maxLines={2}>{entry.subtitle}</Text>}
        </VStack>
      </View>
      <View style={{width: 112, flexShrink: 0}}>
        {entry.kind === 'opds'
          ? <Button label="Browse" variant="secondary"
              onPress={() => onBrowse(entry.url, entry.title)} />
          : <Button label="Install" variant="secondary"
              onPress={() => onInstall(entry.url, entry.kind)} />}
      </View>
    </HStack>);
}

function Library({books, onOpen, onInstall, onInstallPackage, onAugmentationText, onRefresh, onRemove, onUpdate, notice, progressEpochExternal}: {
  books: BookPackage[]; onOpen: (b: BookPackage) => void;
  onInstall: (url: string, kind?: CatalogEntry['kind']) => void;
  onInstallPackage: (pkg: BookPackage) => void;
  /** A picked augmentation with no matching book in the same
   * selection: shell consent/pending lane (build 20). */
  onAugmentationText: (text: string, name: string) => boolean;
  onRefresh: () => void;
  onRemove: (slug: string) => void;
  /** Manual package re-download (build 17 repair). */
  onUpdate: (b: BookPackage) => Promise<void>;
  notice: string;
  /** Bumped by the shell after a reader edition-mismatch
   * furthest reset lands in storage, so a library that
   * remounted mid-reset re-reads instead of caching the
   * fabricated Done (validator NO-GO round 5). */
  progressEpochExternal?: number;
}) {
  const {tokens} = useAstryx();
  const [dims, setDims] = useState({width: 0, height: 0});
  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<BookPackage | null>(null);
  const [updatingSlug, setUpdatingSlug] = useState('');
  const [detailNotice, setDetailNotice] = useState('');
  const [perm, requestPerm] = useCameraPermissions();
  const [progress, setProgress] =
    useState<Record<string, number>>(Object.create(null));
  const [readSeconds, setReadSeconds] =
    useState<Record<string, number>>(Object.create(null));
  const [lastRead, setLastRead] =
    useState<Record<string, number>>(Object.create(null));
  const [furthest, setFurthest] =
    useState<Record<string, number>>(Object.create(null));
  // User-configurable catalogs: persisted URL list, each fetched
  // independently (one bad catalog never blanks the others).
  const [catalogUrls, setCatalogUrls] = useState<string[]>([]);
  const [catalogSources, setCatalogSources] = useState<CatalogSource[]>([]);
  const [catalogInput, setCatalogInput] = useState('');
  const [catalogNotice, setCatalogNotice] = useState('');
  // Collections / library search + sort (build 13). The library
  // page stays minimalist (books or empty state, AGENTS #19):
  // organization lives in a sheet behind the top-bar search icon,
  // collection assignment in the book detail sheet.
  const [organizing, setOrganizing] = useState(false);
  const [libQuery, setLibQuery] = useState('');
  const [libCollection, setLibCollection] = useState('');
  const [libSort, setLibSort] = useState<LibrarySort>('recent');
  const [collections, setCollections] =
    useState<Collections>(Object.create(null));
  const [lastOpened, setLastOpened] =
    useState<Record<string, number>>(Object.create(null));
  const [newCollection, setNewCollection] = useState('');
  const [expandedSeries, setExpandedSeries] = useState('');
  const [progressEpoch, setProgressEpoch] = useState(0);
  // Sync export/import (build 15): bundle moves by share sheet +
  // paste, no server. Import is two-step: parse + confirm summary,
  // then merge (src/sync.ts semantics).
  const {share} = useHostServices();
  const [syncInput, setSyncInput] = useState('');
  const [pendingSync, setPendingSync] = useState<SyncBundle | null>(null);
  const [syncNotice, setSyncNotice] = useState('');
  const [syncOverCap, setSyncOverCap] = useState(false);
  // Pending augmentations (build 20 validator NO-GO): packages
  // waiting for a book that may never be imported must be
  // visible and deletable, not invisible storage filling its
  // cap. Reloads on mount and whenever the shell notice
  // changes (a share-in confirm queues one while Library is
  // mounted and announces it through the notice).
  const [pendingAugments, setPendingAugments] =
    useState<PendingAugmentation[]>([]);
  const [pendingNotice, setPendingNotice] = useState('');
  useEffect(() => {
    let alive = true;
    void loadPendingAugmentations().then(list => {
      if (alive) setPendingAugments(list);
    }).catch(() => {});
    return () => { alive = false; };
  }, [notice]);
  const deletePendingAugment = (entry: PendingAugmentation) => {
    void removePendingAugmentation(entry.id).then(() => {
      setPendingAugments(list =>
        list.filter(p => p.id !== entry.id));
      setPendingNotice(
        `Deleted waiting augmentation ${entry.titles.join(', ')}.`);
    }).catch((e: Error) =>
      setPendingNotice(`Delete failed: ${e.message}`));
  };
  // Shared store queues (NO-GO rounds 1-2): ops merge into the
  // stored value even when issued in the pre-load window (the
  // Library remounts on every return from the reader).
  useEffect(() => {
    let alive = true;
    void loadCollections().then(c => { if (alive) setCollections(c); });
    void loadLibraryPrefs().then(prefs => {
      if (!alive) return;
      setLibSort(prefs.sort); setLastOpened(prefs.lastOpened);
    });
    return () => { alive = false; };
  }, []);
  const collectionsOp = (
    fn: (c: Collections) => Collections | null,
  ) => { void updateCollections(fn).then(setCollections)
    .catch(() => {}); };
  const openBook = (b: BookPackage) => {
    const now = Date.now();
    setLastOpened(prev => Object.assign(Object.create(null), prev,
      {[b.meta.slug]: now}));
    void updateLibraryPrefs(prefs => ({sort: prefs.sort,
      lastOpened: Object.assign(Object.create(null),
        prefs.lastOpened, {[b.meta.slug]: now})})).catch(() => {});
    onOpen(b);
  };
  // OPDS browsing (build 12): a stack of sub-feeds inside the sheet.
  // Navigation entries push, Back pops; acquisition entries import
  // their EPUB/PDF. FileInput (Astryx) picks a local book file
  // where the platform picker is linked; it announces itself
  // unavailable where it is not — URL/QR/OPDS import and Files
  // share-in (Open In, build 20) work either way.
  const [browse, setBrowse] = useState<{url: string; title: string}[]>([]);
  const [browseSource, setBrowseSource] = useState<CatalogSource | null>(null);
  const [bookFiles, setBookFiles] = useState<readonly FileInputFile[]>([]);
  const [opdsQuery, setOpdsQuery] = useState('');
  // Generation guards (NO-GO round 6): catalog/browse fetches are
  // async and user actions can outrun them — a slow response for a
  // superseded catalog list or browse stack must not overwrite
  // the current one. Each reload/browse bumps its generation;
  // only the latest generation may set state.
  const catalogGen = useRef(0);
  const browseGen = useRef(0);
  // Superseded generations abort their fetches (NO-GO round 7),
  // not just discard results.
  const catalogAbort = useRef<AbortController | null>(null);
  const browseAbort = useRef<AbortController | null>(null);
  const loadBrowse = useCallback((url: string) => {
    const gen = ++browseGen.current;
    browseAbort.current?.abort();
    const ctl = new AbortController();
    browseAbort.current = ctl;
    setBrowseSource(null);
    void fetchCatalog(url, ctl.signal).then(({entries, opds}) => {
      if (browseGen.current === gen)
        setBrowseSource({url, entries, opdsTitle: opds?.title,
          nextUrl: opds?.nextUrl,
          searchTemplate: opds?.searchTemplate});
    }).catch(e => {
      if (browseGen.current === gen &&
          !(e instanceof Error && e.name === 'DownloadAborted'))
        setBrowseSource({url, entries: [],
          error: e instanceof Error ? e.message : String(e)});
    });
  }, []);
  const openBrowse = useCallback((url: string, title: string) => {
    setBrowse(prev => [...prev, {url, title}]);
    loadBrowse(url);
  }, [loadBrowse]);
  const backBrowse = () => {
    const prev = browse.slice(0, -1);
    setBrowse(prev);
    if (prev.length) loadBrowse(prev[prev.length - 1].url);
    else {
      browseGen.current++; browseAbort.current?.abort();
      setBrowseSource(null);
    }
  };
  // Multi-select (2026-12-31): one selection may hold a bundle,
  // several books, or a legacy EPUB + .threadbound pair.
  // Selections queue (never drop while busy) and the FileInput
  // value clears after each selection, so maxFiles is per-pick
  // and a failed file can simply be picked again (validator
  // NO-GO 2026-12-31: processed-marking lost retries).
  const pickQueueRef = useRef<Promise<void>>(Promise.resolve());
  const importPickedFiles = async (
    files: readonly {uri?: string; name: string; size: number}[],
  ) => {
    const seenInBatch = new Set<string>();
    const fresh = files.filter(f => {
      if (!f.uri) return false;
      const k = `${f.uri}|${f.name}|${f.size}`;
      if (seenInBatch.has(k)) return false;
      seenInBatch.add(k); return true;
    });
    if (!fresh.length) return;
    const pkgs: BookPackage[] = [];
    const augs: {text: string; name: string}[] = [];
    const notes: string[] = [];
    for (const file of fresh) {
      if (file.size > MAX_PDF_BYTES) {
        notes.push(`${file.name}: larger than ` +
          `${MAX_PDF_BYTES / 1048576} MB import cap`);
        continue;
      }
      try {
        const {bytes} = await fetchCapped(
          file.uri!, MAX_PDF_BYTES, 'Book file');
        const picked = classifyPickedFile(bytes, file.name);
        if (picked.kind === 'book') {
          pkgs.push(picked.pkg);
          if (picked.titles.length)
            notes.push(`${picked.pkg.meta.title}: ` +
              `${picked.titles.join(', ')} attached`);
          notes.push(...picked.warnings);
        } else augs.push({text: picked.text, name: file.name});
      } catch (e) {
        notes.push(`${file.name}: ` +
          `${e instanceof Error ? e.message : e}`);
      }
    }
    // Legacy pair in one selection: an augmentation whose
    // target book was picked alongside merges before install.
    // A targeted augmentation for a different book never
    // force-merges; only a bare view pairs with a lone book.
    // Unmatched: first goes to the shell consent sheet, the
    // rest wait pending — none is silently dropped.
    // Duplicate slug in one batch (plain EPUB + its bundle):
    // keep most-views copy before aug-merge, never last-wins.
    {
      const deduped = new Map<string, BookPackage>();
      for (const pkg of pkgs) {
        const prev = deduped.get(pkg.meta.slug);
        if (!prev || (pkg.views?.length ?? 0) >=
            (prev.views?.length ?? 0))
          deduped.set(pkg.meta.slug, pkg);
      }
      pkgs.length = 0;
      pkgs.push(...deduped.values());
    }
    let consentSent = false;
    for (const aug of augs) {
      let target: BookPackage | undefined;
      let targeted = false;
      try {
        const slug = augmentationPackageSummary(aug.text)
          .target.slug;
        targeted = true;
        target = pkgs.find(p => p.meta.slug === slug);
      } catch { /* bare view */ }
      if (!target && !targeted && pkgs.length === 1)
        target = pkgs[0];
      if (target) {
        try {
          const merged = mergeAugmentationIntoPackage(
            target, aug.text);
          pkgs[pkgs.indexOf(target)] = merged.pkg;
          notes.push(`${target.meta.title}: ` +
            `${merged.titles.join(', ')} attached`);
          notes.push(...merged.warnings);
          continue;
        } catch (e) {
          notes.push(`${aug.name}: ` +
            `${e instanceof Error ? e.message : e}`);
          continue;
        }
      }
      if (!consentSent && onAugmentationText(aug.text, aug.name)) {
        consentSent = true;
      } else {
        try {
          await queuePendingAugmentation(aug.text, aug.name);
          notes.push(`${aug.name}: saved — attaches when ` +
            'its book is imported/opened');
        } catch (e) {
          notes.push(`${aug.name}: ` +
            `${e instanceof Error ? e.message : e}`);
        }
      }
    }
    for (const pkg of pkgs) onInstallPackage(pkg);
    if (notes.length) setCatalogNotice(notes.join(' \u00b7 '));
  };
  const queuePickedFiles = (
    files: readonly {uri?: string; name: string; size: number}[],
  ) => {
    pickQueueRef.current = pickQueueRef.current
      .then(() => importPickedFiles(files))
      .catch(() => {});
    return pickQueueRef.current;
  };
  const pickBookFile = async (files: readonly FileInputFile[]) => {
    if (!files.length) { setBookFiles(files); return; }
    // Clear immediately: accumulation is the picker's, import
    // is ours; a re-pick of the same file is a fresh retry.
    setBookFiles([]);
    await queuePickedFiles(files);
  };
  // Picker opens in the app's Documents folder (the Files
  // "Threadbound Books" folder, UIFileSharingEnabled): Astryx
  // FileInput has no initial-directory contract, so this one
  // trigger uses expo-file-system's picker with initialUri —
  // Astryx Button for the surface, custom only for the
  // directory the library cannot name (AGENTS #1).
  const pickFromDocuments = async () => {
    try {
      const res = await FsFile.pickFileAsync({
        initialUri: FsPaths.document.uri,
        multipleFiles: true,
        mimeTypes: ['application/epub+zip', 'application/pdf',
          'application/zip', 'application/json',
          'application/vnd.threadbound.package'],
      });
      if (res.canceled) return;
      await queuePickedFiles(res.result.slice(0, 16).map(f => ({
        uri: f.uri, name: f.name, size: f.size ?? 0})));
    } catch (e) {
      setCatalogNotice('Folder picker failed: ' +
        `${e instanceof Error ? e.message : e}`);
    }
  };
  const reloadCatalogs = useCallback((urls: string[]) => {
    const gen = ++catalogGen.current;
    catalogAbort.current?.abort();
    const ctl = new AbortController();
    catalogAbort.current = ctl;
    void fetchCatalogs(urls, ctl.signal).then(sources => {
      if (catalogGen.current === gen) setCatalogSources(sources);
    }).catch(() => { /* aborted generation: newer one owns state */ });
  }, []);
  const catalogTouched = useRef(false);
  useEffect(() => { void loadCatalogUrls().then(urls => {
    // A catalog added/removed before the stored list resolved
    // wins over the stale load.
    if (catalogTouched.current) return;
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
    if (catalogUrls.length >= MAX_CATALOGS) {
      setCatalogNotice(`Catalog limit reached (${MAX_CATALOGS}).`); return;
    }
    const next = [...catalogUrls, normalized];
    catalogTouched.current = true;
    setCatalogUrls(next); setCatalogInput(''); setCatalogNotice('');
    void saveCatalogUrls(next); reloadCatalogs(next);
  };
  const removeCatalog = (url: string) => {
    const next = catalogUrls.filter(u => u !== url);
    catalogTouched.current = true;
    setCatalogUrls(next);
    void saveCatalogUrls(next); reloadCatalogs(next);
  };
  const exportSync = () => {
    // The sync timestamp records only after the share completes:
    // a dismissed sheet must not mark settings as synced.
    void exportSyncBundle(books.map(b => b.meta.slug))
      .then(async bundle => {
        // Size-checked against the import cap before sharing:
        // an over-cap bundle fails by name here, nothing shared,
        // sync timestamp unmarked (serializeSyncBundle throws).
        const message = serializeSyncBundle(bundle);
        const result = await share.share({
          title: 'Threadbound sync bundle', message});
        if (result === 'shared') {
          await markSyncExported(bundle.exportedAt);
          setSyncNotice('Sync bundle exported.');
        } else {
          setSyncNotice(
            'Export cancelled — sync timestamp unchanged.');
        }
      })
      .catch((e: Error) => setSyncNotice(`Export failed: ${e.message}`));
  };
  const previewSyncImport = () => {
    if (syncOverCap) {
      setPendingSync(null);
      setSyncNotice(
        `Sync import: bundle too large (cap ${MAX_SYNC_CHARS} characters)`);
      return;
    }
    try {
      setPendingSync(parseSyncBundle(syncInput));
      setSyncNotice('');
    } catch (e) {
      setPendingSync(null);
      setSyncNotice(e instanceof Error ? e.message : String(e));
    }
  };
  const confirmSyncImport = () => {
    if (!pendingSync) return;
    const bundle = pendingSync;
    setPendingSync(null);
    void importSyncBundle(bundle, books.map(b => b.meta.slug))
      .then(({summary, catalogs}) => {
        setSyncInput('');
        setSyncNotice(`Imported: ${syncSummaryText(summary)}`);
        // Refresh everything the merge may have changed.
        void loadCollections().then(setCollections);
        void loadLibraryPrefs().then(prefs => {
          setLibSort(prefs.sort); setLastOpened(prefs.lastOpened);
        });
        catalogTouched.current = true;
        setCatalogUrls(catalogs); reloadCatalogs(catalogs);
        progressLoadedFor.current.clear();
        setProgress(Object.create(null));
        setReadSeconds(Object.create(null));
        setFurthest(Object.create(null));
        setLastRead(Object.create(null));
        // books identity is unchanged by sync import; bump
        // the epoch so the progress effect actually reruns.
        setProgressEpoch(e => e + 1);
      })
      .catch((e: Error) =>
        setSyncNotice(`Import failed: ${e.message}`));
  };
  // Cache keyed by book OBJECT identity, not slug alone
  // (validator NO-GO 2027-01-01): an in-library bundle update
  // replaces the package under the same slug with more
  // passages; slug-keyed percents stayed 100/100, so the
  // completion check never cleared and "New chapter" hid
  // until remount. A replaced object reloads its percents
  // against the new total; remove+reinstall likewise.
  const progressLoadedFor =
    useRef<Map<string, BookPackage>>(new Map());
  const lastExternalEpoch = useRef(progressEpochExternal);
  useEffect(() => {
    // Batched + cached (NO-GO round 7): was 2N reads + 2N
    // setState rerenders on every library identity change, no
    // cancellation, unguarded shapes.
    let alive = true;
    if (lastExternalEpoch.current !== progressEpochExternal) {
      lastExternalEpoch.current = progressEpochExternal;
      progressLoadedFor.current.clear();
    }
    const missing = books.filter(
      b => progressLoadedFor.current.get(b.meta.slug) !== b);
    if (!missing.length) return;
    void Promise.all(missing.map(async b => {
      const p = guardProgress(
        await getJSON<unknown>(key.progress(b.meta.slug), null));
      const st = guardStats(
        await getJSON<unknown>(key.stats(b.meta.slug), null));
      const refIdx = p.ref
        ? b.passages.findIndex(x => x.id === p.ref) : -1;
      return {slug: b.meta.slug, book: b,
        // A ref that no longer resolves (edition replaced)
        // must not resurrect its stale percent as completion;
        // ref-less legacy percent is trusted as before.
        percent: refIdx >= 0
          ? progressPercent(refIdx, b.passages.length)
          : p.ref ? 0 : p.percent,
        seconds: st.totalSeconds, lastReadAt: st.lastReadAt,
        // Same distrust for stats: furthestIndex is an index
        // into the OLD edition; clamped into a shorter new
        // edition it fabricates 100% (validator NO-GO r2).
        furthestPercent: p.ref && refIdx < 0 ? 0
          : progressPercent(
              Math.min(st.furthestIndex,
                b.passages.length - 1),
              b.passages.length)};
    })).then(rows => {
      if (!alive) return;
      rows.forEach(r =>
        progressLoadedFor.current.set(r.slug, r.book));
      setProgress(prev => Object.assign(Object.create(null), prev,
        Object.fromEntries(rows.map(r => [r.slug, r.percent]))));
      setReadSeconds(prev => Object.assign(Object.create(null), prev,
        Object.fromEntries(rows.map(r => [r.slug, r.seconds]))));
      setLastRead(prev => Object.assign(Object.create(null), prev,
        Object.fromEntries(rows.map(r => [r.slug, r.lastReadAt]))));
      setFurthest(prev => Object.assign(Object.create(null), prev,
        Object.fromEntries(rows.map(r =>
          [r.slug, r.furthestPercent]))));
    });
    return () => { alive = false; };
  }, [books, progressEpoch, progressEpochExternal]);
  const pad = dims.width < 500 ? 20 : 32;
  // Catalogs show only what isn't installed; a book offered by two
  // catalogs appears once (first catalog wins). Edition subtitles
  // live here, not on the library page.
  const offered = new Set<string>();
  const installedSlugs = new Set(books.map(b => b.meta.slug));
  const shownBooks = filterSortBooks(books, {query: libQuery,
    collection: libCollection, sort: libSort, collections,
    progress, lastOpened});
  const filtering = !!libQuery.trim() || !!libCollection;
  // Completion (2027-01-01): furthest-based percent + done
  // check on covers; started needs progress or a read stamp
  // (furthestIndex defaults to passage 0 = not unread).
  const completionFor = (b: BookPackage) => bookCompletion(
    b.passages.length, progress[b.meta.slug] ?? 0,
    furthest[b.meta.slug] ?? 0,
    (progress[b.meta.slug] ?? 0) > 0 ||
      (lastRead[b.meta.slug] ?? 0) > 0);
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)}>
      <TopBar title="Threadbound Books" actions={
        <HStack gap={2}>
          <IconButton icon="search" label="Search and organize library"
            variant="secondary" size="sm" onPress={() => setOrganizing(true)} />
          <IconButton icon="refresh" label="Refresh" variant="secondary" size="sm" onPress={onRefresh} />
        </HStack>} />
      {/* Library page: books + a book-shaped add slot. Nothing else.
          Empty library is just the slot. */}
      <ScrollView contentContainerStyle={{padding: pad, paddingTop: 8, paddingBottom: 24}}>
        {filtering && shownBooks.length === 0 &&
          <EmptyState title="No matching books" isCompact />}
        <Grid columns={{minWidth: dims.width && dims.width < 500 ? 104 : 148,
          max: 6, repeat: 'fill'}} gap={4} rowGap={5}>
          {(filtering ? shownBooks.map(b =>
              ({kind: 'book' as const, book: b}))
            : groupLibrarySeries(shownBooks)).flatMap(entry => {
            if (entry.kind === 'series' &&
                expandedSeries !== entry.id) {
              const top = entry.volumes[entry.volumes.length - 1];
              const agg = seriesCompletion(
                entry.volumes.map(completionFor));
              return [(
            <Pressable key={`series-${entry.id}`}
              onPress={() => setExpandedSeries(entry.id)}
              accessibilityLabel={`${entry.title}, ` +
                `${entry.volumes.length} volumes` +
                (agg.done ? ', done'
                  : agg.started
                    ? `, ${formatPercent(agg.percent)} read` : '') +
                ', expand'}>
              <VStack gap={2}>
                <View>
                  <View style={[styles.stackBack2,
                    {backgroundColor: tokens.color.backgroundBody,
                     borderColor: tokens.color.border}]} />
                  <View style={[styles.stackBack1,
                    {backgroundColor: tokens.color.backgroundBody,
                     borderColor: tokens.color.border}]} />
                  <AspectRatio ratio={0.68}>
                    <Image resizeMode="cover" style={styles.cover}
                      source={{uri: top.coverUrl}} />
                  </AspectRatio>
                  {agg.done && (
                  <View style={styles.doneBadge}>
                    <Badge label={'\u2713'} variant="success" />
                  </View>)}
                </View>
                <Text type="body" weight="semibold"
                  maxFontSizeMultiplier={1.3}
                  maxLines={2}>{entry.title}</Text>
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>
                  {`${entry.volumes.length} volumes` +
                    (agg.done ? ' \u00b7 \u2713 Done'
                      : agg.started
                        ? ` \u00b7 ${formatPercent(agg.percent)}`
                        : '')}
                </Text>
              </VStack>
            </Pressable>)];
            }
            const volumes = entry.kind === 'series'
              ? entry.volumes : [entry.book];
            const cards = volumes.map(b => {
              const label = bookDisambiguationLabel(shownBooks, b);
              const comp = completionFor(b);
              const hasNew = comp.started && !comp.done &&
                (b.meta.newChapterIds ?? []).length > 0;
              const sub = [label,
                comp.done ? '\u2713 Done'
                  : comp.started
                    ? formatPercent(comp.percent) : undefined,
                hasNew ? 'New chapter' : undefined,
              ].filter(Boolean).join(' \u00b7 ');
              return (
            <Pressable key={b.meta.slug} onPress={() => openBook(b)}
              onLongPress={() => setDetail(b)}
              accessibilityLabel={b.meta.title +
                (sub ? `, ${sub}` : '')}>
              <VStack gap={2}>
                <View>
                  <AspectRatio ratio={0.68}>
                    <Image resizeMode="cover" style={styles.cover}
                      source={{uri: b.coverUrl}} />
                  </AspectRatio>
                  {comp.done && (
                  <View style={styles.doneBadge}>
                    <Badge label={'\u2713'} variant="success" />
                  </View>)}
                  <View style={styles.bookMenu}>
                    <IconButton icon="moreHorizontal" label={`${b.meta.title} options`}
                      variant="secondary" size="sm"
                      onPress={() => setDetail(b)} />
                  </View>
                </View>
                <Text type="body" weight="semibold" maxFontSizeMultiplier={1.3}
                  maxLines={2}>{b.meta.title}</Text>
                {!!sub && (
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3} maxLines={1}>
                  {sub}
                </Text>)}
              </VStack>
            </Pressable>); });
            if (entry.kind === 'series') cards.push((
            <Pressable key={`series-collapse-${entry.id}`}
              onPress={() => setExpandedSeries('')}
              accessibilityLabel={`Collapse ${entry.title}`}>
              <VStack gap={2}>
                <AspectRatio ratio={0.68}>
                  <View style={[styles.addSlot,
                    {borderColor: tokens.color.border,
                     backgroundColor: tokens.color.backgroundBody}]}>
                    <Icon icon="chevronLeft" />
                  </View>
                </AspectRatio>
                <Text type="body" color="secondary"
                  maxFontSizeMultiplier={1.3} maxLines={2}>
                  {entry.title}</Text>
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>Collapse</Text>
              </VStack>
            </Pressable>));
            return cards;
          })}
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
        {/* Waiting augmentations: visible + deletable (build 20
            validator NO-GO). Only rendered when non-empty, so
            the minimalist library page is unchanged otherwise. */}
        {pendingAugments.length > 0 && (
          <VStack gap={3}>
            <Divider />
            <Heading level={4}>Waiting augmentations</Heading>
            {!!pendingNotice && <Text type="supporting"
              color="secondary" maxFontSizeMultiplier={1.3}>
              {pendingNotice}</Text>}
            {pendingAugments.map(entry => (
              <Card key={entry.id} padding={3}>
                <VStack gap={2}>
                  <Text type="body" weight="semibold" maxLines={2}>
                    {entry.titles.join(', ')}</Text>
                  <Text type="supporting" color="secondary"
                    maxFontSizeMultiplier={1.3}>
                    {`For ${entry.targetTitle ?? entry.targetSlug}` +
                      ` · from ${entry.source} · ` +
                      (installedSlugs.has(entry.targetSlug)
                        ? 'attaches when you open that book'
                        : 'attaches when that book is imported')}
                  </Text>
                  <HStack gap={2}>
                    <View style={{flex: 1}} />
                    <Button label="Delete" variant="destructive"
                      icon="trash"
                      onPress={() => deletePendingAugment(entry)} />
                  </HStack>
                </VStack>
              </Card>))}
          </VStack>)}
        {pendingAugments.length === 0 && !!pendingNotice && (
          <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{pendingNotice}</Text>)}
      </ScrollView>
      {/* Book detail (long-press): subtitle, progress, remove live here. */}
      <BottomSheet isOpen={!!detail} label="Book details" height="capped"
        onOpenChange={open => { if (!open) setDetail(null); }}>
        {detail && <ScrollView showsVerticalScrollIndicator={false}
>
          <View style={{width: '100%', maxWidth: Math.min(560, dims.width / 1.618),
          alignSelf: 'center'}}><VStack gap={3}>
          <Heading level={3}>{detail.meta.title}</Heading>
          {!!detail.meta.subtitle && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detail.meta.subtitle}</Text>}
          {!!detail.meta.author && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detail.meta.author}</Text>}
          {!!detail.meta.note && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detail.meta.note}</Text>}
          {(detail.sourceKind === 'epub' ||
              detail.sourceKind === 'pdf') && (
            <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>
              {`Imported ${detail.sourceKind.toUpperCase()} copy` +
                ((detail.views ?? []).some(v =>
                    (v.augmentations ?? []).length)
                  ? '' : ' — no pinyin/English layers attached')}
            </Text>)}
          {completionFor(detail).started && <>
            <ProgressBar label="Reading progress" isLabelHidden
              value={completionFor(detail).percent} max={100} />
            <Text type="supporting" color="secondary">
              {completionFor(detail).done
                ? '\u2713 Done'
                : `${formatPercent(completionFor(detail).percent)} read`}
            </Text>
          </>}
          {(readSeconds[detail.meta.slug] ?? 0) >= 60 &&
            <Text type="supporting" color="secondary">
              {`${formatSeconds(readSeconds[detail.meta.slug])} reading time`}</Text>}
          {(lastRead[detail.meta.slug] ?? 0) > 0 &&
            <Text type="supporting" color="secondary">
              {`Last read ${new Date(lastRead[detail.meta.slug]).toLocaleDateString()}`}
            </Text>}
          <Divider />
          <Heading level={4}>Collections</Heading>
          {allCollections(collections).length > 32 &&
            <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>
              {`Showing 32 of ${allCollections(collections).length} collections`}
            </Text>}
          {(collections[detail.meta.slug] ?? []).length >= 32 &&
            <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>
              32 collections on this book (maximum)
            </Text>}
          {allCollections(collections).length > 0 &&
            <View style={styles.phraseTokens}>
              {allCollections(collections).slice(0, 32).map(name => (
                <ToggleButton key={name} label={name} size="sm"
                  accessibilityLabel={`Collection ${name}`}
                  isPressed={(collections[detail.meta.slug] ?? [])
                    .some(t => t.toLowerCase() === name.toLowerCase())}
                  onPressedChange={() => collectionsOp(c =>
                    toggleCollection(c, detail.meta.slug, name))} />
              ))}
            </View>}
          <HStack gap={2} vAlign="center">
            <View style={{flex: 1, minWidth: 0}}>
              <AstryxTextInput label="New collection" isLabelHidden
                placeholder="New collection" value={newCollection}
                onChange={(v: string) =>
                  setNewCollection(v.slice(0, 48))} />
            </View>
            <Button label="Add" variant="secondary" icon="plus"
              isDisabled={!normalizeCollection(newCollection) ||
                (collections[detail.meta.slug] ?? []).some(t =>
                  t.toLowerCase() ===
                    normalizeCollection(newCollection).toLowerCase()) ||
                (collections[detail.meta.slug] ?? []).length >= 32}
              onPress={() => {
                collectionsOp(c => addCollection(c,
                  detail.meta.slug, newCollection));
                setNewCollection('');
              }} />
          </HStack>
          {!!detailNotice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{detailNotice}</Text>}
          <HStack gap={2}>
            <Button label="Open" variant="primary"
              onPress={() => { const b = detail; setDetail(null); openBook(b); }} />
            {detail.sourceKind !== 'epub' &&
              detail.source.startsWith('http') && (
              <View style={{width: 112, flexShrink: 0}}>
                <Button
                  label={updatingSlug === detail.meta.slug
                    ? 'Updating…' : 'Update'}
                  variant="secondary" icon="refresh"
                  isDisabled={updatingSlug === detail.meta.slug}
                  onPress={() => {
                    const b = detail;
                    setUpdatingSlug(b.meta.slug);
                    setDetailNotice('');
                    void onUpdate(b).then(() => {
                      setDetailNotice(
                        'Updated from source. Reopen the book to ' +
                        'see the refreshed package.');
                    }).catch((e: Error) =>
                      setDetailNotice(`Update failed: ${e.message}`))
                      .finally(() => setUpdatingSlug(''));
                  }} />
              </View>)}
            <View style={{flex: 1}} />
            <Button label="Remove" variant="destructive" icon="trash"
              onPress={() => { onRemove(detail.meta.slug); setDetail(null); }} />
          </HStack>
        </VStack></View></ScrollView>}
      </BottomSheet>
      {/* Search / sort / collections, off the library page. */}
      <BottomSheet isOpen={organizing} label="Search library"
        height="capped"
        onOpenChange={open => { if (!open) setOrganizing(false); }}>
        <ScrollView showsVerticalScrollIndicator={false}
          contentContainerStyle={{paddingTop: 8, paddingBottom: 24,
            alignItems: 'center'}}>
        <View style={{width: '100%',
          maxWidth: Math.min(560, dims.width / 1.618)}}>
        <VStack gap={4}>
          <Heading level={3}>Library</Heading>
          <SearchInput label="Search library"
            placeholder="Title, author, collection"
            value={libQuery} hasCancel={false}
            onChange={(v: string) => setLibQuery(v.slice(0, 100))} />
          <Selector label="Sort" variant="secondary"
            options={LIBRARY_SORTS} value={libSort}
            onChange={(v: string) => {
              const sort = v as LibrarySort;
              setLibSort(sort);
              void updateLibraryPrefs(prefs =>
                ({...prefs, sort, sortChosen: true}))
                .catch(() => {});
            }} />
          {allCollections(collections).length > 0 && (<>
            <Heading level={4}>Collections</Heading>
            {allCollections(collections).length > 64 &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing 64 of ${allCollections(collections).length} collections`}
              </Text>}
            <View style={styles.phraseTokens}>
              <ToggleButton label="All books" size="sm"
                isPressed={!libCollection}
                onPressedChange={() => setLibCollection('')} />
              {allCollections(collections).slice(0, 64).map(name => (
                <ToggleButton key={name} label={name} size="sm"
                  accessibilityLabel={`Collection ${name}`}
                  isPressed={libCollection === name}
                  onPressedChange={() =>
                    setLibCollection(libCollection === name ? '' : name)} />
              ))}
            </View>
          </>)}
          <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>
            {filtering
              ? `${shownBooks.length} of ${books.length} books`
              : `${books.length} book${books.length === 1 ? '' : 's'}`}
          </Text>
          {filtering &&
            <Button label="Clear search" variant="secondary"
              onPress={() => { setLibQuery(''); setLibCollection(''); }} />}
          <Divider />
          <Heading level={4}>Sync</Heading>
          <Button label="Export sync bundle" icon="share"
            variant="secondary" onPress={exportSync} />
          <AstryxTextInput label="Sync bundle JSON" isLabelHidden
            placeholder="Paste sync bundle JSON" value={syncInput}
            onChange={(v: string) => {
              // Editing the paste invalidates any previewed
              // bundle: confirm must never import stale text.
              setPendingSync(null);
              // Over-cap pastes get a named error, not a silently
              // truncated bundle that fails as invalid JSON.
              setSyncOverCap(v.length > MAX_SYNC_CHARS);
              setSyncInput(v.slice(0, MAX_SYNC_CHARS));
              if (v.length > MAX_SYNC_CHARS)
                setSyncNotice(
                  `Sync import: bundle too large (${v.length} ` +
                  `characters, cap ${MAX_SYNC_CHARS})`);
            }} />
          {pendingSync ? (<>
            <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>
              {`Bundle from ${new Date(pendingSync.exportedAt).toLocaleString()} · ` +
                `${Object.keys(pendingSync.books).length} books · ` +
                `${pendingSync.catalogs.length} catalogs. ` +
                'Marks and notes merge; progress keeps the ' +
                'furthest place. Catalogs in the bundle will be ' +
                'added and fetched. If this bundle is newer than ' +
                'your last sync, its settings, theme, library ' +
                'sort, and daily goal overwrite this device’s; ' +
                'on a first import they only fill in what this ' +
                'device has not set.'}
            </Text>
            <HStack gap={2}>
              <Button label="Import and merge" variant="primary"
                onPress={confirmSyncImport} />
              <Button label="Cancel import" variant="secondary"
                onPress={() => setPendingSync(null)} />
            </HStack>
          </>) : (
            <Button label="Import sync bundle" icon="download"
              variant="secondary" isDisabled={!syncInput.trim()}
              onPress={previewSyncImport} />)}
          {!!syncNotice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{syncNotice}</Text>}
          <Button label="Done" variant="secondary"
            onPress={() => setOrganizing(false)} />
        </VStack>
        </View>
        </ScrollView>
      </BottomSheet>
      {/* Add book: catalog + URL + QR, off the library page. */}
      <BottomSheet isOpen={adding} label="Add book" height="capped"
        onOpenChange={open => { if (!open) { setAdding(false); setScanning(false); } }}>
        <ScrollView showsVerticalScrollIndicator={false}
          contentContainerStyle={{paddingTop: 8, paddingBottom: 24, alignItems: 'center'}}>
        <View style={{width: '100%', maxWidth: Math.min(560, dims.width / 1.618)}}>
        <VStack gap={4}>
          <Heading level={3}>Add book</Heading>
          {!!notice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{notice}</Text>}
          {!!catalogNotice && <Text type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{catalogNotice}</Text>}
          {browse.length > 0 ? (
            <VStack gap={3}>
              <HStack gap={2} vAlign="center">
                <Button label="Back" variant="secondary" icon="chevronLeft"
                  size="sm" onPress={backBrowse} />
                <View style={{flex: 1, minWidth: 0}}>
                  <Heading level={4}>
                    {browseSource?.opdsTitle ??
                      browse[browse.length - 1].title}</Heading>
                </View>
              </HStack>
              {!!browseSource?.searchTemplate && (
                <HStack gap={2} vAlign="center">
                  <View style={{flex: 1, minWidth: 0}}>
                    <SearchInput label="Search this catalog"
                      placeholder="Search this catalog"
                      value={opdsQuery} hasCancel={false}
                      onChange={(v: string) =>
                        setOpdsQuery(v.slice(0, 100))} />
                  </View>
                  <Button label="Search" variant="secondary"
                    isDisabled={!opdsQuery.trim()}
                    onPress={() => {
                      const url = expandSearchTemplate(
                        browseSource.searchTemplate!, opdsQuery);
                      if (url) openBrowse(url,
                        `Search: ${opdsQuery.trim()}`);
                    }} />
                </HStack>)}
              {!browseSource &&
                <Text type="body" color="secondary">Loading…</Text>}
              {!!browseSource?.error && <Text type="body" color="secondary">
                {`Catalog unavailable: ${browseSource.error}`}</Text>}
              {browseSource && !browseSource.error &&
                browseSource.entries.length === 0 &&
                <EmptyState title="Nothing here" isCompact />}
              {(browseSource?.entries ?? []).slice(0, 100).map(c => (
                <CatalogRow key={`${browseSource?.url}-${c.url}`} entry={c}
                  onInstall={onInstall} onBrowse={openBrowse} />))}
              {(browseSource?.entries.length ?? 0) > 100 &&
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>
                  {`Showing 100 of ${browseSource!.entries.length} — use More for the next page`}
                </Text>}
              {!!browseSource?.nextUrl &&
                <Button label="More" variant="secondary"
                  onPress={() => openBrowse(browseSource.nextUrl!,
                    browse[browse.length - 1].title)} />}
            </VStack>
          ) : (<>
          {catalogUrls.length === 0 &&
            <EmptyState title="No catalogs" isCompact />}
          {catalogSources.map(source => {
            const entries = source.entries.filter(c =>
              !(c.kind !== 'epub' && c.kind !== 'opds' &&
                installedSlugs.has(c.slug))
              && !offered.has(c.url) && (offered.add(c.url), true));
            return (
            <VStack key={source.url} gap={3}>
              <HStack gap={2} vAlign="center">
                <View style={{flex: 1, minWidth: 0}}>
                  <Heading level={4}>
                    {source.opdsTitle ?? catalogLabel(source.url)}</Heading>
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
              {!!source.searchTemplate && (
                <HStack gap={2} vAlign="center">
                  <View style={{flex: 1, minWidth: 0}}>
                    <SearchInput label="Search this catalog"
                      placeholder="Search this catalog"
                      value={opdsQuery} hasCancel={false}
                      onChange={(v: string) =>
                        setOpdsQuery(v.slice(0, 100))} />
                  </View>
                  <Button label="Search" variant="secondary"
                    isDisabled={!opdsQuery.trim()}
                    onPress={() => {
                      const url = expandSearchTemplate(
                        source.searchTemplate!, opdsQuery);
                      if (url) openBrowse(url,
                        `Search: ${opdsQuery.trim()}`);
                    }} />
                </HStack>)}
              {entries.slice(0, 50).map(c => (
                <CatalogRow key={`${source.url}-${c.url}`} entry={c}
                  onInstall={onInstall} onBrowse={openBrowse} />))}
              {entries.length > 50 &&
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>
                  {`Showing 50 of ${entries.length} from this catalog`}
                </Text>}
              {!!source.nextUrl &&
                <Button label="More" variant="secondary"
                  onPress={() => openBrowse(source.nextUrl!,
                    source.opdsTitle ?? catalogLabel(source.url))} />}
            </VStack>);
          })}
          </>)}
          <VStack gap={2}>
            <AstryxTextInput type="url" label="Catalog or OPDS URL" isLabelHidden
              placeholder="Catalog or OPDS URL" value={catalogInput}
              onChange={setCatalogInput} onEnter={addCatalog} />
            <Button label="Add catalog" variant="secondary" icon="plus"
              onPress={addCatalog} />
          </VStack>
          <Divider />
          <VStack gap={2}>
            <AstryxTextInput type="url" label="Book, EPUB, or PDF URL" isLabelHidden
              placeholder="Book, EPUB, or PDF URL" value={url} onChange={setUrl} />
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
                onBarcodeScanned={({data}) => {
                  if (!scanning) return;
                  setScanning(false); onInstall(data);
                }} />)}
            <FileInput label="Book file" isLabelHidden isMultiple
              maxFiles={16}
              placeholder="Choose book or Threadbound package"
              maxSize={MAX_PDF_BYTES}
              accept=".epub,.pdf,.threadbound,.tbview,.zip,application/epub+zip,application/pdf,application/zip,application/json,application/vnd.threadbound.package"
              value={bookFiles}
              onChange={files => void pickBookFile(files)}
              onPickFailure={f => setCatalogNotice(
                `File picker unavailable: ${f.reason}`)} />
            <Button label="Choose from Threadbound folder"
              variant="secondary" icon="folder"
              onPress={() => void pickFromDocuments()} />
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
  'dictionary' | 'stats' | 'phrase' | 'agent';

/** Trace pad: draw over a faint character (stroke practice). Custom —
 * Astryx has no drawing canvas. Points render as dots. */
function TracePad({char}: {char: string}) {
  const {tokens} = useAstryx();
  const [points, setPoints] = useState<{x: number; y: number}[]>([]);
  // Capped + decimated (NO-GO round 7): unbounded points meant an
  // array copy and one dot View per touch-move, forever.
  const addPoint = (x: number, y: number) => setPoints(prev => {
    if (prev.length >= 2000) return prev;
    const last = prev[prev.length - 1];
    if (last && Math.abs(last.x - x) < 3 && Math.abs(last.y - y) < 3)
      return prev;
    return [...prev, {x, y}];
  });
  return (
    <VStack gap={2}>
      <View style={[styles.trace, {borderColor: tokens.color.border}]}
        onTouchStart={e => addPoint(
          e.nativeEvent.locationX, e.nativeEvent.locationY)}
        onTouchMove={e => addPoint(
          e.nativeEvent.locationX, e.nativeEvent.locationY)}>
        <RNText style={[styles.traceChar, {color: tokens.color.textSecondary}]}>{char}</RNText>
        {points.map((pt, i) => (
          <View key={i} style={[styles.traceDot,
            {left: pt.x - 3, top: pt.y - 3, backgroundColor: tokens.color.accent}]} />))}
      </View>
      <Button label="Clear" variant="secondary" size="sm" onPress={() => setPoints([])} />
    </VStack>
  );
}

/** Stroke-order animation (build 14): package-declared SVG
 * centerlines (views strokes data, 100x100 box) revealed one
 * stroke at a time on Astryx Vector; completed strokes stay
 * faint, the current stroke is accent. Replay restarts. */
function StrokeOrder({char, paths}: {char: string; paths: string[]}) {
  const {tokens} = useAstryx();
  const [step, setStep] = useState(0);
  const [run, setRun] = useState(0);
  useEffect(() => {
    setStep(0);
    let n = 0;
    const t = setInterval(() => {
      n++;
      setStep(Math.min(paths.length, n));
      if (n >= paths.length) clearInterval(t);
    }, 700);
    return () => clearInterval(t);
  }, [char, paths, run]);
  return (
    <VStack gap={2}>
      <View style={{alignItems: 'center'}}>
        <Vector label={`Stroke order for ${char}`}
          width={180} height={180} viewBox={[0, 0, 100, 100]}
          shapes={paths.slice(0, step).map((d, i) => ({
            d, fill: null,
            stroke: i === step - 1
              ? tokens.color.accent : tokens.color.textSecondary,
            strokeWidth: 4, strokeCap: 'round' as const,
            strokeJoin: 'round' as const,
            opacity: i === step - 1 ? 1 : 0.45,
          }))} />
      </View>
      <HStack gap={2} vAlign="center">
        <Text type="supporting" color="secondary">
          {`Stroke ${Math.min(step, paths.length)} of ${paths.length}`}
        </Text>
        <View style={{flex: 1}} />
        <Button label="Replay" variant="secondary" size="sm"
          onPress={() => setRun(r => r + 1)} />
      </HStack>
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
      {!!definition && <Text type="body" maxLines={8}>{definition}</Text>}
      {!!context && <>
        <Divider />
        <RNText numberOfLines={8} style={{fontFamily: 'Georgia', fontSize: 15, lineHeight: 22,
          color: tokens.color.textSecondary}}>{context}</RNText>
      </>}
    </VStack>
  );
}

/** Character sheet (build 19): who is who, from an inline name/
 * alias tap, the Characters panel, or dictionary lookup. Astryx
 * Heading/Badge/Text/Button only; content paints no background
 * of its own (build-18 sheet rule — the anchored Card / BottomSheet
 * panel is the surface). Relations that resolve in the index are
 * buttons jumping to that character; unresolved ones stay text. */
function factionVariant(faction?: string):
    'success' | 'info' | 'warning' | 'neutral' {
  if (!faction) return 'neutral';
  if (faction.startsWith('Shu')) return 'success';
  if (faction.startsWith('Wei')) return 'info';
  if (faction.startsWith('Wu')) return 'warning';
  return 'neutral';
}
function CharacterSheet({entity, count, entities, onRelation,
    onFirstAppearance, firstRef}: {
  entity: Entity; count?: number; entities: Entity[];
  onRelation?: (e: Entity) => void;
  onFirstAppearance?: () => void; firstRef?: string;
}) {
  const {tokens} = useAstryx();
  const title = entity.englishName && entity.englishName !== entity.name
    ? `${entity.name} · ${entity.englishName}` : entity.name;
  const aliases = (entity.aliases ?? []).filter(a =>
    a !== entity.englishName);
  return (
    <VStack gap={3}>
      <VStack gap={1}>
        <Heading level={2}>{title}</Heading>
        <HStack gap={2} vAlign="center" wrap="wrap">
          {!!entity.faction &&
            <Badge label={entity.faction}
              variant={factionVariant(entity.faction)} />}
          <Badge label={entity.kind} variant="info" />
          {count !== undefined &&
            <Text type="supporting" color="secondary">
              {`${count} passage${count === 1 ? '' : 's'}`}
            </Text>}
        </HStack>
        {(entity.pinyin || entity.courtesyName) &&
          <RNText style={{fontStyle: 'italic', fontSize: 16,
            color: tokens.color.textSecondary}}>
            {[entity.pinyin,
              entity.courtesyName
                ? `字 ${entity.courtesyName}` : '']
              .filter(Boolean).join(' · ')}
          </RNText>}
      </VStack>
      {!!entity.detail &&
        <Text type="body" maxLines={8}>{entity.detail}</Text>}
      {aliases.length > 0 &&
        <Text type="supporting" color="secondary" maxLines={3}>
          {`Also: ${aliases.join(' · ')}`}
        </Text>}
      {!!entity.relations?.length && <>
        <Divider />
        <VStack gap={2}>
          <Heading level={4}>Relationships</Heading>
          <HStack gap={2} wrap="wrap">
            {entity.relations.map((r, i) => {
              const target = resolveEntity(entities, r.name);
              const label = r.relation
                ? `${r.name} · ${r.relation}` : r.name;
              return target && onRelation
                ? <Button key={`${r.name}-${i}`} label={label}
                    variant="secondary" size="sm"
                    onPress={() => onRelation(target)} />
                : <Badge key={`${r.name}-${i}`} label={label}
                    variant="neutral" />;
            })}
          </HStack>
        </VStack>
      </>}
      {!!entity.firstAppearance && <>
        <Divider />
        <HStack gap={2} vAlign="center">
          <View style={{flex: 1, minWidth: 0}}>
            <VStack gap={0.5}>
              <Text type="supporting" color="secondary">
                First mention
              </Text>
              <Text type="body" maxLines={2}>
                {[entity.firstAppearance.chapterLabel, firstRef]
                  .filter(Boolean).join(' · ') ||
                  entity.firstAppearance.passageId}
              </Text>
            </VStack>
          </View>
          {!!onFirstAppearance &&
            <Button label="Go" variant="secondary"
              onPress={onFirstAppearance} />}
        </HStack>
      </>}
    </VStack>
  );
}

function Reader({book, onBack, onTheme, augmentNonce, onProgressReset, onProgressResetPending, resetPending, resetEpoch}: {
  book: BookPackage; onBack: () => void;
  onTheme: (slug: string) => void;
  /** Bumped by the shell when a shared augmentation package for
   * this (open) book was queued pending; Reader drains it
   * through its own agent-store queue (build 20). */
  augmentNonce?: number;
  /** Called after an edition-mismatch furthest reset has
   * landed in storage; shell bumps the library epoch. */
  onProgressReset?: (ok: boolean, slug: string) => void;
  /** Detection-time: shell registers a pending reset for
   * this slug so a Reader reopened before the reset lands
   * distrusts its stale stats snapshot (NO-GO round 6). */
  onProgressResetPending?: (slug: string) => void;
  resetPending?: boolean;
  resetEpoch?: number;
}) {
  const {tokens} = useAstryx();
  const insets = useInsets();
  const window = useWindowDimensions();
  // Measured container (inside SafeAreaView), never raw window size:
  // the Duo's right safe inset otherwise pushes column 2 off-screen.
  const [dims, setDims] = useState({width: 0, height: 0});
  const [headerHeight, setHeaderHeight] = useState(64);
  const width = dims.width;
  const height = dims.height;
  const [settings, setSettings] = useState<SettingsValues>(bookDefaultSettings(book));
  const [panel, setPanel] = useState<Panel>('none');
  // Span card anchored to its tap point (window coords from the press
  // event). Astryx RN Popover wraps a button trigger in a View — it
  // cannot nest inside inline Text flow — so this is the anchored
  // Modal form (paginate.ts anchoredPopoverLayout), not centered.
  const [spanAt, setSpanAt] = useState<
    {span: InlineMark; x: number; y: number} | null>(null);
  const span = spanAt?.span ?? null;
  const openSpan = (sp: InlineMark, e?: GestureResponderEvent) =>
    setSpanAt({
    span: sp,
    x: e?.nativeEvent.pageX ?? window.width / 2,
    y: e?.nativeEvent.pageY ?? window.height / 2,
  });
  const [practice, setPractice] = useState<string[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [highlights, setHighlights] = useState<string[]>([]);
  // Phrase highlights (build 12): character ranges in one field of
  // one passage, picked word/character-wise in the phrase panel —
  // RN core has no selection-range API to drag-select with.
  const [rangeHighlights, setRangeHighlights] =
    useState<RangeHighlight[]>([]);
  const [phraseField, setPhraseField] = useState<'zh' | 'en'>('en');
  const [phraseFirst, setPhraseFirst] = useState<number | null>(null);
  const [phraseLast, setPhraseLast] = useState<number | null>(null);
  const {share} = useHostServices();
  const [noteDraft, setNoteDraft] = useState('');
  const [menuPassage, setMenuPassage] = useState<string | null>(null);
  const [themeChoice, setThemeChoice] = useState('auto');
  const [search, setSearch] = useState('');
  const [lookup, setLookup] = useState('');
  const [stats, setStats] = useState<ReadingStats>(EMPTY_STATS);
  const [daily, setDaily] = useState<DailyReading>(
    {days: {}, goalMinutes: 20});
  const [drill, setDrill] = useState(0);
  // Agent lane (build 15): per-book namespaced installed views +
  // declarative picture-book viewer state.
  const [agentStore, setAgentStore] =
    useState<AgentStore>(EMPTY_AGENT_STORE);
  const [agentInput, setAgentInput] = useState('');
  const [agentNotice, setAgentNotice] = useState('');
  const [coverageDismissed, setCoverageDismissed] = useState(false);
  // Tap-to-reveal pinyin: revealed word starts per passage ref
  // (`ref@zhOffset`), session state — the mode setting itself
  // is per-book persisted like every reader setting.
  const [revealedWords, setRevealedWords] =
    useState<ReadonlySet<string>>(new Set());
  const toggleRevealedWord = (ref: string, wordStart: number) =>
    setRevealedWords(prev => {
      const key = `${ref}@${wordStart}`;
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  // Group once per toggle, not once per passage per render.
  const revealedByRef = useMemo(() => {
    const m = new Map<string, Set<number>>();
    for (const k of revealedWords) {
      const at = k.lastIndexOf('@');
      if (at < 0) continue;
      const ref = k.slice(0, at);
      const set = m.get(ref) ?? new Set<number>();
      set.add(Number(k.slice(at + 1)));
      m.set(ref, set);
    }
    return m;
  }, [revealedWords]);
  const revealedFor = (ref: string) =>
    revealedByRef.get(ref) ?? EMPTY_REVEALED;
  const [pinyinPref, setPinyinPref] = useState<string | undefined>(
    undefined);
  // Remembered per-language text sizes (global defaults; a
  // book's own settings win key-by-key, resolveTypeSizes).
  const [textSizePref, setTextSizePref] =
    useState<Record<string, unknown>>({});
  const textSizePrefRef = useRef<Record<string, unknown>>({});
  const [agentOverCap, setAgentOverCap] = useState(false);
  // Decoupled augmentation attach (build 20): URL/file packages
  // preview (titles + edition warnings) before installing.
  const [agentUrl, setAgentUrl] = useState('');
  const [agentFiles, setAgentFiles] =
    useState<readonly FileInputFile[]>([]);
  const [pendingAgentPkg, setPendingAgentPkg] = useState<{
    text: string; titles: string[]; warnings: string[];
  } | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerPage, setViewerPage] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const anchorRef = useRef(0);
  // Stored progress ref does not resolve in this edition
  // (replacement book, new passage ids): furthestIndex is an
  // index into the old edition and must be reset, not just
  // distrusted on the library card, or one swipe persists a
  // resolving ref and the clamped stale index fabricates
  // Done again (validator NO-GO round 3).
  const editionMismatchRef = useRef(false);
  const resetPendingRef = useRef(false);
  resetPendingRef.current = !!resetPending;
  const lastResetEpoch = useRef(resetEpoch);
  useEffect(() => {
    if (lastResetEpoch.current === resetEpoch) return;
    lastResetEpoch.current = resetEpoch;
    // number -> undefined means another book's reset landed
    // and this book stopped being the last reset slug; only
    // an epoch arriving for THIS slug truncates (NO-GO r8).
    if (resetEpoch === undefined) return;
    // A reset for this slug landed while this instance was
    // open (reopened before it landed): drop any stale
    // furthest snapshot this instance adopted.
    furthestRef.current = anchorRef.current;
    if (statsRef.current.furthestIndex >
        furthestRef.current) {
      statsRef.current = {...statsRef.current,
        furthestIndex: furthestRef.current};
      setStats(statsRef.current);
    }
  }, [resetEpoch]);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const programmaticPageRef = useRef<{page: number; at: number} | null>(null);
  const [currentRef, setCurrentRef] = useState('');
  const [percent, setPercent] = useState(0);
  const plugins = useMemo(() => new Set((book.meta.plugins ?? []).map(p => p.id)), [book]);
  const bookTheme = book.meta.theme ?? 'neutral';
  const slug = book.meta.slug;
  // User-data load (NO-GO round 7): every stored key is
  // shape-guarded/capped/deduped, and a load never overwrites
  // input the user made before it resolved (dirty set), nor
  // reruns when a package update changes book identity (dep is
  // slug, not the book object — that reset anchor + session).
  const dirtyRef = useRef<Set<string>>(new Set());
  const markDirty = (k: string) => { dirtyRef.current.add(k); };
  // Agent store load/queue (validator NO-GO): installs issued
  // before the stored store loads queue behind the load and
  // apply to the loaded store, never overwrite it from empty.
  const agentStoreRef = useRef<AgentStore>(EMPTY_AGENT_STORE);
  const agentLoadRef = useRef<Promise<AgentStore> | null>(null);
  const agentQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const agentTouchedRef = useRef(false);
  const agentAppliedRef = useRef(false);
  const bookRef = useRef(book);
  bookRef.current = book;
  useEffect(() => {
    dirtyRef.current = new Set();
    agentStoreRef.current = EMPTY_AGENT_STORE;
    agentTouchedRef.current = false;
    agentAppliedRef.current = false;
    agentQueueRef.current = Promise.resolve();
    setAgentStore(EMPTY_AGENT_STORE);
    let alive = true;
    const apply = (k: string, fn: () => void) => {
      if (alive && !dirtyRef.current.has(k)) fn();
    };
    void getJSON<unknown>(key.settings(slug), null).then(v =>
      apply('settings', () => {
        setSettings(guardSettingsValues(
          v, bookDefaultSettings(bookRef.current)));
        setSettingsLoaded(true);
      }));
    // Remembered pinyin mode across books/daily copies (each
    // day's EPUB is a new slug). Applied ONLY as the
    // synthesized pinyinMode default (ruby lane) via
    // synthDefaults/bookSettings — never injected into
    // settings, where it would override legacy/flat books'
    // showPinyin toggle and then persist (validator NO-GO).
    void getJSON<unknown>('books.pinyinModePref', null).then(pref =>
      apply('pinyinPref', () => {
        if (pref === 'Tap to reveal' || pref === 'All' ||
            pref === 'Off')
          setPinyinPref(pref);
      }));
    void getJSON<unknown>('books.textSizePref.v1', null).then(v => {
      if (!alive || !v || typeof v !== 'object' ||
          Array.isArray(v)) return;
      const clean: Record<string, unknown> = {};
      for (const id of TEXT_SIZE_IDS) {
        const val = (v as Record<string, unknown>)[id];
        if (id === 'pinyinSizeMode'
            ? val === 'Ratio' || val === 'Absolute'
            : typeof val === 'number' && Number.isFinite(val))
          clean[id] = val;
      }
      // Merge under any size adjusted before load resolved, so
      // an early slider tick never wipes remembered sizes —
      // and persist the merge, or storage keeps the tick-only
      // pref the early write left behind.
      const merged = {...clean, ...textSizePrefRef.current};
      textSizePrefRef.current = merged;
      setTextSizePref(merged);
      if (Object.keys(textSizePrefRef.current).length &&
          dirtyRef.current.has('textSizePref'))
        void setJSON('books.textSizePref.v1', merged);
    });
    void getJSON<unknown>(key.progress(slug), null).then(v => {
      // Edition-mismatch detection runs OUTSIDE the dirty
      // guard and even after unmount (validator NO-GO r4):
      // a swipe before this load resolves persists a
      // resolving ref, and skipping detection would leave
      // the stale furthestIndex to fabricate Done later.
      const pr0 = guardProgress(v);
      const passages0 = bookRef.current.passages;
      if (pr0.ref && !passages0.some(p => p.id === pr0.ref)) {
        editionMismatchRef.current = true;
        onProgressResetPending?.(slug);
        furthestRef.current = anchorRef.current;
        if (statsRef.current.furthestIndex > 0) {
          statsRef.current = {...statsRef.current,
            furthestIndex: furthestRef.current};
          if (alive) setStats(statsRef.current);
          void setJSON(key.stats(slug), statsRef.current)
            .then(() => onProgressReset?.(true, slug),
              () => onProgressReset?.(false, slug));
        } else {
          // Stats not loaded (or reader already left): reset
          // persistently by read-modify-write; the stats
          // load's own mismatch check covers the reverse race.
          void getJSON<unknown>(key.stats(slug), null)
            .then(sv => setJSON(key.stats(slug),
              {...guardStats(sv),
                furthestIndex: furthestRef.current}))
            .then(() => onProgressReset?.(true, slug),
              () => onProgressReset?.(false, slug));
        }
      }
      apply('progress', () => {
        const pr = guardProgress(v);
        const passages = bookRef.current.passages;
        const idx = pr.ref
          ? passages.findIndex(p => p.id === pr.ref) : -1;
        // Percent derives from the passage, not the stored number:
        // builds <=17 stored integer-rounded percent (0 at ¶7 of
        // sanguo), which must not survive the fix.
        // Unresolved ref: percent is stale-edition too —
        // anchoring by it can land on the final passage and
        // one swipe fabricates Done. Start over honestly;
        // ref-less legacy percent still anchors as before.
        setPercent(idx >= 0
          ? progressPercent(idx, passages.length)
          : pr.ref ? 0 : pr.percent);
        anchorRef.current = idx >= 0 ? idx
          : pr.ref ? 0
          : Math.min(Math.max(0, passages.length - 1),
              Math.round(pr.percent / 100 * passages.length));
        setCurrentRef(passages[anchorRef.current]?.id ?? '');
        setProgressLoaded(true);
      });
    });
    void getJSON<unknown>(key.practice(slug), null).then(v =>
      apply('practice', () => setPractice(guardStringList(v))));
    void getJSON<unknown>(key.notes(slug), null).then(v =>
      apply('notes', () => setNotes(guardNotes(v))));
    void getJSON<unknown>(key.bookmarks(slug), null).then(v =>
      apply('bookmarks', () => setBookmarks(guardStringList(v))));
    void getJSON<unknown>(key.highlights(slug), null).then(v =>
      apply('highlights', () => setHighlights(guardStringList(v))));
    void getJSON<unknown>(key.rangeHighlights(slug), null).then(v =>
      apply('rangeHighlights',
        () => setRangeHighlights(guardRangeHighlights(v))));
    agentLoadRef.current =
      getJSON<unknown>(key.agentViews(slug), null).then(v => {
        const loaded = guardAgentStore(v);
        if (alive && !agentTouchedRef.current) {
          agentStoreRef.current = loaded;
          agentAppliedRef.current = true;
          setAgentStore(loaded);
        }
        return loaded;
      });
    void getJSON<unknown>(key.theme(slug), null).then(v =>
      apply('theme', () => {
        const choice = guardThemeChoice(v);
        setThemeChoice(choice);
        onTheme(choice === 'auto' ? bookTheme : choice);
      }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  // Reading-time tracking: a session starts when the reader opens;
  // elapsed time folds into persisted stats every 15s and on close.
  // Furthest passage only moves forward (mergeStats). Background
  // time does not count (AppState, NO-GO round 7).
  const statsRef = useRef<ReadingStats>(EMPTY_STATS);
  const furthestRef = useRef(0);
  useEffect(() => {
    let alive = true;
    let statsLoaded = false;
    let disposed = false;
    let active = AppState.currentState === 'active';
    let last = Date.now();
    const flush = (newSession = false) => {
      if (!statsLoaded) return;
      const now = Date.now();
      const add = active ? (now - last) / 1000 : 0;
      last = now;
      if (add <= 0 && !newSession) return;
      statsRef.current = mergeStats(statsRef.current, add, now,
        furthestRef.current, newSession);
      if (alive) setStats(statsRef.current);
      void setJSON(key.stats(slug), statsRef.current);
      // Global daily total for the reading goal (all books):
      // shared store queue merges pre-load updates into the
      // stored value instead of overwriting it (NO-GO round 1).
      if (add > 0)
        void updateDailyReading(d =>
          addReadingSeconds(d, add, new Date(now)))
          .then(next => { if (alive) setDaily(next); })
          .catch(() => {});
    };
    void loadDailyReading().then(d => {
      if (!disposed && alive) setDaily(d);
    });
    void getJSON<unknown>(key.stats(slug), null).then(v => {
      if (disposed) return;
      statsRef.current = guardStats(v);
      if (editionMismatchRef.current ||
          resetPendingRef.current)
        statsRef.current = {...statsRef.current,
          furthestIndex: 0};
      furthestRef.current =
        editionMismatchRef.current || resetPendingRef.current
          ? anchorRef.current
        : Math.max(statsRef.current.furthestIndex,
            anchorRef.current);
      last = Date.now();
      statsLoaded = true;
      flush(true);
    });
    const timer = setInterval(() => flush(), 15000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') { active = true; last = Date.now(); }
      else { flush(); active = false; }
    });
    return () => {
      alive = false; clearInterval(timer); sub.remove();
      flush(); disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  const pickTheme = (slug: string) => {
    markDirty('theme');
    setThemeChoice(slug);
    onTheme(slug === 'auto' ? bookTheme : slug);
    void setJSON(key.theme(book.meta.slug), slug);
  };
  const updateMany = (patch: Record<string,
      boolean | number | string>) => {
    markDirty('settings');
    const next = {...settings, ...patch}; setSettings(next);
    void setJSON(key.settings(book.meta.slug), next);
    const sizePatch = Object.fromEntries(Object.entries(patch)
      .filter(([id]) =>
        (TEXT_SIZE_IDS as readonly string[]).includes(id)));
    if (Object.keys(sizePatch).length) {
      markDirty('textSizePref');
      const pref = {...textSizePrefRef.current, ...sizePatch};
      textSizePrefRef.current = pref;
      setTextSizePref(pref);
      void setJSON('books.textSizePref.v1', pref);
    }
  };
  const update = (id: string, v: boolean | number | string) => {
    markDirty('settings');
    const next = {...settings, [id]: v}; setSettings(next);
    void setJSON(key.settings(book.meta.slug), next);
    if ((TEXT_SIZE_IDS as readonly string[]).includes(id)) {
      markDirty('textSizePref');
      const pref = {...textSizePrefRef.current, [id]: v};
      textSizePrefRef.current = pref;
      setTextSizePref(pref);
      void setJSON('books.textSizePref.v1', pref);
    }
    if (id === 'pinyinMode') {
      markDirty('pinyinPref');
      setPinyinPref(String(v));
      void setJSON('books.pinyinModePref', v);
    }
  };
  const sizes0 = resolveTypeSizes(settings, textSizePref);
  const textSize = sizes0.zh;
  // Dynamic Type + font feed the estimator: scaled glyphs re-paginate.
  const fontScale = Math.min(1.25, Math.max(1, window.fontScale || 1));
  // Margin markers have no Dynamic Type cap, so their floor derives
  // from the real marker stack at the UNCAPPED fontScale (paginate.ts
  // marginFloorHeight) — capping it clipped markers at AX sizes.
  const rawFontScale = Math.max(1, window.fontScale || 1);
  // Slider ticks debounce repagination (NO-GO round 7): settings
  // state/persist update immediately, pagination follows 200ms
  // after the last tick instead of per tick at book scale.
  const [pageSettings, setPageSettings] = useState(settings);
  useEffect(() => {
    const t = setTimeout(() => setPageSettings(settings), 200);
    return () => clearTimeout(t);
  }, [settings]);
  const [pageTextSizePref, setPageTextSizePref] =
    useState(textSizePref);
  useEffect(() => {
    const t = setTimeout(() => setPageTextSizePref(textSizePref), 200);
    return () => clearTimeout(t);
  }, [textSizePref]);
  const pageSizes0 = resolveTypeSizes(pageSettings, pageTextSizePref);
  const pageTextSize = pageSizes0.zh;
  const pageLineSpacing = lineSpacingFactor(
    typeof pageSettings.lineSpacing === 'number'
      ? pageSettings.lineSpacing : 1);
  const pageMarginWidth = Math.min(40, Math.max(12,
    typeof pageSettings.marginWidth === 'number'
      ? pageSettings.marginWidth : 20));
  const sizes = sizes0; // style sizes: RN scales these itself
  const estSizes = scaleTypeSizes(pageSizes0, fontScale);
  const fonts = resolveFonts(settings);
  const font = fonts.latinFamily;
  const cjkFont = fonts.cjkFamily;
  const textAlign = textAlignOf(settings);
  const brightness = brightnessOf(settings);
  // Line spacing + page margins: reader settings (per book, persisted
  // with the rest), both feed pagination so changing either re-flows.
  const lineSpacing = lineSpacingFactor(
    typeof settings.lineSpacing === 'number' ? settings.lineSpacing : 1);
  const marginWidth = Math.min(40, Math.max(12,
    typeof settings.marginWidth === 'number' ? settings.marginWidth : 20));
  // Layout is automatic from available space — columns are not a setting.
  const layout = readerLayout(width, height, undefined,
    {railInset: 76, headerHeight, footerHeight: 24,
     marginWidth: pageMarginWidth});
  const pad = layout.pad;
  const sideBySide = layout.innerSideBySide;
  // Indexes + augmentations built once per book (NO-GO round 6):
  // spansFor was a full span-list filter per passage per render/
  // pagination (100k spans x 250k passages at package caps), and
  // the augmentation map was rebuilt on every render even though
  // merged was memoized. Entity spans are likewise built once,
  // not re-mapped for every rendered passage.
  const spansByPassage = useMemo(
    () => indexSpansByPassage(book.spans), [book]);
  const spansFor = useCallback(
    (pid: string) => spansByPassage.get(pid) ?? [], [spansByPassage]);
  const passageIds = useMemo(
    () => new Set(book.passages.map(p => p.id)), [book]);
  const agentViews = useMemo(
    () => enabledAgentViews(agentStore, passageIds),
    [agentStore, passageIds]);
  const allViews = useMemo(
    () => [...(book.views ?? []), ...agentViews], [book, agentViews]);
  // Agent setting defaults apply until the reader sets a value
  // (validator NO-GO): fill missing keys from enabled agent
  // views once stored settings have loaded; never overwrite an
  // explicit value, never persist a default as a choice.
  useEffect(() => {
    if (!settingsLoaded) return;
    setSettings(prev => {
      let next = prev;
      for (const v of agentViews)
        for (const def of v.settings ?? [])
          if (def.default !== undefined &&
              next[def.id] === undefined) {
            if (next === prev) next = {...prev};
            next[def.id] = def.default;
          }
      return next;
    });
  }, [agentViews, settingsLoaded]);
  // Declaration order is the panel order (build 19); mark
  // longest-first ordering lives in buildEntityMarks/buildSegments.
  const entities = useMemo(
    () => allViews.flatMap(v => v.entities ?? []), [allViews]);
  // Name + alias marks (玄德/劉玄德/劉備/Liu Bei all open Liu
  // Bei's sheet); single-character forms never mark.
  const entityMarks = useMemo<EntityMark[]>(
    () => buildEntityMarks(entities), [entities]);
  const entityPanelTitle = entities.some(e => e.kind === 'character')
    ? 'Characters' : 'Entity index';
  const markForEntity = useCallback((entity: Entity): InlineMark => ({
    passageId: '', kind: entity.kind, text: entity.name,
    detail: entity.detail, entity}), []);
  const entityMarkIndexRef = useRef<{
    marks: EntityMark[]; index: ReturnType<typeof indexMarks<EntityMark>>;
  } | null>(null);
  const entityMarkIndex = () => {
    if (entityMarkIndexRef.current?.marks !== entityMarks)
      entityMarkIndexRef.current = {marks: entityMarks,
        index: indexMarks(entityMarks)};
    return entityMarkIndexRef.current.index;
  };
  const spanMarkIndexRef = useRef<Map<string,
    ReturnType<typeof indexMarks<Span>>>>(new Map());
  const spanCandidates = (ref: string, marks: Span[], text: string) => {
    if (marks.length <= 32)
      return marks.filter(m => text.includes(m.text));
    let idx = spanMarkIndexRef.current.get(ref);
    if (!idx) {
      if (spanMarkIndexRef.current.size > 512)
        spanMarkIndexRef.current.clear();
      idx = indexMarks(marks);
      spanMarkIndexRef.current.set(ref, idx);
    }
    return marksInText(idx, text);
  };
  // Book views first, agent views last: user-built overrides
  // book-provided on the same passage field (SPEC precedence).
  // Field-by-field with the zh-replacement rule (reader-tools
  // mergeAugmentations, build 17): an english-only layer never
  // disturbs pinyin segments; a zh override drops stale py/ruby.
  const merged = useMemo(
    () => mergeAugmentations(book.passages, allViews),
    [book, allViews]);
  const indexById = useMemo(() => indexPassagesById(merged), [merged]);
  // Layer coverage (build 21): sanguo pinyin+English cover
  // Chapter 1 only; past it the toggles have nothing to show
  // and looked broken. Coverage is derived from the merged
  // passages themselves (book + agent layers), never declared
  // metadata, so the notice below cannot lie about the data.
  const coverage = useMemo(() => layerCoverage(merged), [merged]);
  // Synthesized layer-toggle defaults (imported book +
  // augmentation declares none) merged UNDER reader settings:
  // without this the panel showed Tap selected while render/
  // pagination used All (validator NO-GO). Declared settings
  // (meta/views/agent) win; explicit choices win over both.
  const synthDefaults = useMemo(() => layerToggleDefaults(
    [...agentViews.flatMap(v => v.settings ?? []),
     ...(book.meta.settings ?? []),
     ...(book.views ?? []).flatMap(v => v.settings ?? [])],
    coverage, pinyinPref), [agentViews, book, coverage, pinyinPref]);
  const effSettings = useMemo(
    () => ({...synthDefaults, ...settings}),
    [synthDefaults, settings]);
  const pageEffSettings = useMemo(
    () => ({...synthDefaults, ...pageSettings}),
    [synthDefaults, pageSettings]);
  const passageAt = useCallback(
    (ref: string) => merged[indexById.get(ref) ?? -1],
    [merged, indexById]);
  // Margin widgets stack (annotation 20dp, bookmark/highlight icons
  // 28dp, 6dp gaps, uncapped fontScale). This one derived floor is
  // the margin container height, the passage minHeight, and the
  // estimator's marginHeight below — never three separate formulas.
  // Margin membership via Sets (NO-GO round 7): includes/some
  // inside paginate's per-passage opts was O(marks x passages).
  const bookmarkSet = useMemo(() => new Set(bookmarks), [bookmarks]);
  const highlightSet = useMemo(() => new Set(highlights), [highlights]);
  const rangeHighlightRefs = useMemo(
    () => new Set(rangeHighlights.map(h => h.ref)), [rangeHighlights]);
  const rangeByRefField = useMemo(() => {
    const m = new Map<string, RangeHighlight[]>();
    for (const h of rangeHighlights) {
      const k = `${h.ref}|${h.field}`;
      const list = m.get(k);
      if (list) list.push(h); else m.set(k, [h]);
    }
    return m;
  }, [rangeHighlights]);
  const hasHighlight = (ref: string) => highlightSet.has(ref) ||
    rangeHighlightRefs.has(ref);
  const marginCount = (ref: string) =>
    (notes[ref] ? 1 : 0) + (bookmarkSet.has(ref) ? 1 : 0) +
    (hasHighlight(ref) ? 1 : 0);
  const marginHeightFor = (ref: string) => marginFloorHeight({
    annotation: !!notes[ref], bookmark: bookmarkSet.has(ref),
    highlight: hasHighlight(ref)}, rawFontScale);
  const heightCacheRef = useRef<Map<string, number>>(new Map());
  const heightCacheKey = `${slug}|${layout.columns}|${layout.columnWidth}|` +
    `${layout.availableHeight}|${layout.innerSideBySide}|${pageSizes0.zh}/${pageSizes0.en}/${pageSizes0.py}/${pageSizes0.ruby}|` +
    `${fontScale}|${rawFontScale}|${pageLineSpacing}|${pageSettings.latinFont}|${pageSettings.cjkFont}|${pageSettings.font}|` +
    `${pageSettings.showPinyin}|${pageSettings.pinyinMode}|${pinyinPref}|${pageSettings.showEnglish}`;
  const heightCacheKeyRef = useRef('');
  const heightCacheMergedRef = useRef<typeof merged | null>(null);
  if (heightCacheKeyRef.current !== heightCacheKey ||
      heightCacheMergedRef.current !== merged) {
    heightCacheKeyRef.current = heightCacheKey;
    heightCacheMergedRef.current = merged;
    heightCacheRef.current = new Map();
  }
  // Incremental repagination (NO-GO round 8): a margin toggle
  // repaginated the whole book (1.8s at the 250k cap even warm).
  // When only margin marks changed, spreads before the changed
  // passage's spread are reused and only the suffix repaginates.
  const marginMap = useMemo(() => {
    const m = new Map<string, number>();
    const refs = new Set([...Object.keys(notes), ...bookmarks,
      ...highlights, ...rangeHighlightRefs]);
    for (const ref of refs) m.set(ref, marginHeightFor(ref));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, bookmarks, highlights, rangeHighlightRefs, rawFontScale]);
  const spreadsRef = useRef<{sig: string; margins: Map<string, number>;
    merged: typeof merged;
    spreads: ReturnType<typeof paginate>} | null>(null);
  const spreads = useMemo(() => {
    const optsFor = (p: (typeof merged)[number]) => ({
      // Tap mode charges ruby height only where ruby renders;
      // a flat-py passage in a mixed book reserves nothing.
      showPinyin: pinyinModeOf(pageEffSettings) === 'all' ||
        (pinyinModeOf(pageEffSettings) === 'tap' &&
         validRubySegments(p)),
      showEnglish: pageSettings.showEnglish !== false,
      spanCount: spansFor(p.id).length,
      hasMargin: marginMap.has(p.id.includes('#')
        ? p.id.split('#')[0] : p.id),
      fontFactor: resolveFonts(pageSettings).fontFactor,
      marginHeight: marginMap.get(p.id.includes('#')
        ? p.id.split('#')[0] : p.id) ?? 0,
      lineSpacing: pageLineSpacing,
    });
    const sig = heightCacheKey;
    const prev = spreadsRef.current;
    let result: ReturnType<typeof paginate>;
    if (prev && prev.sig === sig && prev.merged === merged) {
      let earliest = Infinity;
      const keys = new Set([...prev.margins.keys(),
        ...marginMap.keys()]);
      for (const k of keys)
        if (prev.margins.get(k) !== marginMap.get(k)) {
          const i = indexById.get(k);
          if (i !== undefined && i < earliest) earliest = i;
        }
      result = earliest === Infinity ? prev.spreads
        : repaginateSuffix(prev.spreads, merged, earliest, layout,
            estSizes, optsFor, heightCacheRef.current);
    } else {
      result = paginate(merged, layout, estSizes, optsFor,
        heightCacheRef.current);
    }
    spreadsRef.current = {sig, margins: marginMap, merged, spreads: result};
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged, layout.columns, layout.columnWidth,
    layout.availableHeight, layout.innerSideBySide, pageTextSize,
    fontScale, rawFontScale, pageLineSpacing, pageSettings.latinFont,
    pageSettings.cjkFont, pageSettings.font,
    pageSettings.showPinyin, pageSettings.pinyinMode, pinyinPref,
    pageSettings.showEnglish, marginMap,
    pageSizes0.zh, pageSizes0.en, pageSizes0.py, pageSizes0.ruby,
    spansFor, indexById, heightCacheKey]);
  const listRef = useRef<FlatList>(null);
  const spreadData = useMemo(() =>
    [{title: true, sp: spreads[0]},
     ...spreads.map(sp => ({title: false, sp}))], [spreads]);
  const spreadKey = `${width}-${height}-${headerHeight}-${layout.columns}-${Math.round(layout.columnWidth)}-${pageSizes0.zh}/${pageSizes0.en}/${pageSizes0.ruby}-${fontScale}-${rawFontScale}-${pageLineSpacing}-${pageMarginWidth}-${pageSettings.latinFont}-${pageSettings.cjkFont}-${pageSettings.showPinyin}-${pageSettings.pinyinMode}-${pinyinPref}-${pageSettings.showEnglish}-${Object.keys(notes).length}-${bookmarks.length}-${highlights.length}-${rangeHighlights.length}`;
  const goToPassage = useCallback((passageIndex: number, persist = true) => {
    passageIndex = Math.min(Math.max(0, passageIndex),
      Math.max(0, merged.length - 1)); // stale ref after update
    markDirty('progress');
    anchorRef.current = passageIndex;
    const ref = merged[passageIndex]?.id ?? '';
    setCurrentRef(ref);
    const pct = progressPercent(passageIndex, merged.length);
    setPercent(pct);
    const spreadIdx = spreadIndexForPassage(spreads, passageIndex);
    const spreadFirst = spreads[spreadIdx]?.firstIndex ?? passageIndex;
    // Persist on jump too (chapter/search/bookmark), not only on
    // swipe: closing right after a chapter jump must resume there.
    // Exact anchor + offset within its spread (build 22): restore
    // must not rewrite ¶16 to its page's first passage ¶15.
    if (persist)
      void setJSON(key.progress(book.meta.slug),
        {percent: pct, ref, spreadRef: merged[spreadFirst]?.id ?? ref,
         offset: passageIndex - spreadFirst, updatedAt: Date.now()});
    const target = spreadIdx + 1; // +1 title page
    programmaticPageRef.current = {page: target, at: Date.now()};
    listRef.current?.scrollToIndex(
      {index: Math.min(target, spreads.length), animated: false});
  }, [spreads, merged, book.meta.slug]);
  useEffect(() => {
    // Restore only after stored progress loads — restoring at
    // anchor 0 first used to persist over the saved place — and
    // never persist on restore itself.
    if (!progressLoaded) return;
    const t = setTimeout(
      () => goToPassage(anchorRef.current, false), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spreadKey, progressLoaded]);
  // Chapters from the package's declared passage counts: starts are
  // cumulative, current chapter follows the current passage.
  const chapters = book.meta.chapters ?? [];
  const starts = useMemo(() => chapterStarts(chapters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book]);
  const currentIndex = Math.max(0, indexById.get(currentRef) ?? 0);
  const currentChapter = chapterIndexAt(starts, currentIndex);
  if (currentIndex > furthestRef.current) furthestRef.current = currentIndex;
  const chapterTitle = chapters[currentChapter]?.title ?? '';
  // Human ref for chrome/panels: Ch.N ¶n (chapter-local) on
  // multi-chapter books, plain ¶n otherwise; a stale ref whose
  // passage vanished in an update falls back to its bare ¶n.
  const displayRef = (ref: string) => {
    const i = indexById.get(ref);
    return i !== undefined ? chapterRef(i, starts) : humanRef(ref);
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
  // Inline augmentation: entities/vocab are marked in the content
  // itself, never added as words in the reading area. Phrase
  // highlights tint their exact character range (backgroundYellow,
  // same semantic token as passage highlights) — background only,
  // so line-breaking and pagination heights never change.
  const renderField = (
    text: string, ref: string, field: 'zh' | 'en',
    marks: InlineMark[], chunkOffset: number,
  ) => {
    // Exact continuation offsets (NO-GO round 6): the chunk
    // carries its field offset in the original passage, so the
    // tint is the stored range intersected with this chunk — a
    // repeated phrase tints the picked occurrence, and a phrase
    // spanning the split tints its part in each chunk. (Searching
    // the chunk for the phrase text tinted its first occurrence
    // there, or nothing across a boundary.)
    const ranges = (rangeByRefField.get(`${ref}|${field}`) ?? [])
      .map(h => rangeInChunk(h, chunkOffset, text.length))
      .filter((r): r is {start: number; end: number} => r !== null);
    // Candidate marks only (AC index for entities; span marks
    // are per-passage already). Never scan all marks. Entity
    // name/alias marks merge into EVERY field (build 19: zh and
    // ruby previously marked book spans only, so Chinese names
    // were not tappable; en marked entities only). Entity marks
    // come first so a character name opens its sheet even where
    // a vocab span shares the text (buildSegments dedupes
    // identical mark texts, first wins; longest wins overlaps).
    const candidates: InlineMark[] = marks === entityMarks
      ? marksInText(entityMarkIndex(), text)
      : [...marksInText(entityMarkIndex(), text),
         ...spanCandidates(ref, marks as Span[], text)];
    if (!ranges.length && !candidates.length) return text;
    return buildSegments(text, ranges, candidates).map((seg, i) => {
      const mark = seg.mark !== undefined ? candidates[seg.mark] : undefined;
      if (!seg.highlighted && !mark) return seg.text;
      return (
        <RNText key={`${ref}-${field}-${i}`}
          {...(mark ? {accessibilityRole: 'button' as const,
            onPress: (e: GestureResponderEvent) => openSpan(mark, e)} : {})}
          style={{
            ...(seg.highlighted
              ? {backgroundColor: tokens.color.backgroundYellow} : {}),
            ...(mark ? {color: tokens.color.accent,
              textDecorationLine: 'underline' as const} : {}),
          }}>{seg.text}</RNText>);
    });
  };
  const renderPassage = (raw: (typeof book.passages)[number]) => {
    const p = raw; // paginated chunk as-is; re-merging aug here undid splits (validator NO-GO)
    const ref = lineRef(p.id);
    const isContinuation = p.id.includes('#');
    const marked = menuPassage === ref;
    const highlighted = highlightSet.has(ref);
    const hasMargin = marginCount(ref) > 0;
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
      {!!p.image && (
        <View style={{height: 240, marginBottom: 8}}>
          <AstryxImage src={p.image} fit="contain" radius="inner"
            alt={p.en ?? p.zh ?? 'Illustration'} />
        </View>)}
      <View style={sideBySide ? styles.row : undefined}>
        <View style={sideBySide ? styles.col : undefined}>
          {!!p.zh && pinyinModeOf(effSettings) !== 'off' &&
            validRubySegments(p)
            ? <RubyAnnotation segments={p.segments!}
                revealMode={pinyinModeOf(effSettings)}
                revealed={revealedFor(ref)}
                onTapWord={ws => toggleRevealedWord(ref, ws)}
                baseSize={sizes.zh * fontScale}
                readingSize={sizes.ruby * fontScale}
                lineSpacing={lineSpacing}
                baseColor={tokens.color.textPrimary}
                readingColor={tokens.color.textSecondary}
                accentColor={tokens.color.accent}
                highlightColor={tokens.color.backgroundYellow}
                fontFamily={cjkFont} offset={p.offsets?.zh ?? 0}
                onMark={openSpan}
                styleFor={(() => {
                  // Precomputed once per passage (validator
                  // NO-GO): buildSegments marks every occurrence
                  // longest-first, same as plain rendering.
                  const ranges = (rangeByRefField.get(`${ref}|zh`) ?? [])
                    .map(h => rangeInChunk(h, p.offsets?.zh ?? 0,
                      p.zh!.length))
                    .filter((r): r is {start: number; end: number} =>
                      r !== null);
                  const candidates: InlineMark[] = [
                    ...marksInText(entityMarkIndex(), p.zh!),
                    ...spanCandidates(ref, spansFor(ref), p.zh!)];
                  const built = buildSegments(p.zh!, ranges,
                    candidates);
                  const byOffset = new Map<number,
                    {highlighted: boolean; mark?: InlineMark}>();
                  let pos = 0;
                  for (const seg of built) {
                    const mark = seg.mark !== undefined
                      ? candidates[seg.mark] : undefined;
                    if (seg.highlighted || mark)
                      for (let k = 0; k < seg.text.length; k++)
                        byOffset.set(pos + k,
                          {highlighted: seg.highlighted, mark});
                    pos += seg.text.length;
                  }
                  return (start: number, len: number) => {
                    // Merge every covered offset: highlight and
                    // mark can co-exist inside one segment.
                    let highlighted = false;
                    let mark: InlineMark | undefined;
                    for (let k = 0; k < len; k++) {
                      const hit = byOffset.get(
                        start - (p.offsets?.zh ?? 0) + k);
                      if (hit?.highlighted) highlighted = true;
                      if (hit?.mark && !mark) mark = hit.mark;
                    }
                    return highlighted || mark
                      ? {highlighted, mark} : undefined;
                  };
                })()} />
            : !!p.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
            lineHeight: sizes.zh * 1.65 * lineSpacing, fontFamily: cjkFont, textAlign,
            color: tokens.color.textPrimary}}>
            {renderField(p.zh, ref, 'zh', spansFor(ref), p.offsets?.zh ?? 0)}</RNText>}
          {!!p.py && pinyinModeOf(effSettings) === 'all' &&
            !validRubySegments(p) &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.py,
              lineHeight: sizes.py * 1.45 * lineSpacing, fontStyle: 'italic', marginTop: 4,
              color: tokens.color.textSecondary}}>{p.py}</RNText>}
          {!p.zh && !!p.en &&
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font, textAlign,
              color: tokens.color.textPrimary}}>{renderField(p.en, ref, 'en', entityMarks, p.offsets?.en ?? 0)}</RNText>}
        </View>
        {!!p.zh && !!p.en && settings.showEnglish !== false &&
          <View style={sideBySide ? styles.col : undefined}>
            <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
              lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font, textAlign,
              color: tokens.color.textPrimary}}>{renderField(p.en, ref, 'en', entityMarks, p.offsets?.en ?? 0)}</RNText>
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
          {bookmarkSet.has(ref) &&
            <IconButton icon="bookmarkFill" label="Bookmarked" variant="secondary" size="sm"
              onPress={() => { setMenuPassage(ref); setPanel('bookmarks'); }} />}
          {hasHighlight(ref) &&
            <IconButton icon="notebookText" label="Highlighted" variant="secondary" size="sm"
              onPress={() => { setMenuPassage(ref); setPanel('highlights'); }} />}
        </View>)}
    </Pressable>
  ); };

  // Reader sidebar rail (Apple Books-style glass segmented rail):
  // core destinations + buttons book plugins declare in meta.json
  // (`rail: {icon,label,panel}`), so plugin surfaces like Practice are
  // discoverable — no long-press archaeology to reach a sheet.
  // Agent lane handlers (build 15). Every mutation queues behind
  // the stored-store load, applies to the latest store, and
  // persists BEFORE state commits — a failed write surfaces as
  // an error, never as "Installed" (validator NO-GO).
  const applyAgentOp = (
    fn: (s: AgentStore) => AgentStore, success?: string,
  ): Promise<void> => {
    markDirty('agentViews');
    agentTouchedRef.current = true;
    const run = agentQueueRef.current.then(async () => {
      const loaded = agentLoadRef.current
        ? await agentLoadRef.current : agentStoreRef.current;
      const base = agentAppliedRef.current
        ? agentStoreRef.current : loaded;
      const next = fn(base);
      if (next !== base)
        await setJSON(key.agentViews(book.meta.slug), next);
      agentStoreRef.current = next;
      agentAppliedRef.current = true;
      setAgentStore(next);
      if (success) setAgentNotice(success);
    });
    agentQueueRef.current = run.catch(() => {});
    return run;
  };
  const persistAgentStore = (
    fn: (s: AgentStore) => AgentStore,
  ) => {
    void applyAgentOp(fn).catch((e: Error) =>
      setAgentNotice(`Agent view update failed: ${e.message}`));
  };
  const readingProgressInfo = () => ({
    passageIndex: currentIndex, passageId: currentRef,
    percent: progressPercent(currentIndex, merged.length),
    furthestIndex: Math.max(stats.furthestIndex, currentIndex),
    lastReadAt: stats.lastReadAt,
    chaptersCompleted: chaptersCompleted(
      currentIndex, starts, merged.length),
    chapterCount: starts.length,
    coverage: layerCoverageCounts(merged),
  });
  const exportPacket = () => {
    void share.share({
      title: `${book.meta.title} — book packet`,
      message: JSON.stringify(buildBookPacket(
        book, Date.now(), agentViews, readingProgressInfo()))});
  };
  const exportTranslationRequest = () => {
    const req = buildTranslationRequest(
      book, merged, readingProgressInfo(), Date.now(), 60);
    void share.share({
      title: `${book.meta.title} — translation request`,
      message: JSON.stringify(req)});
    setAgentNotice(req.passages.length
      ? `Translation request: ${req.passages.length} passages ` +
        `ahead from ${displayRef(req.passages[0].id)} — an agent ` +
        'replies with an augmentation package to attach here'
      : 'Pinyin and English already cover the rest of this book');
  };
  const installAugmentationText = (
    text: string, clearInput?: () => void,
  ) => {
    try {
      const parsed = parseAugmentationPackage(text, book);
      const titles = parsed.views.map(v => v.view.title).join(', ');
      void applyAgentOp(
        s => installAgentViews(s, parsed.views, Date.now(),
          agentBookTotals(book)),
        `Attached ${titles}` +
          (parsed.warnings.length
            ? ` — ${parsed.warnings.join('; ')}` : ''))
        .then(() => { clearInput?.(); setPendingAgentPkg(null); })
        .catch((e: Error) =>
          setAgentNotice(`Install failed: ${e.message}`));
    } catch (e) {
      setAgentNotice(e instanceof Error ? e.message : String(e));
    }
  };
  const installAgent = () => {
    if (agentOverCap) {
      setAgentNotice(
        `Agent view: too large (cap ${MAX_AGENT_VIEW_CHARS} characters)`);
      return;
    }
    // Edition drift is shown BEFORE attaching (validator
    // NO-GO build 20), same preview as URL/file packages:
    // a drifted paste waits for the reader's confirm.
    try {
      const parsed = parseAugmentationPackage(agentInput, book);
      if (parsed.warnings.length) {
        setPendingAgentPkg({text: agentInput,
          titles: parsed.views.map(v => v.view.title),
          warnings: parsed.warnings});
        setAgentNotice('');
        return;
      }
    } catch (e) {
      setAgentNotice(e instanceof Error ? e.message : String(e));
      return;
    }
    installAugmentationText(agentInput, () => setAgentInput(''));
  };
  // URL/file attach is two-step: fetch/read + validate, preview
  // titles and edition warnings, then the reader confirms.
  const previewAugmentation = (text: string) => {
    const parsed = parseAugmentationPackage(text, book);
    setPendingAgentPkg({text,
      titles: parsed.views.map(v => v.view.title),
      warnings: parsed.warnings});
    setAgentNotice('');
  };
  const fetchAgentUrl = async () => {
    try {
      // Reader-typed host is their choice; a redirect from a
      // public URL to a private host is refused (build 20).
      const {text} = await fetchAugmentationText(agentUrl.trim(),
        {finalUrlCheck: augmentFinalUrlCheck(agentUrl.trim())});
      previewAugmentation(text);
    } catch (e) {
      setPendingAgentPkg(null);
      setAgentNotice(e instanceof Error ? e.message : String(e));
    }
  };
  const pickAgentFile = async (
    files: readonly FileInputFile[],
  ) => {
    setAgentFiles([]);
    const file = files[0];
    if (!file?.uri) return;
    try {
      // A bundle picked here previews its inner augmentation
      // against this book (lane consistency, validator NO-GO).
      const {bytes} = await fetchCapped(file.uri,
        MAX_PDF_BYTES, 'Augmentation package');
      const picked = classifyPickedFile(bytes, file.name);
      if (picked.kind === 'augmentation')
        previewAugmentation(picked.text);
      else {
        const inner = bundleAugmentationText(bytes);
        if (inner) previewAugmentation(inner);
        else throw new Error('That bundle carries no ' +
          'augmentation — install it from Add book');
      }
    } catch (e) {
      setPendingAgentPkg(null);
      setAgentNotice(e instanceof Error ? e.message : String(e));
    }
  };
  // Pending augmentations for this book (arrived before import,
  // or shared in while it was open) attach through the same
  // queue as panel installs. A package that no longer validates
  // against this edition is dropped with a named notice rather
  // than retrying on every open.
  const drainingRef = useRef(false);
  useEffect(() => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    void (async () => {
      try {
        for (let round = 0; round < 4; round++) {
        const pending = (await loadPendingAugmentations())
          .filter(p => p.targetSlug === book.meta.slug);
        if (!pending.length) break;
        for (const entry of pending) {
          try {
            const parsed = parseAugmentationPackage(
              entry.text, book);
            await applyAgentOp(
              s => installAgentViews(s, parsed.views,
                Date.now(), agentBookTotals(book)),
              `Attached ${parsed.views.map(v => v.view.title)
                .join(', ')} (shared augmentation)` +
                (parsed.warnings.length
                  ? ` — ${parsed.warnings.join('; ')}` : ''));
          } catch (e) {
            setAgentNotice(
              `Shared augmentation rejected: ${
                e instanceof Error ? e.message : e}`);
          }
          await removePendingAugmentation(entry.id);
        }
        }
      } catch { /* storage unavailable: pending stays queued */ }
      finally { drainingRef.current = false; }
    })();
    // applyAgentOp/book identity change per render; the drain is
    // keyed to the book + shell nonce only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.meta.slug, augmentNonce]);
  // Picture-book viewer (build 15): host owns progress; page and
  // hotspot navigation move it through goToPassage.
  const openViewer = () => {
    if (!book.viewer) return;
    setViewerPage(viewerPageForPassage(
      book.viewer, currentRef, indexById));
    setPanel('none');
    setViewerOpen(true);
  };
  const viewerGo = (page: number, passageId?: string) => {
    if (!book.viewer) return;
    setViewerPage(clampViewerPage(book.viewer, page));
    const ref = passageId ??
      book.viewer.pages[clampViewerPage(book.viewer, page)]?.passageId;
    if (ref && indexById.has(ref))
      goToPassage(indexById.get(ref)!);
  };
  const railItems: {icon: string; label: string; panel: Panel;
    action?: 'viewer'}[] = [
    {icon: 'list', label: 'Contents', panel: 'contents' as Panel},
    {icon: 'search', label: 'Search', panel: 'search' as Panel},
    {icon: 'fileText', label: 'Dictionary', panel: 'dictionary' as Panel},
    {icon: 'bookmark', label: 'Bookmarks', panel: 'bookmarks' as Panel},
    {icon: 'notebookText', label: 'Highlights', panel: 'highlights' as Panel},
    ...(book.meta.plugins ?? []).flatMap((pl): {icon: string; label: string; panel: Panel}[] => pl.rail
      ? [{icon: pl.rail.icon, label: pl.rail.label, panel: pl.rail.panel as Panel}] : []),
    ...(entities.length && !(book.meta.plugins ?? []).some(pl => pl.rail?.panel === 'entities')
      ? [{icon: 'users', label: entityPanelTitle, panel: 'entities' as Panel}] : []),
    ...(book.viewer
      ? [{icon: 'eye', label: 'Picture book', panel: 'none' as Panel,
          action: 'viewer' as const}] : []),
    {icon: 'sparkle', label: 'Agent', panel: 'agent' as Panel},
    {icon: 'clock', label: 'Reading stats', panel: 'stats' as Panel},
    {icon: 'settings', label: 'Settings', panel: 'settings' as Panel},
  ].filter((item, i, arr) => item.action ||
    arr.findIndex(x => x.panel === item.panel && !x.action) === i);
  // Settings demo (build 21): first passage that actually
  // carries a layer, so the pinyin/English toggles visibly do
  // something in Settings even when coverage starts later in
  // the book; falls back to the first passage (imported copy
  // with no layers — the settings notice says so).
  const demoPassage = merged.find(p =>
    (p.zh && (p.py || p.segments?.length || p.en))) ?? merged[0];
  // Whole-book derivations are memoized (NO-GO round 6): search,
  // dictionary lookup/occurrences, and time-left used to rescan
  // the book on every render (a leftover search query taxed every
  // swipe). Time-left reads prefix sums built once per book.
  // Panel indexes build lazily (NO-GO round 8): reader mount
  // built dictionary+search+minutes+mark indexes (~0.9s at caps)
  // even if no panel ever opened.
  const searchIdxRef = useRef<{merged: typeof merged;
    index: ReturnType<typeof buildSearchIndex>} | null>(null);
  const searchIdx = useMemo(() => {
    if (panel !== 'search' && panel !== 'dictionary') return [];
    if (searchIdxRef.current?.merged !== merged)
      searchIdxRef.current = {merged,
        index: buildSearchIndex(merged)};
    return searchIdxRef.current.index;
  }, [merged, panel]);
  const searchFound = useMemo(() => search.trim()
    ? searchIndex(search, searchIdx, 30)
    : {total: 0, shownIndices: []}, [search, searchIdx]);
  const searchResults = searchFound.shownIndices.map(i => merged[i]);
  const searchTotal = searchFound.total;
  // Dictionary beyond book spans: package vocab/entities first, then
  // occurrences of any word in the text. No system-dictionary API
  // exists in RN/Expo core — the panel says so, honestly.
  // Keyed by entities too (validator NO-GO build 19): an
  // agent-installed entity view changes `entities` without
  // changing `book`, and a book-only key served a stale
  // dictionary missing the new characters.
  const dictionaryRef = useRef<{book: BookPackage;
    entities: Entity[];
    entries: ReturnType<typeof buildDictionary>} | null>(null);
  const dictionary = useMemo(() => {
    if (panel !== 'dictionary') return [];
    if (dictionaryRef.current?.book !== book ||
        dictionaryRef.current?.entities !== entities)
      dictionaryRef.current = {book, entities,
        entries: buildDictionary(book.spans, entities)};
    return dictionaryRef.current.entries;
  }, [book, entities, panel]);
  // Rank ALL matches, then cap for display (20 searching / 30
  // browsing) so truncation is always labeled with the true total —
  // lookupDictionary's default cap silently hid matches past 20
  // (build-11 validator NO-GO).
  const lookupResult = useMemo(() => lookup.trim()
    ? lookupDictionaryWithTotal(lookup, dictionary, 20)
    : {entries: dictionary.slice(0, 30), total: dictionary.length},
    [lookup, dictionary]);
  const lookupEntries = lookupResult.entries;
  const lookupTotal = lookupResult.total;
  const occurrences = useMemo(() => lookup.trim()
    ? findOccurrences(lookup, merged, 20, searchIdx)
    : {total: 0, shown: []},
    [lookup, merged, searchIdx]);
  // Time left from the current passage (chapter + whole book),
  // from memoized prefix sums — a subtraction, not a book scan.
  const minutesRef = useRef<{merged: typeof merged;
    prefix: number[]} | null>(null);
  const minutesPrefix = useMemo(() => {
    if (panel !== 'stats') return [0];
    if (minutesRef.current?.merged !== merged)
      minutesRef.current = {merged,
        prefix: readingMinutesPrefix(merged)};
    return minutesRef.current.prefix;
  }, [merged, panel]);
  const chapterEnd = starts[currentChapter + 1] ?? merged.length;
  const minutesLeftChapter = chapters.length > 1
    ? readingMinutesBetween(minutesPrefix, currentIndex, chapterEnd)
    : null;
  const minutesLeftBook = readingMinutesBetween(
    minutesPrefix, currentIndex, merged.length);
  // Entity passage counts: one Aho-Corasick pass over the book,
  // computed only while the entity panel is open (was a full
  // book filter per entity per render).
  const entityCountsRef = useRef<{entities: typeof entities;
    merged: typeof merged; counts: number[]} | null>(null);
  const entityCounts = useMemo(() => {
    // Panel list, an open character sheet, or a dictionary
    // character card all show passage counts.
    if (panel !== 'entities' && !span?.entity &&
        !(panel === 'dictionary' &&
          lookupEntries.some(e => e.entity))) return [];
    const c = entityCountsRef.current;
    if (!c || c.entities !== entities || c.merged !== merged)
      entityCountsRef.current = {entities, merged,
        counts: entityPassageCounts(entities, merged)};
    return entityCountsRef.current!.counts;
  }, [panel, entities, merged, span?.entity, lookupEntries]);
  const entityCount = (entity: Entity) => {
    const i = entities.indexOf(entity);
    return i >= 0 ? entityCounts[i] : undefined;
  };
  const speechLang = (['auto', 'zh', 'en'].includes(String(settings.speechLang))
    ? String(settings.speechLang) : 'auto') as 'auto' | 'zh' | 'en';
  const speechRate = Math.min(1.5, Math.max(0.5,
    typeof settings.speechRate === 'number' ? settings.speechRate : 1));
  const speechQueue = useMemo(
    () => panel === 'stats'
      ? buildSpeechQueue(merged, currentIndex, speechLang, 6) : [],
    [panel, merged, currentIndex, speechLang]);
  const toggleBookmark = (ref: string) => {
    markDirty('bookmarks');
    const next = bookmarkSet.has(ref)
      ? bookmarks.filter(b => b !== ref)
      : bookmarks.length >= MAX_USER_MARKS ? bookmarks
      : [...bookmarks, ref];
    setBookmarks(next); void setJSON(key.bookmarks(book.meta.slug), next);
  };
  const toggleHighlight = (ref: string) => {
    markDirty('highlights');
    const next = highlightSet.has(ref)
      ? highlights.filter(h => h !== ref)
      : highlights.length >= MAX_USER_MARKS ? highlights
      : [...highlights, ref];
    setHighlights(next); void setJSON(key.highlights(book.meta.slug), next);
  };
  const saveRangeHighlights = (nextIn: RangeHighlight[]) => {
    markDirty('rangeHighlights');
    const next = nextIn.slice(0, MAX_USER_MARKS);
    setRangeHighlights(next);
    void setJSON(key.rangeHighlights(book.meta.slug), next);
  };
  const phrasePassage = menuPassage ? passageAt(menuPassage) : undefined;
  const phraseText = phrasePassage?.[phraseField] ?? '';
  // Picker token cap (round 5): tokenize only while the picker is
  // open, and an over-cap passage says so in the sheet instead of
  // building millions of token buttons (or truncating silently).
  let phraseTokens: ReturnType<typeof tokenizeForSelection> = [];
  let phraseTooLong = false;
  if (panel === 'phrase') {
    try { phraseTokens = tokenizeForSelection(phraseText); }
    catch { phraseTooLong = true; }
  }
  const openPhrase = () => {
    setPhraseField(phrasePassage?.zh ? 'zh' : 'en');
    setPhraseFirst(null); setPhraseLast(null);
    setPanel('phrase');
  };
  const tapPhraseToken = (i: number) => {
    if (phraseFirst === null || phraseLast !== null) {
      setPhraseFirst(i); setPhraseLast(null);
    } else setPhraseLast(i);
  };
  const savePhrase = () => {
    if (!menuPassage || phraseFirst === null) return;
    const hl = rangeFromTokens(menuPassage, phraseField, phraseText,
      phraseTokens, phraseFirst, phraseLast ?? phraseFirst);
    saveRangeHighlights(addRangeHighlight(rangeHighlights, hl, phraseText));
    setPhraseFirst(null); setPhraseLast(null);
    setPanel('highlights');
  };
  // Export via Astryx host share (defaults to the RN Share sheet,
  // which includes Copy / Save to Files / notes apps). No clipboard
  // module ships in the app, so there is no separate copy button.
  const exportInput = {title: book.meta.title, author: book.meta.author,
    passages: merged, highlights, rangeHighlights, notes, bookmarks,
    chapters: book.meta.chapters};
  const exportMarks = () => {
    void share.share({title: `${book.meta.title} — highlights & notes`,
      message: buildMarkdownExport(exportInput)});
  };
  const bookSettings = useMemo(() => {
    const byId = new Map<string, NonNullable<BookPackage['meta']['settings']>[number]>();
    for (const s of [...agentViews.flatMap(v => v.settings ?? []),
        ...(book.meta.settings ?? []),
        ...(book.views ?? []).flatMap(v => v.settings ?? [])])
      if (!byId.has(s.id)) byId.set(s.id, s);
    // Imported book + augmentation layers declare no core
    // toggles (agent views cannot): synthesize Show pinyin /
    // Show English from actual layer coverage so the layers
    // are hideable, not always-on.
    return withLayerToggles([...byId.values()], coverage, pinyinPref)
      .filter(s => !['fontSize', 'columnMode', 'lineSpacing',
        'marginWidth', 'textSize', ...TEXT_SIZE_IDS].includes(s.id))
      .slice(0, 128);
  }, [book, agentViews, coverage, pinyinPref]);
  // Coverage notice (build 21, Astryx Card/Button in the
  // measured header): a layer that exists in this book but
  // does not cover the current passage, with its toggle on,
  // must say so — otherwise "Show pinyin" on + zh-only page
  // reads as broken (sanguo Ch.2+, layers are Ch.1 only).
  const chapterOf = (i: number) => chapters.length > 1
    ? `Chapter ${chapterIndexAt(starts, i) + 1}` : null;
  const layerRange = (first: number, last: number) => {
    const a = chapterOf(first); const b = chapterOf(last);
    return a && b ? (a === b ? a : `${a}–${b.replace('Chapter ', '')}`)
      : `passages ${first + 1}–${last + 1}`;
  };
  const missingHere: string[] = [];
  if (pinyinModeOf(effSettings) !== 'off' && coverage.pinyinCount > 0 &&
      (currentIndex < coverage.pinyinFirst ||
       currentIndex > coverage.pinyinLast))
    missingHere.push(`Pinyin covers ${layerRange(
      coverage.pinyinFirst, coverage.pinyinLast)} only`);
  if (settings.showEnglish !== false && coverage.englishCount > 0 &&
      (currentIndex < coverage.englishFirst ||
       currentIndex > coverage.englishLast))
    missingHere.push(`English covers ${layerRange(
      coverage.englishFirst, coverage.englishLast)} only`);
  const coverageNotice = missingHere.length && !coverageDismissed
    ? missingHere.join(' · ') +
      (chapterOf(currentIndex)
        ? ` — you are in ${chapterOf(currentIndex)}.` : '.')
    : '';
  const coverageJump = Math.max(0, Math.min(
    coverage.pinyinFirst >= 0 ? coverage.pinyinFirst : Infinity,
    coverage.englishFirst >= 0 ? coverage.englishFirst : Infinity));
  const hasLayers = coverage.pinyinCount > 0 ||
    coverage.englishCount > 0;
  const isImportedCopy = book.sourceKind === 'epub' ||
    book.sourceKind === 'pdf';
  // No layers at all on a zh book (build 21): an imported
  // EPUB/PDF copy carries no pinyin/English and no toggles —
  // indistinguishable from the catalog edition by title alone
  // (sanguo imported = 三國志演義, 3,755 passages, no views).
  // Say which copy this is on the title page + in Settings.
  const noLayerNotice = !hasLayers &&
      merged.some(p => p.zh)
    ? isImportedCopy
      ? 'Imported copy — no pinyin or English layers attached. ' +
        'Attach an augmentation in the Agent panel, or open ' +
        'the catalog edition for its built-in layers.'
      : 'No pinyin or English layers in this copy. Attach ' +
        'an augmentation in the Agent panel to add them.'
    : '';
  const vocabSpans = useMemo(
    () => book.spans.filter(sp => sp.kind === 'vocab'), [book]);
  const spanDetailByText = useMemo(() => {
    const out = new Map<string, string>();
    for (const sp of book.spans)
      if (!out.has(sp.text)) out.set(sp.text, sp.detail ?? '');
    return out;
  }, [book]);
  const practiceDetail = (w: string) => spanDetailByText.get(w) ?? '';
  const strokePaths = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const v of [...agentViews, ...(book.views ?? [])])
      for (const st of v.strokes ?? [])
        if (!m.has(st.char)) m.set(st.char, st.paths);
    return m;
  }, [book, agentViews]);
  if (!width || !height) return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)} />);
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}
      onLayout={e => setDims(e.nativeEvent.layout)}>
      <View onLayout={e => setHeaderHeight(e.nativeEvent.layout.height)}>
        <TopBar title={book.meta.title}
          subtitle={[chapterTitle, displayRef(currentRef), formatPercent(percent)]
            .filter(Boolean).join(' · ')}
          onBack={onBack} />
        {/* Agent notices are visible in the reader, not only
            inside the Agent panel (validator NO-GO build 20):
            a shared augmentation attaching/rejecting while
            reading must be seen. Inside the measured header
            view so pagination height accounts for it. */}
        {!!agentNotice && panel !== 'agent' && (
          <View style={{paddingHorizontal: 16, paddingBottom: 8}}>
            <Card padding={3}>
              <HStack gap={2} vAlign="center">
                <View style={{flex: 1, minWidth: 0}}>
                  <Text type="supporting" maxFontSizeMultiplier={1.3}>
                    {agentNotice}</Text>
                </View>
                <IconButton icon="close" label="Dismiss notice"
                  variant="secondary" size="sm"
                  onPress={() => setAgentNotice('')} />
              </HStack>
            </Card>
          </View>)}
        {!!coverageNotice && (
          <View style={{paddingHorizontal: 16, paddingBottom: 8}}>
            <Card padding={3}>
              <HStack gap={2} vAlign="center">
                <View style={{flex: 1, minWidth: 0}}>
                  <Text type="supporting" maxFontSizeMultiplier={1.3}>
                    {coverageNotice}</Text>
                </View>
                <Button label="Go there" variant="secondary"
                  size="sm"
                  onPress={() => goToPassage(coverageJump)} />
                <IconButton icon="close"
                  label="Dismiss coverage notice"
                  variant="secondary" size="sm"
                  onPress={() => setCoverageDismissed(true)} />
              </HStack>
            </Card>
          </View>)}
      </View>
      <FlatList
        ref={listRef}
        horizontal
        // Tap-to-reveal freeze (2027-01-01): default
        // windowSize=21 mounted ~21 spreads, each hundreds of
        // per-character ruby Pressable/Text cells; every tap
        // rerendered Reader + all mounted spreads. A 3-spread
        // window (prev/current/next) is all paging needs.
        windowSize={3} initialNumToRender={2}
        maxToRenderPerBatch={2} updateCellsBatchingPeriod={16}
        data={spreadData}
        extraData={revealedWords}
        keyExtractor={(_, i) => String(i)}
        pagingEnabled showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({length: width, offset: width * i, index: i})}
        onScrollToIndexFailed={() => {}}
        onMomentumScrollEnd={e => {
          const page = Math.round(e.nativeEvent.contentOffset.x / width);
          const prog = programmaticPageRef.current;
          if (prog && prog.page === page &&
              Date.now() - prog.at < 2000) {
            // Our own restore/jump scroll: anchor already exact;
            // do not rewrite it to the spread's first passage.
            programmaticPageRef.current = null;
            return;
          }
          const sp = spreads[page - 1];
          if (sp) {
            markDirty('progress');
            anchorRef.current = sp.firstIndex;
            const ref = merged[sp.firstIndex]?.id ?? '';
            setCurrentRef(ref);
            const pct = page >= spreads.length ? 100
              : progressPercent(sp.firstIndex, merged.length);
            setPercent(pct);
            void setJSON(key.progress(book.meta.slug),
              {percent: pct, ref, spreadRef: ref, offset: 0,
               updatedAt: Date.now()});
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
              {!!book.meta.note && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{book.meta.note}</Text>}
              {!!noLayerNotice && <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>{noLayerNotice}</Text>}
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

      {/* Reader brightness: dim overlay over the page only (rail
          and chrome stay full brightness). No system-brightness
          API exists in RN/Expo core — this is reader-only, and
          the setting is labeled that way. */}
      {brightness < 1 && (
        <View pointerEvents="none" style={{position: 'absolute',
          top: headerHeight, left: 0, right: layout.railInset,
          bottom: 24,
          backgroundColor: `rgba(0,0,0,${dimOpacity(brightness)})`}} />)}
      {/* Glass segmented rail: Astryx GlassSurface capsule with an
          explicit height from the item count (44dp glass buttons +
          6dp gaps + 6dp padding) — it hugs its buttons exactly,
          never stretches (build 7) and never depends on ScrollView
          sizing inside an absolute capsule (build 10 white top
          segment). The open panel's button is primary glass (accent
          tint, same circle shape); isPressed is NOT used here — its
          ToggleButton pressed fill layers an opaque white segment
          over the glass circle. */}
      {/* Rail press expansion (build 18, Cindy 2026-12-25): a
          glass button expands past its bounds while pressed.
          The old capsule was exactly button-width inside a
          clipping ScrollView, so the expansion was cut off.
          Now the capsule is 64dp (44 button + 10 each side) and
          the ScrollView's content carries that 10dp padding, so
          expansion room is inside the scroll bounds; at short
          heights the rail still scrolls instead of overflowing
          the capsule off-screen (validator NO-GO). */}
      <GlassSurface cornerRadius="capsule"
        style={[styles.rail, {top: headerHeight + 8, width: 64,
          height: Math.min(
            railItems.length * 50 + 14,
            Math.max(120, height - headerHeight - 40))}]}>
        <ScrollView showsVerticalScrollIndicator={false}
          style={{flex: 1, width: 64}}
          contentContainerStyle={{gap: 6, alignItems: 'center',
            padding: 10}}>
        {railItems.map(item => (
          <IconButton key={item.action ?? item.panel} icon={item.icon as never} label={item.label}
            accessibilityLabel={panel === item.panel
              ? `${item.label}, open` : item.label}
            variant={panel === item.panel ? 'primary' : 'secondary'}
            surface="glass" size="sm"
            onPress={() => item.action === 'viewer' ? openViewer()
              : setPanel(panel === item.panel ? 'none' : item.panel)} />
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
            {span?.entity
              ? <CharacterSheet entity={span.entity}
                  count={entityCount(span.entity)}
                  entities={entities}
                  firstRef={span.entity.firstAppearance
                    ? displayRef(
                        span.entity.firstAppearance.passageId)
                    : undefined}
                  onRelation={target => spanAt && setSpanAt({
                    span: markForEntity(target),
                    x: spanAt.x, y: spanAt.y})}
                  onFirstAppearance={span.entity.firstAppearance &&
                      indexById.has(
                        span.entity.firstAppearance.passageId)
                    ? () => {
                        const pid = span.entity!
                          .firstAppearance!.passageId;
                        setSpanAt(null); setPanel('none');
                        setMenuPassage(pid);
                        goToPassage(indexById.get(pid)!);
                      } : undefined} />
              : span && <SpanDetail span={span} />}
            {span && (
              <Button label="Look up" variant="secondary" icon="fileText"
                onPress={() => {
                  setLookup(span.entity?.name ?? span.text);
                  setSpanAt(null); setPanel('dictionary');
                }} />)}
            {plugins.has('character-practice') && span && (
              <Button label={practice.includes(span.text) ? 'Remove from practice' : 'Add to practice'}
                variant="secondary" onPress={() => {
                  markDirty('practice');
                  const next = practice.includes(span.text)
                    ? practice.filter(w => w !== span.text)
                    : practice.length >= MAX_USER_MARKS ? practice
                    : [...practice, span.text];
                  setPractice(next); void setJSON(key.practice(book.meta.slug), next);
                }} />)}
          </VStack></ScrollView></Card>
          </View>); })()}
        </Pressable>
      </Modal>

      {/* Declarative picture-book viewer (build 15): full-screen
          Astryx Dialog, host chrome always present — escape to
          the standard frame, progress, prev/next — the book's
          pages/hotspots render inside and can never trap the
          reader. Invalid viewer data never reaches here (guarded
          at install/load; standard frame is the fallback). */}
      {!!book.viewer && (
        <Dialog isOpen={viewerOpen} variant="fullscreen"
          onOpenChange={open => setViewerOpen(open)}>
          <View style={{flex: 1,
            backgroundColor: tokens.color.backgroundBody}}>
            <TopBar title={book.viewer.title ?? book.meta.title}
              subtitle={`${viewerPage + 1} of ${book.viewer.pages.length}`}
              onBack={() => setViewerOpen(false)}
              actions={<IconButton icon="close" label="Exit picture book"
                variant="secondary" size="sm"
                onPress={() => setViewerOpen(false)} />} />
            <ScrollView showsVerticalScrollIndicator={false}
              contentContainerStyle={{padding: 16, paddingBottom: 24,
                alignItems: 'center'}}>
              <View style={{width: '100%',
                maxWidth: Math.min(760, width)}}>
                <VStack gap={3}>
                  {(() => {
                    const page = book.viewer.pages[
                      clampViewerPage(book.viewer, viewerPage)];
                    const img = page.image ??
                      (page.passageId
                        ? passageAt(page.passageId)?.image : undefined);
                    return (<>
                      {!!img && (
                        <View style={{position: 'relative'}}>
                          <AstryxImage src={img} fit="contain"
                            radius="container" ratio={4 / 3}
                            alt={page.text || book.meta.title} />
                          {page.hotspots.map((h, hi) => (
                            <Pressable key={hi}
                              accessibilityLabel={h.label}
                              onPress={() => {
                                const dest = hotspotDestination(
                                  book.viewer!, viewerPage, h,
                                  indexById);
                                viewerGo(dest.page, dest.passageId);
                              }}
                              style={{position: 'absolute',
                                left: `${h.x * 100}%`,
                                top: `${h.y * 100}%`,
                                width: `${h.w * 100}%`,
                                height: `${h.h * 100}%`,
                                minWidth: 44, minHeight: 44,
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                paddingBottom: 4}}>
                              <Badge label={h.label} variant="info" />
                            </Pressable>))}
                        </View>)}
                      {!!page.text &&
                        <Text type="body" maxFontSizeMultiplier={1.3}>
                          {page.text}</Text>}
                      {!img && page.hotspots.map((h, hi) => (
                        <Button key={hi} label={h.label}
                          variant="secondary" onPress={() => {
                            const dest = hotspotDestination(
                              book.viewer!, viewerPage, h, indexById);
                            viewerGo(dest.page, dest.passageId);
                          }} />))}
                    </>);
                  })()}
                  <ProgressBar label="Picture book progress"
                    isLabelHidden
                    value={Math.round((viewerPage + 1) /
                      book.viewer.pages.length * 100)} max={100} />
                  <HStack gap={2}>
                    <Button label="Previous" variant="secondary"
                      icon="chevronLeft"
                      isDisabled={viewerPage <= 0}
                      onPress={() => viewerGo(viewerPage - 1)} />
                    <View style={{flex: 1}} />
                    <Button label="Next" variant="primary"
                      icon="chevronRight"
                      isDisabled={viewerPage >=
                        book.viewer.pages.length - 1}
                      onPress={() => viewerGo(viewerPage + 1)} />
                  </HStack>
                  <Button label="Standard reader" variant="secondary"
                    onPress={() => setViewerOpen(false)} />
                </VStack>
              </View>
            </ScrollView>
          </View>
        </Dialog>)}
      <BottomSheet isOpen={panel !== 'none'} label="Reader panel" height="capped"
        onOpenChange={open => { if (!open) { setPanel('none'); setMenuPassage(null); } }}>
        <ScrollView ref={panelScrollRef} showsVerticalScrollIndicator={false}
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
            <Button label="Highlight phrase" icon="notebookText"
              variant="secondary" onPress={openPhrase} />
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {entities.length > 0 &&
              <Button label={entityPanelTitle} variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('annotations') && (<>
              <AstryxTextInput label="Annotation" isLabelHidden
                placeholder="Annotation…" value={noteDraft}
                onChange={(v: string) =>
                  setNoteDraft(v.slice(0, MAX_NOTE_CHARS))} />
              <Button label="Save annotation" variant="primary" onPress={() => {
                if (!menuPassage || !noteDraft.trim()) return;
                markDirty('notes');
                const next = {...notes,
                  [menuPassage]: noteDraft.trim().slice(0, MAX_NOTE_CHARS)};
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
                {!!demoPassage.zh && pinyinModeOf(effSettings) !== 'off' &&
                  validRubySegments(demoPassage)
                  ? <RubyAnnotation segments={demoPassage.segments!}
                      revealMode={pinyinModeOf(effSettings)}
                      revealed={revealedFor('demo')}
                      onTapWord={ws => toggleRevealedWord('demo', ws)}
                      baseSize={sizes.zh * fontScale}
                      readingSize={sizes.ruby * fontScale}
                      lineSpacing={lineSpacing}
                      baseColor={tokens.color.textPrimary}
                      readingColor={tokens.color.textSecondary}
                      accentColor={tokens.color.accent}
                      highlightColor={tokens.color.backgroundYellow}
                      fontFamily={cjkFont} />
                  : !!demoPassage.zh && <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.zh,
                  lineHeight: sizes.zh * 1.65 * lineSpacing, fontFamily: cjkFont, textAlign,
                  color: tokens.color.textPrimary}}>{demoPassage.zh}</RNText>}
                {!!demoPassage.py && pinyinModeOf(effSettings) === 'all' &&
                  !validRubySegments(demoPassage) &&
                  <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.py,
                    lineHeight: sizes.py * 1.45 * lineSpacing,
                    fontStyle: 'italic',
                    color: tokens.color.textSecondary}}>{demoPassage.py}</RNText>}
                {!!demoPassage.en && settings.showEnglish !== false &&
                  <RNText maxFontSizeMultiplier={1.25} style={{fontSize: sizes.en,
                    lineHeight: sizes.en * 1.6 * lineSpacing, fontFamily: font, textAlign,
                    color: tokens.color.textPrimary}}>{demoPassage.en}</RNText>}
              </View>)}
            {!!noLayerNotice && (
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>{noLayerNotice}</Text>)}
            {!!coverageNotice && (
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>{coverageNotice}</Text>)}
            <Slider label="Chinese size" min={14} max={24} step={1}
              value={textSize} valueDisplay="text"
              valueText={`${textSize} pt`}
              onChange={(v: number) =>
                update('zhTextSize', Math.round(v))} />
            <HStack gap={2} vAlign="center">
              <Button label="A−" variant="secondary" onPress={() => update('zhTextSize', Math.max(14, textSize - 1))} />
              <Button label="A+" variant="secondary" onPress={() => update('zhTextSize', Math.min(24, textSize + 1))} />
            </HStack>
            <SegmentedControl label="Pinyin size" layout="fill"
              value={pinyinAbsolute(settings, textSizePref)
                ? 'Absolute' : 'Ratio'}
              onChange={(v: string) => {
                // Seed the other mode from the current ruby size
                // so switching never jumps.
                updateMany(v === 'Absolute'
                  ? {pinyinTextSize: Math.round(sizes.ruby * 2) / 2,
                     pinyinSizeMode: v}
                  : {pinyinRatio:
                       Math.round(sizes.ruby / sizes.zh * 20) / 20,
                     pinyinSizeMode: v});
              }}>
              <SegmentedControlItem value="Ratio" label="Ratio" />
              <SegmentedControlItem value="Absolute" label="Absolute" />
            </SegmentedControl>
            {pinyinAbsolute(settings, textSizePref)
              ? <Slider label="Pinyin" min={9} max={20} step={0.5}
                  value={sizes.ruby} valueDisplay="text"
                  valueText={`${sizes.ruby} pt`}
                  onChange={(v: number) => updateMany({
                    pinyinTextSize: Math.round(v * 2) / 2,
                    pinyinSizeMode: 'Absolute'})} />
              : <Slider label="Pinyin" min={0.35} max={0.8} step={0.05}
                  value={sizes.ruby / sizes.zh} valueDisplay="text"
                  valueText={`${Math.round(sizes.ruby / sizes.zh * 100)}% · ${sizes.ruby.toFixed(1)} pt`}
                  onChange={(v: number) => updateMany({
                    pinyinRatio: Math.round(v * 20) / 20,
                    pinyinSizeMode: 'Ratio'})} />}
            <Slider label="English size" min={12} max={24} step={0.5}
              value={sizes.en} valueDisplay="text"
              valueText={`${sizes.en} pt`}
              onChange={(v: number) =>
                update('enTextSize', Math.round(v * 2) / 2)} />
            <Slider label="Line spacing" min={0.85} max={1.3} step={0.05}
              value={lineSpacing} valueDisplay="text"
              valueText={`${Math.round(lineSpacing * 100)}%`}
              onChange={(v: number) => update('lineSpacing', Math.round(v * 20) / 20)} />
            <Slider label="Margins" min={12} max={40} step={4}
              value={marginWidth} valueDisplay="text"
              valueText={`${marginWidth} pt`}
              onChange={(v: number) => update('marginWidth', Math.round(v / 4) * 4)} />
            <Selector label="Latin font" variant="secondary"
              options={LATIN_FONTS} value={fonts.latin}
              onChange={(v: string) => update('latinFont', v)} />
            <Selector label="Chinese font" variant="secondary"
              options={CJK_FONTS} value={fonts.cjk}
              onChange={(v: string) => update('cjkFont', v)} />
            <SegmentedControl label="Alignment" layout="fill"
              value={textAlign}
              onChange={(v: string) => update('textAlign', v)}>
              <SegmentedControlItem value="left" label="Left" />
              <SegmentedControlItem value="justify" label="Justified" />
            </SegmentedControl>
            <Slider label="Reader brightness" min={0.3} max={1}
              step={0.05} value={brightness} valueDisplay="text"
              valueText={`${Math.round(brightness * 100)}%`}
              onChange={(v: number) =>
                update('brightness', Math.round(v * 20) / 20)} />
            <Divider />
            {bookSettings.map(s => s.type === 'toggle' ? (
              <Switch key={s.id} label={s.label}
                description={(s.id === 'showPinyin' || s.id === 'pinyinMode') &&
                    coverage.pinyinCount > 0 &&
                    coverage.pinyinCount < coverage.total
                  ? `Covers ${layerRange(coverage.pinyinFirst,
                      coverage.pinyinLast)} of this book`
                  : s.id === 'showEnglish' &&
                    coverage.englishCount > 0 &&
                    coverage.englishCount < coverage.total
                  ? `Covers ${layerRange(coverage.englishFirst,
                      coverage.englishLast)} of this book`
                  : undefined}
                value={settings[s.id] !== undefined
                  ? settings[s.id] !== false : s.default !== false}
                onChange={(v: boolean) => update(s.id, v)} />
            ) : (s.type === 'segmented' || s.type === 'picker') &&
                (s.options ?? []).length > 8 ? (
              <Selector key={s.id} label={s.label} variant="secondary"
                options={(s.options ?? []).map(o =>
                  ({value: o, label: o}))}
                value={String(settings[s.id] ?? s.default ?? '')}
                onChange={(v: string) => update(s.id, v)} />
            ) : s.type === 'segmented' || s.type === 'picker' ? (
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
            <Button label="Agent" variant="secondary" icon="sparkle" onPress={() => setPanel('agent')} />
            {!!book.viewer &&
              <Button label="Picture book" variant="secondary" icon="eye" onPress={openViewer} />}
            {plugins.has('annotations') &&
              <Button label="Annotations" variant="secondary" onPress={() => setPanel('notes')} />}
            {entities.length > 0 &&
              <Button label={entityPanelTitle} variant="secondary" onPress={() => setPanel('entities')} />}
            {plugins.has('character-practice') &&
              <Button label="Practice" variant="secondary" onPress={() => setPanel('practice')} />}
            {chapters.length > 0 && <Divider />}
            {/* Chapter picker: Astryx List/ListItem, jump to the
                chapter's first passage (cumulative declared counts).
                A chapter note labels layer coverage for that chapter
                only (sanguo Ch. 1 pinyin + English). */}
            <View onLayout={e => scrollContentsToCurrent(
              e.nativeEvent.layout.y, e.nativeEvent.layout.height)}>
            {chapters.length > 200 &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing chapters ${Math.max(1, Math.min(currentChapter - 99, chapters.length - 199))}–${Math.min(chapters.length, Math.max(200, currentChapter + 100))} of ${chapters.length} around the current chapter`}
              </Text>}
            <List>
              {chapters.slice(
                Math.max(0, Math.min(currentChapter - 100,
                  chapters.length - 200)),
                Math.max(0, Math.min(currentChapter - 100,
                  chapters.length - 200)) + 200)
                .map((c, j) => { const i = Math.max(0,
                  Math.min(currentChapter - 100,
                    chapters.length - 200)) + j; return (
                <ListItem key={c.id}
                  label={c.title + ((book.meta.newChapterIds ?? [])
                    .includes(c.id) ? ' · New' : '')}
                  description={[`${c.passages} passages`, c.note]
                    .filter(Boolean).join(' · ')}
                  isSelected={i === currentChapter}
                  stateLabel={i === currentChapter ? 'Current chapter' : undefined}
                  onPress={() => {
                    goToPassage(starts[i]);
                    setMenuPassage(merged[starts[i]]?.id ?? null);
                    setPanel('none');
                  }} />
                ); })}
            </List>
            </View>
          </VStack>)}
        {panel === 'search' && (
          <VStack gap={3}><Heading level={3}>Search</Heading>
            <SearchInput label="Search this book" placeholder="Search this book"
              value={search} onChange={(v: string) => setSearch(v.slice(0, MAX_QUERY_CHARS))} hasCancel={false} />
            {!!search.trim() && searchResults.length === 0 && <EmptyState title="No results" isCompact />}
            {searchTotal > 0 && (
              <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
                {searchTotal > searchResults.length
                  ? `Showing ${searchResults.length} of ${searchTotal} results`
                  : `${searchTotal} result${searchTotal === 1 ? '' : 's'}`}
              </Text>)}
            {searchResults.map(p => (
              <Pressable key={p.id} accessibilityLabel={displayRef(p.id)} onPress={() => {
                goToPassage(indexById.get(p.id) ?? 0);
                setMenuPassage(p.id); setPanel('none');
              }}>
                <Card padding={3}><VStack gap={1}>
                  <Badge label={displayRef(p.id)} variant="neutral" />
                  <Text type="body" maxLines={6}>{p.zh ?? p.en ?? ''}</Text>
                  {!!p.zh && !!p.en && <Text type="body" color="secondary" maxLines={6}>{p.en}</Text>}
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
            {bookmarks.length > 100 &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing 100 of ${bookmarks.length} bookmarks`}
              </Text>}
            {bookmarks.length === 0
              ? <EmptyState title="No bookmarks" isCompact />
              : bookmarks.slice(0, 100).map(ref => (
                <Card key={ref} padding={3}><VStack gap={2}>
                  <Badge label={displayRef(ref)} variant="neutral" />
                  <Text type="body" maxLines={6}>{passageAt(ref)?.zh ??
                    passageAt(ref)?.en ?? ''}</Text>
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(indexById.get(ref) ?? 0);
                      setMenuPassage(ref); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Remove" variant="destructive" icon="trash"
                      onPress={() => toggleBookmark(ref)} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'phrase' && (
          <VStack gap={3}>
            <HStack gap={2} vAlign="center">
              <Heading level={3}>Highlight phrase</Heading>
              {!!menuPassage && <Badge label={displayRef(menuPassage)}
                variant="neutral" />}
            </HStack>
            {!!phrasePassage?.zh && !!phrasePassage?.en && (
              <SegmentedControl label="Language" layout="fill"
                value={phraseField}
                onChange={(v: string) => {
                  setPhraseField(v as 'zh' | 'en');
                  setPhraseFirst(null); setPhraseLast(null);
                }}>
                <SegmentedControlItem value="zh" label="中文" />
                <SegmentedControlItem value="en" label="English" />
              </SegmentedControl>)}
            {/* Word/character picker: Astryx ToggleButtons, first tap
                = phrase start, second = end. RN core exposes no
                selection-range callback, so there is no drag-select
                to offer honestly. */}
            {phraseTooLong && (
              <EmptyState isCompact
                title="Passage too long for phrase picking"
                description={`Over ${MAX_SELECT_TOKENS} words/characters — passage highlight still works.`} />)}
            <View style={styles.phraseTokens}>
              {phraseTokens.map((t, i) => t.selectable ? (
                <ToggleButton key={i} label={t.text} size="sm"
                  accessibilityLabel={t.text}
                  isPressed={phraseFirst !== null &&
                    i >= Math.min(phraseFirst, phraseLast ?? phraseFirst) &&
                    i <= Math.max(phraseFirst, phraseLast ?? phraseFirst)}
                  onPressedChange={() => tapPhraseToken(i)} />
              ) : null)}
            </View>
            {phraseFirst !== null && (
              <Card padding={3}>
                <Text type="body">{phraseText.slice(
                  phraseTokens[Math.min(phraseFirst, phraseLast ?? phraseFirst)].start,
                  phraseTokens[Math.max(phraseFirst, phraseLast ?? phraseFirst)].end)}</Text>
              </Card>)}
            <HStack gap={2}>
              <Button label="Save phrase highlight" variant="primary"
                icon="notebookText" isDisabled={phraseFirst === null}
                onPress={savePhrase} />
              <Button label="Cancel" variant="secondary"
                onPress={() => setPanel('menu')} />
            </HStack>
          </VStack>)}
        {panel === 'highlights' && (
          <VStack gap={3}><Heading level={3}>Highlights</Heading>
            <Text type="supporting" color="secondary" maxFontSizeMultiplier={1.3}>
              {`${highlights.length + rangeHighlights.length} highlights · ${Object.keys(notes).length} annotations · ${bookmarks.length} bookmarks`}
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
            {(highlights.length > 100 || rangeHighlights.length > 100) &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing ${Math.min(100, highlights.length)} of ${highlights.length} passage highlights, ${Math.min(100, rangeHighlights.length)} of ${rangeHighlights.length} phrase highlights`}
              </Text>}
            {highlights.length === 0 && rangeHighlights.length === 0
              ? <EmptyState title="No highlights" isCompact />
              : [...highlights]
                  .sort((a, b) =>
                    ((indexById.get(a) ?? -1) + 1 || Number.MAX_SAFE_INTEGER) -
                    ((indexById.get(b) ?? -1) + 1 || Number.MAX_SAFE_INTEGER))
                  .slice(0, 100)
                  .map(ref => (
                <Card key={ref} padding={3}><VStack gap={2}>
                  <Badge label={displayRef(ref)} variant="neutral" />
                  <Text type="body" maxLines={6}>{passageAt(ref)?.zh ??
                    passageAt(ref)?.en ?? ''}</Text>
                  {!!passageAt(ref)?.zh &&
                    !!passageAt(ref)?.en &&
                    <Text type="body" color="secondary" maxLines={6}>
                      {passageAt(ref)?.en ?? ''}</Text>}
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(indexById.get(ref) ?? 0);
                      setMenuPassage(ref); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Remove" variant="destructive" icon="trash"
                      onPress={() => toggleHighlight(ref)} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'highlights' && rangeHighlights.length > 0 && (
          <VStack gap={3}>
            {[...rangeHighlights]
              .sort((a, b) =>
                ((indexById.get(a.ref) ?? -1) + 1 || Number.MAX_SAFE_INTEGER) -
                ((indexById.get(b.ref) ?? -1) + 1 || Number.MAX_SAFE_INTEGER) ||
                a.start - b.start)
              .slice(0, 100)
              .map(h => (
                <Card key={h.id} padding={3}><VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Badge label={displayRef(h.ref)} variant="neutral" />
                    <Badge label="phrase" variant="info" />
                  </HStack>
                  <Text type="body" maxLines={6}>{h.text}</Text>
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(indexById.get(h.ref) ?? 0);
                      setMenuPassage(h.ref); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Remove" variant="destructive" icon="trash"
                      onPress={() => saveRangeHighlights(
                        rangeHighlights.filter(x => x.id !== h.id))} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'dictionary' && (
          <VStack gap={3}><Heading level={3}>Dictionary</Heading>
            <SearchInput label="Look up a word" placeholder="Look up a word"
              value={lookup} onChange={(v: string) => setLookup(v.slice(0, MAX_QUERY_CHARS))} hasCancel={false} />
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
                {e.entity
                  ? <CharacterSheet entity={e.entity}
                      count={entityCount(e.entity)}
                      entities={entities}
                      firstRef={e.entity.firstAppearance
                        ? displayRef(
                            e.entity.firstAppearance.passageId)
                        : undefined}
                      onRelation={target =>
                        setLookup(target.name)}
                      onFirstAppearance={
                        e.entity.firstAppearance &&
                          indexById.has(
                            e.entity.firstAppearance.passageId)
                          ? () => {
                              const pid = e.entity!
                                .firstAppearance!.passageId;
                              setPanel('none');
                              setMenuPassage(pid);
                              goToPassage(indexById.get(pid)!);
                            } : undefined} />
                  : <SpanDetail span={{passageId: '', kind: e.kind,
                      text: e.text, detail: e.detail}} />}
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
        {panel === 'agent' && (
          <VStack gap={3}><Heading level={3}>Agent</Heading>
            <Button label="Export book packet" icon="share"
              variant="secondary" onPress={exportPacket} />
            <Button label="Export translation request" icon="sparkle"
              variant="secondary"
              onPress={exportTranslationRequest} />
            <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>
              {`Progress ${formatPercent(percent)} · pinyin ` +
                `${layerCoverageCounts(merged).pinyin}/${merged.length} · ` +
                `English ${layerCoverageCounts(merged).english}/${merged.length} passages`}
            </Text>
            <AstryxTextInput label="Agent view JSON" isLabelHidden
              placeholder="Paste agent view JSON" value={agentInput}
              onChange={(v: string) => {
                setAgentOverCap(v.length > MAX_AGENT_VIEW_CHARS);
                setAgentInput(v.slice(0, MAX_AGENT_VIEW_CHARS));
                if (v.length > MAX_AGENT_VIEW_CHARS)
                  setAgentNotice(
                    `Agent view: too large (${v.length} ` +
                    `characters, cap ${MAX_AGENT_VIEW_CHARS})`);
              }} />
            <Button label="Install agent view" icon="sparkle"
              variant="primary" isDisabled={!agentInput.trim()}
              onPress={installAgent} />
            <AstryxTextInput type="url" label="Augmentation package URL"
              isLabelHidden placeholder="Augmentation package URL"
              value={agentUrl} onChange={setAgentUrl} />
            <Button label="Fetch augmentation" icon="download"
              variant="secondary" isDisabled={!agentUrl.trim()}
              onPress={() => void fetchAgentUrl()} />
            <FileInput label="Augmentation package file" isLabelHidden
              placeholder="Choose .threadbound package"
              maxSize={MAX_PDF_BYTES}
              accept=".threadbound,.tbview,.zip,.json,application/json,application/zip"
              value={agentFiles}
              onChange={files => void pickAgentFile(files)}
              onPickFailure={f => setAgentNotice(
                `File picker unavailable: ${f.reason}`)} />
            {!!pendingAgentPkg && (
              <Card padding={3}><VStack gap={2}>
                <Text type="body" weight="semibold">
                  {`Attach ${pendingAgentPkg.titles.join(', ')}?`}
                </Text>
                {pendingAgentPkg.warnings.map(w => (
                  <Text key={w} type="supporting" color="secondary"
                    maxFontSizeMultiplier={1.3}>{w}</Text>))}
                <HStack gap={2}>
                  <Button label="Cancel" variant="secondary"
                    onPress={() => setPendingAgentPkg(null)} />
                  <View style={{flex: 1}} />
                  <Button label="Attach" icon="sparkle"
                    variant="primary"
                    onPress={() => installAugmentationText(
                      pendingAgentPkg.text)} />
                </HStack>
              </VStack></Card>)}
            {!!agentNotice && <Text type="supporting" color="secondary"
              maxFontSizeMultiplier={1.3}>{agentNotice}</Text>}
            {Object.values(agentStore.views).length === 0
              ? <EmptyState title="No agent views installed" isCompact />
              : Object.values(agentStore.views).slice(0, 32).map(entry => (
                <Card key={entry.current.view.id} padding={3}>
                  <VStack gap={2}>
                    <HStack gap={2} vAlign="center">
                      <View style={{flex: 1, minWidth: 0}}>
                        <Text type="body" weight="semibold" maxLines={2}>
                          {entry.current.view.title}</Text>
                      </View>
                      <Badge label={`v${entry.current.version}`}
                        variant="info" />
                    </HStack>
                    <Switch label="Enabled"
                      value={entry.current.enabled}
                      onChange={(v: boolean) => persistAgentStore(
                        s => setAgentViewEnabled(s,
                          entry.current.view.id, v, Date.now()))} />
                    <Button label="Share package" icon="share"
                      variant="secondary"
                      onPress={() => void share.share({
                        title: `${entry.current.view.title} — ` +
                          'augmentation package',
                        message: serializeAugmentationPackage(
                          book, entry.current.view,
                          entry.current.version)})} />
                    {!!entry.previous &&
                      <Button
                        label={`Roll back to v${entry.previous.version}`}
                        variant="secondary"
                        onPress={() => persistAgentStore(
                          s => rollbackAgentView(s,
                            entry.current.view.id, Date.now()))} />}
                  </VStack>
                </Card>))}
            {agentStore.log.length > 0 && (<>
              <Heading level={4}>Install log</Heading>
              {agentStore.log.slice(0, 20).map((e, i) => (
                <Text key={`${e.at}-${i}`} type="supporting"
                  color="secondary" maxFontSizeMultiplier={1.3}>
                  {`${new Date(e.at).toLocaleString()} · ${e.action} · ${e.title} v${e.version}`}
                </Text>))}
              {agentStore.log.length > 20 &&
                <Text type="supporting" color="secondary"
                  maxFontSizeMultiplier={1.3}>
                  {`Showing 20 of ${agentStore.log.length} log entries`}
                </Text>}
            </>)}
          </VStack>)}
        {panel === 'stats' && (
          <VStack gap={4}><Heading level={3}>Reading stats</Heading>
            <ProgressBar label="Reading progress" isLabelHidden
              value={percent} max={100} />
            <MetadataList>
              <MetadataListItem label="Progress">
                {`${formatPercent(percent)} of book · ${formatPercent(chapterProgressPercent(currentIndex, starts, merged.length))} of chapter · ${displayRef(currentRef)} of ${merged.length} passages`}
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
              {starts.length > 0 &&
                <MetadataListItem label="Chapters completed">
                  {`${chaptersCompleted(currentIndex, starts, merged.length)} of ${starts.length}`}
                </MetadataListItem>}
              {stats.lastReadAt > 0 &&
                <MetadataListItem label="Last read">
                  {new Date(stats.lastReadAt).toLocaleString()}
                </MetadataListItem>}
              <MetadataListItem label="Furthest">
                {`${formatPercent(progressPercent(Math.min(stats.furthestIndex, merged.length - 1), merged.length))} · ${displayRef(merged[Math.min(stats.furthestIndex, merged.length - 1)]?.id ?? currentRef)}`}
              </MetadataListItem>
              <MetadataListItem label="Layers">
                {`Pinyin ${layerCoverageCounts(merged).pinyin}/${merged.length} · English ${layerCoverageCounts(merged).english}/${merged.length} passages`}
              </MetadataListItem>
              <MetadataListItem label="Layout">
                {`${Math.round(width)}×${Math.round(height)}dp · ` +
                  `insets t${Math.round(insets.top)} r${Math.round(insets.right)} ` +
                  `b${Math.round(insets.bottom)} l${Math.round(insets.left)} · ` +
                  `header ${Math.round(headerHeight)} · ` +
                  `column ${Math.round(layout.columnWidth)}×` +
                  `${Math.round(layout.availableHeight)} · ` +
                  `text ${pageTextSize}pt · fontScale ` +
                  `${(window.fontScale || 1).toFixed(2)}`}
              </MetadataListItem>
            </MetadataList>
            <Divider />
            <Heading level={4}>Daily goal</Heading>
            {(() => { const g = goalProgress(daily, new Date()); return (<>
              <ProgressBar label="Daily goal progress" isLabelHidden
                value={Math.round(g.fraction * 100)} max={100} />
              <MetadataList>
                <MetadataListItem label="Today (all books)">
                  {`${formatSeconds(g.todaySeconds)} of ${daily.goalMinutes} min${g.met ? ' · goal met' : ''}`}
                </MetadataListItem>
                <MetadataListItem label="Streak">
                  {`${g.streak} day${g.streak === 1 ? '' : 's'}`}
                </MetadataListItem>
              </MetadataList>
            </>); })()}
            <Heading level={4}>History — this book, last 7 days</Heading>
            <MetadataList>
              {recentReadingDays(stats.days, Date.now(), 7)
                .map(d => (
                  <MetadataListItem key={d.date} label={d.date}>
                    {d.seconds > 0 ? formatSeconds(d.seconds) : '—'}
                  </MetadataListItem>))}
            </MetadataList>
            <Slider label="Goal" min={5} max={120} step={5}
              value={daily.goalMinutes} valueDisplay="text"
              valueText={`${daily.goalMinutes} min/day`}
              onChange={(v: number) => {
                const goalMinutes = Math.round(v / 5) * 5;
                setDaily(d => ({...d, goalMinutes}));
                void updateDailyReading(d =>
                  ({...d, goalMinutes, goalChosen: true}))
                  .then(setDaily).catch(() => {});
              }} />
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
                {vocabSpans.length > 50 &&
                  <Text type="supporting" color="secondary"
                    maxFontSizeMultiplier={1.3}>
                    {`Showing 50 of ${vocabSpans.length} entries`}
                  </Text>}
                {vocabSpans.slice(0, 50).map(sp => (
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
                  {strokePaths.get(practice[drill % practice.length][0])
                    ? <StrokeOrder
                        char={practice[drill % practice.length][0]}
                        paths={strokePaths.get(
                          practice[drill % practice.length][0])!} />
                    : <Text type="supporting" color="secondary">
                        No stroke-order data in this book for this character yet.
                      </Text>}
                  <TracePad char={practice[drill % practice.length][0]} />
                  <HStack gap={2}>
                    <Button label="Again" variant="secondary" onPress={() => setRevealed(false)} />
                    <Button label="Got it" variant="primary" onPress={() => {
                      setDrill(d => d + 1); setRevealed(false); }} />
                  </HStack>
                </VStack></Card>
                <Heading level={3}>Dictionary</Heading>
                {practice.length > 50 &&
                  <Text type="supporting" color="secondary"
                    maxFontSizeMultiplier={1.3}>
                    {`Showing 50 of ${practice.length} entries`}
                  </Text>}
                {practice.slice(0, 50).map(w => (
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
            {Object.keys(notes).length > 100 &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing 100 of ${Object.keys(notes).length} annotations`}
              </Text>}
            {Object.keys(notes).length === 0
              ? <EmptyState title="No annotations" isCompact />
              : Object.entries(notes).sort().slice(0, 100)
                  .map(([pid, n]) => (
                <Card key={pid} padding={3}><VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Citation source={{title: 'Annotation'}} number={noteNumbers[pid]} variant="number" />
                    <Badge label={displayRef(pid)} variant="neutral" />
                  </HStack>
                  <RNText numberOfLines={6} style={{fontFamily: 'Georgia', fontSize: 15, lineHeight: 22,
                    color: tokens.color.textSecondary}}>
                    {passageAt(pid)?.zh ?? passageAt(pid)?.en ?? ''}</RNText>
                  <Text type="body" maxLines={6}>{n}</Text>
                  <HStack gap={2}>
                    <Button label="Go" variant="secondary" onPress={() => {
                      goToPassage(indexById.get(pid) ?? 0);
                      setMenuPassage(pid); setPanel('none'); }} />
                    <View style={{flex: 1}} />
                    <Button label="Delete" variant="destructive" icon="trash" onPress={() => {
                      markDirty('notes');
                      const next = {...notes}; delete next[pid];
                      setNotes(next); void setJSON(key.notes(book.meta.slug), next);
                    }} />
                  </HStack>
                </VStack></Card>))}
          </VStack>)}
        {panel === 'entities' && (
          <VStack gap={3}><Heading level={3}>{entityPanelTitle}</Heading>
            {entities.length > 100 &&
              <Text type="supporting" color="secondary"
                maxFontSizeMultiplier={1.3}>
                {`Showing 100 of ${entities.length} entities`}
              </Text>}
            {(() => {
              // Group by faction when the index declares them
              // (Shu/Wei/Wu…), declaration order within a group;
              // plain indexes (Alice) stay one ungrouped list.
              const shown = entities.slice(0, 100)
                .map((ent, i) => ({ent, i}));
              const groups: {label?: string;
                rows: typeof shown}[] = [];
              if (shown.some(({ent}) => ent.faction)) {
                for (const row of shown) {
                  const label = row.ent.faction ?? 'Other';
                  const g = groups.find(x => x.label === label);
                  if (g) g.rows.push(row);
                  else groups.push({label, rows: [row]});
                }
              } else groups.push({rows: shown});
              return groups.map(group => (
                <VStack key={group.label ?? 'all'} gap={3}>
                  {!!group.label &&
                    <Heading level={4}>{group.label}</Heading>}
                  {group.rows.map(({ent, i}) => {
                    const count = entityCounts[i] ?? 0;
                    return (
                      <Pressable key={`${ent.name}-${i}`}
                        accessibilityLabel={ent.englishName
                          ? `${ent.name} ${ent.englishName}`
                          : ent.name}
                        onPress={e => openSpan(
                          markForEntity(ent), e)}>
                        <Card padding={3}><VStack gap={1}>
                          <HStack gap={2} vAlign="center" wrap="wrap">
                            <Text type="body" weight="semibold">
                              {ent.englishName &&
                                ent.englishName !== ent.name
                                ? `${ent.name} · ${ent.englishName}`
                                : ent.name}
                            </Text>
                            {!!ent.faction &&
                              <Badge label={ent.faction}
                                variant={factionVariant(ent.faction)} />}
                            <Badge label={ent.kind} variant="success" />
                            <Text type="supporting" color="secondary">
                              {`${count} passage${count === 1 ? '' : 's'}`}
                            </Text>
                          </HStack>
                          {!!ent.courtesyName &&
                            <Text type="supporting" color="secondary">
                              {`字 ${ent.courtesyName}`}
                            </Text>}
                          <Text type="body" color="secondary" maxLines={3}>
                            {ent.detail}
                          </Text>
                        </VStack></Card>
                      </Pressable>);
                  })}
                </VStack>));
            })()}
          </VStack>)}
        </View>
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

/** A deep-link install awaiting the reader's consent (sheet
 * shows host/slug/version + overwrite/downgrade relation). */
interface PendingDeepLink {
  target: string; openAfter: boolean; host: string;
  slug: string; title: string; version: number;
  contentHash?: string;
  /** Downloaded package, when consent follows the download
   * (EPUB target, loopback overwrite, re-prompt); absent when
   * consent precedes it (folder package identified by meta). */
  pkg?: BookPackage;
  existingVersion?: number;
  existingGeneration?: string;
}

interface PendingAugmentPrompt {
  text: string; sourceLabel: string; targetSlug: string;
  targetTitle?: string; titles: string[];
  /** Edition drift, validated against the installed copy
   * BEFORE consent (validator NO-GO build 20) and shown in
   * the sheet — never first revealed after attaching. */
  warnings: string[];
  /** Library state consent was given against: if the book
   * is imported/removed/replaced while the sheet is up,
   * confirm re-prompts instead of attaching under consent
   * that described a different outcome. */
  bookPresent: boolean;
  existingVersion?: number;
  existingGeneration?: string;
}
function Shell({onTheme}: {onTheme: (slug: string) => void}) {
  const {tokens} = useAstryx();
  const shellDims = useWindowDimensions();
  const [installed, setInstalled] = useState<BookPackage[]>([]);
  const [openSlug, setOpenSlug] = useState<string | null>(null);
  // Slug-scoped: a reset landing for book A must not
  // truncate book B furthest (validator NO-GO round 7).
  const [lastProgressReset, setLastProgressReset] =
    useState<{slug: string; epoch: number}>(
      {slug: '', epoch: 0});
  const [pendingResets, setPendingResets] =
    useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState('');
  const books = installed;
  // Serialized library mutations (NO-GO round 6): install/remove/
  // update-apply/load all run through one FIFO queue against the
  // current list (installedRef), with the AsyncStorage write
  // inside the queue — concurrent installs no longer overwrite
  // each other from stale closures, writes cannot land out of
  // order, and a slow update probe merges by slug+base-version
  // (applyPackageUpdates) instead of replacing the whole list,
  // so it cannot resurrect a removed book or drop a fresh one.
  const installedRef = useRef<BookPackage[]>([]);
  // Deep links queue until the stored library has loaded, so
  // their overwrite check runs against the real library.
  const libraryLoadedRef = useRef(false);
  const queuedLinksRef = useRef<string[]>([]);
  const deepLinkDrainRef = useRef<
    ((url: string) => void) | null>(null);
  const mutationQueue = useRef(createSerialQueue());
  const mutateLibrary = useCallback((
    fn: (list: BookPackage[]) => BookPackage[],
    after?: () => Promise<void>,
    before?: () => Promise<void>,
  ): Promise<BookPackage[]> => mutationQueue.current.enqueue(async () => {
    const next = fn(installedRef.current);
    if (before) await before();
    if (next !== installedRef.current) {
      // Aggregate caps + save-then-commit (NO-GO round 7): state
      // commits only after storage succeeds, so a failed save
      // never desyncs the library from disk (install reporting
      // failure while the book sat in the library, removed books
      // resurrecting on restart).
      const capError = libraryWithinCaps(next);
      if (capError) throw new Error(capError);
      await saveInstalled(next);
      installedRef.current = next;
      setInstalled(next);
    }
    // Side effects that must not race other library
    // mutations (bundle-as-update user-data migration).
    if (after) await after();
    return installedRef.current;
  }), []);
  const refresh = useCallback(async (list: BookPackage[]) => {
    // Probes run outside the queue (network, bounded-concurrent,
    // meta-only); only the merge is serialized.
    const probed = await mapWithConcurrency(list, 4, checkUpdate);
    const updates = probed.filter(
      (u): u is PackageUpdate => u !== null);
    if (!updates.length) return;
    let applied = 0;
    let appliedSlugs: string[] = [];
    try {
      await mutateLibrary(current => {
        const merged = applyPackageUpdates(current, updates);
        applied = merged.applied;
        appliedSlugs = merged.appliedSlugs;
        return merged.list;
      });
    } catch (e) {
      // Downloaded but not landed (caps/save): remember the
      // attempt so the same promise is not re-downloaded on
      // every launch; manual Update remains the retry.
      for (const u of updates)
        if (u.attempt) void recordUpdateAttempt(u.attempt);
      setNotice(`Update failed: ${e instanceof Error ? e.message : e}`);
      return;
    }
    for (const u of updates)
      if (u.attempt && !appliedSlugs.includes(u.pkg.meta.slug))
        void recordUpdateAttempt(u.attempt);
    if (applied) setNotice('Books updated from their sources.');
  }, [mutateLibrary]);
  useEffect(() => {
    void loadInstalled().then(async list => {
      // Merge under anything installed before the load resolved.
      const current = await mutateLibrary(installedNow =>
        installedNow.length
          ? [...list.filter(b => !installedNow.some(
              x => x.meta.slug === b.meta.slug)), ...installedNow]
          : list);
      libraryLoadedRef.current = true;
      const queued = queuedLinksRef.current.splice(0);
      for (const url of queued) deepLinkDrainRef.current?.(url);
      void refresh(current);
      void scanDocumentsRef.current();
    }).catch(e => {
      // Library state unknown: queued deep-link installs are
      // refused rather than risk a blind overwrite.
      libraryLoadedRef.current = true;
      queuedLinksRef.current.splice(0);
      setNotice(
        `Library load failed: ${e instanceof Error ? e.message : e}`);
    });
  }, [mutateLibrary, refresh]);
  // Install dedupe/tombstones/notice generation (NO-GO round 7):
  // double-tap or repeated QR callbacks duplicated downloads;
  // removing a book mid-reinstall resurrected it on completion;
  // a slower older install overwrote a newer notice.
  const installsInFlight = useRef<Map<string,
    Promise<BookPackage | undefined>>>(new Map());
  const removedAt = useRef<Map<string, number>>(new Map());
  const noticeGen = useRef(0);
  const installPackage = async (
    pkg: BookPackage, startedAt = Date.now(),
  ) => {
    const gen = ++noticeGen.current;
    try {
      if ((removedAt.current.get(pkg.meta.slug) ?? 0) > startedAt) {
        if (noticeGen.current === gen)
          setNotice(`Install cancelled: ${pkg.meta.title} was removed.`);
        return false;
      }
      // Bundle-as-update (2027-01-01): stable-identity
      // bundles union chapters into the one book and collapse
      // legacy per-day duplicates, migrating their progress/
      // settings/marks inside the mutation queue. Plain books
      // keep upsert-by-slug (mergeBundleUpdate passes through).
      let merge: BundleMergeResult | null = null;
      await mutateLibrary(list => {
        merge = mergeBundleUpdate(list, pkg);
        const stamped = {...merge.pkg,
          installGeneration: newInstallGeneration()};
        return merge.list.map(b =>
          b.meta.slug === pkg.meta.slug ? stamped : b);
      }, async () => {
        if (merge && merge.migrations.length)
          await deleteLegacyBookUserData(merge.migrations,
            pkg.meta.slug);
      }, async () => {
        // Copy user data BEFORE the library save lands the
        // collapse; legacy keys delete only after (above), so
        // a failure anywhere leaves the migration retryable.
        if (merge && merge.migrations.length)
          await migrateBookUserData(merge.migrations,
            pkg.meta.slug, merge.pkg.passages.map(x => x.id),
            {deleteLegacy: false});
      });
      let message = `Installed ${pkg.meta.title}.`;
      if (merge) {
        const m: BundleMergeResult = merge;
        message = (m.duplicate
          ? `${pkg.meta.title} is already up to date — ` +
            'duplicate ignored.'
          : m.addedChapters.length
            ? `Updated ${pkg.meta.title} — new chapter: ` +
              m.addedChapters.map(c => c.title).join(', ') +
              (m.collapsedSlugs.length
                ? ` (${m.collapsedSlugs.length} duplicate ` +
                  'copy collapsed, progress kept)' : '') + '.'
            : m.collapsedSlugs.length
              ? `Updated ${pkg.meta.title} — ` +
                `${m.collapsedSlugs.length} duplicate ` +
                'copy collapsed into one book, progress kept.'
              : `Installed ${pkg.meta.title}` +
                (pkg.meta.series
                  ? ` — in the ${pkg.meta.series.title} stack` +
                    (pkg.meta.series.volume
                      ? ` (Vol. ${pkg.meta.series.volume})` : '')
                  : '') + '.');
      }
      if (noticeGen.current === gen) setNotice(message);
      return message;
    } catch (e) {
      if (noticeGen.current === gen)
        setNotice(`Install failed: ${e instanceof Error ? e.message : e}`);
      throw e;
    }
  };
  // Manual Update (build 17): unconditional re-download from
  // the book's source, merged under the same generation guard
  // as probed updates. Repairs a stale same-version package
  // (build-16 ruby) without remove+reinstall; user data is
  // slug+passageId-keyed and untouched.
  const updateBook = async (book: BookPackage) => {
    const update = await forceUpdatePackage(book);
    let applied = 0;
    await mutateLibrary(current => {
      const merged = applyPackageUpdates(current, [update]);
      applied = merged.applied;
      return merged.list;
    });
    if (!applied)
      throw new Error('book changed while updating — try again');
    setNotice(`Updated ${book.meta.title} from its source.`);
  };
  const removeBook = (slug: string) => {
    removedAt.current.set(slug, Date.now());
    void mutateLibrary(list => removePackage(list, slug))
      .catch(e => setNotice(
        `Remove failed: ${e instanceof Error ? e.message : e}`));
  };
  // Fetch dedupe shared by install + deep-link preflight.
  // A deep-link fetch carries its redirect final-URL policy
  // in the dedupe key: it must never share an unchecked
  // manual/catalog fetch of the same URL (or vice versa).
  const fetchesInFlight = useRef<Map<string,
    Promise<BookPackage>>>(new Map());
  const fetchOnce = (url: string,
      kind?: CatalogEntry['kind'],
      finalUrlCheck?: (finalUrl: string) => string | null,
  ): Promise<BookPackage> => {
    const k = `${kind ?? ''}|${url}|` +
      (finalUrlCheck ? 'deeplink-policy' : '');
    const existing = fetchesInFlight.current.get(k);
    if (existing) return existing;
    const run = fetchPackage(url,
      kind === 'epub' ? 'epub' : kind === 'pdf' ? 'pdf'
        : kind === 'package' ? 'package' : undefined,
      {finalUrlCheck})
      .finally(() => fetchesInFlight.current.delete(k));
    fetchesInFlight.current.set(k, run);
    return run;
  };
  const install = (url: string, kind?: CatalogEntry['kind']) => {
    const k = `${kind ?? ''}|${url}`;
    const existing = installsInFlight.current.get(k);
    if (existing) return existing;
    const startedAt = Date.now();
    const gen = ++noticeGen.current;
    const run = (async (): Promise<BookPackage | undefined> => {
      try {
        const pkg = await fetchOnce(url, kind);
        await installPackage(pkg, startedAt);
        return pkg;
      } catch (e) {
        if (noticeGen.current === gen)
          setNotice(
            `Install failed: ${e instanceof Error ? e.message : e}`);
      } finally { installsInFlight.current.delete(k); }
    })();
    installsInFlight.current.set(k, run);
    return run;
  };
  // Deep links (build 17, NO-GO round): books://install?url=…
  // never installs or overwrites silently — any app or page can
  // open the link. A confirmation sheet names the host, slug,
  // and version, and whether it replaces/downgrades an installed
  // copy; only the reader's tap installs. Folder packages are
  // identified from meta.json first, so consent precedes the
  // full download, and the downloaded package must match the
  // consented slug/version/hash. EPUB targets carry slug/version
  // inside the file, so they download+parse (capped/guarded)
  // first and consent precedes the install. The one exemption
  // is loopback with no same-slug book installed — the CI
  // simulator seed / a local dev server; a loopback overwrite
  // or downgrade still gets the sheet. Redirects are checked
  // at the download layer (re-validation NO-GO): the loopback
  // exemption requires every file to land on loopback, and a
  // consented install must land on the host the sheet named —
  // a redirect elsewhere is refused by name, never installed
  // under the original consent/exemption. books://open/<slug>
  // opens an installed book. Links arriving before the stored
  // library loads queue behind it, so the overwrite check sees
  // the real library.
  const [pendingLink, setPendingLinkState] =
    useState<PendingDeepLink | null>(null);
  const pendingLinkRef = useRef<PendingDeepLink | null>(null);
  const setPendingLink = (p: PendingDeepLink | null) => {
    pendingLinkRef.current = p;
    setPendingLinkState(p);
  };
  const [linkBusy, setLinkBusyState] = useState(false);
  const linkBusyRef = useRef(false);
  const setLinkBusy = (busy: boolean) => {
    linkBusyRef.current = busy;
    setLinkBusyState(busy);
  };
  const linkInFlight = useRef(false);
  // Augmentation consent/fetch prompt open or busy (build 20
  // validator NO-GO): install and augmentation prompts are
  // mutually exclusive — a second share/link must not replace
  // or stack over a consent sheet the reader is reading.
  const augmentPromptRef = useRef(false);
  // Files share-in in flight (build-20 residual NO-GO): a
  // shared book installs + opens with no sheet of its own, so
  // it must neither run under an open consent prompt (changing
  // the library/open book the sheet describes) nor let a
  // prompt/link/second share-in start while it is fetching,
  // installing, and opening. Same refusal as the prompts:
  // finish the current one first, then share again.
  const shareInBusyRef = useRef(false);
  const existingFor = (slug: string) =>
    installedRef.current.find(b => b.meta.slug === slug);
  const pendLink = (
    target: string, openAfter: boolean, host: string,
    slug: string, title: string, version: number,
    contentHash: string | undefined,
    pkg: BookPackage | undefined,
  ) => {
    const existing = existingFor(slug);
    setPendingLink({target, openAfter, host, slug, title,
      version, contentHash, pkg,
      existingVersion: existing
        ? existing.meta.version ?? 1 : undefined,
      existingGeneration: existing?.installGeneration});
  };
  const handleDeepLink = async (
    target: string, openAfter: boolean,
  ) => {
    if (pendingLinkRef.current || linkInFlight.current ||
        linkBusyRef.current || augmentPromptRef.current ||
        shareInBusyRef.current) {
      setNotice('Finish the current prompt first.');
      return;
    }
    let host = '';
    try {
      const u = new URL(target);
      if (u.protocol !== 'http:' && u.protocol !== 'https:')
        throw new Error('scheme');
      host = u.host;
    } catch {
      setNotice('Deep link target is not an http(s) URL.');
      return;
    }
    linkInFlight.current = true;
    try {
      const finalUrlCheck = deepLinkFinalUrlCheck(target);
      if (isLoopbackUrl(target)) {
        const pkg = await fetchOnce(target, undefined,
          finalUrlCheck);
        const existing = existingFor(pkg.meta.slug);
        if (!deepLinkNeedsConsent(target, existing)) {
          if (await installPackage(pkg) && openAfter)
            setOpenSlug(pkg.meta.slug);
          return;
        }
        // Overwrite/downgrade sheet names the host the
        // package actually landed on (a redirect within
        // loopback), not just the link's host.
        let finalHost = host;
        try {
          if (pkg.finalUrl) finalHost = new URL(pkg.finalUrl).host;
        } catch { /* policy already refused unparseable finals */ }
        pendLink(target, openAfter, finalHost, pkg.meta.slug,
          pkg.meta.title, pkg.meta.version ?? 1,
          pkg.meta.contentHash, pkg);
      } else if (isPackageUrl(target)) {
        const meta = await fetchPackageMeta(target,
          {finalUrlCheck});
        pendLink(target, openAfter, host, meta.slug, meta.title,
          meta.version ?? 1, meta.contentHash, undefined);
      } else {
        const pkg = await fetchOnce(target, undefined,
          finalUrlCheck);
        pendLink(target, openAfter, host, pkg.meta.slug,
          pkg.meta.title, pkg.meta.version ?? 1,
          pkg.meta.contentHash, pkg);
      }
    } catch (e) {
      setNotice(
        `Install failed: ${e instanceof Error ? e.message : e}`);
    } finally { linkInFlight.current = false; }
  };
  const confirmDeepLink = async () => {
    const p = pendingLinkRef.current;
    if (!p || linkBusy) return;
    setLinkBusy(true);
    try {
      let pkg = p.pkg;
      if (!pkg) {
        // Consented download: every file must land on the
        // host the sheet named (deepLinkFinalUrlCheck).
        pkg = await fetchOnce(p.target, undefined,
          deepLinkFinalUrlCheck(p.target));
        if (pkg.meta.slug !== p.slug ||
            (pkg.meta.version ?? 1) !== p.version ||
            (p.contentHash &&
              pkg.meta.contentHash !== p.contentHash)) {
          setPendingLink(null);
          setNotice('Install refused: the package changed ' +
            'after the prompt (slug/version/hash mismatch).');
          return;
        }
      }
      // The library may have changed while the sheet was up:
      // consent was given against a specific installed copy
      // (or none). A different copy now present means a fresh
      // prompt against the current library, never a silent
      // overwrite under the old consent.
      const existing = existingFor(p.slug);
      const existingVersion = existing
        ? existing.meta.version ?? 1 : undefined;
      if (existingVersion !== p.existingVersion ||
          existing?.installGeneration !== p.existingGeneration) {
        pendLink(p.target, p.openAfter, p.host, p.slug, p.title,
          p.version, p.contentHash, pkg);
        return;
      }
      setPendingLink(null);
      if (await installPackage(pkg) && p.openAfter)
        setOpenSlug(pkg.meta.slug);
    } catch (e) {
      setPendingLink(null);
      setNotice(
        `Install failed: ${e instanceof Error ? e.message : e}`);
    } finally { setLinkBusy(false); }
  };
  // Decoupled augmentation attach (build 20): a package shared
  // in as a file or fetched via books://augment names its target
  // book; consent sheet first (it replaces same-id views), then
  // attach now, queue for the open reader, or store pending
  // until the book is imported — import and augmentation never
  // have to happen together, in either order.
  const [pendingAugment, setPendingAugmentState] =
    useState<PendingAugmentPrompt | null>(null);
  const pendingAugmentRef = useRef<PendingAugmentPrompt | null>(null);
  const [pendingAugmentFetch, setPendingAugmentFetchState] =
    useState<{target: string; host: string} | null>(null);
  const pendingAugmentFetchRef =
    useRef<{target: string; host: string} | null>(null);
  const [augmentBusy, setAugmentBusyState] = useState(false);
  const augmentBusyRef = useRef(false);
  const syncAugmentPrompt = () => {
    augmentPromptRef.current = !!pendingAugmentRef.current ||
      !!pendingAugmentFetchRef.current || augmentBusyRef.current;
  };
  const setPendingAugment = (p: PendingAugmentPrompt | null) => {
    pendingAugmentRef.current = p;
    setPendingAugmentState(p);
    syncAugmentPrompt();
  };
  const setPendingAugmentFetch = (
    p: {target: string; host: string} | null,
  ) => {
    pendingAugmentFetchRef.current = p;
    setPendingAugmentFetchState(p);
    syncAugmentPrompt();
  };
  const setAugmentBusy = (busy: boolean) => {
    augmentBusyRef.current = busy;
    setAugmentBusyState(busy);
    syncAugmentPrompt();
  };
  const [augmentNonce, setAugmentNonce] = useState(0);
  const augmentPromptOpen = () =>
    !!pendingLinkRef.current || linkInFlight.current ||
    linkBusyRef.current || shareInBusyRef.current ||
    !!pendingAugmentRef.current ||
    !!pendingAugmentFetchRef.current || augmentBusyRef.current;
  const handleAugmentationText = (
    text: string, sourceLabel: string,
  ): boolean => {
    if (augmentPromptOpen()) {
      setNotice('Finish the current prompt first.');
      return false;
    }
    try {
      const {target, titles} = augmentationPackageSummary(text);
      const book = existingFor(target.slug);
      // Validate passage IDs + collect drift warnings now,
      // before the consent sheet, when the book is present.
      const warnings = book
        ? parseAugmentationPackage(text, book).warnings : [];
      setPendingAugment({text, sourceLabel,
        targetSlug: target.slug, targetTitle: target.title,
        titles, warnings,
        bookPresent: !!book,
        existingVersion: book ? book.meta.version ?? 1 : undefined,
        existingGeneration: book?.installGeneration});
      return true;
    } catch (e) {
      setNotice(
        `Augmentation refused: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  };
  const confirmAugment = async () => {
    const p = pendingAugmentRef.current;
    if (!p || augmentBusyRef.current) return;
    const book = existingFor(p.targetSlug);
    const existingVersion = book ? book.meta.version ?? 1 : undefined;
    if (!!book !== p.bookPresent ||
        existingVersion !== p.existingVersion ||
        book?.installGeneration !== p.existingGeneration) {
      // The library changed under the sheet: fresh prompt
      // against the current copy (drift re-validated), never
      // a silent attach under the old consent.
      setPendingAugment(null);
      setNotice(
        'Your library changed while that prompt was up — ' +
        'review the augmentation again.');
      handleAugmentationText(p.text, p.sourceLabel);
      return;
    }
    setAugmentBusy(true);
    try {
      setPendingAugment(null);
      if (!book) {
        await queuePendingAugmentation(p.text, p.sourceLabel);
        setNotice(
          `Augmentation saved — it will attach when ` +
          `${p.targetTitle ?? p.targetSlug} is imported.`);
      } else if (openSlug === book.meta.slug) {
        await queuePendingAugmentation(p.text, p.sourceLabel);
        setAugmentNonce(n => n + 1);
        setNotice(`Attaching ${p.titles.join(', ')}…`);
      } else {
        const parsed = parseAugmentationPackage(p.text, book);
        const stored = guardAgentStore(
          await getJSON<unknown>(key.agentViews(book.meta.slug),
            null));
        const next = installAgentViews(stored, parsed.views,
          Date.now(), agentBookTotals(book));
        await setJSON(key.agentViews(book.meta.slug), next);
        setNotice(`Attached ${p.titles.join(', ')} to ` +
          `${book.meta.title}.` +
          (parsed.warnings.length
            ? ` ${parsed.warnings.join('; ')}` : ''));
      }
    } catch (e) {
      setNotice(
        `Augmentation failed: ${e instanceof Error ? e.message : e}`);
    } finally { setAugmentBusy(false); }
  };
  // books://augment fetch consent (validator NO-GO build 20):
  // the link alone fetches NOTHING. Private/loopback targets
  // refuse by name before any traffic; a public target gets a
  // fetch-consent sheet naming the host, and only the reader's
  // tap downloads — then the attach sheet reviews the package.
  const handleAugmentLink = (target: string) => {
    if (augmentPromptOpen()) {
      setNotice('Finish the current prompt first.');
      return;
    }
    const refusal = augmentFetchRefusal(target);
    if (refusal) { setNotice(refusal); return; }
    setPendingAugmentFetch({target, host: new URL(target).host});
  };
  const confirmAugmentFetch = async () => {
    const f = pendingAugmentFetchRef.current;
    if (!f || augmentBusyRef.current) return;
    setAugmentBusy(true);
    setPendingAugmentFetch(null);
    let text: string | undefined;
    try {
      ({text} = await fetchAugmentationText(f.target,
        {finalUrlCheck: deepLinkFinalUrlCheck(f.target)}));
    } catch (e) {
      setNotice(
        `Augmentation failed: ${e instanceof Error ? e.message : e}`);
    } finally { setAugmentBusy(false); }
    if (text !== undefined) handleAugmentationText(text, f.host);
  };
  // Files share-in (build 20): iOS copies an EPUB/PDF/
  // .threadbound file into the container and delivers file://.
  // Books install + open (the Open-In tap is the consent; slug
  // is content-addressed, so re-sharing keeps progress);
  // augmentation packages get the consent sheet above.
  const handleIncomingFile = async (url: string) => {
    const file = parseIncomingFileUrl(url);
    if (!file) return;
    // Mutual exclusion (build-20 residual NO-GO): refuse while
    // any consent/fetch prompt is open or busy, a deep link is
    // in flight, or another share-in is running — and hold
    // shareInBusyRef across the fetch/install/open so nothing
    // else can start underneath this one either. The guard is
    // set synchronously, before the first await, so a second
    // share-in delivered in the same drain sees it.
    if (augmentPromptOpen()) {
      setNotice('Finish the current prompt first.');
      return;
    }
    shareInBusyRef.current = true;
    try {
      const {bytes} = await fetchCapped(file.uri,
        MAX_PDF_BYTES, 'Shared file');
      // Bytes decide (2026-12-31): a .threadbound may be a
      // one-file bundle ZIP (book + augmentation, install +
      // open once) or a legacy JSON augmentation (consent
      // sheet). Extension is only a hint.
      const picked = classifyPickedFile(bytes, file.name);
      if (picked.kind === 'augmentation') {
        // Hand off to the consent sheet: release the share-in
        // guard synchronously first (its own guard re-checks
        // and would otherwise refuse itself), with no await
        // between release and handoff for anything to slip in.
        shareInBusyRef.current = false;
        if (!handleAugmentationText(picked.text, file.name)) {
          await queuePendingAugmentation(picked.text, file.name);
          setNotice('Augmentation saved \u2014 it will attach ' +
            'when its book is imported/opened.');
        }
        return;
      }
      const installedMsg = await installPackage(picked.pkg);
      if (installedMsg) {
        // Never overwrite the update/collapse/duplicate
        // notice with a generic Installed line.
        if (picked.warnings.length)
          setNotice(`${installedMsg} ` +
            picked.warnings.join('; '));
        else if (picked.titles.length &&
            installedMsg.startsWith('Installed '))
          setNotice(`${installedMsg.slice(0, -1)} — ` +
            `${picked.titles.join(', ')} attached.`);
        setOpenSlug(picked.pkg.meta.slug);
      }
    } catch (e) {
      setNotice(
        `Import failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      shareInBusyRef.current = false;
    }
  };
  // Documents folder (2026-12-31): UIFileSharingEnabled puts
  // the app's Documents in Files as the "Threadbound Books"
  // folder (app icon, automatic). Packages dropped there are
  // noticed on launch/foreground and imported once per
  // name+size+mtime fingerprint — the drop is the consent,
  // the notice names what landed, failures are named once
  // and not retried every foreground. A legacy EPUB +
  // .threadbound pair dropped together merges like a paired
  // picker selection; a lone augmentation attaches to its
  // installed book or waits pending.
  const documentsScanRef = useRef(false);
  const scanDocuments = async () => {
    if (documentsScanRef.current || augmentPromptOpen() ||
        !libraryLoadedRef.current) return;
    documentsScanRef.current = true;
    try {
      const entries: FsFile[] = [];
      const walk = (dir: FsDirectory, depth: number) => {
        if (depth > 3 || entries.length >= 256) return;
        for (const e of dir.list()) {
          if (e.name.startsWith('.')) continue;
          if (e instanceof FsDirectory) walk(e, depth + 1);
          else if (e instanceof FsFile &&
              /\.(epub|pdf|threadbound|tbview|zip)$/i
                .test(e.name))
            entries.push(e);
        }
      };
      walk(FsPaths.document, 0);
      if (!entries.length) return;
      const seen = await getJSON<Record<string, string>>(
        'books.documentsSeen.v1', {});
      const fresh = entries.filter(f => !seen[
        `${f.name}|${f.size}|${f.modificationTime ?? 0}`]);
      if (!fresh.length) return;
      const pkgs: BookPackage[] = [];
      const augs: {text: string; name: string}[] = [];
      const notes: string[] = [];
      for (const file of fresh) {
        seen[`${file.name}|${file.size}|` +
          `${file.modificationTime ?? 0}`] = file.name;
        if (file.size > MAX_PDF_BYTES) {
          notes.push(`${file.name}: larger than ` +
            `${MAX_PDF_BYTES / 1048576} MB import cap`);
          continue;
        }
        try {
          const picked = classifyPickedFile(
            await file.bytes(), file.name);
          if (picked.kind === 'book') {
            pkgs.push(picked.pkg);
            if (picked.titles.length)
              notes.push(`${picked.pkg.meta.title}: ` +
                `${picked.titles.join(', ')} attached`);
            notes.push(...picked.warnings);
          } else augs.push({text: picked.text, name: file.name});
        } catch (e) {
          notes.push(`${file.name}: ` +
            `${e instanceof Error ? e.message : e}`);
        }
      }
      // Duplicate slug in one drop (plain EPUB + its bundle):
      // keep most-views copy, never order-dependent last-wins.
      {
        const deduped = new Map<string, BookPackage>();
        for (const pkg of pkgs) {
          const prev = deduped.get(pkg.meta.slug);
          if (!prev || (pkg.views?.length ?? 0) >=
              (prev.views?.length ?? 0))
            deduped.set(pkg.meta.slug, pkg);
        }
        pkgs.length = 0;
        pkgs.push(...deduped.values());
      }
      let consentSent = false;
      for (const aug of augs) {
        let target: BookPackage | undefined;
        let targeted = false;
        try {
          const slug = augmentationPackageSummary(aug.text)
            .target.slug;
          targeted = true;
          target = pkgs.find(p => p.meta.slug === slug);
        } catch { /* bare view pairs only with a lone book */ }
        if (!target && !targeted && pkgs.length === 1)
          target = pkgs[0];
        if (target) {
          try {
            const merged = mergeAugmentationIntoPackage(
              target, aug.text);
            pkgs[pkgs.indexOf(target)] = merged.pkg;
            notes.push(`${target.meta.title}: ` +
              `${merged.titles.join(', ')} attached`);
            notes.push(...merged.warnings);
          } catch (e) {
            notes.push(`${aug.name}: ` +
              `${e instanceof Error ? e.message : e}`);
          }
          continue;
        }
        // Lone augmentation dropped in the folder: same
        // consent sheet as a shared one (build-20 rule; drift
        // warnings show there). Extras wait pending.
        if (!consentSent) {
          consentSent = true;
          // Install dropped books first so consent validates
          // against the current library.
          for (const pkg of pkgs) {
            try {
              const msg = await installPackage(pkg);
              if (msg) notes.push(msg);
            } catch { /* installPackage already noticed */ }
          }
          pkgs.length = 0;
          if (!handleAugmentationText(aug.text, aug.name)) {
            try {
              await queuePendingAugmentation(aug.text, aug.name);
              notes.push(`${aug.name}: saved \u2014 attaches ` +
                'when its book is imported/opened');
            } catch (e) {
              notes.push(`${aug.name}: ` +
                `${e instanceof Error ? e.message : e}`);
            }
          }
        } else {
          try {
            await queuePendingAugmentation(aug.text, aug.name);
            notes.push(`${aug.name}: saved \u2014 attaches when ` +
              'its book is imported/opened');
          } catch (e) {
            notes.push(`${aug.name}: ` +
              `${e instanceof Error ? e.message : e}`);
          }
        }
      }
      const installedTitles: string[] = [];
      for (const pkg of pkgs) {
        try {
          const msg = await installPackage(pkg);
          if (msg) installedTitles.push(msg);
        } catch { /* installPackage already noticed */ }
      }
      // Prune only fingerprints whose file is gone — pruning
      // a still-present file reimports it next foreground
      // (validator NO-GO). Persist failures surface in the
      // notice instead of silently retrying forever.
      const present = new Set(entries.map(f =>
        `${f.name}|${f.size}|${f.modificationTime ?? 0}`));
      const seenKeys = Object.keys(seen);
      if (seenKeys.length > 4096) {
        let excess = seenKeys.length - 4096;
        for (const k of seenKeys) {
          if (excess <= 0) break;
          if (!present.has(k)) { delete seen[k]; excess--; }
        }
      }
      try {
        await setJSON('books.documentsSeen.v1', seen);
      } catch (e) {
        notes.push('could not record folder imports: ' +
          `${e instanceof Error ? e.message : e}`);
      }
      if (installedTitles.length || notes.length)
        setNotice('Threadbound folder: ' +
          [...installedTitles, ...notes].join(' · '));
    } catch { /* no Documents access (web/sim): picker lanes work */ }
    finally { documentsScanRef.current = false; }
  };
  const scanDocumentsRef = useRef(scanDocuments);
  scanDocumentsRef.current = scanDocuments;
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active')
        void scanDocumentsRef.current();
    });
    return () => sub.remove();
  }, []);
  const handleIncomingUrl = (url: string) => {
    if (parseIncomingFileUrl(url)) {
      void handleIncomingFile(url);
      return;
    }
    const link = parseDeepLink(url);
    if (!link) return;
    if (link.kind === 'open') {
      // Opening a book under a consent sheet (or mid share-in)
      // would change what the sheet's confirm acts on.
      if (augmentPromptOpen()) {
        setNotice('Finish the current prompt first.');
        return;
      }
      setOpenSlug(link.slug);
      return;
    }
    if (link.kind === 'augment') {
      void handleAugmentLink(link.target);
      return;
    }
    void handleDeepLink(link.target, link.open);
  };
  const deepLinkRef = useRef(handleIncomingUrl);
  deepLinkRef.current = handleIncomingUrl;
  deepLinkDrainRef.current = url => deepLinkRef.current(url);
  useEffect(() => {
    const handle = (url: string | null | undefined) => {
      if (!url) return;
      if (!parseDeepLink(url) && !parseIncomingFileUrl(url))
        return;
      if (!libraryLoadedRef.current) {
        queuedLinksRef.current.push(url);
        return;
      }
      deepLinkRef.current(url);
    };
    void Linking.getInitialURL().then(handle).catch(() => {});
    const sub = Linking.addEventListener('url',
      e => handle(e.url));
    return () => sub.remove();
  }, []);
  const open = books.find(b => b.meta.slug === openSlug);
  const pendingRelation = pendingLink
    ? installRelation(existingFor(pendingLink.slug),
        pendingLink.version)
    : 'new';
  // Paint the FULL window in the theme background, then inset content
  // to the safe area: the Duo's right iOS info/status strip and bottom
  // inset otherwise show unpainted white and screens look shifted
  // upper-left (build 7 Duo verdict).
  return (
    <View style={{flex: 1, backgroundColor: tokens.color.backgroundBody}}>
    {/* Duo verdict 2026-12-23: top buttons too close to the top
        edge, progress bar floating above a large bottom gap —
        the Duo's top inset is ~0 (status strip is on the right)
        while its bottom inset is large. Top gets a 16dp floor
        (maximum mode), bottom inset is NOT applied (8dp own
        padding) so the progress bar sits at the bottom; left/
        right insets (status strip) still apply. */}
    <SafeAreaView edges={{top: 'maximum', left: 'additive',
        right: 'additive', bottom: 'off'}}
      style={{flex: 1, paddingTop: 16, paddingBottom: 8,
        backgroundColor: tokens.color.backgroundBody}}>
      {/* Shell notices are visible over library AND reader
          (validator NO-GO build 20): install/augmentation
          outcomes used to render only inside the add-book
          sheet, and not at all while a book was open. */}
      {!!notice && (
        <View style={{paddingHorizontal: 16, paddingBottom: 8}}>
          <Card padding={3}>
            <HStack gap={2} vAlign="center">
              <View style={{flex: 1, minWidth: 0}}>
                <Text type="supporting" maxFontSizeMultiplier={1.3}>
                  {notice}</Text>
              </View>
              <IconButton icon="close" label="Dismiss notice"
                variant="secondary" size="sm"
                onPress={() => setNotice('')} />
            </HStack>
          </Card>
        </View>)}
      {open
        ? <Reader key={open.meta.slug} book={open} onTheme={onTheme} augmentNonce={augmentNonce} onBack={() => setOpenSlug(null)}
            resetPending={pendingResets.has(open.meta.slug)}
            resetEpoch={lastProgressReset.slug ===
                open.meta.slug
              ? lastProgressReset.epoch : undefined}
            onProgressResetPending={slug =>
              setPendingResets(prev => new Set(prev).add(slug))}
            onProgressReset={(ok, slug) => {
              setLastProgressReset(prev =>
                ({slug, epoch: prev.epoch + 1}));
              if (ok) setPendingResets(prev => {
                const next = new Set(prev);
                next.delete(slug);
                return next;
              });
            }} />
        : <Library books={books} notice={notice} onInstall={install}
            progressEpochExternal={lastProgressReset.epoch}
            onInstallPackage={pkg => void installPackage(pkg)}
            onAugmentationText={handleAugmentationText}
            onRemove={removeBook} onUpdate={updateBook}
            onRefresh={() => void refresh(installedRef.current)}
            onOpen={b => setOpenSlug(b.meta.slug)} />}
    </SafeAreaView>
    {/* Deep-link install consent (build 17 NO-GO): host, slug,
        version, and the overwrite/downgrade relation are named
        before anything installs; Cancel discards the package. */}
    <BottomSheet isOpen={!!pendingLink} label="Install book"
      height="capped"
      onOpenChange={open => {
        if (!open && !linkBusy) setPendingLink(null); }}>
      {pendingLink && (
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingTop: 8, paddingBottom: 24,
          alignItems: 'center'}}>
      <View style={{width: '100%',
        maxWidth: Math.min(560, shellDims.width / 1.618)}}>
      <VStack gap={3}>
        <Heading level={3}>
          {`Install ${pendingLink.title}?`}</Heading>
        <Text type="body" maxFontSizeMultiplier={1.3}>
          {`From ${pendingLink.host} · ${pendingLink.slug} · ` +
            `version ${pendingLink.version}`}</Text>
        <Text type="supporting" color="secondary"
          maxFontSizeMultiplier={1.3}>
          {pendingRelation === 'new'
            ? 'This book is not in your library yet.'
            : pendingRelation === 'downgrade'
              ? `Version ${pendingLink.existingVersion} is ` +
                'installed — this link serves an older version. ' +
                'Replacing keeps your progress and notes.'
              : pendingRelation === 'same-version'
                ? `Version ${pendingLink.existingVersion} is ` +
                  'already installed — this replaces it with ' +
                  'the copy from the link. Progress and notes ' +
                  'are kept.'
                : `This replaces installed version ` +
                  `${pendingLink.existingVersion}. Progress ` +
                  'and notes are kept.'}</Text>
        <HStack gap={2}>
          <Button label="Cancel" variant="secondary"
            isDisabled={linkBusy}
            onPress={() => setPendingLink(null)} />
          <View style={{flex: 1}} />
          <Button
            label={linkBusy ? 'Installing…'
              : pendingLink.existingVersion !== undefined &&
                  pendingLink.version <
                    pendingLink.existingVersion
                ? 'Replace with older version'
                : pendingLink.existingVersion !== undefined
                  ? 'Replace' : 'Install'}
            variant="primary" icon="download"
            isDisabled={linkBusy}
            onPress={() => void confirmDeepLink()} />
        </HStack>
      </VStack>
      </View>
      </ScrollView>)}
    </BottomSheet>
    {/* Augmentation consent (build 20): shared package titles,
        source, and target book named before anything attaches;
        a target not yet imported is saved pending, not refused. */}
    <BottomSheet isOpen={!!pendingAugment} label="Attach augmentation"
      height="capped"
      onOpenChange={open => {
        if (!open && !augmentBusy) setPendingAugment(null); }}>
      {pendingAugment && (
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingTop: 8, paddingBottom: 24,
          alignItems: 'center'}}>
      <View style={{width: '100%',
        maxWidth: Math.min(560, shellDims.width / 1.618)}}>
      <VStack gap={3}>
        <Heading level={3}>
          {`Attach ${pendingAugment.titles.join(', ')}?`}</Heading>
        <Text type="body" maxFontSizeMultiplier={1.3}>
          {`From ${pendingAugment.sourceLabel} · for ` +
            `${pendingAugment.targetTitle ??
              pendingAugment.targetSlug}`}</Text>
        <Text type="supporting" color="secondary"
          maxFontSizeMultiplier={1.3}>
          {pendingAugment.bookPresent
            ? 'Attaches to the installed copy; same-id views ' +
              'are replaced, progress and notes are kept.'
            : 'That book is not imported yet — the package is ' +
              'saved on this device and attaches when you ' +
              'import it.'}</Text>
        {/* Edition drift, before consent (build 20 NO-GO). */}
        {pendingAugment.warnings.map(w => (
          <Text key={w} type="supporting" color="secondary"
            maxFontSizeMultiplier={1.3}>{w}</Text>))}
        <HStack gap={2}>
          <Button label="Cancel" variant="secondary"
            isDisabled={augmentBusy}
            onPress={() => setPendingAugment(null)} />
          <View style={{flex: 1}} />
          <Button label={augmentBusy ? 'Attaching…' : 'Attach'}
            variant="primary" icon="sparkle"
            isDisabled={augmentBusy}
            onPress={() => void confirmAugment()} />
        </HStack>
      </VStack>
      </View>
      </ScrollView>)}
    </BottomSheet>
    {/* Augmentation fetch consent (build 20 validator NO-GO):
        a books://augment link downloads nothing until the
        reader approves the host; attaching is a second,
        separate review of the fetched package. */}
    <BottomSheet isOpen={!!pendingAugmentFetch}
      label="Fetch augmentation" height="capped"
      onOpenChange={open => {
        if (!open && !augmentBusy)
          setPendingAugmentFetch(null); }}>
      {pendingAugmentFetch && (
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{paddingTop: 8, paddingBottom: 24,
          alignItems: 'center'}}>
      <View style={{width: '100%',
        maxWidth: Math.min(560, shellDims.width / 1.618)}}>
      <VStack gap={3}>
        <Heading level={3}>
          {`Fetch augmentation from ${pendingAugmentFetch.host}?`}
        </Heading>
        <Text type="supporting" color="secondary"
          maxFontSizeMultiplier={1.3}>
          {pendingAugmentFetch.target}</Text>
        <Text type="supporting" color="secondary"
          maxFontSizeMultiplier={1.3}>
          Nothing attaches yet — you review the package and
          its target book before anything is installed.
        </Text>
        <HStack gap={2}>
          <Button label="Cancel" variant="secondary"
            isDisabled={augmentBusy}
            onPress={() => setPendingAugmentFetch(null)} />
          <View style={{flex: 1}} />
          <Button label={augmentBusy ? 'Fetching…' : 'Fetch'}
            variant="primary" icon="download"
            isDisabled={augmentBusy}
            onPress={() => void confirmAugmentFetch()} />
        </HStack>
      </VStack>
      </View>
      </ScrollView>)}
    </BottomSheet>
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
  doneBadge: {position: 'absolute', top: 6, left: 6},
  stackBack1: {position: 'absolute', top: 4, left: 4, right: -4,
    bottom: -4, borderRadius: 8, borderWidth: 1},
  stackBack2: {position: 'absolute', top: 8, left: 8, right: -8,
    bottom: -8, borderRadius: 8, borderWidth: 1},
  addSlot: {width: '100%', height: '100%', borderRadius: 8, borderWidth: 1.5,
    borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center'},
  row: {flexDirection: 'row', gap: 20},
  col: {flex: 1},
  demo: {borderWidth: 1, borderRadius: 12, padding: 14, gap: 6},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.35)'},
  passage: {borderWidth: 1, borderColor: 'transparent', borderRadius: 10, padding: 6},
  marginWidgets: {position: 'absolute', right: 0, top: 0, gap: 6, alignItems: 'center', overflow: 'hidden'},
  phraseTokens: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  trace: {height: 180, borderWidth: 1, borderRadius: 12, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center'},
  traceChar: {fontSize: 140, opacity: 0.25},
  traceDot: {position: 'absolute', width: 6, height: 6, borderRadius: 3},
  rail: {position: 'absolute', right: 6,
    alignItems: 'center', overflow: 'visible',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12,
    shadowOffset: {width: 0, height: 4}, elevation: 4},
});
