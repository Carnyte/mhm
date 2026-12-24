// A page in one of the app's browsers (the visible one, src/app/web.tsx; the hidden one,
// ClipHost.tsx) as the clip runner uses it: the injected scripts' answers made into probes and books.
// Each browser brings `ask` (inject a script, wait for its nonce'd answer).

import type { AutoClipPage, Captured, CaptureAsk, PageProbe, ReadOn } from '../features/autoClip';
import { parseClip } from '../import/clip';
import type { SavedLookup } from '../import/savedText';
import { CLIP_MESSAGE, clipScript } from './clipScript';
import { findNextScript, NEXT_MESSAGE, pressNextScript } from './nextScript';
import { READ_ON_MAX_MS, readOnScript } from './readOnScript';
import { isNativeHost } from './webHosts';

export type Ask = (type: string, script: (nonce: string) => string, ms?: number) => Promise<Record<string, unknown>>;

const CAPTURE_ERRORS: Record<string, string> = {
  'too-large': 'This page is too large to clip.',
  failed: 'FicShelf couldn’t read this page. Try again once it has finished loading.',
};
export const captureError = (code: unknown) => CAPTURE_ERRORS[String(code)] ?? CAPTURE_ERRORS.failed;

/** A Next-script message as the runner reads it (anything odd in it reads as "nothing"). */
export function toProbe(m: Record<string, unknown>): PageProbe {
  return {
    url: String(m.url ?? ''),
    title: typeof m.title === 'string' ? m.title : undefined,
    found: m.found === true,
    disabled: m.disabled === true,
    fp: typeof m.fp === 'string' ? m.fp : '',
    lock: Array.isArray(m.lock) ? m.lock.filter((x): x is string => typeof x === 'string').slice(0, 5) : [],
    bot: typeof m.bot === 'string' && m.bot ? m.bot : undefined,
    botWidget: m.botWidget === true,
    pressed: m.pressed === true,
    page: m.page === true,
    sure: m.sure === true,
  };
}

const fromOf = (m: Record<string, unknown>) => {
  const f = (m.from ?? {}) as { url?: unknown; title?: unknown };
  return { url: String(f.url ?? m.url ?? ''), title: typeof f.title === 'string' ? f.title : undefined };
};

/** Everything of AutoClipPage but `state` (each browser keeps that itself). */
export function clipPage(ask: Ask): Omit<Required<AutoClipPage>, 'state' | 'reload'> {
  const probe = async () => toProbe(await ask(NEXT_MESSAGE, findNextScript));
  return {
    probe,
    press: async (attempt = 0) => toProbe(await ask(NEXT_MESSAGE, (nonce) => pressNextScript(nonce, attempt))),
    readOn: async (below = false): Promise<ReadOn> => {
      const m = await ask(NEXT_MESSAGE, (nonce) => readOnScript(nonce, { below }), READ_ON_MAX_MS + 8000);
      // Whatever loaded, a lock notice or a bot check on the page now counts.
      return { ...(await probe()), grown: m.grown === true, same: m.same === true, from: fromOf(m) };
    },
    /** The page as shown (or only what's new on it), without the chapters `saved` finds on it, made into a book. The HTML is parsed, never logged or stored. */
    capture: async (part?: CaptureAsk, saved?: SavedLookup): Promise<Captured> => {
      const read = () => ask(CLIP_MESSAGE, (nonce) => clipScript(nonce, undefined, { fresh: !!part }));
      let m = await read();
      // Paragraphs still empty after scrolling to them: once more, the site may be slow.
      if (Number(m.blank) > 0) m = await read();
      if (typeof m.html !== 'string') throw new Error(captureError(m.error));
      const url = String(m.url);
      if (!/^https:\/\//i.test(url) || isNativeHost(url)) throw new Error('This page can’t be clipped here.');
      const title = typeof m.title === 'string' ? m.title : undefined;
      const book = await parseClip(m.html, url, { title, capped: m.capped === true, blank: Number(m.blank) || undefined, part, saved });
      return { book, url };
    },
  };
}
