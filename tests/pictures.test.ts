// Pictures saved with a download (POL-4): only for a download the user tapped, one by one, from
// ordinary https addresses, really pictures and not too big; then the reader and the EPUB use the
// file, and removing the download removes them.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn(), pickOption: jest.fn() }));

import { toast } from '../src/components/Sheet';
import { downloadStory, removeDownload } from '../src/features/downloads';
import { makeEpub } from '../src/features/exportStory';
import { MAX_PICTURE_BYTES, pictureUrl, savedPictures, savePictures, swapPictures, sweepPictures, webPictures } from '../src/features/pictures';
import { parseImport } from '../src/import';
import { ao3Source } from '../src/sources/ao3/adapter';
import type { StoryInfo } from '../src/sources/types';
import { libraryStore, patchStory, upsertStory } from '../src/state/library';
import { updateSource } from '../src/state/settings';
import { chapterRows } from './helpers/memoryKv';
import { asked, files, reset, web } from './helpers/fakeFs';
import { png } from './helpers/epub';

const KEY = 'ao3:9' as const;
const A = 'https://pics.example.com/a.png?x=1&y=2';
const B = 'http://old.example.net/b.jpg';
const html = `<p>${'word '.repeat(60)}</p><p><img alt="A" src="${A.replace('&', '&amp;')}"><img src="${B}"></p>`;
const info = { key: KEY, source: 'ao3', remoteId: '9', url: 'https://archiveofourown.org/works/9', title: 'Work', summary: '', genres: [], chapters: 2, words: 5, stats: {}, complete: true, version: 5, chapterList: [1, 2].map((n) => ({ number: n, title: `C${n}`, remoteId: `9${n}` })) } as unknown as StoryInfo;
const pictures = () => [...files.keys()].filter((f) => f.startsWith('docs/pictures/'));
const always = () => true;

beforeEach(() => {
  jest.clearAllMocks();
  reset();
  chapterRows.clear();
  updateSource('ao3', { savePictures: undefined });
  libraryStore.set({ stories: {}, bookmarks: [], collections: [], authors: {}, drafts: [], searches: [] });
  web.set(A, png(300));
  web.set('https://old.example.net/b.jpg', new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]));
  jest.spyOn(ao3Source, 'downloadAll' as never).mockImplementation((async (_id: string, onChapter: (c: unknown) => Promise<void>, o: { onInfo: (i: StoryInfo) => Promise<void> }) => {
    await o.onInfo(info);
    await onChapter({ number: 1, title: 'C1', html, remoteId: '91' });
    await onChapter({ number: 2, title: 'C2', html: '<p>plain</p>', remoteId: '92' });
    return info;
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

describe('which pictures', () => {
  it('only named public hosts over https; never AO3’s own or the local network', () => {
    expect(pictureUrl(A)).toBe(A);
    expect(pictureUrl(B)).toBe('https://old.example.net/b.jpg');
    for (const bad of ['http://192.168.1.1/x.png', 'https://localhost/x', 'https://router.local/x', 'https://user@e.com/x', 'https://e.com:8443/x', 'file:///x', 'data:image/png;base64,x', 'https://archiveofourown.org/images/x.png', 'https://e.com/cdn-cgi/x', 'https://[::1]/x']) {
      expect([bad, pictureUrl(bad)]).toEqual([bad, undefined]);
    }
    expect(webPictures(html)).toEqual([A, B]);
  });
});

describe('with a download', () => {
  it('saves them once, shows them offline, and exports them', async () => {
    await downloadStory(info);
    expect(asked).toEqual([A, 'https://old.example.net/b.jpg']);
    expect(pictures().map((p) => p.split('.').pop()).sort()).toEqual(['jpg', 'png']);
    expect(toast).toHaveBeenLastCalledWith('Downloaded “Work”', 'success');
    await downloadStory(info);
    expect(asked).toHaveLength(2);

    const map = (await savedPictures(KEY, html))!;
    const shown = swapPictures(html, (src) => map[src]);
    expect(shown.match(/src="data:image\/(?:png|jpeg);base64,/g)).toHaveLength(2);
    expect(shown).toContain('alt="A"');
    expect(shown).not.toContain('example');

    const book = await parseImport(await makeEpub(KEY, [1, 2]), 'x.epub');
    expect(book.images.map((i) => i.mime).sort()).toEqual(['image/jpeg', 'image/png']);

    await removeDownload(KEY);
    expect(pictures()).toEqual([]);
  });

  it('says how many are missing; those stay links to the web', async () => {
    web.set(A, new TextEncoder().encode('<html>not found</html>'));
    web.set('https://old.example.net/b.jpg', new Uint8Array(MAX_PICTURE_BYTES + 1).fill(0xff));
    await downloadStory(info);
    expect(toast).toHaveBeenLastCalledWith('Downloaded “Work”. 2 pictures couldn’t be saved and still need a connection', 'success');
    expect(pictures()).toEqual([]);
    const map = await savedPictures(KEY, html);
    expect(swapPictures(html, (src) => map?.[src])).toBe(html);
  });

  it('never in the background, and not when switched off', async () => {
    await downloadStory(info, { quiet: true, priority: 'background' });
    updateSource('ao3', { savePictures: false });
    await downloadStory(info);
    expect(asked).toEqual([]);
  });

  it('stops when the download is cancelled', async () => {
    chapterRows.set(`${KEY}#1`, { html });
    let go = true;
    const orig = web.get.bind(web);
    jest.spyOn(web, 'get').mockImplementation((u) => {
      go = false;
      return orig(u);
    });
    expect(await savePictures(KEY, () => go, 0)).toEqual({ saved: 1, failed: 0 });
    expect(asked).toHaveLength(1);
  });

  it('clears out folders of stories no longer downloaded', async () => {
    chapterRows.set(`${KEY}#1`, { html });
    upsertStory(info, { inLibrary: true, downloaded: true });
    await savePictures(KEY, always, 0);
    sweepPictures();
    expect(pictures()).toHaveLength(2);
    patchStory(KEY, { downloaded: false });
    sweepPictures();
    expect(pictures()).toEqual([]);
  });
});
