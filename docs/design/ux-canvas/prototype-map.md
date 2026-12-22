# OGM app: click-through prototype map

The canvas "OGM app: full UX" (https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr) is the target the app catches up
to (Kevin, 2026-12-14). Play it from the title at `https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#play-Main`; any
screen opens at `#play-<Board>`, and `#play-Screens` lists every screen. In the prototype a small bar at the left edge
opens that list and switches between the phone, landscape and desktop boards of the screen.

How a board is chosen for a screen:

1. the newest design Kevin approved or reviewed, even when prod differs;
2. else the newest board for that screen;
3. a prod still only where no board exists at all (marked as a gap).

Prod status: **matches**, **behind** (prod lags the design: a catch-up item) or **missing in prod** (no such screen:
a catch-up item). Prod captures and side-by-side sheets are in `assets-local/design-parity/` on the host (not in git).

Files (in `project/` of the export and on the canvas):

- `prototype-links.json`: the screens and their hotspots (board → CSS selector and text → target board), redirects
  from archived boards to their replacements, and `area` hotspots on prod stills. The source of truth.
- `proto.js`: built from it by `tools/build-proto.py`, which also adds the `proto.js` script line and
  `data-proto="<Board>"` to every board the links name and writes the `Screens` index board. The layer acts only
  outside the canvas view (Play, focused view, a board opened alone).
- `tools/verify-proto.mjs`: renders every screen locally and checks that every hotspot matches an element, every target
  exists, no screen is a dead end, and a real click path navigates.

Superseded boards are on the canvas's Archive page (a page change only; no file was deleted). Their old pages are
listed in the Archive section below.


## Start

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Title | `Main` (+ TitleSoundLandscape) | Prod's current logo ('Open Game Maker', no '2000' banner) and no menu orb (Kevin 12-14 prototype picks, #1788, #1789); Start stays solid green (#2977) | / | StartB, ProdTitle, ProdTitleSignedin, Main2000 | matches | Title town, logo, no menu orb and solid green Start match prod | #2977, #1788, #1789 |  |
| Title: tap for sound | `TitleSound` (+ TitleSoundLandscape) | Newest title state (#1626), built (#1628, #1680); prod logo, no menu orb (Kevin 12-14 prototype picks) | / (first visit) | TitleSound2000, TitleSoundLandscape2000 | matches | Same title as Main; the 'Tap for sound' pill did not render because the capture browser allowed autoplay (prod renders it when sound is blocked, TitleScreen.tsx) | #1788, #1789 |  |
| Sign in | `SignIn` | Signed off: prod's glossy glass (#2551); email code flow #2948 approved, no board yet | /signin, /login | ProdSignin | behind | Matches the card, copy, email field and Send sign-in link; Prod (preview build) has no 'or' divider and no 'Use a passkey' button | #2948 |  |
| Invite / join | `Join` | Signed off (#2551) | /join/:inviteToken |  | behind | Without a live invite token prod /join shows 'Join room' (room code or invite link); the invite screen itself could not be reached; Design 'You're invited' card with Play / Make games chips, email field, Join, and 'Join with a passkey' could not be compared |  |  |
| Invite link invalid (prod still) | `ProdJoinInvalid` | No board: prod still kept | /join/:inviteToken (bad token) |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Welcome: your name (prod still) | `ProdWelcome` | No board: prod still kept | /welcome |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Account + role switch | `Account` | Only board (OGM Glass, approved, not built #1448) | none (account sheet, #1448) |  | missing in prod | No Account screen in prod: the menu orb opens a sheet (Minerals/Gas pill, Tasks, Activity, Catalogue, Report a bug, Settings, Sign out); Account content (avatar, name, email, Role pills, View the app as) lives at the top of /settings instead; No 'Sign-in' section listing passkeys (with Add) and email link anywhere in prod | #2948, #3041 |  |

## Games

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Games | `Games` (+ GamesLandscape) | Signed off as prod (#2551); wave 3 card tokens; #2974 pinned nav and #2949 background approved, not on the board | /all | ProdGames, ProdGamesDesktop | matches | One game per row with New / Coming soon badges, GM logo, menu orb and the yellow + orb match; QA sees its own 'QA Review' card with SETUP FAILED in the list (design shows only real games); Top bar band and background glow are the subjects of open tickets (#2974 blur-not-opaque, #2949 flowing gradient, #2952 coming-soon logo desaturation) | #2974, #2949, #2952, #2950 |  |
| Game opened: owner / editor | `GamesOpen` (+ GamesLandscape) | Newest: wave 3 menu rows and play icon (#2551, #2821) | /all (card open), /:slug | ProdGamesDetailGc, ProdGamesDetailTags, ProdSlugGc | behind | Prod opened card shows title, owner and plays, a round Play orb and the settings cog; Design adds the version line, description, tag chips (Puzzle/Versus/Online), a wide green Play button and a gold Edit (pencil) button; No Edit button in prod for the owner here (QA Review's setup failed, which may hide it) | #3044 |  |
| Game opened: player | `GamesOpenPlayer` | Newest: r7 player cog with Download only (#2664) | /all (card open, player) |  | behind | Prod player card: title, 'Player', version, plays, round Play orb; no settings cog; Design: wide Play button, description, tag chips and a settings cog (with Download, see ExportMorePlayer) | #2933, #3044 |  |
| Studio / edit menu | `EditMenu` | Kevin approved the game menu family today (#2971) | menu orb (StudioMenu) | ProdGamesMenu | behind | Prod title reads 'Menu'; design shows the game name; Prod: green Play orb alone, then a full-width grey Leave pill with arrow icon; design: Play (green) and Leave (red, exit door) side by side, half width each; Prod adds a Tasks row (count badge) and Access and Settings tiles; design shows Activity, Versions, Variants only; Bottom orbs (sound, chat, bug, more) match | #2971, #2975, #2966 |  |
| Game settings | `GameSettings` | Prod's game settings grid (Kevin 12-14 prototype picks, card 9), with the Forks tile (renamed from Variants, #2966), the Access tile opening AccessEntry (access and Download), and a new Assets tile that opens Game assets (Kevin 12-14 prototype picks, card 7) | /all (card open, settings cog) | AccessEntry (as the flow screen) | behind | Prod grid: Activity, Versions, Variants, Access; no Assets tile; the tile still says Variants until the #2966 rename reaches prod | #2966 | Assets tile in the game settings grid that opens Game assets (ABAllowlist) |
| Game settings: card list with Download | `AccessEntry` | Kept over ExportMore (Kevin 12-14 prototype picks, card 8): the Access tile of prod's game settings grid (card 9) opens it, so it is the access and Download entry; Close returns to the grid | game settings › Access | ExportMore | missing in prod | Prod has the tile grid (see GameSettings), no card-list sheet and no Download row | #2933 |  |
| Game settings: player | `ExportMorePlayer` | r8 player game settings, Download only (#2664) | /g/:gameId (settings cog, player) |  | missing in prod | Player's opened game card has no settings cog at all, so there is no player settings sheet and no Download row | #2933, #3037 |  |
| Versions + publish | `Versions` (+ VersionsLandscape, VersionsDesktop) | Kevin approved today (#2969): changelogs, grouped list | /g/:gameId/versions | ProdVersionsGc | behind | Prod is a full page with a text 'Back' pill, '1 of 5' counter, 'New version from here', a Publish card with 'Coming soon / Card on home' toggle, Releases row and a 'main' branch card with Switch to main / Play / Edit main; design is a sheet with a Private/Soon/Playable segmented control, a Main row and an accordion list of versions (v3.0.0 Live) with Play and bullet changelogs; No changelog bullets per version in prod; Prod uses separate rounded cards; design uses one card list; Back button is a text pill in prod, an orb in design | #2969 |  |
| Releases (prod still) | `ProdReleasesGc` | No board: prod still kept | /g/:gameId/releases |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Merge (prod still) | `ProdMergeGc` | No board: prod still kept | /g/:gameId/merge/:planId |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Forks tree | `ForksTree` | Approved #2967 spec, part (a): main line of versions, forks branching at their base version with author and open/offered/merged status, a merged fork rejoining main; "Fork" everywhere (Kevin 12-14 prototype picks, card 5) | game settings › Forks |  | missing in prod | No forks tree in prod; the owner fork card, player view and empty/merging states of #2967 (b)-(d) are not drawn yet | #2967 |  |
| Forks + contributions | `Forks` | Opened from a fork in the Forks tree; list wording is "Forks" (Kevin 12-14: never "variant") | forks tree › a fork |  | missing in prod | Prod 'Variants' tool opens an empty panel (header only) inside the game card; No Original card, fork list with Play, Offered back section, or 'Make my own version' button | #2966, #2967 |  |
| Game access | `Access` (+ AccessLandscape) | Signed off wave 4 (#2583) | /g/:gameId (access sheet) |  | behind | Prod shows Access inline inside the opened game card; design is a full screen with Back orb and title; Prod Hide/Play/Edit are icon orbs; design uses labelled Hide/Play/Edit segmented pills; Design shows the owner as a separate card at top; prod lists the owner/admin inside the user list; Prod has an Invited section and 'Invite by email' row (not on the board) |  | Access as its own screen with labelled Hide/Play/Edit segments and an owner card (design Access) |
| Game assets (allowlist) | `ABAllowlist` | One asset browser allowlist, Kevin's notes applied (#2538) | /g/:gameId/assets | CatAllowlist, CatAllowAdd, ProdAssetsGc | behind | Header, Allowed / All assets toggle and Assets breadcrumb match; Prod shows 'No assets found.' (QA Review has no allowed assets), so the tile states could not be compared; Design breadcrumb row has filter and sort orbs; prod shows only the 'Assets' crumb (plus a scope orb in the header); Prod took over 100 s to answer the catalogue request (POST /api/catalog/browser, 101.5 s measured at host load ~60) | #2538, #3045 |  |
| Asset scope: artists | `AssetScope` (+ AssetScopeLandscape) | r9, Kevin's #2382 note applied; awaiting his look | /g/:gameId/assets/scope |  | matches | Layout, tabs (Artists/Styles/Packs), 2-column tile grid with checkboxes and counts match; Prod thumbnails are raw sheet crops (e.g. Leartes purple tile, empty Hivemind/Chierit tiles) where design shows curated art | #2252, #2426 |  |
| Asset scope: styles | `AssetScopeStyles` (+ AssetScopeStylesLandscape) | r9, Kevin's #2382 note applied; awaiting his look | /g/:gameId/assets/scope |  | matches | Same layout as design; style tiles show packs' raw sheets instead of curated thumbnails | #2252 |  |

## New Game

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| New Game 1: genre | `NgGenre` | Held pass #2580, implementation authorised | /new (genre) | ProdNewGenre | behind | Prod keeps the GM logo and a menu orb in the header; design has only the Back orb and title; Prod has a 16th option 'Tabletop' (design 15 options); Otherwise matches: tile grid, Pick up to 3 dots, Skip and arrow | #2934 |  |
| New Game 2: vibe | `NgVibe` | Held pass #2580 | /new (vibe) | ProdNewVibe | matches | Layout, 12 options, Pick up to 3 dots, Skip and arrow match (selection state differs only) |  |  |
| New Game 3: look | `NgLook` | Held pass #2580 | /new (family) | ProdNewFamily, ProdNewView (View step left the flow) | behind | Prod tiles show a line icon on an empty card; design shows each family's art thumbnail with a pack count badge; Prod has no 'AI-generated' toggle row above Skip/Next | #3042 |  |
| New Game 4: world | `NgWorld` | Held pass #2580 | /new (world) | ProdNewWorld | matches | Layout and 12 options match |  |  |
| New Game 5: players | `NgPlayers` | Held pass #2580 | /new (players) | ProdNewPlayers | matches | Solo / Multiplayer / Other tiles match |  |  |
| New Game 6: assets | `ProdNgAdjust` | Prod's asset browser (Kevin 12-14 prototype picks, card 10: the adjust boards were outdated duplicates); the board is the 12-14 prod capture | /new (adjust) | NgAdjust, NgAdjustLandscape, NgAdjustDesktop | matches | The board is the prod capture | #2934 |  |
| New Game 6: a pack | `ProdNgAdjustPacks` | Prod's asset browser, one level in (Kevin 12-14 prototype picks, card 10); 12-14 prod capture | /new (adjust) | NgAdjustPacks, NgAdjustAssets | matches | The board is the prod capture; pack tiles show no art yet in prod |  |  |
| New Game 7: start with | `NgSummary` | Newest board for this screen | /new (summary) |  | matches | Layout matches: six count tiles, liked and disliked lists, filter orb and arrow; Prod showed 'No asset choices yet' because nothing was picked in this session | #2929 |  |
| New Game 8: fonts | `NgFonts` (+ NgFontsLandscape, NgFontsDesktop) | Newest board for this screen | /new (fonts) |  | matches | After 3-4 minutes the font list loads and the layout matches: preview card, Title search with dictate, style chips, 3-column font tiles, Game text row, Skip and arrow; The preview card is black with 'New game' (no picks made in this session; the board shows the game's art and name); Tiles carry a 'NoAI' badge where the board shows 'OFL'; some font names show raw braces ('{PixelFlag}', '{Weymouth Ribbon}'); First run: 'Loading fonts...' never finished within 200 s at host load ~60 | #3045 |  |
| New Game 8: fonts picked | `NgFontsPicked` | Newest board for this screen | /new (fonts) |  | matches | Same screen as NgFonts; the picked state (search 'medieval', a selected tile, preview in the picked font) was not exercised | #3045 |  |
| New Game 9: sound (music) | `NgSoundA` (+ NgSoundALandscape) | Signed off (sound round 2 A) | /new (sound) | NgSoundB, NgSoundBLandscape, NgMusicA/B/C and landscapes | behind | Prod opens at the top level (Music, SFX, Ambience, Voices tiles); the board shows Music > Chiptune with artist cards, nested albums, waveforms and like/dislike circles (a deeper state, not compared); Prod keeps the GM logo and menu orb; Back sits below the logo; Skip button is more transparent in prod | #2934, #3045 |  |
| New Game 9: sound (effects) | `NgSoundAEffects` (+ NgSoundAEffectsLandscape) | Signed off | /new (sound) |  | behind | The SFX level could not be opened in time (catalogue API ~100 s per level at host load ~60); prod capture is the sound step's top level; Board: SFX > Combat with artist cards, nested sound rows with waveforms, durations and like/dislike circles | #2934 |  |
| New Game 9: sort and filter | `NgSoundFilters` | Newest board for this screen | /new (sound) |  | behind | The sort and filter sheet could not be opened in time; prod has a 'Filter by pack' and a 'Sort: pack order' orb on the crumb row; Board: Sort and filter sheet with Sort (A-Z/Artist/Genre/Length), Type (All/Music/Effects), Genre chips, Artist checklist with counts, Reset and confirm | #2934 |  |
| New Game 10: logo chat | `NgLogo` (+ NgLogoLandscape, NgLogoDesktop) | r7 logo chat (#2590) | /new (logo) |  | behind | Layout matches (checkerboard logo preview, chat, font button, composer, Skip/arrow); Prod keeps the GM logo and menu orb in the header (design: Back + title only); Prod showed 'Generating logos...' and in an earlier probe 'Logos couldn't be generated' with Retry: no logo was produced for the QA account during this pass | #2590, #3049, #2934 |  |
| New Game 11: interview | `NewGameChat` | Newest board for this screen | /new (talk) |  | matches | Layout matches (title, progress dots, chat, composer, Make the plan); Prod showed 'Connecting...' and no pick chips because no earlier steps were picked in this session |  |  |

## Play

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Play | `PlayView` | OGM Glass play view; only the menu orb (#688, #2822) | /g/:gameId?mode=play, /:slug/play, /play/:ref | ProdPlayGc, ProdPlayGcPe and landscape/desktop stills | behind | Menu orb top right matches; game HUD (hearts, potion counters) is the game's own and fine; Prod shows only a Block (shield) button at bottom centre; the move and aim sticks are invisible floating zones until touched, and the potion buttons sit in the top HUD; Design shows a visible glass stick at bottom left and hand, rotate and pencil (edit) orbs at bottom right; No edit (pencil) orb in play for the player (expected: player has no edit access) | #2395, #2521, #3048 |  |
| Game menu: maker | `PauseMenu` (+ PauseLandscape) | Kevin approved today (#2971) | menu orb in play | ProdPlayGcMenu, ProdPlayGcMenuPe | behind | Captured menu is the pre-boot app menu (QA Review's setup failed): title 'Menu', lone green Play orb, full-width grey Leave pill, Tasks row, Activity/Versions/Variants/Access tiles, orb row sound/chat/bug/more; Design maker menu: game name, Play + red Leave side by side, Restart, orb row sound/edit/bug/more; The in-game maker menu (game running) could not be captured: QA owns no game that boots | #2971, #2966, #2975 |  |
| Game menu: player | `PauseMenuPlayer` | Kevin approved today (#2971) | menu orb in play (player) |  | behind | Title (game name), Restart, and the sound/bug/more orb row match; Prod: full-width green 'Resume' button with a label, then Restart and a grey Leave pill (arrow-out icon) side by side; design: green Play and red Leave (exit door) side by side at half width each, Restart full width below | #2971 |  |
| Game menu: More | `GameMore` | Newest board for this screen | menu › More |  | behind | Prod More: Controls, Accessibility, Download, Credits, Invite rows with coloured icon tiles, in a short centred card with Back and no close X; Design More: Controls, Saves, Credits only, plain icons, tall sheet with Back and close X; Prod keeps Download in the in-game More; the board (r7) moves Download to the game settings cog and drops it here; No Saves row for Goblin Cellar in prod (Saves shows only for games with saves); Accessibility and Invite are prod-only rows | #2933, #3037 | In-game More: add a close X and plain icons; decide Accessibility and Invite on the canvas (design GameMore); Download's move is #3037 |
| Game menu: controls | `GameControls` | Newest board for this screen | menu › More › Controls |  | behind | Prod Controls page says only 'Controls are set by this game.'; Design: On-screen Auto/Show/Hide, Buttons side (left/right), and the game's controls listed (Move, Attack, Drink potion) with their glyphs | #2933, #2395, #3039 |  |
| Controller menu mode | `ControllerMenuMode3423` | Approved (Kevin 12-18, round 2): on a game's menu screens the controller keeps the game's buttons, ← → left and ✗ ✓ right, 64 px at 24 px from the edges; round 1 note: "left side buttons are left and right only . keep exact button size shape and position as game controller" | game menu screens in play (Blobs: Choose your blob) |  | missing in prod | Built in #3426: `@gm/sdk/menu` reads a menu set's ← → buttons and `choice` makes each move a tap; Blobs adopts it in og #2009 (its select screen still shows Play) | #3423, og #2009 |  |
| Cloud saves | `Saves` (+ SavesLandscape, SavesDesktop) | Newest board for this screen | menu › More › Saves |  | not reachable | Goblin Cellar's in-game More has no Saves row (PlatformHud shows Saves only for games with save support), so the Saves page could not be opened; Board: slot cards with a screenshot at the left behind a gradient, date/time, no 'Slot X' circles (Kevin's #2618 note) |  |  |
| Cloud saves: a slot | `SavesSlot` | Newest board for this screen | menu › More › Saves |  | not reachable | As Saves: no Saves row for Goblin Cellar |  |  |
| Report a bug | `BugReport` | Signed off (Bug report: Canvas) | menu › Report a bug | ProdPlayGcBug | behind | Sheet layout matches: 'Report a bug' header with close X, screenshot strip with 'now', game + version chip (Goblin Cellar · 142.0.0), Logs chip, 'Private issue'; Only the 'now' screenshot was captured; prod notes 'Some recent screenshots could not be captured' (design shows now, -5 s, -10 s); Prod ends with a text field and Send; design is voice-first: the spoken words as a bubble, a live status line, and waveform / record / keyboard controls; No errors chip (Goblin Cellar had no errors, so this may be state) | #1802, #3038 |  |
| Limit reached | `LimitReached` | Newest board for this screen | build paused for budget |  | not reachable | Shown only when a build pauses for budget; not triggerable from QA without spending |  |  |
| Playable slice (prod still) | `ProdSliceGc` | No board: prod still kept | /g/:gameId/play | ProdSliceGcPe | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Shared play link, signed out (prod still) | `ProdPlayRef` | No board: prod still kept | /play/:ref |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Live review build (prod still) | `ProdLive` | No board: prod still kept | /live/:slug/:ticket |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Unknown route (prod still) | `ProdNotFound` | No board: prod still kept | * |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |

## Edit

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Editor: Arena | `V2CellarArena` (+ V2CellarArenaLandscape, V2CellarArenaDesktop) | Editor v2 (#2871) is the newest editor design; desktop signed off, phone left unpicked | /g/:gameId?mode=edit, /:slug/edit | Editor, EditorLandscape, EditorDesktop, Arena, ArenaLandscape, ProdEditGc, ProdEditShell (4 sizes) | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's nav shell with category tiles, tool rail (Select/Hand/Trash/Edit), arena panel with Monsters/Items/Environment tabs, Minerals/Gas chip, pinned 'Ask for a change' composer exists in prod | #3012, #3013, #3015, #3019, #3021 |  |
| Editor: navs collapsed | `V2NavCollapsed` (+ V2NavCollapsedLandscape) | Signed off (r12) | edit mode | PicksTabs, PanelDrawer | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's collapsed category and tool navs exists in prod | #3013 |  |
| Editor: Sound | `V2CellarSound` (+ V2CellarSoundLandscape, V2CellarSoundDesktop) | Signed off (r12) | edit mode › Sound | CatEditorMusic | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Sound category with Music and Effects slots exists in prod | #3018, #3013 |  |
| Editor: Arena settings | `V2SettingsArena` (+ V2SettingsArenaLandscape) | Newest board for this screen | edit mode › Settings |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's per-category Settings (Quick spawn, Floor shown sliders) exists in prod | #3017 |  |
| Editor: Map settings | `V2SettingsMap` | Newest board for this screen | edit mode › Map › Settings |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Map settings (Scenes slider) exists in prod | #3017, #3020 |  |
| Place 1: drag a monster | `V2PlaceDrag` | Newest board for this screen | edit mode |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's catalogue drawer drag of a monster onto the stage exists in prod | #3016, #3015 |  |
| Place 2: placed | `V2PlaceDrop` | Newest board for this screen | edit mode |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's placed entity state exists in prod | #3016 |  |
| Place 3: properties | `V2PlaceEdit` | Newest board for this screen | edit mode |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's entity properties panel exists in prod | #3017 |  |
| Place 4: try it | `V2PlacePlay` | Newest board for this screen | edit mode › Play |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Try it from placement exists in prod | #3016, #2521 |  |
| Scene 1: new scene | `V2SceneNew` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's new map scene exists in prod | #3020 |  |
| Scene 2: floors and walls | `V2SceneFloors` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's floors and walls painting exists in prod | #3020 |  |
| Scene 3: set dressing | `V2SceneCrypt` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's set dressing from the catalogue exists in prod | #3020, #3016 |  |
| Scene 4: scene settings | `V2SceneSettings` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's scene settings (How often slider) exists in prod | #3020, #3017 |  |
| Scene 5: in the pool | `V2ScenePool` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's scene in the dungeon pool exists in prod | #3020 |  |
| Scene 6: try it | `V2SceneTry` | Newest board for this screen | edit mode › Map |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Try it for a scene exists in prod | #3020 |  |
| Editor: Blobs VS Blocks sound | `V2BlobsSound` (+ V2BlobsSoundLandscape, V2BlobsSoundDesktop) | Signed off (r12), Stage tab removed r13 | /blobs/edit |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Blobs VS Blocks Rules/Sound categories exists in prod | #3018, #3021 |  |
| Editor: Dusk Helm arena | `V2DuskArena` (+ V2DuskArenaLandscape, V2DuskArenaDesktop) | Signed off (r12) | /dusk-helm/edit |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's Dusk Helm arena exists in prod | #3019, #3021 |  |
| Editor: House of Loki arena | `V2LokiArena` (+ V2LokiArenaLandscape, V2LokiArenaDesktop) | Newest board for this screen | /house-of-loki/edit |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's House of Loki arena: Enemies/Bosses with health, damage, speed, count, Test exists in prod | #3019, #3021 |  |
| Editor: House of Loki tuning | `V2LokiTuning` (+ V2LokiTuningLandscape, V2LokiTuningDesktop) | Newest board for this screen | /house-of-loki/edit |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's House of Loki tuning with an Arena tile first exists in prod | #3017, #3021 |  |
| Editor: RestoreBound sound | `V2RestoreBound` (+ V2RestoreBoundLandscape, V2RestoreBoundDesktop) | Signed off (r12) | /restorebound/edit |  | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's RestoreBound sound exists in prod | #3018, #3021 |  |
| Editor: more from the catalogue | `ABEditorPicks` | One asset browser (#2538) | edit mode › catalogue picker | EditorPicks | behind | Prod edit mode shows only the top bar (green Play orb, menu orb) and 'Try again' on QA Review; none of the board's catalogue picker sheet (Allowed/All assets, Visual/Audio tiles) over the stage exists in prod | #3016, #2538 |  |
| Agent chat | `AgentChat` | Chat bar applied (#2490); awaiting his look | chat dock / Ask |  | not reachable | Could not open the edit chat half sheet with work card, progress lines and an A/B pick | #2490, #2973 |  |
| Chat: cost estimate | `ComposerCost` | Signed off (wave 11, #2622) | chat dock |  | not reachable | Could not open the Minerals estimate pill at the card's top right (#2622 merged, PR #2731) | #2490 |  |
| Chat: over the balance | `ComposerCostOver` | Newest board for this screen | chat dock |  | not reachable | Could not open the over-balance warning pill (#2622 merged) | #2490 |  |
| Two-way voice | `VoiceLive` | Newest board for this screen | chat dock › mic |  | not reachable | Could not open the live voice in the conversation sheet (#2617 merged) | #2490, #1425 |  |
| Two-way voice: full screen | `VoiceLiveFull` (+ VoiceLiveFullLandscape, VoiceLiveFullDesktop) | r10, his #2617 note applied | chat dock › Talk live |  | not reachable | Could not open the full-screen two-way voice with chat-bubble transcript (#2617 merged, PRs #2754, #2944) | #1425 |  |

## Review & activity

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Review question | `Review` | Signed off (Review screen: Canvas) | /game/:gameId/review/:commandId | ProdReviewQa, ProdReviewBlobs | not reachable | No open review Command addressed to the QA account, so the one-question review screen could not be opened | #1426 |  |
| Reviews: bug reports | `ReportReviewList` | Kevin approved today (#2968) | /:slug/review |  | matches | Built in #2985; #3051 copies the board's header, rows, glow and close glyph, and says 'No reviews right now.' when empty (sheet `assets-local/review/pr-looks/core-report-review-3051/sheet-list.png`, parity 99.6%) | #2968, #1426, #3051 |  |
| Bug report | `ReportReviewCard` | Newest board for this screen (Kevin 12-18 redesign) | /:slug/review/:number |  | behind | Card with the game logo above; the reporter, date and labels (build, device) as plain text; the player's words; four recent screenshots (now, −5 s, −10 s, −15 s); Play and Logs buttons; and one centred group of icon-only orbs: Archive, Approve, Next (Kevin 12-18 round 6) | #3051 |  |
| Bug report: answered | `ReportReviewCardDone` | Newest board for this screen (Kevin 12-18 redesign) | /:slug/review/:number |  | behind | The same card with the verdict (green Approved pill, 'A fix will start.') and Task (the filed ticket), Chat (while the agent works) and Next in place of Archive and Approve | #3051 |  |
| Activity: list | `Activity` (+ ActivityListDesktop) | r9, his #2539 note applied | /all/activity |  | matches | Header, game picker ('All my games'), List/Board/Timeline/Build-order switch match; QA account has no work, so prod shows 'Nothing running'; the summary card, Needs you, Working and Next sections with image work cards could not be compared | #1427, #2598 |  |
| Activity: board | `ActivityBoard` (+ ActivityBoardDesktop) | Newest board for this screen | /all/activity (board) |  | matches | In progress / In review columns with page dots match; columns empty for QA so work cards could not be compared | #2598 |  |
| Activity: build order | `ActivityBuildOrder` (+ ActivityBuildOrderDesktop) | Newest board for this screen | /all/activity (build order) |  | matches | Header and view switch match; with aiur off a planned game shows one wave without lines or a path (#3661), so dependency lines and the critical path could not be compared | #2598, #1427 |  |
| Activity: timeline | `BuildOrder` (+ BuildOrderDesktop) | Newest board for this screen | /all/activity (timeline) |  | matches | Header and view switch match; prod shows 'Nothing scheduled.' for the QA account, so phases and the Gantt could not be compared | #2598 |  |
| Ticket chat | `TicketChat` | Newest board for this screen | /all/activity (ticket) |  | not reachable | The QA account has no tickets in Activity, so no ticket conversation could be opened | #2598, #2973 |  |

## Catalogue

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Catalogue | `ABCatalogue` (+ ABCatalogueDesktop) | One asset browser, newest catalogue (#2538) | /all/catalogue | CatHome, CatHomeLandscape, CatHomeDesktop, ProdCatalogue, ProdCatalogueFilters and stills | matches | Header, search with dictate, Assets crumb, Visual/Audio/Animation/Tools tiles with select circles and counts match; Prod tiles show asset counts (1910966, 146684, 565) where design shows pack counts ('19 packs'); The catalogue request took ~100 s | #2844, #3045 |  |
| Catalogue: pack filter proposal | `ABCatalogueFilters` | Pending review; shared browser sheet and related states (#2844) | /all/catalogue |  | not checked | Illustrative fixtures only; the proposed sheet, result count and empty state are not evidence of live parity | #2844 |  |
| Catalogue: animation | `CatAnim` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Header with flag orb, CC0 badge, 3D stage, play bar with loop and 0.5x/1x/2x, compare button and the clip list match; Prod has no rig toggle (person/skeleton pills) at the stage's top right; Prod clip rows have no thumbnails; design rows show a pose thumbnail | #3046 |  |
| Catalogue: compare | `CatAnimCompare` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Compare header, A/B stages with the B stage highlighted, shared play bar and the A/B-tagged clip list match; Clip rows have no thumbnails (as CatAnim) |  |  |
| Catalogue: audio | `CatAudio` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Music/SFX/Voices tabs, A/B compare cards with waveforms, transport row and track list match; Prod list rows add the bundle name as a second line |  |  |
| Catalogue: model | `CatModel` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Stage with zoom orbs, CC0 badge, turntable slider with degrees and the sibling strip match |  |  |
| Catalogue: map | `CatMap` | Newest board for this screen | /all/catalogue/asset/:assetId |  | behind | Layout matches (title, flag orb, zoom orbs, bottom card with thumbnail, %, Reference); The map image does not load in prod: the stage is empty, a broken-image alt text shows at top left and the card thumbnail is blank | #2844, #3046 |  |
| Catalogue: useful for a game | `CatFlag` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Bottom sheet with the asset row, close X, game tiles, note field, add / mic / send match; QA owns only 'QA Review', so one game tile without art shows (design: three games with art) |  |  |

## Settings & admin

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Settings | `ProdSettings` | Prod Settings (Kevin 12-14 prototype picks, card 9); the board is the 12-14 prod capture with links on its rows | /settings | Settings, SettingsGithubOff, ProdSettingsLandscape, ProdSettingsDesktop | matches | The board is the prod capture; prod shows no Credits row, so Credits (ProdSettingsCredits) is not reachable from it |  |  |
| Settings: on-screen controls | `SettingsControls` | Newest board for this screen; still drawn on the old Settings redraw, kept as the design for the On-screen control only | /settings |  | missing in prod | No 'On-screen' Auto/Show/Hide control in prod Settings (prod has only Touch buttons left/right); Rest of the board repeats the Settings differences (Sound, Voice, S/M/L text, Minerals/Gas bars, Credits) | #2933, #3039, #3040 |  |
| Connect GitHub (prod still) | `ProdConnectGithub` | No board: prod still kept | /connect/github |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Credits (prod still) | `ProdSettingsCredits` | No board: prod still kept | /settings (credits) |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Resources: game | `Resources` (+ ResourcesDesktop) | Held pass #2539; r9 gradients | /settings/energy | ProdSettingsEnergy, ProdAdminEnergy | behind | Prod is the older Energy layout: GM logo header, Minerals and Gas cards (Gas shows 'estimate', no reset date), New games and Edits counters, Voice and Images bars, Build quality Save/Balanced/Best; Design: header with Back, 'Resources' and the game context line; Minerals/Gas cards with % left, reset date and period; 'This game, this period' totals; 'Working now' image work cards with agent, minutes and per-task Minerals/Gas; 'Previous work' accordion; No per-task cost cards in prod | #2158, #1429, #3050 |  |
| Resources: games | `ResourcesGames` (+ ResourcesGamesDesktop) | Newest board for this screen | /settings/energy |  | behind | Same prod screen as Resources: no all-games context, no per-game rows or work cards | #2158, #3050 |  |
| Resources: admin | `ResourcesAdmin` (+ ResourcesAdminDesktop) | Newest board for this screen | /admin/energy |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared | #3050 |  |
| Admin | `Admin` | Signed off wave 4 (#2583); import and mail rows (#2621) | /admin | ProdAdmin, ProdAdminMembers, ProdAdminDesktop, ProdAdminMembersDesktop | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: users | `Users` (+ UsersLandscape) | Signed off wave 4 (#2583) | /admin/users | ProdAdminUsers | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: invite user | `UsersInvite` | Newest board for this screen | /admin/invites |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: change user type | `UserType` | Newest board for this screen | /admin/users |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: import a game | `AdminImport` (+ AdminImportDesktop) | Newest board for this screen | /admin/import |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: import error | `AdminImportError` | Newest board for this screen | /admin/import |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: game imported | `AdminImportDone` | Newest board for this screen | /admin/import |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: mail | `AdminMail` (+ AdminMailDesktop) | Newest board for this screen | /admin/mail |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: mail message | `AdminMailOpen` | Newest board for this screen | /admin/mail/:messageId |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
| Admin: invites (prod still) | `ProdAdminInvites` (+ ProdAdminInvitesDesktop) | No board: prod still kept | /admin/invites |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: budgets (prod still) | `ProdAdminBudgets` (+ ProdAdminBudgetsDesktop) | No board: prod still kept | /admin/budgets |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: costs, limits and emergency stop | `AdminCosts` (+ AdminCostsDesktop and eight more states) | Proposal, awaiting Kevin's look; not on the live canvas (512-file limit) | /admin/budgets |  | not built | Extends Budgets with provider costs | #3721 |  |
| Admin: builds (prod still) | `ProdAdminBuilds` (+ ProdAdminBuildsDesktop) | No board: prod still kept | /admin/builds |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: build detail (prod still) | `ProdAdminBuildDetail` (+ ProdAdminBuildDetailDesktop) | No board: prod still kept | /admin/builds/:jobId |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: intake (prod still) | `ProdAdminIntake` | No board: prod still kept | /admin/intake |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |

## Handheld

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Download: device | `ExportDevice` (+ ExportDeviceLandscape) | Newest board for this screen | game settings › Download |  | behind | The 'Play on a handheld' device picker matches the board (Miyoo Mini Flip, Steam Deck, Android and Other handhelds with Soon badges, Back and close X); Entry point differs: prod opens it from the in-game menu (More > Download); the board opens it from the game settings cog (Kevin 12-12: export from the game select settings cog, not in game); Prod marks Steam Deck live; the board's ExportDevice still shows it as Soon (ExportDeck shows it live) | #2933, #3037 |  |
| Download: checking | `ExportChecking` | Newest board for this screen | game settings › Download |  | missing in prod | Tapping Miyoo Mini Flip leaves the device picker on screen; no 'Checking the game' progress step | #2933 |  |
| Download: check and choose | `Export` (+ ExportCheckLandscape, ExportCheckDesktop) | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no check-and-choose step screen in prod | #2933 |  |
| Download: personal use only | `ExportBlocked` | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no personal-use-only flag on a licence conflict screen in prod | #2933 |  |
| Download: not a handheld game | `ExportIncompatible` | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no 'not a handheld game' state screen in prod | #2933 |  |
| Download: install guide | `ExportDone` (+ ExportDoneLandscape, ExportDoneDesktop) | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no install guide screen in prod | #2933 |  |
| Download: Steam Deck | `ExportDeck` | Newest board for this screen | game settings › Download |  | matches | Device picker matches with Steam Deck live; only the selection highlight (state) differs; Same entry-point difference as ExportDevice | #2933 |  |
| Download: Steam Deck installer | `ExportDeckDone` | Newest board for this screen | game settings › Download |  | behind | Installer guide matches: file row (ogm-deck-install.desktop), three numbered steps with art (Desktop Mode, Open the installer, Back to Gaming Mode), Done; Prod steps are three separate rounded cards; the board uses one card list (Kevin 12-12: always card lists); Prod file is 780 B vs 6 KB on the board (content, not layout) | #2933 | Steam Deck installer guide: put the three steps in one card list |
| Write to SD card | `ExportSdWriting` | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no write-to-SD progress screen in prod | #2933 |  |
| SD card written | `ExportSdWritten` | Newest board for this screen | game settings › Download |  | missing in prod | No Download entry in the game settings and no SD written state screen in prod | #2933 |  |
| Import from a card | `ImportDrop` | Newest board for this screen | /settings/devices |  | missing in prod | Prod /settings/devices shows 'Devices' and 'No paired devices'; no 'Import from a card' drop zone or Choose folder button | #2933 |  |
| Import: preview | `Sync` | Newest board for this screen | /settings/devices |  | missing in prod | No import preview (counts) in prod; same Devices screen as ImportDrop | #2933 |  |
| Score claim by QR | `ScoreClaim` | Newest board for this screen | QR link |  | missing in prod | No QR claim route in prod (score claim by QR) | #2933 |  |
| Score claimed | `ScoreClaimed` | Newest board for this screen | QR link |  | missing in prod | No QR claim route in prod (score claimed) | #2933 |  |
| Owner review: flagged scores | `ScoresFlagged` | Newest board for this screen | game settings |  | missing in prod | No Download entry in the game settings and no owner review of flagged scores screen in prod | #2933 |  |
| OGM Player: library (handheld) | `Player` (+ PlayerLibrary640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: play online / nearby | `PlayerMatch` (+ PlayerMatch640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: rooms | `PlayerOnline` (+ PlayerOnline640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: nearby | `PlayerNearby` (+ PlayerNearby640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: waiting | `PlayerWaiting` (+ PlayerWaiting640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: name entry | `PlayerName` (+ PlayerName640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: settings | `PlayerSettings` (+ PlayerSettings640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |
| OGM Player: high score QR | `PlayerScoreQR` (+ PlayerScoreQR640) | Newest board for this screen | OGM Player app |  | missing in prod | OGM Player (752x560 handheld app) has no prod web screen | #2933 |  |

## Kevin's prototype picks applied (2026-12-14, core #3034)

1-3. Editor v1, Catalogue v1 and the 50 superseded prod stills were already on the Archive page.
4. Chat: ChatA kept; ChatB archived (redirects to ChatA).
5. Forks: new `ForksTree` board from the approved #2967 spec; "Fork" everywhere, never "variant" (the game menu tile, the Forks list heading and the game settings tile now say Forks).
6. Pinned nav (#2974): one shared rule in `glass.css` gives every `.top` bar (and `.pinned-nav`) a soft blur that fades out over the content, no opaque band; the Games boards' opaque gradient bar now uses it too. Games background (#2949): no approach has been picked yet, so no board.
7. Game settings grid gains an Assets tile that opens Game assets (`ABAllowlist`), whose Back returns to it. Prod lacks it (catch-up list).
8. Game settings: AccessEntry kept and opened by the grid's Access tile (its Access row opens Game access, whose Back returns to it); ExportMore archived (redirects to AccessEntry).
9. Settings and the game settings sheet follow prod: `ProdSettings` (12-14 capture with row links) and `GameSettings` (prod grid); the canvas Settings redraws are archived.
10. New Game adjust = prod asset browser: `ProdNgAdjust` and `ProdNgAdjustPacks` (12-14 captures); the adjust boards are archived.
11. Title boards use prod's logo with no "2000" banner and no menu orb; the old boards are archived as `*2000` copies. `Join`, `Tokens` and `StartA` also use prod's logo now; the banner remains only on archived boards.

Canvas version 1797300584-7428 (505 of 512 files). Screens no longer reached from the title by a click: `ProdSettingsCredits` (prod Settings has no Credits row) and the catalogue asset views `CatAnim`, `CatAnimCompare`, `CatFlag` (reached before only through the archived `NgAdjustAssets`); all stay in the Screens index. The repository export retains newer main-branch preview fixes and prototype integration changes that have not been published to this canvas version.

## Catch-up list (prod behind or missing)

- **Sign in** (`SignIn`, behind): #2948
- **Invite / join** (`Join`, behind): no ticket
- **Account + role switch** (`Account`, missing in prod): #2948, #3041
- **Game opened: owner / editor** (`GamesOpen`, behind): #3044
- **Game opened: player** (`GamesOpenPlayer`, behind): #2933, #3044
- **Studio / edit menu** (`EditMenu`, behind): #2971, #2975, #2966
- **Game settings** (`GameSettings`, behind): #2966; uncovered: Assets tile in the game settings grid that opens Game assets (ABAllowlist)
- **Game settings: card list with Download** (`AccessEntry`, missing in prod): #2933
- **Game settings: player** (`ExportMorePlayer`, missing in prod): #2933, #3037
- **Versions + publish** (`Versions`, behind): #2969
- **Forks tree** (`ForksTree`, missing in prod): #2967
- **Forks + contributions** (`Forks`, missing in prod): #2966, #2967
- **Game access** (`Access`, behind): no ticket; uncovered: Access as its own screen with labelled Hide/Play/Edit segments and an owner card (design Access)
- **Game assets (allowlist)** (`ABAllowlist`, behind): #2538, #3045
- **New Game 1: genre** (`NgGenre`, behind): #2934
- **New Game 3: look** (`NgLook`, behind): #3042
- **New Game 9: sound (music)** (`NgSoundA`, behind): #2934, #3045
- **New Game 9: sound (effects)** (`NgSoundAEffects`, behind): #2934
- **New Game 9: sort and filter** (`NgSoundFilters`, behind): #2934
- **New Game 10: logo chat** (`NgLogo`, behind): #2590, #3049, #2934
- **Play** (`PlayView`, behind): #2395, #2521, #3048
- **Game menu: maker** (`PauseMenu`, behind): #2971, #2966, #2975
- **Game menu: player** (`PauseMenuPlayer`, behind): #2971
- **Game menu: More** (`GameMore`, behind): #2933, #3037; uncovered: In-game More: add a close X and plain icons; decide Accessibility and Invite on the canvas (design GameMore); Download's move is #3037
- **Game menu: controls** (`GameControls`, behind): #2933, #2395, #3039
- **Report a bug** (`BugReport`, behind): #1802, #3038
- **Editor: Arena** (`V2CellarArena`, behind): #3012, #3013, #3015, #3019, #3021
- **Editor: navs collapsed** (`V2NavCollapsed`, behind): #3013
- **Editor: Sound** (`V2CellarSound`, behind): #3018, #3013
- **Editor: Arena settings** (`V2SettingsArena`, behind): #3017
- **Editor: Map settings** (`V2SettingsMap`, behind): #3017, #3020
- **Place 1: drag a monster** (`V2PlaceDrag`, behind): #3016, #3015
- **Place 2: placed** (`V2PlaceDrop`, behind): #3016
- **Place 3: properties** (`V2PlaceEdit`, behind): #3017
- **Place 4: try it** (`V2PlacePlay`, behind): #3016, #2521
- **Scene 1: new scene** (`V2SceneNew`, behind): #3020
- **Scene 2: floors and walls** (`V2SceneFloors`, behind): #3020
- **Scene 3: set dressing** (`V2SceneCrypt`, behind): #3020, #3016
- **Scene 4: scene settings** (`V2SceneSettings`, behind): #3020, #3017
- **Scene 5: in the pool** (`V2ScenePool`, behind): #3020
- **Scene 6: try it** (`V2SceneTry`, behind): #3020
- **Editor: Blobs VS Blocks sound** (`V2BlobsSound`, behind): #3018, #3021
- **Editor: Dusk Helm arena** (`V2DuskArena`, behind): #3019, #3021
- **Editor: House of Loki arena** (`V2LokiArena`, behind): #3019, #3021
- **Editor: House of Loki tuning** (`V2LokiTuning`, behind): #3017, #3021
- **Editor: RestoreBound sound** (`V2RestoreBound`, behind): #3018, #3021
- **Editor: more from the catalogue** (`ABEditorPicks`, behind): #3016, #2538
- **Bug report** (`ReportReviewCard`, behind): #3051
- **Catalogue: map** (`CatMap`, behind): #2844, #3046
- **Settings: on-screen controls** (`SettingsControls`, missing in prod): #2933, #3039, #3040
- **Resources: game** (`Resources`, behind): #2158, #1429, #3050
- **Resources: games** (`ResourcesGames`, behind): #2158, #3050
- **Download: device** (`ExportDevice`, behind): #2933, #3037
- **Download: checking** (`ExportChecking`, missing in prod): #2933
- **Download: check and choose** (`Export`, missing in prod): #2933
- **Download: personal use only** (`ExportBlocked`, missing in prod): #2933
- **Download: not a handheld game** (`ExportIncompatible`, missing in prod): #2933
- **Download: install guide** (`ExportDone`, missing in prod): #2933
- **Download: Steam Deck installer** (`ExportDeckDone`, behind): #2933; uncovered: Steam Deck installer guide: put the three steps in one card list
- **Write to SD card** (`ExportSdWriting`, missing in prod): #2933
- **SD card written** (`ExportSdWritten`, missing in prod): #2933
- **Import from a card** (`ImportDrop`, missing in prod): #2933
- **Import: preview** (`Sync`, missing in prod): #2933
- **Score claim by QR** (`ScoreClaim`, missing in prod): #2933
- **Score claimed** (`ScoreClaimed`, missing in prod): #2933
- **Owner review: flagged scores** (`ScoresFlagged`, missing in prod): #2933
- **OGM Player: library (handheld)** (`Player`, missing in prod): #2933
- **OGM Player: play online / nearby** (`PlayerMatch`, missing in prod): #2933
- **OGM Player: rooms** (`PlayerOnline`, missing in prod): #2933
- **OGM Player: nearby** (`PlayerNearby`, missing in prod): #2933
- **OGM Player: waiting** (`PlayerWaiting`, missing in prod): #2933
- **OGM Player: name entry** (`PlayerName`, missing in prod): #2933
- **OGM Player: settings** (`PlayerSettings`, missing in prod): #2933
- **OGM Player: high score QR** (`PlayerScoreQR`, missing in prod): #2933

## Gaps: prod screens with no design board

These screens exist in prod but no board designs them, so the prototype shows the prod still (marked gap in
`prototype-links.json`). Each needs a design pass before it can lead prod: invalid invite (`ProdJoinInvalid`),
welcome (`ProdWelcome`), releases (`ProdReleasesGc`), merge (`ProdMergeGc`), slice (`ProdSliceGc`), play a ref
(`ProdPlayRef`), live (`ProdLive`), not found (`ProdNotFound`), connect GitHub (`ProdConnectGithub`), settings credits
(`ProdSettingsCredits`, no longer linked: prod Settings shows no Credits row), and the admin invites, budgets, builds, build detail and intake pages (`ProdAdmin*`).

## Archive (moved 2026-12-14)

| Board | Was on page | Superseded by / reason |
|---|---|---|
| `NgMusicA` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgMusicALandscape` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgMusicB` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgMusicBLandscape` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgMusicC` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgMusicCLandscape` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgSoundB` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `NgSoundBLandscape` | New Game: sound | Sound round 1 and 2B (superseded by round 2 A, NgSoundA) |
| `CatHome` | Catalogue | Catalogue v1 (superseded by the one asset browser: ABCatalogue, ABAllowlist) |
| `CatHomeLandscape` | Landscape & desktop | Catalogue v1 (superseded by the one asset browser: ABCatalogue, ABAllowlist) |
| `CatHomeDesktop` | Landscape & desktop | Catalogue v1 (superseded by the one asset browser: ABCatalogue, ABAllowlist) |
| `CatAllowlist` | Catalogue | Catalogue v1 (superseded by the one asset browser: ABCatalogue, ABAllowlist) |
| `CatAllowAdd` | Catalogue | Catalogue v1 (superseded by the one asset browser: ABCatalogue, ABAllowlist) |
| `Editor` | Edit | Editor v1 (superseded by Editor v2, #2871) |
| `EditorLandscape` | Landscape & desktop | Editor v1 (superseded by Editor v2, #2871) |
| `EditorDesktop` | Landscape & desktop | Editor v1 (superseded by Editor v2, #2871) |
| `Arena` | Edit | Editor v1 (superseded by Editor v2, #2871) |
| `ArenaLandscape` | Landscape & desktop | Editor v1 (superseded by Editor v2, #2871) |
| `EditorPicks` | Edit | Editor v1 (superseded by Editor v2, #2871) |
| `CatEditorMusic` | Edit | Editor v1 (superseded by Editor v2, #2871) |
| `PicksTabs` | Open choices | Editor v1 (superseded by Editor v2, #2871) |
| `PanelDrawer` | Open choices | Editor v1 (superseded by Editor v2, #2871) |
| `StartB` | Open choices | Start B (Kevin picked A, #2977) |
| `ProdTitle` | Start | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdTitleSignedin` | Start | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdSignin` | Start | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdGames` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdGamesMenu` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdGamesDetailGc` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdGamesDetailTags` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdSlugGc` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdVersionsGc` | Games | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewGenre` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewVibe` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewFamily` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewWorld` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewPlayers` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdNewView` | New Game | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdPlayGc` | Play | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdPlayGcMenu` | Play | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdPlayGcBug` | Play | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdEditGc` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdEditShell` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdEditShell844x390` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdEditShell820x1180` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdEditShell1180x820` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdAssetsGc` | Edit | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdReviewQa` | Review & activity | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdReviewBlobs` | Review & activity | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdCatalogue` | Catalogue | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdCatalogueFilters` | Catalogue | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdSettings` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdSettingsEnergy` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdAdmin` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdAdminMembers` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdAdminUsers` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdAdminEnergy` | Settings & admin | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdShowcase` | Play | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdPlayGcPe` | Play / Edit test | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdPlayGcMenuPe` | Play / Edit test | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdSliceGcPe` | Play / Edit test | Prod stills 12-02/12-11 (superseded by the designs; fresh captures in assets-local/design-parity) |
| `ProdGamesLandscape` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdPlayGcLandscape` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdEditGcLandscape` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdCatalogueLandscape` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdSettingsLandscape` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdGamesDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdPlayGcDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdEditGcDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdCatalogueDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdSettingsDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdAdminDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `ProdAdminMembersDesktop` | Landscape & desktop | Prod stills, landscape and desktop |
| `Main2000` | Start | Copy of the title with the '2000' banner and menu orb (prod logo now, #1788/#1789) |
| `TitleSound2000` | Start | Copy of the title with the '2000' banner and menu orb (prod logo now, #1788/#1789) |
| `TitleSoundLandscape2000` | Landscape & desktop | Copy of the title with the '2000' banner and menu orb (prod logo now, #1788/#1789) |
| `NgAdjust` | New Game | Kevin 12-14: New Game adjust = prod asset browser (ProdNgAdjust) |
| `NgAdjustPacks` | New Game | Kevin 12-14: prod asset browser (ProdNgAdjustPacks) |
| `NgAdjustAssets` | New Game | Kevin 12-14: prod asset browser (ProdNgAdjustPacks) |
| `NgAdjustLandscape` | Landscape & desktop | Kevin 12-14: prod asset browser (ProdNgAdjust) |
| `NgAdjustDesktop` | Landscape & desktop | Kevin 12-14: prod asset browser (ProdNgAdjust) |
| `Settings` | Settings & admin | Kevin 12-14: Settings = prod (ProdSettings) |
| `SettingsGithubOff` | Settings & admin | Kevin 12-14: Settings = prod (ProdSettings) |
| `ExportMore` | Handheld | Kevin 12-14: AccessEntry kept; links redirect to it |
| `ChatB` | Open choices | Kevin 12-14: ChatA kept; links redirect to it |
| `SupportedGames1384` | Games | Kevin 12-16: no separate supported-games concept; imported games are ordinary library games (ImportedGame1384R2, #3403) |
| `ReportReviewSent` | Review & activity | Kevin 12-18: the needs-info flow is removed; owners archive a report instead (#3386) |
| `ReportNeedsInfoPlayer` | Review & activity | Kevin 12-18: the needs-info flow is removed; owners archive a report instead (#3386) |
| `ReportNeedsInfoRetry` | Review & activity | Kevin 12-18: the needs-info flow is removed; owners archive a report instead (#3386) |
| `ReportReview` | Review & activity | Kevin 12-18: redesigned as ReportReviewCard (card, icon-only grouped actions, game logo, four screenshots) |
| `ReportReviewText` | Review & activity | Kevin 12-18: redesigned as ReportReviewCard (card, icon-only grouped actions, game logo, four screenshots) |
| `ReportReviewLong` | Review & activity | Kevin 12-18: redesigned as ReportReviewCard (card, icon-only grouped actions, game logo, four screenshots) |
| `ReportReviewNext` | Review & activity | Kevin 12-18: redesigned as ReportReviewCard (card, icon-only grouped actions, game logo, four screenshots) |

Canvas title notes removed with their rows (their boards moved to Archive): "Live in prod, 2026-12-02" on New Game, Edit, Review & activity and Catalogue; "Live in prod: phone landscape"; "Round 1 · Superseded"; "The same game live in prod"; the `?mode=edit` app-shell title. The remaining prod rows (Start, Games, Play, Settings & admin, desktop) are retitled "Prod only: no design yet".
