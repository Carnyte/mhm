// Local library: saved / followed / favourite / downloaded stories, reading progress, history,
// bookmarks, collections, authors, drafts and recent searches.
//
// Every story is keyed by its source-qualified StoryKey ('ffn:123'). Records are normalised as
// they're read, so a row an older build wrote (v1 shape) still loads correctly.

import { kv } from '../db/kv';
import {
  authorKeyFromKv,
  legacyStoryIds,
  mergeAuthor,
  mergeStory,
  normalizeAuthor,
  normalizeBookmarks,
  normalizeCollections,
  normalizeSearches,
  normalizeStory,
} from '../db/migrations/v2';
import type { StoryDetail, StorySummary, UserRef } from '../ffn/types';
import type { ImportGenerator, ImportKind, ImportOrigin } from '../import/types';
import { libraryMetaFromFfn } from '../sources/ffn/map';
import { authorKey, normalizeKey, splitKey, toKey, type SourceId, type StoryKey } from '../sources/keys';
import { isStoryMeta, libraryMetaFromMeta, withKnownTitles } from '../sources/meta';
import { remapBookmarks, remapChapters, remapStoryState, type ChapterRemap } from '../sources/remap';
import type { SeriesRef, StoryInfo, StoryMeta, StoryStats, Tag } from '../sources/types';
import { createStore, useStore } from './store';

export type { StoryStats } from '../sources/types';

/**
 * A story's author as the library keeps it. FanFiction.net stores its numeric user id (what its
 * screens and older builds read); other sites their own id string.
 */
export interface LibraryAuthor {
  id: number | string;
  name: string;
  avatarUrl?: string;
}

/**
 * The file behind an imported story: a local story's own file, or the file a site story (AO3,
 * FanFiction.net) was linked to. Paths are relative to the app's Documents folder, whose absolute
 * location changes between installs.
 */
/** Where a clipped story's chapters came from ("Clip this page" in the in-app browser). */
export interface ClipInfo {
  /** The site's host name, lower case ('global.novelpia.com'). */
  site: string;
  /** The last clipped page (cleaned https address): "Clip next chapter" opens it. */
  lastUrl: string;
  /** Each chapter's page (cleaned); index = chapter number - 1. Duplicate checks, "Open on site". */
  urls: string[];
  /**
   * The story's name as the first clipped page's title gave it (≤ 300 characters), whatever the
   * story was renamed to: automatic clipping stops when a page names a different story.
   */
  storyTitle?: string;
}

export interface LocalOrigin {
  kind: ImportKind;
  /** The file's name as it was picked or opened. */
  fileName: string;
  generator?: ImportGenerator;
  /** When it was imported (ms since epoch). */
  importedAt: number;
  /** The file's size in bytes. */
  size: number;
  /** Spots the same file imported again ('md5:…'). */
  contentHash: string;
  /** The story's page on its site, when the file names one. */
  sourceUrl?: string;
  /** The online story that page is, on a site the app reads. */
  origin?: ImportOrigin;
  /** The file's own ids (EPUB dc:identifier), for spotting a newer copy of the same book. */
  identifiers?: string[];
  /** The file's own chapter count and Updated date (Unix seconds): whether it holds the site's current text. */
  chapters?: number;
  updated?: number;
  /** The story's folder ('imports/local_lx3k9f2a8q')… */
  dir: string;
  /** …and inside it: the original file, the cover, and the chapters' images by index ('img/3.png'). */
  original?: string;
  cover?: string;
  images?: Record<string, string>;
  /** A story made by clipping pages (generator 'clip'); never has an original file. */
  clip?: ClipInfo;
}

export interface LibraryStory {
  key: StoryKey;
  source: SourceId;
  /** The site's own id. Opaque: only that site's code reads it as a number. */
  remoteId: string;
  title: string;
  author?: LibraryAuthor;
  summary: string;
  fandom?: string;
  isCrossover?: boolean;
  rating?: string;
  language?: string;
  genres: string[];
  characters?: string;
  chapters: number;
  words: number;
  stats: StoryStats;
  updated?: number;
  published?: number;
  complete: boolean;
  coverUrl?: string;
  chapterTitles?: string[];
  /**
   * The site's id of each chapter (AO3 chapter ids), index = chapter number - 1. Written only
   * through applyChapterIds (src/features/chapterIds.ts), which moves reading state along when
   * chapters are reordered or deleted.
   */
  chapterIds?: string[];
  /** Further creators (AO3 co-authors). */
  coAuthors?: LibraryAuthor[];
  fandoms?: string[];
  tags?: Tag[];
  /** Chapters the author plans; null when unknown ("15/?"). */
  plannedChapters?: number | null;
  series?: SeriesRef[];
  /** Only visible to logged-in users of the site (AO3). */
  restricted?: boolean;
  /** Rated Mature / Explicit / Not Rated (AO3 asks before showing those). */
  mature?: boolean;
  /** FanFiction.net only: the id its review form needs. */
  ffn?: { storyTextId?: number };
  /** The site's version stamp when the story was last seen (StoryMeta.version). */
  version?: number;
  /** The version the downloaded copy is of: when the site's differs, the copy is stale. */
  downloadedVersion?: number;
  /** AO3 only. */
  ao3?: {
    /** The reader agreed to see this adult work. */
    adultOk?: boolean;
  };
  /** Imported stories (and site stories an imported file was linked to): the file behind them. */
  local?: LocalOrigin;
  /** FanFiction.net only: the numeric id, kept for an older build installed again. Read `key`. */
  id?: number;

  inLibrary: boolean;
  followed?: boolean;
  favorited?: boolean;
  downloaded?: boolean;
  downloadedChapters?: number[];

  lastReadAt?: number;
  lastChapter?: number;
  lastProgress?: number;
  readChapters?: number[];
  chapterProgress?: Record<string, number>;

  /** Chapter count the user has "seen" (story opened or update acknowledged). */
  knownChapters?: number;
  lastCheckedAt?: number;
  /**
   * The site said the story doesn't exist any more (an update check got a 404). Update checks
   * skip it; opening the story successfully clears it.
   */
  gone?: boolean;
  addedAt: number;
  notify?: boolean;
}

export interface Bookmark {
  id: string;
  storyKey: StoryKey;
  /** FanFiction.net stories also keep the bare id, so an older build can still open the bookmark. */
  storyId?: number;
  storyTitle: string;
  chapter: number;
  progress: number;
  note?: string;
  excerpt?: string;
  createdAt: number;
}

export interface Collection {
  id: string;
  name: string;
  storyKeys: StoryKey[];
  /** The FanFiction.net ids among `storyKeys`, in order, still written for older builds. */
  storyIds?: number[];
  createdAt: number;
}

export interface SavedAuthor {
  /** `<source>:<id>`, see authorKey(). */
  key: string;
  source: SourceId;
  id: string;
  name: string;
  avatarUrl?: string;
  followed?: boolean;
  favorited?: boolean;
  storyCount?: number;
}

export interface Draft {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface RecentSearch {
  source: SourceId;
  keywords: string;
  type: string;
  at: number;
}

/**
 * Anything the library takes a story from: a library record, a site-neutral story from an adapter
 * (StoryMeta / StoryInfo), or a FanFiction.net list row / page (the FFN list screens hand those).
 */
export type AnyStory = StorySummary | StoryDetail | StoryMeta | LibraryStory;

/** A library record (site-neutral stories carry a `url`, library records don't). */
export function isLibraryStory(s: AnyStory): s is LibraryStory {
  return 'key' in s && !('url' in s);
}

/** The key of any story: its own, or 'ffn:<id>' for a FanFiction.net item. */
export function keyOf(s: AnyStory): StoryKey {
  return 'key' in s ? s.key : toKey('ffn', s.id);
}

/** A story's counters, whichever shape it comes in. */
export function statsOf(s: AnyStory): StoryStats {
  return 'key' in s ? s.stats : { reviews: s.reviews, favs: s.favs, follows: s.follows };
}

interface LibraryState {
  stories: Record<StoryKey, LibraryStory>;
  bookmarks: Bookmark[];
  collections: Collection[];
  /** By author key ('ffn:501'). */
  authors: Record<string, SavedAuthor>;
  drafts: Draft[];
  searches: RecentSearch[];
  /** Last FanFiction.net account sync. */
  lastSync?: number;
}

/**
 * One part of the library. Each is read on its own: a part that can't be read is empty, and never
 * takes the others with it (the next change would then write those over with nothing).
 */
function part<T>(read: () => T, empty: T): T {
  try {
    return read();
  } catch {
    return empty;
  }
}

function load(): LibraryState {
  const stories: Record<StoryKey, LibraryStory> = {};
  const authors: Record<string, SavedAuthor> = {};
  part(() => {
    // The row key decides which story a record is: v1 rows an older build left behind count, and
    // a row whose key names no story (an older build can write `story:undefined`) is ignored.
    for (const [k, v] of kv.entriesSync<unknown>('story:')) {
      const key = normalizeKey(k.slice('story:'.length));
      const s = key && normalizeStory(v, key);
      if (s) stories[s.key] = stories[s.key] ? mergeStory(stories[s.key], s) : s;
    }
  }, undefined);
  part(() => {
    for (const [k, v] of kv.entriesSync<unknown>('author:')) {
      const key = authorKeyFromKv(k.slice('author:'.length));
      const a = key && normalizeAuthor(v, key);
      if (a) authors[a.key] = authors[a.key] ? mergeAuthor(authors[a.key], a) : a;
    }
  }, undefined);
  return {
    stories,
    authors,
    bookmarks: part(() => normalizeBookmarks(kv.getSync('bookmarks')), []),
    collections: part(() => normalizeCollections(kv.getSync('collections')), []),
    drafts: part(() => kv.getSync<Draft[]>('drafts') ?? [], []),
    searches: part(() => normalizeSearches(kv.getSync('searches')) as RecentSearch[], []),
    lastSync: part(() => kv.getSync<number>('lastSync'), undefined),
  };
}

export const libraryStore = createStore<LibraryState>(load());

/** Reads the library from storage again (after a migration retry succeeded). */
export function reloadLibrary() {
  libraryStore.set(load());
}

export function useLibrary<S>(selector: (s: LibraryState) => S): S {
  return useStore(libraryStore, selector);
}

export function useLibraryStory(key: StoryKey | null | undefined): LibraryStory | undefined {
  return useStore(libraryStore, (s) => (key ? s.stories[key] : undefined));
}

function persistStory(s: LibraryStory | undefined, key: StoryKey) {
  if (!s) kv.delete(`story:${key}`).catch(() => {});
  // FanFiction.net records carry their numeric id too, so an older build installed again can read them.
  else kv.set(`story:${key}`, s.source === 'ffn' ? { ...s, id: Number(s.remoteId) } : s).catch(() => {});
}

/** Whether a story record is worth keeping (otherwise it is dropped to keep storage small). */
function keep(s: LibraryStory): boolean {
  return s.inLibrary || !!s.followed || !!s.favorited || !!s.downloaded || !!s.lastReadAt;
}

const META_FIELDS = [
  'key',
  'source',
  'remoteId',
  'title',
  'summary',
  'fandom',
  'isCrossover',
  'rating',
  'language',
  'genres',
  'characters',
  'chapters',
  'words',
  'stats',
  'updated',
  'published',
  'complete',
  'version',
] as const;

function metaFrom(src: AnyStory): Partial<LibraryStory> {
  let out: Partial<LibraryStory>;
  if (isLibraryStory(src)) {
    out = {};
    for (const f of META_FIELDS) (out as Record<string, unknown>)[f] = src[f];
    if (src.author?.id) out.author = src.author;
    if (src.coverUrl) out.coverUrl = src.coverUrl;
  } else if (isStoryMeta(src)) out = libraryMetaFromMeta(src);
  else out = libraryMetaFromFfn(src);
  // Drop undefined so partial list data doesn't wipe richer saved data.
  for (const k of Object.keys(out) as (keyof LibraryStory)[]) if (out[k] === undefined) delete out[k];
  if (!src.summary) delete out.summary;
  return out;
}

export function upsertStory(src: AnyStory, patch: Partial<LibraryStory> = {}, opts: { create?: boolean } = { create: true }): LibraryStory | undefined {
  const key = keyOf(src);
  let result: LibraryStory | undefined;
  libraryStore.set((st) => {
    const prev = st.stories[key];
    if (!prev && !opts.create) return st;
    const { source, remoteId } = splitKey(key);
    const defaults = { key, source, remoteId, stats: {}, genres: [] as string[], summary: '', inLibrary: false, addedAt: Date.now() };
    // A story that's only on this phone is what its record says: a screen still holding it as it was (the reader, while
    // more of it is being clipped) must not take chapters away again. Changes come in `patch`.
    const meta = prev && source === 'local' ? {} : metaFrom(src);
    // A title the site shortened (AO3's chapter menu) never replaces the full one stored.
    if (meta.chapterTitles && prev?.chapterTitles && isStoryMeta(src) && 'chapterList' in src) {
      meta.chapterTitles = withKnownTitles((src as StoryInfo).chapterList, prev).map((c) => c.title);
    }
    // Chapter ids change only through applyChapterIds, which moves reading state with them.
    if (prev?.chapterIds?.length) delete meta.chapterIds;
    const next = { ...defaults, ...(prev ?? {}), ...meta, ...patch } as LibraryStory;
    // Per-site data is merged, not replaced, by partial updates.
    if (prev?.ffn && meta.ffn) next.ffn = { ...prev.ffn, ...meta.ffn, ...patch.ffn };
    if (prev?.ao3 && (meta.ao3 || patch.ao3)) next.ao3 = { ...prev.ao3, ...meta.ao3, ...patch.ao3 };
    result = next;
    if (!keep(next)) {
      const { [key]: _drop, ...rest } = st.stories;
      persistStory(undefined, key);
      return { ...st, stories: rest };
    }
    persistStory(next, key);
    return { ...st, stories: { ...st.stories, [key]: next } };
  });
  return result;
}

export function patchStory(key: StoryKey, patch: Partial<LibraryStory> | ((s: LibraryStory) => Partial<LibraryStory>)) {
  libraryStore.set((st) => {
    const prev = st.stories[key];
    if (!prev) return st;
    const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
    if (!keep(next)) {
      const { [key]: _drop, ...rest } = st.stories;
      persistStory(undefined, key);
      return { ...st, stories: rest };
    }
    persistStory(next, key);
    return { ...st, stories: { ...st.stories, [key]: next } };
  });
}

/** A collection with new members; the legacy FanFiction.net id list follows along. */
function withKeys(c: Collection, storyKeys: StoryKey[]): Collection {
  return { ...c, storyKeys, storyIds: legacyStoryIds(storyKeys) };
}

export function removeStory(key: StoryKey) {
  libraryStore.set((st) => {
    const { [key]: _drop, ...rest } = st.stories;
    persistStory(undefined, key);
    return {
      ...st,
      stories: rest,
      collections: st.collections.map((c) => (c.storyKeys.includes(key) ? withKeys(c, c.storyKeys.filter((x) => x !== key)) : c)),
    };
  });
  persistCollections();
}

export function setInLibrary(src: AnyStory, inLibrary: boolean) {
  upsertStory(src, { inLibrary, knownChapters: libraryStore.get().stories[keyOf(src)]?.knownChapters ?? src.chapters });
}

type Finished = (key: StoryKey, chapter: number) => void;
const finished = new Set<Finished>();

/** Told when a chapter is read or heard to its end for the first time (not when it's only marked read). */
export function onChapterFinished(fn: Finished): () => void {
  finished.add(fn);
  return () => finished.delete(fn);
}

/** Called whenever a chapter is opened in the reader, and as it's read. `seen`: how many chapters the reader showed the story to have. */
export function recordReading(src: AnyStory, chapter: number, progress: number, seen = src.chapters) {
  const prev = libraryStore.get().stories[keyOf(src)];
  const read = new Set(prev?.readChapters ?? []);
  const first = progress > 0.97 && !read.has(chapter);
  if (first) read.add(chapter);
  const chapterProgress = { ...(prev?.chapterProgress ?? {}), [chapter]: progress };
  const patch: Partial<LibraryStory> = {
    lastReadAt: Date.now(),
    lastChapter: chapter,
    lastProgress: progress,
    readChapters: [...read].sort((a, b) => a - b),
    chapterProgress,
    knownChapters: Math.max(prev?.knownChapters ?? 0, seen),
  };
  // An imported story exists only as imported: a reader still open on a deleted one never brings it back.
  const saved = upsertStory(src, patch, { create: splitKey(keyOf(src)).source !== 'local' });
  if (first && saved) for (const fn of finished) fn(saved.key, chapter);
}

export function markChapterRead(key: StoryKey, chapter: number, read: boolean) {
  patchStory(key, (s) => {
    const set = new Set(s.readChapters ?? []);
    if (read) set.add(chapter);
    else set.delete(chapter);
    return { readChapters: [...set].sort((a, b) => a - b) };
  });
}

export function markAllRead(key: StoryKey, read: boolean) {
  patchStory(key, (s) => ({
    readChapters: read ? Array.from({ length: s.chapters }, (_, i) => i + 1) : [],
    knownChapters: s.chapters,
  }));
}

export function acknowledgeUpdates(key: StoryKey) {
  patchStory(key, (s) => ({ knownChapters: s.chapters }));
}

/**
 * The site's version stamp a copy from a linked file can be recorded as, when the site is first
 * asked about it: only when the file holds the site's current text as far as can be told (as many
 * chapters, and an Updated date no older than the site's). Otherwise none, and the copy stays
 * stale: the next download fetches the site's text rather than calling the old copy up to date.
 */
export function linkedFileVersion(s: Pick<LibraryStory, 'local' | 'downloaded' | 'downloadedVersion'>, seen: { chapters: number; updated?: number; version?: number }): number | undefined {
  const file = s.local;
  if (!file || !s.downloaded || s.downloadedVersion != null || !seen.version) return undefined;
  if (file.chapters !== seen.chapters || file.updated == null || seen.updated == null || file.updated < seen.updated) return undefined;
  return seen.version;
}

export function newChapterCount(s: LibraryStory): number {
  return Math.max(0, s.chapters - (s.knownChapters ?? s.chapters));
}

export function unreadCount(s: LibraryStory): number {
  const read = s.readChapters?.length ?? 0;
  return Math.max(0, s.chapters - read);
}

export function storyProgress(s: LibraryStory): number {
  if (!s.chapters) return 0;
  const read = s.readChapters?.length ?? 0;
  return Math.min(1, read / s.chapters);
}

/**
 * Where the reader is in a story: the chapter, how far through the whole story (0–1, counting the
 * place inside the current chapter) and about how many words are left in that chapter.
 */
export function readingSpot(s: LibraryStory): { chapter: number; progress: number; finished: boolean; wordsLeftInChapter: number } {
  const chapters = Math.max(1, s.chapters || 1);
  const chapter = Math.min(chapters, Math.max(1, s.lastChapter ?? 1));
  const raw = s.chapterProgress?.[chapter] ?? (s.lastChapter === chapter ? s.lastProgress : undefined) ?? 0;
  const within = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
  const finished = s.chapters > 0 && (s.readChapters?.length ?? 0) >= s.chapters;
  const progress = finished ? 1 : s.lastReadAt ? Math.min(1, (chapter - 1 + within) / chapters) : 0;
  return { chapter, progress, finished, wordsLeftInChapter: Math.max(0, Math.round(((s.words || 0) / chapters) * (1 - within))) };
}

export function clearHistory() {
  libraryStore.set((st) => {
    const stories: Record<StoryKey, LibraryStory> = {};
    for (const s of Object.values(st.stories)) {
      const next = { ...s, lastReadAt: undefined };
      if (keep(next)) {
        stories[s.key] = next;
        persistStory(next, s.key);
      } else persistStory(undefined, s.key);
    }
    return { ...st, stories };
  });
}

// --- Account sync -------------------------------------------------------------------------

/**
 * Replaces the followed/favourited flags of one site's stories with what that site's account
 * has now. Other sites' stories are never touched. With `complete: false` (the list was cut short)
 * flags are only added: a story missing from it may still be on the account.
 */
export function syncAccountList(source: SourceId, kind: 'followed' | 'favorited', stories: AnyStory[], opts: { complete?: boolean } = {}) {
  const keys = new Set(stories.map(keyOf));
  // The screens hear about it once: a long list would otherwise redraw them story by story.
  libraryStore.batch(() => {
    for (const s of stories) {
      const prev = libraryStore.get().stories[keyOf(s)];
      upsertStory(s, { [kind]: true, knownChapters: prev?.knownChapters ?? s.chapters });
    }
    if (opts.complete === false) return;
    for (const s of Object.values(libraryStore.get().stories)) {
      if (s.source === source && s[kind] && !keys.has(s.key)) patchStory(s.key, { [kind]: false });
    }
  });
}

/** An author as the library saves it. */
function savedAuthor(source: SourceId, user: LibraryAuthor): SavedAuthor {
  const id = String(user.id);
  const out: SavedAuthor = { key: authorKey({ source, id }), source, id, name: user.name };
  if (user.avatarUrl) out.avatarUrl = user.avatarUrl;
  return out;
}

function persistAuthor(a: SavedAuthor | undefined, key: string) {
  if (!a) kv.delete(`author:${key}`).catch(() => {});
  else kv.set(`author:${key}`, a).catch(() => {});
}

/** Same as syncAccountList, for one site's followed / favourite authors. */
export function syncAuthors(source: SourceId, kind: 'followed' | 'favorited', users: UserRef[]) {
  libraryStore.set((st) => {
    const authors = { ...st.authors };
    const incoming = users.map((u) => savedAuthor(source, u));
    const keys = new Set(incoming.map((a) => a.key));
    for (const a of incoming) authors[a.key] = { ...authors[a.key], ...a, [kind]: true };
    for (const a of Object.values(authors)) {
      if (a.source === source && a[kind] && !keys.has(a.key)) authors[a.key] = { ...a, [kind]: false };
    }
    for (const a of Object.values(authors)) {
      if (!a.followed && !a.favorited) {
        delete authors[a.key];
        persistAuthor(undefined, a.key);
      } else persistAuthor(a, a.key);
    }
    return { ...st, authors };
  });
}

export function setAuthorFlag(source: SourceId, user: LibraryAuthor, kind: 'followed' | 'favorited', value: boolean) {
  libraryStore.set((st) => {
    const incoming = savedAuthor(source, user);
    const a: SavedAuthor = { ...st.authors[incoming.key], ...incoming, [kind]: value };
    const authors = { ...st.authors };
    if (!a.followed && !a.favorited) {
      delete authors[a.key];
      persistAuthor(undefined, a.key);
    } else {
      authors[a.key] = a;
      persistAuthor(a, a.key);
    }
    return { ...st, authors };
  });
}

export function setLastSync(t: number) {
  libraryStore.set((st) => ({ ...st, lastSync: t }));
  kv.set('lastSync', t).catch(() => {});
}

// --- Bookmarks -------------------------------------------------------------------------------

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function persistBookmarks() {
  kv.set('bookmarks', libraryStore.get().bookmarks).catch(() => {});
}

export function addBookmark(b: Omit<Bookmark, 'id' | 'createdAt' | 'storyId'>) {
  // Not in an imported story that was deleted (a reader still open on it).
  if (splitKey(b.storyKey).source === 'local' && !libraryStore.get().stories[b.storyKey]) return;
  const [entry] = normalizeBookmarks([{ ...b, id: uid(), createdAt: Date.now() }]);
  libraryStore.set((st) => ({ ...st, bookmarks: [entry, ...st.bookmarks] }));
  persistBookmarks();
}

/**
 * Another copy of a story (the same one on another site) gets the story's bookmarks, in its chapters by
 * `r`, and its place in the collections. The story keeps its own. Returns how many were new there.
 */
export function copyStoryExtras(from: StoryKey, to: StoryKey, title: string, r: ChapterRemap): { bookmarks: number; collections: number } {
  const st = libraryStore.get();
  const there = st.bookmarks.filter((b) => b.storyKey === to);
  const mine = remapBookmarks(st.bookmarks.filter((b) => b.storyKey === from), from, { ...r, changed: true })
    .filter((b) => !there.some((x) => x.chapter === b.chapter && x.progress === b.progress && x.note === b.note && x.excerpt === b.excerpt))
    .map(({ storyId: _old, ...b }) => ({ ...b, id: uid(), storyKey: to, storyTitle: title }));
  const collections = st.collections.filter((c) => c.storyKeys.includes(from) && !c.storyKeys.includes(to)).length;
  libraryStore.set((x) => ({
    ...x,
    bookmarks: [...normalizeBookmarks(mine), ...x.bookmarks],
    collections: x.collections.map((c) => (c.storyKeys.includes(from) && !c.storyKeys.includes(to) ? withKeys(c, [...c.storyKeys, to]) : c)),
  }));
  if (mine.length) persistBookmarks();
  if (collections) persistCollections();
  return { bookmarks: mine.length, collections };
}

export function removeBookmark(id: string) {
  libraryStore.set((st) => ({ ...st, bookmarks: st.bookmarks.filter((b) => b.id !== id) }));
  persistBookmarks();
}

/** Forgets every bookmark in one story (the story was deleted). */
export function removeBookmarksOf(key: StoryKey) {
  if (!libraryStore.get().bookmarks.some((b) => b.storyKey === key)) return;
  libraryStore.set((st) => ({ ...st, bookmarks: st.bookmarks.filter((b) => b.storyKey !== key) }));
  persistBookmarks();
}

/** Moves one story's bookmarks after its chapters were reordered or deleted (see applyChapterIds). */
export function remapStoryBookmarks(key: StoryKey, r: ChapterRemap) {
  if (!r.changed || !libraryStore.get().bookmarks.some((b) => b.storyKey === key)) return;
  libraryStore.set((st) => ({ ...st, bookmarks: remapBookmarks(st.bookmarks, key, r) }));
  persistBookmarks();
}

export function updateBookmarkNote(id: string, note: string) {
  libraryStore.set((st) => ({ ...st, bookmarks: st.bookmarks.map((b) => (b.id === id ? { ...b, note } : b)) }));
  persistBookmarks();
}

// --- Collections -----------------------------------------------------------------------------

function persistCollections() {
  kv.set('collections', libraryStore.get().collections).catch(() => {});
}

export function createCollection(name: string): Collection {
  const c: Collection = { id: uid(), name: name.trim() || 'Untitled', storyKeys: [], storyIds: [], createdAt: Date.now() };
  libraryStore.set((st) => ({ ...st, collections: [...st.collections, c] }));
  persistCollections();
  return c;
}

export function renameCollection(id: string, name: string) {
  libraryStore.set((st) => ({ ...st, collections: st.collections.map((c) => (c.id === id ? { ...c, name } : c)) }));
  persistCollections();
}

export function deleteCollection(id: string) {
  libraryStore.set((st) => ({ ...st, collections: st.collections.filter((c) => c.id !== id) }));
  persistCollections();
}

export function toggleInCollection(collectionId: string, story: AnyStory) {
  const key = keyOf(story);
  const inLib = libraryStore.get().stories[key];
  if (!inLib) upsertStory(story, { inLibrary: true, knownChapters: story.chapters });
  else if (!inLib.inLibrary) patchStory(key, { inLibrary: true });
  libraryStore.set((st) => ({
    ...st,
    collections: st.collections.map((c) =>
      c.id !== collectionId ? c : withKeys(c, c.storyKeys.includes(key) ? c.storyKeys.filter((x) => x !== key) : [...c.storyKeys, key]),
    ),
  }));
  persistCollections();
}

// --- Drafts ------------------------------------------------------------------------------------

function persistDrafts() {
  kv.set('drafts', libraryStore.get().drafts).catch(() => {});
}

export function saveDraft(d: Partial<Draft> & { id?: string }): Draft {
  const now = Date.now();
  let saved!: Draft;
  libraryStore.set((st) => {
    const prev = d.id ? st.drafts.find((x) => x.id === d.id) : undefined;
    saved = {
      id: prev?.id ?? uid(),
      title: d.title ?? prev?.title ?? '',
      body: d.body ?? prev?.body ?? '',
      tags: d.tags ?? prev?.tags ?? [],
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    return { ...st, drafts: [saved, ...st.drafts.filter((x) => x.id !== saved.id)] };
  });
  persistDrafts();
  return saved;
}

export function deleteDraft(id: string) {
  libraryStore.set((st) => ({ ...st, drafts: st.drafts.filter((d) => d.id !== id) }));
  persistDrafts();
}

// --- Recent searches -------------------------------------------------------------------------

/** Recent searches kept per site. */
export const RECENT_SEARCHES_PER_SITE = 20;

/** Remembers a search; each site keeps its own 20 most recent (one site's don't push out another's). */
export function addRecentSearch(source: SourceId, keywords: string, type: string) {
  const k = keywords.trim();
  if (!k) return;
  libraryStore.set((st) => {
    const rest = st.searches.filter((s) => !(s.source === source && s.keywords === k && s.type === type));
    const mine = rest.filter((s) => s.source === source).slice(0, RECENT_SEARCHES_PER_SITE - 1);
    return {
      ...st,
      searches: [{ source, keywords: k, type, at: Date.now() }, ...rest.filter((s) => s.source !== source || mine.includes(s))],
    };
  });
  kv.set('searches', libraryStore.get().searches).catch(() => {});
}

/** Forgets one site's recent searches (every site's without `source`). */
export function clearRecentSearches(source?: SourceId) {
  libraryStore.set((st) => ({ ...st, searches: source ? st.searches.filter((s) => s.source !== source) : [] }));
  kv.set('searches', libraryStore.get().searches).catch(() => {});
}

// --- Backup ------------------------------------------------------------------------------------

export const BACKUP_VERSION = 2;
/** The list inside a full backup (src/features/fullBackup.ts), which has stories' text next to it. */
export const FULL_BACKUP_VERSION = 3;

export interface BackupFile {
  app: 'ficshelf';
  version: number;
  exportedAt: number;
  stories: LibraryStory[];
  bookmarks: Bookmark[];
  collections: Collection[];
  authors: SavedAuthor[];
  drafts: Draft[];
}

/** Imported stories live only on this device: they're in a backup only together with their text (a full one). */
const isImported = (key: StoryKey) => splitKey(key).source === 'local';

/** A record without what only this device has: downloads, and the file an import was linked to. */
function portable(s: LibraryStory): LibraryStory {
  const { local: _file, ...rest } = s;
  const out: LibraryStory = { ...rest, downloaded: false, downloadedChapters: [] };
  if (out.coverUrl?.startsWith('ficshelf-doc:')) delete out.coverUrl;
  return out;
}

/** `withText`: the stories whose text goes along (a full backup), as they're to be written. */
export function exportBackup(withText?: ReadonlyMap<StoryKey, LibraryStory>): BackupFile {
  const st = libraryStore.get();
  const left = (key: StoryKey) => isImported(key) && !withText?.has(key);
  return {
    app: 'ficshelf',
    version: withText ? FULL_BACKUP_VERSION : BACKUP_VERSION,
    exportedAt: Date.now(),
    stories: Object.values(st.stories)
      .filter((s) => !left(s.key))
      .map((s) => withText?.get(s.key) ?? portable(s)),
    // Bookmarks can hold an excerpt of the text.
    bookmarks: st.bookmarks.filter((b) => !left(b.storyKey)),
    collections: st.collections.map((c) => (c.storyKeys.some(left) ? withKeys(c, c.storyKeys.filter((k) => !left(k))) : c)),
    authors: Object.values(st.authors),
    drafts: st.drafts,
  };
}

/**
 * A backup's record with its reading state under the chapter numbers this library uses, when the
 * site has renumbered the chapters since (or before) the backup was made.
 */
function renumberedLike(s: LibraryStory, prev: LibraryStory | undefined): LibraryStory {
  const ids = s.chapterIds;
  if (!ids?.length || !prev?.chapterIds?.length) return s;
  // The backup only knows later chapters than this phone does: nothing moved, and none are gone.
  if (prev.chapterIds.every((id, i) => id === ids[i])) return s;
  return { ...s, ...(remapStoryState(s, remapChapters(ids, prev.chapterIds)) as Partial<LibraryStory>) };
}

/**
 * Merges a backup into the current library; returns the number of stories imported. Takes v1
 * files (numeric FanFiction.net ids, read as 'ffn:' keys) as well as current ones. An imported
 * story only counts when it's on this device (its reading progress is merged); bookmarks and
 * collection entries of imported stories that aren't are skipped. `restored`: the stories whose
 * text a full backup has just put on this device, with what that changes in their records.
 */
export function importBackup(data: unknown, restored?: ReadonlyMap<StoryKey, Partial<LibraryStory>>): number {
  const file = data as Partial<BackupFile> & { version?: number };
  if (file?.app !== 'ficshelf' || !Array.isArray(file.stories)) throw new Error('This is not a FicShelf backup file.');
  if (file.version === FULL_BACKUP_VERSION && !restored) throw new Error('This is only the list from a full backup. Restore the whole .ficshelf file instead.');
  if ((file.version ?? 1) > (restored ? FULL_BACKUP_VERSION : BACKUP_VERSION)) throw new Error('This backup is from a newer version of FicShelf. Update the app, then restore it.');
  let n = 0;
  libraryStore.set((st) => {
    const stories = { ...st.stories };
    const missing = (key: StoryKey) => isImported(key) && !stories[key] && !restored?.has(key);
    for (const raw of file.stories as unknown[]) {
      const read = normalizeStory(raw);
      if (!read || missing(read.key)) continue;
      // The files an import was linked to are on the device that made the backup, not here (unless `restored`).
      const prev = stories[read.key];
      const s = renumberedLike(portable(read), prev);
      const merged: LibraryStory = { ...s, ...prev, ...restored?.get(read.key), inLibrary: s.inLibrary || !!prev?.inLibrary };
      if (prev?.readChapters || s.readChapters) {
        merged.readChapters = [...new Set([...(prev?.readChapters ?? []), ...(s.readChapters ?? [])])].sort((a, b) => a - b);
      }
      // The reading place comes from whichever was read last, and so does each chapter's own place.
      const [later, earlier] = (s.lastReadAt ?? 0) > (prev?.lastReadAt ?? 0) ? [s, prev] : [prev ?? s, s];
      if (later.lastReadAt) merged.lastReadAt = later.lastReadAt;
      const place = later.lastChapter != null ? later : earlier;
      if (place?.lastChapter != null) {
        merged.lastChapter = place.lastChapter;
        merged.lastProgress = place.lastProgress;
      }
      if (later.chapterProgress || earlier?.chapterProgress) merged.chapterProgress = { ...earlier?.chapterProgress, ...later.chapterProgress };
      stories[s.key] = merged;
      persistStory(merged, s.key);
      n++;
    }
    const authors = { ...st.authors };
    for (const raw of Array.isArray(file.authors) ? (file.authors as unknown[]) : []) {
      const a = normalizeAuthor(raw);
      if (!a) continue;
      authors[a.key] = { ...a, ...authors[a.key] };
      persistAuthor(authors[a.key], a.key);
    }
    const collections = [...st.collections];
    for (const c of normalizeCollections(file.collections)) {
      if (!collections.some((x) => x.id === c.id)) collections.push(c.storyKeys.some(missing) ? withKeys(c, c.storyKeys.filter((k) => !missing(k))) : c);
    }
    const bookmarks = [...st.bookmarks];
    for (const b of normalizeBookmarks(file.bookmarks)) if (!missing(b.storyKey) && !bookmarks.some((x) => x.id === b.id)) bookmarks.push(b);
    const drafts = [...st.drafts];
    for (const d of Array.isArray(file.drafts) ? file.drafts : []) if (!drafts.some((x) => x.id === d.id)) drafts.push(d);
    return { ...st, stories, authors, collections, bookmarks, drafts };
  });
  persistCollections();
  persistDrafts();
  persistBookmarks();
  return n;
}
