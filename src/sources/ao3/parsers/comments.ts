// The comments under a chapter, as AO3 shows them with ?show_comments=true: threads are nested
// `ol.thread`s, each comment a `li#comment_ID` with a byline, a date and its text; replies sit in the
// <li> after the comment they answer. Under them is the form for a new comment, or a line saying why
// there's none ("Sorry, this work doesn't allow non-Archive users to comment.").

import { El, parseHtml, text } from '../../../html/dom';
import type { CommentForm, CommentItem, CommentPage } from '../../types';
import { authorFromHref, hasClass, parseBlurbDate, parseLastPage, userstuffText } from './common';
import { pseudOf } from './mine';

/** Text of a heading without its spans (a guest's name is plain text next to the date). */
function bareText(el: El | null): string {
  return (el?.childNodes ?? [])
    .filter((n) => n.nodeType === 3)
    .map((n) => n.rawText)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "Tue 01 Jan 2026 10:15PM UTC" as Unix seconds (AO3 prints UTC, or the user's own time zone). */
function commentDate(s: string): number | undefined {
  const day = parseBlurbDate(s);
  const t = s.match(/(\d{1,2}):(\d{2})\s*([AP])M/i);
  if (day == null || !t || !/\bUTC\b/.test(s)) return day;
  const hours = (Number(t[1]) % 12) + (/p/i.test(t[3]) ? 12 : 0);
  return day - 12 * 3600 + hours * 3600 + Number(t[2]) * 60;
}

function parseComment(li: El, depth: number, form: CommentForm | undefined): CommentItem | null {
  const id = li.id.match(/^comment_(\d+)$/)?.[1];
  if (!id) return null;
  const heading = li.querySelector('h4.byline');
  const body = li.querySelector('blockquote.userstuff');
  const base = { id, depth, url: `https://archiveofourown.org/comments/${id}` };
  // Deleted, hidden or waiting for approval: AO3's own line in place of the comment.
  if (!heading || !body) return { ...base, name: '', text: text(li.querySelector('p')) || '(This comment can’t be shown.)', removed: true };
  const link = heading.querySelectorAll('a').find((a) => /^(?:https:\/\/archiveofourown\.org)?\/users\//.test(a.getAttribute('href') ?? ''));
  const author = link ? authorFromHref(link.getAttribute('href'), text(link)) : null;
  const at = commentDate(text(heading.querySelector('span.datetime')));
  const name = link ? text(link) : bareText(heading).replace(/\s*\(Guest\)\s*$/i, '') || text(heading.querySelector('span')) || 'Guest';
  return {
    ...base,
    name,
    ...(author ? { author } : {}),
    ...(link ? {} : { guest: true }),
    ...(at ? { at } : {}),
    text: userstuffText(body),
    // AO3 shows "Reply" only where it takes one; who it would be from is what the page's own form says.
    ...(form && li.querySelector(`#add_comment_reply_link_${id}`) ? { reply: { ...form, path: `/comments/${id}/comments` } } : {}),
  };
}

function parseForm(form: El | null): CommentForm | undefined {
  // Only the addresses AO3 posts new comments to; anything else isn't the form this expects.
  const path = form?.getAttribute('action')?.match(/^(?:https:\/\/archiveofourown\.org)?(\/(?:works|chapters)\/\d+\/comments)$/)?.[1];
  if (!form || !path) return undefined;
  const pseudId = pseudOf(form, 'comment[pseud_id]');
  return { path, ...(pseudId ? { pseudId } : {}), asGuest: !!form.querySelector('[name="comment[name]"]') };
}

/** Null when the page has no comments area (it isn't a work page as a reader sees it). */
export function parseComments(html: string): CommentPage | null {
  const root = parseHtml(html);
  const box = root.querySelector('#comments_placeholder');
  if (!box) return null;
  const form = parseForm(root.querySelector('form.new_comment'));
  const items: CommentItem[] = [];
  const walk = (list: El, depth: number) => {
    for (const li of list.childNodes) {
      if (li.tagName !== 'LI') continue;
      const c = parseComment(li, depth, form);
      if (c) items.push(c);
      const inner = li.childNodes.filter((n) => n.tagName === 'OL' && hasClass(n, 'thread'));
      for (const ol of inner) walk(ol, depth + 1);
      const more = !c && !inner.length ? li.querySelector('a[href*="/comments/"]') : null;
      const at = more?.getAttribute('href')?.match(/\/comments\/(\d+)/)?.[1];
      if (at) items.push({ id: `more-${at}`, depth, name: '', text: text(more), url: `https://archiveofourown.org/comments/${at}`, more: true });
    }
  };
  for (const ol of box.childNodes) if (ol.tagName === 'OL' && hasClass(ol, 'thread')) walk(ol, 0);
  const notice = form ? undefined : root.querySelectorAll('#feedback p.notice').map(text).filter(Boolean)[0];
  return { items, lastPage: parseLastPage(box).lastPage, ...(form ? { form } : {}), ...(notice ? { closed: notice } : {}) };
}
