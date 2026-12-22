// EPUB export (IMPX-1): what the app has of a story as a book. The importer reads it back the same
// (titles, words, pictures), old HTML becomes XHTML a strict reader takes, and nothing goes missing
// without a word. EPUBCheck itself runs outside jest (docs/import.md §9).

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn(async () => {}) }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));

import * as Sharing from 'expo-sharing';
import { strFromU8, unzipSync } from 'fflate';
import { XMLValidator } from './helpers/xml';
import { showActions } from '../src/components/Sheet';
import { canExport, exportName, exportStory, makeEpub, ranges } from '../src/features/exportStory';
import { parseImport } from '../src/import';
import { chapterBody, writeEpub, type EpubStory } from '../src/import/exportEpub';
import { crc32 } from '../src/import/zipWrite';
import { libraryStore, type LibraryStory } from '../src/state/library';
import { chapterRows } from './helpers/memoryKv';
import { files, putFile, reset as resetFs } from './helpers/fakeFs';
import { png } from './helpers/epub';

const story: EpubStory = {
  id: 'local:abc',
  title: 'Salt & <Road>',
  authors: ['M. Okafor', 'Inés "V"'],
  summary: 'First line\nsecond line.\n\nNext & last.',
  language: 'en',
  sourceUrl: 'https://reads.example.com/a b?x=1&y=2',
  siteName: 'reads.example.com',
  tags: ['Slow burn', 'A&B'],
  modified: Date.UTC(2026, 0, 2, 3, 4, 5),
};
const words = (w: string, n: number) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const text = (zip: Record<string, Uint8Array>, name: string) => strFromU8(zip[`OEBPS/${name}`]);

describe('writeEpub', () => {
  it('reads back the same: titles, words, picture, cover and details', async () => {
    const chapters = [
      { title: 'One', html: `<p>${words('a', 120)}</p><p><img src="ficshelf-img:4" alt="A map"></p>` },
      { title: 'Two: "The <Sea>"', html: `<p>${words('b', 150)}</p>` },
      { title: 'Three', html: `<h2>Three</h2><p>${words('c', 130)}</p>` },
    ];
    const bytes = await writeEpub({ ...story, cover: { bytes: png(80), mime: 'image/png' } }, 3, async (i) => chapters[i], {
      picture: async (n) => (n === 4 ? { bytes: png(200), mime: 'image/png' } : undefined),
    });
    const book = await parseImport(bytes, 'salt.epub');
    expect(book).toMatchObject({ kind: 'epub', title: story.title, authors: story.authors, language: 'English' });
    expect(book.chapters.map((c) => c.title)).toEqual(['One', 'Two: "The <Sea>"', 'Three']);
    expect(book.chapters.map((c) => c.words)).toEqual([120, 150, expect.any(Number)]);
    expect(book.chapters[2].html).toContain('c129');
    expect(book.chapters[0].html).toContain('alt="A map"');
    expect(book.images.map((i) => i.bytes.length).sort()).toEqual([200, 80]);
    expect(book.cover).toBeDefined();
    expect(book.warnings).toEqual([]);
  });

  it('is laid out as EPUB asks: the type first and uncompressed, every file listed, well-formed', async () => {
    const bytes = await writeEpub(story, 1, async () => ({ title: 'Only', html: '<p>x &amp; y<br>z</p>' }));
    expect(strFromU8(bytes.subarray(30, 58))).toBe('mimetypeapplication/epub+zip');
    const zip = unzipSync(bytes);
    const opf = text(zip, 'content.opf');
    const listed = [...opf.matchAll(/<item id="[^"]+" href="([^"]+)"/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(Object.keys(zip).filter((n) => n.startsWith('OEBPS/') && n !== 'OEBPS/content.opf').map((n) => n.slice(6)).sort());
    expect(opf).toContain('<meta property="dcterms:modified">2026-01-02T03:04:05Z</meta>');
    expect(opf).toContain('<dc:source>https://reads.example.com/a%20b?x=1&amp;y=2</dc:source>');
    for (const [name, data] of Object.entries(zip)) if (/\.(?:xhtml|opf|xml)$/.test(name)) expect([name, XMLValidator(strFromU8(data))]).toEqual([name, null]);
    // The same story gives the same file: a reader app replaces its copy.
    expect(await writeEpub(story, 1, async () => ({ title: 'Only', html: '<p>x &amp; y<br>z</p>' }))).toEqual(bytes);
  });

  it('writes sums other zip tools agree with', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('chapter HTML as XHTML', () => {
  const body = (html: string, has: Record<number, string> = {}) => chapterBody(html, (n) => has[n]).body;

  it('turns old tags and attributes into today’s', () => {
    expect(body('<center>* * *</center><p align="right"><font color="#a00" size="5">red</font> <strike>no</strike> <tt>x</tt></p><hr width="50%" noshade>')).toBe(
      '<div style="text-align: center">* * *</div><p style="text-align: right"><span style="color: #a00">red</span> <s>no</s> <code>x</code></p><hr/>',
    );
  });

  it('keeps a list number only where numbers are', () => {
    expect(body('<ul><li value="3">a</li></ul><ol><li value="3">b</li></ol>')).toBe('<ul><li>a</li></ul><ol><li value="3">b</li></ol>');
  });

  it('keeps emphasis around whole paragraphs', () => {
    expect(body('<i><p>a</p><p>b</p></i> <b>c</b>')).toBe('<div style="font-style: italic"><p>a</p><p>b</p></div> <b>c</b>');
  });

  it('keeps links that lead somewhere, and unique ids', () => {
    expect(body('<p id="n1">a<a href="#n1">up</a><a href="#gone">lost</a><a href="/works/1">rel</a><a href="https://e.com/a b">out</a></p><p id="n1">b</p>')).toBe(
      '<p id="n1">a<a href="#n1">up</a><a>lost</a><a>rel</a><a href="https://e.com/a%20b">out</a></p><p>b</p>',
    );
  });

  it('never drops a picture without a word', () => {
    expect(body('<img src="ficshelf-img:1" alt="Map"><img src="ficshelf-img:2" alt="Lost"><img src="https://pics.example.com/x.png">', { 1: 'img/1.png' })).toBe(
      '<img src="img/1.png" alt="Map"/>[Picture: Lost]<a href="https://pics.example.com/x.png">[Picture]</a>',
    );
  });

  it('leaves out what XML can’t hold, and keeps emoji', () => {
    expect(body('<p>a\u0001b\ud83dc 😀</p>')).toBe('<p>abc 😀</p>');
  });
});

describe('exporting a library story', () => {
  const lib = (extra: Partial<LibraryStory>) =>
    ({ key: 'local:abc', source: 'local', remoteId: 'abc', title: 'Salt: a/Road?', summary: 's', genres: [], chapters: 3, words: 30, stats: {}, complete: false, inLibrary: true, addedAt: 1, chapterTitles: ['A', 'B', 'C'], ...extra }) as LibraryStory;
  const put = (s: LibraryStory, nums: number[]) => {
    libraryStore.set((st) => ({ ...st, stories: { [s.key]: s } }));
    for (const n of nums) chapterRows.set(`${s.key}#${n}`, { html: `<p>${words(`c${n}x`, 60)}</p>${n === 1 ? '<img src="ficshelf-img:0">' : ''}` });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resetFs();
    chapterRows.clear();
  });

  it('shares an imported story with its pictures', async () => {
    putFile('docs/imports/local_abc/img/0.png', png(90));
    put(lib({ local: { kind: 'epub', fileName: 'a.epub', importedAt: 1, size: 1, contentHash: 'x', dir: 'imports/local_abc', images: { 0: 'img/0.png' } } }), [1, 2, 3]);
    await exportStory('local:abc');
    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/exports/Salt a Road.epub', expect.objectContaining({ UTI: 'org.idpf.epub-container' }));
    const book = await parseImport(files.get('cache/exports/Salt a Road.epub')!, 'x.epub');
    expect(book.chapters.map((c) => c.title)).toEqual(['A', 'B', 'C']);
    expect(book.images).toHaveLength(1);
  });

  it('says when chapters are missing instead of leaving them out', async () => {
    const s = lib({ key: 'ao3:9', source: 'ao3', remoteId: '9', downloaded: true });
    put(s, [1, 3]);
    await exportStory('ao3:9');
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    const [actions, title] = (showActions as jest.Mock).mock.calls[0];
    expect(title).toBe('Some chapters aren’t downloaded');
    expect(actions.map((a: { label: string }) => a.label)).toEqual(['Download the rest first', 'Export 2 of 3 chapters']);
    const page = text(unzipSync(await makeEpub('ao3:9', [1, 3])), 'title.xhtml');
    expect(page).toContain('Chapters 1, 3 of 3');
    expect(page).toContain('Original source: <a href="https://archiveofourown.org/works/9">AO3</a>');
  });

  it('offers it only for text on the device, under a name any system takes', () => {
    expect([canExport(undefined), canExport(lib({ key: 'ffn:1', source: 'ffn' })), canExport(lib({ key: 'ffn:1', source: 'ffn', downloaded: true })), canExport(lib({}))]).toEqual([false, false, true, true]);
    expect(exportName(' ...?? ')).toBe('Story.epub');
    expect(exportName('x'.repeat(200))).toHaveLength(85);
    expect(ranges([1, 2, 3, 5, 7, 8])).toBe('1–3, 5, 7–8');
  });
});
