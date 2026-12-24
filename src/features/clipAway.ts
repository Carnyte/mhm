// Background clipping while FicShelf isn't on screen (the user, 2026-12-24: "make it have the power to work while in the
// background (app not focused)"). iOS puts an app to sleep seconds after it's left; this asks for more, in this order
// (modules/keep-going): a task iOS continues and shows with its progress, a silent sound that mixes with other audio, the usual
// half minute. When all of that ends the job pauses, with everything saved, and goes on when the app is opened.
//
// Nothing else changes off screen: the same pace, stop rules and one page at a time. A lock, a login or a human check waits for
// the user, who gets a notification. Pure TypeScript: the native part, the engine and notifications come in from outside.

import type { Held, KeepGoing } from '../native/keepGoing';
import { createStore } from '../state/store';
import type { AutoClipStatus } from './autoClip';
import type { ClipJob } from './clipJobs';

export interface AwayDeps {
  keep?: KeepGoing;
  /** Settings → Clipping → Keep clipping when you leave FicShelf. */
  allowed(): boolean;
  /** The audiobook plays: the app stays awake for it, and its sound isn't to be touched. */
  listening(): boolean;
  setActive(active: boolean): void;
  notify(title: string, body: string): void;
  /** Waits before the task is handed back: the next job in the queue may start at once. */
  graceMs?: number;
}

/** How the last time away went, for the Clipping screen. */
export const awayStore = createStore<{ how?: Held | 'listening'; refused?: string; ended?: string; from: number; chapters: number } | null>(null);

const line = (job: ClipJob, status?: AutoClipStatus) => `${job.saved === 1 ? '1 chapter' : `${job.saved} chapters`} saved${status?.state === 'running' && status.phase === 'waiting' ? ' · waiting a moment' : ''}`;
const nameOf = (job: ClipJob) => (job.title ? `“${job.title}”` : job.site);

export class ClipAway {
  private away = false;
  private working?: ClipJob;
  private begun = false;
  private refused = '';
  private steps = 0;
  private savedAtLeave = 0;
  private told = '';
  private grace?: ReturnType<typeof setTimeout>;
  private sub?: { remove(): void };

  constructor(private deps: AwayDeps) {
    this.sub = deps.keep?.addListener('onEnded', ({ why }) => this.ended(why));
  }

  dispose() {
    this.sub?.remove();
    clearTimeout(this.grace);
    if (this.begun) void this.deps.keep?.end(false).catch(() => {});
    this.begun = false;
  }

  /** The jobs or the running one's status changed. */
  changed(jobs: ClipJob[], status?: AutoClipStatus) {
    const job = jobs.find((j) => j.state === 'running');
    const before = this.working;
    this.working = job;
    if (job) {
      clearTimeout(this.grace);
      this.grace = undefined;
      if (this.begun) void this.deps.keep?.progress(++this.steps, line(job, status)).catch(() => {});
      else if (!this.away) this.begin(job);
      this.count(job);
      return;
    }
    if (!before) return;
    const now = jobs.find((j) => j.id === before.id);
    if (this.away && now) this.tell(now);
    // The next job starts right after this one: only then is the work over.
    clearTimeout(this.grace);
    this.grace = setTimeout(() => {
      this.grace = undefined;
      if (this.working) return;
      this.begun = false;
      void this.deps.keep?.end(now?.state === 'done').catch(() => {});
      if (this.away) this.deps.setActive(false);
    }, this.deps.graceMs ?? 1500);
  }

  async appState(state: string) {
    if (state === 'active') {
      if (!this.away) return;
      this.away = false;
      this.told = '';
      void this.deps.keep?.release().catch(() => {});
      this.deps.setActive(true);
      if (this.working && !this.begun) this.begin(this.working);
      return;
    }
    // 'inactive' (Control Center, a call coming in): the app is still running.
    if (state !== 'background' || this.away) return;
    this.away = true;
    const job = this.working;
    const { keep } = this.deps;
    if (!job || !keep || !this.deps.allowed()) return this.deps.setActive(false);
    this.savedAtLeave = job.saved;
    const listening = this.deps.listening();
    const how = await keep.hold(job.site, !listening).catch((): Held => '');
    if (!this.away) return;
    const kept = how === 'short' && listening ? 'listening' : how;
    awayStore.set({ how: kept, refused: this.refused || undefined, from: Date.now(), chapters: 0 });
    if (!kept) this.deps.setActive(false);
  }

  private begin(job: ClipJob) {
    const { keep } = this.deps;
    if (!keep || !this.deps.allowed()) return;
    this.begun = true;
    keep
      .begin(`Clipping ${nameOf(job)}`, line(job))
      .then((why) => {
        this.refused = why;
        if (why) this.begun = false;
      })
      .catch(() => (this.begun = false));
  }

  private count(job: ClipJob) {
    if (!this.away) return;
    // A second job counts from its own start.
    const more = job.saved - this.savedAtLeave;
    if (more < 0) this.savedAtLeave = 0;
    awayStore.set((s) => (s && more > s.chapters ? { ...s, chapters: more } : s));
  }

  /** iOS ended it (or the user did, from the progress it shows). */
  private ended(why: string) {
    this.begun = false;
    awayStore.set((s) => (s ? { ...s, ended: why } : s));
    if (!this.away) return;
    this.deps.setActive(false);
    if (this.working) this.tell({ ...this.working, state: 'paused' });
  }

  private tell(job: ClipJob) {
    const key = `${job.id}:${job.state}`;
    if (this.told === key) return;
    this.told = key;
    if (job.state === 'needs-user') this.deps.notify(`${nameOf(job)} needs you to go on`, job.message ?? 'Open FicShelf to see the page.');
    else if (job.state === 'done') this.deps.notify(`Finished clipping ${nameOf(job)}`, job.message ?? '');
    else if (job.state === 'paused') this.deps.notify(`Clipping ${nameOf(job)} is paused`, `iOS stopped it after a while. ${line(job)}. Open FicShelf and it goes on.`);
  }
}

/** "Last time you left, it went on: 12 chapters." for the Clipping screen; '' when there's nothing to say. */
export function awaySummary(a: ReturnType<typeof awayStore.get>): string {
  if (!a) return '';
  const got = `${a.chapters === 1 ? '1 chapter' : `${a.chapters} chapters`} meanwhile`;
  if (!a.how) return 'Last time you left FicShelf, iOS didn’t let it go on.';
  const how = { continued: 'iOS let it go on', quiet: 'it went on by itself', listening: 'it went on with the audiobook', short: 'iOS gave it half a minute' }[a.how];
  return `Last time you left FicShelf, ${how}: ${got}${a.ended ? ', until iOS ended it' : ''}.`;
}
