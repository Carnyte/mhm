// Clipping a page that still shows chapters the story has (readers that add the next chapter to the same
// page as you scroll): only what's new is taken, whoever scrolled; text that merely comes up again in the
// new chapter stays; a page with nothing new says so. All text is made up.

import { parseClip, sameClipStory, splitTitle } from '../src/import/clip';
import type { SavedChapter, SavedLookup } from '../src/import/savedText';

const WORDS = 'amber basin cedar delta ember fjord grove harbor inlet jetty kiln lagoon meadow narrow orchard pebble quarry ridge summit timber'.split(' ');
/** A paragraph no other (chapter, number) has. */
const para = (ch: number, i: number) => `C${ch}P${i} ` + Array.from({ length: 24 }, (_, k) => WORDS[(ch * 7 + i * 3 + k * (ch + i + 1)) % WORDS.length]).join(' ') + '.';
const paras = (ch: number, from = 0, to = 10) => Array.from({ length: to - from }, (_, i) => `<p>${para(ch, from + i)}</p>`);
const chapter = (ch: number, body = paras(ch).join('')) => `<div class="cha"><div class="tit">Chapter ${ch}: Name${ch}</div><div class="words">${body}</div></div>`;
const page = (body: string, title = 'Paper Lanterns - Chapter 1: Name1') =>
  `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body><header><a>Contents</a></header><main>${body}</main></body></html>`;
const URL1 = 'https://reads.example.com/n/7/1';
const URL2 = 'https://reads.example.com/n/7/2';
const saved = (...chapters: SavedChapter[]): SavedLookup => async (back) => chapters[chapters.length - 1 - back];
const one: SavedChapter = { title: 'Chapter 1: Name1', html: paras(1).join('\n'), url: URL1 };
const two: SavedChapter = { title: 'Chapter 2: Name2', html: paras(2).join('\n'), url: URL2 };
const marks = (html: string) => (html.match(/C\d+P\d+/g) ?? []).join(' ');
const all = (ch: number, from = 0, to = 10) => Array.from({ length: to - from }, (_, i) => `C${ch}P${from + i}`).join(' ');

describe('a page that still shows saved chapters', () => {
  it('gives only the next chapter, under its own heading, when the user scrolled there', async () => {
    // The page's title and address may follow the text or not.
    for (const [title, url] of [
      ['Paper Lanterns - Chapter 1: Name1', URL1],
      ['Paper Lanterns - Chapter 2: Name2', URL2],
    ]) {
      const b = await parseClip(page(chapter(1) + chapter(2), title), url, { title, saved: saved(one) });
      expect(b.chapters.map((c) => [c.title, marks(c.html)])).toEqual([['Chapter 2: Name2', all(2)]]);
      expect(b.title).toBe('Paper Lanterns');
      expect(b.already).toEqual({ chapters: ['Chapter 1: Name1'], words: expect.any(Number) });
      expect(b.continues).toBeUndefined();
      expect(b.warnings).toEqual([]);
    }
  });

  it('leaves out every chapter saved before, and only those', async () => {
    const b = await parseClip(page(chapter(1) + chapter(2) + chapter(3) + chapter(4)), URL1, { saved: saved(one, two) });
    expect(b.chapters.map((c) => [c.title, marks(c.html)])).toEqual([
      ['Chapter 3: Name3', all(3)],
      ['Chapter 4: Name4', all(4)],
    ]);
    expect(b.already?.chapters).toEqual(['Chapter 1: Name1', 'Chapter 2: Name2']);
  });

  it('knows the text however it’s marked up, with an ad and comment counts in between', async () => {
    const drawn = paras(1).map((p, i) => p.replace(/<p>(\S+ \S+)/, '<div><i>$1</i>').replace('</p>', `</div><span>${i}</span>`));
    drawn.splice(4, 0, '<div>Get the app for more stories today</div>');
    const b = await parseClip(page(chapter(1, drawn.join('')) + chapter(2)), URL2, { saved: saved(one) });
    expect(marks(b.chapters[0].html)).toBe(all(2));
    expect(b.chapters[0].html).not.toContain('Get the app');
  });

  it('keeps lines the new chapter repeats, short or long', async () => {
    const body = [`<p>${para(1, 3)}</p>`, '<p>“No.”</p>', ...paras(2), `<p>${para(1, 8)}</p>`].join('');
    const short = { ...one, html: `<p>“No.”</p>${one.html}` };
    const b = await parseClip(page(chapter(1, short.html) + chapter(2, body)), URL2, { saved: saved(short) });
    expect(marks(b.chapters[0].html)).toBe(`C1P3 ${all(2)} C1P8`);
    expect(b.chapters[0].html).toContain('“No.”');
    // On a page of its own too, where nothing is left out.
    const alone = await parseClip(page(chapter(2, body)), URL2, { saved: saved(short) });
    expect(marks(alone.chapters[0].html)).toBe(`C1P3 ${all(2)} C1P8`);
    expect(alone.already).toBeUndefined();
  });

  it('says when nothing on the page is new, menus, comments and blurbs aside', async () => {
    const extra = `<div class="comment-list">${paras(8).join('')}</div><div class="more"><p>You may also like</p><p>A short blurb.</p></div>`;
    const b = await parseClip(page(chapter(1) + extra), URL2, { saved: saved(one) });
    expect(b.already).toMatchObject({ chapters: ['Chapter 1: Name1'], all: true });
  });

  it('goes on with the last chapter when more of it loaded', async () => {
    const half = { ...one, html: paras(1, 0, 6).join('') };
    const b = await parseClip(page(chapter(1)), URL1, { saved: saved(half) });
    expect([b.continues, marks(b.chapters[0].html)]).toEqual([true, all(1, 6)]);
  });

  it('warns when the rest of a half-loaded chapter comes before the next one', async () => {
    const half = { ...one, html: paras(1, 0, 6).join('') };
    const b = await parseClip(page(`<div>${paras(1).join('')}<h2>Chapter 2: Name2</h2>${paras(2).join('')}</div>`), URL1, { saved: saved(half) });
    expect(marks(b.chapters.map((c) => c.html).join(''))).toBe(`${all(1, 6)} ${all(2)}`);
    expect(b.warnings.join()).toMatch(/rest of “Chapter 1: Name1” \(about \d+ words\)/);
  });

  it('works for text written without spaces', async () => {
    const line = (ch: number, i: number) => Array.from({ length: 60 }, (_, k) => String.fromCharCode(0x4e00 + ((ch * 997 + i * 131 + k * 17) % 9000))).join('');
    const zh = (ch: number) => Array.from({ length: 40 }, (_, i) => `<p>${line(ch, i)}。</p>`).join('');
    const b = await parseClip(page(`<div>${zh(1)}</div><div>${zh(2)}</div>`), URL2, { saved: saved({ title: '第1章', html: zh(1) }) });
    const { html } = b.chapters[0];
    expect([html.includes(line(1, 0)), html.includes(line(1, 39)), html.includes(line(2, 0)), html.includes(line(2, 39))]).toEqual([false, false, true, true]);
  });
});

describe('several chapters on one page', () => {
  it('are told apart by headings in plain elements', async () => {
    const b = await parseClip(page(chapter(1) + chapter(2)), URL1);
    expect(b.chapters.map((c) => [c.title, marks(c.html)])).toEqual([
      ['Chapter 1: Name1', all(1)],
      ['Chapter 2: Name2', all(2)],
    ]);
  });

  it('a link to the next chapter, a contents list or a mention is no chapter', async () => {
    const list = `<ul>${[1, 2, 3].map((n) => `<li><div>Chapter ${n}: Name${n}</div></li>`).join('')}</ul>`;
    const b = await parseClip(page(`${list}${chapter(1)}<a><div>Chapter 2: Name2</div></a><div class="comments">${paras(9).join('')}</div>`), URL1);
    expect(b.chapters).toHaveLength(1);
  });
});

describe('headings without a number (m.webnovel.com, 2026-12-23)', () => {
  const NAMES = ['', 'Rain', 'Fog', 'Hail', 'Sun'];
  const box = (n: number, under = '') => `<div class="chap"><div class="t"><h1 class="title">${NAMES[n]}</h1></div><div id="content-${n}">${paras(n).join('')}</div>${under}</div>`;
  const boxes = '<div class="wrapper"><a><span>354</span><span>Comments</span></a></div><div class="author"><p>Download the app for greater interaction!</p></div>';
  const title = (n: number) => `Paper Lanterns Chapter ${n} - ${NAMES[n]} - Reads`;
  const url = (n: number) => `https://reads.example.com/n/7/${n}`;
  const got = (b: { title: string; chapters: { title: string; html: string }[] }) => [b.title, ...b.chapters.map((c) => [c.title, marks(c.html)])];

  it('splits "Story Chapter 3 - Name" though nothing is between the story and the chapter', async () => {
    const b = await parseClip(page(box(1), title(1)), url(1), { title: title(1) });
    expect(got(b)).toEqual(['Paper Lanterns', ['Chapter 1 - Rain', all(1)]]);
    expect(splitTitle('Shadow Lamp Chapter 12')).toEqual({ story: 'Shadow Lamp', chapter: 'Chapter 12' });
    expect(splitTitle('The Last Chapter')).toEqual({ story: 'The Last Chapter' });
    expect(splitTitle('A Chapter 2 of my life')).toEqual({ story: 'A Chapter 2 of my life' });
    // A story clipped before under the whole title is still the same story.
    expect(sameClipStory('Paper Lanterns Chapter 1 - Rain', 'Paper Lanterns')).toBe(true);
  });

  it('a chapter put under the last one gets its own name and number, whichever of the two the title names', async () => {
    const one = { title: 'Chapter 1 - Rain', html: paras(1).join(''), url: url(1) };
    for (const shown of [1, 2]) {
      const b = await parseClip(page(box(1, boxes) + box(2), title(shown)), url(shown), { title: title(shown), saved: saved(one) });
      expect(b.chapters.map((c) => [c.title.replace(/ - |: /, ' '), marks(c.html)])).toEqual([['Chapter 2 Fog', all(2)]]);
      expect([b.title, b.continues, b.warnings]).toEqual(['Paper Lanterns', undefined, []]);
      expect(b.chapters[0].html).not.toMatch(/354|Download/);
    }
  });

  it('several at once are told apart and numbered from the one the title names', async () => {
    const b = await parseClip(page(box(2, boxes) + box(3, boxes) + box(4), title(3)), url(3), { title: title(3) });
    expect(b.chapters.map((c) => [c.title, marks(c.html)])).toEqual([['Chapter 2: Fog', all(2)], ['Chapter 3: Hail', all(3)], ['Chapter 4: Sun', all(4)]]);
  });

  it('text a page added opens at its heading; a heading alone starts no chapter while title and address stand still', async () => {
    const part = { story: 'Paper Lanterns', pageTitle: title(1), url: url(1) };
    const on = await parseClip(page(boxes + box(2), title(2)), url(2), { title: title(2), part });
    expect(got(on)).toEqual(['Paper Lanterns', ['Chapter 2 - Fog', all(2)]]);
    const still = await parseClip(page(`<div><h3>You may also like</h3>${paras(8).join('')}</div>`, title(1)), url(1), { title: title(1), part });
    expect(still.continues).toBe(true);
  });
});
