---
name: gm-qa-slow-phone
description: Check that a built game's title does not wait for sounds, music or video on a slow phone, and count what it downloads first. Use before a change that adds files, sounds or art to the first screen, and when a first visit feels slow.
---

# Slow-phone download check

A slow first visit costs players before they see the game. The clock check (`ogm-qa-phone-performance`) varies with the
load on the machine and does not say which files cost the time. This check asks two questions that do not vary: which
kinds of file does the title wait for, and how many bytes arrive before it?

## Command

```sh
gm qa slow-phone <built game dir> [--good <dir>] [--budget <MB>]
```

- `<built game dir>`: the folder with `index.html` (for example `games/blobs/dist`). Build the game first.
- `--good <dir>`: an earlier build that was fine. The check fails when this build is more than 10 % larger.
- `--budget <MB>`: fails when the total is over this many decimal megabytes (1 MB = 1,000,000 bytes).

## What it does

1. It opens the build cold in the app shell at phone size (390x844) and notes when the title can be used: the loading
   screen is gone and the first control of the first mode in `gm.manifest.json` (for example `Play`) takes a tap, as in
   `gm qa playtest`. A game that lists no taps is ready when the loading screen is gone.
2. It opens the build again for each of sounds (with voices), music and video that step 1 saw, and never answers a
   request for that kind. The hold ends 10 s after the time the title needed in step 1.
3. The title waits for a kind when it is 5 s or more late, or does not open. A waiting title is late by the whole hold
   and any other title by nothing, so a busy machine does not change the answer.

The check stops with an error if the browser received a file that it should hold, or if nothing was held.

## Results

| Line | Meaning |
| --- | --- |
| `sounds`, `music`, `video` | `load in the background` (fine), `the title waits for them` (fail) or `not requested` (not tested). |
| `total` | Bytes and files finished before the loading screen closes, each at its `.br` size when it has one. |
| `slow 4G estimate` | Time for those bytes at 1.6 Mbit/s with 150 ms round trips (one for the page, then six files at a time). |
| `largest` | The ten largest files, with the asset names from `assets/cache-plan.json` or `assets/manifest.json` when known. |
| `uncompressed` | Text, wasm, data, wav and similar files sent without a `.br` beside them. Compress these first. |
| `other screen size` | Files for a desktop or tablet tier, or a wide image (1200w and up), loaded on a phone. |
| `vs --good` | Change in bytes and percent, then the files added or grown, biggest first. |
| `fail:` | The title waits for the named files, or the total is over `--budget` or more than 10 % over `--good`. |

Exit 0 on pass, 1 on fail or when nothing was counted (an error on stderr, no report), 2 on a bad argument or an unbuilt
directory. Page errors are printed as notes on stderr and do not change the result.

To fix a wait, start the title without the files and load them after it shows, or start the load and do not `await` it.

## Run time

One cold load, one more for each kind the build asks for, and one for `--good`. A kind that the title waits for adds
about 10 s. The check waits its turn for a browser slot, so it is safe next to other browser QA checks.

## Limits

- **Pictures are not held.** A build does not say which pictures its title shows, so the check cannot tell a needed one.
  Look for them in `largest`.
- The app downloads four files at a time. Early sounds that take all four in front of a file the title needs are a wait
  too, and only the held files are named, with the number behind them.
- Without a cache plan, music cannot be told from sounds, and all audio counts as sounds.
- `total` includes background downloads that finish in time: here a file arrives at once. It shows growth, not waits.
- The estimate is a model from bytes and file count. Compare estimates with each other, not with a stopwatch.
- It does not see processor work after the download (parsing, decoding, the first frame). The clock check does.
- Other-screen-size detection uses tiers in the asset manifest and names such as `desktop` or `2048w`.

## Other skills and tools

Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool:
[Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm qa slow-phone`.
