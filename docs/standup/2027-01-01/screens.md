# Designs and the real app: catalog, New Game, editor, settings

Checked on January 1, 2027, about 21:00 UTC. "Live" means: in the app version players have now (`df5e5daf4522`). "Main" is the shared code, 175 commits ahead of live when counted. This is a reading of code, tickets and existing pictures. Nobody opened the app for this report.

## In one minute

The asset catalog and the New Game screens are live and look almost exactly like their designs. New Game still fails at the end: no test has yet gone from the plus button to a game you can play. The new settings are approved but not live: none of their 20 drawn pages is in the app yet, and only the first of three steps is in review. The editor has the most screens and the widest gap: its base screens are live, but many newer tools are unproven, and no released game uses the 14 parts approved on December 31. The next gains come from finishing these paths with a real game and one app update, not from more drawings.

## Where it stands

### How much is live

| Flow | Current drawings | Live, and equal in the check | Live, with a known difference | Not live, or not proven equal |
| --- | --- | --- | --- | --- |
| Catalog | 16 compared | 14 | 2 | Not counted: older boards outside the check |
| New Game | 23 | 19 | 1 | 3 small states, not compared |
| Editor, base screens | 36 | 32 | 4 | 0 |
| Editor, newer tools with a recorded yes | 101 | 27 | 0 | 74; some are built but not compared |
| Settings, new design | 20 | 0 | 0 | 20 |
| Settings and admin, old design | 40 compared | 37 | 3 | Being replaced |

**How this was counted.** The source is the app's [design check list](https://github.com/aiur-team/open-game-maker/blob/main/apps/web/design-parity/screens.json), read at the live version. It compares app and drawing automatically. A drawing counts once, even when several screen sizes are checked. A separate drawing for sideways or computer counts as its own. Replaced drawings are left out where a ticket says so.

**What the count does not say.** The check uses sample data, not a real game or the real library. "Equal" means equal within the check's limits. Not every drawing in the table has its own recorded yes. So there is no honest single percentage for "approved screens live".

### 1. Asset catalog

| Step | Designed | Approved | Live | Proven by | What a person meets today |
| --- | --- | --- | --- | --- | --- |
| Browse by category | Yes | Flow yes, with changes asked | Yes | Design check | Works. The stacked covers he asked for are [merged](https://github.com/aiur-team/open-game-maker/pull/5177), not live |
| Search | Yes | [Newest wish, January 1](https://github.com/aiur-team/open-game-maker/issues/5174#issuecomment-8284182684) | Partly | Tests | [Better and faster results](https://github.com/aiur-team/open-game-maker/pull/5139) are live. The magnifying glass that opens is merged, not live |
| Filter | Yes | [Yes, December 17](https://github.com/aiur-team/open-game-maker/issues/2844) | Yes | Design check | Works |
| Rate, select several, add a note | Yes | Changes asked, then built | Yes | Design check | Works. A sign-off after the changes was not found |
| Asset page: model, map, sound, animation | Yes | No separate yes found | Yes | Design check; builder looked with the [real library](https://github.com/aiur-team/open-game-maker/pull/5146) | Works. Some models show a yellow box; the [fix is merged](https://github.com/aiur-team/open-game-maker/pull/5187), not live |
| Allowed assets and scope of a game | Yes | Partly | Yes | Design check | Works |

Pictures improved a lot today. The newest count finds a picture for all but 7 of 41,033 models. Still without one: 14,613 maps, 1,283 fonts, 678 animations and 603 textures ([ticket](https://github.com/aiur-team/open-game-maker/issues/3455)).

### 2. New Game

The live flow has ten steps.

| Step | Approved | Live | Proven by | What a person meets today |
| --- | --- | --- | --- | --- |
| Genre | [Yes](https://github.com/its-everdred/open-game-maker/issues/3366#issuecomment-7919635205) | Yes | Check, with a known glass tint | Works |
| Vibe, World, Players | No separate yes found | Yes | Check and test walk | Works |
| Look | No separate yes found | Yes | Check and test walk | [Empty pack tiles](https://github.com/aiur-team/open-game-maker/issues/3653); [the fix](https://github.com/aiur-team/open-game-maker/pull/5192) is open. [The chosen pack isn't shown](https://github.com/aiur-team/open-game-maker/issues/5181) |
| Assets | Yes, December 22 | Yes | Check and test walk | [Starting picks look unticked, and the arrow is called Skip](https://github.com/aiur-team/open-game-maker/issues/5182) |
| Sound, Fonts | Yes, December 22 | Yes | Check and test walk | Works |
| Logo | [Yes](https://github.com/its-everdred/open-game-maker/issues/3049#issuecomment-7806440433) | Yes | Check and test walk | Works, but [the card's cover stays empty afterwards](https://github.com/aiur-team/open-game-maker/issues/5183) |
| Talk, then the finished card | Yes, December 31 | Yes | Check and test walk | Works |
| Wait for the first build | No drawing | Partly | Test walk | [The editor shows nothing, and two counts disagree](https://github.com/aiur-team/open-game-maker/issues/5184) |
| First playable game | Not a screen | Not proven | Nobody | This is where it stops |

Today's test walk reached the editor. The first plan then waited because our launcher refused it, a fault on our side. That is fixed and the plan finished. The task for the first playable version is still parked. Whether a normal maker's first build starts by itself is unknown. The owner has not made a game this way; [that proof is still open](https://github.com/aiur-team/open-game-maker/issues/3256).

### 3. Editor

| Flow | Approved | Live | What a person meets today |
| --- | --- | --- | --- |
| Arena, sound, tuning, folding the bar | Yes, December 12–15 | Yes | Works in games that declare it |
| Place a monster: drag, drop, edit, play | Yes | Yes | Works. The [ring and turn handle](https://github.com/aiur-team/open-game-maker/pull/5178) he asked for is open |
| Map scenes: new, floors, pool, try | Yes | Yes | Works. Four known differences |
| Find, one or all, strengths, light, test tools | Yes, December 31 | Yes | Built. Only some states are compared |
| Number curve, table, one slider, linked limits | Yes, December 31 | Yes | No released game uses them |
| Mark closed-off places, start from a shape | Yes, December 31 | Yes | No released game uses them |
| Change words, roll a floor, last path, dressing, pointing | Yes, December 31 | No, merged | Nothing yet |
| [Chat answers with buttons and marks](https://github.com/aiur-team/open-game-maker/issues/4461) | Yes, December 31 | No, not built | Nothing yet |
| A game's hearts below the editor's bar | Yes, January 1 | No | The hearts are hidden. [The change](https://github.com/aiur-team/open-game-maker/pull/5179) is open and its checks fail |
| [Catalog into the room](https://github.com/aiur-team/open-game-maker/issues/5150) | Partly | No | Round three is being drawn: a button in the left bar, the catalog on the right, and a video |

Seven more sets of editor drawings have no recorded yes: play panel, test switches, saved fights, selecting several, sound levels, what the chat did, and the change-and-review loop. Much of that was built before he was asked. That was our mistake in order, not his delay.

Not every game opens in the new editor yet. [Moving every game over](https://github.com/aiur-team/open-game-maker/issues/4468) and [new games starting there](https://github.com/aiur-team/open-game-maker/issues/4433) are both open.

### 4. Settings and admin

The owner approved one place with six tabs today: ["ship it and implement in the app"](https://github.com/its-everdred/open-game-maker/issues/5123#issuecomment-8283191150).

| Step | Content | State |
| --- | --- | --- |
| 1 | One page, six tabs, old links still work | [In review](https://github.com/aiur-team/open-game-maker/pull/5189); its checks are running again after earlier failures |
| 2 | Agents: how to choose a model, the order, and a model for each size of work | Not built |
| 3 | People with their limits, Tools, and one game's invites kept with that game | Not built |

Today a person still meets 17 pages in two places. Step 1 moves them together. Agents and Budget would first show their old content inside the new tabs.

Two findings. The costs page with limits and an emergency stop is live; [its ticket](https://github.com/aiur-team/open-game-maker/issues/3721) still says the server half is missing, but [that half was merged](https://github.com/aiur-team/open-game-maker/pull/4966). And the "Build quality" choice is saved, but the settings plan found that nothing reads it. It will be removed.

## What is missing

1. **A new game that becomes playable.** Effect: the main promise is unproven. Size: medium. [#3256](https://github.com/aiur-team/open-game-maker/issues/3256).
2. **Approved editor parts in a real game.** Effect: a maker sees nothing of what was approved. Size: large. [#4475](https://github.com/aiur-team/open-game-maker/issues/4475).
3. **The new settings.** Effect: settings stay scattered. Size: large, three steps. [#5123](https://github.com/aiur-team/open-game-maker/issues/5123).
4. **The next app update.** Effect: finished work stays invisible, such as words, pointing, search and stacked covers. Size: small. No ticket found.
5. **From the catalog into the room.** Effect: picked pieces don't land in the game. Size: medium, after the drawing. [#5151](https://github.com/aiur-team/open-game-maker/issues/5151).
6. **Rough edges in New Game.** Effect: a maker doubts whether a choice stuck. Size: small each. [#5181](https://github.com/aiur-team/open-game-maker/issues/5181) to [#5185](https://github.com/aiur-team/open-game-maker/issues/5185).
7. **The remaining editor states in the check.** Effect: screens can drift unseen. Size: medium. [#4862](https://github.com/aiur-team/open-game-maker/issues/4862).

## Recommendation

Finish one path at a time. First, get one test game from the plus button to playable. Second, ship settings step 1 and the merged work in one update. Third, connect Goblin Cellar to the approved editor parts and show that on a phone. Draw nothing new except the catalog round already under way.

## Questions for the owner

1. **When should you make your first game with New Game?** It matters because only your run closes this work. Recommendation: after one test game is playable. Alternative: try today, and probably stop at the waiting first build. It unblocks the final proof. Without an answer, we finish the test game first.
2. **May settings arrive in three steps?** Step 1 gives you the six tabs, with old content in some. Recommendation: yes. Alternative: wait for all three, so nothing looks half-finished, but you see it later. It unblocks the next update. Without an answer, we ship step by step.
3. **How do you want to judge the seven editor sets built without your yes?** Recommendation: one list with pictures from the real Goblin Cellar, a thumb for each. Alternative: keep them as they are, and change only what bothers you. It unblocks calling the editor finished. Without an answer, they stay, marked as not approved.
4. **When does a screen count as finished?** Today that means equal to its drawing with sample data. Recommendation: also one walk through the flow with a real game. Alternative: the check alone, which is faster but missed the empty tiles. It unblocks an honest progress number. Without an answer, we report both separately.
5. **What if the game's name changes after the logo is made?** The logo comes before the talk where the name is settled. Recommendation: offer a new logo with one tap. Alternative: ask for the name before the logo, which adds a question early. It unblocks [#5183](https://github.com/aiur-team/open-game-maker/issues/5183). Without an answer, we build the offer.

## If asked deeper

- [All designs into the app](https://github.com/aiur-team/open-game-maker/issues/4051): the parent ticket for matching designs.
- [New Game steps and their designs](https://github.com/aiur-team/open-game-maker/issues/4817): the result for each step.
- [Editor plan and order](https://github.com/aiur-team/open-game-maker/issues/4475): every editor ticket in order.
- [How the editor kit is cut](https://github.com/aiur-team/open-game-maker/blob/main/docs/architecture/editor-kit.md): what is shared and what a game declares.
- [The 14 approved parts](https://github.com/aiur-team/open-game-maker/issues/4449#issuecomment-8273953976): his recorded answer.
- [Older recorded verdicts](https://github.com/aiur-team/open-game-maker/blob/main/docs/design/ux-canvas/signoff.md): partly out of date; newer answers are in tickets.
- [How the design check works](https://github.com/aiur-team/open-game-maker/blob/main/apps/web/design-parity/README.md): its rules and limits.
