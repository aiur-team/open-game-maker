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
| Title | `Main` (+ TitleSoundLandscape) | Approved OGM Glass title; Start stays solid green (Kevin's pick A, #2977) | / | StartB, ProdTitle, ProdTitleSignedin | behind | Title town, logo and solid green Start match (Start stays solid green per #2977); Prod logo is 'Open Game Maker' without the '2000' star banner the board shows; Prod title has no menu orb at top right; the board has one | #2977 | Title screen menu orb (top right) as on the board, or drop it from the board |
| Title: tap for sound | `TitleSound` (+ TitleSoundLandscape) | Newest title state (#1626), built (#1628, #1680) | / (first visit) |  | matches | Same title as Main; the 'Tap for sound' pill did not render because the capture browser allowed autoplay (prod renders it when sound is blocked, TitleScreen.tsx); Same logo ('2000' banner) and menu-orb differences as Main |  |  |
| Sign in | `SignIn` | Signed off: prod's glossy glass (#2551); email code flow #2948 approved, no board yet | /signin, /login | ProdSignin | behind | Matches the card, copy, email field and Send sign-in link; Prod (preview build) has no 'or' divider and no 'Use a passkey' button | #2948 |  |
| Invite / join | `Join` | Signed off (#2551) | /join/:inviteToken |  | behind | Without a live invite token prod /join shows 'Join room' (room code or invite link); the invite screen itself could not be reached; Design 'You're invited' card with Play / Make games chips, email field, Join, and 'Join with a passkey' could not be compared |  |  |
| Invite link invalid (prod still) | `ProdJoinInvalid` | No board: prod still kept | /join/:inviteToken (bad token) |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Welcome: your name (prod still) | `ProdWelcome` | No board: prod still kept | /welcome |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Account + role switch | `Account` | Only board (OGM Glass, approved, not built #1448) | none (account sheet, #1448) |  | missing in prod | No Account screen in prod: the menu orb opens a sheet (Minerals/Gas pill, Tasks, Activity, Catalogue, Report a bug, Settings, Sign out); Account content (avatar, name, email, Role pills, View the app as) lives at the top of /settings instead; No 'Sign-in' section listing passkeys (with Add) and email link anywhere in prod | #2948 | Sign-in methods section (passkeys with Add, email link) in the account area (design Account) |

## Games

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Games | `Games` (+ GamesLandscape) | Signed off as prod (#2551); wave 3 card tokens; #2974 pinned nav and #2949 background approved, not on the board | /all | ProdGames, ProdGamesDesktop | matches | One game per row with New / Coming soon badges, GM logo, menu orb and the yellow + orb match; QA sees its own 'QA Review' card with SETUP FAILED in the list (design shows only real games); Top bar band and background glow are the subjects of open tickets (#2974 blur-not-opaque, #2949 flowing gradient, #2952 coming-soon logo desaturation) | #2974, #2949, #2952, #2950 |  |
| Game opened: owner / editor | `GamesOpen` (+ GamesLandscape) | Newest: wave 3 menu rows and play icon (#2551, #2821) | /all (card open), /:slug | ProdGamesDetailGc, ProdGamesDetailTags, ProdSlugGc | behind | Prod opened card shows title, owner and plays, a round Play orb and the settings cog; Design adds the version line, description, tag chips (Puzzle/Versus/Online), a wide green Play button and a gold Edit (pencil) button; No Edit button in prod for the owner here (QA Review's setup failed, which may hide it) |  | Opened game card: wide Play button, Edit button, version line, description and tag chips (design GamesOpen); recheck on a game with a description and tags before filing |
| Game opened: player | `GamesOpenPlayer` | Newest: r7 player cog with Download only (#2664) | /all (card open, player) |  | behind | Prod player card: title, 'Player', version, plays, round Play orb; no settings cog; Design: wide Play button, description, tag chips and a settings cog (with Download, see ExportMorePlayer) | #2933 | Player's opened card: wide Play button and description/tags (design GamesOpenPlayer), if Goblin Cellar has them set |
| Studio / edit menu | `EditMenu` | Kevin approved the game menu family today (#2971) | menu orb (StudioMenu) | ProdGamesMenu | behind | Prod title reads 'Menu'; design shows the game name; Prod: green Play orb alone, then a full-width grey Leave pill with arrow icon; design: Play (green) and Leave (red, exit door) side by side, half width each; Prod adds a Tasks row (count badge) and Access and Settings tiles; design shows Activity, Versions, Variants only; Bottom orbs (sound, chat, bug, more) match | #2971, #2975, #2966 |  |
| Game settings | `AccessEntry` | Newest: r7 card list + Download row (#2664) | /g/:gameId (settings cog) |  | behind | Prod opens the game tools inline inside the opened game card as a 2x2 tile grid (Activity, Versions, Variants, Access); design is a bottom sheet titled with the game name with a card list (Versions with live/testing line, Activity with working/needs-you counts, Access with people count, Download); Prod tile says Variants; design has no Variants row (forks live elsewhere); No Download row in prod (handheld export entry); No status sublines for Versions and Activity in prod | #2966, #2933 | Game settings as a bottom-sheet card list with status sublines (design AccessEntry) instead of the inline 2x2 tile grid; Download row in game settings |
| Game settings: player | `ExportMorePlayer` | r8 player game settings, Download only (#2664) | /g/:gameId (settings cog, player) |  | missing in prod | Player's opened game card has no settings cog at all, so there is no player settings sheet and no Download row | #2933 | Player settings cog with a Download row (or confirm it is dropped now that #2933 replaced the native handheld export) |
| Versions + publish | `Versions` (+ VersionsLandscape, VersionsDesktop) | Kevin approved today (#2969): changelogs, grouped list | /g/:gameId/versions | ProdVersionsGc | behind | Prod is a full page with a text 'Back' pill, '1 of 5' counter, 'New version from here', a Publish card with 'Coming soon / Card on home' toggle, Releases row and a 'main' branch card with Switch to main / Play / Edit main; design is a sheet with a Private/Soon/Playable segmented control, a Main row and an accordion list of versions (v3.0.0 Live) with Play and bullet changelogs; No changelog bullets per version in prod; Prod uses separate rounded cards; design uses one card list; Back button is a text pill in prod, an orb in design | #2969 |  |
| Releases (prod still) | `ProdReleasesGc` | No board: prod still kept | /g/:gameId/releases |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Merge (prod still) | `ProdMergeGc` | No board: prod still kept | /g/:gameId/merge/:planId |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Forks + contributions | `Forks` | Only board; Kevin approved a new forks tree design today (#2967) that is not on the canvas yet | none (variants → forks, #2966/#2967) |  | missing in prod | Prod 'Variants' tool opens an empty panel (header only) inside the game card; No Original card, fork list with Play, Offered back section, or 'Make my own version' button | #2966, #2967 |  |
| Game access | `Access` (+ AccessLandscape) | Signed off wave 4 (#2583) | /g/:gameId (access sheet) |  | behind | Prod shows Access inline inside the opened game card; design is a full screen with Back orb and title; Prod Hide/Play/Edit are icon orbs; design uses labelled Hide/Play/Edit segmented pills; Design shows the owner as a separate card at top; prod lists the owner/admin inside the user list; Prod has an Invited section and 'Invite by email' row (not on the board) |  | Access as its own screen with labelled Hide/Play/Edit segments and an owner card (design Access) |
| Game assets (allowlist) | `ABAllowlist` | One asset browser allowlist, Kevin's notes applied (#2538) | /g/:gameId/assets | CatAllowlist, CatAllowAdd, ProdAssetsGc | behind | Header, Allowed / All assets toggle and Assets breadcrumb match; Prod shows 'No assets found.' (QA Review has no allowed assets), so the tile states could not be compared; Design breadcrumb row has filter and sort orbs; prod shows only the 'Assets' crumb (plus a scope orb in the header); Prod took over 100 s to answer the catalogue request (POST /api/catalog/browser, 101.5 s measured at host load ~60) | #2538 | Catalogue browser API takes ~100 s under host load: every asset-browser surface (allowlist, catalogue, New Game adjust/fonts/sound) sits on 'Loading assets...' |
| Asset scope: artists | `AssetScope` (+ AssetScopeLandscape) | r9, Kevin's #2382 note applied; awaiting his look | /g/:gameId/assets/scope |  | matches | Layout, tabs (Artists/Styles/Packs), 2-column tile grid with checkboxes and counts match; Prod thumbnails are raw sheet crops (e.g. Leartes purple tile, empty Hivemind/Chierit tiles) where design shows curated art | #2252, #2426 |  |
| Asset scope: styles | `AssetScopeStyles` (+ AssetScopeStylesLandscape) | r9, Kevin's #2382 note applied; awaiting his look | /g/:gameId/assets/scope |  | matches | Same layout as design; style tiles show packs' raw sheets instead of curated thumbnails | #2252 |  |

## New Game

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| New Game 1: genre | `NgGenre` | Held pass #2580, implementation authorised | /new (genre) | ProdNewGenre | behind | Prod keeps the GM logo and a menu orb in the header; design has only the Back orb and title; Prod has a 16th option 'Tabletop' (design 15 options); Otherwise matches: tile grid, Pick up to 3 dots, Skip and arrow |  | New Game steps: drop the GM logo and menu orb from the header so Back sits level with the title (as #2934 asks for the sound step) |
| New Game 2: vibe | `NgVibe` | Held pass #2580 | /new (vibe) | ProdNewVibe | matches | Layout, 12 options, Pick up to 3 dots, Skip and arrow match (selection state differs only) |  |  |
| New Game 3: look | `NgLook` | Held pass #2580 | /new (family) | ProdNewFamily, ProdNewView (View step left the flow) | behind | Prod tiles show a line icon on an empty card; design shows each family's art thumbnail with a pack count badge; Prod has no 'AI-generated' toggle row above Skip/Next |  | New Game Look step: family art thumbnails on each tile and the AI-generated toggle (design NgLook) |
| New Game 4: world | `NgWorld` | Held pass #2580 | /new (world) | ProdNewWorld | matches | Layout and 12 options match |  |  |
| New Game 5: players | `NgPlayers` | Held pass #2580 | /new (players) | ProdNewPlayers | matches | Solo / Multiplayer / Other tiles match |  |  |
| New Game 6: adjust sets | `NgAdjust` (+ NgAdjustLandscape, NgAdjustDesktop) | Newest board for this screen | /new (adjust) |  | behind | Prod title 'Assets' with the GM logo, menu orb and a Next orb in the header; design title 'Adjust' with Back only and the Next arrow at the bottom; Prod filters are a breadcrumb (Assets > Visual > Pixel art) plus Isometric/Top-down/Side chips; design has dropdown pills (Isometric, Dungeon/Forest, Epic) and Sprites/Models/Animations tabs; Prod pack tiles show an empty placeholder icon and a select circle; design tiles show art with In-game/CC0/Credit/NoAI badges and like/dislike buttons under each; No bottom bar with the likes/dislikes count in prod; The asset list took ~100 s to load | #2538 | New Game Adjust step: like/dislike under each set tile, licence badges, Sprites/Models/Animations tabs, dropdown filters, likes count bar with the Next arrow at the bottom, no GM logo (design NgAdjust) |
| New Game 6: packs in a set | `NgAdjustPacks` | Newest board for this screen | /new (adjust) |  | behind | Opening a pack shows the asset browser's next level: a truncated breadcrumb ('...PG Effects 64x64, free tier (BDragon1...'), filter and sort orbs, and one 'Other, 241 assets' tile with a placeholder icon; Design: the set's title with like/dislike in the header, Sprites/Models/Animations tabs, a grid of packs with art, In-game badges, asset counts and like/dislike under each, and the likes count bar; No art loads on the tiles; no like/dislike controls | #2538 |  |
| New Game 6: assets | `NgAdjustAssets` | Newest board for this screen | /new (adjust) |  | behind | Could not open the asset level (the pack shows a single 'Other' category tile); design shows asset tiles with art, In-game badges, like/dislike and an opened preview card with flag and like/dislike; Prod capture reused from NgAdjustPacks | #2538 |  |
| New Game 7: start with | `NgSummary` | Newest board for this screen | /new (summary) |  | matches | Layout matches: six count tiles, liked and disliked lists, filter orb and arrow; Prod showed 'No asset choices yet' because nothing was picked in this session | #2929 |  |
| New Game 8: fonts | `NgFonts` (+ NgFontsLandscape, NgFontsDesktop) | Newest board for this screen | /new (fonts) |  | matches | After 3-4 minutes the font list loads and the layout matches: preview card, Title search with dictate, style chips, 3-column font tiles, Game text row, Skip and arrow; The preview card is black with 'New game' (no picks made in this session; the board shows the game's art and name); Tiles carry a 'NoAI' badge where the board shows 'OFL'; some font names show raw braces ('{PixelFlag}', '{Weymouth Ribbon}'); First run: 'Loading fonts...' never finished within 200 s at host load ~60 |  | Fonts step: font names shown with raw braces ('{PixelFlag}'); licence badge reads NoAI where the board shows OFL (check which is right); Fonts step load time (3-4 min on the preview at load ~60), with the catalogue API slowness (draft D9) |
| New Game 8: fonts picked | `NgFontsPicked` | Newest board for this screen | /new (fonts) |  | matches | Same screen as NgFonts; the picked state (search 'medieval', a selected tile, preview in the picked font) was not exercised |  |  |
| New Game 9: sound (music) | `NgSoundA` (+ NgSoundALandscape) | Signed off (sound round 2 A) | /new (sound) | NgSoundB, NgSoundBLandscape, NgMusicA/B/C and landscapes | behind | Prod opens at the top level (Music, SFX, Ambience, Voices tiles); the board shows Music > Chiptune with artist cards, nested albums, waveforms and like/dislike circles (a deeper state, not compared); Prod keeps the GM logo and menu orb; Back sits below the logo; Skip button is more transparent in prod | #2934 |  |
| New Game 9: sound (effects) | `NgSoundAEffects` (+ NgSoundAEffectsLandscape) | Signed off | /new (sound) |  | behind | The SFX level could not be opened in time (catalogue API ~100 s per level at host load ~60); prod capture is the sound step's top level; Board: SFX > Combat with artist cards, nested sound rows with waveforms, durations and like/dislike circles | #2934 |  |
| New Game 9: sort and filter | `NgSoundFilters` | Newest board for this screen | /new (sound) |  | behind | The sort and filter sheet could not be opened in time; prod has a 'Filter by pack' and a 'Sort: pack order' orb on the crumb row; Board: Sort and filter sheet with Sort (A-Z/Artist/Genre/Length), Type (All/Music/Effects), Genre chips, Artist checklist with counts, Reset and confirm | #2934 |  |
| New Game 10: logo chat | `NgLogo` (+ NgLogoLandscape, NgLogoDesktop) | r7 logo chat (#2590) | /new (logo) |  | behind | Layout matches (checkerboard logo preview, chat, font button, composer, Skip/arrow); Prod keeps the GM logo and menu orb in the header (design: Back + title only); Prod showed 'Generating logos...' and in an earlier probe 'Logos couldn't be generated' with Retry: no logo was produced for the QA account during this pass | #2590 | New Game logo step: GM logo and menu orb removed from the header (same header rule as #2934); Logo generation failed for the QA account on the preview (Logos couldn't be generated): check the image path from the preview |
| New Game 11: interview | `NewGameChat` | Newest board for this screen | /new (talk) |  | matches | Layout matches (title, progress dots, chat, composer, Make the plan); Prod showed 'Connecting...' and no pick chips because no earlier steps were picked in this session |  |  |

## Play

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Play | `PlayView` | OGM Glass play view; only the menu orb (#688, #2822) | /g/:gameId?mode=play, /:slug/play, /play/:ref | ProdPlayGc, ProdPlayGcPe and landscape/desktop stills | behind | Menu orb top right matches; game HUD (hearts, potion counters) is the game's own and fine; Prod shows only a Block (shield) button at bottom centre; the move and aim sticks are invisible floating zones until touched, and the potion buttons sit in the top HUD; Design shows a visible glass stick at bottom left and hand, rotate and pencil (edit) orbs at bottom right; No edit (pencil) orb in play for the player (expected: player has no edit access) | #2395, #2521 | Play view: a visible resting stick (glass pad) instead of an invisible floating zone, as the board draws it; or record on the canvas that sticks float and stay hidden until touched |
| Game menu: maker | `PauseMenu` (+ PauseLandscape) | Kevin approved today (#2971) | menu orb in play | ProdPlayGcMenu, ProdPlayGcMenuPe | behind | Captured menu is the pre-boot app menu (QA Review's setup failed): title 'Menu', lone green Play orb, full-width grey Leave pill, Tasks row, Activity/Versions/Variants/Access tiles, orb row sound/chat/bug/more; Design maker menu: game name, Play + red Leave side by side, Restart, orb row sound/edit/bug/more; The in-game maker menu (game running) could not be captured: QA owns no game that boots | #2971, #2966, #2975 | Maker in-game menu: an Edit (pencil) orb in the orb row (design PauseMenu); verify on a running game the QA maker can edit |
| Game menu: player | `PauseMenuPlayer` | Kevin approved today (#2971) | menu orb in play (player) |  | behind | Title (game name), Restart, and the sound/bug/more orb row match; Prod: full-width green 'Resume' button with a label, then Restart and a grey Leave pill (arrow-out icon) side by side; design: green Play and red Leave (exit door) side by side at half width each, Restart full width below | #2971 |  |
| Game menu: More | `GameMore` | Newest board for this screen | menu › More |  | behind | Prod More: Controls, Accessibility, Download, Credits, Invite rows with coloured icon tiles, in a short centred card with Back and no close X; Design More: Controls, Saves, Credits only, plain icons, tall sheet with Back and close X; Prod keeps Download in the in-game More; the board (r7) moves Download to the game settings cog and drops it here; No Saves row for Goblin Cellar in prod (Saves shows only for games with saves); Accessibility and Invite are prod-only rows | #2933 | In-game More: remove Download (it belongs to the game settings cog per Kevin 12-12), add a close X, plain icons; decide Accessibility and Invite on the canvas (design GameMore) |
| Game menu: controls | `GameControls` | Newest board for this screen | menu › More › Controls |  | behind | Prod Controls page says only 'Controls are set by this game.'; Design: On-screen Auto/Show/Hide, Buttons side (left/right), and the game's controls listed (Move, Attack, Drink potion) with their glyphs | #2933, #2395 | In-game Controls page: list the game's declared controls with glyphs, plus On-screen Auto/Show/Hide and button side (design GameControls) |
| Cloud saves | `Saves` (+ SavesLandscape, SavesDesktop) | Newest board for this screen | menu › More › Saves |  | not reachable | Goblin Cellar's in-game More has no Saves row (PlatformHud shows Saves only for games with save support), so the Saves page could not be opened; Board: slot cards with a screenshot at the left behind a gradient, date/time, no 'Slot X' circles (Kevin's #2618 note) |  |  |
| Cloud saves: a slot | `SavesSlot` | Newest board for this screen | menu › More › Saves |  | not reachable | As Saves: no Saves row for Goblin Cellar |  |  |
| Report a bug | `BugReport` | Signed off (Bug report: Canvas) | menu › Report a bug | ProdPlayGcBug | behind | Sheet layout matches: 'Report a bug' header with close X, screenshot strip with 'now', game + version chip (Goblin Cellar · 142.0.0), Logs chip, 'Private issue'; Only the 'now' screenshot was captured; prod notes 'Some recent screenshots could not be captured' (design shows now, -5 s, -10 s); Prod ends with a text field and Send; design is voice-first: the spoken words as a bubble, a live status line, and waveform / record / keyboard controls; No errors chip (Goblin Cellar had no errors, so this may be state) | #1802 | Report a bug: voice-first input (record button, waveform, keyboard toggle, spoken words as a bubble with live status) and the -5 s / -10 s screenshots (design BugReport, signed off 'Canvas') |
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
| Reviews: bug reports | `ReportReviewList` | Kevin approved today (#2968) | /:slug/review |  | behind | Prod shows the game title header and 'That review is not open. It may already be answered.' for QA Review; design lists bug-report cards (game thumbnail, 'Bug report · ...' title, select circle) under 'Reviews'; No list of open reviews when none target this game | #2968, #1426 |  |
| Bug report review | `ReportReview` | Kevin approved today (#2968) | /:slug/review/:number |  | behind | Prod: 'Review' header and 'The review could not be loaded.' with Retry (no such review for QA); Design: player's quoted words, reporter and date, Play/Latest build/device chips, screenshot, folded Diagnostics, Approve (start a fix) / Decline / Needs info | #2968 |  |
| Bug report review: text only | `ReportReviewText` | Newest board for this screen | /:slug/review/:number |  | not reachable | No bug report on a QA-owned game: prod shows 'The review could not be loaded.' | #2968 |  |
| Bug report: next decision | `ReportReviewNext` | Newest board for this screen | /:slug/review/:number |  | not reachable | As ReportReviewText: no data; the 'next decision' flow after an answer could not be exercised | #2968 |  |
| Bug report: needs info sent | `ReportReviewSent` | Newest board for this screen | /:slug/review/:number |  | not reachable | As ReportReviewText: the Needs-info-sent state could not be exercised | #2968 |  |
| Player: more details needed | `ReportNeedsInfoPlayer` | Newest board for this screen | notification (player) |  | missing in prod | No player-facing 'more details needed' notification screen found in prod (no route; QA has no reports) | #2968 | Player side of 'Needs info': the notification and reply screen asking the player for more details (design ReportNeedsInfoPlayer), unless #2968 is widened to cover it |
| Bug report: retry opening game | `ReportNeedsInfoRetry` | Newest board for this screen | notification (player) |  | missing in prod | No player screen to retry opening the game from a needs-info notification | #2968 | Player 'retry opening the game' step from a needs-info notification (design ReportNeedsInfoRetry) |
| Activity: list | `Activity` (+ ActivityListDesktop) | r9, his #2539 note applied | /all/activity |  | matches | Header, game picker ('All my games'), List/Board/Timeline/Build-order switch match; QA account has no work, so prod shows 'Nothing running'; the summary card, Needs you, Working and Next sections with image work cards could not be compared | #1427, #2598 |  |
| Activity: board | `ActivityBoard` (+ ActivityBoardDesktop) | Newest board for this screen | /all/activity (board) |  | matches | In progress / In review columns with page dots match; columns empty for QA so work cards could not be compared | #2598 |  |
| Activity: build order | `ActivityBuildOrder` (+ ActivityBuildOrderDesktop) | Newest board for this screen | /all/activity (build order) |  | matches | Header and view switch match; prod shows 'Build order unavailable.' for the QA account, so waves, path and summary row could not be compared | #2598, #1427 |  |
| Activity: timeline | `BuildOrder` (+ BuildOrderDesktop) | Newest board for this screen | /all/activity (timeline) |  | matches | Header and view switch match; prod shows 'Nothing scheduled.' for the QA account, so phases and the Gantt could not be compared | #2598 |  |
| Ticket chat | `TicketChat` | Newest board for this screen | /all/activity (ticket) |  | not reachable | The QA account has no tickets in Activity, so no ticket conversation could be opened | #2598, #2973 |  |

## Catalogue

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Catalogue | `ABCatalogue` (+ ABCatalogueDesktop) | One asset browser, newest catalogue (#2538) | /all/catalogue | CatHome, CatHomeLandscape, CatHomeDesktop, ProdCatalogue, ProdCatalogueFilters and stills | matches | Header, search with dictate, Assets crumb, Visual/Audio/Animation/Tools tiles with select circles and counts match; Prod tiles show asset counts (1910966, 146684, 565) where design shows pack counts ('19 packs'); The catalogue request took ~100 s | #2844 |  |
| Catalogue: animation | `CatAnim` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Header with flag orb, CC0 badge, 3D stage, play bar with loop and 0.5x/1x/2x, compare button and the clip list match; Prod has no rig toggle (person/skeleton pills) at the stage's top right; Prod clip rows have no thumbnails; design rows show a pose thumbnail |  | Catalogue animation detail: clip thumbnails in the list and the rig toggle on the stage (design CatAnim); low priority |
| Catalogue: compare | `CatAnimCompare` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Compare header, A/B stages with the B stage highlighted, shared play bar and the A/B-tagged clip list match; Clip rows have no thumbnails (as CatAnim) |  |  |
| Catalogue: audio | `CatAudio` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Music/SFX/Voices tabs, A/B compare cards with waveforms, transport row and track list match; Prod list rows add the bundle name as a second line |  |  |
| Catalogue: model | `CatModel` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Stage with zoom orbs, CC0 badge, turntable slider with degrees and the sibling strip match |  |  |
| Catalogue: map | `CatMap` | Newest board for this screen | /all/catalogue/asset/:assetId |  | behind | Layout matches (title, flag orb, zoom orbs, bottom card with thumbnail, %, Reference); The map image does not load in prod: the stage is empty, a broken-image alt text shows at top left and the card thumbnail is blank | #2844 | Catalogue map detail: the map image and its thumbnail fail to load (ProFantasy CC3 'Globe example') |
| Catalogue: useful for a game | `CatFlag` | Newest board for this screen | /all/catalogue/asset/:assetId |  | matches | Bottom sheet with the asset row, close X, game tiles, note field, add / mic / send match; QA owns only 'QA Review', so one game tile without art shows (design: three games with art) |  |  |

## Settings & admin

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Settings | `Settings` | Signed off (#2583); GitHub row from the held pass (#2616) | /settings | ProdSettings and stills | behind | Design account row is one card (name, role, email) with a chevron; prod shows avatar, name and email, then separate Role pills and a 'View the app as' segmented control; Design GitHub row shows 'Connected as @kim' plus a New games Public/Private control; prod shows 'Connect GitHub' (not connected) and no visibility control; Design has a Sound section (Music and Effects sliders); prod has none; Design text size is S/M/L segments; prod is an A-A slider; Design 'Buttons' touch-side control; prod 'Touch buttons' left/right icons (similar); Design Voice section (Talk live with agents, Read replies aloud); prod has none; Design Resources row shows Minerals and Gas bars; prod 'Resources 100% gas' row; Prod has Light mode, Devices, Activity, Game files and Sign out rows that the board does not show; design ends with Credits | #2616, #2489 | Settings: Sound section (Music, Effects), Voice section (Talk live with agents, Read replies aloud), S/M/L text size, Minerals/Gas bars on the Resources row, Credits row (design Settings) |
| Settings: GitHub not connected | `SettingsGithubOff` | Newest board for this screen | /settings |  | behind | GitHub row 'Connect GitHub' with chevron matches the board; Rest as Settings: no Sound or Voice sections, slider instead of S/M/L, no Minerals/Gas bars, no Credits; prod adds Role pills, View the app as, Light mode, Devices, Activity, Game files, Sign out | #2616 |  |
| Settings: on-screen controls | `SettingsControls` | Newest board for this screen | /settings |  | missing in prod | No 'On-screen' Auto/Show/Hide control in prod Settings (prod has only Touch buttons left/right); Rest of the board repeats the Settings differences (Sound, Voice, S/M/L text, Minerals/Gas bars, Credits) | #2933 | On-screen controls Auto/Show/Hide in Settings (design SettingsControls), if still wanted now that #2640 was closed as superseded by #2933 |
| Connect GitHub (prod still) | `ProdConnectGithub` | No board: prod still kept | /connect/github |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Credits (prod still) | `ProdSettingsCredits` | No board: prod still kept | /settings (credits) |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Resources: game | `Resources` (+ ResourcesDesktop) | Held pass #2539; r9 gradients | /settings/energy | ProdSettingsEnergy, ProdAdminEnergy | behind | Prod is the older Energy layout: GM logo header, Minerals and Gas cards (Gas shows 'estimate', no reset date), New games and Edits counters, Voice and Images bars, Build quality Save/Balanced/Best; Design: header with Back, 'Resources' and the game context line; Minerals/Gas cards with % left, reset date and period; 'This game, this period' totals; 'Working now' image work cards with agent, minutes and per-task Minerals/Gas; 'Previous work' accordion; No per-task cost cards in prod | #2158, #1429 | Resources screen by context (game / all games / admin) with Working now cost cards and Previous work (design Resources, ResourcesGames, ResourcesAdmin) |
| Resources: games | `ResourcesGames` (+ ResourcesGamesDesktop) | Newest board for this screen | /settings/energy |  | behind | Same prod screen as Resources: no all-games context, no per-game rows or work cards | #2158 | Resources: all-games context (design ResourcesGames) |
| Resources: admin | `ResourcesAdmin` (+ ResourcesAdminDesktop) | Newest board for this screen | /admin/energy |  | not reachable | QA account (platformRole none) is redirected from /admin/* to the games list; screen not compared |  |  |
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
| Admin: builds (prod still) | `ProdAdminBuilds` (+ ProdAdminBuildsDesktop) | No board: prod still kept | /admin/builds |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: build detail (prod still) | `ProdAdminBuildDetail` (+ ProdAdminBuildDetailDesktop) | No board: prod still kept | /admin/builds/:jobId |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |
| Admin: intake (prod still) | `ProdAdminIntake` | No board: prod still kept | /admin/intake |  | missing design |  |  | No design board exists for this screen (the canvas shows a prod still) |

## Handheld

| Screen | Board | Why | Route in apps/web | Supersedes | Prod status | Differences | Covering tickets | Uncovered |
|---|---|---|---|---|---|---|---|---|
| Download: device | `ExportDevice` (+ ExportDeviceLandscape) | Newest board for this screen | game settings › Download |  | behind | The 'Play on a handheld' device picker matches the board (Miyoo Mini Flip, Steam Deck, Android and Other handhelds with Soon badges, Back and close X); Entry point differs: prod opens it from the in-game menu (More > Download); the board opens it from the game settings cog (Kevin 12-12: export from the game select settings cog, not in game); Prod marks Steam Deck live; the board's ExportDevice still shows it as Soon (ExportDeck shows it live) | #2933 | Move Download from the in-game More to the game settings cog (owner and player), per Kevin 12-12 (design AccessEntry, ExportMorePlayer, GameMore) |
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

## Catch-up list (prod behind or missing)

- **Title** (`Main`, behind): #2977; uncovered: Title screen menu orb (top right) as on the board, or drop it from the board
- **Sign in** (`SignIn`, behind): #2948
- **Invite / join** (`Join`, behind): no ticket
- **Account + role switch** (`Account`, missing in prod): #2948; uncovered: Sign-in methods section (passkeys with Add, email link) in the account area (design Account)
- **Game opened: owner / editor** (`GamesOpen`, behind): no ticket; uncovered: Opened game card: wide Play button, Edit button, version line, description and tag chips (design GamesOpen); recheck on a game with a description and tags before filing
- **Game opened: player** (`GamesOpenPlayer`, behind): #2933; uncovered: Player's opened card: wide Play button and description/tags (design GamesOpenPlayer), if Goblin Cellar has them set
- **Studio / edit menu** (`EditMenu`, behind): #2971, #2975, #2966
- **Game settings** (`AccessEntry`, behind): #2966, #2933; uncovered: Game settings as a bottom-sheet card list with status sublines (design AccessEntry) instead of the inline 2x2 tile grid; Download row in game settings
- **Game settings: player** (`ExportMorePlayer`, missing in prod): #2933; uncovered: Player settings cog with a Download row (or confirm it is dropped now that #2933 replaced the native handheld export)
- **Versions + publish** (`Versions`, behind): #2969
- **Forks + contributions** (`Forks`, missing in prod): #2966, #2967
- **Game access** (`Access`, behind): no ticket; uncovered: Access as its own screen with labelled Hide/Play/Edit segments and an owner card (design Access)
- **Game assets (allowlist)** (`ABAllowlist`, behind): #2538; uncovered: Catalogue browser API takes ~100 s under host load: every asset-browser surface (allowlist, catalogue, New Game adjust/fonts/sound) sits on 'Loading assets...'
- **New Game 1: genre** (`NgGenre`, behind): no ticket; uncovered: New Game steps: drop the GM logo and menu orb from the header so Back sits level with the title (as #2934 asks for the sound step)
- **New Game 3: look** (`NgLook`, behind): no ticket; uncovered: New Game Look step: family art thumbnails on each tile and the AI-generated toggle (design NgLook)
- **New Game 6: adjust sets** (`NgAdjust`, behind): #2538; uncovered: New Game Adjust step: like/dislike under each set tile, licence badges, Sprites/Models/Animations tabs, dropdown filters, likes count bar with the Next arrow at the bottom, no GM logo (design NgAdjust)
- **New Game 6: packs in a set** (`NgAdjustPacks`, behind): #2538
- **New Game 6: assets** (`NgAdjustAssets`, behind): #2538
- **New Game 9: sound (music)** (`NgSoundA`, behind): #2934
- **New Game 9: sound (effects)** (`NgSoundAEffects`, behind): #2934
- **New Game 9: sort and filter** (`NgSoundFilters`, behind): #2934
- **New Game 10: logo chat** (`NgLogo`, behind): #2590; uncovered: New Game logo step: GM logo and menu orb removed from the header (same header rule as #2934); Logo generation failed for the QA account on the preview (Logos couldn't be generated): check the image path from the preview
- **Play** (`PlayView`, behind): #2395, #2521; uncovered: Play view: a visible resting stick (glass pad) instead of an invisible floating zone, as the board draws it; or record on the canvas that sticks float and stay hidden until touched
- **Game menu: maker** (`PauseMenu`, behind): #2971, #2966, #2975; uncovered: Maker in-game menu: an Edit (pencil) orb in the orb row (design PauseMenu); verify on a running game the QA maker can edit
- **Game menu: player** (`PauseMenuPlayer`, behind): #2971
- **Game menu: More** (`GameMore`, behind): #2933; uncovered: In-game More: remove Download (it belongs to the game settings cog per Kevin 12-12), add a close X, plain icons; decide Accessibility and Invite on the canvas (design GameMore)
- **Game menu: controls** (`GameControls`, behind): #2933, #2395; uncovered: In-game Controls page: list the game's declared controls with glyphs, plus On-screen Auto/Show/Hide and button side (design GameControls)
- **Report a bug** (`BugReport`, behind): #1802; uncovered: Report a bug: voice-first input (record button, waveform, keyboard toggle, spoken words as a bubble with live status) and the -5 s / -10 s screenshots (design BugReport, signed off 'Canvas')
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
- **Reviews: bug reports** (`ReportReviewList`, behind): #2968, #1426
- **Bug report review** (`ReportReview`, behind): #2968
- **Player: more details needed** (`ReportNeedsInfoPlayer`, missing in prod): #2968; uncovered: Player side of 'Needs info': the notification and reply screen asking the player for more details (design ReportNeedsInfoPlayer), unless #2968 is widened to cover it
- **Bug report: retry opening game** (`ReportNeedsInfoRetry`, missing in prod): #2968; uncovered: Player 'retry opening the game' step from a needs-info notification (design ReportNeedsInfoRetry)
- **Catalogue: map** (`CatMap`, behind): #2844; uncovered: Catalogue map detail: the map image and its thumbnail fail to load (ProFantasy CC3 'Globe example')
- **Settings** (`Settings`, behind): #2616, #2489; uncovered: Settings: Sound section (Music, Effects), Voice section (Talk live with agents, Read replies aloud), S/M/L text size, Minerals/Gas bars on the Resources row, Credits row (design Settings)
- **Settings: GitHub not connected** (`SettingsGithubOff`, behind): #2616
- **Settings: on-screen controls** (`SettingsControls`, missing in prod): #2933; uncovered: On-screen controls Auto/Show/Hide in Settings (design SettingsControls), if still wanted now that #2640 was closed as superseded by #2933
- **Resources: game** (`Resources`, behind): #2158, #1429; uncovered: Resources screen by context (game / all games / admin) with Working now cost cards and Previous work (design Resources, ResourcesGames, ResourcesAdmin)
- **Resources: games** (`ResourcesGames`, behind): #2158; uncovered: Resources: all-games context (design ResourcesGames)
- **Download: device** (`ExportDevice`, behind): #2933; uncovered: Move Download from the in-game More to the game settings cog (owner and player), per Kevin 12-12 (design AccessEntry, ExportMorePlayer, GameMore)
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
(`ProdSettingsCredits`), and the admin invites, budgets, builds, build detail and intake pages (`ProdAdmin*`).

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

Canvas title notes removed with their rows (their boards moved to Archive): "Live in prod, 2026-12-02" on New Game, Edit, Review & activity and Catalogue; "Live in prod: phone landscape"; "Round 1 · Superseded"; "The same game live in prod"; the `?mode=edit` app-shell title. The remaining prod rows (Start, Games, Play, Settings & admin, desktop) are retitled "Prod only: no design yet".
