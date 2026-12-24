// Clipped pages made into books (src/import/clip.ts parseClip), on synthetic pages shaped like what
// the capture script sends: the chapter without the site around it, text only (no pictures, no link
// addresses, nothing from the page's inline data or forms), the site's name off the title, a
// loading page refused with a message, several chapter headings kept apart, a big page in short
// steps.

import { asOneChapter, CLIP_EMPTY, ImportError, parseClip } from '../src/import';
import { clipChapterNumber, clipStoryTitle, sameClipStory, splitTitle, stripSiteName } from '../src/import/clip';

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua'.split(' ');
let seed = 1;
/** n words of seeded lorem, as sentences. */
function words(n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    seed = (seed * 9301 + 49297) % 233280;
    out.push(LOREM[seed % LOREM.length]);
  }
  return out.join(' ').replace(/(\w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+ \w+)/g, '$1.') + '.';
}
const paras = (count: number, each = 60) => Array.from({ length: count }, () => `<p>${words(each)}</p>`).join('\n');

function page(o: { title?: string; head?: string; body: string }) {
  return `<!DOCTYPE html><html lang="en"><head><title>${o.title ?? 'Story'}</title>${o.head ?? ''}</head><body>${o.body}</body></html>`;
}

const CHROME_TOP = `<header class="site-header"><div class="logo">Example Reads</div><nav class="menu"><ul>
  <li><a href="https://link.invalid/">Home</a></li><li><a href="https://link.invalid/">Browse</a></li><li><a href="https://link.invalid/">Rankings</a></li>
  <li><a href="https://link.invalid/">Log in</a></li><li><a href="https://link.invalid/">Sign up</a></li></ul></nav></header>`;
const SIDEBAR = `<aside class="sidebar"><h3>Popular now</h3><ul>${Array.from({ length: 8 }, (_, i) => `<li><a href="https://link.invalid/">Popular story number ${i}</a></li>`).join('')}</ul></aside>`;
const COMMENTS = `<section id="comments" class="comments"><h3>Comments</h3>${Array.from({ length: 3 }, () => `<div class="comment"><p>${words(15)}</p></div>`).join('')}</section>`;
const FOOTER = `<footer class="site-footer"><p>Copyright Example Reads. All rights reserved.</p><a href="https://link.invalid/">Terms</a> <a href="https://link.invalid/">Privacy</a></footer>`;

const URL = 'https://reader.example.com/novel/12/chapter/3?_t=TICKET-SECRET&token=TOKEN-SECRET&chapter=3#top';

describe('parseClip', () => {
  it('takes the chapter and leaves the site around it', async () => {
    const story = paras(8);
    const html = page({
      title: 'Example Reads - The Glass Orchard - Chapter 3',
      head: '<meta property="og:site_name" content="Example Reads">',
      body: `${CHROME_TOP}<main><article class="chapter-content"><h1>Chapter 3</h1>${story}</article>${COMMENTS}</main>${SIDEBAR}${FOOTER}`,
    });
    const book = await parseClip(html, URL, { title: 'Example Reads - The Glass Orchard - Chapter 3' });
    expect(book.chapters).toHaveLength(1);
    expect(book.title).toBe('The Glass Orchard');
    expect(book.chapters[0].title).toBe('Chapter 3');
    expect(book.generator).toBe('clip');
    expect(book.kind).toBe('html');
    expect(book.images).toEqual([]);
    expect(book.sourceUrl).toBe('https://reader.example.com/novel/12/chapter/3?chapter=3');
    const text = book.chapters[0].html;
    for (const chrome of ['Rankings', 'Popular story number', 'All rights reserved', 'Sign up']) expect([chrome, text.includes(chrome)]).toEqual([chrome, false]);
    expect(book.words).toBeGreaterThan(400);
  });

  it('leaves out boxes the site calls recommendations, not a story’s own words (goodnovel.com)', async () => {
    const list = `<h2>You may also like</h2><ul class="read-recommend-list">${Array.from({ length: 6 }, (_, i) => `<li><a href="https://link.invalid/"><h3>Other story ${i}</h3></a><p>EXCERPT ${words(60)}</p></li>`).join('')}</ul>`;
    const html = page({ title: 'Glass - Chapter 2', body: `<div class="book"><div class="read-box"><h1>Chapter 2</h1><div class="read-chapter">${paras(4)}</div></div>${list}</div>` });
    const book = await parseClip(html, URL, { title: 'Glass - Chapter 2' });
    expect(book.chapters[0].html).not.toContain('EXCERPT');
    expect(book.words).toBeGreaterThan(200);
    // A box of that name that holds the story itself, or no links, stays.
    const own = page({ title: 'Glass - Chapter 2', body: `<div class="recommended-reading"><h1>Chapter 2</h1>${paras(5)}<p>She recommended the <a href="#n">inn</a>.</p></div>` });
    expect((await parseClip(own, URL, { title: 'Glass - Chapter 2' })).words).toBeGreaterThan(250);
  });

  it('goes by the heading when the page’s title has stayed on an earlier chapter', async () => {
    const saved = async (back: number) => (back ? undefined : { title: 'Chapter 3', html: '<p>else</p>', url: 'https://r.example/b/Chapter-3_9' });
    const clip = (h: string, url: string) => parseClip(page({ title: 'Free Chapter 1 of Glass Online | R', body: `<article><h1>${h}</h1>${paras(5)}</article>` }), url, { title: 'Free Chapter 1 of Glass Online | R', saved });
    expect((await clip('Chapter 4', 'https://r.example/b/Chapter-4_10')).chapters[0].title).toBe('Chapter 4');
    expect((await clip('Chapter 4: Dusk', 'https://r.example/b/x')).chapters[0].title).toBe('Chapter 4: Dusk');
    // A heading that fits neither the address nor the story so far is no better than the title.
    expect((await clip('Chapter 77', 'https://r.example/b/x')).chapters[0].title).toBe('Chapter 1');
  });

  it('reads the titles web novel platforms use', async () => {
    // Shapes seen on kakuyomu.jp, tapas.io, author.today, goodnovel.com and wuxiaworld.com (2026-12-24), names made up.
    const clip = async (title: string, url: string, site?: string) => {
      const b = await parseClip(page({ title, head: site ? `<meta property="og:site_name" content="${site}">` : '', body: `<article>${paras(4)}</article>` }), url, { title });
      return [b.title, b.chapters[0].title];
    };
    expect(await clip('第1話　硝子の庭 - 硝子の果樹園（作家） - カクヨム', 'https://kakuyomu.jp/works/1/episodes/2', 'カクヨム - 「書ける、読める」小説サイト')).toEqual(['硝子の果樹園', '第1話 硝子の庭']);
    expect(await clip('Read Glass Orchard :: Chapter 1 [Prologue] | Tapas Novels', 'https://tapas.io/episode/5', 'Read Glass Orchard :: Chapter 1 [Prologue]')).toEqual(['Glass Orchard', 'Chapter 1 [Prologue]']);
    expect(await clip('Книга Стеклянный сад, Глава 1, Писатель Иван читать онлайн', 'https://author.today/reader/5', 'Author.Today')).toEqual(['Стеклянный сад', 'Глава 1']);
    expect(await clip('Free Chapter 12 of The Glass Orchard Online | GoodNovel', 'https://www.goodnovel.com/book/x_1/Chapter-12_5')).toEqual(['The Glass Orchard', 'Chapter 12']);
    expect(await clip('Glass Orchard - Chapter 1: Genius No More', 'https://www.wuxiaworld.com/novel/glass/go-chapter-1')).toEqual(['Glass Orchard', 'Chapter 1: Genius No More']);
    // Not every "of", "read" or comma.
    expect(await clip('Chapter 5: The House of Cards - Glass', 'https://r.example/5')).toEqual(['Glass', 'Chapter 5: The House of Cards']);
    expect(await clip('Read or Die - Chapter 2', 'https://r.example/5')).toEqual(['Read or Die', 'Chapter 2']);
    expect(await clip('Tapas of Seville - Chapter 2', 'https://r.example/5')).toEqual(['Tapas of Seville', 'Chapter 2']);
  });

  it('says when a page has next to no text but headings', async () => {
    const heads = Array.from({ length: 9 }, () => `<h5>${words(12)}</h5>`).join('');
    const clip = (body: string) => parseClip(page({ title: 'Glass', body: `<main><h2>Welcome back</h2>${heads}${body}</main>` }), URL, { title: 'Glass' });
    expect((await clip(`<p>${words(30)}</p>`)).thin).toBe(true);
    expect((await clip(paras(3))).thin).toBeUndefined();
  });

  it('names a serial after its own site, when its titles name only chapters', async () => {
    const clip = (title: string, site: string, url: string, h1 = title.split(' | ')[0]) =>
      parseClip(page({ title, head: `<meta property="og:site_name" content="${site}">`, body: `<article><h1>${h1}</h1>${paras(8)}</article>` }), url, { title });
    // Seen on parahumans.wordpress.com, wanderinginn.com and unsongbook.com (2026-12-24).
    const worm = await clip('Arrival 1.2 | Glass', 'Glass', 'https://serial.wordpress.com/1-2/');
    expect([worm.title, worm.chapters[0].title]).toEqual(['Glass', 'Arrival 1.2']);
    const inn = await clip('1.00 - The Glass Inn', 'The Glass Inn', 'https://glassinn.com/1-00/', '1.00');
    expect([inn.title, inn.chapters[0].title]).toEqual(['The Glass Inn', '1.00']);
    expect((await clip('Prologue | Glass', 'Glass', 'https://glassbook.com/p/')).title).toBe('Glass');
    // A chapter with a name of its own: the site is said beside it, for telling it from another story.
    const inter = await clip('The Cracks | Glass', 'Glass', 'https://glassbook.com/i/');
    expect([inter.title, inter.site]).toEqual(['The Cracks', 'Glass']);
    // A big site isn't the story.
    expect((await clip('Iron Harbour | Example Reads', 'Example Reads', 'https://reads.example.com/9')).title).toBe('Iron Harbour');
    expect(splitTitle('Chapter I: Down the Hole | Glass Wonderland | A. Writer | Lib ETC')).toEqual({ story: 'Glass Wonderland', chapter: 'Chapter I: Down the Hole' });
    expect(stripSiteName('Glass by A. Writer: Chapter 1 - The Example Page', 'www.examplepage.com')).toBe('Glass by A. Writer: Chapter 1');
    expect(splitTitle('Glass by A. Writer: Chapter 1')).toEqual({ story: 'Glass by A. Writer', chapter: 'Chapter 1' });
    // A comma the site puts between the story and the chapter.
    expect(splitTitle('Glass and the Methods, Chapter 1: A Day')).toEqual({ story: 'Glass and the Methods', chapter: 'Chapter 1: A Day' });
  });

  it('leaves the reader’s own Next and Previous out of the text, not a story’s links', async () => {
    const link = (label: string) => `<a class="wrap" href="https://link.invalid/">${label}</a>`;
    // As m.webnovel.com has it: no menu around it, the link right under the chapter's box.
    const body = `<div id="root"><div id="list"><div class="chap"><h1>Third</h1><div class="content">${paras(8)}<p>He read the last line: ${link('Next')} it said.</p><p>${link('The old map')}</p></div></div></div>${link('Previous chapter')}${link('Last Chapter')}${link('NEXT CHAPTER')}${link('Next chapter: Fourth')}${link('Next: Chapter 4 (continued)')}${link('›')}</div>`;
    const book = await parseClip(page({ title: 'Glass - Chapter 3', body }), URL, { title: 'Glass - Chapter 3' });
    const text = book.chapters[0].html;
    expect(text).not.toMatch(/chapter|›/i);
    expect(text).toContain('He read the last line: Next it said.');
    expect(text).toContain('The old map');
  });

  it('drops what the page hid, and nothing of the page’s inline data or forms reaches the book', async () => {
    const html = page({
      title: 'Glass - Chapter 1',
      head: '<meta name="description" content="A summary of the glass story.">',
      body: `<script id="__NUXT_DATA__" type="application/json">[{"_t":"NUXT-TICKET","signed_key":"NUXT-KEY"}]</script>
        <form action="/x"><input name="csrf" value="FORM-VALUE"><textarea>FORM-DRAFT</textarea></form>
        <article><h1>Chapter 1</h1>${paras(4)}<p data-fs-hidden="">DECOY-PARAGRAPH words words words</p>${paras(2)}</article>`,
    });
    const book = await parseClip(html, 'https://reader.example.com/c/1');
    const everything = JSON.stringify(book);
    for (const s of ['NUXT-TICKET', 'NUXT-KEY', 'FORM-VALUE', 'FORM-DRAFT', 'DECOY-PARAGRAPH']) expect([s, everything.includes(s)]).toEqual([s, false]);
    expect(book.summary).toBe('A summary of the glass story.');
  });

  it('keeps text only: no pictures, no link addresses (in-page note links stay)', async () => {
    const html = page({
      title: 'Glass - Chapter 2',
      body: `<article><h1>Chapter 2</h1>${paras(3)}
        <p>She opened the <a href="https://site.example/next?token=LINK-SECRET">old door</a> slowly<a href="#fn1">1</a>.
        <img src="https://cdn.example/x.jpg?Signature=IMG-SECRET&Key-Pair-Id=K" alt="a door"></p>
        <picture><source srcset="https://cdn.example/y.webp?Policy=P"><img src="https://cdn.example/y.jpg?Expires=1"></picture>
        ${paras(3)}<p id="fn1">1. A note about the door.</p></article>`,
    });
    const text = (await parseClip(html, 'https://site.example/c/2')).chapters[0].html;
    expect(text).not.toMatch(/<img|<picture|<source/i);
    expect(text).not.toMatch(/href="[^#]/);
    expect(text).not.toMatch(/SECRET|Signature|Policy|Expires|Key-Pair/);
    expect(text).toContain('old door');
    expect(text).toContain('href="#fn1"');
  });

  it('refuses a page whose chapter hasn’t appeared yet', async () => {
    const loading = page({ title: 'Reader', body: `${CHROME_TOP}<div id="viewer"><p>Loading…</p></div>${FOOTER}` });
    await expect(parseClip(loading, 'https://reader.example.com/viewer/1')).rejects.toEqual(new ImportError('empty', CLIP_EMPTY));
    await expect(parseClip(page({ body: '' }), 'https://reader.example.com/viewer/1')).rejects.toMatchObject({ code: 'empty', message: CLIP_EMPTY });
  });

  it('refuses a page over the size limit', async () => {
    await expect(parseClip('x'.repeat(10_000_001), 'https://a.example/')).rejects.toMatchObject({ code: 'too-large' });
  });

  it('keeps several chapters apart, and can make them one', async () => {
    const html = page({
      title: 'Collected Tales',
      body: `<article><h2>Chapter 1</h2>${paras(3)}<h2>Chapter 2</h2>${paras(3)}<h2>Chapter 3: The End</h2>${paras(3)}</article>`,
    });
    const book = await parseClip(html, 'https://tales.example/all');
    expect(book.chapters.map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3: The End']);
    expect(book.title).toBe('Collected Tales');
    const one = asOneChapter(book);
    expect(one.chapters).toHaveLength(1);
    expect(one.chapters[0].words).toBe(book.words);
    expect(one.chapters[0].html).toContain('<h3>Chapter 2</h3>');
  });

  it('parses a 2 MB page in short steps', async () => {
    const big = page({ title: 'Long - Chapter 9', body: `${CHROME_TOP}<article><h1>Chapter 9</h1>${paras(3200, 100)}</article>${FOOTER}` });
    expect(big.length).toBeGreaterThan(2_000_000);
    let last = Date.now();
    let stall = 0;
    const timer = setInterval(() => {
      stall = Math.max(stall, Date.now() - last);
      last = Date.now();
    }, 2);
    try {
      const book = await parseClip(big, 'https://long.example/9');
      expect(book.words).toBeGreaterThan(250_000);
    } finally {
      clearInterval(timer);
    }
    // About 3x slower under jest than on tsx (docs/import.md §10.13).
    expect(stall).toBeLessThan(1500);
  }, 60_000);
});

describe('text a page added while scrolling', () => {
  const TITLE = 'Glass Orchard - Chapter 2: Rain';
  const part = { story: 'Glass Orchard', pageTitle: TITLE, url: 'https://reader.example.com/n/7/2' };
  const parse = (body: string, o: { title?: string; url?: string } = {}) => parseClip(page({ title: o.title ?? TITLE, body }), o.url ?? part.url, { title: o.title ?? TITLE, part });

  it('is named by its own heading, whatever element it’s in, not by the page’s old title', async () => {
    for (const head of ['<div class="tit">Chapter 3: The Fall</div>', '<h1>Chapter 3: The Fall</h1>', '<p>Chapter 3: The Fall</p>']) {
      const b = await parse(`<div class="cha">${head}<div class="words">${paras(5)}</div></div>`);
      expect([b.title, b.chapters.map((c) => c.title), b.continues]).toEqual(['Glass Orchard', ['Chapter 3: The Fall'], undefined]);
    }
    expect((await parse(`<div>3 The Fall</div>${paras(5)}`)).chapters[0].title).toBe('3 The Fall');
  });

  it('goes by the page’s title or address when those moved on', async () => {
    const b = await parse(paras(5), { title: 'Glass Orchard - Chapter 3: The Fall' });
    expect([b.chapters[0].title, b.continues]).toEqual(['Chapter 3: The Fall', undefined]);
    expect((await parse(paras(5), { url: 'https://reader.example.com/n/7/3' })).continues).toBeUndefined();
  });

  it('otherwise goes on with the chapter before', async () => {
    expect((await parse(`<div>${paras(5)}</div>`)).continues).toBe(true);
    // Prose that opens with a number or the word "chapter" is no heading.
    expect((await parse(`<p>12 men walked in and nobody said a word.</p>${paras(5)}`)).continues).toBe(true);
  });
});

describe('clip titles', () => {
  it('takes the site’s name off either end', () => {
    expect(stripSiteName('Site - Story - Chapter 3', 'www.site.com')).toBe('Story - Chapter 3');
    expect(stripSiteName('Chapter 5: The Fall - Mother of Learning | Royal Road', 'www.royalroad.com')).toBe('Chapter 5: The Fall - Mother of Learning');
    expect(stripSiteName('Episode 1 | NOVELPIA', 'global.novelpia.com')).toBe('Episode 1');
    expect(stripSiteName('The Glass Orchard — Example Reads', 'reads.example.com', 'Example Reads')).toBe('The Glass Orchard');
    expect(stripSiteName('Glass Orchard - Chapter 1 | Reader', 'reader.example.com')).toBe('Glass Orchard - Chapter 1');
    expect(stripSiteName('Site', 'site.com')).toBe('Site');
    expect(stripSiteName('A Story About Glass', 'site.com')).toBe('A Story About Glass');
  });

  it('splits a story from its chapter', () => {
    expect(splitTitle('Story - Chapter 3')).toEqual({ story: 'Story', chapter: 'Chapter 3' });
    expect(splitTitle('Chapter 5: The Fall - Mother of Learning')).toEqual({ story: 'Mother of Learning', chapter: 'Chapter 5: The Fall' });
    expect(splitTitle('Mother of Learning - Chapter 5: The Fall')).toEqual({ story: 'Mother of Learning', chapter: 'Chapter 5: The Fall' });
    expect(splitTitle('Spider-Man: Home | Prologue')).toEqual({ story: 'Spider-Man: Home', chapter: 'Prologue' });
    expect(splitTitle('Just a Title')).toEqual({ story: 'Just a Title' });
    expect(splitTitle('Love - Hate')).toEqual({ story: 'Love - Hate' });
  });

  it('tells one story’s pages from another’s, and reads chapter numbers', () => {
    expect(clipStoryTitle({ title: 'Glass Orchard' })).toBe('Glass Orchard');
    expect(clipStoryTitle({ title: 'Chapter 12' })).toBe('');
    expect(sameClipStory('Glass Orchard', 'glass  orchard')).toBe(true);
    expect(sameClipStory('Glass Orchard', 'Glass Orchard Chapter 5')).toBe(true);
    expect(sameClipStory('Glass Orchard Ch. 4', 'Glass Orchard Ch. 5')).toBe(true);
    expect(sameClipStory('Glass Orchard', '')).toBe(true);
    expect(sameClipStory('Glass Orchard', 'Iron Harbour')).toBe(false);
    expect(sameClipStory('Ab', 'Abyss Walker')).toBe(false);
    expect(clipChapterNumber('Chapter 12: The Fall')).toBe(12);
    expect(clipChapterNumber('Ep. 7')).toBe(7);
    expect(clipChapterNumber('第3話')).toBe(3);
    expect(clipChapterNumber('12화')).toBe(12);
    expect(clipChapterNumber('41. Homecoming')).toBe(41);
    expect(clipChapterNumber('The Fall')).toBeUndefined();
    expect(clipChapterNumber(undefined)).toBeUndefined();
  });
});
