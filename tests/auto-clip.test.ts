// "Clip the next chapters" (src/features/autoClip.ts) on a fake site with a virtual clock: a run
// saves the chapters it was asked for and stops at the cap; each stop rule stops it with its
// message and saves nothing more; the pace stays in its range and never under 4 s between presses;
// a run opened on the story's last clipped page presses Next first; Pause / Continue and the app
// leaving the screen pause it; Stop ends it; a new story's first chapter and a page with several
// chapters wait for the preview; readers that keep one address for every chapter work.

import { AutoClip, dwellMs, errorOf, RECOVERY, siteError, type ReadOn, MESSAGES, MIN_DWELL_MS, NEXT_WAIT_MS, summary, type AutoClipDeps, type AutoClipStatus, type AutoClipTarget, type Captured, type PageProbe } from '../src/features/autoClip';
import { CLIP_PACES } from '../src/features/clipPace';
import { ImportError, type ImportedBook } from '../src/import/types';
import type { StoryKey } from '../src/sources/keys';

interface FakeChapter {
  url: string;
  title: string;
  text?: string;
  lock?: string[];
  bot?: string;
  botWidget?: boolean;
  empty?: boolean;
  chapters?: number;
  /** No Next on this page. */
  last?: boolean;
  /** Next does nothing here. */
  stuck?: boolean;
  /** Next leads to another site. */
  away?: boolean;
}

const KEY = 'local:abc' as StoryKey;

function book(ch: FakeChapter): ImportedBook {
  const n = ch.chapters ?? 1;
  const [story, chapter] = ch.title.split(' - ');
  const chapters = Array.from({ length: n }, (_, i) => ({ title: n > 1 ? `${chapter} part ${i + 1}` : chapter, html: `<p>${ch.text ?? ch.url} lorem ipsum ${i}</p>`, words: 80 }));
  return { kind: 'html', generator: 'clip', title: story, authors: [], words: 80 * n, chapters, images: [], warnings: [] };
}

function site(pages: FakeChapter[], opts: { start?: number; key?: StoryKey | null; lastUrl?: string; count?: number; storyTitle?: string; background?: boolean } = {}) {
  let at = opts.start ?? 0;
  let loading = false;
  let url = pages[at].url;
  let clock = 1_000_000;
  const presses: number[] = [];
  const saved: { url: string; title: string }[] = [];
  const statuses: AutoClipStatus[] = [];
  const clipped = new Map<string, number>();
  let story: AutoClipTarget | undefined =
    opts.key === null ? undefined : { key: KEY, title: 'Glass Orchard', chapters: 3, lastUrl: opts.lastUrl ?? 'https://reads.example.com/old', ...(opts.storyTitle ? { storyTitle: opts.storyTitle } : {}) };
  const page = pages;
  const probeOf = (): PageProbe => {
    const p = page[at];
    return { url, found: !p.last, fp: `fp-${p.text ?? p.url}`, lock: p.lock ?? [], bot: p.bot, botWidget: p.botWidget };
  };
  const deps: AutoClipDeps = {
    page: {
      state: () => ({ url, loading }),
      probe: async () => probeOf(),
      press: async () => {
        const p = page[at];
        if (p.last) return { ...probeOf(), pressed: false };
        presses.push(clock);
        const before = probeOf();
        if (p.stuck) return { ...before, pressed: true };
        if (p.away) {
          url = 'https://ads.example.net/x';
          return { ...before, pressed: true };
        }
        at++;
        loading = true;
        url = page[at].url;
        // The next page finishes loading a little later.
        setTimeout(() => (loading = false), 0);
        return { ...before, pressed: true };
      },
      capture: async (): Promise<Captured> => {
        const p = page[at];
        if (p.empty) throw new ImportError('empty', 'empty');
        return { book: book(p), url };
      },
    },
    story: (k) => (story && story.key === k ? story : undefined),
    findClipped: (u) => (clipped.has(u) ? { title: 'Glass Orchard', chapter: clipped.get(u)! } : undefined),
    append: async (k, b, u) => {
      const first = story!.chapters + 1;
      story = { ...story!, chapters: story!.chapters + b.chapters.length, lastUrl: u };
      clipped.set(u, first);
      saved.push({ url: u, title: b.chapters[0].title });
      return first;
    },
    create: async (b, u) => {
      story = { key: KEY, title: b.title, chapters: b.chapters.length, lastUrl: u, storyTitle: b.title };
      clipped.set(u, 1);
      saved.push({ url: u, title: b.chapters[0].title });
      return KEY;
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      await new Promise((r) => setTimeout(r, 0));
    },
    random: () => 0.5,
    onChange: (s) => statuses.push(s),
  };
  const run = new AutoClip(deps, { key: opts.key === null ? undefined : KEY, count: opts.count ?? 10, pace: 'normal', background: opts.background });
  return {
    run,
    deps,
    presses,
    saved,
    statuses,
    clipped,
    get at() {
      return at;
    },
    goTo(i: number) {
      at = i;
      url = page[i].url;
    },
    setStory(s: AutoClipTarget) {
      story = s;
    },
    tick: (ms: number) => (clock += ms),
  };
}

const pages = (n: number, extra: (i: number) => Partial<FakeChapter> = () => ({})): FakeChapter[] =>
  Array.from({ length: n }, (_, i) => ({ url: `https://reads.example.com/novel/7/${i + 1}`, title: `Glass Orchard - Chapter ${i + 1}`, ...extra(i) }));

/** Lets the run go until it finishes or stops for the user. */
async function settle(r: AutoClip) {
  for (let i = 0; i < 2000; i++) {
    const s = r.current;
    if (s.state === 'finished' || s.state === 'paused') return s;
    await new Promise((res) => setTimeout(res, 0));
  }
  throw new Error(`still ${r.current.state}`);
}

describe('a run', () => {
  it('saves the chapters asked for, in order, and stops at the cap', async () => {
    const s = site(pages(6), { count: 3 });
    void s.run.start();
    const end = await settle(s.run);
    expect(end).toMatchObject({ state: 'finished', saved: 3, first: 4, last: 6 });
    expect(end.state === 'finished' && end.message).toBe('Saved 3 chapters (4–6) of “Glass Orchard”.');
    expect(s.saved.map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    // Two presses for three chapters; none after the last one saved.
    expect(s.presses).toHaveLength(2);
    expect(s.at).toBe(2);
  });

  it('waits its pace between presses, never under 4 s', async () => {
    const s = site(pages(5), { count: 5 });
    void s.run.start();
    await settle(s.run);
    const gaps = s.presses.slice(1).map((t, i) => t - s.presses[i]);
    expect(gaps.length).toBe(3);
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(CLIP_PACES.normal.min * 1000);
      expect(g).toBeLessThanOrEqual(CLIP_PACES.normal.max * 1000 + 2000);
    }
    expect(dwellMs('quick', () => 0)).toBe(MIN_DWELL_MS);
    expect(dwellMs('quick', () => 1)).toBe(7000);
    expect(dwellMs('gentle', () => 0)).toBe(20_000);
    // Even a broken pace can't go under the floor.
    expect(dwellMs('nonsense' as never, () => 0)).toBeGreaterThanOrEqual(MIN_DWELL_MS);
  });

  it('presses Next first when opened on the story’s last clipped page', async () => {
    const list = pages(4);
    const s = site(list, { lastUrl: list[0].url, count: 2 });
    void s.run.start();
    await settle(s.run);
    expect(s.saved.map((x) => x.url)).toEqual([list[1].url, list[2].url]);
  });

  it('stops at the last chapter it can find', async () => {
    const s = site(pages(3, (i) => ({ last: i === 2 })), { count: 10 });
    void s.run.start();
    const end = await settle(s.run);
    expect(end).toMatchObject({ state: 'paused', reason: 'blocked', message: MESSAGES.last, saved: 3 });
    s.run.stop();
    expect(s.run.current).toMatchObject({ state: 'finished', message: 'Saved 3 chapters (4–6) of “Glass Orchard”.' });
  });
});

describe('stop rules', () => {
  const blocked = async (list: FakeChapter[], message: string | RegExp, savedCount: number, opts = {}) => {
    const s = site(list, { count: 10, ...opts });
    void s.run.start();
    const end = await settle(s.run);
    expect(end.state).toBe('paused');
    if (end.state !== 'paused') return s;
    expect(end.reason).toBe('blocked');
    if (typeof message === 'string') expect(end.message).toBe(message);
    else expect(end.message).toMatch(message);
    expect(s.saved).toHaveLength(savedCount);
    return s;
  };

  it('a locked chapter', async () => {
    await blocked(pages(4, (i) => (i === 2 ? { lock: ['Unlock (5 coins)'] } : {})), MESSAGES.locked, 2);
    // Locked and empty: the same.
    await blocked(pages(4, (i) => (i === 1 ? { lock: ['notice: purchase'], empty: true } : {})), MESSAGES.locked, 1);
  });

  it('a bot check, by page or by a widget on an empty page', async () => {
    await blocked(pages(4, (i) => (i === 1 ? { bot: 'title' } : {})), MESSAGES.bot, 1);
    await blocked(pages(4, (i) => (i === 1 ? { botWidget: true, empty: true } : {})), MESSAGES.bot, 1);
  });

  it('a widget on a page with its text is no reason to stop', async () => {
    const s = site(pages(3, () => ({ botWidget: true })), { count: 3 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('another site', async () => {
    await blocked(pages(4, (i) => (i === 1 ? { away: true } : {})), MESSAGES.moved, 2);
  });

  it('two empty pages in a row', async () => {
    const s = await blocked(pages(4, (i) => (i === 0 ? { empty: true } : {})), MESSAGES.empty, 0);
    expect(s.presses).toHaveLength(0);
  });

  it('a page clipped before', async () => {
    const list = pages(4);
    const s = site(list, { count: 10 });
    s.clipped.set(list[2].url, 2);
    void s.run.start();
    const end = await settle(s.run);
    expect(end).toMatchObject({ state: 'paused', message: 'You clipped this page already (chapter 2 of “Glass Orchard”).' });
    expect(s.saved).toHaveLength(2);
  });

  it('a different story, unless the chapter number goes up by one', async () => {
    await blocked(pages(4, (i) => (i === 2 ? { title: 'Iron Harbour - Chapter 9' } : {})), MESSAGES.different, 2);
    // The site's title changed, but this is plainly the next chapter.
    const s = site(pages(3, (i) => (i === 2 ? { title: 'Glass Orchard Remastered Edition Vol 2 - Chapter 3' } : {})), { count: 3, storyTitle: 'Glass Orchard Book' });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('a different story than the one stored, from the first page', async () => {
    await blocked(pages(2, () => ({ title: 'Iron Harbour - Prologue' })), MESSAGES.different, 0, { storyTitle: 'Glass Orchard' });
  });

  it('a page whose next chapter never comes', async () => {
    const s = await blocked(pages(3, (i) => (i === 1 ? { stuck: true } : {})), MESSAGES.notLoaded, 2);
    // It waited the whole time for it.
    expect(s.deps.now() - s.presses[s.presses.length - 1]).toBeGreaterThanOrEqual(NEXT_WAIT_MS);
  });

  it('several chapters on one page wait for the preview', async () => {
    const s = await blocked(pages(3, (i) => (i === 1 ? { chapters: 3 } : {})), /^This page shows 3 chapters\./, 1);
    const st = s.run.current;
    expect(st.state === 'paused' && st.review?.book.chapters).toHaveLength(3);
    // The preview saved them (as the sheet does): the run goes on.
    const b = st.state === 'paused' ? st.review! : undefined;
    s.run.reviewed({ key: KEY, first: 5, added: 3, url: b!.url, book: b!.book });
    s.setStory({ key: KEY, title: 'Glass Orchard', chapters: 7, lastUrl: b!.url });
    const end = await settle(s.run);
    expect(end).toMatchObject({ saved: 5, first: 4, last: 8 });
  });

  it('three errors in a row', async () => {
    const s = site(pages(3), { count: 3 });
    let n = 0;
    s.deps.append = async () => {
      n++;
      throw new Error('disk full');
    };
    void s.run.start();
    const end = await settle(s.run);
    expect(end).toMatchObject({ state: 'paused', message: 'Something went wrong 3 times in a row: disk full' });
    expect(n).toBe(3);
  });
});

describe('the user’s controls', () => {
  it('Pause and Continue', async () => {
    const s = site(pages(5), { count: 4 });
    s.deps.onChange = (st) => {
      if (st.state === 'running' && st.saved === 2 && st.phase === 'waiting') s.run.pause();
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', reason: 'user', saved: 2 });
    const presses = s.presses.length;
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect(s.presses.length).toBe(presses);
    s.deps.onChange = () => {};
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 4 });
    // The pause didn't cut the pace short.
    const gaps = s.presses.slice(1).map((t, i) => t - s.presses[i]);
    for (const g of gaps) expect(g).toBeGreaterThanOrEqual(MIN_DWELL_MS);
  });

  it('pauses when the app leaves the screen', async () => {
    const s = site(pages(5), { count: 4 });
    s.deps.onChange = (st) => {
      if (st.state === 'running' && st.saved === 1 && st.phase === 'loading') s.run.setActive(false);
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', reason: 'background' });
    // Coming back doesn't continue by itself.
    s.run.setActive(true);
    expect(s.run.current).toMatchObject({ state: 'paused', reason: 'background' });
    s.deps.onChange = () => {};
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 4 });
  });

  it('Stop keeps what was saved and does nothing more', async () => {
    const s = site(pages(6), { count: 6 });
    s.deps.onChange = (st) => {
      if (st.state === 'running' && st.saved === 2) s.run.stop();
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 2, message: 'Saved 2 chapters (4–5) of “Glass Orchard”.' });
    const presses = s.presses.length;
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect(s.presses.length).toBe(presses);
    expect(s.saved).toHaveLength(2);
  });

  it('Continue after a lock lets that page through once', async () => {
    const s = site(pages(3, (i) => (i === 1 ? { lock: ['Premium'] } : {})), { count: 3 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ message: MESSAGES.locked, saved: 1 });
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('a new story’s first chapter waits for its preview, then the run adds to it', async () => {
    const s = site(pages(3), { key: null, count: 3 });
    void s.run.start();
    const st = await settle(s.run);
    expect(st).toMatchObject({ state: 'paused', message: MESSAGES.first });
    const b = st.state === 'paused' ? st.review! : undefined;
    s.setStory({ key: KEY, title: 'Glass Orchard', chapters: 1, lastUrl: b!.url });
    s.run.reviewed({ key: KEY, first: 1, added: 1, url: b!.url, book: b!.book });
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3, first: 1, last: 3, title: 'Glass Orchard' });
  });
});

describe('review fixes', () => {
  it('Continue lets a page through that only looks like a bot check', async () => {
    const s = site(pages(3, (i) => (i === 1 ? { bot: 'text' } : {})), { count: 3 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ message: MESSAGES.bot, saved: 1 });
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('Stop while a chapter is being saved counts that chapter', async () => {
    const s = site(pages(4), { count: 4 });
    const append = s.deps.append;
    s.deps.append = async (k, b, u) => {
      const n = await append(k, b, u);
      if (s.saved.length === 2) s.run.stop();
      return n;
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 2, message: 'Saved 2 chapters (4–5) of “Glass Orchard”.' });
    expect(s.saved).toHaveLength(2);
  });

  it('tells chapters apart by all of their text, not just how they open', async () => {
    const intro = 'Translator note and a long shared header. '.repeat(20);
    const list = pages(3, (i) => ({ url: 'https://reads.example.com/viewer', text: `${intro} body ${i}` }));
    const s = site(list, { count: 3 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('goes on into the story a preview saved to', async () => {
    const s = await (async () => {
      const x = site(pages(4, (i) => (i === 1 ? { chapters: 2 } : {})), { count: 4 });
      void x.run.start();
      await settle(x.run);
      return x;
    })();
    const st = s.run.current;
    const b = st.state === 'paused' ? st.review! : undefined;
    const other = 'local:other' as StoryKey;
    s.setStory({ key: other, title: 'Other Story', chapters: 2, lastUrl: b!.url });
    s.run.reviewed({ key: other, first: 1, added: 2, url: b!.url, book: b!.book });
    expect(await settle(s.run)).toMatchObject({ key: other, title: 'Other Story', saved: 4 });
  });
});

describe('background runs', () => {
  it('make a new story of the first page without a preview, and finish at the last chapter', async () => {
    const s = site(pages(4, (i) => ({ last: i === 3 })), { key: null, count: 2000, background: true });
    void s.run.start();
    const end = await settle(s.run);
    expect(end).toMatchObject({ state: 'finished', saved: 4, first: 1, last: 4, key: KEY, title: 'Glass Orchard' });
    expect(end.state === 'finished' && end.message).toBe('Reached the last chapter FicShelf can find. Saved 4 chapters (1–4) of “Glass Orchard”.');
    expect(s.saved.map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  });

  it('keep a page’s several chapters, and finish at a page clipped before or another story', async () => {
    const several = site(pages(3, (i) => (i === 1 ? { chapters: 2 } : { last: i === 2 })), { count: 50, background: true });
    void several.run.start();
    expect(await settle(several.run)).toMatchObject({ state: 'finished', saved: 4 });

    const list = pages(4);
    const dup = site(list, { count: 50, background: true });
    dup.clipped.set(list[2].url, 1);
    void dup.run.start();
    expect(await settle(dup.run)).toMatchObject({ state: 'finished', saved: 2 });

    const other = site(pages(4, (i) => (i === 2 ? { title: 'Iron Harbour - Chapter 9' } : {})), { count: 50, background: true });
    void other.run.start();
    const end = await settle(other.run);
    expect(end).toMatchObject({ state: 'finished', saved: 2 });
    expect(end.state === 'finished' && end.message).toMatch(/^This looks like a different story\./);
  });

  it('still wait for the user at a lock or a check, and go on by themselves when the app comes back', async () => {
    const s = site(pages(4, (i) => (i === 1 ? { lock: ['Unlock (5 coins)'] } : { last: i === 3 })), { count: 50, background: true });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', reason: 'blocked', message: MESSAGES.locked, saved: 1 });
    s.run.resume();

    s.deps.onChange = (st) => {
      if (st.state === 'running' && st.saved === 2 && st.phase === 'waiting') s.run.setActive(false);
    };
    expect(await settle(s.run)).toMatchObject({ state: 'paused', reason: 'background' });
    s.deps.onChange = () => {};
    s.run.setActive(true);
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 4 });
  });

  it('may save up to 2000 chapters', () => {
    expect(site(pages(1), { count: 5000, background: true }).run.current.count).toBe(2000);
    expect(site(pages(1), { count: 5000 }).run.current.count).toBe(200);
  });
});

describe('readers that keep one address', () => {
  it('tells chapters apart by their text, and waits for the new text to show', async () => {
    const list = pages(4, (i) => ({ url: 'https://reads.example.com/viewer', text: `T${i}` }));
    const s = site(list, { count: 3 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
    expect(s.saved.map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
  });

  it('never saves chapters again when iOS closed the page and it starts over', async () => {
    const list = pages(5, (i) => ({ url: 'https://reads.example.com/viewer', text: `T${i}`, last: i === 4 }));
    const s = site(list, { background: true });
    let restarts = 0;
    const { state } = s.deps.page;
    s.deps.page.state = () => ({ ...state(), restarts });
    const { append } = s.deps;
    s.deps.append = async (...a) => {
      const n = await append(...a);
      if (s.saved.length === 3) {
        s.goTo(0);
        restarts++;
      }
      return n;
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.restarted, saved: 3 });
    // The user goes on to the next chapter.
    s.goTo(3);
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 5 });
    expect(s.saved.map((x) => x.title)).toEqual([1, 2, 3, 4, 5].map((n) => `Chapter ${n}`));
  });

  it('nor when the app was started again meanwhile', async () => {
    const url = 'https://reads.example.com/viewer';
    const s = site(pages(5, (i) => ({ url, text: `T${i}` })), { background: true, lastUrl: url });
    s.setStory({ key: KEY, title: 'Glass Orchard', chapters: 3, lastUrl: url, lastTitle: 'Chapter 3', oneAddress: true });
    const run = new AutoClip(s.deps, { key: KEY, count: 5, pace: 'normal', background: true });
    void run.start();
    expect(await settle(run)).toMatchObject({ state: 'paused', message: MESSAGES.restarted, saved: 0 });
    expect(s.saved).toEqual([]);
  });

  it('stops when the text stays the same after Next', async () => {
    const list = pages(3, (i) => ({ url: 'https://reads.example.com/viewer', text: i === 2 ? 'T1' : `T${i}` }));
    const s = site(list, { count: 5 });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.notLoaded, saved: 2 });
  });
});

it('summary', () => {
  expect(summary({ saved: 1, count: 5, first: 7, last: 7, title: 'X' })).toBe('Saved 1 chapter (7) of “X”.');
  expect(summary({ saved: 0, count: 5, title: 'X' })).toBe('No chapters were saved.');
});

describe('a reader without a Next, which adds chapters as you scroll', () => {
  type Added = { titles?: string[]; continues?: boolean; same?: boolean; url?: string; story?: string; lock?: string[] };
  /** `adds`: what each scroll to the end brings; then nothing. */
  function reader(adds: Added[], opts: Parameters<typeof site>[1] & { lastTitle?: string; next?: 'dead' | 'disabled' } = {}) {
    const s = site([{ url: 'https://reads.example.com/novel/7/1', title: 'Glass Orchard - Chapter 1', last: opts.next !== 'dead', stuck: opts.next === 'dead' }], { background: true, count: 100, ...opts });
    let at = -1;
    const asked: unknown[] = [];
    const extended: string[] = [];
    const scrolls: number[] = [];
    const page = s.deps.page;
    const capture = page.capture;
    const { press } = page;
    if (opts.next === 'disabled') page.press = async () => ({ ...(await press()), disabled: true });
    page.readOn = async (): Promise<ReadOn> => {
      const a = adds[at + 1];
      scrolls.push(s.deps.now());
      const from = { url: page.state().url, title: 'T' };
      if (!a) return { ...(await page.probe()), grown: false, same: false, from };
      at++;
      const p = await page.probe();
      return { ...p, lock: a.lock ?? [], grown: true, same: a.same ?? false, from };
    };
    const probe = page.probe;
    page.probe = async () => ({ ...(await probe()), lock: adds[at]?.lock ?? [] });
    page.capture = async (part) => {
      if (!part) return capture();
      asked.push(part);
      const a = adds[at];
      const chapters = (a.titles ?? ['more']).map((title) => ({ title, html: `<p>${title} text ${at}</p>`, words: 80 }));
      return { url: a.url ?? page.state().url, book: { kind: 'html', generator: 'clip', title: a.story ?? part.story, authors: [], words: 40 * chapters.length, chapters, images: [], warnings: [], ...(a.continues ? { continues: true } : {}) } };
    };
    s.deps.extend = async (_k, b) => void extended.push(b.chapters[0].html);
    if (opts.lastTitle) s.setStory({ key: KEY, title: 'Glass Orchard', chapters: 3, lastUrl: opts.lastUrl ?? 'x', lastTitle: opts.lastTitle });
    // The runner reads the story when it's made.
    const run = new AutoClip(s.deps, { key: opts.key === null ? undefined : KEY, count: opts.count ?? 100, pace: 'normal', background: opts.background ?? true });
    return { ...s, run, asked, extended, scrolls };
  }
  const go = async (r: { run: AutoClip }) => {
    void r.run.start();
    return settle(r.run);
  };

  it('reads on by scrolling, at the same pace, until nothing more comes', async () => {
    const r = reader([{ titles: ['Chapter 2'] }, { titles: ['Chapter 3', 'Chapter 4'] }], { key: null });
    const end = await go(r);
    expect(r.saved.map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    expect(end).toMatchObject({ state: 'finished', saved: 4 });
    expect((end as { message: string }).message).toContain(MESSAGES.last);
    expect(r.asked[0]).toEqual({ story: 'Glass Orchard', pageTitle: 'T', url: 'https://reads.example.com/novel/7/1' });
    for (let i = 1; i < r.scrolls.length; i++) expect(r.scrolls[i] - r.scrolls[i - 1]).toBeGreaterThanOrEqual(MIN_DWELL_MS);
  });

  it('puts a chapter that loads in pieces together', async () => {
    const r = reader([{ continues: true, same: true }, { titles: ['Chapter 2'] }, { continues: true, same: true }], { key: null });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 2 });
    expect(r.extended).toHaveLength(2);
  });

  it('text somewhere else on the page (recommendations) is no chapter: the story ends there', async () => {
    const r = reader([{ titles: ['Chapter 2'] }, { continues: true, same: false }, { titles: ['Chapter 3'] }], { key: null });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 2 });
    expect(r.extended).toEqual([]);
  });

  it('an endless feed in the same place stops too', async () => {
    const r = reader(Array.from({ length: 200 }, () => ({ continues: true, same: true })), { key: null });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 1 });
    expect(r.extended.length).toBeLessThanOrEqual(60);
  });

  it('waits for the user when a chapter number is missing; Continue takes it', async () => {
    const r = reader([{ titles: ['Chapter 2'] }, { titles: ['Chapter 5'] }], { key: null });
    expect(await go(r)).toMatchObject({ state: 'paused', message: MESSAGES.gap, saved: 2 });
    r.run.resume();
    expect(await settle(r.run)).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('opened again further up, it passes over what was saved', async () => {
    const lastUrl = 'https://reads.example.com/novel/7/1';
    const r = reader([{ titles: ['Chapter 2'] }, { titles: ['Chapter 3', 'Chapter 4'] }], { lastUrl, lastTitle: 'Chapter 3' });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 1 });
    expect(r.saved.map((x) => x.title)).toEqual(['Chapter 4']);
  });

  it('a Next that does nothing is no dead end', async () => {
    const r = reader([{ titles: ['Chapter 2'] }, { titles: ['Chapter 3'] }], { key: null, next: 'dead' });
    const end = await go(r);
    expect(r.saved.map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
    // Pressed again once scrolling brings nothing, then in every other way it knows: still nothing, so the user hears of it.
    expect(end).toMatchObject({ state: 'paused', message: MESSAGES.notLoaded });
    expect(r.presses).toHaveLength(6);
  });

  it('a switched-off Next is the last chapter: nothing is scrolled for', async () => {
    const r = reader([{ titles: ['Chapter 2'] }], { key: null, next: 'disabled' });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 1 });
    expect(r.scrolls).toEqual([]);
  });

  it('a locked chapter still waits for the user, unsaved', async () => {
    const r = reader([{ titles: ['Chapter 2'] }, { titles: ['Chapter 3'], lock: ['Unlock (8 coins)'] }], { key: null });
    expect(await go(r)).toMatchObject({ state: 'paused', message: MESSAGES.locked, saved: 2 });
    expect(r.saved).toHaveLength(2);
  });

  it('another story on the same page ends the run', async () => {
    const r = reader([{ titles: ['Prologue'], story: 'Iron Harbour' }], { key: null });
    expect(await go(r)).toMatchObject({ state: 'finished', saved: 1 });
  });
});

describe('pages that still show saved chapters', () => {
  const all = { chapters: ['Chapter 1'], words: 80, all: true };
  it('asks what the story has, passes over a page with nothing new and never saves it again', async () => {
    const s = site(pages(3));
    const capture = s.deps.page.capture;
    const lookup = async () => undefined;
    const asked: unknown[] = [];
    s.deps.saved = () => lookup;
    s.deps.page.capture = async (part, saved) => {
      asked.push(saved);
      const got = await capture(part);
      return s.at === 0 ? { ...got, book: { ...got.book, already: all } } : got;
    };
    void s.run.start();
    await settle(s.run);
    expect(asked.every((x) => x === lookup)).toBe(true);
    expect(s.saved.slice(0, 2).map((x) => x.title)).toEqual(['Chapter 2', 'Chapter 3']);
  });

  it('waits for the user when Next brings nothing but the chapter before', async () => {
    const s = site(pages(3));
    const capture = s.deps.page.capture;
    s.deps.page.capture = async () => {
      const got = await capture();
      return s.at > 0 ? { ...got, book: { ...got.book, already: all } } : got;
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.notLoaded });
    expect(s.saved.map((x) => x.title)).toEqual(['Chapter 1']);
  });

  it('waits rather than save a page with paragraphs still empty, and takes it as it is after Continue', async () => {
    const s = site(pages(1, () => ({ last: true })), { background: true });
    const capture = s.deps.page.capture;
    s.deps.page.capture = async () => {
      const got = await capture();
      return { ...got, book: { ...got.book, blank: 3 } };
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.blank });
    expect(s.saved).toHaveLength(0);
    s.run.resume();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 1 });
  });

  it('goes on through chapters whose page names no story, on the story’s own site', async () => {
    const titled = ['Glass - Prologue', 'The Cracks - The Cracks', 'Glass - Chapter 1'];
    const s = site(pages(3, (i) => ({ title: titled[i], last: i === 2 })), { key: null, background: true });
    const capture = s.deps.page.capture;
    let own = 'Glass';
    s.deps.page.capture = async () => {
      const got = await capture();
      return { ...got, book: { ...got.book, site: own } };
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'finished', saved: 3 });
    // On a site with many stories it's another story, as before.
    const o = site(pages(3, (i) => ({ title: titled[i], last: i === 2 })), { key: null, background: true });
    const cap = o.deps.page.capture;
    own = 'Example Reads';
    o.deps.page.capture = async () => {
      const got = await cap();
      return { ...got, book: { ...got.book, site: own } };
    };
    void o.run.start();
    expect(await settle(o.run)).toMatchObject({ state: 'finished', saved: 1 });
  });

  it('goes on under another name when the site itself calls it the next chapter', async () => {
    const run = async (sure: boolean) => {
      const s = site(pages(3, (i) => ({ title: ['Blood - Chapter 1', 'Brochure - Brochure', 'Lost - Chapter 1'][i], last: i === 2 })), { key: null, background: true });
      const press = s.deps.page.press;
      s.deps.page.press = async () => ({ ...(await press()), sure });
      void s.run.start();
      const end = await settle(s.run);
      return { end, saved: s.saved.length };
    };
    expect((await run(true)).saved).toBe(3);
    expect(await run(false)).toMatchObject({ saved: 1, end: { state: 'finished' } });
  });

  it('doesn’t start a story from a page with next to no text', async () => {
    const s = site(pages(1, () => ({ last: true })), { key: null, background: true });
    const capture = s.deps.page.capture;
    s.deps.page.capture = async () => {
      const got = await capture();
      return { ...got, book: { ...got.book, words: 30 } };
    };
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.empty });
    expect(s.saved).toEqual([]);
  });

  it('looks again at a page with only a pop-up’s words, and finds the chapter or its lock', async () => {
    const thin = (late: Partial<FakeChapter>) => {
      const list = pages(3);
      const s = site(list, { background: true });
      const capture = s.deps.page.capture;
      let looks = 0;
      s.deps.page.capture = async () => {
        const got = await capture();
        if (s.at !== 1 || looks++) return got;
        Object.assign(list[1], late);
        return { ...got, book: { ...got.book, words: 49 } };
      };
      return s;
    };
    const locked = thin({ lock: ['Unlock with Patreon'] });
    void locked.run.start();
    expect(await settle(locked.run)).toMatchObject({ state: 'paused', message: MESSAGES.locked, saved: 1 });
    const slow = thin({});
    void slow.run.start();
    await settle(slow.run);
    expect(slow.saved.slice(0, 2).map((x) => x.title)).toEqual(['Chapter 1', 'Chapter 2']);
  });

  it('doesn’t take a site’s error page for a chapter', async () => {
    const s = site(pages(3), { background: true });
    const state = s.deps.page.state;
    let code = 429;
    s.deps.page.state = () => ({ ...state(), ...(s.at === 1 && code ? { error: { url: state().url, code } } : {}) });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: siteError(429) });
    expect(s.saved).toHaveLength(1);
    // The page came after all.
    code = 0;
    s.run.resume();
    await settle(s.run);
    expect(s.saved.length).toBeGreaterThan(1);
    // An error of a page left since is no matter; a human check that answers 403 is one.
    expect(errorOf({ url: 'https://x.example/2', error: { url: 'https://x.example/1', code: 404 } })).toBeUndefined();
    const b = site(pages(2, () => ({ botWidget: true })), { background: true });
    const st = b.deps.page.state;
    b.deps.page.state = () => ({ ...st(), error: { url: st().url, code: 403 } });
    void b.run.start();
    expect(await settle(b.run)).toMatchObject({ message: MESSAGES.bot });
  });

  it('a site that keeps drawing the same text anew doesn’t keep the run going for ever', async () => {
    const s = site(pages(1, () => ({ last: true })));
    const capture = s.deps.page.capture;
    s.deps.page.capture = async (part) => {
      const got = await capture();
      return part ? { ...got, book: { ...got.book, already: all } } : got;
    };
    s.deps.page.readOn = async () => ({ ...(await s.deps.page.probe()), grown: true, same: false, from: { url: s.deps.page.state().url, title: '' } });
    void s.run.start();
    expect(await settle(s.run)).toMatchObject({ state: 'paused', message: MESSAGES.notLoaded });
    expect(s.saved).toHaveLength(1);
  });
});

describe('trouble a background run gets over by itself', () => {
  /** Three pages; `trouble(at, looks)` says what's wrong with a page at each look. */
  function shaky(wrong: (at: number, loads: number) => Partial<{ code: number; dead: boolean; noNext: boolean; lock: string[] }>, background = true) {
    const s = site(pages(3, (i) => ({ last: i === 2 })), { key: null, background });
    const loads = [1, 1, 1];
    const attempts: number[] = [];
    const now = () => wrong(s.at, loads[s.at]);
    const { state, probe, press } = s.deps.page;
    s.deps.page.state = () => {
      const { code } = now();
      return { ...state(), ...(code != null ? { error: { url: state().url, code } } : {}) };
    };
    s.deps.page.probe = async () => ({ ...(await probe()), lock: now().lock ?? [] });
    s.deps.page.press = async (attempt = 0) => {
      attempts.push(attempt);
      if (now().noNext) return { ...(await probe()), found: false, pressed: false };
      if (now().dead && attempt !== 1) return { ...(await probe()), pressed: true };
      return press();
    };
    s.deps.page.reload = async () => void loads[s.at]++;
    void s.run.start();
    return { s, loads, attempts, end: () => settle(s.run) };
  }
  const notes = (s: ReturnType<typeof shaky>['s']) => [...new Set(s.statuses.flatMap((x) => (x.state === 'running' && x.note ? [x.note] : [])))];

  it('rests, then loads a page again that the site failed to give', async () => {
    const r = shaky((at, loads) => (at === 1 && loads < 3 ? { code: 503 } : {}));
    expect(await r.end()).toMatchObject({ state: 'finished', saved: 3 });
    expect(r.loads).toEqual([1, 3, 1 + 1]);
    expect(notes(r.s).slice(0, 2)).toEqual(['The site has a problem of its own. Trying again in 1 min.', 'The site has a problem of its own. Trying again in 5 min.']);
  });

  it('gives a busy site long rests, and few of them', async () => {
    const start = 1_000_000;
    const r = shaky((at) => (at === 1 ? { code: 429 } : {}));
    expect(await r.end()).toMatchObject({ state: 'paused', message: siteError(429), saved: 1 });
    expect(r.loads[1]).toBe(1 + RECOVERY.busy.length);
    expect(r.s.deps.now() - start).toBeGreaterThan(70 * 60_000);
  });

  it('waits for the connection to come back', async () => {
    const r = shaky((at, loads) => (at === 0 && loads < 5 ? { code: 0 } : {}));
    expect(await r.end()).toMatchObject({ state: 'finished', saved: 3 });
    expect(notes(r.s)[0]).toBe('No connection to the site. Trying again…');
  });

  it('goes to the link’s own address when clicking it does nothing', async () => {
    const r = shaky((at) => (at === 1 ? { dead: true } : {}));
    expect(await r.end()).toMatchObject({ state: 'finished', saved: 3 });
    expect(r.attempts.slice(0, 3)).toEqual([0, 0, 1]);
  });

  it('doesn’t take a page without a Next for the end before it has loaded it again', async () => {
    const r = shaky((at, loads) => (at === 1 && loads === 1 ? { noNext: true } : {}));
    expect(await r.end()).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('looks twice at a page that seems locked', async () => {
    let looks = 0;
    const r = shaky((at) => (at === 1 && looks++ < 1 ? { lock: ['Log in to read'] } : {}));
    expect(await r.end()).toMatchObject({ state: 'finished', saved: 3 });
  });

  it('asks at once in the visible browser, and Pause works while it rests', async () => {
    const r = shaky((at) => (at === 0 ? { code: 503 } : {}), false);
    expect(await r.end()).toMatchObject({ state: 'paused', message: siteError(503) });
    const p = shaky((at) => (at === 0 ? { code: 503 } : {}));
    p.s.deps.sleep = () => new Promise(() => {});
    for (let i = 0; i < 20 && p.s.run.current.state === 'running'; i++) await new Promise((x) => setTimeout(x, 0));
    p.s.run.pause();
    expect(p.s.run.current).toMatchObject({ state: 'paused', reason: 'user' });
    p.s.run.stop();
  });
});
