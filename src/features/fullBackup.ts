// The full backup: one .ficshelf file with the library's lists (stories, progress, bookmarks, collections,
// authors, drafts, reading stats) and the text of the stories that exist nowhere else: imported and clipped ones, files
// linked to a site's story, and downloads of stories their site has deleted. Other downloads on request.
//
// It's a zip, so its text can be got at without FicShelf:
//   backup.json                      BackupFile (version 3) + `texts`, `files`, `pictures`: what each story has here
//   chapters/<story>/<n>.html        the saved chapters
//   imports/<story>/<file>           originals, covers and pictures (names as in LocalOrigin)
//   pictures/<story>/<file>          web pictures saved with a download (src/features/pictures.ts)
// <story> is the folder name of its key ("local_lx3k9f2a8q").
//
// Written and read a piece at a time, straight to and from disk: a library can be bigger than memory.
// Never in it: cookies, logins, settings, the page cache.
//
// Restoring adds, it never takes away or overwrites: a story that's here keeps its text. The file is
// treated as coming from outside: file names are the record's own (checked by normalizeLocal), never the
// archive's; chapters go through the sanitizer; every part's checksum is checked. A story that can't be
// read is left out and named, the others are restored.

import { File, Paths } from 'expo-file-system';
import { chapterStore, kv } from '../db/kv';
import { normalizeStory } from '../db/migrations/v2';
import { sanitizeHtml } from '../html/sanitize';
import { invalidate } from '../hooks/useQuery';
import { listZipFile, readFileEntry, type ByteSource, type ZipEntry } from '../import/zip';
import { ZipWriter } from '../import/zipWrite';
import { sourceOfKey, type StoryKey } from '../sources/keys';
import { exportBackup, FULL_BACKUP_VERSION, importBackup, libraryStore, type BackupFile, type LibraryStory } from '../state/library';
import { backupNote, notBackedUp, noteBackup } from '../state/lastBackup';
import { mergeStats, statsStore } from '../state/stats';
import { importDirName, importDirPath, putStoryFile, removeImportFiles, storyFileRef, storyFiles, writing } from './importFiles';
import { pictureFiles, putPicture } from './pictures';

export const BACKUP_EXT = 'ficshelf';

/** The list in a full backup: which chapters (with the site's ids) and files each story has in it. */
interface FullBackupFile extends BackupFile {
  texts: Record<string, { n: number; id?: string }[]>;
  files: Record<string, string[]>;
  pictures: Record<string, string[]>;
  /** Reading stats by day (src/state/stats.ts). */
  stats?: unknown;
}

/** Limits on what one part of a backup may unpack to. */
const MAX_LIST = 200 * 1024 * 1024;
const MAX_CHAPTER = 50 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;
/** Room left on the phone. */
const SPARE = 50 * 1024 * 1024;

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export type Progress = (done: number, total: number) => void;

const hasOwnText = (s: LibraryStory) => s.source === 'local' || !!s.local || !!s.gone;
const isSaved = (s: LibraryStory) => s.source === 'local' || !!s.downloaded || !!s.downloadedChapters?.length;

/** The stories whose text goes into a full backup. */
export function storiesWithText(downloads: boolean, stories: LibraryStory[] = Object.values(libraryStore.get().stories)): LibraryStory[] {
  return stories.filter((s) => isSaved(s) && (downloads || hasOwnText(s)));
}

/** About how big that is, before packing. */
export async function backupBytes(stories: LibraryStory[]): Promise<number> {
  let n = 0;
  for (const s of stories) {
    n += await chapterStore.sizeBytes(s.key);
    for (const f of [...storyFiles(s), ...pictureFiles(s.key)]) n += f.file.size ?? 0;
  }
  return n;
}

export interface MadeBackup {
  /** ms: what came onto the phone after this isn't in it. */
  began: number;
  uri: string;
  name: string;
  bytes: number;
  /** Stories in the list, and those with their text. */
  stories: number;
  withText: number;
  chapters: number;
  /** What couldn't be read and isn't in the file ("“Paper Boats”, chapter 4"). */
  left: string[];
}

export class Cancelled extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'AbortError';
  }
}

const day = (ms: number) => {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** The screen draws each step it's told of: ten a second are plenty, and the last one. */
function nowAndThen(fn?: Progress): Progress {
  let last = 0;
  return (done, total) => {
    const now = Date.now();
    if (!fn || (done && done < total && now - last < 100)) return;
    last = now;
    fn(done, total);
  };
}

/** Text packs well, pictures and EPUBs don't. */
const isPacked = (name: string) => !/\.(?:html|txt|md)$/i.test(name);

/** Writes a full backup into the app's cache, to be handed to the share sheet. */
export async function makeFullBackup(o: { downloads?: boolean; onProgress?: Progress; signal?: AbortSignal } = {}): Promise<MadeBackup> {
  const began = Date.now();
  const stories = storiesWithText(!!o.downloads);
  const need = await backupBytes(stories);
  if (Paths.availableDiskSpace < need + SPARE) throw new Error('There isn’t enough free space on this phone to make the backup.');
  const name = `ficshelf-backup-${day(Date.now())}.${BACKUP_EXT}`;
  const file = new File(Paths.cache, 'exports', name);
  file.create({ intermediates: true, overwrite: true });
  const handle = file.open('wt' as never);
  const left: string[] = [];
  const texts: FullBackupFile['texts'] = {};
  const files: FullBackupFile['files'] = {};
  const pictures: FullBackupFile['pictures'] = {};
  const withText = new Map<StoryKey, LibraryStory>();
  let chapters = 0;
  let ok = false;
  try {
    const zip = new ZipWriter((b) => {
      // Whole arrays only: a view into a bigger one is a needless risk at the native boundary.
      if (b.length) handle.writeBytes(b.byteLength === b.buffer.byteLength ? b : b.slice());
    }, 1);
    const lists = new Map<StoryKey, number[]>();
    for (const s of stories) {
      const list = await chapterStore.list(s.key);
      // A chapter clipped since the backup began isn't in the record that goes with these.
      lists.set(s.key, s.source === 'local' ? list.filter((n) => n <= s.chapters) : list);
    }
    const total = [...lists.values()].reduce((n, l) => n + l.length, 0);
    let done = 0;
    const tell = nowAndThen(o.onProgress);
    tell(0, total);
    for (const s of stories) {
      const dir = importDirName(s.key);
      const saved: { n: number; id?: string }[] = [];
      for (const n of lists.get(s.key)!) {
        if (o.signal?.aborted) throw new Cancelled();
        const row = await chapterStore.getRow(s.key, n).catch(() => undefined);
        if (row?.html != null) {
          await zip.addAsync(`chapters/${dir}/${n}.html`, row.html, false, pause);
          saved.push({ n, ...(row.remoteId ? { id: row.remoteId } : {}) });
        } else left.push(`“${s.title}”, chapter ${n}`);
        tell(++done, total);
        await pause();
      }
      const addFiles = async (folder: string, list: ReturnType<typeof storyFiles>) => {
        const names: string[] = [];
        for (const f of list) {
          if (o.signal?.aborted) throw new Cancelled();
          const bytes = await f.file.bytes().catch(() => undefined);
          if (bytes) {
            await zip.addAsync(`${folder}/${dir}/${f.name}`, bytes, isPacked(f.name), pause);
            names.push(f.name);
          } else left.push(`“${s.title}”, ${f.name === s.local?.original ? 'its original file' : 'a picture'}`);
        }
        return names;
      };
      const names = await addFiles('imports', storyFiles(s));
      const web = await addFiles('pictures', pictureFiles(s.key));
      if (!saved.length && s.source === 'local') left.push(`“${s.title}”: none of its text could be found`);
      texts[s.key] = saved;
      if (names.length) files[s.key] = names;
      if (web.length) pictures[s.key] = web;
      chapters += saved.length;
      // The record as it was when the backup began, which is what its chapters above are.
      withText.set(s.key, { ...s, downloadedChapters: saved.map((c) => c.n) });
    }
    const list = { ...exportBackup(withText), texts, files, pictures, stats: statsStore.get() } as FullBackupFile;
    await zip.addAsync('backup.json', JSON.stringify(list), false, pause);
    zip.finish();
    ok = true;
    return { began, uri: file.uri, name, bytes: zip.length, stories: list.stories.length, withText: withText.size, chapters, left };
  } finally {
    handle.close();
    if (!ok) {
      try {
        file.delete();
      } catch {
        // The launch sweep gets it.
      }
    }
  }
}

/** A backup file the user picked or opened, looked at but not restored yet. */
export interface OpenedBackup {
  full: boolean;
  exportedAt?: number;
  stories: number;
  bookmarks: number;
  collections: number;
  /** Stories with their text in the file, how many of those aren't on this phone, and all their chapters. */
  withText: number;
  isNew: number;
  chapters: number;
  /** Restores it. Call once. */
  restore(onProgress?: Progress): Promise<Restored>;
  close(): void;
}

export interface Restored {
  /** Stories in the list that were brought in or merged. */
  stories: number;
  /** Stories whose text was put on this phone. */
  added: number;
  /** Titles of stories whose text couldn't be read from the file. */
  failed: string[];
}

const NOT_A_BACKUP = 'This is not a FicShelf backup file.';

function counts(data: Partial<BackupFile>) {
  const len = (x: unknown) => (Array.isArray(x) ? x.length : 0);
  return { exportedAt: typeof data.exportedAt === 'number' ? data.exportedAt : undefined, stories: len(data.stories), bookmarks: len(data.bookmarks), collections: len(data.collections) };
}

function parseList(text: string): Partial<FullBackupFile> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(NOT_A_BACKUP);
  }
  const list = data as Partial<FullBackupFile> | null;
  if (list?.app !== 'ficshelf' || !Array.isArray(list.stories)) throw new Error(NOT_A_BACKUP);
  return list;
}

/** Opens a backup: a .ficshelf file, or the lists-only .json of before. Throws, for the user, when it's neither. */
export async function openBackup(uri: string): Promise<OpenedBackup> {
  const file = new File(uri);
  const handle = file.open('r' as never);
  let open = true;
  const close = () => {
    if (open) handle.close();
    open = false;
  };
  try {
    const source: ByteSource = {
      size: handle.size ?? file.size ?? 0,
      read(at, length) {
        handle.offset = at;
        return handle.readBytes(length);
      },
    };
    const start = source.read(0, 4);
    if (start[0] !== 0x50 || start[1] !== 0x4b) {
      if (source.size > MAX_LIST) throw new Error(NOT_A_BACKUP);
      const data = parseList(await file.text());
      close();
      return { full: false, ...counts(data), withText: 0, isNew: 0, chapters: 0, restore: async () => ({ stories: importBackup(data), added: 0, failed: [] }), close };
    }
    const entries = new Map(listZipFile(source).map((e) => [e.name, e]));
    const listed = entries.get('backup.json');
    if (!listed) throw new Error(NOT_A_BACKUP);
    const data = parseList(new TextDecoder().decode(await readFileEntry(source, listed, MAX_LIST, pause)));
    if ((data.version ?? 1) > FULL_BACKUP_VERSION) throw new Error('This backup is from a newer version of FicShelf. Update the app, then restore it.');
    const texts = (data.texts && typeof data.texts === 'object' ? data.texts : {}) as FullBackupFile['texts'];
    const packed = [...(data.stories as unknown[])].map((s) => normalizeStory(s)).filter((s): s is LibraryStory => !!s && Array.isArray(texts[s.key]));
    const here = libraryStore.get().stories;
    return {
      full: true,
      ...counts(data),
      withText: packed.length,
      isNew: packed.filter((s) => !here[s.key]).length,
      chapters: packed.reduce((n, s) => n + texts[s.key].length, 0),
      restore: (onProgress) => restoreFull({ source, entries, data, packed }, onProgress).finally(close),
      close,
    };
  } catch (e) {
    close();
    throw e;
  }
}

interface Archive {
  source: ByteSource;
  entries: Map<string, ZipEntry>;
  data: Partial<FullBackupFile>;
  packed: LibraryStory[];
}

const NOTES = /<aside\b([^>]*?) data-pos="(before|after)"/g;

/** A chapter from the file, made as safe as when it was first saved (the wrapper of an author's notes stays). */
export function cleanChapter(html: string): string {
  return sanitizeHtml(html, { keepAttrs: ['data-pos'], image: (src) => src }).replace(NOTES, '<aside class="fs-notes" data-pos="$2"$1');
}

async function restoreFull(a: Archive, onProgress?: Progress): Promise<Restored> {
  if (!kv.writable) throw new Error('Nothing can be saved right now: the storage upgrade didn’t finish.');
  const need = [...a.entries.values()].reduce((n, e) => n + e.size, 0);
  if (Paths.availableDiskSpace < need + SPARE) throw new Error('There isn’t enough free space on this phone to restore this backup.');
  const restored = new Set<StoryKey>();
  const failed: string[] = [];
  const total = a.packed.reduce((n, s) => n + a.data.texts![s.key].length, 0);
  let done = 0;
  const tell = nowAndThen(onProgress);
  tell(0, total);
  const held: StoryKey[] = [];
  try {
    for (const s of a.packed) {
      const from = done;
      // Until the library has its record: the launch sweep would take the text for a left-over.
      if (!writing.has(s.key)) {
        writing.add(s.key);
        held.push(s.key);
      }
      try {
        const patch = await restoreStory(a, s, () => tell(++done, total));
        if (patch) {
          importBackup({ app: 'ficshelf', version: FULL_BACKUP_VERSION, stories: [s] }, new Map([[s.key, patch]]));
          restored.add(s.key);
        }
      } catch {
        failed.push(s.title);
      }
      done = from + a.data.texts![s.key].length;
      tell(done, total);
      await pause();
    }
    const stories = importBackup(a.data, new Map());
    mergeStats(a.data.stats);
    noteRestored(a, failed.length > 0);
    invalidate('story:');
    return { stories, added: restored.size, failed };
  } finally {
    for (const key of held) writing.delete(key);
  }
}

/** What came out of a backup is in one: no reminder for it. Not when this phone had stories of its own from before that aren't. */
function noteRestored(a: Archive, incomplete: boolean) {
  const at = a.data.exportedAt;
  if (incomplete || typeof at !== 'number' || at > Date.now() || at <= (backupNote.get().at ?? 0)) return;
  const inFile = new Set(a.packed.map((s) => s.key));
  const all = Object.values(libraryStore.get().stories);
  const since = new Set(notBackedUp(all, at));
  if (notBackedUp(all, backupNote.get().at).every((s) => inFile.has(s.key) || since.has(s))) noteBackup(at);
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const inOrder = (nums: Iterable<number>) => [...new Set(nums)].sort((x, y) => x - y);

/** Puts one story's text and files on the phone; what that changes in its record, or undefined when it has it all. */
async function restoreStory(a: Archive, s: LibraryStory, onChapter: () => void): Promise<Partial<LibraryStory> | undefined> {
  const prev = libraryStore.get().stories[s.key];
  const dir = importDirName(s.key);
  const local = sourceOfKey(s.key) === 'local';
  if (local && !s.local) throw new Error('This story’s record is damaged.');
  const have = new Set(prev ? await chapterStore.list(s.key) : []);

  // Which of the file's chapters are wanted, under the numbers this library uses.
  let wanted = a.data.texts![s.key].filter((c) => Number.isInteger(c?.n) && c.n > 0).map((c) => ({ from: c.n, to: c.n, id: typeof c.id === 'string' ? c.id : undefined }));
  // More of a story that was clipped on since: only when it's the same pages up to here.
  const clip = prev?.local?.clip;
  const longer = local && !!prev && !!clip && !!s.local?.clip && s.chapters > prev.chapters && clip.urls.every((u, i) => u === s.local!.clip!.urls[i]);
  if (local && prev) {
    if (prev.local?.contentHash !== s.local!.contentHash) return undefined; // Replaced by another file since.
    if (!longer) wanted = wanted.filter((c) => c.to <= prev.chapters);
  }
  if (!local && prev) {
    // A copy imported here has its own pictures under the same numbers: it stays as it is.
    if (prev.local) return undefined;
    const ids = prev.chapterIds;
    if (ids?.length) wanted = wanted.map((c) => ({ ...c, to: c.id ? ids.indexOf(c.id) + 1 : 0 })).filter((c) => c.to > 0);
  }
  wanted = wanted.filter((c) => !have.has(c.to));
  if (!wanted.length && (prev || !local)) return undefined;

  const read = async (name: string, max: number) => {
    const entry = a.entries.get(name);
    if (!entry) throw new Error(`Missing: ${name}`);
    return readFileEntry(a.source, entry, max, pause);
  };
  // Its files first, for a story that's new here or had no text of a file.
  const bring = !!s.local && !prev?.local;
  const files = new Set<string>();
  try {
    if (bring) {
      const names = new Set([s.local!.original, s.local!.cover, ...Object.values(s.local!.images ?? {})]);
      for (const name of a.data.files?.[s.key] ?? []) {
        if (typeof name !== 'string' || !names.has(name) || files.has(name)) continue;
        putStoryFile(s.key, name, await read(`imports/${dir}/${name}`, MAX_FILE));
        files.add(name);
        await pause();
      }
    }
    let rows: { number: number; html: string; remoteId?: string }[] = [];
    if (!prev) await chapterStore.remove(s.key);
    for (const c of wanted) {
      const html = new TextDecoder().decode(await read(`chapters/${dir}/${c.from}.html`, MAX_CHAPTER));
      rows.push({ number: c.to, html: cleanChapter(html), remoteId: c.id });
      if (!prev && rows.length >= 50) {
        await chapterStore.putMany(s.key, rows);
        rows = [];
      }
      onChapter();
      await pause();
    }
    await chapterStore.putMany(s.key, rows, prev ? { merge: true } : {});
  } catch (e) {
    if (bring) removeImportFiles(s.key);
    if (!prev) await chapterStore.remove(s.key).catch(() => {});
    throw e;
  }

  // Pictures are extras: one that can't be read costs the picture, not the story.
  for (const name of local ? [] : (a.data.pictures?.[s.key] ?? [])) {
    if (typeof name !== 'string') continue;
    const bytes = await read(`pictures/${dir}/${name}`, MAX_FILE).catch(() => undefined);
    if (bytes) putPicture(s.key, name, bytes);
    await pause();
  }

  const downloadedChapters = inOrder([...have, ...wanted.map((c) => c.to)]);
  const patch: Partial<LibraryStory> = { downloaded: true, downloadedChapters };
  if (bring) {
    const { original, cover, images, ...rest } = s.local!;
    patch.local = {
      ...rest,
      dir: importDirPath(s.key),
      ...(original && files.has(original) ? { original } : {}),
      ...(cover && files.has(cover) ? { cover } : {}),
      images: Object.fromEntries(Object.entries(images ?? {}).filter(([, name]) => files.has(name))),
    };
    if (patch.local.cover && (local || s.coverUrl?.startsWith('ficshelf-doc:')) && !prev?.coverUrl) patch.coverUrl = storyFileRef(s.key, patch.local.cover);
  }
  if (longer) {
    patch.chapters = s.chapters;
    patch.knownChapters = s.chapters;
    patch.words = s.words;
    patch.chapterTitles = range(s.chapters).map((n) => prev!.chapterTitles?.[n - 1] ?? s.chapterTitles?.[n - 1] ?? `Chapter ${n}`);
    patch.local = { ...prev!.local!, chapters: s.chapters, clip: { ...clip!, lastUrl: s.local!.clip!.lastUrl, urls: s.local!.clip!.urls } };
  }
  // A download is of the version it was saved from, unless some of it was here already.
  if (!local && !have.size && s.downloadedVersion != null) patch.downloadedVersion = s.downloadedVersion;
  return patch;
}
