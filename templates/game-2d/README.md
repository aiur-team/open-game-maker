# 2D game template

Grey-box Phaser 4 scaffold for games created by Open Game Maker. Its file layout follows the names used by `phaserjs/template-vite-ts`; all implementation in this directory is original.

The simulation in `src/state.ts` is plain deterministic data. Phaser scenes only project that state into rectangles, and the SDK clock owns every update and render pass.

Run `pnpm test` for the Node simulation, `pnpm test:browser` for the Chromium boot proof, and `GM_VERIFY_SOFTWARE_GL=1 pnpm test:browser` for the SwiftShader path.

For a fixed-resolution pixel-art canvas, use `fitIntegerPixels` from `@gm/sdk` with its logical width and height. Put the canvas in a dedicated sized container; the helper centres it there. The callback receives the integer device-pixel scale: redraw the scene at that scale after every callback, since resizing the backing store resets the canvas context. Dispose the returned handle when unmounting. A box too small for one device pixel per logical pixel hides the canvas and reports scale zero until it fits.
