// A first look at live sites without the Mac: the app's own scripts and runner in Chromium, a few chapters each, compared
// with what the pages showed. It isn't the app (WebKit, its storage, its hidden browser): a site counts as supported only
// after run.mjs. Good for finding what's odd about a site before that.
//
//   npx tsx scripts/real-clip/browse.ts [--chapters 4] [--pace gentle] [--show] [--outline] <chapter's https link> …
//
// Its limits are in the code: the site's robots.txt is asked first, with its rules for any agent and for Claude's; at most 5
// chapters a site, one page at a time, at the app's reading pace (gentle where robots.txt wants 10 s or more); a lock, login or
// human check ends it; the browser says what it is. Text stays in memory and is never written; --show prints first words.
// Not for sites whose terms or rules say no (docs/clipping/p-clip4.md, "Sites left alone").

import { existsSync } from 'node:fs';
import { chapterPrint, checkChapters } from '../../src/features/clipCheck';
import type { ClipPace } from '../../src/features/clipPace';
import { compareRun, verdict } from './compare';
import { runOn } from './drive';
import { outline, type PageText } from './pageText';
import { robotsAllow } from './robots';

const MAX = 5;

async function main() {
  const args = process.argv.slice(2);
  const take = (name: string) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const chapters = Math.min(MAX, Math.max(1, Number(take('--chapters')) || 4));
  const asked = take('--pace') as ClipPace | undefined;
  const flag = (name: string) => args.includes(name);
  const urls = args.filter((a) => /^https:\/\//.test(a));
  if (!urls.length) throw new Error('Give a chapter’s https link.');
  if (new Set(urls.map((u) => new URL(u).host)).size !== urls.length) throw new Error('One link a site.');
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROMIUM_PATH || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find((p) => existsSync(p));
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const browser = await chromium.launch({ headless: true, executablePath, proxy });
  let bad = false;
  try {
    // Different sites side by side; each site one page at a time.
    const said = await Promise.all(
      urls.map(async (url) => {
        const robots = await fetch(new URL('/robots.txt', url)).then(async (r) => ({ status: r.status, text: r.ok ? await r.text() : '' }));
        if (robots.status >= 400 && robots.status !== 404) return `${url}\nLEFT ALONE: it answers ${robots.status} for its robots.txt.`;
        const rule = robotsAllow(robots.text, url);
        if (!rule.ok) return `${url}\nLEFT ALONE: its robots.txt says no (${rule.why}).`;
        const pace: ClipPace = rule.delay >= 10 ? 'gentle' : (asked ?? 'normal');
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        const x = await runOn(ctx, url, chapters, true, undefined, { pace });
        const saved = x.saved.map((t, i) => ({ title: t.slice(t.indexOf(' / ') + 3), html: x.text[i], url: x.urls[i] }));
        const r = compareRun(saved, x.pages, chapters);
        const odd = checkChapters(saved.map((c) => chapterPrint(c.title, c.html)));
        const good = r.ok && x.status.state === 'finished';
        if (!good) bad = true;
        const chars = (p: PageText) => p.blocks.reduce((n, b) => n + b[1].length, 0);
        const { label, page, report, lock, disabled } = (x.controls ?? {}) as Record<string, unknown>;
        return [
          `${url} · ${pace} pace`,
          `“${x.saved[0]?.split(' / ')[0] ?? '(nothing saved)'}” · ${'message' in x.status ? x.status.message : x.status.state}`,
          verdict(r, flag('--show')),
          `The app’s own check: ${odd.length ? odd.map((d) => `\n  ${d.chapter}. ${d.text}`).join('') : 'nothing odd'}`,
          `Next: ${JSON.stringify({ label, page, disabled, lock, others: (report as { label: string }[] | undefined)?.slice(0, 5) })}`,
          // A page with next to nothing on it: where it was, and how it's built.
          ...(flag('--outline') ? x.pages.filter((p) => chars(p) < 6000).slice(-1).map((p) => `Thin page ${p.url}\n${outline(p)}`) : []),
          ...(flag('--outline') && x.pages.length ? [outline(x.pages.reduce((a, b) => (chars(b) > chars(a) ? b : a)))] : []),
        ].join('\n');
      }),
    );
    console.log(said.join('\n\n'));
  } finally {
    await browser.close();
  }
  process.exit(bad ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
