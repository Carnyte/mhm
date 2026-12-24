// The real clipping test's hand inside the app (scripts/real-clip/app) with the real job engine and story storage and
// a fake site: a fresh job, then a continued one, each stopped before it presses Next again, and what it writes down.

import { files, putFile } from './helpers/fakeFs';

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('expo-file-system', () => require('./helpers/fakeFs').fsModule());
// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());
jest.mock('../src/audio/player', () => ({ stop: jest.fn(), forgetListenPosition: jest.fn(), start: jest.fn() }));
jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../src/net/clipPage', () => ({ clipPage: () => mockSite }));

import { clipPage } from '../scripts/real-clip/app/clipPage';
import { test as realTest } from '../scripts/real-clip/app/RealClip';
import { compareRun } from '../scripts/real-clip/compare';
import { clipEngine } from '../src/features/clipJobs';
import { appendClip, commitClip, findClippedPage, savedChapters } from '../src/features/clips';
import type { ImportedBook } from '../src/import/types';

const read = (path: string) => JSON.parse(new TextDecoder().decode(files.get(`docs/${path}`)));
const ask4 = (o: object) => putFile('docs/realclip.json', new TextEncoder().encode(JSON.stringify(o)));

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua';
let n = 1;
let lock: string[] = [];
const presses: number[] = [];
const url = () => `https://x.example/viewer/${n}`;
const line = () => `Words of chapter ${n} ${LOREM}.`;
const probe = () => ({ url: url(), found: true, fp: `fp${n}`, lock });
const mockSite = {
  probe: async () => probe(),
  press: async () => {
    const p = { ...probe(), pressed: true };
    presses.push(n++);
    return p;
  },
  readOn: async () => ({ ...probe(), grown: false, same: true, from: { url: url() } }),
  capture: async () => {
    const book: ImportedBook = { kind: 'html', generator: 'clip', title: 'Tale', authors: [], words: 80, chapters: [{ title: `Chapter ${n}`, html: `<p>${line()}</p>`, words: 80 }], images: [], warnings: [] };
    return { book, url: url() };
  },
};
const looks: boolean[] = [];
const ask = async (_type: string, script: (nonce: string) => string) => {
  const s = script('x');
  if (s.includes('var boxes = [], blocks')) looks.push(s.includes('if (!true)'));
  return { url: url(), title: `Tale - Chapter ${n}`, boxes: [[-1, 'div']], blocks: [[0, line(), 0, 0]] };
};

beforeAll(() => {
  clipEngine.attach(
    { load: async (u) => void (n = Number(u.split('/').pop())), page: { ...clipPage(ask), state: () => ({ url: url(), loading: false }) }, show: () => {} },
    {
      append: appendClip,
      saved: savedChapters,
      create: (book, u) => commitClip(book, { url: u }),
      findClipped: (u) => {
        const hit = findClippedPage(u);
        return hit && { title: hit.story.title, chapter: hit.chapter };
      },
      findClippedKey: (u) => findClippedPage(u)?.story.key,
      sleep: () => new Promise((r) => setTimeout(r, 1)),
      now: (() => {
        let t = 0;
        return () => (t += 5000);
      })(),
    },
  );
});

it('clips afresh, goes on later, presses nothing more than it needs, and writes it down', async () => {
  ask4({ url: url(), fresh: 2, later: 2, visible: 0 });
  await realTest();
  const result = read('realclip/result.json');
  expect(result).toMatchObject({ state: 'done', story: 'Tale', asked: 4, steps: [{ step: 'fresh' }, { step: 'later' }] });
  expect(result.steps.map((s: { message?: string }) => s.message)).toEqual([undefined, undefined]);
  expect(result.chapters.map((c: { title: string }) => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  expect(presses).toEqual([1, 2, 3]);
  expect(looks.filter(Boolean)).toHaveLength(2);
  const pages = Array.from({ length: looks.length }, (_, i) => read(`realclip/page-${i + 1}.json`));
  expect(compareRun(result.chapters, pages, 4).ok).toBe(true);
}, 20_000);

it('stops at a lock and says so', async () => {
  n = 50;
  lock = ['Unlock (5 coins)'];
  presses.length = 0;
  ask4({ url: url(), fresh: 2, later: 2, visible: 0 });
  await realTest();
  const result = read('realclip/result.json');
  expect(result).toMatchObject({ state: 'done', chapters: [] });
  expect(result.steps).toEqual([{ step: 'fresh', asked: 2, message: expect.stringContaining('locked') }]);
  expect(presses).toEqual([]);
}, 20_000);
