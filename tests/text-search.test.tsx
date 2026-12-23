// "Search inside stories": a line found whatever quotes, case, markup or line breaks are in it, with its
// place; many chapters in small steps; and the screen from typing to the reader.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Stack: { Screen: () => null }, useLocalSearchParams: () => mockParams.current }));

import { router } from 'expo-router';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import FindTextScreen from '../src/app/find-text';
import { chapterStore } from '../src/db/kv';
import { cleanQuery, findInChapter, fold, likePattern, MAX_HITS, searchText, tooShort, type TextHit } from '../src/features/textSearch';
import { libraryStore, type LibraryStory } from '../src/state/library';
import { chapterRows } from './helpers/memoryKv';

const story = (key: string, title: string) => ({ key, source: key.split(':')[0], remoteId: key.split(':')[1], title, summary: '', genres: [], chapters: 9, words: 1, stats: {}, complete: true, inLibrary: true, addedAt: 1 }) as unknown as LibraryStory;
const find = (html: string, q: string) => findInChapter(html, cleanQuery(q));

beforeEach(() => {
  jest.clearAllMocks();
  chapterRows.clear();
  libraryStore.set({ stories: { 'ao3:1': story('ao3:1', 'Lanterns'), 'local:b': story('local:b', 'Boats') }, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
});

describe('finding a line', () => {
  it('sees through quotes, case, markup and line breaks', () => {
    const html = '<p>First, a word or two.</p><p>“I don’t <em>know</em>,” she\nsaid &amp; left.</p><p>I DON’T KNOW.</p>';
    const hit = find(html, `i don't know`)!;
    expect(hit).toMatchObject({ count: 2, match: 'I don’t know' });
    expect(hit.before + hit.match + hit.after).toBe('First, a word or two. “I don’t know,” she said & left. I DON’T KNOW.');
    expect(find(html, '"I don\'t know," she said & left')).toBeDefined();
    expect(find(html, 'I do know')).toBeUndefined();
    // Markup isn't text.
    expect(find('<p class="lantern">x</p>', 'lantern')).toBeUndefined();
  });

  it('gives whole words around it and where it is', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    const hit = find(`<p>${words}</p>`, 'word200')!;
    expect(hit.before).toMatch(/^…word\d+ /);
    expect(hit.after).toMatch(/ word\d+…$/);
    expect(hit.place).toBeCloseTo(0.5, 1);
  });

  it('keeps places right where lower case is longer', () => {
    expect(fold('İstanbul')).toHaveLength(8);
    expect(find('<p>İİİ ÉTÉ été</p>', 'été')).toMatchObject({ count: 2, match: 'ÉTÉ' });
  });

  it('asks the database for the longest plain word, or one with wildcards', () => {
    expect(likePattern("I don't remember 100% of it")).toBe('%remember%');
    expect(likePattern('Ночь')).toBe('%____%');
    expect(likePattern('夜の港')).toBe('%夜の港%');
    expect(['a', ' ', '夜', 'ab'].map(tooShort)).toEqual([true, true, false, false]);
  });
});

describe('looking through the stories', () => {
  const run = async (q: string, ctrl = new AbortController(), each?: () => void) => {
    const hits: TextHit[] = [];
    const done = await searchText(q, (h) => (hits.push(...h), each?.()), ctrl.signal);
    return { hits, done };
  };

  it('goes through every saved chapter in steps, only of stories that are here, up to a limit', async () => {
    for (let n = 1; n <= 30; n++) chapterRows.set(`ao3:1#${n}`, { html: `<p>${n % 2 ? 'the lantern' : 'dark'}</p>` });
    chapterRows.set('local:b#2', { html: '<p>A Lantern!</p>' });
    chapterRows.set('ffn:9#1', { html: '<p>lantern of a story that isn’t here</p>' });
    const { hits, done } = await run('lantern');
    expect(done).toEqual({ hits: 16, more: false });
    expect(hits.map((h) => `${h.story.key}#${h.chapter}`)).toEqual([...Array.from({ length: 15 }, (_, i) => `ao3:1#${2 * i + 1}`), 'local:b#2']);
    for (let n = 1; n <= MAX_HITS + 20; n++) chapterRows.set(`ao3:1#${n}`, { html: '<p>lantern</p>' });
    expect((await run('lantern')).done).toEqual({ hits: MAX_HITS, more: true });
    const ctrl = new AbortController();
    expect((await run('lantern', ctrl, () => ctrl.abort())).hits.length).toBeLessThan(20);
    const spy = jest.spyOn(chapterStore, 'findLike');
    await run('x');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('the screen', () => {
  let tree: ReactTestRenderer;
  const texts = () => tree.root.findAllByType(Text).map((t) => [t.props.children].flat(3).filter((x) => typeof x === 'string' || typeof x === 'number').join(''));
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
  afterEach(() => act(() => tree.unmount()));

  it('searches on submit, shows lines by story and opens the reader there', async () => {
    chapterRows.set('ao3:1#3', { html: '<p>Before it all.</p><p>The lantern went out. Another lantern.</p>' });
    mockParams.current = {};
    await act(async () => {
      tree = create(<FindTextScreen />);
    });
    act(() => tree.root.findByType(TextInput).props.onChangeText('LANTERN went'));
    await settle();
    expect(texts()).not.toContain('Lanterns');
    await act(async () => tree.root.findByType(TextInput).props.onSubmitEditing());
    await settle();
    expect(texts()).toEqual(expect.arrayContaining(['Lanterns', 'Chapter 3', 'lantern went', 'In 1 chapter of 1 story']));
    act(() => tree.root.findAll((n) => n.props.accessibilityRole === 'button' && !!n.props.onPress && typeof n.type !== 'string').pop()!.props.onPress());
    expect(router.push).toHaveBeenCalledWith({ pathname: '/read/[id]', params: { id: 'ao3:1', ch: '3', find: 'lantern went' } });
    expect(libraryStore.get().stories['ao3:1'].chapterProgress![3]).toBeGreaterThan(0.2);
    // Another query: the last one's lines are gone.
    act(() => tree.root.findByType(TextInput).props.onChangeText('nowhere'));
    await act(async () => tree.root.findByType(TextInput).props.onSubmitEditing());
    await settle();
    expect(texts()).toContain('Not in your stories');
    expect(texts()).not.toContain('Lanterns');
  });

  it('starts by itself with the words the Library was searched for', async () => {
    chapterRows.set('local:b#1', { html: '<p>Paper boats.</p>' });
    mockParams.current = { q: 'paper boats' };
    await act(async () => {
      tree = create(<FindTextScreen />);
    });
    await settle();
    expect(texts()).toContain('Paper boats');
  });
});
