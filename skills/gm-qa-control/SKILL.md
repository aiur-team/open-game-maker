---
name: gm-qa-control
description: Load when a QA check is red. Rerun it on the last known good build before blaming the game, to tell real build regressions from broken checks or a busy machine.
---

# Control run for QA checks

A check that fails on the last known good build too is not proof the new build broke. Wrap any QA check with `gm qa control` so a red run is checked against the last good build before blaming the game.

## Command

```bash
gm qa control --build <new> --good <last good> [--bad <known broken>] -- <check command with {build}>
```

Every `{build}` in the command after `--` is replaced with the build under test. Examples:

```bash
gm qa control --build games/blobs-new --good games/blobs-good -- gm qa playtest {build} --all-modes
gm qa control --build <new-url> --good <good-url> -- gm qa open --url {build}
gm qa control --build <new> --good <good> --bad <known-broken> -- <check with {build}>
```

## Results

| New build | Good build | Exit | Result |
| --- | --- | --- | --- |
| passes | not run | `0` | `pass` |
| fails | passes | `1` | `fail`: the build is at fault |
| fails | fails | `75` | `inconclusive`: the check or the machine is at fault |

- `--bad <known broken>` runs the check on a build known to be broken. If that passes, the check proves nothing and `gm qa control` exits `1` (failure of the check).
- Exit `75` or a timeout (`3` or `124`) from the check itself stays `inconclusive` (exit `75`) without blaming the build.
- The report (text or `--json`) always includes the machine's load average and the logs of every run that executed.

## Run time

- A green check costs nothing extra (one run of the check, on `--build`).
- A red check costs one more run of the same check (on `--good`).
- Passing `--bad` adds one run on the known-broken build when the run is not already inconclusive.

## Limits

- If both `--build` and `--good` share a real fault, the result is `inconclusive` (exit `75`) too, so a person still reads both logs.
- Without `--bad`, a check that always exits `0` will still report `pass`.
- A check must accept a build path or URL through `{build}` and exit `0` only on pass, `75` on host trouble, or `3` / `124` on timeout.

Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
