# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-23 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: "Test clipping on real sites with one command" (not on the phone). Everything is pushed.

## State
- **On the phone** ("Alex", iPhone 15 Pro Max): a Release build of `548850f`, installed 2026-12-23 over the old copy; it opened and
  kept running. The free signing runs out about **2026-12-28 to 30** (the date wasn't read): the app then doesn't open until it's
  installed again. The library stays as long as the app isn't deleted.
- **Checks at the last code commit**: tsc clean · jest 96 suites, 1540 passed · lint clean (`check-keys: ok`) · clip-check 76/76 · iOS bundle exports.
  Not built in Xcode since `548850f`.

## Next immediate task: phase 1, a global clipping tool (P-CLIP4)
The user's goal (2026-12-23): clipping that works on reader sites in general; "more tests and more building is required". The
**Novelpia link** came: `https://global.novelpia.com/viewer/833813`. Read `docs/clipping/p-clip4.md` (goal, steps, what's proven) and the end of `docs/clipping/README.md`
(how the real test on WebNovel was run); for Novelpia also `docs/novelpia.md`.
1. **G-3, first use of G-1's tool**: in `~/ficshelf` on the user's Mac, `git pull --autostash`, then
   `node scripts/real-clip/run.mjs https://global.novelpia.com/viewer/833813 --outline`. The tool has never run on a Mac: expect to fix it.
   On 2026-12-23 auto mode refused Claude's first command there (a folder listing); the user was asked for a go-ahead. Never load
   Novelpia from the container instead. Only what the page shows: never its tickets, API or `signed_key` (R-5).
2. **G-4**: what fails becomes a made-up page in `clip-check.ts`, failing first; then the fix, for the pattern and not the site.
3. **G-2**: clips that check themselves (not started).
- `turnsPage` (a reader's Next label left out of the text) is new and only tested on made-up pages.
- Rule from this session: a site report is closed by running the app on that site. Two fixes made on guessed pages were wrong.

## Phone reports, whenever they come (they go first)
- **WebNovel**: they were asked to delete the badly clipped Shadow Slave story, clip it again (their link starts at chapter 3), and say how it went.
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
