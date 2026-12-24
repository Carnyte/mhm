// One chapter spread over several web pages ("Page 2 of 3", ?page=2, 456_2.html): telling the chapter's next page
// from the next chapter, so its text is put together and nothing between two chapters is passed over. Pure TypeScript.
//
// Careful the other way round too: on some sites ?page=2 IS chapter 2, and writers split chapters into "(1/2)" and
// "(2/2)" themselves. A page counts as the same chapter's only when the chapter's number (or whole name) is the same and the
// title or the address says it's a further page.

/** "(Page 2 of 3)", "- Page 2", "第2页", "(第2/3页)" at a title's end. A bare "(2/3)" is the writer's. */
const COUNT = /[\s|·–—-]*[([（【]?\s*(?:(?:page|pg\.?|seite|página|страница)\s*(\d{1,3})(?:\s*(?:of|\/|von|de|из)\s*\d{1,3})?|第\s*(\d{1,3})\s*(?:\/\s*\d{1,3}\s*)?[页頁])\s*[)\]）】]?\s*$/iu;

/** A title without its page count, and which page it says it is. */
export function withoutPageCount(title: string): { title: string; page?: number } {
  // "Chapter 1 (continued)": a further page, whichever.
  const on = title.match(/^(.*\S)\s*[([]\s*(?:continued|cont\.?|cont['’]d|fortsetzung|suite)\s*[)\]]\s*$/i);
  if (on) return { title: on[1], page: 2 };
  const m = title.match(COUNT);
  const rest = m ? title.slice(0, m.index).trim() : '';
  // "The Front Page 3" is a name: the count stands in brackets, after a dash, or says of how many.
  const sure = !!m && (/^\s*[|·–—\-([（【]/.test(m[0]) || /\bof\b|\/|第/i.test(m[0]));
  return m && rest && sure ? { title: rest, page: Number(m[1] ?? m[2]) } : { title };
}

const PAGE_PARAM = /^(?:page|p|pg|paged|page_?no|page_?num)$/i;

/** An address without its page number ("?page=2", "/page/2"), and the number. */
function pageOf(url: string): { base: string; page?: number } | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  let page: number | undefined;
  for (const [k, v] of [...u.searchParams]) {
    if (!PAGE_PARAM.test(k) || !/^\d{1,3}$/.test(v)) continue;
    page = Number(v);
    u.searchParams.delete(k);
  }
  const path = u.pathname.replace(/\/page[-/]?(\d{1,3})\/?$/i, (_, n: string) => {
    page = Number(n);
    return '';
  });
  return { base: `${u.host}${path.replace(/\/$/, '')}?${u.searchParams.toString()}`, page };
}

/** Which page of the chapter that starts at `first` this address is (2 on); undefined when it isn't one. */
export function pageNumber(url: string, first: string): number | undefined {
  const [a, b] = [pageOf(url), pageOf(first)];
  if (!a || !b) return undefined;
  if (a.base === b.base) return a.page != null && a.page > (b.page ?? 1) ? a.page : undefined;
  // 456.html → 456_2.html, /chapter-5 → /chapter-5/2 or /chapter-5-2.
  const [path, query] = a.base.split('?');
  const [firstPath, firstQuery] = b.base.split('?');
  const [, stem, ext] = firstPath.match(/^(.*?)(\.[a-z]{2,5})?$/i)!;
  if (query !== firstQuery || !path.startsWith(stem) || !path.endsWith(ext ?? '')) return undefined;
  const n = path.slice(stem.length, path.length - (ext ?? '').length).match(/^[_/-](\d{1,2})$/)?.[1];
  return n && Number(n) > 1 ? Number(n) : undefined;
}

const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether a page goes on with the chapter saved last. `counted`: the page its own title says it is. */
export function goesOnWith(
  page: { title: string; url: string; counted?: number },
  last: { title: string; url?: string },
  numberOf: (title: string) => number | undefined,
): boolean {
  const [n, was] = [numberOf(page.title), numberOf(last.title)];
  if (was != null ? n !== was : squash(page.title) !== squash(last.title)) return false;
  if (page.counted != null && page.counted > 1) return true;
  // Without a number to go by, only the title's own count says so.
  return was != null && !!last.url && pageNumber(page.url, last.url) != null;
}
