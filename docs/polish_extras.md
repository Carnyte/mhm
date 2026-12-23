# P8 spec: polish and optional extras

> Per-item, user interest first. Read before starting any P8 item.
> Section numbers (§N) are the ones of the old MASTER_FEATURES.md / FEATURES.md, kept so
> cross-references resolve: `docs/SECTION_INDEX.md` maps each to its file.

## 8. P8: Polish and optional extras

```yaml
id: P8
title: Polish and optional extras
status: pending
order: 5
depends_on: [P4 for "All" search; other items independent]
native_rebuild: no (except the share extension, which lives in P-IMPORT-X)
approved_by_user: none; each item needs the user's interest before building
```

### why
Quality-of-life items from the design that the user hasn't asked for yet.

### scope
- [x] POL-1 (2026-12-22, `src/components/AllSearch.tsx`; also the library's own matches; the default until a site is picked) "All" federated search (`src/app/(tabs)/search.tsx`): one request per enabled source,
      **only on submit**, a section per source, no paging until asked.
- [x] POL-2 (2026-12-23; story page → ⋯; as built: one search per other site when the screen opens and per tap on
      Search, by title only (authors often differ), ranked in the app with the reasons shown; picking one loads its story page
      and says what would go where first. It copies, never moves: the story here keeps its place, bookmarks and text, and the
      other copy's own place stays if it was read later. Chapters: by name or number in order (longest common run), the ones between by counting on;
      own matcher in `src/sources/sameStory.ts`, as `mapChaptersByTitle` goes wrong after an extra prologue) "Find on another site": search other sources by title + author; on confirmation move
      reading progress, mapping chapters by title then number (reuse `mapChaptersByTitle` from
      `src/features/imports.ts` and `remapStoryState` from `src/sources/remap.ts`).
- [x] POL-3 (2026-12-22; read from the page being shown, `#work-skin > style`, no extra request;
      rebuilt by `src/reader/creatorStyle.ts` under `#text`; per work, off until switched on in the
      reader's ⋯ menu; kv `skin:ao3:<id>`, written only when on or downloaded) AO3 creator's style (work skins) toggle: fetch the skin `<style>` from
      `?view_full_work=true` when turned on for a work; sanitize the CSS (scope under `#workskin`;
      drop `url()`, `@import`, `position: fixed`, `expression()`); store it with the download.
- [x] POL-4 (2026-12-22; `src/features/pictures.ts`, files in Documents/pictures/<story>/<hash>.<type>,
      no stored field; the saved HTML keeps its links; on by default, Settings → Sources; Wattpad not
      built) Optional offline images: at download time save AO3 / Wattpad chapter images
      (img.wattpad.com is public; AO3 images are on arbitrary hosts) into a per-story folder as
      `img/<n>.<ext>`, swapped in as `data:` URIs like imports; cap 5 MB each.
- [ ] POL-5 Clean-up migration: stop writing legacy `Collection.storyIds` / `Bookmark.storyId`, drop
      the legacy `chapters` table; `SCHEMA_VERSION` 2 → 3 in `src/db/migrations/index.ts`, re-runnable,
      real-SQLite tests (`tests/helpers/sqliteNode.ts`). Downside: an older build installed afterwards
      sees empty collections; say so in INSTALL.md (template T3).
- [x] POL-6 (2026-12-23; by the day the site says the story was updated, `byDay` in `src/utils/format.ts`; both looks) Updates tab grouped by day (optional).
- [ ] POL-7 Add `react-test-renderer` (19.2.3) to devDependencies explicitly (today it arrives only
      through jest-expo).
- [x] POL-8 (e117b05, `tests/known-titles.test.ts`) A test for the `withKnownTitles` safety net (removing it still passes all AO3 suites).

- [x] POL-9 (2026-12-23, Claude's suggestion, "Keep building") Reading stats: More → Reading stats. A look at the page counts for 3 minutes at
      most, words at 700 a minute at most and only forward; while the audiobook reads the open chapter it's listening. A streak day is
      a minute or more. Chart: two colours checked for colour blindness, figures listed below it.
- [x] POL-10 (2026-12-23) Search inside stories: More, and the Library's search when nothing matches. No index: SQLite `LIKE` on the query's longest
      plain word, 12 chapters at a time, then the whole query in the chapter's text (quotes, dashes, case and markup ignored). A word
      split by markup ("<b>O</b>nce") isn't found. Opening a line moves the story's place there, as a bookmark does.
- [x] POL-11 (2026-12-23) Backup reminder: a card on Home (three imported or clipped stories not in a full backup, or one for three
      days; "Not now" = two weeks), a line in More. It says "made", never "saved": the app can't know where the file went.

### files
Per item: `src/app/(tabs)/search.tsx`; `src/features/actions.ts`; `src/sources/ao3/{api,adapter}.ts`,
`src/reader/template.ts`; `src/features/downloads.ts`, `src/reader/images.ts`;
`src/db/migrations/{index,v3}.ts`; `src/app/(tabs)/updates.tsx`; `package.json`; `tests/ao3-*.test.ts`.

### data / API details
Work skins: AO3 renders the skin as a `<style>` in the full-work page; sanitize as above. Images: same
caps and file layout as imports (`Documents/imports/…` style per-story folders).

### policies
"All" search sends exactly one request per source on submit; no prefetching. Migration follows R-9.

### tests
Per item, following the existing patterns (request counts for POL-1; real SQLite for POL-5; CSS
sanitizer attack cases for POL-3).

### acceptance
Per item, agreed with the user before building.

### install_notes
No prebuild for any of these. POL-5 changes storage: template T3 (back up first).

### risks
POL-5 breaks reinstalling an older build; POL-3 CSS injection if the sanitizer is weak.

### open_questions
Which items the user wants (none chosen yet).
