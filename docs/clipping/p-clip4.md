# P-CLIP4: a global clipping tool (phase 1 of the current work)

> Read before any clipping work, after `docs/clipping/README.md`. The hard lines there (no buying, unlocking, logins or
> checks solved for the user; no tickets / tokens / API; reading pace) hold here unchanged.

```yaml
id: P-CLIP4
title: Clipping that works on reader sites in general, proven on the real sites
status: pending (planned 2026-12-23, nothing of it built yet)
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
| m.webnovel.com | **Clipped for real**: 10 chapters in a row and 19 more, compared with the site's own text (`README.md`, end). No locked chapter seen |
| Novelpia | **Never clipped for real by us**: only its page structure was studied (`docs/novelpia.md`) |
| Any other site | Made-up pages only (`scripts/clip-check.ts`, 62 checks) |

"Supported" means the first row: run by the app on the site itself and compared. Made-up pages keep it working; they don't prove it.

## Work
- [ ] G-1 The real test as a tool: a script that takes chapter links, runs the real app in a simulator of its own on the user's
      Mac, clips 10 chapters at reading pace and compares each with the page: missing, repeated, misnamed, misnumbered, added.
      Fresh, continued later, and Clip & next by hand. Ends by deleting its copy, its simulator and all story text. (How it was done by hand: `README.md`, end.)
      The comparison can't lean on one site's markup (WebNovel's `content-<id>` boxes): it needs the page's visible text per chapter.
- [ ] G-2 The app checks its own clips: a skipped number, two chapters of one name, one far shorter than the others, text that
      opens or ends like the one before. It says so on the story and in the run; "What Clip sees" reports it without story text.
- [ ] G-3 Real runs, Novelpia first, then the sites the user names (one or two links each, free chapters).
- [ ] G-4 Fix the pattern, not the site: each failure becomes a made-up page with the real structure in `clip-check.ts`, failing first
      (R-7). A rule for one site's name only as a last resort, written down with why.
- [ ] G-5 A list in this file of sites tried for real, with date, build and result; what fails is listed too.

## Page patterns
Seen on a real site: Next puts the chapter below · title and address follow the scroll · headings without numbers · "Story Chapter N - Name"
titles · counts, adverts and pinned sign-in boxes between chapters.
On made-up pages only: chapters swapped in place · one page per chapter · chapters added by scrolling · a scroll box of its own ·
chapters in pieces · web components and frames.
To look for: one chapter over several pages · a chapter list but no Next · text drawn only when scrolled to · decoy text · locked teasers.

## Limits (said to the user)
Text drawn as pictures or canvas, sites that refuse the app, frames from other sites. Locks, logins and human checks stop and wait.
Some sites' terms don't allow copying: the user's call.

## Acceptance
- [ ] G-A1 Five different sites the user reads, 10 chapters each, nothing missing, repeated or misnamed.
- [ ] G-A2 On a site that can't be clipped, the message says why.

## Open
Links from the user: one free chapter per site, with 10 free ones after it. They said the Novelpia one comes next session (2026-12-23).
