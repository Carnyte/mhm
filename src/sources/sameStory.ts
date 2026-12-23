// The same story on two sites: what to search the other site for, how alike a result is, and which of its
// chapters is which. Pure functions (src/features/elsewhere.ts moves the reading place with them).

import type { ChapterRemap } from './remap';

/** What's known of a story on either side: a library record or a site's row. */
export interface Likeable {
  title: string;
  author?: { name: string };
  coAuthors?: { name: string }[];
  fandom?: string;
  fandoms?: string[];
  chapters: number;
  words: number;
}

const squash = (s: string | undefined) => (s ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * A title as words to search for: no punctuation (it means something to some sites' search), and no
 * "[Complete]" or "(Rewrite)" unless that's all there is. At most 12 words.
 */
export function searchWords(title: string): string {
  const words = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}'’]+/gu, ' ').replace(/(^|\s)['’]+|['’]+(?=\s|$)/gu, '$1').trim().split(/\s+/).filter(Boolean);
  const bare = words(title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' '));
  return (bare.length ? bare : words(title)).slice(0, 12).join(' ');
}

export interface Likeness {
  /** Higher is more alike. */
  score: number;
  /** Same title, and nothing known speaks against it but a pen name. */
  likely: boolean;
  /** What's the same, for the user: "Same title and author · 12 chapters, like yours". */
  why: string;
}

const authors = (s: Likeable) => [s.author, ...(s.coAuthors ?? [])].map((a) => squash(a?.name)).filter(Boolean);
const fandomWords = (s: Likeable) => new Set([...(s.fandoms ?? []), s.fandom ?? ''].join(' ').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);

export function likeness(mine: Likeable, other: Likeable): Likeness {
  const a = squash(searchWords(mine.title));
  const b = squash(searchWords(other.title));
  const title = !!a && a === b;
  const partly = !title && a.length >= 5 && b.length >= 5 && (a.includes(b) || b.includes(a));
  const names = authors(mine);
  const author = authors(other).some((n) => names.includes(n));
  const chapters = mine.chapters > 1 && mine.chapters === other.chapters;
  const near = mine.words > 0 && other.words > 0 && Math.abs(mine.words - other.words) <= Math.max(mine.words, other.words) * 0.05;
  const theirs = fandomWords(other);
  const fandom = [...fandomWords(mine)].some((w) => theirs.has(w));
  const score = (title ? 50 : partly ? 20 : 0) + (author ? 35 : 0) + (near ? 15 : 0) + (chapters ? 8 : 0) + (fandom ? 10 : 0);
  const same = [title ? 'title' : '', author ? 'author' : '', fandom ? 'fandom' : ''].filter(Boolean);
  const why = [
    same.length ? `Same ${same.length > 1 ? `${same.slice(0, -1).join(', ')} and ${same[same.length - 1]}` : same[0]}` : partly ? 'Similar title' : '',
    near ? 'about the same length' : '',
    chapters ? `${other.chapters} chapters, like yours` : '',
  ].filter(Boolean);
  return { score, likely: title && (author || near || (chapters && fandom)), why: why.join(' · ') };
}

/** Results most like the story first; the site's own order between equals. */
export function byLikeness<T extends Likeable>(mine: Likeable, list: readonly T[]): { story: T; like: Likeness }[] {
  return list.map((story, i) => ({ story, i, like: likeness(mine, story) })).sort((x, y) => y.like.score - x.like.score || x.i - y.i);
}

/** What a chapter goes by: its name without the number ("Chapter 12: Rain" → "rain"), or its number when that's all it has ("#12"). */
function nameOf(title: string | undefined): string {
  const t = (title ?? '').trim();
  const rest = t.replace(/^(?:(?:chapter|chap\.?|ch\.?|episode|ep\.?|part)\s*)?\d{1,5}\s*(?:[.:)\-–—]+\s*|\s+|$)/i, '');
  const n = t.match(/\d{1,5}/);
  return squash(rest) || (n ? `#${Number(n[0])}` : '');
}

/** Names a story uses this often ("Interlude") don't tell its chapters apart. */
const TOO_COMMON = 8;

function namesOf(titles: readonly string[]): string[] {
  const names = titles.map(nameOf);
  const times = new Map<string, number>();
  for (const n of names) times.set(n, (times.get(n) ?? 0) + 1);
  return names.map((n) => (times.get(n)! > TOO_COMMON ? '' : n));
}

/**
 * Where each of a story's chapters is in another copy of it: the chapter of the same name (or
 * number, when it has no name), later than the one before it; between those, by counting on from the last match (a prologue posted as a chapter of
 * its own shifts all after it). Chapters the other copy doesn't have are `removed`. `named`: how many went by name.
 */
export function matchChapters(mine: readonly string[], theirs: readonly string[]): ChapterRemap & { named: number } {
  const at = new Map<string, number[]>();
  namesOf(theirs).forEach((n, j) => n && at.set(n, [...(at.get(n) ?? []), j + 1]));
  // The longest run of chapters with the same name in the same order (one title out of place throws nothing off).
  const pairs: [number, number][] = [];
  namesOf(mine).forEach((n, i) => {
    for (const j of (n && at.get(n)) || []) pairs.push([i + 1, j]);
  });
  // Longest strictly increasing run in both; equal names nearest their own place first.
  pairs.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  const tails: number[] = [];
  const before: number[] = [];
  pairs.forEach(([, to], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < to) lo = mid + 1;
      else hi = mid;
    }
    before[k] = lo ? tails[lo - 1] : -1;
    tails[lo] = k;
  });
  const anchors = new Map<number, number>();
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = before[k]) anchors.set(pairs[k][0], pairs[k][1]);

  const moves: Record<number, number> = {};
  const removed: number[] = [];
  const order = [...anchors].sort((x, y) => x[0] - y[0]);
  let last: [number, number] | undefined;
  let upcoming = 0;
  for (let n = 1; n <= mine.length; n++) {
    let to = anchors.get(n);
    if (to != null) last = [n, to];
    else {
      // Before the first match, count back from it; after one, on from it; never past the next.
      while (upcoming < order.length && order[upcoming][0] < n) upcoming++;
      const next = order[upcoming];
      to = last ? last[1] + (n - last[0]) : next ? next[1] - (next[0] - n) : n;
      if (to < 1 || to > theirs.length || (next && to >= next[1])) to = undefined;
    }
    if (to == null) removed.push(n);
    else moves[n] = to;
  }
  const changed = removed.length > 0 || Object.entries(moves).some(([from, to]) => Number(from) !== to);
  return { moves, removed, changed, named: anchors.size };
}
