# Home page

`index.html` is the page at `/`; the build versions its logo URL. Its stylesheet is the design's own `home-v4.css`
(formatted by prettier, otherwise unchanged), split in cascade order into `public/home/home-v4-1-base.css`,
`-2-cover-to-edit.css`, `-3-editor-to-screens.css` and `-4-phone.css` to stay under the 500-line file limit. The design is the page "Home page v4" on the home page design canvas (boards
HomeV4Desktop and HomeV4Phone, light and dark), approved in round 8; the markup is the boards' markup. The page adds
only what a live site needs: the font, a skip link, picture sizes with lazy loading, the moon button's script
(`src/page/theme.ts`) and the four player film (`src/page/match.ts`). Sizes follow the `.ow` container, so a board and a
phone of the same width lay out the same.

After the approved boards the page got a last section, "Request an Invite" (`src/page/invite.ts`), and the stages of the
cover's line now ride on the belt above their characters. Belt, characters and labels are one element with one
transform, and one set of 16 slots is a whole number of the belt's dots long: keep both when changing sizes, or the belt
jitters again (`e2e/belt.spec.ts`).

Every picture is a capture of the running app or game, in several widths, listed in `screenshots.json`.

A recording takes the place of a still without moving the page: it goes over the still inside the same phone frame (`.dv-phone`), loads
when the box comes near, and stays away when motion is reduced. `match.ts` does this for the four player match; core
#3769 and #3770 are still to come.

The production line, the factory floor and the licence card use CC0 art from Kenney (New Platformer, Tiny Dungeon,
Sketch Town) and KayKit (Adventurers, Skeletons, Medieval Hexagon, Dungeon, Fantasy Weapons).
