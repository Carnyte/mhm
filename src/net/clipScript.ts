// The script "Clip this page" runs inside the page (src/app/web.tsx injects it once per tap on
// Clip). It runs in WebKit, not Hermes, so it uses the page's own DOM.
//
// It waits until the page is quiet (the site's reader has put the chapter in), copies the page as
// the user sees it and posts the copy to the app with the nonce web.tsx made for this tap. The copy
// leaves out what the page hides (anti-copy decoy paragraphs, closed menus), everything that runs or
// holds data (scripts, inline JSON with the site's tickets, styles, frames, form fields and their
// values, comments) and every attribute that could carry a token (image sources, data-*, event
// handlers). Links keep their text; their addresses don't leave the page.
//
// The live page is never changed: hidden elements are found on the page and dropped from an exact,
// inert copy, walked side by side.
//
// Text a copy of the page doesn't carry is added where it shows: what open shadow roots hold (web
// components some readers draw the chapter with) and same-origin frames' pages, each checked for
// hidden text the same way. Frames from other sites can't be read.

import { SEEN_KEY } from './readOnScript';

/** The `type` of the message the capture posts. */
export const CLIP_MESSAGE = 'ficshelf-clip';

/** Biggest page (characters of HTML) the capture sends to the app. */
export const MAX_CLIP_CHARS = 10_000_000;

/** What the capture posts: the page, or why it couldn't send it. */
export type ClipMessage =
  | { type: typeof CLIP_MESSAGE; nonce: string; url: string; title: string; lang: string; html: string; capped?: boolean; dropped?: number; blank?: number }
  | { type: typeof CLIP_MESSAGE; nonce: string; error: 'too-large' | 'failed' };

export interface ClipTiming {
  /** Quiet time after the page's last change before it's copied (ms). */
  quietMs?: number;
  /** Longest wait for a quiet page, including the page's own loading (ms). */
  maxWaitMs?: number;
  /** Elements checked for hiddenness before giving up on marking (very long pages). */
  maxElements?: number;
  /** Longest scroll through a page whose paragraphs are only filled in once they're nearly on screen (ms). */
  maxFillMs?: number;
  /** Longest walk down a page that keeps only the text near the screen (ms). */
  maxGatherMs?: number;
  /** Only text that wasn't on the page at an earlier capture (readers that add chapters as you scroll). */
  fresh?: boolean;
}

/** The JavaScript to inject for one tap on Clip. Ends with `true;` as injectJavaScript wants. */
export function clipScript(nonce: string, maxChars: number = MAX_CLIP_CHARS, timing: ClipTiming = {}): string {
  const cfg = {
    type: CLIP_MESSAGE,
    nonce,
    maxChars,
    quietMs: timing.quietMs ?? 700,
    maxWaitMs: timing.maxWaitMs ?? 4000,
    maxElements: timing.maxElements ?? 50_000,
    maxFillMs: timing.maxFillMs ?? 5000,
    maxGatherMs: timing.maxGatherMs ?? 7000,
    fresh: !!timing.fresh,
    key: SEEN_KEY,
  };
  return `(function () {
  var C = ${JSON.stringify(cfg)};
  function post(m) {
    m.type = C.type;
    m.nonce = C.nonce;
    window.ReactNativeWebView.postMessage(JSON.stringify(m));
  }
  function fail() {
    try { post({ error: 'failed' }); } catch (e) {}
  }
  var DROP = 'script,noscript,template,style,link,base,iframe,frame,frameset,object,embed,applet,svg,math,canvas,video,audio,source,track,input,textarea,select,option,button,dialog,portal';
  var META = { description: 1, author: 1, 'og:title': 1, 'og:description': 1, 'og:site_name': 1, 'article:published_time': 1 };
  var KEEP_ATTRS = { id: 1, class: 1, style: 1, title: 1, lang: 1, dir: 1, alt: 1, colspan: 1, rowspan: 1, start: 1, reversed: 1, datetime: 1, role: 1, rel: 1, itemprop: 1, open: 1 };
  // No hidden / aria-hidden: what shows was decided above, and a consent dialog can leave
  // aria-hidden="true" on the whole page, which the import cleanup would then throw away.
  function hiddenByStyle(cs) {
    return cs.display === 'none' || cs.opacity === '0' || cs.visibility === 'hidden' || cs.visibility === 'collapse';
  }
  // visibility is inherited and a child can turn it back on; display:none and opacity:0 hide the
  // whole subtree.
  function showsSomething(el) {
    var all = el.getElementsByTagName('*');
    for (var i = 0; i < all.length && i < 2000; i++) if (getComputedStyle(all[i]).visibility === 'visible') return true;
    return false;
  }
  function isHidden(el) {
    var cs = getComputedStyle(el);
    // display:contents has no box of its own (checkVisibility says hidden) but its children show.
    if (cs.display === 'contents') return false;
    if (hiddenByStyle(cs)) return !(cs.display !== 'none' && cs.opacity !== '0' && showsSomething(el));
    // A line only screen readers get (a pixel big, clipped): not on the page for anyone looking at it.
    if (cs.position === 'absolute' && cs.overflow !== 'visible' && (parseFloat(cs.width) <= 1 || parseFloat(cs.height) <= 1)) return true;
    // A short box pinned over the page ("Sign in to find out more", a cookie notice) isn't the story.
    if (cs.position === 'fixed') {
      var own = (el.textContent || '').trim().length;
      if (own < 800 && (document.body.textContent || '').length > own * 4) return true;
    }
    // A closed <details> hides its text from checkVisibility, but it's the reader's to open: keep it.
    if (el.checkVisibility && !(el.closest && el.closest('details:not([open])'))) {
      return !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    return false;
  }
  function afterSubtree(w) {
    for (;;) {
      if (w.nextSibling()) return true;
      if (!w.parentNode()) return false;
    }
  }
  // Open shadow roots and same-origin frames under an element, with what holds their text.
  function extrasOf(scope) {
    var out = [];
    var all = scope.getElementsByTagName('*');
    for (var i = 0; i < all.length && out.length < 200; i++) {
      var el = all[i];
      if (el.shadowRoot) out.push({ el: el, kind: 'shadow', root: el.shadowRoot });
      else if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try {
          var d = el.contentDocument;
          if (d && d.body && d.body.textContent.trim()) out.push({ el: el, kind: 'frame', root: d.body });
        } catch (e) {}
      }
    }
    return out;
  }
  // The copy of a live element, by the path of child positions from the top.
  function pathOf(el, top) {
    var path = [];
    for (var e = el; e && e !== top; e = e.parentNode) {
      if (!e.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(e.parentNode.childNodes, e));
    }
    return e === top ? path : null;
  }
  function follow(path, top) {
    var n = top;
    for (var i = 0; n && i < path.length; i++) n = n.childNodes[path[i]];
    return n || null;
  }
  function attached(n, top) {
    for (var e = n; e; e = e.parentNode) if (e === top) return true;
    return false;
  }
  // Which of the page's text was clipped, for readers that add chapters to the same page (kept in the
  // page's memory, nothing in its DOM; src/net/readOnScript.ts counts it as read before it scrolls).
  function memory() {
    var st = window[C.key];
    if (!st) {
      st = { seen: new WeakSet(), pending: [] };
      try { Object.defineProperty(window, C.key, { value: st, configurable: true }); } catch (e) {}
    }
    return st;
  }
  // Copies of text read before, by walking the live tree and its copy side by side.
  function readBefore(liveRoot, copyRoot, out) {
    var had = memory().seen;
    var a = (liveRoot.ownerDocument || document).createTreeWalker(liveRoot, 4);
    var b = copyRoot.ownerDocument.createTreeWalker(copyRoot, 4);
    while (a.nextNode() && b.nextNode()) if (had.has(a.currentNode)) out.push(b.currentNode);
  }
  // Takes text out of the copy, with the elements it leaves empty.
  function takeOut(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      for (;;) {
        var p = n.parentNode;
        if (!p) break;
        p.removeChild(n);
        if (p.nodeName === 'BODY' || p.nodeName === 'HTML' || (p.childNodes.length && /\\S/.test(p.textContent))) break;
        n = p;
      }
    }
  }
  function remember(liveRoot, hid) {
    var st = memory();
    var w = document.createTreeWalker(liveRoot, 5, { acceptNode: function (n) { return n.nodeType === 1 ? (hid.has(n) ? 2 : 3) : 1; } });
    while (w.nextNode()) st.pending.push(w.currentNode);
  }
  var seen = 0;
  var capped = false;
  var hiddenLive = typeof WeakSet === 'function' ? new WeakSet() : { add: function () {}, has: function () { return false; } };
  // The elements with text that wasn't read before somewhere in them.
  function newIn(liveRoot) {
    var had = memory().seen, on = new Set();
    var w = (liveRoot.ownerDocument || document).createTreeWalker(liveRoot, 4);
    while (w.nextNode()) {
      if (had.has(w.currentNode) || !/\\S/.test(w.currentNode.data)) continue;
      for (var e = w.currentNode.parentNode; e && !on.has(e); e = e.parentNode) on.add(e);
    }
    return on;
  }
  // Walks a live tree and its copy side by side; the copies of hidden elements go in drop. With \`only\`, passes over the rest: on a
  // page with hundreds of chapters the newest, at its end, would come after maxElements.
  function markHidden(liveRoot, copyRoot, drop, only) {
    var a = (liveRoot.ownerDocument || document).createTreeWalker(liveRoot, 1);
    var b = copyRoot.ownerDocument.createTreeWalker(copyRoot, 1);
    var more = !!a.nextNode() && !!b.nextNode();
    while (more) {
      if (only && !only.has(a.currentNode)) { more = afterSubtree(a) && afterSubtree(b); continue; }
      if (++seen > C.maxElements) { capped = true; return; }
      if (isHidden(a.currentNode)) {
        drop.push(b.currentNode);
        hiddenLive.add(a.currentNode);
        more = afterSubtree(a) && afterSubtree(b);
      } else {
        more = !!a.nextNode() && !!b.nextNode();
      }
    }
  }
  function copyPage() {
    var live = document.documentElement;
    // A template's document has no scripts or custom elements: the copy stays inert.
    var inert = document.createElement('template').content.ownerDocument || document;
    var root = inert.importNode(live, true);
    var liveBody = document.body;
    var index = liveBody ? Array.prototype.indexOf.call(live.children, liveBody) : -1;
    var copyBody = index >= 0 ? root.children[index] : null;
    var drop = [];
    // Where shadow roots' and frames' text goes in the copy, found before anything moves.
    var extras = liveBody && copyBody ? extrasOf(liveBody) : [];
    for (var x = 0; x < extras.length; x++) {
      var path = pathOf(extras[x].el, live);
      extras[x].copy = path ? follow(path, root) : null;
    }
    var long = gathered && attached(gathered.box, live) ? pathOf(gathered.box, live) : null;
    var place = long ? follow(long, root) : null;
    var old = [];
    if (C.fresh && liveBody && copyBody) readBefore(liveBody, copyBody, old);
    if (liveBody && copyBody) markHidden(liveBody, copyBody, drop, C.fresh ? newIn(liveBody) : null);
    memory().pending = [];
    if (liveBody) remember(liveBody, hiddenLive);
    takeOut(old);
    for (var i = 0; i < drop.length; i++) if (drop[i].parentNode) drop[i].parentNode.removeChild(drop[i]);
    if (place && attached(place, root)) {
      while (place.firstChild) place.removeChild(place.firstChild);
      var read = memory();
      read.prints = read.prints || {};
      for (i = 0; i < gathered.nodes.length; i++) {
        place.appendChild(gathered.nodes[i]);
        read.prints[gathered.prints[i]] = 1;
      }
    }
    for (x = 0; x < extras.length; x++) {
      var ex = extras[x];
      if (!ex.copy || !attached(ex.copy, root)) continue;
      var holder = inert.createElement('div');
      for (var k = 0; k < ex.root.childNodes.length; k++) holder.appendChild(inert.importNode(ex.root.childNodes[k], true));
      var hid = [];
      var oldIn = [];
      if (C.fresh) readBefore(ex.root, holder, oldIn);
      markHidden(ex.root, holder, hid);
      remember(ex.root, hiddenLive);
      takeOut(oldIn);
      for (k = 0; k < hid.length; k++) if (hid[k].parentNode) hid[k].parentNode.removeChild(hid[k]);
      // A shadow root's text inside its element; a frame's page where the frame was.
      if (ex.kind === 'shadow') ex.copy.appendChild(holder);
      else ex.copy.parentNode.insertBefore(holder, ex.copy);
    }
    var gone = root.querySelectorAll(DROP);
    for (i = 0; i < gone.length; i++) if (gone[i].parentNode) gone[i].parentNode.removeChild(gone[i]);
    var metas = root.querySelectorAll('meta');
    for (i = 0; i < metas.length; i++) {
      var key = (metas[i].getAttribute('name') || metas[i].getAttribute('property') || '').toLowerCase();
      if (!META[key]) metas[i].parentNode.removeChild(metas[i]);
    }
    // A form often wraps a whole page (ASP.NET sites): keep its contents, drop the form.
    var forms = root.querySelectorAll('form');
    for (i = forms.length - 1; i >= 0; i--) {
      var f = forms[i];
      while (f.firstChild) f.parentNode.insertBefore(f.firstChild, f);
      f.parentNode.removeChild(f);
    }
    var notes = inert.createTreeWalker(root, 128);
    var comments = [];
    while (notes.nextNode()) comments.push(notes.currentNode);
    for (i = 0; i < comments.length; i++) comments[i].parentNode.removeChild(comments[i]);
    var els = root.getElementsByTagName('*');
    for (i = 0; i < els.length; i++) {
      var el = els[i];
      var meta = el.tagName === 'META';
      for (var j = el.attributes.length - 1; j >= 0; j--) {
        var name = el.attributes[j].name.toLowerCase();
        var value = el.attributes[j].value;
        if (name === 'href' && el.tagName === 'A') {
          // Reader mode weighs in-page (#) links less than others; nothing else needs the address.
          if (value.charAt(0) !== '#') el.setAttribute('href', 'https://link.invalid/');
        } else if (name === 'style') {
          if (/url\\s*\\(|expression/i.test(value)) el.removeAttribute(name);
        } else if (!(KEEP_ATTRS[name] === 1 || (meta && (name === 'name' || name === 'property' || name === 'content')))) {
          el.removeAttribute(el.attributes[j].name);
        }
      }
    }
    return { html: '<!DOCTYPE html>' + root.outerHTML, capped: capped, dropped: drop.length, extras: extras.length };
  }
  // Paragraphs the page has room for but no text in yet (put in once they're nearly on screen): three or more side by
  // side, as tall as a line. A &nbsp; is a gap the writer made.
  function blanks() {
    var ps = document.body ? document.body.querySelectorAll('p,div') : [];
    var parents = [], lists = [], out = [];
    for (var i = 0; i < ps.length; i++) {
      var e = ps[i];
      if (e.childElementCount || /[^ \\t\\r\\n]/.test(e.textContent) || e.shadowRoot) continue;
      if (e.closest('header,nav,footer,aside,[role=navigation],[class*=comment],[id*=comment]')) continue;
      var k = parents.lastIndexOf(e.parentNode);
      if (k < 0) { k = parents.push(e.parentNode) - 1; lists.push([]); }
      lists[k].push(e);
    }
    for (i = 0; i < lists.length; i++) {
      if (lists[i].length < 3 || lists[i].length < parents[i].childElementCount * 0.1) continue;
      for (var j = 0; j < lists[i].length; j++) if (lists[i][j].getBoundingClientRect().height >= 12) out.push(lists[i][j]);
    }
    return out.length < 3 ? [] : out;
  }
  // Paragraphs with text that are see-through, side by side with one another: they may fade in once they're on screen
  // (or never: a decoy, which then stays out).
  function clears() {
    var ps = document.body ? document.body.querySelectorAll('p,div') : [], parents = [], lists = [], out = [];
    for (var i = 0; i < ps.length; i++) {
      var e = ps[i];
      if (!/\\S/.test(e.textContent) || e.querySelector('p,div') || getComputedStyle(e).opacity !== '0') continue;
      var k = parents.lastIndexOf(e.parentNode);
      if (k < 0) { k = parents.push(e.parentNode) - 1; lists.push([]); }
      lists[k].push(e);
    }
    for (i = 0; i < lists.length; i++) if (lists[i].length >= 3) out = out.concat(lists[i]);
    return out;
  }
  var blank = 0;
  // Readers that keep only the text near the screen in the page: what each place held while going down, in order.
  var gathered = null;
  function mainBox() {
    var ps = document.body ? document.body.querySelectorAll('p,div') : [], parents = [], sums = [], best = -1;
    for (var i = 0; i < ps.length; i++) {
      if (ps[i].querySelector('p,div')) continue;
      var k = parents.lastIndexOf(ps[i].parentNode);
      if (k < 0) { k = parents.push(ps[i].parentNode) - 1; sums.push(0); }
      sums[k] += ps[i].textContent.length;
      if (best < 0 || sums[k] > sums[best]) best = k;
    }
    return best >= 0 && sums[best] > 200 ? parents[best] : null;
  }
  // Room for much more text than there is: a spacer, padding or a fixed height around paragraphs placed by hand.
  function windowed(box) {
    var screen = window.innerHeight || 600, cs = getComputedStyle(box), room = box.getBoundingClientRect().height;
    if (parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) > screen) return true;
    var kids = [].concat(Array.prototype.slice.call(box.children), box.parentElement ? Array.prototype.slice.call(box.parentElement.children) : []);
    var placed = 0, sum = 0;
    for (var i = 0; i < kids.length; i++) {
      var h = kids[i].getBoundingClientRect().height, media = kids[i].querySelector('img,video,canvas,iframe,svg,picture') || /^(?:IMG|VIDEO|CANVAS|IFRAME|SVG|PICTURE)$/i.test(kids[i].tagName);
      if (h > screen && !media && !/\\S/.test(kids[i].textContent)) return true;
      if (kids[i].parentNode === box) { sum += h; if (getComputedStyle(kids[i]).position === 'absolute') placed++; }
    }
    return placed >= 3 && room > screen * 1.5 && room > sum * 1.5;
  }
  function printOf(s) {
    s = s.replace(/\\s+/g, ' ').trim();
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return s.length + ':' + h;
  }
  function gather(next) {
    var box = C.fresh ? null : mainBox();
    if (!box || !windowed(box)) return next();
    var inert = document.createElement('template').content.ownerDocument || document;
    var own = null;
    for (var e = box; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 50) { own = e; break; }
    }
    var page = document.scrollingElement || document.documentElement;
    function top() { return own ? own.scrollTop : window.pageYOffset; }
    function go(y) { if (own) own.scrollTop = y; else window.scrollTo({ left: x, top: y, behavior: 'instant' }); }
    var x = window.pageXOffset, was = top(), end = Date.now() + C.maxGatherMs, prints = [], nodes = [], gaps = 0;
    function take() {
      var now = [];
      for (var i = 0; i < box.children.length; i++) {
        var k = box.children[i];
        if (/\\S/.test(k.textContent) && !isHidden(k)) now.push({ el: k, y: k.getBoundingClientRect().top, print: printOf(k.textContent) });
      }
      now.sort(function (a, b) { return a.y - b.y; });
      if (!now.length) return;
      // Where what's shown now carries on from what was taken: the longest stretch both have.
      var from = 0, joined = !prints.length;
      for (var s = Math.max(0, prints.length - now.length); s < prints.length && !joined; s++) {
        var same = true;
        for (var j = s; j < prints.length && same; j++) same = prints[j] === now[j - s].print;
        if (same) { from = prints.length - s; joined = true; }
      }
      // Still what was taken last, or a part of it.
      if (!joined && prints.join(' ').indexOf(now.map(function (n) { return n.print; }).join(' ')) >= 0) return;
      if (!joined) gaps++;
      for (var n = from; n < now.length; n++) {
        var copy = inert.importNode(now[n].el, true), hid = [];
        markHidden(now[n].el, copy, hid);
        for (var d = 0; d < hid.length; d++) if (hid[d].parentNode) hid[d].parentNode.removeChild(hid[d]);
        prints.push(now[n].print);
        nodes.push(copy);
      }
    }
    var shown = box.children.length;
    go(Math.max(0, top() + box.getBoundingClientRect().top - (own ? own.getBoundingClientRect().top : 0) - 50));
    setTimeout(function step() {
      try {
        take();
        var view = own ? own.clientHeight : window.innerHeight;
        var low = box.isConnected ? box.getBoundingClientRect().bottom - (own ? own.getBoundingClientRect().bottom : window.innerHeight) : 0;
        var left = (own || page).scrollHeight - view - top();
        if (low > 4 && left > 4 && Date.now() < end) { go(top() + view * 0.6); return setTimeout(step, 90); }
        if (nodes.length > shown) gathered = { box: box, nodes: nodes, prints: prints };
        if (gathered && low > 4 && left > 4) gaps++;
        if (gathered) blank += gaps;
        go(was);
      } catch (e) { gathered = null; }
      setTimeout(next, 90);
    }, 120);
  }
  // Goes down to them one after the other, as a reader would, then back to where the page was.
  function fill(next) {
    var faint = clears(), list = blanks().concat(faint);
    if (!list.length) return next();
    list.sort(function (a, b) { return a.getBoundingClientRect().top - b.getBoundingClientRect().top; });
    var x = window.pageXOffset, y = window.pageYOffset, end = Date.now() + C.maxFillMs, filled = 0, still = 0, at = 0, since = 0;
    function empty(e) {
      if (!e.isConnected) return false;
      return faint.indexOf(e) >= 0 ? getComputedStyle(e).opacity === '0' : !/[^ \\t\\r\\n]/.test(e.textContent) && !e.childElementCount;
    }
    (function step() {
      while (at < list.length && !empty(list[at])) { at++; filled++; since = 0; }
      // Nothing ever comes: they're gaps, not text.
      if (at < list.length && Date.now() < end && !(still >= 3 && !filled)) {
        if (!since) {
          since = Date.now();
          try { list[at].scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (e) { list[at].scrollIntoView(); }
        } else if (Date.now() - since > 600) { at++; still++; since = 0; }
        return setTimeout(step, 60);
      }
      if (filled) for (var i = 0; i < list.length; i++) if (faint.indexOf(list[i]) < 0 && empty(list[i])) blank++;
      window.scrollTo({ left: x, top: y, behavior: 'instant' });
      next();
    })();
  }
  function send() {
    try {
      var page = copyPage();
      if (page.html.length > C.maxChars) {
        post({ error: 'too-large' });
        return;
      }
      var m = { url: location.href, title: document.title || '', lang: document.documentElement.lang || '', html: page.html };
      if (page.capped) m.capped = true;
      // How many hidden elements were left out ("What Clip sees").
      if (blank) m.blank = blank;
      if (page.dropped) m.dropped = page.dropped;
      post(m);
    } catch (e) {
      fail();
    }
  }
  try {
    var done = false;
    var quiet = 0;
    var observer = null;
    var finish = function () {
      if (done) return;
      done = true;
      clearTimeout(quiet);
      clearTimeout(cap);
      if (observer) observer.disconnect();
      try { fill(function () { gather(send); }); } catch (e) { send(); }
    };
    var cap = setTimeout(finish, C.maxWaitMs);
    var settle = function () {
      clearTimeout(quiet);
      quiet = setTimeout(finish, C.quietMs);
    };
    var watch = function () {
      if (done) return;
      try {
        observer = new MutationObserver(settle);
        observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
      } catch (e) {}
      settle();
    };
    if (document.readyState === 'complete') watch();
    else window.addEventListener('load', watch, { once: true });
  } catch (e) {
    fail();
  }
})();
true;`;
}
