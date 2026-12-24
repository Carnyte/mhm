// Background clipping while FicShelf isn't on screen (src/features/clipAway.ts), with a stand-in for the native part: what is
// asked of iOS and when, that jobs pause only when nothing keeps the app running, and what the user is told.

import { ClipAway, awayStore, awaySummary, type AwayDeps } from '../src/features/clipAway';
import type { ClipJob, ClipJobState } from '../src/features/clipJobs';
import type { Held, KeepGoing } from '../src/native/keepGoing';

jest.mock('expo', () => ({ requireOptionalNativeModule: () => null }));

const job = (state: ClipJobState, saved = 1, id = 'a', message?: string): ClipJob => ({ id, startUrl: 'https://r.example/1', site: 'r.example', title: 'Tale', state, saved, message, createdAt: 0, updatedAt: 0 });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function setup(o: { how?: Held; refused?: string; allowed?: boolean; listening?: boolean; native?: boolean } = {}) {
  const calls: string[] = [];
  let onEnded: (e: { why: string }) => void = () => {};
  const keep: KeepGoing = {
    begin: async (title) => (calls.push(`begin ${title}`), o.refused ?? ''),
    progress: async (n) => void calls.push(`progress ${n}`),
    end: async (done) => void calls.push(`end ${done}`),
    hold: async (host, quiet) => (calls.push(`hold ${host} ${quiet}`), o.how ?? 'continued'),
    release: async () => void calls.push('release'),
    addListener: (_e, fn) => ((onEnded = fn), { remove: () => void calls.push('removed') }),
  };
  const active: boolean[] = [];
  const told: string[] = [];
  const deps: AwayDeps = { keep: o.native === false ? undefined : keep, allowed: () => o.allowed ?? true, listening: () => o.listening ?? false, setActive: (a) => active.push(a), notify: (t, b) => told.push(`${t} | ${b}`), graceMs: 5 };
  return { away: new ClipAway(deps), calls, active, told, end: (why: string) => onEnded({ why }) };
}

beforeEach(() => awayStore.set(null));

it('asks iOS while in front, goes on off screen, and hands it back at the end', async () => {
  const x = setup();
  x.away.changed([job('running', 0)]);
  await tick();
  expect(x.calls).toEqual(['begin Clipping “Tale”']);
  await x.away.appState('inactive');
  expect(x.active).toEqual([]);
  await x.away.appState('background');
  expect(x.calls).toContain('hold r.example true');
  expect(x.active).toEqual([]);
  x.away.changed([job('running', 3)]);
  expect(x.calls).toContain('progress 1');
  // The next job in the queue starts at once: still the same task.
  x.away.changed([job('done', 4, 'a', 'Saved 4 chapters.'), job('queued', 0, 'b')]);
  x.away.changed([job('done', 4), job('running', 0, 'b')]);
  await tick(15);
  expect(x.calls.some((c) => c.startsWith('end'))).toBe(false);
  expect(x.told).toEqual(['Finished clipping “Tale” | Saved 4 chapters.']);
  x.away.changed([job('done', 4), job('done', 2, 'b', 'Saved 2 chapters.')]);
  await tick(15);
  expect(x.calls).toContain('end true');
  await x.away.appState('active');
  expect(x.calls).toContain('release');
  expect(x.active[x.active.length - 1]).toBe(true);
  expect(awaySummary(awayStore.get())).toMatch(/^Last time you left FicShelf, iOS let it go on: \d chapters meanwhile\.$/);
});

it('pauses when iOS ends it, says so once, and asks again back in front', async () => {
  const x = setup();
  x.away.changed([job('running', 2)]);
  await x.away.appState('background');
  x.end('ended');
  x.end('time');
  expect(x.active).toEqual([false, false]);
  expect(x.told).toHaveLength(1);
  expect(x.told[0]).toContain('Clipping “Tale” is paused');
  await x.away.appState('active');
  await tick();
  expect(x.calls.filter((c) => c.startsWith('begin'))).toHaveLength(2);
  expect(awaySummary(awayStore.get())).toContain('until iOS ended it');
});

it('tells the user when a job needs them', async () => {
  const x = setup();
  x.away.changed([job('running')]);
  await x.away.appState('background');
  x.away.changed([job('needs-user', 1, 'a', 'This chapter looks locked.')]);
  expect(x.told).toEqual(['“Tale” needs you to go on | This chapter looks locked.']);
  // Not when they're looking at the app.
  const y = setup();
  y.away.changed([job('running')]);
  y.away.changed([job('needs-user')]);
  expect(y.told).toEqual([]);
});

it('takes the silent sound when iOS refuses, and leaves the audiobook’s alone', async () => {
  const x = setup({ refused: 'BGTaskSchedulerErrorDomain 1', how: 'quiet' });
  x.away.changed([job('running')]);
  await tick();
  await x.away.appState('background');
  expect(x.active).toEqual([]);
  expect(awayStore.get()).toMatchObject({ how: 'quiet', refused: 'BGTaskSchedulerErrorDomain 1' });
  const y = setup({ how: 'short', listening: true });
  y.away.changed([job('running')]);
  await y.away.appState('background');
  expect(y.calls).toContain('hold r.example false');
  expect(awayStore.get()).toMatchObject({ how: 'listening' });
});

it.each([
  ['nothing keeps it going', { how: '' as Held }],
  ['the user turned it off', { allowed: false }],
  ['an older build without the native part', { native: false }],
])('pauses as before: %s', async (_name, o) => {
  const x = setup(o);
  x.away.changed([job('running')]);
  await x.away.appState('background');
  expect(x.active).toEqual([false]);
  await x.away.appState('active');
  expect(x.active).toEqual([false, true]);
  x.away.dispose();
});
