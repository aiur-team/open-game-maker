---
name: gm-input
description: Load for any controls, input actions, on-screen buttons, button prompts or controller icons, menus driven by keys or pad, input buffering, remapping, hold or tap alternatives, or device support claims. Declare gameplay actions and consume host-normalized input for every local player and device; the OGM host is the only controller layer.
---

# Game Maker input

## Start with actions

Declare the game's vocabulary in `manifest.inputs.actions` before wiring controls. Use `button` for on/off intent,
`axis` for one dimension, and `stick` for two dimensions. Name intent (`jump`, `move`, `interact`), never a key or
device (`space`, `leftStick`). Import `ActionFrame` from `@ogm/contracts`; gameplay reads only its declared values
and never polls DOM keyboard, pointer, touch, or gamepad APIs. `input.rawKey` is for host hotkeys, not mechanics.

Read `ActionFrame.playerIndex` and update that player's state only. Treat `ActionFrame.source` as provenance for
hints or telemetry, never as a reason to change the mechanic. Network and local frames follow the same action map.

## Held, edges, and buffers

A button value is held state. Compare the current frame with the previous frame to derive `justPressed` and
`justReleased`; do not fire one-shot actions every tick while held. Buffer time-sensitive presses in simulation
state for a tunable window, consume them once, and test the boundary with the fixed-step hooks.

A stick is screen space from every device (keyboard, touch stick, d-pad, gamepad): +x is right and +y is down, so up
is `{ x: 0, y: -1 }`; never swap `move.up` and `move.down` key bindings to flip it. Clamp axes and sticks before use. Apply a radial deadzone to a stick, then rescale the remaining magnitude to the
full range. Keep deadzone, repeat delay, buffer duration, and similar feel values in `src/tunables.ts`; start from
the range in [the action-map card](references/cards/action-map.md), then choose from the brief's feel words.

## Every game, three devices

The default is that every game plays on a phone with ordinary translucent on-screen buttons, and on a laptop with the
keyboard and a connected gamepad. The host normally draws and styles the buttons. Design the action list
so all three reach every mechanic and every screen's way forward:

- Phone: declare `inputs.controls` named sets: one home layout for the whole game and at most one more for its menus (`gm-controls`, preference `one-controller-layout`). Each set chooses `stick`, `two-stick`, `dpad`, or `tap`, the stick action(s), and up to five buttons in display order. Each button names its action, shared icon, spoken label, and `tap` or `hold` intent. The host draws and styles every control; games must not draw a controller.
- The first stick floats by default: a touch anywhere in the lower-left zone (half by half the screen, mirrored for left hands) re-centres it under the thumb, and at rest it is barely visible. Set `stickMode: 'fixed'` on a set whose screen needs that corner for its own taps, or narrow the zone with `stickZone: { width, height }` (fractions of the screen: width 0.2–0.5, height 0.2–1). Menu layouts keep the stick fixed. `dpad` draws a directional pad instead of the first stick, for a game that moves in four or eight directions or steps through lists. It stays where it is drawn (`stickMode` and `stickZone` do nothing), has no dead zone, and sends the same stick action: one of eight unit directions, diagonals at 0.71 each way. Its whole area is one touch target, so a thumb slides between directions without lifting.
- A `two-stick` set can float its second stick too: `secondStickMode: 'floating'` (zone `secondStickZone`, default lower-right half by half) anchors it under the right thumb, and `secondStickTap: '<button action>'` fires that action on a quick tap while a drag aims (an aimed sword: `aim` stick, tap `attack`). Opt-in only; a pad binds the tap action to a face button. That stick shows the tap action's icon, aims only once a drag passes a tap's travel, holds the tap action down while a still press outlasts a tap (a held attack charges), and after a release stays put for 1.5 s so the next tap lands on it.
- A button can declare `position: 'bottom-center'` (pinned at the bottom middle), `'mid-left'` or `'mid-right'` (about halfway up that edge, inside the safe insets and clear above the floating stick zones, mirrored for left hands); one button per position per set. It can also declare `dragStick: '<stick action>'` (a drag while it is held steers that stick: turn while blocking). Keep an unavailable button visible with `host.controls?.set({ layout: 'gameplay', badges: { healthPotion: 2, firePotion: 0 }, disabled: { healthPotion: true } })`. Each call replaces both maps. A zero count or `disabled: true` for that action greys the touch button and blocks its presses. The game still checks availability for keyboard and pad input. Button arrangement (preference `default-button-diamond`): a game with no control set gets the host's standard diamond (its button actions fill top, left, right, bottom in order). Write `buttonLayout: 'diamond'` in every set you declare; one without it keeps the older cluster, for the games that have it. In a diamond up to four buttons without a `position` fill the free slots in declared order, any may claim `slot: 'top' | 'left' | 'right' | 'bottom'`, and one may be `primary: true` (drawn bigger). `slot` and `primary` outside a diamond, a shared slot, two primaries or a fifth diamond button fail `gm check controls`. More than four actions: drop, merge by context or move to a menu first; then at most one extra button by `position`.
- Switch sets with `host.controls?.set({ layout: 'gameplay' })` or another declared set name; use `none` on a title that only waits for a tap and on loading screens. For a contextual action (talk near a person), keep the layout and let one `use` button do what the moment asks for. Button values remain held state; derive tap edges in the game.
- Use `stick` or `button` for anything a player must reach: `axis` actions get no touch or gamepad default.
- Keyboard: the default map binds WASD and arrows to `move`, Space to `jump`, and E or Enter to `use`. Give every
  other action a key: pass `{ keyboard: { KeyF: 'fire' } }` as the second argument to `defaultInputMapping`.
- The default gamepad map assigns the left and right sticks and uses the button positions `south`, `west`, `east`, `north`, `l1`, `r1` in declaration order. The left stick action also reads the D-pad unless the game gives the D-pad its own action. Leave Start to the host. Start and a handheld's dedicated Menu open host pause. Select acts as host Back when the game enables Back and leaves Select unbound. A declared set gives a controller only its own buttons. Name any other button action a controller player needs there in `padButtons: ['newGame', 'yes']`: it gets no on-screen button and takes the controller's free buttons in that order. Use it when players on a phone touch the game's own button instead, as in an imported game. A menu's confirm and back stay in `buttons`.
- The overlay shows only on a coarse pointer and hides for 2 s after keyboard or gamepad input.

Never claim universal device support. Say which devices and viewports a journey actually demonstrated.

## Device ownership

The host owns gamepad discovery, standard mapping, connection changes, rebinding and the touch overlay, including safe areas. Games do not draw their own controls or remember device bindings. Keyboard fallback and per-player device assignment are host settings.
OGM is the only controller layer (preference `controller-layer`, core #1394): a game states which buttons and layouts it
needs and never draws a stick, pad or button. `gm check controls` fails on a missing `gameplay` set, a set naming the
wrong action kind, and common game-drawn controller markup.

## Icons, prompts and access

On-screen controller buttons always show icons, never letters (preference `controller-icons`): give each button an
`icon` from the shared set (`attack`, `jump`, `use`, `confirm`, `back`, `heart`, `flame` and the rest of the contract's list; a web app older than the game draws an icon it does not know as `action`) and a spoken
`label`. A tutorial or interact prompt shows `host.controls?.glyph(action)` (the icon the host draws for that action),
never a key or face-button letter; `gm check controls` fails on prompts such as "Press E to open" or "Hold X" in source,
but a string built at runtime escapes it, so read every prompt yourself. Offer a tap-to-toggle `gameOptions` choice for every `hold` button that lasts longer than a
moment, and never require mashing. Prompt wording, keyboard and pad remapping (`controlBindings`), radial selection and
the full access list are in [prompts and access](references/prompts-and-access.md).

## Menus

Menus are not gameplay. Build each menu (title, class select, dialogs, won and lost) as DOM buttons, open it with
`createMenu({ root, onBack })` from `@gm/sdk/menu` (`rootScreen: true` on the title, so it shows no host Back), and dispose the menu on close. The on-screen stick, a keyboard
(arrows, Enter or Space, Escape), a gamepad (D-pad or left stick and the device's confirm and back buttons) and touch move focus and press. Declare
one menu set for all menus, and only if the gameplay set cannot work them well enough; its `confirm` and `back` sit in the gameplay set's slots, side and size (preference `menu-controls-match-gameplay`). Mark the main action
`data-gm-primary` so Enter or the gamepad's confirm button starts the game from the title, and style `[data-gm-focus]` in the game's UI kit. A choice screen (character select) passes `choice: { onConfirm }`: ← and → cycle every item, each move is a tap on it (so a tap only previews; keep Back and Start outside `root`), ✓ calls `onConfirm`, ✗ `onBack`.
Newer menus take input until disposed; none react while the host's pause dialog is open. Never hand-roll menu key or pad
handling. Check menu confirm with a gm-qa journey step on a `'menu'` screen. Pick the set a screen shows with
`host.controls?.set({ layout })`: `'none'` on the title (players tap Play), cutscenes and self-advancing dialogue,
the menu set, if the game has one, on other menus, and `'gameplay'` (the default) when play starts. Set the title's while mounting.
An external game keeps its own start menu, but START opens the OGM pause first; closing it passes START to the game
(Kevin, 2026-12-01). Follow the [external adapter guide](references/external-game-adapter.md) for its integration and checks.

## Verify

Run `gm check controls` first. Write one input script per important action path, including a second `playerIndex`,
an edge held across ticks, a press inside the buffer window, and a value just below the deadzone. Run
`gm run --inputs inputs.json` and inspect the resulting state and frames.
Check that the same action produces the same mechanic across keyboard, touch, gamepad, and network sources.

Then demonstrate the devices on the hosted build with two gm-qa journeys in `games/<name>/qa/journeys/`:
`phone-touch.json` plays with the on-screen buttons on a phone viewport, and `laptop-keys.json` plays from the title to a
round end using keyboard and an injected standard gamepad on a desktop viewport. Blobs' pair in gm-qa's `journeys/blobs/` are the ones to copy.
Report only the devices those journeys passed on, and distinguish the injected gamepad from a physical pad.

## Reference

Open `vendor/gamedev/input-systems` for buffering and accessibility, and `gm-phaser/references/input-keyboard-mouse-touch.md`
only for engine integration details. The host contract wins when a vendor reference suggests reading devices inside
game code. Feel windows (buffer, coyote, acceleration) are gm-game-feel's; for platformers also open
`gm-genre-platformer/references/cards/jump-buffer-coyote.md` and `run-accel-turn.md` for movement. Buffer attack and dodge on the rising edge and consume each press once (`gm docs pattern attack-phases`).

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § In-game UI and HUD skins](../gm-core/references/external-resources.md#in-game-ui-and-hud-skins).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm check controls`, `gm docs pattern`, `gm run`.
