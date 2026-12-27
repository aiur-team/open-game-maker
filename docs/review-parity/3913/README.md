# One message box, above the keyboard, and flat pickers (ticket 3913)

"Before" is the app before #4327 for the pickers and the Executor chat, and before this branch for the message boxes.
"Now" is this branch.

- `one-message-box-before-now.webp`: New Game's chat before | now, then the editor before | now, on a phone, for someone
  who also has the Executor chat. Its bar stood under the page's own message box.
- `above-the-keyboard.webp`: Chrome on an Android 16 emulator with its on-screen keyboard open: the Executor chat after
  the page behind it got shorter, without the fix (its box is behind the keyboard) | with it | the editor | New Game's
  chat.
- `picker-board-before-now.webp`: the Effort box in Settings on a phone, from top to bottom: the board
  (`docs/design/ux-canvas/project/SettingsModels2158*.dc.html`), before, now.
- `executor-computer-before-now.webp`: the Executor chat at 1440x900, before | now. No board shows it at this size. Its
  approved phone picture is private, so the comparison with it is on the look card.
- `*-sheet.webp`: board | build | heat map of the full screen, scored by `gm design compare`. All fail; each
  `-differences.txt` names how.

| Sheet | Board | Tiles that differ |
| --- | --- | --- |
| `talk-390x844` | `NewGameChat` | 156 of 351 |
| `editor-390x844` | `V2CellarArena` | 351 of 351 |
| `editor-1440x900` | `V2CellarArenaDesktop` | 1296 of 1305 |
| `settings-390x844` | `SettingsModels2158` | 329 of 351 |
| `settings-1440x900` | `SettingsModels2158Desktop` | 626 of 1305 |
