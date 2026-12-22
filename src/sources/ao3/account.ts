// What FicShelf does on AO3 for the user through native requests: confirm the login, log out, leave
// kudos, comment, subscribe, bookmark, mark for later, and read the user's own lists.
//
// Rules (docs/ao3.md §6 "policies"):
//  - every POST follows an explicit tap, goes through the polite client (which never retries a
//    POST) and asks AO3 for a fresh CSRF token first (`GET /token_dispenser.json`): logged-out
//    pages are cached whole, so a token read from a page can be stale;
//  - the token is never stored or logged;
//  - AO3's own answer is what the user sees. When AO3 gives none, the app says so (Ao3UnsureError)
//    instead of claiming it worked or inviting a second try that could post twice.

import { detectAo3Block } from '../../net/blocks';
import { HttpTimeoutError, httpText, NetworkError, type HttpResponse } from '../../net/http';
import type { LibraryStory } from '../../state/library';
import type { CommentForm, CommentPage, FetchOpts, NewComment, StoryMeta } from '../types';
import { ao3Fetch, ao3Url, Ao3AdultNoticeError, Ao3LoggedOutError, Ao3RestrictedError, Ao3UnavailableError, fetchById, fetchWorkPage } from './api';
import { UPDATE_BATCH } from './constants';
import { ao3Meta } from './map';
import { mineOf, myPseudId, noteMine } from './mine';
import { parseComments } from './parsers/comments';
import { parseAnswer, parseReadings, parseSubscriptions, parseUserBookmarks, type Ao3Reading } from './parsers/mine';
import { parseWorkPage } from './parsers/work';
import { getAo3Session, noteAo3Page, setAo3LoggedIn, setAo3LoggedOut } from './session';
import { AO3_ORIGIN, workUrl } from './urls';

/** A fresh CSRF token for one POST. */
export async function fetchToken(o: FetchOpts = {}): Promise<string> {
  const r = await ao3Fetch('/token_dispenser.json', { ...o, priority: o.priority ?? 'user' });
  let token: unknown;
  try {
    token = (JSON.parse(r.text) as { token?: unknown })?.token;
  } catch {
    token = undefined;
  }
  if (typeof token !== 'string' || !token) throw new Error('AO3 didn’t hand out a form token. Try again in a moment.');
  return token;
}

/**
 * POSTs a form to AO3 with a fresh token. Only ever on a tap; never retried (the client doesn't
 * retry POSTs, and nothing here does). Resolves with AO3's answer whatever its status, except
 * server errors (Ao3UnavailableError) and blocks (SourceBlockedError).
 */
export async function ao3Post(path: string, fields: Record<string, string>, o: FetchOpts & { headers?: Record<string, string> } = {}): Promise<HttpResponse> {
  const url = ao3Url(path);
  const token = await fetchToken(o);
  const body = Object.entries({ authenticity_token: token, ...fields })
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const r = detectAo3Block(
    await httpText(url, {
      method: 'POST',
      body,
      priority: 'user',
      signal: o.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        Origin: AO3_ORIGIN,
        Referer: AO3_ORIGIN + '/',
        ...o.headers,
      },
    }),
  );
  if (/^https:\/\/archiveofourown\.org(?:[/?#]|$)/i.test(r.url) && r.status < 500) noteAo3Page(r.url, r.text);
  if (r.status >= 500) throw new Ao3UnavailableError(r.status);
  return r;
}

export type Ao3Check = { loggedIn: true; username: string } | { loggedIn: false };

/**
 * Asks AO3 (one native request, its front page) whether FicShelf's own requests carry the login.
 * Updates the stored session either way.
 */
export async function checkAo3Login(o: FetchOpts = {}): Promise<Ao3Check> {
  const r = await ao3Fetch('/', { ...o, priority: 'user' });
  const seen = noteAo3Page(r.url, r.text);
  const username = getAo3Session().username;
  if (seen === 'in' && username) return { loggedIn: true, username };
  if (seen === 'out') return { loggedIn: false };
  // A page that says nothing either way (AO3 changed its header): not logged in as far as the app can tell.
  setAo3LoggedOut();
  return { loggedIn: false };
}

/** The sign-in screen saw AO3's greeting for `username`: confirmed by a native request before it counts. */
export async function confirmAo3Login(username: string, o: FetchOpts = {}): Promise<Ao3Check> {
  const r = await ao3Fetch('/', { ...o, priority: 'user' });
  const seen = noteAo3Page(r.url, r.text);
  if (seen === 'in') {
    // The header's name, or the one the sign-in page showed when the header had none.
    const name = getAo3Session().username ?? username;
    setAo3LoggedIn(name);
    return { loggedIn: true, username: name };
  }
  return { loggedIn: false };
}

/**
 * Logs out of AO3 for native requests: `POST /users/logout` (`_method=delete`, fresh token), then
 * one GET to make sure. The WebView's own cookies are checked by the sign-in screen afterwards
 * (cookie deletions don't sync from native requests to WebViews).
 */
export async function logoutNative(o: FetchOpts = {}): Promise<Ao3Check> {
  await ao3Post('/users/logout', { _method: 'delete' }, o);
  const after = await checkAo3Login(o);
  return after;
}

// --- what the user does on a work -------------------------------------------------------------------

/** AO3 refused, in its own words ("You have already left kudos here. :)"). */
export class Ao3SaysError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Ao3SaysError';
  }
}

/** The form was sent, but AO3's answer doesn't say what came of it. */
export class Ao3UnsureError extends Error {
  constructor(what: string) {
    super(`AO3 didn’t say whether ${what}. Check on AO3 before trying again.`);
    this.name = 'Ao3UnsureError';
  }
}

export const MAX_COMMENT = 10_000;

/** The user's name, or an error that offers the login. */
function requireUser(): string {
  const user = getAo3Session().username;
  if (!user) throw new Ao3RestrictedError(undefined, 'Log in to AO3 first.');
  return user;
}

/** Actions on their way: a second tap on the same one waits for nothing and sends nothing. */
const busy = new Set<string>();

export class Ao3BusyError extends Error {
  constructor() {
    super('Still sending that to AO3…');
    this.name = 'Ao3BusyError';
  }
}

async function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (busy.has(key)) throw new Ao3BusyError();
  busy.add(key);
  try {
    return await run();
  } finally {
    busy.delete(key);
  }
}

/**
 * POSTs a form and refuses answers that aren't one: the login page, AO3's "auth error" page. When the
 * connection drops after the form went out it may well have arrived, so that's `what` left unsure.
 */
async function send(path: string, fields: Record<string, string>, what: string, o: FetchOpts & { headers?: Record<string, string> }): Promise<HttpResponse> {
  const wasIn = getAo3Session().loggedIn;
  let r: HttpResponse;
  try {
    r = await ao3Post(path, fields, o);
  } catch (e) {
    if ((e instanceof HttpTimeoutError || e instanceof NetworkError) && !/\/token_dispenser\.json$/.test(e.url)) throw new Ao3UnsureError(what);
    throw e;
  }
  if (/^https:\/\/archiveofourown\.org\/(?:users\/login|lost_cookie)\b/i.test(r.url)) {
    throw wasIn ? new Ao3LoggedOutError() : new Ao3RestrictedError(undefined, 'AO3 wants you to log in for this.');
  }
  if (/^https:\/\/archiveofourown\.org\/auth_error\b/i.test(r.url)) throw new Ao3SaysError('AO3 didn’t accept the form. Nothing was sent; try again.');
  return r;
}

const JSON_HEADERS = { Accept: 'application/json, text/html;q=0.9', 'X-Requested-With': 'XMLHttpRequest' };

function jsonOf(r: HttpResponse): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(r.text);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What an HTML answer says: AO3's notice, or its error thrown. */
function noticeOf(r: HttpResponse): string | undefined {
  const { notice, error } = parseAnswer(r.text);
  if (error) throw new Ao3SaysError(error);
  if (r.status >= 400) throw new Ao3SaysError(`AO3 answered with error ${r.status}.`);
  return notice;
}

/** Leaves kudos (visitors can too, except on locked works). 'already' when they were there before. */
export function leaveKudos(workId: string, o: FetchOpts = {}): Promise<'left' | 'already'> {
  return once(`kudos:${workId}`, async () => {
    const r = await send(
      '/kudos',
      { 'kudo[commentable_id]': workId, 'kudo[commentable_type]': 'Work', commit: 'Kudos ♥' },
      'your kudos arrived',
      { ...o, headers: { Accept: 'application/json, text/javascript', 'X-Requested-With': 'XMLHttpRequest', Referer: workUrl(workId) } },
    );
    if (r.status === 201) {
      noteMine(workId, { kudos: true });
      return 'left';
    }
    const said = jsonOf(r)?.error_message;
    if (typeof said === 'string' && said) {
      if (/already left kudos/i.test(said)) {
        noteMine(workId, { kudos: true });
        return 'already';
      }
      throw new Ao3SaysError(said);
    }
    noticeOf(r);
    throw new Ao3UnsureError('your kudos arrived');
  });
}

/** Subscribes to a work's new chapters; resolves with AO3's message. */
export function subscribeWork(workId: string, o: FetchOpts = {}): Promise<string> {
  return once(`subscription:${workId}`, async () => {
    const user = requireUser();
    const r = await send(
      `/users/${user}/subscriptions`,
      { 'subscription[subscribable_id]': workId, 'subscription[subscribable_type]': 'Work' },
      'you’re subscribed',
      { ...o, headers: { ...JSON_HEADERS, Referer: workUrl(workId) } },
    );
    const json = jsonOf(r);
    if (json?.errors) throw new Ao3SaysError([json.errors].flat().join(' ') || 'AO3 didn’t accept the subscription.');
    const id = json?.item_id;
    const said = typeof json?.item_success_message === 'string' ? json.item_success_message : json ? undefined : noticeOf(r);
    if (id == null && !said) throw new Ao3UnsureError('you’re subscribed');
    if (id != null) noteMine(workId, { subscriptionId: String(id) });
    return said ? plain(said) : 'Subscribed on AO3.';
  });
}

/** AO3's JSON messages carry markup ("You are now following <a…>"). */
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Ends the subscription. The id comes from a page seen this session, else from the work page. */
export function unsubscribeWork(workId: string, o: FetchOpts = {}): Promise<string> {
  return once(`subscription:${workId}`, async () => {
    const user = requireUser();
    if (mineOf(workId).subscriptionId === undefined) await fetchWorkPage(workId, { ...o, fresh: true });
    const id = mineOf(workId).subscriptionId;
    if (id === null) return 'You weren’t subscribed to this work on AO3.';
    if (!id) throw new Error('AO3’s page didn’t show your subscription. Unsubscribe on AO3 instead.');
    const r = await send(`/users/${user}/subscriptions/${id}`, { _method: 'delete' }, 'you’re unsubscribed', { ...o, headers: { ...JSON_HEADERS, Referer: workUrl(workId) } });
    const json = jsonOf(r);
    const said = typeof json?.item_success_message === 'string' ? json.item_success_message : json ? undefined : noticeOf(r);
    if (!said) throw new Ao3UnsureError('you’re unsubscribed');
    noteMine(workId, { subscriptionId: null });
    return plain(said);
  });
}

export interface Ao3NewBookmark {
  notes?: string;
  /** Comma-separated. */
  tags?: string;
  private?: boolean;
  rec?: boolean;
}

/** The work is among the user's bookmarks already: changing one is done on AO3. */
export class Ao3BookmarkedError extends Error {
  constructor(public url: string) {
    super('You’ve already bookmarked this work on AO3. Edit the bookmark there.');
    this.name = 'Ao3BookmarkedError';
  }
}

export function bookmarkWork(workId: string, b: Ao3NewBookmark, o: FetchOpts = {}): Promise<string> {
  return once(`bookmark:${workId}`, async () => {
    requireUser();
    // The work page says which pseud to bookmark as, and whether there's a bookmark already.
    if (!myPseudId() || mineOf(workId).bookmarkId === undefined) await fetchWorkPage(workId, { ...o, fresh: true });
    const { bookmarkId } = mineOf(workId);
    if (bookmarkId) throw new Ao3BookmarkedError(`${AO3_ORIGIN}/bookmarks/${bookmarkId}`);
    const pseudId = myPseudId();
    if (!pseudId) throw new Error('AO3’s page didn’t show its bookmark form. Bookmark the work on AO3 instead.');
    const r = await send(
      `/works/${workId}/bookmarks`,
      {
        'bookmark[pseud_id]': pseudId,
        'bookmark[bookmarker_notes]': b.notes?.trim() ?? '',
        'bookmark[tag_string]': b.tags?.trim() ?? '',
        'bookmark[collection_names]': '',
        'bookmark[private]': b.private ? '1' : '0',
        'bookmark[rec]': b.rec ? '1' : '0',
        commit: 'Create',
      },
      'the bookmark was saved',
      { ...o, headers: { Referer: workUrl(workId) } },
    );
    const said = noticeOf(r);
    const id = r.url.match(/\/bookmarks\/(\d+)/)?.[1];
    if (!said && !id) throw new Ao3UnsureError('the bookmark was saved');
    // Without an id the next look at the work page finds it.
    noteMine(workId, { bookmarkId: id });
    return said ?? 'Bookmarked on AO3.';
  });
}

/** Adds the work to the user's Marked for Later list. */
export function markForLater(workId: string, o: FetchOpts = {}): Promise<string> {
  return once(`later:${workId}`, async () => {
    requireUser();
    // AO3 goes back to the page the form was on: its front page, so the work isn't opened (and
    // written into the user's history) just for the answer.
    const said = noticeOf(await send(`/works/${workId}/mark_for_later`, { _method: 'patch' }, 'it’s on the list', o));
    // AO3 keeps the list in the reading history, and says nothing when that's switched off.
    if (!said) throw new Error('AO3 didn’t confirm it. Marked for Later needs “Turn on History” in your AO3 preferences.');
    return said;
  });
}

// --- comments ---------------------------------------------------------------------------------------

/** One page of a chapter's comments (`chapterId` missing: a single-chapter work). */
export async function fetchComments(workId: string, chapterId: string | undefined, page = 1, o: FetchOpts = {}): Promise<CommentPage> {
  const r = await ao3Fetch(`${workUrl(workId, chapterId)}?show_comments=true&view_adult=true${page > 1 ? `&page=${page}` : ''}`, o);
  const got = parseComments(r.text);
  if (got) return got;
  const kind = parseWorkPage(r.text).kind;
  if (kind === 'adult') throw new Ao3AdultNoticeError(workId);
  if (kind === 'login') throw new Ao3RestrictedError(workId);
  throw new Error('AO3 sent a page FicShelf doesn’t recognise. Open the comments on AO3 instead.');
}

/** Posts a comment (or an answer to one) through the form the comments page showed. */
export function postComment(form: CommentForm, c: NewComment, o: FetchOpts = {}): Promise<string> {
  return once(`comment:${form.path}`, async () => {
    const m = form.path.match(/^\/(works|chapters|comments)\/(\d+)\/comments$/);
    const content = c.text.trim();
    if (!m) throw new Error('Not an AO3 comment form.');
    if (!content) throw new Error('Write something first.');
    if (content.length > MAX_COMMENT) throw new Error(`AO3 takes comments of up to ${MAX_COMMENT.toLocaleString('en-US')} characters.`);
    const name = c.name?.trim() ?? '';
    const email = c.email?.trim() ?? '';
    if (form.asGuest && (!name || !/^[^\s@]+@[^\s@]+$/.test(email))) throw new Error('AO3 asks visitors for a name and an email address.');
    const r = await send(
      form.path,
      {
        'comment[comment_content]': content,
        ...(form.asGuest ? { 'comment[name]': name, 'comment[email]': email } : form.pseudId ? { 'comment[pseud_id]': form.pseudId } : {}),
        controller_name: m[1],
        commit: 'Comment',
      },
      'your comment was posted',
      // AO3 answers on the page the form was on, and its front page wouldn't show the answer.
      { ...o, headers: { Referer: `${AO3_ORIGIN}/${m[1]}/${m[2]}` } },
    );
    const said = noticeOf(r);
    if (said) return said;
    // Its page for a comment just made, without the line that says so.
    if (/[?&]show_comments=true|\/comments\/\d+/.test(r.url)) return 'Comment posted.';
    throw new Ao3UnsureError('your comment was posted');
  });
}

// --- the user's lists -------------------------------------------------------------------------------

export type Ao3List = 'bookmarks' | 'history' | 'later';

export interface Ao3ListItem {
  story: StoryMeta;
  /** AO3's line about it ("Last visited: … (Update available.)"). */
  note?: string;
}

const listPath = (user: string, list: Ao3List) => `/users/${user}/${list === 'bookmarks' ? 'bookmarks' : list === 'later' ? 'readings?show=to-read' : 'readings'}`;

/** The list's page on AO3. */
export const ao3ListUrl = (user: string, list: Ao3List) => AO3_ORIGIN + listPath(user, list);

/** A page of the user's own: sent to the login page, the login has run out. */
async function fetchMine(path: string, o: FetchOpts): Promise<string> {
  try {
    return (await ao3Fetch(path, o)).text;
  } catch (e) {
    throw e instanceof Ao3RestrictedError ? new Ao3LoggedOutError() : e;
  }
}

const withPage = (path: string, page: number) => (page > 1 ? `${path}${path.includes('?') ? '&' : '?'}page=${page}` : path);

/** One page of the user's bookmarks, history or Marked for Later. */
export async function fetchMyList(list: Ao3List, page = 1, o: FetchOpts = {}): Promise<{ items: Ao3ListItem[]; lastPage: number }> {
  const html = await fetchMine(withPage(listPath(requireUser(), list), page), o);
  if (list === 'bookmarks') {
    const { works, lastPage } = parseUserBookmarks(html);
    return { items: works.map((w) => ({ story: ao3Meta(w) })), lastPage };
  }
  const { works, lastPage } = parseReadings(html);
  return { items: works.map((w: Ao3Reading) => ({ story: ao3Meta(w), ...(w.visited ? { note: w.visited } : {}) })), lastPage };
}

/** Pages read per list in one sync: enough for 400 works, and a limit on what one tap asks of AO3. */
export const SYNC_PAGES = 20;

/**
 * The works the user subscribes to and has bookmarked, for the library. AO3's subscription list has
 * only titles, so works the library doesn't know (`known`) are looked up by id, 20 per search.
 * Any failure rejects: half a list never counts as the whole.
 */
export async function fetchAccountLibrary(known: (workId: string) => LibraryStory | undefined, o: FetchOpts = {}) {
  const user = requireUser();
  const subs: string[] = [];
  let last = 1;
  for (let p = 1; p <= Math.min(last, SYNC_PAGES); p++) {
    const got = parseSubscriptions(await fetchMine(withPage(`/users/${user}/subscriptions?type=works`, p), o));
    for (const s of got.items) {
      subs.push(s.workId);
      if (s.subscriptionId) noteMine(s.workId, { subscriptionId: s.subscriptionId });
    }
    last = Math.max(p, got.lastPage);
  }
  const subsComplete = last <= SYNC_PAGES;
  const favorited: StoryMeta[] = [];
  let lastB = 1;
  for (let p = 1; p <= Math.min(lastB, SYNC_PAGES); p++) {
    const got = await fetchMyList('bookmarks', p, o);
    favorited.push(...got.items.map((i) => i.story));
    lastB = Math.max(p, got.lastPage);
  }
  const seen = new Map(favorited.map((s) => [s.remoteId, s]));
  const ids = [...new Set(subs)];
  const missing = ids.filter((id) => !seen.has(id) && !known(id));
  for (let i = 0; i < missing.length; i += UPDATE_BATCH) {
    for (const w of (await fetchById(missing.slice(i, i + UPDATE_BATCH), o)).works) seen.set(w.id, ao3Meta(w));
  }
  const followed = ids.map((id) => seen.get(id) ?? known(id)).filter((s): s is StoryMeta | LibraryStory => !!s);
  return { followed: { stories: followed, complete: subsComplete }, favorited: { stories: favorited, complete: lastB <= SYNC_PAGES } };
}
