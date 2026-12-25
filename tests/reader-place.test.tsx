// Leaving the reader never loses the place that was saved: before a chapter has loaded (a slow or
// failed request, no connection) there is no place to record, so nothing is written; a chapter that
// was only being opened isn't marked as read either.

import { chapterRows, mem } from './helpers/memoryKv';

const mockWeb: { props: Record<string, any> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('../src/components/ReaderWebView', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  const ReaderWebView = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (s: string) => mockWeb.injected.push(s) }));
    return null;
  });
  return { ReaderWebView };
});
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('@expo/vector-icons/Ionicons', () => () => null);
jest.mock('@react-native-community/slider', () => () => null);
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: jest.fn(async () => {}), deactivateKeepAwake: jest.fn() }));
jest.mock('expo-brightness', () => ({ getBrightnessAsync: jest.fn(async () => 0.5), setBrightnessAsync: jest.fn(async () => {}) }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('../src/audio/player', () => ({
  stop: jest.fn(),
  start: jest.fn(),
  toggle: jest.fn(),
  skip: jest.fn(),
  forgetListenPosition: jest.fn(),
  playerLanguage: () => 'en',
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  usePlayer: (sel: (p: unknown) => unknown) => sel({ status: 'idle', segments: [], index: 0, chapter: 1 }),
}));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));
const mockBlur: { now?: () => void } = {};
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: jest.fn(() => true) },
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams.current,
  // In front until it's taken down, or `mockBlur` says another screen came over it.
  useFocusEffect: (fn: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, react-hooks/rules-of-hooks, react-hooks/exhaustive-deps
    require('react').useEffect(() => {
      const off = fn();
      mockBlur.now = () => off?.();
      return () => off?.();
    }, [fn]);
  },
  usePathname: () => '/read',
}));

// FanFiction.net's story request, answered by hand.
const mockSite: { answer: ((id: number, ch: number) => Promise<unknown>) | null } = { answer: null };
jest.mock('../src/ffn/api', () => ({
  ...jest.requireActual('../src/ffn/api'),
  getStory: (id: number, ch: number) => mockSite.answer!(id, ch),
}));

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ReaderScreen from '../src/app/read/[id]';
import { takePrefetched } from '../src/features/chapters';
import { appendClip, commitClip } from '../src/features/clips';
import type { ImportedBook } from '../src/import/types';
import { libraryStore, patchStory, recordReading, upsertStory } from '../src/state/library';
import { noteSkin, setSkinOn } from '../src/sources/ao3/skins';
import { clearStats, statsStore } from '../src/state/stats';
import { DEFAULT_READER, updateSettings, updateSource } from '../src/state/settings';

jest.setTimeout(30_000);

const KEY = 'ffn:7' as const;
let tree: ReactTestRenderer;
const settle = async () => {
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
};
const post = (m: object) => act(() => mockWeb.props!.onMessage({ nativeEvent: { data: JSON.stringify(m) } }));
const page = (id: number, ch: number) => ({
  id,
  title: 'Story',
  author: { id: 3, name: 'Writer' },
  summary: '',
  genres: [],
  chapters: 4,
  words: 100,
  reviews: 0,
  favs: 0,
  follows: 0,
  complete: false,
  meta: '',
  chapterList: [1, 2, 3, 4].map((n) => ({ number: n, title: `Part ${n}` })),
  breadcrumbs: [],
  currentChapter: ch,
  chapterHtml: `<p>Chapter ${ch} text</p>`,
});
const story = () => libraryStore.get().stories[KEY]!;
const open = async (ch: string) => {
  mockParams.current = { id: KEY, ch };
  await act(async () => {
    tree = create(<ReaderScreen />);
  });
  await settle();
};

beforeEach(() => {
  mem.clear();
  chapterRows.clear();
  // What the test before fetched ahead.
  for (const n of [1, 2, 3, 4]) takePrefetched(KEY, n);
  mockWeb.props = null;
  updateSettings({ look: 'kindle', reader: { ...DEFAULT_READER } });
  libraryStore.set({ stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
  upsertStory(page(7, 1) as never, { inLibrary: true, lastReadAt: 1000, lastChapter: 3, lastProgress: 0.6, chapterProgress: { 3: 0.6 }, readChapters: [1, 2] });
});

describe('leaving the reader before the chapter is there', () => {
  it('keeps the saved place when the chapter was still loading', async () => {
    mockSite.answer = () => new Promise(() => {});
    await open('3');
    act(() => tree.unmount());
    expect(story()).toMatchObject({ lastChapter: 3, lastProgress: 0.6, chapterProgress: { 3: 0.6 }, lastReadAt: 1000 });
  });

  it('keeps the saved place when the chapter couldn’t be loaded', async () => {
    mockSite.answer = () => Promise.reject(new Error('offline'));
    await open('3');
    act(() => tree.unmount());
    expect(story()).toMatchObject({ lastChapter: 3, lastProgress: 0.6, chapterProgress: { 3: 0.6 }, lastReadAt: 1000 });
  });

  it('doesn’t mark the next chapter as read when it was left while opening', async () => {
    mockSite.answer = (id, ch) => (ch === 4 ? new Promise(() => {}) : Promise.resolve(page(id, ch)));
    await open('3');
    post({ type: 'progress', p: 1, page: null });
    post({ type: 'next' });
    await settle();
    act(() => tree.unmount());
    expect(story().readChapters).toEqual([1, 2, 3]);
    expect(story().chapterProgress?.[4]).toBeUndefined();
    expect(story()).toMatchObject({ lastChapter: 3, lastProgress: 1 });
  });

  it('still records the place of a chapter that did load', async () => {
    mockSite.answer = (id, ch) => Promise.resolve(page(id, ch));
    await open('3');
    post({ type: 'progress', p: 0.8, page: null });
    act(() => tree.unmount());
    expect(story()).toMatchObject({ lastChapter: 3, lastProgress: 0.8, chapterProgress: { 3: 0.8 } });
  });
});

describe('what else the reader keeps', () => {
  it('counts the time and words read while the chapter is on screen', async () => {
    const day = () => Object.values(statsStore.get())[0];
    clearStats();
    const text = Array.from({ length: 1000 }, () => 'word').join(' ');
    mockSite.answer = (id, ch) => Promise.resolve({ ...page(id, ch), chapterHtml: `<p>${text}</p>` });
    const clock = jest.spyOn(Date, 'now');
    const start = Date.now();
    clock.mockImplementation(() => start);
    await open('4');
    expect(day()).toBeUndefined();
    clock.mockImplementation(() => start + 60_000);
    post({ type: 'progress', p: 0.25, page: null });
    clock.mockImplementation(() => start + 90_000);
    act(() => tree.unmount());
    clock.mockRestore();
    expect(day()).toMatchObject({ read: 90_000, words: 250, listen: 0, stories: { [KEY]: 90_000 } });
  });

  it('goes to the words it was opened for, once', async () => {
    mockSite.answer = (id, ch) => Promise.resolve(page(id, ch));
    mockWeb.injected = [];
    mockParams.current = { id: KEY, ch: '2', find: 'Chapter 2' };
    await act(async () => {
      tree = create(<ReaderScreen />);
    });
    await settle();
    const finds = () => mockWeb.injected.filter((s) => s.includes('window.__find("Chapter 2", 1)'));
    expect(finds()).toHaveLength(0);
    post({ type: 'ready' });
    post({ type: 'ready' });
    expect(finds()).toHaveLength(1);
    // Come for a line already found: no keyboard over it. Closed and opened again to type: with one.
    const field = () => tree.root.findAll((n) => n.props.placeholder === 'Find in chapter')[0];
    expect(field().props.autoFocus).toBe(false);
    const press = (label: string) => act(() => tree.root.findAll((n) => n.props.accessibilityLabel === label && !!n.props.onPress)[0].props.onPress());
    press('Close find');
    post({ type: 'tap', zone: 'center' });
    press('Find in chapter');
    expect(field().props.autoFocus).toBe(true);
    act(() => tree.unmount());
  });
});

describe('switching the creator’s style on while reading (AO3)', () => {
  it('builds the page again at the same place', async () => {
    updateSource('ao3', { askAdult: false });
    upsertStory({ key: 'ao3:5', source: 'ao3', remoteId: '5', title: 'Work', summary: '', genres: [], chapters: 1, words: 9, stats: {}, complete: true, inLibrary: false, addedAt: 1 } as never, { inLibrary: true, downloaded: true });
    chapterRows.set('ao3:5#1', { html: '<p class="txt">x</p>' });
    noteSkin('5', '#workskin .txt{color:#123}');
    mockParams.current = { id: 'ao3:5', ch: '1' };
    await act(async () => {
      tree = create(<ReaderScreen />);
    });
    await settle();
    expect(mockWeb.props!.source.html).not.toContain('color:#123');
    post({ type: 'ready' });
    post({ type: 'progress', p: 0.42, page: null });
    act(() => setSkinOn('5', true));
    await settle();
    expect(mockWeb.props!.source.html).toContain('#text .txt{color:#123}');
    expect(mockWeb.props!.source.html).toContain('"progress":0.42');
    act(() => tree.unmount());
    expect(libraryStore.get().stories['ao3:5']).toMatchObject({ lastProgress: 0.42 });
  });
});

describe('a story that changes while it’s being read', () => {
  const book = (n: number): ImportedBook => ({ kind: 'html', generator: 'clip', title: 'Tale', authors: [], words: 5, chapters: [{ title: `Chapter ${n}`, html: `<p>text of ${n}</p>`, words: 5 }], images: [], warnings: [] });
  const url = (n: number) => `https://x.example/${n}`;

  it('keeps every chapter clipped meanwhile: the reader never puts the record back to what it was', async () => {
    const key = await commitClip(book(1), { url: url(1) });
    mockParams.current = { id: key, ch: '1' };
    await act(async () => {
      tree = create(<ReaderScreen />);
    });
    await settle();
    await act(async () => void (await appendClip(key, book(2), url(2))));
    post({ type: 'progress', p: 0.3, page: null });
    act(() => mockBlur.now!());
    post({ type: 'progress', p: 0.99, page: null });
    await act(async () => void (await appendClip(key, book(3), url(3))));
    act(() => tree.unmount());
    expect(libraryStore.get().stories[key]).toMatchObject({ chapters: 3, chapterTitles: ['Chapter 1', 'Chapter 2', 'Chapter 3'], chapterProgress: { 1: 0.99 } });
    expect([1, 2, 3].map((n) => chapterRows.get(`${key}#${n}`)?.html)).toEqual(['<p>text of 1</p>', '<p>text of 2</p>', '<p>text of 3</p>']);
  });

  it('no screen’s older copy takes chapters away from a story that’s only on the phone', async () => {
    const key = await commitClip(book(1), { url: url(1) });
    const old = libraryStore.get().stories[key]!;
    await appendClip(key, book(2), url(2));
    recordReading(old, 1, 0.5);
    upsertStory(old, { followed: true });
    expect(libraryStore.get().stories[key]).toMatchObject({ chapters: 2, lastProgress: 0.5, followed: true });
  });

  it('a chapter fetched ahead doesn’t take back what an update check found since', async () => {
    mockSite.answer = (id, ch) => Promise.resolve(page(id, ch));
    await open('3');
    act(() => patchStory(KEY, { chapters: 5, chapterTitles: ['1', '2', '3', '4', '5'].map((n) => `Part ${n}`) }));
    post({ type: 'next' });
    await settle();
    expect(mockWeb.props!.source.html).toContain('Chapter 4 text');
    expect(mockWeb.props!.source.html).toContain('id="next"');
    post({ type: 'progress', p: 0.2, page: null });
    act(() => tree.unmount());
    expect(story()).toMatchObject({ chapters: 5, lastChapter: 4 });
  });

  it('writes a waiting place before another screen comes on top, and then leaves it alone', async () => {
    mockSite.answer = (id, ch) => Promise.resolve(page(id, ch));
    await open('3');
    post({ type: 'progress', p: 0.1, page: null });
    post({ type: 'progress', p: 0.2, page: null });
    expect(story().lastProgress).toBe(0.1);
    act(() => mockBlur.now!());
    expect(story().lastProgress).toBe(0.2);
    act(() => tree.unmount());
  });
});
