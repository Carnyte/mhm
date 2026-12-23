// Which stories exist only on this phone since the last full backup, and when Home mentions it.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { backupNote, notBackedUp, notNow, noteBackup, shouldRemind } from '../src/state/lastBackup';
import type { LibraryStory } from '../src/state/library';
import { mem } from './helpers/memoryKv';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const file = (at: number, extra = {}, clip = false) =>
  ({ key: `local:${at}`, source: 'local', title: 'x', chapters: 1, local: { importedAt: at, ...(clip ? { clip: { site: 's', urls: [], lastUrl: '' } } : {}) }, ...extra }) as unknown as LibraryStory;
const site = { key: 'ao3:1', source: 'ao3', updated: NOW / 1000, downloaded: true } as unknown as LibraryStory;

it('counts imported and clipped stories that are new or longer, never a site’s', () => {
  expect(notBackedUp([file(NOW), site], undefined)).toHaveLength(1);
  expect(notBackedUp([file(NOW - DAY), file(NOW - 5 * DAY, { updated: NOW / 1000 }, true), site], NOW - DAY / 2)).toHaveLength(1);
  // An imported file's Updated date is its author's.
  expect(notBackedUp([file(NOW - 5 * DAY, { updated: NOW / 1000 })], NOW - DAY)).toEqual([]);
});

it('Home mentions three at once, or one after some days, and holds back after “Not now”', () => {
  expect(shouldRemind([file(NOW - 1000)], {}, NOW)).toBe(0);
  expect(shouldRemind([1, 2, 3].map((i) => file(NOW - i)), {}, NOW)).toBe(3);
  expect(shouldRemind([file(NOW - 4 * DAY)], {}, NOW)).toBe(1);
  expect(shouldRemind([file(NOW - 4 * DAY)], { at: NOW - DAY }, NOW)).toBe(0);
  expect(shouldRemind([file(NOW - 4 * DAY)], { later: NOW - 13 * DAY }, NOW)).toBe(0);
  expect(shouldRemind([file(NOW - 40 * DAY)], { later: NOW - 15 * DAY }, NOW)).toBe(1);
});

it('is remembered', () => {
  noteBackup(5);
  notNow(9);
  expect(backupNote.get()).toEqual({ at: 5, later: 9 });
  expect(mem.get('backupNote')).toEqual({ at: 5, later: 9 });
});
