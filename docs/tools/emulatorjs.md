# EmulatorJS

Browser emulation for games shipped as ROMs ([EmulatorJS](https://emulatorjs.org/)); House of Loki runs its mGBA core.

Read this before any ticket that touches an emulated game. Before your PR, add what you learned to **Learnings**.

## Conventions

- Debug builds of the cores: `EJS_DEBUG_XX: true`; older cores: `EJS_forceLegacyCores`.

## Learnings

- 2026-12-08: garbled GBA audio was not a missing emulator (mGBA was already in use); investigate core build and audio
  settings first (Open-Games OG #1555).
- 2026-12-11: On landscape touch devices, size the picture between the resting sticks and above the compact action row
  when that is larger than the full-width fit. Some Chromium mobile profiles report CSS-sized device-pixel boxes;
  derive the mGBA canvas size from its CSS bounds and device-pixel ratio instead (Open-Games #1519).
