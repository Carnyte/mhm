// The app's clip runner driving a page in Chromium: the real capture, Next and scrolling scripts injected as the app's
// browsers do, chapters kept in memory. Used on made-up sites (scripts/clip-check.ts, a virtual clock) and on live
// ones (browse.ts, the real clock at the app's own pace).

import type { BrowserContext, Page } from 'playwright-core';
import { AutoClip, type AutoClipPage, type AutoClipStatus } from '../../src/features/autoClip';
import type { ClipPace } from '../../src/features/clipPace';
import type { ImportedBook } from '../../src/import/types';
import { clipPage } from '../../src/net/clipPage';
import { NEXT_MESSAGE, reportNextScript } from '../../src/net/nextScript';
import type { StoryKey } from '../../src/sources/keys';
import { pageTextScript, toPageText, type PageText } from './pageText';

/** On a live site: real time. */
export interface Live {
  pace: ClipPace;
}

export interface Driven {
  status: AutoClipStatus;
  /** "Story / Chapter", in order. */
  saved: string[];
  text: string[];
  urls: string[];
  waits: number;
  /** The page's visible text after every capture. */
  pages: PageText[];
  /** Live runs: the Next finder's report on the first page (labels only). */
  controls?: Record<string, unknown>;
}

/** The app's WebView bridge, as the page sees it (a string: tsx would add helpers to a function). */
export const STUB = 'window.ReactNativeWebView = { postMessage: function (s) { window.__clipPost(s); } };';

/** The runner on a real page: the app's scripts injected as web.tsx does, saving into memory. */
export async function runOn(ctx: BrowserContext, url: string, count: number, background = false, resume?: { chapters: number; lastTitle: string }, live?: Live): Promise<Driven> {
  const page: Page = await ctx.newPage();
  const posts: Record<string, unknown>[] = [];
  await page.exposeFunction('__clipPost', (s: string) => void posts.push(JSON.parse(s)));
  await page.addInitScript(STUB);
  let loading = false;
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loading = true;
  });
  page.on('load', () => (loading = false));
  let error: { url: string; code: number } | undefined;
  page.on('response', (r) => {
    if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) error = r.status() >= 400 ? { url: r.url(), code: r.status() } : undefined;
  });
  await page.goto(url, { waitUntil: 'load', timeout: 60_000 }).catch((e) => {
    if (!live) throw e;
  });
  let seq = 0;
  const ask = async (_type: string, script: (nonce: string) => string, ms = live ? 15_000 : 5000): Promise<Record<string, unknown>> => {
    const nonce = `n${++seq}`;
    await page.evaluate(script(nonce)).catch((e) => process.env.CLIP_DEBUG && console.log(url, String(e).slice(0, 300)));
    for (let i = 0; i < ms / 25; i++) {
      const m = posts.find((p) => p.nonce === nonce);
      if (m) return m;
      await page.waitForTimeout(25);
    }
    throw new Error('The page didn’t answer.');
  };
  // The scripts and parsing exactly as the app's two browsers use them.
  const app = clipPage(ask);
  // As the real test's copy of the app does (scripts/real-clip/app/clipPage.ts): what the page shows, after every capture.
  const pages: PageText[] = [];
  const pageApi: AutoClipPage = {
    ...app,
    capture: async (part, was) => {
      try {
        return await app.capture(part, was);
      } finally {
        const t = toPageText(await ask(NEXT_MESSAGE, pageTextScript));
        if (t) pages.push(t);
        if (live) controls ??= await ask(NEXT_MESSAGE, reportNextScript);
      }
    },
    state: () => ({ url: page.url(), loading, error }),
    reload: async () => void (await page.reload({ waitUntil: 'load', timeout: 30_000 }).catch(() => {})),
  };
  const key = 'local:check' as StoryKey;
  // A background run starts with no story: its first page makes one.
  let made = !background || !!resume;
  let chapters = resume?.chapters ?? 0;
  const text: string[] = [];
  const urls: string[] = [];
  const keep = (book: ImportedBook, at: string) => {
    for (const c of book.chapters) {
      saved.push(`${book.title} / ${c.title}`);
      text.push(c.html);
      urls.push(at);
    }
  };
  const saved: string[] = [];
  let clock = Date.now();
  let controls: Record<string, unknown> | undefined;
  // The longest a page was looked at for the next chapter to show.
  let waits = 0;
  let loadingSince = 0;
  const run = new AutoClip(
    {
      page: pageApi,
      story: () => (made ? { key, title: 'Checked story', chapters, lastUrl: resume ? url : 'https://elsewhere.example/', lastTitle: resume?.lastTitle } : undefined),
      create: async (book, at) => {
        made = true;
        keep(book, at);
        chapters = book.chapters.length;
        return key;
      },
      findClipped: () => undefined,
      saved: () => async (back) => (back >= saved.length ? undefined : { title: saved[saved.length - 1 - back].split(' / ')[1], html: text[text.length - 1 - back], url: urls[urls.length - 1 - back] }),
      extend: async (_k, book) => {
        text[text.length - 1] += book.chapters.map((c) => c.html).join('');
      },
      append: async (_k, book, at) => {
        keep(book, at);
        chapters += book.chapters.length;
        return chapters - book.chapters.length + 1;
      },
      // Virtual time for the pace; the page gets real time to load and render.
      now: () => (live ? Date.now() : clock),
      sleep: async (ms) => {
        if (live) return page.waitForTimeout(ms);
        clock += ms;
        await page.waitForTimeout(60);
      },
      random: () => (live ? Math.random() : 0),
      onChange: (s) => {
        const loading = s.state === 'running' && s.phase === 'loading';
        if (loading) loadingSince ||= clock;
        else if (loadingSince) {
          if (s.state === 'running') waits = Math.max(waits, clock - loadingSince);
          loadingSince = 0;
        }
      },
    },
    { key: background && !resume ? undefined : key, count, pace: live?.pace ?? 'quick', background },
  );
  void run.start();
  const looks = live ? count * 1500 : 1800;
  for (let i = 0; i < looks && (run.current.state === 'running' || !run.current.state); i++) await page.waitForTimeout(50);
  const status = run.current;
  run.stop();
  await ctx.close();
  return { status, saved, text, urls, waits, pages, controls };
}
