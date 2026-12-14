# Menus: reviews in the hamburger (core #1789)

Executor canvas pass for Kevin's ask (2026-12-02): "remove hamburger from title screen, remove the old hammer menu
altogether, all reviews should live in hamburger menu."

- **Canvas:** https://claude.ai/artifact/G3NdmcG6EsFQDYNz3wHBa3 (Claude Design), revision `1796237621-3660`.
- **Status:** approved by Kevin on 2026-12-02. Built on the approved OGM Glass design (canvas 2R9v9J41qPrtnay5DbbUjM, spec
  `docs/design/ogm-glass/`): `glass.css` unchanged, no new colours; the Reviews row and every Review button use the
  needs-you orange, the one accent of this context.
- **Open:** `*.html` here (standalone; they link `../ogm-glass/glass.css` and `../ogm-glass/img/`, pack art from
  `assets-local/review/design-ogm-glass/img/`, host only). `canvas/` holds the canvas source (`*.dc.html`, `canvas.json`)
  and `tools/gen.py`, the generator for both.
- **Stills:** `assets-local/review/core/menus-reviews-1789/*.png` (host only).

| Frame | iPhone 390x844 | iPad landscape 1180x820 |
|---|---|---|
| Title: no menu button; tap for sound and Start stay | `TitlePhone` | `TitleTablet` |
| Games list: top right is sound + menu only; the menu orb carries the open-review count (`.dot`, orange); no hammer | `GamesPhone` | `GamesTablet` |
| Menu open: Reviews row (count) first, then the existing places (Activity, Catalogue, Ask, Report a bug, Credits, Settings, Admin, Sign out); resources chip in the sheet head | `MenuPhone` | `MenuTablet` (560 px pane at the right) |
| Reviews: every open review grouped by game (rounds, picks, voice question sessions, core reviews), each with Review | `ReviewsPhone` | `ReviewsTablet` (list left, opened review right) |

## Build notes

- Today the hamburger opens `StudioMenu`'s circle row; the hammer is its `builds`/`jobs` circles (`BuildPanel`,
  `BuildTracker`) and the decisions circle. Reviews gathers what those listed for review: `useWorkerReviews`,
  `useCreatorReviewCommands`, `useCoreReviewCommands`, `useCreatorCommands` decisions and question sessions.
  Build progress (running workers, jobs) is not a review: it moves to Activity.
- Count on the menu orb = open reviews only (the hammer badge also counted running builds and unread updates).
- No hamburger on the title screen: `TitleScreen` no longer mounts `StudioMenu` (PR #1803 already does this).
