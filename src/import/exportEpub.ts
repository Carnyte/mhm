// A story as an EPUB 3 file: a title page (creators, summary, where it came from), a table of
// contents and one page per chapter, with its pictures and cover. Pure TypeScript: the chapters come
// in as the app keeps them (sanitized HTML with `ficshelf-img:<n>` pictures and notes as asides) and
// the file comes out as bytes (src/features/exportStory.ts reads the one and shares the other).
//
// Books are checked by strict readers, so chapter HTML is rewritten to what EPUB 3's XHTML knows:
// old tags become their modern ones, presentational attributes become styles, ids are unique and
// links lead somewhere. Nothing is dropped silently: a web picture the device doesn't have stays as a
// link with its description.

import { render } from 'dom-serializer';
import { Element, isTag, isText, Text, type AnyNode, type ParentNode } from 'domhandler';
import { parseMarkup } from './dom';
import { ZipWriter } from './zipWrite';

export interface EpubPicture {
  bytes: Uint8Array;
  mime: string;
}

export interface EpubChapter {
  title: string;
  /** Sanitized HTML, as the app keeps it. */
  html: string;
}

export interface EpubStory {
  /** Stable for the story (its key): the same story exported again is the same book to a reader app. */
  id: string;
  title: string;
  authors: string[];
  summary?: string;
  /** A language code ("en"); 'und' when unknown. */
  language?: string;
  /** The story's page on its site. */
  sourceUrl?: string;
  siteName?: string;
  /** Lines for the title page ("Fandom: …"). */
  facts?: string[];
  tags?: string[];
  /** Milliseconds since the epoch. */
  modified: number;
  cover?: EpubPicture;
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' };

/** What XML can't hold: control characters and halves of surrogate pairs. */
const clean = (s: string) => s.replace(/[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]|[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, (m) => (m.length === 2 ? m : ''));
const esc = (s: string) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const RENAME: Record<string, string> = { center: 'div', font: 'span', big: 'span', tt: 'code', strike: 's', acronym: 'abbr' };
const STYLE_OF: Record<string, string> = { center: 'text-align: center', big: 'font-size: larger' };
/** Inline elements, and what they look like as a <div> (a <b> around whole paragraphs isn't allowed in XHTML). */
const INLINE: Record<string, string> = {
  span: '',
  b: 'font-weight: bold',
  strong: 'font-weight: bold',
  i: 'font-style: italic',
  em: 'font-style: italic',
  cite: 'font-style: italic',
  dfn: 'font-style: italic',
  var: 'font-style: italic',
  u: 'text-decoration: underline',
  ins: '',
  s: 'text-decoration: line-through',
  del: 'text-decoration: line-through',
  small: 'font-size: smaller',
  code: 'font-family: monospace',
  kbd: 'font-family: monospace',
  samp: 'font-family: monospace',
  sub: '',
  sup: '',
  mark: 'background: #ff9',
  q: '',
  abbr: '',
  bdi: '',
  bdo: '',
  time: '',
  a: '',
};
const TEXT_LEVEL = new Set([...Object.keys(INLINE), 'br', 'wbr', 'img', 'ruby', 'rt', 'rp']);

/** Attributes each element may keep (besides id, class, style, title, lang, dir). */
const KEEP: Record<string, string[]> = {
  a: ['href'],
  img: ['src', 'alt'],
  ol: ['start', 'type', 'reversed'],
  li: ['value'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  col: ['span'],
  colgroup: ['span'],
  time: ['datetime'],
  details: ['open'],
};
const GLOBAL = ['id', 'class', 'style', 'title', 'lang', 'dir'];
const ALIGN = /^(?:left|right|center|justify)$/i;
const COLOUR = /^(?:#[0-9a-f]{3}(?:[0-9a-f]{3})?|[a-z]{3,20})$/i;

export interface ChapterPage {
  /** The XHTML inside the page's body. */
  body: string;
  /** Numbers of the pictures it shows. */
  pictures: number[];
}

/** A chapter's HTML as EPUB XHTML. `hasPicture`: whether picture n is in the book. */
export function chapterBody(html: string, hasPicture: (n: number) => string | undefined): ChapterPage {
  const doc = parseMarkup(html);
  const pictures = new Set<number>();
  const ids = new Set<string>();
  const links: Element[] = [];
  const seen: Element[] = [];
  // Pages can be nested deep: no recursion.
  const stack: ParentNode[] = [doc];
  while (stack.length) {
    const parent = stack.pop()!;
    const kept: AnyNode[] = [];
    for (const n of parent.children) {
      if (isText(n)) {
        n.data = clean(n.data);
        kept.push(n);
        continue;
      }
      if (!isTag(n)) continue;
      const el = n;
      const styles = [el.attribs.style?.trim().replace(/;+$/, ''), STYLE_OF[el.name]].filter(Boolean) as string[];
      if (ALIGN.test(el.attribs.align ?? '') && el.name !== 'img') styles.push(`text-align: ${el.attribs.align.toLowerCase()}`);
      if (el.name === 'font' && COLOUR.test(el.attribs.color ?? '')) styles.push(`color: ${el.attribs.color}`);
      const id = el.attribs.id ?? (el.name === 'a' ? el.attribs.name : undefined);
      const out: Record<string, string> = {};
      for (const k of [...GLOBAL, ...(KEEP[el.name] ?? [])]) if (el.attribs[k] != null) out[k] = clean(el.attribs[k]);
      delete out.id;
      delete out.style;
      if (out.dir && !/^(?:ltr|rtl|auto)$/i.test(out.dir)) delete out.dir;
      if (out.lang && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(out.lang)) delete out.lang;
      if (id && /^[A-Za-z_][\w.-]*$/.test(id) && !ids.has(id)) {
        ids.add(id);
        out.id = id;
      }
      if (styles.length) out.style = styles.join('; ');
      for (const k of ['colspan', 'rowspan', 'span', 'start', 'value']) if (out[k] && !/^-?\d{1,4}$/.test(out[k])) delete out[k];
      if (el.name === 'li' && (parent as Element).name !== 'ol') delete out.value;
      if (el.name === 'time' && !/^\d{4}-\d\d-\d\d(?:T[\d:.+Z-]*)?$/.test(out.datetime ?? '')) delete out.datetime;
      if (el.name === 'img') {
        const n = Number(out.src?.match(/^ficshelf-img:(\d{1,6})$/)?.[1] ?? NaN);
        const file = Number.isNaN(n) ? undefined : hasPicture(n);
        const alt = out.alt?.trim();
        if (file) {
          pictures.add(n);
          el.attribs = { ...out, src: file, alt: alt ?? '' };
          kept.push(el);
        } else if (/^https?:\/\//i.test(out.src ?? '')) {
          kept.push(new Element('a', { href: encodeUrl(out.src) }, [new Text(`[Picture${alt ? `: ${alt}` : ''}]`)]));
        } else if (alt) kept.push(new Text(`[Picture: ${alt}]`));
        continue;
      }
      if (el.name === 'a') links.push(el);
      el.attribs = out;
      el.name = RENAME[el.name] ?? el.name;
      kept.push(el);
      seen.push(el);
      stack.push(el);
    }
    kept.forEach((n, i) => {
      n.parent = parent;
      n.prev = (kept[i - 1] ?? null) as typeof n.prev;
      n.next = (kept[i + 1] ?? null) as typeof n.next;
    });
    parent.children = kept as typeof parent.children;
  }
  // Children after their parents in `seen`: backwards, each knows whether it holds a block by now.
  const block = new Set<AnyNode>();
  for (let i = seen.length - 1; i >= 0; i--) {
    const el = seen[i];
    const holds = el.children.some((c) => block.has(c));
    if (!TEXT_LEVEL.has(el.name) || holds) block.add(el);
    if (!holds || INLINE[el.name] === undefined || el.name === 'a') continue;
    if (INLINE[el.name]) el.attribs.style = [INLINE[el.name], el.attribs.style].filter(Boolean).join('; ');
    delete el.attribs.datetime;
    el.name = 'div';
  }
  for (const a of links) {
    const href = a.attribs.href?.trim();
    if (href == null) continue;
    if (href.startsWith('#')) {
      if (!ids.has(href.slice(1))) delete a.attribs.href;
    } else if (/^(?:https?:\/\/|mailto:)/i.test(href)) a.attribs.href = encodeUrl(href);
    else delete a.attribs.href;
  }
  // Escaped here: the serializer would write every curly quote as a number in XML mode.
  const markup = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const all: AnyNode[] = doc.children.slice();
  while (all.length) {
    const n = all.pop()!;
    if (isText(n)) n.data = markup(n.data);
    else if (isTag(n)) {
      for (const k of Object.keys(n.attribs)) n.attribs[k] = markup(n.attribs[k]);
      for (const c of n.children) all.push(c);
    }
  }
  return { body: render(doc.children, { xmlMode: true, encodeEntities: false }), pictures: [...pictures] };
}

/** Spaces and the like in a web address, which XHTML checkers refuse. */
function encodeUrl(url: string): string {
  return url.trim().replace(/[\s"<>\\^`{|}]/g, (c) => encodeURIComponent(c));
}

const CSS = `body{line-height:1.5;margin:0 5%;}
h1,h2{line-height:1.25;font-weight:600;}
.title{text-align:center;margin-top:15%;}
.title .by,.title .facts{text-align:center;}
.summary{margin:2em 0;}
.notes{margin:1.5em 0;padding:.6em 1em;border-left:3px solid #999;font-size:.92em;}
img{max-width:100%;}
.cover{text-align:center;margin:0;}
.cover img{max-height:100%;}
`;

const page = (title: string, body: string, lang: string, attrs = '') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}"><head><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body${attrs}>${body}</body></html>`;

/** A UUID made from the story's key (four FNV-1a hashes): stable, and no randomness needed. */
function uuidOf(id: string): string {
  let hex = '';
  for (let k = 0; k < 4; k++) {
    let h = 0x811c9dc5 ^ k;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
    hex += ((h ^ (h >>> 15)) >>> 0).toString(16).padStart(8, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Whether a chapter's own text opens with a heading (then the page prints none over it). */
const opensWithHeading = (html: string) => /^\s*(?:<(?:div|section|article|header|span|a|center)\b[^>]*>\s*)*<h[1-4]\b/i.test(html);

export interface WriteOptions {
  /** The pictures of the chapters, by number (asked for once each, when the chapter is written). */
  picture?: (n: number, chapter: number) => Promise<EpubPicture | undefined>;
  /** Called with how many chapters are written; the screen can draw meanwhile. */
  onChapter?: (done: number) => Promise<void> | void;
}

/**
 * The book. `chapter(i)` hands over the chapters one at a time, so a long story is never in memory
 * whole. Picture numbers are the chapter's own (a site story's chapters each count from 0).
 */
export async function writeEpub(story: EpubStory, count: number, chapter: (i: number) => Promise<EpubChapter>, o: WriteOptions = {}): Promise<Uint8Array> {
  const s = { ...story, title: clean(story.title).trim() || 'Untitled' };
  const zip = new ZipWriter();
  const lang = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(s.language ?? '') ? s.language! : 'und';
  const manifest: string[] = [];
  const spine: string[] = [];
  const contents: string[] = [];
  const add = (id: string, href: string, type: string, props = '') => manifest.push(`<item id="${id}" href="${href}" media-type="${type}"${props ? ` properties="${props}"` : ''}/>`);

  // The type comes first and uncompressed: that's how a file is known to be an EPUB.
  zip.add('mimetype', 'application/epub+zip', true);
  zip.add(
    'META-INF/container.xml',
    '<?xml version="1.0" encoding="utf-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  zip.add('OEBPS/style.css', CSS);
  add('css', 'style.css', 'text/css');
  if (s.cover && EXT[s.cover.mime]) {
    const file = `cover.${EXT[s.cover.mime]}`;
    zip.add(`OEBPS/${file}`, s.cover.bytes, true);
    add('cover-image', file, s.cover.mime, 'cover-image');
    zip.add('OEBPS/cover.xhtml', page('Cover', `<div class="cover"><img src="${file}" alt="Cover"/></div>`, lang, ' epub:type="cover"'));
    add('cover', 'cover.xhtml', 'application/xhtml+xml');
    spine.push('<itemref idref="cover"/>');
  }

  const source = s.sourceUrl && /^https?:\/\//i.test(s.sourceUrl) ? encodeUrl(s.sourceUrl) : undefined;
  zip.add(
    'OEBPS/title.xhtml',
    page(
      s.title,
      `<div class="title"><h1>${esc(s.title)}</h1>${s.authors.length ? `<p class="by">by ${esc(s.authors.join(', '))}</p>` : ''}</div>` +
        (s.summary?.trim() ? `<div class="summary">${s.summary.trim().split(/\n\s*\n/).map((p) => `<p>${esc(p).replace(/\n/g, '<br/>')}</p>`).join('')}</div>` : '') +
        (s.facts?.length ? `<p class="facts">${s.facts.map(esc).join('<br/>')}</p>` : '') +
        (source ? `<p class="facts">Original source: <a href="${esc(source)}">${esc(s.siteName ?? source)}</a></p>` : ''),
      lang,
      ' epub:type="titlepage"',
    ),
  );
  add('title', 'title.xhtml', 'application/xhtml+xml');
  spine.push('<itemref idref="title"/>');

  let pictures = 0;
  for (let i = 0; i < count; i++) {
    const c = await chapter(i);
    const files = new Map<number, string>();
    // Which pictures there are is only known by asking: ask before the text is written.
    for (const m of c.html.matchAll(/ficshelf-img:(\d{1,6})/g)) {
      const n = Number(m[1]);
      if (files.has(n)) continue;
      const pic = await o.picture?.(n, i);
      if (!pic || !EXT[pic.mime]) continue;
      const file = `img/${++pictures}.${EXT[pic.mime]}`;
      zip.add(`OEBPS/${file}`, pic.bytes, true);
      add(`img${pictures}`, file, pic.mime);
      files.set(n, file);
    }
    const title = clean(c.title).trim() || `Chapter ${i + 1}`;
    const { body } = chapterBody(c.html, (n) => files.get(n));
    const file = `ch${i + 1}.xhtml`;
    const heading = count > 1 && !opensWithHeading(c.html) ? `<h2>${esc(title)}</h2>` : '';
    zip.add(`OEBPS/${file}`, page(title, `<section epub:type="chapter">${heading}${body.replace(/<aside class="fs-notes"/g, '<aside class="notes"')}</section>`, lang));
    add(`ch${i + 1}`, file, 'application/xhtml+xml');
    spine.push(`<itemref idref="ch${i + 1}"/>`);
    contents.push(`<li><a href="${file}">${esc(title)}</a></li>`);
    await o.onChapter?.(i + 1);
  }

  zip.add('OEBPS/nav.xhtml', page('Contents', `<nav epub:type="toc" id="toc"><h2>Contents</h2><ol>${contents.join('')}</ol></nav>`, lang));
  add('nav', 'nav.xhtml', 'application/xhtml+xml', 'nav');
  const modified = new Date(s.modified).toISOString().replace(/\.\d+Z$/, 'Z');
  zip.add(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${lang}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">` +
      `<dc:identifier id="uid">urn:uuid:${uuidOf(s.id)}</dc:identifier><dc:title>${esc(s.title)}</dc:title>` +
      s.authors.filter((a) => a.trim()).map((a) => `<dc:creator>${esc(a)}</dc:creator>`).join('') +
      `<dc:language>${lang}</dc:language>` +
      (s.summary?.trim() ? `<dc:description>${esc(s.summary.trim())}</dc:description>` : '') +
      (s.tags ?? []).filter((t) => t.trim()).map((t) => `<dc:subject>${esc(t)}</dc:subject>`).join('') +
      (source ? `<dc:source>${esc(source)}</dc:source>` : '') +
      `<meta property="dcterms:modified">${modified}</meta><meta name="generator" content="FicShelf"/></metadata>` +
      `<manifest>${manifest.join('')}</manifest><spine>${spine.join('')}</spine></package>`,
  );
  return zip.finish();
}
