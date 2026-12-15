# Host pointer controls parity

The comparisons use the signed Handheld export at `f79b884c8585428ff416d816a9684581b2c269a6`, canvas `1797068688-cfe1`. Each image shows the artboard, the running host fixture at the same size, and the absolute RGB difference amplified three times. The fixture runs the production host and SDK with the approved scene image as its background. [R6 export](https://github.com/its-everdred/open-game-maker/tree/f79b884c8585428ff416d816a9684581b2c269a6/docs/design/ux-canvas) · [Executor release](https://github.com/its-everdred/open-game-maker/issues/2701#issuecomment-7649430626)

| Artboard | Running state |
| --- | --- |
| [Cursor](Cursor-844x390-parity.png) | Relative touch moves the cursor from its current position. The trackpad trail identifies the touch point. |
| [CursorDrag](CursorDrag-844x390-parity.png) | Drag holds one primary press while the cursor moves. The outline follows the drag bounds, and the Drag button announces its pressed state. |
| [CursorPad](CursorPad-844x390-parity.png) | A claimed pad moves the same cursor and brings up its legend. |
| [CursorPortrait](CursorPortrait-390x844-parity.png) | Click, Right-click, Drag and Zoom use the same accessible controls above the phone safe area. |

At the signed sizes, the cursor, the action buttons and the zoom group match the artboard bounds. The pad legend measures `481.109375×44` at `(16,330)` in both captures. The running picture uses the fixture's working host menu button. Its icon treatment differs from the canvas example.

The browser journey also runs mouse and keyboard input inside a `1000×600` frame and checks touch targets at `820×1180`. The `1180×820` capture shows the wider layout. It uses synthetic gamepad input for the pad journey. The host test records one engine action and catches the duplicate action from a deliberately unsuppressed native reader. [Input scenarios and compatibility](https://github.com/its-everdred/open-game-maker/blob/68f755b91bd024b59a44e5698d6aac5f1b62d6e2/docs/research/2630.md#pointer-control-set-2701)

## Wave R7 PC controls

The [1440×900 comparison](CursorPC-1440x900-parity.png) captures the approved CursorPC artboard and the running Host and SDK fixture with the same scene and local Fredoka and Nunito fonts. The legend starts at `(24,824)` and measures `443.484375×52` in both captures. Both use 17 px type, a 26 px corner radius, a 22 px group gap, and `rgba(18,14,30,.62)` fill. The Menu stays at `(1376,14)` with a `48×48` target. The fixture uses the existing host Menu treatment. The cursor and on-screen game buttons are hidden in both captures. [R7 export](https://github.com/its-everdred/open-game-maker/tree/a0542156acea497c673ae501850fb355c951a391/docs/design/ux-canvas) · [Executor release](https://github.com/its-everdred/open-game-maker/issues/2701#issuecomment-7657055118)

The browser journey exercises initial WASD focus, relative mouse motion, simultaneous attack and block while the mouse is still, and a single host pause. It also verifies that a held key cannot restart walking on a repeat after focus returns. App Settings and in-game Controls tests check the two voice rows are absent, as requested by the Executor. The shared Auto, Show and Hide row implementation and phone/tablet captures are in [#2640](https://github.com/its-everdred/open-game-maker/pull/2789).

## Adapter verification

An imported game declares the `tap` layout with `kind: 'pointer'` and its five pointer actions. The SDK checks the `host.pointerControls.v1` capability before mounting pointer-only gameplay. `connectExternalPointer` attaches to the ordered host samples. Its required `disableNativeReaders` hook is supplied by the staged game, and its `receive` callback chooses one DOM event family or the game engine's mouse adapter. The synthetic fixture pairs Escape and Start with the host pause and verifies that neither reaches a native pause reader.

Repeat the journey on an Executor host with a physical pad and a staged imported game with its approved native-reader hook. Verify first entry, a held drag across a layout change, disconnect, and the game's private preview frame before approving a release that requires pointer controls.
