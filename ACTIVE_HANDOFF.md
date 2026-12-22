# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-22 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: `b7baaa3` clipping by scrolling (**not on the phone yet**, T1, no prebuild). Before it, all
2026-12-22: `f978d3f` pictures and creators' styles (on the phone), `4b33bf5` EPUB
export, `e99452d` search across sites, `d8fd2dc` AO3 replies, `9e447d4` rest of P6.

## State
- **On the phone since 2026-12-22**: a Release build at `f978d3f`, installed over the old copy from the
  user's Mac through Remote Control (opens and keeps running; nothing in it tried by the user yet).
  The free profile was made 2026-12-21 and lasts 7 days: reinstall by about 2026-12-28. Nothing half-done.
- **Clipping m.webnovel.com stopped after chapter 1** (user, 2026-12-22): `b7baaa3` reads on by scrolling where
  there's no Next (`docs/clipping/README.md` §4c). The site was never seen from here, so the cause is the
  likely one, not a confirmed one.
- **What the user chose to build** (2026-12-22, `docs/history.md`), all done, tests and headless
  Chromium only: replies to AO3 comments in the app and new chapters noticed in the AO3 lists
  (`docs/ao3.md`); Search → All (POL-1); Export as EPUB (IMPX-1, EPUBCheck clean); pictures saved with
  AO3 downloads (POL-4) and creators' styles in the reader (POL-3) (`docs/polish_extras.md`).
- **Rest of P6** (user, 2026-12-22: "keep working on this"; `docs/ao3.md` §6 "as built"): kudos,
  Subscribe, comments, bookmark form, Mark for later, the user's lists as cards, sync into Follows /
  Favorites. Checked against otwarchive's source and synthetic pages only: **nothing was ever posted
  to AO3**, and it all depends on the login working on the phone.
- **Reliability pass** (user, 2026-12-21: "improve everything by 100000000x"; `docs/reader.md` EP-7,
  `docs/library_updates.md` §10.4, `docs/database_schema.md` §10.6): leaving the reader before a chapter
  loads keeps the saved place; Cancel / Remove download really stop it; a restored backup brings the
  newer reading place; one damaged record costs only itself; very deep pages import; the cover's line
  stays off the title. No new features, no stored-data change. Installed, not tried yet.
- **P6 started** at the user's request ("Build ao3 login", 2026-11-01; recorded in
  `docs/history.md`, answers OQ-2 for AO3). Built, tests and headless Chromium only; installed
  2026-12-21, **login not tried yet**:
  - More → **AO3 account** (also in the classic Account tab under "Other accounts"):
    `src/app/account/[source].tsx`. Logged out: Log in, Request an invitation. Logged in:
    username, Log out, the user's AO3 pages (dashboard, subscriptions, bookmarks, history,
    Marked for Later, inbox) opened logged in; a tapped work there opens in FicShelf.
  - `src/app/signin/[source].tsx`: AO3's own login page in a visible WebView (shared cookies,
    desktop Safari UA, no desktop content mode). The app never fills in or reads the form; once
    the page header greets a user, `GET /` natively confirms (retried once after 2 s), then the
    screen closes. Logout: `POST /users/logout` (fresh token), then the WebView (its own logout
    form if it still greets the user), then one more native check.
  - Session: `src/sources/ao3/session.ts` (kv `session:ao3` = username + checkedAt only), fed by
    every AO3 page `ao3Fetch` sees (`noteAo3Page`; `/users/login` or `/lost_cookie` redirects and
    visitor headers mean logged out). Restricted works: "Log in to AO3" button, retries by itself
    after login; works seen locked in listings are fetched once logged in.
- **Rotation in page mode** (user, 2026-11-05: two pages at once after landscape → portrait, and a
  swipe then jumped to the chapter's start; `docs/reader.md` EP-6): one column per screen
  (`column-count:1`), no zoom (viewport + native scroll off in page mode), the kept place
  re-applied once a rotation settles and never re-measured mid-rotation. Tests + headless
  Chromium; **WebKit / phone not checked**.
- **Page mode reopens on the page left** (user, 2026-11-02: "the specific page i left on isnt what
  is saved"; `docs/reader.md` EP-4 / EP-5): the saved place is now a place in the chapter's text
  (the current page's first character), found again whatever the page count; kept through Aa,
  resize, pictures and the layout settling; the chapter left on its last page reopens there.
  Tests + a headless Chromium run; **not yet on the phone**. Same stored number, no migration.
- Still awaiting the user's phone reports on P-UI1 (Kindle look), EPUB reading EP-1..3,
  P-CLIP3 (BG-A1..A5) and P-CLIP2 (AC-A1..A6).
- Checks at `b7baaa3`: tsc clean · jest **85 suites, 1454 passed**, no todo · import corpus 305 · lint clean
  (`check-keys: ok`) · iOS export bundles (~5.5 MB hbc) · clip-check **47/47** · expo-doctor 21/21 (last run
  2026-10-27).

## Next immediate task
**First**: install `b7baaa3` (ask before installing on the phone from here) and have the user clip the WebNovel
story again (story ⋯ → Clip new chapters in the background, or the browser's ⋯). If it still stops: open the
chapter in FicShelf's browser → ⋯ → **What Clip sees**, paste the report. It says which Next controls there
are, and what scrolling brought. Paid chapters are meant to stop it.
0. Ask the user to check, with the same install: open a story, go back while it's still loading (or in
   airplane mode), open it again → the same place; Cancel a FanFiction.net download → it stops. And page mode: rotate to landscape and
   back a few times (one page, same words, a swipe turns one page); leave a chapter mid-way
   (and once on its last page), close the reader or the app, reopen → the same page. If it's still
   off, ask which story / chapter and whether they changed Aa or rotated; `docs/reader.md` EP-4.
1. Ask the user to try AO3 login (installed): AO3L-A1 (log in → username shows in More),
   AO3L-A2 (a restricted work opens and downloads), AO3L-A5 (log out → More says Not signed in;
   then a restricted work asks to log in again). Risks to watch: the WebView's cookie reaching
   native requests (the screen then says "FicShelf's own requests don't carry the login yet"),
   Cloudflare checks on AO3's login page, AO3's logged-in markup differing from otwarchive's source
   (`parseGreeting`, `SESSION_SCRIPT`). If login fails, ask what the screen said.
2. Ask them to try, once logged in (AO3L-A3, A4): Kudos on a story they like, Subscribe (it shows under
   AO3 → Subscriptions), a comment and a reply, Marked for Later, Sync subscriptions and bookmarks. If
   something says AO3 "didn't say whether …", compare what AO3's page really shows with `parseAnswer` /
   `docs/ao3.md` "as built". Without a login: Search → All; a story's ⋯ → Export as EPUB → Books; an AO3
   work with pictures downloaded, then airplane mode; the reader's ⋯ → Show the creator's style.
3. Phone reports on the Kindle look / EPUB / clipping come first whenever they arrive
   (`docs/ui_rules.md` §3a acceptance, `docs/reader.md` EP-A, `docs/clipping/*`).
4. Wattpad (P4 / P7) stays on hold until the user says clipping is perfect.

## If the user just says "continue" or "build the next phase"
- Phone results → fix those first.
- P6 is built, and so are POL-1, 3, 4, 8 and IMPX-1. Left in P8: POL-2 (find on another site), POL-5
  (clean-up migration), POL-6 (updates by day), POL-7; in P-IMPORT-X: IMPX-2 `.ficshelf` full backup
  (prebuild), IMPX-3, IMPX-4. Other phases still need the user's choice (AskUserQuestion, recommended first): P8 polish
  (`docs/polish_extras.md`), P4 Wattpad (only once clipping is "perfect"; OQ-1), P-IMPORT-X /
  P-NOVELPIA (only on request).

## Files to read for it
- `docs/ao3.md` §6 (P6 spec, data / API details, policies, checklist with ticks), §6.3 / §10.9 rules.
- Code: `src/sources/ao3/{session,account,api,adapter,ui}.ts`, `src/sources/ao3/parsers/account.ts`,
  `src/net/ao3Signin.ts`, `src/app/signin/[source].tsx`, `src/app/account/[source].tsx`,
  `src/components/states.tsx`; tests `tests/ao3-session.test.ts`, `tests/ao3-signin-screen.test.tsx`,
  `tests/helpers/fakeAo3.ts` (records POST bodies and headers).
- `docs/user_and_install.md` for the install message.

## Install message template the user expects (T1)
`cd ~/ficshelf` → `git pull --autostash` → `npm install` → `xed ios` → check Personal Team and
Release scheme → Cmd+R with the phone on a cable → "install over the app; don't delete it first".
One command per code block (`docs/user_and_install.md` §2.2, §2.4).
