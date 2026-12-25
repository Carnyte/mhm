# P-CLIP4: a global clipping tool (phase 1 of the current work)

> Read before any clipping work, after `docs/clipping/README.md`. The hard lines there (no buying, unlocking, logins or
> checks solved for the user; no tickets / tokens / API; reading pace) hold here unchanged.

```yaml
id: P-CLIP4
title: Clipping that works on reader sites in general, proven on the real sites
status: in progress (G-1 done; Novelpia passed its first real run 2026-12-23)
order: first
depends_on: [P-CLIP3 (done)]
approved_by_user:
  date: 2026-12-23
  quote: >-
    "have you figured out a plan to make all these sites that have tthese kind of webnovel esque pages be able to clip"
    … "well at least in our phase 1 put the fact that we want something like a global clipping tool, so more tests and
    more building is required"
  reading: >-
    The goal is one tool for any reader site, not a fix per site. It isn't there yet: more real tests and more building first.
```

## Goal
Paste a chapter's link from any reader site that shows its text in the page: the story comes in whole, in order, each
chapter once, under its own name and number, without the boxes around it; or FicShelf says plainly why not.

## Where it stands (2026-12-23)
| Site | What is known |
|---|---|
| m.webnovel.com | **Clipped for real**: 10 chapters in a row and 19 more, compared with the site's own text (`README.md`, end). No locked chapter seen. **Broken again** (user, 2026-12-25, most likely `45a330f`) |
| global.novelpia.com | **Clipped for real**: episodes 1 to 10 of one story, not logged in, each compared with the page (G-5 below). No locked or login-only episode met |
| Any other site | Made-up pages only (`scripts/clip-check.ts`, 120 checks) |

"Supported" means the first row: run by the app on the site itself and compared. Made-up pages keep it working; they don't prove it.

## Work
- [x] G-1 The real test as a tool: a script that takes chapter links, runs the real app in a simulator of its own on the user's
      Mac, clips 10 chapters at reading pace and compares each with the page: missing, repeated, misnamed, misnumbered, added.
      Fresh, continued later, and Clip & next by hand. Ends by deleting its copy, its simulator and all story text. (How it was done by hand: `README.md`, end.)
      The comparison can't lean on one site's markup (WebNovel's `content-<id>` boxes): it needs the page's visible text per chapter.
      Built and run on the Mac 2026-12-23 (`4711650`), all but Clip & next tapped by hand: `node scripts/real-clip/run.mjs <link>` there; "The real test" below.
- [x] G-2 The app checks its own clips: a skipped number, two chapters of one name, one far shorter than the others, text that
      opens or ends like the one before. It says so on the story and in the run; "What Clip sees" reports it without story text.
      Built 2026-12-23, not on the phone yet: "How clips check themselves" below.
- [ ] G-3 Real runs, Novelpia first (done 2026-12-23), then the sites the user names (one or two links each, free chapters).
- [ ] G-4 Fix the pattern, not the site: each failure becomes a made-up page with the real structure in `clip-check.ts`, failing first
      (R-7). A rule for one site's name only as a last resort, written down with why.
- [ ] G-5 A list in this file of sites tried for real, with date, build and result; what fails is listed too.

## How clips check themselves (G-2)
- `src/features/clipCheck.ts` (pure): kinds `gap`, `order`, `name`, `repeat`, `empty`, `short`, `cut` (stops in mid-sentence), `lines` (the same last line on most
  chapters). Doubts, not errors: new parts from 1, chapters without a number, notes and interludes, short recaps don't count.
- `clips.ts` `clipDoubts(key)`: reads the saved chapters (prints of unchanged ones are remembered while the app runs). Nothing is stored but what the
  user called fine: kv `clipFine:<StoryKey>` (ids; goes with the story, not in backups).
- Shown: a line on the story's page (`ClipDoubts`, both looks; waits while a background job is adding chapters), the last word of a
  background job and of "Clip the next chapters", a line in "What Clip sees" (kinds and numbers only).
- "Clip & next" with "save without asking" shows the preview when the number jumps (`clipOddity`).
- The real test prints it too: on a run without a fault, any doubt is a false alarm to look into. **Not seen on real chapters yet.**

## Off screen (user, 2026-12-24)
"Make it have the power to work while in the background (app not focused)." This replaces "pauses when you leave the app" for background jobs; every other hard line
stays (pace, stop rules, one page at a time, nothing bought, unlocked or solved).
- `modules/keep-going` (Swift, **prebuild**): 1. iOS 26's `BGContinuedProcessingTask`, asked for while the app is in front, `<bundle id>.clip.<uuid>` allowed by
  `plugins/withClipBackground.js`, no entitlement; 2. a silent sound that mixes with other audio (`UIBackgroundModes: audio`, there for the audiobook), whose session is
  put back after; 3. the usual half minute. The job's page is kept awake with a script that hasn't answered yet (`callAsyncJavaScript`): WebKit sleeps on its own.
- `src/features/clipAway.ts` decides (pure, `tests/clip-away.test.ts`), `clipNotify.ts` tells the user (only if notifications are allowed), Settings → Clipping →
  "Keep clipping when you leave FicShelf" (`sources.local.clipAway`, on), and the Clipping screen says how the last time went: **ask for that line** when it doesn't work.
- iOS or the user can end it any time; closing the app in the app switcher does. The job then waits and goes on when FicShelf is opened.
- **Proven in the simulator only** (2026-12-24, 3 Novelpia chapters in 64 s and 3 of Wuxiaworld in 95 s behind another app, by the silent sound: the simulator has no continued tasks,
  `BGTaskSchedulerErrorDomain 1`). A phone is stricter: not tried there yet.

## Getting over trouble (2026-12-24)
`RECOVERY` in `autoClip.ts`, background jobs only: what's tried for each kind of trouble before the user is asked, each list used up once per chapter. No connection, 429
(5, 20, 45 min), 5xx, 404, a Next that does nothing (its address, the second best Next, loading again), pages that don't answer, are empty, look locked or have no
Next. A busy site gets longer rests, never more requests. Readers that keep one address for every chapter aren't loaded again.

## The real test (`scripts/real-clip/`)
On the Mac, in `~/ficshelf`: `node scripts/real-clip/run.mjs https://…` (2026-12-23: 5 minutes to build, 3 to clip 10 chapters). Options: top of the file.
- `run.mjs`: copies the app to `~/ficshelf-cliptest`, applies `patch.json`, builds for the simulator, clips, prints the verdict, deletes the
  copy, its simulator and all story text (also after Ctrl+C or a failure; `--keep` doesn't).
- `app/`: the copy's extra parts. 4 chapters as "Clip a whole story", 4 continued later, 2 in the visible browser ("Clip the next chapters").
  Clip & next tapped by hand isn't covered. The count is checked before each press of Next. A lock, login or human check ends it.
- `pageText.ts`: the page's visible text in its boxes, by a script that shares nothing with Clip's capture; after every capture, and once more
  scrolled to the end at each step's last chapter (text drawn only when scrolled to). `compare.ts`: the verdict, for any site.
- The verdict has names, counts and box names; story text only with `--show`. `--outline` shows how the page is built, for G-4's made-up page.
- To check it without a Mac: copy the repo's files, `node scripts/real-clip/run.mjs --patch <copy>`, then tsc and `expo export` there.
- First find, before any real run: on readers built like WebNovel's the first chapter ended with the button's label ("NEXT CHAPTER"). The app now
  leaves a reader's own Next / Previous links out (`turnsPage` in `src/import/clip.ts`); the 62 checks before had missed it.

## Sites tried for real (G-5)
| Date | Site | Build | Result |
|---|---|---|---|
| 2026-12-25 | m.webnovel.com (Shadow Slave, chapter 1) | `45a330f`, the user's phone | **Fails**: nothing after the first chapter; the Clipping screen said "Reached the last chapter" (see below) |
| 2026-12-23 | m.webnovel.com | `548850f` | By hand: 10 in a row and 19 more, `README.md` end. Not run again with the tool since `turnsPage` |
| 2026-12-23 | global.novelpia.com/viewer/833813 | `4711650` | **OK**: 10 of 10 (4 fresh, 4 continued, 2 in the visible browser), nothing missing, repeated, added or misnamed. Next is a "Next Chapter" button; text in `div.viewer-contents`; titles as the site has them ("Ch.2 : #2 …"). The first look came before the text had loaded; the run waited for it |
| 2026-12-24 | global.novelpia.com/viewer/833813 | `91aa38a` | **OK** again, 10 of 10, after the capture, Next and runner changed; the app's own check: nothing odd |
| 2026-12-24 | global.novelpia.com/viewer/833813 | `bb7ff17` | **OK**, 10 of 10, 3 of them with another app in front |
| 2026-12-24 | www.wuxiaworld.com (Battle Through the Heavens) | `bb7ff17` | **OK**, 10 of 10, 3 of them with another app in front (95 s) |
| 2026-12-24 | parahumans.wordpress.com (Worm) | `91aa38a` | **OK**, 10 of 10, "Interlude 1" and a new part included |
| 2026-12-24 | etc.usf.edu/lit2go (Alice) | `91aa38a` | **OK**, 10 of 10 |
| 2026-12-24 | unsongbook.com | `91aa38a` | 10 of 10 whole. The verdict said NOT OK for 3 paragraphs of chapter 5 again in the interlude after it: they stand on the site's page too. Chapter 5 is really 11,107 words; its comments stayed out |

### WebNovel, "Reached the last chapter" after chapter 1 (2026-12-25, open)
No lock was seen (that has its own message). It's said in three places of `autoClip.ts`: no usable Next and scrolling brought nothing; new text taken for no
chapter (`book.continues` in another place: title and address stayed); new text that's no story text. `underPage` starting at chapter 1 with addresses like the
real ones passes. On variants of it, these five end with exactly that message: Next switched off until scrolled down; Next see-through until tapped; "Sign in to…" beside
Next (`nearby` → locked, dropped without a word); "Continue in the app" in place of Next; title and address staying on chapter 1. **Asked for**: "What Clip sees" of
that page from their phone, which tells the first four apart (a usable Next there means the fifth). No fix before that.

## Page patterns
Seen on a real site: Next puts the chapter below · title and address follow the scroll · headings without numbers · "Story Chapter N - Name"
titles · counts, adverts and pinned sign-in boxes between chapters.
On made-up pages only: chapters swapped in place · one page per chapter · chapters added by scrolling · a scroll box of its own ·
chapters in pieces · web components and frames · **one chapter over several pages** · **paragraphs filled in only when scrolled to** · **text that fades in, or is taken out again off screen** · **no usual Next** · **locked teasers**.
To look for: text in columns turned sideways · recycled paragraphs in a box whose size changes · Next that asks "are you sure" · adverts between two chapters.

### A first look without the Mac (`scripts/real-clip/browse.ts`, 2026-12-24)
The app's scripts and runner in the container's Chromium on live sites, up to 5 chapters each at reading pace, compared with the page. User, 2026-12-24: "try
finding some yourself, browse them and start clipping". It asks robots.txt first (rules for any agent and for Claude) and never gets past a refusal.
It isn't the app: only `run.mjs` makes a site count. Not for Novelpia.
- **Sites left alone**: Royal Road, Standard Ebooks and the Manifold readers (robots.txt says no to Claude); Scribble Hub, American Literature, rezendi.com
  (refuse the container's browser), Inkitt, Penana, Foxteller, NovelUpdates, Ridibooks and syosetu.org the same; Honeyfeed, FictionPress, Estar and Ranobes (rules name Claude); Wikisource from the container (429 for its shared address). Syosetu: said not to allow copying whole texts.
- What the first real sites showed, all fixed the same day: an error page (429) saved as a chapter (`siteError`, `onHttpError`); a patrons-only notice saved as one, as
  the site keeps its whole reader in an `<aside>` (`aSidebar`); a pop-up's 49 words saved as one (looked at again, then `MESSAGES.empty`); serials named after
  their first chapter ("Gestation 1.1" for Worm: `site`, `storyNamed`); author and site in the story's name (between bars); "Chapter 1 (continued)" taken for a new
  chapter; a run ending at a part with a name of its own (`sure`: the site calls it the next chapter, or only the last number goes one on); a blog's next post
  taken before the writer's "Next Chapter"; Russian "Дальше" not known; a landing page of headings and buttons saved (`thin`).

| Site (first look, 4 chapters, 2026-12-24) | Result |
|---|---|
| hpmor.com, unsongbook.com, parahumans.wordpress.com (Worm), etc.usf.edu/lit2go | whole |
| palewebserial.wordpress.com (Pale) | whole, by the writer's own Next; named after its first part ("Blood Run Cold"), the page says no better |
| literaturepage.com | whole, its pages joined; a few of the site's own lines stay in each page |
| ilibrary.ru (Russian) | whole; two of four chapters have the site's footer at the end |
| wanderinginn.com | chapter 1 whole; from the second on patrons only, where it now stops |
| **Platforms like WebNovel and Novelpia**: wuxiaworld.com, kakuyomu.jp (Japanese), author.today (Russian), tapas.io | whole, with the story's and chapters' own names |
| goodnovel.com | whole and in order; a few lines of its app advert stay |
| volarenovels.com, moonquill.com | nothing to clip at the links found (a home page; no text shown), and it says so |

### No usual Next (2026-12-24, made-up pages only)
Before: the run ended after one chapter as if the story were over. `otherWays()` in `nextScript.ts`, only when there's no Next, not even a disabled one, in this order:
- an element of no special kind that says Next and has the hand cursor (not in carousels);
- the chapter numbered one higher than this one (title, else h1 / h2): in a `<select>` of chapters, or a link in the same folder of the site whose label starts
  with the number, also in a chapter list that is closed as a whole;
- an arrow without a label, no bigger than a button, to the address one number on.
A next chapter with a price or a lock is never pressed; the run says it's locked, once the chapter before it is saved.

### Locked teasers (2026-12-24, made-up pages only)
Before: two paragraphs and "for members only" were saved as a chapter. `LOCKED_TEXT_PATTERN` knows more notices, always with "this chapter" or the like in them:
stories have rooms "for members only" too, and sites ask to log in for comments (`tests/next-ways.test.ts` has both lists).

### Text that fades in, or leaves the page off screen (2026-12-24, made-up pages only)
Before: 6 and 10 of 30 paragraphs were saved, without a word (see-through text was taken for decoys).
- `fill()` also goes down to see-through paragraphs side by side; ones that stay see-through are decoys and stay out.
- `gather()`: a page with room for far more text than it holds is walked down (at most 7 s) and what each place shows is put together in order; a stretch that
  doesn't join up counts as not loaded (warning, `MESSAGES.blank`).

### One chapter over several pages (2026-12-23, made-up pages only)
Before: with "Next page" beside "Next chapter" the run went to the next chapter and lost the rest without a word; with one Next, every page became a chapter.
- `src/import/chapterPages.ts`: a page goes on with the chapter saved last when the chapter's number is the same **and** the title ("Page 2 of 3") or the
  address (`?page=2`, `/page/2`, `_2.html`, `/2`) says so. `?page=2` alone proves nothing: on some sites it is chapter 2. "(2/3)" is the writer's.
- `nextScript.ts`: "Next page" (or an address one page on) comes before "Next chapter", never in comments; `page: true` tells the runner.
- `ImportedBook.nextPage` → `extendClip(key, book, url)`: the text joins the chapter, `clip.lastUrl` is the page read last (`urls` keeps the first). A run asked for
  N chapters goes on to the end of the Nth. In the browser a further page is added without the preview.

### Paragraphs filled in only when scrolled to (2026-12-23, made-up pages only)
Before: only what was near the top was saved (9 of 30 paragraphs), without a word.
- `clipScript.ts` `fill()`: three or more empty paragraphs side by side, a line high: goes down to them one by one (at most 5 s), then back. Ones that never
  fill are gaps. Still empty after a second try: the clip has a warning, and a run waits for the user (`MESSAGES.blank`).

## Limits (said to the user)
Text drawn as pictures or canvas, sites that refuse the app, frames from other sites. Locks, logins and human checks stop and wait.
Some sites' terms don't allow copying: the user's call.

## Acceptance
- [ ] G-A1 Five different sites the user reads, 10 chapters each, nothing missing, repeated or misnamed.
- [ ] G-A2 On a site that can't be clipped, the message says why.

## Open
Links from the user: one free chapter per site, with 10 free ones after it. Novelpia (2026-12-23): `https://global.novelpia.com/viewer/833813` (episode 1).
Run 2026-12-23. Runs go through the app on the Mac, never a browser in the container (`p-clip2.md` OQ-AC-6).
