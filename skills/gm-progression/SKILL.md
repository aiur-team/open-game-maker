---
name: gm-progression
description: Load for any ticket that builds or tunes how play moves forward over time - core, session and meta loops, waves and breathers, pick-one-of-three upgrade drafts, resources and economy (heat meters, currencies, shops), difficulty curves and adaptive assist, onboarding and the first minutes, saves and unlocks - or a creator note such as "it gets boring", "too grindy", "too hard after level 3", "nothing to work toward", "runs feel the same" or "it keeps interrupting me".
---

# Progression and pacing

Progression is the shape of play over seconds, minutes and sessions: what the player learns, feels, earns and keeps.
Name the target feeling of each beat, build it from seeded, tunable systems, and prove the curve by measuring it. The
scope still owns which mechanics exist; this skill decides when they arrive and how hard they push.
Ideas to suggest: `gm skills search --kind mechanic role:progression <words>`.

| Need | Skill |
|---|---|
| Hit feedback, controls, pickup pitch rise, combo juice | `gm-game-feel`, `gm-input` |
| Attacks, enemy tells, attack tokens, hurtboxes, encounter rhythm inside a fight | `gm-combat` |
| Critical path, gating and landmarks in space | `gm-level-design` |
| Meters, banners, edge indicators | `gm-ui-hud`; music layers and ducking: `gm-audio` |
| Tunables and editor categories | `gm-tunables` |
| The playtest pass and feel checklist | `gm-playtest`; hosted build and journeys: `gm-qa` |
| Rooms, seats and shared randomness | `gm-multiplayer-ready` |

## Translate the note first

| Creator words | First suspects | Detail |
|---|---|---|
| gets boring, samey | flat intensity, no breather, choices that do not change play, no new idea for minutes | [pacing](references/pacing.md) |
| too hard after X, unfair spike | a ramp step instead of a sawtooth, a test before its lesson, no assist | [difficulty](references/difficulty.md) |
| too grindy, slow | reward interval too long, drains outpace sources, upgrades that are only +numbers | [rewards and economy](references/rewards-and-economy.md) |
| nothing to work toward | no meta loop, unlocks invisible, progress lost on reload | [saves and unlocks](references/saves-and-unlocks.md) |
| did not know what to do | text tutorial, several ideas at once, no safe first room | [pacing](references/pacing.md#onboarding) |
| stuck, frozen after a scene, got the reward twice | a wait without an end, a reward without an id | [recovery](references/recovery.md) |
| keeps interrupting me | modal pop-ups, close-ups or pauses for routine events | "Never steal control" below |

## 1. Write the ladder before the systems

Read the game's flow diagram (`gm-new-game` `references/flow-diagram.md`: core, session and meta loops) and the
spec's sections 3 and 12. Add a beat table to the spec's section 12 (or the ticket's workpad for a small change):

| Beat | Player feels | Mechanic event | Measured as |
|---|---|---|---|
| learn | curiosity | one new idea, safe space | first correct use within 10 s of meeting it |
| practise | competence | same idea, low pressure | 3-5 uses before any test |
| test | tension | wave or gauntlet using it | intensity reaches peak; sustain 3-5 s |
| clear | relief, triumph | screen clears, reward on the spot | breather with no new threats |
| choose | anticipation | pick one of three, shop, unlock | a choice that changes the next minute |

Starting targets for a phone game (tune from play, never ship unmeasured): first action within 10 s of Play, first
reward within 30 s and then at least every 2 minutes, a meaningful choice at least once a minute, death to retry in
2 s or less with one input, a full session under 5 minutes with a reason for one more go. Sources and the rest of
the numbers: [pacing](references/pacing.md).

## 2. Build from cards

Fetch only the card a beat needs with `gm docs pattern <topic>` (`--list` shows all). Pick values from each card's
ranges by the scope's feel words, export them from `src/tunables.ts`, and expose the ones worth tuning as editor
controls (`gm-tunables`).

| Beat need | Card |
|---|---|
| waves that build, peak, fade and breathe | `wave-director` |
| pick one of three upgrades, rarity with bad-luck protection, no accidental pick | `draft-offer` |
| a push-your-luck resource that empowers then locks | `heat-meter` |
| quiet help after repeated failure, capped, off in versus | `adaptive-assist` |
| a final sliver of health that lasts longer, one rescue per cooldown | `last-stand-grace` |
| limit simultaneous attackers inside a wave | `attack-tokens` (gm-combat) |

## 3. Rules every progression system follows

- **Seeded:** draw from `runtime.rng` (in a room, `gm.net.rng('shared')` so every seat gets the same hand); never
  Math.random. The same seed replays the same run, which is what `gm qa playtest --seed` relies on.
- **Saved:** wave, offsets, assist level, currencies and unlocks live in the explicit logical state that `serialize()`
  returns (never assume engine objects serialize themselves, spec v0.4),
  so the host's automatic saves (`saves: true` in `gm.manifest.json`; pause, hidden tab, every 30 s) keep them.
  Emit `host.events.emit('checkpoint', ...)` at safe boundaries (wave cleared, level done). Changing the save shape bumps `saveSchema` and adds `migrate`:
  [saves and unlocks](references/saves-and-unlocks.md).
- **Fair to the room:** player-favouring help (assist, last stand, rubber banding) runs only in player-versus-world
  play; versus seats stay symmetric unless the creator picked otherwise. State that every seat simulates must be
  deterministic (`gm-multiplayer-ready`).
- **Checked live:** return progression invariants from the instance's `qa.invariants()` (heat within 0-1, no negative
  currency, a draft hand of distinct, unmaxed options, wave count never falling, unlocks never lost) so
  `gm qa playtest` fails on broken state in every mode.
- **Reachable:** declare a scenario for each moment a round or journey needs (`draft-open`, `wave-peak`, `breather`,
  `low-health`, `late-run`), so `?scenario=<name>&seed=<n>` opens it directly (`gm-design-review`).
- **Counted:** wrap each attempt in `createAnalytics(host).attemptStart(scope)` / `attemptEnd(scope, outcome)`; the
  same scope feeds `adaptive-assist`. Unlocks a player should celebrate go through
  `createAchievements(host, runtime.build).award(key)`, which the host shows as its own corner toast. The game defines
  only the conditions; the platform owns awards, which are permanent, and a draft build shows test toasts only (spec v0.4).

## Never steal control

- Pickups, upgrades applied, level-ups, unlocks and achievements show on the spot plus a small corner banner
  (`gm-ui-hud`); no modal, no camera close-up, no slow motion for a routine event, and no forced pause.
- A choice that must wait for the player (a draft, a selection wheel) freezes or slows the simulation, ignores a
  press held over from play (`draft-offer` `pickGuardMs`), and resumes exactly where it stopped.
- Teach by the space and the first safe encounter, not by text. A prompt appears only after the player hesitates and
  goes on the first correct action.
- Never move, hide or cover host controls (preferences `preserve-functional-controls`, `controller-layer`).

## Verify the curve

1. `gm test`: the card tests plus a game test that runs the progression headless on the fixed clock with scripted
   outcomes and asserts the intended shape: at least one breather per cycle, wave budgets rising, an economy sim
   whose stock stays inside its band over 30 simulated minutes (no runaway, no starvation), no offer of a maxed
   option, assist bounded and back to 0 after clears.
2. Pacing and economy on the real build: expose counters from `probes()` (`deaths`, `attempt`, `rewards`, and each
   currency or wave value), build the game, then `gm sim <game> --scenario <name> --seconds 1800 --seed 1 --probe gold,wave,deaths`
   writes `sim.csv` (probes per tick), `sim.svg` (each probe over time) and `sim.json` with deaths per attempt and
   the seconds between rewards. Look at the plot for runaway or starvation, and compare reward gaps with the beat
   table. Run two or three seeds; add `--inputs <script.json>` for a scripted player (with none the game plays idle).
3. `gm run --scenario <name> --timeline 0:120:10 --record 30s`: one full build, peak, fade and breather on screen;
   look at it (`gm-verify`).
4. `gm qa playtest <game dir> --all-modes --seed 1` with the invariants above (`gm-qa`); add `--probe feel` for
   deaths per attempt and time between rewards from real-input play. Then the `gm-playtest` pass (feel checklist
   sections 3-5). Check that saves survive a reload with `gm qa drive --app <play url> --journey <j> --save-round-trip`.
5. Put the beat table with measured times beside the tunables in the PR, and every hidden player-favouring rule.

## Decisions

Run length, death penalty (what a failed run keeps), draft size and reroll rules, hidden assist, catch-up items in
versus, the meta unlocks and their order are creator decisions. Add each to the decision inventory (areas
`upgrades-progression`, `meta-run-structure`, or a genre area such as `difficulty` or `economy`), raise it with
`gm decisions raise <id>`, and ship the recommendation meanwhile (`gm-core` `references/decision-inventory.md`).
Pacing and difficulty options are playable variants of one scenario, never words (`gm-playtest` "Tuning and
variants"; option count: `gm-design-review`, preference `review-option-count`).

## References

- [Pacing](references/pacing.md): emotional ladder, interest curve, director states, kishōtenketsu, onboarding.
- [Difficulty](references/difficulty.md): sawtooth curves, per-genre dials, assist models beyond combat, sources.
- [Rewards and economy](references/rewards-and-economy.md): drafts, rarity, pseudo-random procs, sources and
  drains, resource loops, heat meters.
- [Saves and unlocks](references/saves-and-unlocks.md): the SDK save contract, checkpoints, migration, meta unlocks.
- [Recovery](references/recovery.md): every exit of a scripted moment, rewards paid once, failure to the next decision.
- Pacing in space and generated levels: `gm-level-design`.

## Other skills and tools
Every skill: gm-core's [Load when… index](../gm-core/SKILL.md#load-when) (`gm skills search <words>`); every tool: [Other tools](../gm-core/SKILL.md#other-tools). This skill uses `gm decisions raise`, `gm docs pattern`, `gm qa playtest`, `gm run`, `gm test`.
