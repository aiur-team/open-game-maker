# OGM app: full UX (canvas export)

This is an export of the Claude Design canvas "OGM app: full UX". The live canvas is on the kevinweaver2 login:
https://claude.ai/artifact/M2cJ3xA4665QVqc26Tgsgz (ported 2026-12-14 from the its.everdred copy
https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr, last changed at 1797300584-7428). The live canvas uses new blob
ids; this folder keeps the original ids (`~/.local/state/ogm/artifact-port/ux-canvas.idmap.tsv` maps them).

- Re-exported 2026-12-15 from version 1797339637-e9db of the live canvas (earlier exports: 1797300584-7428, 1797138793-33e7, 1797112244-8cb2, 1797016371-0661, 1797031595-de98,
  1797047536-afb5, 1797062506-120d, 1797064806-1ffe, 1797066771-e729, 1797068688-cfe1, 1797091876-5469,
  1797098160-6b22, 1797100681-57cc, 1797104574-ff92, 1797105522-ea0c, 1797106518-ab7f).
- The canvas has 18 pages and 343 artboards. Board files are under `project/`, and `boards/` and
  `project/canvas-meta.json` store their layout, order, pages and notes in the repository.

Other files in this folder:

- `gaps.md`: each artboard against prod, with picks and the Open choices.
- `components.md`: the canvas components against the UI library.
- `consolidation.md`: purposes that more than one UI serves.
- `signoff.md`: Kevin's verdict on each page and artboard.

For each design wave, capture fresh game images from the current serving build in the signed-in app shell. On the QA
host, run `gm qa drive --url <games-host-build-url> --journey <journey-file> --viewport <viewport> --out <private-dir>`.
Use a journey with a `shot` step at the scene shown on the artboard. Take the still from that run's journey folder
after confirming `journey-result.json` passed for the serving build and viewport.

## Catalogue filter (#2844)

`project/ABCatalogueFilters.dc.html` contains the phone card family, deep breadcrumb, filter sheet and its selected,
applied, reopened and empty states, plus the allowlist and desktop rail. Its pack counts and assets are the shared
browser's illustrative fixtures, not a check of the real library. The open sheet shows up to two existing catalogue
item images from the current view when a pack has at least two matches, and one image for a single match. The selected
sheet keeps its single previews. On phone, transparent single previews have no tile background or border; stacks fan
right with a thin outline around each image. Sub-pack labels omit SSI while it is the parent style in the breadcrumb.
The desktop rail retains its approved round-3 appearance. Kevin approved the phone sheet in round 6 (2026-12-17). Counts and stacked
previews reflect the current category, view and allowed-assets scope. A selected pack with no current matches keeps a
single preview from elsewhere in that pack. Pack previews use existing catalogue item images;
the fictional Example adventurers and Example monsters packs have no pack images and use the placeholder. The
pre-opened sheet panels are static reference states; use the unfiltered panel to try the interaction. The board is
registered in the per-board registry. Labelled local stills are in `stills/2844/`.

## Admin costs and emergency stop proposal (#3721)

`project/AdminCosts.dc.html` extends Admin > Resources (`/admin/budgets`) with every provider's cost, limits and the
emergency stop. It is one component with a `view` and a `layout`; the other 17 `AdminCosts*` boards import it at
402×874 and 1440×900: normal month, near a limit (`Near`), over a limit (`Over`), confirm stopping one provider
(`Stop`), everything stopped (`AllStopped`), no reading and an old reading (`Readings`), one provider opened
(`Provider`), confirm stopping all (`StopAll`) and turning one back on (`TurnOn`). All figures, dates and limits are
invented samples. Today's build allowances stay on the page, in the Build allowances section; the weekly user budgets and
the per-account table are unchanged and are not drawn. Awaiting Kevin's look.

These boards are not on the live canvas. On 2026-12-21 version 1797782647-58dc held 512 own files, the canvas's limit, so
no board can be added until unreferenced files are archived (see "Canvas sync and file budget").

## Canvas sync and file budget

Claude Design consumes a single `canvas.json`, but the repository stores `project/canvas-meta.json` and one
`boards/<board-id>.json` per artboard. Each board file contains `id`, the canvas `board` object and an `order` rank;
`null` keeps an artboard out of the canvas order. Ranks are integers or lists of integer strings and must be unique.
To add a board, copy a related file's shape, use the new `.dc.html` name as its `id` and filename, and generate its
rank after an existing ordered board:

```sh
python3 docs/design/ux-canvas/tools/canvas_registry.py --rank-after AppTaskScopes.dc.html --board-id NewBoard.dc.html
```

Use `--rank-after @start` to insert first, including in an empty registry. Paste the printed JSON value into the new
file's `order` field. The rank includes the board ID, so concurrent additions
at the same position do not collide and later boards can be inserted between them without changing existing files.
Pages and canvas notes remain in the metadata file; change them only when the design itself changes them.

The NUC canvas sync and artifact-bridge export must use the assembler at the boundary. Assemble the repo registry to a
temporary file and publish its contents as `project/canvas.json`; do not upload the `boards/` folder or the repo-only
metadata file to the canvas. Copy any new artboards into `project/` first, then import a downloaded live `canvas.json`
from outside `docs/design/ux-canvas/` and run the check. Run these commands from the repository root:

```sh
python3 docs/design/ux-canvas/tools/canvas_registry.py --export /tmp/ogm-canvas.json
python3 docs/design/ux-canvas/tools/canvas_registry.py --import /tmp/live-export/project/canvas.json
python3 docs/design/ux-canvas/tools/canvas_registry.py --check
```

Import preserves the existing ranks when only new boards are inserted, and refuses an incomplete export that would
drop repo boards. Reconcile changes to existing boards, pages and notes before importing: their values are taken from
the live export. Reconcile missing boards before importing. Registry tools coordinate concurrent reads and writes;
avoid editing board files directly while a sync or import is running. It rejects duplicate keys and invalid boards; CI rejects
malformed board files, duplicate IDs or ranks, missing artboards, unknown pages and a shared canvas registry anywhere under
`docs/design/ux-canvas/`. Move any such file outside that directory before importing it. The `--project <path>` option
points the tools to another project directory, with its registry in the sibling `boards/` directory.

Before each sync, export the current live canvas and count the own files in `project/` on both sides. The `_blob/`
directory is a sibling of `project/` and sits outside this count. Run the same read-only checker on the live export
and the repo mirror. For the repo mirror, run from the repository root.

```sh
python3 scripts/design/canvas-unreferenced.py docs/design/ux-canvas/project
```

Count the resulting live manifest by applying the planned additions and removals to the current live paths. If the
sync would go over 480 own files, archive unreferenced assets and aim for 470 or fewer. The canvas accepts at most
512 own files. Keep `glass.css`, `themes.css` and other shared styles. Inline small styles and scripts used by a
single artboard in its `<helmet>` or script block. Small artboard families can also share an existing stylesheet.

The checker scans `.dc.html`, `.css`, `.js` and the assembled canvas registry across the entire project, including Archive boards.
It requires the project manifest and every artboard listed there before reporting candidates.
It looks for assets in `assets/`, `previews/` and `prod/` and media files anywhere under `project/`. It lists an asset
only when its project-relative path, basename and stem are all absent. Review the list for references assembled
dynamically before pruning. Copy each selected file to a durable archive outside the project, preserving its path in
a manifest with `path`, `sha256` and `bytes` columns. Verify the copy's SHA-256 and byte count against its source
before removing it. Every removal needs its archive copy and manifest row first.

When pruning and inlining leave too little headroom, move still-used media into the canvas's asset store. Keep the
artboards and their archive status. Copy and verify each original file, upload the unchanged bytes with
`upload_asset`, then replace the source path with the returned `/_blob/<id>` in the artboards. Check all uses of
the old path before removing it. For the repo mirror, keep the same bytes in the sibling `_blob/` directory and
use its blob ID, which may differ from the live ID.

Apply the reviewed file edits and removals together in a single patch publish based on the latest live version.
Preserve live edits in `Games.dc.html`, `AccessEntry.dc.html`, `Export.dc.html`, `glass.css` and `canvas.json`.
Re-export after publishing to verify the live count and the patch, and apply the same cleanup to the repo mirror.
Capture before and after stills for any artboards whose styles or scripts move.

## Viewing offline

```
cd docs/design/ux-canvas && python3 -m http.server 8765 --bind 127.0.0.1
```

Open http://127.0.0.1:8765/ for `index.html`, which shows every artboard by page (generated from
the canvas export). An artboard also opens straight from disk (`file://…/project/<Name>.dc.html`) when Chromium runs
with `--allow-file-access-from-files`; support.js then points the absolute `/_blob/<id>` paths at this folder's `_blob/`.

`project/support.js` is a local stand-in for the canvas runtime, which the artifact supplies at serve time. It does
these things:

- fills the `{{holes}}` from each artboard's script and re-renders on `setState()`
- runs `<sc-if>`, `<sc-for>`, `onClick="{{fn}}"` and `ref="{{fn}}"`
- mounts `<dc-import name="X">` components from `X.dc.html`, with their attributes as props (the AB* and
  Resources* artboards use these)
- re-types the SVG blobs, which have no file extension
- applies each artboard's `data-props` defaults, so ChatComposer opened alone shows its idle "Message" state on a
  plain page

Small runtime differences from the canvas are possible.

Run the browserless preview and handoff regression tests from the repository root:

```sh
pnpm exec vitest run --root docs/design/ux-canvas --maxWorkers=2 filter-sheet.test.mjs preview.test.mjs prototype.test.mjs verify-proto.test.mjs export.test.mjs saves-recovery.test.mjs
```

`export.test.mjs` lists any missing `_blob/` files alongside the project files that reference them.

## Files kept out of git (over 1 MB)

These files are on the host, at the same paths under `~/games/open-game-maker-2000/assets-local/design/ux-canvas/`:

- `_blob/cf800d793cb7c2159afcaaa5b1aeb355` (Goblin Cellar logo)
- `project/previews/0fe5d59178ed.mp3`, `1e77b1e1b727.mp3` and `23ab977124ca.mp3` (NgMusic previews)

Copy in the previews to hear those tracks offline.

## Pages → artboards

- **Start** (11): Main, TitleSound, SignIn, Join, Account, ProdTitle, ProdSignin, ProdJoinInvalid, ProdWelcome, ProdConnectGithub, ProdTitleSignedin
- **Games** (14): Games, GamesOpen, GamesOpenPlayer, AccessEntry, Versions, Access, ProdGames, ProdGamesMenu, ProdGamesDetailGc, ProdGamesDetailTags, ProdSlugGc, ProdVersionsGc, ProdReleasesGc, ProdMergeGc
- **New Game** (25): NgGenre, NgLook, NgAdjust, NgAdjustPacks, NgAdjustAssets, NgSummary, NgFonts, NgFontsSearch, NgFontsFilter, NgFontsPicked, NewGameChat, NewGameChatLandscape, NewGameChatDesktop, ProdNewGenre, ProdNewVibe, ProdNewFamily, ProdNewWorld, ProdNewPlayers, ProdNewView, NgVibe, NgWorld, NgPlayers, NgLogo, NgLogoLandscape, NgLogoDesktop
- **New Game: sound** (13): round 2 (latest): NgSoundA, NgSoundALandscape, NgSoundAEffects, NgSoundAEffectsLandscape, NgSoundB, NgSoundBLandscape, NgSoundFilters; round 1, superseded: NgMusicA, NgMusicALandscape, NgMusicB, NgMusicBLandscape, NgMusicC, NgMusicCLandscape
- **Play** (13): PlayView, PauseMenuPlayer, PauseMenu, BugReport, LimitReached, ProdPlayGc, ProdPlayGcMenu, ProdSliceGc, ProdPlayRef, ProdShowcase, ProdLive, ProdNotFound, ProdPlayGcBug
- **Edit** (22): Conversation (pending, #3086/#2973), Editor, EditMenu, EditorPicks, Visuals, Arena, CatEditorAnim, CatEditorMusic, AgentChat, VoiceLive, ProdEditGc, ProdAssetsGc, ProdEditShell, ProdEditShell844x390, ProdEditShell820x1180, ProdEditShell1180x820, VoiceLiveFull, VoiceLiveFullLandscape, VoiceLiveFullDesktop, ComposerCost, ComposerCostOver, EditorReviewLoop (pending, #3314)
- **Editor v2** (36): V2CellarArena, V2CellarArenaLandscape, V2CellarArenaDesktop, V2CellarSound, V2CellarSoundLandscape, V2CellarSoundDesktop, V2BlobsSound, V2BlobsSoundLandscape, V2BlobsSoundDesktop, V2DuskArena, V2DuskArenaLandscape, V2DuskArenaDesktop, V2LokiArena, V2LokiArenaLandscape, V2LokiArenaDesktop, V2LokiTuning, V2LokiTuningLandscape, V2LokiTuningDesktop, V2RestoreBound, V2RestoreBoundLandscape, V2RestoreBoundDesktop, V2PlaceDrag, V2PlaceDrop, V2PlaceEdit, V2PlacePlay, V2SceneNew, V2SceneFloors, V2SceneCrypt, V2SceneSettings, V2ScenePool, V2SceneTry, V2SettingsArena, V2SettingsMap, V2SettingsArenaLandscape, V2NavCollapsed, V2NavCollapsedLandscape
- **Play / Edit test** (14): CellarLinks, CellarPlay, CellarPlayLandscape, CellarPlayTablet, CellarVictoryPortrait, CellarDefeatPortrait, CellarVictoryLandscape, CellarDefeatLandscape, CellarVictoryTablet, CellarDefeatTablet, CellarStates, ProdPlayGcPe, ProdPlayGcMenuPe, ProdSliceGcPe
- **Review & activity** (12): Review, Activity ("Activity · list"), ActivityBoard, TicketChat, BuildOrder ("Activity · timeline"), ActivityBuildOrder, ActivityListDesktop, ActivityBoardDesktop, BuildOrderDesktop ("Activity · timeline, desktop"), ActivityBuildOrderDesktop, ProdReviewQa, ProdReviewBlobs
- **Catalogue** (24): CatHome, CatAnim, CatAnimCompare, CatAudio, CatModel, CatMap, CatFlag, CatAllowlist, CatAllowAdd, ProdCatalogue, ProdCatalogueFilters, AssetBrowser, ABCatalogue, ABCatalogueStates, ABNewGame, ABEditorPicks, ABChat, ABAllowlist, ABSound, ABCatalogueDesktop, AssetScope, AssetScopeStyles, AssetScopeLandscape, AssetScopeStylesLandscape
- **Settings & admin** (31): Settings, Resources, Admin, Users, UsersInvite, UserType, ProdSettings, ProdSettingsCredits, ProdSettingsEnergy, ProdAdmin, ProdAdminMembers, ProdAdminInvites, ProdAdminUsers, ProdAdminBudgets, ProdAdminEnergy, ProdAdminBuilds, ProdAdminBuildDetail, ProdAdminIntake, ResourcesGames, ResourcesAdmin, ResourcesDesktop, ResourcesGamesDesktop, ResourcesAdminDesktop, SettingsGithubOff, AdminImport, AdminImportError, AdminImportDone, AdminMail, AdminMailOpen, AdminImportDesktop, AdminMailDesktop
- **Future** (9): Saves, Forks, ForksStates (pending, #2967), MapBrowse, ExternalGames, ModelSettings, SavesSlot, SavesLandscape, SavesDesktop
- **Landscape & desktop** (31): TitleSoundLandscape, GamesLandscape, PauseLandscape, EditorLandscape, ArenaLandscape, AccessLandscape, UsersLandscape, CatHomeLandscape, NgAdjustLandscape, NgFontsLandscape, EditorDesktop, CatHomeDesktop, NgAdjustDesktop, NgFontsDesktop, DevPanelKit, ProdGamesLandscape, ProdPlayGcLandscape, ProdEditGcLandscape, ProdCatalogueLandscape, ProdSettingsLandscape, ProdGamesDesktop, ProdPlayGcDesktop, ProdEditGcDesktop, ProdCatalogueDesktop, ProdSettingsDesktop, ProdAdminDesktop, ProdAdminMembersDesktop, ProdAdminInvitesDesktop, ProdAdminBudgetsDesktop, ProdAdminBuildsDesktop, ProdAdminBuildDetailDesktop
- **Open choices** (9): BannerA, BannerB, BannerC, ChatA, ChatB, StartA, StartB, PicksTabs, PanelDrawer
- **Coverage** (1): Coverage
- **System** (6): Tokens, Components, CatKit, ChatComposer, Themes, ThemeOptions
- **Handheld** (51): ExportMore, ExportDevice, ExportChecking, Export, ExportBlocked, ExportIncompatible, ExportDone, ExportDeviceLandscape, ExportCheckLandscape, ExportDoneLandscape, ExportCheckDesktop, ExportDoneDesktop, Player, PlayerSettings, PlayerMatch, PlayerOnline, PlayerNearby, PlayerWaiting, PlayerName, PlayerLibrary640, PlayerSettings640, PlayerMatch640, PlayerOnline640, PlayerNearby640, PlayerWaiting640, PlayerName640, Cursor, CursorDrag, CursorPad, CursorPortrait, SettingsControls, SettingsControlsHide, GameControls, ExportSdWriting, ExportSdWritten, ExportDeck, ExportDeckDone, ImportDrop, Sync, ImportUnknown, ImportNothing, SavesFromDevice, ScoreClaim, ScoreClaimed, ScoresFlagged, ExportPersonal, ExportMorePlayer, GameMore, PlayerScoreQR, PlayerScoreQR640, CursorPC

## Click-through prototype (2026-12-14, core #3034)

The canvas is also a click-through prototype of the whole app, ahead of prod: play it at
https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#play-Main, any screen at `#play-<Board>`, every screen at
`#play-Screens`. `prototype-map.md` names the one current board per screen; `project/prototype-links.json` wires the
hotspots; `tools/build-proto.py` builds `project/proto.js`, adds its script line and `data-proto` to every board the
links name, and writes `project/Screens.dc.html`; `tools/verify-proto.mjs` checks the flow on a local render. 73
superseded boards moved to the canvas's Archive page (listed in `prototype-map.md`).

This sync added the canvas files the export lacked (the Report* bug-report boards, VersionsLandscape, VersionsDesktop,
`menu-design.css`, `menu-preview.js`, `report-review.css`) and took `canvas.json` from the canvas. Some other files
differ from the published canvas: the merge retains main's newer preview fixes and adds the prototype script line.
The published artifact has not been updated with those merge changes.

## Changes in 1797339637-e9db (this export)

Synced from the live canvas on 2026-12-15. The boards below are drafts for open tickets; Kevin's picks on them are
pending, not approved (see `signoff.md`).

- Conversation (new, Edit): game conversation states (#3086, #2973). AgentChat, TicketChat and NewGameChat link to it;
  ChatComposer's send hands the sent text to its host.
- ForksStates (new, Future): the owner fork card, player view and empty and merging states (#2967); Forks links to the
  version tree and ForksTree is redrawn (pc/2967).
- ExternalGames is now "Source and updates", with matching changes to GameSettings and GamesOpen (#2958,
  pc/2958-external-game-design).
- `_blob/cba57211a7252590dd9c2d98e1da74a3` (Goblin Cellar thumbnail, referenced by the Games boards) is now in git
  (also added by #3092).

## Changes in 1797138793-33e7

Kevin's review of the r12 Editor v2 cards (#2871, 2026-12-12), applied as r13. Only his notes changed the canvas:

1. **Goblin Cellar flows** ("no background once you drag off the card, make item start to animate if it has an idle
   animation. some of the chosen settings aren't needed like "placement" and some should be sliders not buttons"):
   a dragged item is the item alone, with a drop shadow and no card (`.held` in `editor-v2.css`; Place 1 and Scene 3).
   The Goblin Brute has an idle clip in the game, so once off the card it plays an idle loop (`.idle`, a CSS stand-in
   for the clip; Place 1 to 3). The gravestone has no idle and stays still. Settings: Placement is gone; Quick spawn,
   Floor shown, Scenes and How often are sliders.
2. **The House of Loki** ("add top level arena to choose between all enemies and stats to test"): a new Arena category
   before Tuning, with three new artboards (V2LokiArena, V2LokiArenaLandscape, V2LokiArenaDesktop): Enemies or Bosses,
   one picked, its health, damage, speed and how many, then Test. Enemy and boss names come from the game's ROM; the
   cards use line art because the live build gave no enemy capture. The background (`assets/ev2/loki-floor.jpg`) is the
   live build's intro art. The Tuning artboards gain the Arena tile.
3. **Blobs VS Blocks** ("map now makes no sense with new redesign and background, remove that tab"): the Stage tab is
   gone from the category nav, and V2BlobsStage, V2BlobsStageLandscape and V2BlobsStageDesktop are removed (the artifact
   also had to stay within its 512-file limit).

Approved and unchanged: RestoreBound, Dusk Helm, Goblin Cellar Arena desktop, Sound and the collapsed navs, Blobs Sound
(apart from the Stage tile). Goblin Cellar Arena phone and landscape were left unpicked and are unchanged.

The repo export keeps its own preview fixes (#2917 and earlier), which were never published to the artifact: chat
composes in place, the catalogue card opens ABCatalogue, Loki has a Sound category, drafts are listed apart from the
dungeon pool. The r13 changes are applied on top of them here.

## Changes in 1797112244-8cb2

Design wave 12: Editor v2 (#2871, in hold:design), a new page beside Edit. The v1 Edit artboards are unchanged. It
draws the brainstorm (research ebe70e4aa) and the per-game hierarchies (issuecomment-7660014845) with Kevin's notes
relayed on the ticket: a category nav in the top bar (screenshot tiles where a capture exists, line art otherwise), the
four-tool nav on the left (Select, Hand, Trash, Edit) that collapses to one orb, a bottom drawer in portrait or a right
panel in landscape and desktop (never both), the chat pinned at the bottom, Sound as a top-level category with Music and
Effects and slots by where they play, and +/− as the one list control for song and scene pools. Rows: Goblin Cellar,
Blobs VS Blocks, Dusk Helm, The House of Loki and RestoreBound in phone portrait, phone landscape and desktop; three
Goblin Cellar flows (place a monster in the Arena, build a scene for the dungeon pool, Settings per category); the
collapsed navs. Each game's outline is a sticky beside its row. New files: `V2*.dc.html` (36), `editor-v2.css`
(layout only, on `glass.css`, `catalogue.css` and `asset-browser.css`) and `assets/ev2/` (pack thumbnails and game
captures). Every new artboard waits for his look (see `signoff.md`).

## Changes in 1797106518-ab7f

Kevin's wave 11 Needs-changes note of 2026-12-12 (r11) on the cost estimate over the balance (#2622, "~12 stays while,
only warning is highlighted", "while" read as "white"). On ComposerCostOver the "~12%" Minerals pill is the plain pill of ComposerCost (`.cost`,
no `.over`), and only the "8% left" warning pill keeps the orange highlight. ComposerCost is signed off and unchanged;
`chat.css` is unchanged. ComposerCostOver waits for his look (see `signoff.md`). No other file changed.

## Changes in 1797105522-ea0c

Kevin's wave 10 Needs-changes note of 2026-12-12 (r10) on two-way voice (#2617, "still show text appearing in left and
right chat bubbles like regular chat to show who is saying what"). VoiceLiveFull's live transcript is the regular chat
thread (`.thread` and `.msg` from `glass.css`, `.chat .msg.me` and `.msg.a` from `chat.css`): the creator's words in
blue bubbles on the right, the agent's in dark bubbles on the left, its reply appearing as it speaks; older turns fade
out at the top. The orb, timer and controls are unchanged. VoiceLiveFullLandscape and VoiceLiveFullDesktop import it
and follow. It waits for his look (see `signoff.md`). No other file changed.

## Changes in 1797104574-ff92

Kevin's wave 8 Needs-changes notes of 2026-12-12 (r9). Every changed artboard waits for his look (see `signoff.md`):

1. **Work card gradients** (#2539, "make colors gradient prettier, sometimes two colors in random patterns"):
   `workcard.css` has twelve placeholder gradients (`.wk-ph` g0-g11), each two token colours as a linear at one of
   several angles, a radial glow or a two-blob mesh, still fixed per item id. Activity and Resources pick from twelve.
2. **Asset scope** (#2382, "players will not know these names, they should be cards with thumbnails"): four new
   artboards on the Catalogue page, AssetScope, AssetScopeStyles, AssetScopeLandscape and AssetScopeStylesLandscape.
   Each artist or style is a catalogue tile showing its own assets with the name under it; tap to include, exclude,
   clear. The approved Packs list is not drawn.
3. **Cost estimate** (#2622): out of the composer input and into pills at the top right of the "Which one?" card
   (ComposerCost); over the balance, a warning "8% left" pill sits left of the orange "~12%" pill (ComposerCostOver).
   `chat.css` gains `.ask-hd` and `.cost-pills`.
4. **Saves** (#2618): every save row, auto and manual, shows a game screenshot on the left fading behind the date and
   time; no number circles or slot names (Saves, SavesSlot, now "History", and the copy-from-device view in Sync).

`canvas.json` gained the four AssetScope frames. The Saves preview test expects the new open-link label.

## Changes in 1797100681-57cc

Kevin's wave 7 Needs-changes notes of 2026-12-12 (r8):

1. **Play nearby match** (#2691): Play, Play online and Play nearby share the game logo's row; logos sit centred in a
   fixed logo box, so Dusk Helm's narrower logo no longer hugs the left (PlayerMatch, PlayerMatch640).
2. **Player library** (#2657): the GM logo replaces the red OGM badge, also on the install guide's launcher tile.
3. **Export** (#2664): personal use is a licence status, not a choice: a warning triangle with "Personal use only" and
   "Some assets are not licensed for publishing or resale" (ExportBlocked, ExportPersonal), or a tick with "Licensed
   for publishing". No checkbox and no "Who it's for" choice; Download is always open.
4. **Work cards** (#2539): tickets without a screenshot get a per-id gradient from a six-token palette at the image
   card height (`workcard.css` `.wk-ph`), in Activity and Resources.
5. **Activity** (#2584): board columns Backlog, Todo, In progress, In review, Done; the build order is drawn like the
   aiur dashboard (top-down S-curves with arrowheads, green cleared, red blocking) without needs/blocks tags; the
   desktop list is a table with a still column and a 10px bar; ActivityBoardDesktop shows the board.

The preview tests check the licence status instead of the flag.

## Changes in 1797098160-6b22

The on-screen keyboard is QWERTY (#2711, missed in r7): PlayerName and PlayerName640 show Q-P / A-L / Z-M rows with
Shift, Delete, Space and Done on the dark card keys, keeping the aqua d-pad focus ring.

## Changes in 1797091876-5469

Kevin's review notes of 2026-12-12 on the handheld and held screens. Every changed artboard waits for his look (see
`signoff.md`):

1. **No light grey cards** ("remove that light gray card style from UI library and canvas and in app completely. darker
   and more transparent"): `glass.css` adds `--card-fill-strong` (rgba(14,13,20,.58)). Every grey `rgba(57,54,67,…)`
   fill (buttons, pills, tags, switches, controls, the agent chat bubble) now uses `--card-fill-hi` or
   `--card-fill-strong`, in `glass.css`, `chat.css`, `asset-browser.css`, `resources.css` and the artboards that set it
   inline (Access, AccessLandscape, Activity, Editor, EditorDesktop, Games, GamesLandscape, GamesOpen, GamesOpenPlayer,
   Users, UsersInvite, UsersLandscape, UserType, VoiceLiveFull). The handheld focus state is the aqua ring on a dark
   row, not a light grey card.
2. **Card lists** ("always use card lists when listing in UI vs individual cards with rounded corners and gaps for
   each"): `glass.css` joins rows that follow each other into one card with divided rows: automatically in a `.sec`, and
   with `.rows` on other columns of rows (`--lgap` is that column's gap). The segmented `.grp` lists (AccessEntry,
   Settings, SettingsControls, Versions, ExternalGames, GameControls) lost their 2 px gaps. Applied in Activity (list,
   build order), Resources, Saves, NgSummary, CatKit, CatAllowlist, NgAdjustDesktop, PauseLandscape, the install
   guides in Export, and every Player list. Grids of tiles (menus, device pickers, sprites) are unchanged.
3. **Player library** (#2657, "use lists cards for games list and logos instead of text"): one list with game logos in
   the rows (Blobs VS Blocks, Goblin Cellar, Dusk Helm, RestoreBound) and Settings / Sync scores as one two-part list.
4. **Play nearby** (#2691): the list is headed "Wi-Fi · Home-5G" and the Play nearby chip uses the Wi-Fi icon.
5. **Export** (#2664, "all the game export menus should be from the root game select settings cog"): Download moved
   to the game's settings sheet (AccessEntry, and ExportMore, now "Game settings"), and players get a cog with
   Download only (GamesOpenPlayer, ExportMorePlayer). The in-game More page has no Download (GameMore; GameControls
   goes back to it). A rights conflict shows a "Personal use only" flag; Download stays locked until it is set
   (ExportBlocked, ExportPersonal). Closing and Done go back to the games list.
6. **PC controls** (#2701): CursorPC, 1440×900: WASD walk, mouse look, left click attack, right click block, no
   on-screen controls and no virtual cursor (`Cursor` gains `layout="desktop"` and `mode="pc"`).
7. **Score claim QR** (#2671, "there's no QR"): PlayerScoreQR and PlayerScoreQR640, the Mini after a high score with
   the QR a phone scans to claim it. The offline preview uses the sample payload `https://example.invalid/s#mock-score`
   and links the caption to the phone's claim artboard.
8. **Logo step** (#2590): NgLogo, NgLogoLandscape and NgLogoDesktop are a logo chat: the generated logo on a
   transparent (checkerboard) ground, marked AI-generated; a message with fonts liked and disliked from the catalogue
   (the Aa button opens an in-chat preview of the font picker); the generated options in the reply; the shared composer.

Six artboards are new and `canvas.json` gained their frames and new titles. The repository's local corrections to
`Export.dc.html` and `Saves.dc.html` are now on the canvas too. The offline Player preview includes a lossless WebP copy
of the Goblin Cellar logo at `project/previews/goblin-cellar-logo.webp`. The same 17 logo alt texts read
"Open Game Maker".

The repository preview also carries local review corrections to the shared list spacing, export navigation and
personal-use toggle, score claim link, PC control labels, and logo composer.

## Changes in 1797068688-cfe1

The handheld design pass adds a new **Handheld** page with 45 artboards. The Executor designed them on 2026-12-12, and
Kevin has not looked at them yet (see `signoff.md`):

- **Download from the game menu: device, check and choose, rights blocked, not a handheld game, downloaded and the install guide (phone, landscape, desktop)** (#2664): ExportMore, ExportDevice, ExportChecking, Export, ExportBlocked, ExportIncompatible, ExportDone, ExportDeviceLandscape, ExportCheckLandscape, ExportDoneLandscape, ExportCheckDesktop, ExportDoneDesktop.
- **Handheld player: library and settings, at 752×560 and 640×480** (#2657): Player, PlayerSettings, PlayerLibrary640, PlayerSettings640.
- **Multiplayer: play online or nearby, rooms, Minis, waiting for players (752×560 and 640×480)** (#2691): PlayerMatch, PlayerOnline, PlayerNearby, PlayerWaiting, PlayerMatch640, PlayerOnline640, PlayerNearby640, PlayerWaiting640.
- **Letter grid name entry (752×560 and 640×480)** (#2711): PlayerName, PlayerName640.
- **Pointer: touch-drag, drag held, gamepad, portrait** (#2701): Cursor, CursorDrag, CursorPad, CursorPortrait.
- **On-screen controls in Settings and the play menu** (#2640): SettingsControls, SettingsControlsHide, GameControls.
- **Write to SD card: writing, done** (#2668): ExportSdWriting, ExportSdWritten.
- **Steam Deck: live device, installer guide** (#2683): ExportDeck, ExportDeckDone.
- **Import from a card: drop, preview counts, unknown device, nothing new** (#2667): ImportDrop, Sync, ImportUnknown, ImportNothing.
- **Saves: copy from device** (#2670): SavesFromDevice.
- **Score claim by QR: claim, claimed** (#2671): ScoreClaim, ScoreClaimed.
- **Owner review: flagged scores** (#2672): ScoresFlagged.

The canvas update adds the Handheld page and notes in `canvas.json`. No new `_blob/` file is referenced. The same 17
logo alt texts read "Open Game Maker".

The repository preview carries local corrections to the canvas files. `Export.dc.html` links to the matching
layout and device artboards, keeps Credits as a placeholder and shows the selected firmware label, zip and launcher folder.
`Saves.dc.html`, `Admin.dc.html` and `AdminImport.dc.html` link only the rows represented by the available save history,
member and mail detail artboards. `Sync.dc.html` keeps the Dot Chase action disabled until the matching destination
artboard exists. `Access.dc.html` and `AccessLandscape.dc.html` have no grey sheen on their cards (creator 2026-12-18, #3385),
and the people on them, on `GamesOpenPlayer.dc.html` and on `Handheld2933.dc.html` have invented names.

## Changes in 1797066771-e729

The held-screens design pass. The Executor designed these screens on 2026-12-12, and Kevin has not looked at them yet
(see `signoff.md`). 22 new artboards:

- **Two-way voice, full screen** (#2617): VoiceLiveFull, VoiceLiveFullLandscape, VoiceLiveFullDesktop (Edit page).
- **Composer cost estimate** (#2622): ComposerCost and ComposerCostOver (Edit page): the Minerals range beside Send once
  there is text, and the over-balance state. ChatComposer and `chat.css` changed with it.
- **Cloud saves** (#2618): Saves is now "Cloud saves (#2618)", plus SavesSlot, SavesLandscape and SavesDesktop (Future).
- **GitHub in Settings** (#2616): SettingsGithubOff; Settings gained a GitHub row and grew to 390×970.
- **Admin import and mail** (#2621): AdminImport, AdminImportError, AdminImportDone, AdminImportDesktop, AdminMail,
  AdminMailOpen, AdminMailDesktop (the mail views are AdminImport with `view="mail"`). Admin changed with them.
- **New Game steps** (#2580): NgVibe, NgWorld and NgPlayers; NgGenre and NgLook changed.
- **New Game logo** (#2590): NgLogo, NgLogoLandscape, NgLogoDesktop.
- **Resources** (#2539): Resources changed.
- No handheld design pass was live in this version. No new `_blob/` file is referenced. The same 17 logo alt texts read
  "Open Game Maker"; every other file matches the canvas's sha256.

## Changes since 1797062506-120d

- **Settings, wave 4** (#2583): one user list component for every list of users. `glass.css` adds `.ulist` (one glass
  card with divided rows) and `.ua` avatars coloured by role (admin blue, maker purple, player green, owner yellow).
  Users, UsersLandscape, Admin, Access and AccessLandscape use it, and Components shows it.
- The held-screens design pass (#2617, #2618, #2621, #2622, #2616, #2580, #2590, #2539) had not published anything
  when this version was taken: no other file changed.
- The same 17 logo alt texts read "Open Game Maker" here (the canvas has the retired name). Every other file matches the
  canvas's sha256.

## Changes since 1797047536-afb5

Themes wave 2 and the wave 3 passes on Activity, Games and menus, the asset browser and Settings:

- **Themes, wave 2** (#2489): new **ThemeOptions** artboard ("Theme options", System page): Dark, Light A · Sunrise and
  Light C · Prism, with the input options on light (A, a lighter wash, recommended; B, a darker wash) and the progress
  edge options. `themes.css` gained the wave 2 rules: bright buttons and orbs keep their coloured glow in every theme,
  flat inputs on light.
- **Shared card tokens** (wave 3): `glass.css` defines `--card-fill`, `--card-fill-hi` and `--card-gloss`, darker card
  fills that replace the old `rgba(57,54,67,…)` fills on rows, wells, meters, rim rows and the sound album cards.
  `workcard.css`, `catalogue.css` and `asset-browser.css` use them. Bright orbs and action pills (`.orb.go/new/rec/live`,
  `.act.go/danger`) glow in their own colour.
- **Activity** (#2502): five new artboards, all importing Activity: ActivityBoard (`view="kanban"`), ActivityBuildOrder
  (`view="build"`), ActivityListDesktop, ActivityBoardDesktop (a ticket open) and ActivityBuildOrderDesktop. Activity is
  now "Activity · list". BuildOrder and BuildOrderDesktop changed too, and BuildOrderDesktop moved from Landscape &
  desktop to Review & activity.
- **Chat**: ChatComposer and `chat.css`, with Editor, EditorLandscape, EditorDesktop and VoiceLive.
- **Games and menus** (#2551): GamesOpen and GamesOpenPlayer (Play is a play icon), PauseMenu (work cards), EditMenu,
  LimitReached, Components and Tokens.
- **Asset browser and sound** (#2538): AssetBrowser, the four NgSoundA* artboards, `asset-browser.css`.
- **Settings** (#2583): Settings, Admin, Users, UsersInvite, UserType and UsersLandscape share one header: no GM logo,
  Back level with the menu orb, the title centred.
- The same 17 artboards carry the retired product name in their logo alt text on the canvas, and this export again
  changes it to "Open Game Maker". Every other file matches the canvas's sha256. No new `_blob/` file is referenced.

## Changes since 1797031595-de98

Four design passes, then asset browser round 3:

- **Pass A, round 2** (Games, SignIn, Components): menu rows are flat, like prod; Toast, orbs and pills on Components.
- **Pass b** (AssetBrowser, the NgSound* artboards, ABSound): `asset-browser.css` changed; NgSoundAEffects no longer
  uses `_blob/b4a06fdf…` (kept, now unreferenced).
- **Pass C** (Activity, chat, gas icon): BuildOrder and BuildOrderDesktop became Activity's Timeline view (they import
  Activity with `view="gantt"`). New **ChatComposer** artboard and `chat.css`: the one chat bar, imported by AgentChat,
  ChatA, ChatB, VoiceLive, TicketChat, NewGameChat, ABChat, Editor, EditorLandscape, EditorDesktop and Components.
- **Pass D** (themes): new **Themes** artboard (Dark, Light A · Sunrise, Light C · Prism) with `project/themes.css` and
  the images in `project/assets/lib/` (dungeon.png, gas.svg, minerals.svg, goblin-fight.webp, goblin-play.webp). Tokens
  grew to 1440×2000 and also loads `themes.css`.
- **Asset browser round 3** (1797046918-4b5c, then `asset-browser.css` again in 1797047536-afb5).
- The canvas note over sound round 1 now reads "Round 1 · Superseded".
- The canvas put the retired product name back in 17 artboards' logo alt text. This export changes it to "Open Game
  Maker", so those 17 files differ from the canvas by that text only. Every other file matches the canvas's sha256.

## Changes in 1797031595-de98

- **One asset browser** (catalogue page, note "One asset browser"): AssetBrowser plus seven host artboards (ABCatalogue,
  ABNewGame, ABEditorPicks, ABChat, ABAllowlist, ABSound, ABCatalogueDesktop), with `asset-browser.css`. This folds in
  the `asset-browser/` copy from PR #2557. Kevin's review on 2026-12-11 (#2538) is applied on the canvas:
  - An allowed asset gets a green thumbs-up circle and a selected one a blue checkbox. There is no "In-game" tag.
  - The selection bar is icon-only: thumbs up, thumbs down, and a message icon that attaches the selection to chat.
  - Prod's glossy glass border on the artboards and the chat chips.
  - A pack sub-filter and a sort control beside the breadcrumbs.
  - Category cards show a scene thumbnail, else a 2×2 sprite mosaic when the card holds more than 4 items.
  - Dusk Helm's thumbnail (`_blob/4397239b…`) is a crop of its goblin cave.
- **Resources** (Settings & admin, #2539): Resources is now "Resources · game editor", and there are five new artboards
  (ResourcesGames, ResourcesAdmin and the three Desktop variants), with `resources.css` and `workcard.css`. Ticket lists
  use work cards: the screenshot on the left, fading into the card, and the title centred over the right. Per game, the
  card uses the game thumbnail and title. Gas uses prod's icon.
- **Picks from #2502** applied on the canvas (#2551): toast Play orb and glossy rim, menu-row icons with prod's glass,
  "Pick up to 3" circles on NgGenre, album nesting with prod cards on NgSound, the List/Board/Timeline switch on
  Activity. Games, SignIn and the game cover were changed to match prod.
- `glass.css` gained an opt-in `rim` class (prod's glass rim and gloss) and the nested sound cards. The Activity and TicketChat artboards use work cards.
- `_blob/3a9e82c6…` (the gas icon, an SVG) was served only as text. It was rebuilt byte for byte from its source SVG,
  and its sha256 matches the canvas.
- The retired name in the image alt text now reads "Open Game Maker".

## Prod stills recaptured 2026-12-11

The 12-02 stills in these Prod* artboards showed broken game images, blank game frames or white pages. Each was
recaptured on prod with the QA account (Chromium, DSF 2) and republished to the artifact. The play stills show Goblin
Cellar's title and loading art, not gameplay. The notes in the artboards still give the date as 2026-12-02.

- ProdAssetsGc, ProdCatalogueLandscape
- ProdEditGc, ProdEditGcDesktop, ProdEditGcLandscape
- ProdGames, ProdGamesDesktop, ProdGamesDetailGc, ProdGamesDetailTags, ProdGamesLandscape, ProdGamesMenu
- ProdMergeGc, ProdNewFamily
- ProdPlayGc, ProdPlayGcBug, ProdPlayGcDesktop, ProdPlayGcLandscape, ProdPlayGcMenu, ProdPlayGcMenuPe, ProdPlayGcPe
- ProdSettingsDesktop, ProdSettingsEnergy, ProdSettingsLandscape, ProdSlugGc

## Known issues in the canvas

- Thirteen artboards link to `NgFonts.html` and thirteen to `NewGameChat.html`. The files are `.dc.html`, so those
  links go nowhere.
- ProdSettingsEnergy shows "Sign in again" on prod, although the QA account is signed in.
