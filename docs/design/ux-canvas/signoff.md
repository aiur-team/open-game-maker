# Canvas sign-off

Kevin's verdict on each page and artboard of the canvas export (version 1797339637-e9db), as of 2026-12-15. Sources:
his review of the r13 Editor v2 cards (#2871, 2026-12-13), his review of the r12 Editor v2 cards (#2871, 2026-12-12, applied as r13), the Editor v2 design pass (#2871, 2026-12-12, r12), his wave 11 Needs-changes note on the cost estimate (#2622, 2026-12-12, applied as r11), his wave 10 Needs-changes note on two-way voice (#2617, 2026-12-12, applied as r10), his wave 8 Needs-changes notes (2026-12-12, applied as r9), his wave 7 Needs-changes notes (2026-12-12, applied as r8), his review notes on the handheld and held screens (2026-12-12, relayed by the Executor; applied as r7), his Settings wave 4 approval (#2583, 2026-12-12), the Executor's held-screens and handheld passes (2026-12-12), his wave review of 2026-12-12 (relayed by the coordinator),
his picks on the review page (relayed on #2502), his approvals of the menu rows (flat, like prod), Toast, orbs and
pills, the New Game sound phone views and the effects view (relayed by the coordinator, 2026-12-11), the asset browser review (#2538), the Resources review (#2539),
themes (#2489), the chat bar (#2490) and the UI library cards (#2422, #2423). The canvas had no comments.

States:

- **signed off**: Kevin approved it, or picked it over prod. His words are quoted.
- **changes requested**: his exact words, and what to change on the canvas. "Applied" means the change is on the
  canvas in this version and waits for Kevin's re-look; "open" means the canvas still has to change.
- **awaiting his look**: a design pass changed it after his last verdict (round 2 of pass A, passes C and D, wave 3).
- **Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight)**: the held-screens pass (#2617, #2618, #2621, #2622, #2616, #2580, #2590, #2539). Workers may build
  these now; Kevin's verdict may still change them.
- **superseded**: replaced on the canvas by the artboard named; do not build it.
- **no verdict yet**: Kevin has not reviewed it.

Where Kevin wrote "see claude", the row says **details with coordinator**.

The "design pass" column names the pass that last changed the artboard. All four passes have landed in this export:

- **A** (round 2): Games, SignIn, menus, Components (Toast, orbs, pills).
- **b**: AssetBrowser, NgSound*, ABSound.
- **C**: Activity timeline, the shared chat composer (ChatComposer, `chat.css`), the gas icon.
- **D**: the Themes artboard, `themes.css`, `assets/lib/`.
- **wave 2** (themes, #2489): the ThemeOptions artboard and the wave 2 rules in `themes.css`.
- **wave 3**: the shared card tokens in `glass.css`; Activity's board, build order and desktop views; Games and
  menus; the asset browser; the settings and admin header.
- **wave 4** (Settings, #2583): the one user list (`.ulist` in `glass.css`) on Users, UsersLandscape, Admin, Access,
  AccessLandscape and Components.
- **held** (2026-12-12, Executor): the held-screens pass, listed under the state above.
- **handheld** (2026-12-12, Executor): the Handheld page (#2664, #2657, #2691, #2701, #2640, #2668, #2683, #2667,
  #2670, #2671, #2672, #2711).
- **r12** (2026-12-12): Editor v2 (#2871), a new page.
- **r13** (2026-12-12): his notes on the r12 Editor v2 cards (#2871).
- **r11** (2026-12-12): Kevin's wave 11 note on the cost estimate over the balance (#2622). ComposerCostOver is
  "changes requested, applied (r11)" and waits for his look.
- **r10** (2026-12-12): Kevin's wave 10 note on two-way voice (#2617). Every artboard it changed is "changes
  requested, applied (r10)" and waits for his look.
- **r9** (2026-12-12): Kevin's wave 8 notes (#2539 gradients, #2382 asset scope, #2622 cost estimate, #2618 saves). Every
  artboard it changed is "changes requested, applied (r9)" and waits for his look.
- **r7** (2026-12-12): Kevin's review notes, below. Every artboard it changed is "changes requested, applied (r7)" and
  waits for his look.

**Kevin's notes, 2026-12-12 (r7).** All applied on the canvas (README, "Changes in 1797091876-5469"):

- UI library, global: "remove that light gray card style from UI library and canvas and in app completely. darker and
  more transparent." No grey fill is left on the canvas; the app's tokens still need the same change.
- Lists, global: "always use card lists when listing in UI vs individual cards with rounded corners and gaps for each."
- Player library (#2657): "use lists cards for games list and logos instead of text".
- Play nearby (#2691): kept, over Wi-Fi (same network, or a Mini Plus hotspot), never Bluetooth (docs/research/2628.md).
- Export (#2664): "all the game export menus should be from the root game select settings cog, of the top level menu
  settings page, not something user does in game"; on Export blocked: "just make sure player can flag it is for
  personal use if there is a license conflict to get around issue".
- PC controls (#2701): "on pc map wasd to walk, mouse direction to look, left click attack, right click block and hide
  the on screen controls."
- Score claim (#2671): "there's no QR".
- Logo step (#2590): "the logo UX should have a separate client chat so user can describe it and have image mock
  generate it on a transparent bg. player can optionally asset catalogue select fonts they like and dislike and send
  those in the chat, but all logos should be image generated".

**Wave review, 2026-12-12.** Themes (#2489) wave 2 is approved in full, including the shared darker card tokens
from wave 3 (`--card-fill`, `--card-fill-hi`, `--card-gloss` in `glass.css`). Activity (#2502), Games, sign-in and
menus (#2551) and the asset browser (#2538) still have open notes from him; the wave 3 changes to them wait for his
look.

**Settings, wave 4, 2026-12-12.** Kevin approved Admin, Users, Access, AccessLandscape and the User list on Components
([#2583](https://github.com/its-everdred/open-game-maker/issues/2583#issuecomment-7648671053)). UsersLandscape is
approved by Executor default while he is away. The wave is released for implementation.

A pick of **prod** means the canvas should match prod. Those artboards were changed to match prod on the canvas (#2551).

## Start

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Main, TitleSound, TitleSoundLandscape | no verdict yet | — | — | — |
| SignIn, Join | signed off (prod); open notes (#2551) | Sign-in: Prod, "prod glossy glass is more current" | applied: SignIn matched to prod's glossy glass | A r2 |
| Account | no verdict yet | — | — | — |
| Prod* (6) | no verdict yet | — | prod stills | — |

## Games

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Games | signed off (prod); open notes (#2551) | Games list: Prod | applied: matched to prod | A r2 |
| GamesLandscape | changes requested, open | Games list (landscape): Prod, "this already looks good in prod. just allow the tags to take up multiple rows if there is room for them and they wont overflow in a weird way" | let the tags wrap onto more rows where they fit, without overflowing | A r2 |
| GamesOpen, GamesOpenPlayer | menu rows signed off (flat, like prod); game cover unclear; open notes (#2551); wave 3 awaiting his look | Menu rows: Canvas, "prod glossy glass borders is best, but i like the icons of canvas"; then approved flat rows like prod (pass A). Game cover: Library, "i dont actually understand what im viewing here." | applied: flat menu rows like prod, with the canvas icons; cover matched to prod. The cover needs a clearer question for the creator. GamesOpenPlayer: version as a tag, no maker (creator 2026-12-23, #4012), drawn for #4861. | A r2 |
| AccessEntry, Versions | no verdict yet (prod ships the approved settings design, #2041) | — | r7: card lists; AccessEntry gains the Download row (#2664). AccessEntry is now prod's settings grid with Access and Download tiles (creator 2026-12-15, #3037), drawn for #4861. | r7 |
| Access, AccessLandscape | signed off (#2583, wave 4, 2026-12-12) | Approve | shared user list with role-coloured avatars; 2027-01-02 (#4861): the app's "Invite by email" row drawn under the users | wave 4 |
| Prod* (8) | no verdict yet | — | prod stills | — |

## New Game

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| NgGenre | changes requested, applied; changed again in the held pass (#2580): Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) | Canvas, "remove the text, but add the number of options as filled in circles above approve. as player selects, fill in up to 3. label text that says "Pick up to 3" above it." | applied: text removed, three circles above Approve that fill as he picks, "Pick up to 3" label | — |
| NgVibe, NgWorld, NgPlayers (new) | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) | — | New Game steps 2, 4 and 5 (#2580) | held |
| NgLogo, NgLogoLandscape, NgLogoDesktop | changes requested, applied (r7); awaiting his look | "the logo UX should have a separate client chat so user can describe it and have image mock generate it on a transparent bg. player can optionally asset catalogue select fonts they like and dislike and send those in the chat, but all logos should be image generated" | applied: a logo chat; the generated logo on a transparent ground, fonts liked and disliked from the catalogue in a message, generated options in the reply (#2590) | held, r7 |
| NgLook | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) (#2580) | — | changed in the held pass | held |
| NgAdjust, NgAdjustPacks, NgAdjustAssets, NgSummary, NgFonts, NgFontsSearch, NgFontsFilter, NgFontsPicked | no verdict yet | — | — | — |
| NewGameChat, NewGameChatLandscape, NewGameChatDesktop | approved 2026-12-31, all three pictures, no note | the finished game card at the end of New Game: picture, name, one line, tags | the card takes the place of the row of picks once the plan is ready | #5032 |
| Prod* (6) | no verdict yet | — | prod stills | — |

## New Game: sound

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| NgSoundA, NgSoundAEffects | signed off | New Game sound: Canvas, "i like the album nesting of canas, but cards of prod"; then approved the phone views and the effects view | albums nested inside prod's glass cards, art and waveforms on every row | b |
| NgSoundALandscape, NgSoundAEffectsLandscape | no verdict yet (the phone views they follow are signed off) | — | — | b |
| NgSoundFilters | no verdict yet | — | — | — |
| NgSoundB, NgSoundBLandscape | superseded by NgSoundA (round 2 A) | — | — | — |
| NgMusicA, NgMusicALandscape, NgMusicB, NgMusicBLandscape, NgMusicC, NgMusicCLandscape | superseded by round 2 (canvas note "Round 1 · Superseded") | — | — | — |

The sound browser also follows the one asset browser (ABSound, below).

## Play

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| BugReport | signed off | Bug report: Canvas | The status says "Listening…" (#4861): nothing reads the game at that moment. | — |
| PauseMenuPlayer, PauseMenu | no verdict yet (prod ships the approved menu family, #2155); menu rows signed off (flat, like prod) | — | gas icon (pass C) | A r2, C |
| PlayView | [approved 2026-12-12](https://github.com/its-everdred/open-game-maker/issues/2582#issuecomment-7644192079) (#2591); its controls [approved 2026-12-18](https://github.com/its-everdred/open-game-maker/issues/3401#issuecomment-7848704132) (#3415, all four pictures) | 2026-12-18: "good but line up center of buttons with center of joystick. i want controllers to stay low on the screen, but include a little bottom and sidemargin so player isn’t clicking off screen" | 2026-12-30 (#4861): the stick and the buttons at the place, size and look of the approved default layout, Attack large at the bottom; 2027-01-02 (#4861): the menu button in the darker fill of #2591, readable over bright artwork | C |
| LimitReached | no verdict yet | — | LimitReached: gas icon | C |
| Prod* (8) | no verdict yet | — | prod stills | — |

## Edit

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| AgentChat, VoiceLive | changes requested, applied (chat bar, #2490); awaiting his look | Expanded: "send overflows, but generally like this. the two way chat should be a selection once the user clicks mic, so remove the chat bubble." Point: "i like the prod + button for new game". Pointed: Approve, "make sure to consolidate all chat UI/UX" | applied: one chat bar everywhere, the ChatComposer artboard (`chat.css`). Send appears only with text; the mic opens a Dictate / Talk live menu, so no separate chat bubble; + button as in prod | C |
| VoiceLiveFull, VoiceLiveFullLandscape, VoiceLiveFullDesktop (new) | changes requested, applied (r10); awaiting his look; implementation authorised now (Kevin: nothing blocks tonight) | #2617 (phone, Needs changes): "still show text appearing in left and right chat bubbles like regular chat to show who is saying what" | applied (r10, canvas 1797105522-ea0c): the live transcript is the regular chat thread (`.thread` and `.msg` from `glass.css`, `.chat .msg.me`/`.msg.a` from `chat.css`): the creator's words in blue bubbles on the right, the agent's in dark bubbles on the left, its reply appearing as it speaks (dim not-yet-spoken words, purple caret); older turns fade out at the top. Orb, timer, mute, end and back to chat unchanged; landscape and desktop import the same screen and follow. Before r10: two-way voice, full screen (#2617), the transcript as two centred lines | held, r10 |
| ComposerCost (new) | signed off (2026-12-12, wave 11); implementation authorised now (Kevin: nothing blocks tonight) | #2622: "i like this but move it out of input to the top right of card in line with \"Which one\""; wave 11 kept its plain white pill as the model for ComposerCostOver | applied (r9, canvas 1797104574-ff92): the estimate left the input; it is a Minerals pill ("~2–4%") at the top right of the "Which one?" card, in line with its title (`chat.css` .ask-hd, .cost-pills). Before r9: the Minerals estimate beside Send | held, r9 |
| ComposerCostOver (new) | changes requested, applied (r11); awaiting his look; implementation authorised now (Kevin: nothing blocks tonight) | #2622: "move ⚠️8% left to a pill left of the ~12% pill in top right of card"; wave 11: "~12 stays while, only warning is highlighted" (read as "white") | applied (r11, canvas 1797106518-ab7f): the "~12%" Minerals pill is the plain white pill of ComposerCost (`.cost`, no `.over`); only the "⚠️ 8% left" warning pill, left of it, keeps the orange highlight. Before r11: both pills orange (r9: the warning pill left of the orange "~12%" pill at the card's top right, the line above the field gone; before r9 the estimate sat beside Send) | held, r9, r11 |
| Conversation (new) | pending: Kevin's pick on #2973 is open (2026-12-15), not approved; draft for #3086 | — | game conversation states; AgentChat, TicketChat and NewGameChat link to it, ChatComposer passes the sent text to its host | #3086, #2973 |
| EditMenu | no verdict yet; menu rows signed off (flat, like prod) | — | gas icon | A r2, C |
| Editor, EditorPicks, Visuals, Arena, CatEditorAnim, CatEditorMusic | no verdict yet | — | Editor: ChatComposer and gas icon | C (Editor) |
| Prod* (7) | no verdict yet | — | prod stills | — |

## Editor v2

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| V2CellarArenaDesktop | signed off (r12 review) | approved | none | r12 |
| V2CellarArena, V2CellarArenaLandscape | signed off (review page, 2026-12-15, [#2871](https://github.com/its-everdred/open-game-maker/issues/2871#issuecomment-7718256971)) | approved | unchanged since r12 | r12 |
| V2CellarSound, V2CellarSoundLandscape, V2CellarSoundDesktop | signed off (r12 review) | approved | none | r12 |
| V2BlobsStage, V2BlobsStageLandscape, V2BlobsStageDesktop | signed off: removal approved (r13 card, 2026-12-13); removed, do not build | "map now makes no sense with new redesign and background, remove that tab" | the Stage tab and its three artboards are gone from the canvas | r13 |
| V2BlobsSound, V2BlobsSoundLandscape, V2BlobsSoundDesktop | signed off (r13 card, 2026-12-13) | approved | the category nav is Rules and Sound (no Stage tile) | r13 |
| V2DuskArena, V2DuskArenaLandscape, V2DuskArenaDesktop | signed off (r12 review) | approved | none | r12 |
| V2LokiTuning, V2LokiTuningLandscape | signed off (r13 card, 2026-12-13) | "add top level arena to choose between all enemies and stats to test", then approved | an Arena tile before Tuning in the category nav | r13 |
| V2LokiTuningDesktop | signed off (review page, 2026-12-15, [#2871](https://github.com/its-everdred/open-game-maker/issues/2871#issuecomment-7718256971)) | "add top level arena to choose between all enemies and stats to test", then approved | an Arena tile before Tuning in the category nav | r13 |
| V2LokiArena, V2LokiArenaLandscape, V2LokiArenaDesktop | signed off (r13 card, 2026-12-13) | approved | Arena › Enemies or Bosses, the picked one's health, damage, speed and count, Test; 2027-01-02 (#3402), changed after approval: gear added, for the default on-screen controls | r13 |
| V2RestoreBound, V2RestoreBoundLandscape, V2RestoreBoundDesktop | signed off (r12 review) | approved | none | r12 |
| V2PlaceDrag | signed off (r13 card, 2026-12-13) | "no background once you drag off the card, make item start to animate if it has an idle animation. some of the chosen settings aren't needed like "placement" and some should be sliders not buttons", then approved | the dragged brute has no card behind it and plays an idle loop | r13 |
| V2PlaceDrop, V2PlaceEdit | signed off (review page, 2026-12-15, [#2871](https://github.com/its-everdred/open-game-maker/issues/2871#issuecomment-7718256971)) | (as above), then approved | Place 2 and 3 play the idle loop | r13 |
| V2PlacePlay | signed off (r12 review: all 13 flow artboards approved) | (as above) | none | r12 |
| V2SceneCrypt | signed off (r13 card, 2026-12-13) | (as above), then approved | the dragged gravestone has no card behind it (no idle: it has none) | r13 |
| V2SceneSettings | signed off (review page, 2026-12-15, [#2871](https://github.com/its-everdred/open-game-maker/issues/2871#issuecomment-7718256971)) | (as above), then approved | How often is a slider | r13 |
| V2SceneNew, V2SceneFloors, V2ScenePool, V2SceneTry | signed off (r12 review) | (as above) | none | r12 |
| V2SettingsArena, V2SettingsMap, V2SettingsArenaLandscape | signed off (review page, 2026-12-15, [#2871](https://github.com/its-everdred/open-game-maker/issues/2871#issuecomment-7718256971)) | (as above), then approved | no Placement; Quick spawn, Floor shown and Scenes are sliders | r13 |
| V2NavCollapsed, V2NavCollapsedLandscape | signed off (r12 review) | approved | none | r12 |

## Play / Edit test

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| all 14 (Cellar*, Prod*Pe) | no verdict yet | — | — | — |

## Review & activity

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Review | signed off | Review screen: Canvas | — | — |
| Activity, ActivityBoard, ActivityBuildOrder, ActivityListDesktop, ActivityBoardDesktop, ActivityBuildOrderDesktop | changes requested, applied (r9); awaiting his look | #2539 (wave 8): "make colors gradient prettier, sometimes two colors in random patterns". #2584: board "cards with no image keep title and progress bar on a random gradient"; build order "match the aiur dashboard's dependency lines, and drop the needs/blocks tags"; desktop list "table columns, gradients, and a slightly bigger progress bar"; desktop board "more than 2 kanban columns" with standard names. #2539: "add random color gradient in all locations whenever a game ticket doesn't have a screenshot and have them take same height"; earlier: "canvas is in the right direction, but i want to borrow from the UI options of the aiur dashboard. there should be buttons that switch between a list view, a kanban board, and a gant chart view." Also (#2539): "anywhere we have a ticket list and there is a relevant screenshot or visual we could show to encompass the work, let’s include it on the left side of the  card. maybe have it fade the right side of the image into the background of the card and have the card title text centered and positioned over the right side of the image." | applied (r9, canvas 1797104574-ff92): twelve placeholder gradients (workcard.css .wk-ph g0-g11), each two token colours as a linear at one of several angles, a radial glow or a two-blob mesh, still fixed per ticket id. Before r9: applied (r8, canvas 1797100681-57cc): tickets without a screenshot get a gradient from a six-token palette, fixed per ticket id, at the image card height, in every view; the board uses Backlog, Todo, In progress, In review, Done (five columns on desktop, two at a time on the phone); the build order is a top-to-bottom graph like the aiur dashboard (S-curves into the waiting card with arrowheads, green cleared, red blocking) with no Waits on / After tags; the desktop list is a table with a still or gradient column and a 10px progress bar; ActivityBoardDesktop shows the board (the ticket modal opens on a card). Before r8: applied: List/Board/Timeline switch; work cards with the screenshot on the left; the Timeline (Gantt) view, shown in BuildOrder. Wave 3: Activity is "Activity · list", plus a Board (kanban) view, a build order view and desktop list, board (ticket open) and build order artboards. | C, wave 3, r8, r9 |
| BuildOrder, BuildOrderDesktop | changes requested, applied (r9); awaiting his look | #2539 (wave 8): "make colors gradient prettier, sometimes two colors in random patterns". #2539: the gradient note in the Activity row; earlier: Build order: Canvas, "combine this with what i said in the activity screen. this would be one of the 3 views discussed" | applied (r9, canvas 1797104574-ff92): twelve placeholder gradients (workcard.css .wk-ph g0-g11), each two token colours as a linear at one of several angles, a radial glow or a two-blob mesh, still fixed per ticket id. Before r9: applied (r8, canvas 1797100681-57cc): timeline name cells without a still get the per-ticket gradient. Before r8: applied: now "Activity · timeline", Activity with `view="gantt"` behind the same switch; BuildOrderDesktop moved to this page | C, wave 3, r8, r9 |
| TicketChat | changes requested, applied; awaiting his look | the #2539 work-card note above | applied: work cards; ChatComposer | C |
| Prod* (2) | no verdict yet | — | prod stills | — |

## Catalogue

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| AssetBrowser, ABCatalogue, ABCatalogueDesktop, ABNewGame, ABEditorPicks, ABSound | changes requested, open notes (#2538); wave 3 awaiting his look | approved flows 2, 3, 14, 19, 21, 24, 28 (#2538). Flow 27: "remove “in game” tags. actual first in game asset should have its top right circle filled in with green thumbs up. selection state should be blue with check box in it to select and send to an agent to say what to do with it". Flow 29: "oh i like this, but instead of “allow” button, do green thumb icon, red down thumb to quick approval or remove , or blue message icon to attach it in chat." Consolidation cards: "hybrid approach … see core #2538", details with coordinator | applied: no "In-game" tag, green thumbs-up circle, blue checkbox selection, icon-only selection bar (thumbs up, thumbs down, message); ABSound follows NgSound (pass b) and asset browser round 3. Wave 3: AssetBrowser and `asset-browser.css`. | b, wave 3 |
| ABCatalogueFilters | approved (#2844, design PR #3155) | 2026-12-17, round 6: sheet open and sheet with a selection approved; the desktop rail was approved on 2026-12-16 | built in the shared asset browser (`apps/web/src/components/glass/asset-browser/AssetBrowserPackFilter.tsx`); the phone sheet also lists the rail's categories and views, and is called Filter: "make sure the filter and sorting capabilities work the same on mobile as on wide screen" (2026-12-21, #3366) | approved, r6 |
| ABChat | changes requested, applied | flow 25: "this is the chat UI i want everywhere, just update and use prods glossy glassy borders" | applied: prod's glass rim; ChatComposer | b, C |
| ABAllowlist | changes requested, applied | Allowlist: Canvas, "see claude", details with coordinator (summary on #2538: Allowed / All assets toggle; allowed, not yet allowed and disliked states; a slide-up pane for a dislike) | applied in AssetBrowser's allowlist mode | — |
| AssetScope, AssetScopeStyles, AssetScopeLandscape, AssetScopeStylesLandscape (new) | changes requested, applied (r9); awaiting his look | #2382 asset scope card: packs (04-scope-packs-390x844) **Approve**; artists and styles, phone and landscape (02-edited-390x844, 03-edited-844x390, 04-scope-styles-390x844, 04-scope-styles-844x390) **Needs changes**: "players will not know these names, they should be cards with thumbnails" | applied (r9, canvas 1797104574-ff92): the asset scope screen (Goblin Cellar) drawn on the canvas, with artists and styles as catalogue tiles: each shows that artist's or style's own assets (one cover or a 2x2 mosaic) with the name under it and the pack count or artist below; tap to include (blue ring and tick), again to exclude (red ring), again to clear; the check saves. Styles get plain names (Low-poly 3D, Chunky low-poly, HD pixel, isometric, Tiny pixel, Toon 3D, Realistic medieval, Pixel bosses, Spell effects). The Packs tab is the approved prod list, not drawn. | r9 |
| CatAllowlist, CatAllowAdd | superseded by ABAllowlist | — | — | — |
| CatHome, CatAnim, CatAnimCompare, CatAudio, CatModel, CatMap, CatFlag | no verdict yet (prod ships the approved catalogue design, #2157) | — | — | — |
| Prod* (2) | no verdict yet | — | prod stills | — |

## Settings & admin

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Resources (held pass, #2539: Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight)), ResourcesDesktop, ResourcesGames, ResourcesGamesDesktop, ResourcesAdmin, ResourcesAdminDesktop | changes requested, applied (r9); awaiting his look | #2539 (wave 8): "make colors gradient prettier, sometimes two colors in random patterns". #2539: "add random color gradient in all locations whenever a game ticket doesn't have a screenshot and have them take same height"; earlier: Resources: Canvas, "prod has the correct icon fro gas, plz update the canvas with it. see claude for more details", details with coordinator. #2539: all 17 stills approved; the work-card note (see Activity); still 03: "see above image comment, but in this context use the game thumb+title" | applied (r9, canvas 1797104574-ff92): twelve placeholder gradients (workcard.css .wk-ph g0-g11), each two token colours as a linear at one of several angles, a radial glow or a two-blob mesh, still fixed per ticket id. Before r9: applied (r8, canvas 1797100681-57cc): work rows without a still (Cellar door sound, Publish check fix, Townsfolk voices) get the per-task gradient at the image row height (Resources, ResourcesDesktop, ResourcesGamesDesktop). Before r8: applied: prod's gas icon; work cards; game thumbnail and title per game. Open for Kevin: header A or B. | C (gas icon), r8, r9 |
| Settings, Admin, Users, UsersInvite, UserType | signed off (#2583, 2026-12-12): wave 3 for Settings, UsersInvite and UserType, wave 4 for Admin and Users. Settings (GitHub row, #2616) and Admin (#2621) changed in the held pass: Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) | — | Settings: gas icon. Wave 3: one header on every settings and admin page (no GM logo, Back level with the menu orb, title centred). Wave 4: one user list (`.ulist`, role-coloured avatars) on Users and Admin | C (Settings), waves 3–4 |
| SettingsGithubOff (new) | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) | — | Settings with GitHub not connected (#2616) | held |
| AdminImport, AdminImportError, AdminImportDone, AdminImportDesktop, AdminMail, AdminMailOpen, AdminMailDesktop (new) | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now (Kevin: nothing blocks tonight) | — | import a game, and the mail outbox (#2621) | held |
| AdminCosts and its 17 state and desktop boards (new) | drafted 12-21; awaiting his look | — | provider costs, limits and the emergency stop (#3721) | held |
| UsersLandscape | signed off by Executor default (#2583, 2026-12-12; Kevin away) | — | waves 3–4, as Users | waves 3–4 |
| Prod* (12) | no verdict yet | — | prod stills | — |

## Future

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Saves, SavesSlot, SavesLandscape, SavesDesktop | changes requested, applied (r9); awaiting his look; implementation authorised now (Kevin: nothing blocks tonight) | #2618: "all saves manual and auto should include a screenshot of the game. remove number circles and add image to the left of the card with gradient fade behind date time text, remove \"Slot X\"" | applied (r9, canvas 1797104574-ff92): every save row, auto and manual (and each earlier revision in SavesSlot), shows a game screenshot on the left of the card fading into a dark band behind the date and time; no number circles and no slot names: a row is its date and time, with "Auto save · v14" or the version under it; SavesSlot is titled "History". Before r9: cloud saves (#2618); Saves is now "Cloud saves (#2618)" | held, r9 |
| MapBrowse, ModelSettings | no verdict yet | — | — | — |
| Forks, ForksTree, ForksStates (new) | pending: Kevin's pick on #2967 is open (2026-12-15), not approved | — | Forks links to ForksTree; ForksTree redrawn and ForksStates added (owner fork card, player view, empty and merging states) from pc/2967 | #2967 |
| ExternalGames | approved 2026-12-20, round 5, all three pictures, no notes | — | "Source and updates" flow from pc/2958-external-game-design; GameSettings and GamesOpen changed with it | #2958 |

## Landscape & desktop

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| TitleSoundLandscape | no verdict yet | — | — | — |
| GamesLandscape | see Games | — | — | A r2 |
| CatHomeDesktop | no verdict yet | — | — | — |
| PauseLandscape | no verdict yet | — | — | — |
| AccessLandscape | see Games | — | shared user list with role-coloured avatars | wave 4 |
| the other 26 (Editor*, Arena*, UsersLandscape, CatHome*, NgAdjust*, NgFonts*, DevPanelKit, Prod*) | no verdict yet (UsersLandscape: see Settings & admin) | — | EditorLandscape, EditorDesktop: ChatComposer, gas icon | C (Editor*) |

## Open choices

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| BannerA, BannerB, BannerC | signed off (canvas over prod) | Activity banner: Canvas | the pick does not name A, B or C; gas icon | C |
| ChatA, ChatB | changes requested, applied (chat bar, #2490); awaiting his look | see AgentChat | applied: ChatComposer, as in AgentChat | C |
| StartA, StartB | no verdict yet | — | — | — |
| PicksTabs, PanelDrawer | no verdict yet | — | — | — |

## Coverage

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Coverage | no verdict yet (reference) | — | — | — |

## System

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| Tokens, Components | Components user list signed off (#2583, wave 4, 2026-12-12). Toast, orbs and pills signed off; themes wave 2 signed off (#2489, 2026-12-12), including the shared card tokens | Light themes: all five sheets approved, "Light A and C are good, id like both dark and light background colors to slowly animate, move around, and change color over time between different beautiful gradients. dark may already a little." "orange on orange is a little hard, we just need to be minful on light mode that background colors will interfere more with foreground. we could solve this with slight soubtle borders and/or shadows". Progress (light): "too boring, i suggest we do brighter colors bg for light mode, darker colors bg for dark". Colour: "we can use the color bg for light mode". Dialogs: "i don’t understand the red, is that literal or are you circling to show me?" (the red was a marker for the review still only). Toast: Canvas, "\"Play\" should be a triable play button, we should be using prod glassy glossy borders" Toast, orbs and pills: approved (relayed 2026-12-11) | applied: toast Play orb and prod rim (signed off). Themes: see the Themes row. Tokens grew to 1440×2000 and loads `themes.css`. | A r2, D |
| CatKit | no verdict yet | — | — | — |
| Themes | signed off: wave 2 approved in full (#2489, 2026-12-12) | his light-theme words in the Tokens row | Dark, Light A · Sunrise and Light C · Prism side by side: buttons, orbs, options, choices and picture choices on moving gradient backgrounds, with `themes.css` | D |
| ThemeOptions (new) | signed off: wave 2 approved in full (#2489, 2026-12-12) | — | Dark, Light A · Sunrise and Light C · Prism with the input options on light (A lighter wash, recommended; B darker wash) and the progress edge options; bright buttons glow in every theme; `themes.css` wave 2 rules | D, wave 2 |
| ChatComposer | pass C awaiting his look (#2490). Estimate (#2622): changes requested, applied (r9); awaiting his look; implementation authorised now (Kevin: nothing blocks tonight) | his chat-bar words in the AgentChat row | shared chat bar. The held pass adds the Minerals estimate beside Send and the over-balance message. r9: the estimate moved out of the input to pills on the card (ComposerCost, ComposerCostOver); no artboard passes `cost` to the composer now. | held, r9 |

## Handheld

Every artboard on this page is new in 1797068688-cfe1; r7 (1797091876-5469) changed some and added six.

| artboard | state | Kevin's words | canvas change | design pass |
|---|---|---|---|---|
| ExportMore, ExportDevice, ExportChecking, Export, ExportBlocked, ExportIncompatible, ExportDone, ExportDeviceLandscape, ExportCheckLandscape, ExportDoneLandscape, ExportCheckDesktop, ExportDoneDesktop | changes requested, applied (r8); awaiting his look | "personal use isn't actually something the user chooses, it should be a ⚠️ or ✅ that the game is telling the player, based on asset licenses, what they can or cannot do. sort of like '⚠️Personal use only, some assets are not licensed for publishing or resale'"; earlier: "all the game export menus should be from the root game select settings cog, of the top level menu settings page, not something user does in game"; Export blocked: "just make sure player can flag it is for personal use if there is a license conflict to get around issue" | applied (r8, canvas 1797100681-57cc): no flag and no "Who it's for" choice; a licence status row replaces the Rights check: a warning triangle with "Personal use only" and "Some assets are not licensed for publishing or resale" (ExportBlocked, with the packs that cause it), or a green tick with "Licensed for publishing" (Export, ExportCheckLandscape, ExportCheckDesktop); Download is always open; the install guide's launcher tile shows the GM logo (ExportDone and its landscape and desktop views). Before r8: applied: Download is a row of the game's settings sheet (ExportMore is now Game settings); a rights conflict offers the Personal use only flag and locks Download until it is set; Close and Done return to the games list. Was: Download from the game menu: device, check and choose, rights blocked, not a handheld game, downloaded and the install guide (phone, landscape, desktop) (#2664) | handheld, r7, r8 |
| Player, PlayerSettings, PlayerLibrary640, PlayerSettings640 | changes requested, applied (r8); awaiting his look | "replace red 'OGM' with GM logo"; "center smaller logos like dusk in that logo agree on the left"; earlier: "use lists cards for games list and logos instead of text" | applied (r8, canvas 1797100681-57cc): the header shows the GM logo in place of the red OGM badge; each game logo sits centred in a fixed logo box on the left, so narrower logos like Dusk Helm's are centred (Player, PlayerLibrary640). Before r8: applied: one card list with game logos in the rows; Settings as one list; the focus is the aqua ring on a dark row (#2657) | handheld, r7, r8 |
| PlayerMatch, PlayerOnline, PlayerNearby, PlayerWaiting, PlayerMatch640, PlayerOnline640, PlayerNearby640, PlayerWaiting640 | changes requested, applied (r8); awaiting his look | "center smaller logos like dusk in that logo agree on the left and move the 3 buttons in the same row as logo"; earlier: Play nearby: keep it, over Wi-Fi (research, #2628) | applied (r8, canvas 1797100681-57cc): Play, Play online and Play nearby sit in the same row as the game logo; logos centred in the logo box; GM logo in the header (PlayerMatch, PlayerMatch640). The version label left the expanded row to make room. Before r8: applied: card lists; the nearby list says Wi-Fi and the Play nearby chip uses the Wi-Fi icon (#2691) | handheld, r7, r8 |
| PlayerName, PlayerName640 | changes requested, applied (r7b); awaiting his look | "the keyboard is QWERTY" | applied (canvas 1797098160-6b22): QWERTY rows (Q–P, A–L, Z–M) with Shift, Delete, Space and Done on dark card keys, the aqua d-pad focus ring kept; the digit row is gone. Was: Letter grid name entry (752×560 and 640×480) (#2711) | handheld, r7b |
| Cursor, CursorDrag, CursorPad, CursorPortrait | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | Pointer: touch-drag, drag held, gamepad, portrait (#2701) | handheld |
| CursorPC (new) | changes requested, applied (r7); awaiting his look | "on pc map wasd to walk, mouse direction to look, left click attack, right click block and hide the on screen controls." | applied: PC legend (WASD walk, mouse look, left click attack, right click block); no on-screen controls or virtual cursor (#2701) | r7 |
| SettingsControls, SettingsControlsHide, GameControls | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | On-screen controls in Settings and the play menu (#2640); r7: card lists, GameControls goes back to GameMore; GameControls, 2026-12-30 (#4861), after his later words: the Edit row and the controller designer (#3402: "add new key value in the card above, label \"Edit:\" with value a select drop down with the names of all games", "append each individual button/stick to a list so user can click to edit any time", 2026-12-21; approved the same day, "all looks great, ship it!", and as built, all 6 images); flat cards ("remove all grey background gradients from all cards across the app", 2026-12-18, #3385) | handheld, r7 |
| ExportPersonal, ExportMorePlayer, GameMore (new) | changes requested, applied (r8); awaiting his look | see Export above; earlier: see Export above | applied (r8, canvas 1797100681-57cc): ExportPersonal is now the player's view of the same personal-use-only status (no packs list), Download open. Before r8: applied: the personal-use flag set and Download open; a player's game settings with Download only; the in-game More page without Download (#2664). ExportMorePlayer now shows the same grid with Forks (#2967) and Download, drawn for #4861. | r7, r8 |
| ExportSdWriting, ExportSdWritten | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | Write to SD card: writing, done (#2668) | handheld |
| ExportDeck, ExportDeckDone | Executor-designed 12-12; the creator's morning look pending; implementation authorised now | — | Steam Deck: live device, installer guide (#2683). ExportDevice shows the same devices: Steam Deck live, Miyoo Mini Flip switched off, as on the approved handheld picker (creator 2026-12-16, #2933), drawn for #4861. | handheld |
| ImportDrop, Sync, ImportUnknown, ImportNothing | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | Import from a card: drop, preview counts, unknown device, nothing new (#2667) | handheld |
| SavesFromDevice | changes requested, applied (r9); awaiting his look; implementation authorised now (Kevin: nothing blocks tonight) | #2618: "all saves manual and auto should include a screenshot of the game. remove number circles and add image to the left of the card with gradient fade behind date time text, remove \"Slot X\"" (the Saves note) | applied (r9, canvas 1797104574-ff92): the device save card and every save row show a screenshot fading behind the date and time; "Slot 1" and the slot names are gone (Sync, view saves). Before r9: Saves: copy from device (#2670) | handheld, r9 |
| PlayerScoreQR, PlayerScoreQR640 (new) | changes requested, applied (r7); awaiting his look | "there's no QR" | applied: the Mini shows the claim QR after a high score (#2671) | r7 |
| ScoreClaim, ScoreClaimed | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | Score claim by QR: claim, claimed (#2671) | handheld |
| ScoresFlagged | Executor-designed 12-12; Kevin's morning look pending; implementation authorised now | — | Owner review: flagged scores (#2672) | handheld |

## Game conversation review (#2973)

[Game conversation states](project/Conversation.dc.html) was approved with a change on 2026-12-15, as relayed by
NUC-GM. Kevin asked to consolidate the duplicate states. The board now groups the examples under Chat, Work
decision, Delivery, and Voice silence. The player view omits Work decision. The shared ChatComposer, TicketChat
link, and explicit NewGameChat plan action are retained. This pass changes the prototype only.

## The game's own chat in the drawings (#4051, 2026-12-31)

AgentChat, VoiceLive, ComposerCost and ComposerCostOver show the game's own chat that makers have, with the editor's bar of Editor v2 behind it ("replace message button with menu top right", 2026-12-22). VoiceLive has the "Show live voice" button, the way back to the call page; that button has no word from the creator yet. ComposerCost and ComposerCostOver wait for #4992 and are not in the design check until it is built. ForksTree uses the invented names and square screen corners. None of these is a new approval.

## Rating and selecting in the Catalogue (#4051, 2026-12-31)

ABCatalogueStates shows a game's assets with a rating being given and with several selected, on the phone. It follows what the creator said and approved after AssetBrowser was first drawn: both thumbs match until one is chosen and one check applies them (New Game round 3 notes, 2026-12-21; approved 2026-12-22, #3481), a selected list has Select all (round 4, #3366), and the asset's picture stands above its rating (2026-12-25, #4048). The bar and the rating window have the sizes of that approved build. The app takes three things back from the drawing: the coloured ring round a selected and a disliked asset, the dimmed words under an asset that isn't allowed yet, and the heavier check in a corner circle. A picture's rating window has no Details button ("don't need a details button", 2026-12-23, #4048); it stays for an asset whose page plays or turns it, on Allowed assets, whose page says where the game uses it, and in the Catalogue without a game, whose page sends it to one of the creator's games. This is not a new approval.

## A placed thing's values (#4438, 2026-12-31)

V2PlaceEdit and the values on V2CellarArenaDesktop follow `prototypes/ui/editor-properties`, which the creator [approved](https://github.com/aiur-team/open-game-maker/issues/4438#issuecomment-8257864554) on 2026-12-31: the name with its pencil instead of the path, Position and Raise first, tags, Copy, Lock and Delete in one row, the handles while Edit is in the hand, and the list that ends 12 px above the edge of the panel.

## The arena's settings (#4442, 2026-12-31)

V2SettingsArena, its Landscape and V2SettingsMap follow `prototypes/ui/editor-presets`, which the creator [approved](https://github.com/aiur-team/open-game-maker/issues/4442#issuecomment-8258470774) on 2026-12-31: a changed value has its arrow beside it, Reset layout, Clear all, Load layout and Save layout stand in two rows, and Revert, Compare and Save as default in one. In the arena Snap and Grid are a scroll away under them.

## 2027-01-01: the point button in the editor's message box

Kevin's card answer of 2027-01-01 05:25Z gave a thumbs up to "Point at two things, say make 1 like 2" on
`prototypes/ui/editor-chat-shows` (version 8ce9c826caa3). That board puts a point button ("Point at something") in the
message box of every editor screen, beside the plus. The older editor drawings predate it, so it is drawn into them
now; nothing else on them changed (a render before and after differs only in the message box row).

- `ChatComposer` draws the button when an artboard sets `point`, after the plus, or after the close button during a call.
  The 33 editor boards that import it (Arena, Place, Scene, Sound and Tuning, with their landscape and desktop views,
  AgentChat and VoiceLive) set it. Chats outside the editor do not.
- `prototypes/ui/editor-chat-context`, `editor-properties`, `editor-time` and `editor-words` draw it in their own message box. Their
  version changes; Kevin's approvals stay with the versions he approved.
- During a call the row reads [x][point], as the call state of editor-chat-shows draws it. That state was not on his
  card: it goes on his next list card once it is live.

## 2027-01-02: the Chat / Tasks switch in the editor's own chat

The creator asked on #5217 for "a standard Chat / Tasks view that every agent ticket has". AgentChat and VoiceLive show the
editor's own chat and predate it, so TicketChat's switch is drawn into them, between the head and the messages, with the
words Chat and Tasks; nothing else on them changed, except that
VoiceLive's messages no longer fit and stand 0.6px lower, where the app's scrolling puts them. The chat's other states are on the approved
`prototypes/ui/task-handoff`. None of this is a new approval.
