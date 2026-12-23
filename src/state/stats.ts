// Reading stats: how long and how much the user read and listened, day by day, on this phone only (and in
// the full backup). One small record per day in kv ('stats:2026-12-23').
//
// Time is meant to be honest. The reader says where the page is as it moves; the time between two moves
// counts up to a few minutes (a page left open while making tea doesn't), and words count only as fast as
// someone could read them, so leafing through or jumping ahead adds next to nothing. While the audiobook
// reads the chapter on screen, that's listening, not both.

import { kv } from '../db/kv';
import { isStoryKey, type StoryKey } from '../sources/keys';
import { playerStore } from '../audio/state';
import { onChapterFinished } from './library';
import { settingsStore } from './settings';
import { createStore, useStore } from './store';

export interface DayStats {
  /** Milliseconds read and listened. */
  read: number;
  listen: number;
  /** Words read and heard. */
  words: number;
  heard: number;
  /** Chapters finished for the first time, either way. */
  chapters: number;
  /** Milliseconds per story, both ways. */
  stories: Record<string, number>;
}

/** By local day, 'YYYY-MM-DD'. */
export type Stats = Record<string, DayStats>;

const PREFIX = 'stats:';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** The longest one look at a page counts for. */
export const MAX_SPAN_MS = 3 * 60_000;
/** Faster than this isn't reading. */
export const MAX_WPM = 700;
const FLUSH_MS = 5000;

const EMPTY: DayStats = { read: 0, listen: 0, words: 0, heard: 0, chapters: 0, stories: {} };

export function dayKey(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Noon of a day, for counting days without daylight saving getting in the way. */
const noon = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};
const daysBetween = (a: string, b: string) => Math.round((noon(b) - noon(a)) / DAY_MS);
const dayBefore = (day: string, n = 1) => {
  const [y, m, d] = day.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d - n, 12).getTime());
};

const num = (x: unknown, max: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(Math.round(x), max) : 0);

export function normalizeDay(raw: unknown): DayStats | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const stories: Record<string, number> = {};
  if (o.stories && typeof o.stories === 'object') for (const [k, v] of Object.entries(o.stories)) if (isStoryKey(k) && num(v, DAY_MS)) stories[k] = num(v, DAY_MS);
  return { read: num(o.read, DAY_MS), listen: num(o.listen, DAY_MS), words: num(o.words, 1e7), heard: num(o.heard, 1e7), chapters: num(o.chapters, 1e4), stories };
}

function load(): Stats {
  const out: Stats = {};
  try {
    for (const [k, v] of kv.entriesSync<unknown>(PREFIX)) {
      const day = k.slice(PREFIX.length);
      const s = DAY.test(day) ? normalizeDay(v) : undefined;
      if (s) out[day] = s;
    }
  } catch {
    // Stats are an extra: without them the app works as ever.
  }
  return out;
}

export const statsStore = createStore<Stats>(load());
export const useStats = () => useStore(statsStore);
export const keepsStats = () => settingsStore.get().keepStats !== false;

const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Writes what changed now (the app is leaving the screen). */
export function flushStats() {
  clearTimeout(timer);
  timer = undefined;
  const all = statsStore.get();
  for (const day of dirty) if (all[day]) kv.set(PREFIX + day, all[day]).catch(() => {});
  dirty.clear();
}

/** Adds to a day. */
export function addStats(key: StoryKey, now: number, add: Partial<Omit<DayStats, 'stories'>>) {
  if (!keepsStats()) return;
  const day = dayKey(now);
  statsStore.set((all) => {
    const d = all[day] ?? EMPTY;
    const ms = (add.read ?? 0) + (add.listen ?? 0);
    return {
      ...all,
      [day]: {
        read: d.read + (add.read ?? 0),
        listen: d.listen + (add.listen ?? 0),
        words: d.words + Math.round(add.words ?? 0),
        heard: d.heard + Math.round(add.heard ?? 0),
        chapters: d.chapters + (add.chapters ?? 0),
        stories: ms ? { ...d.stories, [key]: (d.stories[key] ?? 0) + ms } : d.stories,
      },
    };
  });
  dirty.add(day);
  if (!timer) {
    timer = setTimeout(flushStats, FLUSH_MS);
    (timer as { unref?: () => void }).unref?.();
  }
}

/** Forgets all of it. */
export function clearStats() {
  dirty.clear();
  statsStore.set({});
  kv.deletePrefix(PREFIX).catch(() => {});
}

/** Stats from a backup: days this phone doesn't have are added; of a day both have, the fuller figures stay. */
export function mergeStats(raw: unknown) {
  if (!raw || typeof raw !== 'object') return;
  const all = { ...statsStore.get() };
  for (const [day, v] of Object.entries(raw)) {
    const from = DAY.test(day) ? normalizeDay(v) : undefined;
    if (!from) continue;
    const d = all[day] ?? EMPTY;
    const stories = { ...d.stories };
    for (const [k, ms] of Object.entries(from.stories)) stories[k] = Math.max(ms, stories[k] ?? 0);
    all[day] = { read: Math.max(d.read, from.read), listen: Math.max(d.listen, from.listen), words: Math.max(d.words, from.words), heard: Math.max(d.heard, from.heard), chapters: Math.max(d.chapters, from.chapters), stories };
    dirty.add(day);
  }
  statsStore.set(all);
  flushStats();
}

// --- measuring --------------------------------------------------------------------------------

/** One chapter on screen: told where the page is, it adds up time and words. */
export class ReadingMeter {
  private on?: { key: StoryKey; words: number; at: number; furthest: number };
  constructor(private now: () => number = Date.now) {}

  start(key: StoryKey, words: number, place: number) {
    this.stop();
    this.on = { key, words, at: this.now(), furthest: place };
  }

  /** The page moved to `place` (0 to 1 of the chapter). */
  moved(place: number) {
    const m = this.on;
    if (!m) return;
    const ms = this.span();
    const words = Math.min(Math.max(0, place - m.furthest) * m.words, (ms / 60_000) * MAX_WPM);
    m.furthest = Math.max(m.furthest, place);
    if (ms > 0) addStats(m.key, m.at, { read: ms, words });
  }

  /** The chapter left the screen, or the app did. */
  stop() {
    const m = this.on;
    if (!m) return;
    const ms = this.span();
    this.on = undefined;
    if (ms > 0) addStats(m.key, m.at, { read: ms });
  }

  private span() {
    const m = this.on!;
    const now = this.now();
    // A clock set back counts for nothing.
    const ms = Math.max(0, Math.min(now - m.at, MAX_SPAN_MS));
    m.at = now;
    return ms;
  }
}

/** Counts listening, from what the player says it's speaking. Returns how to stop. */
export function measureListening(now: () => number = Date.now): () => void {
  let on: { key: StoryKey; chapter: number; index: number; at: number } | undefined;
  return playerStore.subscribe(() => {
    const s = playerStore.get();
    const playing = s.status === 'playing' && !!s.story;
    const same = playing && !!on && on.key === s.story!.key && on.chapter === s.chapter && on.index === s.index;
    if (same) return;
    const t = now();
    if (on) {
      const ms = Math.max(0, Math.min(t - on.at, MAX_SPAN_MS));
      // On to the next paragraph: the one before was heard to its end.
      const heard = playing && on.key === s.story!.key && on.chapter === s.chapter && s.index > on.index ? (s.segments[on.index]?.words ?? 0) : 0;
      if (ms) addStats(on.key, t, { listen: ms, heard: Math.min(heard, (ms / 60_000) * MAX_WPM) });
    }
    on = playing ? { key: s.story!.key, chapter: s.chapter, index: s.index, at: t } : undefined;
  });
}

/** Listening and finished chapters, for as long as the app runs. Returns how to stop. */
export function startStats(): () => void {
  const offs = [measureListening(), onChapterFinished((key) => addStats(key, Date.now(), { chapters: 1 }))];
  return () => offs.forEach((off) => off());
}

// --- summing up -------------------------------------------------------------------------------

export interface Totals {
  read: number;
  listen: number;
  words: number;
  chapters: number;
  days: number;
}

/** A day counts towards a streak from this much on. */
const STREAK_MS = 60_000;

const spent = (d: DayStats | undefined) => (d ? d.read + d.listen : 0);

function totals(days: DayStats[]): Totals {
  const t: Totals = { read: 0, listen: 0, words: 0, chapters: 0, days: 0 };
  for (const d of days) {
    t.read += d.read;
    t.listen += d.listen;
    t.words += d.words + d.heard;
    t.chapters += d.chapters;
    if (spent(d) >= STREAK_MS) t.days++;
  }
  return t;
}

export interface Summary {
  /** The last seven days, today last. */
  week: { day: string; read: number; listen: number; words: number; chapters: number }[];
  thisWeek: Totals;
  /** The last 30 days and all there is. */
  month: Totals;
  all: Totals;
  /** Days in a row up to today (or yesterday, while today is young), and the most there ever were. */
  streak: number;
  best: number;
  /** Most time in the last 30 days. */
  stories: { key: StoryKey; ms: number }[];
}

export function summarize(stats: Stats, now = Date.now()): Summary {
  const today = dayKey(now);
  const list = Object.keys(stats).sort();
  const since = (n: number) => list.filter((d) => daysBetween(d, today) >= 0 && daysBetween(d, today) < n).map((d) => stats[d]);
  const active = list.filter((d) => spent(stats[d]) >= STREAK_MS);
  let best = 0;
  let run = 0;
  active.forEach((d, i) => {
    run = i && daysBetween(active[i - 1], d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  const last = active[active.length - 1];
  const gap = last ? daysBetween(last, today) : Infinity;
  const month = since(30);
  const byStory = new Map<string, number>();
  for (const d of month) for (const [k, ms] of Object.entries(d.stories)) byStory.set(k, (byStory.get(k) ?? 0) + ms);
  return {
    week: Array.from({ length: 7 }, (_, i) => dayBefore(today, 6 - i)).map((day) => {
      const d = stats[day] ?? EMPTY;
      return { day, read: d.read, listen: d.listen, words: d.words + d.heard, chapters: d.chapters };
    }),
    thisWeek: totals(since(7)),
    month: totals(month),
    all: totals(Object.values(stats)),
    streak: gap <= 1 ? run : 0,
    best,
    stories: [...byStory].sort((a, b) => b[1] - a[1]).map(([key, ms]) => ({ key: key as StoryKey, ms })),
  };
}
