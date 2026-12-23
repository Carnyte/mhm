// When the last full backup was made, and what has come since that exists only on this phone: imported and
// clipped stories. FicShelf can't know whether the file was then kept somewhere, so it only ever says "made".

import { kv } from '../db/kv';
import type { LibraryStory } from './library';
import { createStore, useStore } from './store';

interface BackupNote {
  /** ms: the last full backup, and when the user last said "Not now". */
  at?: number;
  later?: number;
}

const time = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined);

function load(): BackupNote {
  const raw = kv.getSync<BackupNote>('backupNote');
  return { at: time(raw?.at), later: time(raw?.later) };
}

export const backupNote = createStore<BackupNote>(load());
export const useBackupNote = () => useStore(backupNote);

function save(patch: BackupNote) {
  backupNote.set((n) => ({ ...n, ...patch }));
  kv.set('backupNote', backupNote.get()).catch(() => {});
}
/** A backup begun at `at` is complete. */
export const noteBackup = (at: number) => save({ at });
export const notNow = (at = Date.now()) => save({ later: at });

/** When something of a story last came onto this phone that's nowhere else; 0 for a site's story. */
function changedAt(s: LibraryStory): number {
  if (s.source !== 'local' || !s.local) return 0;
  // A clipped story's `updated` is when its last chapter was clipped; an imported file's is the author's.
  return Math.max(s.local.importedAt || 0, s.local.clip ? (s.updated ?? 0) * 1000 : 0, 1);
}

/** Imported and clipped stories that are new or longer since the last backup. */
export function notBackedUp(stories: LibraryStory[], at: number | undefined): LibraryStory[] {
  return stories.filter((s) => changedAt(s) > (at ?? 0));
}

const DAY = 86_400_000;
const ENOUGH = 3;
const WAIT = 3 * DAY;
const LATER = 14 * DAY;

/** Whether Home should mention it: three such stories, or one for three days, and not within two weeks of "Not now". */
export function shouldRemind(stories: LibraryStory[], note: BackupNote, now = Date.now()): number {
  if (note.later && now - note.later < LATER) return 0;
  const open = notBackedUp(stories, note.at);
  return open.length >= ENOUGH || open.some((s) => now - changedAt(s) >= WAIT) ? open.length : 0;
}
