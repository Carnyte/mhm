// A creator's own style for a work (AO3's "work skin": text messages, letters, newspaper pages) made
// safe for the reader page. It's CSS written by a stranger, so it's rebuilt from what's known to
// be harmless, never passed through: rules reach only the chapter's text (#text), nothing loads from
// the web, nothing leaves its place on the page (position: fixed), and no @rules. AO3 cleans skins
// too and scopes them to #workskin; nothing here relies on that.

const MAX_CSS = 200_000;
const MAX_RULES = 3000;

/** Tags, classes, ids, attributes, pseudo-classes and combinators; no quotes that could hide a bracket. */
const SELECTOR = /^[\w\s.#:>+~*()[\]="'|^$-]+$/;
const PROPERTY = /^-?[a-z]+(?:-[a-z]+)*$/;
/** Ways a value can load something, run something, or read the page's own settings; escapes that hide them. */
const BAD_VALUE = /[\\<>{}@]|(?:url|image|image-set|cross-fade|element|expression|var|env|attr|src)\s*\(|javascript:|-moz-binding/i;
const BAD_PROPERTY = /^(?:behavior|-moz-binding|-ms-behavior|will-change)$/;

function declarations(body: string): string {
  const out: string[] = [];
  for (const d of body.split(';')) {
    const at = d.indexOf(':');
    if (at < 0) continue;
    const prop = d.slice(0, at).trim().toLowerCase();
    const value = d.slice(at + 1).replace(/\s+/g, ' ').trim();
    if (!PROPERTY.test(prop) || BAD_PROPERTY.test(prop) || !value || value.length > 500 || BAD_VALUE.test(value)) continue;
    if (prop === 'position' && !/^(?:static|relative|absolute)\b/i.test(value)) continue;
    // An unclosed quote would swallow what follows.
    if ((value.match(/"/g) ?? []).length % 2 || (value.match(/'/g) ?? []).length % 2) continue;
    out.push(`${prop}:${value}`);
  }
  return out.join(';');
}

function scope(selector: string): string | undefined {
  const s = selector.replace(/\s+/g, ' ').trim();
  if (!s || s.length > 300 || !SELECTOR.test(s)) return undefined;
  const inside = s.replace(/#workskin\b/g, '#text');
  const full = inside.startsWith('#text') ? inside : `#text ${inside}`;
  // "#workskin ~ div" would reach what comes after the text.
  return /^#text(?:[^\s>+~]*)\s*[+~]/.test(full) || full.indexOf('#text', 1) > 0 ? undefined : full;
}

/** The style as rules for the reader page; '' when nothing usable is left. */
export function creatorCss(raw: string): string {
  const css = raw.slice(0, MAX_CSS).replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').replace(/@[\w-]+[^{};]*;/g, ' '); // comments, @import and the like
  const out: string[] = [];
  let i = 0;
  while (i < css.length && out.length < MAX_RULES) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const head = css.slice(i, open);
    // Its closing bracket, past any nested block (@media, @keyframes).
    let depth = 1;
    let j = open + 1;
    for (; j < css.length && depth; j++) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0;
    i = j;
    const body = css.slice(open + 1, depth ? j : j - 1);
    if (depth || head.includes('@') || body.includes('{')) continue;
    const selectors = head.split(',').map(scope).filter(Boolean);
    const decls = declarations(body);
    if (selectors.length && decls) out.push(`${selectors.join(',')}{${decls}}`);
  }
  return out.join('\n');
}
