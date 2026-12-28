# Porting a Claude Design board

Kevin 2026-12-17: "the claude design should be in the repo, we should be copying that prototype and styling exactly.
whenever porting from a claude design into implementation, have review cards compare claude design, implementation,
diff heat map". This file is the one rule for every ticket that touches a board; skills link here.

## Where the board is

App screens: `prototypes/ui/<screen>/`. `design.json` names the design's code, pages, states, sizes, version and Kevin's
approval, which counts only for the version it names; `stills/` shows each page. The canvas boards are still in
`docs/design/ux-canvas/project/<Board>.dc.html` (`docs/design/ux-canvas/prototype-map.md` names the current board per
screen); a folder in `prototypes/ui/` wins over them. Pictures that aren't ours are grey boxes of the same size: put the
app's real picture there. To add a design: `node scripts/design/ui-home.mjs add <screen> --file <html>`, list its pages
in `design.json`, then `stills <screen>` and `check`. Game screens: `games/<slug>/design/<screen>/`. Every UI ticket carries a
`Design: <board path>` line. No board in the repo? Stop and hand back for the design pass (`role:design`); never
draw a screen from a screenshot or a description.

## Rungs

| Rung | Copies | Gate before it advances |
|---|---|---|
| Mock | Starts from the existing board (or the newest approved one) and imports any new board into `docs/design/ux-canvas` | The board is committed and named on the ticket |
| Prototype | Built from the board's own markup, CSS and tokens | Its render matches the board it extends wherever it is unchanged |
| Implement | The board's markup structure, class names, CSS and tokens, adapted to the framework (`gm design port <board>` lists them with line numbers) | `gm design port <board> --check <files>` and `gm design compare` pass on the full screen |

## Port

1. `gm design port <board>` prints the board's CSS and markup line ranges, the stylesheets it links and its classes.
   Copy them. Where the app has the real component, use it and make it match the design; a part the app lacks joins the
   library in the same PR (Kevin 2026-12-22: "adapt it to the real prod components but keep style the same"). Cite the
   copied lines in the PR body.
2. The shell is part of the screen: top bar, rail, menu, back button and panels come from the board too. If main's
   shell differs from the board, the port fixes it or the ticket names the ticket that does.

## Compare

For every board state and viewport, render the board and capture the build at the same size and state, then run
`gm design compare --board <board.png> --build <build.png> --differences <list.txt> --out <dir>`. It scores every
32 px tile of the full screen against the parity limits, so a matching background cannot hide a differing control.
It also sorts every failing tile by what it holds: **missing in build** (the board has content there, the build has
none: an unbuilt pane or control), **extra in build**, **differs** (both have content), or **background only** (a
glow or gradient that drifted). Read the missing and extra regions first: they are the structural gaps (magenta and
cyan on the sheet; yellow differs, grey background).
Write `list.txt` after looking at the heat map: one visible difference per line. "none" is accepted only when the
gate passes. A failing compare is not a match whatever any other score says; fix it or report it as a failure.

The review card shows `compare-sheet.png` (board | build | diff heat map) and the difference list for each state.
A card without them is not sent.
