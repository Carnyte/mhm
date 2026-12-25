// The scripts "Clip & next" and "Clip the next chapters" run inside the page (src/app/web.tsx
// injects them like the capture script). They run in WebKit, not Hermes, so they use the page's
// own DOM.
//
// One script, three uses:
// - find: which control is the site's Next (a link or a button), whether the page looks locked
//   (buy / unlock / log in to read) or shows a bot check, and a fingerprint of the page's main text
//   so the app can tell when the next chapter has appeared (SPA readers swap the text without
//   changing the address);
// - press: the same search, then a click on the best Next, exactly as a tap would do;
// - report: "What Clip sees": every candidate with its score, for fixing a site from a report.
//
// What it posts is labels (the words on buttons, at most 40 characters), counts and a hash: never
// the chapter's text, link addresses, cookies or anything the page keeps in scripts. It never
// clicks anything that looks like buying, unlocking or subscribing, never a hidden or disabled
// control, and never touches a bot check.

/** The `type` of the message these scripts post. */
export const NEXT_MESSAGE = 'ficshelf-next';

export type NextAction = 'find' | 'press' | 'report';

/** One control the page offers, as "What Clip sees" lists it. */
export interface NextCandidate {
  label: string;
  tag: string;
  kind: 'link' | 'button';
  score: number;
  disabled?: boolean;
  hidden?: boolean;
  locked?: boolean;
}

/** What the find / press / report script posts. */
export interface NextMessage {
  type: typeof NEXT_MESSAGE;
  nonce: string;
  action: NextAction;
  url: string;
  title?: string;
  /** A usable Next was found (score ≥ 30, visible, enabled, not a buy / unlock control). */
  found: boolean;
  label?: string;
  kind?: 'link' | 'button';
  score?: number;
  /** Usable Next candidates (the best one is used). */
  candidates: number;
  /** The best Next goes to this chapter's next page ("Next page", ?page=2), not to the next chapter. */
  page?: boolean;
  /** Next surely stays in the story: the site calls it the next chapter, or the address differs only in its last number, one higher. */
  sure?: boolean;
  /** Next controls were there but every one was disabled (the last chapter, usually). */
  disabled?: boolean;
  /** Hash and length of the page's main text: changes when the next chapter is shown. */
  fp: string;
  /** Labels of buy / unlock / log-in-to-read controls or notices in the page's content. */
  lock: string[];
  /** A bot check fills the page ('title', 'challenge', 'text'). */
  bot?: string;
  /** A captcha widget shows somewhere (comment forms have them too: only telling when the text is missing). */
  botWidget?: boolean;
  /** press: the Next was clicked. */
  pressed?: boolean;
  /** report: the candidates, best first. */
  report?: NextCandidate[];
  error?: 'failed';
}

/** Labels that mean "next" (lower case, the whole label once arrows and colons are trimmed). */
export const NEXT_WORDS = [
  'next', 'next chapter', 'next episode', 'next part', 'next page', 'continue reading',
  '›', '»', '→', '>', '>>', '⟩', '❯',
  '다음', '다음화', '다음 화', '다음 회', '다음편', '다음 편',
  '次', '次へ', '次の話', '次話', '次のエピソード', '下一章', '下一页', '下一頁', '下一話', '下一话',
  'siguiente', 'capítulo siguiente', 'siguiente capítulo', 'suivant', 'chapitre suivant',
  'próximo', 'próximo capítulo', 'weiter', 'nächstes kapitel', 'далее', 'дальше', 'вперёд', 'вперед', 'следующая', 'следующая глава', 'читать дальше',
  'sonraki', 'sonraki bölüm', 'tiếp', 'chương tiếp', 'selanjutnya', 'berikutnya', 'avanti', 'successivo',
];

/** Labels that mean the next page. Beside a "Next chapter" they come first: the chapter isn't over. */
export const NEXT_PAGE_WORDS = ['next page', '下一页', '下一頁', '다음 페이지', '次のページ', 'page suivante', 'página siguiente', 'siguiente página', 'próxima página', 'nächste seite', 'следующая страница'];

/** Labels that may go on with the chapter's name ("Next chapter: The Fall"). */
const NEXT_PREFIXES = ['next chapter', 'next episode', 'next part', 'chapitre suivant', 'capítulo siguiente', 'siguiente capítulo', 'nächstes kapitel', '다음화', '下一章', '次の話', 'следующая глава'];

/** Words of buying, unlocking, subscribing and logging in to read: never pressed; they stop a run. */
export const LOCK_PATTERN =
  '\\b(?:buy|purchase|unlock|coins?|premium)\\b|subscribe to (?:read|continue)|(?:log|sign) ?in to (?:read|continue|view|unlock)|sign in to\\b|[$€£¥₩]\\s?\\d|구매|결제|코인|이용권|로그인|購入|解锁|解鎖|购买|購買|金币|金幣|\\bcomprar\\b|\\bacheter\\b|\\bkaufen\\b';

/** A text block that says the chapter is locked in so many words (story prose rarely does). */
export const LOCKED_TEXT_PATTERN =
  '(?:unlock|purchase|buy) (?:this|the|next)? ?(?:chapter|episode|part)|(?:chapter|episode) (?:is )?locked|(?:log|sign) ?in to (?:read|continue|view|unlock)|subscribe to (?:read|continue)|이용권|구매하|결제하|로그인 후|(?:support|join) (?:us|me) on patreon to (?:access|read|unlock|see)|patreon[- ](?:exclusive|only) (?:chapter|episode|content)|購入して|解锁本章|购买本章|購買本章' +
  // A teaser's end: always about this chapter, since a story has rooms "for members only" too.
  '|(?:rest|remainder) of this (?:chapter|episode)\\b[^.!?]{0,60}\\b(?:members?|subscribers?|patrons?|premium|vip|log(?:ged)? ?in|sign(?:ed)? ?in|app)\\b' +
  '|\\bthis (?:chapter|episode) is (?:only |exclusively )?(?:available |reserved |exclusive )?(?:only )?(?:for|to|in) (?:our |the )?(?:members?|subscribers?|patrons?|premium|vip|app)\\b' +
  '|\\b(?:members?|subscribers?|patrons?|premium|vip)[- ]only (?:chapter|episode)\\b' +
  '|\\bto (?:read|see|unlock) the (?:(?:rest|remainder) of (?:this|the) |full )(?:chapter|episode)\\b';

export const NEXT_SCORE_MIN = 30;

/** The JavaScript to inject for one find / press / report. Ends with `true;` as injectJavaScript wants. */
export function nextScript(nonce: string, action: NextAction, attempt = 0): string {
  const cfg = { type: NEXT_MESSAGE, nonce, action, attempt, words: [...NEXT_WORDS, ...NEXT_PAGE_WORDS], pages: NEXT_PAGE_WORDS, prefixes: NEXT_PREFIXES, lock: LOCK_PATTERN, strong: LOCKED_TEXT_PATTERN, min: NEXT_SCORE_MIN };
  return `(function () {
  var C = ${JSON.stringify(cfg)};
  function post(m) {
    m.type = C.type;
    m.nonce = C.nonce;
    m.action = C.action;
    window.ReactNativeWebView.postMessage(JSON.stringify(m));
  }
  var WORDS = {};
  for (var w = 0; w < C.words.length; w++) WORDS[C.words[w]] = 1;
  var LOCK = new RegExp(C.lock, 'i');
  var CHAPTERISH = /chapter|episode|\\bpart\\b|\\bch\\.|화|章|話|capítulo|chapitre|kapitel|глава|bölüm|chương/i;
  var STRONG = new RegExp(C.strong, 'i');
  var LOCK_HINT = /lock|paywall|purchase|premium|paid|\\bvip\\b|subscri|login|signin/i;
  var COMMENTS = /comment|disqus|reply/i;
  var PAGER = /pag(?:er|ination)|chapter[-_]?nav|nav[-_]?(?:buttons?|links?)|reader[-_]?(?:nav|footer|bottom)|chapter[-_]?(?:footer|bottom|buttons?)/i;
  var CHROME = 'header,nav,footer,aside,[role=navigation],[role=banner],[role=contentinfo],[role=complementary],dialog:not([open])';
  // A chapter list (a table of contents with prices on its locked chapters) isn't this chapter's lock.
  function inList(el) {
    var list = el.closest && el.closest('ul,ol,table,select');
    return !!list && list.querySelectorAll('a,button').length > 8;
  }
  function clip(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function squash(s) { return String(s || '').replace(/\\s+/g, ' ').trim(); }
  function names(el) { return ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : el.getAttribute('class') || '')).trim(); }
  function inside(el, re) {
    for (var e = el; e && e !== document.body; e = e.parentElement) if (re.test(names(e))) return true;
    return false;
  }
  function hidden(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      var cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0') return true;
    }
    if (el.checkVisibility) return !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    return false;
  }
  function disabled(el) {
    return el.disabled === true || !!(el.closest && el.closest('[disabled],[aria-disabled=true],.disabled,.is-disabled'));
  }
  function labels(el) {
    var out = [];
    var tag = el.tagName;
    if (tag === 'INPUT') out.push(el.value || '');
    else out.push(el.innerText || el.textContent || '');
    out.push(el.getAttribute('aria-label') || '', el.getAttribute('title') || '');
    var img = el.querySelector && el.querySelector('img[alt]');
    if (img) out.push(img.getAttribute('alt') || '');
    var res = [];
    for (var i = 0; i < out.length; i++) { var s = squash(out[i]); if (s) res.push(s); }
    return res;
  }
  var BACK = /^(?:prev|previous|back|last chapter|zurück|précédent|anterior|назад|предыдущ|이전|前へ|前の|上一)/i;
  function trimArrows(s) { return s.replace(/^[\\s›»→>‹«←<:.|·–—-]+|[\\s›»→>‹«←<:.|·–—-]+$/g, ''); }
  function isNext(label) {
    var n = label.toLowerCase();
    if (WORDS[n]) return true;
    var core = trimArrows(n);
    if (core && WORDS[core]) return true;
    // "Next: Chapter 5", "Next - The Fall".
    if (/^next\\s*[:：–—-]\\s*\\S/.test(core)) return true;
    for (var i = 0; i < C.prefixes.length; i++) {
      var p = C.prefixes[i];
      if (core.indexOf(p) === 0 && core.length <= p.length + 80 && /^[\\s:：–—-]/.test(core.slice(p.length))) return true;
    }
    return false;
  }
  // An address without its page number, and the number.
  function pageOf(href) {
    var u, n = 0;
    try { u = new URL(href, location.href); } catch (e) { return null; }
    var q = u.search.replace(/^\\?/, '').split('&').filter(function (kv) {
      var m = /^(?:page|p|pg|paged|page_?no|page_?num)=(\\d{1,3})$/i.exec(kv);
      if (m) n = Number(m[1]);
      return !!kv && !m;
    }).join('&');
    var path = u.pathname.replace(/\\/page[-\\/]?(\\d{1,3})\\/?$/i, function (all, k) { n = Number(k); return ''; }).replace(/\\/$/, '');
    return { base: u.host + path + '?' + q, stem: u.host + path.replace(/\\.[a-z]{2,5}$/i, ''), n: n };
  }
  // The chapter's own next page: by its label, or by an address that differs only by a page number that is one higher.
  function turnsPage(el, ls) {
    var href = el.tagName === 'A' ? el.getAttribute('href') || '' : '';
    if (/comment|review|repl(?:y|ies)/i.test(href)) return false;
    for (var i = 0; i < ls.length; i++) if (C.pages.indexOf(trimArrows(ls[i].toLowerCase())) >= 0 || /[(\\[](?:continued|cont\\.?|cont['’]d)[)\\]]$/i.test(ls[i])) return true;
    if (!href || /^(?:#|javascript:)/i.test(href)) return false;
    var a = pageOf(location.href), b = pageOf(href);
    if (!a || !b) return false;
    if (a.base === b.base) return b.n === (a.n || 1) + 1;
    return !a.n && b.stem === a.stem + '_2';
  }
  // /text/69/p.1 → /text/69/p.2. One number alone could be any story's: /story/123 → /story/124.
  function stepsOn(href) {
    var a = location.pathname + location.search, u;
    try { u = new URL(href, location.href); } catch (e) { return false; }
    if (u.host !== location.host) return false;
    var b = u.pathname + u.search, x = a.match(/\\d+/g) || [], y = b.match(/\\d+/g) || [], n = x.length - 1;
    return n > 0 && y.length === x.length && a.replace(/\\d+/g, '#') === b.replace(/\\d+/g, '#') && x.slice(0, n).join() === y.slice(0, n).join() && Number(y[n]) === Number(x[n]) + 1;
  }
  function nextNamed(el) {
    var parts = names(el).split(/\\s+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '__next') continue;
      if (/(?:^|[-_])next(?:[-_]|$)/i.test(parts[i])) return true;
    }
    return false;
  }
  // Short text around a control ("Next  ·  5 coins") that could say it costs something.
  function nearby(el) {
    var p = el.parentElement;
    var t = p ? squash(p.innerText || p.textContent) : '';
    return t.length <= 100 ? t : '';
  }
  function top(el) {
    try { var r = el.getBoundingClientRect(); return r.top + (window.scrollY || 0); } catch (e) { return 0; }
  }
  // The element whose paragraphs hold the most text: the chapter, on nearly every reader.
  function mainText() {
    var ps = document.getElementsByTagName('p');
    var best = null, bestLen = 0, sums = [], at = new Map();
    for (var i = 0; i < ps.length; i++) {
      var parent = ps[i].parentElement;
      if (!parent) continue;
      var len = (ps[i].textContent || '').length;
      var k = at.get(parent);
      if (k == null) { k = sums.push(0) - 1; at.set(parent, k); }
      sums[k] += len;
      if (sums[k] > bestLen) { bestLen = sums[k]; best = parent; }
    }
    return best || document.body;
  }
  // Open shadow roots on the page (web components some readers draw the chapter or buttons with).
  function shadowRoots() {
    var out = [];
    var all = document.getElementsByTagName('*');
    for (var i = 0; i < all.length && out.length < 200; i++) if (all[i].shadowRoot) out.push(all[i].shadowRoot);
    return out;
  }
  var SHADOWS = shadowRoots();
  // How much text there is in every place with a chapter's worth of it: a chapter put under a longer one shows here.
  function allText() {
    var ps = document.getElementsByTagName('p'), at = new Map(), sums = [], n = 0;
    for (var i = 0; i < ps.length; i++) {
      var k = at.get(ps[i].parentElement);
      if (k == null) { k = sums.push(0) - 1; at.set(ps[i].parentElement, k); }
      sums[k] += (ps[i].textContent || '').length;
    }
    for (var j = 0; j < sums.length; j++) if (sums[j] > 400) n += sums[j];
    return n;
  }
  function fingerprint() {
    var el = mainText();
    var t = el ? squash(el.innerText || el.textContent) : '';
    for (var r = 0; r < SHADOWS.length && t.length < 20000; r++) t += ' ' + squash(SHADOWS[r].textContent);
    var s = t.slice(0, 5000);
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16) + ':' + t.length + ':' + allText();
  }
  function botCheck() {
    var title = squash(document.title);
    if (/^(?:just a moment(?:\\.\\.\\.|…)?|attention required! \\| cloudflare|un instant(?:\\.\\.\\.|…)?)$/i.test(title)) return 'title';
    if (document.querySelector('#challenge-form,#challenge-stage,#cf-challenge-running,.cf-browser-verification') || typeof window._cf_chl_opt !== 'undefined') return 'challenge';
    var body = document.body ? squash(document.body.innerText || document.body.textContent) : '';
    if (body.length < 3000 && /verify (?:you are|you're|that you are) (?:a )?human|checking (?:if the site connection is secure|your browser)|are you a robot/i.test(body)) return 'text';
    return '';
  }
  function botWidget() {
    var frames = document.querySelectorAll('iframe[src]');
    for (var i = 0; i < frames.length; i++) {
      var src = frames[i].getAttribute('src') || '';
      var captcha = /hcaptcha\\.com|challenges\\.cloudflare\\.com/i.test(src) || (/recaptcha/i.test(src) && !/size=invisible/i.test(src));
      if (captcha && !hidden(frames[i])) return true;
    }
    var boxes = document.querySelectorAll('.cf-turnstile,.h-captcha,.g-recaptcha');
    for (i = 0; i < boxes.length; i++) if (!hidden(boxes[i]) && !/invisible/i.test(boxes[i].getAttribute('data-size') || '')) return true;
    return false;
  }
  // Some sites put their whole reader in an <aside>: with no story text anywhere else, one counts as the page.
  var bare = null;
  function aSidebar(el) {
    var c = el.closest(CHROME);
    if (!c || c.tagName !== 'ASIDE') return !!c;
    if (c.parentElement && c.parentElement.closest(CHROME)) return true;
    if (bare === null) {
      var ps = document.getElementsByTagName('p'), parents = [], sums = [];
      bare = true;
      for (var i = 0; i < ps.length && bare; i++) {
        var box = ps[i].parentElement;
        if (box.closest(CHROME) || inside(box, COMMENTS) || hidden(ps[i])) continue;
        var k = parents.lastIndexOf(box);
        if (k < 0) { k = parents.push(box) - 1; sums.push(0); }
        if ((sums[k] += (ps[i].textContent || '').length) > 400) bare = false;
      }
    }
    return !bare;
  }
  function lockSignals() {
    var out = [];
    var els = document.querySelectorAll('a,button,[role=button],input[type=submit],input[type=button],p,div,span,section,strong,b,h2,h3,h4');
    for (var i = 0; i < els.length && out.length < 5; i++) {
      var el = els[i];
      var control = /^(A|BUTTON|INPUT)$/.test(el.tagName) || el.getAttribute('role') === 'button';
      // A chapter's box is no notice, and innerText would lay it out again: hundreds of them on a page that keeps every chapter.
      if (!control && (el.children.length > 3 || (el.textContent || '').length > 2000)) continue;
      var t = control ? (labels(el)[0] || '') : squash(el.innerText || el.textContent);
      if (!t || t.length > (control ? 60 : 200)) continue;
      // A story sentence ("he paid five coins") is no paywall: text blocks count only when they're
      // marked as a lock notice or say so in so many words, and not as a parent's sum of them.
      var m = control || LOCK_HINT.test(names(el)) ? t.match(LOCK) : t.match(STRONG);
      if (!m) continue;
      // "<p><a>Subscribe</a> to read the rest of this chapter</p>" is one notice, not a box of controls.
      if (!control && (el.children.length > 3 || (!(el.tagName === 'P' && /(?:this|the|full) (?:chapter|episode)/i.test(t) && !/comment|review/i.test(t)) && el.querySelector('a,button,[role=button],input')))) continue;
      if (aSidebar(el) || inside(el, COMMENTS) || (control && inList(el)) || hidden(el)) continue;
      out.push(control ? clip(t, 40) : 'notice: ' + m[0].toLowerCase());
    }
    return out;
  }
  function candidates() {
    var list = [];
    var relLink = document.querySelector('link[rel~=next][href]');
    var relHref = relLink ? relLink.href : '';
    var SEL = 'a,button,[role=button],[role=link],input[type=button],input[type=submit],[onclick]';
    var els = Array.prototype.slice.call(document.querySelectorAll(SEL));
    for (var r = 0; r < SHADOWS.length; r++) els = els.concat(Array.prototype.slice.call(SHADOWS[r].querySelectorAll(SEL)));
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var ls = labels(el);
      var score = 0;
      var rel = (el.tagName === 'A' && (/(?:^|\\s)next(?:\\s|$)/i.test(el.getAttribute('rel') || '') || (relHref && el.href === relHref)));
      if (rel) score += 50;
      var named = false;
      for (var j = 0; j < ls.length; j++) if (isNext(ls[j])) { named = true; break; }
      // "Глава 2 →" in a box called next, while this is chapter 1.
      if (!named && el.tagName !== 'INPUT' && (nextNamed(el) || (el.parentElement && nextNamed(el.parentElement))) && ls.length && numberIn(ls[0]) >= 0 && numberIn(ls[0]) === hereNumber() + 1) named = true;
      if (named) score += 30 + (CHAPTERISH.test(ls.join(' ')) ? 10 : 0);
      if (nextNamed(el)) score += 15;
      // The way back, whatever a hint in the page's head says (it may have stayed on an earlier chapter).
      if (!named && BACK.test(trimArrows((ls[0] || '').toLowerCase()))) { if (relHref && el.href === relHref) relHref = ''; continue; }
      if (score === 0) continue;
      if (el.closest('nav,footer,[role=navigation]') || inside(el, PAGER)) score += 10;
      // A comment section's pager (rel=next included) never beats the reader's own Next.
      if (inside(el, COMMENTS)) score -= 60;
      var label = clip(ls[0] || el.getAttribute('rel') || '', 40);
      var c = { el: el, label: label, tag: el.tagName.toLowerCase(), kind: el.tagName === 'A' ? 'link' : 'button', score: score, order: i, y: top(el) };
      if (score > 0 && turnsPage(el, ls)) c.page = true;
      if (named) c.named = true;
      if (LOCK.test(ls.join(' ')) || LOCK.test(nearby(el))) c.locked = true;
      else if (hidden(el)) c.hidden = true;
      else if (disabled(el)) c.disabled = true;
      list.push(c);
    }
    if (relLink && /^https?:/i.test(relHref) && relHref.split('#')[0] !== location.href.split('#')[0]) list.push({ el: relLink, label: 'rel=next', tag: 'link', kind: 'link', score: 40, order: els.length, y: -1, head: true });
    list.sort(function (a, b) { return b.score - a.score || b.y - a.y || b.order - a.order; });
    return list;
  }
  // ---- pages without a Next of the usual kind: only looked at when there's none ----
  var NUM = /(?:chapter|chap\\.?|\\bch\\.?|episode|\\bep\\.?|part|capítulo|chapitre|kapitel|глава|bölüm|chương)\\s*#?(\\d{1,5})\\b|第\\s*(\\d{1,5})\\s*[章话話回]|(\\d{1,5})\\s*(?:화|회)/i;
  function numberIn(s, bare) {
    var m = NUM.exec(s) || (bare ? /^\\s*#?(\\d{1,5})(?:\\s*[.:–—-]|\\s*$)/.exec(s) : null);
    return m ? Number(m[1] || m[2] || m[3]) : -1;
  }
  function parts(href) {
    var u;
    try { u = new URL(href, location.href); } catch (e) { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    var path = u.pathname.replace(/\\/$/, ''), cut = path.lastIndexOf('/');
    return { host: u.host, dir: path.slice(0, cut + 1), last: path.slice(cut + 1), query: u.search };
  }
  // Another page of the same story, by its address: same folder, or the same page asked for with one other value.
  function sibling(href) {
    var a = parts(location.href), b = href && !/^(?:#|javascript:)/i.test(href) ? parts(href) : null;
    if (!a || !b || a.host !== b.host || a.dir !== b.dir) return null;
    if (a.last !== b.last) return { from: a.last, to: b.last };
    var x = a.query.slice(1).split('&'), y = b.query.slice(1).split('&'), diff = [];
    if (x.length !== y.length) return null;
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) diff.push(i);
    return diff.length === 1 ? { from: x[diff[0]], to: y[diff[0]] } : null;
  }
  // The number of the chapter on screen: the page's title, else its headings.
  function hereNumber() {
    var n = numberIn(document.title);
    var hs = document.querySelectorAll('h1,h2');
    for (var i = 0; n < 0 && i < hs.length; i++) if (!hs[i].closest(CHROME) && !hidden(hs[i])) n = numberIn(squash(hs[i].textContent));
    return n;
  }
  function paid(el) {
    var row = el.closest('li,tr') || el;
    return LOCK.test(squash(row.textContent).slice(0, 200)) || !!row.querySelector('[class*=lock],[class*=coin],[class*=premium]') || /(?:^|[-_ ])(?:un)?(?:lock|locked|premium|paid|vip)(?:$|[-_ ])/i.test(names(row) + ' ' + names(el));
  }
  function otherWays() {
    var out = [], i, el, n = hereNumber();
    // "Next" in an element of no special kind that takes clicks (its innermost one: a click there reaches them all).
    var plain = document.querySelectorAll('div,span,p,li,i,b,strong');
    for (i = 0; i < plain.length; i++) {
      el = plain[i];
      var t = el.childElementCount ? '' : squash(el.textContent);
      if (!t || t.length > 40 || !isNext(t) || getComputedStyle(el).cursor !== 'pointer' || el.closest('a,button') || inside(el, COMMENTS) || inside(el, /slick|swiper|carousel|slider/i)) continue;
      if (hidden(el) || disabled(el)) continue;
      out.push({ el: el, label: t, tag: el.tagName.toLowerCase(), kind: 'button', score: 35, locked: LOCK.test(nearby(el)) });
    }
    if (out.length) return out;
    // The chapter after this one by its number: a link (a chapter list, "Chapter 5: Dusk" under the text) or a list to pick from.
    if (n >= 0) {
      var selects = document.querySelectorAll('select');
      for (i = 0; i < selects.length; i++) {
        var opts = selects[i].options, at = selects[i].selectedIndex;
        if (opts.length < 2 || at < 0 || inside(selects[i], COMMENTS) || /font|size|theme|speed|voice|lang/i.test(names(selects[i]) + ' ' + (selects[i].name || '')) || numberIn(opts[at].text, true) !== n) continue;
        for (var o = 0; o < opts.length; o++) {
          if (numberIn(opts[o].text, true) !== n + 1 || opts[o].disabled) continue;
          out.push({ el: selects[i], pick: o, label: clip(squash(opts[o].text), 40), tag: 'select', kind: 'button', score: 32, locked: LOCK.test(opts[o].text) });
          break;
        }
      }
      var links = document.querySelectorAll('a');
      for (i = 0; i < links.length; i++) {
        el = links[i];
        // Without an address a script takes the click.
        if ((el.hasAttribute('href') && !/^(?:#|javascript:)/i.test(el.getAttribute('href')) && !sibling(el.getAttribute('href'))) || inside(el, COMMENTS)) continue;
        var label = labels(el)[0] || squash(el.textContent);
        // "Iron Harbour, Chapter 13" is another story's: the number comes first in a story's own list.
        if (numberIn(label, true) !== n + 1 || label.search(/\\d/) > 16) continue;
        // In a closed chapter list a link is as good; one hidden by itself is a trap.
        var list = hidden(el) ? el.closest('ul,ol,table') : null;
        if (hidden(el) && !(list && list.querySelectorAll('a[href]').length >= 3 && hidden(list))) continue;
        out.push({ el: el, label: clip(label, 40), tag: 'a', kind: 'link', score: 33, locked: paid(el) });
      }
    }
    if (out.length) return out;
    // An arrow without any label, to the address one number on.
    var arrows = document.querySelectorAll('a[href]');
    for (i = 0; i < arrows.length; i++) {
      el = arrows[i];
      var s = labels(el).length ? null : sibling(el.getAttribute('href'));
      var r = el.getBoundingClientRect();
      // Bigger than a button is a story's cover.
      if (!s || !el.querySelector('svg,img,i,span') || r.width > 160 || r.height > 90 || hidden(el) || inside(el, COMMENTS)) continue;
      var a = /^(.*?)(\\d{1,9})(\\D*)$/.exec(s.from), b = /^(.*?)(\\d{1,9})(\\D*)$/.exec(s.to);
      if (a && b && a[1] === b[1] && a[3] === b[3] && Number(b[2]) === Number(a[2]) + 1) out.push({ el: el, label: '(arrow)', tag: 'a', kind: 'link', score: 31, locked: LOCK.test(nearby(el)) });
    }
    return out;
  }
  try {
    var all = candidates();
    var usable = [];
    var off = 0;
    for (var i = 0; i < all.length; i++) {
      if (all[i].score < C.min) continue;
      if (all[i].disabled) off++;
      else if (!all[i].hidden && !all[i].locked) usable.push(all[i]);
    }
    var barred = '';
    if (!usable.length && !off) {
      var others = otherWays();
      all = all.concat(others);
      for (i = 0; i < others.length; i++) if (!others[i].locked) usable.push(others[i]);
      if (others.length && !usable.length) barred = others[0].label;
    }
    var best = usable[0];
    // A blog's own "Next →" goes to the next post; where the writer says "Next chapter" somewhere else, that's the way.
    if (best && !best.head && !CHAPTERISH.test(best.label)) {
      for (i = 1; i < usable.length; i++) {
        if (usable[i].named && usable[i].el.href && best.el.href && usable[i].el.href !== best.el.href && CHAPTERISH.test(usable[i].label)) { best = usable[i]; break; }
      }
    }
    // The rest of this chapter before the next one.
    for (i = 0; i < usable.length; i++) if (usable[i].page) { best = usable[i]; break; }
    var m = { url: location.href, title: document.title || '', found: !!best, candidates: usable.length, fp: fingerprint(), lock: lockSignals() };
    if (best) { m.label = best.label; m.kind = best.kind; m.score = best.score; if (best.page) m.page = true; }
    if (best && best.el.href) {
      m.sure = stepsOn(best.el.href) || undefined;
      for (i = 0; i < usable.length && !m.sure; i++) if (usable[i].el.href === best.el.href && /\\b(?:chapter|episode)\\b|화|章|話|глава|chapitre|cap[ií]tulo|kapitel/i.test(usable[i].label)) m.sure = true;
    }
    else if (off) m.disabled = true;
    // The next chapter is there and costs something: that's no end of the story.
    // Said only when it's to be pressed: the chapter on screen isn't locked.
    else if (barred && C.action === 'press' && !m.lock.length) m.lock.push(barred);
    var bot = botCheck();
    if (bot) m.bot = bot;
    if (botWidget()) m.botWidget = true;
    if (C.action === 'report') {
      m.report = all.slice(0, 12).map(function (c) {
        var r = { label: c.label, tag: c.tag, kind: c.kind, score: c.score };
        if (c.disabled) r.disabled = true;
        if (c.hidden) r.hidden = true;
        if (c.locked) r.locked = true;
        return r;
      });
    }
    if (C.action === 'press') {
      // The best one was pressed and nothing came of it: another that leads somewhere else.
      if (C.attempt === 2 && best) {
        for (i = 0; i < usable.length; i++) if (usable[i].el !== best.el && (!usable[i].el.href || usable[i].el.href !== best.el.href)) { best = usable[i]; break; }
      }
      m.pressed = !!best;
      post(m);
      if (best) {
        // A click an advert or a broken script swallows: the link's own address does the same.
        if (best.head || (C.attempt === 1 && best.el.tagName === 'A' && /^https?:/i.test(best.el.href) && !/^#/.test(best.el.getAttribute('href') || '#'))) location.assign(best.el.href);
        else if (best.pick != null) {
          best.el.selectedIndex = best.pick;
          best.el.dispatchEvent(new Event('input', { bubbles: true }));
          best.el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        else best.el.click();
      }
      return;
    }
    post(m);
  } catch (e) {
    try { post({ url: location.href, found: false, candidates: 0, fp: '', lock: [], error: 'failed' }); } catch (e2) {}
  }
})();
true;`;
}

/** Finds the site's Next and the page's signals, without clicking anything. */
export const findNextScript = (nonce: string) => nextScript(nonce, 'find');
/** Clicks the site's Next once, as a tap would (only a usable one: never buy / unlock / hidden / disabled). */
export const pressNextScript = (nonce: string, attempt = 0) => nextScript(nonce, 'press', attempt);
/** Every candidate with its score, for "What Clip sees". */
export const reportNextScript = (nonce: string) => nextScript(nonce, 'report');
