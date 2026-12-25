// Offline downloads: fetches every chapter from the story's site and stores the HTML in SQLite.
// Sites that offer the whole story at once (AO3's official download) use their downloadAll, so
// a long work costs one request; others are fetched chapter by chapter, paced by their transport.

import { toast } from '../components/Sheet';
import { chapterStore } from '../db/kv';
import { splitKey, type StoryKey } from '../sources/keys';
import { sourceOf } from '../sources/registry';
import type { FetchOpts, Source, StoryInfo } from '../sources/types';
import { keyOf, libraryStore, patchStory, upsertStory, type AnyStory } from '../state/library';
import { createStore, useStore } from '../state/store';
import { errorMessage } from '../utils/format';
import { applyChapterIds, chapterIdsOf } from './chapterIds';
import { fetchChapter, renderChapter } from './chapters';
import { removeImportFiles } from './importFiles';
import { removePictures, savePictures } from './pictures';

export interface DownloadJob {
  key: StoryKey;
  title: string;
  done: number;
  total: number;
  error?: string;
}

export const downloadsStore = createStore<Record<StoryKey, DownloadJob>>({});

export function useDownloadJob(key: StoryKey | null | undefined): DownloadJob | undefined {
  return useStore(downloadsStore, (s) => (key ? s[key] : undefined));
}

export function useDownloadJobs(): DownloadJob[] {
  return Object.values(useStore(downloadsStore));
}

function setJob(key: StoryKey, job: DownloadJob | null) {
  downloadsStore.set((s) => {
    const next = { ...s };
    if (job) next[key] = job;
    else delete next[key];
    return next;
  });
}

/**
 * The download running for each story. A cancel ends that run for good: what it's still waiting
 * for is dropped when it arrives, and a download started again meanwhile isn't touched by it.
 */
const runs = new Map<StoryKey, object>();

/** Starts a run: whether it's still the story's download, and its progress and end (ignored once it isn't). */
function startRun(key: StoryKey) {
  const run = {};
  runs.set(key, run);
  const active = () => runs.get(key) === run;
  return {
    active,
    progress: (job: Omit<DownloadJob, 'key'>) => {
      if (active()) setJob(key, { key, ...job });
    },
    end: () => {
      if (!active()) return;
      runs.delete(key);
      setJob(key, null);
    },
  };
}

export interface DownloadStoryOpts {
  quiet?: boolean;
  /** Refresh a whole-story download even when it looks current. */
  force?: boolean;
  /** `story` was read from its site just now (an update check): its page isn't asked for again. */
  fresh?: boolean;
  /** 'background' for downloads nobody tapped (after an update check): the site's wider spacing. */
  priority?: FetchOpts['priority'];
}

/**
 * Downloads all missing chapters (sites with a whole-story download: the whole story when the
 * saved copy is stale).
 */
export async function downloadStory(story: AnyStory, opts: DownloadStoryOpts = {}) {
  const key = keyOf(story);
  if (downloadsStore.get()[key]) return;
  const src = sourceOf(key);
  // Imported stories are on the device already; there's nowhere to download them from.
  if (!src.caps.download) return;
  if (src.downloadAll) return downloadWhole(story, src, opts);
  const run = startRun(key);
  run.progress({ title: story.title, done: 0, total: story.chapters || 1 });
  try {
    const have = new Set(await chapterStore.list(key));
    // Chapter 1 also refreshes metadata (chapter count may have changed).
    let info: StoryInfo | undefined;
    if (!have.has(1) || (!opts.fresh && !('chapterList' in story))) {
      const first = await fetchChapter(key, 1, { quiet: opts.quiet });
      if (!run.active()) throw cancelled();
      const html = renderChapter(first);
      if (html) await chapterStore.put(key, 1, html);
      have.add(1);
      info = first.story;
    }
    const total = info?.chapters ?? story.chapters ?? 1;
    upsertStory(info ?? story, { downloaded: true, inLibrary: true });
    let done = have.size;
    run.progress({ title: story.title, done, total });
    for (let n = 1; n <= total; n++) {
      if (have.has(n)) continue;
      if (!run.active()) throw cancelled();
      const html = renderChapter(await fetchChapter(key, n, { quiet: opts.quiet }));
      if (!run.active()) throw cancelled();
      if (html) await chapterStore.put(key, n, html);
      done++;
      run.progress({ title: story.title, done, total });
    }
    const downloadedChapters = await chapterStore.list(key);
    if (!run.active()) throw cancelled();
    patchStory(key, { downloaded: true, downloadedChapters });
    if (!opts.quiet) toast(`Downloaded “${story.title}”`, 'success');
  } catch (e) {
    patchStory(key, { downloadedChapters: await chapterStore.list(key) });
    if (!opts.quiet && (e as Error).name !== 'AbortError') toast(`Download stopped: ${errorMessage(e)}`, 'error');
  } finally {
    run.end();
  }
}

const cancelled = () => Object.assign(new Error('The download was cancelled.'), { name: 'AbortError' });

/** The whole story in as few requests as the site allows, each chapter saved as it arrives. */
async function downloadWhole(story: AnyStory, src: Source, opts: DownloadStoryOpts) {
  const key = keyOf(story);
  const title = story.title;
  const run = startRun(key);
  run.progress({ title, done: 0, total: story.chapters || 1 });
  let total = story.chapters || 1;
  let done = 0;
  try {
    const lib = libraryStore.get().stories[key];
    const have = new Set(await chapterStore.list(key));
    const complete = !!lib?.downloaded && lib.chapters > 0 && Array.from({ length: lib.chapters }, (_, i) => have.has(i + 1)).every(Boolean);
    // A complete copy of the current version isn't downloaded again.
    const knownVersion = complete && !opts.force ? lib?.downloadedVersion : undefined;
    const info: StoryInfo = await src.downloadAll!(
      splitKey(key).remoteId,
      async (c) => {
        if (!run.active()) throw cancelled();
        const html = renderChapter(c);
        if (html) await chapterStore.put(key, c.number, html, c.remoteId);
        done++;
        run.progress({ title, done, total });
      },
      {
        quiet: opts.quiet,
        priority: opts.priority,
        knownVersion,
        onInfo: async (i) => {
          if (!run.active()) throw cancelled();
          total = i.chapters || 1;
          upsertStory(i, { inLibrary: true });
          // Chapters that moved take their saved text and progress along before new text lands.
          await applyChapterIds(key, chapterIdsOf(i));
          run.progress({ title, done, total });
        },
      },
    );
    const downloadedChapters = await chapterStore.list(key);
    if (!run.active()) throw cancelled();
    const upToDate = knownVersion != null && info.version === knownVersion;
    upsertStory(info, {
      downloaded: true,
      inLibrary: true,
      downloadedChapters,
      ...(info.version && !upToDate ? { downloadedVersion: info.version } : {}),
    });
    // The text is safe on the device; its pictures follow (only for a download the user asked for).
    const pictures = opts.quiet ? { saved: 0, failed: 0 } : await savePictures(key, run.active);
    if (!run.active()) throw cancelled();
    const lost = pictures.failed ? `. ${pictures.failed} picture${pictures.failed === 1 ? '' : 's'} couldn’t be saved and still need${pictures.failed === 1 ? 's' : ''} a connection` : '';
    if (!opts.quiet) toast((upToDate ? `“${title}” is already up to date` : `Downloaded “${title}”`) + lost, 'success');
  } catch (e) {
    patchStory(key, { downloadedChapters: await chapterStore.list(key) });
    if (!opts.quiet && (e as Error).name !== 'AbortError') toast(`Download stopped: ${errorMessage(e)}`, 'error');
  } finally {
    run.end();
  }
}

export function cancelDownload(key: StoryKey) {
  runs.delete(key);
  setJob(key, null);
}

/** A downloaded copy that came from an imported file (its pictures and file go with it). */
function dropImportedCopy(s: { key: StoryKey; local?: unknown; coverUrl?: string }): { local?: undefined; coverUrl?: undefined } {
  if (!s.local) return {};
  removeImportFiles(s.key);
  return { local: undefined, ...(s.coverUrl?.startsWith('ficshelf-doc:') ? { coverUrl: undefined } : {}) };
}

export async function removeDownload(key: StoryKey) {
  // Imported stories have no other copy: they're deleted, never "un-downloaded".
  if (sourceOf(key).transport === 'local') return;
  cancelDownload(key);
  await chapterStore.remove(key);
  removePictures(key);
  sourceOf(key).forgetDownload?.(splitKey(key).remoteId);
  const lib = libraryStore.get().stories[key];
  patchStory(key, { downloaded: false, downloadedChapters: [], ...(lib ? dropImportedCopy(lib) : {}) });
  toast('Download removed');
}

/** Every site story's saved chapters (imported stories keep theirs: they exist nowhere else). */
export async function removeAllDownloads() {
  await chapterStore.removeAll('local:');
  for (const s of Object.values(libraryStore.get().stories)) {
    if (s.source === 'local') continue;
    if (!s.downloaded && !s.downloadedChapters?.length) continue;
    removePictures(s.key);
    sourceOf(s.key).forgetDownload?.(s.remoteId);
    patchStory(s.key, { downloaded: false, downloadedChapters: [], ...dropImportedCopy(s) });
  }
}

export async function downloadedBytes(key?: StoryKey): Promise<number> {
  return chapterStore.sizeBytes(key);
}
