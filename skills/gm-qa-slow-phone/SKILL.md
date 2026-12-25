---
name: gm-qa-slow-phone
description: Count what a built game downloads before its title can be used, and estimate it on a slow phone connection. Use before a change that adds files, sounds or art to the first screen, and when a first visit feels slow.
---

# Slow-phone download check

A slow first visit costs players before they see the game. The clock check (`ogm-qa-phone-performance`) varies with the
load on the machine and does not say which files cost the time. This check counts bytes, which do not vary.

## Command

```sh
gm qa slow-phone <built game dir> [--good <dir>] [--budget <MB>]
```

- `<built game dir>`: the folder with `index.html` (for example `games/blobs/dist`). Build the game first.
- `--good <dir>`: an earlier build that was fine. The check fails when this build is more than 10 % larger.
- `--budget <MB>`: fails when the total is over this many decimal megabytes (1 MB = 1,000,000 bytes).

It opens the build cold in the app shell at phone size (390x844), lists every file that finished before the loading
screen closed, and counts each at its compressed size: the `.br` file beside it when there is one, otherwise the file.

## Results

| Line | Meaning |
| --- | --- |
| `total` | Bytes and files finished before the title opens. |
| `slow 4G estimate` | Time for those bytes at 1.6 Mbit/s with 150 ms round trips (one for the page, then six files at a time). |
| `largest` | The ten largest files, with the asset names from `assets/cache-plan.json` or `assets/manifest.json` when known. |
| `uncompressed` | Text, wasm, data, wav and similar files sent without a `.br` beside them. Compress these first. |
| `other screen size` | Files for a desktop or tablet tier, or a wide image (1200w and up), loaded on a phone. |
| `vs --good` | Change in bytes and percent, then the files added or grown, biggest first. |
| `fail:` | Over `--budget`, or more than 10 % over `--good`. |

Exit 0 on pass, 1 on fail or when nothing was counted (an error on stderr, no report), 2 on a bad argument or an unbuilt
directory. Page errors are printed as notes on stderr and do not change the result.

## Run time

One cold load per build, with `--good` two. Expect about as long as the game takes to open in a headless browser; the
runner stops after 5 minutes. It waits its turn for a browser slot, so it is safe next to other browser QA checks.

## Limits

- It does not see processor work after the download (parsing, decoding, building the first frame). Keep the clock check
  for that.
- The estimate is a model from bytes and file count, not a measured time on a phone. Compare estimates with each other,
  not with a stopwatch.
- It counts files that finished before the loading screen closed. A download that the game starts in the background while
  it still draws its first frame is counted too: here a file arrives at once, on a slow phone it may not hold up the title.
  To keep sounds out of the count, load them after the title shows.
- A change under 10 % passes `--good`. Set a `--budget` to catch smaller steps.
- Other-screen-size detection uses tiers in the asset manifest and names such as `desktop` or `2048w`. A file with
  neither is not flagged.
- A `--budget` is only as good as the number chosen: use today's total, then lower it with each improvement.

## Other skills and tools

Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool:
[Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm qa slow-phone`.
