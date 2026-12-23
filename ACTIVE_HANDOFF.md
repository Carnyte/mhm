# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-23 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: "Fix what a second look at the new features found" (after `cc2f460`). Everything is pushed; nothing is
half-done. **Everything since `a2e4ef2` isn't on the phone yet and
needs a prebuild** (`app.json`: the `.ficshelf` file type). The user said "yes, install" (2026-12-23): `41c55a5` is built on the Mac
(DerivedData, Release) and only waits for the iPhone "Alex" to be unlocked.

## State
- **On the phone**: a Release build at `a2e4ef2` (2026-12-22), installed over the old copy; it opens and keeps
  running. The free profile runs out about **2026-12-28**: the app then stops opening until it's reinstalled
  (library kept, as long as the app isn't deleted).
- **Checks at the last code commit**: tsc clean · jest 94 suites, 1526 passed, no todo · import
  corpus 305 · lint clean (`check-keys: ok`) · iOS export bundles (~5.5 MB hbc) · clip-check 55/55 ·
  expo-doctor 21/21 (last run 2026-10-27).
- **Built 2026-12-21 / 22, none of it tried by the user yet** (tests, synthetic pages, headless Chromium):

| What | Commit | Details |
|---|---|---|
| Reading stats; search inside stories; backup reminder (not on the phone yet) | `cc2f460` | `docs/polish_extras.md` POL-9..11 |
| Find on another site; new chapters by day (not on the phone yet) | `61ddafa`, `ba5e238` | `docs/polish_extras.md` POL-2, 6 |
| Full backup and restore (not on the phone yet) | `c98c361` | `docs/import.md` §9 IMPX-2 |
| Clipping leaves out chapters the story has | `a2e4ef2` | `docs/clipping/README.md` §4c, end |
| Clipping reads on by scrolling where a site has no Next | `b7baaa3` | `docs/clipping/README.md` §4c |
| Pictures saved with AO3 downloads; creators' styles in the reader | `f978d3f` | `docs/polish_extras.md` POL-3, 4 |
| Export as EPUB | `4b33bf5` | `docs/import.md` IMPX-1 |
| Search → All (library, FanFiction.net, AO3) | `e99452d` | `docs/polish_extras.md` POL-1 |
| AO3 kudos, subscribe, bookmark, later, comments and replies, lists, sync | `9e447d4`, `d8fd2dc` | `docs/ao3.md` §6 "as built" |
| Reliability: saved places, cancelling downloads, damaged records, restoring backups | `e117b05` | `docs/reader.md` EP-7, `docs/library_updates.md` §10.4, `docs/database_schema.md` §10.6 |

- Also waiting for a first report from the phone: AO3 login (`docs/ao3.md` §6, AO3L-A1, A2, A5), page mode after
  rotating and reopening (`docs/reader.md` EP-4..6), the Kindle look (`docs/ui_rules.md` §3a), EPUB reading
  (EP-A), background clipping and Clip & next (`docs/clipping/*`).

## Next immediate task: what the user reports from the phone
1. **WebNovel** (m.webnovel.com). On the build of `b7baaa3` chapter 2 came out with chapter 1's text again (user,
   2026-12-22). Fixed for any reader that keeps old chapters on the page; reproduced on simulated readers only: the
   site was never seen from the container (bot check, not to be worked around). Installed 2026-12-22; they were asked to
   remove the bad chapter (story ⋯ → Remove last chapter) and clip chapter 2 again: wait for that report. If it still repeats: open the
   chapter in FicShelf's browser → ⋯ → **What Clip sees** and paste the report. Locked chapters are meant to stop it.
2. **Full backup** (chosen by the user 2026-12-23): the install waits for their word. On the phone check: Back up library makes a file and
   the share sheet saves it; opening it from Files shows FicShelf; Restore says what's in it. Never test by deleting the app.
3. **AO3 login** (More → AO3 account → Log in): everything there but kudos and public comments depends on it.
   Watch for: the WebView's cookie not reaching native requests, a Cloudflare check on the login page, logged-in
   markup that differs from otwarchive's source. If it fails, ask what the screen said. Nothing was ever
   posted to AO3: if the app says AO3 "didn't say whether …", compare the page with `parseAnswer`.
4. The rest of the table above, in any order.

## If the user just says "continue" or "keep building"
- Phone results come first. Then ask which to build (AskUserQuestion, recommended first; they picked several
  at once last time): clean-up migration (POL-5: after they have a full backup), explicit react-test-renderer
  (POL-7: changes packages, so `npm install` on the Mac). The list is used up: a lot is built and untried, so press for the install
  and their report before adding more. Asked twice for the install on 2026-12-23; "Continue working" isn't a yes to it. The features were
  reread once and What's new 6 announces them.
- Wattpad (P4 / P7) stays on hold until they say clipping is perfect. FicHub, the share extension and Novelpia
  only on request.

## Installing on their phone
They ask for it to be done from here ("take access of mac.lan and install for me", "install on phone"); ask
before each install unless they just asked. Steps that worked four times:
`list_computer_folders` → `request_computer_folder` (their Mac, "Desktop"; they approve) → in `~/ficshelf`:
`git pull --autostash` (`app.json` holds their own bundle id: keep it) → `npm install` only if packages
changed, prebuild only if native ones did (`git diff <build on the phone> HEAD -- package.json app.json
plugins`) → `xcodebuild … -configuration Release -destination "generic/platform=iOS"
-allowProvisioningUpdates build` in the background (about 2 minutes) → check `main.jsbundle` is new → `xcrun
devicectl device install app` on the iPhone that already has FicShelf → launch it and look that it runs.
With a prebuild (2026-12-23): `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 CI=1 EXPO_NO_GIT_STATUS=1 npx expo prebuild -p ios` (without
LANG CocoaPods fails with "Unicode Normalization not appropriate"), which clears the signing team: note `DEVELOPMENT_TEAM` in
`ios/FicShelf.xcodeproj/project.pbxproj` first and pass it to `xcodebuild` as `DEVELOPMENT_TEAM=…`. The phone must be unlocked.
"No profiles … were found": they sign in again under Xcode → Settings → Apple Accounts. Don't query the
Mac's keychain (no `security` command, not even to read the profile's end date: refused). By hand instead: `docs/user_and_install.md` §2.4 (T1).
