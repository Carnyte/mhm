// Stands in for src/net/clipPage.ts in the test copy of the app: the same, and after every capture the page's
// visible text is written down by a script of its own (../pageText.ts), to compare the clips with.

import * as real from '../../../src/net/clipPage';
import { NEXT_MESSAGE, reportNextScript } from '../../../src/net/nextScript';
import { errorMessage } from '../../../src/utils/format';
import { pageTextScript, toPageText } from '../pageText';
import { gate, note, writePage } from './log';

export { captureError, toProbe, type Ask } from '../../../src/net/clipPage';

let reported = false;

export function clipPage(ask: real.Ask): ReturnType<typeof real.clipPage> {
  const page = real.clipPage(ask);
  const look = async (scrolled = false) => {
    try {
      const text = toPageText(await ask(NEXT_MESSAGE, (nonce) => pageTextScript(nonce, scrolled), 45_000));
      if (text) writePage({ ...text, scrolled });
    } catch (e) {
      note('page text not read', { error: errorMessage(e) });
    }
  };
  const atNext = async () => gate.check?.(() => look(true));
  return {
    probe: page.probe,
    capture: async (part, saved) => {
      try {
        const got = await page.capture(part, saved);
        note('capture', { url: got.url, words: got.book.words, titles: got.book.chapters.map((c) => c.title), warnings: got.book.warnings.length, already: got.book.already?.all ? 'all' : !!got.book.already });
        return got;
      } catch (e) {
        note('capture failed', { error: errorMessage(e) });
        throw e;
      } finally {
        await look();
        if (!reported) {
          reported = true;
          const m = await ask(NEXT_MESSAGE, reportNextScript).catch((): Record<string, unknown> => ({}));
          note('controls', { next: m.label, disabled: m.disabled, candidates: m.report, lock: m.lock, bot: m.bot, botWidget: m.botWidget });
        }
      }
    },
    press: async (attempt) => {
      await atNext();
      const p = await page.press(attempt);
      note('press', { attempt, url: p.url, pressed: p.pressed, disabled: p.disabled, lock: p.lock, bot: p.bot });
      return p;
    },
    readOn: async (below) => {
      if (!below) await atNext();
      const r = await page.readOn(below);
      note('read on', { below: !!below, grown: r.grown, same: r.same, url: r.url });
      return r;
    },
  };
}
