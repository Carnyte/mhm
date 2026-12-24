// The real clipping test's hand inside the test copy of the app (run.mjs puts it at the root, next to ClipHost):
// clips the asked story the way a user would, in three steps, and writes down what was saved.
//  1. "Clip a whole story" from the link, stopped after `fresh` chapters;
//  2. "Clip new chapters in the background" on that story, stopped after `later` more;
//  3. the same with FicShelf off screen (run.mjs opens another app when asked to), `away` more;
//  4. "Clip the next chapters" in the visible browser, `visible` more.
// A lock, a login or a human check ends it: it says so and goes no further.

import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { awayStore } from '../../../src/features/clipAway';
import { clipEngine, clipJobsStore } from '../../../src/features/clipJobs';
import { chapterStore } from '../../../src/db/kv';
import type { StoryKey } from '../../../src/sources/keys';
import { libraryStore } from '../../../src/state/library';
import { updateSource } from '../../../src/state/settings';
import { errorMessage } from '../../../src/utils/format';
import { gate, note, readConfig, writeJson } from './log';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A chapter at the app's normal pace, its loading and the looks at it, generously. */
const PER_CHAPTER_MS = 75_000;

/** One background job, ended after `count` chapters; its story. `undefined` message: got them all. */
async function job(url: string, count: number, key?: StoryKey): Promise<{ key?: StoryKey; message?: string }> {
  const { id } = clipEngine.start(url, key);
  const now = () => clipJobsStore.get().find((j) => j.id === id);
  const until = Date.now() + count * PER_CHAPTER_MS + 60_000;
  let looked = false;
  gate.check = async (scrolled) => {
    if ((now()?.saved ?? count) < count) return;
    // The last chapter once more, scrolled through to its end; then the job is stopped with nothing more pressed.
    await scrolled();
    looked = true;
    await new Promise(() => {});
  };
  for (;;) {
    await sleep(200);
    const j = now();
    if (!j) return { key, message: 'The job is gone.' };
    if (j.state === 'needs-user' || j.state === 'done' || j.state === 'stopped') {
      clipEngine.cancel(id);
      gate.check = undefined;
      return { key: j.key, message: j.message ?? j.state };
    }
    if (looked || Date.now() > until) {
      clipEngine.cancel(id);
      await sleep(1000);
      gate.check = undefined;
      return { key: j.key, message: looked ? undefined : `Only ${j.saved} of ${count} chapters in time.` };
    }
  }
}

/** A background job with the app off screen: run.mjs opens another app on 'leave' and this one again on 'back'. */
async function offScreen(url: string, count: number, key: StoryKey) {
  const sub = AppState.addEventListener('change', (state) => note('app', { state }));
  const done = job(url, count, key);
  await sleep(2500);
  writeJson('away.json', { ask: 'leave' });
  const r = await done;
  note('off screen', { state: AppState.currentState, away: awayStore.get(), message: r.message });
  const { how, refused, ended, chapters } = awayStore.get() ?? {};
  writeJson('away.json', { ask: 'back', how, refused, ended, chapters });
  for (let i = 0; i < 100 && AppState.currentState !== 'active'; i++) await sleep(200);
  sub.remove();
  return { ...r, how: `${how || 'nothing'} kept it going${refused ? ` (iOS’s task: ${refused})` : ''}, ${chapters ?? 0} chapters off screen${ended ? `, ended by iOS (${ended})` : ''}` };
}

async function visible(key: StoryKey, count: number): Promise<string | undefined> {
  const story = () => libraryStore.get().stories[key];
  const want = (story()?.chapters ?? 0) + count;
  router.push({ pathname: '/web', params: { url: story()?.local?.clip?.lastUrl ?? '', clipFor: key, auto: String(count) } });
  const until = Date.now() + count * PER_CHAPTER_MS + 60_000;
  while (Date.now() < until) {
    await sleep(500);
    if ((story()?.chapters ?? 0) >= want) return void (await sleep(3000));
  }
  return `Only ${(story()?.chapters ?? 0) - want + count} of ${count} chapters in time.`;
}

export async function test() {
  const c = await readConfig();
  if (!c) return;
  const url = String(c.url);
  const [fresh, later, away, seen] = [c.fresh, c.later, c.away, c.visible].map((n) => Number(n) || 0);
  const steps: { step: string; asked: number; message?: string; how?: string }[] = [];
  let key: StoryKey | undefined;
  const write = async (state: string, error?: string) => {
    const s = key ? libraryStore.get().stories[key] : undefined;
    const chapters: { title: string; html: string; url: string }[] = [];
    for (let i = 1; key && s && i <= s.chapters; i++) {
      chapters.push({ title: s.chapterTitles?.[i - 1] ?? `Chapter ${i}`, html: (await chapterStore.get(key, i)) ?? '', url: s.local?.clip?.urls[i - 1] ?? '' });
    }
    writeJson('result.json', { state, error, url, story: s?.title, asked: fresh + later + away + seen, steps, chapters });
  };
  try {
    // The user agreed to the notice on their own phone; this copy starts with nothing.
    updateSource('local', { clipNoticeSeen: true });
    note('start', { url });
    await write('running');
    let r = await job(url, fresh);
    key = r.key;
    steps.push({ step: 'fresh', asked: fresh, message: r.message });
    await write('running');
    if (key && !r.message && later) {
      r = await job(url, later, key);
      steps.push({ step: 'later', asked: later, message: r.message });
      await write('running');
    }
    if (key && !r.message && away) {
      const o = await offScreen(url, away, key);
      r = o;
      steps.push({ step: 'away', asked: away, message: o.message, how: o.how });
      await write('running');
    }
    if (key && !r.message && seen) steps.push({ step: 'visible', asked: seen, message: await visible(key, seen) });
    await write('done');
  } catch (e) {
    await write('done', errorMessage(e));
  }
}

let started = false;
export function RealClip() {
  useEffect(() => {
    if (started) return;
    started = true;
    // The app's own start (library, fonts, the hidden browser) first.
    const t = setTimeout(() => void test(), 3000);
    return () => clearTimeout(t);
  }, []);
  return null;
}
