// Reading stats: time and words only as someone could have read them, listening from what the player says,
// days by the calendar, streaks, and records that survive a reload, damage, a backup and "delete".

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { IDLE, playerStore, type PlayerState } from '../src/audio/state';
import { libraryStore, onChapterFinished, recordReading } from '../src/state/library';
import { updateSettings } from '../src/state/settings';
import { addStats, clearStats, dayKey, flushStats, MAX_SPAN_MS, MAX_WPM, measureListening, mergeStats, normalizeDay, ReadingMeter, statsStore, summarize, type DayStats } from '../src/state/stats';
import { formatSpent } from '../src/utils/format';
import { mem } from './helpers/memoryKv';

const KEY = 'ao3:5' as const;
const MIN = 60_000;
const at = (d: number, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
let clock = at(23);
const now = () => clock;
const today = () => statsStore.get()[dayKey(clock)];
const day = (min: number, extra: Partial<DayStats> = {}): DayStats => ({ read: min * MIN, listen: 0, words: 0, heard: 0, chapters: 0, stories: {}, ...extra });

beforeEach(() => {
  clock = at(23);
  clearStats();
  mem.clear();
  updateSettings({ keepStats: undefined });
  playerStore.set(IDLE);
});

describe('reading', () => {
  it('adds up time and words as the page moves, and the last page till it’s left', () => {
    const m = new ReadingMeter(now);
    m.start(KEY, 2000, 0.5);
    clock += MIN;
    m.moved(0.6);
    clock += MIN;
    m.stop();
    expect(today()).toMatchObject({ read: 2 * MIN, words: 200, listen: 0, stories: { [KEY]: 2 * MIN } });
    // Nothing on screen: nothing counted.
    clock += MIN;
    m.moved(0.9);
    m.stop();
    expect(today().read).toBe(2 * MIN);
  });

  it('a page left open counts for a few minutes; jumping and going back add no words', () => {
    const m = new ReadingMeter(now);
    m.start(KEY, 10_000, 0);
    clock += 3 * 60 * MIN;
    m.moved(0.01);
    expect(today()).toMatchObject({ read: MAX_SPAN_MS, words: 100 });
    clock += 1000;
    m.moved(0.9); // a jump of 8,900 words in a second
    expect(today().words - 100).toBeLessThanOrEqual(Math.ceil(MAX_WPM / 60));
    const { words } = today();
    clock += MIN;
    m.moved(0.2);
    clock += MIN;
    m.moved(0.5);
    expect(today().words).toBe(words);
    // A clock set back is no time at all.
    clock -= 10 * MIN;
    m.moved(0.95);
    expect(today().read).toBeLessThan(6 * MIN);
  });
});

describe('listening', () => {
  const play = (patch: Partial<PlayerState>) =>
    playerStore.set((s) => ({ ...s, status: 'playing', story: { key: KEY, title: 'T', chapters: 2, chapterTitles: [] }, segments: [10, 20, 30].map((words, i) => ({ text: 'x', block: i, words })), ...patch }) as PlayerState);

  it('counts what was spoken to its end, and stops with the player', () => {
    const off = measureListening(now);
    play({ index: 0 });
    clock += 5000;
    play({ index: 1 });
    clock += 4000;
    playerStore.set((s) => ({ ...s, sleep: { mode: 'chapter' } })); // nothing to do with it
    clock += 4000;
    playerStore.set((s) => ({ ...s, status: 'paused' }));
    clock += 10 * MIN;
    expect(today()).toMatchObject({ listen: 13_000, heard: 10, read: 0 });
    play({ index: 0, chapter: 2 });
    clock += 1000;
    off();
    playerStore.set(IDLE);
    expect(today().listen).toBe(13_000);
  });
});

it('a chapter counts when it’s finished the first time, not when it’s read again', () => {
  const done: unknown[] = [];
  const off = onChapterFinished((...a) => done.push(a));
  libraryStore.set((st) => ({ ...st, stories: { [KEY]: { key: KEY, source: 'ao3', remoteId: '5', title: 'T', summary: '', genres: [], chapters: 3, words: 1, stats: {}, complete: false, inLibrary: true, addedAt: 1 } } }) as never);
  const story = () => libraryStore.get().stories[KEY];
  recordReading(story(), 1, 0.5);
  recordReading(story(), 1, 0.99);
  recordReading(story(), 1, 1);
  recordReading(story(), 2, 1);
  off();
  recordReading(story(), 3, 1);
  expect(done).toEqual([[KEY, 1], [KEY, 2]]);
});

describe('records', () => {
  it('are written per day, read back, and gone when deleted or switched off', () => {
    addStats(KEY, at(22, 23, 59), { read: MIN });
    addStats(KEY, at(23, 0, 1), { read: 2 * MIN });
    expect([...mem.keys()].filter((k) => k.startsWith('stats:'))).toEqual([]);
    flushStats();
    expect(mem.get('stats:2026-12-22')).toMatchObject({ read: MIN });
    expect(mem.get('stats:2026-12-23')).toMatchObject({ read: 2 * MIN });
    let again!: typeof import('../src/state/stats');
    jest.isolateModules(() => {
      mem.set('stats:2026-12-21', 'damaged');
      mem.set('stats:nonsense', day(5));
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      again = require('../src/state/stats');
    });
    expect(again.statsStore.get()).toEqual(statsStore.get());
    updateSettings({ keepStats: false });
    addStats(KEY, at(23), { read: MIN });
    expect(today().read).toBe(2 * MIN);
    clearStats();
    expect(statsStore.get()).toEqual({});
    expect([...mem.keys()].filter((k) => k.startsWith('stats:2026-12-2') && k !== 'stats:2026-12-21')).toEqual([]);
  });

  it('from a backup fill in and never double', () => {
    statsStore.set({ '2026-12-22': day(10, { words: 500, stories: { [KEY]: 10 * MIN } }) });
    const backup = { '2026-12-22': day(8, { chapters: 2, stories: { [KEY]: 8 * MIN, 'ffn:1': MIN } }), '2026-12-01': day(3), x: day(1), '2026-12-02': null };
    mergeStats(backup);
    mergeStats(backup);
    expect(statsStore.get()).toEqual({ '2026-12-22': day(10, { words: 500, chapters: 2, stories: { [KEY]: 10 * MIN, 'ffn:1': MIN } }), '2026-12-01': day(3) });
    expect(normalizeDay({ read: 1e12, listen: -4, words: 'x', stories: { bad: 5, [KEY]: NaN } })).toEqual(day(1440));
  });
});

it('sums up the week, the month and days in a row', () => {
  const s = summarize(
    { '2026-12-23': day(0), '2026-12-22': day(10, { heard: 7, words: 3, stories: { [KEY]: 10 * MIN } }), '2026-12-21': day(5, { listen: 5 * MIN, stories: { 'ffn:1': 11 * MIN } }), '2026-12-19': day(1), '2026-12-10': day(1), '2026-12-09': day(1), '2026-12-08': day(1), '2026-06-01': day(60, { stories: { 'ffn:2': 60 * MIN } }) },
    at(23, 8),
  );
  expect(s.week.map((d) => d.day.slice(8))).toEqual(['17', '18', '19', '20', '21', '22', '23']);
  expect(s.week.map((d) => (d.read + d.listen) / MIN)).toEqual([0, 0, 1, 0, 10, 10, 0]);
  expect(s.thisWeek).toMatchObject({ read: 16 * MIN, listen: 5 * MIN, words: 10, days: 3 });
  expect([s.month.days, s.all.days, s.all.read / MIN]).toEqual([6, 7, 79]);
  expect([s.streak, s.best]).toEqual([2, 3]); // yesterday and the day before; today still has time
  expect(s.stories.map((x) => x.key)).toEqual(['ffn:1', KEY]);
  expect(summarize({ '2026-12-20': day(5) }, at(23)).streak).toBe(0);
  expect(summarize({}, at(23))).toMatchObject({ streak: 0, best: 0, stories: [] });
  expect([0, 20_000, 25 * MIN, 60 * MIN, 185 * MIN].map(formatSpent)).toEqual(['0 min', 'under a minute', '25 min', '1 h', '3 h 5 min']);
});
