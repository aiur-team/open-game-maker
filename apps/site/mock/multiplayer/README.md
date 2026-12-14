# Two-phone multiplayer section: mock round 1 (#1362)

Review-only image mock-ups for the marketing site section where two phones play Blobs VS Blocks online and the trash
from Player 1's combo crosses to Player 2. Eight crossing treatments (a–h), each at phone portrait and desktop width,
from two image models (the broker's Codex image and its Nano Banana 3 bake-off). All images are AI-generated; each sheet's
record (`sheets/*.json`) names its sources, model and prompt cards. Nothing here is part of the production site build.

- `brief.md`: the art brief and copy. `prompts/`: one prompt card per option and view, plus the look questions.
- `looks/`: the vision critique of each sheet (all pass).
- Full-size images and the review card stay in the host's review library, not in git.

## Feasibility (what the prototype step builds each option from)

| Element | Built from |
|---|---|
| Phone screens | A real recorded two-player online match of Blobs VS Blocks (one MP4 per phone, same clock). Not recorded yet. |
| Phone frames, page, type | The existing site CSS (`public/factory/`), yellow page and ink type. |
| Goo blob | Code: an SVG/CSS metaball (gooey filter) in the game's trash colour, grown at each recorded chain step. |
| Crossing path (a, c, d, f, g, h) | Code: a path animation timed to the recording's combo-resolve and trash-land timestamps. |
| Pipe (b), conveyor (h) | Code: the site's existing belt and steel styles. |
| Tilted phones (e) | CSS transform; the recordings stay flat inside the frames. |
| "5 CHAIN" count (c) | Read from the recording's real combo count, so it always matches the in-game banner. |

Copy (checked against the rooms service: up to 4 seats, reconnect): "Play together, live", "Rooms for up to 4
players.", "Every board in sync.", "Drop out, jump back in."
