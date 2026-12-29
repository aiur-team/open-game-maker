---
name: gm-qa-mobile
description: Load before calling a game or app change done that players touch on a phone. Checks typing and on-screen controls on a real Android phone (emulator, Chrome, Google's keyboard). Always for anything players type.
---

# Phone checks on a real Android

Browser phone emulation has no on-screen keyboard. This runs a real Android 16 phone, headless, and taps it like a finger.
Use it before you call a change done when players touch it on a phone; for a text box, always.

It runs on the host that holds the QA sign-in, with `/dev/kvm`, `ffmpeg`, `curl` and `unzip`. A worker without that asks the
Executor to run it.

```bash
qa="node skills/gm-qa-mobile/scripts/qa-mobile.mjs"
$qa setup                  # once: 2.3 GB from Google, checksums verified, 12 GB of disk
$qa start                  # 1 to 7 minutes, by how busy the host is
$qa run goblin-cellar      # the whole walk, upright and sideways, 10 to 20 minutes
$qa stop                   # always, when done
```

## The walk

`run <game>` signs in a QA account, opens the game by its slug on the QA app address and prints one line per check, with its
screenshot: `pass`, `fail` or `inconclusive`. It exits 0 when all pass, 1 on a failure and 2 when something was not proved.

- **Typing:** the keyboard opens on a tap, the box stays in sight above it, a mistake can be deleted and corrected, a
  suggestion replaces the word, Back and a tap open the keyboard again, Enter hands the text to the game.
- **Controls:** the stick each way, then every button. A control passes when the picture changes much more than it does at
  rest. A button with nothing to act on is `inconclusive`: look at its screenshots, or test it by hand where it matters.

A game that asks for text needs an entry in `scripts/games.mjs`: how to reach the box, and how to read it. Every other game
gets the control walk without one. `restorebound` starts a new game over the QA account's save. A private game needs
`--role` with an account that may open it, and its details stay out of this repository.

## By hand

```bash
node ops/bin/ogm-qa-signin --role maker --out <file>    # prints no cookie; delete the file afterwards
$qa open "$(ops/bin/ogm-qa-origin)/g/<game id>?mode=play" --auth <file>
$qa screenshot shot.png           # places are this picture's pixels
$qa rotate landscape
$qa tap 360 880                   # a third number holds the finger down, in milliseconds
$qa swipe 148 1404 240 1404 2000  # hold the stick
$qa keyboard-visible              # the keyboard's top edge; exit 1 when it is closed
$qa type jhon
$qa suggest                       # the words above the keys; `suggest John` taps one
$qa key delete enter
$qa eval --game 'state.name'      # read the game; without --game, the app's page
```

Keys are tapped where the keyboard itself reports them. **Never use `adb shell input text` for a typing test**: it skips the
keyboard, so it proves nothing. Tap a box where a player would, in its middle: that also shows where the cursor lands.

## Limits

- **It is not an iPhone.** Safari and the iPhone keyboard stay untested: say so in the report.
- It draws without a graphics card, at 1 to 15 frames a second. Never judge speed or smoothness here, and repeat a missed
  press with 300 ms before you call it a fault.
- It takes up to 6 GB in `ogm-heavy.slice` and does not start with less than 13 GB available, so that 8 GB stay free.
- One phone at a time, for one check at a time.

Start with the preferred tools for [QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools).
