// "Clip the next chapters": FicShelf clips the chapter on screen, waits a human while, presses the
// site's Next, waits for the next chapter to show, and goes on, up to the number the user picked.
// Pure TypeScript: the page (src/app/web.tsx: the injected capture and Next scripts), saving,
// timers and randomness come in from outside, so tests drive it with fakes.
//
// What it never does (docs/clipping/p-clip2.md, policies): click anything that buys, unlocks or subscribes (the
// Next script won't), get past a login, paywall or age gate, or touch a bot check. It runs only in
// the visible browser while the app is in front, at a human pace (never under 4 s between
// chapters), at most 200 chapters a run, and stops on anything unexpected: the page then waits for
// the user (Continue or Stop). Everything saved stays saved.
//
// Readers without a Next that add the following chapter to the same page as you scroll are read on by
// scrolling (src/net/readOnScript.ts): only the text that's new is captured, a chapter that loads in
// pieces is put together, and a jump in the chapter numbers waits for the user.
//
// Steps per chapter: capture → checks → save → wait the pace → press Next → wait for the next
// chapter (a new address, or new text on readers that swap it in place) → capture …

import { clipChapterNumber, clipStoryTitle, cleanClipUrl, sameClipStory, storyNamed, type ClipPart } from '../import/clip';
import { pageNumber } from '../import/chapterPages';
import { MIN_STORY_WORDS, type SavedLookup } from '../import/savedText';
import type { ImportedBook } from '../import/types';
import { hostOf } from '../net/httpCore';
import { CLIP_PACES, MAX_BACKGROUND_RUN, MAX_CLIP_RUN, type ClipPace } from './clipPace';
import type { StoryKey } from '../sources/keys';
import { htmlToText } from '../utils/format';

/** Never less than this between two presses of Next (ms), whatever the pace. */
export const MIN_DWELL_MS = 4000;
/** How long the next chapter may take to show after Next is pressed (ms). */
export const NEXT_WAIT_MS = 20_000;
/** How often the page is looked at while waiting for the next chapter (ms). */
export const POLL_MS = 700;
/** Errors in a row (time-outs, unreadable pages, storage) that stop a run. */
export const MAX_ERRORS = 3;

export const MESSAGES = {
  last: 'Reached the last chapter FicShelf can find.',
  locked: 'This chapter looks locked or needs you to log in. Unlock or log in yourself, then tap Continue.',
  bot: 'The site wants to check you’re human. Do it on the page, then tap Continue.',
  moved: 'The page moved to another site. Go back to the story, then tap Continue.',
  empty: 'This page shows no story text, or next to none. If that’s right, tap Continue; else look at what it says.',
  notLoaded: 'The next chapter didn’t load.',
  different: 'This looks like a different story.',
  gap: 'The page went on with a later chapter, so one may be missing. Scroll back to the chapter after the last one saved, or tap Continue to clip this one.',
  blank: 'Part of this page hasn’t loaded. Scroll through the chapter until its text is there, then tap Continue.',
  restarted: 'The page starts over at an earlier chapter. Go to the last chapter saved, then tap Continue.',
  first: 'Check the first chapter, then save it to start the story.',
  stopped: 'Stopped.',
};

/** What the Next script says about the page (src/net/nextScript.ts NextMessage). */
export interface PageProbe {
  url: string;
  title?: string;
  found: boolean;
  disabled?: boolean;
  fp: string;
  lock: string[];
  bot?: string;
  botWidget?: boolean;
  pressed?: boolean;
  /** The best Next leads to this chapter's next page: the chapter isn't over. */
  page?: boolean;
  /** Next surely stays in the story, whatever the next page is called. */
  sure?: boolean;
}

/** A capture made into a book (parseClip), with the page's address. */
export interface Captured {
  book: ImportedBook;
  url: string;
}

/** Capturing only what a page added since the last capture. */
export type CaptureAsk = ClipPart;

/** What came of scrolling on: whether new story text loaded, and whether it's in the same place as the text before it. */
export interface ReadOn extends PageProbe {
  grown: boolean;
  same: boolean;
  /** The page's address and title before scrolling. */
  from: { url: string; title?: string };
}

/** The site answered a page with an error (404, 429, 503) and that's what is on screen; 0: it didn't answer at all. */
export interface HttpError {
  url: string;
  code: number;
}

/** What to tell the user about a page the site answered with an error. */
export function siteError(code: number): string {
  const what =
    code === 0
      ? 'There’s no connection to the site. Check that the phone is online'
      : code === 429
      ? 'The site says there were too many requests. Give it a while'
      : code === 404 || code === 410
        ? `The site says this page doesn’t exist (error ${code}). Go to the right page`
        : code >= 500
          ? `The site has a problem of its own (error ${code}). Try again later`
          : `The site refused this page (error ${code}). Look at what it says`;
  return `${what}, then tap Continue.`;
}

/** The error the page on screen is, if it's one (`error` may be of a page left since). */
export const errorOf = (st: { url: string; error?: HttpError }) =>
  st.error && (st.error.code === 0 || (st.error.code >= 400 && cleanClipUrl(st.error.url) === cleanClipUrl(st.url))) ? st.error.code : undefined;

type Trouble = 'offline' | 'busy' | 'server' | 'missing' | 'press' | 'answer' | 'empty' | 'blank' | 'locked' | 'last';

const S = 1000;
const MIN = 60 * S;
/**
 * What a background run tries by itself before it asks the user: how long it rests, then whether it loads the page
 * again. A site that says it's busy or broken gets longer rests, never more requests.
 */
export const RECOVERY: Record<Trouble, { rest: number; reload?: boolean }[]> = {
  offline: [20 * S, MIN, 3 * MIN, 10 * MIN, 20 * MIN, 30 * MIN].map((rest) => ({ rest, reload: true })),
  busy: [5 * MIN, 20 * MIN, 45 * MIN].map((rest) => ({ rest, reload: true })),
  server: [MIN, 5 * MIN, 20 * MIN].map((rest) => ({ rest, reload: true })),
  missing: [{ rest: 30 * S, reload: true }],
  // Each try presses in another way (AutoClipPage.press).
  press: [{ rest: 2 * S }, { rest: 5 * S, reload: true }, { rest: 5 * S }, { rest: MIN, reload: true }],
  answer: [{ rest: 10 * S, reload: true }, { rest: MIN, reload: true }],
  empty: [{ rest: 10 * S, reload: true }],
  blank: [{ rest: 5 * S, reload: true }],
  // Some pages show their "log in to read" until they know who's there.
  locked: [{ rest: 5 * S }],
  // No Next: perhaps the page had only half loaded. An end that isn't one would go unnoticed.
  last: [{ rest: 4 * S }, { rest: 5 * S, reload: true }],
};
const RESTING: Record<Trouble, string> = {
  offline: 'No connection to the site.',
  busy: 'The site is busy, so FicShelf gives it a rest.',
  server: 'The site has a problem of its own.',
  missing: 'The site didn’t find the page.',
  press: 'The next chapter didn’t come.',
  answer: 'The page didn’t answer.',
  empty: 'The page shows no story text.',
  blank: 'Part of the page is still missing.',
  locked: 'The page looks locked.',
  last: 'No way on found yet.',
};

/** The browser, as the runner uses it. Each call may throw (time-out, an unreadable page). */
export interface AutoClipPage {
  /** Where the browser is and whether it's loading (onNavigationStateChange / onLoadEnd). */
  /** `restarts`: how often iOS closed the page and it was opened again. */
  state(): { url: string; loading: boolean; error?: HttpError; restarts?: number };
  probe(): Promise<PageProbe>;
  /** `attempt`: 1 goes to the link's address instead of clicking, 2 takes the page's second best Next. */
  press(attempt?: number): Promise<PageProbe>;
  /** Loads the page on screen again. */
  reload?(): Promise<void>;
  /** The capture script + parseClip; throws an ImportError with code 'empty' for a page without text. */
  capture(part?: CaptureAsk, saved?: SavedLookup): Promise<Captured>;
  /** `below`: only goes to text already there under what was read. Else scrolls to the end, for readers without a Next that load the following chapter into the same page. */
  readOn?(below?: boolean): Promise<ReadOn>;
}

/** The story a run adds to, as it is now in the library. */
export interface AutoClipTarget {
  key: StoryKey;
  title: string;
  chapters: number;
  lastUrl: string;
  storyTitle?: string;
  /** The last chapter's title (its number tells whether a page's chapter was saved before). */
  lastTitle?: string;
  /** Its chapters share one address: opened there, the page may show the first one. */
  oneAddress?: boolean;
}

export interface AutoClipDeps {
  page: AutoClipPage;
  /** The target story now (undefined once it's gone). */
  story(key: StoryKey): AutoClipTarget | undefined;
  /** The story's saved chapters, last first: what a page still shows of them isn't clipped again. */
  saved?(key: StoryKey): SavedLookup;
  /** Where a page was clipped already, in any clipped story. */
  findClipped(url: string): { title: string; chapter: number } | undefined;
  /** Adds the chapters to the story; the first new chapter's number. */
  append(key: StoryKey, book: ImportedBook, url: string): Promise<number>;
  /** Adds text to the end of the story's last chapter (one that loads in pieces, or its next page, at `url`). */
  extend?(key: StoryKey, book: ImportedBook, url?: string): Promise<void>;
  /** Background runs: saves the first page as a new story (no preview to show); its key. */
  create?(book: ImportedBook, url: string): Promise<StoryKey>;
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
  onChange(status: AutoClipStatus): void;
}

export interface AutoClipProgress {
  /** Chapters saved in this run. */
  saved: number;
  /** Chapters the run is to save. */
  count: number;
  /** The first and last chapter numbers saved, once there are any. */
  first?: number;
  last?: number;
  /** The story's title ('' until a new story is saved). */
  title: string;
  key?: StoryKey;
}

export type AutoClipStatus =
  | (AutoClipProgress & { state: 'running'; phase: 'reading' | 'saving' | 'waiting' | 'loading' | 'resting'; until?: number; note?: string })
  | (AutoClipProgress & {
      state: 'paused';
      /** user: Pause; background: the app left the screen; blocked: a stop rule (message says which). */
      reason: 'user' | 'background' | 'blocked';
      message?: string;
      /** A page to check in the preview before going on (a new story's first chapter, several chapters). */
      review?: Captured;
    })
  | (AutoClipProgress & { state: 'finished'; message: string });

/** "Saved 20 chapters (21–40) of “Story”." */
export function summary(p: AutoClipProgress): string {
  if (!p.saved || p.first == null) return 'No chapters were saved.';
  const range = p.last != null && p.last > p.first ? `${p.first}–${p.last}` : String(p.first);
  return `Saved ${p.saved} chapter${p.saved === 1 ? '' : 's'} (${range}) of “${p.title}”.`;
}

/** Milliseconds to wait between chapters for a pace: random within its range, never under 4 s. */
export function dwellMs(pace: ClipPace, random: () => number): number {
  const p = CLIP_PACES[pace] ?? CLIP_PACES.normal;
  return Math.max(MIN_DWELL_MS, Math.round((p.min + random() * (p.max - p.min)) * 1000));
}

/** A chapter's whole text as a short print (length and hash), for telling one chapter from the next. */
export function textPrint(book: ImportedBook): string {
  const text = book.chapters.map((c) => htmlToText(c.html)).join('\n').replace(/\s+/g, ' ').trim();
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${text.length}:${h.toString(16)}`;
}

const isEmpty = (e: unknown) => !!e && typeof e === 'object' && (e as { code?: unknown }).code === 'empty';
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Stop extends Error {}

type Step = 'start' | 'capture' | 'press';
type Rule = 'error' | 'blank' | 'locked' | 'duplicate' | 'different' | 'bot' | 'gap';

/** Pieces one chapter may load in before it's taken for something else (an endless feed). */
const MAX_PIECES = 60;
/** Looks at a page that shows only saved chapters before the run waits for the user. */
const MAX_REPEATS = 3;

export interface AutoClipOptions {
  /** The clipped story to add to; none: the first chapter becomes a new story (after its preview). */
  key?: StoryKey;
  /** Chapters to save (capped at 200, or 2000 in the background). */
  count: number;
  pace: ClipPace;
  /**
   * A background run (src/features/clipJobs.ts): nothing waits for a preview (a new story's first
   * page is saved as it is, a page with several chapters keeps them), the end of the story
   * (no Next, a page clipped before, another story) finishes the run, and coming back to the app
   * goes on by itself. Locks, logins and bot checks still wait for the user.
   */
  background?: boolean;
}

/** One run. Create it, call start(); the screen calls pause / resume / stop / setActive / reviewed. */
export class AutoClip {
  private step: Step = 'start';
  private status: AutoClipStatus;
  private progress: AutoClipProgress;
  private host = '';
  private wake: () => void = () => {};
  /** Waits going on (`wait`). */
  private waiting = new Set<() => void>();
  private woken: Promise<void> = Promise.resolve();
  private paused: 'user' | 'background' | 'blocked' | null = null;
  private stopped = false;
  private finished = false;
  private lastLoadAt = 0;
  private dwell = 0;
  /** After a press: the page before it, and until when the next chapter may still appear. */
  private before?: { url: string; title?: string; fp: string };
  private deadline = 0;
  /** The last saved chapter: its page address, its text's opening, its chapter number. */
  private prevUrl?: string;
  private prevPrint?: string;
  private prevNumber?: number;
  private runStory = '';
  private empties = 0;
  private errors = 0;
  private lastError = '';
  /** Rules the user overrode with Continue, for one page each. */
  private waived = new Map<Rule, string>();
  private blockedRule?: { rule: Rule; url: string };
  private review?: Captured;
  private running?: Promise<void>;
  /** This page loads its chapters as you scroll: read on before looking for a Next. */
  private scrolls = false;
  /** New text appeared by scrolling (and where): the next capture takes only that. */
  private added?: { same: boolean; from: { url: string; title?: string } };
  private pieces = 0;
  /** Next puts the following chapter on this page: it stays the way on (scrolling to the end would be a detour). */
  private nextAdds = false;
  /** The run goes on from a page it hasn't read: what's on it now is noted before Next, to tell what Next adds. */
  private unread = false;
  /** The page read last has the chapter's next page after it: a run at its number goes on to the chapter's end. */
  private morePages = false;
  /** The Next pressed last says it stays in the story. */
  private sure = false;
  /** A page looked at twice because it had next to no text. */
  private thin = '';
  /** Tries at each kind of trouble since the last chapter was saved. */
  private tries = new Map<Trouble, number>();
  /** Which way Next is pressed (AutoClipPage.press). */
  private attempt = 0;
  /** The addresses of the pages saved: a reader that keeps one for every chapter starts over when it's loaded again. */
  private addresses = new Set<string>();
  /** A reader with one address for every chapter was loaded anew: it may show an earlier chapter. */
  private reopened = false;
  private restarts = 0;
  /** Captures in a row that held nothing but saved chapters. */
  private repeats = 0;

  constructor(
    private deps: AutoClipDeps,
    private opts: AutoClipOptions,
  ) {
    const story = opts.key ? deps.story(opts.key) : undefined;
    const cap = opts.background ? MAX_BACKGROUND_RUN : MAX_CLIP_RUN;
    this.progress = { saved: 0, count: Math.max(1, Math.min(cap, Math.floor(opts.count) || 1)), title: story?.title ?? '', key: story?.key };
    this.runStory = story?.storyTitle ?? '';
    this.prevNumber = clipChapterNumber(story?.lastTitle);
    this.status = { ...this.progress, state: 'running', phase: 'reading' };
    this.arm();
  }

  get current(): AutoClipStatus {
    return this.status;
  }

  /** Starts the run (once); resolves when it finishes or is stopped. */
  start(): Promise<void> {
    this.running ??= this.loop();
    return this.running;
  }

  pause() {
    if (this.finished || this.paused) return;
    this.paused = 'user';
    this.emit({ ...this.progress, state: 'paused', reason: 'user' });
    this.poke();
  }

  /** Continue: after Pause, the app coming back, or a stop rule (whose page is then let through). */
  resume() {
    if (this.finished || !this.paused) return;
    if (this.paused === 'blocked' && this.blockedRule) this.waived.set(this.blockedRule.rule, this.blockedRule.url);
    this.blockedRule = undefined;
    this.review = undefined;
    this.errors = 0;
    this.empties = 0;
    // A fresh wait for the next chapter: the user may have dealt with the page meanwhile.
    if (this.step === 'capture' && this.before) this.deadline = this.deps.now() + NEXT_WAIT_MS;
    this.paused = null;
    this.emit({ ...this.progress, state: 'running', phase: 'reading' });
    this.poke();
  }

  stop() {
    if (this.finished) return;
    this.stopped = true;
    this.finish(this.progress.saved ? summary(this.progress) : MESSAGES.stopped);
    this.poke();
  }

  /**
   * The app left the screen (false) or came back (true). Leaving pauses; coming back waits for
   * Continue, except in a background run, which goes on by itself.
   */
  setActive(active: boolean) {
    if (active) {
      if (this.opts.background && this.paused === 'background') this.resume();
      return;
    }
    if (this.finished || this.paused) return;
    this.paused = 'background';
    this.emit({ ...this.progress, state: 'paused', reason: 'background' });
    this.poke();
  }

  /**
   * The preview a review asked for was saved (to `key`, `added` chapters from `first` on) or not
   * (undefined: the run waits for Continue, which reads the page again, or Stop).
   */
  reviewed(saved?: { key: StoryKey; first: number; added: number; url: string; book: ImportedBook }) {
    if (this.finished || this.paused !== 'blocked' || !this.review) return;
    if (!saved) return;
    // The rest of the run goes where this page went (a new story, or another one picked in the preview).
    if (this.progress.key !== saved.key) {
      this.progress.key = saved.key;
      this.progress.title = this.deps.story(saved.key)?.title ?? saved.book.title;
      this.runStory = this.deps.story(saved.key)?.storyTitle ?? '';
    }
    this.recordSaved(saved.book, saved.url, saved.first, saved.added);
    this.review = undefined;
    this.paused = null;
    if (this.progress.saved >= this.progress.count && !this.morePages) {
      this.finish(summary(this.progress));
      this.poke();
      return;
    }
    this.step = 'press';
    this.emit({ ...this.progress, state: 'running', phase: 'waiting' });
    this.poke();
  }

  // ---- the loop ----

  private arm() {
    this.woken = new Promise((r) => (this.wake = r));
  }

  /** Wakes whatever waits (a sleep, a pause) and arms a fresh signal for the next wait. */
  private poke() {
    const wake = this.wake;
    this.arm();
    wake();
    const waiting = [...this.waiting];
    this.waiting.clear();
    waiting.forEach((done) => done());
  }

  private emit(s: AutoClipStatus) {
    this.status = s;
    this.deps.onChange(s);
  }

  private finish(message: string) {
    if (this.finished) return;
    this.finished = true;
    this.paused = null;
    this.emit({ ...this.progress, state: 'finished', message });
  }

  /** The story seems to be over (no Next, a page clipped before, another story): a background run ends. */
  private end(message: string, extra: { rule?: Rule; url?: string } = {}) {
    if (this.opts.background) this.finish(this.progress.saved ? `${message} ${summary(this.progress)}` : message);
    else this.block(message, extra);
  }

  private block(message: string, extra: { rule?: Rule; url?: string; review?: Captured } = {}) {
    this.paused = 'blocked';
    this.blockedRule = extra.rule && extra.url ? { rule: extra.rule, url: extra.url } : undefined;
    this.review = extra.review;
    this.emit({ ...this.progress, state: 'paused', reason: 'blocked', message, ...(extra.review ? { review: extra.review } : {}) });
  }

  /** Throws Stop once stopped; waits while paused. */
  private async checkpoint() {
    for (;;) {
      if (this.stopped || this.finished) throw new Stop();
      if (!this.paused) return;
      await this.woken;
    }
  }

  /** Sleeps, cut short by Pause / Stop / Continue (the caller then checks where it is). */
  private async wait(ms: number) {
    if (ms <= 0) return;
    // Not a race with `woken`: that promise lives until the next pause, and would keep something of every wait.
    await new Promise<void>((done) => {
      this.waiting.add(done);
      void this.deps.sleep(ms).then(() => {
        this.waiting.delete(done);
        done();
      });
    });
  }

  private running_(phase: 'reading' | 'saving' | 'waiting' | 'loading' | 'resting', until?: number, note?: string) {
    this.emit({ ...this.progress, state: 'running', phase, ...(until ? { until } : {}), ...(note ? { note } : {}) });
  }

  /** Something went wrong: a background run tries the next thing it knows for that; when none is left, `giveUp`. */
  private async trouble(kind: Trouble, giveUp: () => void) {
    const n = this.tries.get(kind) ?? 0;
    const plan = this.opts.background ? RECOVERY[kind][n] : undefined;
    if (!plan) return giveUp();
    this.tries.set(kind, n + 1);
    const { page } = this.deps;
    const until = this.deps.now() + plan.rest;
    this.running_('resting', until, `${RESTING[kind]} ${plan.rest >= MIN ? `Trying again in ${Math.round(plan.rest / MIN)} min.` : 'Trying again…'}`);
    while (this.deps.now() < until) {
      await this.wait(until - this.deps.now());
      // Paused meanwhile: resting goes on where it was.
      await this.checkpoint();
    }
    const oneAddress = this.progress.saved > 1 && this.addresses.size === 1;
    if (plan.reload && page.reload && !oneAddress) {
      this.running_('loading');
      await page.reload().catch(() => {});
      await this.checkpoint();
      this.lastLoadAt = this.deps.now();
      // Loaded anew, it holds nothing that was read or added before.
      this.added = undefined;
      this.before = undefined;
    }
    this.errors = 0;
    this.empties = 0;
    this.repeats = 0;
    this.thin = '';
    this.dwell = 0;
    // Still on the chapter saved last: on from there, another way. Else the page is looked at again.
    if (this.prevUrl && cleanClipUrl(page.state().url) === this.prevUrl && !(this.before && kind !== 'press')) {
      if (kind === 'press') this.attempt = (n + 1) % 3;
      this.before = undefined;
      this.step = 'press';
    } else {
      if (this.before) this.deadline = this.deps.now() + NEXT_WAIT_MS;
      this.step = 'capture';
    }
  }

  private async loop() {
    try {
      for (;;) {
        await this.checkpoint();
        if (this.step === 'start') this.begin();
        else if (this.step === 'capture') await this.captureStep();
        else await this.pressStep();
      }
    } catch (e) {
      if (!(e instanceof Stop)) this.finish(messageOf(e));
    }
  }

  private begin() {
    const st = this.deps.page.state();
    this.host = hostOf(st.url);
    this.restarts = st.restarts ?? 0;
    this.lastLoadAt = this.deps.now();
    const story = this.progress.key ? this.deps.story(this.progress.key) : undefined;
    this.reopened = !!story?.oneAddress;
    // Opened on the story's last clipped page ("Clip the next chapters" from the story's menu): go on from it.
    if (story && cleanClipUrl(st.url) === story.lastUrl) {
      this.prevUrl = story.lastUrl;
      this.unread = true;
      this.step = 'press';
    } else this.step = 'capture';
  }

  private recordSaved(book: ImportedBook, url: string, first: number, added: number) {
    const p = this.progress;
    p.saved += added;
    p.first ??= first;
    p.last = first + added - 1;
    this.saved(book, url);
  }

  /** What's on this page is in the story now. */
  private saved(book: ImportedBook, url: string) {
    this.addresses.add(cleanClipUrl(url));
    this.tries.clear();
    this.attempt = 0;
    this.prevUrl = cleanClipUrl(url);
    this.prevPrint = textPrint(book);
    this.prevNumber = clipChapterNumber(book.chapters[book.chapters.length - 1]?.title) ?? this.prevNumber;
    this.runStory ||= clipStoryTitle(book);
    this.before = undefined;
    this.added = undefined;
    this.pieces = 0;
    this.repeats = 0;
  }

  /** Counts an error; the third in a row stops the run. */
  private async failed(e: unknown) {
    this.lastError = messageOf(e);
    if (++this.errors >= MAX_ERRORS) {
      return this.trouble('answer', () => this.block(`Something went wrong ${MAX_ERRORS} times in a row: ${this.lastError}`));
    }
    await this.wait(2000);
  }

  /** iOS closed the page and it was opened again. True when it may have started over: it's read before anything is pressed. */
  private startedOver(): boolean {
    const n = this.deps.page.state().restarts ?? 0;
    if (n === this.restarts) return false;
    this.restarts = n;
    this.before = undefined;
    this.added = undefined;
    if (!this.progress.saved || this.addresses.size > 1 || (this.progress.saved < 2 && !this.reopened)) return false;
    this.reopened = true;
    this.step = 'capture';
    return true;
  }

  private async captureStep() {
    const page = this.deps.page;
    this.running_('reading');
    this.startedOver();
    if (hostOf(page.state().url) !== this.host) return this.block(MESSAGES.moved);
    let probe: PageProbe;
    try {
      probe = await page.probe();
    } catch (e) {
      return this.failed(e);
    }
    await this.checkpoint();
    const here = cleanClipUrl(page.state().url);
    const code = errorOf(page.state());
    if ((probe.bot || (code && probe.botWidget)) && this.waived.get('bot') !== here) return this.block(MESSAGES.bot, { rule: 'bot', url: here });
    // An error page has words too: it's no chapter.
    if (code != null && this.waived.get('bot') !== here && this.waived.get('error') !== here) {
      const ask = () => this.block(siteError(code), { rule: 'error', url: here });
      const kind = code === 0 ? 'offline' : code === 429 ? 'busy' : code >= 500 ? 'server' : code === 404 ? 'missing' : undefined;
      return kind ? this.trouble(kind, ask) : ask();
    }
    let got: Captured;
    try {
      got = await page.capture(
        this.added ? { story: this.runStory || this.progress.title, pageTitle: this.added.from.title, url: this.added.from.url } : undefined,
        this.progress.key ? this.deps.saved?.(this.progress.key) : undefined,
      );
    } catch (e) {
      await this.checkpoint();
      if (!isEmpty(e)) return this.failed(e);
      const url = cleanClipUrl(page.state().url);
      // What scrolling added was no story text after all.
      if (this.added && !probe.lock.length && !probe.botWidget) {
        this.added = undefined;
        this.step = 'press';
        return this.end(MESSAGES.last);
      }
      if (probe.botWidget && this.waived.get('bot') !== url) return this.block(MESSAGES.bot, { rule: 'bot', url });
      if (probe.lock.length && this.waived.get('locked') !== url) return this.trouble('locked', () => this.block(MESSAGES.locked, { rule: 'locked', url }));
      // A page still putting its text in: give it a moment (within the wait for the next chapter).
      if (this.before && this.deps.now() < this.deadline) {
        await this.wait(1500);
        return;
      }
      if (++this.empties >= 2) return this.trouble('empty', () => this.block(MESSAGES.empty));
      await this.wait(3000);
      return;
    }
    await this.checkpoint();
    this.empties = 0;
    const { book } = got;
    const url = cleanClipUrl(got.url);
    const { added } = this;
    if (probe.lock.length && this.waived.get('locked') !== url) return this.trouble('locked', () => this.block(MESSAGES.locked, { rule: 'locked', url }));

    // Saving it would lose what isn't there yet, and nobody would know.
    if (book.blank && this.waived.get('blank') !== url) return this.trouble('blank', () => this.block(MESSAGES.blank, { rule: 'blank', url }));
    this.morePages = !!probe.page;
    if (book.already?.all && (added || url === this.prevUrl || !this.deps.findClipped(url))) return this.nothingNew(url, probe.fp);
    // The page still shows chapters saved before: what's left is what it added.
    const more = !!added || !!book.already;
    if (more && !book.already?.all && !(await this.addedStep(book, url, added?.same ?? true))) return;
    if (this.stopped) throw new Stop();

    // Notices, pop-ups and menus have a few words too: is that all the page has, or is the chapter (or its lock) still to come?
    if ((book.thin || book.words < MIN_STORY_WORDS) && !more && !book.nextPage && this.waived.get('blank') !== url) {
      if (this.thin !== url) {
        this.thin = url;
        await this.wait(3000);
        return;
      }
      return this.trouble('empty', () => this.block(MESSAGES.empty, { rule: 'blank', url }));
    }

    // Still the chapter saved last: the next one hasn't replaced it yet.
    if (this.prevPrint && textPrint(book) === this.prevPrint) {
      if (this.before && this.deps.now() < this.deadline) {
        await this.wait(1500);
        return;
      }
      return this.trouble('press', () => this.block(MESSAGES.notLoaded));
    }

    // The chapter goes on on this page: its text joins what's saved of it.
    if (book.nextPage && this.progress.key && this.deps.extend && this.pieces < MAX_PIECES) {
      this.running_('saving');
      try {
        await this.deps.extend(this.progress.key, book, got.url);
      } catch (e) {
        return this.failed(e);
      }
      const { pieces } = this;
      this.errors = 0;
      this.saved(book, url);
      this.pieces = pieces + 1;
      if (this.stopped) throw new Stop();
      return this.goOn();
    }
    // The number asked for is saved, and what looked like more pages of its chapter is the next chapter.
    if (this.progress.saved >= this.progress.count) return this.finish(summary(this.progress));

    // A page clipped before (readers that keep one address for every chapter are told apart by text above).
    if (url !== this.prevUrl && (!book.already || book.already.all) && this.waived.get('duplicate') !== url) {
      const dup = this.deps.findClipped(url);
      if (dup) return this.end(`You clipped this page already (chapter ${dup.chapter} of “${dup.title}”).`, { rule: 'duplicate', url });
    }

    if (this.reopened) {
      const n = clipChapterNumber(book.chapters[0]?.title);
      if (n != null && this.prevNumber != null && n <= this.prevNumber && this.waived.get('duplicate') !== url) return this.block(MESSAGES.restarted, { rule: 'duplicate', url });
      this.reopened = false;
    }

    const name = storyNamed(book, this.runStory);
    if (this.runStory && name && !this.sure && !sameClipStory(this.runStory, name) && this.waived.get('different') !== url) {
      const n = clipChapterNumber(book.chapters[0]?.title);
      if (!(this.prevNumber != null && n === this.prevNumber + 1)) return this.end(MESSAGES.different, { rule: 'different', url });
    }

    if (!this.progress.key && this.opts.background && this.deps.create) {
      this.running_('saving');
      let key: StoryKey;
      try {
        key = await this.deps.create(book, got.url);
      } catch (e) {
        return this.failed(e);
      }
      this.errors = 0;
      this.progress.key = key;
      this.progress.title = this.deps.story(key)?.title ?? book.title;
      this.recordSaved(book, got.url, 1, book.chapters.length);
      if (this.stopped) {
        this.emit({ ...this.progress, state: 'finished', message: summary(this.progress) });
        throw new Stop();
      }
      return this.goOn();
    }
    if (!this.progress.key) return this.block(MESSAGES.first, { review: got });
    if (book.chapters.length > 1 && !this.opts.background && !more) {
      return this.block(`This page shows ${book.chapters.length} chapters. Check them in the preview, then save or stop.`, { review: got });
    }

    this.running_('saving');
    let first: number;
    try {
      if (!this.deps.story(this.progress.key)) return this.finish('The story isn’t in your library any more.');
      first = await this.deps.append(this.progress.key, book, got.url);
    } catch (e) {
      return this.failed(e);
    }
    this.errors = 0;
    this.recordSaved(book, got.url, first, book.chapters.length);
    if (this.stopped) {
      // Stopped while this chapter was being saved: it's saved, so say so.
      this.emit({ ...this.progress, state: 'finished', message: summary(this.progress) });
      throw new Stop();
    }
    return this.goOn();
  }

  /** After a save: the next page, unless the run has its number of whole chapters. */
  private goOn() {
    if (this.progress.saved >= this.progress.count && !this.morePages) return this.finish(summary(this.progress));
    this.step = 'press';
    this.dwell = 0;
  }

  /** Everything on the page is in the story already: the next chapter isn't there yet. */
  private async nothingNew(url: string, fp: string) {
    // The page did turn, to a further page of the last chapter that's saved already: on to the one after it.
    const last = this.before && fp !== this.before.fp && this.progress.key ? await this.deps.saved?.(this.progress.key)(0) : undefined;
    if (last?.url && pageNumber(url, last.url) != null && url !== cleanClipUrl(this.before!.url) && ++this.pieces <= MAX_PIECES) {
      this.before = undefined;
      this.added = undefined;
      this.prevUrl = url;
      this.step = 'press';
      this.dwell = 0;
      return;
    }
    if (this.before && this.deps.now() < this.deadline) {
      await this.wait(1500);
      return;
    }
    if (this.before) return this.stuck();
    // The site drew its text anew, or the run began on a chapter saved before: go on from there.
    if (++this.repeats > MAX_REPEATS) {
      this.repeats = 0;
      return this.trouble('press', () => this.block(MESSAGES.notLoaded));
    }
    if (this.added) this.scrolls = !this.nextAdds;
    this.added = undefined;
    this.prevUrl = url;
    this.step = 'press';
  }

  /**
   * Text a page added while scrolling: whether it's a chapter to save. The rest of the last chapter is
   * added to it; chapters saved before are passed over; a jump in the numbers waits for the user.
   */
  private async addedStep(book: ImportedBook, url: string, same: boolean): Promise<boolean> {
    if (book.continues) {
      this.step = 'press';
      // Not where the story is: recommendations, a feed. The story ends here.
      if (!same || !this.deps.extend || !this.progress.key || ++this.pieces > MAX_PIECES) {
        this.added = undefined;
        this.end(MESSAGES.last);
        return false;
      }
      this.running_('saving');
      try {
        await this.deps.extend(this.progress.key, book);
      } catch (e) {
        this.step = 'capture';
        await this.failed(e);
        return false;
      }
      this.added = undefined;
      this.scrolls = !this.nextAdds;
      return false;
    }
    const numberOf = (i: number) => clipChapterNumber(book.chapters[i]?.title);
    const prev = this.prevNumber;
    if (prev != null) {
      let old = 0;
      while (old < book.chapters.length && numberOf(old) != null && numberOf(old)! <= prev) old++;
      if (old) {
        book.words -= book.chapters.splice(0, old).reduce((n, c) => n + c.words, 0);
        if (!book.chapters.length) {
          // Clipped before (a page opened again further up): on to the next.
          this.added = undefined;
          this.scrolls = !this.nextAdds;
          this.step = 'press';
          return false;
        }
      }
      const n = numberOf(0);
      if (n != null && n > prev + 1 && this.waived.get('gap') !== url) {
        this.block(MESSAGES.gap, { rule: 'gap', url });
        return false;
      }
    }
    this.scrolls = !this.nextAdds;
    return true;
  }

  /** Scrolls on for the next chapter. False: nothing more came. */
  private async readOn(): Promise<boolean | undefined> {
    this.running_('loading');
    let r: ReadOn;
    try {
      r = await this.deps.page.readOn!();
    } catch (e) {
      await this.failed(e);
      return undefined;
    }
    await this.checkpoint();
    this.errors = 0;
    this.lastLoadAt = this.deps.now();
    const url = cleanClipUrl(r.url);
    if (r.bot && this.waived.get('bot') !== url) {
      this.block(MESSAGES.bot, { rule: 'bot', url });
      return undefined;
    }
    if (!r.grown) {
      if (!r.lock.length) return false;
      this.block(MESSAGES.locked);
      return undefined;
    }
    this.dwell = 0;
    this.before = undefined;
    this.added = { same: r.same, from: { url: cleanClipUrl(r.from.url), title: r.from.title } };
    this.step = 'capture';
    return true;
  }

  private async pressStep() {
    const page = this.deps.page;
    if (!this.dwell) this.dwell = dwellMs(this.opts.pace, this.deps.random);
    const until = this.lastLoadAt + this.dwell;
    if (this.deps.now() < until) {
      this.running_('waiting', until);
      await this.wait(until - this.deps.now());
      return;
    }
    this.running_('loading');
    if (this.startedOver()) return;
    if (hostOf(page.state().url) !== this.host) return this.block(MESSAGES.moved);
    if (this.scrolls && page.readOn) {
      if ((await this.readOn()) !== false) return;
      this.running_('loading');
    }
    if (this.unread) {
      this.unread = false;
      await page.readOn?.(true).catch(() => {});
      await this.checkpoint();
    }
    let probe: PageProbe;
    try {
      probe = await page.press(this.attempt);
    } catch (e) {
      return this.failed(e);
    }
    await this.checkpoint();
    if (probe.bot && this.waived.get('bot') !== cleanClipUrl(probe.url)) return this.block(MESSAGES.bot, { rule: 'bot', url: cleanClipUrl(probe.url) });
    if (!probe.pressed) {
      // The user may have gone on to the next chapter themselves: read it rather than stop.
      if (this.prevUrl && cleanClipUrl(probe.url) !== this.prevUrl && !this.deps.findClipped(probe.url)) {
        this.step = 'capture';
        return;
      }
      if (probe.lock.length) return this.block(MESSAGES.locked);
      // No Next at all: the reader may load the next chapter as you scroll.
      if (!probe.disabled && !this.scrolls && page.readOn && (await this.readOn()) !== false) return;
      return probe.disabled ? this.end(MESSAGES.last) : this.trouble('last', () => this.end(MESSAGES.last));
    }
    this.sure = !!probe.sure;
    this.lastLoadAt = this.deps.now();
    this.dwell = 0;
    this.before = { url: probe.url, title: probe.title, fp: probe.fp };
    this.deadline = this.deps.now() + NEXT_WAIT_MS;
    this.step = 'capture';
    await this.waitForNext();
  }

  /**
   * New text at the same address: a reader that swaps chapters in place, or one that put the next chapter under this
   * one. Then the page goes to it, as a reader would, so the address and title follow; the capture takes only what's new.
   */
  private async toBelow() {
    const { page } = this.deps;
    const before = this.before;
    if (!page.readOn || !before) return;
    let r: ReadOn;
    try {
      r = await page.readOn(true);
    } catch {
      return; // The capture leaves out what's saved anyway.
    }
    await this.checkpoint();
    if (!r.grown) return;
    this.lastLoadAt = this.deps.now();
    this.before = undefined;
    this.nextAdds = true;
    this.added = { same: r.same, from: { url: cleanClipUrl(before.url), title: before.title ?? r.from.title } };
  }

  /** Next did nothing: before giving up, whether the page goes on by scrolling. */
  private async stuck() {
    if (this.deps.page.readOn && !this.scrolls && (await this.readOn()) !== false) return;
    return this.trouble('press', () => this.block(MESSAGES.notLoaded));
  }

  /** After a press: until the address or the main text changes and the page has loaded. */
  private async waitForNext() {
    const page = this.deps.page;
    const before = this.before!;
    for (;;) {
      await this.wait(POLL_MS);
      await this.checkpoint();
      const st = page.state();
      if (st.loading) {
        if (this.deps.now() >= this.deadline) return this.trouble('press', () => this.block(MESSAGES.notLoaded));
        continue;
      }
      if (hostOf(st.url) !== this.host) return this.block(MESSAGES.moved);
      if (st.url !== before.url) return;
      try {
        const p = await page.probe();
        if (p.url !== before.url) return;
        if (p.fp !== before.fp) return this.toBelow();
      } catch {
        // A page between documents doesn't answer: look again.
      }
      if (this.deps.now() >= this.deadline) return this.stuck();
    }
  }
}

/**
 * "Clip & next": after the site's Next was pressed (the page then was `before`), waits until the
 * next chapter shows: a new address once loaded, or new main text. 'moved' when the page went to
 * another site, 'timeout' after 20 s without a change.
 */
export async function waitForNextChapter(
  page: AutoClipPage,
  before: { url: string; fp: string },
  o: { now: () => number; sleep: (ms: number) => Promise<void> },
): Promise<'loaded' | 'moved' | 'timeout'> {
  const host = hostOf(before.url);
  const deadline = o.now() + NEXT_WAIT_MS;
  while (o.now() < deadline) {
    await o.sleep(POLL_MS);
    const st = page.state();
    if (st.loading) continue;
    if (hostOf(st.url) !== host) return 'moved';
    if (st.url !== before.url) return 'loaded';
    try {
      const p = await page.probe();
      if (p.url !== before.url || p.fp !== before.fp) return 'loaded';
    } catch {
      // Between documents: look again.
    }
  }
  return 'timeout';
}
