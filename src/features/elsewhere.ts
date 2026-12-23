// "Find on another site": the same story on another site the app reads, and the reader's place in it. The
// other copy gets the chapters read, the place, the bookmarks (in the matching chapters), the collections and
// where the audiobook was. The story here keeps everything: nothing is taken away, so a wrong match costs nothing.

import { copyListenPosition } from '../audio/player';
import type { SourceId, StoryKey } from '../sources/keys';
import { splitKey } from '../sources/keys';
import { nearestSurviving, remapNumber, remapStoryState, type ChapterRemap } from '../sources/remap';
import { enabledSources } from '../sources/registry';
import { matchChapters, searchWords } from '../sources/sameStory';
import type { Source, StoryInfo, StoryMeta } from '../sources/types';
import { copyStoryExtras, libraryStore, upsertStory, type LibraryStory } from '../state/library';
import { applyChapterIds, chapterIdsOf } from './chapterIds';

/** The sites a story could be on besides its own: switched on, with a search. */
export function otherSites(key: StoryKey): Source[] {
  const own = splitKey(key).source;
  return enabledSources().filter((s) => s.id !== own && s.caps.search && !!s.search && !s.comingSoon);
}

/** One search of one site for a title: AO3 has a field for it, FanFiction.net searches titles and summaries. */
export async function searchSite(site: Source, title: string): Promise<StoryMeta[]> {
  const words = searchWords(title);
  if (!words) return [];
  const byTitle: Partial<Record<SourceId, object>> = { ao3: { text: '', title: words } };
  return (await site.search!({ text: words, ...byTitle[site.id] }, 1)).items;
}

export interface MovePlan {
  match: ChapterRemap & { named: number };
  /** The chapter being read, and the one it is there. `exact`: it's that chapter, not the nearest before it. */
  place?: { from: number; to: number; exact: boolean };
  /** Chapters read here, and how many of them are there. */
  read: number;
  readThere: number;
  bookmarks: number;
  collections: number;
  /** The other copy was read later than this one: its own place stays. */
  keepsItsPlace: boolean;
}

/** What bringing the place over would do. Changes nothing. */
export function planMove(from: LibraryStory, titles: readonly string[], to: StoryInfo): MovePlan {
  const match = matchChapters(titles, to.chapterList.map((c) => c.title));
  const st = libraryStore.get();
  const read = from.readChapters ?? [];
  const exact = from.lastChapter != null && remapNumber(from.lastChapter, match) != null;
  return {
    match,
    ...(from.lastReadAt && from.lastChapter ? { place: { from: from.lastChapter, to: exact ? remapNumber(from.lastChapter, match)! : nearestSurviving(from.lastChapter, match), exact } } : {}),
    read: read.length,
    readThere: read.filter((n) => remapNumber(n, match) != null).length,
    bookmarks: st.bookmarks.filter((b) => b.storyKey === from.key).length,
    collections: st.collections.filter((c) => c.storyKeys.includes(from.key)).length,
    keepsItsPlace: (st.stories[to.key]?.lastReadAt ?? 0) > (from.lastReadAt ?? 0),
  };
}

/** Adds the other copy to the library, with the place, marks, bookmarks and collections of the story here. */
export async function bringPlace(from: LibraryStory, titles: readonly string[], to: StoryInfo): Promise<void> {
  // The place as it is now, not when the screen was opened.
  const mine = libraryStore.get().stories[from.key] ?? from;
  const plan = planMove(mine, titles, to);
  const theirs = libraryStore.get().stories[to.key];
  const { downloadedChapters: _text, ...moved } = remapStoryState(mine, { ...plan.match, changed: true });
  const patch: Partial<LibraryStory> = { inLibrary: true, knownChapters: theirs?.knownChapters ?? to.chapters };
  const read = new Set([...(theirs?.readChapters ?? []), ...(moved.readChapters ?? [])]);
  if (read.size) patch.readChapters = [...read].sort((a, b) => a - b);
  const [earlier, later] = plan.keepsItsPlace ? [moved.chapterProgress, theirs?.chapterProgress] : [theirs?.chapterProgress, moved.chapterProgress];
  if (earlier || later) patch.chapterProgress = { ...earlier, ...later };
  if (mine.lastReadAt && !plan.keepsItsPlace) {
    patch.lastReadAt = mine.lastReadAt;
    patch.lastChapter = moved.lastChapter;
    patch.lastProgress = moved.lastProgress;
  }
  upsertStory(to, patch);
  await applyChapterIds(to.key, chapterIdsOf(to));
  copyStoryExtras(from.key, to.key, to.title, plan.match);
  copyListenPosition(from.key, to.key, plan.match);
}
