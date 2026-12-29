# The input check

Whoever opens a game has to be able to start and play it, with whatever they hold
([every-way-of-playing](../../preferences/every-way-of-playing.json)). The check plays a build in the app itself, not in
the game's own page:

| Case                                                                          | What has to happen                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `declared`                                                                    | The manifest says how the game starts, binds keys, and has an on-screen control for every action.                                                                                                                                                                                                                                                                                                   |
| `touch-tablet-*`, `touch-phone-*` (1180x820 and 390x844, WebKit and Chromium) | A tap on the game's own start button starts it. A declared control set is on the screen in full. One of its controls changes the game. Where the game asks for text, a tap opens the keyboard.                                                                                                                                                                                                      |
| `mouse`                                                                       | A click on the game's own start button starts it. The on-screen controls, which the app shows to a mouse after a press in the picture, are there in full, and one of them, held with the mouse, changes the game. A game that plays with the mouse itself (`"inputs": { "mouse": "game" }` or a pointer set) shows none to it: there the mouse, held in the game's picture, has to change the game. |
| `keyboard`                                                                    | Keys alone start it and change the game.                                                                                                                                                                                                                                                                                                                                                            |
| `controller` | A controller, read by the app and by the game's frame as Chrome shows it to both, starts it and changes the game. |
| `controller-top` | The same, with the controller shown to the app only, as a browser that hides it from frames does. A game must not lose the app's copy of a press. |

```bash
gm qa inputs <built game dir>                      # all of them, 5 to 15 minutes
gm qa inputs <built game dir> --only mouse,keyboard   # while fixing; never a pass
```

Only play counts: a press in the app's own text box or menu, on the title, or on a screen that is not play (a pause menu,
a bag, a result) proves nothing. When a round is over, the check starts the game again: from its title or, when the start
button is not on the screen, as for a player who never opened the game, since the app would bring the last round back. A
round may be as short as four seconds; while the last round was that short, one control has to answer four times in a
row, each time more than the most that eight waits of the same length changed.

A case takes at most five minutes, a second try included. After that it is inconclusive and says what it was doing. Time
in which nothing can be pressed, while a round ends and the next one starts, comes on top, up to five minutes more.

Whether a press changed the game is judged from photographs of the game's frame. The squares under the app's own controls
and notices do not count, as those move by themselves. The page is never changed to take a photograph.

Headless WebKit on the tablet case can still lose the page after a few minutes in a heavy game. That ends the case as
inconclusive ("the browser crashed"), never as a pass: run it again.

Exit 0 is a pass, 1 a fault in the game, 75 a host that could not play it, or was too busy to start (load above 1.5 per
core). `--out` holds a picture of the title, the
started game, and the moment it failed.

## Say how the game starts

In `gm.manifest.json`. Without it an older game's first `modes[].tap` or `playArea.tap` counts; with neither, the check
fails.

```json
"start": { "tap": "New Game>type:Ann>host:done", "then": "host:confirm", "keys": "Enter>type:Ann>Enter", "pad": "south" }
```

- `tap`: what a finger or a mouse presses, from the title until the game has started. The words on a button, or for a
  button drawn on a canvas `hit:<name>`. `@x,y` (fractions of the canvas) only fits a picture that never changes its
  layout. `type:<name>` types where the game asks for text, `host:done` takes it. An on-screen control does not count:
  the game's own button has to answer.
- `then`: the rest of the way into play, if there is one, such as a difficulty to choose. Every case has to arrive in play: on a screen whose control set is neither the title's nor named like a menu (`menu`, `options`, `charselect`, …).
- `keys` and `pad`: the same way in key codes and in button names (`south`, `down`, `start`, …). Left out, every step is
  Enter or `south`.

For `hit:<name>` the game or its adapter gives the button's place in the frame's own CSS pixels, and null while it is
not shown. It works in every engine that can run a line of JavaScript. The title is also watched without a
press, for as long as the start took, so a demo that starts by itself is no start:

```js
window.__gmHitAreas = { start: () => (onTitle ? { x: 420, y: 610, width: 240, height: 64 } : null) };
```

A screen in `screens` whose path has a `type:` step is opened too.

## An action without an on-screen button

Every action in `inputs.actions` needs a stick or a button in some control set, unless it is only a second way to
something a finger can reach anyway. Do not add a button for such a key; say what does the same:

```json
"shortcuts": { "slot1": "inventory", "newGame": "tap" }
```

`inventory` is an action with an on-screen control; `tap` is something on the game's own picture, and
`host:menu` is the app's menu button. The report repeats
these pairs, because only a person can judge them.

## A game without a title

`"playArea": { "directToPlay": true }`. Then the first picture has to be play: moving changes at least a twentieth of it, and
no start button is on it.
