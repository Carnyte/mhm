// Clipped stories in the library ("Clip this page"): a clipped page saved as a new local story, or
// added to the end of one clipped before, and the last chapter taken off again when it was the
// wrong page. A clipped story is an ordinary imported story (offline reader, audiobook, bookmarks)
// whose `local.clip` remembers the site and the page each chapter came from.
//
// Nothing here touches the network: the text is what the page already showed.

import { strToU8 } from 'fflate';
import * as player from '../audio/player';
import { playerStore } from '../audio/state';
import { chapterStore, kv } from '../db/kv';
import { invalidate } from '../hooks/useQuery';
import { aboutWords, wordsOfHtml } from '../import/build';
import { cleanClipUrl, clipChapterNumber, clipStoryTitle, sameClipStory, storyNamed } from '../import/clip';
import type { SavedLookup } from '../import/savedText';
import type { ImportedBook } from '../import/types';
import { hostOf } from '../net/httpCore';
import type { StoryKey } from '../sources/keys';
import type { ChapterRemap } from '../sources/remap';
import { remapStoryState } from '../sources/remap';
import { libraryStore, patchStory, remapStoryBookmarks, type ClipInfo, type LibraryStory } from '../state/library';
import { announceRemap } from './chapterIds';
import { CHECK_VERSION, chapterPrint, checkChapters, checkedKey, doubtReport, fineKey, storyPrint, type ChapterPrint, type Checked, type Doubt } from './clipCheck';
import { writing } from './importFiles';
import { commitImport, contentHash } from './imports';

export { cleanClipUrl } from '../import/clip';
export { isNativeHost } from '../net/webPolicy';

/** A clipped story and its pages (only stories whose record says they were clipped). */
export type ClippedStory = LibraryStory & { local: NonNullable<LibraryStory['local']> & { clip: ClipInfo } };

const isClipped = (s: LibraryStory | undefined): s is ClippedStory => !!s && s.source === 'local' && !!s.local?.clip;

/** Clipped stories (of one site, given its host), most recently read or added first. */
export function clippedStories(host?: string): ClippedStory[] {
  const site = host?.toLowerCase();
  return Object.values(libraryStore.get().stories)
    .filter(isClipped)
    .filter((s) => !site || s.local.clip.site === site)
    .sort((a, b) => Math.max(b.lastReadAt ?? 0, b.addedAt ?? 0) - Math.max(a.lastReadAt ?? 0, a.addedAt ?? 0));
}

/** The clipped story this tap would most likely add to: the one asked for, else the site's only one. */
export function defaultClipTarget(url: string, clipFor?: string): ClippedStory | undefined {
  const asked = clipFor ? libraryStore.get().stories[clipFor as StoryKey] : undefined;
  if (isClipped(asked)) return asked;
  const site = clippedStories(hostOf(url));
  return site.length === 1 ? site[0] : undefined;
}

/** Where a page was clipped already: the story and its chapter number. */
export function findClippedPage(url: string): { story: ClippedStory; chapter: number } | undefined {
  const clean = cleanClipUrl(url);
  if (!clean) return undefined;
  for (const story of clippedStories()) {
    const i = story.local.clip.urls.indexOf(clean);
    if (i >= 0) return { story, chapter: i + 1 };
    // A further page of the last chapter.
    if (story.local.clip.lastUrl === clean) return { story, chapter: story.chapters };
  }
  return undefined;
}

/** A clipped story's saved chapters, from the last one back, to tell what a page still shows of them. */
export function savedChapters(key: StoryKey): SavedLookup {
  return async (back) => {
    const story = libraryStore.get().stories[key];
    const n = isClipped(story) ? story.chapters - back : 0;
    if (!isClipped(story) || n < 1) return undefined;
    const html = await chapterStore.get(key, n).catch(() => undefined);
    return { title: story.chapterTitles?.[n - 1] ?? `Chapter ${n}`, html: html ?? '', url: story.local.clip.urls[n - 1] };
  };
}

/** What a clip left out because the story has it: "“Chapter 1” (about 2,100 words)". */
export function alreadySaved(book: ImportedBook): string | undefined {
  const a = book.already;
  if (!a || a.all) return undefined;
  const names = a.chapters.length > 2 ? `“${a.chapters[0]}” to “${a.chapters[a.chapters.length - 1]}”` : a.chapters.map((t) => `“${t}”`).join(' and ');
  return `${names} (${aboutWords(a.words)})`;
}

const bytesOf = (book: ImportedBook) => strToU8(book.chapters.map((c) => c.html).join('\n'));

/** Saves a clipped page as a new local story; returns its key. */
export async function commitClip(book: ImportedBook, o: { title?: string; authors?: string[]; url: string }): Promise<StoryKey> {
  const url = cleanClipUrl(o.url);
  const site = hostOf(url);
  if (!url.startsWith('https://') || !site) throw new Error('Only secure (https) pages can be clipped.');
  const bytes = bytesOf(book);
  return commitImport(
    book,
    { name: site, size: bytes.length, contentHash: contentHash(bytes) },
    {
      mode: 'local',
      title: o.title,
      authors: o.authors,
      // The page itself is never kept: only its text.
      keepOriginal: false,
      clip: { site, lastUrl: url, urls: book.chapters.map(() => url), ...(clipStoryTitle(book) ? { storyTitle: clipStoryTitle(book) } : {}) },
    },
  );
}

function clippedOrThrow(key: StoryKey): ClippedStory {
  const story = libraryStore.get().stories[key];
  if (!isClipped(story)) throw new Error('That story isn’t a clipped story in your library any more.');
  if (!kv.writable) throw new Error('Nothing can be saved right now: the storage upgrade didn’t finish.');
  return story;
}

/**
 * Adds a clipped page's chapters to the end of a clipped story. Reading progress and bookmarks
 * stay; the new chapters count as read-ready (no "new chapter" badge). Returns the first new
 * chapter's number.
 */
export async function appendClip(key: StoryKey, book: ImportedBook, pageUrl: string): Promise<number> {
  const story = clippedOrThrow(key);
  const url = cleanClipUrl(pageUrl);
  if (!url.startsWith('https://')) throw new Error('Only secure (https) pages can be clipped.');
  if (writing.has(key)) throw new Error('This story is being saved already. Try again in a moment.');
  const n = story.chapters;
  const numbers = book.chapters.map((_, i) => n + 1 + i);
  writing.add(key);
  try {
    await chapterStore.putMany(
      key,
      book.chapters.map((c, i) => ({ number: numbers[i], html: c.html })),
    );
  } catch (e) {
    // Nothing half-added stays behind.
    await chapterStore.renumber(key, new Map(numbers.map((m) => [m, null]))).catch(() => {});
    throw e;
  } finally {
    writing.delete(key);
  }
  const count = n + book.chapters.length;
  const size = bytesOf(book).length;
  patchStory(key, (s) => {
    const local = s.local!;
    const clip = local.clip!;
    return {
      chapters: count,
      chapterTitles: [...Array.from({ length: n }, (_, i) => s.chapterTitles?.[i] ?? `Chapter ${i + 1}`), ...book.chapters.map((c) => c.title)],
      words: (s.words ?? 0) + book.words,
      updated: Math.floor(Date.now() / 1000),
      downloaded: true,
      downloadedChapters: [...new Set([...(s.downloadedChapters ?? []), ...numbers])].sort((a, b) => a - b),
      knownChapters: count,
      local: { ...local, chapters: count, size: local.size + size, clip: { ...clip, lastUrl: url, urls: [...clip.urls.slice(0, n), ...book.chapters.map(() => url)] } },
    };
  });
  invalidate(`story:${key}`);
  return n + 1;
}

/** Adds text to the end of a clipped story's last chapter (a reader that loads a chapter in pieces, or its next page: `pageUrl`, where clipping then goes on). */
export async function extendClip(key: StoryKey, book: ImportedBook, pageUrl?: string): Promise<void> {
  const story = clippedOrThrow(key);
  if (writing.has(key)) throw new Error('This story is being saved already. Try again in a moment.');
  const n = story.chapters;
  const more = book.chapters.map((c) => c.html).join('\n');
  writing.add(key);
  try {
    const had = await chapterStore.get(key, n);
    if (had == null) throw new Error(`Chapter ${n} couldn’t be read.`);
    await chapterStore.put(key, n, `${had}\n${more}`);
  } finally {
    writing.delete(key);
  }
  const url = cleanClipUrl(pageUrl ?? '');
  patchStory(key, (s) => {
    const local = s.local!;
    const clip = url.startsWith('https://') ? { ...local.clip!, lastUrl: url } : local.clip;
    return { words: (s.words ?? 0) + book.words, updated: Math.floor(Date.now() / 1000), local: { ...local, clip, size: local.size + strToU8(more).length } };
  });
  invalidate(`story:${key}`);
}

/**
 * Takes the last chapter off a clipped story (a page clipped by mistake). Reading progress there
 * moves back to the chapter before; bookmarks in it move with it; a listening position in it is
 * dropped. A one-chapter story can't lose its only chapter: delete the story instead.
 */
export async function undoLastClip(key: StoryKey): Promise<void> {
  const story = clippedOrThrow(key);
  const n = story.chapters;
  if (n <= 1) throw new Error('This story has only one chapter. Delete the story instead.');
  if (writing.has(key)) throw new Error('This story is being saved right now. Try again in a moment.');
  const ps = playerStore.get();
  if (ps.story?.key === key && ps.chapter === n) player.stop();
  const html = (await chapterStore.get(key, n)) ?? '';
  const words = html ? wordsOfHtml(html) : 0;
  const bytes = html ? strToU8(html).length : 0;
  await chapterStore.renumber(key, new Map([[n, null]]));
  const moves: Record<number, number> = {};
  for (let i = 1; i < n; i++) moves[i] = i;
  const r: ChapterRemap = { moves, removed: [n], changed: true };
  patchStory(key, (s) => {
    const local = s.local!;
    const clip = local.clip!;
    const urls = clip.urls.slice(0, n - 1);
    return {
      ...remapStoryState(s, r),
      chapters: n - 1,
      chapterTitles: s.chapterTitles?.slice(0, n - 1),
      words: Math.max(0, (s.words ?? 0) - words),
      knownChapters: n - 1,
      local: { ...local, chapters: n - 1, size: Math.max(0, local.size - bytes), clip: { ...clip, urls, lastUrl: urls[urls.length - 1] ?? clip.lastUrl } },
    };
  });
  remapStoryBookmarks(key, r);
  announceRemap(key, r);
  invalidate(`story:${key}`);
}

/**
 * Why a page clipped for `story` should be looked at before it's added ("Clip & next" with "save
 * without asking"): a page clipped before, a warning, several chapters, or another story's name.
 * Undefined when nothing looks odd.
 */
export function clipOddity(book: ImportedBook, url: string, story: ClippedStory): string | undefined {
  // A page that goes on with new chapters under one address isn't a page clipped before.
  const dup = book.already && !book.already.all ? undefined : findClippedPage(url);
  if (dup) return `You clipped this page already (chapter ${dup.chapter} of “${dup.story.title}”).`;
  if (book.warnings.length) return book.warnings[0];
  if (book.chapters.length > 1) return `This page shows ${book.chapters.length} chapters.`;
  if (!sameClipStory(story.local.clip.storyTitle ?? '', storyNamed(book, story.local.clip.storyTitle ?? ''))) return 'This looks like a different story.';
  const [last, now] = [clipChapterNumber(story.chapterTitles?.[story.chapters - 1]), clipChapterNumber(book.chapters[0]?.title)];
  if (last != null && now != null && now > last + 1) return `This is chapter ${now}, and the last one saved is ${last}.`;
  return undefined;
}

/** Prints of chapters looked at before, by story and place: only text that changed is read through again. */
const prints = new Map<string, { size: number; print: ChapterPrint }>();
const MAX_PRINTS = 5000;

async function chapterPrints(key: StoryKey): Promise<ChapterPrint[]> {
  const out: ChapterPrint[] = [];
  const count = libraryStore.get().stories[key]?.chapters ?? 0;
  const sizes = await chapterStore.sizes(key);
  let read = 0;
  for (let n = 1; n <= count; n++) {
    const size = sizes.get(n) ?? 0;
    const title = libraryStore.get().stories[key]?.chapterTitles?.[n - 1] ?? `Chapter ${n}`;
    const had = prints.get(`${key}#${n}`);
    if (had?.size === size && had.print.title === title) {
      out.push(had.print);
      continue;
    }
    const print = chapterPrint(title, (await chapterStore.get(key, n)) ?? '');
    if (prints.size >= MAX_PRINTS) prints.clear();
    prints.set(`${key}#${n}`, { size, print });
    out.push(print);
    // Long stories: the screen comes first.
    if (++read % 5 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

/** What looks odd about a clipped story's chapters (src/features/clipCheck.ts), without what the user said is fine. */
export async function clipDoubts(key: StoryKey): Promise<Doubt[]> {
  const story = libraryStore.get().stories[key];
  if (!isClipped(story)) return [];
  const of = storyPrint(story);
  const had = kv.getSync<Checked>(checkedKey(key));
  let doubts = had?.v === CHECK_VERSION && had.of === of ? had.doubts : undefined;
  if (!doubts) {
    doubts = checkChapters(await chapterPrints(key));
    const now = libraryStore.get().stories[key];
    // Not when chapters came or the story went meanwhile.
    if (now && storyPrint(now) === of) await kv.set(checkedKey(key), { v: CHECK_VERSION, of, doubts } satisfies Checked).catch(() => {});
  }
  const fine = new Set(kv.getSync<string[]>(fineKey(key)) ?? []);
  return doubts.filter((d) => !fine.has(d.id));
}

/** The user looked: these don't come up again (the same doubt about other text does). */
export async function doubtsAreFine(key: StoryKey, doubts: Doubt[]): Promise<void> {
  const had = kv.getSync<string[]>(fineKey(key)) ?? [];
  await kv.set(fineKey(key), [...new Set([...had, ...doubts.map((d) => d.id)])].slice(-500));
}

/** The story's line in "What Clip sees": numbers and kinds of doubts only. */
export async function clippedSoFar(key: StoryKey): Promise<string> {
  const all = await chapterPrints(key);
  return doubtReport(all, checkChapters(all));
}
