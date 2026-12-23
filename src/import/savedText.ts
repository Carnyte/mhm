// Readers that add the next chapter to the same page as you scroll still show the chapters above it.
// A page clipped for a story is compared here with what the story holds already, so "Clip" on chapter 2
// takes chapter 2, not chapter 1 again. Pure TypeScript.
//
// The page's own memory of what was read (src/net/clipScript.ts) can't be all there is to it: the user may
// have scrolled themselves, the site may have drawn its text anew, or the page was opened again.
//
// Text is compared by letters and digits only, in order: a stretch of the page counts as saved when it
// follows a saved chapter's text from one piece to the next. A line that merely comes up again in the
// new chapter stays. What's taken out is always text the story has.

import { render } from 'dom-serializer';
import { Comment, isTag, isText, Text, type AnyNode, type Element } from 'domhandler';
import { append, appendChild, removeElement } from 'domutils';
import { blockText, el, isBlock, isChapterHeading, parseMarkup, parseMarkupAsync } from './dom';

export interface SavedChapter {
  title: string;
  html: string;
  /** The page it was clipped from. */
  url?: string;
}

/** The story's saved chapters from the last one back (0: the last). */
export type SavedLookup = (back: number) => Promise<SavedChapter | undefined>;

/** A piece of text this long (letters and digits) can tell where it's from; shorter ones go by their place. */
const LONG = 16;
/** Text the page has and the saved chapter doesn't (an ad, a note) may interrupt a stretch for this long. */
const MAX_FOREIGN = 400;
/** Text the saved chapter has and the page doesn't may be this long between two pieces. */
const MAX_JUMP = 1500;
/** A stretch counts from this much of the saved chapter on, or from this many letters. */
const MIN_SHARE = 0.5;
const MIN_LETTERS = 400;
/** Saved chapters in a row that aren't on the page before the ones further back aren't looked for. */
const MISSES = 2;
/** Fewer words than this in one place is a blurb, a comment or a notice, not a chapter. */
export const MIN_STORY_WORDS = 60;

const squash = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const FURNITURE = new Set(['header', 'nav', 'footer', 'aside', 'button', 'select', 'script', 'style', 'noscript', 'template']);
const FURNITURE_ROLE = /^(?:navigation|banner|contentinfo|complementary)$/;
const COMMENTS = /comment|disqus|reply|review/i;

const isFurniture = (e: Element) =>
  FURNITURE.has(e.name) || FURNITURE_ROLE.test(e.attribs.role ?? '') || (e.name !== 'body' && e.name !== 'html' && COMMENTS.test(`${e.attribs.id ?? ''} ${e.attribs.class ?? ''}`));

interface Piece {
  node: Text;
  text: string;
}

function piecesOf(root: AnyNode[]): Piece[] {
  const out: Piece[] = [];
  const walk = (nodes: AnyNode[]) => {
    for (const n of nodes) {
      if (isText(n)) {
        const text = squash(n.data);
        if (text) out.push({ node: n, text });
      } else if (isTag(n) && n.name !== 'script' && n.name !== 'style') walk(n.children);
    }
  };
  walk(root);
  return out;
}

/** Where a stretch of the page that follows `saved` from piece `start` ends, and how much of it matched. */
function follow(pieces: Piece[], start: number, saved: string, at: number): { end: number; from: number; to: number; matched: number } {
  let pos = at;
  let end = start;
  let matched = 0;
  let foreign = 0;
  for (let i = start; i < pieces.length && foreign <= MAX_FOREIGN; i++) {
    const { text } = pieces[i];
    let j = saved.startsWith(text, pos) ? pos : -1;
    if (j < 0 && text.length >= LONG) {
      j = saved.indexOf(text, pos);
      if (j - pos > MAX_JUMP) j = -1;
    }
    if (j < 0) {
      foreign += text.length;
      continue;
    }
    foreign = 0;
    pos = j + text.length;
    matched += text.length;
    end = i;
  }
  return { end, from: at, to: pos, matched };
}

/** The stretches of the page that are this saved chapter, its title above them included. */
function stretches(pieces: Piece[], chapter: SavedChapter): [number, number][] {
  const saved = squash(blockText(parseMarkup(chapter.html).children));
  if (!saved) return [];
  const title = squash(chapter.title);
  const out: [number, number][] = [];
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i].text.length < LONG) continue;
    const at = saved.indexOf(pieces[i].text);
    if (at < 0) continue;
    const s = follow(pieces, i, saved, at);
    if (s.matched < saved.length * MIN_SHARE && s.matched < MIN_LETTERS) continue;
    let first = i;
    // Short lines right before it, then the chapter's title.
    for (let pos = s.from; first > 0 && pos > 0 && saved.endsWith(pieces[first - 1].text, pos); ) pos -= pieces[--first].text.length;
    for (let k = 0; k < 3 && first > 0 && title; k++) {
      const t = pieces[first - 1].text;
      if (!title.includes(t) && !(t.startsWith(title) && t.length <= title.length + 80)) break;
      first--;
    }
    out.push([first, s.end]);
    i = s.end;
  }
  return out;
}

/** Takes text out of the page, with the elements it leaves empty; `mark` goes where they were. */
function takeOut(node: AnyNode, mark?: AnyNode) {
  let n = node;
  for (;;) {
    const p = n.parent;
    if (!p || !isTag(p) || p.name === 'body' || p.name === 'html') break;
    if (p.children.some((c) => c !== n && blockText(c))) break;
    n = p;
  }
  if (mark) append(n, mark);
  removeElement(n);
}

/** Words, for scripts that write without spaces too. */
const wordsOf = (s: string) => Math.max(s.match(/\S+/g)?.length ?? 0, Math.floor(squash(s).length / 4));

const PARAGRAPH = /^(?:p|li|h[1-6])$/;

/** Whether some place on the page holds enough text for a chapter, outside menus, footers and comments. */
function hasStory(root: AnyNode[], only?: ReadonlySet<Text>): boolean {
  const places = new Map<AnyNode | null, number>();
  const walk = (nodes: AnyNode[], place: Element | null) => {
    for (const n of nodes) {
      if (isText(n)) {
        if (n.data.trim() && (!only || only.has(n))) places.set(place, (places.get(place) ?? 0) + wordsOf(n.data));
      } else if (isTag(n) && !isFurniture(n)) walk(n.children, isBlock(n) && !PARAGRAPH.test(n.name) ? n : place);
    }
  };
  walk(root, null);
  return [...places.values()].some((w) => w >= MIN_STORY_WORDS);
}

export interface WithoutSaved {
  /** The page without the saved text. */
  html: string;
  /** What follows the last of it: where the new chapter opens. */
  after: string;
  /** The saved chapters found on the page, first to last, and about how many words were taken out. */
  chapters: SavedChapter[];
  words: number;
  /** Nothing else on the page is a chapter. */
  nothingNew: boolean;
}

const MARK = 'ficshelf-saved';

/** The page without the chapters its story has already; undefined when none of them is on it. */
export async function leaveOutSaved(html: string, saved: SavedLookup, pause: () => Promise<void> = async () => {}): Promise<WithoutSaved | undefined> {
  let doc: Awaited<ReturnType<typeof parseMarkupAsync>> | undefined;
  let pieces: Piece[] = [];
  let body: AnyNode[] = [];
  const old = new Set<number>();
  const chapters: SavedChapter[] = [];
  for (let back = 0, misses = 0; misses < MISSES; back++) {
    const chapter = await saved(back);
    if (!chapter) break;
    if (!doc) {
      doc = await parseMarkupAsync(html, pause);
      body = el(doc.children, 'body')?.children ?? doc.children;
      pieces = piecesOf(body);
    }
    const found = stretches(pieces, chapter);
    await pause();
    if (!found.length) {
      misses++;
      continue;
    }
    misses = 0;
    chapters.unshift(chapter);
    for (const [from, to] of found) for (let i = from; i <= to; i++) old.add(i);
  }
  if (!doc || !old.size) return undefined;
  const order = [...old].sort((a, b) => a - b);
  let words = 0;
  order.forEach((i, k) => {
    words += wordsOf(pieces[i].node.data);
    takeOut(pieces[i].node, k === order.length - 1 ? new Comment(MARK) : undefined);
  });
  const out = render(doc, { encodeEntities: 'utf8' });
  const at = out.indexOf(`<!--${MARK}-->`);
  return { html: out, after: at < 0 ? out : out.slice(at), chapters, words, nothingNew: !hasStory(el(doc.children, 'body')?.children ?? doc.children) };
}

/**
 * Chapter headings a page writes in plain elements (<div>Chapter 2: The Fall</div>) made real ones when
 * the page holds several chapters one after the other, so they're told apart. Only headings whose
 * numbers follow on and that have a chapter's worth of text after them; undefined when there's nothing to do.
 */
export async function markChapterHeadings(html: string, numberOf: (s: string) => number | undefined, pause: () => Promise<void> = async () => {}): Promise<string | undefined> {
  const doc = await parseMarkupAsync(html, pause);
  const found: { e: Element; n: number; words: number }[] = [];
  const walk = (nodes: AnyNode[]) => {
    for (const x of nodes) {
      if (isText(x)) {
        if (found.length) found[found.length - 1].words += wordsOf(x.data);
      } else if (isTag(x) && !isFurniture(x) && x.name !== 'a' && x.name !== 'li') {
        const n = isBlock(x) ? headingNumber(x, numberOf) : undefined;
        if (n != null) found.push({ e: x, n, words: 0 });
        else walk(x.children);
      }
    }
  };
  walk(el(doc.children, 'body')?.children ?? doc.children);
  const real = found.filter((f) => f.words >= MIN_STORY_WORDS);
  if (real.length < 2 || real.some((f, i) => i > 0 && f.n !== real[i - 1].n + 1)) return undefined;
  const isH = (e: Element) => /^h[1-6]$/.test(e.name);
  if (real.every((f) => isH(f.e))) return undefined;
  const name = real.find((f) => isH(f.e))?.e.name ?? 'h2';
  for (const f of real) if (!isH(f.e)) f.e.name = name;
  return render(doc, { encodeEntities: 'utf8' });
}

/** Fewer words than this after a heading isn't a chapter under it. */
const MIN_CHAPTER_WORDS = 60;

interface Heading {
  e: Element;
  text: string;
  words: number;
}

/** The page's h1 to h3 outside menus and comments, each with how many words follow it up to the next. */
function headingsOf(root: AnyNode[]): Heading[] {
  const out: Heading[] = [];
  const walk = (nodes: AnyNode[]) => {
    for (const x of nodes) {
      if (isText(x)) {
        if (out.length) out[out.length - 1].words += wordsOf(x.data);
      } else if (isTag(x) && !isFurniture(x)) {
        const text = /^h[1-3]$/.test(x.name) ? blockText(x.children).replace(/\s+/g, ' ').trim() : '';
        if (text) out.push({ e: x, text, words: 0 });
        else walk(x.children);
      }
    }
  };
  walk(root);
  return out;
}

const isNamed = (name: string, text: string) => !!squash(name) && squash(name) === squash(text);

/**
 * Numbers for chapters whose headings have only a name ("Broken Chains"), from the page's title: it names one of them
 * with its number ("Chapter 5 - Broken Chains"), and the others are the headings made the same way before and after it.
 * They then read "Chapter 4: …", "Chapter 5: …", so they're told apart, matched and named like any others.
 */
export async function numberHeadings(html: string, chapter: string | undefined, numberOf: (s: string | undefined) => number | undefined, pause: () => Promise<void> = async () => {}): Promise<string | undefined> {
  const n = numberOf(chapter);
  const name = chapter?.replace(/^\s*\p{L}+\.?\s*\d{1,5}\s*[-–—:|.]\s*/u, '');
  if (n == null || !name || name === chapter) return undefined;
  const doc = await parseMarkupAsync(html, pause);
  const all = headingsOf(el(doc.children, 'body')?.children ?? doc.children).filter((h) => h.words >= MIN_CHAPTER_WORDS);
  const hit = all.find((h) => isNamed(name, h.text));
  if (!hit) return undefined;
  const alike = all.filter((h) => h.e.name === hit.e.name && (h.e.attribs.class ?? '') === (hit.e.attribs.class ?? ''));
  const at = alike.indexOf(hit);
  // Some have numbers of their own: leave them all as they are.
  if (alike.some((h) => numberOf(h.text) != null) || n - at < 0) return undefined;
  alike.forEach((h, i) => {
    h.e.children = [];
    appendChild(h.e, new Text(`Chapter ${n - at + i}: ${h.text}`));
  });
  return render(doc, { encodeEntities: 'utf8' });
}

export interface Opening {
  html: string;
  /** The heading the text opens with. */
  heading?: string;
  /** Words left out before it. */
  words: number;
}

/**
 * New text under a chapter (a page that adds the next one below) may begin with what belongs to the one above: its
 * comment count, an advert, the writer's box. What stands before the first chapter's heading goes, as long as none of it is
 * as long as story text.
 */
export async function fromHeading(html: string, pause: () => Promise<void> = async () => {}): Promise<Opening> {
  const doc = await parseMarkupAsync(html, pause);
  const body = el(doc.children, 'body')?.children ?? doc.children;
  const first = headingsOf(body).find((h) => h.words >= MIN_CHAPTER_WORDS);
  if (!first) return { html, words: 0 };
  const before: Text[] = [];
  const inside = (n: AnyNode) => {
    for (let p: AnyNode | null = n; p; p = p.parent) if (p === first.e) return true;
    return false;
  };
  for (const { node } of piecesOf(body)) {
    if (inside(node)) break;
    before.push(node);
  }
  // Story text before it (the rest of a chapter that loads in pieces): nothing is touched.
  if (hasStory(body, new Set(before))) return { html, words: 0 };
  let words = 0;
  for (const node of before) {
    words += wordsOf(node.data);
    takeOut(node);
  }
  return { html: before.length ? render(doc, { encodeEntities: 'utf8' }) : html, heading: first.text, words };
}

function headingNumber(e: Element, numberOf: (s: string) => number | undefined): number | undefined {
  // Cheap first: a chapter's whole container isn't a heading.
  if (e.children.length > 6) return undefined;
  const lines = blockText(e).split('\n');
  if (lines.length !== 1 || !/^\p{L}/u.test(lines[0]) || !isChapterHeading(lines[0])) return undefined;
  return numberOf(lines[0]);
}
