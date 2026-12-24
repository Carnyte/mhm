/** @jest-environment jsdom */
// One chapter over several web pages (src/import/chapterPages.ts), from the address and title to the Next that's
// pressed, the clip and the run; and pages that fill in their paragraphs only once they're scrolled to.
// The same on whole sites in a real browser: scripts/clip-check.ts.

import { TextDecoder, TextEncoder } from 'node:util';
import { AutoClip, type AutoClipDeps } from '../src/features/autoClip';
import { goesOnWith, pageNumber, withoutPageCount } from '../src/import/chapterPages';
import { clipChapterNumber, parseClip } from '../src/import/clip';
import type { ImportedBook } from '../src/import/types';
import { clipScript } from '../src/net/clipScript';
import { findNextScript } from '../src/net/nextScript';
import type { StoryKey } from '../src/sources/keys';

// jsdom lacks them, and URL needs them.
Object.assign(globalThis, { TextDecoder, TextEncoder });

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore';
const AT = 'https://r.example/c/5';

it('reads page counts in titles, not names or a writer’s own parts', () => {
  expect(withoutPageCount('Chapter 5: Dusk (Page 2 of 3)')).toEqual({ title: 'Chapter 5: Dusk', page: 2 });
  expect(withoutPageCount('Chapter 5 - Page 3')).toEqual({ title: 'Chapter 5', page: 3 });
  expect(withoutPageCount('第5章 黄昏（第2/3页）')).toEqual({ title: '第5章 黄昏', page: 2 });
  // literaturepage.com, 2026-12-24: which page it is isn't said.
  expect(withoutPageCount('Glass: Chapter 1 (continued)')).toEqual({ title: 'Glass: Chapter 1', page: 2 });
  for (const t of ['Chapter 5 (2/3)', 'The War, Continued', 'The Front Page 3', 'Page 2', 'Chapter 5: The Missing Page']) expect(withoutPageCount(t)).toEqual({ title: t });
});

it('knows a further page by its address', () => {
  for (const [url, n] of [['?page=2', 2], ['?p=3', 3], ['/page/2', 2], ['_2', 2], ['/2', 2]] as const) expect([url, pageNumber(AT + url, AT)]).toEqual([url, n]);
  expect(pageNumber(`${AT}?page=3`, `${AT}?page=1`)).toBe(3);
  expect(pageNumber('https://r.example/45/456_2.html', 'https://r.example/45/456.html')).toBe(2);
  for (const url of ['https://r.example/c/6', AT, `${AT}?page=1`, `${AT}/comments`, `${AT}1`, 'https://other.example/c/5?page=2', 'nonsense']) expect([url, pageNumber(url, AT)]).toEqual([url, undefined]);
});

it('takes a page for the same chapter only with the same number', () => {
  const on = (title: string, url: string, last: string, counted?: number) => goesOnWith({ title, url, counted }, { title: last, url: AT }, clipChapterNumber);
  expect(on('Chapter 5', `${AT}?page=2`, 'Chapter 5')).toBe(true);
  expect(on('Chapter 5', 'https://r.example/x/99', 'Chapter 5', 2)).toBe(true);
  // ?page=2 is chapter 6 here; and one name for everything proves nothing.
  expect(on('Chapter 6', `${AT}?page=2`, 'Chapter 5')).toBe(false);
  expect(on('Glass Orchard', `${AT}?page=2`, 'Glass Orchard')).toBe(false);
  expect(on('Chapter 5', 'https://r.example/x/99', 'Chapter 5')).toBe(false);
});

it('clips a further page as part of the chapter saved last', async () => {
  const html = (title: string, tag: string) => `<html><head><title>${title}</title></head><body><article><h1>Chapter 5: Dusk</h1>${Array.from({ length: 8 }, (_, i) => `<p>${tag} ${i} ${LOREM}.</p>`).join('')}</article></body></html>`;
  const title = 'Tale - Chapter 5: Dusk (Page 1 of 3)';
  const first = await parseClip(html(title, 'one'), AT, { title });
  expect(first.chapters[0].title).toBe('Chapter 5: Dusk');
  expect(first.nextPage).toBeUndefined();
  const saved = async (back: number) => (back ? undefined : { ...first.chapters[0], url: AT });
  const clip = (t: string, url: string) => parseClip(html(t, 'two'), url, { title: t, saved });
  expect(await clip('Tale - Chapter 5: Dusk (Page 2 of 3)', `${AT}?page=2`)).toMatchObject({ nextPage: true, chapters: [{ title: 'Chapter 5: Dusk' }] });
  expect((await clip('Tale - Chapter 6: Dawn', 'https://r.example/c/6')).nextPage).toBeUndefined();
  expect((await parseClip(html(title, 'one'), AT, { title, blank: 4 })).warnings.join()).toContain('4 paragraphs were still empty');
});

describe('on the page', () => {
  let posted: string[];
  beforeEach(() => {
    posted = [];
    (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage: (s: string) => posted.push(s) };
    document.head.innerHTML = '';
  });
  const text = `<article>${`<p>${LOREM}.</p>`.repeat(5)}</article>`;
  const find = (html: string) => {
    document.body.innerHTML = text + html;
    posted = [];
    (0, eval)(findNextScript('n'));
    return JSON.parse(posted[0]);
  };

  it('goes to the chapter’s next page before the next chapter', () => {
    expect(find('<a href="/c/6" rel="next">Next chapter</a> <a href="/c/5/b">Next page</a>')).toMatchObject({ label: 'Next page', page: true });
    expect(find('<a href="/c/6">下一章</a> <a href="/c/5_2">下一页</a>')).toMatchObject({ label: '下一页', page: true });
    expect(find(`<a href="${location.pathname}?page=2">Next</a>`)).toMatchObject({ label: 'Next', page: true });
  });

  it('says when Next surely stays in the story: the site calls it a chapter, or only the last number goes one on', () => {
    window.history.replaceState(null, '', '/text/69/p.1/index.html');
    expect(find('<a href="/text/69/p.2/index.html" title="Дальше"><div>II</div></a>')).toMatchObject({ found: true, sure: true });
    expect(find('<a href="/2020/kennet/" rel="next">Next →</a> <a href="/2020/kennet/">Next Chapter</a>')).toMatchObject({ label: 'Next →', sure: true });
    expect(find('<a href="/2020/kennet/" rel="next">Next →</a>').sure).toBeUndefined();
    expect(find('<a href="/text/70/p.1/index.html">Next</a>').sure).toBeUndefined();
    window.history.replaceState(null, '', '/story/123');
    expect(find('<a href="/story/124">Next</a>').sure).toBeUndefined();
    window.history.replaceState(null, '', '/');
  });

  it('takes the writer’s “Next chapter” over the blog’s next post, and “(continued)” for a further page', () => {
    // palewebserial.wordpress.com and literaturepage.com, 2026-12-24.
    expect(find('<a href="/2020/a-side-post/" rel="next">Next →</a> <a href="/2020/lost-1-1/"><b>Next Chapter</b></a>')).toMatchObject({ label: 'Next Chapter', sure: true });
    expect(find('<a href="/read/glass-5.html">Next: Chapter 4 (continued)</a>')).toMatchObject({ page: true });
    expect(find('<a href="/read/glass-6.html">Next: Chapter 5</a>').page).toBeUndefined();
  });

  it('not to the comments’ next page, and says so when Next is the next chapter', () => {
    const m = find('<a href="/c/6">Next chapter</a> <div class="comments"><a href="?page=2">Next page</a></div> <a href="/c/5?cpage=2#comments">Next page</a>');
    expect(m.label).toBe('Next chapter');
    expect(m.page).toBeUndefined();
    expect(find('<a href="/c/6">Next</a>').page).toBeUndefined();
  });

  const capture = async () => {
    posted = [];
    (0, eval)(clipScript('n', undefined, { quietMs: 20, maxWaitMs: 500, maxFillMs: 1500 }));
    for (let i = 0; i < 300 && !posted.length; i++) await new Promise((r) => setTimeout(r, 10));
    return JSON.parse(posted[0]);
  };
  /** Paragraphs with room for a line and no text; `fill` runs when the page is scrolled to one. */
  const lazy = (fill: (p: HTMLElement, i: number) => void) => {
    document.body.innerHTML = `<article><p>START ${LOREM}</p>${'<p class="l"></p>'.repeat(6)}</article>`;
    window.scrollTo = jest.fn() as never;
    document.querySelectorAll<HTMLElement>('.l').forEach((p, i) => {
      p.getBoundingClientRect = () => ({ height: 90, width: 300, top: 0 }) as DOMRect;
      p.scrollIntoView = () => fill(p, i);
    });
  };

  it('fills in paragraphs that wait to be scrolled to, and goes back to where it was', async () => {
    lazy((p, i) => void (p.textContent = `LATE ${i}`));
    const m = await capture();
    for (let i = 0; i < 6; i++) expect(m.html).toContain(`LATE ${i}`);
    expect(m.blank).toBeUndefined();
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'instant' });
  });

  it('says how many stayed empty, and takes gaps that never fill for gaps', async () => {
    lazy((p, i) => i < 4 && void (p.textContent = `LATE ${i}`));
    expect((await capture()).blank).toBe(2);
    lazy(() => {});
    expect((await capture()).blank).toBeUndefined();
  }, 15_000);
});

describe('a run over chapters in pages', () => {
  const KEY = 'local:p' as StoryKey;
  /** `chapters` chapters of 3 pages; `from`: pages the story has already. */
  function run(o: { count: number; from?: number }) {
    const PAGES = Array.from({ length: 6 }, (_, i) => ({ n: 1 + Math.floor(i / 3), p: 1 + (i % 3) }));
    let at = o.from ? o.from - 1 : 0;
    const url = (i: number) => `https://r.example/c/${PAGES[i].n}${PAGES[i].p > 1 ? `?page=${PAGES[i].p}` : ''}`;
    const chapters: { url: string; pages: number[] }[] = o.from ? [{ url: url(0), pages: [1, 2, 3] }] : [];
    let lastUrl = o.from ? url(o.from - 1) : 'https://r.example/old';
    let clock = 0;
    const probe = () => ({ url: url(at), found: at < 5, page: PAGES[at].p < 3, fp: `${at}`, lock: [] });
    const deps: AutoClipDeps = {
      page: {
        state: () => ({ url: url(at), loading: false }),
        probe: async () => probe(),
        press: async () => {
          const p = { ...probe(), pressed: at < 5 };
          if (at < 5) at++;
          return p;
        },
        capture: async () => {
          const { n, p } = PAGES[at];
          const last = chapters[chapters.length - 1];
          const have = last?.url === url((n - 1) * 3) && last.pages.includes(p);
          const book: ImportedBook = { kind: 'html', title: 'Tale', authors: [], words: 90, images: [], warnings: [], chapters: [{ title: `Chapter ${n}`, html: `<p>${n}.${p}</p>`, words: 90 }], ...(p > 1 ? { nextPage: true } : {}), ...(have ? { already: { chapters: [`Chapter ${n}`], words: 90, all: true } } : {}) };
          return { book, url: url(at) };
        },
      },
      story: () => ({ key: KEY, title: 'Tale', chapters: chapters.length, lastUrl }),
      saved: () => async (back) => {
        const c = chapters[chapters.length - 1 - back];
        return c && { title: 'x', html: '', url: c.url };
      },
      findClipped: (u) => {
        const i = chapters.findIndex((c) => c.url === u);
        return i < 0 ? undefined : { title: 'Tale', chapter: i + 1 };
      },
      append: async (_k, b, u) => {
        lastUrl = u;
        return chapters.push({ url: u, pages: [Number(b.chapters[0].html.match(/\.(\d)/)![1])] });
      },
      extend: async (_k, b, u) => {
        lastUrl = u!;
        chapters[chapters.length - 1].pages.push(Number(b.chapters[0].html.match(/\.(\d)/)![1]));
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        await new Promise((r) => setTimeout(r, 0));
      },
      random: () => 0,
      onChange: () => {},
    };
    const r = new AutoClip(deps, { key: KEY, count: o.count, pace: 'quick', background: true });
    return r.start().then(() => ({ chapters, status: r.current, at, clock }));
  }

  it('puts each chapter’s pages together, and stops at a chapter’s end', async () => {
    expect((await run({ count: 50 })).chapters.map((c) => c.pages)).toEqual([[1, 2, 3], [1, 2, 3]]);
    const one = await run({ count: 1 });
    expect(one.chapters.map((c) => c.pages)).toEqual([[1, 2, 3]]);
    expect(one.at).toBe(2);
    expect(one.status).toMatchObject({ state: 'finished', saved: 1 });
  });

  it('goes on from a chapter’s first page without saving its other pages again', async () => {
    const r = await run({ count: 50, from: 1 });
    expect(r.chapters.map((c) => c.pages)).toEqual([[1, 2, 3], [1, 2, 3]]);
  });
});
