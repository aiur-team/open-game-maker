# Build order, 2027-01-02

198 open tickets of this repository, in order. This is Open Game Maker's own queue: Aiur's tickets are in Aiur's queue and never here. Games have their own tickets in a private repository; a line says so where one is needed first.

## Take a ticket

```
node scripts/next-ticket.mjs --claim "<your name>" [--role ui,app] [--on cloud|pc|nuc]
```

It reads the live tickets, leaves out what is held, blocked or being changed in the same files, and claims the next one: first the editor, then Settings, the catalog and New Game, then everything else; within each, the most urgent first. `--list 10` only looks. `--release core#123` gives one back.

1. Read the ticket and its newest comments, and search the open pull requests: it may be done or changed since this page.
2. `gm skills preload --ticket <n>` prints the guides to load. A label is no proof that you read them.
3. Show the problem first. Fix it, and show that the same case now works and that the opposite case still does.
4. One test per change. No extra rounds and no fixes nobody asked for: put those in a ticket.
5. You may review and merge your own pull request. Review it with a fresh subagent, with another model where that costs no waiting, and merge when the checks pass. Nobody has to approve it.
6. Too big for one go? Split it among your own subagents. A cloud agent may start more cloud agents, each with its own claim.
7. Done is when a person can use it, not when it is merged. Say on the ticket what is live and what isn't. Then take the next one.

Ask the creator only what nobody else can decide, as a card on the review page, with pictures and a recommendation. Meanwhile take another ticket. A change to shared roles, skills or resources needs an admin's yes.

## Waves

Tickets in one wave don't wait for each other and don't change the same files: wave 1: 113, wave 2: 45, wave 3: 11, wave 4: 5, wave 5: 3, wave 6: 2. 19 wait for a decision, a release or a ticket that waits.

## New Game

From an idea to a game its maker can open.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #4433 New games start in the new editor | A maker creates a game and its editor opens with Level, Arena, Feel and Sound, each working. | 1 | 1 | 2 | qa | - |
| #3440 Preview check fails: new-game | The new-game preview check runs and passes on every preview deploy. | 1 | 1 | 2 | qa | - |
| #5211 A finished first build reaches its maker without anyone merging or publishing by hand | A maker opens the game that New Game built, without anyone merging or publishing by hand. | 1 | 1 | 3 | service, qa | - |
| #3653 New Game Look: every pack tile is blank | A maker sees the art of every pack on Look. | 1 | 1 | 1 | qa | - |
| #5205 New Game: a used-up daily allowance reads as "builder unavailable" | A maker whose daily allowance is used up reads that, and when it is back, instead of "builder unavailable". | 1 | 1 | 1 | app, service | - |
| #5195 First playable: the worker reports each step, and Activity shows it instead of 0% for 40 minutes | A maker sees in Activity that the first playable is being worked on, and at which step. | 1 | 1 | 2 | app, service | - |
| #3256 The creator's first New Game run: prove the whole flow on the preview, then hand it over | The creator makes a first game with + New Game on the preview and gets a playable first build in the edit page, with progress and a notification. | 1 | 2 | 3 | qa | #3440 |
| #5135 New Game: continue an unfinished new game on another device | A maker starts a new game on the phone and finishes it on the computer. | 1 | 1 | 3 | app, service, ui | - |
| #5181 New Game Look: nothing shows which pack was chosen | A maker sees which pack is chosen. | 2 | 2 | 1 | ui | - |
| #3313 Creator-edit fast path: first live preview within 5 min of dispatch (warm workspace, light hooks, incremental build) | A maker sees the first picture of a requested change within five minutes. | 2 | 2 | 2 | service, tooling | a games ticket |
| #5212 Offer a fresh logo when a game gets a new name | After a rename a maker gets a fresh logo with one tap, or keeps the old one. | 2 | 2 | 2 | ui, service | #5232 |

## Editor

Change a game by chat, by hand and with assets.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #3402 Controller layouts: a maker's layout for the game, each screen shape and each scheme by itself | A maker moves buttons for every player, without changing other screen shapes or schemes. | 1 | 1 | 3 | ui, controls, app | - |
| #4446 Arena: enemies in waves | A maker gives a placed enemy a wave number. | 1 | 1 | 2 | combat, ui | - |
| #5215 Editor: adding a track opens the catalogue where the current tracks are, with them selected | A maker sees the tracks in use and swaps them in one step. | 1 | 1 | 2 | ui, audio, app | - |
| #5230 Editor: Play says "The game could not load" although the game answered in time | Play in the editor opens the game also on a slow phone, and no placed piece is lost. | 1 | 1 | 2 | app, qa | - |
| #3695 The Hand tool moves the game's own camera | A maker reaches and edits a part of the level outside the screen, sharp at any zoom. | 1 | 1 | 3 | gameplay | - |
| #5151 Pieces the chat suggests, or you pick, go into the room | A maker puts suggested or picked pieces into the room in one step. | 1 | 1 | 4 | app, ui | - |
| #5174 Editor: turn handle, search icon, stacked covers, the game's top bar below the editor's | A maker sees a real game's hearts free of the editor's bars while editing. | 1 | 2 | 1 | ui, qa | a games ticket |
| #5228 Walk the editor as a maker, on a test maker's own copies of Goblin Cellar and Blobs | The whole editor is proven on a maker's own copies, before the creator tries it. | 1 | 2 | 2 | qa | #3402, #5151, #5215, #5230, a games ticket |
| #3947 A release takes the creator's finished map scenes along | A maker presses Publish and players get the rooms they drew. | 1 | 1 | 3 | service | - |
| #4470 Walk the editor of every released game | A maker can change, play and undo something in every released game, with the faults known. | 1 | 2 | 3 | qa | a games ticket |
| #4964 A song from a pack the game hasn't used is refused | A maker picks any allowed song and it plays. | 1 | 1 | 3 | service, app | - |
| #5067 Opening the editor loads the game twice | A maker opens the editor and nothing closes or restarts under their hands. | 1 | 1 | 3 | app | - |
| #4438 Editor drawings 2: six boards | The creator has answered each editor drawing that was built or planned. | 2 | held | 1 | design | creator decides |
| #1476 The game's UI library in the new editor | A maker opens the component gallery of a game that has one from the new editor. | 2 | 1 | 2 | ui | - |
| #4468 One editor: the old one is removed | Every game opens in the same editor, and changes to the game screen have to respect only one. | 2 | 3 | 5 | ui | #1476, a games ticket |
| #4428 Editor sound: same loudness, and the game's music while playing | On an iPad two tracks sound equally loud, and Play has the song just chosen. | 2 | 1 | 1 | audio, qa | - |
| #4475 Shared editor tools for every game: plan and order | One place shows what the editor can do, which game uses it and what is next. | 2 | 1 | 1 | tooling | - |
| #4478 Recolour enemies, heroes or props at once | A maker recolours all enemies, and players see it after the next publish. | 2 | 2 | 1 | qa | a games ticket |
| #5033 Editor: picked-up monsters kick, pieces can be placed quickly | Placing monsters feels alive, also with a controller. | 2 | 1 | 1 | qa | - |
| #5216 move a game's own on-screen parts in the editor, each screen shape by itself | A maker knows how moving a game's own screen parts will look. | 2 | 2 | 3 | design | #3402 |
| #4432 Two fingers move the view, a finger moves only what is selected | On an iPad a maker looks around without moving things by accident. | 3 | 1 | 1 | qa | - |
| #4466 Try it leaves your path on the map | After trying a room a maker sees where they walked. | 3 | 2 | 1 | qa | a games ticket |
| #4816 The new editor equals its approved design | The scene screens of the editor match their boards, and the check has no open exceptions. | 3 | 5 | 2 | ui | - |
| #3692 Remove the old editor panels from what a game can declare | An agent that declares an old panel gets an error instead of an empty editor. | 3 | 4 | 3 | app | #4468 |
| #4439 Remove the old ways games announce what they support | A game declares its editor support in one way. | 3 | 2 | 3 | app | a games ticket |
| #4484 Editor: a Colour row for a kind of figure | A colour set by the chat can also be changed and reset by hand. | 4 | 2 | 1 | ui | - |
| #4447 Editor sound: volume and loop of a track | A maker fixes a song that is too loud or jumps at its loop, without code. | 4 | held | 4 | audio, ui | #4438 |

## Settings

One place for account, agents, people and budget.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5225 Settings: Agents, Budget, People and Tools in light mode | Every settings tab reads well in light mode. | 1 | held | 2 | ui, app | People and Budget pull requests merged |
| #5227 Settings: the pages behind Tools look like the rest of Settings | Opening a tool feels like staying in Settings. | 1 | held | 3 | ui, app | People and Budget pull requests merged |
| #4885 "Allow paid APIs during gameplay" says nothing when saving fails | An admin knows whether paid services are on or off. | 1 | 1 | 1 | ui | - |
| #5224 Settings: the worker launcher follows the rules for new tasks | An admin sets which agent and model new tasks get, and the next task follows it. | 1 | held | 2 | tooling | app release with #5202 |
| #5123 Settings and admin: one place with one set of tabs | Every setting is found in one place, as a player, a maker and an admin. | 1 | 1 | 3 | ui, app, service | - |
| #1429 Epic: Minerals and Gas | An admin sees and limits what each person uses. | 2 | held | 1 | service | #1414 (parked), its child tickets close first |
| #3721 Admin: see every provider's cost (Netlify, Cloudflare, Railway and the rest), with limits and an emergency stop | An admin sees what every provider costs. | 2 | 1 | 1 | service | - |
| #5261 Game settings: count only the people who can play or edit | A maker reads how many people can really open the game. | 2 | 1 | 1 | service, app | - |
| #4861 What players see equals its approved design: play and edit menus, game settings and access, downloads, controls | The play and edit menus, settings, access and downloads look as approved. | 2 | 3 | 2 | ui, app | - |
| #4915 Commands, inbox and task list: equal rights for every administrator | A second administrator answers requests like the first. | 2 | 1 | 3 | service | - |
| #5226 Settings: tie the drawings to the pages and check that nothing was lost | Nothing from the old settings pages was lost, and the drawings guard the new ones. | 2 | held | 3 | ui, qa | #5225, #5227 |

## Catalogue

Find, hear, rate and use assets.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #3455 Catalogue previews: fonts, animations and special textures | Every font and animation shows a picture in the catalogue. | 1 | 1 | 3 | assets | - |
| #4872 A publish check must not rewrite the live asset index | The catalogue keeps its covers while somebody publishes a game. | 1 | 1 | 3 | service, tooling | - |
| #3454 Backfill catalogue previews: tiles, atlas rows, sound clips | Browsing never loads an original file. | 2 | 1 | 2 | assets | - |
| #1504 Asset catalogue epic | A maker browses, hears, sees and picks any asset we have. | 2 | held | 1 | assets | its child tickets close first |
| #4815 Catalogue, Allowed assets and the asset pages equal their design | The catalogue looks as approved. | 2 | 2 | 1 | ui | - |
| #2488 Game screenshots always show the latest UI: recapture on publish, flag stale ones | Every game screenshot on the sites matches the live build, and the check fails when one is older than the last publish. | 2 | 1 | 2 | qa, tooling | - |

## Reviews and tasks

Answer in the app and see the result.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5232 Four small drawings on one card: fresh logo, notifications, sent offers, instance requests | The creator sees four small drawings on one card. | 1 | 1 | 2 | design | - |
| #5213 A maker can play the build and read the choices on a review card | A maker plays the build and reads real questions on its review card. | 1 | 1 | 3 | ui, service | - |
| #1124 A real review answered in the app reaches the agent and comes back | A maker answers a review in the app and sees the result there. | 1 | 2 | 2 | qa | #5211, #5213 |
| #5217 a request that becomes its own task visibly leaves the chat | The creator picks how a request visibly becomes its own task. | 1 | 1 | 2 | design | - |
| #4981 Send a change from the editor's chat live | A maker approves a change in the chat and players get it. | 1 | 2 | 5 | app, service, ui | - |
| #2957 App page: Tasks scopes (this chat, one game, all games) | A maker finds tasks in Activity and open questions in Requests, for one chat, one game or all games. | 2 | 1 | 1 | qa, ui | - |
| #3977 Bug reports from real iPhones arrive without pictures: likely Safari can't make the WebP the game kit insists on | A bug report from an iPhone has its picture. | 2 | 1 | 1 | qa | - |
| #3682 Stopping a request leaves its open PR able to merge | A maker who stops a request can be sure it does not ship. | 2 | 2 | 2 | service | - |
| #34 Phone notifications reach the maker | A maker hears on the phone that the game is playable or a review is ready. | 2 | 2 | 3 | app, ui, service | #5232 |
| #5035 Playable choices on core requests: name the game | A person can play a choice on any request. | 2 | 1 | 3 | app, service | - |
| #3522 Preview check fails: chat-executor | The chat-executor preview check runs and passes on each preview deploy. | 3 | 1 | 1 | qa | - |
| #4821 Activity equals its approved design: list, board, timeline and build order | Activity looks as approved. | 3 | held | 1 | ui | creator decides |
| #4924 Review viewer on phone: Full screen orb covers the video's own menu | On a phone the menu of a video can be pressed. | 3 | 1 | 1 | ui | - |
| #4925 Review drafts: save after a pause and on leaving, not on every keystroke | A long note is saved without a request for each letter. | 3 | 1 | 1 | app | - |
| #4852 A plan does not keep the order the maker chose | A maker puts the steps of a plan in their own order. | 3 | 1 | 3 | service, ui, app | - |
| #3758 Task pictures: the best available picture for every task | A person recognises each task by its picture. | 3 | 1 | 4 | ui, service | - |
| #5144 Task conversation: a withdrawn older line stays on screen | A line that was taken back disappears from the conversation. | 4 | 1 | 1 | app | - |

## Chat and voice

Talk to the agent by typing or speaking.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #4467 Point at things in the running game from its chat | A maker points at a thing in the running game and says what to change. | 1 | 1 | 1 | qa | - |
| #4566 The editor's chat answers fast and changes only what was asked | A maker asks for a change and sees it within 2.5 seconds, and nothing else changes. | 1 | 1 | 1 | qa | - |
| #5207 Live voice lights the whole reply before it is read aloud | A person sees which words are being read aloud. | 1 | 1 | 1 | audio, app | - |
| #4482 The game's chat places, moves, copies, removes and colours things | A maker says "put two more by the door" and sees it, with one Undo. | 1 | 2 | 2 | app | - |
| #5031 The game's own chat: the Out of Minerals sheet, and dim words not spoken yet in a call | Somebody who is out of minerals in a game's chat sees what to do. | 1 | 2 | 2 | ui, app | - |
| #4461 The game's chat shows which setting or thing it means | "Where do I change that?" gets a button that opens the setting or rings the thing. | 1 | 1 | 4 | ui, app | - |
| #3464 Preview check fails: voice-chromium (Talk live control not reachable) | The voice check in Chromium starts Talk live, holds a two-way turn and passes on each preview deploy. | 2 | held | 2 | qa | creator decides |
| #3476 Preview check fails: voice-webkit (Talk live control and End not reachable) | The voice check in WebKit holds a two-way turn, ends it and passes on each preview deploy. | 2 | held | 2 | qa | #3464 |
| #3895 Chat in the editor: it doesn't show what happened to your tasks | With the chat folded, a maker sees that an answer or a finished task is waiting. | 2 | 3 | 1 | ui | - |
| #4231 MVP preview check: the game chat gets an agent reply | The creator can trust that a message in a game's chat gets a visible agent reply on every preview. | 2 | 2 | 1 | qa | - |
| #3258 Voice works end to end for the creator: dictation and two-way talk on the preview and a phone | The creator dictates a line and holds one two-way voice turn on a phone, confirmed on a review card. | 2 | held | 2 | qa | #3464, #3476 |
| #4268 MVP preview check: a slow agent reply still shows in the editor chat thread | The creator sees an agent reply appear in the editor chat thread even when it arrives late. | 2 | 3 | 2 | qa, ui | - |
| #4989 WebKit: one tap on the chat's microphone did nothing (seen once, cause not proven) | A person who taps the microphone right after the chat opens always gets a recording or an error. | 2 | 1 | 2 | qa, ui | - |
| #4992 Chat: what an answer will cost, before sending, also in the game's own chat | A person sees what an answer costs before sending it. | 2 | held | 3 | ui, app | creator decides |
| #4444 The chat sees the game: a picture with the message | The agent sees the scene a message is about. | 4 | 4 | 2 | app | - |
| #5210 Draw something and give it to the agent (later) | A maker draws something and sends it to the agent. | 4 | 1 | 2 | ui | - |
| #4483 The chat shows what cannot be saved yet | "Make the goblins twice as big" is seen at once, while a task makes it real. | 4 | held | 3 | app | #4438 |

## Copies and offers

Makers copy games and exchange changes.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5222 Test makers can see and copy each other's test games | Two test makers can try copies and offers with each other. | 1 | 1 | 2 | service, qa | - |
| #4047 Each game in its own repo, so one game never blocks another | One game's trouble never holds back another game's update, and a game can be copied with its history. | 1 | 2 | 5 | tooling, service | a games ticket |
| #4916 Sign in with GitHub, and game access that follows a person's real GitHub account | A person signs in with GitHub, and their rights follow that account. | 2 | 1 | 5 | service, app, ui | - |
| #5161 Forks: say before the press that a game can't be copied, and why | A person reads before the press that a game cannot be copied, and why. | 2 | 1 | 2 | app, service, ui | - |
| #5220 Try copy, offer and merge on one machine, with real git and no GitHub | Copy, offer and merge are tried end to end without live data. | 2 | 1 | 3 | service, qa | - |
| #5221 Tell an owner that an offer arrived, and its maker what became of it | Both sides hear about an offer and what became of it. | 2 | 2 | 3 | app, service, ui | #5232 |
| #4030 Import: live GitHub search, fork to the group, no folder, port or checkout | A maker finds a game on GitHub by name and imports it, without technical questions. | 2 | 1 | 4 | ui, app, service, import-game | - |
| #4912 An editor's changes go into their own copy and reach the original by approval | Two makers work on copies and bring changes to each other, and nobody loses work. | 2 | 4 | 4 | service, app | - |
| #5063 A game can have more than one owner | Two people own a game together. | 2 | 1 | 4 | service, app, ui | - |
| #4996 Update a copy with what its original released since | A maker gets the improvements of the original into their copy and keeps their own work. | 2 | 2 | 5 | service, app | - |
| #3922 Invite: its window becomes a small card in the middle, like the pause menu (after December 24) | The invitation is a small card, like the pause menu. | 3 | 1 | 2 | ui | - |
| #4009 Maker and admin invitations open the You're invited page with their role | An invited maker or admin first sees what they are invited to. | 3 | 2 | 2 | app, service | - |
| #4963 Notice before every push that a repository was made public on GitHub | Nobody puts private work into a repository that became public. | 3 | 1 | 2 | service, tooling | - |
| #3647 Imported games: tell the owner when the original has an update | The owner of an imported game hears of an update without looking. | 3 | 1 | 3 | service, import-game | - |
| #5223 Move an existing copy to its maker's own GitHub account | A maker takes over an existing copy in their own GitHub account. | 3 | 2 | 4 | service, app | #4916 |
| #4962 A switch for unreleased work in a public repository | An owner decides whether unreleased work may be public. | 4 | 1 | 1 | ui, app | - |

## Skills and resources

Every agent starts with the right guides and tools.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5196 One tagged list of tools and libraries that agents find by themselves | A maker asks for rain, and the agent finds the tested tool by itself. | 2 | 1 | 4 | tooling | - |
| #5219 Instance requests: an admin approves every change to shared roles, skills and resources | An admin approves every change to shared roles, skills and resources. | 2 | 2 | 4 | app, service | #4709, #5232 |
| #3630 Item cards for 25 Kenney 3D packs | A maker and an agent find these pieces in the catalogue. | 3 | 1 | 3 | 3d, assets | - |
| #3634 Item cards for 36 Sonniss sound packs | Every owned sound can be found. | 3 | 1 | 1 | audio, assets | - |
| #4042 VFX library: add koukaniFX | Agents know this effect library and what its licence allows. | 3 | 2 | 1 | vfx | - |
| #3516 Maps: tag the whole drop and every new map by itself | An agent finds any of our maps by words. | 3 | 1 | 2 | setting | - |
| #3940 Asset rights: an owned sound mixed into a game is refused | An owned sound can be cut and mixed for a game without a trick. | 3 | held | 2 | assets, audio | creator decides |
| #4583 Pack watch: updates of packs we own, one list | New versions of our packs are in the library. | 3 | 1 | 2 | assets | - |
| #3632 Item cards for 11 Synty packs | A maker and an agent find these pieces in the catalogue. | 3 | 2 | 4 | 3d, assets | #3630 |
| #1805 Map layout graphs for the map library | An agent finds maps by number of rooms, loops or secrets. | 4 | 1 | 2 | setting | - |
| #3633 Animation cards for the knockdown and recovery pack | A maker and an agent find these pieces in the catalogue. | 4 | 3 | 2 | assets | - |
| #4585 Look into a free database of rigged characters | Agents know whether these characters are usable on a phone. | 4 | 3 | 2 | 3d, assets | - |
| #3631 Item cards for 12 old Kenney sprite and sample collections | A maker and an agent find these pieces in the catalogue. | 4 | 1 | 3 | sprite, assets | - |

## Reliability

Online play, saves and releases hold up.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #3356 Game files download again on a second load | Opening a game a second time loads almost nothing. | 2 | 1 | 1 | service, qa | - |
| #4977 The app takes 30 s to open the first time on a slow phone | The app opens in half the time on a slow phone. | 2 | 2 | 1 | app, qa | - |
| #3357 Loading bar on the imported handheld game: prove it moves on a phone | A player opening the imported handheld game on a phone sees the bar move from start to finish and the game opens. | 2 | 1 | 2 | ui, qa | - |
| #3649 Switch on sign-in for every file a running game loads (built, never turned on) | Every file of a running game is given only to people who may play it. | 2 | 3 | 2 | service | - |
| #3723 Production: which server answers each request | Nothing an owner, admin or player opens on the public address breaks silently. | 2 | 2 | 2 | service, app | - |
| #4760 Purge: every folder agents create gets an owner and an age limit, and the library can never be reached | The disk never fills with leftovers, and the asset library is never touched. | 2 | 1 | 2 | tooling | - |
| #4894 The tunnel to production restarts itself when it is up but passes nothing | A dead connection between production and studio repairs itself within a minute. | 2 | 1 | 2 | tooling, service | - |
| #5229 Coming back to Goblin Cellar goes straight on, without the pause screen | A player who comes back to a run sees the pause menu first. | 2 | 1 | 2 | app, qa | - |
| #3648 Move the asset library to its own drive | The studio does not run out of disk, and no asset is lost. | 2 | 4 | 3 | assets, service | - |
| #4363 WebKit: app and game stop ~1.5 s after boot, 1 in 40 | A game on an iPad does not freeze while it starts. | 2 | 1 | 3 | service | - |
| #4868 A version of a listed game can wait for a look on the preview before players get it | A maker looks at a new version before players get it. | 2 | 3 | 3 | service, tooling | - |
| #3308 Capstone: prod backend on Railway, NUC becomes Access-gated staging, Funnel off | Players can go on playing when the main servers fail. | 2 | 5 | 4 | service, tooling | - |
| #4902 Input check queue: waiting releases first, and no lost run holds the only place | A release never waits behind a check that nobody needs, and a check that ran out of time in one part replays only that part. | 2 | 2 | 4 | service | - |
| #340 Device proof: second load of a game is fast on a tablet and an Android phone | Anyone can see measured cold and warm load times and bytes for one real game on a tablet and an Android phone against the content-hash cache. | 3 | 1 | 2 | qa | - |
| #3779 Host: the list of files that may not be redistributed is not set | A game is never made public with files we may not pass on. | 3 | 1 | 2 | service | - |
| #3830 A game from Cloudflare stops loading files if Cloudflare fails after a newer version came out | A running game goes on when the delivery network fails after an update. | 3 | 1 | 2 | service | - |
| #5074 Editor chat paints slower in Safari's engine | The chat opens as quickly on an iPhone as before. | 3 | 3 | 2 | app | - |
| #5231 A reload can lose up to 30 seconds of a run | A reload gives back the run as it was. | 3 | 1 | 2 | app, service | - |
| #5260 Online Blobs check: make the attack after a reconnect certain | The online check reports a fault only when players would have one. | 3 | 1 | 2 | qa, multiplayer | - |
| #3456 Catalogue previews on the CDN behind a signed token | The catalogue opens when the studio is off or slow. | 3 | 2 | 4 | service, app | #3454 |
| #4132 App: deploy every merge by itself, with a short check, an automatic way back, and tests on the PC (NUC as fallback) | A merged repair reaches players within 20 minutes, and a bad version goes back by itself. | 3 | 1 | 5 | tooling, service | - |
| #4406 App music: the fade can be cut short | Music ends softly when the app is hidden. | 4 | 1 | 1 | audio, qa | - |

## Engine and controls

Parts every game can use.

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #4896 gm qa inputs: prove every button one by one | A creator knows every button of a game works, in each way of playing, or the check names the one that does not. | 1 | 1 | 4 | qa, controls | - |
| #4899 Controller: a second key handler on admin and settings pages | A controller always moves to what lies in the pressed direction. | 2 | 1 | 2 | controls | - |
| #4993 A controller goes to rows that are scrolled out of sight and skips the button beside it | With a controller, every visible button can be reached and hidden rows are not chosen. | 2 | 2 | 2 | app, controls | - |
| #5097 gm check controls: say clearly when a game's control sets can't be read statically, and check the built copy instead | A creator whose manifest builds inputs with a spread gets a message that says what to change, and the control sets are still checked from the built manifest when there is one. | 2 | 1 | 2 | controls | - |
| #5173 A new 3D game's rooms are small in play on a phone held sideways | A new 3D game fills a phone held sideways. | 2 | 2 | 2 | 3d, qa | - |
| #4431 Imported LÖVE games: settings and buttons reach the running game | A maker changes a setting of an imported LÖVE game and sees it at once. | 3 | 1 | 1 | controls, qa | - |
| #4414 Touch: taps beside the Menu button reach the game | A tap just beside Menu always opens the menu. | 3 | 1 | 2 | controls | - |
| #4970 A controller can't get into the Music panel on a phone | A controller reaches every control of the Music panel. | 3 | 3 | 2 | controls | - |
| #5214 Steam Deck: test what we can ourselves, then hand over a short device check | The app is known to work on a Steam Deck, apart from a ten minute device check. | 3 | 1 | 2 | qa, controls | - |
| #4189 LÖVE games: other touch controls when the phone is held sideways | A LÖVE game has fitting buttons upright and sideways. | 3 | 1 | 3 | controls | - |
| #5218 Small proof: one 2D level on the 3D foundation, compared with the 2D starter | The creator can choose the default starter from measured facts. | 3 | 1 | 3 | 3d, gameplay | - |
| #4142 One multiplayer module for all games: OGM owns rooms and transport, engine shims translate, games only adapt | A game gets online play from one shared module instead of its own network code. | 3 | 2 | 5 | multiplayer, service | - |
| #4137 Research: record matches on the server in a short rolling window, to replay bugs exactly | A bug in a match can be replayed exactly. | 4 | held | 1 | service | creator decides |
| #4191 LÖVE preset: take over two fixes from the games | The next LÖVE game runs without these two fixes of its own. | 4 | 1 | 2 | import-game | - |
| #5115 Place, play, lose, again: one shared test run | An agent writes a test fight without repeating the phases. | 4 | 1 | 2 | gameplay | - |
| #1383 External games: pick the next game to import after play-testing | The creator has chosen the next imported game, so a worker can import it with gm-import-game. | 4 | held | 3 | import-game | #3280 (parked), creator decides |
| #3730 Games that need threads can't start on the public address | A game that needs threads starts for players. | 4 | 1 | 3 | service | - |
| #4471 Imported LÖVE games: test switches, slow motion, lines, placing | A maker tests and slows down an imported LÖVE game from the editor. | 4 | 2 | 3 | import-game | #4431 |
| #1389 Private commercial game data for imported games | - | 4 | held | 4 | import-game | creator decides |
| #4186 Shim standard: what a new engine family had to work around | An agent connects a new engine without reaching into our source. | 4 | 2 | 4 | import-game | - |

## Games

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #3803 Preview check fails: a released game on iPhone (host menu button missing) | The game health check passes for the player on iPhone on each preview deploy. | 1 | 1 | 1 | qa | - |
| #4844 Touch controls: a held control is dropped when the game changes its control set | A player keeps moving when the game changes its buttons. | 1 | 1 | 2 | controls | - |
| #4335 WebKit: game pages grow ~100 MB/min from the report-still ring's per-shot Worker | Long play on an iPhone or iPad does not fill the memory, and reports have their pictures. | 2 | 1 | 2 | qa | - |
| #3736 When the app closes a player's game in a match, tell everyone | A player whose game stopped can come back, and the others play on. | 2 | 1 | 3 | multiplayer, app | - |
| #3881 Online: catch up between pieces, and a clear pause on a bad connection | A match with a lost connection shows a pause instead of a freeze. | 2 | 2 | 3 | multiplayer | - |
| #3832 Preview check fails: a second released game | The game health check passes for this game on each preview deploy. | 3 | 2 | 1 | qa | - |
| #4514 Game options page shows the manifest default on a new device, not the player's saved pick | A player's saved choices show on a new device. | 3 | 1 | 1 | ui | - |
| #5010 A notice at the top of a game lies partly under the menu button on a phone | A notice on a phone can be read and closed. | 3 | 1 | 1 | ui | - |
| #4008 Rooms: six rare ways to lose a seat | Two devices of one person, or a pause at a bad moment, do not break a match. | 3 | 2 | 4 | multiplayer | - |
| #3937 Rooms: one lobby for all online games | Every online game has the same lobby. | 3 | 1 | 5 | multiplayer, ui | - |

## Own installations and outside agents

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #4709 Instance setup creates its shared repository by itself | Somebody who starts a studio gets its shared repository without handwork. | 2 | 1 | 3 | tooling, service | - |
| #4699 Outside agents: remaining commands, and the proof on a clean machine | An agent on a clean computer brings a game from request to published. | 2 | 1 | 4 | service, tooling | - |
| #4690 Developers bring their own agent | A developer's agent makes and publishes a game with its owner's rights. | 2 | 2 | 1 | service, tooling | #4699 |
| #4904 Operator display names come from the instance's settings, not from code | A new studio sets its own display names. | 3 | 6 | 1 | service | - |
| #4787 MCP server for outside agents, over the app's own API | A chat client works with the app without our command line. | 3 | 1 | 4 | service | - |

## Trailer and website

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5032 A short trailer for Open Game Maker | A visitor understands the product in about a minute. | 3 | 1 | 4 | ui, audio | - |
| #3771 Site recording: a real online match | A visitor sees people playing together online. | 4 | 2 | 1 | ui | - |
| #3769 Site recording: making a game by talking | A visitor sees a game being made by talking. | 4 | 3 | 2 | ui | #5032 |
| #5076 Home page: the trailer fills the first screen | A visitor sees the film first. | 4 | 2 | 3 | ui | #5032 |

## Our own tools

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #4794 gm publish can finish and never exit, which holds up the app update | A finished publish ends, and the app update goes on. | 2 | 1 | 1 | tooling | - |
| #4986 Preview checks: the range starts at the version players have, and skipped checks are listed | After a second small preview, the checks cover everything changed since the version players have, and the report names every check it skipped and why. | 2 | 4 | 2 | tooling | - |
| #5233 Nightly QA reports a failing check on its open ticket instead of opening a new one | A check that keeps failing has exactly one open ticket, updated with each new run's result. | 2 | 5 | 2 | tooling | - |
| #2882 Release gate runs before merge: gm publish check-only mode in og-batch and og-merge | A game change that could not be released is stopped before it is merged. | 2 | 2 | 3 | tooling | - |
| #4987 Release: a known red is accepted only when the check ended the known way | The release step refuses a red that ended differently from the accepted known ending, and its rules are in the repository with tests. | 2 | 2 | 3 | tooling, qa | - |
| #5052 Phone performance check is red on every deploy: compare with the version players have | A red speed check means that the new version is slower than the one players have. | 2 | 1 | 3 | tooling, qa | - |
| #3772 Check in every game's build that the editor works and no setting is dead | An agent is told which declared editor control or thing does nothing, before a person finds it. | 2 | 1 | 4 | tooling | - |
| #3033 QA browser checks reuse an HTTP cache per QA account: measure on the host | Anyone can read the bytes a host QA run downloads before and after the cache, taken on the host. | 3 | 1 | 1 | qa | - |
| #3981 Check release notes on every games pull request, with the publish's own rule | A missing or wrong release note is noticed before the merge. | 3 | 1 | 1 | tooling | - |
| #4051 Ship every approved Claude design into the app, consolidated, with design-vs-app cards | The app looks like its approved designs. | 3 | held | 1 | ui | its child tickets close first |
| #4311 Run the unreadable-save browser spec in WebKit where WebKit sign-in works | The warning about a save that cannot be read is known to work in Safari's engine. | 3 | 1 | 1 | qa | - |
| #5060 Chat check reports a blocked request when it closes the browser just as the app sends its opened note | A red chat check means a real fault. | 3 | 1 | 1 | tooling, qa | - |
| #3005 Full owner QA checks cannot see the hidden QA game | The full review and ticket-chat QA checks verify the owner verdict by game id, without listing test games to any person. | 3 | 1 | 2 | qa | - |
| #3676 Check the remaining gm commands on an overlay game | Every gm command works in a game that has its own repository. | 3 | 1 | 2 | tooling | - |
| #4830 Abandoned merge queue runs keep their runners | Checks wait less for free machines. | 3 | 1 | 2 | tooling | - |
| #5079 The online match check can fail because of how the round happens to go | A person can trust a red online match check: it turns red only when an attack is really lost between the two pages. | 3 | 6 | 2 | multiplayer, qa | - |
| #5055 Tests must not break when a date passes | Merges are not blocked when a date passes, because tests that depend on today are found ahead of time. | 3 | 1 | 3 | tooling | - |
| #4003 Design canvas: one source of truth, apply open creator notes | There is one place for approved designs. | 4 | 1 | 2 | tooling, design | - |

## Aiur

| Ticket | A person can then | Priority | Wave | Size | Roles | Waits for |
| --- | --- | --- | --- | --- | --- | --- |
| #5086 Coordination: messages between agents | Agents reach each other when the usual channel is down. | 4 | 1 | 1 | tooling | - |
