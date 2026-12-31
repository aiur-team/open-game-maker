# Rewards and economy

## Drafts: pick one of three

Hades boons, Vampire Survivors level-ups and Slay the Spire card rewards all offer a small hand and take one. Three
options keep the choice fast (decision time grows with the number of options, Hick's law) while still offering a
real alternative. The `draft-offer` card holds the mechanics; these are the design rules around it:

- **Every option changes play.** At least one option per hand is a new verb, a new interaction or a rule change, not
  only +damage. Near-duplicates (two +damage variants) are a defect; the hook checklist in `gm-playtest` asks for it.
- **Build identity:** weight the pool toward what the player already took (Hades offers more boons from gods already
  chosen) so a run becomes a build, and leave one wildcard slot so it does not lock in.
- **Bad-luck protection:** Slay the Spire starts a hidden rare offset at -5 %, raises it 1 % for each non-rare card
  generated (three times per reward) and resets it on a rare. `draft-offer` keeps the same offset idea as tunables.
- **Player-facing escape hatches** (reroll, skip, banish in Vampire Survivors) are separate creator decisions with a
  cost; never add them silently.
- **Room play:** every seat draws from the shared stream, so the same seed gives the same hands; each seat's pick is
  an input frame, not a direct state write (`gm-multiplayer-ready` rule 1).
- **Show it like a reward:** the options appear with the effect that earned them; picking applies on the spot with a
  short effect, and the run resumes (SKILL.md "Never steal control").

### Simulate the bad luck

An average hides the run in which nothing comes. Run the game's own reward function (not a copy of it) over 10,000
seeded runs of normal length and report:

- time to the first *useful* reward and the longest gap after it, at the median and the 90th percentile;
- the share of duplicates and of options the player can't use;
- runs that never got it. Show them as "never", not as the length of the run. When more than 1 in 10 never get it, the 90th
  percentile lies beyond the run: write that, not a number.

By hand: with chance `p` a try, `(1 − p)^n` of all players still have nothing after `n` tries. At 5 % that is 36 % after
20 tries.

Also test a pool in which every weight is 0, a pool with one item left, and a reload right after the pick: it gives neither a
second reward nor a new roll.

## Pseudo-random procs

For chance-on-hit effects shown as a percentage, a streaky true random roll feels broken. Warcraft III and Dota 2 use
a pseudo-random distribution: the chance starts at a constant C and grows by C after every miss, resetting on a
proc; for a nominal 25 % C is about 8.5 %. Use the same idea, or a shuffle bag (N outcomes drawn without
replacement), from the seeded `runtime.rng`. Keep the nominal rate as the tunable and derive C in code.

## Internal economy: sources, drains, converters, traders

Ernest Adams and Joris Dormans (*Game Mechanics: Advanced Game Design*, 2012; Machinations) describe every economy
with four parts: **sources** create a resource, **drains** destroy it, **converters** turn one into another, and
**traders** exchange it between players or elements. Draw the game's economy as a table before tuning:

| Resource | Sources (per minute) | Drains (per minute) | Converters | Stock band |
|---|---|---|---|---|

- Every resource has at least one source and one drain. A resource with no drain inflates until it means nothing; a
  drain stronger than every source starves the player.
- Feedback loops: positive loops (wealth buys more wealth) need a brake, such as rising prices or a cap, or the
  leader runs away; negative loops (catch-up) need a floor so good play still pays.
- Tie sources to the behaviour you want. Doom Eternal pays health for glory kills, ammo for chainsaw kills and armour
  for flame belch, so the resource loop pushes the player forward into fights instead of back into cover.
- Test it: the game test simulates 30 minutes of an average player (scripted income and spending at the measured
  rates) and asserts the stock stays inside the band; repeat with the fast and slow player. Add the band check to
  `qa.invariants()` for currency that must never go negative.
- Real money is out of scope for these systems. Loot and chest sequences may be lively (Vampire Survivors' chest) but
  never sell odds or ask for payment.

## Heat meters and push-your-luck resources

League of Legends' Rumble builds heat with each ability; from 50 heat (the danger zone) his abilities are empowered,
and at the overheat threshold he is silenced while heat drains (originally 100 heat and 6 s; now 150 and 4 s). The
`heat-meter` card generalises it: the meter rewards staying hot and punishes greed. Show the zone boundary on the
meter (`gm-ui-hud`), make the lock audible, and never pair it with a second throttle on the same verb.

## Sources

- Simulating bad luck: ideas from `loot` in ndragun92/gamedev-craft@3657dd66 (MIT, Copyright (c) 2026 Nemanja Dragun;
  [licence](../../gm-core/references/licenses/gamedev-craft.txt)).

- Slay the Spire wiki, "Card Rewards" (rarity offset); spire-codex card-rarity notes for Slay the Spire 2.
- Hades (Supergiant Games) boons; Vampire Survivors (poncle) level-up, reroll, skip and banish.
- Ernest Adams and Joris Dormans, *Game Mechanics: Advanced Game Design* (2012); Dormans, "Machinations: Elemental
  Feedback Patterns for Game Design" (2009); Adams, "The Designer's Notebook: Machinations" (Game Developer).
- Dota 2 and Warcraft III pseudo-random distribution (Liquipedia and the Dota 2 wiki, "Random Distribution").
- Doom Eternal combat loop (id Software, Hugo Martin's "push forward combat" talks and interviews).
- League of Legends wiki, "Rumble" (heat, danger zone, overheat, patch history).
