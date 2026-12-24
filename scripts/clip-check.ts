// Runs "Clip this page"'s capture script (src/net/clipScript.ts) in a real browser engine
// (headless Chromium via playwright-core) on synthetic pages, then the app's parseClip on what it
// posts. jsdom (the unit tests) has no checkVisibility and only some of CSS; this checks the
// script where the CSS cascade, checkVisibility, MutationObserver and inert template documents
// are real. No network: the pages are set from strings.
//
// Then "Clip the next chapters" (src/features/autoClip.ts) drives the real capture and Next scripts
// on three synthetic sites served by the check itself (no network): a reader that swaps chapters in
// place on a Next button and then shows a locked episode, a plain site with rel=next links, and a
// site whose third page is a bot check. The runner's clock is virtual (pages load for real).
//
// And Clip tapped by hand on readers that add chapters to the same page: each clip is the new chapter alone.
//
// Usage: npx tsx scripts/clip-check.ts   (set CHROMIUM_PATH if Chromium isn't found; CLIP_DUMP=<file>
// writes the captured page there, outside the repo)

import { existsSync, writeFileSync } from 'fs';
import type { BrowserContext, Page } from 'playwright-core';
import { AutoClip, MESSAGES, type AutoClipPage, type AutoClipStatus } from '../src/features/autoClip';
import { chapterPrint, checkChapters } from '../src/features/clipCheck';
import { parseClip } from '../src/import/clip';
import { clipPage } from '../src/net/clipPage';
import { clipScript } from '../src/net/clipScript';
import type { ImportedBook } from '../src/import/types';
import { NEXT_MESSAGE } from '../src/net/nextScript';
import type { StoryKey } from '../src/sources/keys';
import { compareRun, verdict } from './real-clip/compare';
import { pageTextScript, toPageText, type PageText } from './real-clip/pageText';

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua';

const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Glass Orchard - Chapter 4 | Example Reads</title>
<meta property="og:site_name" content="Example Reads"><meta name="csrf-token" content="META-SECRET">
<style>
  .decoy { display: none } .ghost { visibility: hidden } .clear { opacity: 0 } .cv { content-visibility: hidden }
  .wrap { display: contents } .shown { visibility: visible }
  nav a { margin: 4px }
</style>
<script id="__NUXT_DATA__" type="application/json">[{"_t":"TICKET-SECRET","signed_key":"KEY-SECRET"}]</script>
</head><body>
<nav class="menu"><a href="/home?session=LINK-SECRET">Home</a> <a href="/rank">Rankings</a> <a href="/login">Log in</a></nav>
<form id="aspnetForm" action="/page"><input type="hidden" name="__VIEWSTATE" value="FORM-SECRET">
<main><article class="chapter-content">
  <h1>Chapter 4</h1>
  ${Array.from({ length: 6 }, (_, i) => `<p>Paragraph ${i} ${LOREM}. ${LOREM}.</p>`).join('\n  ')}
  <p class="decoy">DECOY-DISPLAY</p>
  <p class="ghost">DECOY-VISIBILITY</p>
  <div class="ghost"><p class="shown">Shown inside a hidden box.</p></div>
  <p class="clear">DECOY-OPACITY</p>
  <div class="cv"><p>DECOY-CONTENT-VISIBILITY</p></div>
  <div class="wrap"><p>Kept in display contents.</p></div>
  <details><summary>Author's note</summary><p>Folded note text.</p></details>
  <p>The <a href="https://cdn.example/x?Signature=HREF-SECRET">old door</a> and a note<a href="#n1">1</a>.
     <img src="https://cdn.example/x.jpg?Signature=IMG-SECRET" alt="door"></p>
  <p id="later">Loading the rest…</p>
</article></main></form>
<footer class="site-footer">Copyright Example Reads</footer>
<script>setTimeout(function () { document.getElementById('later').textContent = 'The text the reader script put in later.'; }, 400);</script>
</body></html>`;

/** The app's WebView bridge, as the page sees it (a string: tsx would add helpers to a function). */
const STUB = 'window.ReactNativeWebView = { postMessage: function (s) { window.__clipPost(s); } };';

const results: { name: string; ok: boolean; detail?: string }[] = [];

const paras = (tag: string) => Array.from({ length: 6 }, (_, i) => `<p>${tag} paragraph ${i} ${LOREM}.</p>`).join('');

/** A reader that swaps chapters in place (no address change) on its Next button; episode 4 is locked. */
const SPA = `<!DOCTYPE html><html lang="en"><head><title>Glass Orchard - Chapter 1 | Example Reads</title><meta property="og:site_name" content="Example Reads"></head><body>
<header><a href="/shop">Buy coins</a> <a href="/premium">Premium</a></header>
<main><h1 id="t">Chapter 1</h1><div id="text">${paras('C1')}</div></main>
<div class="viewer-nav"><button id="prev">Previous</button> <button id="next">Next episode</button></div>
<section id="comments"><a href="/comments?page=2" rel="next">Next page</a></section>
<script>
var n = 1;
var lorem = ${JSON.stringify(LOREM)};
function show() {
  document.title = 'Glass Orchard - Chapter ' + n + ' | Example Reads';
  document.getElementById('t').textContent = 'Chapter ' + n;
  var t = document.getElementById('text');
  if (n < 4) { var h = ''; for (var i = 0; i < 6; i++) h += '<p>C' + n + ' paragraph ' + i + ' ' + lorem + '.</p>'; t.innerHTML = h; }
  else t.innerHTML = '<div class="episode-paywall"><p>This episode is locked.</p><button>Unlock this episode (5 coins)</button></div>';
}
document.getElementById('next').addEventListener('click', function () {
  document.getElementById('text').innerHTML = '<p>Loading…</p>';
  setTimeout(function () { n++; show(); }, 300);
});
</script></body></html>`;

/** A plain site: one page per chapter, rel=next in the head and a "Next ›" link; the third is the last. */
const staticPage = (n: number, last: number) => `<!DOCTYPE html><html lang="en"><head><title>Iron Harbour - Chapter ${n}</title>
${n < last ? `<link rel="next" href="/s/${n + 1}">` : ''}</head><body>
<nav class="menu"><a href="/">Home</a> <a href="/list">All stories</a></nav>
<article><h1>Chapter ${n}</h1>${paras(`S${n}`)}</article>
<div class="pager"><a href="/s/${n - 1}">‹ Previous</a> ${n < last ? `<a href="/s/${n + 1}">Next ›</a>` : '<span class="disabled">Next ›</span>'}</div>
</body></html>`;

/** Chapters, then a bot check where the third chapter should be. */
const cfPage = (n: number) =>
  n === 3
    ? `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><div id="challenge-stage"><p>Checking if the site connection is secure</p></div></body></html>`
    : `<!DOCTYPE html><html lang="en"><head><title>Salt Road - Chapter ${n}</title></head><body><article><h1>Chapter ${n}</h1>${paras(`F${n}`)}</article><p><a href="/cf/${n + 1}">Next chapter</a></p></body></html>`;

/**
 * Readers without a Next: the following chapter is added to the page as you scroll.
 * 'address': each chapter in a block of its own, its title in a plain <div>, the address and title
 * follow what's on screen, chapter 4 is locked, and a carousel has a "Next" of its own that does nothing.
 * 'box': the text scrolls in a box, the address never changes, each chapter comes in two pieces into the
 * same element, and after the third come recommendations.
 */
const scrollPage = (kind: 'address' | 'box') => `<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Paper Lanterns - Chapter 1: First | Example Reads</title><meta property="og:site_name" content="Example Reads"><meta property="og:title" content="Paper Lanterns - Chapter 1: First">
<style>body { margin: 0 } p { font-size: 18px; line-height: 1.7 } .bar { display: none } ${kind === 'box' ? '#box { height: 80vh; overflow-y: auto }' : ''}</style></head><body>
<div class="top">Paper Lanterns</div><div class="bar"><a href="/x">Contents</a></div>
<div id="box"><div id="text"></div></div>
<script>
var kind = '${kind}', lorem = ${JSON.stringify(LOREM)}, NAMES = ['', 'First', 'Second', 'Third', 'Fourth'];
var box = document.getElementById('box'), text = document.getElementById('text'), n = 0, piece = 0, busy = false, done = false;
function p(i, from, to) { var h = ''; for (var k = from; k < to; k++) h += '<p>L' + i + ' paragraph ' + k + ' ' + lorem + '. ' + lorem + '.</p>'; return h; }
function add() {
  if (kind === 'address') {
    n++;
    var d = document.createElement('div'); d.className = 'cha'; d.setAttribute('data-n', n);
    d.innerHTML = '<div class="tit">Chapter ' + n + ': ' + NAMES[n] + '</div>' + (n < 4
      ? '<div class="words">' + p(n, 0, 14) + '</div>' + (n === 1 ? '<div class="carousel"><button class="slick-next">Next</button></div>' : '')
      : '<div class="words _lock">' + p(n, 0, 2) + '<div class="lock-box"><button>Unlock this chapter (8 coins)</button></div></div>');
    text.appendChild(d);
    done = n >= 4;
  } else {
    if (!piece) { n++; text.insertAdjacentHTML('beforeend', '<h2>Chapter ' + n + ': ' + NAMES[n] + '</h2>' + p(n, 0, 8)); piece = 1; }
    else { text.insertAdjacentHTML('beforeend', p(n, 8, 14)); piece = 0; }
    if (n === 3 && !piece) done = 'last';
  }
}
function check() {
  var left = kind === 'box' ? box.scrollHeight - box.clientHeight - box.scrollTop : document.documentElement.scrollHeight - innerHeight - pageYOffset;
  if (kind === 'address') {
    var cur = 1; document.querySelectorAll('.cha').forEach(function (d) { if (d.getBoundingClientRect().top < innerHeight / 2) cur = d.getAttribute('data-n'); });
    if (location.pathname !== '/scroll/' + cur) { history.replaceState(null, '', '/scroll/' + cur); document.title = 'Paper Lanterns - Chapter ' + cur + ': ' + NAMES[cur] + ' | Example Reads'; }
  }
  if (left > 300 || busy || done === true) return;
  if (done === 'last') {
    done = true;
    box.insertAdjacentHTML('beforeend', '<div class="more-like"><h3>You may also like</h3><div>' + Array(6).join('<p>JUNK ' + lorem + '</p>') + '</div></div>');
    return;
  }
  busy = true; setTimeout(function () { add(); busy = false; }, 400);
}
add(); if (kind === 'box') { add(); }
(kind === 'box' ? box : window).addEventListener('scroll', check);
</script></body></html>`;

/**
 * Built like m.webnovel.com as seen on 2026-12-23 (its shapes, our text): the title is "Story Chapter N - Name - Site"
 * with nothing between the story and the chapter, headings have no number, Next is a link that puts the
 * following chapter under this one without moving there, the address and title follow only on scrolling, boxes with a
 * comment count and an app advert come in late between chapters, a chapter opens with the last line of the one before,
 * and a screen-reader line repeats the title. Chapters 3 to 7; there's no Next at the last.
 */
const underPage = () => `<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Paper Lanterns Chapter 3 - Third - Example Reads</title><meta property="og:site_name" content="Example Reads">
<style>body { margin: 0 } p { font-size: 18px; line-height: 1.7 }</style></head><body><div id="root"><div class="top"><button>open app</button></div><div class="pr" id="list"></div><div style="position:fixed;left:0;right:0;bottom:0;background:#fff"><h2>Enjoy this book so far?</h2><h2>Sign in to find out more.</h2></div><a class="next_chapter_wrap" id="next" href="/under/4">NEXT CHAPTER</a></div>
<p role="alert" id="say" style="border:0;clip:rect(0px,0px,0px,0px);height:1px;margin:-1px;overflow:hidden;padding:0;position:absolute;width:1px;white-space:nowrap">Paper Lanterns Chapter 3 - Third - Example Reads</p>
<script>
var lorem = ${JSON.stringify(LOREM)}, PARAS = [0, 0, 0, 14, 20, 12, 12, 12], NAMES = ['', '', '', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'], n = 2, list = document.getElementById('list'), next = document.getElementById('next');
function line(i) { return '<p>[You have found the lantern of chapter ' + i + ' at the end of the road.]</p>'; }
function add() {
  n++;
  var h = ''; for (var k = 0; k < PARAS[n]; k++) h += '<p>L' + n + ' paragraph ' + k + ' ' + lorem + '. ' + lorem + '.</p>';
  var d = document.createElement('div'); d.className = 'chap'; d.setAttribute('data-n', n);
  d.innerHTML = '<div class="lazy"></div><div class="title_container"><h1 class="chapter_title">' + NAMES[n] + '</h1></div><div class="content" id="content-' + n + '">' + (n > 3 ? line(n - 1) : '') + h + line(n) + '</div><div class="lazy end"></div>';
  list.appendChild(d);
  next.setAttribute('href', '/under/' + (n + 1));
  if (n >= 7) next.remove();
}
next.addEventListener('click', function (e) { e.preventDefault(); setTimeout(add, 300); });
addEventListener('scroll', function () {
  var cur = 3;
  document.querySelectorAll('.chap').forEach(function (d) {
    var r = d.getBoundingClientRect();
    if (r.top < innerHeight / 2) cur = d.getAttribute('data-n');
    var e = d.querySelector('.end');
    if (r.bottom < innerHeight * 2 && !e.textContent) e.innerHTML = '<div class="wrapper"><a title="comments" href="#c"><span>354</span><span>Comments</span></a></div><div class="author"><p>Download the app for greater interaction!</p><p>You can talk to the writer there and support the story too.</p><p>PenName</p></div>';
  });
  if (location.pathname !== '/under/' + cur) { history.replaceState(null, '', '/under/' + cur); document.title = 'Paper Lanterns Chapter ' + cur + ' - ' + NAMES[cur] + ' - Example Reads'; document.getElementById('say').textContent = document.title; }
});
add();
</script></body></html>`;

/**
 * One chapter over three pages (?page=2). 'both': "Next page" and "Next chapter" stand side by side on every page, the title
 * stays the chapter's. 'turn': only "Next" until the chapter's last page, the title counts the pages. Two chapters.
 */
const pagedPage = (kind: 'both' | 'turn', n: number, page: number) => {
  const to = (label: string, href: string) => `<a href="${href}">${label}</a>`;
  const next = page < 3 ? `/${kind}/${n}?page=${page + 1}` : n < 2 ? `/${kind}/${n + 1}` : '';
  const chapter = n < 2 ? to('Next chapter', `/${kind}/${n + 1}`) : '';
  return `<!DOCTYPE html><html lang="en"><head><title>Tin Compass - Chapter ${n}: Part ${n}${kind === 'turn' && page > 1 ? ` (Page ${page} of 3)` : ''}</title></head><body>
<article><h1>Chapter ${n}: Part ${n}</h1>${Array.from({ length: 6 }, (_, i) => `<p>G${n} paragraph ${(page - 1) * 6 + i} ${LOREM}.</p>`).join('')}</article>
<div class="pager">${kind === 'both' ? `${page < 3 ? to('Next page', `/${kind}/${n}?page=${page + 1}`) : ''} ${[1, 2, 3].map((p) => to(String(p), `/${kind}/${n}?page=${p}`)).join(' ')} ${chapter}` : next ? to('Next', next) : ''}</div></body></html>`;
};

/** One page per chapter, each paragraph put in only when it's nearly on screen. */
const lazyPage = (n: number) => `<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Moth Garden - Chapter ${n}</title><style>p { min-height: 90px; font-size: 18px }</style></head><body>
<article><h1>Chapter ${n}</h1><div class="text">${Array.from({ length: 30 }, (_, i) => `<p data-i="${i}"></p>`).join('')}</div></article>
${n < 2 ? `<a href="/lazy/${n + 1}">Next chapter</a>` : ''}
<script>var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && !e.target.textContent) e.target.textContent = 'Z${n} paragraph ' + e.target.getAttribute('data-i') + ' ${LOREM}.'; }); }, { rootMargin: '200px' });
document.querySelectorAll('p').forEach(function (p) { io.observe(p); });</script></body></html>`;

/**
 * One page per chapter, three chapters, each with one thing that makes it hard:
 * 'list': no Next, only the story's chapter list with this chapter marked; 'pick': only a <select> of chapters; 'icon': Next is an
 * arrow drawing without any label; 'div': Next is a <div> with a listener; 'fade': paragraphs are see-through until scrolled
 * to; 'window': only the paragraphs near the screen are in the page, the others are taken out again; 'teaser': chapter 3
 * shows two paragraphs and a notice to subscribe; 'paid': chapter 3 has a price in the chapter list, the only way on.
 */
const HARD = ['list', 'pick', 'icon', 'div', 'fade', 'window', 'teaser', 'paid'] as const;
type Hard = (typeof HARD)[number];
const hardPage = (kind: Hard, n: number) => {
  const on = n < 3 ? `/${kind}/${n + 1}` : '';
  const para = (i: number) => `<p data-i="${i}">H${n} paragraph ${i} ${LOREM}. ${LOREM}.</p>`;
  const all = Array.from({ length: 30 }, (_, i) => para(i));
  const names = ['', 'One', 'Two', 'Three'];
  const next: Record<Hard, string> = {
    list: `<div class="toc"><h3>Chapters</h3><ul>${[1, 2, 3].map((k) => `<li${k === n ? ' class="active"' : ''}><a href="/list/${k}">Chapter ${k}: ${names[k]}</a></li>`).join('')}</ul></div>`,
    pick: `<select id="jump" onchange="location.href = this.value">${[1, 2, 3].map((k) => `<option value="/pick/${k}"${k === n ? ' selected' : ''}>Chapter ${k}: ${names[k]}</option>`).join('')}</select>`,
    icon: `<div class="tools">${n > 1 ? `<a class="arrow" href="/icon/${n - 1}"><svg width="20" height="20"><path d="M15 5l-7 7 7 7"/></svg></a>` : ''}<a class="arrow" href="/icon"><svg width="20" height="20"><path d="M3 3h9"/></svg></a>${on ? `<a class="arrow" href="${on}"><svg width="20" height="20"><path d="M5 5l7 7-7 7"/></svg></a>` : ''}</div>`,
    div: on ? `<div class="bar"><div class="c1x" id="go" style="cursor:pointer"><span>Next</span></div></div><script>document.getElementById('go').addEventListener('click', function () { location.href = '${on}'; });</script>` : '',
    fade: on ? `<a href="${on}">Next chapter</a>` : '',
    window: on ? `<a href="${on}">Next chapter</a>` : '',
    teaser: on ? `<a href="${on}">Next chapter</a>` : '',
    paid: `<ul>${[1, 2, 3].map((k) => `<li><a href="/paid/${k}">Chapter ${k}: ${names[k]}</a>${k === 3 ? ' <span>12 coins</span>' : ''}</li>`).join('')}</ul>`,
  };
  const text = kind === 'window' ? '' : kind === 'teaser' && n === 3 ? `${para(0)}${para(1)}<div class="gate"><p>The rest of this chapter is for members only.</p><a href="/join">Become a member</a></div>` : all.join('');
  const script =
    kind === 'fade'
      ? `var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) e.target.classList.add('in'); }); }); document.querySelectorAll('.text p').forEach(function (p) { io.observe(p); });`
      : kind === 'window'
        ? `var ALL = ${JSON.stringify(all)}, H = 150, box = document.querySelector('.text'); box.style.cssText = 'position:relative;height:' + ALL.length * H + 'px';
function draw() { var from = Math.max(0, Math.floor((pageYOffset - box.offsetTop) / H) - 2), to = Math.min(ALL.length, from + Math.ceil(innerHeight / H) + 4); box.innerHTML = ALL.slice(from, to).join(''); Array.prototype.forEach.call(box.children, function (p, k) { p.style.cssText = 'position:absolute;margin:0;overflow:hidden;height:' + H + 'px;top:' + (from + k) * H + 'px'; }); }
addEventListener('scroll', draw); draw();`
        : '';
  return `<!DOCTYPE html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fern Hollow - Chapter ${n}: ${names[n]}</title><style>p { font-size: 18px } ${kind === 'fade' ? '.text p { opacity: 0; transition: opacity .3s } .text p.in { opacity: 1 }' : ''}</style></head><body>
<article><h1>Chapter ${n}: ${names[n]}</h1><div class="text">${text}</div></article>${next[kind]}<script>${script}</script></body></html>`;
};

/** The runner on a real page: the app's scripts injected as web.tsx does, saving into memory. */
async function runOn(ctx: BrowserContext, url: string, count: number, background = false, resume?: { chapters: number; lastTitle: string }): Promise<{ status: AutoClipStatus; saved: string[]; text: string[]; urls: string[]; waits: number; pages: PageText[] }> {
  const page: Page = await ctx.newPage();
  const posts: Record<string, unknown>[] = [];
  await page.exposeFunction('__clipPost', (s: string) => void posts.push(JSON.parse(s)));
  await page.addInitScript(STUB);
  let loading = false;
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loading = true;
  });
  page.on('load', () => (loading = false));
  await page.goto(url, { waitUntil: 'load' });
  let seq = 0;
  const ask = async (_type: string, script: (nonce: string) => string, ms = 5000): Promise<Record<string, unknown>> => {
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
      }
    },
    state: () => ({ url: page.url(), loading }),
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
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
        await page.waitForTimeout(60);
      },
      random: () => 0,
      onChange: (s) => {
        const loading = s.state === 'running' && s.phase === 'loading';
        if (loading) loadingSince ||= clock;
        else if (loadingSince) {
          if (s.state === 'running') waits = Math.max(waits, clock - loadingSince);
          loadingSince = 0;
        }
      },
    },
    { key: background && !resume ? undefined : key, count, pace: 'quick', background },
  );
  void run.start();
  for (let i = 0; i < 1800 && (run.current.state === 'running' || !run.current.state); i++) await page.waitForTimeout(50);
  const status = run.current;
  run.stop();
  await ctx.close();
  return { status, saved, text, urls, waits, pages };
}

/**
 * Clip tapped by hand: chapter 1, then again after scrolling on oneself (the site draws its text anew
 * meanwhile, when `redraw`), leaving out what was saved as the browser screen does.
 */
async function byHand(ctx: BrowserContext, url: string, redraw: boolean): Promise<{ first: ImportedBook; again: ImportedBook; second: ImportedBook }> {
  const page = await ctx.newPage();
  const posts: Record<string, unknown>[] = [];
  await page.exposeFunction('__clipPost', (s: string) => void posts.push(JSON.parse(s)));
  await page.addInitScript(STUB);
  await page.goto(url, { waitUntil: 'load' });
  let seq = 0;
  const api = clipPage(async (_type, script) => {
    const nonce = `h${++seq}`;
    await page.evaluate(script(nonce));
    for (let i = 0; i < 300; i++) {
      const m = posts.find((p) => p.nonce === nonce);
      if (m) return m;
      await page.waitForTimeout(25);
    }
    throw new Error('The page didn’t answer.');
  });
  const { book: first, url: at } = await api.capture();
  const saved = async (back: number) => (back ? undefined : { title: first.chapters[0].title, html: first.chapters[0].html, url: at });
  const again = (await api.capture(undefined, saved)).book;
  const scroll = (to: number) =>
    page.evaluate((y) => {
      const inner = document.getElementById('box')!;
      const box = inner.scrollHeight > inner.clientHeight + 50 ? inner : document.scrollingElement!;
      box.scrollTop = y < 0 ? box.scrollHeight : box.scrollTop + y;
    }, to);
  await scroll(-1);
  await page.waitForTimeout(700);
  await scroll(900);
  await page.waitForTimeout(300);
  if (redraw) await page.evaluate(() => void (document.getElementById('text')!.innerHTML += ''));
  const second = (await api.capture(undefined, saved)).book;
  await ctx.close();
  return { first, again, second };
}
const check = (name: string, ok: boolean, detail?: string) => results.push({ name, ok, detail });

async function main() {
  const { chromium } = await import('playwright-core');
  const executablePath = process.env.CHROMIUM_PATH || ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium'].find((p) => existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    // A phone-sized page, as the app's WebView shows it.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const posted: string[] = [];
    await page.exposeFunction('__clipPost', (s: string) => void posted.push(s));
    // setContent writes into the current document, so init scripts don't run: install the stub after.
    await page.setContent(PAGE, { waitUntil: 'load' });
    await page.evaluate(STUB);
    check('Chromium has checkVisibility', await page.evaluate(() => typeof Element.prototype.checkVisibility === 'function'));

    const started = Date.now();
    await page.evaluate(clipScript('n-check'));
    for (let i = 0; i < 100 && !posted.length; i++) await page.waitForTimeout(50);
    const took = Date.now() - started;
    check('posts exactly one message', posted.length === 1, `${posted.length} message(s) after ${took} ms`);
    const m = JSON.parse(posted[0] ?? '{}');
    check('message carries the nonce and the page', m.type === 'ficshelf-clip' && m.nonce === 'n-check' && typeof m.html === 'string', `type=${m.type} nonce=${m.nonce}`);
    const html: string = m.html ?? '';
    check('waits for text the page adds later', html.includes('The text the reader script put in later.'), `took ${took} ms`);
    for (const decoy of ['DECOY-DISPLAY', 'DECOY-VISIBILITY', 'DECOY-OPACITY', 'DECOY-CONTENT-VISIBILITY']) check(`drops ${decoy}`, !html.includes(decoy));
    for (const kept of ['Kept in display contents.', 'Shown inside a hidden box.', 'Folded note text.', 'Paragraph 5']) check(`keeps "${kept}"`, html.includes(kept));
    for (const secret of ['TICKET-SECRET', 'KEY-SECRET', 'META-SECRET', 'LINK-SECRET', 'FORM-SECRET', 'HREF-SECRET', 'IMG-SECRET']) check(`leaves ${secret} in the page`, !html.includes(secret));
    check('no data-fs-hidden left on the live page', (await page.evaluate(() => document.querySelectorAll('[data-fs-hidden]').length)) === 0);
    check('live page still has its decoys and scripts', await page.evaluate(() => !!document.querySelector('.decoy') && !!document.getElementById('__NUXT_DATA__')));

    if (process.env.CLIP_DUMP) writeFileSync(process.env.CLIP_DUMP, html);
    const book = await parseClip(html, 'https://reads.example.com/novel/1/chapter/4?_t=URL-SECRET', { title: m.title });
    const text = JSON.stringify(book);
    check('book title without the site', book.title === 'Glass Orchard', book.title);
    check('chapter title', book.chapters[0]?.title === 'Chapter 4', book.chapters[0]?.title);
    check('one chapter, menus and footer gone', book.chapters.length === 1 && !text.includes('Rankings') && !text.includes('Copyright Example Reads'));
    check('text only: no images, no link addresses but #notes', !/<img/.test(text) && !/href=\\"(?!#)/.test(text) && text.includes('href=\\"#n1\\"'));
    check('stored address has no ticket', book.sourceUrl === 'https://reads.example.com/novel/1/chapter/4', book.sourceUrl);
    check('words counted', book.words > 200, String(book.words));

    // A page that never stops changing is still sent, after the longest wait.
    const busy = await ctx.newPage();
    const busyPosts: string[] = [];
    await busy.exposeFunction('__clipPost', (s: string) => void busyPosts.push(s));
    await busy.setContent(`<html><body><p id="c">0</p><p>${LOREM}</p><script>var n=0;setInterval(function(){document.getElementById('c').textContent=++n},50)</script></body></html>`, { waitUntil: 'load' });
    await busy.evaluate(STUB);
    const t0 = Date.now();
    await busy.evaluate(clipScript('n-busy'));
    for (let i = 0; i < 200 && !busyPosts.length; i++) await busy.waitForTimeout(50);
    const busyMs = Date.now() - t0;
    check('a page that keeps changing is sent after about 4 s', busyPosts.length === 1 && busyMs >= 3800 && busyMs < 6000, `${busyMs} ms`);

    // "Clip the next chapters" on sites served from here.
    const newSites = async () => {
      const sites = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await sites.route('https://**/*', (route) => {
      const u = new URL(route.request().url());
      const m = u.pathname.match(/^\/(s|cf)\/(\d+)$/);
      const scroll = u.hostname === 'scroll.example.test' ? (u.pathname === '/box' ? 'box' : u.pathname === '/scroll/1' ? 'address' : null) : null;
      const paged = u.pathname.match(/^\/(both|turn)\/(\d)$/);
      const lazy = u.pathname.match(/^\/lazy\/(\d)$/);
      const hard = u.hostname === 'hard.example.test' ? u.pathname.match(/^\/([a-z]+)\/([1-3])$/) : null;
      const body = hard ? hardPage(hard[1] as Hard, Number(hard[2])) : paged ? pagedPage(paged[1] as 'both' | 'turn', Number(paged[2]), Number(u.searchParams.get('page') ?? 1)) : lazy ? lazyPage(Number(lazy[1])) : u.hostname === 'under.example.test' && u.pathname === '/under/3' ? underPage() : scroll ? scrollPage(scroll) : u.hostname === 'spa.example.test' && u.pathname === '/viewer' ? SPA : m ? (m[1] === 's' ? staticPage(Number(m[2]), 3) : cfPage(Number(m[2]))) : null;
      return body ? route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }) : route.fulfill({ status: 404, body: 'not here' });
    });
      return sites;
    };
    // Each on a page of its own, side by side (the scrolling ones wait for real).
    const [spa, plain, capped, cf, bgSpa, bgPlain, scr, fg, boxed, again, under, onward, both, turn, lazy, onlyOne, ...hard] = await Promise.all([
      runOn(await newSites(), 'https://spa.example.test/viewer', 10),
      runOn(await newSites(), 'https://static.example.test/s/1', 10),
      runOn(await newSites(), 'https://static.example.test/s/1', 2),
      runOn(await newSites(), 'https://cf.example.test/cf/1', 10),
      runOn(await newSites(), 'https://spa.example.test/viewer', 2000, true),
      runOn(await newSites(), 'https://static.example.test/s/1', 2000, true),
      runOn(await newSites(), 'https://scroll.example.test/scroll/1', 2000, true),
      runOn(await newSites(), 'https://scroll.example.test/scroll/1', 2),
      runOn(await newSites(), 'https://scroll.example.test/box', 2000, true),
      runOn(await newSites(), 'https://scroll.example.test/box', 2000, true, { chapters: 2, lastTitle: 'Chapter 2: Second' }),
      runOn(await newSites(), 'https://under.example.test/under/3', 2000, true),
      runOn(await newSites(), 'https://under.example.test/under/3', 2, true, { chapters: 1, lastTitle: 'Chapter 3 - Third' }),
      runOn(await newSites(), 'https://paged.example.test/both/1', 2000, true),
      runOn(await newSites(), 'https://paged.example.test/turn/1', 2000, true),
      runOn(await newSites(), 'https://lazy.example.test/lazy/1', 2000, true),
      runOn(await newSites(), 'https://paged.example.test/turn/1', 1),
      ...HARD.map(async (kind) => runOn(await newSites(), `https://hard.example.test/${kind}/1`, 2000, true)),
    ]);
    check('SPA reader: 3 chapters saved in order', spa.saved.join(' | ') === 'Glass Orchard / Chapter 1 | Glass Orchard / Chapter 2 | Glass Orchard / Chapter 3', spa.saved.join(' | '));
    check('SPA reader: stops at the locked episode', spa.status.state === 'paused' && spa.status.message === MESSAGES.locked, JSON.stringify({ state: spa.status.state, message: 'message' in spa.status ? spa.status.message : '' }));
    check('rel=next site: 3 chapters saved in order', plain.saved.join(' | ') === 'Iron Harbour / Chapter 1 | Iron Harbour / Chapter 2 | Iron Harbour / Chapter 3', plain.saved.join(' | '));
    check('rel=next site: stops at the last chapter', plain.status.state === 'paused' && plain.status.message === MESSAGES.last, 'message' in plain.status ? plain.status.message : plain.status.state);
    check('stops at the run’s size', capped.status.state === 'finished' && capped.saved.length === 2, 'message' in capped.status ? capped.status.message : '');
    check('bot check: 2 chapters saved, then it stops', cf.saved.length === 2 && cf.status.state === 'paused' && cf.status.message === MESSAGES.bot, `${cf.saved.length} saved; ${'message' in cf.status ? cf.status.message : cf.status.state}`);
    check('background: the first page makes the story, 3 saved, then it waits at the lock', bgSpa.saved.length === 3 && bgSpa.status.state === 'paused' && bgSpa.status.message === MESSAGES.locked, `${bgSpa.saved.length} saved; ${'message' in bgSpa.status ? bgSpa.status.message : bgSpa.status.state}`);
    check('background: finishes by itself at the last chapter', bgPlain.saved.length === 3 && bgPlain.status.state === 'finished' && bgPlain.status.message.startsWith(MESSAGES.last), 'message' in bgPlain.status ? bgPlain.status.message : '');
    const said = (x: { status: AutoClipStatus }) => ('message' in x.status ? (x.status.message ?? '') : x.status.state);
    const L3 = 'Paper Lanterns / Chapter 1: First | Paper Lanterns / Chapter 2: Second | Paper Lanterns / Chapter 3: Third';
    const whole = (x: { text: string[] }, from = 1) => x.text.every((t, i) => (t.match(/ paragraph \d+ /g) ?? []).length === 14 && !t.includes(`L${i + from + 1} `) && !t.includes(`L${i + from - 1} `));
    check('scrolling reader: 3 chapters saved in order', scr.saved.join(' | ') === L3, scr.saved.join(' | '));
    check('scrolling reader: each chapter whole, nothing twice', whole(scr), scr.text.map((t) => t.length).join(','));
    check('scrolling reader: each with its own address', scr.urls.join(' ') === [1, 2, 3].map((k) => `https://scroll.example.test/scroll/${k}`).join(' '), scr.urls.join(' '));
    check('scrolling reader: waits at the locked chapter', scr.status.state === 'paused' && said(scr) === MESSAGES.locked, said(scr));
    check('scrolling reader: works in the visible browser too, up to its count', fg.saved.length === 2 && fg.status.state === 'finished', `${fg.saved.length}; ${said(fg)}`);
    check('one address, chapters in pieces: 3 whole chapters', boxed.saved.join(' | ') === L3 && whole(boxed), `${boxed.saved.join(' | ')}; ${boxed.text.map((t) => t.length).join(',')}`);
    check('one address: recommendations aren’t a chapter, the run ends', boxed.status.state === 'finished' && said(boxed).startsWith(MESSAGES.last) && !boxed.text.join('').includes('JUNK'), said(boxed));
    check('one address, opened again: chapters saved before are passed over', again.saved.join(' | ') === 'Checked story / Chapter 3: Third' && whole(again, 3), again.saved.join(' | '));

    const has = (t: string | undefined, tag: string, n: number) => Array.from({ length: n }, (_, i) => i).filter((i) => !t?.includes(`${tag} paragraph ${i} `)).length === 0;
    for (const [name, x, tag, n, title] of [['chapter in pages, both links', both, 'G', 18, 'Tin Compass / Chapter 1: Part 1 | Tin Compass / Chapter 2: Part 2'], ['chapter in pages, one Next', turn, 'G', 18, 'Tin Compass / Chapter 1: Part 1 | Tin Compass / Chapter 2: Part 2'], ['text drawn on scrolling', lazy, 'Z', 30, 'Moth Garden / Chapter 1 | Moth Garden / Chapter 2']] as const) {
      check(`${name}: two chapters`, x.saved.join(' | ') === title, `${x.saved.join(' | ')} · ${said(x)}`);
      check(`${name}: each whole`, x.text.length === 2 && has(x.text[0], `${tag}1`, n) && has(x.text[1], `${tag}2`, n), x.text.map((t) => (t.match(/ paragraph \d+ /g) ?? []).length).join(','));
    }

    check('chapter in pages: a run of one chapter takes all its pages and nothing more', onlyOne.saved.length === 1 && has(onlyOne.text[0], 'G1', 18) && !onlyOne.text[0].includes('G2 ') && onlyOne.status.state === 'finished', `${onlyOne.saved.join(' | ')} ${said(onlyOne)}`);

    HARD.forEach((kind, i) => {
      const x = hard[i];
      const n = kind === 'teaser' || kind === 'paid' ? 2 : 3;
      check(`${kind}: ${n} chapters`, x.saved.map((t) => t.replace('Fern Hollow / ', '')).join(' | ') === ['Chapter 1: One', 'Chapter 2: Two', 'Chapter 3: Three'].slice(0, n).join(' | '), `${x.saved.join(' | ')} · ${said(x)}`);
      check(`${kind}: each whole, in order`, x.text.length >= n && x.text.slice(0, n).every((t, k) => (t.match(/H\d paragraph \d+ /g) ?? []).join() === Array.from({ length: 30 }, (_, j) => `H${k + 1} paragraph ${j} `).join()), x.text.map((t) => (t.match(/ paragraph \d+ /g) ?? []).length).join(','));
    });
    for (const kind of ['teaser', 'paid'] as const) {
      const x = hard[HARD.indexOf(kind)];
      check(`${kind}: waits for the user, the locked chapter not saved`, x.status.state === 'paused' && said(x) === MESSAGES.locked && x.saved.length === 2, `${x.saved.length} · ${said(x)}`);
    }

    const names = ['Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];
    check('Next puts it below: every chapter under its own name and number', under.saved.join(' | ') === names.map((x, i) => `Paper Lanterns / Chapter ${i + 3} - ${x}`).join(' | '), under.saved.join(' | '));
    check('Next puts it below: goes on from the last chapter saved', onward.saved.join(' | ') === 'Paper Lanterns / Chapter 4 - Fourth | Paper Lanterns / Chapter 5 - Fifth' && onward.urls[0].endsWith('/4'), onward.saved.join(' | ') + ' ' + onward.urls.join(' ') + ' ' + said(onward));
    check('Next puts it below: no waiting for a shorter chapter under a longer one', under.waits < 12_000, `${under.waits} ms`);
    check('Next puts it below: each chapter whole, nothing twice', under.text.every((t, i) => (t.match(/ paragraph \d+ /g) ?? []).length === [14, 20, 12, 12, 12][i] && !t.includes(`L${i + 4} `) && !t.includes(`L${i + 2} `)), under.text.map((t) => t.length).join(','));
    check('Next puts it below: each with its own address', under.urls.join(' ') === [3, 4, 5, 6, 7].map((k) => `https://under.example.test/under/${k}`).join(' '), under.urls.join(' '));
    check('Next puts it below: no comment counts, adverts or screen-reader lines', !/354|Download the app|PenName|Example Reads|Sign in/.test(under.text.join('')), under.text.map((t) => t.slice(0, 80)).join(' | '));
    check('Next puts it below: ends at the last chapter', under.status.state === 'finished' && said(under).startsWith(MESSAGES.last), said(under));

    // The real test's own yardstick (scripts/real-clip): agrees with the good runs, notices every kind of damage.
    const savedOf = (x: { saved: string[]; text: string[]; urls: string[] }) => x.saved.map((t, i) => ({ title: t.split(' / ')[1], html: x.text[i], url: x.urls[i] }));
    for (const [name, x] of Object.entries({ 'SPA reader': spa, 'page per chapter': plain, 'scrolling reader': scr, 'one address': boxed, 'Next puts it below': under })) {
      const r = compareRun(savedOf(x), x.pages, x.saved.length);
      check(`yardstick: ${name} is whole`, r.ok, r.ok ? '' : verdict(r, true));
      const odd = checkChapters(savedOf(x).map((c) => chapterPrint(c.title, c.html)));
      check(`the app’s own check: nothing odd about ${name}`, !odd.length, odd.map((d) => d.text).join(' '));
    }
    const damage: [string, RegExp, (c: ReturnType<typeof savedOf>) => void][] = [
      ['a paragraph gone', /missing/, (c) => (c[1].html = c[1].html.replace(/<p>L4 paragraph 7 .*?<\/p>/, ''))],
      ['the first paragraph gone', /missing/, (c) => (c[2].html = c[2].html.replace(/<p>L5 paragraph 0 .*?<\/p>/, ''))],
      ['the end gone', /missing/, (c) => (c[2].html = c[2].html.replace(/<p>L5 paragraph 9 [\s\S]*$/, ''))],
      ['a button’s label in it', /from elsewhere/, (c) => (c[0].html += '<p>NEXT CHAPTER</p>')],
      ['an advert in it', /not on the page/, (c) => (c[1].html += '<p>Lorem from another place entirely, nowhere on the page.</p>')],
      ['a paragraph twice', /twice/, (c) => (c[1].html += c[1].html.match(/<p>L4 paragraph 3 .*?<\/p>/)![0])],
      ['the chapter before in it', /of chapter 1 are in it too/, (c) => (c[1].html = c[0].html + c[1].html)],
      ['a chapter skipped', /number 5 after 3/, (c) => c.splice(1, 1)],
      ['another name', /name isn’t on the page/, (c) => (c[1].title = 'Chapter 4 - Elsewhere')],
    ];
    for (const [name, says, spoil] of damage) {
      const c = savedOf(under);
      spoil(c);
      const r = compareRun(c, under.pages);
      check(`yardstick: notices ${name}`, !r.ok && says.test(verdict(r)), r.ok ? 'said OK' : r.chapters.flatMap((x) => x.problems).join('; '));
    }

    const hands = await Promise.all(
      ['scroll/1', 'box'].flatMap((path) => [false, true].map(async (redraw) => ({ name: `${path}${redraw ? ', text drawn anew' : ''}`, ...(await byHand(await newSites(), `https://scroll.example.test/${path}`, redraw)) }))),
    );
    for (const h of hands) {
      const t = h.second.chapters.map((c) => c.html).join('');
      check(`by hand (${h.name}): the second Clip is chapter 2 alone`, h.second.chapters.map((c) => c.title).join() === 'Chapter 2: Second' && t.includes('L2 paragraph 0 ') && !t.includes('L1 '), h.second.chapters.map((c) => `${c.title} ${c.words}`).join(' | '));
      check(`by hand (${h.name}): Clip before the next chapter is there has nothing new`, h.first.chapters.length === 1 && h.again.already?.all === true, JSON.stringify(h.again.already));
    }

    // Text in a web component's shadow root (decoys hidden by its own stylesheet) and in a frame.
    const comp = await ctx.newPage();
    const compPosts: string[] = [];
    await comp.exposeFunction('__clipPost', (s: string) => void compPosts.push(s));
    await comp.setContent(
      `<!DOCTYPE html><html lang="en"><head><title>Web Tale - Chapter 1</title></head><body><main><h1>Chapter 1</h1><story-body id="sb"></story-body>
      <iframe id="fr" srcdoc="<p>FRAME-TEXT ${LOREM}</p><p style='display:none'>FRAME-DECOY</p>"></iframe></main>
      <script>document.getElementById('sb').attachShadow({ mode: 'open' }).innerHTML = '<style>.d { display: none }</style>' + ${JSON.stringify(paras('SHADOW'))} + '<p class="d">SHADOW-DECOY</p>';</script></body></html>`,
      { waitUntil: 'load' },
    );
    await comp.waitForTimeout(300);
    await comp.evaluate(STUB);
    await comp.evaluate(clipScript('n-comp'));
    for (let i = 0; i < 100 && !compPosts.length; i++) await comp.waitForTimeout(50);
    const compHtml: string = JSON.parse(compPosts[0] ?? '{}').html ?? '';
    check('keeps a web component’s text and a frame’s', compHtml.includes('SHADOW paragraph 5') && compHtml.includes('FRAME-TEXT'));
    check('drops decoys hidden inside them', !compHtml.includes('SHADOW-DECOY') && !compHtml.includes('FRAME-DECOY'));
    const compBook = await parseClip(compHtml, 'https://web.example.test/1', { title: 'Web Tale - Chapter 1' });
    check('the component’s text makes the chapter', compBook.words > 100 && compBook.chapters.length === 1, String(compBook.words));
  } finally {
    await browser.close();
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} clip checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
