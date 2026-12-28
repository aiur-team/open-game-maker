---
name: gm-controls
description: Use when choosing the on-screen controls of a new game, screen by screen - D-pad or floating stick, one stick or two, which buttons and where, and which control set each menu, dialog or walking screen shows. Also when a creator says a stick or D-pad feels wrong.
---

# Choose a new game's controls

Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check controls`, `gm docs pattern`, `gm run`.

**Never change an existing game's controls unless the creator asks.** This skill picks the defaults of a new game, or of
a new screen. `gm-input` has the action list, the manifest fields and the rules every set follows.

## The one question per screen

Ask what the thumb does on this screen, not what kind of game it is.

- **Quick taps that move a cursor or step a list → the D-pad** (`layout: "dpad"`). It stays in one place, so each step is
  one tap. A floating stick is bad here: every step needs a press and a drag.
- **A direction held for seconds → the floating stick** (`layout: "stick"`). It appears under the thumb, so the thumb
  need not find it. A D-pad is worse here: the thumb has to land on one spot without looking.

Most games have both kinds of screen, so declare a set for each and switch.

| Screen | Set |
|---|---|
| Title that only waits for a tap | `none` |
| Title with choices, sign-up, character creation, settings | D-pad |
| Menu, bag, shop, list, map with a cursor, dialog with choices | D-pad |
| Dialog that only goes on | the set that was showing, so nothing jumps |
| Walking, driving, flying, swimming, free movement | floating stick |
| Grid movement: one tap is one tile (puzzles, tactics, roguelikes) | D-pad |
| Grid movement that is mostly held (long walks on tiles) | floating stick |
| Move and aim apart (twin-stick, first person) | two sticks (`two-stick`), the second floating |
| Runner or one-button game | `tap`, buttons only |
| Placing or nudging an object | D-pad |

The D-pad has eight directions. A grid game that must not take a diagonal reads the first axis pressed.

## Buttons

- Two to four, in the diamond on the right (`buttonLayout: "diamond"`): the main action at the bottom, back or cancel on
  the right, the rest left and top. More than four means that some belong in a menu.
- Same action, same slot, in every set. Only the left side changes between screens, so the right thumb never searches.
- Icons, never letters. Give each a spoken `label`.
- A button that does nothing on a screen leaves that screen's set, or greys out if it comes back in a moment.

## The picture

- Thumbs reach the lower corners. Upright, keep the game's own touch targets above the controls; sideways, keep them out
  of both lower corners. A touch beside a button belongs to the controls and never reaches the game.
- Nothing the player must read or watch goes under the controls: score, text and the hero stay clear of both corners.
- Touch on the picture is an equal way where it is natural: tap a list row, a tile, a card, a spot to walk to
  (`touchEvents: true`). Never the only way, since a controller cannot do it.
- OGM asks for text (`host.textEntry`). Never build a letter grid.

## Keyboard and controller

They read actions, so both sets use the same ones: arrows and WASD drive the stick action, and a controller's D-pad and
left stick both do. Bind every button to a key and check that a menu is complete with arrows, Enter and back alone.

## Mouse

On a computer, a mouse press in the play area brings up the on-screen controls, and the first key or controller input
hides them again. A game that plays with the mouse itself (click to strike, hold to walk, right button to shield) says
`"inputs": { "mouse": "game", ... }`, and then a mouse press never shows them. Touch players keep their sticks and
buttons. A `kind: "pointer"` set also keeps the controls away from the mouse, but it replaces the sticks for touch
players too.

## Declare and switch

`gameplay` shows until the game picks another set, so give it to the screen that is played most.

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

1. `gm check controls`.
2. Upright and sideways: open every screen in the table's order and look at its set. Step a list one row per tap, hold to
   repeat, walk a full circle, press a button while walking.
3. Hold a direction while a menu opens and closes: nothing keeps moving.
4. `gm qa inputs <built game dir>`: starts and plays it with touch, mouse, keyboard and controller, as every release has to
   ([the input check](https://github.com/aiur-team/open-game-maker/blob/main/docs/reference/input-check.md)).
5. `gm-qa-mobile` on a real Android phone, before the first Play link.
