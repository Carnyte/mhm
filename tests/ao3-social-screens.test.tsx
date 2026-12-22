// AO3's social screens (P6): writing a comment keeps the text until AO3 has it, the buttons follow
// what AO3 said, visitors are sent to the login where AO3 needs one, and the lists show as cards.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/net/http', () => require('./helpers/fakeAo3').httpModule());
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn() }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));
jest.mock('../src/net/images', () => ({ useImage: () => null }));
const mockParams: { current: Record<string, string> } = { current: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) },
  Redirect: () => null,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams.current,
  usePathname: () => '/',
}));

import { router } from 'expo-router';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import BookmarkScreen from '../src/app/ao3/bookmark/[id]';
import MineScreen from '../src/app/ao3/mine/[list]';
import CommentsScreen from '../src/app/comments/[key]';
import { showActions, toast } from '../src/components/Sheet';
import { invalidate } from '../src/hooks/useQuery';
import { giveKudos, toggleSubscription } from '../src/sources/ao3/actions';
import { resetAo3Session } from '../src/sources/ao3/adapter';
import { forgetRecentPages } from '../src/sources/ao3/api';
import { forgetMine } from '../src/sources/ao3/mine';
import { resetAo3SessionState, setAo3LoggedIn } from '../src/sources/ao3/session';
import { ao3Ui } from '../src/sources/ao3/ui';
import type { StoryInfo } from '../src/sources/types';
import { libraryStore, newChapterCount } from '../src/state/library';
import { mem } from './helpers/memoryKv';
import { fixture, on, requests, resetFake } from './helpers/fakeAo3';

const story = {
  key: 'ao3:3171550',
  source: 'ao3',
  remoteId: '3171550',
  url: 'https://archiveofourown.org/works/3171550',
  title: 'Lorem',
  summary: '',
  genres: [],
  chapters: 2,
  words: 10,
  stats: { comments: 3 },
  complete: false,
  chapterList: [1, 2].map((n) => ({ number: n, title: `C${n}`, remoteId: String(6887377 + n) })),
} as unknown as StoryInfo;

let tree: ReactTestRenderer;
const texts = () => tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
const button = (title: string) => tree.root.findAll((n) => n.props.title === title && 'onPress' in n.props && typeof n.type !== 'string')[0];
const field = (label: string) => tree.root.findAllByType(TextInput).find((n) => n.props.accessibilityLabel === label)!;
const settle = async () => {
  for (let i = 0; i < 10; i++) await act(async () => new Promise((r) => setTimeout(r, 2)));
};
const show = async (el: React.ReactElement, params: Record<string, string>) => {
  mockParams.current = params;
  await act(async () => {
    tree = create(el);
  });
  await settle();
};
const posts = () => requests.filter((r) => r.method === 'POST');

beforeEach(() => {
  jest.clearAllMocks();
  resetFake();
  resetAo3Session();
  forgetRecentPages();
  resetAo3SessionState();
  forgetMine();
  invalidate('');
  mem.clear();
  libraryStore.set({ stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
  on(/token_dispenser/, '{"token":"t"}');
  setAo3LoggedIn('lorem_reader');
});
afterEach(() => act(() => tree?.unmount()));

const CH = { key: 'ao3:3171550', ch: '1', cid: '6887378', chapters: '2', title: 'Lorem' };

describe('comments', () => {
  it('shows the thread, and keeps an unsent comment through an error and closing the sheet', async () => {
    on(/show_comments=true/, fixture('comments.html'));
    await show(<CommentsScreen />, { ...CH, compose: '1' });
    expect(texts()).toEqual(expect.arrayContaining(['Lorem ipsum!\n\nDolor sit.', '(Previous comment deleted.)', '4 more comments in this thread', 'Comment on chapter 1']));
    act(() => field('Comment').props.onChangeText('Such a kind ending'));
    on(/\/comments$/, '<div id="main"><div class="flash error">You are posting too fast.</div></div>');
    await act(async () => button('Post').props.onPress());
    await settle();
    // Shown in the sheet itself: a toast would be under it.
    expect(texts()).toContain('You are posting too fast.');
    act(() => button('Close').props.onPress());
    act(() => button('Write a comment').props.onPress());
    expect(field('Comment').props.value).toBe('Such a kind ending');
    expect(texts()).not.toContain('You are posting too fast.');

    on(/\/comments$/, '<div id="main"><div class="flash comment_notice">Comment created!</div></div>');
    await act(async () => button('Post').props.onPress());
    await settle();
    expect(toast).toHaveBeenCalledWith('Comment created!', 'success');
    expect(posts()).toHaveLength(2);
    act(() => button('Write a comment').props.onPress());
    expect(field('Comment').props.value).toBe('');
  });

  it('answers a comment in the app, with a draft of its own', async () => {
    on(/show_comments=true/, fixture('comments.html'));
    await show(<CommentsScreen />, CH);
    jest.useFakeTimers();
    act(() => tree.root.findAll((n) => n.props.label === 'More about ipsum’s comment')[0].props.onPress());
    const actions = (showActions as jest.Mock).mock.calls[0][0];
    expect(actions.map((a: { label: string }) => a.label)).toEqual(['Reply', 'Open on AO3', 'More by ipsum']);
    act(() => {
      actions[0].onPress();
      jest.runAllTimers();
    });
    jest.useRealTimers();
    expect(texts()).toContain('Reply to ipsum');
    act(() => field('Comment').props.onChangeText('Thank you!'));
    on(/\/comments\/12\/comments$/, '<div id="main"><div class="flash comment_notice">Comment created!</div></div>');
    await act(async () => button('Post').props.onPress());
    await settle();
    expect(posts().map((p) => p.url)).toEqual(['https://archiveofourown.org/comments/12/comments']);
    expect(new URLSearchParams(posts()[0].body).get('controller_name')).toBe('comments');
    expect(toast).toHaveBeenCalledWith('Comment created!', 'success');
  });

  it('opens a comment on AO3’s own page inside the app, where the user is logged in; no Reply where AO3 has none', async () => {
    on(/show_comments=true/, fixture('comments.html'));
    await show(<CommentsScreen />, CH);
    act(() => tree.root.findAll((n) => n.props.label === 'More about Vera Quist’s comment')[0].props.onPress());
    const [reply] = (showActions as jest.Mock).mock.calls[0][0];
    expect(reply.label).toBe('Open on AO3');
    reply.onPress();
    expect(router.push).toHaveBeenCalledWith({ pathname: '/signin/[source]', params: { source: 'ao3', mode: 'browse', path: '/comments/13', title: 'AO3' } });
  });

  it('asks a visitor for a name and an email address', async () => {
    resetAo3SessionState();
    on(/show_comments=true/, fixture('comments.html').replace('logged-in', 'logged-out').replace(/<header[\s\S]*?<\/header>/, '').replace(/<h4 class="heading">Comment as[\s\S]*?<\/h4>/, '<input name="comment[name]"><input name="comment[email]">'));
    await show(<CommentsScreen />, { ...CH, compose: '1' });
    act(() => field('Comment').props.onChangeText('Hello'));
    expect(button('Post').props.disabled).toBe(true);
    act(() => field('Name').props.onChangeText('Vera'));
    act(() => field('Email').props.onChangeText('vera@example.com'));
    expect(button('Post').props.disabled).toBe(false);
    act(() => button('Close').props.onPress());
  });

  it('gives no way to write where the creator closed comments', async () => {
    on(/show_comments=true/, fixture('comments.html').replace(/<div id="add_comment_placeholder"[\s\S]*?<\/form><\/div><\/div><\/div>/, '<p class="notice">Sorry, this work doesn’t allow comments.</p>'));
    await show(<CommentsScreen />, { ...CH, compose: '1' });
    expect(texts()).toContain('Sorry, this work doesn’t allow comments.');
    expect(button('Write a comment')).toBeUndefined();
    expect(field('Comment')).toBeUndefined();
  });
});

describe('the story page’s AO3 buttons', () => {
  const labels = () => {
    const s = ao3Ui.storyActions(story);
    return [s.endorse!.label, s.follow!.label];
  };

  it('follow what AO3 said, and Follows follows along', async () => {
    expect(labels()).toEqual(['Kudos', 'Subscribe']);
    on(/\/kudos$/, { status: 201, text: '' });
    on(/\/subscriptions$/, { status: 201, text: '{"item_id":5,"item_success_message":"Subscribed."}' });
    await giveKudos(story);
    await toggleSubscription(story);
    expect(labels()).toEqual(['Kudos left', 'Subscribed']);
    expect(libraryStore.get().stories['ao3:3171550']).toMatchObject({ followed: true, knownChapters: 2 });
    // Kudos count once, so AO3 isn't asked again.
    await giveKudos(story);
    expect(posts()).toHaveLength(2);
    on(/\/subscriptions\/5$/, '{"item_success_message":"Unsubscribed."}');
    await toggleSubscription(story);
    expect(labels()[1]).toBe('Subscribe');
    expect(libraryStore.get().stories['ao3:3171550']?.followed).toBeFalsy();
  });

  it('send a visitor to the login for Subscribe, and change nothing when AO3 refuses', async () => {
    on(/\/subscriptions$/, { status: 422, text: '{"errors":["No."]}' });
    await toggleSubscription(story);
    expect(toast).toHaveBeenCalledWith('No.', 'error');
    expect(libraryStore.get().stories['ao3:3171550']).toBeUndefined();
    resetAo3SessionState();
    requests.length = 0;
    await toggleSubscription(story);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/signin/[source]', params: { source: 'ao3' } });
    expect(requests).toEqual([]);
  });
});

describe('bookmark form and lists', () => {
  it('offers the bookmark that’s already there instead of making a second', async () => {
    on(/view_adult=true$/, fixture('work_multi_ch1.html').replace('logged-out', 'logged-in').replace('</body>', '<div id="bookmark-form"><form action="/bookmarks/9"><input name="bookmark[pseud_id]" value="1"></form></div></body>'));
    await show(<BookmarkScreen />, { id: '3171550', title: 'Lorem' });
    act(() => field('Notes').props.onChangeText('n'));
    // Save is in the header; the screen's options hold it.
    const header = tree.root.findAll((n) => n.props.options?.headerRight)[0].props.options.headerRight();
    await act(async () => header.props.onPress());
    await settle();
    expect(showActions).toHaveBeenCalledWith([expect.objectContaining({ label: 'Open the bookmark on AO3' })], 'Already bookmarked', expect.any(String));
    expect(posts()).toHaveLength(0);
    expect(router.back).not.toHaveBeenCalled();
  });

  it('shows Marked for Later as story cards with AO3’s line, and new chapters of library stories', async () => {
    on(/\/readings/, fixture('readings.html'));
    // The library knows 2 of work 101's 3 chapters, and all of 102's.
    const lib = (id: string, chapters: number) => ({ key: `ao3:${id}`, source: 'ao3', remoteId: id, title: 'x', summary: '', genres: [], chapters, words: 1, stats: {}, complete: false, inLibrary: true, addedAt: 1 }) as never;
    libraryStore.set((s) => ({ ...s, stories: { 'ao3:101': lib('101', 2), 'ao3:102': lib('102', 3) } }));
    await show(<MineScreen />, { list: 'later' });
    expect(texts()).toEqual(expect.arrayContaining(['Lorem at Dawn', 'Dolor Sit']));
    expect(texts().some((t) => t.includes('Update available'))).toBe(true);
    const { stories } = libraryStore.get();
    expect(newChapterCount(stories['ao3:101'])).toBe(1);
    expect(newChapterCount(stories['ao3:102'])).toBe(0);
    expect(Object.keys(stories)).toHaveLength(2);
  });
});
