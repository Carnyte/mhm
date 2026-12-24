# FicShelf: a modern FanFiction.net and AO3 app

A from-scratch rebuild of the FanFiction.Net iPhone app, which hasn't been updated in about
two years, that now also reads **Archive of Our Own (AO3)**, **your own story files** (EPUB,
HTML, text, Markdown) and chapters **clipped from any other website**. It's built with Expo (React Native, TypeScript) and runs on iOS, iPadOS and
Android. It reads the **live** www.fanfiction.net and archiveofourown.org sites, and you can **log
in with your real FanFiction.net account**.

- Feature plan and the full feature checklist: [`PLAN.md`](PLAN.md)
- Unofficial app, not affiliated with FanFiction.Net, FictionPress, AO3 or the Organization for
  Transformative Works. Rename it in `app.json`.

## The look

FicShelf looks like a Kindle reading app by default (Settings → Appearance → Look; the earlier
look is there as **Classic**, and the What's new sheet offers the same choice once):

- **Four tabs**: Home, Library, Discover, More. Home opens on the story you're reading (cover,
  chapter, place in the story, time left in the chapter, Continue and Listen), then rows of covers
  for new chapters, stories clipping in the background and stories added recently.
- **Covers everywhere**: a story without a cover image gets a book cover made from its title and
  author (a cloth colour picked from the title, the site, the title in Literata).
- **Library**: a cover grid or a compact list, one row of filters (New, Downloaded, Unread, In
  progress, Finished, Collections, Follows, Favorites, Imported, Authors), one sort and one +.
- **Story page**: a large cover, one main button (Continue / Start reading / Read again), labelled
  icons (Listen, Download, Collection, Share and the site's own), the description folded to four
  lines, Contents in a sheet, Details as a list.
- **Reader**: the page fills the screen; a tap in the middle shows the controls, the left and right
  30% turn the page; a faint footer shows time left and the place in the story; Aa has White /
  Sepia / Green / Black pages, size, Literata / Georgia / System and pages or scroll, with every
  other setting one tap further in.
- **Page mode turns pages like a book app**: the page follows your finger, a flick turns exactly one
  page with a short slide, an edge tap turns at once; past a chapter's last page comes the next
  chapter, and turning back from its first page opens the previous chapter at its end.
- **Imported books keep their own chapter headings**: no invented "Chapter 2" when a book has a
  prologue, no second heading when a chapter opens with its own, and contents entries that are
  only file names ("index_split_003.html") or the book's name take the chapter's heading instead.
- One accent colour (FicShelf's navy) for buttons and links; Literata (SIL Open Font License,
  `assets/fonts`) for anything the book says; the phone's own font for controls. Light and dark.

The approved design is [`design/kindle-preview/index.html`](design/kindle-preview/index.html).

## How it talks to FanFiction.net

FanFiction.net has no public API, and plain HTTP requests are blocked by Cloudflare
(`403 cf-mitigated: challenge`). The app runs a hidden WebView on `www.fanfiction.net`. That's a
real browser engine, so Cloudflare's check passes like it does in Safari. Every request is a
same-origin `fetch()` from inside that page, and the HTML comes back to typed TypeScript parsers.
If Cloudflare ever wants a human, the same WebView slides up so you can tick
"Verify you are human" once.

Every WebView that loads the site identifies as desktop Safari, the same way an iPad does. With
the iPhone's default WebView identity, FanFiction.net redirects pages such as `/login.php` to
its mobile site, m.fanfiction.net. The mobile site has no login page (it's a 404), and the
redirect makes the app's requests fail with "Load failed".

Logging in uses the site's own steps (`/login.php` state token →
`/api/ajax_captcha_preverify.php` → form post). When a captcha is needed, or you want
Google / Facebook / X / Amazon / Microsoft / FictionPress sign-in, the real login page opens in an
in-app browser that shares the same cookie store. Follow / favourite and reviews use the site's
own AJAX endpoints (`/api/ajax_subs.php`, `/api/ajax_review.php`).

## AO3 (Archive of Our Own)

AO3 is on by default (a one-time "What's new" sheet explains it; switch it off under Settings →
Sources). Browse and Search get site chips (FanFiction.net · AO3); FanFiction.net's screens are
unchanged behind its chip.

- **Browse:** the 11 media → a medium's fandoms (A–Z, filter, counts; the list is cached for a
  week) → a tag's works with a filter sheet built from AO3's own filters (sort, rating, warnings,
  categories, complete, crossovers, length, language, and the page's top characters,
  relationships and tags to include or exclude). Pin fandoms to Browse.
- **Search everywhere:** "All" in Search looks in your library, FanFiction.net and AO3 together (one
  request to each site, when you press search); each site's own search keeps its filters.
- **Search:** AO3's work search (any field, title, creators, fandoms with AO3's suggestions,
  characters, relationships, additional tags, rating, warnings, categories, complete,
  crossovers, single chapter, length, language, sort). Pasted AO3 links (works, chapters, tags,
  series, creators, the ao3.org mirrors) open in the app; a typed number asks "FanFiction.net or
  AO3?".
- **Story page:** tags grouped by kind, a ⚠ warnings line, the series with previous / next work,
  co-creators, Anonymous and orphan_account, AO3's stats (words, chapters n/?, kudos, hits,
  bookmarks, comments, dates) and the chapter list with posting dates.
- **Reader:** one chapter per request (`/works/ID/chapters/CID?view_adult=true`), sanitized;
  the author's notes and end notes are boxes you can fold (tap their label, or fold them all in
  Settings → Sources). A creator's own style
  (text messages, letters) can be switched on per work in the reader's ⋯ menu. Links to other AO3 works, tags and creators open
  in the app.
- **Offline:** Download uses AO3's official HTML download, from exactly the link the work page
  gives (never a URL the app makes up): the whole work in one request, served from Cloudflare's
  cache, cut into chapters as they're saved. If that fails, the full-work page is used. A
  download is only fetched again when AO3's version stamp (`updated_at`) changes.
- **Audiobook:** works like FanFiction.net stories; "skip the author's notes" uses the notes
  boxes as the exact boundary.
- **Pictures** in a work are saved with a download you start, so they show offline (Settings →
  Sources to turn off; 5 MB each at most).
- **Updates:** works in your library are checked with one AO3 search per 20 works (`id:(…)`),
  5 s apart in the background, then `/navigate` for any the search didn't return. You're only
  alerted when a work gains chapters; any other edit just refreshes its download quietly. When
  chapters are reordered or deleted, reading progress, downloads, bookmarks and the listening
  position move with their chapter.
- **Adult works:** every work request skips AO3's own notice (`view_adult=true`), and FicShelf
  asks before showing a Mature, Explicit or Not Rated work the first time ("Always show" turns
  that off in Settings → Sources).
- **Your AO3 account** (optional): log in on AO3's own page (More → AO3 account; FicShelf never sees
  the password) to open works only members can see. Leave kudos (as a visitor too), subscribe,
  bookmark, mark for later, and read, write and answer comments. Marked for Later, bookmarks and history show
  as story cards; Sync turns subscriptions into Follows and bookmarks into Favorites. Everything that
  posts to AO3 is a tap of yours, sent once, and shows AO3's own answer.
- **Not yet:** AO3's inbox (it opens AO3's page, logged in).

How it talks to AO3: plain native requests (AO3 allows non-commercial bots and apps that don't
host or paywall its works), one at a time, at least 1.5 s apart (5 s for background checks),
pausing when AO3 answers 429 / Retry-After, with AO3-specific Cloudflare challenge detection
(every AO3 page loads Cloudflare's passive script, so FanFiction.net's check would misfire). It
never follows Cloudflare's hidden `/cdn-cgi/` links, never asks the download host for a restricted
work, and doesn't send hit counts. The code is in `src/sources/ao3/` and `src/app/ao3/`.

## Export as EPUB

In a story's ⋯ menu, for any story on this device (imported, clipped or downloaded): a book file for
Books, a Kindle app or a backup, with a table of contents, the cover and pictures the device has, and
where the story came from. Only what's saved goes in; a download with chapters missing says so first.

## Imported files (EPUB, HTML, text, Markdown)

Library → **+** → **Import a file** (several at once), or share a file to FicShelf from Files,
Safari or Mail ("Open in FicShelf": this needs the iOS document types, so a Mac build needs
`npx expo prebuild -p ios` once more; see INSTALL.md).

- **What it reads:** EPUBs from AO3, FicHub, FanFicFare, Calibre or anywhere else (tables of
  contents, AO3's split files, notes, tags, covers and pictures); HTML (AO3 downloads and saved
  work pages, saved FanFiction.net pages, FanFicFare / FicHub HTML, and any other page cleaned up
  the way Safari's Reader does it: menus, sidebars, comments and footers dropped); plain text
  (chapter headings found, hard-wrapped lines joined); Markdown. PDF, Kindle (MOBI, AZW3) and
  Word files get a message saying what to use instead.
- **Before importing:** a preview with the cover, title and author (both editable), chapters,
  words, tags, where the file came from ("This EPUB came from AO3 work 25253053") and anything
  odd, with a progress bar while a long book is read.
- **Linking:** a file from AO3 or FanFiction.net can become that story in your library, with the
  file's chapters downloaded: updates, comments and its page work as for any downloaded story,
  and an existing copy keeps its progress, bookmarks and collections. FicShelf asks the site once
  for the story's details (AO3's spacing applies). Or keep it as a local story.
- **Local stories** live on the **Imported** shelf and work like downloaded stories: collections,
  bookmarks, Continue reading, the reader and the audiobook, all offline. They're never checked
  for updates. Importing the same story again (same story page, same book id or same file)
  offers **Replace** (your place and bookmarks follow their chapters) or **Keep both**.
- **Safety:** imported files are untrusted. Their HTML goes through the allowlist sanitizer; the
  reader shows it on a blank page with a Content-Security-Policy (pictures only as data: URIs,
  only the reader's own scripts); names inside a zip are never used as file names; inputs over
  100 MB, archives over 200 MB unpacked and pictures over 5 MB are refused.
- **Storage:** chapters are saved like downloads; the original file (Settings → Imported files →
  Keep original files), the cover and pictures go to `Documents/imports/<story>/`, recorded by
  paths relative to Documents. Imported stories exist only on the device: Settings → Back up library keeps a copy of them.

The code is in `src/import/` (parsing, pure TypeScript), `src/features/imports.ts` and
`importFiles.ts` (storing), `src/sources/local/` and `src/app/import.tsx`.

### Clip a whole story in the background

For sites FicShelf doesn't read itself. Library → **+** → **Clip a whole story**, paste the address
of the story's first chapter (or any chapter to start from) and tap **Clip the whole story**. The
story appears under Imported and fills in by itself while you read or browse: FicShelf clips the
page in a hidden browser, waits a reader's while (Settings → Clipping), presses the site's Next and
goes on, to the last chapter it can find.

- **When the site needs you** (a login, a locked or paid chapter, an "are you human" check), a
  banner says so; tap it and the page slides up. Log in, unlock or finish the check there yourself,
  tap **Continue**, and clipping goes on. FicShelf never buys, unlocks or solves anything for you.
  Logins are shared with FicShelf's browser.
- **It runs while FicShelf is open,** on any screen. iPhones pause apps that aren't on screen, so it
  waits when you leave or lock the phone and goes on by itself when you come back, even after the
  app was closed (from the story's last clipped chapter).
- **Library → + → Clipping in the background** (also Settings → Clipping) lists every story being
  clipped, one at a time in order, with how many chapters each saved, Pause, Continue and Stop. A
  story being clipped says so on its page. A clipped story's ⋯ menu has **Clip new chapters in the
  background**, and FicShelf's browser has **Clip the rest in the background** on its ⋯.
- A job ends at the last chapter, at a page already clipped, or when the next page names another
  story. Everything saved stays saved; pasting a chapter clipped before goes on with that story.

### Clip this page (any website)

For a page at a time. Library → **+** → **Clip from a web page**, paste the
chapter's address (or open a link to another site from **Open link**), and the page opens in
FicShelf's browser. Log in there if the site needs it; once the chapter shows, tap **Clip**.

- **What it keeps:** what the page shows, cleaned up like an imported web page (menus, sidebars,
  comments and footers dropped), as text only: no pictures, and links become plain text. Text the
  page hides (anti-copy decoys, closed menus) is left out; folded sections stay. Text a site draws
  with web components (shadow roots) or puts in a frame of its own is included. The page itself is
  never kept, and its scripts, inline data, form fields and tokens never leave it.
- **Before saving:** a preview with the story and chapter titles (editable), words and first lines;
  save as a **new story** or as the **next chapter** of a story clipped before (the default when
  you came from that story, or when it's the site's only clipped story). Clipping the same page
  again warns first. A page with several chapter headings can be kept as one chapter.
- **Clip & next:** once a story is being clipped, the button reads **Clip & next**: one tap clips
  the chapter, saves it (Save & next chapter in the preview) and presses the site's own **Next**,
  then waits for the next chapter to show. With **Next time, save without asking** (in the preview,
  or Settings → Clipping) it skips the preview unless something looks odd (a page clipped before, a
  warning, several chapters, another story's name). **Clip only** is on the ⋯ next to it.
- **Clip the next chapters:** from that ⋯, or the story's ⋯ menu. Pick how many (5, 10, 25, 50 or
  "until the end", at most 200 a run); FicShelf clips the page, waits a reader's while (Settings →
  Clipping → Auto-clip pace: Gentle 20–40 s, Normal 8–15 s, Quick 4–7 s; never under 4 s), presses
  Next, waits for the next chapter (a new address, or new text on readers that swap it in place)
  and goes on. A banner shows "Clipping chapter 7 of 20", with **Pause** and **Stop**; the screen
  stays on; leaving the app or the page pauses it. It **stops and waits for you** (Continue or Stop)
  at a chapter that looks locked or needs a login, an "are you human" check, a page on another
  site, two empty pages, a page clipped before, a different story, a page with several chapters
  (shown in the preview), the last chapter it can find, or three errors in a row. FicShelf never
  clicks anything that buys, unlocks or subscribes and never solves or gets around a check: you do
  that on the page, then tap Continue. Everything saved stays saved. Some sites' terms don't allow
  copying or automated reading: it's your call.
- **What Clip sees** (on the ⋯) copies a short report of how FicShelf reads the page (sizes, the
  Next buttons it found and their scores, lock and bot-check signals), without the story's text,
  to paste into a message when a site doesn't clip right.
- The story's ⋯ menu has **Clip next chapter** (the last clipped page, in FicShelf's browser),
  **Clip the next chapters…**, **Remove last chapter** (a wrong clip; your place moves back) and
  **Open on <site>**; the last chapter ends with **Clip next chapter** too.
- **The story page** shows new clipped chapters as soon as they're saved, even while it's open
  underneath the browser; pull it down to load any story again.
- **Afterwards** a clipped story is an imported story: Imported shelf, offline reader, audiobook,
  bookmarks and collections. It stays on the phone; Settings → Back up library keeps a copy.
- **The browser:** any secure (https) page, with the site's own login and cookies (kept apart from
  FanFiction.net's). Plain http pages open in Safari instead (allowing them would need a rebuild).
  Links to FanFiction.net and AO3 stories open in the app, and Clip is replaced by **Open in
  FicShelf** on FanFiction.net, AO3 and Wattpad pages. Mail, phone and app links ask first.
  A one-time notice says what clipping means (some sites' terms don't allow copying).
- **From Safari:** Library → **+** → **Send links from Safari** shows how to add an "Open in
  FicShelf" Shortcut to the share sheet, or a bookmark that does the same.

The code is in `src/app/web.tsx` (the browser), `src/net/webPolicy.ts` (what it opens),
`src/net/clipScript.ts` (the capture in the page), `src/net/nextScript.ts` (finding and pressing
the site's Next), `src/import/clip.ts` (page → book), `src/features/clips.ts` (new story, next
chapter, undo) and `src/features/autoClip.ts` (Clip the next chapters).

## Audiobook

Any story can be read aloud with the phone's own voices: tap **Listen** on a story, or the
headphones button in the reader. It keeps going with the screen locked, carries on into the
next chapter, has a sleep timer, and shows on the lock screen and in Control Center. Apple's free
**Premium** and **Enhanced** voices sound much more natural than the default ones. Download one
under iOS Settings → Accessibility → Read & Speak → Voices, and the app picks it automatically.
Voices that other apps add to iOS (for example the free, offline **Piper – Neural TTS** app) show
up at the top of the player's voice list, marked **Add-on**. It pauses between paragraphs, and
longer after chapter titles and at scene breaks, and starts each chapter after the author's notes
(summary, disclaimer, A/N) unless you turn that off. The code is in `src/audio/`.

## Install it on your phone

**Step-by-step guide for non-developers: [`INSTALL.md`](INSTALL.md).** In short:

- **iPhone, no Mac** (paid Apple Developer membership): `eas device:create` to register the phone,
  then `eas build --platform ios --profile preview` and install from the link.
- **iPhone + Mac, free Apple ID**: `npx expo prebuild -p ios`, sign with your Personal Team in
  Xcode and run a Release build (reinstall every 7 days).
- **Android**: `eas build --platform android --profile preview` gives an APK.

**Updating an installed copy:** before installing a build that changes how the library is stored
(the multi-source update is the first), use Settings → Back up library and keep the file. The
update converts the library in one step, keeps a copy of the old database
(`ficshelf-pre-v2.db`, shown under Settings → Library & storage) and can still restore older
backup files. An older build installed afterwards can't show the converted library; nothing is
lost, and what you do in the older build is merged back when the newer build starts.

Use the `preview` profile for a normal standalone app. `development` builds need a dev server
(`npx expo start --dev-client`) and are only for working on the code. Expo Go can't run this app
because it uses native modules (WebView, SQLite, notifications, background tasks).

## Project layout

```
src/app/            screens (Expo Router): tabs, story, reader, search, library, account…
src/net/            WebView bridge (BridgeHost.tsx), challenge handling, image loading, the polite HTTP
                    client for other sites (http.ts: per-host queue, gaps, Retry-After) and bot-check detection
src/ffn/            URL builders, constants, HTML parsers, form replay, typed API client
src/state/          library / progress / settings / session stores (persisted to SQLite)
src/sources/        the site layer: story keys ('ffn:123', 'ao3:5', 'local:…'), the Source contract and
                    registry (resolveLink), each site's adapter and UI slots: ffn/, ao3/ (api, adapter,
                    parsers, URLs, constants), local/ (imported files, device only), Wattpad link
                    parsing; chapter remapping (remap.ts)
src/import/         file import: EPUB / HTML / TXT / Markdown → a sanitized book (zip reading with size
                    caps, encodings, reader-mode cleanup with Readability) and clipped pages (clip.ts);
                    pure TypeScript
src/app/ao3/        AO3 screens: a medium's fandoms, works (tag listings and search results), series, creators
src/html/           shared HTML helpers (dom.ts) and the allowlist sanitizer for other sites' HTML
src/db/             SQLite key-value + chapter store, and the storage migrations (db/migrations)
src/features/       chapter loading, downloads, update checks + notifications, chapter ids (remapping),
                    shared story actions, imports (storing / linking / replacing / deleting imported
                    files, their folders, the file picker)
src/reader/         reader HTML/CSS/JS template (themes, paging, read-aloud highlight, find)
src/audio/          audiobook player: text segments, speech engine, background audio, voices
src/components/     UI kit, story card, filter sheets, site chips, tag groups, What's new, AO3 browse / search /
                    adult-content gate (components/ao3), profile view, reader settings
tests/              Jest tests, synthetic HTML fixtures (fixtures/ao3: AO3 page markup with lorem ipsum text)
                    and a synthetic v1 library (fixtures/v1-library.ts)
design/             kindle-preview/index.html (the approved Kindle-style preview: the spec for the next phase)
scripts/            web-shots.cjs (phone-sized screenshots of the web build), live-check.ts (parsers vs the live sites; `-- --source ao3` for AO3), clip-check.ts (the
                    Clip capture script in headless Chromium on synthetic pages), synthesize-fixture.ts
                    (a saved AO3 page → a fixture with the authors' words replaced), dev-proxy.ts (web dev
                    harness: FFN bridge + /http), check-keys.ts (part of `npm run lint`: no bare numeric story
                    ids in shared code)
```

## Verification

Checks run while building this (October 2026):

| Check | Result |
|---|---|
| `npm test`: parsers, URL builders, form replay, challenge detection, bridge retry and mobile-redirect handling, audiobook segmentation, player engine, voices and background-audio session, story keys and routes, library state, backups, the storage v2 migration on real SQLite (`node:sqlite`), the source registry and link parsing (FanFiction.net, AO3, Wattpad), the FanFiction.net adapter and its menus (labels unchanged), the polite HTTP client, bot-check detection, the HTML sanitizer, image loading and chapter remapping; AO3: parsers on synthetic fixtures, request URLs, the adapter (view_adult, refusals, listings, the fandom cache), the official download (link copied, never built; not for restricted works), batched update checks (45 works = 3 searches), chapter-id remapping, the FFN 3171550 / AO3 3171550 key collision, AO3's slots and the settings change that turns AO3 on; stale chapter ids (a chapter inserted, deleted or moved: the right chapter fetched, saved and recorded), shortened chapter titles, per-site check times, background budgets and back-off, the adult gate on every way into a work, per-site hidden fandoms and recent searches; file import: EPUBs built in the tests (AO3/Calibre split files, FicHub, FanFicFare, hostile, zip-slip, zip bomb, DRM), HTML (AO3, saved pages, reader-mode cleanup), text and Markdown, encodings; storing imports (files by relative path, duplicates, Replace keeping progress, linking into an AO3 story, failures leaving nothing), deleting, the launch sweep, "Open in" routing, the local source never touching the network, backups without imported stories, the reader's CSP and pictures, the audiobook offline, the import screen (Open in, a PDF, several files); the import corpus (every case the import reviews turned up, rebuilt from synthetic text, with its right result, its warnings and its time); Clip: the browser's rules (FanFiction.net mode decides exactly as before; open mode refuses http, scripts and local URLs, asks before other apps), cookies only from fanfiction.net, the capture script on jsdom pages, clipped pages to books (text only, site names off titles, tokens off addresses), new story / next chapter / undo / duplicates / backups, the browser screen (nonce, host, timeout, notice, preview, deep links); automatic clipping: the Next finder on jsdom pages (rel=next, buttons in many languages, never a disabled, hidden or buy / unlock control, comment pagers, lock notices, bot checks), the auto-clip runner on a fake site (pace, cap, every stop rule, Pause / Continue / Stop, the app leaving the screen, one-address readers), Clip & next and quick saves, the run banner, "What Clip sees" without story text, pages that still show chapters the story has (only the new one is clipped); reading stats (honest time and words, streaks), searching inside every saved story, the backup reminder; finding a story on another site and bringing the reading place over; new chapters by day; the full backup (everything back on an empty phone byte for byte, nothing overwritten on one in use, damaged and hostile files); the Look switch (Kindle-style / Classic), the Kindle-style colours (contrast in light and dark), the reader's embedded Literata, generated covers (colour from the title as in the preview, all nine colours, Kindle-style look only), the tab set per look, Home's rows (only non-empty, Continue at the right place, the empty-library welcome), the Kindle-style Library (filter chips, sort, grid / list, search, every classic shelf reachable), the Kindle-style story page (one main button, the site's own actions kept, Contents sheet, Details), the Kindle-style reader (hidden controls, tap zones, footer, Aa, scrubber, the heading said once; classic unchanged), Kindle-style Discover and More (every browse mode, everything the Account tab had), Kindle-style as the default with Classic one tap away, What's new 5; page mode as real page turns (jsdom: one page per flick, follows the finger, next / previous chapter at the ends), imported books' own chapter headings, file-name and book-name chapter titles; AO3 login: the session read from every page's header (never from a work's text), the sign-in page trusted only from AO3's host and never touching the form, a fresh token before the logout POST, logout of native requests and the WebView, locked works fetched once logged in, no work or chapter page in background checks, "Log in to AO3" on restricted works with a retry once logged in; page mode saving a place in the text (the same words come back with another page count, after Aa, after the layout settles; the last page left reopens there; one page per screen after rotating, turns from the kept place) | 1589 / 1589 pass |
| `npm run live-check -- --source ao3`: the AO3 parsers against **live** archiveofourown.org (5 requests, 3 s apart) | 5 / 5 pass: work page with chapter index and download link, /navigate, id search, official download (HEAD, served from Cloudflare's cache), /media. A further 9 requests checked a filtered tag listing, search results, the HTML download split into 17 chapters, a series, a creator's works, a chapter page and fandom suggestions (two of them first answered AO3's transient 525 error, shown as "AO3 is busy") |
| `npm run live-check`: the app's own bridge script in Chromium against **live** fanfiction.net | 17 / 17 pass: fandom lists, story list + 17 filters, chapter page, reviews, author profile, all 4 search types, crossovers, Just In, communities, forums + threads, beta readers, login form, captcha pre-check endpoint, cover images |
| An imported story's reader page (built by the app, with its CSP) in headless Chromium | the reader's own scripts run (progress, ready, note toggles, read-aloud blocks, settings applied from outside); a script and an event handler planted past the sanitizer are refused; the book's picture loads from its data: URI; a footnote link jumps on the page; a web link goes to the app |
| `npx tsx scripts/clip-check.ts`: the Clip capture script in headless Chromium on synthetic pages, then the app's page-to-book step; then "Clip the next chapters" and background runs with the real scripts on three synthetic sites served by the check | 39 / 39 pass: waits for text a script adds later and sends a page that never settles after about 4 s; drops decoys hidden by display, visibility, opacity and content-visibility; keeps display:contents, a visible child of a hidden box and folded details; no ticket, token, form value, link address or picture address leaves the page; the live page unchanged; title, chapter and stored address cleaned; a reader that swaps chapters in place saves 3 and stops at its locked episode (never its comment pager or "Unlock"), a rel=next site saves 3 and stops at its last chapter, a run stops at its size, a bot-check page stops a run after 2; background runs make the story from the first page and wait at the locked episode, or finish by themselves at the last chapter; a web component's text and a frame's are kept without their hidden decoys |
| `npx tsc --noEmit` | clean |
| `npx eslint .` | clean |
| `npx expo export --platform ios` | bundles (4.8 MB Hermes bytecode); `--platform web` builds too |
| `npx expo-doctor` | 21 / 21 checks pass (dependencies on the SDK 57 patch versions; expo-modules-jsi 57.1.3, which compiles with Xcode 27 / Swift 6.4) |
| `npx expo prebuild -p ios` / `-p android` | native projects generate cleanly (deployment target iOS 16.4, scene life cycle on, no push entitlement, background audio on, no microphone permission; Info.plist has the EPUB / HTML / text / Markdown document types, the Markdown type declaration and no opening in place) |
| First install on a real iPhone (iOS 26, Xcode, free Apple ID) | builds and opens; login and search failed until the desktop user agent fix (October 2026) |
| The desktop user agent fix, the mobile-site redirect handling, login, search and the audiobook (background audio, lock screen) on the iPhone | "everything works" (October 6, 2026); the Piper "Lessac" voice works (October 7, 2026) |
| Web harness screenshots with live data | Browse, fandom directory, story list, story details and reader render correctly |

Not verified here, because this was built on Linux with no iPhone and no account:

- **Changes since October 7, 2026.** The Piper speed mapping, the blank-reader recovery, "skip
  author's notes", the storage upgrade, AO3 and file import have unit tests but haven't been
  reported on an iPhone yet. If something fails, Settings → Connection → **Connection details**
  copies a report to share.
- **Logging in with a real account.** The login form, the captcha pre-check endpoint and the
  login fields were checked against the live site, but a full login wasn't possible without
  credentials.
- **Pages behind a login** (Story/Author Alerts, Favorites, private messages). Their markup
  couldn't be inspected, so those parsers are adaptive and every one of those screens has an
  "Open on FanFiction.net" fallback that shows the real page with your session.
- After many automated requests, Cloudflare began challenging the headless test browser in the
  build sandbox. On a phone this is where the "Quick security check" sheet appears.

### Re-run the live check yourself

```bash
CHROMIUM_PATH=/path/to/chrome npm run live-check    # on headless Linux: xvfb-run -a npm run live-check
npm run live-check -- --source ao3                  # AO3: plain fetch, 5 requests, no browser needed
```

New AO3 test fixtures are made from saved pages with `npx tsx scripts/synthesize-fixture.ts
page.html tests/fixtures/ao3/name.html` (it keeps the markup and replaces the authors' words);
never commit a real page.

## Known limitations

- Full-chapter AI translation and the official app's AI writing tools used FictionPress's private
  service. Selected text can be translated and looked up through the iOS system menu.
- Audiobook: the official app's server "HD" voices ran on FictionPress's own servers. FicShelf
  uses the voices on your phone instead. On the lock screen, next and previous paragraph use
  the ±10 s buttons, because Expo's audio module doesn't expose next/previous track. In
  "play over other audio" mode iOS shows no lock screen controls.
- New-chapter checks run when the app opens and in iOS background windows while the app is
  suspended. There's no server push, because that needs FictionPress's push servers.
- Posting in forums, publishing stories and account settings use FanFiction.net's own pages in
  the in-app browser.
- AO3 login (More → AO3 account) happens on AO3's own page; FicShelf keeps the session cookie and
  never sees the password. Logged in, restricted works open and download like any other. Kudos,
  comments, subscriptions, AO3 bookmarks and library sync from inside the app aren't built yet
  (your AO3 pages open logged in from the AO3 account screen). Reading in the app doesn't add to a
  work's hit count. Creators' work skins (custom styling) aren't applied.
- Clip keeps text only (no pictures), from secure (https) pages. Automatic clipping finds a site's
  Next by its label (many languages), `rel=next` and its class; a site with an unlabelled icon
  button may need a "What Clip sees" report and a fix. It can't see
  text a page draws in a canvas, puts in a frame from another site or a closed shadow root, or
  loads only as you scroll within one chapter (scroll to the end first; whole chapters a reader adds as
  you scroll are read on by themselves). Background clipping runs only while FicShelf
  is open (iOS pauses apps off screen); a job that waits for you holds up the jobs after it until
  you deal with it or pause it. Hidden decoy text that a site moves off-screen or
  shrinks to nothing (rather than hiding) can come along as stray sentences. Some sites' sign-in
  with Google refuses embedded browsers: use email and password there.
- Imported and clipped stories exist only on the phone, and deleting the app erases them: Settings →
  Back up library puts them, whole, in one `.ficshelf` file to keep elsewhere ("Export as EPUB" does it
  for one story). Settings and logins aren't in a backup. There's no import from links to other
  sites, and Wattpad files are imported as local stories (their link is kept). Pictures on the web
  inside an imported page aren't shown (only the file's own pictures are).
