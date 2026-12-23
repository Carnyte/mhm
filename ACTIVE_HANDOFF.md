# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-23 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: `548850f` "Keep pop-ups out of clips and go on from the last clipped page" (only docs since).
Everything is pushed; nothing is half-done.

## State
- **On the phone** ("Alex", iPhone 15 Pro Max): a Release build of `548850f`, installed 2026-12-23 over the old copy; it opened and
  kept running. The free signing runs out about **2026-12-28 to 30** (the date wasn't read): the app then doesn't open until it's
  installed again. The library stays as long as the app isn't deleted.
- **Checks at `548850f`**: tsc clean · jest 94 suites, 1530 passed · lint clean (`check-keys: ok`) · clip-check 62/62 · built on the Mac.
  Not rerun at the wrap-up: only docs changed. expo-doctor 21/21 last ran 2026-10-27.

## Next immediate task: phase 1, a global clipping tool (P-CLIP4)
The user's goal (2026-12-23): clipping that works on reader sites in general; "more tests and more building is required". They bring the
**Novelpia link next session**. Read `docs/clipping/p-clip4.md` (goal, steps, what's proven) and the end of `docs/clipping/README.md`
(how the real test on WebNovel was run); for Novelpia also `docs/novelpia.md`.
1. **G-1**: make that real test a tool: the app itself in a simulator of its own on the user's Mac, 10 chapters at reading pace,
   compared with the page. The harness used on 2026-12-23 was thrown away with its copy; the README has the recipe.
2. **G-3 with their Novelpia link** as its first use. Novelpia has never been clipped for real: don't call it supported before that. Only
   what the page shows: never its tickets, API or `signed_key` (R-5).
3. **G-2**: clips that check themselves. G-4: fix the pattern, not the site, with a made-up page that fails first.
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
