// A clipped story looking over its own chapters: the pure check (src/features/clipCheck.ts), then with the real story
// storage and job engine: told at the end of a job, gone once the user says it's fine, forgotten with the story.

import { chapterRows, mem } from './helpers/memoryKv';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn() }));

import { chapterPrint, checkChapters, doubtReport, doubtSummary } from '../src/features/clipCheck';
import { clipEngine, clipJobsStore } from '../src/features/clipJobs';
import { appendClip, clipDoubts, clipOddity, clippedSoFar, commitClip, doubtsAreFine, extendClip, findClippedPage, undoLastClip, type ClippedStory } from '../src/features/clips';
import { deleteImportedStory } from '../src/features/imports';
import type { ImportedBook } from '../src/import/types';
import { libraryStore } from '../src/state/library';

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor';
const paras = (tag: string, count = 40) => Array.from({ length: count }, (_, i) => `<p>${tag} line ${i} ${LOREM}.</p>`).join('');
type Chapter = [title: string, html: string];
const chapter = (n: number, html = paras(`c${n}`)): Chapter => [`Chapter ${n}: Name ${n}`, html];
const story = (...ns: number[]) => ns.map((n) => chapter(n));
const doubts = (cs: Chapter[]) => checkChapters(cs.map(([t, h]) => chapterPrint(t, h)));
const kinds = (cs: Chapter[]) => doubts(cs).map((d) => `${d.kind}@${d.chapter}`);

describe('the check', () => {
  it('has no doubts about a story that is whole, however it is numbered', () => {
    expect(kinds(story(3, 4, 5, 6, 7))).toEqual([]);
    // A new part counts from 1 again; halves, chapters in two pieces and ones without a number are the writer's.
    const rest = ['1. One', '2. Two', 'Interlude', '3. Three', 'Chapter 4 (1)', 'Chapter 4 (2)', 'Chapter 4.5', 'Chapter 1: Part Two', 'Chapter 2: On', 'Interlude'];
    expect(kinds(rest.map((t, i) => [t, paras(`r${i}`)]))).toEqual([]);
    // A chapter without a number may be the one that seems missing.
    expect(kinds([chapter(1), ['The Long Night', paras('x')], chapter(3)])).toEqual([]);
  });

  it('notices skipped numbers, wrong order and names used twice', () => {
    expect(doubts(story(5, 6, 8)).map((d) => d.text)).toEqual(['Chapter 7 may be missing: 8 comes right after 6.']);
    expect(doubts(story(5, 9))[0].text).toContain('Chapter 6 to 8 may be missing');
    expect(kinds(story(5, 6, 4))).toEqual(['order@3']);
    expect(kinds([chapter(1), chapter(2), ['Chapter 2: Name 2', paras('other')]])).toEqual(['name@3']);
    // Every chapter under the story's own name is one doubt, not one each.
    expect(kinds([1, 2, 3, 4, 5].map((i): Chapter => ['Glass Orchard', paras(`g${i}`)]))).toEqual(['name@5']);
  });

  it('notices text of an earlier chapter, not a short recap', () => {
    expect(kinds([chapter(1), chapter(2), chapter(3, paras('c2'))])).toEqual(['repeat@3']);
    expect(kinds([chapter(1), chapter(2, paras('c1') + paras('c2'))])).toEqual(['repeat@2']);
    expect(kinds([chapter(1), chapter(2, paras('c1', 3) + paras('c2'))])).toEqual([]);
  });

  it('notices chapters that are empty, far too short or cut off, not notes', () => {
    const all = story(1, 2, 3, 4, 5);
    all[1][1] = '';
    all[2][1] = paras('c3', 3);
    all[3][1] = paras('c4') + `<p>And then she turned to the ${LOREM}</p>`;
    expect(kinds(all)).toEqual(['empty@2', 'short@3', 'cut@4']);
    all[1] = chapter(2);
    all[2][0] = 'Chapter 3: Author’s note';
    all[3][1] = paras('c4') + '<p>To be continued</p>';
    expect(kinds(all)).toEqual([]);
    // A writer who never ends with a full stop.
    expect(kinds([1, 2, 3, 4, 5].map((n) => chapter(n, paras(`c${n}`) + `<p>${n} and so it ${LOREM}</p>`)))).toEqual([]);
  });

  it('notices the same last line on most chapters, once', () => {
    const all = [1, 2, 3, 4, 5].map((n) => chapter(n, paras(`c${n}`) + '<div>NEXT CHAPTER</div>'));
    expect(kinds(all)).toEqual(['lines@1']);
  });

  it('sums up and reports without the story’s words or names', () => {
    const prints = story(5, 6, 8).map(([t, h]) => chapterPrint(t, h));
    expect(doubtSummary(checkChapters(prints))).toBe('Worth a look: “Chapter 8: Name 8”. Chapter 7 may be missing: 8 comes right after 6.');
    expect(doubtSummary([])).toBe('');
    const r = doubtReport(prints, checkChapters(prints));
    expect(r).toContain('3 chapters (numbers 5 to 8, 0 without)');
    expect(r).toContain('noticed: gap at 3');
    expect(r).not.toMatch(/lorem|Name/);
  });
});

describe('in the app', () => {
  const book = ([title, html]: Chapter): ImportedBook => ({ kind: 'html', generator: 'clip', title: 'Tale', authors: [], words: 500, chapters: [{ title, html, words: 500 }], images: [], warnings: [] });
  const url = (n: number) => `https://x.example/${n}`;
  const get = (key: string) => libraryStore.get().stories[key as keyof ReturnType<typeof libraryStore.get>['stories']] as ClippedStory;

  it('looks again when chapters change, remembers what is fine, forgets it with the story', async () => {
    const key = await commitClip(book(chapter(1)), { url: url(1) });
    await appendClip(key, book(chapter(2)), url(2));
    expect(await clipDoubts(key)).toEqual([]);
    expect(clipOddity(book(chapter(4)), url(4), get(key))).toBe('This is chapter 4, and the last one saved is 2.');
    expect(clipOddity(book(chapter(3)), url(3), get(key))).toBeUndefined();
    await appendClip(key, book(chapter(4)), url(4));
    const found = await clipDoubts(key);
    expect(found.map((d) => d.kind)).toEqual(['gap']);
    expect(await clippedSoFar(key)).toContain('gap at 3');
    await doubtsAreFine(key, found);
    expect(await clipDoubts(key)).toEqual([]);
    // Another chapter in its place is another doubt.
    await undoLastClip(key);
    await appendClip(key, book(chapter(5)), url(5));
    expect((await clipDoubts(key)).map((d) => d.kind)).toEqual(['gap']);
    // The last chapter grew: read again, not from memory.
    await extendClip(key, book(['', paras('c1')]));
    expect((await clipDoubts(key)).map((d) => d.kind)).toEqual(['gap', 'repeat']);
    expect([...mem.keys()].some((k) => k.startsWith('clipFine:'))).toBe(true);
    await deleteImportedStory(key);
    expect([...mem.keys()].some((k) => k.startsWith('clipFine:'))).toBe(false);
  });

  it('reads a story that hasn’t changed once only, also after a restart', async () => {
    const key = await commitClip(book(chapter(1)), { url: url(1) });
    await appendClip(key, book(chapter(2)), url(2));
    await appendClip(key, book(chapter(4)), url(4));
    expect((await clipDoubts(key)).map((d) => d.kind)).toEqual(['gap']);
    // What's stored is all a new start has: with the text gone, reading it again would say "empty".
    const kept = new Map(chapterRows);
    for (const n of [1, 2, 4]) chapterRows.delete(`${key}#${n}`);
    chapterRows.delete(`${key}#3`);
    expect((await clipDoubts(key)).map((d) => d.kind)).toEqual(['gap']);
    for (const [k, v] of kept) chapterRows.set(k, v);
    // Another chapter: looked over again.
    await appendClip(key, book(chapter(9)), url(9));
    expect((await clipDoubts(key)).map((d) => d.kind)).toEqual(['gap', 'gap']);
    await deleteImportedStory(key);
    expect([...mem.keys()].some((k) => k.startsWith('clipChecked:'))).toBe(false);
  });

  it('a background job ends with what it noticed', async () => {
    const pages = [11, 12, 14];
    let at = 0;
    const probe = () => ({ url: url(pages[at]), found: at < 2, fp: `${at}`, lock: [] });
    const ended: (string | undefined)[] = [];
    clipEngine.attach(
      {
        load: async () => {},
        show: () => {},
        page: {
          state: () => ({ url: url(pages[at]), loading: false }),
          probe: async () => probe(),
          press: async () => {
            const p = { ...probe(), pressed: at < 2 };
            if (at < 2) at++;
            return p;
          },
          capture: async () => ({ book: book(chapter(pages[at])), url: url(pages[at]) }),
        },
      },
      {
        append: appendClip,
        create: (b, u) => commitClip(b, { url: u }),
        findClipped: (u) => {
          const hit = findClippedPage(u);
          return hit && { title: hit.story.title, chapter: hit.chapter };
        },
        check: async (key) => doubtSummary(await clipDoubts(key)),
        sleep: () => new Promise((r) => setTimeout(r, 0)),
        now: (() => {
          let t = 0;
          return () => (t += 5000);
        })(),
        onEnded: (j) => ended.push(j.message),
      },
    );
    clipEngine.start(url(11));
    for (let i = 0; i < 500 && !ended.length; i++) await new Promise((r) => setTimeout(r, 2));
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatch(/Saved 3 chapters .* Worth a look: “Chapter 14: Name 14”\. Chapter 13 may be missing/);
    expect(clipJobsStore.get()[0]).toMatchObject({ state: 'done', message: ended[0] });
  });
});
