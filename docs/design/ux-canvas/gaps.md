# Canvas vs prod: gaps

Each design artboard of the canvas export, set against the web app on core main (f75469f5b, 2026-12-11). Routes and
components come from `apps/web/src` (grep and reading); "prod capture" means the canvas's own Prod screenshot of that
screen. Status:

- **shipped-matches**: prod builds this artboard (the code cites it or was built from it), no known layout difference.
- **shipped-differs**: prod has the screen, but its layout or controls differ from the artboard.
- **missing**: designed for the app, nothing in prod.
- **design-only-concept**: a future or exploratory design, not planned for the current app.
- **superseded**: replaced on the canvas by a later artboard; do not build it.

The "pick" column records design decisions for shipped-differs rows. A split pick names which parts follow prod
and which follow the canvas. Every `kevin` row still needs a decision and has a side-by-side still (artboard | prod) at
`assets-local/review/ui-library-picks/screen-<name>.png` on the host.

Refreshed for canvas version 1797031595-de98: Kevin's picks on #2502 replace the `kevin` entries where he answered, and
the AB* and Resources* rows are new. Refreshed again for 1797047536-afb5 (design passes A round 2, b, C and D, asset
browser round 3): the chat, Activity timeline, sound and system rows changed, and Themes and ChatComposer are new. The
prod column was not re-audited; core main is still read at f75469f5b. Refreshed for 1797062506-120d (themes wave 2,
wave 3): Activity gains its board, build order and desktop artboards, Settings and admin share one header, and
ThemeOptions is new; the prod column was again not re-audited. Refreshed for 1797064806-1ffe: Settings wave 4 (the user list) is approved. Refreshed for 1797066771-e729: the held-screens pass
adds 22 artboards, all Executor-designed on 2026-12-12, with Kevin's morning look pending and implementation authorised now.
They are listed under "Held screens" below; the prod column was not re-audited. Refreshed for 1797068688-cfe1: the
new Handheld page adds 45 artboards, also Executor-designed on 2026-12-12, listed under "Handheld" below. Refreshed for 1797091876-5469 (r7): Kevin's 12-12 notes (no grey cards, card lists,
export from the game settings cog with a personal-use flag, PC controls, the claim QR, the logo chat) change those rows
and add six artboards; the prod column was not re-audited. Kevin's words for each pick are in `signoff.md`.

## Missing and differing, most central first

Order: create → edit → play, then chat and voice, review, settings and theme, then the rest.

| artboard | screen / feature | prod route / component in apps/web | status | pick | evidence | open tickets |
|---|---|---|---|---|---|---|
| Editor | Edit mode: top bar (Back, Play/Edit segmented control, Minerals/Gas chip, menu with badge), always-visible tool rail, asset strip, composer bar | `/g/:id?mode=edit`: `routes/game/EditWorkspace.tsx` (EditPlayBar, GameEditWorkspace), `features/editor/EditorChrome.tsx`, `Rail.tsx`, `Tools.tsx` | shipped-differs | canvas | Kevin's 2026-12-11 priority. Prod has a lone Play orb, the chat behind a bubble, and EditorChrome folded in a `<details>` that only mounts when the manifest declares a palette, tools, controls or panels (Goblin Cellar declares none, see ProdEditShell). | #2524, #2525 |
| EditorLandscape, EditorDesktop | Editor at 844×390 and 1440×900 (chat as a right panel) | same as Editor | shipped-differs | canvas | follows Editor | #2524, #2525 |
| EditorPicks | Editor picks: category rail, Map sheet (search, Type/Set/Tags, chips, grid, Undo/Save map) | `features/editor/panel-navigation.ts`, `DevPanelHost.tsx`, `library/AssetLibrary.tsx`, `map/MapEditor.tsx` | shipped-differs | canvas | same purpose, different layout. The library is an overlay, not a sheet. | #2526, #2486 |
| Visuals | Visuals panel with SAVED/NOW split compare | `features/editor/hd2d/Hd2dPanel.tsx`, `SplitCompare.tsx`, `DevPanelHost.tsx` | shipped-differs | canvas | the controls exist. Prod's Hd2dPanel is a separate panel, not the dev-panel sheet with Revert/Save as default. | #2526, #1145 |
| Arena, ArenaLandscape | Arena test ground (spawn palette, sliders) | `DevPanelHost.tsx` (arena category), game-declared | shipped-differs | canvas | panel host exists, its arena content is game-declared | #2526, #2487 |
| EditMenu | Edit menu sheet: Play/chat/publish/bug orbs, Needs you, Work, 2-column grid | `features/game-menu/EditMenu.tsx`, `NeedsYou.tsx`, `app/StudioMenu.tsx` | shipped-differs | canvas | prod has Leave game, Sound and More orbs and a review section. The menu family (#2155) replaced this layout in prod. | #2526, #2155 |
| AgentChat | Edit chat as a half sheet with composer | `routes/game/EditConversation.tsx`, `features/build-chat/AiurComposer.tsx` | shipped-differs | canvas | prod opens the same conversation from a bubble orb. The composer is now the shared ChatComposer (pass C). | #2525, #1450, #2490 |
| ChatComposer | The shared chat bar with attachment, text, voice and Minerals estimate states; `chat.css` | `features/build-chat/AiurComposer.tsx` | shipped-differs | canvas | Pass C introduced the shared composer. The estimate was added in the held pass and is released for implementation. See ComposerCost and ComposerCostOver below. | #2490, #2525, #2622 |
| ChatA, ChatB | Editor chat: half sheet or full screen | `EditConversation` (bottom sheet) | open choice | — | see Open choices; both use ChatComposer (pass C) | #2525 |
| VoiceLive | Edit conversation sheet with the shared composer in live voice mode | `routes/game/EditConversation.tsx`, `features/build-chat/AiurComposer.tsx` | shipped-differs | canvas | This is the conversation sheet that users return to from VoiceLiveFull. See the full-screen variants in Held screens below. | #2490, #1425, #2617 |
| PlayView | Play view, translucent glass touch pads, menu orb | `/g/:id`: `routes/game/GameScreen.tsx`, `PlatformHud.tsx`, `packages/host/src/overlay.ts` | shipped-matches | — | touch pads and stick come from the host overlay (#1542, #1394) | — |
| PauseMenuPlayer, PauseMenu, PauseLandscape | Play menu (player; editor/admin) | `app/GameMenu.tsx`, `features/game-menu/family/PlayRoot.tsx`, `MenuPanel.tsx` | shipped-differs | prod | prod ships the newer approved menu family (#2155, approved 2026-12-08). These artboards predate it. | #2155 |
| BugReport | Report a bug | `features/game-menu/BugReportSheet.tsx`, `features/game-menu/PlayBugReportForm.tsx`, `features/bug-report/BugButton.tsx` | shipped-matches | canvas | the pause and pre-boot menus open the same voice-first sheet (#3038) | #1802, #1450, #3038 |
| NgGenre, NgLook | New Game: genre, look | `/new`: `routes/new/NewGameScreen.tsx`, `OptionTile.tsx`, `FamilyStep.tsx`, `StyleStep.tsx` | shipped-differs | canvas | NgGenre has three "Pick up to 3" circles above Approve (#2551). The held pass adds NgVibe, NgWorld and NgPlayers and connects the new steps to NgGenre and NgLook. | #1424, #2580, PR #2558 |
| NgSoundA, NgSoundALandscape, NgSoundFilters | New Game sound, round 2 A: list by artist with sort/filter sheet | `routes/new/SoundStep.tsx`, `sound-step.css` | shipped-differs | canvas | prod builds A (artist groups, like/dislike, sort and filter sheet). The canvas nests albums inside prod's glass cards, with art and waveforms (#2551, pass b). Kevin approved the phone view (NgSoundA). | #2517, PR #2558 |
| NgSoundAEffects, NgSoundAEffectsLandscape | New Game sound effects tab | `SoundStep.tsx` (music only) | missing | canvas | SoundStep has no effects tab. Kevin approved the effects view (NgSoundAEffects). | — |
| NgSoundB, NgSoundBLandscape | Sound round 2 B: album grid | not built | superseded | — | superseded by A; do not build | — |
| NgMusicA/B/C (+ landscape) | Sound round 1 variants | not built | superseded | — | superseded by round 2 (canvas note "Round 1 · Superseded"); do not build | — |
| Games, GamesLandscape | Games list, one game per row; landscape grid and rail | `/all`: `routes/games/GamesScreen.tsx`, `Tile.tsx`, `GameCell.tsx`, `games-list.css`, `games-responsive.css` | shipped-differs | prod | the canvas was changed to match prod (#2551). Landscape: tags may wrap to more rows where they fit. | #2483 |
| GamesOpen, GamesOpenPlayer | Opened game: X, tags, Play/Edit/cog | `routes/games/GameDetail.tsx` (Close game, tags, Play, Edit, settings cog) | shipped-matches | — | `GameDetail.tsx` lines 128–215 | — |
| AccessEntry | Game settings behind the cog | `features/game-menu/family/GameTools.tsx` | shipped-differs | prod | prod ships the approved settings design (#2041, approved 2026-12-08) | #2041 |
| Access, AccessLandscape | Per-user Hide/Play/Edit | `features/game-menu/family/GameTools.tsx` | shipped-differs | prod layout, canvas user list | prod ships the approved settings design (#2041). Wave 4: the shared user list was approved by Kevin (#2583, 2026-12-12). | #2041, #2583 |
| Versions | Versions + publish | `routes/game/versions/VersionsScreen.tsx`, `PublishSection.tsx`, `family/VersionsTool.tsx` | shipped-differs | prod | approved settings design #2041 supersedes it | #2041 |
| Review | Review question (A/B cards, note, send) | `/:slug/review`: `routes/review/ReviewScreen.tsx`, `features/commands-inbox/ReviewDeck.tsx`, `GlassPictureChoice`, `GlassNoteField` | shipped-differs | canvas | prod is a review deck (swipe/matrix), the artboard one question per screen | #1426 |
| Activity, ActivityBoard, ActivityBuildOrder, ActivityListDesktop, ActivityBoardDesktop, ActivityBuildOrderDesktop | Activity list, board, timeline and build order (phone and desktop) | `/all/activity`: `routes/activity/ActivityScreen.tsx`, `features/worker-builds/BuildTracker.tsx` | shipped-differs | canvas | the canvas adds a List/Board/Timeline switch (aiur dashboard views) and work cards with a screenshot (#2551, #2539). Pass C adds the Timeline (Gantt) view (`view="gantt"`); wave 3 adds the Board (`view="kanban"`) and build order (`view="build"`) views and desktop artboards. Open notes from Kevin (#2502); wave 3 awaits his look. | #1427, PR #2558, PR #2561 |
| TicketChat | Ticket conversation | `features/worker-builds/TicketConversation.tsx`, `TicketDetail` | shipped-differs | canvas | the artboard uses the shared flat chat and composer, and now work cards (#2539). Prod's ticket chat has its own markup. | #1427, PR #2561 |
| BuildOrder, BuildOrderDesktop | Now "Activity · timeline": Activity's Gantt view, phases and a now line | `features/worker-builds/BuildOrder.tsx` | shipped-differs | canvas | prod draws aiur's build order as lanes × phases. On the canvas it is now one of Activity's three views (pass C). | #1427 |
| BannerA/B/C | Activity indicator | none in prod | open choice | canvas | Kevin picked the canvas banner on #2502 | #2524 |
| PicksTabs, PanelDrawer | Editor picks as bottom tabs or a side drawer | none | open choice | — | see Open choices | #2526 |
| Settings | Settings (account, view-as, text size, touch side, voice) | `/settings`: `routes/settings/SettingsScreen.tsx`, `SettingsAccount.tsx`, `SettingsResources.tsx`, `features/settings/TextSizeSlider.tsx` | shipped-differs | prod layout, canvas header and touch-side control | Keep the approved Settings layout (#2041). Apply the shared canvas header (no GM logo, Back level with the menu orb, title centred), use the Left and Right icons in the approved order, and call the role Maker (#2583). Theme switch missing in both. | #2041, #2489, #2583 |
| Account | Account + role switch | `routes/settings/SettingsAccount.tsx` (role, View as, name) | shipped-matches | — | view-as and role sections exist | — |
| Resources | Minerals + Gas | `/settings/energy`: `features/energy/EnergyScreen.tsx` | shipped-differs | canvas | prod screen is the older Energy layout. The canvas now uses prod's gas icon and work cards per game (#2539). | #2158, #1429, PR #2561 |
| LimitReached | Limit reached sheet | `features/energy/LimitReached.tsx` | shipped-matches | — | built from this artboard (#2255) | — |
| Admin, Users, UsersInvite, UserType, UsersLandscape | Admin people, users, invite, user type | `/admin/*`: `routes/admin/Oversight.tsx`, `GlassUsers.tsx`, `Users.tsx`, `Invites.tsx` | shipped-differs | canvas People, Users, Invite and User Type, prod Admin desktop shell | Prod has 8 sections in this audit. For #2583, remove Oversight and put its game actions in game settings. Use the approved header, shared user list (`.ulist`) with separate invitations, equal invite email margins and red Remove user button. Admin desktop keeps its approved header and navigation with People replacing Oversight. Approved by Kevin (2026-12-12; UsersLandscape by Executor default). | #2323, #2583 |
| CatHome, CatHomeLandscape, CatHomeDesktop | Catalogue home | `/all/catalogue`: `routes/catalogue/CatalogueScreen.tsx`, `components/glass/Catalogue.tsx`, `CatalogueSearch.tsx` | shipped-differs | prod | prod ships the approved catalogue design (#2157, 2026-12-08), which supersedes CatHome | #2157, #2520, #2517 |
| CatAnimCompare | Animation compare | `components/glass/catalogue/AnimationPreview.tsx` (compare only in the editor picker) | shipped-differs | canvas | compare exists in EditorPicker, not on the catalogue detail page | #1504 |
| CatAllowlist, CatAllowAdd | Game allowlist and add | `/g/:id/assets`: `routes/game/allowlist/AllowlistScreen.tsx` ("Add to …", "Add from the catalogue") | shipped-differs | canvas | superseded by ABAllowlist (the one asset browser). Prod's list is a plain list. | #1504, #2538, PR #2562 |
| SignIn, Join | Sign in, invite join | `/signin`, `/join/:inviteToken`: `routes/signin/SignInScreen.tsx`, `routes/join` | shipped-differs | prod | the canvas was changed to match prod's glossy glass (#2551) | — |
| StartA, StartB | Start button: solid gloss or tinted glass | `routes/title/TitleScreen.tsx` (solid green Start) | open choice | — | prod ships A (solid) | — |
| AssetBrowser, ABCatalogue, ABCatalogueDesktop, ABNewGame, ABEditorPicks, ABChat, ABAllowlist, ABSound | One asset browser, hosted in the catalogue, New Game, editor picks, chat, allowlist and sound | `components/glass/Catalogue.tsx`, `EditorPicker.tsx`, `routes/game/allowlist/AllowlistScreen.tsx`, `routes/new/SoundStep.tsx` (separate pickers today) | missing | canvas | Kevin approved the browser on #2538; his changes to the tile states and selection bar are on the canvas, not yet re-reviewed | #2538, #2554, PR #2562 |
| ResourcesDesktop, ResourcesGames, ResourcesGamesDesktop, ResourcesAdmin, ResourcesAdminDesktop | Resources: game editor, all games, admin | `/settings/energy`: `features/energy/EnergyScreen.tsx` | missing | canvas | Kevin approved the 17 stills on #2539. Work cards were added after his review. The Executor released header A for every context and size, with Back, title, context line and a top-right menu orb. Kevin's look is pending. | #2539, PR #2561 |
| DevPanelKit | Dev panel kit (grouped controls, reset dots, Revert/Save) | `features/editor/DevPanel.tsx`, `DevPanelControls.tsx` | shipped-differs | canvas | controls exist. Panels still use the cream paper look (`--editor-panel`, ogm-glass/screens.md audit). | #2526 |

## Held screens (Executor-designed 12-12)

Kevin's morning look is pending, and implementation is authorised now (Kevin: nothing blocks tonight). Prod status comes
from the tickets; the prod column was not re-audited.

| artboard | screen / feature | status | open tickets |
|---|---|---|---|
| VoiceLiveFull, VoiceLiveFullLandscape, VoiceLiveFullDesktop | Two-way voice, full screen | missing | #2617 |
| ComposerCost, ComposerCostOver (and ChatComposer, `chat.css`) | Composer: Minerals estimate beside Send, over the balance | missing | #2622 |
| Saves, SavesSlot, SavesLandscape, SavesDesktop | Cloud saves (existing save plumbing in `features/editor/hud/saves.ts`) | missing | #2618 |
| SettingsGithubOff (and Settings) | Settings: GitHub row, not connected | missing | #2616 |
| AdminImport, AdminImportError, AdminImportDone, AdminImportDesktop, AdminMail, AdminMailOpen, AdminMailDesktop (and Admin) | Admin: import a game; mail outbox | missing | #2621 |
| NgVibe, NgWorld, NgPlayers (and NgGenre, NgLook) | New Game steps 2, 4 and 5 | shipped-differs | #2580 |
| NgLogo, NgLogoLandscape, NgLogoDesktop | New Game step 10: logo chat (generated logo on transparency, catalogue fonts liked and disliked) | missing | #2590 |
| Resources | Resources header A for the game editor, all games and admin | shipped-differs | #2539 |

## Handheld (Executor-designed 12-12)

Kevin's morning look is pending, and implementation is authorised now. Nothing in prod builds these screens yet, as far as
the tickets show; the prod column was not re-audited.

| artboard | screen / feature | status | open tickets |
|---|---|---|---|
| ExportMore, ExportDevice, ExportChecking, Export, ExportBlocked, ExportIncompatible, ExportDone, ExportDeviceLandscape, ExportCheckLandscape, ExportDoneLandscape, ExportCheckDesktop, ExportDoneDesktop | Download from game settings: device, check and choose, rights blocked, not a handheld game, downloaded and the install guide (phone, landscape, desktop) | missing | #2664 |
| Player, PlayerSettings, PlayerLibrary640, PlayerSettings640 | Handheld player: library and settings, at 752×560 and 640×480 | missing | #2657 |
| PlayerMatch, PlayerOnline, PlayerNearby, PlayerWaiting, PlayerMatch640, PlayerOnline640, PlayerNearby640, PlayerWaiting640 | Multiplayer: play online or nearby, rooms, Minis, waiting for players (752×560 and 640×480) | missing | #2691 |
| PlayerName, PlayerName640 | Letter grid name entry (752×560 and 640×480) | missing | #2711 |
| Cursor, CursorDrag, CursorPad, CursorPortrait | Pointer: touch-drag, drag held, gamepad, portrait | missing | #2701 |
| SettingsControls, SettingsControlsHide, GameControls | On-screen controls in Settings and the play menu | missing | #2640 |
| ExportSdWriting, ExportSdWritten | Write to SD card: writing, done | missing | #2668 |
| ExportDeck, ExportDeckDone | Steam Deck: live device, installer guide | missing | #2683 |
| ImportDrop, Sync, ImportUnknown, ImportNothing | Import from a card: drop, preview counts, unknown device, nothing new | missing | #2667 |
| SavesFromDevice | Saves: copy from device | missing | #2670 |
| ScoreClaim, ScoreClaimed | Score claim by QR: claim, claimed | missing | #2671 |
| ScoresFlagged | Owner review: flagged scores | missing | #2672 |
| ExportPersonal, ExportMorePlayer, GameMore | Export from the game settings cog: personal-use flag, player settings with Download, in-game More without Download | missing | #2664 |
| CursorPC | PC controls: WASD walk, mouse look, left click attack, right click block, no on-screen controls | missing | #2701 |
| PlayerScoreQR, PlayerScoreQR640 | High score claim QR on the Mini | missing | #2671 |

## Matching and concept rows

| artboard | screen / feature | prod route / component | status | evidence |
|---|---|---|---|---|
| Main, TitleSound, TitleSoundLandscape | Title + Start, tap for sound | `/`: `routes/title/TitleScreen.tsx`, `TitleTown.tsx`, `title.css` | shipped-matches | "Tap for sound" in TitleScreen; ProdTitle capture |
| NgAdjust, NgAdjustPacks, NgAdjustAssets (+ landscape, desktop) | New Game adjust: sets, packs, assets | `routes/new/AdjustStep.tsx`, `AdjustAssetGrid.tsx` | shipped-matches | built after the 12-02 mirror |
| NgSummary | Start with | `routes/new/AdjustSummary.tsx`, `step=summary` | shipped-matches | step list in NewGameScreen.tsx:49 |
| NgFonts, NgFontsSearch, NgFontsFilter, NgFontsPicked (+ landscape, desktop) | Fonts step | `routes/new/FontsStep.tsx`, `font-catalog.ts` | shipped-matches | `step=fonts` |
| NewGameChat | Interview | `step=talk`: `features/scope-chat/ScopeChat.tsx` | shipped-matches | — |
| CatAnim, CatAudio, CatModel, CatMap | Catalogue asset previews | `components/glass/catalogue/{Animation,Audio,Model,Map}Preview.tsx` | shipped-matches | CSS files cite these artboards |
| CatFlag | Useful for a game | `components/glass/GlassAssetFlag.tsx`, `routes/catalogue-detail/FlagForGame.tsx` | shipped-matches | ogm-glass/components.md |
| CatEditorAnim, CatEditorMusic | Editor asset pickers | `components/glass/catalogue/EditorPicker.tsx` via `features/editor/EditorAssetPicker.tsx` | shipped-matches | #1525 |
| CatKit, Components, Tokens | System pages | `apps/web/src/components/glass`, `glass-tokens.css` | see components.md | Kevin approved Toast, orbs and pills (pass A round 2) |
| Themes | Dark, Light A · Sunrise, Light C · Prism, with moving gradient backgrounds (`themes.css`, `assets/lib/`) | no theme switch in apps/web | missing | pass D (#2489); wave 2 approved by Kevin 2026-12-12, with the shared card tokens |
| ThemeOptions | Theme options: inputs on light (A lighter wash, recommended; B darker wash), progress edge, bright-button glow | no theme switch in apps/web | missing | wave 2 (#2489); approved by Kevin 2026-12-12 |
| CellarLinks, CellarPlay*, CellarVictory*, CellarDefeat*, CellarStates | Goblin Cellar's in-game UI | Open-Games `games/goblin-cellar` (not apps/web) | design-only-concept (for apps/web) | game UI, out of the app's scope |
| Forks | Forks + contributions | `/g/:id/merge` is the merge plan only | design-only-concept | future |
| MapBrowse | Map builder browse | none | design-only-concept | future (#2486) |
| ExternalGames | External games | none | design-only-concept | #1380, #1384 |
| ModelSettings | Model + effort | none | design-only-concept | #1458 |
| Coverage | Coverage table | — | reference | 2026-12-02 audit, kept verbatim |

## Prod mirror artboards (Prod*)

The 69 `Prod*.dc.html` artboards each show one prod screenshot from `project/prod/`, all captured 2026-12-02 (QA creator,
Chromium). They are prod by definition (shipped-matches). On 2026-12-11, 24 of the stills (22 screens, plus the two
`Pe` copies) were recaptured on prod with the QA account and republished to the artifact, because the 12-02 stills
showed broken game images, a blank game frame or a white page. Prod loads those images now. The list is in README.md.

## Limits of this table

- "shipped-differs" is judged from code structure and the canvas's prod stills, not from a pixel review of each screen.
- The prod side of the `kevin` side-by-sides was captured 2026-12-11 with the QA account (a player with Play access to Kevin's games,
  not an owner or admin). Four of them do not show the shipped screen, and that is itself a prod finding:
  - Activity and BuildOrder: `/all/activity` shows "Some activity is unavailable".
  - Resources: `/settings/energy` shows only "Sign in again" while the rest of the app is signed in.
  - Review: `/qa-review/review` shows "Previews could not be loaded".
  - CatAllowlist: `/g/<goblin cellar>/assets` opens the game, because QA is a player there, not the owner.
- BuildOrder has no route of its own: it renders inside the Activity build tracker.

## Game conversation review (#2973)

The [conversation artboard](project/Conversation.dc.html) uses the shared composer for the editor, in-game menu,
games list and player entry points. It shows a greeting and reply with no work, history loading, a pending send,
retry, reconnection with saved history, and a silent voice turn with Send disabled. The editor can see proposed,
queued and refused work. The queued example links to TicketChat. The player example stays answer-only and links to
the separate bug-report screen for owner review. NewGameChat keeps Make the plan as an explicit action.

The proposed thread scope is private to the signed-in person and the selected game and branch. A queued work item is
visible to people who can access that work. The rest of the conversation stays private. The artboard uses scripted
responses and does not make requests to the game API.
