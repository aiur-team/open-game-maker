# The input check

Whoever opens a game has to be able to start and play it, with whatever they hold
([every-way-of-playing](../../preferences/every-way-of-playing.json)). The check plays a build in the app itself, not in
the game's own page:

| Case                                                                          | What has to happen                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `declared`                                                                    | The manifest says how the game starts, binds keys, and has an on-screen control for every action.                                                                                                                                                                                                                                                                                                   |
| `touch-tablet-*`, `touch-phone-*` (1180x820 and 390x844, WebKit and Chromium) | A tap on the game's own start button starts it. A declared control set is on the screen in full. Each of its controls changes the game (in Chromium; in WebKit one of them). Where the game asks for text, a tap opens the keyboard.                                                                                                                                                                                                      |
| `mouse`                                                                       | A click on the game's own start button starts it. The on-screen controls, which the app shows to a mouse after a press in the picture, are there in full, and each of them, held with the mouse, changes the game. A game that plays with the mouse itself (`"inputs": { "mouse": "game" }` or a pointer set) shows none to it: there the mouse, held in the game's picture, has to change the game. |
| `keyboard`                                                                    | Keys alone start it, and the key of each action changes the game.                                                                                                                                                                                                                                                                                                                                                            |
| `controller`                                                                  | A controller, read by the app and by the game's frame as Chrome shows it to both, starts it, and each control changes the game where the app puts it on a controller.                                                                                                                                                                                                                                                                                   |
| `controller-top`                                                              | The same, with the controller shown to the app only, as a browser that hides it from frames does. A game must not lose the app's copy of a press.                                                                                                                                                                                                                                                   |

```bash
gm qa inputs <built game dir>                      # all of them, 10 to 30 minutes
gm qa inputs <built game dir> --only mouse,keyboard   # while fixing; never a pass
```

Only play counts: a press in the app's own text box or menu, on the title, or on a screen that is not play (a pause menu,
a bag, a result) proves nothing. When a round is over, the check starts the game again: from its title or, when the start
button is not on the screen, as for a player who never opened the game, since the app would bring the last round back. A
round may be as short as four seconds.

## Every control by itself

Every control that the game declares for play has to change it by itself: each way of a stick, each button of the
control sets, each action with a key (#4896). The check presses all of them in turn, in an order left to chance, and
puts looks of the same length without a press among them, and asks for the state twice after each: a short jump is over
by the second. A control is proven once something (a field of the game's state, more of the picture than any wait
changed, or play left for another screen) follows its presses so much more often than the waits that chance explains it
less than once in 5,000 times. That takes five presses or more. One that did nothing in eight fails the build, and the
reason names it: `"b" did nothing`.

- **Many controls:** they share the same waits, so nine take about two minutes and sixteen fit into one play of four. When
  the time is over, the case is inconclusive, names the controls without a result and is played again with twice the time.
  Sixty do not fit: declare only what the game uses.
- **Where nobody can tell** (short rounds or a picture that moves a lot, in a game without a state; a slow host where much
  happens by itself) a control
  without an answer leaves the case open and does not fail the build. A state that changes in play makes every control
  provable: report it in `serialize()`.
- **A control of another set**, such as the oar of a `boat` set, is not there when play begins. It fails the build until a
  declaration says how to get to it (below). Sets of menus, titles and results are no play, and their controls are not
  tried. A button that takes no press while it cools down is tried again later.
- **Not tried, and named in the reason:** a stick that only a drag from a button steers (`dragStick`), a button that finds
  no place on a controller, and a control whose other moment only such a one leads to.
- **One proven control is enough** for a way of playing without a declared control, such as the mouse in a game that takes
  it, and for WebKit, where one picture takes seconds: Chromium proves the same controls at the same sizes.

A button that does nothing at a certain moment is declared with that moment, in words, and with the way to another moment
when it works. The check goes that way from the start of a round and proves the button there:

```json
"inputs": {
  "doesNothing": {
    "use": { "when": "no door is near", "then": "host:move.right>host:move.right" },
    "move.up": { "when": "the piece falls, always" }
  }
}
```

The steps of `then` are controls of play, each pressed once: a stick or a key for about half a second, a button of the
screen for a tap. Repeat a step to go further. Without a proof there the build fails. `then` may be left out
in two cases: for one way of a stick, since the app draws a stick whole, and for a control that the declared start
presses, since there it has worked. A button that never does anything belongs off the screen.

### A control that does more than it says

In a puzzle game, down lowered the piece and moved it one column to the side as well. It changed the game, so it passed.
A game can say what each control may change, in fields of the state that it reports:

```json
"inputs": {
  "changes": {
    "move.down": ["piece.row"],
    "move.left": ["piece.column"],
    "drop": ["piece", "board", "next", "score"]
  }
}
```

The controls have the names they have in `doesNothing`. A field covers all below it (`piece` covers `piece.row`), and the
numbers of lists are left out (`board` covers `board.3.7`). A control whose presses also change another field fails the
build, with both values of one press: `"move.down" also changed piece.column from 3 to 4: make it change only piece.row, or
add piece.column to inputs.changes`. That takes the same certainty as the proof of a control, in two presses of five or
more. A control without an entry is checked as before.

- **What a press leads to counts as well:** where down lands nearly every piece, name what a landing changes (`piece.id`,
  `board`), but not the column: that it starts anew with the next piece is no fault, once the check saw a piece land by
  itself. For that, report something that only changes with a new piece, such as its number or the board.
- **What changes by itself all the time** cannot be told from the press: a falling piece's row says nothing of left, nor does
  a clock. Where the game did the same by itself only now and then, the build passes and the reason says so:
  `"move.down" may also change piece.column: it changed with 8 of 8 presses, but perhaps by itself`.
  One that changed with too few of the presses is named in the same way.
- **Not checked, and named in the reason:** every control in a game that reports no state, and one whose presses end play,
  such as pause. A name that the state never had a value for is named too; the control is checked all the same. WebKit
  proves no single control, so it does not check this either.

## Whether the game plays at all

The rest of this chapter is about the ways of playing without a declared control, about WebKit, and about a game in which
every control only leads to another screen: there one control, or several in turn, has to show that the game plays.

A game may show the controls of play on its own pause menu too. So a button that changes much of the picture (3% or more)
is pressed again: when that brings the old picture back, does nothing more, or the game stands still behind it, the
button opened a screen: it works, but it does not show that the game plays. The game's own
prompt for that button ("A: NEXT") is play: the next press turns its page or lets the game go on, and one more does not
just bring it back. A button named for help never counts that way, however many pages its screen has.
In rounds of a few seconds the last proof has to come from a round in which nothing else was pressed. A menu smaller than
3% of the picture is not told from play: name another control set for it.

A case takes at most five minutes, a second try included. After that it is inconclusive and says what it was doing:
how many pictures a second the page drew, when the game last gave its state, the last control and how often it was
tried, how many rounds began and the load. `<case>-late.json` and `<case>-late.png` beside the result keep the same. Time
in which nothing can be pressed, while a round ends and the next one starts, comes on top, up to five minutes more. When
all cases are done, one without a result is played once more by itself, with twice the time. "No press changed the game"
fails a build only when the same case, played again, says so too; when it does not, the case is inconclusive. The same
goes for a single control that did nothing.

A game that reports a state which changes during play (what its `serialize()` gives) is judged by that state alone: some field has to change
with presses much more often than without them. Only where there is none, or it stands still like a save, the picture
decides, and there the check often cannot tell a good game from a dead one: when its rounds last less than 15 seconds or its
picture moves a lot by itself, it says "no result, a person has to look" instead of failing the build. Such a build does not go out.
Whoever is the instance's owner plays it and lets it go out with the override below, and writes down there what they
pressed. The reason names the controls that are not proven.

A game that also reports where its hero stands (`x`, `y` or `z` below a `hero` or `player` in that state) has its stick
judged first: pushed right and left in turn, the hero has to go with it ten times in a row. A hero who dies meanwhile
goes on in his next life, so rounds may be as short as they like. In rounds under 15 seconds a stick that he does not
follow, in 16 pushes over four of them, fails the build.

In a game that reports a state without a hero, such as one of falling pieces, the stick is pushed right and left in random
order. Sixteen pushes pick the number that goes its way most often; then 20 more that change this number have to prove it,
18 of them the right way. Pushes that change nothing, as while a piece lands, are left out and named in the reason; more
than 20 of them prove nothing. What is not proven like this is left to the judgment by the state.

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

Every action in `inputs.actions` needs a stick or a button in some control set that is drawn upright (not only in one that
another names as its `landscape`), unless it is only a second way to something a finger can reach anyway. Do not add a
button for such a key; say what does the same:

```json
"shortcuts": { "slot1": "inventory", "newGame": "tap" }
```

`inventory` is an action with an on-screen control; `tap` is something on the game's own picture, and
`host:menu` is the app's menu button. The report repeats
these pairs, because only a person can judge them.

## A game without a title

`"playArea": { "directToPlay": true }`, without a `start`. Then the first picture has to be play, and no start button is on
it: moving changes at least a twentieth of it, or, where a small hero leaves most of it as it is, his place in
the state that the game reports (`serialize()`: `players.0.pos.x`, `hero.x`, `entities.p0.p.0`) goes with the stick,
right and left in turn, ten times in a row.

The starter templates open like this. Once such a game gets a title, take `directToPlay` out and declare `start`. Their
`controlBindings` are the keys that the game itself uses, so a new key is added there and nowhere else.

`gm publish` and `gm preview` name what a build does not declare, before anybody plays it.

## Nobody else plays a build before it passed

The API asks for the proof wherever a build becomes playable for anybody but its builder: every release (published in the
app, by `gm publish`, as a saved design, by a backfill or a roll back), a private game's newest build, and in production
each version that `gm promote` or the studio brings. There is no setting that turns it off.

- **The API plays the build itself**, from the files it serves, and signs what it found with a key that only it holds
  (`input-check.pem` in its data folder). No route takes a result, so there is none to send. A proof names its build and
  its files: for another build, after an edit, or from another key, it counts as none.
- **By itself:** a new build is played as soon as it is uploaded; `gm publish` waits and prints what failed. A release
  that waited is made when the build passed. Until then a private game's players keep the build before it, and the maker
  has the new one.
- **To look at a refusal:** `gm qa inputs --game <slug> --build <id>`, on the API's host, plays the build again and prints
  each way of playing with its reason. What the last check found, inconclusive ones included, is in
  `.input-checks/<build>` in the games folder: `inputs.json` and a picture of the moment it failed.
- **When the host could not play it** (inconclusive), nothing opens and nothing counts as failed. The API tries again
  every quarter of an hour, four times, then writes a line for the operator and waits to be asked. The count stays
  over a restart of the API and starts anew with other files or another version of the check. Only the parts that have
  not passed yet are played again; the proof still needs all of them.
- **The order:** first every build that a release waits for, a private game's too, then a game's newest build, last what
  is playable without a pass. Uploads come after these. While a publish runs, only the first kind starts. When a release waits for another build,
  a run stops as soon as one of its parts did not pass. What its parts found is kept,
  and it is no try. A build gives way only once between two tries.
- **Browsers on another computer:** a host without a graphics card draws too slowly to play some games. With
  `OGM_INPUT_CHECK_WEBKIT=ws://127.0.0.1:9323/<secret path>` in `api.env`, every part is played in the browsers that
  `ops/webkit-server/serve.sh` serves there, through the SSH tunnel of `ogm-webkit-tunnel.service`: Safari's engine in a
  container, Chromium with that computer's graphics card. The page and the judging stay on the API's host. Without the
  setting, or when that computer is off or somebody plays on it, the parts use the host's own browsers. Each reason says
  which one it was, and whether the other computer did not answer or refused (a wrong path, or another version of
  Playwright). A connection lost in the middle is no result. Uploaded builds always play on the host, cut off from any
  network. The app's resume check (`gm qa resume-check`) uses the same setting, and there only that computer counts: when
  it doesn't answer for two minutes, the check is inconclusive.
- **A changed design** on a build that passed needs no new check. **Going back** to a version that players had is never
  stopped, whatever a later check said.
- **A version without a pass is held:** it is not sent to production, and the Versions page says why. An admin or an
  editor can open any tested build before that, at `/g/<game id>?build=<build id>&mode=play` on the app's preview.
- **What people could play before this existed** goes on, and can be gone back to. `gm qa inputs --exceptions` lists the
  games still on such a build, since when, and what would fail today. A game leaves the list with its next version.
- **The owner of the instance**, and nobody else, may publish a build that did not pass: the publish dialog asks them for
  a reason. Their name and the reason stay on the version.
- **Not covered:** a build's preview (`gm preview`). Whoever may play the game can open it, as decided on 2026-12-17, and it
  stays open until its review is answered or a newer preview takes its place.

### Production

Set `OGM_INPUT_CHECK_PUBLIC_KEY` on the production API to the key that `gm qa inputs --exceptions` prints on the studio.
Without it production takes no new version (`input_check_not_configured`) and goes on serving what it has. A studio that
takes over, or a restored database, needs the same `input-check.pem`: without it no record counts and nothing is released.
