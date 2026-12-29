---
name: gm-playtest
description: Use before any Play link reaches the creator and on every ticket that delivers something playable (role:gameplay, role:qa, a first playable, a playable slice, a phase:build or phase:polish round of gameplay, a vertical slice). Defines what each playable rung must prove, runs the playtest pass (every mode, real input, first-30-seconds read, the feel, fairness and frame-rate lens, judged against the thresholds gm-game-feel, gm-combat, gm-progression and gm-performance own) and writes the notes the prototype review is built from.
---

# Playtest a playable build

A playable round is judged by playing it, not by its tests. This skill is the playtest itself; the neighbours own the
rest, so link them, never restate them:

| Need | Skill |
|---|---|
| Post the round, Play link, Works now / Known limitations, option counts | `gm-design-review` |
| Visual gates, stills at the four sizes, sheets, matching a target | `gm-verify` (`gm-dream-loop`, `gm-reference-qa` for scored looks and 3D assets) |
| Hosted build, journeys, rooms, `gm qa look` | `gm-qa` |
| Build and tune the feel, and its numbers: hit feedback, controls, juice | `gm-game-feel`, `gm-input` |
| Attacks, hurtboxes, player-favoring bias, encounters | `gm-combat` |
| Waves, pick-one-of-three drafts, last-stand grace, adaptive assist, heat meters | `gm-progression` cards |
| Frame pacing, warm-up, pools, quality tiers | `gm-performance` (`gm perf --frames`), `gm-game-feel` "Keep the frame rate" |
| Which rung a feature is on and what it is judged against | `../gm-new-game/references/prototype-ladder.md` |

## What each playable rung must prove

| Rung (where) | Proves | Bar |
|---|---|---|
| Greybox slice (`phase:prototype`, canvas) | one question: is the core verb readable and fun | placeholder shapes allowed; one scenario; real input |
| First playable (first `phase:build` round of a game) | the core loop end to end: start, act, feedback, win or fail, restart | game codebase, phone and desktop input, boots into a scenario, no menus needed |
| Playable slice (ladder stage 4) | one feature looks and sounds like its approved clip | final look and sound for that feature; scenarios for each moment; every mode it touches |
| Iteration variant (ladder stage 5, `phase:polish`) | which value of one knob feels best | each variant a URL knob on the same slice |
| Vertical slice (game milestone) | the game can be built at shipping quality | one 3–10 minute segment at final art, audio, UI, onboarding and phone frame rate; every applicable feel row passes |

A greybox proves it is fun; a vertical slice proves it can be built (Tim Cain's production stages). Call a build a
vertical slice only when the feel checklist and the frame check pass on the phone profile.
Automated fun or visual scores are advisory: they never block a usable, safe game, and nothing must be beaten before
it is shared (spec v0.4).

## The playtest pass (before every Play link)

1. **Gates green:** `gm build`, `gm check`, `gm test` (details: `gm-verify`).
2. **Every mode:** `gm qa playtest <game dir> --all-modes --seed 1` plays each mode in `gm.manifest.json` with a
   seeded bot at four touch sizes. Open `playtest.json` and the stills of every mode and size; any failure line
   blocks the round (Kevin, 2026-11-17: every mode played and judged at checkpoints). Replay a failure with the same
   seed after the fix.
3. **The scenario opens:** for each scenario the round links, `gm look shell --dist <game>/dist --scenario <name>
   --out <dir> --mp4` and look at the first frame: the stated state, player view, no title, menu or debug overlay.
   `gm qa playtest <game dir> --scenario <name>` plays the bot from that scenario instead of a mode's taps.
4. **Play it as a first-time player** at phone size with real input (`gm qa drive --journey` for each flow edge the
   change touches; `journey.mp4`). Write what you expected and what happened, not what the code intends:
   - within 30 s a new player can act without reading text;
   - every input gets a visible and audible response on the next simulation tick;
   - the first failure is understood (what hit me, from where) and restart takes one input;
   - nothing takes control away for a routine event (checklist section 5);
   - fairness holds on narrow and wide screens: encounters, threat cues, aiming and puzzles read at 390x844 and
     844x390, not only the menus.
5. **Feel lens:** answer every applicable question in `references/feel-checklist.md` pass, fail or unchecked, each
   with its evidence and measured against the threshold its owning skill gives: `gm qa playtest <game dir>
   --scenario <name> --probe feel` for input latency and hit-stop frames under real input, `gm run --frame bare
   --viewport phone --scenario <name> --inputs <file> --probe-trace 4s` for exact frame windows per tick (`probe-trace.csv`), a
   frame-stepped clip (`--record 4s --record-fps 60 --timeline <t>:<t+0.4>:0.0167`, `gm-game-feel` "Verify by
   frames") for the picture, the tunables file for values. A question that does not apply says why.
6. **Frame check:** `gm perf --device iphone13 --cpu 4` for load and budgets, then frame pacing on the scenario with
   `gm perf --frames --scenario <name> --cpu 4` from the game directory (exit 3 means the host stayed loaded: report
   unchecked). Headless numbers compare builds on one host; they are never iPhone numbers.
   Frame pacing with no measurement is `unchecked`, never pass.
7. **Write the notes** (below) and build Works now and Known limitations from them: only what you played in this
   build; a limitation met in the first minute is always listed (`gm-design-review`).
8. **After publish:** `gm-qa` on the hosted build. iPhone Safari and sound stay unchecked until a real phone or the
   creator played them (Kevin, 2026-11-29: "working" means it boots on iPhone Safari as the owner).

## A game's own playtest bot

A game that plays itself (a review link that runs the bot, seeded balance runs) builds its bot on `@gm/sdk/playtest`:
`createSight` (only what the screen shows, the seen memory and the frontier to explore), `createThumbStick`,
`createTapper`, `createChargeHold` and `createReactionQueue` (a 200-320 ms delay before acting on a telegraph), and
`playRun` with `compareRuns` and `formatComparison` for seeded runs through the game's own `advance` and the on/off
table. Only the policy (when to heal, block, fight, explore) lives in the game.

## Playtest notes

Put this in the workpad and attach it to the round (the clip and stills it cites are committed or uploaded):

```md
## Playtest <short sha> scenario=<name> seed=<n>
Modes: solo pass, versus pass, co-op FAIL (stuck after a drop: shots/playtest/coop-phone-12s.png)
First 30 s: acted at 4 s without text; first death unclear (no source indicator)
Feel: 11 pass, 2 fail (heavy hit has no hit-stop; no pickup pitch rise), 4 unchecked, 6 n/a
Frames: load 2.8 s; pacing unchecked
Worst defect: stuck state in co-op after a drop
```

Write a problem down so that somebody else can see it: build, device, input, mode, place, changed settings, steps. Repeat it from a
clean start as well as from the shortcut scenario; some bugs live only in the shortcut. "4 of 10 gave up at the bridge"
counts only the players who got to the bridge (ideas from `playtesting` in ndragun92/gamedev-craft, MIT).

A whole game instead of one round: [whole-game audit](references/whole-game-audit.md).

## Fix order

Fix the worst defect first, replay the same seed, then the next: crash or stuck state, then unreadable or unfair
(can't see what hit you, death not understood), then missing feedback, then feel tuning, then polish. Fix as soon as
the problem and its fix are clear (the RITE method), and keep the build playable between fixes.

## Tuning and variants

- Every feel value lives in the game's tunables (`src/tunables.ts`, `gm-input`), never as a literal inside a system,
  so a polish round can expose it as a URL knob (`?scenario=sandbox&hitstop=heavy`) and offer variants
  (`prototype-ladder.md` stage 5; option count: `gm-design-review`).
- Feel questions go to the creator only as playable variants (`gm decide --playable <id>=<scenario query>
  --choice-kind gameplay`), never as words. Engineering values with no player-visible choice are yours.
- Player-favoring rules (checklist section 4) stay hidden from the player but are listed in the playtest notes and
  the PR, and any that change versus play between humans is a creator decision first
  (`../gm-core/references/decision-inventory.md`).

## Never

- "Feels good", "smooth" or "satisfying" without a clip and the checklist rows behind it.
- A debug view, free camera or cheat overlay in a scenario sent as evidence.
- Touching functional controls to tidy a playable round (preference `preserve-functional-controls`).
- A Play link whose scenario you did not open in this build.

## Other skills and tools
This skill's tools, preferred first: [external-resources.md § QA and capture](../gm-core/references/external-resources.md#qa-and-capture).
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm build`, `gm check`, `gm perf`, `gm qa drive`, `gm qa look`, `gm qa playtest`, `gm test`.
