# Shared Asset Browser review

These comparisons use the approved Wave 3 export at `b87c84eddf874020b8f67b9c04ba2d62c5fd9907`, canvas `1797062506-120d`, and the implementation through `f763828e9e07582a599a79921efdccf852870d9b`. Chromium loaded the exported artboards and the real app routes through loopback servers. App fixtures use the export's asset names and preview art. The right panel is the absolute pixel difference at the original viewport size. [Approved export](https://github.com/its-everdred/open-game-maker/pull/2603) · [Design approval](https://github.com/its-everdred/open-game-maker/issues/2538#issuecomment-7648263969)

| State | Evidence | Browser check |
| --- | --- | --- |
| Catalogue, 390 × 844 | [Category art A](catalogue-phone.jpg) | The browser fills the canvas frame from y=142. The Visual card uses four distinct images. |
| Catalogue with game scope, 1440 × 900 | [Allowed category art](catalogue-desktop.jpg) | The browser matches the 14 px side insets and 104 px top offset. The Allowed filter can show fewer examples when the game has fewer asset types. |
| New Game Assets, 390 × 844 | [Pixel-art families](new-game-assets.jpg) | The Assets step enters the style family and displays the shared breadcrumbs and filters. The wizard shell comes from the current New Game flow. |
| New Game review, 390 × 844 | [Selection and note](selection-review.jpg) | Two selected cards appear in a single grid. The popup dims the entire screen. Removing a vote leaves the note available. Clearing the selection reveals Send, which stages reviews for Talk. |
| Game allowed assets, 390 × 844 | [Dusk Helm monsters](game-allowlist.jpg) | The browser starts at y=80, keeps the game scope, and shows green reviews on allowed cards. The app retains its Asset scope, Menu, licensing and Details controls. |
| Catalogue Chiptune, 390 × 844 | [Albums and waveforms](catalogue-sound.jpg) | The audio path uses the same breadcrumb, sort and filter controls. Track previews use local fixture audio and cached waveform metadata. |
| Catalogue, 844 × 390, 820 × 1180, 1180 × 820 | [Responsive selection bar](responsive-selection.jpg) | The frame has no horizontal overflow. The 304 × 44 compact bar and 392 × 52 wide bar stay inside their viewports. |

The Editor and chat integration tests exercise a return to the original slot, permission and rig checks, and transfer of selected IDs to a draft. The full Editor and chat scenes need an authenticated fixture with the game frame and its asset library for a visual comparison. The broader New Game wizard chrome has its own design approval. The app parity registry currently covers the earlier New Game Genre artboard. These comparisons use the approved Asset Browser export directly.
