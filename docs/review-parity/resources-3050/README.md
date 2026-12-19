# Resources parity (ticket 3050)

Board (`docs/design/ux-canvas/project/ResourcesGames*.dc.html`, `ResourcesAdmin*.dc.html`) | build | heat map, scored
by `gm design compare` on the full screen.

- `board-data/`: the build fed the board's own sample, at 390x844 and 1440x900. Every state passes the strict gate.
- `real-data/`: the build with the data OGM records today (390x844). These fail only where the data differs from the
  board's sample; each `-differences.txt` names it.
