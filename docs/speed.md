# Speed, memory, stability

> Read before changing how the app starts, what it keeps in memory, or how often something is saved. Gone over on 2026-12-25 (user: "improve
> stability and memory usage, make speed and loading times … better", "swarm more agents"). Nothing of it was timed on an iPhone yet.

## Rules
- **Modules load when they're first used** (`metro.config.js`, `inlineRequires`). One that must register something at launch is named in `src/launch.ts`
  (player, update checks, session). A new module with a side effect as it loads belongs there too.
- Icons: `import Ionicons from '@expo/vector-icons/Ionicons'`. The package's root brings every family (about 2 MB of fonts and their tables).
- **A `local:` story's record is the truth** (`upsertStory`): what a screen hands in as the story changes nothing in it; changes go in `patch`. Before
  (up to `45a330f`): the reader wrote the record back as it was when the chapter opened; with a chapter clipped meanwhile, the next one clipped was
  saved under its number, over its text. Tests: `reader-place.test.tsx`, "a story that changes while it's being read".
- The reading place goes through `PlaceKeeper` (at most every 4 s; at once at a chapter's end, on leaving the app, on another screen coming on top; the
  chapter's cleanup records it itself). Each write stores the whole record: 260 to 420 KB for a story of 2000 to 3000 chapters.
- FanFiction.net's hidden browser (`bridge.browser`): made by the first request, or 1.5 s after launch when the library or a login has to do with the
  site (`usesFfn`, kv `ffnLogin`); `bridge.rest()` on iOS's memory warning. Each has a number, the WebView's key: a wish right after a rest is a new page.
- Caches have limits: pictures 16 million characters (`images.ts`), pages 60 (`useQuery.ts`); both go on a memory warning (`_layout.tsx`).
- SQLite: keys by their start are ranges, not `LIKE … ESCAPE` (no index); `OCTET_LENGTH`, not `LENGTH`, for sizes (the row's header knows it); at launch
  nothing may read the chapter table itself.
- Lists that can be long are FlatLists with memoised rows. Home and the Library stay under the reader and redraw at each change of any story.
- `ScreenGuard` around every screen of both navigators: a failing one shows "Try again".

- Clipping: a page that keeps every chapter grows without end, so page scripts must not read whole chapters (`innerText`) or search lists per paragraph;
  a fresh capture looks only at what's new (`newIn`). One look at 500 chapters: 1.0 s before, 0.36 s now (Chromium). When iOS closes the hidden page
  (`restarts`), a reader with one address for every chapter starts at its first: the run then waits (`MESSAGES.restarted`) instead of saving them again.

## Measured (container, 2026-12-25; no iPhone)
Web build, 200 stories, processor slowed down four times: 688 modules run at launch (1165 before), 8.3 MB of JavaScript memory (10.1), Home shown after 0.76 s
(0.82; medians of 7). iOS export: fonts and pictures 1.6 MB (5.2), code 5.6 MB (5.8). Dropping unfinished imports at launch, 20,000 chapters: 9 ms (683).

## Left
- Readers where Next changes the address at once and adds the chapter below: each capture takes the whole page and compares it with every chapter saved (4 s
  at 100 chapters in the container, 13 s at 200). The fix changes the wait after Next (`waitForNext`), so it needs the real test on the Mac.
- Paragraphs each in a box of its own (`<div><div><p>`): a chapter added below isn't noticed (`allText` counts boxes over 400 characters, `boxOf` in
  `readOnScript.ts` gives each its own), and a run ends with "The next chapter didn't load". Made-up page only.
- One WebView for all chapters of a story (about a third off a chapter turn in Chromium). A late message of the page before would be recorded for the new
  chapter: each message has to name its chapter first. Try on the phone.
- Classic look: the story page draws every chapter (3 views each). Library → Authors draws every author.
