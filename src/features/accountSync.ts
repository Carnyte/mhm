// "Sync with AO3": the account's subscriptions become the library's Follows and its bookmarks the
// Favorites, for that site's stories only. Runs when the user asks for it, one at a time; a sync
// that fails changes nothing. (FanFiction.net's is syncAccount in updates.ts.)

import { kv } from '../db/kv';
import { toKey, type SourceId } from '../sources/keys';
import { getSource } from '../sources/registry';
import type { StoryMeta } from '../sources/types';
import { libraryStore, syncAccountList, upsertStory } from '../state/library';
import { createStore } from '../state/store';

/** The site being synced, or null. */
export const syncingStore = createStore<SourceId | null>(null);

export interface SyncResult {
  followed: number;
  favorited: number;
  /** Both lists were read to their end. */
  complete: boolean;
}

/** Null when a sync is already running. */
export async function syncSiteLibrary(source: SourceId): Promise<SyncResult | null> {
  const session = getSource(source).session;
  if (!session?.syncLibrary || syncingStore.get()) return null;
  // Nothing could be saved after a failed storage upgrade (see MigrationFailed).
  if (!kv.writable) return null;
  syncingStore.set(source);
  try {
    const got = await session.syncLibrary((id) => libraryStore.get().stories[toKey(source, id)]);
    libraryStore.batch(() => {
      syncAccountList(source, 'followed', got.followed.stories, got.followed);
      syncAccountList(source, 'favorited', got.favorited.stories, got.favorited);
    });
    return { followed: got.followed.stories.length, favorited: got.favorited.stories.length, complete: got.followed.complete && got.favorited.complete };
  } finally {
    syncingStore.set(null);
  }
}

/** What to tell the user about a finished sync. */
export function syncMessage(r: SyncResult): string {
  const n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`;
  return `Synced ${n(r.followed, 'subscription')} and ${n(r.favorited, 'bookmark')}${r.complete ? '' : '. Your lists are longer than one sync reads, so older entries were left as they were'}`;
}

/**
 * Stories seen in one of the user's lists: the ones in the library learn what the list says, so a
 * chapter added since (AO3's "Update available.") shows as new there and then. Others stay out.
 */
export function noteListed(stories: StoryMeta[]) {
  libraryStore.batch(() => {
    for (const s of stories) {
      const lib = libraryStore.get().stories[s.key];
      if (lib && s.chapters >= lib.chapters) upsertStory(s, { knownChapters: lib.knownChapters ?? lib.chapters }, { create: false });
    }
  });
}
