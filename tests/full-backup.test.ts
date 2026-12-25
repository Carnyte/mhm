// The full backup (src/features/fullBackup.ts): everything comes back on an empty phone byte for byte;
// over a library in use nothing is overwritten; a file from outside can't write where it likes, bring
// script or pass off a damaged part; what can't be read is named. All stories are made up.

import { files, putFile, reset as resetFs } from './helpers/fakeFs';
import { chapterRows, mem } from './helpers/memoryKv';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { chapterStore } from '../src/db/kv';
import { cleanChapter, makeFullBackup, openBackup, storiesWithText } from '../src/features/fullBackup';
import { sweepImports, writing } from '../src/features/importFiles';
import { listZip, readEntry } from '../src/import/zip';
import { ZipWriter } from '../src/import/zipWrite';
import { sniffFile } from '../src/import/sniff';
import type { StoryKey } from '../src/sources/keys';
import { backupNote, notBackedUp } from '../src/state/lastBackup';
import { statsStore } from '../src/state/stats';
import { exportBackup, importBackup, libraryStore, type LibraryStory } from '../src/state/library';

const EMPTY = { stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] };
const BACKUP = 'cache/DocumentPicker/library.ficshelf';
const at = (path: string) => `file:///${path}`;
const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
const lorem = (tag: string) => `<p>${tag} lorem ipsum dolor sit amet, “consectetur” – adipiscing élit 語.</p>`;

function wipePhone() {
  resetFs();
  mem.clear();
  chapterRows.clear();
  libraryStore.set(EMPTY);
  statsStore.set({});
  backupNote.set({});
}

function story(key: string, extra: Partial<LibraryStory> = {}): LibraryStory {
  const [source, remoteId] = key.split(':');
  return { key, source, remoteId, title: `Story ${remoteId}`, summary: '', genres: [], chapters: 2, words: 20, stats: {}, complete: true, inLibrary: true, addedAt: 1, ...(source === 'ffn' ? { id: Number(remoteId) } : {}), ...extra } as LibraryStory;
}
const put = (s: LibraryStory, chapters: (string | [string, string])[] = []) => {
  libraryStore.set((st) => ({ ...st, stories: { ...st.stories, [s.key]: s } }));
  chapters.forEach((c, i) => chapterRows.set(`${s.key}#${i + 1}`, typeof c === 'string' ? { html: c } : { html: c[0], remoteId: c[1] }));
};
const fileInfo = (key: string, extra = {}) => ({ kind: 'epub' as const, fileName: 'a.epub', importedAt: 5, size: 9, contentHash: `md5:${key}`, dir: `imports/${key.replace(':', '_')}`, images: {}, ...extra });
const clipOf = (key: string, n: number) => {
  const urls = Array.from({ length: n }, (_, i) => `https://reads.example.com/${i + 1}`);
  return { ...fileInfo(key), kind: 'html' as const, generator: 'clip' as const, clip: { site: 'reads.example.com', lastUrl: urls[n - 1], urls } };
};

/** A phone with one of everything. */
function fillPhone() {
  put(story('local:book', { downloaded: true, downloadedChapters: [1, 2], coverUrl: 'ficshelf-doc:imports/local_book/cover.jpg', lastReadAt: 9, lastChapter: 2, lastProgress: 0.5, local: fileInfo('local:book', { original: 'original.epub', cover: 'cover.jpg', images: { 0: 'img/0.png' } }) }), [`${lorem('B1')}<p><img src="ficshelf-img:0" alt="x"></p>`, lorem('B2')]);
  putFile('docs/imports/local_book/original.epub', bytes('PK original'));
  putFile('docs/imports/local_book/cover.jpg', new Uint8Array([255, 216, 0, 1, 2]));
  putFile('docs/imports/local_book/img/0.png', new Uint8Array([137, 80, 78, 71]));
  put(story('local:clip', { downloaded: true, downloadedChapters: [1, 2], chapterTitles: ['One', 'Two'], local: clipOf('local:clip', 2) }), [lorem('C1'), lorem('C2')]);
  put(story('ao3:77', { downloaded: true, downloadedChapters: [1, 2], local: fileInfo('ao3:77', { cover: 'cover.jpg' }) }), [lorem('L1'), lorem('L2')]);
  putFile('docs/imports/ao3_77/cover.jpg', new Uint8Array([255, 216, 7]));
  put(story('ffn:5', { downloaded: true, downloadedChapters: [1, 2], gone: true }), [lorem('G1'), lorem('G2')]);
  put(story('ao3:9', { downloaded: true, downloadedChapters: [1, 2], chapterIds: ['a', 'b'], downloadedVersion: 3 }), [
    [`<aside class="fs-notes" data-pos="before"><p>A note.</p></aside>${lorem('D1')}`, 'a'],
    [lorem('D2'), 'b'],
  ]);
  putFile('docs/pictures/ao3_9/0123456789abcdef.png', new Uint8Array([137, 1]));
  put(story('ao3:10'));
  libraryStore.set((st) => ({
    ...st,
    bookmarks: [
      { id: 'b1', storyKey: 'local:clip', storyTitle: 'x', chapter: 2, progress: 0.4, excerpt: 'C2 lorem', createdAt: 1 },
      { id: 'b2', storyKey: 'ao3:10', storyTitle: 'y', chapter: 1, progress: 0, createdAt: 2 },
    ],
    collections: [{ id: 'c1', name: 'Mixed', storyKeys: ['local:book', 'ao3:9', 'local:clip'] as StoryKey[], createdAt: 1 }],
  }));
}

/** Makes a backup and hands it to an empty phone. */
async function toNewPhone(o = {}) {
  const made = await makeFullBackup(o);
  const file = files.get(made.uri.replace('file:///', ''))!;
  wipePhone();
  putFile(BACKUP, file);
  return { made, file };
}
const texts = () => Object.fromEntries([...chapterRows].map(([k, v]) => [k, v.html]).sort());
const filesUnder = (dir: string) => Object.fromEntries([...files].filter(([k]) => k.startsWith(dir)).map(([k, v]) => [k, [...v]]).sort());

beforeEach(wipePhone);

describe('a full backup', () => {
  it('brings the whole library back on an empty phone', async () => {
    fillPhone();
    const day = { read: 60_000, listen: 0, words: 200, heard: 0, chapters: 1, stories: { 'local:book': 60_000 } };
    statsStore.set({ '2026-12-01': day });
    const before = { st: libraryStore.get(), texts: texts(), imports: filesUnder('docs/imports'), pictures: filesUnder('docs/pictures') };
    const { made, file } = await toNewPhone({ downloads: true });
    expect(made).toMatchObject({ stories: 6, withText: 5, chapters: 10, left: [] });
    expect(made.name).toMatch(/^ficshelf-backup-\d{4}-\d\d-\d\d\.ficshelf$/);

    const b = await openBackup(at(BACKUP));
    expect(b).toMatchObject({ full: true, stories: 6, withText: 5, isNew: 5, chapters: 10, bookmarks: 2, collections: 1 });
    // Looking changes nothing.
    expect(libraryStore.get().stories).toEqual({});
    const seen: number[] = [];
    expect(await b.restore((done) => seen.push(done))).toEqual({ stories: 6, added: 5, failed: [] });
    expect(seen[seen.length - 1]).toBe(10);
    expect([...seen].sort((x, y) => x - y)).toEqual(seen);

    expect(texts()).toEqual(before.texts);
    expect(chapterRows.get('ao3:9#2')?.remoteId).toBe('b');
    expect(filesUnder('docs/imports')).toEqual(before.imports);
    expect(filesUnder('docs/pictures')).toEqual(before.pictures);
    const st = libraryStore.get();
    for (const key of Object.keys(before.st.stories) as StoryKey[]) {
      const { downloaded, downloadedChapters, ...rest } = before.st.stories[key];
      expect(st.stories[key]).toEqual({ ...rest, downloaded: !!downloaded, downloadedChapters: downloadedChapters ?? [] });
    }
    expect(st.bookmarks).toEqual(before.st.bookmarks);
    expect(statsStore.get()).toEqual({ '2026-12-01': day });
    // What was just restored needs no reminder to back it up.
    expect(notBackedUp(Object.values(st.stories), backupNote.get().at)).toEqual([]);
    expect(st.collections).toMatchObject(before.st.collections);
    expect(mem.get('story:local:clip')).toEqual(st.stories['local:clip']);
    expect(writing.size).toBe(0);

    // An ordinary zip: its text can be got at without the app.
    const entry = listZip(file).find((e) => e.name === 'chapters/local_clip/2.html')!;
    expect(new TextDecoder().decode(readEntry(file, entry))).toBe(lorem('C2'));
    // The importer says what it is.
    expect(sniffFile(file, 'library.zip')).toMatchObject({ kind: 'unsupported', message: expect.stringContaining('Restore from backup') });
  });

  it('leaves out downloads a site still has, unless asked, and never one it deleted', async () => {
    fillPhone();
    expect(storiesWithText(false).map((s) => s.key).sort()).toEqual(['ao3:77', 'ffn:5', 'local:book', 'local:clip']);
    await toNewPhone();
    await (await openBackup(at(BACKUP))).restore();
    const st = libraryStore.get().stories;
    expect(st['ao3:9']).toMatchObject({ downloaded: false, downloadedChapters: [] });
    expect(st['ffn:5']).toMatchObject({ downloaded: true, gone: true });
    expect(await chapterStore.list('ao3:9')).toEqual([]);
  });

  it('has a story as it was when the backup began, though another chapter is clipped meanwhile', async () => {
    fillPhone();
    const real = chapterStore.list;
    const spy = jest.spyOn(chapterStore, 'list').mockImplementation(async (k) => {
      chapterRows.set('local:clip#3', { html: lorem('C3') });
      return real(k);
    });
    await toNewPhone();
    spy.mockRestore();
    await (await openBackup(at(BACKUP))).restore();
    expect(libraryStore.get().stories['local:clip']).toMatchObject({ chapters: 2, downloadedChapters: [1, 2] });
    expect(await chapterStore.list('local:clip')).toEqual([1, 2]);
  });

  it('names what it couldn’t read, and Cancel leaves no file', async () => {
    fillPhone();
    const real = chapterStore.getRow;
    const spy = jest.spyOn(chapterStore, 'getRow').mockImplementation(async (k, n) => (k === 'local:clip' && n === 2 ? undefined : real(k, n)));
    expect((await makeFullBackup()).left).toEqual(['“Story clip”, chapter 2']);
    const ctrl = new AbortController();
    let read = 0;
    spy.mockImplementation(async (k, n) => (++read === 3 && ctrl.abort(), real(k, n)));
    await expect(makeFullBackup({ signal: ctrl.signal })).rejects.toThrow('Cancelled');
    spy.mockRestore();
    expect([...files.keys()].filter((f) => f.startsWith('cache/exports'))).toEqual([]);
  });
});

describe('restoring over a library in use', () => {
  it('cut short (iOS closed the app): the stories that were done stay, and restoring again brings the rest', async () => {
    fillPhone();
    const before = { texts: texts(), stories: Object.keys(libraryStore.get().stories).sort() };
    await toNewPhone({ downloads: true });
    const real = chapterStore.putMany;
    let calls = 0;
    // The third story's text never gets there, and nothing runs after it.
    const stuck = new Promise<void>(() => {});
    chapterStore.putMany = async (...a: Parameters<typeof real>) => (++calls > 2 ? stuck : real(...a));
    const b = await openBackup(at(BACKUP));
    void b.restore();
    for (let i = 0; i < 200 && calls < 3; i++) await new Promise((r) => setTimeout(r, 5));
    expect(calls).toBe(3);
    chapterStore.putMany = real;
    // The next launch.
    writing.clear();
    await sweepImports();
    expect(Object.keys(libraryStore.get().stories)).toHaveLength(2);
    expect(chapterRows.size).toBe(4);
    expect((await (await openBackup(at(BACKUP))).restore()).failed).toEqual([]);
    expect(texts()).toEqual(before.texts);
    expect(Object.keys(libraryStore.get().stories).sort()).toEqual(before.stories);
    expect(libraryStore.get().bookmarks).toHaveLength(2);
  });

  it('keeps the text that’s here, and restoring twice changes nothing', async () => {
    fillPhone();
    const made = await makeFullBackup({ downloads: true });
    putFile(BACKUP, files.get(made.uri.replace('file:///', ''))!);
    chapterRows.set('local:clip#1', { html: '<p>Edited here.</p>' });
    const before = { st: libraryStore.get(), texts: texts(), files: filesUnder('docs/') };
    const b = await openBackup(at(BACKUP));
    expect(b.isNew).toBe(0);
    expect(await b.restore()).toMatchObject({ added: 0, failed: [] });
    expect(texts()).toEqual(before.texts);
    expect(filesUnder('docs/')).toEqual(before.files);
    for (const [key, s] of Object.entries(before.st.stories)) expect(libraryStore.get().stories[key as StoryKey]).toMatchObject(s);
    expect(libraryStore.get().bookmarks).toHaveLength(2);
  });

  it('adds the chapters a clipped story had more of, and missing text', async () => {
    fillPhone();
    await toNewPhone();
    put(story('local:clip', { chapters: 1, words: 10, downloaded: true, downloadedChapters: [1], chapterTitles: ['Mine'], knownChapters: 1, local: clipOf('local:clip', 1) }), ['<p>Mine.</p>']);
    // This one's record is here, its text isn't.
    put(story('local:book', { downloaded: true, downloadedChapters: [1, 2], local: fileInfo('local:book') }), []);
    expect(await (await openBackup(at(BACKUP))).restore()).toMatchObject({ failed: [] });
    expect(texts()).toMatchObject({ 'local:clip#1': '<p>Mine.</p>', 'local:clip#2': lorem('C2'), 'local:book#2': lorem('B2') });
    expect(libraryStore.get().stories['local:clip']).toMatchObject({ chapters: 2, chapterTitles: ['Mine', 'Two'], downloadedChapters: [1, 2], words: 20, local: { clip: { lastUrl: 'https://reads.example.com/2' } } });
  });

  it('doesn’t call a story backed up that the restored file hasn’t got', async () => {
    fillPhone();
    await toNewPhone();
    put(story('local:mine', { downloaded: true, downloadedChapters: [1], chapters: 1, local: fileInfo('local:mine') }), [lorem('M1')]);
    await (await openBackup(at(BACKUP))).restore();
    expect(notBackedUp(Object.values(libraryStore.get().stories), backupNote.get().at).map((s) => s.key)).toContain('local:mine');
  });

  it('leaves a story alone that another file has replaced, or that was clipped from other pages', async () => {
    fillPhone();
    await toNewPhone();
    put(story('local:book', { chapters: 1, downloaded: true, downloadedChapters: [1], local: { ...fileInfo('local:book'), contentHash: 'md5:other' } }), ['<p>New edition.</p>']);
    const other = clipOf('local:clip', 1);
    put(story('local:clip', { chapters: 1, downloaded: true, downloadedChapters: [1], local: { ...other, clip: { ...other.clip, urls: ['https://reads.example.com/other'] } } }), ['<p>Other.</p>']);
    await (await openBackup(at(BACKUP))).restore();
    expect(texts()).toMatchObject({ 'local:book#1': '<p>New edition.</p>', 'local:clip#1': '<p>Other.</p>' });
    expect(await chapterStore.list('local:book')).toEqual([1]);
    expect(await chapterStore.list('local:clip')).toEqual([1]);
    expect(libraryStore.get().stories['local:clip'].chapters).toBe(1);
  });

  it('puts a download under the numbers the site uses now', async () => {
    fillPhone();
    await toNewPhone({ downloads: true });
    put(story('ao3:9', { chapters: 3, chapterIds: ['new', 'a', 'c'] }));
    await (await openBackup(at(BACKUP))).restore();
    expect(await chapterStore.list('ao3:9')).toEqual([2]);
    expect(chapterRows.get('ao3:9#2')?.html).toContain('D1');
    expect(libraryStore.get().stories['ao3:9'].downloadedChapters).toEqual([2]);
  });
});

describe('a file from outside', () => {
  /** A backup built by hand. */
  const build = (list: object, parts: Record<string, string> = {}) => {
    const zip = new ZipWriter();
    zip.add('backup.json', JSON.stringify({ app: 'ficshelf', version: 3, exportedAt: 1, stories: [], bookmarks: [], collections: [], authors: [], drafts: [], texts: {}, files: {}, pictures: {}, ...list }));
    for (const [name, data] of Object.entries(parts)) zip.add(name, data);
    return zip.finish();
  };
  const open = async (data: Uint8Array | string) => {
    putFile(BACKUP, typeof data === 'string' ? bytes(data) : data);
    return openBackup(at(BACKUP));
  };

  it('can’t name files or folders of its own', async () => {
    const bad = story('local:bad', { local: { ...fileInfo('local:bad'), dir: 'imports/local_other', original: 'original.epub', images: { 0: '../../../SQLite/ficshelf.db' } } as never });
    const pic = story('ao3:3', { downloaded: true });
    const b = await open(
      build(
        { stories: [bad, pic], texts: { 'local:bad': [{ n: 1 }], 'ao3:3': [{ n: 1 }] }, files: { 'local:bad': ['../../SQLite/ficshelf.db', '../../../SQLite/ficshelf.db', 'evil.txt', 'original.epub'] }, pictures: { 'ao3:3': ['../../x.png', 'x.png'] } },
        { 'chapters/local_bad/1.html': '<p>t</p>', 'chapters/ao3_3/1.html': '<p>t</p>', 'imports/local_bad/../../SQLite/ficshelf.db': 'X', 'imports/local_bad/../../../SQLite/ficshelf.db': 'X', 'imports/local_bad/evil.txt': 'X', 'imports/local_bad/original.epub': 'ok', 'pictures/ao3_3/../../x.png': 'X', 'pictures/ao3_3/x.png': 'X' },
      ),
    );
    expect(await b.restore()).toMatchObject({ added: 2, failed: [] });
    expect([...files.keys()].filter((f) => f.startsWith('docs/'))).toEqual(['docs/imports/local_bad/original.epub']);
    expect(libraryStore.get().stories['local:bad'].local).toMatchObject({ dir: 'imports/local_bad', images: {} });
  });

  it('can’t bring script; notes and pictures of the text stay', async () => {
    expect(cleanChapter('<p onclick="x()">Hi<script>evil()</script> <a href="javascript:evil()">there</a></p><iframe src="https://e.example"></iframe>')).toBe('<p>Hi <a>there</a></p>');
    for (const kept of [`<aside class="fs-notes" data-pos="after"><p>Note</p></aside>`, '<p><img src="ficshelf-img:3" alt="x"></p>', '<p style="text-align: center"><em>a</em><br>b &amp; c</p>', '<p class="indent">x</p>']) expect(cleanChapter(kept)).toBe(kept);
    // A record the app wouldn't have written isn't taken as it is either.
    const b = await open(build({ stories: [story('local:s', { local: fileInfo('local:s') })], texts: { 'local:s': [{ n: 1 }] } }, { 'chapters/local_s/1.html': '<p>ok</p><script>evil()</script>' }));
    await b.restore();
    expect(chapterRows.get('local:s#1')?.html).toBe('<p>ok</p>');
  });

  it('a story with a damaged or missing part is left out and named; the others come back', async () => {
    fillPhone();
    const { file } = await toNewPhone();
    // One byte of a stored picture changed: the checksum gives it away.
    const e = listZip(file).find((x) => x.name === 'imports/local_book/img/0.png')!;
    const broken = new Uint8Array(file);
    broken[e.offset + 30 + e.name.length] ^= 0xff;
    const b = await open(broken);
    expect(await b.restore()).toMatchObject({ failed: ['Story book'], added: 3 });
    expect(Object.keys(libraryStore.get().stories)).not.toContain('local:book');
    expect(libraryStore.get().collections[0].storyKeys).not.toContain('local:book');
    // Nothing half-restored stays behind.
    expect(await chapterStore.list('local:book')).toEqual([]);
    expect([...files.keys()].some((f) => f.includes('local_book'))).toBe(false);

    const missing = await open(build({ stories: [story('local:m', { local: fileInfo('local:m') })], texts: { 'local:m': [{ n: 1 }, { n: 2 }] } }, { 'chapters/local_m/1.html': '<p>t</p>' }));
    expect(await missing.restore()).toMatchObject({ failed: ['Story m'] });
    expect(await chapterStore.list('local:m')).toEqual([]);
  });

  it('is refused with a reason when it’s no backup, cut short, or newer', async () => {
    fillPhone();
    const { file } = await toNewPhone();
    await expect(open(file.slice(0, file.length - 40))).rejects.toThrow(/damaged/);
    await expect(open('just text')).rejects.toThrow('not a FicShelf backup');
    await expect(open('null')).rejects.toThrow('not a FicShelf backup');
    await expect(open('')).rejects.toThrow('not a FicShelf backup');
    const zip = new ZipWriter();
    zip.add('word/document.xml', '<x/>');
    await expect(open(zip.finish())).rejects.toThrow('not a FicShelf backup');
    await expect(open(build({ version: 4 }))).rejects.toThrow(/newer version/);
    expect(libraryStore.get().stories).toEqual({});
  });

  it('lists-only backups of before still restore; a full one’s list alone doesn’t', async () => {
    put(story('ao3:10', { lastReadAt: 5 }));
    const lists = JSON.stringify(exportBackup());
    wipePhone();
    const b = await open(lists);
    expect(b).toMatchObject({ full: false, stories: 1, withText: 0 });
    expect(await b.restore()).toEqual({ stories: 1, added: 0, failed: [] });
    expect(libraryStore.get().stories['ao3:10']).toMatchObject({ lastReadAt: 5 });
    expect(() => importBackup({ app: 'ficshelf', version: 3, stories: [] })).toThrow(/whole .ficshelf file/);
  });
});
