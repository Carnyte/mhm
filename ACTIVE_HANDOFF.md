# Active handoff

> Current state and the very next task only. Rules and the Context Map: `AGENT_ROOT.md`.
> Rewrite this file at every wrap-up (`AGENT_ROOT.md`, Session Wrap-Up Protocol).

**Updated**: 2026-12-22 · **Branch**: `claude/ficshelf-fanfiction-app` (repo root = the app)
**Last code commit**: `b7baaa3` "Clip readers that add the next chapter as you scroll". Everything is pushed;
nothing is half-done.

## State
- **On the phone**: a Release build at `b7baaa3` (2026-12-22), installed over the old copy; it opens and keeps
  running. The free profile runs out about **2026-12-28**: the app then stops opening until it's reinstalled
  (library kept, as long as the app isn't deleted).
- **Checks at `b7baaa3`** (only docs changed since): tsc clean · jest 85 suites, 1454 passed, no todo · import
  corpus 305 · lint clean (`check-keys: ok`) · iOS export bundles (~5.5 MB hbc) · clip-check 47/47 ·
  expo-doctor 21/21 (last run 2026-10-27).
- **Built 2026-12-21 / 22, none of it tried by the user yet** (tests, synthetic pages, headless Chromium):

| What | Commit | Details |
|---|---|---|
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
1. **WebNovel** (m.webnovel.com stopped after chapter 1; user, 2026-12-22). Asked to try the story's ⋯ → Clip new
   chapters in the background. The site was never seen from the container (bot check, not to be worked
   around), so the fix rests on the likely cause. If it still stops: have them open the chapter in FicShelf's
   browser → ⋯ → **What Clip sees** and paste the report (Next controls, what scrolling brought). Locked
   chapters are meant to stop it.
2. **AO3 login** (More → AO3 account → Log in): everything there but kudos and public comments depends on it.
   Watch for: the WebView's cookie not reaching native requests, a Cloudflare check on the login page, logged-in
   markup that differs from otwarchive's source. If it fails, ask what the screen said. Nothing was ever
   posted to AO3: if the app says AO3 "didn't say whether …", compare the page with `parseAnswer`.
3. The rest of the table above, in any order.

## If the user just says "continue" or "keep building"
- Phone results come first. Then ask which to build (AskUserQuestion, recommended first; they picked several
  at once last time): a **full backup with imported and clipped stories** (IMPX-2, `docs/import.md` §9; needs a
  prebuild; suggested to them 2026-12-22, no answer yet), find a story on another site (POL-2), updates by day
  (POL-6), clean-up migration (POL-5), explicit react-test-renderer (POL-7).
- Wattpad (P4 / P7) stays on hold until they say clipping is perfect. FicHub, the share extension and Novelpia
  only on request.

## Installing on their phone
They ask for it to be done from here ("take access of mac.lan and install for me", "install on phone"); ask
before each install unless they just asked. Steps that worked three times:
`list_computer_folders` → `request_computer_folder` (their Mac, "Desktop"; they approve) → in `~/ficshelf`:
`git pull --autostash` (`app.json` holds their own bundle id: keep it) → `npm install` only if packages
changed, prebuild only if native ones did (`git diff <build on the phone> HEAD -- package.json app.json
plugins`) → `xcodebuild … -configuration Release -destination "generic/platform=iOS"
-allowProvisioningUpdates build` in the background (about 2 minutes) → check `main.jsbundle` is new → `xcrun
devicectl device install app` on the iPhone that already has FicShelf → launch it and look that it runs.
"No profiles … were found": they sign in again under Xcode → Settings → Apple Accounts. Don't query the
Mac's keychain. By hand instead: `docs/user_and_install.md` §2.4 (T1).
