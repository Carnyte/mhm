// What the user does on AO3 from FicShelf (P6, docs/ao3.md §6): every form goes out once, on a fresh
// token, with the fields AO3's own forms have; AO3's answer is what's shown; an answer that doesn't
// say, or a connection lost after sending, is never taken for a yes nor an invitation to repeat it.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/net/http', () => require('./helpers/fakeAo3').httpModule());

import { syncMessage, syncSiteLibrary } from '../src/features/accountSync';
import { HttpTimeoutError } from '../src/net/httpCore';
import {
  Ao3BookmarkedError,
  Ao3BusyError,
  Ao3SaysError,
  Ao3UnsureError,
  bookmarkWork,
  fetchComments,
  fetchMyList,
  leaveKudos,
  markForLater,
  postComment,
  subscribeWork,
  SYNC_PAGES,
  unsubscribeWork,
} from '../src/sources/ao3/account';
import { ao3Source, resetAo3Session } from '../src/sources/ao3/adapter';
import { Ao3LoggedOutError, Ao3RestrictedError, forgetRecentPages } from '../src/sources/ao3/api';
import { forgetMine, mineOf } from '../src/sources/ao3/mine';
import { parseComments } from '../src/sources/ao3/parsers/comments';
import { parseAnswer, parseReadings, parseSubscriptions, parseUserBookmarks, parseWorkAccount } from '../src/sources/ao3/parsers/mine';
import { resetAo3SessionState, setAo3LoggedIn } from '../src/sources/ao3/session';
import { parseHtml } from '../src/html/dom';
import { libraryStore, upsertStory } from '../src/state/library';
import { mem } from './helpers/memoryKv';
import { fixture, on, requests, resetFake, type FakeAnswer } from './helpers/fakeAo3';

const AO3 = 'https://archiveofourown.org';
const WORK = '3171550';
const TOKEN = /\/token_dispenser\.json$/;
const posts = () => requests.filter((r) => r.method === 'POST');
const fields = (body = '') => Object.fromEntries(new URLSearchParams(body));
/** A page AO3 answers a form with. */
const said = (cls: string, text: string, url = `${AO3}/works/${WORK}`): FakeAnswer => ({ url, text: `<body class="logged-in"><div id="main"><div class="flash ${cls}">${text}</div></div></body>` });
/** The work page as its logged-in reader sees it. */
const workPage = (extra: string) =>
  fixture('work_multi_ch1.html').replace(/<\/body>/, `${extra}</body>`).replace('<body class="logged-out">', '<body class="logged-in">');
const bookmarkForm = (action: string) =>
  `<div id="bookmark-form"><form action="${action}" method="post"><select name="bookmark[pseud_id]"><option value="776">other</option><option selected="selected" value="777">lorem_reader</option></select></form></div>`;

beforeEach(() => {
  resetFake();
  resetAo3Session();
  forgetRecentPages();
  resetAo3SessionState();
  forgetMine();
  mem.clear();
  libraryStore.set({ stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
  on(TOKEN, '{"token":"fresh=1"}');
  setAo3LoggedIn('lorem_reader');
});

describe('kudos', () => {
  it('asks for a token, then posts once with AO3’s fields', async () => {
    on(/\/kudos$/, { status: 201, text: '$j("#kudos")' });
    await expect(leaveKudos(WORK)).resolves.toBe('left');
    expect(requests.map((r) => [r.method, r.url])).toEqual([
      ['GET', `${AO3}/token_dispenser.json`],
      ['POST', `${AO3}/kudos`],
    ]);
    expect(fields(posts()[0].body)).toEqual({ authenticity_token: 'fresh=1', 'kudo[commentable_id]': WORK, 'kudo[commentable_type]': 'Work', commit: 'Kudos ♥' });
    expect(mineOf(WORK).kudos).toBe(true);
  });

  it('works for a visitor; repeats and refusals come in AO3’s words, and nothing is retried', async () => {
    resetAo3SessionState();
    on(/\/kudos$/, { status: 422, text: '{"error_message":"You have already left kudos here. :)"}' });
    await expect(leaveKudos(WORK)).resolves.toBe('already');
    on(/\/kudos$/, { status: 422, text: '{"error_message":"You can\'t leave kudos on your own work."}' });
    await expect(leaveKudos('2')).rejects.toEqual(new Ao3SaysError('You can\'t leave kudos on your own work.'));
    expect(posts()).toHaveLength(2);
  });

  it('a second tap while the first is on its way sends nothing', async () => {
    on(/\/kudos$/, { status: 201, text: '' });
    const first = leaveKudos(WORK);
    await expect(leaveKudos(WORK)).rejects.toBeInstanceOf(Ao3BusyError);
    await first;
    expect(posts()).toHaveLength(1);
  });

  it('a connection lost after sending leaves it open; one lost before (the token) can be tried again', async () => {
    on(/\/kudos$/, () => {
      throw new HttpTimeoutError(`${AO3}/kudos`, 'AO3');
    });
    await expect(leaveKudos(WORK)).rejects.toBeInstanceOf(Ao3UnsureError);
    expect(posts()).toHaveLength(1);
    on(TOKEN, () => {
      throw new HttpTimeoutError(`${AO3}/token_dispenser.json`, 'AO3');
    });
    await expect(leaveKudos(WORK)).rejects.toBeInstanceOf(HttpTimeoutError);
    expect(posts()).toHaveLength(1);
  });
});

describe('subscribing', () => {
  it('subscribes and unsubscribes with the id AO3 gave, without opening the work', async () => {
    on(/\/subscriptions$/, { status: 201, text: '{"item_id":9001,"item_success_message":"You are now following <a href=\\"/works/1\\">Lorem</a>."}' });
    await expect(subscribeWork(WORK)).resolves.toBe('You are now following Lorem.');
    expect(posts()[0].url).toBe(`${AO3}/users/lorem_reader/subscriptions`);
    expect(fields(posts()[0].body)).toMatchObject({ 'subscription[subscribable_id]': WORK, 'subscription[subscribable_type]': 'Work' });
    on(/\/subscriptions\/9001$/, { text: '{"item_success_message":"You have successfully unsubscribed."}' });
    await expect(unsubscribeWork(WORK)).resolves.toBe('You have successfully unsubscribed.');
    expect(fields(posts()[1].body)).toMatchObject({ _method: 'delete' });
    expect(mineOf(WORK).subscriptionId).toBeNull();
    expect(requests.some((r) => /\/works\//.test(r.url))).toBe(false);
  });

  it('finds the subscription on the work page when it doesn’t know it', async () => {
    on(/\/works\/3171550\?view_adult=true$/, workPage('<form class="ajax-create-destroy" action="/users/lorem_reader/subscriptions/55"><input type="hidden" name="subscription[subscribable_type]" value="Work"></form>'));
    on(/\/subscriptions\/55$/, { text: '{"item_success_message":"Done."}' });
    await expect(unsubscribeWork(WORK)).resolves.toBe('Done.');
  });

  it('needs the login, and says when it has run out', async () => {
    on(/\/subscriptions$/, { url: `${AO3}/users/login`, text: fixture('restricted_login.html') });
    await expect(subscribeWork(WORK)).rejects.toBeInstanceOf(Ao3LoggedOutError);
    requests.length = 0;
    await expect(subscribeWork(WORK)).rejects.toBeInstanceOf(Ao3RestrictedError); // logged out by now
    expect(requests).toEqual([]);
  });
});

describe('bookmarking and Marked for Later', () => {
  it('bookmarks as the pseud the work page is set to', async () => {
    on(/\/works\/3171550\?view_adult=true$/, workPage(bookmarkForm(`/works/${WORK}/bookmarks`)));
    on(/\/works\/3171550\/bookmarks$/, said('notice', 'Bookmark was successfully created.', `${AO3}/bookmarks/88`));
    await expect(bookmarkWork(WORK, { notes: ' lovely & sad ', tags: 'reread, 5+', private: true })).resolves.toBe('Bookmark was successfully created.');
    expect(fields(posts()[0].body)).toMatchObject({
      'bookmark[pseud_id]': '777',
      'bookmark[bookmarker_notes]': 'lovely & sad',
      'bookmark[tag_string]': 'reread, 5+',
      'bookmark[private]': '1',
      'bookmark[rec]': '0',
    });
    await expect(bookmarkWork(WORK, {})).rejects.toEqual(new Ao3BookmarkedError(`${AO3}/bookmarks/88`));
    expect(posts()).toHaveLength(1);
  });

  it('shows what AO3 found wrong with the form', async () => {
    on(/\/works\/3171550\?view_adult=true$/, workPage(bookmarkForm(`/works/${WORK}/bookmarks`)));
    on(/\/works\/3171550\/bookmarks$/, { text: '<div id="main"><div id="error" class="error"><h4>Sorry!</h4><ul><li>Tag is too long.</li></ul></div></div>' });
    await expect(bookmarkWork(WORK, { tags: 'x' })).rejects.toEqual(new Ao3SaysError('Tag is too long.'));
  });

  it('marks for later; AO3’s silence means its history is off', async () => {
    on(/\/mark_for_later$/, said('notice', 'This work was added to your <a href="#">Marked for Later list</a>.', `${AO3}/`));
    await expect(markForLater(WORK)).resolves.toBe('This work was added to your Marked for Later list.');
    // Answered on AO3's front page: the work isn't opened for it.
    expect(posts()[0].headers?.Referer).toBe(`${AO3}/`);
    on(/\/mark_for_later$/, { url: `${AO3}/`, text: '<div id="main"></div>' });
    await expect(markForLater(WORK)).rejects.toThrow(/history/i);
  });
});

describe('comments', () => {
  it('reads threads in order, guests, deleted comments and longer threads', () => {
    const p = parseComments(fixture('comments.html'))!;
    expect(p.items.map((c) => [c.id, c.depth, c.name])).toEqual([['11', 0, 'dolor_fan'], ['12', 1, 'ipsum'], ['13', 2, 'Vera Quist'], ['more-12', 1, ''], ['14', 0, '']]);
    expect(p.items[0]).toMatchObject({ text: 'Lorem ipsum!\n\nDolor sit.', at: Date.UTC(2026, 0, 6, 22, 15) / 1000, author: { source: 'ao3', id: 'dolor_fan/dolor_fan', name: 'dolor_fan' } });
    expect(p.items[2]).toMatchObject({ guest: true });
    expect(p.items.map((c) => c.reply?.path)).toEqual(['/comments/11/comments', '/comments/12/comments', undefined, undefined, undefined]);
    expect(p.items[3]).toMatchObject({ more: true, text: '4 more comments in this thread', url: `${AO3}/comments/12` });
    expect(p.items[4]).toMatchObject({ removed: true, text: '(Previous comment deleted.)' });
    expect(p).toMatchObject({ lastPage: 2, form: { path: '/chapters/6887378/comments', pseudId: '777', asGuest: false } });
  });

  it('says why there’s no form, and knows a visitor’s', () => {
    const none = fixture('comments.html').replace(/<div id="add_comment_placeholder"[\s\S]*?<\/form><\/div><\/div><\/div>/, '<p class="notice">Sorry, this work doesn\'t allow non-Archive users to comment.</p>');
    expect(parseComments(none)).toMatchObject({ closed: 'Sorry, this work doesn\'t allow non-Archive users to comment.' });
    expect(parseComments(none)!.form).toBeUndefined();
    const guest = fixture('comments.html').replace(/<h4 class="heading">Comment as[\s\S]*?<\/h4>/, '<input name="comment[name]"><input name="comment[email]">');
    expect(parseComments(guest)!.form).toEqual({ path: '/chapters/6887378/comments', asGuest: true });
    // A form that posts somewhere else is not used.
    expect(parseComments(fixture('comments.html').replace('action="/chapters/6887378/comments"', 'action="https://example.com/chapters/1/comments"'))!.form).toBeUndefined();
    expect(parseComments('<div id="main"></div>')).toBeNull();
  });

  it('asks for one page of one chapter’s comments', async () => {
    on(/show_comments=true/, fixture('comments.html'));
    await fetchComments(WORK, '6887378', 2);
    expect(requests.map((r) => r.url)).toEqual([`${AO3}/works/${WORK}/chapters/6887378?show_comments=true&view_adult=true&page=2`]);
    on(/show_comments=true/, fixture('adult_interstitial.html'));
    await expect(fetchComments(WORK, undefined)).rejects.toMatchObject({ name: 'Ao3AdultNoticeError' });
  });

  it('posts through the page’s form, on the chapter’s page, and shows AO3’s answer', async () => {
    const form = { path: '/chapters/6887378/comments', pseudId: '777', asGuest: false };
    on(/\/comments$/, said('comment_notice', 'Comment created!'));
    await expect(postComment(form, { text: ' Lorem & <b>ipsum</b> ' })).resolves.toBe('Comment created!');
    expect(fields(posts()[0].body)).toEqual({ authenticity_token: 'fresh=1', 'comment[comment_content]': 'Lorem & <b>ipsum</b>', 'comment[pseud_id]': '777', controller_name: 'chapters', commit: 'Comment' });
    expect(posts()[0].headers?.Referer).toBe(`${AO3}/chapters/6887378`);
    on(/\/comments$/, said('error', 'Couldn\'t save comment!'));
    await expect(postComment(form, { text: 'x' })).rejects.toEqual(new Ao3SaysError('Couldn\'t save comment!'));
    on(/\/comments$/, { url: `${AO3}/`, text: '<div id="main"></div>' });
    await expect(postComment(form, { text: 'x' })).rejects.toBeInstanceOf(Ao3UnsureError);
  });

  it('checks a comment before asking AO3 anything', async () => {
    const guest = { path: '/works/5/comments', asGuest: true };
    await expect(postComment(guest, { text: 'hi', name: 'V', email: 'nope' })).rejects.toThrow(/email/);
    await expect(postComment({ ...guest, asGuest: false }, { text: '  ' })).rejects.toThrow(/Write something/);
    await expect(postComment({ ...guest, asGuest: false }, { text: 'x'.repeat(10_001) })).rejects.toThrow(/10,000/);
    await expect(postComment({ path: '/users/logout', asGuest: false }, { text: 'x' })).rejects.toThrow(/comment form/);
    expect(requests).toEqual([]);
  });

  it('the source finds a chapter’s id by itself', async () => {
    on(/show_comments=true/, fixture('comments.html'));
    on(/\/works\/3171550\?view_adult=true$/, fixture('work_multi_ch1.html'));
    on(/\/navigate$/, fixture('work_navigate.html'));
    await ao3Source.comments!.list(WORK, { number: 1 }, 1);
    expect(requests[requests.length - 1].url).toContain(`/works/${WORK}/chapters/6887378?show_comments=true`);
  });
});

describe('the user’s lists', () => {
  it('reads subscriptions, bookmarks of works, and history with AO3’s flags', () => {
    expect(parseSubscriptions(fixture('subscriptions.html'))).toEqual({
      items: [
        { workId: '101', title: 'Lorem at Dawn', author: 'ipsum', subscriptionId: '9001' },
        { workId: '102', title: 'Dolor Sit', author: 'amet', subscriptionId: '9003' },
      ],
      lastPage: 2,
    });
    const b = parseUserBookmarks(fixture('bookmarks_user.html'));
    expect(b.works.map((w) => [w.id, w.title, w.chapters, w.freeforms])).toEqual([['101', 'Lorem at Dawn', 3, ['Dolor']], ['103', 'Amet Alone', 1, ['Dolor']]]);
    const r = parseReadings(fixture('readings.html'));
    expect(r.lastPage).toBe(3);
    expect(r.works.map((w) => [w.id, w.updateAvailable, w.markedForLater])).toEqual([['101', true, true], ['102', false, false]]);
  });

  it('a page that isn’t the list is an error, not an empty list', () => {
    for (const parse of [parseSubscriptions, parseUserBookmarks, parseReadings]) expect(() => parse(fixture('greeting_logged_in.html'))).toThrow(/doesn’t recognise/);
  });

  it('asks for one page at a time', async () => {
    on(/\/readings/, fixture('readings.html'));
    const p = await fetchMyList('later', 2);
    expect(requests.map((x) => x.url)).toEqual([`${AO3}/users/lorem_reader/readings?show=to-read&page=2`]);
    expect(p.items[0]).toMatchObject({ story: { key: 'ao3:101' }, note: expect.stringContaining('Update available') });
  });

  it('reads AO3’s answers: notices, errors, form errors', () => {
    expect(parseAnswer('<div class="flash comment_error">No.</div><div class="flash"></div>')).toEqual({ error: 'No.' });
    expect(parseAnswer('<div class="flash kudos_notice">Thank you!</div>')).toEqual({ notice: 'Thank you!' });
    expect(parseWorkAccount(parseHtml('<div id="bookmark-form"><form action="/bookmarks/9"><input name="bookmark[pseud_id]" value="1"></form></div>'))).toEqual({ pseudId: '1', bookmarkId: '9' });
    expect(parseWorkAccount(parseHtml(fixture('work_multi_ch1.html')))).toEqual({});
  });
});

describe('syncing with the library', () => {
  const ffn = { id: 7, title: 'FFN', summary: '', genres: [], chapters: 2, words: 1, reviews: 0, favs: 0, follows: 0, complete: false, meta: '' } as never;
  const work = (id: string) => ({ key: `ao3:${id}`, source: 'ao3', remoteId: id, title: `W${id}`, summary: '', genres: [], chapters: 2, words: 1, stats: {}, complete: false, inLibrary: false, addedAt: 1 }) as never;
  const one = (html: string) => html.replace(/<ol class="pagination[\s\S]*?<\/ol>/, '');
  const flags = () => Object.fromEntries(Object.values(libraryStore.get().stories).map((s) => [s.key, [!!s.followed, !!s.favorited]]));

  it('fills Follows and Favorites from AO3 and leaves FanFiction.net alone', async () => {
    upsertStory(ffn, { followed: true, favorited: true });
    upsertStory(work('102'), { followed: false, lastReadAt: 5 });
    upsertStory(work('200'), { followed: true, inLibrary: true });
    on(/\/subscriptions\?type=works$/, one(fixture('subscriptions.html')));
    on(/\/bookmarks$/, fixture('bookmarks_user.html'));
    const r = await syncSiteLibrary('ao3');
    expect(r).toEqual({ followed: 2, favorited: 2, complete: true });
    expect(syncMessage(r!)).toBe('Synced 2 subscriptions and 2 bookmarks');
    expect(flags()).toEqual({ 'ffn:7': [true, true], 'ao3:101': [true, true], 'ao3:102': [true, false], 'ao3:103': [false, true], 'ao3:200': [false, false] });
    // 101 was in the bookmarks and 102 in the library: nothing had to be looked up.
    expect(requests).toHaveLength(2);
  });

  it('changes nothing when a page fails halfway', async () => {
    upsertStory(work('200'), { followed: true, favorited: true });
    on(/\/subscriptions\?type=works$/, one(fixture('subscriptions.html')));
    on(/\/bookmarks$/, fixture('greeting_logged_in.html'));
    await expect(syncSiteLibrary('ao3')).rejects.toThrow(/doesn’t recognise/);
    expect(flags()).toEqual({ 'ao3:200': [true, true] });
    // And it can be started again.
    on(/\/bookmarks$/, fixture('bookmarks_user.html'));
    on(/works\/search/, fixture('search_by_ids.html'));
    await expect(syncSiteLibrary('ao3')).resolves.not.toBeNull();
  });

  it('a list longer than one sync reads only adds', async () => {
    upsertStory(work('200'), { favorited: true });
    on(/\/subscriptions\?type=works$/, one(fixture('subscriptions.html')).replace(/<dt>[\s\S]*<\/dd>/, ''));
    on(/\/bookmarks(\?page=\d+)?$/, fixture('bookmarks_user.html').replace('<ol class="bookmark', '<ol class="pagination"><li><a href="?page=90">90</a></li></ol><ol class="bookmark'));
    const r = await syncSiteLibrary('ao3');
    expect(r).toMatchObject({ complete: false });
    expect(requests).toHaveLength(1 + SYNC_PAGES);
    expect(flags()['ao3:200']).toEqual([false, true]);
  });
});
