# Prompts and input access

The host draws every control and owns devices; the game owns its action names, its control sets and the words and
icons it shows in its own HUD. Layout of prompts on screen (bottom centre, clear of the control corners) is gm-ui-hud's.

## Control sets and icons

- Each `inputs.controls` set lists at most five buttons in display order; each button names its `action`, an `icon`
  from the contract's shared set, a spoken `label` and `tap` or `hold`. Use the standard
  diamond, the main action at the bottom; `primary: true` draws it larger. (`inputs.touchGroups`, buttons at
  both edges, is only read when no set is declared.)
- Pick the icon that means the action (`attack`, `block`, `roll`, `jump`, `use`, `talk`, `cast`, `potion`, `map`,
  `inventory`, `confirm`, `back`, `left`, `right`, `swap`, `rotate-cw`, `hard-drop` ...). When none fits, use `action` and file a core
  ticket for a new shared icon; never draw one in the game.
- Keep one layout (`gm-controls`): near a person the same `use` button talks, so no set changes. Switch only between the
  gameplay and the menu set. A set change sends `cancelPending`; release held state on it.

## Prompts in the game's HUD

Kevin's rule is icons, never letters, for controller buttons, and games never draw the controller.
`host.controls?.glyph(action)` returns `{ icon, svg }`: the icon the host overlay draws for that action in the current
control set (an action in no set gets the icon guessed from its name). The SVG strokes in `currentColor` at 100% of
its box. Show it beside the action's words; without `host.controls`, show the words alone.

- DOM: `iconBox.innerHTML = glyph.svg` in a sized element whose `color` sets the stroke.
- Canvas: an image ignores `currentColor`, so set it first:
  `img.src = 'data:image/svg+xml,' + encodeURIComponent(glyph.svg.replace('<svg ', '<svg color="#fff" '))`, then
  `ctx.drawImage(img, x, y, 32, 32)` once it loads.

- Word prompts by intent: the verb and the object ("Open chest", "Talk") with the action's glyph. Never a key name, a
  face-button letter, or a drawn picture of a pad button; `gm check controls` fails on "Press E to open" or "Hold X"
  anywhere in source (comments too): reword it.
- Never show a device-specific glyph set the game draws itself (an Xbox A, a PlayStation cross): the player's device and
  bindings are the host's, and a remap would make it lie.
- Show a prompt only while it applies (contextual layer), at most one at a time, and keep it inside the safe insets.
- Ask for the glyph again after `host.controls.set`: a set can give the same action a different icon.

## Remapping and keys

- Keyboard: declare the whole code-to-action map in the manifest's `controlBindings`, the same map passed to
  `runtime.attachInput`; the host's controls menu sends `keyboardBindings` and the runtime applies them. Escape is the
  host's. List other runtime hotkeys in `controlReservedKeys`.
- Mouse: `pointer.buttons` in the `runtime.attachInput` mapping; touch never triggers them.
- Declare button actions in priority order. The host's default gamepad map uses `south`, `west`, `east`, `north`, `l1`, `r1` in declaration order.

## Forgiveness windows

Buffer, coyote and other feel windows (frame counts and sources) are gm-game-feel's `references/controls-feel.md`;
deadzone and menu repeat ranges are the [action-map card](cards/action-map.md). Keep every window in `src/tunables.ts`.

## Access

- Holds: a `hold` button that lasts longer than about 0.5 s gets a tap-to-toggle `gameOptions` toggle (`holdToggle`).
- No mashing as the only way through; a mash prompt accepts holding as well.
- No simultaneous presses of more than two buttons on touch; chords map to one declared button.
- Timing-critical inputs offer a slower game speed or wider window in `gameOptions` when the scope allows assists.
- Every screen works with only a pad, only a keyboard, and only touch (the three-device default in SKILL.md).

## Check

`gm check controls`, then the gm-qa `phone-touch.json` and `laptop-keys.json` journeys. For a prompt, capture it with
`gm look shell` on a phone viewport and a desktop viewport and confirm it carries no key or letter.
