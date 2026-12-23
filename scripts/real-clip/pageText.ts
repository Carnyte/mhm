// What a page shows, read without any of Clip's own code: the yardstick of the real clipping test
// (docs/clipping/p-clip4.md G-1). Every piece of visible text in page order, each with the box it's in, so
// compare.ts can say what a clip missed on any site without knowing that site's markup.
//
// It only reads the page: no clicks, nothing the page keeps in scripts, no addresses but the page's own.

import { NEXT_MESSAGE } from '../../src/net/nextScript';

/** A box: the index of the box around it (-1: none) and its name ("div.content"). */
export type Box = [parent: number, name: string];
/** A piece of text: its box, the text, 1 for a heading, 1 for text pinned to the screen (a sign-in bar). */
export type Block = [box: number, text: string, heading: 0 | 1, pinned: 0 | 1];

export interface PageText {
  url: string;
  title: string;
  boxes: Box[];
  blocks: Block[];
}

/**
 * The script, posting one message of the Next finder's type (the app's browsers pass only their own types on).
 * `scroll`: first goes to the end screen by screen, for text that's only drawn once it's scrolled to.
 */
export function pageTextScript(nonce: string, scroll = false): string {
  return `(function () {
  var boxes = [], blocks = [], INLINE = /^(?:inline|contents|ruby)/;
  function name(el) {
    var c = typeof el.className === 'string' ? el.className : (el.getAttribute && el.getAttribute('class')) || '';
    return (el.tagName || 'root').toLowerCase() + c.split(/\\s+/).filter(Boolean).slice(0, 3).map(function (x) { return '.' + x.slice(0, 40); }).join('');
  }
  function read(root) {
    var line = null;
    function flush() {
      if (line) { var t = line.text.replace(/\\s+/g, ' ').trim(); if (t) blocks.push([line.box, t, line.heading, line.pinned]); }
      line = null;
    }
    function walk(node, box, heading, pinned) {
      for (var k = node.firstChild; k; k = k.nextSibling) {
        if (k.nodeType === 3) {
          if (!line && !/\\S/.test(k.data)) continue;
          if (!line) line = { box: box, text: '', heading: heading, pinned: pinned };
          line.text += k.data;
        } else if (k.nodeType === 1) {
          if (/^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT|OPTION|SVG|TITLE)$/i.test(k.tagName)) continue;
          if (k.tagName === 'BR') { flush(); continue; }
          if (k.tagName === 'IFRAME') {
            flush();
            try { if (k.contentDocument && k.contentDocument.body) walk(k.contentDocument.body, box, heading, pinned); } catch (e) {}
            flush();
            continue;
          }
          var cs = k.ownerDocument.defaultView.getComputedStyle(k);
          if (cs.display === 'none' || Number(cs.opacity) === 0) continue;
          var r = k.getBoundingClientRect();
          if (cs.overflow === 'hidden' && r.width <= 1.5 && r.height <= 1.5 && cs.display !== 'contents') continue;
          var inline = INLINE.test(cs.display), b = box, h = heading, p = pinned;
          if (!inline) {
            flush();
            b = boxes.push([box, name(k)]) - 1;
            if (/^H[1-6]$/.test(k.tagName) || k.getAttribute('role') === 'heading') h = 1;
          }
          if (cs.position === 'fixed' || cs.position === 'sticky') p = 1;
          if (cs.visibility === 'visible' || k.children.length) walk(k.shadowRoot || k, b, h, p);
          if (!inline) flush();
        }
      }
    }
    walk(root, -1, 0, 0);
    flush();
  }
  function post() {
    try { read(document.body); } catch (e) {}
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: ${JSON.stringify(NEXT_MESSAGE)}, nonce: ${JSON.stringify(nonce)}, url: location.href, title: document.title || '', boxes: boxes, blocks: blocks }));
  }
  if (!${scroll}) return post();
  var turns = 0;
  (function down() {
    var all = document.querySelectorAll('*'), left = 0;
    var els = [document.scrollingElement || document.documentElement];
    for (var i = 0; i < all.length; i++) if (all[i].scrollHeight > all[i].clientHeight + 200 && /auto|scroll/.test(getComputedStyle(all[i]).overflowY)) els.push(all[i]);
    els.forEach(function (e) {
      var rest = e.scrollHeight - e.clientHeight - e.scrollTop;
      if (rest > 2) { left = 1; e.scrollTop += Math.max(200, e.clientHeight * 0.8); }
    });
    if ((left || turns < 3) && ++turns < 80) setTimeout(down, 300);
    else setTimeout(post, 800);
  })();
})();
true;`;
}

/** The message as PageText; undefined when it isn't one. */
export function toPageText(m: Record<string, unknown>): PageText | undefined {
  if (!Array.isArray(m.boxes) || !Array.isArray(m.blocks)) return undefined;
  return { url: String(m.url ?? ''), title: String(m.title ?? ''), boxes: m.boxes as Box[], blocks: m.blocks as Block[] };
}

/** The page's boxes that hold text, with how many pieces and characters each holds: its build without its words. */
export function outline(page: PageText): string {
  const sums = page.boxes.map(() => ({ own: 0, chars: 0, all: 0 }));
  for (const [b, text] of page.blocks) {
    if (b < 0) continue;
    sums[b].own++;
    sums[b].chars += text.length;
    for (let i = b; i >= 0; i = page.boxes[i][0]) sums[i].all++;
  }
  const depth = (i: number): number => (page.boxes[i][0] < 0 ? 0 : 1 + depth(page.boxes[i][0]));
  const out: string[] = [];
  let same = 0;
  page.boxes.forEach(([, name], i) => {
    if (!sums[i].all) return;
    const line = `${'  '.repeat(depth(i))}${name}`;
    if (out.length && out[out.length - 1].split(' · ')[0] === line) return void same++;
    if (same) out[out.length - 1] += ` · and ${same} more`;
    same = 0;
    out.push(line + (sums[i].own ? ` · ${sums[i].own} text, ${sums[i].chars} chars` : ''));
  });
  if (same) out[out.length - 1] += ` · and ${same} more`;
  return out.join('\n');
}
