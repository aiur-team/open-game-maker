# House of Loki: portable gap note

Native Game Boy Advance game (C++ on Butano) by Kevin's brother Adam, hosted privately with family permission
(`RIGHTS.md:3`). OGM wraps the ROM in EmulatorJS 4.2.3 with the mGBA libretro core in WASM.

## Today

| Area | Finding | Evidence |
|---|---|---|
| Source | 1,125 hashed files; `scripts/build-rom.sh` builds `HouseOfLoki.gba` (Wonderful/BlocksDS, mmutil) | `source.json`, `README.md:3-34` |
| Wrapper | EmulatorJS patched at stage time: direct core load, its own input off, `audio_sync=false`, in-memory FS | `scripts/stage-runtime.mjs:44-77`, `src/main.ts:105-143` |
| Render | RetroArch Emscripten on WebGL; fixed 240×160, whole-pixel scale; 140 px touch row on coarse pointers | `gm.manifest.json` `presentation`, `src/viewport.ts:9-16` |
| Input | a, b, l, r, start, select, d-pad, `move`; SDK frames → libretro joypad; Start → host pause | `gm.manifest.json:19-92,124-135`, `src/keypad.ts:4-41`, `src/host-input.ts:15-18` |
| Saves | 32 KB battery SRAM (base64) as the SDK save; polled each second; restored before boot | `src/game.ts:25,47-50,86-87`, `src/main.ts:120-137` |
| Net | Single player, stub hooks | `src/game.ts:88` |
| Build | Static; needs `OGM_BLOB_ROOT`; core fetched with `fetch()` so http only | `scripts/stage-runtime.mjs:9,64` |
| Rights | Music source not yet identified | `RIGHTS.md` |

## Needs

**mini (S, MVP), PGS-20:** the portable form is the ROM, not the web wrapper.
- `portable.kind: "rom"`, `portable.rom: { system: "gba", file: "HouseOfLoki.gba", sram: "srm" }`, targets all
  profiles.
- Export ships the `.gba` plus the current save converted from the SDK base64 SRAM to a raw 32 KB `.srm`; sync converts
  back. Onion-class firmware runs GBA through gpSP/mGBA; the architecture doc owns where the files land.
- Input, scores and text: none needed (no scores; ROM's own controls; Start is the GBA Start inside the emulator —
  the device's Menu button is the system menu).
- Keep the export private until the music source in `RIGHTS.md` is identified (open question).

**deck / handheld-android / handheld-linux (S):** same ROM passthrough to the platform's GBA emulator, or the existing
web build in the host (1280×800 gives 5× = 1200×800).
