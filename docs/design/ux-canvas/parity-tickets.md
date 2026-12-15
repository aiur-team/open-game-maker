# Design parity: tickets to correct, close and file

**Applied 2026-12-14.** Design lines fixed on the 23 open tickets (#2948, #2966 and #2968 had closed). Acceptance
replaced on #2971, #2969, #2934, #2158, #2844 and #2933; #2968 had closed, so its additions are follow-up #3051.
#2977 closed (matches); #2929 left open (background matches, pack rows unproven). #2539 → follow-up #3050 (base
Resources board added to #2158); #2582 → follow-up #3038 (D2). Drafts: D1 #3037, D2 #3038, D3 #3039, D4 #3040,
D5 #3041, D6 #3042, D7 #3043, D8 #3044, D9 #3045, D10 #3046, D11 #3047, D12 #3048, D13 #3049. All filed held
(hold:pr-freeze, no agent:todo).

Canvas "OGM app: full UX" (2ekq1AipAUJgJveNDJxRRr, local mirror re-exported 2026-12-12) against the tailnet preview
(https://applekid.tailee0e71.ts.net:8444, build bf7a60378, 2 commits behind origin/main 19fcc077c), captured 2026-12-14
at 390x844 DSF 2 as the QA maker (owner of "QA Review" only; player on Goblin Cellar and Blobs; not admin). Per-board
detail is in `parity.json`; captures in `~/games/open-game-maker-2000/assets-local/design-parity/<Board>.png`,
side-by-side sheets in `.../design-parity/sheets/<Board>.png`.

Host load was 45-63 the whole pass. The catalogue browser API (`POST /api/catalog/browser`) took 101 s for the root
level, so every asset-browser surface sat on "Loading..." for 1-2 minutes; the Fonts step took 3-4 minutes in a second
run (it never finished within 200 s in the first). Goblin Cellar took ~45 s to reach gameplay.

Counts over the 141 screens: 22 match, 55 behind, 26 missing in prod, 23 not reachable with the QA account, 15 have
no design (prod stills). Not reachable: admin pages (QA is not admin), the editor and every chat/voice board (QA
owns only "QA Review", whose setup failed; its chat orb is disabled as a player), review cards and ticket chat (no
data), Saves (Goblin Cellar has no saves), LimitReached (needs budget exhaustion), Join (needs a live invite).

## 1. Ticket bodies that are out of date

**All design tickets: the Design line points at the wrong canvas.** 26 open tickets (#1525, #2156, #2158, #2159,
#2490, #2598, #2929, #2934, #2948, #2949, #2952, #2954-#2957, #2965-#2969, #2971, #2973-#2975, #2977, #2987) say
`Design: https://claude.ai/artifact/2R9v9J41qPrtnay5DbbUjM (approved OGM glass design ...)`. Kevin made the full-UX
canvas the target on 12-14; only #2521, #2958 and #2987 link it. Corrected line, per ticket:
`Design: https://claude.ai/artifact/2ekq1AipAUJgJveNDJxRRr, artboards <names below>; the glass design (2R9v9…) stays
the style reference for tokens and components.`

| ticket | what is wrong | corrected acceptance text |
|---|---|---|
| #2971 Game menu: Play and Leave side by side | Names only Play/Leave; the board also puts Restart on its own full-width row and titles the menu with the game name. Prod has two menus: the running-game menu (title = game name, full-width Resume, Restart + grey Leave in one row) and a pre-boot app menu (game-name title, lone Play orb, grey Leave pill, Tasks row, chat orb; the title reads "Menu" until the game manifest loads). The ticket names neither. | Done when, at 390x844 and 844x390, both the running-game menu and the pre-boot menu match PauseMenu / PauseMenuPlayer / EditMenu: title = game name; green Play and red Leave (exit-door icon, aria-label only) side by side at half width; Restart full width below; orb row sound, (edit for makers), bug, more. Parity sheets for Goblin Cellar running and before boot. |
| #2969 Versions | Says "use the list component" but not the board's layout. Prod is a full page (text "Back" pill, "1 of 5", New version from here, Publish card + Card-on-home toggle, Releases row, main branch card). The board is a sheet with a Private / Soon / Playable control, a Main row and an accordion of versions with Play and bullet changelogs. | Add: the Versions screen matches the Versions board (sheet with Back orb, Private/Soon/Playable segmented control replacing the Publish card and Card-on-home toggle, Main row, one card list of versions; tapping a version expands Play and its changelog bullets). 390x844 parity sheet. |
| #2934 New Game sound: drop GM logo | Scoped to the sound step only. The same GM logo + menu orb header also shows on Genre, Adjust ("Assets") and Logo; Vibe, Look, World, Players, Summary and Fonts already have the Back-only header. | Done when no New Game step shows the GM logo or menu orb (Genre, Adjust, Sound, Logo included), Back sits level with the step title as on NgGenre/NgSoundA, Skip uses the canvas fill; parity sheets for each of those four steps. |
| #2968 Bug report review card | Covers the owner's card only. The canvas also has the review list (ReportReviewList), the next-decision and needs-info-sent states (ReportReviewNext, ReportReviewSent) and the player side (ReportNeedsInfoPlayer, ReportNeedsInfoRetry). Prod's empty states read as errors ("That review is not open. It may already be answered.", "The review could not be loaded."). | Add: the Reviews list, the next-decision and sent states, and the player's needs-info notification and retry screens match their boards; empty and missing-review states use plain copy. Parity sheets for each board with a seeded report on a QA-owned game. |
| #2158 Usage view | Written before the Resources boards; it lists meters and controls but not the board layout (game context line, "This game, this period", Working now cost cards, Previous work) or the three contexts. Its sibling #2539 (Resources by context) was closed 12-14 as "replaced by Editor v2", which does not contain this screen. | Either reopen #2539, or add to #2158: /settings/energy matches Resources, ResourcesGames and ResourcesAdmin (header with Back, title, context line, menu orb; Minerals/Gas cards with % left, reset date and period; period totals; Working now work cards with per-task Minerals/Gas; Previous work accordion). |
| #2844 Catalogue matches the approved design | Top level and model/audio/animation detail now match the boards. Not listed: the map detail image fails to load (CatMap), and the 100 s catalogue browser response. | Keep open for the pack-level card style and breadcrumb; add: map assets show their image and thumbnail on the detail page; the browser API answers the root level in under 3 s on the preview. |
| #2933 Handhelds run the full OGM web app | It superseded the handheld export, import, score and controls tickets (#2640, #2657, #2664, #2667, #2668, #2670-#2672, #2691), but says nothing about their canvas boards, so 25 Handheld boards have no owner. | Add a line: "Handheld page boards (Export*, ImportDrop, Sync, Score*, ScoresFlagged, Player*, SettingsControls, GameControls) are obsolete except where listed here; the canvas drops the rest." and list the ones kept (at least the device picker, which prod already ships, and GameControls). |

## 2. Already done in prod (close candidates)

| ticket | evidence | what matches |
|---|---|---|
| #2977 Title Start button solid green | `design-parity/Main.png`, `sheets/Main.png` | Prod Start is solid green. The ticket's remaining work is canvas-side (drop the tinted StartB variant); close once the canvas records Start = A. No prod change is needed. |
| #2929 New Game Summary darker background | `design-parity/NgSummary.png`, `sheets/NgSummary.png` | Prod Summary already sits on the dark canvas with glass tiles (no light grey). Recheck against Kevin's own evidence image (`assets-local/review/pr-looks/core-2580-new-game-canvas-r2/img/NgSummary-390x844.png`) before closing; the capture had no picks, so only the background is proven. |

Closed tickets confirmed by this pass (no action): #2382 asset scope (AssetScope, AssetScopeStyles match), #2580 New
Game steps (NgVibe, NgWorld, NgPlayers, NgSummary match; NgGenre/NgLook/NgAdjust do not, see below), #2683 Steam Deck
(ExportDeck matches), #2616 Connect GitHub row (SettingsGithubOff row matches), catalogue detail pages (CatAnim,
CatAudio, CatModel match).

Closed tickets this pass contradicts: #2539 (Resources by context) closed as "replaced by Editor v2", but prod Resources
is still the old Energy layout and Editor v2 has no Resources board. #2582 (Play parity) folded into #2583 with the
BugReport sheet only partly landed (no voice-first input, one screenshot of three).

## 3. Uncovered differences: new ticket drafts

Each draft: problems first, then Design, then Done. File only after Kevin or the Executor confirms the conflicts noted.

### D1. Game settings: one card-list sheet with Download, and Download leaves the in-game menu

Problems: the game settings cog opens a 2x2 tile grid inside the opened game card (Activity, Versions, Variants,
Access) with no status lines and no Download. A player's opened card has no cog at all. Download ("Play on a
handheld" device picker, which already matches ExportDevice) is reachable only in game, from menu > More > Download.
Kevin, 12-12: "all the game export menus should be from the root game select settings cog ... not something user does
in game". Conflict to settle first: gaps.md recorded the pick "prod" for AccessEntry (#2041 settings design), while
the r7 canvas redrew it as a card list with Download.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards AccessEntry, ExportMorePlayer, GameMore, ExportDevice.

Done: the owner's cog opens a bottom sheet titled with the game name: Versions (live/testing line), Activity (working /
needs-you counts), Access (people count), Download; a player's opened card has a cog with Download; the in-game More
has no Download row; 390x844 parity sheets for owner and player.

### D2. Report a bug: voice-first input and the -5 s / -10 s screenshots

Problems: with the game running, Report a bug already opens the board's sheet (header, screenshot strip, game +
version chip, Logs, Private issue), but only the "now" screenshot is captured ("Some recent screenshots could not be
captured"), and input is a text field with Send instead of the board's voice-first controls (record button, waveform,
keyboard toggle, the spoken words as a bubble with a live status line). Before the game is ready, the same menu item
opens a smaller "File a bug" panel inside the app menu. Kevin's verdict on BugReport: "Canvas".

Design: 2ekq1AipAUJgJveNDJxRRr, artboard BugReport.

Done: on Goblin Cellar at 390x844, Report a bug shows now, -5 s and -10 s screenshots, opens voice-first (record,
waveform, keyboard toggle) with the words shown as a bubble while recording, and the pre-boot path opens the same
sheet; parity sheet.

### D3. In-game Controls page lists the game's controls

Problems: menu > More > Controls says only "Controls are set by this game." The board lists the game's controls with
their glyphs (Move, Attack, Drink potion) above On-screen Auto/Show/Hide and the button side. #2640 (the on-screen
setting) was closed as superseded by #2933, which does not mention this page.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards GameControls, SettingsControls.

Done: the Controls page shows every control the game declares (host control sets, #1394) with its glyph for the
current input (touch, pad, keyboard), plus On-screen Auto/Show/Hide and left/right button side, saved per player;
the same On-screen control appears in Settings; parity sheets for Goblin Cellar.

### D4. Settings: Sound, Voice, S/M/L text, Minerals/Gas bars, Credits

Problems: /settings has no Sound section (Music, Effects), no Voice section (Talk live with agents, Read replies
aloud), a slider instead of S/M/L text size, a "Resources 100% gas" row instead of Minerals and Gas bars, and no
Credits row. Conflict to settle first: gaps.md recorded "prod layout" for Settings (#2041), but the held pass and
wave 3 redrew the board; #2583 (Settings parity) closed with the prod layout.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards Settings, SettingsGithubOff, SettingsControls.

Done: after Kevin picks board or prod, /settings at 390x970 matches the picked layout; the sound and voice settings
work (volumes apply in game, voice toggles reach the composer).

### D5. Account: sign-in methods

Problems: no screen lists how the account signs in. The board's Account screen has a Sign-in section with Passkeys
("This phone", Add) and Email link. Prod puts name, email, role and view-as at the top of /settings and nothing
about passkeys; on the preview, passkeys are switched off entirely (#2948).

Design: 2ekq1AipAUJgJveNDJxRRr, artboard Account.

Done: the account area shows the passkeys on the account (with Add) and the email-link address; adding a passkey
works on the production origin; parity sheet at 390x844.

### D6. New Game Look: family art and the AI-generated toggle

Problems: the Look step tiles show a line icon on an empty card; the board shows each family's art with a pack count,
and an "AI-generated" toggle above Skip/Next. Recheck once the catalogue API is fast (D9): the art may be missing
because the thumbnails never arrived.

Design: 2ekq1AipAUJgJveNDJxRRr, artboard NgLook.

Done: each family tile shows its scene art and pack count; the AI-generated toggle filters AI-made families and is
saved with the picks; 390x844 parity sheet.

### D7. New Game Adjust: the board or the asset browser

Problems: the Adjust step now renders the one asset browser ("Assets", breadcrumb, style chips, placeholder pack
tiles with select circles, Next orb in the header). The board ("Adjust") has dropdown filters, Sprites/Models/
Animations tabs, art tiles with In-game/CC0/Credit/NoAI badges and like/dislike under each, and a likes count bar with
Next at the bottom. gaps.md marked NgAdjust shipped-matches before #2538 replaced it. Needs Kevin's pick.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards NgAdjust, NgAdjustPacks, NgAdjustAssets, ABNewGame.

Done: after the pick, the Adjust step matches the chosen board at 390x844 and 844x390, with like/dislike saved per set.

### D8. Opened game card: wide Play, Edit, description and tags

Problems: the opened card shows title, owner, plays, a round Play orb and the cog. The board adds the version line,
description, tag chips, a wide green Play button and a gold Edit button. Verify first on a real game with a
description and tags: the QA captures used QA Review (no build, no description) and Goblin Cellar as a player.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards GamesOpen, GamesOpenPlayer.

Done: an owner's and a player's opened card match their boards on a published game; parity sheets.

### D9. Catalogue browser takes 100 s to answer

Problems: `POST /api/catalog/browser {"path":[]}` on the preview took 101.5 s (2026-12-14 ~15:40 PT, host load ~60).
The catalogue, game allowlist, New Game Adjust and Sound steps show "Loading assets..." for 1-2 minutes (each
drill-down level again), and the Fonts step took 3-4 minutes. Font tiles also show raw names with braces
("{PixelFlag}", "{Weymouth Ribbon}") and a NoAI badge where the board shows OFL. #2520 (closed) fixed an earlier "never loads".

Design: n/a (performance); affects ABCatalogue, ABAllowlist, NgAdjust, NgFonts, NgSoundA.

Done: the root and first-level browser requests answer in under 3 s on the preview at normal load (measure p50/p95
with the host's load noted), Fonts loads in under 5 s, and font names display without the braces.

### D10. Catalogue: map images fail to load; animation clip thumbnails

Problems: the map detail page for ProFantasy "Globe example" shows an empty stage, broken-image alt text and a blank
thumbnail. The animation detail list has no clip thumbnails and no rig toggle on the stage.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards CatMap, CatAnim.

Done: map assets show their image and thumbnail; animation clips show a pose thumbnail; the rig toggle switches the
preview rig; parity sheets.

### D11. Title screen: menu orb and logo

Problems: the signed-in title has no menu orb at top right, and its logo lacks the "2000" banner the board shows. The
logo is an instance asset (`InstanceLogo`, /brand/logo.webp), so the board may simply be older art.

Design: 2ekq1AipAUJgJveNDJxRRr, artboards Main, TitleSound.

Done: Kevin confirms which logo is current (canvas or prod updated to match) and whether the title carries a menu
orb; prod and board agree at 390x844.

### D12. Play view sticks: visible pad or floating zone

Problems: in Goblin Cellar the move and aim sticks are invisible floating zones until touched and only a Block button
shows; the board draws a resting glass stick at bottom left and hand, rotate and edit orbs at bottom right.

Design: 2ekq1AipAUJgJveNDJxRRr, artboard PlayView.

Done: Kevin picks visible-at-rest or floating; the host overlay and the board agree.

### D13. Logo step could not generate a logo on the preview

Problems: the New Game logo step showed "Logos couldn't be generated." (Retry) in one run and "Generating logos..."
with no result in another, for the QA account on the preview. Check the image path (mock broker / Codex) from the
preview origin and whether the QA account is refused by budget.

Design: 2ekq1AipAUJgJveNDJxRRr, artboard NgLogo.

Done: the logo step produces a transparent logo for a QA run on the preview, or shows a clear reason when it cannot.

### Not filed: boards with no prod path (decide on the canvas)

- Handheld page: ExportChecking, Export, ExportBlocked, ExportIncompatible, ExportDone, ExportSdWriting,
  ExportSdWritten, ImportDrop, Sync, ScoreClaim, ScoreClaimed, ScoresFlagged and the eight OGM Player boards. Their
  tickets were closed as superseded by #2933; mark them obsolete on the canvas or name the survivors in #2933.
- Forks: covered by #2966 and #2967 (prod's Variants panel is empty).
- Editor v2 (21 boards): covered by #3012-#3021, all open and agent:parked.
- Access as its own screen: gaps.md recorded the split pick "prod layout, canvas user list" (#2041, #2583). Prod
  follows that pick, so the board's own layout is not a gap unless Kevin reverses it.
