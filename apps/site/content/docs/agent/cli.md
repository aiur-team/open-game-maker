---
title: CLI reference
summary: Every gm command and its flags.
section: Reference
order: 1
kicker: Reference
---
Every command takes `--json` for machine output. Exit codes: 0 ok, 1 a check failed, 2 refused or bad usage, 3 timed out, 4 became moot. A refusal prints one line, `<cause>. Try: <suggestion>`.

{{cli}}

`gm replay <file> [--dist <build directory>]` replays a version 1 deterministic session against a local game build and checks each recorded state keyframe. The replay file must contain at least one keyframe and be marked replayable. By default, the build is read from a `dist/` directory beside the replay file.

`gm qa play-check <game> --out <dir>` writes the captured session to `<dir>/session.replay.json` and verifies it when the game declares deterministic replay support. Use `--mode <id>` to check a specific declared mode and repeat once per mode. Add `--require-replay` to fail if capture is unavailable, replay support is skipped, or no keyframe matches. Replay a captured file with `gm replay <dir>/session.replay.json --dist <game build directory>`.

`gm qa review-play <url> --storage-state <qa-state> --json` checks the exact review URL in iPhone-size WebKit for 60 seconds, fails a `scenario=` link that did not start its scenario or a `snapshot=` link that did not land at its moment, and reports crashes and available memory estimates.

On the API host, create dedicated review storage with `ops/bin/ogm-qa-signin --role qa --out <qa-state>`. Add `--require-qa` to `gm qa review-play` to verify the read-only QA role and refresh expired storage on the configured QA origin.
