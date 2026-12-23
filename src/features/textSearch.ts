// "Search inside stories": a line or a name in the text of every story saved on this phone (imported,
// clipped, downloaded). Nothing is asked of any site and no index is kept: SQLite picks the chapters that have the
// query's longest word, a few at a time, and the whole query is then looked for in their text, whatever
// markup is in between, straight or curly quotes, one space or a line break.

import { chapterStore } from '../db/kv';
import type { StoryKey } from '../sources/keys';
import { libraryStore, type LibraryStory } from '../state/library';
import { htmlToText } from '../utils/format';

export interface TextHit {
  story: LibraryStory;
  chapter: number;
  /** How often it's in the chapter. */
  count: number;
  /** The first one with the words around it. */
  before: string;
  match: string;
  after: string;
  /** Where it is in the chapter, 0 to 1. */
  place: number;
}

/** Chapters looked at between two pauses, and hits after which the rest is left out. */
const BATCH = 12;
export const MAX_HITS = 200;
const AROUND = 70;

const QUOTES: Record<string, string> = { '‘': "'", '’': "'", 'ʼ': "'", '“': '"', '”': '"', '«': '"', '»': '"', '–': '-', '—': '-', '\u00a0': ' ' };

/** Lower case with plain quotes, dashes and spaces, the same length as the text (so places in it stay right). */
export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const l = QUOTES[ch] ?? ch.toLowerCase();
    out += l.length === 1 ? l : ch;
  }
  return out;
}

export const cleanQuery = (q: string) => fold(q).replace(/\s+/g, ' ').trim();

/** Too short to be worth looking for (one letter; one character is a word in Chinese or Japanese). */
export const tooShort = (q: string) => {
  const c = cleanQuery(q);
  return /^[\x00-\u024f]*$/.test(c) ? c.length < 2 : !c;
};

/**
 * What to ask SQLite for: the longest run of plain letters and digits, or, without one, the query's longest word with a
 * wildcard for every letter that has two cases (LIKE only knows those of ASCII).
 */
export function likePattern(q: string): string {
  const runs = cleanQuery(q).match(/[a-z0-9]{2,}/g) ?? [];
  const longest = (list: string[]) => list.reduce((a, b) => (b.length > a.length ? b : a), '');
  const word = longest(runs);
  if (word) return `%${word}%`;
  const any = longest(cleanQuery(q).match(/[\p{L}\p{N}]+/gu) ?? []);
  return `%${[...any].map((ch) => (ch.toLowerCase() !== ch.toUpperCase() ? '_' : ch)).join('')}%`;
}

/** The query in one chapter's HTML. */
export function findInChapter(html: string, query: string): Omit<TextHit, 'story' | 'chapter'> | undefined {
  const text = htmlToText(html).replace(/\s+/g, ' ');
  const folded = fold(text);
  const at = folded.indexOf(query);
  if (at < 0) return undefined;
  let count = 0;
  for (let i = at; i >= 0; i = folded.indexOf(query, i + query.length)) count++;
  const end = at + query.length;
  const from = Math.max(0, at - AROUND);
  const to = Math.min(text.length, end + AROUND);
  return {
    count,
    // Whole words at either end.
    before: (from ? '…' : '') + (from ? text.slice(from, at).replace(/^\S*\s/, '') : text.slice(0, at)),
    match: text.slice(at, end),
    after: (to < text.length ? text.slice(end, to).replace(/\s\S*$/, '') : text.slice(end)) + (to < text.length ? '…' : ''),
    place: text.length ? at / text.length : 0,
  };
}

export interface SearchDone {
  hits: number;
  /** There were more than MAX_HITS chapters. */
  more: boolean;
}

/** Looks through every saved chapter; `onHits` gets them as they're found. Stops when `signal` says so. */
export async function searchText(q: string, onHits: (hits: TextHit[]) => void, signal: AbortSignal): Promise<SearchDone> {
  const query = cleanQuery(q);
  if (tooShort(q)) return { hits: 0, more: false };
  const pattern = likePattern(q);
  let after: { key: StoryKey; number: number } | undefined;
  let hits = 0;
  for (;;) {
    const rows = await chapterStore.findLike(pattern, after, BATCH);
    if (signal.aborted) return { hits, more: false };
    const found: TextHit[] = [];
    for (const r of rows) {
      // Text without a story: a chapter opened once from a story that isn't in the library.
      const story = libraryStore.get().stories[r.key];
      const hit = story && findInChapter(r.html, query);
      if (!hit) continue;
      if (hits + found.length >= MAX_HITS) {
        onHits(found);
        return { hits: hits + found.length, more: true };
      }
      found.push({ story, chapter: r.number, ...hit });
    }
    hits += found.length;
    if (found.length) onHits(found);
    if (rows.length < BATCH) return { hits, more: false };
    after = rows[rows.length - 1];
    await new Promise((res) => setTimeout(res, 0));
    if (signal.aborted) return { hits, more: false };
  }
}
