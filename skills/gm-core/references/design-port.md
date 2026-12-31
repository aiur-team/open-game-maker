# Porting a Claude Design board

Kevin 2026-12-17: "the claude design should be in the repo, we should be copying that prototype and styling exactly.
whenever porting from a claude design into implementation, have review cards compare claude design, implementation,
diff heat map". This file is the one rule for every ticket that touches a board; skills link here.

## Where the board is

App screens: `prototypes/ui/<screen>/`. `design.json` names the design's code, pages, states, sizes, version and Kevin's
approval, which counts only for the version it names; `stills/` shows each page. The canvas boards are still in
`docs/design/ux-canvas/project/<Board>.dc.html` (`docs/design/ux-canvas/prototype-map.md` names the current board per
screen); a folder in `prototypes/ui/` wins over them. Pictures that aren't ours are grey boxes of the same size: put the
app's real picture there. Game screens: `games/<slug>/design/<screen>/`.

A ticket and its pull request name each page they build, with its sizes and version; `node scripts/design/pages.mjs
<words>` prints the lines, a workflow fills them in on new tickets and points open ones to a newer version:
`Design: prototypes/ui/review-everywhere#chat 390x844,1440x900 @f770e121c4d2`. No board in the repo? Stop and hand back for the Executor's design pass; never
draw a screen from a screenshot or a description.

## Making or changing a design

- Build it from the app's own parts: `prototypes/ui/_kit/parts/<part>.html` is each component's real markup and
  `_kit/kit.css` its styles. A new part keeps the same tokens and names itself, so it can join the library.
- Publish it as an artifact as usual. A hook then puts it in the repository on the "Published designs" pull request and
  lists the parts that only look like a component. For a new artifact it asks once which screen it is.
- After Kevin's yes: `node scripts/design/ui-home.mjs approve <screen> --words "<his words>" --url <comment>`. When his
  last yes was to a built round, the pictures he approved are the design (see `prototypes/ui/new-game/design.json`).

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

When a screen does not come right after two tries, work in rounds of one change: take the worst failing part, change
that alone, rebuild, compare, and write the numbers before and after in the workpad. Position and size come first, then
colour and detail. A change that makes another part worse goes back. Stop when the gate passes, or when no single change
would clearly help. (From the design-iterator agent of `EveryInc/compound-engineering-plugin` at `13f95ba6392f`, MIT, in
our own words.)

CI's Design check does the same for the screens in `apps/web/design-parity/screens.json` and fails a pull request that
changes one without matching it. A difference stands only with Kevin's words, quoted from his comment, in the pull
request: `Design exception: <screen> "<his words>" <comment link>`.

The review card shows `compare-sheet.png` (board | build | diff heat map) and the difference list for each state.
A card without them is not sent.
