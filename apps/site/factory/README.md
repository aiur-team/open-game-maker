# Home page

`index.html` is the page at `/`; the build versions its logo URL. Its stylesheet is `public/home/home.css`, with the device frames in `devices.css` and the
sections about how games get made in `factory.css`; it has
no script. The design is the page "Home page v3" on the "makeopen.games website" canvas: both boards are generated from
these two files, and sizes follow the `.hv` container, so a board and a phone of the same width lay out the same.

Every picture is a capture of the running app or game, in several widths, listed in `screenshots.json`.

A recording takes the place of a still without moving the page: put a muted, looping `<video>` after the `<img>` in the
same `.hv-shot` box, load it when the box comes into view, and leave it out when motion is reduced (core #3769, #3770,
#3771).

The production line, the factory floor and the licence card use CC0 art from Kenney (New Platformer, Tiny Dungeon, Sketch
Town) and KayKit (Adventurers, Skeletons, Medieval Hexagon, Dungeon, Fantasy Weapons).
