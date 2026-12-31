# Screens, status and tickets

The New Game flow has no camera question; the selected style card’s source pack supplies the camera.
The Look step uses the eight families approved on 2026-12-20 (#3042), in order: Isometric, Pixel art, Chunky low poly,
Detailed low poly, Stylized 3D, Realistic 3D, Flat cartoon and Sketch. Each tile shows its approved scene edge to edge
and the count of packs in that family. Pixel art covers flat 2D packs; angle-specific packs belong to Isometric.
The Chunky low poly and Detailed low poly scenes have AI-generated provenance in their media metadata.


Canvas: https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM. Each link opens that artboard. Status: **existing** (restyle of a shipped screen), **Monday** (new for the 2026-11-30 launch), **future** (designed now, built later). Audit: routes in `apps/web/src/routes/*/route.tsx` at core main ed58582f2, captured at 390×844 and 1280×800 with the mocked API.

| Screen | Artboard | Status | Route / code today | Tickets |
|---|---|---|---|---|
| Tokens, components | [Main](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Main), [Components](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Components) | Monday | `tokens.css`, `review-glass.css` | #1449 |
| Title + Start | [Title](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Title) | existing | `/` TitleScreen, TitleTown, compact landscape Start | #1419, #2578 |
| Sign in | [SignIn](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-SignIn) | existing | `/signin`, `/login`; light passkey pill | #1407, #2551 |
| Invite / join | [Join](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Join) | Monday | `/join` and `/join/:inviteToken` | #1407, #2916 |
| Account + view-as | [Account](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Account) | Monday | `/settings/account` | #1448, #3041 |
| Home / game selection | [Home](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Home) | existing | `/all` GamesScreen | #1419, #1405 (Coming soon card) |
| Home, card tilts toward the thumb | [HomeTilt](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-HomeTilt) | existing | `/all` Tile, `tilt.ts` | #2160, #2161 |
| Game sheet | [GameSheet](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GameSheet) | existing | GameDetail: a ▶ Play pill takes the rest of the row beside the yellow Edit and Settings circles | #1419, #2843, #3406 |
| New Game steps | NgGenre, NgVibe, NgLook, NgWorld, NgPlayers | existing | `/new` NewGameScreen, shared New Game controls in `/admin/ui#new-game` | #1419, #1424, #2537, #2580 |
| New Game assets | ABNewGame | existing | `/new?step=adjust` opens the shared `AssetBrowser` at the chosen visual look, with one full row of starting picks and likes/dislikes. An asset tap opens the review dialog; its corner checkbox adds to bulk selection. | #2538, #3366 |
| New Game music and sound | NgSoundA, NgSoundAEffects | existing | `/new?step=sound` uses the shared browser for music and effects after Assets; the connected rows share the rating and selection behaviour of visuals. | #2934, #3366 |
| New Game Fonts | NgFonts, NgFontsSearch, NgFontsFilter, NgFontsPicked, NgFontsLandscape, NgFontsDesktop | existing; single game text font per Kevin 2026-12-20; horizontal preview in one corner per 12-21 | `/new?step=fonts` FontsStep keeps the portrait cover and lists the fonts in connected rows, in as many columns as fit, below the compact preview. | #3366 |
| New Game Logo | [NgLogo, NgLogoLandscape, NgLogoDesktop](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr) | existing | `/new?step=logo`, step 9 of 10 between Fonts and Talk. Logo and Background have separate chats and selections. | #2590 |
| New Game interview | [NewGameChat](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-NewGameChat) | existing | `/new?step=talk` ScopeChat, with actual short answers, board bubble and tag styling, the shared composer and working line, and a solid Scroll to latest message orb. Make the plan appears when the agent has enough information, and the finished game card takes the place of the picks. | #1424, #1412, #1413, #2580, #3517, #5032 |
| Play view + touch controls | [PlayView](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PlayView) | existing | `/g/:id` GameScreen, PlatformHud, mid-edge buttons with count and availability. StudioMenu uses the translucent 48 px GlassOrb with a 22 px hamburger, 14 px inside the top and right safe insets. The deeper glass fill keeps the icon legible over bright artwork. When the game exposes Back, it aligns with Menu. | #1420, #1394, #2395, #2582 |
| Play view, floating stick under the thumb | [PlayStick](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PlayStick) | existing | host overlay (`packages/host/src/overlay.ts`), held rings and nubs clear of mid-edge buttons | #1542, #2395 |
| Handheld text entry | [PlayerName](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-PlayerName), [PlayerName640](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-PlayerName640) | approved | `host.textEntry` overlay, `packages/host/src/text-entry-view.ts`. One field for the text; the letters are for a controller only and stand at the bottom. | #2711, #3833 |
| Play view, virtual cursor | [Cursor](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-Cursor), [CursorDrag](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-CursorDrag), [CursorPad](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-CursorPad), [CursorPortrait](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-CursorPortrait) | R6 | Host `TouchOverlay`, preview in `/admin/ui#host-pointer` | #2701 |
| Play view, PC control legend | [CursorPC](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-CursorPC) | R7 | Host `TouchOverlay` with declared PC bindings, preview in `/admin/ui#host-pointer` | #2701 |
| Pause menu (play) | [PauseMenu](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PauseMenu) | existing | `PlatformHud`, before the game runs `LoadingMenu`; `PlayMore`, game-menu/family. More includes Share this moment for signed-in players when the build supports snapshots. | #1420, #2155, #3143, #3827 |
| Game credits (pause menu; app Settings has no Credits row) | [PauseCredits](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PauseCredits) | existing | PlatformHud credits page, CreditsList | #2160 |
| Steam Deck download and guide | [ExportDeck](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-ExportDeck), [ExportDeckDone](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-ExportDeckDone) | existing | Games list → the game's cog → Download, `features/handheld-export/DeckExportSheet` | #2683, #3037 |
| Editor | [Editor](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Editor) | existing | `/g/:id?mode=edit` EditWorkspace, features/editor | #1420 (chrome), #1449 |
| Editor asset slot | ABEditorPicks | existing | `SlotBrowser`: the shared asset browser on a sheet, at what the game approved for the slot, with All assets one tap away. Back, Escape and controller B close it. | #1525, #3620 |
| Catalogue asset detail | [CatMap](../ux-canvas/project/CatMap.dc.html), [CatAnim](../ux-canvas/project/CatAnim.dc.html) | existing | `/all/catalogue/asset/:assetId`. Maps show an image and minimap. The animation list shows clip poses, and the stage offers a rig switch when a compatible character is available. | #3046 |
| Menu and reviews (phone and tablet, approved) | `prototypes/menus-reviews-1789/` | Monday extension | StudioMenu, NeedsYou | #1789 |
| Reviews list: one card per round, wait pill, dismiss + undo (awaiting review) | [ReviewsList](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ReviewsList), [ReviewsListSwipe](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ReviewsListSwipe), [ReviewsListUndo](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ReviewsListUndo), [ReviewsListDesktop](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ReviewsListDesktop) | existing restyle | NeedsYou, review/model `reviewCards` | #1914 |
| Tasks (Reviews renamed): menu, list, admin-only Executor chat folded to one bar, chat open | [TasksGames](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksGames), [TasksMenu](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksMenu), [Tasks](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Tasks), [TasksChat](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksChat), [TasksPlayer](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksPlayer), [TasksLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksLandscape), [TasksKit](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksKit) | Reviews restyle + new chat | StudioMenu, NeedsYou | #2191 |
| Edit menu (global menu) | [EditMenu](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-EditMenu) | existing | EditMenu, StudioMenu | #1420, #3827 |
| Agent conversation | [AgentChat](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-AgentChat) | Monday | build-chat, EditConversation; the private game chat (`GameConversation`) answers, starts work itself with one live `GlassChatStep` line, and takes images through the composer's + | #1450, #1427, #2973 |
| Edit request cost | [ComposerCost](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-ComposerCost), [ComposerCostOver](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-ComposerCostOver) | Approved (export r11) | EditConversation, build-chat, `GlassComposerCost` | #2622 |
| Two-way voice | [VoiceLiveFull, VoiceLiveFullLandscape, VoiceLiveFullDesktop (r10)](https://github.com/its-everdred/open-game-maker/blob/796b3e5db77243a58e6aa17e1ce33795268ec344/docs/design/ux-canvas/project/VoiceLiveFull.dc.html) | existing | `features/build-chat/VoiceLive` overlay, opened with Voice then Talk live in the shared composer. Mute leaves the call open, Back to chat returns to the conversation during the call, and End closes the call and keeps the transcript in chat. The Executor's call stays in its composer. | #1413, #1425, #2617, #2490 |
| Pinned Executor chat and element selection | [Option A build spec](https://github.com/its-everdred/open-game-maker/issues/2490#issuecomment-7627553756) | existing | `StudioMenu`, `ChatBar`, `ExecutorThread` | #2490 |
| Report a bug | [BugReport](../ux-canvas/project/BugReport.dc.html) | approved | `BugReportSheet` over Play, with selectable recent screenshots, logs, typed reports and authorized dictation | #2582 |
| Review question | [Review](../ux-canvas/project/Review.dc.html) | existing | `/:slug/review/:number`, shared picture choices and note field, commands-inbox for rich reviews | #2584 |
| Activity List, Board, Timeline and Build Order | [Activity](../ux-canvas/project/Activity.dc.html), [Board](../ux-canvas/project/ActivityBoard.dc.html), [Timeline](../ux-canvas/project/BuildOrder.dc.html), [Build Order](../ux-canvas/project/ActivityBuildOrder.dc.html) | existing | `/all/activity` puts the scope picker beside the icon-only view switch. List and Board give every open task the same card or row, with its title, bar, percent and state in the same places: 0% until a percent is reported, N/A when it could not be read; a finished task keeps the small row on a phone and the card without a bar on the Board (#2598). Board shows five status columns on desktop and pages through up to two columns at a time on narrow screens. Timeline plots scoped work with `GlassTimelineSpan`. Build Order uses Aiur's published waves and dependency lines, with the critical path card at the bottom on desktop. It starts with only what is complete and the total, without a card (#3913), and each wave's label starts above its first card (#2598). With aiur off it lists the steps a game's planner filed, with their states, in one wave. | #2584 |
| Task window: messages, details and requests | [TicketChat](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TicketChat), [TicketChatHistory](../ux-canvas/project/TicketChatHistory.dc.html), [TicketChatHistoryDesktop](../ux-canvas/project/TicketChatHistoryDesktop.dc.html) | shared | `TicketConversation`, the one window for a task from the chat, editor, menu, request lists and Activity; `TaskDetails`, `GlassTaskContext`, `GlassTaskSection` | #1451, #1417, #2537, #2956 |
| Workflow progress: one request's stages and parallel lanes | [WorkflowProgress](../ux-canvas/project/WorkflowProgress.dc.html) | partial | The task window reads scoped WorkRunner workflow and lifecycle events with Aiur off. The label queue has no structured stage attempts or estimates; the rail awaits an authoritative workflow producer (#2159), and until then the window shows no stages. Review-gate links await card association (#3441). | #2954; with #2159 |
| Visual updates with capture time | [WorkflowProgress](../ux-canvas/project/WorkflowProgress.dc.html) | existing | `VisualUpdates`, under the timeline in the task window: the workers' stills and the files saved on the task, newest first | #1663, #2955 |
| Review in every location | #2956 round 2, approved 2026-12-20 | shared | TicketConversation, its Task tab, Requests across games and in the editor | #2956 |
| Tasks scopes: this chat, one game, all games by section (pass 2, awaiting review) | [TasksScopeChat](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksScopeChat), [TasksScopeGame](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksScopeGame), [TasksScopeAll](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-TasksScopeAll) | future | NeedsYou (one list today) | #1663; #1426, #2191 |
| Settings | [Settings](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Settings) | existing | `/settings` | #1421 |
| Minerals + Gas | [Resources](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Resources) | Monday | `/settings/energy` EnergyScreen | #1421, #1429, #1414 |
| Resources from game select and from admin | ResourcesGames, ResourcesAdmin (`docs/design/ux-canvas/project/`) | implemented | `/settings/energy?from=games`, `/admin/resources` ResourcesScreen | #3050 |
| Limit reached | [LimitReached](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-LimitReached) | Monday | `LimitReachedSheet` (edit chat, ticket chat, New Game, bug report) | #1404, #1429, #2255 |
| Publish + access | [Publish](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Publish) | Monday | releases PublishDialog | #1456, #1405, #1447 |
| Admin | [Admin](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Admin) | existing | `/admin/*` (8 sections → 4 tabs) | #1421 |
| Admin invite + access | [AdminInvite](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-AdminInvite) | Monday | `/admin/invites` | #1407, #1448, #1404 |
| Admin repo import, owner error, imported game | [AdminImport](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminImport), [AdminImportError](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminImportError), [AdminImportDone](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminImportDone), [AdminImportDesktop](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminImportDesktop) | implemented | `/admin/import` | #2621 |
| Admin mail outbox and message | [AdminMail](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminMail), [AdminMailOpen](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminMailOpen), [AdminMailDesktop](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-AdminMailDesktop) | implemented | `/admin/mail`, `/admin/mail/:messageId` | #2621 |
| Game access | [Game access](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#page-access) | Round 2 | Owner's game access list; Admin users and invite | #1497 |
| Versions + rollback | [Versions](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Versions) | future | `/g/:id/versions`, releases | #1453 |
| Cloud saves | [Saves, SavesSlot, SavesLandscape, SavesDesktop](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr) | existing | Pause menu → More → Saves (`SaveSlotsSheet`) | #2618, #1454 |
| Save recovery: imported games, and any game after its saves conflicted | [Save recovery](../ux-canvas/project/SavesRecovery1386.dc.html) | existing | Pause menu → More → Saves (`SaveRecoverySheet`) | #1386, #3805 |
| Forks + contributions | [Forks](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Forks) | future | `/g/:id/merge` | #1455 |
| Map builder browse | [MapBrowse](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-MapBrowse) | future | editor/library, map | #1459 |
| External games | [ExternalGames](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ExternalGames) | implemented | Games → imported game → settings cog → Source & updates; `/all/game/:gameId/source` | #2958, #1379, #1380, #1386 |
| Model + effort | [ModelSettings](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ModelSettings) | future | none | #1458 |
| Home, one game per row with opt-in scroll parallax (second list style, awaiting review) | [GamesListOpen](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GamesListOpen), [GamesListClosed](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GamesListClosed), [GamesListLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GamesListLandscape), [GamesListTablet](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GamesListTablet); interactive states in `prototypes/ogm-glass/GamesList.html` | existing restyle | `/all` GamesScreen, GameDetail | #1639; builds with #1638, #1633 |
| Game settings behind a cog (awaiting review): Versions with Publish inside, Activity, Access, Assets | [AccessEntry](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-AccessEntry), [GameSheet](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-GameSheet), [Versions](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Versions) | existing restyle | GameDetail actions, releases PublishDialog, `/g/:id/versions`; Assets opens `/g/:id/assets`, and its Back reopens the grid it came from, here or in the editor's menu | #1639, #3645; supersedes the Publish artboard |
| Home desktop / landscape | [HomeDesktop](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-HomeDesktop), [HomeLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-HomeLandscape) | existing | `/all` | #1419 |
| Editor desktop / landscape | [EditorDesktop](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-EditorDesktop), [EditorLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-EditorLandscape) | existing + Monday chat | EditWorkspace | #1420, #1450 |
| Pause landscape | [PauseLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PauseLandscape) | existing | game-menu/family | #1420, #2155 |
| Unknown address, no access, crashed screen | none; one line, "Your games" and, after a crash, "Try again" | existing | `routes/play/DeadEnd.tsx`: the `/*` route, links without access, `ScreenErrorBoundary` inside the app chrome and each route's `errorElement` outside it | #3652, #3894 |

Instance users have a Player, Maker, or Admin type. An owner sets Hide, Play, or Edit for each user on each game;
Player users cannot receive Edit access. Maker type permits creating games but does not itself grant access to
another owner's game.

**2026-12-12 (#2583, wave 4).** Settings, Admin, Users and Invite share the compact phone header, with Back and Menu on
either side of the centred title. Admin opens on People. Admin, Users and game Access share the divided user list and
role-coloured avatars. Invitations have their own list. Admin and Users open the same invite form, shown beside the
users list on short landscape screens. Rotation preserves the email and type. The account name and invite email use
flat fields inside their glass cards. The User Type sheet pairs a full-width selector with a red Remove user button at
the lower left and Done at the lower right.

People links to All agents, Mail and Import a game. Mail and Import open full-width pages with Back to People.

Admins and maintainers use the game cog's Settings for release, early access and moderation. They can reopen Settings
for a game marked Delisted in their Games library.

**2026-12-14 (#2974).** Top navigation floats in place while lists scroll underneath. Use the shared pinned navigation
and its transparent, click-through scroll edge on Games, Settings, Activity, Catalogue, Versions, menus and chat. The
studio-wide edge appears only once something has scrolled and clears while a heading or Back control crosses it;
`GlassPinnedNav` retains its own glass edge. On wide screens the Tasks bar shares the list's centred 760 px column
(AppTaskScopes `.task-screen.wide .top`) unless a review is open; its faded edge still runs the full window width
(`ogm-pinned-nav-column`, Kevin 2026-12-20). Tasks no longer folds the Executor chat under its list (#3365).

## Layout rules for screens without their own landscape or desktop artboard

- Phone landscape (≤540 px tall): two columns; list or detail left, media or chat right; top bar 60 px; orbs 40 px.
- Tablet and desktop: content max 1280 px; sheets become centred 560 px panes; chats become a 420 px right panel beside the live view; Activity’s Timeline groups scheduled tickets by phase, and a row opens the ticket modal.

## Gaps found in the audit

- Mocked `/admin` shows "Not allowed" for a non-admin session; admin screens were designed from the source, not stills.
- Editor panels still use the cream paper look (`--editor-panel`); the design moves them to glass.
- No account screen or role switch exists yet (#1448).
- Creator review-intensity setting (#1393) and energy preference (#1253) have no place yet; both belong in Settings › Voice/Agents when built.

## Developer console (Kevin 2026-11-27: "AI writes the code, humans control things and make the calls")

Canvas page **Developer console**. All of it is **Monday design, post-Monday build**. Generic parts → core #1472; Dusk Helm arena → Open-Games #1102.

| Screen | Artboard | Status | Tickets |
|---|---|---|---|
| Editor picks (Map open) | [EditorPicks](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-EditorPicks) | Monday design, post-Monday build | core #1472, #1459 |
| Arena, Dusk Helm, phone portrait | [Arena](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Arena) | Monday design, post-Monday build | OG #1102, core #1472 |
| Arena, phone landscape | [ArenaLandscape](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-ArenaLandscape) | Monday design, post-Monday build | OG #1102 |
| Visuals with before/after compare | [Visuals](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-Visuals) | Monday design, post-Monday build | core #1472 |
| Dev panel kit, picks per game | [DevPanelKit](https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr#artboard-DevPanelKit) | Shared controls at `/admin/ui#editor` | #2537, editor panel layout #2526 |
| Choice: picks as bottom tabs | [PicksTabs](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PicksTabs) | choice | core #1472 |
| Choice: panel as side drawer | [PanelDrawer](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#artboard-PanelDrawer) | choice | core #1472 |

**Top level.** The editor opens on a few big picks in fixed order: Map (map maker; browse by type, set, tags, search), Arena (combat test ground), Visuals (lighting/HD-2D, shaders and filters, pixel finish, colour grade, 2D/3D mix), Characters (classes, gear, enemies), Tuning (gameplay numbers), Audio (music, SFX, voices), Chat (the agent, always last). A game's manifest declares which picks it supports; others never show (Blobs: Visuals, Tuning, Chat). Each pick opens its panel beside the live, playable game. Picks are icon-only (names in aria-label); the open panel's header names it.

**Dev panel.** Grouped controls (slider, toggle, segmented, colour swatches, action buttons: spawn, clear, reset, teleport). A control changed from its default shows a yellow dot, a yellow value and a reset arrow; the header counts changes. Footer: Revert (drop unsaved changes) and Save as default (publish the draft on the main version; hidden before the first one). Changes apply live. Phone portrait: a bottom sheet capped at the lower half, scrolling, collapsible to its header; the game stays visible above. Landscape: a 340 px right drawer, with Arena's spawn strip floating over the game. Desktop: the 420 px right panel used by chat.

**Camera.** Camera angle controls are a game-declared option, shown only when a game exposes them. Dusk Helm's camera is fixed isometric (Kevin 2026-11-27), so its Arena and Visuals have no camera controls; zoom appears only if the game declares it.

**Dusk Helm Arena.** Hero in the centre at the isometric camera. Spawn palette (goblin, skeleton, cave goblin, boss; real SmallScaleInt sprites from the game's packs) with a placed-count badge, count (1/3/5) and placement (near hero / ring), Clear all, enemy AI on/off, class swap (knight, archer, wizard) and weapon, combat sliders (damage, knockback, hit-stop, attack speed, aggression), quick look (HD-2D preset; pixel filter and 2D/3D mix in Visuals).

## Chat and Requests (Kevin 2026-12-20)

A task opens in one window everywhere (Kevin 2026-12-22): from a chat, the editor, the menu, a request list or Activity. Its header is the task's title in the middle over the newest picture of its work, or the game's cover and logo until there is one. Its Menu opens the app's own menu over the window, and closing that menu comes back to the chat. Every chat that covers the page's own menu button has it, also in the editor and before a build has its task. On a phone or tablet the window has Messages and Task tabs; on desktop the details sit beside the messages. An open request stays fixed at the bottom of Messages. Collapse it to reveal the composer. Replies to requests and agent messages retain a quoted source.

The details run in one order: the context card (state, step, running time, time left, one progress bar with its percent), the requests that need an answer with the past ones behind a button under them, Waits on, the workflow stages with the work finished beside them, the timeline (starting with what the agent does now) and its visual updates, Unblocks, then scenes, the model and the task's links. Waits on shows only while unfinished work blocks the task. Stages show only when the task has a workflow.

The game editor shows requests for the game. The game-select menu gives access to all requests in one list, with the games' names between them. Both share the expanded review card and show waiting counts. Only open requests and tasks are listed. Finished ones open in line from a Past Requests or Past Tasks button, and a past answer has a Show in chat action. A list that waits on the creator is one orange card with an orange glow. Requests outside the current context contribute to the menu count. An open request does not pause agent work unless the agent is blocked on it.

The app says Task, never Ticket, in every word people see or hear.

The window, its cards, the large picture and the lists of tasks and requests are dark in every theme, because their boards exist only in dark. Their roots carry `data-ogm-theme="dark"` (`theme="dark"` on a `GlassDialog`), and `expectSameInEveryTheme` in the browser tests compares their colours.

## Approved and pending designs (2026-12-08)

Canvas pages [Approved, building](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#page-approved) and [Pending review](https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM#page-pending) hold these as stills from
their prototypes (sources in the host's `assets-local/research/<name>/`, each a live HTML prototype). They are stills, not
canvas markup: the implementing PR builds from the prototype source and the shared components; once it merges, the Executor
replaces that row of stills with real artboards on their page.

| Design | Canvas | Status | Prototype | Tickets |
|---|---|---|---|---|
| Menu family (play, edit and select menus, light and dark) | `DsMenufamily01`–`06` | approved, building | [prototype](https://claude.ai/artifact/ULfHk9cr6PV9humtkYg9xf), `menu-family-2155/` | #2155 |
| Settings, cog (Versions, Access), Activity, play controls, run options | `DsSettings01`–`10` | approved, building | [prototype](https://claude.ai/artifact/KBsE67ffRHKjFZiqziNcMe), `settings-2041/` | #2041 |
| Catalogue | `DsCatalogue01`–`08` | approved, building, with Kevin's changes not yet in the stills: three columns on phone when a level has many assets; Low Poly is one subcategory, sortable by pack; asset tile images release abandoned requests on filter changes | [prototype](https://claude.ai/artifact/EdUFpG2CmzJWuHo5Ki7qCF), `catalog-2157/` | #2157 |
| Game asset scope | `AssetScope`, `AssetScopeLandscape`, `AssetScopeStyles`, `AssetScopeStylesLandscape` | R10 approved | `docs/design/ux-canvas/project/` | #2382 |
| Usage (creator and admin, Minerals and Gas) | `DsUsage01`–`07` | pending review | `usage-2158/` | #2158 |
| Workflow indicator in chat | `DsWorkflowinchat01`–`05` | pending review | [prototype](https://claude.ai/artifact/6Nzcdw1BwVajqb8tCJ311c), `workflow-2159/` | #2159 |

The catalogue, New Game assets step, editor asset sheet and slots, game allowlist and chat drawer use `GlassAssetBrowser` (core #2538), and select and rate assets in the same way (#3620). The game's asset scope takes its cards and rows from the same folder. The catalogue starts with asset type, then drills down with breadcrumbs. New Game starts its visual Assets step in the chosen look or set, with representative picks and category reviews, then offers music and sound effects in the same browser. The setup excludes maps and animations. Visual assets group by look, style family and category. Every one of them but New Game's visual step has a search field: in the header of the catalogue and of New Game's sound step, and otherwise beside or under the game's name. Filtering and sorting stay available below the top level, as separate controls with the same choices at every size. Game-context browsers start on Allowed and can switch to All assets. Audio results show album art, or a generated gradient where there is none, with the file's cached waveform and playback progress (core #2517). The Wave 3 approved artboards are pinned in PR #2603 at canvas `1797062506-120d`. Game-scoped cards use protected taxonomy thumbnails at 1x or 2x when available. The existing art and varied samples remain the fallback. Review controls open above the current screen, and with nothing selected the bar gives way to the rating totals.

Chat's plus orb opens the shared asset browser in a bottom drawer (`ABChat`, core #2538). Select assets and press the message orb to add removable tags to the draft. The file attachment action remains in the drawer.

### Approved canvas picks (#2551)

The wave 3 export at `b87c84ed` supplies the icons and flat, hairline-edged Studio menu rows. The playable build toast has the glass edge and a green Play orb that opens the game’s play view.

In New Game, Genre shows “Pick up to 3” and three selection dots above Next. At the limit, the remaining genre tiles dim and disable. Sound and Catalogue share album browsing, including breadcrumbs, album art and real waveforms. New Game can allow or dislike tracks for the new game. Skip and Next float at the bottom of Sound, with Next beside Search in short landscape.

Sign In uses a light passkey button with dark text. In Games detail, the triangle opens Play and the pencil opens Edit. Tags wrap in landscape. A game cover uses the logo supplied by the game, including artwork with its logo baked in.

Game launch actions in Games, Activity, review cards and slices, Edit, Run Options, Versions, Forks and Releases use the filled triangle from the Components artboard (`GlassPlayButton`, core #2821). The Games spotlight uses wide Play and filled yellow Edit pills of equal width when editing is available. Play fills the space beside the settings orb for a player (GamesOpen and GamesOpenPlayer, core #3044). When requests wait for the viewer, an orange button with the `request` icon, the warning triangle, joins the row before the settings orb and opens the game's review list (GamesOpenRequest, core #3893). The creator, release version, description and tag chips appear above the actions when game data supplies them.
