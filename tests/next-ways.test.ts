/** @jest-environment jsdom */
// Pages without a Next of the usual kind (src/net/nextScript.ts otherWays) and chapters that end at a paywall, on jsdom
// pages: what's taken for the way on, and above all what isn't. Whole sites of each kind in a real browser, together
// with text that fades in or leaves the page off screen: scripts/clip-check.ts (HARD).

import { TextDecoder, TextEncoder } from 'node:util';
import { findNextScript, pressNextScript, type NextMessage } from '../src/net/nextScript';

// jsdom lacks them, and URL needs them.
Object.assign(globalThis, { TextDecoder, TextEncoder });

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor';
let posted: string[];
beforeEach(() => {
  (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage: (s: string) => posted.push(s) };
  window.history.replaceState(null, '', '/read/tale/12');
  document.title = 'Tale - Chapter 12: Dusk';
});
function run(html: string, script = findNextScript('n')): NextMessage {
  posted = [];
  document.body.innerHTML = `<article>${`<p>${LOREM}.</p>`.repeat(5)}</article>${html}`;
  (0, eval)(script);
  return JSON.parse(posted[0]);
}
const list = (entries: string) => `<ul class="toc">${entries}</ul>`;
const li = (n: number, more = '', cls = '') => `<li class="${cls}"><a href="/read/tale/${n}">Chapter ${n}</a>${more}</li>`;

describe('the way on without a Next', () => {
  it('is the chapter after this one in the story’s list, whichever way it runs', () => {
    expect(run(list(li(11) + li(12) + li(13) + li(14)))).toMatchObject({ found: true, label: 'Chapter 13' });
    expect(run(list(li(14) + li(13) + li(12) + li(11)))).toMatchObject({ found: true, label: 'Chapter 13' });
    expect(run('<a href="/read/tale/13">Chapter 13: Night</a>')).toMatchObject({ found: true, label: 'Chapter 13: Night' });
    // The last chapter: nothing after it.
    expect(run(list(li(10) + li(11) + li(12))).found).toBe(false);
  });

  it('is a control without an address that names the next chapter, in a box called next (author.today)', () => {
    document.title = 'Книга Сад, Глава 12, Писатель читать онлайн';
    const pager = (n: number) => `<ul class="pager"><li class="previous"><a>← <span>Глава ${n - 2}</span></a></li><li class="next"><a data-bind="click: go"><span>Глава ${n}</span> →</a></li></ul>`;
    expect(run(pager(13))).toMatchObject({ found: true, label: 'Глава 13 →' });
    expect(run(pager(20)).found).toBe(false);
    expect(run('<p><a>Глава 13</a></p>')).toMatchObject({ found: true });
  });

  it('is never the way back, even when the page’s hidden hint has stayed on an earlier chapter (goodnovel.com)', () => {
    document.head.innerHTML = '<link rel="next" href="/read/tale/11">';
    const m = run('<a class="btn" href="/read/tale/11">Previous Chapter</a><a class="btn" href="/read/tale/13">Next Chapter</a>');
    expect(m.label).toBe('Next Chapter');
    expect(run('<a href="/read/tale/11">Previous</a>').found).toBe(false);
    // The hint still counts where nothing speaks against it.
    document.head.innerHTML = '<link rel="next" href="/read/tale/13">';
    expect(run('<a href="/read/tale/11">Previous</a>')).toMatchObject({ found: true, label: 'rel=next' });
    document.head.innerHTML = '<link rel="next" href="/read/tale/12">';
    expect(run('').found).toBe(false);
    document.head.innerHTML = '';
  });

  it('is never looked for where there is a Next, or a switched-off one', () => {
    expect(run(`${list(li(12) + li(13))}<a href="/read/tale/13b">Next</a>`)).toMatchObject({ label: 'Next' });
    expect(run(`${list(li(12) + li(13))}<button disabled>Next</button>`)).toMatchObject({ found: false, disabled: true });
  });

  it('isn’t another story’s chapter, a comment’s or one hidden by itself', () => {
    expect(run('<a href="/read/other/13">Chapter 13</a>').found).toBe(false);
    expect(run('<a href="https://ads.example/read/tale/13">Chapter 13</a>').found).toBe(false);
    expect(run('<a href="/read/tale/900">Iron Harbour and the Long Way Home, Chapter 13</a>').found).toBe(false);
    expect(run('<div class="comments"><a href="/read/tale/13">Chapter 13</a></div>').found).toBe(false);
    expect(run('<a href="/read/tale/13" style="display:none">Chapter 13</a>').found).toBe(false);
    // All of a closed list is hidden.
    expect(run(`<div style="display:none">${list(li(11) + li(12) + li(13))}</div>`).found).toBe(true);
  });

  it('picks from a list of chapters, not of text sizes', () => {
    const select = (attrs: string, options: number[], at: number) => `<select ${attrs}>${options.map((o) => `<option value="${o}"${o === at ? ' selected' : ''}>${o}</option>`).join('')}</select>`;
    const changed = jest.fn();
    const html = select('id="chapters"', [11, 12, 13], 12);
    expect(run(html)).toMatchObject({ found: true, label: '13' });
    document.body.addEventListener('change', (e) => changed((e.target as HTMLSelectElement).value));
    run(html, pressNextScript('n'));
    expect(changed).toHaveBeenCalledWith('13');
    expect(run(select('id="font-size"', [11, 12, 13], 12)).found).toBe(false);
  });

  it('is an element that takes clicks and says Next, not a word in the text or a carousel’s', () => {
    expect(run('<div style="cursor:pointer"><span style="cursor:pointer">Next</span></div>')).toMatchObject({ found: true, label: 'Next' });
    expect(run('<div>Next</div>').found).toBe(false);
    expect(run('<div class="swiper-button" style="cursor:pointer">Next</div>').found).toBe(false);
  });

  it('is an arrow to the following number, not a cover or the way back', () => {
    const size = (html: string, px: number) => {
      const spy = jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: px, height: px, top: 0 } as DOMRect);
      const m = run(html);
      spy.mockRestore();
      return m;
    };
    const arrows = '<a href="/read/tale/11"><svg></svg></a><a href="/read/tale"><svg></svg></a><a href="/read/tale/13"><svg></svg></a>';
    expect(size(arrows, 24)).toMatchObject({ found: true, label: '(arrow)' });
    expect(size('<a href="/read/tale/11"><svg></svg></a>', 24).found).toBe(false);
    expect(size('<a href="/read/tale/13"><img src="cover.jpg"></a>', 180).found).toBe(false);
  });
});

describe('locks', () => {
  it('a next chapter that costs something doesn’t lock this one; pressing on says so', () => {
    for (const html of [list(li(12) + li(13, '<span>5 coins</span>')), list(li(12) + li(13, '<i class="icon-lock"></i>')), list(li(12) + li(13, '', 'is-locked'))]) {
      expect(run(html)).toMatchObject({ found: false, lock: [] });
      expect(run(html, pressNextScript('n'))).toMatchObject({ pressed: false, lock: ['Chapter 13'] });
    }
  });

  it.each([
    'The rest of this chapter is for members only.',
    'This chapter is available for subscribers.',
    'Premium-only chapter',
    '<a href="/join">Subscribe</a> to read the rest of this chapter.',
    'This episode is only available in the app.',
  ])('knows a teaser’s end: %s', (notice) => {
    expect(run(`<div><p>${notice}</p></div>`).lock.length).toBeGreaterThan(0);
  });

  it.each([
    'She wanted to read the rest of the letter, but he had burned it.',
    'The bar downstairs was for members only, and she was no member.',
    'The rest of this chapter of her life was quiet.',
    '<a href="/login">Log in</a> to view comments.',
    '<a href="/login">Log in</a> to view the comments on this chapter.',
    'This chapter is for my sister.',
    'Thank you to everyone on <a href="/p">Patreon</a>, you made this chapter possible!',
  ])('takes no story line or site line for one: %s', (line) => {
    expect(run(`<div><p>${line}</p></div>`).lock).toEqual([]);
  });
});
