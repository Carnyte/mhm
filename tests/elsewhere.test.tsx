// "Find on another site": one search per site and per tap; what would go along is said before anything
// changes; then the place, marks, bookmarks, collections and listening place are in the matching chapters of
// the other copy, and the story here has lost nothing. AO3 answers from the synthetic fixtures.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/net/http', () => require('./helpers/fakeAo3').httpModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const mockListen = jest.fn();
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn(), copyListenPosition: (...a: unknown[]) => mockListen(...a) }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));
jest.mock('../src/components/ui', () => ({ ...jest.requireActual('../src/components/ui'), haptic: jest.fn() }));
jest.mock('../src/net/images', () => ({ useImage: () => null }));
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true }, Stack: { Screen: () => null }, useLocalSearchParams: () => mockParams.current }));

import { router } from 'expo-router';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ElsewhereScreen from '../src/app/elsewhere';
import { storyPageMenu } from '../src/features/actions';
import { invalidate } from '../src/hooks/useQuery';
import { infoFromLibrary } from '../src/sources/meta';
import { libraryStore, type LibraryStory } from '../src/state/library';
import { DEFAULT_SOURCES, updateSettings, updateSource } from '../src/state/settings';
import { fixture, on, requests, resetFake } from './helpers/fakeAo3';

jest.setTimeout(30_000);

const AO3 = 'https://archiveofourown.org';
let title = '';
let ao3Chapters: string[] = [];
const FFN = 'ffn:12' as const;

/** The same story on FanFiction.net, without the other copy's first chapter: everything sits one earlier. */
const ffnStory = (extra: Partial<LibraryStory> = {}): LibraryStory =>
  ({ key: FFN, source: 'ffn', remoteId: '12', id: 12, title, summary: '', genres: [], chapters: 2, words: 10, stats: {}, complete: false, inLibrary: true, addedAt: 1, chapterTitles: ['2. Rain on the Quay', '3. Fog'], lastReadAt: 500, lastChapter: 2, lastProgress: 0.4, readChapters: [1], chapterProgress: { 1: 1, 2: 0.4 }, ...extra }) as LibraryStory;

let tree: ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map((t) => [t.props.children].flat(3).join(''));
const buttons = (t: string) => tree.root.findAll((n) => n.props.title === t && !!n.props.onPress && typeof n.type !== 'string');
const settle = async () => {
  for (let i = 0; i < 15; i++) await act(async () => new Promise((r) => setTimeout(r, 2)));
};
const press = async (t: string, i = 0) => {
  if (!buttons(t)[i]) throw new Error(`No button "${t}": ${texts().join(' | ')}`);
  await act(async () => buttons(t)[i].props.onPress());
  await settle();
};
const show = async (id: string) => {
  mockParams.current = { id };
  await act(async () => {
    tree = create(<ElsewhereScreen />);
  });
  await settle();
};
const work = () => {
  const html = fixture('work_multi_ch1.html');
  let n = 0;
  const names = ['A Letter', 'Rain on the Quay', 'Fog'];
  // The chapter menu, with names of our own for its first three.
  return html.replace(/(<option[^>]*value="\d+">)(\d+)\. [^<]*/g, (m, tag, num) => (n < names.length ? `${tag}${num}. ${names[n++]}` : m));
};

beforeEach(() => {
  jest.clearAllMocks();
  resetFake();
  invalidate('');
  updateSettings({ look: 'kindle', excludedFandoms: [], sources: DEFAULT_SOURCES });
  title = fixture('search_by_ids.html').match(/<a href="\/works\/3171550">([^<]+)<\/a>/)![1].trim();
  on(/works\/search/, fixture('search_by_ids.html'));
  on(/\/works\/3171550\?view_adult=true$/, { url: `${AO3}/works/3171550/chapters/6887378?view_adult=true`, text: work() });
  ao3Chapters = [...work().matchAll(/<option[^>]*value="(\d+)">/g)].map((m) => m[1]);
  libraryStore.set({
    stories: { [FFN]: ffnStory() },
    bookmarks: [{ id: 'b', storyKey: FFN, storyId: 12, storyTitle: title, chapter: 1, progress: 0.3, note: 'here', createdAt: 77 }],
    collections: [{ id: 'c', name: 'Best', storyKeys: [FFN], createdAt: 1 }],
    authors: {},
    drafts: [],
    searches: [],
  });
});
afterEach(() => act(() => tree?.unmount()));

it('searches by title once, best match first, and only again on a tap', async () => {
  await show(FFN);
  expect(requests).toHaveLength(1);
  expect(decodeURIComponent(requests[0].url)).toMatch(/work_search\[title\]=/);
  expect(requests[0].url).not.toMatch(/work_search%5Bquery%5D/);
  expect(texts().find((t) => t.startsWith('Same title'))).toBeDefined();
  // Its own site isn't asked, and typing asks nothing.
  act(() => tree.root.findByType(TextInput).props.onChangeText('Another name'));
  await settle();
  expect(requests).toHaveLength(1);
  await press('Search');
  expect(requests).toHaveLength(2);
  expect(requests[1].url).toContain('Another+name');
});

it('says what goes where, then brings the place over and leaves the story as it was', async () => {
  const before = libraryStore.get();
  await show(FFN);
  await press('Bring my place');
  // The work's page and its chapter dates, as opening its story page asks for (and finds them ready afterwards).
  expect(requests).toHaveLength(3);
  expect(texts()).toContain('Chapter 2, “3. Fog” → Chapter 3, “Fog”');
  expect(libraryStore.get()).toBe(before);

  await press('Bring my place over');
  const st = libraryStore.get();
  expect(st.stories['ao3:3171550']).toMatchObject({ inLibrary: true, lastReadAt: 500, lastChapter: 3, lastProgress: 0.4, readChapters: [2], chapterProgress: { 2: 1, 3: 0.4 }, chapterIds: ao3Chapters });
  expect(st.stories['ao3:3171550'].downloadedChapters).toBeUndefined();
  expect(st.stories[FFN]).toEqual(before.stories[FFN]);
  const copy = st.bookmarks.find((b) => b.storyKey === 'ao3:3171550');
  expect(copy).toMatchObject({ chapter: 2, progress: 0.3, note: 'here', createdAt: 77 });
  expect(copy).not.toHaveProperty('storyId');
  expect(st.bookmarks.filter((b) => b.storyKey === FFN)).toEqual(before.bookmarks);
  expect(st.collections[0].storyKeys).toEqual([FFN, 'ao3:3171550']);
  expect(mockListen).toHaveBeenCalledWith(FFN, 'ao3:3171550', expect.objectContaining({ moves: { 1: 2, 2: 3 } }));

  // The old copy leaves the library only when asked, and keeps its history.
  await press('Remove the FFN copy from library');
  expect(libraryStore.get().stories[FFN]).toMatchObject({ inLibrary: false, lastChapter: 2 });
  await press('Open it on AO3');
  expect(router.push).toHaveBeenCalled();
  expect(requests).toHaveLength(3);
});

it('a copy read later keeps its place; doing it twice adds nothing twice', async () => {
  await show(FFN);
  await press('Bring my place');
  await press('Bring my place over');
  act(() => tree.unmount());
  libraryStore.set((st) => ({ ...st, stories: { ...st.stories, 'ao3:3171550': { ...st.stories['ao3:3171550'], lastReadAt: 900, lastChapter: 1, lastProgress: 0.9 } } }));
  await show(FFN);
  await press('Bring my place');
  expect(texts().join()).toContain('keeps its own place');
  await press('Bring my place over');
  const st = libraryStore.get();
  expect(st.stories['ao3:3171550']).toMatchObject({ lastReadAt: 900, lastChapter: 1, lastProgress: 0.9 });
  expect(st.bookmarks).toHaveLength(2);
  expect(st.collections[0].storyKeys).toHaveLength(2);
});

it('is in the story menu only when there’s another site to search', async () => {
  const labels = () => storyPageMenu(infoFromLibrary(ffnStory())).map((a) => a.label);
  expect(labels()).toContain('Find on another site');
  updateSource('ao3', { enabled: false });
  expect(labels()).not.toContain('Find on another site');
  await show(FFN);
  expect(texts()).toContain('No other site to search');
  expect(requests).toEqual([]);
});

it('a site in trouble says so, and nothing changes', async () => {
  resetFake();
  on(/works\/search/, { status: 503, text: '<html><body>busy</body></html>' });
  const before = libraryStore.get();
  await show(FFN);
  expect(buttons('Bring my place')).toHaveLength(0);
  expect(texts().join(' ')).toMatch(/AO3/);
  expect(libraryStore.get()).toBe(before);
});
