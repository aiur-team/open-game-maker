# The editor kit: where the 14 editor parts landed

Checked on January 1, 2027, about 20:30 UTC, against the code. "Live" means: the code is in the app version players have now (`df5e5daf4522`). Main was 175 commits ahead of it.

## In one minute

The owner approved 14 editor parts and asked for them as general pieces that each game switches on for itself. Twelve of the 14 are built that way and merged; six of those twelve are already in the live app. The two that are missing are both about the chat: buttons under an answer, and marks on what the chat suggests. But no released game has switched on any of the 14, so a player or maker sees nothing new today. The next step is not more parts: it is connecting one real game, Goblin Cellar, and releasing it.

## Where it stands

The owner approved these from [one picture per part](https://github.com/aiur-team/open-game-maker/issues/4449#issuecomment-8273953976). There is no record of him trying a working one. They were first drawn with Goblin Cellar as the example. None of the 14 is a handle for changing a room's size; the closest are starting from a room shape and painting cells.

**How to read the table.** "Two kinds" is the kit's own test: two different kinds of game use the part with no change to it. So far that means two pretend games in automated tests, never two real ones.

| Part, in plain words | General part | In the live app? | Who uses it today | What a game declares | Two kinds |
| --- | --- | --- | --- | --- | --- |
| 1. Bend a line: one number per floor | Merged, [#5118](https://github.com/aiur-team/open-game-maker/pull/5118) | Yes | No game | "Enemies per floor: a curve of 9 numbers, 1 to 14, rising" | Tests: enemies per floor; fall time per level |
| 2. A limit that pulls another number along | Merged, [#5118](https://github.com/aiur-team/open-game-maker/pull/5118) | Yes | No game | "Cart speed stays below top speed" | Tests: same pair as part 1 |
| 3. A list, one value of many enemies at a time | Merged, [#5125](https://github.com/aiur-team/open-game-maker/pull/5125) | Yes | No game | "Chest contents: rows, with a chance column" | Tests: a chest; computer rivals |
| 4. One slider that moves several numbers | Merged, [#5128](https://github.com/aiur-team/open-game-maker/pull/5128) | Yes | No game | "Mercy: hearts go up while damage goes down" | Tests: a kinder adventure; a faster race |
| 5. Change every line people say | Merged, [#5120](https://github.com/aiur-team/open-game-maker/pull/5120) | No | No game | "These are my texts, at most 60 letters"; a speaker is optional | Tests: talking people; puzzle hints |
| 6. Tap a character, see only their lines | Merged, [#5168](https://github.com/aiur-team/open-game-maker/pull/5168) | No | No game | "This figure owns these lines", and how to show one | Tests: a person; a sign |
| 7. Mark places nobody can reach | Merged, [#5119](https://github.com/aiur-team/open-game-maker/pull/5119) | Yes | The 3D starter, on main only | One answer: "this drawing is wrong here, because…" | Tests: a room; a piece of race track |
| 8. Start from a room shape | Merged, [#5122](https://github.com/aiur-team/open-game-maker/pull/5122) | Yes | The 3D starter, on main only | Small text drawings: "Hall", "Street corner" | Tests: a temple; a road bend |
| 9. Roll a floor from your own rooms | Merged, [#5124](https://github.com/aiur-team/open-game-maker/pull/5124) (GitHub shows "closed", but the code is on main) | No | No game | One answer: "a new run would pick these" | Tests: a floor plan; an order of levels |
| 10. See the path of the last try | Merged, [#5126](https://github.com/aiur-team/open-game-maker/pull/5126) | No | No game | One answer: the points walked | Tests: a walk; a lap |
| 11. Dressing slider, bare to full | Merged, [#5130](https://github.com/aiur-team/open-game-maker/pull/5130) | No | No game | "Scatter these pieces on floor" | Tests: a furnished room; a roadside |
| 12. Buttons under a chat answer | **Not built**, [#4461](https://github.com/aiur-team/open-game-maker/issues/4461) | No | No game | Nothing new; it would use ids the game already has | Not tested |
| 13. Marks on what the chat suggests | **Not built**, [#4461](https://github.com/aiur-team/open-game-maker/issues/4461) | No | No game | Nothing new | Not tested |
| 14. Point at two things: "make 1 like 2" | Merged, [#5162](https://github.com/aiur-team/open-game-maker/pull/5162), also [while talking](https://github.com/aiur-team/open-game-maker/issues/4473) | No | No released app has it. Goblin Cellar already answers "what is under this finger", so it may work there after an app update; not proven | What is under a finger, and where a thing is on screen | Tests: an arena; a board |

Four engine parts were built under these: [where things are on screen](https://github.com/aiur-team/open-game-maker/pull/5117), [movement against walls](https://github.com/aiur-team/open-game-maker/pull/5121), [cells, walls and openings](https://github.com/aiur-team/open-game-maker/pull/5127), and [a 3D starter with rooms you can draw](https://github.com/aiur-team/open-game-maker/pull/5129). The first three are live. The 3D starter with rooms is on main.

### What a new game gets for free

- **A new 3D game on current main:** a map for drawing floor, walls, openings and a start; two shapes; marks on closed-off places; walls that stop the player; an arena; and sliders. Cards work as plain blocks, so no art is needed. [#5180](https://github.com/aiur-team/open-game-maker/pull/5180) adds changing the room while standing in it. It was still open at this check.
- **A new 2D game:** level pieces, an arena, feel and sound, and the shared falling code. Its starter switches on none of the 14 parts.
- **The catch:** the New Game button doesn't choose between them. One setting per installation picks the starter, and [its default is 2D](https://github.com/aiur-team/open-game-maker/blob/main/services/api/src/app/new-game-env.ts). The public service's own value is unknown. So a game made with the button most likely gets none of the map parts.

### What an existing game must do

1. Move to a shared-code version that has the part.
2. Declare it. Curve, list, dial and limit are data, but the game must read the value. Map parts need one answer each from the game's code.
3. Test it, look at it on a phone and a computer, and publish again.

A game that declares nothing keeps working as before. Goblin Cellar's work for parts 7 to 10, for goblins in drawn rooms and for furnishing the current room is written. It is not uploaded, not merged and not seen on screen. Blobs and The House of Loki have no work started on these parts.

### What is still Goblin Cellar only

- The dungeon generator, on purpose ([plan](https://github.com/aiur-team/open-game-maker/blob/main/docs/architecture/editor-kit.md)).
- Its rules: boss floors, where goblins may stand, what counts as a valid room.
- Some words in the shared contract, such as "enemy" for any arena card ([#4439](https://github.com/aiur-team/open-game-maker/issues/4439)).

## What is missing

1. **No real game uses the parts.** Effect: the owner opens Goblin Cellar and finds nothing he approved. Size: medium. The games' tickets are listed in [#4475](https://github.com/aiur-team/open-game-maker/issues/4475).
2. **Six merged parts are not live.** Effect: a game could not use them even if it declared them. Size: small, one app update. No ticket of its own found.
3. **New Game starts in 2D, while the map parts are in the 3D starter.** Effect: "a new game gets rooms for free" is not true from the button. Size: medium. No ticket found.
4. **The chat can't show a setting or mark a suggestion.** Effect: "where do I change that?" still gets only words. Size: medium. [#4461](https://github.com/aiur-team/open-game-maker/issues/4461).
5. **No proof with real games or real devices.** The pull requests say so themselves. Effect: touch and speed may still surprise us. Size: small for each game.
6. **Standing in a room and furnishing it** is merged as a shared part, but no game on main answers it yet. Size: small for the starter. [#5148](https://github.com/aiur-team/open-game-maker/issues/5148).

## Recommendation

**Is it too abstract?** The cut is good; the order was risky. Parts are small, optional and free of any game's words. But about 8,000 lines, tests and documents included, came before the first real user. Pretend games only prove that the code accepts two descriptions, not that two makers find it useful.

**Is it too specific?** By group:

- **Values (1 to 4) and words (5, 6): right level.** Almost any game can use them. Connect these in a second game first.
- **Reach check and shapes (7, 8): right level** for games drawn in cells. The 3D starter is a real second user.
- **Roll, path and dressing (9 to 11): general in code, nearly Goblin Cellar only in practice.** Keep them, but add nothing until a second game asks.
- **Pointing (14): right level.** It needs only what a game already answers for selecting.

**What to cut:**

- Delete nothing now; an undeclared part costs a game nothing.
- Start no new shared part except the chat buttons (12, 13). Let the [shared test run](https://github.com/aiur-team/open-game-maker/issues/5115) wait, although four users could share it.
- Change the "done" rule: a part is done when one released game uses it and a second real game or starter does too. Remove a part that has no real user after the next round of game releases.

**Order:** update the app; release Goblin Cellar with parts 7 to 10, then its curve, list and dial; give Blobs a dial and a curve; build the chat buttons.

## Questions for the owner

1. **Should shared parts pause until a real game uses them?** It matters because 12 parts are waiting for a first user. Recommendation: yes, except the two missing chat parts. Alternative: keep building, and the unused pile grows. It unblocks Goblin Cellar's release work. Without an answer: nothing pauses.
2. **Should New Game choose 2D or 3D from the idea?** Today one setting decides for everyone. Recommendation: yes, the agent picks and says which. Alternative: stay with 2D, and rooms stay out of reach from the button. It unblocks "rooms for free". Without an answer: new games stay 2D by default.
3. **May 2D games wait for a map seen straight from above?** The coordinator decided this, not you: wait for the first 2D game with rooms. Recommendation: keep waiting, but settle question 2 first. Alternative: build it now, without a user. It unblocks the 2D starter's plan. Without an answer: it waits.
4. **When you change the room you stand in, what should be saved?** The coordinator chose: it becomes a fixed room that later runs can draw. Recommendation: keep that, and say so on screen. Alternative: change only this run, and the work is lost afterwards. It unblocks the final check of furnishing. Without an answer: the coordinator's choice ships.
5. **Which game should be second?** Recommendation: Blobs, with one dial for gentle to chaos and one curve per level. It is unlike a dungeon. Alternative: The House of Loki, but imported games are harder to connect. It unblocks the first real proof of "two kinds". Without an answer: Blobs is the sensible default.

## If asked deeper

- [The plan](https://github.com/aiur-team/open-game-maker/blob/main/docs/architecture/editor-kit.md): three layers, a day-one example, and what is not built. Its "being built" table is already out of date.
- [The editor contract](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/editor-contract.md): everything a game can declare.
- [Examples to copy](https://github.com/aiur-team/open-game-maker/blob/main/skills/gm-tunables/references/editor-categories.md): what an agent reads when it adds a part.
- [The 3D starter's declaration](https://github.com/aiur-team/open-game-maker/blob/main/templates/game-3d/src/manifest.ts): rooms and shapes in real code.
- [Overview ticket #4475](https://github.com/aiur-team/open-game-maker/issues/4475): order and children.
- [#5149](https://github.com/aiur-team/open-game-maker/issues/5149): furnishing the room you stand in. It is closed, although its check in a real game is still open.
