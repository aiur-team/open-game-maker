# Games visual acceptance

Each three-up shows the signed canvas, the compiled app at the same viewport, and the absolute RGB difference amplified three times. The reference is export `b87c84eddf874020b8f67b9c04ba2d62c5fd9907`, canvas `1797062506-120d`, from PR #2603. Chromium ran at device pixel ratio 1 with reduced motion. [Sign-off](https://github.com/its-everdred/open-game-maker/blob/b87c84eddf874020b8f67b9c04ba2d62c5fd9907/docs/design/ux-canvas/signoff.md) · [Canvas-to-app decisions](https://github.com/its-everdred/open-game-maker/blob/b87c84eddf874020b8f67b9c04ba2d62c5fd9907/docs/design/ux-canvas/gaps.md)

The compiled app uses the real `/all` route with synthetic games, identities, and access and version responses. The tracked canvas export omits the Goblin Cellar cover referenced by four artboards. Their Goblin cover is blank. The app fixture uses tracked Goblin artwork and the other available canvas covers. The cover, fixture metadata, and approved Prod layouts contribute to the visual differences. [Export README](https://github.com/its-everdred/open-game-maker/blob/b87c84eddf874020b8f67b9c04ba2d62c5fd9907/docs/design/ux-canvas/README.md)

| Comparison | App view | Review notes |
| --- | --- | --- |
| [Games](Games-390x844-parity.png) | Closed portrait library | The first sign-off chose Prod’s one-cover-per-row list. |
| [GamesOpen](GamesOpen-390x844-parity.png) | Creator opens Blobs VS Blocks | Both views use the same triangle and pencil, with the green and amber bottom shadows from Glass. Play, Edit, and the cog are 132 × 50, 132 × 50, and 50 × 50 px. The app row sits 8 px lower. |
| [GamesOpenPlayer](GamesOpenPlayer-390x844-parity.png) | Player opens Blobs VS Blocks | Play is a 334 × 50 px icon button with the green Glass bottom shadow in both views. It sits 8 px lower in the app. |
| [AccessEntry](AccessEntry-390x844-parity.png) | Creator opens the settings cog | Activity, Versions, Access, and Settings appear in the approved #2041 settings family. |
| [Versions](Versions-390x844-parity.png) | Creator opens Versions from the cog | The live version and release controls use the #2041 settings family. |
| [Access](Access-390x844-parity.png) | Creator opens Access from the cog | Owner information and per-user Hide, Play, and Edit controls use the #2041 settings family. |
| [GamesLandscape](GamesLandscape-844x390-parity.png) | Creator opens Goblin Cellar | Seven tags wrap into three rows without horizontal overflow. Play and Edit use the signed canvas icons. All three actions match the canvas dimensions and sit 29 px lower in the Prod rail. |
| [AccessLandscape](AccessLandscape-844x390-parity.png) | Creator opens Access from the cog | #2041 puts the access controls in the selected game rail. |

The two-column Kanban belongs to the shared Activity view in #2584 and #2598. The Games cog uses that Activity surface.

## Needs Kevin

- Review the Round 3 comparisons. The first sign-off chose Prod.
- Confirm the opened game cover crop and tap behavior. The app retains the current library cover behavior while this choice is open. [Approved settings](https://github.com/its-everdred/open-game-maker/issues/2041)
