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
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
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
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), navigate: jest.fn(), canGoBack: jest.fn(() => true) },
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams.current,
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
import { libraryStore, upsertStory } from '../src/state/library';
import { noteSkin, setSkinOn } from '../src/sources/ao3/skins';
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
