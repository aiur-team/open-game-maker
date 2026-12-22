# Home page

`index.html` is the page at `/`; the build versions its logo URL. Its stylesheet is `public/home/home.css`, with the
device frames in `devices.css` and the sections about how games get made in `factory.css`; its only script plays the
four player film (`src/page/match.ts`). The design is the page "Home page v3" on the "makeopen.games website" canvas:
its boards, light and dark, are generated from these two files, and sizes follow the `.hv` container, so a board and a phone of the same
width lay out the same.

Every picture is a capture of the running app or game, in several widths, listed in `screenshots.json`.

A recording takes the place of a still without moving the page: it goes over the still in the same `.hv-shot` box, loads
when the box comes near, and stays away when motion is reduced. `match.ts` does this for the four player match; core
#3769 and #3770 are still to come.

The production line, the factory floor and the licence card use CC0 art from Kenney (New Platformer, Tiny Dungeon,
Sketch Town) and KayKit (Adventurers, Skeletons, Medieval Hexagon, Dungeon, Fantasy Weapons).
