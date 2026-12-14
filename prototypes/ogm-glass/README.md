# OGM Glass prototype

This export of the OGM app artboards is the live UI reference. It first came from Claude Design on 2026-11-27 and
opens as plain HTML. [OGM Glass canvas](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM)

- **Status:** Kevin approved the 11 first-pass design cards on 2026-11-26/27 and the developer-console cards (canvas
  page "Developer console"). Later rounds record their review status below. Each artboard's canvas title (shown in
  `index.html`) says whether it restyles a shipped screen (`existing`), is new for the Monday launch (`Monday`) or is
  designed for later (`future`).
- **Spec:** tokens, components, screen-to-route map and tickets are in [`docs/design/ogm-glass/`](../../docs/design/ogm-glass/).
- **Catalogue page (core #1504, 2026-11-28, awaiting review):** 13 `Cat*` artboards for the asset catalogue: home
  (phone, landscape, desktop), animation preview and compare-2, audio A/B, model turntable, map zoom, the "useful for a
  game" note, a game's allowlist with "used in" counts, add from the catalogue, and the editor pickers for animation and
  music. `catalogue.css` holds the 2026-11-27 button and field material (thin border light top and bottom, dark left
  and right, soft shadow; flat buttons inside fields) and the one-blue accent; it is page-scoped until `glass.css`
  adopts it.
- **New Game page (core #1527, 2026-11-28, awaiting review):** 8 `Ng*` artboards. Today's style questions restyled
  (`NgGenre`, `NgLook`; the Look answer pre-filters the catalogue), then Adjust: sets (`NgAdjust`), packs in a set
  (`NgAdjustPacks`) and assets in a pack with a preview (`NgAdjustAssets`), each tile with want / don't-want toggles;
  `NgAdjustLandscape` and `NgAdjustDesktop`; `NgSummary` is the allowlist the game starts with. The used-in count pill
  (`.ngames`, games using a set, pack or asset, omitted at 0) is on these tiles and on the Catalogue home and add tiles.
  `CatKit` (System page) collects the catalogue components with the new pill, toggle, drill count, tally and tiles.
- **Fonts step (core #1527, 2026-11-28, awaiting review):** step 8 of 9, after Start with (`NgSummary`), before the
  interview. A preview card shows the game title in the title font and a subtitle from the answers (genre, look) in the
  game-text font, over the chosen visual pack's still behind the cover shade. Below it, Title and Game text selectors,
  each with search, style chips and font tiles (sample in the font, licence badge, blue ring on the pick). `NgFonts`,
  `NgFontsSearch` (searching), `NgFontsPicked` (preview after a new title font), `NgFontsLandscape`, `NgFontsDesktop`;
  the preview card and font tile are in `CatKit`. The fonts are Google Fonts stand-ins (OFL) loaded from Google Fonts;
  the build uses the purchased font pack's files from Drive intake, which may not be embedded in the canvas (licence),
  and shows each font's own licence badge. The background is a Hivemind Medieval Kingdom render
  (`font-bg-kingdom.jpg`, in `assets-local/`).
- **Fonts step filters and Bold / Italic (core #1552, 2026-11-28, awaiting review):** the style chips are the
  categories `gm assets fonts` measured from the stand-ins' own files (Serif, Sans, Display, Pixel, Handwritten,
  Blackletter, Monospace), and each tile's style line is its measured category. A selector shows Bold and Italic
  toggles beside its label only when the picked family ships those faces (Cinzel: Bold; Alegreya, Spectral: both;
  UnifrakturMaguntia, Pirata One: none). `NgFontsFilter` shows Serif applied on Game text with Spectral in italic.
  These were edited in the exports here and carried to the canvas in design pass 2 (#1663).
- **Tap for sound (core #1626, 2026-11-29, awaiting review):** `TitleSound` and `TitleSoundLandscape` show the title
  until the first tap starts the audio: a glass pill centred over the town with a glossy blue speaker orb that sends out
  a ring while the pill breathes (2.4 s; still under reduced motion). In phone landscape the logo is capped so the pill
  sits between it and Start. Authored in the exports here and carried to the
  canvas in design pass 2 (#1663).

- **Games list, one game per row (core #1639, 2026-11-29; round 2 2026-11-30, awaiting review):** `GamesList.html`, a
  second list style beside Home's two-per-row grid for a small catalogue. One responsive page, not a fixed artboard;
  review states come from the query (`?n=2|3|6` games, `?sel=` the opened game's index or `none` for the closed list,
  `?guest=1` for a player without owner actions). Portrait: one full-width cover per row, close to today's list; the
  opened game's cover and details (title, version and plays, two-line description, one scrolling tag row, then Play |
  Edit | settings cog) share one ringed glass unit in the game's accent colour, capped so the next cover always peeks.
  Tablet landscape: a cover rail on the left, and the opened game's panel joined to its rail tile, with the large cover
  (where the trailer plays) above the details. Phone landscape: the opened game fills the screen, details in a thin
  left column and the cover filling the right. Closed landscape: a cover grid, two across on a phone and three on a
  tablet. Every opened game has an X at the top right that closes it back to the list. Play and Edit take half each of
  the row; the cog is a fixed circle at its right and opens the game's settings sheet (`AccessEntry`: Versions,
  Activity, Access). Game cards carry a soft drop shadow and the iOS glass rim shipped in `apps/web/src/tokens.css`
  (`.glass-controls` dark tokens, #1578). The top strip has the GM mark and one hamburger menu orb with a progress ring
  and review count. The logo slot keeps #1633's rule (uniform scale, centred, 8-14% margins, clear of the X).
- **Game settings behind a cog (core #1639, Kevin 2026-11-29, awaiting review):** `GameSheet` swaps its Publish /
  Versions / Activity tiles for the cog beside Play / Edit. `AccessEntry` is now the settings sheet the cog opens.
  `Versions` holds what `Publish` held: who can play, the "Coming soon" home card (the owner's release toggle that used
  to sit greyed under Play) and publish after QA, then each version with its own Publish, Unpublish or Roll back.
  `Publish.html` is superseded by `Versions` and kept only until the canvas drops it.
- These #1639 edits were made in the export and carried to the canvas in design pass 2 (#1663). The canvas runs no
  page script, so it holds `GamesList`'s states as static boards (`GamesListOpen`, `GamesListClosed`,
  `GamesListLandscape`, `GamesListTablet`, written by `tools/games-list-boards.mjs`); `GamesList.html` stays the
  interactive page. Re-run the script after editing `GamesList.html`, then carry the boards to the canvas. Game covers and logos load from `assets-local/` (`list-*` files).

- **Reviews list (core #1914, 2026-12-03, awaiting review):** `ReviewsList` (phone 390x844), `ReviewsListSwipe`
  (a card swiped left over its dismiss well), `ReviewsListUndo` (after a dismiss: the card is gone, counts drop, the
  undo toast runs) and `ReviewsListDesktop` (1440x900, list left, the opened review right). Restyles the approved
  `prototypes/menus-reviews-1789/ReviewsPhone` list for Kevin's 2026-12-03 findings; the review sheet itself is
  unchanged (#1915 adds the notes field and Send, #1916 the handoff).
  - **Header:** back orb, "Reviews" and the open count as an orange chip beside the title (never at the clipped edge);
    the first game section starts right under the bar.
  - **Card = one round.** The whole card is one button that opens the review sheet (the same tap target #1915/#1916
    build on); the dismiss button sits beside it. No Review button: the per-row orange pills are gone, and orange stays
    the context's one accent (count chip, selected ring, Undo).
  - **Thumbnail:** the round's first still, or its first clip frame with a small play badge. With no media, the game's
    cover blurred and dimmed under a glass orb with the round's kind (chat bubble for a question, mic for a voice
    session); the core group uses the GM mark. Never an empty box.
  - **Question:** the round's `question`, one question in plain words, Fredoka 16, up to three lines, then an ellipsis
    at a word boundary. Never the ticket title; no ticket numbers on screen (they go in `aria-label`).
  - **Meta line:** the wait pill (clock icon + age since the round was raised: `25m`, `3h`, `1d`, `2d`; minutes under
    an hour, hours under a day, then days) and the round label (`Round 2`, `Pick 1 of 2`, `4 questions`).
  - **Grouping:** sections per game, each with its count; a ticket with more than one open round shows its rounds
    joined as one stack (2 px gap, inner corners 6 px, the older round with a 56 px thumbnail), newest first. One card
    per round: a round that arrives both as a worker review and as a Command shows once.
  - **Dismiss:** swipe left past the well, or the X button (`aria-label` "Dismiss: <question>"). The card leaves, the
    counts drop and a toast shows the round's thumbnail, "Dismissed" and Undo, with a bar running down the undo
    window (5 s). When the window ends, a `dismissed` verdict goes to the agent.
  - Generated by `tools/reviews-list.py` (styles in `reviews-list.css`); on the canvas since design pass 2 (#1663).

- **Tasks and the Executor chat (core #2191, 2026-12-08, layout approved):** Reviews is renamed **Tasks**, and admins
  get the Executor conversation under the list, folded to one bar (Kevin's pick on the review card, "E: chat folded to
  one bar: Like"). Flow: `TasksGames` (menu orb with the open count; no sound orb, #2155), `TasksMenu` (the Tasks row),
  `Tasks` (admin: list with the bar), `TasksChat` (the chat open), `TasksPlayer` (not an admin: the list only, no bar
  and no placeholder), `TasksLandscape` (list and chat side by side), and `TasksKit` (the new components).
  - The bar shows the newest message and opens the chat; back from the chat returns to the list.
  - The conversation already exists: `apps/web/src/features/executor-thread/` (the menu's Ask item) over
    `/me/executor/thread`. Build the section from it. Its API allows only the instance owner, so show the section on
    `useThreadAccess`, not on the admin role; opening it to other admins is a separate security decision. Ask stays.
  - The chat uses the shared composer (attach, type, dictate, talk live to `VoiceLive`) and the one blue chat accent.
  - Build renames every "Reviews" label of the menu item and its screen (visible text and `aria-label`), the edit menu
    included. The agent chat pane's Chat / Reviews tab is a different control and keeps its name.
  - Generated by `tools/tasks.py` (styles in `tasks.css`); on the canvas since design pass 2 (#1663).

- **Library sync (2026-12-08):** shipped changes carried to the canvas and exported here: `HomeTilt` (game card tilt,
  #2161), `PlayStick` and the 20% resting stick on `PlayView` (floating stick, #1542), `PauseCredits` and the Credits row
  dropped from `Settings` (per-game credits, #2160), and `ComponentsShipped` (System page) with the three components.
  The canvas pages "Approved, building" and "Pending review" hold the approved menu family, settings and catalogue
  designs and the pending usage and workflow-in-chat designs as stills (`Ds*`, images in `assets-local/`); their
  prototypes are listed in [`screens.md`](../../docs/design/ogm-glass/screens.md). Only these boards were exported;
  the "ahead of canvas" exports above were left as they were.

- **Design pass 2 (core #1663, 2026-12-10, awaiting review):** every board that was ahead of the canvas is on it now
  (`GameSheet`, `AccessEntry`, `Versions`, `TitleSound`, `TitleSoundLandscape`, `NgFontsFilter`, the Tasks and Reviews
  list boards on the new page "Tasks & review scopes", and the games list states), plus six new boards, each with the
  one menu orb and its progress ring (the games list's sound and hammer orbs are gone, #2155, #1875):
  - `WorkflowProgress` (Review & activity): one request in the creator's words, its overall progress and estimate, the
    stages Mock, Prototype, Build, Check on a rail with the review gate above each (green when approved, orange when
    the next round waits on you), the parallel lanes working now (a waiting lane's bar is dashed), and the next round.
  - `VisualUpdates`: the request's stills, newest first, each with its capture time, how long ago and its lane.
  - `ChatReviews`: the ticket chat with the open round inside the conversation: A/B, a note, Send.
  - `TasksScopeChat`, `TasksScopeGame`, `TasksScopeAll` (Tasks & review scopes): the three scopes of Tasks on one
    switch: this conversation (the open round, then earlier rounds with their verdicts), one game by part of the game,
    and all games by section with each card's game named.
  - Generated by `tools/pass2.py` (styles in `pass2.css`).

## Use it

Serve from the repository root so pack art in `assets-local/` resolves:

```sh
python3 -m http.server 8000 --bind 127.0.0.1   # from the repo root
# open http://127.0.0.1:8000/prototypes/ogm-glass/
```

`index.html` shows every artboard (phone portrait by canvas page, phone landscape, desktop, system) as a scaled live
frame; click one to open it at full size (390×844, 844×390 or 1440 wide). Artboards link to each other as on the canvas.

Match each approved artboard exactly, down to layout, spacing, sizes, colours, type, radii and glass effects. Port
`glass.css` classes into shared components in `apps/web/src/components/` and check each screen with `gm design parity`
(core #1449, once it lands) against the artboard of the same name. Icon buttons keep their words in `aria-label` only.

## Images

- `img/` holds OGM's own art: the GM mark, the Open Game Maker 2000 logo and the Minerals icon.
- Game and pack art (SmallScaleInt sprites and scenes, Dusk Helm, Blobs VS Blocks and Goblin Cellar covers, the title
  town) is not committed. Pages load it from `assets-local/review/design-ogm-glass/img/` (gitignored, on the host and
  in every worker's `assets-local` symlink). Where it is missing, `fallback.js` draws a placeholder of the same size.
  `assets.json` lists every such reference: artboard, local path, source, size.

## Refresh from the canvas

1. With the Artifact tool, read `project/*.dc.html`, `project/glass.css` and `project/canvas.json` from the canvas
   artifact, and fetch any new `/_blob/<id>` assets (`scope: "assets"`).
2. Put the blobs in one folder under the file names in `tools/convert.py` `BLOBS` (the Catalogue's are `cat-*`) (add new ids there, with `True` only
   for OGM's own art), then run
   `python3 tools/convert.py <project dir> <blob dir> prototypes/ogm-glass assets-local/review/design-ogm-glass/img`
   and `python3 tools/index.py prototypes/ogm-glass`.
3. Screenshot the changed artboards at their canvas size and compare them with the canvas renders.

Boards made in the export (a generator in `tools/`) go to the canvas the other way: add each board's entry to
`canvas.json`, run `python3 tools/to_canvas.py prototypes/ogm-glass <project dir> <Board.html>...`, and publish the
`.dc.html` files, `canvas.json`, any new stylesheet and the `local/` images it prints (game art with no blob id, as
project files under `local/`) to the canvas in one patch. `convert.py` copies every stylesheet and maps `local/` back
to `assets-local/`.

`convert.py` drops the Claude Design runtime (`support.js`, `<x-dc>`, the inert `text/x-dc` script), moves each
`<helmet>` into `<head>`, rewrites `.dc.html` links and `/_blob/` URLs, and applies `PATCHES`: the 2026-11-27 global
`.pick` rule in `glass.css` squashed the square A/B choice tiles in `AgentChat`, `ChatA` and `ChatB`, so they get
`height:auto;display:block` back.
