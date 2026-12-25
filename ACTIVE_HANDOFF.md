# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-25 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: "Don't clip chapters twice after iOS closes the page" (not on the phone; JavaScript only since `45a330f`, no prebuild). Everything is pushed.

## State
- **On the phone** ("Alex", iPhone 15 Pro Max): a Release build of `45a330f` with a fresh prebuild, installed 2026-12-24 (their time) over the old copy. It
  seems to open: the user reported a clip on 2026-12-25. Whether the library is whole and how clipping off screen went wasn't said. When the free signing ends isn't known: a new
  profile lasts a week (about 2026-12-31), but Xcode may have used the old one again (**2026-12-28 to 30**). The Mac refuses the `security` command, don't put it in any call.
- **To install soon**: the build on the phone can lose a clipped chapter when the story is read while it's being clipped (fixed, `docs/speed.md`). Told the user: don't read a
  story while it clips until then. After the install ask: does it open faster, does FanFiction.net still connect and know the login, does the reader come back to the place.
- **Checks at the last code commit**: tsc clean · jest 103 suites, 1631 passed · lint clean (`check-keys: ok`) · clip-check 120/120 · iOS bundle exports.
  Not built on the Mac or run on a phone or simulator since the speed work.
- **The Mac**: on 2026-12-25 the user's own deny rules refused every command there (`Desktop`, `~/ficshelf`). Don't look for a way around; they can change the rule or run it themselves.

## Next immediate task: phase 1, a global clipping tool (P-CLIP4)
The user's goal (2026-12-23): clipping that works on reader sites in general; "more tests and more building is required". Read
`docs/clipping/p-clip4.md`. **Novelpia passed** its first real run (`viewer/833813`, 10 of 10 chapters); no locked episode was met.
**FIRST: WebNovel stops after chapter 1 on the phone** (user, 2026-12-25; most likely build `45a330f`, installed hours before): "https://m.webnovel.com/book/shadow-slave_22196546206090805/nightmare-begins_59583457017254387
   was unable to clip past the first chapter". The Clipping screen said "Reached the last chapter". What that can mean, and five made-up pages that
   end so: `p-clip4.md`, "WebNovel, …". **Waiting for "What Clip sees" of that page from the user** (Library → + → Clip a whole story → Open in FicShelf's browser → ⋯).
   `underPage` in `clip-check.ts` still passes, so the real page differs from it: no fix on a guess.
   - Run it: on the Mac in `~/ficshelf` (at `45a330f` or later, its `ios/` is current, no `--prebuild`): `node scripts/real-clip/run.mjs <that link> --outline` in the background. When it's NOT
     OK it prints every capture, press and message. The user interrupted this run before it started (to wrap up), so check that it's fine to go on.
   - Changes since `548850f` to look at first: `lockSignals` / `aSidebar` / the new lock notices, `otherWays` / `BACK` / `sure` in `nextScript.ts`, `thin`, `firstNumbered` (this site's headings have no
     number), `turnsPage` in `clip.ts`, `RECOVERY` `last` / `press` (loading the page again on a reader that adds chapters below).
   - The container gets a 403 there: leave it. `m.webnovel.com/robots.txt` names Claude somewhere (seen 2026-12-24, not read): read it before choosing that site for anything of Claude's own.
   - Then a made-up page that fails the same way (R-7), the fix, the real run again, and Novelpia and Wuxiaworld after it.
0. **Clipping off screen on the phone** (`p-clip4.md`, "Off screen"): first that the new build opens and the library is there. Then: clip a whole story, leave the app for a few
   minutes, come back; the Clipping screen says what kept it going and how many chapters came. Ask for that line. The simulator can't show what iOS's own task does.
1. **G-3, sites the user reads**: five sites have passed for real (WebNovel, Novelpia, Worm, Unsong, Lit2Go; list in `p-clip4.md`), three of them Claude's picks. Still
   wanted: the user's own links, and their WebNovel link to run again. On the Mac in `~/ficshelf`: `node scripts/real-clip/run.mjs <links>` in the background.
   Changes after `91aa38a` (pages "(continued)", parts with other names, the writer's own Next) were only seen in the container's browser.
2. **More sites Claude picks** (the user asked for it, 2026-12-24): `scripts/real-clip/browse.ts` first, then the Mac. Read robots.txt before any page; leave alone what
   `p-clip4.md` lists under "Sites left alone"; never Novelpia from the container.
3. **G-4**: patterns left are under "To look for" in `p-clip4.md`. What fails becomes a made-up page in `clip-check.ts`, failing first; then the fix, for the pattern and not the site.
- **G-2 is built** (clips check themselves): nothing odd on 40 real chapters, so no false alarms there. The user put off the install ("keep building for now", 2026-12-23).
- Known: ilibrary.ru's footer and literaturepage.com's own lines stay in some clips. A serial whose title names only its part is called after the part (Pale).
- Rule from this session: a site report is closed by running the app on that site. Two fixes made on guessed pages were wrong.

## Phone reports, whenever they come (they go first)
- **WebNovel**: see FIRST above.
- **Full backup**: asked to make one and keep the file. Watch for: the share sheet, opening the file from Files, what Restore
  lists. Never test by deleting the app.
- **AO3 login**: everything there but kudos and public comments depends on it. If it fails, ask what the screen said. Nothing was
  ever posted to AO3: if the app says AO3 "didn't say whether …", compare the page with `parseAnswer`.
- Installed and not tried by the user yet:

| What | Details |
|---|---|
| Reading stats · search inside stories · backup reminder · find on another site · new chapters by day | `docs/polish_extras.md` POL-9..11, 2, 6 |
| Full backup and restore | `docs/import.md` §9 IMPX-2 |
| Export as EPUB | `docs/import.md` IMPX-1 |
| Pictures with AO3 downloads · creators' styles · Search → All | `docs/polish_extras.md` POL-3, 4, 1 |
| AO3 login, kudos, bookmarks, comments, lists, sync | `docs/ao3.md` §6 |
| Saved places, cancelling downloads, page mode after rotating | `docs/reader.md` EP-4..7, `docs/library_updates.md` §10.4 |

## If the user just says "continue" or "keep building"
Phase 1 above. No other new features before their report from the phone. Left over: clean-up migration (POL-5: after they have a full
backup), explicit react-test-renderer (POL-7: needs `npm install` on the Mac). Wattpad (P4 / P7) is on hold until they say clipping
is perfect. FicHub, the share extension and a full Novelpia source (P-NOVELPIA, not clipping) only on request.

## Installing on their phone
Ask before each install unless they just asked. Steps that work:
1. `list_computer_folders` → `request_computer_folder` (their Mac, "Desktop"; they approve). Work in `~/ficshelf`.
2. `git pull --autostash` (`app.json` holds their own bundle id: keep it). `npm install` only if packages changed.
3. Prebuild only if native things changed (`git diff <build on the phone> HEAD -- package.json app.json plugins`):
   `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 CI=1 EXPO_NO_GIT_STATUS=1 npx expo prebuild -p ios` (without LANG CocoaPods fails).
4. `xcodebuild -workspace FicShelf.xcworkspace -scheme FicShelf -configuration Release -destination "generic/platform=iOS"
   -allowProvisioningUpdates DEVELOPMENT_TEAM=<team> build` in `ios/`. The last prebuild cleared the team from the project, so it's always needed
   now: `codesign -dv` on the last built `FicShelf.app` (DerivedData, Release-iphoneos) shows it as TeamIdentifier.
5. Check that `main.jsbundle` is new → `xcrun devicectl device install app` on "Alex" only (a second phone, "iPhone", is listed too) → launch it and see that it
   keeps running. The phone must be **unlocked**.
- "No profiles … were found": they sign in again under Xcode → Settings → Apple Accounts. No `security` command (refused).
  By hand instead: `docs/user_and_install.md` §2.4.
