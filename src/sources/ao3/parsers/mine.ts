// What AO3's pages say to a logged-in user: its answer after a form (the coloured "flash" line), the
// user's own state on a work page (subscribed, bookmarked, which pseud they write as), and the
// user's lists (subscriptions, bookmarks, history, Marked for Later).
//
// The markup is known from AO3's source (otwarchive views and controllers, read 2026-12-22), not
// from a logged-in page, so a page that doesn't look like the list asked for is an error, never an
// empty list: an empty list would clear flags in the library when syncing.

import { El, parseHtml, text } from '../../../html/dom';
import { MAX_LISTING_PAGE } from '../constants';
import { parseBlurb, parseBlurbs, type Ao3Blurb } from './blurb';
import { parseByline, workIdFromHref } from './common';

/** AO3's answer to a form, as the page it leads to words it. */
export interface Ao3Answer {
  notice?: string;
  error?: string;
}

const classOf = (el: El) => ` ${(el.getAttribute('class') ?? '').replace(/\s+/g, ' ')} `;

/** The flash lines (`div.flash.notice`, `.comment_error`…) and form errors (`#error li`) of a page. */
export function parseAnswer(html: string): Ao3Answer {
  const root = parseHtml(html);
  const out: Ao3Answer = {};
  for (const el of root.querySelectorAll('div.flash')) {
    const said = text(el);
    if (!said) continue;
    if (/ (?:\w+_)?(?:error|alert) /.test(classOf(el))) out.error ??= said;
    else if (/ (?:\w+_)?notice /.test(classOf(el))) out.notice ??= said;
  }
  // The form shown again with what's wrong with it says more than "Couldn't save comment!".
  const wrong = root.querySelectorAll('#error li').map(text).filter(Boolean);
  if (wrong.length) out.error = wrong.join(' ');
  return out;
}

/** What a work page shows its logged-in reader about themselves; a missing field: it didn't say. */
export interface Ao3WorkAccount {
  /** The pseud AO3 would post as. */
  pseudId?: string;
  /** The subscription's id; null when not subscribed. */
  subscriptionId?: string | null;
  /** The user's bookmark of the work; null when there's none. */
  bookmarkId?: string | null;
}

/** The pseud a form is set to: its hidden field, or the chosen (else first) option. */
export function pseudOf(form: El | null, field: string): string | undefined {
  const el = form?.querySelector(`[name="${field}"]`);
  if (!el) return undefined;
  const v = el.tagName === 'SELECT' ? (el.querySelector('option[selected]') ?? el.querySelector('option'))?.getAttribute('value') : el.getAttribute('value');
  return v && /^\d+$/.test(v) ? v : undefined;
}

export function parseWorkAccount(root: El): Ao3WorkAccount {
  const out: Ao3WorkAccount = {};
  const bookmark = root.querySelector('#bookmark-form form');
  const pseudId = pseudOf(bookmark, 'bookmark[pseud_id]') ?? pseudOf(root.querySelector('form.new_comment'), 'comment[pseud_id]');
  if (pseudId) out.pseudId = pseudId;
  if (bookmark) out.bookmarkId = bookmark.getAttribute('action')?.match(/\/bookmarks\/(\d+)$/)?.[1] ?? null;
  for (const f of root.querySelectorAll('form')) {
    const m = (f.getAttribute('action') ?? '').match(/\/users\/[^/]+\/subscriptions(?:\/(\d+))?$/);
    const type = f.querySelector('[name="subscription[subscribable_type]"]')?.getAttribute('value');
    if (m && (!type || type === 'Work')) out.subscriptionId = m[1] ?? null;
  }
  return out;
}

/** Page count of a list, whichever of AO3's two pagers drew it (will_paginate, pagy). */
function lastPageOf(root: El): number {
  let last = 1;
  for (const pager of root.querySelectorAll('.pagination, .pagy, [class*="pagy"]')) {
    for (const a of pager.querySelectorAll('a')) {
      const n = Number((a.getAttribute('href') ?? '').match(/[?&]page=(\d+)/)?.[1]);
      if (n > last) last = n;
    }
    const cur = Number(text(pager.querySelector('.current, [aria-current="page"]')).replace(/\D/g, ''));
    if (cur > last) last = cur;
  }
  return Math.min(MAX_LISTING_PAGE, last);
}

/** The page's main part, once its heading says it's the list asked for. */
function listRoot(html: string, heading: RegExp): El {
  const main = parseHtml(html).querySelector('#main');
  if (!main?.querySelectorAll('h2.heading').some((h) => heading.test(text(h)))) {
    throw new Error('AO3 sent a page FicShelf doesn’t recognise. Open the list on AO3 instead.');
  }
  return main;
}

export interface Ao3Subscription {
  workId: string;
  title: string;
  author?: string;
  subscriptionId?: string;
}

/** /users/NAME/subscriptions?type=works: names and links only (no chapter counts). */
export function parseSubscriptions(html: string): { items: Ao3Subscription[]; lastPage: number } {
  const main = listRoot(html, /subscription/i);
  const items: Ao3Subscription[] = [];
  let open: Ao3Subscription | null = null;
  for (const el of main.querySelector('dl.subscription')?.childNodes ?? []) {
    if (el.tagName === 'DT') {
      const a = el.querySelectorAll('a').find((x) => /^(?:https:\/\/archiveofourown\.org)?\/works\/\d+/.test(x.getAttribute('href') ?? ''));
      const workId = workIdFromHref(a?.getAttribute('href'));
      open = workId ? { workId, title: text(a) || 'Untitled' } : null;
      const author = parseByline(el).authors[0]?.name;
      if (open && author) open.author = author;
      if (open) items.push(open);
    } else if (el.tagName === 'DD' && open) {
      const id = el.querySelector('form')?.getAttribute('action')?.match(/\/subscriptions\/(\d+)/)?.[1];
      if (id) open.subscriptionId = id;
      open = null;
    }
  }
  return { items, lastPage: lastPageOf(main) };
}

/** /users/NAME/bookmarks: the works bookmarked (series and other sites' stories are left out). */
export function parseUserBookmarks(html: string): { works: Ao3Blurb[]; lastPage: number } {
  const main = listRoot(html, /bookmark/i);
  return { works: parseBlurbs(main), lastPage: lastPageOf(main) };
}

export interface Ao3Reading extends Ao3Blurb {
  /** The work changed since the user last opened it on AO3. */
  updateAvailable: boolean;
  markedForLater: boolean;
  /** AO3's own line: "Last visited: 12 Jan 2026 (Update available.) Visited 3 times". */
  visited?: string;
}

/** /users/NAME/readings (history), or with ?show=to-read Marked for Later. Deleted works are left out. */
export function parseReadings(html: string): { works: Ao3Reading[]; lastPage: number } {
  const main = listRoot(html, /history|later/i);
  const works: Ao3Reading[] = [];
  for (const li of main.querySelectorAll('ol.reading > li.reading')) {
    const b = parseBlurb(li);
    if (!b) continue;
    const visited = text(li.querySelector('h4.viewed'));
    works.push({ ...b, updateAvailable: /update available/i.test(visited), markedForLater: /marked for later/i.test(visited), ...(visited ? { visited } : {}) });
  }
  return { works, lastPage: lastPageOf(main) };
}
