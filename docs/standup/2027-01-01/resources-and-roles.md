# Resources and roles: do agents find what the owner sends, and do they start with the right skills?

Measured January 1, 2027, on core main (`21eca7eaca`) and the live app (`df5e5daf4522`).

## In one minute

The resource list is real and large: 481 entries with licence and status. But it is a long page that an agent must remember to open, and the skill search does not read it. I traced ten requests in a game maker's words: five found the right help at once, three needed an extra search, and two missed, one of them "add rain to my pixel game". Roles work well for new core tickets: since December 29 every one gets a label by itself, 102 of 102. Older tickets were never caught up, the games repository has no automatic labels, and one of our launchers still uses an old role table that gives 54 of 140 labelled core tickets no skills at all.

## Where it stands

### The resource list

| Piece | State | Proof |
|---|---|---|
| One list with licence, status and a "by skill" section | Live. 481 entries: 71 in use, 96 available, the rest reference, postponed, rejected or in trials | [external-resources.md](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-core/references/external-resources.md) |
| One search for roles, skills, design concepts and 500 mechanics | Live. It does not return the list's entries | [#4729](https://github.com/aiur-team/open-game-maker/issues/4729) |
| Tool cards with intent tags ("snow", "rain") and a picture | Built, but only 10 tools have a card. "snow" finds xprite-phase. "rain" gave no answer in 45 seconds on our busy machine | [#1617](https://github.com/aiur-team/open-game-maker/issues/1617) |
| Wet Pixels | Approved today, not merged | [PR #5193](https://github.com/aiur-team/open-game-maker/pull/5193), shared effect [#5191](https://github.com/aiur-team/open-game-maker/issues/5191) |

The owner asked for exactly this on November 29, with snow as his example. We closed the ticket on December 16 after one trial, without the planned proof on normal agent work. That was too early.

Of the 167 entries that are in use or available, 66 are named nowhere else: not in a skill, not in the "by skill" section, and their own line names no skill. (Matched by name; a few may be wrong.)

### What the owner sent, and where it is now

I read his typed messages for links (no shops, packs or games). "Seen": would an agent with the matching ticket meet it?

| Resource | Sent | He asked | Lives now | Seen? |
|---|---|---|---|---|
| pixelfx, Sprite Forge, video-to-game | Oct 30, 31 | make them usable by agents | own skills or the effects skill | yes |
| Pixabay playlists | Nov 2 | use for music | audio skill | yes |
| AnyKit, AnyMachine | Nov 5, 18 | anything of value? | 3D skill | yes |
| Impeccable, Sprite Stacking | Nov 17, 21 | add the skill | own skills | yes |
| Wave Function Collapse | Nov 29 | keep for generated levels | level skill | yes |
| pixelcore | Dec 5 | anything valuable? | pixel art skill | yes |
| GameDev Craft, Game Dev Cheat Sheet, 500 mechanics | Dec 18, 29 | use in skills and roles | several skills, search | yes |
| xprite-phase, glsl-studies, LutLight2D | Nov 29 to Dec 1 | add to the list | list, tool cards, one sub-page of the effects skill | only if that page is opened |
| Building configurator, Pixel Plays, SkyboxMaker, SpriteCook guide, aura-clash-ui | Nov 26, 29 | useful? cool tools | list | by luck |
| game-autoresearch, capsule-club-ui, materia-ui | Dec 3, 7, 8 | take what is worth it | list | by luck |
| GameFeelings, Aseprite tool, 00GameDevs effects | Dec 16, 22 | try or compare; tag for pixel art | list, [trial](https://github.com/aiur-team/open-game-maker/issues/3183) | by luck |
| Three posts with tool lists | Dec 14, 15, 31 | scrape for tools | list, [#3134](https://github.com/aiur-team/open-game-maker/issues/3134), [PR #5104](https://github.com/aiur-team/open-game-maker/pull/5104) | by luck |
| koukaniFX | Dec 23 | add to effects | open ticket only, [#4042](https://github.com/aiur-team/open-game-maker/issues/4042), no role | no |
| Post on menu effects | Dec 23 | compare five libraries | open ticket only, [#4043](https://github.com/aiur-team/open-game-maker/issues/4043) | no |
| Wet Pixels | Jan 1 | "add this to the pixel art skill" | open pull request | not yet |
| sand3d | Nov 6 | is it useful? | closed study [#546](https://github.com/aiur-team/open-game-maker/issues/546), not in the list | no, lost |
| Inspora | Nov 11 | anything of value? | answered in chat, written nowhere | no, lost |

Of these 35, 13 are in skills or the search, 17 are only in the list or one page deep, three wait in tickets or a pull request, two are lost.

### Ten requests, traced

I ran the live router and the live search, then checked what the named role loads.

| Request | Router says | Result |
|---|---|---|
| Add rain to my pixel game | nothing | **Miss.** Search shows sprite and audio skills, no weather tool |
| Make the water reflect the trees | nothing | **Miss** |
| Make the sword hit feel heavy | combat | Hit: combat and game-feel skills load |
| Crowd music that changes in a boss fight | audio, combat | Hit: layered music page |
| Draw the level, fill in the rest | setting | Hit: wave collapse method |
| Add explosions with sparks | effects | Hit: pixelfx and Effekseer |
| Give the shopkeeper a voice | audio | Hit: voice skill |
| Give my hero a walking animation | nothing | Half: search finds the sprite skill |
| Make the title letters bounce in | nothing | Half: search finds title cards, no motion library |
| Make a trailer for my game | area only | Half: search finds the trailer skill first |

**Wet Pixels will not fix rain by itself.** Its text goes into the pixel art skill. Only the sprite role loads that skill; the effects and setting roles do not. The shared water ticket carries the effects role, and its real start text has no pixel art skill. "Rain", "water" and "reflection" are also missing from the router's words for effects. And the tool is made for Godot: for rain in our browser games, pixelfx or xprite-phase is the better first answer.

### How roles work

1. **By hand or by agents:** a workflow reads the title and adds an area and sometimes a role ([#4682](https://github.com/aiur-team/open-game-maker/issues/4682), [workflow](https://github.com/aiur-team/open-game-maker/blob/main/.github/workflows/ticket-roles.yml)).
2. **From the app:** the app's ticket service keeps the roles its planner named, otherwise it routes the title and goals with the same table.
3. **At the start:** the role's skills are pasted into the agent's first message. The [role table](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-core/references/roles.md) has 19 roles in 7 areas.
4. **At the end:** the pull request must say which roles were used, added and dropped.

**What broke today:** the local launcher has its own hand-kept copy of the role table. The copy named skills that had been merged into others, so every new game stopped at the start. The launcher now follows the list of old names, and a first build started. But the copy still lacks five roles (app, controls, service, tooling, import) and all seven areas.

### Numbers

| Measure | Core | Games repository |
|---|---|---|
| Open tickets with a role | 118 of 313 (38 %) | 47 of 116 (41 %) |
| Last 200 closed, with a role | 97 (49 %) | 109 (55 %) |
| New since December 29 afternoon, role or area | 102 of 102 open | 6 of 19 open |
| Older open, role or area | 38 of 211 | 41 of 97 |
| Newest 200 pull requests with a "Roles" line | 200 | 0 |

"Closed" means the 200 most recently updated. Fifteen open core tickets say only "area: unsure" or carry it beside a role.

**Was the role right?** I judged 15 random new core tickets, nine with their opening text, six by title. Right: 5. Partly right: 6. Wrong or unsure: 4. It matches words, not meaning: "continue an unfinished new game on another device" got game design, but it is app work ([#5135](https://github.com/aiur-team/open-game-maker/issues/5135)).

**The Roles line is mostly a form.** All 200 have it, but only 2 added a role and 4 dropped one.

**Do agents really load the skills?** Yes, when the label maps. All 70 cloud start texts I found contain skills, 30 of them only the general one. Locally, 83 of 194 fresh starts since December 12 had no skills; all of them before the December 29 change. Of the newest 80 local sessions, 19 touched the resource list.

Eight open tickets carry two roles that no longer exist (ops, engine). Their start text is refused, for example [#4794](https://github.com/aiur-team/open-game-maker/issues/4794).

## What is missing

1. **Resources are not searchable by intent.** An agent may build rain from scratch although a library is listed. Medium. No open ticket; [#1617](https://github.com/aiur-team/open-game-maker/issues/1617) is closed.
2. **Two role tables.** A new game can fail or start without skills. Small. No ticket.
3. **Old tickets have no role.** 173 of 313 open core tickets have neither role nor area. Small: the labelling script has a sweep mode. No ticket.
4. **The games repository has no automatic labels and no Roles check.** Game work is where skills matter most. Small. No ticket.
5. **Word matching is weak.** Four of ten plain requests match nothing. Small to start. [#1627](https://github.com/aiur-team/open-game-maker/issues/1627) covers better routing.
6. **Two lost resources, two parked tickets.** Small, [#4042](https://github.com/aiur-team/open-game-maker/issues/4042).

## Recommendation

**One resource file, one search, one check.**

- Turn the list into one data file beside the mechanics file. Each entry: what it is for in maker's words ("rain", "puddles", "heavy hit"), art style, engine, licence, status, tested where, roles, and its limits. The page is generated from it.
- `gm skills search` returns resources too, filtered by the game's style and engine.
- The ticket's start text adds the three best matches from title and body, by itself.
- A check fails when a usable entry has no role or no intent words. The ten requests above become a test.
- Tag the 167 usable entries first. Rejected ones stay listed.

**Alternative: put everything into the asset catalogue as tool cards.** The format exists, with pictures. But it holds 10 tools, needs the large asset library, and was slow today. Better: generate the cards from the one file.

**For roles:** generate the launcher's table from the one source at every update, and never edit it by hand. Sweep the old tickets. Give the games repository the same workflow.

Order: role table first (it can stop new games again), then the sweep, then the resource file. Load the pixel art skill, or its water and weather page, for effects work in pixel games, together with PR #5193.

## Questions for the owner

1. **Should agents use a fitting listed library at once, or show you first?** Recommendation: use it at once when its licence fits and it was tested in one of our games; otherwise show one before-and-after. Alternative: always ask; safer, but slower. Unblocks: the automatic suggestions. Without an answer: the recommendation.
2. **When you send a link, what should happen by default?** Recommendation: licence check and tagged entry the same day, a trial only when you say so. Alternative: a trial for every link, which costs more. Unblocks: a fixed intake, so nothing is lost. Without an answer: entry only.
3. **The five-library comparison for the app's menus ([#4043](https://github.com/aiur-team/open-game-maker/issues/4043)): still wanted now?** It is 25 small builds, and the app's pages are not finished. Recommendation: after those pages. Alternative: now, with a risk of redoing pages. Unblocks: [#4042](https://github.com/aiur-team/open-game-maker/issues/4042) too. Without an answer: it waits.

## If asked deeper

- [Router words](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-core/references/capabilities.json): where "rain" is missing.
- [Design concepts](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-core/references/concepts.json) and [mechanics](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-core/references/mechanics.json): the format to copy for resources.
