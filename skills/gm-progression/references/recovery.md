# Never stuck: scripted moments, failure and restart

Load for anything that takes control for a moment (cutscene, door, dialogue, reward, boss entry), and when a player gets
stuck, keeps a frozen screen or gets a reward twice.

## Every moment has every exit

Write down for each scripted moment how it starts, what it waits for, and how it ends:

| It ends because | It must |
|---|---|
| it is finished | give everything back |
| the player skips it | reach the same end state as finishing it |
| what it waits for never comes | go on by itself after a set time |
| the player dies, leaves, or a seat drops out | stop, and give everything back |

"Everything" is input, camera, control set, music and ducking, HUD, time scale and invulnerability. Give it back in one
function that every exit calls, and that does no harm when it is called twice.

- Each wait has a signal, a way to cancel it and a longest time. An animation that ends is not a signal: it doesn't
  come when the clip is replaced or the actor is gone. Count ticks.
- A reward, key or story step carries an id. Note the id in the saved state, then give the reward; if the id is there
  already, give nothing. A skip, a second signal and a reload each pay once.
- Never save in the middle: `canSaveNow()` is `false` ([saves](saves-and-unlocks.md)).

## Failure to the next decision

Time it from the moment the player has lost until they can decide something again, not until the screen changes. The limit
is in [pacing](pacing.md). Skip on any press what the player has already seen once.

List the state that starts again *together*: position, health, enemies, doors, triggers, timers, music, camera. What stays
(currency, seen dialogue, unlocks) is a second list. A door that stays shut while its enemies are gone is a missing line.

A checkpoint is only good if the player can go on from it: enough health and ammunition, no enemy on the spot, and the
way back open.

## Test

For each scripted moment, in the game's tests on the fixed clock: finish it, skip it on the first tick, never send its
signal, send it twice, die in the middle, and reload right after it. After each the player can move, the camera follows, the
music is right and the reward came once.

Source: ideas from `recovery` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
[licence](../../gm-core/references/licenses/gamedev-craft.txt)), rewritten.
