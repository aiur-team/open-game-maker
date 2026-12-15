# Game menu review stills

Portrait stills are 390×844; landscape stills are 844×390. The `before` images use `origin/main`, and the `after` images use this change. The app captures show the real menu components with fixture callbacks and the canvas's local game background; no game account or live session is needed.

| Screen | Canvas before | Canvas after | App before | App after |
| --- | --- | --- | --- | --- |
| Player pause | [Before](PauseMenuPlayer-before.png) | [After](PauseMenuPlayer-after.png) | [Before](app-player-before.png) | [After](app-player-after.png) |
| Editor/admin pause | [Before](PauseMenu-before.png) | [After](PauseMenu-after.png) | [Before](app-admin-before.png) | [After](app-admin-after.png) |
| Editor menu | [Before](EditMenu-before.png) | [After](EditMenu-after.png) | [Before](app-editor-before.png) | [After](app-editor-after.png) |
| Landscape pause | [Before](PauseLandscape-before.png) | [After](PauseLandscape-after.png) | [Before](app-admin-landscape-before.png) | [After](app-admin-landscape-after.png) |

The canvas and app stills use the same local font files and background. The canvas has its own frozen menu styles so later app changes do not silently alter the design. The app's `gm design parity` inventory currently supports only `new-game`, so the comparisons here use captured Chromium stills rather than that command's score.
