// The shared HTML helpers against markup made to break them: pages nested thousands of levels deep
// (the walks over the tree are recursive) and character codes that name no character.

import { decodeEntities, parseHtml } from '../src/html/dom';
import { MAX_NESTING } from '../src/html/depth';
import { parseMarkup } from '../src/import/dom';

const N = 12_000;

describe('decodeEntities', () => {
  it('leaves a code that names no character as it is', () => {
    expect(decodeEntities('a &#99999999; b &#x110000; c &#8217;')).toBe('a &#99999999; b &#x110000; c ’');
  });
});

describe('very deep pages', () => {
  it(`${N} tags left open keep their text, in order, in their own paragraphs`, () => {
    const html = `<html><head><title>T</title></head><body>${Array.from({ length: N }, (_, i) => `<div><p>w${i}</p>`).join('')}</body></html>`;
    const root = parseHtml(html);
    expect(root.rawText).toBe('T' + Array.from({ length: N }, (_, i) => `w${i}`).join(''));
    expect(root.querySelectorAll('body p')).toHaveLength(N);
    expect(root.querySelector('head title')).not.toBeNull();
    expect(root.innerHTML.match(/<p>/g)).toHaveLength(N);
    expect(() => root.clone()).not.toThrow();
  });

  it('a page of ordinary depth, up to the limit, is left exactly as it was', () => {
    const html = '<i>'.repeat(MAX_NESTING) + 'x' + '</i>'.repeat(MAX_NESTING);
    expect(parseHtml(html).innerHTML).toBe(html);
    let depth = 0;
    for (let n = parseMarkup(html).children[0]; n && 'children' in n; n = n.children[0]) depth++;
    expect(depth).toBe(MAX_NESTING);
  });
});
