// Cancelling a download really stops it, wherever it is: while a chapter is on its way
// (FanFiction.net, chapter by chapter) and while the work page is (AO3's whole-story download). What
// arrives afterwards is neither saved nor allowed to bring the job back.

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('../src/components/Sheet', () => ({ toast: jest.fn(), showActions: jest.fn() }));

const mockAsked: number[] = [];
let mockWaiting: { ch: number; answer: () => void }[] = [];
jest.mock('../src/ffn/api', () => ({
  ...jest.requireActual('../src/ffn/api'),
  getStory: (id: number, ch: number) => {
    mockAsked.push(ch);
    return new Promise((resolve) => {
      mockWaiting.push({
        ch,
        answer: () =>
          resolve({
            id,
            title: 'Story',
            author: { id: 3, name: 'Writer' },
            summary: '',
            genres: [],
            chapters: 5,
            words: 100,
            reviews: 0,
            favs: 0,
            follows: 0,
            complete: false,
            meta: '',
            chapterList: [1, 2, 3, 4, 5].map((n) => ({ number: n, title: `Part ${n}` })),
            breadcrumbs: [],
            currentChapter: ch,
            chapterHtml: `<p>Chapter ${ch}</p>`,
          }),
      });
    });
  },
}));

import { cancelDownload, downloadsStore, downloadStory, removeDownload } from '../src/features/downloads';
import { ao3Source } from '../src/sources/ao3/adapter';
import type { StoryInfo } from '../src/sources/types';
import { libraryStore, upsertStory } from '../src/state/library';
import { chapterRows } from './helpers/memoryKv';

const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const answer = async () => {
  const now = mockWaiting;
  mockWaiting = [];
  now.forEach((w) => w.answer());
  await flush();
};
const row = { id: 7, title: 'Story', summary: '', genres: [], chapters: 5, words: 100, reviews: 0, favs: 0, follows: 0, complete: false, meta: '' };

beforeEach(() => {
  mockAsked.length = 0;
  mockWaiting = [];
  chapterRows.clear();
  downloadsStore.set({});
  libraryStore.set((s) => ({ ...s, stories: {} }));
});

it('asks only for the new chapter after an update check, which has just read the story’s page', async () => {
  upsertStory(row as never, { downloaded: true });
  for (const n of [1, 2, 3, 4]) chapterRows.set(`ffn:7#${n}`, { html: `<p>${n}</p>` });
  const run = downloadStory(libraryStore.get().stories['ffn:7']!, { quiet: true, fresh: true });
  await flush();
  await answer();
  await run;
  expect(mockAsked).toEqual([5]);
  expect(libraryStore.get().stories['ffn:7']!.downloadedChapters).toEqual([1, 2, 3, 4, 5]);
});

describe('cancelling a download', () => {
  it('stops a chapter-by-chapter download while a chapter is on its way', async () => {
    const run = downloadStory(row as never);
    await flush();
    await answer(); // chapter 1
    expect(mockAsked).toEqual([1, 2]);
    cancelDownload('ffn:7');
    await answer(); // chapter 2 arrives after the cancel
    await run;
    expect(mockAsked).toEqual([1, 2]);
    expect(downloadsStore.get()).toEqual({});
    // What was saved before the cancel is kept and listed.
    expect([...chapterRows.keys()]).toEqual(['ffn:7#1']);
    expect(libraryStore.get().stories['ffn:7'].downloadedChapters).toEqual([1]);
  });

  it('leaves nothing behind when the download is removed while a chapter is on its way', async () => {
    const run = downloadStory(row as never);
    await flush();
    await answer();
    await removeDownload('ffn:7');
    await answer();
    await run;
    expect(chapterRows.size).toBe(0);
    expect(libraryStore.get().stories['ffn:7']).toMatchObject({ downloaded: false, downloadedChapters: [] });
  });

  it('a download started again after a cancel is its own: the old one can’t end or feed it', async () => {
    const first = downloadStory(row as never);
    await flush();
    await answer();
    cancelDownload('ffn:7');
    const second = downloadStory(row as never);
    await flush();
    await answer(); // the old chapter 2 and the new download's request
    await first;
    expect(downloadsStore.get()['ffn:7']).toBeDefined();
    while (mockWaiting.length) await answer();
    await second;
    expect([...chapterRows.keys()].sort()).toEqual([1, 2, 3, 4, 5].map((n) => `ffn:7#${n}`));
    expect(downloadsStore.get()).toEqual({});
  });

  it('stops a whole-story download while the work page is on its way', async () => {
    let arrive!: () => void;
    const page = new Promise<void>((r) => (arrive = r));
    const info = { key: 'ao3:9', source: 'ao3', remoteId: '9', url: 'https://archiveofourown.org/works/9', title: 'Work', summary: '', genres: [], chapters: 1, words: 5, stats: {}, complete: true, version: 5, chapterList: [{ number: 1, title: 'One', remoteId: '90' }] } as unknown as StoryInfo;
    const spy = jest.spyOn(ao3Source, 'downloadAll' as never).mockImplementation((async (_id: string, onChapter: (c: unknown) => Promise<void>, o: { onInfo: (i: StoryInfo) => Promise<void> }) => {
      await page;
      await o.onInfo(info);
      await onChapter({ number: 1, title: 'One', html: '<p>text</p>', remoteId: '90' });
      return info;
    }) as never);
    upsertStory(info, { lastReadAt: 1 });
    const run = downloadStory(info);
    await flush();
    cancelDownload('ao3:9');
    arrive();
    await run;
    expect(chapterRows.size).toBe(0);
    expect(downloadsStore.get()).toEqual({});
    expect(libraryStore.get().stories['ao3:9'].downloaded).toBeFalsy();
    expect(libraryStore.get().stories['ao3:9'].inLibrary).toBe(false);
    spy.mockRestore();
  });
});
