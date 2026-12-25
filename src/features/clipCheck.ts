// A clipped story looking over its own chapters (docs/clipping/p-clip4.md G-2): what may have gone wrong while
// clipping, told from the saved text alone. A skipped number, one name on several chapters, text of an earlier
// chapter, a chapter with nothing in it, far shorter than the rest or ending in mid-sentence, the same lines at the
// end of every chapter (a site's boxes). Doubts, not errors: writers do all of these on purpose too, so the user can
// say it's fine. Pure TypeScript; nothing is changed, nothing about the story leaves the phone.

import { clipChapterNumber } from '../import/clip';
import { countWords, htmlToText, pluralize } from '../utils/format';

export type DoubtKind = 'gap' | 'order' | 'name' | 'repeat' | 'empty' | 'short' | 'cut' | 'lines';

export interface Doubt {
  kind: DoubtKind;
  /** The chapter it's about, by its place in the story. */
  chapter: number;
  /** Its name, shortened. */
  name: string;
  /** What the user reads. */
  text: string;
  /** The same doubt about the same text has the same id: "it's fine" is remembered by it. */
  id: string;
}

/** What's kept of a chapter while checking: numbers and prints, not its text. */
export interface ChapterPrint {
  title: string;
  number?: number;
  words: number;
  /** Its longer paragraphs. */
  paras: { print: number; words: number }[];
  /** Its last paragraph, whatever its length (0: none). */
  last: number;
  lastWords: number;
  /** It stops in mid-sentence. */
  open: boolean;
}

/** Where the ids of doubts the user said are fine are kept (kv). */
export const fineKey = (story: string) => `clipFine:${story}`;

/** What was noticed last time, and about which chapters (kv): a story that hasn't changed isn't read through again. */
export const checkedKey = (story: string) => `clipChecked:${story}`;
/** Goes up when the check itself changes: older results then don't count. */
export const CHECK_VERSION = 1;

export interface Checked {
  v: number;
  /** The story as it was (storyPrint). */
  of: string;
  doubts: Doubt[];
}

/** Changes with the story's chapters: added, removed, renamed or gone on with. */
export function storyPrint(s: { chapters: number; words?: number; updated?: number; chapterTitles?: string[]; local?: { size: number } }): string {
  return [s.chapters, s.words ?? 0, s.updated ?? 0, s.local?.size ?? 0, printOf((s.chapterTitles ?? []).join('\n'))].join(':');
}

/** Letters a paragraph needs to be told from any other. */
const LONG = 40;
/** From this many chapters on, "the others" says something. */
const ENOUGH = 4;
/** Words of an earlier chapter found again: a recap is shorter. */
const REPEAT_WORDS = 150;
/** Titles of chapters that are short, or stop, as the writer meant. */
const ASIDE = /\b(?:note|notice|announcement|hiatus|update|interlude|intermission|prologue|epilogue|afterword|foreword|preface|extra|bonus|side story|teaser|preview|glossary|characters?|(?:book|volume|part) [\divxlc]+\b(?!.*chapter)|illustrations?|q ?& ?a|poll|schedule)\b|공지|후기|외전|公告|番外|お知らせ/i;

const squash = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function printOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h || 1;
}

export function chapterPrint(title: string, html: string): ChapterPrint {
  const lines = htmlToText(html.replace(/<\/(?:blockquote|section|article|pre|tr)>/gi, '\n'))
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => squash(l));
  const paras: ChapterPrint['paras'] = [];
  let words = 0;
  for (const l of lines) {
    const key = squash(l);
    const n = Math.max(countWords(l), Math.floor(key.length / 8));
    words += n;
    if (key.length >= LONG) paras.push({ print: printOf(key), words: n });
  }
  const end = lines[lines.length - 1] ?? '';
  return {
    title,
    number: clipChapterNumber(title),
    words,
    paras,
    last: end ? printOf(squash(end)) : 0,
    lastWords: countWords(end),
    // A signature or "To be continued" is short; a sentence that loses its end is not.
    open: countWords(end) >= 8 && /[\p{Ll},;]$/u.test(end),
  };
}

/** "3", "3 and 4", "3 to 9". */
const range = (a: number, b: number) => (a === b ? `${a}` : b === a + 1 ? `${a} and ${b}` : `${a} to ${b}`);

const nameOf = (c: ChapterPrint, i: number) => (c.title.length > 40 ? `${c.title.slice(0, 39).trim()}…` : c.title) || `Chapter ${i + 1}`;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

export function checkChapters(all: ChapterPrint[]): Doubt[] {
  const out: Doubt[] = [];
  const add = (kind: DoubtKind, i: number, text: string, about: string | number = '') => out.push({ kind, chapter: i + 1, name: nameOf(all[i], i), text, id: `${kind}:${i + 1}:${about}` });

  // Numbers. A new part may start again at 1; chapters without a number may stand for the ones missing.
  let prev: number | undefined;
  let unnumbered = 0;
  all.forEach((c, i) => {
    if (c.number == null) return void unnumbered++;
    if (prev != null) {
      const missing = c.number - prev - 1 - unnumbered;
      if (missing > 0) add('gap', i, unnumbered ? `${pluralize(missing, 'chapter')} between ${prev} and ${c.number} may be missing.` : `Chapter ${range(prev + 1, c.number - 1)} may be missing: ${c.number} comes right after ${prev}.`, `${prev}-${c.number}`);
      else if (c.number < prev && c.number > 1) add('order', i, `Chapter ${c.number} comes after chapter ${prev}.`, `${prev}-${c.number}`);
    }
    prev = c.number;
    unnumbered = 0;
  });

  // One name on several chapters. Without a number ("Interlude") only side by side.
  const names = new Map<string, number[]>();
  all.forEach((c, i) => {
    const key = squash(c.title);
    if (key) names.set(key, [...(names.get(key) ?? []), i]);
  });
  for (const at of names.values()) {
    if (at.length < 2 || (all[at[0]].number == null && !at.some((i, k) => k && i === at[k - 1] + 1))) continue;
    const others = at.slice(0, -1).map((i) => i + 1);
    add('name', at[at.length - 1], at.length > 3 ? `${at.length} chapters have the same name.` : `Another chapter has the same name (number ${others.join(' and ')} in the list).`, at.length);
  }

  // Paragraphs that keep coming back are the site's or the writer's own, not a chapter's.
  const seen = new Map<number, Set<number>>();
  all.forEach((c, i) => c.paras.forEach((p) => seen.set(p.print, (seen.get(p.print) ?? new Set()).add(i))));
  const usual = (print: number) => (seen.get(print)?.size ?? 0) > 2 && (seen.get(print)?.size ?? 0) > all.length * 0.2;
  all.forEach((c, i) => {
    const shared = new Map<number, number>();
    for (const p of c.paras) if (!usual(p.print)) for (const j of seen.get(p.print)!) if (j < i) shared.set(j, (shared.get(j) ?? 0) + p.words);
    const [from, words] = [...shared].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0];
    const share = c.words ? words / c.words : 0;
    if (share >= 0.8) add('repeat', i, `It has the same text as “${nameOf(all[from], from)}”.`, c.words);
    else if (words >= REPEAT_WORDS || (share >= 0.3 && words >= 60)) add('repeat', i, `About ${words.toLocaleString('en-US')} words of “${nameOf(all[from], from)}” are in it again.`, words);
  });

  const usualWords = median(all.map((c) => c.words));
  const ended = all.filter((c) => !c.open).length;
  all.forEach((c, i) => {
    if (!c.words) return add('empty', i, 'It has no text.');
    if (all.length < ENOUGH || ASIDE.test(c.title)) return;
    if (usualWords >= 300 && c.words < usualWords * 0.25) add('short', i, `It’s much shorter than the others: ${pluralize(c.words, 'word')}, they have about ${usualWords.toLocaleString('en-US')}.`, c.words);
    else if (c.open && ended >= all.length * 0.75) add('cut', i, 'It seems to stop in mid-sentence.', c.words);
  });

  // The same last line everywhere: a button's label or a box taken along.
  const lasts = new Map<number, number[]>();
  all.forEach((c, i) => c.last && lasts.set(c.last, [...(lasts.get(c.last) ?? []), i]));
  for (const [print, at] of lasts) {
    if (at.length < ENOUGH || at.length < all.length * 0.5) continue;
    add('lines', at[0], `${at.length} chapters end with the same line (${pluralize(all[at[0]].lastWords, 'word')}): the site’s or the writer’s?`, print);
  }
  return out.sort((a, b) => a.chapter - b.chapter);
}

/** "Worth a look: “Chapter 8”. Chapter 7 may be missing …" for a run's last word; '' without doubts. */
export function doubtSummary(doubts: Doubt[]): string {
  if (!doubts.length) return '';
  const [first] = doubts;
  return doubts.length === 1 ? `Worth a look: “${first.name}”. ${first.text}` : `Worth a look: ${doubts.length} things FicShelf noticed (see the story’s page).`;
}

/** For "What Clip sees": which doubts, where, without names or text. */
export function doubtReport(chapters: ChapterPrint[], doubts: Doubt[]): string {
  const n = chapters.map((c) => c.number).filter((x) => x != null);
  const numbers = n.length ? `numbers ${n[0]} to ${n[n.length - 1]}, ${chapters.length - n.length} without` : 'no numbers';
  return `Story so far: ${pluralize(chapters.length, 'chapter')} (${numbers}), about ${median(chapters.map((c) => c.words)).toLocaleString('en-US')} words each · noticed: ${doubts.length ? doubts.slice(0, 20).map((d) => `${d.kind} at ${d.chapter}`).join(', ') : 'nothing odd'}`;
}
