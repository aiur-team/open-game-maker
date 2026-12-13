# OGM Player for libretro

Build the Linux core from the handheld runtime package directory with CMake 3.25 or newer.

```sh
cmake -S libretro -B build/libretro-x86 -DCMAKE_BUILD_TYPE=Release
cmake --build build/libretro-x86 --parallel 2
```

Pass `build/libretro-x86/ogm_libretro.so` to a libretro frontend with a single-file JavaScript bundle as content.
The frontend gets 640 × 480 XRGB8888 video at 60 ticks per second and supplies one standard RetroPad. Button positions
follow the physical W3C layout used by OGM replays. The core supports content unload, reload and reset.

For armhf, configure a separate build using `cmake/toolchain-miyoo.cmake` and the pinned toolchain from
`scripts/fetch-toolchain.sh`. For aarch64, use `libretro/cmake/toolchain-aarch64.cmake` with an
`aarch64-linux-gnu-gcc` toolchain. Set `-DBUILD_TESTING=OFF` for either cross build.

## Conformance

An opt-in test build enables the existing synthetic framebuffer calls so the same dot-chase fixture runs in
`ogmrt` and through the frontend ABI.

```sh
cmake -S libretro -B build/libretro-conformance -DCMAKE_BUILD_TYPE=Release -DOGM_LIBRETRO_TEST_API=ON
cmake --build build/libretro-conformance --parallel 2
ctest --test-dir build/libretro-conformance --output-on-failure
```

`ogm-retro-run` accepts an optional OGMR v1 replay. Its tick numbers are zero based. An OGMR input outside the 16
RetroPad buttons is rejected.

```sh
node scripts/replay.mjs txt2bin test/fixtures/dot-chase.replay.txt build/libretro-conformance/dot-chase.ogmr
build/libretro-conformance/ogm-retro-run build/libretro-conformance/ogm_libretro.so \
  test/fixtures/dot-chase.js --replay build/libretro-conformance/dot-chase.ogmr \
  --ticks 300 --dump 299:build/libretro-conformance/frame.png
```

The RetroArch check uses null drivers, a private save directory and a 300-frame screenshot. Install RetroArch and
FFmpeg on the test host before running that case. CTest records a skip when either executable is absent.

The ABI header is the MIT-licensed `libretro.h` from RetroArch v1.18.0, Git blob
`d9e7658b48fc3bb9fad90d8600ac3f6ab9f6d63d`. [Source](https://github.com/libretro/RetroArch/blob/v1.18.0/libretro-common/include/libretro.h)
