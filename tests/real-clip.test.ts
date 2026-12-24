// The real clipping test's own parts (scripts/real-clip): the comparison of saved chapters with a page's visible
// text, and that the spots it patches in its copy of the app are still there. Its page reader runs in a real
// browser in scripts/clip-check.ts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareRun, paragraphs, verdict } from '../scripts/real-clip/compare';
import { robotsAllow } from '../scripts/real-clip/robots';
import { outline, type Block, type Box, type PageText } from '../scripts/real-clip/pageText';

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor';
const lines = (n: number, count = 6) => Array.from({ length: count }, (_, i) => `C${n} line ${i} ${LOREM}.`);

/** A page with one chapter in div.text, lines as <br>-split text of that box or in paragraphs of their own. */
function page(n: number, o: { br?: boolean; extra?: string[] } = {}): PageText {
  const boxes: Box[] = [[-1, 'main'], [0, 'h1'], [0, 'div.text'], [0, 'button.next']];
  const blocks: Block[] = [[1, `Episode ${n}: Name ${n}`, 1, 0]];
  for (const l of [...lines(n), ...(o.extra ?? [])]) blocks.push([o.br ? 2 : boxes.push([2, 'p']) - 1, l, 0, 0]);
  blocks.push([3, 'Next', 0, 0]);
  return { url: `https://x.example/${n}`, title: `Tale - Episode ${n}`, boxes, blocks };
}
const clip = (n: number, html = lines(n).map((l) => `<p>${l}</p>`).join('')) => ({ title: `Episode ${n}: Name ${n}`, html, url: `https://x.example/${n}` });

it.each([false, true])('passes chapters that are whole, in paragraphs or lines (%s)', (br) => {
  const r = compareRun([clip(1), clip(2)], [page(1, { br }), page(2, { br })], 2);
  expect(verdict(r)).toMatch(/^OK/);
});

it('says what is missing at the end and in the middle, short lines too, without the text', () => {
  const pages = [page(1, { extra: ['“Yes.”', `Last words ${LOREM}.`] })];
  const end = compareRun([clip(1)], pages);
  expect(end.chapters[0].lost.map((p) => p.words)).toEqual([1, 14]);
  const middle = compareRun([clip(1, [...lines(1), `Last words ${LOREM}.`].map((l) => `<p>${l}</p>`).join(''))], pages);
  expect(middle.chapters[0].lost.map((p) => p.text)).toEqual(['“Yes.”']);
  expect(verdict(end)).toContain('missing: 2 × in');
  expect(verdict(end)).not.toMatch(/lorem|Yes/i);
  expect(verdict(end, true)).toContain('Yes');
});

it('notices a button’s label, text from nowhere, the wrong name, number and count', () => {
  const said = (saved: ReturnType<typeof clip>[], n?: number) => verdict(compareRun(saved, [page(1), page(2), page(3)], n));
  expect(said([{ ...clip(1), html: clip(1).html + '<div>Next</div>' }])).toContain('from elsewhere on the page');
  expect(said([{ ...clip(1), html: clip(1).html + `<p>Buy more stories in our shop today, dear reader.</p>` }])).toContain('not on the page: 1');
  expect(said([{ ...clip(1), title: 'Episode 1: Another' }])).toContain('name isn’t on the page');
  expect(said([clip(1), clip(3)])).toContain('number 3 after 1');
  expect(said([clip(1), clip(1)])).toContain('same name as chapter 1');
  expect(said([clip(1), clip(2)], 3)).toContain('2 chapters saved, 3 asked for');
  expect(said([{ ...clip(4), title: 'Episode 1: Name 1' }])).toContain('no page showed this text');
});

it('reads paragraphs without headings or empty ones', () => {
  expect(paragraphs('<h2>One</h2><p>It&#8217;s<br>two</p><blockquote>three</blockquote><p>***</p><p>four &amp; five</p>')).toEqual(['It’s', 'two', 'three', 'four & five']);
});

it('outlines a page without its words', () => {
  const s = outline(page(1));
  expect(s).toContain('div.text');
  expect(s).toContain('and 5 more');
  expect(s).not.toMatch(/lorem|Name/i);
});

it('finds every spot it patches in the app', () => {
  const spots = JSON.parse(readFileSync(join(__dirname, '../scripts/real-clip/patch.json'), 'utf8')) as { file: string; from: string }[];
  for (const { file, from } of spots) expect([file, from, readFileSync(join(__dirname, '..', file), 'utf8').split(from).length - 1]).toEqual([file, from, 1]);
});

it('asks a site’s robots.txt, its rules for Claude too', () => {
  const at = 'https://x.example/fiction/5/chapter/7?page=2';
  const ok = (text: string) => robotsAllow(text, at).ok;
  expect(ok('')).toBe(true);
  expect(ok('User-agent: *\nDisallow: /account/\n')).toBe(true);
  expect(ok('User-agent: *\nDisallow: /\n')).toBe(false);
  expect(ok('User-agent: *\nDisallow: /\nAllow: /fiction/\n')).toBe(true);
  expect(ok('User-agent: *\nDisallow:\n')).toBe(true);
  expect(ok('User-agent: GPTBot\nDisallow: /\n')).toBe(true);
  // Several names on one group, a wildcard in the path, a comment in between.
  expect(ok('User-agent: *\nDisallow: /account/\n\nUser-agent: GPTBot\n# and\nUser-agent: Claude-User\nDisallow: /fiction/*/chapter/\n')).toBe(false);
  expect(ok('User-agent: ClaudeBot\nDisallow: /fiction/*/read$\n')).toBe(true);
  expect(robotsAllow('Crawl-delay: 10\nUser-agent: *\nDisallow: /wp-admin/', at).delay).toBe(10);
});
