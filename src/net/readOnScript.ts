// "Read on": the script for readers that have no Next and load the following chapter into the same
// page as you scroll. It scrolls to the end the way a person would (a screen at a time, the page's own
// scroll box when it has one) and waits for story text that wasn't there before; then it stops at the
// start of that text, so the page's address and title follow, and says so. It clicks nothing and reads
// nothing the page doesn't show. It posts counts only, never the text.
//
// What's new is told by the page's own text nodes: the capture (clipScript.ts) notes the ones it
// copied, and this script counts those as read before it scrolls. The notes live in this page's
// memory (weakly held, not in the DOM) and are gone with the page. A site that draws its text anew makes
// new nodes of it, so longer pieces are known by a print of their text too; only here, where it's a count:
// the app itself leaves out what the story has (src/import/savedText.ts).

import { NEXT_MESSAGE } from './nextScript';

/** Where the capture and this script keep which text was read, on the page's window. */
export const SEEN_KEY = '__ficshelfRead';

export interface ReadOnMessage {
  type: typeof NEXT_MESSAGE;
  nonce: string;
  action: 'scroll';
  url: string;
  /** The page's address and title before scrolling (they may follow the text). */
  from: { url: string; title: string };
  /** New story text appeared. */
  grown: boolean;
  /** It went into the same element as the text before it (the rest of a chapter that loads in pieces). */
  same: boolean;
  /** Words of new text, and screens the page is long. */
  words: number;
  screens: number;
  /** The text scrolls in a box of its own rather than with the page. */
  box: boolean;
  error?: 'failed';
}

export interface ReadOnTiming {
  /**
   * Only go to text that's there already, under text that was read (a Next that puts the chapter below). Nothing is scrolled
   * for; with the text before it gone (a reader that swaps chapters in place) it says there's nothing.
   */
  below?: boolean;
  /** Between two looks at the page (ms). */
  tickMs?: number;
  /** At the end of the page, how long new text may take (ms). */
  endMs?: number;
  /** New text counts as there once it stopped growing for this long (ms). */
  quietMs?: number;
  /** All in all (ms). */
  maxMs?: number;
}

/** Fewer new words than this in one place is a blurb, a comment or a notice, not a chapter. */
export const MIN_NEW_WORDS = 60;

/** The longest the script takes, for whoever waits for its answer (ms). */
export const READ_ON_MAX_MS = 30_000;

export function readOnScript(nonce: string, timing: ReadOnTiming = {}): string {
  const cfg = {
    type: NEXT_MESSAGE,
    nonce,
    action: 'scroll',
    key: SEEN_KEY,
    min: MIN_NEW_WORDS,
    tick: timing.tickMs ?? 300,
    end: timing.endMs ?? 9000,
    quiet: timing.quietMs ?? 1200,
    max: timing.maxMs ?? READ_ON_MAX_MS,
    below: !!timing.below,
  };
  return `(function () {
  var C = ${JSON.stringify(cfg)};
  var FROM = { url: location.href, title: document.title || '' };
  function post(m) {
    m.type = C.type;
    m.nonce = C.nonce;
    m.action = C.action;
    m.url = location.href;
    m.from = FROM;
    window.ReactNativeWebView.postMessage(JSON.stringify(m));
  }
  var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|OPTION|BUTTON)$/;
  var CHROME = 'header,nav,footer,aside,button,select,[role=navigation],[role=banner],[role=contentinfo],[role=complementary],dialog:not([open])';
  var COMMENTS = /comment|disqus|reply|review/i;
  function names(el) { return (el.id || '') + ' ' + (el.getAttribute('class') || ''); }
  function texts(root, fn) {
    var w = document.createTreeWalker(root, 4);
    while (w.nextNode()) if (/\\S/.test(w.currentNode.data) && !SKIP.test(w.currentNode.parentNode.nodeName)) fn(w.currentNode);
  }
  function words(s) { var m = s.match(/\\S+/g); return m ? m.length : 0; }
  function boxOf(n) {
    var p = n.parentElement.closest('p,li,h1,h2,h3,h4,h5,h6');
    return (p ? p.parentElement : n.parentElement) || document.body;
  }
  function hidden(el) {
    if (el.checkVisibility) return !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      var cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    }
    return false;
  }
  function notStory(el) {
    // A reader that sits in an <aside> itself (some sites do): what's in there with the story is no sidebar.
    var c = el.closest(CHROME);
    if (c && !(c.tagName === 'ASIDE' && main && c.contains(main.el))) return true;
    for (var e = el; e && e !== document.body; e = e.parentElement) if (COMMENTS.test(names(e))) return true;
    return false;
  }
  // A length and hash of a longer piece of text ('' for one too short to tell).
  function print(s) {
    s = s.replace(/\\s+/g, ' ').trim();
    if (s.length < 40) return '';
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return s.length + ':' + h;
  }
  function wasRead(n) { return seen.has(n) || prints[print(n.data)] === 1; }
  // Text by the element that holds it, the one with the most words first.
  function most(want) {
    var boxes = [], best = null;
    var at = typeof Map === 'function' ? new Map() : null;
    texts(document.body, function (n) {
      if (wasRead(n) !== want) return;
      var b = boxOf(n);
      var g = at.get(b);
      if (!g) { g = { el: b, words: 0, first: n.parentElement }; at.set(b, g); boxes.push(g); }
      g.words += words(n.data);
    });
    boxes.sort(function (a, b) { return b.words - a.words; });
    for (var i = 0; i < boxes.length && i < 12; i++) {
      if (want) return boxes[i];
      if (boxes[i].words < C.min) break;
      if (!notStory(boxes[i].el) && !hidden(boxes[i].first)) { best = boxes[i]; break; }
    }
    return best;
  }
  try {
    var st = window[C.key];
    if (!st) {
      // Nothing was clipped from this page since it loaded: what's on it now is what was read before.
      st = { seen: new WeakSet(), pending: [] };
      texts(document.body, function (n) { if (!hidden(n.parentElement)) st.pending.push(n); });
      Object.defineProperty(window, C.key, { value: st, configurable: true });
    }
    var seen = st.seen;
    var prints = st.prints || (st.prints = {});
    for (var i = 0; i < st.pending.length; i++) {
      seen.add(st.pending[i]);
      var pr = print(st.pending[i].data);
      if (pr) prints[pr] = 1;
    }
    st.pending = [];
    var main = most(true);
    var box = null;
    for (var e = main && main.el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 50) { box = e; break; }
    }
    var page = document.scrollingElement || document.documentElement;
    var view = function () { return (box ? box.clientHeight : window.innerHeight) || 600; };
    var height = function () { return (box || page).scrollHeight; };
    var top = function () { return box ? box.scrollTop : window.pageYOffset || page.scrollTop; };
    var move = function (by) { if (box) box.scrollTop = box.scrollTop + by; else window.scrollBy(0, by); };
    var started = Date.now(), atEnd = 0, got = 0, since = 0, shown = false, nudged = 0;
    var finish = function (grown, found) {
      clearInterval(timer);
      var same = false;
      // In the same place as text before it: not for one line both have (a chapter may open with the last one's end).
      if (found) { var old = 0; texts(found.el, function (n) { if (wasRead(n)) old += words(n.data); }); same = old >= C.min; }
      post({ grown: grown, same: same, words: found ? found.words : 0, screens: Math.round(height() / view()), box: !!box });
    };
    var kept = !!main && main.words >= C.min && !hidden(main.first);
    var timer = setInterval(function () {
      try {
        var now = Date.now();
        var found = C.below && !kept ? null : most(false);
        if (found) {
          if (!shown) { shown = true; if (found.first.scrollIntoView) found.first.scrollIntoView({ block: 'start' }); }
          if (found.words !== got) { got = found.words; since = now; }
          if (now - since >= C.quiet || now - started >= C.max) finish(true, found);
          return;
        }
        if (now - started >= C.max) return finish(false, null);
        if (C.below) { if (!kept || now - started >= 1500) finish(false, null); return; }
        var left = height() - view() - top();
        if (left > 4) {
          // A screen at a time; a very long chapter in bigger steps, so it ends in reasonable time.
          move(Math.max(view() * 0.9, left / 25));
          atEnd = 0;
          return;
        }
        if (!atEnd) { atEnd = now; nudged = now; return; }
        if (now - atEnd >= C.end) return finish(false, null);
        // Some readers only notice the end being reached again.
        if (now - nudged >= 2000) { nudged = now; move(-Math.min(300, view() / 2)); setTimeout(function () { move(view()); }, C.tick / 2); }
      } catch (e2) { clearInterval(timer); post({ grown: false, same: false, words: 0, screens: 0, box: false, error: 'failed' }); }
    }, C.tick);
  } catch (e) {
    try { post({ grown: false, same: false, words: 0, screens: 0, box: false, error: 'failed' }); } catch (e3) {}
  }
})();
true;`;
}
