---
name: gm-qa
description: Use to QA a game build like a player before calling it done, after a publish, or when a creator says something "doesn't work on my phone" or "online is broken". Hosted runs with real input, journeys, the seeded bot in every mode, the signed-in app on iPhone WebKit, a real Android phone, two-account matches, one input alone, the first download, and the control run for a red check.
---

# QA a build like a player

`gm-verify` checks a local build through test hooks. The qa commands play the build the creator plays, with real
keyboard, mouse and touch input and no hooks. Open the page for the check you need:

| When | Page |
| --- | --- |
| writing or running a journey, solo or in a room | [journeys](references/journeys.md) |
| before a Play link: every mode with the seeded bot; a call that stops the sound; the same account on two devices; old saves on a new build | [every-mode](references/every-mode.md) |
| after a publish, or a local build in the real signed-in app: iPhone WebKit, play-check, loading bar | [real-path](references/real-path.md) |
| players type, or touch controls on a phone | [android](references/android.md) |
| a full online match between two accounts, also from another machine | [two-accounts](references/two-accounts.md) |
| inputs, menus or the title changed: is there a screen where the keyboard alone, or touch alone, does nothing? | [one-input](references/one-input.md) |
| files were added to the first screen, or a first visit feels slow | [first-download](references/first-download.md) |
| a check is red: is it the build, the check or the machine? | [control-run](references/control-run.md) |

## The hosted run

The build is at `https://<games-host>:10000/g/<game>/<build>/`. Every command writes into one run directory (`--out`,
default `shots/qa`), so `gm qa look` sees the whole run.

1. `gm qa open --url <build>` boots phone and desktop. Read `open-phone.png` and `open-desktop.png` before going on.
2. `gm qa drive --url <build> --journey <solo>.json` plays one solo journey, with `journey.mp4` and `journey.gif`.
3. `gm qa room --url <build> --journey <room>.json --clients 2 --storage-states <host>,<guest>` plays a room.
4. `gm qa look` writes `look/requests.json` (at most 6 images a request) from every expect that carries `look` and
   every rule in `design/feedback.json`. Open each request's images and answer each id in `look/answers.json` with
   `{"pass": true|false, "note": "..."}`, worst defect in the note. Never answer a still you did not open.
5. `gm qa look --report` writes `qa-report.md`. It passes only when every step passed and every look was answered yes.
   An unanswered look, a still that changed after its answer, or a missing clip is `unchecked`, not a pass.

The Executor runs all of it on a game's newest build with
`ops/bin/ogm-qa <slug> --storage-states <host-state>,<guest-state>` on the host.

## Your own script with a swapped-in build

The shared helpers block service workers. A script of your own that answers a site's files from a local build with
Playwright's `route()` can test the old app without saying so (#4837), so it must do both:

1. Open the context with `serviceWorkers: 'block'`. The site's service worker answers from its own copy, past `route()`,
   from the second page load on.
2. Before the first check, stop with an error unless the page runs your build: its `script[src]` names must match those
   in your build's `index.html`.

## Exit codes

| Exit | Means |
| --- | --- |
| 0 | passed |
| 1 | failed, or `unchecked` in `gm qa look --report` |
| 2 | wrong arguments or an unbuilt game; in the Android walk: something was not proved |
| 3 | out of time; in `gm perf --frames`: the host stayed loaded. Unchecked, not a pass |
| 75 | nothing proved: a host problem, or the check could not do its work. Never a game failure; run it again |

## Before reporting

- Name the worst visible defect first, from the stills and the clip, not from the step list. Use `gm-playtest`'s
  playtest-notes block, so hosted QA and the local playtest share one report format.
- Say what was not checked. A room run proves rooms between browsers on one host, not WAN latency or a real phone.
- After a publish that changes what the creator can do or see, the build's prototype review must be raised with
  this hosted build's play link and the run's clip, and its works and limitation lines must hold on the hosted
  build (`../gm-core/references/decision-inventory.md`). None raised is a fail line: raise it, or tell the Executor.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
