// A creator's style (AO3 work skin) is a stranger's CSS: only harmless rules survive, and only for the
// chapter's text (POL-3).

// eslint-disable-next-line @typescript-eslint/no-require-imports
jest.mock('../src/db/kv', () => require('./helpers/memoryKv').kvModule());

import { creatorCss } from '../src/reader/creatorStyle';
import { buildReaderHtml } from '../src/reader/template';
import { parseWorkPage } from '../src/sources/ao3/parsers/work';
import { dropSkin, forgetSkins, keepSkin, noteSkin, setSkinOn, skinOf } from '../src/sources/ao3/skins';
import { DEFAULT_READER } from '../src/state/settings';
import { READER_THEMES } from '../src/theme';
import { mem } from './helpers/memoryKv';
import { fixture } from './helpers/fakeAo3';

describe('creatorCss', () => {
  it('keeps what skins are for, under the chapter’s text', () => {
    expect(
      creatorCss(`#workskin .message-body,
#workskin .phone > p:first-child {
  background-color: #1982fc; border-radius: 1em; margin: 0 auto 4px; font-family: "Helvetica Neue", sans-serif;
  color: rgba(0,0,0,.8) !important;
}
#workskin { text-align: center; }
.plain::before { content: "→ "; }`),
    ).toBe(
      [
        '#text .message-body,#text .phone > p:first-child{background-color:#1982fc;border-radius:1em;margin:0 auto 4px;font-family:"Helvetica Neue", sans-serif;color:rgba(0,0,0,.8) !important}',
        '#text{text-align:center}',
        '#text .plain::before{content:"→ "}',
      ].join('\n'),
    );
  });

  it.each([
    ['closing the style element', 'p{color:red}</style><script>alert(1)</script>{} b{color:blue}', /<|script/],
    ['a web address', 'p{background:url(https://e.com/x.png);color:red}', /url|e\.com/],
    ['an escaped web address', 'p{background:u\\72l(https://e.com/x);color:red}', /72|e\.com/],
    ['image-set', 'p{background:image-set("https://e.com/x" 1x);color:red}', /image-set/],
    ['@import', '@import "https://e.com/x.css"; p{color:red}', /import/],
    ['@media with rules inside', '@media screen{ #end{display:none} } p{color:red}', /end|media/],
    ['@font-face', '@font-face{font-family:x;src:url(https://e.com/f)} p{color:red}', /font/],
    ['covering the screen', 'p{position:fixed;color:red}', /position/],
    ['sticking to the screen', 'p{position:sticky;color:red}', /position/],
    ['the page around the text', '#workskin ~ .end{display:none} p{color:red}', /end/],
    ['old script hooks', 'p{behavior:url(x);-moz-binding:x;width:expression(1);color:red}', /behavior|binding|expression/],
    ['the reader’s own settings', 'p{--bg:red;color:var(--fg)} p{color:red}', /--/],
    ['an open quote', 'p{content:"a;color:red} b{color:red}', /content/],
  ])('refuses %s and keeps the rest', (_what, css, never) => {
    const out = creatorCss(css);
    expect(out).not.toMatch(never);
    if (_what !== 'closing the style element') expect(out).toContain('color:red');
    for (const rule of out.split('\n').filter(Boolean)) expect(rule).toMatch(/^#text[^{}<>]*(?:>[^{}<>]*)*\{[^{}<>]*\}$/);
  });

  it('gives the same again (what’s stored is cleaned on every read), and survives nonsense', () => {
    const once = creatorCss('#workskin a, #workskin b.c{color:red} }}}{{ d{');
    expect(creatorCss(once)).toBe(once);
    expect(creatorCss('/* never closed')).toBe('');
    expect(creatorCss('{'.repeat(50_000))).toBe('');
  });
});

describe('a work’s style', () => {
  const page = fixture('work_multi_ch1.html').replace(/<div id="workskin">/, '<div id="work-skin"><style type="text/css">#workskin .txt { color: #123; }</style></div><div id="workskin">');

  beforeEach(() => {
    mem.clear();
    forgetSkins();
  });

  it('is read from the work page, never from the text', () => {
    expect(parseWorkPage(page)).toMatchObject({ kind: 'work', skin: '#workskin .txt { color: #123; }' });
    expect((parseWorkPage(fixture('work_multi_ch1.html')) as { skin?: string }).skin).toBeUndefined();
  });

  it('is off until switched on, and written down only then or with a download', () => {
    noteSkin('5', '#workskin p{color:red}');
    expect(skinOf('5')).toEqual({ css: '#text p{color:red}', on: false });
    expect(mem.size).toBe(0);
    setSkinOn('5', true);
    forgetSkins(); // a new launch, offline
    expect(skinOf('5')).toEqual({ css: '#text p{color:red}', on: true });
    // The creator changed it; a page without one (AO3 hides skins for this user) changes nothing.
    noteSkin('5', '#workskin p{color:blue}');
    noteSkin('5', undefined);
    forgetSkins();
    expect(skinOf('5')).toEqual({ css: '#text p{color:blue}', on: true });
    dropSkin('5');
    expect(mem.size).toBe(1);
    noteSkin('6', 'p{color:red}');
    keepSkin('6');
    expect(mem.size).toBe(2);
    dropSkin('6');
    expect(mem.size).toBe(1);
  });

  it('comes after the reader’s own style, only when given', () => {
    const p = { html: '<p>x</p>', title: 't', chapterTitle: 'c', chapter: 1, chapters: 1, storyTitle: 't', hasNext: false, progress: 0 };
    const theme = READER_THEMES[0];
    const html = buildReaderHtml({ ...p, creatorCss: '#text p{color:red}' }, DEFAULT_READER, theme);
    expect(html.indexOf('#text p{color:red}')).toBeGreaterThan(html.indexOf('#text p{margin'));
    expect(buildReaderHtml(p, DEFAULT_READER, theme).match(/<style>/g)).toHaveLength(1);
  });
});
