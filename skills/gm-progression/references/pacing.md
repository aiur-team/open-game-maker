# Pacing

Pacing is the order and spacing of feelings. A level of intensity held constant becomes the new baseline and stops
being felt, so every system that raises pressure also owns a way down.

## The emotional ladder

Each rung is one beat of the beat table in SKILL.md: learn, practise, test, clear, choose, then the next rung starts
a little harder than the last one started and ends harder than the last one ended (a sawtooth, see
[difficulty](difficulty.md)). Name the feeling first, then the mechanic event that causes it, then the number that
shows it happened. A beat without a measurable signal is a wish.

| Loop | Length | Ladder unit | Typical reward |
|---|---|---|---|
| Core (`flow.md` core loop) | seconds | one action and its feedback | feedback only (`gm-game-feel`) |
| Session | 1-5 minutes on a phone | a wave, a room, a level | pick one of three, currency, a clear |
| Meta | across sessions | a run, a world | unlocks, new options in the pool, a new mode |

## Interest curve and director states

- Jesse Schell's interest curve (*The Art of Game Design*): open with a hook, then rising peaks and valleys, a climax,
  and a short resolution. Each valley is lower than the peak before it but higher than the one before that.
- Valve's Left 4 Dead director (Michael Booth, GDC 2009) runs four states: **build up** (full threat population until
  intensity crosses a peak threshold), **sustain peak** (3-5 s, so the climax plays out), **peak fade** (minimal
  threats until intensity decays and the fight resolves), **relax** (until the players travel far enough or a timer
  ends), then build up again. Booth's slides give no thresholds; reverse-engineered L4D2 values hold intensity 5 s
  after an event, then decay it to zero over 30 s. The `wave-director` card implements these states with ranges.
- One release beat for every one to three tension beats (`gm-combat` encounters). Clearing the screen with an
  upgrade is the release; it should be earned and brief, then the next build starts.

## One idea at a time (kishōtenketsu)

Koichi Hayashida's structure for Super Mario 3D Land levels: **introduce** a mechanic in a safe place, **develop**
it with failure possible, **twist** it (combine it, flip it, add time pressure), **conclude** with a final test, then
retire it. Game Maker's Toolkit's breakdown of Super Mario 3D World shows a mechanic taught, developed, twisted and
dropped in about five minutes. Use it for any new enemy, rule, tile or upgrade: never test an idea in the same beat
that introduces it.

## Onboarding

- The first screen after Play is playable within 10 s; the first correct action of the core verb happens within
  30 s without reading text (`gm-playtest` checks it).
- The first room teaches the core verb with nothing that can kill (Super Mario Bros. 1-1's first Goomba is a lesson,
  not a gate). One new verb per room until the core set is known.
- A prompt appears only after the player hesitates (start at 5-8 s idle at the point where the verb is needed) and
  is removed on the first correct use; never a wall of text, never a modal before play.
- The first failure is cheap: retry in 2 s or less, one input, the cause visible (what hit me, from where).
- Controls shown are the host's (`gm-input`, preference `controller-layer`); the game names actions, never keys.

### When a player still doesn't get it

Say first which step failed; each has its own fix, and more text is seldom one of them.

| Step | Sign | Fix |
|---|---|---|
| find | never looked at the thing | place, light, contrast (`gm-level-design`) |
| understand | looked, did something else | show the effect once, one idea at a time |
| do | tried the right thing and failed | timing, reach, input windows (`gm-game-feel`) |
| interrupted | was doing it when something else came | remove what came |

- If the game refuses a correct action (a dropped press, a collision edge), repair the mechanic. A hint would teach the bug.
- Check a waiting hint again just before it shows, and drop it when the player has done the thing meanwhile.
- "Has closed the hint" is not "can do it". Count the first use without help.

## Tension cues and who draws them

Progression decides when pressure rises and falls; other skills render it. Fire cues from the director's state:

| Moment | Cue | Owner |
|---|---|---|
| build up | ambience thickens, spawns at screen edge | `gm-audio`, `gm-combat` |
| peak | music layer or drum layer added at combo or intensity thresholds | `gm-audio`, `gm-game-feel` |
| hit taken | edge indicator on the side it came from, brief low-pass | `gm-ui-hud`, `gm-audio` |
| low health | desaturate and heartbeat, removed when health recovers | `gm-ui-hud` (screen), `gm-audio` (heartbeat) |
| breather | layers drop out, pickups drift in, no new threats | `gm-audio` |
| reward | effect on the spot plus a small corner banner | `gm-ui-hud`, `gm-vfx` |

## Pacing numbers to start from

| Signal | Start | Source |
|---|---|---|
| Sustain peak | 3-5 s | Booth, GDC 2009 |
| Intensity decay to calm | about 30 s | L4D2 reverse engineering |
| Breather | 15-45 s; shorter for arcade, longer when it holds a shop or draft | `wave-director` ranges |
| Reward interval | first within 30 s, then at least every 2 min | OGM research A2 rubric |
| Meaningful choice | at least once a minute | OGM research A2 rubric |
| Death to retry | 2 s or less | OGM research A2 rubric |
| Phone session | under 5 min, with a one-more-go hook | OGM research A2 rubric |

These are starting values to measure against, not targets to assert blindly: a creator's concept wins, and the
measured value goes in the PR beside the tunable.

## Sources

- The four steps: ideas from `onboarding` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
  [licence](../../gm-core/references/licenses/gamedev-craft.txt)).

- Michael Booth, "The AI Systems of Left 4 Dead", GDC 2009 (Valve slides);
  `zeljkovranjes/l4d2-director-system-research` on GitHub for the reverse-engineered L4D2 timings.
- Koichi Hayashida interview, "The Structure of Fun: Learning from Super Mario 3D Land's Director" (Game Developer);
  Game Maker's Toolkit, "Super Mario 3D World's 4 Step Level Design".
- Jesse Schell, *The Art of Game Design* (interest curves); cited, not copied.
- `docs/research/v0.3/A2-expertise-feel-levels-art-gameplay.md` (OGM): S04 and S07 rubrics, beginner-fit checklist.
