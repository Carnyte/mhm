// "Clip this page": a page the user opened in FicShelf's browser, captured as the site showed it
// (src/net/clipScript.ts), made into a book like an imported HTML file. Pure TypeScript.
//
// The page goes through the same cleanup as a saved web page (reader mode, chapter headings, the
// allowlist sanitizer). Then only the text is kept: every picture goes and every link becomes plain
// text (in-page footnote links stay), so no signed image address or tokenised link is stored. The
// site's name comes off the title, and "Story - Chapter 3" titles are split into the story and the
// chapter.

import { render } from 'dom-serializer';
import { isTag, type Element } from 'domhandler';
import { findAll, prepend, removeElement, textContent } from 'domutils';
import { decodeEntities } from '../html/dom';
import { MAX_CLIP_CHARS } from '../net/clipScript';
import { hostOf } from '../net/httpCore';
import { NEXT_WORDS } from '../net/nextScript';
import { countWords, htmlToText } from '../utils/format';
import { aboutWords, finishBook, ImageTable, LEFT_OUT_MIN, Stepper } from './build';
import { goesOnWith, withoutPageCount } from './chapterPages';
import { blockText, isChapterHeading, parseMarkup } from './dom';
import { parseHtmlPage } from './html';
import { fromHeading, leaveOutSaved, markChapterHeadings, MIN_STORY_WORDS, numberHeadings, type SavedLookup } from './savedText';
import { ImportError, type ImportedBook, type ImportedChapter, type ImportOptions } from './types';

export { MAX_CLIP_CHARS };

/** Fewer words than this is a page whose chapter hasn't appeared (a loading screen, a login prompt). */
export const MIN_CLIP_WORDS = 25;

export const CLIP_EMPTY = 'The page doesn’t show any story text yet. Wait until the chapter appears, then tap Clip again.';

export interface ClipOptions extends ImportOptions {
  /** document.title as the page had it (the HTML's own <title> otherwise). */
  title?: string;
  /** The capture stopped checking for hidden text part-way (a very long page). */
  capped?: boolean;
  /** Paragraphs the page hadn't filled in even when they were scrolled to. */
  blank?: number;
  /**
   * Only text added to a page clipped before: the story it belongs to, and the page's title and
   * address then (the title often still names the chapter before).
   */
  part?: ClipPart;
  /** The chapters of the story this page is clipped for: what the page still shows of them is left out. */
  saved?: SavedLookup;
}

export interface ClipPart {
  story: string;
  pageTitle?: string;
  url?: string;
}

/** Query parameters that carry access: tickets, tokens, signatures, sessions. */
const SECRET_PARAM = /^(?:_t|t|token|access_token|auth|key|sig|signature|signed_key|policy|key-pair-id|expires|session|sid|code|ticket)$/i;
const SECRET_PART = /token|sig|auth|session|sessid/i;

/**
 * A page address safe to store: no #fragment, no query parameter that carries access (tickets,
 * tokens, signatures, sessions); others stay ("?chapter=3"). Host in lower case. '' for anything
 * that isn't an http(s) address.
 */
export function cleanClipUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  u.hash = '';
  u.username = '';
  u.password = '';
  for (const name of [...new Set(u.searchParams.keys())]) {
    if (SECRET_PARAM.test(name) || SECRET_PART.test(name)) u.searchParams.delete(name);
  }
  // URL lower-cases the host already; an emptied query leaves no "?".
  return u.toString().replace(/\?$/, '');
}

const SEPARATOR = /\s+(?:[|\-–—·•:»]|::)\s+/;

/** Letters and digits only, lower case: "Royal Road" and "royalroad.com" compare equal. */
const squash = (s: string) => s.toLowerCase().replace(/\.(?:com|net|org|io|co|me|info|xyz)$/, '').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Names the site goes by, from its address: "global.novelpia.com" → novelpia, globalnovelpia,
 * global; "reader.example.com" → reader, example, readerexample.
 */
function hostNames(host: string): Set<string> {
  const labels = host.replace(/^(?:www|m)\./, '').split('.');
  const names = new Set<string>();
  for (let i = 0; i < labels.length - 1; i++) {
    names.add(squash(labels.slice(i, -1).join('')));
    if (labels[i].length >= 3) names.add(squash(labels[i]));
  }
  names.add(squash(labels.join('')));
  return names;
}

/** The title without the site's name at its start or end ("Story - Chapter 3 | Site" → "Story - Chapter 3"). */
export function stripSiteName(title: string, host: string, siteName?: string): string {
  const names = hostNames(host);
  // "カクヨム - 「書ける…」小説サイト": the name, then what it is.
  if (siteName) for (const n of [siteName, siteName.split(SEPARATOR)[0]]) names.add(squash(n));
  // "Tapas Novels" on tapas.io.
  const kind = (s: string) => squash(s.replace(/\s+(?:web\s*)?(?:novels?|stories|books|comics|fiction|online)$/i, ''));
  const isSite = (s: string) => names.has(squash(s)) || names.has(kind(s)) || names.has(squash(s.replace(/^the\s+/i, '')));
  let parts = title.split(SEPARATOR);
  while (parts.length > 1 && isSite(parts[0])) parts = parts.slice(1);
  while (parts.length > 1 && isSite(parts[parts.length - 1])) parts = parts.slice(0, -1);
  // Rebuild with the separators the title had.
  if (parts.length === title.split(SEPARATOR).length) return title.trim();
  const start = title.indexOf(parts[0]);
  const last = parts[parts.length - 1];
  const end = title.lastIndexOf(last) + last.length;
  return title.slice(start, end).trim();
}

/** "Story Chapter 3 - The Name" (nothing between the story and the chapter: WebNovel) → the two. */
function runOnTitle(title: string): { story: string; chapter: string } | undefined {
  const m = title.trim().match(/^(\S.*?)\s+((?:chapter|episode)\s+\d{1,5}(?:\s*$|\s*[-–—:|.]\s*\S.*$))/i);
  return m ? { story: m[1].replace(/[\s,;:–—-]+$/, ''), chapter: m[2].trim() } : undefined;
}

/** A part of a title that names a chapter, in the ways of other languages too: "第1話　硝子の庭", "12화", "Глава 3". */
const namesChapter = (p: string) =>
  isChapterHeading(p, true) || /^第\s*[\d０-９〇一二三四五六七八九十百千]+\s*[章话話回節节]/.test(p.trim()) || /^\d{1,5}\s*(?:화|회)(?:\s|$)/.test(p.trim()) || /^(?:глава|capítulo|chapitre|kapitel|bölüm|chương)\s*\d{1,5}\b/i.test(p.trim());

/** Ways platforms write a title that no separator tells apart. */
function platformTitle(title: string): { story: string; chapter: string } | undefined {
  // "Free Chapter 12 of The Glass Orchard Online".
  const of = title.match(/^(?:read\s+)?(?:free\s+)?(chapter\s+\d{1,5})\s+of\s+(\D.+?)(?:\s+online)?$/i);
  if (of) return { story: of[2].trim(), chapter: of[1] };
  // "Книга Стеклянный сад, Глава 1, Писатель читать онлайн", "Glass, Chapter 1, A. Writer".
  const commas = title.match(/^(?:книга\s+)?(\S.*?),\s*((?:глава|chapter)\s+\d{1,5}[^,]*),\s*\S.*$/i);
  return commas ? { story: commas[1].trim(), chapter: commas[2].trim() } : undefined;
}

/** "Story - Chapter 3" → story "Story", chapter "Chapter 3" (either way round); else just the story. */
export function splitTitle(title: string): { story: string; chapter?: string } {
  const known = platformTitle(title.trim());
  if (known) return known;
  const parts = title.split(SEPARATOR);
  if (parts.length < 2) return runOnTitle(title) ?? { story: title.trim() };
  const at = parts.findIndex(namesChapter);
  if (at < 0) return runOnTitle(title) ?? { story: title.trim() };
  // The chapter part runs to the end when it's last ("Story - Chapter 3: The Fall" keeps its subtitle).
  const m = [...title.matchAll(new RegExp(SEPARATOR.source, 'g'))];
  const cut = (i: number) => (i === 0 ? 0 : m[i - 1].index! + m[i - 1][0].length);
  if (at === 0) {
    // "Chapter 3 - Story": the chapter is the first part, the story the rest.
    // "Chapter I: Down | Alice | Lewis Carroll | Lit2Go": between bars, the story comes first, then who wrote it and where.
    const bars = title.split(/\s+\|\s+/);
    if (bars.length > 2 && bars[0].trim() === parts[0].trim()) return { story: bars[1].trim(), chapter: parts[0].trim() };
    // "（作家）" after the story's name is who wrote it.
    return { story: title.slice(cut(1)).trim().replace(/(\S)（[^（）]+）$/, '$1'), chapter: parts[0].trim() };
  }
  // "Read Glass Orchard :: Chapter 1": what one does there.
  const story = title.slice(0, m[at - 1].index).trim();
  return { story: m[at - 1][0].includes('::') ? story.replace(/^read\s+/i, '') : story, chapter: title.slice(cut(at)).trim() };
}

/** <meta property="og:site_name"> as the capture kept it. */
function metaSiteName(html: string): string | undefined {
  const head = html.slice(0, Math.min(html.length, 200_000));
  const tag = head.match(/<meta\b[^>]*(?:property|name)="og:site_name"[^>]*>/i)?.[0];
  const content = tag?.match(/\bcontent="([^"]*)"/i)?.[1];
  return content ? decodeEntities(content).trim() || undefined : undefined;
}

function pageTitle(html: string): string | undefined {
  const t = html.slice(0, Math.min(html.length, 200_000)).match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return t ? decodeEntities(t).replace(/\s+/g, ' ').trim() || undefined : undefined;
}

const TURN = new Set([...NEXT_WORDS, 'prev', 'previous', 'previous chapter', 'last chapter', 'previous episode', 'previous part', 'previous page', 'prev chapter', '‹', '«', '←', '<', '<<', '이전', '이전화', '이전 화', '前へ', '前の話', '上一章', '上一页', '上一頁']);
/** "Next chapter: The Fall", "Next: Chapter 2". */
const TURN_TO = /^(?:(?:next|prev(?:ious)?) (?:chapter|episode|part)\s*[:：–—-]|(?:next|prev(?:ious)?)\s*[:：])\s*\S/;

/** The reader's own way on and back ("NEXT CHAPTER ›"), standing by itself: a link inside a sentence is the story's. */
function turnsPage(a: Element): boolean {
  const label = textContent(a).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!label || label.length > 100) return false;
  const core = label.replace(/^[\s›»→>‹«←<|·]+|[\s›»→>‹«←<|·]+$/g, '');
  if (!TURN.has(label) && !TURN.has(core) && !TURN_TO.test(core)) return false;
  const parent = a.parent;
  if (!parent || !('name' in parent)) return true;
  const besides = /^(?:p|span|em|i|b|strong|li|h[1-6])$/.test(parent.name) ? parent.children.filter((n) => !(isTag(n) && n.name === 'a')) : parent.children.filter((n) => n.type === 'text');
  return !/[\p{L}\p{N}]/u.test(textContent(besides));
}

/** A chapter with its pictures and the reader's page-turning links removed and other links turned into text (in-page links stay). */
function textOnly(c: ImportedChapter): ImportedChapter {
  if (!/<(?:img|picture|source|a)\b/i.test(c.html)) return c;
  const doc = parseMarkup(c.html);
  for (const e of findAll((x) => x.name === 'img' || x.name === 'picture' || x.name === 'source', doc.children)) removeElement(e);
  let turns = 0;
  for (const a of findAll((x) => x.name === 'a', doc.children).filter(turnsPage)) {
    turns += countWords(textContent(a));
    removeElement(a);
  }
  for (const a of findAll((x) => x.name === 'a' && !(x.attribs.href ?? '').startsWith('#'), doc.children)) {
    for (const child of [...a.children]) prepend(a, child);
    removeElement(a);
  }
  return { ...c, words: Math.max(0, c.words - turns), html: render(doc, { encodeEntities: 'utf8' }) };
}

/** The chapter heading text added to a page opens with, whatever element it's in ("Chapter 2: The Fall"). */
function leadHeading(html: string, after = false): string | undefined {
  const body = after ? html : html.replace(/^[\s\S]*?<body\b[^>]*>/i, '');
  const all = blockText(parseMarkup(body.slice(0, 60_000)).children)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const lines = all.slice(0, 6);
  // "12 The Fall" too: a number and a few words that aren't a sentence.
  const lead = lines.find((l) => l.length <= 120 && (isChapterHeading(l, true) || (/^\d{1,5}\s+\p{Lu}/u.test(l) && !/[.!?,;:…"”]$/.test(l))));
  // Below a chapter come its votes and buttons, then the next one's heading.
  return lead ?? (after ? all.slice(6, 40).find((l) => /^\p{L}/u.test(l) && isChapterHeading(l) && clipChapterNumber(l) != null) : undefined);
}

/** Words between the chapters left out and the next heading: the rest of a chapter clipped before it had all loaded. */
function wordsBefore(lead: string, after: string): number {
  const text = blockText(parseMarkup(after.slice(0, 200_000)).children).replace(/\s+/g, ' ');
  return text.slice(0, Math.max(0, text.indexOf(lead))).match(/\S+/g)?.length ?? 0;
}

/** A cheap look for "Chapter 2" and the like before the page is searched for headings. */
const CHAPTER_WORD = />\s*(?:chapter|ch\.?|chap\.?|episode|part)\s*\d/i;

/** A chapter's name from its heading and the page's title: whichever has the number, when both mean the same chapter. */
function chapterNameOf(lead: string | undefined, title: string | undefined): string | undefined {
  if (!lead || !title) return lead ?? title;
  const [a, b] = [clipChapterNumber(lead), clipChapterNumber(title)];
  // "Broken Chains" under "Chapter 5 - Broken Chains", or "Chapter 5: Broken Chains" made from it: as the site writes it.
  return b != null && (a == null || a === b) && squash(title).endsWith(squash(lead.replace(/^chapter \d+:\s*/i, ''))) ? title : lead;
}

/** "recommend", "read-recommend-list", "rec_books": what a site calls its boxes of other stories. */
const PROMO = /(?:^|[-_\s])(?:recommend(?:s|ed|ations?|list)?|you-?may-?(?:also-?)?like|also-?like|related-?(?:books|novels|stories))(?:$|[-_\s])/i;

/** The page without boxes of other stories: named so by the site, several links out in them, and not most of the page. */
function withoutPromos(html: string): string {
  if (!PROMO.test(html.match(/(?:class|id)="[^"]*(?:recommend|like|related)[^"]*"/i)?.[0].replace(/^\w+="|"$/g, '') ?? '')) return html;
  const doc = parseMarkup(html);
  const text = (n: Element) => textContent(n).trim().length;
  const all = doc.children.reduce((n, c) => n + (isTag(c) ? text(c) : 0), 0);
  let cut = false;
  for (const e of findAll((x) => PROMO.test(`${x.attribs.class ?? ''} ${x.attribs.id ?? ''}`), doc.children)) {
    const out = findAll((x) => x.name === 'a' && !(x.attribs.href ?? '').startsWith('#'), e.children);
    if (out.length < 3 || text(e) > all * 0.8 || findAll((x) => /^h[1-3]$/.test(x.name) && namesChapter(textContent(x)), e.children).length === 1) continue;
    removeElement(e);
    cut = true;
  }
  return cut ? render(doc, { encodeEntities: 'utf8' }) : html;
}

/** The page's first heading that names a numbered chapter. */
function firstNumbered(html: string): string | undefined {
  for (const m of html.matchAll(/<h([1-3])\b[^>]*>([\s\S]{1,400}?)<\/h\1>/gi)) {
    const text = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (text.length <= 120 && clipChapterNumber(text) != null) return text;
  }
  return undefined;
}

/** Words of the text itself, headings aside; for scripts without spaces too. */
const textWords = (book: ImportedBook) =>
  book.chapters.reduce((n, c) => {
    const text = htmlToText(c.html.replace(/<h([1-6])\b[\s\S]*?<\/h\1>/gi, '\n'));
    return n + Math.max(countWords(text), Math.floor(squash(text).length / 4));
  }, 0);

/** Whether a page title's chapter part and a saved chapter's title are the same chapter. */
function sameChapter(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const n = clipChapterNumber(a);
  return n != null ? n === clipChapterNumber(b) : squash(a) === squash(b);
}

/**
 * A clipped page as a book: kind 'html', generator 'clip', `sourceUrl` the cleaned page address,
 * text only. Throws ImportError 'too-large' or 'empty' (with a message for the user).
 */
export async function parseClip(html: string, pageUrl: string, opts: ClipOptions = {}): Promise<ImportedBook> {
  if (html.length > MAX_CLIP_CHARS) throw new ImportError('too-large', 'This page is too large to clip.');
  const stepper = new Stepper(opts);
  stepper.check();
  const host = hostOf(pageUrl);
  const images = new ImageTable(() => undefined);
  html = withoutPromos(html);
  const shown = (opts.title?.replace(/\s+/g, ' ').trim() || pageTitle(html)) ?? '';
  // Some sites put the page's title there again ("Read Glass Orchard :: Chapter 1"): that's no name of theirs.
  const said = metaSiteName(html);
  const siteName = said?.split(SEPARATOR).some(namesChapter) ? undefined : said;
  const counted = withoutPageCount(stripSiteName(shown, host, siteName));
  let shownParts = splitTitle(counted.title);
  // "Arrival 1.2 | Glass", "1.00 - The Glass Inn": a serial's own site, whose name is the story's. Not "Iron Harbour | Example Reads".
  if (!shownParts.chapter && siteName && counted.title !== shown && (/(?:^|\s)\d+(?:\.\d+)*$/.test(counted.title) || isChapterHeading(counted.title, true))) {
    shownParts = { story: siteName, chapter: counted.title };
  }
  // Readers that change the chapter in place may leave the page's title behind: its heading knows better, when it's the
  // chapter after the last one saved or the one the address names.
  const titled = clipChapterNumber(shownParts.chapter);
  const heading1 = titled != null && opts.saved && !opts.part ? firstNumbered(html) : undefined;
  const shownNumber = clipChapterNumber(heading1);
  if (heading1 && shownNumber !== titled) {
    const last = clipChapterNumber((await opts.saved!(0))?.title);
    const inUrl = (n: number) => new RegExp(`(?:^|\\D)0*${n}(?:\\D|$)`).test(cleanClipUrl(pageUrl).replace(/^https?:\/\/[^/]*/, ''));
    if (last != null && titled !== last + 1 && (shownNumber === last + 1 || inUrl(shownNumber!))) shownParts = { ...shownParts, chapter: heading1 };
  }
  html = (await numberHeadings(html, shownParts.chapter, clipChapterNumber, stepper.pause)) ?? html;
  const had = opts.saved ? await leaveOutSaved(html, opts.saved, stepper.pause) : undefined;
  const fresh = had && !had.nothingNew ? had : undefined;
  if (fresh) html = fresh.html;
  // Text under a chapter clipped before: it starts at its heading, not at the boxes under the last one.
  const opening = fresh || opts.part ? await fromHeading(html, stepper.pause) : undefined;
  if (opening) html = opening.html;
  if (CHAPTER_WORD.test(html)) html = (await markChapterHeadings(html, clipChapterNumber, stepper.pause)) ?? html;
  const draft = await parseHtmlPage(html, stepper, images);
  draft.chapters = draft.chapters.map(textOnly);
  let book: ImportedBook;
  try {
    book = finishBook(draft, host);
  } catch (e) {
    if (e instanceof ImportError && e.code === 'empty') throw new ImportError('empty', CLIP_EMPTY);
    throw e;
  }
  if (book.words < MIN_CLIP_WORDS) throw new ImportError('empty', CLIP_EMPTY);

  const last = fresh?.chapters[fresh.chapters.length - 1];
  const part = opts.part ?? (last ? { story: '', url: last.url } : undefined);
  // Text added to the page while its title stayed: the title is the chapter before's.
  const stale =
    (!!part && shown === (part.pageTitle ?? '').replace(/\s+/g, ' ').trim()) ||
    !!fresh?.chapters.some((c) => sameChapter(shownParts.chapter, c.title));
  const raw = stale ? '' : shown;
  const named = stale ? { story: '', chapter: undefined } : shownParts;
  // A heading without a number ("Broken Chains") starts a chapter only when the title or the address moved on
  // with it: "You may also like" is one too.
  const movedOn = !stale || (!!part?.url && cleanClipUrl(pageUrl) !== part.url);
  const lead = (fresh ? leadHeading(fresh.after, true) : part ? leadHeading(html) : undefined) ?? (movedOn ? opening?.heading : undefined);
  const heading = lead ?? (stale ? '' : draft.title.trim());
  // A one-chapter page is titled from the page: its chapter part, else its heading, else the story.
  if (book.chapters.length === 1) {
    const fromPage = heading && heading !== raw && heading !== named.story ? heading : undefined;
    book.chapters[0] = { ...book.chapters[0], title: withoutPageCount(chapterNameOf(lead, named.chapter) ?? fromPage ?? (named.story || book.chapters[0].title)).title };
  }
  book.title = (stale ? part?.story || (shownParts.chapter ? shownParts.story : '') : named.story) || book.title || host;
  if (opts.capped) book.warnings.push('This page is very long, so FicShelf didn’t check all of it for hidden text: some of it may be included.');
  if (opts.blank) book.warnings.push(`Part of this page hadn’t loaded: ${opts.blank === 1 ? 'a paragraph was' : `${opts.blank} paragraphs were`} still empty. Scroll through the chapter and clip it again.`);
  if (opening && opening.words >= LEFT_OUT_MIN) book.warnings.push(`Left out what stood before the chapter’s heading (${aboutWords(opening.words)}): most likely the boxes under the chapter before.`);
  const rest = fresh && lead ? wordsBefore(lead, fresh.after) : 0;
  if (rest >= MIN_STORY_WORDS) book.warnings.push(`This may open with the rest of “${last!.title}” (${aboutWords(rest)}), which hadn’t all loaded when it was clipped.`);
  const url = cleanClipUrl(pageUrl);
  const before = opts.saved && !part && book.chapters.length === 1 && url ? await opts.saved(0) : undefined;
  const nextPage = !!before && goesOnWith({ title: book.chapters[0].title, url, counted: counted.page ?? withoutPageCount(draft.title).page }, before, clipChapterNumber);
  const starts = !part || !!lead || book.chapters.length > 1 || !stale || (!!part.url && url !== part.url);
  return {
    ...book,
    kind: 'html',
    generator: 'clip',
    images: [],
    ...(starts ? {} : { continues: true }),
    ...(nextPage ? { nextPage } : {}),
    ...(opts.blank ? { blank: opts.blank } : {}),
    ...(siteName ? { site: siteName } : {}),
    ...(textWords(book) < MIN_STORY_WORDS ? { thin: true as const } : {}),
    ...(had ? { already: { chapters: had.chapters.map((c) => c.title), words: had.words, ...(had.nothingNew ? { all: true } : {}) } } : {}),
    ...(url ? { sourceUrl: url } : {}),
  };
}

/** The book's chapters as one chapter (each one's title kept as a heading): "Keep as one chapter". */
export function asOneChapter(book: ImportedBook, title = book.chapters[0]?.title ?? book.title): ImportedBook {
  if (book.chapters.length < 2) return book;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = book.chapters.map((c) => `<h3>${esc(c.title)}</h3>\n${c.html}`).join('\n');
  return { ...book, chapters: [{ title, html, words: book.words }] };
}

/** The same beside a story called `known`: '' also when the page only repeats its chapter's name on the story's own site. */
export function storyNamed(book: Pick<ImportedBook, 'title' | 'chapters' | 'site'>, known: string): string {
  const name = clipStoryTitle(book);
  // The title is the chapter's own name again: it says nothing about the story, which has this site to itself.
  return name && squash(name) === squash(book.chapters[0]?.title ?? '') && !!book.site && squash(book.site) === squash(known) ? '' : name;
}

/**
 * The story's name a clipped page gave (its title without the site and chapter parts), or '' when
 * the page named only a chapter ("Chapter 5"): nothing to compare other pages with.
 */
export function clipStoryTitle(book: Pick<ImportedBook, 'title'>): string {
  const t = book.title.replace(/\s+/g, ' ').trim();
  return t && !isChapterHeading(t, true) ? t.slice(0, 300) : '';
}

/** Letters only, lower case, no digits: "Glass Orchard Ch. 4" and "glass orchard ch 5" compare equal. */
const storyKey = (s: string) => s.toLowerCase().replace(/[^\p{L}]+/gu, '');

/**
 * Whether two pages' story names are the same story. Unknown names (either '') count as the same;
 * so do names where one starts with the other (a site that adds the chapter's name to the title).
 */
export function sameClipStory(a: string, b: string): boolean {
  const x = storyKey(a);
  const y = storyKey(b);
  if (!x || !y || x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short);
}

/** The chapter number a title or heading names ("Chapter 12: …", "Ep. 7", "第3話", "12화"), if any. */
export function clipChapterNumber(title: string | undefined): number | undefined {
  if (!title) return undefined;
  const m =
    title.match(/(?:chapter|chap\.?|ch\.?|episode|ep\.?|part|capítulo|chapitre|kapitel|глава|bölüm|chương)\s*(\d{1,5})\b/i) ??
    title.match(/第\s*(\d{1,5})\s*[章話话回]/) ??
    title.match(/(\d{1,5})\s*(?:화|회)/) ??
    title.match(/^\s*(\d{1,5})(?:\s*[.:–—-]|\s*$)/);
  return m ? Number(m[1]) : undefined;
}
