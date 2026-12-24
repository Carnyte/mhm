// The verdict on one real clipping run: npx tsx scripts/real-clip/report.ts <dir with result.json, page-N.json, events.json>
// Prints chapter names, counts and box names; the story's text only with --show (on the user's own screen).
// --outline adds the page's boxes with how much text each holds, for making a made-up page like it.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chapterPrint, checkChapters } from '../../src/features/clipCheck';
import { compareRun, verdict, type Saved } from './compare';
import { outline, type PageText } from './pageText';

const [dir, ...flags] = process.argv.slice(2);
const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const result = json('result.json') as { state: string; error?: string; url: string; story?: string; asked: number; steps: { step: string; asked: number; message?: string; how?: string }[]; chapters: Saved[] };
const pages = readdirSync(dir)
  .filter((f) => /^page-\d+\.json$/.test(f))
  .sort((a, b) => parseInt(a.slice(5), 10) - parseInt(b.slice(5), 10))
  .map((f) => json(f) as PageText);

console.log(`${result.url}\n“${result.story ?? '(no story)'}” · ${pages.length} looks at the page${result.state === 'done' ? '' : ' · CUT OFF'}`);
for (const s of result.steps) console.log(`  ${s.step}: ${s.message ?? `${s.asked} chapters`}${s.how ? ` · ${s.how}` : ''}`);
if (result.error) console.log(`  error: ${result.error}`);
const r = compareRun(result.chapters, pages, result.asked);
console.log(verdict(r, flags.includes('--show')));
// What the app itself would tell the user: on a run without a fault, anything here is a false alarm to look into.
const odd = checkChapters(result.chapters.map((c) => chapterPrint(c.title, c.html)));
console.log(`The app’s own check: ${odd.length ? odd.map((d) => `\n  ${d.chapter}. ${d.text}`).join('') : 'nothing odd'}`);
const events = json('events.json') as Record<string, unknown>[];
console.log('Controls: ' + JSON.stringify({ ...events.find((e) => e.what === 'controls'), at: undefined, what: undefined }));
if (!r.ok) for (const e of events) if (e.what !== 'controls') console.log(`  ${new Date(Number(e.at)).toISOString().slice(11, 19)} ${JSON.stringify({ ...e, at: undefined })}`);
// The fullest look: the first one is often taken before the chapter has loaded.
const chars = (p: PageText) => p.blocks.reduce((n, b) => n + b[1].length, 0);
if (flags.includes('--outline') && pages.length) console.log(outline(pages.reduce((a, b) => (chars(b) > chars(a) ? b : a))));
process.exitCode = r.ok && result.state === 'done' ? 0 : 1;
