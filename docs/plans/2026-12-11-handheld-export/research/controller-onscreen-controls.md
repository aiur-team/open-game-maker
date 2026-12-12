# Controller profiles and on-screen controls for handheld export

Research for the handheld export plan (2026-12-11). Scope: a per-device input profile format, an "On-screen controls:
Auto / Show / Hide" setting, button-prompt glyphs and confirm/back conventions per device, Gamepad API facts, and a
testable spec. Rule that does not move: **the OGM host is the only controller layer** (preference `controller-layer`,
core #1394; `skills/gm-input/SKILL.md` "Device ownership"). Games declare actions and control sets; nothing here asks a
game to read a device.

Source code read: `packages/host/src/{gamepad,overlay,settings,bridge,frame}.ts` and their tests
(`gamepad.test.ts`, `overlay.test.ts`, `overlay-handedness.test.ts`, `settings.test.ts`, `input-direction.test.ts`,
`frame.controls.test.ts`, `browser/controls.spec.ts`, `browser/menu.spec.ts`), `packages/contracts/src/input.ts`,
`packages/contracts/src/game.ts` (`PlayerSettings`, `HostApi`), `packages/contracts/src/bridge.ts`,
`packages/sdk/src/input/*`, `packages/sdk/src/camera/mapping.ts`, `packages/sdk/src/menu/index.ts`,
`apps/web/src/lib/input/gamepad.ts`, `apps/web/src/features/editor/hud/settings.ts`,
`apps/web/src/routes/settings/SettingsScreen.tsx`, `apps/web/src/features/game-menu/family/SettingsPages.tsx`,
`apps/web/src/routes/game/PlatformHud.tsx`, `packages/gm-verify/src/qa/player.ts`, `skills/gm-input/**`,
`docs/research/2026-12-01-game-export/report.md`.

Note: there is no `packages/host/src/input-direction.ts`; only `input-direction.test.ts` exists. It checks that
keyboard, touch stick, touch D-pad and gamepad (`leftStick` and `dpad` bindings) all give the same screen-space stick
(+y down).

---

## 0. What exists today (precise)

### 0.1 Host gamepad layer (`packages/host/src/gamepad.ts`)

- Types: `GamepadMapping = Record<string, string>` (action -> binding name), `ActionKinds =
  GameManifest['inputs']['actions']`, `PadSnapshot { playerIndex, deviceIndex, buttons: number[], axes: number[],
  timestamp }`, `GamepadPollerOptions { getGamepads?, raf?, cancelRaf?, now?, onActivity? }`, class `GamepadPoller`.
- Binding vocabulary is the private `BUTTONS` record: `a:0 b:1 x:2 y:3 lb:4 rb:5 lt:6 rt:7 select:8 start:9`
  (W3C standard indices), plus the string bindings `leftStick` (axes 0/1), `rightStick` (axes 2/3) and `dpad`
  (buttons 12-15). Index 16 (centre/home) and 10/11 (stick clicks) are not reachable.
- `defaultGamepadMapping(actions)`: sticks get `leftStick` then `rightStick`; buttons get `a, x, b, y, lb, rb` in
  declaration order. A stick action is **never bound to the D-pad by default**, and `readBinding` reads exactly one
  binding, so on a pad with no analog stick a stick action is dead.
- A pad is claimed (gets a `playerIndex`, up to `MAX_PLAYERS` = 8) on its first button press. Polling is
  `requestAnimationFrame`. Disconnects release the claim and send a neutral frame. Unchanged state is resent as a 250
  ms keepalive. `onActivity(at)` fires on any button press or axis beyond 0.15.
- No `mapping !== 'standard'` handling: a pad whose `Gamepad.mapping` is `""` is read as if it were standard.

### 0.2 Control-set binding (`packages/host/src/frame.ts`, `updateGamepad`)

- For the active `ControlSet` (`packages/contracts/src/input.ts`) the host binds the set's stick actions (via
  `defaultGamepadMapping`) and its buttons: `icon === 'confirm'` prefers `a`, `icon === 'back'` prefers `b`, the rest
  take the first free of `['a', 'x', 'b', 'y', 'lb', 'rb']`. `options.inputMapping?.gamepad` (`Partial<RigInputMapping>`)
  overrides. A `two-stick` set's `secondStickTap` gets a face button (#1590).
- Confirm = `a` = standard button 0 = **bottom face button**: the Xbox/Steam convention, hard-coded.
- No Start/Select default: `start`/`select` exist in `BUTTONS` but no code binds them. Nothing in `packages/host` or
  `apps/web/src/routes/game` turns Start into the host pause (only Escape: `PlatformHud.tsx` lines ~564/598, and
  `input.rawKey` from the frame). The export report §3.3 wants Start = pause and Select = back.

### 0.3 Two more pad readers that hard-code the Xbox convention

1. `apps/web/src/lib/input/gamepad.ts` (the app's menus outside play): button 0 -> `Enter`, 1 -> `Escape`, 4/5 -> focus
   zones, D-pad / left stick -> arrows.
2. `packages/sdk/src/menu/index.ts` `pollPads` (inside the game frame, `createMenu`): `PAD.a` = confirm, `PAD.b` = back.
   It calls `navigator.getGamepads()` inside the frame. This works because of `allow="gamepad *"` in `frame.ts`, but it
   is a second controller layer, and it cannot see a host profile.

A Nintendo-layout swap (section 3) has to reach all three readers. Otherwise A confirms in game menus and B confirms in
the app shell.

### 0.4 SDK rig mapping uses different names

`packages/sdk/src/camera/mapping.ts` declares `gamepad: { leftStick: 'move', rightStick: 'look', south: 'jump', west:
'attack', east: 'use' }`. That is binding -> action, the reverse direction of the host's `GamepadMapping`, and it
uses positional names (`south/west/east`) that the host's `BUTTONS` does not know. No caller in `apps/web` passes
`inputMapping` to `createGameFrame`, so this map is dead in practice. The proposal below adopts the positional names
everywhere (SDL3 does the same: `SDL_GAMEPAD_BUTTON_SOUTH` "Bottom face button (e.g. Xbox A button)").
Preference `no-backwards-compat` (2026-11-09) allows the rename without aliases.

### 0.5 On-screen control visibility (`packages/host/src/overlay.ts`, `TouchOverlay`)

`refreshVisibility()` hides the layer when `!enabled || loading || layout === 'none' || !coarsePointer() || now <
suppressedUntil`. `noteGamepadInput` and `noteKeyboardInput` call `suppress(at)`, which hides the layer **for 2 s**,
then a timer shows it again. `emit()` also drops touch frames while suppressed. `frame.ts` wires `GamepadPoller({
onActivity: (at) => overlay.noteGamepadInput(at) })` and `input.rawKey -> overlay.noteKeyboardInput()`. Documented in
gm-input: "The overlay shows only on a coarse pointer and hides for 2 s after keyboard or gamepad input." Test:
`overlay.test.ts` "hides for two seconds after keyboard input".

### 0.6 Settings (`packages/host/src/settings.ts`, `apps/web`)

- Host: `type Settings = PlayerSettings`. `SettingsController` only stores the settings and resends them to the game.
  `frame.ts` `setSettings` also applies `haptics` and `overlay.setTouchSide(value.touchSide ?? 'right')`.
- Contract: `PlayerSettings` (`packages/contracts/src/game.ts` ~line 485) has `touchSide?: 'left' | 'right'` and **no
  visibility field**. The bridge `settings` envelope is a `z.looseObject`, so a new optional field passes through.
- Persistence: `apps/web/src/features/editor/hud/settings.ts` `loadSettings`/`saveSettings` under localStorage key
  `ogm.settings`, normalised field by field (`normalizeSettings` drops unknown keys, so a new field must be added
  there). Saving dispatches `ogm:player-settings`.
- UI: the app settings screen `apps/web/src/routes/settings/SettingsScreen.tsx` has a "Touch buttons" `GlassSegmented`
  (Left/Right). The in-game menu (`PlatformHud.tsx`, `pages`: Controls, Accessibility, Game options, Saves, Credits)
  has `ControlsPage` (keyboard rebinding only, `SettingsPages.tsx`) and `AccessibilityPage`.

### 0.7 The gap

| Needed | Today |
|---|---|
| Player choice Auto / Show / Hide | None. Visibility is automatic only (coarse pointer + 2 s suppression) |
| Pad-sticky Auto (stay hidden while a pad is in use) | Controls come back 2 s after the last pad input. A phone + pad player sees them flash back whenever they stand still |
| Show on a fine pointer (touch laptop, Steam Deck touchscreen if Chromium reports `pointer: fine`) | Impossible: `!coarsePointer()` always hides |
| React to pad connect/disconnect | Not wired; `GamepadPoller` has no connection callback |
| Device profile (handheld says "physical controls, no touch") | None |
| Stick action on a stick-less device | Dead (no D-pad fallback) |
| Nintendo confirm/back | Hard-coded Xbox in three readers |
| Start -> pause, Select -> back, Menu/Home | Not bound |
| Device-aware prompts | `host.controls.glyph(action)` returns the action icon only; computed in the frame (`packages/sdk/src/menu/host-frames.ts`) from the manifest, with no device knowledge |
| Touch-in-frame signal | Host cannot see taps inside the cross-origin game iframe; only keys come back (`input.rawKey`) |

---

## 1. Per-device input profile (JSON)

### 1.1 Design

A profile turns one device's native events into a **virtual W3C standard pad**. The existing `GamepadPoller` already
takes `GamepadPollerOptions.getGamepads`, so a profile adapter only has to supply a `getGamepads()` that returns
standard-shaped `Gamepad` objects (17 buttons, 4 axes). Mapping, claiming, keepalive, `PadSnapshot` and
`ActionFrame` output stay as they are. A profile also carries facts for the overlay (physical controls? touch?), the
binding step (stick count, confirm side) and prompts (face labels).

Three adapters read native input:

| `source.kind` | Where | Native code | Used by |
|---|---|---|---|
| `evdev` | Linux runtime without a browser (Miyoo Mini Flip, OnionOS/MinUI-class firmware) | `input_event.code` from `/dev/input/eventN`, `EV_KEY`, value 1 pressed, 0 released, 2 repeat (Onion `keymon.c` opens `/dev/input/event0`) | export runtime for Miyoo |
| `sdl-joystick` | SDL-based runtime (PortMaster ports on muOS/Knulli/ROCKNIX: H700, RK3566) | SDL joystick button / axis / hat index, or an SDL GameController mapping line | export runtime for Linux handhelds |
| `w3c` | Any Chromium (Steam Deck, Android handhelds, desktop) | `Gamepad.buttons[i]` / `axes[i]`; remap only when `mapping === ''` or the profile matches `Gamepad.id` | web host and offline export host |

(A fourth, `dom-key`, would read `KeyboardEvent.code` for keyboard-presenting devices running in a browser. The Miyoo
presents a keyboard, not a joystick: its codes are `KEY_SPACE`, `KEY_LEFTCTRL` and so on. It is listed so a desktop
test can drive the Miyoo profile from a keyboard. Note that Escape is the host's pause key, which suits Miyoo MENU =
`KEY_ESC`.)

### 1.2 Normalised host buttons (rename, exported)

Export the binding vocabulary from `packages/host/src/gamepad.ts` as a type. Rename the face buttons to positions and
drop the private `BUTTONS` record:

```ts
/** W3C standard-gamepad positions; index = standard button index. Positional, never printed labels. */
export const HOST_BUTTONS = ['south','east','west','north','l1','r1','l2','r2','select','start',
  'l3','r3','up','down','left','right','menu'] as const;          // 0..16
export type HostButton = (typeof HOST_BUTTONS)[number];
export type HostBinding = HostButton | 'leftStick' | 'rightStick' | 'dpad';
export type GamepadMapping = Record<string, HostBinding>;          // was Record<string, string>
```

Old -> new: `a->south`, `b->east`, `x->west`, `y->north`, `lb->l1`, `rb->r1`, `lt->l2`, `rt->r2`. This matches the
SDK rig names (`south/west/east`) and SDL3, and stops "a" meaning bottom on Xbox but right on Nintendo.

### 1.3 Profile schema (`packages/contracts/src/input-profile.ts`, zod like `input.ts`)

```ts
export const inputProfileSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,48}$/u),
  name: z.string().max(80),
  /** How the runtime recognises the device. Any listed field may match. */
  match: z.strictObject({
    gamepadId: z.array(z.string()).optional(),      // substring of Gamepad.id, e.g. 'Vendor: 28de Product: 11ff'
    sdlGuid: z.array(z.string()).optional(),
    evdevName: z.array(z.string()).optional(),
    exportTarget: z.string().optional(),            // the export build pins its profile, no detection needed
  }),
  source: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('evdev'), device: z.string().default('/dev/input/event0'),
      keys: z.record(z.string().regex(/^\d+$/u), z.enum(HOST_BUTTONS)) }),
    z.strictObject({ kind: z.literal('sdl-joystick'),
      buttons: z.record(z.string(), z.enum(HOST_BUTTONS)),
      hat: z.boolean().optional(),                   // D-pad on hat 0
      axes: z.record(z.string(), z.enum(['leftX','leftY','rightX','rightY','l2','r2'])).optional() }),
    z.strictObject({ kind: z.literal('w3c'),
      buttons: z.record(z.string(), z.enum(HOST_BUTTONS)).optional(), // omitted = already standard
      axes: z.record(z.string(), z.enum(['leftX','leftY','rightX','rightY'])).optional() }),
  ]),
  controls: z.strictObject({
    physical: z.boolean(),        // a built-in or always-attached pad
    touch: z.boolean(),           // a touchscreen the overlay can use
    sticks: z.number().int().min(0).max(2),
    analogTriggers: z.boolean(),
    buttons: z.array(z.enum(HOST_BUTTONS)), // what physically exists
  }),
  /** Printed labels by position; drives prompts and the settings screen, never the binding. */
  faceLabels: z.strictObject({ south: z.string(), east: z.string(), west: z.string(), north: z.string() }),
  /** Which face position confirms in menus; back is the opposite one. */
  confirm: z.enum(['south', 'east']),
  /** Host actions on system buttons. */
  system: z.strictObject({ pause: z.enum(HOST_BUTTONS), back: z.enum(HOST_BUTTONS).optional() }),
  screen: z.strictObject({ w: z.number(), h: z.number() }).optional(),
});
export type InputProfile = z.infer<typeof inputProfileSchema>;
```

### 1.4 Profiles

**Miyoo Mini Flip (MVP)**: evdev codes from OnionOS `keymap_hw.h` and MinUI `miyoomini/platform.h` (identical; MinUI
lists the numeric codes). The Mini family keymap is assumed for the Flip, which Onion supports; the first ticket checks
it on the device with `evtest`. Nintendo layout: A is the right face button, B the bottom one; Onion and MinUI confirm
with A.

```json
{
  "id": "miyoo-mini-flip",
  "name": "Miyoo Mini Flip",
  "match": { "exportTarget": "miyoo-mini" },
  "source": { "kind": "evdev", "device": "/dev/input/event0", "keys": {
    "103": "up", "108": "down", "105": "left", "106": "right",
    "57": "east",  "29": "south", "42": "north", "56": "west",
    "18": "l1", "20": "r1", "15": "l2", "14": "r2",
    "97": "select", "28": "start", "1": "menu"
  } },
  "controls": { "physical": true, "touch": false, "sticks": 0, "analogTriggers": false,
    "buttons": ["south","east","west","north","l1","r1","l2","r2","select","start","menu","up","down","left","right"] },
  "faceLabels": { "south": "B", "east": "A", "west": "Y", "north": "X" },
  "confirm": "east",
  "system": { "pause": "menu", "back": "select" },
  "screen": { "w": 750, "h": 560 }
}
```

Key: 57 `KEY_SPACE` = A, 29 `KEY_LEFTCTRL` = B, 42 `KEY_LEFTSHIFT` = X, 56 `KEY_LEFTALT` = Y, 18 `KEY_E` = L1, 20
`KEY_T` = R1, 15 `KEY_TAB` = L2, 14 `KEY_BACKSPACE` = R2, 97 `KEY_RIGHTCTRL` = Select, 28 `KEY_ENTER` = Start, 1
`KEY_ESC` = Menu. 116 `KEY_POWER` and 115/114 volume are firmware-owned and not mapped. Start is also accepted as
pause (section 3.3).

**Anbernic RG35XX Plus/H/SP, RG40XX (H700, MinUI `rg35xxplus`)**: `sdl-joystick` buttons `0:east 1:south 2:north
3:west 4:l1 5:r1 6:select 7:start 8:menu 9:l2 10:r2 13:up 16:down 14:left 15:right` (MinUI `JOY_*`: A=0, B=1, Y=2,
X=3, D-pad 13-16). Nintendo labels, `confirm: east`. Models with sticks (RG40XX V/H) need `axes`; firmwares differ, so
generate per firmware from SDL_GameControllerDB or verify on the device.
**Original RG35XX (MinUI `rg35xx`)**: evdev, non-standard codes `0x5A..0x68` (up 0x5A, down 0x5B, left 0x5C, right
0x5D, A 0x5E, B 0x5F, X 0x60, Y 0x61, start 0x62, select 0x63, L1-R2 0x64-0x67, menu 0x68). This shows why the
profile must be data, not a keyboard assumption.
**TrimUI Smart Pro / Brick (MinUI `tg5040`)**: `sdl-joystick` A=1, B=0, Y=2, X=3, L1=4, R1=5, select 6, start 7,
menu 8, triggers on axes 2/5, sticks on axes 0/1 and 3/4 (Smart Pro).
**Retroid Pocket / Android handhelds**: `w3c` in Chrome. Chromium on Android reports `standard` for most. The
SDL_GameControllerDB Android rows disagree on whether `a` is `b0` or `b1` between models (two "Retroid Pocket" rows),
so ship `w3c` without remap, let the player flip "Confirm button" (section 3), and do not assume a label layout.
**Steam Deck (Chromium, Game Mode, Steam Input)**:

```json
{
  "id": "steam-deck",
  "name": "Steam Deck",
  "match": { "gamepadId": ["Vendor: 28de Product: 11ff", "Vendor: 28de Product: 1205"], "exportTarget": "steam-deck" },
  "source": { "kind": "w3c" },
  "controls": { "physical": true, "touch": true, "sticks": 2, "analogTriggers": true,
    "buttons": ["south","east","west","north","l1","r1","l2","r2","select","start","l3","r3","up","down","left","right","menu"] },
  "faceLabels": { "south": "A", "east": "B", "west": "X", "north": "Y" },
  "confirm": "south",
  "system": { "pause": "start", "back": "select" },
  "screen": { "w": 1280, "h": 800 }
}
```

Chromium lists `28de:11ff` (Steam Virtual Gamepad, what Steam Input presents) as `kXInputTypeXbox360`, so it gets
`MapperXInputStyleGamepad` and `mapping: 'standard'`. The raw Deck controller `28de:1205` gets `MapperValve2`. The
`menu` (Steam/guide) button is normally swallowed by Steam.

**Desktop / unknown pad**: no profile. Today's behaviour, with `confirm: south`, `physical: false` (a pad can come and
go), `touch` from `matchMedia('(any-pointer: coarse)')`.

### 1.5 Where the profile plugs in

- New `packages/host/src/input-profile.ts`: `standardPadFromProfile(profile, nativeState): Gamepad` (pure),
  `profileGetGamepads(profile, read)` for the poller, `matchProfile(pads, profiles)`, and `emitSdlMapping(profile)`
  (an `SDL_GAMECONTROLLERCONFIG` line for SDL runtimes).
- `GameFrameOptions` gains `inputProfile?: InputProfile` (the export host pins it). The web host resolves it from the
  first claimed pad's `Gamepad.id`.
- `GamepadPoller` gains `onConnection?(claimed: number)` in `GamepadPollerOptions`, and reports `Gamepad.id` with the
  claim so the frame can choose a profile.
- `defaultGamepadMapping(actions, profile?)` and `frame.ts` `updateGamepad` use `profile.controls.sticks` and
  `profile.confirm` (section 3).

---

## 2. Setting "On-screen controls: Auto / Show / Hide"

### 2.1 Contract

`PlayerSettings` (`packages/contracts/src/game.ts`) gets `onScreenControls?: 'auto' | 'show' | 'hide'` (default
`auto`). Add it to the bridge `settings` envelope schema (`packages/contracts/src/bridge.ts`) as optional, for
completeness. Games ignore it: visibility is the host's.

### 2.2 Host behaviour (`TouchOverlay`)

Add `setVisibilityMode(mode)` and an input-modality state `'touch' | 'pad' | 'keys'`. In `refreshVisibility()`:

- Always hidden when `!enabled || loading || layout === 'none'` (unchanged).
- `hide`: hidden. Touch frames are not emitted.
- `show`: visible, even on a fine pointer, and never suppressed by pad or keyboard input. Pad and touch both work at
  once (`merger.ts` already merges, and does not let an idle pad mask touch: `merger.test.ts`).
- `auto`: visible only when `modality === 'touch'` and the device can touch.
  - Initial modality: `profile.controls.physical` -> `pad`; else `coarsePointer()` -> `touch`; else `keys`.
  - Claimed gamepad activity (`GamepadPoller` `onActivity`) -> `pad`, **sticky** (replaces the 2 s timer).
  - Keyboard (`input.rawKey`, host `keydown`) -> `keys`, sticky.
  - A touch -> `touch`. Touches on visible overlay buttons are seen by the host. A touch inside the game iframe is not
    (cross-origin), so add a game->host envelope `input.modality { kind: 'touch' }`. The SDK sends it, rate-limited,
    on a `pointerdown` with `pointerType === 'touch'`, next to how `input.rawKey` is sent (`sdk/src/core/host-api.ts`,
    `sdk/src/input/merger.ts`). On a phone with controls hidden after pad use, one tap on the game brings them back.
  - Mid-game pad **connects**: nothing changes until it produces input. Browsers hide a pad until a button press (W3C
    "gamepad user gesture"), and the poller claims on a press anyway.
  - Last claimed pad **disconnects** while modality is `pad`: if the device can touch, switch to `touch` and show
    the controls at once. Also open the host pause menu (console convention; a creator decision, see D2). The
    poller already sends a neutral frame on disconnect.
- `noteGamepadInput`/`noteKeyboardInput` keep their names but set modality instead of `suppress`. Remove
  `suppressedUntil`/`showTimer` (or keep a 2 s grace only for `emit()`, so a stray touch during pad play is not sent).

### 2.3 Persistence per device

- Web: the field lives in the existing `ogm.settings` localStorage object, which is already per browser profile,
  so per device. A phone and a laptop keep separate choices with no extra key. Add the field to `normalizeSettings` in
  `apps/web/src/features/editor/hud/settings.ts` (it drops unknown keys today).
- Export host: the same key in the export's origin storage, keyed by game id and build as the export report §3.2
  proposes for saves. On Miyoo (no browser) a `settings.json` beside the save file.
- Store the choice, never the inferred modality: Auto re-infers every session.

### 2.4 UI

- App settings: `apps/web/src/routes/settings/SettingsScreen.tsx`, in the same `settings-group` as "Touch buttons",
  above it: a row "On-screen controls" with `GlassSegmented` options Auto / Show / Hide. Disable the "Touch buttons"
  side row when the value is `hide`. Follow gm-glass for styling.
- In-game: `PlatformHud.tsx` page `controls` -> `ControlsPage` (`SettingsPages.tsx`). Add the same segmented row at
  the top of the page, above the key rebinding rows, and show it even when the game lists no `controlBindings`
  (today that page is only "Controls are set by this game."). Also move "Touch buttons side" here, so a player in a
  game reaches both. `update()` already flows to `frame.setSettings` -> `overlay`.
- On a handheld export with `controls.touch === false`, hide the row (there is nothing to show).

---

## 3. Glyphs, confirm/back, and degrading layouts

### 3.1 Confirm/back per profile

- `profile.confirm` decides which face position the `confirm` icon binds to, and back takes the other: Miyoo, Anbernic
  and TrimUI -> confirm `east` (printed A), back `south` (printed B). Steam Deck, Xbox-style and desktop -> confirm
  `south` (A), back `east` (B).
- Change `frame.ts` `updateGamepad` from `icon === 'confirm' ? 'a' : icon === 'back' ? 'b'` to the profile's
  positions, and do the same in `apps/web/src/lib/input/gamepad.ts` (`BUTTON_KEYS`) and the SDK menu. Recommended:
  delete the SDK menu's own `getGamepads()` polling and let `createMenu` consume host `confirm`/`back`/direction frames
  only (it already listens through `onMenuFrame(onHostFrame)`). Then the swap happens in one place and the SDK has no
  second controller layer.
- Player override: "Confirm button: Auto / Bottom / Right" in the Controls page, stored in `PlayerSettings` (an
  `confirmButton?` field). Useful on Android handhelds whose layout varies.
- Gameplay buttons stay positional (south first, as in the order `['a','x','b','y','lb','rb']` -> `['south','west',
  'east','north','l1','r1']`). On Nintendo-label devices the primary action is then on the printed "B", which is
  standard SNES/GBA muscle memory (B = jump/run). Confirm moves; gameplay does not.

### 3.2 Glyphs (prompts)

Constraints: preference `controller-icons` (2026-11-24, "controller buttons on screen should always use icons. not
letters"), gm-input `prompts-and-access.md` ("Never show a device-specific glyph set the game draws itself").
`host.controls.glyph(action)` today returns the action's icon (`{ icon: TouchIcon, svg }`), worked out in the frame.

Proposal:
- Keep the action icon as the main glyph on every device.
- On a device with no on-screen controls (modality `pad`, or `controls.touch === false`), the player has to find a
  physical button. The host adds a **position badge**: a small four-dot diamond with the bound position filled (or a
  shoulder/D-pad/Start mark). It is an icon, so the preference holds, and it reads correctly on Xbox and Nintendo
  layouts with no letter.
- Extend the contract: `glyph(action)` returns `{ icon, svg, button?: { position: HostButton, label?: string } }`.
  The host sends the active binding table and profile summary to the frame in a new `host.input` envelope
  (`{ profileId, confirm, faceLabels, bindings: Record<action, HostBinding>, modality }`), resent on profile, set or
  modality change. `menu/host-frames.ts` `controlGlyph` composes from it.
- `label` (the printed letter from `faceLabels`) is present but **not drawn by default**. Whether a handheld prompt may
  show "A"/"B" is a creator decision (D1). It conflicts with `controller-icons` as worded, so it is not decided here.

### 3.3 Degrading a declared layout to fewer buttons

Rules for `updateGamepad` with a profile (pure function, unit-tested):

1. **No sticks (`sticks: 0`, Miyoo, original RG35XX)**: the first stick action (`ControlSet.stick`) binds to `dpad`.
   On all devices, make a stick binding read `leftStick` **or** `dpad`, whichever has the larger magnitude (new
   composite binding, so a D-pad works on a Deck too; `input-direction.test.ts` already pins the sign convention).
2. **Second stick on a stick-less device** (`two-stick` set): with `secondStickTap`, bind the tap action to a face
   button and send the second stick as `{0,0}`. The game's aim falls back to facing, which the game must handle (a gm-input rule:
   "a stick action may be zero for a whole session"). Without a tap action, bind the four face buttons as a digital
   second stick (`faceDiamond`: west/east/north/south -> x -1/+1, y -1/+1) only if the set's other buttons fit on
   L1/R1/L2/R2. Otherwise `gm check controls --profile miyoo-mini-flip` reports the set as not playable on that profile.
3. **Buttons**: at most 5 per `ControlSet` (`controlSetSchema`), and Miyoo has 4 face + 4 shoulder, so every set fits.
   Fill order on a profile: `south, west, east, north, r1, l1, r2, l2`, skipping positions the profile lacks and the
   confirm/back positions on a `menu` set.
4. **Analog triggers**: an `axis` action bound to `l2`/`r2` reads 0 or 1 when `analogTriggers` is false.
5. **System buttons**: `profile.system.pause` (Miyoo `menu`, Deck `start`) opens the host pause through the same path
   as Escape. Start opens pause on every profile. Select = host Back when the game has enabled Back (`host.back`).
   These buttons are never offered to games, so the game-facing order above leaves them out.
6. **Two-player on one handheld**: out of scope. The poller's claim model gives one player per device.

---

## 4. Gamepad API facts that matter

- **Standard mapping**: 17 buttons and 4 axes. Button 0 bottom, 1 right, 2 left, 3 top of the right cluster. 4/5
  top front, 6/7 bottom front (triggers), 8/9 left/right centre (Select/Start), 10/11 stick clicks, 12-15 D-pad
  up/down/left/right, 16 centre. Axes 0/1 left stick (negative left/up), 2/3 right stick. Positions, not labels (W3C).
  `mapping` is `"standard"` only when the UA has remapped the device to this layout, else `""`.
- **Hidden until a button press**: `getGamepads()` returns an empty list before a "gamepad user gesture", and
  `gamepadconnected` fires only after one, in a document with user attention (W3C fingerprinting mitigation). The UA
  may also reduce reported buttons and axes to the standard count. OGM's claim-on-press matches this. QA steps must press a
  button first (gm-qa: "the first pad step needs a button to claim the controller").
- **Poll, do not hold references**: read `navigator.getGamepads()` every frame, ideally in `requestAnimationFrame`
  (MDN). The spec says sampling should happen just before animation callbacks, at their rate. The host already
  polls on rAF. A hidden tab stops rAF and so stops input.
- **Permissions policy `gamepad`**: default allowlist `*`. If a document disables it, `getGamepads()` throws
  `SecurityError` and no connection events fire. `frame.ts` sets `allow="gamepad *"` because WebKit refused
  `getGamepads()` in the opaque-origin frame (2026-11-29). The offline export host must keep that attribute.
- **Chromium on Linux**: discovers pads through udev and opens the joydev, evdev and hidraw nodes
  (`gamepad_device_linux.cc`). Known vendor/product pairs get a mapper to standard
  (`gamepad_standard_mappings_linux.cc`). Any XInput-type pair falls back to `MapperXInputStyleGamepad`. A
  keyboard-class device such as the Miyoo's GPIO keys is **not a gamepad** to a browser, which is why its profile is
  `evdev` (or `dom-key`), not `w3c`.
- **Steam Deck under Steam Input**: Steam presents a virtual Xbox 360 pad, `28de:11ff` "Steam Virtual Gamepad".
  Chromium treats it as XInput Xbox 360 -> standard mapping, Xbox positions (A bottom). Without Steam Input, Chromium
  maps the raw Deck `28de:1205` with `MapperValve2`. Community reports (2022, not verified here) say a Chromium
  non-Steam shortcut needs the "Gamepad with Mouse Trackpad" Steam Input template, and that Desktop Mode applies the
  desktop layout regardless. Flatpak Firefox had no Deck pad (Mozilla bug 1784381). The Deck has a touchscreen, but whether
  Chromium in Game Mode reports `pointer: coarse` is unverified. Another reason Auto must use the profile
  (`physical: true`) and not only the pointer query.
- **SDL naming**: SDL2 `SDL_CONTROLLER_BUTTON_A` is the bottom (Xbox A) button positionally, and SDL3 renamed it
  `SDL_GAMEPAD_BUTTON_SOUTH`. SDL_GameControllerDB rows for Nintendo-label devices therefore map label "A" to
  `b:` (e.g. "Anbernic Handheld" Linux row `a:b1,b:b0`). That matches the positional `HostButton` names above.

---

## 5. Testable spec

### 5.1 Unit tests (vitest, `packages/host/src/input-profile.test.ts`)

- `inputProfileSchema` parses every shipped profile in `packages/host/src/profiles/*.json` and rejects a duplicate
  position, an unknown `HostButton`, or `confirm` naming a missing button.
- Miyoo evdev -> standard: pressing code 57 sets standard button 1 (`east`), 29 sets 0, 42 sets 3, 56 sets 2, 103 sets
  12, 1 sets 16. Release clears. Value 2 (repeat) keeps it held. No axes move.
- Through `GamepadPoller` with `getGamepads: profileGetGamepads(miyoo, fakeEvdev)`: a `move: 'stick'` action
  answers to the D-pad (`{x:0,y:-1}` for 103) on a profile with `sticks: 0`. The composite binding gives `leftStick`
  priority when its magnitude is larger.
- Binding (`updateGamepad` pulled out as a pure function `bindControlSet(set, actions, profile, explicit)`):
  confirm -> `east` and back -> `south` on Miyoo, the reverse on Steam Deck. The existing test "does not assign the same gamepad button
  to confirm and another action" (`frame.controls.test.ts`) still passes. A `two-stick` set on Miyoo binds
  `secondStickTap` to a face button and reports the second stick unbound.
- `matchProfile`: a `Gamepad.id` containing `Vendor: 28de Product: 11ff` -> `steam-deck`. An unknown id -> none.
- `emitSdlMapping(rg35xxplus)` yields `a:b1,b:b0,x:b3,y:b2,...` (SDL positional), round-tripped with the MinUI table.
- Overlay (`overlay.test.ts`, with `now` and `coarsePointer` stubs): `auto` + coarse -> shown. Pad activity -> hidden,
  and **still hidden after 5 s** (replaces "hides for two seconds after keyboard input"). `input.modality` touch -> shown.
  Pad disconnect -> shown. `show` + fine pointer -> shown, and stays shown after pad input. `hide` -> hidden and emits
  no touch frame. A `physical: true` profile -> hidden at start.
- Settings: `normalizeSettings` keeps `onScreenControls` only for the three values. `settings.test.ts` resends it.

### 5.2 Playwright (fake `navigator.getGamepads`)

Pattern already in the repo: `packages/host/src/browser/menu.spec.ts` and `packages/gm-verify/src/qa/player.ts`
(`'pad'` step, id `QA standard gamepad`). `page.addInitScript` runs after the document is created and before its
scripts, on every navigation **and in every child frame**. Guard on the host origin (as `menu.spec.ts` does with
`location.port`), or the game frame sees the fake too:

```ts
await page.addInitScript(({ id }) => {
  if (location.port !== '4173') return;                       // host page only, not the game iframe
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = { id, index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons,
    vibrationActuator: null };
  let present = true;
  (window as any).__pad = {
    press(i: number, down = true) { Object.assign(buttons[i]!, { pressed: down, touched: down, value: down ? 1 : 0 });
      pad.timestamp = performance.now(); },
    axis(i: number, v: number) { pad.axes[i] = v; pad.timestamp = performance.now(); },
    unplug() { present = false; window.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad })); },
  };
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => (present ? [pad, null, null, null] : []) });
}, { id: 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)' });
```

Specs (`packages/host/src/browser/controls.spec.ts`, phone viewport `isMobile`/`hasTouch`):
1. Auto: controls visible -> `__pad.press(0)` -> `[data-ogm-dpad], button[data-action]` hidden -> wait 3 s -> still
   hidden -> tap the game -> visible.
2. Auto: pad pressed, then `__pad.unplug()` -> controls visible within one frame, pause menu open (if D2 says so).
3. Show on a desktop viewport (fine pointer) -> controls visible, pad input leaves them visible.
4. Hide on phone -> no controls. Touching where a button would be sends no `input.frame` with `source: 'touch'`.
5. Profile `steam-deck` matched from the id above -> Auto hidden from the first frame, and a menu set's A (button 0)
   confirms.
6. Miyoo profile through `dom-key` on a 750x560 viewport: `page.keyboard.press('Space')` (printed A, `east`) confirms
   on the title, and `ControlLeft` (printed B) goes back. A stick-only `move` walks with the arrow keys mapped to the D-pad.
7. The setting persists: choose Hide in `/settings`, reload, open a game -> hidden. In the in-game Controls page,
   choose Auto -> `frame.setSettings` called with `onScreenControls: 'auto'` (extend `PlatformHud.controls.test.tsx`).

gm-qa: add an optional `"profile"` field to a journey (`packages/gm-verify/src/qa/journey.ts`) so a `pad` step can
inject a profile's id, and a handheld journey can run at 750x560 with the Miyoo profile.

---

## 6. Creator decisions to raise

- **D1: Letters on handheld prompts?** `controller-icons` (Kevin, 2026-11-24): "controller buttons on screen should
  always use icons. not letters". On a stick-less handheld with no on-screen controls, a prompt has to point at a
  physical button. *Recommendation:* action icon plus host position badge (an icon, no letter). Letters stay off
  unless Kevin approves.
- **D2: Pause on pad disconnect?** *Recommendation:* yes, when the last claimed pad disconnects during play
  (console convention). The controls appear at the same moment on touch devices.
- **D3: Confirm on Nintendo-label devices?** *Recommendation:* follow the device (A/right confirms on Miyoo,
  Anbernic and TrimUI, as their firmware menus do), with a player override.

---

## 7. Recommended tickets

| # | Goal | Files | Acceptance |
|---|---|---|---|
| T1 | Positional host button names | `packages/host/src/gamepad.ts` (export `HOST_BUTTONS`, `HostButton`, `HostBinding`; type `GamepadMapping`), `frame.ts`, `packages/sdk/src/camera/mapping.ts` (direction action->binding), tests, `skills/gm-input/SKILL.md` + `references/prompts-and-access.md` ("A, X, B, Y, LB, RB" -> positions) | No `'a'`/`'lb'` binding strings remain. All host and SDK tests green. gm-input text matches the code |
| T2 | Input profile contract and adapters | new `packages/contracts/src/input-profile.ts`, `packages/host/src/input-profile.ts`, `packages/host/src/profiles/{miyoo-mini-flip,steam-deck,rg35xx-plus,trimui-smart-pro}.json`, `input-profile.test.ts` | Section 5.1 profile tests pass. Miyoo codes match Onion `keymap_hw.h`. `emitSdlMapping` round-trips |
| T3 | Profile-aware binding and degradation | `frame.ts` (extract `bindControlSet`), `gamepad.ts` (composite stick-or-dpad, `faceDiamond`, `onConnection`, report `Gamepad.id`), `GameFrameOptions.inputProfile` | Stick action works from the D-pad on every pad. Miyoo confirm=east. `two-stick` on Miyoo degrades as in §3.3. Existing `frame.controls.test.ts` passes |
| T4 | One confirm/back source | `apps/web/src/lib/input/gamepad.ts`, `packages/sdk/src/menu/index.ts` (drop own `getGamepads` polling; consume host frames), `packages/contracts/src/bridge.ts` (`host.input`) | Swapping the profile flips confirm in the app shell, host controls and `createMenu`. `menu.spec.ts` gamepad test passes for both conventions |
| T5 | Auto/Show/Hide setting | `packages/contracts/src/game.ts` (`onScreenControls`, `confirmButton`), `bridge.ts` settings schema, `packages/host/src/overlay.ts` (modality state, `setVisibilityMode`, drop 2 s timer), `frame.ts` (`setSettings`, `onConnection`), SDK `input.modality` sender, `apps/web/src/features/editor/hud/settings.ts`, `SettingsScreen.tsx`, `SettingsPages.tsx` `ControlsPage`, `PlatformHud.tsx` | §5.1 overlay tests and §5.2 specs 1-4 and 7 pass. Phone+pad: controls stay hidden through 10 s idle. gm-input "Every game, three devices" bullet rewritten |
| T6 | System buttons | `frame.ts`/`GameScreen.tsx` (Start/profile pause -> host pause; Select -> host Back), `apps/web/src/lib/input/gamepad.ts` | Start opens pause on a standard pad. Menu opens pause with the Miyoo profile. Select acts as Back only when `host.back` is enabled |
| T7 | Device-aware glyph | `HostApi.controls.glyph` return type, `packages/sdk/src/menu/host-frames.ts`, `packages/contracts/src/touch-icons.ts` (position badge SVGs) | `glyph('jump')` returns `button.position` from the live binding. Badge drawn in `pad` modality. No letters unless D1 says so. `gm look shell` capture on 750x560 |
| T8 | Handheld QA | `packages/gm-verify/src/qa/{journey,player}.ts` (`profile`), `packages/host/src/browser/controls.spec.ts`, a `handheld-pad.json` journey template in gm-qa | §5.2 specs 5-6 pass headless. A journey runs at 750x560 with the Miyoo profile |
| T9 | On-device check (Miyoo) | export runtime evdev reader | `evtest` on a Mini Flip confirms the §1.4 codes. Every face, shoulder and system button reaches the right `HostButton`, recorded with photos in the ticket |

Order: T1 -> T2 -> T3, then T4, T5 and T6 in parallel -> T7 -> T8, with T9 once a runtime exists.

---

## 8. External sources

Fetched in this session (raw files on GitHub; the session's network blocked w3.org, MDN, playwright.dev, Steam and
review sites, so the specs and docs were read from their GitHub sources):

| Claim | Source |
|---|---|
| Miyoo Mini evdev map (`HW_BTN_A KEY_SPACE` ... `HW_BTN_MENU KEY_ESC`) | https://raw.githubusercontent.com/OnionUI/Onion/main/src/common/system/keymap_hw.h |
| Miyoo SDL keysyms (`SW_BTN_A SDLK_SPACE` ...) | https://raw.githubusercontent.com/OnionUI/Onion/main/src/common/system/keymap_sw.h |
| Onion reads `/dev/input/event0`, `EV_KEY`, released/pressed/repeat | https://raw.githubusercontent.com/OnionUI/Onion/main/src/keymon/keymon.c |
| Numeric Miyoo codes (`CODE_A 57`, `CODE_B 29`, ... `CODE_MENU 1`), no sticks (`JOY_* NA`) | https://raw.githubusercontent.com/shauninman/MinUI/main/workspace/miyoomini/platform/platform.h |
| H700 Anbernic SDL joystick indices | https://raw.githubusercontent.com/shauninman/MinUI/main/workspace/rg35xxplus/platform/platform.h |
| Original RG35XX evdev codes 0x5A-0x68 | https://raw.githubusercontent.com/shauninman/MinUI/main/workspace/rg35xx/platform/platform.h |
| TrimUI Smart Pro / Brick indices and axes | https://raw.githubusercontent.com/shauninman/MinUI/main/workspace/tg5040/platform/platform.h |
| Standard Gamepad table, gamepad user gesture, empty list before gesture, permissions policy `gamepad`, sampling at animation rate | https://raw.githubusercontent.com/w3c/gamepad/gh-pages/index.html (published at https://w3c.github.io/gamepad/) |
| Poll `getGamepads()` per frame; `mapping`, `timestamp` | https://raw.githubusercontent.com/mdn/content/main/files/en-us/web/api/gamepad_api/using_the_gamepad_api/index.md |
| `getGamepads()` throws `SecurityError` under permissions policy | https://raw.githubusercontent.com/mdn/content/main/files/en-us/web/api/navigator/getgamepads/index.md |
| Steam Virtual Gamepad / Steam Deck / Anbernic / Retroid SDL rows | https://raw.githubusercontent.com/mdqinc/SDL_GameControllerDB/master/gamecontrollerdb.txt |
| SDL2 button enum | https://raw.githubusercontent.com/libsdl-org/SDL/SDL2/include/SDL_gamecontroller.h |
| SDL3 `SDL_GAMEPAD_BUTTON_SOUTH` "Bottom face button (e.g. Xbox A button)" | https://raw.githubusercontent.com/libsdl-org/SDL/main/include/SDL3/SDL_gamepad.h |
| Chromium: `28de:11ff` = XInput Xbox 360; `28de:1205` no XInput | https://raw.githubusercontent.com/chromium/chromium/main/device/gamepad/gamepad_id_list.cc |
| Chromium Linux mappers (`MapperValve2` for 1205, XInput fallback) | https://raw.githubusercontent.com/chromium/chromium/main/device/gamepad/gamepad_standard_mappings_linux.cc |
| Chromium Linux opens joydev/evdev/hidraw | https://raw.githubusercontent.com/chromium/chromium/main/device/gamepad/gamepad_device_linux.cc |
| `page.addInitScript` runs before page scripts, also in child frames | https://raw.githubusercontent.com/microsoft/playwright/main/docs/src/api/class-page.md |

From search results only (pages blocked here; verify before relying on them):

| Claim | Source |
|---|---|
| Mini Flip: no analog sticks, L1/L2/R1/R2, 2.8" 750x560 | https://www.androidauthority.com/p-3608182/ , https://retroranker.site/devices/miyoo-mini-flip , https://gardinerbryant.com/hands-on-with-the-miyoo-mini-flip-the-modern-successor-to-the-gba-sp.md , https://thegww.com/miyoo-mini-flip-review/ |
| Chrome on Deck needs "Gamepad with Mouse Trackpad" template | https://www.gamingonlinux.com/2022/03/chrome-on-steam-deck-now-supports-the-deck-controller-with-geforce-now-working/page=1/ |
| Steam Input presents `28de:11ff` with W3C standard layout; raw Deck `28de:1205` | https://exoridus.github.io/ExoJS/en/api/steam-deck-gamepad-mapping/ , https://blogs.gnome.org/alicem/2024/10/ |
| Desktop Mode applies desktop layout to non-Steam games | https://github.com/ValveSoftware/steam-for-linux/issues/8513 |
| Flatpak Firefox lacks Deck gamepad | https://bugzilla.mozilla.org/show_bug.cgi?id=1784381 |
