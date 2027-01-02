# Lane B: editing a real game (Jan 2, 2027)

Seen = I ran it myself. Code = read in main (c15fb8d97 + 2). Doc = an earlier record says so.
Preview runs c15fb8d97. The public step of that update failed (Railway), so players have the older version.
The test account may not edit Blobs or Goblin Cellar: opening Blobs in Edit lands in Play (seen). So no released game's editor was walked tonight.

| Flow | Asked | Design, approval | Code | Live | Tried | Gap | Ticket | Next |
|---|---|---|---|---|---|---|---|---|
| Move buttons and sticks, draw a scheme | Dec 18, Jan 1 | Controller designer, approved Dec 21 | #3610 | On, in the play menu, per player and device | Seen, Blobs 390x844: dragged Soft drop, saved on the device. No task, no tokens | exists but not connected (to the editor and to the game's own layout) | reopen #3402 | core |
| Sizes kept apart | Jan 1 | same | `layoutFromDesign` | On | Seen: the same new place was stored for upright and sideways, and showed at 844x390. Expected: unchanged | exists but not connected (host and schema keep two, the designer writes one) | #3402 part 2 | core, first |
| Schemes per context | Jan 1 | none | host replaces `gameplay` only; Blobs has gameplay, gameplay-hold, menu, gamepad | - | Not tried | exists but not connected | #3402 part 3 | core |
| Move in-game navigation and panels | Jan 1 | none | none | - | Not tried | no drawing | #5216 | after #3402 |
| Left toolbar, Play/Edit, chat in Blobs | Jan 1 | approved | tools need a category with a canvas; Blobs has none, so only Hand works | On | Doc: pictures of Dec 27-30 show Play/Edit and chat | exists but not connected | #5151 comment | core rule |
| Issue note on the game, place kept | Jan 1 | pointing, approved Dec 31 | #5162 keeps position on the picture also in Blobs; no picture goes along | In c15fb8d97 | Not tried | exists but not connected | #4444 comment | core |
| Catalog from the editor, used ones marked | Jan 1 | browser approved; #5150 round 3 open | music "+" opens all Music, nothing selected; `usedIn` is in the data, the browser does not read it | On | Not tried | exists but not connected | #5215, #5151 comment | core |
| Review stack in the composer | Jan 1 | #5150 open with the creator | one tag per asset with thumb and note; no stack | Tags on | Not tried | no drawing (waiting for the creator's answer) | #5151 | wait |
| Drag an asset into the game | Jan 1 | #5150 open | cards drag; catalog does not | - | Not tried | no drawing (same) | #5151 | Goblin Cellar first; Blobs has nowhere to put a piece |
| Like an unused effect, name a fighter, send | Jan 1 | existing flow | id, thumb and note are in the message; the task is told to name attached assets | On | Not tried end to end | claimed but never tried | #5151 comment | one run with an account that may edit |
| Music pools per mode | Jan 1 | approved | og#2287: Menus (1), Battle (3, in turn), Pause (1), 7 effect pools. Versus and endless share Battle | In the newest Blobs build | Not tried by ear | claimed but never tried | #4428 (code merged), #5215 | listen once |
| Task hand-off visible in chat | Jan 1 | none for the movement | line "This needs building. Started: ..." opens the task's chat | On | Not tried | no drawing | #5217 | 3 short videos |
| Controller reaches Music on a phone | Dec 30 | - | open | - | Doc | exists but not connected | #4970 | small, core |
| Room: keep exactly / variation / inspiration | Jan 1 | none | only exact (turned). "How often" per room, 35 % by default | On | Seen, generator, 40 runs x 9 floors, 2 rooms: 6 drawn rooms a run on average, one room up to 8 times; at 100 %: 17 and 9 | no drawing (for the choice) | open-games#2399 | repeat rule now, choice after the creator's answer |
| Ask for a change in chat (Goblin Cellar) | Dec 27 | `editor-chat-did`, no yes | #4480 | On | Doc: live pictures of both games with Undo | none for values | - | other agent's release |

## Recount of the shared parts
14 approved, 12 built, all 12 in c15fb8d97 (code). Missing: answer buttons and suggestion marks (#4461).
Used by a released game: 0 (newest builds of all four games, manifests read). On Goblin Cellar's main since tonight (open-games #2398): 4, namely closed-off places, shapes, one draw, last path; plus furnishing the current room.

## Shortest list for Blobs (no tokens)
| # | Connection | Whose | Size |
|---|---|---|---|
| 1 | A moved button stays in its own screen shape | core | small |
| 2 | Designer opens in the editor; the layout is saved with the game; one scheme per declared context | core. Blobs: names for its contexts | a day or two |
| 3 | "+" opens at the current tracks, selected; untick removes | core | a day |
| 4 | Catalog button also in games without a canvas, used ones first | core | small, with #5151 |
| 5 | New Blobs build on current core | Blobs (pin is 5d3bffd877) | small |
Music itself is already declared by Blobs. Assets: fighters' effects are a table in Blobs' code; offering them as a choice per fighter and strength is Blobs' own declaration, about a day, no ticket yet. Moving Blobs' own panels needs a drawing and is not on the short list.

## The seven sets without a recorded yes (`approval: null` in each design.json)
| Set | Real screenshot | Note |
|---|---|---|
| Play panel | s-v2-1-while-playing.png | the speed row was approved Dec 31 with `editor-time`; no game fills the settings rows |
| Test switches | none | no released game declares one. The 2D starter does |
| Saved fights | s-e2-savelayout.png, s-e4-loadlayout.png | |
| Selecting several | s-d3-select.png | tool on, but only one thing picked; retake with two |
| Sound levels | none | volume and loop not built (#4447); playing mark is |
| What the chat did | `4480/live/goblin-cellar-ipad-1-said.png`, `blobs-ipad-1-said.png` | |
| Change and review | none real; sample app in `dc2/editor-change-up-phone/` | |
So a card today can hold four real pictures; the approval of Dec 31 names switches and play settings in words, so those two may only need confirming.
