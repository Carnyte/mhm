// Compares what the app saved with what the pages showed (pageText.ts): the real clipping test's verdict
// (docs/clipping/p-clip4.md G-1). It knows no site: the chapter's box is the one that holds its paragraphs.
//
// Fails: paragraphs of the chapter's box that aren't in the clip, text no page showed, text twice or in another
// order, a chapter saved into another, skipped or repeated numbers, one name twice, a name the page doesn't have.
// Notes: a chapter far shorter than the rest or without a number. Text from other boxes in between (comment counts, adverts) is only noted.

import { clipChapterNumber } from '../../src/import/clip';
import { countWords, htmlToText } from '../../src/utils/format';
import type { PageText } from './pageText';

export interface Saved {
  title: string;
  html: string;
  url: string;
}

export interface Piece {
  words: number;
  /** The box it's in, for finding it on the page. */
  where: string;
  text: string;
}

export interface ChapterResult {
  title: string;
  words: number;
  /** The chapter's text the page shows and the clip lacks. */
  lost: Piece[];
  /** Text of other boxes between the chapter's paragraphs, rightly left out as far as this can tell. */
  boxes: Piece[];
  /** In the clip, on no page. */
  added: Piece[];
  /** In the clip again, or out of the page's order. */
  twice: Piece[];
  /** In the clip, but from outside the chapter's place on the page: a button's label, a menu. */
  strays: Piece[];
  problems: string[];
  /** Worth a look, no fault by itself: writers do these on purpose. */
  notes: string[];
}

export interface RunResult {
  chapters: ChapterResult[];
  problems: string[];
  ok: boolean;
}

/** The site's own links to the chapters around ("Last Chapter  Next Chapter"): no part of the story; nor what a player says to old browsers. */
const TURNS = /\b(?:next|previous|prev|last|first)(?: (?:chapter|episode|part|page))?\b/gi;
const turning = (s: string) => {
  const rest = s.replace(TURNS, '');
  // "Next page 1 2 3".
  return !squash(rest) || (rest !== s && !squash(rest.replace(/\d+/g, ''))) || /\brequires? a modern (?:internet |web )?browser\b/i.test(s);
};

/** Letters and digits only: spacing, quotes and dashes are changed by the cleanup on purpose. */
const squash = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** From here on a paragraph is found by its text alone; shorter ones ("Yes.") only between their neighbours. */
const LONG = 24;

const entities = (s: string) =>
  s.replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n: string) => String.fromCodePoint(/^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n)));

/** A saved chapter's paragraphs, without its headings (the app may write those itself). */
export function paragraphs(html: string): string[] {
  return entities(htmlToText(html.replace(/<h([1-6])\b[\s\S]*?<\/h\1>/gi, '\n').replace(/<\/(?:blockquote|section|article|pre|tr|td|dd|dt|summary|figcaption)>|<hr[^>]*>/gi, '\n')))
    .split('\n')
    .map((p) => p.trim())
    .filter((p) => squash(p));
}

interface Lines {
  all: string;
  /** Where each block starts in `all`. */
  at: number[];
  keys: string[];
}
const linesOf = (page: PageText): Lines => {
  const at: number[] = [];
  const keys = page.blocks.map((b) => squash(b[1]));
  let n = 0;
  for (const k of keys) {
    at.push(n);
    n += k.length;
  }
  return { all: keys.join(''), at, keys };
};

interface Match {
  spans: [number, number][];
  chars: number;
  missing: number[];
  twice: number[];
}

/** Where a chapter's paragraphs are in a page's text. */
function align(keys: string[], page: Lines): Match {
  const spot: (number | undefined)[] = keys.map(() => undefined);
  const missing: number[] = [];
  const twice: number[] = [];
  let from = 0;
  keys.forEach((k, i) => {
    if (k.length < LONG) return;
    let p = page.all.indexOf(k, from);
    if (p < 0) {
      p = page.all.indexOf(k);
      (p < 0 ? missing : twice).push(i);
      return;
    }
    spot[i] = p;
    from = p + k.length;
  });
  // A line two chapters share (the last of one opening the next) belongs with the rest of this one: the closest fit.
  let to = page.all.length;
  for (let i = keys.length - 1; i >= 0; i--) {
    if (spot[i] == null) continue;
    if (to < page.all.length) spot[i] = Math.max(spot[i]!, page.all.lastIndexOf(keys[i], to - keys[i].length));
    to = spot[i]!;
  }
  let after = -1;
  keys.forEach((k, i) => {
    if (spot[i] != null) return void (after = spot[i]! + k.length);
    if (k.length >= LONG) return;
    const next = spot.findIndex((s, j) => j > i && s != null);
    const end = next < 0 ? page.all.length : spot[next]!;
    // Before the first long paragraph: the last place it could be, right above it.
    const p = after < 0 ? page.all.lastIndexOf(k, end - k.length) : page.all.indexOf(k, after);
    if (p < 0 || p + k.length > end) return void missing.push(i);
    spot[i] = p;
    after = p + k.length;
  });
  const spans = keys.flatMap((k, i): [number, number][] => (spot[i] == null ? [] : [[spot[i]!, spot[i]! + k.length]]));
  return { spans, chars: spans.reduce((n, [a, b]) => n + b - a, 0), missing, twice };
}

const piece = (page: PageText, i: number): Piece => {
  const names: string[] = [];
  for (let b = page.blocks[i][0]; b >= 0 && names.length < 3; b = page.boxes[b][0]) names.unshift(page.boxes[b][1]);
  return { words: countWords(page.blocks[i][1]), where: names.join(' > '), text: page.blocks[i][1] };
};
const own = (text: string): Piece => ({ words: countWords(text), where: 'clip', text });
const words = (ps: Piece[]) => ps.reduce((n, p) => n + p.words, 0);

/** The chapter's name without its number: "Chapter 12: The Fall" → "The Fall". */
const nameOf = (title: string) => title.replace(/^\s*(?:(?:chapter|chap\.?|ch\.?|episode|ep\.?|part)\s*)?\d{1,5}\s*(?:화|회)?\s*[.:–—-]*\s*/i, '');

/** Several looks as one page, for a chapter that runs over several web pages. */
function together(pages: PageText[]): PageText {
  const out: PageText = { url: pages[0].url, title: pages.map((p) => p.title).join(' '), boxes: [], blocks: [] };
  for (const p of pages) {
    const n = out.boxes.length;
    for (const [parent, name] of p.boxes) out.boxes.push([parent < 0 ? -1 : parent + n, name]);
    for (const [box, text, heading, pinned] of p.blocks) out.blocks.push([box + n, text, heading, pinned]);
  }
  return out;
}

/** The looks a chapter is spread over: with some of its long paragraphs on each and none of them all. */
function spread(keys: string[], pages: PageText[]): PageText | undefined {
  const long = keys.filter((k) => k.length >= LONG);
  const has = pages.map((p) => {
    const { all } = linesOf(p);
    return new Set(long.filter((k) => all.includes(k)));
  });
  const parts: number[] = [];
  const found = new Set<string>();
  pages.forEach((p, i) => {
    // Another look at the same page, or only the site's own lines.
    if (has[i].size < 3 || [...has[i]].filter((k) => !found.has(k)).length < 3) return;
    has[i].forEach((k) => found.add(k));
    parts.push(i);
  });
  return parts.length > 1 && has.every((h) => h.size < long.length) ? together(parts.map((i) => pages[i])) : undefined;
}

export function compareRun(saved: Saved[], looks: PageText[], expected?: number): RunResult {
  const pages = [...looks, ...saved.flatMap((c) => spread(paragraphs(c.html).map(squash), looks) ?? [])];
  const lines = pages.map(linesOf);
  const keysOf = saved.map((c) => paragraphs(c.html).map(squash));
  const matches = saved.map((_, c) => {
    // The last page showing the most of it: text that came later shows there.
    let best = -1;
    let m: Match = { spans: [], chars: 0, missing: keysOf[c].map((_k, i) => i), twice: [] };
    lines.forEach((page, i) => {
      const x = align(keysOf[c], page);
      if (x.chars && x.chars >= m.chars) [best, m] = [i, x];
    });
    return { page: best, ...m };
  });
  const chapters = saved.map((c, n): ChapterResult => {
    const m = matches[n];
    const text = paragraphs(c.html);
    const r: ChapterResult = { title: c.title, words: countWords(text.join(' ')), lost: [], boxes: [], added: m.missing.map((i) => own(text[i])), twice: m.twice.map((i) => own(text[i])), strays: [], problems: [], notes: [] };
    const page = pages[m.page];
    if (!page) {
      r.problems.push('no page showed this text');
      return r;
    }
    const { at, keys } = lines[m.page];
    const whole = squash(entities(htmlToText(c.html))) + squash(c.title);
    const covers = (spans: [number, number][], i: number) => spans.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, at[i] + keys[i].length) - Math.max(a, at[i])), 0) / keys[i].length;
    const mine = page.blocks.map((_, i) => !!keys[i] && covers(m.spans, i) > 0.5);
    const others = matches.filter((x, i) => i !== n && x.page === m.page).flatMap((x) => x.spans);
    const theirs = (i: number) => !!keys[i] && covers(others, i) > 0.5;
    // The chapter's place: the smallest box holding nearly all of its text.
    const up = (i: number) => {
      const out: number[] = [];
      for (let x = page.blocks[i][0]; x >= 0; x = page.boxes[x][0]) out.push(x);
      return out;
    };
    const held = new Map<number, number>();
    mine.forEach((yes, i) => yes && up(i).forEach((x) => held.set(x, (held.get(x) ?? 0) + keys[i].length)));
    const all = mine.reduce((n0, yes, i) => n0 + (yes ? keys[i].length : 0), 0);
    // Boxes are numbered from the outside in, so the last one that fits is the smallest.
    const place = Math.max(-1, ...[...held].filter(([, chars]) => chars >= all * 0.9).map(([x]) => x));
    const inPlace = (i: number) => place < 0 || up(i).includes(place);
    // Paragraphs sit side by side in the same box, or (lines split by <br>) are that box's own text.
    const parent = (i: number) => page.boxes[page.blocks[i][0]]?.[0] ?? -1;
    const around = new Set<number>();
    mine.forEach((yes, i) => yes && inPlace(i) && around.add(parent(i)) && around.add(page.blocks[i][0]));
    const atHome = (i: number) => inPlace(i) && (around.has(parent(i)) || around.has(page.blocks[i][0]));
    mine.forEach((yes, i) => {
      if (!yes || inPlace(i)) return;
      // The story's or the chapter's own name above the text is no stray.
      if (!squash(`${c.title} ${page.title}`).includes(keys[i])) r.strays.push(piece(page, i));
      mine[i] = false;
    });
    const first = mine.indexOf(true);
    const last = mine.lastIndexOf(true);
    const miss = (i: number, edge: boolean) => {
      if (!keys[i] || mine[i] || turning(page.blocks[i][1]) || covers(m.spans, i) > 0.5 || page.blocks[i][3]) return;
      const p = piece(page, i);
      // A heading inside the chapter: kept as one, or worth a look.
      if (page.blocks[i][2]) whole.includes(keys[i]) || edge || r.boxes.push(p);
      else if (atHome(i)) r.lost.push(p);
      else if (!edge) r.boxes.push(p);
    };
    const named = (i: number) => page.blocks[i][2] === 1 || theirs(i) || squash(c.title).includes(keys[i] || '-') || clipChapterNumber(page.blocks[i][1]) != null && keys[i].length < 80;
    for (let i = first - 1; i >= 0 && !named(i); i--) miss(i, true);
    for (let i = first; i <= last; i++) if (!theirs(i)) miss(i, false);
    for (let i = last + 1; i < page.blocks.length && !named(i); i++) miss(i, true);

    if (r.lost.length) r.problems.push(`missing: ${r.lost.length} paragraphs (${words(r.lost)} words)`);
    if (r.added.length) r.problems.push(`not on the page: ${r.added.length} paragraphs (${words(r.added)} words)`);
    if (r.strays.length) r.problems.push(`from elsewhere on the page: ${r.strays.length} pieces (${words(r.strays)} words)`);
    if (r.twice.length) r.problems.push(`twice or out of order: ${r.twice.length} paragraphs (${words(r.twice)} words)`);
    const name = squash(nameOf(c.title));
    const shown = squash(page.title) + ' ' + page.blocks.map((b) => (b[1].length < 200 ? squash(b[1]) : '')).join(' ');
    if (name && !shown.includes(name)) r.problems.push('its name isn’t on the page');
    return r;
  });

  const problems: string[] = [];
  // "1.1", "1.2", "2.1": parts and their chapters, which say nothing by the first number alone.
  const numbers = saved.map((c) => (/(?:^|\s)\d+\.\d+\s*$/.test(c.title) ? undefined : clipChapterNumber(c.title)));
  const lengths = chapters.map((c) => c.words).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)] ?? 0;
  chapters.forEach((c, i) => {
    if (c.words < median * 0.35) c.notes.push(`far shorter than the others (${c.words} words, they have about ${median})`);
    if (i && numbers[i] == null && numbers[i - 1] != null) c.notes.push('no number, unlike the one before');
    if (i && numbers[i] != null && numbers[i - 1] != null && numbers[i] !== numbers[i - 1]! + 1) c.problems.push(`number ${numbers[i]} after ${numbers[i - 1]}`);
    for (let j = 0; j < i; j++) {
      if (squash(saved[j].title) === squash(saved[i].title)) c.problems.push(`same name as chapter ${j + 1}`);
      const old = new Set(keysOf[j].filter((k) => k.length >= LONG));
      const again = keysOf[i].filter((k) => old.has(k));
      // One repeated line is a recap; more is the chapter before saved again.
      if (again.length > 1) c.problems.push(`${again.length} paragraphs of chapter ${j + 1} are in it too`);
    }
  });
  if (expected != null && saved.length !== expected) problems.push(`${saved.length} chapters saved, ${expected} asked for`);
  return { chapters, problems, ok: !problems.length && chapters.every((c) => !c.problems.length) };
}

/** The verdict as text. Without `show`: names, counts and boxes, never the story's text. */
export function verdict(r: RunResult, show = false): string {
  const out = [r.ok ? 'OK' : 'NOT OK', ...r.problems.map((p) => `  ! ${p}`)];
  const list = (label: string, ps: Piece[]) => {
    const by = new Map<string, Piece[]>();
    for (const p of ps) by.set(p.where, [...(by.get(p.where) ?? []), p]);
    for (const [where, x] of by) out.push(`      ${label}: ${x.length} × in ${where}, ${words(x)} words${show ? `: “${x[0].text.slice(0, 80)}”` : ''}`);
  };
  r.chapters.forEach((c, i) => {
    out.push(`${c.problems.length ? '✗' : '✓'} ${i + 1}. ${c.title} · ${c.words} words`);
    for (const p of c.problems) out.push(`    ! ${p}`);
    for (const p of c.notes) out.push(`    ? ${p}`);
    list('missing', c.lost);
    list('added', c.added);
    list('twice', c.twice);
    list('from elsewhere', c.strays);
    list('left out (other boxes)', c.boxes);
  });
  return out.join('\n');
}
