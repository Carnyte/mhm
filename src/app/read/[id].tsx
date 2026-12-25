// The reader: chapter text in a local WebView with themes, paging, TTS, find, bookmarks.

import Ionicons from '@expo/vector-icons/Ionicons';
import Slider from '@react-native-community/slider';
import * as Brightness from 'expo-brightness';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { speedLabel } from '../../audio/pickers';
import * as player from '../../audio/player';
import { usePlayer } from '../../audio/player';
import { segmentChapter } from '../../audio/segments';
import { DESKTOP_USER_AGENT } from '../../net/webviewConfig';
import { AdultGateSheet, useAdultGate } from '../../components/ao3/AdultGateSheet';
import { ReaderWebView, type ReaderMessageEvent, type ReaderWebViewRef } from '../../components/ReaderWebView';
import { showActions, toast } from '../../components/Sheet';
import { Empty, ErrorView, Loading } from '../../components/states';
import { IconButton, T } from '../../components/ui';
import { openReaderLink, openStory, readerMenu, storyUrl } from '../../features/actions';
import { fetchChapter, fetchStory, getSavedChapter, prefetchChapter, renderChapter, saveChapter, takePrefetched, usableSavedChapter } from '../../features/chapters';
import { keyFromParam, type StoryKey } from '../../sources/keys';
import { infoFromLibrary } from '../../sources/meta';
import { siteChanges } from '../../sources/changes';
import { sourceOf } from '../../sources/registry';
import type { ChapterContent, StoryInfo } from '../../sources/types';
import { uiOf } from '../../sources/ui';
import { addBookmark, libraryStore, patchStory, recordReading, useLibraryStory } from '../../state/library';
import { lookOf, useLook, useSettings } from '../../state/settings';
import { ReadingMeter } from '../../state/stats';
import { useStore } from '../../state/store';
import { KindleBottomPanel, KindleFooter, KindleTextSheet, KindleTopBar, placeAt } from '../../components/kindle/ReaderChrome';
import { useReaderTheme } from '../../theme';
import { buildReaderHtml, readerCssVars, startsWithHeading } from '../../reader/template';
import { withBookImages } from '../../reader/images';
import { chapterImages } from '../../features/importFiles';
import { savedPictures, swapPictures } from '../../features/pictures';
import { ReaderSettingsPanel as SettingsPanel } from '../../components/ReaderSettingsPanel';
import { countWords, htmlToText, readingTime } from '../../utils/format';
import { onChapterRemap } from '../../features/chapterIds';
import { PlaceKeeper } from '../../features/placeKeeper';
import { remapNumber } from '../../sources/remap';

interface Loaded {
  /** The site renumbered the chapters while loading: the chapter asked for is now this one. */
  movedTo?: number;
  story: StoryInfo;
  /** The chapter as fetched from the site (absent when it came from the device). */
  content?: ChapterContent;
  html: string;
  offline: boolean;
  /** An imported chapter's pictures, as data: URIs by number (see src/reader/images.ts). */
  images?: Record<number, string>;
  /** Pictures from the web saved with the download, as data: URIs by address. */
  pictures?: Record<string, string>;
}

async function loadChapter(key: StoryKey, chapter: number): Promise<Loaded> {
  const loaded = await loadText(key, chapter);
  // Pictures from an imported file are read from its folder now (the page can't reach them).
  if (loaded.html.includes('ficshelf-img:')) loaded.images = await chapterImages(key, loaded.html);
  loaded.pictures = await savedPictures(key, loaded.html);
  return loaded;
}

async function loadText(key: StoryKey, chapter: number): Promise<Loaded> {
  const lib = libraryStore.get().stories[key];
  // Downloaded stories open instantly from disk; so does an AO3 chapter read or prefetched before
  // (still the same chapter, and older than the work's last edit), instead of a second request.
  const usable = await usableSavedChapter(key, chapter);
  if (usable && lib) return { story: infoFromLibrary(lib), html: usable, offline: true };
  // Fetched a moment ago, while the chapter before was read.
  const ready = takePrefetched(key, chapter);
  // An update check may have found more chapters since.
  const newest = lib && !(ready?.story && ready.story.chapters >= lib.chapters) ? infoFromLibrary(lib) : ready?.story;
  if (ready && newest) return { story: newest, content: ready, html: renderChapter(ready), offline: false };
  const saved = await getSavedChapter(key, chapter);
  // An AO3 chapter deleted or added since the library last looked renumbers the chapters while
  // this loads; the chapter asked for (by the old numbering) is then remapNumber(chapter).
  let moved: number | undefined;
  const stopWatching = onChapterRemap((k, r) => {
    if (k === key) moved = remapNumber(chapter, r);
  });
  try {
    const content = await fetchChapter(key, chapter).finally(stopWatching);
    if (moved != null && moved !== chapter) return { movedTo: moved, story: content.story ?? infoFromLibrary(libraryStore.get().stories[key]!), html: '', offline: false };
    const html = renderChapter(content);
    if (html) saveChapter(key, chapter, html, content.remoteId).catch(() => {});
    // FanFiction.net chapter pages carry the story's metadata; other sites' may not.
    const now = libraryStore.get().stories[key];
    const story = content.story ?? (now ? infoFromLibrary(now) : await fetchStory(key));
    return { story, content, html, offline: false };
  } catch (e) {
    const now = libraryStore.get().stories[key];
    // A saved copy is still this chapter unless the site just renumbered the chapters.
    const still = now && (await getSavedChapter(key, chapter)) === saved;
    if (saved && now && still) return { story: infoFromLibrary(now), html: saved, offline: true };
    throw e;
  }
}

/**
 * Where to resume in a chapter (what the library has for it now: chapter renumbering moves it).
 * A chapter read to its end opens at its start again, except with `keepEnd`: page mode, on the
 * chapter the reader was opened on, where the last page is a page like any other to come back to.
 */
function resumeProgress(key: StoryKey | null, chapter: number, keepEnd = false): number {
  const p = key ? libraryStore.get().stories[key]?.chapterProgress?.[chapter] : undefined;
  if (p == null || !(p > 0)) return 0;
  if (p < 0.995) return p;
  return keepEnd ? 1 : 0;
}

export default function ReaderScreen() {
  const params = useLocalSearchParams<{ id: string; ch?: string; find?: string }>();
  // A bare number (old links) means FanFiction.net; `key` is null for anything that isn't a story.
  const key = keyFromParam(params.id);
  const insets = useSafeAreaInsets();
  const settings = useSettings((s) => s.reader);
  const theme = useReaderTheme();
  const lib = useLibraryStory(key);
  const web = useRef<ReaderWebViewRef>(null);
  const kindle = useLook() === 'kindle';

  const [chapter, setChapter] = useState(() => Number(params.ch) || lib?.lastChapter || 1);
  // The chapter the reader opened on: in page mode it reopens on the page left, the last one too.
  const [openedOn] = useState(chapter);
  const keepEnd = settings.paged && chapter === openedOn;
  const [nonce, setNonce] = useState(0);
  const loadKey = `${key}:${chapter}:${nonce}`;
  const [res, setRes] = useState<{ key: string; data?: Loaded; error?: Error }>({ key: loadKey });
  let current = res;
  if (res.key !== loadKey) {
    // New chapter (or retry): reset during render, then the effect below loads it.
    current = { key: loadKey };
    setRes(current);
  }
  const { data, error } = current;
  // Kindle-style: the page fills the screen; a tap in the middle shows the controls.
  const [chrome, setChrome] = useState(() => lookOf() !== 'kindle');
  // Turning back from a chapter's first page opens the previous chapter at its end.
  const [openAtEnd, setOpenAtEnd] = useState(false);
  const [progress, setProgress] = useState(0);
  const [pageInfo, setPageInfo] = useState<{ page: number; pages: number } | null>(null);
  const [panel, setPanel] = useState<null | 'settings' | 'chapters' | 'find' | 'text'>(null);
  const [autoScroll, setAutoScroll] = useState(false);
  const [findQuery, setFindQuery] = useState(params.find ?? '');
  /** Words to go to once the page has loaded (opened from "Search inside stories"). */
  const goTo = useRef(params.find);
  const [findInfo, setFindInfo] = useState({ count: 0, index: 0 });
  const progressRef = useRef(0);
  const [meter] = useState(() => new ReadingMeter());
  const [keeper] = useState(() => new PlaceKeeper());
  /** The chapter progressRef is a place in; null while a chapter is still loading (or failed to). */
  const placed = useRef<number | null>(null);
  // Audiobook player state for this story (it can keep playing after the reader closes).
  const listen = usePlayer((p) => ({
    here: !!key && p.story?.key === key && p.status !== 'idle',
    chapter: p.chapter,
    status: p.status,
    block: p.segments[p.index]?.block ?? -1,
    index: p.index,
    total: p.segments.length,
  }));
  const listeningHere = listen.here && listen.chapter === chapter;
  const playerChapterRef = useRef(listen.chapter);

  // Initial progress for this chapter (resume where you left off), read again once it has loaded:
  // loading it can renumber chapters (AO3), which moves the progress recorded for them.
  const startProgress = useMemo(
    () => resumeProgress(key, chapter, keepEnd),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, chapter, data],
  );

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // iOS can kill the page's web process while the app is in the background, which leaves a blank
  // page. Rebuild the page then, at the current position and with the current settings.
  // The rebuild belongs to the loaded chapter it rebuilt (`data`), not to later visits to it.
  const [rebuilt, setRebuilt] = useState<{ data: Loaded; p: number; gen: number } | null>(null);
  const aliveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The current page has loaded ('ready'); one that's still loading can't answer yet. */
  const pageReady = useRef(false);
  const rebuildPage = useCallback(() => {
    clearTimeout(aliveTimer.current);
    if (!data) return;
    pageReady.current = false;
    const p = progressRef.current;
    setAutoScroll(false);
    setRebuilt((r) => ({ data, p, gen: (r?.gen ?? 0) + 1 }));
  }, [data]);
  useEffect(() => {
    pageReady.current = false;
  }, [data]);
  // A killed process doesn't always report it, so check the page answers when the app returns.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active' || !web.current) return;
      clearTimeout(aliveTimer.current);
      aliveTimer.current = setTimeout(rebuildPage, pageReady.current ? 2500 : 10_000);
      web.current.injectJavaScript(
        `(function(){var b=document.body;if(b&&b.innerText&&b.innerText.trim())window.ReactNativeWebView.postMessage('{"type":"alive"}');})(); true;`,
      );
    });
    return () => {
      sub.remove();
      clearTimeout(aliveTimer.current);
    };
  }, [rebuildPage]);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    loadChapter(key, chapter)
      .then((d) => {
        if (!alive) return;
        if (d.movedTo) {
          setChapter(d.movedTo); // follow the chapter that was asked for to its new number
          return;
        }
        setRes({ key: loadKey, data: d });
        const p = resumeProgress(key, chapter, keepEnd);
        progressRef.current = p;
        placed.current = chapter;
        // From the device: the library's own record, as it is by now.
        recordReading((d.offline && libraryStore.get().stories[key]) || d.story, chapter, p, d.story.chapters);
        // Prefetch the next chapter so it opens instantly (and is available offline).
        if (chapter < d.story.chapters) prefetchChapter(key, chapter + 1);
      })
      .catch((e) => {
        if (alive) setRes({ key: loadKey, error: e as Error });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadKey]);

  // Another screen on top (the story's page, a bookmark) reads the place, or sets another.
  useFocusEffect(useCallback(() => () => keeper.flush(), [keeper]));

  // Save progress when leaving. A chapter that never got as far as the page has no place to save:
  // what the library remembers of it stays (and it isn't marked read with the last one's).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => st !== 'active' && keeper.flush());
    return () => {
      sub?.remove();
      keeper.drop();
      const s = key ? libraryStore.get().stories[key] : undefined;
      if (s && placed.current === chapter) recordReading(s, chapter, progressRef.current);
      placed.current = null;
    };
  }, [key, chapter, keeper]);

  // Keep awake + brightness.
  useEffect(() => {
    if (settings.keepAwake) activateKeepAwakeAsync('reader').catch(() => {});
    return () => {
      deactivateKeepAwake('reader');
    };
  }, [settings.keepAwake]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let original: number | null = null;
    (async () => {
      if (settings.brightness == null) return;
      try {
        original = await Brightness.getBrightnessAsync();
        await Brightness.setBrightnessAsync(settings.brightness);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      if (original != null) Brightness.setBrightnessAsync(original).catch(() => {});
    };
  }, [settings.brightness]);

  // Push setting changes into the page without reloading it.
  useEffect(() => {
    web.current?.injectJavaScript(
      `window.__apply && window.__apply(${JSON.stringify(readerCssVars(settings, theme))}, ${JSON.stringify({ paged: settings.paged, tapToTurn: settings.tapToTurn })}); true;`,
    );
  }, [settings, theme]);

  useEffect(() => {
    web.current?.injectJavaScript(`window.__autoScroll && window.__autoScroll(${autoScroll ? settings.autoScrollSpeed : 0}); true;`);
  }, [autoScroll, settings.autoScrollSpeed]);

  // Follow the audiobook into the next chapter while it's playing this story. A chapter that's
  // only being preloaded (stopped at a chapter end) passes through "loading" without playing.
  useEffect(() => {
    if (listen.status === 'loading') return;
    const prev = playerChapterRef.current;
    playerChapterRef.current = listen.chapter;
    if (listen.here && listen.status === 'playing' && listen.chapter !== chapter && prev === chapter) {
      setAutoScroll(false);
      setOpenAtEnd(false);
      setChapter(listen.chapter);
    }
  }, [listen.here, listen.chapter, listen.status, chapter]);

  // Highlight the paragraph being read; while it's playing, tapping another paragraph jumps there.
  const playingHere = listeningHere && listen.status === 'playing';
  useEffect(() => {
    web.current?.injectJavaScript(
      `window.__listening = ${playingHere}; window.__ttsMark && window.__ttsMark(${listeningHere ? listen.block : -1}); true;`,
    );
  }, [listeningHere, playingHere, listen.block]);

  const segmentedHtml = useMemo(() => (data ? segmentChapter(data.html).html : ''), [data]);

  // The story's site: the reader page's base URL and CSP, its menu entries and end-of-chapter buttons.
  const source = key ? sourceOf(key) : undefined;
  const slots = useMemo(() => (data ? uiOf(data.story.key).readerActions(data.story, chapter, { content: data.content }) : undefined), [data, chapter]);

  // The creator's own style (AO3), while it's switched on for this story.
  useStore(siteChanges);
  const creator = data ? uiOf(data.story.key).creatorStyle?.(data.story) : null;
  const style = creator?.on ? creator.css : undefined;
  const styleRef = useRef(style);
  useEffect(() => {
    if (styleRef.current === style) return;
    styleRef.current = style;
    // Switched while reading: the page is built again, at the place being read.
    if (pageReady.current) rebuildPage();
  }, [style, rebuildPage]);

  const html = useMemo(() => {
    if (!data) return '';
    const ch = data.story.chapterList.find((c) => c.number === chapter);
    // Imported books: their own headings and numbers, never an invented "4." or a second heading.
    const imported = source?.transport === 'local';
    const ownHeading = imported && data.story.chapters > 1 && startsWithHeading(data.html);
    return buildReaderHtml(
      {
        html: withBookImages(data.pictures ? swapPictures(segmentedHtml, (src) => data.pictures?.[src]) : segmentedHtml, data.images, { webImages: !source?.reader.csp }),
        title: data.story.title,
        // Kindle-style: the page shows "CHAPTER 4" over the chapter's own title (said once).
        chapterTitle: kindle
          ? (ch?.title ?? '')
          : data.story.chapters > 1
            ? imported
              ? (ch?.title ?? `Chapter ${chapter}`)
              : `${chapter}. ${ch?.title ?? `Chapter ${chapter}`}`
            : data.story.title,
        chapter,
        chapters: data.story.chapters,
        storyTitle: data.story.title,
        author: data.story.author?.name,
        hasNext: chapter < data.story.chapters,
        progress: rebuilt?.data === data ? rebuilt.p : openAtEnd ? 1 : startProgress,
        endActions: slots?.end.map(({ id, label }) => ({ id, label })),
        csp: source?.reader.csp,
        kindle,
        ownHeading,
        numbered: !imported,
        creatorCss: style,
      },
      settings,
      theme,
    );
    // Settings changes are applied live via __apply; only rebuild for new content (or a page
    // that has to be rebuilt, see rebuildPage).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, chapter, segmentedHtml, rebuilt, kindle, openAtEnd, style]);

  const goChapter = (n: number, atEnd = false) => {
    if (!data || n < 1 || n > data.story.chapters) return;
    setAutoScroll(false);
    setPanel(null);
    setOpenAtEnd(atEnd);
    setChapter(n);
  };

  // --- Read aloud (audiobook player) -------------------------------------------------------
  const toggleListen = () => {
    if (listeningHere) player.toggle();
    else web.current?.injectJavaScript('window.__firstBlock && window.__firstBlock(); true;');
  };

  const findTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(findTimer.current), []);
  const find = (q: string, dir = 1) => {
    clearTimeout(findTimer.current);
    web.current?.injectJavaScript(`window.__find(${JSON.stringify(q)}, ${dir}); true;`);
  };

  // --- Messages from the page --------------------------------------------------------------
  const onMessage = (e: ReaderMessageEvent) => {
    let m: any;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    switch (m.type) {
      case 'progress':
        progressRef.current = m.p;
        meter.moved(m.p);
        setProgress(m.p);
        setPageInfo(m.page);
        // The first time a chapter is read to its end counts at once.
        // The record as it is when it's written: more of the story may have come in while this chapter is open.
        if (data) {
          const write = () => recordReading((key && libraryStore.get().stories[key]) || data.story, chapter, m.p, data.story.chapters);
          keeper.moved(write, (m.p > 0.97 && !lib?.readChapters?.includes(chapter)) || /^(?:background|inactive)$/.test(AppState.currentState ?? ''));
        }
        break;
      case 'tap':
        if (m.zone === 'center') setChrome((v) => !v);
        else if (chrome && (settings.immersive || kindle)) setChrome(false);
        break;
      case 'alive':
        clearTimeout(aliveTimer.current);
        break;
      case 'ready':
        pageReady.current = true;
        clearTimeout(aliveTimer.current); // a page that just finished loading is alive too
        if (listeningHere) web.current?.injectJavaScript(`window.__listening = ${playingHere}; window.__ttsMark(${listen.block}); true;`);
        if (goTo.current) {
          web.current?.injectJavaScript(`window.__find(${JSON.stringify(goTo.current)}, 1); true;`);
          goTo.current = undefined;
          setPanel('find');
        }
        break;
      case 'ttsJump':
        if (data && playingHere) player.start(data.story, { chapter, block: Number(m.block) || 0, exact: true });
        break;
      case 'next':
        goChapter(chapter + 1);
        break;
      case 'prev':
        goChapter(chapter - 1, true);
        break;
      case 'action':
        slots?.end.find((a) => a.id === m.id)?.onPress();
        break;
      case 'bookmark':
        bookmark(m.p);
        break;
      case 'startBlock':
        if (data) player.start(data.story, { chapter, block: Number(m.block) || 0 });
        break;
      case 'find':
        setFindInfo({ count: m.count, index: m.index });
        break;
      case 'link':
        openReaderLink(String(m.href), source?.reader.baseUrl);
        break;
      case 'autoscrollEnd':
        setAutoScroll(false);
        break;
    }
  };

  const bookmark = (p = progressRef.current) => {
    if (!data || !key) return;
    addBookmark({ storyKey: key, storyTitle: data.story.title, chapter, progress: p });
    toast(`Bookmarked chapter ${chapter} at ${Math.round(p * 100)}%`, 'success');
  };

  const story = data?.story;
  // AO3: ask before showing an adult work the first time (the same question as the story page).
  const gate = useAdultGate(story);
  const chapterWords = useMemo(() => (data ? countWords(htmlToText(data.html)) : 0), [data]);
  // Reading stats: while this chapter's text is on screen, the app in front, and the audiobook isn't reading it.
  const metered = !!data && !error && !gate.blocked && !playingHere;
  useEffect(() => {
    if (!metered || !key) return;
    const start = () => meter.start(key, chapterWords, progressRef.current);
    if (AppState.currentState !== 'background') start();
    const sub = AppState.addEventListener('change', (st) => (st === 'active' ? start() : meter.stop()));
    return () => {
      sub?.remove();
      meter.stop();
    };
  }, [metered, key, chapter, chapterWords, meter]);
  const left = Math.max(0, Math.round(chapterWords * (1 - progress)));
  const storyPct = story ? ((chapter - 1 + progress) / story.chapters) * 100 : 0;
  const chromeColor = theme.chrome;
  // Kindle-style scrubber: a place in the whole story; another chapter opens at that place.
  const scrubTo = (v: number) => {
    if (!story || !key) return;
    const to = placeAt(v, story.chapters);
    if (to.chapter === chapter) {
      web.current?.injectJavaScript(`window.__scrollTo(${to.progress}); true;`);
      return;
    }
    patchStory(key, (st) => ({ chapterProgress: { ...(st.chapterProgress ?? {}), [to.chapter]: to.progress } }));
    goChapter(to.chapter);
  };
  const place = { chapter, chapters: story?.chapters ?? 1, progress, page: pageInfo, wordsLeft: left };
  // iOS presents one modal at a time: close the Aa sheet, then open the full panel (docs/ui_rules.md §10.5).
  const openMoreSettings = () => {
    setPanel(null);
    setTimeout(() => setPanel('settings'), 450);
  };
  const openMore = () => story && showActions(readerMenu(story, chapter, { content: data?.content, bookmark: () => bookmark() }), story.title);
  const fg = theme.text;

  if (!key) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top }}>
        <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} color={fg} style={{ margin: 8 }} />
        <Empty icon="help-circle-outline" title="Story not found" message={`“${String(params.id ?? '')}” isn’t a story link this app knows.`} />
      </View>
    );
  }
  const baseUrl = source?.reader.baseUrl ?? 'about:blank';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <StatusBar hidden={!chrome && settings.immersive} style={theme.dark ? 'light' : 'dark'} />
      {error ? (
        <View style={{ flex: 1, paddingTop: insets.top }}>
          <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} color={fg} style={{ margin: 8 }} />
          <ErrorView error={error} onRetry={reload} webUrl={storyUrl(key)} />
        </View>
      ) : !data ? (
        <View style={{ flex: 1, paddingTop: insets.top }}>
          <QuietLoading label={`Loading chapter ${chapter}…`} />
        </View>
      ) : gate.blocked ? (
        <View style={{ flex: 1, paddingTop: insets.top + 56 }}>
          <AdultGateSheet rating={data.story.rating} onContinue={gate.confirm} onAlways={gate.alwaysShow} />
        </View>
      ) : (
        <ReaderWebView
          key={`${key}:${chapter}:${rebuilt?.gen ?? 0}`}
          ref={web}
          userAgent={DESKTOP_USER_AGENT}
          originWhitelist={['*']}
          source={{ html, baseUrl }}
          onMessage={onMessage}
          style={{ flex: 1, backgroundColor: theme.bg }}
          javaScriptEnabled
          // Page mode turns pages in the page itself: the native scroll view stays still (rotating
          // could otherwise leave it zoomed out or scrolled, showing two pages at once).
          scrollEnabled={!settings.paged}
          bounces={!settings.paged}
          showsVerticalScrollIndicator={false}
          decelerationRate="normal"
          allowsLinkPreview={false}
          dataDetectorTypes="none"
          textInteractionEnabled
          onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || (baseUrl !== 'about:blank' && r.url.startsWith(baseUrl) && r.navigationType !== 'click')}
          onContentProcessDidTerminate={rebuildPage}
          onRenderProcessGone={() => rebuildPage()}
        />
      )}

      {/* Kindle-style controls */}
      {kindle && story && !gate.blocked && !error && <KindleFooter place={place} theme={theme} visible={!chrome && settings.showProgress} />}
      {kindle && chrome && story && (
        <KindleTopBar
          title={story.title}
          theme={theme}
          offline={data?.offline}
          onBack={() => router.back()}
          onTitle={() => openStory(key)}
          onAa={() => setPanel('text')}
          onFind={() => setPanel('find')}
          onBookmark={() => bookmark()}
          onMore={openMore}
        />
      )}

      {/* Top bar */}
      {!kindle && chrome && story && (
        <View style={[styles.top, { paddingTop: insets.top + 4, backgroundColor: chromeColor + 'F2', borderColor: theme.muted + '33' }]}>
          <IconButton icon="chevron-back" label="Back" onPress={() => router.back()} color={fg} />
          <Pressable style={{ flex: 1 }} onPress={() => openStory(key)} accessibilityRole="button" accessibilityLabel="Story details">
            <T size={14} weight="700" numberOfLines={1} style={{ color: fg }}>
              {story.title}
            </T>
            <T size={12} numberOfLines={1} style={{ color: theme.muted }}>
              {data?.offline ? '⬇︎ ' : ''}Chapter {chapter} of {story.chapters}
            </T>
          </Pressable>
          <IconButton icon="headset-outline" label="Listen (read aloud)" onPress={toggleListen} color={fg} active={listeningHere && listen.status === 'playing'} />
          <IconButton icon="list" label="Chapters" onPress={() => setPanel('chapters')} color={fg} />
          <IconButton icon="search" label="Find in chapter" onPress={() => setPanel('find')} color={fg} />
          <IconButton
            icon="ellipsis-horizontal"
            label="More"
            color={fg}
            onPress={() => showActions(readerMenu(story, chapter, { content: data?.content, bookmark: () => bookmark() }), story.title)}
          />
        </View>
      )}

      {/* Read-aloud controls (the audiobook player, for this chapter) */}
      {listeningHere && (
        <View style={[styles.tts, { bottom: (chrome ? (kindle ? 150 : 112) : kindle ? 36 : 16) + insets.bottom, backgroundColor: chromeColor, borderColor: theme.muted + '44' }]}>
          <IconButton icon="play-back" label="Previous paragraph" onPress={() => player.skip(-1)} color={fg} size={20} />
          <IconButton
            icon={listen.status === 'playing' || listen.status === 'loading' ? 'pause' : 'play'}
            label={listen.status === 'playing' || listen.status === 'loading' ? 'Pause' : 'Play'}
            onPress={() => player.toggle()}
            color={fg}
            size={24}
          />
          <IconButton icon="play-forward" label="Next paragraph" onPress={() => player.skip(1)} color={fg} size={20} />
          <Pressable style={{ flex: 1 }} onPress={() => router.push({ pathname: '/listen', params: { from: key } })} accessibilityRole="button" accessibilityLabel="Open audiobook player">
            <T size={12} style={{ color: theme.muted }} numberOfLines={1}>
              {listen.status === 'loading' ? 'Loading…' : `Part ${listen.index + 1} / ${listen.total} · ${speedLabel(settings.ttsRate)}`}
            </T>
          </Pressable>
          <IconButton icon="headset-outline" label="Open audiobook player" color={fg} size={20} onPress={() => router.push({ pathname: '/listen', params: { from: key } })} />
          <IconButton icon="close" label="Stop reading aloud" color={fg} size={20} onPress={() => player.stop()} />
        </View>
      )}

      {kindle && chrome && story && !gate.blocked && (
        <KindleBottomPanel
          place={place}
          theme={theme}
          listening={listeningHere && listen.status === 'playing'}
          autoScroll={autoScroll}
          canAutoScroll={!settings.paged}
          onScrub={scrubTo}
          onContents={() => setPanel('chapters')}
          onPrev={() => goChapter(chapter - 1)}
          onNext={() => goChapter(chapter + 1)}
          onListen={toggleListen}
          onAutoScroll={() => setAutoScroll((v) => !v)}
        />
      )}

      {/* Bottom bar */}
      {!kindle && chrome && story && !gate.blocked && (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + 6, backgroundColor: chromeColor + 'F2', borderColor: theme.muted + '33' }]}>
          {settings.showProgress && (
            <View style={styles.progressRow}>
              <T size={11} style={{ color: theme.muted }}>
                {pageInfo ? `Page ${pageInfo.page}/${pageInfo.pages}` : `${Math.round(progress * 100)}%`} · {readingTime(left)} left in chapter
              </T>
              <T size={11} style={{ color: theme.muted }}>
                Story {storyPct.toFixed(0)}%
              </T>
            </View>
          )}
          <Slider
            style={{ marginHorizontal: 8, height: 28 }}
            minimumValue={0}
            maximumValue={1}
            value={progress}
            minimumTrackTintColor={theme.link}
            maximumTrackTintColor={theme.muted + '55'}
            thumbTintColor={theme.link}
            onSlidingComplete={(v) => web.current?.injectJavaScript(`window.__scrollTo(${v}); true;`)}
            accessibilityLabel="Chapter position"
          />
          <View style={styles.controls}>
            <IconButton icon="chevron-back-circle-outline" label="Previous chapter" disabled={chapter <= 1} onPress={() => goChapter(chapter - 1)} color={fg} size={28} />
            <IconButton
              icon={listeningHere && listen.status === 'playing' ? 'volume-high' : 'headset-outline'}
              label="Listen (read aloud)"
              onPress={toggleListen}
              color={fg}
              active={listeningHere && listen.status === 'playing'}
            />
            <IconButton icon={autoScroll ? 'pause-circle-outline' : 'arrow-down-circle-outline'} label="Auto-scroll" disabled={settings.paged} onPress={() => setAutoScroll((v) => !v)} color={fg} />
            <IconButton icon="bookmark-outline" label="Bookmark" onPress={() => bookmark()} color={fg} />
            <IconButton icon="text" label="Reading settings" onPress={() => setPanel('settings')} color={fg} />
            <IconButton icon="chevron-forward-circle-outline" label="Next chapter" disabled={chapter >= story.chapters} onPress={() => goChapter(chapter + 1)} color={fg} size={28} />
          </View>
        </View>
      )}

      {/* Find bar */}
      {panel === 'find' && (
        <View style={[styles.find, { top: insets.top + 56, backgroundColor: chromeColor, borderColor: theme.muted + '44' }]}>
          <TextInput
            // Come for a line already found: no keyboard over it.
            autoFocus={!findQuery}
            value={findQuery}
            onChangeText={(q) => {
              setFindQuery(q);
              // One letter can be thousands of matches: looked for when typing pauses.
              clearTimeout(findTimer.current);
              findTimer.current = setTimeout(() => find(q), q ? 200 : 0);
            }}
            placeholder="Find in chapter"
            placeholderTextColor={theme.muted}
            style={{ flex: 1, color: fg, fontSize: 16, paddingVertical: 8 }}
            returnKeyType="search"
            onSubmitEditing={() => find(findQuery)}
          />
          <T size={12} style={{ color: theme.muted }}>
            {findInfo.count ? `${findInfo.index}/${findInfo.count}` : findQuery ? '0' : ''}
          </T>
          <IconButton icon="chevron-up" label="Previous match" color={fg} onPress={() => find(findQuery, -1)} />
          <IconButton icon="chevron-down" label="Next match" color={fg} onPress={() => find(findQuery)} />
          <IconButton
            icon="close"
            label="Close find"
            color={fg}
            onPress={() => {
              setPanel(null);
              setFindQuery('');
              find('');
            }}
          />
        </View>
      )}

      {story && (
        <ChapterPanel
          visible={panel === 'chapters'}
          story={story}
          current={chapter}
          readSet={new Set(lib?.readChapters ?? [])}
          onPick={goChapter}
          onClose={() => setPanel(null)}
        />
      )}
      <SettingsPanel visible={panel === 'settings'} onClose={() => setPanel(null)} />
      {kindle && <KindleTextSheet visible={panel === 'text'} current={theme} onClose={() => setPanel(null)} onMore={openMoreSettings} />}
    </View>
  );
}

/**
 * "Loading chapter…" only when loading takes a moment: a chapter on the phone opens in a blink, and
 * a spinner flashing between pages is what makes turning into the next chapter feel slow.
 */
function QuietLoading({ label }: { label: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 400);
    return () => clearTimeout(t);
  }, []);
  return show ? <Loading label={label} /> : null;
}

function ChapterPanel({
  visible,
  story,
  current,
  readSet,
  onPick,
  onClose,
}: {
  visible: boolean;
  story: StoryInfo;
  current: number;
  readSet: Set<number>;
  onPick: (n: number) => void;
  onClose: () => void;
}) {
  const theme = useReaderTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: theme.chrome, paddingBottom: insets.bottom, maxHeight: '75%' }]}>
        <T size={16} weight="700" style={{ color: theme.text, padding: 16 }}>
          {story.chapters} chapters
        </T>
        <FlatList
          data={story.chapterList}
          keyExtractor={(c) => String(c.number)}
          initialScrollIndex={Math.max(0, Math.min(current - 3, story.chapterList.length - 1))}
          getItemLayout={(_, i) => ({ length: 48, offset: 48 * i, index: i })}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => onPick(item.number)}
              style={[styles.chRow, item.number === current && { backgroundColor: theme.highlight }]}
              accessibilityRole="button"
            >
              <T size={13} style={{ color: theme.muted, width: 36 }}>
                {item.number}
              </T>
              <T size={15} numberOfLines={1} style={{ flex: 1, color: readSet.has(item.number) && item.number !== current ? theme.muted : theme.text }}>
                {item.title}
              </T>
              {readSet.has(item.number) && <Ionicons name="checkmark" size={16} color={theme.muted} />}
            </Pressable>
          )}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16 },
  controls: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingHorizontal: 8 },
  tts: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 14,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 4,
  },
  find: {
    position: 'absolute',
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 12,
    paddingLeft: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { borderTopLeftRadius: 18, borderTopRightRadius: 18, width: '100%', maxWidth: 680, alignSelf: 'center' },
  chRow: { flexDirection: 'row', alignItems: 'center', height: 48, paddingHorizontal: 16, gap: 6 },
  setRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  swatch: { width: 64, height: 64, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  fontChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
});
