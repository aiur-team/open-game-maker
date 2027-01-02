# Choose a new game's controls

Load when choosing the on-screen controls of a new game: D-pad or floating stick, one stick or two, which button goes where.
Also when a creator says that a stick or D-pad feels wrong.

**Never change an existing game's controls unless the creator asks.** This skill picks the defaults of a new game; a
new screen in a game that has controls uses the layouts it has. The action list, the manifest fields and the rules every
set follows are in [SKILL.md](../SKILL.md).

## One layout for the whole game

A player learns the controller once. Each new layout costs them a search, so look at the whole game before any screen.

1. **Choose the home layout** (`gameplay`) from what the player does most in play: the left side from the table below,
   then the buttons. Look at every other screen's needs before you settle it.
2. **For every other screen ask: can the home layout do this well enough?** If yes, use it unchanged. A button with
   nothing to do disappears or greys out; nothing moves.
3. **Only where it is really bad**, declare one second layout, `menu`, and use it for every menu: title choices, bag,
   shop, map with a cursor, settings, results, and pages that only need confirm or back. Write in one line in your notes
   and pull request why the home layout was not good enough.
4. **Two is the limit.** A third needs a reason the creator would accept. `none` (a title that waits for a tap, a
   cutscene) and the same buttons rearranged for a screen size (`gameplay-small`, `-low`, `-wide`, `-tall`, `-portrait`, `-landscape`)
   do not count.

Confirm, back and the main action keep their slots in both. (Over a second stick the host draws the diamond higher, so
in a `two-stick` game the menu's sits lower; one more reason to reuse the home layout.) The picture may offer more than the controller: a list row,
"next colour" or "more players" is the game's own button, tapped directly (`touchEvents: true`) and reached with the
D-pad or stick, never one more host button.

| What the thumb does | Best left side |
|---|---|
| Holds a direction for seconds: walk, drive, fly, swim, long walks on tiles | floating stick (`stick`): it appears under the thumb, which need not find it |
| Taps that step one tile, row or cursor: puzzles, tactics, menus, placing an object | D-pad (`dpad`): it stays put, so each step is one tap |
| Moves and aims apart (twin-stick, first person) | `two-stick`, the second floating |
| Never steers (runner, one-button game) | `tap`, buttons only |

This is an input to the one choice, not a reason for a set per screen. A stick steps through a short menu well enough; a
long list or a grid of items is where it is bad. A game walked on tiles can use the D-pad everywhere. A dialog keeps the
set that was showing. The D-pad has eight directions: a grid game that must not take a diagonal reads the first axis
pressed.

### Example

A top-down adventure: walk, strike, dodge, use; a title menu, a bag, a map, a results page.

- Before, a set per screen: play = stick and five buttons in a block; title = two arrows in mid-screen and confirm;
  bag = D-pad with confirm in the corner; map = D-pad with back in the corner; results = one button. Five layouts, and
  back is never where it was.
- After: play = stick and the diamond (strike bottom, dodge right, use left, bag top). Title, bag, map and results share
  `menu` = D-pad, confirm bottom, back right, because the bag is a grid of 40 items and a stick overshoots. Two layouts;
  the title's colour arrows are the game's own, tapped directly.

### Menus played with the mouse

Where every part of a menu can be clicked, a computer needs no on-screen controls, and a click must not bring them up.
Show `none` there, or a set that draws nothing and keeps the controller's buttons:
`{ "layout": "tap", "buttons": [], "padButtons": ["confirm", "map", "back"] }`. It is no further layout, and
`gm check controls` leaves it out.

- `padButtons` fill the controller's buttons in the order bottom, left, right, top, so back stands third to stay on the
  right. An imported game can bind them by name instead (`input.gamepad`).
- The set maps no stick. If a controller moves through the menu with the stick action, keep the `menu` set.
- A set holds for every device, so the game picks this one only while the player uses a mouse. Touch players get the home
  or `menu` layout as before.

## Buttons: the standard diamond

The right side is the diamond (`buttonLayout: "diamond"`): one button each at the bottom, right, left and top. Always
write it: a declared set without it gets the older block of buttons.

- Main action and confirm at the bottom, back or cancel on the right, the rest left and top. Name each `slot`.
- Fit the game into those four first. More actions than four: drop one, merge by context (one "use" button that talks,
  opens or picks up, as the moment asks), or move it to a menu. Only then add **one** extra button at `bottom-center`,
  `mid-left` or `mid-right` (its `position`).
- A button without a `slot` or `position` takes the next free slot in declared order. One button may be `primary: true`
  (drawn bigger). `slot` and `primary` outside a diamond, a shared slot, two primaries or a fifth diamond button fail
  `gm check controls`. A game with no control set gets this diamond by itself, filled top, left, right, bottom
  (preference `default-button-diamond`).
- Any other arrangement needs a written reason in the pull request.
- Icons, never letters. Give each a spoken `label`.

## The picture

- Thumbs reach the lower corners. Upright, keep the game's own touch targets above the controls; sideways, keep them out
  of both lower corners. A touch beside a button belongs to the controls and never reaches the game.
- Nothing the player must read or watch goes under the controls: score, text and the hero stay clear of both corners.
- Touch on the picture is an equal way where it is natural: tap a list row, a tile, a card, a spot to walk to
  (`touchEvents: true`). Never the only way, since a controller cannot do it.
- OGM asks for text (`host.textEntry`). Never build a letter grid.

## Keyboard and controller

They read actions, so both layouts use the same ones: arrows and WASD drive the stick action, and a controller's D-pad and
left stick both do. Bind every button to a key and check that a menu is complete with arrows, Enter and back alone.

## Mouse

On a computer, a mouse press in the play area brings up the on-screen controls, and the first key or controller input
hides them again. A game that plays with the mouse itself (click to strike, hold to walk, right button to shield) says
`"inputs": { "mouse": "game", ... }`, and then a mouse press never shows them. Touch players keep their sticks and
buttons. A `kind: "pointer"` set also keeps the controls away from the mouse, but it replaces the sticks for touch
players too.

## Declare and switch

`gameplay` shows until the game picks another set.

When a screen needs other controls on a phone held sideways, give its set `"landscape": "gameplay-low"` and declare
`gameplay-low` as a whole set of its own. The host draws that one while the screen is wider than tall and swaps them as
the phone turns. The game never asks for it and needs no code. It may leave a control out, but every action needs a
control upright. A controller keeps the buttons of the first set.

```json
"controls": {
  "gameplay": {
    "layout": "stick", "stick": "move", "buttonLayout": "diamond",
    "buttons": [
      { "action": "confirm", "icon": "use", "label": "Use", "behavior": "tap", "slot": "bottom" },
      { "action": "back", "icon": "back", "label": "Back", "behavior": "tap", "slot": "right" }
    ]
  },
  "menu": {
    "layout": "dpad", "stick": "move", "buttonLayout": "diamond",
    "buttons": [
      { "action": "confirm", "icon": "confirm", "label": "Confirm", "behavior": "tap", "slot": "bottom" },
      { "action": "back", "icon": "back", "label": "Back", "behavior": "tap", "slot": "right" }
    ]
  }
}
```

- SDK game: `host.controls?.set({ layout: 'menu' })` as the screen opens, `'gameplay'` as play starts.
- Imported game: the same call from its adapter, on `context.host.controls`, read from the game's own state. A LÖVE game
  calls `if love.ogm then love.ogm.controls('menu') end` in Lua, as often as every update.

Whatever is held at the switch is let go, so a press never carries into the next screen.

## Check

1. `gm check controls --explain`: each set, and what differs from the home layout. It warns about more than two layouts, a
   confirm, back or main action that changes place, and buttons outside the diamond. Fix each, or write down why it stays.
2. Upright and sideways: open every screen, one after another, and watch that no button jumps. Step a list one row per tap, hold to
   repeat, walk a full circle, press a button while walking.
3. Hold a direction while a menu opens and closes: nothing keeps moving.
4. `gm qa inputs <built game dir>`: starts and plays it with touch, mouse, keyboard and controller, as every release has to
   ([the input check](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md)).
5. `gm-qa` ([android.md](../../gm-qa/references/android.md)) on a real Android phone, before the first Play link.
