// "All" in Search (POL-1): one request to each site and only on submit, results by site plus the
// library's own matches, a failing site keeps to its section, hidden fandoms stay hidden by each
// site's rule, and "More on …" is that site's own search.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/net/http', () => require('./helpers/fakeAo3').httpModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn() }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));
jest.mock('../src/net/images', () => ({ useImage: () => null }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() }, Stack: { Screen: () => null }, useLocalSearchParams: () => ({}) }));
const mockFfn = jest.fn();
jest.mock('../src/ffn/api', () => ({ ...jest.requireActual('../src/ffn/api'), search: (p: unknown) => mockFfn(p) }));

import { router } from 'expo-router';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import SearchScreen from '../src/app/(tabs)/search';
import { invalidate } from '../src/hooks/useQuery';
import { libraryStore } from '../src/state/library';
import { DEFAULT_SOURCES, settingsStore, updateSettings, updateSource } from '../src/state/settings';
import { fixture, on, requests, resetFake } from './helpers/fakeAo3';

const ffnStory = (id: number, title: string, fandom = 'Lorem') => ({ id, title, fandom, summary: '', genres: [], chapters: 2, words: 10, reviews: 0, favs: 0, follows: 0, complete: false, meta: '' });
const ffnPage = (stories: unknown[]) => ({ type: 'story', stories, writers: [], groups: [], page: { page: 1, lastPage: 9, totalLabel: '1,234' }, facets: [] });

let tree: ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
const button = (title: string) => tree.root.findAll((n) => n.props.title === title && !!n.props.onPress && typeof n.type !== 'string')[0];
const settle = async () => {
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 2)));
};
const submit = async (words: string) => {
  act(() => tree.root.findByType(TextInput).props.onChangeText(words));
  await act(async () => tree.root.findByType(TextInput).props.onSubmitEditing());
  await settle();
};

beforeEach(async () => {
  jest.clearAllMocks();
  resetFake();
  invalidate('');
  libraryStore.set({ stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
  updateSettings({ look: 'kindle', searchScope: undefined, excludedFandoms: [], sources: DEFAULT_SOURCES });
  mockFfn.mockResolvedValue(ffnPage([1, 2, 3, 4, 5].map((n) => ffnStory(n, `Lighthouse ${n}`)).concat(ffnStory(6, 'Hidden one', 'Ipsum & Dolor'))));
  on(/works\/search/, fixture('search_by_ids.html'));
  await act(async () => {
    tree = create(<SearchScreen />);
  });
});
afterEach(() => act(() => tree.unmount()));

describe('searching every site at once', () => {
  it('asks each site once, on submit only, and the library not at all', async () => {
    const s = { key: 'local:a', source: 'local', remoteId: 'a', title: 'My Lighthouse', summary: '', genres: [], chapters: 1, words: 5, stats: {}, complete: true, inLibrary: true, addedAt: 1 } as never;
    act(() => libraryStore.set((st) => ({ ...st, stories: { 'local:a': s } })));
    act(() => tree.root.findByType(TextInput).props.onChangeText('lightho'));
    await settle();
    expect(mockFfn).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    await submit('lighthouse');
    expect(mockFfn.mock.calls).toEqual([[{ keywords: 'lighthouse', type: 'story', page: 1 }]]);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain('lighthouse');
    expect(texts()).toEqual(expect.arrayContaining(['In your library', 'My Lighthouse', 'FanFiction.net', '1,234', 'AO3', 'Lighthouse 4']));
    // The first few; the rest on a tap, with no new request.
    expect(texts()).not.toContain('Lighthouse 5');
    act(() => button('Show all 6').props.onPress());
    expect(texts()).toContain('Lighthouse 5');
    expect(mockFfn).toHaveBeenCalledTimes(1);
  });

  it('hides fandoms by each site’s rule', async () => {
    act(() => updateSettings({ excludedFandoms: ['Dolor'] }));
    await submit('x');
    act(() => button('Show all 5').props.onPress());
    expect(texts()).not.toContain('Hidden one');
  });

  it('a site that fails says so in its own section', async () => {
    mockFfn.mockRejectedValue(new Error('FanFiction.net is napping.'));
    await submit('lighthouse');
    expect(texts()).toContain('FanFiction.net is napping.');
    expect(button('More on AO3')).toBeDefined();
  });

  it('"More on …" opens that site’s own search', async () => {
    await submit('lighthouse');
    act(() => button('More on AO3').props.onPress());
    expect(router.push).toHaveBeenCalledWith({ pathname: '/ao3/works', params: { q: '{"query":"lighthouse"}' } });
    await act(async () => button('More on FanFiction.net').props.onPress());
    await settle();
    expect(settingsStore.get().searchScope).toBe('ffn');
    expect(mockFfn).toHaveBeenLastCalledWith(expect.objectContaining({ keywords: 'lighthouse', type: 'story' }));
    expect(texts()).toContain('Writers');
  });

  it('isn’t offered when only one site is on, whatever was picked before', async () => {
    act(() => {
      updateSettings({ searchScope: 'all' });
      updateSource('ao3', { enabled: false });
    });
    expect(texts()).not.toContain('All');
    await submit('lighthouse');
    expect(requests).toEqual([]);
    expect(mockFfn).toHaveBeenCalledTimes(1);
  });
});
